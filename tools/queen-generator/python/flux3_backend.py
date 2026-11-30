"""Pinned, offline FLUX 3 photographic acquisition for the Queen generator.

This backend emits native RGB images. It neither composites a mouth mask nor
claims that a spatial prompt locks pixels. Every result needs the same existing
pose, aperture and material measurements before use.
"""
import hashlib,json,os,time
from contextlib import contextmanager
from pathlib import Path
from importlib.metadata import version

MODEL='black-forest-labs/flux-3-image-klein'
REVISION='55d9cc2b0d33255ccd4fe1c9724bc3754de0ae96'
DIFFUSERS_COMMIT='7ecb1e1b4fe500be7fb7381a7bb79a24d7fa3941'
VERSIONS={'torch':'2.11.0','torchvision':'0.26.0','diffusers':'0.41.0.dev0','transformers':'5.8.1','accelerate':'1.13.0','safetensors':'0.8.0','huggingface-hub':'1.33.0'}
RUNTIME_VERSIONS=(VERSIONS,{**VERSIONS,'torch':'2.14.0','torchvision':'0.29.0'})

def runtime_versions(versions,*,prompt_only=False):
 # An explicit descriptor selects one complete pinned profile. Never accept a
 # minimum version, a mixed Torch/torchvision pair or an implicit upgrade.
 for profile in RUNTIME_VERSIONS:
  expected={k:profile[k] for k in ('torch','transformers')} if prompt_only else profile
  if versions==expected:return dict(expected)
 raise ValueError('Pinned FLUX 3 runtime profile required')

CORE=dict(model=MODEL,revision=REVISION,backend='diffusers-flux3-distilled-v1',diffusersCommit=DIFFUSERS_COMMIT,
          steps=16,guidance=None,size=[768,768],scheduler='flux3-distilled-flow-map',canvasPolicy='source-aspect',
          dtype='bfloat16',device='mps',promptUpsampler=False,executionPolicy='lazy-sequential-components-v2',attentionPolicy='sdpa-query-chunks-256-v1')
SEEDS=(86,42,1729,31415)
INT8_POLICY='mps-rowwise-int8-weight-bf16-activation-v1'

def weight_policy(value=None):
 value=os.environ.get('QUEEN_FLUX3_WEIGHT_POLICY','bfloat16') if value is None else value
 if value not in ('bfloat16',INT8_POLICY):raise ValueError('Explicit BF16 or native INT8 weight policy required')
 return value

def quantization_record(policy):
 return None if policy=='bfloat16' else dict(policy=policy,helper=record(Path(__file__).resolve().parent/'flux3_int8.py'))

def record(file):
 p=Path(file)
 if not p.is_absolute() or any(v.is_symlink() for v in (p,*p.parents)):raise ValueError('Unlinked absolute backend evidence required')
 h=hashlib.sha256();size=0
 with p.open('rb') as f:
  for b in iter(lambda:f.read(4*1024*1024),b''):h.update(b);size+=len(b)
 return dict(path=str(p),sha256=h.hexdigest(),bytes=size)

def verify(r):
 actual=record(r['path'])
 if actual!=r:raise ValueError('FLUX 3 evidence changed')
 return Path(r['path'])

def descriptor(bound,*,verify_files=False):
 file=verify(bound);d=json.loads(file.read_text())
 if (d.get('schema')!='queen.flux3-backend.v1' or d.get('model')!=MODEL or d.get('revision')!=REVISION
     or d.get('diffusersCommit')!=DIFFUSERS_COMMIT):
  raise ValueError('Pinned FLUX 3 backend descriptor required')
 runtime_versions(d.get('versions'))
 root=Path(d['snapshot']);entries=d.get('files',[])
 if not root.is_absolute() or root.is_symlink() or not entries or len({e['file'] for e in entries})!=len(entries):raise ValueError('Complete unique FLUX 3 snapshot required')
 names={e['file'] for e in entries}
 if not {'modular_model_index.json','transformer/config.json','transformer/diffusion_pytorch_model.safetensors.index.json','vae/config.json','text_encoder/config.json','text_encoder/model.safetensors.index.json','text_encoder/tokenizer.json','text_encoder/tokenizer_config.json','text_encoder/preprocessor_config.json'}<=names:raise ValueError('Missing native FLUX 3 component configuration')
 for folder in ('transformer','vae','text_encoder'):
  if not any(n.startswith(folder+'/') and n.endswith('.safetensors') for n in names):raise ValueError('Missing FLUX 3 weights')
 for e in entries:
  rel=Path(e['file'])
  if rel.is_absolute() or '..' in rel.parts:raise ValueError('Backend file escaped its snapshot')
  if verify_files:verify(dict(path=str(root/rel),sha256=e['sha256'],bytes=e['bytes']))
 # Each sharded component must name every shard; a partial model is not ready.
 for name in names:
  if name.endswith('.safetensors.index.json'):
   entry=next(e for e in entries if e['file']==name)
   index=verify(dict(path=str(root/name),sha256=entry['sha256'],bytes=entry['bytes']))
   shards=set(json.loads(index.read_text())['weight_map'].values())
   if not shards or any(str(Path(name).parent/shard) not in names for shard in shards):
    raise ValueError('Missing indexed FLUX 3 weight shard')
 if verify_files:
  import diffusers
  code=Path(diffusers.__file__).parent
  actual={str(p) for p in code.rglob('*.py')}
  if not actual or actual!={r['path'] for r in d.get('runtimeFiles',[])}:
   raise ValueError('Authenticated installed Diffusers source required')
  for r in d['runtimeFiles']:verify(r)
 return d

def generation_recipe(bound=None,*,seed=86,input_mode='source-native-expression-edit',weights=None):
 if bound is None:
  path=os.environ.get('QUEEN_FLUX3_BACKEND')
  if not path:raise ValueError('Explicit QUEEN_FLUX3_BACKEND descriptor required')
  bound=record(path)
 descriptor(bound)
 r={**CORE,'size':list(CORE['size']),'seed':seed,'inputMode':input_mode,'backendManifest':bound}
 quantization=quantization_record(weight_policy(weights))
 if quantization:r['weightQuantization']=quantization
 validate_recipe(r);return r

def validate_recipe(r):
 if r.get('backend')=='mflux-flux3-distilled-v1':
  from flux3_mlx_backend import validate_recipe as validate_mlx
  return validate_mlx(r)
 if any(k not in r or r[k]!=v for k,v in CORE.items()) or type(r.get('seed')) is not int or r['seed'] not in SEEDS:
  raise ValueError('FLUX 3 inference recipe differs from the pinned contract')
 if any(k in r for k in ('mlxGen','maskMethod','detailMethod','acquisitionMethod')):raise ValueError('FLUX 2 operators cannot label a FLUX 3 photograph')
 if r.get('inputMode') not in {'original-photo-only','source-native-expression-edit','source-native-dual-reference-edit'}:raise ValueError('Native FLUX 3 input mode required')
 if 'weightQuantization' in r:
  q=r['weightQuantization'];expected=quantization_record(INT8_POLICY)
  if not isinstance(q,dict) or set(q)!={'policy','helper'} or q.get('policy')!=INT8_POLICY:
   raise ValueError('Native INT8 implementation and policy must be bound exactly')
  verify(q['helper'])
  if any(q['helper'][k]!=expected['helper'][k] for k in ('sha256','bytes')):
   raise ValueError('Native INT8 implementation and policy must be bound exactly')
 descriptor(r['backendManifest'])

def caption(instruction):
 if not isinstance(instruction,str) or not instruction.strip():raise ValueError('Exact photographic instruction required')
 prefix='A photorealistic studio photograph of the same adult woman as in the reference photograph, preserving her identity, hairstyle, skin texture, lighting, background and camera framing. '
 return instruction if instruction.startswith(prefix) else prefix+'The finished photograph has the following visible state: '+instruction

class Result:
 def __init__(self,image):self.image=image
 def save(self,path,overwrite=False):
  p=Path(path)
  if p.is_symlink() or (p.exists() and not overwrite):raise FileExistsError('Refusing to overwrite native photograph')
  if self.image.mode!='RGB' or self.image.size!=(768,768):raise ValueError('Expected native opaque RGB768 output; no resampling permitted')
  with p.open('wb' if overwrite else 'xb') as f:self.image.save(f,format='PNG')
  return str(p)

def chunked_attention(query, key, value, *, query_chunk=256):
 """Exact noncausal SDPA in fixed query batches; every key stays visible.

 Inputs and output use the official (batch, sequence, heads, width) layout.
 Splitting independent queries preserves the softmax domain over ALL keys.
 No token selection, approximation, dtype change or resource query is used.
 """
 import torch
 from torch.nn import functional as F
 if type(query_chunk) is not int or query_chunk < 1:raise ValueError('Positive fixed query chunk required')
 if (query.ndim!=4 or key.ndim!=4 or value.shape!=key.shape or query.shape[0]!=key.shape[0]
     or query.shape[2:]!=key.shape[2:]):raise ValueError('Native FLUX 3 attention layout required')
 output=torch.empty(query.shape,dtype=query.dtype,device=query.device)
 k,v=key.transpose(1,2),value.transpose(1,2)
 for start in range(0,query.shape[1],query_chunk):
  end=min(start+query_chunk,query.shape[1])
  part=F.scaled_dot_product_attention(query[:,start:end].transpose(1,2),k,v,
      dropout_p=0.0,is_causal=False)
  output[:,start:end].copy_(part.transpose(1,2))
 return output


def query_chunked_processor():
 # Keep the pinned official projections, normalization and rotary embeddings.
 # Only the query execution batch differs from Flux3AttnProcessor.__call__.
 from diffusers.models.transformers.transformer_flux3 import Flux3AttnProcessor,_get_qkv_projections,apply_rotary_emb
 class Processor(Flux3AttnProcessor):
  def __call__(self,attn,hidden_states,attention_mask=None,image_rotary_emb=None):
   if attention_mask is not None:raise ValueError('FLUX 3 masked attention has not been qualified')
   query,key,value=_get_qkv_projections(attn,hidden_states)
   query=query.unflatten(-1,(attn.heads,-1));key=key.unflatten(-1,(attn.heads,-1));value=value.unflatten(-1,(attn.heads,-1))
   query=attn.norm_q(query.float());key=attn.norm_k(key.float())
   if image_rotary_emb is not None:
    query=apply_rotary_emb(query,image_rotary_emb,sequence_dim=1)
    key=apply_rotary_emb(key,image_rotary_emb,sequence_dim=1)
   query,key=query.to(value.dtype),key.to(value.dtype)
   hidden_states=chunked_attention(query,key,value).flatten(2,3)
   return attn.to_out[1](attn.to_out[0](hidden_states))
 return Processor()


def configure_attention(transformer):
 from diffusers.models.transformers.transformer_flux3 import Flux3AttnProcessor
 processors=transformer.attn_processors
 if not processors or any(type(p) is not Flux3AttnProcessor for p in processors.values()):
  raise ValueError('Reviewed official FLUX 3 attention processors required')
 transformer.set_attn_processor(query_chunked_processor())


@contextmanager
def denoise_progress(transformer):
 """Trace native forward calls, with bounded first-step stage evidence.

 A returned forward call does not synchronize Metal. These durations locate
 stalls; only the saved photograph proves that the full computation finished.
 No tensors are copied, inspected or replaced by these hooks.
 """
 import re
 started=time.perf_counter();count=0;handles=[]
 def emit(event,**fields):
  print(json.dumps(dict(event=event,gpuSynchronized=False,
      elapsedSeconds=time.perf_counter()-started,**fields)),flush=True)
 def starting(module,args):
  emit('flux3-denoise-step-start',step=count+1,expected=16)
 def completed(module,args,output):
  nonlocal count
  count+=1
  emit('flux3-denoise-step',completed=count,expected=16,phase='forward-returned')
 def stage_hook(name,phase):
  def hook(*args):
   if count==0:emit('flux3-denoise-first-step-stage',stage=name,phase=phase)
  return hook
 try:
  handles.append(transformer.register_forward_pre_hook(starting))
  handles.append(transformer.register_forward_hook(completed))
  # These are the pinned transformer's top-level blocks plus its input/output
  # projections. Register named hooks once and log stages only on the first
  # forward pass. Later steps retain the compact start/return event pair.
  pattern=r'(?:txt_mode_blocks\.\d+|mode_blocks\.(?:image|image_cond)\.\d+|single_transformer_blocks\.\d+|context_embedder|x_embedders\.(?:image|image_cond)|norm_out|proj_out)'
  for name,module in transformer.named_modules():
   if re.fullmatch(pattern,name):
    handles.append(module.register_forward_pre_hook(stage_hook(name,'entered')))
    handles.append(module.register_forward_hook(stage_hook(name,'forward-returned')))
  yield
 finally:
  for handle in handles:handle.remove()


class ResidentFlux3:
 def __init__(self,bound,*,weights='bfloat16',pipeline_factory=None,torch_module=None):
  self.weights=weight_policy(weights)
  self.bound=bound;d=descriptor(bound,verify_files=True)
  for package,expected in runtime_versions(d['versions']).items():
   if version(package)!=expected:raise ValueError('FLUX 3 runtime version differs: '+package)
  if pipeline_factory is None:
   import torch
   from diffusers import ModularPipeline
   pipeline_factory=ModularPipeline.from_pretrained;torch_module=torch
  self.torch=torch_module
  self.pipeline=pipeline_factory(d['snapshot'],local_files_only=True,trust_remote_code=False)
  # Keep only the official block definitions resident. Loading all model
  # weights at construction is unnecessary: each block consumes only its own
  # components and the tensor state emitted by its predecessor.
  self.snapshot=d['snapshot']
  names=('text_encoder','vae_encoder','denoise','decode')
  if tuple(self.pipeline.blocks.sub_blocks)!=names:
   raise ValueError('FLUX 3 workflow changed; explicit block review required')
  self.parts=[(name,self.pipeline.blocks.sub_blocks[name]) for name in names]
 def generate_image(self,*,masked=False,seed,prompt,image_paths=None,image_path=None,mask_path=None,
                    num_inference_steps=16,width=768,height=768,guidance=None,
                    scheduler='flux3-distilled-flow-map',canvas_policy='source-aspect'):
  from PIL import Image
  if masked or image_path is not None or mask_path is not None:raise ValueError('FLUX 3 has no reviewed hard-mask operator')
  if not image_paths or not 1<=len(image_paths)<=2:raise ValueError('One or two declared native references required')
  recipe=generation_recipe(self.bound,seed=seed,weights=self.weights)
  if (num_inference_steps,width,height,guidance,scheduler,canvas_policy)!=(16,768,768,None,recipe['scheduler'],recipe['canvasPolicy']):raise ValueError('Unreviewed FLUX 3 sampling parameters')
  inputs=[]
  for file in image_paths:
   with Image.open(file) as image:
    if image.mode!='RGB' or image.size not in ((768,768),(1024,1024)):raise ValueError('Native RGB input required')
    inputs.append(image.copy())
  arguments=[dict(prompt=prompt),dict(image=inputs),
      dict(generator=self.torch.Generator(device='cpu').manual_seed(seed),num_inference_steps=16,width=768,height=768),
      dict(output='images')]
  state=None
  with self.torch.inference_mode():
   for (name,block),kwargs in zip(self.parts,arguments):
    print(json.dumps(dict(event='flux3-block',block=name,status='running')),flush=True)
    started=time.perf_counter()
    part=block.init_pipeline(self.snapshot)
    # Override floating Hub references with the exact authenticated snapshot.
    part.load_components(dtype=self.torch.bfloat16,local_files_only=True,
        pretrained_model_name_or_path=self.snapshot)
    if self.weights==INT8_POLICY:
     from flux3_int8 import quantize_linears
     for component_name in ('text_encoder','transformer'):
      component=part.components.get(component_name)
      if component is not None:
       quantized=quantize_linears(component)
       print(json.dumps(dict(event='flux3-weight-quantization',block=name,component=component_name,**quantized)),flush=True)
       del component
    print(json.dumps(dict(event='flux3-block-phase',block=name,phase='loaded')),flush=True)
    if name=='denoise':configure_attention(part.components['transformer'])
    part.to('mps')
    print(json.dumps(dict(event='flux3-block-phase',block=name,phase='execute')),flush=True)
    try:
     if name=='denoise':
      with denoise_progress(part.components['transformer']):state=part(state=state,**kwargs)
     else:state=part(**kwargs) if state is None else part(state=state,**kwargs)
    finally:
     part.to('cpu')
     del part
    print(json.dumps(dict(event='flux3-block',block=name,status='complete',elapsedSeconds=time.perf_counter()-started)),flush=True)
   images=state
  if len(images)!=1:raise ValueError('Exactly one native observation required')
  return Result(images[0])
