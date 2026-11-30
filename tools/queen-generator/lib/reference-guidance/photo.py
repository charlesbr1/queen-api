"""One FLUX3 Q4 photograph from an authenticated experimental reference cell."""
import json,sys,time
from pathlib import Path
sys.dont_write_bytecode=True
TOOL=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(TOOL/'python'))
from contract import read,record,verify,validate_plan,caption_text
from flux3_mlx_backend import ResidentFlux3MLX,generation_recipe
job_path=Path(sys.argv[1]);job=json.loads(job_path.read_text());plan=read(job['plan']);validate_plan(plan)
frame=next(f for f in plan['frames'] if f['id']==job['frameId'])
text=caption_text(plan,frame,job['captionRequest'],job['captionReceipt'],job['captionBackend'],job['captionHelper'])
out=job_path.parent/'photograph';out.mkdir()
recipe=generation_recipe(job['photoBackend'],bits=4,seed=plan['seed'],input_mode='source-native-dual-reference-edit' if len(frame['references'])==2 else 'original-photo-only')
r=dict(schema='queen.reference-guided-photograph.v1',status='running',plan=job['plan'],invocation=record(job_path),frame=frame,captionRequest=job['captionRequest'],captionReceipt=job['captionReceipt'],effectivePrompt=text,recipe=recipe,acceptedArchiveUsed=frame['arm']!='none',actualInputSemantics='prepared-original-plus-explicit-v1-render' if frame['arm']!='none' else 'prepared-original-only',singlePhotoAutonomyEvidence=False,visualAccepted=False)
def save():
    tmp=out/'receipt.tmp';tmp.write_text(json.dumps(r,indent=2)+'\n');tmp.replace(out/'receipt.json')
save()
try:
    # Retain the existing narrow contradiction guard; no quality thresholds change.
    if frame['kind']=='oral':
        sys.path.insert(0,str(TOOL/'lib/portrait-authoring/python'))
        from prompt_expansion import caption_contract_refusal
        refusal=caption_contract_refusal({'kind':'mandible'},{'prompt':text},'parted-lips-short-speech-v5')
        if refusal:
            r.update(status='caption-refused',refusal=refusal);save();sys.exit(2)
    model=ResidentFlux3MLX(job['photoBackend'],bits=4)
    started=time.perf_counter()
    result=model.generate_image(seed=plan['seed'],prompt=text,image_paths=[verify(v) for v in frame['references']])
    r['seconds']=time.perf_counter()-started
    if result.image.mode!='RGB' or result.image.size!=(768,768):raise ValueError('Native RGB768 result required')
    image=out/'image.png';result.image.save(image);r['image']=record(image)
    validate_plan(plan);caption_text(plan,frame,job['captionRequest'],job['captionReceipt'],job['captionBackend'],job['captionHelper'])
    r['status']='complete';save()
    print(json.dumps({'id':frame['id'],'status':'complete','image':r['image'],'seconds':r['seconds']}),flush=True)
except BaseException as error:
    if r['status']!='caption-refused':r.update(status='failed',error={'type':type(error).__name__,'message':str(error)});save()
    raise
