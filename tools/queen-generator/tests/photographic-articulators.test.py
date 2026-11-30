import copy
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'lib/portrait-build/python'))
from photographic_articulators import checked_articulators, INPUT_KIND, ARTICULATOR_KIND


class PhotographicArticulators(unittest.TestCase):
    def fixture(self):
        grids = [dict(rows=[dict(width=w, opening=o, rgb=dict(sha256=format(a*9+i+1, '064x')))
            for i, (w, o) in enumerate((w, o) for w in [-1, 0, 1] for o in [0, .5, 1])]) for a in range(5)]
        row = dict(id='tip-open', reference=False, width=0, opening=1, rgb=dict(sha256='a'*64),
                   assistedEvidence=dict(toolOutput=dict(sha256='b'*64)))
        entry = dict(tile=3, parentTile=5, control='tongueTip', target=.65, gesture='apical-contact',
            sourceRgbSha256='a'*64, generationSha256='b'*64, evidenceSha256='c'*64,
            visibility=dict(upperTeeth=True, lowerTeeth=True, tongue=True, palate=False),
            observation=row, measurementSha256='d'*64)
        calibration = dict(photographicOral=dict(kind=INPUT_KIND, observations=[], articulators=dict(
            kind=ARTICULATOR_KIND, review=dict(path='review.json', sha256='c'*64), observations=[entry])))
        return calibration, grids, entry

    def test_explicit_new_photo_and_command_pass_without_mutating_normal_rows(self):
        cal, grids, entry = self.fixture(); previous = copy.deepcopy(grids)
        self.assertEqual(checked_articulators(cal, grids), [entry]); self.assertEqual(grids, previous)

    def test_rejects_open_or_foreign_angle_slots_and_closed_parent(self):
        for key, value in [('tile', 4), ('tile', 12), ('parentTile', 3), ('parentTile', 14)]:
            cal, grids, entry = self.fixture(); entry[key] = value
            with self.subTest(key=key, value=value), self.assertRaisesRegex(ValueError, 'closed slot'):
                checked_articulators(cal, grids)

    def test_rejects_duplicate_slot_and_photo(self):
        cal, grids, entry = self.fixture(); cal['photographicOral']['articulators']['observations'].append(copy.deepcopy(entry))
        with self.assertRaisesRegex(ValueError, 'closed slot'): checked_articulators(cal, grids)
        cal, grids, entry = self.fixture(); entry['sourceRgbSha256'] = grids[0]['rows'][5]['rgb']['sha256']; entry['observation']['rgb']['sha256'] = entry['sourceRgbSha256']
        with self.assertRaisesRegex(ValueError, 'Distinct articulation'): checked_articulators(cal, grids)

    def test_rejects_unsupported_pose_or_unseen_tongue(self):
        cal, grids, entry = self.fixture(); entry['observation']['opening'] = .5
        with self.assertRaisesRegex(ValueError, 'actual parent pose'): checked_articulators(cal, grids)
        cal, grids, entry = self.fixture(); entry['visibility']['tongue'] = False
        with self.assertRaisesRegex(ValueError, 'visible apical tongue'): checked_articulators(cal, grids)

    def test_target_is_bounded_command_never_nan_or_boolean(self):
        for value in [0, -1, 1.1, float('nan'), True]:
            cal, grids, entry = self.fixture(); entry['target'] = value
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, 'command'): checked_articulators(cal, grids)

    def test_generation_and_review_cannot_be_rebound(self):
        for key in ['generationSha256', 'evidenceSha256']:
            cal, grids, entry = self.fixture(); entry[key] = 'e'*64
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, 'evidence differs'): checked_articulators(cal, grids)

    def test_v1_does_not_require_articulators(self):
        self.assertEqual(checked_articulators(dict(photographicOral=dict(kind='photographic-oral-observation-inputs-v1')), []), [])


if __name__ == '__main__': unittest.main()
