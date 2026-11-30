"""Prepare one source-photo head crop for SHARP, without expression atlases.

Only the supplied photo and locally pinned weights are read. Fixed Vesper
motion calibration is applied later by the guide renderer. No .p/.queen is read.
"""

import argparse
import hashlib
import json
from pathlib import Path

import cv2
import numpy as np

from local_mlx_pipeline import initialize


def digest(file):
    return hashlib.sha256(Path(file).read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("photo", "engine", "models", "config", "face-boxes", "output"):
        parser.add_argument("--" + name, type=Path, required=True)
    args = parser.parse_args()
    for name, value in vars(args).items():
        setattr(args, name.replace("-", "_"), value.resolve())
    args.output.mkdir(parents=True)
    atlas = args.output / "atlas"
    atlas.mkdir()
    config = json.loads(args.config.read_text())
    boxes = json.loads(args.face_boxes.read_text())
    if len(boxes) != 1 or boxes[0]["confidence"] < 0.7:
        raise ValueError("Expected one confidently detected source face")
    box = boxes[0]
    pipe = initialize(args.engine, args.models, config)
    detector = pipe.model_dict["face_analysis"]
    native_predict = detector.predict
    bootstrap = {"fallback": False, "visionBox": box}

    def validated_faces(image):
        height, width = image.shape[:2]
        rect = np.array([box["x"] * width, box["y"] * height,
                         box["width"] * width, box["height"] * height])
        centre = rect[:2] + rect[2:] / 2

        def score(landmarks):
            lo, hi = landmarks.min(0), landmarks.max(0)
            ratio = (hi - lo) / rect[2:]
            if not np.all((ratio > .45) & (ratio < 1.8)):
                return float("inf")
            return float(np.linalg.norm(((lo + hi) / 2 - centre) / rect[2:]))

        faces = native_predict(image)
        faces.sort(key=score)
        if faces and score(faces[0]) < .55:
            return faces[:1]
        seed = detector._seed_landmarks_from_bbox(rect)
        refined = detector._refine_landmark(cv2.cvtColor(image, cv2.COLOR_BGR2RGB),
                                            seed, width, height, max(rect[2:]) * .95)
        if refined is None or score(refined) >= .55:
            raise ValueError("Source landmarks disagree with independent Vision detection")
        bootstrap["fallback"] = True
        return [refined]

    detector.predict = validated_faces
    if not pipe.prepare_source(str(args.photo)):
        raise RuntimeError(pipe.prepare_source_error)
    info = pipe.src_infos[0][0]
    matrix = np.array(info[-1])
    original = cv2.imread(str(args.photo))
    if original is None:
        raise ValueError("Cannot decode source photo")
    processed = pipe.src_imgs[0]
    crop_to_source = matrix.copy()
    crop_to_source[0] *= original.shape[1] / processed.shape[1]
    crop_to_source[1] *= original.shape[0] / processed.shape[0]
    crop = cv2.warpAffine(original, np.linalg.inv(crop_to_source)[:2] * 2,
                          (1024, 1024), flags=cv2.INTER_LANCZOS4,
                          borderMode=cv2.BORDER_REPLICATE)
    crop_path = atlas / "source-crop.png"
    if not cv2.imwrite(str(crop_path), crop):
        raise RuntimeError("Cannot write source crop")
    initial = (np.column_stack([info[1], np.ones(len(info[1]))])
               @ np.linalg.inv(matrix).T)[:, :2].astype("f4")
    points = pipe.model_dict["landmark"].predict(
        cv2.cvtColor(cv2.resize(crop, (512, 512)), cv2.COLOR_BGR2RGB), initial)
    source_pose = {name: float(np.asarray(info[0][name]).reshape(-1)[0])
                   for name in ("pitch", "yaw", "roll")}
    meta = {
        "source": str(args.photo), "sourceSha256": digest(args.photo),
        "sourceDimensions": [original.shape[1], original.shape[0]],
        "cropToSource": crop_to_source.tolist(),
        "config": config, "faceBootstrap": bootstrap,
        "sourcePose": source_pose,
        "targetLandmarks": points.tolist(), "landmarksCrop": initial.tolist(),
        "outputs": [], "scope": "single neutral source crop; no expression atlas",
    }
    atlas_file = atlas / "atlas.json"
    atlas_file.write_text(json.dumps(meta, indent=2) + "\n")
    generation_input = {"atlas": {"path": str(atlas_file), "sha256": digest(atlas_file)},
                        "photoSha256": digest(args.photo),
                        "frames": [], "scriptSha256": digest(__file__)}
    (args.output / "generation-inputs.json").write_text(json.dumps(generation_input, indent=2) + "\n")
    print(json.dumps({"crop": str(crop_path), "landmarks": len(points),
                      "fallback": bootstrap["fallback"]}), flush=True)


if __name__ == "__main__":
    main()
