"""Qualify the actual uncompressed frontal upper-arch chart before assembly."""
import base64,hashlib,json,subprocess,sys
from pathlib import Path
import numpy as np
from PIL import Image
from oral_measurement_error import OralMeasurementFailure
import mouth_chart as chart
import lip_boundaries as boundary
from lip_contours import closed_seam_chart

def reference_chart(reference,native_reference):
    # The compiled fit may contain a corroborated native contour correction.
    # Use its exact serialized controls, not a fresh Vision interpretation.
    if not native_reference or native_reference.get('sourceRgbSha256')!=reference['rgb']['sha256']:
        raise RuntimeError('Bound native upper reference required')
    from observe import verify_record,read
    verify_record(native_reference['fitReceipt']);fit=read(Path(native_reference['fitReceipt']['path']))
    verify_record(fit['observations']);observations=read(Path(fit['observations']['path']))
    if (fit.get('schema')!='queen.face.local-feature-fit.v1' or fit.get('status')!='complete' or
        observations['nodes'][0]['rgb']['sha256']!=reference['rgb']['sha256']):
        raise RuntimeError('Native upper reference belongs to another photograph')
    tracks=[r for r in fit['sources'] if r['trackId']=='frontal-mouth' and r['nodes'][0]==0]
    if len(tracks)!=1:raise RuntimeError('Unique compiled frontal mouth required')
    controls=np.asarray(tracks[0]['features']['polygons'][0]['from'])
    if controls.shape!=(8,2) or not np.isfinite(controls).all() or ((controls<0)|(controls>16384)|(controls!=np.rint(controls))).any():
        raise RuntimeError('Finite native Q14 mouth required')
    q=controls.astype(float)/16384*768
    frame=np.r_[(q[0]+q[4])/2,q[4]-q[0]].astype(np.float32).astype(float)
    result=dict(frame=frame,inner8=chart.to_local(q,frame),inner20=chart.to_local(reference['mouth']['inner20']['points'],frame),outer20=chart.to_local(reference['mouth']['outer20']['points'],frame))
    result['inner20']=np.asarray(closed_seam_chart(result['inner20'],frame)[0]);return result

def source_material(row,reference,cavity,edge,native_reference):
    photo_path=Path(row['rgb']['path'])
    if hashlib.sha256(photo_path.read_bytes()).hexdigest()!=row['rgb']['sha256']:raise ValueError('Upper material photograph changed')
    image=Image.open(photo_path)
    if image.mode!='RGB' or image.size!=(768,768):raise ValueError('Native RGB768 required')
    photo=np.asarray(image);ref=reference_chart(reference,native_reference)
    lips,frame,x,upper,lower,_=boundary.lip_material(photo,row,ref,ref)
    split=max(cavity['sourceDarkSplitY'],max(p['sourceFrameLocal'][1] for p in edge['points'])+1/edge['sourceMouthWidth'])
    local=np.stack(np.meshgrid(np.linspace(-.65,.65,256),np.linspace(-.25,.4,128)),-1);coords=chart.to_pixels(local,frame)
    tile=np.zeros((256,256,4),np.uint8);tile[:128]=lips;tile[128:,:,:3]=chart.remap(photo,coords)
    alpha=chart.remap(boundary.oral_mask(frame,x,upper,lower),coords)*(abs(local[:,:,0])<=.5);tile[128:,:,3]=np.rint(alpha*255).astype(np.uint8)
    # Exactly the lossless tile decoder's premultiplication, before any codec.
    tile[:,:,:3]=np.rint(tile[:,:,:3].astype(float)*tile[:,:,3:]/255).astype(np.uint8)
    bank=dict(version=2,oralOrigin=-.25,oralDepth=.65,anchors=[dict(nodes=[dict(width=w,opening=o,sourceRgbSha256=row['rgb']['sha256']) for w in [-1,0,1] for o in [0,.5,1]],oralPartition=dict(splitY=split))])
    return bank,tile

def qualify(row,reference,cavity,edge,node,native_reference=None):
    if not node or not Path(node).is_absolute():raise RuntimeError('Bound absolute Node runtime required for upper material qualification')
    bank,tile=source_material(row,reference,cavity,edge,native_reference);helper=Path(__file__).resolve().parents[1]/'upper-material-quality.mjs'
    request=dict(bank=bank,pixels=base64.b64encode(tile.tobytes()).decode('ascii'))
    result=subprocess.run([node,str(helper)],input=json.dumps(request),text=True,capture_output=True,check=True,timeout=30);proof=json.loads(result.stdout)
    if proof.get('kind')!='delivery-upper-material-probe-v1' or proof.get('sourceRgbSha256')!=row['rgb']['sha256']:raise RuntimeError('Upper material consumer returned unbound evidence')
    proof['nativeUpperReference']=native_reference
    proof['sourceChartSha256']=hashlib.sha256(tile.tobytes()).hexdigest()
    if proof['status']!='accepted':raise OralMeasurementFailure('Upper dental source cannot supply the existing V1 material','upper-material-support',consumer=proof)
    return proof
