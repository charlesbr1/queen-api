"""Material refusals retain the pixel bounds that stopped measurement."""
import hashlib,json,sys,tempfile,unittest
from pathlib import Path
import numpy as np
from PIL import Image
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'lib/portrait-build/python'))
from oral_measurement_error import OralMeasurementFailure
from oral_seam import measure as seam
from incisal_edge import measure as incisal
from calibrate import upper_crown, measure_lower_row
from enamel import palette, classify, classification_evidence

class MaterialEvidence(unittest.TestCase):
    def row(self,root,half_gap):
        image=np.full((96,96,3),20,np.uint8);image[32:39]=220
        p=root/'source.png';Image.fromarray(image).save(p)
        outer=[[48,40] for _ in range(14)];outer[13]=[16,40];outer[7]=[80,40]
        inner=[[x,40-half_gap] for x in [32,48,64]]+[[x,40+half_gap] for x in [64,48,32]]
        return dict(id='measured-source',rgb=dict(path=str(p),sha256=hashlib.sha256(p.read_bytes()).hexdigest()),
                    vision=dict(regions=dict(outerLips=outer,innerLips=inner)))
    def test_unusable_seam_retains_the_existing_one_pixel_insets(self):
        with tempfile.TemporaryDirectory() as d:
            row=self.row(Path(d),.5)
            with self.assertRaises(OralMeasurementFailure) as caught:seam(row)
            e=caught.exception.evidence
            self.assertEqual(e['stage'],'cavity-scanline');self.assertEqual(e['availablePixels'],-1)
            self.assertEqual(e['boundaryInsetPixels'],1);self.assertTrue(e['requiredPositivePixels'])
            self.assertEqual(e['completedProbes'],[]);json.dumps(e,allow_nan=False)
            row=self.row(Path(d),3);accepted=seam(row)
            self.assertEqual(len(accepted['probes']),3)
            self.assertEqual(accepted['rgb'],row['rgb'])
    def test_upper_crown_retains_exact_column_and_contiguous_pixel_gates(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);source=root/'crown.png'
            points=[dict(pixel=[x,8],searchY=[2,8]) for x in [2,4,6,8,10]]
            edge=dict(points=points,sourceMouthWidth=20)
            # One bright pixel in every column is not a contiguous crown.
            # Two two-pixel columns still fall below the three-column gate.
            for count in [0,2,3]:
                image=np.full((12,12,3),20,np.uint8)
                for x in [2,4,6,8,10]:image[5,x]=220
                for x in [2,4,6,8,10][:count]:image[6,x]=220
                Image.fromarray(image).save(source)
                row=dict(id='crown-probe',rgb=dict(path=str(source),sha256=hashlib.sha256(source.read_bytes()).hexdigest()))
                if count<3:
                    with self.assertRaises(OralMeasurementFailure) as caught:upper_crown(row,edge)
                    e=caught.exception.evidence
                    self.assertEqual(e['stage'],'upper-crown');self.assertEqual(e['validColumns'],count)
                    self.assertEqual((e['columns'],e['minimumColumns'],e['minimumRunPixels']),(5,3,2))
                    self.assertEqual([p['qualifyingRunPixels'] for p in e['probes']],[[2] if i<count else [] for i in range(5)])
                    self.assertEqual(e['probes'][0]['searchY'],[2,8])
                    self.assertEqual(e['probes'][0]['cavitySearchY'],[2,8])
                    self.assertEqual(e['probes'][0]['selectedIncisalPixel'],[2,8]);json.dumps(e,allow_nan=False)
                else:
                    self.assertEqual(upper_crown(row,edge),dict(id=row['id'],sourceSha256=row['rgb']['sha256'],columns=3,heightPixels=2.0,heightInMouthFrame=.1))

    def test_crown_refusal_preserves_the_search_beyond_a_premature_edge(self):
        with tempfile.TemporaryDirectory() as d:
            source=Path(d)/'source.png'
            image=np.full((16,16,3),20,np.uint8)
            image[6:10]=220  # Visible enamel outside the selected crown windows.
            Image.fromarray(image).save(source)
            row=dict(id='premature-edge',rgb=dict(path=str(source),sha256='test-source'))
            edge=dict(points=[dict(pixel=[x,3.5],searchY=[2,12]) for x in [2,4,6,8,10]],sourceMouthWidth=12)
            with self.assertRaises(OralMeasurementFailure) as caught:upper_crown(row,edge)
            e=caught.exception.evidence
            self.assertEqual(e['validColumns'],0)  # Evidence never rescues the failed measurement.
            self.assertEqual(e['minimumColumns'],3)
            self.assertTrue(all(p['searchY']==[2,3] for p in e['probes']))
            self.assertTrue(all(p['cavitySearchY']==[2,12] for p in e['probes']))
            self.assertEqual(e['probes'][0]['selectedIncisalPixel'],[2,3.5])
            self.assertEqual(e['probes'][0]['qualifyingRunPixels'],[])
            for probe in e['probes']:
                remainder=probe['remainingCavity']
                self.assertEqual(remainder['searchY'],[4,12])
                self.assertFalse(remainder['usedForAcceptance'])
                self.assertEqual(remainder['pixelEligibility']['jointlyEligiblePixels'],4)
                self.assertEqual(remainder['pixelEligibility']['longestJointRunPixels'],4)
            json.dumps(e,allow_nan=False)

    def test_crown_diagnostics_distinguish_colour_darkness_and_isolated_pixels(self):
        with tempfile.TemporaryDirectory() as d:
            source=Path(d)/'source.png'
            points=[dict(pixel=[x,8],searchY=[2,8]) for x in [2,4,6,8,10]]
            edge=dict(points=points,sourceMouthWidth=20)
            # All three cases remain refusals under the identical crown gate.
            for kind in ['pink', 'dark', 'isolated']:
                image=np.full((12,12,3),20,np.uint8)
                if kind=='pink':image[2:9]=[220,140,150]
                if kind=='isolated':image[5]=220
                Image.fromarray(image).save(source)
                row=dict(id=kind,rgb=dict(path=str(source),sha256='test-source'))
                with self.assertRaises(OralMeasurementFailure) as caught:upper_crown(row,edge)
                e=caught.exception.evidence;self.assertEqual(e['validColumns'],0)
                for probe in e['probes']:
                    counts=probe['pixelEligibility'];self.assertEqual(counts['sampledPixels'],7)
                    self.assertEqual(counts['brightColourRejectedPixels'],7 if kind=='pink' else 0)
                    self.assertEqual(counts['dimColourEligiblePixels'],0 if kind=='pink' else 6 if kind=='isolated' else 7)
                    self.assertEqual(counts['jointlyEligiblePixels'],1 if kind=='isolated' else 0)
                    self.assertEqual(counts['longestJointRunPixels'],1 if kind=='isolated' else 0)
                    self.assertEqual(probe['remainingCavity']['searchY'],None)
                    self.assertFalse(probe['remainingCavity']['usedForAcceptance'])
                    self.assertEqual(probe['remainingCavity']['pixelEligibility']['sampledPixels'],0)
                json.dumps(e,allow_nan=False)

    def test_palette_keeps_five_sample_gate_and_reports_exact_windows(self):
        # Each neutral column supplies exactly one bright pixel. Pink
        # highlights must not supply the missing fifth enamel sample.
        points=[dict(pixel=[x,2],searchY=[0,2]) for x in range(5)]
        for count in [4,5]:
            image=np.full((3,5,3),20,np.uint8)
            image[1,:]=[240,160,170]
            image[1,:count]=[200,200,200]
            if count==4:
                with self.assertRaises(OralMeasurementFailure) as caught:
                    palette(image,dict(points=points))
                e=caught.exception.evidence
                self.assertEqual(str(caught.exception),'Insufficient upper enamel colour reference')
                self.assertEqual(e['stage'],'upper-enamel-palette')
                self.assertEqual((e['samples'],e['minimumSamples']),(4,5))
                self.assertEqual((e['minimumAbsoluteLuma'],e['lumaQuantile'],e['maximumRedGreenRatio']),(65,.6,.20))
                self.assertEqual([p['acceptedSamples'] for p in e['probes']],[1,1,1,1,0])
                self.assertEqual(e['probes'][4]['brightSamples'],1)
                self.assertEqual(e['probes'][4]['searchY'],[0,2])
                json.dumps(e,allow_nan=False)
            else:
                self.assertEqual(palette(image,dict(points=points)),
                                 dict(chroma=[0.,0.],green=200.,samples=5))

    def test_palette_empty_or_flat_windows_cannot_fabricate_enamel(self):
        image=np.full((3,5,3),200,np.uint8)
        for top,bottom,expected in [(2,0,0),(0,2,3)]:
            with self.assertRaises(OralMeasurementFailure) as caught:
                palette(image,dict(points=[dict(pixel=[0,bottom],searchY=[top,2])]))
            e=caught.exception.evidence
            self.assertEqual(e['samples'],0)
            self.assertEqual(e['probes'][0]['pixels'],expected)
            self.assertEqual(e['probes'][0]['acceptedSamples'],0)
            json.dumps(e,allow_nan=False)

    def test_lower_columns_retain_half_coverage_and_exclude_boundary_runs_and_glints(self):
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as d:
            source=Path(d)/'lower.png';Image.fromarray(np.zeros((96,96,3),np.uint8)).save(source)
            row=dict(rgb={'path':str(source)})
            measured_seam=dict(frame=[48,40,64,0],sourceDarkSplitY=0,sourceLowerY=.2)
            edge=dict(medianIncisalYInSourceMouthFrame=0)
            for count in (36,37):
                def classify(rgb, colour):
                    mask=np.zeros(rgb.shape[:2],bool)
                    mask[10:20,:count]=True
                    mask[:20,40]=True  # Long but not independent of the upper boundary.
                    mask[20,41]=True   # Isolated enamel-coloured glint.
                    return mask
                with patch('calibrate.measure_seam',return_value=measured_seam), patch('calibrate.measure_incisal',return_value=edge), \
                     patch('calibrate.enamel.palette',return_value=dict(chroma=[0.,0.],green=200.,samples=5)), \
                     patch('calibrate.enamel.classify',side_effect=classify):
                    if count==36:
                        with self.assertRaises(OralMeasurementFailure) as caught:measure_lower_row(row)
                        e=caught.exception.evidence
                        self.assertEqual((e['validColumns'],e['columns'],e['minimumColumnFraction']),(36,73,.5))
                        self.assertEqual(e['minimumRunPixels'],.75);self.assertTrue(e['upperBoundaryRunExcluded'])
                        self.assertEqual(len(e['probes']),73);self.assertEqual(sum(p['accepted'] for p in e['probes']),36)
                        self.assertTrue(e['probes'][40]['touchesUpperBoundary'])
                        self.assertEqual(e['probes'][40]['longestRunSamples'],20)
                        self.assertEqual(e['probes'][40]['longestInteriorRunSamples'],0)
                        self.assertEqual(e['probes'][41]['longestInteriorRunSamples'],1)
                        self.assertEqual(e['probes'][42]['enamelSamples'],0)
                        self.assertEqual(e['probes'][0]['selectedRunSamples'],[10,19])
                        self.assertAlmostEqual(e['probes'][0]['sampleStart'][0],48-.18*64)
                        self.assertAlmostEqual(e['probes'][0]['sampleStart'][1],41)
                        json.dumps(e,allow_nan=False)
                    else:
                        accepted=measure_lower_row(row)
                        self.assertEqual(accepted['validColumns'],37)
                        self.assertEqual(set(accepted),{'incisalY','cutY','visibleHeight','validColumns','columns',
                                                       'sourceMouthWidth','sourceLowerY','enamelReference','crownBoundary'})
                        self.assertEqual(accepted['crownBoundary']['censoredColumns'],0)
                        self.assertEqual(accepted['crownBoundary']['validColumns'],37)
                        self.assertFalse(accepted['crownBoundary']['sourcePixelsChanged'])

    def test_lower_pixel_evidence_distinguishes_brightness_and_colour_without_admission(self):
        # Neutral enamel, dark neutral pixels and bright pink tissue require
        # different diagnoses. Pink highlights must remain rejected.
        rgb=np.asarray([[[200,190,180],[40,40,40],[240,100,120],[100,60,100]]],float)
        reference=dict(chroma=[.05,.1],green=200,samples=8)
        original=rgb.copy();before=dict(reference);mask=classify(rgb,reference)
        e=classification_evidence(rgb,reference)
        np.testing.assert_array_equal(mask,[[True,False,False,False]])
        self.assertEqual(e['sampledPixels'],4);self.assertEqual(e['brightnessEligiblePixels'],2)
        self.assertEqual(e['colourEligiblePixels'],2);self.assertEqual(e['jointlyEligiblePixels'],1)
        self.assertEqual(e['brightColourRejectedPixels'],1);self.assertEqual(e['dimColourEligiblePixels'],1)
        self.assertFalse(e['usedForAcceptance']);self.assertEqual(e['scope'],'sample-window-not-anatomical-labels-v1')
        np.testing.assert_array_equal(rgb,original);self.assertEqual(reference,before)
        np.testing.assert_array_equal(classify(rgb,reference),mask);json.dumps(e,allow_nan=False)

    def test_lower_pixel_evidence_preserves_strict_brightness_and_inclusive_chroma_boundaries(self):
        # The exact colour boundary is admissible; the exact brightness floor
        # is not. Reports must describe these existing different comparisons.
        reference=dict(chroma=[.03,.11],green=200,samples=5)
        rgb=np.asarray([[[100,90,80],[100,89,80],[60,60,60],[61,61,61]]],float)
        mask=classify(rgb,reference);e=classification_evidence(rgb,reference)
        np.testing.assert_array_equal(mask,[[True,False,False,True]])
        self.assertEqual(e['jointlyEligiblePixels'],int(mask.sum()))
        self.assertEqual(e['minimumGreen'],60)
        self.assertEqual(e['comparisons'],dict(green='strictly-greater',chroma='less-than-or-equal'))

    def test_upper_cavity_rejects_one_pixel_and_accepts_two_with_no_gate_change(self):
        with tempfile.TemporaryDirectory() as d:
            row=self.row(Path(d),3)
            chart=dict(frame=[48,40,64,0],sourceLowerY=3/64)
            with self.assertRaises(OralMeasurementFailure) as caught:
                incisal(row,dict(chart,sourceDarkSplitY=-2/64))
            e=caught.exception.evidence
            self.assertEqual(e['stage'],'upper-cavity');self.assertEqual(e['availablePixels'],1)
            self.assertEqual(e['minimumPixels'],2);self.assertEqual(e['searchY'],[37,38])
            self.assertEqual(e['imageColumn'],40);self.assertEqual(e['probeX'],-.12)
            json.dumps(e,allow_nan=False)
            accepted=incisal(row,dict(chart,sourceDarkSplitY=-1/64))
            self.assertEqual(len(accepted['points']),5)
            # Projection arithmetic can differ by one floating-point ULP.
            # The one-pixel refusal and two-pixel admission above remain exact.
            self.assertAlmostEqual(accepted['medianNegativeLumaSlope'],-200,places=12)
            self.assertTrue(all(p['searchY']==[37,39] for p in accepted['points']))

if __name__=='__main__':unittest.main()
