"""Deterministic contract tests; neural detection is measured in revision172.

Run with Python providing NumPy/Pillow. These tests never download models.
"""
import io
import json
from pathlib import Path
import sys
import tempfile
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'lib/portrait-build/python'))
from runtime_watermark import RuntimeWatermarker, carrier_region, OWNER, PAYLOAD
import runtime_watermark
import encode_runtime_images

CONFIG = {'enabled': True, 'owner': OWNER, 'scheme': 'trustmark-q'}


def webp(array):
    b = io.BytesIO()
    Image.fromarray(array).save(b, format='WEBP', quality=90, method=6, alpha_quality=100)
    return b.getvalue()


class Backend:
    def encode(self, image, message, **kwargs):
        a = np.array(image)
        a[0, 0, 0] += 1
        return Image.fromarray(a)

    def decode(self, image, **kwargs):
        found = np.array(image)[0, 0, 0] == 81
        return (PAYLOAD if found else '', bool(found), 1 if found else -1)


class WatermarkContract(unittest.TestCase):
    def test_exact_site_payload_and_decoder_schema(self):
        self.assertEqual(PAYLOAD, '1000100010010001000100101100100100010010001000011010010010010')
        self.assertEqual(len(PAYLOAD), 61)
        self.assertEqual(''.join(chr(97+int(PAYLOAD[i:i+5],2)) for i in range(1,61,5)), 'cerclereines')
        image = self.fixture()
        for message, schema, expected in [(PAYLOAD,1,True),(PAYLOAD,'1',True),
                                          (PAYLOAD,0,False),('0'*40,1,False),
                                          ('0'+PAYLOAD[1:],1,False)]:
            with self.subTest(message=message,schema=schema):
                backend=Backend()
                backend.decode=lambda *a,**k:(message,True,schema)
                self.assertEqual(RuntimeWatermarker(CONFIG,backend).detect(image),expected)

    def fixture(self):
        a = np.zeros((512, 640, 4), dtype=np.uint8)
        a[:, :, :3] = 80
        a[10:500, 15:630, 3] = 255
        a[9, 15:630, 3] = 100
        a[a[:, :, 3] == 0, :3] = 0
        return a

    def test_carrier_uses_only_fully_opaque_pixels(self):
        a = self.fixture()
        x, y, w, h = carrier_region(a[:, :, 3])
        self.assertTrue(np.all(a[y:y+h, x:x+w, 3] == 255))
        self.assertEqual(carrier_region(a[:, :, 3]), (x, y, w, h))
        with self.assertRaises(ValueError):
            carrier_region(np.full((512, 512), 254, dtype=np.uint8))

    def test_native_alpha_carrier_preserves_alpha_and_excludes_translucent_edges(self):
        alpha = np.zeros((512, 640), dtype=np.uint8)
        alpha[10:500, 15:630] = 253
        alpha[9, 15:630] = 100
        before = alpha.copy()
        regions = runtime_watermark.carrier_regions(alpha)
        self.assertEqual(len(regions), 1)
        x, y, w, h = regions[0]
        self.assertTrue(np.all(alpha[y:y+h, x:x+w] == 253))
        self.assertTrue(np.array_equal(alpha, before))
        self.assertEqual(list(runtime_watermark.detection_regions(alpha)), regions)
        with self.assertRaises(ValueError):
            runtime_watermark.carrier_regions(np.full((512,512),249,dtype=np.uint8))

    def test_native_alpha_detection_requires_raw_black_and_white_composites(self):
        source = np.full((512, 512, 4), 80, dtype=np.uint8)
        source[:, :, 3] = 253
        calls = []
        class CompositeBackend:
            def decode(self, image, **kwargs):
                value = int(np.array(image)[0,0,0])
                calls.append(value)
                valid = value != 81
                return PAYLOAD, valid, 1
        marker = RuntimeWatermarker(CONFIG, CompositeBackend())
        self.assertFalse(marker.detect(source))
        self.assertEqual(calls, [80,79,81])
        calls.clear()
        marker.backend.decode = lambda image, **kw: (PAYLOAD,True,1)
        baseline = webp(source)
        encoded, report = marker.mark(baseline, source)
        self.assertEqual(encoded, baseline)
        self.assertTrue(report['decoded'])
        self.assertFalse(report['regionOpaque'])
        self.assertEqual(report['verificationBackgrounds'], [0,255])
        self.assertTrue(np.array_equal(np.array(Image.open(io.BytesIO(encoded)))[:,:,3], source[:,:,3]))

    def test_alpha_edges_final_pixels_and_metadata_contract(self):
        a = self.fixture()
        mark = RuntimeWatermarker(CONFIG, Backend())
        final, report = mark.mark(webp(a))
        b = np.array(Image.open(io.BytesIO(final)))
        self.assertTrue(np.array_equal(a[:, :, 3], b[:, :, 3]))
        edge = (a[:, :, 3] > 0) & (a[:, :, 3] < 255)
        self.assertTrue(np.array_equal(a[edge], b[edge]))
        if report['status'] == 'applied':
            self.assertTrue(mark.detect(b))
            self.assertTrue(report['decoded'])
        else:
            self.assertEqual(final, webp(a))
            self.assertEqual(report['status'], 'skipped')
            self.assertFalse(report['decoded'])
        self.assertTrue(encode_runtime_images.reusable_webp(final))
        self.assertFalse(Image.open(io.BytesIO(final)).info.get('exif'))
        self.assertFalse(Image.open(io.BytesIO(final)).info.get('xmp'))

    def test_bounded_quality_and_failed_detection_keep_exact_baseline(self):
        class TooStrong(Backend):
            def encode(self, image, message, **kwargs):
                return Image.fromarray(np.array(image) + 20)
        source = self.fixture()
        baseline = webp(source)
        final, report = RuntimeWatermarker(CONFIG, TooStrong()).mark(baseline, source)
        self.assertEqual(final, baseline)
        self.assertTrue(all(a['rejected']=='mark-pixel-quality-limit' for a in report['attempts']))

        class CannotDecode(Backend):
            def encode(self, image, message, **kwargs):
                return image.copy()
            def decode(self, image, **kwargs):
                return '', False, -1
        final, report = RuntimeWatermarker(CONFIG, CannotDecode()).mark(baseline, source)
        self.assertEqual(final, baseline)
        self.assertTrue(all(a['rejected']=='message-not-recovered' for a in report['attempts']))

    def test_duplicate_not_marked_twice_and_existing_mark_preserved(self):
        a = webp(self.fixture())
        mark = RuntimeWatermarker(CONFIG, Backend())
        first, _ = mark.mark(a)
        second, report = mark.mark(a)
        self.assertEqual(first, second)
        self.assertTrue(report['cached'])
        class Existing(Backend):
            def decode(self, image, **kwargs):
                return PAYLOAD, True, 1
            def encode(self, *args, **kwargs):
                raise AssertionError('An existing mark must not be marked twice')
        result, report = RuntimeWatermarker(CONFIG, Existing()).mark(first)
        self.assertEqual(result, first)
        self.assertEqual(report['status'], 'already-present')
        self.assertTrue(report['decoded'])

    def test_small_or_insufficient_carriers_never_load_the_model(self):
        for alpha in (np.full((256,256),255,dtype=np.uint8),
                      np.pad(np.full((128,128),255,dtype=np.uint8),192)):
            with self.subTest(shape=alpha.shape):
                source=np.full((*alpha.shape,4),80,dtype=np.uint8)
                source[:,:,3]=alpha
                baseline=webp(source)
                with patch.object(runtime_watermark,'load_backend',side_effect=AssertionError('Model used for excluded texture')):
                    result,report=RuntimeWatermarker(CONFIG).mark(baseline,source=source)
                self.assertEqual(result,baseline)
                self.assertEqual(report['attempts'],[])
                self.assertFalse(report['decoded'])
                self.assertIn(report['reason'],('image-too-small','no-large-opaque-carrier'))

    def test_pipeline_attempts_all_large_textures_and_sorts_by_carrier_then_dimensions(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder)
            images=[]
            definitions=[('portrait',100,768),('mouth-0',110,256),('volume-1',90,512),('volume-0',80,512)]
            for key,value,size in definitions:
                rgba=np.full((size,size,4),value,dtype=np.uint8);rgba[:,:,3]=255
                source=root/(key+'.webp')
                Image.fromarray(rgba).save(source,format='WEBP',lossless=True,exact=True)
                images.append({'key':key,'role':'photo','source':str(source),'output':str(root/(key+'.encoded'))})
            calls=[]
            instances=[]
            caller_thread=threading.get_ident()
            class PipelineMarker:
                def __init__(self,config):
                    instances.append(self)
                def mark(self,payload,*,source,quality,repair=None):
                    if threading.get_ident()!=caller_thread:
                        raise AssertionError('Neural watermark must remain on the caller thread')
                    try:
                        carrier_region(source[:,:,3])
                    except ValueError:
                        return payload,{'status':'skipped','decoded':False}
                    calls.append(int(source[0,0,0]))
                    return payload,{'status':'applied','decoded':True}
            request=root/'request.json'
            request.write_text(json.dumps({'mode':'webp90','watermark':CONFIG,
                'images':images,'report':str(root/'report.json')}))
            with patch.object(encode_runtime_images,'RuntimeWatermarker',PipelineMarker):
                encode_runtime_images.encode(request)
            # A first successful mark must not prevent any later large candidate.
            # Dimensions outrank the volume preference, which only breaks ties.
            self.assertEqual(calls,[100,80,90])
            self.assertEqual(len(instances),1)
            report=json.loads((root/'report.json').read_text())
            self.assertEqual([row['key'] for row in report],[row['key'] for row in images])

    def test_two_carriers_are_bounded_opaque_alpha_only_and_deduplicated(self):
        alpha = self.fixture()[:, :, 3]
        regions = runtime_watermark.carrier_regions(alpha)
        self.assertEqual(regions, [(15,10,256,256),(16,16,256,256)])
        for x,y,w,h in regions:
            self.assertTrue(np.all(alpha[y:y+h,x:x+w]==255))
        self.assertEqual(runtime_watermark.carrier_regions(np.full((512,512),255,dtype=np.uint8)),[(0,0,256,256)])
        narrow = np.zeros((512,512),dtype=np.uint8)
        narrow[1:257,1:257]=255
        self.assertEqual(runtime_watermark.carrier_regions(narrow),[(1,1,256,256)])

    def test_historical_success_precedes_aligned_fallback_with_the_same_gates(self):
        class OrderedBackend:
            def __init__(self, reject_count): self.strengths=[];self.reject_count=reject_count
            def encode(self,image,message,**kw):
                self.strengths.append(kw['WM_STRENGTH'])
                return Image.fromarray(np.array(image)+20) if len(self.strengths)<=self.reject_count else image.copy()
            def decode(self,image,**kw):
                found=len(self.strengths)>self.reject_count
                return PAYLOAD if found else '',found,1
        source=self.fixture();baseline=webp(source)
        for failures,expected,region in [(0,[.8],(15,10,256,256)),(3,[.8,1.,1.2,.8],(16,16,256,256)),(6,[.8,1.,1.2,.8,1.,1.2],None)]:
            with self.subTest(failures=failures):
                backend=OrderedBackend(failures)
                final,report=RuntimeWatermarker(CONFIG,backend).mark(baseline,source)
                self.assertEqual(backend.strengths,expected)
                if region is None:
                    self.assertEqual(report['status'],'skipped');self.assertEqual(final,baseline)
                else:
                    self.assertEqual(report['status'],'applied');self.assertEqual(tuple(report['region']),region)
                    self.assertEqual(report['attempts'][-1]['region'],list(region))
                self.assertEqual(report['attempts'][0]['region'],[15,10,256,256])

    def test_already_marked_aligned_carrier_reports_its_actual_region(self):
        class AlignedExisting:
            def __init__(self): self.crops=[]
            def decode(self,image,**kw):
                self.crops.append(np.array(image));found=len(self.crops)==2
                return PAYLOAD if found else '',found,1
            def encode(self,*a,**kw): raise AssertionError('Existing aligned mark must remain exact')
        source=self.fixture();baseline=webp(source);backend=AlignedExisting()
        result,report=RuntimeWatermarker(CONFIG,backend).mark(baseline,source)
        self.assertEqual(result,baseline);self.assertEqual(report['status'],'already-present')
        self.assertEqual(report['region'],[16,16,256,256]);self.assertEqual(report['attempts'],[])
        decoded=np.array(Image.open(io.BytesIO(baseline)).convert('RGBA'))
        self.assertTrue(np.array_equal(backend.crops[0],decoded[10:266,15:271,:3]))
        self.assertTrue(np.array_equal(backend.crops[1],decoded[16:272,16:272,:3]))

    def test_owner_and_scheme_cannot_silently_change(self):
        with self.assertRaises(ValueError):
            RuntimeWatermarker(dict(CONFIG, scheme='trustmark-p'), Backend())
        with self.assertRaises(ValueError):
            RuntimeWatermarker(dict(CONFIG, owner='example.com'), Backend())
        with self.assertRaises(ValueError):
            RuntimeWatermarker(dict(CONFIG, maxStrength=999), Backend())

    def test_preflight_rejects_missing_and_corrupt_models_offline(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root/'models').mkdir()
            with patch('importlib.metadata.version', side_effect=runtime_watermark.PACKAGE_VERSIONS.__getitem__), \
                 patch('importlib.util.find_spec', return_value=SimpleNamespace(origin=str(root/'__init__.py'))):
                with self.assertRaisesRegex(RuntimeError, 'Missing or invalid'):
                    runtime_watermark.preflight()
                for name in runtime_watermark.MODEL_SHA256:
                    (root/'models'/name).write_bytes(b'corrupted')
                with self.assertRaisesRegex(RuntimeError, 'Missing or invalid'):
                    runtime_watermark.preflight()

    def test_pipeline_does_not_touch_numeric_masks(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            a = np.zeros((8, 8, 4), dtype=np.uint8)
            a[:, :, 3] = 255
            a[:, :, :3] = np.arange(64, dtype=np.uint8).reshape(8, 8, 1)
            source, output = root/'mask.webp', root/'mask.raw'
            source.write_bytes(webp(a))
            request = root/'request.json'
            # Numerical channels must enter through an exact texture.
            b=io.BytesIO();Image.fromarray(a).save(b,format='WEBP',lossless=True,exact=True)
            source.write_bytes(b.getvalue())
            request.write_text(json.dumps({'mode':'webp90', 'watermark':CONFIG,
                'images':[{'key':'rim','role':'rim','source':str(source),'output':str(output)}],
                'report':str(root/'report.json')}))
            with patch.object(encode_runtime_images, 'RuntimeWatermarker') as watermark:
                encode_runtime_images.encode(request)
                watermark.return_value.mark.assert_not_called()
            self.assertEqual(output.read_bytes(), a[:, :, 0].tobytes())


if __name__ == '__main__':
    unittest.main()
