"""Upper crown pixel gates shared by ordinary and recovered cavity measurements."""
import numpy as np
from PIL import Image
from oral_measurement_error import OralMeasurementFailure


def crown_pixel_evidence(rgb, minimum_luma):
    """Explain the existing pixel predicate without changing a crown decision.

    Counts describe sampled RGB, not anatomical labels. The same predicate may
    be inspected below the selected edge, within its original cavity window;
    those pixels are diagnostic only and never extend the acceptance window.
    """
    luma_ok = rgb @ [.2126, .7152, .0722] > minimum_luma
    colour_ok = (rgb[:, 0] - rgb[:, 1]) / (rgb[:, 0] + 1) < .20
    eligible = np.flatnonzero(luma_ok & colour_ok)
    runs = np.split(eligible, np.flatnonzero(np.diff(eligible) > 1) + 1)
    return dict(sampledPixels=len(rgb), lumaEligiblePixels=int(luma_ok.sum()),
                colourEligiblePixels=int(colour_ok.sum()), jointlyEligiblePixels=len(eligible),
                brightColourRejectedPixels=int((luma_ok & ~colour_ok).sum()),
                dimColourEligiblePixels=int((~luma_ok & colour_ok).sum()),
                longestJointRunPixels=max((len(r) for r in runs), default=0))

def upper_crown(row, edge):
    image = np.asarray(Image.open(row['rgb']['path']).convert('RGB'), float)
    heights, probes = [], []
    for point in edge['points']:
        x = int(round(point['pixel'][0]))
        bottom = int(point['pixel'][1])
        top = point['searchY'][0]
        rgb = image[top:bottom + 1, x]
        luma = rgb @ [.2126, .7152, .0722]
        minimum_luma = max(65, float(luma.max()) * .55)
        enamel = (luma > minimum_luma) & ((rgb[:, 0] - rgb[:, 1]) / (rgb[:, 0] + 1) < .20)
        # A contiguous enamel run excludes lip RGB above and black below.
        runs = np.split(np.flatnonzero(enamel), np.flatnonzero(np.diff(np.flatnonzero(enamel)) > 1) + 1)
        runs = [r for r in runs if len(r) >= 2]
        # A bright but pink strip, a dark strip, isolated highlights and an
        # edge selected above qualifying pixels require different investigation.
        # Retain this distinction automatically, without labelling pixels as
        # teeth or promoting the remainder to the measured crown.
        remainder_top = bottom + 1
        remainder_bottom = min(image.shape[0] - 1, int(point['searchY'][1]))
        remainder = image[remainder_top:remainder_bottom + 1, x]
        probes.append(dict(imageColumn=x, searchY=[int(top), bottom],
                           cavitySearchY=list(point['searchY']),
                           selectedIncisalPixel=list(point['pixel']),
                           minimumLuma=minimum_luma, maximumRedGreenRatio=.20,
                           qualifyingRunPixels=[len(r) for r in runs],
                           pixelEligibility=crown_pixel_evidence(rgb, minimum_luma),
                           remainingCavity=dict(
                               searchY=[remainder_top, remainder_bottom] if len(remainder) else None,
                               usedForAcceptance=False,
                               pixelEligibility=crown_pixel_evidence(remainder, minimum_luma))))
        if runs:
            run = max(runs, key=len)
            heights.append(float(len(run)))
    if len(heights) < 3:
        # Expose the existing source-pixel gate to the retry diagnostic.
        # These probes explain a refusal; they never supply missing enamel.
        raise OralMeasurementFailure('Upper enamel crown cannot be measured independently: ' + row['id'],
            'upper-crown', validColumns=len(heights), columns=len(edge['points']),
            minimumColumns=3, minimumRunPixels=2, probes=probes)
    height = float(np.median(heights))
    result = dict(id=row['id'], sourceSha256=row['rgb']['sha256'], columns=len(heights),
                  heightPixels=height, heightInMouthFrame=height / edge['sourceMouthWidth'])
    if 'cavityLocalization' in edge:
        result['cavityLocalization'] = edge['cavityLocalization']
    return result

