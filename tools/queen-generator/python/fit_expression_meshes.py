#!/usr/bin/env python3
"""Native landmark meshes for anchored expression transitions.

Head fields are never refit. Each track has its own paired UV/XY mesh. Source
endpoints reconstruct their photograph identically. Vision's crossed closed-lip
inner contour is an occluded seam, regularized to a 0.75px strip for topology;
it is not reported as a measured mouth aperture. Closed-eye pupils are omitted.
"""
import argparse,json,time,struct
from pathlib import Path
import numpy as np
from scipy.spatial import Delaunay, cKDTree
from scipy.interpolate import RBFInterpolator
from PIL import Image
from expression_tracks import validate_bank,load_points
from prepare_expression_tracks import checked,record
from fit_head_grid import silhouette,lower_silhouette,signed_area2,sha,write_json

def seam(points,indices,width=.75):
    p=points.copy();q=p[indices];mid=(q[:3]+q[[5,4,3]])/2
    delta=mid[2]-mid[0];normal=np.array([-delta[1],delta[0]])/np.linalg.norm(delta)
    if normal[1]<0:normal=-normal
    p[np.asarray(indices[:3])]=mid-normal*width/2
    p[np.asarray(indices[3:])]=mid[::-1]+normal*width/2
    return p

def edge_certificate(pair,tri):
    p=pair[:,tri];u,v=p[:,:,1]-p[:,:,0],p[:,:,2]-p[:,:,0]
    def cross(a,b):return a[:,0]*b[:,1]-a[:,1]*b[:,0]
    du,dv=u[1]-u[0],v[1]-v[0];a=cross(du,dv);b=cross(du,v[0])+cross(u[0],dv);c=cross(u[0],v[0]);end=cross(u[1],v[1])
    minimum=np.minimum(c,end);at=(end<c).astype(float);s=np.divide(-b,2*a,out=np.zeros_like(a),where=abs(a)>1e-14);value=c+b*s+a*s*s;use=(a>0)&(s>0)&(s<1)&(value<minimum);minimum[use]=value[use];at[use]=s[use];i=int(minimum.argmin())
    return dict(triangleDomains=len(tri),minimumArea=float(minimum[i]),minimumAt=float(at[i]),worstGeometryTriangle=i,flips=int((minimum<=0).sum())),minimum

def mesh(points0,points1,alpha0,alpha1,blink):
    # Median-line estimates are redundant and can run through occluded interiors.
    keep=np.array([i for i in range(77) if not(blink and i in (29,30))])
    a=points0.copy();b=points1.copy();regularized=[]
    if not blink:
        # Frontal closed lips can have a self-crossing Vision inner contour.
        gap=np.mean(a[[76,75,74],1]-a[[71,72,73],1])
        if gap<.75:
            a=seam(a,list(range(71,77)));regularized.append(dict(endpoint=0,region='innerLips',reason='occluded/crossed closed seam',minimumStripPx=.75))
    # Thin closed eyelid contours may cross because of subpixel Vision jitter.
    # Keep the measured upper/lower points when ordered; no pupil is added.
    anchors0=a[keep];anchors1=b[keep]
    # Hair and lower silhouette are measured in each image, not pasted in RGB.
    bottom=max(680,float(max(points0[:17,1].max(),points1[:17,1].max())+24))
    if bottom>752:raise ValueError('Jaw approaches canvas boundary')
    for p,alpha,which in [(points0,alpha0,0),(points1,alpha1,1)]:
        upper,_=silhouette(alpha,p,110);lower,avail=lower_silhouette(alpha,p,bottom-8,allow_clipped=True)
        if which==0:aux0=np.r_[upper,lower];avail0=avail
        else:aux1=np.r_[upper,lower];avail1=avail
    valid=np.r_[np.ones(29,dtype=bool),avail0&avail1]
    anchors0=np.r_[anchors0,aux0[valid]];anchors1=np.r_[anchors1,aux1[valid]]
    axis=np.linspace(-.5,767.5,33);yy,xx=np.meshgrid(axis,axis,indexing='ij');grid=np.c_[xx.ravel(),yy.ravel()]
    boundary=(grid[:,0]==-.5)|(grid[:,0]==767.5)|(grid[:,1]==-.5)|(grid[:,1]==767.5)
    border=grid[boundary];anchors0=np.r_[anchors0,border];anchors1=np.r_[anchors1,border]
    # Fit smooth displacement only for unconstrained skin/background vertices.
    rbf=RBFInterpolator(anchors0,anchors1-anchors0,kernel='thin_plate_spline',smoothing=.01)
    interior=grid[~boundary];distance=cKDTree(anchors0).query(interior)[0]
    ok=distance>8
    for region,rx,ry in [(slice(57,77),85,55),(slice(17,23),55,35),(slice(23,29),55,35)]:
        centre=points0[region].mean(0);ok&=((interior[:,0]-centre[0])/rx)**2+((interior[:,1]-centre[1])/ry)**2>1
    interior=interior[ok];target=interior+rbf(interior)
    p0=np.r_[anchors0,interior];p1=np.r_[anchors1,target]
    pair=np.stack([p0,p1])
    # Q14 values match the WebGL UV and vertex geometry exactly.
    q=np.rint((pair+.5)/768*16384).astype(np.int32)
    if (q<0).any() or (q>16384).any():raise ValueError('Expression mesh outside native canvas')
    removed=0
    for attempt in range(30):
        xy=q.astype(float)/16384*768-.5;tri=Delaunay(xy.mean(axis=0)).simplices
        area=signed_area2(xy.mean(0),tri);tri[area<0]=tri[area<0][:,[0,2,1]]
        cert,minimum=edge_certificate(xy,tri)
        if not cert['flips']:break
        candidates=np.unique(tri[minimum<=0]);candidates=candidates[candidates>=len(anchors0)]
        if not len(candidates):break
        q=np.delete(q,candidates,axis=1);removed+=len(candidates)
    regularized.append(dict(unconstrainedVerticesRemoved=removed,reason='remove TPS samples that violate the continuous mesh certificate; all measured vertices retained'))
    # Vision repeats one nose vertex. Store it once, retaining an explicit alias
    # for the two measurements rather than delivering an unused mesh vertex.
    unique=[];mapping=[];seen={}
    for i in range(q.shape[1]):
        key=tuple(q[:,i].ravel())
        if key not in seen:seen[key]=len(unique);unique.append(i)
        mapping.append(seen[key])
    mapping=np.asarray(mapping);q=q[:,unique];tri=mapping[tri];vision_vertices=mapping[:len(keep)]
    by_vision={int(k):int(v) for k,v in zip(keep,vision_vertices)}
    polygons=([list(range(17,23)),list(range(23,29))] if blink else [[70,71,72,73,64,74,75,76]])
    polygons=[[by_vision[i] for i in poly] for poly in polygons]
    return q,tri,keep,vision_vertices,polygons,regularized,cert,minimum

def compile_meshes(observations,out):
    if out.exists():raise FileExistsError('Fresh fit output required')
    bank=json.loads(observations.read_text());rows,poses,cells,tracks=validate_bank(bank);reports=[];started=time.perf_counter();out.mkdir(parents=True)
    for t in tracks:
        a,b=rows[t.get('from',t['anchor'])],rows[t['node']];p0,p1=load_points(a['landmarks']),load_points(b['landmarks'])
        alpha0=np.array(Image.open(checked(a['alpha'],{'.png'})).convert('RGBA'))[:,:,3];alpha1=np.array(Image.open(checked(b['alpha'],{'.png'})).convert('RGBA'))[:,:,3]
        q,tri,keep,vision_vertices,polygons,regularized,cert,minimum=mesh(p0,p1,alpha0,alpha1,t['channel']=='blink')
        # Little endian, explicit counts; no pickle and no remote dependency.
        packed=struct.pack('<4sIII',b'QET1',1,q.shape[1],len(tri))+q.astype('<u2').tobytes()+tri.astype('<u2').tobytes()
        file=out/(t['id']+'.bin');file.write_bytes(packed)
        np.savez(out/(t['id']+'.npz'),q14=q,triangles=tri,keptVisionIndices=keep,visionVertexIndices=vision_vertices)
        errors=np.linalg.norm(q[:,vision_vertices].astype(float)/16384*768-.5-np.stack([p0[keep],p1[keep]]),axis=2)
        r=dict(trackId=t['id'],nodes=[t.get('from',t['anchor']),t['node']],mesh=record(file),vertices=q.shape[1],triangles=len(tri),certificate=cert,visibleLandmarkErrorMax=float(errors.max()),visibleLandmarkErrorP95=float(np.percentile(errors,95)),omittedVisionIndices=sorted(set(range(87))-set(keep.tolist())),closedEyePupilsUsed=False,regularizations=regularized,appearance=dict(mode='native-feature-ownership-v1',source=0 if t['channel']=='blink' else 1,polygons=polygons))
        reports.append(r);write_json(out/'partial.json',reports);print(json.dumps(r),flush=True)
        if cert['flips']:
            write_json(out/(t['id']+'-failed-triangles.json'),[dict(triangle=int(i),vertices=tri[i].tolist(),minimum=float(minimum[i]),source=q[:,tri[i]].tolist()) for i in np.flatnonzero(minimum<=0)])
            raise ValueError('Expression triangulation folds; see preserved diagnostic')
    receipt=dict(schema='queen.face.expression-mesh-fit.v1',status='complete',observations=record(observations),headArchive=bank['headArchive'],sources=reports,targetPackUsed=False,sourceRgbEdited=False,visualAccepted=False,script=record(__file__),seconds=time.perf_counter()-started)
    write_json(out/'receipt.json',receipt);return receipt

def ordered_native_mouth(points):
    """Certify source topology, adding at most half-pixel normal motion.

    The existing closed-seam strip alone does not catch a corner crossing in
    otherwise parted lips. Reuse the bounded joint ordering projection, without
    inferring closure, changing the RGB, or changing any head/eye control.
    Preserve contours already valid under the existing .75px seam serializer;
    the .5px bound applies only to this additional ordering projection.
    """
    import sys
    support = str(Path(__file__).resolve().parents[1]/'lib/portrait-authoring/python')
    if support not in sys.path:
        sys.path.insert(0, support)
    from closed_head_contour import ordered_contact_projection
    inner, audit = ordered_contact_projection(
        {'regions': {'outerLips': points[57:71].tolist()}}, points[71:77], .5)
    result = points.copy()
    result[71:77] = inner
    return result, dict(audit, scope='local-feature-reference-topology-only',
                        inferredPhysicalContact=False, sourceRgbEdited=False)


def measure_local_features(observations,out):
    """Keep native feature coordinates; no whole-face expression mesh is used.

    Local rendering uses an invertible eye/mouth frame and ordered vertical
    intervals, so a degenerate closed-lid triangulation is unnecessary.
    """
    if out.exists():raise FileExistsError('Fresh measurement output required')
    bank=json.loads(observations.read_text());rows,poses,cells,tracks=validate_bank(bank)
    profile=bank.get('authoringProfile')
    if profile not in (None,'portrait-v1-features'):raise ValueError('Unknown authoring profile')
    expected=({(i,'jawOpen') for i in range(5)}|{(0,'blink')}) if profile else {(i,c) for i in range(len(poses)) for c in ('blink','jawOpen')}
    if profile and len(poses)!=5:raise ValueError('Portrait V1 requires five head anchors')
    if {(t['anchor'],t['channel']) for t in tracks}!=expected or len(tracks)!=len(expected) or any(t.get('from',t['anchor'])!=t['anchor'] or t.get('amount',1)!=1 for t in tracks):
        raise ValueError('Both native endpoints are required at every head anchor')
    out.mkdir(parents=True);started=time.perf_counter();reports=[]
    for t in tracks:
        a,b=rows[t['anchor']],rows[t['node']];p0,p1=load_points(a['landmarks']),load_points(b['landmarks']);blink=t['channel']=='blink';regularized=[]
        if not blink:
            p0, order_audit = ordered_native_mouth(p0)
            regularized.append(dict(endpoint=0,region='innerLips',referenceOrdering=order_audit))
        if not blink and np.mean(p0[[76,75,74],1]-p0[[71,72,73],1])<.75:
            p0=seam(p0,list(range(71,77)));regularized.append(dict(endpoint=0,region='innerLips',reason='occluded/crossed closed seam',minimumStripPx=.75))
        indices=[list(range(17,23)),list(range(23,29))] if blink else [[70,71,72,73,64,74,75,76]]
        polygons=[];errors=[]
        for ids in indices:
            pair=np.stack([p0[ids],p1[ids]]);q=np.rint((pair+.5)/768*16384).astype(np.int32)
            if (q<0).any() or (q>16384).any():raise ValueError('Feature contour outside native canvas')
            errors.extend(np.linalg.norm(q.astype(float)/16384*768-.5-pair,axis=2).ravel().tolist())
            polygons.append(dict(**{'from':q[0].tolist()},to=q[1].tolist()))
        reports.append(dict(trackId=t['id'],nodes=[t['anchor'],t['node']],features=dict(trackId=t['id'],polygons=polygons),visibleLandmarkErrorMax=max(errors),visibleLandmarkErrorP95=float(np.percentile(errors,95)),closedEyePupilsUsed=False,regularizations=regularized,omittedVisionIndices=([29,30] if blink else [])+list(range(77,87))))
    receipt=dict(schema='queen.face.local-feature-fit.v1',status='complete',observations=record(observations),headArchive=bank['headArchive'],sources=reports,targetPackUsed=False,sourceRgbEdited=False,visualAccepted=False,script=record(__file__),seconds=time.perf_counter()-started,geometryPolicy='similarity frames with monotone per-column tissue mapping; iris similarity only')
    receipt['referenceOrderingHelper']=record(Path(__file__).resolve().parents[1]/'lib/portrait-authoring/python/closed_head_contour.py')
    if profile:receipt['authoringProfile']=profile
    write_json(out/'receipt.json',receipt);return receipt

if __name__=='__main__':
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--observations',type=Path,required=True);ap.add_argument('--output',type=Path,required=True)
    ap.add_argument('--local-features',action='store_true')
    a=ap.parse_args();(measure_local_features if a.local_features else compile_meshes)(a.observations,a.output)
