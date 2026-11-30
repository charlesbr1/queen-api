"""Explicit experimental source-wide chromatic preparation, before sampling.

No coefficients or subject masks live here. Original records remain originals.
The receipt is replayed against decoded pixels, not trusted as a hash assertion.
"""
import json
import os
import io
import hashlib
import stat
from pathlib import Path
import numpy as np
from PIL import Image
from fit_observed_hair_outline import record, need

TRANSFORM = 'linear-srgb-diagonal-preserve-y-compress-neutral-v1'


class VerifiedBytes(io.BytesIO):
    """PNG decoders and JSON consumers read the same bytes that were hashed."""
    def __init__(self,raw,record_value):
        super().__init__(raw);self.record=record_value
    def read_bytes(self):return self.getvalue()
    def read_text(self):return self.getvalue().decode('utf-8')


def read_verified(file,expected=None,limit=64*1024*1024):
    file=Path(file)
    need(file.is_absolute() and not any(part.lower().endswith(('.queen','.p')) for part in file.parts),
         'Photometry file type/size exceeds bound')
    # Open each directory relative to its already-open parent. No pathname is
    # reopened for decoding and no component may resolve through a symlink.
    fd=os.open('/',os.O_RDONLY|os.O_DIRECTORY)
    try:
        for component in file.parts[1:-1]:
            child=os.open(component,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW,dir_fd=fd)
            os.close(fd);fd=child
        child=os.open(file.name,os.O_RDONLY|os.O_NOFOLLOW,dir_fd=fd)
        os.close(fd);fd=child
        info=os.fstat(fd)
        need(stat.S_ISREG(info.st_mode) and 0<info.st_size<=limit,'Photometry file type/size exceeds bound')
        if expected is not None:need(info.st_size==expected['bytes'],'Photometry file size changed')
        parts=[];remaining=info.st_size
        while remaining:
            block=os.read(fd,min(remaining,65536));need(block,'Photometry file truncated during read')
            parts.append(block);remaining-=len(block)
        need(not os.read(fd,1),'Photometry file grew during read')
        raw=b''.join(parts);actual=dict(path=str(file),sha256=hashlib.sha256(raw).hexdigest(),bytes=len(raw))
        need(expected is None or actual==expected,'Photometry input bytes changed')
        return VerifiedBytes(raw,actual)
    except OSError as error:
        raise ValueError('Photometry file cannot be opened without symlinks') from error
    finally:os.close(fd)


def checked(value):
    need(isinstance(value,dict) and set(value)=={'path','sha256','bytes'} and type(value['bytes']) is int and 0<value['bytes']<=64*1024*1024,
         'Exact bounded photometry file record required')
    return read_verified(value['path'],expected=value,limit=value['bytes'])


def input_document(file):
    content=read_verified(file,limit=4*1024*1024)
    return json.loads(content.read_text()),content.record


def calibration(spec):
    evidence=json.loads(checked(spec['evidence']).read_text())
    need(set(evidence)=={'kind','sourceNormalized','reference','transform','method','measurements','parameterReview'} and
         evidence['kind']=='queen.source-photometry-calibration.v1' and
         all(evidence[k]==spec[k] for k in ['sourceNormalized','reference','transform']) and
         isinstance(evidence['method'],str) and 1<=len(evidence['method'])<=1024 and
         isinstance(evidence['measurements'],list) and 1<=len(evidence['measurements'])<=16,
         'Photometry calibration must bind source, reference, parameters and measurements')
    for r in evidence['measurements']:checked(r)
    review=json.loads(checked(evidence['parameterReview']).read_text())
    need(review.get('kind')=='queen.source-photometry-parameter-review.v1' and
         all(review.get(k)==spec[k] for k in ['sourceNormalized','reference','transform']) and
         review.get('scope')=='experimental-only' and review.get('productionAccepted') is False,
         'Photometry parameter review differs or claims qualification')
    return evidence


def implementations():
    root=Path(__file__).resolve().parent
    return {name:record(root/name) for name in ['fit_observed_hair_outline.py',
        'prepare_observed_contact_photo.py','prepare_observed_inner_hairline.py','prepare_observed_hair_coverage.py','verify_source_photometry.py']}


def transform(rgb, policy):
    need(rgb.dtype == np.uint8 and rgb.ndim == 3 and rgb.shape[2] == 3, 'Straight uint8 RGB required')
    if isinstance(policy,dict) and policy.get('kind')=='linear-srgb-semantic-diagonal-v1':
        import cv2
        need(set(policy)=={'kind','labels','groups','featherPixels'},'Explicit semantic photometry required')
        labels=np.array(Image.open(checked(policy['labels'])))
        need(labels.dtype==np.uint8 and labels.shape==rgb.shape[:2] and labels.max()<=18,'Native semantic photometry labels differ')
        sigma=policy['featherPixels'];need(type(sigma) in (int,float) and 0<sigma<=4,'Bounded semantic photometry feather required')
        need(isinstance(policy['groups'],list) and 1<=len(policy['groups'])<=4,'Bounded semantic photometry groups required')
        used=set();v=rgb.astype(np.float64)/255
        linear=np.where(v<=.04045,v/12.92,((v+.055)/1.055)**2.4);result=linear.copy()
        for group in policy['groups']:
            need(set(group)=={'classes','gains','preserveLuminance'},'Exact semantic photometry group required')
            classes=group['classes'];need(isinstance(classes,list) and classes and all(type(k) is int and 0<=k<=18 for k in classes) and len(set(classes))==len(classes) and not used.intersection(classes),'Disjoint semantic photometry groups required');used.update(classes)
            need(isinstance(group['gains'],list) and all(type(v) in (int,float) for v in group['gains']),'Numeric semantic gains required')
            gains=np.asarray(group['gains'],dtype=np.float64)
            need(gains.shape==(3,) and np.isfinite(gains).all() and np.all((gains>=1/16)&(gains<=16)) and type(group['preserveLuminance']) is bool,'Finite semantic photometry gains required')
            changed=linear*gains
            y=linear@np.array([.2126,.7152,.0722])
            if group['preserveLuminance']:
                cy=changed@np.array([.2126,.7152,.0722]);changed*=np.divide(y,cy,out=np.zeros_like(y),where=cy>0)[...,None]
            cy=changed@np.array([.2126,.7152,.0722]);need(np.max(cy)<=1+1e-12,'Semantic photometry exposure clips luminance')
            peak=changed.max(2);compression=np.divide(1-cy,peak-cy,out=np.ones_like(cy),where=peak>1)
            changed=cy[...,None]+np.minimum(1,compression)[...,None]*(changed-cy[...,None])
            mask=cv2.GaussianBlur(np.isin(labels,classes).astype(np.float64),(0,0),sigma)
            result+=(changed-linear)*mask[...,None]
        result=np.clip(result,0,1);encoded=np.where(result<=.0031308,result*12.92,1.055*result**(1/2.4)-.055)
        return np.uint8(np.rint(np.clip(encoded,0,1)*255))
    need(isinstance(policy, dict) and set(policy) == {'kind', 'gains'} and policy['kind'] == TRANSFORM,
         'Unknown source photometry transform')
    need(isinstance(policy['gains'],list) and all(type(v) in (int,float) for v in policy['gains']),
         'Numeric photometry gains required')
    gains = np.asarray(policy['gains'], dtype=np.float64)
    need(gains.shape == (3,) and np.isfinite(gains).all() and np.all((gains >= 1/16) & (gains <= 16)),
         'Photometry gains must be finite and within [1/16,16]')
    need(rgb.dtype == np.uint8 and rgb.ndim == 3 and rgb.shape[2] == 3, 'Straight uint8 RGB required')
    v = rgb.astype(np.float64)/255
    linear = np.where(v <= .04045, v/12.92, ((v+.055)/1.055)**2.4)
    weights = np.array([.2126, .7152, .0722])
    y = linear @ weights
    corrected = linear*gains
    cy = corrected @ weights
    corrected *= np.divide(y, cy, out=np.zeros_like(y), where=cy > 0)[..., None]
    peak = corrected.max(2)
    compression = np.divide(1-y, peak-y, out=np.ones_like(y), where=peak > 1)
    corrected = y[..., None] + np.minimum(1, compression)[..., None]*(corrected-y[..., None])
    corrected = np.clip(corrected, 0, 1)
    encoded = np.where(corrected <= .0031308, corrected*12.92, 1.055*corrected**(1/2.4)-.055)
    return np.uint8(np.rint(np.clip(encoded, 0, 1)*255))


def pixels(r):
    with Image.open(checked(r)) as image:
        need(image.mode in ('RGB', 'RGBA') and 64 <= image.width <= 2048 and image.width == image.height,
             'Photometry requires square native RGB or RGBA PNG')
        need(image.format == 'PNG', 'Lossless PNG photometry required')
        return np.array(image)


def prepare(file, output):
    file, output = Path(file).absolute(), Path(output).resolve()
    scope = Path(os.environ['QUEEN_OFFLINE_STAGE_ROOT']).resolve()
    need(output.is_relative_to(scope) and not output.exists(), 'Fresh confined photometry output required')
    spec,input_record = input_document(file)
    need(set(spec) == {'kind', 'sourceNormalized', 'foreground', 'reference', 'evidence', 'transform','antecedents','antecedentAuthoring'} and
         spec['kind'] == 'queen.source-photometry-input.v1', 'Explicit source photometry input required')
    for key in ['sourceNormalized', 'foreground', 'reference', 'evidence']:
        checked(spec[key])
    calibration(spec)
    original = pixels(spec['sourceNormalized']); foreground = pixels(spec['foreground'])
    need(original.shape[2] == 3 and foreground.shape[:2] == original.shape[:2], 'Photometry source dimensions differ')
    derived = transform(original, spec['transform'])
    fg = foreground.copy(); fg[:, :, :3] = transform(foreground[:, :, :3], spec['transform'])
    output.mkdir()
    Image.fromarray(derived).save(output/'normalized.png')
    Image.fromarray(fg).save(output/'foreground.png')
    receipt = dict(kind='queen.source-photometry.v1', input=input_record, tool=record(__file__),
                   sourceNormalized=spec['sourceNormalized'], foreground=spec['foreground'], reference=spec['reference'],
                   evidence=spec['evidence'], transform=spec['transform'], derivedNormalized=record(output/'normalized.png'),
                   derivedForeground=record(output/'foreground.png'), antecedents=spec['antecedents'],antecedentAuthoring=spec['antecedentAuthoring'],
                   implementations=implementations(), productionAccepted=False)
    for key in ['sourceNormalized', 'foreground', 'reference', 'evidence']:
        checked(spec[key])
    checked(input_record)
    (output/'report.json').write_text(json.dumps(receipt, indent=2)+'\n')
    return receipt


def verify(receipt_record):
    receipt = json.loads(checked(receipt_record).read_text())
    need(set(receipt) == {'kind','input','tool','sourceNormalized','foreground','reference','evidence','transform',
                         'derivedNormalized','derivedForeground','antecedents','antecedentAuthoring','implementations','productionAccepted'} and
         receipt['kind'] == 'queen.source-photometry.v1' and receipt['productionAccepted'] is False,
         'Experimental photometry receipt required')
    need(receipt['tool'] == record(__file__), 'Photometry implementation changed since preparation')
    need(receipt['implementations']==implementations(), 'Photometry sampling/helper implementation changed since preparation')
    spec = json.loads(checked(receipt['input']).read_text())
    need(spec.get('kind') == 'queen.source-photometry-input.v1' and
         all(spec.get(key) == receipt[key] for key in ['sourceNormalized','foreground','reference','evidence','transform','antecedents','antecedentAuthoring']),
         'Photometry receipt differs from its input')
    checked(receipt['reference']); calibration(receipt)
    checked(receipt['antecedentAuthoring'])
    need(set(receipt['antecedents'])=={'material','coverage'},'Both photometry antecedents required')
    for ancestor in receipt['antecedents'].values():
        need(set(ancestor)=={'preparation','toolSnapshot'},'Exact antecedent preparation/snapshot required')
        prior=json.loads(checked(ancestor['preparation']).read_text())
        snapshot=checked(ancestor['toolSnapshot'])
        need(snapshot.record['sha256']==prior['tool']['sha256'] and snapshot.record['bytes']==prior['tool']['bytes'],
             'Historical preparation tool snapshot differs')
    for original_key, derived_key in [('sourceNormalized','derivedNormalized'), ('foreground','derivedForeground')]:
        original, derived = pixels(receipt[original_key]), pixels(receipt[derived_key])
        expected = original.copy(); expected[:, :, :3] = transform(original[:, :, :3], receipt['transform'])
        need(np.array_equal(derived, expected), 'Photometry derived pixels fail exact replay (RGB/alpha)')
    checked(receipt_record)
    return receipt


def prepared_rgb(receipt_record, source_record, original_record, original_pixels, role):
    receipt = verify(receipt_record)
    need(role in ('normalized', 'foreground') and receipt['sourceNormalized'] == source_record,
         'Photometry belongs to another original source')
    key, derived = ('sourceNormalized', 'derivedNormalized') if role == 'normalized' else ('foreground', 'derivedForeground')
    need(receipt[key] == original_record and np.array_equal(pixels(original_record)[:, :, :3], original_pixels),
         'Photometry RGB role differs from authenticated original')
    return pixels(receipt[derived])[:, :, :3]


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', required=True); parser.add_argument('--output', required=True)
    args = parser.parse_args(); print(json.dumps(prepare(args.input, args.output)))
