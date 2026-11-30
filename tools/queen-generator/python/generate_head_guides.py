#!/usr/bin/env python3
"""Neutral RGB/alpha/Vision87 + fixed Vesper fields -> offline 2D pose guides.

No posed target observations, target packs, donor colours, depth or pixel painting.
This stage conditions FLUX; the warped guides are not final avatar textures.
"""
from pathlib import Path
import argparse,hashlib,json,time
import numpy as np
from PIL import Image
from head_guides.geometry import (vision87_canvas,compile_registration,pose_geometry,
                                 area2,raster_uv,coverage_metrics,render_photo)
from head_guides.policy import anatomical_motion_mask
from head_guides.projection import compile_projection,project_once,landmark_embedding
from head_guides.support import sample_triangle,conservative_source_alpha_support

SIZE=1024
FIXED_SOURCE_SHA='00af557fb0504a8627819c87bd1862371c8b5e478fcfb58c9a5b606c8a3ace92'
NODES=((0,0),(0,10),(10,10),(0,20),(20,20),(10,0),(20,0),(10,-10),(20,-20),
       (0,-10),(0,-20),(-10,-10),(-20,-20),(-10,0),(-20,0),(-10,10),(-20,20))
def sha(p):return hashlib.sha256(Path(p).read_bytes()).hexdigest()
def write_json(p,d):
 q=p.with_suffix(p.suffix+'.part');q.write_text(json.dumps(d,indent=2,allow_nan=False)+'\n');q.replace(p)
def checked(rec,root,allowed):
 p=Path(rec['path']);p=p if p.is_absolute() else root/p
 if p.suffix.lower() not in allowed or p.resolve().suffix.lower() not in allowed:
  raise ValueError('Only declared images/JSON/binary fields allowed; target packs forbidden')
 if sha(p)!=rec['sha256']:raise ValueError('Input hash mismatch')
 if 'bytes' in rec and p.stat().st_size!=rec['bytes']:raise ValueError('Input size mismatch')
 return p
def json_input(p):
 if p.suffix.lower()!='.json' or p.resolve().suffix.lower()!='.json':raise ValueError('JSON manifest required')
 return json.loads(p.read_text())
def fixed_fields(resources):
 metadata=json_input(resources)
 if metadata['sourceSha256']!=FIXED_SOURCE_SHA:raise ValueError('Only the frozen authorized Vesper template accepted')
 model=metadata['model'];blobs={b['blobId']:b for b in metadata['blobs']};records=[]
 def array(name):
  info=model['arrays'][name];rec=blobs[info['blobId']];p=checked(recs.parent,{'.bin'})
  a=np.fromfile(p,dtype=info['dtype']).reshape(info['shape']);records.append(dict(role=name,sha256=rec['sha256'],bytes=p.stat().st_size))
  if not np.isfinite(a).all():raise ValueError('Nonfinite template fields')
  return a
 coefficients=array('coeffs_xy').astype(float);scale=array('pose_param_scale').astype(float)
 powers=array('feature_powers');tri=array('triangles');low=array('pose_param_min');high=array('pose_param_max')
 names=model['argNames']
 if coefficients.shape!=(37,6400,2) or powers.shape!=(37,9) or tri.shape!=(12482,3) or len(names)!=9:
  raise ValueError('Wrong fixed head topology')
 if not np.issubdtype(tri.dtype,np.integer) or tri.min()<0 or tri.max()>=6400:raise ValueError('Invalid triangle indices')
 def field(yaw,pitch):
  controls=np.array([yaw if n=='yaw' else pitch if n=='pitch' else 0 for n in names],float)
  if not np.isfinite(controls).all() or abs(yaw)>25 or abs(pitch)>25 or not np.all((controls>=low)&(controls<=high)):
   raise ValueError('Unsupported guide command; no clipping or extrapolation')
  phi=np.prod((controls/np.maximum(abs(scale),1e-6))[None]**powers,axis=1)
  return np.tensordot(phi,coefficients,axes=(0,0))*SIZE-.5
 return field,tri,records
def fold_support(xy,uv,alpha,tri,negative):
 visible=[]
 for i in np.flatnonzero(negative):
  value,_=sample_triangle(xy[tri[i]],uv[tri[i]],alpha,SIZE)
  if len(value) and value.max()>0:visible.append(int(i))
 return visible

def generate_head_guides(neutral_manifest,template_resources,template_landmarks,out,selected=None):
 if out.exists():raise FileExistsError('Choose a fresh output directory')
 started=time.perf_counter();neutral=json_input(neutral_manifest)
 # A neutral record can be supplied directly; a larger observation inventory is
 # accepted only by selecting its explicitly neutral node, not reading other images.
 if 'nodes' in neutral:
  rows=[n for n in neutral['nodes'] if n['yaw']==0 and n['pitch']==0]
  if len(rows)!=1:raise ValueError('Exactly one neutral observation required')
  neutral=rows[0]
 p=checked(neutral['rgb'],neutral_manifest.parent,{'.png'})
 a=checked(neutral['alpha'],neutral_manifest.parent,{'.png','.webp'})
 l=checked(neutral['landmarks'],neutral_manifest.parent,{'.json'})
 with Image.open(p) as image:
  if image.size!=(768,768):raise ValueError('Native 768 neutral RGB required')
  rgb=np.array(image.convert('RGB'))
 with Image.open(a) as image:
  if image.size!=(768,768) or 'A' not in image.getbands():raise ValueError('Native 768 alpha required')
  alpha=np.array(image.getchannel('A'))
 target=vision87_canvas(json_input(l),SIZE);donor=vision87_canvas(json_input(template_landmarks),SIZE)
 field,tri,field_records=fixed_fields(template_resources)
 A,controls,displacement,anchor_count=compile_registration(donor,target,SIZE)
 v0=field(0,0);mapped=A(v0);uv=(mapped+.5)*768/SIZE-.5
 mask,policy=anatomical_motion_mask(mapped,target[:17],SIZE)
 original_area=area2(v0,tri);mapped_area=area2(mapped,tri)
 if np.any(abs(original_area)<1e-10) or np.any(original_area*mapped_area<=0):
  raise ValueError('Neutral registration changes original winding; no guide candidate')
 fit_error=np.linalg.norm(A(donor)-target,axis=1)
 if np.percentile(fit_error,95)>=2:raise ValueError('Neutral registration landmark error too high')
 support=conservative_source_alpha_support(uv,tri,alpha)
 plan=compile_projection(mapped,tri,support,policy['fullY'],policy['zeroY'])
 lm_ids,lm_bary=landmark_embedding(target,mapped,tri)
 poses=list(NODES) if selected is None else list(selected)
 if not poses or len(set(poses))!=len(poses) or any(tuple(p) not in NODES for p in poses):
  raise ValueError('Select distinct fixed native head poses')
 receipt=dict(status='running',sourceRgbSha256=sha(p),sourceAlphaSha256=sha(a),
   sourceLandmarksSha256=sha(l),templateResourceSha256=sha(template_resources),
   templateLandmarksSha256=sha(template_landmarks),fixedSourceSha256=FIXED_SOURCE_SHA,
   templateFields=field_records,sourceAlphaSupport='conservative UV bounds expanded one texel for bilinear footprint; not neutral pixel-centre visibility',policy=policy,registration=dict(smoothing=1e-4,landmarks=87,
   canvasAnchors=anchor_count,faceLandmarkP95Px=float(np.percentile(fit_error,95))),
   scriptSha256=sha(__file__),frames=[],targetPackUsed=False,donorRgbUsed=False,
   visualAccepted=False,RGBalphaPainting=False)
 out.mkdir(parents=True);(out/'guides').mkdir();write_json(out/'receipt.json',receipt)
 try:
  for yaw,pitch in poses:
   unmasked=A(field(yaw,pitch));desired=pose_geometry(mapped,unmasked,mask)
   posed,optimization=project_once(plan,desired)
   correction=np.einsum('ij,ijc->ic',lm_bary,(posed-unmasked)[lm_ids])
   error=float(np.linalg.norm(correction,axis=1).max())
   visible=fold_support(posed,uv,alpha,tri,area2(posed,tri)*mapped_area<=0)
   if visible or error>1:
    details=[]
    for i in visible:
     ids=tri[i];value,bbox=sample_triangle(posed[ids],uv[ids],alpha,SIZE)
     details.append(dict(id=i,supported=int(support[i]),neutral=mapped[ids].tolist(),desired=desired[ids].tolist(),posed=posed[ids].tolist(),correction=(posed[ids]-desired[ids]).tolist(),alphaMax=int(value.max()),bbox=bbox,neutralArea=float(mapped_area[i]),desiredArea=float(area2(desired,tri)[i]),posedArea=float(area2(posed,tri)[i])))
    receipt['failureDiagnostics']=dict(yaw=yaw,pitch=pitch,projection=optimization,faceCorrectionMaxPx=error,triangles=details)
    np.savez(out/'failure-fields.npz',neutral=mapped,desired=desired,posed=posed,uv=uv,tri=tri,mask=mask,support=support)
    raise ValueError(f'Unsupported guide {yaw}/{pitch}: visible folds {len(visible)}, face correction {error:.3f}px')
   maps,counts,interior=raster_uv(posed,uv,tri,SIZE);coverage=coverage_metrics(counts,interior)
   if coverage['closedInteriorHoleCount'] or coverage['strictInteriorOverlapPixels']:
    raise ValueError('Guide has coverage/overlap defect')
   image,_=render_photo(rgb,alpha,maps,counts,128)
   file=out/'guides'/f'yaw{yaw:g}-pitch{pitch:g}.png';Image.fromarray(image).save(file)
   receipt['frames'].append(dict(pointId=NODES.index((yaw,pitch)),yaw=yaw,pitch=pitch,
      guide=str(file.resolve()),sha256=sha(file),visibleFoldTriangles=0,
      faceCorrectionMaxPx=error,coverage=coverage,projection=optimization))
   write_json(out/'receipt.json',receipt)
  receipt.update(status='complete',sampling='nodes',seconds=time.perf_counter()-started)
 except Exception as error:
  receipt.update(status='failed',error=str(error),seconds=time.perf_counter()-started)
  write_json(out/'receipt.json',receipt);raise
 write_json(out/'receipt.json',receipt)
 return receipt

if __name__=='__main__':
 ap=argparse.ArgumentParser(description=__doc__)
 ap.add_argument('--neutral',type=Path,required=True)
 ap.add_argument('--template-resources',type=Path,required=True)
 ap.add_argument('--template-landmarks',type=Path,required=True)
 ap.add_argument('--output',type=Path,required=True)
 ap.add_argument('--pose',action='append',help='Select native yaw,pitch node; default all17')
 args=ap.parse_args();poses=[tuple(map(float,p.split(','))) for p in args.pose] if args.pose else None
 r=generate_head_guides(args.neutral,args.template_resources,args.template_landmarks,args.output,poses)
 print(json.dumps({k:r[k] for k in ('status','seconds')}))
