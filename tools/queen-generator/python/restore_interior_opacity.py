"""Apply an authorized alpha correction inside a reviewed facial polygon."""

import argparse
import json
from pathlib import Path
import time

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import distance_transform_edt

from normalize_preserved_image import record


def restore(source, plan, output, receipt):
    started = time.monotonic()
    original = record(source)
    plan_record = record(plan)
    spec = json.loads(plan.read_text())
    if spec.get('nativeSha256') != original['sha256'] or not spec.get('authorization', '').strip():
        raise ValueError('Bind the reviewed native PNG and explicit user authorization')
    if output.exists() or receipt.exists() or output.resolve() == receipt.resolve():
        raise ValueError('Fresh distinct output and receipt paths required')
    with Image.open(source) as image:
        if image.mode != 'RGBA' or image.format != 'PNG' or list(image.size) != spec['nativeSize']:
            raise ValueError('Expected the reviewed native RGBA PNG')
        pixels = np.array(image)
        polygon = [tuple(point) for point in spec['interiorPolygon']]
        if len(polygon) < 3 or any(not (0 < x < image.width - 1 and 0 < y < image.height - 1)
                                   for x, y in polygon):
            raise ValueError('Facial polygon must stay inside the native canvas')
        region = Image.new('1', image.size)
        ImageDraw.Draw(region).polygon(polygon, fill=1)

    alpha = pixels[:, :, 3]
    interior = np.asarray(region)
    eligible = interior & (alpha >= 250)
    distance = distance_transform_edt(eligible)
    guard = spec['interiorGuardPx']
    feather = spec['interiorFeatherPx']
    if not (guard >= 1 and feather >= 1):
        raise ValueError('A positive guard and feather are required')
    t = np.clip((distance - guard) / feather, 0, 1)
    opacity = np.rint(alpha + (255 - alpha) * t * t * (3 - 2 * t)).astype(np.uint8)
    changed = opacity != alpha
    core = distance >= guard + feather
    if not changed.any() or (changed & ~eligible).any() or (opacity < alpha).any():
        raise ValueError('Unexpected change outside the authorized alpha range')
    if not core.any() or not (opacity[core] == 255).all():
        raise ValueError('Central support did not become opaque')

    corrected = pixels.copy()
    corrected[:, :, 3] = opacity
    with output.open('xb') as handle:
        Image.fromarray(corrected).save(handle, format='PNG')
    with Image.open(output) as image:
        if image.mode != 'RGBA' or not np.array_equal(np.asarray(image), corrected):
            raise ValueError('PNG output changed the intended pixels')
    if record(source) != original or record(plan) != plan_record:
        raise ValueError('Source or plan changed during preparation')
    yy, xx = np.where(changed)
    result = dict(
        schema='queen.reviewed-interior-opacity.v1', native=original, output=record(output),
        plan=plan_record, helper=record(Path(__file__)), decodedRgbIdentical=True,
        changedPixels=int(changed.sum()), opaqueCorePixels=int(core.sum()),
        changedBoundsXYXY=[int(xx.min()), int(yy.min()), int(xx.max())+1, int(yy.max())+1],
        maximumAlphaIncrease=int((opacity.astype(int)-alpha).max()),
        alphaBelow250Unchanged=True, outsidePolygonUnchanged=True,
        preparationWallSeconds=time.monotonic()-started,
    )
    with receipt.open('x') as handle:
        json.dump(result, handle, indent=2, allow_nan=False)
        handle.write('\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('source', 'plan', 'output', 'receipt'):
        parser.add_argument('--'+name, type=Path, required=True)
    args = parser.parse_args()
    restore(args.source, args.plan, args.output, args.receipt)
