"""The reader's twenty-point external contour, in its canthal mouth chart.

Reviewed material landmarks keep their reference-column correspondence. Only
the path between them changes: the atlas evaluates the same Hermite segment as
outerCurveSegment, rather than cutting through the lip along a chord. No pixel,
mask, dental attachment or landmark is inferred here.
"""
import numpy as np
import mouth_chart as chart


def canthal_frame(row):
    points = np.asarray(row['landmarks'], dtype=float)
    if points.shape != (478, 3) or not np.isfinite(points).all():
        raise ValueError('Measured face landmarks required')
    centres = np.array([(points[33, :2] + points[133, :2]) * 384,
                        (points[263, :2] + points[362, :2]) * 384])
    left, right = sorted(centres, key=lambda p: p[0])
    frame = np.r_[(left + right) / 2, right - left].astype(np.float32).astype(float)
    if np.linalg.norm(frame[2:]) <= 50:
        raise ValueError('Unobservable interocular registration')
    return frame


def _inner(a, b, ha, hb):
    if a*b <= 0:
        return 0.
    wa, wb = 2*hb+ha, hb+2*ha
    return (wa+wb)/(wa/a+wb/b)


def _endpoint(a, b, ha, hb):
    slope = ((2*ha+hb)*a-ha*b)/(ha+hb)
    if slope*a <= 0:
        return 0.
    return np.sign(a)*min(abs(slope), 3*abs(a)) if a*b < 0 else slope


def segment(points, k, t):
    """CPU twin of outerCurveSegment; t follows the stored material order."""
    p = np.asarray(points, dtype=float)
    t = np.asarray(t, dtype=float)
    if p.shape != (20, 2) or not np.isfinite(p).all() or not np.isfinite(t).all() or np.any((t < 0) | (t > 1)):
        raise ValueError('Finite external contour and bounded segment parameter required')
    j = (k+1) % 20
    a, b, previous, following = p[k], p[j], p[(k+19) % 20], p[(j+1) % 20]
    dx = b[0]-a[0]
    if abs(dx) <= 1e-7:
        # A vertical silhouette segment has no y(x) interior in the reader.
        # Its material columns still retain the two measured endpoints.
        return a+(b-a)*t[..., None]
    h, hp, hn = abs(dx), abs(a[0]-previous[0]), abs(following[0]-b[0])
    if hp == 0 or hn == 0:
        raise ValueError('Indeterminate neighbouring external contour slope')
    d = (b[1]-a[1])/dx
    dp = (a[1]-previous[1])/(a[0]-previous[0])
    dn = (following[1]-b[1])/(following[0]-b[0])
    m0 = _endpoint(d, dn, h, hn) if k % 10 == 0 else _inner(dp, d, hp, h)
    m1 = _endpoint(d, dp, h, hp) if k % 10 == 9 else _inner(d, dn, h, hn)
    y = (2*t**3-3*t*t+1)*a[1]+(t**3-2*t*t+t)*dx*m0+(-2*t**3+3*t*t)*b[1]+(t**3-t*t)*dx*m1
    return np.stack((a[0]+t*dx, y), axis=-1)


def final_points(row, support=None):
    """Freeze exactly the twenty measurements consumed by the encoder.

    Photometry remains a measurement pass. Its local bracket policy is the
    twin of observedOuterSupportOffset; neither this step nor extraction runs
    a second colour search or changes either commissure.
    """
    lips = np.asarray(row['vision']['regions']['outerLips'], float)
    left, right = sorted([lips[13], lips[7]], key=lambda p: p[0])
    frame = np.r_[(left+right)/2, right-left].astype(np.float32).astype(float)
    local = chart.to_local(row['mouth']['outer20']['points'], frame)
    if support and not row['reference'] and not row.get('observedExternalLipBoundary', {}).get('fullContourReviewed', False):
        for i in range(1, 20):
            if i == 10:
                continue
            s = support['upper' if i < 10 else 'lower']
            xs, dy = np.asarray(s['sourceX'], float), np.asarray(s['deltaY'], float)
            if (s.get('kind') != 'photometric-outer-vermilion-support-v1'
                    or s.get('sourceColourChanged') is not False
                    or s.get('maximumSearchPx') != 10 or s.get('maximumThicknessFraction') != .9
                    or xs.shape != (256,) or dy.shape != (256,)
                    or not np.isfinite(xs).all() or not np.isfinite(dy).all()
                    or np.max(np.abs(np.asarray(s['sourceFrame'])-frame)) >= 1e-4
                    or np.max(np.abs(dy))*np.linalg.norm(frame[2:]) > 10+1e-7
                    or (i < 10 and np.any(dy < -1e-10))):
                raise ValueError('Bound external photometric measurement required')
            if i > 10 and np.any(dy > 1e-10):
                raise ValueError('Lower external photometric displacement has wrong sign')
            brackets = np.flatnonzero((xs[:-1] <= local[i, 0]) & (local[i, 0] < xs[1:]))
            if len(brackets) > 1:
                raise ValueError('Folded outer lip support')
            if not len(brackets):
                continue
            k = int(brackets[0])
            if k in s['geometryFallbackColumnIndices'] or k+1 in s['geometryFallbackColumnIndices']:
                continue
            t = (local[i, 0]-xs[k])/(xs[k+1]-xs[k])
            local[i, 1] += dy[k]*(1-t)+dy[k+1]*t
    return chart.to_pixels(local, frame)


def registered_points(row, reference, source):
    eyes = canthal_frame(row)
    shared = chart.to_local(chart.to_pixels(chart.to_local(source, eyes), np.asarray(reference['canthalFrame'], float)), np.asarray(reference['frame'], float))
    return shared.astype(np.float32).astype(float)


def maps(row, reference, source_frame, columns, points=None):
    """Return upper/lower outer endpoints in the unchanged source mouth frame.

    reference is the frontal material chart plus its measured canthalFrame.
    Registered contour rounding matches attachObservedMobileLabialMaterial.
    """
    eyes = canthal_frame(row)
    reference_eyes = np.asarray(reference['canthalFrame'], float)
    reference_frame = np.asarray(reference['frame'], float)
    source = np.asarray(row['mouth']['outer20']['points'] if points is None else points, float)
    registered = registered_points(row, reference, source)
    ref = np.asarray(reference['outer20'], float)
    material = np.stack((registered[:, 0], ref[:, 0]), axis=-1)
    result = []
    for indices in (list(range(11)), [0, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10]):
        rx = ref[indices, 0]
        if not np.all(np.diff(rx) > 1e-6):
            raise ValueError('Reviewed C1 material requires distinct ordered reference columns')
        x = np.clip(np.asarray(columns, float), rx[0], rx[-1])
        slots = np.clip(np.searchsorted(rx, x, side='right')-1, 0, 9)
        shared = np.empty((len(x), 2), float)
        for slot in range(10):
            selected = slots == slot
            a, b = indices[slot], indices[slot+1]
            k = a if b == (a+1) % 20 else b
            # The reader's texture address is externalSegment(channel=2),
            # itself a Hermite curve. Invert that address, not its chord.
            lo, hi = np.zeros(np.count_nonzero(selected)), np.ones(np.count_nonzero(selected))
            increasing = material[(k+1) % 20, 1] > material[k, 1]
            for _ in range(48):
                t = (lo+hi)/2
                address = segment(material, k, t)[:, 1]
                before = address < x[selected] if increasing else address > x[selected]
                lo, hi = np.where(before, t, lo), np.where(before, hi, t)
            shared[selected] = segment(registered, k, (lo+hi)/2)
        pixels = chart.to_pixels(chart.to_local(chart.to_pixels(shared, reference_frame), reference_eyes), eyes)
        result.append(chart.to_local(pixels, np.asarray(source_frame, float)))
    return result
