"""Separate mixed hair/tissue pixels on the exterior rear shell.

Offline authoring only. The frontal portrait, geometry and internal roots are
unchanged. No model, learned colour threshold, or subject identifier is used.
"""
import cv2
import numpy as np
from scipy.ndimage import distance_transform_edt


def _smooth(a, b, x):
    t = np.clip((x-a)/(b-a), 0, 1)
    return t*t*(3-2*t)


def separate_rear_hair(photo, rgb, labels):
    """Return a private RGBA master and an external authoring audit.

    `photo` is the already validated transparent portrait, `rgb` its aligned
    original photograph before foreground decontamination, and `labels` the
    semantic parser map (hair=17). RGB may contain any hair/skin colours.
    """
    if (not isinstance(photo, np.ndarray) or photo.dtype != np.uint8 or
            photo.ndim != 3 or photo.shape[2] != 4 or
            not isinstance(rgb, np.ndarray) or rgb.dtype != np.uint8 or
            rgb.shape != (*photo.shape[:2], 3) or
            not isinstance(labels, np.ndarray) or labels.dtype != np.uint8 or
            labels.shape != photo.shape[:2] or np.any(labels > 18)):
        raise ValueError('Aligned uint8 photograph, RGBA matte and semantic labels required')
    nonhair = (labels > 0) & (labels != 17)
    empty = photo[:, :, 3] < 2
    if not empty.any() or not nonhair.any():
        return photo.copy(), dict(applied=False, reason='No observed exterior/tissue boundary')
    ds = distance_transform_edt(~nonhair)
    # The existing 3px material contact interval supplies the uncertainty
    # scale; it is not enlarged to remove a portrait-specific feature.
    core = (labels == 17) & (photo[:, :, 3] > 250) & (ds > 3)
    if not core.any():
        return photo.copy(), dict(applied=False, reason='No reliable opaque hair core')
    dh = distance_transform_edt(~core)
    _, components = cv2.connectedComponents(empty.astype(np.uint8), connectivity=8)
    edge = np.unique(np.concatenate([components[0], components[-1],
                                    components[:, 0], components[:, -1]]))
    exterior = empty & np.isin(components, edge)
    if not exterior.any():
        return photo.copy(), dict(applied=False, reason='No observed frame-connected exterior')
    de = distance_transform_edt(~exterior)
    eligible = _smooth(0, 3, dh-ds) * _smooth(0, 3, dh-de) * (labels == 17)
    if not np.any((eligible > 0) & (photo[:, :, 3] > 0)):
        return photo.copy(), dict(applied=False, reason='No ambiguous exterior hair/tissue pixels')
    from pymatting import estimate_alpha_cf, estimate_foreground_ml
    trimap = np.full(labels.shape, .5)
    trimap[core] = 1
    trimap[nonhair | empty] = 0
    source = rgb.astype(np.float64)/255
    solved = np.clip(estimate_alpha_cf(source, trimap, cg_kwargs={'maxiter': 500}), 0, 1)
    foreground = estimate_foreground_ml(source, solved)
    if not np.isfinite(solved).all() or not np.isfinite(foreground).all():
        raise ValueError('Non-finite hair/tissue matting result')
    native = photo[:, :, 3]/255
    alpha = np.minimum(native, solved)
    result = photo.copy()
    mixed_alpha = native*(1-eligible)+alpha*eligible
    # Composite two foreground estimates in premultiplied space. A zero-alpha
    # solved foreground must not darken a partly retained original pixel.
    premultiplied = (photo[:, :, :3]*native[:, :, None]*(1-eligible[:, :, None]) +
                     foreground*255*alpha[:, :, None]*eligible[:, :, None])
    straight = np.divide(premultiplied, mixed_alpha[:, :, None],
                         out=photo[:, :, :3].astype(float).copy(),
                         where=mixed_alpha[:, :, None] > 0)
    result[:, :, 3] = np.uint8(np.rint(255*mixed_alpha))
    result[:, :, :3] = np.uint8(np.rint(np.clip(straight, 0, 255)))
    result[photo[:, :, 3] == 0] = photo[photo[:, :, 3] == 0]
    invariant = (np.all(result[:, :, 3] <= photo[:, :, 3]) and
                 np.array_equal(result[eligible == 0], photo[eligible == 0]))
    if not invariant:
        raise ValueError('Hair/tissue matte escaped its bounded exterior support')
    return result, dict(applied=True, eligiblePixels=int(np.count_nonzero(eligible > 0)),
        changedAlphaPixels=int(np.count_nonzero(result[:, :, 3] != photo[:, :, 3])),
        removedAlphaMass=float((photo[:, :, 3].astype(float)-result[:, :, 3]).sum()/255),
        internalPixelsExactlyUnchanged=bool(np.array_equal(result[de >= dh], photo[de >= dh])),
        hairFarFromTissueExactlyUnchanged=bool(np.array_equal(result[ds >= dh], photo[ds >= dh])))
