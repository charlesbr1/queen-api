"""Bind whole oral photographs while retaining measured lip rig calibration."""
import copy
import json
from pathlib import Path
from calibrate import (digest, write, empty_contour, WIDTHS, measure_seam,
                       measure_incisal, upper_crown, lower_arch, native_upper_attachment)
from photographic_oral_materials import checked_inputs, STRATEGY
from oral_measurement_error import OralMeasurementFailure


def native_lower_arch(rows, reference, reviewed):
    """Qualify an exposed frontal crown, retaining every refused measurement.

    Neutral width remains preferred. A wider or narrower acquired photograph
    can supply the compatibility geometry when its lower enamel is visible and
    passes the same native-pixel and transported-support gates. The oral scene
    still owns its independently measured dental material and registration.
    """
    attempts, first_failure = [], None
    for width in (0, 1, -1):
        matches = [r for r in rows if (r['width'], r['opening']) == (width, 1)]
        if len(matches) != 1:
            raise ValueError('One complete frontal crown observation per width required')
        row = matches[0]
        attempt = dict(id=row['id'], sourceSha256=row['rgb']['sha256'], width=width, opening=1)
        if not reviewed[row['rgb']['sha256']]['visibility']['lowerTeeth']:
            attempts.append(dict(attempt, status='not-visible'))
            continue
        try:
            arch = lower_arch(row, reference)
            attempts.append(dict(attempt, status='measured'))
            return arch, dict(kind='native-frontal-lower-crown-selection-v1',
                maximumAttempts=3, attempts=attempts, sourcePixelsChanged=False,
                thresholdsChanged=False, materialUse=False)
        except OralMeasurementFailure as error:
            if first_failure is None:
                first_failure = error
            attempts.append(dict(attempt, status='unobservable', reason=str(error), evidence=error.evidence))
    if first_failure is None:
        first_failure = OralMeasurementFailure('No reviewed visible frontal lower crown', 'lower-crown')
    first_failure.evidence = dict(first_failure.evidence, selectionAttempts=attempts)
    raise first_failure


def calibrate(source, grids, review_file, out, evidence):
    if [angle for angle, _ in grids] != ['front', 'left', 'up', 'right', 'down']:
        raise ValueError('Five ordered fresh photographic mouth grids required')
    review_file = Path(review_file).resolve()
    review = json.loads(review_file.read_text())
    if (review.get('schema') != 'queen.photographic-oral-visibility-review.v1'
            or review.get('visualAccepted') is not True
            or review.get('sourcePhotoSha256') != source['source']['sha256']):
        raise ValueError('Explicit subject-bound photographic visibility review required')
    review_hash = digest(review_file)
    if any(item['evidenceSha256'] != review_hash for item in source['photographicOral']['observations']):
        raise ValueError('Photographic observations must bind their actual visibility review')
    reviewed = {item['sourceRgbSha256']: item for item in review['observations']}
    for item in source['photographicOral']['observations']:
        expected = {k: v for k, v in item.items() if k != 'evidenceSha256'}
        if reviewed.get(item['sourceRgbSha256']) != expected:
            raise ValueError('Photographic visibility or generation differs from review')
    checked_inputs(source, [data for _, data in grids])
    incisal, crowns = [], []
    for angle, data in grids:
        row = next(r for r in data['rows'] if (r['width'], r['opening']) == (0, 1))
        edge = measure_incisal(row, measure_seam(row))
        if edge['medianNegativeLumaSlope'] > -5:
            raise ValueError('Upper edge lacks existing contrast gate: ' + angle)
        incisal.append(edge['medianIncisalYInSourceMouthFrame'])
        crowns.append(upper_crown(row, edge))
    front = grids[0][1]['rows']
    reference = next(r for r in front if r['reference'])
    arch, arch_selection = native_lower_arch(front, reference, reviewed)
    attachment = native_upper_attachment(front)
    crown_row = next(r for r in front if r['rgb']['sha256'] == attachment['sourceSha256'])
    crown = upper_crown(crown_row, attachment['edge'])
    calibration = dict(
        oralStrategy=STRATEGY, photographicOral=copy.deepcopy(source['photographicOral']),
        photographicVisibilityReview=dict(path=str(review_file), sha256=review_hash),
        lowerLipBend=empty_contour(False), upperLipDrape=empty_contour(True),
        lowerLipThickness=dict(kind='lower-lip-thickness-v1', openings=[.5,.75,1],
                               widths=WIDTHS, valuesIOD=[[0,0,0] for _ in WIDTHS]),
        upperDentalRegistration=dict(kind='shared-upper-incisal-v1', sourceY=incisal, targetY=incisal),
        lowerOralObservations=[], upperCrownEvidence=crowns, upperRestingCrown=crown,
        upperAttachmentObservation=attachment, lowerArchEvidence=arch,
        lowerArchSelection=arch_selection,
        automaticGeometry=True, evidence=evidence,
        method='Measured native lip contours; whole acquired oral photographs. Legacy dental fields retained for compatible geometry only; no dental or tissue reconstruction.')
    from photographic_articulators import prepare_articulators
    prepare_articulators(source, calibration, grids, out)
    for angle, data in grids:
        for row in data['rows']:
            row['rgb']['path'] = str(Path(row['rgb']['path']).relative_to(out))
        write(out/(angle+'.json'), data)
    write(out/'calibration.json', calibration)
    write(out/'inputs.json', dict(schema='queen.portrait-authoring-inputs.v2',
        subject=source['subject'], sourcePhotoSha256=source['source']['sha256'],
        nativeInferenceCached=False, measurements=[angle+'.json' for angle, _ in grids],
        calibration='calibration.json'))
