"""Register native hair alpha and RGB, keeping observation confidence separate."""
import argparse
import json
import os
from pathlib import Path
import cv2
import numpy as np
from PIL import Image
from fit_observed_hair_outline import record, need, smooth
from source_photometry import checked, input_document
from prepare_observed_contact_photo import forward_chart, sample


def prepare(file, output):
    file, output = Path(file).absolute(), Path(output).resolve()
    scope = Path(os.environ['QUEEN_OFFLINE_STAGE_ROOT']).resolve()
    need(output.is_relative_to(scope) and not output.exists(), 'Fresh offline coverage output required')
    s,input_record = input_document(file)
    need(s['kind'] == 'queen.observed-hair-coverage-input.v1', 'Explicit native coverage input required')
    p = json.loads(checked(s['projection']).read_text())
    c = json.loads(checked(s['canthalComparison']).read_text())
    m = json.loads(checked(s['nativeMatte']).read_text())
    need(c['irisUsed'] is False and c['sourceAnatomyWarp'] is False and max(abs(v) for v in c['apparentAngleErrorsDegrees'].values()) <= .5, 'Matched native observation required')
    need(c['source'] == s['sourceNormalized'] == m['sourceNormalized'], 'Coverage native source differs')
    photo = np.array(Image.open(checked(s['sourceNormalized'])).convert('RGB'))
    native = np.array(Image.open(checked(m['nativeRgba'])).convert('RGBA'))
    alpha = np.array(Image.open(checked(m['nativeAlpha'])))
    need(photo.shape == (768,768,3) and np.array_equal(native[:,:,:3],photo) and np.array_equal(native[:,:,3],alpha), 'Native RGB/matte changed')
    recovery=None
    if 'foregroundRecovery' in s:
        recovery=json.loads(checked(s['foregroundRecovery']).read_text())
        need(recovery['kind']=='queen.native-hair-foreground-recovery.v1' and recovery['sourceNormalized']==s['sourceNormalized'] and recovery['nativeAlpha']==m['nativeAlpha'] and recovery['nativeMatte']==s['nativeMatte'] and recovery['opaqueNativeRgbExact'] is True and recovery['nativeAlphaExact'] is True and recovery['originalNativeRgbFileUnchanged'] is True,'Unbound native foreground recovery')
        recovered=np.array(Image.open(checked(recovery['recoveredRgba'])).convert('RGBA'))
        need(np.array_equal(recovered[:,:,3],alpha) and np.array_equal(recovered[alpha==255,:3],photo[alpha==255]),'Native recovery changed alpha or opaque RGB')
        photo=recovered[:,:,:3]
    if 'photometricPreparation' in s:
        from source_photometry import prepared_rgb
        original=recovery['recoveredRgba'] if recovery else s['sourceNormalized']
        photo=prepared_rgb(s['photometricPreparation'],s['sourceNormalized'],original,photo,'foreground')
    size = 768
    labels = [np.array(Image.open(checked(s[k]))) for k in ['actualLabels','sourceAlignedLabels','baseLabels']]
    need(all(v.shape==(size,size) and v.dtype==np.uint8 and v.max()<=18 for v in labels), 'Bound native semantic labels required')
    uv = forward_chart(np.array(p['reference']).reshape(-1,2),np.array(p['front']).reshape(-1,2),np.array(p['indices']).reshape(-1,3),size)
    valid = np.isfinite(uv).all(2);uv=np.nan_to_num(uv)
    matrix=np.array(c['uniformDisplaySimilarity'],float)
    need(matrix.shape==(2,3) and np.isfinite(matrix).all(), 'Bound native canthal similarity required')
    gram=matrix[:,:2].T@matrix[:,:2]
    need(np.max(np.abs(gram-np.eye(2)*np.trace(gram)/2))<1e-5, 'Uniform camera similarity required')
    inv=cv2.invertAffineTransform(matrix);native_uv=np.einsum('...j,ij->...i',uv,inv[:,:2])+inv[:,2]
    valid &= (native_uv.min(2)>=0)&(native_uv.max(2)<=size-1)
    # Both actual and native semantic ownership must permit hair/exterior.
    # All face, oral, neck and clothing labels are protected, including features.
    guard=np.ones((size,size),np.float32)
    for i,label in enumerate(labels):
        permitted=np.isin(label,[0,17]).astype(np.uint8)
        clearance=cv2.distanceTransform(permitted,cv2.DIST_L2,5)
        value=smooth(4,32,clearance).astype(np.float32)
        guard*=value if i==2 else sample(value,uv)
    ownership=None
    if 'nativeSkinOwnership' in s:
        ownership=json.loads(checked(s['nativeSkinOwnership']).read_text())
        need(ownership['kind']=='queen.observed-native-skin-ownership.v1' and ownership['sourceNormalized']==s['sourceNormalized'] and ownership['nativeMatte']==s['nativeMatte'] and ownership['role']=='exclude-native-skin-from-observed-hair-confidence','Native skin ownership differs')
        skin=np.array(Image.open(checked(ownership['mask'])))
        need(skin.shape==(size,size) and set(np.unique(skin))=={0,255},'Native binary skin ownership required')
        clearance=cv2.distanceTransform((skin==0).astype(np.uint8),cv2.DIST_L2,5)
        guard*=sample(smooth(0,2,clearance).astype(np.float32),native_uv)
    union=((labels[0]==17)|(labels[1]==17)).astype(np.uint8)
    exterior=cv2.distanceTransform(1-union,cv2.DIST_L2,5)
    extent=sample((1-smooth(12,28,exterior)).astype(np.float32),uv)
    qy=uv[:,:,1]
    y0,y1,y2,y3=s['verticalSupport']
    need(0<=y0<y1<y2<y3<=size, 'Explicit bounded vertical coverage support required')
    confidence=guard*extent*smooth(y0,y1,qy)*(1-smooth(y2,y3,qy))*valid
    confidence[[0,-1],:]=0;confidence[:,[0,-1]]=0
    confidence=np.uint8(np.rint(confidence*255))
    # Premultiply before interpolation, so native background cannot bleed across
    # zero-alpha texels. This is not a confidence mask and never changes RGB.
    premult=np.dstack([photo.astype(np.float32)*(alpha[:,:,None]/255),alpha]).astype(np.float32)
    pixels=np.uint8(np.rint(np.clip(sample(premult,native_uv),0,255)))
    need(np.all(pixels[:,:,:3]<=pixels[:,:,3,None]), 'Native premultiplication overflow')
    ys,xs=np.nonzero(confidence);need(len(xs)>0,'Empty native hair observation')
    x0=max(0,int(xs.min())-1);x1=min(size,int(xs.max())+2);y0=max(0,int(ys.min())-1);y1=min(size,int(ys.max())+2)
    crop=[x0,y0,x1-x0,y1-y0];a=pixels[y0:y1,x0:x1];b=confidence[y0:y1,x0:x1]
    need(np.any((a[:,:,3]==0)&(b>0)) and np.any((a[:,:,3]>0)&(b>0)), 'Native hair and background both required')
    output.mkdir();(output/'native.rgba').write_bytes(a.tobytes());(output/'confidence.u8').write_bytes(b.tobytes())
    Image.fromarray(pixels).save(output/'premultiplied-reference-preview.png');Image.fromarray(confidence).save(output/'confidence.png')
    (output/'preparation-snapshot.py').write_text(Path(__file__).read_text())
    report=dict(kind='queen.observed-hair-coverage.v1',input=input_record,tool=record(output/'preparation-snapshot.py'),source=s['sourceNormalized'],nativeMatte=s['nativeMatte'],nativeAlpha=m['nativeAlpha'],nativeRgba=m['nativeRgba'],projection=s['projection'],canthalComparison=s['canthalComparison'],crop=crop,pixels=record(output/'native.rgba'),confidence=record(output/'confidence.u8'),rgbPolicy='native-rgb-premultiply-before-bilinear-sampling',confidencePolicy='native-and-actual-hair-exterior-with-all-other-semantic-classes-protected',sourceAnatomyWarp=False,actualRendererReviewed=False,productionAccepted=False)
    if recovery:
        report.update(foregroundRecovery=s['foregroundRecovery'],rgbPolicy='native-foreground-recovery-premultiply-before-bilinear-sampling')
    if ownership:
        report.update(nativeSkinOwnership=s['nativeSkinOwnership'],confidencePolicy='native-and-actual-hair-exterior-with-native-skin-color-ownership-protected')
    if 'photometricPreparation' in s:
        report.update(photometricPreparation=s['photometricPreparation'],rgbPolicy='source-photometry-before-native-premultiply-bilinear-sampling')
    checked(input_record)
    (output/'report.json').write_text(json.dumps(report,indent=2)+'\n')
    return report


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--input',type=Path,required=True);parser.add_argument('--output',type=Path,required=True);args=parser.parse_args();print(json.dumps(prepare(args.input,args.output)))
