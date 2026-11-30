"""Fit a bounded hair-only field to measured exterior rays of one subject.

Authoring only. Inputs are hashed projected mesh coordinates and reviewed
semantic boundary measurements; no RGB or finished avatar is consumed here.
The field still needs the common area/strain audit and actual renderer review.
"""
import argparse, hashlib, json, os
from pathlib import Path
import cv2
import numpy as np
from PIL import Image
from scipy.interpolate import PchipInterpolator


def need(ok, message):
    if not ok: raise ValueError(message)


def record(file):
    file=Path(file).resolve();raw=file.read_bytes()
    return dict(path=str(file),sha256=hashlib.sha256(raw).hexdigest(),bytes=len(raw))


def checked(value):
    need(isinstance(value,dict) and set(value)=={'path','sha256','bytes'},'Exact input record required')
    actual=record(value['path']);need(actual==value,'Outline input changed')
    return Path(actual['path'])


def smooth(a,b,v):
    t=np.clip((v-a)/(b-a),0,1)
    return t*t*(3-2*t)


def fit(manifest,output):
    output=Path(output).resolve();scope=Path(os.environ['QUEEN_OFFLINE_STAGE_ROOT']).resolve()
    need(output.is_relative_to(scope) and not output.exists(),'Fresh output in explicit offline scope required')
    manifest=Path(manifest).resolve();spec=json.loads(manifest.read_text())
    need(spec['kind']=='queen.observed-hair-outline-fit-input.v1','Explicit outline fit input required')
    projection_path,measurement_path,comparison_path=map(checked,[spec['projection'],spec['measurements'],spec['canthalComparison']])
    projection,measurement,comparison=[json.loads(p.read_text())for p in[projection_path,measurement_path,comparison_path]]
    need(comparison['irisUsed'] is False and comparison['sourceAnatomyWarp'] is False,'Canthal-only comparison required')
    need(max(abs(comparison['apparentAngleErrorsDegrees'][k])for k in['yaw','pitch'])<=.5,'Outline pose is not matched within0.5degree per axis')
    labels_path=checked(measurement['actualLabels']);labels=np.array(Image.open(labels_path))
    need(labels.shape==(768,768) and labels.dtype==np.uint8 and labels.max()<=18,'Native semantic labels required')
    centre=np.array(measurement['rayOrigin'],dtype=float);rays=measurement['rays']
    need(centre.shape==(2,) and np.isfinite(centre).all() and 5<=len(rays)<=180,'Bounded measured outline required')
    angles=np.array([r['angle']for r in rays],dtype=float)
    source=np.array([r['sourceRadius']for r in rays],dtype=float);actual=np.array([r['actualRadius']for r in rays],dtype=float)
    need(np.isfinite([angles,source,actual]).all() and np.all(np.diff(angles)>0) and angles[0]>=-180 and angles[-1]<=0 and np.all((source>0)&(source<768)&(actual>0)&(actual<768)),'Ordered upper-hair rays required')
    policy=spec['policy'];uncertainty=policy['boundaryUncertaintyPixels'];fade=policy['angularFadeDegrees'];inside=policy['interiorRadialFraction'];outside=policy['exteriorSupportPixels'];clear=policy['skinClearancePixels'];weight=spec['supportWeightAtObservation']
    need(uncertainty==measurement['uncertaintyPixels'] and 1<=uncertainty<=10 and 5<=fade<=30 and .3<=inside<=.8 and 20<=outside<=120 and len(clear)==2 and 0<=clear[0]<clear[1]<=80 and .25<=weight<=1,'Bounded declared fit policy required')
    need(angles[0]-fade>=-180 and angles[-1]+fade<=0,'Angular fade escaped upper head')
    raw=source-actual;delta=np.sign(raw)*np.maximum(np.abs(raw)-uncertainty,0)
    knots=np.r_[angles[0]-fade,angles,angles[-1]+fade]
    radius=PchipInterpolator(knots,np.r_[actual[0],actual,actual[-1]],extrapolate=False)
    amount=PchipInterpolator(knots,np.r_[0.,delta,0.],extrapolate=False)
    skin=np.isin(labels,np.arange(1,14));distance=cv2.distanceTransform((~skin).astype(np.uint8),cv2.DIST_L2,5)
    reference=np.array(projection['reference'],dtype=float).reshape(-1,2)
    need(len(reference)<=65536 and np.isfinite(reference).all(),'Bounded projected mesh required')
    boundary=(reference.min(1)<=.001)|(reference.max(1)>=767.999)
    output.mkdir();layers={}
    for layer,key in [('front','front'),('rear','rearBody')]:
        xy=np.array(projection[key],dtype=float).reshape(-1,2);need(xy.shape==reference.shape and np.isfinite(xy).all(),'Projected layer differs')
        vectors=xy-centre;r=np.linalg.norm(vectors,axis=1);theta=np.rad2deg(np.arctan2(vectors[:,1],vectors[:,0]));active=(theta>=knots[0])&(theta<=knots[-1]);at=np.clip(theta,knots[0],knots[-1]);edge=radius(at)
        near=smooth(inside,1,np.divide(r,edge))*(1-smooth(0,outside,r-edge));px=np.clip(np.rint(xy-.5).astype(int),0,767);clearance=smooth(clear[0],clear[1],distance[px[:,1],px[:,0]])
        scale=np.where(active,amount(at)*near*clearance/weight,0);direction=np.divide(vectors,r[:,None],out=np.zeros_like(vectors),where=r[:,None]>0);field=direction*scale[:,None];field[boundary]=0
        field=(field/768).astype('<f4');need(np.isfinite(field).all() and np.linalg.norm(field,axis=1).max()<.18,'Excessive fitted field')
        file=output/(layer+'-field.f32');field.tofile(file)
        layers[layer]=dict(field=record(file),changedVertices=int(np.any(field!=0,axis=1).sum()),maximumDisplacementPixels=float(np.linalg.norm(field,axis=1).max()*768),protectedChartBoundaryExact=bool(np.all(field[boundary]==0)))
    # Inputs are checked again after fitting. A numerical fit never accepts the
    # portrait, repairs a failing area gate, or imports a photographic pixel.
    for value in[spec['projection'],spec['measurements'],spec['canthalComparison'],measurement['actualLabels']]:checked(value)
    result=dict(kind='queen.observed-hair-outline-field.v1',input=record(manifest),tool=record(__file__),projection=spec['projection'],measurements=spec['measurements'],canthalComparison=spec['canthalComparison'],policy=policy,supportWeightAtObservation=weight,layers=layers,targetControls=projection['controls'],sourceRgbImported=False,skinVolumeFit=False,strictPoseAuditPassed=False,actualRendererReviewed=False,productionAccepted=False,limitation='Finite semantic-ray fit with declared uncertainty and C1 supports. Authoring proposal only; no continuous-domain, anatomical or GPU acceptance.')
    with (output/'report.json').open('x')as stream:json.dump(result,stream,indent=2,allow_nan=False);stream.write('\n')
    return result


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input',type=Path,required=True);parser.add_argument('--output',type=Path,required=True)
    args=parser.parse_args();print(json.dumps(fit(args.input,args.output)))
