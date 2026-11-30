import sys
import unittest
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import flux3_mlx_backend as backend

class NativeMLXContract(unittest.TestCase):
    def recipe(self, bits=4):
        with patch.object(backend, 'descriptor', return_value={}):
            return backend.generation_recipe({'path': '/unused'}, bits=bits)

    def test_precision_and_random_source_are_distinct(self):
        recipes = [self.recipe(bits) for bits in (4, 6, 8)]
        self.assertEqual([r['weightQuantization']['bits'] for r in recipes], [4, 6, 8])
        self.assertTrue(all(r['randomGenerator'] == 'mlx' for r in recipes))
        self.assertNotIn('diffusersCommit', recipes[0])
        for bits in (True, 3, 16, None):
            with self.assertRaises(ValueError): self.recipe(bits)

    def test_sampling_policy_tampering_is_rejected(self):
        recipe = self.recipe()
        for key, value in [('seed', True), ('steps', 4), ('device', 'mps'), ('maskMethod', 'local')]:
            with patch.object(backend, 'descriptor', return_value={}), self.assertRaises(ValueError):
                backend.validate_recipe({**recipe, key: value})
        for key, value in [('groupSize', 32), ('bits', 16), ('components', ['transformer'])]:
            changed = {**recipe, 'weightQuantization': {**recipe['weightQuantization'], key: value}}
            with patch.object(backend, 'descriptor', return_value={}), self.assertRaises(ValueError):
                backend.validate_recipe(changed)

    def test_explicit_dispatch_and_four_native_retry_slots(self):
        import photographic_backend as dispatch
        import generate_expression_views as expression
        sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'lib/portrait-authoring/python'))
        import oral_mask
        legacy = dict(inputMode='source-native-expression-edit', helperSha256='helper', fixedHelperSha256='fixed')
        bound = {'path': '/unused'}
        environment = dict(QUEEN_FLUX3_BACKEND='/unused', QUEEN_FLUX3_MLX_BITS='4',
                           QUEEN_FLUX3_WEIGHT_POLICY='mlx-affine-group64-v1')
        with patch.dict('os.environ', environment, clear=True), patch.object(backend, 'descriptor', return_value={}), \
             patch.object(dispatch.flux3_backend, 'record', side_effect=lambda p: bound if str(p)=='/unused' else backend.record(p)):
            recipe = dispatch.selected_recipe(legacy)
            self.assertEqual(recipe['backend'], backend.CORE['backend'])
            self.assertEqual(recipe['helperSha256'], 'helper')
            for slot, seed in enumerate(backend.SEEDS):
                retry = oral_mask.recipe_for(recipe, {'kind': 'floor'}, slot)
                self.assertEqual(retry['seed'], seed)
                self.assertNotIn('maskMethod', retry)
            with self.assertRaises(ValueError): oral_mask.recipe_for(recipe, {'kind': 'floor'}, 4)
            q8 = backend.generation_recipe(bound, bits=8)
            self.assertNotEqual(expression.request_key(recipe, {}, {}), expression.request_key(q8, {}, {}))
            with patch.object(backend, 'ResidentFlux3MLX') as model:
                dispatch.load_model(recipe)
                model.assert_called_once_with(bound, bits=4)
        for changed in [{**environment, 'QUEEN_FLUX3_MLX_BITS': '16'},
                        {**environment, 'QUEEN_FLUX3_WEIGHT_POLICY': 'bfloat16'},
                        {'QUEEN_FLUX3_MLX_BITS': '4'}]:
            with patch.dict('os.environ', changed, clear=True), self.assertRaises(ValueError):
                dispatch.selected_recipe(legacy)

    def test_missing_none_valued_pin_still_rejected(self):
        recipe = self.recipe()
        del recipe['guidance']
        with self.assertRaises(ValueError): backend.validate_recipe(recipe)

    def test_missing_extra_or_wrong_weights_fail_before_quantization(self):
        expected = {'layer.weight': (64, 64), 'layer.bias': (64,)}
        backend.validate_shapes(expected, expected)
        for supplied in ({'layer.weight': (64, 64)}, {**expected, 'random': (1,)},
                         {**expected, 'layer.weight': (32, 64)}):
            with self.assertRaises(ValueError): backend.validate_shapes(expected, supplied)

    def test_only_known_derived_rotary_table_may_be_absent(self):
        learned = {'layers.0.weight': (64, 64)}
        expected = {**learned, 'rotary_emb.inv_freq': (64,)}
        rotary = dict(dim=128, base=5000000.0, scaling_factor=1.0)
        backend.validate_component_shapes('text_encoder', expected, learned, rotary)
        for supplied, config in [({}, rotary), (learned, {**rotary, 'base': 10000.0}),
                                  (expected, rotary)]:
            with self.assertRaises(ValueError):
                backend.validate_component_shapes('text_encoder', expected, supplied, config)
        with self.assertRaises(ValueError):
            backend.validate_component_shapes('transformer', expected, learned, rotary)

    def test_unpinned_backend_descriptor_rejected(self):
        import tempfile, json
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / 'backend.json'
            file.write_text(json.dumps(dict(schema='queen.flux3-mlx-backend.v1', model=backend.MODEL,
                 revision=backend.REVISION, mfluxCommit='floating-main', versions=backend.VERSIONS)))
            with self.assertRaises(ValueError): backend.descriptor(backend.record(file))

if __name__ == '__main__': unittest.main()
