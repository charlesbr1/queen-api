import copy
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'lib/portrait-build/python'))
from lip_contours import closed_seam_chart


class ClosedSeamTests(unittest.TestCase):
    def setUp(self):
        self.fixture = json.loads((ROOT / 'tests/fixtures/closed-seam-alba.json').read_text())

    def test_real_subpixel_crossing_preserves_corners_x_and_source_measurement(self):
        self.check_contour(self.fixture)

    def test_real_amara_stalled_alternating_projection(self):
        f = json.loads((ROOT / 'tests/fixtures/closed-seam-amara.json').read_text())
        result, audit = self.check_contour(f)
        self.assertLess(audit['maximumDisplacementPx'], .064)

    def test_nearly_coincident_opposing_knots_remain_well_defined(self):
        for delta in (-1e-9, 0, 1e-9):
            f = json.loads((ROOT / 'tests/fixtures/closed-seam-amara.json').read_text())
            f['points'][18][0] = f['points'][2][0] + delta
            self.check_contour(f)

    def test_symmetric_crossing_projects_to_the_exact_nearest_seam(self):
        points = [[-.5,0],[-.2,.001],[.2,.001],[.5,0],[.2,-.001],[-.2,-.001]]
        result, audit = closed_seam_chart(points, [384,400,100,0])
        self.assertLess(max(abs(p[1]) for p in result), 1e-15)
        self.assertAlmostEqual(audit['maximumDisplacementPx'], .1)

    def check_contour(self, f):
        original = copy.deepcopy(f['points'])
        result, audit = closed_seam_chart(f['points'], f['frame'])
        self.assertEqual(f['points'], original)
        self.assertEqual([p[0] for p in result], [p[0] for p in original])
        for i in (0, 10):
            self.assertEqual(result[i], original[i])
        self.assertTrue(audit['corrected'])
        self.assertLess(audit['maximumDisplacementPx'], .14)
        # Independently sample the entire two piecewise-linear branches.
        def y(branch, x):
            for a, b in zip(branch, branch[1:]):
                if x <= b[0]:
                    return a[1] + (b[1]-a[1])*(x-a[0])/(b[0]-a[0])
            return branch[-1][1]
        upper, lower = result[:11], [result[0], *result[11:][::-1], result[10]]
        for i in range(10001):
            x = result[0][0] + (result[10][0]-result[0][0])*i/10000
            self.assertGreaterEqual(y(lower, x)-y(upper, x), -1e-10)
        again, audit2 = closed_seam_chart(result, f['frame'])
        self.assertEqual(result, again)
        self.assertFalse(audit2['corrected'])
        return result, audit

    def test_real_open_lips_are_not_artificially_closed(self):
        points = [[-.5,0],[-.2,-.1],[.2,-.1],[.5,0],[.2,.1],[-.2,.1]]
        result, audit = closed_seam_chart(points, [384,400,100,4])
        self.assertEqual(result, points)
        self.assertFalse(audit['corrected'])

    def test_large_crossing_and_folded_contour_are_rejected(self):
        for kind in ('crossing', 'fold'):
            points = copy.deepcopy(self.fixture['points'])
            if kind == 'crossing':
                points[5][1] += .05
            else:
                points[2][0] = points[1][0] - .01
            with self.assertRaises(ValueError):
                closed_seam_chart(points, self.fixture['frame'])


if __name__ == '__main__':
    unittest.main()
