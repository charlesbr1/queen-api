"""Pinned local FLUX repair of explicitly derived guides, with sealed resume."""
from pathlib import Path
import argparse,json,os,time
from uuid import uuid4
from datetime import datetime,timezone
from importlib.metadata import version
import generate_flux_views as fixed

PROMPT='Repair the malformed nose in this portrait: a single coherent nose with natural nostrils and smooth contours. Fix only the visibly warped facial details and doubled earring. Preserve the existing image, the exact facial pose, OPEN eyes and eye color, mouth, expression, skin texture, hair, shoulders, framing and background. Match the existing soft studio lighting. No sharpening and no added skin texture.'
def checked(r):
    p=Path(r['path']);assert fixed.sha256(p)==r['sha256'];return p
def run(input_file,out,resume):
    data=json.loads(input_file.read_text());assert data['schema']=='queen.stable-repairs.input.v1'
    root=checked(data['rootPhoto']);guide_receipt=checked(data['guides']);guides=json.loads(guide_receipt.read_text());assert guides['schema']=='queen.stable-guides.v1' and guides['status']=='complete' and guides['posedGuideUsed'] is True
    for r in guides['nativePhotographs']:checked(r)
    assert version('mlx-gen')==fixed.MODEL_PACKAGE_VERSION
    recipe=dict(model=fixed.MODEL_REPO,revision=fixed.MODEL_REVISION,packageVersion=version('mlx-gen'),steps=4,guidance=1.,seed=86,size=[768,768],scheduler='flow_match_euler_discrete',canvasPolicy='source-aspect',mlxCacheLimitGB=os.environ.get('MFLUX_MLX_CACHE_LIMIT_GB'))
    model=None;rows=[]
    for row in guides['frames']:
        guide=checked(row['rgb']);folder=out/row['id'];receipt=folder/'receipt.json';rgb=folder/'texture.png'
        expected=dict(schema='queen.face.guided-texture-generation.v1',productionAccepted=False,visualAccepted=False,rawPhotoOnly=False,posedGuideUsed=True,poseGuideIsDerived=True,targetPackUsed=False,rootPhotoEdited=False,rootPhoto=data['rootPhoto'],poseGuide=dict(path=str(guide),sha256=row['rgb']['sha256'],requestedControl=row['control'],nativeWeights=row['nativeWeights']),poseGuideReceipt=data['guides'],prompt=PROMPT,recipe=recipe,scriptSha256=fixed.sha256(__file__),inputOrder=['pose-guide'])
        if receipt.exists():
            assert resume,'Repair destination exists';prior=json.loads(receipt.read_text());assert all(prior.get(k)==v for k,v in expected.items()),'Repair resume recipe changed'
            if prior.get('status')=='complete':assert prior['rgb']['sha256']==fixed.sha256(rgb);rows.append(dict(id=row['id'],control=row['control'],receipt=str(receipt.resolve()),receiptSha256=fixed.sha256(receipt),rgb=prior['rgb']));continue
            assert not rgb.exists(),'Unsealed repair image needs inspection'
            # Preserve the stopped attempt before starting a replacement.
            (folder/('resume-'+str(uuid4())+'.receipt.json')).write_bytes(receipt.read_bytes())
        folder.mkdir(exist_ok=resume);report=dict(expected,status='running');fixed.write_json(receipt,report)
        try:
            if model is None:
                from mflux.models.common.config import ModelConfig
                from mflux.models.flux2.variants import Flux2KleinEdit
                model=Flux2KleinEdit(model_config=ModelConfig.flux2_klein_4b(),model_path=str(fixed.cached_model_snapshot()),quantize=None)
            start=time.perf_counter();result=model.generate_image(seed=86,prompt=PROMPT,image_paths=[guide],num_inference_steps=4,width=768,height=768,guidance=1.,scheduler='flow_match_euler_discrete',canvas_policy='source-aspect');result.save(path=rgb,overwrite=False)
            report.update(status='complete',finishedUtc=datetime.now(timezone.utc).isoformat(),rgb=dict(path=str(rgb.resolve()),sha256=fixed.sha256(rgb)),seconds=time.perf_counter()-start)
        except Exception as error:report.update(status='failed',error=str(error));fixed.write_json(receipt,report);raise
        fixed.write_json(receipt,report);rows.append(dict(id=row['id'],control=row['control'],receipt=str(receipt.resolve()),receiptSha256=fixed.sha256(receipt),rgb=report['rgb']));print(json.dumps(dict(event='repaired-face',id=row['id'],seconds=report['seconds'])),flush=True)
    fixed.write_json(out/'receipt.json',dict(schema='queen.stable-repairs.v1',status='complete',productionAccepted=False,inputSha256=fixed.sha256(input_file),guideReceiptSha256=fixed.sha256(guide_receipt),frames=rows))

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--input',type=Path,required=True);p.add_argument('--output',type=Path,required=True);p.add_argument('--resume',action='store_true');a=p.parse_args();a.output.mkdir(exist_ok=a.resume,parents=True);run(a.input,a.output,a.resume)
