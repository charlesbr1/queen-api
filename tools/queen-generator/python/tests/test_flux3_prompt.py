import unittest,tempfile,sys,json,contextlib,io,copy
from pathlib import Path
from PIL import Image
import torch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import flux3_prompt as pup
class PromptExpansion(unittest.TestCase):
 def setUp(self):
  self.t=tempfile.TemporaryDirectory();self.root=Path(self.t.name).resolve();self.file=self.root/'source.png';Image.new('RGB',(768,768)).save(self.file)
  self.frame=dict(id='incisors',prompt='The lower incisors and canine teeth are visible.',references=[pup.record(self.file)])
 def tearDown(self):self.t.cleanup()
 def test_bound_inputs_and_no_duplicate_or_excess_variants(self):
  req=dict(schema='queen.flux3-prompt-input.v1',frames=[self.frame]);self.assertEqual(pup.validate_request(req),req['frames'])
  with self.assertRaises(ValueError):pup.validate_request({**req,'frames':[self.frame]*5})
  with self.assertRaises(ValueError):pup.validate_request({**req,'frames':[self.frame]*2})
  self.file.write_bytes(b'changed')
  with self.assertRaises(ValueError):pup.validate_request(req)
 def test_only_caption_reference_is_resized(self):
  before=self.file.read_bytes();one=pup.reference_bytes(self.file,1);two=pup.reference_bytes(self.file,2)
  import io
  self.assertEqual(Image.open(io.BytesIO(one)).size,(768,768));self.assertEqual(Image.open(io.BytesIO(two)).size,(704,704));self.assertEqual(before,self.file.read_bytes())
 def test_caption_requires_eos_and_keeps_exact_generated_text(self):
  class Processor:
   def decode(self,tokens,skip_special_tokens):return '  A full caption with lower incisors.  '
  self.assertEqual(pup.complete_caption(Processor(),torch.tensor([[1,2,3,9]]),2,[9]),'A full caption with lower incisors.')
  with self.assertRaisesRegex(ValueError,'token budget'):pup.complete_caption(Processor(),torch.tensor([[1,2,3,4]]),2,[9])
 def test_overlong_caption_or_input_cannot_be_silently_truncated(self):
  class Processor:
   def decode(self,*args,**kw):return 'x'*4097
  with self.assertRaisesRegex(ValueError,'excessive'):pup.complete_caption(Processor(),torch.tensor([[1,9]]),1,[9])
  pup.require_input_window(8192-3584)
  for n in [0,True,8192-3584+1]:
   with self.assertRaisesRegex(ValueError,'input window'):pup.require_input_window(n)
 def test_progress_keeps_outputs_and_closes_observer_on_error(self):
  layer=torch.nn.Linear(2,2);x=torch.tensor([1.,2.]);expected=layer(x)
  receipt={'frames':[]};saved=[];out=io.StringIO()
  def save():saved.append(copy.deepcopy(receipt))
  with contextlib.redirect_stdout(out):
   with self.assertRaisesRegex(RuntimeError,'synthetic failure'):
    with pup.prompt_progress(layer,receipt,save,'teeth'):
     for _ in range(33):torch.testing.assert_close(layer(x),expected)
     raise RuntimeError('synthetic failure')
   layer(x)
  rows=[json.loads(line) for line in out.getvalue().splitlines()]
  self.assertEqual(saved[0]['current']['phase'],'first-pass')
  self.assertEqual([r['completedModelPasses'] for r in rows],[1,32])
  self.assertEqual(receipt['current']['completedModelPasses'],33);self.assertEqual(receipt['frames'],[])
if __name__=='__main__':unittest.main()
