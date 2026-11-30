import {cleanLabialReference,NATIVE_LABIAL_ATTACHMENT} from './labial-attachment.mjs';
import {prepareMouthBankProgram} from './MouthBankRenderer.mjs';
import {calibratedSpeechControls} from './speech-opening-response.mjs';
import {createObservedHairCoverageRenderer} from './ObservedHairCoverageRenderer.mjs';
import {createPortraitComposition} from './portrait-composition.mjs';
import {releasePortraitProgram,submitSharedPortraitProgram} from './shader-program.mjs';
import {portraitGL,portraitStage} from './portrait-stage.mjs';
import {alignColorChart,alphaChartRegion,uploadMakeupLayers,uploadPortraitColor} from './makeup-texture.mjs';
import {observedBasisOpening,usesPoseRelativeOralCentre} from "./observed-oral-calibration.mjs";
import {createTerminalHairHermite} from './TerminalHairHermiteRenderer.mjs';
import {createRearSnapshot} from './rear-snapshot.mjs';
import {createFringeOutline} from './fringe-outline.mjs';
import {resolvePortraitRefinements} from './portrait-refinements.mjs';
import {preparePortraitMaterials} from './portrait-materials.mjs';
import {readPreparedPortrait} from './prepared-portrait.mjs';
import {resolveOralRefinements} from './oral-refinements.mjs';
import {upperDentalTargetAtPitch} from './mouth-bank-dental-registration.mjs';
import {hairVolumePose,hairRimStrength,hairSpatialPose,hairLateralRelief} from './hair-volume.mjs';
import {compileContinuousSurface} from './continuous-surface.mjs';
import {decodeRuntimePortrait} from './runtime-codec.mjs';
import {NativeFeatureRenderer} from './NativeFeatureRenderer.mjs';
import {createSurfaceProjector} from './surface-projection.mjs';
import {createNeutralSpeechProjector} from './neutral-speech-projection.mjs';
import {createSurfaceUpdater} from './surface-update-cache.mjs';
import {observedControlForAngles} from './angular-controls.mjs';
import {assertObservedHeadRenderOptions,verifyObservedHeadBindings} from './observed-head-bindings.mjs';
import {compileObservedHeadPhotographs} from './observed-head-photographs.mjs';
import {OBSERVED_HEAD_PHOTO_GLSL,OBSERVED_HEAD_COORDINATES_GLSL,OBSERVED_HEAD_COMPOSITE_GLSL} from './observed-head-photo-shader.mjs';

const VS=`#version 300 es
precision highp float;precision highp int;precision highp sampler2D;
uniform float strandDepth;uniform int volumePass;uniform sampler2D volumeTargetFields;uniform sampler2D volumeFields;uniform vec3 volumeProjection;uniform float volumeGain;uniform sampler2D referenceFields;uniform sampler2D targetFields;
uniform int depthGeometry;uniform sampler2D depthFields;uniform vec3 blend;out vec2 referenceUV;out vec3 cameraSurface;out vec2 fiberUV;uniform sampler2D fiberFields;uniform vec4 fiberWeights;
void main(){vec2 p=vec2(0.);for(int s=0;s<3;s++){p+=texelFetch(targetFields,ivec2(gl_VertexID,0),0).rg*blend[s];}
referenceUV=texelFetch(referenceFields,ivec2(gl_VertexID,0),0).rg;float z=depthGeometry==1?texelFetch(depthFields,ivec2(gl_VertexID,0),0).r:0.;if(volumePass!=0)p=texelFetch(volumeTargetFields,ivec2(gl_VertexID,0),0).rg;float extra=(volumePass==1||volumePass==3)?texelFetch(volumeFields,ivec2(gl_VertexID,0),0).r*volumeGain*(volumePass==3?strandDepth:1.):0.;fiberUV=referenceUV;for(int i=0;i<4;i++)fiberUV+=texelFetch(fiberFields,ivec2(gl_VertexID,i),0).rg*fiberWeights[i];p+=extra*volumeProjection.xy;z+=extra*volumeProjection.z;cameraSurface=vec3(p.x,-p.y,-z);gl_Position=vec4(p.x*2.-1.,1.-p.y*2.,z,1.);}`;
const FS=`#version 300 es
precision highp float;precision highp int;precision highp sampler2DArray;
in vec2 referenceUV;in vec3 cameraSurface;in vec2 fiberUV;out vec4 color;uniform sampler2D fiberMask;uniform float fiberGain;uniform int diagnosticAppearance;
uniform vec4 terminalProfile[4];uniform vec4 terminalTangent[4];uniform vec4 terminalProfileBox[4];uniform int terminalProfileCount;uniform vec2 terminalFrameSize;uniform vec2 terminalSourceSize;
uniform vec4 terminalCapBox[2];uniform float terminalCapSide[2];uniform int terminalCapCount;
uniform bool hairRelief;uniform bool hairRegistration;uniform sampler2D hairSurfaceMap;uniform vec2 hairMapSize;uniform vec3 hairAngles;uniform vec2 rimDirection;uniform sampler2D rimMask;uniform float rimStrength;uniform float rimSide;uniform int volumePass;uniform sampler2DArray volumePhotos;uniform float volumeLayer;uniform float volumeOpacity;uniform sampler2DArray facePhotos;uniform float faceMix;uniform float faceLayer;
uniform bool preserveHairCoverage;uniform highp sampler2D rearCoverageImage;
uniform vec4 faceFrame;uniform sampler2DArray hairPhotos;uniform float hairMix;uniform float hairLayer;
uniform sampler2DArray frames;uniform vec3 blend;
${OBSERVED_HEAD_PHOTO_GLSL}
float hairLighting(){
 vec3 n=normalize(cross(dFdx(cameraSurface),dFdy(cameraSurface)));if(n.z<0.)n=-n;
 // Undo the head's yaw and pitch for the baked photograph's reference normal.
 float ca=cos(hairAngles.x),sa=sin(hairAngles.x),cb=cos(hairAngles.y),sb=sin(hairAngles.y);
 vec3 u=vec3(n.x,cb*n.y+sb*n.z,-sb*n.y+cb*n.z);
 vec3 rest=vec3(ca*u.x+sa*u.z,u.y,-sa*u.x+ca*u.z);
 vec3 light=normalize(vec3(-.4,.6,1.));
 return clamp((.78+.22*max(0.,dot(n,light)))/(.78+.22*max(0.,dot(rest,light))),.90,1.10);
}
void main(){
 // A continuous inverse chart rasterized in the actual combined pose. Two
 // bytes per coordinate avoid the stepping of an 8-bit UV map. No photograph
 // is rendered into this target and no material changes its geometry/alpha.
 if(volumePass==2){vec2 code=floor(clamp(referenceUV,0.,1.)*65535.+.5);color=vec4(floor(code.x/256.),mod(code.x,256.),floor(code.y/256.),mod(code.y,256.))/255.;return;}
 if(volumePass==1||volumePass==3){
  float terminalCoverage=1.;
  vec2 screen=vec2(gl_FragCoord.x/terminalFrameSize.x,1.-gl_FragCoord.y/terminalFrameSize.y);
  for(int i=0;i<4;i++){
   if(i>=terminalProfileCount)break;vec4 p=terminalProfile[i],tangent=terminalTangent[i],box=terminalProfileBox[i];
   vec2 sourcePoint=referenceUV*terminalSourceSize-.5;float medial=tangent.z>0.?box.x:box.x+box.z-1.;
   if((sourcePoint.x-medial)*tangent.z<=0.||sourcePoint.y<=box.y-box.w||sourcePoint.y>=box.y+box.w)continue;
   if(screen.y<=p.x||screen.y>=p.y)continue;
   float span=p.y-p.x,t=(screen.y-p.x)/span,t2=t*t,t3=t2*t;
   float border=(2.*t3-3.*t2+1.)*p.z+(t3-2.*t2+t)*span*tangent.x+(-2.*t3+3.*t2)*p.w+(t3-t2)*span*tangent.y;
   float distance=(border-screen.x)*tangent.z,footprint=max(fwidth(distance),1./terminalFrameSize.x);
   float startWeight=tangent.w>0.?1.:smoothstep(0.,4./terminalFrameSize.y,screen.y-p.x);
   terminalCoverage=min(terminalCoverage,mix(1.,clamp(.5+distance/footprint,0.,1.),startWeight));
  }
  if(terminalCoverage<=0.)discard;
  // Reference winding becomes clockwise after clip-space y inversion. Only
  // locally closed rear sheets suppress their reversed-facing fragments.
  if(gl_FrontFacing){
   vec2 p=referenceUV*terminalSourceSize-.5;
   for(int i=0;i<2;i++){
    if(i>=terminalCapCount)break;vec4 box=terminalCapBox[i];float side=terminalCapSide[i];
    float medial=side>0.?box.x:box.x+box.z-1.;
    float u=smoothstep(0.,box.z,(p.x-medial)*side);
    float v=smoothstep(box.y-box.w,box.y,p.y)*(1.-smoothstep(box.y,box.y+box.w,p.y));
    if(u*v>0.)discard;
   }
  }
  float strandLayer=volumePass==3?2.:0.;vec4 hair=hairRelief?mix(texture(volumePhotos,vec3(referenceUV,strandLayer)),texture(volumePhotos,vec3(referenceUV,strandLayer+1.)),volumeLayer):texture(volumePhotos,vec3(referenceUV,volumeLayer));if(hair.a<.002)discard;color=hair*terminalCoverage;
 if(fiberGain>0.){
  vec2 q=fiberUV;
  if(hairRegistration){vec4 chart=texture(hairSurfaceMap,gl_FragCoord.xy/hairMapSize)*255.;q=vec2(dot(chart.rg,vec2(256.,1.)),dot(chart.ba,vec2(256.,1.)))/65535.;}
  float support=texture(fiberMask,referenceUV).g*texture(fiberMask,q).r;
  if(all(greaterThanEqual(q,vec2(0.)))&&all(lessThanEqual(q,vec2(1.)))&&length(q-referenceUV)<.18&&support>0.){
   vec4 front=texture(frames,vec3(q,0.));vec3 rgb=front.rgb/max(front.a,.00001);
   if(hairMix>0.){vec4 angular=texture(hairPhotos,vec3(q,hairLayer));rgb=mix(rgb,angular.rgb/max(angular.a,.00001),angular.a*hairMix);}
   color.rgb=mix(color.rgb,rgb*hair.a,fiberGain*support);
  }
 }
 if(diagnosticAppearance==1){vec3 normal=normalize(cross(dFdx(cameraSurface),dFdy(cameraSurface)));if(normal.z<0.)normal=-normal;float light=.25+.75*max(0.,dot(normal,normalize(vec3(-.45,.6,1.))));color=vec4(vec3(light)*hair.a,hair.a);}
 if(diagnosticAppearance==2){vec2 q=referenceUV*64.;vec2 grid=abs(fract(q-.5)-.5)/max(fwidth(q),vec2(.00001));float line=1.-min(min(grid.x,grid.y),1.);color=vec4(mix(vec3(.85),vec3(.10,.28,.45),line)*hair.a,hair.a);}
 if(hairRelief&&diagnosticAppearance==0)color.rgb*=hairLighting();
 if(volumePass==3){float bodyAlpha=mix(texture(volumePhotos,vec3(referenceUV,0.)).a,texture(volumePhotos,vec3(referenceUV,1.)).a,volumeLayer);color*=(1.-bodyAlpha)/max(.00001,1.-bodyAlpha*volumeOpacity);}
 color*=volumeOpacity;return;}
${OBSERVED_HEAD_COORDINATES_GLSL}
vec4 reference=texture(frames,vec3(referenceUV,0.));color=reference;
if(any(notEqual(baseMaterialUV,referenceUV))){vec4 base=texture(frames,vec3(baseMaterialUV,0.));color.rgb=base.rgb/max(base.a,.00001)*reference.a;}
// Registered hair materials share the frontal chart and cannot change its alpha.
if(hairMix>0.){vec4 hair=texture(hairPhotos,vec3(baseMaterialUV,hairLayer));color.rgb=mix(color.rgb,hair.rgb/max(hair.a,.00001)*reference.a,hair.a*hairMix);}
if(hairRelief&&diagnosticAppearance==0){float support=texture(fiberMask,baseMaterialUV).r;color.rgb*=mix(1.,hairLighting(),support);}
// Only visible, registered skin is blended. Original alpha and local eyes/mouth remain authoritative.
if(faceMix>0.){vec4 skin=texture(facePhotos,vec3(baseMaterialUV,faceLayer));color.rgb=mix(color.rgb,skin.rgb/max(skin.a,.00001)*reference.a,skin.a*faceMix);}
${OBSERVED_HEAD_COMPOSITE_GLSL}
// Fade only the authored outer-hair rim toward the already drawn rear volume.
if(rimStrength>0.){
 float side=hairRelief?smoothstep(-.06,.08,dot(referenceUV-faceFrame.xy/768.,rimDirection)):smoothstep(-.06,.08,(referenceUV.x-faceFrame.x/768.)*rimSide);
 float t=texture(rimMask,referenceUV).r*side*rimStrength;
 // An opaque foreground strand occludes the displaced rear photograph.
 // Keep the shared rim mask and rear coverage; gate only their colour mixture.
 if(preserveHairCoverage)t*=1.-color.a;
 if(preserveHairCoverage&&t>0.){
  // Resolve the real rear in screen coordinates after body and strands. Keep
  // front alpha; emit the premultiplied front whose source-over preserves union.
  // The attenuated mixture is never quantized before this highp division.
  vec4 rear=texelFetch(rearCoverageImage,ivec2(gl_FragCoord.xy),0);
  float af=color.a,ar=rear.a;
  float a=af*(1.-t)+ar*(1.-af*(1.-t));
  float unionAlpha=af+ar*(1.-af);
  if(a>1e-8)color.rgb=(color.rgb*(1.-t)*unionAlpha+rear.rgb*af*t)/a;
  // At extinction keep the original front; source-over supplies its union.
 }else color*=1.-t;
}
if(diagnosticAppearance==1){vec3 normal=normalize(cross(dFdx(cameraSurface),dFdy(cameraSurface)));if(normal.z<0.)normal=-normal;float light=.25+.75*max(0.,dot(normal,normalize(vec3(-.45,.6,1.))));color=vec4(vec3(light)*reference.a,reference.a);}
if(diagnosticAppearance==2){vec2 q=referenceUV*64.;vec2 grid=abs(fract(q-.5)-.5)/max(fwidth(q),vec2(.00001));float line=1.-min(min(grid.x,grid.y),1.);color=vec4(mix(vec3(.85),vec3(.10,.28,.45),line)*reference.a,reference.a);}
}`;

// A shared stage opts in when its offline shader catalogue supports cropping.
const croppedPhotoFragment=FS.replace('uniform sampler2DArray frames;',
 'uniform vec4 faceRegion;uniform vec4 hairRegion;uniform vec4 volumeRegion;uniform sampler2DArray frames;')
 .replace('texture(facePhotos,vec3(baseMaterialUV,faceLayer))',
  'texture(facePhotos,vec3((clamp(baseMaterialUV,0.,1.)*768.-faceRegion.xy)/faceRegion.zw,faceLayer))')
 .replace(/texture\(hairPhotos,vec3\((q|baseMaterialUV),hairLayer\)\)/g,
  'texture(hairPhotos,vec3((clamp($1,0.,1.)*768.-hairRegion.xy)/hairRegion.zw,hairLayer))')
 .replaceAll('texture(volumePhotos,vec3(referenceUV,',
  'texture(volumePhotos,vec3((clamp(referenceUV,0.,1.)*768.-volumeRegion.xy)/volumeRegion.zw,');
function withAngularHairMatte(fragment){
 return fragment.replace('uniform bool preserveHairCoverage;',`
uniform sampler2D angularHairMatte;
uniform vec2 angularHairPhase;
float keepHair(float threshold,float phase){
 return 1.-smoothstep(-.05,.065,phase-threshold*1.3)*smoothstep(0.,.10,phase);
}
uniform bool preserveHairCoverage;`)
  .replace('if(hair.a<.002)discard;color=hair*terminalCoverage;',
   'hair*=keepHair(texture(angularHairMatte,referenceUV).g,angularHairPhase.y);if(hair.a<.002)discard;color=hair*terminalCoverage;')
  .replace('volumeLayer);color*=(1.-bodyAlpha)', 'volumeLayer)*keepHair(texture(angularHairMatte,referenceUV).g,angularHairPhase.y);color*=(1.-bodyAlpha)')
  .replace('vec4 reference=texture(frames,vec3(referenceUV,0.));color=reference;',
   'vec4 reference=texture(frames,vec3(referenceUV,0.));reference*=keepHair(texture(angularHairMatte,referenceUV).r,angularHairPhase.x);if(angularHairPhase.x>0.&&reference.a<.002)discard;color=reference;');
}
export function angularHairMatteShaderSources(){
 return [FS,croppedPhotoFragment].map(fragment=>({vertex:VS,fragment:withAngularHairMatte(fragment)}));
}
function withRearHairHinge(fragment){
 return fragment.replace('uniform bool preserveHairCoverage;',`
uniform vec4 hairHinge; // root x, root y, side, angle in radians
uniform vec4 hairHingeLimits; // outer, inner, lower falloff start and end
vec2 hingedHairUV(vec2 uv){
 float direction=-hairHinge.z;
 float x=mix(1.-uv.x,uv.x,step(0.,direction));
 vec2 root=hairHinge.xy;
 float weight=smoothstep(hairHingeLimits.x,hairHingeLimits.x+.075,x)*
  (1.-smoothstep(hairHingeLimits.y-.075,hairHingeLimits.y,x))*
  smoothstep(root.y-.005,root.y+.135,uv.y)*(1.-smoothstep(hairHingeLimits.z,hairHingeLimits.w,uv.y));
 float angle=hairHinge.w*weight,si=sin(angle),co=cos(angle);
 vec2 arm=vec2(x,uv.y)-root;
 return vec2(uv.x+direction*((co-1.)*arm.x-si*arm.y),uv.y+si*arm.x+(co-1.)*arm.y);
}
uniform bool preserveHairCoverage;`)
  .replace(' if(volumePass==1||volumePass==3){',` vec2 rearUV=referenceUV;
 if(volumePass==1||volumePass==3){
  if(hairHinge.w>0.)rearUV=hingedHairUV(referenceUV);`)
  .replace(/texture\(volumePhotos,vec3\(((?:\(clamp\()?)(referenceUV)/g,'texture(volumePhotos,vec3($1rearUV')
  .replace('vec4 reference=texture(frames,vec3(referenceUV,0.));color=reference;',`vec2 frontUV=referenceUV;
 if(hairHinge.w>0.){
  vec2 sampleUV=hingedHairUV(referenceUV);
  float clearance=min(texture(fiberMask,referenceUV).g,texture(fiberMask,sampleUV).g);
  frontUV=mix(referenceUV,sampleUV,clearance);
  baseMaterialUV+=frontUV-referenceUV;
 }
 vec4 reference=texture(frames,vec3(frontUV,0.));color=reference;`)
  .replace('if(any(notEqual(baseMaterialUV,referenceUV)))','if(any(notEqual(baseMaterialUV,frontUV)))');
}
export function rearHairHingeShaderSources(){
 return [FS,croppedPhotoFragment].map(fragment=>({vertex:VS,fragment:withRearHairHinge(fragment)}));
}
const compositionManagers=new WeakMap();
const portraitContext={alpha:true,premultipliedAlpha:true,antialias:true,preserveDrawingBuffer:true};

/** Linking alone leaves the currently presented portrait and GL bindings intact. */
export function submitStablePortraitPrograms(canvas,bank,calibration,hairVolume){
 const gl=portraitGL(canvas,portraitContext);
 if(!gl)throw Error('WebGL2 is required');
 const cropMaterials=portraitStage(canvas)?.cropMaterials??true;
 let fragment=cropMaterials?croppedPhotoFragment:FS;
 if(hairVolume?.angularMatte)fragment=withAngularHairMatte(fragment);
 if(hairVolume?.rearHinge)fragment=withRearHairHinge(fragment);
 if(bank?.labialAttachment?.kind===NATIVE_LABIAL_ATTACHMENT)fragment=fragment.replace('uniform vec3 blend;',`uniform vec3 blend;
uniform float cleanLabial;
vec4 referencePhotograph(vec2 uv){
 vec4 base=texture(frames,vec3(uv,0.));
 if(cleanLabial>0.)base=mix(base,texture(frames,vec3(uv,1.)),cleanLabial);
 return base;
}`)
  .replace(/texture\(frames,vec3\((referenceUV|frontUV|baseMaterialUV),0\.\)\)/g,'referencePhotograph($1)');
 const head=submitSharedPortraitProgram(gl,VS,fragment,'Stable portrait');
 try{
  const features=NativeFeatureRenderer.submitPrograms(gl,bank,cropMaterials,calibration?.canthalClosure);
  return {head,features,cropMaterials,async ready(signal){await Promise.all([head.ready(signal),features.ready(signal)]);},dispose(){head.dispose();features.dispose();}};
 }catch(error){head.dispose();throw error;}
}

function mediaUploadRect({regions},width,height){
 if(!regions)return [0,0,width,height];
 let left=width,top=height,right=0,bottom=0;
 for(const {source:[,,w,h],destination:[x,y]} of regions){
  left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x+w);bottom=Math.max(bottom,y+h);
 }
 return [left,top,right-left,bottom-top];
}

/** Portable diagnostic renderer. All avatar data comes from one .queen file.
 * No asset fetch, inference, or absolute filesystem reference at render time. */
export async function loadStablePortrait(canvas,bytes,options={}){
 const prepared=readPreparedPortrait(bytes);
 let {observedBindings,observedFields}=prepared??{};
 const decoded=prepared?.decoded??await decodeRuntimePortrait(bytes,{signal:options.signal,onObservedBindings:(bindings,fields)=>{observedBindings=bindings;observedFields=fields;}});
 const diagnosticAppearance=['photo','volume','grid'].indexOf(options.surfaceAppearance??'photo');if(diagnosticAppearance<0)throw new RangeError('Unknown surface appearance');
 const m=decoded.manifest,k=m.nodes.length,n=m.vertices,referenceOnly=true;
 // Only startup needs the signal. The live render callbacks keep these options.
 const {materials:overrideMaterials,signal,...renderOptions}=options;
 options={...renderOptions,...(m.mouthBank?.observedOralCalibration?{observedOralCalibration:m.mouthBank.observedOralCalibration}:{})};
 const terminalCaps=m.hairVolume?.terminalCaps??[];
 const terminalCapBoxes=[...terminalCaps.flatMap(c=>c.slice(0,4)),...Array((2-terminalCaps.length)*4).fill(0)];
 const terminalCapSides=[...terminalCaps.map(c=>c[4]),...Array(2-terminalCaps.length).fill(1)];
 const independentHeadAxes=options.independentHeadAxes??!!m.motionRig?.surfaceDepth;
 const smoothLipContour=options.smoothLipContour??!!m.motionRig?.surfaceDepth;
 const smoothLipMaterials=options.smoothLipMaterials??!!m.motionRig?.surfaceDepth;
 const hairRelief=options.hairRelief??!!m.hairVolume?.fiberRegistration;
 const hairRegistration=options.hairRegistration??hairRelief;
 const softLipBoundary=options.softLipBoundary??!!m.mouthBank;
 const volumetricSpeech=options.volumetricSpeech??!!(m.motionRig?.surfaceDepth&&m.mouthBank);
 const roundedSpeech=options.roundedSpeech??volumetricSpeech;
 const oralDepth=options.oralDepth??volumetricSpeech;
 const oralFloor=options.oralFloor??oralDepth;
 const oralTongue=options.oralTongue??oralFloor;
 const oralContact=options.oralContact??oralDepth;
 const oralRefinements=resolveOralRefinements(options.oralRefinements,oralTongue&&oralDepth&&m.version===5);
 const portraitRefinements=resolvePortraitRefinements(options.portraitRefinements,!!m.motionRig?.surfaceDepth);
 const expressiveBrows=options.expressiveBrows??!!m.motionRig?.surfaceDepth;
 const surfaceOptions={independentAxes:independentHeadAxes,volumetricSpeech,roundedSpeech,lowerFaceVolume:volumetricSpeech,expressiveBrows,portraitRefinements};
 const bindingOptions={surfaceOptions,materialOptions:{hairRelief,hairRegistration,portraitRefinements}};
 // The private prepared snapshot already checked hashes and the exact
 // correction graph. Requested render options still have to match.
 if(observedBindings)assertObservedHeadRenderOptions(decoded.observedHead,bindingOptions);
 else observedBindings=await verifyObservedHeadBindings(decoded,bindingOptions);
 const observedPhotographs=observedBindings?compileObservedHeadPhotographs(decoded.observedHead.photographs,{expectedBindings:observedBindings.geometryBindings,fieldsSha256:observedBindings.fieldsSha256,materialSha256:observedBindings.materialSha256,nodeCount:decoded.observedHead.fields.nodes.length,nodeSupports:decoded.observedHead.fields.nodes.map(n=>n.support),chartSize:m.size}):null;
 const referenceFields=observedPhotographs?.referenceFields(decoded.geometry.reference)??{values:decoded.geometry.reference,width:n,height:1};
 const referenceFieldBytes=referenceFields.values.byteLength, indexCount=decoded.geometry.indices.length;
 const upperEnamel=options.upperEnamel??oralDepth;
 const upperDentition=options.upperDentition??upperEnamel;
 for(const value of [independentHeadAxes,smoothLipContour,smoothLipMaterials,hairRelief,softLipBoundary,volumetricSpeech,roundedSpeech,oralDepth,oralFloor,oralTongue,oralContact,upperEnamel,upperDentition,hairRegistration,expressiveBrows])if(typeof value!=='boolean')throw new TypeError('Invalid portrait refinement option');
 if(upperDentition&&!upperEnamel)throw new RangeError('Upper dentition requires upper enamel');
 if(upperEnamel&&!volumetricSpeech)throw new RangeError('Upper enamel requires volumetric speech');
 if(oralContact&&!oralDepth)throw new RangeError('Oral contact requires oral depth');
 if(oralTongue&&!oralFloor)throw new RangeError('Oral tongue requires oral floor');
 if(oralFloor&&!oralDepth)throw new RangeError('Oral floor requires oral depth');
 if(oralDepth&&!volumetricSpeech)throw new RangeError('Oral depth requires volumetric speech');
 if(roundedSpeech&&!volumetricSpeech)throw new RangeError('Rounded speech requires volumetric speech');
 if(hairRegistration&&!hairRelief)throw new RangeError('Hair registration requires hair relief');
 if(hairRelief&&!decoded.hairVolume?.fiber)throw new RangeError('Directional hair relief requires registered hair volume');
 // The depth-tested cheek can occlude the hair inside the photograph. That
 // newly exposed geometric boundary needs sample coverage, just like an outer
 // silhouette. Texture filtering alone cannot antialias a depth discontinuity.
 // The packed inverse-UV chart uses its own single-sample framebuffer below.
 let materialBanks=overrideMaterials??prepared?.materials??await preparePortraitMaterials(decoded,{...options,signal,portraitRefinements,hairRelief});
 observedPhotographs?.validateBaseCoverage(materialBanks.photo[0]);
 // A fresh canvas has no drawing buffer yet. Size it before context creation
 // instead of synchronously reallocating 300×150, 300×768, then 768×768.
 // Reused contexts still converge to the native size; equal sizes do no work.
 if(canvas.width!==768)canvas.width=768;
 if(canvas.height!==768)canvas.height=768;
 const gl=portraitGL(canvas,portraitContext);
 if(!gl)throw Error('WebGL2 is required');
 const maxTextureSize=gl.getParameter(gl.MAX_TEXTURE_SIZE);
 const maxHairMapSize=hairRegistration?Math.min(maxTextureSize,gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)):0;
 if(referenceFields.width>maxTextureSize||referenceFields.height>maxTextureSize||observedPhotographs&&(observedPhotographs.atlas.width>maxTextureSize||observedPhotographs.atlas.height>maxTextureSize||gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS)<16))throw Error('Insufficient observed material GPU limits');
 if(gl.getParameter(gl.MAX_TEXTURE_SIZE)<Math.max(n,768)||gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS)<Math.max(k+1,decoded.rig.media.length))throw Error('Insufficient GPU texture limits');
 const stage=portraitStage(canvas);
 let renderWidth=768,renderHeight=768,renderTarget;
 const bindSurface=()=>{if(renderTarget)renderTarget.bindDraw();else{gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,renderWidth,renderHeight);}};
 const readSurface=()=>{if(renderTarget)renderTarget.read();else{gl.bindFramebuffer(gl.READ_FRAMEBUFFER,null);gl.readBuffer(gl.BACK);}};
 const textures=[],textureStorage=new Map();let terminalHermite,rearSnapshot,fringeOutline,observedHairCoverage,program,vao,ib,features,hairMapTexture,hairMapFramebuffer,hairMapDepth,hairMapWidth=0,hairMapHeight=0,disposed=false,selected;
 const cleanup=()=>{if(disposed)return;disposed=true;terminalHermite?.dispose();if(!stage)rearSnapshot?.dispose();fringeOutline?.dispose();observedHairCoverage?.dispose();for(const t of textures)gl.deleteTexture(t);releasePortraitProgram(gl,program);gl.deleteVertexArray(vao);gl.deleteBuffer(ib);if(hairMapFramebuffer)gl.deleteFramebuffer(hairMapFramebuffer);if(hairMapDepth)gl.deleteRenderbuffer(hairMapDepth);};
 let programs=options.programs;
 try{
  if(!programs){
   await prepareMouthBankProgram(m.mouthBank);
   signal?.throwIfAborted();
   programs=submitStablePortraitPrograms(canvas,m.mouthBank,m.calibration,m.hairVolume);
  }
  const compilationOptions={...surfaceOptions,shareSpeech:true,
   ...(observedBindings?{observedHead:{descriptor:decoded.observedHead.fields,expectedBindings:observedBindings.geometryBindings,compiled:observedFields}}:{})};
  const surface=compileContinuousSurface(m,decoded.geometry,m.motionRig,compilationOptions);
  if(diagnosticAppearance===0&&m.hairVolume?.turnContours)
   fringeOutline=createFringeOutline(gl,m.hairVolume.turnContours.fringe,(texture,bytes)=>textureStorage.set(texture,bytes));
  const neutralSpeechSurface=usesPoseRelativeOralCentre(options.observedOralCalibration)?
   surface.fork():null;
  program=programs.head.take();
  const u=Object.fromEntries(['observedAtlas','observedPatchCount','observedChartSize','observedCrops[0]','observedAtlasRects[0]','observedMapGeometry[0]','observedMapGrid[0]','observedPatchWeights[0]','terminalProfile[0]','terminalTangent[0]','terminalProfileBox[0]','terminalProfileCount','terminalFrameSize','terminalSourceSize','terminalCapBox[0]','terminalCapSide[0]','terminalCapCount','preserveHairCoverage','rearCoverageImage','strandDepth','hairRegistration','hairSurfaceMap','hairMapSize','hairRelief','hairAngles','rimDirection','fiberFields','fiberWeights','fiberMask','fiberGain','rimMask','rimStrength','rimSide','volumePass','volumeTargetFields','volumeFields','volumeProjection','volumeGain','volumePhotos','volumeLayer','volumeOpacity','volumeRegion','faceRegion','facePhotos','faceMix','faceLayer','hairRegion','hairPhotos','hairMix','hairLayer','diagnosticAppearance','depthGeometry','depthFields','faceFrame','referenceFields','targetFields','frames','blend','cleanLabial'].map(key=>[key,gl.getUniformLocation(program,key)]));
  gl.useProgram(program);
  const mattePhase=gl.getUniformLocation(program,'angularHairPhase');
  const matteSampler=gl.getUniformLocation(program,'angularHairMatte');
  const hinge=m.hairVolume?.rearHinge;
  const hingeUniform=hinge?gl.getUniformLocation(program,'hairHinge'):null;
  if(hinge)gl.uniform4fv(gl.getUniformLocation(program,'hairHingeLimits'),[...hinge.span,...hinge.falloff]);
  vao=gl.createVertexArray();ib=gl.createBuffer();gl.bindVertexArray(vao);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ib);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,decoded.geometry.indices,gl.STATIC_DRAW);
  function texture(unit,type,filter,bytes){const t=gl.createTexture();textures.push(t);textureStorage.set(t,bytes);gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(type,t);for(const [p,v] of [[gl.TEXTURE_MIN_FILTER,filter],[gl.TEXTURE_MAG_FILTER,filter],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(type,p,v);return t;}
  const referenceTexture=texture(2,gl.TEXTURE_2D,gl.NEAREST,referenceFieldBytes);gl.texImage2D(gl.TEXTURE_2D,0,gl.RG32F,referenceFields.width,referenceFields.height,0,gl.RG,gl.FLOAT,referenceFields.values);
  let observedAtlas=null;
  if(observedPhotographs){
   const {atlas}=observedPhotographs;
   observedAtlas=texture(5,gl.TEXTURE_2D,gl.LINEAR,atlas.pixels.byteLength);
   gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
   textureStorage.set(observedAtlas,uploadPortraitColor(gl,observedAtlas,()=>
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,atlas.width,atlas.height,0,gl.RGBA,gl.UNSIGNED_BYTE,atlas.pixels),atlas.pixels.byteLength));
  }
  const targetTexture=texture(4,gl.TEXTURE_2D,gl.NEAREST,n*8);gl.texImage2D(gl.TEXTURE_2D,0,gl.RG32F,n,1,0,gl.RG,gl.FLOAT,new Float32Array(n*2));
  const rimPixels=decoded.hairVolume.rim.pixels;
  const edgeDiagnostics=materialBanks.edgeDiagnostics;
  const attachment=m.mouthBank.labialAttachment?.kind===NATIVE_LABIAL_ATTACHMENT?m.mouthBank.labialAttachment:null;
  const basePhoto=materialBanks.photo[0],cleanPhoto=attachment?cleanLabialReference(basePhoto,materialBanks.mouth[attachment.textureId],attachment.sourceBox):null;
  const layers=cleanPhoto?2:1,photoBytes=768*768*4*layers;
  const photos=texture(6,gl.TEXTURE_2D_ARRAY,gl.LINEAR,photoBytes);
  textureStorage.set(photos,uploadPortraitColor(gl,photos,()=>{
   gl.texStorage3D(gl.TEXTURE_2D_ARRAY,1,gl.RGBA8,768,768,layers);
   gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
   gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,0,0,0,0,768,768,1,gl.RGBA,gl.UNSIGNED_BYTE,basePhoto);
   if(cleanPhoto)gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,0,0,0,1,768,768,1,gl.RGBA,gl.UNSIGNED_BYTE,cleanPhoto);
  },photoBytes));
  gl.activeTexture(gl.TEXTURE6);gl.bindTexture(gl.TEXTURE_2D_ARRAY,photos);
  observedHairCoverage=observedPhotographs?createObservedHairCoverageRenderer(gl,observedPhotographs,decoded.geometry.indices,(texture,bytes)=>textureStorage.set(texture,bytes)):null;
  observedPhotographs?.releaseUploadData();
  function angularPhotos(unit,materials){
   const crop=programs.cropMaterials?alphaChartRegion(materials,768,768):[0,0,768,768];
   const region=alignColorChart(gl,crop,768,768);
   const [,,width,height]=region;
   const image=texture(unit,gl.TEXTURE_2D_ARRAY,gl.LINEAR,2*width*height*4);
   const packedBytes=unit===0&&gl.uploadAngularHair?.(image,materials,region);
   textureStorage.set(image,packedBytes||uploadPortraitColor(gl,image,()=>{
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY,1,gl.RGBA8,width,height,2);
    uploadMakeupLayers(gl,unit,image,768,materials,materials.map((_,i)=>[i,region]),0,region);
   },2*width*height*4));
   return {image,region};
  }
  const hairMaterial=decoded.hairAppearance?angularPhotos(0,materialBanks.hair):null;
  const faceMaterial=decoded.faceAppearance?angularPhotos(8,materialBanks.face):null;
  const hairPhotos=hairMaterial?.image??null,facePhotos=faceMaterial?.image??null;
  const strandDepth=portraitRefinements.hairEdges?.80:.92;
  let volumeFields=null,volumeTargetFields=null,volumePhotos=null,strandDiagnostics=null;
  const volumeRegion=alignColorChart(gl,programs.cropMaterials&&materialBanks.volumeRegion||[0,0,768,768],768,768);
  const separateStrands=hairRelief&&!!rimPixels;
  if(decoded.hairVolume){
   volumeFields=texture(10,gl.TEXTURE_2D,gl.NEAREST,n*4);gl.texImage2D(gl.TEXTURE_2D,0,gl.R32F,n,1,0,gl.RED,gl.FLOAT,new Float32Array(m.hairVolume.depthOffsets));
   volumeTargetFields=texture(11,gl.TEXTURE_2D,gl.NEAREST,n*8);gl.texImage2D(gl.TEXTURE_2D,0,gl.RG32F,n,1,0,gl.RG,gl.FLOAT,new Float32Array(n*2));
   const materials=materialBanks.volume;
   const [,,width,height]=volumeRegion;
   volumePhotos=texture(9,gl.TEXTURE_2D_ARRAY,gl.LINEAR,width*height*4*materials.length);
   textureStorage.set(volumePhotos,uploadPortraitColor(gl,volumePhotos,()=>{
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY,1,gl.RGBA8,width,height,materials.length);
    uploadMakeupLayers(gl,9,volumePhotos,768,materials,materials.map((_,i)=>[i,volumeRegion]),0,volumeRegion);
   },width*height*4*materials.length));
   if(materialBanks.terminalSites)terminalHermite=createTerminalHairHermite(gl,materialBanks.terminalSites,m.hairVolume.depthOffsets);
   strandDiagnostics=materialBanks.strandDiagnostics;
  }
  const matte=m.hairVolume?.angularMatte;
  const matteTexture=matte?texture(7,gl.TEXTURE_2D,gl.LINEAR,768*768*2):null;
  if(matteTexture)gl.texImage2D(gl.TEXTURE_2D,0,gl.RG8,768,768,0,gl.RG,gl.UNSIGNED_BYTE,decoded.hairVolume.angularMatte.pixels);
  let rimTexture=null;
  if(rimPixels){
   rimTexture=texture(12,gl.TEXTURE_2D,gl.LINEAR,768*768);gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,768,768,0,gl.RED,gl.UNSIGNED_BYTE,rimPixels);
  }
  let fiberTexture=null,fiberFields=null;
  if(decoded.hairVolume?.fiber){
   const mask=decoded.hairVolume.fiber.pixels;
   fiberFields=texture(13,gl.TEXTURE_2D,gl.NEAREST,n*4*8);gl.texImage2D(gl.TEXTURE_2D,0,gl.RG32F,n,4,0,gl.RG,gl.FLOAT,decoded.hairVolume.fiber.fields);
   fiberTexture=texture(15,gl.TEXTURE_2D,gl.LINEAR,768*768*2);gl.texImage2D(gl.TEXTURE_2D,0,gl.RG8,768,768,0,gl.RG,gl.UNSIGNED_BYTE,mask);
  }
  if(hairRegistration){
   if(maxHairMapSize<768)throw Error('Insufficient hair registration target size');
   hairMapTexture=texture(14,gl.TEXTURE_2D,gl.LINEAR,4);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4));
   hairMapFramebuffer=gl.createFramebuffer();hairMapDepth=gl.createRenderbuffer();
   if(!hairMapTexture||!hairMapFramebuffer||!hairMapDepth)throw Error('Hair registration target allocation failed');
   // The attachment pair and formats stay fixed. Validate them at load;
   // resizing the two images together needs no synchronous status query.
   gl.bindFramebuffer(gl.FRAMEBUFFER,hairMapFramebuffer);
   gl.bindRenderbuffer(gl.RENDERBUFFER,hairMapDepth);
   try{
    gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT24,1,1);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,hairMapTexture,0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,hairMapDepth);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Hair registration framebuffer incomplete');
   }finally{
    gl.bindRenderbuffer(gl.RENDERBUFFER,null);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
   }
   hairMapWidth=hairMapHeight=1;
  }
  function updateHairChart(){
   if(!hairMapTexture)return;
   gl.activeTexture(gl.TEXTURE14);gl.bindTexture(gl.TEXTURE_2D,hairMapTexture);
   gl.bindFramebuffer(gl.FRAMEBUFFER,hairMapFramebuffer);
   if(hairMapWidth!==renderWidth||hairMapHeight!==renderHeight){
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,renderWidth,renderHeight,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
    gl.bindRenderbuffer(gl.RENDERBUFFER,hairMapDepth);
    gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT24,renderWidth,renderHeight);
    hairMapWidth=renderWidth;hairMapHeight=renderHeight;
    textureStorage.set(hairMapTexture,hairMapWidth*hairMapHeight*4);
   }
   // Never sample a texture while it is attached as the drawing target.
   gl.bindTexture(gl.TEXTURE_2D,fiberTexture);gl.uniform1i(u.hairSurfaceMap,14);
   gl.viewport(0,0,hairMapWidth,hairMapHeight);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
   const dither=gl.isEnabled(gl.DITHER);gl.disable(gl.DITHER);
   gl.uniform1i(u.volumePass,2);gl.drawElements(gl.TRIANGLES,indexCount,gl.UNSIGNED_INT,0);
   if(dither)gl.enable(gl.DITHER);
   bindSurface();gl.bindRenderbuffer(gl.RENDERBUFFER,null);
   gl.bindTexture(gl.TEXTURE_2D,hairMapTexture);gl.uniform2f(u.hairMapSize,hairMapWidth,hairMapHeight);
  }
  const eyes=m.nativeIris[0],eyeMid=[(eyes[0][0]+eyes[1][0])/2,(eyes[0][1]+eyes[1][1])/2],eyeDistance=Math.hypot(eyes[0][0]-eyes[1][0],eyes[0][1]-eyes[1][1]);const mouth=decoded.rig.plan.routes.get('0:jawOpen').features[0].frames[0];
  function bindHeadUniforms(){
   // Complete 2D sampler in rear passes. Unit 3 is bound only for the front draw.
   gl.uniform1i(u.rearCoverageImage,2);
   if(programs.cropMaterials){
    if(hairMaterial)gl.uniform4fv(u.hairRegion,hairMaterial.region);
    if(faceMaterial)gl.uniform4fv(u.faceRegion,faceMaterial.region);
    gl.uniform4fv(u.volumeRegion,volumeRegion);
   }
   gl.uniform4f(u.faceFrame,eyeMid[0],eyeMid[1],eyeDistance*.72,mouth[1]-eyeMid[1]);
   gl.uniform1i(u.observedPatchCount,observedPhotographs?.count??0);gl.uniform1i(u.observedAtlas,observedPhotographs?5:2);
   if(observedPhotographs){const o=observedPhotographs;gl.uniform2fv(u.observedChartSize,o.chartSize);gl.uniform4fv(u['observedCrops[0]'],o.crops);gl.uniform4fv(u['observedAtlasRects[0]'],o.atlasRects);gl.uniform4fv(u['observedMapGeometry[0]'],o.mapGeometry);gl.uniform4iv(u['observedMapGrid[0]'],o.mapGrid);}
  }
  if(!stage)bindHeadUniforms();
  let requested={yaw:0,pitch:0,roll:0,brow:0},preparingSharedMandible=false,sharedMandibularFrame=null;
  const updateSurface=createSurfaceUpdater(surface);
  const depthTexture=surface?.projectedDepth?texture(1,gl.TEXTURE_2D,gl.NEAREST,n*4):null;
  if(depthTexture)gl.texImage2D(gl.TEXTURE_2D,0,gl.R32F,n,1,0,gl.RED,gl.FLOAT,surface.projectedDepth);
  const project=createSurfaceProjector({...decoded.geometry,target:surface?.target??decoded.geometry.target},n);
  const projectHead=createSurfaceProjector({...decoded.geometry,target:surface?.dentalTarget??decoded.geometry.target},n);
  // Independent CPU field: querying posed rest never mutates the rendered
  // surface or its shared mandibular state. It uses identical subject bindings.
  const neutralSpeechProject=neutralSpeechSurface?createNeutralSpeechProjector(neutralSpeechSurface,decoded.geometry,n):null;
  const activeSelection={ids:[0,0,0],weights:[1,0,0]};
  const projectReferencePoint=point=>project(point,surface?activeSelection:selected);
  // External hair extensions bind to the real rear shell, without borrowing
  // mandibular motion or pretending that the rear depth is the face surface.
  const rearHairTarget=new Float32Array(n*2),projectRearHair=createSurfaceProjector({...decoded.geometry,target:rearHairTarget},n);
  let hairProjectionFrame=0,rearHairProjectionFrame=-1;
  const projectRearPose=()=>(hairRelief?hairSpatialPose:hairVolumePose)(
   requested.yaw*m.calibration.requestedDegreesPerUnit.yaw,requested.pitch*m.calibration.requestedDegreesPerUnit.pitch,
   requested.roll*6,m.hairVolume.fadeYawDegrees,hairLateralRelief(m.hairVolume,requested.yaw));
  function projectHairPoint(point,layer='front'){
   if(layer==='front')return projectReferencePoint(point);
   if(layer!=='rear')throw new RangeError('Unknown hair attachment layer');
   if(rearHairProjectionFrame!==hairProjectionFrame){
    const pose=projectRearPose();
    const base=surface.rearTarget;
    for(let i=0;i<n;i++){const extra=m.hairVolume.depthOffsets[i];rearHairTarget[2*i]=base[2*i]+extra*pose.projection[0];rearHairTarget[2*i+1]=base[2*i+1]+extra*pose.projection[1];}
    rearHairProjectionFrame=hairProjectionFrame;
   }
   return projectRearHair(point,activeSelection);
  }

 const head={
   prepareSharedMandible(jaw){preparingSharedMandible=true;sharedMandibularFrame=null;updateSurface(0,0,0,0,{opening:observedBasisOpening(options.observedOralCalibration,jaw,0),width:0,protrusion:0,jaw});},
   setSharedMandible(frame){sharedMandibularFrame=frame;preparingSharedMandible=false;},
   get sharedMandibularFrame(){return sharedMandibularFrame;},
   get oralCurveEnabled(){return !!(m.motionRig?.lateralDepth||m.motionRig?.surfaceDepth)&&requested.yaw!==0;},
   projectReferencePoint,
   get oralArchEnabled(){return !!m.motionRig?.surfaceDepth;},
   rotateOralVector([x,y,z]){
    const a=preparingSharedMandible?0:-requested.yaw*m.calibration.requestedDegreesPerUnit.yaw*Math.PI/180,b=preparingSharedMandible?0:requested.pitch*m.calibration.requestedDegreesPerUnit.pitch*Math.PI/180,r=preparingSharedMandible?0:requested.roll*6*Math.PI/180;
    const dx=Math.cos(a)*x+Math.sin(a)*z,dy=Math.sin(b)*Math.sin(a)*x+Math.cos(b)*y-Math.sin(b)*Math.cos(a)*z;
    return [dx*Math.cos(r)-dy*Math.sin(r),dx*Math.sin(r)+dy*Math.cos(r)];
   },
   upperDentalTarget:(registration,anchors)=>upperDentalTargetAtPitch(registration,anchors,m.calibration,requested.pitch),
   // Project an additional canonical lip displacement with the same rotation.
   projectOralDisplacement(point,delta){
    const q=projectReferencePoint(point),a=preparingSharedMandible?0:-requested.yaw*m.calibration.requestedDegreesPerUnit.yaw*Math.PI/180,b=preparingSharedMandible?0:requested.pitch*m.calibration.requestedDegreesPerUnit.pitch*Math.PI/180;
    const ca=Math.cos(a),sa=Math.sin(a),cb=Math.cos(b),sb=Math.sin(b),dx=delta[0],dy=delta[1];
    // This residual opens the inner aperture, not the mandibular body: it is
    // tangent to the frontal material chart. The measured speech body already
    // carries the inferred depth displacement through projectReferencePoint.
    const rx=ca*dx,ry=sb*sa*dx+cb*dy;
    const roll=preparingSharedMandible?0:requested.roll*6*Math.PI/180;
    return[q[0]+rx*Math.cos(roll)-ry*Math.sin(roll),q[1]+rx*Math.sin(roll)+ry*Math.cos(roll)];
   },
   projectHeadPoint:point=>projectHead(point,surface?activeSelection:selected),
   projectNeutralSpeechPoint(point,closedOpening=0){
    if(!neutralSpeechSurface)throw Error('Pose-relative oral centre is not configured');
    if(!Number.isFinite(closedOpening)||closedOpening<-.160001||closedOpening>0)throw Error('Invalid closed speech compression');
    const pose=preparingSharedMandible?[0,0,0,0]:[requested.yaw*m.calibration.requestedDegreesPerUnit.yaw,requested.pitch*m.calibration.requestedDegreesPerUnit.pitch,requested.roll,requested.brow];
    // Positive opening is removed from the reference projection; the real
    // negative seal compression remains. Width is measured separately once.
    return neutralSpeechProject(point,pose,closedOpening,activeSelection);
   },
   get state(){return disposed?'disposed':gl.isContextLost()?'lost':'ready';},
   setPose(y,p){let next=null;for(const ids of m.controlTriangles){const [a,b,c]=ids.map(i=>m.nodes[i]),ax=b[0]-a[0],ay=b[1]-a[1],bx=c[0]-a[0],by=c[1]-a[1],dx=y-a[0],dy=p-a[1],det=ax*by-ay*bx,v=(dx*by-dy*bx)/det,w=(ax*dy-ay*dx)/det,weights=[1-v-w,v,w];if(Math.min(...weights)>=-1e-7){next={ids,weights};break;}}if(!next)throw Error('Pose outside appearance observations');selected=next;},
   bindSurface,readSurface,
   featureSnapshot:()=>renderTarget?.snapshotForFeatures(),
   render(){hairProjectionFrame++;bindSurface();if(surface){updateSurface(requested.yaw*m.calibration.requestedDegreesPerUnit.yaw,requested.pitch*m.calibration.requestedDegreesPerUnit.pitch,requested.roll,requested.brow,requested.speechOpening===undefined?undefined:{opening:observedBasisOpening(options.observedOralCalibration,requested.speechOpening,requested.speechWidth),width:requested.speechWidth,protrusion:requested.speechProtrusion??0,jaw:requested.speechJaw,mandible:sharedMandibularFrame});gl.activeTexture(gl.TEXTURE4);gl.bindTexture(gl.TEXTURE_2D,targetTexture);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,n,1,gl.RG,gl.FLOAT,surface.target);if(volumeTargetFields){gl.activeTexture(gl.TEXTURE11);gl.bindTexture(gl.TEXTURE_2D,volumeTargetFields);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,n,1,gl.RG,gl.FLOAT,surface.rearTarget);}}if(disposed||gl.isContextLost())throw Error('Stable portrait renderer unavailable');gl.disable(gl.BLEND);if(depthTexture){gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);gl.depthMask(true);gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,depthTexture);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,n,1,gl.RED,gl.FLOAT,surface.projectedDepth);}else gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);gl.bindVertexArray(vao);gl.useProgram(program);if(stage)bindHeadUniforms();if(observedPhotographs){gl.activeTexture(gl.TEXTURE5);gl.bindTexture(gl.TEXTURE_2D,observedAtlas);gl.uniform1fv(u['observedPatchWeights[0]'],observedPhotographs.setWeights(surface.observedHeadWeights,requested.yaw,requested.pitch));}gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,referenceTexture);gl.activeTexture(gl.TEXTURE4);gl.bindTexture(gl.TEXTURE_2D,targetTexture);gl.activeTexture(gl.TEXTURE6);gl.bindTexture(gl.TEXTURE_2D_ARRAY,photos);if(hairPhotos){gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D_ARRAY,hairPhotos);}gl.uniform1i(u.hairPhotos,hairPhotos?0:6);gl.uniform1f(u.hairLayer,requested.yaw<0?0:1);gl.uniform1f(u.hairMix,hairPhotos?Math.abs(requested.yaw)*m.hairAppearance.gain:0);if(facePhotos){gl.activeTexture(gl.TEXTURE8);gl.bindTexture(gl.TEXTURE_2D_ARRAY,facePhotos);}gl.uniform1i(u.facePhotos,facePhotos?8:6);gl.uniform1f(u.faceLayer,requested.yaw<0?0:1);gl.uniform1f(u.faceMix,facePhotos?Math.abs(requested.yaw)*m.faceAppearance.gain:0);gl.uniform1i(u.diagnosticAppearance,diagnosticAppearance);gl.uniform1i(u.depthGeometry,depthTexture?1:0);gl.uniform1i(u.depthFields,1);gl.uniform1i(u.referenceFields,2);gl.uniform1i(u.targetFields,4);gl.uniform1i(u.frames,6);if(attachment)gl.uniform1f(u.cleanLabial,requested.speechOpening>0||(requested.speechWidth??0)!==0?1:0);gl.uniform3fv(u.blend,selected.weights);if(volumePhotos){gl.activeTexture(gl.TEXTURE9);gl.bindTexture(gl.TEXTURE_2D_ARRAY,volumePhotos);gl.activeTexture(gl.TEXTURE10);gl.bindTexture(gl.TEXTURE_2D,volumeFields);gl.activeTexture(gl.TEXTURE11);gl.bindTexture(gl.TEXTURE_2D,volumeTargetFields);}
 gl.uniform1f(u.strandDepth,strandDepth);
 if(hinge){
  const t=hinge.yawSign===0?Math.abs(requested.yaw):Math.max(0,requested.yaw*hinge.yawSign);
  const angle=hinge.angleDegrees*Math.PI/180*t*t*(3-2*t);
  gl.uniform4f(hingeUniform,...hinge.pivot,hinge.side,angle);
 }
 if(matteTexture){
  gl.activeTexture(gl.TEXTURE7);gl.bindTexture(gl.TEXTURE_2D,matteTexture);gl.uniform1i(matteSampler,7);
  const yaw=Math.max(0,requested.yaw*matte.yawSign),base=yaw*yaw*(3-2*yaw);
  gl.uniform2f(mattePhase,base**(matte.curve[0]+.55*(1-yaw)**6),base**(matte.curve[1]+.7*(1-yaw)**5));
 }
 const volumePose=volumePhotos?projectRearPose():{projection:[0,0,0],opacity:0},volumeOpacity=volumePose.opacity;
 gl.uniform1i(u.volumePhotos,volumePhotos?9:6);gl.uniform1i(u.volumeFields,volumeFields?10:2);gl.uniform1i(u.volumeTargetFields,volumeTargetFields?11:4);gl.uniform1f(u.volumeLayer,volumePose.layer??(requested.yaw<0?0:1));gl.uniform1f(u.volumeGain,1);
 gl.frontFace(gl.CCW);
 gl.uniform1i(u.terminalCapCount,terminalCaps.length);
 gl.uniform4fv(u['terminalCapBox[0]'],terminalCapBoxes);
 gl.uniform1fv(u['terminalCapSide[0]'],terminalCapSides);
 if(rimTexture){gl.activeTexture(gl.TEXTURE12);gl.bindTexture(gl.TEXTURE_2D,rimTexture);}
 if(fiberFields){gl.activeTexture(gl.TEXTURE13);gl.bindTexture(gl.TEXTURE_2D,fiberFields);}
 gl.uniform1i(u.fiberFields,fiberFields?13:2);const fy=Math.sin(requested.yaw*m.calibration.requestedDegreesPerUnit.yaw*Math.PI/180)/Math.sin(m.calibration.requestedDegreesPerUnit.yaw*Math.PI/180),fp=Math.sin(requested.pitch*m.calibration.requestedDegreesPerUnit.pitch*Math.PI/180)/Math.sin(m.calibration.requestedDegreesPerUnit.pitch*Math.PI/180);gl.uniform4f(u.fiberWeights,fiberFields?Math.max(0,-fy):0,fiberFields?Math.max(0,fy):0,fiberFields?Math.max(0,-fp):0,fiberFields?Math.max(0,fp):0);
 if(fiberTexture){gl.activeTexture(gl.TEXTURE15);gl.bindTexture(gl.TEXTURE_2D,fiberTexture);}
 gl.uniform1i(u.fiberMask,fiberTexture?15:2);gl.uniform1f(u.fiberGain,fiberTexture?m.hairVolume.fiberRegistration.gain:0);
 gl.uniform1i(u.rimMask,rimTexture?12:2);gl.uniform1f(u.rimSide,requested.yaw<0?1:-1);
 gl.uniform1f(u.rimStrength,rimTexture?hairRimStrength(hairRelief?Math.min(24,Math.hypot(requested.yaw*m.calibration.requestedDegreesPerUnit.yaw,requested.pitch*m.calibration.requestedDegreesPerUnit.pitch)):requested.yaw*m.calibration.requestedDegreesPerUnit.yaw,volumeOpacity,m.hairVolume.rimBlend):0);
 gl.uniform1i(u.hairRelief,hairRelief?1:0);gl.uniform3f(u.hairAngles,-requested.yaw*m.calibration.requestedDegreesPerUnit.yaw*Math.PI/180,requested.pitch*m.calibration.requestedDegreesPerUnit.pitch*Math.PI/180,requested.roll*6*Math.PI/180);gl.uniform2fv(u.rimDirection,volumePose.rimDirection??[0,0]);
 const hermiteGeometry=terminalHermite&&volumeOpacity>0?terminalHermite.update(surface,volumePose):null,profiles=hermiteGeometry?.profiles??[];
 gl.uniform1i(u.terminalProfileCount,profiles.length);gl.uniform2f(u.terminalFrameSize,renderWidth,renderHeight);gl.uniform2f(u.terminalSourceSize,m.size[0],m.size[1]);
 gl.uniform4fv(u['terminalProfile[0]'],[...profiles.flatMap(p=>[p.y0,p.y1,p.x0,p.x1]),...Array((4-profiles.length)*4).fill(0)]);
 gl.uniform4fv(u['terminalTangent[0]'],[...profiles.flatMap(p=>[p.m0,p.m1,p.side,p.connectedStart?1:0]),...Array((4-profiles.length)*4).fill(0)]);
 gl.uniform4fv(u['terminalProfileBox[0]'],[...profiles.flatMap(p=>p.cap.slice(0,4)),...Array((4-profiles.length)*4).fill(0)]);
 gl.uniform3fv(u.volumeProjection,volumePose.projection);gl.uniform1f(u.volumeOpacity,volumeOpacity);
 gl.uniform1i(u.hairRegistration,hairRegistration?1:0);gl.uniform1i(u.hairSurfaceMap,hairRegistration?14:15);if(hairRegistration&&volumeOpacity>0)updateHairChart();
 gl.viewport(0,0,renderWidth,renderHeight);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|(depthTexture?gl.DEPTH_BUFFER_BIT:0));// Hair uses headTarget, so speech cannot stretch the added rear mass.
 if(volumeOpacity>0){gl.uniform1i(u.volumePass,1);gl.drawElements(gl.TRIANGLES,indexCount,gl.UNSIGNED_INT,0);gl.clear(gl.DEPTH_BUFFER_BIT);gl.enable(gl.BLEND);gl.blendEquation(gl.FUNC_ADD);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);if(separateStrands){gl.uniform1i(u.volumePass,3);gl.drawElements(gl.TRIANGLES,indexCount,gl.UNSIGNED_INT,0);gl.clear(gl.DEPTH_BUFFER_BIT);}}
    if(hermiteGeometry){terminalHermite.render(hermiteGeometry,volumePose);gl.useProgram(program);gl.bindVertexArray(vao);gl.clear(gl.DEPTH_BUFFER_BIT);}
    const preserveCoverage=diagnosticAppearance===0&&volumeOpacity>0;
    gl.uniform1i(u.preserveHairCoverage,preserveCoverage?1:0);
    try {
     gl.uniform1i(u.volumePass,0);
     const drawFront=()=>gl.drawElements(gl.TRIANGLES,indexCount,gl.UNSIGNED_INT,0);
     if(preserveCoverage){
      rearSnapshot??=stage?.rearSnapshot??createRearSnapshot(gl,(texture,bytes)=>textureStorage.set(texture,bytes));
      const rearColor=rearSnapshot.capture(renderWidth,renderHeight,renderTarget);
      rearSnapshot.withBound(()=>{
       gl.uniform1i(u.rearCoverageImage,3);
       try {drawFront();}
       finally {gl.uniform1i(u.rearCoverageImage,2);}
      },rearColor);
     }else drawFront();
    } finally {
     gl.disable(gl.BLEND);
     if(depthTexture)gl.disable(gl.DEPTH_TEST);
    }
    if(diagnosticAppearance===0)observedHairCoverage?.render({width:renderWidth,height:renderHeight,target:renderTarget,referenceTexture,targetTexture});
    fringeOutline?.render(renderWidth,renderHeight,renderTarget,requested.yaw,requested.pitch,requested.roll);
   },
   resize(w,h){if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w>2048||h>2048)throw Error('Invalid render size');if(hairRegistration&&Math.max(w,h)>maxHairMapSize)throw Error('Hair registration target exceeds GPU limits');renderWidth=w;renderHeight=h;if(!renderTarget){if(canvas.width!==w)canvas.width=w;if(canvas.height!==h)canvas.height=h;}},
   dispose:cleanup,
  };
  let mouthBank;
  if(decoded.mouthBank){const banks=materialBanks.mouth;mouthBank={descriptor:m.mouthBank,banks,oralPixels:materialBanks.oralPixels,commissuralPixels:materialBanks.commissuralPixels,tileRects:decoded.mouthBank.tiles.map(entry=>mediaUploadRect(entry,256,256))};}
  const featureRects=decoded.rig.media.map(entry=>mediaUploadRect(entry,...m.size));
  const preparedEyes=materialBanks.preparedEyes;
  delete materialBanks.preparedEyes;
  features=await NativeFeatureRenderer.create(canvas,decoded.rig,materialBanks.features,{...options,signal,preparedEyes,programs:programs.features,cropMaterials:programs.cropMaterials,portraitRefinements,smoothLipContour,smoothLipMaterials,softLipBoundary,volumetricSpeech,roundedSpeech,oralDepth,oralFloor,oralTongue,oralRefinements,oralContact,upperEnamel,upperDentition,mouthBank,maximumSpeechOpening:m.calibration.speechOpeningResponse?.maximum,featureRects,researchBase:head,attachFeatures:referenceOnly,referenceOnly:false,refinedEyelids:true,motionLandmarks:m.motionRig?.landmarks,nativeIris:m.nativeIris,nativeIrisRadii:m.nativeIrisRadii,nativeNose:m.nativeNose,referenceIris:true,referenceEyeAppearance:!!(m.motionRig?.lateralDepth||m.motionRig?.surfaceDepth)});
  // The live renderer needs texture handles after its initial uploads.
  materialBanks=undefined;
  const degrees=m.calibration.requestedDegreesPerUnit;
  const composition=createPortraitComposition(canvas,gl,features,value=>{renderTarget=value;},
   options.frontHair,options.alternatePhoto,decoded.neckSkinContact,()=>({
    yaw:(requested.yaw??0)*degrees.yaw,pitch:(requested.pitch??0)*degrees.pitch,roll:requested.roll*6,
   }));
  function canUpdateMakeup(targets){
   if(diagnosticAppearance||targets.has('volume'))return false;
   return !(targets.has('mouth')||targets.has('commissural')||targets.has('oral'))||features.canUpdateMouthMakeup;
  }
  function updateMakeup(materials,targets){
   if(disposed||gl.isContextLost())throw Error('Portrait renderer is not ready');
   gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
   for(const [group,unit,texture,bank] of [['portrait',6,photos,materials.photo],['face',8,facePhotos,materials.face]]){
    if(targets.has(group))uploadMakeupLayers(gl,unit,texture,768,bank,targets.get(group),0,group==='face'?faceMaterial?.region:undefined);
   }
   if(attachment&&(targets.has('portrait')||targets.has('mouth'))){
    const clean=cleanLabialReference(materials.photo[0],materials.mouth[attachment.textureId],attachment.sourceBox);
    const rect=targets.get('portrait')?.find(([i])=>i===0)?.[1]??[0,0,768,768];
    uploadMakeupLayers(gl,6,photos,768,[clean],[[0,rect]],1);
   }
   features.updateMakeup(materials,targets);
   const error=gl.getError();
   if(error!==gl.NO_ERROR)throw Error('Portrait makeup texture update failed: '+error);
  }
  // Nominal storage of owned textures only. This follows lazy allocations and
  // resize; buffers, renderbuffers, default framebuffer and driver overhead are excluded.
  const backend={projectHairPoint(point,layer){if(disposed)throw Error('Stable portrait renderer disposed');return projectHairPoint(point,layer);},projectSurfacePoint(point){if(disposed)throw Error('Stable portrait renderer disposed');return head.projectReferencePoint(point);},projectHeadPoint(point){if(disposed)throw Error('Stable portrait renderer disposed');return head.projectHeadPoint(point);},independentHeadAxes,preserveSpeechSmile:options.preserveSpeechSmile!==false,angularLimits:Object.freeze({...m.calibration.requestedDegreesPerUnit}),get mouthDiagnostics(){return features.mouthDiagnostics;},get state(){return features.state;},stats:Object.freeze({...decoded.stats,get gpuTextureBytes(){return disposed?0:[...textureStorage.values()].reduce((total,bytes)=>total+bytes,0)+features.gpuTextureBytes+composition.textureBytes;}}),get motionDiagnostics(){return {supported:true,maximumProjectionResidualPx:surface?.maximumResidual??null,nativeDepth:surface?.depth??null,hairRegistration:hairRegistration?'current-pose-gpu-chart':'cardinal-fields',observedHead:observedBindings?{bindings:observedBindings,nodeWeights:Array.from(surface.observedHeadWeights),photographCount:observedPhotographs?.count??0,photoBytes:observedPhotographs?.photoBytes??0,atlasBytes:observedPhotographs?.atlasBytes??0,mapBytes:observedPhotographs?.mapBytes??0,referenceTextureBytes:referenceFieldBytes}:null,peripheralStrands:strandDiagnostics,hairEdges:edgeDiagnostics,portraitRefinements,eyes:features.eyeDiagnostics,brows:surface?.browDiagnostics??null,speech:surface?.speechDiagnostics??null,lowerFace:surface?.lowerFaceDiagnostics??null,rollDegreesPerUnit:6,controls:{...requested}};},productionAccepted:false,setControls(c){c=calibratedSpeechControls(c,m.calibration.speechOpeningResponse);const {roll=0,brow=0,speechOpening=(c.jawOpen>0?c.jawOpen:-.16),speechWidth=0,speechProtrusion=0,speechJaw,...local}=c;if(!Number.isFinite(speechProtrusion)||speechProtrusion<0||speechProtrusion>1||(speechJaw!==undefined&&(!Number.isFinite(speechJaw)||speechJaw<0||speechJaw>1)))throw Error("Invalid independent articulation");if(speechOpening!==undefined&&(!Number.isFinite(speechOpening)||speechOpening<-.160001||speechOpening>1||!Number.isFinite(speechWidth)||Math.abs(speechWidth)>1))throw Error('Invalid speech articulation');for(const [key,value] of Object.entries({roll,brow}))if(!Number.isFinite(value)||Math.abs(value)>1)throw Error('Invalid '+key);const observed=observedControlForAngles({...local,...(speechOpening===undefined?{}:{speechOpening,speechWidth})},m.calibration,{independentAxes:independentHeadAxes});const result=features.setControls({...observed,speechJaw});requested={yaw:c.yaw,pitch:c.pitch,roll,brow,speechOpening,speechWidth,speechProtrusion,speechJaw};return result;},setComposition(factory){composition.set(factory);},transferCompositionTo(next){return composition.transferTo(compositionManagers.get(next));},render(){if(diagnosticAppearance){stage?.begin(canvas);head.render();stage?.present(canvas);}else composition.render();},resize(w,h){composition.resize(w,h);},dispose(){try{composition.dispose();}finally{features.dispose();}}};
  const result=Object.assign(backend,{canUpdateMakeup,updateMakeup,setHeadOverlay:composition.setHeadOverlay,retainMouthMaterials:()=>features.retainMouthMaterials()});
  compositionManagers.set(result,composition);
  return result;
 }catch(error){features?.dispose();cleanup();throw error;}
 finally{programs?.dispose();}
}
