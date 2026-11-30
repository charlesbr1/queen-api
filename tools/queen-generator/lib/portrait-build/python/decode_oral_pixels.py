"""Decode source materials before delivery compression; preserve alpha exactly."""
import json
import sys
from pathlib import Path
import numpy as np
from PIL import Image

for row in json.loads(Path(sys.argv[1]).read_text()):
    image = Image.open(row['source']).convert('RGBA')
    if image.size != (256, 256):
        raise ValueError('Expected a 256px oral material')
    rgba = np.asarray(image).copy()
    rgba[:, :, :3] = np.floor(rgba[:, :, :3].astype(float) * rgba[:, :, 3:4] / 255 + .5).astype(np.uint8)
    Path(row['pixels']).write_bytes(rgba.tobytes())
