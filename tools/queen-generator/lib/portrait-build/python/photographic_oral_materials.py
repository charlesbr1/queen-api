"""Keep each acquired oral interior intact in the existing 256px mouth tile.

Only geometric resampling and measured aperture coverage are applied here.
There is no dental completion, tissue filtering, donor substitution, lighting,
colour correction or inferred palate. Failed dental registration is retained
as evidence; it never deletes the photographed teeth or changes visibility.
"""
import copy
import json
import re
from pathlib import Path

import numpy as np
from PIL import Image

import mouth_chart as chart
import lip_boundaries as boundary
import labial_attachment as metal
from oral_seam import measure as measure_seam
from incisal_edge import measure as measure_incisal
from upper_crown import upper_crown
from calibrate import lower_arch
from lip_contours import closed_seam_chart
from lower_registration import lower_registration
from oral_measurement_error import OralMeasurementFailure


STRATEGY = 'photographic-oral-observations-v1'
INPUT_KIND = 'photographic-oral-observation-inputs-v1'
ANCHOR_POSES = [(0, 0), (-1, 0), (0, -1), (1, 0), (0, 1)]
SEMANTICS = ('upperTeeth', 'lowerTeeth', 'tongue', 'palate')
HASH = re.compile(r'[a-f0-9]{64}\Z')
LOCAL = np.stack(np.meshgrid(np.linspace(-.65, .65, 256),
                            np.linspace(-.25, .40, 128)), -1)


def generation_evidence(row):
    native = row.get('nativeAcquisitionEvidence')
    if native is None:
        return row.get('assistedEvidence', {}).get('toolOutput', {})
    if 'assistedEvidence' in row:
        raise ValueError('Ambiguous photographic acquisition evidence')
    # Import locally: the scene preparer also consumes this material module.
    from photographic_oral_scene import checked, read, validate_support_generation
    output = native['toolOutput']
    generation = read(checked(output))
    if generation.get('schema') != 'queen.imagegen-native-acquisition-output.v1':
        raise ValueError('Explicit native photographic acquisition required')
    observation = dict(native=generation['preservedNativeCopy'], generation=output,
                       normalization=native['normalization'])
    validate_support_generation(observation, row, generation)
    normal = read(checked(native['normalization']))
    if (normal.get('schema') != 'queen.assisted-photo-normalization.v1'
            or normal.get('operation') != 'square-lanczos-to-768-v1'
            or normal.get('source') != observation['native']
            or normal.get('originalPreserved') is not True
            or normal.get('creativeRetouch') is not False
            or any(normal.get('output', {}).get(k) != row['rgb'].get(k)
                   for k in ('sha256', 'bytes'))):
        raise ValueError('Native photographic normalization differs')
    with Image.open(checked(observation['native'])) as source, Image.open(checked(normal['output'])) as normalized:
        if (source.mode != 'RGB' or source.width != source.height or source.width < 768
                or normalized.mode != 'RGB' or normalized.size != (768, 768)
                or source.resize((768, 768), Image.Resampling.LANCZOS).tobytes() != normalized.tobytes()):
            raise ValueError('Native photographic normalization pixels differ')
    return output


def checked_inputs(calibration, measurements):
    """Bind explicit visual claims to each measured ImageGen photograph."""
    value = calibration.get('photographicOral')
    from photographic_articulators import INPUT_KIND as ARTICULATED_INPUT_KIND
    expected_keys = {'kind', 'observations', 'articulators'} if isinstance(value, dict) and value.get('kind') == ARTICULATED_INPUT_KIND else {'kind', 'observations'}
    if (not isinstance(value, dict) or set(value) != expected_keys
            or value['kind'] not in (INPUT_KIND, ARTICULATED_INPUT_KIND) or not isinstance(value['observations'], list)):
        raise ValueError('Explicit photographic oral observations required')
    opened = [row for data in measurements for row in data['rows'] if row['opening'] > 0]
    rows = {row['rgb']['sha256']: row for row in opened}
    if len(opened) != 30 or len(rows) != 30 or len(value['observations']) != 30:
        raise ValueError('Thirty distinct acquired open oral observations required')
    result = {}
    for item in value['observations']:
        if (not isinstance(item, dict) or set(item) != {
                'sourceRgbSha256', 'generationSha256', 'evidenceSha256', 'visibility'}):
            raise ValueError('Unknown or missing photographic oral input property')
        for key in ('sourceRgbSha256', 'generationSha256', 'evidenceSha256'):
            if not isinstance(item[key], str) or not HASH.fullmatch(item[key]):
                raise ValueError('Invalid photographic oral evidence hash')
        source = item['sourceRgbSha256']
        if source not in rows or source in result:
            raise ValueError('Missing, duplicate or foreign oral visibility review')
        visibility = item['visibility']
        if (not isinstance(visibility, dict) or set(visibility) != set(SEMANTICS)
                or any(type(visibility[key]) is not bool for key in SEMANTICS)):
            raise ValueError('Explicit reviewed oral visibility required')
        generation = generation_evidence(rows[source])
        if generation.get('sha256') != item['generationSha256']:
            raise ValueError('Photographic registration belongs to another generation')
        result[source] = copy.deepcopy(item)
    return result


def checked_photo(row):
    source = Path(row['rgb']['path'])
    if chart.sha(source) != row['rgb']['sha256']:
        raise ValueError('Acquired oral photograph changed: ' + row['id'])
    with Image.open(source) as image:
        if image.mode != 'RGB' or image.size != (768, 768):
            raise ValueError('Measured RGB768 photographic oral source required')
        return np.array(image)


def oral_photo(photo, source_frame, x, upper, lower):
    """Sample the complete photo once, retaining its internal occlusions."""
    coordinates = chart.to_pixels(LOCAL, source_frame)
    pixels = np.zeros((128, 256, 4), dtype=np.uint8)
    pixels[:, :, :3] = chart.remap(photo, coordinates)
    mask = boundary.oral_mask(source_frame, x, upper, lower)
    alpha = chart.remap(mask, coordinates) * (np.abs(LOCAL[:, :, 0]) <= .5)
    pixels[:, :, 3] = np.rint(np.clip(alpha, 0, 1) * 255).astype(np.uint8)
    supported = pixels[:, :, 3] > 0
    if not np.any(supported):
        raise OralMeasurementFailure('No acquired oral support', 'photographic-oral-support')
    ys, xs = np.where(supported)
    bounds = [float(LOCAL[0, xs.min(), 0]), float(LOCAL[ys.min(), 0, 1]),
              float(LOCAL[0, xs.max(), 0]), float(LOCAL[ys.max(), 0, 1])]
    return pixels, bounds


def measured_registration(row, visibility, bounds):
    """Register only independently measurable dental bands, without repair.

    Visibility is the reviewer claim, independent of measurement admission.
    A failed band remains visible in RGB and gets a null registration. The
    renderer then uses the other rigid band, or identity when neither resolves.
    """
    registration = {'upper': None, 'lower': None}
    evidence = {}
    for part, semantic in [('upper', 'upperTeeth'), ('lower', 'lowerTeeth')]:
        if not visibility[semantic]:
            evidence[part] = dict(status='not-visible', source='explicit-visual-review')
            continue
        try:
            if part == 'upper':
                seam = measure_seam(row)
                edge = measure_incisal(row, seam)
                if edge['medianNegativeLumaSlope'] > -5:
                    raise OralMeasurementFailure('Upper edge lacks photographed contrast',
                        'upper-attachment', medianNegativeLumaSlope=edge['medianNegativeLumaSlope'],
                        maximumNegativeLumaSlope=-5, edge=edge)
                crown = upper_crown(row, edge)
                bottom = edge['medianIncisalYInSourceMouthFrame']
                centre = float(np.median([p['sourceFrameLocal'][0] for p in edge['points']]))
                band = [centre, bottom - crown['heightInMouthFrame'], bottom]
                measured = dict(edge=edge, crown=crown)
            else:
                arch = lower_arch(row)
                band = [0., arch['incisalY'], arch['incisalY'] + arch['visibleHeight']]
                measured = dict(arch=arch)
            if (not np.isfinite(band).all() or not bounds[0] <= band[0] <= bounds[2]
                    or not bounds[1] <= band[1] < band[2] <= bounds[3]):
                raise OralMeasurementFailure('Measured band exceeds acquired atlas support',
                    'photographic-registration-support', band=band, supportBounds=bounds,
                    measurement=measured)
            registration[part] = band
            evidence[part] = dict(status='measured', **measured)
        except OralMeasurementFailure as error:
            evidence[part] = dict(status='registrationUnavailable', reason=str(error),
                                  evidence=error.evidence, visibilityPreserved=True,
                                  sourcePixelsPreserved=True, thresholdChanged=False)
    upper, lower = registration['upper'], registration['lower']
    if upper is not None and lower is not None and lower[1] <= upper[2]:
        # Two contradictory bands cannot define a valid piecewise mapping.
        # Retain both raw measurements, but request identity projection.
        evidence['joint'] = dict(status='registrationUnavailable',
            reason='Measured dental bands cross or touch', upper=upper, lower=lower,
            visibilityPreserved=True, sourcePixelsPreserved=True, thresholdChanged=False)
        registration = {'upper': None, 'lower': None}
    return registration, evidence


def compatibility_partition(row):
    """Retain measured legacy geometry fields; photo shader ignores these."""
    from oral_materials import atlas_partition
    seam = measure_seam(row)
    edge = measure_incisal(row, seam)
    split = max(seam['sourceDarkSplitY'],
                max(p['sourceFrameLocal'][1] for p in edge['points']) + 1 / edge['sourceMouthWidth'])
    lower = seam['sourceLowerY']
    partition = dict(splitY=split, lowerY=lower,
                     cavityBand=[split + .005, split + (lower - split) * .82])
    return atlas_partition(partition, -.25, .65), dict(seam=seam, edge=edge)


def build(measurements, frames, calibration, destination, evidence_sha,
          refine_lip_support=False, labial_attachment=None):
    if (type(refine_lip_support) is not bool or len(measurements) != 5 or len(frames) != 5
            or calibration.get('oralStrategy') != STRATEGY
            or not isinstance(evidence_sha, str) or not HASH.fullmatch(evidence_sha)):
        raise ValueError('Five complete photographic oral anchors and bound evidence required')
    reviews = checked_inputs(calibration, measurements)
    from photographic_articulators import checked_articulators, COMMAND_KEYS, REVIEW_KEYS
    articulated = checked_articulators(calibration, measurements)
    out = Path(destination)
    out.mkdir()
    meta = dict(schema='queen.native-mouth-grid.atlas.v2', version=2,
                layout='oral-three-band-head-v2', tileSize=256,
                xRange=[-.65, .65], oralDepth=.65, oralOrigin=-.25, anchors=[])
    for key in ('lowerLipBend', 'lowerLipThickness', 'upperLipDrape', 'upperDentalRegistration'):
        meta[key] = copy.deepcopy(calibration[key])
    arch = calibration['lowerArchEvidence']
    legacy = lower_registration(arch)
    meta['mandibularPlane'] = dict(kind='shared-native-mandible-v1',
        splitY=arch['cutY'] - .65 / 127, lowerY=legacy['lowerY'],
        openingAttachmentY=legacy['openingAttachmentY'])
    attachment_rows, attachment_reference = metal.prepare_rows(labial_attachment, measurements)
    attachment, attachment_audit = None, []
    observations, evidence, tiles = [], [], []
    frontal = None
    for index, measured in enumerate(measurements):
        rows = sorted(measured['rows'], key=lambda r: (r['width'], r['opening']))
        if (len(rows) != 9 or {(r['width'], r['opening']) for r in rows}
                != {(w, o) for w in [-1, 0, 1] for o in [0, .5, 1]}):
            raise ValueError('Incomplete photographic 3x3 mouth grid')
        references = [r for r in rows if r['reference']]
        if len(references) != 1 or (references[0]['width'], references[0]['opening']) != (0, 0):
            raise ValueError('Wrong photographic neutral coordinate')
        neutral = references[0]
        frame = np.asarray(frames[index]['frame'])
        observed = np.array(neutral['vision']['regions']['outerLips'])[[13, 7]]
        observed = observed[np.argsort(observed[:, 0])]
        measured_frame = np.r_[observed.mean(0), observed[1] - observed[0]]
        if np.linalg.norm(frame[:2] - measured_frame[:2]) > 1 or np.linalg.norm(frame[2:] - measured_frame[2:]) > 1:
            raise ValueError('Photographic mouth reference differs from native rig')
        reference = dict(frame=frame, inner8=np.array(frames[index]['inner8']),
            inner20=chart.to_local(neutral['mouth']['inner20']['points'], frame),
            outer20=chart.to_local(neutral['mouth']['outer20']['points'], frame))
        contour_audit = None
        if index == 0:
            inner, contour_audit = closed_seam_chart(reference['inner20'], frame)
            reference['inner20'] = np.array(inner)
            # This authoring-only frame is not part of the encoded anchor.
            # It registers reviewed exterior interpolation exactly as the reader.
            from reader_external_curve import canthal_frame
            frontal = {**reference, 'canthalFrame': canthal_frame(neutral)}
        upper_row = next(r for r in rows if (r['width'], r['opening']) == (0, 1))
        partition, partition_evidence = compatibility_partition(upper_row)
        anchor = dict(index=index, referenceRgbSha256=neutral['rgb']['sha256'],
            evidenceSha256=evidence_sha, reference={k: v.tolist() for k, v in reference.items()},
            oralFallbackRgb=[.055, .018, .021], oralPartition=partition, nodes=[])
        row_evidence, lip_support_audit, anchor_tiles, labial_crosschecks, final_external_contours = [], [], [], [], []
        for row in rows:
            photo = checked_photo(row)
            tile, _, _ = chart.chart(row, reference, frame, 'vision', frontal)
            tile[128:] = 0
            if not row['reference'] or row.get('observedMobileLabialBoundary') is not None:
                trace = attachment_rows.get(row['id'])
                coordinates = [] if trace is not None else None
                lips, source_frame, x, upper, lower, diagnostic = boundary.lip_material(
                    photo, row, reference, frontal, refine_outer_support=refine_lip_support,
                    material_coordinates=coordinates)
                if trace is not None:
                    lips, audit, isolated = metal.isolate_lip(lips, photo, trace, coordinates[0],
                        source_frame, out, row['id'] == attachment_reference)
                    attachment_audit.append(dict(id=row['id'],sourceRgbSha256=row['rgb']['sha256'],**audit))
                    if isolated is not None:
                        attachment = dict(sourceRgbSha256=row['rgb']['sha256'], **isolated)
                tile[:128] = lips
                if diagnostic.get('nativePhotometricCrosscheck') is not None:
                    labial_crosschecks.append(diagnostic['nativePhotometricCrosscheck'])
                if diagnostic.get('finalExternalContour') is not None:
                    final_external_contours.append(diagnostic['finalExternalContour'])
                if refine_lip_support and not row['reference'] and not row.get('observedExternalLipBoundary', {}).get('fullContourReviewed', False):
                    lip_support_audit.append(dict(sourceRgbSha256=row['rgb']['sha256'],
                                                 **diagnostic['outerSupport']))
                if row['opening'] > 0:
                    pixels, bounds = oral_photo(photo, source_frame, x, upper, lower)
                    tile[128:] = pixels
                    review = reviews[row['rgb']['sha256']]
                    registration, registration_evidence = measured_registration(row, review['visibility'], bounds)
                    observation = dict(tile=index * 9 + len(anchor_tiles), **copy.deepcopy(review),
                        pose=[*ANCHOR_POSES[index], row['width'], row['opening']],
                        supportBounds=bounds, registration=registration)
                    observations.append(observation)
                    row_evidence.append(dict(id=row['id'], sourceRgbSha256=row['rgb']['sha256'],
                        review=copy.deepcopy(review), sourceFrame=source_frame.tolist(),
                        **({'nativeMobileLabialBoundary': copy.deepcopy(row['observedMobileLabialBoundary'])}
                           if row.get('observedMobileLabialBoundary') is not None else {}),
                        supportBounds=bounds, registration=registration_evidence,
                        supportedPixels=int(np.count_nonzero(pixels[:, :, 3])),
                        photographicRgbRecolored=False, photographicContentReplaced=False,
                        geometricResampling='bilinear-source-chart-v1',
                        alpha='measured-aperture-coverage-v1'))
            anchor_tiles.append(tile)
            anchor['nodes'].append(dict(id=row['id'], width=row['width'], opening=row['opening'],
                                        sourceRgbSha256=row['rgb']['sha256'], oralDepth=.65))
        tiles.append(anchor_tiles)
        meta['anchors'].append(anchor)
        evidence.append(dict(anchor=index, closedSeamChart=contour_audit,
            outerLipSupport=lip_support_audit, observations=row_evidence,
            nativeLabialPhotometricCrosschecks=labial_crosschecks,
            finalExternalContours=final_external_contours,
            compatibilityGeometry=dict(usedForPhotographicInterior=False,
                oralPartition=partition_evidence, mandibularRegistration=legacy),
            reconstructionsApplied=False, recoloringApplied=False, donorsApplied=False))
    articulation_commands = []
    for item in articulated:
        index, slot = divmod(item['tile'], 9)
        row = item['observation']; photo = checked_photo(row)
        reference = {key: np.array(value) for key, value in meta['anchors'][index]['reference'].items()}
        _, source_frame, x, upper, lower, _ = boundary.lip_material(photo, row, reference, frontal)
        pixels, bounds = oral_photo(photo, source_frame, x, upper, lower)
        if np.any(tiles[index][slot][128:]):
            raise ValueError('Articulator slot already contains oral pixels')
        tiles[index][slot][128:] = pixels
        review = {key: copy.deepcopy(item[key]) for key in REVIEW_KEYS}
        registration, raw_registration = measured_registration(row, review['visibility'], bounds)
        parent = next(o for o in observations if o['tile'] == item['parentTile'])
        observations.append(dict(tile=item['tile'], **review, pose=parent['pose'][:],
                                 supportBounds=bounds, registration=registration))
        command = {key: item[key] for key in COMMAND_KEYS}
        articulation_commands.append(command)
        evidence[index]['observations'].append(dict(id=row['id'], **command,
            sourceRgbSha256=row['rgb']['sha256'], review=review,
            measurementSha256=item['measurementSha256'], sourceFrame=source_frame.tolist(),
            supportBounds=bounds, registration=raw_registration,
            supportedPixels=int(np.count_nonzero(pixels[:, :, 3])),
            targetIsControlCommand=True, targetIsAnatomicalMeasurement=False,
            photographicRgbRecolored=False, photographicContentReplaced=False,
            geometricResampling='bilinear-source-chart-v1', alpha='measured-aperture-coverage-v1'))
    meta['photographicOralMaterial'] = dict(kind='photographic-oral-material-v2' if articulated else 'photographic-oral-material-v1',
        baseRgbSha256=meta['anchors'][0]['referenceRgbSha256'],
        evidenceSha256=evidence_sha, observations=observations)
    if articulated:
        meta['photographicOralMaterial']['articulators'] = dict(
            kind='photographic-oral-articulators-v1', observations=articulation_commands)
    for anchor, group in zip(meta['anchors'], tiles):
        for node, tile in zip(anchor['nodes'], group):
            dest = out / (node['id'] + '.webp')
            if Path(node['id']).name != node['id'] or dest.exists():
                raise ValueError('Unique local photographic tile name required')
            Image.fromarray(tile).save(dest, format='WEBP', lossless=True, exact=True, method=6)
            node['tile'] = dict(path=str(dest.resolve()), sha256=chart.sha(dest))
    metal.save_evidence(out, labial_attachment, attachment, attachment_audit)
    (out / 'metadata.json').write_text(json.dumps(meta, indent=2, allow_nan=False) + '\n')
    if refine_lip_support:
        # The build consumes only frontal lip support. Keep the complete pixel
        # probes/registration failures in measurements.json for review, without
        # importing that growing raw evidence through the bounded JSON reader.
        lip_support = dict(schema='queen.photographic-outer-lip-support.v1',
            referenceRgbSha256=meta['anchors'][0]['referenceRgbSha256'],
            evidenceSha256=evidence_sha, outerLipSupport=evidence[0]['outerLipSupport'])
        (out / 'lip-support.json').write_text(json.dumps(lip_support, separators=(',', ':'), allow_nan=False) + '\n')
    (out / 'measurements.json').write_text(json.dumps(evidence, indent=2, allow_nan=False) + '\n')
    return meta
