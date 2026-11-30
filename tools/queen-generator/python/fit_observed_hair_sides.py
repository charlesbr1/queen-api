"""Fit native lateral hair silhouettes without changing skin volume or RGB.

This emits an observational displacement, not an admitted head correction.
Node-support composition, complete native pose gates and actual rendering are
required separately. Semantic boundaries retain their declared uncertainty.
"""
import argparse
import json
import os
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import gaussian_filter1d

from fit_observed_hair_outline import checked, record, need, smooth


def fit(manifest, output):
    manifest, output = Path(manifest).resolve(), Path(output).resolve()
    scope = Path(os.environ['QUEEN_OFFLINE_STAGE_ROOT']).resolve()
    need(output.is_relative_to(scope) and not output.exists(), 'Fresh offline output required')
    spec = json.loads(manifest.read_text())
    need(spec['kind'] == 'queen.observed-hair-sides-input.v1', 'Explicit lateral measurement input required')
    projection = json.loads(checked(spec['projection']).read_text())
    measurement = json.loads(checked(spec['measurement']).read_text())
    comparison = measurement['comparison']
    need(comparison['irisUsed'] is False and comparison['sourceAnatomyWarp'] is False,
         'Uniform canthal comparison only')
    need(max(abs(comparison['apparentAngleErrorsDegrees'][k]) for k in ['yaw', 'pitch']) <= .5,
         'Native apparent angles do not match')
    for item in [comparison['source'], comparison['actualCapture']]:
        checked(item)
    need(projection['controls']['roll'] == 0, 'Unrolled measured chart required')
    policy = spec['policy']
    uncertainty = measurement['measurementUncertaintyPixels']
    window = policy['verticalWindowPixels']
    inside, outside = policy['interiorSupportPixels'], policy['exteriorSupportPixels']
    clearance = policy['skinClearancePixels']
    padding = policy.get('exteriorPolicy', 'fade-to-fixed-chart')
    need(padding in ['fade-to-fixed-chart', 'carry-native-transparent-padding'], 'Unknown exterior support policy')
    need(1 <= uncertainty <= 10 and len(window) == 4 and np.all(np.diff(window) > 0)
         and 0 <= window[0] < window[-1] <= 768 and 30 <= inside <= 160
         and 20 <= outside <= 160 and clearance == [30, 60], 'Bounded lateral fit policy required')
    labels = np.array(Image.open(checked(measurement['actualLabels'])))
    need(labels.shape == (768, 768) and labels.dtype == np.uint8 and labels.max() <= 18,
         'Native semantic labels required')
    distance = cv2.distanceTransform((~np.isin(labels, np.arange(1, 14))).astype(np.uint8), cv2.DIST_L2, 5)
    rows = [r for r in measurement['profiles'] if r['semantic'] == 'hair'
            and window[0] <= r['y'] <= window[-1]]
    ys = np.array([r['y'] for r in rows], dtype=float)
    need(len(ys) >= 5 and np.all(np.diff(ys) > 0), 'Ordered measured lateral profiles required')
    actual = np.array([r['actual'] for r in rows], dtype=float)
    source = np.array([r['source'] for r in rows], dtype=float)
    raw = source - actual
    delta = gaussian_filter1d(np.sign(raw) * np.maximum(np.abs(raw) - uncertainty, 0), 1, axis=0)
    reference = np.array(projection['reference'], dtype=float).reshape(-1, 2)
    xy = np.array(projection['front'], dtype=float).reshape(-1, 2)
    need(xy.shape == reference.shape and len(xy) <= 65536 and np.isfinite(xy).all(), 'Bound projected chart required')
    x, y = xy.T
    reference_pixels = np.clip(np.rint(reference - .5).astype(int), 0, 767)
    transparent = np.zeros(len(reference), dtype=bool)
    native_portraits = []
    if padding == 'carry-native-transparent-padding':
        prepared_path = checked(projection['sourceNativePrepared'])
        prepared = json.loads(prepared_path.read_text())
        # Runtime portrait coverage comes from native[0] (d.media[0]); the
        # remaining native photographs are opaque expression references.
        need(len(prepared['media']['native']) == 5, 'Complete native preparation required')
        native_portraits = [spec['nativeCoverage']]
        transparent[:] = True
        for item, native in zip(native_portraits, prepared['media']['native'][:1]):
            file = checked(item)
            need(file == prepared_path.parent / native['file'] and item['sha256'] == native['sha256'],
                 'Padding opacity is not bound to native preparation')
            rgba = np.array(Image.open(file).convert('RGBA'))
            need(rgba.shape == (768, 768, 4), 'Native matte dimensions differ')
            occupied = cv2.dilate((rgba[:, :, 3] != 0).astype(np.uint8), np.ones((5, 5), np.uint8))
            transparent &= occupied[reference_pixels[:, 1], reference_pixels[:, 0]] == 0
    at = np.clip(y, ys[0], ys[-1])
    field = np.zeros_like(xy)
    for side in range(2):
        edge = PchipInterpolator(ys, actual[:, side])(at)
        amount = PchipInterpolator(ys, delta[:, side])(at)
        inward = x - edge if side == 0 else edge - x
        support = 1 - smooth(0, inside, inward)
        if padding == 'fade-to-fixed-chart':
            support *= smooth(-outside, 0, inward)
        field[:, 0] += amount * support
    px = np.clip(np.rint(xy - .5).astype(int), 0, 767)
    semantic = np.isin(labels[px[:, 1], px[:, 0]], [0, 17])
    support = smooth(window[0], window[1], y) * (1 - smooth(window[2], window[3], y))
    support *= smooth(*clearance, distance[px[:, 1], px[:, 0]]) * semantic
    border = (reference.min(1) <= .001) | (reference.max(1) >= 767.999)
    field *= support[:, None]
    protected_border = border & ~transparent
    field[protected_border] = 0
    field = (field / 768).astype('<f4')
    need(np.isfinite(field).all() and np.linalg.norm(field, axis=1).max() < .18, 'Excessive lateral displacement')
    output.mkdir()
    field.tofile(output / 'front-delta.f32')
    eligible = (semantic & (distance[px[:, 1], px[:, 0]] >= clearance[0]) & ~protected_border).astype(np.uint8)
    eligible.tofile(output / 'eligible.u8')
    result = dict(kind='queen.observed-hair-side-displacement.v1', input=record(manifest),
                  tool=record(__file__), projection=spec['projection'], measurement=spec['measurement'],
                  policy=policy, field=record(output / 'front-delta.f32'),
                  eligibleMask=record(output / 'eligible.u8'),
                  nativeTransparentPaddingSources=native_portraits,
                  displacedTransparentBorderVertices=int(np.any(field[border] != 0, axis=1).sum()),
                  changedVertices=int(np.any(field != 0, axis=1).sum()),
                  maximumDisplacementPixels=float(np.linalg.norm(field, axis=1).max() * 768),
                  verticalDisplacementExactZero=bool(np.all(field[:, 1] == 0)),
                  chartBoundaryExact=bool(np.all(field[border] == 0)),
                  sourceRgbImported=False, skinVolumeFit=False, strictPoseAuditPassed=False,
                  actualRendererReviewed=False, productionAccepted=False)
    (output / 'report.json').write_text(json.dumps(result, indent=2) + '\n')
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps(fit(args.input, args.output)))
