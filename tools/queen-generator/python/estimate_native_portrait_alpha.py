#!/usr/bin/env python3
"""Pinned offline MODNet counter-estimate; never an automatic production matte."""
import argparse,json,os,sys,hashlib
from pathlib import Path
import numpy as np
from PIL import Image
from fit_observed_hair_outline import checked,record,need
MODEL_SHA='7c22235f0925deba15d4d63e53afcb654c47055bbcd98f56e393ab2584007ed8'
CODE_COMMIT='28165a451e4610c9d77cfdf925a94610bb2810fb'
CODE_FILES={'src/__init__.py': 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'src/models/__init__.py': 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'src/models/backbones/__init__.py': '28a5fb95f7dcf9e365edbf42c6d2e8ea0ca4839e51fd7f11bd0547d2359fcd96', 'src/models/backbones/mobilenetv2.py': 'e3cc8ad6a9933ba18a17a62d5f887c64e0721240871ea8b48742fb9a8a2c3199', 'src/models/backbones/wrapper.py': '41197be7eb96b8a60dc034b55d8c9340dd682a41441dcf2ce67238955dfa5607', 'src/models/modnet.py': '2f26f5f0915d28bd059a998462b53195dfd33d11e78bd536c632aa1bb8885004'}

def estimate(file,output):
    file=Path(file).resolve();output=Path(output).resolve();scope=Path(os.environ['QUEEN_OFFLINE_STAGE_ROOT']).resolve()
    need(output.is_relative_to(scope) and not output.exists(),'Fresh offline estimate required')
    s=json.loads(file.read_text());need(s['kind']=='queen.native-portrait-alpha-estimation-input.v1','Explicit counter-estimate input required')
    source=checked(s['sourceNormalized']);model=checked(s['model']);need(s['model']['sha256']==MODEL_SHA,'Pinned official photographic model required')
    code=json.loads(checked(s['codeReceipt']).read_text());need(code['commit']==CODE_COMMIT and code['repository']=='https://github.com/ZHKKKe/MODNet' and code['license']=='Apache-2.0','Official pinned code provenance required')
    root=Path(s['codeRoot']).resolve();need(root.is_relative_to(scope),'Code snapshot outside declared offline scope')
    code_records=[]
    for relative,digest in CODE_FILES.items():
        path=root/relative;rec=next((r for r in code['files']if Path(r['path'])==path),None);need(rec is not None and rec['sha256']==digest,'Pinned model source differs');checked({k:rec[k]for k in ['path','sha256','bytes']});code_records.append(rec)
    size=s.get('referenceSize',512);need(size in [512,768],'Explicit bounded inference resolution required')
    image=np.array(Image.open(source).convert('RGB'));need(image.shape==(768,768,3),'Native normalized RGB768 required')
    import torch
    import torch.nn.functional as F
    torch.set_num_threads(2);torch.manual_seed(0);torch.use_deterministic_algorithms(True)
    sys.path.insert(0,str(root));from src.models.modnet import MODNet
    network=MODNet(backbone_pretrained=False)
    state=torch.load(model,map_location='cpu',weights_only=True)
    state={k.removeprefix('module.'):v for k,v in state.items()};network.load_state_dict(state,strict=True);network.eval()
    tensor=torch.from_numpy(image.copy()).permute(2,0,1).unsqueeze(0).float()/127.5-1
    tensor=F.interpolate(tensor,size=(size,size),mode='area')
    with torch.inference_mode():alpha=network(tensor,True)[2];alpha=F.interpolate(alpha,size=(768,768),mode='area')[0,0].numpy()
    need(np.isfinite(alpha).all() and alpha.min()>=0 and alpha.max()<=1,'Invalid estimated alpha')
    output.mkdir();(output/'tool-snapshot.py').write_bytes(Path(__file__).read_bytes());Image.fromarray(np.uint8(np.rint(alpha*255))).save(output/'native-alpha.png');Image.fromarray(np.dstack([image,np.uint8(np.rint(alpha*255))])).save(output/'native-rgba.png')
    need(np.array_equal(np.array(Image.open(output/'native-rgba.png'))[:,:,:3],image),'Native RGB changed')
    result=dict(kind='queen.native-portrait-alpha-estimate.v1',input=record(file),tool=record(output/'tool-snapshot.py'),sourceNormalized=s['sourceNormalized'],model=s['model'],codeReceipt=s['codeReceipt'],codeFiles=code_records,referenceSize=size,normalization='RGB float [-1,1], area resize as official inference',nativeAlpha=record(output/'native-alpha.png'),nativeRgba=record(output/'native-rgba.png'),torchVersion=torch.__version__,execution='CPU offline, backbone pretrained loading disabled, weights_only=True',sourceRgbEdited=False,photosUploaded=False,estimateIsGroundTruth=False,visualAccepted=False,productionAccepted=False)
    (output/'report.json').write_text(json.dumps(result,indent=2)+'\n');return result

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--input',required=True);p.add_argument('--output',required=True);a=p.parse_args();print(json.dumps(estimate(a.input,a.output)))
