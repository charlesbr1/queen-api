"""Bounded topology repair for subpixel noise on a photographed closed lip seam.

Keep measured X coordinates and corners. Project Y coordinates to the nearest
noncrossing piecewise-linear contour; never invent a visible mouth aperture.
Raw measurements remain in the authoring bundle, separate from this chart.
"""
import math
import statistics


def closed_seam_chart(points, frame):
    original = [[float(x), float(y)] for x, y in points]
    count = len(original)
    if count < 6 or count % 2 or not all(math.isfinite(v) for p in original for v in p):
        raise ValueError('Invalid lip contour')
    middle = count // 2
    branches = [list(range(middle + 1)), [0, *range(count - 1, middle, -1), middle]]
    for branch in branches:
        if any(original[b][0] - original[a][0] <= 1e-7 for a, b in zip(branch, branch[1:])):
            raise ValueError('Folded lip contour is not closed-seam noise')
    scale = math.hypot(*frame[2:])
    if not math.isfinite(scale) or scale <= 0:
        raise ValueError('Invalid lip frame')
    free = [i for i in range(count) if i not in (0, middle)]
    constraints, gaps = [], []
    for x in sorted({p[0] for p in original}):
        weights = [0.] * count
        for branch, sign in zip(branches, [-1, 1]):
            for a, b in zip(branch, branch[1:]):
                if x <= original[b][0]:
                    t = (x - original[a][0]) / (original[b][0] - original[a][0])
                    weights[a] += sign * (1 - t)
                    weights[b] += sign * t
                    break
        gap = sum(w * p[1] for w, p in zip(weights, original))
        a = [weights[i] for i in free]
        norm = sum(v*v for v in a)
        if norm > 1e-20:
            gaps.append(gap * scale)
            bound = -sum(weights[i] * original[i][1] for i in (0, middle))
            constraints.append((a, bound))
    before = min(gaps, default=0.)
    audit = dict(minimumGapPx=before, maximumDisplacementPx=0., corrected=False)
    if before >= -1e-8:
        return original, audit
    if before < -.75 or statistics.median(gaps) > 1.:
        raise ValueError('Crossed lip contour exceeds closed-seam measurement uncertainty')
    # Subtract the straight seam through the fixed corners. The constraints
    # become the cone A*z >= 0. Its Euclidean projection is z0 + A.T*lambda,
    # where lambda solves nonnegative least squares A.T*lambda ~= -z0.
    # Active-set NNLS avoids the arbitrarily slow alternating projections of
    # almost coincident upper/lower knots, without changing the optimum.
    import numpy as np
    from scipy.optimize import nnls
    a = np.asarray([row[0] for row in constraints])
    bound = np.asarray([row[1] for row in constraints])
    y0 = np.asarray([original[i][1] for i in free])
    baseline = np.interp([original[i][0] for i in free],
                         [original[0][0], original[middle][0]],
                         [original[0][1], original[middle][1]])
    multipliers, _ = nnls(a.T, baseline-y0, maxiter=10*len(free))
    y = y0 + a.T @ multipliers
    slack = a @ y - bound
    # Primal feasibility, dual feasibility and complementarity certify the
    # nearest noncrossing contour, independently of a solver's success flag.
    if (not np.isfinite(y).all() or slack.min() < -1e-12 or
        multipliers.min() < 0 or np.max(np.abs(multipliers*slack)) > 1e-12):
        raise ValueError('Closed lip contour projection failed its optimality certificate')
    maximum = float(np.max(np.abs(y-y0))) * scale
    if maximum > .5:
        raise ValueError('Lip contour repair would exceed half a source pixel')
    result = [p[:] for p in original]
    for i, value in zip(free, y):
        result[i][1] = float(value)
    audit.update(corrected=True, maximumDisplacementPx=maximum)
    return result, audit
