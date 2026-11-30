import hashlib,json,sys,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
import numpy as np
from PIL import Image
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'python'));sys.path.insert(0,str(ROOT/'lib/portrait-build/python'))
from normalize_preserved_image import normalize,record
from native_image_alpha import normalize_channels,verify_normalized_channels,row_native_alpha,transparency_requested
from assisted_imagegen import checked
from portrait_matte import native_straight_master
from photo_preparation import canonical_decode

class NativeAlpha(unittest.TestCase):
 def setUp(self):
  self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);self.root=Path(self.temp.name).resolve()
 def fixture(self,size=768):
  a=np.zeros((size,size,4),np.uint8);a[:,:,:3]=[123,47,19];a[size//4:3*size//4,size//4:3*size//4,3]=253
  p=self.root/'native.png';Image.fromarray(a).save(p)
  n=normalize(p,self.root/'rgb.png',self.root/'normalization.json',True)
  row=dict(rgb=n['output'],alpha=n['nativeAlpha']['output'],nativeAlphaEvidence=record(self.root/'normalization.json'))
  return a,n,row
 def test_real_native_channels_preserved_in_portrait_without_foreground_recovery(self):
  source,n,row=self.fixture()
  with patch('portrait_matte.refine',side_effect=AssertionError('no rematting')):
   result,audit=native_straight_master(row)
  np.testing.assert_array_equal(result,source)
  self.assertFalse(audit['interiorOpacityGuaranteed']);self.assertFalse(audit['foregroundRecovered'])
  self.assertEqual(n['nativeAlpha']['description']['normalizedRange'],[0,253])
  self.assertEqual(verify_normalized_channels(n,checked,True)[384,384],253)
 def test_resampling_retains_straight_channels_separately(self):
  source,n,row=self.fixture(1024)
  expected=np.array(Image.fromarray(source[:,:,:3]).resize((768,768),Image.Resampling.LANCZOS))
  np.testing.assert_array_equal(np.array(Image.open(n['output']['path'])),expected)
  expected_alpha=np.array(Image.fromarray(source[:,:,3]).resize((768,768),Image.Resampling.LANCZOS))
  np.testing.assert_array_equal(row_native_alpha(row)[0],expected_alpha)
 def test_true_request_rejects_rgb_fake_or_empty_transparency(self):
  for im in [Image.new('RGB',(768,768),'gray'),Image.new('RGBA',(768,768),(1,2,3,255)),Image.new('RGBA',(768,768),(1,2,3,0))]:
   with self.assertRaisesRegex(ValueError,'actual nonempty'):normalize_channels(im,True)
  with self.assertRaises(ValueError):transparency_requested({'transparent_background':True},{'transparent_background':False})
 def test_alpha_tampering_and_rebinding_do_not_pass(self):
  _,n,row=self.fixture();p=Path(n['nativeAlpha']['output']['path']);im=Image.open(p);im.putalpha(255);im.save(p)
  n['nativeAlpha']['output']=record(p)
  with self.assertRaisesRegex(ValueError,'pixels differ'):verify_normalized_channels(n,checked,True)
 def test_rgb_legacy_normalization_is_identical(self):
  p=self.root/'old.png';im=Image.new('RGB',(1024,1024),(80,120,160));im.save(p)
  n=normalize(p,self.root/'rgb.png',self.root/'normal.json');self.assertNotIn('nativeAlpha',n)
  self.assertIsNone(verify_normalized_channels(n,checked))
  self.assertEqual(Image.open(n['output']['path']).tobytes(),im.resize((768,768),Image.Resampling.LANCZOS).tobytes())
 def test_canonical_source_alpha_is_explicit_and_exact(self):
  source,_,_=self.fixture();p=self.root/'native.png'
  with self.assertRaisesRegex(ValueError,'explicit alpha'):canonical_decode(p)
  rgb,meta,alpha=canonical_decode(p,with_alpha=True)
  np.testing.assert_array_equal(rgb,source[:,:,:3]);np.testing.assert_array_equal(alpha,source[:,:,3]);self.assertFalse(meta['opaqueSource'])
  Image.new('RGBA',(768,768),(10,20,30,255)).save(p)
  self.assertIsNone(canonical_decode(p,with_alpha=True)[2])
  legacy=self.root/'legacy.png';Image.new('RGB',(768,768),'gray').save(legacy)
  self.assertEqual(row_native_alpha(dict(rgb=dict(path=str(legacy),sha256=record(legacy)['sha256']))),(None,None))
 def test_head_media_preserves_partial_and_hidden_straight_rgb(self):
  _,_,row=self.fixture()
  from prepare_head_media import observations
  nodes=[dict(row,pointId=i,textureId=i,yaw=x,pitch=y) for i,(x,y) in enumerate([(0,0),(1,0),(0,1),(-1,0),(0,-1)])]
  bank=dict(schema='queen.head.observed-bank.v1',controlUnits='observation-relative',targetPackUsed=False,nodes=nodes,controlTopology=[[0,i+1,(i+1)%4+1] for i in range(4)])
  file=self.root/'bank.json';file.write_text(json.dumps(bank));result=observations(file)
  self.assertTrue(all(r['_nativeAlphaProvenance'] for r in result))
  # An unrelated estimated alpha cannot replace the bound channel.
  p=self.root/'changed.png';Image.new('RGBA',(768,768),(0,0,0,255)).save(p);bank['nodes'][0]['alpha']=record(p);file.write_text(json.dumps(bank))
  with self.assertRaisesRegex(ValueError,'replaced'):observations(file)

 def test_actual_webp_media_and_portrait_branches_skip_estimators(self):
  import shutil
  cwebp=shutil.which('cwebp')
  if cwebp is None:self.skipTest('cwebp unavailable')
  from prepare_head_media import prepare_head_media
  import portrait_matte
  source,_,row=self.fixture()
  nodes=[dict(row,pointId=i,textureId=i,yaw=x,pitch=y) for i,(x,y) in enumerate([(0,0),(1,0),(0,1),(-1,0),(0,-1)])]
  bank=dict(schema='queen.head.observed-bank.v1',controlUnits='observation-relative',targetPackUsed=False,nodes=nodes,controlTopology=[[0,i+1,(i+1)%4+1] for i in range(4)])
  file=self.root/'bank.json';file.write_text(json.dumps(bank))
  with patch('prepare_head_media.recover_foreground',side_effect=AssertionError('native RGB must not be recovered')):
   receipt=prepare_head_media(file,self.root/'media',cwebp)
  self.assertEqual(receipt['status'],'complete')
  np.testing.assert_array_equal(np.array(Image.open(self.root/'media/0.master.png')),source)
  np.testing.assert_array_equal(np.array(Image.open(self.root/'media/0.webp'))[:,:,3],source[:,:,3])
  labels=self.root/'labels.png';Image.fromarray(np.zeros(source.shape[:2],np.uint8)).save(labels)
  inp=self.root/'portrait.json';inp.write_text(json.dumps([dict(native=str(self.root/'media/0.master.png'),source=row['rgb']['path'],labels=str(labels),nativeAlphaObservation=row)]))
  out=self.root/'portrait';out.mkdir()
  with patch('portrait_matte.refine',side_effect=AssertionError('no rematting')),patch('portrait_matte.separate_rear_hair',side_effect=AssertionError('no recovered rear RGB')),patch('portrait_matte.refine_anatomical_exterior',side_effect=AssertionError('no inferred silhouette')),patch.object(sys,'argv',['portrait_matte','--input',str(inp),'--output',str(out)]):
   portrait_matte.main()
  for name in ['portrait-0.webp','rear-portrait-0.webp','anatomical-portrait-0.webp']:
   np.testing.assert_array_equal(np.array(Image.open(out/name)),source)

 def test_ingestion_carries_tool_request_and_exact_alpha_evidence(self):
  import ingest_assisted_image as ingestion
  source,_,_=self.fixture();image_id='new-head';folder=self.root/'images'/image_id;folder.mkdir(parents=True)
  prompt=folder/'prompt.txt';prompt.write_text('Preserve approved portrait; transparent background.')
  base=dict(sha256='a'*64);trial=dict(source=base,preparedApprovedGuide=base,photoPreparation=base,approvedBase=base,baseApproval=base,reference768=base,images=[],timings=dict(generationCalls=[],preparationCalls=[]))
  request=dict(id=image_id,role='neutral',baseApproval=base,sourcePhotoSha256='a'*64,approvedBaseSha256='a'*64,promptSha256=record(prompt)['sha256'],expression=dict(mouthWidth=0,jawOpen=0))
  (folder/'request.json').write_text(json.dumps(request));(folder/'tool-request.json').write_text(json.dumps(dict(transparent_background=True)));(folder/'timing.json').write_text('{}');trial_path=self.root/'trial.json';trial_path.write_text(json.dumps(trial))
  with patch('ingest_assisted_image.prepared_root'):
   ingestion.ingest(trial_path,image_id,self.root/'native.png')
  output=json.loads((folder/'output.json').read_text());self.assertTrue(output['transparentBackgroundRequested']);self.assertEqual(output['mode'],'RGBA')
  self.assertEqual(record(folder/'imagegen-original.png')['sha256'],record(self.root/'native.png')['sha256'])
  frame=json.loads((folder/'measurement-input.json').read_text())['frames'][0];a,_=row_native_alpha(frame);np.testing.assert_array_equal(a,source[:,:,3])
 def test_observed_head_keeps_native_alpha_without_gray_plate(self):
  import prepare_observed_head as observed
  source,_,row=self.fixture();nodes=[dict(row,pointId=i,textureId=i,yaw=x,pitch=y) for i,(x,y) in enumerate([(0,0),(1,0),(0,1),(-1,0),(0,-1)])]
  bank=dict(schema='queen.head.observed-bank.v1',controlUnits='observation-relative',targetPackUsed=False,nodes=nodes,controlTopology=[[0,i+1,(i+1)%4+1] for i in range(4)])
  file=self.root/'bank.json';file.write_text(json.dumps(bank));measure=self.root/'measure.json';measure.write_text('{}');vision=self.root/'vision';vision.write_text('fixture')
  independent={i:dict(value=dict(landmarks=[]),evidence=record(measure))for i in range(5)}
  def run(args,**kwargs):Path(args[2]).write_text(json.dumps(dict(imageSize=[768,768])))
  def reconcile(n,landmarks,rgb):
   self.assertEqual(rgb.mode,'RGB');return n,dict(changed=False)
  # Also exercise direct native RGBA input, not only split normalized channels.
  bank['nodes'][0]['rgb']=record(self.root/'native.png');bank['nodes'][0].pop('nativeAlphaEvidence');file.write_text(json.dumps(bank))
  with patch('prepare_observed_head.load_measurements',return_value=independent),patch('prepare_observed_head.subprocess.run',side_effect=run),patch('prepare_observed_head.reconcile',side_effect=reconcile):
   observed.prepare(file,self.root/'observed',vision,measure)
  produced=json.loads((self.root/'observed/observations.json').read_text())['nodes']
  for r in produced:np.testing.assert_array_equal(row_native_alpha(r)[0],source[:,:,3]);self.assertIn('nativeAlphaProvenance',r)

 def test_native_principal_is_reused_as_neutral_in_bank(self):
  import bank_from_raw
  source,n,row=self.fixture(1024)
  principal=record(self.root/'native.png');prep=self.root/'preparation.json';prep.write_text(json.dumps(dict(sourceAlphaKind='native-png-straight',sourceAlphaUnchanged=True,sourceRgbUnchanged=True,inputs=dict(input=principal),outputs=dict(sourceCropRGBA=principal))))
  nodes=[dict(pointId=0,textureId=0,yaw=0,pitch=0,rgb=principal,sourcePreparationReceipt=record(prep))]
  for i,(x,y) in enumerate([(1,0),(0,1),(-1,0),(0,-1)],1):nodes.append(dict(pointId=i,textureId=i,yaw=x,pitch=y,rgb=row['rgb']))
  bank=dict(schema='queen.head.observed-bank.v1',controlUnits='observation-relative',targetPackUsed=False,nodes=nodes,controlTopology=[[0,i+1,(i+1)%4+1]for i in range(4)])
  file=self.root/'raw-bank.json';file.write_text(json.dumps(bank));bank_from_raw.prepare(file,self.root/'bank')
  neutral=json.loads((self.root/'bank/selected-raw.json').read_text())['nodes'][0]
  alpha,proof=row_native_alpha(neutral)
  np.testing.assert_array_equal(alpha,np.array(Image.fromarray(source[:,:,3]).resize((768,768),Image.Resampling.LANCZOS)))
  self.assertEqual(proof['source']['sha256'],principal['sha256'])
  self.assertEqual(neutral['sourcePreparationReceipt'],record(prep))

if __name__=='__main__':unittest.main()
