"""Generate named FLUX observations for a complete rig, from one source photo.

Requests carry their full control state. No reference animation pixels are used.
"""
import argparse, json, hashlib, time, re
from pathlib import Path
from importlib.metadata import version
import generate_flux_views as fixed

def digest(value):
    return hashlib.sha256(json.dumps(value,sort_keys=True,separators=(',',':'),allow_nan=False).encode()).hexdigest()

def main():
    p=argparse.ArgumentParser();p.add_argument('--manifest',type=Path,required=True);p.add_argument('--output',type=Path,required=True);p.add_argument('--limit',type=int);p.add_argument('--resume',action='store_true');a=p.parse_args()
    manifest=json.loads(a.manifest.read_text());source=manifest['source'];photo=Path(source['path'])
    if manifest.get('schema')!='queen.rig.photo-requests.v1' or source.get('role')!='exact-original-photo-crop':raise ValueError('Explicit original-photo lineage required')
    if fixed.sha256(photo)!=source['sha256']:raise ValueError('Source image changed')
    if photo.suffix.lower()!='.png':raise ValueError('Lossless source crop required')
    frames=manifest['frames'];ids=set()
    for f in frames:
        if not re.fullmatch(r'[a-z0-9-]{1,64}',f['id']) or f['id'] in ids:raise ValueError('Unique safe frame IDs required')
        if not isinstance(f['controls'],dict) or not isinstance(f['prompt'],str) or not f['prompt'].strip():raise ValueError('Controls and prompt required')
        ids.add(f['id'])
    if version('mlx-gen')!=fixed.MODEL_PACKAGE_VERSION:raise ValueError('Pinned FLUX runtime required')
    recipe={**fixed.generation_recipe(),'prompt':'per-frame','inputMode':'original-photo-only-rig-observations','generatorSha256':fixed.sha256(__file__)}
    requestHash=digest({'recipe':recipe,'manifest':manifest})
    receipt=a.output/'receipt.json'
    if a.output.exists():
        if not a.resume:raise ValueError('Use a fresh output or explicit resume')
        report=json.loads(receipt.read_text())
        if report['requestSha256']!=requestHash:raise ValueError('Generation recipe changed')
        for row in report['frames']:
            if fixed.sha256(a.output/(row['id']+'.png'))!=row['sha256']:raise ValueError('Cached image changed')
    else:
        a.output.mkdir(parents=True)
        report={'schema':'queen.rig.photo-generation.v1','source':source,'recipe':recipe,'requestSha256':requestHash,'frames':[],'referenceAnimationPixelsUsed':False,'productionAccepted':False}
    cached={f['id'] for f in report['frames']};pending=[f for f in frames if f['id'] not in cached]
    if a.limit:pending=pending[:a.limit]
    if not pending:print('No pending observations',flush=True);return
    from mflux.models.common.config import ModelConfig
    from mflux.models.flux2.variants import Flux2KleinEdit
    started=time.perf_counter();report['status']='running';fixed.write_json(receipt,report)
    model=Flux2KleinEdit(model_config=ModelConfig.flux2_klein_4b(),model_path=str(fixed.cached_model_snapshot()),quantize=None)
    for row in pending:
        if fixed.sha256(photo)!=source['sha256']:raise ValueError('Source image changed during generation')
        tick=time.perf_counter();file=a.output/(row['id']+'.png')
        generated=model.generate_image(seed=86,prompt=row['prompt'],image_paths=[photo],num_inference_steps=4,width=768,height=768,guidance=1.0,scheduler='flow_match_euler_discrete',canvas_policy='source-aspect')
        generated.save(path=file,overwrite=False)
        record={**row,'sha256':fixed.sha256(file),'seconds':time.perf_counter()-tick}
        report['frames'].append(record);fixed.write_json(receipt,report)
        print(json.dumps({'id':row['id'],'seconds':record['seconds'],'completed':len(report['frames']),'requested':len(frames)}),flush=True)
    report.update(status='complete' if len(report['frames'])==len(frames) else 'partial',lastRunSeconds=time.perf_counter()-started)
    fixed.write_json(receipt,report)

if __name__=='__main__':main()
