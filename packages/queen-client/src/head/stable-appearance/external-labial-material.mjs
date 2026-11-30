import {NATIVE_UPPER_SKIN_TRANSPORT,NATIVE_COMMISSURAL_SKIN_TRANSPORT,NATIVE_EXTENDED_COMMISSURAL_TRANSPORT,NATIVE_SUBLABIAL_SKIN_TRANSPORT,NATIVE_TAPERED_LIP_TRANSPORT,NATIVE_SKIN_JUNCTION_TRANSPORT,usesNativeLocalSkin,usesNativeExteriorTransport,usesNativeSkinClearance} from './observed-mobile-labial.mjs';
import {compactShader} from './compact-shader.mjs';

/** External vermilion correspondence, independent from oral occlusion.
 * outerContour is T (native material); externalSource is S (the contour in
 * the already posed photograph). The atlas shares the same twenty landmarks.
 * Existing speech/contact/tissue inverses run before this photographic map. */
// Certify the actual shader cubics, not only their vertex polygon. Positive
// angular derivative makes every material ray single-valued and outward.
const COLLAR_BERNSTEIN=Object.freeze([[1],[1,.2],[1,.4,.1],[1,.6,.3,.1],[1,.8,.6,.4,.2],[1,1,1,1,1,1]]);
const COLLAR_EPSILON=1e-12;
function splitBernstein(values,mix){
 let row=values;const left=[row[0]],right=[row.at(-1)];
 while(row.length>1){row=row.slice(0,-1).map((v,i)=>mix(v,row[i+1]));left.push(row[0]);right.unshift(row.at(-1));}
 return [left,right];
}
function collarKernelCentre(points,wedges,cubics,preferred,certify){
 // Each angular Bernstein coefficient is affine in the ray origin.
 // Intersect these half planes for the original, unmodified C1 curve.
 const mix=(a,b)=>a.map((v,i)=>(v+b[i])/2);
 const value=(plane,p)=>plane[0]+plane[1]*p[0]+plane[2]*p[1];
 const clip=(polygon,plane)=>{
  const out=[];
  for(let i=0;i<polygon.length;i++){
   const a=polygon[i],b=polygon[(i+1)%polygon.length],fa=value(plane,a),fb=value(plane,b);
   if(fa>=0)out.push(a);
   if((fa<0&&fb>0)||(fa>0&&fb<0)){const t=fa/(fa-fb);out.push(a.map((v,k)=>v+t*(b[k]-v)));}
  }
  return out;
 };
 const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
 const x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys);
 const bounds=[[x0,y0],[x1,y0],[x1,y1],[x0,y1]];
 let segments=cubics;
 for(let depth=0;depth<=5;depth++){
  let kernel=bounds;
  for(const plane of wedges)kernel=clip(kernel,[plane[0]-2*COLLAR_EPSILON,...plane.slice(1)]);
  for(const segment of segments){
   for(const plane of segment){kernel=clip(kernel,plane);if(!kernel.length)break;}
   if(!kernel.length)break;
  }
  if(kernel.length){
   const centre=[0,1].map(k=>kernel.reduce((sum,p)=>sum+p[k]/kernel.length,0));
   // Preserve the preferred origin as far as the certified region allows.
   // Try interior points after GPU rounding rather than tolerating a fold.
   const closest=kernel.reduce((best,a,i)=>{
    const b=kernel[(i+1)%kernel.length],dx=b[0]-a[0],dy=b[1]-a[1],length=dx*dx+dy*dy;
    const t=length?Math.max(0,Math.min(1,((preferred[0]-a[0])*dx+(preferred[1]-a[1])*dy)/length)):0;
    const p=[a[0]+t*dx,a[1]+t*dy],distance=Math.hypot(p[0]-preferred[0],p[1]-preferred[1]);
    return !best||distance<best.distance?{p,distance}:best;
   },null).p;
   for(const blend of [1e-4,.01,.25,1]){
    const candidate=closest.map((v,i)=>Math.fround(v+(centre[i]-v)*blend));
    if(!certify(candidate))return candidate;
   }
  }
  if(depth<5)segments=segments.flatMap(s=>splitBernstein(s,mix));
 }
 return null;
}
export function certifyExternalLabialCollar(target,source,{smoothContour=true}={}){
 const points=a=>Array.from({length:20},(_,i)=>[a[2*i],a[2*i+1]]);
 if(target?.length!==40||source?.length!==40||![...target,...source].every(Number.isFinite))throw new RangeError('Finite external labial contours required');
 const T=points(target),S=points(source),centre=p=>[0,1].map(c=>p.reduce((v,q)=>v+q[c]/20,0));
 let ct=centre(T),cs=centre(S);
 // At an interior X reversal the ordinate cubic has zero endpoint slope.
 // Its angular kernel lies on that hinge ordinate; certify both branches
 // below so incompatible hinges cannot silently select an invalid centre.
 for(const [p,c]of [[T,ct],[S,cs]])for(const right of [false,true]){let k=0;for(let i=1;i<20;i++)if(right?p[i][0]>p[k][0]:p[i][0]<p[k][0])k=i;if(k!==0&&k!==10)c[1]=p[k][1];}
 const shift=[S[0][0]-T[0][0],S[0][1]-T[0][1]];
 if(T.every((p,i)=>p.every((v,axis)=>Math.abs(S[i][axis]-v-shift[axis])<=1e-7)))return{targetCentre:ct,sourceCentre:cs,translation:true,shift};
 const inner=(a,b,ha,hb)=>a*b<=0?0:(3*(ha+hb))/((2*hb+ha)/a+(hb+2*ha)/b);
 const end=(a,b,ha,hb)=>{const m=((2*ha+hb)*a-ha*b)/(ha+hb);return m*a<=0?0:a*b<0?Math.sign(a)*Math.min(Math.abs(m),3*Math.abs(a)):m;};
 const cubic=(values,k,abscissa=T)=>{
  const j=(k+1)%20,before=(k+19)%20,after=(j+1)%20,dx=abscissa[j][0]-abscissa[k][0],h=Math.abs(dx);
  if(h<=1e-7)throw new RangeError('Degenerate external labial segment');
  const a=values[k],b=values[j],d=(b-a)/dx;
  if(!smoothContour)return[a,b-a,0,0];
  const hp=Math.abs(abscissa[k][0]-abscissa[before][0]),hn=Math.abs(abscissa[after][0]-abscissa[j][0]);
  const dp=(a-values[before])/(abscissa[k][0]-abscissa[before][0]),dn=(values[after]-b)/(abscissa[after][0]-abscissa[j][0]);
  const m0=k%10===0?end(d,dn,h,hn):inner(dp,d,hp,h),m1=k%10===9?end(d,dp,h,hp):inner(d,dn,h,hn);
  return[a,dx*m0,3*(b-a)-dx*(2*m0+m1),2*(a-b)+dx*(m0+m1)];
 };
 const sy=S.map(p=>p[1]),ty=T.map(p=>p[1]);
 const positive=(b,depth=0)=>{
  if(b.every(v=>v>=-COLLAR_EPSILON)&&b.some(v=>v>COLLAR_EPSILON))return true;
  if(depth===18||b.every(v=>v<=COLLAR_EPSILON))return false;
  const [left,right]=splitBernstein(b,(a,b)=>(a+b)/2);
  return positive(left,depth+1)&&positive(right,depth+1);
 };
 const origin=(p,preferred,values,label)=>{
  const parts=[];
  for(let k=0;k<20;k++){
   const a=p[k],b=p[(k+1)%20],dx=b[0]-a[0],y=cubic(values,k,p);
   parts.push({x:a[0],dx,y,wedge:[a[0]*b[1]-a[1]*b[0],a[1]-b[1],dx]});
  }
  const at=(q,c)=>q[0]+q[1]*c[0]+q[2]*c[1];
  const certify=c=>{
   for(let k=0;k<20;k++){
    const {x,dx,y,wedge}=parts[k];
    if(at(wedge,c)<=COLLAR_EPSILON)return 'External labial angular wedge folds';
    const a=x-c[0],dy=dx*(y[0]-c[1]),d1=a*y[1]-dy,d2=2*a*y[2],d3=3*a*y[3]+dx*y[2],d4=2*dx*y[3];
    const b1=d1+.2*d2,b2=d1+.4*d2+.1*d3,b3=d1+.6*d2+.3*d3+.1*d4,
     b4=d1+.8*d2+.6*d3+.4*d4,b5=d1+d2+d3+d4;
    if(!positive([d1,b1,b2,b3,b4,b5]))return 'External labial C1 collar folds: '+label+' segment '+k;
   }
   return null;
  };
  const error=certify(preferred);
  if(!error)return preferred;
  // cross(C(t)-centre,C'(t)); X is linear in the native abscissa.
  const cubics=parts.map(({x,dx,y})=>{
   const angular=Array.from({length:6},(_,n)=>{
    const next=n<3?(n+1)*y[n+1]:0;
    return [x*next+(n<4?(n-1)*dx*y[n]:0),-next,n===0?dx:0];
   });
   return angular.map((_,i)=>angular.slice(0,i+1).reduce((sum,v,j)=>sum.map((q,k)=>q+v[k]*COLLAR_BERNSTEIN[i][j]),[0,0,0]));
  });
  const recovered=collarKernelCentre(p,parts.map(p=>p.wedge),cubics,preferred,certify);
  if(!recovered)throw new RangeError(error);
  return recovered;
 };
 ct=origin(T,ct,ty,'target');cs=origin(S,cs,sy,'source');
 return{targetCentre:ct,sourceCentre:cs,translation:false,shift};
}
export const EXTERNAL_LABIAL_COLLAR_UNIFORMS=['externalLabialCollarCentres','externalLabialCollarTranslation'];
export const EXTERNAL_LABIAL_UNIFORMS=['externalLabialActive','externalLabialSource[0]'];
function smoothstep(from,to,value){
 const t=Math.min(1,Math.max(0,(value-from)/(to-from)));
 return t*t*(3-2*t);
}
export function externalLabialSkinParameters(target,source){
 let left=0,right=0,min=target[0],max=target[0];
 for(let k=2;k<40;k+=2){
  if(source[k]<source[left])left=k;
  if(source[k]>source[right])right=k;
  min=Math.min(min,target[k]);
  max=Math.max(max,target[k]);
 }
 // The anatomical corner is stable even when the silhouette extremum
 // switches to a neighboring landmark during a turn. Suppress the
 // vertical release where the silhouette is already receding strongly.
 const gate=(outward,vertical)=>smoothstep(.012,.024,
  Math.max(outward,1.15*Math.abs(vertical)*smoothstep(-.032,-.010,outward)));
 return [left/2,right/2,min,max,
  gate(source[left]-min,target[1]-source[1]),gate(max-source[right],target[21]-source[21]),target[1],target[21]];
}
const helpers=`
uniform bool externalLabialActive;
uniform vec2 externalLabialSource[20];
float externalValue(int k,int channel){return channel==0?externalLabialSource[k].x:channel==1?externalLabialSource[k].y:referenceOuterX[k];}
float externalSegment(float x,int k,int channel){
 int j=(k+1)%20;vec2 a=vec2(outerContour[k].x,externalValue(k,channel)),b=vec2(outerContour[j].x,externalValue(j,channel));
 float dx=b.x-a.x,t=clamp((x-a.x)/dx,0.,1.);
 if(!smoothLipContour)return mix(a.y,b.y,t);
 int before=(k+19)%20,after=(j+1)%20;
 float h=abs(dx),d=(b.y-a.y)/dx,m0=d,m1=d;
 float hp=abs(a.x-outerContour[before].x),hn=abs(outerContour[after].x-b.x);
 float dp=(a.y-externalValue(before,channel))/(a.x-outerContour[before].x),dn=(externalValue(after,channel)-b.y)/(outerContour[after].x-b.x);
 m0=k%10==0?endSlope(d,dn,h,hn):innerSlope(dp,d,hp,h);
 m1=k%10==9?endSlope(d,dp,h,hp):innerSlope(d,dn,h,hn);
 return cageHermite(x,a,b,m0,m1);
}
vec4 externalBranch(float x,bool top){
 float selected=top?1e5:-1e5;vec3 source=vec3(x,0.,x);
 for(int k=0;k<20;k++){
  int j=(k+1)%20;float a=outerContour[k].x,b=outerContour[j].x;
  if(x>=min(a,b)&&x<=max(a,b)&&abs(b-a)>1e-7){
   float y=outerCurveSegment(x,k,false);
   if(top?y<selected:y>selected){selected=y;source=vec3(externalSegment(x,k,0),externalSegment(x,k,1),externalSegment(x,k,2));}
  }
 }
 if(abs(selected)<1e4)return vec4(source.xy,selected,source.z);
 // Use the actual silhouette extremum, which can precede the commissure
 // in a turned or rounded lip. Both intersections meet at that same vertex.
 // Continue its DISPLACEMENT,
 // not its near-vertical anatomical tangent, across the unobserved skin.
 // The bounded Hermite release reaches identity at the existing support.
 int left=0,right=0;
 for(int i=1;i<20;i++){if(outerContour[i].x<outerContour[left].x)left=i;if(outerContour[i].x>outerContour[right].x)right=i;}
 bool outsideRight=x>outerContour[right].x;int k=outsideRight?right:left;
 vec2 t=outerContour[k],s=externalLabialSource[k];
 if(abs(x)>=.72)return vec4(x,0.,0.,x);
 float edge=outsideRight?.72:-.72;
 float dx=cageHermite(x,vec2(t.x,s.x-t.x),vec2(edge,0.),0.,0.);
 float dy=cageHermite(x,vec2(t.x,s.y-t.y),vec2(edge,0.),0.,0.);
 float y=cageHermite(x,vec2(t.x,t.y),vec2(edge,0.),0.,0.);
 return vec4(x+dx,y+dy,y,referenceOuterX[k]);
}
bool externalLipDomain(float x){
 float left=outerContour[0].x,right=left;
 for(int i=1;i<20;i++){left=min(left,outerContour[i].x);right=max(right,outerContour[i].x);}
 return x>=left&&x<=right;
}
vec2 externalLabialInverse(vec2 p){
 vec3 upper=externalBranch(p.x,true).xyz,lower=externalBranch(p.x,false).xyz;
 float span=lower.z-upper.z,t=span>1e-7?clamp((p.y-upper.z)/span,0.,1.):.5;
 vec3 edge=mix(upper,lower,t);
 float weight=1.;
 if(p.y<upper.z)weight=1.-smoothstep(0.,1.,(upper.z-p.y)/(upper.z+.72));
 if(p.y>lower.z)weight=1.-smoothstep(0.,1.,(p.y-lower.z)/(.72-lower.z));
 return p+weight*vec2(edge.x-p.x,edge.y-edge.z);
}
`;
// The source photo owns its own C1 ordinate chart. Interpolating source Y
// in target X changes that physical boundary when a target corner turns.
const nativeSourceHelpers=`
float externalNativeSourceY(float x,int k){
 int j=(k+1)%20,before=(k+19)%20,after=(j+1)%20;
 vec2 a=externalLabialSource[k],b=externalLabialSource[j];
 float dx=b.x-a.x,t=clamp((x-a.x)/dx,0.,1.);
 if(!smoothLipContour)return mix(a.y,b.y,t);
 float h=abs(dx),d=(b.y-a.y)/dx;
 float hp=abs(a.x-externalLabialSource[before].x),hn=abs(externalLabialSource[after].x-b.x);
 float dp=(a.y-externalLabialSource[before].y)/(a.x-externalLabialSource[before].x),dn=(externalLabialSource[after].y-b.y)/(externalLabialSource[after].x-b.x);
 float m0=k%10==0?endSlope(d,dn,h,hn):innerSlope(dp,d,hp,h);
 float m1=k%10==9?endSlope(d,dp,h,hp):innerSlope(d,dn,h,hn);
 return cageHermite(x,a,b,m0,m1);
}
float externalNativeSegment(float x,int k,int channel){
 if(channel==1)return externalNativeSourceY(externalCorrespondenceSegment(x,k,0),k);
 return externalCorrespondenceSegment(x,k,channel);
}
`;
// Release only an outward horizontal component of the upper skin mapping.
// The entire source interval must clear the acquired silhouette. Each native
// ordinate cubic is monotone in its segment, so its clipped ends bound it.
const upperSkinRelease=`
vec2 externalReleaseUpperCorner(vec2 p,vec2 donor,float upperMargin,float exteriorDistance){
 float side=abs(p.x);
 if(oralOpening<=.03||upperMargin<=0.||side<=.34||exteriorDistance>=.18||sign(p.x)*(p.x-donor.x)<=0.)return donor;
 float weight=smoothstep(.34,.46,side)*smoothstep(0.,.028,upperMargin);
 weight*=smoothstep(.03,.20,oralOpening)*(1.-smoothstep(.08,.18,exteriorDistance));
 float proposed=mix(donor.x,p.x,weight);
 float low=min(donor.x,proposed),high=max(donor.x,proposed),clearance=1e5;
 for(int k=0;k<20;k++){
  int j=(k+1)%20;
  float a=externalLabialSource[k].x,b=externalLabialSource[j].x;
  float left=max(low,min(a,b)),right=min(high,max(a,b));
  if(left<=right&&abs(a-b)>1e-7){
   float upper=min(externalNativeSourceY(left,k),externalNativeSourceY(right,k));
   clearance=min(clearance,upper-donor.y);
  }
 }
 return vec2(mix(donor.x,proposed,smoothstep(0.,.020,clearance)),donor.y);
}
`;
// A moving commissure can carry the closed photograph's contact shadow
// well above the live lip. Increase sampling clearance on that side using
// the native C1 silhouette. The vertical donor remains in the same skin
// column and returns smoothly to the original map at the support limits.
const upperSkinClearance=`
uniform vec4 externalLabialSkinParameters[2];
vec2 externalReleaseLateralSkin(vec2 p,vec2 donor,vec2 sourceCentre,float exteriorDistance){
 bool right=p.x>0.;
 float gate=right?externalLabialSkinParameters[1].y:externalLabialSkinParameters[1].x;
 if(oralOpening<=.03||gate<=0.)return donor;
 float direction=right?1.:-1.;
 float targetX=right?externalLabialSkinParameters[0].w:externalLabialSkinParameters[0].z;
 float targetDistance=direction*(p.x-targetX);
 if(targetDistance<=-.018)return donor;
 int sourceIndex=int(right?externalLabialSkinParameters[0].y:externalLabialSkinParameters[0].x);
 float donorDistance=direction*(donor.x-externalLabialSource[sourceIndex].x);
 if(donorDistance<=-.048||donorDistance>=.122)return donor;
 vec2 ray=donor-sourceCentre;
 if(direction*ray.x<=.01)return donor;
 float cornerMargin=abs(p.y-(right?externalLabialSkinParameters[1].w:externalLabialSkinParameters[1].z));
 float weight=gate*smoothstep(.03,.20,oralOpening);
 weight*=(1.-smoothstep(.045,.130,cornerMargin))*smoothstep(-.018,.006,targetDistance)*smoothstep(0.,.012,exteriorDistance);
 float shift=.052*weight*smoothstep(-.048,-.010,donorDistance)*(1.-smoothstep(.020,.122,donorDistance));
 // Keep the certified exterior ray while still within the source's X
 // range. Beyond its extremum both directions remain in exterior skin.
 float rise=shift*ray.y/abs(ray.x)*(1.-smoothstep(0.,.014,donorDistance));
 return vec2(donor.x+direction*shift,donor.y+rise);
}
vec2 externalReleaseSkinClearance(vec2 p,vec2 donor,float targetMargin,float exteriorDistance){
 float side=abs(p.x),support=.19;
 bool rightSide=p.x>0.;
 float gate=rightSide?externalLabialSkinParameters[1].y:externalLabialSkinParameters[1].x;
 if(oralOpening<=.03||gate<=0.||targetMargin<=-.034||side<=.265||exteriorDistance>=.18)return donor;
 int leftmost=int(externalLabialSkinParameters[0].x),rightmost=int(externalLabialSkinParameters[0].y);
 vec2 left=externalLabialSource[leftmost],right=externalLabialSource[rightmost];
 float outerTarget=rightSide?externalLabialSkinParameters[0].w:-externalLabialSkinParameters[0].z;
 float upper=donor.x<left.x?left.y:right.y;
 if(donor.x>=left.x&&donor.x<=right.x){
  upper=1e5;
  for(int k=0;k<20;k++){
   int j=(k+1)%20;
   float a=externalLabialSource[k].x,b=externalLabialSource[j].x;
   if(donor.x>=min(a,b)&&donor.x<=max(a,b)&&abs(b-a)>1e-7)
    upper=min(upper,externalNativeSourceY(donor.x,k));
  }
  if(upper>1e4)return donor;
 }
 float depth=upper-donor.y;
 if(depth<=-.045||depth>=support)return donor;
 float skinDepth=max(0.,depth),t=1.-skinDepth/support;
 float weight=gate*smoothstep(.265,.42,side)*smoothstep(.03,.20,oralOpening)*(1.-smoothstep(.11,.18,exteriorDistance));
 // Broaden the taper beyond the actual lateral extremum to keep the
 // upper and lower exterior routes continuous beside the commissure.
 float beyond=max(0.,side-outerTarget);
 // d + gain*d*(1-d/support)^2 is monotone for gain below 3.
 float shift=2.75*weight*smoothstep(0.,.012+2.*beyond,targetMargin)*skinDepth*t*t;
 // Mixed coverage at the upper edge needs its own skin donor. Carry the
 // exterior skin a short way under the unchanged vermilion coverage so the
 // dark closed contact in the rest photograph is not composited twice.
 float fringe=smoothstep(-.034,-.007,targetMargin)*(1.-smoothstep(.018,.108,targetMargin));
 fringe*=(1.-smoothstep(.004,.037,beyond))*smoothstep(-.045,-.020,depth);
 // Apply the second shift in the already mapped depth. Its falloff is
 // wider than 1.5 times the maximum shift, preserving source order.
 shift+=.066*weight*fringe*(1.-smoothstep(.018,.140,depth+shift));
 return vec2(donor.x,donor.y-shift);
}
`;
export function withLowerLabialSkinBlend(source,enabled='externalLabialActive'){
 const edge='float edge=1.-smoothstep(.72,1.,length((p-vec2(0.,.08))/vec2(.82,.50)));';
 if(source.split(edge).length!==2)throw Error('Lower labial skin blend hook differs');
 // Extend the transported skin behind the live vermilion. At the sides, a
 // rounded lip can move sideways as well as up. Include the old silhouette
 // at the output column so its shadow does not leak through the feather.
 return source.replace(edge,compactShader(`${edge}
 if(${enabled}&&p.y>baseOuter.y&&abs(p.x)<.72){
  vec3 lower=externalBranch(p.x,false).xyz;
  float referenceY=lower.y;
  for(int j=0;j<20;j++){
   vec2 a=externalLabialSource[j],b=externalLabialSource[(j+1)%20];
   if(p.x>=min(a.x,b.x)&&p.x<=max(a.x,b.x)&&abs(a.x-b.x)>1e-7){
    referenceY=max(referenceY,externalNativeSourceY(p.x,j));
   }
  }
  float rise=smoothstep(.006,.052,referenceY-lower.z);
  float inner=smoothstep(lower.z,lower.z+.025,p.y);
  float outer=1.-smoothstep(min(.61,referenceY+.095),.72,p.y);
  float sides=1.-smoothstep(.46,.72,abs(p.x));
  edge=max(edge,rise*inner*outer*sides);
 }`));
}

export function withExternalLabialMaterial(source,bank){
 const once=(before,after)=>{if(source.split(before).length!==2)throw Error('External labial shader hook differs: '+before);source=source.replace(before,after);};
 once('float materialCageInverseX(float x);','uniform bool externalLabialActive;\nvec4 externalBranch(float x,bool top);\nfloat materialCageInverseX(float x);');
 // Geometry, texture columns and photographic inverse must select the same
 // actual silhouette intersections. A turned corner can lie INSIDE the
 // horizontal extremum; extrapolating its tangent then paints a detached lip.
 once('vec2 outerBounds(float x){float sx=', 'vec2 outerBounds(float x){if(externalLabialActive)return vec2(externalBranch(x,true).z,externalBranch(x,false).z);float sx=');
 once('float outerChartX(float x,bool top){return materialSourceOuterChartX(materialCageInverseX(x),top);}', 'float outerChartX(float x,bool top){return externalLabialActive?externalBranch(x,top).w:materialSourceOuterChartX(materialCageInverseX(x),top);}')
 const transport=bank?.observedMobileLabial?.exteriorTransport;
 const combined='vec4 combined=mix(photo,vec4(lip.rgb/max(lip.a,.00001),1.),lipMask*lip.a);';
 // Above and below the aperture tip, blend adjacent photos before they
 // meet. Keep the measured outer boundary and tooth occlusion separate.
 const taper=transport===NATIVE_TAPERED_LIP_TRANSPORT?`
 if(apertureRibbonActive&&externalLabialActive&&lipMask>0.){
  vec2 limits=vec2(apertureRibbonX[0],apertureRibbonX[apertureRibbonCount-1]);
  float tip=clamp(flexCornerX(p.x),limits.x,limits.y);
  float rel=(tip-limits.x)/max(.0001,limits.y-limits.x);
  float w=1.-smoothstep(.025,.18,min(rel,1.-rel));
  if(w>0.){
   vec2 edge=apertureRibbonSample(tip).xy;
   float d=p.y-.5*(edge.x+edge.y);
   w*=1.-smoothstep(.07,.17,abs(d));
   if(w>0.){
    float ux=outerChartX(p.x,true),lx=outerChartX(p.x,false);
    vec4 lu=material(ux,(.5+63.*flexLipMaterial(upper,ux,true))/256.);
    vec4 ld=material(lx,(64.5+63.*flexLipMaterial(lower,lx,false))/256.);
    lip=mix(lip,mix(.5*(lu+ld),mix(lu,ld,smoothstep(-.043,.043,d)),smoothstep(0.,.10,abs(d))),w);
    lipMask*=1.-.32*w;
   }
  }
 }
 `:'';
 once(combined,'if(externalLabialActive&&!externalLipDomain(p.x))lipMask=0.;\n '+taper+combined);
 // Native texture columns also locate the tissue fold/roll. The old inner
 // cage is unrelated to this atlas and may exceed its own fixed support.
 once('float innerX=materialInnerChartX(p.x),lipX=', 'float innerX=externalLabialActive?outerChartX(p.x,top):materialInnerChartX(p.x),lipX=');
 once('lipX=mix(outerChartX(p.x,top),innerX,top?upper:1.-lower);',`lipX=externalLabialActive?innerX:mix(outerChartX(p.x,top),innerX,top?upper:1.-lower);`);
 // Explicit native geometry may retain its boundary displacement outside
 // the silhouette. This is independent of optional commissural photographs.
 // Earlier archives retain their exact bounded photographic correspondence.
 let photographicHelpers=helpers;
 if(usesNativeExteriorTransport(transport)){
  photographicHelpers=photographicHelpers.replace('float externalSegment(float x,int k,int channel){','float externalCorrespondenceSegment(float x,int k,int channel){').replace('vec4 externalBranch(float x,bool top){',nativeSourceHelpers+'\nvec4 externalBranch(float x,bool top){').replaceAll('externalSegment(', 'externalNativeSegment(');
  // The acquired outer envelope is complete, including its silhouette beyond
  // a turned commissure. The inner material tail has no anatomical coverage
  // and must not enlarge this explicit envelope into unobserved tissue.
  const expansion='outer.x=min(outer.x,live.x-minimumLip);outer.y=max(outer.y,live.y+minimumLip);';
  // A material-profile bank also evaluates this same pre-profile geometry
  // at its centre. Keep both evaluations on the acquired outer envelope.
  const evaluations=source.split(expansion).length-1,expected=bank.observedLipThickness?.kind==='observed-lip-material-profile-v6'?2:1;
  if(evaluations!==expected)throw Error('External envelope evaluations differ');
  source=source.replaceAll(expansion,'if(!externalLabialActive){'+expansion+'}');
  const start=photographicHelpers.indexOf(' if(abs(x)>=.72)return vec4(x,0.,0.,x);');
  const end=photographicHelpers.indexOf(' return vec4(x+dx,y+dy,y,referenceOuterX[k]);',start);
  if(start<0||end<0)throw Error('External skin continuation hook differs');
  photographicHelpers=photographicHelpers.slice(0,start)+' float dx=s.x-t.x,dy=s.y-t.y,y=t.y;\n'+photographicHelpers.slice(end);
  let closest=`
uniform vec4 externalLabialCollarCentres;
uniform vec3 externalLabialCollarTranslation;
float externalCross(vec2 a,vec2 b){return a.x*b.y-a.y*b.x;}
vec2 externalCollarPoint(float t,int k,bool source){
 int j=(k+1)%20;float x=mix(outerContour[k].x,outerContour[j].x,t);
 return source?vec2(externalNativeSegment(x,k,0),externalNativeSegment(x,k,1)):vec2(x,outerCurveSegment(x,k,false));
}
vec2 externalReleaseAboveLip(vec2 p,vec2 donor,vec2 targetCentre,vec2 sourceCentre){
 if(donor.y>=sourceCentre.y)return donor;
 float upper=externalLabialSource[0].y;
 for(int i=1;i<20;i++)upper=min(upper,externalLabialSource[i].y);
 float support=noseFloor+.10;
 if(upper<=support||donor.y>=upper)return donor;
 vec2 targetRay=vec2(p.x-targetCentre.x,p.y-targetCentre.y);
 vec2 sourceRay=vec2(donor.x-sourceCentre.x,donor.y-sourceCentre.y);
 if(upper<targetCentre.y&&targetRay.y<0.&&sourceRay.y<0.){
  // Join the raw donor at its intersection with the source upper plane.
  // Keep the query X as the identity endpoint. Evaluating the target ray
  // at the output Y can extrapolate into the hair on a nearly level ray.
  // A direct displacement fade can reverse Y when the donor rises faster
  // than the support opens, folding the photographed skin under the nose.
  float targetUpper=targetCentre.y+(upper-sourceCentre.y)*targetRay.y/sourceRay.y;
  if(targetUpper>support){
   if(p.y<=support)return p;
   float width=targetUpper-support,span=upper-support,t=clamp((p.y-support)/width,0.,1.);
   float secant=span/width,exitSlope=sourceRay.y/targetRay.y,v=t*(1.-t);
   // Monotone rational quadratic with identity slope at the nose and
   // the raw donor slope at the join. Its whole image stays above S.
   float y=support+span*(secant*t*t+v)/(secant+(1.+exitSlope-2.*secant)*v);
   float sourceX=sourceCentre.x+(y-sourceCentre.y)*sourceRay.x/sourceRay.y;
   return vec2(mix(p.x,sourceX,smoothstep(support,upper,y)),y);
  }
 }
 // Non-upward rays retain the earlier safe half-plane release.
 float lowerY=max(p.y,donor.y);
 if(lowerY>=upper)return donor;
 return mix(p,donor,smoothstep(support,upper,lowerY));
}
vec2 externalExteriorInverse(vec2 p){
 // A target silhouette extremum can correspond to a non-extremal source
 // vertex. Translating its entire exterior column then samples the old lip.
 // Continue boundary MATERIAL rays instead: the same C1 donor is reached
 // at radius one, and an exterior radius remains exterior in the source.
 vec2 targetCentre=externalLabialCollarCentres.xy,sourceCentre=externalLabialCollarCentres.zw;
 if(externalLabialCollarTranslation.z>0.){
  if(externalLabialCollarTranslation.x==0.&&externalLabialCollarTranslation.y==0.)return p;
  vec2 donor=vec2(p.x+externalLabialCollarTranslation.x,p.y+externalLabialCollarTranslation.y);
  return externalReleaseAboveLip(p,donor,targetCentre,sourceCentre);
 }
 vec2 ray=vec2(p.x-targetCentre.x,p.y-targetCentre.y);
 int selected=0;
 for(int k=0;k<20;k++){
  int j=(k+1)%20;
  vec2 a=vec2(outerContour[k].x-targetCentre.x,outerContour[k].y-targetCentre.y);
  vec2 b=vec2(outerContour[j].x-targetCentre.x,outerContour[j].y-targetCentre.y);
  if(externalCross(a,ray)>=0.&&externalCross(ray,b)>=0.){selected=k;break;}
 }
 // Only the selected angular wedge is searched, rather than rescanning
 // forty silhouette branches at each iteration. Retain the actual cubic.
 float lo=0.,hi=1.;
 for(int iteration=0;iteration<16;iteration++){
  float t=(lo+hi)*.5;vec2 edge=externalCollarPoint(t,selected,false);
  if(externalCross(vec2(edge.x-targetCentre.x,edge.y-targetCentre.y),ray)>0.)lo=t;else hi=t;
 }
 float t=(lo+hi)*.5;
 vec2 targetEdge=externalCollarPoint(t,selected,false),sourceEdge=externalCollarPoint(t,selected,true);
 float radius=((targetEdge.x-targetCentre.x)*ray.x+(targetEdge.y-targetCentre.y)*ray.y)/(ray.x*ray.x+ray.y*ray.y);
 vec2 donor=vec2(sourceCentre.x+(sourceEdge.x-sourceCentre.x)/radius,sourceCentre.y+(sourceEdge.y-sourceCentre.y)/radius);
 return externalReleaseAboveLip(p,donor,targetCentre,sourceCentre);
}
`;
  const junction=transport===NATIVE_SKIN_JUNCTION_TRANSPORT;
  const releaseClearance=usesNativeSkinClearance(transport);
  // A stretched closed-contact shadow can survive the exterior inverse.
  // Integrate nearby native skin only beyond the observed source extremum.
  // Fade the footprint across both sides of the live commissure and keep
  // the same skin alpha, labial silhouette and dental coverage.
  const sublabial=transport===NATIVE_SUBLABIAL_SKIN_TRANSPORT;
  const extended=sublabial||transport===NATIVE_EXTENDED_COMMISSURAL_TRANSPORT;
  if(transport===NATIVE_COMMISSURAL_SKIN_TRANSPORT||extended)once('vec4 photo=texture(restImage,sourceUV(q));',`vec4 photo=texture(restImage,sourceUV(q));
 if(externalLabialActive&&oralOpening>.03){
  bool sideRight=p.x>0.;
  float direction=sideRight?1.:-1.;
  int corner=int(sideRight?externalLabialSkinParameters[0].y:externalLabialSkinParameters[0].x);
  float sourceClearance=direction*(q.x-externalLabialSource[corner].x);
  float targetCornerX=sideRight?externalLabialSkinParameters[0].w:externalLabialSkinParameters[0].z;
  float targetCornerY=sideRight?externalLabialSkinParameters[1].w:externalLabialSkinParameters[1].z;
  float lateral=direction*(p.x-targetCornerX);
  float upper=targetCornerY-p.y;
  float gate=sideRight?externalLabialSkinParameters[1].y:externalLabialSkinParameters[1].x;
  float blend=.86*gate*smoothstep(.03,.20,oralOpening)*smoothstep(.004,.030,sourceClearance)*(1.-smoothstep(.076,.145,sourceClearance));
  blend*=smoothstep(-.014,.004,lateral)*(1.-smoothstep(.025,.092,lateral))*smoothstep(-.026,-.010,upper)*(1.-smoothstep(.033,.088,upper));
  if(blend>0.)photo.rgb=mix(photo.rgb,texture(restImage,sourceUV(q+vec2(direction*.057,0.))).rgb,blend);${extended?`
  // Borrow colour on both sides of the photographed contact shadow, only
  // once the live query has passed the actual C1 silhouette extremum.
  float collar=gate*smoothstep(.03,.20,oralOpening)*smoothstep(.006,.024,lateral)*(1.-smoothstep(.118,.265,lateral));
  collar*=smoothstep(-.091,-.039,upper)*(1.-smoothstep(.050,.114,upper));
  // The skin under the last antialiased vermilion pixel can still carry
  // the closed portrait's red contact. Blend this pixel's skin donor too.
  float pixel=max(.001,fwidth(p.x));
  float tip=smoothstep(-pixel,.5*pixel,lateral)*(1.-smoothstep(1.5*pixel,3.5*pixel,lateral));
  tip*=gate*smoothstep(.03,.20,oralOpening)*(1.-smoothstep(.012,.038,abs(upper)));
  collar=max(collar,tip);
  if(collar>0.){
   vec2 skin=vec2(q.x+direction*max(0.,.049-sourceClearance),q.y);
   vec3 above=texture(restImage,sourceUV(skin-vec2(0.,.073))).rgb;
   vec3 below=texture(restImage,sourceUV(skin+vec2(0.,.073))).rgb;
   photo.rgb=mix(photo.rgb,mix(below,above,smoothstep(-.045,.045,upper)),.93*collar);
  }`:''}
 }`);
  if(sublabial){
   once('uniform bool externalLabialActive;','uniform bool externalLabialActive;\nuniform float speechSpread;');
   once('edge*=smoothstep(noseFloor+.02,noseFloor+.10,p.y);if(edge<=0.)discard;',`
 // The extra skin coverage follows the centre of the chin. Release it
 // earlier on the sides where it would carry the jaw's shadow onto skin.
 float chinSide=max(0.,abs(p.x)-.12);
 float chinFeatherY=p.y+3.*chinSide*chinSide;
 edge*=smoothstep(noseFloor+.02,noseFloor+.10,p.y);
 if(edge<=0.&&(!externalLabialActive||oralOpening<=.01||p.y<=baseOuter.y||chinFeatherY>=.718||abs(p.x)>=.63))discard;
`);
   once('vec4 photo=texture(restImage,sourceUV(q));',`
 // Transport the photographed fold as skin. Below the live lip, return the
 // donor coordinate to the posed head before releasing the composite edge.
 float chinDepth=p.y-outer.y;
 float chinWeight=0.;
 if(externalLabialActive&&oralOpening>.01&&chinDepth>0.&&p.y<.718&&abs(p.x)<.63){
  float sourceY=-1e4;
  for(int k=0;k<20;k++){
   vec2 a=externalLabialSource[k],b=externalLabialSource[(k+1)%20];
   if(localPoint.x>=min(a.x,b.x)&&localPoint.x<=max(a.x,b.x)&&abs(a.x-b.x)>1e-7)
    sourceY=max(sourceY,externalNativeSourceY(localPoint.x,k));
  }
  if(sourceY< -100.)sourceY=externalBranch(p.x,false).y;
  float interval=max(.085,.69-outer.y);
  float delta=sourceY-(localPoint.y-chinDepth);
  // Fade back to the certified exterior map if the release would fold.
  float safe=smoothstep(0.,.035,interval-1.55*abs(delta));
  chinWeight=safe*smoothstep(.01,.06,oralOpening)*smoothstep(0.,.028,chinDepth);
  chinWeight*=1.-smoothstep(.38,.63,abs(p.x));
  float release=1.-smoothstep(0.,interval,chinDepth);
  q=mix(q,localPoint+vec2(0.,delta*release),.86*chinWeight);
 }
 vec4 photo=texture(restImage,sourceUV(q));`);
   once('color=combined*edge;',`
 edge+=(1.-edge)*chinWeight*(1.-smoothstep(.69,.718,chinFeatherY));
 if(edge<=0.)discard;
 color=combined*edge;`);
  }
  if(junction){
   once('uniform bool externalLabialActive;','uniform bool externalLabialActive;\nuniform float speechSpread;');
   once('vec4 photo=texture(restImage,sourceUV(q));',`
 vec4 photo=texture(restImage,sourceUV(q));
 if(externalLabialActive){
  float side=p.x<0.?-1.:1.;
  int corner=side>0.?10:0;
  vec2 tip=outerContour[corner],sourceTip=externalLabialSource[corner];
  float lateral=side*(p.x-tip.x),relativeY=p.y-tip.y;
  vec4 low=externalBranch(p.x,false),high=externalBranch(p.x,true);
  float opening=smoothstep(.025,.22,oralOpening);
  float chinDepth=p.y-low.z;
  float retraction=low.y-low.z;
  float contraction=side*(sourceTip.x-tip.x);
  float cheekRelease=smoothstep(.014,.107,length(vec2(max(0.,lateral),.45*relativeY)))*smoothstep(-.10,.025,lateral);
  float chinRelease=smoothstep(.021,.167,chinDepth)*(1.-smoothstep(.02,.122,lateral));
  float upperRelease=smoothstep(.022,.14,high.z-p.y)*smoothstep(.31,.57,abs(p.x));
  vec2 oldDonor=mix(q,localPoint,max(upperRelease,max(cheekRelease,chinRelease)));
  vec4 joined=texture(restImage,sourceUV(oldDonor));
  vec2 d=oldDonor-sourceTip;
  float repair=smoothstep(.019,.073,contraction)*smoothstep(.035,.20,oralOpening);
  repair*=1.-smoothstep(.022,.085,length(vec2(d.x,.85*d.y)));
  repair*=smoothstep(-.006,.019,lateral)*(1.-smoothstep(.15,.26,lateral));
  repair*=1.-smoothstep(.048,.14,abs(relativeY));
  if(repair>0.){
   vec2 donor=vec2(oldDonor.x+side*max(0.,.079-side*d.x),oldDonor.y);
   vec3 above=texture(restImage,sourceUV(donor-vec2(0.,.027))).rgb;
   vec3 below=texture(restImage,sourceUV(donor+vec2(0.,.027))).rgb;
   joined.rgb=mix(joined.rgb,mix(above,below,smoothstep(-.044,.044,relativeY)),repair);
  }
  // Only rounded openings expose closed-lip pixels in this patch. Keep the
  // existing cheek and chin transition for the remaining width range.
  float rounding=(1.-smoothstep(-.86,-.25,speechSpread))*opening;
  if(rounding<=0.)photo=joined;
  else{
  float chin=smoothstep(.005,.071,chinDepth)*(1.-smoothstep(-.013,.17,lateral));
  chin*=smoothstep(.042,.108,relativeY)*(1.-smoothstep(.35,.60,relativeY));
  chin*=smoothstep(.01,.068,retraction)*(1.-smoothstep(.13,.38,chinDepth));
  float cheek=smoothstep(-.012,.027,lateral)*(1.-smoothstep(.123,.28,lateral));
  cheek*=(1.-smoothstep(.048,.171,abs(relativeY)))*smoothstep(.014,.075,contraction);
  if(chin>0.){
   // The live lower lip can retract above the closed lip in the posed
   // photograph. Address skin past the source C1 at the same column.
   float sourceBottom=-1e5;
   for(int k=0;k<20;k++){
    float a=externalLabialSource[k].x,b=externalLabialSource[(k+1)%20].x;
    if(localPoint.x>=min(a,b)&&localPoint.x<=max(a,b)&&abs(a-b)>1e-7)
     sourceBottom=max(sourceBottom,externalNativeSourceY(localPoint.x,k));
   }
   float depth=localPoint.y-sourceBottom;
   float shift=max(0.,.145-depth)*(1.-smoothstep(-.03,.24,depth));
   shift*=mix(.84,1.02,smoothstep(.015,.14,contraction));
   vec2 skin=vec2(localPoint.x,localPoint.y+shift);
   vec3 local=texture(restImage,sourceUV(skin)).rgb;
   vec3 neighbour=texture(restImage,sourceUV(skin+vec2(side*.045,.045))).rgb;
   photo.rgb=mix(photo.rgb,mix(local,neighbour,.22),opening*chin);
  }
  if(cheek>0.){
   // Smooth the donor at the old corner's outward skin margin. This does
   // not paint the old closed vermilion onto the live left or right edge.
   float clearance=side*(sourceTip.x-localPoint.x)+.094;
   float shift=.5*(clearance+sqrt(clearance*clearance+.0016));
   vec3 skin=texture(restImage,sourceUV(vec2(localPoint.x+side*shift,localPoint.y))).rgb;
   photo.rgb=mix(photo.rgb,skin,opening*cheek);
  }
  if(localPoint.y<sourceTip.y-.10){
   float above=smoothstep(.02,.18,high.z-p.y)*smoothstep(.28,.57,abs(p.x));
   photo.rgb=mix(photo.rgb,texture(restImage,sourceUV(localPoint)).rgb,above);
  }
  photo=mix(joined,photo,rounding);
  }
 }`);
  }
  if(releaseClearance)source=withLowerLabialSkinBlend(source);
  const releaseUpperSkin=releaseClearance||transport===NATIVE_UPPER_SKIN_TRANSPORT;
  if(releaseUpperSkin){
   const lateralCall=releaseClearance?' donor=externalReleaseLateralSkin(p,donor,sourceCentre,length(p-targetEdge));\n':'';
   const clearanceCall=releaseClearance?' donor=externalReleaseSkinClearance(p,donor,upperMargin,length(p-targetEdge));\n':'';
   closest=upperSkinRelease+(releaseClearance?upperSkinClearance:'')+closest.replace('vec2 externalExteriorInverse(vec2 p){','vec2 externalExteriorInverse(vec2 p,float upperMargin){')
    .replace(' return externalReleaseAboveLip(p,donor,targetCentre,sourceCentre);\n}',
      lateralCall+' donor=externalReleaseUpperCorner(p,donor,upperMargin,length(p-targetEdge));\n'+clearanceCall+' return externalReleaseAboveLip(p,donor,targetCentre,sourceCentre);\n}');
  }
  if(releaseClearance)photographicHelpers=photographicHelpers.replace(' return p+weight*vec2(edge.x-p.x,edge.y-edge.z);',`
 vec2 donor=p+weight*vec2(edge.x-p.x,edge.y-edge.z);
 return externalReleaseSkinClearance(p,donor,upper.z-p.y,0.);
`);
  photographicHelpers=photographicHelpers.replace('vec2 externalLabialInverse(vec2 p){',closest+'\nvec2 externalLabialInverse(vec2 p){');
  const outside=usesNativeLocalSkin(transport)?`{
  vec2 donor=externalExteriorInverse(p);
  float left=outerContour[0].x,right=left;
  for(int k=1;k<20;k++){left=min(left,outerContour[k].x);right=max(right,outerContour[k].x);}
  float lateral=max(left-p.x,p.x-right);
  // Release horizontal skin transport beyond the silhouette so the mouth
  // patch does not bend the independent nasolabial fold.
  float release=smoothstep(.025,.13,lateral)*smoothstep(.36,.55,abs(p.x));
  return mix(donor,p,release);
 }`:`return externalExteriorInverse(p${releaseUpperSkin?',upper.z-p.y':''});`;
  photographicHelpers=photographicHelpers.replace(' float span=lower.z-upper.z,',` if(!externalLipDomain(p.x)||p.y<upper.z||p.y>lower.z)${outside}\n float span=lower.z-upper.z,`);

 }
 once('vec2 materialCageInverse(vec2 p){float x=', photographicHelpers.replace('uniform bool externalLabialActive;','')+'\nvec2 materialCageInverse(vec2 p){if(externalLabialActive)return externalLabialInverse(p);float x=');
 return source;
}
