"""Offline CelebAMask-HQ parsing of the source crop for SHARP head weights."""

import argparse
import hashlib
import importlib.util
import json
import sys
import types
from pathlib import Path

import cv2
import numpy as np
import torch


def digest(file):
    return hashlib.sha256(Path(file).read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("photo", "engine", "weights", "output"):
        parser.add_argument("--" + name, type=Path, required=True)
    args = parser.parse_args()
    args.output.mkdir()
    module_dir = args.engine / "facexlib/parsing"
    package = types.ModuleType("queen_local_parser")
    package.__path__ = [str(module_dir)]
    sys.modules[package.__name__] = package
    spec = importlib.util.spec_from_file_location("queen_local_parser.bisenet", module_dir / "bisenet.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    model = module.BiSeNet(num_class=19)
    model.load_state_dict(torch.load(args.weights, map_location="cpu", weights_only=True))
    model.eval()
    torch.set_num_threads(4)
    image = cv2.imread(str(args.photo), cv2.IMREAD_COLOR)
    if image is None or image.shape[:2] != (1024, 1024):
        raise ValueError("Expected a 1024x1024 source crop")
    rgb = cv2.cvtColor(cv2.resize(image, (512, 512)), cv2.COLOR_BGR2RGB)
    data = rgb.astype(np.float32) / 255
    data = (data - np.array([.485, .456, .406], np.float32)) / np.array([.229, .224, .225], np.float32)
    with torch.inference_mode():
        labels = model(torch.from_numpy(data.transpose(2, 0, 1).copy()).unsqueeze(0))[0].argmax(1)[0]
    labels = cv2.resize(labels.numpy().astype(np.uint8), (1024, 1024), interpolation=cv2.INTER_NEAREST)
    output = args.output / "labels.png"
    cv2.imwrite(str(output), labels)
    receipt = {"photoSha256": digest(args.photo), "weightsSha256": digest(args.weights),
               "labelsSha256": digest(output), "labels": np.bincount(labels.ravel(), minlength=19).tolist()}
    (args.output / "receipt.json").write_text(json.dumps(receipt, indent=2) + "\n")
    print(json.dumps({"labels": str(output), "facePixels": int(np.isin(labels, range(1, 14)).sum())}), flush=True)


if __name__ == "__main__":
    main()
