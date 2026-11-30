import sys
import unittest
from pathlib import Path
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from recover_observed_hair_foreground import constrained_composite,srgb_to_linear,linear_to_srgb,reconstruction_metrics


class NativeForegroundRecoveryTests(unittest.TestCase):
    def test_linear_transfer_roundtrips_all_native_byte_values(self):
        values=np.arange(256,dtype=float)/255
        self.assertTrue(np.array_equal(np.rint(linear_to_srgb(srgb_to_linear(values))*255),np.arange(256)))

    def test_bounded_projection_preserves_composite_and_opaque_native_pixels(self):
        rng=np.random.default_rng(7);source=rng.random((32,32,3));alpha=rng.random((32,32));alpha[0]=0;alpha[1]=1
        f,b=constrained_composite(source,alpha,rng.random(source.shape),rng.random(source.shape))
        self.assertGreaterEqual(float(f.min()),0);self.assertLessEqual(float(f.max()),1)
        self.assertGreaterEqual(float(b.min()),-1e-12);self.assertLessEqual(float(b.max()),1+1e-12)
        np.testing.assert_allclose(alpha[:,:,None]*f+(1-alpha[:,:,None])*b,source,atol=1e-14)
        np.testing.assert_array_equal(f[alpha==1],source[alpha==1]);np.testing.assert_array_equal(b[alpha==0],source[alpha==0])

    def test_encoded_composite_does_not_claim_linear_light_reconstruction(self):
        alpha=np.full((2,2),.5);f=np.full((2,2,3),.1);b=np.full((2,2,3),.9);source=alpha[:,:,None]*f+(1-alpha[:,:,None])*b
        encoded=reconstruction_metrics(source,alpha,f,b,True)
        linear=reconstruction_metrics(srgb_to_linear(source),alpha,srgb_to_linear(f),srgb_to_linear(b))
        self.assertEqual(encoded['edgeResidualMax'],0)
        self.assertGreater(linear['edgeResidualP99'],20)


if __name__=='__main__':unittest.main()
