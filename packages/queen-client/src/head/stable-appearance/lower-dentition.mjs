import {UPPER_DENTITION_GLSL} from './upper-dentition.mjs';

const projection=UPPER_DENTITION_GLSL
 .replace('uniform bool upperDentition;','')
 .replaceAll('upperDental','lowerDental');

/** One photographed mandibular owner for every optical contribution. Both
 * source addresses and the tissue join follow the same inverse projection. */
export function withCanonicalLowerProjectionFragment(source,[left,right],enamelSpan){
 const feather=enamelSpan?.map(x=>x.toPrecision(17));
 const coverage=feather?`*smoothstep(${feather[0]},${feather[1]},q.x)*(1.-smoothstep(${feather[2]},${feather[3]},q.x))`:'';
 const helpers=projection+`
uniform vec2 oralCanonicalLowerOffset;
vec2 oralCanonicalLowerSourcePoint(vec2 p){return lowerDentalPoint(p)+oralCanonicalLowerOffset;}
vec2 oralCanonicalLowerTargetPoint(vec2 p){
 p-=oralCanonicalLowerOffset;
 int segment=7;
 for(int i=0;i<8;i++){if(p.x<=lowerDentalKnots[i+1].y){segment=i;break;}}
 vec3 a=lowerDentalKnots[segment],b=lowerDentalKnots[segment+1];
 float t=(p.x-a.y)/(b.y-a.y);
 vec2 q=vec2(mix(a.x,b.x,t),p.y+mix(a.z,b.z,t))-vec2(lowerDentalX.z,lowerDentalY.z);
 float det=lowerDentalX.x*lowerDentalY.y-lowerDentalX.y*lowerDentalY.x;
 return vec2(q.x*lowerDentalY.y-lowerDentalX.y*q.y,lowerDentalX.x*q.y-q.x*lowerDentalY.x)/det;
}
bool oralCanonicalLowerEdge(int row,float x,out float y){
 if(x<${left.toPrecision(17)}||x>${right.toPrecision(17)})return false;
 vec2 cuts;
 if(!oralSceneCurve(row,x,cuts))return false;
 y=cuts.y;return true;
}
vec4 oralCanonicalLowerPhoto(int row,vec2 p){
 vec2 q=oralCanonicalLowerSourcePoint(p);float y;
 if(!oralCanonicalLowerEdge(row,q.x,y))return vec4(0.);
 float aa=max(.5*fwidth(q.y-y),.0001);
 return oralScenePhoto(row,q)*smoothstep(y-aa,y+aa,q.y)${coverage};
}
`;
 const edits=[
  ['bool oralSceneCurve(int row,float x,out vec2 cuts){',
   'bool oralSceneCurve(int row,float x,out vec2 cuts);\nvec4 oralScenePhoto(int row,vec2 p);\n'+helpers+'bool oralSceneCurve(int row,float x,out vec2 cuts){'],
  ['vec2 lowerShift=oralSceneShifts[row+4].xy,q=p-lowerShift;','vec2 q=oralCanonicalLowerSourcePoint(p);'],
  ['if(oralOwnedLowerCut(row+4,q.x,y)){y+=lowerShift.y;return true;}','if(oralCanonicalLowerEdge(row+4,q.x,y)){y=oralCanonicalLowerTargetPoint(vec2(q.x,y)).y;return true;}'],
  ['oralSceneSupports[view].y>0.&&oralHasLowerOwner(row+4)','oralSceneSupports[view].y>0.'],
 ];
 for(const [before,after] of edits){
  if(source.split(before).length!==2)throw Error('Canonical lower shader hook differs: '+before);
  source=source.replace(before,after);
 }
 const samples='oralScenePhoto(row+4,p-oralSceneShifts[row+4].xy)';
 if(source.split(samples).length!==3)throw Error('Canonical lower sampling hook differs');
 return source.replaceAll(samples,'oralCanonicalLowerPhoto(row+4,p)')
  .replace('oralMobileLowerMargin(row+4,p.x-oralSceneShifts[row+4].x)','oralMobileLowerMargin(row+4,oralCanonicalLowerSourcePoint(p).x)');
}
