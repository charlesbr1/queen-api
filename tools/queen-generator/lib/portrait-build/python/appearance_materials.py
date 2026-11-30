"""Native lateral face/hair materials in a shared frontal coordinate chart."""
import numpy as np
import cv2
from scipy.interpolate import LinearNDInterpolator
from scipy.ndimage import gaussian_filter1d, distance_transform_edt
from scipy.spatial import Delaunay, cKDTree
from PIL import Image


def smooth(a,b,x):
    t=np.clip((x-a)/(b-a),0,1)
    return t*t*(3-2*t)


def remap(a,uv):
    return cv2.remap(a.astype(np.float32),uv[...,0].astype(np.float32),uv[...,1].astype(np.float32),cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE)


def basis(m,g):
    ref=np.array(g['reference']).reshape(-1,2)
    target=np.array(g['target']).reshape(5,-1,2)
    rows=[]
    for yaw,pitch in m['calibration']['nativeRelativeYawPitch']:
        a,b=np.deg2rad([-yaw,pitch])
        rows.extend([[np.cos(a)-1,0,np.sin(a)],[np.sin(b)*np.sin(a),np.cos(b)-1,-np.sin(b)*np.cos(a)]])
    xyz=np.linalg.lstsq(rows,(target-ref).transpose(0,2,1).reshape(10,-1),rcond=None)[0].T
    return xyz


def volume_basis(m,g):
    xyz=basis(m,g)
    for i,v in m['motionRig']['surfaceDepth']['entries']:xyz[i,2]+=v
    xyz[:,2]*=m['motionRig']['surfaceDepth']['gain']
    return xyz


def hair_chart_confidence(uv, observed_hair):
    """Only transfer a locally observable, nonfolded photographic patch.

    A radial chart is an initial alignment, not evidence that a hidden braid
    has a correspondence. Nearest-hair extrapolation otherwise turns one
    edge pixel into a long stripe. Bound both principal sampling scales;
    determinant alone misses area-preserving but very anisotropic stretches.
    """
    h, w = observed_hair.shape
    finite = np.isfinite(uv).all(axis=2)
    coords = np.where(finite[:, :, None], uv, -1).astype(np.float32)
    interior = cv2.distanceTransform(observed_hair.astype(np.uint8), cv2.DIST_L2, 5)
    source_distance = cv2.remap(interior, coords[:, :, 0], coords[:, :, 1],
                               cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT)
    dy, dx = np.gradient(coords, axis=(0, 1))
    determinant = dx[:, :, 0]*dy[:, :, 1] - dx[:, :, 1]*dy[:, :, 0]
    trace = np.sum(dx*dx + dy*dy, axis=2)
    discriminant = np.sqrt(np.maximum(0, trace*trace - 4*determinant*determinant))
    largest = np.sqrt(np.maximum(0, (trace + discriminant)/2))
    smallest = np.sqrt(np.maximum(0, (trace - discriminant)/2))
    domain = finite & (coords[:, :, 0] >= 1) & (coords[:, :, 0] < w-2)
    domain &= (coords[:, :, 1] >= 1) & (coords[:, :, 1] < h-2)
    supported = domain & (source_distance >= 1) & (determinant > 0)
    supported &= (smallest > .4) & (largest < 2.5)
    # Fade inside the trustworthy region: no blur may reintroduce rejected
    # pixels from skin, background, folds or an occluded hair boundary.
    border = cv2.distanceTransform(supported.astype(np.uint8), cv2.DIST_L2, 5)
    return smooth(0, 4, border)*smooth(0, 3, source_distance)


def hair_photographic_confidence(reference_rgb, registered_rgb):
    """Reject double strands even when an angular UV chart is nonfolded.

    A well-conditioned radial chart does not establish correspondence between
    individual photographed locks. Compare their local high-frequency structure
    before transferring colour; a change of exposure alone remains admissible.
    Rejected pixels retain the original photograph, never a blurred replacement.
    """
    if (reference_rgb.shape != registered_rgb.shape or reference_rgb.ndim != 3 or
            reference_rgb.shape[2] != 3 or min(reference_rgb.shape[:2]) < 16 or
            not np.isfinite(reference_rgb).all() or not np.isfinite(registered_rgb).all()):
        raise ValueError('Aligned finite hair photographs required')
    gray = [cv2.cvtColor(np.asarray(rgb, np.float32), cv2.COLOR_RGB2GRAY)
            for rgb in (reference_rgb, registered_rgb)]
    detail = [image-cv2.GaussianBlur(image, (0, 0), 3) for image in gray]
    means = [cv2.GaussianBlur(image, (0, 0), 4) for image in detail]
    variances = [np.maximum(0, cv2.GaussianBlur(image*image, (0, 0), 4)-mean*mean)
                 for image, mean in zip(detail, means)]
    covariance = cv2.GaussianBlur(detail[0]*detail[1], (0, 0), 4)-means[0]*means[1]
    correlation = covariance/np.maximum(np.sqrt(variances[0]*variances[1]), 1e-8)
    visible_detail = np.minimum(variances[0], variances[1])
    # Flat or contradictory patches cannot prove strand correspondence. Both
    # gates only remove existing angular support; neither adds photographic RGB.
    return smooth(.40, .85, correlation)*smooth(1, 9, visible_detail)


def hair(m,g,photos,labels):
    ref=np.array(g['reference']).reshape(-1,2)
    source=np.array(g['source']).reshape(5,-1,2)
    tri=np.array(g['indices']).reshape(-1,3)
    lm=np.array(m['motionRig']['landmarks'])
    frontal=photos[0]
    yy,xx=np.mgrid[:768,:768].astype(np.float32);grid=np.stack([xx,yy],-1)
    def at(a):return remap(a,(ref*768).reshape(-1,1,2)).reshape(len(ref),-1)
    hair_mask=(labels[0]==17).astype(np.uint8)
    skin=cv2.dilate(((labels[0]>0)&(labels[0]!=17)).astype(np.uint8),np.ones((3,3),np.uint8))
    # Protect triangles that cross skin even when all three vertices lie in
    # hair. Sampling only vertices misses the thin temple and ear boundaries.
    protected_mask=np.zeros(len(ref),bool)
    for ids in tri:
        p=ref[ids]*768
        lo=np.maximum(0,np.floor(p.min(0)).astype(int)-1)
        hi=np.minimum(768,np.ceil(p.max(0)).astype(int)+2)
        if (hi<=lo).any():continue
        roi=skin[lo[1]:hi[1],lo[0]:hi[0]]
        if not roi.any():continue
        mask=np.zeros_like(roi)
        cv2.fillConvexPoly(mask,np.rint(p-lo).astype(np.int32),1)
        if (roi&mask).any():protected_mask[ids]=True
    protected=np.flatnonzero(protected_mask)
    if not len(protected):raise ValueError('No protected facial support')
    centre=lm[[1,4,6,168],:2].mean(0)*768
    angles=np.linspace(-np.pi,np.pi,1024,endpoint=False)
    def strips(k,c):
        seg=labels[k];rgb=photos[k][:,:,:3]
        bg=np.median(rgb[:40,:40],axis=(0,1))
        foreground=np.linalg.norm(rgb.astype(float)-bg,axis=-1)>28
        if k==0:foreground=frontal[:,:,3]>150
        foreground=cv2.morphologyEx(foreground.astype(np.uint8),cv2.MORPH_CLOSE,np.ones((9,9),np.uint8))
        face=cv2.morphologyEx(((seg>0)&(seg!=17)).astype(np.uint8),cv2.MORPH_CLOSE,np.ones((15,15),np.uint8))
        rr=np.arange(0,680,dtype=np.float32)
        rays=c+np.stack([np.cos(angles),np.sin(angles)],-1)[:,None,:]*rr[None,:,None]
        f=remap(face,rays)>.5;p=remap(foreground,rays)>.5
        inside=(rays[:,:,0]>=0)&(rays[:,:,0]<768)&(rays[:,:,1]>=0)&(rays[:,:,1]<768)
        inner=gaussian_filter1d(np.max(np.where(f&inside,rr,0),axis=1),3,mode='wrap')
        outer=gaussian_filter1d(np.max(np.where(p&inside,rr,0),axis=1),5,mode='wrap')
        return inner,np.maximum(outer,inner+8),rgb,seg,bg
    def sample_curve(v,theta):
        t=(theta+np.pi)/(2*np.pi)*len(v);i=np.floor(t).astype(int);f=t-i
        return v[i%len(v)]*(1-f)+v[(i+1)%len(v)]*f
    inner0,outer0,rgb0,_,_=strips(0,centre)
    theta=np.arctan2(yy-centre[1],xx-centre[0]);radius=np.hypot(xx-centre[0],yy-centre[1])
    ir=sample_curve(inner0,theta);orr=sample_curve(outer0,theta)
    radial=(radius-ir)/np.maximum(orr-ir,8)
    distance=cv2.distanceTransform(hair_mask,cv2.DIST_L2,5)
    inside=cv2.distanceTransform((frontal[:,:,3]>240).astype(np.uint8),cv2.DIST_L2,5)
    mask=smooth(1,10,distance)*(1-smooth(590,730,yy))*smooth(1,10,inside)
    # Keep the calibrated near-neck curtain attached to its frontal material.
    mask*=1-smooth(480,570,yy)*smooth(centre[0],centre[0]+70,xx)*(1-smooth(.25,.65,radial))
    dist=cKDTree(ref[protected]*768).query(ref*768)[0]
    support=at(cv2.GaussianBlur(hair_mask.astype(np.float32),(0,0),12)).ravel()*smooth(0,50,dist)
    support*=(1-smooth(570,730,ref[:,1]*768))*smooth(0,35,ref[:,0]*768)*(1-smooth(733,768,ref[:,0]*768))*smooth(0,35,ref[:,1]*768)
    support[protected]=0
    face_distance=np.min(np.linalg.norm(ref[:,None]-lm[None,:468,:2],axis=-1),axis=1)
    ids=np.flatnonzero(face_distance<.0008)
    if len(ids)<20:raise ValueError('Too few anatomical sites for lateral hair alignment')
    base=basis(m,g);volume=volume_basis(m,g);materials=[];deltas=[]
    for k in [1,3]:
        centre_k=LinearNDInterpolator(ref*768,source[k]*768)(centre)
        ik,ok,rgb,seg,bg=strips(k,centre_k)
        nr=sample_curve(ik,theta)+np.clip(radial,-.3,1.1)*(sample_curve(ok,theta)-sample_curve(ik,theta))
        uv=centre_k+np.stack([np.cos(theta),np.sin(theta)],-1)*nr[:,:,None]
        valid=(cv2.distanceTransform((seg==17).astype(np.uint8),cv2.DIST_L2,5)>2)&(np.linalg.norm(rgb.astype(float)-bg,axis=-1)>65)
        if valid.sum()<128:raise ValueError('Insufficient observed hair for native registration')
        _,near=distance_transform_edt(~valid,return_indices=True)
        warped=remap(rgb[near[0],near[1]],uv)
        dis=cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM);dis.setFinestScale(1)
        source_gray=cv2.GaussianBlur(cv2.cvtColor(rgb0,cv2.COLOR_RGB2GRAY),(0,0),1.5)
        dest_gray=cv2.GaussianBlur(cv2.cvtColor(np.uint8(np.clip(warped,0,255)),cv2.COLOR_RGB2GRAY),(0,0),1.5)
        flow=cv2.GaussianBlur(dis.calc(source_gray,dest_gray,None),(0,0),4)
        flow*=np.minimum(1,18/np.maximum(np.linalg.norm(flow,axis=-1),1e-6))[:,:,None]
        flow_uv=grid+flow*(smooth(4,22,distance)*mask)[:,:,None]*.8
        chart=remap(uv,flow_uv)
        confidence=hair_chart_confidence(chart,valid)
        # The extrapolated image only helps the optical-flow initializer.
        # Transfer actual observed pixels, once, with their own support.
        warped=remap(rgb,chart)
        confidence*=hair_photographic_confidence(rgb0,warped)
        correction=np.clip(cv2.GaussianBlur(rgb0.astype(np.float32),(0,0),24)-cv2.GaussianBlur(warped,(0,0),24),-22,22)
        materials.append(np.dstack([np.uint8(np.rint(np.clip(warped+correction*.65,0,255))),np.uint8(np.rint(mask*confidence*255))]))
        a=np.deg2rad(-m['calibration']['nativeRelativeYawPitch'][k][0]);projected=ref.copy()
        projected[:,0]+=(np.cos(a)-1)*base[:,0]+np.sin(a)*volume[:,2]
        native=source[k];A=np.c_[native[ids,0],-native[ids,1],np.ones(len(ids)),np.zeros(len(ids))];B=np.c_[native[ids,1],native[ids,0],np.zeros(len(ids)),np.ones(len(ids))]
        s,c,tx,ty=np.linalg.lstsq(np.r_[A,B],np.r_[projected[ids,0],projected[ids,1]],rcond=None)[0]
        aligned=(at(uv)/768)@np.array([[s,c],[-c,s]])+[tx,ty]
        delta=(aligned-projected)*support[:,None];delta[:,1]*=.45
        delta*=np.minimum(1,45/np.maximum(np.linalg.norm(delta*768,axis=1),1e-9))[:,None];delta[protected]=0
        deltas.append(delta)
    angles=-np.deg2rad([m['calibration']['nativeRelativeYawPitch'][k][0] for k in [1,3]])
    matrix=np.c_[np.cos(angles)-1,np.sin(angles)]
    fit=np.linalg.solve(matrix.T@matrix+np.diag([.003,.0005]),matrix.T@(np.array(deltas)[:,:,0]*.6)).T
    fit[:,0]=np.clip(fit[:,0],-.20,.20);fit[:,1]=np.clip(fit[:,1],-.13,.13);fit[protected]=0
    return materials,fit,protected


def supported_hair_colour(photo, angular):
    """Angular alpha is registration confidence, not disposable coverage.

    Hidden RGB in a registered material can sample the studio background.
    The cleaned frontal photograph remains authoritative outside its support.
    """
    weight = angular[:, :, 3:4].astype(float) / 255
    return np.uint8(np.rint(photo[:, :, :3] * (1-weight) + angular[:, :, :3] * weight))


def rear_hair_alpha(native_alpha, labels):
    """Limit the displaced shell to observed hair, never copied anatomy.

    Labels are coarse at the fixed 768-pixel material resolution. Preserve
    photographic strands in the unknown background immediately around hair:
    full support through 1.5 pixels, fading to zero at 6 pixels. Extending the
    entire unknown class would also retain misclassified shoulders. Known
    nonhair classes are excluded, with a 3-pixel fade on the retained side.
    No coverage or colour is invented; native alpha remains an upper bound.
    """
    if (native_alpha.dtype != np.uint8 or native_alpha.ndim != 2 or
            labels.dtype != np.uint8 or labels.shape != native_alpha.shape or
            np.any(labels > 18)):
        raise ValueError('Aligned uint8 native alpha and semantic labels required')
    nonhair = (labels > 0) & (labels != 17)
    away = cv2.distanceTransform((labels != 17).astype(np.uint8), cv2.DIST_L2, 5)
    inside = cv2.distanceTransform((~nonhair).astype(np.uint8), cv2.DIST_L2, 5)
    support = smooth(0, 3, inside) * (1-smooth(1.5, 6, away))
    return np.uint8(np.rint(native_alpha.astype(float) * support))


def hair_volume(m,g,photos,labels,materials,*,rear_photo):
    if (not isinstance(rear_photo, np.ndarray) or rear_photo.dtype != np.uint8 or
            rear_photo.shape != photos[0].shape or rear_photo.ndim != 3 or
            rear_photo.shape[2] != 4 or np.any(rear_photo[:, :, 3] > photos[0][:, :, 3])):
        raise ValueError('Aligned separated RGBA rear master without added coverage required')
    ref=np.array(g['reference']).reshape(-1,2);lm=np.array(m['motionRig']['landmarks'])
    photo=photos[0];yy,xx=np.mgrid[:768,:768].astype(np.float32)
    alpha=np.uint8(np.rint(rear_photo[:,:,3].astype(float)*(1-smooth(540,735,yy))))
    alpha=rear_hair_alpha(alpha,labels[0])
    media=[np.dstack([supported_hair_colour(rear_photo,p),alpha]) for p in materials]
    cx=float(lm[[234,454],0].mean());radial=np.clip(abs(ref[:,0]-cx)/.45,0,1)
    shape=(.45+.55*np.sqrt(1-radial**2))*smooth(.07,.27,ref[:,1])*(1-smooth(.68,.97,ref[:,1]))
    shape*=smooth(0,.035,ref[:,0])*(1-smooth(.965,1,ref[:,0]))*smooth(0,.035,ref[:,1])
    depth=shape*145/768*(1-.10*smooth(220,430,ref[:,1]*768))*(1-.35*smooth(220,440,ref[:,1]*768))
    hair=(labels[0]==17).astype(np.uint8);skin=((labels[0]>0)&(labels[0]!=17)&(yy<600)).astype(np.uint8)
    inside=cv2.distanceTransform((photo[:,:,3]>240).astype(np.uint8),cv2.DIST_L2,5)
    near_skin=distance_transform_edt(1-skin)
    seam=(1-smooth(3,48,inside))*smooth(15,45,near_skin)*cv2.dilate(hair,np.ones((15,15),np.uint8))*smooth(65,150,yy)*(1-smooth(510,665,yy))
    rim=np.dstack([np.uint8(np.rint(seam*255))]*3+[np.full_like(hair,255)])
    opaque=(hair>0)&(photo[:,:,3]>245)
    interior=cv2.distanceTransform(opaque.astype(np.uint8),cv2.DIST_L2,5)
    confidence=smooth(2,18,interior)
    support=smooth(28,60,near_skin)*smooth(170,220,yy)*(1-smooth(565,710,yy))
    fiber=np.dstack([np.uint8(np.rint(confidence*255)),np.uint8(np.rint(support*255)),np.zeros_like(hair),np.full_like(hair,255)])
    return media,depth,rim,fiber


def face(m,g,photos,labels,observations):
    lm=np.array(m['motionRig']['landmarks'])*768;p=lm[:468,:2]
    yy,xx=np.mgrid[:768,:768].astype(np.float32);grid=np.stack([xx,yy],-1)
    mask=smooth(1,24,cv2.distanceTransform(np.isin(labels[0],[1,2,3,10]).astype(np.uint8),cv2.DIST_L2,5))
    for center,scale in [(lm[468,:2],(64,39)),(lm[473,:2],(64,39))]:
        mask*=smooth(.95,1.35,np.hypot((xx-center[0])/scale[0],(yy-center[1])/scale[1]))
    center=lm[[13,14],:2].mean(0);mask*=smooth(.95,1.35,np.hypot((xx-center[0])/88,(yy-center[1])/45))
    mesh=Delaunay(p);tri=mesh.simplices;simplex=mesh.find_simplex(grid);inside=simplex>=0
    def area(q):
        a=q[tri[:,1]]-q[tri[:,0]];b=q[tri[:,2]]-q[tri[:,0]]
        return a[:,0]*b[:,1]-a[:,1]*b[:,0]
    materials=[]
    for k in [1,3]:
        q=np.array(observations[k]['landmarks'])[:468,:2]*768
        uv=LinearNDInterpolator(p,q)(grid).astype(np.float32);valid_domain=np.isfinite(uv).all(axis=2);uv=np.nan_to_num(uv)
        warped=remap(photos[k][:,:,:3],uv)
        valid=remap(np.isin(labels[k],[1,2,3,10]).astype(np.float32),uv)
        support=mask*smooth(0,28,cv2.distanceTransform(valid_domain.astype(np.uint8),cv2.DIST_L2,5))*smooth(0,10,cv2.distanceTransform((valid>.99).astype(np.uint8),cv2.DIST_L2,5))
        support*=smooth(-10,38,(1 if k==1 else -1)*(xx-lm[1,0]))
        nose=1-smooth(.50,1,np.hypot((xx-lm[1,0])/45,(yy-(lm[1,1]-24))/75))
        support=np.maximum(support,mask*nose*.72*smooth(0,12,cv2.distanceTransform(((valid>.99)&valid_domain).astype(np.uint8),cv2.DIST_L2,5)))
        ratio=area(q)/area(p);ratio/=np.median(ratio[(ratio>.3)&(ratio<3)])
        visibility=cv2.GaussianBlur(np.where(inside,smooth(.12,.48,ratio[np.maximum(0,simplex)]),0).astype(np.float32),(0,0),2)
        support*=visibility
        correction=np.clip(cv2.GaussianBlur(photos[0][:,:,:3].astype(np.float32),(0,0),36)-cv2.GaussianBlur(warped,(0,0),36),-36,36)*.55
        materials.append(np.dstack([np.uint8(np.rint(np.clip(warped+correction,0,255))),np.uint8(np.rint(support*255))]))
    ref=np.array(g['reference']).reshape(-1,2);z=-volume_basis(m,g)[:,2]*768
    depth=np.nan_to_num(LinearNDInterpolator(ref*768,z)(xx,yy)).astype(np.float32)
    dy,dx=np.gradient(cv2.GaussianBlur(depth,(0,0),9));normal=np.dstack([-dx,dy,np.ones_like(dx)]);normal/=np.linalg.norm(normal,axis=2,keepdims=True)
    light=np.array([-.32,.46,1.]);light/=np.linalg.norm(light);neutral=.72+.28*np.maximum(0,normal@light)
    mask*=smooth(30,65,np.hypot(xx-lm[1,0],(yy-lm[1,1])*.8))*(1-smooth(615,665,yy))
    photo=photos[0][:,:,:3].astype(float)/255;gain=.6
    for i,yaw in enumerate([-16,16]):
        a=np.deg2rad(-yaw);ca,sa=np.cos(a),np.sin(a);posed=normal.copy()
        posed[:,:,0]=ca*normal[:,:,0]-sa*normal[:,:,2];posed[:,:,2]=sa*normal[:,:,0]+ca*normal[:,:,2]
        ratio=1+(np.clip((.72+.28*np.maximum(0,posed@light))/neutral,.92,1.08)-1)*mask*.85
        old=materials[i].astype(float)/255;original=photo*(1-old[:,:,3:]*gain)+old[:,:,:3]*old[:,:,3:]*gain
        desired=np.clip(original**2.2*ratio[:,:,None],0,1)**(1/2.2);alpha=np.maximum(old[:,:,3],mask)
        color=np.clip(photo+(desired-photo)/np.maximum(alpha[:,:,None]*gain,1e-8),0,1)
        result=np.uint8(np.rint(np.dstack([color,alpha])*255));result[mask==0]=materials[i][mask==0];materials[i]=result
    return materials


def temple_contact(m,g,photo,labels,materials):
    """Keep the observed temple lock on one attached surface, with a soft contact."""
    ref=np.array(g['reference']).reshape(-1,2);lm=np.array(m['motionRig']['landmarks']);tri=np.array(g['indices']).reshape(-1,3)
    yy,xx=np.mgrid[:768,:768].astype(np.float32)
    hair=(labels==17).astype(np.uint8);skin=((labels>0)&(labels!=17)&(yy<600)).astype(np.uint8)
    def at(a):return remap(a,(ref*768).reshape(-1,1,2)).ravel()
    is_skin=at(skin)>.01;protected=np.unique(tri[np.any(is_skin[tri],axis=1)])
    protected_distance=cKDTree(ref[protected]*768).query(ref*768)[0]
    gain=m['motionRig']['surfaceDepth']['gain'];z=volume_basis(m,g)[:,2]
    zfield=np.nan_to_num(LinearNDInterpolator(ref*768,z)(xx,yy)).astype(np.float32)
    face=(labels==1)&(xx<lm[1,0]*768)&(yy>190)&(yy<520)
    dist,nearest=distance_transform_edt(~face,return_indices=True)
    local=cv2.distanceTransform(hair,cv2.DIST_L2,5)
    inside=cv2.distanceTransform((photo[:,:,3]>240).astype(np.uint8),cv2.DIST_L2,5)
    support=smooth(2,24,local)*(1-smooth(42,108,dist))*smooth(175,235,yy)*(1-smooth(455,565,yy))*(1-smooth(320,350,xx))*smooth(25,65,inside)
    desired=cv2.GaussianBlur(zfield[nearest[0],nearest[1]],(0,0),8)-8/768
    delta=np.clip(desired-zfield,-65/768,0)*support
    field=at(delta)*smooth(0,54,protected_distance)*.6;field[protected]=0
    z+=field
    zfield=np.nan_to_num(LinearNDInterpolator(ref*768,z)(xx,yy)).astype(np.float32)
    low=cv2.GaussianBlur(zfield,(0,0),18)
    support=smooth(195,240,yy)*(1-smooth(460,555,yy))*(1-smooth(295,355,xx))*smooth(120,195,xx)*smooth(2,24,local)
    change=at(np.clip(low-zfield,-22/768,22/768)*support)*smooth(0,65,protected_distance)*.8
    change[protected]=0;field+=change
    profile=m['motionRig']['surfaceDepth'];entries=dict(profile['entries'])
    for i,d in enumerate(field/gain):
        if abs(d)>1e-8:entries[i]=entries.get(i,0)+float(d)
    profile['entries']=sorted(entries.items())
    near=cv2.distanceTransform(1-skin,cv2.DIST_L2,5)
    contact=(1-smooth(14,55,near))*smooth(175,225,yy)*(1-smooth(470,555,yy))*(1-smooth(320,365,xx))
    for material in materials:material[:,:,3]=np.rint(material[:,:,3]*(1-.72*contact)).astype(np.uint8)
    return dict(maximumContactDepthPx=float(abs(field).max()*768),protectedVertices=len(protected))


def register_rear_hair(reference, views, photo, labels, angular, volumes):
    """Align the two photographed hair layers, preserving their alpha silhouette."""
    ref=np.asarray(reference).reshape(-1,2)*768
    yy,xx=np.mgrid[:768,:768].astype(np.float32);grid=np.dstack([xx,yy])
    hair=(labels==17)&(photo[:,:,3]>240)
    _,nearest=distance_transform_edt(~hair,return_indices=True)
    skin=((labels>0)&(labels!=17)&(yy<600)).astype(np.uint8)
    skin_distance=distance_transform_edt(1-skin)
    opaque=(labels==17)&(photo[:,:,3]>245)
    edge_distance,edge_nearest=distance_transform_edt(~opaque,return_indices=True)
    results=[]
    for view,side,old in zip(views,angular,volumes):
        front=np.array(view['front']).reshape(-1,2)*768
        back=np.array(view['back']).reshape(-1,2)*768
        q=LinearNDInterpolator(front,ref)(back)
        q=np.where(np.isfinite(q),q,ref);q=ref+.75*(q-ref)
        uv=LinearNDInterpolator(ref,q)(grid);uv=np.where(np.isfinite(uv),uv,grid)
        a=side[:,:,3:]/255*.65
        material=photo[:,:,:3]*(1-a)+side[:,:,:3]*a
        material=np.where(hair[:,:,None],material,material[nearest[0],nearest[1]])
        desired=remap(material,uv)
        confidence=remap(cv2.distanceTransform(hair.astype(np.uint8),cv2.DIST_L2,5),uv)
        blend=.78*smooth(2,18,confidence)*smooth(30,65,skin_distance)*smooth(170,220,yy)*(1-smooth(565,710,yy))
        result=old.copy()
        result[:,:,:3]=np.uint8(np.rint(old[:,:,:3]*(1-blend[:,:,None])+desired*blend[:,:,None]))
        alpha=result[:,:,3]/255
        w=.55*(1-smooth(.55,.98,alpha))*(alpha>0)*(1-smooth(2,7,edge_distance))*smooth(170,220,yy)
        result[:,:,:3]=np.uint8(np.rint(result[:,:,:3]*(1-w[:,:,None])+result[edge_nearest[0],edge_nearest[1],:3]*w[:,:,None]))
        results.append(result)
    return results
