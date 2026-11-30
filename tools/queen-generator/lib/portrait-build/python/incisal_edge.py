#!/usr/bin/env python3
"""Measure upper incisal edges in native FLUX RGB sources, without inference.

Uses the same five neutral-frame abscissae as the original-engine probe.
The measured dark seam excludes lower teeth/floor from the upper-edge search.
Outputs evidence and confidence diagnostics, never a hidden calibration offset.
"""
from pathlib import Path
import hashlib
import json
import numpy as np
from PIL import Image, ImageDraw
from oral_measurement_error import OralMeasurementFailure


PROBES = np.array([-.12, -.06, 0, .06, .12])


def measure(row, seam, *, probe_columns=None):
    frame = np.asarray(seam['frame'])
    length = np.linalg.norm(frame[2:])
    ex = frame[2:] / length
    ey = np.array([-ex[1], ex[0]])
    xs = np.rint(frame[0] + PROBES * frame[2]).astype(int)
    probes = PROBES
    if probe_columns is not None:
        # An inter-dental gap can make a fixed column unobservable. Explicit
        # reviewed columns select other acquired pixels in the SAME span;
        # they never translate a measured edge or change the dental datum.
        if (not isinstance(probe_columns, list) or len(probe_columns) != 5
                or any(type(x) is not int for x in probe_columns)
                or probe_columns[0] != int(xs[0]) or probe_columns[-1] != int(xs[-1])
                or any(a >= b for a, b in zip(probe_columns, probe_columns[1:]))):
            raise ValueError('Five ordered reviewed image columns within the original incisal span required')
        xs = np.asarray(probe_columns, dtype=int)
        probes = (xs - frame[0]) / frame[2]
    image = Image.open(row['rgb']['path']).convert('RGB')
    rgb = np.asarray(image, float)
    luma = rgb @ np.array([.2126, .7152, .0722])
    upper = np.asarray(row['vision']['regions']['innerLips'])[:3]
    points = []
    for q, x in zip(probes, xs):
        # Project the fixed horizontal chart seam into this image column.
        q_seam = (x - frame[0] + seam['sourceDarkSplitY'] * frame[3]) / frame[2]
        seam_y = frame[1] + q_seam * frame[3] + seam['sourceDarkSplitY'] * frame[2]
        lo = int(np.ceil(np.interp(x, upper[:, 0], upper[:, 1])))
        hi = int(np.ceil(seam_y))
        if hi - lo < 2:
            raise OralMeasurementFailure('Unobservable upper cavity at ' + row['id'], 'upper-cavity',
                probeX=float(q), imageColumn=int(x), searchY=[lo,hi],
                availablePixels=hi-lo, minimumPixels=2,
                sourceDarkSeamImageY=float(seam_y), completedProbes=points,
                **({'cavityLocalizationAttempt':seam['cavityLocalizationAttempt']} if 'cavityLocalizationAttempt' in seam else {}))
        slopes = np.diff(luma[lo:hi + 1, x])
        index = int(np.argmin(slopes))
        y = lo + index + .5
        pixel = np.array([x, y])
        delta = pixel - frame[:2]
        points.append({
            'probeX': float(q), 'pixel': pixel.tolist(),
            'sourceFrameLocal': [float(delta @ ex / length), float(delta @ ey / length)],
            'negativeLumaSlope': float(slopes[index]),
            'rgbAbove': rgb[lo + index, x].tolist(),
            'rgbBelow': rgb[lo + index + 1, x].tolist(),
            'searchY': [lo, hi], 'sourceDarkSeamImageY': float(seam_y),
        })
    y = np.asarray([p['sourceFrameLocal'][1] for p in points])
    result = {
        'id': row['id'], 'rgb': row['rgb'], 'sourceFrame': frame.tolist(),
        'sourceMouthWidth': float(length), 'points': points,
        'medianIncisalYInSourceMouthFrame': float(np.median(y)),
        'incisalYRangeInSourceMouthFrame': [float(y.min()), float(y.max())],
        'medianNegativeLumaSlope': float(np.median([p['negativeLumaSlope'] for p in points])),
        'sourceDarkSplitY': seam['sourceDarkSplitY'],
        'sourceLowerY': seam['sourceLowerY'],
    }

    if 'cavityLocalization' in seam:
        result['cavityLocalization'] = seam['cavityLocalization']
    if 'cavityLocalizationAttempt' in seam:
        result['cavityLocalizationAttempt'] = seam['cavityLocalizationAttempt']
    return result
