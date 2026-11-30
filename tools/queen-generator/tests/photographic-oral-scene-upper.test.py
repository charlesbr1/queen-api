"""Upper anatomical datums are replayed and cannot borrow another view."""
import copy
import json
import sys
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path
import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'lib/portrait-build/python'))
import photographic_oral_scene as scene


class UpperSceneTests(unittest.TestCase):
    def test_both_catalogs_admit_native_receipts_without_legacy_image_alias(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            def save(name, value):
                p = root/name
                p.write_text(json.dumps(value))
                return scene.record(p)
            photo = root/'native.png'
            Image.new('RGB', (16, 16), (120, 90, 80)).save(photo)
            native = scene.record(photo)
            prompt = save('prompt.json', 'acquired oral photograph')
            request = save('request.json', dict(schema='queen.imagegen-native-acquisition-request.v1',
                mode='builtin-imagegen-only', prompt=prompt, references=[native], expression=dict(jawOpen=1)))
            normalization = save('normalization.json', dict(operation='square-lanczos-to-768-v1', source=native, output=native))
            generation = save('generation.json', dict(schema='queen.imagegen-native-acquisition-output.v1',
                backend='built-in image_gen', preservedNativeCopy=native, originalBuiltInOutput=native,
                nativeBytesUnmodified=True, nativeSquareOutput=True, request=request, prompt=prompt,
                referencedInputs=[native]))
            measurement = save('measurement.json', dict(rows=[dict(id='sample', opening=1, rgb=native,
                nativeAcquisitionEvidence=dict(toolOutput=generation, request=request, prompt=prompt,
                    normalization=normalization))]))
            entry = dict(id='sample', measurementRowId='sample', opening=1, articulator=False,
                native=native, generation=generation, generationSha256=generation['sha256'],
                normalization=normalization, measurement=measurement, sourceMeasurement=measurement,
                evidence=save('edge.json', {}), overlay=native)
            for plate in ['lower', 'upper']:
                method = getattr(scene, plate+'_incisal_2d')
                catalog = dict(kind='observed-'+plate+'-central-incisor-targets-v1',
                    coordinateFrameKind=scene.COORDINATE_KIND, method=scene.record(method.__file__),
                    directionalEngine=scene.record(scene.lower_incisal_2d.__file__), rows=[entry])
                # Real provenance admission must reach numerical replay. Only
                # that replay is doubled; missing anatomy still cannot pass.
                with patch.object(scene, 'replay_'+plate+'_incisal', side_effect=RuntimeError('native replay reached')):
                    with self.assertRaisesRegex(RuntimeError, 'native replay reached'):
                        getattr(scene, 'replay_'+plate+'_catalog')(catalog, None, None)
                    photo.write_bytes(b'changed native pixels')
                    with self.assertRaisesRegex(ValueError, 'input changed'):
                        getattr(scene, 'replay_'+plate+'_catalog')(catalog, None, None)
                    Image.new('RGB', (16, 16), (120, 90, 80)).save(photo)

    def test_catalog_relative_rgb_uses_measurement_folder_and_still_checks_bytes(self):
        # Reproduce portable authoring inputs from a cwd outside their folder.
        # Stop at the next missing lineage record only after the real RGB hash
        # check succeeds; a changed RGB must instead fail its original binding.
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            (root/'photos').mkdir()
            rgb = root/'photos/rgb.png'
            rgb.write_bytes(b'bound source pixels')
            rgb_record = scene.record(rgb)
            missing = root/'normalization-not-present.json'
            measurement = root/'measurements.json'
            original = dict(rows=[dict(id='sample', opening=1,
                rgb=dict(rgb_record, path='photos/rgb.png'))])
            measurement.write_text(json.dumps(original))
            measured = scene.record(measurement)
            entry = dict(id='sample', measurementRowId='sample', opening=1,
                articulator=False, measurement=measured, sourceMeasurement=measured,
                normalization=dict(path=str(missing), sha256='a'*64, bytes=1))
            cases = [
                (scene.replay_lower_catalog, dict(
                    kind='observed-lower-central-incisor-targets-v1',
                    coordinateFrameKind=scene.COORDINATE_KIND,
                    method=scene.record(scene.lower_incisal_2d.__file__), rows=[entry])),
                (scene.replay_upper_catalog, dict(
                    kind='observed-upper-central-incisor-targets-v1',
                    coordinateFrameKind=scene.COORDINATE_KIND,
                    method=scene.record(scene.upper_incisal_2d.__file__),
                    directionalEngine=scene.record(scene.lower_incisal_2d.__file__), rows=[entry])),
            ]
            for replay, catalog in cases:
                with self.subTest(replay=replay.__name__):
                    with self.assertRaises(FileNotFoundError) as failure:
                        replay(catalog, None, None)
                    self.assertEqual(failure.exception.filename, str(missing))
                    rgb.write_bytes(b'changed source data')
                    with self.assertRaises(ValueError):
                        replay(catalog, None, None)
                    rgb.write_bytes(b'bound source pixels')
                    self.assertEqual(json.loads(measurement.read_text()), original)
                    self.assertEqual(scene.record(measurement), measured)

    def test_catalog_cannot_relabel_a_full_source_as_a_half_target(self):
        entry = dict(opening=1, articulator=False)
        row = dict(opening=1)
        scene.validate_catalog_acquisition_state(entry, row)
        for opening in [.5, True, float('nan'), float('inf'), -1, 1.1]:
            with self.assertRaises(ValueError):
                scene.validate_catalog_acquisition_state(dict(entry, opening=opening), row)
        with self.assertRaises(ValueError):
            scene.validate_catalog_acquisition_state(dict(entry, articulator=0), row)

    def test_catalog_articulator_is_bound_to_the_hashed_request(self):
        request_record = dict(path='/request.json', sha256='a'*64, bytes=100)
        row = dict(opening=1, assistedEvidence=dict(request=request_record))
        def validate(request, articulator=True, opening=1):
            with patch.object(scene, 'checked', return_value='/request.json') as checked, \
                    patch.object(scene, 'read', return_value=request):
                result = scene.validate_catalog_acquisition_state(
                    dict(opening=opening, articulator=articulator), row)
                checked.assert_called_once_with(request_record)
                return result
        for request in [dict(expression=dict(jawOpen=1, tongueTip=.65)),
                        dict(expression=dict(jawOpen=1), oralArticulation=dict(tongueTip=.65))]:
            self.assertTrue(validate(request)['requestArticulationVerified'])
            with self.assertRaises(ValueError): validate(request, articulator=False)
        self.assertEqual(validate(dict(expression=dict(jawOpen=1)), articulator=False)['tongueTip'], 0)
        for request in [dict(expression=dict(jawOpen=.5)),
                        dict(expression=dict(jawOpen=True)),
                        dict(expression=dict(jawOpen=1)),
                        dict(expression=dict(jawOpen=1, tongueTip=float('nan'))),
                        dict(expression=dict(jawOpen=1, tongueTip=.5), oralArticulation=dict(tongueTip=.65))]:
            with self.assertRaises(ValueError): validate(request)

    def test_native_catalog_checks_its_original_request_without_relabeling_evidence(self):
        request_record = dict(path='/native-request.json', sha256='b'*64, bytes=100)
        row = dict(opening=1, nativeAcquisitionEvidence=dict(request=request_record))
        entry = dict(opening=1, articulator=False)
        with patch.object(scene, 'checked', return_value='/native-request.json') as checked, \
                patch.object(scene, 'read', return_value=dict(expression=dict(jawOpen=1, tongueTip=0))):
            self.assertTrue(scene.validate_catalog_acquisition_state(entry, row)['requestArticulationVerified'])
            checked.assert_called_once_with(request_record)
            with self.assertRaises(ValueError):
                scene.validate_catalog_acquisition_state(dict(entry, articulator=True), row)
        conflicting = dict(row, assistedEvidence=dict(request=dict(request_record, sha256='c'*64)))
        with self.assertRaisesRegex(ValueError, 'Conflicting acquisition requests'):
            scene.validate_catalog_acquisition_state(entry, conflicting)

    def test_native_articulation_command_is_typed_and_consistent(self):
        row = dict(opening=1, nativeAcquisitionEvidence=dict(request={'path': '/native.json'}))
        request = dict(schema='queen.imagegen-native-acquisition-request.v1',
            expression=dict(jawOpen=1), articulation=dict(control='tongueTip', target=1, gesture='apical-contact'))
        def check(value):
            with patch.object(scene, 'checked', return_value='/native.json'), patch.object(scene, 'read', return_value=value):
                return scene.validate_catalog_acquisition_state(dict(opening=1, articulator=True), row)
        self.assertEqual(check(request)['tongueTip'], 1)
        for command in [dict(control='jawOpen',target=1,gesture='apical-contact'),
                        dict(control='tongueTip',target=True,gesture='apical-contact'),
                        dict(control='tongueTip',target=1,gesture='other'),
                        dict(control='tongueTip',target=float('nan'),gesture='apical-contact')]:
            with self.assertRaises(ValueError): check(dict(request, articulation=command))
        with self.assertRaises(ValueError): check(dict(request, schema='legacy'))
        with self.assertRaises(ValueError): check(dict(request, oralArticulation=dict(tongueTip=.5)))

    def test_upper_evidence_replays_native_pixels_and_contrast_direction(self):
        rgb = np.empty((1254, 1254, 3), dtype=np.uint8)
        rgb[:] = [180, 150, 130]
        rgb[850:] = [40, 22, 19]
        annotation = dict(xRange=[599,625], yRange=[845,855], probeX=[608,616], interincisalGapX=[611,613])
        proof = scene.upper_incisal_2d.measure(rgb, annotation)
        self.assertTrue(scene.replay_upper_incisal(rgb, proof)['qualifiedNumerically'])
        for mutation in [lambda p: p.update(contrastDirection='positive'),
                         lambda p: p['curve'][2].update(aboveRGB=[0,0,0]),
                         lambda p: p['probes'][0].update(point=[608,850]),
                         lambda p: p.update(qualifiedNumerically=False)]:
            bad = copy.deepcopy(proof)
            mutation(bad)
            with self.assertRaises(ValueError):
                scene.replay_upper_incisal(rgb, bad)
        changed = rgb.copy()
        changed[850:] = [180,150,130]
        with self.assertRaises(ValueError):
            scene.replay_upper_incisal(changed, proof)

    def test_upper_datum_is_native_probe_midpoint_in_the_bound_head_frame(self):
        frame = np.array([384.,384.,100.,0.])
        native = dict(path='/native.png', sha256='a'*64, bytes=10)
        entry = dict(sourceRgbSha256='b'*64, generationSha256='c'*64,
                     localizationReviewed=True, nativePoint=[766.,802.], point=[-.0125,.1675])
        proof = dict(kind='native-upper-central-incisal-edge-candidate-v1', native=native,
                     contrastDirection='negative', qualifiedNumerically=True, oldCrownGateRequalified=False,
                     failures=[], point=[766.,802.], probes=[dict(point=p, admitted=True,
                     neighbours=[dict(admitted=True)]) for p in [[758.,800.],[774.,804.]]])
        def validate(e=entry, p=proof):
            return scene.validate_upper_incisal_datum(e,p,native,'b'*64,'c'*64,frame,frame,frame,1536)
        np.testing.assert_allclose(validate(), entry['point'], atol=1e-14)
        for mutation in [lambda e:e.update(sourceRgbSha256='d'*64),
                         lambda e:e.update(generationSha256='d'*64),
                         lambda e:e.update(localizationReviewed=False),
                         lambda e:e.update(point=[0,.2]),
                         lambda e:e.update(point=[float('nan'),.2]),
                         lambda e:e.update(nativePoint=[767,802])]:
            bad=copy.deepcopy(entry);mutation(bad)
            with self.assertRaises(ValueError):validate(e=bad)
        for mutation in [lambda p:p.update(oldCrownGateRequalified=True),
                         lambda p:p.update(contrastDirection='positive'),
                         lambda p:p['probes'][0]['neighbours'][0].update(admitted=False)]:
            bad=copy.deepcopy(proof);mutation(bad)
            with self.assertRaises(ValueError):validate(p=bad)

    def test_upper_target_and_both_tissue_sources_use_the_same_acquired_view(self):
        catalog_hash='e'*64
        binding=lambda ident:dict(catalog=dict(sha256=catalog_hash),rowId=ident)
        observations=[dict(id='normal',upperIncisal2D=binding('normal')),
                      dict(id='tip',upperIncisal2D=binding('tip'))]
        rows=[dict(id='normal',pose=[0,0],opening=1,point=[0,.1],articulator=False),
              dict(id='tip',pose=[0,0],opening=1,point=[0,.12],articulator=True),
              dict(id='half',pose=[0,0],opening=.5,point=[0,.11],articulator=False),
              dict(id='foreign',pose=[-1,0],opening=.5,point=[.1,.2],articulator=False)]
        view=dict(pose=[0,0],canonicalObservation='normal',upperAttachment=[0,.11],
                  upperAttachmentEvidenceSha256=catalog_hash,
                  tissueTrack=dict(samples=[dict(observation='normal'),dict(observation='tip')]))
        def validate(v=view,r=rows):
            scene.validate_upper_view_samples(observations,[v],catalog_hash,dict(rows=r))
        validate()
        for mutation in [lambda v:v.update(upperAttachment=[.1,.2]),
                         lambda v:v.update(upperAttachment=[0,.12]),
                         lambda v:v.update(upperAttachmentEvidenceSha256='f'*64)]:
            bad=copy.deepcopy(view);mutation(bad)
            with self.assertRaises(ValueError):validate(v=bad)
        bad=copy.deepcopy(rows);bad[1]['pose']=[-1,0]
        with self.assertRaises(ValueError):validate(r=bad)


if __name__ == '__main__':
    unittest.main()
