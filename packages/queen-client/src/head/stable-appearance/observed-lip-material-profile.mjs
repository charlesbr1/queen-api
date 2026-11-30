import {isObservedLipMaterialProfile} from './observed-lip-thickness.mjs';
import {pchipSlopes,pchipSample} from './mouth-bank-lower-lip.mjs';
const finite=v=>typeof v==='number'&&Number.isFinite(v),need=(v,m)=>{if(!v)throw new RangeError(m);};
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const smooth=t=>{t=clamp(t,0,1);return t*t*(3-2*t);};

/** Differentiate each projected branch in its ordered material coordinate,
 * then average the tangent vectors. Averaging dy/dx instead is singular at
 * a vertical commissure even when the transported midpoint stays regular. */
export function projectedMaterialTailSlopes(coordinates,outerContour,{smoothContour=true}={}){
 const ids=[Array.from({length:11},(_,i)=>i),[0,...Array.from({length:10},(_,i)=>19-i)]];
 const tangents=ids.map((indices,branch)=>{
  const u=coordinates[branch?'lowerX':'upperX'].map(Math.fround);
  need(u.length===11&&u.every((v,i)=>finite(v)&&(!i||v>u[i-1])),'Ordered native material coordinates required');
  return[0,1].map(axis=>{const values=indices.map(i=>outerContour[2*i+axis]);if(smoothContour)return pchipSlopes(u,values);const slopes=Array(11).fill(0);slopes[0]=(values[1]-values[0])/(u[1]-u[0]);slopes[10]=(values[10]-values[9])/(u[10]-u[9]);return slopes;});
 });
 return[0,10].map(k=>{const dx=tangents[0][0][k]+tangents[1][0][k],dy=tangents[0][1][k]+tangents[1][1][k];need(finite(dx)&&finite(dy)&&dx>0,'Projected material midpoint tangent must remain forward');return dy/dx;});
}

/** Return the correction to the original transported material cage outside
 * the measured knot range. This is not an alpha mask or an oral boundary. */
export function materialProfileInfluence(u,sampleBounds,support){
 need(finite(u)&&sampleBounds?.length===2&&support?.length===2&&[...sampleBounds,...support].every(finite)&&support[0]<sampleBounds[0]&&sampleBounds[0]<sampleBounds[1]&&sampleBounds[1]<support[1],'Invalid material profile support');
 if(u<sampleBounds[0])return 1-smooth((sampleBounds[0]-u)/(sampleBounds[0]-support[0]));
 if(u>sampleBounds[1])return 1-smooth((u-sampleBounds[1])/(support[1]-sampleBounds[1]));
 return 1;
}

/** CPU oracle before and after the existing absolute nose/patch clamps.
 * Removing F's ordinate shift makes only the request covariant under a
 * material reparametrization; the absolute safety clamps are unchanged. */
export function materialProfileCorrection({live,outer,displacement,centreSourceY,upperX,lowerX,upperTarget,lowerTarget,photoInnerOffset,blend,noseFloor,support,sampleBounds=[-.4,.4]}){
 need([live,outer,support].every(Array.isArray)&&live.length===2&&outer.length===2&&support.length===4&&[...live,...outer,...support,displacement,centreSourceY,upperX,lowerX,upperTarget,lowerTarget,photoInnerOffset,blend,noseFloor].every(finite)&&blend>=0&&blend<=1,'Finite material profile request required');
 const current=[live[0]-outer[0],outer[1]-live[1]],target=[upperTarget+Math.max(0,live[0]-displacement-centreSourceY-photoInnerOffset),lowerTarget],weight=[materialProfileInfluence(upperX,sampleBounds,support.slice(0,2)),materialProfileInfluence(lowerX,sampleBounds,support.slice(2))].map(v=>v*blend),wanted=target.map((v,i)=>(v-current[i])*weight[i]);
 const delta=[clamp(-wanted[0],-.5*Math.max(0,outer[0]-noseFloor-.10),.5*Math.max(0,current[0])),clamp(wanted[1],-.5*Math.max(0,current[1]),.25*Math.max(0,.72-outer[1]))];
 return{target,current,weight,wanted,delta};
}

/** Resolve the profile's upper u=0 in the same uploaded outer chart and F as
 * the atlas. A geometric x=0 is not this material datum after deformation. */
export function validateLipMaterialProfileFrame(data,cage,outerContour,{smoothContour=true}={}){
 need(isObservedLipMaterialProfile(data)&&outerContour?.length===40&&Array.from(outerContour).every(finite)&&typeof smoothContour==='boolean','Bound material profile frame required');
 const coordinates=data.materialCoordinates,projectedX=Array.from({length:11},(_,i)=>outerContour[2*i]),materialX=coordinates.upperX.map(Math.fround);
 need(materialX.every((x,i)=>finite(x)&&(!i||x>materialX[i-1]))&&materialX[0]<0&&materialX[10]>0,'Material profile centre is outside its observed branch');
 // Perspective may turn a terminal commissure back in screen X. Invert only
 // the increasing projected branch containing material zero; an unrelated
 // terminal turn does not invalidate that datum. Never reorder/move the lip
 // contour, and still reject a fold through the datum itself.
 const centreRight=materialX.findIndex(x=>x>=0),centreLeft=centreRight-1;
 let end=centreRight,start=centreLeft;
 need(projectedX[end]>projectedX[start],'Material profile centre is outside its observed branch');
 while(start>0&&projectedX[start]>projectedX[start-1])start--;
 while(end<10&&projectedX[end+1]>projectedX[end])end++;
 need(end-start>=2&&materialX[start]<0&&materialX[end]>0&&start<=Math.max(0,centreLeft-1)&&end>=Math.min(10,centreRight+1),'Material profile centre is outside its observed branch');
 return {coordinates,xs:projectedX.slice(start,end+1),ys:materialX.slice(start,end+1),outerTailSlopes:projectedMaterialTailSlopes(coordinates,outerContour,{smoothContour})};
}

export function compileLipMaterialProfileFrame(data,cage,outerContour,{smoothContour=true}={}){
 need(cage?.inverseX&&cage?.forwardX,'Bound material profile cage required');
 const {coordinates,xs,ys,outerTailSlopes}=validateLipMaterialProfileFrame(data,cage,outerContour,{smoothContour});
 const slopes=pchipSlopes(xs,ys),address=x=>{if(smoothContour)return pchipSample(xs,ys,slopes,x);let i=0;while(i<xs.length-2&&x>xs[i+1])i++;return ys[i]+(ys[i+1]-ys[i])*(x-xs[i])/(xs[i+1]-xs[i]);};
 let lo=xs[0],hi=xs.at(-1);for(let k=0;k<56;k++){const m=(lo+hi)/2;if(address(m)<0)lo=m;else hi=m;}const sourceCentreX=(lo+hi)/2,targetCentreX=Math.fround(cage.forwardX(sourceCentreX));
 return{kind:'transported-material-profile-frame-v1',sourceCentreX,targetCentreX,outerTailSlopes,support:[coordinates.upperX[0],coordinates.upperX.at(-1),coordinates.lowerX[0],coordinates.lowerX.at(-1)].map(Math.fround)};
}

export const LIP_MATERIAL_PROFILE_UNIFORMS=['lipProfileMaterialSupport','lipProfileUpperCentreX'];
const HELPERS=`
float materialProfileInfluence(float u,vec2 support){
 if(u<-.4)return 1.-smoothstep(0.,-.4-support.x,-.4-u);
 if(u>.4)return 1.-smoothstep(0.,support.y-.4,u-.4);
 return 1.;
}
// Same pre-profile G geometry as main, sampled at the material centre. Its
// AA footprint is passed by the caller; no tooth or cavity datum is moved.
float materialProfileUpperAfterG(float x,float aa){
 vec2 live=innerTransportBounds(flexCornerX(x),true)+centreShift*(1.-smoothstep(0.,.5,abs(x))),outer=outerBounds(x);
 float minimumLip=.02*(1.-smoothstep(.35,.5,abs(x)));
 outer.x=min(outer.x,live.x-minimumLip);outer.y=max(outer.y,live.y+minimumLip);
 if(lowerLipBendEnabled){float gap=max(0.,live.y-live.x),delta=min(lowerLipDelta(x),max(0.,min(.5*gap,.5*(.72-outer.y))));delta*=smoothstep(2.*aa,4.*aa,gap);live.y+=delta;outer.y+=delta;}
 if(lowerLipThickness!=0.)outer.y+=lowerThicknessDelta(x,live,outer);
 if(upperLipBendEnabled){float gap=max(0.,live.y-live.x);live.x+=min(upperLipDelta(x),.5*gap)*smoothstep(2.*aa,4.*aa,gap);}
 if(upperLipLift>0.){float delta=upperLiftDelta(x,live,outer)*smoothstep(2.*aa,4.*aa,live.y-live.x);live.x-=delta;outer.x-=delta;}
 if(oralDepth){float gap=max(0.,live.y-live.x),corner=smoothstep(.28,.50,abs(mouthChartX(x)));float contact=min(.026*corner,.24*gap)*smoothstep(2.*aa,5.*aa,gap)*smoothstep(0.,.15,oralOpening);live+=vec2(.5*contact,-.5*contact);}
 return live.x+speechContactDeltas(vec2(x,0.),vec2(0.),live,outer).x;
}
float materialProfileUpperSourceCentre(float aa){
 float x=lipProfileUpperCentreX;
 return materialProfileUpperAfterG(x,aa)-materialCageDisplacement(x,materialCageInverseX(x));
}
vec2 observedLipDelta(float x,vec2 live,vec2 outer,float sourceUpperCentre,float upperChartX){
 float lowerChartX=outerChartX(x,false),displacement=materialCageDisplacement(x,materialCageInverseX(x));
 vec2 weight=observedLipBlend*vec2(materialProfileInfluence(upperChartX,lipProfileMaterialSupport.xy),materialProfileInfluence(lowerChartX,lipProfileMaterialSupport.zw));
 vec2 target=vec2(observedLipTarget(upperChartX).x,observedLipTarget(lowerChartX).y);
 if(observedLipShapeEnabled)target.x+=max(0.,live.x-displacement-sourceUpperCentre-observedUpperInnerOffset(upperChartX));
 vec2 current=vec2(live.x-outer.x,outer.y-live.y),wanted=(target-current)*weight;
 return vec2(clamp(-wanted.x,-.5*max(0.,outer.x-noseFloor-.10),.5*max(0.,current.x)),clamp(wanted.y,-.5*max(0.,current.y),.25*max(0.,.72-outer.y)));
}
`;

export function withLipMaterialProfileFragment(source){
 const once=(a,b)=>{if(source.split(a).length!==2)throw Error('Material profile shader hook differs: '+a);source=source.replace(a,b);};
 const addressStart=source.indexOf('float materialOuterAddressSlope(bool right,bool top){'),addressEnd=source.indexOf('float materialSourceOuterChartX(float x,bool top){',addressStart);
 if(addressStart<0||addressEnd<=addressStart)throw Error('Material profile outer address hook differs');
 source=source.slice(0,addressStart)+`vec2 outerMaterialTangent(bool right,bool lower);
float materialOuterAddressSlope(bool right,bool top){
 vec2 tangent=outerMaterialTangent(right,false)+outerMaterialTangent(right,true);
 return 2./tangent.x;
}
`+source.slice(addressEnd);
 const tailStart=source.indexOf('float outerTransportSlope(bool right,bool lower){'),tailEnd=source.indexOf('vec2 outerTransportBounds(float x){',tailStart);
 if(tailStart<0||tailEnd<=tailStart)throw Error('Material profile outer transport hook differs');
 source=source.slice(0,tailStart)+`vec2 outerMaterialTangent(bool right,bool lower){
 int k=right?10:0,a=right?(lower?11:9):(lower?19:1),b=right?(lower?12:8):(lower?18:2);
 float du=referenceOuterX[k]-referenceOuterX[a],dv=referenceOuterX[a]-referenceOuterX[b];
 vec2 d=(outerContour[k]-outerContour[a])/du,e=(outerContour[a]-outerContour[b])/dv;
 if(!smoothLipContour)return d;
 return vec2(endSlope(d.x,e.x,abs(du),abs(dv)),endSlope(d.y,e.y,abs(du),abs(dv)));
}
float outerTransportSlope(bool right,bool lower){
 vec2 tangent=outerMaterialTangent(right,false)+outerMaterialTangent(right,true);
 return tangent.y/tangent.x;
}
`+source.slice(tailEnd);
 once('uniform vec2 observedLipThickness;','uniform vec4 lipProfileMaterialSupport;uniform float lipProfileUpperCentreX;\nuniform vec2 observedLipThickness;');
 once('vec2 observedLipDelta(float x,vec2 live,vec2 outer,float liveUpperCentre,float upperChartX){','vec2 priorObservedLipDelta(float x,vec2 live,vec2 outer,float liveUpperCentre,float upperChartX){');
 once('void main(){',HELPERS+'\nvoid main(){');
 const start=source.indexOf(' float measuredUpperCentre=0.;'),end=source.indexOf(' if(observedLipProfileEnabled&&observedLipBlend>0.){',start);
 if(start<0||end<=start||!source.slice(start,end).includes('measuredUpperCentre=centreLive.x+speechContactDeltas'))throw Error('Measured profile centre hook differs');
 source=source.slice(0,start)+' float measuredUpperCentre=observedLipBlend>0.?materialProfileUpperSourceCentre(aa):0.;\n'+source.slice(end);
 // This profile already measures the upper vermilion at its photographed
 // aperture. Adding V1's apparent upper volume counts that thickness again.
 // Isolate the upper response: keep the lower response and its inverse,
 // the inner aperture, and the oral photograph coordinates unchanged.
 once('vec2 tissueDelta=vec2(-min(.12*max(0.,live.x-outer.x),.20*max(0.,outer.x-noseFloor-.10)), -.16*max(0.,outer.y-live.y-minimumLip))*tissueGain;',
  'vec2 tissueDelta=vec2(0., -.16*max(0.,outer.y-live.y-minimumLip))*tissueGain;');
 return source;
}
