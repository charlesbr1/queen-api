"""Decode exact existing native PNGs and compose logical head boards, no render."""
import argparse,hashlib,json,pathlib,platform
from PIL import Image,ImageDraw,__version__ as pillow_version

def record(path):
    path=pathlib.Path(path);data=path.read_bytes()
    return {'path':str(path),'sha256':hashlib.sha256(data).hexdigest(),'bytes':len(data)}

def main():
    p=argparse.ArgumentParser();p.add_argument('--manifest',required=True);p.add_argument('--output-dir',required=True);a=p.parse_args()
    manifest=json.loads(pathlib.Path(a.manifest).read_text());out=pathlib.Path(a.output_dir)
    if manifest.get('schema')!='queen.logical-native-head-image-mapping.v1':raise ValueError('Explicit logical head mapping required')
    rows=[];boards=[];board=None;layout=[]
    for i,row in enumerate(manifest['rows']):
        item=row['image'];actual=record(item['path'])
        if actual!=item:raise ValueError('Source PNG hash/bytes changed')
        with Image.open(item['path']) as source:rgba=source.convert('RGBA')
        if rgba.size!=(768,768) or hashlib.sha256(rgba.tobytes()).hexdigest()!=row['rgbaSha256']:raise ValueError('Decoded full native RGBA differs')
        if i%6==0:board=Image.new('RGBA',(1536,2376),(0,0,0,0));layout=[]
        x=(i%2)*768;y=((i%6)//2)*792;board.paste(rgba,(x,y))
        ImageDraw.Draw(board).text((x+4,y+774),row['logicalHeadJob']+' | '+row['source']['kind'],fill=(180,180,180,255))
        layout.append({'logicalHeadJob':row['logicalHeadJob'],'rect':[x,y,768,768],'sourceImage':actual,'scale':1})
        rows.append({'logicalHeadJob':row['logicalHeadJob'],'image':actual,'rgbaSha256':row['rgbaSha256'],'decodedRGBAExact':True,'reused':row['reused']})
        if i%6==5 or i==len(manifest['rows'])-1:
            target=out/('head-native-board-%02d.png'%(len(boards)+1))
            if target.exists():raise ValueError('New board output required')
            board.save(target);boards.append({'image':record(target),'panels':layout,'nativeScale':1})
    result={'schema':'queen.decoded-logical-head-images.v1','decodedRGBAVerified':True,'rows':rows,'boards':boards,'python':platform.python_version(),'pillow':pillow_version,'sourcePNGsCopied':False,'newCaptureClaimed':False,'visualAccepted':False}
    target=out/'decoded-images-and-boards.json'
    with target.open('x') as f:json.dump(result,f,indent=2);f.write('\n')

if __name__=='__main__':main()
