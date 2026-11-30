#!/usr/bin/env python3
"""Measure a horizontal dark seam in the photographed cavity, without inference."""
from pathlib import Path
import hashlib
import json
import cv2
import numpy as np
from PIL import Image
from oral_measurement_error import OralMeasurementFailure




def measure(row):
    points=np.asarray(row['vision']['regions']['outerLips'])
    a,b=points[13],points[7]
    frame=np.r_[(a+b)/2,b-a];length=np.linalg.norm(frame[2:]);den=length**2
    vision=np.asarray(row['vision']['regions']['innerLips'])
    points=np.vstack((a,vision[:3],b,vision[3:]))-frame[:2]
    uv=np.stack(((points[:,0]*frame[2]+points[:,1]*frame[3])/den,
                 (points[:,1]*frame[2]-points[:,0]*frame[3])/den),axis=-1)
    upper,lower=uv[:5],uv[[0,7,6,5,4]]
    image=np.asarray(Image.open(row['rgb']['path']).convert('RGB'),np.float32)
    probes=[]
    for halfwidth in [.15,.2,.25]:
        x=np.linspace(-halfwidth,halfwidth,121)
        lo=np.interp(x,upper[:,0],upper[:,1]).max()+1/length
        hi=np.interp(x,lower[:,0],lower[:,1]).min()-1/length
        if hi<=lo:
            raise OralMeasurementFailure('No shared interior scanline for '+row['id'], 'cavity-scanline',
                halfwidth=halfwidth, interiorSearchBoundsY=[float(lo),float(hi)],
                availablePixels=float((hi-lo)*length), requiredPositivePixels=True,
                boundaryInsetPixels=1.0, completedProbes=probes)
        y=np.linspace(lo,hi,max(2,int((hi-lo)*length*8)+1));xx,yy=np.meshgrid(x,y)
        px=frame[0]+xx*frame[2]-yy*frame[3];py=frame[1]+xx*frame[3]+yy*frame[2]
        rgb=cv2.remap(image,px.astype(np.float32),py.astype(np.float32),cv2.INTER_LINEAR)
        mean=(rgb@np.array([.2126,.7152,.0722])).mean(1);j=mean.argmin()
        probes.append({'halfwidth':halfwidth,'sourceDarkSplitY':float(y[j]),
            'sourceDarkSplitPx':float(y[j]*length),'meanLuma':float(mean[j]),
            'interiorSearchBoundsY':[float(lo),float(hi)],
            'profile':[{'y':float(v),'meanLuma':float(m)}for v,m in zip(y,mean)]})
    result = {'id':row['id'],'rgb':row['rgb'],'frame':frame.tolist(),
        'sourceUpperY':float(np.interp(0,upper[:,0],upper[:,1])),
        'sourceLowerY':float(np.interp(0,lower[:,0],lower[:,1])),
        'sourceDarkSplitY':probes[1]['sourceDarkSplitY'],
        'darkSplitSensitivityPx':float(np.ptp([p['sourceDarkSplitY']for p in probes])*length),
        'probes':probes}

    # A dark lip shadow above the teeth is not the dental/cavity boundary.
    # One independently supported alternative is measured before giving up.
    from seam_recovery import recover_upper_seam
    return recover_upper_seam(row, result, image)
