"""One bounded cavity relocation when an upper-lip shadow hides enamel probes.

The original measurement wins whenever its upper enamel palette is valid.
A fallback needs an independent upper-half crown band, then rechecks the
original palette, crown and incisal-contrast gates. No image or threshold is
changed. A later lower-material failure still rejects the photograph.
"""
import copy
import numpy as np
import enamel
from incisal_edge import measure as incisal, PROBES
from upper_crown import upper_crown
from oral_measurement_error import OralMeasurementFailure


def recover_upper_seam(row, original, image):
    try:
        enamel.palette(image, incisal(row, original))
        return original
    except OralMeasurementFailure as error:
        if error.evidence['stage'] not in {'upper-enamel-palette', 'upper-cavity'}:
            return original
        refusal = error.evidence
    # Preserve why the single alternative could not replace the original.
    # This is evidence only: every returned coordinate and every gate remains
    # the original one when recovery fails.
    attempt = dict(method='upper-shadow-after-observed-crown-v1', maximumAlternatives=1,
                   originalRefusal=refusal, upperBandProbes=[], minimumSupportedColumns=3,
                   upperHalfRequired=True, boundaryInsetPixels=1,
                   existingThresholdsRelaxed=False, sourcePixelsChanged=False,
                   usedForAcceptance=False)
    def failed(reason, **evidence):
        result = copy.deepcopy(original)
        result['cavityLocalizationAttempt'] = dict(attempt, status='refused', reason=reason, **evidence)
        return result
    frame = np.asarray(original['frame'], float)
    length = float(np.linalg.norm(frame[2:]))
    if not np.isfinite(length) or length < 8 or abs(frame[2]) < 8:
        return failed('unresolved-mouth-frame')
    upper = np.asarray(row['vision']['regions']['innerLips'], float)[:3]
    lower_y = original['sourceLowerY']
    upper_y = original['sourceUpperY']
    midpoint = (upper_y + lower_y) / 2
    support = attempt['upperBandProbes']
    for x in np.rint(frame[0] + PROBES * frame[2]).astype(int):
        top = int(np.ceil(np.interp(x, upper[:, 0], upper[:, 1])))
        q = (x-frame[0]+lower_y*frame[3])/frame[2]
        bottom = int(np.floor(frame[1]+q*frame[3]+lower_y*frame[2]))-1
        if not (0 <= x < image.shape[1] and 0 <= top <= bottom < image.shape[0]):
            return failed('probe-outside-source', imageColumn=int(x), searchY=[top,bottom])
        rgb = image[top:bottom+1, x].astype(float)
        luma = rgb @ [.2126, .7152, .0722]
        minimum_luma = max(65, float(luma.max())*.55)
        ys = np.flatnonzero((luma > minimum_luma) & (enamel.chroma(rgb)[:, 0] < .20))
        runs = [r for r in np.split(ys, np.flatnonzero(np.diff(ys)>1)+1) if len(r)>=2]
        run = runs[0] if runs else None
        def local_y(y):
            return ((y-frame[1])*frame[2]-(x-frame[0])*frame[3])/(length*length)
        # Do not relabel a solitary lower row as an upper dental reference.
        eligible = run is not None and local_y(top+run[0]) < midpoint
        support.append(dict(imageColumn=int(x), searchY=[top,bottom],
                            minimumLuma=minimum_luma, maximumRedGreenRatio=.20,
                            minimumRunPixels=2, startsInUpperHalf=bool(eligible),
                            run=[int(top+run[0]),int(top+run[-1])] if run is not None else None,
                            endInMouthFrame=float(local_y(top+run[-1])) if eligible else None))
    ends = [p['endInMouthFrame'] for p in support if p['endInMouthFrame'] is not None]
    if len(ends) < 3:
        return failed('insufficient-upper-half-crown-support', supportedColumns=len(ends))
    candidate = copy.deepcopy(original)
    boundary = float(np.median(ends)) + 1/length
    for probe in candidate['probes']:
        rows = [p for p in probe['profile'] if p['y'] > boundary]
        if not rows:
            return failed('no-cavity-below-supported-crown', boundaryInMouthFrame=boundary, halfwidth=probe['halfwidth'])
        chosen = min(rows, key=lambda p:p['meanLuma'])
        probe.update(sourceDarkSplitY=chosen['y'], sourceDarkSplitPx=chosen['y']*length,
                     meanLuma=chosen['meanLuma'])
    candidate['sourceDarkSplitY'] = candidate['probes'][1]['sourceDarkSplitY']
    candidate['darkSplitSensitivityPx'] = float(np.ptp([p['sourceDarkSplitY'] for p in candidate['probes']])*length)
    if candidate['sourceDarkSplitY'] < original['sourceDarkSplitY'] + 1/length:
        return failed('relocation-below-one-source-pixel', selectedDarkSplitY=candidate['sourceDarkSplitY'])
    try:
        edge = incisal(row, candidate)
        if edge['medianNegativeLumaSlope'] > -5:
            return failed('weak-incisal-contrast', medianNegativeLumaSlope=edge['medianNegativeLumaSlope'], maximumSlope=-5)
        palette = enamel.palette(image, edge)
        crown = upper_crown(row, edge)
    except OralMeasurementFailure as error:
        return failed('unchanged-gate-refused', candidateRefusal=error.evidence)
    candidate['cavityLocalization'] = dict(
        method='upper-shadow-after-observed-crown-v1', maximumAlternatives=1,
        originalDarkSplitY=original['sourceDarkSplitY'], originalRefusal=refusal,
        selectedDarkSplitY=candidate['sourceDarkSplitY'], upperBandProbes=support,
        minimumSupportedColumns=3, upperHalfRequired=True, boundaryInsetPixels=1,
        palette=palette, crown=crown, medianNegativeLumaSlope=edge['medianNegativeLumaSlope'],
        existingThresholdsRelaxed=False, sourcePixelsChanged=False, visualAccepted=False)
    return candidate
