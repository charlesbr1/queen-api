#!/usr/bin/env python3
"""CPU reference rasterization of paired native UV/XY meshes, for midpoint QA.

This is a measurement artifact, not a substitute for the browser/client review.
"""
import argparse,json
from pathlib import Path
import numpy as np
from scipy.ndimage import map_coordinates
from PIL import Image,ImageDraw
from expression_tracks import validate_bank,load_points
from fit_head_grid import write_json

def polygon_distance(points,poly):
    inside=np.zeros(points.shape[:-1],bool);distance=np.full(points.shape[:-1],np.inf)
    for a,b in zip(poly,np.roll(poly,-1,axis=0)):
        delta=b-a;u=np.clip(np.sum((points-a)*delta,axis=-1)/np.dot(delta,delta),0,1)
        distance=np.minimum(distance,np.linalg.norm(points-a-u[:,:,None]*delta,axis=-1))
        if b[1]!=a[1]:inside^=((a[1]>points[:,:,1])!=(b[1]>points[:,:,1]))&(points[:,:,0]<(b[0]-a[0])*(points[:,:,1]-a[1])/(b[1]-a[1])+a[0])
    return np.where(inside,distance,-distance)

def raster(pair,tri,images,t,appearance=None):
    xy=(1-t)*pair[0]+t*pair[1];maps=np.zeros((2,768,768,2),np.float64);covered=np.zeros((768,768),bool)
    for ids in tri:
        p=xy[ids];lo=np.maximum(np.ceil(p.min(0)).astype(int),0);hi=np.minimum(np.floor(p.max(0)).astype(int),767)
        if (hi<lo).any():continue
        yy,xx=np.mgrid[lo[1]:hi[1]+1,lo[0]:hi[0]+1];uv=np.stack([xx-p[0,0],yy-p[0,1]],-1)@np.linalg.inv(np.stack([p[1]-p[0],p[2]-p[0]],1)).T
        bary=np.concatenate([1-uv.sum(-1,keepdims=True),uv],-1);inside=(bary>=-1e-8).all(-1)
        covered[yy[inside],xx[inside]]=True
        for k in range(2):maps[k,yy[inside],xx[inside]]=bary[inside]@pair[k,ids]
    if not covered.all():raise ValueError('Mesh does not cover the native image')
    warped=[]
    for k in range(2):
        rgba=images[k].astype(float)/255;rgba[:,:,:3]*=rgba[:,:,3:]
        warped.append(np.stack([map_coordinates(rgba[:,:,c],maps[k,:,:,::-1].reshape(-1,2).T,order=1,mode='nearest').reshape(768,768) for c in range(4)],-1))
    out=(1-t)*warped[0]+t*warped[1]
    if appearance:
        owner=appearance['source']
        distances=[]
        for poly in appearance['polygons']:
            vertices=pair[owner,poly]
            # The whole eyelash footprint belongs to the open observation until
            # closure. A fixed 4px rim left a second row of closed-eye lashes.
            margin=.18*np.ptp(vertices[:,0]) if owner==0 else 0
            distances.append(polygon_distance(maps[owner],vertices)+margin)
        dist=np.maximum.reduce(distances)
        # 0.6 native-pixel feather; one source owns the visible feature interior.
        coverage=np.clip(dist/.6+.5,0,1);coverage=coverage*coverage*(3-2*coverage)
        ramp=np.clip((t if owner else 1-t)/.15,0,1);ramp=ramp*ramp*(3-2*ramp);coverage*=ramp
        out=out*(1-coverage[:,:,None])+warped[owner]*coverage[:,:,None]
    return out,warped

def rgb_image(premult):
    return Image.fromarray(np.uint8(np.rint(np.clip(premult[:,:,:3]+.5*(1-premult[:,:,3:]),0,1)*255)))

def measure(obs,fit,out):
    if out.exists():raise FileExistsError('Fresh measurements required')
    out.mkdir(parents=True);bank=json.loads(obs.read_text());rows,poses,cells,tracks=validate_bank(bank);receipt=json.loads((fit/'receipt.json').read_text());metrics=[]
    for t in tracks:
        mesh=np.load(fit/(t['id']+'.npz'));pair=mesh['q14'].astype(float)/16384*768-.5;tri=mesh['triangles'];keep=mesh['keptVisionIndices'];vi=mesh['visionVertexIndices'];appearance=next(r['appearance'] for r in receipt['sources'] if r['trackId']==t['id']);images=[np.array(Image.open(obs.parent/f'{i}.webp').convert('RGBA')) for i in (t.get('from',t['anchor']),t['node'])]
        panels=[];summary=[];anchor=None
        for value in [0,.25,.5,.75,1,0]:
            rendered,warped=raster(pair,tri,images,value,appearance);im=rgb_image(rendered);name=f"{t['id']}-{round(value*100):03d}.png"
            if value==0 and anchor is not None:
                if not np.array_equal(anchor,rendered):raise ValueError('Closure fails to restore anchor')
                continue
            if value==0:anchor=rendered.copy()
            im.save(out/name);panels.append(im)
            if value==.5:
                for k in range(2):rgb_image(warped[k]).save(out/f"{t['id']}-half-source{k}.png")
            # Geometry of the visible lip / eyelid contours at this exact control.
            lm=np.stack([load_points(rows[t.get('from',t['anchor'])]['landmarks']),load_points(rows[t['node']]['landmarks'])]);expected=(1-value)*lm[0,keep]+value*lm[1,keep];actual=((1-value)*pair[0]+value*pair[1])[vi]
            summary.append(dict(value=value,visibleLandmarkErrorP95=float(np.percentile(np.linalg.norm(expected-actual,axis=1),95))))
        sheet=Image.new('RGB',(768*5,800),'#202020');draw=ImageDraw.Draw(sheet)
        for i,(value,im) in enumerate(zip([0,.25,.5,.75,1],panels)):sheet.paste(im,(768*i,32));draw.text((768*i+16,8),f"{t['id']}  {value:.2f}",fill='white')
        sheet.save(out/(t['id']+'-positions.jpg'),quality=94)
        # Magnified native-detail strips, nearest sampling to expose double edges.
        boxes=[(300,515,460,635)] if t['channel']=='jawOpen' and t['anchor']==0 else ([(310,555,465,650)] if t['channel']=='jawOpen' else [(240,350,515,430)])
        for box in boxes:
            detail=Image.new('RGB',((box[2]-box[0])*3*5,(box[3]-box[1])*3))
            for i,im in enumerate(panels):detail.paste(im.crop(box).resize(((box[2]-box[0])*3,(box[3]-box[1])*3),Image.Resampling.NEAREST),(i*(box[2]-box[0])*3,0))
            detail.save(out/(t['id']+'-details.png'))
        metrics.append(dict(trackId=t['id'],closureByteExact=True,positions=summary,visibilityAccepted=False))
    write_json(out/'measurement.json',dict(schema='queen.face.expression-mesh-measurement.v1',backend='CPU float64 bilinear native reference',browserVerified=False,rows=metrics))

if __name__=='__main__':
    a=argparse.ArgumentParser();a.add_argument('--observations',type=Path,required=True);a.add_argument('--fit',type=Path,required=True);a.add_argument('--output',type=Path,required=True);v=a.parse_args();measure(v.observations,v.fit,v.output)
