"""Extract approved local RGB edits. No recolouring, inference or resizing."""
import sys
if not __debug__:raise RuntimeError('Makeup authoring validation requires Python without optimization (-O)')

from pathlib import Path
import argparse,json,io
import numpy as np
from PIL import Image
from input_snapshot import read_snapshot

def rgba(p):return np.array(Image.open(p).convert('RGBA'))
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('request');args=parser.parse_args()
request=json.loads(Path(args.request).read_text());rows=[]
for row in request['images']:
 source,edited,mask=map(Path,[row['source'],row['edited'],row['mask']])
 edited_bytes=read_snapshot(edited,row['imageSha256']);mask_bytes=read_snapshot(mask,row['maskSha256'])
 a,b=rgba(source),rgba(io.BytesIO(edited_bytes));m=np.array(Image.open(io.BytesIO(mask_bytes)).convert('L'))
 assert a.shape==b.shape and list(a.shape[1::-1])==row['size']and m.shape==a.shape[:2],'Dimensions changed'
 assert np.all((m==0)|(m==255)),'Support mask must be binary'
 assert np.array_equal(a[:,:,3],b[:,:,3]),'Person alpha changed'
 changed=np.any(a[:,:,:3]!=b[:,:,:3],axis=2)
 assert changed.any()and np.array_equal(a[m==0],b[m==0]),'RGB outside reviewed support changed'
 assert np.all(a[:,:,3][changed]>0),'Hidden background RGB changed'
 if row['group']=='mouth':assert np.array_equal(a[128:],b[128:]),'Oral interior changed'
 ys,xs=np.nonzero(changed);x0,y0,x1,y1=map(int,[xs.min(),ys.min(),xs.max()+1,ys.max()+1])
 pixels=b[y0:y1,x0:x1].copy();support=changed[y0:y1,x0:x1]
 pixels[:,:,3]=np.where(support,255,0);pixels[~support,:3]=0
 output=Path(row['output']);buffer=io.BytesIO()
 mode=request['encoding'];assert mode in ['lossless','webp90']
 Image.fromarray(pixels).save(buffer,format='WEBP',lossless=mode=='lossless',quality=100 if mode=='lossless' else 90,exact=True,method=6)
 payload=buffer.getvalue();output.write_bytes(payload);decoded=rgba(output)
 assert np.array_equal(decoded[:,:,3],pixels[:,:,3]),'Copy mask changed in compression'
 if mode=='lossless':assert np.array_equal(decoded,pixels),'Lossless RGB changed'
 delta=np.abs(decoded[:,:,:3].astype(float)-pixels[:,:,:3])[support]
 raw=output.with_suffix('.rgba');raw.write_bytes(decoded.tobytes())
 rows.append(dict(group=row['group'],index=row['index'],size=[x1-x0,y1-y0],destination=[x0,y0],image=str(output),rgba=str(raw),bytes=len(payload),changedPixels=int(changed.sum()),maximumRgbError=float(delta.max()),meanRgbError=float(delta.mean()),originalAlphaExact=True,oralInteriorExact=True,skinOutsideMaskExact=True))
Path(request['report']).write_text(json.dumps(dict(encoding=request['encoding'],images=rows,patchBytes=sum(r['bytes']for r in rows)),indent=2)+'\n')
