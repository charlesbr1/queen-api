"""Bounded, minimum-change proposals for explicitly eligible head field vectors.

This does not infer a silhouette or modify a .queen. The caller supplies measured
fields and the projection model. Every proposal still needs the reader's full
Float32 pose replay and visual review, including textured incident triangles.
"""
import argparse
import hashlib
import json
import time
from pathlib import Path

import numpy as np
from scipy.optimize import minimize


KIND = 'observed-head-area-constraint-model-v1'
REQUIRED_AREA = .5
MAX_MODEL_BYTES = 64 * 1024 * 1024
MAX_VARIABLES = 256
MAX_ROWS = 100000
MAX_JACOBIAN_COEFFICIENTS = 8000000


def need(condition, message):
    if not condition:
        raise ValueError('HEAD_AREA_CONSTRAINTS: ' + message)


def finite_array(value, shape, label):
    try:
        result = np.asarray(value, dtype=float)
    except (TypeError, ValueError) as error:
        raise ValueError('HEAD_AREA_CONSTRAINTS: invalid ' + label) from error
    need(result.shape == shape and np.isfinite(result).all(), 'invalid ' + label)
    return result


def integer(value):
    return type(value) is int


def constraint_functions(model):
    """Validate the model, returning signed area constraints and exact Jacobian."""
    need(isinstance(model, dict) and model.get('kind') == KIND, 'unknown model')
    need(model.get('readerRequiredArea') == REQUIRED_AREA, 'reader area threshold must remain 0.5')
    target = model.get('solverTarget')
    need(type(target) in (int, float) and np.isfinite(target) and REQUIRED_AREA <= target <= 1,
         'invalid solver area target')
    variables, rows = model.get('variables'), model.get('rows')
    need(isinstance(variables, list) and len(variables) <= MAX_VARIABLES, 'variable budget exceeded')
    need(isinstance(rows, list) and 0 < len(rows) <= MAX_ROWS, 'invalid constraint count')
    n, count = len(variables), len(rows)
    need(count * 2 * n <= MAX_JACOBIAN_COEFFICIENTS, 'dense Jacobian budget exceeded')
    keys = set()
    for variable in variables:
        need(isinstance(variable, dict), 'invalid variable')
        layer, vertex = variable.get('layer'), variable.get('vertex')
        need(layer in ('front', 'rear') and integer(vertex) and vertex >= 0, 'invalid variable identity')
        need((layer, vertex) not in keys, 'duplicate variable')
        keys.add((layer, vertex))
        need(variable.get('admissible') is True and variable.get('protected') is False and
             variable.get('maximumAlpha') == 0, 'variable lacks explicit transparent unprotected eligibility')
        finite_array(variable.get('original'), (2,), 'original field vector')
    indices = []
    used = set()
    for row in rows:
        need(isinstance(row, dict), 'invalid constraint row')
        layer = row.get('layer')
        need(layer in ('front', 'rear', 'rear body', 'rear strands'), 'unknown projection layer')
        base_layer = 'front' if layer == 'front' else 'rear'
        ids, vertices = row.get('variableIndices'), row.get('vertices')
        need(isinstance(ids, list) and len(ids) == 3 and
             all(integer(i) and -1 <= i < n for i in ids), 'invalid variable indices')
        need(isinstance(vertices, list) and len(vertices) == 3 and
             all(integer(i) and i >= 0 for i in vertices) and len(set(vertices)) == 3,
             'invalid triangle vertices')
        for index, vertex in zip(ids, vertices):
            if index >= 0:
                variable = variables[index]
                need((variable['layer'], variable['vertex']) == (base_layer, vertex),
                     'constraint references the wrong layer or vertex')
                used.add(index)
            else:
                need((base_layer, vertex) not in keys, 'eligible vertex omitted from incident row')
        indices.append(ids)
    need(used == set(range(n)), 'unconstrained variable')
    indices = np.asarray(indices, dtype=int)
    points0 = finite_array([r.get('points') for r in rows], (count, 3, 2), 'projected triangles')
    basis = finite_array([r.get('basis') for r in rows], (count, 3, 2, 2), 'projection basis')
    area = finite_array([r.get('baselineArea') for r in rows], (count,), 'baseline areas')
    need(np.all(area != 0), 'degenerate baseline triangle')
    need(not np.any(basis[indices < 0]), 'fixed vertex has a nonzero transport basis')
    safe_indices = np.where(indices < 0, n, indices)
    row_indices = np.arange(count)

    def points(x):
        offsets = np.vstack((x.reshape(n, 2), np.zeros((1, 2))))
        return points0 + np.einsum('nvij,nvj->nvi', basis, offsets[safe_indices])

    def constraints(x):
        p = points(x)
        ab, ac = p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]
        return (ab[:, 0] * ac[:, 1] - ab[:, 1] * ac[:, 0]) / area - target

    def jacobian(x):
        p = points(x)
        a, b, c = p[:, 0], p[:, 1], p[:, 2]
        gradient = np.stack((np.column_stack((b[:, 1] - c[:, 1], c[:, 0] - b[:, 0])),
                             np.column_stack((c[:, 1] - a[:, 1], a[:, 0] - c[:, 0])),
                             np.column_stack((a[:, 1] - b[:, 1], b[:, 0] - a[:, 0]))), axis=1)
        transported = np.einsum('nvi,nvij->nvj', gradient, basis) / area[:, None, None]
        result = np.zeros((count, 2 * n))
        for corner in range(3):
            keep = indices[:, corner] >= 0
            for component in range(2):
                result[row_indices[keep], indices[keep, corner] * 2 + component] += transported[keep, corner, component]
        return result

    return constraints, jacobian


def solve(model, maximum_component_adjustment_pixels):
    started = time.monotonic()
    need(type(maximum_component_adjustment_pixels) in (int, float) and
         np.isfinite(maximum_component_adjustment_pixels) and maximum_component_adjustment_pixels > 0,
         'an explicit positive displacement bound is required')
    constraints, jacobian = constraint_functions(model)
    n = len(model['variables'])
    zero = np.zeros(2 * n)
    error = 0.
    if n:
        jac0 = jacobian(zero)
        for column in np.unique(np.linspace(0, 2 * n - 1, min(9, 2 * n), dtype=int)):
            delta = np.zeros(2 * n)
            delta[column] = 1e-5
            error = max(error, float(np.max(np.abs(
                (constraints(delta) - constraints(-delta)) / 2e-5 - jac0[:, column]))))
        need(error < 1e-7, 'projection Jacobian check failed')
    initial = constraints(zero)
    need(np.isfinite(initial).all(), 'nonfinite initial constraints')
    if np.min(initial) >= 0:
        x, success, message, iterations = zero, True, 'Initial field already feasible', 0
    elif not n:
        x, success, message, iterations = zero, False, 'Infeasible fixed constraints', 0
    else:
        result = minimize(lambda x: .5 * np.dot(x, x), zero, jac=lambda x: x,
                          method='SLSQP', bounds=[(-maximum_component_adjustment_pixels,
                                                   maximum_component_adjustment_pixels)] * (2 * n),
                          constraints=[{'type': 'ineq', 'fun': constraints, 'jac': jacobian}],
                          options={'ftol': 1e-10, 'maxiter': 150})
        x, success, message, iterations = result.x, bool(result.success), str(result.message), int(result.nit)
    need(np.isfinite(x).all(), 'solver returned nonfinite vectors')
    final = constraints(x)
    need(np.isfinite(final).all(), 'solver returned nonfinite constraints')
    objective = float(.5 * np.dot(x, x))
    maximum_vector = float(np.max(np.linalg.norm(x.reshape(n, 2), axis=1), initial=0))
    need(np.isfinite(objective) and np.isfinite(maximum_vector), 'solver result exceeds finite arithmetic')
    minimum = float(np.min(final))
    success = bool(success and minimum >= -1e-7 and minimum + model['solverTarget'] >= REQUIRED_AREA and
                   np.max(np.abs(x), initial=0) <= maximum_component_adjustment_pixels)
    return {
        'kind': 'observed-head-area-constraint-proposal-v1', 'success': success, 'message': message,
        'variables': n, 'rows': len(model['rows']), 'iterations': iterations,
        'objective': objective, 'minimumConstraint': minimum,
        'minimumRetainedBaselineArea': minimum + model['solverTarget'],
        'initialMinimumRetainedBaselineArea': float(np.min(initial)) + model['solverTarget'],
        'analyticJacobianMaximumError': error, 'solverTarget': model['solverTarget'],
        'readerRequiredArea': REQUIRED_AREA,
        'maximumComponentAdjustmentPixels': maximum_component_adjustment_pixels,
        'maximumVectorAdjustmentPixels': maximum_vector,
        'seconds': time.monotonic() - started,
        'solutions': [dict(layer=v['layer'], vertex=v['vertex'], original=v['original'],
                           deltaPixels=x.reshape(n, 2)[i].tolist(),
                           finalPixels=(np.asarray(v['original']) + x.reshape(n, 2)[i]).tolist())
                      for i, v in enumerate(model['variables'])],
        'fullReaderReplayRequired': True, 'visualReviewRequired': True,
        'globalOptimalityCertified': False, 'continuousPoseCertificate': False, 'productionAccepted': False,
    }


def record(path):
    data = Path(path).read_bytes()
    return {'path': str(Path(path).resolve()), 'sha256': hashlib.sha256(data).hexdigest(), 'bytes': len(data)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--model', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True, help='New output directory; never overwrites an attempt')
    parser.add_argument('--maximum-component-adjustment-pixels', type=float, required=True)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=False)
    solver_snapshot = args.out / 'solver.py'
    solver_snapshot.write_bytes(Path(__file__).read_bytes())
    receipt = {'kind': 'observed-head-area-constraint-attempt-v1', 'productionAccepted': False,
               'solver': record(solver_snapshot)}
    try:
        need(args.model.stat().st_size <= MAX_MODEL_BYTES, 'model file budget exceeded')
        receipt['model'] = record(args.model)
        model = json.loads(args.model.read_text())
        evidence = model.get('evidence')
        need(isinstance(evidence, dict) and set(evidence) == {'projection', 'posePlan', 'field', 'eligibility'},
             'bind projection, pose plan, field and eligibility evidence')
        for value in evidence.values():
            need(record(value['path']) == value, 'stale input evidence')
        result = solve(model, args.maximum_component_adjustment_pixels)
        need(record(args.model) == receipt['model'], 'constraint model changed during solve')
        for value in evidence.values():
            need(record(value['path']) == value, 'input evidence changed during solve')
        # Failure of a local numerical search is not an infeasibility proof.
        receipt.update(status='proposal' if result['success'] else 'no-proposal', evidence=evidence, result=result)
    except Exception as error:
        receipt.update(status='rejected', error={'type': type(error).__name__, 'message': str(error)})
    (args.out / 'report.json').write_text(json.dumps(receipt, indent=2, allow_nan=False) + '\n')
    print(json.dumps({'status': receipt['status'], 'report': str(args.out / 'report.json')}))
    return 0 if receipt['status'] == 'proposal' else 1


if __name__ == '__main__':
    raise SystemExit(main())
