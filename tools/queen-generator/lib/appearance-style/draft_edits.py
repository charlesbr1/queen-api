"""Prepare local differences for review; never declares a style approved."""
import sys
if not __debug__:raise RuntimeError('Makeup authoring validation requires Python without optimization (-O)')

import json,hashlib,io
from pathlib import Path
from PIL import Image
import numpy as np
from input_snapshot import read_snapshot,digest_bytes
from materialize_media import labial_source_coverage
r=json.loads(Path(sys.argv[1]).read_text());out=Path(r['out']);out.mkdir(exist_ok=False);images=[]
sha=lambda p:hashlib.sha256(Path(p).read_bytes()).hexdigest()
if r['category']=='mouth':
 for item in r['inventory']['images']:
  if item['group']!='mouth' or item.get('role')=='labial-attachment':continue
  data=read_snapshot(Path(r['inventoryDirectory'])/item['file'],item['sha256'])
  coverage=labial_source_coverage(np.array(Image.open(io.BytesIO(data)).convert('RGBA')))
  if not coverage['continuous']:
   raise ValueError('Labial source has internal alpha gaps: mouth-'+str(item['index'])+'. Repair and re-inventory the whole .queen before authoring makeup. '+json.dumps(coverage['branches']))
for item in r['inventory']['images']:
 # Inventory roles may share an identical immutable source PNG. Edited files
 # remain independent and are named by their explicit role, not that source.
 name=item['group']+'-'+str(item['index'])
 choices=[Path(r['edited'])/(name+ext)for ext in ['.png','.webp']]
 found=[p for p in choices if p.is_file()]
 if not found:continue
 assert len(found)==1,'Ambiguous edited image: '+name
 source=Path(r['inventoryDirectory'])/item['file'];edit=found[0]
 source_bytes=read_snapshot(source,item['sha256']);edited_bytes=read_snapshot(edit)
 a=np.array(Image.open(io.BytesIO(source_bytes)).convert('RGBA'));b=np.array(Image.open(io.BytesIO(edited_bytes)).convert('RGBA'))
 if r['category']=='mouth' and item['group']=='mouth':
  if item.get('role')=='labial-attachment':raise ValueError('Labial attachment is jewelry, not lip pigment: '+name)
  coverage=labial_source_coverage(a)
  if not coverage['continuous']:
   raise ValueError('Labial source has internal alpha gaps: '+name+'. Repair and re-inventory the .queen before authoring its makeup. '+json.dumps(coverage['branches']))
 assert a.shape==b.shape and np.array_equal(a[:,:,3],b[:,:,3]),'Image size/alpha changed: '+name
 changed=np.any(a[:,:,:3]!=b[:,:,:3],axis=2)
 if not changed.any():continue
 assert np.all(a[:,:,3][changed]>0),'Retouch changes transparent background: '+name
 if item['group']=='mouth':assert np.array_equal(a[128:],b[128:]),'Oral interior changed: '+name
 mask=out/(name+'.support.png');Image.fromarray(np.where(changed,255,0).astype(np.uint8)).save(mask)
 images.append(dict(group=item['group'],index=item['index'],file=str(edit.resolve()),imageSha256=digest_bytes(edited_bytes),mask=mask.name,maskSha256=sha(mask),**({'baseImageSha256':item['imageSha256'],'sourceSize':item['sourceSize'],'virtualSize':item['virtualSize'],'regions':item['regions']}if 'imageSha256'in item else {})))
assert images,'No local RGB differences found'
edits=dict(schema='queen.makeup.edits.v1',baseSha256=r['inventory']['baseSha256'],images=images)
file=out/'edits.json';file.write_text(json.dumps(edits,indent=2)+'\n')
qa=['closedZero','closureTransition','roundAndWide','cornersAndRotations','paleRimMidpoint','skinAndOralPreserved']if r['category']=='mouth'else['openAndClosedEyes','gazeAndWinks','cornersAndRotations','skinAndIrisPreserved']
advisories=[dict(group=i['group'],index=i['index'],**i['lipReview'])for i in r['inventory']['images']if 'lipReview'in i]
review=dict(schema='queen.makeup.review.v1',id=r['id'],name=r['name'],category=r['category'],approved=False,baseSha256=edits['baseSha256'],editsSha256=sha(file),reference=dict(file=r['reference'],sha256=sha(r['reference'])),qa=dict.fromkeys(qa,False))
(out/'inventory-review-advisories.json').write_text(json.dumps(advisories,indent=2)+'\n')
(out/'review.json').write_text(json.dumps(review,indent=2)+'\n')
print(json.dumps({'images':len(images),'edits':str(file),'review':str(out/'review.json'),'approved':False}))
