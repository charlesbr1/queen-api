#!/usr/bin/env python3
"""Immutable RGB -> independent alpha, raw Vision87 and corroborated lip controls."""
from pathlib import Path
import argparse,hashlib,json,subprocess,time,sys,shutil
import cv2
import numpy as np
from PIL import Image
from observed_bank import validate_bank,weights_at
from prepare_head_media import json_write
from native_image_alpha import row_native_alpha
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'lib/portrait-authoring/python'))
from closed_head_contour import reconcile,load_measurements

def sha(p):return hashlib.sha256(Path(p).read_bytes()).hexdigest()
def record(p):return {'path':str(p.resolve()),'sha256':sha(p),'bytes':p.stat().st_size}
def prepare(manifest,out,vision,measurements):
    if out.exists():raise FileExistsError('Choose a fresh output directory')
    if manifest.suffix.lower()!='.json':raise ValueError('JSON bank required, no target avatar')
    data=json.loads(manifest.read_text());rows,poses,tris=validate_bank(data)
    for row in rows:
        p=Path(row['rgb']['path'])
        if p.suffix.lower()!='.png' or p.resolve().suffix.lower()!='.png' or sha(p)!=row['rgb']['sha256']:raise ValueError('Unchanged native RGB PNG required')
        with Image.open(p) as im:
            if im.mode not in ('RGB','RGBA') or im.size!=(768,768):raise ValueError('Native RGB/RGBA 768 required')
    independent=load_measurements(measurements,manifest,rows)
    out.mkdir(parents=True);start=time.perf_counter();stats=[]
    for row in rows:
        i=row['pointId'];tick=time.perf_counter();source=Path(row['rgb']['path'])
        raw=out/f'{i}.vision.raw.json';subprocess.run([str(vision),str(source),str(raw)],check=True,timeout=60,capture_output=True)
        native=json.loads(raw.read_text())
        if native['imageSize']!=[768,768]:raise ValueError('Vision dimensions differ')
        with Image.open(source) as rgb:
            derived,audit=reconcile(native,independent[i]['value']['landmarks'],rgb.convert('RGB'))
        lm=out/f'{i}.vision.json'
        if audit['changed']:json_write(lm,derived)
        else:shutil.copyfile(raw,lm)
        proof=out/f'{i}.landmark-evidence.json'
        json_write(proof,{'schema':'queen.head.landmark-evidence.v1','rgb':row['rgb'],
          'rawVision':record(raw),'nativePose':independent[i]['evidence'],
          'derivedVision':record(lm),'reconciliation':audit})
        a,native_provenance=row_native_alpha(row)
        if a is None:
            from head_matting import gray_plate,coarse_subject,recover_alpha
            image=cv2.imread(str(source));cv2.setRNGSeed(0)
            distance,plate=gray_plate(image);coarse,coarse_stats=coarse_subject(image,distance);alpha,details=recover_alpha(image,coarse)
            a=np.uint8(np.rint(alpha*255))
            if a[0,0]!=0 or a[384,384]==0 or a.max()!=255:raise ValueError('Invalid foreground/background alpha')
        else:
            if not np.any(a>0) or not np.any(a<255):raise ValueError('Native alpha needs subject and transparency')
            plate,coarse_stats={},{};details=dict(nativeAlphaPreserved=True,alphaEstimated=False,foregroundRecovered=False,interiorOpacityGuaranteed=False)
            row['nativeAlphaProvenance']=native_provenance
            if 'normalization' in native_provenance:row['nativeAlphaEvidence']=native_provenance['normalization']
        rgba=np.zeros((768,768,4),np.uint8);rgba[:,:,3]=a
        p=out/f'{i}.alpha.png';Image.fromarray(rgba).save(p)
        row['alpha']={**record(p),'decodedAlphaSha256':hashlib.sha256(a.tobytes()).hexdigest()};row['landmarks']=record(lm);row['landmarkEvidence']=record(proof)
        stats.append({'pointId':i,'seconds':time.perf_counter()-tick,**plate,**coarse_stats,**details})
        json_write(out/'partial-observations.json',data)
    json_write(out/'observations.json',data)
    samples=[]
    for x in np.linspace(-1,1,33):
        for y in np.linspace(-1,1,33):
            try:w=weights_at(poses,tris,float(x),float(y))
            except ValueError:continue
            samples.append({'yaw':float(x),'pitch':float(y),'weights':w.tolist()})
    json_write(out/'validation-weights.json',{'schema':'queen.observed.weights.v1','rows':samples})
    receipt={'schema':'queen.observed.preparation.v1','status':'complete','manifest':record(manifest),
      'observations':record(out/'observations.json'),'visionBinary':record(vision),'script':record(Path(__file__)),
      'independentMeasurements':record(measurements),
      'nativeAlphaCore':record(Path(__file__).with_name('native_image_alpha.py')),'mattingCore':record(Path(__file__).with_name('head_matting.py')),'rows':stats,
      'targetPackUsed':False,'sourceRgbEdited':False,'visualAccepted':False,'seconds':time.perf_counter()-start}
    json_write(out/'receipt.json',receipt);return receipt

if __name__=='__main__':
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--bank',type=Path,required=True)
    ap.add_argument('--output',type=Path,required=True);ap.add_argument('--vision',type=Path,required=True)
    ap.add_argument('--native-measurements',type=Path,required=True)
    a=ap.parse_args();r=prepare(a.bank,a.output,a.vision,a.native_measurements)
    print(json.dumps({k:r[k]for k in ['status','seconds']}))
