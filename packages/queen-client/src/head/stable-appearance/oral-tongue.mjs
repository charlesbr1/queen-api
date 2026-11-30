/** A soft tongue surface from the existing photographed central oral tissue.
 * Its partial source silhouette is not a tongue outline: recover only its
 * tissue colour/detail and give it one continuous jaw-relative surface. */
const smooth=x=>{x=Math.max(0,Math.min(1,x));return x*x*(3-2*x);};
const median=a=>{a.sort((x,y)=>x-y);return a[Math.floor(a.length/2)];};
// Explicit procedural soft-tissue geometry; dimensions in the existing mouth
// chart. These are plausible model choices, not a measured tongue or palate.
export function oralSoftGeometry(opening){
 if(!Number.isFinite(opening))throw new TypeError('Finite soft-tissue articulation required');
 const gain=smooth((opening-.18)/.52);
 return [ .11, .21, .065, gain ];
}
export function oralTonguePlacement(bank,opening,width=0,tongueTip=0){
 if(!Number.isFinite(opening)||!Number.isFinite(width)||!Number.isFinite(tongueTip)||tongueTip<0||tongueTip>1)throw new TypeError('Finite tongue articulation required');
 const band=bank.version===2?bank.anchors?.[0]?.oralPartition?.cavityBand:null;
 if(!band||band.length!==2||!band.every(Number.isFinite)||band[1]<=band[0])return null;
 // Lip articulation is continuous and already follows the audio timeline.
 // Keep the front attachment fixed, and vary only the central dorsum/width.
 const gate=smooth((opening-.12)/.55),spread=smooth(width/.4),round=smooth(-width/.4);
 const articulation={lift:gate?gate*(.016*spread-.012*round):0,widthScale:1+gate*(.025*spread-.050*round),tip:tongueTip*smooth((opening-.06)/.20)};
 return {band:[...band],height:.100+.035*smooth((opening-.08)/.72),layer:4,articulation,geometry:oralSoftGeometry(opening)};
}
/** Clear only the photographed empty strip above the lower crowns. Keeping
 * that strip opaque would cut the tongue into disconnected coloured marks. */
export function clearTongueBackdrop(source){
 if(!(source instanceof Uint8Array)||source.length!==256*256*4)return {pixels:source,changedPixels:0};
 const top=new Int16Array(256);top.fill(-1);
 for(let x=52;x<204;x++)for(let y=128;y<256;y++){
  const k=(y*256+x)*4,a=source[k+3];if(a<128)continue;
  const r=source[k]*255/a,g=source[k+1]*255/a,b=source[k+2]*255/a;
  if(g>65&&b>50&&r<1.42*g){top[x]=y;break;}
 }
 const result=source.slice();let changedPixels=0;
 for(let x=55;x<201;x++){
  const valid=[];for(let j=x-3;j<=x+3;j++)if(top[j]>=0)valid.push(top[j]);
  if(valid.length<3)continue;
  // Follow each crown, with no opaque ramp extending into the empty gap.
  // The original enamel and its shaded first row stay untouched.
  const crown=top[x];if(crown<0)continue;const sx=-.65+x/255*1.3;
  const side=1-smooth((Math.abs(sx)-.32)/.04);
  for(let y=128;y<crown;y++){
   const k=(y*256+x)*4,gain=1-side*(1-smooth((y-(crown-1))));
   if(source[k+3]===0||gain===1)continue;
   for(let c=0;c<4;c++)result[k+c]=Math.round(source[k+c]*gain);
   changedPixels++;
  }
 }
 return {pixels:changedPixels?result:source,changedPixels};
}
/** The full-open upper photograph also contains a pink floor below the
 * teeth. Recede that duplicate tissue, bounded by each crown's lower edge. */
export function shadeUpperTongueRemnant(bank,source,edge,{protectedUpperTissueBoundary,protectedUpperLastColumn=-1}={}){
 if(!(source instanceof Uint8Array)||source.length!==256*256*4)return {pixels:source,changedPixels:0};
 const split=bank.anchors?.[0]?.oralPartition?.splitY;
 if(!Number.isFinite(split)||!Number.isFinite(bank.oralOrigin))return {pixels:source,changedPixels:0};
 const end=Math.min(255,Math.ceil(128+(split-bank.oralOrigin)/.65*127)+2);
 if(!(edge instanceof Int16Array)||edge.length!==256||!edge.every(v=>v===-1||(v>=128&&v<=255)))throw new TypeError('Measured upper tissue boundary required');
 const result=source.slice();let changedPixels=0;
 for(let x=35;x<221;x++){
  const valid=[];for(let j=x-2;j<=x+2;j++){const boundary=x<=protectedUpperLastColumn?protectedUpperTissueBoundary:edge;if(boundary[j]>=0)valid.push(boundary[j]);}
  if(valid.length<3)continue;
  const crown=Math.max(...valid);
  for(let y=crown+1;y<=end;y++){
   const k=(y*256+x)*4,a=source[k+3];if(a<1)continue;
   const r=source[k]*255/a,g=source[k+1]*255/a;
   const tissue=smooth((r/Math.max(g,1)-1.32)/.26)*(1-smooth((g-65)/35));
   const gain=1-.86*tissue*smooth((y-crown)/2);
   for(let c=0;c<3;c++)result[k+c]=Math.round(source[k+c]*gain);
   if(result[k]!==source[k])changedPixels++;
  }
 }
 return {pixels:changedPixels?result:source,changedPixels};
}
export function prepareOralTongue(bank,banks,upperTissueBoundary,options={}){
 const placement=oralTonguePlacement(bank,0),source=banks[4];
 if(!placement||!(source instanceof Uint8Array)||source.length!==256*256*4)return {banks,diagnostics:null};
 const band=placement.band,candidates=[];
 for(let y=128;y<256;y++)for(let x=0;x<256;x++){
  const sy=bank.oralOrigin+(y-128)/127*.65,sx=-.65+x/255*1.3;
  if(Math.abs(sx)>.32||sy<band[0]+.25*(band[1]-band[0])||sy>band[1])continue;
  const k=(y*256+x)*4,a=source[k+3];if(a<180)continue;
  const rgb=[source[k],source[k+1],source[k+2]].map(v=>v*255/a);
  if(rgb[0]<65||rgb[0]>190||rgb[0]<1.28*rgb[1]||rgb[0]<1.18*rgb[2])continue;
  candidates.push({x,y,rgb});
 }
 if(candidates.length<24)return {banks,diagnostics:null};
 const middle=median(candidates.map(p=>p.rgb[0]));
 const lit=candidates.filter(p=>p.rgb[0]>=middle);
 const tone=[0,1,2].map(c=>median(lit.map(p=>p.rgb[c])));
 const result=banks.slice(),tile=source.slice(),observed=new Set(candidates.map(p=>p.y*256+p.x));let changedPixels=0;
 for(let y=128;y<256;y++)for(let x=0;x<256;x++){
  const sy=bank.oralOrigin+(y-128)/127*.65,sx=-.65+x/255*1.3;
  if(Math.abs(sx)>.43||sy<band[0]-.012||sy>band[1]+.012)continue;
  const k=(y*256+x)*4;
  // Normalized convolution fills holes in the partial observation without
  // importing its ragged alpha edge. Its subdued photographic variation
  // remains under the rounded surface's lighting.
  const sums=[0,0,0],fine=[0,0,0];let mass=0,fineMass=0;
  for(const p of candidates){
   const dx=(x-p.x)/7,dy=(y-p.y)/3;if(Math.abs(dx)>3||Math.abs(dy)>3)continue;
   const weight=Math.exp(-.5*(dx*dx+dy*dy));mass+=weight;
   for(let c=0;c<3;c++)sums[c]+=p.rgb[c]*weight;
   const fx=(x-p.x)/1.15,fy=(y-p.y)/.85;
   if(Math.abs(fx)<3&&Math.abs(fy)<3){
    const fw=Math.exp(-.5*(fx*fx+fy*fy));fineMass+=fw;
    for(let c=0;c<3;c++)fine[c]+=p.rgb[c]*fw;
   }
  }
  const broad=sums.map((n,c)=>mass?n/mass:tone[c]);
  const luminance=c=>.30*c[0]+.59*c[1]+.11*c[2];
  const local=fine.map((n,c)=>fineMass?n/fineMass:broad[c]);
  // Recover luminance detail only, without importing transparent edges or
  // the source's colour fringes. Missing observations retain the smooth base.
  const residual=Math.max(-.10,Math.min(.10,.65*(luminance(local)-luminance(broad))/Math.max(24,luminance(broad))))*smooth(fineMass/1.5);
  if(options.photographicTissue){
   // Retain the donor's colour and photographed detail. Only holes in its
   // supported tissue are interpolated; enamel is never a tissue candidate.
   for(let c=0;c<3;c++)tile[k+c]=Math.round(observed.has(y*256+x)?source[k+c]*255/source[k+3]:local[c]);
  }else for(let c=0;c<3;c++)tile[k+c]=Math.round((.6*tone[c]+.4*broad[c])*(1+residual));
  tile[k+3]=255;changedPixels++;
 }
 result[4]=tile;
 const lower=bank.mandibularPlane?clearTongueBackdrop(banks[8]):{pixels:banks[8],changedPixels:0};result[8]=lower.pixels;
 const upper=shadeUpperTongueRemnant(bank,banks[5],upperTissueBoundary,options);result[5]=upper.pixels;
 return {banks:result,diagnostics:{kind:'native-tongue-surface-v3',surfaceDetail:options.photographicTissue?'photographic-tissue-detail-v1':'native-grain-filtered-relief-v1',sourceLayer:4,sourcePixels:candidates.length,changedPixels,lowerBackdropPixels:lower.changedPixels,upperTissuePixels:upper.changedPixels,tone}};
}
export const ORAL_TONGUE_UNIFORMS=`
uniform bool oralPhotographicTissue;uniform vec4 oralSoftGeometry;uniform float oralSpace;uniform bool oralTongue;uniform vec2 tongueBand;uniform float tongueHeight;uniform vec3 tongueShape;
`;
export const ORAL_TONGUE_GLSL=`
// Material-space detail: no time seed or screen-space random pattern.
float tongueHash(vec2 p){
 vec3 h=fract(vec3(p.xyx)*.1031);h+=dot(h,h.yzx+33.33);
 return fract((h.x+h.y)*h.z);
}
float tongueNoise(vec2 p){
 vec2 cell=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(tongueHash(cell),tongueHash(cell+vec2(1.,0.)),f.x),mix(tongueHash(cell+vec2(0.,1.)),tongueHash(cell+vec2(1.,1.)),f.x),f.y);
}
float tongueDetailVisibility(vec2 p){
 float footprint=max(length(dFdx(p)),length(dFdy(p)));
 return 1.-smoothstep(.65,1.5,footprint);
}
vec3 tongueSurfaceLight(vec3 tissue,float x,float v,float shade){
 if(oralPhotographicTissue)return tissue*shade;
 vec2 q=vec2(x*62.,v*9.);
 float visible=tongueDetailVisibility(q),fineVisible=tongueDetailVisibility(q*1.85);
 float grain=(tongueNoise(q)-.5)*visible;
 grain+=.35*(tongueNoise(q*1.85+vec2(17.,9.))-.5)*fineVisible;
 float relief=(tongueNoise(q+vec2(.20,.28))-tongueNoise(q-vec2(.20,.28)))*visible;
 float interior=smoothstep(.08,.40,v)*(1.-smoothstep(.28,.39,abs(x)));
 float response=1.+interior*(.18*grain+.15*relief);
 // Small broken highlights suggest moisture; never an opaque white speck.
 float glint=.024*pow(max(0.,relief*2.),2.);
 float sheen=.016*exp(-pow((x+.045)/.19,2.)-pow((v-.73)/.32,2.));
 return tissue*shade*response+vec3(1.,.88,.86)*(glint+sheen)*interior;
}
// Orthographic ray in the existing head chart. The depth axis is projected
// through exactly the same rotated oralDepthOffset as the photographed planes.
// Solve one ellipsoid surface; its hit also supplies the geometric normal.
vec4 softOralEllipsoid(vec2 point,vec3 centre,vec3 radius){
 vec3 origin=vec3(point+cavityRecess,0.);
 vec3 ray=vec3(-cavityRecess/.085,1.);
 vec3 oc=(origin-centre)/radius,d=ray/radius;
 float a=dot(d,d),b=dot(oc,d),c=dot(oc,oc)-1.;
 float closest=c-b*b/a,aa=max(.025,.75*fwidth(closest));
 float coverage=1.-smoothstep(-aa,aa,closest);
 float depth=(-b-sqrt(max(0.,b*b-a*c)))/a;
 coverage*=smoothstep(0.,.015,depth);
 return vec4(origin+depth*ray,coverage);
}
vec3 softOralNormal(vec3 hit,vec3 centre,vec3 radius){
 return normalize((hit-centre)/(radius*radius));
}
// Reuse the prepared native tone and bounded high-frequency luminance detail,
// as in prepareOralTongue. Coarse photographic shadow/striation is not geometry
// and must not become a black cut across a new continuous surface. Alpha stays
// exactly the prepared sample's alpha; dental/floor/skin materials are separate.
vec4 softOralTissue(vec2 uv){
 vec4 tissue=oralSample(uv,4);
 if(oralPhotographicTissue)return tissue;
 vec3 rgb=tissue.rgb/max(tissue.a,.00001);
 vec2 dx=vec2(1.3/255.,0.),dy=vec2(0.,.65/127.);
 vec3 broad=(oralSample(uv-dx,4).rgb+oralSample(uv+dx,4).rgb+oralSample(uv-dy,4).rgb+oralSample(uv+dy,4).rgb)*.25;
 vec3 luma=vec3(.30,.59,.11);
 float fine=clamp(.65*dot(rgb-broad,luma)/max(.10,dot(oralTissueTone,luma)),-.04,.04);
 tissue.rgb=oralTissueTone*(1.+fine)*tissue.a;
 return tissue;
}
// Interior upper half of a head-attached ellipsoid, viewed from inside the
// cavity. The rear ray hit exposes a vault rather than its thin front facade.
// Dimensions stay fixed as the mandible lowers; the existing dental planes
// occlude its entrance and the nearer tongue occludes its inferior portion.
vec4 palateMaterial(vec2 p,float start,float bottom,float seam,out float depth){
 float gain=oralSoftGeometry.w*oralRefinements.x;
 depth=1.;if(gain==0.)return vec4(0.);
 vec3 centre=vec3(0.,start+.090,oralSoftGeometry.y),radius=vec3(.31,.090,.140);
 vec3 origin=vec3(p+cavityRecess,0.),ray=vec3(-cavityRecess/.085,1.);
 vec3 oc=(origin-centre)/radius,d=ray/radius;
 float a=dot(d,d),b=dot(oc,d),c=dot(oc,oc)-1.;
 float closest=c-b*b/a,aa=max(.025,.75*fwidth(closest));
 float coverage=1.-smoothstep(-aa,aa,closest);
 depth=(-b+sqrt(max(0.,b*b-a*c)))/a;
 vec3 hit=origin+depth*ray;
 coverage*=smoothstep(0.,.015,depth);
 // Smoothly end below the lateral vault; no drawn horizontal contour.
 coverage*=1.-smoothstep(centre.y-.025,centre.y,hit.y);
 vec3 normal=-softOralNormal(hit,centre,radius),light=normalize(vec3(-.20,.45,-1.));
 float diffuse=.45+.55*max(0.,dot(normal,light));
 vec4 tissue=softOralTissue(vec2(hit.x,mix(tongueBand.x,tongueBand.y,.38)));
 tissue.rgb*=.72*diffuse;
 return tissue*coverage*gain;
}
// The attached dorsum already has its own head-chart depth projection.
// Solve the same two bounded inverse steps to place it against the palate;
// .085 is the existing oral plane projection depth, not a new shape parameter.
vec4 tongueMaterial(vec2 p,float bottom,float seam);
vec4 softTongueMaterial(vec2 p,float start,float bottom,float seam,out float depth){
 vec2 nativePoint=p,projected=p;float rear=0.;
 for(int i=0;i<2;i++){
  rear=1.-smoothstep(0.,1.,(projected.y-(bottom+.040-tongueHeight))/max(tongueHeight,.001));
  projected=nativePoint-oralSpace*.45*rear*rear*cavityRecess;
 }
 depth=.085*(1.+oralSpace*.45*rear*rear);
 return tongueMaterial(p,bottom,seam);
}

vec4 tongueMaterial(vec2 p,float bottom,float seam){
 // Vary depth along the dorsum while keeping its anterior attachment fixed.
 // Invert the extra projection in two bounded iterations, in the head chart.
 vec2 nativePoint=p;
 for(int i=0;i<2;i++){
  float rear=1.-smoothstep(0.,1.,(p.y-(bottom+.040-tongueHeight))/max(tongueHeight,.001));
  p=nativePoint-oralSpace*.45*rear*rear*cavityRecess;
 }
 float x=(p.x-.5*oralLowerHeadX)/tongueShape.y,nx=x/.39;
 bottom+=.040;
 float dome=sqrt(max(0.,1.-nx*nx)),height=(tongueHeight+tongueShape.x*exp(-3.*nx*nx)+.075*tongueShape.z*exp(-pow(x/.17,4.)))*dome;
 // Extend only the rear silhouette. The lower attachment and photographed
 // grain coordinates remain fixed, so the new fade cannot slide the surface.
 float reliefGain=oralRefinements.y*smoothstep(.18,.70,oralOpening);
 float originalTop=bottom-height;
 float backLift=(.014+.032*oralSpace)*dome*smoothstep(.12,.70,oralOpening)+reliefGain*tongueRearRelief(x);
 float top=originalTop-backLift,feather=max(seam,.020+.028*oralSpace);
 float v=clamp((p.y-originalTop)/max(height,.001),0.,1.);
 float rearV=clamp((p.y-top)/max(height+backLift,.001),0.,1.);
 vec4 tissue=oralSample(vec2(x,mix(tongueBand.x,tongueBand.y,v)),4);
 float support=smoothstep(top-feather,top+feather,p.y)*(1.-smoothstep(.35,.40,abs(x)));
 // Shade the back and sides; a restrained central groove avoids a flat strip.
 float shade=(.22+.78*smoothstep(0.,.70,rearV))*(1.-.22*nx*nx);
 shade*=1.-.085*exp(-x*x/.0008)*smoothstep(.05,.45,v);
 shade*=mix(1.,tongueVolumeLight(x,v),reliefGain);
 // Broad lateral contact, without a straight band across the dorsum.
 shade*=1.-.055*oralSpace*exp(-pow((abs(x)-.24)/.11,2.))*(1.-smoothstep(.15,.65,rearV));
 return vec4(tongueSurfaceLight(tissue.rgb,x,v,shade),tissue.a)*support;
}
`;
