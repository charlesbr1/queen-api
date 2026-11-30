"""The rear shell must never expose a second face or neck during rotation."""
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'lib/portrait-build/python'))
import appearance_materials as materials
alpha = materials.rear_hair_alpha

class RearHairAlphaTests(unittest.TestCase):
    def test_nonhair_anatomy_is_absent_for_every_semantic_class(self):
        labels=np.full((64,64),17,np.uint8)
        for label in range(1,19):
            if label==17:continue
            labels[30,30]=label
            self.assertEqual(alpha(np.full_like(labels,255),labels)[30,30],0)

    def test_unknown_strands_near_hair_survive_and_distant_shoulder_does_not(self):
        labels=np.zeros((32,48),np.uint8);labels[:,10:20]=17
        native=np.full_like(labels,255);native[10,9]=120
        result=alpha(native,labels)
        self.assertEqual(result[10,9],120)
        self.assertTrue(np.array_equal(result[:,10:20],native[:,10:20]))
        self.assertFalse(result[:,26:].any())

    def test_fades_only_retained_side_without_adding_coverage(self):
        labels=np.full((32,32),17,np.uint8);labels[:,16:]=1
        native=np.tile(np.arange(32,dtype=np.uint8)*8,(32,1))
        result=alpha(native,labels)
        self.assertTrue(np.all(result<=native));self.assertFalse(result[:,16:].any())
        self.assertTrue(np.array_equal(result[:,:13],native[:,:13]))

    def test_no_photographic_support_means_no_new_pixels(self):
        labels=np.full((32,32),17,np.uint8)
        self.assertFalse(alpha(np.zeros_like(labels),labels).any())

    def test_no_semantic_hair_means_empty_rear_layer(self):
        labels=np.zeros((32,32),np.uint8)
        self.assertFalse(alpha(np.full_like(labels,255),labels).any())

    def test_invalid_contract_fails(self):
        valid=np.zeros((32,32),np.uint8)
        for native,labels in [(valid.astype(float),valid),(valid,valid.astype(float)),(valid,valid[:3]),(valid,np.full_like(valid,19))]:
            with self.assertRaises(ValueError):alpha(native,labels)

class HairVolumeMaterialIntegration(unittest.TestCase):
    def test_separated_colour_and_alpha_do_not_feed_depth_rim_or_fiber(self):
        photo = np.full((768, 768, 4), 255, np.uint8)
        photo[:, :, :3] = [80, 60, 40]
        labels = np.full((768, 768), 17, np.uint8)
        labels[190:650, 290:490] = 1
        rear = photo.copy()
        rear[200:500, 70:130, :3] = [25, 20, 15]
        rear[200:500, 70:130, 3] = 90
        angular = [np.zeros_like(photo), np.zeros_like(photo)]
        manifest = {'motionRig': {'landmarks': np.full((478, 3), .5)}}
        geometry = {'reference': [.1, .1, .2, .7, .8, .8]}
        baseline = materials.hair_volume(manifest, geometry, [photo], [labels], angular, rear_photo=photo)
        result = materials.hair_volume(manifest, geometry, [photo], [labels], angular, rear_photo=rear)
        for old, new in zip(baseline[1:], result[1:]):
            np.testing.assert_array_equal(old, new)
        for material in result[0]:
            np.testing.assert_array_equal(material[300, 100], [25, 20, 15, 90])
        np.testing.assert_array_equal(photo[300, 100], [80, 60, 40, 255])
        np.testing.assert_array_equal(rear[300, 100], [25, 20, 15, 90])

    def test_only_alpha_changes_not_colour_geometry_or_auxiliary_materials(self):
        yy, xx = np.mgrid[:768, :768]
        photo = np.empty((768, 768, 4), np.uint8)
        photo[:, :, 0] = xx % 256
        photo[:, :, 1] = yy % 256
        photo[:, :, 2] = (xx + yy) % 256
        photo[:, :, 3] = np.minimum(xx, 255)
        labels = np.zeros((768, 768), np.uint8)
        labels[80:670, 80:650] = 17
        labels[200:650, 220:520] = 1
        labels[450:680, 520:570] = 7
        labels[680:, 150:650] = 14
        native = photo.copy()
        angular = [photo.copy(), photo.copy()]
        angular[0][:, :, :3] = 255 - photo[:, :, :3]
        angular[1][:, :, 3] = 120
        landmarks = np.full((478, 3), .5)
        manifest = {'motionRig': {'landmarks': landmarks}}
        geometry = {'reference': [.1, .1, .2, .7, .8, .8]}
        with patch.object(materials, 'rear_hair_alpha', side_effect=lambda a, labels: a):
            baseline = materials.hair_volume(manifest, geometry, [photo], [labels], angular, rear_photo=photo)
        result = materials.hair_volume(manifest, geometry, [photo], [labels], angular, rear_photo=photo)
        np.testing.assert_array_equal(photo, native)
        for old, new in zip(baseline[0], result[0]):
            np.testing.assert_array_equal(old[:, :, :3], new[:, :, :3])
            self.assertTrue(np.all(new[:, :, 3] <= old[:, :, 3]))
            self.assertFalse(new[:, :, 3][(labels > 0) & (labels != 17)].any())
            self.assertGreater(np.count_nonzero(new[:, :, 3]), 10000)
        for old, new in zip(baseline[1:], result[1:]):
            np.testing.assert_array_equal(old, new)
        np.testing.assert_array_equal(result[0][0][:, :, 3], result[0][1][:, :, 3])


if __name__ == '__main__':
    unittest.main()
