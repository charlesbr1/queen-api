import fcntl
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from PIL import Image

spec = importlib.util.spec_from_file_location("dental_crop", Path(__file__).parents[1] / "lib/portrait-authoring/python/dental_crop.py")
crop = importlib.util.module_from_spec(spec)
spec.loader.exec_module(crop)


def points(x=300, y=400, width=100, height=40):
    # A closed measured contour with 20 points and known extrema.
    return [[x + width * i / 9, y] for i in range(10)] + [[x + width * i / 9, y + height] for i in reversed(range(10))]


class DentalCrop(unittest.TestCase):
    def test_square_is_derived_from_lips_without_changing_aspect(self):
        self.assertEqual(crop.crop_box(points(), 768, 768), [275, 345, 425, 495])
        self.assertEqual(crop.crop_box(points(x=330, y=410), 768, 768), [305, 355, 455, 505])

    def test_bad_or_clipped_measurements_are_refused(self):
        for p in [points(x=1), points(width=10), points()[:19], points(y=-1), [[float("nan"), 1]] * 20]:
            with self.assertRaises(ValueError):
                crop.crop_box(p, 768, 768)

    def fixture(self, root):
        image = root / "source.png"
        Image.new("RGB", (768, 768), (140, 110, 100)).save(image)
        measurement = root / "measurements.json"
        row = dict(id="observed-open", reference=False, rgb=crop.record(image), mouth=dict(outer20=dict(points=points())))
        measurement.write_text(json.dumps(dict(rows=[row])))
        return measurement, image

    def test_preparation_preserves_source_and_discloses_derived_input(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve(); measurement, image = self.fixture(root); before = image.read_bytes()
            result = crop.prepare(measurement, "observed-open", root / "prepared")
            self.assertEqual(image.read_bytes(), before)
            self.assertEqual(result["cropBox"], [275, 345, 425, 495])
            self.assertFalse(result["newInference"])
            self.assertFalse(result["rawPhotoOnly"])
            self.assertFalse(result["visualAccepted"])
            with Image.open(result["reference"]["path"]) as reference:
                self.assertEqual(reference.size, (768, 768))
            with self.assertRaises(FileExistsError):
                crop.prepare(measurement, "observed-open", root / "prepared")

    def test_changed_source_or_ambiguous_row_cannot_enter_preparation(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve(); measurement, image = self.fixture(root)
            rows = json.loads(measurement.read_text())
            rows["rows"] *= 2; measurement.write_text(json.dumps(rows))
            with self.assertRaisesRegex(ValueError, "One explicit"):
                crop.prepare(measurement, "observed-open", root / "prepared")
            rows["rows"] = rows["rows"][:1]; measurement.write_text(json.dumps(rows))
            Image.new("RGB", (768, 768)).save(image)
            with self.assertRaisesRegex(ValueError, "evidence changed"):
                crop.prepare(measurement, "observed-open", root / "prepared")
            self.assertFalse((root / "prepared").exists())

    def priority(self, root, status="running-recovery"):
        oral = root / "portrait/oral"; oral.mkdir(parents=True)
        (oral / ".observation.lock").touch()
        qualification = root / "qualification.json"
        qualification.write_text(json.dumps(dict(status=status, portrait=str(oral.parent), archiveCompiled=status == "compiled-awaiting-CUA-V1-review", finishedAt="2026-10-22T00:00:00Z")))
        return qualification, oral

    def test_running_failed_and_paused_priority_never_grant_inference(self):
        for status in ["running-recovery", "failed", "interrupted", "paused"]:
            with tempfile.TemporaryDirectory() as temp:
                qualification, oral = self.priority(Path(temp).resolve(), status)
                with self.assertRaisesRegex(RuntimeError, "not complete"):
                    with crop.completed_priority_guard(qualification, oral):
                        self.fail("Must never enter inference")

    def test_completed_state_is_insufficient_while_worker_owns_lock(self):
        with tempfile.TemporaryDirectory() as temp:
            qualification, oral = self.priority(Path(temp).resolve(), "compiled-awaiting-CUA-V1-review")
            with (oral / ".observation.lock").open("r+") as owned:
                fcntl.flock(owned, fcntl.LOCK_EX | fcntl.LOCK_NB)
                with self.assertRaisesRegex(RuntimeError, "owns its lock"):
                    with crop.completed_priority_guard(qualification, oral):
                        self.fail("Must never enter inference")
            with crop.completed_priority_guard(qualification, oral) as receipt:
                self.assertEqual(receipt, crop.record(qualification))
                with (oral / ".observation.lock").open("r+") as contender:
                    with self.assertRaises(BlockingIOError):
                        fcntl.flock(contender, fcntl.LOCK_EX | fcntl.LOCK_NB)

    def test_unrelated_priority_lock_is_refused(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve(); qualification, oral = self.priority(root, "compiled-awaiting-CUA-V1-review")
            with self.assertRaisesRegex(ValueError, "root differs"):
                with crop.completed_priority_guard(qualification, root / "elsewhere"):
                    self.fail("Must never enter inference")


    def test_explicit_prompt_is_exact_and_bounded_before_any_output(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve(); measurement, image = self.fixture(root)
            for prompt in ["", " " * 20, "x" * 4097, None]:
                with self.assertRaisesRegex(ValueError, "Bounded exact"):
                    crop.prepare(measurement, "observed-open", root / "invalid", prompt=prompt)
                self.assertFalse((root / "invalid").exists())
            result = crop.prepare(measurement, "observed-open", root / "prepared", prompt="Replace the lower teeth.")
            self.assertEqual(Path(result["prompt"]["path"]).read_text(), "Replace the lower teeth.\n")
            self.assertEqual(result["prompt"], crop.record(result["prompt"]["path"]))

    def test_only_explicit_authenticated_pause_releases_priority(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve(); qualification, oral = self.priority(root, "interrupted")
            state = json.loads(qualification.read_text())
            state.update(executionId="owned-trial", stopReason="explicit-stop", frozenInventoryVerifiedAtClosure=True)
            qualification.write_text(json.dumps(state))
            file = root / "release.json"
            release = dict(schema="queen.priority-pause-release.v1", action="run-dental-crop-after-preserved-pause",
                           priorityExecutionId="owned-trial", qualification=crop.record(qualification), explicitUserRequest=True)
            file.write_text(json.dumps(release)); bound = crop.record(file)
            with crop.completed_priority_guard(qualification, oral, pause_authorization=bound):
                pass
            release["priorityExecutionId"] = "another-trial"; file.write_text(json.dumps(release))
            with self.assertRaisesRegex(ValueError, "evidence differs"):
                with crop.completed_priority_guard(qualification, oral, pause_authorization=crop.record(file)):
                    self.fail("Must reject unrelated pause")
            with self.assertRaisesRegex(ValueError, "evidence changed"):
                with crop.completed_priority_guard(qualification, oral, pause_authorization=bound):
                    self.fail("Must reject altered authorization")

    def test_pause_authorization_cannot_release_a_running_priority(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve(); qualification, oral = self.priority(root)
            state = json.loads(qualification.read_text()); state["executionId"] = "owned-trial"
            qualification.write_text(json.dumps(state)); file = root / "release.json"
            file.write_text(json.dumps(dict(schema="queen.priority-pause-release.v1",
                action="run-dental-crop-after-preserved-pause", priorityExecutionId="owned-trial",
                qualification=crop.record(qualification), explicitUserRequest=True)))
            with self.assertRaisesRegex(ValueError, "evidence differs"):
                with crop.completed_priority_guard(qualification, oral, pause_authorization=crop.record(file)):
                    self.fail("Must reject active trial even with a request")

if __name__ == "__main__":
    unittest.main()
