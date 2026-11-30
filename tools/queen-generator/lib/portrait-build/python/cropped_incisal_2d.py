"""Measure a real oral crop in the parent pixel-centre coordinate system.

The historical square-photo algorithms remain byte-identical for their sealed
source catalogs. This explicit crop method shares their POLICY and direct RGB
sampler; parity tests cover the unchanged contrast and qualification decisions.
No parent image is synthesized, resized or sampled.
"""
import numpy as np
from scipy.ndimage import median_filter
from lower_incisal_2d import POLICY, sample


def _measure_directional_edge(rgb,annotation,*,direction,kind,point_definition,pixel_map):
 if direction not in ('positive','negative'):raise ValueError('Explicit incisal contrast direction required')
 if rgb.ndim!=3 or rgb.shape[2]!=3 or rgb.dtype!=np.uint8 or pixel_map is None:raise ValueError('Native cropped RGB8 and explicit pixel map required')
 side=pixel_map.parent_size[0]
 if list(rgb.shape[:2][::-1])!=pixel_map.size.tolist():raise ValueError('Crop measurement pixel dimensions differ')
 def pixels(xy):
  mapped=pixel_map.crop(xy);pixel_map.require_sample_centres(mapped)
  return sample(rgb,mapped)
 x0,x1=annotation['xRange'];y0,y1=annotation['yRange'];left,right=annotation['probeX'];gap=annotation['interincisalGapX']
 if not all(np.isfinite([x0,x1,y0,y1,left,right,*gap])) or not 0<x0<left<gap[0]<gap[1]<right<x1<side-1 or not 1<y0<y1<side-2:raise ValueError('Explicit bounded anatomical region/probes required')
 xs=np.arange(x0,x1+.01,1.);ys=np.arange(y0,y1+.001,POLICY['verticalStepNative']);xx,yy=np.meshgrid(xs,ys);half=POLICY['contrastHalfSpanNative'];above=pixels(np.stack([xx,yy-half],-1));below=pixels(np.stack([xx,yy+half],-1));scale=side/768
 score=((below-above)@np.array([.2126,.7152,.0722]))*scale/(2*half)
 if direction=='negative':score=-score
 raw_score=score.copy();score=median_filter(score,size=(1,5),mode='nearest');choices=score.argmax(0);best=score[choices,np.arange(len(xs))];edge=ys[choices]
 evidence=[]
 for i,x in enumerate(xs):
  competitors=score[np.abs(ys-edge[i])>=POLICY['competingPeakSeparationNative'],i];second=float(competitors.max()) if len(competitors) else 0
  at_boundary=choices[i] in [0,len(ys)-1];contrast=best[i]>=POLICY['minimumContrastPerReferencePixel'] and raw_score[choices[i],i]>=POLICY['minimumContrastPerReferencePixel'];ambiguous=second>=best[i]*POLICY['maximumCompetingPeakRatio'];inside_gap=gap[0]<=x<=gap[1]
  evidence.append(dict(x=float(x),y=float(edge[i]),contrastPerReferencePixel=float(best[i]),directPixelContrastPerReferencePixel=float(raw_score[choices[i],i]),secondPeakContrast=second,
   competingPeakRatio=second/max(float(best[i]),1e-12),searchBoundary=bool(at_boundary),insideAnnotatedInterincisalGap=bool(inside_gap),
   admitted=bool(contrast and not ambiguous and not at_boundary),aboveRGB=above[choices[i],i].tolist(),belowRGB=below[choices[i],i].tolist()))
 central=[p for p in evidence if left-POLICY['probeNeighbourhoodNative']<=p['x']<=right+POLICY['probeNeighbourhoodNative']]
 outside=[p for p in central if not p['insideAnnotatedInterincisalGap']];coverage=sum(p['admitted']for p in outside)/len(outside)
 jumps=[dict(x=[a['x'],b['x']],distance=abs(a['y']-b['y']))for a,b in zip(central,central[1:])if a['admitted']and b['admitted']and not a['insideAnnotatedInterincisalGap']and not b['insideAnnotatedInterincisalGap']]
 max_jump=max((j['distance']for j in jumps),default=None);run=max_run=0
 for p in central:
  if p['insideAnnotatedInterincisalGap']or p['admitted']:run=0
  else:run+=1;max_run=max(max_run,run)
 probes=[]
 for x in [left,right]:
  hits=[p for p in evidence if abs(p['x']-x)<=POLICY['probeNeighbourhoodNative']];exact=next((p for p in hits if abs(p['x']-x)<1e-9),None)
  valid=exact is not None and exact['admitted']and all(p['admitted']for p in hits)
  probes.append(dict(x=x,point=[x,exact['y']]if exact else None,admitted=bool(valid),neighbours=hits))
 failures=[]
 if coverage<POLICY['minimumCoverage']:failures.append('insufficient-visible-edge-coverage')
 if max_jump is None or max_jump>POLICY['maximumNeighbourJumpNative']:failures.append('discontinuous-edge')
 if max_run>POLICY['maximumUnresolvedRunNative']:failures.append('unresolved-edge-span')
 if not all(p['admitted']for p in probes):failures.append('central-probe-not-independently-resolved')
 point=np.mean([p['point']for p in probes],axis=0).tolist()if not failures else None
 return dict(kind=kind,policy=POLICY,annotation=annotation,
  nativeSize=list(rgb.shape[:2][::-1]),curve=evidence,probes=probes,
  qualificationScope=dict(kind='central-incisor-datum-support-v1',xRange=[left-POLICY['probeNeighbourhoodNative'],right+POLICY['probeNeighbourhoodNative']],contextOnlyOutside=True),
  contextMaximumNeighbourJumpNative=max(abs(a['y']-b['y'])for a,b in zip(evidence,evidence[1:])),edgeCoverage=coverage,maximumNeighbourJumpNative=max_jump,
  maximumUnresolvedRunNative=max_run,qualifiedNumerically=not failures,failures=failures,
  point=point,pointDefinition=point_definition,
  uncertaintyNativePixels=dict(annotationX=1.,edgeSamplingY=.75+POLICY['verticalStepNative']/2),
  oldCrownGateRequalified=False,visualAccepted=False)


def measure(rgb, annotation, *, pixel_map):
    result = _measure_directional_edge(
        rgb, annotation, direction='negative', pixel_map=pixel_map,
        kind='native-upper-central-incisal-edge-candidate-v1',
        point_definition='Midpoint of the two directly sampled incisal edge points flanking the annotated upper central-incisor junction; a declared geometric datum, not a photographed midpoint pixel.')
    result['contrastDirection'] = 'negative'
    result['contrastMagnitudeDefinition'] = 'Negative luminance slope per reference pixel; aboveRGB and belowRGB retain native colour.'
    if pixel_map is not None:
        result['coordinateConvention'] = 'parent-native-pixel-centres; direct generated-crop sampling'
        result['parentSize'] = pixel_map.parent_size.tolist()
        result['parentRectangle'] = pixel_map.rectangle.tolist()
    return result
