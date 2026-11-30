"""Prepare native inspection crops for the upper lip's inner boundary."""
import argparse
from pathlib import Path

from PIL import Image, ImageDraw

from photographic_oral_scene import checked, read, record, write


def prepare(trace_record, output):
    trace = read(checked(trace_record))
    if trace.get('kind') != 'observed-native-mobile-labial-boundary-v1':
        raise ValueError('A native mobile lip trace is required')
    native = trace['native']
    with Image.open(checked(native)) as source:
        if list(source.size) != trace['size']:
            raise ValueError('The trace and native PNG have different sizes')
        image = source.convert('RGB')
    upper = trace['upper']
    middle = (upper[0][0] + upper[-1][0]) / 2
    output = Path(output).resolve()
    output.mkdir()
    views = []
    for side, lo, hi in [('image-left', upper[0][0], middle), ('image-right', middle, upper[-1][0])]:
        # Include the adjacent knots so the line remains visible through the
        # overlap in both crops, including the approach to the commissure.
        segment = [p for a, b in zip(upper, upper[1:]) if a[0] <= hi and b[0] >= lo for p in (a, b)]
        margin = 12
        rect = [max(0, int(lo) - margin), max(0, int(min(p[1] for p in segment)) - margin),
                min(image.width, int(hi) + margin + 1), min(image.height, int(max(p[1] for p in segment)) + margin + 1)]
        rgb = image.crop(tuple(rect))
        rgb_path = output / f'{side}-rgb.png'
        rgb.save(rgb_path)
        zoom = 2
        overlay = rgb.resize((rgb.width * zoom, rgb.height * zoom), Image.Resampling.NEAREST)
        pixels = [((x - rect[0]) * zoom, (y - rect[1]) * zoom) for x, y in upper]
        ImageDraw.Draw(overlay).line(pixels, fill='#5cf6f6', width=1)
        overlay_path = output / f'{side}-boundary.png'
        overlay.save(overlay_path)
        views.append(dict(side=side, nativeCrop=rect, rgb=record(rgb_path), overlay=record(overlay_path), overlayScale=zoom))
    receipt = output / 'inspection.json'
    write(receipt, dict(kind='native-upper-inner-lip-inspection-v1', native=native, trace=trace_record,
                        contact=trace['contact'], crops=views, status='pending-visual-review'))
    return record(receipt)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('trace', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    print(prepare(record(args.trace), args.output))
