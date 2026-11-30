"""Remove only facial-profile slopes that invert an observed native ear slope.

The inward photographed boundary is a 2-D material constraint, not a measured
3-D attachment. The unconstrained residual requires a projected-area fit, followed by actual
compiled-surface checks before it can enter the existing depth profile.
"""
import cv2
import numpy as np
from scipy.ndimage import label, distance_transform_edt
from scipy.spatial import cKDTree
from ear_constraints import LIMITS, resource_need

EAR_LABELS = (7, 8)  # CelebAMask-HQ left-ear and right-ear semantic classes.

def derive_ear_relief(reference, indices, landmarks, profile, gain, labels, alpha, basis):
    resource_need(np.size(reference)<=2*LIMITS['maxVertices'] and np.size(indices)<=3*LIMITS['maxTriangles'], 'mesh exceeds preparation budget')
    resource_need(max(labels.shape)<=LIMITS['maxImageSide'], 'semantic image exceeds dimensions budget')
    ref=np.asarray(reference,dtype=np.float64).reshape(-1,2)
    tri=np.asarray(indices,dtype=np.int64).reshape(-1,3)
    lm=np.asarray(landmarks,dtype=np.float64)
    profile=np.asarray(profile,dtype=np.float64)
    if labels.ndim!=2 or alpha.shape!=labels.shape or profile.shape!=(len(ref),):
        raise ValueError('Ear preparation input dimensions')
    if not all(np.isfinite(x).all() for x in (ref,lm,profile)) or not np.isfinite(gain) or gain<=0:
        raise ValueError('Ear preparation requires finite geometry and positive gain')
    if len(lm)<478 or len(tri)==0 or tri.min()<0 or tri.max()>=len(ref):
        raise ValueError('Ear preparation requires anatomical landmarks and mesh')
    if labels.dtype.kind not in 'ui' or alpha.dtype.kind not in 'uif' or not np.isfinite(alpha).all() or np.any(alpha<0) or np.any(alpha>255):raise ValueError('Invalid semantic labels or alpha')
    h,w=labels.shape; scale=np.array([w,h]); xy=ref*scale; face_x=(lm[468,0]+lm[473,0])*w/2
    p=profile*w*gain
    native=np.asarray(basis,dtype=np.float64).reshape(-1,3)[:,2]*w*gain
    if native.shape!=(len(ref),) or not np.isfinite(native).all():raise ValueError("Invalid native depth basis")

    fixed=np.zeros(len(ref),bool); fixed[np.unique(cKDTree(xy).query(lm[:468,:2]*scale)[1])]=True
    fixed[np.unique(tri[np.any(fixed[tri],axis=1)])]=True
    T=xy[tri]; origin=T[:,0]; v=T[:,1]-origin; z=T[:,2]-origin
    det=v[:,0]*z[:,1]-v[:,1]*z[:,0]
    if np.any(det<=0):raise ValueError('Reference triangles must have positive finite area')
    def sample(point,field=p):
        q=np.asarray(point)-origin;b=(q[:,0]*z[:,1]-q[:,1]*z[:,0])/det;c=(v[:,0]*q[:,1]-v[:,1]*q[:,0])/det;a=1-b-c
        i=int(np.argmax(np.minimum(np.minimum(a,b),c)))
        if min(a[i],b[i],c[i]) < -1e-4:raise ValueError('Photographic ear boundary outside reference mesh')
        return np.array([a[i],b[i],c[i]])@field[tri[i]]
    mx=np.float32(xy[:,0,None]-.5);my=np.float32(xy[:,1,None]-.5)
    result=np.zeros(len(ref)); diagnostics=[]
    for semantic in EAR_LABELS:
        mask=(labels==semantic)&(alpha>=128)
        cc,count=label(mask,np.ones((3,3)))
        diag={'label':semantic,'pixels':int(mask.sum()),'components':int(count)};diagnostics.append(diag)
        if count==0:diag['status']='absent';continue
        if count!=1:diag['status']='ambiguous-components';continue
        ys,xs=np.where(mask)
        if xs.min()==0 or ys.min()==0 or xs.max()==w-1 or ys.max()==h-1:
            diag['status']='clipped-observation';continue
        if xs.min()<=face_x<=xs.max():diag['status']='ambiguous-side';continue
        side=1 if xs.min()>face_x else -1
        rows=np.where(mask.any(1))[0]
        inner=np.array([(np.where(mask[y])[0].min() if side==1 else np.where(mask[y])[0].max())+.5 for y in rows])
        centres=T.mean(1); picked=mask[np.clip(centres[:,1].astype(int),0,h-1),np.clip(centres[:,0].astype(int),0,w-1)]
        if not picked.any():diag['status']='insufficient-mesh-support';continue
        mesh_span=float(np.median(np.linalg.norm(T[picked]-np.roll(T[picked],1,axis=1),axis=2)))
        distance=distance_transform_edt(~mask)
        d=cv2.remap(distance.astype(np.float32),mx,my,cv2.INTER_LINEAR).ravel()
        t=np.clip(d/mesh_span,0,1);weights=1-t*t*(3-2*t);weights[fixed]=0
        # Query the continuous vertex rather than its containing pixel. EDT
        # tie-breaking on raster indices is not mirror symmetric. Average
        # equidistant pixel centres so left/right semantic labels agree.
        pixels=np.column_stack([xs+.5,ys+.5]);dist,ids=cKDTree(pixels).query(xy,k=min(4,len(pixels)))
        if dist.ndim==1:dist=dist[:,None];ids=ids[:,None]
        ties=np.isclose(dist,dist[:,[0]],atol=1e-10,rtol=0)
        nearest_points=(pixels[ids]*ties[:,:,None]).sum(1)/ties.sum(1)[:,None]
        on=cv2.remap(mask.astype(np.uint8),mx,my,cv2.INTER_NEAREST).ravel()>0
        query=np.where(on[:,None],xy,nearest_points)
        proposal=np.zeros(len(ref))
        for i in np.flatnonzero(weights):
            q=query[i]; edge=[np.interp(q[1],rows+.5,inner),q[1]]
            profile_drop=sample(edge)-sample(q)
            native_rise=sample(q,native)-sample(edge,native)
            active=native_rise>0 and profile_drop>native_rise
            proposal[i]=max(0,profile_drop)*weights[i] if active else 0
        if np.any((proposal>0)&(result>0)):
            raise ValueError('Ear component collars overlap; no unique anatomical binding')
        result+=proposal
        diag.update(status='measured',imageSide=side,meshCollarPx=mesh_span,seedVertices=np.flatnonzero(proposal).tolist(),changedVertices=int(np.count_nonzero(proposal)),maximumDeltaPx=float(proposal.max()))
    return result, fixed, {'boundaryIsMeasured3DRoot':False,'constrained':False,'ears':diagnostics,'fixedVertices':int(fixed.sum()),'maximumDeltaPx':float(result.max()),'changedVertices':int(np.count_nonzero(result))}

if __name__ == '__main__':
    import argparse, json
    from pathlib import Path
    from PIL import Image
    from ear_constraints import constrain, continuous_proposal
    parser=argparse.ArgumentParser()
    parser.add_argument('--input',type=Path,required=True)
    parser.add_argument('--output',type=Path,required=True)
    parser.add_argument('--constrain',action='store_true')
    args=parser.parse_args()
    resource_need(args.input.stat().st_size<=(LIMITS['maxRequestBytes'] if args.constrain else LIMITS['maxInputBytes']), 'input JSON exceeds byte budget')
    data=json.loads(args.input.read_text())
    if args.constrain:
        delta,audit=constrain(data['proposal'],data['constraints'])
        result={'schema':'queen.ear-relief-constrained.v1','deltaDepthPx':delta.tolist(),'audit':audit}
    else:
        with Image.open(data['labels']) as labels, Image.open(data['photo']) as photo:
            resource_need(max(*labels.size,*photo.size)<=LIMITS['maxImageSide'], 'photograph or labels exceed dimensions budget')
            delta,fixed,audit=derive_ear_relief(data['reference'],data['indices'],data['landmarks'],data['profile'],data['gain'],np.array(labels),np.array(photo.convert('RGBA'))[:,:,3],data['basis'])
            result=continuous_proposal(data['reference'],data['indices'],delta,fixed,audit,list(labels.size))
    payload=json.dumps(result,allow_nan=False,separators=(',',':'))+'\n'
    resource_need(len(payload.encode('utf8'))<=(LIMITS['maxResultBytes'] if args.constrain else LIMITS['maxProposalBytes']), 'output JSON exceeds byte budget')
    args.output.write_text(payload)
