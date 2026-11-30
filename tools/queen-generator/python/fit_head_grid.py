#!/usr/bin/env python3
"""Compile a local FLUX head into shared 2D nodal fields.

One bounded fitting policy for every portrait/pose; no target avatar, RGB fitting, depth,
flow, anatomical patch or pixel painting. Registration reads Vision87 and alpha.
The caller supplies original native fan weights for post-quantization validation.
"""
from pathlib import Path
import argparse, hashlib, json, time
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, binary_fill_holes, label, map_coordinates
from scipy.sparse import coo_matrix, diags, kron, eye
from scipy.sparse.linalg import spsolve

SIZE, GRID, QUANTIZATION = 768, 80, 16384
REGIONS = ('faceContour','leftEye','rightEye','leftPupil','rightPupil',
           'leftEyebrow','rightEyebrow','nose','noseCrest','outerLips','innerLips','medianLine')
COUNTS = (17,6,6,1,1,6,6,8,6,14,6,10)
PARAMS = dict(landmarkWeight=1000., membraneDisplacementWeight=.1,
              laplacianDisplacementWeight=10., displacementMagnitudeWeight=.0001,
              areaBarrierWeight=25., jacobianShapeWeight=10.)
COHERENCE_AREA_MARGIN = .02

class HeadFitQualityError(ValueError):
 def __init__(self,message,quality):
  super().__init__(message);self.quality=quality

def sha(p): return hashlib.sha256(Path(p).read_bytes()).hexdigest()
def write_json(p, value): p.write_text(json.dumps(value, indent=2, allow_nan=False)+'\n')
def signed_area2(xy, tri):
    p = xy[tri]; a, b = p[:,1]-p[:,0], p[:,2]-p[:,0]
    return a[:,0]*b[:,1]-a[:,1]*b[:,0]
def grid_and_triangles():
    axis=np.linspace(-.5,SIZE-.5,GRID)
    yy,xx=np.meshgrid(axis,axis,indexing='ij'); base=np.stack([xx,yy],-1).reshape(-1,2)
    ids=np.arange(GRID*GRID).reshape(GRID,GRID)
    a,b,c,d=ids[:-1,:-1],ids[:-1,1:],ids[1:,1:],ids[1:,:-1]
    tri=np.stack([np.stack([a,b,c],-1),np.stack([a,c,d],-1)],-2).reshape(-1,3).astype(np.int32)
    return base,tri
def landmark_basis(points):
    if not np.isfinite(points).all() or ((points<-.5)|(points>SIZE-.5)).any():
        raise ValueError('Neutral control outside grid')
    cell=(points+.5)/(SIZE/(GRID-1)); ij=np.clip(np.floor(cell).astype(int),0,GRID-2)
    x,y=(cell-ij).T; a=ij[:,1]*GRID+ij[:,0]; upper=x>=y
    indices=np.stack([a,np.where(upper,a+1,a+GRID+1),np.where(upper,a+GRID+1,a+GRID)],-1)
    bary=np.where(upper[:,None],np.stack([1-x,x-y,y],-1),np.stack([1-y,x,y-x],-1))
    return indices,bary

class Objective:
 def __init__(self,base,tri,fixed,lm_ids,lm_bary,target,control_weights=None,coherence=(),hidden_face_controls=(),landmark_penalty=1.):
  self.parameters={**PARAMS,'landmarkWeight':PARAMS['landmarkWeight']*landmark_penalty}
  self.base=base;self.tri=tri;self.fixed=fixed;self.free=~fixed;self.target=target
  n=len(base);grid=np.arange(n).reshape(80,80)
  self.aa=np.r_[grid[:,:-1].ravel(),grid[:-1].ravel()]
  self.bb=np.r_[grid[:,1:].ravel(),grid[1:].ravel()]
  inc=coo_matrix((np.r_[np.ones(len(self.aa)),-np.ones(len(self.aa))],
    (np.r_[np.arange(len(self.aa)),np.arange(len(self.aa))],np.r_[self.aa,self.bb])),shape=(len(self.aa),n)).tocsr()
  self.L=(inc.T@inc).tocsr()
  self.B=coo_matrix((lm_bary.ravel(),(np.repeat(np.arange(len(lm_ids)),3),lm_ids.ravel())),shape=(len(lm_ids),n)).tocsr()
  p=base[tri];e=np.stack([p[:,1]-p[:,0],p[:,2]-p[:,0]],-1)
  self.inv0=np.linalg.inv(e);self.area0=signed_area2(base,tri)
  assert (self.area0>0).all()
  # Static diagonal of the identity's quadratic terms and area Hessian.
  diagonal=np.full((n,2),PARAMS['displacementMagnitudeWeight'])
  ldiag=self.parameters['landmarkWeight']*np.asarray(self.B.power(2).sum(axis=0)).ravel()
  sdiag=PARAMS['membraneDisplacementWeight']*self.L.diagonal()
  bdiag=PARAMS['laplacianDisplacementWeight']*np.asarray(self.L.power(2).sum(axis=0)).ravel()
  diagonal+=(ldiag+sdiag+bdiag)[:,None]
  gA=self.area_gradient(p)
  for corner in range(3):np.add.at(diagonal,tri[:,corner],PARAMS['areaBarrierWeight']*(gA[:,corner]/self.area0[:,None])**2)
  self.scale=1/np.sqrt(np.maximum(diagonal,1e-12))
  availability=np.ones(len(lm_ids)) if control_weights is None else np.asarray(control_weights,float)
  hidden=set(hidden_face_controls)
  if not hidden.issubset({29,30}):raise ValueError('Only unobservable closed-eye pupils may be omitted')
  required=np.ones(87);required[list(hidden)]=0
  if availability.shape!=(len(lm_ids),) or not np.isfinite(availability).all() or ((availability!=0)&(availability!=1)).any() or not np.array_equal(availability[:87],required):
   raise ValueError('All face controls and explicit binary contour availability required')
  scale=np.sqrt(np.r_[np.ones(87),np.full(len(lm_ids)-87,.3)]*availability)
  self.B=self.B.multiply(scale[:,None]).tocsr(); self.target=self.target*scale[:,None]
  self.evaluations=0;self.invalid_trials=0;self.coherence=coherence
  # Sampling a constraint more densely must not increase its total pressure
  # relative to the native landmarks. Every sample still has a hard positive
  # area domain, and the final Q14 fields still need the continuous certificate.
  self.coherence_weight=PARAMS['areaBarrierWeight']/max(1,len(coherence))

 @staticmethod
 def area_gradient(p):
  a,b,c=p[:,0],p[:,1],p[:,2]
  return np.stack([np.stack([b[:,1]-c[:,1],c[:,0]-b[:,0]],1),
    np.stack([c[:,1]-a[:,1],a[:,0]-c[:,0]],1),
    np.stack([a[:,1]-b[:,1],b[:,0]-a[:,0]],1)],1)

 def positions(self,z):
  d=np.zeros_like(self.base);d[self.free]=z.reshape(-1,2)*self.scale[self.free]
  return self.base+d

 def pack(self,d):return (d[self.free]/self.scale[self.free]).ravel()

 def evaluate(self,z,parts=False):
  self.evaluations+=1;xy=self.positions(z);d=xy-self.base;p=xy[self.tri]
  e1,e2=p[:,1]-p[:,0],p[:,2]-p[:,0]
  area=e1[:,0]*e2[:,1]-e1[:,1]*e2[:,0];q=area/self.area0
  if not np.isfinite(q).all() or (q<=0).any():
   self.invalid_trials+=1
   # L-BFGS' Fortran line search can falsely terminate on inf+zero gradient.
   # This finite sentinel is rejection-only, never the feasible objective:
   # it dwarfs every feasible energy and callbacks explicitly reject it.
   violation=np.minimum(np.nan_to_num(q,nan=-1.,neginf=-1e6,posinf=1e6),0.)
   gA=self.area_gradient(p);rejection_gradient=np.zeros_like(self.base)
   coefficients=2*(violation-1)/self.area0
   coefficients[q>0]=0
   for corner in range(3):np.add.at(rejection_gradient,self.tri[:,corner],coefficients[:,None]*gA[:,corner])
   gz=(rejection_gradient[self.free]*self.scale[self.free]).ravel()
   return (1e30,gz,None) if parts else (1e30,gz)
  residual=self.B@xy-self.target;curvature=self.L@d
  edge=d[self.aa]-d[self.bb]
  wl,wm,wb,wmag,wa,wshape=(self.parameters[k] for k in ['landmarkWeight','membraneDisplacementWeight',
    'laplacianDisplacementWeight','displacementMagnitudeWeight','areaBarrierWeight','jacobianShapeWeight'])
  terms={'landmarks':.5*wl*float(np.sum(residual**2)),
    'membrane':.5*wm*float(np.sum(edge**2)),
    'laplacian':.5*wb*float(np.sum(curvature**2)),
    'magnitude':.5*wmag*float(np.sum(d**2)),
    'areaBarrier':wa*float(np.sum(q-1-np.log(q)))}
  E=np.stack([e1,e2],-1);J=E@self.inv0;s=np.sum(J**2,axis=(1,2));r=s/q
  terms['jacobianShape']=.5*wshape*float(np.sum((r-2)**2))
  gradient=wl*(self.B.T@residual)+wb*(self.L@curvature)+wmag*d
  np.add.at(gradient,self.aa,wm*edge);np.add.at(gradient,self.bb,-wm*edge)
  # d(||J||F²)/dE = 2 J inv(E0)^T; each E column is an edge.
  gE=2*J@np.swapaxes(self.inv0,1,2)
  gS=np.stack([-gE.sum(axis=2),gE[:,:,0],gE[:,:,1]],1)
  gA=self.area_gradient(p)
  coefficientA=(wa*(1-1/q)-wshape*(r-2)*s/q**2)/self.area0
  coefficientS=wshape*(r-2)/q
  triangle_gradient=coefficientA[:,None,None]*gA+coefficientS[:,None,None]*gS
  for corner in range(3):np.add.at(gradient,self.tri[:,corner],triangle_gradient[:,corner])
  terms['coherenceAreaBarrier']=0.
  for factor,offset in self.coherence:
   mixed=(offset+factor*xy)[self.tri];mq=signed_area2(offset+factor*xy,self.tri)/self.area0-COHERENCE_AREA_MARGIN
   if not np.isfinite(mq).all() or (mq<=0).any():
    self.invalid_trials+=1
    return (1e30,np.zeros_like(z),None) if parts else (1e30,np.zeros_like(z))
   terms['coherenceAreaBarrier']+=self.coherence_weight*float(np.sum(mq-1-np.log(mq)))
   mg=self.coherence_weight*(1-1/mq)*factor/self.area0
   mA=self.area_gradient(mixed)
   for corner in range(3):np.add.at(gradient,self.tri[:,corner],mg[:,None]*mA[:,corner])
  gz=(gradient[self.free]*self.scale[self.free]).ravel();value=sum(terms.values())
  if not np.isfinite(value) or not np.isfinite(gz).all():
   self.invalid_trials+=1
   return (np.inf,np.zeros_like(z),None) if parts else (np.inf,np.zeros_like(z))
  if parts:return value,gz,terms
  return value,gz

def _fit_pass(base,tri,fixed,lm_ids,lm_bary,target, verbose=False,control_weights=None,coherence=(),hidden_face_controls=(),landmark_limit=None,landmark_penalty=1.,storage_validator=None):
 o=Objective(base,tri,fixed,lm_ids,lm_bary,target,control_weights,coherence,hidden_face_controls,landmark_penalty);n=len(base)
 wl,wm,wb,wmag,wa,ws=[o.parameters[k] for k in ['landmarkWeight','membraneDisplacementWeight','laplacianDisplacementWeight','displacementMagnitudeWeight','areaBarrierWeight','jacobianShapeWeight']]
 scalar=wl*(o.B.T@o.B)+wm*o.L+wb*(o.L@o.L)+wmag*eye(n)
 H0=kron(scalar,eye(2),format='csr')
 cols=(tri[:,:,None]*2+np.arange(2)).ravel();rows=np.repeat(np.arange(len(tri)),6)
 free=np.flatnonzero(np.repeat(o.free,2));xy=base.copy();log=[];started=time.perf_counter();reason='budget';best=None
 for it in range(81):
  f,gz,parts=o.evaluate(o.pack(xy-base),parts=True)
  gpx=np.zeros_like(base);gpx[o.free]=gz.reshape(-1,2)/o.scale[o.free]
  gn=float(np.abs(gpx[o.free]).max());p=xy[tri];a=signed_area2(xy,tri);q=a/o.area0
  lmError=np.linalg.norm(o.B@xy-o.target,axis=1)
  if verbose and it%5==0:
   print(json.dumps({'iter':it,'value':f,'lmP95':float(np.percentile(lmError,95)),'minQ':float(q.min()),'gradientPx':gn}),flush=True)
  log.append({'iteration':it,'value':f,'lmP95':float(np.percentile(lmError,95)),'minimumAreaRatio':float(q.min()),'gradientPx':gn})
  # Smoothness is a soft objective; the face error is a hard output contract.
  # A later lower-energy iterate can violate that contract. Retain the best
  # feasible iterate, including the actual storage quantization, rather than
  # discarding a valid fit at the end of the optimization budget.
  if landmark_limit is not None and np.percentile(lmError[:87],95)<landmark_limit:
   quantized=(np.rint((xy+.5)/SIZE*QUANTIZATION)/QUANTIZATION).astype('<f4').astype(float)*SIZE-.5
   stored_error=np.linalg.norm(o.B@quantized-o.target,axis=1)
   if (signed_area2(quantized,tri).min()>0 and np.percentile(stored_error[:87],95)<landmark_limit
       and (best is None or f<best[0]) and (storage_validator is None or storage_validator(quantized))):
    best=(f,it,xy.copy())
  if gn<1e-3:reason='projected-gradient';break
  # The same photograph must receive the same bounded numerical work even
  # while FLUX or another process occupies the machine. Wall time is audit
  # data only; the stage runner owns timeout/cancellation of the whole fit.
  if it==80:break
  gq=o.area_gradient(p)/o.area0[:,None,None]
  E=np.stack([p[:,1]-p[:,0],p[:,2]-p[:,0]],-1);J=E@o.inv0;s=np.sum(J**2,axis=(1,2))
  gE=2*J@np.swapaxes(o.inv0,1,2);gS=np.stack([-gE.sum(axis=2),gE[:,:,0],gE[:,:,1]],1)
  gr=gS/q[:,None,None]-(s/q**2)[:,None,None]*gq
  Gq=coo_matrix((gq.ravel(),(rows,cols)),shape=(len(tri),2*n)).tocsr()[:,free]
  Gr=coo_matrix((gr.ravel(),(rows,cols)),shape=(len(tri),2*n)).tocsr()[:,free]
  H=H0[free][:,free]+Gq.T@diags(wa/q**2)@Gq+ws*(Gr.T@Gr)
  for factor,offset in coherence:
   mixed=offset+factor*xy;mq=signed_area2(mixed,tri)/o.area0-COHERENCE_AREA_MARGIN
   mG=coo_matrix(((factor*o.area_gradient(mixed[tri])/o.area0[:,None,None]).ravel(),(rows,cols)),shape=(len(tri),2*n)).tocsr()[:,free]
   H=H+mG.T@diags(o.coherence_weight/mq**2)@mG
  b=-gpx.ravel()[free];step=spsolve(H.tocsc(),b)
  if not np.isfinite(step).all():reason='invalid-direction';break
  relative=float(np.linalg.norm(H@step-b)/max(np.linalg.norm(b),1e-12))
  if relative>1e-6:reason='linear-solve';break
  d=np.zeros_like(base);d.ravel()[free]=step
  slope=float(np.sum(gpx*d))
  if slope>=0:reason='non-descent';break
  alpha=1.
  while alpha>=2**-30:
   trial=xy+alpha*d;ar=signed_area2(trial,tri)
   if ar.min()>0:
    ft=o.evaluate(o.pack(trial-base))[0]
    if ft<1e29 and ft<=f+1e-4*alpha*slope:break
   alpha*=.5
  if alpha<2**-30:reason='line-search';break
  xy=trial;log[-1].update(alpha=alpha,linearSolveRelativeError=relative)
 selected=None
 if best is not None:
  _,selected,xy=best
 return xy,{'termination':reason,'seconds':time.perf_counter()-started,'iterations':len(log)-1,'selectedFeasibleIteration':selected,'landmarkLimit':landmark_limit,'history':log,'sourceEnergyParameters':o.parameters,'coherenceSamples':len(coherence),'coherenceSampleWeight':o.coherence_weight if coherence else 0.,'coherenceAreaMargin':COHERENCE_AREA_MARGIN if coherence else 0.}


def fit(base,tri,fixed,lm_ids,lm_bary,target, verbose=False,control_weights=None,coherence=(),hidden_face_controls=(),landmark_limit=None,storage_validator=None):
 # A converged soft optimum need not satisfy the photographic accuracy
 # contract. A bounded penalty continuation restores that constraint instead
 # of weakening the output gate or endlessly regenerating a usable photo.
 # Already feasible portraits keep their original solution exactly.
 passes=[]
 for penalty in ([1.,2.,4.,8.,16.] if landmark_limit is not None else [1.]):
  xy,audit=_fit_pass(base,tri,fixed,lm_ids,lm_bary,target,verbose,control_weights,coherence,hidden_face_controls,landmark_limit,penalty,storage_validator)
  passes.append(dict(multiplier=penalty,seconds=audit['seconds'],iterations=audit['iterations'],selectedFeasibleIteration=audit['selectedFeasibleIteration']))
  if landmark_limit is None or audit['selectedFeasibleIteration'] is not None:break
 audit['penaltyPasses']=passes
 audit['seconds']=sum(p['seconds'] for p in passes)
 return xy,audit


def coherent_source_problem(fields,tri,control_triangles,k,bad):
 """Constrain a source against the actual stored neighbours and full domain."""
 from observed_bank import certify_simplex_fields
 stored=fields.astype(float)*SIZE-.5;coherence=[]
 incident=[ids for ids in control_triangles if k in ids]
 for ids in incident:
  other=[i for i in ids if i!=k]
  for factor in [.25,.5,.75]:
   for t in [0.,.25,.5,.75,1.]:
    coherence.append((factor,(1-factor)*(t*stored[other[0]]+(1-t)*stored[other[1]])))
 for report in bad:
  ids=report['controlTriangle']
  if k not in ids:continue
  for witness in report['failedWitnesses']:
   weights=witness['weights'];factor=weights[ids.index(k)]
   if factor>0:
    offset=sum(w*stored[i] for i,w in zip(ids,weights) if i!=k)
    coherence.append((factor,offset))
 def storage_valid(candidate):
  trial=fields.copy();trial[k]=(candidate+.5)/SIZE
  return not any(r['flips'] for r in certify_simplex_fields(trial,tri,incident,SIZE))
 return coherence,storage_valid

def silhouette(alpha,lm,span=110):
 # Eyes define source roll; arc correspondence is ordered in the head frame.
 a=gaussian_filter(alpha.astype(float)/255,1.2)>.5
 a=binary_fill_holes(a);lab,count=label(a)
 # Vision pupil centres are points29,30; using means of both eye contours too.
 left=lm[17:23].mean(0);right=lm[23:29].mean(0)
 if left[0]>right[0]:left,right=right,left
 centre=(left+right)/2+np.array([0.,35.])
 component=lab[int(round(centre[1])),int(round(centre[0]))]
 if not component:raise ValueError('Head centre outside alpha component')
 a=lab==component
 roll=np.arctan2(*(right-left)[::-1]);count=29 if span==110 else (45 if span==210 else 59)
 angles=np.linspace(-90-span/2,-90+span/2,count)*np.pi/180+roll
 # A bowed head puts the eye-centred origin lower in the canvas. Search the
 # entire image diagonal, retaining the original quarter-pixel sampling.
 radius_maximum=float(np.ceil(np.hypot(SIZE,SIZE)))
 radii=np.arange(0,radius_maximum+.25,.25)
 points=[]
 for angle in angles:
  direction=np.array([np.cos(angle),np.sin(angle)])
  coords=centre[None,:]+radii[:,None]*direction
  value=map_coordinates(a.astype(float),coords[:,::-1].T,order=1,mode='constant',cval=0)
  outside=np.flatnonzero(value<.5)
  if not len(outside) or outside[0]<10:raise ValueError('No valid silhouette exit')
  j=outside[0];fraction=(value[j-1]-.5)/(value[j-1]-value[j]);r=radii[j-1]+fraction*(radii[j]-radii[j-1])
  points.append(centre+r*direction)
 return np.array(points),{'centre':centre.tolist(),'rollRadians':float(roll),'anglesDegrees':np.rad2deg(angles).tolist(),'radiusMaximum':radius_maximum,'blurSigma':1.2,'threshold':.5,'connectedComponent':int(component)}

def lower_silhouette(alpha,lm,bottom,allow_clipped=False):
 # Correspond only the alpha-connected outer neck/hair boundary, not invented
 # skin. Below the observed jaw, normalized levels terminate above the fixed
 # lower field. For long hair these are hair silhouette observations.
 a=gaussian_filter(alpha.astype(float)/255,1.2)
 connected=binary_fill_holes(a>.5);labels,count=label(connected)
 centre=lm[29:31].mean(0)
 component=labels[int(round(centre[1]+35)),int(round(centre[0]))]
 if not component:raise ValueError('Observed face outside alpha component')
 a=np.where(labels==component,a,0)
 top=float(lm[:17,1].max()+4)
 if top>=bottom-4:raise ValueError('Insufficient observed lower silhouette span')
 points=[];available=[];x=np.arange(SIZE,dtype=float);mid=int(round(centre[0]))
 for y in np.linspace(top,bottom,8):
  samples=map_coordinates(a,np.vstack([np.full(SIZE,y),x]),order=1,mode='constant',cval=0)
  if samples[mid]<=.5:raise ValueError('Lower silhouette missing at face centre')
  lo=mid;hi=mid
  while lo>0 and samples[lo-1]>.5:lo-=1
  while hi<SIZE-1 and samples[hi+1]>.5:hi+=1
  if not allow_clipped and (lo==0 or hi==SIZE-1):raise ValueError('Lower silhouette clipped by source edge')
  left=0. if lo==0 else lo-1+(.5-samples[lo-1])/(samples[lo]-samples[lo-1])
  right=float(SIZE-1) if hi==SIZE-1 else hi+(samples[hi]-.5)/(samples[hi]-samples[hi+1])
  points.extend([[left,y],[right,y]])
  available.extend([lo>0,hi<SIZE-1])
 return (np.asarray(points),np.asarray(available)) if allow_clipped else np.asarray(points)

def input_rows(manifest,boundary_span=110,reference_exterior=False):
    d=json.loads(manifest.read_text())
    observed=d.get('schema')=='queen.head.observed-bank.v1'
    if reference_exterior and not observed:raise ValueError('Reference exterior requires observed photographs')
    if observed:
        from observed_bank import validate_bank
        rows,poses,_=validate_bank(d)
    else: rows=sorted(d['nodes'],key=lambda r:r['pointId'])
    if not observed:
        if [r['pointId'] for r in rows] != list(range(17)):
            raise ValueError('Expected the 17 native head nodes with explicit IDs')
        poses=np.array([[r['yaw'],r['pitch']]for r in rows],float)
        expected={(0.,0.)}|{(x,y)for radius in [10,20]for x in [-radius,0,radius]for y in [-radius,0,radius]if max(abs(x),abs(y))==radius}
        if not np.isfinite(poses).all() or set(map(tuple,poses))!=expected or tuple(poses[0])!=(0,0):
            raise ValueError('Expected original native 17-node fan')
        ordered=((0,0),(0,10),(10,10),(0,20),(20,20),(10,0),(20,0),(10,-10),(20,-20),
                 (0,-10),(0,-20),(-10,-10),(-20,-20),(-10,0),(-20,0),(-10,10),(-20,20))
        if not np.array_equal(poses,np.asarray(ordered)):
            raise ValueError('Pose IDs do not match the fixed native fan order')
    # Preflight every Vision jaw before selecting the fixed lower region.
    jaw_limits=[]
    for row in rows:
        rec=row['landmarks'];path=Path(rec['path'])
        if path.suffix.lower()!='.json' or path.resolve().suffix.lower()!='.json' or sha(path)!=rec['sha256']:
            raise ValueError('Invalid landmark input for lower anchor policy')
        native=json.loads(path.read_text())
        if native.get('imageSize')!=[SIZE,SIZE]:raise ValueError('Native landmark dimensions mismatch')
        jaw=np.asarray(native['regions']['faceContour'],float)
        if jaw.shape!=(17,2) or not np.isfinite(jaw).all():raise ValueError('Invalid observed jaw limits')
        jaw_limits.append(float(jaw[:,1].max()))
    maximum_jaw=max(jaw_limits)
    if maximum_jaw+24>SIZE-16:raise ValueError('Observed jaw approaches lower image boundary; input views need safer framing')
    lower_anchor=max(680.,float(np.ceil(maximum_jaw+24)))
    landmarks=[]; silhouettes=[]; hashes=[];availability=[]
    for row in rows:
        files={key:row[key] for key in ['rgb','alpha','landmarks']}
        for key,rec in files.items():
            allowed={'.json'} if key=='landmarks' else {'.png','.jpg','.jpeg','.webp'}
            path=Path(rec['path'])
            if path.suffix.lower() not in allowed or path.resolve().suffix.lower() not in allowed:raise ValueError('Only image/landmark files allowed; target packs forbidden')
            if sha(rec['path'])!=rec['sha256']: raise ValueError('Source hash mismatch')
        with Image.open(files['rgb']['path']) as rgb_image:
            if rgb_image.size!=(SIZE,SIZE):raise ValueError('RGB dimensions mismatch')
            rgb_image.verify()
        lm=json.loads(Path(files['landmarks']['path']).read_text())
        if lm['imageSize']!=[SIZE,SIZE] or tuple(len(lm['regions'][r])for r in REGIONS)!=COUNTS:
            raise ValueError('Expected native 768 Vision87 observations')
        points=np.concatenate([np.asarray(lm['regions'][r],float)for r in REGIONS])
        if points.shape!=(87,2) or not np.isfinite(points).all():raise ValueError('Invalid facial landmarks')
        with Image.open(files['alpha']['path'])as image:
            if image.size!=(SIZE,SIZE):raise ValueError('Alpha dimensions mismatch')
            alpha=np.array(image.convert('RGBA'))[:,:,3]
        if reference_exterior:
            # The reader transports the original photographic exterior. Its
            # other views provide facial observations, not neck/hair boundary
            # correspondences. Do not require unused contours to exist below
            # the eye centre: a turned head can naturally overhang its neck.
            # Images, alpha dimensions and hashes above remain mandatory.
            outline=np.empty((0,2));available=np.empty(0,bool)
        else:
            outline,_=silhouette(alpha,points,boundary_span)
            if observed:
                lower,available=lower_silhouette(alpha,points,lower_anchor-8,allow_clipped=True)
                if not availability and not available.all():raise ValueError('Neutral lower contours must be visible to establish correspondences')
            else:
                lower=lower_silhouette(alpha,points,lower_anchor-8);available=np.ones(len(lower),bool)
            available=np.r_[np.ones(len(outline)),available]
            outline=np.concatenate([outline,lower])
        availability.append(np.r_[np.ones(87),available])
        landmarks.append(points);silhouettes.append(outline);hashes.append(files)
    return poses,np.stack(landmarks),np.stack(silhouettes),hashes,lower_anchor,np.stack(availability)

def compile_head(manifest,weights_file,out,boundary_span=110,reference_exterior=False):
    if out.exists():raise FileExistsError('Choose a fresh output directory')
    if weights_file.suffix.lower()!='.json' or weights_file.resolve().suffix.lower()!='.json':
        raise ValueError('Validation weights must be fixed JSON, never a target pack')
    # Validate cheap fixed inputs before all source reads and expensive solves.
    weight_data=json.loads(weights_file.read_text())
    rows=weight_data['rows']
    bank=json.loads(manifest.read_text()); observed=bank.get('schema')=='queen.head.observed-bank.v1'
    if reference_exterior and not observed:raise ValueError('Reference exterior requires observed photographs')
    count=len(bank['nodes']) if observed else 17
    if observed:
        from observed_bank import validate_bank,weights_at,certify_simplex_fields
        _,control_poses,control_triangles=validate_bank(bank)
    if (not observed and len(rows)!=289) or not rows or len({(r['yaw'],r['pitch'])for r in rows})!=len(rows):
        raise ValueError('Need exactly 289 distinct validation control positions')
    for row in rows:
        w=np.asarray(row['weights'],float)
        if w.shape!=(count,) or not np.isfinite(w).all() or (w<0).any() or abs(w.sum()-1)>1e-10:
            raise ValueError('Invalid frozen native fan weights')
        if observed:
            expected=weights_at(control_poses,control_triangles,row['yaw'],row['pitch'])
            if not np.allclose(w,expected,atol=1e-12,rtol=0):raise ValueError('Observed validation weights differ')
        if not observed and not all(np.isfinite(v) and -20<=v<=20 and float((v+20)/2.5).is_integer()
                   for v in [row['yaw'],row['pitch']]):
            raise ValueError('Invalid fixed validation control position')
    tick=time.perf_counter();poses,lm,hair,hashes,lower_anchor,availability=input_rows(manifest,boundary_span,reference_exterior)
    targets=np.concatenate([lm,hair],1);base,tri=grid_and_triangles();li,lb=landmark_basis(targets[0])
    fixed=(base[:,0]<16)|(base[:,0]>752)|(base[:,1]<16)|(base[:,1]>=lower_anchor)
    xy=np.broadcast_to(base,(count,len(base),2)).copy();sources=[]
    for k in range(count):
        if k==0:optimizer={'termination':'neutral','seconds':0}
        else:xy[k],optimizer=fit(base,tri,fixed,li,lb,targets[k],control_weights=availability[k],landmark_limit=2.)
        err=np.linalg.norm(np.einsum('ij,ijc->ic',lb,xy[k,li])-targets[k],axis=1)
        a=signed_area2(xy[k],tri)
        upper_count=0 if reference_exterior else (29 if boundary_span==110 else (45 if boundary_span==210 else 59))
        lower_valid=availability[k,87+upper_count:].astype(bool)
        record={'pointId':k,'pose':poses[k].tolist(),'faceLandmarkP95':float(np.percentile(err[:87],95)),
                'upperHairContourP95':float(np.percentile(err[87:87+upper_count],95)) if upper_count else None,'lowerAlphaContourP95':float(np.percentile(err[87+upper_count:][lower_valid],95)) if lower_valid.any() else None,
                'lowerAlphaControlsAvailable':int(lower_valid.sum()),'clippedLowerAlphaControlsOmitted':np.flatnonzero(~lower_valid).tolist(),'minimumSourceArea':float(a.min()),
                'optimizer':optimizer}
        sources.append(record)
        if a.min()<=0 or record['faceLandmarkP95']>=2:
            raise HeadFitQualityError(f'Source {k} fails geometry/landmark gate',dict(**record,faceErrorsPx=err[:87].tolist()))
    repairs=[]
    if observed:
        # Independent positive maps can still fold when blended. Couple only
        # maps incident to a failed simplex; retain the continuous Q14 gate.
        for attempt in range(4):
            trial_fields=(np.rint((xy+.5)/SIZE*QUANTIZATION)/QUANTIZATION).astype('<f4')
            certificate=certify_simplex_fields(trial_fields,tri,control_triangles,SIZE)
            bad=[r for r in certificate if r['flips']]
            if not bad:break
            affected=sorted({i for r in bad for i in r['controlTriangle'] if i},reverse=True)
            k=affected[attempt%len(affected)]
            coherence,storage_valid=coherent_source_problem(trial_fields,tri,control_triangles,k,bad)
            print(json.dumps({'coherenceRepair':attempt+1,'pointId':k,'failedSimplexes':bad}),flush=True)
            corrected,optimizer=fit(base,tri,fixed,li,lb,targets[k],control_weights=availability[k],coherence=coherence,landmark_limit=2.,storage_validator=storage_valid)
            err=np.linalg.norm(np.einsum('ij,ijc->ic',lb,corrected[li])-targets[k],axis=1)
            area=signed_area2(corrected,tri)
            if area.min()<=0 or np.percentile(err[:87],95)>=2 or optimizer['selectedFeasibleIteration'] is None:
                raise HeadFitQualityError('Coherent source fails geometry/landmark gate',dict(pointId=k,faceLandmarkP95=float(np.percentile(err[:87],95)),minimumArea=float(area.min()),faceErrorsPx=err[:87].tolist(),optimizer=optimizer))
            xy[k]=corrected;lower_valid=availability[k,87+upper_count:].astype(bool)
            sources[k].update(faceLandmarkP95=float(np.percentile(err[:87],95)),upperHairContourP95=float(np.percentile(err[87:87+upper_count],95)) if upper_count else None,
                lowerAlphaContourP95=float(np.percentile(err[87+upper_count:][lower_valid],95)) if lower_valid.any() else None,
                minimumSourceArea=float(area.min()),optimizer=optimizer)
            repairs.append({'pointId':k,'constraints':len(coherence),'beforeCertificate':bad})
    fields=(np.rint((xy+.5)/SIZE*QUANTIZATION)/QUANTIZATION).astype('<f4')
    for k,field in enumerate(fields):
        actual=field.astype(float)*SIZE-.5
        error=np.linalg.norm(np.einsum('ij,ijc->ic',lb,actual[li])-targets[k],axis=1)
        sources[k]['q14FaceLandmarkP95']=float(np.percentile(error[:87],95))
        if sources[k]['q14FaceLandmarkP95']>=2:
            raise HeadFitQualityError('Quantized source fails landmark gate',dict(pointId=k,q14FaceLandmarkP95=sources[k]['q14FaceLandmarkP95'],faceErrorsPx=error[:87].tolist()))
    if not np.array_equal(fields[:,fixed],np.broadcast_to(fields[0,fixed],fields[:,fixed].shape)):
        raise ValueError('Stationary field vertices changed')
    gates=[]
    for row in rows:
        w=np.asarray(row['weights'],float)
        posed=np.einsum('k,kvc->vc',w.astype(np.float32),fields).astype(float)*SIZE-.5
        a=signed_area2(posed,tri)
        gate={'yaw':row['yaw'],'pitch':row['pitch'],'minimumArea':float(a.min()),'flips':int((a<=0).sum())}
        gates.append(gate)
    continuous=certify_simplex_fields(fields,tri,control_triangles,SIZE) if observed else None
    if any(r['flips']for r in gates) or (continuous and any(r['flips'] for r in continuous)):
        out.mkdir(parents=True)
        fields.tofile(out/'failed-node-fields.bin')
        write_json(out/'failed-gates.json',dict(status='failed',sources=sources,gates=gates,nodeFieldsSha256=sha(out/'failed-node-fields.bin'),diagnosticOnly=True))
        raise ValueError('Quantized intermediate geometry has folds')
    out.mkdir(parents=True)
    fields.tofile(out/'node-fields.bin')
    for name,data in [('source-positions',xy),('pose-ids',np.arange(count)),('poses',poses),('neutral-xy',base),
                      ('triangles',tri),('landmark-indices',li),('landmark-barycentrics',lb)]:
        np.save(out/(name+'.npy'),data,allow_pickle=False)
    receipt={'representation':'observed-simplex nodal2D head' if observed else 'native-fan nodal2D head','parameters':PARAMS,'boundaryAngularSpanDegrees':boundary_span,'alphaContourControls':0 if reference_exterior else (45 if boundary_span==110 else (61 if boundary_span==210 else 75)),
             'exteriorPolicy':'reference-v1' if reference_exterior else 'native-alpha-v1','alphaContourWeight':0. if reference_exterior else .3,'lowerAlphaControls':0 if reference_exterior else 16,'lowerAlphaLevels':0 if reference_exterior else 8,'lowerAlphaEndY':None if reference_exterior else lower_anchor-8,'lowerFixedY':lower_anchor,'lowerAnchorPolicy':'max(680, ceil(max observed jawY +24)); reject jawY+24>size-16','lowerAlphaStartAfterObservedChinPx':None if reference_exterior else 4,'sourceHashes':hashes,'sourceFile':str(manifest),'sourceSha256':sha(manifest),
             'scriptSha256':sha(__file__),'nativeWeightSha256':sha(weights_file),'sources':sources,'gates':gates,
             'postQuantizationGeometryValid':True,'q14MaxErrorPx':float(np.abs(fields.astype(float)*SIZE-.5-xy).max()),
             'seconds':time.perf_counter()-tick,
             'nodeFieldsSha256':sha(out/'node-fields.bin'),'continuousSimplexCertificate':continuous,'coherenceRepairs':repairs,'clippedContourPolicy':'omit unobserved source edge; never constrain it as an anatomical boundary','imagePixelsModified':False,
             'targetPackUsed':False,'visualAccepted':False,'expressionsCovered':False}
    write_json(out/'receipt.json',receipt)
    print(json.dumps({k:receipt[k]for k in ['representation','postQuantizationGeometryValid','seconds']}))

if __name__=='__main__':
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--observations',type=Path,required=True)
    ap.add_argument('--validation-weights',type=Path,required=True);ap.add_argument('--output',type=Path,required=True)
    ap.add_argument('--boundary-span',type=int,choices=[110,210,270],default=110)
    ap.add_argument('--reference-exterior',action='store_true')
    a=ap.parse_args();fresh=not a.output.exists()
    try:compile_head(a.observations,a.validation_weights,a.output,a.boundary_span,a.reference_exterior)
    except Exception as error:
        if fresh:
            a.output.mkdir(parents=True,exist_ok=True)
            write_json(a.output/'receipt.json',dict(status='failed',error=str(error),
                       quality=getattr(error,'quality',None),visualAccepted=False,expressionsCovered=False,targetPackUsed=False))
        raise
