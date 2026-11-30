"""Apply reviewed eye pigments to open/closed photographic charts, preserving detail.

RGB mask channels are independent weights for lid shadow, lash-line skin and
under-eye skin. The third channel uses a complexion-adaptive corrector when
underEye is configured, otherwise a pigment. Protected masks identify
iris/sclera/brows, never guessed here. Source skin pixels are never blurred.
"""
import argparse,hashlib,json,io
from pathlib import Path
import numpy as np
import cv2
from scipy.ndimage import gaussian_filter
from PIL import Image
from input_snapshot import read_snapshot,digest_bytes

def sha(p):return hashlib.sha256(Path(p).read_bytes()).hexdigest()
def apply_pigment(a,weights,protected,deltas,under_eye_delta=None,pearl=None,pearl_lab=None):
    deltas=np.asarray(deltas,np.float32)
    if deltas.shape!=(3,3) or not np.isfinite(deltas).all() or np.max(np.abs(deltas))>40:raise ValueError('Invalid bounded pigment calibration')
    if weights.shape!=a.shape[:2]+(3,) or protected.shape!=a.shape[:2]:raise ValueError('Mask dimensions differ')
    if weights.dtype!=np.uint8:raise ValueError('Weights must be RGB bytes')
    support=np.any(weights>0,axis=2)
    if pearl is not None:
        if pearl.shape!=a.shape[:2] or pearl.dtype!=np.uint8:raise ValueError('Invalid pearl mask')
        if np.asarray(pearl_lab).shape!=(3,) or not np.isfinite(pearl_lab).all() or np.max(np.abs(pearl_lab))>8:raise ValueError('Invalid bounded pearl calibration')
        support|=pearl>0
    if np.any(support&protected) or np.any(support&(a[:,:,3]==0)):raise ValueError('Pigment enters protected or transparent pixels')
    lab=cv2.cvtColor(a[:,:,:3].astype(np.float32)/255,cv2.COLOR_RGB2LAB)
    # Dark lashes remain photographic; folds, pores and glints are retained.
    density=np.clip((lab[:,:,0]-8)/18,0,1)
    pigment_weights=weights.astype(np.float32)/255
    if under_eye_delta is not None:
        if under_eye_delta.shape!=lab.shape or not np.isfinite(under_eye_delta).all():raise ValueError('Invalid under-eye correction field')
        pigment_weights=pigment_weights.copy();pigment_weights[:,:,2]=0
    delta=np.einsum('hwc,cd->hwd',pigment_weights,np.asarray(deltas,np.float32))*density[:,:,None]
    if under_eye_delta is not None:delta+=(weights[:,:,2,None].astype(np.float32)/255)*under_eye_delta
    if pearl is not None:delta+=(pearl[:,:,None].astype(np.float32)/255)*np.asarray(pearl_lab,np.float32)*density[:,:,None]
    target=lab+delta;target[:,:,0]=np.clip(target[:,:,0],0,100)
    rgb=np.rint(np.clip(cv2.cvtColor(target.astype(np.float32),cv2.COLOR_LAB2RGB),0,1)*255).astype(np.uint8)
    b=a.copy();b[support,:3]=rgb[support]
    if not np.array_equal(a[~support],b[~support]) or not np.array_equal(a[:,:,3],b[:,:,3]):raise ValueError('Protected RGB/alpha changed')
    return b,support

def under_eye_correction(donor,frames,settings):
    """Lift a fraction of the local dark-circle contrast toward this queen's cheek.

    The low-frequency correction field is smooth; source pixels are never blurred.
    Each eye fits its own normal-skin colour, preserving complexion and light.
    """
    if settings.get('mode','adjacent-skin-soften-v1')!='adjacent-skin-soften-v1':raise ValueError('Unknown under-eye correction mode')
    band_min,band_max=map(float,settings.get('referenceBand',[.72,.94]))
    if not .3<=band_min<band_max<=1.5:raise ValueError('Invalid adjacent skin reference band')
    strength=float(settings.get('strength',.28));chroma=float(settings.get('chromaStrength',.25));maximum=float(settings.get('maxLShift',4.5))
    if not 0<=strength<=.5 or not 0<=chroma<=.5 or not 0<maximum<=6:raise ValueError('Invalid bounded concealer settings')
    lab=cv2.cvtColor(donor[:,:,:3].astype(np.float32)/255,cv2.COLOR_RGB2LAB)
    yy,xx=np.mgrid[:donor.shape[0],:donor.shape[1]];result=np.zeros_like(lab);claimed=np.zeros(lab.shape[:2],bool)
    valid=(donor[:,:,3]>0).astype(np.float32)
    for frame in frames:
        cx,cy,fx,fy=map(float,frame);length=np.hypot(fx,fy)
        if not np.isfinite(frame).all() or length<4:raise ValueError('Invalid under-eye frame')
        u=((xx-cx)*fx+(yy-cy)*fy)/(length*length);v=(-(xx-cx)*fy+(yy-cy)*fx)/(length*length)
        sigma=max(1.4,length*.055);denominator=gaussian_filter(valid,sigma)
        smooth_lab=gaussian_filter(lab*valid[:,:,None],(sigma,sigma,0))/np.maximum(denominator[:,:,None],.001)
        band=(abs(u)<.62)&(v>band_min)&(v<band_max)&(donor[:,:,3]>240)
        if np.count_nonzero(band)<24:raise ValueError('Insufficient adjacent skin for under-eye calibration')
        floor=np.percentile(lab[:,:,0][band],15);band&=lab[:,:,0]>=floor
        knots=[];samples=[]
        for lo,hi in zip(np.linspace(-.6,.6,13)[:-1],np.linspace(-.6,.6,13)[1:]):
            mask=band&(u>=lo)&(u<hi)
            if np.count_nonzero(mask)>=3:knots.append((lo+hi)/2);samples.append(np.median(lab[mask],axis=0))
        if len(knots)<4:raise ValueError('Under-eye skin samples do not cover the eye')
        baseline=np.stack([np.polyval(np.polyfit(knots,np.asarray(samples)[:,c],2),np.clip(u,-.6,.6))for c in range(3)],axis=2)
        delta=np.zeros_like(lab);delta[:,:,0]=np.clip((baseline[:,:,0]-smooth_lab[:,:,0])*strength,0,maximum)
        delta[:,:,1:]=np.clip((baseline[:,:,1:]-smooth_lab[:,:,1:])*chroma,-1.6,1.6)
        # Preserve dark lash fibres on every complexion; use relative darkness.
        relative=lab[:,:,0]/np.maximum(smooth_lab[:,:,0],1)
        t=np.clip((relative-.35)/.35,0,1);delta*= (t*t*(3-2*t))[:,:,None]
        region=(abs(u)<.9)&(v>-.05)&(v<.8)&(donor[:,:,3]>0)
        if np.any(region&claimed):raise ValueError('Overlapping under-eye calibration frames')
        result[region]=delta[region];claimed|=region
    return result


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--recipe',required=True);parser.add_argument('--out',required=True);args=parser.parse_args()
    file=Path(args.recipe).resolve();root=file.parent;recipe_bytes=read_snapshot(file);r=json.loads(recipe_bytes)
    if r['schema']!='queen.makeup.eyes-paint.v1':raise ValueError('Unknown recipe')
    def checked(item):
        return read_snapshot((root/item['file']).resolve(),item['sha256'])
    reference=checked(r['reference']);calibration_bytes=checked(r['calibration']);calibration=json.loads(calibration_bytes)
    if calibration['referenceSha256']!=digest_bytes(reference) or calibration['baseSha256']!=r['baseSha256']:raise ValueError('Pigment calibration belongs to another reference/base')
    inv_file=(root/r['inventory']).resolve();inv=json.loads(inv_file.read_text())
    if inv['baseSha256']!=r['baseSha256']:raise ValueError('Inventory base changed')
    entries={(v['group'],v['index']):v for v in inv['images']};out=Path(args.out).resolve();out.mkdir(exist_ok=False);records=[];correction_cache={}
    for item in r['images']:
        e=entries[(item['group'],item['index'])];source=inv_file.parent/e['file']
        a=np.array(Image.open(io.BytesIO(read_snapshot(source,e['sha256']))).convert('RGBA'));mask=Image.open(io.BytesIO(checked(item['mask'])))
        if mask.mode!='RGB':raise ValueError('Eye weights must be RGB, without hidden alpha')
        protected=np.array(Image.open(io.BytesIO(checked(item['protected']))).convert('L'))>0
        correction=None
        if calibration.get('underEye'):
            donor_entry=entries[(item['underEyeDonor']['group'],item['underEyeDonor']['index'])];donor_file=inv_file.parent/donor_entry['file']
            donor_bytes=read_snapshot(donor_file,donor_entry['sha256'])
            key=(donor_entry['sha256'],json.dumps(item['eyeFrames']),json.dumps(calibration['underEye'],sort_keys=True))
            if key not in correction_cache:
                donor=np.array(Image.open(io.BytesIO(donor_bytes)).convert('RGBA'))
                correction_cache[key]=under_eye_correction(donor,item['eyeFrames'],calibration['underEye'])
            correction=correction_cache[key]
        pearl=None
        if item.get('pearl'):
            pearl_image=Image.open(io.BytesIO(checked(item['pearl'])))
            if pearl_image.mode!='L':raise ValueError('Pearl weights must be grayscale bytes')
            pearl=np.array(pearl_image)
        b,support=apply_pigment(a,np.array(mask),protected,calibration['deltaLAB'],correction,pearl,calibration.get('pearlLAB'))
        target=out/(item['group']+'-'+str(item['index'])+'.png');Image.fromarray(b).save(target)
        records.append(dict(group=item['group'],index=item['index'],changedPixels=int(np.any(a[:,:,:3]!=b[:,:,:3],axis=2).sum()),imageSha256=sha(target),alphaExact=True,protectedPixelsExact=True,outsideMaskExact=True))
    (out/'paint-report.json').write_text(json.dumps(dict(baseSha256=r['baseSha256'],referenceSha256=digest_bytes(reference),recipeSha256=digest_bytes(recipe_bytes),calibrationSha256=digest_bytes(calibration_bytes),images=records,visualApproved=False),indent=2)+'\n')
    print(json.dumps(dict(images=len(records),output=str(out))))
if __name__=='__main__':main()
