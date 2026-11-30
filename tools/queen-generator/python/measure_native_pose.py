#!/usr/bin/env python3
"""Measure pose on immutable images, independently of the requested FLUX angle."""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path

MODEL_SHA256 = '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff'


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def measure(manifest, model, output):
    if output.exists():
        raise FileExistsError('Fresh native pose measurement required')
    if sha(model) != MODEL_SHA256:
        raise ValueError('Pinned Face Landmarker model required')
    os.environ['MPLCONFIGDIR'] = str(output.parent / '.mplconfig')
    import mediapipe as mp
    import numpy as np
    if mp.__version__ != '0.10.21':
        raise ValueError('Pinned MediaPipe 0.10.21 required')
    source = json.loads(manifest.read_text())
    images = source.get('images')
    if source.get('schema') != 'queen.native-pose.input.v1' or not isinstance(images, list) or not 1 <= len(images) <= 32:
        raise ValueError('Bound native image list required')
    options = mp.tasks.vision.FaceLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path=str(model), delegate=mp.tasks.BaseOptions.Delegate.CPU),
        running_mode=mp.tasks.vision.RunningMode.IMAGE, num_faces=2,
        output_facial_transformation_matrixes=True)
    rows, seen = [], set()
    with mp.tasks.vision.FaceLandmarker.create_from_options(options) as detector:
        for row in images:
            if not isinstance(row.get('id'), str) or row['id'] in seen or sha(row['rgb']['path']) != row['rgb']['sha256']:
                raise ValueError('Native pose image binding differs')
            seen.add(row['id'])
            result = detector.detect(mp.Image.create_from_file(row['rgb']['path']))
            record = dict(id=row['id'], imageSha256=row['rgb']['sha256'], faces=len(result.face_landmarks))
            if len(result.face_landmarks) == 1:
                matrix = np.array(result.facial_transformation_matrixes[0], float)
                if matrix.shape != (4, 4) or not np.isfinite(matrix).all():
                    raise ValueError('Invalid native pose transform')
                u, _, v = np.linalg.svd(matrix[:3, :3])
                rotation = u @ v
                if np.linalg.det(rotation) < .999:
                    raise ValueError('Reflected native pose transform')
                # XYZ Euler order, calibrated on the saved Nox up/neutral/down
                # observations: positive pitch lowers the chin in image space.
                pitch = math.atan2(rotation[2, 1], rotation[2, 2])
                yaw = math.asin(float(np.clip(-rotation[2, 0], -1, 1)))
                roll = math.atan2(rotation[1, 0], rotation[0, 0])
                record['angles'] = dict(zip(('pitch', 'yaw', 'roll'), map(math.degrees, (pitch, yaw, roll))))
                record['landmarks'] = [[p.x, p.y, p.z] for p in result.face_landmarks[0]]
            rows.append(record)
    report = dict(schema='queen.native-pose.measurements.v1', modelSha256=MODEL_SHA256,
                  mediapipeVersion='0.10.21', sourceRgbEdited=False, rows=rows,
                  visualAccepted=False)
    with output.open('x') as handle:
        json.dump(report, handle, indent=2, allow_nan=False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--manifest', type=Path, required=True)
    parser.add_argument('--model', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    measure(args.manifest, args.model, args.output)
