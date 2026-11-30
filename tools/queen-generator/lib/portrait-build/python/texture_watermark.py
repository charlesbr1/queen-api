"""Bounded TrustMark recovery on registered photographic texture crops."""

import io
from hashlib import sha256

import numpy as np
from PIL import Image

from runtime_watermark import (MAX_REGION_DELTA, MAX_REGION_RMSE, MIN_VISIBLE_CARRIER_ALPHA,
                               PAYLOAD, detection_regions)


def pixels(payload):
    return np.array(Image.open(io.BytesIO(payload)).convert('RGBA'))


def candidates(source, deep=False):
    """Prefer opaque, textured interiors and spread trials over the chart."""
    alpha = source[:, :, 3]
    height, width = alpha.shape
    try:
        canonical = list(detection_regions(alpha))
    except ValueError:
        canonical = []
    gray = source[:, :, :3].astype(np.float32).mean(axis=2)
    result = list(canonical)
    sizes = (320, 256, 224, 192, 160, 128, 96) if deep else (256, 192, 128)
    for size in sizes:
        choices = []
        for y in range(0, height - size + 1, 16):
            for x in range(0, width - size + 1, 16):
                coverage = alpha[y:y+size, x:x+size]
                if int(coverage.min()) < MIN_VISIBLE_CARRIER_ALPHA:
                    continue
                crop = gray[y:y+size:4, x:x+size:4]
                detail = np.abs(np.diff(crop, axis=0)).mean() + np.abs(np.diff(crop, axis=1)).mean()
                mean = float(crop.mean())
                score = float(detail) - abs(mean-128)/64 + 3*(coverage.min() == 255)
                choices.append((-score, x, y, size, size))
        selected = []
        for _, x, y, w, h in sorted(choices):
            region = (x, y, w, h)
            if region in result or any(abs(x-a)+abs(y-b)<size//2 for a,b,_,_ in selected):
                continue
            selected.append(region)
            if len(selected) == (10 if deep else 6):
                break
        result.extend(selected)
    return result


def recover(marker, payload, source, *, deep=False):
    baseline = pixels(payload)
    assert np.array_equal(source[:, :, 3], baseline[:, :, 3])
    source = source.copy()
    source[source[:, :, 3] == 0, :3] = 0
    visible = baseline[:, :, 3] > 0
    alpha = baseline[:, :, 3:4].astype(np.float32)/255
    for x, y, width, height in candidates(source, deep):
        region = (x,y,width,height)
        if marker.verify_region(baseline, region):
            return payload, dict(region=list(region), status='already-present', sha256=sha256(payload).hexdigest())
        patch = source[y:y+height, x:x+width, :3]
        marked = np.array(marker.backend.encode(Image.fromarray(patch), PAYLOAD, MODE='binary', WM_STRENGTH=1.2))
        delta = marked.astype(np.float32) - patch
        rmse = float(np.sqrt(np.mean(delta**2)))
        maximum = float(np.abs(delta).max())
        scale = min(1., MAX_REGION_RMSE / max(rmse, 1), MAX_REGION_DELTA / max(maximum, 1))
        signals = [delta * scale * factor for factor in (1., .8, .65)]
        if deep:
            clipped = np.clip(delta, -MAX_REGION_DELTA, MAX_REGION_DELTA)
            clipped_rmse = float(np.sqrt(np.mean(clipped**2)))
            signals.append(clipped * min(1., MAX_REGION_RMSE / max(clipped_rmse, 1)))
        for signal in signals:
            result = source.copy()
            result[y:y+height, x:x+width, :3] = np.clip(np.rint(patch + signal), 0, 255).astype(np.uint8)
            output = io.BytesIO()
            Image.fromarray(result).save(output, format='WEBP', quality=90, alpha_quality=100, method=6)
            encoded = output.getvalue()
            decoded = pixels(encoded)
            assert np.array_equal(decoded[:, :, 3], baseline[:, :, 3])
            composite = ((decoded[:, :, :3].astype(np.float32) - baseline[:, :, :3]) * alpha)[visible]
            error = float(np.sqrt(np.mean(composite**2)))
            maximum_error = float(np.abs(composite).max())
            if (error <= 1.5 and maximum_error <= 16 and len(encoded) <= len(payload)*1.03 and
                    marker.verify_region(decoded, region)):
                return encoded, dict(region=list(region), status='applied', sha256=sha256(encoded).hexdigest(),
                                     compositeRgbRMSE=error, maxCompositeRgbDelta=maximum_error)
    return payload, None
