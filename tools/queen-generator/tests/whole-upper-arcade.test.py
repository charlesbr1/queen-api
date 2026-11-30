from pathlib import Path
import sys
import unittest
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'lib/portrait-build/python'))
import whole_upper_arcade as arc


class WholeUpperArcadeTests(unittest.TestCase):
    def fixture(self):
        native = {'path': '/native.png', 'sha256': 'a'*64, 'bytes': 10}
        generation = {'sha256': 'b'*64}
        region = {'sha256': 'c'*64}
        measurement = {'sha256': 'd'*64}
        observation = dict(id='upper-view', plate='upper', native=native,
            generation=generation, admissibleRegion=region, measurement=measurement, viewPose=[0, 1])
        binding = dict(partition={'sha256': 'e'*64}, contacts={'sha256': 'f'*64})
        partition = dict(kind='native-upper-whole-arcade-partition-candidate-v1',
            native=native, generation=generation, observation='upper-view', viewPose=[0, 1],
            region=region, coordinateConvention='native-pixel-centres', sourceOnly=True,
            curve=[[10, 20], [50, 40], [90, 20]])
        review = dict(kind='native-upper-whole-arcade-partition-review-v1',
            sourceOnly=True, productionAccepted=False, rows=[dict(observation='upper-view',
                native=native, partition=binding['partition'], region=region, anatomicallyReviewed=True)])
        points = np.array([[-.2, .02], [-.1, .03], [0, .04], [.1, .03], [.2, .02]])
        edge = {'points': [1, 2, 3, 4, 5]}
        report = dict(rows=[dict(observation='upper-view', native=native,
            measurement=measurement, edge=edge, upperEdgePoints=points.tolist())])
        contacts = dict(kind='queen.independent-whole-upper-source-contact-review.v1',
            sourceOnly=True, productionAccepted=False, sourceReport=binding['contacts'],
            views=[dict(observation='upper-view', native=native, measurement=measurement,
                sourceUpperEdgePoints=points.tolist(), all5NativeContactLocationsVisuallyReviewed=True)])
        return [observation, binding, partition, review, report, contacts, edge, points, 100]

    def test_one_source_binds_curve_and_replayed_contacts(self):
        f = self.fixture()
        np.testing.assert_array_equal(arc.validate_source(*f), f[2]['curve'])

    def test_changed_probe_columns_need_explicit_enamel_review(self):
        f = self.fixture()
        columns = [20, 30, 41, 50, 60]
        f[6] = {'points': [{'pixel': [x, 10]} for x in columns]}
        f[4]['rows'][0].update(edge=f[6], probeColumns768=columns)
        with self.assertRaises(ValueError): arc.validate_source(*f)
        f[5]['views'][0].update(probeColumns768=columns,
            all5ObservedEnamelEdgesReviewed=True,
            unobservableColumnReplacementReviewed=True)
        arc.validate_source(*f)
        f[5]['views'][0]['probeColumns768'] = [20, 30, 40, 50, 60]
        with self.assertRaises(ValueError): arc.validate_source(*f)

    def test_reviewed_native_windows_measure_enamel_under_lip_shadow(self):
        row = dict(id='native', rgb={'sha256': 'a'*64},
                   vision={'regions': {'outerLips': [[0, 0] for _ in range(14)]}})
        row['vision']['regions']['outerLips'][13] = [280, 420]
        row['vision']['regions']['outerLips'][7] = [480, 420]
        rgb = np.full((768, 768, 3), 125, dtype=np.uint8)
        rgb[423:425] = 32
        rgb[429:438] = 175
        rgb[438:] = 85
        windows = [[x, 434, 442] for x in [360, 370, 380, 390, 400]]
        edge = arc.measure_native_contacts(row, rgb, windows)
        self.assertEqual([p['nativePixel'] for p in edge['points']],
                         [[x, 437.5] for x in [360, 370, 380, 390, 400]])
        with self.assertRaisesRegex(ValueError, 'interior native enamel'):
            arc.measure_native_contacts(row, rgb, [[x, 431, 437] for x, _, _ in windows])
        f = self.fixture()
        f[6] = edge
        f[4]['rows'][0].update(edge=edge, nativeProbeWindows=windows)
        with self.assertRaisesRegex(ValueError, 'explicit review'):
            arc.validate_source(*f)
        f[5]['views'][0].update(nativeProbeWindows=windows, all5ObservedEnamelEdgesReviewed=True)
        arc.validate_source(*f)

    def test_wrong_native_or_review_cannot_be_reused(self):
        for slot, field, value in [(0, 'plate', 'lower'), (2, 'native', {'sha256': '0'*64}),
                (2, 'generation', {'sha256': '0'*64}), (2, 'region', {'sha256': '0'*64}),
                (3, 'sourceOnly', False), (5, 'sourceReport', {'sha256': '0'*64})]:
            f = self.fixture(); f[slot][field] = value
            with self.assertRaises(ValueError): arc.validate_source(*f)

    def test_unreviewed_or_changed_contacts_are_rejected(self):
        f = self.fixture(); f[5]['views'][0]['all5NativeContactLocationsVisuallyReviewed'] = False
        with self.assertRaises(ValueError): arc.validate_source(*f)
        f = self.fixture(); f[4]['rows'][0]['edge'] = {'points': [9]*5}
        with self.assertRaises(ValueError): arc.validate_source(*f)
        f = self.fixture(); f[7] = f[7].copy(); f[7][0, 1] += .001
        with self.assertRaises(ValueError): arc.validate_source(*f)

    def test_boundary_domain_is_observed_not_extended(self):
        for curve in [[[10, 20], [10, 30]], [[-1, 20], [90, 20]], [[10, 20], [100, 20]]]:
            f = self.fixture(); f[2]['curve'] = curve
            with self.assertRaises(ValueError): arc.validate_source(*f)

    def test_partition_preserves_all_measured_incisal_contacts(self):
        boundary = np.array([[-.4, .03], [0, .08], [.4, .03]])
        points = self.fixture()[7]
        arc.validate_chart(boundary, points, [-.5, -.2, .5, .5])
        bad = boundary.copy(); bad[1, 1] = .02
        with self.assertRaisesRegex(ValueError, 'cuts'): arc.validate_chart(bad, points, [-.5, -.2, .5, .5])
        bad = points.copy(); bad[0, 0] = -.45
        with self.assertRaisesRegex(ValueError, 'cuts'): arc.validate_chart(boundary, bad, [-.5, -.2, .5, .5])


if __name__ == '__main__':
    unittest.main()
