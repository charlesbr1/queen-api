"""Experimental weight-only INT8 adapter for pinned PyTorch 2.11 Metal.

Not enabled by the BF16 photographic recipe. This changes numerical precision,
so it needs an explicit acquisition recipe and a fresh photographic comparison.
The original checkpoint files are never modified. No resource probes or limits.
"""
import torch
POLICY='mps-rowwise-int8-weight-bf16-activation-v1'
ROW_BATCH=128

def supported_shape(weight):
 return weight.ndim==2 and all(n>=32 and n%32==0 for n in weight.shape)

def validate_weight(weight):
 if weight.device.type!='cpu' or weight.dtype!=torch.bfloat16 or weight.ndim!=2:
  raise ValueError('Expected one CPU BF16 linear weight matrix')
 if not supported_shape(weight):
  raise ValueError('Native MPS INT8 requires dimensions divisible by 32')

def quantize_weight(weight):
 """Symmetric per-output-row quantization; fixed-size conversion batches."""
 validate_weight(weight)
 quantized=torch.empty(weight.shape,dtype=torch.int8)
 scales=torch.empty(weight.shape[0],dtype=torch.bfloat16)
 for start in range(0,weight.shape[0],ROW_BATCH):
  end=min(start+ROW_BATCH,weight.shape[0]);rows=weight[start:end].detach().float()
  if not torch.isfinite(rows).all():raise ValueError('Non-finite checkpoint weight')
  maximum=rows.abs().amax(dim=1)
  # The Metal kernel interprets scales in the activation dtype. Quantize
  # against these exact stored BF16 scales, not an unstored FP32 precursor.
  scale=torch.where(maximum==0,torch.ones_like(maximum),maximum/127).to(torch.bfloat16)
  if not torch.isfinite(scale).all() or (scale<=0).any():raise ValueError('Unrepresentable quantization scale')
  quantized[start:end]=torch.round(rows/scale.float()[:,None]).clamp(-127,127).to(torch.int8)
  scales[start:end]=scale
 return quantized.contiguous(),scales.contiguous()

class MpsInt8Linear(torch.nn.Module):
 def __init__(self,linear):
  super().__init__()
  if type(linear) is not torch.nn.Linear:raise ValueError('Only ordinary Linear modules are supported')
  weight,scales=quantize_weight(linear.weight)
  self.in_features=linear.in_features;self.out_features=linear.out_features
  self.register_buffer('weight',weight);self.register_buffer('scales',scales)
  self.register_buffer('bias',None if linear.bias is None else linear.bias.detach().clone())
 def forward(self,inputs):
  if (inputs.device.type!='mps' or inputs.dtype!=torch.bfloat16 or inputs.shape[-1]!=self.in_features
      or self.weight.device!=inputs.device or self.scales.device!=inputs.device
      or self.weight.dtype!=torch.int8 or self.scales.dtype!=torch.bfloat16):
   raise ValueError('Explicit MPS BF16 activation and packed INT8 weights required')
  shape=inputs.shape;flat=inputs.reshape(-1,self.in_features).contiguous()
  result=torch.ops.aten._weight_int8pack_mm(flat,self.weight,self.scales)
  if self.bias is not None:result=result+self.bias
  return result.reshape(*shape[:-1],self.out_features)

def quantize_linears(module):
 """Quantize eligible linears; record unaligned layers retained as BF16.

 The MPS kernel requires multiples of 32. Keeping those few native vision
 layers in BF16 is explicit in the conversion receipt, never a CPU fallback.
 """
 entries=[];retained=[];seen=set()
 for name,part in module.named_modules(remove_duplicate=False):
  if not isinstance(part,torch.nn.Linear):continue
  if not name or type(part) is not torch.nn.Linear or id(part) in seen:
   raise ValueError('Expected distinct ordinary nested linear modules')
  seen.add(id(part))
  if part.weight.device.type!='cpu' or part.weight.dtype!=torch.bfloat16 or part.weight.ndim!=2:raise ValueError('Expected CPU BF16 linear weights before conversion')
  if supported_shape(part.weight):entries.append((name,tuple(part.weight.shape)))
  else:retained.append(dict(name=name,shape=list(part.weight.shape),reason='native-kernel-dimensions',dtype='bfloat16'))
 if not entries:raise ValueError('No eligible linear weights to quantize')
 # Keep names and shapes, not a list retaining every old BF16 module.
 part=None;converted=[]
 for name,shape in entries:
  parent_name,_,leaf=name.rpartition('.');parent=module.get_submodule(parent_name) if parent_name else module
  parent._modules[leaf]=MpsInt8Linear(parent._modules[leaf])
  converted.append(dict(name=name,shape=list(shape)))
 return dict(policy=POLICY,layers=converted,retainedBF16=retained,linearWeightElements=sum(n*k for _,(n,k) in entries),
             activationDtype='bfloat16',weightDtype='int8')
