"""Prepare a measured crop for a separate dental-photo experiment.

No inference, compositing, acceptance or production integration occurs here.
A crop is a derived photographic input, never an original-photo-only observation.
"""
import argparse
from contextlib import contextmanager
import fcntl
import hashlib
import json
import math
from pathlib import Path
import uuid

POLICY = "measured-mouth-context-square-v1"
# A dedicated material instruction. The explicit inter-row space is necessary:
# lip aperture alone does not prevent FLUX from closing the teeth. Output must
# still be measured; generated lips are never an implicit geometry donor.
PROMPT = (
    "Replace the lower teeth with a natural row of intact, evenly aligned lower "
    "front teeth. Keep the upper teeth, lips, mouth opening and lighting unchanged. "
    "The upper and lower rows remain apart, with the existing open space visible "
    "between them."
)


def record(path):
    path = Path(path).absolute()
    if any(p.is_symlink() for p in (path, *path.parents)):
        raise ValueError("Unlinked evidence required")
    data = path.read_bytes()
    return dict(path=str(path), sha256=hashlib.sha256(data).hexdigest(), bytes=len(data))


def verify(bound):
    actual = record(bound["path"])
    if actual["sha256"] != bound["sha256"] or ("bytes" in bound and actual["bytes"] != bound["bytes"]):
        raise ValueError("Photographic evidence changed")
    return actual


def crop_box(points, width, height):
    if len(points) != 20 or any(len(p) != 2 for p in points):
        raise ValueError("Twenty measured outer-lip points required")
    if any(not isinstance(v, (int, float)) or isinstance(v, bool) or not math.isfinite(v)
           for point in points for v in point):
        raise ValueError("Finite measured lip coordinates required")
    xs, ys = zip(*points)
    if min(xs) < 0 or min(ys) < 0 or max(xs) >= width or max(ys) >= height:
        raise ValueError("Lip measurement outside photograph")
    mouth_width, mouth_height = max(xs) - min(xs), max(ys) - min(ys)
    if mouth_width < 24 or mouth_height < 4:
        raise ValueError("Insufficient measured mouth extent")
    # Context is proportional to measured lips, not a subject-specific offset.
    side = math.ceil(1.5 * max(mouth_width, mouth_height))
    x = math.floor((min(xs) + max(xs) - side) / 2)
    y = math.floor((min(ys) + max(ys) - side) / 2)
    if x < 0 or y < 0 or x + side > width or y + side > height:
        raise ValueError("Measured context would be clipped; no padding or shifted crop")
    return [x, y, x + side, y + side]


def prepare(measurement, row_id, output, *, prompt=PROMPT, seed=86, cached_source=True, autonomous=False):
    from PIL import Image
    if type(seed) is not int or seed not in (86,42) or type(cached_source) is not bool or type(autonomous) is not bool:
        raise ValueError('Explicit bounded acquisition provenance required')
    if not isinstance(prompt, str) or not 1 <= len(prompt.strip()) <= 4096:
        raise ValueError("Bounded exact experimental prompt required")
    prompt = prompt.strip()
    measurement = record(measurement)
    rows = json.loads(Path(measurement["path"]).read_text())["rows"]
    rows = [row for row in rows if row["id"] == row_id and not row["reference"]]
    if len(rows) != 1:
        raise ValueError("One explicit non-reference observation required")
    row = rows[0]
    source = verify(row["rgb"])
    with Image.open(source["path"]) as image:
        if image.mode != "RGB" or image.size != (768, 768) or image.getexif().get(274, 1) != 1:
            raise ValueError("Unrotated 768px native RGB photograph required")
        box = crop_box(row["mouth"]["outer20"]["points"], *image.size)
        crop = image.crop(box)
        output = Path(output).absolute()
        if any(p.is_symlink() for p in (output, *output.parents)):
            raise ValueError("Unlinked new output required")
        output.mkdir(parents=False, exist_ok=False)
        crop.save(output / "source-crop-native.png")
        crop.resize((768, 768), Image.Resampling.LANCZOS).save(output / "reference.png")
    (output / "prompt.txt").write_text(prompt + "\n")
    result = dict(schema="queen.dental-crop-preparation.v1", preparationId=str(uuid.uuid4()),
                  policy=POLICY, status="prepared-not-launched", measurement=measurement,
                  source=source, rowId=row_id, sourceSize=[768, 768], cropBox=box,
                  resizedSize=[768, 768], scale=768 / crop.width,
                  resampling="lanczos", geometricWarp=False,
                  nativeCrop=record(output / "source-crop-native.png"),
                  reference=record(output / "reference.png"), prompt=record(output / "prompt.txt"),
                  maximumPhotographs=1, quantizationBits=4, seed=seed, steps=16,
                  newInference=False, rawPhotoOnly=False, cachedSourceUsed=cached_source,
                  fullAutonomyDemonstrated=False, acceptedArchiveUsed=False,
                  compositeCreated=False, visualAccepted=False, defaultEnabled=False, automaticAcquisition=autonomous)
    (output / "preparation.json").write_text(json.dumps(result, indent=2) + "\n")
    return result


@contextmanager
def completed_priority_guard(qualification, observation_root, *, pause_authorization=None):
    """Refuse concurrent work using the priority job's own state and worker lock.

    This is not a process/resource check and never stops or edits the priority
    job. The caller must retain this lock for the entire experimental inference.
    An explicit, authenticated pause can release the priority for a different
    experiment. A generic failure, interruption or forged pause never does.
    """
    qualification = Path(qualification)
    observation_root = Path(observation_root).absolute()
    def check():
        bound = record(qualification)
        state = json.loads(qualification.read_text())
        complete = (state.get("status") == "compiled-awaiting-CUA-V1-review"
                    and state.get("archiveCompiled") and state.get("finishedAt"))
        paused = False
        if pause_authorization is not None:
            release_record = verify(pause_authorization)
            release = json.loads(Path(release_record["path"]).read_text())
            paused = (release.get("schema") == "queen.priority-pause-release.v1"
                      and release.get("action") == "run-dental-crop-after-preserved-pause"
                      and release.get("priorityExecutionId") == state.get("executionId")
                      and release.get("qualification") == bound
                      and release.get("explicitUserRequest") is True
                      and state.get("status") == "interrupted"
                      and state.get("stopReason") == "explicit-stop"
                      and state.get("finishedAt")
                      and state.get("frozenInventoryVerifiedAtClosure") is True)
            if not paused:
                raise ValueError("Explicit preserved-pause evidence differs")
        if not complete and not paused:
            raise RuntimeError("Priority full trial is not complete or explicitly released; dental FLUX inference prohibited")
        if Path(state["portrait"]).absolute() / "oral" != observation_root:
            raise ValueError("Priority observation root differs")
        return bound
    check()
    lock_path = observation_root / ".observation.lock"
    if any(p.is_symlink() for p in (lock_path, *lock_path.parents)):
        raise ValueError("Unlinked priority worker lock required")
    with lock_path.open("r+") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise RuntimeError("Priority observation worker still owns its lock") from error
        try:
            yield check()
        finally:
            fcntl.flock(lock, fcntl.LOCK_UN)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--measurements", required=True)
    parser.add_argument("--row", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--prompt-file", type=Path, help="Exact experimental instruction; no prompt expansion")
    args = parser.parse_args()
    prompt = args.prompt_file.read_text() if args.prompt_file else PROMPT
    result = prepare(args.measurements, args.row, args.output, prompt=prompt)
    print(json.dumps({key: result[key] for key in ("status", "cropBox", "scale", "reference")}))
