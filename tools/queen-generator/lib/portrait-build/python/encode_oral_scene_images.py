"""Deliver acquired oral pixels with the common photo policy and exact alpha."""
import io
import json
import os
import sys
from hashlib import sha256
from pathlib import Path
import numpy as np
from PIL import Image


def premultiply(rgba):
    value = rgba.astype(np.uint16)
    value[:, :, :3] = (value[:, :, :3] * value[:, :, 3:4] + 127) // 255
    return value.astype(np.uint8)


def encode_row(row, mode='lossless'):
    if mode not in ('lossless', 'webp90'):
        raise ValueError('Unknown final photo policy')
    source = Path(row['source']).read_bytes()
    if sha256(source).hexdigest() != row['sourceSha256']:
        raise ValueError('Oral image source changed')
    with Image.open(io.BytesIO(source)) as image:
        if getattr(image, 'n_frames', 1) != 1 or list(image.size) != row['size']:
            raise ValueError('Static acquired image dimensions required')
        rgba = np.array(image.convert('RGBA'))
    result = dict(key=row['key'], role=row['role'], sourceSha256=row['sourceSha256'], originalBytes=len(source))
    if row['role'] == 'oral-scene':
        if any(v < 2 or v > 2048 for v in row['size']):
            raise ValueError('Bounded oral crop required')
        raw = Path(row['premultiplied']).read_bytes()
        if sha256(raw).hexdigest() != row['premultipliedSha256'] or len(raw) != rgba.size:
            raise ValueError('Acquired oral pixels changed')
        acquired = np.frombuffer(raw, dtype=np.uint8).reshape(rgba.shape)
        if not np.array_equal(premultiply(rgba), acquired):
            raise ValueError('Native PNG and acquired premultiplied pixels differ')
        result['premultipliedSha256'] = row['premultipliedSha256']
    elif row['role'] == 'lip-region':
        if row['size'] != [256, 256] or not row['key'].startswith('mouth-'):
            raise ValueError('Lip atlas crop requires a 256px tile')
        rgba = rgba[:128].copy()
        acquired = premultiply(rgba)
    elif row['role'] == 'commissural':
        if row['size'] != [256, 256] or not row['key'].startswith('commissural-'):
            raise ValueError('Commissural delivery requires a 256px tile')
        acquired = premultiply(rgba)
    else:
        raise ValueError('Unknown oral delivery role')
    # Source admission above stays pixel-exact. Delivery may compress colour,
    # never coverage, dimensions or the measured anatomical support.
    rgba[rgba[:, :, 3] == 0, :3] = 0
    stream = io.BytesIO()
    Image.fromarray(rgba).save(stream, format='WEBP', lossless=True, exact=True, method=6)
    payload = stream.getvalue()
    encoding = 'lossless-webp'
    if mode == 'webp90':
        stream = io.BytesIO()
        Image.fromarray(rgba).save(stream, format='WEBP', quality=90, alpha_quality=100, method=6)
        if len(stream.getvalue()) < len(payload):
            payload, encoding = stream.getvalue(), 'webp90'
    decoded = np.array(Image.open(io.BytesIO(payload)).convert('RGBA'))
    exact = bool(np.array_equal(premultiply(decoded), acquired))
    if not np.array_equal(decoded[:, :, 3], rgba[:, :, 3]):
        raise ValueError('Oral crop delivery changed acquired alpha')
    if encoding == 'lossless-webp' and not exact:
        raise ValueError('Lossless oral delivery changed acquired pixels')
    visible = rgba[:, :, 3] > 0
    delta = decoded[:, :, :3].astype(float) - rgba[:, :, :3]
    error = float(np.sqrt(np.mean(delta[visible] ** 2))) if np.any(visible) else 0.0
    with Path(row['output']).open('xb') as handle:
        handle.write(payload)
    return dict(result, size=[rgba.shape[1], rgba.shape[0]], bytes=len(payload),
                encodedSha256=sha256(payload).hexdigest(), premultipliedPixelsExact=exact,
                visibleRgbRMSE=error, alphaExact=True, resampled=False, encoding=encoding)


def main():
    request = json.loads(Path(sys.argv[1]).read_text())
    stage = os.environ.get('QUEEN_OFFLINE_STAGE_ROOT')
    if os.environ.get('HF_HUB_OFFLINE') != '1' or not stage:
        raise ValueError('Offline native stage required')
    root = Path(stage).resolve()
    if not Path(request['report']).resolve().is_relative_to(root) or any(not Path(r['output']).resolve().is_relative_to(root) for r in request['rows']):
        raise ValueError('Oral image output outside native stage')
    rows = [encode_row(row, request.get('mode', 'lossless')) for row in request['rows']]
    with Path(request['report']).open('x') as handle:
        json.dump(dict(schema='queen.runtime-oral-scene-images.v1', rows=rows, visualAccepted=False), handle, indent=2)
        handle.write('\n')


if __name__ == '__main__':
    main()
