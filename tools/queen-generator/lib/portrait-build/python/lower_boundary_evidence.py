"""Explain a lower-enamel refusal using the independent inner-lip contour.

This is diagnostic only. Pixels below the Vision window never enter calibration
or change admission. A supported band can justify investigating localization
instead of concluding that the photograph contains no lower teeth.
"""
import numpy as np
import enamel
import mouth_chart as chart

LOWER = [78,95,88,178,87,14,317,402,318,324,308]

def lower_boundary_evidence(row, image, frame, original_hi, colour):
    result=dict(method='independent-inner-lip-window-cross-check-v1',
                usedForAcceptance=False, sourcePixelsChanged=False,
                originalWindowChanged=False, maximumAlternatives=1,
                boundaryInsetPixels=.75, minimumRunPixels=.75,
                minimumColumnFraction=.5)
    def unavailable(reason):return dict(result,status='unavailable',reason=reason)
    points=np.asarray(row.get('landmarks',[]),float)
    if points.shape!=(478,3) or not np.isfinite(points).all():
        return unavailable('no-complete-independent-landmarks')
    frame=np.asarray(frame,float);width=float(np.linalg.norm(frame[2:]))
    if frame.shape!=(4,) or not np.isfinite(frame).all() or width<8:
        return unavailable('unresolved-mouth-frame')
    pixels=points[:,:2]*np.array([image.shape[1],image.shape[0]])
    lower=chart.to_local(pixels[LOWER],frame)
    if np.any(np.diff(lower[:,0])<=0):return unavailable('folded-independent-inner-contour')
    xs=np.linspace(-.18,.18,73)
    if lower[0,0]>xs[0] or lower[-1,0]<xs[-1]:return unavailable('independent-contour-does-not-cover-probes')
    column_hi=np.interp(xs,lower[:,0],lower[:,1])-.75/width
    end=float(column_hi.max());delta=(end-original_hi)*width
    result.update(originalUpperBoundInMouthFrame=float(original_hi),
                  independentLowerBoundsInMouthFrame=column_hi.tolist(),
                  extraSearchHeightPixels=float(delta))
    if delta<1:return dict(result,status='no-additional-window')
    if delta>.25*width:return unavailable('excessive-detector-disagreement')
    ys=np.linspace(original_hi,end,max(16,int(np.ceil(delta*8))+1))
    xx,yy=np.meshgrid(xs,ys);coordinates=chart.to_pixels(np.stack([xx,yy],-1),frame)
    if (coordinates[...,0].min()<0 or coordinates[...,1].min()<0 or
        coordinates[...,0].max()>image.shape[1]-1 or coordinates[...,1].max()>image.shape[0]-1):
        return unavailable('diagnostic-window-outside-image')
    rgb=chart.remap(image,coordinates).astype(float)
    mask=enamel.classify(rgb,colour)&(yy<=column_hi[None,:])
    step=(ys[1]-ys[0])*width;minimum=max(2,int(np.ceil(.75/step)))
    runs=enamel.column_runs(mask,minimum)
    result.update(status='supported-band-outside-vision-window' if len(runs)>=len(xs)*.5 else 'no-supported-band',
                  validColumns=len(runs),columns=len(xs),sampleStepPixels=float(step),
                  minimumRunSamples=minimum,lowerBoundarySource='MediaPipe inner lip only',
                  probes=enamel.column_evidence(mask,runs,coordinates))
    return result
