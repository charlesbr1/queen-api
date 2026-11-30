"""Resolve a censored lower crown for the optional separate-material path.

A passing minimum height can still be a truncated measurement: the enamel run
ends at the detector's search window, not at the photographed gum/lip contact.
Try one independently supported photometric window and require the enamel to
terminate inside it. Existing source admission, height cap and render gates
remain in force. Legacy pose calibration keeps its original passing result.
"""
import copy
import numpy as np
import mouth_chart as chart
from oral_measurement_error import OralMeasurementFailure


def check_completion(original, candidate):
    width = original['sourceMouthWidth']
    boundary = candidate['crownBoundary']
    evidence = dict(original=original, candidate=candidate, maximumAlternatives=1,
                    sourcePixelsChanged=False, existingThresholdsRelaxed=False)
    def refuse(reason):
        raise OralMeasurementFailure(reason, 'donor-lower-boundary', **evidence)
    if boundary['censoredColumns'] >= boundary['validColumns']*.5:
        refuse('Photometric window still truncates the lower crowns')
    if abs(candidate['incisalY']-original['incisalY'])*width > 1:
        refuse('Independent lower incisal edge moved')
    if (candidate['visibleHeight']-original['visibleHeight'])*width < 1:
        refuse('No resolved additional enamel support')
    if candidate['visibleHeight']*width < 2.5 or not 0 < candidate['visibleHeight'] <= .065:
        refuse('Existing lower crown support or height cap refused')
    return evidence


def complete_lower_arch(row, original, proposed, photometry):
    boundary = original.get('crownBoundary')
    if boundary is None:
        raise ValueError('Crown-window evidence required for separate oral donor')
    if boundary['censoredColumns'] < boundary['validColumns']*.5:
        return original
    from lower_boundary_recovery import LOWER_INNER
    from oral_seam import measure
    from calibrate import _measure_lower_row
    seam=measure(row);frame=np.asarray(seam['frame'],float);width=float(np.linalg.norm(frame[2:]))
    attempt=dict(method='complete-photographed-lower-crown-v1',maximumAlternatives=1,
                 originalLowerY=float(seam['sourceLowerY']),proposedLowerY=float(proposed),
                 originalBoundary=boundary,sourcePixelsChanged=False,existingThresholdsRelaxed=False)
    def refuse(reason):
        raise OralMeasurementFailure(reason,'donor-lower-boundary',**attempt)
    points=np.asarray(row.get('landmarks',[]),float)
    if points.shape!=(478,3) or not np.isfinite(points).all():refuse('Complete independent landmarks required')
    size=np.asarray(row['vision']['imageSize'])
    inner=chart.to_local(points[LOWER_INNER,:2]*size,frame)
    if np.any(np.diff(inner[:,0])<=0) or inner[0,0]>-.18 or inner[-1,0]<.18:
        refuse('Independent lower contour folded or incomplete')
    independent=float(np.interp(0,inner[:,0],inner[:,1]))
    x=np.linspace(-.65,.65,256);central=np.abs(x)<=.18
    shifts=np.asarray(photometry['shiftsPx']);supported=int(np.count_nonzero(shifts[central]<-.25))
    attempt.update(independentLowerY=independent,supportedCentralColumns=supported,centralColumns=int(central.sum()))
    if not np.isfinite(proposed) or (proposed-seam['sourceLowerY'])*width<=1:
        refuse('No resolved outward material boundary')
    if not seam['sourceLowerY']<independent<=proposed or supported<central.sum()*.5:
        refuse('Independent contour and material photometry do not confirm missing window')
    candidate=_measure_lower_row(row,dict(seam,sourceLowerY=proposed))
    completion=check_completion(original,candidate)
    result=copy.deepcopy(candidate)
    result['completeCrownBoundary']=dict(attempt,**completion,status='measured',visualAccepted=False)
    return result
