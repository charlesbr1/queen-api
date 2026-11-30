"""Generic fixed-donor 2D guide primitives. No identity-specific overrides or I/O."""
import numpy as np
import cv2
from scipy.interpolate import RBFInterpolator

REGIONS={'faceContour':17,'leftEye':6,'rightEye':6,'leftPupil':1,'rightPupil':1,'leftEyebrow':6,'rightEyebrow':6,'nose':8,'noseCrest':6,'outerLips':14,'innerLips':6,'medianLine':10}

def vision87_canvas(data,size=1024):
    if {k:len(v) for k,v in data['regions'].items()}!=REGIONS:raise ValueError('Complete matching Vision87 required')
    xy=np.array([p for k in REGIONS for p in data['regions'][k]],np.float64)
    wh=np.array(data['imageSize'],np.float64)
    if wh.shape!=(2,) or np.any(wh<=0) or not np.isfinite(xy).all():raise ValueError('Invalid native landmark coordinates')
    return (xy+.5)*size/wh-.5

def compile_registration(donor,target,size=1024,smoothing=1e-4,canvas_steps=13):
    axis=np.linspace(-.5,size-.5,canvas_steps)
    border=np.unique(np.concatenate([np.stack([axis,np.full_like(axis,z)],1) for z in [-.5,size-.5]]+[np.stack([np.full_like(axis,z),axis],1) for z in [-.5,size-.5]]),axis=0)
    controls=np.concatenate([donor,border]);delta=np.concatenate([target-donor,np.zeros_like(border)])
    unique,inv=np.unique(np.round(controls,3),axis=0,return_inverse=True)
    controls=np.array([controls[inv==i].mean(0) for i in range(len(unique))])
    delta=np.array([delta[inv==i].mean(0) for i in range(len(unique))])
    tps=RBFInterpolator(controls/size,delta,kernel='thin_plate_spline',smoothing=smoothing)
    def spatial_map(xy):return xy+tps(xy/size)
    return spatial_map,controls,delta,len(border)

def motion_mask(neutral_target_xy,size=1024,full_y=.72,zero_y=.82):
    if not 0<=full_y<zero_y<=1:raise ValueError('Invalid motion transition')
    t=np.clip((neutral_target_xy[:,1]/size-full_y)/(zero_y-full_y),0,1)
    return 1-t*t*(3-2*t)

def pose_geometry(neutral,unmasked,mask):
    return neutral+mask[:,None]*(unmasked-neutral)

def cross(a,b):return a[...,0]*b[...,1]-a[...,1]*b[...,0]
def area2(xy,tri):
    a,b,c=xy[tri[:,0]],xy[tri[:,1]],xy[tri[:,2]]
    return cross(b-a,c-a)

def raster_uv(xy,uv,tri,size=1024):
    maps=np.full((size,size,2),-1e6,np.float32)
    counts=np.zeros((size,size),np.uint16);interior_counts=np.zeros_like(counts)
    for ids in tri:
        a,b,c=xy[ids];det=cross(b-a,c-a)
        if abs(det)<1e-10:continue
        lo=np.maximum(np.ceil(np.min([a,b,c],axis=0)).astype(int),0)
        hi=np.minimum(np.floor(np.max([a,b,c],axis=0)).astype(int),size-1)
        if np.any(lo>hi):continue
        xx,yy=np.meshgrid(np.arange(lo[0],hi[0]+1),np.arange(lo[1],hi[1]+1))
        q=np.stack([xx,yy],axis=-1)-a
        wb=cross(q,c-a)/det;wc=cross(b-a,q)/det;wa=1-wb-wc
        hit=(wa>=-1e-9)&(wb>=-1e-9)&(wc>=-1e-9)
        y,x=yy[hit],xx[hit]
        maps[y,x]=wa[hit,None]*uv[ids[0]]+wb[hit,None]*uv[ids[1]]+wc[hit,None]*uv[ids[2]]
        counts[y,x]+=1
        strict=(wa>1e-7)&(wb>1e-7)&(wc>1e-7)
        interior_counts[yy[strict],xx[strict]]+=1
    return maps,counts,interior_counts

def coverage_metrics(counts,interior_counts):
    uncovered=(counts==0).astype(np.uint8)
    n,labels,stats,_=cv2.connectedComponentsWithStats(uncovered,8)
    edge_ids=set(np.concatenate([labels[0],labels[-1],labels[:,0],labels[:,-1]]).tolist())
    holes=[int(stats[i,cv2.CC_STAT_AREA]) for i in range(1,n) if i not in edge_ids]
    return {'meshCoveredPixels':int((counts>0).sum()),'closedInteriorHoleCount':len(holes),'closedInteriorHolePixels':sum(holes),'holeAreas':holes,'sharedOrOverlappingPixels':int((counts>1).sum()),'strictInteriorOverlapPixels':int((interior_counts>1).sum()),'holeDefinition':'Connected uncovered components not touching canvas boundary; outer border gaps excluded.'}

def render_photo(rgb,alpha,maps,counts,gray=128):
    # Only native source RGB + existing source alpha, one photo sample per output pixel.
    source=np.concatenate([rgb.astype(np.float32)*(alpha[...,None]/255),alpha[...,None].astype(np.float32)],2)
    sampled=cv2.remap(source,maps[...,0],maps[...,1],cv2.INTER_LINEAR,borderMode=cv2.BORDER_CONSTANT,borderValue=0)
    sampled[counts==0]=0
    a=np.clip(np.rint(sampled[...,3]),0,255).astype(np.uint8)
    rgb_unpremul=np.divide(sampled[...,:3]*255,sampled[...,3,None],out=np.zeros_like(sampled[...,:3]),where=sampled[...,3,None]>0)
    rgba=np.concatenate([np.clip(np.rint(rgb_unpremul),0,255).astype(np.uint8),a[...,None]],2)
    composite=np.clip(np.rint(sampled[...,:3]+gray*(1-sampled[...,3,None]/255)),0,255).astype(np.uint8)
    return composite,rgba
