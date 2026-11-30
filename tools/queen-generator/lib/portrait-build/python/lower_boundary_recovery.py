"""One measured lower-window correction, reusing material lip photometry.

The original passing result always wins. Recovery changes only the measured
window and rechecks the original qualification callback. Source pixels and
thresholds are unchanged; a failure retains its original reason and evidence.
"""
import copy
import numpy as np
from PIL import Image
import mouth_chart as chart
from lip_boundaries import refine
from oral_measurement_error import OralMeasurementFailure

LOWER_INNER = [78,95,88,178,87,14,317,402,318,324,308]

def lower_with_recovery(row, seam, measure, qualify):
    observed=None
    try:
        observed=measure(seam)
        return qualify(observed)
    except OralMeasurementFailure as error:
        if error.evidence['stage'] not in {'lower-enamel','lower-crown','lower-render-support','lower-floor'}:
            raise
        original_error=error
    attempt=dict(method='material-photometry-lower-window-v1',maximumAlternatives=1,
                 originalRefusal=copy.deepcopy(original_error.evidence),
                 originalLowerY=float(seam['sourceLowerY']),sourcePixelsChanged=False,
                 existingThresholdsRelaxed=False,usedForAcceptance=False)
    def failed(reason,**evidence):
        saved=copy.deepcopy(original_error.evidence);stage=saved.pop('stage')
        saved['lowerBoundaryLocalizationAttempt']=dict(attempt,status='refused',reason=reason,**evidence)
        raise OralMeasurementFailure(str(original_error),stage,**saved) from original_error
    points=np.asarray(row.get('landmarks',[]),float)
    if points.shape!=(478,3) or not np.isfinite(points).all():failed('no-complete-independent-landmarks')
    image=np.array(Image.open(row['rgb']['path']).convert('RGB'))
    points=points[:,:2]*np.array([image.shape[1],image.shape[0]])
    frame=np.asarray(seam['frame'],float);width=float(np.linalg.norm(frame[2:]))
    outer=chart.to_local(points[chart.OUTER],frame);_,outer=chart.branches(outer)
    independent=chart.to_local(points[LOWER_INNER],frame)
    corners=chart.to_pixels(np.array([[-.5,0],[.5,0]]),frame)
    inner=chart.to_local(np.vstack((corners[0],row['vision']['regions']['innerLips'][:3],corners[1],row['vision']['regions']['innerLips'][3:])),frame)[[0,7,6,5,4]]
    for curve in (outer,inner,independent):
        if not np.isfinite(curve).all() or np.any(np.diff(curve[:,0])<=0):failed('folded-lower-contour')
        if curve[0,0]>-.18 or curve[-1,0]<.18:failed('lower-contour-does-not-cover-probes')
    x=np.linspace(-.65,.65,256)
    interpolate=lambda p:np.stack([x,np.interp(x,p[:,0],p[:,1])],-1)
    _,transition,photometry=refine(image,frame,x,interpolate(outer),interpolate(inner))
    proposed=float(np.interp(0,x,transition[:,1]));independent_y=float(np.interp(0,independent[:,0],independent[:,1]))
    before=float(seam['sourceLowerY']);delta=(proposed-before)*width
    central=np.abs(x)<=.18;shift=np.asarray(photometry['shiftsPx'])
    support=int(np.count_nonzero(shift[central]<-.25));columns=int(central.sum())
    attempt.update(proposedLowerY=proposed,independentLowerY=independent_y,
                   deltaPixels=float(delta),photometry=photometry,
                   supportedCentralColumns=support,centralColumns=columns)
    if delta<=1:failed('no-resolved-outward-correction')
    if support<columns*.5:failed('insufficient-photometric-support')
    # A colour transition alone can locate a wrinkle. The independent inner
    # lip must agree with the direction and reduce the original discrepancy.
    if independent_y<=before or abs(proposed-independent_y)>=abs(before-independent_y):
        failed('independent-contour-does-not-confirm-correction')
    candidate=copy.deepcopy(seam);candidate['sourceLowerY']=proposed
    try:
        recovered=measure(candidate)
        if observed is not None:
            edge_shift=abs(recovered['incisalY']-observed['incisalY'])*width
            attempt['incisalShiftPixels']=float(edge_shift)
            if edge_shift>1:failed('existing-incisal-edge-moved')
        result=qualify(recovered)
    except OralMeasurementFailure as error:
        if 'lowerBoundaryLocalizationAttempt' in error.evidence:raise
        failed('unchanged-gate-refused',candidateRefusal=error.evidence)
    result['lowerBoundaryLocalization']=dict(attempt,status='measured',usedForAcceptance=True,
                                           visualAccepted=False)
    return result
