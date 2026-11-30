#!/usr/bin/env python3
"""Scoped CLI bridge to the supplied Meitner photo/head cores (not copied).

The development CLIs bind their own directory and run a local seatbelt probe.
This adapter runs under the Node caller's supplied sandbox instead, with fresh
native Vision/mask observations and the same portable head-framing functions.
No inference happens at import; no download, synthesis or new 3D step exists.
"""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys


def checked(file, expected=None, executable=False):
    file = Path(file).absolute()
    if any(p.lower().endswith(('.p', '.queen')) for p in file.parts):
        raise ValueError('Pack inputs forbidden')
    if not executable and any(p.is_symlink() for p in [file, *file.parents]):
        raise ValueError('Input symlinks forbidden')
    file = file.resolve(strict=True)
    if any(p.lower().endswith(('.p', '.queen')) for p in file.parts) or not file.is_file():
        raise ValueError('Regular non-pack input required')
    digest = hashlib.sha256(file.read_bytes()).hexdigest()
    if expected and digest != expected:
        raise ValueError('Input hash mismatch')
    return {'path': str(file), 'sha256': digest, 'bytes': file.stat().st_size}


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, file)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def write(file, value):
    with file.open('x', encoding='utf-8') as handle:
        json.dump(value, handle, indent=2, allow_nan=False)
        handle.write('\n')


def native_mask_pixels(image):
    """Accept gray RGB from the pinned Vision exporter without changing values."""
    import numpy as np
    if image.mode == 'L':
        return np.array(image)
    if image.mode == 'RGB':
        pixels = np.array(image)
        if np.array_equal(pixels[..., 0], pixels[..., 1]) and np.array_equal(pixels[..., 0], pixels[..., 2]):
            return pixels[..., 0].copy()
    raise ValueError('Native mask must contain identical 8-bit grayscale channels')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('input', 'photo-core', 'head-core', 'vision-landmarks', 'mask-binary', 'reference-vision'):
        parser.add_argument('--'+name, type=Path, required=True)
        parser.add_argument('--'+name+'-sha256', required=True)
    for name in ('source-subject-core', 'parser-code', 'parser-weights'):
        parser.add_argument('--'+name, type=Path)
        parser.add_argument('--'+name+'-sha256')
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    # All explicitly supplied dependencies are checked before importing libraries.
    inputs = {name: checked(getattr(args, name), getattr(args, name+'_sha256'), executable=name in ('vision_landmarks', 'mask_binary'))
              for name in ('input', 'photo_core', 'head_core', 'vision_landmarks', 'mask_binary', 'reference_vision')}
    subject_keys = ('source_subject_core', 'parser_code', 'parser_weights')
    subject_enabled = any(getattr(args, key) is not None for key in subject_keys)
    if subject_enabled:
        if not all(getattr(args, key) is not None and getattr(args, key+'_sha256') for key in subject_keys):
            raise ValueError('Complete pinned source subject parser required')
        inputs.update({key: checked(getattr(args, key), getattr(args, key+'_sha256')) for key in subject_keys})
    out = args.output.absolute()
    if out.exists() or any(p.is_symlink() for p in [out, *out.parents]):
        raise ValueError('Fresh non-symlink output required')
    sys.dont_write_bytecode = True
    core = load('photo_preparation', inputs['photo_core']['path'])
    head = load('head_photo_preparation', inputs['head_core']['path'])
    import cv2
    import numpy as np
    from PIL import Image

    rgb, decode, supplied_alpha = core.canonical_decode(args.input, with_alpha=True)
    rgb_before = hashlib.sha256(rgb.tobytes()).hexdigest()
    out.mkdir(mode=0o700)
    canonical = out/'canonical-original-rgb.png'
    Image.fromarray(rgb).save(canonical)
    if not np.array_equal(np.array(Image.open(canonical).convert('RGB')), rgb):
        raise ValueError('Opaque canonical staging changed pixels')
    landmark_file, raw_mask_file = out/'input-vision87.json', out/'person-mask-native.png'
    commands=[('vision_landmarks',landmark_file)]
    if supplied_alpha is None:commands.append(('mask_binary',raw_mask_file))
    else:Image.fromarray(supplied_alpha).save(raw_mask_file)
    for key,target in commands:
        with os.fdopen(os.open(out/(key+'.stdout.log'), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'wb') as stdout, \
             os.fdopen(os.open(out/(key+'.stderr.log'), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'wb') as stderr:
            proc = subprocess.run([inputs[key]['path'], str(canonical), str(target)], cwd=out,
                                  stdin=subprocess.DEVNULL, stdout=stdout, stderr=stderr,
                                  timeout=120, check=False)
        if proc.returncode:
            raise RuntimeError('Supplied native preparation command failed')
        checked(target)
    vision = json.loads(landmark_file.read_text())
    core.validate_vision(vision)
    with Image.open(raw_mask_file) as image:
        raw_mask = native_mask_pixels(image)
    alpha = cv2.resize(raw_mask, (rgb.shape[1], rgb.shape[0]), interpolation=cv2.INTER_LINEAR)
    native_alpha = alpha.copy()
    native_alpha_before = hashlib.sha256(native_alpha.tobytes()).hexdigest()
    Image.fromarray(native_alpha).save(out/'person-mask-vision-source.png')
    refinement = None
    if subject_enabled and supplied_alpha is None:
        subject = load('source_subject_mask', inputs['source_subject_core']['path'])
        alpha, labels, refinement = subject.refine_source_subject(rgb, native_alpha, args.parser_code, args.parser_weights)
        Image.fromarray(labels).save(out/'source-subject-labels.png')
    Image.fromarray(alpha).save(out/'person-mask-source.png')
    alpha_before = hashlib.sha256(alpha.tobytes()).hexdigest()
    reference = json.loads(args.reference_vision.read_text())
    matrix, framing, protected, pixel_preset = head.plan_head_affine(vision, alpha, reference, head.HeadPreset())
    crop, matte, guide, checks = core.prepare_pixels(rgb, alpha, matrix, pixel_preset)
    if (rgb_before != hashlib.sha256(rgb.tobytes()).hexdigest() or
            alpha_before != hashlib.sha256(alpha.tobytes()).hexdigest() or
            native_alpha_before != hashlib.sha256(native_alpha.tobytes()).hexdigest()):
        raise ValueError('Original RGB or mask changed')
    outputs = {}
    for key, name, image in [('sourceCropRGB', 'source-crop-rgb1024.png', crop),
                             ('sourceCropMask', 'source-crop-mask1024.png', matte),
                             ('neutralGrayGuide', 'neutral-guide-gray1024.png', guide),
                             ('protectedSupportQA', 'source-protected-head-support.png', protected)]:
        file = out/name
        Image.fromarray(image).save(file)
        outputs[key] = checked(file)
    if supplied_alpha is not None:
        file=out/'source-crop-rgba1024.png'
        Image.fromarray(np.concatenate([crop,matte[:,:,None]],axis=2)).save(file)
        outputs['sourceCropRGBA']=checked(file)
    stored_rgb = np.array(Image.open(out/'source-crop-rgb1024.png'))
    stored_alpha = np.array(Image.open(out/'source-crop-mask1024.png'))
    stored_guide = np.array(Image.open(out/'neutral-guide-gray1024.png'))
    recomposed = ((stored_rgb.astype(np.uint32)*stored_alpha[..., None] +
                 128*(255-stored_alpha[..., None].astype(np.uint32))+127)//255).astype(np.uint8)
    checks['storedFileRecompositionMaxError'] = int(np.abs(recomposed.astype(int)-stored_guide.astype(int)).max())
    checks['protectionMaskUsedForCompositing'] = False
    for name, record in inputs.items():
        checked(record['path'], record['sha256'], executable=name in ('vision_landmarks', 'mask_binary'))
    gate = bool(framing['gatePass'] and checks['storedFileRecompositionMaxError'] == 0)
    write(out/'receipt.json', {'schema': 'queen.head.photo-preparation.v1', 'status': 'head-upper-neck-crop-candidate',
          'headOnly': True, 'gatePass': gate, 'qualityAccepted': False, 'productionAccepted': False,
          'inputs': inputs, 'outputs': outputs, 'framing': framing, 'checks': checks, 'decode': decode,
          'canonicalSourceToCanvasPixelMatrix': matrix.tolist(), 'canvasToCanonicalSourcePixelMatrix': np.linalg.inv(matrix).tolist(),
          'sourceRgbUnchanged': True, 'sourceAlphaUnchanged': bool(np.array_equal(alpha, native_alpha)),
          'nativeMaskUnchanged': True, 'sourceAlphaKind': 'native-png-straight' if supplied_alpha is not None else 'estimated-person-mask',
          'nativeAlphaInteriorOpacityGuaranteed': False, 'sourceMaskRefinement': refinement, 'targetPackUsed': False,
          'posePolicy': 'Captured yaw/pitch retained; no synthetic neutralization',
          'nativeComputePolicy': 'Supplied cached binaries; their compute policy is not changed by this adapter',
          'newReconstruction3D': False, 'generationRun': False, 'visualAccepted': False})
    if not gate:
        raise ValueError('Head crop gate failed')


if __name__ == '__main__':
    main()
