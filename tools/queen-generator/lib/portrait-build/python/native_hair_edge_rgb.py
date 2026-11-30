"""Remove anomalous edge colour from one native RGBA, without rematting."""
import cv2
import numpy as np
from scipy.ndimage import distance_transform_edt


def repair_native_hair_edge(rgba, labels):
    if (rgba.dtype != np.uint8 or rgba.ndim != 3 or rgba.shape[2] != 4
            or labels.shape != rgba.shape[:2] or labels.dtype != np.uint8):
        raise ValueError('An aligned native RGBA and semantic labels are required')
    alpha = rgba[:, :, 3]
    hair = labels == 17
    # Only the hair rim that faces transparency. In particular, ears and
    # the tattoo/hair interface cannot provide or receive edge colours.
    protected = cv2.dilate(((labels > 0) & ~hair).astype(np.uint8), np.ones((9, 9), np.uint8)) > 0
    rim = (cv2.dilate(hair.astype(np.uint8), np.ones((23, 23), np.uint8)) > 0) & ~protected
    opaque = hair & (alpha >= 248)
    if not np.any(opaque) or not np.any(alpha < 4):
        raise ValueError('Native edge repair needs observed hair and transparency')
    distance, nearest = distance_transform_edt(~opaque, return_indices=True)
    ys, xs = np.where(rim & (alpha >= 5) & (alpha < 245) & (distance <= 10))
    result = rgba.copy()
    for y, x in zip(ys, xs):
        py, px = nearest[:, y, x]
        yl, yh = max(0, py-2), min(alpha.shape[0], py+3)
        xl, xh = max(0, px-2), min(alpha.shape[1], px+3)
        native = rgba[yl:yh, xl:xh, :3][opaque[yl:yh, xl:xh]].astype(float)
        colour = rgba[y, x, :3].astype(float)
        # Preserve legitimate pale strands: only values outside the local
        # observed envelope, with tolerance for sensor grain, are corrected.
        lower, upper = np.percentile(native, [10, 90], axis=0)
        clean = np.clip(colour, np.maximum(0, lower - 13), np.minimum(255, upper + 8))
        coverage = alpha[y, x] / 255
        t = np.clip((.96-coverage)/.68, 0, 1)
        t *= .92 * min(1, (11-distance[y, x])/4)
        result[y, x, :3] = np.rint(colour + t*(clean-colour)).astype(np.uint8)
    changed = np.any(result != rgba, axis=2)
    if np.any(changed & (~rim | (alpha >= 245))) or not np.array_equal(result[:, :, 3], alpha):
        raise ValueError('Edge colour changed protected pixels or coverage')
    return result, dict(kind='native-hair-edge-rgb-v1', alphaExact=True, opaqueAndAnatomicalRgbExact=True,
        correctedPixels=int(np.count_nonzero(changed)), maximumChannelDelta=int(np.abs(result.astype(int)-rgba).max()))
