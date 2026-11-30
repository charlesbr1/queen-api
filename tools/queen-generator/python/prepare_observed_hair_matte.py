"""Derive an observed hair matte from bound native RGB, without editing RGB."""
import argparse
import inspect
import json
import os
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from fit_observed_hair_outline import checked, need, record


def semantic_background_plate(image, labels):
    need(image.shape == (768, 768, 3) and labels.shape == (768, 768), 'Native aligned semantic image required')
    background = (labels == 0).astype(np.uint8)
    _, regions = cv2.connectedComponents(background, 8)
    border_ids = np.unique(np.r_[regions[0], regions[:, 0], regions[:, -1]])
    exterior = background & np.isin(regions, border_ids)
    exterior = cv2.erode(exterior.astype(np.uint8), np.ones((11, 11), np.uint8)) != 0
    exterior[600:] = False
    need(int(exterior.sum()) >= 256, 'Insufficient observed exterior background')
    hsv = cv2.cvtColor(image, cv2.COLOR_BGR2HSV)
    saturation = float(np.percentile(hsv[:, :, 1][exterior], 95))
    value = float(np.median(hsv[:, :, 2][exterior]))
    need(saturation <= 30 and 100 <= value <= 225, 'Observed exterior is not medium neutral gray')
    lab = cv2.cvtColor(image, cv2.COLOR_BGR2LAB).astype(np.float32)
    rows = np.array([y for y in range(600) if np.count_nonzero(exterior[y]) >= 8])
    need(len(rows) >= 100, 'Insufficient observed background rows')
    medians = np.array([np.median(lab[y, exterior[y]], axis=0) for y in rows])
    plate_rows = np.column_stack([np.interp(np.arange(768), rows, medians[:, c]) for c in range(3)])
    for c in range(3):
        plate_rows[:, c] = cv2.GaussianBlur(plate_rows[:, c], (1, 71), 0)[:, 0]
    distance = np.linalg.norm(lab - plate_rows[:, None, :], axis=2)
    return distance, dict(kind='native-semantic-exterior-gray-plate-v1', samples=int(exterior.sum()),
                          measuredRows=len(rows), saturationP95=saturation, valueMedian=value,
                          neutralityLimitUnchanged=30, sourceRgbEdited=False)


def semantic_trimap(labels):
    """Known native subject/background; uncertain strands remain for the solver."""
    need(labels.shape == (768, 768), 'Native semantic labels required')
    subject = (labels != 0).astype(np.uint8)
    core = cv2.erode(subject, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (13, 13))) != 0
    near = cv2.dilate(subject, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (51, 51))) != 0
    need(core[384, 384] and not near[0, 0], 'Unresolved native foreground/background')
    trimap = np.full(labels.shape, .5, np.float64)
    trimap[~near] = 0
    trimap[core] = 1
    return trimap


def native_color_trimap(image, labels):
    """Refine semantic uncertainty with native color likelihood, before matting."""
    seed = semantic_trimap(labels)
    gc = np.where(labels != 0, cv2.GC_PR_FGD, cv2.GC_PR_BGD).astype(np.uint8)
    gc[seed == 0] = cv2.GC_BGD
    gc[seed == 1] = cv2.GC_FGD
    cv2.grabCut(image, gc, None, np.zeros((1, 65), np.float64), np.zeros((1, 65), np.float64), 5, cv2.GC_INIT_WITH_MASK)
    subject = ((gc == cv2.GC_FGD) | (gc == cv2.GC_PR_FGD)).astype(np.uint8)
    core = cv2.erode(subject, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))) != 0
    near = cv2.dilate(subject, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (19, 19))) != 0
    trimap = np.full(labels.shape, .5, np.float64)
    trimap[~near] = 0
    trimap[core] = 1
    return trimap


def observed_background_trimap(image, labels, foreground_uncertainty=False, boundary_uncertainty=False, interior_uncertainty=False):
    """Use observed exterior color to keep studio pixels out of hair FG seeds.

    Unlike gray_plate this contract does not assert a neutral background. The
    background distribution is measured before setting any uncertain hair seed.
    """
    trimap=native_color_trimap(image,labels)
    sample_mask=cv2.erode((labels==0).astype(np.uint8),np.ones((11,11),np.uint8))>0
    sample_mask[600:]=False
    lab=cv2.cvtColor(image,cv2.COLOR_BGR2LAB).astype(np.float32)
    rows=np.array([y for y in range(600) if np.count_nonzero(sample_mask[y])>=8])
    need(len(rows)>=100,'Insufficient observed colored background')
    medians=np.array([np.median(lab[y,sample_mask[y]],axis=0)for y in rows])
    plate=np.column_stack([np.interp(np.arange(768),rows,medians[:,c])for c in range(3)])
    for c in range(3):plate[:,c]=cv2.GaussianBlur(plate[:,c],(1,71),0)[:,0]
    plate_field=np.broadcast_to(plate[:,None,:],lab.shape)
    spatial_evidence={}
    if interior_uncertainty:
        yy,xx=np.indices(labels.shape,dtype=float);xx=(xx-384)/384;yy=(yy-384)/384
        basis=np.stack([np.ones_like(xx),xx,yy,xx*xx,xx*yy,yy*yy],axis=2)
        samples=basis[sample_mask];values=lab[sample_mask];keep=np.ones(len(values),bool)
        for iteration in range(4):
            coefficients=np.linalg.lstsq(samples[keep],values[keep],rcond=None)[0]
            residuals=np.linalg.norm(values-samples@coefficients,axis=1)
            keep=residuals<=np.percentile(residuals,98)
        plate_field=np.einsum('...i,ij->...j',basis,coefficients)
        spatial_evidence=dict(backgroundModel='native-observed-quadratic-lab-surface-v1',coefficients=coefficients.tolist(),fitSamples=int(keep.sum()),allObservedResidualP99=float(np.percentile(residuals,99)))
    distance=np.linalg.norm(lab-plate_field,axis=2)
    q95=float(np.percentile(distance[sample_mask],95));q99=float(np.percentile(distance[sample_mask],99))
    need(q99<=15,'Native background color is not sufficiently coherent')
    hair=(labels==17).astype(np.uint8)
    inner=cv2.distanceTransform(hair,cv2.DIST_L2,5);outer=cv2.distanceTransform(1-hair,cv2.DIST_L2,5)
    protected=~np.isin(labels,[0,17]);clearance=cv2.distanceTransform((~protected).astype(np.uint8),cv2.DIST_L2,5)
    band=(inner<28)&(outer<28)&(clearance>24)
    uncertainty_domain=((hair>0)|(outer<28))&(clearance>24) if interior_uncertainty else band
    uncertain=uncertainty_domain&(distance<=max(3,q99)+3)
    background=band&(distance<=max(2,q95))
    uncertainty_evidence={}
    if foreground_uncertainty:
        # A coarse semantic foreground core is not evidence of opacity. Where
        # native color contrast is within three observed background noise
        # envelopes, release the foreground constraint to UNKNOWN, never to BG.
        # Closed-form local color-line matting decides alpha from neighbours.
        uncertain |= band & (distance <= 3 * max(3, q99))
        # Native color-line ambiguity: a boundary pixel compatible with a
        # mixture of observed BG and nearby interior hair cannot be a hard FG
        # constraint merely because the semantic parser called it hair.
        from scipy.ndimage import distance_transform_edt
        from recover_observed_hair_foreground import srgb_to_linear, linear_to_srgb
        anchor_contrast=max(3*max(3,q99),float(np.percentile(distance[(inner>=28)&(trimap==1)],50))) if interior_uncertainty else 3*max(3,q99)
        anchors=(inner>=28)&(distance>anchor_contrast)&(trimap==1)
        need(int(anchors.sum())>=100,'Insufficient opaque interior hair anchors')
        _, nearest=distance_transform_edt(~anchors,return_indices=True)
        rgb=image[:,:,::-1].astype(float)/255
        bg_rgb=cv2.cvtColor(np.uint8(np.rint(np.clip(plate_field,0,255))),cv2.COLOR_LAB2RGB).astype(float)/255
        bg=np.broadcast_to(srgb_to_linear(bg_rgb),rgb.shape)
        native=srgb_to_linear(rgb);fg=native[nearest[0],nearest[1]]
        ray=fg-bg;denom=np.sum(ray*ray,axis=2)
        fraction=np.sum((native-bg)*ray,axis=2)/np.maximum(denom,1e-12)
        predicted=linear_to_srgb(bg+np.clip(fraction,0,1)[:,:,None]*ray)
        residual=np.linalg.norm((rgb-predicted)*255,axis=2)
        noise=float(np.percentile(np.linalg.norm((rgb-linear_to_srgb(bg))*255,axis=2)[sample_mask],99))
        domain=((hair>0)|(outer<28))&(clearance>24) if interior_uncertainty else band
        color_line=domain&(fraction>0)&(fraction<.98)&(residual<=noise)
        uncertain |= color_line
        if interior_uncertainty:
            # Coarse hair labels do not certify opacity for low-contrast gaps.
            # Retain only contrast-qualified native interior FG constraints;
            # all less-certain hair stays solvable, never forced transparent.
            chroma_distance=np.linalg.norm(lab[:,:,1:]-plate_field[:,:,1:],axis=2)
            uncertain |= domain & (distance<=anchor_contrast) & (chroma_distance<=3*max(3,q99))
        uncertainty_evidence=dict(colorLinePixels=int(color_line.sum()),nativeBackgroundEncodedRgbNoiseP99=noise,opaqueInteriorHairAnchors=int(anchors.sum()),alphaNotAssignedByColorLine=True,interiorColorUncertainty=interior_uncertainty,nativeHairAnchorContrast=anchor_contrast)
    if boundary_uncertainty:
        # Release every coarse hair-boundary foreground constraint in the
        # declared 28px uncertainty band. This does not erode output alpha:
        # the color-line solver remains free to return alpha1 for real hair.
        uncertain |= band & (trimap==1)
        uncertainty_evidence['semanticBoundaryForegroundReleased']=True
    trimap[uncertain]=.5;trimap[background]=0
    return trimap,dict(kind='native-observed-colored-background-trimap-v1',neutralGrayClaim=False,
                      backgroundSamples=int(sample_mask.sum()),backgroundDistanceP95=q95,backgroundDistanceP99=q99,
                      foregroundUncertaintyPolicy='observed-background-envelope-and-local-native-color-line-to-unknown-only' if foreground_uncertainty else 'legacy-local-background-envelope',hairBandUncertainPixels=int(uncertain.sum()),hairBandObservedBackgroundPixels=int(background.sum()),**uncertainty_evidence,**spatial_evidence)


def prepare(manifest, output):
    from head_matting import gray_plate, coarse_subject, recover_alpha
    from source_subject_mask import refine_source_subject
    manifest, output = Path(manifest).resolve(), Path(output).resolve()
    scope = Path(os.environ['QUEEN_OFFLINE_STAGE_ROOT']).resolve()
    need(output.is_relative_to(scope) and not output.exists(), 'Fresh offline output required')
    spec = json.loads(manifest.read_text())
    need(spec['kind'] in ['queen.observed-hair-matte-input.v1', 'queen.semantic-observed-hair-matte-input.v1','queen.color-observed-hair-matte-input.v1','queen.uncertain-color-observed-hair-matte-input.v1','queen.boundary-uncertain-observed-hair-matte-input.v1','queen.interior-color-uncertain-observed-hair-matte-input.v1'], 'Explicit native matte input required')
    source, parser, weights = map(checked, [spec['sourceNormalized'], spec['parserCode'], spec['parserWeights']])
    image = cv2.imread(str(source), cv2.IMREAD_COLOR)
    need(image is not None and image.shape == (768, 768, 3), 'Native768 RGB required')
    cv2.setNumThreads(2)
    cv2.setRNGSeed(0)
    color_space=spec.get('mattingColorSpace','encoded-srgb');need(color_space in ['encoded-srgb','linear-light-srgb'],'Unknown native matting color space')
    solver_kind=spec.get('alphaSolver','closed-form');need(solver_kind in ['closed-form','knn'],'Unknown native alpha solver')
    fallback = None
    alpha_algorithm=Path(__file__).with_name('head_matting.py')
    labels=None
    if spec['kind'] in ['queen.semantic-observed-hair-matte-input.v1','queen.color-observed-hair-matte-input.v1','queen.uncertain-color-observed-hair-matte-input.v1','queen.boundary-uncertain-observed-hair-matte-input.v1','queen.interior-color-uncertain-observed-hair-matte-input.v1']:
        from pymatting import estimate_alpha_cf,estimate_alpha_knn
        alpha_solver=estimate_alpha_knn if solver_kind=='knn' else estimate_alpha_cf
        alpha_algorithm=Path(inspect.getfile(alpha_solver))
        _, labels, _ = refine_source_subject(image[:, :, ::-1].copy(), np.full((768, 768), 255, np.uint8), parser, weights)
        if spec['kind'] in ['queen.color-observed-hair-matte-input.v1','queen.uncertain-color-observed-hair-matte-input.v1','queen.boundary-uncertain-observed-hair-matte-input.v1','queen.interior-color-uncertain-observed-hair-matte-input.v1']:trimap,plate=observed_background_trimap(image,labels,spec['kind'] in ['queen.uncertain-color-observed-hair-matte-input.v1','queen.boundary-uncertain-observed-hair-matte-input.v1','queen.interior-color-uncertain-observed-hair-matte-input.v1'],spec['kind']=='queen.boundary-uncertain-observed-hair-matte-input.v1',spec['kind']=='queen.interior-color-uncertain-observed-hair-matte-input.v1')
        else:
            trimap=native_color_trimap(image,labels)
            plate=dict(kind='native-semantic-color-trimap-closed-form-v1',neutralGrayClaim=False)
        matting_rgb=image[:, :, ::-1].astype(np.float64)/255
        if color_space=='linear-light-srgb':
            from recover_observed_hair_foreground import srgb_to_linear
            matting_rgb=srgb_to_linear(matting_rgb)
        alpha = alpha_solver(matting_rgb, trimap, cg_kwargs={'maxiter': 2000 if solver_kind=='knn' else 500})
        need(np.isfinite(alpha).all() and alpha.min() >= -1e-7 and alpha.max() <= 1.0000001, 'Invalid native alpha solution')
        alpha = np.clip(alpha, 0, 1)
        coarse_stats = dict(knownForeground=int((trimap == 1).sum()), knownBackground=int((trimap == 0).sum()))
        stats = dict(unknown_pixels=int((trimap == .5).sum()), soft_alpha_pixels=int(((alpha > .05) & (alpha < .95)).sum()))
    else:
        try:
            distance, plate = gray_plate(image)
        except ValueError as error:
            fallback = str(error)
            _, labels, _ = refine_source_subject(image[:, :, ::-1].copy(), np.full((768, 768), 255, np.uint8), parser, weights)
            distance, plate = semantic_background_plate(image, labels)
        coarse, coarse_stats = coarse_subject(image, distance)
        alpha, stats = recover_alpha(image, coarse)
    alpha = np.uint8(np.rint(alpha * 255))
    need(alpha[0, 0] == 0 and alpha[384, 384] > 0 and alpha.max() == 255, 'Native face/background matte failed')
    output.mkdir()
    (output/'preparation-snapshot.py').write_text(Path(__file__).read_text())
    if spec['kind'] in ['queen.uncertain-color-observed-hair-matte-input.v1','queen.boundary-uncertain-observed-hair-matte-input.v1','queen.interior-color-uncertain-observed-hair-matte-input.v1']:Image.fromarray(np.uint8(trimap*255)).save(output/'native-trimap.png')
    if labels is not None:Image.fromarray(labels).save(output/'native-labels.png')
    Image.fromarray(alpha).save(output / 'native-alpha.png')
    Image.fromarray(np.dstack([image[:, :, ::-1], alpha])).save(output / 'native-rgba.png')
    decoded = np.array(Image.open(output / 'native-rgba.png'))
    need(np.array_equal(decoded[:, :, :3], image[:, :, ::-1]), 'Native RGB changed during matting')
    report = dict(kind='queen.native-observed-hair-matte.v1', input=record(manifest), tool=record(output/'preparation-snapshot.py'),
                  sourceNormalized=spec['sourceNormalized'], parserCode=spec['parserCode'], parserWeights=spec['parserWeights'],
                  alphaAlgorithm=record(alpha_algorithm),
                  nativeAlpha=record(output / 'native-alpha.png'), nativeRgba=record(output / 'native-rgba.png'),
                  fixedMarginRefusal=fallback, plate=plate, coarse=coarse_stats, statistics=stats,
                  alphaSolver=solver_kind,mattingColorSpace=color_space,sourceRgbEdited=False, actualRendererReviewed=False, productionAccepted=False)
    if spec['kind'] in ['queen.uncertain-color-observed-hair-matte-input.v1','queen.boundary-uncertain-observed-hair-matte-input.v1','queen.interior-color-uncertain-observed-hair-matte-input.v1']:report['nativeTrimap']=record(output/'native-trimap.png')
    if labels is not None:report['nativeLabels']=record(output/'native-labels.png')
    (output / 'report.json').write_text(json.dumps(report, indent=2) + '\n')
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps(prepare(args.input, args.output)))
