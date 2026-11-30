"""Bounded observation-relative head controls, independent of nominal angles."""
import numpy as np

def validate_bank(data):
    if data.get('schema')!='queen.head.observed-bank.v1' or data.get('controlUnits')!='observation-relative' or data.get('targetPackUsed') is not False:
        raise ValueError('Explicit observation-relative source-only bank required')
    rows=data['nodes']; count=len(rows)
    if not 3<=count<=32 or [r['pointId'] for r in rows]!=list(range(count)) or any(r['textureId']!=i for i,r in enumerate(rows)):
        raise ValueError('Ordered unique observed node/texture IDs required')
    poses=np.array([[r['yaw'],r['pitch']]for r in rows],float)
    if not np.isfinite(poses).all() or (abs(poses)>1).any() or len(set(map(tuple,poses)))!=count or tuple(poses[0])!=(0,0):
        raise ValueError('Finite distinct normalized controls with neutral first required')
    tris=np.asarray(data['controlTopology'])
    if tris.shape!=(count-1,3) or not np.issubdtype(tris.dtype,np.integer):
        raise ValueError('A closed radial observation fan is required')
    outer=[]
    for i,t in enumerate(tris):
        if list(t)!=[0,i+1,(i+1)%(count-1)+1]:raise ValueError('Noncanonical observed fan')
        a,b=poses[t[1:]]
        if np.linalg.det(np.stack([a,b]))<=1e-6:raise ValueError('Inverted or degenerate control fan')
        outer.append(a)
    for i,a in enumerate(outer):
        b=outer[(i+1)%len(outer)];c=outer[(i+2)%len(outer)]
        if np.linalg.det(np.stack([b-a,c-b]))<=1e-6:raise ValueError('Strictly convex control hull required')
    return rows,poses,tris

def weights_at(poses,tris,x,y):
    for tri in tris:
        uv=np.linalg.solve(poses[tri[1:]].T,np.array([x,y]))
        w=np.array([1-uv.sum(),*uv])
        if w.min()>=-1e-10:
            w=np.maximum(w,0);w/=w.sum();out=np.zeros(len(poses));out[tri]=w;return out
    raise ValueError('Control outside observed hull')

def certify_simplex_fields(fields,triangles,control_triangles,size,minimum_area=0.):
    """Exact quadratic determinant extrema on every closed weight simplex.

    Tests corners, stationary points on edges and stationary point inside.
    The caller supplies already quantized fields (Q14 or Float32).
    Failed witnesses include determinants <= minimum_area; flips count only
    nonpositive determinants. This is an exact-real-arithmetic
    geometry certificate evaluated in float64, not a shader rounding proof.
    """
    if not np.isfinite(minimum_area) or minimum_area < 0:
        raise ValueError('Minimum certified area must be finite and nonnegative')
    xy=fields.astype(float)*size-.5;reports=[]
    for ids in control_triangles:
        p=xy[ids][:,triangles];u=p[:,:,1]-p[:,:,0];v=p[:,:,2]-p[:,:,0]
        def det(a,b):return a[...,0]*b[...,1]-a[...,1]*b[...,0]
        q=np.empty((len(triangles),3,3))
        for i in range(3):
            for j in range(3):q[:,i,j]=.5*(det(u[i],v[j])+det(u[j],v[i]))
        diagonal=np.diagonal(q,axis1=1,axis2=2)
        minimum=diagonal.min(axis=1);witness=np.eye(3)[diagonal.argmin(axis=1)]
        for i,j in [(0,1),(1,2),(2,0)]:
            a=q[:,i,i]+q[:,j,j]-2*q[:,i,j];b=2*(q[:,i,j]-q[:,i,i]);t=np.divide(-b,2*a,out=np.zeros_like(a),where=abs(a)>1e-12)
            use=(a>0)&(t>0)&(t<1);value=q[:,i,i]+b*t+a*t*t
            improved=use&(value<minimum);candidate=np.zeros_like(witness);candidate[:,i]=1-t;candidate[:,j]=t
            witness=np.where(improved[:,None],candidate,witness)
            minimum=np.where(improved,value,minimum)
        a=q[:,1,1]+q[:,0,0]-2*q[:,0,1];c=q[:,2,2]+q[:,0,0]-2*q[:,0,2]
        b=q[:,1,2]+q[:,0,0]-q[:,0,1]-q[:,0,2]
        d=q[:,0,1]-q[:,0,0];e=q[:,0,2]-q[:,0,0];den=a*c-b*b
        s=np.divide(b*e-c*d,den,out=np.zeros_like(den),where=abs(den)>1e-12)
        t=np.divide(b*d-a*e,den,out=np.zeros_like(den),where=abs(den)>1e-12)
        use=(a>0)&(den>1e-12)&(s>0)&(t>0)&(s+t<1)
        value=q[:,0,0]+2*d*s+2*e*t+a*s*s+2*b*s*t+c*t*t
        improved=use&(value<minimum);witness=np.where(improved[:,None],np.stack([1-s-t,s,t],1),witness)
        minimum=np.where(improved,value,minimum);worst=int(minimum.argmin())
        reports.append({'controlTriangle':ids.tolist(),'triangleDomains':len(triangles),'minimumArea':float(minimum[worst]),'flips':int((minimum<=0).sum()),
            'worstGeometryTriangle':worst,'minimumControlWeights':witness[worst].tolist(),
            'failedWitnesses':[{'geometryTriangle':int(i),'weights':witness[i].tolist(),'area':float(minimum[i])} for i in np.flatnonzero(minimum<=minimum_area)]})
    return reports
