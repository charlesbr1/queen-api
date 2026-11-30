"""The preparation boundary retains the photographed RGBA before final export."""
import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT/'lib/portrait-build/python'), str(ROOT/'python')]
import prepare as preparation


class PortraitSourceTests(unittest.TestCase):
    def test_preparation_keeps_master_rgba_without_an_intermediate_lossy_codec(self):
        # The expensive geometry and matting computations have their own tests.
        # Run real preparation orchestration and file boundaries on distinct
        # source, frontal and rear masters with fractional and zero alpha.
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary); author = root/'author'; author.mkdir()
            yy, xx = np.mgrid[:64, :64]
            rgba = np.empty((64,64,4),np.uint8)
            rgba[:,:,0]=(xx*13+yy*17)%256
            rgba[:,:,1]=(xx*3+yy*7)%256
            rgba[:,:,2]=(xx*29+yy*11)%256
            rgba[:,:,3]=np.minimum(xx*8,255)
            frontal=rgba.copy(); frontal[8:16,8:16,3]//=2
            rear=rgba.copy(); rear[24:32,8:16,3]//=2
            photo=author/'photo.png'; Image.fromarray(rgba).save(photo)
            silhouette=author/'alpha.png'; Image.fromarray(rgba[:,:,3]).save(silhouette)
            record=lambda p:dict(path=str(p),sha256=hashlib.sha256(p.read_bytes()).hexdigest())
            rgb_hash=record(photo)['sha256']; observation=dict(reference=True,rgb=dict(path='photo.png',sha256=rgb_hash))
            measured=author/'measured.json'; measured.write_text(json.dumps(dict(rows=[observation])))
            calibration=author/'calibration.json'; calibration.write_text(json.dumps(dict(mandibleObservation=observation,lowerOralObservations=[])))
            inputs=author/'inputs.json'; inputs.write_text(json.dumps(dict(sourcePhotoSha256=rgb_hash,measurements=['measured.json']*5,calibration='calibration.json')))
            geometry=dict(reference=[0,0,1,0,0,1],source=[0,0,1,0,0,1]*5,target=[0,0,1,0,0,1]*5,indices=[0,1,2])
            manifest=dict(sources=[dict(rgbSha256=rgb_hash)]*5,motionRig={'landmarks':[[0,0,0]]*478},calibration=dict(nativeRelativeYawPitch=[[0,0],[-16,0],[0,-9],[16,0],[0,9]]))
            data=dict(authoring=str(inputs),sourcePhotoSha256=rgb_hash,manifest=manifest,geometry=geometry,photos=[str(photo)]*5,
                      observations=[dict(imageSha256=rgb_hash)]*5,evidenceSha256=rgb_hash,depthCalibration=dict(gain=1),
                      parserCode=str(root/'parser'),parserWeights=str(root/'weights'),frontalCrop=record(photo),silhouettes=[record(silhouette)]*5,
                      pythonMatting='matting-test-double',frames=[],measuredLipProfiles=True)
            source=root/'input.json'; source.write_text(json.dumps(data)); output=root/'prepared'
            profile=dict(entries=[],gain=1)
            calls=[]
            def matte_process(argv,**kwargs):
                calls.append(argv)
                self.assertEqual(argv[0],'matting-test-double')
                matte=Path(argv[argv.index('--output')+1]); reports=[]
                for i in range(5):
                    dest=matte/f'portrait-{i}.webp'
                    Image.fromarray(rgba).save(dest,format='WEBP',lossless=True,exact=True)
                    reports.append(dict(file=dest.name,sha256=record(dest)['sha256'],audit={}))
                for key,pixels in [('rearHair',rear),('frontalRuntime',frontal)]:
                    dest=matte/(key+'.webp')
                    Image.fromarray(pixels).save(dest,format='WEBP',lossless=True,exact=True)
                    reports[0][key]=dict(file=dest.name,sha256=record(dest)['sha256'],audit={})
                (matte/'report.json').write_text(json.dumps(reports))
            def hair_volume(manifest,geometry,photos,labels,materials,*,rear_photo):
                np.testing.assert_array_equal(photos[0],rgba)
                np.testing.assert_array_equal(rear_photo,rear)
                return [rear,rear],np.zeros(3),rgba,rgba
            with patch.object(preparation,'refine_source_subject',return_value=(None,np.zeros((64,64),np.uint8),None)), \
                 patch.object(preparation.subprocess,'run',side_effect=matte_process), \
                 patch.multiple(preparation.head_geometry,
                    remesh=lambda m,g:(g,{}),reference_depth=lambda *a:profile,
                    fit_observed_depth=lambda *a:profile,
                    certified_target_adjustment=lambda m,g,d:(0,np.array(g['target']),{}),
                    fit_depth=lambda *a,**k:(profile,np.zeros(3),{}),
                    certified_face_depth=lambda *a:(profile,[])), \
                 patch.multiple(preparation.appearance,
                    hair=lambda *a:([rgba,rgba],np.zeros((3,2)),None),
                    temple_contact=lambda *a:{},
                    hair_volume=hair_volume,
                    face=lambda *a:[rgba,rgba]), \
                 patch.object(preparation,'prepare_terminal_caps',return_value=(np.zeros(3),[],{})), \
                 patch.object(preparation.oral_materials,'build') as oral_build, \
                 patch.object(preparation,'upper_articulation',return_value={}):
                preparation.prepare(source,output)
            self.assertEqual(len(calls),1)
            self.assertIs(oral_build.call_args.kwargs["refine_lip_support"],True)
            emitted=json.loads((output/'prepared.json').read_text())
            self.assertEqual(len(emitted['media']['native']),5)
            for i,item in enumerate(emitted['media']['native']):
                final=output/item['file']
                self.assertEqual(record(final)['sha256'],item['sha256'])
                decoded=np.array(Image.open(final).convert('RGBA'))
                np.testing.assert_array_equal(decoded,frontal if i==0 else rgba,
                                              'Prepared RGB or alpha was recompressed or wrong master was exported')
            rear_record=emitted['rearHairSource']
            self.assertEqual(record(output/rear_record['file'])['sha256'],rear_record['sha256'])
            np.testing.assert_array_equal(np.array(Image.open(output/rear_record['file'])),rear)
            for role in ['hair','face','rim','fiber']:
                for item in emitted['media'][role]:
                    np.testing.assert_array_equal(np.array(Image.open(output/item['file'])),rgba)


if __name__=='__main__':
    unittest.main()
