import copy,json,sys,tempfile,unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'lib/portrait-authoring/python'));sys.path.append(str(ROOT/'python'))
from opening_assignment import qualify
from quality import assess,POLICY
from observe import exact,record

class Assignment(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);self.root=Path(self.tmp.name).resolve()
  sample=next(r for r in json.loads((ROOT/'tests/fixtures/alba-observation-quality.json').read_text()) if r['candidate']['id']=='front-narrow-closed')
  self.reference=sample['reference'];self.reference.update(id='front-neutral-closed',width=0,opening=0);self.reference['mouth'].update(outerWidthPx=100,centralOpeningPx=0)
  self.rows=[];self.jobs=[]
  self.materials=patch.dict(sys.modules,{'upper_material':SimpleNamespace(qualify=lambda *args:{}),'oral_seam':SimpleNamespace(measure=lambda row:{'probes':[{}, {'meanLuma':12}]}),'incisal_edge':SimpleNamespace(measure=lambda row,seam:{'medianNegativeLumaSlope':-10}),'calibrate':SimpleNamespace(upper_crown=lambda row,edge:{},lower_arch=lambda row,reference=None:{},lower_floor=lambda row:{})})
  self.materials.start();self.addCleanup(self.materials.stop)
  for index,(name,opening,gap) in enumerate([('small',.5,12),('open',1,8)]):
   image=self.root/(name+'.json');exact(image,{'image':name})
   row=copy.deepcopy(sample['candidate']);row.update(id='front-neutral-'+name,opening=opening,width=0,rgb=record(image));row['mouth']['centralOpeningPx']=gap;self.rows.append(row)
   self.jobs.append(dict(key='grid-'+row['id'],kind='grid',angle='front',group='front',frame=dict(id=row['id'],expression=dict(jawOpen=opening,mouthWidth=0),input=dict(sha256='source')),referenceNode=dict(image='ref',sha256='reference')))
 def request(self):
  decisions=[]
  for index,row in enumerate(self.rows):
   folder=self.root/str(index);folder.mkdir()
   m=folder/'measurement.json';exact(m,dict(rows=[self.reference,row]))
   q=folder/'quality.json';exact(q,assess(row,self.reference,'grid',[self.rows[1]] if index==0 else []))
   placeholder=folder/'native.json';exact(placeholder,{'unchanged':True})
   d=folder/'decision.json';exact(d,dict(measurement=record(m),quality=record(q),image=row['rgb'],request=record(placeholder),receipt=record(placeholder)));decisions.append(record(d))
  return dict(jobs=self.jobs,sourceDecisions=decisions,closedDecisions=[])
 def test_pair_passes_without_changing_landmarks_rgb_or_original_decisions(self):
  request=self.request();before=copy.deepcopy(request);original=copy.deepcopy(self.rows);policy=copy.deepcopy(POLICY)
  result=qualify(request);self.assertEqual(result['status'],'accepted')
  for i,item in enumerate(result['assignments']):
   expected={**original[1-i],'id':original[i]['id'],'opening':original[i]['opening']}
   self.assertEqual(item['row'],expected)
  self.assertEqual(request,before);self.assertEqual(self.rows,original);self.assertEqual(POLICY,policy)
 def test_insufficient_phase_separation_stays_rejected(self):
  self.rows[0]['mouth']['centralOpeningPx']=8.25
  self.assertEqual(qualify(self.request())['status'],'rejected')
 def test_other_photographic_failure_is_never_excused(self):
  self.rows[0]['anglesDifferenceDegrees']['yaw']=8
  with self.assertRaisesRegex(ValueError,'order-only'):qualify(self.request())
 def test_upper_enamel_is_rechecked_for_the_new_small_role(self):
  request=self.request()
  def hidden(row,edge):
   if row['id'].endswith('-small'):raise ValueError('hidden upper enamel')
   return {}
  with patch.dict(sys.modules,{'calibrate':SimpleNamespace(upper_crown=hidden,lower_arch=lambda row,reference=None:{},lower_floor=lambda row:{})}):
   result=qualify(request)
  self.assertEqual(result['status'],'rejected');self.assertIn('unusable-upper-enamel',[r['code'] for r in result['assignments'][0]['quality']['reasons']])
 def test_delivery_material_refusal_prevents_promotion_to_open(self):
  request=self.request()
  from oral_measurement_error import OralMeasurementFailure
  def insufficient(*args):raise OralMeasurementFailure('Insufficient row','upper-material-support')
  with patch.dict(sys.modules,{'upper_material':SimpleNamespace(qualify=insufficient)}):result=qualify(request)
  self.assertEqual(result['status'],'rejected')
  self.assertEqual(result['assignments'][1]['quality']['features']['refusedMaterialMeasurement']['stage'],'upper-material-support')
 def test_wrong_angle_width_input_or_closed_role_fails(self):
  request=self.request()
  for key,value in [('angle','other'),('group','other')]:
   bad=copy.deepcopy(request);bad['jobs'][1][key]=value
   with self.assertRaises(ValueError):qualify(bad)
  for change in [dict(jawOpen=0,mouthWidth=0),dict(jawOpen=1,mouthWidth=1)]:
   bad=copy.deepcopy(request);bad['jobs'][1]['frame']['expression']=change
   with self.assertRaises(ValueError):qualify(bad)
 def test_changed_source_measurement_is_rejected(self):
  request=self.request();d=json.loads(Path(request['sourceDecisions'][0]['path']).read_text());Path(d['measurement']['path']).write_text('{}')
  with self.assertRaisesRegex(ValueError,'evidence changed'):qualify(request)

if __name__=='__main__':unittest.main()
