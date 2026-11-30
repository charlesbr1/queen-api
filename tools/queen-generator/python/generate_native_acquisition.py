"""One new full-frame native observation, conditioned by a pose guide and root.

Its angle is measured independently afterward; no pose-stable correction claim.
"""
from pathlib import Path
import argparse,json,sys,time
from datetime import datetime,timezone
import generate_flux_views as fixed
import photographic_backend as backend
from generate_raw_photo_views import save_native_frame
from native_acquisition import PIN,Reader,guide,request,validate,record,fingerprint,require,SCHEMA
P=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(P/'lib/portrait-authoring/python'))
def generate(manifest,out):
 require(not out.exists(),'Fresh acquisition output required')
 m=json.loads(manifest.read_text());require(set(m)=={'schema','rootPhoto','request','guide'} and m['schema']=='queen.head.acquisition-input.v1','Explicit new acquisition input required');request(m['request'])
 reader=Reader();reader.file(m['rootPhoto'],1024);parent,_=guide(reader,m['guide'],m['rootPhoto'],m['request']['pointId'])
 helper=record(__file__);resident=record(P/'lib/portrait-authoring/python/flux_resident.py');support=record(fixed.__file__);raw_helper=record(P/'python/generate_raw_photo_views.py')
 base=backend.selected_recipe({**PIN,'inputMode':'source-native-dual-reference-edit','helperSha256':helper['sha256'],'fixedHelperSha256':support['sha256']})
 recipe={**base,'inputMode':'source-native-dual-reference-edit','referenceImages':[parent['sha256'],m['rootPhoto']['sha256']],'helperSha256':helper['sha256'],'residentSha256':resident['sha256'],'fixedHelperSha256':support['sha256'],'rawHelperSha256':raw_helper['sha256']}
 binding=dict(recipe=recipe,manifestSha256=record(manifest)['sha256']);out.mkdir(parents=True);started=time.perf_counter()
 r=dict(schema='queen.head.acquisition-generation.v1',status='running',recipe=recipe,manifestSha256=binding['manifestSha256'],requestKey=fingerprint(binding),rawPhotoOnly=False,postComposite=False,posedGuideUsed=False,targetPackUsed=False,startedUtc=datetime.now(timezone.utc).isoformat())
 fixed.write_json(out/'receipt.json',r)
 try:
  if recipe.get('backend') in ('diffusers-flux3-distilled-v1','mflux-flux3-distilled-v1'):model=backend.load_model(recipe)
  else:
   from flux_resident import ResidentFlux
   model=ResidentFlux(fixed.cached_model_snapshot())
  image=model.generate_image(masked=False,seed=recipe['seed'],prompt=m['request']['prompt'],image_paths=[Path(parent['path']),Path(m['rootPhoto']['path'])],num_inference_steps=recipe['steps'],width=768,height=768,guidance=recipe['guidance'],scheduler=recipe['scheduler'],canvas_policy=recipe['canvasPolicy'])
  rgb=out/'observation.png';save_native_frame(image,rgb);r.update(status='complete',output=record(rgb))
 except BaseException as error:r.update(status='failed',error={'type':type(error).__name__,'message':str(error)});raise
 finally:r.update(finishedUtc=datetime.now(timezone.utc).isoformat(),seconds=time.perf_counter()-started);fixed.write_json(out/'receipt.json',r)
 document=dict(schema=SCHEMA,rootPhoto=m['rootPhoto'],request=m['request'],references=[dict(role='pose-guide',image=parent),dict(role='identity',image=m['rootPhoto'])],recipe=recipe,provenance=dict(kind='native-acquisition',manifest=record(manifest),receipt=record(out/'receipt.json'),helper=helper,resident=resident,support=support,rawHelper=raw_helper),output=r['output'],inventory=None)
 document['inventory']=validate(document,compile_inventory=True)['inventory'];validate(document);fixed.write_json(out/'observation.json',document)
 return document
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--manifest',type=Path,required=True);p.add_argument('--output',type=Path,required=True);a=p.parse_args();generate(a.manifest,a.output)
