"""Positive observation weights for explicit head/expression coordinates."""
from itertools import combinations
import numpy as np

ORDER = ('yaw', 'pitch', 'jawOpen', 'blink')


def validate_bank(data):
    if data.get('schema') != 'queen.face.observed-bank.v1' or data.get('controlOrder') != list(ORDER) or data.get('controlUnits') != 'observation-relative' or data.get('targetPackUsed') is not False:
        raise ValueError('Explicit source-only head/expression bank required')
    nodes = data['nodes']; n = len(nodes)
    if not 5 <= n <= 32 or [r['pointId'] for r in nodes] != list(range(n)):
        raise ValueError('Ordered native observations required')
    poses = np.asarray([r['controls'] for r in nodes], float)
    if poses.shape != (n, 4) or not np.isfinite(poses).all() or (abs(poses[:, :2]) > 1).any() or ((poses[:, 2:] < 0) | (poses[:, 2:] > 1)).any() or len(set(map(tuple, poses))) != n or poses[0].any():
        raise ValueError('Distinct bounded observation controls required')
    cells = np.asarray(data['controlTopology'])
    if cells.ndim != 2 or cells.shape[1] != 5 or not 1 <= len(cells) <= 256 or not np.issubdtype(cells.dtype, np.integer) or (cells < 0).any() or (cells >= n).any():
        raise ValueError('Explicit bounded four-dimensional simplexes required')
    if len(set(map(lambda c: tuple(sorted(c)), cells))) != len(cells) or set(cells.ravel()) != set(range(n)):
        raise ValueError('Duplicate or unrouted observation simplex')
    for cell in cells:
        if len(set(cell)) != 5 or abs(np.linalg.det((poses[cell[1:]] - poses[cell[0]]).T)) < 1e-8:
            raise ValueError('Degenerate observation simplex')
    return nodes, poses, cells


def weights_at(poses, cells, controls):
    value = np.asarray(controls, float)
    if value.shape != (4,) or not np.isfinite(value).all():
        raise ValueError('Finite four-channel control vector required')
    for ids in cells:
        s = np.linalg.solve((poses[ids[1:]] - poses[ids[0]]).T, value - poses[ids[0]])
        w = np.r_[1-s.sum(), s]
        if w.min() >= -1e-10:
            w = np.maximum(w, 0); w /= w.sum()
            result = np.zeros(len(poses)); result[ids] = w
            return result
    raise ValueError('Expression/head combination outside observed hull')


def certify_weight_simplexes(fields, triangles, cells, size):
    """Quadratic area minima on all faces, edges and interiors of each cell.

    A minimum in a face interior has a positive semidefinite reduced Hessian.
    Singular flat minima reach that face's boundary, checked separately. Q14
    values are converted to float64; this does not certify shader rounding.
    """
    xy = fields.astype(float)*size-.5; reports = []
    for ids in cells:
        n = len(ids); p = xy[ids][:, triangles]
        u, v = p[:, :, 1]-p[:, :, 0], p[:, :, 2]-p[:, :, 0]
        def det(a, b): return a[..., 0]*b[..., 1]-a[..., 1]*b[..., 0]
        q = np.empty((len(triangles), n, n))
        for i in range(n):
            for j in range(n): q[:, i, j] = .5*(det(u[i], v[j])+det(u[j], v[i]))
        diagonal = np.diagonal(q, axis1=1, axis2=2)
        minimum = diagonal.min(axis=1); witness = np.eye(n)[diagonal.argmin(axis=1)]
        for k in range(2, n+1):
            for face in combinations(range(n), k):
                f = np.asarray(face); a = f[0]; rest = f[1:]
                h = q[:, rest[:, None], rest]-q[:, rest, a, None]-q[:, a, rest][:, None, :]+q[:, a, a][:, None, None]
                g = q[:, rest, a]-q[:, a, a][:, None]
                eligible = np.linalg.eigvalsh(h)[:, 0] > 1e-12
                positions = np.flatnonzero(eligible)
                if not len(positions): continue
                s = np.linalg.solve(h[positions], -g[positions, :, None])[:, :, 0]
                w = np.c_[1-s.sum(axis=1), s]
                inside = (w > 0).all(axis=1)
                positions, w = positions[inside], w[inside]
                local = q[positions][:, f[:, None], f]
                values = np.einsum('ki,kij,kj->k', w, local, w)
                improved = values < minimum[positions]
                positions, w, values = positions[improved], w[improved], values[improved]
                minimum[positions] = values; witness[positions] = 0
                witness[positions[:, None], f[None, :]] = w
        worst = int(minimum.argmin())
        reports.append({'controlSimplex': ids.tolist(), 'triangleDomains': len(triangles),
            'minimumArea': float(minimum[worst]), 'flips': int((minimum <= 0).sum()),
            'worstGeometryTriangle': worst, 'minimumControlWeights': witness[worst].tolist()})
    return reports
