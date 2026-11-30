"""Pixel-centre geometry for an explicitly acquired oral crop, never a collage.

The measured parent supplies only its eye frame and the declared crop rectangle.
All material, boundaries and dental measurements belong to the generated crop.
"""
import hashlib
import json
from pathlib import Path

import numpy as np
from PIL import Image


def checked(value):
    path = Path(value['path'])
    data = path.read_bytes()
    if len(data) != value['bytes'] or hashlib.sha256(data).hexdigest() != value['sha256']:
        raise ValueError('Observed oral crop provenance changed')
    return path


class PixelMap:
    def __init__(self, parent_size, rectangle, size):
        parent = np.asarray(parent_size, float)
        box = np.asarray(rectangle, float)
        size = np.asarray(size, float)
        if (parent.shape != (2,) or box.shape != (4,) or size.shape != (2,)
                or not np.isfinite(np.r_[parent, box, size]).all()
                or not np.array_equal(np.r_[parent, box, size], np.r_[parent, box, size].astype(int))
                or parent[0] != parent[1] or not 768 <= parent[0] <= 16384
                or np.any(size < 3) or np.any(size > 16384)
                or np.any(box[:2] < 0) or np.any(box[2:] > parent)
                or np.any(box[2:] - box[:2] < 3)):
            raise ValueError('Explicit bounded crop rectangle and pixel dimensions required')
        self.parent_size, self.rectangle, self.size = parent, box, size
        self.scale = (box[2:] - box[:2]) / size
        self.calibration_scale, self.calibration_centre = 1., np.zeros(2)

    def calibrate(self, scale, centre):
        centre = np.asarray(centre, float)
        if (not np.isfinite(scale) or not .5 <= scale <= 2 or centre.shape != (2,)
                or not np.isfinite(centre).all() or np.any(centre < 0) or np.any(centre >= self.size)):
            raise ValueError('Bounded uniform crop calibration required')
        self.calibration_scale, self.calibration_centre = float(scale), centre

    def parent(self, points):
        points = (np.asarray(points, float)-self.calibration_centre)*self.calibration_scale+self.calibration_centre
        return (points + .5) * self.scale + self.rectangle[:2] - .5

    def crop(self, points):
        raw = (np.asarray(points, float) + .5 - self.rectangle[:2]) / self.scale - .5
        return (raw-self.calibration_centre)/self.calibration_scale+self.calibration_centre

    def normalized(self, points):
        return (self.parent(points) + .5) * 768 / self.parent_size - .5

    def native(self, points):
        return self.crop((np.asarray(points, float) + .5) * self.parent_size / 768 - .5)

    def require_sample_centres(self, points):
        p = np.asarray(points, float)
        if p.shape[-1:] != (2,) or not np.isfinite(p).all() or np.any(p < 0) or np.any(p > self.size - 1):
            raise ValueError('Observed oral crop cannot supply pixels outside its rectangle')


def load(binding, _depth=0):
    """Authenticate dimensions, parent normalization and the actual tool inputs.

    This is reproducible local provenance, not a tool-signed attestation of edits.
    A crop is not a face measurement and must never masquerade as a square photo.
    """
    if _depth > 4:
        raise ValueError('Bounded observed crop edit lineage required')
    data = json.loads(checked(binding).read_text())
    if (data.get('kind') != 'observed-oral-crop-source-v1'
            or data.get('coordinateConvention') != 'pixel-centres'
            or data.get('parentRectangleConvention') != 'half-open-pixel-edges'
            or data.get('nativePixelsUnmodified') is not True):
        raise ValueError('Explicit observed oral crop source required')
    for key in ('native', 'parent', 'parentNormalization', 'parentMeasurement',
                'targetCrop', 'targetCropProvenance', 'generation', 'request', 'prompt'):
        checked(data[key])
    with Image.open(checked(data['parent'])) as parent, Image.open(checked(data['native'])) as native:
        if parent.size != tuple(data['parentSize']) or native.size != tuple(data['nativeSize']) or native.mode != 'RGB':
            raise ValueError('Observed crop PNG dimensions or RGB mode differ')
    geometry = PixelMap(data['parentSize'], data['parentRectangle'], data['nativeSize'])
    norm = json.loads(checked(data['parentNormalization']).read_text())
    if norm.get('source') != data['parent'] or norm.get('operation') != 'square-lanczos-to-768-v1':
        raise ValueError('Crop parent differs from measured parent pixels')
    checked(norm['output'])
    with Image.open(checked(norm['output'])) as image:
        if image.size != (768, 768) or image.mode != 'RGB':
            raise ValueError('Measured parent normalization must be RGB768')
        # Normalization metadata is not enough to inherit a measured eye frame:
        # replay the actual straight RGB parent pixels, including RGBA parents.
        # This is comparison only; no parent raster enters the oral material.
        with Image.open(checked(data['parent'])) as parent:
            expected = parent.convert('RGB').resize((768, 768), Image.Resampling.LANCZOS)
        if not np.array_equal(np.asarray(expected), np.asarray(image)):
            raise ValueError('Measured parent normalization pixels differ')
    measurement = json.loads(checked(data['parentMeasurement']).read_text())
    rows = [r for r in measurement['rows'] if r['id'] == data['parentRowId']]
    if len(rows) != 1 or rows[0]['rgb'] != norm['output']:
        raise ValueError('Crop parent eye frame must belong to measured parent pixels')
    provenance = json.loads(checked(data['targetCropProvenance']).read_text())
    if (provenance.get('source') != data['parent'] or provenance.get('bounds') != data['parentRectangle']):
        raise ValueError('Generated crop target rectangle differs from its recorded parent')
    with Image.open(checked(data['targetCrop'])) as target:
        if list(target.size) != provenance.get('outputSize'):
            raise ValueError('Crop input dimensions differ')
        with Image.open(checked(data['parent'])) as parent:
            expected = parent.convert('RGB').crop(tuple(data['parentRectangle'])).resize(target.size, Image.Resampling.LANCZOS)
        if target.mode != 'RGB' or not np.array_equal(np.asarray(expected), np.asarray(target)):
            raise ValueError('ImageGen crop input is not the declared parent rectangle')
    request = json.loads(checked(data['request']).read_text())
    if data['targetCrop']['path'] not in request.get('referenced_image_paths', []):
        # A targeted edit may use the prior generated crop, rather than replaying
        # its original parent input. Authenticate that exact immutable ancestry.
        if 'previousSource' not in data:
            raise ValueError('Actual ImageGen request did not use the declared crop')
        _, _, previous = load(data['previousSource'], _depth + 1)
        inherited = ('parent', 'parentSize', 'parentRectangle', 'parentNormalization',
                     'parentMeasurement', 'parentRowId', 'targetCrop', 'targetCropProvenance')
        if (any(data.get(k) != previous.get(k) for k in inherited)
                or previous['native']['path'] not in request.get('referenced_image_paths', [])):
            raise ValueError('Observed crop edit must preserve its parent chart and reference the prior native RGB')
    if request.get('prompt') != checked(data['prompt']).read_text().removesuffix('\n'):
        raise ValueError('Crop ImageGen prompt differs')
    generation = json.loads(checked(data['generation']).read_text())
    if (generation.get('backend') != 'built-in image_gen'
            or generation.get('preservedNativeCopy') != data['native']
            or generation.get('toolRequest') != data['request']
            or generation.get('prompt') != data['prompt']
            or generation.get('nativeBytesUnmodified') is not True):
        raise ValueError('Preserved generated crop lineage differs')
    original = generation.get('originalBuiltInOutput', {})
    if any(original.get(k) != data['native'][k] for k in ('sha256', 'bytes')):
        raise ValueError('Generated crop is not an exact preserved tool output')
    references = generation.get('referencedInputs', [])
    if [v['path'] for v in references] != request['referenced_image_paths']:
        raise ValueError('Crop acquisition references differ')
    for value in references:
        checked(value)
    if 'scaleCalibration' in data:
        proof = json.loads(checked(data['scaleCalibration']).read_text())
        if proof.get('kind') != 'observed-crop-uniform-scale-calibration-v1' or proof.get('native') != data['native']:
            raise ValueError('Uniform crop calibration must bind actual native RGB')
        original_map, original_row, original_source = load(proof['uncalibratedSource'], _depth + 1)
        reference_map, reference_row, reference_source = load(proof['referenceSource'], _depth + 1)
        if ('scaleCalibration' in original_source or 'scaleCalibration' in reference_source
                or any(data.get(k) != original_source.get(k) for k in data if k != 'scaleCalibration')
                or proof.get('referenceNative') != reference_source['native']
                or proof.get('labels') != ['left-central-junction', 'central-midline', 'right-central-junction']):
            raise ValueError('Crop calibration cannot change source lineage or anatomical identities')
        import photographic_oral_scene as scene
        source_points, reference_points = (np.asarray(proof[k], float) for k in ('sourcePointsNative', 'referencePointsNative'))
        if (source_points.shape != (3, 2) or reference_points.shape != (3, 2)
                or not np.isfinite(np.r_[source_points, reference_points]).all()
                or np.any(np.diff(source_points[:, 0]) <= 0) or np.any(np.diff(reference_points[:, 0]) <= 0)):
            raise ValueError('Three ordered native homologues required for crop scale')
        original_map.require_sample_centres(source_points); reference_map.require_sample_centres(reference_points)
        def span(mapping, row, points):
            delta = mapping.normalized(points[[0, 2]])
            eyes = scene.canthal_frame(row)
            return np.linalg.norm(delta[1]-delta[0])/np.linalg.norm(eyes[2:])
        factor = span(reference_map, reference_row, reference_points)/span(original_map, original_row, source_points)
        if not np.isclose(proof['scale'], factor, rtol=0, atol=1e-12):
            raise ValueError('Crop scale does not replay the observed paired central-crown span')
        geometry.calibrate(factor, proof['centreNative'])
    return geometry, rows[0], data


def prepare(observation, index, output, ref, reference_eyes, head_frame, grid_step):
    """Produce the existing upper-support descriptor from a reviewed real crop.

    No parent RGB is sampled. Its measured canthi register this photographed
    rectangle; the generated crop supplies the incisal datum and all contacts.
    """
    import photographic_oral_scene as scene
    import observed_cavity_mask
    import native_cavity_chart
    import cropped_incisal_2d
    import lower_incisal_2d
    import whole_upper_arcade

    pixel_map, row, source = load(observation['cropSource'])
    if (observation.get('plate') != 'upper' or observation.get('native') != source['native']
            or observation.get('generation') != source['generation']):
        raise ValueError('Cropped source is explicitly an observed upper support')
    pose = scene.chart.finite(observation['viewPose'], (2,), 'cropped support pose')
    if np.abs(pose).max() > 1:
        raise ValueError('Bounded cropped support pose required')
    geometry = json.loads(checked(observation['cropGeometry']).read_text())
    review = json.loads(checked(observation['cropReview']).read_text())
    proof = json.loads(checked(observation['incisalMeasurement']).read_text())
    if (geometry.get('kind') != 'observed-oral-crop-anatomy-v1'
            or geometry.get('source') != observation['cropSource']
            or geometry.get('viewPose') != observation['viewPose']
            or geometry.get('coordinateConvention') != 'generated-crop-pixel-centres'
            or proof.get('source') != observation['cropSource']
            or proof.get('algorithms') != [scene.record(cropped_incisal_2d.__file__), scene.record(lower_incisal_2d.__file__), scene.record(__file__)]
            or review.get('kind') != 'observed-oral-crop-source-review-v1'
            or review.get('geometry') != observation['cropGeometry']
            or review.get('incisalMeasurement') != observation['incisalMeasurement']
            or review.get('source') != observation['cropSource']
            or review.get('sourceOnly') is not True or review.get('runtimeAccepted') is not False
            or any(review.get(k) is not True for k in ('sourceAnatomyReviewed', 'allVisibleCrownsPreserved',
                'upperLipContactReviewed', 'fiveContactsReviewed', 'centralDatumReviewed'))):
        raise ValueError('Generated crop anatomy, probes and source review must be bound exactly')
    checked(review['overlay'])
    with Image.open(checked(source['native'])) as image:
        rgb = np.asarray(image)
    measured = cropped_incisal_2d.measure(rgb, proof['measurement']['annotation'], pixel_map=pixel_map)
    if measured != proof['measurement'] or measured.get('qualifiedNumerically') is not True:
        raise ValueError('Cropped incisal edge must replay on the actual generated pixels')
    columns = scene.chart.finite(geometry['contactColumnsParentNative'], (5,), 'cropped contact columns')
    if np.any(np.diff(columns) <= 0):
        raise ValueError('Five ordered directly observed contact columns required')
    contacts = []
    for x in columns:
        matches = [p for p in measured['curve'] if abs(p['x'] - x) < 1e-9]
        if len(matches) != 1 or matches[0]['admitted'] is not True:
            raise ValueError('Every cropped dental contact must be independently resolved')
        contacts.append([matches[0]['x'], matches[0]['y']])
    region = geometry['region']
    upper, lower = observed_cavity_mask.validate_contour(region, source['native'], source['native']['sha256'],
        source['nativeSize'], kind='observed-native-upper-support-region-v1')
    if len(lower) > 128:
        raise ValueError('Bounded whole upper partition required')
    source_eyes = scene.canthal_frame(row)
    source_frame = scene.chart.source_frame(row, ref['frame'])
    rgba, premultiplied, mask, sampling = native_cavity_chart.extract(rgb, source_eyes, reference_eyes,
        head_frame, source_frame, grid_step, upper, lower, pixel_map=pixel_map)
    sampling['coverageAuthority'] = 'reviewed-generated-crop-upper-support-region'
    def head(points):
        return scene.head_points(pixel_map.normalized(points), source_eyes, reference_eyes, head_frame)
    datum = head(pixel_map.crop(measured['point']))
    contact_points = head(pixel_map.crop(contacts))
    # The lower partition is the region's reviewed whole-arcade underside. No
    # separate unreviewed cut can erase crowns that its coverage admits.
    curve = head(lower)
    whole_upper_arcade.validate_chart(curve, contact_points, sampling['bounds'])
    if np.abs(datum).max() > 4:
        raise ValueError('Bounded cropped dental datum required')
    png, raw = output/f'oral-{index:03d}.png', output/f'oral-{index:03d}-premultiplied.rgba'
    mask_path, evidence_path = output/f'oral-{index:03d}-admissible-mask.png', output/f'oral-{index:03d}-evidence.json'
    Image.fromarray(rgba).save(png)
    Image.fromarray(mask).save(mask_path)
    raw.write_bytes(premultiplied.tobytes(order='C'))
    evidence = dict(kind='native-observed-cropped-oral-support-evidence-v1', input=observation,
        sourceRgb=source['native'], sourceMap=observation['cropSource'], sampling=sampling,
        sourceCanthalFrame=source_eyes.tolist(), registration=datum.tolist(),
        contactPoints=contact_points.tolist(), lowerBoundary=curve.tolist(),
        measuredParentContacts=contacts, nativeMeasurementReplayExactlyEqual=True,
        png=scene.record(png), premultiplied=scene.record(raw), admissibleMask=scene.record(mask_path),
        originalParentPixelsSampled=False, syntheticOrRecoloredPixels=False,
        contactIndicesAreAnatomicalCorrespondences=False, visualAccepted=False, productionAccepted=False)
    scene.write(evidence_path, evidence)
    sha = scene.record(evidence_path)['sha256']
    descriptor = dict(role='support', id=observation['id'], sourceRgbSha256=source['native']['sha256'],
        generationSha256=source['generation']['sha256'], evidenceSha256=sha, viewPose=pose.tolist(), plate='upper',
        registration=datum.tolist(), admissibleRegionEvidenceSha256=observation['cropGeometry']['sha256'],
        texture=dict(imageRef=index, width=rgba.shape[1], height=rgba.shape[0], bounds=sampling['bounds'],
            coordinateConvention='outer-texel-edges', premultiplied=True),
        wholeUpperArcade=dict(kind='single-observed-upper-arcade-v1', lowerBoundary=curve.tolist(),
            contactPoints=contact_points.tolist(), evidenceSha256=sha))
    return descriptor, dict(imageRef=index, png=scene.record(png), rgba=scene.record(raw),
        size=[rgba.shape[1], rgba.shape[0]]), rgba.nbytes
