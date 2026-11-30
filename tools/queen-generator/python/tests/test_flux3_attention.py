"""Numerical comparison with the pinned processor; no model weights required."""
import sys,unittest,contextlib,io,json
from pathlib import Path
from unittest.mock import patch
import torch
from torch.nn import functional as F
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import flux3_backend as backend
from diffusers.models.transformers.transformer_flux3 import Flux3Attention,Flux3AttnProcessor

class ChunkedAttention(unittest.TestCase):
 def test_every_query_sees_all_keys_including_reference_tokens(self):
  g=torch.Generator().manual_seed(86)
  for dtype in [torch.float32,torch.bfloat16]:
   q=torch.randn((1,513,4,32),generator=g).to(dtype)
   k=torch.randn((1,781,4,32),generator=g).to(dtype);v=torch.randn(k.shape,generator=g).to(dtype)
   expected=F.scaled_dot_product_attention(q.transpose(1,2),k.transpose(1,2),v.transpose(1,2)).transpose(1,2)
   with patch.object(F,'scaled_dot_product_attention',wraps=F.scaled_dot_product_attention) as operation:
    actual=backend.chunked_attention(q,k,v)
   self.assertEqual([c.args[0].shape[2] for c in operation.call_args_list],[256,256,1])
   self.assertTrue(all(c.args[1].shape[2]==781 and c.args[2].shape[2]==781 for c in operation.call_args_list))
   torch.testing.assert_close(actual,expected,rtol=1e-5 if dtype==torch.float32 else .008,atol=1e-6 if dtype==torch.float32 else .002)
   self.assertTrue(actual.is_contiguous());self.assertEqual(actual.dtype,dtype)
 def test_pinned_processor_equivalence_with_rotary_and_projection(self):
  torch.manual_seed(42)
  for dtype in [torch.float32,torch.bfloat16]:
   attn=Flux3Attention(query_dim=32,heads=2,dim_head=16).to(dtype)
   inputs=torch.randn(1,513,32).to(dtype)
   angles=torch.arange(513)[:,None]*torch.linspace(0,.2,16)[None,:]
   rotary=(angles.cos(),angles.sin())
   with torch.inference_mode():
    expected=Flux3AttnProcessor()(attn,inputs,image_rotary_emb=rotary)
    actual=backend.query_chunked_processor()(attn,inputs,image_rotary_emb=rotary)
   torch.testing.assert_close(actual,expected,rtol=1e-5 if dtype==torch.float32 else .008,atol=1e-6 if dtype==torch.float32 else .002)
   with self.assertRaisesRegex(ValueError,'masked attention'):
    backend.query_chunked_processor()(attn,inputs,attention_mask=torch.ones(1,513))
 def test_step_progress_preserves_outputs_and_removes_hook_on_error(self):
  layer=torch.nn.Linear(4,4);x=torch.arange(4,dtype=torch.float32);expected=layer(x)
  out=io.StringIO()
  with contextlib.redirect_stdout(out):
   with self.assertRaisesRegex(RuntimeError,'test failure'):
    with backend.denoise_progress(layer):
     torch.testing.assert_close(layer(x),expected);torch.testing.assert_close(layer(x),expected)
     raise RuntimeError('test failure')
   layer(x)
  rows=[json.loads(line) for line in out.getvalue().splitlines() if json.loads(line)['event']=='flux3-denoise-step']
  self.assertEqual([r['completed'] for r in rows],[1,2]);self.assertTrue(all(r['expected']==16 for r in rows))
 def test_first_step_stage_evidence_is_bounded_and_hooks_leave_no_changes(self):
  class Small(torch.nn.Module):
   def __init__(self):
    super().__init__();self.single_transformer_blocks=torch.nn.ModuleList([torch.nn.Linear(4,4),torch.nn.Linear(4,4)])
   def forward(self,x):
    for layer in self.single_transformer_blocks:x=layer(x)
    return x
  model=Small();x=torch.arange(4,dtype=torch.float32);expected=model(x);out=io.StringIO()
  with contextlib.redirect_stdout(out),backend.denoise_progress(model):
   for _ in range(3):torch.testing.assert_close(model(x),expected)
  rows=[json.loads(line) for line in out.getvalue().splitlines()]
  stages=[r for r in rows if r['event']=='flux3-denoise-first-step-stage']
  self.assertEqual([(r['stage'],r['phase']) for r in stages],[(f'single_transformer_blocks.{i}',phase) for i in range(2) for phase in ['entered','forward-returned']])
  self.assertTrue(all(r['gpuSynchronized'] is False for r in rows))
  self.assertEqual(len([r for r in rows if r['event']=='flux3-denoise-step-start']),3)
  self.assertTrue(all(not m._forward_hooks and not m._forward_pre_hooks for m in model.modules()))
  # A failing stage keeps its entry event without a fictional return; every
  # registered hook is removed even when the underlying forward raises.
  class Fail(torch.nn.Module):
   def forward(self,x):raise RuntimeError('stage failed')
  model.single_transformer_blocks[1]=Fail();out=io.StringIO()
  with contextlib.redirect_stdout(out),self.assertRaisesRegex(RuntimeError,'stage failed'):
   with backend.denoise_progress(model):model(x)
  last=json.loads(out.getvalue().splitlines()[-1])
  self.assertEqual((last['stage'],last['phase']),('single_transformer_blocks.1','entered'))
  self.assertTrue(all(not m._forward_hooks and not m._forward_pre_hooks for m in model.modules()))
 def test_unknown_processor_is_rejected(self):
  class Unknown:
   attn_processors={'layer':object()}
   def set_attn_processor(self,p):raise AssertionError('must fail before mutation')
  with self.assertRaisesRegex(ValueError,'Reviewed official'):backend.configure_attention(Unknown())
if __name__=='__main__':unittest.main()
