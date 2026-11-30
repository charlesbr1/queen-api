#!/usr/bin/env python3
"""Local gray FLUX masters -> alpha observations, not final media or .queen."""
from pathlib import Path
import argparse,hashlib,json,time
import cv2
import numpy as np
from PIL import Image
from head_matting import gray_plate,coarse_subject,recover_alpha
from prepare_head_media import NODES,json_write

def sha(p):return hashlib.sha256(Path(p).read_bytes()).hexdigest()
def matte_head_views(generation_receipt,out,selected=None):
 if out.exists():raise FileExistsError('Choose a fresh output directory')
 if generation_receipt.suffix.lower()!='.json' or generation_receipt.resolve().suffix.lower()!='.json':
  raise ValueError('Generation receipt JSON required; target packs forbidden')
 generation=json.loads(generation_receipt.read_text())
 frames=generation['frames'];poses=[(n['yaw'],n['pitch']) for n in frames]
 expected=list(NODES) if selected is None else list(selected)
 if not expected or len(set(expected))!=len(expected) or any(tuple(p) not in NODES for p in expected):
  raise ValueError('Choose distinct native head nodes')
 if not generation.get('finishedUtc') or len(frames)!=len(expected) or set(poses)!=set(expected):
  raise ValueError('Completed generation for the exact requested native subset required')
 rows=sorted(frames,key=lambda n:NODES.index((n['yaw'],n['pitch'])))
 for row in rows:
  p=Path(row['rgb'])
  if p.suffix.lower()!='.png' or p.resolve().suffix.lower()!='.png' or sha(p)!=row['sha256']:
   raise ValueError('Changed or invalid lossless RGB master')
  with Image.open(p) as image:
   if image.size!=(768,768):raise ValueError('Native 768 RGB masters required')
   image.verify()
 tick=time.perf_counter();out.mkdir(parents=True)
 report=dict(status='running',generationReceiptSha256=sha(generation_receipt),
     alphaAlgorithm='gray-plate/grabcut/closed-form matte/refine v1',
     scriptSha256=sha(__file__),alphaAlgorithmSha256=sha(Path(__file__).with_name('head_matting.py')),
     opencv=cv2.__version__,targetPackUsed=False,sourceRgbEdited=False,
     visualAccepted=False,expressionsCovered=False,expectedPoses=expected,rows=[])
 json_write(out/'receipt.json',report)
 try:
  for row in rows:
   i=NODES.index((row['yaw'],row['pitch']))
   t=time.perf_counter();image=cv2.imread(row['rgb'],cv2.IMREAD_COLOR)
   if image is None:raise ValueError('Cannot decode original RGB')
   cv2.setRNGSeed(0) # Independent and deterministic GrabCut initialization per frame.
   distance,plate=gray_plate(image);coarse,coarse_stats=coarse_subject(image,distance)
   alpha,stats=recover_alpha(image,coarse);a=np.uint8(np.rint(alpha*255))
   if a[0,0]!=0 or a[384,384]==0 or a.max()!=255:raise ValueError('Invalid central face/background alpha')
   rgba=np.zeros((768,768,4),np.uint8);rgba[:,:,3]=a
   file=out/f'{i}.alpha.png';Image.fromarray(rgba).save(file)
   report['rows'].append(dict(pointId=i,yaw=row['yaw'],pitch=row['pitch'],
     sourceRgbSha256=row['sha256'],file=file.name,sha256=sha(file),bytes=file.stat().st_size,
     decodedAlphaSha256=hashlib.sha256(a.tobytes()).hexdigest(),seconds=time.perf_counter()-t,
     **plate,**coarse_stats,**stats))
   json_write(out/'receipt.json',report)
  report.update(status='complete',seconds=time.perf_counter()-tick)
 except Exception as error:
  report.update(status='failed',error=str(error));json_write(out/'receipt.json',report);raise
 json_write(out/'receipt.json',report);return report

if __name__=='__main__':
 ap=argparse.ArgumentParser(description=__doc__)
 ap.add_argument('--generation',type=Path,required=True);ap.add_argument('--output',type=Path,required=True)
 ap.add_argument('--pose',action='append',help='Exact native yaw,pitch subset; default all17')
 a=ap.parse_args();poses=[tuple(map(float,p.split(','))) for p in a.pose] if a.pose else None
 r=matte_head_views(a.generation,a.output,poses)
 print(json.dumps({k:r[k] for k in ('status','seconds')}))
