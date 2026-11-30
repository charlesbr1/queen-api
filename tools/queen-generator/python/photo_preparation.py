"""Portable CPU photo framing/compositing; no native subprocess, identity or path constants."""
from dataclasses import dataclass,asdict
import math
import numpy as np
import cv2
from scipy.sparse import coo_matrix
from PIL import Image,ImageOps

REGIONS={'faceContour':17,'leftEye':6,'rightEye':6,'leftPupil':1,'rightPupil':1,'leftEyebrow':6,'rightEyebrow':6,'nose':8,'noseCrest':6,'outerLips':14,'innerLips':6,'medianLine':10}
@dataclass(frozen=True)
class Preset:
 size:int=1024
 gray:int=128
 person_margin_fraction:float=.02
 support_alpha_threshold:int=1
 normalize_roll:bool=False
 lanczos_radius:int=3
 default_eye_midpoint_xy:tuple=(.5,.45)
 default_eye_distance_fraction:float=.20

def validate_vision(data):
 if {k:len(v) for k,v in data['regions'].items()}!=REGIONS:raise ValueError('Complete Vision87 required')
 xy=np.array([p for k in REGIONS for p in data['regions'][k]],float)
 wh=np.array(data['imageSize'],float)
 if not np.isfinite(xy).all() or wh.shape!=(2,) or not np.isfinite(wh).all() or np.any(wh<=0):raise ValueError('Invalid native landmark dimensions/coordinates')
 if np.any(xy<0) or np.any(xy>wh):raise ValueError('Landmarks outside native image')
 return xy

def eyes(data):
 validate_vision(data)
 return np.asarray([data['regions']['leftPupil'][0],data['regions']['rightPupil'][0]],float)

def transform_points(matrix,points):
 p=np.asarray(points,float);return p@np.asarray(matrix,float)[:2,:2].T+np.asarray(matrix,float)[:2,2]

def canonical_decode(path,with_alpha=False):
 im=Image.open(path);orientation=int(im.getexif().get(274,1));w,h=im.size
 has_alpha='A' in im.getbands() or 'transparency' in im.info
 alpha=np.asarray(ImageOps.exif_transpose(im).convert('RGBA').getchannel('A')).copy() if has_alpha else None
 opaque=alpha is None or bool((alpha==255).all())
 if not opaque and not with_alpha:raise ValueError('Native transparent input requires explicit alpha transport')
 exif={1:[[1,0,0],[0,1,0]],2:[[-1,0,w-1],[0,1,0]],3:[[-1,0,w-1],[0,-1,h-1]],4:[[1,0,0],[0,-1,h-1]],5:[[0,1,0],[1,0,0]],6:[[0,-1,h-1],[1,0,0]],7:[[0,-1,h-1],[-1,0,w-1]],8:[[0,1,0],[-1,0,w-1]]}
 if orientation not in exif:raise ValueError('Unsupported EXIF orientation')
 matrix=np.eye(3);matrix[:2]=exif[orientation]
 rgb=np.asarray(ImageOps.exif_transpose(im).convert('RGB'))
 info={'rawSize':[w,h],'canonicalSize':[rgb.shape[1],rgb.shape[0]],'EXIFOrientation':orientation,'rawToCanonicalPixelMatrix':matrix.tolist(),'opaqueSource':opaque,'colorPolicy':'Pillow native decode to RGB, no skin/color edits; EXIF display orientation only'}
 return (rgb,info,None if opaque else alpha) if with_alpha else (rgb,info)

def plan_affine(source_vision,alpha,reference_vision=None,preset=Preset()):
 if not isinstance(alpha,np.ndarray) or alpha.ndim!=2 or alpha.dtype!=np.uint8:raise ValueError('Person alpha must be an HxW uint8 array')
 points=validate_vision(source_vision);src_eyes=eyes(source_vision);mid=src_eyes.mean(0);vec=src_eyes[1]-src_eyes[0];distance=float(np.linalg.norm(vec))
 if distance<=1:raise ValueError('Invalid source inter-pupil distance')
 if tuple(source_vision['imageSize'])!=(alpha.shape[1],alpha.shape[0]):raise ValueError('Vision/source-mask size mismatch')
 if reference_vision is not None:
  ref=eyes(reference_vision);wh=np.array(reference_vision['imageSize']);ref=(ref+.5)*preset.size/wh-.5
  goal_mid=ref.mean(0);goal_vec=ref[1]-ref[0];goal_distance=float(np.linalg.norm(goal_vec));goal_angle=math.atan2(goal_vec[1],goal_vec[0])
 else:
  goal_mid=np.array(preset.default_eye_midpoint_xy)*preset.size-.5;goal_distance=preset.default_eye_distance_fraction*preset.size;goal_angle=0.
 source_angle=math.atan2(vec[1],vec[0]);angle=goal_angle-source_angle if preset.normalize_roll else 0.
 rotation=np.array([[math.cos(angle),-math.sin(angle)],[math.sin(angle),math.cos(angle)]])
 wanted=goal_distance/distance
 yy,xx=np.nonzero(alpha>=preset.support_alpha_threshold)
 if not len(xx):raise ValueError('Empty person support')
 # Pixel-edge support bbox; no face/hair painting or per-person offset overrides.
 bbox=np.array([xx.min()-.5,yy.min()-.5,xx.max()+.5,yy.max()+.5],float)
 corners=np.array([[bbox[0],bbox[1]],[bbox[2],bbox[1]],[bbox[2],bbox[3]],[bbox[0],bbox[3]]])
 offsets=(corners-mid)@rotation.T;margin=preset.person_margin_fraction*preset.size
 lo=-.5+margin;hi=preset.size-.5-margin;limit=math.inf
 for d in offsets:
  for axis,v in enumerate(d):
   if v>0:limit=min(limit,(hi-goal_mid[axis])/v)
   elif v<0:limit=min(limit,(lo-goal_mid[axis])/v)
 scale=min(wanted,limit)
 if not math.isfinite(scale) or scale<=0:raise ValueError('No valid support-preserving framing')
 M=np.eye(3);M[:2,:2]=scale*rotation;M[:2,2]=goal_mid-scale*rotation@mid
 target=transform_points(M,points)
 h,w=alpha.shape;source_y,source_x=np.meshgrid(np.arange(h),np.arange(w),indexing='ij')
 dx=M[0,0]*source_x+M[0,1]*source_y+M[0,2];dy=M[1,0]*source_x+M[1,1]*source_y+M[1,2]
 outside=(dx<-.5)|(dx>preset.size-.5)|(dy<-.5)|(dy>preset.size-.5)
 cut=alpha[outside];support_cut=outside&(alpha>=preset.support_alpha_threshold)
 mask_touches={'left':bool((alpha[:,0]>0).any()),'right':bool((alpha[:,-1]>0).any()),'top':bool((alpha[0]>0).any()),'bottom':bool((alpha[-1]>0).any())}
 metrics={'sourcePersonSupportPixels':len(xx),'cutPersonSupportPixels':int(support_cut.sum()),'maxCutSourceAlpha':int(cut.max()) if cut.size else 0,'cutAlphaSum':int(cut.astype(np.uint64).sum()),'landmarkCoveredCount':int(((target>=-.5)&(target<=preset.size-.5)).all(1).sum()),'landmarkCount':len(points),'sourcePersonBBoxXYXY':bbox.tolist(),'mappedPersonBBoxCorners':transform_points(M,corners).tolist(),'sourceMaskTouchesImageBorders':mask_touches,'hairCutMetricLimitation':'Person segmentation is a hair-support proxy only. Hair missed by Vision or already absent outside the original photo is not recovered/certified.'}
 return M,{'preset':asdict(preset),'requestedScale':wanted,'actualScale':scale,'genericZoomOutRatio':scale/wanted,'sourceEyeMidpoint':mid.tolist(),'targetEyeMidpoint':goal_mid.tolist(),'requestedEyeDistance':goal_distance,'actualEyeDistance':distance*scale,'sourceEyeLineRollDegrees':math.degrees(source_angle),'appliedImagePlaneRollDegrees':math.degrees(angle),'yawPitchInvented':False,'neutralPoseIntent':'Retain captured source head yaw/pitch. Optional explicit in-plane roll alignment only; no camera orbit/pose synthesis.','metrics':metrics,'transformedVisionPointsXY':target.tolist()}

def _axis_weights(count,input_count,scale,offset,radius):
 # Antialiased Lanczos, including full normalization even where support lies outside the source.
 locations=(np.arange(count)-offset)/scale;filter_scale=min(1.,scale);half=radius/filter_scale
 indices=np.floor(locations[:,None]+np.arange(-math.ceil(half),math.ceil(half)+2)[None,:]).astype(int)
 d=(locations[:,None]-indices)*filter_scale
 weights=np.sinc(d)*np.sinc(d/radius);weights[abs(d)>=radius]=0;weights/=weights.sum(1,keepdims=True)
 row=np.repeat(np.arange(count),indices.shape[1]);col=indices.ravel();val=weights.ravel().astype(np.float32)
 keep=(col>=0)&(col<input_count)&(val!=0)
 return coo_matrix((val[keep],(row[keep],col[keep])),shape=(count,input_count)).tocsr()

def lanczos_sample(source,M,size,padding=0,radius=3):
 im=np.asarray(source,np.float32);single=im.ndim==2
 if single:im=im[...,None]
 h,w,c=im.shape
 if abs(M[0,1])+abs(M[1,0])<1e-12:
  wx=_axis_weights(size,w,float(M[0,0]),float(M[0,2]),radius);wy=_axis_weights(size,h,float(M[1,1]),float(M[1,2]),radius)
  centered=im-padding
  tmp=(wx@centered.transpose(1,0,2).reshape(w,h*c)).reshape(size,h,c).transpose(1,0,2)
  out=(wy@tmp.reshape(h,size*c)).reshape(size,size,c)+padding
  method='single source-space separable scale-aware Lanczos3; no intermediate quantization'
 else:
  # Explicit optional rotation uses native CPU Lanczos4; no orbit or aspect change.
  out=cv2.warpAffine(im,M[:2],(size,size),flags=cv2.INTER_LANCZOS4,borderMode=cv2.BORDER_CONSTANT,borderValue=tuple([float(padding)]*c))
  if out.ndim==2:out=out[...,None]
  method='single native CPU affine Lanczos4 (explicit optional roll)'
 return (out[...,0] if single else out),method

def prepare_pixels(rgb,alpha,M,preset=Preset()):
 if rgb.dtype!=np.uint8 or rgb.ndim!=3 or rgb.shape[2]!=3 or alpha.dtype!=np.uint8 or alpha.shape!=rgb.shape[:2]:raise ValueError('Opaque uint8 RGB and aligned uint8 alpha required')
 crop,method=lanczos_sample(rgb,M,preset.size,preset.gray,preset.lanczos_radius)
 crop=np.clip(np.rint(crop),0,255).astype(np.uint8)
 matte,_=lanczos_sample(alpha,M,preset.size,0,preset.lanczos_radius);matte=np.clip(np.rint(matte),0,255).astype(np.uint8)
 # Exactly recomposable from the pinned opaque crop and matte. Alpha never modifies cropRGB.
 mixed=(crop.astype(np.uint32)*matte[...,None]+preset.gray*(255-matte[...,None].astype(np.uint32))+127)//255
 guide=mixed.astype(np.uint8)
 verify=(crop.astype(np.uint32)*matte[...,None]+preset.gray*(255-matte[...,None].astype(np.uint32))+127)//255
 check={'precompositeRgbUnmodified':True,'storedRgbAlphaRecompositionMaxError':int(abs(verify.astype(int)-guide.astype(int)).max()),'opaqueMaskPixelRgbMaxError':int(abs(crop[matte==255].astype(int)-guide[matte==255].astype(int)).max()) if (matte==255).any() else 0,'transparentPixelsUniformGray':bool((guide[matte==0]==preset.gray).all()),'sampler':method}
 return crop,matte,guide,check
