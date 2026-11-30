"""Sequential PUP conversion must be numerically identical to the native policy."""
import importlib.util
import sys
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from flux3_mlx_prompt import quantize_language_sequentially

@unittest.skipUnless(importlib.util.find_spec('mlx'), 'Requires the pinned native MLX test runtime')
class SequentialQuantization(unittest.TestCase):
    def test_same_weights_and_outputs_as_grouped_conversion(self):
        import mlx.core as mx
        import mlx.nn as nn
        from mlx.utils import tree_flatten
        with mx.stream(mx.cpu):
            def model():
                m=nn.Module();m.layers=[nn.Linear(128,64),nn.Linear(64,32)]
                m.embedding=nn.Embedding(32,128);m.native=nn.LayerNorm(128)
                m.ineligible=nn.Linear(65,16)
                return m
            control=model();sequential=model();sequential.update(control.parameters())
            native_weight=sequential.ineligible.weight
            predicate=lambda _,m: hasattr(m,'to_quantized') and hasattr(m,'weight') and m.weight.ndim==2 and m.weight.shape[-1]%64==0
            nn.quantize(control,group_size=64,bits=4,mode='affine',class_predicate=predicate)
            mx.eval(control.parameters())
            before=[];events=[];selected=quantize_language_sequentially(sequential,lambda path,count:events.append((path,count)),before=before.append,row_chunk_size=7)
            self.assertEqual(len(selected),3);self.assertEqual([c for _,c in events],[1,2,3])
            self.assertEqual([p for p,_ in events],selected);self.assertEqual(before,selected)
            self.assertIs(sequential.ineligible.weight,native_weight)
            left=dict(tree_flatten(control.parameters()));right=dict(tree_flatten(sequential.parameters()))
            self.assertEqual(left.keys(),right.keys())
            for key in left:self.assertTrue(mx.array_equal(left[key],right[key]).item(),key)
            x=mx.arange(128,dtype=mx.float32)[None,:]/128
            self.assertTrue(mx.array_equal(control.layers[0](x),sequential.layers[0](x)).item())
            self.assertTrue(mx.array_equal(control.embedding(mx.array([1,3])),sequential.embedding(mx.array([1,3]))).item())
    def test_row_chunks_preserve_bfloat16_weights_and_gpu_outputs(self):
        import mlx.core as mx
        import mlx.nn as nn
        from mlx.utils import tree_flatten
        with mx.stream(mx.gpu):
            control=nn.Module();control.layer=nn.Linear(128,65)
            control.layer.weight=mx.arange(65*128,dtype=mx.float32).reshape(65,128).astype(mx.bfloat16)/100
            alternative=nn.Module();alternative.layer=nn.Linear(128,65);alternative.update(control.parameters())
            nn.quantize(control,group_size=64,bits=4,mode='affine')
            mx.eval(control.parameters())
            quantize_language_sequentially(alternative,row_chunk_size=7)
            left=dict(tree_flatten(control.parameters()));right=dict(tree_flatten(alternative.parameters()))
            for key in left:self.assertTrue(mx.array_equal(left[key],right[key]).item(),key)
            x=mx.arange(128,dtype=mx.float32)[None,:].astype(mx.bfloat16)/100
            self.assertTrue(mx.array_equal(control.layer(x),alternative.layer(x)).item())
    def test_chunk_budget_is_explicit_and_bounded(self):
        for size in [0,4097,True,1.5]:
            with self.assertRaisesRegex(ValueError,'bounded row'):quantize_language_sequentially(None,row_chunk_size=size)
    def test_no_eligible_modules_is_an_error(self):
        import mlx.nn as nn
        m=nn.Module();m.native=nn.LayerNorm(128)
        with self.assertRaisesRegex(ValueError,'No eligible'):quantize_language_sequentially(m)

if __name__=='__main__':unittest.main()
