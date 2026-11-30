"""Remove connected skin contamination from the outer edge of a lip material.

Source texel support is refined at most ten pixels and 90% of its measured
thickness; reliable inward offsets also feed the shape profile. Ambiguous columns
use the warped neutral photograph through alpha, never an invented lip colour.
"""
import numpy as np
import cv2
import mouth_chart as chart


def locate_outer_transition(samples_ab, skin_ab, lip_ab, distances, thickness, eligible):
    """Equal chromatic-distance boundary, with one source pixel of support."""
    samples, skin, lip = [np.asarray(x, dtype=float) for x in (samples_ab,skin_ab,lip_ab)]
    ds, thick, use = np.asarray(distances), np.asarray(thickness), np.asarray(eligible)
    if (samples.shape != (len(ds),len(thick),2) or skin.shape != (len(thick),2)
            or lip.shape != skin.shape or use.shape != thick.shape
            or len(ds)<5 or not all(np.isfinite(x).all() for x in (samples,skin,lip,ds,thick))
            or np.any(thick<0) or not np.allclose(np.diff(ds),.25) or ds[0]!=0 or ds[-1]>10):
        raise ValueError('Finite quarter-pixel outer lip profiles required')
    contrast = np.linalg.norm(skin-lip,axis=1)
    vermilion = np.linalg.norm(samples-lip,axis=2) < np.linalg.norm(samples-skin,axis=2)
    shifts=np.zeros(len(thick)); resolved=~use.copy()
    for col in np.flatnonzero(use):
        if thick[col]<2 or contrast[col]<3:
            continue
        for index,distance in enumerate(ds[:-4]):
            if distance+1 > .9*thick[col]:
                break
            if np.all(vermilion[index:index+5,col]):
                shifts[col]=distance;resolved[col]=True;break
    return shifts,resolved,contrast


def refine_outer(image,frame,x,outer,inner,*,inward_sign):
    if inward_sign not in (-1,1):
        raise ValueError('Upper or lower lip inward sign required')
    length=np.linalg.norm(frame[2:]);thickness=np.linalg.norm(inner-outer,axis=1)*length
    direction=(inner-outer)/np.maximum(thickness[:,None],.001)
    def ab(coordinates):
        rgb=chart.remap(image,chart.to_pixels(coordinates,frame)).astype(np.float32)/255
        return cv2.cvtColor(rgb,cv2.COLOR_RGB2LAB)[:,:,1:]
    skin=np.median(ab(outer[None]+np.array([-5,-4,-3,-2])[:,None,None]*direction[None]),axis=0)
    lip=np.median(ab(outer[None]+np.array([.4,.5,.6,.7,.8])[:,None,None]*(inner-outer)[None]),axis=0)
    # An outer landmark can lie on the white roll. Its adjacent "skin"
    # samples then contain vermilion too, making real tissue unobservable by
    # colour comparison. Re-measure skin farther OUTSIDE the same native
    # boundary only when the adjacent reference lacks the required contrast.
    # Keep the original reference wherever it is distinguishable, and retain
    # every existing contrast, persistence, thickness and coverage check.
    far_skin=np.median(ab(outer[None]+np.array([-10,-9,-8,-7,-6])[:,None,None]*direction[None]),axis=0)
    adjacent_contrast=np.linalg.norm(skin-lip,axis=1)
    far_contrast=np.linalg.norm(far_skin-lip,axis=1)
    skin_remeasured=(np.abs(x)<.49)&(thickness>=2)&(direction[:,1]*inward_sign>0)&(adjacent_contrast<3)&(far_contrast>=3)
    skin=np.where(skin_remeasured[:,None],far_skin,skin)
    distances=np.arange(0,10.001,.25)
    samples=ab(outer[None]+distances[:,None,None]*direction[None])
    eligible=np.abs(x)<.49
    shifts,resolved,contrast=locate_outer_transition(samples,skin,lip,distances,thickness,eligible)
    # Neighbouring observations regularize the material sampling only. Unknown
    # columns remain transparent rather than being declared usable by pooling.
    weight=resolved.astype(float)
    den=np.convolve(weight,np.ones(7),mode='same')
    shifts=np.divide(np.convolve(shifts*weight,np.ones(7),mode='same'),den,out=np.zeros_like(shifts),where=den>0)
    shifts=np.minimum(shifts,np.minimum(10,.9*thickness))
    taper=np.clip((.5-np.abs(x))/.09,0,1);shifts*=taper*taper*(3-2*taper)
    coverage=cv2.GaussianBlur(weight[None,:],(0,0),sigmaX=2,sigmaY=0)[0]
    # Blur only towards the fallback, never turn an unresolved column opaque.
    coverage=np.minimum(coverage,weight)
    # Material correspondence follows two independently measured contours. Near
    # a commissure they can cross in Y while still identifying real vermilion.
    # Such a texture sample is not evidence for an inward geometry displacement.
    # Keep its material sampling, but retain the measured outer geometry there.
    inward=direction[:,1]*inward_sign>0
    geometry_use=resolved & eligible & (np.abs(outer[:,0])<.49) & inward
    return outer+shifts[:,None]*direction,coverage,dict(
        kind='photometric-outer-vermilion-support-v1',maximumSearchPx=10,
        maximumThicknessFraction=.9,minimumChromaSeparationLab=3,
        requiredSustainedSourcePx=1,sourceColourChanged=False,
        skinReferenceOffsetsPx=[-5,-4,-3,-2],skinRemeasurementOffsetsPx=[-10,-9,-8,-7,-6],
        skinRemeasuredColumnIndices=np.flatnonzero(skin_remeasured).tolist(),
        adjacentSkinContrastLab=adjacent_contrast.tolist(),remeasuredSkinContrastLab=far_contrast.tolist(),
        resolvedColumns=int(np.count_nonzero(resolved&eligible)),
        fallbackColumns=int(np.count_nonzero(~resolved&eligible)),
        maximumRetainedShiftPx=float(shifts.max()),shiftsPx=shifts.tolist(),
        fallbackColumnIndices=np.flatnonzero(~resolved&eligible).tolist(),
        # Carry the same recovered support into the generator's shape profile.
        # A removed skin strip must not still count as vermilion thickness.
        sourceFrame=np.asarray(frame).tolist(),sourceX=outer[:,0].tolist(),
        deltaY=np.where(geometry_use,shifts*direction[:,1],0).tolist(),
        geometryFallbackColumnIndices=np.flatnonzero(~geometry_use).tolist(),
        geometryInwardSign=inward_sign,
        geometryDirectionFallbackColumnIndices=np.flatnonzero(~inward&eligible).tolist())
