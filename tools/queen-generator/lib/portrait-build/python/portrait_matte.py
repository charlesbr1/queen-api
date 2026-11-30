"""Resolve studio-background gaps in photographic hair without cutting skin."""
import argparse
import hashlib
import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt
from rear_hair_separation import separate_rear_hair
from anatomical_exterior import refine_anatomical_exterior
from native_hair_edge_rgb import repair_native_hair_edge


def studio_trimap(rgb, native_alpha, labels):
    if rgb.shape != (*native_alpha.shape, 3) or labels.shape != native_alpha.shape:
        raise ValueError('Aligned portrait RGB, alpha and semantic labels required')
    # Use observed empty corners, not hard-coded grey or subject hair colour.
    h, w = native_alpha.shape
    yy, xx = np.mgrid[:h, :w]
    border = ((yy < h * .08) | (xx < w * .04) | (xx > w * .96)) & (yy < h * .70)
    samples = rgb[border & (native_alpha < 4)].astype(float)
    if len(samples) < 256:
        raise ValueError('No observable studio background for hair matting')
    background = np.median(samples, axis=0)
    error = np.linalg.norm(samples - background, axis=1)
    noise = float(np.percentile(error, 80))
    # The original studio backdrop can have a gentle gradient. Use the
    # nearest observed empty pixel, rather than a single grey for the frame.
    empty = native_alpha < 2
    if not empty.any():
        raise ValueError('No empty background pixels for hair matting')
    # Background estimates must not include neighboring foreground strands.
    # Blurring RGB before sampling an empty pixel mixes dark hair into its
    # studio colour and can classify the adjacent opaque crown as background.
    safe_empty = cv2.erode(empty.astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
    if not safe_empty.any():
        safe_empty = empty
    weights = cv2.GaussianBlur(safe_empty.astype(np.float64), (0, 0), 2)
    weighted_rgb = cv2.GaussianBlur(rgb.astype(np.float64) * safe_empty[:, :, None], (0, 0), 2)
    observed_background = weighted_rgb / np.maximum(weights[:, :, None], 1e-12)
    _, nearest = distance_transform_edt(~safe_empty, return_indices=True)
    local_background = observed_background[tuple(nearest)]
    distance = np.linalg.norm(rgb.astype(float) - local_background, axis=2)
    # The anatomical face, ears, skin, clothing and accessories retain their
    # native alpha. Only the background-facing hair domain may lose coverage.
    skin = ((labels > 0) & (labels != 17)).astype(np.uint8)
    protected = cv2.dilate(skin, np.ones((7, 7), np.uint8)) > 0
    hair_domain = cv2.dilate((labels == 17).astype(np.uint8), np.ones((41, 41), np.uint8)) > 0
    eligible = hair_domain & ~protected
    trimap = np.full(native_alpha.shape, .5, np.float64)
    trimap[native_alpha < 2] = 0
    core = cv2.erode((native_alpha > 250).astype(np.uint8), np.ones((9, 9), np.uint8)) > 0
    # Opaque native hair with independent colour contrast is foreground even
    # at the crown: eroding this evidence lets the solver chew away thin tips.
    confident_hair = (native_alpha > 250) & eligible & (distance > 18)
    trimap[(core & ((distance > 18) | protected)) | confident_hair] = 1
    # Colour agreement alone cannot identify a white strand. Only mark an
    # observed-background colour when connected to the empty exterior.
    candidate = ((distance < 8) & eligible) | empty
    _, regions = cv2.connectedComponents(candidate.astype(np.uint8), connectivity=8)
    exterior = np.unique(regions[empty])
    trimap[eligible & candidate & np.isin(regions, exterior)] = 0
    # Pixels outside the hair domain are fixed evidence, not solver targets.
    trimap[~eligible & (native_alpha >= 128)] = 1
    trimap[~eligible & (native_alpha < 128)] = 0
    if not np.any(trimap == 0) or not np.any(trimap == 1):
        raise ValueError('Matting needs observed background and foreground')
    return trimap, eligible, dict(backgroundRgb=background.tolist(), backgroundNoiseP80=noise,
                                  backgroundSamples=len(samples), unknownPixels=int((trimap == .5).sum()))


def refine(rgb, native, labels):
    from pymatting import estimate_alpha_cf, estimate_foreground_ml
    trimap, eligible, audit = studio_trimap(rgb, native[:, :, 3], labels)
    image = rgb.astype(np.float64) / 255
    solved = np.clip(estimate_alpha_cf(image, trimap, cg_kwargs={'maxiter': 500}), 0, 1)
    original = native[:, :, 3].astype(float) / 255
    alpha = np.where(eligible, np.minimum(original, solved), original)
    # Recover the unmixed strand colour, otherwise a correct soft alpha still
    # carries the grey photographic background onto a dark page.
    foreground = estimate_foreground_ml(image, alpha)
    result = native.copy()
    edge = eligible & (alpha > 0) & (alpha < .98)
    result[edge, :3] = np.uint8(np.rint(np.clip(foreground[edge], 0, 1) * 255))
    result[:, :, 3] = np.uint8(np.rint(alpha * 255))
    removed = float((original - alpha).sum())
    if removed > .18 * max(1, original.sum()):
        raise ValueError('Hair matte removed an implausibly large subject area')
    audit.update(alphaMassRemoved=removed, changedAlphaPixels=int(np.count_nonzero(result[:, :, 3] != native[:, :, 3])),
                 decontaminatedEdgePixels=int(edge.sum()), protectedPixelsUnchanged=bool(np.array_equal(result[~eligible], native[~eligible])))
    return result, audit


def native_straight_master(observation):
    from native_image_alpha import row_native_alpha
    from assisted_imagegen import checked
    alpha,provenance=row_native_alpha(observation)
    if alpha is None:raise ValueError('Explicit native alpha observation required')
    with Image.open(checked(observation['rgb'])) as image:rgb=np.array(image.convert('RGB'))
    with Image.open(checked(observation['alpha'])) as image:stored=np.array(image.getchannel('A'))
    if not np.array_equal(alpha,stored):raise ValueError('Native portrait alpha changed')
    if not np.any(alpha>0) or not np.any(alpha<255):raise ValueError('Native portrait alpha needs subject and transparency')
    return np.concatenate([rgb,alpha[:,:,None]],axis=2),dict(nativeAlphaPreserved=True,
        sourceStraightRgbPreserved=True,alphaEstimated=False,foregroundRecovered=False,
        nativeAlphaProvenance=provenance,interiorOpacityGuaranteed=False,
        visualReviewRequired=['light-background','dark-background'])


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--input', type=Path, required=True)
    p.add_argument('--output', type=Path, required=True)
    args = p.parse_args()
    cv2.setNumThreads(2)
    rows = json.loads(args.input.read_text())
    report = []
    for i, row in enumerate(rows):
        native = np.array(Image.open(row['native']).convert('RGBA'))
        # Angular archive textures are opaque colour observations. Their
        # measured silhouettes are offline matting evidence, not client masks.
        native_observation=row.get('nativeAlphaObservation')
        if row.get('colourOnly') and native_observation is None:
            silhouette = row['silhouette']
            file = Path(silhouette['path'])
            if hashlib.sha256(file.read_bytes()).hexdigest() != silhouette['sha256']:
                raise ValueError('Photographic silhouette changed')
            with Image.open(file) as silhouette_image:
                if silhouette_image.mode != 'RGBA' or silhouette_image.size != (native.shape[1], native.shape[0]):
                    raise ValueError('Aligned measured RGBA silhouette required')
                native[:, :, 3] = np.array(silhouette_image.getchannel('A'))
        source = np.array(Image.open(row['source']).convert('RGB'))
        labels = np.array(Image.open(row['labels']))
        if native_observation is not None:
            result,audit=native_straight_master(native_observation)
            if result.shape!=native.shape:raise ValueError('Native straight portrait dimensions differ')
            source=result[:,:,:3]
        else:
            result,audit=refine(source,native,labels)
        if row.get('colourOnly') and native_observation is None:
            result[:, :, 3] = 255
            audit['angularColourOnly'] = True
        dest = args.output / ('portrait-' + str(i) + '.webp')
        Image.fromarray(result).save(dest, format='WEBP', lossless=True, exact=True, method=6)
        record = dict(file=dest.name, sha256=hashlib.sha256(dest.read_bytes()).hexdigest(), audit=audit)
        if i == 0:
            # Both derive independently from the original matte. The frontal
            # payload must not become the source for geometry or rear material.
            colour_master = None
            if native_observation is not None and row.get('nativeHairEdgeRgb'):
                colour_master, edge_audit = repair_native_hair_edge(result, labels)
                audit['nativeHairEdgeRgb'] = edge_audit
            if native_observation is not None:
                rear = colour_master if colour_master is not None else result.copy()
                rear_audit = dict(applied=False,reason='Native straight PNG alpha preserved; no composite-background separation')
            else:
                rear,rear_audit=separate_rear_hair(result,source,labels)
            rear_path = args.output / 'rear-portrait-0.webp'
            Image.fromarray(rear).save(rear_path, format='WEBP', lossless=True, exact=True, method=6)
            record['rearHair'] = dict(file=rear_path.name, sha256=hashlib.sha256(rear_path.read_bytes()).hexdigest(), audit=rear_audit)
            if native_observation is not None:
                frontal = colour_master if colour_master is not None else result.copy()
                frontal_audit = dict(applied=False,reason='Native straight PNG silhouette preserved without rematting')
            else:
                frontal,frontal_audit=refine_anatomical_exterior(result,source,labels)
            frontal_path = args.output / 'anatomical-portrait-0.webp'
            Image.fromarray(frontal).save(frontal_path, format='WEBP', lossless=True, exact=True, method=6)
            record['frontalRuntime'] = dict(file=frontal_path.name, sha256=hashlib.sha256(frontal_path.read_bytes()).hexdigest(), audit=frontal_audit)
        report.append(record)
    (args.output / 'report.json').write_text(json.dumps(report, indent=2) + '\n')


if __name__ == '__main__':
    main()
