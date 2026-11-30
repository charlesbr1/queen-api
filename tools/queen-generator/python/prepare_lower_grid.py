"""Bake lower-portrait motion from five native photographs, preserving face RGB.

RIFE supplies occlusion motion below the jaw; an inverse TPS aligns its observed
jaw to the immutable head field. The browser uses only this cropped region.
"""
from pathlib import Path
import argparse
import hashlib
import importlib.util
import json
import math
import subprocess
import sys
import time
import types

import cv2
import numpy as np
import torch
from scipy.interpolate import RBFInterpolator
from pymatting import estimate_foreground_ml
import fit_head_grid as fit
from head_matting import gray_plate, coarse_subject, recover_alpha


def sha(file):
    return hashlib.sha256(Path(file).read_bytes()).hexdigest()


def face_masks(paths, source, weights):
    package = types.ModuleType('queen_lower_parser')
    package.__path__ = [str(source.parent)]
    sys.modules[package.__name__] = package
    spec = importlib.util.spec_from_file_location(package.__name__ + '.bisenet', source)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    model = module.BiSeNet(num_class=19)
    model.load_state_dict(torch.load(weights, map_location='cpu', weights_only=True))
    model.eval()
    torch.set_num_threads(4)
    masks = []
    for file in paths:
        rgb = cv2.cvtColor(cv2.imread(str(file)), cv2.COLOR_BGR2RGB)
        data = cv2.resize(rgb, (512, 512)).astype(np.float32) / 255
        data = (data - np.array([.485, .456, .406], np.float32)) / np.array([.229, .224, .225], np.float32)
        with torch.inference_mode():
            labels = model(torch.from_numpy(data.transpose(2, 0, 1).copy()).unsqueeze(0))[0].argmax(1)[0].numpy().astype(np.uint8)
        labels = cv2.resize(labels, (768, 768), interpolation=cv2.INTER_NEAREST)
        mask = cv2.GaussianBlur(np.isin(labels, np.arange(1, 14)).astype(np.uint8) * 255, (0, 0), 1.2)
        if not .04 < np.mean(mask / 255) < .7:
            raise ValueError('Unusable native face segmentation')
        masks.append(mask)
    return np.stack(masks).tobytes()


def build(args):
    cv2.setNumThreads(4)
    out = args.output
    out.mkdir(parents=True, exist_ok=False)
    observations = json.loads(args.observations.read_text())
    expected = [[0, 0], [-1, 0], [0, -1], [1, 0], [0, 1]]
    if [[r['yaw'], r['pitch']] for r in observations['nodes']] != expected:
        raise ValueError('Canonical five native photographs required')
    paths = [Path(r['rgb']['path']) for r in observations['nodes']]
    for row, file in zip(observations['nodes'], paths):
        if sha(file) != row['rgb']['sha256']:
            raise ValueError('Native photograph hash mismatch')
    _, landmarks, *_ = fit.input_rows(args.observations)
    fields = np.fromfile(args.fields, dtype='<f4').reshape(5, 6400, 2)
    if not np.isfinite(fields).all() or np.any(fields < 0) or np.any(fields > 1) or np.any(fields * 16384 != np.round(fields * 16384)):
        raise ValueError('Finite normalized Q14 head field required')
    ids, bary = fit.landmark_basis(landmarks[0])
    projected = np.einsum('ij,kijc->kic', bary, (fields * 768 - .5)[:, ids])
    mask = face_masks(paths, args.parser_source, args.parser_model)
    mask_file = out / 'native-face-alpha.bin'
    mask_file.write_bytes(mask)
    axis = np.linspace(0, 767, 9)
    anchors = np.unique(np.r_[np.c_[axis, np.zeros(9)], np.c_[axis, np.full(9, 767)], np.c_[np.zeros(9), axis], np.c_[np.full(9, 767), axis]], axis=0)
    yy, xx = np.mgrid[:768, :768]
    pixel_grid = np.stack([xx, yy], -1).reshape(-1, 2)
    records, started = [], time.time()

    def interpolate(a, b, amount, destination):
        if destination.exists():
            return destination
        subprocess.run([str(args.rife), '-0', str(a), '-1', str(b), '-o', str(destination), '-m', str(args.model), '--tier', 'hq', '--timesteps', f'{amount:.9f}'], check=True, capture_output=True, text=True)
        generated = list(out.glob(destination.stem + '_t*.png'))
        if destination.exists() and not generated:
            return destination
        if len(generated) != 1 or destination.exists():
            raise ValueError('Unexpected RIFE output set')
        generated[0].rename(destination)
        return destination

    for iy in range(-8, 9):
        for ip in range(-8, 9):
            if abs(iy) + abs(ip) > 8:
                continue
            tick, span = time.time(), abs(iy) + abs(ip)
            yi, pi = (1 if iy < 0 else 3), (2 if ip < 0 else 4)
            coefficients = np.zeros(5)
            coefficients[0] = 1 - span / 8
            coefficients[yi] += abs(iy) / 8
            coefficients[pi] += abs(ip) / 8
            key = f'y{iy}-p{ip}'
            native = int(np.argmax(coefficients)) if max(coefficients) == 1 else None
            if native is not None:
                source = paths[native]
            else:
                if iy == 0:
                    edge = paths[pi]
                elif ip == 0:
                    edge = paths[yi]
                else:
                    divisor = math.gcd(abs(iy), abs(ip))
                    edge = interpolate(paths[yi], paths[pi], abs(ip) / span, out / f'edge-{yi}-{pi}-{abs(iy)//divisor}-{abs(ip)//divisor}.png')
                source = edge if span == 8 else interpolate(paths[0], edge, span / 8, out / f'{key}.png')
            target = np.einsum('k,kij->ij', coefficients, projected)
            bgr = cv2.imread(str(source))
            distance, _ = gray_plate(bgr)
            coarse, _ = coarse_subject(bgr, distance)
            alpha, _ = recover_alpha(bgr, coarse)
            rgb = bgr[:, :, ::-1].astype(float) / 255
            foreground = estimate_foreground_ml(rgb, alpha.astype(float))
            foreground[alpha > .99] = rgb[alpha > .99]
            premult = np.dstack([foreground * alpha[:, :, None], alpha]).astype(np.float32)
            minimum, error = 1., np.zeros(17)
            if native is None:
                vision_file = out / f'{key}.vision.json'
                subprocess.run([str(args.vision), str(source), str(vision_file)], check=True, capture_output=True)
                vision = json.loads(vision_file.read_text())
                points = np.concatenate([np.array(vision['regions'][k]) for k in fit.REGIONS])
                if points.shape != (87, 2) or not np.isfinite(points).all():
                    raise ValueError('Missing observable interpolated jaw')
                targets, sources = np.r_[target[:17], anchors], np.r_[points[:17], anchors]
                warp = RBFInterpolator(targets, sources - targets, kernel='thin_plate_spline', smoothing=4.)
                mapped = (pixel_grid + warp(pixel_grid)).astype(np.float32).reshape(768, 768, 2)
                dx, dy = np.diff(mapped, axis=1)[:-1], np.diff(mapped, axis=0)[:, :-1]
                minimum = float((dx[:, :, 0] * dy[:, :, 1] - dx[:, :, 1] * dy[:, :, 0]).min())
                error = np.linalg.norm(target[:17] + warp(target[:17]) - points[:17], axis=1)
                if not np.isfinite(minimum) or minimum <= 0 or np.percentile(error, 95) >= 2:
                    raise ValueError(f'Folded or unregistered lower warp at {key}')
                premult = cv2.remap(premult, mapped[:, :, 0], mapped[:, :, 1], cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT)
            crop = cv2.resize(premult[448:768], (384, 160), interpolation=cv2.INTER_AREA)
            crop[:, :, :3] /= np.maximum(crop[:, :, 3, None], 1e-6)
            pixels = np.rint(np.clip(crop, 0, 1) * 255).astype(np.uint8)
            png, webp = out / f'{key}.rgba.png', out / f'{key}.webp'
            cv2.imwrite(str(png), cv2.cvtColor(pixels, cv2.COLOR_RGBA2BGRA))
            subprocess.run([str(args.cwebp), '-quiet', '-q', '90', '-alpha_q', '100', str(png), '-o', str(webp)], check=True, capture_output=True)
            records.append({'yaw': iy/8, 'pitch': ip/8, 'file': webp.name, 'bytes': webp.stat().st_size, 'sha256': sha(webp), 'nativeWeights': coefficients.tolist(), 'nativeIndex': native, 'minimumJacobian': minimum, 'jawP95': float(np.percentile(error, 95)), 'sourceSha256': sha(source), 'seconds': time.time() - tick})
            print(json.dumps({'frame': len(records), 'total': 145, 'yaw': iy/8, 'pitch': ip/8, 'minimumJacobian': minimum}), flush=True)
    receipt = {'schema': 'queen.lower-grid.v1', 'archiveSha256': args.archive_sha256, 'steps': 8, 'size': [384, 160], 'crop': [0, 448, 768, 320], 'nodes': records, 'faceAlpha': {'file': mask_file.name, 'bytes': len(mask), 'sha256': sha(mask_file)}, 'modelSha256': sha(args.model), 'recipeSha256': args.recipe_sha256, 'sourceScriptSha256': sha(__file__), 'observationsSha256': sha(args.observations), 'headFieldsSha256': sha(args.fields), 'nativeRgbSha256': [sha(p) for p in paths], 'parserSourceSha256': sha(args.parser_source), 'parserModelSha256': sha(args.parser_model), 'seconds': time.time() - started, 'productionAccepted': False}
    (out / 'receipt.json').write_text(json.dumps(receipt, indent=2) + '\n')
    return receipt


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    for option in ['observations', 'fields', 'rife', 'model', 'vision', 'parser-source', 'parser-model', 'cwebp', 'output']:
        parser.add_argument('--' + option, type=Path, required=True)
    for option in ['archive-sha256', 'recipe-sha256']:
        parser.add_argument('--' + option, required=True)
    args = parser.parse_args()
    for value in [args.archive_sha256, args.recipe_sha256]:
        if len(value) != 64 or any(c not in '0123456789abcdef' for c in value):
            parser.error('Expected a lowercase SHA-256 binding')
    build(args)
