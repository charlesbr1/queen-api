#!/usr/bin/env python3
"""Own the native raw bank; prepare only the original neutral at 768 pixels."""
from pathlib import Path
import argparse,hashlib,json,shutil
from PIL import Image
from observed_bank import validate_bank
from prepare_head_media import json_write
from normalize_preserved_image import normalize,record

def sha(p):return hashlib.sha256(Path(p).read_bytes()).hexdigest()
def prepare(manifest,out):
    if out.exists():raise FileExistsError('Fresh bank destination required')
    if manifest.suffix.lower()!='.json':raise ValueError('JSON raw bank required')
    data=json.loads(manifest.read_text());rows,_,_=validate_bank(data)
    for i,row in enumerate(rows):
        p=Path(row['rgb']['path'])
        if p.suffix.lower()!='.png' or p.resolve().suffix.lower()!='.png' or sha(p)!=row['rgb']['sha256']:raise ValueError('Unchanged PNG source required')
        with Image.open(p) as im:
            if im.mode not in ('RGB','RGBA') or im.size!=((1024,1024)if i==0 else(768,768)):raise ValueError('Original crop1024 and native views768 required')
    out.mkdir(parents=True)
    for i,row in enumerate(rows):
        src=Path(row['rgb']['path']);dest=out/f'{i}.rgb.png';row['source']={'path':str(src.resolve()),'sha256':sha(src)}
        with Image.open(src) as im:native_alpha=im.mode=='RGBA'
        if native_alpha:
            receipt=out/f'{i}.normalization.json'
            normal=normalize(src,dest,receipt,True)
            if row.get('sourcePreparationReceipt'):
                normal['sourcePreparation']=row['sourcePreparationReceipt'];json_write(receipt,normal)
            row['nativeAlphaEvidence']=record(receipt)
            row['sourcePreparation']='same principal/native observation; straight RGB and alpha transported separately'
        elif i==0:
            with Image.open(src)as im:im.resize((768,768),Image.Resampling.LANCZOS).save(dest)
            row['sourcePreparation']='original-only resize1024to768Lanczos'
        else:shutil.copyfile(src,dest);row['sourcePreparation']='native PNG byte-identical copy'
        row['rgb']={'path':str(dest.resolve()),'sha256':sha(dest),'bytes':dest.stat().st_size}
    json_write(out/'selected-raw.json',data)
    json_write(out/'receipt.json',{'schema':'queen.observed.bank-preparation.v1','status':'complete','inputSha256':sha(manifest),'bankSha256':sha(out/'selected-raw.json'),'nodes':len(rows),'targetPackUsed':False,'sourceRgbWarped':False})
if __name__=='__main__':
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--manifest',type=Path,required=True);ap.add_argument('--output',type=Path,required=True);a=ap.parse_args();prepare(a.manifest,a.output)
