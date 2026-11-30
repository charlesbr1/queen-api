#!/usr/bin/env python3
"""Independent, local eyelid measurements on untouched native RGB images.

This does not replace the Vision landmarks used by the renderer. In particular,
blendshape values are coefficients, not probabilities. They only corroborate a
tight geometric closure check when Vision includes a thick eyelash band.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import time

MODEL_SHA256 = '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff'
MEDIAPIPE_VERSION = '0.10.21'


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def eye_aperture(landmarks, edges):
    adjacency = {}
    for edge in edges:
        adjacency.setdefault(edge.start, []).append(edge.end)
        adjacency.setdefault(edge.end, []).append(edge.start)
    if any(len(v) != 2 for v in adjacency.values()):
        raise ValueError('A closed eye contour is required')
    start = min(adjacency)
    loop, previous, current = [start], None, start
    while True:
        following = next(n for n in adjacency[current] if n != previous)
        if following == start:
            break
        if following in loop:
            raise ValueError('Invalid eye contour cycle')
        loop.append(following)
        previous, current = current, following
    points = [(landmarks[i].x, landmarks[i].y) for i in loop]
    area = abs(sum(a[0]*b[1]-a[1]*b[0] for a, b in zip(points, points[1:]+points[:1]))) / 2
    width2 = max(sum((a[k]-b[k])**2 for k in range(2)) for a in points for b in points)
    if width2 < 1e-6:
        raise ValueError('Eye corners are not observable')
    return area / width2


def measure(manifest, model, output):
    if output.exists():
        raise FileExistsError('Fresh measurement output required')
    if sha(model) != MODEL_SHA256:
        raise ValueError('Pinned Face Landmarker model required')
    # Importing MediaPipe also imports matplotlib. Confine its cache to this job.
    os.environ['MPLCONFIGDIR'] = str(output.parent / '.mplconfig')
    import mediapipe as mp
    from mediapipe.tasks.python.vision.face_landmarker import FaceLandmarksConnections as C
    if mp.__version__ != MEDIAPIPE_VERSION:
        raise ValueError('Pinned MediaPipe runtime required')
    source = json.loads(manifest.read_text())
    if source.get('schema') != 'queen.native-eyelids.input.v1':
        raise ValueError('Explicit native images required')
    options = mp.tasks.vision.FaceLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path=str(model), delegate=mp.tasks.BaseOptions.Delegate.CPU),
        running_mode=mp.tasks.vision.RunningMode.IMAGE, num_faces=2,
        output_face_blendshapes=True)
    rows, seen = [], set()
    with mp.tasks.vision.FaceLandmarker.create_from_options(options) as detector:
        for row in source['images']:
            if row['id'] in seen or sha(row['rgb']['path']) != row['rgb']['sha256']:
                raise ValueError('Native image binding differs')
            seen.add(row['id'])
            tick = time.perf_counter()
            result = detector.detect(mp.Image.create_from_file(row['rgb']['path']))
            single = len(result.face_landmarks) == 1
            scores = {s.category_name: s.score for s in result.face_blendshapes[0]} if single else {}
            eyes = [eye_aperture(result.face_landmarks[0], edges) for edges in
                    (C.FACE_LANDMARKS_LEFT_EYE, C.FACE_LANDMARKS_RIGHT_EYE)] if single else []
            rows.append(dict(id=row['id'], imageSha256=row['rgb']['sha256'], faces=len(result.face_landmarks),
                             eyeAperture=eyes, blinkCoefficients=[scores[k] for k in ('eyeBlinkLeft', 'eyeBlinkRight')] if single else [],
                             seconds=time.perf_counter()-tick))
    report = dict(schema='queen.native-eyelids.measurements.v1', modelSha256=MODEL_SHA256,
                  mediapipeVersion=MEDIAPIPE_VERSION, sourceRgbEdited=False, rows=rows)
    with output.open('x') as handle:
        json.dump(report, handle, indent=2, allow_nan=False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--manifest', type=Path, required=True)
    parser.add_argument('--model', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    measure(args.manifest, args.model, args.output)
