"""Decode style checks for Node's exact runtime copy/region validation."""
from pathlib import Path
import json,sys
import numpy as np
from PIL import Image
from materialize_media import materialize_rgba,labial_source_coverage

request=json.loads(Path(sys.argv[1]).read_text())
for row in request['images']:
    base=materialize_rgba(row['input'],row['sourceSize'],row['virtualSize'],row.get('regions'))
    if row.get('role')=='labial-attachment':raise ValueError('Labial attachment is jewelry, not a cosmetic lip target')
    if row['category']=='mouth' and row['group']=='mouth' and not labial_source_coverage(base)['continuous']:
        raise ValueError('Labial source has internal alpha gaps; repair the .queen before using this style')
    patch=np.array(Image.open(row['patch']).convert('RGBA'))
    if list(patch.shape[1::-1])!=row['patchSize']:raise ValueError('Patch dimensions changed')
    Path(row['baseRgba']).write_bytes(base.tobytes())
    Path(row['patchRgba']).write_bytes(patch.tobytes())
