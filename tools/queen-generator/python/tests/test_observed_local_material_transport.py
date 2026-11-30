import copy
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from prepare_observed_contact_transport_2d import validate_local_adjustment, validate_reference_fit


class LocalMaterialCorrespondenceAdmission(unittest.TestCase):
    def test_reference_fit_is_explicitly_required_before_feature_distance_use(self):
        validate_reference_fit({'referenceFitRadiusPixels': 12})
        with self.assertRaises(ValueError):
            validate_reference_fit({})

    def test_invalid_reference_fit_cannot_enter_local_adjustment(self):
        for radius in [None, True, 0, -1, 17, float('nan'), float('inf')]:
            with self.subTest(radius=radius), self.assertRaises(ValueError):
                validate_reference_fit({'referenceFitRadiusPixels': radius})

    def setUp(self):
        self.local = dict(measurement={'sha256': 'a' * 64}, review={},
                          coordinateSupport=[340, 390, 465, 535],
                          normalSupport=[-115, -70, -40, -8],
                          observedAdjustmentPixels=[3.04, 8.36],
                          referenceFitRadiusPixels=6)
        self.review = dict(kind='queen.native-local-material-correspondence-review.v1',
                           measurementSha256='a' * 64, sourceSha256='b' * 64,
                           nativeAnatomyReviewed=True, productionAccepted=False,
                           nativeEvidence=[{'sha256': 'c' * 64}])
        self.photo = {'source': {'sha256': 'b' * 64}}

    def test_measured_local_policy_is_admitted_without_mutation(self):
        prior = copy.deepcopy((self.local, self.review, self.photo))
        validate_local_adjustment(self.local, self.review, self.photo, 768)
        self.assertEqual(prior, (self.local, self.review, self.photo))

    def test_foreign_source_or_measurement_is_refused(self):
        for key in ['sourceSha256', 'measurementSha256']:
            with self.subTest(key=key), self.assertRaises(ValueError):
                validate_local_adjustment(self.local, {**self.review, key: 'd' * 64}, self.photo, 768)

    def test_missing_native_review_or_production_claim_is_refused(self):
        for change in [dict(nativeAnatomyReviewed=False), dict(productionAccepted=True), dict(nativeEvidence=[])]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                validate_local_adjustment(self.local, {**self.review, **change}, self.photo, 768)

    def test_unbounded_or_nonfinite_displacement_is_refused(self):
        for vector in [[25, 0], [float('nan'), 0], [float('inf'), 1]]:
            with self.subTest(vector=vector), self.assertRaises(ValueError):
                validate_local_adjustment({**self.local, 'observedAdjustmentPixels': vector}, self.review, self.photo, 768)

    def test_reversed_or_outside_support_is_refused(self):
        for support in [[340, 390, 390, 535], [-1, 390, 465, 535], [340, 390, 465, 769]]:
            with self.subTest(support=support), self.assertRaises(ValueError):
                validate_local_adjustment({**self.local, 'coordinateSupport': support}, self.review, self.photo, 768)

    def test_unknown_policy_and_unbounded_fit_are_refused(self):
        for change in [dict(extra=True), dict(referenceFitRadiusPixels=17), dict(referenceFitRadiusPixels=0)]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                validate_local_adjustment({**self.local, **change}, self.review, self.photo, 768)


if __name__ == '__main__':
    unittest.main()
