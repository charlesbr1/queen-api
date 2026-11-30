"""Offline FLUX.2 Klein reconstruction of prepared gray 2D pose guides.

One cached local model instance serves a Cartesian grid or explicit pose nodes. Each
view uses one guide; the target source photo influences that guide upstream.
The output remains an RGB image until independent matting produces RGBA.
"""

import argparse
import hashlib
import json
import math
import os
import time
from datetime import datetime, timezone
from importlib.metadata import version
from pathlib import Path

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["HF_DATASETS_OFFLINE"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"


MODEL_REPO = "AbstractFramework/flux.2-klein-4b-4bit"
MODEL_REVISION = "4540c0084d0bcfdd29b19a2b0f62c77bef18f5bd"
MODEL_PACKAGE_VERSION = "0.38.0"
PROMPT = ("Create a photorealistic studio portrait of the same woman in the first image. "
          "Follow the image's exact head angle, facial proportions, hairstyle and expression. "
          "Restore realistic hair strands, ear, jaw and neck. Keep a uniform neutral medium "
          "gray background and natural soft lighting. No clothes, jewelry, text, or extra objects.")


def sha256(file):
    return hashlib.sha256(Path(file).read_bytes()).hexdigest()


def write_json(file, value):
    temp = file.with_suffix(file.suffix + ".tmp")
    temp.write_text(json.dumps(value, indent=2) + "\n")
    temp.replace(file)


def cached_model_snapshot():
    from huggingface_hub.constants import HF_HUB_CACHE

    cache_name = "models--" + MODEL_REPO.replace("/", "--")
    root = Path(HF_HUB_CACHE) / cache_name / "snapshots" / MODEL_REVISION
    for component in ("transformer", "text_encoder", "vae"):
        if not any((root / component).glob("*.safetensors")):
            raise FileNotFoundError(f"Missing locally cached FLUX weights: {root / component}")
    if not (root / "tokenizer/tokenizer.json").is_file():
        raise FileNotFoundError(f"Missing locally cached FLUX tokenizer: {root}")
    return root


def validate_frames(manifest):
    """A pose tree can contain sparse nodes; never invent Cartesian corners."""
    frames = manifest.get("frames")
    if not isinstance(frames, list) or not frames:
        raise ValueError("Expected nonempty pose observations")
    poses = []
    for frame in frames:
        pose = (frame.get("yaw"), frame.get("pitch"))
        if any(isinstance(v, bool) or not isinstance(v, (int, float)) or
               not math.isfinite(v) or abs(v) > 30 for v in pose):
            raise ValueError("Pose nodes require finite yaw/pitch within ±30 degrees")
        poses.append(pose)
    if len(set(poses)) != len(poses):
        raise ValueError("Duplicate pose observations")
    sampling = manifest.get("sampling", "cartesian")
    if sampling == "cartesian":
        if not isinstance(manifest.get("yaw"), list) or not isinstance(manifest.get("pitch"), list):
            raise ValueError("Cartesian sampling requires yaw and pitch axes")
        if poses != [(y, p) for p in manifest["pitch"] for y in manifest["yaw"]]:
            raise ValueError("Frames must be the complete pitch-major Cartesian grid")
    elif sampling != "nodes":
        raise ValueError("Sampling must be cartesian or nodes")
    return frames


def generation_recipe():
    return {"model": MODEL_REPO, "revision": MODEL_REVISION,
            "mlxGen": MODEL_PACKAGE_VERSION, "steps": 4, "guidance": 1.0,
            "seed": 86, "prompt": PROMPT, "size": [768, 768],
            "helperSha256": sha256(__file__),
            "scheduler": "flow_match_euler_discrete", "canvasPolicy": "source-aspect"}


def cached_frames(output, recipe, frames):
    """Resume only proven identical recipes and immutable source/target bytes."""
    receipt = output / "receipt.json"
    if not receipt.is_file():
        raise ValueError("Cannot resume an output directory without its receipt")
    report = json.loads(receipt.read_text())
    if report.get("recipe") != recipe:
        raise ValueError("Cached FLUX recipe differs; use a new output directory")
    requested = {(f["yaw"], f["pitch"]): f for f in frames}
    seen = {}
    for row in report.get("frames", []):
        pose = (row["yaw"], row["pitch"])
        source = requested.get(pose)
        if source is None or pose in seen or row.get("guideSha256") != source["sha256"]:
            raise ValueError("Cached FLUX observation does not match the requested guide")
        name = f"yaw{pose[0]:g}-pitch{pose[1]:g}.png"
        file = output / name
        if sha256(file) != row["sha256"]:
            raise ValueError("Cached FLUX image is missing or changed")
        seen[pose] = row
    return report, seen


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--resume", action="store_true",
                        help="Reuse only observations with matching recipe, guide and image hashes")
    args = parser.parse_args()
    from PIL import Image

    if args.manifest.suffix.lower() != '.json' or args.manifest.resolve().suffix.lower() != '.json':
        raise ValueError('JSON guide manifest required; target packs forbidden')
    manifest = json.loads(args.manifest.read_text())
    frames = validate_frames(manifest)
    for frame in frames:
        guide = Path(frame["guide"])
        if guide.suffix.lower() != ".png" or guide.resolve().suffix.lower() != ".png":
            raise ValueError("Lossless PNG guides required; target packs forbidden")
        with Image.open(guide) as image:
            if image.size != (1024, 1024):
                raise ValueError("FLUX guide must be 1024x1024")
            image.verify()
        if sha256(frame["guide"]) != frame["sha256"]:
            raise ValueError("Guide hash changed after preparation")
    if version("mlx-gen") != MODEL_PACKAGE_VERSION:
        raise RuntimeError("Pinned mlx-gen 0.38.0 is required")
    snapshot = cached_model_snapshot()
    recipe = generation_recipe()
    report, cached = None, {}
    if args.output.exists():
        if not args.resume:
            raise ValueError("Output directory exists; use --resume for a verified cache")
        report, cached = cached_frames(args.output, recipe, frames)
    pending = [f for f in frames if (f["yaw"], f["pitch"]) not in cached]
    if args.check:
        print(json.dumps({"status": "ready", "frames": len(frames),
                          "cached": len(cached), "pending": len(pending), "model": str(snapshot)}))
        return
    args.output.mkdir(exist_ok=args.resume)
    if not pending:
        print(json.dumps({"status": "cached", "frames": len(cached), "inferenceSeconds": 0}))
        return
    from mflux.models.common.config import ModelConfig
    from mflux.models.flux2.variants import Flux2KleinEdit


    started = time.perf_counter()
    model = Flux2KleinEdit(model_config=ModelConfig.flux2_klein_4b(),
                           model_path=str(snapshot), quantize=None)
    report = report or {"scope": "local source-photo novel views; no target reference used",
              "startedUtc": datetime.now(timezone.utc).isoformat(),
              "recipe": recipe,
              "model": MODEL_REPO, "revision": MODEL_REVISION,
              "mlxGen": MODEL_PACKAGE_VERSION, "steps": 4,
              "guidance": 1.0, "seed": 86, "prompt": PROMPT,
              "frames": []}
    report["status"] = "running"
    report.pop("finishedUtc", None)
    write_json(args.output / "receipt.json", report)
    for row in pending:
        name = f"yaw{row['yaw']:g}-pitch{row['pitch']:g}.png"
        output = args.output / name
        tick = time.perf_counter()
        generated = model.generate_image(
            seed=86, prompt=PROMPT, image_paths=[Path(row["guide"])],
            num_inference_steps=4, width=768, height=768, guidance=1.0,
            scheduler="flow_match_euler_discrete", canvas_policy="source-aspect")
        generated.save(path=output, overwrite=False)

        record = {"yaw": row["yaw"], "pitch": row["pitch"],
                  "rgb": str(output), "sha256": sha256(output),
                  "guideSha256": row["sha256"],
                  "seconds": round(time.perf_counter()-tick, 3)}
        report["frames"].append(record)
        write_json(args.output / "receipt.json", report)
        print(f"FLUX {name}: {record['seconds']:.1f}s", flush=True)
    report["lastRunSeconds"] = round(time.perf_counter()-started, 3)
    report["wallSeconds"] = round(float(report.get("wallSeconds", 0)) + report["lastRunSeconds"], 3)
    report["status"] = "complete"
    report["finishedUtc"] = datetime.now(timezone.utc).isoformat()
    write_json(args.output / "receipt.json", report)


if __name__ == "__main__":
    main()
