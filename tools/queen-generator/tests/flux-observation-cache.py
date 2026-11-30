"""Offline safety checks for sparse pose observations and verified resume."""
import importlib.util
import json
from pathlib import Path
import tempfile

p=Path(__file__).resolve().parents[1]/'python/generate_flux_views.py'
s=importlib.util.spec_from_file_location('flux',p)
flux=importlib.util.module_from_spec(s);s.loader.exec_module(flux)
results=[]

def reject(name,call):
    try:call()
    except (ValueError,FileNotFoundError):results.append({'check':name,'pass':True});return
    raise AssertionError(name+' was accepted')

nodes={'sampling':'nodes','frames':[{'yaw':10,'pitch':0,'sha256':'guideA'},{'yaw':0,'pitch':10,'sha256':'guideB'}]}
assert len(flux.validate_frames(nodes))==2
results.append({'check':'sparse non-Cartesian head nodes accepted','pass':True})
reject('missing Cartesian corner',lambda:flux.validate_frames({'yaw':[0,10],'pitch':[0,10],'frames':nodes['frames']}))
reject('duplicate node',lambda:flux.validate_frames({'sampling':'nodes','frames':nodes['frames']*2}))
reject('NaN pose',lambda:flux.validate_frames({'sampling':'nodes','frames':[{'yaw':float('nan'),'pitch':0}]}))
with tempfile.TemporaryDirectory(prefix='queen-cache-check-') as tmp:
    out=Path(tmp);recipe=flux.generation_recipe();rows=[]
    for f in nodes['frames']:
        file=out/f"yaw{f['yaw']:g}-pitch{f['pitch']:g}.png"
        file.write_bytes(b'immutable-image-bytes')
        rows.append({**f,'guideSha256':f['sha256'],'sha256':flux.sha256(file),'rgb':str(file)})
    report={'recipe':recipe,'frames':rows}
    receipt=out/'receipt.json';receipt.write_text(json.dumps(report))
    _,seen=flux.cached_frames(out,recipe,nodes['frames'])
    assert len(seen)==2
    results.append({'check':'identical recipe and hashes reuse both observations','pass':True})
    reject('different seed',lambda:flux.cached_frames(out,{**recipe,'seed':87},nodes['frames']))
    reject('changed source guide',lambda:flux.cached_frames(out,recipe,[{**f,'sha256':'different'} for f in nodes['frames']]))
    (out/'yaw10-pitch0.png').write_bytes(b'changed')
    reject('corrupted cached image',lambda:flux.cached_frames(out,recipe,nodes['frames']))
    receipt.write_text(json.dumps({'frames':rows}))
    reject('unproven old receipt',lambda:flux.cached_frames(out,recipe,nodes['frames']))
print(json.dumps({'checks':results,'inferenceRun':False,'modelLoaded':False},indent=2))
