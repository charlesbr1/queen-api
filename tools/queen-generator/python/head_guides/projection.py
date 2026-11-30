"""ONE generic bounded projection of desired masked geometry. No re-fit of A/F."""
import numpy as np
from scipy.optimize import minimize
from scipy.sparse import coo_matrix

def area2(xy,tri):
 a,b,c=xy[tri[:,0]],xy[tri[:,1]],xy[tri[:,2]]
 return (b[:,0]-a[:,0])*(c[:,1]-a[:,1])-(b[:,1]-a[:,1])*(c[:,0]-a[:,0])

def compile_projection(neutral,tri,triangle_alpha_max,full_y,zero_y):
 edges=np.unique(np.sort(np.concatenate([tri[:,[0,1]],tri[:,[1,2]],tri[:,[2,0]]]),axis=1),axis=0)
 graph=coo_matrix((np.ones(len(edges)*2), (np.r_[edges[:,0],edges[:,1]],np.r_[edges[:,1],edges[:,0]])),shape=(len(neutral),len(neutral))).tocsr()
 base=area2(neutral,tri);sign=np.sign(base);baseabs=abs(base)
 return {'edges':edges,'graph':graph,'sign':sign,'baseabs':baseabs,'supported':triangle_alpha_max>0,'neutral':neutral,'tri':tri,'fullY':full_y,'zeroY':zero_y}

def project_once(plan,desired):
 tri=plan['tri'];neutral=plan['neutral'];base=plan['baseabs'];sign=plan['sign'];supported=plan['supported'];edges=plan['edges']
 ratio=area2(desired,tri)*sign/base
 seeds=supported&(ratio<.02)
 if not seeds.any():return desired.copy(),{'attempted':False,'reason':'No supported triangle violates positive-area floor','optimizerIterations':0,'objectiveEvaluations':0}
 active=np.zeros(len(neutral),bool);active[tri[seeds].ravel()]=True
 for _ in range(6):active|=(plan['graph']@active.astype(float))>0
 # Bottom frozen. The upper-vertex box bounds the solver; the caller separately
 # enforces <=1px on every actual embedded Vision87 observation.
 active &= neutral[:,1]<plan['zeroY']
 idx=np.flatnonzero(active);upper=neutral[idx,1]<=plan['fullY']
 limits=np.where(upper,1.,64.)
 weights=np.where(upper,200.,1.)
 e=edges[np.any(active[edges],axis=1)]
 support_idx=np.flatnonzero(supported)
 t=tri[support_idx];babs=base[support_idx];sgn=sign[support_idx]
 mu=20.;smooth=5.;barrier_threshold=.1;continuation=.01
 def objective(flat):
  delta=np.zeros_like(desired);delta[idx]=flat.reshape(-1,2);xy=desired+delta
  value=.5*np.sum(weights[:,None]*delta[idx]**2);grad=weights[:,None]*delta[idx]
  fullgrad=np.zeros_like(desired);fullgrad[idx]=grad
  edelta=delta[e[:,0]]-delta[e[:,1]]
  value+=.5*smooth*np.sum(edelta**2)
  np.add.at(fullgrad,e[:,0],smooth*edelta);np.add.at(fullgrad,e[:,1],-smooth*edelta)
  a,b,c=xy[t[:,0]],xy[t[:,1]],xy[t[:,2]]
  ar=((b[:,0]-a[:,0])*(c[:,1]-a[:,1])-(b[:,1]-a[:,1])*(c[:,0]-a[:,0]))*sgn/babs
  ps=np.zeros_like(ar);dp=np.zeros_like(ar)
  normal=(ar<barrier_threshold)&(ar>=continuation);low=ar<continuation
  ps[normal]=-np.log(ar[normal]/barrier_threshold)+ar[normal]/barrier_threshold-1
  dp[normal]=1/barrier_threshold-1/ar[normal]
  q=continuation;v0=-np.log(q/barrier_threshold)+q/barrier_threshold-1;d0=1/barrier_threshold-1/q
  z=ar[low]-q;ps[low]=v0+d0*z+.5*z*z/(q*q);dp[low]=d0+z/(q*q)
  value+=mu*ps.sum();factor=mu*dp*sgn/babs
  ga=np.stack([b[:,1]-c[:,1],c[:,0]-b[:,0]],1)*factor[:,None]
  gb=np.stack([c[:,1]-a[:,1],a[:,0]-c[:,0]],1)*factor[:,None]
  gc=np.stack([a[:,1]-b[:,1],b[:,0]-a[:,0]],1)*factor[:,None]
  np.add.at(fullgrad,t[:,0],ga);np.add.at(fullgrad,t[:,1],gb);np.add.at(fullgrad,t[:,2],gc)
  return float(value),fullgrad[idx].ravel()
 bounds=[(-float(z),float(z)) for z in np.repeat(limits,2)]
 result=minimize(objective,np.zeros(len(idx)*2),jac=True,method='L-BFGS-B',bounds=bounds,options={'maxiter':350,'maxfun':500,'ftol':1e-11,'gtol':1e-5,'maxls':30})
 output=desired.copy();output[idx]+=result.x.reshape(-1,2)
 assert np.array_equal(output[neutral[:,1]>=plan['zeroY']],desired[neutral[:,1]>=plan['zeroY']])
 return output,{'attempted':True,'optimizerSuccess':bool(result.success),'optimizerMessage':str(result.message),'optimizerIterations':int(result.nit),'objectiveEvaluations':int(result.nfev),'finalObjective':float(result.fun),'upperCorrectionComponentLimitPx':1.,'actualUpperVertexCorrectionMaxPx':float(np.linalg.norm(result.x.reshape(-1,2)[upper],axis=1).max()) if upper.any() else 0.,'activeVertices':len(idx),'initialSupportedAreaFloorViolations':int(seeds.sum()),'finalSupportedAreaFloorViolations':int((supported&(area2(output,tri)*sign/base<.02)).sum()),'method':'one infeasible-start smooth continuation of positive-area log barrier, smooth correction energy, L-BFGS-B with bottom frozen and upper-head box bound. End positivity must pass explicit gate.'}

def landmark_embedding(points,neutral,tri):
 a,b,c=neutral[tri[:,0]],neutral[tri[:,1]],neutral[tri[:,2]];det=area2(neutral,tri)
 ids=[];weights=[]
 for p in points:
  q=p-a;wb=(q[:,0]*(c[:,1]-a[:,1])-q[:,1]*(c[:,0]-a[:,0]))/det;wc=((b[:,0]-a[:,0])*q[:,1]-(b[:,1]-a[:,1])*q[:,0])/det;wa=1-wb-wc
  matches=np.flatnonzero((wa>=-1e-8)&(wb>=-1e-8)&(wc>=-1e-8))
  if not len(matches):raise ValueError('Landmark outside neutral grid')
  i=matches[0];ids.append(tri[i]);weights.append([wa[i],wb[i],wc[i]])
 return np.array(ids),np.array(weights)
