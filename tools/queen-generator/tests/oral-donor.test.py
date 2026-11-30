import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
import numpy as np
import sys
import subprocess
sys.path.insert(0,str(Path(__file__).parents[1]/'lib/portrait-build/python'))
from oral_donor import validate_crop,crop_coordinates,sample_crop,verify,record,source_evidence,measured_gate,DonorQualityError

class DonorTests(unittest.TestCase):
    def test_pixel_centres_preserve_inverse_scale(self):
        box=[100,200,292,392]
        points=np.array([[[100,200],[291,391],[150.25,250.5]]])
        scaled=crop_coordinates(points,box)
        np.testing.assert_allclose((scaled+.5)/4-.5+box[:2],points)
        np.testing.assert_allclose(scaled[0,0],[1.5,1.5])

    def test_invalid_crop_cannot_change_qualification_scale(self):
        good=dict(cropBox=[100,200,292,392],sourceSize=[768,768],resizedSize=[768,768],scale=4)
        self.assertEqual(validate_crop(good),good['cropBox'])
        for change in [dict(scale=1),dict(cropBox=[100,200,291,392]),dict(cropBox=[-1,0,191,192]),dict(resizedSize=[1024,1024])]:
            with self.assertRaises(ValueError):validate_crop(dict(good,**change))

    def test_outside_crop_never_replicates_opaque_texture(self):
        crop=np.full((768,768,3),160,np.uint8);mask=np.ones((768,768),np.float32)
        coordinates=np.array([[[90,210],[110,210],[300,210]]],float)
        pixels=sample_crop(crop,mask,coordinates,[100,200,292,392])
        np.testing.assert_array_equal(pixels[0,:,3],[0,255,0])

    def test_bound_image_tampering_and_symlink_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            p=Path(directory)/'image';p.write_bytes(b'first');bound=record(p)
            self.assertEqual(verify(bound),p);p.write_bytes(b'other')
            with self.assertRaises(ValueError):verify(bound)
            link=Path(directory)/'link';link.symlink_to(p)
            with self.assertRaises(ValueError):verify(record(link))

class PhotographicTissueTests(unittest.TestCase):
    def test_photographic_tissue_retains_real_detail_without_enamel(self):
        from oral_materials import floor_material
        source=np.zeros((128,256,4),np.uint8)
        source[:]=[110,50,50,255]
        source[50:80,80:180:2,:3]=[140,60,60]
        source[60,130,:3]=[230,225,210]
        legacy=floor_material(source); detailed=floor_material(source,preserve_detail=True)
        np.testing.assert_array_equal(detailed[60,120,:3],source[60,120,:3])
        self.assertGreater(int(detailed[60,120,0])-int(legacy[60,120,0]),5)
        self.assertLess(int(detailed[60,130,0]),180)
        np.testing.assert_array_equal(detailed[:,:,3],legacy[:,:,3])


class ProvenanceTests(unittest.TestCase):
    def fixture(self,directory):
        root=Path(directory);native=root/'native';native.mkdir()
        def raw(name,data):
            p=root/name;p.parent.mkdir(exist_ok=True,parents=True);p.write_bytes(data);return record(p)
        def js(name,value,**options):return raw(name,json.dumps(value,**options).encode())
        source=raw('source.png',b'authenticated original pixels');frame=dict(id='front-neutral-open',input=source,expression=dict(jawOpen=1,mouthWidth=0),prompt='Exact caption.')
        manifest=dict(schema='queen.face.expression-input.v1',rootPhoto=source,frames=[frame]);origin=js('request.json',manifest)
        measured_manifest=js('remeasured.json',manifest,indent=4,sort_keys=True)
        receipt=js('native/receipt.json',dict(manifestSha256=origin['sha256'],rootPhoto=source,frames=[dict(frame,sha256=source['sha256'])]))
        measured=js('measurements.json',dict(rows=[dict(id=frame['id'],rgb=source)],generationReceipt=receipt,manifest=measured_manifest))
        prompt=raw('prompt.txt',b'Intact teeth.\n');crop=raw('crop.png',b'crop pixels')
        prep=js('preparation.json',dict(schema='queen.dental-crop-preparation.v1',source=source,measurement=measured,reference=crop,nativeCrop=crop,prompt=prompt,rowId=frame['id'],cropBox=[100,200,292,392],sourceSize=[768,768],resizedSize=[768,768],scale=4))
        generation=js('generation.json',dict(schema='queen.dental-crop-generation.v1',status='complete',acquisition='derived-mouth-crop-edit',preparation=prep,prompt='Intact teeth.',image=crop))
        photo=js('photo.json',dict(outputs=dict(prepared=source),inputs=dict(input=source)))
        return generation,photo,manifest,js

    def test_remeasured_json_order_preserves_exact_acquisition_provenance(self):
        with tempfile.TemporaryDirectory() as d:
            generation,photo,_,_=self.fixture(d)
            self.assertEqual(source_evidence(generation,photo)[2],json.loads(Path(photo['path']).read_text())['inputs']['input'])

    def test_hash_bound_original_cannot_be_replaced(self):
        with tempfile.TemporaryDirectory() as d:
            generation,photo,manifest,js=self.fixture(d)
            js('request.json',manifest,indent=2)
            with self.assertRaisesRegex(ValueError,'evidence changed'):source_evidence(generation,photo)

    def test_cli_preserves_provenance_failure_without_a_quality_retry(self):
        with tempfile.TemporaryDirectory() as d:
            generation,photo,manifest,js=self.fixture(d);js('request.json',manifest,indent=2)
            output=Path(d)/'extraction'
            result=subprocess.run([sys.executable,str(Path(__file__).parents[1]/'lib/portrait-build/python/oral_donor.py'),'--generation',generation['path'],'--photo-preparation',photo['path'],'--vision',str(Path(d)/'unused-vision'),'--model',str(Path(d)/'unused-model'),'--output',str(output)],capture_output=True)
            self.assertNotEqual(result.returncode,0)
            failure=json.loads((output/'failure.json').read_text())
            self.assertEqual(failure['stage'],'provenance');self.assertFalse(failure['retryable'])
            self.assertEqual(failure['generation'],generation)

    def test_quality_component_is_explicit(self):
        def insufficient():raise ValueError('Insufficient enamel')
        with self.assertRaises(DonorQualityError) as caught:measured_gate('lower-enamel',insufficient)
        self.assertEqual(caught.exception.component,'lower-enamel')

    def test_measurement_diagnosis_and_probes_are_not_relabelled_as_exposure(self):
        from oral_measurement_error import OralMeasurementFailure
        def censored():raise OralMeasurementFailure('Independent contour disagrees','donor-lower-boundary',probes=[1,2,3])
        with self.assertRaises(DonorQualityError) as caught:measured_gate('lower-crown',censored)
        self.assertEqual(caught.exception.component,'donor-lower-boundary')
        self.assertEqual(caught.exception.evidence['probes'],[1,2,3])

    def test_remeasurement_cannot_change_prompt_or_pose(self):
        for key,value in [('prompt','Different instruction'),('expression',dict(jawOpen=.5,mouthWidth=0))]:
            with self.subTest(key=key),tempfile.TemporaryDirectory() as d:
                generation,photo,manifest,js=self.fixture(d)
                manifest['frames'][0][key]=value;changed=js('remeasured.json',manifest)
                measured=json.loads((Path(d)/'measurements.json').read_text());measured['manifest']=changed
                measured=js('measurements.json',measured);prep=json.loads((Path(d)/'preparation.json').read_text());prep['measurement']=measured
                prep=js('preparation.json',prep);g=json.loads(Path(generation['path']).read_text());g['preparation']=prep
                generation=js('generation.json',g)
                with self.assertRaisesRegex(ValueError,'manifest differs'):source_evidence(generation,photo)

if __name__=='__main__':unittest.main()
