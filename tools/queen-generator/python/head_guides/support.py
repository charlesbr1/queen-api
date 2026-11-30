"""Exact raster support of candidate folded triangles, original source UV/alpha only."""
import numpy as np,cv2

def cross(a,b):return a[...,0]*b[...,1]-a[...,1]*b[...,0]
def sample_triangle(xy,uv,alpha,size=1024):
 a,b,c=xy;det=cross(b-a,c-a)
 lo=np.maximum(np.ceil(xy.min(0)).astype(int),0);hi=np.minimum(np.floor(xy.max(0)).astype(int),size-1)
 if abs(det)<1e-12 or np.any(lo>hi):return np.zeros(0,np.uint8),None
 xx,yy=np.meshgrid(np.arange(lo[0],hi[0]+1),np.arange(lo[1],hi[1]+1));q=np.stack([xx,yy],-1)-a
 wb=cross(q,c-a)/det;wc=cross(b-a,q)/det;wa=1-wb-wc
 hit=(wa>=-1e-9)&(wb>=-1e-9)&(wc>=-1e-9)
 if not hit.any():return np.zeros(0,np.uint8),None
 maps=wa[hit,None]*uv[0]+wb[hit,None]*uv[1]+wc[hit,None]*uv[2]
 values=cv2.remap(alpha,maps[:,0].astype(np.float32)[:,None],maps[:,1].astype(np.float32)[:,None],cv2.INTER_LINEAR,borderMode=cv2.BORDER_CONSTANT).reshape(-1)
 bbox=[int(xx[hit].min()),int(yy[hit].min()),int(xx[hit].max()),int(yy[hit].max())]
 return values,bbox

def classify_ids(ids,posed,neutral,uv,tri,alpha):
 records=[];all_values=[]
 for tid in np.flatnonzero(ids):
  vertices=tri[tid];values,bbox=sample_triangle(posed[vertices],uv[vertices],alpha)
  nvalues,nbbox=sample_triangle(neutral[vertices],uv[vertices],alpha)
  all_values.extend(values.tolist())
  records.append({'triangleId':int(tid),'coveredPixels':len(values),'coveredAlphaMax':int(values.max()) if len(values) else 0,'coveredAlphaP99':float(np.percentile(values,99)) if len(values) else 0,'posedPixelBoundingRegionXYXY':bbox,'visibleCoveredPixelsAlphaPositive':int((values>0).sum()),'neutralCoveredPixels':len(nvalues),'neutralAlphaMax':int(nvalues.max()) if len(nvalues) else 0,'neutralAlphaP99':float(np.percentile(nvalues,99)) if len(nvalues) else 0,'neutralPixelBoundingRegionXYXY':nbbox,'posedTriangleBoundsXYXY':[*posed[vertices].min(0).tolist(),*posed[vertices].max(0).tolist()]})
 return {'count':len(records),'visibleTriangleCount':sum(r['visibleCoveredPixelsAlphaPositive']>0 for r in records),'supportFreeRasterTriangleCount':sum(r['coveredPixels']>0 and r['coveredAlphaMax']==0 for r in records),'subpixelNoCoveredPixelTriangleCount':sum(r['coveredPixels']==0 for r in records),'coveredAlphaMax':max(all_values,default=0),'coveredAlphaP99':float(np.percentile(all_values,99)) if all_values else 0,'triangles':records}


def conservative_source_alpha_support(uv,tri,alpha):
    """Conservative alpha footprint of every source-UV triangle.

    A triangle lacking a neutral output pixel centre can still sample alpha when
    enlarged/rotated. The UV bounding rectangle expanded by one texel contains
    every possible bilinear sample footprint. Nonzero rectangles may overcount;
    a zero rectangle proves no source alpha under any destination raster pose.
    """
    points=np.asarray(uv,float)[np.asarray(tri,int)]
    if not np.isfinite(points).all() or alpha.ndim!=2:raise ValueError('Finite source UV and alpha required')
    lo=np.floor(points.min(1)).astype(int)-1;hi=np.ceil(points.max(1)).astype(int)+1
    shape=np.array([alpha.shape[1]-1,alpha.shape[0]-1])
    outside=np.any((hi<0)|(lo>shape),axis=1)
    lo=np.maximum(lo,0);hi=np.minimum(hi,shape);result=np.zeros(len(tri),np.uint8)
    for i in np.flatnonzero(~outside):
        x,y=lo[i];X,Y=hi[i]
        if x<=X and y<=Y:result[i]=alpha[y:Y+1,x:X+1].max()
    return result
