"""Regression tests from measured Alba failures and crash/retry invariants."""
import copy,json,sys,tempfile,unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'lib/portrait-authoring/python'))
sys.path.append(str(ROOT/'python'))
from quality import assess, dental_texture_projection, opening_target, POLICY
from retry_prompts import prompt_for,MAX_ATTEMPTS
from observe import Observer,QualityExhausted,atomic,exact,record,verify_record

class GeometryGate(unittest.TestCase):
 def setUp(self):
  # These fixtures contain geometry only; pixel evidence has its own real-photo suite.
  p=patch('quality.measure_closed',return_value={'exposedEnamel':False});p.start();self.addCleanup(p.stop)
 @classmethod
 def setUpClass(cls):
  cls.samples={r['candidate']['id']:r for r in json.loads((ROOT/'tests/fixtures/alba-observation-quality.json').read_text())}
 def check(self,name):
  r=self.samples[name]
  # Isolate actual geometry failures even when pixel material extraction passes.
  with patch.dict(sys.modules,{'upper_material':SimpleNamespace(qualify=lambda *args:{}),'oral_seam':SimpleNamespace(measure=lambda row:{'probes':[{}, {'meanLuma':12}]}),'incisal_edge':SimpleNamespace(measure=lambda row,seam:{'medianNegativeLumaSlope':-10}),'calibrate':SimpleNamespace(upper_crown=lambda row,edge:{},lower_arch=lambda row,reference=None:{},lower_floor=lambda row:{})}):
   return assess(r['candidate'],r['reference'],'grid')
 def test_material_failure_preserves_pose_evidence_without_accepting_the_legacy_role(self):
  r=copy.deepcopy(self.samples['front-neutral-open'])
  r['candidate']['anglesDifferenceDegrees']={k:0 for k in r['candidate']['anglesDifferenceDegrees']}
  r['candidate']['registrationMeasurement'].update(upperFaceMedianResidualPx=0,scale=1)
  r['candidate']['mouth']['centralOpeningPx']=r['reference']['mouth']['outerWidthPx']*.15
  with patch.dict(sys.modules,{'oral_seam':SimpleNamespace(measure=lambda row: (_ for _ in ()).throw(ValueError('Unreadable enamel'))),'incisal_edge':SimpleNamespace(measure=lambda *args:None),'calibrate':SimpleNamespace(upper_crown=lambda *args:None,lower_arch=lambda *args:None,lower_floor=lambda *args:None)}):
   q=assess(r['candidate'],r['reference'],'grid')
   self.assertEqual(q['status'],'rejected')
   self.assertEqual(q['components']['pose']['status'],'accepted')
   self.assertEqual(q['components']['material']['status'],'rejected')
   self.assertTrue(q['components']['retainPoseForSeparateMaterial'])
   self.assertFalse(q['components']['separateMaterialAdmissionEnabled'])
   r['candidate']['anglesDifferenceDegrees']['yaw']=12
   q=assess(r['candidate'],r['reference'],'grid')
   self.assertEqual(q['components']['pose']['status'],'rejected')
   self.assertFalse(q['components']['retainPoseForSeparateMaterial'])
 def test_false_closure(self):
  self.assertIn('mouth-not-closed',[r['code'] for r in self.check('up-narrow-closed')['reasons']])
 def test_pose_screen_preserves_all_geometry_gates_and_never_grants_observation_acceptance(self):
  for name, sample in self.samples.items():
   full=self.check(name)
   screen=assess(sample['candidate'],sample['reference'],'grid',pose_only=True)
   self.assertEqual(screen['components']['pose'],full['components']['pose'],name)
   self.assertEqual(screen['policy'],full['policy'])
   self.assertEqual(screen['metrics'],full['metrics'])
   self.assertEqual(screen['schema'],'queen.oral-pose-diagnostic.v1')
   self.assertEqual(screen['status'],'diagnostic')
   self.assertEqual(screen['components']['material']['status'],'not-assessed')
   self.assertFalse(screen['components']['retainPoseForSeparateMaterial'])
   self.assertFalse(screen['portraitQualified'])
  with self.assertRaises(ValueError):assess({}, {}, 'mandible',pose_only=True)
 def test_closed_down_vowel_is_not_accepted_by_label(self):
  for name in ['down-neutral-open','down-narrow-open']:
   self.assertIn('mouth-not-open',[r['code'] for r in self.check(name)['reasons']])
 def test_left_frontification(self):
  self.assertIn('head-yaw-drift',[r['code'] for r in self.check('left-neutral-open')['reasons']])
 def test_nod_cannot_supply_a_moving_mouth_anchor_even_with_readable_teeth(self):
  self.assertIn('head-pitch-drift',[r['code'] for r in self.check('front-separated-open')['reasons']])
 def test_independent_enamel_texture_uses_projection_not_articulation_pose(self):
  r=json.loads((ROOT/'tests/fixtures/alba-dental-projection.json').read_text())
  projection=dental_texture_projection(r['candidate'],r['reference'])
  self.assertLess(abs(projection['relativeVerticalScale']-1),.002)
  self.assertFalse(projection['usedForHeadOrLipGeometry'])
  with patch.dict(sys.modules,{'upper_material':SimpleNamespace(qualify=lambda *args:{}),'oral_seam':SimpleNamespace(measure=lambda row:{'probes':[{}, {'meanLuma':12}]}),'incisal_edge':SimpleNamespace(measure=lambda row,seam:{'medianNegativeLumaSlope':-10}),'calibrate':SimpleNamespace(upper_crown=lambda row,edge:{},lower_arch=lambda row,reference=None:{},lower_floor=lambda row:{})}):
   self.assertEqual(assess(r['candidate'],r['reference'],'mandible')['status'],'accepted')
   self.assertIn('head-pitch-drift',[e['code'] for e in assess(r['candidate'],r['reference'],'grid')['reasons']])
   r['candidate']['angles']['pitch']=25
   q=assess(r['candidate'],r['reference'],'mandible')
   self.assertEqual(q['status'],'rejected')
   self.assertEqual(q['components']['material']['status'],'rejected')
   self.assertEqual(q['components']['pose']['status'],'not-applicable')
 def test_good_alba_geometry(self):
  for name in ['front-narrow-closed','front-neutral-open']:self.assertEqual(self.check(name)['status'],'accepted')
 def test_floor_with_unreadable_lower_teeth_is_rejected_despite_valid_pose(self):
  r=self.samples['front-neutral-open']
  def hidden(row):
   error=ValueError('Lower enamel is not independently observable');error.evidence={'stage':'lower-enamel','validColumns':9,'columns':73,'minimumColumnFraction':.5};raise error
  with patch.dict(sys.modules,{'upper_material':SimpleNamespace(qualify=lambda *args:{}),'oral_seam':SimpleNamespace(measure=lambda row:{'probes':[{}, {'meanLuma':12}]}),'incisal_edge':SimpleNamespace(measure=lambda row,seam:{'medianNegativeLumaSlope':-10}),'calibrate':SimpleNamespace(upper_crown=lambda row,edge:{},lower_arch=hidden,lower_floor=hidden)}):
   q=assess(r['candidate'],r['reference'],'floor')
  self.assertEqual(q['status'],'rejected');self.assertIn('unusable-oral-floor',[e['code'] for e in q['reasons']]);self.assertEqual(q['features']['refusedMaterialMeasurement']['validColumns'],9)
 def test_upper_enamel_refusal_preserves_the_exact_contrast_gate(self):
  r=self.samples['front-neutral-open'];before=copy.deepcopy(r)
  for slope,expected in [(-4.999,'rejected'),(-5,'accepted')]:
   edge={'medianNegativeLumaSlope':slope,'points':[{'negativeLumaSlope':slope,'pixel':[20,30]}]}
   with patch.dict(sys.modules,{'upper_material':SimpleNamespace(qualify=lambda *args:{}),'oral_seam':SimpleNamespace(measure=lambda row:{'probes':[{}, {'meanLuma':12}]}),'incisal_edge':SimpleNamespace(measure=lambda row,seam:edge),'calibrate':SimpleNamespace(upper_crown=lambda row,edge:{},lower_arch=lambda row,reference=None:{},lower_floor=lambda row:{})}):
    q=assess(r['candidate'],r['reference'],'floor')
   self.assertEqual(q['status'],expected)
   if expected=='rejected':
    evidence=q['features']['refusedMaterialMeasurement'];self.assertEqual(evidence['stage'],'upper-enamel-contrast')
    self.assertEqual(evidence['medianNegativeLumaSlope'],slope);self.assertEqual(evidence['maximumNegativeLumaSlope'],-5)
    self.assertEqual(evidence['probes'],edge['points'])
   else:self.assertNotIn('refusedMaterialMeasurement',q['features'])
  self.assertEqual(r,before)
 def test_opening_order_uses_measurement(self):
  r=self.samples['front-narrow-closed'];small=copy.deepcopy(r['candidate']);small['opening']=.5;small['mouth']['centralOpeningPx']=12
  opened=copy.deepcopy(small);opened['opening']=1;opened['mouth']['centralOpeningPx']=8
  q=assess(small,r['reference'],'grid',[opened]);self.assertIn('speech-phase-order',[e['code'] for e in q['reasons']])
  self.assertEqual(q['metrics']['openingOrderConflicts'][0]['correction'],'decrease')
  q=assess(opened,r['reference'],'grid',[small])
  self.assertEqual(q['metrics']['openingOrderConflicts'][0]['correction'],'increase')
 def test_target_lies_between_measured_neighbours_without_changing_acceptance(self):
  r=copy.deepcopy(self.samples['front-narrow-closed']);ref=r['reference'];ref['mouth']['outerWidthPx']=100
  row=r['candidate'];row['opening']=.5;row['width']=-1;row['mouth']['centralOpeningPx']=12
  closed=copy.deepcopy(row);closed.update(id='closed',opening=0);closed['mouth']['centralOpeningPx']=1.8
  opened=copy.deepcopy(row);opened.update(id='open',opening=1);opened['mouth']['centralOpeningPx']=8
  policy=copy.deepcopy(POLICY);q=assess(row,ref,'grid',[closed,opened]);t=q['metrics']['openingTarget']
  self.assertEqual(t['minimumGapPixels'],2.3);self.assertEqual(t['maximumGapPixels'],7.5)
  self.assertAlmostEqual(t['targetGapPixels'],4.9);self.assertFalse(t['usedForAcceptance'])
  self.assertIn('speech-phase-order',[v['code'] for v in q['reasons']])
  row['mouth']['centralOpeningPx']=t['targetGapPixels'];q=assess(row,ref,'grid',[closed,opened])
  self.assertFalse(any(v['code'] in ('mouth-not-open','speech-phase-order') for v in q['reasons']))
  self.assertEqual(POLICY,policy)
  # Touching the old order margin still fails. The target is not a new gate.
  row['mouth']['centralOpeningPx']=7.5;q=assess(row,ref,'grid',[closed,opened])
  self.assertIn('speech-phase-order',[v['code'] for v in q['reasons']])
 def test_target_reports_impossible_anchor_interval_and_ignores_other_widths(self):
  ref={'mouth':{'outerWidthPx':100}};row={'opening':.5,'width':0}
  other={'id':'open','width':0,'opening':1,'mouth':{'centralOpeningPx':2.5}}
  t=opening_target(row,ref,[other]);self.assertFalse(t['feasible']);self.assertIsNone(t['targetGapPixels'])
  other['width']=-1;t=opening_target(row,ref,[other]);self.assertTrue(t['feasible'])
  self.assertAlmostEqual(t['targetGapPixels'],4.4);self.assertEqual(t['acceptedSiblings'],[])

 def test_yaw_cannot_be_excused_by_good_upper_face_fit(self):
  r=copy.deepcopy(self.samples['front-narrow-closed']);r['candidate']['anglesDifferenceDegrees']['yaw']=8
  self.assertEqual(assess(r['candidate'],r['reference'],'grid')['status'],'rejected')

class DurableAttempts(unittest.TestCase):
 def test_retries_are_distinct_and_bounded(self):
  import oral_mask
  for angle in ['front','left','right','up','down']:
   for opening in [0,.5,1]:
    job={'angle':angle,'kind':'grid','frame':{'prompt':'Initial exact request','expression':{'jawOpen':opening,'mouthWidth':0}}}
    prompts=[prompt_for(job,n) for n in range(MAX_ATTEMPTS)]
    requests=[json.dumps([prompts[n],oral_mask.recipe_for({},job,n)],sort_keys=True) for n in range(MAX_ATTEMPTS)]
    self.assertEqual(len(set(requests)),MAX_ATTEMPTS);self.assertTrue(all(len(p)<4096 for p in prompts))
    with self.assertRaises(ValueError):prompt_for(job,MAX_ATTEMPTS)
 def test_changed_measurement_cannot_change_decision(self):
  with tempfile.TemporaryDirectory() as folder:
   root=Path(folder).resolve();p=root/'measurement.json';atomic(p,{'opening':1});stamp=record(p);exact(root/'decision.json',stamp);atomic(p,{'opening':0})
   with self.assertRaises(ValueError):verify_record(stamp)
   with self.assertRaises(ValueError):exact(root/'decision.json',record(p))
 def fake_observer(self,root,pass_at):
  o=object.__new__(Observer);o.root=root;o.config={'rootPhoto':{},'jobs':[]};o.accepted={};o.new_cache=[];o.recipe={};o.summary={'frames':[],'status':'running'}
  o.expression=SimpleNamespace(validate_manifest=lambda m:None,request_key=lambda recipe,root,row:json.dumps(row,sort_keys=True));o.verify_sources=lambda:None;calls=[]
  def generate(frame,manifest,native,recipe=None):
   native.mkdir(exist_ok=True);receipt=native/'receipt.json';photo=native/'frame.png'
   generated=not receipt.exists()
   if generated:photo.write_bytes(b'photograph');atomic(receipt,{'id':frame['id']});calls.append(str(native))
   return {'id':frame['id'],'rgb':str(photo),'seconds':1},generated
  def measure(job,folder,manifest,native):
   attempt=int(folder.name);dest=folder/'measurement';dest.mkdir(exist_ok=True);result={'rows':[{'reference':True},{'reference':False,'rgb':{'sha256':'source'}}]};exact(dest/'measurements.json',result)
   q={'status':'accepted' if attempt>=pass_at else 'rejected','reasons':[] if attempt>=pass_at else [{'code':'mouth-not-open'}]};exact(folder/'quality.json',q);return result,q
  o.photograph=generate;o.cached=lambda j,m:None;o.measure=measure
  job={'key':'grid-down-neutral-open','kind':'grid','angle':'down','frame':{'id':'down-neutral-open','prompt':'Initial request','expression':{'jawOpen':1,'mouthWidth':0}}}
  return o,job,calls
 def test_select_valid_attempt_resume_without_inference(self):
  with tempfile.TemporaryDirectory() as folder:
   root=Path(folder).resolve();o,job,calls=self.fake_observer(root,2);o.observe(job);self.assertEqual(len(calls),3);self.assertEqual(o.summary['frames'][0]['acceptedAttempt'],3)
   self.assertEqual(o.summary['generatedPhotographs'],3);self.assertEqual(o.summary['inferenceSeconds'],3)
   o,job,calls=self.fake_observer(root,2);o.observe(job);self.assertEqual(calls,[]);self.assertEqual(o.summary['frames'][0]['acceptedAttempt'],3)
   self.assertEqual(o.summary['generatedPhotographs'],0);self.assertEqual(o.summary['inferenceSeconds'],0)
   self.assertTrue(all(a['origin']=='resumed' for a in o.summary['frames'][0]['attempts']))
 def test_measurement_failure_keeps_photo_cost_and_source_evidence(self):
  with tempfile.TemporaryDirectory() as folder:
   root=Path(folder).resolve();o,job,calls=self.fake_observer(root,0)
   def fail(*args):raise RuntimeError('measurement unavailable')
   o.measure=fail
   with self.assertRaisesRegex(RuntimeError,'measurement unavailable'):o.observe(job)
   report=json.loads((root/'quality-report.json').read_text())
   self.assertEqual(report['generatedPhotographs'],1);self.assertEqual(report['inferenceSeconds'],1)
   self.assertEqual(report['qualificationCompletedPhotographs'],0);self.assertEqual(report['photographsAwaitingQualification'],1)
   self.assertEqual(report['acceptedObservations'],0);self.assertEqual(report['uniqueAcceptedNativePhotographs'],0)
   self.assertEqual(report['uniqueObservedNativePhotographs'],1)
   self.assertEqual(len(report['frames'][0]['attempts']),0)
   for evidence in report['frames'][0]['acquisitions'][0]['evidence'].values():verify_record(evidence)
   cache=json.loads((root/'photo-cache.json').read_text());self.assertEqual(len(cache['receipts']),1)
   # Resume measures the authentic photograph without counting another inference.
   resumed,job,calls=self.fake_observer(root,0);resumed.observe(job)
   self.assertEqual(calls,[]);self.assertEqual(resumed.summary['generatedPhotographs'],0)
   self.assertEqual(resumed.summary['cachedInferenceSeconds'],1)
   self.assertEqual(resumed.summary['qualificationCompletedPhotographs'],1);self.assertEqual(resumed.summary['photographsAwaitingQualification'],0)
   self.assertEqual(resumed.summary['acceptedObservations'],1)
 def test_changed_acquisition_evidence_cannot_be_reused(self):
  with tempfile.TemporaryDirectory() as folder:
   root=Path(folder).resolve();o,job,calls=self.fake_observer(root,0);o.observe(job)
   p=root/'attempts'/job['key']/'0/acquisition.json';r=json.loads(p.read_text());r['seconds']=999;atomic(p,r)
   resumed,job,calls=self.fake_observer(root,0)
   with self.assertRaisesRegex(ValueError,'Immutable observation recipe changed'):resumed.observe(job)
   self.assertEqual(calls,[])
 def test_corrected_decision_binds_feedback_and_previous_refusal(self):
  with tempfile.TemporaryDirectory() as folder:
   root=Path(folder).resolve();o,job,calls=self.fake_observer(root,1);o.observe(job)
   attempts=o.summary['frames'][0]['attempts'];first,corrected=[a['evidence'] for a in attempts]
   self.assertNotIn('feedback',first)
   self.assertIn('feedback',corrected)
   feedback=corrected['feedback'];verify_record(feedback)
   diagnosis=json.loads(Path(feedback['path']).read_text())
   verify_record(diagnosis['previousDecision'])
   self.assertEqual(diagnosis['previousDecision'],record(root/'attempts'/job['key']/'0'/'decision.json'))
   self.assertEqual(json.loads(Path(diagnosis['previousDecision']['path']).read_text()),first)
   self.assertEqual(diagnosis['action'],'increase-observed-aperture')
   self.assertEqual(json.loads((root/'attempts'/job['key']/'1'/'decision.json').read_text()),corrected)
   # The request hash alone cannot authenticate the reason why it was chosen.
   diagnosis['action']='invented-remedy';atomic(Path(feedback['path']),diagnosis)
   with self.assertRaises(ValueError):verify_record(feedback)
   resumed,job,calls=self.fake_observer(root,1)
   with self.assertRaises(ValueError):resumed.observe(job)
   self.assertEqual(calls,[])

 def test_budget_exhaustion_no_publish_no_inference_on_resume(self):
  with tempfile.TemporaryDirectory() as folder:
   root=Path(folder).resolve()
   for iteration in range(2):
    o,job,calls=self.fake_observer(root,99)
    with self.assertRaises(QualityExhausted):o.observe(job)
    self.assertEqual(len(calls),MAX_ATTEMPTS if iteration==0 else 0);self.assertFalse((root/'measured-inputs.json').exists());self.assertEqual(o.summary['status'],'quality-exhausted')
 def test_feedback_deduplication_happens_before_inference_and_survives_resume(self):
  with tempfile.TemporaryDirectory() as folder:
   root=Path(folder).resolve()
   for iteration in range(2):
    o,job,calls=self.fake_observer(root,99)
    o.candidates=lambda j:[(dict(job['frame'],prompt='candidate '+str(i)),None,None,{}) for i in range(4)]
    # First request is unchanged; all diagnosed alternatives collide with it.
    first=dict(job['frame'],prompt='candidate 0')
    with patch('observe.corrective_request',return_value=(first,{'action':'known-identical-remedy'})):
     with self.assertRaises(QualityExhausted):o.observe(job)
    self.assertEqual(len(calls),1 if iteration==0 else 0)
    entry=o.summary['frames'][0];self.assertEqual(len(entry['attempts']),1)
    self.assertEqual(len(entry['skippedDuplicateRequests']),3)
    self.assertEqual(entry['attempts'][0]['attempt'],1)

 def test_fixed_seed_mandible_does_not_repeat_corrected_prompt(self):
  with tempfile.TemporaryDirectory() as folder:
   o,job,calls=self.fake_observer(Path(folder).resolve(),99);job['kind']='mandible'
   with self.assertRaises(QualityExhausted):o.observe(job)
   prompts=[json.loads((Path(folder)/'attempts'/job['key']/str(i)/'request.json').read_text())['frames'][0]['prompt'] for i in range(4)]
   self.assertEqual(len(calls),4);self.assertEqual(len(set(prompts)),4)

 def test_infrastructure_error_not_retried_as_bad_photo(self):
  with tempfile.TemporaryDirectory() as folder:
   o,job,calls=self.fake_observer(Path(folder).resolve(),1)
   def fail(*args):raise PermissionError('measurement unavailable')
   o.measure=fail
   with self.assertRaises(PermissionError):o.observe(job)
   self.assertEqual(len(calls),1)

class PhotographCache(unittest.TestCase):
 def setup_cache(self,root):
  sys.path.insert(0,str(ROOT/'python'))
  import generate_expression_views as native
  o=object.__new__(Observer);o.root=root;o.recipe=native.generation_recipe();o.new_cache=[];o.accepted={}
  o.expression=SimpleNamespace(validate_manifest=lambda m:None,cached_frames=native.cached_frames,request_key=native.request_key)
  photo=root/'left-neutral-open.png';photo.write_bytes(b'native photo stand-in')
  requested={'id':'left-neutral-open','input':{'role':'native-head-observation','sha256':'original'},'expression':{'jawOpen':1,'mouthWidth':0},'prompt':'original exact wording'}
  source={'path':'/same/original.png','sha256':'source'}
  frame={**requested,'rgb':str(photo),'sha256':record(photo)['sha256'],'seconds':1,'requestKey':native.request_key(o.recipe,source,requested)}
  receipt=root/'receipt.json';atomic(receipt,{'recipe':o.recipe,'rootPhoto':source,'status':'complete','frames':[frame]})
  o.config={'rootPhoto':source,'cacheReceipts':[{'kind':'grid','receipt':record(receipt)}]}
  job={'angle':'left','kind':'grid','frame':requested,'key':'grid-left-neutral-open'}
  return o,job,photo,receipt
 def test_cache_inventory_keeps_optional_caption_provenance_after_an_unlinked_alias(self):
  with tempfile.TemporaryDirectory() as folder:
   root=Path(folder).resolve();o,job,photo,receipt=self.setup_cache(root)
   proof=root/'caption-evidence.json';atomic(proof,{'fixture':'caption linkage'})
   original=o.config['cacheReceipts'][0]
   o.config['cacheReceipts'].append({**original,'promptExpansion':record(proof)})
   o.candidates(job)
   self.assertEqual(o.cached_request_evidence[o.candidate_key(job['frame'],o.recipe)]['promptExpansion'],record(proof))
   proof.write_text('changed')
   with self.assertRaisesRegex(ValueError,'evidence changed'):o.candidates(job)
 def test_cache_only_never_adds_photography_slots_and_stops_on_a_miss(self):
  with tempfile.TemporaryDirectory() as folder:
   o,job,photo,receipt=self.setup_cache(Path(folder).resolve())
   o.config['cachedOnly']=True
   retained=o.candidates(job);self.assertEqual(len(retained),1);self.assertTrue(all(c for r,c,n,recipe in retained))
   o.config['cacheReceipts']=[];self.assertEqual(o.candidates(job),[])
 def test_cached_request_keeps_its_pending_slots_until_effective_deduplication(self):
  with tempfile.TemporaryDirectory() as folder:
   o,job,photo,receipt=self.setup_cache(Path(folder).resolve());candidates=o.candidates(job)
   self.assertTrue(candidates[0][1]);self.assertEqual(len(candidates),1+MAX_ATTEMPTS)
   self.assertIn(job['frame']['prompt'],[r['prompt'] for r,c,n,recipe in candidates if c is None])
   self.assertIn(o.candidate_key(job['frame'],o.recipe),o.cached_request_evidence)
 def test_relocated_identical_sources_keep_receipts_and_deduplicate_inference(self):
  with tempfile.TemporaryDirectory() as folder:
   o,job,photo,receipt=self.setup_cache(Path(folder).resolve());original=receipt.read_bytes()
   o.config['rootPhoto']={**o.config['rootPhoto'],'path':'/new/job/original.png'}
   job=copy.deepcopy(job);job['frame']['input']['path']='/new/job/left.png'
   candidates=o.candidates(job)
   self.assertEqual(candidates[0][1]['rgb'],str(photo));self.assertEqual(receipt.read_bytes(),original)
   self.assertIn(job['frame']['prompt'],[r['prompt'] for r,c,n,recipe in candidates if c is None])
   self.assertIn(o.candidate_key(job['frame'],o.recipe),o.cached_request_evidence)
 def test_relocated_recipe_helpers_deduplicate_but_changed_bytes_and_settings_do_not(self):
  with tempfile.TemporaryDirectory() as folder:
   o,job,photo,receipt=self.setup_cache(Path(folder).resolve())
   original=dict(seed=86,weightQuantization=dict(bits=4,helper=dict(path='/snapshot/a/helper.py',sha256='a'*64,bytes=12)))
   relocated=copy.deepcopy(original);relocated['weightQuantization']['helper']['path']='/snapshot/b/helper.py'
   before=copy.deepcopy(relocated);key=o.candidate_key(job['frame'],original)
   self.assertEqual(o.candidate_key(job['frame'],relocated),key);self.assertEqual(relocated,before)
   for target,field,value in [('root','seed',42),('weight','bits',6),('helper','sha256','b'*64),('helper','bytes',13)]:
    altered=copy.deepcopy(relocated);node=altered if target=='root' else altered['weightQuantization'] if target=='weight' else altered['weightQuantization']['helper'];node[field]=value
    self.assertNotEqual(o.candidate_key(job['frame'],altered),key)
   for text in ['changed prompt',job['frame']['prompt']+' ']:self.assertNotEqual(o.candidate_key(dict(job['frame'],prompt=text),original),key)
   malformed=copy.deepcopy(relocated);malformed['weightQuantization']['helper']['sha256']='unbound';other=copy.deepcopy(malformed);other['weightQuantization']['helper']['path']='/elsewhere'
   self.assertNotEqual(o.candidate_key(job['frame'],malformed),o.candidate_key(job['frame'],other))
 def test_replaced_angular_view_ignores_incompatible_cached_observation(self):
  with tempfile.TemporaryDirectory() as folder:
   o,job,photo,receipt=self.setup_cache(Path(folder).resolve())
   job=copy.deepcopy(job);job['frame']['input']['sha256']='new measured head view'
   candidates=o.candidates(job)
   self.assertTrue(all(c is None for r,c,n,recipe in candidates));self.assertEqual(len(candidates),MAX_ATTEMPTS)
 def test_lower_arch_can_reuse_real_frontal_source_without_relabelling(self):
  with tempfile.TemporaryDirectory() as folder:
   o,job,photo,receipt=self.setup_cache(Path(folder).resolve())
   d=json.loads(receipt.read_text());frame=d['frames'][0];frame['id']='front-neutral-open';new=photo.with_name('front-neutral-open.png');photo.rename(new);frame['rgb']=str(new)
   request={k:frame[k] for k in ['id','input','expression','prompt']};frame['requestKey']=o.expression.request_key(o.recipe,d['rootPhoto'],request)
   atomic(receipt,d);o.config['cacheReceipts'][0]['receipt']=record(receipt)
   job.update(kind='mandible',angle='front');job['frame']['id']='front-separated-open'
   candidates=o.candidates(job)
   self.assertEqual(candidates[0][0]['id'],'front-neutral-open')
   self.assertEqual(candidates[0][1]['rgb'],str(new))
   self.assertEqual(json.loads(receipt.read_text())['frames'][0]['id'],'front-neutral-open')
 def test_cached_requests_beyond_inspection_budget_remain_in_effective_identity_inventory(self):
  with tempfile.TemporaryDirectory() as folder:
   root=Path(folder).resolve();entries=[]
   for i in range(5):
    part=root/str(i);part.mkdir();o,job,photo,receipt=self.setup_cache(part)
    if i<4:
     d=json.loads(receipt.read_text());frame=d['frames'][0];frame['prompt']='Known alternative '+str(i)
     request={k:frame[k] for k in ['id','input','expression','prompt']};frame['requestKey']=o.expression.request_key(o.recipe,d['rootPhoto'],request);atomic(receipt,d)
    entries.append({'kind':'grid','receipt':record(receipt)})
   o.config['cacheReceipts']=entries;candidates=o.candidates(job)
   self.assertEqual(sum(c is not None for r,c,n,recipe in candidates),4)
   self.assertIn(job['frame']['prompt'],[r['prompt'] for r,c,n,recipe in candidates if c is None])
   self.assertIn(o.candidate_key(job['frame'],o.recipe),o.cached_request_evidence)
 def test_explicit_cache_budget_keeps_order_and_does_not_expand_inference_slots(self):
  with tempfile.TemporaryDirectory() as folder:
   root=Path(folder).resolve();entries=[]
   for i in range(9):
    part=root/str(i);part.mkdir();o,job,photo,receipt=self.setup_cache(part)
    d=json.loads(receipt.read_text());frame=d['frames'][0];frame['prompt']='Known alternative '+str(i)
    request={k:frame[k] for k in ['id','input','expression','prompt']};frame['requestKey']=o.expression.request_key(o.recipe,d['rootPhoto'],request);atomic(receipt,d)
    entries.append({'kind':'grid','receipt':record(receipt)})
   o.config.update(cacheReceipts=entries,maximumCachedCandidatesPerFrame=8)
   candidates=o.candidates(job);cached=[r for r,c,n,recipe in candidates if c is not None]
   self.assertEqual([r['prompt'] for r in cached],['Known alternative '+str(i) for i in range(8)])
   self.assertEqual(sum(c is None for r,c,n,recipe in candidates),MAX_ATTEMPTS)
   self.assertEqual(len(o.cached_request_evidence),9)
 def test_cache_budget_rejects_unbounded_or_ambiguous_values_before_cache_io(self):
  with tempfile.TemporaryDirectory() as folder:
   o,job,photo,receipt=self.setup_cache(Path(folder).resolve())
   for value in [0,17,-1,4.0,True,'8',None]:
    o.config['maximumCachedCandidatesPerFrame']=value
    with self.assertRaisesRegex(ValueError,'Cached inspection budget'):o.candidates(job)

 def test_a_cached_original_cannot_erase_a_distinct_diagnosed_retry_slot(self):
  with tempfile.TemporaryDirectory() as folder:
   root=Path(folder).resolve();cache=root/'cache';cache.mkdir()
   cached,job,photo,receipt=self.setup_cache(cache);work=root/'work';work.mkdir()
   observer,_,calls=DurableAttempts().fake_observer(work,99)
   observer.recipe=cached.recipe;observer.expression=cached.expression
   observer.config={'rootPhoto':cached.config['rootPhoto'],'cacheReceipts':cached.config['cacheReceipts'],'jobs':[job]}
   with self.assertRaises(QualityExhausted):observer.observe(job)
   self.assertEqual(len(calls),4,'All four novel effective requests remain available after feedback')
   summary=observer.summary['frames'][0];self.assertEqual(len(summary['attempts']),5)
   self.assertEqual(sum(a['cache'] for a in summary['attempts']),1)
   requests=[json.loads((work/'attempts'/job['key']/str(i)/'request.json').read_text())['frames'][0]['prompt'] for i in range(1,5)]
   self.assertEqual(len(set(requests)),4);self.assertNotIn(job['frame']['prompt'],requests)

 def test_feedback_does_not_regenerate_a_cached_request_beyond_requalification_budget(self):
  from diagnose_retry import corrective_request
  with tempfile.TemporaryDirectory() as folder:
   root=Path(folder).resolve();entries=[]
   for i in range(5):
    part=root/str(i);part.mkdir();cached,job,photo,receipt=self.setup_cache(part)
    job['kind']='mandible';d=json.loads(receipt.read_text());frame=d['frames'][0]
    if i==4:
     frame['prompt']=corrective_request(job,job['frame'],{'reasons':[{'code':'mouth-not-open'}]},alternative=0)[0]['prompt']
    else:frame['prompt']='Known inspected alternative '+str(i)
    request={k:frame[k] for k in ['id','input','expression','prompt']}
    frame['requestKey']=cached.expression.request_key(cached.recipe,d['rootPhoto'],request);atomic(receipt,d)
    entries.append({'kind':'mandible','receipt':record(receipt)})
   work=root/'work';work.mkdir();observer,_,calls=DurableAttempts().fake_observer(work,99)
   observer.recipe=cached.recipe;observer.expression=cached.expression
   observer.config={'rootPhoto':cached.config['rootPhoto'],'cacheReceipts':entries,'jobs':[job]}
   with self.assertRaises(QualityExhausted):observer.observe(job)
   self.assertEqual(len(calls),3,'The fourth generation slot is an already known photograph')
   summary=observer.summary['frames'][0]
   self.assertEqual(sum(a['cache'] for a in summary['attempts']),4,'No fifth cache requalification')
   self.assertEqual(len(summary['skippedDuplicateRequests']),1)
   skipped=summary['skippedDuplicateRequests'][0]
   self.assertEqual(skipped['cachedRequestEvidence']['receipt'],entries[-1]['receipt'])
   verify_record(skipped['cachedRequestEvidence']['image'])
   self.assertEqual(observer.accepted,{})
 def test_changed_photo_is_rejected_before_another_inference(self):
  with tempfile.TemporaryDirectory() as folder:
   o,job,photo,receipt=self.setup_cache(Path(folder).resolve());photo.write_bytes(b'changed')
   with self.assertRaises(ValueError):o.candidates(job)
 def test_changed_receipt_cannot_claim_another_source(self):
  with tempfile.TemporaryDirectory() as folder:
   o,job,photo,receipt=self.setup_cache(Path(folder).resolve());d=json.loads(receipt.read_text());d['rootPhoto']['sha256']='different';atomic(receipt,d)
   with self.assertRaises(ValueError):o.candidates(job)
 def test_other_material_role_is_never_substituted(self):
  with tempfile.TemporaryDirectory() as folder:
   o,job,photo,receipt=self.setup_cache(Path(folder).resolve());o.config['cacheReceipts'][0]['kind']='floor'
   self.assertTrue(all(c is None for r,c,n,recipe in o.candidates(job)))
 def test_floor_can_requalify_same_angle_grid_without_changing_its_request(self):
  with tempfile.TemporaryDirectory() as folder:
   o,job,photo,receipt=self.setup_cache(Path(folder).resolve());original=receipt.read_bytes();job['kind']='floor'
   candidates=o.candidates(job)
   self.assertEqual(candidates[0][1]['rgb'],str(photo));self.assertEqual(receipt.read_bytes(),original)
 def test_floor_prefers_current_qualified_same_angle_observation(self):
  with tempfile.TemporaryDirectory() as folder:
   o,job,photo,receipt=self.setup_cache(Path(folder).resolve());o.config['cacheReceipts']=[]
   o.accepted[job['key']]={'generationReceipt':record(receipt)};job['kind']='floor'
   self.assertEqual(o.candidates(job)[0][1]['rgb'],str(photo))
 def test_floor_does_not_take_another_angle(self):
  with tempfile.TemporaryDirectory() as folder:
   o,job,photo,receipt=self.setup_cache(Path(folder).resolve());job.update(kind='floor',angle='right');job['frame']['id']='right-neutral-open'
   self.assertTrue(all(c is None for r,c,n,recipe in o.candidates(job)))
 def test_cached_request_key_must_match_original_recipe(self):
  with tempfile.TemporaryDirectory() as folder:
   o,job,photo,receipt=self.setup_cache(Path(folder).resolve());d=json.loads(receipt.read_text());d['frames'][0]['requestKey']='forged';atomic(receipt,d);o.config['cacheReceipts'][0]['receipt']=record(receipt)
   with self.assertRaises(ValueError):o.candidates(job)

class PhotographicMask(unittest.TestCase):
 def evidence(self,root):
  import oral_mask
  from PIL import Image
  fixture=json.loads((ROOT/'tests/fixtures/oral-mask-native.json').read_text())
  geometry=root/'native-poses.json'
  atomic(geometry,{'rows':[{'imageSha256':fixture['sourceSha256'],'landmarks':fixture['landmarks']}]})
  mask=root/'mask.png';oral_mask.image(fixture['landmarks']).save(mask)
  import generate_expression_views as native
  recipe=oral_mask.recipe_for(native.generation_recipe(),{'kind':'floor'},1)
  frame={'input':{'sha256':fixture['sourceSha256']},'editMask':{'method':oral_mask.MASK_METHOD,'mask':record(mask),'geometry':record(geometry)}}
  return fixture,frame,recipe
 def test_measured_mask_matches_reviewed_experiment_and_excludes_eyes(self):
  import oral_mask,hashlib
  from PIL import Image
  with tempfile.TemporaryDirectory() as folder:
   fixture,frame,recipe=self.evidence(Path(folder).resolve())
   oral_mask.verify_frame(frame,recipe)
   with Image.open(frame['editMask']['mask']['path']) as mask:
    self.assertEqual(hashlib.sha256(mask.tobytes()).hexdigest(),fixture['maskPixelsSha256'])
    for i in [33,263,468,473]:
     p=fixture['landmarks'][i];self.assertEqual(mask.getpixel((int(p[0]*768),int(p[1]*768))),0)
 def test_changed_mask_geometry_or_source_is_rejected_even_with_new_hash(self):
  import oral_mask
  from PIL import Image
  with tempfile.TemporaryDirectory() as folder:
   root=Path(folder).resolve();fixture,frame,recipe=self.evidence(root)
   wrong=copy.deepcopy(frame);wrong['input']['sha256']='different'
   with self.assertRaises(ValueError):oral_mask.verify_frame(wrong,recipe)
   geometry=Path(frame['editMask']['geometry']['path']);data=json.loads(geometry.read_text());data['rows'][0]['landmarks'][152][1]-=.08;atomic(geometry,data)
   wrong=copy.deepcopy(frame);wrong['editMask']['geometry']=record(geometry)
   with self.assertRaises(ValueError):oral_mask.verify_frame(wrong,recipe)
   data['rows'][0]['landmarks']=fixture['landmarks'];atomic(geometry,data);frame['editMask']['geometry']=record(geometry)
   mask=Path(frame['editMask']['mask']['path'])
   with Image.open(mask) as im:
    changed=im.copy();changed.putpixel((1,1),255);changed.save(mask)
   frame['editMask']['mask']=record(mask)
   with self.assertRaises(ValueError):oral_mask.verify_frame(frame,recipe)
 def test_mask_evidence_and_bounded_recipe_are_required(self):
  import oral_mask
  with tempfile.TemporaryDirectory() as folder:
   fixture,frame,recipe=self.evidence(Path(folder).resolve())
   for invalid in [{**recipe,'seed':0},{**recipe,'maskMethod':'unmeasured'},{**recipe,'revision':'latest'}]:
    with self.assertRaises(ValueError):oral_mask.verify_frame(frame,invalid)
   with self.assertRaises(ValueError):oral_mask.verify_frame({'input':frame['input']},recipe)
   import generate_expression_views as native
   with self.assertRaises(ValueError):oral_mask.verify_frame(frame,native.generation_recipe())
 def test_masked_cache_keeps_its_seed_and_does_not_hide_other_seeds(self):
  import oral_mask
  with tempfile.TemporaryDirectory() as folder:
   root=Path(folder).resolve();o,job,photo,receipt=PhotographCache().setup_cache(root)
   fixture,evidence,recipe=self.evidence(root);job['kind']='floor';job['frame']['input']['sha256']=fixture['sourceSha256']
   d=json.loads(receipt.read_text());frame=d['frames'][0];frame['input']=job['frame']['input'];frame['editMask']=evidence['editMask'];d['recipe']=recipe
   request={k:frame[k] for k in ['id','input','expression','prompt']};frame['requestKey']=o.expression.request_key(recipe,d['rootPhoto'],request);atomic(receipt,d)
   o.config['cacheReceipts']=[{'kind':'floor','receipt':record(receipt)}]
   before=receipt.read_bytes();candidates=o.candidates(job)
   self.assertEqual(candidates[0][3]['seed'],42)
   self.assertEqual([r['seed'] for _,cached,_,r in candidates if cached is None],[86,42,1729,31415])
   self.assertIn(o.candidate_key(candidates[0][0],recipe),o.cached_request_evidence)
   self.assertEqual(receipt.read_bytes(),before)

class NativeMaskSourceMapping(unittest.TestCase):
 def fixture(self, root):
  import oral_mask
  from PIL import Image, ImageDraw
  source=root/'root.png';measured=root/'native.png';a=Image.new('RGB',(1024,1024),(92,51,83));d=ImageDraw.Draw(a);d.rectangle((211,222,681,777),fill=(207,163,119));a.save(source);a.resize((768,768),Image.Resampling.LANCZOS).save(measured)
  points=json.loads((ROOT/'tests/fixtures/oral-mask-native.json').read_text())['landmarks'];geometry=root/'geometry.json';atomic(geometry,{'rows':[{'imageSha256':record(measured)['sha256'],'landmarks':points}]})
  return record(source),{'image':str(measured),'sha256':record(measured)['sha256']},record(geometry),points
 def test_exact_derived_source_and_receipt_replay(self):
  import oral_mask,generate_expression_views as native
  with tempfile.TemporaryDirectory() as folder:
   source,reference,geometry,points=self.fixture(Path(folder).resolve());mapping=oral_mask.source_mapping(geometry,source,reference)
   self.assertEqual(oral_mask.landmarks(geometry,source['sha256'],mapping),points)
   mask=Path(folder).resolve()/'mask.png';oral_mask.image(points).save(mask)
   frame={'input':source,'editMask':{'method':oral_mask.MASK_METHOD,'geometry':geometry,'mask':record(mask),'sourceMapping':mapping}}
   oral_mask.verify_frame(frame,oral_mask.recipe_for(native.generation_recipe(),{'kind':'grid'},2))
   self.assertEqual(oral_mask.source_mapping(geometry,record(Path(reference['image'])),reference),None)
 def test_no_positional_join_or_unknown_mapping(self):
  import oral_mask
  with tempfile.TemporaryDirectory() as folder:
   source,reference,geometry,points=self.fixture(Path(folder).resolve());mapping=oral_mask.source_mapping(geometry,source,reference)
   with self.assertRaises(ValueError):oral_mask.landmarks(geometry,source['sha256'])
   for mutate in [lambda m:m.update(method='similar-photo'),lambda m:m['source'].update(sha256='0'*64),lambda m:m.update(unreviewed=True)]:
    bad=copy.deepcopy(mapping);mutate(bad)
    with self.assertRaises(ValueError):oral_mask.landmarks(geometry,source['sha256'],bad)
   file=Path(geometry['path']);atomic(file,{'rows':[{'imageSha256':reference['sha256'],'landmarks':points}]*2})
   with self.assertRaises(ValueError):oral_mask.source_mapping(record(file),source,reference)
 def test_changed_bytes_and_rehashed_wrong_pixels_are_rejected(self):
  import oral_mask
  from PIL import Image
  with tempfile.TemporaryDirectory() as folder:
   source,reference,geometry,points=self.fixture(Path(folder).resolve());mapping=oral_mask.source_mapping(geometry,source,reference)
   image=Path(reference['image']);a=Image.open(image);a.putpixel((400,400),(0,0,0));a.save(image)
   with self.assertRaises(ValueError):oral_mask.landmarks(geometry,source['sha256'],mapping)
   mapping['measured']=record(image);file=Path(geometry['path']);atomic(file,{'rows':[{'imageSha256':record(image)['sha256'],'landmarks':points}]})
   with self.assertRaises(ValueError):oral_mask.landmarks(record(file),source['sha256'],mapping)
 def test_wrong_dimensions_and_reflected_source_are_rejected(self):
  import oral_mask
  from PIL import Image
  with tempfile.TemporaryDirectory() as folder:
   source,reference,geometry,points=self.fixture(Path(folder).resolve());mapping=oral_mask.source_mapping(geometry,source,reference)
   file=Path(source['path']);Image.open(file).resize((768,768)).save(file);mapping['source']=record(file)
   with self.assertRaises(ValueError):oral_mask.landmarks(geometry,record(file)['sha256'],mapping)
   source,reference,geometry,points=self.fixture(Path(folder).resolve());mapping=oral_mask.source_mapping(geometry,source,reference)
   Image.open(file).transpose(Image.Transpose.FLIP_LEFT_RIGHT).save(file);mapping['source']=record(file)
   with self.assertRaises(ValueError):oral_mask.landmarks(geometry,record(file)['sha256'],mapping)
 def test_preflight_catches_missing_or_ambiguous_link_without_model(self):
  import oral_mask
  with tempfile.TemporaryDirectory() as folder:
   source,reference,geometry,points=self.fixture(Path(folder).resolve());job={'frame':{'input':source},'referenceNode':reference};o=object.__new__(Observer);o.config={'nativePoseMeasurements':geometry,'jobs':[job]};o.verify_sources=lambda:None
   o.verify_mask_sources();self.assertFalse(hasattr(o,'model'))
   o.config['jobs'].append({'frame':{'input':source},'referenceNode':{**reference,'sha256':'0'*64}})
   with self.assertRaises(ValueError):o.verify_mask_sources()
   o.config['jobs']=[job];file=Path(geometry['path']);atomic(file,{'rows':[]});o.config['nativePoseMeasurements']=record(file)
   with self.assertRaises(ValueError):o.verify_mask_sources()

class MeasuredMaskReference(unittest.TestCase):
 def fixture(self, root, direct=False):
  import oral_mask, generate_expression_views as native
  source,reference,geometry,points=NativeMaskSourceMapping().fixture(root)
  mapping=oral_mask.source_mapping(geometry,source,reference)
  if direct:
   source=record(Path(reference['image']));mapping=None
  mask=root/'mask.png';oral_mask.image(points).save(mask)
  recipe=oral_mask.recipe_for(native.generation_recipe(),{'kind':'grid'},2)
  frame={'id':'front-narrow-closed','input':source,'expression':{'mouthWidth':-1,'jawOpen':0},'prompt':'Close the lips.'}
  request={'schema':'queen.face.expression-input.v1','rootPhoto':source,'frames':[frame]}
  native_dir=root/'output';native_dir.mkdir();photo=native_dir/'front-narrow-closed.png'
  photo.write_bytes(Path(reference['image']).read_bytes())
  evidence={'method':oral_mask.MASK_METHOD,'geometry':geometry,'mask':record(mask)}
  if mapping is not None:evidence['sourceMapping']=mapping
  generated={**frame,'rgb':str(photo),'sha256':record(photo)['sha256'],'seconds':0.1,'editMask':evidence}
  receipt={'schema':'queen.face.expression-generation.v1','rootPhoto':source,'posedGuideUsed':False,'targetPackUsed':False,'status':'complete','recipe':recipe,'frames':[generated]}
  manifest=root/'request.json';atomic(manifest,request);atomic(native_dir/'receipt.json',receipt)
  return manifest,{'referenceNode':reference},native_dir,receipt
 def test_full_validator_accepts_exact_native_resize_and_direct_source(self):
  import measure_bank
  for direct in (False,True):
   with tempfile.TemporaryDirectory() as folder:
    manifest,plan,native,receipt=self.fixture(Path(folder).resolve(),direct)
    _,_,rows=measure_bank.validate(manifest,plan,native,False)
    self.assertEqual(len(rows),2)
    self.assertEqual(rows[0]['rgb']['sha256'],plan['referenceNode']['sha256'])
 def test_valid_mapping_cannot_authorize_an_unrelated_measured_reference(self):
  import measure_bank
  from PIL import Image
  with tempfile.TemporaryDirectory() as folder:
   root=Path(folder).resolve();manifest,plan,native,receipt=self.fixture(root)
   wrong=root/'other-reference.png';Image.new('RGB',(768,768),(2,3,4)).save(wrong)
   plan['referenceNode']={'image':str(wrong),'sha256':record(wrong)['sha256']}
   with self.assertRaisesRegex(ValueError,'measured reference photograph'):
    measure_bank.validate(manifest,plan,native,False)
 def test_rehashed_noncanonical_resize_is_rejected_at_full_measurement_boundary(self):
  import measure_bank
  from PIL import Image
  with tempfile.TemporaryDirectory() as folder:
   root=Path(folder).resolve();manifest,plan,native,receipt=self.fixture(root)
   measured=Path(plan['referenceNode']['image']);im=Image.open(measured);im.putpixel((400,400),(0,0,0));im.save(measured)
   plan['referenceNode']['sha256']=record(measured)['sha256']
   evidence=receipt['frames'][0]['editMask'];evidence['sourceMapping']['measured']=record(measured)
   geometry=Path(evidence['geometry']['path']);g=json.loads(geometry.read_text());g['rows'][0]['imageSha256']=record(measured)['sha256'];atomic(geometry,g);evidence['geometry']=record(geometry);atomic(native/'receipt.json',receipt)
   with self.assertRaisesRegex(ValueError,'exact native resize'):
    measure_bank.validate(manifest,plan,native,False)


class DetailAcquisition(unittest.TestCase):
 def detailed_fixture(self, root):
  import oral_detail,oral_mask
  from PIL import Image
  manifest,plan,native,receipt=MeasuredMaskReference().fixture(root,True)
  frame=receipt['frames'][0];mask=Image.open(frame['editMask']['mask']['path']);source=oral_detail.source_image(frame['input']['path'])
  box,crop,crop_mask=oral_detail.inputs(source,mask)
  detail_input,detail_mask,raw=native/'detail-input.png',native/'detail-mask.png',native/'detail-generated.png'
  crop.save(detail_input);crop_mask.save(detail_mask)
  Image.new('RGB',(768,768),(35,85,125)).save(raw)
  oral_detail.compose(source,mask,Image.open(raw)).save(frame['rgb']);frame['sha256']=record(Path(frame['rgb']))['sha256']
  frame['editMask']['detail']={'method':oral_detail.METHOD,'bounds':box,'input':record(detail_input),'mask':record(detail_mask),'generated':record(raw)}
  receipt['recipe']['detailMethod']=oral_detail.METHOD;atomic(native/'receipt.json',receipt)
  return manifest,plan,native,receipt,source,mask
 def test_detailed_photo_retains_every_pixel_outside_measured_mask_and_validates_lineage(self):
  import oral_mask,measure_bank
  from PIL import Image
  with tempfile.TemporaryDirectory() as folder:
   manifest,plan,native,receipt,source,mask=self.detailed_fixture(Path(folder).resolve())
   frame=receipt['frames'][0];oral_mask.verify_frame(frame,receipt['recipe'])
   _,_,rows=measure_bank.validate(manifest,plan,native,False);self.assertEqual(len(rows),2)
   before=source.tobytes();after=Image.open(frame['rgb']).tobytes()
   self.assertTrue(all(before[i*3:i*3+3]==after[i*3:i*3+3] for i,value in enumerate(mask.tobytes()) if value==0));self.assertNotEqual(before,after)
 def test_rehashed_crop_or_final_photo_tampering_is_rejected(self):
  import oral_mask
  from PIL import Image
  for target in ('input','bounds','output'):
   with tempfile.TemporaryDirectory() as folder:
    _,_,_,receipt,_,_=self.detailed_fixture(Path(folder).resolve());frame=receipt['frames'][0];d=frame['editMask']['detail']
    if target=='bounds':d['bounds'][0]+=1
    else:
     file=Path(d['input']['path'] if target=='input' else frame['rgb']);im=Image.open(file);im.putpixel((0,0),(255,0,0));im.save(file)
     if target=='input':d['input']=record(file)
     else:frame['sha256']=record(file)['sha256']
    with self.assertRaises(ValueError):oral_mask.verify_frame(frame,receipt['recipe'])
 def test_detail_is_only_a_bounded_measured_lower_floor_retry(self):
  import oral_mask,generate_expression_views as native
  from oral_detail import METHOD
  base=oral_mask.recipe_for(native.generation_recipe(),{'kind':'floor'},2)
  for kind in ('floor','grid','mandible'):
   for slot in range(4):
    for action in ('reveal-lower-incisors','expose-distinct-dental-rows','increase-observed-aperture'):
     r=oral_mask.detail_retry(base,{'kind':kind},{'action':action},slot)
     self.assertEqual(r.get('detailMethod')==METHOD,kind=='floor' and slot>=2 and action=='reveal-lower-incisors')
     oral_mask.validate_recipe(r)
  self.assertNotIn('detailMethod',base)
 def test_model_receives_detail_inputs_and_receipt_binds_raw_model_output(self):
  import oral_mask,oral_detail,generate_expression_views as native
  from PIL import Image
  from types import SimpleNamespace
  from unittest.mock import patch
  with tempfile.TemporaryDirectory() as folder:
   root=Path(folder).resolve();source,reference,geometry,points=NativeMaskSourceMapping().fixture(root)
   frame={'id':'front-neutral-open','input':source,'expression':{'jawOpen':1,'mouthWidth':0},'prompt':'Show the lower incisors.'}
   manifest={'schema':'queen.face.expression-input.v1','rootPhoto':source,'frames':[frame]};atomic(root/'request.json',manifest)
   o=object.__new__(Observer);o.config={'nativePoseMeasurements':geometry,'jobs':[{'frame':frame,'referenceNode':reference}]}
   o.expression=SimpleNamespace(validate_manifest=lambda m:None,fixed=SimpleNamespace(MODEL_PACKAGE_VERSION='0.38.0'),request_key=native.request_key)
   called={}
   class Result:
    def save(self,path,overwrite):Image.new('RGB',(768,768),(60,80,100)).save(path)
   def generate(**kwargs):called.update(kwargs);return Result()
   o.model=SimpleNamespace(generate_image=generate)
   recipe=oral_mask.recipe_for(native.generation_recipe(),{'kind':'floor'},2);recipe['detailMethod']=oral_detail.METHOD
   with patch('observe.version',return_value='0.38.0'):
    generated,fresh=o.photograph(frame,manifest,root/'native',recipe)
   self.assertTrue(fresh);self.assertTrue(called['masked']);self.assertEqual(called['image_path'].name,'detail-input.png')
   self.assertEqual(called['mask_path'].name,'detail-mask.png');self.assertEqual(called['num_inference_steps'],4)
   oral_mask.verify_frame(generated,recipe);self.assertIn('generated',generated['editMask']['detail'])


class NativeMaterialRetry(unittest.TestCase):
 def test_default_loader_cannot_publish_q4_pixels_under_a_q8_recipe(self):
  import oral_mask,generate_expression_views as native
  o=object.__new__(Observer);o.expression=SimpleNamespace();o.model=None
  recipe=native.generation_recipe();recipe.update(model='AbstractFramework/flux.2-klein-4b-8bit',revision=oral_mask.MODEL_REVISIONS['AbstractFramework/flux.2-klein-4b-8bit'])
  with self.assertRaisesRegex(ValueError,'explicit acquisition driver'):
   o.photograph({}, {}, Path('/unused'), recipe)
 def test_quantization_comparison_keeps_exact_model_identity(self):
  import oral_mask,generate_expression_views as native
  base=native.generation_recipe()
  for model,revision in oral_mask.MODEL_REVISIONS.items():
   recipe={**base,'model':model,'revision':revision};oral_mask.validate_recipe(recipe)
   for change in ({'revision':'latest'},{'model':'unreviewed'},{'steps':8}):
    with self.assertRaises(ValueError):oral_mask.validate_recipe({**recipe,**change})
  q8={**base,'model':'AbstractFramework/flux.2-klein-4b-8bit'}
  with self.assertRaises(ValueError):oral_mask.validate_recipe(q8)
  q8['revision']=oral_mask.MODEL_REVISIONS[q8['model']]
  self.assertNotEqual(native.request_key(base,{'sha256':'root'},{'id':'floor','input':{'sha256':'anchor'},'prompt':'Show teeth','expression':{}}),
      native.request_key(q8,{'sha256':'root'},{'id':'floor','input':{'sha256':'anchor'},'prompt':'Show teeth','expression':{}}))
 def test_observer_routes_measured_failure_without_extra_slots_or_input_change(self):
  import oral_mask,generate_expression_views as native
  with tempfile.TemporaryDirectory() as folder:
   root=Path(folder).resolve();o,job,calls=DurableAttempts().fake_observer(root,99)
   job.update(kind='floor',key='floor-down');job['frame']['input']={'sha256':'original-native'}
   o.recipe=native.generation_recipe();measure=o.measure;photograph=o.photograph;recipes=[];inputs=[]
   def measured(*args):
    data,q=measure(*args);q['reasons']=[{'code':'unusable-oral-floor'}]
    q['features']={'refusedMaterialMeasurement':{'stage':'lower-enamel'}}
    atomic(args[1]/'quality.json',q);return data,q
   def generated(frame,manifest,dest,recipe):
    recipes.append(recipe);inputs.append(frame['input']);return photograph(frame,manifest,dest,recipe)
   o.measure=measured;o.photograph=generated
   with self.assertRaises(QualityExhausted):o.observe(job)
   self.assertEqual(len(calls),4);self.assertEqual(inputs,[job['frame']['input']]*4)
   self.assertEqual([r['inputMode']==oral_mask.MASK_MODE for r in recipes],[True,True,False,False])
   self.assertTrue(all('detailMethod' not in r for r in recipes))
   self.assertFalse((root/'measured-inputs.json').exists())
 def test_only_last_two_floor_slots_after_measured_lower_refusal_use_full_frame(self):
  import oral_mask,generate_expression_views as native
  diagnosis={'action':'reveal-lower-incisors','materialMeasurement':{'stage':'lower-enamel'}}
  for kind in ('floor','grid','mandible'):
   for slot in range(4):
    base=oral_mask.recipe_for(native.generation_recipe(),{'kind':kind},slot)
    for d in (None,diagnosis,{'action':'preserve-anchor-pose'},dict(diagnosis,materialMeasurement={'stage':'upper-cavity'})):
     result=oral_mask.material_retry(base,{'kind':kind},d,slot)
     selected=kind=='floor' and slot>=2 and d==diagnosis
     self.assertEqual(result.get('acquisitionMethod')==oral_mask.NATIVE_MATERIAL_METHOD,selected)
     if selected:
      self.assertEqual(result['inputMode'],'source-native-expression-edit')
      self.assertNotIn('maskMethod',result);self.assertNotIn('detailMethod',result)
      self.assertEqual(result['seed'],oral_mask.SEEDS[slot])
     else:self.assertEqual(result,base)
     oral_mask.validate_recipe(result)
 def test_native_material_recipe_cannot_hide_a_mask_or_unbounded_seed(self):
  import oral_mask,generate_expression_views as native
  r=oral_mask.material_retry(oral_mask.recipe_for(native.generation_recipe(),{'kind':'floor'},2),{'kind':'floor'},
      {'action':'reveal-lower-incisors','materialMeasurement':{'stage':'lower-floor'}},2)
  oral_mask.verify_frame({'input':{}},r)
  for change in ({'seed':42},{'seed':0},{'acquisitionMethod':'invented'},{'maskMethod':oral_mask.MASK_METHOD},{'inputMode':oral_mask.MASK_MODE}):
   with self.assertRaises(ValueError):oral_mask.validate_recipe({**r,**change})
  with self.assertRaises(ValueError):oral_mask.verify_frame({'editMask':{}},r)

if __name__=='__main__':unittest.main()
