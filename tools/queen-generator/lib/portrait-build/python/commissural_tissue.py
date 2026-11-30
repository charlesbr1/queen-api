"""Prepare measured exterior commissural photographs, never a completed avatar.

Each declared source supplies both corners. The reviewed native opening is
excluded before sampling. The explicit full-grid contract also retains closed
expression skin; a closed contact has no oral interior. Optional reviewed
photometry is applied before sampling without changing native coverage.
This preparation is a source candidate, not anatomical or runtime acceptance.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

import photographic_oral_scene as common
from reviewed_lip_boundaries import load_mobile_labial_boundary

KIND = 'observed-commissural-tissue-preparation-v1'
PATCH_SIZE = 128
BOUNDS = [-.10, -.18, .10, .08]
COLOUR = 'native-srgb-unmodified-exterior-v1'
DERIVED_COLOUR = 'reviewed-linear-srgb-diagonal-exterior-v1'


def load_photometry(file, reference_sha):
    if file is None:
        return None, {}
    spec = common.read(file)
    if set(spec) != {'kind', 'calibration', 'review'} or spec['kind'] != 'queen.commissural-photometry-input.v1':
        raise ValueError('Explicit exterior photometry input required')
    calibration = common.read(common.checked(spec['calibration']))
    review = common.read(common.checked(spec['review']))
    if (calibration.get('kind') != 'queen.commissural-photometry-calibration.v1'
            or calibration.get('baseRgbSha256') != reference_sha
            or calibration.get('space') != 'linear-srgb' or calibration.get('bias') != [0, 0, 0]
            or review.get('kind') != 'queen.commissural-photometry-review.v1'
            or review.get('calibration') != spec['calibration']
            or review.get('skinWindowsReviewed') is not True
            or review.get('parametersReviewed') is not True
            or review.get('sourceOnly') is not True or review.get('productionAccepted') is not False):
        raise ValueError('Independently reviewed native exterior calibration required')
    common.checked(calibration['referenceNative'])
    rows = calibration.get('cases')
    if not isinstance(rows, list) or not 1 <= len(rows) <= 60:
        raise ValueError('Bounded exterior photometry cases required')
    cases = {}
    for row in rows:
        node, side = row.get('node'), row.get('side')
        gains = np.asarray(row.get('gains'), dtype=float)
        if (type(node) is not int or not 0 <= node < 45 or node % 3 == 0
                or type(side) is not int or side not in [0, 1] or (node, side) in cases
                or not isinstance(row.get('gains'), list)
                or any(type(g) not in (int, float) for g in row['gains'])
                or gains.shape != (3,) or not np.isfinite(gains).all()
                or np.any(gains < 1/16) or np.any(gains > 16)):
            raise ValueError('Invalid or duplicate exterior photometry case')
        common.checked(row['native'])
        common.checked(row['measurement'])
        cases[node, side] = row
    return dict(input=common.record(file), calibration=spec['calibration'], review=spec['review']), cases


def exposed_rgb(rgb, gains):
    value = rgb.astype(np.float64) / 255
    linear = np.where(value <= .04045, value / 12.92, ((value + .055) / 1.055) ** 2.4)
    corrected = linear * np.asarray(gains, dtype=np.float64)
    if not np.isfinite(corrected).all() or corrected.min() < 0 or corrected.max() > 1:
        raise ValueError('Exterior photometry would clip acquired RGB')
    return np.rint(np.where(corrected <= .0031308, corrected * 12.92,
                           1.055 * corrected ** (1/2.4) - .055) * 255).astype(np.uint8)


def prepare(catalog_path, coordinate_path, destination, photometry_path=None, include_closed=False):
    if os.environ.get('HF_HUB_OFFLINE') != '1' or not os.environ.get('QUEEN_OFFLINE_STAGE_ROOT'):
        raise ValueError('Confined offline native preparation required')
    catalog_record, coordinate_record = common.record(catalog_path), common.record(coordinate_path)
    catalog, coordinate = common.read(catalog_path), common.read(coordinate_path)
    if (catalog.get('kind') != 'observed-native-mobile-labial-catalog-v1'
            or coordinate.get('kind') != 'canthi-registered-mouth-chart-v1'
            or catalog['baseRgbSha256'] != coordinate['referenceRgb']['sha256']):
        raise ValueError('Measured labial catalog and head chart must share their reference')
    common.checked(coordinate['referenceRgb'])
    photometry, corrections = load_photometry(photometry_path, catalog['baseRgbSha256'])
    applied = set()
    entries = sorted((r for r in catalog['observations'] if include_closed or r['opening'] > 0),
                     key=lambda r: (r['view'], r['width'], r['opening']))
    expected = {(v, w, p) for v in range(5) for w in [-1, 0, 1] for p in ([0, .5, 1] if include_closed else [.5, 1])}
    if len(entries) != len(expected) or {(r['view'], r['width'], r['opening']) for r in entries} != expected:
        raise ValueError('All declared native observations are required')
    out = Path(destination).resolve()
    out.mkdir(exist_ok=False)
    xx, yy = np.meshgrid(np.linspace(BOUNDS[0], BOUNDS[2], PATCH_SIZE),
                         np.linspace(BOUNDS[1], BOUNDS[3], PATCH_SIZE))
    delta = np.stack((xx, yy), axis=-1)
    packed = [np.zeros((256, 256, 4), np.uint8) for _ in range((len(entries)+1)//2)]
    rows, measurements = [], {}
    for index, entry in enumerate(entries):
        trace_path = common.checked(entry['trace'])
        common.checked(entry['review'])
        trace = common.read(trace_path)
        native = common.checked(trace['native'])
        measurement_path = common.checked(entry['measurement'])
        measured = measurements.setdefault(str(measurement_path), common.read(measurement_path))
        matches = [r for r in measured['rows'] if r['width'] == entry['width'] and r['opening'] == entry['opening']]
        contact = entry['opening'] == 0
        if len(matches) != 1 or matches[0]['rgb']['sha256'] != entry['sourceRgbSha256'] or trace.get('contact') != contact:
            raise ValueError('Tissue observation/measurement/contact trace mismatch')
        measurement = matches[0]
        image = Image.open(native).convert('RGB')
        if image.width != image.height or image.width < 768:
            raise ValueError('Preserved native square photograph required')
        # Reuse the strict native trace/review/normalization admission. A hash
        # of an arbitrary polygon is not evidence that it is an oral boundary.
        boundary = dict(kind='reviewed-native-mobile-labial-chart-v1',
            sourceRgbSha256=entry['sourceRgbSha256'], trace=entry['trace'], review=entry['review'],
            normalization=entry['normalization'], nativeSize=list(image.size),
            **{key + '768': ((np.asarray(trace[key], float) + .5) * 768 / image.width - .5).tolist()
               for key in ('upper', 'lower')})
        load_mobile_labial_boundary({**measurement, 'observedMobileLabialBoundary': boundary})
        polygon = np.array(trace['upper'] + list(reversed(trace['lower'])), float)
        if polygon.ndim != 2 or polygon.shape[1] != 2 or not np.isfinite(polygon).all():
            raise ValueError('Finite reviewed native opening required')
        # A measured closed contact has no oral interior. Rasterizing its
        # zero-area polygon would invent a one-pixel transparent seam.
        if contact:
            if trace['upper'] != trace['lower']:
                raise ValueError('Closed exterior requires one measured contact seam')
            outside = np.ones((image.height, image.width), np.float32)
        else:
            mask = np.zeros((image.height * 4, image.width * 4), np.uint8)
            cv2.fillPoly(mask, [np.rint((polygon + .5) * 4 - .5).astype(np.int32)], 255)
            outside = 1 - cv2.resize(mask, image.size, interpolation=cv2.INTER_AREA).astype(np.float32) / 255
        eyes = common.canthal_frame(measurement)
        patches = []
        for side, native_corner in enumerate((trace['upper'][0], trace['upper'][-1])):
            corner = np.array(native_corner, float)
            normalized = (corner + .5) * 768 / image.width - .5
            head_corner = common.head_points(normalized[None], eyes,
                np.array(coordinate['canthalFrame']), np.array(coordinate['mouthFrame']))[0]
            source = common.source_points((delta + head_corner).reshape(-1, 2), eyes,
                np.array(coordinate['canthalFrame']), np.array(coordinate['mouthFrame']))
            source = ((source + .5) * image.width / 768 - .5).reshape(PATCH_SIZE, PATCH_SIZE, 2).astype(np.float32)
            if np.any(source < 0) or np.any(source >= image.width - 1):
                raise ValueError('Commissural sampling exceeds its acquired native photograph')
            rgb = cv2.remap(np.asarray(image), source[:, :, 0], source[:, :, 1], cv2.INTER_LINEAR)
            node = entry['view'] * 9 + (entry['width'] + 1) * 3 + int(entry['opening']*2)
            correction = corrections.get((node, side))
            if correction is not None:
                if correction['native'] != trace['native']:
                    raise ValueError('Exterior gain belongs to another native source')
                # Transform only the acquired sampling rectangle, before the
                # same bilinear lookup. Neither alpha nor its polygon changes.
                x0, y0 = map(int, np.floor(source.min(axis=(0, 1))))
                x1, y1 = map(int, np.ceil(source.max(axis=(0, 1))) + 1)
                corrected = exposed_rgb(np.asarray(image)[y0:y1, x0:x1], correction['gains'])
                rgb = cv2.remap(corrected, source[:, :, 0] - x0, source[:, :, 1] - y0, cv2.INTER_LINEAR)
                applied.add((node, side))
            alpha = cv2.remap(outside, source[:, :, 0], source[:, :, 1], cv2.INTER_LINEAR)
            rgba = np.concatenate((rgb, np.rint(alpha[:, :, None] * 255).astype(np.uint8)), axis=-1)
            x, y = side * PATCH_SIZE, (index % 2) * PATCH_SIZE
            packed[index // 2][y:y + PATCH_SIZE, x:x + PATCH_SIZE] = rgba
            box = [int(np.floor(source[:, :, 0].min())), int(np.floor(source[:, :, 1].min())),
                   int(np.ceil(source[:, :, 0].max())) + 1, int(np.ceil(source[:, :, 1].max())) + 1]
            raw_path = out / f'source-{index:02d}-{side}.png'
            image.crop(box).save(raw_path)
            patch_path = out / f'patch-{index:02d}-{side}.png'
            Image.fromarray(rgba, 'RGBA').save(patch_path)
            patches.append(dict(side=side, nativeCorner=corner.tolist(), headCorner=head_corner.tolist(),
                nativeBox=box, nativeCrop=common.record(raw_path), prepared=common.record(patch_path)))
        rows.append(dict(index=index, node=entry['view'] * 9 + (entry['width'] + 1) * 3 + int(entry['opening']*2),
            view=entry['view'], width=entry['width'], opening=entry['opening'],
            sourceRgbSha256=entry['sourceRgbSha256'], native=trace['native'], trace=entry['trace'],
            review=entry['review'], normalization=entry['normalization'], measurement=entry['measurement'],
            sourceCanthi=eyes.tolist(), patches=patches))
    if applied != set(corrections):
        raise ValueError('Unconsumed exterior photometry case')
    images = []
    for index, rgba in enumerate(packed):
        png, webp = out / f'tissue-{index:02d}.png', out / f'tissue-{index:02d}.webp'
        image = Image.fromarray(rgba, 'RGBA')
        image.save(png)
        image.save(webp, format='WEBP', lossless=True, exact=True, method=6)
        if not np.array_equal(np.array(Image.open(webp).convert('RGBA')), rgba):
            raise ValueError('Lossless commissural encoding changed its prepared pixels')
        images.append(dict(index=index, size=[256, 256], rgbaSha256=hashlib.sha256(rgba.tobytes()).hexdigest(),
                           png=common.record(png), image=common.record(webp)))
    result = dict(kind='observed-commissural-tissue-preparation-v2' if include_closed else KIND, baseRgbSha256=catalog['baseRgbSha256'], catalog=catalog_record,
        coordinateFrame=coordinate_record, colour=DERIVED_COLOUR if photometry else COLOUR, alpha='complement-reviewed-native-opening-coverage-v1',
        sourceColourChanged=photometry is not None, weightsRenormalized=False, closedNodesHaveMaterial=include_closed,
        patchSize=PATCH_SIZE, bounds=BOUNDS, rows=rows, images=images,
        sourceReview=None, runtimeAccepted=False, rgbaBytes=len(images) * 256 * 256 * 4,
        blend=dict(centres=[[.025, -.055], [-.025, -.055]], radii=[.075, .115], innerRadius=.70))
    if photometry:
        result['photometry'] = photometry
    (out / 'preparation.json').write_text(json.dumps(result, indent=2) + '\n')
    return result


def verify(preparation_path, destination):
    expected = common.read(preparation_path)
    if expected.get('colour') != DERIVED_COLOUR or expected.get('sourceColourChanged') is not True:
        raise ValueError('Explicit derived exterior preparation required')
    actual = prepare(common.checked(expected['catalog']), common.checked(expected['coordinateFrame']),
                     destination, common.checked(expected['photometry']['input']), expected.get('closedNodesHaveMaterial') is True)
    for key in ['kind', 'baseRgbSha256', 'catalog', 'coordinateFrame', 'colour', 'alpha',
                'sourceColourChanged', 'weightsRenormalized', 'closedNodesHaveMaterial', 'bounds', 'patchSize', 'photometry']:
        if actual[key] != expected[key]:
            raise ValueError('Exterior photometry replay metadata differs: ' + key)
    if len(actual['images']) != len(expected['images']):
        raise ValueError('Exterior image count differs')
    for a, b in zip(actual['images'], expected['images']):
        for key in ['png', 'image']:
            before = np.array(Image.open(common.checked(b[key])).convert('RGBA'))
            after = np.array(Image.open(common.checked(a[key])).convert('RGBA'))
            if not np.array_equal(before, after):
                raise ValueError('Exterior photometry pixels differ from native replay')
    result = dict(kind='queen.commissural-photometry-replay.v1', preparation=common.record(preparation_path),
                  exactReplay=True, productionAccepted=False)
    (Path(destination) / 'replay.json').write_text(json.dumps(result, indent=2) + '\n')
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--catalog')
    parser.add_argument('--coordinate-frame')
    parser.add_argument('--photometry')
    parser.add_argument('--include-closed', action='store_true')
    parser.add_argument('--verify-preparation')
    parser.add_argument('--output', required=True)
    args = parser.parse_args()
    if args.verify_preparation:
        result = verify(args.verify_preparation, args.output)
        print(json.dumps(result))
    else:
        result = prepare(args.catalog, args.coordinate_frame, args.output, args.photometry, args.include_closed)
        print(json.dumps(dict(observations=len(result['rows']), patches=2 * len(result['rows']),
                              textures=len(result['images']), rgbaBytes=result['rgbaBytes'], sourceReviewRequired=True)))
