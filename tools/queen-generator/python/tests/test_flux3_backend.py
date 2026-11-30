"""Backend provenance, dispatch and sampling contract without loading any model."""
import contextlib,copy,json,sys,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
from PIL import Image
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import flux3_backend as backend
import photographic_backend as dispatch
import generate_expression_views as expressions
import generate_raw_photo_views as raw
sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'lib/portrait-authoring/python'))
import oral_mask

class Flux3Contract(unittest.TestCase):
 def setUp(self):
  self.temp=tempfile.TemporaryDirectory();self.root=Path(self.temp.name).resolve();self.snapshot=self.root/'snapshot';self.snapshot.mkdir()
  content={n:b'{}' for n in ('modular_model_index.json','transformer/config.json','vae/config.json','text_encoder/config.json','text_encoder/tokenizer.json','text_encoder/tokenizer_config.json','text_encoder/preprocessor_config.json')}
  for folder,index in [('transformer','diffusion_pytorch_model.safetensors.index.json'),('text_encoder','model.safetensors.index.json')]:
   content[folder+'/'+index]=json.dumps({'weight_map':{'a':'part1.safetensors','b':'part2.safetensors'}}).encode()
   content[folder+'/part1.safetensors']=b'weight1';content[folder+'/part2.safetensors']=b'weight2'
  content['vae/model.safetensors']=b'vae';files=[]
  for name,data in content.items():
   p=self.snapshot/name;p.parent.mkdir(exist_ok=True);p.write_bytes(data);r=backend.record(p);files.append(dict(file=name,sha256=r['sha256'],bytes=r['bytes']))
  self.d=dict(schema='queen.flux3-backend.v1',model=backend.MODEL,revision=backend.REVISION,diffusersCommit=backend.DIFFUSERS_COMMIT,versions=backend.VERSIONS,snapshot=str(self.snapshot),files=files)
  self.manifest=self.root/'backend.json';self.bind()
 def tearDown(self):self.temp.cleanup()
 def bind(self):self.manifest.write_text(json.dumps(self.d));self.bound=backend.record(self.manifest)
 def test_missing_second_shard_rejected_before_model_load(self):
  self.d['files']=[e for e in self.d['files'] if e['file']!='transformer/part2.safetensors'];self.bind()
  with self.assertRaisesRegex(ValueError,'shard'):backend.generation_recipe(self.bound)
 def test_changed_descriptor_and_changed_index_rejected(self):
  self.manifest.write_text('{}')
  with self.assertRaises(ValueError):backend.generation_recipe(self.bound)
  self.bind();(self.snapshot/'text_encoder/model.safetensors.index.json').write_text('{}')
  with self.assertRaises(ValueError):backend.generation_recipe(self.bound)
 def test_pins_and_forbidden_operators_cannot_be_relabelled(self):
  r=backend.generation_recipe(self.bound)
  for k,v in [('attentionPolicy','native'),('model','other'),('revision','main'),('steps',4),('guidance',1),('device','cuda'),('seed',True),('promptUpsampler',True),('maskMethod','anything'),('mlxGen','0.38.0')]:
   with self.subTest(k=k),self.assertRaises(ValueError):backend.validate_recipe({**r,k:v})
 def test_backend_is_explicit_and_cache_keys_differ(self):
  with patch.dict('os.environ',{},clear=True):old=expressions.generation_recipe()
  with patch.dict('os.environ',{'QUEEN_FLUX3_BACKEND':str(self.manifest)}):
   new=expressions.generation_recipe();head=raw.generation_recipe()
  self.assertEqual(new['model'],backend.MODEL);self.assertEqual(head['inputMode'],'original-photo-only')
  self.assertEqual(new['helperSha256'],old['helperSha256'])
  self.assertNotEqual(expressions.request_key(old,{},{}),expressions.request_key(new,{},{}))
 def test_int8_recipe_binds_implementation_and_never_matches_bf16_cache(self):
  bf=backend.generation_recipe(self.bound,weights='bfloat16');q=backend.generation_recipe(self.bound,weights=backend.INT8_POLICY)
  self.assertNotIn('weightQuantization',bf);self.assertEqual(q['weightQuantization']['policy'],backend.INT8_POLICY)
  self.assertFalse(dispatch.matches(q,bf));self.assertFalse(dispatch.matches(bf,q));self.assertTrue(dispatch.matches(q,q))
  with self.assertRaises(ValueError):backend.validate_recipe({**q,'weightQuantization':{'policy':'int4'}})
  for weights in ['float16','',False]:
   with self.assertRaises(ValueError):backend.generation_recipe(self.bound,weights=weights)
  with patch.dict('os.environ',{'QUEEN_FLUX3_WEIGHT_POLICY':backend.INT8_POLICY},clear=True):
   with self.assertRaises(ValueError):expressions.generation_recipe()
  altered=copy.deepcopy(q);altered['weightQuantization']['helper']['sha256']='0'*64
  with self.assertRaises(ValueError):backend.validate_recipe(altered)
 def test_a_genuine_int8_head_can_feed_the_next_native_expression(self):
  root=self.root/'root.png';head=self.root/'head.png'
  Image.new('RGB',(1024,1024)).save(root);Image.new('RGB',(768,768)).save(head)
  root_record={k:v for k,v in backend.record(root).items() if k!='bytes'}
  head_hash=backend.record(head)['sha256'];receipt=self.root/'head-receipt.json'
  recipe=backend.generation_recipe(self.bound,weights=backend.INT8_POLICY,input_mode='original-photo-only')
  receipt.write_text(json.dumps(dict(schema='queen.head.raw-photo-generation.v1',status='complete',rawPhotoOnly=True,posedGuideUsed=False,targetPackUsed=False,sourceSha256=root_record['sha256'],recipe=recipe,frames=[dict(sha256=head_hash,sourceSha256=root_record['sha256'])])))
  frame=dict(id='mouth',input=dict(role='native-head-observation',path=str(head),sha256=head_hash,receipt=str(receipt),receiptSha256=backend.record(receipt)['sha256']),expression=dict(jawOpen=1),prompt='Open the mouth.')
  manifest=dict(schema=expressions.SCHEMA,rootPhoto=root_record,frames=[frame])
  self.assertEqual(expressions.validate_manifest(manifest),[frame])
  # Identical implementation copied to another isolated work directory keeps
  # its provenance. Changed implementation bytes must still be rejected.
  copied=self.root/'copied-int8.py';copied.write_bytes(Path(recipe['weightQuantization']['helper']['path']).read_bytes())
  recipe['weightQuantization']['helper']=backend.record(copied);backend.validate_recipe(recipe)
  copied.write_text('changed')
  with self.assertRaises(ValueError):backend.validate_recipe(recipe)
 def test_explicit_runtime_profiles_bind_separate_receipts_and_cache_keys(self):
  old=backend.generation_recipe(self.bound,weights='bfloat16')
  self.d['versions']=backend.RUNTIME_VERSIONS[1].copy();self.bind()
  new=backend.generation_recipe(self.bound,weights='bfloat16')
  self.assertNotEqual(old['backendManifest'],new['backendManifest'])
  self.assertNotEqual(expressions.request_key(old,{},{}),expressions.request_key(new,{},{}))
  with patch.object(backend,'descriptor',return_value=self.d),patch.object(dispatch,'version',side_effect=lambda p:self.d['versions'][p]):
   dispatch.validate_runtime(new)
  with patch.object(backend,'descriptor',return_value=self.d),patch.object(dispatch,'version',side_effect=lambda p:backend.VERSIONS[p]):
   with self.assertRaisesRegex(ValueError,'runtime version differs'):dispatch.validate_runtime(new)
  for change in [dict(torch='2.15.0'),dict(torchvision='0.26.0'),dict(extra='not-pinned')]:
   self.d['versions']={**backend.RUNTIME_VERSIONS[1],**change};self.bind()
   with self.assertRaisesRegex(ValueError,'runtime profile'):backend.generation_recipe(self.bound)
 def test_prompt_profile_uses_only_the_pinned_pair(self):
  import flux3_prompt as pup
  self.assertEqual(pup.runtime_versions({'torch':'2.14.0','transformers':'5.8.1'},prompt_only=True),{'torch':'2.14.0','transformers':'5.8.1'})
  for v in [{'torch':'2.13.0','transformers':'5.8.1'},{'torch':'2.14.0','transformers':'5.9.0'}]:
   with self.assertRaisesRegex(ValueError,'runtime profile'):pup.runtime_versions(v,prompt_only=True)
 def test_four_full_frame_slots_never_acquire_flux2_mask(self):
  r=backend.generation_recipe(self.bound);job={'kind':'floor'}
  for i,seed in enumerate(backend.SEEDS):
   actual=oral_mask.recipe_for(r,job,i);actual=oral_mask.material_retry(actual,job,{'action':'reveal-lower-incisors','materialMeasurement':{'stage':'lower-floor'}},i)
   self.assertEqual(actual['seed'],seed);self.assertNotIn('maskMethod',actual);oral_mask.validate_recipe(actual)
  with self.assertRaises(ValueError):oral_mask.recipe_for(r,job,4)
 def test_native_result_never_resizes_or_overwrites(self):
  p=self.root/'photo.png';r=backend.Result(Image.new('RGB',(768,768)));self.assertEqual(r.save(p),str(p))
  with self.assertRaises(FileExistsError):r.save(p)
  with self.assertRaises(ValueError):backend.Result(Image.new('RGB',(1024,1024))).save(self.root/'wrong.png')
 def test_resident_forces_local_components_and_exact_sampling(self):
  calls={}
  class Generator:
   def __init__(self,device):calls['generatorDevice']=device
   def manual_seed(self,seed):calls['seed']=seed;return self
  class Torch:
   bfloat16='bf16'
   inference_mode=staticmethod(contextlib.nullcontext)
  Torch.Generator=Generator
  calls['order']=[];calls['placements']=[];calls['loads']=[]
  class Part:
   component_names=['weight']
   def __init__(self,name):
    self.name=name;self.components=({'text_encoder':'text_encoder'} if name=='text_encoder' else {'transformer':'transformer'} if name=='denoise' else {'vae':'vae'})
   def init_pipeline(self,path):return self
   def load_components(self,**kw):calls['loads'].append((self.name,kw))
   def to(self,device):calls['placements'].append((self.name,device))
   def __call__(self,**kw):
    calls['order'].append(self.name)
    if calls.get('fail')==self.name:raise RuntimeError('synthetic block failure')
    if self.name=='text_encoder':calls['prompt']=kw['prompt'];return {'embedding':'preserved'}
    if self.name=='denoise':calls['sampling']=kw
    if self.name=='decode':return [Image.new('RGB',(768,768))]
    assert kw['state']['embedding']=='preserved'
    return kw['state']
  class Blocks:
   sub_blocks={name:Part(name) for name in ('text_encoder','vae_encoder','denoise','decode')}
  class Pipeline:
   blocks=Blocks();components={'weight':object(),'transformer':'transformer'}
   def load_components(self,**kw):raise AssertionError('Full pipeline weights must not be loaded together')
  def factory(path,**kw):calls['factory']=(path,kw);return Pipeline()
  with patch.object(backend,'descriptor',return_value=self.d),patch.object(backend,'version',side_effect=lambda p:backend.VERSIONS[p]),patch.object(backend,'configure_attention') as attention,patch.object(backend,'denoise_progress',return_value=contextlib.nullcontext()):
   model=backend.ResidentFlux3(self.bound,pipeline_factory=factory,torch_module=Torch)
   p=self.root/'input.png';Image.new('RGB',(768,768)).save(p)
   model.generate_image(seed=86,prompt='Exact caption',image_paths=[p])
   with self.assertRaises(ValueError):model.generate_image(masked=True,seed=86,prompt='x',image_paths=[p])
  attention.assert_called_once_with('transformer')
  self.assertEqual(calls['factory'][1],{'local_files_only':True,'trust_remote_code':False})
  self.assertEqual([name for name,kw in calls['loads']],['text_encoder','vae_encoder','denoise','decode'])
  self.assertTrue(all(kw==dict(dtype='bf16',local_files_only=True,pretrained_model_name_or_path=str(self.snapshot)) for name,kw in calls['loads']))
  self.assertEqual(calls['sampling']['num_inference_steps'],16);self.assertEqual(calls['prompt'],'Exact caption')
  self.assertEqual(calls['order'],['text_encoder','vae_encoder','denoise','decode'])
  self.assertEqual(calls['placements'],[(n,d) for n in calls['order'] for d in ('mps','cpu')])
  self.assertEqual(calls['generatorDevice'],'cpu')
  calls['fail']='denoise';calls['order']=[];calls['placements']=[]
  with patch.object(backend,'descriptor',return_value=self.d),patch.object(backend,'denoise_progress',return_value=contextlib.nullcontext()),patch.object(backend,'configure_attention'):
   with self.assertRaisesRegex(RuntimeError,'synthetic block failure'):
    model.generate_image(seed=86,prompt='Exact caption',image_paths=[p])
  self.assertEqual(calls['order'],['text_encoder','vae_encoder','denoise'])
  self.assertEqual(calls['placements'][-1],('denoise','cpu'))
  calls['fail']=None
  with patch.object(backend,'descriptor',return_value=self.d),patch.object(backend,'version',side_effect=lambda p:backend.VERSIONS[p]),patch.object(backend,'configure_attention'),patch.object(backend,'denoise_progress',return_value=contextlib.nullcontext()),patch('flux3_int8.quantize_linears',return_value={'policy':backend.INT8_POLICY}) as quantize:
   model=backend.ResidentFlux3(self.bound,weights=backend.INT8_POLICY,pipeline_factory=factory,torch_module=Torch)
   model.generate_image(seed=86,prompt='Exact caption',image_paths=[p])
  self.assertEqual([call.args[0] for call in quantize.call_args_list],['text_encoder','transformer'])
 def test_dental_wording_varies_within_existing_four_slots(self):
  from retry_prompts import flux3_caption
  frames=[flux3_caption({'kind':'floor'},{'prompt':'Exact measured aperture.'},i) for i in range(4)]
  self.assertEqual(len({f['prompt'] for f in frames}),4)
  self.assertTrue(all('Exact measured aperture.' in f['prompt'] for f in frames))
  self.assertIn('incisors',frames[2]['prompt']);self.assertIn('canine',frames[2]['prompt'])
  with self.assertRaises(ValueError):flux3_caption({'kind':'floor'},{'prompt':'x'},4)
 def test_caption_is_explicit_and_idempotent(self):
  text=backend.caption('Both dental rows are visible.');self.assertIn('Both dental rows',text);self.assertEqual(backend.caption(text),text)
if __name__=='__main__':unittest.main()
