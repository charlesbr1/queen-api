"""Bounded source provenance for independently measured native acquisitions.

This module performs no inference and never executes historical producer code.
An acquisition is not a pose-stable neutral correction. Native receipts remain
verbatim; this document only links the root, conditioning and produced image.
"""
from pathlib import Path
import hashlib,json,math,re
from PIL import Image

SCHEMA='queen.head.acquisition-observation.v1'
PIN=dict(model='AbstractFramework/flux.2-klein-4b-4bit',revision='4540c0084d0bcfdd29b19a2b0f62c77bef18f5bd',mlxGen='0.38.0',steps=4,guidance=1,seed=86,size=[768,768],scheduler='flow_match_euler_discrete',canvasPolicy='source-aspect')
def require(ok,message):
 if not ok:raise ValueError(message)
def fingerprint(value):return hashlib.sha256(json.dumps(value,sort_keys=True,separators=(',',':')).encode()).hexdigest()
def exact(value,keys):return isinstance(value,dict) and set(value)==set(keys)
def record(path):
 p=Path(path).resolve();data=p.read_bytes();return dict(path=str(p),sha256=hashlib.sha256(data).hexdigest(),bytes=len(data))
class Reader:
 def __init__(self,mapping=None):
  self.mapping=mapping;self.files={}
 def file(self,row,size=None):
  require(isinstance(row,dict) and isinstance(row.get('path'),str) and Path(row['path']).is_absolute() and isinstance(row.get('sha256'),str) and re.fullmatch(r'[a-f0-9]{64}',row['sha256']) is not None,'Hash-bound absolute record required')
  path=row['path']
  if self.mapping is not None:
   matches=[x for x in self.mapping if x['origin']['path']==path and x['origin']['sha256']==row['sha256']]
   require(len(matches)==1,'Missing or ambiguous private copy');path=matches[0]['local']['path']
  p=Path(path);require(p.is_absolute() and all(not v.is_symlink() for v in [p,*p.parents]),'Unlinked acquisition files required')
  actual=record(path);require(actual['sha256']==row['sha256'] and ('bytes' not in row or actual['bytes']==row['bytes']),'Native acquisition file changed: '+path)
  bound=dict(path=row['path'],sha256=actual['sha256'],bytes=actual['bytes'])
  require(row['path'] not in self.files or self.files[row['path']]==bound,'Conflicting acquisition record');self.files[row['path']]=bound
  if size:
   require(Path(path).suffix.lower()=='.png','Lossless native PNG required')
   with Image.open(path) as image:require(image.mode=='RGB' and image.size==(size,size),'Native RGB dimensions differ')
  return actual
 def json(self,row):return json.loads(Path(self.file(row)['path']).read_text())
def recipe(value,mode):
 if isinstance(value,dict) and value.get('model')=='black-forest-labs/flux-3-image-klein':
  from flux3_backend import validate_recipe
  validate_recipe(value);require(value['inputMode']==mode and value['seed']==86,'Pinned FLUX 3 acquisition mode differs');return
 require(isinstance(value,dict) and all(value.get(k)==v for k,v in PIN.items()) and value.get('inputMode')==mode,'Pinned acquisition recipe differs')
def request(value):
 require(exact(value,['pointId','yaw','pitch','prompt']) and type(value['pointId']) is int and 0<=value['pointId']<=16,'Cardinal acquisition request required')
 require(all(type(value[k]) in (int,float) and math.isfinite(value[k]) and abs(value[k])<=30 for k in ['yaw','pitch']) and ((value['yaw']==0)!=(value['pitch']==0)),'Finite cardinal acquisition angles required')
 require(isinstance(value['prompt'],str) and 0<len(value['prompt'].strip())<=4096,'Exact acquisition prompt required')
def raw(read,e,root,point):
 require(exact(e,['kind','manifest','receipt','helper','support']) and e['kind']=='raw','Explicit original-only raw provenance required')
 m=read.json(e['manifest']);r=read.json(e['receipt']);read.file(e['helper']);read.file(e['support'])
 require(m.get('schema')=='queen.head.raw-photo-input.v1' and m['source']['sha256']==root['sha256'],'Raw parent source differs')
 read.file(m['source'],1024)
 require(r.get('schema')=='queen.head.raw-photo-generation.v1' and r.get('status')=='complete' and r.get('rawPhotoOnly') is True and r.get('posedGuideUsed') is False and r.get('targetPackUsed') is False,'Completed original-only raw receipt required')
 recipe(r['recipe'],'original-photo-only')
 require(r['manifestSha256']==e['manifest']['sha256'] and r['sourceSha256']==root['sha256'] and r['recipe']['helperSha256']==e['helper']['sha256'] and r['recipe']['fixedHelperSha256']==e['support']['sha256'],'Raw lineage differs')
 frames=[f for f in m['frames'] if f['pointId']==point];outputs=[f for f in r['frames'] if f['pointId']==point];require(len(frames)==len(outputs)==1,'Unique raw guide point required')
 f=frames[0];out=outputs[0];request(f)
 require(all(out[k]==f[k] for k in f) and out['sourceSha256']==root['sha256'] and out['requestKey']==fingerprint(dict(recipe=r['recipe'],sourceSha256=root['sha256'],request=f)),'Raw request binding differs')
 image=dict(path=out['rgb'],sha256=out['sha256']);read.file(image,768)
 return image,e['receipt']
def guide(read,e,root,point):
 require(isinstance(e,dict),'Explicit guide required')
 if e.get('kind')=='raw':return raw(read,e,root,point)
 require(e.get('kind')=='neutral-edit' and exact(e,['kind','parent','generation']),'Exactly one standard neutral edit of raw is the only extra guide operator')
 parent,parent_receipt=raw(read,e['parent'],root,point);g=e['generation']
 require(exact(g,['manifest','receipt','helper','support']),'Neutral guide provenance differs')
 m=read.json(g['manifest']);r=read.json(g['receipt']);read.file(g['helper']);read.file(g['support'])
 recipe(r.get('recipe'),'source-native-expression-edit')
 require(r.get('schema')=='queen.face.expression-generation.v1' and r.get('status')=='complete' and r['manifestSha256']==g['manifest']['sha256'] and r['rootPhoto']['sha256']==root['sha256'],'Neutral guide receipt differs')
 require(r['recipe']['helperSha256']==g['helper']['sha256'] and r['recipe']['fixedHelperSha256']==g['support']['sha256'] and len(m['frames'])==len(r['frames'])==1,'Neutral guide code/frames differ')
 require(m.get('schema')=='queen.face.expression-input.v1' and m.get('rootPhoto')==r['rootPhoto'] and m['rootPhoto']['sha256']==root['sha256'] and r.get('posedGuideUsed') is False and r.get('targetPackUsed') is False,'Neutral guide root or native flags differ')
 read.file(m['rootPhoto'],1024)
 f=m['frames'][0];o=r['frames'][0];read.file(f['input'],768)
 require(f['input']['role']=='native-head-observation' and f['input']['sha256']==parent['sha256'] and f['input']['receipt']==parent_receipt['path'] and f['input']['receiptSha256']==parent_receipt['sha256'] and f['expression']=={'blink':0,'jawOpen':0},'Exactly one neutral-only edit of raw guide required')
 require(all(o[k]==f[k] for k in f) and o['requestKey']==fingerprint(dict(recipe=r['recipe'],rootPhoto=m['rootPhoto'],request=f)),'Neutral guide request changed')
 image=dict(path=o['rgb'],sha256=o['sha256']);read.file(image,768);return image,g['receipt']
def validate(document,mapping=None,authorization=None,document_sha=None,compile_inventory=False):
 require(exact(document,['schema','rootPhoto','request','references','recipe','output','provenance','inventory']) and document['schema']==SCHEMA,'Explicit native acquisition document required')
 request(document['request']);read=Reader(mapping);root=document['rootPhoto'];read.file(root,1024);recipe(document['recipe'],'source-native-dual-reference-edit')
 refs=document['references'];require(isinstance(refs,list) and len(refs)==2 and [r.get('role') for r in refs]==['pose-guide','identity'] and all(exact(r,['role','image']) for r in refs),'Ordered pose and identity references required')
 source=refs[0]['image'];read.file(source,768);read.file(refs[1]['image'],1024)
 require(refs[1]['image']['sha256']==root['sha256'] and document['recipe']['referenceImages']==[source['sha256'],root['sha256']],'Acquisition reference identity/order differs')
 g=document['provenance']
 if g.get('kind')=='authorized-observation':
  require(exact(g,['kind','attestation']) and isinstance(authorization,str) and re.fullmatch(r'[a-f0-9]{64}',authorization) is not None and authorization==document_sha,'Explicit job authorization of the author observation SHA is required')
  # The pipeline knows no research/experiment receipt schema. The authoring
  # attestation is an immutable, explicitly authorized evidence attachment.
  read.file(g['attestation']);image=document['output']
 else:
  require(g.get('kind')=='native-acquisition' and exact(g,['kind','manifest','receipt','helper','resident','support','rawHelper']),'Unknown acquisition producer')
  m=read.json(g['manifest']);r=read.json(g['receipt']);read.file(g['helper']);read.file(g['resident']);read.file(g['support']);read.file(g['rawHelper']);rec=r.get('recipe');recipe(rec,'source-native-dual-reference-edit')
  require(exact(m,['schema','rootPhoto','request','guide']) and m.get('schema')=='queen.head.acquisition-input.v1' and m['rootPhoto']==root and m['request']==document['request'],'Acquisition manifest differs')
  parent,_=guide(read,m['guide'],root,document['request']['pointId']);require(parent['sha256']==source['sha256'],'Generated acquisition guide differs')
  require(r.get('schema')=='queen.head.acquisition-generation.v1' and r.get('status')=='complete' and r['manifestSha256']==g['manifest']['sha256'] and r['requestKey']==fingerprint(dict(recipe=rec,manifestSha256=g['manifest']['sha256'])),'Acquisition generation binding differs')
  require(rec==document['recipe'] and rec['helperSha256']==g['helper']['sha256'] and rec['residentSha256']==g['resident']['sha256'] and rec['fixedHelperSha256']==g['support']['sha256'] and rec['rawHelperSha256']==g['rawHelper']['sha256'],'Acquisition code differs')
  require(r['rawPhotoOnly'] is False and r['postComposite'] is False and r['posedGuideUsed'] is False and r['targetPackUsed'] is False,'Acquisition flags differ');image=r['output']
 actual=read.file(image,768);require(document['output']==image,'Acquisition output differs')
 inventory=sorted(read.files.values(),key=lambda x:(x['path'],x['sha256']))
 require((compile_inventory and document['inventory'] is None) or document['inventory']==inventory,'Acquisition inventory is not exact')
 if mapping is not None:
  require(sorted([x['origin'] for x in mapping],key=lambda x:(x['path'],x['sha256']))==inventory and len({x['local']['path'] for x in mapping})==len(mapping),'Private acquisition mapping is not exact')
 return dict(rootPhoto=root,request=document['request'],image=actual,recipe=document['recipe'],inventory=inventory,correctionStableNotClaimed=True)
def validate_reference(ref,root):
 require(exact(ref,['role','path','sha256','receipt','receiptSha256']) and ref['role']=='native-acquired-observation','Explicit acquired observation reference required')
 require(record(ref['receipt'])['sha256']==ref['receiptSha256'],'Acquisition import receipt changed')
 proof=json.loads(Path(ref['receipt']).read_text());folder=Path(ref['receipt']).resolve().parent
 require(exact(proof,['schema','pointId','rootSourceSha256','document','origin','copies','output','inferenceRun','verification','verifier','authorizedObservationSha256']) and proof['schema']=='queen.head.acquisition-import.v1' and type(proof['inferenceRun']) is bool,'Acquisition import contract differs')
 require(proof['rootSourceSha256']==root['sha256'],'Acquisition original differs')
 copies=proof['copies'];require(isinstance(copies,list) and 1<=len(copies)<=1200,'Bounded acquisition copies required')
 require(len({x['origin']['path'] for x in copies})==len(copies) and len({x['local']['path'] for x in copies})==len(copies),'Duplicate acquisition copies')
 for row in [proof['document'],proof['verification'],proof['verifier'],*[x['local'] for x in copies]]:
  p=Path(row['path']);require(p.is_absolute() and not p.is_symlink() and p.resolve().is_relative_to(folder),'Acquisition evidence escaped import folder')
  require(record(p)==row,'Private acquisition evidence changed')
 require(proof['document']['sha256']==proof['origin']['sha256'],'Native observation document rewritten')
 document=json.loads(Path(proof['document']['path']).read_text())
 require(proof['inferenceRun']==(document['provenance']['kind']=='native-acquisition'),'Acquisition inference accounting differs')
 require((proof['authorizedObservationSha256'] is None)==(document['provenance']['kind']=='native-acquisition'),'Acquisition authorization kind differs')
 result=validate(document,copies,authorization=proof['authorizedObservationSha256'],document_sha=proof['document']['sha256'])
 require(len(result['inventory'])==len(copies) and result['rootPhoto']['sha256']==root['sha256'] and result['request']['pointId']==proof['pointId'],'Acquisition copied lineage differs')
 require(result['image']==proof['output'],'Acquisition reference output differs')
 # Observed banks copy accepted PNGs into their own immutable stage. Bind the
 # current pathname by its actual lossless RGB bytes, not by storage location;
 # the original private import and its exact inventory stay fully validated.
 current=Reader().file(ref,768)
 require(current['sha256']==result['image']['sha256'] and current['bytes']==result['image']['bytes'],'Acquisition reference output differs')
 verification=json.loads(Path(proof['verification']['path']).read_text())
 require(verification==dict(schema='queen.head.acquisition-verification.v1',documentSha256=proof['document']['sha256'],result=result),'Acquisition verification differs')
 return result
