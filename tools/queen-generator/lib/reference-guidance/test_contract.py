"""The pilot must not hide donor input or accept reordered/changed evidence."""
import copy,json,tempfile,unittest
from pathlib import Path
from contract import record,validate_plan,caption_text

class ProvenanceTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.root=Path(self.temp.name).resolve()
        def write(name,value):
            p=self.root/name;p.write_text(json.dumps(value) if not isinstance(value,str) else value);return record(p)
        self.write=write
        original=write('original','original');source=write('source','prepared');client=write('client','unchanged reader')
        preparation=write('preparation',dict(gatePass=True,inputs={'input':original},outputs={'neutralGrayGuide':source}))
        archives=[dict(subject=s,archive=dict(path=str(self.root/(s+'.queen')),sha256=s*64,bytes=123)) for s in ('a','b')]
        # Archive files deliberately absent: the inference child must never open them.
        entries=[]
        binding=write('binding',dict(client=client,subjects=[dict(id=a['subject'],archive=a['archive']) for a in archives],poses=[dict(id=k,controls={'opening':int(k=='oral')}) for k in ('oral','left')]))
        for a in archives:
            for k in ('oral','left'):
                key=a['subject']+'-'+k;raw=write(key+'raw','raw '+key);image=write(key+'rgb','rgb '+key)
                capture=write(key+'capture',dict(subject=a['subject'],pose=k,controls={'opening':int(k=='oral')},archive=a['archive'],client=client,captureBinding=binding,image=raw,acceptedArchiveUsed=True,singlePhotoAutonomyEvidence=False))
                entries.append(dict(key=key,capture=capture,raw=raw,image=image,operation='remove-fully-opaque-alpha-only',rgbPixelsUnchanged=True))
        prep=write('prepared',dict(source=source,sourcePreparation=preparation,sourceMeasurement=write('measurement','measure'),captures=entries))
        frames=[]
        for k in ('oral','left'):
            for arm in ('none','same','other'):
                entry=next(e for e in entries if e['key']==('b' if arm=='other' else 'a')+'-'+k)
                frames.append(dict(id=k+'-'+arm,kind=k,arm=arm,instruction='Keep identity and transfer pose.',references=[source]+([] if arm=='none' else [entry['image']]),guideKey=None if arm=='none' else entry['key']))
        self.plan=dict(schema='queen.reference-guidance-trial.v1',singlePhotoAutonomyEvidence=False,acceptedArchivesUsed=True,bits=4,steps=16,seed=86,maximumPhotographs=6,maximumCaptions=6,maximumDurationMs=10800000,preparedInputs=prep,original=original,subject='a',archiveSources=archives,frames=frames)

    def tearDown(self):self.temp.cleanup()
    def test_inference_validates_guides_without_reading_archives(self):validate_plan(self.plan)
    def test_identity_reference_cannot_be_reordered(self):
        p=copy.deepcopy(self.plan);p['frames'][1]['references'].reverse()
        with self.assertRaisesRegex(ValueError,'Identity'):validate_plan(p)
    def test_other_identity_cannot_be_labelled_same(self):
        p=copy.deepcopy(self.plan);p['subject']='b'
        with self.assertRaisesRegex(ValueError,'identity arm'):validate_plan(p)
    def test_guide_mutation_is_detected(self):
        Path(self.plan['frames'][1]['references'][1]['path']).write_text('retouched')
        with self.assertRaisesRegex(ValueError,'Evidence changed'):validate_plan(self.plan)
    def test_hidden_archive_source_is_rejected(self):
        p=copy.deepcopy(self.plan);p['archiveSources'][1]['archive']['sha256']='0'*64
        with self.assertRaisesRegex(ValueError,'Undeclared archive'):validate_plan(p)
    def test_cannot_call_pilot_single_photo_proof(self):
        p=copy.deepcopy(self.plan);p['singlePhotoAutonomyEvidence']=True
        with self.assertRaisesRegex(ValueError,'experimental'):validate_plan(p)
    def test_duplicate_attempt_or_changed_budget_is_rejected(self):
        for mutate in (lambda p:p['frames'].__setitem__(5,p['frames'][0]),lambda p:p.update(maximumPhotographs=7)):
            p=copy.deepcopy(self.plan);mutate(p)
            with self.assertRaises(ValueError):validate_plan(p)
    def test_caption_reordering_and_incomplete_receipts_are_rejected(self):
        f=self.plan['frames'][1];backend=self.write('backend','backend');helper=self.write('helper','helper')
        request=self.write('request',dict(schema='queen.flux3-prompt-input.v1',frames=[dict(id=f['id'],prompt=f['instruction'],references=f['references'])]))
        r=dict(schema='queen.flux3-prompt-expansion.v1',status='complete',request=request,backend=backend,helper=helper,photographsGenerated=0,recipe={'policy':'bfl-i2i-mlx-greedy-language-q4-v1'},frames=[dict(id=f['id'],instruction=f['instruction'],references=[dict(source=x,captionInput=x) for x in f['references']],caption=self.write('caption','Exact caption.'))])
        self.assertEqual(caption_text(self.plan,f,request,self.write('receipt',r),backend,helper),'Exact caption.')
        for mode in ('reordered','incomplete'):
            altered=copy.deepcopy(r)
            if mode=='reordered':altered['frames'][0]['references'].reverse()
            else:altered['status']='running'
            with self.assertRaises(ValueError):caption_text(self.plan,f,request,self.write(mode,altered),backend,helper)

if __name__=='__main__':unittest.main()
