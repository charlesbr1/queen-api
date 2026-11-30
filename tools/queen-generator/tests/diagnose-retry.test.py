import copy, sys, unittest
from pathlib import Path
from unittest.mock import Mock
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'lib/portrait-authoring/python'))
from diagnose_retry import corrective_request, retain_measured_support_feedback
from observe import Observer, QualityExhausted

class FeedbackTests(unittest.TestCase):
    def job(self, opening=1):
        return dict(key='grid-left-neutral-open',kind='grid',angle='left',frame=dict(id='left-neutral-open',input={'sha256':'unchanged'},expression=dict(jawOpen=opening,mouthWidth=0),prompt='Initial'))
    def test_excessive_opening_changes_physical_instruction_not_threshold_or_input(self):
        job=self.job();q=dict(status='rejected',reasons=[dict(code='mouth-over-open')],metrics={'openingRelative':.70369})
        before=copy.deepcopy([job,q]);r,d=corrective_request(job,job['frame'],q)
        self.assertIn('almost meet',r['prompt']);self.assertEqual(r['input'],job['frame']['input'])
        self.assertEqual([job,q],before);self.assertFalse(d['acceptanceThresholdsChanged'])
        self.assertEqual(d['metrics']['openingRelative'],.70369)
    def test_wrong_closed_photo_requests_full_seam_including_corners(self):
        j=self.job(0);r,d=corrective_request(j,j['frame'],{'reasons':[{'code':'teeth-in-closed-mouth'}]})
        self.assertIn('BOTH corners',r['prompt']);self.assertEqual(d['action'],'close-entire-seam')
    def test_phase_order_changes_the_next_photo_in_the_measured_direction(self):
        for direction,action in [('increase','increase-observed-aperture'),('decrease','reduce-observed-aperture')]:
            j=self.job(.5);q={'reasons':[{'code':'speech-phase-order'}], 'metrics':{'openingOrderConflicts':[{'correction':direction}]}}
            _,d=corrective_request(j,j['frame'],q);self.assertEqual(d['action'],action)
        q['metrics']['openingOrderConflicts'].append({'correction':'increase'})
        _,d=corrective_request(j,j['frame'],q);self.assertEqual(d['action'],'bounded-original-alternative')
    def test_fixed_seed_corrective_alternatives_are_distinct_and_bounded(self):
        j=self.job();j['kind']='mandible';q={'reasons':[{'code':'unusable-lower-enamel'}]}
        requests=[corrective_request(j,j['frame'],q,alternative=i)[0] for i in range(4)]
        self.assertEqual(len({r['prompt'] for r in requests}),4)
        self.assertTrue(all(r['input']==j['frame']['input'] and r['expression']==j['frame']['expression'] for r in requests))
        self.assertTrue(all('short natural upper and lower incisor rows' in r['prompt'] for r in requests))
        with self.assertRaises(ValueError):corrective_request(j,j['frame'],q,alternative=4)

    def test_measured_lower_enamel_refusal_targets_lip_occlusion_and_preserves_evidence(self):
        j=self.job();j['kind']='floor'
        q={'reasons':[{'code':'unusable-oral-floor'}], 'features':{'refusedMaterialMeasurement':{'stage':'lower-enamel','validColumns':9,'columns':73,'minimumColumnFraction':.5}}}
        before=copy.deepcopy(q);r,d=corrective_request(j,j['frame'],q)
        self.assertEqual(d['action'],'reveal-lower-incisors');self.assertIn('LOWER LIP',r['prompt'])
        self.assertEqual(d['materialMeasurement'],q['features']['refusedMaterialMeasurement'])
        self.assertEqual(q,before);self.assertEqual(r['input'],j['frame']['input']);self.assertFalse(d['acceptanceThresholdsChanged'])

    def test_reader_exposure_refusal_targets_lower_lip_without_increasing_jaw_target(self):
        j=self.job();j['kind']='mandible'
        evidence={'stage':'lower-render-support','estimatedExposedCrownPixels':1.02,'minimumVisiblePixels':2.5}
        q={'reasons':[{'code':'unusable-lower-enamel'}],'features':{'refusedMaterialMeasurement':evidence}}
        before=copy.deepcopy(q);r,d=corrective_request(j,j['frame'],q)
        self.assertEqual(d['action'],'reveal-lower-incisors')
        self.assertEqual(d['materialMeasurement'],evidence)
        self.assertNotIn('materialAcquisitionTarget',d)
        self.assertEqual(r['input'],j['frame']['input']);self.assertEqual(q,before)
        self.assertFalse(d['acceptanceThresholdsChanged'])

    def test_older_unmeasurable_cache_does_not_erase_measured_support_diagnosis(self):
        def refusal(stage):
            return {'reasons':[{'code':'unusable-lower-enamel'}],
                    'features':{'refusedMaterialMeasurement':{'stage':stage}}}
        previous=refusal('lower-render-support');before=copy.deepcopy(previous)
        for stage in ['upper-enamel-palette','lower-enamel','lower-crown']:
            current=refusal(stage)
            self.assertTrue(retain_measured_support_feedback(previous,current,True))
            self.assertFalse(retain_measured_support_feedback(previous,current,False))
        self.assertFalse(retain_measured_support_feedback(previous,refusal('lower-render-support'),True))
        pose=refusal('lower-enamel');pose['reasons'].append({'code':'head-yaw-drift'})
        self.assertFalse(retain_measured_support_feedback(previous,pose,True))
        self.assertFalse(retain_measured_support_feedback(None,refusal('lower-enamel'),True))
        self.assertEqual(previous,before)

    def test_palette_refusal_does_not_assert_that_the_photograph_lacks_teeth(self):
        j=self.job();j['kind']='floor'
        e={'stage':'upper-enamel-palette','samples':4,'minimumSamples':5,
           'probes':[{'imageColumn':257,'searchY':[475,483],'acceptedSamples':4}]}
        q={'reasons':[{'code':'unusable-oral-floor'}], 'features':{'refusedMaterialMeasurement':e}}
        before=copy.deepcopy(q);r,d=corrective_request(j,j['frame'],q)
        self.assertEqual(d['responsibleStage'],'measurement-or-photograph')
        self.assertEqual(d['causeConfidence'],'ambiguous-from-measured-refusal')
        self.assertEqual(d['materialMeasurement'],e);self.assertIsNot(d['materialMeasurement'],e)
        self.assertEqual(d['action'],'expose-distinct-dental-rows')
        self.assertNotIn('materialAcquisitionTarget',d)
        self.assertEqual(r['input'],j['frame']['input']);self.assertFalse(d['acceptanceThresholdsChanged'])
        self.assertEqual(q,before)
        # An independently measured excessive opening retains its own remedy.
        q['reasons'].append({'code':'mouth-over-open'})
        _,d=corrective_request(j,j['frame'],q)
        self.assertEqual(d['responsibleStage'],'photograph')
        self.assertEqual(d['action'],'reduce-gap-preserve-teeth')

    def test_upper_localization_ambiguity_survives_a_separate_aperture_refusal(self):
        j=self.job(.5)
        for stage in ['upper-cavity','upper-enamel-contrast','upper-crown','upper-enamel-palette']:
            e={'stage':stage,'probes':[{'searchY':[527,527],'cavitySearchY':[527,529]}]}
            q={'reasons':[{'code':'unusable-upper-enamel'}], 'features':{'refusedMaterialMeasurement':e}}
            before=copy.deepcopy(q);r,d=corrective_request(j,j['frame'],q)
            self.assertEqual(d['responsibleStage'],'measurement-or-photograph')
            self.assertEqual(d['causeConfidence'],'ambiguous-from-measured-refusal')
            self.assertEqual(d['materialCause']['measuredStage'],stage)
            self.assertEqual(d['materialMeasurement'],e);self.assertEqual(q,before)
            q['reasons'].append({'code':'speech-phase-order'})
            q['metrics']={'openingOrderConflicts':[{'correction':'decrease'}]}
            r,d=corrective_request(j,j['frame'],q)
            self.assertEqual(d['responsibleStage'],'photograph')
            self.assertEqual(d['action'],'reduce-observed-aperture')
            self.assertEqual(d['materialCause']['responsibleStage'],'measurement-or-photograph')
            self.assertFalse(d['acceptanceThresholdsChanged'])
        q={'reasons':[{'code':'unusable-lower-enamel'}], 'features':{'refusedMaterialMeasurement':{'stage':'lower-enamel'}}}
        _,d=corrective_request(j,j['frame'],q)
        self.assertEqual(d['materialCause']['responsibleStage'],'measurement-or-photograph')
        self.assertEqual(d['responsibleStage'],'measurement-or-photograph')
        q['reasons'].append({'code':'mouth-over-open'})
        _,d=corrective_request(j,j['frame'],q)
        self.assertEqual(d['responsibleStage'],'photograph')
        self.assertEqual(d['action'],'reduce-gap-preserve-teeth')
        self.assertEqual(d['materialCause']['measuredStage'],'lower-enamel')

    def test_small_upper_enamel_remedy_keeps_absolute_aperture_without_requesting_lower_row(self):
        j=self.job(.5)
        q={'reasons':[{'code':'unusable-upper-enamel'}], 'metrics':{'openingTarget':{'feasible':True,'targetRelative':.065}}}
        before=copy.deepcopy(q);r,d=corrective_request(j,j['frame'],q)
        self.assertEqual(d['action'],'expose-upper-incisor-edge')
        self.assertIn('6.50 percent',r['prompt']);self.assertIn('upper front incisors',r['prompt'])
        self.assertNotIn('lower incisor row',r['prompt']);self.assertEqual(q,before)
        self.assertEqual(r['input'],j['frame']['input']);self.assertFalse(d['acceptanceThresholdsChanged'])
    def test_absolute_target_describes_aperture_height_without_vertical_slit_instruction(self):
        j = self.job(.5)
        q = {'reasons': [{'code': 'mouth-not-open'}],
             'metrics': {'openingTarget': {'feasible': True, 'targetRelative': .063496}}}
        before = copy.deepcopy([j, q])
        for alternative in range(4):
            r, d = corrective_request(j, j['frame'], q, alternative)
            self.assertIn('opening between the inner lips has a height of about 6.35 percent', r['prompt'])
            self.assertNotIn('vertical gap', r['prompt'])
            self.assertNotIn('vertical opening', r['prompt'])
            self.assertEqual(d['metrics'], q['metrics'])
            self.assertEqual(r['input'], j['frame']['input'])
            self.assertEqual(r['expression'], j['frame']['expression'])
            self.assertFalse(d['acceptanceThresholdsChanged'])
        self.assertEqual([j, q], before)

    def test_mixed_aperture_refusal_keeps_required_upper_enamel(self):
        j = self.job(.5)
        for reason, conflicts in [('mouth-not-open', []),
                                  ('speech-phase-order', [{'correction': 'increase'}]),
                                  ('speech-phase-order', [{'correction': 'decrease'}])]:
            q = {'reasons': [{'code': reason}, {'code': 'unusable-upper-enamel'}],
                 'features': {'refusedMaterialMeasurement': {'stage': 'upper-crown'}},
                 'metrics': {'openingOrderConflicts': conflicts,
                             'openingTarget': {'feasible': True, 'targetRelative': .063496}}}
            before = copy.deepcopy([j, q])
            r, d = corrective_request(j, j['frame'], q)
            self.assertIn(d['action'], ['increase-observed-aperture', 'reduce-observed-aperture'])
            self.assertIn('upper front teeth clearly visible', r['prompt'])
            self.assertIn('6.35 percent', r['prompt'])
            self.assertNotIn('lower incisor row', r['prompt'])
            self.assertEqual([j, q], before)
            self.assertFalse(d['acceptanceThresholdsChanged'])
            q['reasons'] = [{'code': reason}]
            r, _ = corrective_request(j, j['frame'], q)
            self.assertNotIn('upper front teeth clearly visible', r['prompt'])

    def test_upper_edge_material_retry_keeps_both_required_rows(self):
        q = {'reasons': [{'code': 'unusable-oral-floor'}],
             'features': {'refusedMaterialMeasurement': {'stage': 'upper-cavity'}},
             'metrics': {'openingTarget': {'feasible': True, 'targetRelative': .14}}}
        for kind in ('floor', 'mandible'):
            j = self.job(); j['kind'] = kind
            before = copy.deepcopy([j, q])
            for alternative in range(4):
                r, d = corrective_request(j, j['frame'], q, alternative)
                self.assertEqual(d['action'], 'expose-upper-incisor-edge')
                self.assertIn('upper front incisors', r['prompt'])
                self.assertIn('distinct lower tooth row visible above the lower lip', r['prompt'])
                self.assertIn('14.00 percent', r['prompt'])
                self.assertEqual(r['input'], j['frame']['input'])
                self.assertEqual(r['expression'], j['frame']['expression'])
                self.assertFalse(d['acceptanceThresholdsChanged'])
            self.assertEqual([j, q], before)
        j = self.job()
        r, _ = corrective_request(j, j['frame'], q)
        self.assertNotIn('distinct lower tooth row', r['prompt'])

    def test_material_aperture_explores_measured_remaining_interval_without_changing_grid_states(self):
        j=self.job();j['kind']='floor'
        q={'reasons':[{'code':'unusable-oral-floor'}], 'features':{'refusedMaterialMeasurement':{'stage':'lower-enamel','validColumns':0,'columns':73}},
           'metrics':{'openingPixels':20,'openingTarget':{'feasible':True,'minimumGapPixels':7,'maximumGapPixels':65,'referenceMouthWidthPixels':100,'targetGapPixels':14,'targetRelative':.14}}}
        before=copy.deepcopy(q);r,d=corrective_request(j,j['frame'],q)
        self.assertEqual(d['materialAcquisitionTarget']['targetGapPixels'],42.5)
        self.assertIn('42.50 percent',r['prompt']);self.assertFalse(d['materialAcquisitionTarget']['usedForAcceptance'])
        self.assertEqual(q,before);self.assertEqual(r['input'],j['frame']['input'])
        # Repeated missing material explores a smaller remaining interval.
        q['metrics']['openingPixels']=50;r,d=corrective_request(j,j['frame'],q)
        self.assertEqual(d['materialAcquisitionTarget']['targetGapPixels'],57.5)
        j['kind']='grid';r,d=corrective_request(j,j['frame'],q)
        self.assertNotIn('materialAcquisitionTarget',d);self.assertIn('14.00 percent',r['prompt'])
        # A maximum-opening refusal still reduces the aperture; no escalation.
        j['kind']='floor';q['reasons'].append({'code':'mouth-over-open'})
        r,d=corrective_request(j,j['frame'],q);self.assertEqual(d['action'],'reduce-gap-preserve-teeth')
        self.assertNotIn('materialAcquisitionTarget',d)

    def test_closed_material_retry_keeps_lower_row_requirement_and_rejects_invalid_evidence(self):
        j=self.job();j['kind']='floor'
        q={'reasons':[{'code':'mouth-not-open'},{'code':'unusable-oral-floor'}], 'features':{'refusedMaterialMeasurement':{'stage':'lower-enamel'}},
           'metrics':{'openingPixels':1,'openingTarget':{'feasible':True,'minimumGapPixels':7,'maximumGapPixels':65,'referenceMouthWidthPixels':100,'targetRelative':.14}}}
        r,d=corrective_request(j,j['frame'],q);self.assertEqual(d['action'],'increase-observed-aperture')
        self.assertIn('separate lower tooth row',r['prompt']);self.assertEqual(d['materialAcquisitionTarget']['targetGapPixels'],36)
        # Closed-lip landmark measurements can have a signed negative gap.
        # It remains a photographic refusal, not malformed numerical evidence.
        q['metrics']['openingPixels']=-.4
        r,d=corrective_request(j,j['frame'],q)
        self.assertEqual(d['materialAcquisitionTarget']['targetGapPixels'],36)
        for invalid in [float('nan'),float('inf'),True]:
            q['metrics']['openingPixels']=invalid
            with self.assertRaises(ValueError):corrective_request(j,j['frame'],q)

    def test_upper_crown_probe_evidence_is_preserved_in_the_source_remedy(self):
        j=self.job(.5);e={'stage':'upper-crown','validColumns':2,'columns':5,'minimumColumns':3,'minimumRunPixels':2}
        q={'reasons':[{'code':'unusable-upper-enamel'}], 'features':{'refusedMaterialMeasurement':e}}
        r,d=corrective_request(j,j['frame'],q);self.assertEqual(d['action'],'expose-upper-incisor-edge')
        self.assertEqual(d['materialMeasurement'],e);self.assertIsNot(d['materialMeasurement'],e)
        self.assertEqual(r['input'],j['frame']['input']);self.assertFalse(d['acceptanceThresholdsChanged'])

    def test_reduction_describes_final_open_shape_from_the_native_closed_source(self):
        j=self.job(.5);q={'reasons':[{'code':'speech-phase-order'}], 'metrics':{'openingOrderConflicts':[{'correction':'decrease'}], 'openingTarget':{'feasible':True,'targetRelative':.05}}}
        r,d=corrective_request(j,j['frame'],q)
        self.assertIn('5.00 percent',r['prompt']);self.assertIn('clearly OPEN',r['prompt'])
        self.assertNotIn('Raise the lower jaw',r['prompt']);self.assertEqual(r['input'],j['frame']['input'])
    def test_pose_drift_uses_a_measured_mask_without_using_an_extra_attempt(self):
        import oral_mask
        j=self.job();base={'inputMode':'source-native-expression-edit','seed':86}
        q={'reasons':[{'code':'mouth-not-open'},{'code':'head-yaw-drift'}]}
        _,d=corrective_request(j,j['frame'],q)
        recipes=[oral_mask.pose_retry(oral_mask.recipe_for(base,j,slot),j,d,slot) for slot in range(4)]
        self.assertEqual(len({v['seed'] for v in recipes}),4)
        self.assertTrue(all(v['inputMode']==oral_mask.MASK_MODE for v in recipes))
        self.assertEqual(base,{'inputMode':'source-native-expression-edit','seed':86})
        self.assertEqual(oral_mask.pose_retry(base,j,{'reasons':['mouth-not-open']},0),base)
        j['kind']='mandible';self.assertEqual(oral_mask.pose_retry(base,j,d,0),base)

    def test_unknown_failure_is_not_fabricated_as_correctable(self):
        j=self.job();r,d=corrective_request(j,j['frame'],{'reasons':[{'code':'unknown-measurement'}]})
        self.assertEqual(r,j['frame']);self.assertEqual(d['action'],'bounded-original-alternative')
    def test_quality_exhaustion_preserves_independent_roles_and_never_finishes(self):
        o=object.__new__(Observer);o.config={'jobs':[{'key':k}for k in ['bad','good','bad2']]};o.summary={};o.save=Mock();o.finish=Mock();seen=[]
        def observe(j):
            seen.append(j['key'])
            if j['key']!='good':raise QualityExhausted(j['key'])
        o.observe=observe
        with self.assertRaises(QualityExhausted):o.run_jobs()
        self.assertEqual(seen,['bad','good','bad2']);self.assertEqual(o.summary['rejectedRoles'],['bad','bad2']);o.finish.assert_not_called()
    def test_integrity_error_stops_before_other_roles(self):
        o=object.__new__(Observer);o.config={'jobs':[{'key':'bad'},{'key':'next'}]};o.summary={};o.observe=Mock(side_effect=ValueError('corrupt'));o.finish=Mock()
        with self.assertRaises(ValueError):o.run_jobs()
        self.assertEqual(o.observe.call_count,1);o.finish.assert_not_called()

if __name__=='__main__':unittest.main()
