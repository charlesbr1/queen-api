import {compileBankObservedContact,projectObservedContact,projectFirstPositiveContact} from './observed-contact-projection.mjs';
import {closedContactApertureIncrease} from './observed-closed-contact.mjs';
import {MATERIAL_TRANSPORT_GLSL} from './mouth-material-transport.mjs';
import {commonCanthalFrame} from '../nodal2d/canthal-frame.mjs';
import {compileObservedMobileLabial,usesNativeLocalSkin} from './observed-mobile-labial.mjs';
import {createMobileLabialProjector} from './mobile-labial-cache.mjs';
import {APERTURE_RIBBON_MATERIAL_GLSL,APERTURE_RIBBON_UNIFORMS,uploadApertureRibbon} from './aperture-ribbon-material.mjs';
import {observedAperture,usesNativeNarrowAperture} from "./observed-oral-calibration.mjs";
import {prepareEyeGazeMaterials,featureEyeSources,EYE_GAZE_SIZE,EYE_GAZE_BYTES,EYE_GAZE_LAYERS,EYE_GAZE_GLSL,EYE_APERTURE_GLSL} from './eye-gaze-material.mjs';
import {releasePortraitProgram,submitSharedPortraitProgram} from './shader-program.mjs';
import {portraitGL,portraitStage} from './portrait-stage.mjs';
import {compactShader} from './compact-shader.mjs';
import {alignColorChart,paddedChartRegion,rgbaChart,uploadMakeupLayers,uploadPortraitColor} from './makeup-texture.mjs';
import {speechRoundedApertureGain,roundSpeechInnerContour} from './speech-rounding.mjs';
// Native FLUX expressions with continuous eyelid occlusion. Diagnostic contract.
import {MouthBankRenderer,submitMouthBankProgram} from './MouthBankRenderer.mjs';
import {speechApertureIncrease} from './speech-aperture.mjs';
import {decodeNodalMedia} from '../nodal2d/media.mjs';
import {fromFeaturePoint,toFeaturePoint,featureFrame} from '../nodal2d/local-features.mjs';
import {mouthWidthControl,mouthCornerControl,MOUTH_WIDTH_GLSL} from './mouth-shape.mjs';
import {smileCheekAmount} from './smile-cheek.mjs';
import {cornealReflectionOffset,CornealReflectionResponse} from './corneal-reflection.mjs';
import {binocularGazeOffset,EYE_GAZE_SCALE} from './ocular-optics.mjs';

// Extend only the eye patch support below its original feathered boundary.
// This changes raster coverage, not the portrait surface or the eyelid aperture.
const VS=`#version 300 es
precision highp float;
layout(location=0) in vec2 coordinate;
uniform vec4 targetFrame;uniform vec2 imageSize;uniform vec2 extent;uniform mediump int channel;uniform float amount;
out vec2 localPoint;
void main(){localPoint=coordinate*extent;if(channel==0)localPoint.y+=max(coordinate.y,0.)*.30*smoothstep(0.,.15,amount);vec2 p=targetFrame.xy+vec2(localPoint.x*targetFrame.z-localPoint.y*targetFrame.w,localPoint.x*targetFrame.w+localPoint.y*targetFrame.z);
gl_Position=vec4(p.x/imageSize.x*2.-1.,1.-p.y/imageSize.y*2.,0.,1.);}`;
const FS=`#version 300 es
precision highp float;precision highp sampler2DArray;
in vec2 localPoint;out vec4 color;
uniform sampler2DArray banks;uniform vec2 imageSize;uniform vec2 extent;
uniform sampler2D restImage;uniform float oralReveal;uniform float mouthStretch;uniform vec4 targetFrame;uniform vec2 restContour[8];
uniform int sources;uniform int vertices;uniform int channel;uniform float amount;
uniform vec2 eyeContours[32];uniform int eyeVertices;
uniform vec2 pupils[4];uniform vec2 livePupil;uniform float noseFloor;
uniform float browCeiling;uniform int refinedEyelids;uniform vec2 gazeOffset;uniform vec2 cornerOffset;
uniform float winkCheek;
uniform int referenceIris;uniform vec4 referenceEyeFrame;uniform vec3 referencePupil;uniform float liveIrisRadius;
uniform ivec4 baseLayers;uniform ivec4 editLayers;uniform vec4 weights;
uniform vec4 frames0[4];uniform vec4 frames1[4];uniform vec2 contours0[32];uniform vec2 contours1[32];uniform vec2 liveContour[8];
${MOUTH_WIDTH_GLSL.replace('float amplitude=mouthCorner*', 'float amplitude=clamp(mouthCorner+mix(cornerOffset.y,cornerOffset.x,smoothstep(-.08,.08,p.x)),-1.,1.)*').replace('if(mouthCorner==0.||','if((mouthCorner==0.&&cornerOffset==vec2(0.))||')}
vec2 contourPoint(int k,int source,int end){return source==-5?eyeContours[16+k]:(source==-4?eyeContours[k]:(source==-2?restContour[k]:(source<0?liveContour[k]:(end==0?contours0[source*8+k]:contours1[source*8+k]))));}
float interiorSlope(float a,float b,float ha,float hb){if(a*b<=0.)return 0.;float wa=2.*hb+ha,wb=hb+2.*ha;return (wa+wb)/(wa/a+wb/b);}
float endpointSlope(float a,float b,float ha,float hb){float m=((2.*ha+hb)*a-ha*b)/(ha+hb);if(m*a<=0.)return 0.;return a*b<0.?sign(a)*min(abs(m),3.*abs(a)):m;}
float lidSegment(float x,int k,int source,int end){
 int count=source<=-4?eyeVertices:vertices,j=(k+1)%count,halfCount=count/2;vec2 a=contourPoint(k,source,end),b=contourPoint(j,source,end);
 vec2 before=contourPoint((k+count-1)%count,source,end),after=contourPoint((j+1)%count,source,end);
 float dx=b.x-a.x,h=abs(dx),d=(b.y-a.y)/dx,m0=d,m1=d;
 if(k%halfCount==0){float hn=abs(after.x-b.x),dn=(after.y-b.y)/(after.x-b.x);m0=endpointSlope(d,dn,h,hn);}else{float hp=abs(a.x-before.x),dp=(a.y-before.y)/(a.x-before.x);m0=interiorSlope(dp,d,hp,h);}
 if(k%halfCount==halfCount-1){float hp=abs(a.x-before.x),dp=(a.y-before.y)/(a.x-before.x);m1=endpointSlope(d,dp,h,hp);}else{float hn=abs(after.x-b.x),dn=(after.y-b.y)/(after.x-b.x);m1=interiorSlope(d,dn,h,hn);}
 float t=clamp((x-a.x)/dx,0.,1.),t2=t*t,t3=t2*t;
 return (2.*t3-3.*t2+1.)*a.y+(t3-2.*t2+t)*dx*m0+(-2.*t3+3.*t2)*b.y+(t3-t2)*dx*m1;
}
vec2 bounds(float x,int source,int end){float lo=1e5,hi=-1e5;int count=source<=-4?eyeVertices:vertices;
 for(int k=0;k<16;k++){if(k>=count)break;int j=(k+1)%count;
 vec2 a=contourPoint(k,source,end),b=contourPoint(j,source,end);
 if(x>=min(a.x,b.x)&&x<=max(a.x,b.x)&&abs(b.x-a.x)>1e-7){float y=channel==0?lidSegment(x,k,source,end):mix(a.y,b.y,(x-a.x)/(b.x-a.x));lo=min(lo,y);hi=max(hi,y);}}
 return lo==1e5?vec2(0.):vec2(lo,hi);}
float warpY(float y,vec2 live,vec2 src){float top=-extent.y,bottom=extent.y;
 if(y<live.x)return mix(top,src.x,(y-top)/max(1e-5,live.x-top));
 if(y>live.y)return mix(bottom,src.y,(y-bottom)/min(-1e-5,live.y-bottom));
 return mix(src.x,src.y,(y-live.x)/max(1e-5,live.y-live.x));}
vec2 sourceUV(vec2 p,vec4 f){return (f.xy+vec2(p.x*f.z-p.y*f.w,p.x*f.w+p.y*f.z))/imageSize;}
${EYE_GAZE_GLSL}
vec2 stretchedMouth(vec2 p){if(mouthStretch==0.)return p;float w=(1.-smoothstep(.45,.80,abs(p.x)))*(1.-smoothstep(.12,.45,abs(p.y-.03)));return vec2(p.x,.03+(p.y-.03)/(1.+.20*mouthStretch*w));}
void main(){vec2 p=channel==1?mouthWidthPoint(mouthCornerPoint(stretchedMouth(localPoint))):localPoint,live=channel==0?vec2(0.):bounds(p.x,-1,0);float oralWeight=oralReveal<0.?smoothstep(0.,.08,amount):oralReveal;
 // Share the photographed lid curves between the aperture, feather and donors.
 vec2 eyeRest=vec2(0.),eyePhoto=vec2(0.),eyeClosed[4];
 if(channel==0){eyePhoto=bounds(p.x,-5,0);eyeRest=gazeLidFollow(eyePhoto,p.x);float closure=0.;for(int s=0;s<4;s++){if(s>=sources)break;vec2 b=bounds(p.x,s,1);eyeClosed[s]=b;closure+=(b.x+b.y)*.5*weights[s];}live=vec2(mix(eyeRest.x,closure,amount),mix(eyeRest.y,closure,refinedEyelids==1?amount+.35*amount*(1.-amount):amount));}
 float edge=1.-smoothstep(.72,1.,length(channel==0?p/extent:(p-vec2(0.,.08))/vec2(.82,.50)));
 if(channel==0){float opening=(1.-smoothstep(.54,.66,abs(p.x)))*smoothstep(eyeRest.x-.16,eyeRest.x-.08,p.y)*(1.-smoothstep(eyeRest.y+.08,eyeRest.y+.16,p.y));edge=max(edge,opening);}
 // Cover the open-photo lower-lid fold as the closed donor takes over.
 // Keep the original warp extent: enlarging that extent would stretch the lid.
 if(channel==0&&refinedEyelids==1){float lowerSkin=(1.-smoothstep(.44,.70,abs(p.x)))*(1.-smoothstep(.40,.76,p.y))*smoothstep(live.y-.06,live.y+.06,p.y);edge=max(edge,lowerSkin*smoothstep(.15,1.,amount));}
 // Lift and gather the outer cheek on the winking side. Fade into the
 // photographed lower lid and keep the deformation off the iris and canthi.
 float cheek=0.;
 if(channel==0&&winkCheek!=0.){
  vec2 q=(p-vec2(sign(winkCheek)*.22,.48))/vec2(.57,.32);
  cheek=smoothstep(.08,.87,abs(winkCheek))*(1.-smoothstep(.14,1.,length(q)))*smoothstep(live.y+.10,live.y+.25,p.y);
 }
 float eyePixelFootprint=fwidth(p.y);
 float aa=max(.001,.6*eyePixelFootprint),aax=max(.001,.6*fwidth(p.x));
 if(edge<=0.&&cheek<=0.)discard;
 // The full photographic eyelid curve owns the opening; no rectangular
 // expansion is needed to cover an iris cut by the former six-point polygon.
 float interior=smoothstep(-aa,aa,p.y-live.x)*smoothstep(-aa,aa,live.y-p.y)*(1.-smoothstep(.5-aax,.5+aax,abs(p.x)));
${EYE_APERTURE_GLSL}
 vec4 combined=vec4(0.);float xInfluence=1.-smoothstep(.48,.72,abs(p.x));
 for(int s=0;s<4;s++){if(s>=sources)break;
  vec2 b0=channel==0?bounds(p.x,-4,0):bounds(p.x,s,0),b1=channel==0?eyeClosed[s]:bounds(p.x,s,1);
  vec2 uv0=sourceUV(vec2(p.x,mix(p.y,warpY(p.y,live,b0),xInfluence)),frames0[s]);
  vec2 uv1=sourceUV(vec2(p.x,mix(p.y,warpY(p.y,live,b1),xInfluence)),frames1[s]);
  vec4 a=texture(banks,vec3(uv0,float(baseLayers[s]))),b=texture(banks,vec3(uv1,float(editLayers[s])));vec4 shade=mix(a,b,amount);
  if(channel==0){
   float closure=(b1.x+b1.y)*.5;
   // The closed photograph shows the full downward lash length. Project
   // it shorter while the upper lid is raised, independently of gaze.
   // Lash tips rotate with the lid before pointing down. Linear scaling
   // brought their full photographed length into the opening too early.
   float lashProjection=mix(.18,1.,1.-cos(amount*1.57079633));
   float upperY=p.y<live.x?mix(-extent.y,closure,(p.y+extent.y)/max(.001,live.x+extent.y)):closure+(p.y-live.x)/lashProjection;
   vec4 upperSkin=texture(banks,vec3(sourceUV(vec2(p.x,mix(p.y,upperY,xInfluence)),frames1[s]),float(editLayers[s])));
   // The photograph owns the rim texture; the aperture follows the globe.
   vec4 iris=texture(banks,vec3(sourceUV(p+pupils[s]-livePupil,frames0[s]),float(baseLayers[s])));
   if(referenceIris==1){
    vec2 q=(p-livePupil)*referencePupil.z/max(liveIrisRadius,.001)+referencePupil.xy;
    vec4 original=texture(banks,vec3(sourceUV(q,referenceEyeFrame),0.));
    float ring=1.-smoothstep(.86,1.04,length(p-livePupil)/max(liveIrisRadius,.001));iris=mix(iris,original,ring);
    // The dense aperture follows the photographed eyelid. Its feathered
    // coverage leaves the original lash rim in front of the ocular material.
    iris=mix(iris,vec4(ocular.rgb,1.),ocular.a);
   }
   // The closed photograph already contains the upper lashes. Using it for
   // the lower lid at half closure, then laying upperSkin on top, counted
   // that lash band twice. Keep the measured open lower lid while the moving
   // upper layer owns the lashes; hand over to the closed photo only once.
   float closedPhoto=refinedEyelids==1?smoothstep(.78,1.,amount):smoothstep(.15,1.,amount);
   // Relax the skin below the lash fringe progressively; the lash contact
   // keeps its later handover so the upper lashes are never counted twice.
   if(refinedEyelids==1)closedPhoto=max(closedPhoto,smoothstep(.15,1.,amount)*smoothstep(live.y+.12,live.y+.24,p.y));
   shade=mix(mix(a,b,closedPhoto),iris,interior*aperture);
   // At rest the photographed lid already contains the lashes.
   if(amount>0.){
    vec3 below=texture(banks,vec3(sourceUV(vec2(p.x,closure+.26),frames1[s]),float(editLayers[s]))).rgb;
    vec3 root0=texture(banks,vec3(sourceUV(vec2(p.x,closure+.012),frames1[s]),float(editLayers[s]))).rgb;
    vec3 root1=texture(banks,vec3(sourceUV(vec2(p.x,closure+.040),frames1[s]),float(editLayers[s]))).rgb;
    vec3 luma=vec3(.2126,.7152,.0722),ink=min(root0,root1);
    float background=dot(below,luma),foreground=min(dot(ink,luma),background*.30);
    float lashAlpha=clamp((background-dot(upperSkin.rgb,luma))/max(.035,background-foreground),0.,1.);
    // Remove the photographed skin from antialiased lash tips. Keeping that
    // skin in their RGB creates a beige veil over the iris during a blink.
    vec3 lashRGB=clamp(upperSkin.rgb-below*(1.-lashAlpha),vec3(0.),vec3(.16)*lashAlpha);
    float clean=smoothstep(.10,.30,lashAlpha);
    float upperOpaque=1.-smoothstep(live.x-aa,live.x+aa,p.y);
    float lidPhase=smoothstep(0.,.2,amount);
    shade=mix(shade,upperSkin,upperOpaque*lidPhase);
    // A lash is longer than the opaque lid rim. Its individual coverage may
    // extend into the aperture; neither the iris nor a narrow lid mask clips it.
    float closedLashes=closedPhoto*(1.-interior*aperture);
    float fringe=(1.-upperOpaque)*(1.-smoothstep(.16,.23,(p.y-live.x)/lashProjection))*lidPhase*(1.-closedLashes);
    shade.rgb=shade.rgb*(1.-lashAlpha*clean*fringe)+lashRGB*clean*fringe;
   }
  }else{
   // Reveal an upper-anchored oral texture without scaling the teeth vertically.
   vec2 oralPoint=vec2(p.x,b1.x+p.y-live.x);
   vec4 oral=texture(banks,vec3(sourceUV(oralPoint,frames1[s]),float(editLayers[s])));
   shade=mix(shade,oral,interior*oralWeight);
  }
  combined+=shade*weights[s];
 }
 if(channel==1){
  vec2 rest=bounds(p.x,-2,0),q=vec2(p.x,mix(p.y,warpY(p.y,live,rest),xInfluence));
  vec2 uv=sourceUV(q,targetFrame);vec4 photo=texture(restImage,vec2(uv.x,1.-uv.y));
  vec4 skin=mix(photo,combined,smoothstep(0.,.5,amount));
  combined=mix(skin,combined,interior*oralWeight);

 }
 float coverage=edge;if(channel==0&&refinedEyelids==1)coverage*=smoothstep(browCeiling,browCeiling+.08,p.y);if(channel==1)coverage*=smoothstep(noseFloor+.02,noseFloor+.10,p.y);color=combined*coverage;
 if(cheek>0.){
  vec2 uv=sourceUV(p+vec2(sign(winkCheek)*.055,.15)*cheek,targetFrame);
  color=mix(color,texture(restImage,vec2(uv.x,1.-uv.y)),cheek);
 }
}`;

// The reference and eye shaders remain byte-identical without the explicit
// measured-contact contract. Only physical mouth coverage changes here.
export function nativeFeatureFragmentSource(physicalContact=false,mobileLabial=false){
 if(!physicalContact)return FS;
 const source=FS.replace('uniform sampler2DArray banks;', 'uniform bool physicalContact;uniform bool physicalContourActive;uniform float physicalCentreShift;uniform vec2 physicalReferenceContour[8];uniform vec2 physicalRestContour[8];uniform sampler2DArray banks;')
  .replace('vec2 contourPoint(int k,int source,int end){', 'vec2 contourPoint(int k,int source,int end){if(channel==1&&physicalContourActive){if(source==-2)return physicalRestContour[k];if(source==0&&end==0)return physicalReferenceContour[k];}')
  .replaceAll('vec2 a=contourPoint(k,source,end),b=contourPoint(j,source,end);', 'int aIndex=k,bIndex=j;if(channel==1&&source==-1&&k>=4){aIndex=(8-(k-4))%8;bIndex=7-(k-4);}vec2 a=contourPoint(aIndex,source,end),b=contourPoint(bIndex,source,end);')
  .replace('return lo==1e5?vec2(0.):vec2(lo,hi);}', 'return lo==1e5?vec2(0.):(channel==1&&source==-1&&physicalContact?vec2(lo):vec2(lo,hi));}')
  .replace('float warpY(float y,vec2 live,vec2 src){', `${MATERIAL_TRANSPORT_GLSL}
bool observedMouthDomain(float x,int source,int end){return x>=contourPoint(0,source,end).x&&x<=contourPoint(4,source,end).x;}
vec2 mouthTransportBounds(float x,int source,int end){
 if(channel!=1||observedMouthDomain(x,source,end))return bounds(x,source,end);
 bool right=x>contourPoint(4,source,end).x;int k=right?4:0;
 vec2 corner=contourPoint(k,source,end),a=contourPoint(right?3:1,source,end),b=contourPoint(right?5:7,source,end);
 float slope=.5*((corner.y-a.y)/(corner.x-a.x)+(corner.y-b.y)/(corner.x-b.x));
 return vec2(materialTransportTail(x,corner,slope,.72));
}
float warpY(float y,vec2 live,vec2 src){`)
  .replace('live=channel==0?vec2(0.):bounds(p.x,-1,0);','live=channel==0?vec2(0.):mouthTransportBounds(p.x,-1,0);')
  .replace('vec2 b0=channel==0?bounds(p.x,-4,0):bounds(p.x,s,0),b1=channel==0?eyeClosed[s]:bounds(p.x,s,1);','vec2 b0=channel==0?bounds(p.x,-4,0):mouthTransportBounds(p.x,s,0),b1=channel==0?eyeClosed[s]:mouthTransportBounds(p.x,s,1);')
  .replace('vec2 rest=bounds(p.x,-2,0),q=', 'vec2 rest=mouthTransportBounds(p.x,-2,0),q=')
  .replace('vec4 combined=vec4(0.);float xInfluence=', `if(channel==1&&!observedMouthDomain(p.x,-1,0))interior=0.;
 vec4 combined=vec4(0.);float xInfluence=`)
  .replace('float edge=1.-smoothstep(.72', 'if(channel==1)live+=physicalCentreShift*(1.-smoothstep(0.,.5,abs(p.x)));\n float edge=1.-smoothstep(.72')
  .replace('float interior=smoothstep(-aa,aa,p.y-live.x)*smoothstep(-aa,aa,live.y-p.y)*', 'float interior=(channel==1?clamp(smoothstep(-aa,aa,p.y-live.x)-smoothstep(-aa,aa,p.y-live.y),0.,1.):smoothstep(-aa,aa,p.y-live.x)*smoothstep(-aa,aa,live.y-p.y))*');
 if(!mobileLabial)return source;
 return source.replace('uniform sampler2DArray banks;',`${APERTURE_RIBBON_MATERIAL_GLSL}\nuniform sampler2DArray banks;`)
  .replace('vec2 bounds(float x,int source,int end){','vec2 bounds(float x,int source,int end){if(channel==1&&source==-1&&apertureRibbonActive)return apertureRibbonDomain(x)?apertureRibbonSample(x).xy:vec2(0.);')
  .replace('float interior=(channel==1?', 'float interior=(channel==1&&apertureRibbonActive&&apertureRibbonDomain(p.x)?apertureIntervalCoverage(p.y,(live.x+live.y)*.5,apertureRibbonSample(p.x).z,aa):channel==1?');
}

const REFERENCE_EYE_WEIGHTS=new Float32Array([1,0,0,0]);
const nativeFragments=[];
const FULL_NATIVE_BANK=new Float32Array(4);

function submitNativeFeatureProgram(gl,observedContact,mobileLabial,cropMaterials,canthalClosure,localSkin){
 const lashJoin=canthalClosure==='photographic-lash-join-v3';
 const photographicCorner=lashJoin||canthalClosure==='photographic-open-corner-v2';
 const index=Number(lashJoin)*64+Number(photographicCorner)*32+Number(localSkin)*16+Number(Boolean(canthalClosure))*8+Number(cropMaterials)*4+Number(observedContact)*2+Number(mobileLabial);
 let fragment=nativeFragments[index];
 if(!fragment){
  let source=nativeFeatureFragmentSource(observedContact,mobileLabial);
  if(localSkin)source=source.replace('if(channel==1)coverage*=smoothstep(noseFloor+.02,noseFloor+.10,p.y);',`
 if(channel==1){
  coverage*=smoothstep(noseFloor+.02,noseFloor+.10,p.y);
  float distance=abs(p.y-(live.x+live.y)*.5)-(live.y-live.x)*.5;
  coverage*=(1.-smoothstep(.49,.57,abs(p.x)))*(1.-smoothstep(.12,.26,distance));
 }`);
  if(canthalClosure)source=source.replace('shade=mix(mix(a,b,closedPhoto),iris,interior*aperture);',`
   // As the aperture narrows, the measured closed donor owns its corners.
   // Do not retain a sliver of the open photo across the lid contact.
   float canthal=smoothstep(.30,.46,abs(p.x))*smoothstep(.26,.60,amount)
    *(1.-smoothstep(.08,.16,abs(p.y-closure)));
   shade=mix(mix(a,b,max(closedPhoto,canthal)),iris,interior*aperture*(1.-canthal));`);
  if(photographicCorner)source=source.replace('vec4 upperSkin=texture(banks,vec3(sourceUV(vec2(p.x,mix(p.y,upperY,xInfluence)),frames1[s]),float(editLayers[s])));',`
   float donorY=mix(p.y,upperY,xInfluence);
   vec4 upperSkin=texture(banks,vec3(sourceUV(vec2(p.x,donorY),frames1[s]),float(editLayers[s])));
   // The closed donor includes a diagonal fold beside the lash. At partial
   // closure the lid warp pulls it up across the skin. Sample just outside
   // the fold above the moving rim; keep the rim and the full closed photo.
   float phase=smoothstep(.10,.34,amount)*(1.-smoothstep(.78,.98,amount));
   float side=smoothstep(.29,.46,abs(p.x))*(1.-smoothstep(.68,.77,abs(p.x)));
   float weight=phase*side*(1.-smoothstep(-.032,.008,p.y-live.x));
   if(weight>0.){
    vec2 clean=vec2(p.x+sign(p.x)*.10,donorY-.11);
    upperSkin=mix(upperSkin,texture(banks,vec3(sourceUV(clean,frames1[s]),float(editLayers[s]))),weight);
   }
  `).replace('color=combined*coverage;',`
 if(channel==0){
  // The head photograph owns the corner of the open eye. The moving
  // lid takes over progressively during a blink.
  float corner=smoothstep(.25,.48,abs(p.x));
  float blinkMix=smoothstep(.015,.40,amount);
  vec2 uv=sourceUV(p,targetFrame);
  combined=mix(combined,texture(restImage,vec2(uv.x,1.-uv.y)),corner*(1.-blinkMix));
 }
 color=combined*coverage;`);
  if(lashJoin){
   const fringe='shade.rgb=shade.rgb*(1.-lashAlpha*clean*fringe)+lashRGB*clean*fringe;';
   source=source.replace(fringe,fringe+`
   // The moving fringe meets the photographed corner in a narrow strip.
   // Use one donor there so the two lash lines do not form a step.
   float joinPhase=smoothstep(.09,.29,amount)*(1.-smoothstep(.82,.995,amount));
   float joinSide=smoothstep(.24,.49,abs(p.x))*(1.-smoothstep(.66,.80,abs(p.x)));
   float rimDistance=p.y-live.x;
   float joinStrip=smoothstep(-.079,.018,rimDistance)*(1.-smoothstep(.092,.20,rimDistance));
   float joinWeight=joinPhase*joinSide*joinStrip;
   if(joinWeight>0.){
    vec2 lashPoint=vec2(p.x,p.y+.045);
    vec4 cornerLash=texture(banks,vec3(sourceUV(lashPoint,frames1[s]),float(editLayers[s])));
    shade=mix(shade,cornerLash,joinWeight);
   }
   `);
  }
  if(cropMaterials)source=source.replaceAll('texture(banks,vec3(', 'sampleNativeBank(vec3(')
   .replace('void main(){vec2 p=', `uniform vec4 closedRegion;
vec4 sampleNativeBank(vec3 uv){
 if(closedRegion.z>0.){
  vec2 px=clamp(uv.xy*imageSize,vec2(.5),imageSize-.5);
  if(uv.z==1.)px=clamp(px-closedRegion.xy,vec2(.5),closedRegion.zw-.5)+vec2(0.,imageSize.y);
  uv=vec3(px/vec2(imageSize.x,imageSize.y+closedRegion.w),0.);
 }
 return texture(banks,uv);
}
void main(){vec2 p=`);
  fragment=nativeFragments[index]=compactShader(source);
 }
 return submitSharedPortraitProgram(gl,VS,fragment,'Native features');
}

/** Independent, bounded eye/mouth patches from native FLUX photographs. The
 * head fan always supplies hair, neck and shoulders. No expression is inferred
 * at an anchor missing its own native source. */
export class NativeFeatureRenderer {
 #reflectionResponse=new CornealReflectionResponse();#reflectionGain=1;#gazeOffset=new Float32Array(2);
 #nativeTextureBytes=0;#restTextureBytes=0;#restTextureSize=[0,0];#eyeTexture;#eyeMaterials=null;#eyeSources;#eyeBytes=0;#eyeContours=[];#eyeContourUniform=new Float32Array(64);
 #mouthBank;#refinedEyelids=false;#brows=null;#speechEyes=null;#apertureGain=0;#apertureIncrease=0;
 #observedContact=null;#mobileLabial=null;#projectMobileLabial=null;#physicalContact=null;#physicalRest=new Float32Array(16);
 #observedOralCalibration=null;#volumetricSpeech=false;#roundedSpeech=false;
 #referenceOnly=false;#attach=false;#canvas;#head;#gl;#program;#vao;#vb;#texture;#closedRegion;#u;#plan;#state='new';#loss;#width;#height;#materialSize;
 #irisData;#irisRadii;#referenceIris=false;#referenceEyeAppearance=false;#noseData;#noseFloor=0;#pupils=new Float32Array(8);#livePupil=new Float32Array(2);#restTexture;#frameRestTexture;#rest=new Float32Array(16);
 #count=0;#fields=new Int32Array(4);#weights=new Float32Array(4);#controls={jawOpen:0,blink:0,mouthWidth:0,mouthCorner:0,eyeHorizontal:0,eyeVertical:0,winkLeft:0,winkRight:0,mouthCornerLeft:0,mouthCornerRight:0};
 #f0=new Float32Array(16);#f1=new Float32Array(16);#c0=new Float32Array(64);#c1=new Float32Array(64);#live=new Float32Array(16);#target=new Float32Array(4);#base=new Int32Array(4);#edit=new Int32Array(4);
 constructor(canvas){this.#canvas=canvas;this.#loss=e=>{e.preventDefault();if(this.#state!=='disposed')this.#state='lost';};}
 static submitPrograms(gl,bank,cropMaterials=false,canthalClosure=false){
  const feature=submitNativeFeatureProgram(gl,Boolean(bank?.observedClosedContact),Boolean(bank?.observedMobileLabial),cropMaterials,canthalClosure,usesNativeLocalSkin(bank?.observedMobileLabial?.exteriorTransport));
  try{
   const mouth=bank?submitMouthBankProgram(gl,bank,cropMaterials):undefined;
   return {feature,mouth,async ready(signal){await Promise.all([feature.ready(signal),mouth?.ready(signal)]);},dispose(){feature.dispose();mouth?.dispose();}};
  }catch(error){feature.dispose();throw error;}
 }
 static async create(canvas,rig,banks,options={}){const r=new NativeFeatureRenderer(canvas);try{await r.#init(rig,banks,options);return r;}catch(e){r.dispose();throw e;}}
 // Nominal texel storage owned here; head and driver/framebuffer overhead are separate.
 get gpuTextureBytes(){return this.#state==='disposed'?0:this.#nativeTextureBytes+this.#eyeBytes+this.#restTextureBytes+(this.#mouthBank?.gpuTextureBytes??0);}
 get eyeDiagnostics(){return {materials:this.#eyeMaterials?.diagnostics??null,horizontal:this.#controls.eyeHorizontal,vertical:this.#controls.eyeVertical,gazeScale:[...EYE_GAZE_SCALE],apertureContourVertices:this.#eyeContours.map(c=>c.length)};}
 get mouthDiagnostics(){return {textureBank:this.#mouthBank?.diagnostics??null,frame:Array.from(this.#target),noseFloor:this.#noseFloor,width:this.#controls.mouthWidth,corner:this.#controls.mouthCorner,speechGeometry:Boolean(this.#controls.speechGeometry),apertureGain:this.#apertureGain,apertureIncreaseIOD:this.#apertureIncrease,physicalMaterialDatum:this.#physicalContact?{referenceContour:Array.from(this.#physicalContact.referenceContactContour),restContour:Array.from(this.#physicalRest)}:null};}
 get state(){return this.#state==='ready'&&this.#head.state!=='ready'?this.#head.state:this.#state;}
 async #init(rig,banks,options){
  this.#observedContact=options.mouthBank?.descriptor?.observedClosedContact?compileBankObservedContact(options.mouthBank.descriptor,commonCanthalFrame(options.motionLandmarks)):null;
  this.#mobileLabial=options.mouthBank?.descriptor?.observedMobileLabial?compileObservedMobileLabial(options.mouthBank.descriptor.observedMobileLabial,options.mouthBank.descriptor):null;
  if(this.#mobileLabial)this.#projectMobileLabial=createMobileLabialProjector(this.#mobileLabial);
  this.#observedOralCalibration=options.observedOralCalibration??null;this.#volumetricSpeech=Boolean(options.volumetricSpeech);this.#roundedSpeech=Boolean(options.roundedSpeech);this.#refinedEyelids=Boolean(options.refinedEyelids);if(options.motionLandmarks)this.#brows=[[70,63,105,66,107],[336,296,334,293,300]].map(ids=>ids.map(i=>options.motionLandmarks[i].slice(0,2).map(v=>v*768)));
  if(options.motionLandmarks){const p=options.motionLandmarks;this.#speechEyes=[[33,133],[263,362]].map(([a,b])=>[(p[a][0]+p[b][0])*384,(p[a][1]+p[b][1])*384]);}
  this.#referenceOnly=Boolean(options.referenceOnly);this.#attach=Boolean(options.attachFeatures);this.#plan=rig.plan;this.#irisData=options.nativeIris;this.#irisRadii=options.nativeIrisRadii;this.#referenceIris=Boolean(options.referenceIris);this.#referenceEyeAppearance=Boolean(options.referenceEyeAppearance);this.#noseData=options.nativeNose;const m=rig.manifest,info=this.#plan.info;banks=banks??await decodeNodalMedia(rig,options);
  if(!Array.isArray(banks)||banks.length!==info.n)throw new TypeError('One bounded native RGBA bank per observation required');
  this.#materialSize=m.size;
  for(const [index,bank] of banks.entries()){
   const chart=rgbaChart(bank,...m.size);
   if(!chart||(!(bank instanceof Uint8Array)&&(index===0||!options.featureRects?.[index])))throw new TypeError('One bounded native RGBA bank per observation required');
   const pixels=chart.pixels;
   for(let i=0;i<pixels.length;i+=4)if(pixels[i]>pixels[i+3]||pixels[i+1]>pixels[i+3]||pixels[i+2]>pixels[i+3])throw new RangeError('Native feature RGBA must be premultiplied');
  }
  this.#head=options.researchBase;if(!this.#head)throw new Error('Shared portrait surface required');
  const gl=this.#gl=portraitGL(this.#canvas);this.#canvas.addEventListener('webglcontextlost',this.#loss);
  if(gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS)<info.n)throw new RangeError('Insufficient native texture layers');
  this.#program=options.programs?.feature.take()??submitNativeFeatureProgram(gl,!!this.#observedContact,!!this.#mobileLabial,Boolean(options.cropMaterials),options.canthalClosure,usesNativeLocalSkin(this.#mobileLabial?.exteriorTransport)).take();
  this.#u={};for(const name of ['eyeContours[0]','eyeVertices','eyeMaterials','eyeMaterialLayer','oralReveal','mouthStretch','browCeiling','refinedEyelids','gazeOffset','reflectionOffset','reflectionGain','cornerOffset','winkCheek','mouthWidth','mouthCorner','referenceIris','referenceEyeFrame','referencePupil','liveIrisRadius','restImage','restContour[0]','noseFloor','pupils[0]','livePupil','targetFrame','imageSize','extent','banks','sources','vertices','channel','amount','baseLayers','editLayers','weights','frames0[0]','frames1[0]','contours0[0]','contours1[0]','liveContour[0]']){const u=gl.getUniformLocation(this.#program,name);if(u===null)throw Error('Missing local feature uniform '+name);this.#u[name]=u;}
  if(this.#observedContact)for(const name of ['physicalContact','physicalContourActive','physicalCentreShift','physicalReferenceContour[0]','physicalRestContour[0]']){this.#u[name]=gl.getUniformLocation(this.#program,name);if(this.#u[name]===null)throw Error('Missing physical mouth uniform '+name);}
  if(this.#mobileLabial)for(const name of APERTURE_RIBBON_UNIFORMS){this.#u[name]=gl.getUniformLocation(this.#program,name);if(this.#u[name]===null)throw Error('Missing mobile aperture uniform '+name);}
  this.#vao=gl.createVertexArray();this.#vb=gl.createBuffer();if(!this.#vao||!this.#vb)throw Error('Local feature geometry allocation failed');
  gl.bindVertexArray(this.#vao);gl.bindBuffer(gl.ARRAY_BUFFER,this.#vb);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,1,1,-1,-1,1,1,-1,1]),gl.STATIC_DRAW);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
  const closed=info.n===2&&options.cropMaterials&&options.featureRects?.[1];
  const closedRegion=closed&&alignColorChart(gl,paddedChartRegion(closed,...m.size),...m.size);
  const [width,height]=m.size;
  if(closedRegion&&closedRegion[3]<height&&height+closedRegion[3]<=gl.getParameter(gl.MAX_TEXTURE_SIZE))this.#closedRegion=closedRegion;
  const bankHeight=height+(this.#closedRegion?.[3]??0),layers=this.#closedRegion?1:info.n;
  this.#texture=gl.createTexture();
  if(!this.#texture)throw Error('Native feature texture allocation failed');
  gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D_ARRAY,this.#texture);
  for(const [key,value] of [[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D_ARRAY,key,value);
  // The closed chart sits below the open chart, in the same sampler.
  this.#nativeTextureBytes=uploadPortraitColor(gl,this.#texture,()=>{
   gl.texStorage3D(gl.TEXTURE_2D_ARRAY,1,gl.RGBA8,width,bankHeight,layers);
   if(options.featureRects)this.#uploadBanks(banks,options.featureRects.entries());
   else for(let i=0;i<info.n;i++)gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,0,0,0,i,...m.size,1,gl.RGBA,gl.UNSIGNED_BYTE,banks[i]);
  },width*bankHeight*layers*4);
  const prepared=options.preparedEyes?.pixels===banks[0]?options.preparedEyes:undefined;
  const {contours,sources}=prepared??featureEyeSources(rig,options);
  this.#eyeContours=contours;
  this.#eyeSources=sources;
  if(this.#referenceIris)this.#eyeMaterials=prepared?.materials?.layers.length===EYE_GAZE_LAYERS
   ?prepared.materials:prepareEyeGazeMaterials(banks[0],...m.size,sources);
  this.#eyeTexture=gl.createTexture();if(!this.#eyeTexture)throw Error('Ocular texture allocation failed');
  gl.activeTexture(gl.TEXTURE10);gl.bindTexture(gl.TEXTURE_2D_ARRAY,this.#eyeTexture);
  for(const[k,v]of[[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D_ARRAY,k,v);
  const eyeSize=this.#eyeMaterials?EYE_GAZE_SIZE:1,eyeLayers=this.#eyeMaterials?.layers??[new Uint8Array(4)];
  this.#eyeBytes=uploadPortraitColor(gl,this.#eyeTexture,()=>{
   gl.texStorage3D(gl.TEXTURE_2D_ARRAY,1,gl.RGBA8,eyeSize,eyeSize,eyeLayers.length);
   for(let i=0;i<eyeLayers.length;i++)gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,0,0,0,i,eyeSize,eyeSize,1,gl.RGBA,gl.UNSIGNED_BYTE,eyeLayers[i]);
  },this.#eyeMaterials?EYE_GAZE_BYTES:4);
  gl.useProgram(this.#program);gl.uniform1i(this.#u.eyeMaterials,10);
  if(this.#eyeMaterials){
   const {diagnostics,sourceBounds}=this.#eyeMaterials;
   this.#eyeMaterials={diagnostics,sourceBounds};
  }

  gl.uniform1i(this.#u.refinedEyelids,options.refinedEyelids?1:0);
  gl.uniform1i(this.#u.restImage,7);gl.uniform1i(this.#u.banks,0);
  if(options.cropMaterials){
   this.#u.closedRegion=gl.getUniformLocation(this.#program,'closedRegion');
   gl.uniform4fv(this.#u.closedRegion,this.#closedRegion??FULL_NATIVE_BANK);
  }
  gl.uniform2f(this.#u.imageSize,...m.size);this.#width=m.size[0];this.#height=m.size[1];
  // Mouth-bank allocation checks the same GL error queue after all feature
  // uploads. Poll once; with no mouth bank the local renderer owns this check.
  if(options.mouthBank)this.#mouthBank=new MouthBankRenderer(gl,options.mouthBank.descriptor,options.mouthBank.banks,this.#head,{...options,oralScenePixels:options.mouthBank.oralPixels,commissuralPixels:options.mouthBank.commissuralPixels,tileRects:options.mouthBank.tileRects,program:options.programs?.mouth});
  else this.#check();
  this.#state='ready';this.setControls({yaw:0,pitch:0,jawOpen:0,blink:0});
 }
 get canUpdateMouthMakeup(){return this.#mouthBank?.canUpdateMakeup===true;}
 retainMouthMaterials(){return this.#mouthBank?.retainMaterials();}
 #uploadBanks(banks,regions){
  const gl=this.#gl,[width,height]=this.#materialSize;
  if(!this.#closedRegion){uploadMakeupLayers(gl,0,this.#texture,width,banks,regions);return;}
  const [open,closed]=[[],[]];
  for(const entry of regions)(entry[0]===1?closed:open).push(entry);
  if(open.length)uploadMakeupLayers(gl,0,this.#texture,width,banks,open);
  if(closed.length)uploadMakeupLayers(gl,0,this.#texture,width,banks,closed,-1,this.#closedRegion,height);
 }
 updateMakeup(materials,targets){
  const gl=this.#gl;
  const expressions=targets.get('expressions');
  if(expressions){
   this.#uploadBanks(materials.features,expressions);
   const neutral=expressions.get(0);
   if(neutral&&this.#eyeSources&&this.#touchesEyeSource(neutral)){
    const {layers,diagnostics,sourceBounds}=prepareEyeGazeMaterials(materials.features[0],...this.#materialSize,this.#eyeSources);
    gl.activeTexture(gl.TEXTURE10);gl.bindTexture(gl.TEXTURE_2D_ARRAY,this.#eyeTexture);
    layers.forEach((pixels,i)=>gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,0,0,0,i,EYE_GAZE_SIZE,EYE_GAZE_SIZE,1,gl.RGBA,gl.UNSIGNED_BYTE,pixels));
    this.#eyeMaterials={diagnostics,sourceBounds};
   }
  }
  if(targets.has('mouth')||targets.has('commissural')||targets.has('oral'))this.#mouthBank.updateMakeup(materials,targets);
 }
 #touchesEyeSource([x,y,w,h]){
  const [left,top,right,bottom]=this.#eyeMaterials.sourceBounds;
  return x<right&&x+w>left&&y<bottom&&y+h>top;
 }
 #ready(){if(this.state!=='ready'||this.#gl.isContextLost())throw Error('Local feature renderer is '+this.state);}
 #check(){const e=this.#gl.getError();if(e!==this.#gl.NO_ERROR)throw Error('Local feature WebGL2 error '+e);}
 setControls(c){this.#ready();const {mouthWidth:width,mouthCorner:corner,eyeHorizontal=0,eyeVertical=0,winkLeft=0,winkRight=0,mouthCornerLeft=0,mouthCornerRight=0,speechOpening,speechWidth=0,mouthStretch=0,speechContact=0,speechLabiodental=0,speechTongueTip=0,speechJaw,...base}=c;const mouthWidth=mouthWidthControl(width),mouthCorner=mouthCornerControl(corner);for(const [key,value] of Object.entries({eyeHorizontal,eyeVertical,winkLeft,winkRight,mouthCornerLeft,mouthCornerRight})){if(!Number.isFinite(value)||value<(key.startsWith('wink')?0:-1)||value>1)throw Error('Invalid '+key);}
  if(!Number.isFinite(mouthStretch)||mouthStretch<0||mouthStretch>1)throw Error('Invalid mouth stretch');
  if((speechOpening!==undefined&&(!Number.isFinite(speechOpening)||speechOpening<-.160001||speechOpening>1))||!Number.isFinite(speechWidth)||Math.abs(speechWidth)>1)throw Error('Invalid speech articulation');
  for(const [key,value] of Object.entries({speechContact,speechLabiodental,speechTongueTip}))if(!Number.isFinite(value)||value<0||value>1)throw Error('Invalid '+key);
  // Validate the entire request before committing any local feature state.
  const selected=this.#plan.select(base);this.#head.setPose(c.yaw,c.pitch);this.#controls.speechGeometry=speechOpening!==undefined;this.#controls.speechOpening=speechOpening;this.#controls.speechWidth=speechWidth;this.#controls.mouthStretch=mouthStretch;this.#count=selected.count;this.#fields.set(selected.fields);this.#weights.set(selected.weights);if(this.#referenceOnly){this.#count=1;this.#fields.fill(0);this.#weights.fill(0);this.#weights[0]=1;}this.#controls.mouthWidth=mouthWidth;this.#controls.mouthCorner=mouthCorner;Object.assign(this.#controls,{speechContact,speechLabiodental,speechTongueTip,speechJaw,eyeHorizontal,eyeVertical,winkLeft,winkRight,mouthCornerLeft,mouthCornerRight});this.#controls.jawOpen=c.jawOpen;this.#controls.blink=c.blink;return this.#count;}
 #draw(channel,feature,amount,prepareMandible=false,winkCheek=0){
  // A head rendered from the reference photograph needs the same eye material.
  // Blending lateral eyelids against that head changes the iris/skin boundary
  // even at rest. Keep the reference eye, attached to the rotated head surface.
  const referenceEye=channel==='blink'&&this.#referenceEyeAppearance;
  const spatialMouth=channel==='jawOpen'&&this.#controls.speechGeometry&&this.#volumetricSpeech;
  const count=1,weights=REFERENCE_EYE_WEIGHTS;
  // The blink channel is a physical closure fraction. Its time envelope is
  // already eased by the animation timeline; easing it again here delayed
  // visible lid travel and compressed the closing stroke into fewer frames.
  this.#physicalContact=null;
  const speechMouth=channel==='jawOpen'&&this.#controls.speechGeometry;if(speechMouth)amount=Math.min(.45,Math.max(0,this.#controls.speechOpening)*1.25);const shapeAmount=speechMouth?1:amount;const physicalContactActive=spatialMouth&&this.#observedContact;
  const gl=this.#gl,u=this.#u,n=channel==='blink'?6:8;let refEye,refPupil,liveRadius=0,speechIOD=0;const eyeIndex=fr=>this.#irisData[0].map(p=>Math.hypot(p[0]-fr[0],p[1]-fr[1])).reduce((best,d,i,a)=>d<a[best]?i:best,0);if(channel==='blink'&&this.#referenceIris){refEye=this.#plan.routes.get('0:blink').features[feature].frames[0];const index=eyeIndex(refEye),pt=this.#irisData[0][index],x=pt[0]-refEye[0],y=pt[1]-refEye[1],d=refEye[2]**2+refEye[3]**2;refPupil=[(x*refEye[2]+y*refEye[3])/d,(y*refEye[2]-x*refEye[3])/d,this.#irisRadii[0][index]/Math.sqrt(d)];}this.#target.fill(0);this.#live.fill(0);this.#rest.fill(0);this.#pupils.fill(0);this.#livePupil.fill(0);this.#noseFloor=0;
  for(let s=0;s<count;s++){
   const route=this.#plan.routes.get('0:'+channel),f=route.features[feature],w=weights[s];this.#base[s]=route.anchor;this.#edit[s]=route.node;this.#f0.set(f.frames[0],s*4);this.#f1.set(f.frames[1],s*4);
   for(let k=0;k<4;k++)this.#target[k]+=f.frames[0][k]*w;
   if(channel==='jawOpen'&&this.#noseData){const fr=f.frames[0],d=fr[2]**2+fr[3]**2,ys=this.#noseData[route.anchor].map(p=>((p[1]-fr[1])*fr[2]-(p[0]-fr[0])*fr[3])/d);this.#noseFloor+=Math.max(...ys)*w;}
   if(channel==='blink'&&this.#irisData){const fr=f.frames[0],points=this.#irisData[route.anchor],pt=points.reduce((a,b)=>Math.hypot(a[0]-fr[0],a[1]-fr[1])<Math.hypot(b[0]-fr[0],b[1]-fr[1])?a:b),x=pt[0]-fr[0],y=pt[1]-fr[1],d=fr[2]**2+fr[3]**2,v=[(x*fr[2]+y*fr[3])/d,(y*fr[2]-x*fr[3])/d];if(this.#referenceIris){const index=points.indexOf(pt);liveRadius+=this.#irisRadii[route.anchor][index]/Math.sqrt(d)*w;}for(let k=0;k<2;k++){this.#pupils[2*s+k]=v[k];this.#livePupil[k]+=(this.#referenceIris&&k===0&&[2,4].includes(route.anchor)?refPupil[0]:v[k])*w;}}
   for(let k=0;k<n;k++)for(let d=0;d<2;d++){this.#rest[k*2+d]+=f.points[0][k][d]*w;this.#c0[s*16+k*2+d]=f.points[0][k][d];this.#c1[s*16+k*2+d]=f.points[1][k][d];this.#live[k*2+d]+=((1-shapeAmount)*f.points[0][k][d]+shapeAmount*f.points[1][k][d])*w;}
  }
  if(this.#attach){
   const reference=this.#plan.routes.get('0:'+channel).features[feature],project=p=>this.#head.projectReferencePoint(p),frame=reference.frames[0];
   const corners=[[-.5,0],[.5,0]].map(p=>project(fromFeaturePoint(p,frame))),target=featureFrame(corners,0,1);this.#target.set(target);
   this.#apertureGain=0;this.#apertureIncrease=0;
   if(speechMouth){const eyes=this.#speechEyes.map(project),iod=Math.hypot(eyes[1][0]-eyes[0][0],eyes[1][1]-eyes[0][1]),length=Math.hypot(target[2],target[3]);speechIOD=iod;this.#apertureIncrease=physicalContactActive?closedContactApertureIncrease(this.#controls.speechOpening,this.#controls.speechWidth):observedAperture(this.#observedOralCalibration,this.#controls.speechOpening,this.#controls.speechWidth);const gap=(this.#live[13]-this.#live[5])-(this.#rest[13]-this.#rest[5]);const refIOD=Math.hypot(this.#speechEyes[1][0]-this.#speechEyes[0][0],this.#speechEyes[1][1]-this.#speechEyes[0][1]);this.#apertureGain=Math.max(0,Math.min(1,this.#apertureIncrease*(spatialMouth?refIOD/Math.hypot(frame[2],frame[3]):iod/length)/Math.max(.00001,gap)));if(spatialMouth&&this.#roundedSpeech)this.#apertureGain*=this.#observedOralCalibration&&this.#observedOralCalibration.kind!=='observed-narrow-oral-calibration-v2'?1:speechRoundedApertureGain(this.#controls.speechWidth);}
   for(let k=0;k<n;k++){
    const point=fromFeaturePoint(reference.points[0][k],frame),q=toFeaturePoint(project(point),target);
    const delta=[this.#live[k*2]-this.#rest[k*2],this.#live[k*2+1]-this.#rest[k*2+1]];
    const spatial=spatialMouth?toFeaturePoint(this.#head.projectOralDisplacement(point,[(delta[0]*frame[2]-delta[1]*frame[3])*this.#apertureGain,(delta[1]*frame[2]+delta[0]*frame[3])*this.#apertureGain]),target):null;
    for(let d=0;d<2;d++){const index=k*2+d;this.#rest[index]=q[d];this.#live[index]=spatial?spatial[d]:q[d]+(speechMouth?delta[d]*this.#apertureGain:delta[d]);}
   }
   if(physicalContactActive){
    this.#physicalContact=projectObservedContact(this.#observedContact,{profile:this.#observedOralCalibration,opening:this.#controls.speechOpening,width:this.#controls.speechWidth,referenceInner8:reference.points[0],target,rest:this.#rest,live:this.#live,projectNeutralSpeechPoint:p=>this.#head.projectNeutralSpeechPoint(p,Math.min(0,this.#controls.speechOpening)),rotateOralVector:p=>this.#head.rotateOralVector(p)});
    if(this.#mobileLabial){
     const refIOD=Math.hypot(...this.#speechEyes[1].map((v,i)=>v-this.#speechEyes[0][i])),length=Math.hypot(frame[2],frame[3]),v=this.#head.rotateOralVector([-frame[3]/length*this.#apertureIncrease*refIOD,frame[2]/length*this.#apertureIncrease*refIOD,0]);
     const analyticGap=(v[1]*target[2]-v[0]*target[3])/(target[2]*target[2]+target[3]*target[3]);
     let positiveLimitContour=null;
     if(this.#controls.speechOpening>0&&this.#physicalContact.quantizedContact&&Array.from(this.#fields.slice(0,this.#count)).every((id,i)=>id===0||this.#weights[i]===0))positiveLimitContour=projectFirstPositiveContact(this.#observedContact,{profile:this.#observedOralCalibration,width:this.#controls.speechWidth,referenceInner8:reference.points[0],referenceOpen8:reference.points[1],referenceIOD:refIOD,target,rest:this.#rest,projectNeutralSpeechPoint:p=>this.#head.projectNeutralSpeechPoint(p,0),rotateOralVector:p=>this.#head.rotateOralVector(p)});
     const projected=this.#projectMobileLabial({physicalContact:this.#physicalContact,opening:this.#controls.speechOpening,width:this.#controls.speechWidth,phase:this.#physicalContact.phase,fields:this.#fields,weights:this.#weights,count:this.#count,target,currentCanthalFrame:featureFrame(this.#speechEyes.map(project),0,1),positiveGap:this.#physicalContact.afterGap>0?this.#physicalContact.afterGap:analyticGap,desiredCanthalGap:this.#apertureIncrease,positiveLimitContour});
     if(projected&&prepareMandible){this.#physicalContact={...this.#physicalContact,...projected};}
     else if(projected){
      const ref=this.#physicalContact.referenceContactContour,frontOrigin=[(ref[0]+ref[8])*.5,(ref[1]+ref[9])*.5],corners=[0,4].map(k=>this.#head.projectNeutralSpeechPoint(fromFeaturePoint([ref[k*2],ref[k*2+1]],frame),0)),oralClosedOrigin=corners[0].map((v,i)=>(v+corners[1][i])*.5),sourceClosedOrigins=[frontOrigin,...[1,2,3,4].map(view=>this.#mobileLabial.closedOrigin(view))];
      this.#physicalContact={...this.#physicalContact,...projected,currentCanthalFrame:Array.from(featureFrame(this.#speechEyes.map(project),0,1)),oralClosedOrigin,sourceClosedOrigins,mobileLabial:projected.diagnostic};
     }
    }
    this.#live.set(this.#physicalContact.contour);
    if(!prepareMandible)for(let k=0;k<8;k++){const point=Array.from(this.#physicalContact.referenceContactContour.slice(k*2,k*2+2));this.#physicalRest.set(toFeaturePoint(project(fromFeaturePoint(point,frame)),target),k*2);}
   }else if(spatialMouth&&this.#roundedSpeech)roundSpeechInnerContour(this.#live,this.#controls.speechOpening,this.#controls.speechWidth,usesNativeNarrowAperture(this.#observedOralCalibration,this.#controls.speechWidth)?.7:1);
   if(!prepareMandible&&channel==='jawOpen'&&this.#noseData)this.#noseFloor=Math.max(...this.#noseData[0].map(p=>toFeaturePoint(project(p),target)[1]));
  }
  if(prepareMandible)return this.#mouthBank?.sharedMandibularFrame({target:this.#target,rest:this.#rest,live:this.#live,controls:this.#controls,iod:speechIOD,physicalContact:this.#physicalContact})??null;
  if(channel==='blink'){
   const frame=this.#plan.routes.get('0:blink').features[feature].frames[0],contour=this.#eyeContours[feature];
   this.#eyeContourUniform.fill(0);
   contour.forEach((p,i)=>{
    this.#eyeContourUniform.set(p,i*2);
    const target=this.#attach?toFeaturePoint(this.#head.projectReferencePoint(fromFeaturePoint(p,frame)),this.#target):p;
    this.#eyeContourUniform.set(target,32+i*2);
   });
   gl.uniform2fv(u['eyeContours[0]'],this.#eyeContourUniform);gl.uniform1i(u.eyeVertices,contour.length);
  }
  if(this.#observedContact){gl.uniform1i(u.physicalContact,this.#physicalContact?.contact?1:0);gl.uniform1i(u.physicalContourActive,this.#physicalContact?1:0);gl.uniform1f(u.physicalCentreShift,this.#physicalContact?.centreShift??0);if(this.#physicalContact){gl.uniform2fv(u['physicalReferenceContour[0]'],this.#physicalContact.referenceContactContour);gl.uniform2fv(u['physicalRestContour[0]'],this.#physicalRest);}}
  if(this.#mobileLabial)uploadApertureRibbon(gl,u,this.#physicalContact?.ribbon??null);
  gl.uniform1f(u.winkCheek,winkCheek);
  if(channel==='blink'){
   const {eyeHorizontal,eyeVertical}=this.#controls;
   if(feature===0){
    const eyeNormal=this.#head.rotateOralVector?.([0,0,1])??[0,0];
    this.#reflectionGain=this.#reflectionResponse.sample([eyeHorizontal,eyeVertical],eyeNormal,performance.now(),this.#target);
   }
   gl.uniform2fv(u.gazeOffset,binocularGazeOffset(eyeHorizontal,eyeVertical,refEye,this.#irisData?.[0],this.#gazeOffset));
   gl.uniform2fv(u.reflectionOffset,refEye?cornealReflectionOffset(refEye,refPupil,this.#target,this.#livePupil):[0,0]);
   gl.uniform1f(u.reflectionGain,this.#reflectionGain);
  }
  // Keep the eye patch below the measured eyebrows, including their current motion.
  let browCeiling=-1;if(channel==='blink'&&this.#brows){const curve=this.#brows.reduce((a,b)=>Math.abs(a[2][0]-this.#plan.routes.get('0:blink').features[feature].frames[0][0])<Math.abs(b[2][0]-this.#plan.routes.get('0:blink').features[feature].frames[0][0])?a:b);browCeiling=Math.max(...curve.map(p=>toFeaturePoint(this.#head.projectReferencePoint(p),this.#target)[1]))+.04;}gl.uniform1f(u.oralReveal,speechMouth?Math.max(0,Math.min(1,this.#controls.speechOpening*2)):-1);gl.uniform1f(u.mouthStretch,channel==='jawOpen'?this.#controls.mouthStretch??0:0);gl.uniform1f(u.browCeiling,browCeiling);gl.uniform1i(u.eyeMaterialLayer,feature*2);gl.uniform2f(u.cornerOffset,this.#controls.mouthCornerLeft*1.75,this.#controls.mouthCornerRight*1.75);gl.uniform1f(u.mouthCorner,channel==='jawOpen'?this.#controls.mouthCorner:0);gl.uniform1f(u.mouthWidth,channel==='jawOpen'?this.#controls.mouthWidth:0);gl.uniform1i(u.referenceIris,channel==='blink'&&this.#referenceIris?1:0);if(refEye){gl.uniform4fv(u.referenceEyeFrame,refEye);gl.uniform3fv(u.referencePupil,refPupil);gl.uniform1f(u.liveIrisRadius,liveRadius);}gl.uniform2fv(u['restContour[0]'],this.#rest);gl.uniform1f(u.noseFloor,this.#noseData?this.#noseFloor:-1.);gl.uniform2fv(u['pupils[0]'],this.#pupils);gl.uniform2fv(u.livePupil,this.#livePupil);gl.uniform4fv(u.targetFrame,this.#target);gl.uniform1i(u.sources,count);gl.uniform1i(u.vertices,n);gl.uniform1i(u.channel,channel==='blink'?0:1);gl.uniform1f(u.amount,amount);gl.uniform2f(u.extent,channel==='blink'?.82:.92,channel==='blink'?.52:.72);
  gl.uniform4iv(u.baseLayers,this.#base);gl.uniform4iv(u.editLayers,this.#edit);gl.uniform4fv(u.weights,weights);gl.uniform4fv(u['frames0[0]'],this.#f0);gl.uniform4fv(u['frames1[0]'],this.#f1);gl.uniform2fv(u['contours0[0]'],this.#c0);gl.uniform2fv(u['contours1[0]'],this.#c1);gl.uniform2fv(u['liveContour[0]'],this.#live);
  const bankActive=speechMouth&&this.#mouthBank&&(this.#controls.speechOpening>0||this.#controls.speechWidth!==0);
  const ease=value=>{const t=Math.max(0,Math.min(1,value));return t*t*(3-2*t);};
  const bankAppearanceGain=bankActive?1-(1-ease(this.#controls.speechOpening/.08))*(1-ease(Math.abs(this.#controls.speechWidth)/.12)):0;
  // Blend the reference patch and the lip bank during their material handover.
  // With observed contact both paths receive the same physical contour.
  if(!bankActive||(bankAppearanceGain<1&&!this.#mouthBank.ownsLabialAttachment))gl.drawArrays(gl.TRIANGLES,0,6);
  if(channel==='jawOpen')this.#mouthBank?.reset();
  if(bankActive)this.#mouthBank.draw({appearanceGain:bankAppearanceGain,target:this.#target,rest:this.#rest,live:this.#live,controls:this.#controls,fields:this.#fields,weights:this.#weights,count:this.#count,restTexture:this.#frameRestTexture,iod:speechIOD,physicalContact:this.#physicalContact,physicalRestContour:this.#physicalContact?this.#physicalRest:null,noseFloor:this.#noseData?this.#noseFloor:-1});
 }
 // Check GL errors at allocation; polling getError per frame stalls the GPU command queue.
 // Context loss remains observed by #ready and the webglcontextlost listener.
 render(){this.#ready();
  const original=this.#controls,jaw=original.speechJaw;
  let frame=null;
  if(this.#head.prepareSharedMandible&&original.speechGeometry&&jaw>0){
   // Canonical, current-frame preparation. No rendering and no previous state.
   this.#head.prepareSharedMandible(jaw);
   this.#controls={...original,speechOpening:jaw,speechWidth:0,mouthWidth:0,mouthStretch:0,mouthCorner:0,mouthCornerLeft:0,mouthCornerRight:0};
   try{frame=this.#draw('jawOpen',0,0,true);}finally{this.#controls=original;this.#head.setSharedMandible(frame);}
  }else this.#head.setSharedMandible?.(null);
  this.#head.render();
  const gl=this.#gl;
  this.#frameRestTexture=this.#head.featureSnapshot?.()??this.#captureDirectRest();
  this.#head.bindSurface?.();gl.useProgram(this.#program);
  if(portraitStage(this.#canvas)){
   gl.uniform1i(this.#u.eyeMaterials,10);gl.uniform1i(this.#u.refinedEyelids,this.#refinedEyelids?1:0);
   gl.uniform1i(this.#u.restImage,7);gl.uniform1i(this.#u.banks,0);gl.uniform2f(this.#u.imageSize,...this.#materialSize);
   if(this.#u.closedRegion!==undefined)gl.uniform4fv(this.#u.closedRegion,this.#closedRegion??FULL_NATIVE_BANK);
  }
  gl.bindVertexArray(this.#vao);gl.activeTexture(gl.TEXTURE10);gl.bindTexture(gl.TEXTURE_2D_ARRAY,this.#eyeTexture);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D_ARRAY,this.#texture);gl.enable(gl.BLEND);gl.blendEquation(gl.FUNC_ADD);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  const eyes=this.#plan.routes.get('0:blink').features;
  for(let i=0;i<2;i++){
   const left=eyes[i].frames[0][0]>eyes[1-i].frames[0][0];
   const wink=left?this.#controls.winkLeft:this.#controls.winkRight;
   const corner=left?this.#controls.mouthCornerLeft:this.#controls.mouthCornerRight;
   const cheek=smileCheekAmount(wink,corner);
   this.#draw('blink',i,1-(1-this.#controls.blink)*(1-wink),false,left?cheek:-cheek);
  }
  this.#draw('jawOpen',0,this.#controls.jawOpen);gl.disable(gl.BLEND);
 }
 #captureDirectRest(){
  const gl=this.#gl,w=this.#width,h=this.#height;
  this.#head.readSurface?.();
  gl.activeTexture(gl.TEXTURE7);
  if(!this.#restTexture){
   this.#restTexture=gl.createTexture();
   if(!this.#restTexture)throw Error('Native feature snapshot allocation failed');
   gl.bindTexture(gl.TEXTURE_2D,this.#restTexture);
   for(const [p,v] of [[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,p,v);
  }else gl.bindTexture(gl.TEXTURE_2D,this.#restTexture);
  if(this.#restTextureSize[0]!==w||this.#restTextureSize[1]!==h){
   gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
   this.#restTextureSize[0]=w;this.#restTextureSize[1]=h;
   this.#restTextureBytes=w*h*4;
  }
  gl.copyTexSubImage2D(gl.TEXTURE_2D,0,0,0,0,0,w,h);
  return this.#restTexture;
 }
 resize(w,h){this.#ready();this.#head.resize(w,h);this.#width=w;this.#height=h;}
 dispose(){if(this.#state==='disposed')return;this.#state='disposed';this.#canvas.removeEventListener('webglcontextlost',this.#loss);const gl=this.#gl;if(gl){releasePortraitProgram(gl,this.#program);gl.deleteVertexArray(this.#vao);gl.deleteBuffer(this.#vb);gl.deleteTexture(this.#texture);gl.deleteTexture(this.#eyeTexture);gl.deleteTexture(this.#restTexture);}this.#mouthBank?.dispose();this.#head?.dispose();}
}
