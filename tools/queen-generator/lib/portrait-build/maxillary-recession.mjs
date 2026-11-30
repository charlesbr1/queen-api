/** Fit one rigid depth from both lateral incisal observations. The horizontal
 * datum is measured in the final canthal chart; the derivative comes from the
 * same engine rotation as the dental plate. No view-dependent translation. */
export function fitMaxillaryRecession(samples,{baseline=.018}={}){
 if(!Array.isArray(samples)||samples.length<2||!samples.some(s=>s.yaw<0)||!samples.some(s=>s.yaw>0))throw Error('Both lateral observations required');
 let numerator=0,denominator=0;
 for(const s of samples){
  if(![s.yaw,s.projectedX,s.observedX,s.depthDerivativeX].every(Number.isFinite)||Math.abs(s.yaw)>.999999+1e-6||Math.abs(s.depthDerivativeX)<.02)throw Error('Resolved lateral maxillary observation required');
  numerator+=s.depthDerivativeX*(s.observedX-s.projectedX);denominator+=s.depthDerivativeX**2;
 }
 const recess=baseline+numerator/denominator;
 if(!Number.isFinite(recess)||recess<0||recess>.12)throw Error('Measured maxillary depth outside supported range');
 const before=samples.map(s=>s.projectedX-s.observedX),after=samples.map((s,i)=>before[i]+s.depthDerivativeX*(recess-baseline));
 const rms=a=>Math.sqrt(a.reduce((v,x)=>v+x*x,0)/a.length);
 if(rms(after)>rms(before)+1e-12)throw Error('Maxillary fit worsens observed attachment');
 return {recess,baseline,samples,beforeResidual:before,afterResidual:after,beforeRms:rms(before),afterRms:rms(after)};
}
