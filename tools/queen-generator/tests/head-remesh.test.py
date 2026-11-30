"""Self-contained numerical regression tests; no portrait files or model required."""
import sys
from pathlib import Path
import unittest
from unittest.mock import patch
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT/'python'), str(ROOT/'lib/portrait-build/python')]
import head_geometry
from observed_bank import certify_simplex_fields


class CertifiedRemeshTests(unittest.TestCase):
    def fields(self, epsilon):
        # Endpoints have determinant 1+epsilon. The interpolation midpoint
        # has determinant epsilon: checking native images alone misses it.
        return np.array([
            [[0,0],[1,-1],[1,epsilon]],
            [[0,0],[1,1],[-1,epsilon]],
            [[0,0],[1,-1],[1,epsilon]],
        ], dtype=np.float32)

    def certificate(self, epsilon, **kwargs):
        return certify_simplex_fields(self.fields(epsilon), np.array([[0,1,2]]),
                                      np.array([[0,1,2]]), 1, **kwargs)[0]

    def mesh(self):
        ref = np.array([[0,0],[1,0],[1,1],[0,1]], float)
        fields = np.tile(ref, (5,1,1)).ravel().tolist()
        manifest = {'controlTriangles': [[0,1,2],[0,2,3],[0,3,4],[0,4,1]],
                    'motionRig': {'landmarks': np.c_[ref, np.zeros(4)].tolist()}}
        geometry = {'reference': ref.ravel().tolist(), 'source': fields,
                    'target': fields, 'indices': [0,1,2,0,2,3]}
        return manifest, geometry

    def test_positive_intermediate_submargin_is_reported_without_false_flip(self):
        old_contract = self.certificate(.005)
        self.assertEqual(old_contract['failedWitnesses'], [])
        self.assertGreater(old_contract['minimumArea'], 0)
        new_contract = self.certificate(.005, minimum_area=.01)
        self.assertEqual(new_contract['flips'], 0)
        self.assertEqual(len(new_contract['failedWitnesses']), 1)
        witness = new_contract['failedWitnesses'][0]
        self.assertGreater(witness['area'], 0)
        self.assertLess(witness['area'], .01)
        np.testing.assert_allclose(witness['weights'], [.5,.5,0], atol=1e-12)

    def test_equality_to_required_margin_is_not_accepted(self):
        exact = self.certificate(.005)['minimumArea']
        self.assertEqual(len(self.certificate(.005, minimum_area=exact)['failedWitnesses']), 1)

    def test_safe_positive_fields_have_identical_reports(self):
        self.assertEqual(self.certificate(.02), self.certificate(.02, minimum_area=.01))

    def test_default_preserves_historical_nonpositive_contract(self):
        # Explicit known report contract, independent of an archived implementation.
        for epsilon, flips, failures in [(-.005,1,1),(0,1,1),(.005,0,0),(.02,0,0)]:
            result = self.certificate(epsilon)
            self.assertEqual(result['controlTriangle'], [0,1,2])
            self.assertEqual(result['triangleDomains'], 1)
            self.assertAlmostEqual(result['minimumArea'], float(np.float32(epsilon)), places=12)
            self.assertEqual(result['flips'], flips)
            self.assertEqual(result['worstGeometryTriangle'], 0)
            np.testing.assert_allclose(result['minimumControlWeights'], [.5,.5,0], atol=1e-12)
            self.assertEqual(len(result['failedWitnesses']), failures)
            self.assertEqual(result, self.certificate(epsilon, minimum_area=0))

    def test_invalid_required_margins_fail_closed(self):
        for margin in [-.01, float('nan'), float('inf'), -float('inf')]:
            with self.subTest(margin=margin), self.assertRaises(ValueError):
                self.certificate(.02, minimum_area=margin)

    def test_remesh_certifies_with_its_required_margin(self):
        seen = []
        def recording(*args, **kwargs):
            seen.append(kwargs.get('minimum_area'))
            return certify_simplex_fields(*args, **kwargs)
        with patch.object(head_geometry, 'certify_simplex_fields', recording):
            _, audit = head_geometry.remesh(*self.mesh())
        self.assertTrue(seen)
        self.assertTrue(all(margin == .01 for margin in seen))
        self.assertTrue(all(report['minimumArea'] > .01 for report in audit['certificates']))
        self.assertEqual(audit['removed'], [])

    def test_final_invariant_fails_explicitly_even_without_witnesses(self):
        # The guard must be a runtime check, including under python -O.
        for area in [.005, .01, float('nan'), float('inf'), -float('inf')]:
            report = [{'minimumArea': 1., 'failedWitnesses': []},
                      {'minimumArea': area, 'failedWitnesses': []}]
            with self.subTest(area=area), patch.object(head_geometry, 'certify_simplex_fields', return_value=report):
                with self.assertRaisesRegex(ValueError, 'required area margin'):
                    head_geometry.remesh(*self.mesh())


if __name__ == '__main__':
    unittest.main()
