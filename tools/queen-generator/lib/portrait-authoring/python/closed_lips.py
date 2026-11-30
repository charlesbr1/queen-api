"""Corroborate a closed-lip measurement against independently located tooth pixels.

MediaPipe can follow the touching lip edges around an exposed incisor strip.
Vision alone also overestimates some real closed seams. Require both a Vision
aperture and multiple enamel-to-cavity edges inside its measured inner polygon.
This is an additional rejection gate, never permission to accept bad geometry.
"""
import hashlib
import json
from pathlib import Path


def pixels(image, inner, frame, width):
    import numpy as np
    from PIL import Image, ImageDraw
    from scipy.ndimage import label, map_coordinates

    rgb = np.asarray(image, float)
    points, frame = np.asarray(inner, float), np.asarray(frame, float)
    if (rgb.ndim != 3 or rgb.shape[2] != 3 or points.shape != (6, 2)
        or frame.shape != (4,) or not np.isfinite(points).all()
        or not np.isfinite(frame).all() or not np.isfinite(width) or width < 16):
        raise ValueError('Incomplete closed-mouth pixel geometry')
    length = float(np.linalg.norm(frame[2:]))
    if length < 8:
        raise ValueError('Unobservable closed-mouth frame')
    down = np.array([-frame[3], frame[2]]) / length
    gap = float((points[4] - points[1]) @ down)
    result = dict(visionGapPixels=gap, dentalEdgeColumns=0, exposedEnamel=False)
    if gap < 3:
        return result
    mask = Image.new('L', (rgb.shape[1], rgb.shape[0]))
    ImageDraw.Draw(mask).polygon([tuple(p) for p in points], fill=255)
    # Shadowed enamel may be warm, but has much less red chroma than vermilion.
    # Spatial support and a cavity edge exclude isolated wet-lip highlights.
    chroma = (rgb[..., :1] - rgb[..., 1:]) / np.maximum(rgb[..., :1], 1)
    enamel = ((rgb[..., 1] > 50) & (chroma[..., 0] < .26)
              & (chroma[..., 1] < .34) & (np.asarray(mask) > 0))
    luma = rgb @ np.array([.2126, .7152, .0722])
    y, x = np.indices(luma.shape, dtype=float)
    below = map_coordinates(luma, [y + 2*down[1], x + 2*down[0]], order=1, mode='nearest')
    cavity = (luma - below > 12) & (below < luma*.85)
    components, count = label(enamel)
    columns = set()
    for component in range(1, count + 1):
        yy, xx = np.where(components == component)
        if len(xx) >= 3 and xx.max() - xx.min() + 1 >= 3:
            columns.update(xx[cavity[yy, xx]].tolist())
    result.update(dentalEdgeColumns=len(columns), exposedEnamel=len(columns) >= max(7, .055*width))
    return result


def checked(record):
    path = Path(record['path'])
    data = path.read_bytes()
    if len(data) != record['bytes'] or hashlib.sha256(data).hexdigest() != record['sha256']:
        raise ValueError('Closed-mouth photographic evidence changed')
    return data


def measure(row):
    from io import BytesIO
    from PIL import Image
    data = checked(row['rgb'])
    vision = json.loads(checked(row['vision']))
    if vision['regions'] != row['vision']['regions']:
        raise ValueError('Closed-mouth Vision geometry changed')
    with Image.open(BytesIO(data)) as source:
        if source.size != (768, 768) or vision['imageSize'] != [768, 768]:
            raise ValueError('Native closed-mouth photograph must be 768 by 768')
        result = pixels(source.convert('RGB'), vision['regions']['innerLips'],
                        row['mouth']['frame'], row['mouth']['outerWidthPx'])
    return dict(method='vision-enamel-cavity-v1', sourceSha256=row['rgb']['sha256'],
                visionSha256=row['vision']['sha256'], **result)
