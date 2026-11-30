"""Explicit, bounded FLUX 3 prompt expansion using BFL's Transformers recipe.

This preparatory tool writes a receipt before photographic inference. It is not
implicitly enabled in the photographic backend and makes no quality decision.
"""
import argparse,hashlib,io,json,math,re,time
from contextlib import contextmanager
from pathlib import Path
from importlib.metadata import version
from PIL import Image,ImageOps
from flux3_backend import record,verify,weight_policy,quantization_record,INT8_POLICY,runtime_versions
MODEL='black-forest-labs/flux-3-image-klein-pup'
REVISION='3f3edb52b2c55de0d49feab28598b68f7f8e4830'
POLICY='bfl-i2i-transformers-greedy-v1'
VERSIONS={'torch':'2.11.0','transformers':'5.8.1'}
MAX_TOKENS=3584
MAX_CAPTION_CHARS=4096
MAX_CONTEXT_TOKENS=8192
SCAFFOLD='Reference images follow in order (the first image, the second image, ...).\nUser request: {instruction}\nOutput the caption.'

def descriptor(bound):
 d=json.loads(verify(bound).read_text())
 if d.get('schema')!='queen.flux3-pup-backend.v1' or d.get('model')!=MODEL or d.get('revision')!=REVISION:
  raise ValueError('Pinned prompt expansion descriptor required')
 runtime_versions(d.get('versions'),prompt_only=True)
 files=d.get('files',[]);root=Path(d['snapshot']);names={r['file'] for r in files}
 if not root.is_absolute() or len(names)!=len(files) or not {'model.safetensors','config.json','system_prompts.json','tokenizer.json','chat_template.jinja','processor_config.json','preprocessor_config.json','tokenizer_config.json','generation_config.json'}<=names:
  raise ValueError('Complete prompt expansion snapshot required')
 for item in files:
  rel=Path(item['file'])
  if rel.is_absolute() or '..' in rel.parts:raise ValueError('Invalid backend file')
  verify(dict(path=str(root/rel),sha256=item['sha256'],bytes=item['bytes']))
 return d

def validate_request(request):
 if request.get('schema')!='queen.flux3-prompt-input.v1':raise ValueError('Explicit prompt expansion request required')
 frames=request.get('frames',[])
 if not isinstance(frames,list) or not 1<=len(frames)<=4:raise ValueError('One to four bounded prompt variants required')
 seen=set()
 for frame in frames:
  if set(frame)!={'id','prompt','references'} or not isinstance(frame['id'],str) or not re.fullmatch('[a-z][a-z0-9-]{0,63}',frame['id']) or frame['id'] in seen:raise ValueError('Unique prompt variant required')
  seen.add(frame['id'])
  if not isinstance(frame['prompt'],str) or not 1<=len(frame['prompt'].strip())<=4096:raise ValueError('Bounded source instruction required')
  if not isinstance(frame['references'],list) or not 1<=len(frame['references'])<=2:raise ValueError('One or two explicit photo references required')
  for ref in frame['references']:
   file=verify(ref)
   with Image.open(file) as im:
    if im.mode!='RGB' or im.size not in ((768,768),(1024,1024)):raise ValueError('Native RGB photographic reference required')
 return frames

def reference_bytes(file,n_refs):
 # BFL pup.py: multiple of 32, <=1MP for one reference or 724² for two,
 # RGB and JPEG quality 92. These bytes belong only to the captioning input.
 with Image.open(file) as im:image=ImageOps.exif_transpose(im).convert('RGB')
 width,height=image.size;cap=1024*1024 if n_refs==1 else 724*724
 floor=lambda v:max(32,int(math.floor(v/32))*32)
 w=max(32,round(width/32)*32);h=max(32,round(height/32)*32)
 if w*h>cap:
  beta=math.sqrt(width*height/cap);w,h=floor(width/beta),floor(height/beta)
 if (w,h)!=image.size:image=image.resize((w,h),Image.Resampling.LANCZOS)
 buffer=io.BytesIO();image.save(buffer,format='JPEG',quality=92);return buffer.getvalue()

def require_input_window(count):
 if type(count) is not int or count < 1 or count+MAX_TOKENS>MAX_CONTEXT_TOKENS:
  raise ValueError('Prompt and generation budget exceed the pinned input window')

def complete_caption(processor,output,input_length,eos_ids):
 tokens=output[0,input_length:]
 if not len(tokens) or int(tokens[-1]) not in eos_ids:raise ValueError('Prompt expansion did not finish within its token budget')
 caption=processor.decode(tokens,skip_special_tokens=True).strip()
 if not caption or len(caption)>MAX_CAPTION_CHARS:raise ValueError('Empty or excessive expanded caption')
 return caption

@contextmanager
def prompt_progress(model,receipt,save,frame_id):
 # Observe completed forward passes without copying or modifying model tensors.
 started=time.perf_counter();count=0
 receipt['current']=dict(id=frame_id,phase='first-pass',completedModelPasses=0);save()
 def completed(module,args,output):
  nonlocal count
  count+=1
  if count==1 or count%32==0:
   receipt['current']=dict(id=frame_id,phase='first-pass-complete' if count==1 else 'decoding',completedModelPasses=count,elapsedSeconds=time.perf_counter()-started)
   save();print(json.dumps(dict(event='prompt-expansion-progress',**receipt['current'])),flush=True)
 handle=model.register_forward_hook(completed)
 try:yield
 finally:
  handle.remove();receipt['current'].update(completedModelPasses=count,elapsedSeconds=time.perf_counter()-started);save()

def expand(request_file,backend_file,out,weights='bfloat16'):
 weights=weight_policy(weights)
 request_record=record(request_file);request=json.loads(verify(request_record).read_text());frames=validate_request(request)
 bound=record(backend_file);d=descriptor(bound)
 for p,v in runtime_versions(d['versions'],prompt_only=True).items():
  if version(p)!=v:raise ValueError('Prompt expansion runtime differs: '+p)
 out=Path(out)
 if not out.is_absolute() or any(p.is_symlink() for p in (out,*out.parents)):raise ValueError('Unlinked absolute output required')
 out.mkdir(exist_ok=False)
 receipt=dict(schema='queen.flux3-prompt-expansion.v1',status='running',request=request_record,backend=bound,helper=record(Path(__file__).resolve()),recipe=dict(policy=POLICY,maxNewTokens=MAX_TOKENS,doSample=False,enableThinking=False,device='mps',dtype='bfloat16',mode='i2i'),frames=[],photographsGenerated=0,current=dict(phase='load-model'))
 def save():
  p=out/'receipt.tmp';p.write_text(json.dumps(receipt,indent=2));p.replace(out/'receipt.json')
 if weights!="bfloat16":receipt['recipe']['weightQuantization']=quantization_record(weights)
 save()
 try:
  import torch
  from transformers import AutoProcessor,Qwen3_5ForConditionalGeneration
  root=Path(d['snapshot']);processor=AutoProcessor.from_pretrained(root,local_files_only=True,trust_remote_code=False)
  model=Qwen3_5ForConditionalGeneration.from_pretrained(root,dtype=torch.bfloat16,local_files_only=True,trust_remote_code=False,attn_implementation='sdpa').eval()
  if weights==INT8_POLICY:
   from flux3_int8 import quantize_linears
   receipt['quantization']=quantize_linears(model);save()
  model=model.to('mps')
  system=json.loads((root/'system_prompts.json').read_text())['i2i']
  eos=model.generation_config.eos_token_id;eos=[eos] if isinstance(eos,int) else eos
  if not eos:raise ValueError('Explicit generation stop tokens required')
  for frame in frames:
   verify(request_record);references=[];images=[]
   for i,ref in enumerate(frame['references']):
    source=verify(ref);file=out/(frame['id']+'-ref-'+str(i)+'.jpg');file.write_bytes(reference_bytes(source,len(frame['references'])))
    references.append(dict(source=ref,captionInput=record(file)))
    with Image.open(file) as im:images.append(im.convert('RGB'))
   content=[dict(type='image',image=im) for im in images]+[dict(type='text',text=SCAFFOLD.format(instruction=frame['prompt']))]
   messages=[dict(role='system',content=system),dict(role='user',content=content)]
   inputs=processor.apply_chat_template(messages,add_generation_prompt=True,tokenize=True,return_dict=True,return_tensors='pt',enable_thinking=False)
   require_input_window(inputs['input_ids'].shape[1]);inputs=inputs.to('mps')
   print(json.dumps(dict(event='prompt-expansion',id=frame['id'],status='running')),flush=True);started=time.perf_counter()
   with torch.inference_mode(),prompt_progress(model,receipt,save,frame['id']):
    output=model.generate(**inputs,max_new_tokens=MAX_TOKENS,do_sample=False)
   receipt['current']['phase']='validate-caption';save()
   caption=complete_caption(processor,output,inputs['input_ids'].shape[1],eos)
   file=out/(frame['id']+'.txt');file.write_text(caption+'\n')
   receipt['frames'].append(dict(id=frame['id'],instruction=frame['prompt'],references=references,caption=record(file),seconds=time.perf_counter()-started,generatedTokens=output.shape[1]-inputs['input_ids'].shape[1]))
   save();print(json.dumps(dict(event='prompt-expansion',id=frame['id'],status='complete')),flush=True)
  receipt.update(status='complete',current=None);save()
 except BaseException as e:
  receipt.update(status='error',errorType=type(e).__name__,error=dict(phase=receipt.get('current',{}).get('phase'),type=type(e).__name__,message=str(e)[:2000]));save();raise
 return out/'receipt.json'

if __name__=='__main__':
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--request',required=True,type=Path);p.add_argument('--backend',required=True,type=Path);p.add_argument('--output',required=True,type=Path);p.add_argument('--weights',choices=['bfloat16',INT8_POLICY],default='bfloat16');a=p.parse_args();print(expand(a.request,a.backend,a.output,a.weights))
