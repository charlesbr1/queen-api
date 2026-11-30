#!/usr/bin/env python3
"""Prepare native FLUX observations for the nodal2D head codec.

Original lossless RGB + independently established alpha -> foreground recovery
at soft edges -> native RGBA WebP Q85. No resize, warp, anatomy or alpha edits.
This component does not generate poses, expressions or a complete buddy.
"""
from pathlib import Path
import argparse
import hashlib
import io
import json
from importlib.metadata import version as package_version
import shutil
import subprocess
import time

import numpy as np
from PIL import Image
from native_image_alpha import row_native_alpha

NODES = ((0,0),(0,10),(10,10),(0,20),(20,20),(10,0),(20,0),(10,-10),
         (20,-20),(0,-10),(0,-20),(-10,-10),(-20,-20),(-10,0),(-20,0),(-10,10),(-20,20))
SIZE = (768,768)

def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()

def json_write(path, value):
    partial=path.with_suffix(path.suffix+'.part')
    partial.write_text(json.dumps(value,indent=2,allow_nan=False)+'\n')
    partial.replace(path)

def observations(manifest):
    data=json.loads(manifest.read_text());observed=data.get('schema')=='queen.head.observed-bank.v1'
    rows=data['nodes']
    if observed:
        from observed_bank import validate_bank
        rows,_,_=validate_bank(data)
    if not observed and (len(rows)!=17 or {r['pointId'] for r in rows}!=set(range(17))):
        raise ValueError('Expected 17 unique native head node IDs')
    rows=sorted(rows,key=lambda r:r['pointId'])
    for i,row in enumerate(rows):
        if not observed and tuple(row[k] for k in ('yaw','pitch'))!=NODES[i]:
            raise ValueError(f'Pose does not match fixed fan node {i}')
        for kind in ('rgb','alpha'):
            rec=row[kind];p=Path(rec['path'])
            # Reject target packs before reading. PNG masters avoid double lossy encoding.
            allowed={'.png'} if kind=='rgb' else {'.png','.webp'}
            if p.suffix.lower() not in allowed or p.resolve().suffix.lower() not in allowed:
                raise ValueError('Expected lossless RGB PNG and alpha PNG/WebP; target packs forbidden')
            if sha(p)!=rec['sha256']:raise ValueError(f'Changed {kind} input at node {i}')
            with Image.open(p) as image:
                if image.size!=SIZE:raise ValueError('Native 768x768 observations required')
                if kind=='alpha' and 'A' not in image.getbands():
                    raise ValueError('Explicit alpha channel required')
                image.verify()
        native_alpha,provenance=row_native_alpha(row)
        if native_alpha is not None:
            with Image.open(row['alpha']['path']) as image:
                if not np.array_equal(native_alpha,np.array(image.getchannel('A'))):
                    raise ValueError('Native alpha replaced before head media')
            if row.get('nativeAlphaProvenance',provenance)!=provenance:
                raise ValueError('Native alpha provenance changed')
        row['_nativeAlphaProvenance']=provenance
    return rows

def recover_foreground(rgb,alpha):
    from pymatting import estimate_foreground_ml
    fg=estimate_foreground_ml(rgb.astype(np.float64)/255,alpha.astype(np.float64)/255)
    fg=np.uint8(np.rint(np.clip(fg*255,0,255)))
    fg[alpha==255]=rgb[alpha==255]
    fg[alpha==0]=0
    return np.concatenate([fg,alpha[:,:,None]],axis=2)

def encoder_recipe(cwebp,quality,needs_foreground_recovery=True):
    version=subprocess.run([cwebp,'-version'],capture_output=True,text=True,check=True,timeout=10).stdout.strip()
    return dict(stage='native head foreground+WebP',encoder=version,quality=quality,
                alphaQuality=100,alphaFilter='best',method=6,sharpYuv=True,
                foreground='Native straight PNG: preserve all RGB/alpha; legacy RGB composite: PyMatting estimate_foreground_ml, pin opaque RGB, zero transparent RGB',
                nativeAlphaCoreSha256=sha(Path(__file__).with_name('native_image_alpha.py')),
                pymatting=package_version('pymatting') if needs_foreground_recovery else None,size=list(SIZE),scriptSha256=sha(__file__))

def cache_check(output,recipe,rows):
    receipt=json.loads((output/'receipt.json').read_text())
    if receipt.get('status')!='complete' or receipt.get('recipe')!=recipe:
        raise ValueError('Cached media stage is incomplete or has a different recipe')
    recorded=receipt.get('rows',[])
    if len(recorded)!=len(rows):raise ValueError('Incomplete media cache')
    for row,got in zip(rows,recorded):
        if got['textureId']!=row['pointId'] or got['originalRgbSha256']!=row['rgb']['sha256'] or got['sourceAlphaSha256']!=row['alpha']['sha256']:
            raise ValueError('Cached observations differ')
        if got.get('nativeAlphaProvenance')!=row.get('_nativeAlphaProvenance'):raise ValueError('Cached native alpha provenance differs')
        if sha(output/got['file'])!=got['webpSha256']:
            raise ValueError('Cached WebP changed')
    return receipt

def prepare_head_media(manifest,output,cwebp,quality=85,resume=False,check=False):
    if not 1<=quality<=100:raise ValueError('Quality must be 1..100')
    rows=observations(manifest);recipe=encoder_recipe(cwebp,quality,any(r['_nativeAlphaProvenance'] is None for r in rows))
    if output.exists():
        if not resume:raise FileExistsError('Choose a fresh output directory or use --resume')
        cached=cache_check(output,recipe,rows)
        return dict(status='cached',inferenceSeconds=0,receipt=cached)
    if check:return dict(status='ready',frames=len(rows),recipe=recipe)
    started=time.perf_counter();output.mkdir(parents=True)
    receipt=dict(status='running',recipe=recipe,observationsSha256=sha(manifest),
                 rows=[],anatomyEdited=False,alphaEdited=False,visualAccepted=False,
                 expressionsCovered=False,targetPackUsed=False)
    json_write(output/'receipt.json',receipt)
    try:
        for row in rows:
            tick=time.perf_counter();i=row['pointId']
            with Image.open(row['rgb']['path']) as image:rgb=np.array(image.convert('RGB'))
            with Image.open(row['alpha']['path']) as image:alpha=np.array(image.convert('RGBA'))[:,:,3]
            native_provenance=row['_nativeAlphaProvenance']
            if native_provenance is not None:
                if not np.any(alpha>0) or not np.any(alpha<255):raise ValueError('Native alpha needs subject and transparency')
                rgba=np.concatenate([rgb,alpha[:,:,None]],axis=2)
            else:
                if not np.any(alpha==255) or not np.any(alpha==0):
                    raise ValueError('Each legacy view must have opaque subject and transparent background')
                rgba=recover_foreground(rgb,alpha)
            if not np.array_equal(rgba[:,:,:3][alpha==255],rgb[alpha==255]) or not np.array_equal(rgba[:,:,3],alpha):
                raise ValueError('Foreground stage altered opaque source or alpha')
            master=output/f'{i}.master.png';Image.fromarray(rgba).save(master)
            command=[cwebp,'-quiet','-m','6','-sharp_yuv','-metadata','none','-q',str(quality),
                     '-alpha_q','100','-alpha_filter','best',str(master),'-o','-']
            webp=subprocess.run(command,capture_output=True,check=True,timeout=60).stdout
            decoded=np.array(Image.open(io.BytesIO(webp)).convert('RGBA'))
            if decoded.shape!=rgba.shape or not np.array_equal(decoded[:,:,3],alpha):
                raise ValueError('WebP changed native dimensions or alpha')
            file=output/f'{i}.webp';partial=file.with_suffix('.webp.part')
            partial.write_bytes(webp);partial.replace(file)
            soft=(alpha>0)&(alpha<255);opaque=alpha==255
            delta=np.abs(decoded[:,:,:3].astype(np.int16)-rgba[:,:,:3].astype(np.int16))
            receipt['rows'].append(dict(textureId=i,file=file.name,webpSha256=sha(file),
                imageBytes=len(webp),originalRgbSha256=row['rgb']['sha256'],sourceAlphaSha256=row['alpha']['sha256'],
                decodedAlphaSha256=hashlib.sha256(alpha.tobytes()).hexdigest(),
                masterSha256=sha(master),nativeAlphaProvenance=native_provenance,foregroundRecovered=native_provenance is None,
                sourceStraightRgbMaxDelta=int(np.abs(rgba[:,:,:3].astype(np.int16)-rgb.astype(np.int16)).max()) if native_provenance else None,sourceOpaqueRgbMaxDelta=0,alphaMaxDelta=0,
                softEdgeRGBMeanChange=float(np.abs(rgba[:,:,:3].astype(np.int16)-rgb.astype(np.int16))[soft].mean()) if soft.any() else 0.,
                q85OpaqueRgbMAE=float(delta[opaque].mean()) if opaque.any() else None,q85OpaqueRgbP95=float(np.percentile(delta[opaque],95)) if opaque.any() else None,
                seconds=time.perf_counter()-tick))
            # Lossless stage masters remain reviewable and reusable, not embedded in .queen.
            json_write(output/'receipt.json',receipt)
        receipt.update(status='complete',seconds=time.perf_counter()-started,
                       mediaBytes=sum(r['imageBytes'] for r in receipt['rows']))
    except Exception as error:
        receipt.update(status='failed',error=str(error),seconds=time.perf_counter()-started)
        json_write(output/'receipt.json',receipt)
        raise
    json_write(output/'receipt.json',receipt)
    return receipt

if __name__=='__main__':
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--observations',type=Path,required=True)
    ap.add_argument('--output',type=Path,required=True)
    ap.add_argument('--cwebp',default=shutil.which('cwebp'))
    ap.add_argument('--quality',type=int,default=85)
    ap.add_argument('--resume',action='store_true');ap.add_argument('--check',action='store_true')
    args=ap.parse_args()
    if not args.cwebp:ap.error('Local cwebp is required')
    result=prepare_head_media(args.observations,args.output,args.cwebp,args.quality,args.resume,args.check)
    print(json.dumps({k:result[k] for k in ('status','seconds','mediaBytes') if k in result}))
