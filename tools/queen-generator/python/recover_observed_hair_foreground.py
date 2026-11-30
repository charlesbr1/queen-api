"""Recover native edge foreground from its observed composite and fixed matte.

Original RGB/alpha remain untouched. Only uncertain-alpha RGB can change, and
the original composite must be reconstructed by the recovered foreground and
background. No mask shrinking, blur of the source, cloning or color painting.
"""
import argparse
import inspect
import json
import os
from pathlib import Path
import numpy as np
from PIL import Image
from fit_observed_hair_outline import checked, record, need


def srgb_to_linear(value):
    return np.where(value<=.04045,value/12.92,((value+.055)/1.055)**2.4)


def linear_to_srgb(value):
    value=np.clip(value,0,1)
    return np.where(value<=.0031308,12.92*value,1.055*value**(1/2.4)-.055)


def reconstruction_metrics(source, alpha, foreground, background, encoded=False):
    need(source.shape == foreground.shape == background.shape and source.shape[:2] == alpha.shape, 'Aligned native color recovery required')
    need(all(np.isfinite(v).all() for v in [source,alpha,foreground,background]), 'Nonfinite native recovery')
    edge=(alpha>0)&(alpha<1)
    encode=(lambda v:v) if encoded else linear_to_srgb
    residual=np.max(np.abs(encode(alpha[:,:,None]*foreground+(1-alpha[:,:,None])*background)-encode(source)),axis=2)*255
    return dict(edgePixels=int(edge.sum()),edgeResidualP50=float(np.percentile(residual[edge],50)),edgeResidualP95=float(np.percentile(residual[edge],95)),edgeResidualP99=float(np.percentile(residual[edge],99)),edgeResidualMax=float(residual[edge].max()))


def constrained_composite(source, alpha, foreground, background):
    """Closest bounded F/B pair on the observed composite equation, per pixel.

    The smooth native estimate supplies the prior; this projection supplies
    exact data consistency. Reconstruction alone does not prove true hair color.
    """
    f=np.array(foreground,dtype=np.float64,copy=True);b=np.array(background,dtype=np.float64,copy=True)
    edge=(alpha>0)&(alpha<1);a=alpha[edge,None];z=1-a;i=source[edge]
    residual=i-a*f[edge]-z*b[edge]
    candidate=f[edge]+a*residual/(a*a+z*z)
    lower=np.maximum(0,(i-z)/a);upper=np.minimum(1,i/a)
    f[edge]=np.clip(candidate,lower,upper);b[edge]=(i-a*f[edge])/z
    f[alpha==1]=source[alpha==1];b[alpha==0]=source[alpha==0]
    return f,b


def prepare(file,output):
    from pymatting import estimate_foreground_ml
    file,output=Path(file).resolve(),Path(output).resolve();scope=Path(os.environ['QUEEN_OFFLINE_STAGE_ROOT']).resolve()
    need(output.is_relative_to(scope) and not output.exists(),'Fresh native recovery output required')
    spec=json.loads(file.read_text());need(spec['kind']=='queen.native-hair-foreground-recovery-input.v1','Explicit native color recovery input required')
    matte=json.loads(checked(spec['nativeMatte']).read_text());source_record=matte['sourceNormalized']
    source_u8=np.array(Image.open(checked(source_record)).convert('RGB'));alpha_u8=np.array(Image.open(checked(matte['nativeAlpha'])))
    native=np.array(Image.open(checked(matte['nativeRgba'])).convert('RGBA'))
    need(np.array_equal(native[:,:,:3],source_u8) and np.array_equal(native[:,:,3],alpha_u8),'Native source or matte changed')
    encoded=spec.get('workingColorSpace')=='encoded-srgb-native-composite'
    need(spec.get('workingColorSpace','linear-light-srgb') in ['linear-light-srgb','encoded-srgb-native-composite'],'Unknown native recovery color space')
    encode=(lambda v:np.clip(v,0,1)) if encoded else linear_to_srgb
    decode=(lambda v:v) if encoded else srgb_to_linear
    source=decode(source_u8.astype(np.float64)/255);alpha=alpha_u8.astype(np.float64)/255
    foreground,background=estimate_foreground_ml(source,alpha,return_background=True,n_big_iterations=10)
    foreground[alpha==1]=source[alpha==1];background[alpha==0]=source[alpha==0]
    unconstrained_metrics=reconstruction_metrics(source,alpha,foreground,background,encoded)
    foreground,background=constrained_composite(source,alpha,foreground,background)
    metrics=reconstruction_metrics(source,alpha,foreground,background,encoded)
    foreground_u8=np.uint8(np.rint(encode(foreground)*255));foreground_u8[alpha_u8==0]=source_u8[alpha_u8==0]
    background_u8=np.uint8(np.rint(encode(background)*255))
    quantized_metrics=reconstruction_metrics(source,alpha,decode(foreground_u8.astype(float)/255),decode(background_u8.astype(float)/255),encoded)
    linear_metrics=reconstruction_metrics(srgb_to_linear(source_u8.astype(float)/255),alpha,srgb_to_linear(foreground_u8.astype(float)/255),srgb_to_linear(background_u8.astype(float)/255))
    need(quantized_metrics['edgeResidualP99']<=3,'Exported native edge reconstruction exceeds three byte levels at p99')
    output.mkdir()
    (output/'solver-result.json').write_text(json.dumps(dict(unconstrainedMetrics=unconstrained_metrics,metrics=metrics,quantizedMetrics=quantized_metrics,sourceNormalized=source_record,nativeMatte=spec['nativeMatte'],accepted=metrics['edgeResidualP99']<=3),indent=2)+'\n')
    # This color evidence gate is independent of every head geometry gate.
    need(metrics['edgeResidualP99']<=3,'Native edge reconstruction exceeds three byte levels at p99')
    foreground_u8=np.uint8(np.rint(encode(foreground)*255));foreground_u8[alpha_u8==0]=source_u8[alpha_u8==0]
    need(np.array_equal(foreground_u8[alpha_u8==255],source_u8[alpha_u8==255]),'Opaque native RGB must remain exact')
    Image.fromarray(np.dstack([foreground_u8,alpha_u8])).save(output/'recovered-rgba.png');Image.fromarray(background_u8).save(output/'estimated-background.png')
    (output/'preparation-snapshot.py').write_text(Path(__file__).read_text())
    report=dict(kind='queen.native-hair-foreground-recovery.v1',input=record(file),tool=record(output/'preparation-snapshot.py'),solver=record(inspect.getfile(estimate_foreground_ml)),nativeMatte=spec['nativeMatte'],sourceNormalized=source_record,nativeAlpha=matte['nativeAlpha'],originalNativeRgba=matte['nativeRgba'],recoveredRgba=record(output/'recovered-rgba.png'),estimatedBackground=record(output/'estimated-background.png'),unconstrainedMetrics=unconstrained_metrics,metrics=metrics,quantizedMetrics=quantized_metrics,linearLightRecompositionMetrics=linear_metrics,workingColorSpace='encoded-srgb-native-composite' if encoded else 'linear-light-srgb-primary-IEC61966-2-1-transfer',residualUnits='encoded-srgb-byte-levels',reconstructionIsConstraintNotGroundTruth=True,rgbPolicy='fixed-native-alpha-foreground-background-unmixing-uncertain-edge-only',opaqueNativeRgbExact=True,nativeAlphaExact=True,originalNativeRgbFileUnchanged=True,actualRendererReviewed=False,productionAccepted=False)
    (output/'report.json').write_text(json.dumps(report,indent=2)+'\n');return report


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--input',type=Path,required=True);p.add_argument('--output',type=Path,required=True);a=p.parse_args();print(json.dumps(prepare(a.input,a.output)))
