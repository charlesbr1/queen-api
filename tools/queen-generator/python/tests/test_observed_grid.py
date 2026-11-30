import sys
import json
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path
import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fit_head_grid import Objective, grid_and_triangles, landmark_basis, silhouette, lower_silhouette, input_rows, sha, REGIONS, COUNTS
from observed_bank import certify_simplex_fields


class ObservedGridTests(unittest.TestCase):
    def test_reference_exterior_needs_no_unused_native_contour(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            rgb, alpha, landmarks = root/'rgb.png', root/'alpha.png', root/'vision.json'
            Image.new('RGB', (768,768), (100,80,70)).save(rgb)
            # Valid turned head and off-centre neck: the vertical eye-centre
            # ray leaves the silhouette below the jaw. This is not lost skin.
            mask = np.zeros((768,768,4), np.uint8)
            mask[100:610,180:540,3] = 255
            mask[600:,350:550,3] = 255
            Image.fromarray(mask).save(alpha)
            points = np.tile([270.,400.], (87,1)); points[:17,1] = 600.
            points[17:23] = [240.,400.]; points[23:29] = [300.,400.]
            groups = np.split(points, np.cumsum(COUNTS)[:-1])
            landmarks.write_text(json.dumps({'imageSize':[768,768], 'regions':{k:v.tolist() for k,v in zip(REGIONS,groups)}}))
            record = lambda p: {'path':str(p), 'sha256':sha(p)}
            data = {'schema':'queen.head.observed-bank.v1', 'controlUnits':'observation-relative', 'targetPackUsed':False,
                    'controlTopology':[[0,1,2],[0,2,3],[0,3,4],[0,4,1]],
                    'nodes':[{'pointId':i,'textureId':i,'yaw':x,'pitch':y,'rgb':record(rgb),'alpha':record(alpha),'landmarks':record(landmarks)}
                             for i,(x,y) in enumerate([(0,0),(-1,0),(0,-1),(1,0),(0,1)])]}
            manifest=root/'observations.json'; manifest.write_text(json.dumps(data))
            with self.assertRaisesRegex(ValueError, 'Lower silhouette missing'):
                input_rows(manifest)
            with patch('fit_head_grid.silhouette',side_effect=AssertionError('unused contour')), patch('fit_head_grid.lower_silhouette',side_effect=AssertionError('unused contour')):
                _, lm, contours, hashes, lower, available = input_rows(manifest,reference_exterior=True)
            self.assertEqual(lm.shape,(5,87,2)); self.assertEqual(contours.shape,(5,0,2))
            self.assertEqual(available.shape,(5,87)); self.assertTrue(available.all())
            self.assertEqual(lower,680.); self.assertEqual(hashes[0]['alpha']['sha256'],sha(alpha))
            Image.new('RGBA',(767,768)).save(alpha)
            with self.assertRaisesRegex(ValueError, 'Source hash mismatch'):
                input_rows(manifest,reference_exterior=True)
            for row in data['nodes']:row['alpha']=record(alpha)
            manifest.write_text(json.dumps(data))
            with self.assertRaisesRegex(ValueError, 'Alpha dimensions mismatch'):
                input_rows(manifest,reference_exterior=True)

    def test_face_only_physical_objective_matches_zero_weight_contours(self):
        base, tri = grid_and_triangles()
        points = np.column_stack([np.linspace(150,610,103),np.linspace(180,600,103)])
        fixed = (base[:,0]<16)|(base[:,0]>752)|(base[:,1]<16)|(base[:,1]>=680)
        ids, bary = landmark_basis(points)
        prior = Objective(base,tri,fixed,ids,bary,points+[1.,2.],np.r_[np.ones(87),np.zeros(16)])
        face = Objective(base,tri,fixed,ids[:87],bary[:87],points[:87]+[1.,2.])
        displacement = np.column_stack([np.sin(base[:,1]/100),np.cos(base[:,0]/90)])*.05
        displacement[fixed]=0
        old_value,old_gradient = prior.evaluate(prior.pack(displacement))
        new_value,new_gradient = face.evaluate(face.pack(displacement))
        # The diagonal parametrisation changes when zero-weight rows are
        # removed. Compare physical gradients, as used by the Newton solve.
        np.testing.assert_allclose(new_value,old_value,atol=1e-8,rtol=1e-12)
        np.testing.assert_allclose(new_gradient.reshape(-1,2)/face.scale[face.free],
                                   old_gradient.reshape(-1,2)/prior.scale[prior.free],atol=1e-8,rtol=1e-12)
        self.assertEqual(((face.B.T@face.B)-(prior.B.T@prior.B)).nnz,0)

    def test_positive_anchors_can_have_a_collapsed_interpolation(self):
        fields = np.array([[[.125,.125],[.875,.125],[.125,.875]],
                           [[.875,.875],[.125,.875],[.875,.125]],
                           [[.875,.125],[.875,.875],[.125,.125]]], dtype=np.float32)
        report = certify_simplex_fields(fields, np.array([[0,1,2]]), np.array([[0,1,2]]), 768)[0]
        self.assertEqual(report['flips'], 1)
        self.assertLessEqual(report['minimumArea'], 0.)
        w = np.array(report['minimumControlWeights'])
        self.assertTrue((w>=0).all())
        self.assertAlmostEqual(w.sum(), 1.)
        points = np.einsum('k,kvc->vc',w,fields)*768
        area = np.linalg.det(np.stack([points[1]-points[0],points[2]-points[0]]))
        self.assertAlmostEqual(area, report['minimumArea'], delta=1e-7)

    def test_bowed_head_silhouette_search_reaches_above_old_radius(self):
        alpha = np.zeros((768, 768), np.uint8)
        alpha[30:740, 120:650] = 255
        lm = np.tile([380., 480.], (87, 1))
        lm[17:23] = [350., 480.]
        lm[23:29] = [410., 480.]
        points, receipt = silhouette(alpha, lm, 110)
        self.assertEqual(points.shape, (29, 2))
        self.assertLess(points[:, 1].min(), 31.)
        self.assertGreater(receipt['radiusMaximum'], 460)

    def test_canvas_edges_are_missing_anatomical_contours(self):
        alpha = np.full((768, 768), 255, np.uint8)
        lm = np.tile([384., 400.], (87, 1))
        lm[:17, 1] = 600.
        with self.assertRaisesRegex(ValueError, 'clipped'):
            lower_silhouette(alpha, lm, 700)
        points, available = lower_silhouette(alpha, lm, 700, allow_clipped=True)
        self.assertEqual(points.shape, (16, 2))
        self.assertFalse(available.any())
        self.assertTrue(np.isfinite(points).all())

    def test_omitted_contours_cannot_pull_the_face_and_coherence_gradient_is_correct(self):
        base, tri = grid_and_triangles()
        points = np.column_stack([np.linspace(150, 610, 103), np.linspace(180, 600, 103)])
        ids, bary = landmark_basis(points)
        available = np.r_[np.ones(87), np.zeros(16)]
        fixed = (base[:, 0] < 16) | (base[:, 0] > 752) | (base[:, 1] < 16) | (base[:, 1] > 752)
        target = points + [1., 2.]
        offset = .5 * base + [2., -1.]
        objective = Objective(base, tri, fixed, ids, bary, target, available, [(.5, offset)])
        changed = target.copy()
        changed[87:] += [200., -100.]
        omitted = Objective(base, tri, fixed, ids, bary, changed, available, [(.5, offset)])
        z = objective.pack(np.zeros_like(base))
        value, gradient = objective.evaluate(z)
        repeated = Objective(base, tri, fixed, ids, bary, target, available, [(.5, offset)]*9)
        repeated_value, repeated_gradient = repeated.evaluate(z)
        self.assertAlmostEqual(value, repeated_value, delta=1e-7)
        np.testing.assert_allclose(gradient, repeated_gradient, rtol=1e-12, atol=1e-9)
        other_value, other_gradient = omitted.evaluate(z)
        self.assertEqual(value, other_value)
        np.testing.assert_array_equal(gradient, other_gradient)
        for i in [int(np.argmax(abs(gradient))), len(z)//2, len(z)//3]:
            delta = np.zeros_like(z)
            delta[i] = 1e-3
            numerical = (objective.evaluate(z+delta)[0]-objective.evaluate(z-delta)[0])/.002
            self.assertAlmostEqual(numerical, gradient[i], delta=2e-5)


if __name__ == '__main__':
    unittest.main()
