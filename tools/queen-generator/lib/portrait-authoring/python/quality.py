"""Deterministic, subject-independent gates on measured native photographs.

Requested bank coordinates are never mistaken for observed articulation. The
same enamel/cavity measurements are used here and by the final calibration.
"""
import argparse
import json
import math
from pathlib import Path
import sys
from stationary_face import certified
from closed_lips import measure as measure_closed

BUILD = Path(__file__).resolve().parents[2] / 'portrait-build/python'
sys.path.insert(0, str(BUILD))
from oral_measurement_error import OralMeasurementFailure

POLICY = {
    'schema': 'queen.oral-quality-policy.v1',
    'closedGapRelative': .018, 'closedGapPixels': 2.0,
    'smallGapRelative': .022, 'openNarrowGapRelative': .05,
    'openGapRelative': .07, 'maximumGapRelative': .65,
    'maximumYawDriftDegrees': 3.0, 'maximumRollDriftDegrees': 2.0,
    'pitchReviewDegrees': 4.0, 'maximumPitchDriftDegrees': 8.0,
    'pitchCorroborationResidualPixels': 2.5,
    'maximumUpperFaceResidualIOD': .045,
    'minimumOpeningStepRelative': .005,
    'maximumDentalTexturePitchDegrees': 12.0,
    'maximumDentalTextureScaleChange': .02,
}


def dental_texture_projection(row, reference):
    """Bound frontal crown foreshortening for the independent enamel material.

    This role supplies tooth pixels in its own measured mouth chart. It never
    supplies a head pose, a lip contour or a jaw trajectory to the reader.
    Both photographed crowns must remain frontal, with under 2% relative
    vertical foreshortening; angular mouth anchors retain the strict pose gate.
    """
    source = row['angles']['pitch']
    target = reference['angles']['pitch']
    if not all(math.isfinite(p) for p in [source,target]):
        raise ValueError('Finite dental photograph orientations required')
    limit = POLICY['maximumDentalTexturePitchDegrees']
    if max(abs(source), abs(target)) > limit:
        return None
    scale = math.cos(math.radians(target)) / math.cos(math.radians(source))
    if abs(scale-1) > POLICY['maximumDentalTextureScaleChange']:
        return None
    return dict(kind='frontal-enamel-material-only', sourcePitchDegrees=source,
                referencePitchDegrees=target, relativeVerticalScale=scale,
                usedForHeadOrLipGeometry=False)



def opening_target(row, reference, siblings):
    """Describe a requested photograph inside the unchanged admission bounds.

    This is acquisition guidance, never a replacement measurement or acceptance.
    All sibling coordinates come from already qualified source photographs.
    """
    if row['opening'] == 0:
        return None
    width = reference['mouth']['outerWidthPx']
    minimum = POLICY['smallGapRelative'] if row['opening'] == .5 else (
        POLICY['openNarrowGapRelative'] if row['width'] == -1 else POLICY['openGapRelative'])
    low, high = minimum * width, POLICY['maximumGapRelative'] * width
    anchors, upper_anchor = [], False
    for other in siblings:
        if other['width'] != row['width'] or other['opening'] == row['opening']:
            continue
        gap = other['mouth']['centralOpeningPx']
        margin = POLICY['minimumOpeningStepRelative'] * width
        if other['opening'] < row['opening']:
            low = max(low, gap + margin)
        else:
            high = min(high, gap - margin)
            upper_anchor = True
        anchors.append(dict(id=other['id'], opening=other['opening'], gapPixels=gap,
                            sourceSha256=other.get('rgb', {}).get('sha256')))
    feasible = all(math.isfinite(v) for v in (width,low,high)) and width >= 16 and low < high
    # Stay inside observed neighbours. Without an upper neighbour, request a
    # modest aperture twice the lower bound, capped at the range midpoint.
    target = min((low+high)/2, 2*low) if feasible and not upper_anchor else (low+high)/2 if feasible else None
    return dict(schema='queen.oral-opening-target.v1', source='unchanged-policy-and-accepted-siblings',
                referenceMouthWidthPixels=width, minimumGapPixels=low, maximumGapPixels=high,
                targetGapPixels=target, targetRelative=target/width if feasible else None,
                feasible=feasible, acceptedSiblings=anchors, usedForAcceptance=False)


def assess(row, reference, kind, siblings=(), material_node=None, native_upper_reference=None, reader_aperture=None, *, pose_only=False):
    if not isinstance(pose_only, bool) or (pose_only and kind != 'grid'):
        raise ValueError('Pose-only diagnostics require a lip pose grid')
    errors, warnings, order_conflicts = [], [], []
    def reject(code, detail):
        errors.append({'code': code, 'detail': detail})
    mouth, ref = row['mouth'], reference['mouth']
    width = ref['outerWidthPx']
    values = [width, mouth['centralOpeningPx'], *row['anglesDifferenceDegrees'].values()]
    if not all(math.isfinite(x) for x in values) or width < 16:
        raise ValueError('Invalid measured geometry')
    gap = mouth['centralOpeningPx']
    ratio = gap / width
    opening = row['opening']
    minimum = (POLICY['smallGapRelative'] if opening == .5 else
               POLICY['openNarrowGapRelative'] if row['width'] == -1 else POLICY['openGapRelative'])
    if opening == 0:
        if abs(gap) > max(POLICY['closedGapPixels'], width * POLICY['closedGapRelative']):
            reject('mouth-not-closed', 'Requested closed lips are visibly separated.')
    elif ratio < minimum:
        reject('mouth-not-open', 'Photographed aperture is too small for the requested speech phase.')
    if ratio > POLICY['maximumGapRelative']:
        reject('mouth-over-open', 'Jaw opening is outside the conversational range.')
    delta = row['anglesDifferenceDegrees']
    registration = row['registrationMeasurement']
    residual = registration['upperFaceMedianResidualPx']
    landmarks = reference['landmarks']
    iod = math.dist(landmarks[33][:2], landmarks[263][:2]) * 768
    stationary = certified(row.get('stationaryUpperFace'), reference, row)
    if not stationary and abs(delta['yaw']) > POLICY['maximumYawDriftDegrees']:
        reject('head-yaw-drift', 'The head turned instead of preserving the source perspective.')
    if not stationary and abs(delta['roll']) > POLICY['maximumRollDriftDegrees']:
        reject('head-roll-drift', 'The head tilted sideways during mouth articulation.')
    # Jaw articulation influences the full-face solver. Authenticated masked
    # edits may instead prove subpixel stability in both orbits and the nose.
    # Raw angles remain in the report; landmark similarity alone cannot do this.
    texture_projection = dental_texture_projection(row, reference) if kind == 'mandible' else None
    if kind == 'mandible' and texture_projection is None:
        reject('dental-texture-perspective', 'The independent crown texture is too oblique for the frontal dental material.')
    if not stationary and texture_projection is None and (abs(delta['pitch']) > POLICY['maximumPitchDriftDegrees'] or
        (abs(delta['pitch']) > POLICY['pitchReviewDegrees'] and
         residual > POLICY['pitchCorroborationResidualPixels'])):
        reject('head-pitch-drift', 'A head nod is corroborated by the upper-face registration.')
    if residual / max(iod, 1) > POLICY['maximumUpperFaceResidualIOD']:
        reject('upper-face-drift', 'Features outside the mouth changed too much.')
    if not .92 <= registration['scale'] <= 1.08:
        reject('head-scale-drift', 'The head scale changed during the mouth edit.')
    for other in siblings:
        if other['width'] != row['width'] or other['opening'] == opening:
            continue
        difference = (gap - other['mouth']['centralOpeningPx']) / width
        if difference * (opening - other['opening']) <= POLICY['minimumOpeningStepRelative'] * abs(opening - other['opening']):
            reject('speech-phase-order', 'Measured openings do not follow the requested closed / small / open order.')
            order_conflicts.append(dict(siblingId=other['id'], siblingOpening=other['opening'],
                siblingGapPixels=other['mouth']['centralOpeningPx'],
                correction='increase' if opening > other['opening'] else 'decrease'))
    # Oral observations contribute only mouth pixels. Their eyelids are not
    # imported by the reader, so this is diagnostic rather than a false oral
    # rejection. Pose and upper-face geometry gates above remain mandatory.
    if row.get('landmarks'):
        for upper, lower in [(159,145),(386,374)]:
            before = math.dist(reference['landmarks'][upper][:2], reference['landmarks'][lower][:2])*768
            after = math.dist(row['landmarks'][upper][:2], row['landmarks'][lower][:2])*768
            if abs(after-before) > max(2, .35*before):
                warnings.append({'code':'unused-eyelid-change', 'detail':'Eyelids changed outside the extracted oral material.'})
                break
    features = {}
    if opening == 0 and not errors:
        closure = measure_closed(row)
        features['closedLipPixels'] = closure
        if closure['exposedEnamel']:
            reject('teeth-in-closed-mouth', 'Independently located enamel is exposed despite the closed-lip landmark measurement.')
    if row.get('stationaryUpperFace'):
        features['stationaryUpperFace'] = dict(**row['stationaryUpperFace'], certified=stationary)
    if texture_projection is not None:
        features['dentalTextureProjection'] = texture_projection
    # These are material requirements, not generic tests imposed on shut lips
    # or rounded vowels whose upper teeth should remain mostly hidden.
    # Keep pose admission separate from material admission. The legacy overall
    # verdict still requires both; this report cannot bypass any existing gate.
    if reader_aperture is not None:
        if reader_aperture != 'v1-speech-aperture-coverage-v1' or kind != 'grid' or opening not in (.5,1):
            raise ValueError('Invalid reader aperture acquisition contract')
        import subprocess
        helper=Path(__file__).resolve().parents[1]/'reader-aperture.mjs'
        if not material_node or not Path(material_node).is_absolute():
            raise RuntimeError('Bound Node runtime required for reader aperture qualification')
        result=subprocess.run([material_node,str(helper)],input=json.dumps(dict(row=row,reference=reference)),
                              text=True,capture_output=True,check=True,timeout=30)
        coverage=json.loads(result.stdout)
        if coverage.get('kind')!=reader_aperture or coverage.get('sourceSha256')!=row['rgb']['sha256']:
            raise RuntimeError('Unbound reader aperture evidence')
        features['readerApertureSupport']=coverage
        if coverage['status']!='accepted':
            reject('reader-aperture-unsupported','Photographed lip opening does not cover the V1 speech request.')
    pose_errors = list(errors)
    if pose_only:
        # A prompt experiment may have only original-photo preparations, without
        # a compiled native mouth chart. Keep every pose gate but issue a distinct
        # diagnostic which cannot become an accepted observation or donor.
        return {'schema': 'queen.oral-pose-diagnostic.v1', 'status': 'diagnostic',
                'policy': POLICY, 'id': row['id'], 'sourceSha256': row['rgb']['sha256'],
                'components': {'pose': {'status': 'rejected' if pose_errors else 'accepted',
                                        'reasons': pose_errors},
                               'material': {'status': 'not-assessed', 'reasons': []},
                               'retainPoseForSeparateMaterial': False,
                               'separateMaterialAdmissionEnabled': False},
                'features': features, 'warnings': warnings,
                'metrics': {'openingPixels': gap, 'openingRelative': ratio,
                            'anglesDifferenceDegrees': delta, 'upperFaceMedianResidualPx': residual,
                            'upperFaceResidualIOD': residual / max(iod, 1),
                            'openingOrderConflicts': order_conflicts,
                            'openingTarget': opening_target(row, reference, siblings)},
                'visualAccepted': False, 'portraitQualified': False}
    material_error_start = len(errors)
    needs_crown = kind == 'grid' and row['width'] == 0 and (opening == 1 or row['id'] == 'front-neutral-small')
    if needs_crown or kind in ('mandible', 'floor'):
        from oral_seam import measure as seam
        from incisal_edge import measure as incisal
        from calibrate import upper_crown, lower_arch, lower_floor
        try:
            cavity = seam(row)
            features['cavityLuma'] = cavity['probes'][1]['meanLuma']
            if 'cavityLocalization' in cavity:
                features['cavityLocalization'] = cavity['cavityLocalization']
            if needs_crown or kind == 'floor':
                edge = incisal(row, cavity)
                if edge['medianNegativeLumaSlope'] > -5:
                    raise OralMeasurementFailure('Upper enamel edge has insufficient contrast', 'upper-enamel-contrast',
                        medianNegativeLumaSlope=edge['medianNegativeLumaSlope'], maximumNegativeLumaSlope=-5,
                        probes=edge.get('points', []))
            if needs_crown:
                features['upperCrown'] = upper_crown(row, edge)
                if row['id']=='front-neutral-open':
                    from upper_material import qualify as qualify_material
                    features['upperMaterialSupport']=qualify_material(row,reference,cavity,edge,material_node,native_upper_reference)
            # A tongue pressed across the lower lip can pass mouth/pose gates.
            # Floor photos must expose a separate lower tooth row between the
            # tongue and lip, measured after the upper enamel and dark seam.
            if kind == 'mandible':
                features['lowerArch'] = lower_arch(row, reference)
            if kind == 'floor' or (kind == 'grid' and row['id'] == 'up-neutral-open'):
                features['lowerFloor'] = lower_floor(row)
        except ValueError as error:
            if getattr(error, 'evidence', None):
                features['refusedMaterialMeasurement'] = error.evidence
            reject('unusable-' + ('lower-enamel' if kind == 'mandible' else 'upper-enamel' if needs_crown else 'oral-floor'), str(error))
    material_required = needs_crown or kind in ('mandible', 'floor')
    material_reasons = errors[material_error_start:] if kind == 'grid' else errors
    components = {
        'pose': {'status': ('rejected' if pose_errors else 'accepted') if kind == 'grid' else 'not-applicable',
                 'reasons': pose_errors if kind == 'grid' else []},
        'material': {'status': ('rejected' if material_reasons else 'accepted') if material_required else 'not-required',
                     'reasons': material_reasons},
        'retainPoseForSeparateMaterial': kind == 'grid' and not pose_errors and bool(errors[material_error_start:]),
        'separateMaterialAdmissionEnabled': False,
    }
    return {'schema': 'queen.oral-frame-quality.v1', 'policy': POLICY, 'components': components,
            'status': 'rejected' if errors else 'accepted', 'id': row['id'],
            'sourceSha256': row['rgb']['sha256'], 'reasons': errors, 'warnings': warnings,
            'metrics': {'openingPixels': gap, 'openingRelative': ratio,
                        'anglesDifferenceDegrees': delta, 'upperFaceMedianResidualPx': residual,
                        'upperFaceResidualIOD': residual / max(iod, 1),
                        'openingOrderConflicts': order_conflicts,
                        'openingTarget': opening_target(row, reference, siblings)},
            'features': features, 'visualAccepted': False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--measurement', type=Path, required=True)
    parser.add_argument('--kind', choices=['grid', 'mandible', 'floor'], required=True)
    parser.add_argument('--siblings', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--material-node')
    parser.add_argument('--material-reference')
    parser.add_argument('--reader-aperture')
    args = parser.parse_args()
    data = json.loads(args.measurement.read_text())
    if len(data['rows']) != 2 or not data['rows'][0]['reference'] or data['rows'][1]['reference']:
        raise ValueError('One reference and one candidate measurement required')
    row, reference = data['rows'][1], data['rows'][0]
    if 'stationaryUpperFace' in row:
        # Recompute from authenticated pixels at the acceptance boundary. An
        # edited metric or a cached success flag cannot grant a certificate.
        from stationary_face import measure
        row['stationaryUpperFace'] = measure(reference,row)
    result = assess(data['rows'][1], data['rows'][0], args.kind, json.loads(args.siblings.read_text()), material_node=args.material_node, native_upper_reference=json.loads(args.material_reference) if args.material_reference else None, reader_aperture=args.reader_aperture)
    with args.output.open('x') as handle:
        json.dump(result, handle, indent=2, allow_nan=False)
        handle.write('\n')


if __name__ == '__main__':
    main()
