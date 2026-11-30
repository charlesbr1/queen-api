"""Automatic fallback invariants; actual decoder evidence is a separate component."""
import hashlib,json,sys,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
import numpy as np
from PIL import Image
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'lib/portrait-build/python'))
import encode_runtime_images as encoder

CONFIG={'enabled':True,'owner':'cercledesreines.com','scheme':'trustmark-q'}

class Recovery(unittest.TestCase):
    def fixture(self,root,n=5):
        images=[];reports=[]
        for i in range(n):
            rgba=np.full((512,512,4),80+i,dtype=np.uint8);rgba[:,:,3]=255
            source=root/f'{i}.webp';Image.fromarray(rgba).save(source,format='WEBP',lossless=True,exact=True)
            payload=source.read_bytes();output=root/f'{i}.encoded';output.write_bytes(payload);sha=hashlib.sha256(payload).hexdigest()
            images.append(dict(key=f'image-{i}',role='photo',source=str(source),output=str(output)))
            reports.append(dict(key=f'image-{i}',role='photo',selected='lossless',bytes=len(payload),visibleRgbRMSE=0.,alphaExact=True,
                watermark=dict(status='skipped',decoded=False,reason='bounded-attempts-rejected',baselineSha256=sha,encodedSha256=sha,baselineVisibleRgbRMSE=0.,attempts=[dict(rejected='final-pixel-quality-limit')])))
        return images,reports

    def marker(self,calls,success_at=None):
        class Fake:
            def __init__(self,config):
                self.assert_config=config
            def mark(self,payload,*,source,quality,repair):
                calls.append(dict(payload=payload,source=source.copy(),quality=quality,repair=repair))
                passed=len(calls)==success_at
                digest=hashlib.sha256(payload).hexdigest()
                return payload,dict(status='applied' if passed else 'skipped',decoded=passed,baselineSha256=digest,encodedSha256=digest,attempts=[])
        return Fake

    def test_existing_verified_batch_never_enters_fallback(self):
        with tempfile.TemporaryDirectory() as d:
            images,reports=self.fixture(Path(d));reports[-1]['watermark'].update(status='already-present',decoded=True)
            with patch.object(encoder,'RuntimeWatermarker',side_effect=AssertionError('New marking after existing success')):
                encoder.recover_unmarked_batch(images,reports,CONFIG)
            self.assertTrue(all('automaticRecovery' not in r['watermark'] for r in reports))

    def test_repair_hashes_are_derived_and_success_stops_later_attempts(self):
        with tempfile.TemporaryDirectory() as d:
            images,reports=self.fixture(Path(d));before=json.loads(json.dumps(reports));calls=[]
            with patch.object(encoder,'RuntimeWatermarker',self.marker(calls,2)):
                encoder.recover_unmarked_batch(images,reports,CONFIG)
            self.assertEqual(len(calls),2)
            for i,c in enumerate(calls):
                self.assertEqual(c['quality'],90)
                self.assertEqual(c['repair'],dict(kind='decoded-baseline-interior-cpu-projection-v1',baselineSha256=hashlib.sha256(c['payload']).hexdigest(),sourceRgbaSha256=hashlib.sha256(c['source'].tobytes()).hexdigest()))
                proof=reports[i]['watermark']['automaticRecovery'];self.assertEqual(proof['primary'],before[i]['watermark']);self.assertEqual(proof['textureAttempt'],i+1);self.assertEqual(proof['maximumTextureAttempts'],3)
            self.assertEqual(reports[1]['selected'],'webp90-watermarked');self.assertEqual(reports[2:],before[2:])

    def test_three_failures_preserve_every_baseline_and_do_not_try_a_fourth(self):
        with tempfile.TemporaryDirectory() as d:
            images,reports=self.fixture(Path(d));originals=[Path(r['output']).read_bytes() for r in images];calls=[]
            with patch.object(encoder,'RuntimeWatermarker',self.marker(calls)):
                encoder.recover_unmarked_batch(images,reports,CONFIG)
            self.assertEqual(len(calls),3);self.assertTrue(all(not r['watermark']['decoded'] for r in reports))
            self.assertEqual([Path(r['output']).read_bytes() for r in images],originals)
            self.assertNotIn('automaticRecovery',reports[3]['watermark'])

    def test_unsupported_refusals_numeric_masks_and_explicit_repairs_are_not_retried(self):
        with tempfile.TemporaryDirectory() as d:
            images,reports=self.fixture(Path(d),4)
            images[0]['role']='rim';images[1]['watermarkRepair']={'existing':True}
            reports[2]['watermark']['reason']='image-too-small'
            reports[3]['watermark']['attempts']=[dict(rejected='message-not-recovered')]
            with patch.object(encoder,'RuntimeWatermarker',side_effect=AssertionError('Unsupported repair')):
                encoder.recover_unmarked_batch(images,reports,CONFIG)

    def test_changed_skipped_bytes_are_refused_before_loading_a_model(self):
        with tempfile.TemporaryDirectory() as d:
            images,reports=self.fixture(Path(d),1);Path(images[0]['output']).write_bytes(b'changed')
            with patch.object(encoder,'RuntimeWatermarker',side_effect=AssertionError('Unbound source')):
                with self.assertRaisesRegex(ValueError,'exact skipped baseline'):
                    encoder.recover_unmarked_batch(images,reports,CONFIG)

    def test_encoder_runs_recovery_after_all_primary_attempts_without_manual_inputs(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);images,_=self.fixture(root,2);calls=[]
            class BatchMarker:
                def __init__(self,config):pass
                def mark(self,payload,*,source,quality,repair=None):
                    calls.append(repair is not None)
                    digest=hashlib.sha256(payload).hexdigest();passed=repair is not None
                    return payload,dict(status='applied' if passed else 'skipped',decoded=passed,
                        reason='bounded-attempts-rejected',baselineSha256=digest,encodedSha256=digest,
                        attempts=[dict(rejected='final-pixel-quality-limit')] if not passed else [])
            request=root/'request.json';report=root/'report.json'
            request.write_text(json.dumps(dict(mode='webp90',images=images,watermark=CONFIG,report=str(report))))
            with patch.object(encoder,'RuntimeWatermarker',BatchMarker):encoder.encode(request)
            self.assertEqual(calls,[False,False,True])
            reports=json.loads(report.read_text())
            self.assertEqual(reports[0]['watermark']['automaticRecovery']['primary']['status'],'skipped')
            self.assertTrue(reports[0]['watermark']['decoded'])
            self.assertFalse(reports[1]['watermark']['decoded'])

    def test_no_verified_success_is_not_silently_counted_as_marked(self):
        with tempfile.TemporaryDirectory() as d:
            images,reports=self.fixture(Path(d),1);calls=[]
            reports[0]['watermark']['decoded']=True  # Inconsistent status is not a repair candidate.
            with patch.object(encoder,'RuntimeWatermarker',self.marker(calls,1)):
                encoder.recover_unmarked_batch(images,reports,CONFIG)
            self.assertEqual(calls,[]);self.assertNotIn('automaticRecovery',reports[0]['watermark'])

if __name__=='__main__':unittest.main()
