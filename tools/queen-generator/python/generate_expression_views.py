"""Offline expression photographs from the original crop or a native head view.

Head observations are immutable RGB photographs, never warped guides. A native
head reference must have a verified original-photo-only FLUX receipt. Expression
coordinates are requested endpoints, not measured expression amplitudes.
"""

import argparse
import json
import re
import time
from datetime import datetime, timezone
from importlib.metadata import version
from pathlib import Path

import generate_flux_views as fixed
import photographic_backend as backend
from generate_raw_photo_views import fingerprint, quarantine_unreceipted, save_native_frame

SCHEMA = "queen.face.expression-input.v1"
CHANNELS = {"jawOpen", "mouthWidth", "blink", "brow"}


def read_json(file):
    path = Path(file)
    if path.is_symlink() or path.suffix.lower() != ".json" or path.resolve().suffix.lower() != ".json":
        raise ValueError("Unlinked JSON provenance required")
    return json.loads(path.read_text())


def photo(ref, size):
    from PIL import Image
    path = Path(ref["path"])
    if path.is_symlink() or path.suffix.lower() != ".png" or path.resolve().suffix.lower() != ".png":
        raise ValueError("Unlinked lossless photograph PNG required; packs forbidden")
    if fixed.sha256(path) != ref["sha256"]:
        raise ValueError("Photograph hash changed")
    with Image.open(path) as image:
        if image.size != (size, size) or image.mode != "RGB":
            raise ValueError("Native RGB photograph dimensions differ")
        image.verify()
    return path


def validate_manifest(manifest):
    if set(manifest) != {"schema", "rootPhoto", "frames"} or manifest["schema"] != SCHEMA:
        raise ValueError("Explicit expression photograph manifest required")
    root = manifest["rootPhoto"]
    if set(root) != {"path", "sha256"}:
        raise ValueError("Original photograph path and SHA-256 required")
    photo(root, 1024)
    if not isinstance(manifest["frames"], list) or not manifest["frames"]:
        raise ValueError("Explicit expression requests required")
    ids = set()
    for row in manifest["frames"]:
        if set(row) != {"id", "input", "expression", "prompt"}:
            raise ValueError("Unexpected expression frame member")
        if not isinstance(row["id"], str) or not re.fullmatch(r"[a-z][a-z0-9-]{0,63}", row["id"]) or row["id"] in ids:
            raise ValueError("Unique expression identifier required")
        ids.add(row["id"])
        channels = row["expression"]
        if not isinstance(channels, dict) or not channels or not set(channels) <= CHANNELS:
            raise ValueError("Explicit supported expression channels required")
        if any(isinstance(v, bool) or not isinstance(v, (int, float)) or not -1 <= v <= 1 for v in channels.values()):
            raise ValueError("Finite normalized expression endpoints required")
        if not isinstance(row["prompt"], str) or not 1 <= len(row["prompt"].strip()) <= 4096:
            raise ValueError("Exact expression prompt required")
        ref = row["input"]
        if ref.get("role") == "original-photo":
            if ref != {**root, "role": "original-photo"}:
                raise ValueError("Original expression input differs from root photo")
            photo(ref, 1024)
        elif ref.get("role") == "native-head-observation":
            native_keys = {"role", "path", "sha256", "receipt", "receiptSha256"}
            legacy_keys = {"nativeManifest", "nativeManifestSha256", "nativeScript", "nativeScriptSha256"}
            if set(ref) not in (native_keys, native_keys | legacy_keys):
                raise ValueError("Explicit native head receipt required")
            photo(ref, 768)
            if fixed.sha256(ref["receipt"]) != ref["receiptSha256"]:
                raise ValueError("Native head receipt hash changed")
            receipt = read_json(ref["receipt"])
            if receipt.get("status") != "complete" or receipt.get("rawPhotoOnly") is not True or receipt.get("posedGuideUsed") is not False or receipt.get("targetPackUsed") is not False:
                raise ValueError("Head reference must derive only from the original photo")
            expected = {"model": fixed.MODEL_REPO, "revision": fixed.MODEL_REVISION,
                        "mlxGen": fixed.MODEL_PACKAGE_VERSION, "steps": 4, "guidance": 1.0,
                        "seed": 86, "inputMode": "original-photo-only"}
            if receipt.get("schema") == "queen.head.raw-photo-generation.v1":
                if set(ref) != native_keys or receipt.get("sourceSha256") != root["sha256"] or not backend.matches(receipt.get("recipe", {}), expected):
                    raise ValueError("Native head recipe differs from pinned FLUX recipe")
                matches = [f for f in receipt.get("frames", []) if f.get("sha256") == ref["sha256"] and f.get("sourceSha256") == root["sha256"]]
            elif receipt.get("schema") is None:
                # R92 native receipts stay verbatim. Verify their actual helper,
                # request manifest and one original input instead of rewriting
                # an old receipt to look like a current inference run.
                if set(ref) != native_keys | legacy_keys:
                    raise ValueError("Legacy head reference needs its original manifest and helper")
                if fixed.sha256(ref["nativeManifest"]) != ref["nativeManifestSha256"] or ref["nativeManifestSha256"] != receipt.get("sourceManifestSha256") or fixed.sha256(ref["nativeScript"]) != ref["nativeScriptSha256"] or ref["nativeScriptSha256"] != receipt.get("scriptSha256"):
                    raise ValueError("Legacy native provenance changed")
                legacy = {"model": fixed.MODEL_REPO, "modelRevision": fixed.MODEL_REVISION,
                          "steps": 4, "guidance": 1.0, "seed": 86, "size": [768, 768]}
                if any(receipt.get(k) != v for k, v in legacy.items()):
                    raise ValueError("Legacy head recipe differs from pinned FLUX recipe")
                requests = read_json(ref["nativeManifest"]).get("rows", [])
                matches = [f for f in receipt.get("rows", []) if f.get("sha256") == ref["sha256"] and len(f.get("inputs", [])) == 1 and f["inputs"][0].get("sha256") == root["sha256"]]
                for frame in matches:
                    exact = [f for f in requests if f.get("id") == frame.get("id") and f.get("prompt") == frame.get("prompt") and f.get("inputs") == frame.get("inputs")]
                    if len(exact) != 1:
                        raise ValueError("Legacy native request is not uniquely bound")
            else:
                raise ValueError("Unsupported native head receipt")
            if len(matches) != 1:
                raise ValueError("Native head photograph not uniquely present in receipt")
        elif ref.get("role") == "native-neutral-observation":
            if set(ref) != {"role", "path", "sha256", "receipt", "receiptSha256"}:
                raise ValueError("Explicit native neutral correction receipt required")
            photo(ref, 768)
            if fixed.sha256(ref["receipt"]) != ref["receiptSha256"]:
                raise ValueError("Native neutral correction receipt changed")
            correction = read_json(ref["receipt"])
            recipe = correction.get("recipe", {})
            expected = {"model": fixed.MODEL_REPO, "revision": fixed.MODEL_REVISION,
                        "mlxGen": fixed.MODEL_PACKAGE_VERSION, "steps": 4,
                        "guidance": 1.0, "seed": 86, "size": [768, 768],
                        "inputMode": "source-native-expression-edit"}
            if (correction.get("schema") != "queen.face.expression-generation.v1"
                    or correction.get("status") != "complete"
                    or correction.get("posedGuideUsed") is not False
                    or correction.get("targetPackUsed") is not False
                    or correction.get("rootPhoto", {}).get("sha256") != root["sha256"]
                    or not backend.matches(recipe, expected)):
                raise ValueError("Pinned native neutral correction lineage required")
            matches = [f for f in correction.get("frames", []) if f.get("sha256") == ref["sha256"]]
            if len(matches) != 1:
                raise ValueError("Neutral photograph not uniquely present in receipt")
            frame = matches[0]
            channels = frame.get("expression", {})
            if (frame.get("input", {}).get("role") != "native-head-observation"
                    or not channels or not set(channels) <= {"blink", "jawOpen"}
                    or any(type(v) not in (int, float) or v != 0 for v in channels.values())):
                raise ValueError("Exactly one neutral-only correction of a raw native head is allowed")
            request = {k: frame[k] for k in ("id", "input", "expression", "prompt")}
            if frame.get("requestKey") != request_key(recipe, correction["rootPhoto"], request):
                raise ValueError("Neutral correction request binding changed")
            # Bounded to one correction: the parent must be the raw native head,
            # whose original-photo-only receipt is checked by the same validator.
            validate_manifest({"schema": SCHEMA, "rootPhoto": root, "frames": [request]})
        elif ref.get("role") == "native-acquired-observation":
            from native_acquisition import validate_reference
            validate_reference(ref,root)
        else:
            raise ValueError("Only original or native head photographs are accepted")
    return manifest["frames"]


def generation_recipe():
    return backend.selected_recipe({"model": fixed.MODEL_REPO, "revision": fixed.MODEL_REVISION,
            "mlxGen": fixed.MODEL_PACKAGE_VERSION, "steps": 4, "guidance": 1.0,
            "seed": 86, "size": [768, 768], "inputMode": "source-native-expression-edit",
            "helperSha256": fixed.sha256(__file__), "fixedHelperSha256": fixed.sha256(fixed.__file__),
            "scheduler": "flow_match_euler_discrete", "canvasPolicy": "source-aspect"})


def request_key(recipe, root, row):
    return fingerprint({"recipe": recipe, "rootPhoto": root, "request": row})


def cached_frames(output, recipe, manifest):
    report = read_json(output / "receipt.json")
    if report.get("recipe") != recipe or report.get("rootPhoto") != manifest["rootPhoto"]:
        raise ValueError("Cached expression recipe or source differs")
    requests = {row["id"]: row for row in manifest["frames"]}
    seen = {}
    for row in report.get("frames", []):
        request = requests.get(row.get("id"))
        if request is None or row["id"] in seen or any(row.get(k) != v for k, v in request.items()) or row.get("requestKey") != request_key(recipe, manifest["rootPhoto"], request):
            raise ValueError("Cached expression request differs")
        file = output / (row["id"] + ".png")
        if file.is_symlink() or Path(row.get("rgb", "")).absolute() != file.absolute() or fixed.sha256(file) != row.get("sha256"):
            raise ValueError("Cached expression image changed")
        seen[row["id"]] = row
    return report, seen


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--resume", action="store_true")
    args = parser.parse_args()
    manifest = read_json(args.manifest)
    frames = validate_manifest(manifest)
    recipe = generation_recipe()
    backend.validate_runtime(recipe)
    report, cached = None, {}
    if args.output.exists():
        if not args.resume or args.output.is_symlink():
            raise ValueError("Existing expression output needs verified resume")
        report, cached = cached_frames(args.output, recipe, manifest)
    pending = [row for row in frames if row["id"] not in cached]
    if args.check or not pending:
        print(json.dumps({"status": "ready" if args.check else "cached", "frames": len(frames),
                          "cached": len(cached), "pending": len(pending), "inferenceRun": False}))
        return
    args.output.mkdir(mode=0o700, exist_ok=args.resume)
    quarantine_unreceipted([args.output / (row["id"] + ".png") for row in pending])

    started = time.perf_counter()
    report = report or {"schema": "queen.face.expression-generation.v1", "recipe": recipe,
        "rootPhoto": manifest["rootPhoto"], "frames": [], "posedGuideUsed": False,
        "targetPackUsed": False, "visualAccepted": False, "expressionCoordinatesAreMeasured": False}
    report.update(status="running", manifestSha256=fixed.sha256(args.manifest))
    report.pop("finishedUtc", None)
    fixed.write_json(args.output / "receipt.json", report)
    model = backend.load_model(recipe)
    for row in pending:
        validate_manifest(manifest)
        tick = time.perf_counter()
        file = args.output / (row["id"] + ".png")
        result = model.generate_image(seed=86, prompt=row["prompt"], image_paths=[Path(row["input"]["path"])],
            **backend.parameters(recipe))
        save_native_frame(result, file)
        report["frames"].append({**row, "rgb": str(file), "sha256": fixed.sha256(file),
            "requestKey": request_key(recipe, manifest["rootPhoto"], row),
            "seconds": time.perf_counter()-tick})
        fixed.write_json(args.output / "receipt.json", report)
        print(json.dumps({"id": row["id"], "seconds": report["frames"][-1]["seconds"]}), flush=True)
    report.update(status="complete", finishedUtc=datetime.now(timezone.utc).isoformat(),
                  lastRunSeconds=time.perf_counter()-started)
    fixed.write_json(args.output / "receipt.json", report)


if __name__ == "__main__":
    main()
