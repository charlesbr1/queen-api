"""Keep a reviewed rigid labial object out of all blended tissue materials."""
import hashlib
import json

import cv2
import numpy as np
from PIL import Image

import mouth_chart as atlas
from reviewed_lip_boundaries import checked


def record(p):
    b = p.read_bytes()
    return dict(path=str(p.resolve()),bytes=len(b),sha256=hashlib.sha256(b).hexdigest())


def ring_mask(panel, details=False):
    width,height = panel['size']
    trace = np.asarray(panel['polygon'], dtype=float)
    if (trace.ndim != 2 or trace.shape[1] != 2 or not np.isfinite(trace).all()
            or np.any(trace < 0) or np.any(trace >= [width, height]) or len(trace) < 5):
        raise ValueError('Expected approved native ring polygon')
    points = (trace + .5) * (768 / np.array([width, height])) - .5
    # Include the footprint of the native resize and the bilinear chart sample.
    scale = 8
    x0, y0 = np.floor(points.min(0) - 4).astype(int)
    x1, y1 = np.ceil(points.max(0) + 4).astype(int)
    if min(x0,y0)<0 or max(x1,y1)>768 or max(x1-x0,y1-y0)>64:
        raise ValueError('Labial attachment exceeds the local chart')
    region = np.zeros(((y1-y0)*scale, (x1-x0)*scale), np.uint8)
    cv2.fillPoly(region, [np.rint((points - [x0,y0] + .5)*scale - .5).astype(np.int32)], 255)
    guard = cv2.dilate(region, cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(17,17)))
    coverage = np.zeros((768,768), np.float32)
    coverage[y0:y1,x0:x1] = cv2.resize(guard.astype(np.float32)/255,(x1-x0,y1-y0),interpolation=cv2.INTER_AREA)
    if not details:
        return coverage
    exact = coverage.copy()
    exact[y0:y1,x0:x1] = cv2.resize(region.astype(np.float32)/255,(x1-x0,y1-y0),interpolation=cv2.INTER_AREA)
    return exact,coverage,[x0,y0,x1,y1]


def repair_band(tile, mask):
    result = tile.copy()
    for y in range(128):
        affected = np.flatnonzero(mask[y] & (tile[y,:,3]>0))
        if not len(affected):
            continue
        clean = np.flatnonzero((~mask[y]) & (tile[y,:,3]==255))
        for x in affected:
            at = np.searchsorted(clean, x)
            if not 0 < at < len(clean):
                raise ValueError('Ring mask crosses the last observed vermilion')
            left, right = clean[at-1:at+1]
            if right-left>70:raise ValueError('Labial attachment removes too much observed tissue')
            t = (x-left)/(right-left)
            result[y,x,:3] = np.rint((1-t)*tile[y,left,:3]+t*tile[y,right,:3]).astype(np.uint8)
    if np.any(result[~mask] != tile[~mask]) or np.any(result[:,:,3] != tile[:,:,3]):
        raise ValueError('Ring isolation changed unrelated texels or alpha')
    return result


def canonical_ring(rgb, panel, coordinates, frame, out):
    exact, guard, box = ring_mask(panel, details=True)
    x0,y0,x1,y1 = box
    entry = (np.array(panel['entry'])+.5) * (768/np.array(panel['size'])) - .5
    local = atlas.to_local(entry[None],frame)[0]
    chart = atlas.to_local(coordinates[64:],frame)
    columns = chart[0,:,0]
    valid = np.flatnonzero(np.linalg.norm(chart[-1]-chart[0],axis=1) > .005)
    i,j = valid[np.argsort(abs(columns[valid]-local[0]))[:2]]
    span = columns[j]-columns[i]
    if abs(span)<1e-8:raise ValueError('Unresolved labial attachment abscissa')
    t = (local[0]-columns[i])/span
    axis = np.linspace(-.65,.65,256)
    band_x = float((1-t)*axis[i]+t*axis[j])
    wet = (1-t)*chart[0,i,1]+t*chart[0,j,1]
    outer = (1-t)*chart[-1,i,1]+t*chart[-1,j,1]
    band_y = float((local[1]-wet)/(outer-wet))
    if not (0 <= band_y <= 1 and abs(band_x)<.5):raise ValueError('Reviewed attachment entry must be within the lower lip')
    # Reconstruct only the head under the metal. Restrict neighbour sampling
    # to the same side of the reviewed exterior; the skin and lip are distinct.
    local_outer = chart[-1]
    ygrid,xgrid = np.mgrid[:768,:768]
    q = atlas.to_local(np.stack((xgrid,ygrid),-1),frame)
    order = np.argsort(local_outer[:,0]); curve = local_outer[order]
    inside = q[:,:,1] <= np.interp(q[:,:,0],curve[:,0],curve[:,1])
    clean = rgb.copy()
    for y,x in zip(*np.where(guard > 0)):
        xs=np.arange(max(x-10,0),min(x+11,768));ys=np.arange(max(y-5,0),min(y+6,768))
        ny,nx=np.meshgrid(ys,xs,indexing='ij')
        valid=(guard[ny,nx]==0)&(inside[ny,nx]==inside[y,x])
        dx,dy=nx[valid]-x,ny[valid]-y
        if not len(dx):raise ValueError('No same-tissue donors under neutral attachment')
        score=dx*dx+4*dy*dy
        near=np.argsort(score)[:6]
        clean[y,x]=np.rint(np.average(rgb[ny[valid][near],nx[valid][near]],axis=0,weights=1/score[near])).astype(np.uint8)
    tile=np.zeros((256,256,4),np.uint8)
    for i,(pixels,alpha) in enumerate(((rgb,exact),(clean,guard))):
        patch=np.dstack((pixels[y0:y1,x0:x1],np.rint(alpha[y0:y1,x0:x1]*255).astype(np.uint8)))
        # Reuse exact resolved photo coverage; transparent padding prevents the
        # GPU reaching the neighbouring half tile on a bilinear footprint.
        tile[:128,i*128:(i+1)*128]=np.array(Image.fromarray(patch).resize((128,128),Image.Resampling.BILINEAR))
    dest=out/'attachment.webp'
    Image.fromarray(tile).save(dest,format='WEBP',lossless=True,exact=True,method=6)
    # The source box spans texel edges; coordinates above are pixel centres.
    return dict(texture=record(dest),entry=entry.tolist(),band=[band_x,band_y],
                sourceBox=[x0-.5,y0-.5,x1-.5,y1-.5])



def prepare_rows(catalog, measurements):
    if catalog is None:
        return {}, None
    rows = {r['id']:r for group in measurements for r in group['rows']}
    result = {}
    for entry in catalog['observations']:
        source = checked(entry['native'])
        checked(entry['review'], json_value=True)
        review = checked(entry['trace'], json_value=True)
        row = rows.get(entry['id'])
        if (entry['id'] in result or row is None or row['rgb']['sha256']!=entry['sourceRgbSha256']
                or review['kind']!='reviewed-native-labial-attachment-contour-v1'
                or review['native']!=entry['native'] or review['review']!=entry['review']
                or review['sourceRgbSha256']!=row['rgb']['sha256']):
            raise ValueError('Native labial attachment contour lineage differs')
        import io
        with Image.open(io.BytesIO(source)) as image:
            if image.width!=image.height or image.width<768 or list(image.size)!=review['size']:
                raise ValueError('Invalid native labial attachment photo size')
        result[entry['id']] = review
    neutral = next(row for row in measurements[0]['rows'] if row['reference'])
    if len(rows)!=45 or set(rows)!=set(result) or 'entry' not in result[neutral['id']]:
        raise ValueError('45 bound labial attachment traces and a neutral penetration point required')
    return result, neutral['id']


def isolate_lip(lips, photo, panel, source_pixels, frame, out, canonical):
    traced = atlas.remap(ring_mask(panel),source_pixels)>0
    mask = np.zeros((256,256),bool)
    mask[:128] = traced
    tile = np.zeros((256,256,4),np.uint8)
    tile[:128] = lips
    separated = repair_band(tile,mask)[:128]
    altered = int(np.count_nonzero(np.any(separated!=lips,axis=2)))
    if not altered:
        raise ValueError('Reviewed object is absent from the acquired lip material')
    audit = dict(alteredRgbPixels=altered,alphaChanged=False,
                 wetAndOuterContoursChanged=False,oralTextureChanged=False)
    return separated, audit, canonical_ring(photo,panel,source_pixels,frame,out) if canonical else None


def save_evidence(out, catalog, attachment, observations):
    if catalog is None:
        return
    evidence = out/'labial-attachment.json'
    evidence.write_text(json.dumps(dict(kind='queen.native-labial-attachment-preparation-v1',
        catalog=catalog['record'], attachment=attachment, observations=observations,
        exactNativeSourcePreserved=True,productionAccepted=False),allow_nan=False,indent=2)+'\n')
