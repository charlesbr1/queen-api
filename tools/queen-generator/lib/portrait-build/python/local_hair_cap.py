"""Measured short terminal hair support and a local rounded-sheet prior.

The labels/alpha are aligned photographic observations. The chord-shaped
closure is a stated shape prior, not measured 3D anatomy. Unsupported ears or
hair curtains abstain; no subject identity or portrait-specific coordinates
participate. Reversed rear fragments need the matching visibility rule.
"""
import cv2
import numpy as np
from scipy.ndimage import binary_fill_holes


def _smooth(value):
    t = np.clip(value, 0, 1)
    return t*t*(3-2*t)


def prepare_terminal_caps(labels, alpha, reference, depth, landmarks):
    """Return (depth, observed cap boxes, audit) without changing source images.

    `reference` and `landmarks` use normalized photographic coordinates.
    Output boxes are [x,y,width,height,side] in photographic pixels. Side is
    measured against the facial midline; it is not inferred from a label name.
    No accepted site returns an exact copy of input depth.
    """
    labels, alpha = np.asarray(labels), np.asarray(alpha)
    reference, depth, landmarks = map(np.asarray, (reference, depth, landmarks))
    if labels.dtype != np.uint8 or alpha.dtype != np.uint8 or labels.shape != alpha.shape or labels.ndim != 2:
        raise ValueError('Aligned uint8 photographic labels and alpha required')
    height, width = labels.shape
    if reference.ndim != 2 or reference.shape[1] != 2 or depth.shape != (len(reference),) or landmarks.ndim != 2 or landmarks.shape[0] < 169 or landmarks.shape[1] < 2:
        raise ValueError('Reference vertices, one depth per vertex, and measured face landmarks required')
    if not all(np.isfinite(x).all() for x in (reference, depth, landmarks)) or (depth < 0).any():
        raise ValueError('Finite observations and nonnegative shell depth required')
    face_x = float(landmarks[[1,4,6,168],0].mean()*width)
    chin_y = float(landmarks[152,1]*height)
    if not 0 < face_x < width or not 0 < chin_y < height:
        raise ValueError('Observed face midline and chin must lie in photograph')
    hair = (labels == 17) & (alpha >= 128)
    candidates, audit = [], []
    for label in (7,8):
        count, components, stats, centers = cv2.connectedComponentsWithStats((labels == label).astype(np.uint8), 8)
        for component in range(1,count):
            x,y,w,h,area = map(int,stats[component]); cx = float(centers[component,0])
            side = int(np.sign(cx-face_x))
            columns = np.arange(width) >= x if side > 0 else np.arange(width) < x+w
            outward = hair[:,columns]; start = y+h; end = min(height,int(np.ceil(chin_y)))
            below = outward[start:end]
            record = dict(label=label,component=component,box=[x,y,w,h],side=side,area=area,
                          belowEarPixels=int(below.sum()),belowChinPixels=int(outward[end:].sum()),
                          observedIntervalRows=len(below),status='abstain')
            if record['belowEarPixels'] or record['belowChinPixels']:
                record['reason']='long-or-ambiguous-outward-hair'
            elif not side or not w or not h or not len(below) or not outward[max(0,y-h):y].any():
                record['reason']='insufficient-ear-hair-support'
            else:
                contact = hair & (cv2.dilate((components == component).astype(np.uint8),np.ones((3,3),np.uint8)) > 0)
                record['contactPixels']=int(contact.sum())
                if not contact.any():
                    record['reason']='disconnected-ear-hair'
                else:
                    record['status']='eligible'; candidates.append(record)
            audit.append(record)
    # Multiple components on one side do not establish a unique observed cap.
    sites=[]
    for side in (-1,1):
        records=[r for r in candidates if r['side']==side]
        if len(records)==1:
            record=records[0]; record['status']='selected';sites.append(record['box']+[side])
        else:
            for record in records:
                record.update(status='abstain',reason='ambiguous-ear-components')
    report=dict(observations=audit,selectedSites=len(sites),depthIsMeasured=False)
    if not sites:
        return depth.copy(), [], report
    yy,xx=np.mgrid[:height,:width];support=np.zeros((height,width))
    for x,y,w,h,side in sites:
        medial=x if side>0 else x+w-1
        local=_smooth((xx-medial)*side/w)*_smooth((yy-(y-h))/h)*(1-_smooth((yy-y)/h))
        support=np.maximum(support,local)
    coverage=alpha >= 128
    filled=binary_fill_holes(np.pad(coverage,1))[1:-1,1:-1]
    distance=cv2.distanceTransform(np.pad(filled.astype(np.uint8),1),cv2.DIST_L2,cv2.DIST_MASK_PRECISE)[1:-1,1:-1]
    radius=float(distance[:int(np.ceil(chin_y))].max())
    if radius<1:
        raise ValueError('No resolved photographic head support')
    u=np.clip(distance/radius,0,1);factor=np.sqrt(np.maximum(0,u*(2-u)))
    q=(reference*np.array([width,height])-.5).astype(np.float32)
    def sample(field):
        return cv2.remap(field.astype(np.float32),q[:,0,None],q[:,1,None],cv2.INTER_LINEAR,borderMode=cv2.BORDER_CONSTANT).ravel()
    weights=sample(support); closed=depth*sample(factor)
    result=depth+weights*(closed-depth)
    if not np.isfinite(result).all() or (result<0).any() or (result>depth).any():
        raise ValueError('Invalid local shell result')
    report.update(radiusPx=radius,changedVertices=int(np.count_nonzero(result!=depth)),supportedHairPixels=int(((support>0)&hair).sum()))
    return result,sites,report
