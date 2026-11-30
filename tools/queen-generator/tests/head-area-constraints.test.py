import copy
import importlib.util
import json
import os
import tempfile
from types import SimpleNamespace
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np


SOURCE = Path(__file__).parents[1] / 'lib/portrait-authoring/python/head_area_constraints.py'
SPEC = importlib.util.spec_from_file_location('head_area_constraints', SOURCE)
solver = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(solver)


def model():
    return {'kind': solver.KIND, 'readerRequiredArea': .5, 'solverTarget': .53,
            'variables': [{'layer': 'front', 'vertex': 2, 'original': [3., -2.],
                           'admissible': True, 'protected': False, 'maximumAlpha': 0}],
            'rows': [{'layer': 'front', 'vertices': [0, 1, 2], 'variableIndices': [-1, -1, 0],
                      'points': [[0., 0.], [1., 0.], [0., .2]], 'baselineArea': 1.,
                      'basis': [[[0., 0.], [0., 0.]], [[0., 0.], [0., 0.]], [[1., 0.], [0., 1.]]]}]}


class HeadAreaConstraints(unittest.TestCase):
    def test_minimum_change_has_known_geometric_solution(self):
        value = model()
        original = copy.deepcopy(value)
        result = solver.solve(value, 1.)
        self.assertTrue(result['success'])
        np.testing.assert_allclose(result['solutions'][0]['deltaPixels'], [0., .33], atol=1e-9)
        self.assertEqual(value, original)
        self.assertTrue(result['fullReaderReplayRequired'])
        self.assertFalse(result['productionAccepted'])

    def test_two_layers_do_not_share_same_numbered_vertex(self):
        value = model()
        value['variables'].append({**value['variables'][0], 'layer': 'rear'})
        row = copy.deepcopy(value['rows'][0])
        row.update(layer='rear strands', variableIndices=[-1, -1, 1], baselineArea=-1.)
        row['points'][2][1] = -.3
        value['rows'].append(row)
        result = solver.solve(value, 1.)
        self.assertTrue(result['success'])
        np.testing.assert_allclose([s['deltaPixels'] for s in result['solutions']],
                                   [[0., .33], [0., -.23]], atol=1e-9)

    def test_projection_transport_changes_minimum_change_direction(self):
        value = model()
        value['rows'][0]['basis'][2] = [[1., 0.], [1., 2.]]
        result = solver.solve(value, 1.)
        self.assertTrue(result['success'])
        np.testing.assert_allclose(result['solutions'][0]['deltaPixels'], [.066, .132], atol=1e-9)

    def test_quadratic_triangle_jacobian_at_nonzero_field(self):
        value = model()
        value['variables'].append({**value['variables'][0], 'vertex': 1})
        value['rows'][0]['variableIndices'] = [-1, 1, 0]
        value['rows'][0]['basis'][1] = [[1.1, .2], [-.2, .8]]
        fun, jac = solver.constraint_functions(value)
        x = np.array([.2, -.1, .15, .03])
        for column in range(4):
            delta = np.zeros(4)
            delta[column] = 1e-5
            np.testing.assert_allclose((fun(x + delta) - fun(x - delta)) / 2e-5,
                                       jac(x)[:, column], atol=1e-10)

    def test_infeasible_bound_returns_failed_attempt_without_relaxing_threshold(self):
        result = solver.solve(model(), .01)
        self.assertFalse(result['success'])
        self.assertLess(result['minimumRetainedBaselineArea'], .5)
        self.assertEqual(result['readerRequiredArea'], .5)
        self.assertFalse(result['productionAccepted'])

    def test_already_feasible_model_does_not_move(self):
        value = model()
        value['rows'][0]['points'][2][1] = .8
        result = solver.solve(value, 1.)
        self.assertTrue(result['success'])
        self.assertEqual(result['iterations'], 0)
        self.assertEqual(result['solutions'][0]['deltaPixels'], [0., 0.])

    def test_fixed_infeasible_model_fails_without_new_variables(self):
        value = model()
        value['variables'] = []
        value['rows'][0]['variableIndices'] = [-1, -1, -1]
        value['rows'][0]['basis'][2] = [[0., 0.], [0., 0.]]
        result = solver.solve(value, 1.)
        self.assertFalse(result['success'])
        self.assertEqual(result['solutions'], [])

    def test_protected_and_textured_vertices_are_never_solver_variables(self):
        for key, bad in [('protected', True), ('admissible', False), ('maximumAlpha', .001)]:
            value = model()
            value['variables'][0][key] = bad
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, 'eligibility'):
                solver.solve(value, 1.)

    def test_nonfinite_and_degenerate_geometry_are_rejected(self):
        for bad in [float('nan'), float('inf'), 0.]:
            value = model()
            value['rows'][0]['baselineArea'] = bad
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                solver.solve(value, 1.)
        value = model()
        value['rows'][0]['basis'][2][0][0] = float('nan')
        with self.assertRaisesRegex(ValueError, 'basis'):
            solver.solve(value, 1.)

    def test_wrong_layer_missing_incidence_and_fixed_transport_are_rejected(self):
        values = []
        value = model()
        value['rows'][0]['layer'] = 'rear body'
        values.append(value)
        value = model()
        value['rows'][0]['variableIndices'][2] = -1
        values.append(value)
        value = model()
        value['rows'][0]['basis'][0][0][0] = 1.
        values.append(value)
        for value in values:
            with self.subTest(value=value), self.assertRaises(ValueError):
                solver.solve(value, 1.)

    def test_thresholds_and_bounds_cannot_be_relaxed(self):
        for key, bad in [('readerRequiredArea', .49), ('solverTarget', .49)]:
            value = model()
            value[key] = bad
            with self.subTest(key=key), self.assertRaises(ValueError):
                solver.solve(value, 1.)
        for bound in [0., -1., float('inf'), float('nan'), True]:
            with self.subTest(bound=bound), self.assertRaises(ValueError):
                solver.solve(model(), bound)

    def test_dense_resource_limit_precedes_array_allocation(self):
        value = model()
        value['variables'] = value['variables'] * (solver.MAX_VARIABLES + 1)
        with self.assertRaisesRegex(ValueError, 'variable budget'):
            solver.solve(value, 1.)

    def test_cli_records_numerical_failure_without_claiming_infeasibility(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get('QUEEN_OFFLINE_STAGE_ROOT')) as directory:
            root = Path(directory)
            evidence = root / 'evidence.json'
            evidence.write_text('{}\n')
            value = model()
            value['evidence'] = {key: solver.record(evidence)
                                 for key in ['projection', 'posePlan', 'field', 'eligibility']}
            source = root / 'model.json'
            source.write_text(json.dumps(value))
            output = root / 'attempt'
            # The feasible point is known analytically, but the optimizer can
            # still report failure (for example, its iteration limit).
            failed_search = SimpleNamespace(x=np.array([0., .33]), success=False,
                                            message='Iteration limit reached', nit=150)
            argv = ['solver', '--model', str(source), '--out', str(output),
                    '--maximum-component-adjustment-pixels', '1']
            with patch('sys.argv', argv), patch.object(solver, 'minimize', return_value=failed_search):
                self.assertEqual(solver.main(), 1)
            receipt = json.loads((output / 'report.json').read_text())
            self.assertEqual(receipt['status'], 'no-proposal')
            self.assertGreaterEqual(receipt['result']['minimumRetainedBaselineArea'], .5)
            self.assertEqual(receipt['solver'], solver.record(output / 'solver.py'))
            self.assertEqual((output / 'solver.py').read_bytes(), SOURCE.read_bytes())

    def test_cli_retains_rejected_stale_evidence_attempt(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get('QUEEN_OFFLINE_STAGE_ROOT')) as directory:
            root = Path(directory)
            evidence = root / 'evidence.json'
            evidence.write_text('{}\n')
            value = model()
            value['evidence'] = {key: solver.record(evidence)
                                 for key in ['projection', 'posePlan', 'field', 'eligibility']}
            evidence.write_text('{"changed":true}\n')
            source = root / 'model.json'
            source.write_text(json.dumps(value))
            output = root / 'attempt'
            with patch('sys.argv', ['solver', '--model', str(source), '--out', str(output),
                                    '--maximum-component-adjustment-pixels', '1']):
                self.assertEqual(solver.main(), 1)
            receipt = json.loads((output / 'report.json').read_text())
            self.assertEqual(receipt['status'], 'rejected')
            self.assertIn('stale input evidence', receipt['error']['message'])


if __name__ == '__main__':
    unittest.main()
