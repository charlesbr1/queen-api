"""Build compact bidirectional DIS motion fields between adjacent FLUX views.

The output is raw little-endian int16, 1/16 source-image pixel per unit:
forward[128,128,2] followed by backward[128,128,2]. The .queen builder
compresses these bytes. No avatar reference or target .p is read here.
"""

import argparse
import hashlib
import json
from pathlib import Path

import cv2
import numpy as np


SIZE = 768
GRID = 128


def sha256(file):
    return hashlib.sha256(Path(file).read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    manifest = json.loads(args.manifest.read_text())
    yaws, pitches = manifest["yaw"], manifest["pitch"]
    indexed = {(row["yaw"], row["pitch"]): row for row in manifest["frames"]}
    expected = {(yaw, pitch) for pitch in pitches for yaw in yaws}
    if set(indexed) != expected or len(indexed) != len(manifest["frames"]):
        raise ValueError("Pose grid must be complete, with one frame per coordinate")
    args.output.mkdir()
    images = {}
    alphas = {}
    for key, row in indexed.items():
        image = cv2.imread(row["rgb"], cv2.IMREAD_COLOR)
        rgba = cv2.imread(row["rgba"], cv2.IMREAD_UNCHANGED)
        if image is None or rgba is None or image.shape != (SIZE, SIZE, 3) or rgba.shape != (SIZE, SIZE, 4):
            raise ValueError(f"Invalid FLUX RGB or RGBA view: {key}")
        images[key] = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
        alphas[key] = rgba[:, :, 3] / 255
    pairs = []
    for pitch in pitches:
        pairs.extend((((yaws[i], pitch), (yaws[i+1], pitch)) for i in range(len(yaws)-1)))
    for pitch_index in range(len(pitches)-1):
        pairs.extend((((yaw, pitches[pitch_index]), (yaw, pitches[pitch_index+1])) for yaw in yaws))
    records = []
    for index, (start, end) in enumerate(pairs):
        engine = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
        engine.setUseSpatialPropagation(True)
        forward = engine.calc(images[start], images[end], None)
        backward = engine.calc(images[end], images[start], None)
        XY = np.stack(np.meshgrid(np.arange(SIZE), np.arange(SIZE)), -1).astype(np.float32)
        reverse_at_forward = cv2.remap(backward, (XY + forward)[:, :, 0], (XY + forward)[:, :, 1],
                                       cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT)
        support = (alphas[start] > .9) & (alphas[end] > .9)
        cycle = np.linalg.norm(forward + reverse_at_forward, axis=2)[support]
        if len(cycle) < 10000:
            raise ValueError(f"Insufficient common foreground for flow {start}→{end}")
        compact = []
        for flow in (forward, backward):
            low = cv2.resize(flow, (GRID, GRID), interpolation=cv2.INTER_AREA)
            compact.append(np.rint(low * 16).clip(-32768, 32767).astype("<i2").tobytes())
        raw = b"".join(compact)
        if len(raw) != 131072:
            raise AssertionError("Flow layout size mismatch")
        file = args.output / f"flow-{index:02d}.bin"
        file.write_bytes(raw)
        records.append({"from": list(start), "to": list(end), "data": str(file),
                        "sha256": sha256(file), "bytes": len(raw),
                        "cycleMedianPx": float(np.median(cycle)),
                        "cycleP95Px": float(np.percentile(cycle, 95)),
                        "cycleOver3Percent": float((cycle > 3).mean() * 100)})
        print(f"flow {start}→{end} p95={records[-1]['cycleP95Px']:.1f}px", flush=True)
    receipt = {"grid": [GRID, GRID], "sourceImageSize": [SIZE, SIZE],
               "algorithm": "OpenCV DIS medium bidirectional", "pairs": records,
               "scope": "interpolation estimate, not proof of fluidity or visual quality"}
    (args.output / "receipt.json").write_text(json.dumps(receipt, indent=2) + "\n")
    print(json.dumps({"flows": len(records)}), flush=True)


if __name__ == "__main__":
    main()
