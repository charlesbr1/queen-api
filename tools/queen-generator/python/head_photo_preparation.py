"""Generic head/upper-neck framing. Uses cached source alpha; never edits it."""
from dataclasses import dataclass,asdict
import math
import numpy as np
import cv2
from photo_preparation import Preset,validate_vision,eyes,transform_points

@dataclass(frozen=True)
class HeadPreset:
 size:int=1024
 gray:int=128
 significant_alpha:int=16
 weak_support_halo_ipd:float=.02
 upper_neck_below_chin_ipd:float=.5
 head_margin_fraction:float=.02
 normalize_roll:bool=False
 lanczos_radius:int=3

def plan_head_affine(source_vision,alpha,reference_vision,preset=HeadPreset()):
 points=validate_vision(source_vision)
 if alpha.dtype!=np.uint8 or alpha.ndim!=2 or tuple(source_vision['imageSize'])!=(alpha.shape[1],alpha.shape[0]):
  raise ValueError('Aligned native uint8 source alpha required')
 src_eyes=eyes(source_vision);mid=src_eyes.mean(0);vec=src_eyes[1]-src_eyes[0]
 distance=float(np.linalg.norm(vec))
 if distance<=1:raise ValueError('Invalid source inter-pupil distance')
 ref=eyes(reference_vision);wh=np.array(reference_vision['imageSize'])
 ref=(ref+.5)*preset.size/wh-.5
 requested_mid=ref.mean(0);ref_vec=ref[1]-ref[0];target_distance=float(np.linalg.norm(ref_vec))
 if target_distance<=1:raise ValueError('Invalid reference inter-pupil distance')
 source_roll=math.atan2(vec[1],vec[0])
 angle=math.atan2(ref_vec[1],ref_vec[0])-source_roll if preset.normalize_roll else 0.
 R=np.array([[math.cos(angle),-math.sin(angle)],[math.sin(angle),math.cos(angle)]])
 chin_y=float(np.asarray(source_vision['regions']['faceContour'])[:,1].max())
 full_y=chin_y+preset.upper_neck_below_chin_ipd*distance
 yy,xx=np.indices(alpha.shape)
 head_zone=yy<=full_y
 significant=alpha>=preset.significant_alpha
 head_significant=significant&head_zone
 if not head_significant.any():raise ValueError('Empty significant head/upper-neck support')
 # Retain weak wisps adjacent to significant support without letting remote alpha noise
 # or the lower body determine framing. No component is discarded from significant head.
 radius=max(1,int(math.ceil(preset.weak_support_halo_ipd*distance)))
 halo=cv2.dilate(head_significant.astype(np.uint8),cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(2*radius+1,2*radius+1)))>0
 protected=head_zone&(alpha>0)&(head_significant|halo)
 py,px=np.nonzero(protected)
 bbox=np.array([px.min()-.5,py.min()-.5,px.max()+.5,py.max()+.5])
 corners=np.array([[bbox[0],bbox[1]],[bbox[2],bbox[1]],[bbox[2],bbox[3]],[bbox[0],bbox[3]]])
 # Include face landmarks regardless of segmentation omissions.
 offsets=(np.concatenate([corners,points])-mid)@R.T
 lo=-.5+preset.head_margin_fraction*preset.size
 hi=preset.size-.5-preset.head_margin_fraction*preset.size
 requested=target_distance/distance
 # Preserve pupil distance whenever the protected head can fit. Move the eye midpoint
 # only as far as required by head bounds; never use the lower person's bbox for scale.
 extent=offsets.max(0)-offsets.min(0)
 limit=float(np.min((hi-lo)/extent))
 scale=min(requested,limit)
 if not math.isfinite(scale) or scale<=0:raise ValueError('No feasible protected-head framing')
 midpoint_lo=lo-scale*offsets.min(0);midpoint_hi=hi-scale*offsets.max(0)
 target_mid=np.clip(requested_mid,midpoint_lo,midpoint_hi)
 # With head scale fixed, move the vertical crop only if that can make any wider
 # lower-person support exit through the bottom, inside the feasible head interval.
 # Never reduce scale to retain shoulders or the full body.
 dx_trial=target_mid[0]+scale*(R[0,0]*(xx-mid[0])+R[0,1]*(yy-mid[1]))
 wide_lower=significant&((dx_trial<-.5)|(dx_trial>preset.size-.5))
 bottom_policy={'requiredEyeMidpointY':None,'headFeasibleEyeMidpointYMax':float(midpoint_hi[1]),'additionalShiftPx':0.,'satisfiableWithoutBodyZoom':True}
 if wide_lower.any():
  base_y=scale*(R[1,0]*(xx-mid[0])+R[1,1]*(yy-mid[1]))
  required_y=float(preset.size-.5-base_y[wide_lower].min()+.5*scale*np.abs(R[1]).sum()+1e-6)
  bottom_policy['requiredEyeMidpointY']=required_y
  # A cosmetic 2% bottom margin must not force a lateral shoulder cut.
  # Use only the available bottom margin, retaining a full Lanczos support
  # guard. Scale, head support and the other three margins stay unchanged.
  pixel_guard=float(preset.lanczos_radius+1)
  support_hi=preset.size-.5-pixel_guard-scale*offsets.max(0)[1]
  permitted_hi=max(float(midpoint_hi[1]),float(support_hi))
  bottom_policy['minimumBottomMarginPx']=pixel_guard
  bottom_policy['bottomMarginRelaxationPx']=max(0.,min(required_y,permitted_hi)-float(midpoint_hi[1]))
  if required_y<=permitted_hi:
   old_y=target_mid[1];target_mid[1]=max(old_y,required_y)
   bottom_policy['additionalShiftPx']=float(target_mid[1]-old_y)
  else:bottom_policy['satisfiableWithoutBodyZoom']=False
 M=np.eye(3);M[:2,:2]=scale*R;M[:2,2]=target_mid-scale*R@mid
 dx=M[0,0]*xx+M[0,1]*yy+M[0,2];dy=M[1,0]*xx+M[1,1]*yy+M[1,2]
 top=dy<-.5;bottom=dy>preset.size-.5;left=dx<-.5;right=dx>preset.size-.5
 outside=top|bottom|left|right
 # A lower corner beyond the bottom is counted as a bottom crop; lateral cuts
 # whose Y remains inside the canvas are explicitly forbidden for significant support.
 non_bottom_side=(left|right)&~bottom&~top
 metrics={}
 for name,selection in [('protectedHead',protected),('significantHead',head_significant),('significantPerson',significant),('allNonzeroPerson',alpha>0)]:
  cut=selection&outside
  metrics[name]={'sourcePixels':int(selection.sum()),'cutPixels':int(cut.sum()),'maxCutAlpha':int(alpha[cut].max()) if cut.any() else 0,
   'topCutPixels':int((selection&top).sum()),'bottomCutPixels':int((selection&bottom).sum()),
   'nonBottomLateralCutPixels':int((selection&non_bottom_side).sum()),
   'cutAlphaSum':int(alpha[cut].astype(np.uint64).sum())}
 weak_unprotected=head_zone&(alpha>0)&~protected
 weak_cut=weak_unprotected&outside
 metrics['weakHeadOutsideProtection']={'sourcePixels':int(weak_unprotected.sum()),'cutPixels':int(weak_cut.sum()),
  'maxCutAlpha':int(alpha[weak_cut].max()) if weak_cut.any() else 0,
  'p99CutAlpha':float(np.percentile(alpha[weak_cut],99)) if weak_cut.any() else 0.,
  'topCutPixels':int((weak_cut&top).sum()),'nonBottomLateralCutPixels':int((weak_cut&non_bottom_side).sum()),
  'meaning':'alpha1..15 outside near-head halo: weak/unclassified, may be noise or missed fine hair; not an anatomical certainty'}
 mapped=transform_points(M,points)
 covered=int(((mapped>=-.5)&(mapped<=preset.size-.5)).all(1).sum())
 metrics['landmarkCoveredCount']=covered;metrics['landmarkCount']=len(points)
 metrics['protectedSourceBBoxXYXY']=bbox.tolist()
 metrics['mappedProtectedBBoxCorners']=transform_points(M,corners).tolist()
 metrics['protectedLowestMappedY']=float(dy[protected].max())
 metrics['protectedMinimumCanvasMarginPx']=float(min((dx[protected]+.5).min(),(dy[protected]+.5).min(),(preset.size-.5-dx[protected]).min(),(preset.size-.5-dy[protected]).min()))
 wanted_M=np.eye(3);wanted_M[:2,:2]=requested*R;wanted_M[:2,2]=requested_mid-requested*R@mid
 metrics['protectedBBoxAtRequestedEyeScale']=transform_points(wanted_M,corners).tolist()
 gates={'protectedHeadNoCrop':metrics['protectedHead']['cutPixels']==0,
  'significantHeadNoCrop':metrics['significantHead']['cutPixels']==0,
  'significantPersonNoTopCrop':metrics['significantPerson']['topCutPixels']==0,
  'significantPersonNoLateralCropBeforeBottom':metrics['significantPerson']['nonBottomLateralCutPixels']==0,
  'landmarksCovered':covered==len(points)}
 info={'preset':asdict(preset),'supportPolicy':'Protect significant person alpha above Vision chin + .5 interpupil distance, including adjacent weak-alpha halo; crop lower person/long hair at bottom only. No mask or RGB editing.',
  'sourceEyeMidpoint':mid.tolist(),'requestedTargetEyeMidpoint':requested_mid.tolist(),'targetEyeMidpoint':target_mid.tolist(),
  'eyeMidpointShiftFromReferencePx':(target_mid-requested_mid).tolist(),'sourceEyeDistance':distance,
  'requestedEyeDistance':target_distance,'actualEyeDistance':scale*distance,
  'requestedScale':requested,'actualScale':scale,'headOnlyZoomOutRatio':scale/requested,
  'sourceChinY':chin_y,'protectedUpperNeckMaxSourceY':full_y,'weakHaloSourceRadiusPx':radius,
  'bottomOnlyCropRecenter':bottom_policy,
  'sourceEyeLineRollDegrees':math.degrees(source_roll),'appliedImagePlaneRollDegrees':math.degrees(angle),
  'fullPersonPreserved':False,'yawPitchInvented':False,
  'metrics':metrics,'gates':gates,'gatePass':all(gates.values())}
 pixel_preset=Preset(size=preset.size,gray=preset.gray,normalize_roll=preset.normalize_roll,lanczos_radius=preset.lanczos_radius)
 return M,info,protected.astype(np.uint8)*255,pixel_preset
