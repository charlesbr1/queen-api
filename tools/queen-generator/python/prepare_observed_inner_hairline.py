"""Integrate an explicitly bounded native inner hairline through the head mesh.

Native RGB sampling, premultiplication and confidence feathering are used.
An explicit replayed source-photometry receipt may prepare RGB before sampling.
The output never supplies portrait coverage or changes the comparison image.
Subject regions, camera similarity and protected labels are explicit authoring
inputs. A complete native build and actual renderer review remain mandatory.
"""
import argparse,json,os
from pathlib import Path
import cv2,numpy as np
from PIL import Image
from fit_observed_hair_outline import record,need,smooth
from source_photometry import checked,input_document


def forward_chart(reference,target,triangles,size):
    need(reference.shape==target.shape and reference.ndim==2 and reference.shape[1]==2 and np.isfinite(reference).all() and np.isfinite(target).all(),'Finite paired mesh required')
    need(triangles.ndim==2 and triangles.shape[1]==3 and np.all((triangles>=0)&(triangles<len(reference))),'Valid triangle indices required')
    result=np.full((size,size,2),np.nan,np.float32)
    for ids in triangles:
        p=reference[ids]-.5;q=target[ids]-.5
        lo=np.maximum(0,np.floor(p.min(0)).astype(int));hi=np.minimum(size-1,np.ceil(p.max(0)).astype(int))
        if np.any(hi<lo):continue
        b=p[1]-p[0];c=p[2]-p[0];det=b[0]*c[1]-b[1]*c[0]
        need(abs(det)>1e-10,'Degenerate reference triangle')
        yy,xx=np.mgrid[lo[1]:hi[1]+1,lo[0]:hi[0]+1];dx=xx-p[0,0];dy=yy-p[0,1]
        v=(dx*c[1]-dy*c[0])/det;w=(b[0]*dy-b[1]*dx)/det;inside=(v>=-1e-6)&(w>=-1e-6)&(v+w<=1+1e-6)
        mapped=q[0]+v[:,:,None]*(q[1]-q[0])+w[:,:,None]*(q[2]-q[0]);dest=result[lo[1]:hi[1]+1,lo[0]:hi[0]+1];dest[inside]=mapped[inside]
    return result


def sample(a,uv):
    return cv2.remap(a,uv[:,:,0].astype(np.float32),uv[:,:,1].astype(np.float32),cv2.INTER_LINEAR,borderMode=cv2.BORDER_CONSTANT,borderValue=0)


from prepare_observed_contact_photo import native_skin_contact_confidence,source_hair_clearance


def inner_foreground_clearance(labels):
    need(labels.dtype==np.uint8 and labels.ndim==2 and labels.max()<=18,'Native foreground semantic labels required')
    return cv2.distanceTransform(np.isin(labels,[1,17]).astype(np.uint8),cv2.DIST_L2,5)

def prepare(file,output):
    file=Path(file).absolute();output=Path(output).resolve();scope=Path(os.environ['QUEEN_OFFLINE_STAGE_ROOT']).resolve()
    need(output.is_relative_to(scope) and not output.exists(),'Fresh output inside explicit offline scope required')
    s,input_record=input_document(file);need(s['kind']=='queen.observed-contact-photo-input.v1','Explicit photo authoring input required')
    p=json.loads(checked(s['projection']).read_text());c=json.loads(checked(s['canthalComparison']).read_text())
    need(c['irisUsed']is False and c['sourceAnatomyWarp']is False and max(abs(v)for v in c['apparentAngleErrorsDegrees'].values())<=.5,'Matched canthal observation required')
    need(c['source']==s['sourceNormalized'],'Native normalized comparison source differs')
    photo=np.array(Image.open(checked(s['sourceNormalized'])).convert('RGB'));size=photo.shape[0]
    need(photo.shape==(size,size,3) and 64<=size<=2048,'Square normalized native photograph required')
    if 'photometricPreparation' in s:
        from source_photometry import prepared_rgb
        photo=prepared_rgb(s['photometricPreparation'],s['sourceNormalized'],s['sourceNormalized'],photo,'normalized')
    labels=np.array(Image.open(checked(s['actualLabels'])));base=np.array(Image.open(checked(s['baseRgba'])).convert('RGBA'))
    need(labels.shape==(size,size)and labels.dtype==np.uint8 and base.shape==(size,size,4),'Bound native labels and base coverage required')
    ref=np.array(p['reference']).reshape(-1,2);target=np.array(p['front']).reshape(-1,2);tri=np.array(p['indices']).reshape(-1,3)
    uv=forward_chart(ref,target,tri,size);valid=np.isfinite(uv).all(2);uv=np.nan_to_num(uv)
    matrix=np.array(c['uniformDisplaySimilarity'],dtype=float);need(matrix.shape==(2,3) and np.isfinite(matrix).all(),'Bounded camera similarity required')
    gram=matrix[:,:2].T@matrix[:,:2];need(np.max(np.abs(gram-np.eye(2)*np.trace(gram)/2))<1e-5,'Camera transform must be uniform similarity')
    inv=cv2.invertAffineTransform(matrix);native_uv=np.einsum('...j,ij->...i',uv,inv[:,:2])+inv[:,2]
    valid&=(native_uv.min(2)>=0)&(native_uv.max(2)<=size-1)
    rgb=sample(photo,native_uv)
    classes=s['protectedSemanticClasses'];need(classes==[2,3,4,5,6,10,11,12,13],'Protect eyes, brows, nose and oral anatomy')
    protected=np.isin(labels,classes);clearance=cv2.distanceTransform((~protected).astype(np.uint8),cv2.DIST_L2,5)
    margin=s['protectedFeatherPixels'];need(8<=margin<=32,'Bounded protected feather required')
    guard=sample(smooth(0,margin,clearance).astype(np.float32),uv)
    need(1<=len(s['regions'])<=4,'Bounded local contact regions required')
    hair_clearance=None
    if any('outerHairGuard'in r for r in s['regions']) or 'nativeSkinInteriorGuard' in s:
        source_labels=np.array(Image.open(checked(s['sourceAlignedLabels'])))
        need(source_labels.shape==(size,size)and source_labels.dtype==np.uint8 and source_labels.max()<=18,'Bound aligned source labels required')
        hair_clearance=source_hair_clearance(source_labels,s,c,size)
    need('nativeSkinInteriorGuard' in s and hair_clearance is not None,'Inner hairline requires paired semantic ownership')
    policy=s['innerHairline']
    need(set(policy)=={'regionIndex','box','feather','preserveInteriorPixels'},'Explicit local inner hairline policy required')
    need(type(policy['regionIndex']) is int and 0<=policy['regionIndex']<len(s['regions']) and 12<=policy['preserveInteriorPixels']<=32,'Bounded inner hairline region required')
    need('outerHairGuard' in s['regions'][policy['regionIndex']],'Inner hairline region must declare its exterior guard')
    native_masks=[]
    confidence=np.zeros((size,size),np.float32)
    for region_index,r in enumerate(s['regions']):
        x0,y0,x1,y1=r['box'];fx,fy=r['feather'];need(0<=x0<x1<=size and 0<=y0<y1<=size and 8<=fx<(x1-x0)/2 and 8<=fy<(y1-y0)/2,'Bounded feathered photo region required')
        qx,qy=uv[:,:,0],uv[:,:,1]
        mask=smooth(x0,x0+fx,qx)*(1-smooth(x1-fx,x1,qx))*smooth(y0,y0+fy,qy)*(1-smooth(y1-fy,y1,qy))
        if 'outerHairGuard'in r:
            g=r['outerHairGuard'];axis=g['axis'];a,b=g['coordinateSupport'];side=g['side']
            need(axis in[0,1] and side in['low','high']and 0<=a<b<=size,'Bounded semantic exterior guard required')
            edge=smooth(a,b,uv[:,:,axis]);edge=edge if side=='high'else 1-edge
            # On the outside of a native lock, fade confidence before source
            # background can become foreground material. This never changes
            # the portrait's output alpha or paints missing coverage.
            hair=sample(smooth(0,4,hair_clearance).astype(np.float32),uv)
            native_mask=mask.copy()
            if region_index==policy['regionIndex']:
                foreground=inner_foreground_clearance(source_labels)
                native_mask*=1-edge+edge*sample(smooth(0,4,foreground).astype(np.float32),uv)
            else:native_mask*=1-edge+edge*hair
            mask*=1-edge+edge*hair
        if 'outerHairGuard' not in r:native_mask=mask.copy()
        native_masks.append(native_mask)
        confidence=np.maximum(confidence,mask)
    if 'nativeSkinInteriorGuard' in s:
        ownership=native_skin_contact_confidence(labels,source_labels,s['nativeSkinInteriorGuard'],hair_clearance)
        confidence*=sample(ownership,uv)
        wider=dict(kind='joint-observed-skin-interior-preservation-v1',fullContactPixels=4,preserveInteriorPixels=policy['preserveInteriorPixels'])
        candidate=np.maximum.reduce(native_masks)*sample(native_skin_contact_confidence(labels,source_labels,wider),uv)
        x0,y0,x1,y1=policy['box'];fx,fy=policy['feather']
        need(0<=x0<x1<=size and 0<=y0<y1<=size and 8<=fx<(x1-x0)/2 and 8<=fy<(y1-y0)/2,'Bounded local inner hairline feather required')
        local=smooth(x0,x0+fx,uv[:,:,0])*(1-smooth(x1-fx,x1,uv[:,:,0]))*smooth(y0,y0+fy,uv[:,:,1])*(1-smooth(y1-fy,y1,uv[:,:,1]))
        confidence=confidence+(candidate-confidence)*local
    # A two-pixel opaque inset protects the base's filtering footprint. This is
    # confidence removal, never dilation of base coverage or a filling mask.
    opaque=cv2.distanceTransform((base[:,:,3]==255).astype(np.uint8),cv2.DIST_L2,5)
    confidence*=guard*valid*smooth(2,5,opaque)
    alpha=np.rint(confidence*255).astype(np.uint8);ys,xs=np.nonzero(alpha);need(len(xs)>0,'Empty observed contact photograph')
    crop=[int(xs.min()),int(ys.min()),int(xs.max()-xs.min()+1),int(ys.max()-ys.min()+1)];x,y,w,h=crop
    rgba=np.dstack([np.rint(rgb.astype(float)*alpha[:,:,None]/255).astype(np.uint8),alpha]);pixels=rgba[y:y+h,x:x+w].copy()
    need(np.all(pixels[:,:,:3]<=pixels[:,:,3,None]),'Premultiplication overflow')
    output.mkdir();raw=output/'contact.rgba';raw.write_bytes(pixels.tobytes());preview=output/'contact.png';Image.fromarray(np.dstack([rgb,alpha])[y:y+h,x:x+w]).save(preview)
    r=dict(kind='queen.observed-contact-photo.v1',input=input_record,tool=record(__file__),source=s['sourceNormalized'],projection=s['projection'],canthalComparison=s['canthalComparison'],crop=crop,rgba=record(raw),preview=record(preview),nonzeroPixels=int(len(xs)),registration='final-mesh-forward-reference-chart-to-observed-view-then-inverse-canthal-similarity',rgbPolicy='native-bilinear-sampling-premultiplication-only',outputCoverageChanged=False,sourceAnatomyWarp=False,regions=s['regions'],protectedSemanticClasses=classes,actualRendererReviewed=False,productionAccepted=False)
    r['innerHairline']=dict(policy=policy,foregroundSemanticClasses=[1,17],backgroundExcluded=True,derivedRgbChanged=False,scope='Local material confidence only; native RGB unchanged; output coverage unchanged')
    if 'nativeSkinOwnership' in s:r['nativeSkinOwnership']=s['nativeSkinOwnership']
    if 'photometricPreparation' in s:
        r['photometricPreparation']=s['photometricPreparation']
        r['rgbPolicy']='source-photometry-before-native-bilinear-sampling-premultiplication'
        r['innerHairline']['scope']='Local material confidence only; RGB photometry is recorded separately; output coverage unchanged'
    if 'nativeSkinInteriorGuard' in s:
        ownership_path=output/'native-skin-contact-confidence.png';Image.fromarray(np.rint(ownership*255).astype(np.uint8)).save(ownership_path)
        r['nativeSkinInteriorGuard']=dict(policy=s['nativeSkinInteriorGuard'],confidence=record(ownership_path),actualLabels=s['actualLabels'],sourceAlignedLabels=s['sourceAlignedLabels'],fullyPreservedInteriorPixels=int(np.count_nonzero(ownership==0)),sourceRgbChanged=False,outputCoverageChanged=False)
    if 'emitNativeSamplingDomain' in s:
        need(s['emitNativeSamplingDomain'] is True,'Native sampling domain export must be explicit')
        domain=(valid[y:y+h,x:x+w].astype(np.uint8)*255)
        need(np.all(domain[pixels[:,:,3]>0]==255),'Photograph confidence escaped native sample coordinates')
        domain_path=output/'native-sampling-domain.u8';domain.tofile(domain_path)
        r['nativeSamplingDomain']=dict(kind='queen.native-observed-sampling-domain.v1',source=s['sourceNormalized'],projection=s['projection'],comparison=s['canthalComparison'],crop=crop,pixels=record(domain_path),policy='finite-mesh-forward-and-in-bounds-native-bilinear-sample',confidenceIndependent=True,maskedRgbReconstructionClaim=False,sourceRgbChanged=False,outputCoverageChanged=False,productionAccepted=False)
    for key in ['projection','canthalComparison','sourceNormalized','actualLabels','baseRgba']+(['sourceAlignedLabels']if hair_clearance is not None else[]):checked(s[key])
    checked(input_record)
    (output/'report.json').write_text(json.dumps(r,indent=2)+'\n');return r


if __name__=='__main__':
    a=argparse.ArgumentParser(description=__doc__);a.add_argument('--input',type=Path,required=True);a.add_argument('--output',type=Path,required=True);q=a.parse_args();print(json.dumps(prepare(q.input,q.output)))
