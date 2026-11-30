"""Regularize observed ear inversions under sampled projection constraints.

Eligibility identifies observations, not a hard displacement boundary. A compact
support and a finite-element bending penalty connect those observations to the
unchanged neighbouring surface. No anatomical 3-D root is inferred from labels.
"""
import time,json
from pathlib import Path
import numpy as np
from scipy.optimize import minimize
from scipy.spatial import cKDTree


LIMITS=json.loads((Path(__file__).with_name('ear_limits.json')).read_text())
def resource_need(ok, message):
    if not ok:raise ValueError('EAR_RELIEF_RESOURCE_LIMIT: '+message+'; no geometry approximation applied')

def continuous_proposal(reference, indices, target, fixed, audit, size):
    resource_need(np.size(reference)<=2*LIMITS['maxVertices'] and np.size(indices)<=3*LIMITS['maxTriangles'], 'mesh exceeds preparation budget')
    ref=np.asarray(reference,dtype=float).reshape(-1,2)*np.asarray(size,dtype=float)
    tri=np.asarray(indices,dtype=np.int64).reshape(-1,3)
    target=np.asarray(target,dtype=float);fixed=np.asarray(fixed,dtype=bool)
    n=len(ref)
    if target.shape!=(n,) or fixed.shape!=(n,) or not np.isfinite(ref).all() or not np.isfinite(target).all() or np.any(target<0):
        raise ValueError('Invalid continuous ear observations')
    if len(size)!=2 or any(not np.isfinite(v) or v<=0 for v in size):raise ValueError('Invalid image dimensions')
    if not len(tri) or tri.min()<0 or tri.max()>=n:raise ValueError('Invalid reference mesh')
    bound=np.zeros(n);groups=[];claimed=np.zeros(n,bool)
    for ear in audit['ears']:
        seed=np.asarray(ear.get('seedVertices',[]),dtype=np.int64)
        if not len(seed):continue
        if ear['status']!='measured' or seed.min()<0 or seed.max()>=n or len(np.unique(seed))!=len(seed) or np.any(target[seed]<=0) or np.any(fixed[seed]) or np.any(claimed[seed]):
            raise ValueError('Ambiguous measured ear seeds')
        span=float(ear['meshCollarPx'])
        if not np.isfinite(span) or span<=0:raise ValueError('Invalid measured mesh span')
        distance=cKDTree(ref[seed]).query(ref)[0]
        t=np.clip(distance/(2*span),0,1)
        envelope=(1-t)**4*(4*t+1);envelope[fixed]=0
        support=envelope*target[seed].max();support[support<1e-10]=0
        if np.any((support>0)&(bound>0)):raise ValueError('Ear smoothing supports overlap')
        bound+=support;claimed[seed]=True
        groups.append({'label':int(ear['label']),'seedVertices':seed.tolist(),'spanPx':span})
    if not np.array_equal(claimed,target>0):raise ValueError('Unbound ear observations')
    variables=np.flatnonzero(bound)
    resource_need(len(variables)<=LIMITS['maxSupportVertices'], f"{len(variables)} support vertices exceed {LIMITS['maxSupportVertices']}")
    affected=int(np.any(bound[tri]>0,axis=1).sum())
    resource_need(affected*LIMITS['projectionPoseCount']<=LIMITS['maxProjectionConstraints'], f"{affected*LIMITS['projectionPoseCount']} projected constraints exceed {LIMITS['maxProjectionConstraints']}")
    index={int(i):j for j,i in enumerate(variables)}
    # Jumps of piecewise linear depth gradients across shared triangle edges.
    # Pinned neighbours participate, so support ends cannot form a free hinge.
    T=ref[tri];e=T[:,1]-T[:,0];f=T[:,2]-T[:,0]
    area=e[:,0]*f[:,1]-e[:,1]*f[:,0]
    if not np.isfinite(area).all() or np.any(area<=0):raise ValueError('Invalid reference triangle area')
    G=np.stack([np.column_stack([(e[:,1]-f[:,1])/area,(f[:,0]-e[:,0])/area]),np.column_stack([f[:,1]/area,-f[:,0]/area]),np.column_stack([-e[:,1]/area,e[:,0]/area])],axis=1)
    edges={};bending=[]
    for it,ids in enumerate(tri):
        for a,b in [(0,1),(1,2),(2,0)]:
            key=tuple(sorted([int(ids[a]),int(ids[b])]))
            if key not in edges:edges[key]=it;continue
            jt=edges[key]
            if jt is None:raise ValueError('Non-manifold reference edge')
            edges[key]=None
            if not any(int(i) in index for i in np.r_[ids,tri[jt]]):continue
            length=np.linalg.norm(ref[key[0]]-ref[key[1]])
            resource_need((len(bending)+2)*len(variables)<=LIMITS['maxBendingCoefficients'], 'bending matrix exceeds coefficient budget')
            weight=np.sqrt(2*length*length/(area[it]+area[jt]));row=np.zeros((2,len(variables)))
            for k,j in enumerate(ids):
                if int(j) in index:row[:,index[int(j)]]+=G[it,k]*weight
            for k,j in enumerate(tri[jt]):
                if int(j) in index:row[:,index[int(j)]]-=G[jt,k]*weight
            bending.extend(row)
    return {'schema':'queen.ear-relief-proposal.v1','deltaDepthPx':bound.tolist(),
            'targetDepthPx':target.tolist(),'variables':variables.tolist(),
            'bending':np.asarray(bending).reshape(-1,len(variables)).tolist() if len(variables) else [],
            'groups':groups,'fixed':fixed.tolist(),
            'audit':{**audit,'supportVertices':len(variables),'supportSpans':2,
                     'regularizer':'shared-edge-depth-gradient-jumps',
                     'supportEnvelope':'compact-wendland-c2-sampled-on-mesh',
                     'continuousCertificate':False}}


def constrain(proposal, records):
    resource_need(len(proposal['deltaDepthPx'])<=LIMITS['maxVertices'], 'mesh exceeds preparation budget')
    resource_need(len(records)<=LIMITS['maxProjectionConstraints'], 'projection constraints exceed budget')
    resource_need(len(proposal.get('variables',[]))<=LIMITS['maxSupportVertices'], 'support exceeds vertex budget')
    upper=np.asarray(proposal['deltaDepthPx'],dtype=float)
    target=np.asarray(proposal['targetDepthPx'],dtype=float)
    if upper.ndim!=1 or target.shape!=upper.shape or not np.isfinite(upper).all() or not np.isfinite(target).all() or np.any(upper<0) or np.any(target<0):
        raise ValueError('Invalid proposed depth residual')
    variables=np.flatnonzero(upper);n=len(variables)
    if not n:
        if target.any():raise ValueError('Observed residual has no support')
        return upper.copy(),{'status':'no-correction','sampledPoses':0}
    if not records:raise ValueError('Nonzero residual requires projection constraints')
    if proposal['variables']!=variables.tolist():raise ValueError('Inconsistent ear support')
    lookup={int(i):j for j,i in enumerate(variables)}
    resource_need(len(proposal['bending'])*n<=LIMITS['maxBendingCoefficients'], 'bending matrix exceeds coefficient budget')
    if any(not isinstance(row,list) or len(row)!=n for row in proposal['bending']):raise ValueError('Invalid ear bending rows')
    B=np.asarray(proposal['bending'],dtype=float)
    if B.ndim!=2 or B.shape[1]!=n or not np.isfinite(B).all():raise ValueError('Invalid ear bending operator')
    H=B.T@B;weights=[];claimed=np.zeros(n,bool)
    for group in proposal['groups']:
        span=group['spanPx'];seed=group['seedVertices']
        if not np.isfinite(span) or span<=0 or len(set(seed))!=len(seed) or any(i not in lookup for i in seed):raise ValueError('Invalid ear fitting group')
        mask=np.zeros(n);mask[[lookup[i] for i in seed]]=1
        if np.any(claimed&(mask>0)) or np.any(target[variables][mask>0]<=0):raise ValueError('Ambiguous ear fitting group')
        claimed|=mask>0;weights.append((mask,span))
    if not np.array_equal(claimed,target[variables]>0) or np.any(target[upper==0]):raise ValueError('Unbound fitting targets')
    ids=np.array([x['ids'] for x in records]);base=np.array([x['base'] for x in records]);direction=np.array([x['direction'] for x in records]);area=np.array([x['referenceArea'] for x in records]);poses=np.array([x['pose'] for x in records])
    if ids.shape!=(len(records),3) or ids.dtype.kind not in 'iu' or ids.min()<0 or ids.max()>=len(upper) or base.shape!=(len(records),3,2) or direction.shape!=base.shape or poses.shape!=(len(records),3):raise ValueError('Invalid projection constraint dimensions')
    if any(not np.isfinite(x).all() for x in (base,direction,area,poses)) or np.any(area<=0):raise ValueError('Invalid projection constraints')
    if set(variables)-set(ids.ravel()):raise ValueError('Unconstrained ear support')
    indices=np.array([[lookup.get(int(i),n) for i in row] for row in ids])
    if np.any(direction[indices==n]):raise ValueError('Unbound projection direction')
    goal=target[variables];bound=upper[variables]
    cross=lambda a,b:a[...,0]*b[...,1]-a[...,1]*b[...,0]
    def points(x,sel):return base[sel]+direction[sel]*np.r_[x,0][indices[sel],None]
    def jac(x,sel):p=points(x,sel);return cross(p[:,1]-p[:,0],p[:,2]-p[:,0])/area[sel]
    allidx=np.arange(len(records));original=jac(np.zeros(n),allidx)
    threshold=np.where(original>0,np.minimum(.02,original*.5),original)
    select=np.flatnonzero((jac(np.minimum(bound,goal),allidx)<threshold)|np.all(np.abs(poses)==1,axis=1))
    def congrad(x):
        p=points(x,select);b=p[:,1]-p[:,0];c=p[:,2]-p[:,0];q=direction[select];a=area[select];g=np.zeros((len(select),n+1))
        values=np.stack([cross(-q[:,0],c)+cross(b,-q[:,0]),cross(q[:,1],c),cross(b,q[:,2])],axis=1)/a[:,None]
        np.add.at(g,(np.arange(len(select))[:,None],indices[select]),values);return g[:,:n]
    # Fixed balance reviewed in the pilot; no subject-specific amplitudes.
    def objective(x):return float(x@H@x+sum(4*np.dot(mask,(x-goal)**2)/span**2 for mask,span in weights))
    def gradient(x):return 2*(H@x+sum(4*mask*(x-goal)/span**2 for mask,span in weights))
    start=time.monotonic();x=np.zeros(n);passes=[]
    for _ in range(5):
        resource_need(len(select)*(n+1)<=LIMITS['maxConstraintJacobianCoefficients'], 'active projection Jacobian exceeds coefficient budget')
        result=minimize(objective,x,jac=gradient,bounds=list(zip(np.zeros(n),bound)),constraints=[{'type':'ineq','fun':lambda v:jac(v,select)-threshold[select],'jac':congrad}],method='SLSQP',options={'ftol':1e-9,'maxiter':200})
        if not result.success or not np.isfinite(result.x).all():raise ValueError('Ear residual optimization failed; no candidate')
        x=result.x;violation=jac(x,allidx)-threshold;bad=np.flatnonzero(violation< -1e-6)
        passes.append({'iterations':int(result.nit),'activeConstraints':len(select),'violations':len(bad),'minimumMargin':float(violation.min())})
        if not len(bad):break
        select=np.union1d(select,bad)
    else:raise ValueError('Unresolved ear constraints; no candidate')
    tested=jac(x,allidx)
    if not np.isfinite(tested).all() or np.any(tested[original>0]<=0) or np.any(x<0) or np.any(x>bound):raise ValueError('Unsafe constrained ear residual')
    output=np.zeros(len(upper));output[variables]=x
    return output,{'status':'sampled-constraints-passed','continuousCertificate':False,'fidelity':4,'sampledPoses':len(np.unique(poses,axis=0)),'variables':n,'constraints':len(records),'passes':passes,'maximumDeltaPx':float(output.max()),'bendingEnergy':float(x@H@x),'fidelityRmsePx':float(np.sqrt(np.mean((x[claimed]-goal[claimed])**2))),'minimumPositiveJacobian':float(tested[original>0].min()),'seconds':time.monotonic()-start}
