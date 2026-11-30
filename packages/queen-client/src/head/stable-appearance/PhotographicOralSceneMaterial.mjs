import {compileUpperArcadeProjection} from './upper-arcade-material.mjs';
import {validatePhotographicOralScene,canonicalUpperObservation,canonicalLowerObservation,usesLegacyUpperProjection} from './photographic-oral-scene.mjs';
import {upperDentalTargetPoint} from './upper-dentition.mjs';
import {packPhotographicOralAtlas} from './photographic-oral-atlas.mjs';
import {compileOralAnatomicalOwnership} from './observed-oral-ownership.mjs';
import {packedOralCavityEdges} from './oral-ownership-shader.mjs';
import {uploadPortraitColor} from './makeup-texture.mjs';

export const ORAL_SCENE_UNIFORMS = [
 'oralSceneEnabled','oralSceneAtlas','oralSceneAtlasSize','oralSceneTexels[0]','oralSceneCount',
 'oralSceneCurves','oralSceneCurveRows[0]','oralSceneBounds[0]',
 'oralSceneStride','oralSceneBuccalCounts[0]','oralSceneDomains[0]','oralSceneShifts[0]','oralSceneWeights','oralSceneTongues','oralSceneIncisals[0]','oralSceneSupports[0]',
 'oralCanonicalOffset','oralCanonicalSoftTexels','oralCanonicalLowerOffset','lowerDentalX','lowerDentalY','lowerDentalKnots[0]',
];

/** Native RGBA observations have their own sizes. No closed lip slot or common square atlas is required. */
export class PhotographicOralSceneMaterial {
 #gl; #scene; #upperProjection=null; #upperFrame=null; #ownership=null; #atlas=null; #layout; #curves=null; #canonicalFrame=null; #bytes=0;
 constructor(gl,scene,pixels,{deferErrorCheck=false}={}){
  validatePhotographicOralScene(scene);
  if(!(pixels instanceof Map)&&!Array.isArray(pixels))throw new TypeError('Decoded oral image resources required');
  this.#gl=gl;this.#scene=scene;this.#upperProjection=usesLegacyUpperProjection(scene)?compileUpperArcadeProjection(scene):null;
  const cavityEdges=packedOralCavityEdges(scene);
  const width=Math.max(
   ...scene.observations.map(o=>o.wholeUpperArcade?.lowerBoundary.length??(o.boundary?Math.max(o.boundary.upper.length,o.boundary.lower.length):(o.partition?.upper.length??0))),
   ...(cavityEdges?Array.from(cavityEdges.values(),points=>points.length):[]),
  );
  const curveBytes=width*scene.observations.length*16;
  if(gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS)<12)throw new RangeError('Observed oral scene needs twelve texture units');
  const {atlas,ownership}=this.#prepareAtlas(pixels,Math.min(32768,gl.getParameter(gl.MAX_TEXTURE_SIZE)),65*1024*1024-curveBytes);
  this.#ownership=ownership;
  try{
    this.#atlas=gl.createTexture();if(!this.#atlas)throw new Error('Oral observation texture allocation failed');
    gl.activeTexture(gl.TEXTURE10);gl.bindTexture(gl.TEXTURE_2D,this.#atlas);
    for(const[key,value] of [[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,key,value);
    this.#bytes+=uploadPortraitColor(gl,this.#atlas,()=>{
     gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA8,atlas.width,atlas.height);
     gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,atlas.width,atlas.height,gl.RGBA,gl.UNSIGNED_BYTE,atlas.pixels);
    },atlas.pixels.byteLength);
    // CPU delivery storage is no longer needed after synchronous upload.
    this.#layout={width:atlas.width,height:atlas.height,slots:atlas.slots};
   const data=new Float32Array(width*scene.observations.length*4);
   for(const observation of scene.observations){const row=observation.texture.imageRef,p=observation.partition;if(observation.wholeUpperArcade){observation.wholeUpperArcade.lowerBoundary.forEach((p,x)=>data.set([...p,0,1],(row*width+x)*4));continue;}if(observation.role==='support')continue;if(observation.boundary){const b=observation.boundary;for(let x=0;x<Math.max(b.upper.length,b.lower.length);x++)data.set([...b.upper[Math.min(x,b.upper.length-1)],...b.lower[Math.min(x,b.lower.length-1)]],(row*width+x)*4);}else for(let x=0;x<p.upper.length;x++)data.set([p.upper[x][1],p.lower[x][1],0,1],(row*width+x)*4);}
   // Articulated rows use XY for the base partition. Keep the measured
   // cavity edge in ZW, without changing the buccal or dental rows.
   if(cavityEdges)for(const {id,texture:{imageRef}}of scene.observations){
    cavityEdges.get(id)?.forEach((p,x)=>data.set(p,(imageRef*width+x)*4+2));
   }
   this.#curves=gl.createTexture();if(!this.#curves)throw new Error('Observed oral partition allocation failed');
   gl.activeTexture(gl.TEXTURE10+1);gl.bindTexture(gl.TEXTURE_2D,this.#curves);
   for(const[key,value]of[[gl.TEXTURE_MIN_FILTER,gl.NEAREST],[gl.TEXTURE_MAG_FILTER,gl.NEAREST],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,key,value);
   gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA32F,width,scene.observations.length);
   gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,width,scene.observations.length,gl.RGBA,gl.FLOAT,data);
   this.#bytes+=data.byteLength;
   if(!deferErrorCheck){
    const error=gl.getError();if(error!==gl.NO_ERROR)throw new Error('Observed oral texture allocation error '+error);
   }
  }catch(error){this.dispose();throw error;}
 }
 #prepareAtlas(pixels,maxSize,maxBytes){
  const scene=this.#scene,ownership=compileOralAnatomicalOwnership(scene,pixels);
  const observations=ownership?[...scene.observations,...ownership.extraObservations]:scene.observations;
  const materials=ownership?new Map([...(pixels instanceof Map?pixels:pixels.map((v,i)=>[i,v])),...ownership.extraPixels]):pixels;
  const atlas=packPhotographicOralAtlas(observations,materials,maxSize,maxBytes,this.#gl.colorBlockSize);
  ownership?.extraPixels.clear();
  return {atlas,ownership};
 }
 updateMakeup(pixels){
  const gl=this.#gl,{width,height}=this.#layout;
  const {atlas,ownership}=this.#prepareAtlas(pixels,Math.min(32768,gl.getParameter(gl.MAX_TEXTURE_SIZE)),width*height*4);
  if(atlas.width!==width||atlas.height!==height)throw new Error('Oral makeup changed the texture layout');
  gl.activeTexture(gl.TEXTURE10);gl.bindTexture(gl.TEXTURE_2D,this.#atlas);
  gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,atlas.pixels);
  this.#layout={width,height,slots:atlas.slots};this.#ownership=ownership;
 }
 get upperProjectionFrame(){return this.#upperFrame;}
 get gpuTextureBytes(){return this.#bytes;}
 apply(uniforms,frame,upperArch=null,lowerArch=null){
  const gl=this.#gl,u=uniforms;gl.uniform1i(u.oralSceneEnabled,frame?1:0);
  // Sampler types must never alias the lip array's unit, including a first
  // closed-mouth draw where the oral branch is disabled dynamically.
  gl.activeTexture(gl.TEXTURE10);gl.bindTexture(gl.TEXTURE_2D,this.#atlas);gl.uniform1i(u.oralSceneAtlas,10);
  gl.activeTexture(gl.TEXTURE10+1);gl.bindTexture(gl.TEXTURE_2D,this.#curves);gl.uniform1i(u.oralSceneCurves,11);
  if(this.#ownership?.mobileLabial.size)gl.uniform4fv(u['oralMobileTexels[0]'],[...this.#ownership.mobileLabial.values()].flatMap(r=>{const s=this.#layout.slots.get(r.atlasId);return[s.x,s.y,s.width,s.height];}));
  this.#upperFrame=this.#upperProjection?.sample(frame)??null;
  if(!frame)return;
  const owner=canonicalUpperObservation(this.#scene);this.#canonicalFrame=null;
  if(owner){
   if(!upperArch)throw new RangeError('Canonical upper photograph requires the existing rigid maxillary projection');
   const front=this.#scene.views.find(v=>v.pose[0]===0&&v.pose[1]===0),offset=owner.registration.map((x,i)=>x-front.upperAttachment[i]);
   const forward=p=>upperDentalTargetPoint(upperArch,p.map((x,i)=>x-offset[i]));
   const contacts=owner.wholeUpperArcade.contactPoints.map(forward);
   this.#canonicalFrame={owner,offset,contacts};
   gl.uniform2fv(u.oralCanonicalOffset,offset);
   const soft=this.#scene.anatomicalOwnership.softExclusions.find(r=>r.observation===owner.id);
   if(soft){const slot=this.#layout.slots.get(soft.softObservation);gl.uniform4fv(u.oralCanonicalSoftTexels,[slot.x,slot.y,slot.width,slot.height]);}
  }
  const lowerOwner=canonicalLowerObservation(this.#scene);
  if(lowerOwner){
   if(!lowerArch||frame.lowerPlateOwner!==lowerOwner.id)throw new RangeError('Canonical lower photograph requires its rigid mandibular projection');
   gl.uniform2fv(u.oralCanonicalLowerOffset,lowerOwner.registration.lower);
   gl.uniform3fv(u.lowerDentalX,lowerArch.x);
   gl.uniform3fv(u.lowerDentalY,lowerArch.y);
   gl.uniform3fv(u['lowerDentalKnots[0]'],lowerArch.knots);
  }
  const contributions=frame.contributions??[{weight:1,frame}],rows=[],stride=this.#scene.kind==='photographic-oral-scene-v3'?6:5;
  if(contributions.length<1||contributions.length>3)throw new RangeError('Invalid oral view blend');
  const blend=new Float32Array(3),tongues=new Float32Array(3),incisals=new Float32Array(10),supports=new Float32Array(6),buccalCounts=new Float32Array(6);
  contributions.forEach((c,j)=>{blend[j]=c.weight;tongues[j]=c.frame.tissueWeight;
   const declaredOwner=c.frame.support?.upper?.observation.wholeUpperArcade?c.frame.support.upper.observation.id:undefined;
   if(c.frame.upperPlateOwner!==declaredOwner)throw new RangeError('Whole upper arcade frame ownership differs from its source');
   for(const r of [c.frame.canonical,...c.frame.tissues]){if(this.#scene.observations[r.observation.texture.imageRef]!==r.observation)throw new RangeError('Oral frame does not belong to these observations');rows.push(r);}
   for(const [i,plate]of['upper','lower'].entries()){const p=c.frame.support?.[plate];if(p&&this.#scene.observations[p.observation.texture.imageRef]!==p.observation)throw new RangeError('Support frame does not belong to these observations');supports[j*2+i]=p?(p.observation.wholeUpperArcade?2:1):0;rows.push(p??c.frame.canonical);}
   if(stride===6){const p=c.frame.buccal;if(!p||this.#scene.observations[p.observation.texture.imageRef]!==p.observation)throw new RangeError('Buccal frame does not belong to these observations');rows.push(p);buccalCounts.set([p.observation.boundary.upper.length,p.observation.boundary.lower.length],j*2);}
   const owner=c.frame.upperPlateOwner?c.frame.support.upper:null,contacts=owner?.observation.wholeUpperArcade.contactPoints??c.frame.canonical.observation.upperEdgePoints,shift=owner?.shift??c.frame.canonical.upperShift;
   contacts.forEach((p,k)=>{for(let i=0;i<2;i++)incisals[k*2+i]+=c.weight*(this.#canonicalFrame?this.#canonicalFrame.contacts[k][i]:this.#upperFrame?this.#upperFrame[j].contacts[k][i]:p[i]+shift[i]);});
  });
  while(rows.length<18)rows.push(rows[0]);
  gl.uniform1i(u.oralSceneCount,contributions.length);gl.uniform1i(u.oralSceneStride,stride);gl.uniform2fv(u['oralSceneBuccalCounts[0]'],buccalCounts);gl.uniform3fv(u.oralSceneWeights,blend);gl.uniform3fv(u.oralSceneTongues,tongues);
  gl.uniform2fv(u['oralSceneSupports[0]'],supports);
  gl.uniform2f(u.oralSceneAtlasSize,this.#layout.width,this.#layout.height);
  gl.uniform4fv(u['oralSceneTexels[0]'],rows.flatMap(r=>{const s=this.#layout.slots.get(r.observation.id);return[s.x,s.y,s.width,s.height];}));
  gl.uniform1iv(u['oralSceneCurveRows[0]'],rows.map(r=>r.observation.texture.imageRef));
  gl.uniform4fv(u['oralSceneBounds[0]'],rows.flatMap(r=>r.observation.texture.bounds));
  gl.uniform3fv(u['oralSceneDomains[0]'],rows.flatMap(r=>{const c=r.observation.wholeUpperArcade?.lowerBoundary??r.observation.partition?.upper??r.observation.boundary?.upper;return c?[c[0][0],c.at(-1)[0],c.length]:[0,0,0];}));
  gl.uniform4fv(u['oralSceneShifts[0]'],rows.flatMap(r=>r.shift?[...r.shift,0,0]:r.upperShift?[...r.upperShift,...r.lowerShift]:[0,0,0,0]));
  gl.uniform2fv(u['oralSceneIncisals[0]'],incisals);
  if(this.#upperFrame){const fields=new Float32Array(9),context=new Float32Array(3);this.#upperFrame.forEach((f,i)=>{fields.set([f.targetDatum[0],f.deltaSlope,f.deltaCurvature],i*3);context[i]=f.sameNativeContext?1:0;});gl.uniform3fv(u['oralUpperFields[0]'],fields);gl.uniform3fv(u.oralUpperSameNativeContext,context);}
 }
 dispose(){if(!this.#gl)return;this.#gl.deleteTexture(this.#atlas);this.#gl.deleteTexture(this.#curves);this.#atlas=null;this.#layout=null;this.#curves=null;this.#bytes=0;this.#gl=null;}
}

export function photographicOralSceneDiagnostics(frame){
 return frame?{...(frame.anatomicalOwnership?{anatomicalOwnership:{kind:frame.anatomicalOwnership.kind,evidenceSha256:frame.anatomicalOwnership.evidenceSha256,lowerOwners:frame.anatomicalOwnership.lowerArcades.map(r=>r.observation),cavityDomains:frame.anatomicalOwnership.cavityDomains.map(r=>r.observation),mobileLabialSources:frame.anatomicalOwnership.mobileLabial.map(r=>r.observation),softExclusions:frame.anatomicalOwnership.softExclusions.map(r=>[r.observation,r.softObservation]),sourceRGBChanged:false,sourceAlphaIncreased:false}}:{}),...(frame.closedOriginRegistration?{closedOriginRegistration:frame.closedOriginRegistration}:{}),kind:frame.kind,viewIndex:frame.viewIndex,canonical:frame.canonical.observation.id,
  tissues:frame.tissues.map(t=>t.observation.id),upperAttachment:frame.upperAttachment,
  lowerAttachment:frame.lowerAttachment,...(frame.lowerLipRegistration?{lowerLipRegistration:frame.lowerLipRegistration}:{}),shifts:[frame.canonical,...frame.tissues].map(p=>[...p.upperShift,...p.lowerShift]),
  tissueWeight:frame.tissueWeight,...(frame.upperPlateOwner?{upperPlateOwner:frame.upperPlateOwner,upperPlatePolicy:'exclusive-photograph-native-boundary-native-contacts'}:{}),support:frame.support?Object.fromEntries(Object.entries(frame.support).map(([plate,p])=>[plate,p?{observation:p.observation.id,shift:p.shift}:null])):null,viewSelection:frame.viewSelection??null,contributions:frame.contributions?.map(c=>({weight:c.weight,viewIndex:c.frame.viewIndex,canonical:c.frame.canonical.observation.id,...(c.frame.upperPlateOwner?{upperPlateOwner:c.frame.upperPlateOwner}:{}),upperAttachment:c.frame.upperAttachment,lowerAttachment:c.frame.lowerAttachment,support:c.frame.support?Object.fromEntries(Object.entries(c.frame.support).map(([plate,p])=>[plate,p?{observation:p.observation.id,shift:p.shift}:null])):null})),buccal:frame.buccal?{observation:frame.buccal.observation.id,transport:'positive-aperture-source-chart',nativeAlphaNeverIncreased:true,rigidDentalAttachmentChanged:false}:null,coverageMode:'geometric-aperture',qualityAccepted:false}:null;
}

export const ORAL_SCENE_GLSL=`
uniform bool oralSceneEnabled;uniform int oralSceneStride;uniform vec2 oralSceneBuccalCounts[3];
uniform sampler2D oralSceneAtlas;uniform sampler2D oralSceneCurves;uniform vec2 oralSceneAtlasSize;uniform int oralSceneCount;uniform int oralSceneCurveRows[18];
uniform vec4 oralSceneBounds[18];uniform vec3 oralSceneDomains[18];uniform vec4 oralSceneShifts[18];uniform vec4 oralSceneTexels[18];uniform vec3 oralSceneWeights;uniform vec3 oralSceneTongues;uniform vec2 oralSceneIncisals[5];uniform vec2 oralSceneSupports[3];
bool oralSceneCurve(int row,float x,out vec2 cuts){vec3 d=oralSceneDomains[row];if(x<d.x||x>d.y){cuts=vec2(0.);return false;}float q=(x-d.x)/(d.y-d.x)*(d.z-1.);int a=min(int(d.z)-2,int(floor(q)));cuts=mix(texelFetch(oralSceneCurves,ivec2(a,oralSceneCurveRows[row]),0).xy,texelFetch(oralSceneCurves,ivec2(a+1,oralSceneCurveRows[row]),0).xy,q-float(a));return true;}
vec4 oralScenePhoto(int row,vec2 p){vec4 b=oralSceneBounds[row];if(any(lessThan(p,b.xy))||any(greaterThan(p,b.zw)))return vec4(0.);vec4 tile=oralSceneTexels[row];vec2 uv=clamp((p-b.xy)/(b.zw-b.xy),.5/tile.zw,1.-.5/tile.zw);return texture(oralSceneAtlas,(tile.xy+uv*tile.zw)/oralSceneAtlasSize);}
vec4 oralSceneTissue(int row,vec2 p,float t){float x=p.x-mix(oralSceneShifts[row].x,oralSceneShifts[row].z,t);vec2 cuts;if(!oralSceneCurve(row,x,cuts)||cuts.y<=cuts.x)return vec4(0.);return oralScenePhoto(row,vec2(x,mix(cuts.x,cuts.y,t)));}
vec4 oralSceneIndependentSupport(int view,vec2 p){int row=view*oralSceneStride;vec4 upper=vec4(0.),lower=vec4(0.);if(oralSceneSupports[view].x>0.)upper=oralScenePhoto(row+3,p-oralSceneShifts[row+3].xy);if(oralSceneSupports[view].y>0.)lower=oralScenePhoto(row+4,p-oralSceneShifts[row+4].xy);return upper+lower*(1.-upper.a);}
bool oralSceneUpperCut(int row,float x,out float cut){vec3 domain=oralSceneDomains[row];if(x<domain.x||x>domain.y){cut=0.;return false;}vec2 prior=texelFetch(oralSceneCurves,ivec2(0,oralSceneCurveRows[row]),0).xy;for(int k=1;k<128;k++){if(k>=int(domain.z))break;vec2 next=texelFetch(oralSceneCurves,ivec2(k,oralSceneCurveRows[row]),0).xy;if(x<=next.x){cut=mix(prior.y,next.y,(x-prior.x)/(next.x-prior.x));return true;}prior=next;}cut=prior.y;return true;}
vec4 oralSceneView(int view,vec2 p){int row=view*oralSceneStride;vec4 shifts=oralSceneShifts[row];vec2 up=p-shifts.xy,lo=p-shifts.zw,a,b;bool whole=oralSceneSupports[view].x>1.5;float ownerCut=0.;bool upperValid=whole?oralSceneUpperCut(row+3,p.x-oralSceneShifts[row+3].x,ownerCut):oralSceneCurve(row,up.x,a);if(!upperValid||!oralSceneCurve(row,lo.x,b))return oralSceneIndependentSupport(view,p);vec2 cuts=vec2(whole?ownerCut+oralSceneShifts[row+3].y:a.x+shifts.y,b.y+shifts.w);float aa=max(.5*fwidth(p.y),.0001),uw=1.-smoothstep(cuts.x-aa,cuts.x+aa,p.y),lw=smoothstep(cuts.y-aa,cuts.y+aa,p.y);vec4 upperPhoto=oralScenePhoto(row,up),lowerPhoto=oralScenePhoto(row,lo);if(whole)upperPhoto=oralScenePhoto(row+3,p-oralSceneShifts[row+3].xy);else if(oralSceneSupports[view].x>0.)upperPhoto+=(1.-upperPhoto.a)*oralScenePhoto(row+3,p-oralSceneShifts[row+3].xy);if(oralSceneSupports[view].y>0.)lowerPhoto+=(1.-lowerPhoto.a)*oralScenePhoto(row+4,p-oralSceneShifts[row+4].xy);vec4 upper=upperPhoto*uw,lower=lowerPhoto*lw;if(cuts.y<=cuts.x)return upper+lower*(1.-upper.a);float t=clamp((p.y-cuts.x)/(cuts.y-cuts.x),0.,1.);vec4 normal=oralSceneTissue(row+1,p,t);float weight=oralSceneTongues[view];vec4 tissue=weight>0.?mix(normal,oralSceneTissue(row+2,p,t),weight):normal;return upper+lower*(1.-uw)+tissue*(1.-uw)*(1.-lw);}
float oralSceneBuccalEdge(int row,float x,int count,bool lower){vec4 a=texelFetch(oralSceneCurves,ivec2(0,oralSceneCurveRows[row]),0);vec2 prior=lower?a.zw:a.xy;for(int k=1;k<33;k++){if(k>=count)break;vec4 t=texelFetch(oralSceneCurves,ivec2(k,oralSceneCurveRows[row]),0);vec2 next=lower?t.zw:t.xy;if(x<=next.x)return mix(prior.y,next.y,(x-prior.x)/(next.x-prior.x));prior=next;}return prior.y;}
vec4 oralSceneBuccal(int view,vec3 uv){if(oralSceneStride!=6||uv.z<=0.||uv.x<=0.||uv.x>=1.||uv.y<0.||uv.y>1.)return vec4(0.);int row=view*oralSceneStride+5;vec3 domain=oralSceneDomains[row];float x=mix(domain.x,domain.y,uv.x);vec2 counts=oralSceneBuccalCounts[view];float a=oralSceneBuccalEdge(row,x,int(counts.x),false),b=oralSceneBuccalEdge(row,x,int(counts.y),true);return oralScenePhoto(row,vec2(x,mix(a,b,uv.y)));}
vec4 oralSceneSample(vec2 p,vec3 uv){vec4 result=vec4(0.);for(int view=0;view<3;view++){if(view>=oralSceneCount)break;vec4 native=oralSceneView(view,p);if(oralSceneStride==6)native+=(1.-native.a)*oralSceneBuccal(view,uv);result+=native*oralSceneWeights[view];}return result;}
vec4 oralSceneSample(vec2 p){return oralSceneSample(p,vec3(-1.));}
float oralSceneIncisalY(float x){x=clamp(x,oralSceneIncisals[0].x,oralSceneIncisals[4].x);for(int i=0;i<4;i++){if(x<=oralSceneIncisals[i+1].x)return mix(oralSceneIncisals[i].y,oralSceneIncisals[i+1].y,(x-oralSceneIncisals[i].x)/(oralSceneIncisals[i+1].x-oralSceneIncisals[i].x));}return oralSceneIncisals[4].y;}
`;
