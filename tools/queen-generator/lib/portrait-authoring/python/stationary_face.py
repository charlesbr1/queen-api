"""Independent pixel evidence for a stationary head during a masked mouth edit.

A full-face pose estimate is influenced by jaw articulation. No alignment is
applied here: both orbital regions AND the nose must stay at the same pixels.
Regional coverage prevents a stationary hairstyle from hiding a moving face.
"""
import hashlib
import json
import math

METHOD = 'three-region-canthal-forward-backward-lk-v2'
POLICY = dict(minimumFeatures=12, minimumTrackedFraction=.95,
              maximumMedianMotionPx=.5, maximumP95MotionPx=1.,
              maximumP95PatchError=8., maximumMedianLumaChange=3.,
              maximumP95LumaChange=10.)
REGIONS = ('left-orbit', 'right-orbit', 'nose')


def geometry_sha(reference):
    return hashlib.sha256(json.dumps(reference['landmarks'], separators=(',', ':'),
                                     allow_nan=False).encode()).hexdigest()


def certified(report, reference, candidate):
    if not report:
        return False
    if (report.get('method') != METHOD or report.get('policy') != POLICY or
        report.get('referenceSha256') != reference['rgb']['sha256'] or
        report.get('candidateSha256') != candidate['rgb']['sha256'] or
        report.get('referenceLandmarksSha256') != geometry_sha(reference)):
        raise ValueError('Stationary face evidence differs from its measured photographs')
    regions = report.get('regions', [])
    if [r.get('name') for r in regions] != list(REGIONS):
        raise ValueError('Three anatomical regions required for stationary face evidence')
    for r in regions:
        if r['features'] < POLICY['minimumFeatures'] or r['tracked'] / max(1, r['features']) < POLICY['minimumTrackedFraction']:
            return False
        for metric, limit in [('medianMotionPx','maximumMedianMotionPx'),
                              ('p95MotionPx','maximumP95MotionPx'),
                              ('p95PatchError','maximumP95PatchError'),
                              ('medianLumaChange','maximumMedianLumaChange'),
                              ('p95LumaChange','maximumP95LumaChange')]:
            value = r.get(metric)
            if value is None or not math.isfinite(value) or value > POLICY[limit]:
                return False
    return True


def measure(reference, candidate):
    import cv2
    import numpy as np
    from PIL import Image
    from oral_mask import checked
    cv2.setNumThreads(1)
    images = []
    for row in (reference, candidate):
        with Image.open(checked(row['rgb'])) as photo:
            if photo.mode != 'RGB' or photo.size != (768,768):
                raise ValueError('Unmodified native RGB photographs required')
            images.append(np.asarray(photo.convert('L')))
    a, b = images
    points = np.asarray(reference['landmarks'], dtype=float)
    if points.shape != (478,3) or not np.isfinite(points).all():
        raise ValueError('Measured source face required for anatomical tracking')
    points = points[:,:2]*768
    iod = float(np.linalg.norm(points[33]-points[263]))
    if not 30 < iod < 400:
        raise ValueError('Unsupported source face scale')
    yy, xx = np.mgrid[:768,:768]
    hull = np.zeros((768,768), np.uint8)
    cv2.fillConvexPoly(hull,cv2.convexHull(points[:468].astype(np.int32)),255)
    regions = []
    # Anatomical tracking must not move with an iris measurement. Keep the
    # existing outer-canthal scale and thresholds; only the orbital centres
    # change. The method version invalidates certificates from the old masks.
    for name, center, radii in [
            ('left-orbit',points[[33,133]].mean(0),(.30,.23)),
            ('right-orbit',points[[263,362]].mean(0),(.30,.23)),
            ('nose',points[[1,6]].mean(0),(.23,.32))]:
        mask = np.uint8(((xx-center[0])/(radii[0]*iod))**2 +
                        ((yy-center[1])/(radii[1]*iod))**2 < 1)*hull
        mask[yy > points[2,1]-2] = 0
        result = dict(name=name, features=0, tracked=0)
        regions.append(result)
        corners = cv2.goodFeaturesToTrack(a,60,.01,4,mask=mask,blockSize=3)
        if corners is None:
            continue
        result['features'] = len(corners)
        options = dict(winSize=(15,15),maxLevel=3,
                       criteria=(cv2.TERM_CRITERIA_EPS|cv2.TERM_CRITERIA_COUNT,40,.001))
        q, ok, error = cv2.calcOpticalFlowPyrLK(a,b,corners,None,**options)
        if q is None:
            continue
        back, ok_back, _ = cv2.calcOpticalFlowPyrLK(b,a,q,None,**options)
        if back is None:
            continue
        reverse = np.linalg.norm((back-corners).reshape(-1,2),axis=1)
        keep = ((ok.ravel()>0) & (ok_back.ravel()>0) & (reverse<.5) &
                np.isfinite(q.reshape(-1,2)).all(axis=1) & np.isfinite(error.ravel()))
        result['tracked'] = int(keep.sum())
        if not keep.any():
            continue
        distance = np.linalg.norm((q-corners).reshape(-1,2),axis=1)[keep]
        difference = np.abs(a.astype(float)-b)[mask>0]
        result.update(medianMotionPx=float(np.median(distance)),
                      p95MotionPx=float(np.percentile(distance,95)),
                      p95PatchError=float(np.percentile(error.ravel()[keep],95)),
                      medianLumaChange=float(np.median(difference)),
                      p95LumaChange=float(np.percentile(difference,95)))
    return dict(method=METHOD, policy=POLICY, opencvVersion=cv2.__version__,
                referenceSha256=reference['rgb']['sha256'],
                candidateSha256=candidate['rgb']['sha256'],
                referenceLandmarksSha256=geometry_sha(reference), regions=regions)
