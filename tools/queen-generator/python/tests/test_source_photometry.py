import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import numpy as np
from PIL import Image
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from fit_observed_hair_outline import record
from source_photometry import prepare, verify, transform, TRANSFORM
from verify_source_photometry import replay
from prepare_observed_contact_photo import prepare as material_prepare
from prepare_observed_hair_coverage import prepare as coverage_prepare
from prepare_observed_inner_hairline import prepare as inner_prepare
from test_observed_hair_coverage import NativeHairCoverageTests


def put(root,name,value):
    file=root/name;file.write_text(json.dumps(value));return record(file)


class SourcePhotometryTests(unittest.TestCase):
    def fixture(self,root):
        spec=NativeHairCoverageTests().fixture(root)
        transform_policy=dict(kind=TRANSFORM,gains=[.8,1,1.1])
        shared=dict(sourceNormalized=spec['sourceNormalized'],reference=spec['sourceNormalized'],transform=transform_policy)
        review=put(root,'review.json',dict(kind='queen.source-photometry-parameter-review.v1',**shared,scope='experimental-only',productionAccepted=False))
        measurements=put(root,'measurements.json',{'fixture':True})
        evidence=put(root,'calibration.json',dict(kind='queen.source-photometry-calibration.v1',**shared,method='fixture-only',measurements=[measurements],parameterReview=review))
        base=np.full((768,768,4),255,np.uint8);Image.fromarray(base).save(root/'base.png')
        material=dict(kind='queen.observed-contact-photo-input.v1',projection=spec['projection'],
            canthalComparison=spec['canthalComparison'],sourceNormalized=spec['sourceNormalized'],actualLabels=spec['actualLabels'],baseRgba=record(root/'base.png'),
            protectedSemanticClasses=[2,3,4,5,6,10,11,12,13],protectedFeatherPixels=16,regions=[dict(box=[0,0,768,768],feather=[16,16])],emitNativeSamplingDomain=True)
        material_prepare(put(root,'original-material-input.json',material)['path'],root/'original-material')
        coverage_prepare(root/'input.json',root/'original-coverage')
        antecedents={}
        for name in ['material','coverage']:
            prior=record(root/('original-'+name)/'report.json');report=json.loads(Path(prior['path']).read_text())
            snapshot=root/(name+'-snapshot.py');snapshot.write_bytes(Path(report['tool']['path']).read_bytes())
            antecedents[name]=dict(preparation=prior,toolSnapshot=record(snapshot))
        request=dict(kind='queen.source-photometry-input.v1',sourceNormalized=spec['sourceNormalized'],
                     foreground=spec['sourceNormalized'],reference=spec['sourceNormalized'],evidence=evidence,
                     transform=dict(kind=TRANSFORM,gains=[.8,1,1.1]),antecedents=antecedents,antecedentAuthoring=put(root,'prior-authoring.json',{'fixture':True}))
        prepare(put(root,'photometry-input.json',request)['path'],root/'photometry')
        receipt=record(root/'photometry/report.json')
        return spec,receipt

    def test_identity_and_black_white(self):
        rng=np.random.default_rng(123);rgb=rng.integers(0,256,(64,64,3),dtype=np.uint8)
        np.testing.assert_array_equal(transform(rgb,dict(kind=TRANSFORM,gains=[1,1,1])),rgb)
        rgb[:]=0;self.assertFalse(transform(rgb,dict(kind=TRANSFORM,gains=[.5,1,2])).any())
        rgb[:]=255;np.testing.assert_array_equal(transform(rgb,dict(kind=TRANSFORM,gains=[.5,1,2])),rgb)

    def test_invalid_parameters(self):
        rgb=np.zeros((64,64,3),np.uint8)
        for gains in [[0,1,1],[1,float('nan'),1],[1,float('inf'),1],[1,17,1],[1,1]]:
            with self.assertRaises(ValueError):transform(rgb,dict(kind=TRANSFORM,gains=gains))
        with self.assertRaises(ValueError):transform(rgb,dict(kind='unknown',gains=[1,1,1]))

    def test_rehashed_derived_pixels_and_changed_tool_are_refused(self):
        with tempfile.TemporaryDirectory() as d,patch.dict(os.environ,{'QUEEN_OFFLINE_STAGE_ROOT':d}):
            root=Path(d).resolve();_,receipt=self.fixture(root);r=verify(receipt)
            image=Path(r['derivedNormalized']['path']);pixels=np.array(Image.open(image));pixels[10,10,0]^=1
            Image.fromarray(pixels).save(image);r['derivedNormalized']=record(image)
            tampered=put(root,'tampered.json',r)
            with self.assertRaisesRegex(ValueError,'exact replay'):verify(tampered)
            r['tool']=r['input']
            with self.assertRaisesRegex(ValueError,'implementation changed'):verify(put(root,'tool.json',r))

    def test_changed_original_is_refused(self):
        with tempfile.TemporaryDirectory() as d,patch.dict(os.environ,{'QUEEN_OFFLINE_STAGE_ROOT':d}):
            root=Path(d).resolve();spec,receipt=self.fixture(root)
            with open(spec['sourceNormalized']['path'],'ab') as f:f.write(b'changed')
            with self.assertRaises(ValueError):verify(receipt)

    def test_calibration_is_bound_to_parameters(self):
        with tempfile.TemporaryDirectory() as d,patch.dict(os.environ,{'QUEEN_OFFLINE_STAGE_ROOT':d}):
            root=Path(d).resolve();_,receipt=self.fixture(root);r=json.loads(Path(receipt['path']).read_text())
            evidence=json.loads(Path(r['evidence']['path']).read_text());evidence['transform']['gains'][0]=1.2
            r['evidence']=put(root,'foreign-calibration.json',evidence)
            spec=json.loads(Path(r['input']['path']).read_text());spec['evidence']=r['evidence'];r['input']=put(root,'foreign-input.json',spec)
            with self.assertRaisesRegex(ValueError,'calibration must bind'):verify(put(root,'foreign-receipt.json',r))

    def test_unflagged_native_material_replays_pixels(self):
        with tempfile.TemporaryDirectory() as d,patch.dict(os.environ,{'QUEEN_OFFLINE_STAGE_ROOT':d}):
            root=Path(d).resolve();self.fixture(root)
            request=dict(kind='queen.source-material-admission.v1',material=record(root/'original-material/report.json'))
            self.assertTrue(replay(put(root,'native-request.json',request)['path'],root/'native-verified')['exactReplay'])
            report=json.loads((root/'original-material/report.json').read_text());file=Path(report['rgba']['path'])
            raw=bytearray(file.read_bytes());raw[0]^=1;file.write_bytes(raw);report['rgba']=record(file)
            request['material']=put(root,'native-tampered-report.json',report)
            with self.assertRaisesRegex(ValueError,'fail exact replay'):
                replay(put(root,'native-tampered-request.json',request)['path'],root/'native-rejected')

    def test_pack_and_symlink_records_refused(self):
        from source_photometry import checked
        with tempfile.TemporaryDirectory() as d:
            root=Path(d).resolve();file=root/'payload.queen';file.write_bytes(b'fake')
            with self.assertRaisesRegex(ValueError,'type/size'):checked(record(file))
            folder=root/'nested.queen';folder.mkdir();inside=folder/'input.json';inside.write_bytes(b'{}')
            with self.assertRaisesRegex(ValueError,'type/size'):checked(record(inside))
            plain=root/'plain.json';plain.write_bytes(b'{}');link=root/'linked.json';link.symlink_to(plain)
            r=record(plain);r['path']=str(link)
            with self.assertRaisesRegex(ValueError,'symlink'):checked(r)

    def test_decoding_uses_hashed_buffer_even_if_path_changes(self):
        from source_photometry import checked
        with tempfile.TemporaryDirectory() as d:
            root=Path(d).resolve();file=root/'pixels.png';original=np.full((64,64,3),80,np.uint8)
            Image.fromarray(original).save(file);resource=checked(record(file))
            Image.fromarray(np.full_like(original,200)).save(file)
            np.testing.assert_array_equal(np.array(Image.open(resource)),original)

    def test_declared_small_file_is_rejected_before_read(self):
        from source_photometry import checked
        with tempfile.TemporaryDirectory() as d:
            file=Path(d).resolve()/'oversized.json';file.write_bytes(b'x'*8192)
            r=record(file);r['bytes']=1
            with patch('source_photometry.os.read',side_effect=AssertionError('must not read')):
                with self.assertRaisesRegex(ValueError,'type/size|size changed'):checked(r)

    def test_direct_input_and_ancestor_symlinks_are_refused(self):
        with tempfile.TemporaryDirectory() as d,patch.dict(os.environ,{'QUEEN_OFFLINE_STAGE_ROOT':d}):
            root=Path(d).resolve();self.fixture(root)
            request=put(root,'native-request.json',dict(kind='queen.source-material-admission.v1',material=record(root/'original-material/report.json')))
            parent=root/'linked-parent';parent.symlink_to(root,target_is_directory=True)
            for i,(fn,name) in enumerate([(prepare,'photometry-input.json'),(material_prepare,'original-material-input.json'),
                (inner_prepare,'original-material-input.json'),(coverage_prepare,'input.json'),(replay,'native-request.json')]):
                direct=root/f'input-link-{i}.json';direct.symlink_to(root/name)
                for j,file in enumerate([direct,parent/name]):
                    with self.assertRaisesRegex(ValueError,'symlink'):
                        fn(file,root/f'refused-{i}-{j}')

    def test_both_sampling_orders_replay_and_payload_tampering(self):
        with tempfile.TemporaryDirectory() as d,patch.dict(os.environ,{'QUEEN_OFFLINE_STAGE_ROOT':d}):
            root=Path(d).resolve();spec,receipt=self.fixture(root)
            spec['photometricPreparation']=receipt
            coverage_prepare(put(root,'coverage-input.json',spec)['path'],root/'coverage')
            base=np.full((768,768,4),255,np.uint8);Image.fromarray(base).save(root/'base.png')
            material=dict(kind='queen.observed-contact-photo-input.v1',projection=spec['projection'],
                canthalComparison=spec['canthalComparison'],sourceNormalized=spec['sourceNormalized'],
                actualLabels=spec['actualLabels'],baseRgba=record(root/'base.png'),
                protectedSemanticClasses=[2,3,4,5,6,10,11,12,13],protectedFeatherPixels=16,
                regions=[dict(box=[0,0,768,768],feather=[16,16])],emitNativeSamplingDomain=True,
                photometricPreparation=receipt)
            material_prepare(put(root,'material-input.json',material)['path'],root/'material')
            request=dict(kind='queen.source-photometry-admission.v1',receipt=receipt,
                material=record(root/'material/report.json'),coverage=record(root/'coverage/report.json'))
            r=replay(put(root,'admission.json',request)['path'],root/'replay')
            self.assertTrue(r['exactReplay']);self.assertTrue(r['alphaAndConfidenceExact'])
            material_report=json.loads((root/'material/report.json').read_text())
            for key in ['projection','canthalComparison']:
                changed=dict(material_report);changed[key]=spec['actualLabels']
                altered=dict(request,material=put(root,('wrong-'+key+'.json'),changed))
                with self.assertRaisesRegex(ValueError,'metadata/domain differs'):
                    replay(put(root,('wrong-'+key+'-request.json'),altered)['path'],root/('wrong-'+key))
            domain=dict(material_report);domain['nativeSamplingDomain']=dict(domain['nativeSamplingDomain'],crop=[0,0,1,1])
            with self.assertRaisesRegex(ValueError,'metadata/domain differs'):
                replay(put(root,'wrong-domain-request.json',dict(request,material=put(root,'wrong-domain-report.json',domain)))['path'],root/'wrong-domain')
            changed_input=dict(material);changed_input['regions']=[dict(box=[1,0,768,768],feather=[16,16])]
            material_prepare(put(root,'shifted-input.json',changed_input)['path'],root/'shifted')
            with self.assertRaisesRegex(ValueError,'historical antecedent'):
                replay(put(root,'shifted-request.json',dict(request,material=record(root/'shifted/report.json')))['path'],root/'shifted-replay')
            cover=json.loads((root/'coverage/report.json').read_text())
            for key in ['nativeMatte','foregroundRecovery','nativeSkinOwnership']:
                changed=dict(cover);changed[key]=spec['actualLabels']
                with self.assertRaisesRegex(ValueError,'metadata/domain differs'):
                    replay(put(root,'wrong-'+key+'-request.json',dict(request,coverage=put(root,'wrong-'+key+'-report.json',changed)))['path'],root/('wrong-'+key))
            payload=Path(cover['pixels']['path']);raw=bytearray(payload.read_bytes());raw[0]^=1;payload.write_bytes(raw)
            cover['pixels']=record(payload);request['coverage']=put(root,'changed-coverage.json',cover)
            with self.assertRaisesRegex(ValueError,'metadata/domain differs|payload fails exact replay'):
                replay(put(root,'changed-admission.json',request)['path'],root/'failed-replay')


if __name__=='__main__':unittest.main()
