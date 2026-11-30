"""Normalize an already preserved native photograph without changing its bytes.

This separate entry keeps historical ingestion helpers and their source-bound
receipts immutable. It performs the same declared square Lanczos measurement
normalization; it is not a photographic or anatomical retouch.
"""
import argparse
import hashlib
import io
import json
from pathlib import Path
from PIL import Image
from native_image_alpha import normalize_channels, alpha_description


def record(path):
    path=Path(path).resolve();data=path.read_bytes()
    return dict(path=str(path),sha256=hashlib.sha256(data).hexdigest(),bytes=len(data))


def normalize(native,output,receipt,require_transparency=False):
    native,output,receipt=map(lambda p:Path(p).resolve(),[native,output,receipt])
    if output==native or receipt in [native,output] or output.exists() or receipt.exists():
        raise ValueError('Distinct fresh normalized image and receipt required')
    source=record(native);raw=native.read_bytes()
    if hashlib.sha256(raw).hexdigest()!=source['sha256']:
        raise ValueError('Native source changed')
    alpha_path=output.with_name(output.stem+'-alpha.png')
    with Image.open(io.BytesIO(raw)) as image:
        if image.mode == 'RGBA' and image.format != 'PNG':
            raise ValueError('Preserved native PNG required')
        normalized, alpha = normalize_channels(image, require_transparency)
        description = alpha_description(image, alpha) if alpha is not None else None
    if alpha is not None and alpha_path.exists():
        raise ValueError('Fresh native alpha output required')
    with output.open('xb') as stream:
        normalized.save(stream,format='PNG')
    if record(native)!=source:
        raise ValueError('Native source changed during normalization')
    result=dict(schema='queen.assisted-photo-normalization.v1',operation='square-lanczos-to-768-v1',source=source,output=record(output),originalPreserved=True,creativeRetouch=False,helper=record(__file__))
    if alpha is not None:
        with alpha_path.open('xb') as stream: alpha.save(stream,format='PNG')
        result['nativeAlpha']=dict(output=record(alpha_path),description=description)
        result['alphaHelper']=record(Path(__file__).with_name('native_image_alpha.py'))
    with receipt.open('x') as stream:
        json.dump(result,stream,indent=2,allow_nan=False);stream.write('\n')
    return result


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ['native','output','receipt']:parser.add_argument('--'+name,type=Path,required=True)
    parser.add_argument('--require-transparency',action='store_true')
    args=parser.parse_args();print(json.dumps(normalize(args.native,args.output,args.receipt,args.require_transparency)))
