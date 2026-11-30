"""Encode numeric 8-bit maps losslessly. Never edit photographic hair RGB."""
import argparse,json,io
from pathlib import Path
from PIL import Image
p=argparse.ArgumentParser();p.add_argument('--input',type=Path,required=True);p.add_argument('--output',type=Path,required=True);p.add_argument('--channels',type=int,choices=[1,2],required=True);p.add_argument('--decode',action='store_true');a=p.parse_args()
if a.decode:
 im=Image.open(a.input);assert im.size==(768,768);rgba=im.convert('RGBA').tobytes();assert all(rgba[i*4+3]==255 for i in range(768*768))
 raw=bytes(rgba[i*4+c]for i in range(768*768)for c in range(a.channels))
 with a.output.open('xb')as f:f.write(raw)
 print(json.dumps({'channels':a.channels,'bytes':len(raw)}));raise SystemExit(0)
raw=a.input.read_bytes();assert len(raw)==768*768*a.channels
rgba=bytearray(768*768*4)
for i in range(768*768):
 for c in range(a.channels):rgba[i*4+c]=raw[i*a.channels+c]
 rgba[i*4+3]=255
im=Image.frombytes('RGBA',(768,768),bytes(rgba));out=io.BytesIO();im.save(out,format='WEBP',lossless=True,exact=True,method=6)
decoded=Image.open(io.BytesIO(out.getvalue())).convert('RGBA').tobytes();assert all(decoded[i*4+c]==raw[i*a.channels+c]for i in range(768*768)for c in range(a.channels))
with a.output.open('xb')as f:f.write(out.getvalue())
print(json.dumps({'channels':a.channels,'bytes':len(out.getvalue()),'pixelsExact':True}))
