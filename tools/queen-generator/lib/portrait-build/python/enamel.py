"""Separate enamel from wet pink tissue using this photograph's upper teeth."""
import numpy as np
from oral_measurement_error import OralMeasurementFailure


def chroma(rgb):
    rgb = np.asarray(rgb, float)
    return (rgb[..., :1] - rgb[..., 1:]) / np.maximum(rgb[..., :1], 1)


def palette(image, upper):
    """Keep the existing colour gate and expose its source-pixel refusals.

    A missing palette does not prove missing teeth: the incisal probes may
    cover lip tissue. Record those windows so acquisition and measurement can
    be investigated separately, without substituting pixels or relaxing gates.
    """
    samples, probes = [], []
    for point in upper['points']:
        x = int(round(point['pixel'][0]))
        top, bottom = point['searchY'][0], int(point['pixel'][1])
        strip = image[top:bottom + 1, x].astype(float)
        probe = dict(imageColumn=x, searchY=[int(top), bottom], pixels=len(strip),
                     acceptedSamples=0)
        probes.append(probe)
        if len(strip) == 0:
            continue
        luma = strip @ [.2126, .7152, .0722]
        minimum_luma = max(65, float(np.quantile(luma, .6)))
        bright = luma > minimum_luma
        neutral = chroma(strip)[:, 0] < .20
        valid = bright & neutral
        probe.update(minimumLuma=minimum_luma,
                     lumaRange=[float(luma.min()), float(luma.max())],
                     brightSamples=int(bright.sum()), neutralSamples=int(neutral.sum()),
                     acceptedSamples=int(valid.sum()))
        samples.extend(strip[valid])
    if len(samples) < 5:
        raise OralMeasurementFailure('Insufficient upper enamel colour reference',
            'upper-enamel-palette', samples=len(samples), minimumSamples=5,
            minimumAbsoluteLuma=65, lumaQuantile=.6, maximumRedGreenRatio=.20,
            comparisons='strict', probes=probes,
            **({'cavityLocalizationAttempt':upper['cavityLocalizationAttempt']} if 'cavityLocalizationAttempt' in upper else {}))
    rgb = np.asarray(samples)
    return dict(chroma=np.median(chroma(rgb), axis=0).tolist(),
                green=float(np.median(rgb[:, 1])), samples=len(samples))


def classify(rgb, reference):
    rgb = np.asarray(rgb, float)
    # A bright pink highlight can exceed an absolute luminance threshold.
    # Both chromatic channels must remain close to the same image's enamel.
    limits = np.asarray(reference['chroma']) + [.07, .09]
    return ((rgb[..., 1] > max(60, reference['green'] * .30)) &
            np.all(chroma(rgb) <= limits, axis=-1))


def classification_evidence(rgb, reference):
    """Explain the fixed lower-enamel predicate, without anatomical labels.

    The sampled mouth window includes cavity and lip tissue as well as any
    teeth. Bright rejected pixels are not proof of a missing dental row or
    permission to recolour them. This evidence never changes acceptance.
    """
    rgb = np.asarray(rgb, float)
    minimum_green = max(60, reference['green'] * .30)
    limits = np.asarray(reference['chroma']) + [.07, .09]
    brightness = rgb[..., 1] > minimum_green
    channels = chroma(rgb) <= limits
    colour = np.all(channels, axis=-1)
    return dict(scope='sample-window-not-anatomical-labels-v1', usedForAcceptance=False,
                sampledPixels=int(brightness.size),
                brightnessEligiblePixels=int(brightness.sum()),
                redGreenEligiblePixels=int(channels[..., 0].sum()),
                redBlueEligiblePixels=int(channels[..., 1].sum()),
                colourEligiblePixels=int(colour.sum()),
                jointlyEligiblePixels=int((brightness & colour).sum()),
                brightColourRejectedPixels=int((brightness & ~colour).sum()),
                dimColourEligiblePixels=int((~brightness & colour).sum()),
                minimumGreen=float(minimum_green), maximumChroma=limits.tolist(),
                comparisons=dict(green='strictly-greater', chroma='less-than-or-equal'))


def column_runs(mask, minimum_samples):
    """Return each column's first resolved crown, excluding isolated glints."""
    runs = []
    for x in range(mask.shape[1]):
        ys = np.flatnonzero(mask[:, x])
        groups = np.split(ys, np.flatnonzero(np.diff(ys) > 1) + 1)
        groups = [g for g in groups if len(g) >= minimum_samples and g[0] > 0]
        if groups:
            runs.append((x, int(groups[0][0]), int(groups[0][-1])))
    return runs


def column_evidence(mask, runs, coordinates):
    """Describe rejected sampling without changing the resolved-crown rule.

    Bound the report to one record per sampled column, even on a noisy image.
    A long run touching the top boundary cannot establish an independent lower
    row; distinguish it from an absent or too-short interior enamel run.
    """
    selected = {x: (a, b) for x, a, b in runs}
    probes = []
    for x in range(mask.shape[1]):
        ys = np.flatnonzero(mask[:, x])
        groups = [g for g in np.split(ys, np.flatnonzero(np.diff(ys) > 1) + 1) if len(g)]
        run = selected.get(x)
        probes.append(dict(column=x, sampleStart=coordinates[0, x].tolist(),
                           sampleEnd=coordinates[-1, x].tolist(), sampledPoints=mask.shape[0],
                           enamelSamples=int(len(ys)), touchesUpperBoundary=bool(mask[0, x]),
                           longestRunSamples=max((len(g) for g in groups), default=0),
                           longestInteriorRunSamples=max((len(g) for g in groups if g[0] > 0), default=0),
                           accepted=run is not None,
                           selectedRunSamples=list(run) if run else None,
                           selectedRunPixels=[coordinates[run[0], x].tolist(), coordinates[run[1], x].tolist()] if run else None))
    return probes
