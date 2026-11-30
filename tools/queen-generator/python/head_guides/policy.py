"""Portable portrait-independent guide motion policy; only neutral target data inputs."""
import numpy as np

def anatomical_motion_mask(neutral_target_xy,neutral_face_contour_xy,size=1024,padding_fraction=.02):
 xy=np.asarray(neutral_target_xy,np.float64);contour=np.asarray(neutral_face_contour_xy,np.float64)
 if xy.ndim!=2 or xy.shape[1]!=2 or contour.ndim!=2 or contour.shape[1]!=2 or len(contour)<3 or not np.isfinite(xy).all() or not np.isfinite(contour).all():raise ValueError('Finite neutral target XY/face contour required')
 chin=float(contour[:,1].max());full=chin+padding_fraction*size;zero=size-.5
 if not 0<=full<zero:raise ValueError('No valid chin-to-canvas transition; no personal override/clipping')
 t=np.clip((xy[:,1]-full)/(zero-full),0,1);mask=1-t*t*(3-2*t)
 return mask,{'neutralChinY':chin,'fullY':full,'zeroY':zero,'paddingFraction':padding_fraction,'size':size,'formula':'fullY=max(neutralVisionFaceContourY)+paddingFraction*size; zeroY=size-.5; 1-smoothstep((neutralY-fullY)/(zeroY-fullY))','runtimeBodyPolicy':False,'exactBodyFixationClaimed':False}
