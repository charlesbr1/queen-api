"""Materialize native atlas regions by exact integer copies, never resampling.

The PNG is a straight RGBA authoring chart. Runtime uploads premultiply once;
RGB hidden by alpha=0 is canonical zero. Low-alpha Canvas roundtrip semantics
are deliberately not substituted for source pigment samples.
"""
from pathlib import Path
import hashlib,json,sys,io
import numpy as np
from PIL import Image,ImageDraw
from input_snapshot import read_snapshot,digest_bytes

def materialize_rgba(source, source_size, virtual_size, regions=None):
    rgba=np.array(Image.open(io.BytesIO(source) if isinstance(source,bytes) else source).convert('RGBA'))
    if list(rgba.shape[1::-1])!=source_size:raise ValueError('Encoded source dimensions differ from declared atlas')
    if regions:
        out=np.zeros((virtual_size[1],virtual_size[0],4),dtype=np.uint8)
        for r in regions:
            x,y,w,h=r['source'];dx,dy=r['destination']
            if min(x,y,dx,dy)<0 or min(w,h)<1 or x+w>source_size[0] or y+h>source_size[1] or dx+w>virtual_size[0] or dy+h>virtual_size[1]:raise ValueError('Region outside material')
            out[dy:dy+h,dx:dx+w]=rgba[y:y+h,x:x+w]
    else:
        if source_size!=virtual_size:raise ValueError('Unmapped image size differs from virtual size')
        out=rgba.copy()
    out[out[:,:,3]==0,:3]=0
    return out

def lip_review(rgba,row,reference):
    group=row['group']
    if group=='mouth' and row.get('role')=='labial-attachment':
        return dict(status='labial-attachment-not-lip-paint',automaticPainting=False,reason='Photographed jewelry is not an exterior lip band.')
    if group=='oral':return dict(status='oral-chart-review-required',automaticPainting=False,reason='Native oral photographs have their own chart; inspect lips, teeth and tongue separately.')
    if group in ('mouth','commissural'):
        n=int(np.count_nonzero(rgba[:min(128,rgba.shape[0]),:,3]))
        return dict(status='lip-atlas-review-required' if n else 'absent',referenceAlphaPixels=n,automaticPainting=False,
                    **({'sourceCoverage':labial_source_coverage(rgba)} if group=='mouth' else {}))
    if not reference:return dict(status='manual-review-required',automaticPainting=False)
    cx,cy,fx,fy=reference['frame'];outer=reference['outer20']
    polygon=[(cx+u*fx-v*fy,cy+u*fy+v*fx)for u,v in outer]
    mask=Image.new('1',(rgba.shape[1],rgba.shape[0]),0);ImageDraw.Draw(mask).polygon(polygon,fill=1)
    n=int(np.count_nonzero((np.array(mask)>0)&(rgba[:,:,3]>0)))
    return dict(status='manual-review-required' if n else 'absent-from-mouth-reference',referenceAlphaPixels=n,automaticPainting=False,
        reason='Alpha intersects the frontal lip reference; this is a candidate, not an anatomical approval.' if n else 'No visible pixels in the frontal lip reference; no lip paint is inferred.')

def labial_source_coverage(rgba):
    """Report unsupported interior columns; never fill alpha or infer lip anatomy.

    Each exterior band is a single continuous photographic surface. Transparent
    canvas outside its left/right limits is expected; transparent vertical cuts
    between supported columns require source repair before colour authoring.
    """
    if rgba.shape!=(256,256,4):
        raise ValueError('Expected the virtual 256px labial atlas')
    branches=[]
    for i,name in enumerate(('upper','lower')):
        supported=np.any(rgba[i*64:(i+1)*64,:,3]>0,axis=0)
        positions=np.flatnonzero(supported)
        gaps=[] if not len(positions) else np.flatnonzero(~supported & (np.arange(256)>positions[0]) & (np.arange(256)<positions[-1])).tolist()
        branches.append(dict(branch=name,internalMissingColumns=gaps,hasPhotographedPixels=bool(len(positions))))
    return dict(kind='labial-source-continuity-v1',continuous=all(b['hasPhotographedPixels'] and not b['internalMissingColumns'] for b in branches),branches=branches)

def main(request_file):
    request=json.loads(Path(request_file).read_text());rows=[];exports={}
    for row in request['images']:
        source_bytes=read_snapshot(row['input']);source_hash=digest_bytes(source_bytes)
        key=(source_hash,json.dumps([row['sourceSize'],row['virtualSize'],row.get('regions')],sort_keys=True))
        out=Path(row['output']);shared=exports.get(key)
        if shared is None:
            rgba=materialize_rgba(source_bytes,row['sourceSize'],row['virtualSize'],row.get('regions'))
            Image.fromarray(rgba).save(out)
            export=dict(group=row['group'],index=row['index'],file=str(out),sha256=hashlib.sha256(out.read_bytes()).hexdigest(),
                rgbaSha256=hashlib.sha256(rgba.tobytes()).hexdigest())
            exports[key]=(export,rgba)
        else:
            export,rgba=shared
        result=dict(group=row['group'],index=row['index'],file=export['file'],sha256=export['sha256'],
            rgbaSha256=export['rgbaSha256'],size=row['virtualSize'],lipReview=lip_review(rgba,row,request.get('mouthReference')))
        if shared is not None:
            result['sharedExportFrom']={k:export[k]for k in ('group','index','file')}
        rows.append(result)
    print(json.dumps(rows))

if __name__=='__main__':main(sys.argv[1])
