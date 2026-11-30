"""Reconcile independently corroborated closed lips on immutable native RGB.

The neutral-view policy already identifies this Vision/MediaPipe disagreement.
Keep all other controls and raw evidence. Geometry must not fit a photographic
opening that does not exist. This does not certify visual quality or head pose.
"""
import copy
import hashlib
import json
from pathlib import Path

import numpy as np
from scipy.ndimage import map_coordinates
from closed_lips import pixels, checked

MODEL_SHA256 = '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff'
INNER = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308,
         324, 318, 402, 317, 14, 87, 178, 88, 95]


def area_ratio(points, first, last):
    points = np.asarray(points, float)
    if not np.isfinite(points).all():
        raise ValueError('Finite lip contour required')
    width2 = float(np.sum((points[first] - points[last])**2))
    if width2 < 1e-10:
        raise ValueError('Lip contour unavailable')
    area = .5 * abs(np.sum(points[:, 0] * np.roll(points[:, 1], -1)
                          - points[:, 1] * np.roll(points[:, 0], -1)))
    return float(area / width2)


def contact_centres(image, frame, u, v, q, upper, lower, raw, limit):
    """Locate the dark contact within the two detectors' bounded envelope.

    Three adjacent native columns suppress isolated wet highlights. The 2/255
    prominence floor rejects valleys indistinguishable from byte quantization;
    it is not an anatomical confidence score. An unobservable seam is refused.
    """
    luma = np.asarray(image, float) @ np.array([.2126, .7152, .0722])
    centre = (upper + lower) / 2
    order_upper, order_lower = np.argsort(raw[:3, 0]), np.argsort(raw[3:, 0])
    raw_upper = np.interp(q, raw[:3, 0][order_upper], raw[:3, 1][order_upper])
    raw_lower = np.interp(q, raw[3:, 0][order_lower], raw[3:, 1][order_lower])
    measured, evidence = [], []
    for i, x in enumerate(q):
        lo = min(upper[i], raw_upper[i], raw_lower[i]) - limit
        hi = max(lower[i], raw_upper[i], raw_lower[i]) + limit
        scan = np.linspace(lo, hi, int(np.ceil((hi - lo) * 4)) + 1)
        probes = (frame[:2] + (x + np.array([-.5, 0, .5]))[None, :, None] * u
                  + scan[:, None, None] * v)
        if ((probes < 0) | (probes > np.array(image.size) - 1)).any():
            raise ValueError('Closed seam search leaves the native photograph')
        profile = map_coordinates(luma, [probes[:, :, 1], probes[:, :, 0]],
                                  order=1, mode='nearest').mean(1)
        index = int(np.argmin(profile))
        prominence = float(min(profile[0], profile[-1]) - profile[index])
        if index in [0, len(profile) - 1] or prominence <= 2:
            raise ValueError('Independent dark contact seam not observable')
        # Subpixel quadratic interpolation around the native-profile minimum.
        curvature = profile[index - 1] - 2 * profile[index] + profile[index + 1]
        delta = (0 if curvature <= 0 else
                 np.clip(.5 * (profile[index - 1] - profile[index + 1]) / curvature,
                         -.5, .5) * (scan[1] - scan[0]))
        value = float(scan[index] + delta)
        measured.append(value)
        evidence.append(dict(longitudinalPx=float(x), oldCentrePx=float(centre[i]),
                             measuredCentrePx=value, normalShiftPx=float(value - centre[i]),
                             search=[float(lo), float(hi)], prominenceLuma=prominence))
    return np.array(measured), evidence


def ordered_contact_projection(vision, inner, limit):
    """Project corroborated contact estimates jointly, never independent pairs.

    Native upper/lower knots have different abscissae. Independently shifting
    their centres can cross the piecewise-linear branches between those knots.
    Keep both corners and all longitudinal positions in the actual rig frame;
    minimize squared normal displacement subject to ordering at every knot.
    This bounded topology prior is not a measured aperture/contact certificate.
    Admissible controls stay byte-identical; a failed Q14 certificate is refused.
    """
    inner = np.asarray(inner, float)
    corners = np.asarray(vision['regions']['outerLips'], float)[[13, 7]]
    if inner.shape != (6, 2) or not np.isfinite(inner).all() or not np.isfinite(corners).all() or not np.isfinite(limit) or limit <= 0:
        raise ValueError('Finite bounded closed contour required')
    points = np.vstack([corners[0], inner[:3], corners[1], inner[3:]])
    variables = [1, 2, 3, 5, 6, 7]

    def system(p):
        direction = p[4] - p[0]
        length = float(np.linalg.norm(direction))
        if length < 8:
            raise ValueError('Closed contour frame is not observable')
        u = direction / length
        normal = np.array([-u[1], u[0]])
        xy = np.column_stack(((p - (p[0] + p[4]) / 2) @ u,
                              (p - (p[0] + p[4]) / 2) @ normal))
        upper, lower = [0, 1, 2, 3, 4], [0, 7, 6, 5, 4]
        for branch in [upper, lower]:
            if not (np.diff(xy[branch, 0]) > length * 1e-7).all():
                raise ValueError('Closed contour branches are not ordered')

        def weights(branch, x):
            i = next((i for i in range(1, len(branch)) if x <= xy[branch[i], 0]), len(branch) - 1)
            a, b = branch[i - 1], branch[i]
            t = (x - xy[a, 0]) / (xy[b, 0] - xy[a, 0])
            row = np.zeros(8)
            row[a], row[b] = 1 - t, t
            return row

        matrix, offset = [], []
        for x in np.unique(xy[:, 0])[1:-1]:
            row = weights(lower, x) - weights(upper, x)
            matrix.append(row[variables])
            offset.append(row[[0, 4]] @ xy[[0, 4], 1])
        return xy, normal, np.asarray(matrix), np.asarray(offset), length

    def quantized_gap(p):
        # Reproduce the existing local-feature topology step, not a new aperture:
        # mean gap < .75px is already regularized before Q14 in fit_expression_meshes.
        # Preserve old controls whose existing serialization is already admissible.
        p = p.copy()
        if np.mean(p[[7, 6, 5], 1] - p[[1, 2, 3], 1]) < .75:
            six = p[variables]
            mid = (six[:3] + six[[5, 4, 3]]) / 2
            direction = mid[2] - mid[0]
            normal = np.array([-direction[1], direction[0]]) / np.linalg.norm(direction)
            if normal[1] < 0:
                normal = -normal
            p[[1, 2, 3]] = mid - normal * .75 / 2
            p[[5, 6, 7]] = mid[::-1] + normal * .75 / 2
        q = np.rint((p + .5) / 768 * 16384)
        if (q < 0).any() or (q > 16384).any():
            raise ValueError('Closed contour exceeds Q14 canvas')
        xy, _, matrix, offset, length = system(q / 16384 * 768 - .5)
        return float((matrix @ xy[variables, 1] + offset).min()), length

    xy, normal, matrix, offset, length = system(points)
    heights = xy[variables, 1]
    before = float((matrix @ heights + offset).min())
    audit = dict(kind='bounded-joint-contact-order-v1', changed=False,
                 minimumGapBeforePx=before, maximumAllowedNormalDisplacementPx=float(limit),
                 cornersFixed=True, longitudinalFrame='native-Vision-mouth-corners',
                 inferredPhysicalContact=False)
    qgap, qlength = quantized_gap(points)
    if qgap >= -qlength * 1e-8:
        return inner.copy(), dict(audit, minimumGapAfterPx=before, minimumQuantizedGapPx=qgap, maximumNormalDisplacementPx=0.)
    if -before > limit:
        raise ValueError('Closed contour crossing exceeds corroborated envelope')
    from scipy.optimize import LinearConstraint, minimize
    fit = minimize(lambda z: .5 * np.sum((z - heights)**2), heights,
                   jac=lambda z: z - heights, method='SLSQP',
                   constraints=[LinearConstraint(matrix, -offset, np.inf)],
                   bounds=[(z-limit, z+limit) for z in heights],
                   options={'ftol': 1e-12, 'maxiter': 100})
    if not fit.success or not np.isfinite(fit.x).all():
        raise ValueError('Closed contour joint ordering did not converge')
    delta = fit.x - heights
    after = float((matrix @ fit.x + offset).min())
    if after < -length * 1e-8 or abs(delta).max() > limit:
        raise ValueError('Closed contour joint ordering exceeds its bounds')
    projected = points.copy()
    projected[variables] += delta[:, None] * normal
    qgap, qlength = quantized_gap(projected)
    if qgap < -qlength * 1e-8:
        raise ValueError('Closed contour ordering fails after Q14 quantization')
    return projected[variables], dict(audit, changed=True, minimumGapAfterPx=after,
                                     minimumQuantizedGapPx=qgap,
                                     maximumNormalDisplacementPx=float(abs(delta).max()),
                                     normalDisplacementsPx=delta.tolist())


def reconcile(vision, mp, image):
    if (vision.get('imageSize') != [768, 768] or np.asarray(mp).shape != (478, 3)
        or not np.isfinite(mp).all() or image.size != (768, 768) or image.mode != 'RGB'):
        raise ValueError('Finite native RGB and landmark measurements required')
    original = np.asarray(vision['regions']['innerLips'], float)
    if original.shape != (6, 2) or not np.isfinite(original).all():
        raise ValueError('Six finite Vision lip controls required')
    vratio = area_ratio(original, 0, 3)
    points = np.asarray(mp, float)[:, :2] * 768
    inner = points[INNER]
    mratio = area_ratio(inner, 0, 10)
    frame = np.r_[inner[[0, 10]].mean(0), inner[10] - inner[0]]
    length = float(np.linalg.norm(frame[2:]))
    width = float(np.linalg.norm(points[291] - points[61]))
    if not np.isfinite(length) or length < 8 or width < 16:
        raise ValueError('Closed-mouth frame is not observable')
    u = frame[2:] / length
    v = np.array([-u[1], u[0]])
    gap = float((points[14] - points[13]) @ v)
    limit = max(2., width * .018)
    audit = dict(method='corroborated-closed-inner-contour-v1', visionAperture=vratio,
                 mediapipeAperture=mratio, mediapipeGapPixels=gap,
                 closedGapLimit=limit, changed=False)
    # Exactly the upstream neutral-view corroboration branch, with the existing
    # oral pipeline's additional closed-gap and independent enamel checks.
    if not (.08 < vratio <= .16 and mratio <= .015 and abs(gap) <= limit):
        return copy.deepcopy(vision), dict(audit, reason='no-corroborated-closed-disagreement')
    proof = pixels(image, original, frame, width)
    audit['closedPixelEvidence'] = proof
    if proof['exposedEnamel']:
        return copy.deepcopy(vision), dict(audit, reason='real-enamel-opening-retained')

    local = np.column_stack(((inner - frame[:2]) @ u, (inner - frame[:2]) @ v))
    raw = np.column_stack(((original - frame[:2]) @ u, (original - frame[:2]) @ v))
    q = raw[:, 0]
    upper = local[:11]
    lower = local[np.r_[0, np.arange(19, 9, -1)]]
    for curve in [upper, lower]:
        if not (np.diff(curve[:, 0]) > 0).all():
            raise ValueError('Lip curve is not single-valued at this pose')
    if ((q < max(upper[0, 0], lower[0, 0])).any()
        or (q > min(upper[-1, 0], lower[-1, 0])).any()):
        raise ValueError('Vision positions exceed observed mouth curve')
    # Preserve the six longitudinal control locations, not equal-spaced points.
    upper_y = np.interp(q, upper[:, 0], upper[:, 1])
    lower_y = np.interp(q, lower[:, 0], lower[:, 1])
    crossing = upper_y > lower_y
    if np.maximum(upper_y - lower_y, 0).max() > limit:
        raise ValueError('Closed seam ordering is not observable')
    # Independently measured touching edges can cross by subpixel noise. Their
    # least-squares projection onto upper <= lower is contact at the midpoint.
    midpoint = (upper_y + lower_y) / 2
    upper_y = np.where(crossing, midpoint, upper_y)
    lower_y = np.where(crossing, midpoint, lower_y)
    half_gap = (lower_y - upper_y) / 2
    centres, evidence = contact_centres(image, frame, u, v, q, upper_y, lower_y, raw, limit)
    upper_y, lower_y = centres - half_gap, centres + half_gap
    heights = np.r_[upper_y[:3], lower_y[3:]]
    changed = frame[:2] + q[:, None] * u + heights[:, None] * v
    changed, ordering = ordered_contact_projection(vision, changed, limit)
    out = copy.deepcopy(vision)
    out['regions']['innerLips'] = changed.tolist()
    aliases = []
    for i, point in enumerate(out['regions']['medianLine']):
        for j, raw_point in enumerate(original):
            if np.array_equal(point, raw_point):
                out['regions']['medianLine'][i] = changed[j].tolist()
                aliases.append(dict(medianIndex=i, innerIndex=j))
                break
    audit.update(changed=True, reason='closed-contour-remeasured',
                 oldInner=original.tolist(), newInner=changed.tolist(),
                 maximumDisplacementPx=float(np.linalg.norm(changed - original, axis=1).max()),
                 medianAliases=aliases, contactProjectionCount=int(crossing.sum()),
                 jointContactOrdering=ordering,
                 photometricContact=evidence)
    return out, audit


def load_measurements(path, bank_path, rows):
    """Authenticate cached model outputs against each exact native photograph."""
    manifest = json.loads(Path(path).read_text())
    entries = manifest.get('rows')
    if (manifest.get('schema') != 'queen.head.closed-measurements.v1'
        or manifest.get('sourceBankSha256') != hashlib.sha256(Path(bank_path).read_bytes()).hexdigest()
        or not isinstance(entries, list)
        or [entry.get('pointId') for entry in entries] != [row['pointId'] for row in rows]):
        raise ValueError('Complete hash-bound closed-mouth measurements required')
    result = {}
    for source, entry in zip(rows, entries):
        if entry.get('rgbSha256') != source['rgb']['sha256']:
            raise ValueError('Closed-mouth native image binding differs')
        checked(source['rgb'])
        document = json.loads(checked(entry['measurement']))
        if (document.get('schema') != 'queen.native-pose.measurements.v1'
            or document.get('modelSha256') != MODEL_SHA256
            or document.get('mediapipeVersion') != '0.10.21'
            or document.get('sourceRgbEdited') is not False):
            raise ValueError('Pinned independent landmark evidence required')
        matching = [row for row in document.get('rows', []) if row.get('id') == entry.get('rowId')]
        if (len(matching) != 1 or matching[0].get('faces') != 1
            or matching[0].get('imageSha256') != source['rgb']['sha256']
            or np.asarray(matching[0].get('landmarks')).shape != (478, 3)
            or not np.isfinite(matching[0]['landmarks']).all()):
            raise ValueError('Independent native landmark row differs')
        result[source['pointId']] = dict(evidence=entry, value=matching[0])
    return result
