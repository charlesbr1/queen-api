"""Prepare a portable multi-view portrait from measured native photographs.

No portrait names, historical artifact paths or fitted per-person constants.
Derived face repairs remain explicitly labelled; this helper never generates
them and never declares production or visual acceptance.
"""
from pathlib import Path
import argparse, hashlib, importlib.util, json, subprocess, sys, types
import cv2
import numpy as np
import torch
from PIL import Image
from scipy.spatial import Delaunay, ConvexHull
from scipy.sparse import coo_matrix, diags
from scipy.sparse.linalg import splu
from observed_bank import certify_simplex_fields

TOPOLOGY=np.array([[0,1,2],[0,2,3],[0,3,4],[0,4,1]],int)
NATIVE=np.array([[0,0],[-1,0],[0,-1],[1,0],[0,1]],float)
MODEL_SHA='64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff'
sha=lambda p:hashlib.sha256(Path(p).read_bytes()).hexdigest()
def read(record):
    p=Path(record['path']);assert p.is_file() and sha(p)==record['sha256'],f'Input hash mismatch: {p}'
    return p
def save(p,value):p.write_text(json.dumps(value,indent=2)+'\n')
def record(p):return dict(path=str(p.resolve()),sha256=sha(p),bytes=p.stat().st_size)
def cross(a,b):return a[...,0]*b[...,1]-a[...,1]*b[...,0]

def full_face_triangles(base,triangles):
    """Close eyelid/lip holes using the reference's own measured vertices."""
    counts={}
    for t in triangles:
        for a,b in zip(t,t[1:]+t[:1]):
            key=tuple(sorted((a,b)));counts[key]=counts.get(key,0)+1
    graph={}
    for (a,b),n in counts.items():
        if n==1:graph.setdefault(a,[]).append(b);graph.setdefault(b,[]).append(a)
    loops=[];seen=set()
    for a in graph:
        if a in seen:continue
        loop=[];previous=None;current=a
        while current not in seen:
            loop.append(current);seen.add(current);nxt=next(x for x in graph[current] if x!=previous);previous,current=current,nxt
        loops.append(loop)
    outer=max(loops,key=len);result=list(triangles)
    for loop in loops:
        if loop!=outer:
            result.extend([[loop[i] for i in t] for t in Delaunay(base[loop]).simplices])
    return np.asarray(result,int)

def common_geometry(native,original,face_triangles):
    p=native[:,:468,:2]*768-.5
    z=p[:,face_triangles];areas=cross(z[:,:,1]-z[:,:,0],z[:,:,2]-z[:,:,0]);bad=np.any(areas*np.sign(areas[0])<.3,axis=0)
    ids=np.setdiff1d(np.arange(468),np.unique(face_triangles[bad]));original=original*768-.5
    eq=ConvexHull(p[0,ids]).equations;outside=np.flatnonzero(np.max(original[0]@eq[:,:2].T+eq[:,2],axis=1)>45)
    removed=[];inserted=[]
    for _ in range(150):
        controls=np.concatenate([p[:,ids],original[:,outside]],axis=1);fields=np.rint((controls+.5)/768*16384).astype(float)/16384
        points=fields[0]*768-.5;tri=Delaunay(points).simplices.copy();grid_index={int(g):len(ids)+k for k,g in enumerate(outside)};quads={}
        for y in range(79):
            for x in range(79):
                a=y*80+x;q=[a,a+1,a+81,a+80]
                if all(i in grid_index for i in q):quads[a]=[grid_index[i] for i in q]
        keep=[]
        for t in tri:
            if np.all(t>=len(ids)):
                old=outside[t-len(ids)];ys=old//80;xs=old%80;cell=int(ys.min()*80+xs.min())
                if ys.max()-ys.min()==1 and xs.max()-xs.min()==1 and cell in quads:continue
            keep.append(t.tolist())
        for a,b,c,d in quads.values():keep.extend([[a,b,c],[a,c,d]])
        tri=np.array(keep,np.int32);cert=certify_simplex_fields(fields,tri,TOPOLOGY,768)
        failed=np.unique([w['geometryTriangle'] for c in cert for w in c['failedWitnesses']]).astype(int)
        if not len(failed):return fields.astype('<f4'),tri,ids,dict(removed=removed,insertedGridVertices=inserted,visiblePoints=len(ids),certificate=cert)
        offenders=tri[failed].ravel();offenders=offenders[offenders<len(ids)]
        if not len(offenders):
            missing=np.setdiff1d(np.arange(6400),outside);assert len(missing),'Original grid exhausted'
            centroids=points[tri[failed]].mean(axis=1);distance=np.linalg.norm(original[0,missing,None]-centroids[None],axis=-1);chosen=int(missing[np.argmin(distance.min(axis=1))]);outside=np.sort(np.r_[outside,chosen]);inserted.append(chosen)
        else:
            choices,counts=np.unique(offenders,return_counts=True);remove=int(choices[np.argmax(counts)]);removed.append(int(ids[remove]));ids=np.delete(ids,remove)
    raise ValueError('Common face geometry did not converge within pruning budget')

def smooth_exterior(fields,tri,visible):
    n=fields.shape[1];xy=fields[0]*768;areas=np.zeros(n);rr=[];cc=[];vv=[]
    for t in tri:
        v=xy[t];twice=cross(v[1]-v[0],v[2]-v[0]);assert twice>0;areas[t]+=twice/6
        for k in range(3):
            i,j=t[(k+1)%3],t[(k+2)%3];cot=float((xy[i]-xy[t[k]])@(xy[j]-xy[t[k]])/twice)/2
            rr.extend([i,j,i,j]);cc.extend([i,j,j,i]);vv.extend([cot,cot,-cot,-cot])
    lap=coo_matrix((vv,(rr,cc)),shape=(n,n)).tocsr();boundary=(fields[0].min(1)<.012)|(fields[0].max(1)>.988)
    fixed=np.union1d(np.arange(visible),np.flatnonzero(boundary));free=np.setdiff1d(np.arange(n),fixed)
    q=(lap.T@diags(1/np.maximum(areas,.001))@lap).tocsc();factor=splu(q[free][:,free]);target=np.repeat(fields[0:1],len(fields),axis=0)
    for k in range(1,len(fields)):
        d=np.zeros((n,2));d[:visible]=(fields[k,:visible]-fields[0,:visible])*768;d[free]=factor.solve(-q[free][:,fixed]@d[fixed]);target[k]+=d/768
    return target.astype('<f4')

def inward_mask(binary,low,high):
    d=cv2.distanceTransform(binary.astype(np.uint8),cv2.DIST_L2,5);v=np.clip((d-low)/(high-low),0,1)
    return np.uint8(np.rint(v*v*(3-2*v)*255))

def reference_depth_targets(points,ids,fields,tri,nodes,relative):
    """One neutral shape, rotated at each measured pose; no shape morphing.

    Face Landmarker depth uses the reference image's weak perspective units.
    The exterior still follows the smooth, fixed-boundary extension. Runtime
    interpolation is piecewise linear between these certified projections.
    """
    xyz=points[0,ids].copy();xyz[:,:2]=fields[0,:len(ids)]
    pivot=points[0,[234,454]].mean(0);targets=[]
    for y,p in nodes:
        weights=np.array([1-abs(y)-abs(p),max(0,-y),max(0,-p),max(0,y),max(0,p)])
        yaw,pitch=weights@relative;a,b=np.deg2rad([-yaw,pitch])
        ry=np.array([[np.cos(a),0,np.sin(a)],[0,1,0],[-np.sin(a),0,np.cos(a)]])
        rx=np.array([[1,0,0],[0,np.cos(b),-np.sin(b)],[0,np.sin(b),np.cos(b)]])
        f=fields[0].copy();f[:len(ids)]=((xyz-pivot)@(rx@ry).T+pivot)[:,:2];targets.append(f)
    return smooth_exterior(np.asarray(targets),tri,len(ids))

def remove_internal_vertex(xy,tri,point):
    """Ear-clip only the removed vertex's cavity, preserving all other edges."""
    incident=np.any(tri==point,axis=1);edges=[]
    for t in tri[incident]:
        k=int(np.flatnonzero(t==point)[0]);edges.append([int(t[(k+1)%3]),int(t[(k+2)%3])])
    assert len(edges)>=3
    follows=dict(edges);assert len(follows)==len(edges)
    first=edges[0][0];loop=[first];nxt=follows[first]
    while nxt!=first:
        assert nxt not in loop;loop.append(nxt);nxt=follows[nxt]
    assert len(loop)==len(edges)
    result=[]
    while len(loop)>3:
        found=False
        for k,b in enumerate(loop):
            a,c=loop[k-1],loop[(k+1)%len(loop)];aa,bb,cc=xy[[a,b,c]]
            if cross(bb-aa,cc-aa)<=1e-12:continue
            others=[i for i in loop if i not in [a,b,c]]
            if any(min(cross(bb-aa,xy[q]-aa),cross(cc-bb,xy[q]-bb),cross(aa-cc,xy[q]-cc))>=-1e-12 for q in others):continue
            result.append([a,b,c]);loop.pop(k);found=True;break
        assert found,'Cannot triangulate the internal cavity'
    result.append(loop)
    return np.vstack([tri[~incident],result])

def certify_reference_geometry(source,target,tri,cells,visible):
    """Retain the existing area threshold for every source AND target simplex."""
    minimum_area=.01
    indices=np.arange(source.shape[1]);removed=[]
    for _ in range(100):
        checks={key:certify_simplex_fields(f,tri,cells,768,minimum_area) for key,f in [('source',source),('target',target)]}
        bad=[w['geometryTriangle'] for group in checks.values() for r in group for w in r['failedWitnesses']]
        if not bad:break
        vertices=tri[np.unique(bad)].ravel();choices,counts=np.unique(vertices[indices[vertices]<visible],return_counts=True)
        assert len(choices),'A fold only touches the exterior'
        done=False
        for chosen in choices[np.argsort(-counts)]:
            try:changed=remove_internal_vertex(source[0],tri,int(chosen))
            except AssertionError:continue
            removed.append(int(indices[chosen]));indices=np.delete(indices,chosen)
            source=np.delete(source,chosen,axis=1);target=np.delete(target,chosen,axis=1)
            changed[changed>chosen]-=1;tri=changed;done=True;break
        assert done,'No removable internal vertex'
    else:raise ValueError('Reference projection pruning budget exceeded')
    assert all(r['minimumArea']>minimum_area and r['flips']==0 for group in checks.values() for r in group),'Continuous reference projection certificate failed'
    return source,target,tri,dict(removedOriginalVertices=removed,certificate=checks)

def run(input_file,out):
    data=json.loads(input_file.read_text());assert data['schema']=='queen.stable-appearance.preparation.v1' and data['productionAccepted'] is False
    rows=data['observations'];assert 5<=len(rows)<=16 and np.array_equal([r['control'] for r in rows[:5]],NATIVE)
    images=[read(r['rgb']) for r in rows];measurement_file=read(data['measurements']);measurements=json.loads(measurement_file.read_text())
    assert measurements['schema']=='queen.native-pose.measurements.v1' and measurements['modelSha256']==MODEL_SHA and measurements['mediapipeVersion']=='0.10.21' and measurements['sourceRgbEdited'] is False
    measured=[]
    for r in rows:
        matches=[x for x in measurements['rows'] if x['imageSha256']==r['rgb']['sha256']];assert len(matches)==1 and matches[0]['faces']==1
        measured.append(matches[0])
    points=np.asarray([r['landmarks'] for r in measured],float);assert points.shape==(len(rows),478,3) and np.isfinite(points).all()
    original=np.fromfile(read(data['nativeFields']),dtype='<f4').reshape(5,6400,2)
    topology=json.loads(read(data['faceTopology']).read_text());assert topology['vertices']==468 and topology['mediapipeVersion']=='0.10.21'
    triangles=full_face_triangles(points[0,:468,:2],topology['triangles']);native,tri,ids,report=common_geometry(points[:5],original,triangles)
    fields=list(native.astype(float))
    for i,row in enumerate(rows[5:],5):
        assert row['kind']=='derived-flux-face-repair';y,p=row['control'];assert abs(y)+abs(p)<=1
        w=np.array([1-abs(y)-abs(p),max(0,-y),max(0,-p),max(0,y),max(0,p)]);f=np.einsum('i,ivc->vc',w,native);f[:len(ids)]=points[i,ids,:2];fields.append(f)
    fields=np.asarray(fields,float);nodes=[r['control'] for r in rows];cells=Delaunay(nodes).simplices
    angles=np.array([[r['angles']['yaw'],r['angles']['pitch']] for r in measured[:5]]);relative=angles-angles[0]
    target=reference_depth_targets(points,ids,fields,tri,nodes,relative);source=fields.astype('<f4')
    source,target,tri,depth_report=certify_reference_geometry(source,target,tri,cells,len(ids));report['referenceDepth']=depth_report
    checks={k:certify_simplex_fields(f,tri,cells,768) for k,f in [('source',source),('target',target)]}
    assert all(c['flips']==0 and c['minimumArea']>.01 for group in checks.values() for c in group),'Continuous appearance certificate failed'
    source.tofile(out/'source-fields.bin');target.tofile(out/'target-fields.bin');tri.astype('<u4').tofile(out/'triangles.bin');source[0].tofile(out/'reference-fields.bin')
    source_code=read(data['parserCode']);weights=read(data['parserWeights']);package=types.ModuleType('queen_stable_parser');package.__path__=[str(source_code.parent)];sys.modules[package.__name__]=package
    spec=importlib.util.spec_from_file_location(package.__name__+'.bisenet',source_code);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    torch.set_num_threads(3);cv2.setNumThreads(3);model=module.BiSeNet(num_class=19);model.load_state_dict(torch.load(weights,map_location='cpu',weights_only=True));model.eval()
    inside=np.zeros((768,768),np.uint8);cv2.fillConvexPoly(inside,cv2.convexHull((points[0,:468,:2]*768).astype(np.float32)).astype(np.int32),1);masks=[inward_mask(inside,0,24)]
    photos=[]
    for i,image in enumerate(images):
        rgb=np.array(Image.open(image).convert('RGB'));assert rgb.shape==(768,768,3)
        a=cv2.resize(rgb,(512,512)).astype(np.float32)/255;a=(a-np.array([.485,.456,.406],np.float32))/np.array([.229,.224,.225],np.float32)
        with torch.inference_mode():labels=model(torch.from_numpy(a.transpose(2,0,1).copy())[None])[0].argmax(1)[0].numpy().astype(np.uint8)
        labels=cv2.resize(labels,(768,768),interpolation=cv2.INTER_NEAREST);masks.append(inward_mask(np.isin(labels,np.arange(1,14)),2,14))
        dest=out/f'{i}.webp'
        if i==0:dest.write_bytes(read(data['referenceMedia']).read_bytes())
        else:subprocess.run([data['cwebp'],'-quiet','-lossless','-z','6','-metadata','none',str(image),'-o',str(dest)],check=True,capture_output=True,timeout=60)
        photos.append(record(dest));print(json.dumps(dict(event='prepared-face',index=i,count=len(rows))),flush=True)
    np.stack(masks).tofile(out/'masks.u8')
    iris=[[p[k,:2].tolist() for k in [468,473]] for p in points[:5]*768]
    radii=[[float(np.linalg.norm(p[k+1:k+5,:2]-p[k,:2],axis=1).mean()) for k in [468,473]] for p in points[:5]*768]
    native_nose=[]
    for row in rows[:5]:
        v=json.loads(read(row['vision']).read_text());assert v['imageSize']==[768,768];native_nose.append(v['regions']['nose'])
    manifest=dict(schema='queen.face.stable-appearance',version=2,rendering=dict(geometry='reference-depth-v1',appearance='reference-photo-v1',features='surface-attached-reference-v1'),diagnostic=True,productionAccepted=False,size=[768,768],vertices=source.shape[1],triangles=len(tri),nodes=nodes,controlTriangles=cells.tolist(),calibration=dict(requestedDegreesPerUnit=dict(yaw=9,pitch=9),nativeRelativeYawPitch=relative.tolist(),controlNodes=NATIVE.tolist(),triangles=TOPOLOGY.tolist()),nativeIris=iris,nativeIrisRadii=radii,nativeNose=native_nose,sources=[dict(kind=r['kind'],rgbSha256=r['rgb']['sha256'],evidenceSha256=r['evidenceSha256']) for r in rows])
    save(out/'manifest.json',manifest);save(out/'receipt.json',dict(schema='queen.stable-appearance.prepared.v1',status='complete',productionAccepted=False,input=record(input_file),script=record(Path(__file__)),geometry={k:record(out/file) for k,file in [('reference','reference-fields.bin'),('source','source-fields.bin'),('target','target-fields.bin'),('indices','triangles.bin')]},masks=record(out/'masks.u8'),media=photos,manifest=record(out/'manifest.json'),commonGeometry=report,certificate=checks))

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--input',required=True,type=Path);parser.add_argument('--output',required=True,type=Path);args=parser.parse_args();args.output.mkdir(exist_ok=False,parents=True);run(args.input,args.output)
