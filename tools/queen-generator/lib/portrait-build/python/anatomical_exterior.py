"""Refine the protected anatomical outline from observed exterior pixels.

The opaque interior and hair away from an exterior tissue contact stay exact.
No new image coverage is inferred.
"""
import cv2
import numpy as np
from scipy.ndimage import distance_transform_edt


def refine_anatomical_exterior(photo, rgb, labels):
    """Refine aligned RGBA using its original RGB; return a private master/audit.

    Labels identify the existing 7x7 tissue protection and the bounded exterior
    hair/tissue contact. The matting estimate uses original pixels, observed frame-connected empty
    background and an eroded opaque core; there is no subject/colour rule.
    """
    if (not isinstance(photo, np.ndarray) or photo.dtype != np.uint8 or
            photo.ndim != 3 or photo.shape[2] != 4 or min(photo.shape[:2]) < 9 or
            not isinstance(rgb, np.ndarray) or rgb.dtype != np.uint8 or
            rgb.shape != (*photo.shape[:2], 3) or
            not isinstance(labels, np.ndarray) or labels.dtype != np.uint8 or
            labels.shape != photo.shape[:2] or np.any(labels > 18)):
        raise ValueError('Aligned uint8 RGBA, original RGB and semantic labels required')
    tissue = (labels > 0) & (labels != 17)
    protected = cv2.dilate(tissue.astype(np.uint8), np.ones((7, 7), np.uint8)) > 0
    empty = photo[:, :, 3] < 2
    if not protected.any() or not empty.any():
        return photo.copy(), dict(applied=False, reason='No protected tissue or observed empty background')
    _, components = cv2.connectedComponents(empty.astype(np.uint8), connectivity=8)
    edge_ids = np.unique(np.r_[components[0], components[-1], components[:, 0], components[:, -1]])
    exterior = empty & np.isin(components, edge_ids)
    core = cv2.erode((photo[:, :, 3] > 250).astype(np.uint8), np.ones((9, 9), np.uint8)) > 0
    if not exterior.any() or not core.any():
        return photo.copy(), dict(applied=False, reason='No frame-connected exterior or reliable opaque core')
    _, components = cv2.connectedComponents((~core).astype(np.uint8), connectivity=8)
    domain = np.isin(components, np.unique(components[exterior])) & ~core & ~exterior
    ds = distance_transform_edt(~tissue)
    hair_core = (labels == 17) & (photo[:, :, 3] > 250) & (ds > 3)
    extra = np.zeros(labels.shape, dtype=np.float64)
    if hair_core.any():
        dh = distance_transform_edt(~hair_core)
        de = distance_transform_edt(~exterior)
        def smooth(x):
            t = np.clip(x / 3, 0, 1)
            return t * t * (3 - 2 * t)
        # Extend only to uncertain hair-labeled contacts closer to both
        # observed exterior and tissue than to a reliable hair core. Three
        # pixels is a C1 distance-difference transition, not a spatial radius.
        extra = smooth(dh - ds) * smooth(dh - de) * (labels == 17)
    permitted = protected | (extra > 0)
    if not np.any(domain & permitted & (photo[:, :, 3] > 0)):
        return photo.copy(), dict(applied=False, reason='No uncertain protected exterior coverage')
    trimap = np.ones(labels.shape, dtype=np.float64)
    trimap[domain] = .5
    trimap[exterior] = 0
    from pymatting import estimate_alpha_cf, estimate_foreground_ml
    source = rgb.astype(np.float64) / 255
    solved = np.clip(estimate_alpha_cf(source, trimap, cg_kwargs={'maxiter': 500}), 0, 1)
    native = photo[:, :, 3].astype(np.float64) / 255
    separated_alpha = np.where(domain, np.minimum(native, solved), native)
    foreground = estimate_foreground_ml(source, separated_alpha)
    if not np.isfinite(solved).all() or not np.isfinite(foreground).all():
        raise ValueError('Non-finite exterior matting estimate')
    # Recover colour only where alpha is uncertain, as in the established
    # hair-matte stage. Retain photographic opaque values and interior detail.
    separated_rgb = photo[:, :, :3].astype(np.float64)
    uncertain = domain & (separated_alpha > 0) & (separated_alpha < .98)
    separated_rgb[uncertain] = np.clip(foreground[uncertain], 0, 1) * 255
    # The established 7x7 protection footprint has a three-pixel radius.
    # Its C1 transition is extended only where exterior and tissue are both
    # closer than the reliable hair core; internal roots remain untouched.
    t = np.clip(distance_transform_edt(protected) / 3, 0, 1)
    weight = t * t * (3 - 2 * t)
    weight = weight + (1 - weight) * extra
    alpha = native * (1 - weight) + separated_alpha * weight
    premultiplied = (photo[:, :, :3] * native[:, :, None] * (1 - weight[:, :, None]) +
                     separated_rgb * separated_alpha[:, :, None] * weight[:, :, None])
    straight = np.divide(premultiplied, alpha[:, :, None],
                         out=photo[:, :, :3].astype(np.float64).copy(), where=alpha[:, :, None] > 0)
    # A single final quantization. There is no intermediate encoded/8-bit solve.
    result = photo.copy()
    result[:, :, :3] = np.uint8(np.rint(np.clip(straight, 0, 255)))
    result[:, :, 3] = np.uint8(np.rint(np.clip(alpha, 0, 1) * 255))
    result[photo[:, :, 3] == 0] = photo[photo[:, :, 3] == 0]
    if (not np.array_equal(result[~permitted], photo[~permitted]) or
            not np.array_equal(result[~domain], photo[~domain]) or
            not np.array_equal(result[core], photo[core]) or
            np.any(result[:, :, 3] > photo[:, :, 3])):
        raise ValueError('Exterior refinement escaped its anatomical boundary')
    changed = np.any(result != photo, axis=2)
    return result, dict(applied=True,
        eligiblePixels=int(np.count_nonzero(domain & permitted)),
        extraContactPixels=int(np.count_nonzero(domain & (extra > 0))),
        changedPixels=int(changed.sum()),
        changedAlphaPixels=int(np.count_nonzero(result[:, :, 3] != photo[:, :, 3])),
        removedAlphaMass=float((photo[:, :, 3].astype(float) - result[:, :, 3]).sum() / 255),
        opaqueCoreExactlyPreserved=True, hairAwayFromExternalTissueContactExactlyPreserved=True,
        outsideExternalDomainExactlyPreserved=True, alphaNeverAdded=True)
