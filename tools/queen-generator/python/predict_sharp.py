"""Photo-only SHARP diagnostic. Predict static 3D; no target rig is read."""
import argparse,json,hashlib,gc,time,os,socket,subprocess
from pathlib import Path
p=argparse.ArgumentParser();p.add_argument('--checkpoint',type=Path,required=True);p.add_argument('--output',type=Path,required=True);p.add_argument('--focal-mm',type=float);p.add_argument('--identities',nargs='+',required=True);p.add_argument('--atlas',type=Path,required=True);a=p.parse_args()
P=Path(__file__).resolve().parents[1];repo=P.parents[1]
a.checkpoint=a.checkpoint.resolve();a.atlas=a.atlas.resolve();a.output=a.output.resolve();a.output.mkdir()
os.environ.update(HF_HUB_OFFLINE='1',TRANSFORMERS_OFFLINE='1')
def denied(*args,**kwargs):raise RuntimeError('Network disabled for photo-only inference')
socket.socket.connect=denied;socket.create_connection=denied
import torch,numpy as np
from sharp.models import create_predictor,PredictorParams
from sharp.cli.predict import predict_image
from sharp.utils import io
from sharp.utils.gaussians import save_ply

def sha(path):
 with open(path,'rb') as stream:return hashlib.file_digest(stream,'sha256').hexdigest()
torch.set_num_threads(4);device=torch.device('mps');assert torch.backends.mps.is_available()
checkpoint_sha=sha(a.checkpoint);started=time.perf_counter()
state=torch.load(a.checkpoint,map_location='cpu',weights_only=True,mmap=True)
model=create_predictor(PredictorParams());model.load_state_dict(state,assign=True);del state;gc.collect();model.eval().to(device)
records=[]
for who in a.identities:
 atlas=a.atlas;meta=json.loads((atlas/'atlas.json').read_text());prior=json.loads((atlas.parent/'generation-inputs.json').read_text())
 assert sha(atlas/'atlas.json')==prior['atlas']['sha256'];assert sha(meta['source'])==meta['sourceSha256']
 # Crop is the exact existing local source-photo crop, not a reference render.
 photo=atlas/'source-crop.png';image,_,focal=io.load_rgb(photo)
 if a.focal_mm is not None:focal=a.focal_mm*np.hypot(image.shape[1],image.shape[0])/np.hypot(36,24)
 tick=time.perf_counter();print('Predicting',who,'focal',focal,flush=True)
 with torch.no_grad():gaussians=predict_image(model,image,focal,device)
 torch.mps.synchronize();output=a.output/f'{who}.ply';save_ply(gaussians,focal,image.shape[:2],output)
 records.append({'identity':who,'source':meta['source'],'sourceSha256':meta['sourceSha256'],'photoCrop':str(photo),'cropSha256':sha(photo),'atlasSha256':sha(atlas/'atlas.json'),'focalPixels':focal,'width':image.shape[1],'height':image.shape[0],'ply':str(output),'plySha256':sha(output),'seconds':time.perf_counter()-tick,'gaussians':int(gaussians.mean_vectors.shape[-2]),'mpsAllocatedBytes':torch.mps.current_allocated_memory()})
 (a.output/'receipt.json').write_text(json.dumps({'scope':'photo-only static novel-view diagnostic, no .queen candidate','checkpointSha256':checkpoint_sha,'torch':torch.__version__,'device':'mps','dtype':'float32','focalOverrideMM':a.focal_mm,'records':records,'seconds':time.perf_counter()-started},indent=2))
 del gaussians;gc.collect();torch.mps.empty_cache();print(who,'done',flush=True)
