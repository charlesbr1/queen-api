"""Materialize reviewed body masters. Photographs use watermarked WebP90.
Numeric mask fields are exported exactly, outside the photographic codec."""
import sys,json,hashlib
from pathlib import Path
from PIL import Image
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'portrait-build' / 'python'))
from encode_runtime_images import encode
from runtime_watermark import OWNER

request=json.loads(Path(sys.argv[1]).read_text());report=[];photos=[]
for row in request:
 data=Path(row['source']).read_bytes()
 if hashlib.sha256(data).hexdigest()!=row['sha256']:raise ValueError('Body master changed: '+row['source'])
 with Image.open(row['source']) as im:
  if im.format!='PNG' or (im.mode not in ['RGB','RGBA'] and not(row['role']=='mask' and im.mode=='L')):raise ValueError('Reviewed PNG RGB/RGBA master or grayscale mask required')
  if im.size!=tuple(row['size']) or max(im.size)>1536:raise ValueError('Unregistered body master')
  pixels=np.array(im.convert('RGBA'))
 if row['role']=='mask':
  p=pixels.copy();p[:,:,:3]=((p[:,:,:3].astype(np.uint16)*p[:,:,3:4]+127)//255).astype(np.uint8)
  Path(row['output']).write_bytes(p.tobytes());report.append({'key':row['name'],'role':'mask','alphaExact':True,'numericFieldsExact':True});continue
 photos.append(dict(key=row['name'], role='photo', source=row['source'], output=row['output']))
photo_request=Path(sys.argv[1]+'.photos.json');photo_report=Path(sys.argv[1]+'.photos.report.json')
photo_request.write_text(json.dumps(dict(mode='webp90',strictWebp90=True,images=photos,report=str(photo_report),
                                       watermark=dict(enabled=True,owner=OWNER,scheme='trustmark-q'))))
encode(photo_request)
report.extend({**row, 'role': 'texture', 'quality': 90, 'format': 'webp'} for row in json.loads(photo_report.read_text()))
Path(sys.argv[1]+'.report.json').write_text(json.dumps(report))
print(json.dumps(report))
