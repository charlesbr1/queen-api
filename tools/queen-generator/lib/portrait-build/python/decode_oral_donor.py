"""Decode bound 256x128 straight-alpha donor bands to premultiplied bytes."""
import hashlib
import json
from pathlib import Path
import sys
import numpy as np
from PIL import Image

for item in json.loads(Path(sys.argv[1]).read_text()):
    source=Path(item['source']['path']);data=source.read_bytes()
    if hashlib.sha256(data).hexdigest()!=item['source']['sha256']:
        raise ValueError('Oral donor layer changed')
    with Image.open(source) as image:
        if image.mode!='RGBA' or image.size!=(256,128):
            raise ValueError('RGBA256x128 donor layer required')
        rgba=np.array(image)
    rgba[:,:,:3]=np.rint(rgba[:,:,:3].astype(float)*rgba[:,:,3:]/255).astype(np.uint8)
    with Path(item['output']).open('xb') as file:file.write(rgba.tobytes())
