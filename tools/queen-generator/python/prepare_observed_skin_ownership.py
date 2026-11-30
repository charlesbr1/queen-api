"""Native skin ownership for hair-confidence exclusion, never an output matte."""
import argparse
import json
import os
from pathlib import Path
import cv2
import numpy as np
from PIL import Image
from fit_observed_hair_outline import checked,record,need


def native_skin_ownership(image,labels):
    need(image.shape==(768,768,3) and labels.shape==(768,768),'Native aligned semantic source required')
    skin=np.isin(labels,[1,7,8,10,11,12,13,14]);hair=labels==17
    ys=np.where(labels==1)[0];need(len(ys)>100,'Native face skin evidence required')
    chin=int(ys.max());gc=np.full(labels.shape,cv2.GC_PR_BGD,np.uint8);gc[skin]=cv2.GC_PR_FGD
    gc[(labels==0)&(np.indices(labels.shape)[0]>chin)]=cv2.GC_PR_FGD
    core=cv2.erode(skin.astype(np.uint8),np.ones((7,7),np.uint8))>0
    hair_core=cv2.erode(hair.astype(np.uint8),np.ones((7,7),np.uint8))>0
    gc[core]=cv2.GC_FGD;gc[hair_core]=cv2.GC_BGD
    gc[:25]=cv2.GC_BGD;gc[:600,:20]=cv2.GC_BGD;gc[:600,-20:]=cv2.GC_BGD
    cv2.setRNGSeed(0);cv2.setNumThreads(2)
    cv2.grabCut(image,gc,None,np.zeros((1,65),np.float64),np.zeros((1,65),np.float64),5,cv2.GC_INIT_WITH_MASK)
    mask=(gc==cv2.GC_FGD)|(gc==cv2.GC_PR_FGD)
    need(not np.any(mask&hair_core),'Native hair core misassigned to skin')
    return np.uint8(mask)*255,dict(nativeChinRow=chin,skinCorePixels=int(core.sum()),hairCorePixels=int(hair_core.sum()),skinPixels=int(mask.sum()))


def prepare(file,output):
    file,output=Path(file).resolve(),Path(output).resolve();scope=Path(os.environ['QUEEN_OFFLINE_STAGE_ROOT']).resolve()
    need(output.is_relative_to(scope) and not output.exists(),'Fresh offline ownership output required')
    spec=json.loads(file.read_text());need(spec['kind']=='queen.observed-native-skin-ownership-input.v1','Explicit native skin ownership input required')
    matte=json.loads(checked(spec['nativeMatte']).read_text());image=cv2.imread(str(checked(matte['sourceNormalized'])));labels=np.array(Image.open(checked(matte['nativeLabels'])))
    mask,metrics=native_skin_ownership(image,labels);output.mkdir();Image.fromarray(mask).save(output/'native-skin-ownership.png')
    rgb=image[:,:,::-1].copy();selected=mask>0;rgb[selected]=np.rint(rgb[selected]*.45+np.array([255,0,60])*.55).astype(np.uint8);Image.fromarray(rgb).save(output/'review.png')
    (output/'preparation-snapshot.py').write_text(Path(__file__).read_text())
    report=dict(kind='queen.observed-native-skin-ownership.v1',input=record(file),tool=record(output/'preparation-snapshot.py'),nativeMatte=spec['nativeMatte'],sourceNormalized=matte['sourceNormalized'],nativeLabels=matte['nativeLabels'],mask=record(output/'native-skin-ownership.png'),review=record(output/'review.png'),metrics=metrics,role='exclude-native-skin-from-observed-hair-confidence',outputAlphaChanged=False,sourceRgbEdited=False,productionAccepted=False)
    (output/'report.json').write_text(json.dumps(report,indent=2)+'\n');return report


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--input',type=Path,required=True);p.add_argument('--output',type=Path,required=True);a=p.parse_args();print(json.dumps(prepare(a.input,a.output)))
