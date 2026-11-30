"""Restrict oral alpha to a reviewed cavity boundary in native pixel centres.

This is an authoring measurement, not a lip-colour classifier. The two traces
are inspected on their own photograph. Linear segments interpolate the
annotated boundary; they neither create RGB nor infer an unphotographed rim.
"""
import numpy as np


def validate_contour(value, native, source_rgb_sha, size, *, kind='observed-native-cavity-contour-v1'):
    required = {'kind', 'native', 'sourceRgbSha256', 'size', 'coordinateConvention',
                'interpolation', 'upper', 'lower', 'uncertaintyPx', 'annotationMethod'}
    if (not isinstance(value, dict) or set(value) != required
            or kind not in ('observed-native-cavity-contour-v1', 'observed-native-upper-support-region-v1')
            or value['kind'] != kind
            or value['native'] != native or value['sourceRgbSha256'] != source_rgb_sha
            or value['size'] != list(size) or value['coordinateConvention'] != 'pixel-centres'
            or value['interpolation'] != 'piecewise-linear'
            or value['annotationMethod'] != 'visual-native-boundary-trace'
            or type(value['uncertaintyPx']) not in (int, float)
            or not np.isfinite(value['uncertaintyPx']) or not 0 < value['uncertaintyPx'] <= 4):
        raise ValueError('Explicit native-bound cavity contour required')
    upper, lower = (np.asarray(value[k], dtype=float) for k in ('upper', 'lower'))
    for branch in (upper, lower):
        if (branch.ndim != 2 or branch.shape[1] != 2 or not 3 <= len(branch) <= 512
                or not np.isfinite(branch).all() or np.any(branch < 0)
                or np.any(branch >= np.array(size)) or np.any(np.diff(branch[:, 0]) <= 0)):
            raise ValueError('Finite ordered native cavity boundary required')
    if not np.array_equal(upper[[0, -1]], lower[[0, -1]]):
        raise ValueError('Cavity branches must share photographed commissures')
    x = np.unique(np.r_[upper[:, 0], lower[:, 0]])
    gaps = np.interp(x, lower[:, 0], lower[:, 1]) - np.interp(x, upper[:, 0], upper[:, 1])
    if np.any(gaps[1:-1] <= 0) or not np.any(gaps > 0):
        raise ValueError('Cavity boundaries cross or have no area')
    return upper, lower


def restrict_alpha(rgba, native_centres, native_steps, upper, lower):
    """Integrate boundary coverage over each unchanged chart texel footprint.

    Four by four stratified subpixels provide coverage, not erosion/dilation.
    Existing transparent pixels stay transparent; RGB and dimensions stay exact.
    """
    centres, steps = np.asarray(native_centres), np.asarray(native_steps)
    if (rgba.dtype != np.uint8 or rgba.ndim != 3 or rgba.shape[2] != 4
            or centres.shape != rgba.shape[:2] + (2,) or not np.isfinite(centres).all()
            or steps.shape != (2, 2) or not np.isfinite(steps).all()
            or abs(np.linalg.det(steps)) < 1e-12):
        raise ValueError('Native chart texel centres and nondegenerate footprint required')
    coverage = np.zeros(rgba.shape[:2], dtype=float)
    for dy in (-.375, -.125, .125, .375):
        for dx in (-.375, -.125, .125, .375):
            p = centres + dx*steps[0] + dy*steps[1]
            x, y = p[..., 0], p[..., 1]
            u = np.interp(x, upper[:, 0], upper[:, 1])
            l = np.interp(x, lower[:, 0], lower[:, 1])
            coverage += ((x >= upper[0, 0]) & (x <= upper[-1, 0]) & (y >= u) & (y <= l))/16
    restricted = rgba.copy()
    restricted[..., 3] = np.rint(rgba[..., 3]*coverage).astype(np.uint8)
    if not restricted[..., 3].any():
        raise ValueError('Reviewed cavity has no photographed coverage')
    premultiplied = restricted.copy()
    premultiplied[..., :3] = np.rint(restricted[..., :3].astype(float)*restricted[..., 3:4]/255).astype(np.uint8)
    return restricted, premultiplied, np.rint(coverage*255).astype(np.uint8)
