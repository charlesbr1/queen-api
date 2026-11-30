"""Measured acceptance gates for native expression photographs.

Prompt coordinates are requests. They do not prove that both eyelids actually
reach the requested opening. Area divided by squared corner distance removes
translation, scale and in-plane roll from this measurement.
"""
import math


def aperture(points):
    if len(points) != 6 or any(len(p) != 2 or not all(math.isfinite(v) for v in p) for p in points):
        raise ValueError('Six finite eye contour points required')
    width2 = sum((points[0][k] - points[3][k]) ** 2 for k in range(2))
    if width2 < 16:
        raise ValueError('Eye corners are not observable')
    area = abs(sum(a[0] * b[1] - a[1] * b[0] for a, b in zip(points, points[1:] + points[:1]))) / 2
    return area / width2


def measure_blink(anchor, expression, amount):
    if not math.isfinite(amount) or not 0 < amount <= 1:
        raise ValueError('Requested blink amount must be in (0, 1]')
    ratios, absolute = [], []
    for eye in ('leftEye', 'rightEye'):
        rest = aperture(anchor['regions'][eye])
        if rest < .035:
            raise ValueError('An open, observable eye is required in the head source')
        absolute.append(aperture(expression['regions'][eye]))
        ratios.append(absolute[-1] / rest)
    expected = 1 - amount
    # Vision leaves a narrow contour on a closed lid. Partial observations must
    # be observably partial on BOTH eyes; a wink cannot become a normal blink.
    # A fully closed native lid can retain 34% of Vision's open-eye polygon
    # when lashes are seen obliquely (see the native regression fixtures).
    # This is detector area, not visible iris area. Keep a narrow absolute
    # strip AND a reduction greater than half on each eye; never average eyes.
    tolerance = .40 if amount == 1 else .18
    accepted = all(abs(r - expected) <= tolerance for r in ratios) and abs(ratios[0] - ratios[1]) <= .20
    if amount == 1:
        # Vision encloses the lash band even on fully closed lids. Its area is
        # larger on wide eyes / foreshortened views. The absolute .075 cap
        # remains unchanged; the independent check handles thicker strips.
        accepted = accepted and all(a <= .075 for a in absolute)
    return dict(schema='queen.blink.aperture-measurement.v1', requestedAmount=amount,
                relativeAperture=ratios, normalizedAperture=absolute, expectedRelativeAperture=expected,
                tolerance=tolerance, accepted=accepted,
                pupilsUsed=False, measuredFrom='native Vision eye contours')


def closed_blink_evidence(report, secondary):
    """Expose the existing corroboration predicates without changing them.

    Eye indices belong to each detector; they are not matched across models.
    Coefficients are not probabilities and disagreement never proves a
    photograph defect. A crop experiment still needs fresh qualification.
    """
    eligibility = dict(
        fullClosureRequested=report['requestedAmount'] == 1,
        visionRelative=all(r <= .40 for r in report['relativeAperture']),
        visionBilateral=abs(report['relativeAperture'][0]-report['relativeAperture'][1]) <= .20,
        visionAbsolute=all(a <= .10 for a in report['normalizedAperture']))
    evidence = dict(eligibility=eligibility, independentStatus='unavailable',
                    independentEyes=[], corroborates=False)
    if secondary is None:
        return evidence
    anchor, frame = secondary
    for row in (anchor, frame):
        if row.get('faces') != 1:
            return dict(evidence, independentStatus='not-single-face')
        for key in ('eyeAperture', 'blinkCoefficients'):
            values = row.get(key)
            if not isinstance(values, list) or len(values) != 2 or not all(isinstance(v, (int, float)) and math.isfinite(v) and 0 <= v <= 1 for v in values):
                return dict(evidence, independentStatus='invalid-values')
    evidence['independentStatus'] = 'measured'
    for index, (a, b, s, t) in enumerate(zip(anchor['eyeAperture'], frame['eyeAperture'], anchor['blinkCoefficients'], frame['blinkCoefficients'])):
        checks = dict(anchorObservable=a >= .10, absoluteClosure=b <= .045,
                      relativeClosure=a > 0 and b/a <= .20,
                      anchorRelaxed=s <= .25, closureCoefficient=t >= .55,
                      coefficientIncrease=t-s >= .45)
        evidence['independentEyes'].append(dict(index=index, anchorAperture=a,
            aperture=b, relativeAperture=b/a if a > 0 else None,
            anchorBlinkCoefficient=s, blinkCoefficient=t, coefficientIncrease=t-s,
            checks=checks, supportsClosure=all(checks.values())))
    evidence['corroborates'] = all(eligibility.values()) and all(e['supportsClosure'] for e in evidence['independentEyes'])
    return evidence


def confirm_closed_blink(report, secondary):
    """Corroborate an ambiguous absolute Vision lash band, with the same gates."""
    return closed_blink_evidence(report, secondary)['corroborates']


def assess_blink(anchor, expression, amount, secondary=None):
    report = measure_blink(anchor, expression, amount)
    primary_accepted = report['accepted']
    corroboration = closed_blink_evidence(report, secondary)
    if not primary_accepted and corroboration['corroborates']:
        report.update(accepted=True, acceptance='corroborated-native-closed-lash-band',
                      independentMeasurement=dict(anchor=secondary[0], expression=secondary[1]))
    vision = []
    for index, (relative, absolute) in enumerate(zip(report['relativeAperture'], report['normalizedAperture'])):
        checks = dict(requestedOpening=abs(relative-report['expectedRelativeAperture']) <= report['tolerance'])
        if amount == 1:
            checks['absoluteClosure'] = absolute <= .075
        vision.append(dict(region=('leftEye', 'rightEye')[index], checks=checks))
    report['diagnosis'] = dict(schema='queen.blink-observation-diagnosis.v1',
        stage='observation-qualification', primaryAccepted=primary_accepted,
        visionEyes=vision, bilateralAccepted=abs(report['relativeAperture'][0]-report['relativeAperture'][1]) <= .20,
        corroboration=corroboration,
        cause=None if report['accepted'] else 'measurement-or-photograph',
        sourceRgbEdited=False, clientCompensationApplied=False,
        diagnosticChangesAcceptance=False, visualAccepted=False)
    return report


def require_blink(anchor, expression, amount, secondary=None):
    report = assess_blink(anchor, expression, amount, secondary)
    if not report['accepted']:
        raise ValueError('Native blink does not match both requested eyelids: ' + str(report))
    return report


def measure_mouth(anchor, expression, amount):
    """Measure whether an open-mouth texture actually changes native lips."""
    if not math.isfinite(amount) or not 0 < amount <= 1:
        raise ValueError('Requested mouth amount must be in (0, 1]')
    rest = aperture(anchor['regions']['innerLips'])
    opened = aperture(expression['regions']['innerLips'])
    accepted = opened >= .12*amount and opened-rest >= .08*amount
    report = dict(schema='queen.mouth.aperture-measurement.v1', requestedAmount=amount,
                  anchorNormalizedAperture=rest, normalizedAperture=opened,
                  apertureIncrease=opened-rest, accepted=accepted,
                  measuredFrom='native Vision inner lip contours')
    return report


def require_mouth(anchor, expression, amount):
    report = measure_mouth(anchor, expression, amount)
    if not report['accepted']:
        raise ValueError('Native mouth does not visibly open: ' + str(report))
    return report


def measure_manifest(manifest):
    """Evaluate immutable observations before expensive matting and fitting.

    A failed expression is data for the bounded acquisition loop. Invalid
    provenance or malformed measurements still abort the loop immediately.
    The preparation stage independently repeats these same acceptance gates.
    """
    import hashlib
    import json
    from pathlib import Path

    def checked(record):
        path = Path(record['path'])
        if path.is_symlink() or hashlib.sha256(path.read_bytes()).hexdigest() != record['sha256']:
            raise ValueError('Expression measurement input changed')
        return path

    source = json.loads(Path(manifest).read_text())
    if source.get('schema') != 'queen.expression-quality.input.v1':
        raise ValueError('Explicit expression quality input required')
    independent = {}
    if source.get('eyelidMeasurements'):
        from measure_native_expressions import MODEL_SHA256, MEDIAPIPE_VERSION
        measured = json.loads(checked(source['eyelidMeasurements']).read_text())
        if (measured.get('schema') != 'queen.native-eyelids.measurements.v1'
                or measured.get('modelSha256') != MODEL_SHA256
                or measured.get('mediapipeVersion') != MEDIAPIPE_VERSION
                or measured.get('sourceRgbEdited') is not False):
            raise ValueError('Pinned independent eyelid measurements required')
        independent = {row['id']: row for row in measured['rows']}
        if len(independent) != len(measured['rows']):
            raise ValueError('Duplicate eyelid measurements')
    rows = []
    seen = set()
    for frame in source['frames']:
        if frame['id'] in seen or frame['channel'] not in ('blink', 'jawOpen'):
            raise ValueError('Unique supported expression observations required')
        seen.add(frame['id'])
        checked(frame['rgb']); checked(frame['anchorRgb'])
        anchor = json.loads(checked(frame['anchorLandmarks']).read_text())
        expression = json.loads(checked(frame['landmarks']).read_text())
        secondary = None
        if frame['channel'] == 'blink' and independent:
            a, b = independent['head-'+str(frame['anchor'])], independent[frame['id']]
            if a['imageSha256'] != frame['anchorRgb']['sha256'] or b['imageSha256'] != frame['rgb']['sha256']:
                raise ValueError('Independent eyelid measurements refer to other images')
            secondary = a, b
        amount = frame.get('amount', 1)
        # Keep malformed geometry separate from a valid but insufficient pose.
        if frame['channel'] == 'blink':
            result = assess_blink(anchor, expression, amount, secondary)
        else:
            result = measure_mouth(anchor, expression, amount)
        rows.append(dict(id=frame['id'], imageSha256=frame['rgb']['sha256'], **result))
    return dict(schema='queen.expression-quality.v1', rows=rows,
                accepted=bool(rows) and all(row['accepted'] for row in rows))


if __name__ == '__main__':
    import argparse
    import json
    from pathlib import Path
    parser = argparse.ArgumentParser()
    parser.add_argument('--manifest', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    report = measure_manifest(args.manifest)
    with args.output.open('x') as output:
        output.write(json.dumps(report, indent=2)+'\n')
