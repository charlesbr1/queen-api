"""Extract only photographed native cavity coverage into an measured eye-frame chart.

The reviewed contour is the coverage authority. No coarse landmark mask or
commissure-frame width can erase material that this trace actually observes.
"""
import math
import numpy as np
import mouth_chart as chart
from observed_cavity_mask import restrict_alpha


def extract(native_rgb, source_eyes, reference_eyes, head_frame, source_frame,
            grid_step, upper, lower, *, pixel_map=None):
    if (native_rgb.dtype != np.uint8 or native_rgb.ndim != 3 or native_rgb.shape[2] != 3
            or (pixel_map is None and (native_rgb.shape[0] != native_rgb.shape[1] or native_rgb.shape[0] < 768))
            or not math.isfinite(grid_step) or not 0 < grid_step <= .1):
        raise ValueError('Native square RGB and bounded common-chart grid required')
    if pixel_map is not None:
        if list(native_rgb.shape[:2][::-1]) != pixel_map.size.tolist():
            raise ValueError('Observed crop dimensions differ from its pixel map')
        pixel_map.require_sample_centres(np.concatenate([upper, lower]))
    for f in (source_eyes, reference_eyes, head_frame, source_frame):
        chart.finite(f, (4,), 'native cavity frame')
        if np.linalg.norm(f[2:]) <= 8:
            raise ValueError('Nondegenerate native cavity frame required')
    scale = native_rgb.shape[0]/768

    def head(points):
        normalized = ((np.asarray(points)+.5)/scale-.5) if pixel_map is None else pixel_map.normalized(points)
        return chart.to_local(chart.to_pixels(chart.to_local(normalized, source_eyes), reference_eyes), head_frame)

    def native(points):
        normalized = chart.to_pixels(chart.to_local(chart.to_pixels(points, head_frame), reference_eyes), source_eyes)
        return ((normalized+.5)*scale-.5) if pixel_map is None else pixel_map.native(normalized)

    extent = head(np.concatenate([upper, lower]))
    # Check the floating grid bounds before any integer conversion/allocation.
    # A subnormal step can overflow division, and NumPy's integer cast would
    # otherwise collapse infinities to its minimum integer with only a warning.
    with np.errstate(over='ignore', invalid='ignore', divide='ignore'):
        lo_float = np.floor(extent.min(0)/grid_step)-2
        hi_float = np.ceil(extent.max(0)/grid_step)+2
        span = hi_float-lo_float+1
    if (not np.isfinite(np.r_[lo_float, hi_float, span]).all()
            or np.any(span < 3) or np.any(span > 2048)
            or np.max(np.abs(np.r_[lo_float, hi_float])) > 2**52
            or np.max(np.abs(np.r_[lo_float, hi_float]*grid_step)) > 4):
        raise ValueError('Observed cavity chart exceeds bounded resources')
    lo, hi = lo_float.astype(np.int64), hi_float.astype(np.int64)
    gx = np.arange(lo[0], hi[0]+1)*grid_step
    gy = np.arange(lo[1], hi[1]+1)*grid_step
    grid = np.stack(np.meshgrid(gx, gy), -1)
    xy = native(grid)
    rgba = np.dstack([chart.remap(native_rgb, xy), np.full(grid.shape[:2], 255, np.uint8)])
    steps = np.array([xy[0, 1]-xy[0, 0], xy[1, 0]-xy[0, 0]])
    rgba, premultiplied, coverage = restrict_alpha(rgba, xy, steps, upper, lower)
    if pixel_map is not None:
        # A partially covered texel still samples its centre, not its covered
        # subpixels. Do not let zero-padding outside a crop become dark teeth.
        pixel_map.require_sample_centres(xy[rgba[..., 3] > 0])
    ys, xs = np.where(rgba[..., 3] > 0)
    left, right, top, bottom = int(xs.min())-1, int(xs.max())+1, int(ys.min())-1, int(ys.max())+1
    # A narrow commissure may have no covered subpixel near its endpoint.
    # Keep the reviewed domain inside the texture even after trimming alpha.
    extent_min, extent_max = extent.min(0), extent.max(0)
    half_step = grid_step/2
    if gx[left]-half_step > extent_min[0]:
        left = int(np.floor(extent_min[0]/grid_step))-lo[0]
    if gx[right]+half_step < extent_max[0]:
        right = int(np.ceil(extent_max[0]/grid_step))-lo[0]
    if gy[top]-half_step > extent_min[1]:
        top = int(np.floor(extent_min[1]/grid_step))-lo[1]
    if gy[bottom]+half_step < extent_max[1]:
        bottom = int(np.ceil(extent_max[1]/grid_step))-lo[1]
    if min(left, top) < 0 or right >= len(gx) or bottom >= len(gy):
        raise ValueError('Reviewed cavity lacks a transparent filtering border')
    window = (slice(top, bottom+1), slice(left, right+1))
    rgba, premultiplied, coverage = rgba[window], premultiplied[window], coverage[window]
    xy, grid = xy[window], grid[window]
    gx, gy = gx[left:right+1], gy[top:bottom+1]
    if rgba[0, :, 3].any() or rgba[-1, :, 3].any() or rgba[:, 0, 3].any() or rgba[:, -1, 3].any():
        raise ValueError('Reviewed cavity transparent border is incomplete')
    residual = float(np.abs(head(xy)-grid).max())
    if residual > 1e-12:
        raise ValueError('Native cavity coordinate transform does not invert')
    normalized = ((xy+.5)/scale-.5) if pixel_map is None else pixel_map.normalized(xy)
    support = chart.to_local(normalized[rgba[..., 3] > 0], source_frame)
    bounds = [float(gx[0]-grid_step/2), float(gy[0]-grid_step/2),
              float(gx[-1]+grid_step/2), float(gy[-1]+grid_step/2)]
    return rgba, premultiplied, coverage, dict(bounds=bounds,
        sampleBounds=[float(gx[0]), float(gy[0]), float(gx[-1]), float(gy[-1])],
        sourceSupportBounds=np.r_[support.min(0), support.max(0)].tolist(),
        gridStep=grid_step, nativePixelsPerTexel=float(np.linalg.norm(steps[0])),
        inverseTransformResidual=residual, transparentBorderTexels=1,
        nonzeroAlphaPixels=int((rgba[..., 3] > 0).sum()),
        partialAlphaPixels=int(((rgba[..., 3] > 0) & (rgba[..., 3] < 255)).sum()),
        rowOrder='top-to-bottom; head-y-increasing', coordinateConvention='outer-texel-edges',
        coverageAuthority='reviewed-native-cavity-contour', legacyLandmarkAlphaUsed=False,
        commissureFrameClampApplied=False)
