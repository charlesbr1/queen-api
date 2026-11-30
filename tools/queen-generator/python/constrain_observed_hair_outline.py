"""Minimum-change area proposal within an observed hair outline field.

Visible hair vectors remain bounded by the native measurement uncertainty;
face, eyes, mouth and chart borders are ineligible. Unlike the transparent
padding solver, this authoring step requires an actual canthal outline fit.
Every result still requires the unchanged complete Float32 pose audit and GPU
review. Neither a reduced optimization row set nor a solver success admits it.
"""
import argparse,json,os,time
from pathlib import Path
import cv2
import numpy as np
from PIL import Image
from scipy.optimize import minimize
from fit_observed_hair_outline import checked,record,need


def functions(model):
    variables,rows=model['variables'],model['rows'];n=len(variables);count=len(rows)
    need(0<n<=256 and 0<count<=100000 and count*2*n<=8000000,'Bounded outline constraint matrix required')
    raw_indices=np.array([r['variableIndices']for r in rows]);need(np.issubdtype(raw_indices.dtype,np.integer),'Integer variable indices required')
    idx=raw_indices.astype(int);p=np.array([r['points']for r in rows],dtype=float);b=np.array([r['basis']for r in rows],dtype=float);den=np.array([r['baselineArea']for r in rows],dtype=float)
    need(idx.shape==(count,3) and p.shape==(count,3,2) and b.shape==(count,3,2,2) and np.isfinite(p).all() and np.isfinite(b).all() and np.isfinite(den).all() and np.all(den!=0) and np.all((idx>=-1)&(idx<n)),'Invalid projected constraint arrays')
    need(not np.any(b[idx<0]),'Fixed outline vertex has nonzero basis')
    identities=set()
    for v in variables:
        need(v['layer']in['front','rear'] and type(v['vertex'])is int and v['vertex']>=0 and (v['layer'],v['vertex'])not in identities,'Unique outline variables required');identities.add((v['layer'],v['vertex']))
    used=set()
    for row in rows:
        layer='front'if row['layer']=='front'else'rear';need(row['layer']in['front','rear','rear body','rear strands'],'Unknown projection layer')
        vertices=row['vertices'];need(isinstance(vertices,list)and len(vertices)==3 and len(set(vertices))==3 and all(type(v)is int and v>=0 for v in vertices),'Three unique triangle vertices required')
        for i,v in zip(row['variableIndices'],row['vertices']):
            if i>=0:need((variables[i]['layer'],variables[i]['vertex'])==(layer,v),'Wrong outline constraint identity');used.add(i)
            else:need((layer,v)not in identities,'Unclaimed eligible variable in constraint')
    need(used==set(range(n)),'Unconstrained outline variable')
    margins=np.array([r.get('additionalRatioMargin',0.) for r in rows],dtype=float)
    need(np.isfinite(margins).all() and np.all(margins>=0),'Additional area margins must be finite and nonnegative')
    indices=np.where(idx<0,n,idx);rr=np.arange(count)
    def points(x):
        offsets=np.vstack([x.reshape(n,2),np.zeros((1,2))]);return p+np.einsum('nvij,nvj->nvi',b,offsets[indices])
    def fun(x):
        q=points(x);ab=q[:,1]-q[:,0];ac=q[:,2]-q[:,0];return(ab[:,0]*ac[:,1]-ab[:,1]*ac[:,0])/den-model['solverTarget']-margins
    def jac(x):
        q=points(x);a,c,d=q[:,0],q[:,1],q[:,2];gr=np.stack([np.column_stack([c[:,1]-d[:,1],d[:,0]-c[:,0]]),np.column_stack([d[:,1]-a[:,1],a[:,0]-d[:,0]]),np.column_stack([a[:,1]-c[:,1],c[:,0]-a[:,0]])],axis=1);g=np.einsum('nvi,nvij->nvj',gr,b)/den[:,None,None];out=np.zeros((count,2*n))
        for k in range(3):
            keep=idx[:,k]>=0
            for j in range(2):out[rr[keep],idx[keep,k]*2+j]+=g[keep,k,j]
        return out
    return fun,jac


def solve(file,output):
    started=time.monotonic();file=Path(file).resolve();output=Path(output).resolve();scope=Path(os.environ['QUEEN_OFFLINE_STAGE_ROOT']).resolve();need(output.is_relative_to(scope) and not output.exists(),'Fresh output inside explicit offline scope required');need(file.stat().st_size<=64*1024*1024,'Constraint model byte budget exceeded');model=json.loads(file.read_text());need(model['kind']=='queen.observed-outline-area-model.v1' and model['readerRequiredArea']==.5 and .5<=model['solverTarget']<=.6,'Unchanged area threshold required')
    parent_path,projection_path,measurements_path,plan_path=map(checked,[model['field'],model['projection'],model['measurements'],model['posePlan']]);parent=json.loads(parent_path.read_text());projection=json.loads(projection_path.read_text());measurement=json.loads(measurements_path.read_text());need(parent['kind']=='queen.observed-hair-outline-field.v1' and parent['sourceRgbImported']is False and parent['skinVolumeFit']is False and parent['projection']==model['projection'] and parent['measurements']==model['measurements'],'Exact measured outline parent required')
    weight=model['observationSupportWeight'];bound=model['maximumObservationComponentAdjustmentPixels'];need(weight==parent['supportWeightAtObservation'] and .25<=weight<=1 and 0<bound<=measurement['uncertaintyPixels']<=10,'Adjustment must remain bounded by declared native outline uncertainty')
    labels=np.array(Image.open(checked(measurement['actualLabels'])));need(labels.shape==(768,768)and labels.dtype==np.uint8 and labels.max()<=18,'Native semantic labels required');skin=np.isin(labels,np.arange(1,14));distance=cv2.distanceTransform((~skin).astype(np.uint8),cv2.DIST_L2,5);ref=np.array(projection['reference']).reshape(-1,2);dense={layer:np.fromfile(checked(parent['layers'][layer]['field']),dtype='<f4').reshape(-1,2)for layer in['front','rear']};eligibility=[]
    for v in model['variables']:
        i,layer=v['vertex'],v['layer'];need(i<len(ref) and ref[i].min()>.001 and ref[i].max()<767.999,'Chart border is protected');xy=np.array(projection['front'if layer=='front'else'rearBody']).reshape(-1,2)[i];x,y=np.clip(np.rint(xy-.5).astype(int),0,767);label=int(labels[y,x]);clearance=float(distance[y,x]);need(label in[0,17] and clearance>=30,'Only measured exterior hair or transparent support may vary');original=dense[layer][i].astype(np.float64)*768;need(np.array_equal(original,np.array(v['original'])) and np.any(original),'Variable differs from measured field');eligibility.append(dict(layer=layer,vertex=i,semanticLabel=label,skinClearancePixels=clearance,protected=False,reason='bounded-measured-exterior-hair-field'))
    fun,jac=functions(model);n=len(model['variables']);zero=np.zeros(2*n);j0=jac(zero);error=0.
    for k in np.unique(np.linspace(0,2*n-1,min(9,2*n),dtype=int)):
        step=np.zeros(2*n,dtype=np.complex128);step[k]=1e-20j;error=max(error,float(np.max(np.abs(np.imag(fun(step))/1e-20-j0[:,k]))))
    need(error<1e-7,'Area Jacobian check failed');output.mkdir();snapshot=output/'solver.py';snapshot.write_bytes(Path(__file__).read_bytes());helper=output/'fit_observed_hair_outline.py';helper.write_bytes(Path(__file__).with_name(helper.name).read_bytes());limit=bound/weight
    # Positive row conditioning preserves every constraint zero set. Admission
    # below checks the original unscaled ratios, never the optimizer residual.
    scales=np.minimum(1.,np.abs([row['baselineArea']for row in model['rows']]))
    result=minimize(lambda x:.5*np.dot(x,x),zero,jac=lambda x:x,method='SLSQP',bounds=[(-limit,limit)]*(2*n),constraints=[dict(type='ineq',fun=lambda x:fun(x)*scales,jac=lambda x:jac(x)*scales[:,None])],options={'ftol':1e-10,'maxiter':500});x=result.x;minimum=float(np.min(fun(x)));success=bool(result.success and np.isfinite(x).all() and minimum>=-1e-7 and minimum+model['solverTarget']>=.5 and np.max(np.abs(x))<=limit)
    receipt=dict(kind='queen.observed-hair-outline-area-proposal.v1',success=success,message=str(result.message),model=record(file),parent=model['field'],solver=record(snapshot),helper=record(helper),eligibility=eligibility,variables=n,rows=len(model['rows']),iterations=int(result.nit),solverTarget=model['solverTarget'],readerRequiredArea=.5,initialMinimumRetainedArea=float(np.min(fun(zero)))+model['solverTarget'],minimumRetainedArea=minimum+model['solverTarget'],maximumObservationComponentAdjustmentPixels=bound,maximumObservationVectorAdjustmentPixels=float(np.linalg.norm(x.reshape(n,2),axis=1).max()*weight),jacobianMaximumError=error,conditioning='positive-min-1-native-baseline-area-px2',finalAcceptanceUsesUnscaledRatios=True,seconds=time.monotonic()-started,fullFloat32PoseAuditRequired=True,actualRendererReviewed=False,productionAccepted=False)
    (output/'solver-result.json').write_text(json.dumps(receipt,indent=2,allow_nan=False)+'\n')
    if success:
        report=dict(parent);report.update(kind='queen.observed-hair-outline-field.v1',initialFit=model['field'],constraintProposal=record(output/'solver-result.json'),strictPoseAuditPassed=False,actualRendererReviewed=False,productionAccepted=False);report['layers']={}
        for layer in['front','rear']:
            values=dense[layer].copy();before=values.copy()
            for i,v in enumerate(model['variables']):
                if v['layer']==layer:values[v['vertex']]=(np.array(v['original'])+x.reshape(n,2)[i])/768
            need(np.isfinite(values).all() and np.linalg.norm(values,axis=1).max()<.18,'Excessive constrained field');p=output/(layer+'-field.f32');values.tofile(p);report['layers'][layer]=dict(field=record(p),changedVertices=int(np.any(values!=0,axis=1).sum()),maximumDisplacementPixels=float(np.linalg.norm(values,axis=1).max()*768),maximumAdjustmentPixels=float(np.linalg.norm(values-before,axis=1).max()*768))
        for r in[model['field'],model['projection'],model['measurements'],model['posePlan']]:checked(r)
        (output/'report.json').write_text(json.dumps(report,indent=2,allow_nan=False)+'\n')
    return receipt


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--input',type=Path,required=True);parser.add_argument('--output',type=Path,required=True);a=parser.parse_args();r=solve(a.input,a.output);print(json.dumps({k:r[k]for k in['success','message','variables','rows','iterations','minimumRetainedArea','maximumObservationVectorAdjustmentPixels','seconds']}))
