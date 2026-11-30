#!/usr/bin/env python3
"""Measure assistant-authored photographs without fabricating FLUX receipts.

The external provider and visual selection remain explicit. This tool shares
the existing pixel measurements, but never grants native-job provenance or
photographic acceptance. Normalization is recorded separately from the edit.
"""
import argparse
import json
import re
from pathlib import Path
from measure_bank import record, measure_rows


def verify(value):
    if not isinstance(value, dict) or not isinstance(value.get('path'), str):
        raise ValueError('Explicit file record required')
    actual = record(value['path'])
    if any(actual[k] != value.get(k) for k in ('path', 'sha256', 'bytes')):
        raise ValueError('Assisted photograph evidence changed')
    return actual


def validate(file):
    data = json.loads(Path(file).read_text())
    if data.get('schema') != 'queen.assisted-mouth-measurement-input.v1':
        raise ValueError('Explicit assisted measurement schema required')
    source = verify(data['sourcePhoto'])
    reference = data['reference']
    verify(reference['rgb'])
    if not re.fullmatch(r'[a-z0-9-]{1,80}', reference['id']):
        raise ValueError('Portable reference identity required')
    rows = [dict(id=reference['id'], width=0, opening=0,
                 rgb=reference['rgb'], reference=True)]
    coordinates = {(0, 0)}
    ids = {reference['id']}
    frames = data['frames']
    if not isinstance(frames, list) or not 1 <= len(frames) <= 8:
        raise ValueError('One bounded oral bank required')
    for frame in frames:
        if not re.fullmatch(r'[a-z0-9-]{1,80}', frame['id']) or frame['id'] in ids:
            raise ValueError('Unique portable observation identity required')
        width, opening = frame['width'], frame['opening']
        if (type(width) not in (int, float) or type(opening) not in (int, float)
                or width not in (-1, 0, 1) or opening not in (0, .5, 1)
                or (width, opening) in coordinates):
            raise ValueError('Unique existing oral coordinates required')
        ids.add(frame['id'])
        coordinates.add((width, opening))
        for key in ('rgb', 'toolOutput', 'request', 'prompt', 'normalization'):
            verify(frame[key])
        output = json.loads(Path(frame['toolOutput']['path']).read_text())
        request = json.loads(Path(frame['request']['path']).read_text())
        norm = json.loads(Path(frame['normalization']['path']).read_text())
        if (output.get('schema') != 'queen.assistant-imagegen-output.v1'
                or output.get('backend') != 'built-in image_gen'
                or request.get('backend') != 'built-in image_gen'
                or request.get('sourcePhotoSha256') != source['sha256']):
            raise ValueError('Explicit assistant ImageGen lineage required')
        verify(output['image'])
        verify(request['source'])
        if (norm.get('schema') != 'queen.assisted-photo-normalization.v1'
                or norm.get('operation') != 'square-lanczos-to-768-v1'
                or norm.get('source') != output['image']
                or norm.get('output') != frame['rgb']
                or request.get('promptSha256') != frame['prompt']['sha256']
                or request.get('expression') != dict(jawOpen=opening, mouthWidth=width)):
            raise ValueError('Assisted request or normalization differs')
        if 'nativeAlpha' in norm:
            import sys
            sys.path.insert(0,str(Path(__file__).resolve().parents[3]/'python'))
            from native_image_alpha import verify_normalized_channels
            verify_normalized_channels(norm,lambda r:Path(verify(r)['path']),request.get('transparent_background') is True)
        rows.append(dict(id=frame['id'], width=width, opening=opening,
                         rgb=frame['rgb'], reference=False,
                         assistedEvidence={key: frame[key] for key in
                                           ('toolOutput', 'request', 'prompt', 'normalization')}))
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ('manifest', 'output', 'model', 'vision'):
        parser.add_argument('--' + key, type=Path, required=True)
    args = parser.parse_args()
    rows = validate(args.manifest)
    measure_rows(rows, output=args.output, model=args.model, vision=args.vision,
                 provenance=dict(manifest=record(args.manifest),
                                 acquisitionKind='assistant-managed-imagegen-v1',
                                 autonomousGenerationClaim=False),
                 stationary=True)


if __name__ == '__main__':
    main()
