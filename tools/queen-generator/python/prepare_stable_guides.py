"""Derived pose guides for local FLUX face repair, never native photographs."""
from pathlib import Path
import argparse,hashlib,json,subprocess
import cv2,numpy as np

sha=lambda p:hashlib.sha256(Path(p).read_bytes()).hexdigest()
def checked(r):
    p=Path(r['path']);assert sha(p)==r['sha256'];return p
def rec(p):return dict(path=str(p.resolve()),sha256=sha(p),bytes=p.stat().st_size)
def save(p,v):p.write_text(json.dumps(v,indent=2)+'\n')
def warp_maps(target,sources,tri):
    maps=np.full((768,768,sources.shape[1]),np.nan,np.float32)
    for t in tri:
        p=target[t];x0,y0=np.maximum(np.ceil(p.min(0)).astype(int),0);x1,y1=np.minimum(np.floor(p.max(0)).astype(int),767)
        if x1<x0 or y1<y0:continue
        yy,xx=np.mgrid[y0:y1+1,x0:x1+1];a=p[1]-p[0];b=p[2]-p[0];x=xx-p[0,0];y=yy-p[0,1];area=a[0]*b[1]-a[1]*b[0]
        assert area>0,'Folded guide geometry';u=(x*b[1]-y*b[0])/area;v=(a[0]*y-a[1]*x)/area;mask=(u>=-1e-7)&(v>=-1e-7)&(u+v<=1+1e-7)
        if mask.any():maps[y0:y1+1,x0:x1+1][mask]=np.stack([1-u[mask]-v[mask],u[mask],v[mask]],axis=1)@sources[t]
    assert np.isfinite(maps).all(),'Incomplete guide rasterization';return maps

def run(file,out):
    data=json.loads(file.read_text());assert data['schema']=='queen.stable-guides.input.v1';prep=json.loads(checked(data['preparation']).read_text());receipt=json.loads(checked(data['preparedReceipt']).read_text())
    assert prep['schema']=='queen.stable-appearance.preparation.v1' and len(prep['observations'])==5 and receipt['status']=='complete'
    fields=np.fromfile(checked(receipt['geometry']['source']),dtype='<f4').reshape(5,-1,2).astype(float);tri=np.fromfile(checked(receipt['geometry']['indices']),dtype='<u4').reshape(-1,3)
    images=[cv2.imread(str(checked(r['rgb']))) for r in prep['observations']];exe=checked(data['rife']);model=checked(data['rifeModel']);cv2.setNumThreads(3);rows=[]
    def rife(a,b,t,dest):
        subprocess.run([str(exe),'-0',str(a),'-1',str(b),'-o',str(dest),'-m',str(model),'--tier','hq','--timesteps',str(t)],check=True,capture_output=True,timeout=120)
        outputs=list(out.glob(dest.stem+'_t*.png'))
        if not dest.exists():assert len(outputs)==1;outputs[0].rename(dest)
        else:assert not outputs
        return dest
    assert 1<=len(data['controls'])<=11 and len({tuple(c) for c in data['controls']})==len(data['controls'])
    for index,(y,p) in enumerate(data['controls']):
        assert np.isfinite([y,p]).all() and 0<abs(y)+abs(p)<=1
        w=np.array([1-abs(y)-abs(p),max(0,-y),max(0,-p),max(0,y),max(0,p)]);active=np.flatnonzero(w>0);assert len(active)>=2
        key=f'face-{index}';dest=out/(key+'.png');target=np.einsum('i,ivc->vc',w,fields)*768-.5;sources=np.concatenate([fields[i]*768-.5 for i in active],axis=1);maps=warp_maps(target,sources,tri);inputs={}
        for k,i in enumerate(active):
            image=cv2.remap(images[i],maps[:,:,2*k],maps[:,:,2*k+1],cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE);f=out/(key+f'-input{i}.png');assert cv2.imwrite(str(f),image);inputs[int(i)]=f
        posed=[i for i in active if i!=0]
        edge=rife(inputs[posed[0]],inputs[posed[1]],w[posed[1]]/(1-w[0]),out/(key+'-edge.png')) if len(posed)==2 else inputs[posed[0]]
        if w[0]>0:rife(inputs[0],edge,1-w[0],dest)
        else:dest.write_bytes(edge.read_bytes())
        rows.append(dict(id=key,control=[y,p],nativeWeights=w.tolist(),rgb=rec(dest)));print(json.dumps(dict(event='derived-guide',index=index,control=[y,p])),flush=True)
    save(out/'receipt.json',dict(schema='queen.stable-guides.v1',status='complete',productionAccepted=False,rawPhotoOnly=False,posedGuideUsed=True,input=rec(file),script=rec(Path(__file__)),rife=rec(exe),rifeModel=rec(model),nativePhotographs=[r['rgb'] for r in prep['observations']],frames=rows))

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--input',required=True,type=Path);p.add_argument('--output',required=True,type=Path);a=p.parse_args();a.output.mkdir(exist_ok=False,parents=True);run(a.input,a.output)
