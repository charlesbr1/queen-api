"""Bounded minimum-change proposal for measured skin/hair contact fields.

Eyes, nose, oral landmarks and chart edges remain locked. This is a contour
fit in XY, not a depth/cheek-volume or rotation-gain adjustment. Complete
Float32 replay and actual renderer review are required after every proposal.
"""
import argparse,json,os,time
from pathlib import Path
import numpy as np
from PIL import Image
from scipy.optimize import minimize
from scipy.spatial import cKDTree
from fit_observed_hair_outline import checked,record,need,smooth
from constrain_observed_hair_outline import functions


def component_limits(limit,axes):
    need(isinstance(axes,list) and axes in [['x'],['y'],['x','y']],'Explicit supported contact adjustment axes required')
    return [(-limit,limit) if axis in axes else (0.,0.) for axis in ['x','y']]

def solve(file,output):
    started=time.monotonic();file=Path(file).resolve();output=Path(output).resolve();scope=Path(os.environ['QUEEN_OFFLINE_STAGE_ROOT']).resolve();need(output.is_relative_to(scope)and not output.exists(),'Fresh output inside explicit offline scope required');need(file.stat().st_size<=64*1024*1024,'Constraint input budget exceeded');model=json.loads(file.read_text());need(model['kind']=='queen.observed-contact-area-model.v1'and model['readerRequiredArea']==.5 and .5<=model['solverTarget']<=.6,'Unchanged area threshold required');parent_path=checked(model['field']);parent=json.loads(parent_path.read_text());projection=json.loads(checked(model['projection']).read_text());measurement=json.loads(checked(model['measurements']).read_text());checked(model['posePlan']);checked(model['fixedCrown']);need(parent['kind']=='queen.observed-skin-contact-field.v1'and parent['sourceRgbImported']is False and parent['skullDepthChanged']is False and parent['headAmplitudeChanged']is False and parent['projection']==model['projection']and parent['measurements']==model['measurements'],'Exact native contour fit required')
    weight=model['observationSupportWeight'];bound=model['maximumObservationComponentAdjustmentPixels'];need(weight==parent['supportWeightAtObservation']and .25<=weight<=1 and 0<bound<=measurement['uncertaintyPixels']<=10,'Adjustment exceeds native contour uncertainty');boundary=json.loads(checked(measurement['boundaryMeasurements']).read_text());labels=np.array(Image.open(checked(boundary['actualLabels'])));need(labels.shape==(768,768)and labels.dtype==np.uint8 and labels.max()<=18,'Native labels required');xy=np.array(projection['front']).reshape(-1,2);ref=np.array(projection['reference']).reshape(-1,2);locked=np.array(parent['lockedVertices']);distance=cKDTree(xy[locked]).query(xy)[0];initial=np.fromfile(checked(parent['field']),dtype='<f4').reshape(-1,2);limits=[];eligibility=[]
    for variable in model['variables']:
        i=variable['vertex'];need(variable['layer']=='front'and i<len(ref)and i not in locked and ref[i].min()>.001 and ref[i].max()<767.999,'Protected contour vertex');x,y=np.clip(np.rint(xy[i]-.5).astype(int),0,767);label=int(labels[y,x]);need(label in[0,1,17]and np.any(initial[i])and distance[i]>0,'Unobserved or protected contour support');need(np.array_equal(initial[i].astype(np.float64)*768,np.array(variable['original'])),'Contact vector changed');limit=bound/weight*float(smooth(0,25,distance[i]));limits.extend(component_limits(limit,model.get('adjustmentAxes',['x','y'])));eligibility.append(dict(vertex=i,semanticLabel=label,featureClearancePixels=float(distance[i]),maximumObservationComponentAdjustmentPixels=limit*weight,protected=False,reason='measured-skin-hair-contact-with-feature-feather'))
    fun,jac=functions(model);n=len(model['variables']);zero=np.zeros(2*n);j0=jac(zero);error=0.
    for k in np.unique(np.linspace(0,2*n-1,min(9,2*n),dtype=int)):
        step=np.zeros(2*n,dtype=np.complex128);step[k]=1e-20j;error=max(error,float(np.max(np.abs(np.imag(fun(step))/1e-20-j0[:,k]))))
    need(error<1e-7,'Area Jacobian check failed');output.mkdir();dependencies=[]
    for name in[Path(__file__).name,'constrain_observed_hair_outline.py','fit_observed_hair_outline.py']:
        p=output/name;p.write_bytes(Path(__file__).with_name(name).read_bytes());dependencies.append(record(p))
    # A near-tangent projected triangle can have a tiny baseline determinant.
    # Scale its inequality by a positive native-area factor for conditioning;
    # the zero set and the final unscaled ratio check remain unchanged.
    scales=np.minimum(1.,np.abs([row['baselineArea']for row in model['rows']]))
    start=zero;starting_field=None
    if model.get('previousSolution'):
        previous=json.loads(checked(model['previousSolution']).read_text());need(previous.get('initialFit',model['field'])==model['field'],'Warm start belongs to another fit')
        previous_values=np.fromfile(checked(previous['field']),dtype='<f4').reshape(-1,2)
        start=np.array([(previous_values[v['vertex']].astype(np.float64)*768-np.array(v['original']))for v in model['variables']]).ravel()
        start=np.clip(start,[lo for lo,hi in limits],[hi for lo,hi in limits]);starting_field=previous['field']
    result=minimize(lambda x:.5*np.dot(x,x),start,jac=lambda x:x,method='SLSQP',bounds=limits,constraints=[dict(type='ineq',fun=lambda x:fun(x)*scales,jac=lambda x:jac(x)*scales[:,None])],options={'ftol':1e-10,'maxiter':150});x=result.x;minimum=float(np.min(fun(x)));success=bool(result.success and np.isfinite(x).all()and minimum>=-1e-7 and minimum+model['solverTarget']>=.5 and all(lo<=v<=hi for v,(lo,hi)in zip(x,limits)))
    receipt=dict(kind='queen.observed-skin-contact-area-proposal.v1',success=success,message=str(result.message),model=record(file),parent=model['field'],dependencies=dependencies,eligibility=eligibility,adjustmentAxes=model.get('adjustmentAxes',['x','y']),variables=n,rows=len(model['rows']),iterations=int(result.nit),solverTarget=model['solverTarget'],readerRequiredArea=.5,initialMinimumRetainedArea=float(np.min(fun(zero)))+model['solverTarget'],minimumRetainedArea=minimum+model['solverTarget'],maximumObservationComponentAdjustmentPixels=bound,maximumObservationVectorAdjustmentPixels=float(np.linalg.norm(x.reshape(n,2),axis=1).max()*weight),jacobianMaximumError=error,conditioning='positive-min-1-native-baseline-area-px2',finalAcceptanceUsesUnscaledRatios=True,startingField=starting_field,seconds=time.monotonic()-started,fullFloat32PoseAuditRequired=True,actualRendererReviewed=False,productionAccepted=False);(output/'solver-result.json').write_text(json.dumps(receipt,indent=2,allow_nan=False)+'\n')
    if success:
        values=initial.copy()
        for i,v in enumerate(model['variables']):values[v['vertex']]=(np.array(v['original'])+x.reshape(n,2)[i])/768
        need(np.all(values[locked]==0)and np.isfinite(values).all()and np.linalg.norm(values,axis=1).max()<.18,'Unsafe constrained skin field');p=output/'skin-field.f32';values.tofile(p);report=dict(parent,initialFit=model['field'],constraintProposal=record(output/'solver-result.json'),field=record(p),maximumDisplacementPixels=float(np.linalg.norm(values,axis=1).max()*768),strictPoseAuditPassed=False,actualRendererReviewed=False,productionAccepted=False)
        for key in['field','projection','measurements','posePlan','fixedCrown']:checked(model[key])
        (output/'report.json').write_text(json.dumps(report,indent=2,allow_nan=False)+'\n')
    return receipt


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--input',type=Path,required=True);parser.add_argument('--output',type=Path,required=True);a=parser.parse_args();r=solve(a.input,a.output);print(json.dumps({k:r[k]for k in['success','message','variables','rows','iterations','minimumRetainedArea','maximumObservationVectorAdjustmentPixels','seconds']}))
