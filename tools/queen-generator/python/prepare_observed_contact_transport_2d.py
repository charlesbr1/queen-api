"""Author a paired material map with a reviewed local two-dimensional adjustment.

The adjustment is material correspondence, never mesh smoothing. No geometry,
source RGB, reference comparison or output coverage is modified.
The emitted candidate still requires the common continuous-cell validator and
an actual reader review. Native-domain validity is independent of confidence.
"""
import argparse,json,os
from pathlib import Path
import cv2,numpy as np
from PIL import Image
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import gaussian_filter1d,gaussian_filter
from fit_observed_hair_outline import checked,record,need,smooth
from prepare_observed_contact_photo import forward_chart,sample


def validate_reference_fit(spec):
    radius=spec.get('referenceFitRadiusPixels')
    need(type(radius) in (int,float) and np.isfinite(radius) and 0<radius<=16,'Local 2D transport requires an explicit bounded reference fitting radius')


def validate_local_adjustment(local,review,photo,size):
    need(set(local)=={'measurement','review','coordinateSupport','normalSupport','observedAdjustmentPixels','referenceFitRadiusPixels'},'Explicit local material adjustment policy required')
    need(review['kind']=='queen.native-local-material-correspondence-review.v1' and review['measurementSha256']==local['measurement']['sha256'] and review['sourceSha256']==photo['source']['sha256'] and review['nativeAnatomyReviewed'] is True and review['productionAccepted'] is False,'Bound local native material correspondence review required')
    need(isinstance(review.get('nativeEvidence'),list) and 1<=len(review['nativeEvidence'])<=8,'Bound native correspondence evidence required')
    vector=local['observedAdjustmentPixels'];coordinate=local['coordinateSupport'];normal=local['normalSupport']
    need(len(vector)==2 and np.isfinite(vector).all() and np.linalg.norm(vector)<=24,'Bounded finite local material adjustment required')
    need(len(coordinate)==len(normal)==4 and np.isfinite(coordinate+normal).all() and np.all(np.diff(coordinate)>0) and np.all(np.diff(normal)>0) and 0<=coordinate[0]<coordinate[-1]<=size and -size<=normal[0]<normal[-1]<=size,'Ordered local C1 supports required')
    need(1<=local['referenceFitRadiusPixels']<=16,'Bounded local material fitting radius required')


def prepare(path,output):
    path=Path(path).resolve();output=Path(output).resolve()
    scope=Path(os.environ['QUEEN_OFFLINE_STAGE_ROOT']).resolve()
    need(output.is_relative_to(scope) and not output.exists(),'Fresh declared output required')
    s=json.loads(path.read_text());need(s['kind']=='queen.observed-native-contact-transport-input.v1','Explicit transport input required');validate_reference_fit(s)
    photo=json.loads(checked(s['photographPreparation']).read_text());pi=json.loads(checked(photo['input']).read_text())
    measurement=json.loads(checked(s['nativeCorrespondences']).read_text())
    need(measurement['comparison']==photo['canthalComparison'],'Contacts and photograph must share the same measured observation')
    checked(photo['tool']);checked(photo['rgba']);checked(photo['nativeSamplingDomain']['pixels'])
    p=json.loads(checked(photo['projection']).read_text());labels=np.array(Image.open(checked(pi['actualLabels'])))
    size=labels.shape[0];ref=np.array(p['reference']).reshape(-1,2);target=np.array(p['front']).reshape(-1,2);tri=np.array(p['indices']).reshape(-1,3)
    forward=forward_chart(ref,target,tri,size);inverse=forward_chart(target,ref,tri,size)
    valid=np.isfinite(forward).all(2);forward=np.nan_to_num(forward);inverse=np.nan_to_num(inverse,nan=-1000)
    profile=s['profile'];need(profile['name']=='leftContact','Only declared left-contact profile supported')
    rows=measurement[profile['name']];coordinate=np.array([r['y'] for r in rows],float)
    actual=np.array([r['actual'] for r in rows],float);delta=np.array([r['delta'] for r in rows],float)
    a,b,c,d=profile['coordinateSupport'];lo,inner_lo,inner_hi,hi=profile['normalSupport']
    need(0<=a<b<c<d<size and lo<inner_lo<inner_hi<hi and hi-lo>=80,'Bounded local C1 support required')
    edge=PchipInterpolator(coordinate,gaussian_filter1d(actual,1),extrapolate=False)
    shift_profile=PchipInterpolator(coordinate,gaussian_filter1d(delta,1),extrapolate=False)
    qx,qy=forward[:,:,0],forward[:,:,1];cy=np.clip(qy,coordinate[0],coordinate[-1]);normal=qx-edge(cy)
    weight=smooth(a,b,qy)*(1-smooth(c,d,qy))*smooth(lo,inner_lo,normal)*(1-smooth(inner_hi,hi,normal))*valid
    protected=np.isin(labels,[2,3,4,5,6,10,11,12,13]);clearance=cv2.distanceTransform((~protected).astype(np.uint8),cv2.DIST_L2,5)
    weight*=smooth(16,48,sample(clearance,forward))
    shift=np.zeros_like(forward);shift[:,:,0]=shift_profile(cy)*weight
    endpoints=forward+shift
    delta_ref=sample(inverse,endpoints)-sample(inverse,forward)
    delta_ref[np.linalg.norm(shift,axis=2)<1e-6]=0
    # Native coordinate and opaque base guards cover both ends, independently
    # of photographic confidence. Exact cell/phase hull validation follows in JS.
    cx,cy,cw,ch=photo['crop'];domain=np.zeros((size,size),np.uint8)
    domain[cy:cy+ch,cx:cx+cw]=np.fromfile(checked(photo['nativeSamplingDomain']['pixels']),np.uint8).reshape(ch,cw)
    base=np.array(Image.open(checked(pi['baseRgba'])).convert('RGBA'))[:,:,3]
    clearance_native=cv2.distanceTransform((domain==255).astype(np.uint8),cv2.DIST_L2,5)
    clearance_base=cv2.distanceTransform((base==255).astype(np.uint8),cv2.DIST_L2,5)
    yy,xx=np.mgrid[:size,:size].astype(np.float32);uv=np.dstack([xx,yy])
    margins=np.minimum.reduce([clearance_native,sample(clearance_native,uv+delta_ref),clearance_base,sample(clearance_base,uv+delta_ref)])
    delta_ref*=smooth(8,40,margins)[:,:,None]
    need(np.isfinite(delta_ref).all(),'Finite inverse chart required')
    if 'referenceFitRadiusPixels' in s:
        radius=s['referenceFitRadiusPixels'];need(0<radius<=16,'Bounded reference fitting radius required')
        delta_ref=gaussian_filter(delta_ref,(radius,radius,0),mode='constant')
        feature_distance=cv2.distanceTransform((sample(protected.astype(np.float32),forward)==0).astype(np.uint8),cv2.DIST_L2,5)
        delta_ref*=smooth(4,20,feature_distance)[:,:,None]
        delta_ref*=smooth(8,40,margins)[:,:,None]

    ear=s['localAdjustment']; ear_measurement=json.loads(checked(ear['measurement']).read_text());local_review=json.loads(checked(ear['review']).read_text())
    validate_local_adjustment(ear,local_review,photo,size)
    for evidence in local_review['nativeEvidence']:checked(evidence)
    need(ear_measurement['comparison']==photo['canthalComparison'],'Ear and contact observations must share comparison')
    ya,yb,yc,yd=ear['coordinateSupport'];na,nb,nc,nd=ear['normalSupport']
    ew=smooth(ya,yb,qy)*(1-smooth(yc,yd,qy))*smooth(na,nb,normal)*(1-smooth(nc,nd,normal))*valid
    ew*=smooth(16,48,sample(clearance,forward))
    ear_shift=np.array(ear['observedAdjustmentPixels'])*ew[:,:,None]
    ear_delta=sample(inverse,forward+shift+ear_shift)-sample(inverse,forward+shift)
    ear_delta[ew==0]=0
    local_radius=ear['referenceFitRadiusPixels'];need(1<=local_radius<=16,'Bounded local material fitting radius required')
    ear_delta=gaussian_filter(ear_delta,(local_radius,local_radius,0),mode='constant')
    ear_delta*=smooth(4,20,feature_distance)[:,:,None]*smooth(8,40,margins)[:,:,None]
    delta_ref+=ear_delta

    active=np.any(delta_ref!=0,axis=2);ys,xs=np.nonzero(active);need(len(xs)>0,'Nonempty measured transport required')
    x0=max(0,int(xs.min()//2*2-4));y0=max(0,int(ys.min()//2*2-4));x1=min(size-2,int(xs.max()//2*2+6));y1=min(size-2,int(ys.max()//2*2+6))
    grid=np.asarray(delta_ref[y0:y1+1:2,x0:x1+1:2]/size,dtype='<f4')
    # Check the actual bilinear grid over projected protected features, not
    # merely the continuous fitting expression before sampling.
    recovered=cv2.remap(grid,(xx-x0)/2,(yy-y0)/2,cv2.INTER_LINEAR,borderMode=cv2.BORDER_CONSTANT)*size
    feature_chart=sample(protected.astype(np.float32),forward)>0
    maximum=float(np.linalg.norm(recovered[feature_chart],axis=1).max(initial=0))
    need(maximum==0,'Transport touches protected semantic features')
    endpoints_review=[]
    for row in rows:
        if not b<=row['y']<=c:continue
        q=np.array([[[row['actual'],row['y']]]],np.float32)
        start=sample(inverse,q);gridq=(start-np.array([x0,y0]))/2
        end=sample(forward,start+sample(grid,gridq)*size)[0,0]
        error=end-np.array([row['source'],row['y']])
        endpoints_review.append(dict(coordinate=row['y'],source=[row['source'],row['y']],actual=[row['actual'],row['y']],reached=end.tolist(),residualPixels=float(np.linalg.norm(error))))
    maximum_residual=max(r['residualPixels'] for r in endpoints_review)
    need(maximum_residual<=measurement['uncertaintyPixels'],'Material fit exceeds measured native correspondence uncertainty')
    output.mkdir(parents=True);raw=output/'paired-displacement.rg32f';grid.tofile(raw)
    evidence=dict(kind='queen.native-contact-feature-protection.v1',labels=pi['actualLabels'],projection=photo['projection'],protectedClasses=[2,3,4,5,6,10,11,12,13],maximumDisplacementPixels=maximum,gridBilinearChecked=True,productionAccepted=False)
    ep=output/'protected-features.json';ep.write_text(json.dumps(evidence,indent=2)+'\n')
    report=dict(kind='queen.observed-native-contact-transport.v1',input=record(path),tool=record(Path(__file__).resolve()),sourceNormalized=photo['source'],photographPreparation=s['photographPreparation'],nativeCorrespondences=s['nativeCorrespondences'],mapValues=record(raw),protectedFeatureEvidence=record(ep),protectedFeatureMaximumDisplacementPixels=maximum,originPixelCenter=[x0+.5,y0+.5],spacingPixels=[2,2],size=[grid.shape[1],grid.shape[0]],maximumDisplacementPixels=float(np.linalg.norm(grid,axis=2).max()*size),sourceRgbChanged=False,outputCoverageChanged=False,geometryChanged=False,productionAccepted=False,commonContinuousValidationPending=True,nativeCorrespondenceResiduals=endpoints_review,maximumNativeCorrespondenceResidualPixels=maximum_residual,nativeCorrespondenceUncertaintyPixels=measurement['uncertaintyPixels'])
    report['localAdjustment']=dict(input=ear,review=ear['review'],nativeCorrespondences=ear['measurement'],nativeAnatomyReviewed=True,actualRendererForThisExactPayloadReviewed=False,productionAccepted=False)
    (output/'report.json').write_text(json.dumps(report,indent=2)+'\n');return report

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--input',required=True);p.add_argument('--output',required=True);a=p.parse_args();print(json.dumps(prepare(a.input,a.output)))
