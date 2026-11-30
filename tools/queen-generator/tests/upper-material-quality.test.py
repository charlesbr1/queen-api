import gzip,json,os,sys,unittest,subprocess,tempfile,hashlib
from pathlib import Path
from unittest.mock import patch
import numpy as np
ROOT=Path(__file__).resolve().parents[1];sys.path[:0]=[str(ROOT/'lib/portrait-build/python'),str(ROOT/'lib/portrait-authoring/python')]
from upper_material import qualify,reference_chart
from oral_measurement_error import OralMeasurementFailure
from diagnose_retry import corrective_request
class UpperMaterial(unittest.TestCase):
 def test_actual_consumer_is_required_and_no_invented_pixels_enter_acceptance(self):
  folder=ROOT/'tests/fixtures/upper-material'
  for f in json.loads((folder/'index.json').read_text()):
   pixels=np.frombuffer(gzip.decompress((folder/f['file']).read_bytes()),np.uint8).reshape(256,256,4)
   row={'rgb':{'sha256':f['bank']['anchors'][0]['nodes'][5]['sourceRgbSha256']}}
   with patch('upper_material.source_material',return_value=(f['bank'],pixels)):
    with self.assertRaisesRegex(RuntimeError,'Node'):qualify(row,None,None,None,None)
    if f['expected']=='rejected':
     with self.assertRaises(OralMeasurementFailure) as context:qualify(row,None,None,None,os.environ['QUEEN_TEST_NODE'])
     self.assertEqual(context.exception.evidence['stage'],'upper-material-support')
     self.assertEqual(context.exception.evidence['consumer']['columns'],47)
    else:self.assertEqual(qualify(row,None,None,None,os.environ['QUEEN_TEST_NODE'])['status'],'accepted')
    with patch('upper_material.subprocess.run',side_effect=subprocess.TimeoutExpired('node',30)):
     with self.assertRaises(subprocess.TimeoutExpired):qualify(row,None,None,None,os.environ['QUEEN_TEST_NODE'])
 def test_native_reference_uses_bound_compiled_controls_and_refuses_changed_lineage(self):
  def stamp(p):return {'path':str(p),'sha256':hashlib.sha256(p.read_bytes()).hexdigest(),'bytes':p.stat().st_size}
  with tempfile.TemporaryDirectory() as folder:
   folder=Path(folder).resolve();observation=folder/'observations.json';observation.write_text(json.dumps({'nodes':[{'rgb':{'sha256':'a'*64}}]}))
   controls=[[6658,11284],[7410,11297],[7900,11338],[8428,11293],[9231,11266],[8428,11324],[7904,11370],[7412,11329]]
   fit=folder/'fit.json';fit.write_text(json.dumps({'schema':'queen.face.local-feature-fit.v1','status':'complete','observations':stamp(observation),'sources':[{'trackId':'frontal-mouth','nodes':[0,5],'features':{'polygons':[{'from':controls}]}}]}))
   ref={'rgb':{'sha256':'a'*64},'vision':{'regions':'deliberately not reread'},'mouth':{'inner20':{'points':[[0,0]]*20},'outer20':{'points':[[0,0]]*20}}}
   binding={'sourceRgbSha256':'a'*64,'fitReceipt':stamp(fit)}
   with patch('upper_material.closed_seam_chart',side_effect=lambda points,frame:(points,{})):
    actual=reference_chart(ref,binding);q=np.array(controls,dtype=float)/16384*768;expected=np.r_[(q[0]+q[4])/2,q[4]-q[0]]
    np.testing.assert_array_equal(actual['frame'],expected)
    with self.assertRaises(RuntimeError):reference_chart(ref,None)
    with self.assertRaises(RuntimeError):reference_chart({**ref,'rgb':{'sha256':'b'*64}},binding)
    observation.write_text('{}')
    with self.assertRaises(ValueError):reference_chart(ref,binding)
 def test_material_refusal_changes_next_prompt_without_lowering_thresholds(self):
  job={'kind':'grid','frame':{'id':'front-neutral-open','expression':{'jawOpen':1,'mouthWidth':0}}}
  quality={'reasons':[{'code':'unusable-upper-enamel'}],'features':{'refusedMaterialMeasurement':{'stage':'upper-material-support'}},'metrics':{}}
  request,diagnosis=corrective_request(job,dict(job['frame'],prompt='original'),quality)
  self.assertIn('including its sides',request['prompt']);self.assertFalse(diagnosis['acceptanceThresholdsChanged'])
if __name__=='__main__':unittest.main()
