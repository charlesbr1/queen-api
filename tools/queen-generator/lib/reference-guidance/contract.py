"""Provenance for explicit V1-render conditioning experiments, not production input.

Keep this schema distinct: native-photo-only observation consumers must continue
rejecting accepted-archive guides. A successful pilot is not fresh autonomy.
"""
import hashlib
import json
from pathlib import Path


def record(file):
    p=Path(file)
    if not p.is_absolute() or any(v.is_symlink() for v in (p,*p.parents)):
        raise ValueError('Unlinked absolute evidence required')
    b=p.read_bytes()
    return dict(path=str(p),sha256=hashlib.sha256(b).hexdigest(),bytes=len(b))


def verify(bound):
    if record(bound['path'])!={k:bound[k] for k in ('path','sha256','bytes')}: raise ValueError('Evidence changed')
    return Path(bound['path'])


def read(bound): return json.loads(verify(bound).read_text())


def validate_plan(plan):
    if (plan.get('schema')!='queen.reference-guidance-trial.v1' or
        plan.get('singlePhotoAutonomyEvidence') is not False or
        plan.get('acceptedArchivesUsed') is not True or
        plan.get('bits')!=4 or plan.get('steps')!=16 or plan.get('seed') not in (86,42) or
        plan.get('maximumPhotographs')!=6 or plan.get('maximumCaptions')!=6 or
        plan.get('maximumDurationMs')!=10800000):
        raise ValueError('Explicit bounded experimental recipe required')
    prep=read(plan['preparedInputs']);source=prep['source'];verify(source)
    source_receipt=read(prep['sourcePreparation'])
    if not source_receipt.get('gatePass') or source_receipt['outputs']['neutralGrayGuide']!=source:
        raise ValueError('Original photo preparation differs')
    original=source_receipt['inputs']['input']
    if original['sha256']!=plan['original']['sha256'] or original['path']!=plan['original']['path']:
        raise ValueError('Original identity differs')
    verify(plan['original']);verify(prep['sourceMeasurement'])
    archives=plan.get('archiveSources',[])
    if len(archives)!=2 or len({a['subject'] for a in archives})!=2:
        raise ValueError('Two declared archive sources required')
    entries={e['key']:e for e in prep['captures']}
    if len(entries)!=len(prep['captures']):raise ValueError('Duplicate guide key')
    if len(plan.get('frames',[]))!=6:raise ValueError('Two targets with three conditions required')
    expected={(kind,arm) for kind in ('oral','left') for arm in ('none','same','other')}
    actual=set();ids=set()
    for frame in plan['frames']:
        pair=(frame.get('kind'),frame.get('arm'))
        if pair not in expected or pair in actual or frame.get('id') in ids:raise ValueError('Duplicate or unknown trial cell')
        actual.add(pair);ids.add(frame['id'])
        if frame['id']!=frame['kind']+'-'+frame['arm'] or not isinstance(frame.get('instruction'),str) or not 1<=len(frame['instruction'])<=4096:
            raise ValueError('Exact bounded instruction required')
        refs=frame.get('references',[])
        if not refs or refs[0]!=source or len(refs)!=(1 if frame['arm']=='none' else 2):
            raise ValueError('Identity must remain first; explicit ordered guide required')
        for ref in refs:verify(ref)
        if frame['arm']=='none':
            if frame.get('guideKey') is not None:raise ValueError('Control has no guide')
            continue
        entry=entries.get(frame.get('guideKey'))
        if not entry or refs[1]!=entry['image'] or entry.get('operation')!='remove-fully-opaque-alpha-only' or entry.get('rgbPixelsUnchanged') is not True:
            raise ValueError('Bound render normalization required')
        capture=read(entry['capture']);verify(entry['raw'])
        if (capture['image']!=entry['raw'] or capture['pose']!=frame['kind'] or
            capture.get('acceptedArchiveUsed') is not True or capture.get('singlePhotoAutonomyEvidence') is not False):
            raise ValueError('Explicit archive-derived guide required')
        verify(capture['client'])
        # The coordinator authenticates archive bytes before and after the run.
        # Inference remains unable to read .queen files; only exported PNGs enter.
        if not any(a['subject']==capture['subject'] and a['archive']==capture['archive'] for a in archives):
            raise ValueError('Undeclared archive source')
        binding_path=Path(capture['captureBinding']['path'])
        if record(binding_path)['sha256']!=capture['captureBinding']['sha256']:
            raise ValueError('Capture binding changed')
        binding=json.loads(binding_path.read_text())
        if (binding['client']!=capture['client'] or
            not any(s['id']==capture['subject'] and s['archive']==capture['archive'] for s in binding['subjects']) or
            not any(p['id']==capture['pose'] and p['controls']==capture['controls'] for p in binding['poses'])):
            raise ValueError('Capture provenance differs')
        if (capture['subject']==plan['subject'])!=(frame['arm']=='same'):
            raise ValueError('Guide identity arm differs')
    return prep


def caption_text(plan,frame,request_bound,receipt_bound,backend,helper):
    validate_plan(plan)
    verify(backend);verify(helper)
    request=read(request_bound);receipt=read(receipt_bound)
    expected=dict(id=frame['id'],prompt=frame['instruction'],references=frame['references'])
    if request!={'schema':'queen.flux3-prompt-input.v1','frames':[expected]}:
        raise ValueError('Caption request changed or references reordered')
    if (receipt.get('schema')!='queen.flux3-prompt-expansion.v1' or receipt.get('status')!='complete' or
        receipt.get('request')!=request_bound or receipt.get('backend')!=backend or receipt.get('helper')!=helper or
        receipt.get('photographsGenerated')!=0 or len(receipt.get('frames',[]))!=1 or
        receipt.get('recipe',{}).get('policy')!='bfl-i2i-mlx-greedy-language-q4-v1'):
        raise ValueError('Complete pinned caption receipt required')
    row=receipt['frames'][0]
    if row['id']!=frame['id'] or row['instruction']!=frame['instruction'] or [r['source'] for r in row['references']]!=frame['references']:
        raise ValueError('Caption output reference roles differ')
    for r in row['references']:verify(r['source']);verify(r['captionInput'])
    text=verify(row['caption']).read_text().strip()
    if not 1<=len(text)<=4096 or '\0' in text:raise ValueError('Bounded complete caption required')
    return text

if __name__=='__main__':
    import sys
    validate_plan(json.loads(Path(sys.argv[1]).read_text()))
    print('Experimental reference plan verified')
