"""Offline FLUX views from one immutable original head photograph.

Every frame receives the same original crop, with its own explicit prompt. No
generated neutral, warped facial guide or target pack is an inference input.
Pose coordinates are requests; this helper does not certify measured angles.
"""

import argparse
import hashlib
import json
import math
import re
import time
from datetime import datetime, timezone
from importlib.metadata import version
from pathlib import Path
from uuid import uuid4

import generate_flux_views as fixed
import photographic_backend as backend

SCHEMA = "queen.head.raw-photo-input.v1"


def fingerprint(value):
    encoded = json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(encoded.encode()).hexdigest()


def validate_manifest(manifest):
    if manifest.get("schema") != SCHEMA or manifest.get("source", {}).get("role") != "original-head-photo":
        raise ValueError("Explicit original head photograph provenance required")
    source = manifest["source"]
    if not isinstance(source.get("sha256"), str) or not re.fullmatch(r"[a-f0-9]{64}", source["sha256"]):
        raise ValueError("Original photograph SHA-256 required")
    image = Path(source.get("path", ""))
    if image.suffix.lower() != ".png" or image.resolve().suffix.lower() != ".png":
        raise ValueError("Original lossless PNG required; target packs forbidden")
    if fixed.sha256(image) != source["sha256"]:
        raise ValueError("Original photograph hash changed")
    from PIL import Image
    with Image.open(image) as photo:
        if photo.size != (1024, 1024) or photo.mode != "RGB":
            raise ValueError("Original RGB head crop must be 1024x1024")
        photo.verify()
    frames = manifest.get("frames")
    if not isinstance(frames, list) or not frames:
        raise ValueError("Explicit raw photograph requests required")
    ids, poses = set(), set()
    for row in frames:
        if set(row) != {"pointId", "yaw", "pitch", "prompt"}:
            raise ValueError("A raw frame contains only its ID, requested pose and prompt")
        node = row["pointId"]
        if isinstance(node, bool) or not isinstance(node, int) or not 0 <= node <= 16 or node in ids:
            raise ValueError("Unique native point IDs within 0..16 required")
        pose = (row["yaw"], row["pitch"])
        if any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) or abs(v) > 30 for v in pose) or pose in poses:
            raise ValueError("Unique finite requested poses within ±30 required")
        if not isinstance(row["prompt"], str) or not 1 <= len(row["prompt"].strip()) <= 4096:
            raise ValueError("Exact per-frame prompt required")
        ids.add(node)
        poses.add(pose)
    return image, frames


def generation_recipe():
    return backend.selected_recipe({"model": fixed.MODEL_REPO, "revision": fixed.MODEL_REVISION,
            "mlxGen": fixed.MODEL_PACKAGE_VERSION, "steps": 4, "guidance": 1.0,
            "seed": 86, "size": [768, 768], "inputMode": "original-photo-only",
            "helperSha256": fixed.sha256(__file__),
            "fixedHelperSha256": fixed.sha256(fixed.__file__),
            "scheduler": "flow_match_euler_discrete", "canvasPolicy": "source-aspect"})


def frame_key(recipe, source, frame):
    return fingerprint({"recipe": recipe, "sourceSha256": source["sha256"], "request": frame})


def filename(frame):
    return f"node{frame['pointId']}-yaw{frame['yaw']:g}-pitch{frame['pitch']:g}.png"


def quarantine_unreceipted(files):
    """Preserve crash leftovers only after every receipted frame is verified.

    A PNG alone proves no completed request. Never let mflux's collision
    renaming bind that orphan to a newly generated frame's receipt.
    """
    for file in files:
        if file.is_symlink():
            raise ValueError("Unreceipted image is linked")
        if not file.exists():
            continue
        if not file.is_file():
            raise ValueError("Unreceipted image is not a regular file")
        destination = file.with_name("interrupted-" + uuid4().hex + "-" + file.name)
        evidence = {"schema": "queen.native-orphan.v1", "reason": "image-without-verified-frame-receipt",
                    "originalPath": str(file), "quarantinedPath": str(destination),
                    "sha256": fixed.sha256(file), "bytes": file.stat().st_size}
        # Record intent before moving: even a second crash keeps the original
        # image or its explicitly named quarantine recoverable for inspection.
        fixed.write_json(destination.with_suffix(".json"), evidence)
        file.rename(destination)


def save_native_frame(result, file):
    saved = Path(result.save(path=file, overwrite=False))
    if saved.absolute() != file.absolute() or file.is_symlink():
        raise ValueError("Generated image did not use its exact requested output; no receipt recorded")


def cached_frames(output, recipe, source, frames):
    receipt = output / "receipt.json"
    report = json.loads(receipt.read_text())
    if report.get("recipe") != recipe or report.get("sourceSha256") != source["sha256"]:
        raise ValueError("Cached raw recipe or original photo differs; choose a fresh output")
    requested = {row["pointId"]: row for row in frames}
    seen = {}
    for row in report.get("frames", []):
        node = row["pointId"]
        request = requested.get(node)
        if request is None or node in seen or row.get("requestKey") != frame_key(recipe, source, request):
            raise ValueError("Cached prompt, requested pose or input differs")
        file = output / filename(request)
        if any(row.get(key) != value for key, value in request.items()) or row.get("sourceSha256") != source["sha256"] or Path(row.get("rgb", "")).absolute() != file.absolute():
            raise ValueError("Cached raw frame provenance differs")
        if file.is_symlink() or fixed.sha256(file) != row["sha256"]:
            raise ValueError("Cached raw image is changed or linked")
        seen[node] = row
    return report, seen


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--resume", action="store_true")
    args = parser.parse_args()
    if args.manifest.suffix.lower() != ".json" or args.manifest.resolve().suffix.lower() != ".json":
        raise ValueError("JSON raw request manifest required")
    manifest = json.loads(args.manifest.read_text())
    image, frames = validate_manifest(manifest)
    source = manifest["source"]
    recipe = generation_recipe()
    backend.validate_runtime(recipe)
    report, cached = None, {}
    if args.output.exists():
        if not args.resume or args.output.is_symlink():
            raise ValueError("Existing output needs explicit verified resume")
        report, cached = cached_frames(args.output, recipe, source, frames)
    pending = [row for row in frames if row["pointId"] not in cached]
    if args.check or not pending:
        print(json.dumps({"status": "ready" if args.check else "cached", "frames": len(frames),
                          "cached": len(cached), "pending": len(pending), "inferenceRun": False}))
        return
    args.output.mkdir(exist_ok=args.resume, mode=0o700)
    quarantine_unreceipted([args.output / filename(row) for row in pending])

    started = time.perf_counter()
    report = report or {"schema": "queen.head.raw-photo-generation.v1", "recipe": recipe,
                       "sourceSha256": source["sha256"], "inputPath": str(image), "frames": [],
                       "rawPhotoOnly": True, "posedGuideUsed": False, "targetPackUsed": False,
                       "visualAccepted": False, "requestedPoseIsMeasured": False}
    report.update(status="running", manifestSha256=fixed.sha256(args.manifest))
    report.pop("finishedUtc", None)
    fixed.write_json(args.output / "receipt.json", report)
    model = backend.load_model(recipe)
    for row in pending:
        # A changed original after preflight must never silently alter a frame.
        if fixed.sha256(image) != source["sha256"]:
            raise ValueError("Original photograph changed during generation")
        tick = time.perf_counter()
        file = args.output / filename(row)
        generated = model.generate_image(seed=86, prompt=row["prompt"], image_paths=[image],
            **backend.parameters(recipe))
        save_native_frame(generated, file)
        report["frames"].append({**row, "rgb": str(file), "sha256": fixed.sha256(file),
            "sourceSha256": source["sha256"], "requestKey": frame_key(recipe, source, row),
            "seconds": time.perf_counter()-tick})
        fixed.write_json(args.output / "receipt.json", report)
        print(json.dumps({"pointId": row["pointId"], "seconds": report["frames"][-1]["seconds"]}), flush=True)
    report.update(status="complete", finishedUtc=datetime.now(timezone.utc).isoformat(),
                  lastRunSeconds=time.perf_counter()-started)
    fixed.write_json(args.output / "receipt.json", report)


if __name__ == "__main__":
    main()
