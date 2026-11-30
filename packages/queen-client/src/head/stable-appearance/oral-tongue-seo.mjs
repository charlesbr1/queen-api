export const ORAL_TONGUE_SEO_GLSL = `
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
uniform bool privatePalatalJunctionEnabled;
// Source-bound corrected V7 opaque enamel margin with subtexel material transition after intact opaque enamel core.
float privateIncisalSourceEdge(float x){
 const float edge[256]=float[256](-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,171.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,156.,157.,157.,157.,157.,157.,158.,159.,159.,159.,159.,159.,159.,159.,161.,162.,162.,163.,162.,163.,163.,163.,163.,163.,159.,162.,163.,164.,165.,166.,166.,167.,167.,167.,168.,168.,168.,168.,168.,169.,169.,169.,169.,169.,169.,169.,169.,169.,169.,169.,168.,168.,168.,168.,168.,168.,168.,167.,167.,166.,165.,164.,162.,164.,165.,166.,167.,167.,167.,167.,167.,167.,167.,167.,167.,167.,167.,167.,167.,167.,167.,167.,167.,167.,167.,167.,167.,167.,167.,167.,167.,167.,167.,167.,166.,166.,166.,165.,165.,164.,163.,162.,164.,164.,164.,164.,164.,164.,163.,163.,162.,162.,161.,161.,161.,161.,161.,161.,160.,160.,158.,159.,159.,159.,159.,158.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.,-1.);
 float col=clamp((x+.65)/1.3*255.,0.,255.);
 int left=int(floor(col)),right=min(255,left+1);
 if(edge[left]<128.||edge[right]<128.)return -1.;
 float t=fract(col); // Match the native bilinear column chart.
 return oralOrigin+(mix(edge[left],edge[right],t)+.15-128.)*.65/127.;
}


// Two source-observed lateral cavity supports, below the native enamel/AA.
// Positive weights imply all four bilinear source taps lie in the recorded
// non-enamel rectangles: left cols57..62 rows159..174; right184..191 rows162..174.
// This changes only permission to uncover the existing roof, never source texels.
// Source-observed cavity contour, below native enamel/AA and before tissue rims.
// Bounds are inclusive native texel indices, not RGB predicates or screen pixels.
// Array bounds are tested before indexing. Central incisal LUT stays unchanged.
bool privateLateralVoidTexel(ivec2 t){
 if(t.x>=48&&t.x<=63){
  const int top[16]=int[16](163,162,162,161,160,160,159,159,159,159,159,159,159,159,159,159);
  return t.y>=top[t.x-48]&&t.y<=174;
 }
 if(t.x>=184&&t.x<=204){
  const int top[21]=int[21](160,160,160,160,160,160,160,160,161,161,161,161,161,163,163,163,165,165,165,168,168);
  const int bottom[21]=int[21](174,174,174,174,174,174,174,174,174,174,174,173,173,171,170,170,170,170,170,170,170);
  return t.y>=top[t.x-184]&&t.y<=bottom[t.x-184];
 }
 return false;
}
// Retain the V6 enamel/AA and tissue classifications. At a mixed edge,
// remove only the already-classified cavity's premultiplied contribution;
// the other bilinear taps keep their complete V6 contribution. Layer 5 is
// the unchanged prepared upper photograph, not straight-alpha PNG data.
vec4 privateRightCavityContribution(vec2 point){
 if(point.x<-.65||point.x>.65||point.y<oralOrigin||point.y>oralOrigin+.65)return vec4(0.);
 vec2 texel=vec2((point.x+.65)/1.3*255.,128.+(point.y-oralOrigin)/.65*127.);
 ivec2 base=ivec2(floor(texel));vec2 f=fract(texel);
 vec4 cavity=vec4(0.);
 for(int y=0;y<2;y++)for(int x=0;x<2;x++){
  ivec2 t=base+ivec2(x,y);
  if(t.x>=184&&t.x<=204&&privateLateralVoidTexel(t)){
   float weight=(x==0?1.-f.x:f.x)*(y==0?1.-f.y:f.y);
   cavity+=texelFetch(tiles,ivec3(t,5),0)*weight;
  }
 }
 return cavity;
}

float privateLateralVoidCore(ivec2 t){
 // A one-texel halo is zero wherever any neighboring source texel is outside
 // the classified cavity. Together with the four-tap guard below this keeps
 // bilinear weight zero at every existing component boundary, including steps.
 for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
  if(!privateLateralVoidTexel(t+ivec2(x,y)))return 0.;
 }
 return 1.;
}
float privateLateralContourSupport(vec2 texel){
 ivec2 p=ivec2(floor(texel));vec2 f=fract(texel);
 // All native source taps must themselves be cavity, before any new release.
 if(!privateLateralVoidTexel(p)||!privateLateralVoidTexel(p+ivec2(1,0))||!privateLateralVoidTexel(p+ivec2(0,1))||!privateLateralVoidTexel(p+ivec2(1,1)))return 0.;
 return mix(mix(privateLateralVoidCore(p),privateLateralVoidCore(p+ivec2(1,0)),f.x),mix(privateLateralVoidCore(p+ivec2(0,1)),privateLateralVoidCore(p+ivec2(1,1)),f.x),f.y);
}
float privateLateralSourceSupport(vec2 p){
 vec2 texel=vec2((p.x+.65)/1.3*255.,128.+(p.y-oralOrigin)/.65*127.);
 float left=smoothstep(57.,59.,texel.x)*(1.-smoothstep(60.,62.,texel.x));
 left*=smoothstep(159.,161.,texel.y)*(1.-smoothstep(172.,174.,texel.y));
 float right=smoothstep(184.,186.,texel.x)*(1.-smoothstep(189.,191.,texel.x));
 right*=smoothstep(162.,164.,texel.y)*(1.-smoothstep(172.,174.,texel.y));
 return max(max(left,right),privateLateralContourSupport(texel));
}

vec4 palateMaterial(vec2 p,float start,float bottom,float seam,out float depth){
 float gain=oralSoftGeometry.w*oralRefinements.x;
 depth=1.;if(gain==0.)return vec4(0.);
 // Head-fixed, open-front ellipsoidal vault. The rear footprint is curved;
 // its anterior cross-section continues behind the native enamel and lip.
 vec3 centre=vec3(0.,start,oralSoftGeometry.y),radius=vec3(.357,.090,.140);
 vec3 origin=vec3(p+cavityRecess,0.),ray=vec3(-cavityRecess/.085,1.);
 vec3 oc=(origin-centre)/radius,d=ray/radius;
 float a=dot(d,d),b=dot(oc,d),c=dot(oc,oc)-1.;
 float rearClosest=c-b*b/a,rearDepth=(-b+sqrt(max(0.,b*b-a*c)))/a;
 vec2 frontOC=oc.xz,frontRay=d.xz;
 float fa=dot(frontRay,frontRay),fb=dot(frontOC,frontRay),fc=dot(frontOC,frontOC)-1.;
 float frontClosest=fc-fb*fb/fa,frontDepth=(-fb+sqrt(max(0.,fb*fb-fa*fc)))/fa;
 vec3 frontHit=origin+frontDepth*ray;
 bool anterior=frontHit.y<start;
 depth=anterior?frontDepth:rearDepth;
 vec3 hit=origin+depth*ray;
 float closest=anterior?frontClosest:rearClosest;
 float aa=max(.025,.75*fwidth(closest));
 float coverage=(1.-smoothstep(-aa,aa,closest))*smoothstep(0.,.015,depth);
 vec3 surfaceHit=vec3(hit.x,anterior?start:hit.y,hit.z);
 vec3 normal=-softOralNormal(surfaceHit,centre,radius),light=normalize(vec3(-.20,.45,-1.));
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
 float dome=sqrt(max(0.,1.-nx*nx)),height=(tongueHeight+tongueShape.x*exp(-3.*nx*nx))*dome;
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
