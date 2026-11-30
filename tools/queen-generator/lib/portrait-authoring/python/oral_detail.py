"""Photographic detail acquisition, derived from the measured edit support.

Only the last two bounded lower-floor retries may use this route. The model
receives a magnified native crop; every output pixel outside the original mask
is restored from that same source. No archive or accepted portrait enters it.
"""
import math
from pathlib import Path
from PIL import Image

METHOD = 'measured-mouth-detail-v1'


def bounds(mask):
    if mask.mode != 'L' or mask.size != (768, 768) or mask.getextrema() != (0, 255):
        raise ValueError('Measured native mouth mask required')
    box = mask.getbbox()
    if box is None:
        raise ValueError('Empty mouth detail support')
    # Context extends by a quarter of the longer measured side on each side.
    # It is shared across subjects, never a portrait-specific crop or offset.
    side = min(768, math.ceil(max(box[2]-box[0], box[3]-box[1])*1.5))
    x = min(768-side, max(0, math.floor((box[0]+box[2]-side)/2)))
    y = min(768-side, max(0, math.floor((box[1]+box[3]-side)/2)))
    return [x, y, x+side, y+side]


def source_image(file):
    with Image.open(file) as image:
        if image.mode != 'RGB' or image.size not in ((768, 768), (1024, 1024)):
            raise ValueError('Native RGB768 or mapped RGB1024 source required')
        return image.resize((768, 768), Image.Resampling.LANCZOS)


def inputs(source, mask):
    box = bounds(mask)
    return (box, source.crop(box).resize((768, 768), Image.Resampling.LANCZOS),
            mask.crop(box).resize((768, 768), Image.Resampling.NEAREST))


def compose(source, mask, generated):
    if generated.mode != 'RGB' or generated.size != (768, 768):
        raise ValueError('Native detail inference must return RGB768')
    box = bounds(mask)
    resized = generated.resize((box[2]-box[0], box[3]-box[1]), Image.Resampling.LANCZOS)
    output = source.copy()
    output.paste(resized, tuple(box), mask.crop(box))
    return output


def verify(frame, evidence, checked):
    if set(evidence) != {'method', 'bounds', 'input', 'mask', 'generated'} or evidence['method'] != METHOD:
        raise ValueError('Complete native detail lineage required')
    source_record = frame['input']
    source_file = Path(source_record['path'])
    # checked also verifies links and byte length; the input contract has no size.
    source_file = checked(dict(path=str(source_file), sha256=source_record['sha256'], bytes=source_file.stat().st_size))
    source = source_image(source_file)
    with Image.open(checked(frame['editMask']['mask'])) as image:
        mask = image.copy()
    box, crop, crop_mask = inputs(source, mask)
    if evidence['bounds'] != box:
        raise ValueError('Detail crop differs from measured support')
    for record, expected in ((evidence['input'], crop), (evidence['mask'], crop_mask)):
        with Image.open(checked(record)) as actual:
            if actual.mode != expected.mode or actual.size != expected.size or actual.tobytes() != expected.tobytes():
                raise ValueError('Detail input differs from authenticated native source')
    with Image.open(checked(evidence['generated'])) as generated:
        output = compose(source, mask, generated)
    with Image.open(frame['rgb']) as actual:
        if actual.mode != output.mode or actual.size != output.size or actual.tobytes() != output.tobytes():
            raise ValueError('Detail photograph differs from recorded model output and source mask')
