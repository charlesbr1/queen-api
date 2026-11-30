"""Fit observed skin/hair contacts with locked eyes, nose and oral landmarks.

Common authoring only: subject-specific profile windows are explicit inputs.
A local XY contour field never changes skull depth or head rotation amplitude.
The complete area audit and actual textured rendering remain mandatory.
"""
import argparse,json,os
from pathlib import Path
import cv2,numpy as np
from PIL import Image
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import gaussian_filter1d
from scipy.spatial import cKDTree
from fit_observed_hair_outline import checked,record,need,smooth


def contact_residual(coordinate,delta,profile):
    """Optionally compare shape without imposing photographic offset/tilt."""
    if 'affineRegistrationNuisance' not in profile:return delta,None
    bounds=profile['affineRegistrationNuisance']
    need(len(bounds)==2 and coordinate[0]<=bounds[0]<bounds[1]<=coordinate[-1],'Bounded measured affine nuisance interval required')
    selected=(coordinate>=bounds[0])&(coordinate<=bounds[1])
    need(selected.sum()>=10,'Enough native samples required for contact shape')
    coefficients=np.polyfit(coordinate[selected],delta[selected],1)
    return delta-np.polyval(coefficients,coordinate),coefficients.tolist()


def fit(file,output):
    file=Path(file).resolve();output=Path(output).resolve();scope=Path(os.environ['QUEEN_OFFLINE_STAGE_ROOT']).resolve();need(output.is_relative_to(scope) and not output.exists(),'Fresh output inside explicit offline scope required');spec=json.loads(file.read_text());need(spec['kind']=='queen.observed-skin-contact-fit-input.v1','Explicit contact profile input required');projected=json.loads(checked(spec['projection']).read_text());measured=json.loads(checked(spec['measurements']).read_text());comparison=json.loads(checked(spec['canthalComparison']).read_text());need(comparison['irisUsed']is False and comparison['sourceAnatomyWarp']is False and max(abs(comparison['apparentAngleErrorsDegrees'][k])for k in['yaw','pitch'])<=.5,'Matched canthal reference required');boundary=json.loads(checked(measured['boundaryMeasurements']).read_text());labels=np.array(Image.open(checked(boundary['actualLabels'])));need(labels.shape==(768,768)and labels.dtype==np.uint8 and labels.max()<=18,'Native semantic labels required')
    xy=np.array(projected['front']).reshape(-1,2);reference=np.array(projected['reference']).reshape(-1,2);tri=np.array(projected['indices']).reshape(-1,3);need(xy.shape==reference.shape and np.isfinite(xy).all() and len(xy)<=65536,'Bounded projected mesh required');px=np.clip(np.rint(xy-.5).astype(int),0,767);protectedClasses=[2,3,4,5,6,10,11,12,13];locked=np.unique(tri[np.any(np.isin(labels[px[:,1],px[:,0]],protectedClasses)[tri],axis=1)]);need(len(locked)>0,'Anatomical locks required');clearance=cKDTree(xy[locked]).query(xy)[0];boundary_lock=(reference.min(1)<=.001)|(reference.max(1)>=767.999);weight=spec['supportWeightAtObservation'];uncertainty=measured['uncertaintyPixels'];need(.25<=weight<=1 and 1<=uncertainty<=10 and 1<=len(spec['profiles'])<=4,'Bounded contact policy required');combined=np.zeros_like(xy);components=[]
    for profile in spec['profiles']:
        axis=profile['coordinateAxis'];displacement=profile['displacementAxis'];direction=profile['insideDirection'];window=profile['coordinateSupport'];normal=profile['normalSupport'];need(axis in[0,1] and displacement==1-axis and direction in[-1,1] and len(window)==4 and len(normal)==4 and np.all(np.diff(window)>0)and np.all(np.diff(normal)>0),'Ordered C1 contact supports required');rows=measured[profile['sourceProfile']];coordinate=np.array([v['x'if axis==0 else'y']for v in rows]);edge=np.array([v['actual']for v in rows],dtype=float);delta=np.array([v['source']-v['actual']for v in rows],dtype=float);need(len(rows)>=5 and np.all(np.diff(coordinate)>0) and np.isfinite([coordinate,edge,delta]).all() and window[0]>=coordinate[0]and window[-1]<=coordinate[-1],'Profile escaped measured coordinates');delta,affine_nuisance=contact_residual(coordinate,delta,profile);delta[np.abs(delta)<uncertainty]=0;delta=gaussian_filter1d(delta,1,mode='nearest');at=np.clip(xy[:,axis],coordinate[0],coordinate[-1]);distance=(xy[:,displacement]-PchipInterpolator(coordinate,edge)(at))*direction;amount=PchipInterpolator(coordinate,delta)(at);support=smooth(window[0],window[1],xy[:,axis])*(1-smooth(window[2],window[3],xy[:,axis]))*smooth(normal[0],normal[1],distance)*(1-smooth(normal[2],normal[3],distance))*smooth(0,25,clearance);field=np.zeros_like(xy);field[:,displacement]=amount*support/weight;field[boundary_lock]=0;field[locked]=0;combined+=field;components.append(dict(name=profile['name'],policy=profile,removedAffineRegistrationNuisance=affine_nuisance,maximumDisplacementPixels=float(np.linalg.norm(field,axis=1).max()),changedVertices=int(np.any(field!=0,axis=1).sum())))
    combined[locked]=0;combined[boundary_lock]=0;values=(combined/768).astype('<f4');need(np.isfinite(values).all()and np.linalg.norm(values,axis=1).max()<.18,'Excessive contact field');output.mkdir();p=output/'skin-field.f32';values.tofile(p);report=dict(kind='queen.observed-skin-contact-field.v1',input=record(file),tool=record(__file__),projection=spec['projection'],measurements=spec['measurements'],canthalComparison=spec['canthalComparison'],field=record(p),components=components,lockedVertices=locked.tolist(),protectedSemanticClasses=protectedClasses,protectedChartVertices=np.flatnonzero(boundary_lock).tolist(),maximumDisplacementPixels=float(np.linalg.norm(values,axis=1).max()*768),supportWeightAtObservation=weight,skullDepthChanged=False,headAmplitudeChanged=False,sourceRgbImported=False,strictPoseAuditPassed=False,actualRendererReviewed=False,productionAccepted=False)
    for key in['projection','measurements','canthalComparison']:checked(spec[key])
    (output/'report.json').write_text(json.dumps(report,indent=2,allow_nan=False)+'\n');return report


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--input',type=Path,required=True);parser.add_argument('--output',type=Path,required=True);args=parser.parse_args();r=fit(args.input,args.output);print(json.dumps({k:r[k]for k in['field','maximumDisplacementPixels','components']}))
