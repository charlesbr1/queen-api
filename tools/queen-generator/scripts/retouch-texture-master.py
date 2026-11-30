"""Extract a PNG patch or publish a revised, registered PNG master set."""
import argparse
import hashlib
import json
from pathlib import Path

from PIL import Image


def read_master(directory, record):
    name = Path(record['file'])
    if name.name != record['file'] or name.suffix != '.png':
        raise ValueError('Expected a PNG beside the texture master manifest')
    payload = (directory / name).read_bytes()
    if len(payload) != record['bytes'] or hashlib.sha256(payload).hexdigest() != record['sha256']:
        raise ValueError(f'PNG master changed: {name}')
    return payload


def run(args):
    manifest = json.loads(args.manifest.read_text())
    if manifest['schema'] != 'queen.texture-masters.v1':
        raise ValueError('Expected a texture master manifest')
    rows = manifest['textures']
    target, = (row for row in rows if row['key'] == args.key and row['role'] == 'photo')
    directory = args.manifest.parent
    read_master(directory, target)
    x, y, width, height = args.rect
    with Image.open(directory / target['file']) as source:
        master = source.convert('RGBA')
    if x < 0 or y < 0 or width <= 0 or height <= 0 or x + width > master.width or y + height > master.height:
        raise ValueError('Retouch rectangle is outside the registered master')
    rect = (x, y, x + width, y + height)
    original = master.crop(rect)
    if args.patch is None:
        with args.output.open('xb') as handle:
            original.save(handle, format='PNG')
        return
    with Image.open(args.patch) as edited:
        if edited.format != 'PNG' or edited.size != original.size:
            raise ValueError('Retouch must be a PNG with the same dimensions as the extracted region')
        patch = edited.convert('RGBA')
    if original.getchannel('A').tobytes() != patch.getchannel('A').tobytes():
        raise ValueError('Retouch changed the calibrated alpha. Re-register the chart for silhouette edits.')
    payloads = {row['file']: read_master(directory, row) for row in rows if row is not target}
    args.output.mkdir()
    for filename, payload in payloads.items():
        (args.output / filename).write_bytes(payload)
    master.paste(patch, (x, y))
    revised = args.output / target['file']
    master.save(revised, format='PNG')
    payload = revised.read_bytes()
    target.update(parentSha256=target.get('parentSha256', target['sha256']), previousMasterSha256=target['sha256'], sha256=hashlib.sha256(payload).hexdigest(),
                  bytes=len(payload), editRect=args.rect, patchSha256=hashlib.sha256(args.patch.read_bytes()).hexdigest())
    (args.output / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('manifest', type=Path)
    parser.add_argument('key')
    parser.add_argument('output', type=Path, help='New crop PNG or new master directory when applying a patch')
    parser.add_argument('--rect', type=int, nargs=4, required=True, metavar=('X', 'Y', 'W', 'H'))
    parser.add_argument('--patch', type=Path, help='Edited PNG patch')
    run(parser.parse_args())
