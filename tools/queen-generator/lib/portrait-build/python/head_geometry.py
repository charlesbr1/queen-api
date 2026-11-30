"""Certified anatomical mesh and shared head relief from native observations."""
import numpy as np
import cv2
from scipy.spatial import Delaunay, cKDTree
from scipy.interpolate import LinearNDInterpolator
from observed_bank import certify_simplex_fields


def certified_target_adjustment(m, g, delta):
    """Bound a fitted correction without invalidating the native motion mesh.

    Certify Float32 fields over each complete control simplex, rather than
    checking a handful of rendered poses. A valid correction keeps gain one.
    """
    base = np.array(g['target'], np.float32).reshape(len(m['nodes']), -1, 2)
    delta = np.asarray(delta, float)
    if delta.shape != base.shape or not np.isfinite(delta).all() or np.any(delta[0]):
        raise ValueError('Invalid neutral-preserving target correction')
    triangles = np.array(g['indices']).reshape(-1, 3)
    cells = np.array(m['controlTriangles'])

    def check(gain):
        candidate = (base + gain * delta).astype(np.float32)
        if candidate.min() < 0 or candidate.max() > 1:
            return candidate, -float('inf')
        reports = certify_simplex_fields(candidate, triangles, cells, 768)
        return candidate, min(r['minimumArea'] for r in reports)

    _, baseline = check(0)
    if baseline <= .01:
        raise ValueError('Uncertified native motion support')
    candidate, requested = check(1)
    margin = min(.02, (baseline + .01) / 2)
    if requested > margin:
        return 1., candidate, dict(gain=1.,requestedMinimumArea=requested,minimumArea=requested)
    low, high = 0., 1.
    for _ in range(28):
        middle = (low + high) / 2
        _, minimum = check(middle)
        if minimum > margin:
            low = middle
        else:
            high = middle
    candidate, minimum = check(low)
    if minimum <= .01:
        raise ValueError('Target correction could not be certified')
    return low, candidate, dict(gain=low,requestedMinimumArea=requested if np.isfinite(requested) else None,minimumArea=minimum)


def oral_bounds(landmarks):
    iod = np.linalg.norm(landmarks[468, :2] - landmarks[473, :2])
    return (np.array([min(landmarks[61, 0], landmarks[291, 0]) - .28*iod,
                      landmarks[2, 1] - .22*iod]),
            np.array([max(landmarks[61, 0], landmarks[291, 0]) + .28*iod,
                      landmarks[17, 1] + .34*iod]))


def remesh(m, g):
    minimum_area = .01
    original=np.array(g['reference']).reshape(-1,2);old_source=np.array(g['source']).reshape(5,-1,2);old_target=np.array(g['target']).reshape(5,-1,2);old_tri=np.array(g['indices']).reshape(-1,3)
    lm=np.array(m['motionRig']['landmarks']);cells=np.array(m['controlTriangles'])
    # Remove almost coincident intersection sites, then restore omitted anatomical
    # supports. A minimum separation avoids unobservable subpixel slivers.
    keep=[]
    for i,q in enumerate(original):
     if not keep or np.linalg.norm(original[keep]-q,axis=1).min()*768>.8:keep.append(i)
    reference=original[keep].tolist();inserted=[]
    for id,q in enumerate(lm[:468,:2]):
     if np.linalg.norm(np.array(reference)-q,axis=1).min()*768>=4:
      reference.append(q.tolist());inserted.append(id)
    reference=np.array(reference)
    points=original[old_tri];a=points[:,0];b=points[:,1]-a;c=points[:,2]-a;det=b[:,0]*c[:,1]-b[:,1]*c[:,0];tree=cKDTree(original)
    def fields(ref):
     source=[];target=[]
     for q in ref:
      distance,index=tree.query(q)
      if distance<1e-9:source.append(old_source[:,index]);target.append(old_target[:,index]);continue
      d=q-a;v=(d[:,0]*c[:,1]-d[:,1]*c[:,0])/det;w=(b[:,0]*d[:,1]-b[:,1]*d[:,0])/det;t=np.argmax(np.minimum(np.minimum(v,w),1-v-w));weights=np.array([1-v[t]-w[t],v[t],w[t]])
      source.append(np.einsum('i,kij->kj',weights,old_source[:,old_tri[t]]));target.append(np.einsum('i,kij->kj',weights,old_target[:,old_tri[t]]))
     s=np.array(source).transpose(1,0,2);t=np.array(target).transpose(1,0,2);s[0]=t[0]=ref
     return s,t
    removed=[]
    # First establish the motion support against the pitch observations. Then
    # restore all registered photo views and retain the complete old certificate.
    for phase in ['motion-and-pitch','all-photo-views']:
     source,target=fields(reference)
     for iteration in range(80):
      tri=Delaunay(reference).simplices;checked=source.copy()
      if phase=='motion-and-pitch':checked[1]=checked[3]=reference
      reports=[r for f in [checked,target]for r in certify_simplex_fields(f.astype(np.float32),tri,cells,768,minimum_area=minimum_area)]
      bad=[w['geometryTriangle']for r in reports for w in r['failedWitnesses']]
      if not bad:break
      vertices,counts=np.unique(tri[bad],return_counts=True);chosen=int(vertices[np.argmax(counts)])
      removed.append(dict(phase=phase,point=reference[chosen].tolist()))
      reference=np.delete(reference,chosen,axis=0);source=np.delete(source,chosen,axis=1);target=np.delete(target,chosen,axis=1)
     else:raise ValueError('Motion support did not converge')
    if not all(np.isfinite(r['minimumArea']) and r['minimumArea'] > minimum_area for r in reports):
        raise ValueError('Motion support remains below the required area margin')
    geometry=dict(reference=reference.ravel().tolist(),source=source.ravel().tolist(),target=target.ravel().tolist(),indices=tri.ravel().tolist())
    return geometry,dict(insertedLandmarks=inserted,removed=removed,certificates=reports)

def fit_depth(m, g, observations, protect_oral=False, protect_eyes=False, regularize_relief=True):
    ref=np.array(g['reference']).reshape(-1,2);target=np.array(g['target']).reshape(5,-1,2);lm=np.array(m['motionRig']['landmarks']);p=lm[:468,:2]
    rows=[]
    for yaw,pitch in m['calibration']['nativeRelativeYawPitch']:
     a,b=np.deg2rad([-yaw,pitch]);rows.extend([[np.cos(a)-1,0,np.sin(a)],[np.sin(b)*np.sin(a),np.cos(b)-1,-np.sin(b)*np.cos(a)]])
    basis=np.linalg.lstsq(rows,(target-ref).transpose(0,2,1).reshape(10,-1),rcond=None)[0].T
    z=basis[:,2].copy()
    for i,v in m['motionRig']['surfaceDepth']['entries']:z[i]+=v
    z*=m['motionRig']['surfaceDepth']['gain'];xyz=basis.copy();xyz[:,2]=z
    face=LinearNDInterpolator(ref,xyz)(p);obs=observations
    def align(a,b,w):
     w=w/w.sum();ma=(a*w[:,None]).sum(0);mb=(b*w[:,None]).sum(0);aa=a-ma;bb=b-mb
     u,_,vt=np.linalg.svd((aa*w[:,None]).T@bb);rot=u@vt
     scale=np.sum((aa@rot)*bb*w[:,None])/np.sum(aa*aa*w[:,None])
     return scale,rot,mb-ma@rot*scale
    coeff=[];res=[];records=[];confidence=[]
    for k in[1,3]:
     A=np.array(rows[2*k:2*k+2]);pred=p+face@A.T
     native=np.array(next(v['landmarks']for v in obs['rows']if v['id']==f'native-{k}'))[:468,:2]
     visible=np.ones(468);far_sign=-1 if k==1 else 1
     visible[np.logical_and(far_sign*(p[:,0]-lm[1,0])>.115,p[:,1]<.70)]=0
     w=visible.copy();w[p[:,1]>.66]*=.6
     # Align camera crop/roll only. Similarity cannot force a facial warp.
     for _ in range(4):
      s,r,t=align(native,pred,w);aligned=native*s@r+t;error=np.linalg.norm(aligned-pred,axis=1);w=visible*np.minimum(1,.012/(error+1e-8))
     residual=aligned-pred
     coeff.append(A);res.append(residual);confidence.append(w)
     records.append({'index':k,'scale':float(s),'medianResidualPx':float(np.median(error)*768),'noseResidualPx':(residual[1]*768).tolist(),'cheekResidualPx':(residual[[234,454]]*768).tolist()})
    coeff=np.array(coeff).reshape(4,3);res=np.array(res).transpose(0,2,1).reshape(4,468)
    # Delta x is poorly constrained by only two observations. Keep x/y fixed;
    # solve depth only; keep the measured pivot and global gain fixed.
    c=coeff[:,2];weight=np.repeat(np.array(confidence),2,axis=0)
    delta=(weight*c[:,None]*res).sum(0)/(.045+(weight*c[:,None]**2).sum(0))
    delta=np.clip(delta,-.065,.065)
    # Extend only a short distance outside the face to keep hair contact continuous.
    field=LinearNDInterpolator(p,delta)(ref);inside=np.isfinite(field);dist,near=cKDTree(p).query(ref);field=np.where(inside,field,delta[near]*np.exp(-(dist/.035)**2))
    yy,xx=np.mgrid[:768,:768].astype(float);raster=LinearNDInterpolator(ref,field)(xx/768,yy/768);raster=np.nan_to_num(raster).astype(np.float32)
    raster=cv2.GaussianBlur(raster,(0,0),8);field=cv2.remap(raster,(ref[:,0]*768).astype(np.float32)[:,None],(ref[:,1]*768).astype(np.float32)[:,None],cv2.INTER_LINEAR).ravel()
    # Feather the jaw/neck junction, which already has a reviewed speech rig.
    def smooth(a,b,x):
     t=np.clip((x-a)/(b-a),0,1);return t*t*(3-2*t)
    # Refit oral support together with the surrounding face.
    field*=1-smooth(.79,.89,ref[:,1]);field[(ref.min(1)<.03)|(ref.max(1)>.97)]=0
    # The angular photographs alone exaggerate lateral relief at the silhouette.
    # Keep the midline/nose and neutral XY fixed, and regularize depth away from
    # that midline. This is a bounded perceptual correction, not a new 3D measurement.
    if protect_oral:
        lo, hi = oral_bounds(lm)
        outside=np.maximum(np.maximum(lo-ref,ref-hi),0)
        iod=np.linalg.norm(lm[468,:2]-lm[473,:2])
        field*=smooth(0,.16*iod,np.linalg.norm(outside,axis=1))
    current=z+field
    mid_ids=[10,168,6,4,1,2,164,0,13,17,18,200,199,175,152]
    mid_ids=sorted(mid_ids,key=lambda i:p[i,1]);ys=p[mid_ids,1];xs=p[mid_ids,0]
    centre=np.column_stack([np.interp(ref[:,1],ys,xs),np.clip(ref[:,1],ys[0],ys[-1])])
    centreZ=LinearNDInterpolator(ref,current)(centre)
    mask=np.zeros((768,768),np.uint8);hull=cv2.convexHull(np.round(p*768).astype(np.int32));cv2.fillConvexPoly(mask,hull,255)
    mask=cv2.dilate(mask,cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(41,41)));mask=cv2.GaussianBlur(mask.astype(np.float32)/255,(0,0),12)
    support=cv2.remap(mask,(ref[:,0]*768).astype(np.float32)[:,None],(ref[:,1]*768).astype(np.float32)[:,None],cv2.INTER_LINEAR).ravel()
    support*=smooth(.27,.32,ref[:,1])*(1-smooth(.80,.88,ref[:,1]))
    reliefCorrection=np.clip(.22*(centreZ-current),-.065,.065)*support
    if regularize_relief:field+=np.nan_to_num(reliefCorrection)
    if protect_eyes:
        for i in [468,473]:field*=smooth(1,1.6,np.linalg.norm((ref-lm[i,:2])/[.09,.065],axis=1))
    field[(ref.min(1)<.03)|(ref.max(1)>.97)]=0
    profile=dict(m['motionRig']['surfaceDepth']);offset=np.zeros(len(ref))
    for i,v in profile['entries']:offset[i]=v
    offset+=field/profile['gain'];profile['entries']=[[i,float(d)]for i,d in enumerate(offset)if abs(d)>.000002]
    return profile, field, records

def reference_depth(m, g, gain, evidence_sha):
    ref=np.array(g['reference']).reshape(-1,2);target=np.array(g['target']).reshape(5,-1,2);lm=np.array(m['motionRig']['landmarks'])
    rows=[]
    for yaw,pitch in m['calibration']['nativeRelativeYawPitch']:
     a,b=np.deg2rad([-yaw,pitch]);rows.extend([[np.cos(a)-1,0,np.sin(a)],[np.sin(b)*np.sin(a),np.cos(b)-1,-np.sin(b)*np.cos(a)]])
    basis=np.linalg.lstsq(rows,(target-ref).transpose(0,2,1).reshape(10,-1),rcond=None)[0].T
    points=lm[:468,:2];face=Delaunay(points);cell=face.find_simplex(ref);inside=cell>=0;dist,near=cKDTree(points).query(ref)
    z=lm[near,2].copy();trans=face.transform[cell[inside]];q=np.einsum('ijk,ik->ij',trans[:,:2],ref[inside]-trans[:,2]);weights=np.c_[q,1-q.sum(axis=1)]
    z[inside]=np.einsum('ij,ij->i',lm[face.simplices[cell[inside]],2],weights)
    pivot=lm[[234,454]].mean(0);iod=np.linalg.norm(lm[468,:2]-lm[473,:2]);t=np.clip(dist/(iod*.5),0,1)
    influence=np.where(inside,1,1-t*t*(3-2*t));delta=(z-pivot[2]-basis[:,2])*influence
    yy,xx=np.mgrid[0:768,0:768];raster=np.nan_to_num(LinearNDInterpolator(ref,delta)(xx/767,yy/767)).astype(np.float32)
    sigma=18
    values=cv2.remap(cv2.GaussianBlur(raster,(0,0),sigma),((ref[:,0]*767).astype(np.float32))[:,None],((ref[:,1]*767).astype(np.float32))[:,None],cv2.INTER_LINEAR).ravel()
    return dict(kind='shared-reference-depth-v1',entries=[[i,round(float(v),7)] for i,v in enumerate(values) if abs(v)>.000002],gain=gain,evidenceSha256=evidence_sha)

def fit_observed_depth(m, g, measure, profile):
    lm=np.array(m['motionRig']['landmarks'])[:468]
    observations={r['id']:np.array(r['landmarks'])[:468,:2]for r in measure['rows']if r['id'].startswith('native')}
    # Exclude silhouette labels: in an oblique generated image they need not label
    # the same physical surface point. Mouth interior also varies with expression.
    oval=[10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109]
    valid=np.ones(468);valid[oval]=0
    valid[(lm[:,1]>.65)&(abs(lm[:,0]-.49)<.09)]=.3
    xy=lm[:,:2]-.5;z=lm[:,2].copy();prior=z.copy();views=[]
    for k in [1,3]:
     a,b=np.deg2rad([-m['calibration']['nativeRelativeYawPitch'][k][0],m['calibration']['nativeRelativeYawPitch'][k][1]])
     base=np.c_[np.cos(a)*xy[:,0],np.sin(b)*np.sin(a)*xy[:,0]+np.cos(b)*xy[:,1]]
     coeff=np.array([np.sin(a),-np.sin(b)*np.cos(a)])
     views.append({'index':k,'base':base,'coeff':coeff,'observed':observations[f'native-{k}']})
    def align(a,b,w):
     w=w/w.sum();ma=(a*w[:,None]).sum(0);mb=(b*w[:,None]).sum(0);aa=a-ma;bb=b-mb
     u,_,vt=np.linalg.svd((aa*w[:,None]).T@bb);rot=u@vt
     scale=np.sum((aa@rot)*bb*w[:,None])/np.sum(aa*aa*w[:,None])
     return scale,rot,mb-ma@rot*scale
    audit=[]
    for iteration in range(20):
     numerator=.15*prior;denom=np.full(468,.15)
     for v in views:
      predicted=v['base']+z[:,None]*v['coeff'];w=valid.copy()
      for _ in range(3):
       s,r,t=align(predicted,v['observed'],w);error=np.linalg.norm(predicted*s@r+t-v['observed'],axis=1);w=valid*np.minimum(1,.007/(error+1e-8))
      local=(v['observed']-t)@r.T/s
      numerator+=w*((local-v['base'])*v['coeff']).sum(1);denom+=w*np.dot(v['coeff'],v['coeff'])
      v['error']=error;v['weights']=w;v['scale']=float(s)
     z=np.clip(numerator/denom,prior-.06,prior+.06)
    # A shrinkage prior keeps the two generated images from dictating anatomy.
    # Do not let peripheral, potentially occluded correspondences reshape the
    # silhouette or hair attachment. Smooth support is defined in eye distances.
    iod=np.linalg.norm(np.array(m['motionRig']['landmarks'])[468,:2]-np.array(m['motionRig']['landmarks'])[473,:2])
    t=np.clip((abs(lm[:,0]-.5)/iod-.55)/.35,0,1);interior=1-t*t*(3-2*t)
    # The lower jaw already has calibrated speech attachments; generated mouth
    # shape differences must not change the chin or mandibular contour.
    t=np.clip((lm[:,1]-.70)/.08,0,1);interior*=1-t*t*(3-2*t)
    z=prior+.75*(z-prior)*interior
    ref=np.array(g['reference']).reshape(-1,2);tri=Delaunay(lm[:,:2]);cell=tri.find_simplex(ref);inside=cell>=0
    trans=tri.transform[cell[inside]];q=np.einsum('ijk,ik->ij',trans[:,:2],ref[inside]-trans[:,2]);weights=np.c_[q,1-q.sum(1)]
    change=np.zeros(len(ref));change[inside]=np.einsum('ij,ij->i',(z-prior)[tri.simplices[cell[inside]]],weights)
    # Preserve contour regularization; refine only the observed interior.
    profile=dict(profile);delta=np.zeros(len(ref))
    for i,d in profile['entries']:delta[i]=d
    delta+=change
    # Spatial support must vanish exactly at the canvas boundary.
    delta[(ref.min(1)<.025)|(ref.max(1)>.975)]=0
    profile['entries']=[[i,round(float(d),7)]for i,d in enumerate(delta)if abs(d)>.000002]
    return profile


def bounded_face_depth(m,g,field,excluded_triangles):
    """Apply the small observed nasal/cheek correction outside fixed attachments.

    Exclusions are subject-bound authoring evidence; vertex indices cannot be
    transferred to a different neutral geometry.
    """
    ref=np.array(g['reference']).reshape(-1,2);tri=np.array(g['indices']).reshape(-1,3)
    lm=np.array(m['motionRig']['landmarks'])*768;xy=ref*768
    def smooth(a,b,x):
        t=np.clip((x-a)/(b-a),0,1);return t*t*(3-2*t)
    delta=np.clip(field,-22/768,22/768)*.55
    iod=np.linalg.norm(lm[468,:2]-lm[473,:2])
    protect=xy[:,1]<lm[10,1]-.08*iod
    for i in [468,473]:protect|=np.linalg.norm((xy-lm[i,:2])/(iod*np.array([.36,.21])),axis=1)<1.15
    lo,hi=oral_bounds(lm)
    protect|=((xy>lo)&(xy<hi)).all(axis=1)
    protected=np.unique(tri[np.any(protect[tri],axis=1)])
    if excluded_triangles:
        if not all(isinstance(i,int) and 0<=i<len(tri) for i in excluded_triangles):raise ValueError('Invalid authoring triangle exclusion')
        protected=np.unique(np.r_[protected,tri[excluded_triangles].ravel()])
    delta*=smooth(0,28,cKDTree(xy[protected]).query(xy)[0]);delta[protected]=0
    profile=dict(m['motionRig']['surfaceDepth']);z=dict(profile['entries'])
    for i,v in enumerate(delta/profile['gain']):
        if v:z[i]=z.get(i,0)+float(v)
    profile['entries']=sorted(z.items())
    return profile


def certified_face_depth(m, g, field):
    """Find this mesh's exclusions rather than borrowing another face's indices.

    Protect any triangle whose depth correction introduces an orientation change
    within the supported yaw/pitch diamond. Existing base projection limitations
    are reported by the final renderer review, not hidden by this fit.
    """
    reference = np.array(g['reference']).reshape(-1, 2)
    target = np.array(g['target']).reshape(5, -1, 2)
    triangles = np.array(g['indices']).reshape(-1, 3)
    rows = []
    for yaw, pitch in m['calibration']['nativeRelativeYawPitch']:
        a, b = np.deg2rad([-yaw, pitch])
        rows.extend([[np.cos(a)-1, 0, np.sin(a)],
                     [np.sin(b)*np.sin(a), np.cos(b)-1, -np.sin(b)*np.cos(a)]])
    basis = np.linalg.lstsq(rows, (target-reference).transpose(0, 2, 1).reshape(10, -1), rcond=None)[0].T

    def depth(profile):
        values = basis[:, 2].copy()
        for index, value in profile['entries']:
            values[index] += value
        return values * profile['gain']

    def areas(z, yaw, pitch):
        a, b = np.deg2rad([-yaw, pitch])
        points = reference.copy()
        points[:, 0] += (np.cos(a)-1)*basis[:, 0] + np.sin(a)*z
        points[:, 1] += np.sin(b)*np.sin(a)*basis[:, 0] + (np.cos(b)-1)*basis[:, 1] - np.sin(b)*np.cos(a)*z
        p = points[triangles]
        u, v = p[:, 1]-p[:, 0], p[:, 2]-p[:, 0]
        return (u[:, 0]*v[:, 1]-u[:, 1]*v[:, 0])*768**2

    base = depth(m['motionRig']['surfaceDepth'])
    excluded = set()
    poses = [(y*4, p*2.25) for y in range(-4, 5) for p in range(-4, 5) if abs(y)+abs(p)<=4]
    for _ in range(12):
        profile = bounded_face_depth(m, g, field, sorted(excluded))
        candidate = depth(profile)
        bad = set()
        for yaw, pitch in poses:
            before, after = areas(base, yaw, pitch), areas(candidate, yaw, pitch)
            bad.update(np.flatnonzero((before*after <= 0) | (abs(after) < np.minimum(.01, abs(before)*.5))).tolist())
        new = bad - excluded
        if not new:
            return profile, sorted(excluded)
        excluded.update(new)
    raise ValueError('Subject face correction did not converge')


def fit_upper_head_relief(m, g, observations, photos, labels):
    """Estimate crown and forward-pitch relief in the canthal frame."""
    from appearance_materials import volume_basis

    ref = np.asarray(g['reference']).reshape(-1, 2)
    landmarks = np.asarray(m['motionRig']['landmarks'])[:, :2]
    xyz = volume_basis(m, g)
    project = LinearNDInterpolator(ref, xyz)
    canthi = [33, 133, 263, 362]
    evidence = []

    def aligned(k):
        yaw, pitch = np.deg2rad(np.asarray(m['calibration']['nativeRelativeYawPitch'][k]) * [-1, 1])
        transform = np.array([[np.cos(yaw)-1, 0, np.sin(yaw)],
                              [np.sin(pitch)*np.sin(yaw), np.cos(pitch)-1, -np.sin(pitch)*np.cos(yaw)]])
        target = landmarks + project(landmarks) @ transform.T
        source = np.asarray(observations[k]['landmarks'])[:, :2]
        a, b = source[canthi], target[canthi]
        centred_a, centred_b = a-a.mean(0), b-b.mean(0)
        u, singular, vt = np.linalg.svd(centred_a.T @ centred_b)
        rotation = u @ vt
        if np.linalg.det(rotation) <= 0:
            raise ValueError('Reflected canthal registration')
        matrix = rotation * singular.sum() / np.square(centred_a).sum()
        bias = b.mean(0) - a.mean(0) @ matrix
        return yaw, pitch, transform, target, source @ matrix + bias, np.c_[matrix.T, bias*768]

    neutral_alpha = photos[0][:, :, 3] >= 128
    relief_samples = []
    for k in (1, 3):
        yaw, pitch, transform, _, _, affine = aligned(k)
        native = cv2.warpAffine(photos[k][:, :, 3], affine, (768, 768)) >= 128
        sign = np.sign(np.sin(yaw))
        residuals = []
        for y in range(145, 466, 8):
            support = np.flatnonzero(neutral_alpha[y])
            if not len(support):
                continue
            x = support[-1 if sign > 0 else 0]
            q = np.array([x, y]) / 768
            projected = (q + project(q).reshape(3) @ transform.T) * 768
            row = int(round(projected[1]))
            if not 0 <= row < 768:
                continue
            native_support = np.flatnonzero(native[row])
            if len(native_support):
                residuals.append(float(native_support[-1 if sign > 0 else 0] - projected[0]))
        if len(residuals) < 20:
            raise ValueError('Insufficient paired outer hair measurements')
        residual = float(np.median(residuals))
        relief_samples.append(residual / np.sin(yaw))
        evidence.append(dict(view=k, samples=len(residuals), yawDegrees=float(np.rad2deg(yaw)),
                             pitchDegrees=float(np.rad2deg(pitch)), medianRearEdgeResidualPx=residual))
    # A common depth increment must be supported by both directions.
    hair_depth_px = float(np.clip(.38*min(relief_samples), 0, 64))
    def smooth(a, b, value):
        t = np.clip((value-a)/(b-a), 0, 1)
        return t*t*(3-2*t)
    def at(field):
        points = (ref*768-.5).astype(np.float32)
        return cv2.remap(field.astype(np.float32), points[:, 0, None], points[:, 1, None],
                         cv2.INTER_LINEAR).ravel()
    skin = (labels[0] > 0) & (labels[0] != 17)
    hair = labels[0] == 17
    outside_skin = cv2.distanceTransform((~skin).astype(np.uint8), cv2.DIST_L2, 5)
    outside_hair = cv2.distanceTransform((~hair).astype(np.uint8), cv2.DIST_L2, 5)
    hair_support = at(smooth(14, 112, outside_skin) * (1-smooth(24, 88, outside_hair)))
    hair_support *= smooth(.02, .065, ref.min(1)) * (1-smooth(.54, .84, ref[:, 1]))
    hair_support *= 1-smooth(.93, .99, ref.max(1))
    indices = np.asarray(g['indices']).reshape(-1, 3)
    vertex_skin = at(skin) > 0
    hair_support[np.unique(indices[np.any(vertex_skin[indices], axis=1)])] = 0

    _, pitch, transform, target, source, _ = aligned(4)
    nasal = [1, 2, 4, 5, 6, 19, 94, 168, 195, 197]
    nasal_residual = (source-target)[nasal, 1]
    face_depth = float(np.clip(np.median(nasal_residual)/transform[1, 2], 0, .036))
    nose = landmarks[4]
    iod = np.linalg.norm(landmarks[33]-landmarks[263])
    ellipse = np.linalg.norm((ref-nose)/(iod*np.array([.38, .35])), axis=1)
    facial_field = face_depth * (1-smooth(.25, 1, ellipse))
    profile, excluded = certified_face_depth(m, g, facial_field)
    entries = dict(profile['entries'])
    original_entries = np.zeros(len(ref))
    for i, z in entries.items():
        original_entries[i] = z
    active = np.flatnonzero(hair_support)
    moved_triangles = indices[np.any(hair_support[indices] > 0, axis=1)]
    base_z = xyz[:, 2].copy()
    old_entries = np.zeros(len(ref))
    for i, z in m['motionRig']['surfaceDepth']['entries']:
        old_entries[i] = z
    base_z += (original_entries-old_entries) * profile['gain']
    def projected_area_and_gradient(angles, z):
        yaw, pitch = np.deg2rad(angles)
        velocity = np.array([np.sin(yaw), -np.sin(pitch)*np.cos(yaw)])
        points = ref + np.c_[(np.cos(yaw)-1)*xyz[:, 0],
                            np.sin(pitch)*np.sin(yaw)*xyz[:, 0] + (np.cos(pitch)-1)*xyz[:, 1]] + z[:, None]*velocity
        a, b, c = points[moved_triangles].transpose(1, 0, 2)
        u, v = b-a, c-a
        cross_b = velocity[0]*v[:, 1]-velocity[1]*v[:, 0]
        cross_c = u[:, 0]*velocity[1]-u[:, 1]*velocity[0]
        gradient = np.c_[-cross_b-cross_c, cross_b, cross_c]
        return (u[:, 0]*v[:, 1]-u[:, 1]*v[:, 0])*768**2, gradient*768**2
    poses = [(y, p) for y in np.linspace(-16, 16, 9) for p in np.linspace(-9, 9, 9)]
    before, gradient = (np.stack(values) for values in zip(*(projected_area_and_gradient(p, base_z) for p in poses)))
    orientation = np.sign(projected_area_and_gradient((0, 0), base_z)[0])
    before *= orientation
    gradient *= orientation[:, None]
    proposed = np.minimum(hair_support*hair_depth_px/768, np.maximum(0, (.35-original_entries)*profile['gain']))
    # Area varies linearly with the vertex depth at a fixed rotation. Solve
    # only the local constraints that could be violated by the measured field.
    # Tiny and already-folded baseline triangles do not provide a stable
    # relative area. Limit their absolute departure in square pixels.
    minimum = np.where(np.min(before, axis=0) > 1, before*.20, np.minimum(before, 0)-1)
    possible = before+np.minimum(0, gradient*proposed[moved_triangles]).sum(axis=2) < minimum
    pose_indices, triangle_indices = np.nonzero(possible)
    constraint_vertices = moved_triangles[triangle_indices]
    coefficients = gradient[possible]
    coefficients *= proposed[constraint_vertices] > 0
    norm2 = np.square(coefficients).sum(axis=1)
    margin = before[possible]-minimum[possible]
    depth = proposed.copy()
    for _ in range(180):
        error = -margin-np.sum(coefficients*depth[constraint_vertices], axis=1)
        failing = error > .015
        if not np.any(failing):
            break
        vertices = constraint_vertices[failing].ravel()
        moves = (coefficients[failing]*(error[failing]/norm2[failing])[:, None]).ravel()
        adjustments = np.bincount(vertices, moves, minlength=len(ref))
        counts = np.bincount(vertices, (moves != 0).astype(float), minlength=len(ref))
        depth = np.clip(depth+1.4*adjustments/np.maximum(1, counts), 0, proposed)
    # Bound any residual projection error after the local relaxation.
    area_change = np.sum(coefficients*depth[constraint_vertices], axis=1)
    failing = margin+area_change < 0
    scale = float(min(1, np.min(margin[failing]/(-area_change[failing]), initial=1)))
    depth *= scale
    for i in active:
        entries[int(i)] = float(original_entries[i]+depth[i]/profile['gain'])
    profile['entries'] = sorted(entries.items())
    return profile, dict(kind='observed-upper-head-relief-v1', views=evidence, hairDepthPx=float(np.max(depth)*768),
                         medianActiveHairDepthPx=float(np.median(depth[active])*768) if len(active) else 0,
                         proposedHairDepthPx=hair_depth_px, hairAreaScale=scale, checkedHairAreaPoses=len(poses),
                         localHairAreaConstraints=len(margin),
                         chinDownDegrees=float(np.rad2deg(pitch)), nasalResidualPx=(nasal_residual*768).tolist(),
                         requestedNasalDepthPx=face_depth*768, faceExcludedTriangles=excluded,
                         neutralCoordinatesChanged=False, imagesChanged=False)
