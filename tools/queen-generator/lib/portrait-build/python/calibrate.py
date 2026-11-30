"""Measure a portable oral calibration from this portrait's observations.

No template archive, other identity, or hand-entered vertex index is used.
Sparse contour residuals are conservative estimates, recorded for visual review.
"""
import argparse
import copy
import hashlib
import json
import shutil
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

import mouth_chart as chart
from oral_seam import measure as measure_seam
from incisal_edge import measure as measure_incisal
import enamel
from upper_crown import crown_pixel_evidence, upper_crown
from oral_measurement_error import OralMeasurementFailure

OPENINGS = [0, .1, .2, .25, .35, .5, .75, 1]
WIDTHS = [-1, 0, 1]
X = np.array([0, .1, .2, .3, .4, .45, .5])


def write(file, value):
    with file.open('x') as handle:
        json.dump(value, handle, indent=2, allow_nan=False)
        handle.write('\n')


def digest(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


def empty_contour(upper):
    # The final curves are fitted against the prepared anatomical surface.
    return dict(kind='symmetric-upper-lip-drape-v1' if upper else 'symmetric-lower-lip-bend-v1',
                openings=OPENINGS, widths=WIDTHS, x=X.tolist(),
                valuesIOD=np.zeros((len(WIDTHS), len(OPENINGS), len(X))).tolist())




def upper_articulation(rows):
    """Measure exposed enamel by phoneme, without assuming a nominal opening.

    An unobservable narrow mouth is not evidence of a zero-height crown. It
    supplies no upward correction; the explicit reason stays in the receipt.
    Two edge pixels are the measurement uncertainty, not an aesthetic gain.
    """
    evidence = []
    for width in WIDTHS:
        for opening in [.5, 1]:
            selected = [r for r in rows if r['width'] == width and r['opening'] == opening]
            if len(selected) != 1:
                raise ValueError('Missing or ambiguous frontal crown observation')
            row = selected[0]
            result = dict(id=row['id'], sourceSha256=row['rgb']['sha256'],
                          width=width, opening=opening, uncertaintyPixels=2)
            try:
                edge = measure_incisal(row, measure_seam(row))
                result.update(upper_crown(row, edge), status='measured',
                              sourceMouthWidth=edge['sourceMouthWidth'])
            except ValueError as error:
                result.update(status='unobservable', reason=str(error))
            evidence.append(result)
    return evidence


def measure_lower_row(row):
    """Locate the lower enamel after the upper arch and cavity, in source pixels."""
    return _measure_lower_row(row, measure_seam(row))


def _measure_lower_row(row, seam):
    upper = measure_incisal(row, seam)
    frame = np.array(seam['frame'])
    length = np.linalg.norm(frame[2:])
    lo = max(seam['sourceDarkSplitY'], upper['medianIncisalYInSourceMouthFrame'] + 1 / length)
    hi = seam['sourceLowerY'] - .75 / length
    if hi - lo < 2 / length:
        raise OralMeasurementFailure('No distinct photographed lower dental row', 'lower-enamel', availablePixels=float((hi-lo)*length), minimumPixels=2.0)
    xs = np.linspace(-.18, .18, 73)
    ys = np.linspace(lo, hi, max(40, int((hi - lo) * length * 8)))
    xx, yy = np.meshgrid(xs, ys)
    image = np.array(Image.open(row['rgb']['path']).convert('RGB'))
    coordinates = chart.to_pixels(np.stack([xx, yy], -1), frame)
    rgb = chart.remap(image, coordinates).astype(float)
    colour = enamel.palette(image, upper)
    whiteness = enamel.classify(rgb, colour)
    step = (ys[1] - ys[0]) * length
    minimum_samples = max(2, int(np.ceil(.75 / step)))
    runs = enamel.column_runs(whiteness, minimum_samples)
    if len(runs) < len(xs) * .5:
        from lower_boundary_evidence import lower_boundary_evidence
        boundary_check = lower_boundary_evidence(row, image, frame, hi, colour)
        raise OralMeasurementFailure('Lower enamel is not independently observable', 'lower-enamel',
            validColumns=len(runs), columns=len(xs), minimumColumnFraction=.5, minimumRunPixels=.75,
            minimumRunSamples=minimum_samples, sampleStepPixels=float(step),
            sourceMouthFrame=frame.tolist(), sourceMouthWidth=float(length),
            sampleYRangeInMouthFrame=[float(lo), float(hi)], enamelReference=colour,
            pixelEligibility=enamel.classification_evidence(rgb, colour),
            upperBoundaryRunExcluded=True, probes=enamel.column_evidence(whiteness, runs, coordinates),
            lowerBoundaryCrossCheck=boundary_check)
    incisal = float(np.median([ys[a] for _, a, _ in runs]))
    # Measure the crown itself. Distance to the lip also includes pink tissue
    # and must not become a fabricated enamel height.
    height = min(float(np.median([ys[b] - ys[a] for _, a, b in runs])), .065)
    result = dict(incisalY=incisal, cutY=max(lo, incisal - 1.5 / length),
                  visibleHeight=height, validColumns=len(runs), columns=len(xs),
                  sourceMouthWidth=length, sourceLowerY=seam['sourceLowerY'], enamelReference=colour,
                  crownBoundary=dict(censoredColumns=sum(b == len(ys)-1 for _, _, b in runs),
                      validColumns=len(runs), sampleYRange=[float(lo), float(hi)],
                      sourcePixelsChanged=False))
    if 'cavityLocalization' in seam:
        result['cavityLocalization'] = seam['cavityLocalization']
    return result


def lower_arch(row, reference=None):
    from lower_boundary_recovery import lower_with_recovery
    def qualify(result):
        if result['visibleHeight'] * result['sourceMouthWidth'] < 2.5:
            raise OralMeasurementFailure('Lower crown is too small to register', 'lower-crown', heightPixels=float(result['visibleHeight']*result['sourceMouthWidth']), minimumPixels=2.5)
        if reference is not None:
            from lower_render_support import lower_arch_render_support
            result['renderSupport'] = lower_arch_render_support(result, reference)
        return result
    return lower_with_recovery(row, measure_seam(row), lambda seam: _measure_lower_row(row,seam), qualify)


def lower_floor(row):
    # Floor textures require a resolved tooth/lip separator, not a crown tall
    # enough to calibrate a rigid arch. Recovery keeps these existing gates.
    from lower_boundary_recovery import lower_with_recovery
    def qualify(result):
        separation = (result['sourceLowerY'] - result['incisalY']) * result['sourceMouthWidth']
        if separation < 1.0:
            raise OralMeasurementFailure('Lower oral tissue is not separated from the lip', 'lower-floor', separationPixels=float(separation), minimumPixels=1.0)
        return dict(validColumns=result['validColumns'], columns=result['columns'], separationPixels=separation)
    return lower_with_recovery(row, measure_seam(row), lambda seam: _measure_lower_row(row,seam), qualify)



def native_upper_attachment(rows):
    """Use the least exaggerated neutral pose with a resolved incisal edge.

    The historical V1 calibration already used a moderate opening to avoid
    expression drift in generated extreme poses. Keep the same contrast gate;
    record each attempted observation and never use pose teeth as material.
    """
    attempts=[]
    for opening in (.5,1):
        found=[r for r in rows if r['width']==0 and r['opening']==opening]
        if len(found)!=1:raise RuntimeError('One qualified neutral-width attachment pose required')
        row=found[0];attempt=dict(id=row['id'],sourceSha256=row['rgb']['sha256'],opening=opening,minimumNegativeLumaSlope=-5)
        try:
            edge=measure_incisal(row,measure_seam(row))
            contrast=edge['medianNegativeLumaSlope']
            if not np.isfinite(contrast) or contrast>-5:raise ValueError('Upper attachment lacks photographed edge contrast')
            attempts.append(dict(attempt,status='measured',medianNegativeLumaSlope=contrast))
            return dict(kind='native-incisal-position-v1',sourceSha256=row['rgb']['sha256'],id=row['id'],frame=edge['sourceFrame'],upperIncisalY=edge['medianIncisalYInSourceMouthFrame'],edge=edge,materialUse=False,selection=dict(kind='least-open-neutral-incisal-v1',maximumAttempts=2,attempts=attempts))
        except ValueError as error:
            attempts.append(dict(attempt,status='unobservable',reason=str(error)))
    raise OralMeasurementFailure('No resolved neutral native upper attachment','upper-attachment',attempts=attempts,maximumAttempts=2)


def separate_calibration(source, grids, donor_file, out, evidence):
    """Lip photos own pose; an authenticated derived crop owns oral materials."""
    def bound(record):
        p = Path(record['path'])
        if not p.is_absolute() or any(q.is_symlink() for q in (p,*p.parents)) or digest(p) != record['sha256']:
            raise ValueError('Separate material evidence changed')
        return p
    donor_file = Path(donor_file)
    donor = json.loads(donor_file.read_text())
    if (donor.get('schema') != 'queen.oral-material-donor.v1' or donor.get('geometryDonor') is not False
            or donor['sourcePhoto']['sha256'] != source['source']['sha256'] or donor.get('sourcePixelGatesUnchanged') is not True):
        raise ValueError('Separate donor does not belong to this original photograph')
    material = json.loads(bound(donor['evidence']).read_text())
    if material['sourcePixelGatesUnchanged'] is not True or material['geometryDonor'] is not False:
        raise ValueError('Photographed material-only evidence required')
    shared = out/'oral-donor'; shared.mkdir()
    layers = {}
    for role in ('upper','lower','tissue'):
        p=bound(donor['layers'][role]); dest=shared/(role+'.png');shutil.copyfile(p,dest)
        layers[role]=dict(path=str(dest.relative_to(out)),sha256=digest(dest))
    arch=material['lowerArch']; crown=material['upperCrown']
    if arch['visibleHeight']*arch['sourceMouthWidth'] < 2.5 or material['tongueSamples'] < 24:
        raise ValueError('Insufficient independently photographed oral support')
    # A donor owns material, not the pose-dependent placement of the arch.
    # A native edge can locate attachment even when its teeth are unsuitable
    # as a texture. Its contrast gate remains the existing acquisition gate.
    front_rows=next(data['rows'] for angle,data in grids if angle=='front')
    try:
        attachment=native_upper_attachment(front_rows)
    except ValueError as error:
        # Only a crop of this job's own qualified frontal pose can supply a
        # fallback placement; an unrelated cached donor is not geometry proof.
        hashes={r['rgb']['sha256'] for angle,data in grids if angle=='front' for r in data['rows'] if r['opening']==1}
        if donor['sourceRgb']['sha256'] not in hashes:
            raise ValueError('Upper attachment is unobservable; acquire material from a qualified current frontal pose') from error
        attachment=dict(kind='same-pose-derived-incisal-position-v1',sourceSha256=donor['generatedRgb']['sha256'],frame=material['frame'],upperIncisalY=material['upperIncisalY'],nativeReason=str(error),nativeEvidence=getattr(error,'evidence',None))
    registration=dict(kind='shared-upper-incisal-v1',sourceY=[material['upperIncisalY']]*5,targetY=[material['upperIncisalY']]*5)
    calibration=dict(lowerLipBend=empty_contour(False),upperLipDrape=empty_contour(True),
        lowerLipThickness=dict(kind='lower-lip-thickness-v1',openings=[.5,.75,1],widths=WIDTHS,valuesIOD=[[0,0,0] for _ in WIDTHS]),
        upperDentalRegistration=registration,lowerOralObservations=[],
        oralStrategy='separate-oral-materials-v1',
        oralDonor=dict(record=dict(path=str(donor_file),sha256=digest(donor_file)),evidence=material,layers=layers,generatedRgbSha256=donor['generatedRgb']['sha256']),
        upperRestingCrown=crown,upperAttachmentObservation=attachment,lowerArchEvidence=arch,automaticGeometry=True,
        method='Qualified native lip poses; separately measured upper/lower enamel and photographic oral tissue. No pose enamel enters lip calibration.',evidence=evidence)
    for angle,data in grids:
        for row in data['rows']: row['rgb']['path']=str(Path(row['rgb']['path']).relative_to(out))
        write(out/(angle+'.json'),data)
    write(out/'calibration.json',calibration)
    write(out/'inputs.json',dict(schema='queen.portrait-authoring-inputs.v2',subject=source['subject'],
        sourcePhotoSha256=source['source']['sha256'],nativeInferenceCached=source.get('photographicEvidence',{}).get('cacheSupplied'),
        measurements=[angle+'.json' for angle,_ in grids],calibration='calibration.json'))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--oral-donor', type=Path)
    parser.add_argument('--photographic-review', type=Path)
    args = parser.parse_args()
    source = json.loads(args.input.read_text())
    out = args.output
    out.mkdir()
    photos = out / 'photos'
    photos.mkdir()
    grids = []
    mandible = None
    floors = {}
    evidence = []
    for item in source['measurements']:
        data = json.loads(Path(item['file']).read_text())
        for row in data['rows']:
            original = Path(row['rgb']['path'])
            if digest(original) != row['rgb']['sha256']:
                raise ValueError('Oral photograph changed')
            name = row['rgb']['sha256'] + '.png'
            destination = photos / name
            if not destination.exists():
                shutil.copyfile(original, destination)
            row['rgb']['path'] = str(destination)
        evidence.append(dict(angle=item['angle'], sha256=digest(Path(item['file'])),
                             poseReviewRequired=data['poseDifferenceSummary']['reviewRequiredIds']))
        if item['angle'] == 'mandible':
            mandible = next(row for row in data['rows'] if not row['reference'])
        elif item['angle'].startswith('floor-'):
            floors[item['angle'][6:]] = next(row for row in data['rows'] if not row['reference'])
        else:
            grids.append((item['angle'], data))
    if source.get('schema') == 'queen.oral-observations.v3':
        if (source.get('oralStrategy') != 'photographic-oral-observations-v1'
                or args.photographic_review is None or args.oral_donor is not None
                or mandible is not None or floors):
            raise ValueError('Whole photographic observations require their explicit review')
        from photographic_calibration import calibrate
        calibrate(source, grids, args.photographic_review, out, evidence)
        return
    if args.photographic_review is not None:
        raise ValueError('Photographic review cannot silently change a legacy calibration')
    if source.get('schema') == 'queen.oral-observations.v2':
        if (source.get('oralStrategy') != 'separate-oral-materials-v1' or args.oral_donor is None
                or len(grids) != 5 or mandible is not None or floors):
            raise ValueError('Five qualified pose banks and a separate donor are required')
        separate_calibration(source,grids,args.oral_donor,out,evidence)
        return
    if args.oral_donor is not None:
        raise ValueError('Separate material cannot silently change a legacy calibration')
    if len(grids) != 5 or mandible is None or set(floors) != {'left', 'right', 'down'}:
        raise ValueError('Incomplete subject observations')
    incisal = []
    crowns = []
    for angle, data in grids:
        row = next(row for row in data['rows'] if (row['width'], row['opening']) == (0, 1))
        edge = measure_incisal(row, measure_seam(row))
        if edge['medianNegativeLumaSlope'] > -5:
            raise ValueError('Upper enamel edge has insufficient contrast: ' + angle)
        incisal.append(edge['medianIncisalYInSourceMouthFrame'])
        crowns.append(upper_crown(row, edge))
    native_front = next(data for angle, data in grids if angle == 'front')
    native_reference = next(row for row in native_front['rows'] if row['reference'])
    arch = lower_arch(mandible, native_reference)
    rows = grids[0][1]['rows']
    mild = next(row for row in rows if (row['width'], row['opening']) == (0, .5))
    mild_edge = measure_incisal(mild, measure_seam(mild))
    resting_crown = upper_crown(mild, mild_edge)
    # The upward observation exposes this subject's own oral floor most clearly.
    # It supplies only material below the measured seam of the frontal anchor.
    up = next(data for angle, data in grids if angle == 'up')
    lower_observations = [dict(anchor=0, observation=copy.deepcopy(next(
        row for row in up['rows'] if (row['width'], row['opening']) == (0, 1))))]
    lower_observations.extend(dict(anchor=index, observation=floors[angle])
                              for index, angle in [(1, 'left'), (3, 'right'), (4, 'down')])
    calibration = dict(
        lowerLipBend=empty_contour(False),
        upperLipDrape=empty_contour(True),
        lowerLipThickness=dict(kind='lower-lip-thickness-v1', openings=[.5, .75, 1], widths=WIDTHS,
                               valuesIOD=[[0, 0, 0] for _ in WIDTHS]),
        upperDentalRegistration=dict(kind='shared-upper-incisal-v1', sourceY=incisal, targetY=incisal),
        mandibleObservation=mandible, mandibleIncisalY=arch['incisalY'],
        mandibleCutY=arch['cutY'], lowerVisibleHeight=arch['visibleHeight'],
        lowerOralObservations=lower_observations, upperCrownEvidence=crowns, upperRestingCrown=resting_crown,
        automaticGeometry=True,
        method='Own enamel scans and Vision lip contours; final attachments and curvature fitted against the prepared anatomical rig.',
        evidence=evidence, lowerArchEvidence=arch)
    # Portable bundle: every photo resolves inside this directory.
    for angle, data in grids:
        for row in data['rows']:
            row['rgb']['path'] = str(Path(row['rgb']['path']).relative_to(out))
        write(out / (angle + '.json'), data)
    mandible['rgb']['path'] = str(Path(mandible['rgb']['path']).relative_to(out))
    for entry in lower_observations:
        entry['observation']['rgb']['path'] = str(Path(entry['observation']['rgb']['path']).relative_to(out))
    write(out / 'calibration.json', calibration)
    write(out / 'inputs.json', dict(schema='queen.portrait-authoring-inputs.v2', subject=source['subject'],
          sourcePhotoSha256=source['source']['sha256'], nativeInferenceCached=False,
          measurements=[angle + '.json' for angle, _ in grids], calibration='calibration.json'))
    print(json.dumps(dict(subject=source['subject'], lowerArch=arch, upperIncisalY=incisal)), flush=True)


if __name__ == '__main__':
    main()
