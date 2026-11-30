"""Caption-to-photo orchestration tests, without model inference or changed gates."""
import json
import runpy
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

fixture = runpy.run_path(str(Path(__file__).with_name('observation-quality.test.py')))
from observe import Observer, QualityExhausted, atomic, exact, read, record
import prompt_expansion as pup


class CaptionBridge(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        for name in ('backend.json', 'helper.py', 'environment.cfg', 'reference.png'):
            (self.root/name).write_text(name)
        self.config = dict(schema='queen.oral-prompt-expansion.v1', instructionPolicy='measured-material-short-v1', backend=record(self.root/'backend.json'),
            helper=record(self.root/'helper.py'), support=[], python=sys.executable,
            interpreter=record(Path(sys.executable).resolve()), environment=record(self.root/'environment.cfg'),
            captionTimeoutSeconds=900, photographTimeoutSeconds=1800)
        self.recipe = dict(model='black-forest-labs/flux-3-image-klein', backend='mflux-flux3-distilled-v1')
        self.o, self.job, self.photos = fixture['DurableAttempts']().fake_observer(self.root, 1)
        self.o.model = None
        self.o.recipe = self.recipe
        self.o.config['promptExpansion'] = self.config
        self.job.update(kind='floor', key='floor-left', angle='left')
        self.job['frame']['input'] = record(self.root/'reference.png')
        self.o.summary['current'] = dict(key=self.job['key'])
        self.captions = []

    def use_fixed(self):
        self.config = dict(schema='queen.oral-fixed-prompts.v1', instructionPolicy='fixed-natural-lip-pose-v1',
                           captionTimeoutSeconds=900, photographTimeoutSeconds=1800)
        self.o.config['promptExpansion'] = self.config
        self.job.update(kind='grid', oralStrategy='separate-oral-materials-v1')

    def test_fixed_oral_instruction_preserves_feedback_without_a_caption_child(self):
        self.use_fixed()
        self.job['frame']['prompt'] = 'Open the lips wider for ah, keeping the original head angle.'
        with patch('prompt_expansion.run', side_effect=AssertionError('No caption child')):
            frame, proof = self.expand()
            self.assertEqual(frame, self.job['frame'])
            self.assertEqual(proof['origin'], 'template')
            self.assertEqual(proof['seconds'], 0)
            self.assertEqual(pup.reuse(proof['evidence'], frame)['origin'], 'cache')
            self.assertEqual(self.expand()[1], proof)
            changed = {**frame, 'prompt': 'Other instruction'}
            with self.assertRaisesRegex(ValueError, 'Fixed oral instruction'):
                pup.reuse(proof['evidence'], changed)
            path = Path(proof['evidence']['path'])
            evidence = read(path); evidence['seconds'] = 1; atomic(path, evidence)
            with self.assertRaisesRegex(ValueError, 'Fixed oral instruction'):
                pup.reuse(record(path), frame)

    def test_fixed_candidate_v2_is_bound_and_never_invokes_a_caption_model(self):
        self.use_fixed()
        self.config['instructionPolicy'] = 'fixed-natural-lip-pose-v2'
        pup.validate_config(self.config, self.recipe)
        with patch('prompt_expansion.run', side_effect=AssertionError('No caption model')):
            frame, proof = self.expand()
            self.assertEqual(frame, self.job['frame'])
            self.assertEqual(proof['origin'], 'template')
            self.assertEqual(proof['seconds'], 0)
            evidence = read(Path(proof['evidence']['path']))
            self.assertEqual(evidence['configuration']['instructionPolicy'], 'fixed-natural-lip-pose-v2')
            self.assertEqual(pup.reuse(proof['evidence'], frame)['origin'], 'cache')

    def test_fixed_oral_mode_keeps_photograph_child_timeout_and_no_replay(self):
        self.use_fixed()
        for settings in [dict(captionTimeoutSeconds=900,photographTimeoutSeconds=1800),
                         dict(deadlinePolicy='attempt-bounded-v1',captionTimeoutSeconds=None,photographTimeoutSeconds=None)]:
            self.config.update(settings)
            native=self.root/('bounded' if settings['photographTimeoutSeconds'] else 'attempt-bounded')/'native'
            native.parent.mkdir()
            with patch('prompt_expansion.run', side_effect=RuntimeError('incomplete photograph')) as child:
                with self.assertRaisesRegex(RuntimeError, 'incomplete photograph'):
                    pup.photograph(self.o, self.job['frame'], {}, native, self.recipe)
                self.assertEqual(child.call_args.kwargs['timeout'], settings['photographTimeoutSeconds'])
                self.assertIn('observe_photo.py', str(child.call_args.args[0][1]))
                with self.assertRaisesRegex(RuntimeError, 'no implicit replay'):
                    pup.photograph(self.o, self.job['frame'], {}, native, self.recipe)
                self.assertEqual(child.call_count, 1)

    def test_fixed_oral_mode_rejects_wrong_scope_changed_reference_or_pup_configuration(self):
        self.use_fixed()
        for patch_values in [dict(backend={}),dict(instructionPolicy='other'),dict(photographTimeoutSeconds=0)]:
            with self.assertRaisesRegex(ValueError,'Pinned fixed'):
                pup.validate_config({**self.config,**patch_values},self.recipe)
        self.job['kind']='floor'
        with self.assertRaisesRegex(ValueError,'pose grid'):self.expand()
        self.job['kind']='grid';self.job['oralStrategy']='joint-native-materials-v1'
        with self.assertRaisesRegex(ValueError,'separate poses'):self.expand()
        self.job['oralStrategy']='separate-oral-materials-v1'
        frame,proof=self.expand()
        (self.root/'reference.png').write_text('changed source')
        with self.assertRaisesRegex(ValueError,'native reference changed'):
            pup.reuse(proof['evidence'],frame)

    def child(self, args, folder, label, timeout):
        self.assertEqual(label, 'caption')
        self.assertEqual(timeout, self.config['captionTimeoutSeconds'])
        request = read(Path(args[args.index('--request')+1]))
        output = Path(args[args.index('--output')+1]); output.mkdir()
        frame = request['frames'][0]
        self.captions.append(frame['prompt'])
        caption = output/'caption.txt'; caption.write_text('Official expanded caption: '+frame['prompt']+'\n')
        prepared = output/'reference.jpg'; prepared.write_bytes(b'prepared reference fixture')
        atomic(output/'receipt.json', dict(schema='queen.flux3-prompt-expansion.v1', status='complete',
            request=record(folder/'request.json'), backend=self.config['backend'], helper=self.config['helper'],
            photographsGenerated=0, recipe=dict(policy='bfl-i2i-mlx-greedy-language-q4-v1'),
            frames=[dict(id=frame['id'], instruction=frame['prompt'], generatedTokens=12, seconds=2.5,
                         caption=record(caption), references=[dict(source=frame['references'][0], captionInput=record(prepared))])]))

    def expand(self):
        return pup.expand(self.o, self.job, self.job['frame'], None)

    def test_explicit_attempt_budget_omits_child_deadlines_and_keeps_completion_contract(self):
        self.config.update(deadlinePolicy='attempt-bounded-v1', captionTimeoutSeconds=None, photographTimeoutSeconds=None)
        with patch('prompt_expansion.run', side_effect=self.child) as call:
            frame, evidence = self.expand()
            self.assertIsNone(call.call_args.kwargs['timeout'])
            proof = read(Path(evidence['evidence']['path']))
            self.assertIsNone(read(Path(proof['invocation']['path']))['maximumSeconds'])
            self.assertTrue(frame['prompt'].startswith('Official expanded caption:'))
            self.assertEqual(pup.reuse(evidence['evidence'], frame)['origin'], 'cache')
            self.assertEqual(call.call_count, 1, 'Requalification must not expand the caption again')
            invocation_path = Path(proof['invocation']['path'])
            for invocation in [dict(binding=proof['binding'], request=proof['request']),
                               dict(binding=proof['binding'], request=proof['request'], maximumSeconds=900)]:
                atomic(invocation_path, invocation)
                changed = {**proof, 'invocation': record(invocation_path)}
                evidence_path = Path(evidence['evidence']['path'])
                atomic(evidence_path, changed)
                with self.assertRaisesRegex(ValueError, 'Cached caption invocation'):
                    pup.reuse(record(evidence_path), frame)
        with patch('prompt_expansion.run', side_effect=RuntimeError('incomplete child')) as call:
            with self.assertRaisesRegex(RuntimeError, 'incomplete child'):
                pup.photograph(self.o, self.job['frame'], {}, self.root/'native', self.recipe)
            self.assertIsNone(call.call_args.kwargs['timeout'])
            with self.assertRaisesRegex(RuntimeError, 'no implicit replay'):
                pup.photograph(self.o, self.job['frame'], {}, self.root/'native', self.recipe)
            self.assertEqual(call.call_count, 1)

    def test_caption_deadline_removal_requires_explicit_bound_policy(self):
        from copy import deepcopy
        original = deepcopy(self.config)
        for changed in [dict(captionTimeoutSeconds=None,photographTimeoutSeconds=None),
                        dict(deadlinePolicy='unknown'),dict(deadlinePolicy='attempt-bounded-v1')]:
            self.config = {**original,**changed}
            with self.assertRaisesRegex(ValueError, 'Pinned bounded'):
                pup.validate_config(self.config,self.recipe)

    def test_intermediate_reader_coverage_retries_change_instruction_within_four_slots(self):
        from natural_lip_pose import corrective_pose_request
        reason=dict(code='reader-aperture-unsupported')
        quality=dict(status='rejected',reasons=[reason],features=dict(readerApertureSupport=dict(kind='v1-speech-aperture-coverage-v1',status='rejected')))
        for width in [-1,0,1]:
            request=dict(prompt='old medium mouth',expression=dict(jawOpen=.5,mouthWidth=width))
            job=dict(kind='grid',frame=request)
            prompts=[]
            for slot in range(4):
                frame,diagnosis=corrective_pose_request(job,request,quality,slot)
                prompts.append(frame['prompt'])
                self.assertEqual(frame['expression'],request['expression'])
                self.assertEqual(diagnosis['alternative'],slot)
                self.assertFalse(diagnosis['acceptanceThresholdsChanged'])
                self.assertNotRegex(frame['prompt'].lower(),r'teeth|incisor|canine|lift.*lip')
            self.assertEqual(len(set(prompts)),4)
            with self.assertRaisesRegex(ValueError,'budget exhausted'):
                corrective_pose_request(job,request,quality,4)

    def test_reader_coverage_refusal_drives_lip_pose_not_dental_exposure(self):
        from natural_lip_pose import corrective_pose_request
        coverage=dict(kind='v1-speech-aperture-coverage-v1',status='rejected',missingPixels=21)
        reason=dict(code='reader-aperture-unsupported',detail='coverage')
        quality=dict(status='rejected',reasons=[reason],components=dict(pose=dict(status='rejected',reasons=[reason])),
                     features=dict(readerApertureSupport=coverage))
        job=dict(kind='grid',frame=dict(expression=dict(jawOpen=1,mouthWidth=0)))
        result,diagnosis=corrective_pose_request(job,dict(prompt='old'),quality)
        self.assertEqual(diagnosis['action'],'increase-reader-aperture')
        self.assertEqual(diagnosis['readerApertureSupport'],coverage)
        self.assertIn('fully opens',result['prompt'])
        self.assertNotIn('teeth',result['prompt'])
        self.assertNotIn('lower lip',result['prompt'])
        self.assertEqual(quality['features']['readerApertureSupport'],coverage)

    def test_separate_pose_feedback_never_reintroduces_dental_exposure(self):
        from natural_lip_pose import corrective_pose_request
        from retry_prompts import prompt_for
        from copy import deepcopy
        jobs=json.loads((Path(__file__).parents[1]/'lib/portrait-authoring/natural-lip-requests.json').read_text())['grids']
        for angle, rows in jobs.items():
            for frame in rows:
                job=dict(kind='grid', angle=angle, frame=frame, oralStrategy='separate-oral-materials-v1')
                for slot in range(4):
                    self.assertEqual(prompt_for(job,slot),frame['prompt'])
                    self.assertNotRegex(frame['prompt'].lower(),r'teeth|incisor|canine|lift.*lip')
                    for code in ['mouth-not-open','mouth-over-open','speech-phase-order','head-yaw-drift','mouth-not-closed']:
                        q=dict(status='rejected',reasons=[dict(code=code),dict(code='unusable-upper-enamel')],
                            components=dict(pose=dict(status='rejected',reasons=[dict(code=code)]),material=dict(status='rejected',reasons=[dict(code='unusable-upper-enamel')])),
                            features=dict(refusedMaterialMeasurement=dict(stage='upper-crown')),metrics={})
                        original=deepcopy(q)
                        request,diagnosis=corrective_pose_request(job,frame,q,slot)
                        self.assertEqual(q,original)
                        self.assertEqual(diagnosis['qualificationScope'],'pose-only')
                        self.assertEqual(diagnosis['reasons'],[code])
                        self.assertEqual(diagnosis['materialMeasurement'],{})
                        self.assertNotRegex(request['prompt'].lower(),r'teeth|incisor|canine|lift.*lip')
                        self.assertEqual(pup.instruction(job,request,diagnosis,'natural-lip-pose-v1'),request)
                        self.assertEqual(request['expression'],frame['expression'])

    def test_short_material_remedy_allows_jaw_motion_without_adding_anatomical_synonyms(self):
        frame = self.job['frame']
        text = pup.instruction(self.job, frame, {'action': 'reveal-lower-incisors'})['prompt']
        self.assertLess(len(text.split()), 60)
        self.assertIn('lower jaw lowered', text); self.assertIn('lower lip below', text)
        self.assertNotIn('canine', text); self.assertNotIn('percent', text)
        self.assertEqual(pup.instruction(self.job, frame, {'action': 'reduce-gap-preserve-teeth'}), frame)
        grid = {**self.job, 'kind': 'grid'}
        self.assertEqual(pup.instruction(grid, frame, {'action': 'reveal-lower-incisors'}), frame)

    def test_reader_exposure_asks_for_lower_crown_faces_without_anatomical_prompt_stack(self):
        job={**self.job,'kind':'mandible'}
        diagnosis={'action':'reveal-lower-incisors','materialMeasurement':{'stage':'lower-render-support'}}
        frame=self.job['frame'];request=pup.instruction(job,frame,diagnosis,'parted-lips-short-speech-v3')
        self.assertIn('front faces of her lower teeth',request['prompt'])
        self.assertLess(len(request['prompt'].split()),50)
        self.assertNotIn('canine',request['prompt']);self.assertNotIn('percent',request['prompt'])
        self.assertEqual(request['input'],frame['input']);self.assertEqual(request['expression'],frame['expression'])
        initial=pup.instruction(job,frame,None,'parted-lips-short-speech-v3')
        self.assertNotIn('front faces',initial['prompt'])

    def test_combined_small_aperture_and_hidden_lower_material_use_short_remedy(self):
        from copy import deepcopy
        from diagnose_retry import corrective_request
        frame = self.job['frame']
        quality = dict(reasons=[{'code': 'mouth-not-open'}, {'code': 'unusable-oral-floor'}],
                       features={'refusedMaterialMeasurement': {'stage': 'lower-enamel'}},
                       metrics=dict(openingPixels=5.458, openingTarget=dict(feasible=True,
                           minimumGapPixels=6.635, maximumGapPixels=61.611,
                           referenceMouthWidthPixels=94.786, targetRelative=.14)))
        before = deepcopy(quality)
        corrected, diagnosis = corrective_request(self.job, frame, quality)
        self.assertEqual(diagnosis['action'], 'increase-observed-aperture')
        self.assertIn('materialAcquisitionTarget', diagnosis)
        self.assertIn('percent', corrected['prompt'])
        for kind in ('floor', 'mandible'):
            prompt = pup.instruction({**self.job, 'kind': kind}, corrected, diagnosis)['prompt']
            self.assertIn('lower jaw lowered', prompt)
            self.assertIn('lower lip below', prompt)
            self.assertNotIn('percent', prompt)
            self.assertLess(len(prompt.split()), 60)
        self.assertEqual(quality, before)
        self.assertFalse(diagnosis['acceptanceThresholdsChanged'])
        self.assertFalse(diagnosis['materialAcquisitionTarget']['usedForAcceptance'])

    def test_short_mixed_remedy_does_not_replace_speech_or_unrelated_diagnoses(self):
        frame = {**self.job['frame'], 'prompt': 'Keep the measured speaking aperture.'}
        diagnosis = dict(action='increase-observed-aperture', materialMeasurement={'stage': 'lower-enamel'})
        self.assertEqual(pup.instruction({**self.job, 'kind': 'grid'}, frame, diagnosis), frame)
        self.assertEqual(pup.instruction(self.job, frame, diagnosis, 'parted-lips-material-v1'), frame)
        for changed in ({'materialMeasurement': {}}, {'materialMeasurement': {'stage': 'upper-crown'}},
                        {'action': 'reduce-gap-preserve-teeth'}, {'action': 'preserve-anchor-pose'}):
            self.assertEqual(pup.instruction(self.job, frame, {**diagnosis, **changed}), frame)

    def test_parted_lips_variant_preserves_other_diagnostics_and_grid_requests(self):
        policy = 'parted-lips-material-v1'; frame = self.job['frame']
        for kind in ('floor', 'mandible'):
            job = {**self.job, 'kind': kind}
            for diagnosis in (None, {'action': 'reveal-lower-incisors'}):
                text = pup.instruction(job, frame, diagnosis, policy)['prompt']
                self.assertEqual(text, 'Her lips are parted, clearly exposing her upper and lower teeth. '
                                 'Keep the same woman, head angle, framing and lighting.')
            for action in ('preserve-source-pose', 'reduce-gap-preserve-teeth', 'expose-distinct-dental-rows'):
                self.assertEqual(pup.instruction(job, frame, {'action': action}, policy), frame)
        self.assertEqual(pup.instruction({**self.job, 'kind': 'grid'}, frame, None, policy), frame)

    def test_policy_change_cannot_reuse_caption_from_previous_policy(self):
        with patch('prompt_expansion.run', side_effect=self.child) as call:
            _, first = self.expand()
            self.config['instructionPolicy'] = 'parted-lips-material-v1'
            frame, second = self.expand()
            self.assertIn('Her lips are parted', frame['prompt'])
            self.assertNotEqual(first['evidence']['path'], second['evidence']['path'])
            again, resumed = self.expand()
            self.assertEqual(again, frame); self.assertEqual(resumed['origin'], 'resumed')
            self.assertEqual(call.call_count, 2)

    def test_short_speech_policy_preserves_measured_target_and_nonprompt_inputs(self):
        from copy import deepcopy
        policy='parted-lips-short-speech-v1'
        for width in [-1,0,1]:
            frame={**self.job['frame'],'expression':{'jawOpen':.5,'mouthWidth':width}}
            job={**self.job,'kind':'grid','frame':frame}
            for action, wording in [('reduce-observed-aperture','barely parted'),
                                    ('increase-observed-aperture','slightly parted')]:
                diagnosis={'action':action,'reasons':['speech-phase-order','unusable-upper-enamel'],
                           'metrics':{'openingTarget':{'targetRelative':.063496,'usedForAcceptance':False}}}
                before=deepcopy([job,frame,diagnosis]);result=pup.instruction(job,frame,diagnosis,policy)
                self.assertIn(wording,result['prompt']);self.assertIn('upper front teeth',result['prompt'])
                for unwanted in ['percent','lower teeth','lower incisors','vertical gap','canine']:
                    self.assertNotIn(unwanted,result['prompt'])
                self.assertEqual({k:v for k,v in result.items() if k!='prompt'},
                                 {k:v for k,v in frame.items() if k!='prompt'})
                self.assertEqual([job,frame,diagnosis],before)
                self.assertLess(len(result['prompt'].split()),65)
            no_teeth=pup.instruction(job,frame,None,policy)
            self.assertNotIn('teeth',no_teeth['prompt'])
            for action in ['preserve-anchor-pose','close-entire-seam','reduce-gap-preserve-teeth','bounded-original-alternative']:
                self.assertEqual(pup.instruction(job,frame,{'action':action},policy),frame)
            for opening in [0,1]:
                other={**frame,'expression':{**frame['expression'],'jawOpen':opening}}
                self.assertEqual(pup.instruction(job,other,None,policy),other)
            self.assertEqual(pup.instruction(job,frame,None,'parted-lips-material-v1'),frame)

    def test_short_speech_policy_keeps_material_requests_and_separate_caption_identity(self):
        for diagnosis in [None,{'action':'reveal-lower-incisors'}, {'action':'expose-upper-incisor-edge'}]:
            self.assertEqual(pup.instruction(self.job,self.job['frame'],diagnosis,'parted-lips-material-v1'),
                             pup.instruction(self.job,self.job['frame'],diagnosis,'parted-lips-short-speech-v1'))
        self.job['kind']='grid';self.job['frame']['expression']={'jawOpen':.5,'mouthWidth':0}
        with patch('prompt_expansion.run',side_effect=self.child) as call:
            self.config['instructionPolicy']='parted-lips-material-v1';_,first=self.expand()
            self.config['instructionPolicy']='parted-lips-short-speech-v1';frame,second=self.expand()
            self.assertNotEqual(first['evidence']['path'],second['evidence']['path'])
            self.assertIn('slightly parted',frame['prompt'])
            again,proof=self.expand();self.assertEqual(again,frame)
            self.assertEqual(proof['origin'],'resumed');self.assertEqual(call.call_count,2)

    def test_v4_bounded_mandibular_variants_retain_inputs_and_diagnostics(self):
        from copy import deepcopy
        job={**self.job,'kind':'mandible'};frame=self.job['frame']
        for stage in ['lower-render-support','lower-enamel','lower-crown','upper-cavity']:
            prompts=[]
            for alternative in range(4):
                diagnosis=dict(action='reveal-lower-incisors',alternative=alternative,
                    materialMeasurement={'stage':stage},acceptanceThresholdsChanged=False)
                before=deepcopy([job,frame,diagnosis])
                result=pup.instruction(job,frame,diagnosis,'parted-lips-short-speech-v4')
                prompts.append(result['prompt'])
                self.assertEqual([job,frame,diagnosis],before)
                self.assertEqual({k:v for k,v in result.items() if k!='prompt'},
                                 {k:v for k,v in frame.items() if k!='prompt'})
                self.assertLess(len(result['prompt'].split()),65)
                for unwanted in ['canine','percent','dark gap','short crowns']:
                    self.assertNotIn(unwanted,result['prompt'])
            self.assertEqual(len(set(prompts)),4)
        for alternative in [-1,4,True,None]:
            with self.assertRaises(ValueError):
                pup.instruction(job,frame,dict(action='reveal-lower-incisors',alternative=alternative,
                    materialMeasurement={'stage':'lower-enamel'}),'parted-lips-short-speech-v4')

    def test_v4_preserves_initial_requests_and_unrelated_remedies(self):
        for kind in ['grid','floor','mandible']:
            for opening in [0,.5,1]:
                frame={**self.job['frame'],'expression':{'jawOpen':opening,'mouthWidth':0}}
                job={**self.job,'kind':kind}
                for diagnosis in [None,dict(action='preserve-anchor-pose'),dict(action='reduce-gap-preserve-teeth'),
                    dict(action='expose-upper-incisor-edge',reasons=['unusable-upper-enamel'],materialMeasurement={'stage':'upper-material-support'})]:
                    self.assertEqual(pup.instruction(job,frame,diagnosis,'parted-lips-short-speech-v4'),
                                     pup.instruction(job,frame,diagnosis,'parted-lips-short-speech-v3'))

    def test_v3_upper_lip_remedy_keeps_aperture_order_and_all_nonprompt_evidence(self):
        from copy import deepcopy
        for width in [-1,0,1]:
            frame={**self.job['frame'],'expression':{'jawOpen':.5,'mouthWidth':width}}
            job={**self.job,'kind':'grid','frame':frame}
            for action in ['expose-upper-incisor-edge','increase-observed-aperture','reduce-observed-aperture']:
                diagnosis=dict(action=action,reasons=['unusable-upper-enamel'],
                    materialMeasurement={'stage':'upper-crown','validColumns':0,'minimumColumns':3},
                    metrics={'openingTarget':{'targetRelative':.1156,'usedForAcceptance':False}})
                before=deepcopy([job,frame,diagnosis])
                result=pup.instruction(job,frame,diagnosis,'parted-lips-short-speech-v3')
                self.assertIn('lift her upper lip',result['prompt'])
                self.assertIn('barely parted' if action=='reduce-observed-aperture' else 'slightly parted',result['prompt'])
                self.assertNotIn('glimpse',result['prompt']);self.assertNotIn('percent',result['prompt'])
                self.assertNotIn('lower teeth',result['prompt']);self.assertLess(len(result['prompt'].split()),70)
                self.assertEqual({k:v for k,v in result.items() if k!='prompt'},{k:v for k,v in frame.items() if k!='prompt'})
                self.assertEqual([job,frame,diagnosis],before)
                old=pup.instruction(job,frame,diagnosis,'parted-lips-short-speech-v2')
                self.assertIn('small glimpse',old['prompt'])

    def test_v3_keeps_v2_initial_material_and_unrelated_remedies(self):
        for kind in ['grid','floor','mandible']:
            for opening in [0,.5,1]:
                frame={**self.job['frame'],'expression':{'jawOpen':opening,'mouthWidth':0}}
                job={**self.job,'kind':kind,'frame':frame}
                for diagnosis in [None,dict(action='preserve-anchor-pose'),
                        dict(action='reduce-gap-preserve-teeth'),
                        dict(action='expose-upper-incisor-edge',reasons=['unusable-upper-enamel'],materialMeasurement={'stage':'upper-material-support'}),
                        dict(action='reveal-lower-incisors',materialMeasurement={'stage':'lower-enamel'})]:
                    self.assertEqual(pup.instruction(job,frame,diagnosis,'parted-lips-short-speech-v3'),
                                     pup.instruction(job,frame,diagnosis,'parted-lips-short-speech-v2'))

    def test_v3_captions_cannot_alias_v2_even_when_initial_instruction_matches(self):
        with patch('prompt_expansion.run',side_effect=self.child) as call:
            self.config['instructionPolicy']='parted-lips-short-speech-v2';frame1,first=self.expand()
            self.config['instructionPolicy']='parted-lips-short-speech-v3';frame2,second=self.expand()
            self.assertEqual(frame1,frame2);self.assertNotEqual(first['evidence']['path'],second['evidence']['path'])
            again,reused=self.expand();self.assertEqual(again,frame2);self.assertEqual(reused['origin'],'resumed')
            self.assertEqual(call.call_count,2)

    def test_material_v2_retains_short_remedy_across_actual_refusal_sequence(self):
        from copy import deepcopy
        from diagnose_retry import corrective_request
        policy = 'parted-lips-short-speech-v2'
        stages = ('lower-enamel', 'lower-crown', 'lower-floor', 'upper-enamel-palette',
                  'upper-cavity', 'upper-enamel-contrast', 'upper-crown')
        for kind in ('floor', 'mandible'):
            job = {**self.job, 'kind': kind}
            job['frame'] = {**job['frame'], 'expression': {'jawOpen': 1, 'mouthWidth': 0}}
            for stage in stages:
                with self.subTest(kind=kind, stage=stage):
                    quality = dict(reasons=[{'code': 'unusable-lower-enamel'}],
                        features={'refusedMaterialMeasurement': {'stage': stage}},
                        metrics=dict(openingPixels=15.2257, openingTarget=dict(feasible=True,
                            minimumGapPixels=8.543, maximumGapPixels=79.328,
                            referenceMouthWidthPixels=122.043, targetRelative=.14)))
                    before = deepcopy(quality)
                    corrected, diagnosis = corrective_request(job, job['frame'], quality)
                    diagnosis_before = deepcopy(diagnosis)
                    result = pup.instruction(job, corrected, diagnosis, policy)
                    self.assertIn('lower jaw lowered', result['prompt'])
                    self.assertIn('lower lip below', result['prompt'])
                    self.assertIn('Both upper and lower tooth rows', result['prompt'])
                    self.assertNotIn('percent', result['prompt'])
                    self.assertEqual(quality, before)
                    self.assertEqual(diagnosis, diagnosis_before)
                    self.assertFalse(diagnosis['acceptanceThresholdsChanged'])
                    self.assertEqual({k:v for k,v in result.items() if k!='prompt'},
                                     {k:v for k,v in corrected.items() if k!='prompt'})
                    # Legacy policies stay reproducible for old frozen studies.
                    if stage.startswith('upper-'):
                        self.assertEqual(pup.instruction(job, corrected, diagnosis,
                            'parted-lips-short-speech-v1'), corrected)

    def test_material_v2_does_not_replace_speech_pose_support_or_overopening(self):
        policy = 'parted-lips-short-speech-v2'
        frame = {**self.job['frame'], 'expression': {'jawOpen': 1, 'mouthWidth': 0}}
        diagnosis = dict(action='expose-upper-incisor-edge',
                         materialMeasurement={'stage': 'upper-cavity'})
        for action in ('reduce-gap-preserve-teeth', 'preserve-anchor-pose',
                       'close-entire-seam', 'bounded-original-alternative'):
            self.assertEqual(pup.instruction(self.job, frame, {**diagnosis, 'action': action}, policy), frame)
        for stage in ('upper-material-support', 'unclassified', None):
            self.assertEqual(pup.instruction(self.job, frame,
                {**diagnosis, 'materialMeasurement': {'stage': stage}}, policy), frame)
        for opening in (0, .5, 1):
            grid_frame = {**frame, 'expression': {**frame['expression'], 'jawOpen': opening}}
            job = {**self.job, 'kind': 'grid', 'frame': grid_frame}
            self.assertEqual(pup.instruction(job, grid_frame, diagnosis, policy),
                             pup.instruction(job, grid_frame, diagnosis, 'parted-lips-short-speech-v1'))
        self.assertEqual(pup.instruction(self.job, frame, None, policy),
                         pup.instruction(self.job, frame, None, 'parted-lips-short-speech-v1'))

    def test_material_v2_caption_identity_is_separate_even_for_identical_initial_instruction(self):
        with patch('prompt_expansion.run', side_effect=self.child) as call:
            self.config['instructionPolicy'] = 'parted-lips-short-speech-v1'
            frame1, first = self.expand()
            self.config['instructionPolicy'] = 'parted-lips-short-speech-v2'
            frame2, second = self.expand()
            self.assertEqual(frame1, frame2)
            self.assertNotEqual(first['evidence']['path'], second['evidence']['path'])
            self.assertEqual(call.call_count, 2)
            again, reused = self.expand()
            self.assertEqual(again, frame2)
            self.assertEqual(reused['origin'], 'resumed')
            self.assertEqual(call.call_count, 2)

    def test_unknown_policy_cannot_start_caption(self):
        self.config['instructionPolicy'] = 'unknown'
        with patch('prompt_expansion.run') as call:
            with self.assertRaisesRegex(ValueError, 'Pinned bounded'): self.expand()
            call.assert_not_called()

    def test_verbatim_caption_is_bound_and_resume_does_not_call_model(self):
        with patch('prompt_expansion.run', side_effect=self.child) as call:
            frame, proof = self.expand()
            self.assertEqual(proof['origin'], 'generated')
            self.assertEqual(frame['prompt'], 'Official expanded caption: '+self.captions[0])
            again, reused = self.expand()
            self.assertEqual(again, frame); self.assertEqual(reused['origin'], 'resumed')
            self.assertEqual(call.call_count, 1)

    def test_modified_caption_cannot_be_promoted_on_resume(self):
        with patch('prompt_expansion.run', side_effect=self.child):
            _, proof = self.expand()
        evidence = read(Path(proof['evidence']['path']))
        Path(evidence['caption']['path']).write_text('different instruction')
        with patch('prompt_expansion.run') as call:
            with self.assertRaisesRegex(ValueError, 'evidence changed'): self.expand()
            call.assert_not_called()

    def test_incomplete_caption_does_not_generate_or_replay(self):
        def truncated(*args, **kwargs):
            self.child(*args, **kwargs)
            output = Path(args[0][args[0].index('--output')+1])
            receipt = read(output/'receipt.json'); receipt['status'] = 'error'; atomic(output/'receipt.json', receipt)
        with patch('prompt_expansion.run', side_effect=truncated) as call:
            with self.assertRaisesRegex(ValueError, 'Complete authenticated'): self.expand()
            with self.assertRaisesRegex(RuntimeError, 'no implicit replay'): self.expand()
            self.assertEqual(call.call_count, 1)
        self.assertEqual(self.photos, [])

    def test_caption_timeout_retains_failure_and_prevents_replay(self):
        with patch('prompt_expansion.run', side_effect=subprocess.TimeoutExpired('caption', 900)) as call:
            with self.assertRaises(subprocess.TimeoutExpired): self.expand()
            self.assertIn('failedPromptExpansion', self.o.summary)
            with self.assertRaisesRegex(RuntimeError, 'no implicit replay'): self.expand()
            self.assertEqual(call.call_count, 1)

    def test_substituted_reference_is_rejected(self):
        def swapped(*args, **kwargs):
            self.child(*args, **kwargs)
            output = Path(args[0][args[0].index('--output')+1])
            receipt = read(output/'receipt.json'); receipt['frames'][0]['references'][0]['source']['sha256'] = 'f'*64
            atomic(output/'receipt.json', receipt)
        with patch('prompt_expansion.run', side_effect=swapped):
            with self.assertRaisesRegex(ValueError, 'reference or completion'): self.expand()

    def configure_loop(self, pass_at):
        self.o.candidates = lambda job: [(dict(job['frame']), None, None, {**self.recipe, 'seed': i}) for i in range(4)]
        def measure(job, folder, manifest, native):
            dest = folder/'measurement'; dest.mkdir(exist_ok=True)
            data = dict(rows=[{'reference': True}, {'rgb': {'sha256': 'photo'}}])
            quality = dict(status='accepted' if int(folder.name) >= pass_at else 'rejected',
                           reasons=[] if int(folder.name) >= pass_at else [{'code': 'unusable-oral-floor'}],
                           features={'refusedMaterialMeasurement': {'stage': 'lower-enamel'}})
            exact(dest/'measurements.json', data); exact(folder/'quality.json', quality)
            return data, quality
        self.o.measure = measure

    def contradictory_child(self, args, folder, label, timeout):
        self.child(args, folder, label, timeout)
        output=Path(args[args.index('--output')+1]);receipt=read(output/'receipt.json')
        caption=output/'caption.txt'
        caption.write_text('Her teeth touch their neighbours; do not show the upper teeth or any tongue.')
        receipt['frames'][0]['caption']=record(caption);atomic(output/'receipt.json',receipt)

    def test_v5_rejects_actual_caption_contradiction_without_rejecting_positive_negations(self):
        job={**self.job,'kind':'mandible'}
        for text in ['do not show the upper teeth or any tongue.', "Don't reveal her lower front teeth.",
                     'Her upper teeth remain hidden.', 'The lower incisors are not visible.']:
            frame={**self.job['frame'],'prompt':text}
            refusal=pup.caption_contract_refusal(job,frame,'parted-lips-short-speech-v5')
            self.assertEqual(refusal['responsibleStage'],'prompt-expansion')
            self.assertEqual(refusal['photographsGenerated'],0)
            self.assertIsNone(pup.caption_contract_refusal(job,frame,'parted-lips-short-speech-v4'))
        for text in ['Both rows are visible; do not show any tongue.', 'Do not hide her upper teeth.',
                     'Do not show gaps between the upper teeth.', 'No teeth are hidden by the lips.']:
            self.assertIsNone(pup.caption_contract_refusal(job,{**self.job['frame'],'prompt':text},'parted-lips-short-speech-v5'))

    def test_v5_caption_refusals_spend_four_slots_and_zero_photographs(self):
        self.config['instructionPolicy']='parted-lips-short-speech-v5';self.job['kind']='mandible';self.configure_loop(0)
        with patch('prompt_expansion.run',side_effect=self.contradictory_child), patch('prompt_expansion.photograph') as photograph:
            with self.assertRaises(QualityExhausted):self.o.observe(self.job)
            photograph.assert_not_called()
        self.assertEqual(self.o.summary['generatedCaptions'],4)
        self.assertEqual(self.o.summary['rejectedCaptionsBeforePhotography'],4)
        self.assertEqual(self.o.summary['generatedPhotographs'],0)
        self.assertEqual(len(set(self.captions)),4)
        self.assertEqual(self.o.summary['frames'][0]['attempts'],[])
        self.assertFalse((self.root/'measured-inputs.json').exists())
        for r in self.o.summary['frames'][0]['captionRefusals']:
            refusal=read(Path(r['evidence']['path']))
            self.assertEqual(refusal['slot'],r['slot']);self.assertIn('promptExpansion',refusal)

    def test_v5_next_valid_caption_can_generate_without_rewriting_the_refused_one(self):
        self.config['instructionPolicy']='parted-lips-short-speech-v5';self.job['kind']='mandible';self.configure_loop(0)
        def child(*args,**kwargs):
            return (self.contradictory_child if not self.captions else self.child)(*args,**kwargs)
        with patch('prompt_expansion.run',side_effect=child), patch('prompt_expansion.photograph',side_effect=lambda o,*a:o.photograph(*a)):
            self.o.observe(self.job)
        self.assertEqual(len(self.photos),1);self.assertEqual(self.o.summary['generatedCaptions'],2)
        self.assertEqual(self.o.summary['rejectedCaptionsBeforePhotography'],1)
        self.assertEqual(self.o.summary['acceptedObservations'],1)
        self.assertIn('upper teeth remain clearly visible',self.captions[1])
        frame=self.o.summary['frames'][0];feedback=read(Path(frame['attempts'][0]['evidence']['feedback']['path']))
        self.assertEqual(feedback['captionRefusals'],frame['captionRefusals'])
        self.assertIsNone(feedback['previousDecision'])

    def test_refusal_drives_next_caption_and_retains_feedback_chain(self):
        self.configure_loop(1)
        with patch('prompt_expansion.run', side_effect=self.child), patch('prompt_expansion.photograph', side_effect=lambda o,*a:o.photograph(*a)):
            self.o.observe(self.job)
        self.assertEqual(len(self.photos), 2); self.assertEqual(len(self.captions), 2)
        self.assertIn('lower jaw lowered', self.captions[1]); self.assertNotIn('canine', self.captions[1])
        report = self.o.summary; self.assertEqual(report['generatedCaptions'], 2)
        self.assertEqual(report['captionInferenceSeconds'], 5)
        attempt = report['frames'][0]['attempts'][1]
        self.assertIn('promptExpansion', attempt['evidence']); self.assertIn('feedback', attempt['evidence'])
        self.assertEqual(read(Path(attempt['evidence']['feedback']['path']))['action'], 'reveal-lower-incisors')
        self.assertEqual(report['acceptedObservations'], 1)

    def test_generated_photo_cache_retains_its_caption_link(self):
        self.configure_loop(0)
        with patch('prompt_expansion.run', side_effect=self.child), patch('prompt_expansion.photograph', side_effect=lambda o,*a:o.photograph(*a)):
            self.o.observe(self.job)
        decision = self.o.summary['frames'][0]['attempts'][0]['evidence']
        inventory = read(self.root/'photo-cache.json')['receipts']
        self.assertEqual(inventory[0]['promptExpansion'], decision['promptExpansion'])

    def test_cached_caption_survives_fresh_qualification_without_an_inference_or_cost(self):
        self.configure_loop(0)
        with patch('prompt_expansion.run', side_effect=self.child), patch('prompt_expansion.photograph', side_effect=lambda o,*a:o.photograph(*a)):
            self.o.observe(self.job)
        attempt = self.o.summary['frames'][0]['attempts'][0]
        decision = attempt['evidence']; request = read(Path(decision['request']['path']))['frames'][0]
        native = Path(decision['receipt']['path']).parent
        # Complete fixture receipt for the ordinary cached measurement path.
        atomic(native/'receipt.json', {'rootPhoto': self.o.config['rootPhoto']})
        cached = dict(request, rgb=decision['image']['path'], seconds=1)
        self.o.root = self.root/'fresh'; self.o.root.mkdir()
        self.o.summary = {'frames': [], 'status': 'running'}; self.o.accepted = {}; self.o.new_cache = []
        def candidates(job):
            self.o.cached_request_evidence = {self.o.candidate_key(request, self.recipe): {'promptExpansion': decision['promptExpansion']}}
            return [(request, cached, native, self.recipe)]
        self.o.candidates = candidates
        with patch('prompt_expansion.run') as caption, patch('prompt_expansion.photograph') as photograph:
            self.o.observe(self.job); caption.assert_not_called(); photograph.assert_not_called()
        summary = self.o.summary
        self.assertEqual(summary['generatedCaptions'], 0); self.assertEqual(summary['captionInferenceSeconds'], 0)
        self.assertEqual(summary['generatedPhotographs'], 0); self.assertEqual(summary['acceptedObservations'], 1)
        self.assertEqual(summary['frames'][0]['attempts'][0]['evidence']['promptExpansion'], decision['promptExpansion'])
        self.assertEqual(summary['frames'][0]['promptExpansions'][0]['origin'], 'cache')

    def test_cached_caption_rejects_nested_mutation_or_different_native_request(self):
        with patch('prompt_expansion.run', side_effect=self.child):
            frame, expansion = self.expand()
        with patch('prompt_expansion.run') as caption:
            self.assertEqual(pup.reuse(expansion['evidence'], frame)['seconds'], 0)
            for changed in ({'prompt': 'Other prompt'}, {'id': 'another-role'},
                            {'input': {**frame['input'], 'sha256': 'other'}}):
                with self.assertRaisesRegex(ValueError, 'Cached'):
                    pup.reuse(expansion['evidence'], {**frame, **changed})
            evidence = read(Path(expansion['evidence']['path']))
            Path(evidence['caption']['path']).write_text('Modified caption')
            with self.assertRaisesRegex(ValueError, 'evidence changed'):
                pup.reuse(expansion['evidence'], frame)
            caption.assert_not_called()

    def test_four_failed_slots_stop_without_publishing_or_changing_gates(self):
        self.configure_loop(99)
        with patch('prompt_expansion.run', side_effect=self.child), patch('prompt_expansion.photograph', side_effect=lambda o,*a:o.photograph(*a)):
            with self.assertRaises(QualityExhausted): self.o.observe(self.job)
        self.assertEqual(len(self.photos), 4); self.assertEqual(len(self.captions), 2)
        self.assertEqual(self.o.summary['generatedCaptions'], 2)
        self.assertEqual([p['origin'] for p in self.o.summary['frames'][0]['promptExpansions']],
                         ['generated', 'generated', 'resumed', 'resumed'])
        self.assertEqual(self.o.summary['acceptedObservations'], 0)
        self.assertFalse((self.root/'measured-inputs.json').exists())

    def test_completed_loop_resumes_without_caption_or_photo_inference(self):
        self.configure_loop(1)
        with patch('prompt_expansion.run', side_effect=self.child), patch('prompt_expansion.photograph', side_effect=lambda o,*a:o.photograph(*a)):
            self.o.observe(self.job)
        self.o.summary = {'frames': [], 'status': 'running'}
        self.o.accepted = {}; self.o.new_cache = []
        with patch('prompt_expansion.run') as call, patch('prompt_expansion.photograph', side_effect=lambda o,*a:o.photograph(*a)):
            self.o.observe(self.job)
            call.assert_not_called()
        self.assertEqual(len(self.photos), 2)
        self.assertEqual(self.o.summary['generatedCaptions'], 0)
        self.assertEqual(self.o.summary['generatedPhotographs'], 0)
        self.assertEqual(self.o.summary['acceptedObservations'], 1)

    def test_effective_caption_deduplication_still_precedes_photo_inference(self):
        self.configure_loop(99)
        self.o.candidates = lambda job: [(dict(job['frame']), None, None, self.recipe) for _ in range(4)]
        def same_caption(*args, **kwargs):
            self.child(*args, **kwargs)
            output = Path(args[0][args[0].index('--output')+1])
            caption = output/'caption.txt'; caption.write_text('Identical final caption')
            receipt = read(output/'receipt.json'); receipt['frames'][0]['caption'] = record(caption)
            atomic(output/'receipt.json', receipt)
        with patch('prompt_expansion.run', side_effect=same_caption), patch('prompt_expansion.photograph', side_effect=lambda o,*a:o.photograph(*a)):
            with self.assertRaises(QualityExhausted): self.o.observe(self.job)
        self.assertEqual(len(self.photos), 1)
        self.assertEqual(len(self.o.summary['frames'][0]['skippedDuplicateRequests']), 3)

    def test_completed_photo_child_is_authenticated_and_reused_without_launch(self):
        self.o.expression.cached_frames = lambda *args: ({}, {self.job['frame']['id']: dict(self.job['frame'], rgb='native', seconds=1)})
        def photo_child(args, folder, label, timeout):
            self.assertEqual(label, 'photograph'); self.assertEqual(timeout, 1800)
            native = folder/'native'; native.mkdir(); atomic(native/'receipt.json', {'fixture': True})
        with patch('prompt_expansion.run', side_effect=photo_child) as call, patch('oral_mask.verify_frame'):
            frame, new = pup.photograph(self.o, self.job['frame'], {}, self.root/'native', self.recipe)
            self.assertTrue(new)
            again, new = pup.photograph(self.o, self.job['frame'], {}, self.root/'native', self.recipe)
            self.assertFalse(new); self.assertEqual(frame, again); self.assertEqual(call.call_count, 1)

    def test_caption_and_photograph_models_cannot_be_resident_together(self):
        self.o.model = object()
        with self.assertRaisesRegex(ValueError, 'resident'):
            pup.photograph(self.o, self.job['frame'], {}, self.root/'native', self.recipe)

    def test_photograph_child_deadline_preserves_recipe_and_blocks_replay(self):
        with patch('prompt_expansion.run', side_effect=subprocess.TimeoutExpired('photo', 1800)) as call:
            with self.assertRaises(subprocess.TimeoutExpired):
                pup.photograph(self.o, self.job['frame'], {}, self.root/'native', {**self.recipe, 'seed': 1729})
            self.assertEqual(call.call_args.kwargs['timeout'], 1800)
            self.assertEqual(read(self.root/'photograph-task.json')['recipe']['seed'], 1729)
            self.assertIn('failedAcquisition', self.o.summary)
            with self.assertRaisesRegex(RuntimeError, 'no implicit replay'):
                pup.photograph(self.o, self.job['frame'], {}, self.root/'native', {**self.recipe, 'seed': 1729})
            self.assertEqual(call.call_count, 1)


class CommittedPhotoRecovery(unittest.TestCase):
    def setUp(self):
        CaptionBridge.setUp(self)
        import generate_expression_views as native
        self.o.expression.cached_frames = native.cached_frames
        self.o.expression.request_key = native.request_key
        self.manifest = dict(rootPhoto={}, frames=[self.job['frame']])
        atomic(self.root/'request.json', self.manifest)

    def photo_child(self, args, folder, label, timeout):
        from PIL import Image
        native = folder/'native'; native.mkdir(exist_ok=True)
        target = native/(self.job['frame']['id']+'.png')
        Image.new('RGB', (768, 768), (200, 170, 150)).save(target)
        frame = dict(self.job['frame'], rgb=str(target), sha256=record(target)['sha256'], seconds=1,
            requestKey=self.o.expression.request_key(self.recipe, {}, self.job['frame']))
        atomic(native/'receipt.json', dict(schema='queen.face.expression-generation.v1', status='complete',
            recipe=self.recipe, rootPhoto={}, frames=[frame], manifestSha256=record(folder/'request.json')['sha256']))
        raise subprocess.CalledProcessError(-5, ['photograph'])

    def invoke(self):
        return pup.photograph(self.o, self.job['frame'], self.manifest, self.root/'native', self.recipe)

    def test_committed_trap_is_recovered_once_but_not_accepted_as_quality(self):
        with patch('prompt_expansion.run', side_effect=self.photo_child) as call, patch('oral_mask.verify_frame'):
            frame, new = self.invoke()
            self.assertTrue(new)
            recovery = read(self.root/'photograph-recovery.json')
            self.assertFalse(recovery['qualityAccepted']); self.assertTrue(recovery['qualityQualificationRequired'])
            self.assertFalse(recovery['thresholdsChanged']); self.assertFalse(recovery['newInferenceReplayed'])
            self.assertEqual(record(Path(frame['rgb'])), recovery['image'])
            self.assertEqual(read(self.root/'photograph-failure.json')['returnCode'], -5)
            self.assertEqual(len(self.o.summary['childExitRecoveries']), 1)
            _, new = self.invoke(); self.assertFalse(new); self.assertEqual(call.call_count, 1)

    def test_bad_or_partial_output_does_not_hide_a_trap(self):
        for case in ['incomplete', 'image-tampered', 'request-tampered', 'wrong-size']:
            with self.subTest(case=case):
                with tempfile.TemporaryDirectory() as directory:
                    original = self.root; self.root = Path(directory).resolve()
                    self.o.root = self.root; atomic(self.root/'request.json', self.manifest)
                    def bad(*args, **kwargs):
                        try: self.photo_child(*args, **kwargs)
                        except subprocess.CalledProcessError:
                            path=self.root/'native/receipt.json'; receipt=read(path); image=Path(receipt['frames'][0]['rgb'])
                            if case=='incomplete': receipt['status']='running'
                            elif case=='image-tampered': image.write_bytes(b'changed')
                            elif case=='request-tampered': receipt['frames'][0]['prompt']='different'
                            else:
                                from PIL import Image
                                Image.new('RGB',(32,32)).save(image);receipt['frames'][0]['sha256']=record(image)['sha256']
                            atomic(path,receipt)
                            raise
                    try:
                        with patch('prompt_expansion.run', side_effect=bad), patch('oral_mask.verify_frame'):
                            with self.assertRaises(subprocess.CalledProcessError): self.invoke()
                        self.assertFalse((self.root/'photograph-recovery.json').exists())
                        self.assertIn('completionRejected',read(self.root/'photograph-failure.json'))
                    finally: self.root=original; self.o.root=original

    def test_other_exits_and_timeout_remain_fatal_even_with_complete_output(self):
        for error in [subprocess.CalledProcessError(-15,['photo']), subprocess.CalledProcessError(1,['photo']), subprocess.TimeoutExpired('photo',1800)]:
            with self.subTest(error=repr(error)), tempfile.TemporaryDirectory() as directory:
                original=self.root;self.root=Path(directory).resolve();self.o.root=self.root
                atomic(self.root/'request.json',self.manifest)
                def fail(*args, **kwargs):
                    try:self.photo_child(*args, **kwargs)
                    except subprocess.CalledProcessError:raise error
                try:
                    with patch('prompt_expansion.run',side_effect=fail),patch('oral_mask.verify_frame'):
                        with self.assertRaises(type(error)):self.invoke()
                    self.assertFalse((self.root/'photograph-recovery.json').exists())
                finally:self.root=original;self.o.root=original


if __name__ == '__main__':
    unittest.main()
