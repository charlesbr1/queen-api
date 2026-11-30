import sys,unittest
from pathlib import Path
import torch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import flux3_int8 as q8
class Int8Weights(unittest.TestCase):
 def test_zero_rows_and_outliers_keep_bounded_weight_error(self):
  torch.manual_seed(86);w=torch.randn(160,96).to(torch.bfloat16);w[0]=0;w[1,0]=20
  before=w.clone();q,s=q8.quantize_weight(w)
  self.assertEqual(q.dtype,torch.int8);self.assertEqual(s.dtype,torch.bfloat16)
  self.assertTrue(q.is_contiguous());self.assertTrue(s.is_contiguous())
  torch.testing.assert_close(w,before,rtol=0,atol=0)
  self.assertEqual(int(q[0].abs().sum()),0);self.assertEqual(float(s[0]),1)
  reconstructed=q.float()*s.float()[:,None]
  self.assertTrue(((reconstructed-w.float()).abs()<=s.float()[:,None]*.51).all())
 def test_nonfinite_and_unsupported_shapes_are_rejected(self):
  for w in [torch.ones(16,32,dtype=torch.bfloat16),torch.ones(32,33,dtype=torch.bfloat16),torch.ones(32,32),torch.full((32,32),float('nan'),dtype=torch.bfloat16)]:
   with self.assertRaises(ValueError):q8.quantize_weight(w)
 def test_conversion_keeps_bias_and_other_modules_and_refuses_cpu_execution(self):
  model=torch.nn.Sequential(torch.nn.Linear(64,32),torch.nn.LayerNorm(32),torch.nn.Linear(32,64,bias=False)).to(torch.bfloat16)
  bias=model[0].bias.detach().clone();norm=model[1];report=q8.quantize_linears(model)
  self.assertEqual(report['linearWeightElements'],4096);self.assertEqual([l['name'] for l in report['layers']],['0','2'])
  self.assertIs(model[1],norm);self.assertIsInstance(model[0],q8.MpsInt8Linear)
  self.assertEqual(list(model[0].parameters()),[]);torch.testing.assert_close(model[0].bias,bias,rtol=0,atol=0)
  self.assertEqual(model[2].bias,None)
  with self.assertRaisesRegex(ValueError,'Explicit MPS'):model[0](torch.ones(1,64,dtype=torch.bfloat16))
 def test_shape_validation_precedes_any_model_mutation(self):
  model=torch.nn.Sequential(torch.nn.Linear(64,32).to(torch.bfloat16),torch.nn.Linear(32,64))
  with self.assertRaises(ValueError):q8.quantize_linears(model)
  self.assertIsInstance(model[0],torch.nn.Linear)
 def test_unaligned_vision_layer_is_explicitly_retained_in_bf16(self):
  model=torch.nn.Sequential(torch.nn.Linear(64,32),torch.nn.Linear(32,48)).to(torch.bfloat16);vision=model[1]
  report=q8.quantize_linears(model)
  self.assertIs(model[1],vision);self.assertIsInstance(model[0],q8.MpsInt8Linear)
  self.assertEqual(report['retainedBF16'],[dict(name='1',shape=[48,32],reason='native-kernel-dimensions',dtype='bfloat16')])
if __name__=='__main__':unittest.main()
