"""Extract observed oral photos once into a shared, canthi-registered head chart.

The caller supplies observations, partitions and view choices. This module does
not select a person's canonical teeth, invent hidden tissue, or encode archives.
"""
import argparse
import copy
from datetime import datetime, timezone
import hashlib
import json
import math
import os
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

import mouth_chart as chart
import lip_boundaries as boundary
import photographic_oral_materials as measured_oral
import observed_cavity_mask
import native_cavity_chart
import observed_oral_crop
import lower_incisal_2d
import upper_incisal_2d
import whole_upper_arcade
import reviewed_lip_boundaries

INPUT_KIND = 'photographic-oral-scene-input-v1'
CURRENT_INPUT_KIND = 'photographic-oral-scene-input-v4'
SCENE_KIND = 'photographic-oral-scene-v1'
COORDINATE_KIND = 'canthi-registered-mouth-chart-v1'
MAX_RGBA_BYTES = 64 * 1024 * 1024


def native_chart_binding(source_eyes, reference_eyes, head_frame, native_shape):
    """Bind the actual pixel-centre transform, independently of raster bounds."""
    value = dict(kind='native-canthal-photo-chart-v1',
        sourceCanthalFrame=source_eyes.tolist(), referenceCanthalFrame=reference_eyes.tolist(),
        mouthFrame=head_frame.tolist(), nativeSize=[int(native_shape[1]), int(native_shape[0])],
        normalizedSize=[768, 768], coordinateConvention='pixel-centres')
    return value, hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()).hexdigest()


def record(path):
    path = Path(path).resolve()
    data = path.read_bytes()
    return dict(path=str(path), sha256=hashlib.sha256(data).hexdigest(), bytes=len(data))


def checked(value):
    actual = record(value['path'])
    if any(actual[k] != value[k] for k in ('sha256', 'bytes')):
        raise ValueError('Photographic oral input changed: ' + str(value['path']))
    return Path(actual['path'])


def read(path):
    return json.loads(Path(path).read_text())


def checked_native_dental_anatomy(observation):
    """Human RGB anatomy review precedes masks, measurements and extraction.

    This authenticates the reviewed photograph and declaration, not its visual
    quality. A contour, numeric fit or test result is not this observable.
    """
    binding = observation.get('nativeAnatomyReview')
    if not isinstance(binding, dict):
        raise ValueError('Native dental RGB anatomy must be reviewed before extraction')
    review = read(checked(binding))
    assessor, conclusion = review.get('assessor'), review.get('conclusion')
    if (review.get('kind') != 'observed-native-dental-anatomy-review-v1'
            or review.get('native') != observation.get('native')
            or review.get('nativeRgbViewed') != observation.get('native')
            or review.get('reviewBasis') != 'unannotated-native-rgb'
            or review.get('sourceAnatomyAccepted') is not True
            or review.get('sourceOnly') is not True or review.get('runtimeAccepted') is not False
            or not isinstance(assessor, str) or not 1 <= len(assessor.strip()) <= 160
            or not isinstance(conclusion, str) or not 10 <= len(conclusion.strip()) <= 4000):
        raise ValueError('Native dental anatomy review must bind accepted RGB anatomy, assessor and conclusion')
    try:
        reviewed_at = datetime.fromisoformat(review['reviewedAt'].replace('Z', '+00:00'))
        if reviewed_at.tzinfo is None or reviewed_at > datetime.now(timezone.utc):
            raise ValueError('Review must precede extraction')
    except (KeyError, TypeError, AttributeError, ValueError) as error:
        raise ValueError('Dated native anatomy review required before extraction') from error
    checked(review['nativeRgbViewed'])
    crop = observation.get('cropSource')
    perspective = review.get('perspectiveReview')
    if crop is not None or perspective is not None:
        # The parent's head angle does not measure a generated macro's teeth.
        # Review the whole arcade against the actual view acquisition, not
        # merely its frontal identity master or an accepted contour.
        source = read(checked(crop)) if crop is not None else None
        if (not isinstance(perspective, dict)
                or perspective.get('nativeRgbViewed') != observation.get('native')
                or perspective.get('reviewBasis') != 'native-rgb-side-by-side'
                or perspective.get('wholeArcadePerspectiveAccepted') is not True
                or perspective.get('occlusionAndPosteriorVisibilityAccepted') is not True
                or perspective.get('parentAnglesAreNotOutputMeasurement') is not True
                or not isinstance(perspective.get('conclusion'), str)
                or not 10 <= len(perspective['conclusion'].strip()) <= 4000
                or not isinstance(perspective.get('referenceNative'), dict)
                or (source is not None and (
                    source.get('native') != observation.get('native')
                    or source.get('parent') != perspective.get('referenceNative')))):
            raise ValueError('Native macro needs whole-arcade perspective and occlusion review against its acquired view; parent angles are not output measurements')
        checked(perspective['referenceNative'])
    return binding


def preflight_dental_anatomy(data, *, legacy_replay=False):
    """New preparation is v4; older contracts require an explicit replay."""
    if data.get('kind') != CURRENT_INPUT_KIND:
        if not legacy_replay or data.get('kind') not in (
                INPUT_KIND, 'photographic-oral-scene-input-v2', 'photographic-oral-scene-input-v3'):
            raise ValueError('New oral preparation requires v4 native anatomy reviews; historical inputs require explicit legacy replay')
        return []
    return [checked_native_dental_anatomy(observation)
            for observation in data.get('supportObservations', [])]


def validate_support_generation(observation, row, generation):
    """Verify either retained generation contract without relabelling evidence.

    Native built-in acquisitions bind the preserved output to the exact prompt,
    request, references and normalization. This proves local file lineage, not
    tool-signed provenance or anatomical acceptance.
    """
    native = observation['native']
    if generation.get('schema') != 'queen.imagegen-native-acquisition-output.v1':
        if (generation.get('image') != native
                or row.get('assistedEvidence', {}).get('toolOutput') != observation['generation']):
            raise ValueError('Support generation lineage differs')
        return
    evidence = row.get('nativeAcquisitionEvidence', {})
    if (generation.get('backend') != 'built-in image_gen'
            or generation.get('preservedNativeCopy') != native
            or generation.get('image', native) != native
            or generation.get('nativeBytesUnmodified') is not True
            or generation.get('nativeSquareOutput') is not True
            or evidence.get('toolOutput') != observation['generation']
            or evidence.get('request') != generation.get('request')
            or evidence.get('prompt') != generation.get('prompt')
            or evidence.get('normalization') != observation['normalization']):
        raise ValueError('Native support acquisition lineage differs')
    checked(native)
    original = generation.get('originalBuiltInOutput', {})
    if (not isinstance(original.get('path'), str)
            or any(original.get(key) != native[key] for key in ('sha256', 'bytes'))):
        raise ValueError('Native support original bytes differ')
    # The preserved project copy is the replay input. The tool's original
    # location is retained provenance, not a dependency on its cache directory.
    request = read(checked(generation['request']))
    checked(generation['prompt']); checked(observation['normalization'])
    references = request.get('references')
    if (request.get('schema') != 'queen.imagegen-native-acquisition-request.v1'
            or request.get('mode') != 'builtin-imagegen-only'
            or request.get('prompt') != generation['prompt']
            or not isinstance(references, list) or not references
            or generation.get('referencedInputs') != references):
        raise ValueError('Native support request differs')
    for reference in references:
        checked(reference)


def write(path, value):
    with Path(path).open('x') as out:
        json.dump(value, out, indent=2, allow_nan=False)
        out.write('\n')


def frame(value, label):
    result = chart.finite(value, (4,), label)
    if np.linalg.norm(result[2:]) <= 8:
        raise ValueError('Unobservable ' + label)
    return result


def canthal_frame(row):
    """Anatomical eye centres from both canthi, independent of the gaze."""
    points = np.asarray(row['landmarks'], dtype=float)
    if points.shape != (478, 3) or not np.isfinite(points).all():
        raise ValueError('Measured face landmarks required')
    centres = np.array([(points[33, :2] + points[133, :2]) * 384,
                        (points[263, :2] + points[362, :2]) * 384])
    left, right = sorted(centres, key=lambda p: p[0])
    result = np.r_[(left + right) / 2, right - left].astype(np.float32).astype(float)
    if np.linalg.norm(result[2:]) <= 50:
        raise ValueError('Unobservable interocular registration')
    return result


def head_points(points, source_eyes, reference_eyes, head_frame):
    return chart.to_local(chart.to_pixels(chart.to_local(points, source_eyes), reference_eyes), head_frame)


def source_points(points, source_eyes, reference_eyes, head_frame):
    return chart.to_pixels(chart.to_local(chart.to_pixels(points, head_frame), reference_eyes), source_eyes)


def extract_native_chart(native_rgb, measured_mask, source_eyes, reference_eyes,
                         head_frame, source_frame, grid_step):
    """RGB comes directly from native pixels; alpha stays measured coverage."""
    if (native_rgb.dtype != np.uint8 or native_rgb.ndim != 3 or native_rgb.shape[2] != 3
            or native_rgb.shape[0] != native_rgb.shape[1] or native_rgb.shape[0] < 768):
        raise ValueError('Native square RGB pixels required')
    mask = np.asarray(measured_mask)
    if mask.shape != (768, 768) or not np.isfinite(mask).all() or mask.min() < 0 or mask.max() > 1:
        raise ValueError('Measured768 unit-range aperture coverage required')
    for value, name in [(source_eyes, 'source eye frame'), (reference_eyes, 'reference eye frame'),
                        (head_frame, 'head chart'), (source_frame, 'source mouth')]:
        frame(value, name)
    if not math.isfinite(grid_step) or grid_step <= 0 or grid_step > .1:
        raise ValueError('Finite positive bounded chart sampling step required')
    occupied = np.argwhere(mask > 0)
    if not len(occupied):
        raise ValueError('Photographed oral support is empty')
    y0, x0 = occupied.min(axis=0) - 2
    y1, x1 = occupied.max(axis=0) + 2
    corners = np.array([[x0, y0], [x0, y1], [x1, y0], [x1, y1]])
    extent = head_points(corners, source_eyes, reference_eyes, head_frame)
    low = np.floor(extent.min(0) / grid_step).astype(int) - 1
    high = np.ceil(extent.max(0) / grid_step).astype(int) + 1
    if np.any(high - low + 1 > 2048) or np.max(np.abs(np.r_[low, high] * grid_step)) > 4:
        raise ValueError('Observed oral chart exceeds bounded image/domain limits')
    gx = np.arange(low[0], high[0] + 1) * grid_step
    gy = np.arange(low[1], high[1] + 1) * grid_step
    grid = np.stack(np.meshgrid(gx, gy), -1)
    coordinates = source_points(grid, source_eyes, reference_eyes, head_frame)
    local = chart.to_local(coordinates, source_frame)
    alpha = np.rint(np.clip(chart.remap(mask, coordinates) * (np.abs(local[:, :, 0]) <= .5), 0, 1) * 255).astype(np.uint8)
    ys, xs = np.where(alpha > 0)
    if not len(xs):
        raise ValueError('Photographic support is unobservable at the declared grid step')
    left, right, top, bottom = int(xs.min()) - 1, int(xs.max()) + 1, int(ys.min()) - 1, int(ys.max()) + 1
    if min(left, top) < 0 or right >= len(gx) or bottom >= len(gy):
        raise ValueError('Measured support lacks the transparent filter border')
    gx, gy = gx[left:right + 1], gy[top:bottom + 1]
    grid = grid[top:bottom + 1, left:right + 1]
    coordinates = coordinates[top:bottom + 1, left:right + 1]
    alpha = alpha[top:bottom + 1, left:right + 1]
    if alpha[0].any() or alpha[-1].any() or alpha[:, 0].any() or alpha[:, -1].any():
        raise ValueError('Transparent chart border is incomplete')
    # Inverse of square-lanczos-to-768-v1 pixel-centre coordinates. RGB is
    # sampled here once, directly from the preserved native photograph.
    scale = native_rgb.shape[0] / 768
    native_coordinates = (coordinates + .5) * scale - .5
    rgba = np.dstack((chart.remap(native_rgb, native_coordinates), alpha))
    premultiplied = rgba.copy()
    premultiplied[:, :, :3] = np.rint(rgba[:, :, :3].astype(float) * alpha[:, :, None] / 255).astype(np.uint8)
    ys, xs = np.where(alpha > 0)
    sample_bounds = [float(gx[0]), float(gy[0]), float(gx[-1]), float(gy[-1])]
    bounds = [sample_bounds[0] - grid_step / 2, sample_bounds[1] - grid_step / 2,
              sample_bounds[2] + grid_step / 2, sample_bounds[3] + grid_step / 2]
    residual = float(np.abs(head_points(coordinates, source_eyes, reference_eyes, head_frame) - grid).max())
    if residual > 1e-12:
        raise ValueError('Head/source coordinate transform does not invert')
    source_supported = chart.to_local(coordinates[alpha > 0], source_frame)
    return rgba, premultiplied, dict(
        bounds=bounds, sampleBounds=sample_bounds,
        supportBounds=[float(gx[xs.min()]), float(gy[ys.min()]), float(gx[xs.max()]), float(gy[ys.max()])],
        sourceSupportBounds=np.r_[source_supported.min(0), source_supported.max(0)].tolist(),
        gridStep=grid_step, nativePixelsPerTexel=float(np.median(np.linalg.norm(np.diff(native_coordinates, axis=1), axis=2))),
        inverseTransformResidual=residual, transparentBorderTexels=1,
        nonzeroAlphaPixels=int((alpha > 0).sum()), partialAlphaPixels=int(((alpha > 0) & (alpha < 255)).sum()),
        rowOrder='top-to-bottom; head-y-increasing', coordinateConvention='outer-texel-edges')


def validate_partition(value, source_sha, reference_sha):
    if (value.get('kind') != 'observed-oral-partition-input-v1' or value.get('space') != 'neutral-head'
            or value.get('coordinateFrameKind') != COORDINATE_KIND
            or value.get('sourceRgbSha256') != source_sha or value.get('baseRgbSha256') != reference_sha):
        raise ValueError('Partition must be bound to this observation and head chart')
    upper, lower = (np.asarray(value[k], dtype=float) for k in ('upper', 'lower'))
    if (upper.ndim != 2 or upper.shape != lower.shape or upper.shape[1] != 2 or not 2 <= len(upper) <= 1024
            or not np.isfinite(upper).all() or not np.isfinite(lower).all()
            or max(np.abs(upper).max(), np.abs(lower).max()) > 4):
        raise ValueError('Bounded explicit partition curves required')
    step = upper[1, 0] - upper[0, 0]
    if (step <= 0 or not np.allclose(upper[:, 0], lower[:, 0], atol=1e-10, rtol=0)
            or not np.allclose(upper[:, 0], upper[0, 0] + np.arange(len(upper)) * step, atol=1e-10, rtol=0)):
        raise ValueError('Partition curves require a common uniform head-chart grid')
    # Crossed lateral cuts are preserved for the renderer's measured support
    # policy. They are not silently sorted, filled, or labelled anatomical.
    return dict(upper=upper.tolist(), lower=lower.tolist())


def validate_views(views, ids, evidence_hashes):
    if not isinstance(views, list) or not 1 <= len(views) <= 16:
        raise ValueError('Bounded explicit oral views required')
    for view in views:
        pose = chart.finite(view['pose'], (2,), 'view pose')
        if np.abs(pose).max() > 1 or view['canonicalObservation'] not in ids:
            raise ValueError('Acquired bounded oral view required')
        upper = chart.finite(view['upperAttachment'], (2,), 'upper attachment')
        if np.abs(upper).max() > 4 or view.get('upperAttachmentEvidenceSha256') not in evidence_hashes:
            raise ValueError('Bound measured upper attachment required')
        samples = view['lowerAttachmentSamples']
        if not isinstance(samples, list) or not 1 <= len(samples) <= 16:
            raise ValueError('Bounded measured jaw samples required')
        prior = -1
        for sample in samples:
            opening = sample['opening']
            point = chart.finite(sample['point'], (2,), 'lower attachment')
            if (not isinstance(opening, (float, int)) or not math.isfinite(opening)
                    or not prior < opening <= 1 or opening < 0 or np.abs(point).max() > 4
                    or sample['evidenceSha256'] not in evidence_hashes):
                raise ValueError('Ordered bound measured jaw samples required')
            prior = opening
        track = view['tissueTrack']
        samples = track['samples']
        if (track['control'] != 'tongueTip' or not isinstance(samples, list) or len(samples) != 2
                or samples[0]['command'] != 0 or not math.isfinite(samples[1]['command'])
                or not 0 < samples[1]['command'] <= 1
                or samples[0]['observation'] == samples[1]['observation']
                or any(s['observation'] not in ids for s in samples)):
            raise ValueError('Explicit distinct observed tissue endpoints required')


def validate_lower_incisal_datum(entry, evidence, native, source_sha, generation_sha,
                                source_eyes, reference_eyes, head_frame, native_size):
    """Check an explicit observed 2D datum; this never accepts a crown gate."""
    if (entry.get('sourceRgbSha256') != source_sha or entry.get('generationSha256') != generation_sha
            or entry.get('status') != 'observed-central-incisal-datum-only'
            or evidence.get('kind') != 'native-lower-central-incisal-edge-candidate-v1'
            or evidence.get('native') != native or evidence.get('qualifiedNumerically') is not True
            or evidence.get('oldCrownGateRequalified') is not False or evidence.get('failures') != []):
        raise ValueError('Bound observed lower incisal2D evidence required')
    probes = evidence.get('probes', [])
    if len(probes) != 2 or any(p.get('admitted') is not True for p in probes):
        raise ValueError('Two independently observed central-incisor probes required')
    points = chart.finite([p['point'] for p in probes], (2, 2), 'lower incisal probes')
    if (points[0, 0] >= points[1, 0] or np.any(points < 0) or np.any(points >= native_size)
            or any(not p.get('neighbours') or any(n.get('admitted') is not True for n in p['neighbours']) for p in probes)):
        raise ValueError('Lower incisal probe support unavailable')
    native_point = points.mean(axis=0)
    for declared in (entry['nativePoint'], evidence['point']):
        if not np.allclose(chart.finite(declared, (2,), 'lower native datum'), native_point, atol=1e-12, rtol=0):
            raise ValueError('Lower datum differs from its observed probes')
    measured = (native_point + .5) * 768 / native_size - .5
    point = head_points(measured, source_eyes, reference_eyes, head_frame)
    if (np.abs(point).max() > 4 or not np.allclose(chart.finite(entry['point'], (2,), 'lower head datum'), point, atol=1e-10, rtol=0)):
        raise ValueError('Lower head datum differs from its native canthal registration')
    return point.tolist()


def replay_lower_incisal(native_rgb, evidence):
    replayed = lower_incisal_2d.measure(native_rgb, evidence['annotation'])
    if not replayed['qualifiedNumerically'] or any(evidence.get(k) != v for k, v in replayed.items()):
        raise ValueError('Lower incisal evidence differs from measured native pixels')
    return replayed


def checked_lower_incisal(observation, row, source_eyes, reference_eyes, head_frame, native_rgb):
    binding = observation['lowerIncisal2D']
    catalog = read(checked(binding['catalog']))
    if catalog.get('kind') != 'observed-lower-central-incisor-targets-v1':
        raise ValueError('Explicit lower central-incisor datum catalog required')
    checked(catalog['method'])
    if catalog['method']['sha256'] != record(lower_incisal_2d.__file__)['sha256']:
        raise ValueError('Lower incisal measurement method differs from the active native method')
    entries = [r for r in catalog['rows'] if r['id'] == binding['rowId']]
    if len(entries) != 1:
        raise ValueError('Unique bound lower incisal2D observation required')
    entry = entries[0]
    evidence = read(checked(entry['evidence']))
    checked(entry['reviewedOverlay'])
    replay_lower_incisal(native_rgb, evidence)
    point = validate_lower_incisal_datum(entry, evidence, observation['native'], row['rgb']['sha256'],
        observation['generation']['sha256'], source_eyes, reference_eyes, head_frame, native_rgb.shape[0])
    return point, dict(kind=catalog['kind'], catalog=binding['catalog'], rowId=binding['rowId'],
                      measurement=entry['evidence'], reviewedOverlay=entry['reviewedOverlay'],
                      datum=catalog['datum'], crownGateRequalified=False)


def validate_lower_view_samples(observations, views, catalog_hash, catalog):
    entries = {r['id']: r for r in catalog['rows']}
    if len(entries) != len(catalog['rows']):
        raise ValueError('Unique lower catalog observations required')
    observations = {o['id']: o for o in observations}
    for view in views:
        for observation_id in {view['canonicalObservation'], *[s['observation'] for s in view['tissueTrack']['samples']]}:
            binding = observations[observation_id]['lowerIncisal2D']
            if (binding['catalog']['sha256'] != catalog_hash
                    or entries[binding['rowId']].get('pose') != view['pose']):
                raise ValueError('Lower photo datum must belong to its acquired view')
        for sample in view['lowerAttachmentSamples']:
            if (sample['evidenceSha256'] != catalog_hash or not any(
                    r.get('pose') == view['pose'] and r['opening'] == sample['opening']
                    and not r.get('articulator', False) and r['point'] == sample['point']
                    for r in catalog['rows'])):
                raise ValueError('Jaw target must use the same observed lower datum and acquired view')


def validate_catalog_acquisition_state(entry, row):
    """Bind a datum's labels to its measurement and hashed generation request."""
    opening = entry.get('opening')
    measured_opening = row.get('opening')
    if (type(opening) not in (int, float) or not math.isfinite(opening)
            or not 0 <= opening <= 1 or type(measured_opening) not in (int, float)
            or not math.isfinite(measured_opening) or opening != measured_opening
            or type(entry.get('articulator')) is not bool):
        raise ValueError('Catalog opening/articulator differs from its measured acquisition')
    request_record = row.get('assistedEvidence', {}).get('request')
    native_request = row.get('nativeAcquisitionEvidence', {}).get('request')
    if request_record is not None and native_request is not None and request_record != native_request:
        raise ValueError('Conflicting acquisition requests')
    request_record = native_request if native_request is not None else request_record
    if request_record is None:
        return dict(opening=opening, articulator=entry['articulator'], request=None,
                    requestArticulationVerified=False)
    request = read(checked(request_record))
    expression = request.get('expression', {})
    if not isinstance(expression, dict):
        raise ValueError('Acquisition expression must be an object')
    if 'jawOpen' in expression:
        requested = expression['jawOpen']
        if type(requested) not in (int, float) or not math.isfinite(requested) or requested != opening:
            raise ValueError('Catalog opening differs from the bound generation request')
    oral = request.get('oralArticulation', {})
    if not isinstance(oral, dict):
        raise ValueError('Acquisition oral articulation must be an object')
    values = [source['tongueTip'] for source in (expression, oral) if 'tongueTip' in source]
    if 'articulation' in request:
        command = request['articulation']
        if (request.get('schema') != 'queen.imagegen-native-acquisition-request.v1'
                or not isinstance(command, dict)
                or set(command) != {'control', 'target', 'gesture'}
                or command['control'] != 'tongueTip' or command['gesture'] != 'apical-contact'):
            raise ValueError('Unsupported native acquisition articulation')
        values.append(command['target'])
    if (any(type(value) not in (int, float) or not math.isfinite(value) or not 0 <= value <= 1
            for value in values) or len(set(values)) > 1):
        raise ValueError('Acquisition tongue articulation is invalid or contradictory')
    tongue_tip = values[0] if values else 0
    if entry['articulator'] != (tongue_tip > 0):
        raise ValueError('Catalog articulator differs from the bound generation request')
    return dict(opening=opening, articulator=entry['articulator'], tongueTip=tongue_tip,
                request=request_record, requestArticulationVerified=True)


def measurement_rgb_row(row, measurement_record):
    """Resolve authoring-relative pixels without mutating the bound measurement."""
    resolved = copy.deepcopy(row)
    rgb_path = Path(resolved['rgb']['path'])
    if not rgb_path.is_absolute():
        resolved['rgb']['path'] = str((Path(measurement_record['path']).parent/rgb_path).resolve())
    return resolved


def replay_lower_catalog(catalog, reference_eyes, head_frame):
    """Also remeasure jaw targets whose half-open photos are not textures."""
    if (catalog.get('kind') != 'observed-lower-central-incisor-targets-v1'
            or catalog.get('coordinateFrameKind') != COORDINATE_KIND
            or not isinstance(catalog.get('rows'), list) or not 1 <= len(catalog['rows']) <= 128
            or record(checked(catalog['method']))['sha256'] != record(lower_incisal_2d.__file__)['sha256']):
        raise ValueError('Bound active lower measurement method and bounded catalog required')
    results = []
    for entry in catalog['rows']:
        measurement = read(checked(entry['measurement']))
        rows = [r for r in measurement['rows'] if r['id'] == entry['measurementRowId']]
        if len(rows) != 1:
            raise ValueError('Unique measured lower catalog source required')
        row = measurement_rgb_row(rows[0], entry['measurement'])
        acquisition = validate_catalog_acquisition_state(entry, row)
        checked(row['rgb'])
        normalization = read(checked(entry['normalization']))
        generation = read(checked(entry['generation']))
        if (normalization.get('operation') != 'square-lanczos-to-768-v1'
                or normalization['source'] != entry['native']
                or normalization['output']['sha256'] != row['rgb']['sha256']
                or entry['generation']['sha256'] != entry['generationSha256']):
            raise ValueError('Lower jaw target native lineage differs from its measurement')
        validate_support_generation(entry, row, generation)
        with Image.open(checked(entry['native'])) as image:
            if image.mode != 'RGB':
                raise ValueError('Native lower target RGB required')
            native_rgb = np.array(image)
        evidence = read(checked(entry['evidence']))
        replay_lower_incisal(native_rgb, evidence)
        point = validate_lower_incisal_datum(entry, evidence, entry['native'], row['rgb']['sha256'],
            entry['generationSha256'], canthal_frame(row), reference_eyes, head_frame, native_rgb.shape[0])
        results.append(dict(id=entry['id'], native=entry['native'], measurement=entry['evidence'],
            point=point, acquisition=acquisition, nativeReplayExactlyEqual=True))
    return results


def upper_incisal_point(edge):
    """The measured upper incisal position does not imply a crown height."""
    points = edge['points']
    if len(points) != 5:
        raise ValueError('Five observed upper incisal samples required')
    local = chart.finite([p['sourceFrameLocal'] for p in points], (5, 2), 'upper incisal samples')
    slopes = chart.finite([p['negativeLumaSlope'] for p in points], (5,), 'upper edge contrast')
    if np.median(slopes) > -5 or any(local[i, 0] >= local[i + 1, 0] for i in range(4)):
        raise ValueError('Upper incisal2D position lacks ordered observed contrast')
    return np.median(local, axis=0)


def replay_upper_incisal(native_rgb, evidence):
    replayed = upper_incisal_2d.measure(native_rgb, evidence['annotation'])
    if not replayed['qualifiedNumerically'] or any(evidence.get(k) != v for k, v in replayed.items()):
        raise ValueError('Upper incisal evidence differs from measured native pixels')
    return replayed


def validate_upper_incisal_datum(entry, evidence, native, source_sha, generation_sha,
                                source_eyes, reference_eyes, head_frame, native_size):
    if (entry.get('sourceRgbSha256') != source_sha or entry.get('generationSha256') != generation_sha
            or entry.get('localizationReviewed') is not True
            or evidence.get('kind') != 'native-upper-central-incisal-edge-candidate-v1'
            or evidence.get('contrastDirection') != 'negative' or evidence.get('native') != native
            or evidence.get('qualifiedNumerically') is not True
            or evidence.get('oldCrownGateRequalified') is not False or evidence.get('failures') != []):
        raise ValueError('Bound reviewed upper central-incisor evidence required')
    probes = evidence.get('probes', [])
    if len(probes) != 2 or any(p.get('admitted') is not True for p in probes):
        raise ValueError('Two independently observed upper central-incisor probes required')
    points = chart.finite([p['point'] for p in probes], (2, 2), 'upper incisal probes')
    if (points[0, 0] >= points[1, 0] or np.any(points < 0) or np.any(points >= native_size)
            or any(not p.get('neighbours') or any(n.get('admitted') is not True for n in p['neighbours']) for p in probes)):
        raise ValueError('Upper incisal probe support unavailable')
    native_point = points.mean(axis=0)
    for declared in (entry['nativePoint'], evidence['point']):
        if not np.allclose(chart.finite(declared, (2,), 'upper native datum'), native_point, atol=1e-12, rtol=0):
            raise ValueError('Upper datum differs from its observed probes')
    measured = (native_point + .5) * 768 / native_size - .5
    point = head_points(measured, source_eyes, reference_eyes, head_frame)
    if (np.abs(point).max() > 4 or not np.allclose(chart.finite(entry['point'], (2,), 'upper head datum'), point, atol=1e-10, rtol=0)):
        raise ValueError('Upper head datum differs from its native canthal registration')
    return point.tolist()


def validate_upper_view_samples(observations, views, catalog_hash, catalog):
    entries = {r['id']: r for r in catalog['rows']}
    if len(entries) != len(catalog['rows']):
        raise ValueError('Unique upper catalog observations required')
    observations = {o['id']: o for o in observations}
    for view in views:
        ids = {view['canonicalObservation'], *[s['observation'] for s in view['tissueTrack']['samples']]}
        for observation_id in ids:
            binding = observations[observation_id]['upperIncisal2D']
            if (binding['catalog']['sha256'] != catalog_hash
                    or entries[binding['rowId']].get('pose') != view['pose']):
                raise ValueError('Upper photo datum must belong to its acquired view')
        if (view['upperAttachmentEvidenceSha256'] != catalog_hash or not any(
                r.get('pose') == view['pose'] and r['opening'] == .5
                and not r.get('articulator', False) and r['point'] == view['upperAttachment']
                for r in catalog['rows'])):
            raise ValueError('Upper target must use the observed half-open central datum in its view')


def checked_upper_catalog(catalog):
    if (catalog.get('kind') != 'observed-upper-central-incisor-targets-v1'
            or catalog.get('coordinateFrameKind') != COORDINATE_KIND
            or not isinstance(catalog.get('rows'), list) or not 1 <= len(catalog['rows']) <= 128
            or record(checked(catalog['method']))['sha256'] != record(upper_incisal_2d.__file__)['sha256']
            or record(checked(catalog['directionalEngine']))['sha256'] != record(lower_incisal_2d.__file__)['sha256']):
        raise ValueError('Bound active upper method and directional engine required')


def replay_upper_catalog(catalog, reference_eyes, head_frame):
    """Remeasure all photographed datums, including half-open upper targets."""
    checked_upper_catalog(catalog)
    results = []
    for entry in catalog['rows']:
        measurement = read(checked(entry['sourceMeasurement']))
        rows = [r for r in measurement['rows'] if r['id'] == entry['measurementRowId']]
        if len(rows) != 1:
            raise ValueError('Unique measured upper catalog source required')
        row = measurement_rgb_row(rows[0], entry['sourceMeasurement'])
        acquisition = validate_catalog_acquisition_state(entry, row)
        checked(row['rgb'])
        normalization = read(checked(entry['normalization']))
        generation = read(checked(entry['generation']))
        if (normalization.get('operation') != 'square-lanczos-to-768-v1'
                or normalization['source'] != entry['native']
                or normalization['output']['sha256'] != row['rgb']['sha256']
                or entry['generation']['sha256'] != entry['generationSha256']):
            raise ValueError('Upper datum native lineage differs from its measurement')
        validate_support_generation(entry, row, generation)
        with Image.open(checked(entry['native'])) as image:
            if image.mode != 'RGB':
                raise ValueError('Native upper datum RGB required')
            native_rgb = np.array(image)
        evidence = read(checked(entry['measurement']))
        checked(entry['overlay'])
        replay_upper_incisal(native_rgb, evidence)
        point = validate_upper_incisal_datum(entry, evidence, entry['native'], row['rgb']['sha256'],
            entry['generationSha256'], canthal_frame(row), reference_eyes, head_frame, native_rgb.shape[0])
        results.append(dict(id=entry['id'], native=entry['native'], measurement=entry['measurement'],
            point=point, acquisition=acquisition, nativeReplayExactlyEqual=True))
    return results


def checked_upper_incisal(observation, row, source_eyes, reference_eyes, head_frame, native_rgb):
    binding = observation['upperIncisal2D']
    catalog = read(checked(binding['catalog']))
    checked_upper_catalog(catalog)
    entries = [r for r in catalog['rows'] if r['id'] == binding['rowId']]
    if len(entries) != 1:
        raise ValueError('Unique bound upper central-incisor observation required')
    entry = entries[0]
    evidence = read(checked(entry['measurement']))
    checked(entry['overlay'])
    replay_upper_incisal(native_rgb, evidence)
    point = validate_upper_incisal_datum(entry, evidence, observation['native'], row['rgb']['sha256'],
        observation['generation']['sha256'], source_eyes, reference_eyes, head_frame, native_rgb.shape[0])
    # Equal-column edge samples describe the observed incisal curve for contact.
    # They are neither the central datum nor cross-view anatomical landmarks.
    edge = measured_oral.measure_incisal(row, measured_oral.measure_seam(row))
    upper_incisal_point(edge)
    points = head_points(np.asarray([p['pixel'] for p in edge['points']]),
        source_eyes, reference_eyes, head_frame)
    return point, points.tolist(), dict(kind=catalog['kind'], catalog=binding['catalog'],
        rowId=binding['rowId'], measurement=entry['measurement'], reviewedOverlay=entry['overlay'],
        datum=catalog['datum'], crownGateRequalified=False, equalColumnEdgeSamples=edge)


def checked_cavity_boundary(observation, row, native_size):
    """Every photograph, including support, binds its own reviewed boundary."""
    if observation.get('mobileBoundary') is not None:
        if observation.get('cavityBoundary') is not None:
            raise ValueError('One native coverage observable per oral source required')
        binding = observation['mobileBoundary']
        reviewed_lip_boundaries.load_mobile_labial_boundary({**row, 'observedMobileLabialBoundary': binding})
        trace = read(checked(binding['trace']))
        if trace['native'] != observation['native'] or binding['normalization'] != observation['normalization']:
            raise ValueError('Mobile oral boundary differs from native photographic source')
        return np.array(trace['upper'], dtype=float), np.array(trace['lower'], dtype=float), trace, binding
    binding = observation.get('cavityBoundary')
    if not isinstance(binding, dict) or set(binding) != {'contour', 'review'}:
        raise ValueError('Every oral photograph needs its reviewed cavity boundary')
    contour = read(checked(binding['contour']))
    review = read(checked(binding['review']))
    if (review.get('kind') != 'observed-native-cavity-boundary-review-v1'
            or review.get('contour') != binding['contour']
            or review.get('native') != observation['native']
            or review.get('boundaryVisuallyReviewed') is not True
            or review.get('photographedEnamelPreserved') is not True):
        raise ValueError('Cavity boundary review must bind this native photograph and trace')
    checked(review['overlay'])
    upper, lower = observed_cavity_mask.validate_contour(contour, observation['native'],
        row['rgb']['sha256'], [native_size, native_size])
    return upper, lower, contour, binding


def restrict_reviewed_cavity(rgba, sampling, observation, row, source_eyes,
                            reference_eyes, head_frame, native_size):
    """Diagnostic restriction retained for reproducing the causal experiment.

    Production extraction below derives coverage from the reviewed contour,
    since the old landmark alpha also erased genuinely photographed material.
    """
    if (rgba.dtype != np.uint8 or rgba.ndim != 3 or rgba.shape[2] != 4
            or min(rgba.shape[:2]) < 2):
        raise ValueError('A cavity chart needs at least two texel centres per axis')
    upper, lower, contour, binding = checked_cavity_boundary(observation, row, native_size)
    bounds = sampling['bounds']
    h, w = rgba.shape[:2]
    x = bounds[0] + (np.arange(w)+.5)*(bounds[2]-bounds[0])/w
    y = bounds[1] + (np.arange(h)+.5)*(bounds[3]-bounds[1])/h
    coordinates = source_points(np.stack(np.meshgrid(x, y), -1), source_eyes, reference_eyes, head_frame)
    native_xy = (coordinates+.5)*native_size/768-.5
    steps = np.array([native_xy[0, 1]-native_xy[0, 0], native_xy[1, 0]-native_xy[0, 0]])
    restricted, premultiplied, mask = observed_cavity_mask.restrict_alpha(rgba, native_xy, steps, upper, lower)
    evidence = dict(kind='reviewed-native-cavity-alpha-restriction-v1', binding=binding,
        method=record(observed_cavity_mask.__file__), uncertaintyNativePx=contour.get('uncertaintyPx', contour.get('uncertaintyNativePx')),
        sourceRGBExactlyUnchanged=bool(np.array_equal(restricted[:, :, :3], rgba[:, :, :3])),
        alphaNeverIncreases=bool(np.all(restricted[:, :, 3] <= rgba[:, :, 3])),
        changedAlphaPixels=int((restricted[:, :, 3] != rgba[:, :, 3]).sum()),
        boundsAndDimensionsUnchanged=True, hiddenTissueInvented=False, runtimeCoverageAccepted=False)
    return restricted, premultiplied, mask, evidence


def extract_reviewed_cavity(native_rgb, observation, row, source_eyes,
                           reference_eyes, head_frame, source_frame, grid_step):
    upper, lower, contour, binding = checked_cavity_boundary(observation, row, native_rgb.shape[0])
    rgba, premultiplied, mask, sampling = native_cavity_chart.extract(native_rgb,
        source_eyes, reference_eyes, head_frame, source_frame, grid_step, upper, lower)
    evidence = dict(kind='reviewed-native-cavity-coverage-v1', binding=binding,
        method=record(native_cavity_chart.__file__), coverageMethod=record(observed_cavity_mask.__file__),
        uncertaintyNativePx=contour.get('uncertaintyPx', contour.get('uncertaintyNativePx')), rgbSampling='single-native-bilinear',
        coverageAuthority='reviewed-native-cavity-contour', legacyLandmarkAlphaUsed=False,
        commissureFrameClampApplied=False, hiddenTissueInvented=False, runtimeCoverageAccepted=False)
    return rgba, premultiplied, mask, sampling, evidence


def restrict_support_region(rgba, bounds, source_eyes, reference_eyes, head_frame,
                            native_size, region):
    """A reviewed native region can remove photographic alpha, never add it."""
    if region.get('reviewed') is not True or region.get('plate') not in ('upper', 'lower'):
        raise ValueError('Reviewed dental support region required')
    return restrict_native_region(rgba, bounds, source_eyes, reference_eyes, head_frame,
                                  native_size, region.get('polygon'))


def restrict_native_region(rgba, bounds, source_eyes, reference_eyes, head_frame,
                           native_size, polygon):
    """Apply an acquired semantic region; never create or dilate photo alpha."""
    polygon = np.asarray(polygon, dtype=float)
    if (polygon.ndim != 2 or polygon.shape[1] != 2 or not 3 <= len(polygon) <= 512
            or not np.isfinite(polygon).all() or np.any(polygon < 0) or np.any(polygon >= native_size)
            or len({tuple(p) for p in polygon}) != len(polygon)):
        raise ValueError('Bounded reviewed native support polygon required')
    def cross(a, b, c):
        return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
    area = abs(sum(polygon[i, 0]*polygon[(i+1) % len(polygon), 1]
                   - polygon[(i+1) % len(polygon), 0]*polygon[i, 1] for i in range(len(polygon)))) / 2
    if area < 1:
        raise ValueError('Observed support polygon has no area')
    for i, a in enumerate(polygon):
        b = polygon[(i+1) % len(polygon)]
        for j in range(i+2, len(polygon)):
            if i == 0 and j == len(polygon)-1:
                continue
            c, d = polygon[j], polygon[(j+1) % len(polygon)]
            if (cross(a,b,c)*cross(a,b,d) <= 0 and cross(c,d,a)*cross(c,d,b) <= 0
                    and np.all(np.maximum(np.minimum(a,b), np.minimum(c,d))
                               <= np.minimum(np.maximum(a,b), np.maximum(c,d)))):
                raise ValueError('Self-intersecting support polygon')
    if rgba.dtype != np.uint8 or rgba.ndim != 3 or rgba.shape[2] != 4:
        raise ValueError('Photographic RGBA required')
    bounds = chart.finite(bounds, (4,), 'support bounds')
    if np.any(bounds[2:] <= bounds[:2]):
        raise ValueError('Ordered support bounds required')
    native_mask = Image.new('L', (native_size, native_size), 0)
    ImageDraw.Draw(native_mask).polygon([tuple(p) for p in polygon], fill=255)
    h, w = rgba.shape[:2]
    x = bounds[0] + (np.arange(w)+.5)*(bounds[2]-bounds[0])/w
    y = bounds[1] + (np.arange(h)+.5)*(bounds[3]-bounds[1])/h
    xy = source_points(np.stack(np.meshgrid(x,y), -1), source_eyes, reference_eyes, head_frame)
    native_xy = (xy+.5)*native_size/768-.5
    mask = np.clip(chart.remap(np.array(native_mask, dtype=float), native_xy)/255, 0, 1)
    restricted = rgba.copy()
    restricted[:, :, 3] = np.rint(rgba[:, :, 3]*mask).astype(np.uint8)
    if not restricted[:, :, 3].any():
        raise ValueError('Reviewed support region has no photographed coverage')
    if not np.all(restricted[:, :, 3] <= rgba[:, :, 3]):
        raise ValueError('Support mask cannot increase photographed alpha')
    premultiplied = restricted.copy()
    premultiplied[:, :, :3] = np.rint(restricted[:, :, :3].astype(float)*restricted[:, :, 3:4]/255).astype(np.uint8)
    return restricted, premultiplied, np.rint(mask*255).astype(np.uint8)


def validate_support_views(observations, views):
    by = {o['id']: o for o in observations}
    if len(by) != len(observations):
        raise ValueError('Unique support observations required')
    used = set()
    for view in views:
        support = view.get('support')
        if not isinstance(support, dict) or set(support) != {'upper', 'lower'}:
            raise ValueError('Explicit upper/lower support references required')
        for plate, ident in support.items():
            if ident is None:
                continue
            o = by.get(ident)
            if not o or o.get('plate') != plate or o.get('viewPose') != view['pose']:
                raise ValueError('Support must belong to its acquired view and plate')
            used.add(ident)
    if used != set(by):
        raise ValueError('Unreferenced support observation')


def prepare_support_observation(observation, index, output, ref, reference_eyes,
                                head_frame, grid_step):
    if 'cropSource' in observation:
        return observed_oral_crop.prepare(observation, index, output, ref, reference_eyes, head_frame, grid_step)
    generation = read(checked(observation['generation']))
    normalization = read(checked(observation['normalization']))
    measurement = read(checked(observation['measurement']))
    rows = [r for r in measurement['rows'] if r['id'] == observation['rowId']]
    if len(rows) != 1:
        raise ValueError('Unique measured support photograph required')
    row = measurement_rgb_row(rows[0], observation['measurement'])
    checked(row['rgb']); checked(normalization['output'])
    native_path = checked(observation['native'])
    validate_support_generation(observation, row, generation)
    if (normalization.get('operation') != 'square-lanczos-to-768-v1'
            or normalization['source'] != observation['native'] or any(normalization['output'][k] != row['rgb'][k] for k in ('sha256', 'bytes'))):
        raise ValueError('Support photograph lineage differs from measured pixels')
    pose = chart.finite(observation['viewPose'], (2,), 'support view')
    plate = observation['plate']
    if np.abs(pose).max() > 1 or plate not in ('upper', 'lower'):
        raise ValueError('Acquired support pose and plate required')
    with Image.open(native_path) as image:
        if image.mode != 'RGB':
            raise ValueError('Unmodified support RGB photograph required')
        native_rgb = np.array(image)
    proof = read(checked(observation['incisalMeasurement']))
    review = read(checked(observation['incisalReview']))
    method = upper_incisal_2d if plate == 'upper' else lower_incisal_2d
    if (proof.get('native') != observation['native']
            or proof.get('algorithm') != record(method.__file__)
            or review.get('localizationReviewed') is not True
            or review.get('measurement') != observation['incisalMeasurement']
            or review.get('native') != observation['native'] or review.get('viewPose') != observation['viewPose']
            or review.get('plate') != plate or review.get('sourceRgbSha256') != row['rgb']['sha256']
            or review.get('generationSha256') != observation['generation']['sha256']):
        raise ValueError('Reviewed anatomical support datum must bind its native photograph')
    checked(review['overlay'])
    (replay_upper_incisal if plate == 'upper' else replay_lower_incisal)(native_rgb, proof)
    source_eyes = canthal_frame(row)
    point = head_points((np.array(proof['point'])+.5)*768/native_rgb.shape[0]-.5,
                        source_eyes, reference_eyes, head_frame)
    if np.abs(point).max() > 4:
        raise ValueError('Bounded observed support attachment required')
    source_frame = chart.source_frame(row, ref['frame'])
    rgba, _, cavity_mask, sampling, cavity_evidence = extract_reviewed_cavity(native_rgb, observation, row,
        source_eyes, reference_eyes, head_frame, source_frame, grid_step)
    cavity_mask_path = output/f'oral-{index:03d}-cavity-mask.png'
    Image.fromarray(cavity_mask).save(cavity_mask_path)
    region = read(checked(observation['admissibleRegion']))
    if region.get('source') != observation['native'] or region.get('plate') != plate:
        raise ValueError('Support region must bind its native source and plate')
    restricted, premultiplied, mask = restrict_support_region(rgba, sampling['bounds'], source_eyes,
        reference_eyes, head_frame, native_rgb.shape[0], region)
    png, raw = output/f'oral-{index:03d}.png', output/f'oral-{index:03d}-premultiplied.rgba'
    mask_path = output/f'oral-{index:03d}-admissible-mask.png'
    Image.fromarray(restricted).save(png)
    raw.write_bytes(premultiplied.tobytes(order='C'))
    Image.fromarray(mask).save(mask_path)
    evidence = dict(kind='native-observed-oral-support-evidence-v1', input=observation,
        nativeMeasurementReplayExactlyEqual=True, sourceRgb=row['rgb'], sampling=sampling,
        sourceCanthalFrame=source_eyes.tolist(), registration=point.tolist(),
        cavityBoundary=cavity_evidence, cavityMask=record(cavity_mask_path),
        admissibleMask=record(mask_path), png=record(png), premultiplied=record(raw),
        sourceRGBExactlyUnchanged=bool(np.array_equal(rgba[:, :, :3],restricted[:, :, :3])),
        maskAlphaNeverExceedsPhotographicAlpha=bool(np.all(restricted[:, :, 3] <= rgba[:, :, 3])),
        originalNonzeroAlphaPixels=int((rgba[:, :, 3]>0).sum()), restrictedNonzeroAlphaPixels=int((restricted[:, :, 3]>0).sum()),
        syntheticOrRecoloredPixels=False, visualAccepted=False, productionAccepted=False)
    whole = None
    if 'wholeUpperArcade' in observation:
        binding = observation['wholeUpperArcade']
        if not isinstance(binding, dict) or set(binding) != {'partition', 'partitionReview', 'contacts', 'contactsReview'}:
            raise ValueError('Explicit whole upper source evidence required')
        proofs = {key: read(checked(value)) for key, value in binding.items()}
        contact_rows = [r for r in proofs['contacts'].get('rows', [])
                        if r.get('observation') == observation['id']]
        if len(contact_rows) != 1:
            raise ValueError('One source contact observation required')
        windows = contact_rows[0].get('nativeProbeWindows')
        columns = contact_rows[0].get('probeColumns768')
        if windows is not None:
            if columns is not None:
                raise ValueError('Declare one reviewed upper contact method')
            edge = whole_upper_arcade.measure_native_contacts(row, native_rgb, windows)
        else:
            edge = measured_oral.measure_incisal(row, measured_oral.measure_seam(row),
                probe_columns=columns)
        upper_incisal_point(edge)
        contacts = head_points(np.asarray([p['pixel'] for p in edge['points']]),
                               source_eyes, reference_eyes, head_frame)
        native_curve = whole_upper_arcade.validate_source(observation, binding,
            proofs['partition'], proofs['partitionReview'], proofs['contacts'],
            proofs['contactsReview'], edge, contacts, native_rgb.shape[0])
        curve = head_points((native_curve+.5)*768/native_rgb.shape[0]-.5,
                            source_eyes, reference_eyes, head_frame)
        whole_upper_arcade.validate_chart(curve, contacts, sampling['bounds'])
        evidence['wholeUpperArcade'] = dict(binding=binding, nativeCurve=native_curve.tolist(),
            lowerBoundary=curve.tolist(), contactPoints=contacts.tolist(),
            equalColumnEdgeSamples=edge, method=record(whole_upper_arcade.__file__),
            canonicalUpperFallback=False, sourcePixelsChanged=False, globalDatumChanged=False,
            contactIndicesAreAnatomicalCorrespondences=False, runtimeAccepted=False)
        whole = dict(kind='single-observed-upper-arcade-v1', lowerBoundary=curve.tolist(),
                     contactPoints=contacts.tolist())
    evidence_path = output/f'oral-{index:03d}-evidence.json'
    write(evidence_path, evidence)
    descriptor = dict(role='support', id=observation['id'], sourceRgbSha256=row['rgb']['sha256'],
        generationSha256=observation['generation']['sha256'], evidenceSha256=record(evidence_path)['sha256'],
        viewPose=pose.tolist(), plate=plate, registration=point.tolist(),
        admissibleRegionEvidenceSha256=observation['admissibleRegion']['sha256'],
        texture=dict(imageRef=index,width=rgba.shape[1],height=rgba.shape[0],bounds=sampling['bounds'],
                     coordinateConvention='outer-texel-edges',premultiplied=True))
    if whole is not None:
        descriptor['wholeUpperArcade'] = dict(**whole, evidenceSha256=record(evidence_path)['sha256'])
    return descriptor, dict(imageRef=index,png=record(png),rgba=record(raw),size=[rgba.shape[1],rgba.shape[0]]), rgba.nbytes


def validate_buccal_boundary_reference(region, binding):
    """Reuse the exact boundary proof already checked for this photograph."""
    boundary = binding.get('trace', binding.get('contour'))
    if boundary is None or region.get('boundary') != boundary:
        raise ValueError('Buccal source boundary differs from its reviewed native region')


def prepare_buccal_observation(observation, index, output, ref, reference_eyes,
                               head_frame, grid_step):
    generation = read(checked(observation['generation']))
    normalization = read(checked(observation['normalization']))
    measurement = read(checked(observation['measurement']))
    rows = [r for r in measurement['rows'] if r['id'] == observation['rowId']]
    if len(rows) != 1:
        raise ValueError('Unique native buccal measurement required')
    row = measurement_rgb_row(rows[0], observation['measurement'])
    checked(row['rgb']); checked(normalization['output'])
    native_path = checked(observation['native'])
    validate_support_generation(observation, row, generation)
    if (normalization.get('operation') != 'square-lanczos-to-768-v1'
            or normalization.get('originalPreserved') is not True
            or normalization.get('creativeRetouch') is not False
            or normalization['source'] != observation['native']
            or any(normalization['output'][k] != row['rgb'][k] for k in ('sha256', 'bytes'))):
        raise ValueError('Buccal native photographic lineage differs')
    regions = read(checked(observation['regions']))
    review = read(checked(observation['regionReview']))
    if (review.get('kind') != 'native-soft-buccal-regions-review-v1'
            or review.get('regions') != observation['regions']
            or review.get('sourceRegionsReviewed') is not True
            or review.get('rigidDentalPixelsIncluded') is not False
            or review.get('centralTongueIncluded') is not False
            or review.get('sourceOnly') is not True):
        raise ValueError('Independent acquired soft-only region review required')
    pose = chart.finite(observation['viewPose'], (2,), 'buccal view')
    selected = [r for r in regions['rows'] if r['native'] == observation['native']]
    if len(selected) != 1 or np.abs(pose).max() > 1:
        raise ValueError('Unique source-bound buccal regions required')
    region = selected[0]
    if (region.get('coordinateConvention') != 'native-pixel-centres'
            or region.get('materialRole') != 'acquired-soft-buccal-wall-and-shadow'
            or region.get('teethIncluded') is not False
            or not 1 <= len(region.get('regions', [])) <= 8):
        raise ValueError('Bounded native soft regions required')
    with Image.open(native_path) as image:
        if image.mode != 'RGB':
            raise ValueError('Unmodified native RGB required')
        native_rgb = np.array(image)
    source_eyes = canthal_frame(row)
    upper, lower, trace, binding = checked_cavity_boundary(observation, row, native_rgb.shape[0])
    validate_buccal_boundary_reference(region, binding)
    rgba, _, cavity_mask, sampling = native_cavity_chart.extract(native_rgb, source_eyes,
        reference_eyes, head_frame, chart.source_frame(row, ref['frame']), grid_step, upper, lower)
    masks = [restrict_native_region(rgba, sampling['bounds'], source_eyes, reference_eyes,
              head_frame, native_rgb.shape[0], polygon)[2] for polygon in region['regions']]
    mask = np.maximum.reduce(masks)
    restricted = rgba.copy()
    restricted[:, :, 3] = np.rint(rgba[:, :, 3].astype(float)*mask/255).astype(np.uint8)
    premultiplied = restricted.copy()
    premultiplied[:, :, :3] = np.rint(restricted[:, :, :3].astype(float)*restricted[:, :, 3:4]/255).astype(np.uint8)
    if not np.all(restricted[:, :, 3] <= rgba[:, :, 3]):
        raise ValueError('Soft region cannot increase photographic coverage')
    curves = {key: head_points((points+.5)*768/native_rgb.shape[0]-.5,
               source_eyes, reference_eyes, head_frame).tolist() for key, points in [('upper', upper), ('lower', lower)]}
    for curve in curves.values():
        if not 3 <= len(curve) <= 33 or any(b[0] <= a[0] for a, b in zip(curve, curve[1:])):
            raise ValueError('Ordered bounded buccal chart curves required')
    for x in sorted({p[0] for curve in curves.values() for p in curve})[1:-1]:
        values = [np.interp(x, np.array(curves[key])[:, 0], np.array(curves[key])[:, 1]) for key in ['upper', 'lower']]
        if values[1] <= values[0]:
            raise ValueError('Acquired buccal chart inverts')
    png, raw = output/f'oral-{index:03d}.png', output/f'oral-{index:03d}-premultiplied.rgba'
    mask_path = output/f'oral-{index:03d}-admissible-mask.png'
    cavity_path = output/f'oral-{index:03d}-cavity-mask.png'
    Image.fromarray(restricted).save(png); raw.write_bytes(premultiplied.tobytes(order='C'))
    Image.fromarray(mask).save(mask_path); Image.fromarray(cavity_mask).save(cavity_path)
    evidence_path = output/f'oral-{index:03d}-evidence.json'
    native_chart, native_chart_hash = native_chart_binding(source_eyes, reference_eyes, head_frame, native_rgb.shape)
    write(evidence_path, dict(kind='native-soft-buccal-chart-evidence-v1', input=observation,
        nativeChart=native_chart, nativeChartSha256=native_chart_hash,
        sourceRgb=row['rgb'], sampling=sampling, cavityBoundary=dict(kind='reviewed-native-mobile-labial-coverage-v1', binding=binding), sourceCanthalFrame=source_eyes.tolist(),
        boundary=curves, admissibleMask=record(mask_path), cavityMask=record(cavity_path),
        png=record(png), premultiplied=record(raw), sourceRGBExactlyUnchanged=True,
        maskAlphaNeverExceedsPhotographicAlpha=True, dentalAttachmentChanged=False,
        syntheticOrRecoloredPixels=False, visualAccepted=False, productionAccepted=False))
    descriptor = dict(role='buccal', id=observation['id'], sourceRgbSha256=row['rgb']['sha256'],
        nativeChartSha256=native_chart_hash,
        generationSha256=observation['generation']['sha256'], evidenceSha256=record(evidence_path)['sha256'],
        viewPose=pose.tolist(), boundary=curves, admissibleRegionEvidenceSha256=observation['regionReview']['sha256'],
        texture=dict(imageRef=index, width=rgba.shape[1], height=rgba.shape[0], bounds=sampling['bounds'],
                     coordinateConvention='outer-texel-edges', premultiplied=True))
    return descriptor, dict(imageRef=index, png=record(png), rgba=record(raw), size=[rgba.shape[1], rgba.shape[0]]), rgba.nbytes


def prepare_scene(manifest_path, output, *, legacy_replay=False):
    manifest_path, output = Path(manifest_path).resolve(), Path(output).resolve()
    data = read(manifest_path)
    anatomy_reviews = preflight_dental_anatomy(data, legacy_replay=legacy_replay)
    v3 = data.get('kind') in ('photographic-oral-scene-input-v3', CURRENT_INPUT_KIND)
    v2 = v3 or data.get('kind') == 'photographic-oral-scene-input-v2'
    buccal_observations = data.get('buccalObservations', [])
    support_observations = data.get('supportObservations', [])
    if (data.get('kind') not in (INPUT_KIND, 'photographic-oral-scene-input-v2', 'photographic-oral-scene-input-v3', CURRENT_INPUT_KIND)
            or data.get('coordinateFrameKind') != COORDINATE_KIND
            or not isinstance(support_observations, list) or (support_observations and not v2)
            or not 2 <= len(data.get('observations', [])) <= 64
            or not isinstance(buccal_observations, list) or (buccal_observations and not v3)
            or len(data['observations'])+len(support_observations)+len(buccal_observations)>64):
        raise ValueError('Bounded declarative oral scene observations required')
    if output.exists():
        raise FileExistsError('Fresh observed oral scene output required')
    reference = data['reference']
    reference_measurement = read(checked(reference['measurement']))
    ref_row = measurement_rgb_row(next(r for r in reference_measurement['rows'] if r['id'] == reference['rowId']), reference['measurement'])
    reference_sha = ref_row['rgb']['sha256']
    checked(ref_row['rgb'])
    chart_evidence = read(checked(reference['chartEvidence']))
    for key in reference['chartEvidencePath']:
        chart_evidence = chart_evidence[key]
    if chart_evidence != reference['chart']:
        raise ValueError('Declared head chart differs from its bound evidence')
    ref = chart.checked_reference(reference['chart'], 'declared reference')
    reference_eyes = canthal_frame(ref_row)
    head_frame = ref['frame']
    if data['baseRgbSha256'] != reference_sha:
        raise ValueError('Scene base differs from the measured neutral photograph')
    ids = [r['id'] for r in data['observations']]
    if len(set(ids)) != len(ids) or any(not isinstance(i, str) or not 1 <= len(i) <= 128 for i in ids):
        raise ValueError('Unique bounded observation identifiers required')
    views = copy.deepcopy(data['views'])
    view_evidence = data['viewEvidence']
    for evidence in view_evidence:
        checked(evidence)
    validate_views(views, ids, {e['sha256'] for e in view_evidence})
    all_ids = ids+[o['id'] for o in support_observations]+[o['id'] for o in buccal_observations]
    if len(set(all_ids)) != len(all_ids) or any(not isinstance(i,str) or not 1<=len(i)<=128 for i in all_ids):
        raise ValueError('Unique bounded observation identifiers required')
    if v2:
        validate_support_views(support_observations, views)
    if v3:
        by_buccal = {o['id']: o for o in buccal_observations}
        if len(by_buccal) != len(views) or {v.get('buccalObservation') for v in views} != set(by_buccal):
            raise ValueError('One acquired buccal source per explicit view required')
        for view in views:
            if by_buccal[view['buccalObservation']]['viewPose'] != view['pose']:
                raise ValueError('Buccal material belongs to a different view')
    lower_catalogs = {o['lowerIncisal2D']['catalog']['sha256'] for o in data['observations']}
    if len(lower_catalogs) != 1:
        raise ValueError('One consistent lower incisal datum convention required')
    lower_catalog_hash = next(iter(lower_catalogs))
    lower_catalog = read(checked(data['observations'][0]['lowerIncisal2D']['catalog']))
    validate_lower_view_samples(data['observations'], views, lower_catalog_hash, lower_catalog)
    lower_replay = replay_lower_catalog(lower_catalog, reference_eyes, head_frame)
    upper_catalogs = {o['upperIncisal2D']['catalog']['sha256'] for o in data['observations']}
    if len(upper_catalogs) != 1:
        raise ValueError('One consistent upper central-incisor datum convention required')
    upper_catalog_hash = next(iter(upper_catalogs))
    upper_catalog = read(checked(data['observations'][0]['upperIncisal2D']['catalog']))
    validate_upper_view_samples(data['observations'], views, upper_catalog_hash, upper_catalog)
    upper_replay = replay_upper_catalog(upper_catalog, reference_eyes, head_frame)
    output.mkdir()
    write(output / 'lower-catalog-native-replay.json', dict(method=record(lower_incisal_2d.__file__),
        catalog=data['observations'][0]['lowerIncisal2D']['catalog'], observations=lower_replay))
    write(output / 'upper-catalog-native-replay.json', dict(method=record(upper_incisal_2d.__file__),
        directionalEngine=record(lower_incisal_2d.__file__),
        catalog=data['observations'][0]['upperIncisal2D']['catalog'], observations=upper_replay))
    coordinates = dict(kind=COORDINATE_KIND, referenceRgb=ref_row['rgb'],
        referenceMeasurement=reference['measurement'], chartEvidence=reference['chartEvidence'],
        canthalFrame=reference_eyes.tolist(), mouthFrame=head_frame.tolist(), manifest=record(manifest_path))
    write(output / 'coordinate-frame.json', coordinates)
    scene = dict(kind='photographic-oral-scene-v3' if v3 else 'photographic-oral-scene-v2' if v2 else SCENE_KIND, baseRgbSha256=reference_sha,
        coordinateFrame=dict(kind=coordinates['kind'], evidenceSha256=record(output / 'coordinate-frame.json')['sha256']), observations=[], views=views)
    if 'softTissueTransport' in data:
        if data['kind'] != CURRENT_INPUT_KIND or data['softTissueTransport'] != 'live-native-aperture-v1':
            raise ValueError('Live native aperture transport requires v4 source authoring')
        scene['softTissueTransport'] = data['softTissueTransport']
    materials, rgba_bytes = [], 0
    for index, observation in enumerate(data['observations']):
        visibility = observation['visibility']
        if (not isinstance(visibility, dict) or set(visibility) != set(measured_oral.SEMANTICS)
                or any(type(v) is not bool for v in visibility.values())):
            raise ValueError('Explicit observed visibility required')
        checked(observation['visualReview'])
        generation = read(checked(observation['generation']))
        normalization = read(checked(observation['normalization']))
        measurement = read(checked(observation['measurement']))
        row = measurement_rgb_row(next(r for r in measurement['rows'] if r['id'] == observation['rowId']), observation['measurement'])
        checked(row['rgb'])
        native_path = checked(observation['native'])
        if (normalization.get('operation') != 'square-lanczos-to-768-v1' or
                normalization['source'] != observation['native'] or normalization['output']['sha256'] != row['rgb']['sha256']):
            raise ValueError('Native photograph, normalization and measured generation lineage differ')
        validate_support_generation(observation, row, generation)
        with Image.open(native_path) as image:
            if image.mode != 'RGB':
                raise ValueError('Unmodified native RGB photograph required')
            native_rgb = np.array(image)
        source_eyes = canthal_frame(row)
        source_frame = chart.source_frame(row, ref['frame'])
        rgba, premultiplied, cavity_mask, sampling, cavity_evidence = extract_reviewed_cavity(native_rgb,
            observation, row, source_eyes, reference_eyes, head_frame, source_frame, data['gridStep'])
        cavity_mask_path = output/f'oral-{index:03d}-cavity-mask.png'
        Image.fromarray(cavity_mask).save(cavity_mask_path)
        rgba_bytes += rgba.nbytes
        if rgba_bytes > MAX_RGBA_BYTES:
            raise ValueError('Observed oral image resource limit')
        png = output / f'oral-{index:03d}.png'
        raw = output / f'oral-{index:03d}-premultiplied.rgba'
        Image.fromarray(rgba).save(png)
        raw.write_bytes(premultiplied.tobytes(order='C'))
        registration, dental = measured_oral.measured_registration(row, visibility, sampling['sourceSupportBounds'])
        lower_head, lower_evidence = checked_lower_incisal(observation, row, source_eyes,
            reference_eyes, head_frame, native_rgb)
        upper_head, points, upper_evidence = checked_upper_incisal(observation, row,
            source_eyes, reference_eyes, head_frame, native_rgb)
        # The current two-attachment scene requires two observed attachments.
        # A failed gate leaves its extracted pixels and raw evidence intact.
        native_chart, native_chart_hash = native_chart_binding(source_eyes, reference_eyes, head_frame, native_rgb.shape)
        evidence = dict(kind='native-common-oral-observation-evidence-v1', id=observation['id'],
            nativeChart=native_chart, nativeChartSha256=native_chart_hash,
            sourceRgb=row['rgb'], native=observation['native'], generation=observation['generation'],
            normalization=observation['normalization'], measurement=observation['measurement'],
            sourceCanthalFrame=source_eyes.tolist(), sourceMouthFrame=source_frame.tolist(), sampling=sampling,
            cavityBoundary=cavity_evidence, cavityMask=record(cavity_mask_path), dental=dental,
            lowerIncisal2D=lower_evidence, upperIncisal2D=upper_evidence,
            png=record(png), premultiplied=record(raw),
            partition=observation['partition'], visualReview=observation['visualReview'], visibility=visibility,
            sourceRgbEdited=False, previousAtlasRgbUsed=False, addedLipIngredients=False,
            cavityBoundaryReviewed=True, visualAccepted=False)
        write(output / f'oral-{index:03d}-evidence.json', evidence)
        if len(points) != 5 or any(points[i][0] >= points[i + 1][0] for i in range(4)):
            raise ValueError('Five ordered measured upper edge points required')
        partition = validate_partition(read(checked(observation['partition'])), row['rgb']['sha256'], reference_sha)
        descriptor = dict(id=observation['id'], sourceRgbSha256=row['rgb']['sha256'],
            nativeChartSha256=native_chart_hash,
            generationSha256=observation['generation']['sha256'], evidenceSha256=record(output / f'oral-{index:03d}-evidence.json')['sha256'],
            texture=dict(imageRef=index, width=rgba.shape[1], height=rgba.shape[0], bounds=sampling['bounds'],
                coordinateConvention='outer-texel-edges', premultiplied=True),
            registration=dict(upper=upper_head, lower=lower_head),
            upperEdgePoints=points, partition={**partition, 'evidenceSha256': observation['partition']['sha256']})
        descriptor['visibility'] = copy.deepcopy(visibility)
        if v2:
            descriptor['role'] = 'articulated'
        scene['observations'].append(descriptor)
        materials.append(dict(imageRef=index, png=record(png), rgba=record(raw), size=[rgba.shape[1], rgba.shape[0]]))
    for observation in support_observations:
        descriptor, material, size = prepare_support_observation(observation, len(materials), output,
            ref, reference_eyes, head_frame, data['gridStep'])
        rgba_bytes += size
        if rgba_bytes > MAX_RGBA_BYTES:
            raise ValueError('Observed oral image resource limit')
        scene['observations'].append(descriptor)
        materials.append(material)
    for observation in buccal_observations:
        descriptor, material, size = prepare_buccal_observation(observation, len(materials), output,
            ref, reference_eyes, head_frame, data['gridStep'])
        rgba_bytes += size
        if rgba_bytes > MAX_RGBA_BYTES:
            raise ValueError('Observed oral image resource limit')
        scene['observations'].append(descriptor); materials.append(material)
    write(output / 'scene.json', scene)
    evidence = dict(kind='native-photographic-oral-scene-preparation-evidence-v1', sceneFile=record(output / 'scene.json'),
        manifest=record(manifest_path), tool=record(__file__), coordinateFrame=record(output / 'coordinate-frame.json'),
        observations=[record(output / f'oral-{i:03d}-evidence.json') for i in range(len(materials))], viewEvidence=view_evidence,
        lowerCatalogNativeReplay=record(output / 'lower-catalog-native-replay.json'),
        upperCatalogNativeReplay=record(output / 'upper-catalog-native-replay.json'),
        rgbaBytes=rgba_bytes, nativeAnatomyReviews=anatomy_reviews, legacyReplay=legacy_replay,
        visualAccepted=False, productionAccepted=False, encoded=False)
    write(output / 'evidence.json', evidence)
    result = dict(scene=scene, materials=materials, evidence=record(output / 'evidence.json'))
    write(output / 'preparation.json', result)
    return result



def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--legacy-replay', action='store_true',
                        help='Replay historical v1-v3 inputs; never grants new native anatomy acceptance')
    args = parser.parse_args()
    stage = os.environ.get('QUEEN_OFFLINE_STAGE_ROOT')
    if os.environ.get('HF_HUB_OFFLINE') != '1' or not stage or not args.output.resolve().is_relative_to(Path(stage).resolve()):
        raise ValueError('Offline native stage confinement required')
    print(json.dumps(prepare_scene(args.input, args.output, legacy_replay=args.legacy_replay)))


if __name__ == '__main__':
    main()
