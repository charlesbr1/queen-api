import sys,unittest
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'lib/portrait-build/python'))
from calibrate import native_upper_attachment
from oral_measurement_error import OralMeasurementFailure
class AttachmentTests(unittest.TestCase):
 def setUp(self):
  self.rows=[dict(id=str(o),width=0,opening=o,rgb=dict(sha256=str(o))) for o in [1,.5]]
 def measure(self,row,seam):
  return dict(medianNegativeLumaSlope=-10,sourceFrame=[0,0,1,0],medianIncisalYInSourceMouthFrame=row['opening']/10)
 def test_moderate_pose_is_deterministic_and_does_not_copy_material_or_offsets(self):
  with patch('calibrate.measure_seam',return_value={}),patch('calibrate.measure_incisal',side_effect=self.measure):
   a=native_upper_attachment(self.rows);b=native_upper_attachment(self.rows[::-1]);self.assertEqual(a,b);self.assertEqual(a['id'],'0.5');self.assertEqual(a['upperIncisalY'],.05);self.assertFalse(a['materialUse'])
 def test_same_contrast_gate_then_bounded_full_pose_fallback(self):
  def measure(row,seam):
   r=self.measure(row,seam);r['medianNegativeLumaSlope']=-4.9 if row['opening']==.5 else -5;return r
  with patch('calibrate.measure_seam',return_value={}),patch('calibrate.measure_incisal',side_effect=measure):
   r=native_upper_attachment(self.rows);self.assertEqual(r['id'],'1');self.assertEqual(len(r['selection']['attempts']),2)
 def test_unobservable_or_nonfinite_edges_fail_with_both_attempts(self):
  for value in [-4,float('nan')]:
   with patch('calibrate.measure_seam',return_value={}),patch('calibrate.measure_incisal',return_value=dict(medianNegativeLumaSlope=value)):
    with self.assertRaises(OralMeasurementFailure) as ctx:native_upper_attachment(self.rows)
    self.assertEqual(len(ctx.exception.evidence['attempts']),2)
if __name__=='__main__':unittest.main()
