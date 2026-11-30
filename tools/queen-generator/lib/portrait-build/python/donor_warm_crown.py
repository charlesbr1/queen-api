"""Locate a photographed warm crown's lower contact after enamel admission.

The upper-enamel colour gate remains the admission gate. It can stop inside a
warm lower crown, so it is not by itself a root boundary. This optional fit
requires continuous bright yellow material from the admitted enamel to a
red/pink transition, confirmed by the independent inner-lip contour within
its existing two-source-pixel uncertainty. No texture is recoloured or resized.
"""
import copy
import numpy as np


def warm_contact(rgb, ys, enamel_end, boundary, independent, width, minimum_green):
    """One source column, with a resolved colour transition and no pink gap."""
    if not np.isfinite([enamel_end,boundary,independent,width,minimum_green]).all() or width <= 0:
        return None
    if abs(boundary-independent)*width > 2 or (boundary-enamel_end)*width <= 1:
        return None
    rgb=np.asarray(rgb,float);ys=np.asarray(ys,float)
    if rgb.shape != (len(ys),3) or len(ys)<4 or not np.isfinite(rgb).all() or np.any(np.diff(ys)<=0):
        raise ValueError('Ordered finite source colour samples required')
    if boundary-1/width < ys[0] or boundary+1/width > ys[-1]:
        return None
    middle=(ys>enamel_end)&(ys<boundary-1/width)
    # Yellow/brown shading has G>=B; the adjacent wet pink lip has B>G.
    # Require the entire resolved bridge, not a bright isolated reflection.
    if not middle.any() or not np.all((rgb[middle,1]>minimum_green)&(rgb[middle,1]>=rgb[middle,2])):
        return None
    difference=rgb[:,1]-rgb[:,2]
    above=float(np.interp(boundary-1/width,ys,difference))
    below=float(np.interp(boundary+1/width,ys,difference))
    if not (above>0 and below<0 and above-below>=5):
        return None
    return dict(boundaryY=float(boundary),independentY=float(independent),agreementPixels=float(abs(boundary-independent)*width),greenBlueAbove=above,greenBlueBelow=below,bridgeSamples=int(middle.sum()))


def complete_warm_lower_crown(row, original, frame, lower_curve):
    import mouth_chart as chart
    import enamel
    from lower_boundary_recovery import LOWER_INNER
    from PIL import Image
    result=copy.deepcopy(original)
    audit=dict(kind='photographed-warm-crown-contact-v1',maximumAlternatives=1,
               originalVisibleHeight=original['visibleHeight'],existingThresholdsRelaxed=False,
               enamelAdmissionUnchanged=True,incisalEdgeUnchanged=True,sourcePixelsChanged=False,
               sourceCrownResized=False,maximumHeight=.065,visualAccepted=False)
    def unchanged(reason,**extra):
        result['warmCrownBoundary']=dict(audit,status='not-applied',reason=reason,**extra)
        return result
    lm=np.asarray(row.get('landmarks',[]),float);frame=np.asarray(frame,float);curve=np.asarray(lower_curve,float)
    if lm.shape!=(478,3) or not np.isfinite(lm).all():return unchanged('independent-contour-unavailable')
    if frame.shape!=(4,) or curve.ndim!=2 or curve.shape[1]!=2 or len(curve)<2 or not np.isfinite(frame).all() or not np.isfinite(curve).all():
        raise ValueError('Finite material frame and contact curve required')
    width=float(np.linalg.norm(frame[2:]))
    if abs(width-original['sourceMouthWidth'])>1e-5:raise ValueError('Lower crown frame changed')
    independent=chart.to_local(lm[LOWER_INNER,:2]*np.asarray(row['vision']['imageSize']),frame)
    # This certificate covers the existing central enamel probe interval only.
    # Clipped/fanned corner geometry is outside that interval.
    curve=curve[(curve[:,0]>-.25)&(curve[:,0]<.25)]
    if len(curve)<2:return unchanged('incomplete-contact-contour')
    if np.any(np.diff(independent[:,0])<=0) or np.any(np.diff(curve[:,0])<0):return unchanged('folded-contact-contour')
    # Material charts repeat their clipped corners outside the mouth. Remove
    # identical repeats only; never sort or repair a folded measured contour.
    repeated=np.diff(curve[:,0])==0
    if np.any(np.diff(curve[:,1])[repeated]!=0):return unchanged('ambiguous-contact-contour')
    curve=curve[np.r_[True,~repeated]]
    if any(c[0,0]>-.18 or c[-1,0]<.18 for c in (independent,curve)):return unchanged('incomplete-contact-contour')
    xs=np.linspace(-.18,.18,73);boundaries=np.interp(xs,curve[:,0],curve[:,1]);inner=np.interp(xs,independent[:,0],independent[:,1])
    start=original['crownBoundary']['sampleYRange'][0];end=max(float(boundaries.max())+2/width,original['crownBoundary']['sampleYRange'][1])
    ys=np.linspace(start,end,max(40,int(np.ceil((end-start)*width*8))))
    xx,yy=np.meshgrid(xs,ys);image=np.asarray(Image.open(row['rgb']['path']).convert('RGB'))
    rgb=chart.remap(image,chart.to_pixels(np.stack([xx,yy],-1),frame)).astype(float)
    step=(ys[1]-ys[0])*width;minimum=max(2,int(np.ceil(.75/step)));reference=original['enamelReference']
    runs=enamel.column_runs(enamel.classify(rgb,reference),minimum)
    accepted=[]
    eligible=[(x,a,b) for x,a,b in runs if abs(ys[a]-original['incisalY'])*width<=2]
    counts={}
    for x,_,_ in eligible:counts[x]=counts.get(x,0)+1
    for x,a,b in eligible:
        if counts[x]!=1:continue
        if abs(ys[a]-original['incisalY'])*width>2:continue
        # Locate the colour contact, rather than treating the landmark's
        # ordinate as the contact. Require a unique supported crossing inside
        # BOTH independent two-pixel boundary windows.
        difference=rgb[:,x,1]-rgb[:,x,2]
        crossings=np.flatnonzero((difference[:-1]>0)&(difference[1:]<=0))
        proofs=[]
        for k in crossings:
            contact=float(ys[k]+(ys[k+1]-ys[k])*difference[k]/(difference[k]-difference[k+1]))
            if abs(contact-boundaries[x])*width>2:continue
            proof=warm_contact(rgb[:,x],ys,ys[b],contact,inner[x],width,max(60,reference['green']*.30))
            if proof is not None:proofs.append(proof)
        if len(proofs)==1:
            proof=proofs[0];accepted.append(dict(column=x,incisalY=float(ys[a]),colourEndY=float(ys[b]),height=float(proof['boundaryY']-ys[a]),materialBoundaryY=float(boundaries[x]),**proof))
    if len(accepted)<len(xs)*.5:return unchanged('insufficient-independent-warm-contacts',acceptedColumns=len(accepted),columns=len(xs),contacts=accepted)
    measured=float(np.median([p['height'] for p in accepted]));height=min(measured,.065)
    if (height-original['visibleHeight'])*width<1:return unchanged('no-resolved-additional-crown',measuredHeight=measured)
    if height*width<2.5:return unchanged('existing-source-height-gate-refused')
    result['visibleHeight']=height
    result['warmCrownBoundary']=dict(audit,status='measured',acceptedColumns=len(accepted),columns=len(xs),contacts=accepted,measuredHeight=measured,retainedHeight=height)
    return result
