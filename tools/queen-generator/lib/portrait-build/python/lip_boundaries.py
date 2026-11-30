"""Measure the lip/cavity transition in native RGB; never recolor pixels.

Vision supplies a search neighbourhood. A colour drop along each measured lip
normal locates the first sustained loss of vermilion. The search examines up to ten pixels inside the measured lip and 2.5 beyond
its inner edge. The retained displacement only removes foreign oral pixels,
by at most ten pixels or 90% of the measured thickness; it never extends the
lip into the cavity. This is a local photometric estimate, not a general
anatomical segmentation model.

An explicit reviewed native boundary replaces that search when supplied. The
same dense trace then defines material endpoints and measured live geometry;
closed seams and observations without this contract retain their prior path.
"""

import hashlib
from pathlib import Path
import numpy as np
import cv2
from PIL import Image
import mouth_chart as atlas
from lip_outer_transition import refine_outer
from reviewed_lip_boundaries import load_reviewed_boundary, checked
from reader_external_curve import maps as reader_external_maps
from reader_external_curve import final_points as final_external_points, registered_points as registered_external_points


def continuous_native_coverage(thickness, valid):
    """Coverage of the reviewed tissue, never a bridge across its terminal.

    A colour detector is not an alpha authority after the final native contour
    has been reviewed. Disconnected support beyond a zero-thickness terminal
    is a flank, not another piece of the lip's material interval.
    """
    thickness, valid = np.asarray(thickness), np.asarray(valid, dtype=bool)
    if thickness.shape != (256,) or valid.shape != (256,) or not np.isfinite(thickness).all():
        raise ValueError('Finite measured native lip coverage required')
    t = np.clip((thickness-.5)/1.5, 0, 1)
    alpha = np.rint(255*valid*t*t*(3-2*t)).astype(np.uint8)
    if not alpha[128]:
        raise ValueError('Reviewed native lip has no supported central tissue')
    left = right = 128
    while left > 0 and alpha[left-1] > 0:
        left -= 1
    while right < 255 and alpha[right+1] > 0:
        right += 1
    alpha[:left] = 0
    alpha[right+1:] = 0
    return alpha, [left, right]

def mappings(row, reference, chart_reference):
    frame = atlas.source_frame(row, np.asarray(reference['frame']))
    outer = atlas.to_local(row['mouth']['outer20']['points'], frame)
    corners = atlas.to_pixels(np.array([[-.5, 0], [.5, 0]]), frame)
    inner = atlas.to_local(np.vstack((corners[0], row['vision']['regions']['innerLips'][:3],
                                      corners[1], row['vision']['regions']['innerLips'][3:])), frame)
    if row['reference']:
        inner = np.asarray(reference['inner8'])
    upper8 = np.asarray(chart_reference['inner8'])[:5]
    lower8 = np.asarray(chart_reference['inner8'])[[0, 7, 6, 5, 4]]
    outer_upper, outer_lower = atlas.branches(np.asarray(chart_reference['outer20']))
    source_upper, source_lower = atlas.branches(outer)
    x = np.linspace(-.65, .65, 256)
    maps = [atlas.curve_map(outer_upper, source_upper, x),
                     atlas.curve_map(upper8, inner[:5], x),
                     atlas.curve_map(lower8, inner[[0, 7, 6, 5, 4]], x),
                     atlas.curve_map(outer_lower, source_lower, x)]
    if row.get('observedExternalLipBoundary', {}).get('fullContourReviewed', False):
        # Fully reviewed landmarks are final measurements: no later exterior
        # photometry changes them. Match the reader in its common chart.
        maps[0], maps[3] = reader_external_maps(row, chart_reference, frame, x)
    reviewed = load_reviewed_boundary(row)
    if reviewed is not None:
        branches = [atlas.to_local(branch, frame) for branch in reviewed]
        if any(np.any(np.diff(branch[:, 0]) <= 0) for branch in branches):
            raise ValueError('Reviewed cavity folds in its mouth frame')
        # Same outer-landmark horizontal addresses as measured lip thickness.
        # Clamping Y at the shared photographed commissure creates no aperture
        # outside the observed cavity; it does not extrapolate an open edge.
        for target, outer_index, branch in [(1, 0, branches[0]), (2, 3, branches[1])]:
            source_x = maps[outer_index][:, 0]
            maps[target] = np.stack((source_x, np.interp(source_x, branch[:, 0], branch[:, 1])), axis=-1)
    return frame, x, maps


def refine(image, frame, x, outer, inner, raw_diagnostics=False):
    length = np.linalg.norm(frame[2:])
    thickness = np.linalg.norm(inner-outer, axis=1) * length
    direction = (inner-outer) / np.maximum(thickness[:, None], .5)
    # Profiles start in mid-vermilion and cross the independently measured edge.
    distances = np.arange(-10, 3.001, .125)
    coords = inner[None, :, :] + distances[:, None, None] * direction[None, :, :]
    rgb = atlas.remap(image, atlas.to_pixels(coords, frame)).astype(float)
    redness = np.maximum(0, rgb[:, :, 0] - (rgb[:, :, 1] + rgb[:, :, 2]) / 2)
    luma = rgb @ np.array([.2126, .7152, .0722])
    score = redness * np.sqrt(np.maximum(luma, 1))
    mids = outer[None, :, :] + np.array([.08, .16, .24, .32, .40, .48, .56, .64])[:, None, None] * (inner-outer)[None, :, :]
    mid_rgb = atlas.remap(image, atlas.to_pixels(mids, frame)).astype(float)
    mid_red = np.maximum(0, mid_rgb[:, :, 0] - mid_rgb[:, :, 1:].mean(axis=2))
    reference_score = np.quantile(mid_red * np.sqrt(np.maximum(mid_rgb @ [.2126,.7152,.0722], 1)), .8, axis=0)
    reference_red_fraction = np.quantile(mid_red/(mid_rgb[:,:,0]+5), .8, axis=0)
    shifts = np.zeros(256)
    confidence = np.zeros(256, bool)
    for col in range(256):
        if abs(x[col]) >= .49 or thickness[col] < 2 or reference_score[col] < 90:
            continue
        threshold = reference_score[col] * .52
        # Require half a source pixel of consistent evidence to avoid selecting
        # a single wrinkle or compressed-image fluctuation inside the lip.
        allowed = np.flatnonzero((distances >= max(-10, -.90*thickness[col])) & (distances <= 2.5))
        entered_tissue=False
        for index in allowed:
            if index+4 >= len(distances):
                break
            sample=slice(index,index+5)
            foreign=(score[sample,col]<threshold) | (redness[sample,col]/(rgb[sample,col,0]+5)<.4*reference_red_fraction[col])
            if score[index,col]>=threshold:
                entered_tissue=True
            if entered_tissue and np.all(foreign):
                shifts[col] = distances[index] - .25
                confidence[col] = True
                break
    raw_shifts = shifts.copy() if raw_diagnostics else None
    # Pool only neighbouring estimates; cap the source displacement explicitly.
    numerator = np.convolve(shifts*confidence, np.ones(7), mode='same')
    denominator = np.convolve(confidence.astype(float), np.ones(7), mode='same')
    shifts = np.divide(numerator, denominator, out=np.zeros(256), where=denominator>0)
    # Only remove foreign oral pixels from an existing lip band. Extending a
    # measured lip into the cavity can import a tooth even if its warm RGB has
    # enough chroma to pass a photometric test.
    shifts = np.maximum(-np.minimum(10,.9*thickness),np.minimum(shifts,0))
    taper = np.clip((.5-np.abs(x))/.09, 0, 1)
    shifts *= taper*taper*(3-2*taper)
    result = inner + shifts[:, None]*direction
    # The innermost atlas row stays a quarter source pixel on the tissue side;
    # the oral mask uses the independently recovered transition itself.
    transition = result + .25*direction
    return result, transition, {'confidentColumns': int(confidence.sum()),
        'minimumSourceShiftPx': float(shifts.min()), 'maximumSourceShiftPx': float(shifts.max()),
        'shiftsPx': shifts.tolist(),
        **({'rawShiftsPx': raw_shifts.tolist(), 'confident': confidence.tolist()} if raw_diagnostics else {})}


def audit_native_mobile_boundary(row, frame768, x, maps):
    """Read-only photometric disagreement, never an anatomical segmentation.

    Reuse the material estimator on ORIGINAL native pixels. Review decisions
    use unsmoothed columns, so neighbouring agreement cannot hide an outlier.
    Wet or shaded vermilion can disagree. The result is retained as diagnostic
    evidence, not an anatomical admission gate. Neither this routine nor its caller applies the shifts.
    """
    value = row.get('observedMobileLabialBoundary')
    if value is None:
        return None
    trace = checked(value['trace'], True)
    checked(trace['native'])
    size = np.asarray(trace['size'], float)
    if size[0] != size[1]:
        raise ValueError('Native material audit requires the square source normalization')
    frame = np.asarray(frame768, float).copy()
    frame[:2] = (frame[:2] + .5) * size[0] / 768 - .5
    frame[2:] *= size[0] / 768
    x = np.asarray(x, float)
    upper_outer, upper_inner, lower_inner, lower_outer = [np.asarray(v, float) for v in maps]
    if x.shape != (256,) or any(v.shape != (256, 2) or not np.isfinite(v).all() for v in maps):
        raise ValueError('Exact prepared material columns required by native photometric audit')
    curves = [atlas.to_local(trace[k], frame) for k in ('upper', 'lower')]
    if any(np.any(np.diff(c[:, 0]) <= 0) for c in curves):
        raise ValueError('Native photometric audit requires unfolded source branches')
    geometry = np.concatenate([frame, x, *[v.reshape(-1) for v in maps]])
    helper = Path(__file__).resolve()
    sampling_helper = helper.with_name('reader_external_curve.py')
    result = dict(kind='native-mobile-lip-photometric-crosscheck-v1',
        sourceRgbSha256=row['rgb']['sha256'], native=trace['native'], trace=value['trace'],
        helper=dict(path=str(helper), sha256=hashlib.sha256(helper.read_bytes()).hexdigest(), bytes=helper.stat().st_size),
        samplingHelper=dict(path=str(sampling_helper), sha256=hashlib.sha256(sampling_helper.read_bytes()).hexdigest(), bytes=sampling_helper.stat().st_size),
        parameters=dict(estimator='lip_boundaries.refine-native-rgb-v1', columns=256,
            xRange=[-.65, .65], searchNativePx=[-10, 3], searchStepNativePx=.125,
            maximumOutsideSearchNativePx=2.5, estimatorTissueInsetNativePx=.25,
            materialTissueInsetNativePx=.25*size[0]/768,
            decision='raw-unsmoothed-column-shift', uncertaintyNativePx=trace['uncertaintyNativePx'],
            commissureUncertaintyNativePx=trace['commissureUncertaintyNativePx']),
        sourceFrameNative=frame.tolist(), samplingGeometrySha256=hashlib.sha256(geometry.astype('<f8').tobytes()).hexdigest(),
        contact=trace['contact'], branches=[], disagreementCount=0,
        diagnosticOnly=True, anatomicalClassification=False, sourcePixelsChanged=False, traceChanged=False, alphaChanged=False)
    if trace['contact']:
        result['status'] = 'closed-contact-no-oral-interior'
        return result
    with Image.open(trace['native']['path']) as source:
        image = np.asarray(source.convert('RGB'))
    inside = [upper_inner, lower_inner]
    for key, branch, outside, inner in zip(('upper', 'lower'), curves, (upper_outer, lower_outer), inside):
        # Upper and lower atlas columns can address DIFFERENT native X values.
        # Classify contact on the two native traces at this branch's actual X,
        # never by subtracting two unrelated texture samples.
        source_x = inner[:, 0]
        gap = np.interp(source_x, curves[1][:, 0], curves[1][:, 1]) - np.interp(source_x, curves[0][:, 0], curves[0][:, 1])
        in_domain = (source_x >= curves[0][0, 0]) & (source_x <= curves[0][-1, 0])
        _, _, diagnostic = refine(image, frame, x, outside, inner, raw_diagnostics=True)
        pixels = atlas.to_pixels(inner, frame)
        thickness = np.linalg.norm(inner-outside, axis=1)*np.linalg.norm(frame[2:])
        direction = (inner-outside)/np.maximum(thickness[:, None], .5)
        # Inherit the annotation uncertainty of the actual source segment;
        # no wider allowance is invented for a dark pixel or steep edge.
        uncertainty = np.full(len(branch), trace['uncertaintyNativePx'], float)
        uncertainty[[0, -1]] = trace['commissureUncertaintyNativePx']
        budgets = np.interp(inner[:, 0], branch[:, 0], uncertainty)
        points = []
        for col, shift in enumerate(diagnostic['rawShiftsPx']):
            if not in_domain[col] or gap[col] <= 1e-12 or not diagnostic['confident'][col]:
                continue
            if -shift > budgets[col]:
                points.append(dict(column=col, native=pixels[col].tolist(), rawShiftNativePx=shift,
                    estimatorNative=atlas.to_pixels(inner[col]+shift*direction[col], frame).tolist(),
                    uncertaintyNativePx=float(budgets[col]),
                    nativeRgb=atlas.remap(image, pixels[col:col+1].reshape(1, 1, 2))[0, 0].tolist()))
        result['branches'].append(dict(branch=key, sampledColumns=int(np.count_nonzero(in_domain & (gap > 1e-12))),
            contactColumns=int(np.count_nonzero(in_domain & (gap <= 1e-12))), disagreements=points))
        result['disagreementCount'] += len(points)
    result['status'] = 'recorded-photometric-disagreement' if result['disagreementCount'] else 'no-photometric-disagreement'
    return result


def lip_material(image, row, reference, chart_reference, refine_outer_support=False, material_coordinates=None):
    frame, x, (upper_outer, upper_inner, lower_inner, lower_outer) = mappings(row, reference, chart_reference)
    if row['reference'] and row.get('observedMobileLabialBoundary') is None:
        upper, lower = upper_inner, lower_inner
        upper_transition, lower_transition = upper_inner, lower_inner
        diagnostics = {'referenceUnmodified': True}
    elif row.get('observedCavityBoundary') is not None or row.get('observedMobileLabialBoundary') is not None:
        # The reviewed transition replaces the asymmetric photometric search.
        # Sample the material a quarter normalized source pixel on the lip
        # side; retain the exact transition itself for geometric diagnostics.
        length = np.linalg.norm(frame[2:])
        def tissue_sample(outside, transition):
            direction = transition-outside
            size = np.linalg.norm(direction, axis=1)
            return transition-direction/np.maximum(size[:, None], 1e-12)*np.minimum(.25/length, size)[:, None]
        upper_transition, lower_transition = upper_inner, lower_inner
        upper, lower = tissue_sample(upper_outer, upper_inner), tissue_sample(lower_outer, lower_inner)
        diagnostics = {('reviewedNativeMobileBoundary' if row.get('observedMobileLabialBoundary') is not None else 'reviewedNativeBoundary'):
                       row.get('observedMobileLabialBoundary', row.get('observedCavityBoundary')),
                       'innerRefineApplied': False, 'tissueSideOffsetSourcePx': .25}
    else:
        upper, upper_transition, a = refine(image, frame, x, upper_outer, upper_inner)
        lower, lower_transition, b = refine(image, frame, x, lower_outer, lower_inner)
        diagnostics = {'upper': a, 'lower': b}
    outer_coverage = [np.ones(256), np.ones(256)]
    if refine_outer_support and not row['reference'] and not row.get('observedExternalLipBoundary', {}).get('fullContourReviewed', False):
        upper_outer, outer_coverage[0], outer_upper_audit = refine_outer(image, frame, x, upper_outer, upper, inward_sign=1)
        lower_outer, outer_coverage[1], outer_lower_audit = refine_outer(image, frame, x, lower_outer, lower, inward_sign=-1)
        diagnostics['outerSupport'] = dict(upper=outer_upper_audit,lower=outer_lower_audit)
    if row.get('observedMobileLabialBoundary') is not None:
        # Finish the measurement pass before sampling material. These exact
        # twenty landmarks are also encoded by the common JS assembler.
        # No second photometric pass may displace this final source contour.
        points = final_external_points(row, diagnostics.get('outerSupport'))
        upper_outer, lower_outer = reader_external_maps(row, chart_reference, frame, x, points)
        curves = [atlas.to_local(c, frame) for c in load_reviewed_boundary(row)]
        upper_transition, lower_transition = [np.stack((outside[:, 0], np.interp(outside[:, 0], curve[:, 0], curve[:, 1])), axis=1)
            for outside, curve in zip((upper_outer, lower_outer), curves)]
        upper, lower = tissue_sample(upper_outer, upper_transition), tissue_sample(lower_outer, lower_transition)
        diagnostics['finalExternalContour'] = dict(kind='reader-c1-common-canthal-contour-v1',
            sourceRgbSha256=row['rgb']['sha256'], outer20=registered_external_points(row, chart_reference, points).tolist(),
            columns=len(x), photometryRepeated=False, sourcePixelsChanged=False)
        diagnostics['nativePhotometricCrosscheck'] = audit_native_mobile_boundary(row, frame, x,
            (upper_outer, upper_transition, lower_transition, lower_outer))
    t = np.linspace(0, 1, 64)[:, None, None]
    coordinates = np.concatenate(((1-t)*upper_outer+t*upper, (1-t)*lower+t*lower_outer))
    source_pixels = atlas.to_pixels(coordinates, frame)
    if material_coordinates is not None:
        material_coordinates.append(source_pixels)
    rgb = atlas.remap(image, source_pixels)
    valid = (x>=chart_reference['outer20'][0][0]) & (x<=chart_reference['outer20'][10][0])
    rgba = np.zeros((128,256,4), np.uint8)
    rgba[:,:,:3] = rgb
    rgba[:,:,3] = valid*255
    if not row['reference']:
        # At a photographed commissure the vermilion can be thinner than one
        # source pixel. Expanding that mixed skin/cavity pixel into a 64-row
        # band creates the black, pinched wedge seen at large openings. Fade
        # only this unresolved material back to the stable facial photograph;
        # the animated aperture and measured lip geometry are unchanged.
        length = np.linalg.norm(frame[2:])
        for start, outside, inside in [(0, upper_outer, upper), (64, lower_outer, lower)]:
            thickness = np.linalg.norm(inside-outside, axis=1)*length
            coverage = np.clip((thickness-.5)/1.5, 0, 1)
            coverage = coverage*coverage*(3-2*coverage) * outer_coverage[start//64]
            rgba[start:start+64,:,3] = np.rint(255*valid*coverage).astype(np.uint8)
    if row.get('observedMobileLabialBoundary') is not None:
        # Rebuild this derived coverage before colour calibration, from the
        # same final reviewed measurements used by the source sampler above.
        # RGB is already sampled from this exact photograph and is untouched.
        intervals = []
        signed_minima = []
        length = np.linalg.norm(frame[2:])
        for start, outside, inside in [(0, upper_outer, upper), (64, lower_outer, lower)]:
            # Both transitions use the exterior's same source-frame X.
            # A crossed edge has no tissue; Euclidean length would turn that
            # negative interval into spurious positive photographic support.
            if not np.allclose(inside[:, 0], outside[:, 0], rtol=0, atol=1e-10):
                raise ValueError('Reviewed native tissue endpoints do not share their source column')
            signed = (inside[:, 1]-outside[:, 1])*length*(1 if start == 0 else -1)
            alpha, interval = continuous_native_coverage(signed, valid)
            rgba[start:start+64,:,3] = alpha
            intervals.append(interval)
            signed_minima.append(float(signed.min()))
        diagnostics['nativeTissueCoverage'] = dict(
            policy='continuous-reviewed-native-thickness-v1', intervals=intervals,
            signedThicknessMinimumSourcePx=signed_minima,
            rgbResampledOrChanged=False, zeroThicknessBridged=False,
            photometricCoverageIsDiagnosticOnly=True)
    if 'finalExternalContour' in diagnostics:
        # Record the coverage actually consumed by this extraction, after the
        # final C1 endpoints. Colour ambiguity is not anatomical occlusion:
        # the assembler must not silently ship a missing strip of observed
        # tissue. Thin photographed tissue keeps its existing coverage rule.
        diagnostics['finalExternalContour']['coverage'] = dict(
            kind='observed-labial-source-coverage-v1',
            sourcePixelsPerLocalUnit=float(np.linalg.norm(frame[2:])),
            validColumns=valid.tolist(),
            minimumObservableThicknessSourcePx=2,
            branches=[dict(branch=name,
                thicknessSourcePx=(np.linalg.norm(inside-outside, axis=1)*np.linalg.norm(frame[2:])).tolist(),
                photometricCoverage=np.asarray(outer_coverage[index]).tolist())
                for index, name, outside, inside in [
                    (0, 'upper', upper_outer, upper),
                    (1, 'lower', lower_outer, lower)]])
    return rgba, frame, x, upper_transition, lower_transition, diagnostics


def oral_mask(frame, x, upper, lower):
    valid = np.abs(x) <= .5
    points = atlas.to_pixels(np.concatenate((upper[valid], lower[valid][::-1])), frame)
    mask = np.zeros((768*4,768*4), np.uint8)
    cv2.fillPoly(mask, [np.rint(points*4).astype(np.int32)], 255)
    # Coverage, not erosion: narrow photographed lower incisors remain valid.
    return cv2.resize(mask.astype(np.float32)/255, (768,768), interpolation=cv2.INTER_AREA)
