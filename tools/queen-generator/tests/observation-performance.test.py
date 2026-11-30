"""Offline invariants for resident FLUX routing and authenticated reference reuse."""
import copy
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'lib/portrait-authoring/python'))
from flux_resident import ResidentFlux
import measure_bank as measure


class ResidentTests(unittest.TestCase):
    def test_alternating_modes_keep_one_weight_and_cache_identity(self):
        calls = []

        class Edit:
            def __init__(self, **kwargs):
                calls.append(('load', kwargs))
                self.transformer, self.prompt_cache, self.compiled_predict_cache = object(), {}, {}

            def _encode_prompt_pair(self, prompt):
                self.prompt_cache.setdefault(prompt, object())
                return self.prompt_cache[prompt]

            def generate_image(self, **kwargs):
                return ('edit', self.transformer, self._encode_prompt_pair(kwargs['prompt']), kwargs)

        class Inpaint:
            def __init__(self, **kwargs):
                raise AssertionError('A second model must never be allocated')

            def generate_image(self, **kwargs):
                return ('inpaint', self.transformer, self._encode_prompt_pair(kwargs['prompt']), kwargs)

        flux = ResidentFlux('/immutable/model', edit_type=Edit, inpaint_type=Inpaint, model_config='4b')
        arguments = dict(seed=86, prompt='same text', width=768, height=768, num_inference_steps=4,
                         guidance=1, scheduler='flow_match_euler_discrete', canvas_policy='source-aspect')
        outcomes = [flux.generate_image(masked=mask, **arguments) for mask in (False, True, False, True)]
        self.assertEqual(len(calls), 1)
        self.assertEqual([x[0] for x in outcomes], ['edit', 'inpaint', 'edit', 'inpaint'])
        self.assertTrue(all(x[1] is outcomes[0][1] and x[2] is outcomes[0][2] for x in outcomes))
        self.assertTrue(all(x[3] == arguments for x in outcomes))


class ReferenceTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        for name in ('image', 'vision', 'model', 'vision-bin'):
            (self.root / name).write_bytes(name.encode())
        self.model, self.vision = self.root / 'model', self.root / 'vision-bin'
        self.reference = dict(id='front-neutral-closed', width=0, opening=0, reference=True,
                              rgb=measure.record(self.root / 'image'))
        self.row = dict(**self.reference, landmarks=[[.1, .2, .3]] * 478, angles=dict(yaw=0, pitch=0, roll=0),
                        mouth=dict(centralOpeningPx=0), vision=measure.record(self.root / 'vision'))
        self.data = dict(schema='queen.native-mouth-grid.measurements.v1', measureHelper=measure.record(measure.__file__),
                         model=measure.record(self.model), visionBinary=measure.record(self.vision),
                         mediapipeVersion='0.10.21', rows=[self.row])
        self.file = self.root / 'measurements.json'
        self.seal()

    def tearDown(self):
        self.temp.cleanup()

    def seal(self):
        self.file.write_text(json.dumps(self.data))
        self.sha = measure.sha(self.file)

    def reuse(self, **overrides):
        return measure.reference_measurement(self.file, self.sha, overrides.get('reference', self.reference), self.model, self.vision)

    def test_exact_reference_reuses_exact_geometry_and_vision(self):
        self.assertEqual(self.reuse(), self.row)

    def test_changed_decision_or_vision_is_rejected(self):
        self.file.write_text('{}')
        with self.assertRaisesRegex(ValueError, 'evidence changed'):
            self.reuse()
        self.seal()
        (self.root / 'vision').write_bytes(b'tampered')
        with self.assertRaisesRegex(ValueError, 'Vision evidence changed'):
            self.reuse()

    def test_changed_source_model_executable_or_code_is_rejected(self):
        for key in ('model', 'visionBinary', 'measureHelper'):
            old = copy.deepcopy(self.data)
            self.data[key]['sha256'] = 'changed'
            self.seal()
            with self.assertRaisesRegex(ValueError, 'recipe changed'):
                self.reuse()
            self.data = old
        self.seal()
        changed = dict(self.reference, rgb={**self.reference['rgb'], 'sha256': 'other-source'})
        with self.assertRaisesRegex(ValueError, 'identity changed'):
            self.reuse(reference=changed)

    def test_candidate_cannot_replace_reference(self):
        self.data['rows'][0]['reference'] = False
        self.seal()
        with self.assertRaisesRegex(ValueError, 'identity changed'):
            self.reuse()

    def test_missing_cache_still_measures_normally(self):
        self.assertIsNone(measure.reference_measurement(None, None, self.reference, self.model, self.vision))
        with self.assertRaisesRegex(ValueError, 'required together'):
            measure.reference_measurement(self.file, None, self.reference, self.model, self.vision)


if __name__ == '__main__':
    unittest.main()
