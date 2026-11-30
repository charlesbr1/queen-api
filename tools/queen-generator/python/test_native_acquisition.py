"""CPU-only lineage and one-call producer contract; no model is loaded."""
from pathlib import Path
import copy,json,sys,tempfile,types,unittest
from unittest.mock import patch
from PIL import Image
import native_acquisition as a
import generate_native_acquisition as g

class AcquisitionTests(unittest.TestCase):
 def setUp(self):
  self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);self.d=Path(self.temp.name).resolve()
  self.root=self.image('root',1024);self.pose=self.image('pose',768);self.other=self.image('other',1024,(10,20,30))
  self.helper=self.file('raw.py','raw producer');self.support=self.file('support.py','support')
  self.req=dict(pointId=1,yaw=0,pitch=14,prompt='Preserve the native pose and root eye identity.')
  self.rm=self.json('raw-manifest',dict(schema='queen.head.raw-photo-input.v1',source=self.root,frames=[self.req]))
  rec={**a.PIN,'inputMode':'original-photo-only','helperSha256':self.helper['sha256'],'fixedHelperSha256':self.support['sha256']}
  f={**self.req,'rgb':self.pose['path'],'sha256':self.pose['sha256'],'sourceSha256':self.root['sha256'],'requestKey':a.fingerprint(dict(recipe=rec,sourceSha256=self.root['sha256'],request=self.req))}
  self.rr=self.json('raw-receipt',dict(schema='queen.head.raw-photo-generation.v1',status='complete',rawPhotoOnly=True,posedGuideUsed=False,targetPackUsed=False,recipe=rec,manifestSha256=self.rm['sha256'],sourceSha256=self.root['sha256'],frames=[f]))
  self.raw=dict(kind='raw',manifest=self.rm,receipt=self.rr,helper=self.helper,support=self.support)
 def file(self,name,text):
  p=self.d/name;p.write_text(text);return a.record(p)
 def json(self,name,value):return self.file(name+'.json',json.dumps(value))
 def image(self,name,size,color=(100,120,140)):
  p=self.d/(name+'.png');Image.new('RGB',(size,size),color).save(p);return a.record(p)
 def manifest(self,guide=None):return self.json('acquisition',dict(schema='queen.head.acquisition-input.v1',rootPhoto=self.root,request=self.req,guide=guide or self.raw))
 def produce(self,guide=None):
  calls=[]
  class NativeImage:
   def save(s,path,overwrite):
    if Path(path).exists() and not overwrite:raise FileExistsError(path)
    Image.new('RGB',(768,768),(200,100,90)).save(path);return path
  class Model:
   def __init__(s,*args):pass
   def generate_image(s,**kw):calls.append(kw);return NativeImage()
  module=types.SimpleNamespace(ResidentFlux=Model)
  with patch.dict(sys.modules,{'flux_resident':module}),patch.object(g.fixed,'cached_model_snapshot',return_value=self.d),patch.object(g,'P',self.d):
   # Retained producer code is real; only local resident identity bytes and the
   # model inference are mocked. All generated document validation is real.
   resident=self.d/'lib/portrait-authoring/python/flux_resident.py';resident.parent.mkdir(parents=True,exist_ok=True);resident.write_text('resident fixture')
   raw=self.d/'python/generate_raw_photo_views.py';raw.parent.mkdir(exist_ok=True);raw.write_text('raw fixture')
   document=g.generate(Path(self.manifest(guide)['path']),self.d/'output')
  return document,calls
 def neutral(self):
  helper=self.file('expression.py','expression producer');frame=dict(id='neutral-view-1',input=dict(role='native-head-observation',path=self.pose['path'],sha256=self.pose['sha256'],receipt=self.rr['path'],receiptSha256=self.rr['sha256']),expression=dict(blink=0,jawOpen=0),prompt='Keep the native pose, close lips and open eyes.')
  m=self.json('neutral-manifest',dict(schema='queen.face.expression-input.v1',rootPhoto=self.root,frames=[frame]));recipe={**a.PIN,'inputMode':'source-native-expression-edit','helperSha256':helper['sha256'],'fixedHelperSha256':self.support['sha256']};image=self.image('neutral',768,(110,120,130))
  r=self.json('neutral-receipt',dict(schema='queen.face.expression-generation.v1',status='complete',rootPhoto=self.root,manifestSha256=m['sha256'],posedGuideUsed=False,targetPackUsed=False,recipe=recipe,frames=[{**frame,'rgb':image['path'],'sha256':image['sha256'],'requestKey':a.fingerprint(dict(recipe=recipe,rootPhoto=self.root,request=frame))}]))
  return dict(kind='neutral-edit',parent=self.raw,generation=dict(manifest=m,receipt=r,helper=helper,support=self.support))
 def test_raw_and_neutral_producer_one_call(self):
  document,calls=self.produce(self.neutral());self.assertEqual(len(calls),1);self.assertFalse(calls[0]['masked']);self.assertEqual(calls[0]['image_paths'],[Path(document['references'][0]['image']['path']),Path(self.root['path'])]);self.assertEqual(calls[0]['prompt'],self.req['prompt']);self.assertTrue(a.validate(document)['correctionStableNotClaimed'])
  with self.assertRaisesRegex(ValueError,'Fresh acquisition'):g.generate(Path(self.manifest()['path']),self.d/'output')
 def test_raw_producer(self):
  document,calls=self.produce();self.assertEqual(len(calls),1);self.assertGreater(len(document['inventory']),4);a.validate(document)
 def test_root_mismatch_in_neutral_manifest(self):
  guide=self.neutral();m=json.loads(Path(guide['generation']['manifest']['path']).read_text());m['rootPhoto']=self.other;guide['generation']['manifest']=self.json('bad-neutral',m)
  with self.assertRaises(ValueError):a.guide(a.Reader(),guide,self.root,1)
 def test_neutral_only_exact_one_step(self):
  guide=self.neutral();guide['parent']=copy.deepcopy(guide)
  with self.assertRaisesRegex(ValueError,'raw provenance'):a.guide(a.Reader(),guide,self.root,1)
 def test_binding_tamper_variants(self):
  document,_=self.produce()
  for mutate in [lambda d:d['request'].update(pitch=12),lambda d:d['references'].reverse(),lambda d:d['output'].update(sha256='a'*64),lambda d:d['recipe'].update(seed=88),lambda d:d['inventory'].pop(),lambda d:d['inventory'].append(d['inventory'][0]),lambda d:d['provenance'].update(kind='research-trial')]:
   with self.subTest(mutate=mutate):
    d=copy.deepcopy(document);mutate(d)
    with self.assertRaises(ValueError):a.validate(d)
 def author(self):
  attest=self.file('attestation.txt','Immutable separately audited provenance');output=self.image('authored',768,(90,60,30));recipe={**a.PIN,'inputMode':'source-native-dual-reference-edit','referenceImages':[self.pose['sha256'],self.root['sha256']]}
  d=dict(schema=a.SCHEMA,rootPhoto=self.root,request=self.req,references=[dict(role='pose-guide',image=self.pose),dict(role='identity',image=self.root)],recipe=recipe,output=output,provenance=dict(kind='authorized-observation',attestation=attest),inventory=None)
  d['inventory']=a.validate(d,authorization='a'*64,document_sha='a'*64,compile_inventory=True)['inventory'];return d
 def test_author_requires_exact_job_document_sha(self):
  d=self.author();self.assertEqual(len(d['inventory']),4)
  for auth in [None,'b'*64]:
   with self.assertRaisesRegex(ValueError,'authorization'):a.validate(d,authorization=auth,document_sha='a'*64)
  a.validate(d,authorization='a'*64,document_sha='a'*64)
 def test_private_mapping_cannot_hide_extra_or_missing_inventory(self):
  d=self.author();mapping=[]
  for i,r in enumerate(d['inventory']):
   p=self.d/f'copy-{i}{Path(r["path"]).suffix}';p.write_bytes(Path(r['path']).read_bytes());mapping.append(dict(origin=r,local=a.record(p)))
  a.validate(d,mapping,authorization='a'*64,document_sha='a'*64)
  with self.assertRaisesRegex(ValueError,'Missing'):a.validate(d,mapping[1:],authorization='a'*64,document_sha='a'*64)
 def import_proof(self):
  d=self.author();folder=self.d/'import';folder.mkdir();document=folder/'observation.json';document.write_text(json.dumps(d));doc=a.record(document);copies=[]
  for i,r in enumerate(d['inventory']):
   file=folder/f'copy-{i}{Path(r["path"]).suffix}';file.write_bytes(Path(r['path']).read_bytes());copies.append(dict(origin=r,local=a.record(file)))
  result=a.validate(d,copies,authorization=doc['sha256'],document_sha=doc['sha256']);verification=folder/'verification.json';verification.write_text(json.dumps(dict(schema='queen.head.acquisition-verification.v1',documentSha256=doc['sha256'],result=result)));verifier=folder/'verify.py';verifier.write_text('current pinned verifier evidence')
  proof=dict(schema='queen.head.acquisition-import.v1',pointId=1,rootSourceSha256=self.root['sha256'],document=doc,origin=doc,copies=copies,output=result['image'],inferenceRun=False,verification=a.record(verification),verifier=a.record(verifier),authorizedObservationSha256=doc['sha256']);receipt=folder/'import.json';receipt.write_text(json.dumps(proof));ref=dict(role='native-acquired-observation',path=result['image']['path'],sha256=result['image']['sha256'],receipt=str(receipt),receiptSha256=a.record(receipt)['sha256']);return proof,receipt,ref
 def test_expression_preparation_checks_acquired_anchor_receipt(self):
  from prepare_expression_tracks import generation
  proof,receipt,ref=self.import_proof()
  anchor=dict(rgb=proof['output'],nativeAcquisition=dict(schema='queen.head.acquired-observation.v1',receipt=a.record(receipt)))
  expression=dict(id='jaw-1',sha256=proof['output']['sha256'],expression=dict(jawOpen=1),input=ref)
  native=dict(schema='queen.face.expression-generation.v1',status='complete',targetPackUsed=False,posedGuideUsed=False,rootPhoto=self.root,recipe=a.PIN,frames=[expression])
  frame=dict(anchor=1,channel='jawOpen',generationId='jaw-1',rgb=proof['output'],generationReceipt=self.json('expression',native))
  generation(frame,self.root['sha256'],anchor)
  changed=copy.deepcopy(anchor);changed['nativeAcquisition']['receipt']['sha256']='0'*64
  with self.assertRaisesRegex(ValueError,'Input type/hash'):generation(frame,self.root['sha256'],changed)
  changed=copy.deepcopy(anchor);changed['nativeCorrection']=dict(schema='anything')
  with self.assertRaisesRegex(ValueError,'Ambiguous'):generation(frame,self.root['sha256'],changed)
  native['frames'][0]['input']['role']='native-head-observation';frame['generationReceipt']=self.json('wrong-expression',native)
  with self.assertRaisesRegex(ValueError,'does not match'):generation(frame,self.root['sha256'],anchor)
 def test_observed_bank_copy_keeps_original_proof(self):
  from generate_expression_views import validate_manifest
  proof,receipt,ref=self.import_proof();original_proof=receipt.read_bytes()
  copied=self.d/'observed-bank'/'4.rgb.png';copied.parent.mkdir();copied.write_bytes(Path(ref['path']).read_bytes());current={**ref,'path':str(copied)}
  result=a.validate_reference(current,self.root)
  self.assertEqual(result['image'],proof['output']);self.assertEqual(receipt.read_bytes(),original_proof)
  m=dict(schema='queen.face.expression-input.v1',rootPhoto={k:self.root[k] for k in ['path','sha256']},frames=[dict(id='down-mouth',input=current,expression=dict(jawOpen=1),prompt='Open the mouth at the same observed head pose.')])
  self.assertEqual(len(validate_manifest(m)),1)
  from prepare_expression_tracks import generation
  anchor=dict(rgb=a.record(copied),nativeAcquisition=dict(schema='queen.head.acquired-observation.v1',receipt=a.record(receipt)))
  native=dict(schema='queen.face.expression-generation.v1',status='complete',targetPackUsed=False,posedGuideUsed=False,rootPhoto=m['rootPhoto'],recipe=a.PIN,frames=[dict(id='down-mouth',sha256=proof['output']['sha256'],expression=dict(jawOpen=1),input=current)])
  frame=dict(anchor=4,channel='jawOpen',generationId='down-mouth',rgb=proof['output'],generationReceipt=self.json('copied-expression',native))
  generation(frame,self.root['sha256'],anchor)
  # A matching path/hash in the caller cannot replace the original bound image.
  altered=self.image('other-native',768,(1,2,3));substituted={**current,'path':altered['path'],'sha256':altered['sha256']}
  with self.assertRaisesRegex(ValueError,'reference output differs'):a.validate_reference(substituted,self.root)
  copied.write_bytes(Path(altered['path']).read_bytes())
  with self.assertRaisesRegex(ValueError,'file changed'):a.validate_reference(current,self.root)
 def test_observed_bank_copy_rejects_symlink_and_tampered_origin(self):
  proof,receipt,ref=self.import_proof();copied=self.d/'4.rgb.png';copied.write_bytes(Path(ref['path']).read_bytes());current={**ref,'path':str(copied)}
  link=self.d/'linked-copy.png';link.symlink_to(copied)
  with self.assertRaisesRegex(ValueError,'Unlinked'):a.validate_reference({**current,'path':str(link)},self.root)
  parent=self.d/'linked-dir';parent.symlink_to(self.d,target_is_directory=True)
  with self.assertRaisesRegex(ValueError,'Unlinked'):a.validate_reference({**current,'path':str(parent/'4.rgb.png')},self.root)
  origin=Path(proof['output']['path']);origin.write_bytes(b'changed original evidence')
  with self.assertRaises(ValueError):a.validate_reference(current,self.root)
 def test_import_proof_mutations(self):
  proof,receipt,ref=self.import_proof();a.validate_reference(ref,self.root)
  for mutate in [lambda p:p.update(inferenceRun=True),lambda p:p.update(authorizedObservationSha256=None),lambda p:p['copies'].append(p['copies'][0]),lambda p:p['copies'].pop(),lambda p:p.update(rootSourceSha256='b'*64),lambda p:p['output'].update(sha256='a'*64)]:
   with self.subTest(mutate=mutate):
    changed=copy.deepcopy(proof);mutate(changed);receipt.write_text(json.dumps(changed));r={**ref,'receiptSha256':a.record(receipt)['sha256']}
    with self.assertRaises(ValueError):a.validate_reference(r,self.root)
 def test_extra_private_mapping_rejected(self):
  d=self.author();mapping=[dict(origin=r,local=r) for r in d['inventory']];extra=self.file('unused.txt','unused');mapping.append(dict(origin=extra,local=extra))
  with self.assertRaisesRegex(ValueError,'mapping is not exact'):a.validate(d,mapping,authorization='a'*64,document_sha='a'*64)
 def test_neutral_parent_private_copy_is_same_content(self):
  guide=self.neutral();m=json.loads(Path(guide['generation']['manifest']['path']).read_text());f=m['frames'][0];duplicate=self.d/'parent-copy.png';duplicate.write_bytes(Path(self.pose['path']).read_bytes());f['input']['path']=str(duplicate);mrecord=self.json('copied-neutral-manifest',m);r=json.loads(Path(guide['generation']['receipt']['path']).read_text());r['manifestSha256']=mrecord['sha256'];r['frames'][0].update(f);r['frames'][0]['requestKey']=a.fingerprint(dict(recipe=r['recipe'],rootPhoto=self.root,request=f));guide['generation'].update(manifest=mrecord,receipt=self.json('copied-neutral-receipt',r));a.guide(a.Reader(),guide,self.root,1)
 def test_output_must_be_lossless_native_rgb(self):
  d=self.author();p=Path(d['output']['path']);Image.new('RGBA',(768,768)).save(p);d['output']=a.record(p)
  with self.assertRaisesRegex(ValueError,'RGB dimensions'):a.validate(d,authorization='a'*64,document_sha='a'*64)
 def test_symbolic_link_is_rejected(self):
  p=self.d/'linked.png';p.symlink_to(self.root['path'])
  with self.assertRaisesRegex(ValueError,'Unlinked'):a.Reader().file({**self.root,'path':str(p)},1024)
if __name__=='__main__':unittest.main()
