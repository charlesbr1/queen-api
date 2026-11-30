import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import generate_expression_views as expressions
import generate_flux_views as fixed


class ExpressionPhotographTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.original = self.root / "original.png"
        self.native = self.root / "native.png"
        Image.new("RGB", (1024, 1024), (128, 128, 128)).save(self.original)
        Image.new("RGB", (768, 768), (100, 100, 100)).save(self.native)
        original = {"path": str(self.original), "sha256": fixed.sha256(self.original)}
        receipt = self.root / "head.json"
        receipt.write_text(json.dumps({"schema": "queen.head.raw-photo-generation.v1",
            "status": "complete", "sourceSha256": original["sha256"], "rawPhotoOnly": True,
            "posedGuideUsed": False, "targetPackUsed": False,
            "recipe": {"model": fixed.MODEL_REPO, "revision": fixed.MODEL_REVISION,
                "mlxGen": fixed.MODEL_PACKAGE_VERSION, "steps": 4, "guidance": 1.0,
                "seed": 86, "inputMode": "original-photo-only"},
            "frames": [{"sha256": fixed.sha256(self.native), "sourceSha256": original["sha256"]}]}))
        self.manifest = {"schema": expressions.SCHEMA, "rootPhoto": original, "frames": [
            {"id": "frontal-blink", "input": {**original, "role": "original-photo"},
             "expression": {"blink": 1}, "prompt": "Close both eyes."},
            {"id": "down-mouth", "input": {"role": "native-head-observation", "path": str(self.native),
                "sha256": fixed.sha256(self.native), "receipt": str(receipt), "receiptSha256": fixed.sha256(receipt)},
             "expression": {"jawOpen": 1}, "prompt": "Open the mouth, preserving the head pose."}]}

    def tearDown(self):
        self.temp.cleanup()

    def test_original_and_native_lineage_are_accepted_without_inference(self):
        self.assertEqual(len(expressions.validate_manifest(self.manifest)), 2)

    def test_warped_or_unproven_native_input_is_rejected(self):
        candidate = copy.deepcopy(self.manifest)
        candidate["frames"][1]["input"]["role"] = "warped-guide"
        with self.assertRaises(ValueError):
            expressions.validate_manifest(candidate)
        receipt = Path(self.manifest["frames"][1]["input"]["receipt"])
        record = json.loads(receipt.read_text())
        record["posedGuideUsed"] = True
        receipt.write_text(json.dumps(record))
        candidate = copy.deepcopy(self.manifest)
        candidate["frames"][1]["input"]["receiptSha256"] = fixed.sha256(receipt)
        with self.assertRaises(ValueError):
            expressions.validate_manifest(candidate)

    def test_native_changed_pixels_and_target_pack_are_rejected(self):
        Image.new("RGB", (768, 768), (101, 101, 101)).save(self.native)
        with self.assertRaises(ValueError):
            expressions.validate_manifest(self.manifest)
        candidate = copy.deepcopy(self.manifest)
        candidate["frames"][0]["input"]["path"] = str(self.root / "target.queen")
        with self.assertRaises(ValueError):
            expressions.validate_manifest(candidate)

    def test_one_neutral_correction_keeps_and_checks_its_raw_parent(self):
        corrected = self.root / 'corrected.png'
        Image.new('RGB', (768, 768), (102, 102, 102)).save(corrected)
        frame = copy.deepcopy(self.manifest['frames'][1])
        frame.update(id='neutral-view', expression={'blink': 0, 'jawOpen': 0}, prompt='Open eyes, close lips, preserve exact angle.')
        recipe = expressions.generation_recipe()
        report = dict(schema='queen.face.expression-generation.v1', status='complete',
                      posedGuideUsed=False, targetPackUsed=False, recipe=recipe,
                      rootPhoto=self.manifest['rootPhoto'], frames=[{
                          **frame, 'rgb': str(corrected), 'sha256': fixed.sha256(corrected),
                          'requestKey': expressions.request_key(recipe, self.manifest['rootPhoto'], frame)}])
        receipt = self.root / 'correction.json'
        def candidate(value):
            receipt.write_text(json.dumps(value))
            m = copy.deepcopy(self.manifest)
            m['frames'][1]['input'] = dict(role='native-neutral-observation', path=str(corrected),
                sha256=fixed.sha256(corrected), receipt=str(receipt), receiptSha256=fixed.sha256(receipt))
            return m
        self.assertEqual(len(expressions.validate_manifest(candidate(report))), 2)
        for change in ('nonneutral', 'recursive', 'root', 'request'):
            bad = copy.deepcopy(report)
            if change == 'nonneutral': bad['frames'][0]['expression']['jawOpen'] = 1
            if change == 'recursive': bad['frames'][0]['input']['role'] = 'native-neutral-observation'
            if change == 'root': bad['rootPhoto']['sha256'] = '0' * 64
            if change == 'request': bad['frames'][0]['prompt'] = 'Changed request'
            with self.assertRaises(ValueError): expressions.validate_manifest(candidate(bad))

    def test_resume_checks_prompt_and_output_pixels(self):
        out = self.root / "run"
        out.mkdir()
        recipe = expressions.generation_recipe()
        request = self.manifest["frames"][0]
        file = out / (request["id"] + ".png")
        file.write_bytes(self.native.read_bytes())
        report = {"recipe": recipe, "rootPhoto": self.manifest["rootPhoto"], "frames": [
            {**request, "rgb": str(file), "sha256": fixed.sha256(file),
             "requestKey": expressions.request_key(recipe, self.manifest["rootPhoto"], request)}]}
        (out / "receipt.json").write_text(json.dumps(report))
        self.assertEqual(len(expressions.cached_frames(out, recipe, self.manifest)[1]), 1)
        candidate = copy.deepcopy(self.manifest)
        candidate["frames"][0]["prompt"] = "Different instruction."
        with self.assertRaises(ValueError):
            expressions.cached_frames(out, recipe, candidate)
        file.write_bytes(b"changed")
        with self.assertRaises(ValueError):
            expressions.cached_frames(out, recipe, self.manifest)

    def test_legacy_head_preserves_and_verifies_its_original_provenance(self):
        candidate = copy.deepcopy(self.manifest)
        ref = candidate['frames'][1]['input']
        native_request = {'id': 'legacy-left', 'inputs': [candidate['rootPhoto']], 'prompt': 'Turn the same head slightly left.'}
        manifest = self.root / 'legacy-input.json'; manifest.write_text(json.dumps({'rows': [native_request]}))
        script = self.root / 'native-probe.py'; script.write_text('# Fixture representing the original recorded helper.\n')
        receipt = Path(ref['receipt'])
        receipt.write_text(json.dumps({'status': 'complete', 'rawPhotoOnly': True, 'posedGuideUsed': False, 'targetPackUsed': False,
            'sourceManifestSha256': fixed.sha256(manifest), 'scriptSha256': fixed.sha256(script),
            'model': fixed.MODEL_REPO, 'modelRevision': fixed.MODEL_REVISION, 'seed': 86, 'steps': 4, 'guidance': 1.0, 'size': [768, 768],
            'rows': [{**native_request, 'sha256': ref['sha256']}]}))
        ref.update(receiptSha256=fixed.sha256(receipt), nativeManifest=str(manifest), nativeManifestSha256=fixed.sha256(manifest),
                   nativeScript=str(script), nativeScriptSha256=fixed.sha256(script))
        self.assertEqual(len(expressions.validate_manifest(candidate)), 2)
        missing = copy.deepcopy(candidate); del missing['frames'][1]['input']['nativeScript']
        with self.assertRaises(ValueError): expressions.validate_manifest(missing)
        script.write_text('# Changed helper.\n')
        with self.assertRaises(ValueError): expressions.validate_manifest(candidate)


if __name__ == "__main__":
    unittest.main()
