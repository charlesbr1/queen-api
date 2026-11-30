import unittest,sys,tempfile,json
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'lib/portrait-authoring/python'))
from observe import Observer,record
class AcquisitionFailure(unittest.TestCase):
 def test_backend_failure_keeps_terminal_receipt_and_completed_observations(self):
  with tempfile.TemporaryDirectory() as tmp:
   folder=Path(tmp).resolve();receipt=folder/'receipt.json';observer=object.__new__(Observer)
   observer.summary={'status':'running','frames':[{'key':'valid','status':'accepted'}],'current':{'key':'new','status':'generating'}}
   observer.save=lambda:None;report={'status':'running','frames':[],'recipe':{'model':'pinned'}}
   with self.assertRaisesRegex(RuntimeError,'out of memory'):
    with observer.acquisition_phase(receipt,report,'generate-and-save'):raise RuntimeError('MPS backend out of memory')
   stored=json.loads(receipt.read_text());self.assertEqual(stored['status'],'error');self.assertEqual(stored['error']['kind'],'backend-allocation-failure')
   self.assertEqual(observer.summary['failedAcquisition'],record(receipt));self.assertEqual(observer.summary['current']['status'],'error')
   self.assertEqual(observer.summary['frames'],[{'key':'valid','status':'accepted'}]);self.assertEqual(stored['recipe'],{'model':'pinned'})
 def test_cancellation_is_not_a_quality_refusal(self):
  with tempfile.TemporaryDirectory() as tmp:
   observer=object.__new__(Observer);observer.summary={'status':'running'};observer.save=lambda:None;receipt=Path(tmp).resolve()/'receipt.json'
   with self.assertRaises(KeyboardInterrupt):
    with observer.acquisition_phase(receipt,{},'load-model'):raise KeyboardInterrupt()
   self.assertEqual(json.loads(receipt.read_text())['error']['kind'],'cancelled');self.assertEqual(observer.summary['status'],'interrupted')
if __name__=='__main__':unittest.main()
