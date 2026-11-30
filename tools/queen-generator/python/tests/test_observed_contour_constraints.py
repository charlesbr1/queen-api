import sys,unittest
from pathlib import Path
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from constrain_observed_hair_outline import functions
from constrain_observed_skin_contacts import component_limits


def model():
    return dict(solverTarget=.53,variables=[dict(layer='front',vertex=0,original=[0,0])],rows=[dict(layer='front',vertices=[0,1,2],variableIndices=[0,-1,-1],points=[[0,0],[10,0],[0,10]],basis=[[[1,0],[0,1]],[[0,0],[0,0]],[[0,0],[0,0]]],baselineArea=100)])


class ContourAreaAlgebraTests(unittest.TestCase):
    def test_positive_margin_tightens_area_without_changing_jacobian(self):
        m=model();base,base_j=functions(m);m['rows'][0]['additionalRatioMargin']=.17;strict,strict_j=functions(m);x=np.array([2.,1.])
        np.testing.assert_allclose(strict(x),base(x)-.17,rtol=0,atol=1e-15);np.testing.assert_array_equal(strict_j(x),base_j(x))
    def test_negative_or_nonfinite_margin_cannot_relax_gate(self):
        for value in [-.001,np.nan,np.inf]:
            m=model();m['rows'][0]['additionalRatioMargin']=value
            with self.assertRaisesRegex(ValueError,'nonnegative'):functions(m)
    def test_axis_lock_excludes_unmeasured_vertical_adjustment(self):
        self.assertEqual(component_limits(2.,['x']),[(-2.,2.),(0.,0.)]);self.assertEqual(component_limits(2.,['x','y']),[(-2.,2.),(-2.,2.)])
        for axes in [[],['z'],'x',['x','x']]:
            with self.assertRaisesRegex(ValueError,'axes'):component_limits(2.,axes)
    def test_projected_area_matches_independent_shoelace_and_gradient(self):
        fun,jac=functions(model());x=np.array([2.,1.]);triangle=np.array([[2.,1.],[10.,0.],[0.,10.]])
        independent=(np.dot(triangle[:,0],np.roll(triangle[:,1],-1))-np.dot(triangle[:,1],np.roll(triangle[:,0],-1)))/100
        self.assertAlmostEqual(fun(x)[0]+.53,independent);np.testing.assert_allclose(jac(x),[[-.1,-.1]],rtol=0,atol=1e-15)
    def test_two_variable_vertices_retain_quadratic_cross_term(self):
        m=model();m['variables'].append(dict(layer='front',vertex=1,original=[0,0]));r=m['rows'][0];r['variableIndices']=[0,1,-1];r['basis'][1]=[[1,0],[0,1]];fun,jac=functions(m);x=np.array([2.,1.,-1.,3.]);triangle=np.array([[2,1],[9,3],[0,10]],float);a,b,c=triangle
        self.assertAlmostEqual(fun(x)[0]+.53,((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]))/100)
        for i in range(4):
            step=np.zeros(4);step[i]=1e-3;np.testing.assert_allclose((fun(x+step)-fun(x-step))/2e-3,jac(x)[:,i],rtol=0,atol=1e-12)
    def test_conditioned_complex_step_keeps_exact_derivative_on_tiny_baseline(self):
        m=model();m['rows'][0]['baselineArea']=1e-8;fun,jac=functions(m);x=np.array([2.,1.]);actual=jac(x)
        for i in range(2):
            step=x.astype(complex);step[i]+=1e-20j;np.testing.assert_allclose(np.imag(fun(step))/1e-20,actual[:,i],rtol=1e-14,atol=1e-7)
    def test_fractional_indices_are_not_silently_truncated(self):
        m=model();m['rows'][0]['variableIndices'][0]=.9
        with self.assertRaisesRegex(ValueError,'Integer'):functions(m)
    def test_duplicate_vertices_and_detached_variable_identity_are_refused(self):
        for change,error in[(lambda r:r.update(vertices=[0,0,2]),'unique triangle'),(lambda r:r.update(vertices=[3,1,2]),'Wrong outline')]:
            m=model();change(m['rows'][0])
            with self.assertRaisesRegex(ValueError,error):functions(m)
    def test_fixed_points_cannot_acquire_a_transport_basis(self):
        m=model();m['rows'][0]['basis'][1][0][0]=1
        with self.assertRaisesRegex(ValueError,'Fixed outline'):functions(m)
    def test_nonfinite_projection_and_degenerate_baseline_are_refused(self):
        for key,value in[('points',[[np.nan,0],[10,0],[0,10]]),('baselineArea',0)]:
            m=model();m['rows'][0][key]=value
            with self.assertRaisesRegex(ValueError,'Invalid projected'):functions(m)


if __name__=='__main__':unittest.main()
