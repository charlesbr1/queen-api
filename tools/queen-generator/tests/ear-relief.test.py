import json,sys,unittest,tempfile,subprocess
from pathlib import Path
from unittest.mock import patch
import numpy as np
from PIL import Image
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'lib/portrait-build/python'))
from ear_relief import derive_ear_relief
from ear_constraints import constrain, continuous_proposal, LIMITS
class EarTests(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  width=64;points=np.array([(x/16,y/16)for y in range(17)for x in range(17)],float);tri=[]
  for y in range(16):
   for x in range(16):
    a=y*17+x;tri.extend([[a,a+1,a+17],[a+1,a+18,a+17]])
  lm=np.tile([.5,.5,0.],(478,1));lm[468,0]=.4;lm[473,0]=.6
  labels=np.zeros((width,width),np.uint8);labels[22:40,50:58]=7
  alpha=np.full_like(labels,255);basis=np.column_stack([points[:,0]-.5,points[:,1]-.5,.04*points[:,0]])
  cls.base=[points,np.array(tri),lm,-.08*points[:,0],1.1,labels,alpha,basis]
 def run_case(self,change=None):
  args=[a.copy() if hasattr(a,'copy') else a for a in self.base]
  if change:change(args)
  return derive_ear_relief(*args)
 def test_observed_native_inversion(self):
  out,fixed,report=self.run_case();self.assertGreater(np.count_nonzero(out),0);self.assertTrue(np.all(out[fixed]==0));self.assertFalse(report['boundaryIsMeasured3DRoot']);self.assertGreater(out.max(),0)
 def test_label_does_not_select_direction(self):
  a,_,_=self.run_case();b,_,_=self.run_case(lambda q:q[5].__setitem__(q[5]==7,8));np.testing.assert_array_equal(a,b)
 def test_reflected_ear_label_eight(self):
  def mirror(q):
   q[0][:,0]=1-q[0][:,0];q[1][:,[1,2]]=q[1][:,[2,1]];q[2][:,0]=1-q[2][:,0];q[5]=q[5][:,::-1].copy();q[5][q[5]==7]=8;q[6]=q[6][:,::-1].copy();q[7][:,0]*=-1
  a,_,_=self.run_case();b,_,r=self.run_case(mirror);np.testing.assert_allclose(a,b,atol=1e-6,rtol=1e-9);self.assertEqual(r['ears'][1]['imageSide'],-1)
 def test_missing_semantic_support_is_exact_noop(self):
  out,_,r=self.run_case(lambda q:q[5].fill(0));self.assertFalse(out.any());self.assertEqual([x['status'] for x in r['ears']],['absent','absent'])
 def test_transparent_support_is_exact_noop(self):
  out,_,_=self.run_case(lambda q:q[6].fill(0));self.assertFalse(out.any())
 def test_ambiguous_components_are_not_guessed(self):
  def change(q):q[5][10,10]=7;q[6][10,10]=255
  out,_,r=self.run_case(change);self.assertFalse(out.any());self.assertEqual(r['ears'][0]['status'],'ambiguous-components')
 def test_clipped_ear_not_extrapolated(self):
  def change(q):
   q[5].fill(0);q[5][10:20,0:10]=7;q[6].fill(255)
  out,_,r=self.run_case(change);self.assertFalse(out.any());self.assertEqual(r['ears'][0]['status'],'clipped-observation')
 def test_central_ambiguous_side_is_not_guessed(self):
  def change(q):
   q[5].fill(0);x=int((q[2][468,0]+q[2][473,0])*q[5].shape[1]/2);q[5][10:20,x-5:x+5]=7;q[6].fill(255)
  out,_,r=self.run_case(change);self.assertFalse(out.any());self.assertEqual(r['ears'][0]['status'],'ambiguous-side')
 def test_no_native_slope_is_not_an_inversion(self):
  out,_,_=self.run_case(lambda q:q[7].__setitem__((slice(None),2),0));self.assertFalse(out.any())
 def test_normal_slope_not_changed(self):
  def change(q):q[7][:,2]=q[0][:,0]*10
  out,_,_=self.run_case(change);self.assertFalse(out.any())
 def test_native_reversed_slope_not_changed(self):
  def change(q):q[7][:,2]=-q[0][:,0]*10
  out,_,_=self.run_case(change);self.assertFalse(out.any())
 def test_zero_added_profile_not_changed(self):
  out,_,_=self.run_case(lambda q:q[3].fill(0));self.assertFalse(out.any())
 def test_unsupported_gain_rejected(self):
  for gain in [0,-1,float('nan'),float('inf')]:
   with self.subTest(gain=gain):
    with self.assertRaises(ValueError):self.run_case(lambda q:q.__setitem__(4,gain))
 def test_nonfinite_geometry_rejected(self):
  with self.assertRaises(ValueError):self.run_case(lambda q:q[0].__setitem__((0,0),float('nan')))
 def test_nonfinite_alpha_rejected(self):
  def change(q):q[6]=q[6].astype(float);q[6][0,0]=float('nan')
  with self.assertRaises(ValueError):self.run_case(change)
 def test_reference_orientation_rejected(self):
  with self.assertRaises(ValueError):self.run_case(lambda q:q[1].__setitem__((0,[1,2]),q[1][0,[2,1]]))
 def proposal(self,change=None):
  args=[a.copy() if hasattr(a,'copy') else a for a in self.base]
  if change:change(args)
  target,fixed,audit=derive_ear_relief(*args)
  return continuous_proposal(args[0],args[1],target,fixed,audit,list(args[5].shape[::-1])),args
 def records(self,args):
  xy=args[0]*64
  return [dict(ids=ids.tolist(),base=xy[ids].tolist(),direction=[[0,0]]*3,referenceArea=float(np.cross(xy[ids[1]]-xy[ids[0]],xy[ids[2]]-xy[ids[0]])),pose=[1,1,1]) for ids in args[1]]
 def test_regularized_field_spreads_without_a_hard_eligibility_edge(self):
  p,args=self.proposal();out,r=constrain(p,self.records(args));target=np.array(p['targetDepthPx']);bound=np.array(p['deltaDepthPx']);fixed=np.array(p['fixed'])
  self.assertTrue(np.any(out[(target==0)&(bound>0)]>0));self.assertTrue(np.all(out[fixed]==0));self.assertTrue(np.all(out[bound==0]==0));self.assertTrue(np.all(out<=bound));self.assertFalse(r['continuousCertificate']);self.assertLess(out.max(),target.max())
 def test_no_observation_is_exact_noop_through_fair_fit(self):
  p,args=self.proposal(lambda q:q[5].fill(0));out,r=constrain(p,[]);self.assertFalse(out.any());self.assertEqual(p['variables'],[]);self.assertEqual(p['bending'],[])
 def test_mirrored_continuous_field_and_label_swap(self):
  def mirror(q):
   q[0][:,0]=1-q[0][:,0];q[1][:,[1,2]]=q[1][:,[2,1]];q[2][:,0]=1-q[2][:,0];q[5]=q[5][:,::-1].copy();q[5][q[5]==7]=8;q[6]=q[6][:,::-1].copy();q[7][:,0]*=-1
  a,qa=self.proposal();b,qb=self.proposal(mirror);x,_=constrain(a,self.records(qa));y,_=constrain(b,self.records(qb));np.testing.assert_allclose(x,y,atol=1e-6,rtol=1e-7)
 def test_nonoverlapping_ears_have_separate_measured_scales(self):
  # Two disjoint synthetic observed components, independent of Nox fixtures.
  points,tri,lm,profile,gain,labels,alpha,basis=self.base;n=len(points)
  target=np.zeros(n);seeds=[4*17+3,12*17+13];target[seeds]=[1,2];fixed=np.zeros(n,bool)
  audit=dict(ears=[dict(label=7,status='measured',seedVertices=[seeds[0]],meshCollarPx=4),dict(label=8,status='measured',seedVertices=[seeds[1]],meshCollarPx=5)])
  p=continuous_proposal(points,tri,target,fixed,audit,[64,64]);out,_=constrain(p,self.records(self.base));self.assertEqual(len(p['groups']),2);self.assertGreater(out[seeds[0]],0);self.assertGreater(out[seeds[1]],0)
 def test_overlapping_smoothing_support_refuses_ambiguous_binding(self):
  points,tri,*_=self.base;target=np.zeros(len(points));seed=[8*17+8,8*17+9];target[seed]=1
  ears=[dict(label=k+7,status='measured',seedVertices=[v],meshCollarPx=4)for k,v in enumerate(seed)]
  with self.assertRaisesRegex(ValueError,'supports overlap'):continuous_proposal(points,tri,target,np.zeros(len(points),bool),dict(ears=ears),[64,64])
 def one_vertex_proposal(self):return dict(deltaDepthPx=[0,2,0],targetDepthPx=[0,2,0],variables=[1],bending=[[0]],groups=[dict(label=7,seedVertices=[1],spanPx=1)])
 def test_raw_requires_constraints(self):
  with self.assertRaises(ValueError):constrain(self.one_vertex_proposal(),[])
 def test_projection_margin_remains_a_hard_constraint(self):
  row=dict(ids=[0,1,2],base=[[0,0],[1,0],[0,1]],direction=[[0,0],[-1,0],[0,0]],referenceArea=1,pose=[1,1,1]);out,report=constrain(self.one_vertex_proposal(),[row]);self.assertAlmostEqual(out[1],.98,places=6);self.assertEqual(out[0],0);self.assertFalse(report['continuousCertificate']);self.assertEqual(report['sampledPoses'],1)
 def test_invalid_proposal_rejected(self):
  for raw in [[-1],[float('nan')]]:
   p=self.one_vertex_proposal();p['deltaDepthPx']=raw
   with self.assertRaises(ValueError):constrain(p,[])
 def test_invalid_bending_or_unbound_target_refused(self):
  row=dict(ids=[0,1,2],base=[[0,0],[1,0],[0,1]],direction=[[0,0],[-1,0],[0,0]],referenceArea=1,pose=[1,1,1])
  for change in [lambda p:p.update(bending=[[float('nan')]]),lambda p:p.update(groups=[]),lambda p:p.update(variables=[0])]:
   p=self.one_vertex_proposal();change(p)
   with self.assertRaises(ValueError):constrain(p,[row])
 def dense_observation(self,grid):
  width=768;points=np.array([(x/(grid-1),y/(grid-1))for y in range(grid)for x in range(grid)],float);tri=[]
  for y in range(grid-1):
   for x in range(grid-1):
    a=y*grid+x;tri.extend([[a,a+1,a+grid],[a+1,a+grid+1,a+grid]])
  lm=np.tile([.5,.5,0.],(478,1));lm[468,0]=.4;lm[473,0]=.6
  labels=np.zeros((width,width),np.uint8);labels[264:480,600:696]=7
  alpha=np.full_like(labels,255);basis=np.column_stack([points[:,0]-.5,points[:,1]-.5,.04*points[:,0]])
  target,fixed,audit=derive_ear_relief(points,tri,lm,-.08*points[:,0],1.1,labels,alpha,basis)
  return points,np.array(tri),target,fixed,audit
 def test_dense_valid_ear_has_an_explicit_sufficient_document_budget(self):
  points,tri,target,fixed,audit=self.dense_observation(81)
  p=continuous_proposal(points,tri,target,fixed,audit,[768,768]);encoded=json.dumps(p,allow_nan=False,separators=(',',':')).encode()
  self.assertEqual(len(p['variables']),338);self.assertGreater(len(encoded),2*1024**2);self.assertLessEqual(len(encoded),LIMITS['maxProposalBytes'])
  self.assertEqual(int(np.any(np.array(p['deltaDepthPx'])[tri]>0,axis=1).sum())*243,183222)
  self.assertLessEqual(183222,LIMITS['maxProjectionConstraints'])
 def test_oversized_support_fails_before_dense_operator(self):
  points,tri,target,fixed,audit=self.dense_observation(97)
  with self.assertRaisesRegex(ValueError,'EAR_RELIEF_RESOURCE_LIMIT: .*support vertices'):continuous_proposal(points,tri,target,fixed,audit,[768,768])
 def test_projection_and_matrix_guards_run_before_allocation(self):
  class Records:
   def __len__(self):return LIMITS['maxProjectionConstraints']+1
   def __iter__(self):raise AssertionError('Must reject before materializing constraint arrays')
  with self.assertRaisesRegex(ValueError,'EAR_RELIEF_RESOURCE_LIMIT: projection'):constrain(self.one_vertex_proposal(),Records())
  class Matrix:
   def __len__(self):return LIMITS['maxBendingCoefficients']+1
   def __iter__(self):raise AssertionError('Must reject before allocating the dense operator')
  p=self.one_vertex_proposal();p['bending']=Matrix()
  row=dict(ids=[0,1,2],base=[[0,0],[1,0],[0,1]],direction=[[0,0],[-1,0],[0,0]],referenceArea=1,pose=[1,1,1])
  with self.assertRaisesRegex(ValueError,'EAR_RELIEF_RESOURCE_LIMIT: bending'):constrain(p,[row])
 def test_active_jacobian_budget_is_checked_before_solver(self):
  row=dict(ids=[0,1,2],base=[[0,0],[1,0],[0,1]],direction=[[0,0],[-1,0],[0,0]],referenceArea=1,pose=[1,1,1])
  with patch.dict(LIMITS,{'maxConstraintJacobianCoefficients':1}), patch('ear_constraints.minimize',side_effect=AssertionError('Must reject before solver allocation')):
   with self.assertRaisesRegex(ValueError,'EAR_RELIEF_RESOURCE_LIMIT: active projection'):constrain(self.one_vertex_proposal(),[row])
 def test_cli_rejects_oversized_json_before_parsing(self):
  with tempfile.TemporaryDirectory() as folder:
   request=Path(folder)/'oversized.json';output=Path(folder)/'output.json'
   with request.open('wb') as f:f.truncate(LIMITS['maxInputBytes']+1)
   r=subprocess.run([sys.executable,str(ROOT/'lib/portrait-build/python/ear_relief.py'),'--input',str(request),'--output',str(output)],capture_output=True,text=True)
   self.assertNotEqual(r.returncode,0);self.assertIn('EAR_RELIEF_RESOURCE_LIMIT: input JSON',r.stderr);self.assertFalse(output.exists())
if __name__=='__main__':unittest.main(verbosity=2)
