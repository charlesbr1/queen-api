"""Measured lip and oral UV charts. All photo coordinates belong to the input subject."""
import hashlib
import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

SIZE = 256
XRANGE = [-.65, .65]
DEPTH = .65
INNER = [78,191,80,81,82,13,312,311,310,415,308,324,318,402,317,14,87,178,88,95]
OUTER = [61,185,40,39,37,0,267,269,270,409,291,375,321,405,314,17,84,181,91,146]
PATCH = [78,81,13,311,308,402,14,178]


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def save_json(path, value):
    with Path(path).open('x') as file:
        json.dump(value, file, indent=2, allow_nan=False)
        file.write('\n')


def finite(value, shape, name):
    result = np.asarray(value, np.float64)
    if result.shape != shape or not np.isfinite(result).all():
        raise ValueError(f'Invalid {name}: expected finite {shape}')
    return result


def checked_reference(value, name):
    reference = {key: finite(value[key], shape, name+'.'+key)
                 for key, shape in [('frame',(4,)), ('inner8',(8,2)),
                                    ('inner20',(20,2)), ('outer20',(20,2))]}
    if np.linalg.norm(reference['frame'][2:]) < 8:
        raise ValueError('Degenerate '+name+' frame')
    return reference


def reference_digest(reference):
    # A language-independent digest avoids JSON's 0/0.0 and float-formatting
    # differences. Frame4 + inner8 + inner20 + outer20 = 100 Float64 scalars.
    values = np.concatenate([reference[k].reshape(-1)
                             for k in ['frame','inner8','inner20','outer20']])
    values[values == 0] = 0  # Normalize signed zero before little-endian encoding.
    return hashlib.sha256(values.astype('<f8').tobytes()).hexdigest()


def frontal_chart(path, frames):
    metadata = json.loads(path.read_text())
    expected = dict(schema='queen.native-mouth-grid.atlas.v1', version=1,
                    layout='oral-three-band-v1', tileSize=SIZE,
                    xRange=XRANGE, oralDepth=DEPTH)
    if any(metadata.get(k) != v for k,v in expected.items()):
        raise ValueError('Frontal chart metadata layout differs')
    anchors = [a for a in metadata['anchors'] if a['index'] == 0]
    neutral = [r for r in frames if r['anchor'] == 0]
    if len(anchors) != 1 or len(neutral) != 1:
        raise ValueError('One frontal reference anchor is required for the common chart')
    anchor = anchors[0]
    reference = checked_reference(anchor['reference'], 'chartReference')
    for key in ['frame','inner8']:
        if not np.array_equal(reference[key], np.asarray(neutral[0][key])):
            raise ValueError('Frontal chart belongs to another native rig: '+key)
    return reference, anchor['referenceRgbSha256']


def to_local(points, frame):
    p = np.asarray(points) - frame[:2]
    den = float(frame[2:] @ frame[2:])
    return np.stack(((p[...,0]*frame[2]+p[...,1]*frame[3])/den,
                     (p[...,1]*frame[2]-p[...,0]*frame[3])/den), axis=-1)


def to_pixels(points, frame):
    p = np.asarray(points)
    return np.stack((frame[0]+p[...,0]*frame[2]-p[...,1]*frame[3],
                     frame[1]+p[...,0]*frame[3]+p[...,1]*frame[2]), axis=-1)


def source_frame(row, reference_frame):
    # Use the existing renderer's Vision outer-corner convention. In particular,
    # the measurement frame based on MP78/308 is intentionally not reused.
    if row['reference']:
        return reference_frame.copy()
    lips = finite(row['vision']['regions']['outerLips'], (14,2), 'Vision outerLips')
    left, right = sorted([lips[13], lips[7]], key=lambda p: p[0])
    frame = np.r_[(left+right)/2, right-left]
    if np.linalg.norm(frame[2:]) < 8:
        raise ValueError('Unobservable Vision mouth frame')
    return frame


def branches(ring):
    return ring[:11], ring[[0,19,18,17,16,15,14,13,12,11,10]]


def curve_map(reference_branch, source_branch, x):
    """Landmark correspondence in X, without moving runtime geometry.

    The source XY at each reference-X is interpolated between anatomically
    corresponding landmarks. Duplicate X at the corners is pooled. A truly
    folded reference contour is rejected rather than sorted into another shape.
    """
    xs = reference_branch[:,0]
    if np.min(np.diff(xs)) < -.012:
        raise ValueError('Reference mouth branch folds in X')
    groups = []
    for rx, point in zip(xs, source_branch):
        if groups and rx <= groups[-1][0] + 1e-6:
            groups[-1][1].append(point)
        else:
            groups.append([float(rx), [point]])
    rx = np.array([g[0] for g in groups])
    points = np.array([np.mean(g[1],axis=0) for g in groups])
    return np.stack([np.interp(x,rx,points[:,axis]) for axis in (0,1)], axis=-1)


def remap(image, coordinates):
    xy = np.asarray(coordinates,np.float32)
    return cv2.remap(image,xy[...,0],xy[...,1],cv2.INTER_LINEAR,
                     borderMode=cv2.BORDER_REPLICATE)


def alpha_mask(inner_points):
    # One-source-pixel signed interior distance keeps teeth separate from pink
    # boundary pixels. A supersampled polygon preserves narrow real openings.
    mask = np.zeros((768*4,768*4),np.uint8)
    cv2.fillPoly(mask,[np.rint(inner_points*4).astype(np.int32)],255)
    inside = cv2.distanceTransform(mask,cv2.DIST_L2,5)/4
    alpha = np.clip((inside-.5)/.75,0,1)
    return cv2.resize(alpha,(768,768),interpolation=cv2.INTER_AREA).astype(np.float32)


def chart(row, reference, reference_frame, inner_source, chart_reference=None):
    # Native geometry and image-space measurements always use this anchor's own
    # reference. Only horizontal material addresses share the frontal anatomy.
    # In particular, replacing the native frame by the frontal frame would break
    # the archive's exact rig-reference validation and photo correspondence.
    uv_reference = reference if chart_reference is None else chart_reference
    image = np.asarray(Image.open(row['rgb']['path']).convert('RGB'))
    frame = source_frame(row,reference_frame)
    source_inner = to_local(row['mouth']['inner20']['points'],frame)
    source_outer = to_local(row['mouth']['outer20']['points'],frame)
    ref_upper_inner, ref_lower_inner = branches(uv_reference['inner20'])
    ref_upper_outer, ref_lower_outer = branches(uv_reference['outer20'])
    src_upper_inner, src_lower_inner = branches(source_inner)
    src_upper_outer, src_lower_outer = branches(source_outer)
    x = np.linspace(*XRANGE,SIZE)
    upper_inner = curve_map(ref_upper_inner,src_upper_inner,x)
    lower_inner = curve_map(ref_lower_inner,src_lower_inner,x)
    upper_outer = curve_map(ref_upper_outer,src_upper_outer,x)
    lower_outer = curve_map(ref_lower_outer,src_lower_outer,x)
    mask_inner_points=np.asarray(row['mouth']['inner20']['points'])
    material_inner8=None
    if inner_source=='vision':
        # Vision's independently measured oral boundary avoids MediaPipe13/14
        # cutting 2-4 pixels into teeth / lower vermilion on these observations.
        # Use the same eight-point contour as the mouth rig.
        corners=to_pixels(np.array([[-.5,0],[.5,0]]),frame)
        vision=finite(row['vision']['regions']['innerLips'],(6,2),'Vision innerLips')
        mask_inner_points=np.vstack((corners[0],vision[:3],corners[1],vision[3:]))
        material_inner8=to_local(mask_inner_points,frame)
        upper8=uv_reference['inner8'][:5];lower8=uv_reference['inner8'][[0,7,6,5,4]]
        upper_inner=curve_map(upper8,material_inner8[:5],x)
        lower_inner=curve_map(lower8,material_inner8[[0,7,6,5,4]],x)
    if row['reference']:
        # The live/rest aperture uses an eight-point Vision contour, not
        # MediaPipe's inner20. Sampling the neutral texture against inner20 then
        # displaying it against inner8 would introduce a ~1.3px lip jump as the
        # atlas first activates. For the frontal anchor this is an identity
        # chart. Other angles map frontal X to their own native neutral contour;
        # their native reference remains unchanged in the archive descriptor.
        upper8=uv_reference['inner8'][:5]
        lower8=uv_reference['inner8'][[0,7,6,5,4]]
        upper_inner=curve_map(upper8,reference['inner8'][:5],x)
        lower_inner=curve_map(lower8,reference['inner8'][[0,7,6,5,4]],x)
    t = np.linspace(0,1,64)[:,None,None]
    upper = (1-t)*upper_outer[None,:,:] + t*upper_inner[None,:,:]
    lower = (1-t)*lower_inner[None,:,:] + t*lower_outer[None,:,:]
    oral = np.broadcast_to(upper_inner,(128,SIZE,2)).copy()
    oral[:,:,1] += np.linspace(0,DEPTH,128)[:,None]
    coordinates = to_pixels(np.concatenate((upper,lower,oral)),frame)
    tile = np.zeros((SIZE,SIZE,4),np.uint8)
    tile[:,:,:3] = remap(image,coordinates)
    # Only the measured vermilion domain is valid. No cheeks, nose, neck or jaw
    # pixels are imported from a generated expression into the lip chart.
    lip_left = min(uv_reference['outer20'][0,0],uv_reference['outer20'][10,0])
    lip_right = max(uv_reference['outer20'][0,0],uv_reference['outer20'][10,0])
    valid_lip_x = (x>=lip_left) & (x<=lip_right)
    tile[:128,:,3] = valid_lip_x[None,:]*255
    oral_alpha = np.zeros((128,SIZE),np.float32)
    if row['opening'] > 0:
        mask = alpha_mask(mask_inner_points)
        oral_alpha = remap(mask,coordinates[128:])
        # Correspondence clamps outside the two inner corners; those columns
        # must not replicate a corner's oral pixels past the measured opening.
        oral_domain=uv_reference['inner8'][:5] if inner_source=='vision' else ref_upper_inner
        valid_oral_x = (x>=oral_domain[0,0]) & (x<=oral_domain[-1,0])
        oral_alpha *= valid_oral_x[None,:]
    tile[128:,:,3] = np.rint(oral_alpha*255).astype(np.uint8)
    # Keep RGB outside coverage as edge extension, not black. This is straight
    # RGBA; the runtime uses alpha-aware weighted colors and must ignore RGB
    # wherever alpha=0. Closed oral sources therefore never shade the cavity.
    oral_pixels = tile[128:,:,:3][oral_alpha>=.99]
    center = (x>-.35)&(x<.35)
    upper_thickness = (upper_inner[:,1]-upper_outer[:,1])*np.linalg.norm(frame[2:])
    lower_thickness = (lower_outer[:,1]-lower_inner[:,1])*np.linalg.norm(frame[2:])
    diagnostics = dict(id=row['id'],sourceFrame=frame.tolist(),
        sourceInner20Local=source_inner.tolist(),sourceOuter20Local=source_outer.tolist(),
        sourceMaterialInner8Local=None if material_inner8 is None else material_inner8.tolist(),
        materialInnerContourSource=inner_source,
        sourceOpeningPx=float(row['mouth']['centralOpeningPx']),
        neutralIdentityChart=bool(row['reference'] and all(
            np.array_equal(reference[k],uv_reference[k]) for k in reference)),
        innerUpperDepthUnit='source Vision mouth-frame length; no vertical rescaling of teeth',
        upperMinimumThicknessPx=float(upper_thickness[center].min()),
        lowerMinimumThicknessPx=float(lower_thickness[center].min()),
        lipCoverageFraction=float((tile[:128,:,3]>0).mean()),
        oralCoverageFraction=float((oral_alpha>.01).mean()),
        oralOpaquePixelCount=int((oral_alpha>=.99).sum()),
        headPoseReviewRequired=bool(row.get('headPoseReviewRequired',False)))
    return tile,diagnostics,oral_pixels
