import {apertureRibbonGlsl,APERTURE_RIBBON_MAX_KNOTS} from './aperture-ribbon.mjs';

export const APERTURE_RIBBON_UNIFORMS=['apertureRibbonActive','apertureRibbonCount','apertureRibbonX[0]','apertureRibbonMean[0]','apertureRibbonGap[0]','apertureRibbonScale','apertureRibbonShift'];
export const APERTURE_RIBBON_MATERIAL_GLSL=`uniform bool apertureRibbonActive;
${apertureRibbonGlsl(APERTURE_RIBBON_MAX_KNOTS)}
// Factor the difference of cubic ramps. The central case retains the stored
// positive interval even when adding half its gap to the mean loses an ULP.
float apertureIntervalCoverage(float y,float mean,float gap,float footprint){
 if(gap==0.)return 0.;
 float c=(y-mean+footprint)/(2.*footprint),d=gap/(4.*footprint);
 float left=c,right=1.-c;
 if(left>=d&&right>=d)return(2.*d)*(6.*left*right-2.*d*d);
 if(d>=left&&d>=right)return 1.;
 float width=min(left,right)+d;
 if(width<=0.)return 0.;
 return width*width*(3.-2.*width);
}
`;

export function apertureIntervalCoverage(y,mean,gap,footprint){
 if(![y,mean,gap,footprint].every(Number.isFinite)||gap<0||footprint<=0)throw new RangeError('Invalid positive aperture interval');
 if(gap===0)return 0;
 const c=(y-mean+footprint)/(2*footprint),d=gap/(4*footprint);
 const left=c,right=1-c;
 if(left>=d&&right>=d)return (2*d)*(6*left*right-2*d*d);
 if(d>=left&&d>=right)return 1;
 const width=Math.min(left,right)+d;
 return width<=0?0:width*width*(3-2*width);
}

export function uploadApertureRibbon(gl,u,ribbon){
 gl.uniform1i(u.apertureRibbonActive,ribbon?1:0);if(!ribbon)return;
 gl.uniform1i(u.apertureRibbonCount,ribbon.count);gl.uniform1fv(u['apertureRibbonX[0]'],ribbon.x);
 gl.uniform4fv(u['apertureRibbonMean[0]'],ribbon.meanBezier.flat());gl.uniform4fv(u['apertureRibbonGap[0]'],ribbon.gapBezier.flat());
 gl.uniform1f(u.apertureRibbonScale,ribbon.apertureScale);gl.uniform1f(u.apertureRibbonShift,ribbon.centreShift);
}

/** Contact is applied after the measured aperture. Fractions stay ordered,
 * retaining the gap separately through both G and F/V instead of subtracting
 * two rounded edge ordinates. Tooth and tongue sample coordinates are intact. */
export const MOBILE_SPEECH_CONTACT_GLSL=`
vec3 mobileSpeechContact(vec2 p,vec2 live,vec2 outer,float gap){
 if((speechContact==0.&&speechLabiodental==0.)||oralOpening<=0.)return vec3(0.,0.,gap);
 float x=abs(mouthChartX(p.x)),seal=smoothstep(0.,.85,speechContact)*smoothstep(0.,.12,oralOpening),edge=mix(.475,.405,seal);
 float cut=seal*smoothstep(edge-.12,edge,x);
 if(gap==0.)return vec3(0.);
 float up=min(.45*cut,.8*max(0.,outer.x-noseFloor-.10)/gap),down=.55*cut;
 if(speechLabiodental>0.&&incisorContactEnabled&&upperEnamel&&headOralChart&&gap>.006){
  float y=live.y;
  for(int i=0;i<2;i++){float error=incisorContactError(vec2(p.x,y)),derivative=(incisorContactError(vec2(p.x,y+.005))-error)/.005;if(derivative<=.2||derivative>=5.)break;y=clamp(y-error/derivative,live.x+.006,live.y);}
  float lift=max(0.,live.y-y)*smoothstep(0.,.70,speechLabiodental)*(1.-smoothstep(.20,.38,x))*smoothstep(0.,.10,oralOpening);
  down=max(down,lift/gap);
 }
 down=min(down,min(.8*max(0.,.72-outer.y)/gap,1.-up));
 return vec3(up*gap,-down*gap,gap*((1.-up)-down));
}
`;

export function withMobileApertureFragment(source){
 const replace=(from,to)=>{if(!source.includes(from))throw Error('Mobile aperture shader hook differs: '+from);source=source.replace(from,to);};
 replace('uniform sampler2DArray tiles;',`${APERTURE_RIBBON_MATERIAL_GLSL}\nuniform sampler2DArray tiles;`);
 replace('vec2 innerBounds(float x,bool live){','vec2 innerBounds(float x,bool live){if(live&&apertureRibbonActive)return apertureRibbonDomain(x)?apertureRibbonSample(x).xy:vec2(0.);');
 replace('bool physicalObservedDomain(float x){return','bool physicalObservedDomain(float x){if(apertureRibbonActive)return apertureRibbonDomain(x);return');
 replace('vec2 speechContactDeltas(',`${MOBILE_SPEECH_CONTACT_GLSL}
vec3 mobileDepthAperture(float x,float aa){
 vec3 value=apertureRibbonSample(flexCornerX(x));float gap=value.z;
 if(oralDepth&&gap>0.){float corner=smoothstep(.28,.50,abs(mouthChartX(x)));float factor=min(.026*corner/gap,.24)*smoothstep(2.*aa,5.*aa,gap)*smoothstep(0.,.15,oralOpening);gap*=1.-factor;}
 float mean=(value.x+value.y)*.5;return vec3(mean-.5*gap,mean+.5*gap,gap);
}
vec2 speechContactDeltas(`);
 replace('if(oralDepth){\n  float gap=max(0.,live.y-live.x),corner=', 'if(oralDepth&&!apertureRibbonActive){\n  float gap=max(0.,live.y-live.x),corner=');
 replace('vec2 speechDelta=speechContactDeltas(p,localPoint,live,outer);',`
 vec3 mobileInterval=vec3(0.);float mobileGap=0.;
 if(apertureRibbonActive&&physicalDomain){
  mobileInterval=mobileDepthAperture(p.x,aa);mobileGap=mobileInterval.z;live=mobileInterval.xy;
 }
 vec3 mobileContact=apertureRibbonActive&&physicalDomain?mobileSpeechContact(p,live,outer,mobileGap):vec3(0.);
 vec2 speechDelta=apertureRibbonActive?mobileContact.xy:speechContactDeltas(p,localPoint,live,outer);`);
 replace('float interior=clamp(smoothstep(-intervalAA,intervalAA,p.y-live.x)-smoothstep(-intervalAA,intervalAA,p.y-live.y),0.,1.)*', 'float interior=(apertureRibbonActive?apertureIntervalCoverage(p.y,(live.x+live.y)*.5,mobileContact.z,intervalAA):clamp(smoothstep(-intervalAA,intervalAA,p.y-live.x)-smoothstep(-intervalAA,intervalAA,p.y-live.y),0.,1.))*');
 // The measured ribbon already closes at its own, possibly asymmetric,
 // commissures. The historical +/- .5 clip and lip replacement would cut
 // through a wider observed aperture and paint skin over acquired enamel.
 replace('(1.-smoothstep(.5-tipAA,.5+tipAA,abs(flexCornerX(p.x))))', '(apertureRibbonActive?1.:(1.-smoothstep(.5-tipAA,.5+tipAA,abs(flexCornerX(p.x)))))');
 replace('interior*=softCommissureCoverage(flexCornerX(p.x),oralRefinements.w*lipFlex);', 'if(!apertureRibbonActive)interior*=softCommissureCoverage(flexCornerX(p.x),oralRefinements.w*lipFlex);');
 if(source.includes('float materialProfileUpperAfterG(float x,float aa){'))replace('float materialProfileUpperAfterG(float x,float aa){',`float materialProfileUpperAfterG(float x,float aa){
 if(apertureRibbonActive&&apertureRibbonDomain(flexCornerX(x))){
  vec3 value=mobileDepthAperture(x,aa);vec2 live=value.xy,outer=outerBounds(x);float minimumLip=.02*(1.-smoothstep(.35,.5,abs(x)));
  outer=vec2(min(outer.x,live.x-minimumLip),max(outer.y,live.y+minimumLip));
  return live.x+mobileSpeechContact(vec2(x,0.),live,outer,value.z).x;
 }
`);
 return source;
}
