"""Requalify an inverted small/open pair without editing either measurement.

Only bank addresses change. Acquisition requests, refusals, landmarks and RGB
remain immutable. Both new roles must pass the ordinary quality policy together.
Each pair can be committed once, within the existing candidate/inference budget.
"""
import argparse
from pathlib import Path
from observe import read, record, verify_record, exact
from quality import assess, POLICY

SCHEMA = 'queen.oral-opening-assignment.v1'


def assigned_row(row, job):
    return {**row, 'id': job['frame']['id'],
            'opening': job['frame']['expression']['jawOpen'],
            'width': job['frame']['expression']['mouthWidth']}


def qualify(request):
    small, opened = request['jobs']
    if (small['kind'] != 'grid' or opened['kind'] != 'grid' or
            small['angle'] != opened['angle'] or small['group'] != opened['group'] or
            small['frame']['input']['sha256'] != opened['frame']['input']['sha256'] or
            small['referenceNode'] != opened['referenceNode'] or
            small['frame']['expression']['jawOpen'] != .5 or
            opened['frame']['expression']['jawOpen'] != 1 or
            small['frame']['expression']['mouthWidth'] != opened['frame']['expression']['mouthWidth']):
        raise ValueError('One same-source, same-width small/open pair required')
    measured, qualities = [], []
    for source in request['sourceDecisions']:
        verify_record(source)
        decision = read(Path(source['path']))
        for key in ('measurement', 'quality', 'image', 'request', 'receipt'):
            verify_record(decision[key])
        data = read(Path(decision['measurement']['path']))
        measured.append(data)
        qualities.append(read(Path(decision['quality']['path'])))
    if (len(measured) != 2 or any(len(m['rows']) != 2 for m in measured) or
            measured[0]['rows'][0] != measured[1]['rows'][0] or
            measured[0]['rows'][1]['rgb']['sha256'] == measured[1]['rows'][1]['rgb']['sha256'] or
            {r['code'] for r in qualities[0]['reasons']} != {'speech-phase-order'} or
            qualities[0]['status'] != 'rejected' or qualities[1]['status'] != 'accepted' or
            any(q['policy'] != POLICY for q in qualities)):
        raise ValueError('Only an order-only refusal and an accepted open source can be reassigned')
    for job, data in zip(request['jobs'], measured):
        row = data['rows'][1]
        if (row['id'] != job['frame']['id'] or row['opening'] != job['frame']['expression']['jawOpen'] or
                row['width'] != job['frame']['expression']['mouthWidth']):
            raise ValueError('Original measurement address differs from its source role')
    reference = measured[0]['rows'][0]
    closed = [reference]
    for source in request['closedDecisions']:
        verify_record(source)
        d = read(Path(source['path']))
        for key in ('measurement', 'quality', 'image'):
            verify_record(d[key])
        m, q = read(Path(d['measurement']['path'])), read(Path(d['quality']['path']))
        row = m['rows'][1]
        if (m['rows'][0] != reference or row['opening'] != 0 or
                row['width'] != small['frame']['expression']['mouthWidth'] or q['status'] != 'accepted'):
            raise ValueError('Qualified closed neighbour required')
        closed.append(row)
    if small['frame']['expression']['mouthWidth'] != 0 and len(closed) != 2:
        raise ValueError('Non-neutral pair requires its qualified closed neighbour')
    rows = [assigned_row(measured[1]['rows'][1], small), assigned_row(measured[0]['rows'][1], opened)]
    results = [assess(row, reference, 'grid', [*closed, rows[1-i]],material_node=request.get('materialNode'),native_upper_reference=request.get('nativeUpperReference')) for i, row in enumerate(rows)]
    return dict(schema=SCHEMA, policy=POLICY, status='accepted' if all(q['status']=='accepted' for q in results) else 'rejected',
                sourceRgbEdited=False, geometryEdited=False, visualAccepted=False,
                reference=reference, assignments=[dict(targetKey=job['key'], sourceDecision=request['sourceDecisions'][1-i],
                    row=rows[i], quality=results[i]) for i, job in enumerate(request['jobs'])])


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--request', type=Path, required=True)
    ap.add_argument('--output', type=Path, required=True)
    args=ap.parse_args()
    result=qualify(read(args.request))
    result.update(request=record(args.request), helper=record(Path(__file__)),
                  qualityHelper=record(Path(__file__).with_name('quality.py')))
    exact(args.output, result)


if __name__ == '__main__':
    main()
