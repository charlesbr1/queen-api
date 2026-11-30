#!/usr/bin/env python3
"""Fit only expression maps; freeze every accepted head field byte for byte."""
import argparse,json,time
from pathlib import Path
import numpy as np
from PIL import Image
from expression_tracks import validate_bank,load_points,certify_edges
from prepare_expression_tracks import checked,record
from fit_head_grid import grid_and_triangles,silhouette,lower_silhouette,fit,signed_area2,sha,write_json

def compile_tracks(observations,out):
    if out.exists():raise FileExistsError('Fresh fit output required')
    bank=json.loads(observations.read_text());rows,poses,cells,tracks=validate_bank(bank);h=len(poses)
    prior_path=checked(bank['headFit'],{'.json'});prior=json.loads(prior_path.read_text());field_path=checked(bank['headFields'],{'.bin'})
    if prior['nodeFieldsSha256']!=sha(field_path) or prior['postQuantizationGeometryValid'] is not True:raise ValueError('Head fit binding mismatch')
    fields=np.fromfile(field_path,dtype='<f4').reshape(h,6400,2)
    ids=np.load(prior_path.parent/'landmark-indices.npy',allow_pickle=False);bary=np.load(prior_path.parent/'landmark-barycentrics.npy',allow_pickle=False)
    if ids.shape[1:]!=(3,) or bary.shape!=ids.shape:raise ValueError('Invalid accepted landmark basis')
    base,tri=grid_and_triangles();fixed=(base[:,0]<16)|(base[:,0]>752)|(base[:,1]<16)|(base[:,1]>=prior['lowerFixedY'])
    new=[f for f in fields];reports=[];started=time.perf_counter()
    for t in tracks:
        r=rows[t['node']];points=load_points(r['landmarks']);checked(r['rgb'],{'.png'});checked(r['alpha'],{'.png'})
        alpha=np.array(Image.open(r['alpha']['path']).convert('RGBA'))[:,:,3]
        outline,_=silhouette(alpha,points,prior['boundaryAngularSpanDegrees']);lower,available=lower_silhouette(alpha,points,prior['lowerAlphaEndY'],allow_clipped=True)
        target=np.concatenate([points,outline,lower]);hidden=(29,30) if t['channel']=='blink' else ()
        availability=np.r_[np.ones(87+len(outline)),available];availability[list(hidden)]=0
        anchor=fields[t['anchor']].astype(float)*768-.5
        xy,opt=fit(anchor,tri,fixed,ids,bary,target,control_weights=availability,hidden_face_controls=hidden)
        q=(np.rint((xy+.5)/768*16384)/16384).astype('<f4');new.append(q)
        fitted=np.einsum('ij,ijc->ic',bary,q[ids].astype(float)*768-.5);error=np.linalg.norm(fitted-target,axis=1);visible=availability[:87].astype(bool)
        report=dict(trackId=t['id'],pointId=t['node'],anchor=t['anchor'],channel=t['channel'],hiddenFaceControls=list(hidden),closedEyePupilsUsed=False,visibleFaceLandmarkP95=float(np.percentile(error[:87][visible],95)),visibleFaceLandmarkMax=float(error[:87][visible].max()),eyesMax=float(error[17:29].max()),lipsMax=float(error[57:77].max()),minimumSourceArea=float(signed_area2(q.astype(float)*768-.5,tri).min()),optimizer=opt)
        reports.append(report);print(json.dumps({k:v for k,v in report.items() if k!='optimizer'}),flush=True)
    result=np.stack(new);certificate=certify_edges(result,tri,tracks)
    out.mkdir(parents=True);result.tofile(out/'node-fields.bin')
    np.save(out/'landmark-indices.npy',ids,allow_pickle=False);np.save(out/'landmark-barycentrics.npy',bary,allow_pickle=False);np.save(out/'triangles.npy',tri,allow_pickle=False)
    valid=all(r['flips']==0 for r in certificate) and all(r['visibleFaceLandmarkP95']<2 for r in reports)
    receipt=dict(schema='queen.face.expression-tracks-fit.v1',status='complete' if valid else 'failed',observations=record(observations),headFields=bank['headFields'],headFit=bank['headFit'],nodeFields=record(out/'node-fields.bin'),headFieldsByteIdentical=result[:h].tobytes()==fields.tobytes(),postQuantizationGeometryValid=all(r['flips']==0 for r in certificate),continuousEdgeCertificate=certificate,sources=reports,script=record(__file__),fitCore=record(Path(__file__).with_name('fit_head_grid.py')),sourceRgbEdited=False,targetPackUsed=False,visualAccepted=False,seconds=time.perf_counter()-started)
    write_json(out/'receipt.json',receipt)
    if not valid:raise ValueError('Expression fit failed; see preserved receipt')
    return receipt

if __name__=='__main__':
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--observations',type=Path,required=True);ap.add_argument('--output',type=Path,required=True)
    a=ap.parse_args();compile_tracks(a.observations,a.output)
