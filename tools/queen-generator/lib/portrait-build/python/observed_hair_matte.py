"""Prepare reviewed hair coverage and depth in the frontal chart."""
import hashlib

import cv2
import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import distance_transform_edt

from appearance_materials import smooth


def prepare_angular_hair_matte(recipe, geometry, labels, depth):
    """Encode the first yaw at which each hair sample becomes occluded.

    The two channels are thresholds for the existing front and rear layers.
    Neutral RGB, alpha, and facial geometry remain the original material.
    """
    if hashlib.sha256(labels.tobytes()).hexdigest() != recipe['labelsSha256']:
        raise ValueError('Hair matte belongs to different segmentation pixels')
    y, screen_x = np.mgrid[:768, :768]
    x = 767-screen_x if recipe['side'] == 'image-right' else screen_x
    skin = (labels > 0) & (labels != 17)
    distance = distance_transform_edt(~skin)
    rows = np.asarray(recipe['rows'])
    bounds = np.clip(y, rows[0, 0], rows[-1, 0])
    start, outer, target = (PchipInterpolator(rows[:, 0], rows[:, i])(bounds) for i in range(1, 4))
    def window(name):
        horizontal, top, bottom = recipe['support'][name]
        return (1-smooth(*horizontal, x))*smooth(*top, y)*(1-smooth(*bottom, y))

    confidence = window('frontMatte')*smooth(3, 17, distance)
    inset = recipe['rearInsetPx']
    rear = target+inset[0]+(inset[1]-inset[0])*smooth(195, 426, y)
    channels = []
    for edge in [target, rear]:
        end = start+(edge-start)*confidence
        threshold = np.clip((x-start)/np.maximum(3, end-start), 0, 1.3)
        threshold[(confidence < .012) | (x > end+6)] = 1.3
        channels.append(threshold)
    tip_x, tip_y = recipe['support']['rearTip']
    tip = (x < tip_x[1]) & (distance > tip_x[0])
    channels[1] = np.minimum(channels[1], 1.3-recipe['tipClearance']*tip*
                             smooth(*tip_y, y)*(1-smooth(481, 507, y)))
    thresholds = np.rint(np.dstack(channels)/1.3*255).astype(np.uint8)
    thresholds[skin] = 255
    reference = (np.asarray(geometry['reference']).reshape(-1, 2)*768-.5).astype(np.float32)
    relief = window('rearDepth').astype(np.float32)
    weight = cv2.remap(relief, reference[:, 0, None], reference[:, 1, None], cv2.INTER_LINEAR).ravel()
    audit = dict(kind=recipe['kind'], activePixels=int(np.any(thresholds < 209, axis=2).sum()),
                 skinMaskPixels=int((thresholds[skin] != 255).sum()), frontDepthChanged=False,
                 rearThickness=recipe['rearThickness'])
    return thresholds, np.asarray(depth)*(1-(1-recipe['rearThickness'])*weight), audit


def skin_vertices(reference, triangles, skin):
    protected = np.zeros(len(reference), bool)
    for ids in triangles:
        points = reference[ids]
        low = np.maximum(0, np.floor(points.min(0)).astype(int)-1)
        high = np.minimum(skin.shape[::-1], np.ceil(points.max(0)).astype(int)+2)
        patch = skin[low[1]:high[1], low[0]:high[0]]
        if patch.any():
            footprint = np.zeros_like(patch, dtype=np.uint8)
            cv2.fillConvexPoly(footprint, np.rint(points-low).astype(np.int32), 1)
            if (patch & footprint).any():
                protected[ids] = True
    return protected


def prepare_observed_hair_matte(recipe, manifest, geometry, labels, portrait, rear, volumes, depth):
    if hashlib.sha256(labels.tobytes()).hexdigest() != recipe['labelsSha256']:
        raise ValueError('Hair matte belongs to different segmentation pixels')
    y, screen_x = np.mgrid[:768, :768]
    mirrored = recipe['side'] == 'image-right'
    x = 767-screen_x if mirrored else screen_x
    skin = (labels > 0) & (labels != 17)
    clearance = distance_transform_edt(~skin)
    rows = np.asarray(recipe['rows'])
    outline = PchipInterpolator(rows[:, 0], rows[:, 1])(np.clip(y, rows[0, 0], rows[-1, 0]))
    support = recipe['support']

    def window(name):
        outer, top, bottom = support[name]
        return (1-smooth(*outer, x))*smooth(*top, y)*(1-smooth(*bottom, y))

    def matte(photo, amount):
        result = photo.copy()
        result[:, :, 3] = np.rint(photo[:, :, 3]*(1-amount)).astype(np.uint8)
        return result

    # Feather the two coverage boundaries independently in the source chart.
    # Skin keeps its exact alpha, including any mixed pixels at the hairline.
    front_removal = window('frontMatte')*smooth(12, 27, clearance)*(1-smooth(-1.5, 2.5, x-outline))
    inset = recipe['rearInsetPx']
    rear_outline = outline+inset[0]+(inset[1]-inset[0])*smooth(255, 430, y)
    rear_removal = window('rearMatte')*(1-smooth(-1.8, 3.3, x-rear_outline))
    tip_outer, tip_bottom = support['rearTip']
    tip_removal = (1-smooth(*tip_outer, x))*smooth(*tip_bottom, y)*smooth(5, 22, clearance)
    rear_removal = (1-(1-rear_removal)*(1-tip_removal))*~skin
    cut_front = matte(portrait, front_removal)
    cut_rear = matte(rear, rear_removal)
    cut_volumes = [matte(photo, rear_removal) for photo in volumes]

    reference = np.asarray(geometry['reference']).reshape(-1, 2)*768
    triangles = np.asarray(geometry['indices']).reshape(-1, 3)
    def sample(field):
        coords = (reference-.5).astype(np.float32)
        return cv2.remap(field.astype(np.float32), coords[:, 0, None],
                         coords[:, 1, None], cv2.INTER_LINEAR).ravel()

    # The main chart also carries the photographed fringe. Move its hair
    # depth gently through transparent pixels and leave every skin triangle
    # fixed, including triangles that cross the hairline between vertices.
    protected = skin_vertices(reference, triangles, skin)
    # The centre of rotation samples depth at the two side landmarks.
    # Preserve their whole interpolation neighbourhood even if a landmark
    # falls beneath the fringe and the segmentation labels it as hair.
    landmarks = np.asarray(manifest['motionRig']['landmarks'])[[234, 454], :2]*768
    anchor_distance = np.linalg.norm(reference[:, None, :]-landmarks[None, :, :], axis=2).min(axis=1)
    weight = sample(window('frontDepth')*smooth(*support['frontDepthExterior'], x)*smooth(3, 50, clearance))
    weight *= smooth(19, 58, anchor_distance)
    weight[protected] = 0
    profile = manifest['motionRig']['surfaceDepth']
    entries = dict(profile['entries'])
    delta = recipe['frontDepthPx']*weight/(768*profile['gain'])
    for i in np.flatnonzero(delta):
        entries[int(i)] = float(np.clip(entries.get(i, 0)+delta[i], -.35, .35))
    profile['entries'] = sorted(entries.items())
    depth = np.asarray(depth)*(1-(1-recipe['rearThickness'])*sample(window('rearDepth')))
    return cut_front, cut_rear, cut_volumes, depth, {
        'kind': recipe['kind'],
        'protectedVertices': int(protected.sum()),
        'frontAlphaChangedPixels': int((cut_front[:, :, 3] != portrait[:, :, 3]).sum()),
        'rearAlphaChangedPixels': int((cut_rear[:, :, 3] != rear[:, :, 3]).sum()),
        'skinAlphaChangedPixels': int((cut_front[skin, 3] != portrait[skin, 3]).sum()),
        'frontDepthPx': recipe['frontDepthPx'],
        'rearThickness': recipe['rearThickness'],
    }
