"""Explicit, source-bound restoration of a photographed bulk-hair region.

No default repair and no image generation: the recipe binds the observed RGB
and labels. Exterior strands, other materials and geometry remain untouched.
"""
import hashlib
import numpy as np
from scipy.ndimage import distance_transform_edt

def smooth(lo,hi,x):
    t=np.clip((x-lo)/(hi-lo),0,1);return t*t*(3-2*t)

def restore_local_hair(source_rgb, matte, labels, recipe):
    if source_rgb.dtype!=np.uint8 or matte.dtype!=np.uint8 or labels.dtype!=np.uint8 or source_rgb.shape!=matte.shape[:2]+(3,) or matte.shape[2:]!=(4,) or labels.shape!=matte.shape[:2]:
        raise ValueError('Aligned uint8 RGB, RGBA and semantic labels required')
    if recipe.get('schema')!='queen.local-photographic-hair-support.v1' or hashlib.sha256(source_rgb.tobytes()).hexdigest()!=recipe.get('sourceRgbPixelsSha256') or hashlib.sha256(labels.tobytes()).hexdigest()!=recipe.get('labelsPixelsSha256'):
        raise ValueError('Local support recipe belongs to different photographs')
    h,w=labels.shape;box=recipe.get('bounds');inner=recipe.get('innerBounds');margin=recipe.get('interiorDistance')
    if not isinstance(box,list) or not isinstance(inner,list) or len(box)!=4 or len(inner)!=4 or not all(isinstance(v,int) for v in box+inner) or not (0<=box[0]<inner[0]<inner[2]<box[2]<=w and 0<=box[1]<inner[1]<inner[3]<box[3]<=h):
        raise ValueError('Bounded local support window required')
    if not isinstance(margin,list) or len(margin)!=2 or not all(isinstance(v,int) for v in margin) or not 8<=margin[0]<margin[1]<=64:
        raise ValueError('Exterior strand exclusion required')
    y,x=np.indices(labels.shape);distance=distance_transform_edt(labels==17)
    window=smooth(box[0],inner[0],x)*(1-smooth(inner[2],box[2],x))*smooth(box[1],inner[1],y)*(1-smooth(inner[3],box[3],y))
    support=smooth(*margin,distance)*window
    alpha=np.maximum(matte[:,:,3],np.rint(255*support).astype(np.uint8));delta=alpha.astype(int)-matte[:,:,3].astype(int)
    # Retain the existing contribution, and supply only added coverage with
    # the authenticated photograph. This never estimates or paints a colour.
    weight=np.divide(delta,alpha,out=np.zeros_like(delta,dtype=float),where=alpha>0)
    rgb=np.uint8(np.rint(matte[:,:,:3]*(1-weight[:,:,None])+source_rgb*weight[:,:,None]))
    result=np.dstack([rgb,alpha]);changed=delta>0
    audit={'kind':recipe['schema'],'bounds':box,'changedPixels':int(changed.sum()),'addedAlphaEquivalentPixels':float(delta.sum()/255),'outsideHairChanged':int(np.count_nonzero(changed&(labels!=17))),'exteriorMarginChanged':int(np.count_nonzero(changed&(distance<=margin[0]))),'sourceRgbPixelsSha256':recipe['sourceRgbPixelsSha256'],'labelsPixelsSha256':recipe['labelsPixelsSha256']}
    return result,delta,audit

def restore_local_hair_materials(source_rgb, runtime_photo, labels, recipe, rear_photo, volumes, angular):
    """Apply the runtime-only correction before final encode/fiber registration.

    Geometry and angular confidence are already calibrated. The shared source
    restoration is also the exact replay seam used by offline rebuild tools.
    """
    from appearance_materials import rear_hair_alpha, supported_hair_colour
    restored, alpha_delta, audit = restore_local_hair(source_rgb, runtime_photo, labels, recipe)
    changed = alpha_delta > 0
    if rear_photo.shape != runtime_photo.shape or rear_photo.dtype != np.uint8 or len(volumes) != 2 or len(angular) != 2 or any(p.shape != runtime_photo.shape or p.dtype != np.uint8 for p in volumes+angular):
        raise ValueError('Two aligned registered hair materials required')
    old_support = rear_hair_alpha(runtime_photo[:,:,3], labels)
    new_support = rear_hair_alpha(restored[:,:,3], labels)
    corrected = []
    for item,view in zip(volumes,angular):
        material = item.copy()
        material[changed,:3] = supported_hair_colour(restored,view)[changed]
        material[:,:,3] = np.clip(item[:,:,3].astype(int)+new_support.astype(int)-old_support.astype(int),0,255).astype(np.uint8)
        corrected.append(material)
    local_rear = rear_photo.copy()
    local_rear[changed] = restored[changed]
    return restored, local_rear, corrected, audit
