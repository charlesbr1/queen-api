"""Qualification captions must preserve the requested source and oral role."""
import copy
import sys
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'lib/portrait-authoring/python'))
from retry_prompts import flux3_caption

class SimpleFloorCaption(unittest.TestCase):
    def setUp(self):
        self.job = {'kind': 'floor'}
        self.frame = {'id': 'native-open', 'input': {'path': '/reference.png', 'sha256': 'bound'},
                      'expression': {'jawOpen': 1, 'mouthWidth': 0},
                      'prompt': 'Legacy instruction with 42.09 percent aperture and tongue details.'}

    def test_short_caption_replaces_instructions_without_changing_source_or_role(self):
        original = copy.deepcopy(self.frame)
        changed = flux3_caption(self.job, self.frame, 0, style='simple-floor-v1')
        self.assertEqual(self.frame, original)
        self.assertEqual({k:v for k,v in changed.items() if k != 'prompt'},
                         {k:v for k,v in original.items() if k != 'prompt'})
        self.assertNotIn('42.09', changed['prompt'])
        self.assertNotIn('tongue', changed['prompt'])
        self.assertNotIn('canine', changed['prompt'])
        self.assertLess(len(changed['prompt']), 500)
        self.assertEqual(changed, flux3_caption(self.job, self.frame, 0, style='simple-floor-v1'))

    def test_gap_ablation_removes_only_the_predeclared_clause(self):
        for slot in range(4):
            baseline=flux3_caption(self.job,self.frame,slot,style='simple-floor-v1')
            changed=flux3_caption(self.job,self.frame,slot,style='simple-floor-no-gap-v1')
            self.assertEqual(changed,{**baseline,'prompt':baseline['prompt'].replace(', with a dark gap between the rows','')})
        with self.assertRaises(ValueError):
            flux3_caption({'kind':'grid'},self.frame,0,style='simple-floor-no-gap-v1')

    def test_closed_narrow_and_other_roles_cannot_be_silently_relabelled(self):
        for expression in ({'jawOpen': 0, 'mouthWidth': 0}, {'jawOpen': .5, 'mouthWidth': 0},
                           {'jawOpen': 1, 'mouthWidth': -1}):
            with self.subTest(expression=expression), self.assertRaises(ValueError):
                flux3_caption(self.job, {**self.frame, 'expression': expression}, 0, style='simple-floor-v1')
        with self.assertRaises(ValueError):
            flux3_caption({'kind': 'grid'}, self.frame, 0, style='simple-floor-v1')

    def test_unknown_styles_and_exhausted_slots_fail_closed(self):
        with self.assertRaises(ValueError):
            flux3_caption(self.job, self.frame, 0, style='invented')
        for slot in (-1, 4):
            with self.subTest(slot=slot), self.assertRaises(ValueError):
                flux3_caption(self.job, self.frame, slot, style='simple-floor-v1')

    def test_existing_diagnostic_path_remains_explicit_default(self):
        actual = flux3_caption(self.job, self.frame, 0)
        self.assertIn(self.frame['prompt'], actual['prompt'])
        self.assertEqual(actual, flux3_caption(self.job, self.frame, 0, style='diagnostic-v1'))

if __name__ == '__main__':
    unittest.main()
