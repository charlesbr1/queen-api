"""Author mouth makeup with per-queen reviewed masks and frozen colour calibration.

Requires numpy, scipy, Pillow and opencv-python-headless. Produces lossless PNG
edits, not a .queen. Contours are explicit inputs, never copied from Vesper.
"""
import sys
if not __debug__:raise RuntimeError('Makeup authoring validation requires Python without optimization (-O)')

import argparse,hashlib,json,io
from pathlib import Path
import numpy as np
import cv2
from PIL import Image
from scipy.interpolate import PchipInterpolator
from input_snapshot import read_snapshot,digest_bytes

parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--recipe',required=True);parser.add_argument('--out',required=True);parser.add_argument('--calibration');args=parser.parse_args()
recipe_path=Path(args.recipe).resolve();root=recipe_path.parent;recipe_bytes=read_snapshot(recipe_path);r=json.loads(recipe_bytes)
assert r['schema']=='queen.makeup.mouth-paint.v1'
out=Path(args.out).resolve();out.mkdir(exist_ok=False)
sha=lambda p:hashlib.sha256(Path(p).read_bytes()).hexdigest()
def checked(record):
 return read_snapshot((root/record['file']).resolve(),record['sha256'])
def image(data):return np.array(Image.open(io.BytesIO(data)).convert('RGBA'))
def lab(a):return cv2.cvtColor(a[:,:,:3].astype(np.float32)/255,cv2.COLOR_RGB2LAB)
def masks(data,size):
 with Image.open(io.BytesIO(data)) as source:
  assert source.mode=='RGB','Lip masks must be RGB PNG weights; transparent or palette masks are ambiguous'
  a=np.array(source)
 assert a.shape[:2]==size
 assert np.all(a[:,:,2]==0)and np.all(a[:,:,0].astype(int)+a[:,:,1]<=255),'Invalid upper/lower support'
 return a[:,:,:2].astype(float)/255
inventory_file=(root/r['inventory']).resolve();inv=json.loads(inventory_file.read_text());assert inv['schema']=='queen.makeup.inventory.v1'
source_root=inventory_file.parent;entries={(e['group'],e['index']):e for e in inv['images']}
reference=image(checked(r['reference']));reference_weights=masks(checked(r['referenceMask']),reference.shape[:2])
front_entry=entries[('portrait',0)];front_file=source_root/front_entry['file'];front_bytes=read_snapshot(front_file,front_entry['sha256'])
front=image(front_bytes);front_weights=masks(checked(r['calibrationMask']),front.shape[:2]);source_lab=lab(front);target_lab=lab(reference)
if args.calibration:
 calibration=json.loads(read_snapshot(args.calibration));assert calibration['baseImageSha256']==front_entry['sha256']and calibration['referenceSha256']==r['reference']['sha256'],'Calibration belongs to another queen/reference'
else:
 branches=[]
 for branch in range(2):
  a=source_lab[front_weights[:,:,branch]>.95];b=target_lab[reference_weights[:,:,branch]>.95];assert len(a)>=32 and len(b)>=32,'Insufficient reviewed lip samples'
  q=[2,10,25,50,75,90,98];x=np.percentile(a[:,0],q);y=np.percentile(b[:,0],q);assert np.all(np.diff(x)>0),'Degenerate tonal calibration'
  branches.append(dict(sourceL=x.tolist(),targetL=y.tolist(),sourceAB=np.median(a[:,1:],axis=0).tolist(),targetAB=np.median(b[:,1:],axis=0).tolist(),chromaGain=np.clip(np.std(b[:,1:],axis=0)/np.maximum(np.std(a[:,1:],axis=0),1),.45,1.15).tolist()))
 calibration=dict(schema='queen.makeup.lip-calibration.v1',baseImageSha256=front_entry['sha256'],referenceSha256=r['reference']['sha256'],branches=branches)
calibration_bytes=(json.dumps(calibration,indent=2)+'\n').encode();(out/'calibration.json').write_bytes(calibration_bytes);records=[]
lower_lip_detail = r.get('lowerLipDetail')
if lower_lip_detail is not None:
 assert set(lower_lip_detail) == {'mask','lightnessStart','lightnessReduction','redTarget','warmthTarget'}
 with Image.open(io.BytesIO(checked(lower_lip_detail['mask']))) as image_mask:
  assert image_mask.mode == 'L', 'Lower lip detail requires a grayscale mask'
  detail_weights = np.asarray(image_mask, dtype=float)/255
 assert detail_weights.shape == (256,256) and not detail_weights[:64].any() and not detail_weights[128:].any()
 lightness_start = float(lower_lip_detail['lightnessStart'])
 lightness_reduction = float(lower_lip_detail['lightnessReduction'])
 red_target = float(lower_lip_detail['redTarget'])
 warmth_target = float(lower_lip_detail['warmthTarget'])
 assert 0 <= lightness_start <= 80 and 0 <= lightness_reduction <= 20
 assert 0 <= red_target <= 50 and 0 <= warmth_target <= 50
for row in r['images']:
 key=(row['group'],row['index']);e=entries[key];source=source_root/e['file']
 a=image(read_snapshot(source,e['sha256']));weight=masks(checked(row['mask']),a.shape[:2]);support=np.max(weight,axis=2)>0
 assert support.any()and np.all(a[:,:,3][support]>0),'Mask paints empty background'
 if row['group']=='mouth':assert not support[128:].any(),'Mask enters oral interior'
 values=lab(a);target=values.astype(float)
 for branch,c in enumerate(calibration['branches']):
  x,y=np.array(c['sourceL']),np.array(c['targetL']);L=values[:,:,0];curve=PchipInterpolator(x,y,extrapolate=False);mapped=curve(np.clip(L,x[0],x[-1]))
  lo=np.clip((y[1]-y[0])/(x[1]-x[0]),.3,1.5);hi=np.clip((y[-1]-y[-2])/(x[-1]-x[-2]),.3,1.5)
  mapped=np.where(L<x[0],y[0]+(L-x[0])*lo,mapped);mapped=np.where(L>x[-1],y[-1]+(L-x[-1])*hi,mapped)
  adjusted=values.copy();adjusted[:,:,0]=mapped;adjusted[:,:,1:]=np.array(c['targetAB'])+(values[:,:,1:]-np.array(c['sourceAB']))*np.array(c['chromaGain'])
  target+=weight[:,:,branch,None]*(adjusted-values)
 if lower_lip_detail is not None and row['group'] == 'mouth':
  detail = detail_weights * weight[:,:,1]
  target[:,:,0] -= detail * lightness_reduction * np.clip((target[:,:,0]-lightness_start)/20, 0, 1)
  target[:,:,1] += detail * np.clip(red_target-target[:,:,1], 0, 11)
  target[:,:,2] -= detail * np.clip(target[:,:,2]-warmth_target, 0, 4)
 rgb=np.rint(np.clip(cv2.cvtColor(target.astype(np.float32),cv2.COLOR_LAB2RGB),0,1)*255).astype(np.uint8);b=a.copy();b[support,:3]=rgb[support]
 assert np.array_equal(a[~support],b[~support])and np.array_equal(a[:,:,3],b[:,:,3])
 dest=out/(row['group']+'-'+str(row['index'])+'.png');Image.fromarray(b).save(dest)
 records.append(dict(group=row['group'],index=row['index'],output=dest.name,sha256=sha(dest),skinOutsideMaskExact=True,alphaExact=True))
(out/'paint-report.json').write_text(json.dumps(dict(baseSha256=inv['baseSha256'],recipeSha256=digest_bytes(recipe_bytes),calibrationSha256=digest_bytes(calibration_bytes),images=records,visualApproved=False),indent=2)+'\n')
print(json.dumps({'images':len(records),'output':str(out),'visualApproved':False}))
