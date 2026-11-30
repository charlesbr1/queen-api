import {NATIVE_LABIAL_ATTACHMENT,LABIAL_ATTACHMENT_UNIFORMS,withNativeLabialAttachment} from './labial-attachment.mjs';
import {matchSharedMouthProgram} from './shared-mouth-program.mjs';
import {EXTERNAL_LABIAL_COLLAR_UNIFORMS,EXTERNAL_LABIAL_UNIFORMS,withExternalLabialMaterial,withLowerLabialSkinBlend,certifyExternalLabialCollar,externalLabialSkinParameters} from './external-labial-material.mjs';
import {withMobileOralSoftDomain} from './mobile-oral-soft-domain.mjs';
import {OBSERVED_MOBILE_LABIAL_MATERIAL,NATIVE_EXTERIOR_TRANSPORT,NATIVE_SUBLABIAL_SKIN_TRANSPORT,usesNativeLocalSkin,usesNativeExteriorTransport,usesNativeSkinClearance} from './observed-mobile-labial.mjs';
import {compileMobileLabialMaterialTransport} from './mobile-labial-material-transport.mjs';
import {withUpperArcadeProjectionFragment,UPPER_ARCADE_UNIFORMS} from './upper-arcade-material.mjs';
import {withOralAnatomicalOwnershipFragment} from './oral-ownership-shader.mjs';
import {withCanonicalLowerProjectionFragment} from './lower-dentition.mjs';
import {MATERIAL_TRANSPORT_GLSL} from './mouth-material-transport.mjs';
import {compileCommissuralTissue,withCommissuralTissueFragment,COMMISSURAL_TISSUE_UNIFORMS} from './observed-commissural-tissue.mjs';
import {APERTURE_RIBBON_UNIFORMS,uploadApertureRibbon,withMobileApertureFragment} from './aperture-ribbon-material.mjs';
import {canthalOralChart} from './canthal-oral-chart.mjs';
import {contactPhotoOpening,observedContactBounds} from './observed-contact-projection.mjs';
import {compileMaterialCage,projectedMaterialCageSupport,unflexMaterialAbscissa,withMaterialCageFragment,MATERIAL_CAGE_UNIFORMS} from './mouth-material-cage.mjs';
import {compileLipMaterialProfileFrame,withLipMaterialProfileFragment,LIP_MATERIAL_PROFILE_UNIFORMS} from './observed-lip-material-profile.mjs';
import {compileObservedLipSampler} from './observed-lip-sampler.mjs';
import {drawOralCrossfade,drawOpaqueMouth,matchesOpaqueMouthSource,opaqueMouthFragment} from './oral-crossfade.mjs';
import {validatePhotographicOralMaterial,isPhotographicOralMaterial,selectPhotographicOralContributions,createPhotographicOralProjection,PHOTOGRAPHIC_ORAL_GLSL} from './photographic-oral-material.mjs';
import {photographicHeadApertureSamples,selectSupportedPhotographicFrame} from './photographic-oral-coverage.mjs';
import {isPhotographicOralScene,compilePhotographicOralSceneForMouthBank,registerOralSceneClosedOrigin,registerOralSceneLowerLip,canonicalUpperObservation,usesLegacyUpperProjection} from './photographic-oral-scene.mjs';
import {PhotographicOralSceneMaterial,photographicOralSceneDiagnostics,ORAL_SCENE_UNIFORMS,ORAL_SCENE_GLSL} from './PhotographicOralSceneMaterial.mjs';
import {observedLipThicknessAt,OBSERVED_LIP_REGISTERED_SHAPE_KIND,isObservedLipMaterialProfile,isObservedLipShape,isObservedLipProfile,OBSERVED_LIP_THICKNESS_GLSL} from './observed-lip-thickness.mjs';
import {isPreparedOralMaterial} from './prepared-oral-material.mjs';
import {LIP_MATERIAL_DETAIL_GLSL} from './lip-material-detail.mjs';
import {submitPortraitProgram} from './shader-program.mjs';
import {observeMouthProgram} from './portrait-stage.mjs';
import {compactShader} from './compact-shader.mjs';
import {alignColorChart,alphaChartRegion,rgbaChart,uploadMakeupLayers,uploadPortraitColor} from './makeup-texture.mjs';
import {incisorContactKnots,SPEECH_CONTACT_UNIFORMS,SPEECH_CONTACT_GLSL} from './speech-contact.mjs';
import {seoRuntimeBankEnabled,seoRuntimeCentre,uploadSeoRelease,assertSeoRendererBank} from './seo-runtime-identity.mjs';
import {ORAL_TONGUE_SEO_GLSL} from './oral-tongue-seo.mjs';
import {projectPoseRelativeOralCentre} from './pose-relative-oral-centre.mjs';
import {usesPoseRelativeOralCentre,observedODrapeKnots,usesNativeNarrowAperture,observedPhotoOpening} from "./observed-oral-calibration.mjs";
import {speechODrapeKnots,speechORoundingWeight} from './speech-rounding.mjs';
import {resolvePortraitRefinements} from './portrait-refinements.mjs';
import {resolveOralRefinements,oralRefinementVector,lowerDentalReveal,ORAL_REFINEMENT_UNIFORMS,ORAL_REFINEMENT_GLSL} from './oral-refinements.mjs';
import {oralTonguePlacement,ORAL_TONGUE_UNIFORMS,ORAL_TONGUE_GLSL} from './oral-tongue.mjs';
import {rigidUpperArch,upperDentalTargetPoint,translateUpperArchHeight,UPPER_DENTITION_GLSL,withCanonicalUpperProjectionFragment} from './upper-dentition.mjs';
import {lipTissueGain,LIP_TISSUE_GLSL} from './lip-tissue.mjs';
import {lipFlexibilityGain,LIP_FLEX_GLSL} from './lip-flex.mjs';
import {oralContactRecess,ORAL_CONTACT_GLSL} from './oral-contact.mjs';
import {ORAL_FLOOR_GLSL} from './oral-floor.mjs';
import {oralDepthOffset,oralArchKnots,ORAL_DEPTH_GLSL} from './oral-depth.mjs';
import {LIP_OUTER_CURVE_GLSL} from './lip-outer-curve.mjs';
import {lowerLipBendKnots,LOWER_LIP_BEND_GLSL,LOWER_LIP_BEND_PROFILE_GLSL} from './mouth-bank-lower-lip.mjs';
import {lowerLipThicknessIOD,LOWER_LIP_THICKNESS_GLSL} from './mouth-bank-thickness.mjs';
import {upperLipLiftIOD,UPPER_LIP_LIFT_GLSL} from './mouth-bank-upper-lift.mjs';
import {fromFeaturePoint, toFeaturePoint} from '../nodal2d/local-features.mjs';
import {speechApertureCentreResidual} from './speech-aperture-centre.mjs';
import {selectMouthBank} from './mouth-bank-selection.mjs';
import {MOUTH_WIDTH_GLSL} from './mouth-shape.mjs';
import {MOUTH_BANK_CHART_GLSL,mouthBankChartKnots} from './mouth-bank-chart.mjs';
import {mouthBankHeadChart,liveLowerHeadPoint,innerBoundsPchip,screenPointFromMouthChart} from './mouth-bank-head-chart.mjs';
import {HEAD_ORAL_REVEAL_MASS} from './mouth-bank-visibility.mjs';
import {upperDentalShifts} from './mouth-bank-dental-registration.mjs';
import {calibratedMandibularAttachmentY,sharedMandibularDatum,constrainMandibularExposure} from './mouth-bank-mandible.mjs';
import {mandibularCurveKnots,MANDIBULAR_CURVE_GLSL} from './mouth-bank-oral-curve.mjs';

const VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 coordinate;
uniform vec4 targetFrame;uniform vec2 imageSize;
out vec2 localPoint;
void main(){localPoint=coordinate*vec2(.92,.72);vec2 p=targetFrame.xy+vec2(localPoint.x*targetFrame.z-localPoint.y*targetFrame.w,localPoint.x*targetFrame.w+localPoint.y*targetFrame.z);
gl_Position=vec4(p.x/imageSize.x*2.-1.,1.-p.y/imageSize.y*2.,0.,1.);}`;

// The historical Seo material differs in its tongue and roof treatment.
const mouthFragment = seo => `#version 300 es
precision highp float;precision highp sampler2DArray;
in vec2 localPoint;out vec4 color;
uniform sampler2DArray tiles;uniform sampler2D restImage;
uniform vec4 targetFrame;uniform vec2 imageSize;
uniform vec2 restContour[8];uniform vec2 liveContour[8];uniform vec2 outerContour[20];uniform float referenceOuterX[20];
uniform int nodeCount;uniform int layers[27];uniform float weights[27];
uniform int oralNodeCount;uniform int oralLayers[6];uniform float oralWeights[6];
uniform bool softLipBoundary;uniform bool headOralChart;uniform vec3 oralTransformX;uniform vec3 oralTransformY;uniform float oralOrigin;
uniform float oralUpperShift[6];uniform vec2 oralCavityBands[6];uniform vec3 oralPartitions[6];uniform float oralLowerHeadY;uniform float oralLowerHeadX;
uniform bool sharedMandible;uniform vec2 mandibularPartition;
${MANDIBULAR_CURVE_GLSL}
${ORAL_DEPTH_GLSL}
${UPPER_DENTITION_GLSL}
${ORAL_FLOOR_GLSL}
${ORAL_TONGUE_UNIFORMS}
${SPEECH_CONTACT_UNIFORMS}
${ORAL_REFINEMENT_UNIFORMS}
${ORAL_REFINEMENT_GLSL}
${LIP_FLEX_GLSL}
${ORAL_CONTACT_GLSL}
uniform bool bankCrossfade;uniform float centreShift;uniform float oralMass;uniform vec3 oralFallback;uniform float noseFloor;uniform float mouthStretch;uniform vec2 cornerOffset;
${MOUTH_BANK_CHART_GLSL}
${LOWER_LIP_BEND_GLSL}
${seo ? `${LOWER_LIP_BEND_GLSL.split("// A C1 inverse")[0].replaceAll("lowerLip", "upperLip").replace("x<=0.||", "").replace("x>=.5", "x>=upperLipBendKnots[6].x")}
` : `${LOWER_LIP_BEND_PROFILE_GLSL.replaceAll('lowerLip','upperLip').replace('x<=0.||','').replace('x>=.5','x>=upperLipBendKnots[6].x')}
`}${LOWER_LIP_THICKNESS_GLSL}
${OBSERVED_LIP_THICKNESS_GLSL}
${UPPER_LIP_LIFT_GLSL}
${seo ? `${MOUTH_WIDTH_GLSL.replace("float amplitude=mouthCorner*", "float amplitude=clamp(mouthCorner+mix(cornerOffset.y,cornerOffset.x,smoothstep(-.08,.08,p.x)),-1.,1.)*").replace("if(mouthCorner==0.||", "if((mouthCorner==0.&&cornerOffset==vec2(0.))||")}
` : `${MOUTH_WIDTH_GLSL.replace('float amplitude=mouthCorner*', 'float amplitude=clamp(mouthCorner+mix(cornerOffset.y,cornerOffset.x,smoothstep(-.08,.08,p.x)),-1.,1.)*').replace('if(mouthCorner==0.||','if((mouthCorner==0.&&cornerOffset==vec2(0.))||')}
`}vec2 innerPoint(int k,bool live){return live?liveContour[k]:restContour[k];}
float innerSlope(float a,float b,float ha,float hb){if(a*b<=0.)return 0.;float wa=2.*hb+ha,wb=hb+2.*ha;return(wa+wb)/(wa/a+wb/b);}
float endSlope(float a,float b,float ha,float hb){float m=((2.*ha+hb)*a-ha*b)/(ha+hb);if(m*a<=0.)return 0.;return a*b<0.?sign(a)*min(abs(m),3.*abs(a)):m;}
float innerSegment(float x,int k,bool live){int j=(k+1)%8;vec2 a=innerPoint(k,live),b=innerPoint(j,live),before=innerPoint((k+7)%8,live),after=innerPoint((j+1)%8,live);
 float dx=b.x-a.x,h=abs(dx),d=(b.y-a.y)/dx,m0=d,m1=d;
 if(k%4==0){float hn=abs(after.x-b.x),dn=(after.y-b.y)/(after.x-b.x);m0=endSlope(d,dn,h,hn);}else{float hp=abs(a.x-before.x),dp=(a.y-before.y)/(a.x-before.x);m0=innerSlope(dp,d,hp,h);}
 if(k%4==3){float hp=abs(a.x-before.x),dp=(a.y-before.y)/(a.x-before.x);m1=endSlope(d,dp,h,hp);}else{float hn=abs(after.x-b.x),dn=(after.y-b.y)/(after.x-b.x);m1=innerSlope(d,dn,h,hn);}
 float t=clamp((x-a.x)/dx,0.,1.),t2=t*t,t3=t2*t;return(2.*t3-3.*t2+1.)*a.y+(t3-2.*t2+t)*dx*m0+(-2.*t3+3.*t2)*b.y+(t3-t2)*dx*m1;}
vec2 innerBounds(float x,bool live){float lo=1e5,hi=-1e5;
 for(int k=0;k<8;k++){int j=(k+1)%8;vec2 a=live?liveContour[k]:restContour[k],b=live?liveContour[j]:restContour[j];
 if(x>=min(a.x,b.x)&&x<=max(a.x,b.x)&&abs(b.x-a.x)>1e-7){float y=innerSegment(x,k,live);lo=min(lo,y);hi=max(hi,y);}}
 return lo==1e5?vec2(0.):vec2(lo,hi);}
${LIP_OUTER_CURVE_GLSL}
vec2 outerBounds(float x){float lo=1e5,hi=-1e5;
 for(int k=0;k<20;k++){int j=(k+1)%20;vec2 a=outerContour[k],b=outerContour[j];
 if(x>=min(a.x,b.x)&&x<=max(a.x,b.x)&&abs(b.x-a.x)>1e-7){float y=outerCurveSegment(x,k,false);lo=min(lo,y);hi=max(hi,y);}}
 return lo==1e5?vec2(0.):vec2(lo,hi);}
float outerChartX(float x,bool top){
 for(int i=0;i<10;i++){int a=top?i:(i==0?0:20-i),b=top?i+1:19-i;
  float ax=outerContour[a].x,bx=outerContour[b].x;
  if((x<=bx||i==9)&&bx-ax>1e-7)return smoothLipContour?outerCurveSegment(x,top?a:b,true):mix(referenceOuterX[a],referenceOuterX[b],(x-ax)/(bx-ax));
 }
 return mouthChartX(x);
}
float warpY(float y,vec2 live,vec2 src){
 if(y<live.x)return mix(-.72,src.x,(y+.72)/max(.001,live.x+.72));
 if(y>live.y)return mix(.72,src.y,(y-.72)/min(-.001,live.y-.72));
 return mix(src.x,src.y,(y-live.x)/max(.001,live.y-live.x));}
vec2 sourceUV(vec2 p){vec2 uv=(targetFrame.xy+vec2(p.x*targetFrame.z-p.y*targetFrame.w,p.x*targetFrame.w+p.y*targetFrame.z))/imageSize;return vec2(uv.x,1.-uv.y);}
vec2 stretched(vec2 p){if(mouthStretch==0.)return p;float w=(1.-smoothstep(.45,.80,abs(p.x)))*(1.-smoothstep(.12,.45,abs(p.y-.03)));return vec2(p.x,.03+(p.y-.03)/(1.+.20*mouthStretch*w));}
${LIP_MATERIAL_DETAIL_GLSL}
vec4 oralMaterial(float x,float v){vec4 result=vec4(0.);float u=(.5+255.*clamp((x+.65)/1.3,0.,1.))/256.;
 for(int i=0;i<6;i++){if(i>=oralNodeCount)break;result+=texture(tiles,vec3(u,v,float(oralLayers[i])))*oralWeights[i];}return result;}
vec4 oralSample(vec2 point,int layer){
 float t=(point.y-oralOrigin)/.65;
 float valid=step(-.65,point.x)*step(point.x,.65)*step(0.,t)*step(t,1.);
 vec2 uv=vec2((.5+255.*clamp((point.x+.65)/1.3,0.,1.))/256.,(128.5+127.*clamp(t,0.,1.))/256.);
 return texture(tiles,vec3(uv,float(layer)))*valid;
}
${seo ? ORAL_TONGUE_SEO_GLSL : ORAL_TONGUE_GLSL}
uniform float maxillaryCurveGain;
uniform bool upperEnamel;uniform vec2 upperEnamelDatum;
vec4 headOralMaterial(vec2 point,float lowerY){
 vec4 result=vec4(0.);
 for(int i=0;i<6;i++){
  if(i>=oralNodeCount)break;
  vec3 oralRegion=oralPartitions[i];
  vec2 upperPoint=vec2(mandibularCurveEnabled?mix(point.x,mandibularCurveX(point.x),maxillaryCurveGain):point.x,point.y+oralUpperShift[i]);
  if(oralDepth)upperPoint=oralArchPoint(point-dentalRecess,maxillaryCurveGain)+vec2(0.,oralUpperShift[i]);
  // A single upper dental observation is projected through the head chart.
  // Mixing independently cropped tooth silhouettes would reintroduce gray
  // double exposure along the newly revealed crown, even after rim cleanup.
  if(upperEnamel)upperPoint.y+=upperEnamelDatum.y-oralUpperShift[i];
  // The native pitch registration already calibrates crown exposure. Keep
  // its vertical coordinate; replace only the recessed horizontal chart.
  if(upperDentition)upperPoint.x=upperDentalPoint(point).x;
  vec4 oralPixel=oralSample(upperPoint,upperEnamel?5:oralLayers[i]);
  if(oralRegion.z>0.){
   // Two rigid material planes. The mandible translates as one piece; neither
   // tooth row is bent into the animated lip contour. Upper teeth occlude the
   // lower material when the jaw closes, and uncovered gaps use the optional soft-tissue layer or oralFallback.
   float seam=max(.5*fwidth(point.y),.5*.65/127.);
   // A shared native mandibular photograph can replace the angular lower
   // crossfade. Its rigid row stays at the lip/jaw datum in the head chart;
   // its own dark cut and attachment are independent of the upper photograph.
   vec2 lowerRegion=sharedMandible?mandibularPartition:oralRegion.xy;
   vec2 lowerPoint=vec2(sharedMandible&&mandibularCurveEnabled?mandibularCurveX(point.x-oralLowerHeadX):point.x-oralLowerHeadX,point.y-(lowerY-lowerRegion.y));
   if(oralDepth)lowerPoint=oralArchPoint(point-dentalRecess-vec2(oralLowerHeadX,0.),1.)-vec2(0.,lowerY-lowerRegion.y);
   lowerPoint.y+=lowerDentalReveal;
   float upperSplit=upperEnamel?upperEnamelDatum.x:oralRegion.x;
   vec4 upper=oralPixel*(1.-smoothstep(upperSplit-seam,upperSplit+seam,upperPoint.y));
${seo ? `   // V2 has no new object: uncover only the existing ROOF2 ray/material.
   vec2 band=oralCavityBands[i];float start=oralRegion.x-oralUpperShift[i],separation=lowerY-oralRegion.y+oralUpperShift[i];
   if(sharedMandible)separation=lowerY-lowerRegion.y+lowerRegion.x-start;
   vec2 existingRoofPoint=oralDepth?oralArchPoint(point-cavityRecess,.7):point;
   float existingRoofDepth=1.;vec4 existingRoof=vec4(0.);
   float sourceEdge=privateIncisalSourceEdge(upperPoint.x);
   float lateralSupport=privateLateralSourceSupport(upperPoint);
   vec4 lateralCavity=privateRightCavityContribution(upperPoint);
   bool releaseActive=privatePalatalJunctionEnabled&&upperEnamel&&oralTongue&&oralSoftGeometry.w>0.&&(sourceEdge>-.5||lateralSupport>0.||lateralCavity.a>0.)&&band.y>band.x&&separation>0.;
   if(releaseActive){
    existingRoof=palateMaterial(existingRoofPoint,start,start+separation,seam,existingRoofDepth)*oralSoftGeometry.w;
    float contactAA=max(.70*.65/127.,.5*fwidth(upperPoint.y));
    float incisalContact=sourceEdge>-.5?smoothstep(sourceEdge,sourceEdge+contactAA,upperPoint.y):0.;
    float release=existingRoof.a*max(incisalContact,lateralSupport)*smoothstep(.18,.40,oralOpening)*oralRefinements.x;
    upper*=1.-release;
    if(lateralCavity.a>0.){
     // V6 attenuates C+P by (1-R*L). Subtract only C*R*(1-L):
     // cavity C becomes C*(1-R), protected enamel/tissue P stays V6.
     float residualRelease=existingRoof.a*(1.-max(incisalContact,lateralSupport))*smoothstep(.18,.40,oralOpening)*oralRefinements.x;
     float upperClip=1.-smoothstep(upperSplit-seam,upperSplit+seam,upperPoint.y);
     upper=max(vec4(0.),upper-lateralCavity*upperClip*residualRelease);
    }
   }
` : ''}   // Lip occlusion controls enamel coverage; width never recolors fixed teeth.
   vec4 lower=oralSample(lowerPoint,sharedMandible?8:oralLayers[i])*smoothstep(lowerRegion.x-seam,lowerRegion.x+seam,lowerPoint.y);
   lower*=min(1.,(1.-upper.a)/max(lower.a,.00001));
   oralPixel=upper+lower;
   // A separately masked photograph fills only the opening between the rigid
   // dental planes. The builder excludes enamel; tooth textures never stretch.
${seo ? '' : `   vec2 band=oralCavityBands[i];float start=oralRegion.x-oralUpperShift[i],separation=lowerY-oralRegion.y+oralUpperShift[i];
   if(sharedMandible)separation=lowerY-lowerRegion.y+lowerRegion.x-start;
`}   if(band.y>band.x&&separation>0.){
    vec2 cavityPoint=oralDepth?oralArchPoint(point-cavityRecess,.7):point;
    float t=clamp((cavityPoint.y-start)/max(separation,.00001),0.,1.);
    float sourceY=oralFloor?oralFloorCoordinate(cavityPoint.y,start+separation,band):mix(band.x,band.y,t);
    vec4 cavity=oralSample(vec2(cavityPoint.x,clamp(sourceY,band.x,band.y)),oralLayers[i]-1);
    if(oralFloor){
     // Only the observed soft-tissue band is valid; the masked tooth rows stay
     // untouched and occlude it above. Fade its reveal over one source texel.
     float feather=max(seam,.65/127.);
     cavity*=smoothstep(band.x-feather,band.x+feather,sourceY)*(1.-smoothstep(band.y-feather,band.y+feather,sourceY));
     // Recede the exposed tissue's top edge instead of presenting a bright,
     // flat strip between the dental planes. Keep its native coordinates.
     if(oralContact)cavity*=.35+.65*smoothstep(band.x,band.x+.45*(band.y-band.x),sourceY);
    }
${seo ? `    vec4 upperRoof=vec4(0.);float tongueDepth=1.,palateDepth=1.;
` : ''}    if(oralTongue){
     cavity=tongueMaterial(cavityPoint,start+separation,seam);
     if(oralSoftGeometry.w>0.){
${seo ? '' : `      float tongueDepth,palateDepth;
`}      vec4 modeled=softTongueMaterial(cavityPoint,start,start+separation,seam,tongueDepth);
${seo ? `      if(releaseActive){upperRoof=existingRoof;palateDepth=existingRoofDepth;}else upperRoof=palateMaterial(cavityPoint,start,start+separation,seam,palateDepth)*oralSoftGeometry.w;
      // The jaw-attached dorsum retains its own floor clip. The maxillary
      // roof is independently occluded by the aperture and native enamel.
      cavity=mix(cavity,modeled+cavity*(1.-modeled.a),oralSoftGeometry.w);
` : `      vec4 palate=palateMaterial(cavityPoint,start,start+separation,seam,palateDepth);
      vec4 surfaces=tongueDepth<=palateDepth?modeled+palate*(1.-modeled.a):palate+modeled*(1.-palate.a);
      // Keep the jaw-attached dorsum under the modeled tissue. A closed
      // ellipsoid silhouette must not replace its continuous floor support.
      cavity=mix(cavity,surfaces+cavity*(1.-surfaces.a),oralSoftGeometry.w);
`}     }
    }
    float clipY=oralFloor?cavityPoint.y:point.y;
    cavity*=smoothstep(start-seam,start+seam,clipY)*(1.-smoothstep(start+separation+(oralTongue?.055:0.)-seam,start+separation+(oralTongue?.055:0.)+seam,clipY));
${seo ? `    cavity=tongueDepth<=palateDepth?cavity+upperRoof*(1.-cavity.a):upperRoof+cavity*(1.-upperRoof.a);
` : ''}    oralPixel+=cavity*min(1.,(1.-oralPixel.a)/max(cavity.a,.00001));
    if(oralRefinements.x>0.){
     vec3 radiance=recessedOralLight(cavityPoint,start,start+separation);
     oralPixel=illuminateOralVoid(oralPixel,radiance,oralFallback,oralRefinements.x*smoothstep(.18,.70,oralOpening));
    }
   }
  }
  result+=oralPixel*oralWeights[i];
 }
 return result;
}
uniform bool labialAttachmentEnabled;
uniform vec3 labialPath[5];
uniform float labialBallRadius;
uniform vec3 labialUVX,labialUVY;
uniform int labialTexture;
float labialMask(vec2 q){
 float distanceToMetal=100.;
 for(int i=0;i<4;i++){vec2 a=labialPath[i].xy,b=labialPath[i+1].xy;vec2 ab=b-a;float t=clamp(dot(q-a,ab)/max(dot(ab,ab),.000001),0.,1.);distanceToMetal=min(distanceToMetal,length(q-a-t*ab)-mix(labialPath[i].z,labialPath[i+1].z,t));}
 distanceToMetal=min(distanceToMetal,length(q-labialPath[4].xy)-labialBallRadius);
 float aa=max(.001,.5*fwidth(q.y));return 1.-smoothstep(-aa,aa,distanceToMetal);
}
${SPEECH_CONTACT_GLSL}
${LIP_TISSUE_GLSL}
void main(){
 vec2 p=mouthWidthPoint(mouthCornerPoint(stretched(localPoint)));
 vec2 rest=innerBounds(p.x,false),live=innerBounds(flexCornerX(p.x),true),baseOuter=outerBounds(p.x),outer=baseOuter;
 live+=centreShift*(1.-smoothstep(0.,.5,abs(p.x)));
 float minimumLip=.02*(1.-smoothstep(.35,.5,abs(p.x)));
 outer.x=min(outer.x,live.x-minimumLip);outer.y=max(outer.y,live.y+minimumLip);
 float edge=1.-smoothstep(.72,1.,length((p-vec2(0.,.08))/vec2(.82,.50)));
 edge*=smoothstep(noseFloor+.02,noseFloor+.10,p.y);if(edge<=0.)discard;
 float aa=max(.001,.6*fwidth(p.y)),aax=max(.001,.6*fwidth(p.x));
 vec2 oldLive=live,oldOuter=outer;float photoY=p.y,bendDelta=0.,thicknessDelta=0.,liftDelta=0.;
 if(lowerLipBendEnabled){
  float gap=max(0.,live.y-live.x);
  float delta=min(lowerLipDelta(p.x),max(0.,min(.5*gap,.5*(.72-outer.y))));
  // At subpixel openings the two antialiasing bands overlap. Fade the residual
  // before that overlap so even the old upper edge keeps its original opacity.
  delta*=smoothstep(2.*aa,4.*aa,gap);
  photoY=lowerLipPhotoY(p.y,oldLive,oldOuter,delta);live.y+=delta;outer.y+=delta;
  bendDelta=delta;
 }
 if(lowerLipThickness!=0.){
  float delta=lowerThicknessDelta(p.x,live,outer);
  float thicknessY=lowerThicknessPhotoY(p.y,live.y,outer.y,delta);
  // Invert the two local deformations in reverse order. Reusing the bent
  // photo coordinate here would apply the bend twice to the lower skin.
  photoY=lowerLipPhotoY(thicknessY,oldLive,oldOuter,bendDelta);
  outer.y+=delta;thicknessDelta=delta;
 }
 // Measured upper-lip drape changes only the inner tissue edge. Teeth and
 // the outer vermilion remain fixed; at least half the cavity stays open.
 if(upperLipBendEnabled){
  float gap=max(0.,live.y-live.x);
  live.x+=min(upperLipDelta(p.x),.5*gap)*smoothstep(2.*aa,4.*aa,gap);
 }
 vec2 preLiftLive=live,preLiftOuter=outer;
 if(upperLipLift>0.){
  float delta=upperLiftDelta(p.x,live,outer)*smoothstep(2.*aa,4.*aa,live.y-live.x);
  if(p.y<(live.x+live.y)*.5)photoY=upperLiftPhotoY(p.y,live,outer,delta);
  live.x-=delta;outer.x-=delta;liftDelta=delta;
 }
 if(oralDepth){
  float gap=max(0.,live.y-live.x),corner=smoothstep(.28,.50,abs(mouthChartX(p.x)));
  float contact=min(.026*corner,.24*gap)*smoothstep(2.*aa,5.*aa,gap)*smoothstep(0.,.15,oralOpening);
  live+=vec2(.5*contact,-.5*contact);
 }
 vec2 speechDelta=speechContactDeltas(p,localPoint,live,outer);
 if(any(notEqual(speechDelta,vec2(0.)))){
  float sampleY=speechLipPhotoY(p.y,live,outer,speechDelta);
  // Invert the new signed translation before the existing lift, thickness
  // and bend. The tooth chart below continues to use original localPoint.
  if(sampleY<(preLiftLive.x+preLiftLive.y)*.5)photoY=upperLiftPhotoY(sampleY,preLiftLive,preLiftOuter,liftDelta);
  else photoY=lowerLipPhotoY(lowerThicknessPhotoY(sampleY,oldLive.y+bendDelta,oldOuter.y+bendDelta,thicknessDelta),oldLive,oldOuter,bendDelta);
  live+=speechDelta;outer+=speechDelta;
 }
 // A spatial measurement defines the photographed tissue before V1's
 // apparent-volume response. Applying it afterwards cancels that response
 // at every fully weighted sample, flattening the lower lip and thinning
 // the upper centre. Keep legacy scalar banks in their original order.
 vec2 preMeasuredOuter=outer,measuredDelta=vec2(0.);
 float measuredUpperCentre=0.;
 if(observedLipShapeEnabled){
  // At x=0 the authored drape/bend are zero. Evaluate the same lift and
  // contact as the live centre; no subject-specific anchor is introduced.
  vec2 centreLive=innerBounds(0.,true)+vec2(centreShift),centreOuter=outerBounds(0.);
  centreOuter=vec2(min(centreOuter.x,centreLive.x-.02),max(centreOuter.y,centreLive.y+.02));
  float centreLift=upperLipLift>0.?upperLiftDelta(0.,centreLive,centreOuter)*smoothstep(2.*aa,4.*aa,centreLive.y-centreLive.x):0.;
  centreLive.x-=centreLift;centreOuter.x-=centreLift;
  measuredUpperCentre=centreLive.x+speechContactDeltas(vec2(0.),vec2(0.),centreLive,centreOuter).x;
 }
 if(observedLipProfileEnabled&&observedLipBlend>0.){
  measuredDelta=observedLipDelta(p.x,live,outer,measuredUpperCentre,outerChartX(p.x,true));
  float sampleY=observedLipPhotoY(p.y,live,outer,measuredDelta);
  if(any(notEqual(speechDelta,vec2(0.))))sampleY=speechLipPhotoY(sampleY,live-speechDelta,outer-speechDelta,speechDelta);
  if(sampleY<(preLiftLive.x+preLiftLive.y)*.5)photoY=upperLiftPhotoY(sampleY,preLiftLive,preLiftOuter,liftDelta);
  else photoY=lowerLipPhotoY(lowerThicknessPhotoY(sampleY,oldLive.y+bendDelta,oldOuter.y+bendDelta,thicknessDelta),oldLive,oldOuter,bendDelta);
  outer+=measuredDelta;
 }
 // Apply the unchanged V1 tissue response after calibration; its inverse
 // precedes the measured map. The inner aperture and tooth chart stay fixed.
 float tissueGain=lipTissueVolume*(1.-clamp(speechLabiodental,0.,1.))*(1.-smoothstep(.28,.48,abs(p.x)));
 vec2 tissueDelta=vec2(-min(.12*max(0.,live.x-outer.x),.20*max(0.,outer.x-noseFloor-.10)), -.16*max(0.,outer.y-live.y-minimumLip))*tissueGain;
 if(any(notEqual(tissueDelta,vec2(0.)))){
  float sampleY=lipTissuePhotoY(p.y,live,outer,tissueDelta);
  if(any(notEqual(measuredDelta,vec2(0.))))sampleY=observedLipPhotoY(sampleY,live,preMeasuredOuter,measuredDelta);
  if(any(notEqual(speechDelta,vec2(0.))))sampleY=speechLipPhotoY(sampleY,live-speechDelta,preMeasuredOuter-speechDelta,speechDelta);
  if(sampleY<(preLiftLive.x+preLiftLive.y)*.5)photoY=upperLiftPhotoY(sampleY,preLiftLive,preLiftOuter,liftDelta);
  else photoY=lowerLipPhotoY(lowerThicknessPhotoY(sampleY,oldLive.y+bendDelta,oldOuter.y+bendDelta,thicknessDelta),oldLive,oldOuter,bendDelta);
  outer+=tissueDelta;
 }
 // Recover measured outer-lip thickness without moving the inner aperture
 // or tooth chart. Invert this last deformation before all prior tissue maps.
 if(!observedLipProfileEnabled&&observedLipBlend>0.){
  vec2 delta=observedLipDelta(p.x,live,outer,measuredUpperCentre,outerChartX(p.x,true));
  float sampleY=observedLipPhotoY(p.y,live,outer,delta);
  if(any(notEqual(tissueDelta,vec2(0.))))sampleY=lipTissuePhotoY(sampleY,live,outer-tissueDelta,tissueDelta);
  if(any(notEqual(speechDelta,vec2(0.))))sampleY=speechLipPhotoY(sampleY,live-speechDelta,outer-tissueDelta-speechDelta,speechDelta);
  if(sampleY<(preLiftLive.x+preLiftLive.y)*.5)photoY=upperLiftPhotoY(sampleY,preLiftLive,preLiftOuter,liftDelta);
  else photoY=lowerLipPhotoY(lowerThicknessPhotoY(sampleY,oldLive.y+bendDelta,oldOuter.y+bendDelta,thicknessDelta),oldLive,oldOuter,bendDelta);
  outer+=delta;
 }
 float xInfluence=1.-smoothstep(.5,.72,abs(p.x));
 vec2 q=vec2(p.x,mix(photoY,warpY(photoY,oldOuter,baseOuter),xInfluence));
 vec4 photo=texture(restImage,sourceUV(q));
 if(labialAttachmentEnabled){float oldMask=labialMask(q);vec4 clearPhoto=.5*(texture(restImage,sourceUV(q+vec2(.055,0.)))+texture(restImage,sourceUV(q-vec2(.055,0.))));photo=mix(photo,clearPhoto,oldMask);}
 float upper=clamp((p.y-outer.x)/max(.001,live.x-outer.x),0.,1.);
 float lower=clamp((p.y-live.y)/max(.001,outer.y-live.y),0.,1.);
 bool top=p.y<(live.x+live.y)*.5;
 float innerX=mouthChartX(p.x),lipX=mix(outerChartX(p.x,top),innerX,top?upper:1.-lower);
 float tissue=flexLipMaterial(top?upper:lower,innerX,top);
 vec4 lip=material(lipX,top?(.5+63.*tissue)/256.:(64.5+63.*tissue)/256.);
 if(labialAttachmentEnabled&&!top){float clear=1.-smoothstep(.024,.050,abs(lipX-labialPath[0].x));vec4 neighbors=.5*(material(lipX-.070,(64.5+63.*tissue)/256.)+material(lipX+.070,(64.5+63.*tissue)/256.));lip=mix(lip,neighbors,clear);}
 // Screen-space coverage follows the contour slope, including steep corners.
 // A spatially measured contour needs coverage antialiasing, not the legacy
 // broad tissue blend. Match the inner-edge footprint; keep old banks exact.
 float tissueFeather=observedLipProfileEnabled?.6:1.45+.45*oralRefinements.w*smoothstep(.10,.75,oralOpening);
 // Spatial shape resolution does not make the photographed skin/vermilion
 // transition sharper. Preserve V1's upper tissue blend independently of
 // the dense contour; the lower band and every oral coordinate stay exact.
 float upperTissueFeather=1.45+.45*oralRefinements.w*smoothstep(.10,.75,oralOpening);
 float outerUpperAA=softLipBoundary?max(upperTissueFeather/length(targetFrame.zw),.75*fwidth(p.y-outer.x)):aa;
 float outerLowerAA=softLipBoundary?max(tissueFeather/length(targetFrame.zw),.75*fwidth(p.y-outer.y)):aa;
 float lipMask=softLipBoundary?smoothstep(-outerUpperAA,outerUpperAA,p.y-outer.x)*(1.-smoothstep(-outerLowerAA,outerLowerAA,p.y-outer.y)):smoothstep(outer.x-aa,outer.x+aa,p.y)*(1.-smoothstep(outer.y-aa,outer.y+aa,p.y));
 vec4 combined=mix(photo,vec4(lip.rgb/max(lip.a,.00001),1.),lipMask*lip.a);
 float upperAA=softLipBoundary?max(aa,.75*fwidth(p.y-live.x)):aa;
 float lowerAA=softLipBoundary?max(aa,.75*fwidth(p.y-live.y)):aa;
 float tipAA=aax+lipFlex/length(targetFrame.zw);
 float interior=smoothstep(-upperAA,upperAA,p.y-live.x)*smoothstep(-lowerAA,lowerAA,live.y-p.y)*(1.-smoothstep(.5-tipAA,.5+tipAA,abs(flexCornerX(p.x))));
 interior*=softCommissureCoverage(flexCornerX(p.x),oralRefinements.w*lipFlex);
 // Opposing AA ramps alone leak 25% of the cavity at exact contact.
 if(any(notEqual(speechDelta,vec2(0.))))interior*=smoothstep(0.,max(upperAA,lowerAA)*2.,max(0.,live.y-live.x));
 float depth=p.y-live.x;
 vec4 oral;
 if(headOralChart){
  vec2 imagePoint=targetFrame.xy+vec2(localPoint.x*targetFrame.z-localPoint.y*targetFrame.w,localPoint.x*targetFrame.w+localPoint.y*targetFrame.z);
  vec3 point=vec3(imagePoint,1.);
  oral=headOralMaterial(vec2(dot(oralTransformX,point),dot(oralTransformY,point)),oralLowerHeadY);
 }else oral=oralMaterial(innerX,(128.5+127.*clamp(depth/.65,0.,1.))/256.);
 // Reveal a sufficiently open observation without stretching or whitening its
 // teeth. The first .08 of speech opening fades in the cavity; at closed poses
 // oralMass is zero, preserving the previous dark contact exactly.
 vec3 oralRgb=oral.a>.001?oral.rgb/oral.a:oralFallback;
 oralRgb=mix(oralFallback,oralRgb,clamp(oral.a,0.,1.)*smoothstep(0.,.16,oralMass));
 if(headOralChart){
  // A closed mouth has a photographed contact, not a constant dark stripe.
  // Unlike the teeth, this contact follows the inverse lip articulation.
  // Reveal the rigid plane gradually so it does not flash through tiny gaps.
  vec3 contact=texture(restImage,sourceUV(vec2(p.x,warpY(photoY,oldLive,rest)))).rgb;
  vec3 observed=oral.a>.001?oral.rgb/oral.a:oralFallback;
  oralRgb=mix(contact,mix(oralFallback,observed,clamp(oral.a,0.,1.)),smoothstep(0.,${HEAD_ORAL_REVEAL_MASS},oralMass));
 }
 if(oralDepth){
  // Contact shading stays inside the aperture. It cannot change lip pigment.
  float gap=max(0.,live.y-live.x),vertical=(p.y-live.x)/max(gap,.001);
  float side=smoothstep(.23,.50,abs(innerX));
  float contact=max(1.-smoothstep(0.,.14,vertical),smoothstep(.84,1.,vertical));
  oralRgb*=1.-(.16*side+.10*contact)*smoothstep(.02,.18,oralOpening);
 }
 if(oralContact&&interior>0.)oralRgb=oralContactColor(oralRgb,lip.rgb/max(lip.a,.00001),p,live,max(upperAA,lowerAA),oralTongue?1.:0.);
 combined=mix(combined,vec4(oralRgb,1.),interior);
 if(labialAttachmentEnabled){
  // A photographed metal piece translates with its penetration point; its
  // shape is not interpolated between inconsistent oral photographs.
  float x=labialPath[0].x;vec2 restAnchor=innerBounds(x,false),liveAnchor=innerBounds(flexCornerX(x),true);
  float shift=liveAnchor.y-restAnchor.y+centreShift*(1.-smoothstep(0.,.5,abs(x)));
  if(lowerLipBendEnabled)shift+=min(lowerLipDelta(x),max(0.,.5*(liveAnchor.y-liveAnchor.x)));
  vec2 attachmentDelta=vec2(0.);
  if(speechContact>0.||speechLabiodental>0.){
   float anchorAA=max(.001,.6/length(targetFrame.zw));
   vec2 anchor=liveAnchor+centreShift*(1.-smoothstep(0.,.5,abs(x))),edgeAnchor=outerBounds(x);
   float minimum=.02*(1.-smoothstep(.35,.5,abs(x)));
   edgeAnchor.x=min(edgeAnchor.x,anchor.x-minimum);edgeAnchor.y=max(edgeAnchor.y,anchor.y+minimum);
   if(lowerLipBendEnabled){float d=min(lowerLipDelta(x),max(0.,min(.5*(anchor.y-anchor.x),.5*(.72-edgeAnchor.y))));d*=smoothstep(2.*anchorAA,4.*anchorAA,anchor.y-anchor.x);anchor.y+=d;edgeAnchor.y+=d;}
   edgeAnchor.y+=lowerThicknessDelta(x,anchor,edgeAnchor);
   if(upperLipBendEnabled)anchor.x+=min(upperLipDelta(x),.5*(anchor.y-anchor.x))*smoothstep(2.*anchorAA,4.*anchorAA,anchor.y-anchor.x);
   float lift=upperLiftDelta(x,anchor,edgeAnchor)*smoothstep(2.*anchorAA,4.*anchorAA,anchor.y-anchor.x);anchor.x-=lift;edgeAnchor.x-=lift;
   if(oralDepth){float cut=min(.026*smoothstep(.28,.50,abs(mouthChartX(x))),.24*(anchor.y-anchor.x))*smoothstep(2.*anchorAA,5.*anchorAA,anchor.y-anchor.x)*smoothstep(0.,.15,oralOpening);anchor+=vec2(.5*cut,-.5*cut);}
   float dy=speechContactDeltas(vec2(x,anchor.y),vec2(x,anchor.y),anchor,edgeAnchor).y;
   attachmentDelta=physicalLipPoint(vec2(x,anchor.y+dy))-physicalLipPoint(vec2(x,anchor.y));
  }
  vec2 samplePoint=localPoint-vec2(0.,shift)-attachmentDelta;
  vec2 uv=vec2(dot(labialUVX.xy,samplePoint)+labialUVX.z,dot(labialUVY.xy,samplePoint)+labialUVY.z);
  vec4 nativeMetal=texture(tiles,vec3(uv,float(labialTexture)));
  if(all(greaterThanEqual(uv,vec2(0.)))&&all(lessThanEqual(uv,vec2(1.))))combined=mix(combined,vec4(nativeMetal.rgb/max(nativeMetal.a,.00001),1.),nativeMetal.a);
 }
 color=combined*edge;
 // Reconstruct this patch's final premultiplied framebuffer value on the
 // original head, then blend that full value with the native-mouth output.
 // The branch is boolean: a near-one gain must not select the wrong path
 // when it rounds to one at float-uniform precision.
 if(bankCrossfade){vec4 background=texture(restImage,sourceUV(localPoint));color+=background*(1.-color.a);}
}`;
const FS=mouthFragment(false), FSSeo=mouthFragment(true);
const photographicBank=bank=>isPhotographicOralMaterial(bank?.preparedMaterials);

/** Derive only the explicitly versioned photographic path. Both legacy shader
 * strings stay byte-identical. All measured lip code is shared without edits;
 * the photographed interior bypasses procedural oral materials and lighting.
 */
function photographicFragmentSource(){
 const replaceRange=(source,startMarker,endMarker,replacement)=>{
  const start=source.indexOf(startMarker),end=source.indexOf(endMarker,start);
  if(start<0||end<0)throw Error('Photographic oral shader boundary changed');
  return source.slice(0,start)+replacement+source.slice(end);
 };
 let source=FS.replace(ORAL_TONGUE_GLSL,'');
 source=replaceRange(source,'vec4 headOralMaterial(', '\nuniform bool labialAttachmentEnabled;',`
uniform vec4 photographicShifts;uniform vec2 photographicGap;uniform vec4 photographicBounds;
${PHOTOGRAPHIC_ORAL_GLSL}
vec4 headOralMaterial(vec2 point,float lowerY){
 if(oralNodeCount==0)return vec4(0.);
 vec2 samplePoint=photographicOralSourcePoint(point,photographicShifts,photographicGap);
 if(!photographicOralObserved(samplePoint,photographicBounds))return vec4(0.);
 return texture(tiles,vec3(photographicOralSourceUV(samplePoint),float(oralLayers[0])));
}
`);
 source=replaceRange(source,'vec2 contactEnamelSource(', 'vec2 lipChartPoint(',`vec2 contactEnamelSource(vec2 local){
 vec2 image=targetFrame.xy+vec2(local.x*targetFrame.z-local.y*targetFrame.w,local.x*targetFrame.w+local.y*targetFrame.z);
 vec3 q=vec3(image,1.);vec2 head=vec2(dot(oralTransformX,q),dot(oralTransformY,q));
 return photographicOralSourcePoint(head,photographicShifts,photographicGap);
}
`);
 source=replaceRange(source,' float depth=p.y-live.x;\n vec4 oral;', '\n if(labialAttachmentEnabled){',`
 vec2 imagePoint=targetFrame.xy+vec2(localPoint.x*targetFrame.z-localPoint.y*targetFrame.w,localPoint.x*targetFrame.w+localPoint.y*targetFrame.z);
 vec3 point=vec3(imagePoint,1.);
 vec4 oral=headOralMaterial(vec2(dot(oralTransformX,point),dot(oralTransformY,point)),0.);
 // Coverage alone changes at the aperture/contact. Native photographed RGB,
 // shadows and internal occlusions remain premultiplied and unchanged.
 float oralCoverage=interior*smoothstep(0.,${HEAD_ORAL_REVEAL_MASS},oralMass);
 // The clamped lip edge must never fill uncovered photographic interior.
 // Missing acquired alpha remains missing; no tissue or tooth is continued.
 combined=oral*oralCoverage+combined*(1.-interior);
`);
 return source;
}
export const PHOTOGRAPHIC_MOUTH_BANK_FRAGMENT_SOURCE=photographicFragmentSource();

/** Reuse measured lip geometry, but give the independent oral scene its own
 * sampling and contact coordinates. No oral half of a lip tile is sampled. */
function oralSceneFragmentSource(){
 let source=PHOTOGRAPHIC_MOUTH_BANK_FRAGMENT_SOURCE;
 const range=(start,end,replacement)=>{
  const a=source.indexOf(start),b=source.indexOf(end,a);
  if(a<0||b<0)throw Error('Measured lip shader boundary changed');
  source=source.slice(0,a)+replacement+source.slice(b);
 };
 range('uniform vec4 photographicShifts;','\nuniform bool labialAttachmentEnabled;',`
${ORAL_SCENE_GLSL}
vec4 headOralMaterial(vec2 point,float lowerY){return oralSceneEnabled?oralSceneSample(point):vec4(0.);}
`);
 range('float incisorContactY(float x){','vec2 contactEnamelSource(',`float incisorContactY(float x){return oralSceneIncisalY(x);}
`);
 range('vec2 contactEnamelSource(','vec2 lipChartPoint(',`vec2 contactEnamelSource(vec2 local){
 vec2 image=targetFrame.xy+vec2(local.x*targetFrame.z-local.y*targetFrame.w,local.x*targetFrame.w+local.y*targetFrame.z);
 vec3 q=vec3(image,1.);vec2 head=vec2(dot(oralTransformX,q),dot(oralTransformY,q));
 return head;
}
`);
 // The measured central incisal curve drives a continuous lip flexion. Its
 // endpoint height is clamped by oralSceneIncisalY; the existing anatomical
 // lip taper brings the displacement to zero at the commissures. Restricting
 // displacement to the small measurement span pulls an isolated skin column
 // down the chin. Only the observed central span establishes tooth contact.
 source=source.replace(`float oralCoverage=interior*smoothstep(0.,${HEAD_ORAL_REVEAL_MASS},oralMass);`,'float oralCoverage=interior;');
 return source;
}
export const ORAL_SCENE_MOUTH_BANK_FRAGMENT_SOURCE=oralSceneFragmentSource();

/** The new kind selects its own branch; old archives keep their exact shader. */
export function mouthBankFragmentSource(bank){
 if(bank?.preparedMaterials?.anatomicalOwnership&&(!bank.observedClosedContact||!bank.observedMobileLabial))throw Error('Anatomical ownership requires measured closed contact and live aperture');
 const source=isPhotographicOralScene(bank?.preparedMaterials)?ORAL_SCENE_MOUTH_BANK_FRAGMENT_SOURCE:photographicBank(bank)?PHOTOGRAPHIC_MOUTH_BANK_FRAGMENT_SOURCE:seoRuntimeBankEnabled(bank)?FSSeo:FS;
 if(!bank?.observedClosedContact)return usesLegacyUpperProjection(bank?.preparedMaterials)?withUpperArcadeProjectionFragment(source):source;
 if(!isPhotographicOralScene(bank.preparedMaterials))throw Error('Physical contact requires an observed oral scene');
 const fragment=withMaterialCageFragment(source.replace('uniform sampler2DArray tiles;', 'uniform bool observedPhysicalContact;uniform sampler2DArray tiles;')
  .replace('vec2 innerBounds(float x,bool live){float lo=1e5,hi=-1e5;', `
vec2 physicalInnerPoint(int k,bool lower){return liveContour[lower?(8-k)%8:k];}
float physicalInnerSegment(float x,int k,bool lower){
 vec2 a=physicalInnerPoint(k,lower),b=physicalInnerPoint(k+1,lower);float h=b.x-a.x,d=(b.y-a.y)/h,m0,m1;
 if(k==0){vec2 q=physicalInnerPoint(k+2,lower);float hn=q.x-b.x;m0=endSlope(d,(q.y-b.y)/hn,h,hn);}
 else{vec2 q=physicalInnerPoint(k-1,lower);float hp=a.x-q.x;m0=innerSlope((a.y-q.y)/hp,d,hp,h);}
 if(k==3){vec2 q=physicalInnerPoint(k-1,lower);float hp=a.x-q.x;m1=endSlope(d,(a.y-q.y)/hp,h,hp);}
 else{vec2 q=physicalInnerPoint(k+2,lower);float hn=q.x-b.x;m1=innerSlope(d,(q.y-b.y)/hn,h,hn);}
 float t=clamp((x-a.x)/h,0.,1.),t2=t*t,t3=t2*t;return(2.*t3-3.*t2+1.)*a.y+(t3-2.*t2+t)*h*m0+(-2.*t3+3.*t2)*b.y+(t3-t2)*h*m1;
}
vec2 innerBounds(float x,bool live){float lo=1e5,hi=-1e5;
 if(live){for(int branch=0;branch<2;branch++){if(branch==1&&observedPhysicalContact)break;for(int k=0;k<4;k++){vec2 a=physicalInnerPoint(k,branch==1),b=physicalInnerPoint(k+1,branch==1);if(x>=a.x&&x<=b.x){float y=physicalInnerSegment(x,k,branch==1);lo=min(lo,y);hi=max(hi,y);}}}return lo==1e5?vec2(0.):(observedPhysicalContact?vec2(lo):vec2(lo,hi));}`)
  .replace('float warpY(float y,vec2 live,vec2 src){', `${MATERIAL_TRANSPORT_GLSL}
bool physicalObservedDomain(float x){return x>=liveContour[0].x&&x<=liveContour[4].x;}
float innerTransportSlope(bool right,bool lower,bool live){
 int k=right?4:0,a=right?(lower?5:3):(lower?7:1),b=right?(lower?6:2):(lower?6:2);
 vec2 p=innerPoint(k,live),q=innerPoint(a,live),r=innerPoint(b,live);
 float h=abs(p.x-q.x),hn=abs(q.x-r.x);
 return endSlope((p.y-q.y)/(p.x-q.x),(q.y-r.y)/(q.x-r.x),h,hn);
}
vec2 innerTransportBounds(float x,bool live){
 vec2 left=innerPoint(0,live),right=innerPoint(4,live);
 if(x>=left.x&&x<=right.x)return innerBounds(x,live);
 bool r=x>right.x;vec2 corner=r?right:left;
 float slope=.5*(innerTransportSlope(r,false,live)+innerTransportSlope(r,true,live));
 return vec2(materialTransportTail(x,corner,slope,.72));
}
float outerTransportSlope(bool right,bool lower){
 int k=right?10:0,a=right?(lower?11:9):(lower?19:1),b=right?(lower?12:8):(lower?18:2);
 vec2 p=outerContour[k],q=outerContour[a],r=outerContour[b];
 float d=(p.y-q.y)/(p.x-q.x);if(!smoothLipContour)return d;
 return endSlope(d,(q.y-r.y)/(q.x-r.x),abs(p.x-q.x),abs(q.x-r.x));
}
vec2 outerTransportBounds(float x){
 vec2 left=outerContour[0],right=outerContour[10];
 if(x>=left.x&&x<=right.x)return outerBounds(x);
 bool r=x>right.x;vec2 corner=r?right:left;
 return vec2(materialTransportTail(x,corner,.5*(outerTransportSlope(r,false)+outerTransportSlope(r,true)),.72));
}
float warpY(float y,vec2 live,vec2 src){`)
  .replace('vec2 rest=innerBounds(p.x,false),live=innerBounds(flexCornerX(p.x),true),baseOuter=outerBounds(p.x),outer=baseOuter;', `bool physicalDomain=physicalObservedDomain(flexCornerX(p.x));
 vec2 rest=innerTransportBounds(p.x,false),live=innerTransportBounds(flexCornerX(p.x),true),baseOuter=outerTransportBounds(p.x),outer=baseOuter;`)
  .replace('interior*=softCommissureCoverage(', `if(!physicalDomain)interior=0.;
 interior*=softCommissureCoverage(`)
  .replace('float interior=smoothstep(-upperAA,upperAA,p.y-live.x)*smoothstep(-lowerAA,lowerAA,live.y-p.y)*', 'float intervalAA=max(upperAA,lowerAA);\n float interior=clamp(smoothstep(-intervalAA,intervalAA,p.y-live.x)-smoothstep(-intervalAA,intervalAA,p.y-live.y),0.,1.)*')
  .replace('if(any(notEqual(speechDelta,vec2(0.))))interior*=smoothstep(0.,max(upperAA,lowerAA)*2.,max(0.,live.y-live.x));',''));
 const profile=isObservedLipMaterialProfile(bank.observedLipThickness)?withLipMaterialProfileFragment(fragment):fragment;
 let result=bank.observedMobileLabial?withMobileApertureFragment(profile):profile;
 if(bank.preparedMaterials.kind==='photographic-oral-scene-v3'){
  if(!bank.observedMobileLabial)throw Error('Soft buccal source requires measured positive-aperture geometry');
  const from='vec4 oral=headOralMaterial(vec2(dot(oralTransformX,point),dot(oralTransformY,point)),0.);';
  if(!result.includes(from))throw Error('Buccal positive-aperture shader hook differs');
  result=result.replace(from,`vec3 buccalUV=vec3(-1.);float bx=flexCornerX(p.x);
 // Mobile tissue and its physical coverage share the final depth/contact
 // interval. The raw ribbon would sample inside the source at the live edges.
 if(apertureRibbonActive&&physicalDomain&&apertureRibbonDomain(bx)&&mobileContact.z>0.)buccalUV=vec3((bx-apertureRibbonX[0])/(apertureRibbonX[apertureRibbonCount-1]-apertureRibbonX[0]),(p.y-(live.x+live.y)*.5)/mobileContact.z+.5,1.);
 vec4 oral=oralSceneSample(vec2(dot(oralTransformX,point),dot(oralTransformY,point)),buccalUV);`);
 }
 if(usesLegacyUpperProjection(bank.preparedMaterials))result=withUpperArcadeProjectionFragment(result);
 if(bank.preparedMaterials?.anatomicalOwnership)result=withOralAnatomicalOwnershipFragment(result,bank.preparedMaterials);
 if(bank.observedMobileLabial){
  const scene=bank.preparedMaterials;
  result=withMobileOralSoftDomain(result,scene.lowerLipRegistration?{...scene,softTissueTransport:'live-native-aperture-v1'}:scene,
   {observedAperture:usesNativeExteriorTransport(bank.observedMobileLabial.exteriorTransport)});
 }
 if(bank.observedMobileLabial?.kind===OBSERVED_MOBILE_LABIAL_MATERIAL)result=withExternalLabialMaterial(result,bank);
 if(canonicalUpperObservation(bank.preparedMaterials))result=withCanonicalUpperProjectionFragment(result,bank.preparedMaterials,{shadeSpreadEnamel:bank.observedMobileLabial?.exteriorTransport===NATIVE_SUBLABIAL_SKIN_TRANSPORT});
 const lowerRegistration=bank.preparedMaterials?.lowerLipRegistration;
 if(lowerRegistration)result=withCanonicalLowerProjectionFragment(result,lowerRegistration.frontVisibleSpan,lowerRegistration.frontEnamelSpan);
 return bank.commissuralTissue?withCommissuralTissueFragment(result):result;
}
export const ORIGINAL_MOUTH_BANK_FRAGMENT_SOURCE=FS;
export const SEO_MOUTH_BANK_FRAGMENT_SOURCE=FSSeo;

/** Use the actual open pose neighbourhood, not v2's fixed wide-open donor.
 * A dominant photograph preserves its internal occlusions. Targets average
 * only observed incisal coordinates of that same neighbourhood. The source
 * node is consequently an identity map. Dominant transitions still need QA.
 */
export function photographicMouthFrame(bank,nodes){
 const material=validatePhotographicOralMaterial(bank.preparedMaterials);
 if(!Array.isArray(nodes)||nodes.length>27)throw new RangeError('Photographic mouth node limit');
 const descriptors=bank.anchors.flatMap(anchor=>anchor.nodes),observations=new Map(material.observations.map(o=>[o.tile,o])),seen=new Set(),candidates=[];
 for(const node of nodes){
  if(!Number.isInteger(node.layer)||node.layer<0||node.layer>=descriptors.length||seen.has(node.layer)||!Number.isFinite(node.weight)||node.weight<0||node.weight>1)throw new RangeError('Invalid photographic mouth node');
  seen.add(node.layer);
  if(node.weight===0||descriptors[node.layer].opening===0)continue;
  const observation=observations.get(node.layer);if(!observation)throw new RangeError('Missing open photographic mouth observation');
  candidates.push({observation,weight:node.weight});
 }
 if(!candidates.length)return null;
 candidates.sort((a,b)=>b.weight-a.weight||a.observation.tile-b.observation.tile);
 const selected=selectPhotographicOralContributions(material,[{tile:candidates[0].observation.tile,weight:candidates[0].weight}])[0].observation;
 const qualified=['upper','lower'].filter(key=>selected.registration[key]!==null);
 // Both edges must use the same measured cohort and normalized weights.
 // Their gap is then a convex average of positive acquired gaps; independent
 // upper/lower cohorts could cross when other photographs resolve only one row.
 const cohort=qualified.length?candidates.filter(({observation})=>qualified.every(key=>observation.registration[key]!==null)):[];
 const targetCohort={registration:qualified.length===2?'paired':qualified[0]??'identity',candidateCount:cohort.length};
 const target={upper:null,lower:null};
 for(const [key,edge]of [['upper',2],['lower',1]]){
  if(!selected.registration[key])continue;
  let x=0,y=0,total=0;
  for(const {observation,weight}of cohort){const band=observation.registration[key];x+=band[0]*weight;y+=band[edge]*weight;total+=weight;}
  target[key]=[x/total,y/total];
 }
 // Whole-photo translation uses each observed row independently. In
 // particular, losing a lower measurement must not change the upper cohort
 // when the dominant width changes. These independent targets are never used
 // together as a tissue-gap deformation, so they cannot fold the photograph.
 const rigidTarget={upper:null,lower:null},rigidTargetCohort={upper:0,lower:0};
 for(const [key,edge]of [['upper',2],['lower',1]]){
  const rows=candidates.filter(({observation})=>observation.registration[key]);
  const total=rows.reduce((sum,row)=>sum+row.weight,0);rigidTargetCohort[key]=rows.length;
  if(total>0)rigidTarget[key]=[0,edge].map(index=>rows.reduce((sum,row)=>sum+row.observation.registration[key][index]*row.weight,0)/total);
 }
 return {observation:selected,target,projection:createPhotographicOralProjection(selected,target),candidateCount:candidates.length,targetCohort,rigidTarget,rigidTargetCohort,selection:'dominant'};
}

function mouthBankProgramSource(bank){
 let source=mouthBankFragmentSource(bank);
 // On this measured exterior profile a uniform bound keeps Metal from
 // expanding the contour loop on its first draw.
 if(bank?.observedMobileLabial?.exteriorTransport===NATIVE_EXTERIOR_TRANSPORT){
  source=source.replace('uniform vec2 outerContour[20];','uniform vec2 outerContour[20];uniform int outerContourCount;')
   .replace('for(int k=0;k<20;k++){int j=(k+1)%20;', 'for(int k=0;k<outerContourCount;k++){int j=(k+1)%20;');
 }
 if(bank?.labialAttachment?.kind===NATIVE_LABIAL_ATTACHMENT)source=withNativeLabialAttachment(source);
 return compactShader(source);
}

const preparedMouthPrograms=new WeakMap();

export async function prepareMouthBankProgram(bank) {
 if(bank?.preparedMaterials?.kind!=='photographic-oral-scene-v3'||preparedMouthPrograms.has(bank))return;
 const source=mouthBankProgramSource(bank);
 const [shared,opaque]=await Promise.all([matchSharedMouthProgram(source),matchesOpaqueMouthSource(source)]);
 preparedMouthPrograms.set(bank,{source:shared?.fragment??source,shared,opaque:!!shared||opaque});
}

export function submitMouthBankProgram(gl,bank,cropMaterials=false){
 let {source,shared,opaque}=preparedMouthPrograms.get(bank)??{source:mouthBankProgramSource(bank)};
 // Apply the skin feather after certified program selection. Only profile 1
 // of the shared shader uses the measured boundary displacement.
 if(shared)source=withLowerLabialSkinBlend(source,'externalLabialActive&&mouthProgramVariant==1');
 else if(bank?.observedMobileLabial?.exteriorTransport===NATIVE_EXTERIOR_TRANSPORT||usesNativeLocalSkin(bank?.observedMobileLabial?.exteriorTransport))source=withLowerLabialSkinBlend(source);
 // Match the certified source before adapting the sampler to the uploaded chart.
 if(isPhotographicOralScene(bank?.preparedMaterials)){
  source=source.replaceAll('texture(tiles,','sampleMouthTile(')
   .replace('uniform sampler2DArray tiles;',`uniform sampler2DArray tiles;
uniform float tileVScale;
${cropMaterials?'uniform vec2 tileXRegion;\n':''}vec4 sampleMouthTile(vec3 uv){return texture(tiles,vec3(${cropMaterials?'(uv.x*256.-tileXRegion.x)/tileXRegion.y':'uv.x'},uv.y*tileVScale,uv.z));}`);
 }
 if(opaque)source=opaqueMouthFragment(source);
 // The certified shared profiles have five measured views and a native outer
 // contour on every renderable aperture. Their shader never uses cage fallback.
 const nativeExterior=!!shared&&!!bank.observedClosedContact&&bank.observedMobileLabial?.kind===OBSERVED_MOBILE_LABIAL_MATERIAL;
 if(nativeExterior)source=source.replace('uniform bool externalLabialActive;','const bool externalLabialActive=true;');
 const pending=submitPortraitProgram(gl,VS,source,'Mouth bank');
 observeMouthProgram(gl,VS,source,opaque===true);
 return {...pending,shared,opaque,nativeExterior};
}

// The head rebinds its depth fields to this unit on each head draw. The
// mouth owns the unit for its local pass, just as it owns the rest sampler.
const mouthCurveUnit=1;


const mouthMaterialLeases=new WeakSet();
export class MouthBankRenderer {
  #materialLease;#tileRegion=[0,0,256,256];#curveTexture=null;#curveBytes=0;
  #commissuralTissue=null;#commissuralFrame=null;#commissuralIndices=new Int32Array(27);#commissuralWeights=new Float32Array(27);
  #oralScene=false;#oralSceneMaterial=null;#oralSceneFrame=null;
  #photographic=false;#photographicFrame=null;#photographicContacts=new Map();#photographicBanks=null;
  #materialContactTransport=null;#oralSceneSampler=null;#lipSampler=null;#maximumSpeechOpening=1;
  #authenticatedSeo=false;#observedOralCalibration=null;#textureBytes=0;#portraitRefinements;#oralRefinements;#gl;#bank;#head;#upperEnamel=false;#upperDentition=false;#upperArchFrame=null;#smoothLipContour=false;#smoothLipMaterials=false;#softLipBoundary=false;#volumetricSpeech=false;#roundedSpeech=false;#oralDepth=false;#oralFloor=false;#oralTongue=false;#tongueMaterial=null;#oralContact=false;#oralArch=new Float32Array(27);#program;#texture;#vao;#vb;#u;#selection=null;
  #commonCentreDiagnostic=null;#centreShift=0;#outer=new Float32Array(40);#outerX;#chart=new Float32Array(10);#layers=new Int32Array(27);#weights=new Float32Array(27);
  #oralLayers=new Int32Array(6);#oralWeights=new Float32Array(6);#oralPartitions=new Float32Array(18);#cavityBands=new Float32Array(12);#upperShift=new Float32Array(6);
  #observedLipKnots=new Float32Array(132);#observedUpperKnots=new Float32Array(66);#incisorContact=null;#lowerKnots=new Float32Array(21);#upperKnots=new Float32Array(21);#sampling=null;
  #mandibularCurve=new Float32Array(18);#restBlendColor;#blendGain=null;#nativeExterior=false;
  constructor(gl,bank,banks,head,options={}){
    const sourceBank=bank,shared=options.mouthResources;
    this.#maximumSpeechOpening=options.maximumSpeechOpening??1;
    if(shared&&(!mouthMaterialLeases.has(shared)||shared.gl!==gl||shared.owners===0))throw Error('Invalid mouth material handoff');
    this.#oralScene=isPhotographicOralScene(bank.preparedMaterials);
    if(this.#oralScene){this.#oralSceneSampler=shared?.sampler??compilePhotographicOralSceneForMouthBank(bank.preparedMaterials,bank);bank={...bank,preparedMaterials:this.#oralSceneSampler.scene};}
    this.#photographic=photographicBank(bank)||this.#oralScene;
    if(this.#photographic){if(!this.#oralScene)validatePhotographicOralMaterial(bank.preparedMaterials);if(bank.version!==2)throw Error('Photographic oral material requires the fixed head chart');}
    this.#authenticatedSeo=seoRuntimeBankEnabled(bank);
    this.#observedOralCalibration=options.observedOralCalibration??null;this.#upperEnamel=!!options.upperEnamel&&!!options.volumetricSpeech&&bank.version===2&&!!bank.anchors[0].oralPartition&&!!bank.upperDentalRegistration;
    this.#upperDentition=!!canonicalUpperObservation(bank.preparedMaterials)||(!this.#photographic&&!!options.upperDentition&&this.#upperEnamel);
    this.#volumetricSpeech=!!options.volumetricSpeech;this.#roundedSpeech=!!options.roundedSpeech;this.#oralDepth=!!options.oralDepth;this.#oralFloor=!!options.oralFloor;this.#oralTongue=!!options.oralTongue&&head.oralArchEnabled===true&&!!bank.mandibularPlane;this.#oralContact=!!options.oralContact;this.#softLipBoundary=!!options.softLipBoundary;this.#smoothLipContour=!!options.smoothLipContour;this.#smoothLipMaterials=!!options.smoothLipMaterials&&bank.version===2;
    this.#oralRefinements=resolveOralRefinements(options.oralRefinements,this.#oralTongue&&this.#oralDepth&&this.#oralContact&&bank.version===2);
    this.#portraitRefinements=resolvePortraitRefinements(options.portraitRefinements,this.#oralTongue&&this.#volumetricSpeech);
    this.#gl=gl;this.#bank=bank;this.#head=head;
    this.#lipSampler=compileObservedLipSampler(bank.observedLipThickness);
    if(bank.observedMobileLabial)this.#materialContactTransport=compileMobileLabialMaterialTransport(bank.anchors);
    this.#restBlendColor=Float32Array.from(gl.getParameter(gl.BLEND_COLOR));
    this.#outerX=new Float32Array(bank.anchors[0].reference.outer20.map(p=>p[0]));
    const count=bank.anchors.reduce((n,a)=>n+a.nodes.length,0)+(bank.labialAttachment?1:0);
    const exterior=options.commissuralPixels??[];
    if(bank.commissuralTissue){
      this.#commissuralTissue=compileCommissuralTissue(bank.commissuralTissue,bank);
      if(!this.#oralScene||!bank.observedClosedContact||!bank.observedMobileLabial||exterior.length!==bank.commissuralTissue.textures.length)throw Error('Observed commissural pixels/geometry missing');
    }else if(exterior.length)throw Error('Undeclared commissural pixels');
    if(exterior.some(b=>!(b instanceof Uint8Array)||b.length!==256*256*4))throw Error('Invalid packed commissural pixels');
    if(banks.length!==count)throw Error('Invalid mouth bank pixels');
    for(const material of banks){
      const chart=rgbaChart(material,256,256);
      if(!chart||(!(material instanceof Uint8Array)&&(!this.#oralScene||!options.tileRects)))throw Error('Invalid mouth bank pixels');
      const b=chart.pixels;
      if(!shared)for(let i=0;i<b.length;i+=4)if(b[i]>b[i+3]||b[i+1]>b[i+3]||b[i+2]>b[i+3])throw Error('Mouth bank pixels must be premultiplied');
    }
    if(!shared){
      for(const b of exterior)for(let i=0;i<b.length;i+=4)if(b[i]>b[i+3]||b[i+1]>b[i+3]||b[i+2]>b[i+3])throw Error('Commissural pixels must be premultiplied once');
    }
    if(this.#photographic&&!this.#oralScene){
      // Selection needs only acquired oral alpha, not retained RGB copies.
      this.#photographicBanks=[];
      for(const observation of bank.preparedMaterials.observations)this.#photographicBanks[observation.tile]=Uint8Array.from({length:256*128},(_,i)=>banks[observation.tile][(128*256+i)*4+3]);
    }
    if(!this.#photographic&&!isPreparedOralMaterial(bank.preparedMaterials))throw Error('Compiled oral materials required');
    if(bank.upperLipLift?.kind!=='measured-upper-lip-lift-v1')throw Error('Measured upper lip lift required');
    this.#tongueMaterial=this.#photographic?null:{tone:bank.preparedMaterials.tongueTone};
    this.#incisorContact=this.#photographic?null:incisorContactKnots(bank,banks[5]);
    if(this.#photographic&&!this.#oralScene)for(const observation of bank.preparedMaterials.observations){
      if(observation.tile>=banks.length)throw Error('Photographic oral tile is missing');
      if(!observation.registration.upper)continue;
      // Observe delivered enamel once, without a runtime RGB segmentation pass.
      // The source band restricts the scan to the measured upper row. Missing
      // central support disables this contact residual instead of inventing it.
      const probe={version:2,oralOrigin:bank.oralOrigin,upperDentalRegistration:{},anchors:[{oralPartition:{splitY:observation.registration.upper[2]}}]};
      this.#photographicContacts.set(observation.tile,incisorContactKnots(probe,banks[observation.tile]));
    }
    if(gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS)<count+exterior.length)throw Error('Insufficient mouth bank texture layers');
    try{
      const pending=options.program??submitMouthBankProgram(gl,preparedMouthPrograms.has(sourceBank)?sourceBank:bank,options.cropMaterials);
      this.#program=pending.take();
      this.#nativeExterior=!!pending.nativeExterior;
      if(pending.opaque)this.#blendGain=gl.getUniformLocation(this.#program,'unifiedMouthGain');
      this.#u={};for(const key of [...LABIAL_ATTACHMENT_UNIFORMS,'speechContact','speechLabiodental','incisorContactEnabled','incisorContactKnots[0]','labialAttachmentEnabled','labialPath[0]','labialBallRadius','labialUVX','labialUVY','labialTexture','bankCrossfade','tissueResponse','oralSpace','oralRefinements','oralTissueTone','oralPhotographicTissue','lowerDentalReveal','oralTongue','oralSoftGeometry','tongueBand','tongueHeight','tongueShape','lipFlex','lipTissueVolume','upperDentition','upperDentalX','upperDentalY','upperDentalKnots[0]','upperEnamel','upperEnamelDatum','oralContact','oralLipRecess','oralFloor','oralDepth','oralArchKnots[0]','dentalRecess','cavityRecess','oralOpening','softLipBoundary','smoothLipContour','maxillaryCurveGain','mandibularCurveEnabled','mandibularCurveKnots[0]','sharedMandible','mandibularPartition','upperLipBendEnabled','upperLipLift','upperLipBendKnots[0]','lowerLipThickness','observedLipThickness','observedLipBlend','observedLipProfileEnabled','observedLipProfileKnots[0]','observedLipProfileCount','observedLipShapeEnabled','observedLipRegistrationEnabled','observedUpperInnerKnots[0]','lowerLipBendEnabled','lowerLipBendKnots[0]','targetFrame','imageSize','tiles','restImage','restContour[0]','liveContour[0]','outerContour[0]','chartKnots[0]','referenceOuterX[0]','nodeCount','layers[0]','weights[0]','oralNodeCount','oralLayers[0]','oralWeights[0]','oralPartitions[0]','oralCavityBands[0]','oralUpperShift[0]','oralLowerHeadY','oralLowerHeadX','headOralChart','oralTransformX','oralTransformY','oralOrigin','centreShift','oralMass','oralFallback','noseFloor','mouthWidth','mouthCorner','mouthStretch','cornerOffset'])this.#u[key]=gl.getUniformLocation(this.#program,key);
      if(bank.observedClosedContact)for(const key of ['observedPhysicalContact',...MATERIAL_CAGE_UNIFORMS]){this.#u[key]=gl.getUniformLocation(this.#program,key);if(this.#u[key]===null&&(key==='observedPhysicalContact'||bank.observedMobileLabial?.kind!==OBSERVED_MOBILE_LABIAL_MATERIAL))throw Error('Missing observed physical material uniform '+key);}
      if(usesLegacyUpperProjection(bank.preparedMaterials))for(const key of UPPER_ARCADE_UNIFORMS){this.#u[key]=gl.getUniformLocation(this.#program,key);if(this.#u[key]===null)throw Error('Missing upper projection uniform '+key);}
      if(bank.preparedMaterials?.anatomicalOwnership?.mobileLabial.length){const key='oralMobileTexels[0]';this.#u[key]=gl.getUniformLocation(this.#program,key);if(this.#u[key]===null)throw Error('Missing mobile oral material uniform');}
      if(this.#commissuralTissue)for(const key of COMMISSURAL_TISSUE_UNIFORMS){this.#u[key]=gl.getUniformLocation(this.#program,key);if(this.#u[key]===null)throw Error('Missing commissural tissue uniform '+key);}
      if(bank.observedMobileLabial?.kind===OBSERVED_MOBILE_LABIAL_MATERIAL)for(const key of EXTERNAL_LABIAL_UNIFORMS){this.#u[key]=gl.getUniformLocation(this.#program,key);if(this.#u[key]===null&&!(this.#nativeExterior&&key==='externalLabialActive'))throw Error('Missing external material uniform '+key);}
      if(usesNativeExteriorTransport(bank.observedMobileLabial?.exteriorTransport))for(const key of EXTERNAL_LABIAL_COLLAR_UNIFORMS){this.#u[key]=gl.getUniformLocation(this.#program,key);if(this.#u[key]===null)throw Error('Missing external collar uniform '+key);}
      if(usesNativeSkinClearance(bank.observedMobileLabial?.exteriorTransport)){
        this.#u.externalLabialSkinParameters=gl.getUniformLocation(this.#program,'externalLabialSkinParameters[0]');
        if(this.#u.externalLabialSkinParameters===null)throw Error('Missing external labial skin parameters uniform');
      }
      this.#u.speechSpread=gl.getUniformLocation(this.#program,'speechSpread');
      if(bank.observedMobileLabial)for(const key of APERTURE_RIBBON_UNIFORMS){this.#u[key]=gl.getUniformLocation(this.#program,key);if(this.#u[key]===null)throw Error('Missing mobile aperture uniform '+key);}
      if(isObservedLipMaterialProfile(bank.observedLipThickness))for(const key of LIP_MATERIAL_PROFILE_UNIFORMS){this.#u[key]=gl.getUniformLocation(this.#program,key);if(this.#u[key]===null&&!this.#nativeExterior)throw Error('Missing material profile uniform '+key);}
      if(this.#photographic)for(const key of this.#oralScene?ORAL_SCENE_UNIFORMS:['photographicShifts','photographicGap','photographicBounds'])this.#u[key]=gl.getUniformLocation(this.#program,key);
      // Immutable material configuration is uploaded once, outside the frame loop.
      gl.useProgram(this.#program);
      const outerContourCount=gl.getUniformLocation(this.#program,'outerContourCount');
      if(outerContourCount!==null)gl.uniform1i(outerContourCount,this.#outer.length/2);
      if(pending.shared){
        const {variant,width,height,values}=pending.shared;
        this.#curveTexture=gl.createTexture();
        if(!this.#curveTexture)throw Error('Shared mouth curve texture allocation failed');
        const previous=gl.getParameter(gl.ACTIVE_TEXTURE);
        gl.activeTexture(gl.TEXTURE0+mouthCurveUnit);
        const binding=gl.getParameter(gl.TEXTURE_BINDING_2D);
        try{
          gl.bindTexture(gl.TEXTURE_2D,this.#curveTexture);
          gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
          gl.texImage2D(gl.TEXTURE_2D,0,gl.RG32F,width,height,0,gl.RG,gl.FLOAT,values);
        }finally{
          gl.bindTexture(gl.TEXTURE_2D,binding);
          gl.activeTexture(previous);
        }
        this.#curveBytes=values.byteLength;
        gl.uniform1i(gl.getUniformLocation(this.#program,'mouthCurvePoints'),mouthCurveUnit);
        gl.uniform1i(gl.getUniformLocation(this.#program,'mouthProgramVariant'),variant);
      }
      if(this.#commissuralTissue){const c=bank.commissuralTissue;gl.uniform1i(this.#u.commissuralTextureBase,count);gl.uniform4fv(this.#u.commissuralBounds,c.bounds);gl.uniform2fv(this.#u['commissuralBlendCentres[0]'],c.blend.centres.flat());gl.uniform2fv(this.#u.commissuralRadii,c.blend.radii);gl.uniform1f(this.#u.commissuralInnerRadius,c.blend.innerRadius);}
      gl.uniform1i(this.#u.incisorContactEnabled,this.#incisorContact?1:0);
      if(this.#incisorContact)gl.uniform3fv(this.#u['incisorContactKnots[0]'],this.#incisorContact);
      gl.uniform1f(this.#u.tissueResponse,this.#portraitRefinements.tissue?1:0);
      gl.uniform1f(this.#u.oralSpace,this.#portraitRefinements.oralSpace?1:0);
      gl.uniform4fv(this.#u.oralRefinements,oralRefinementVector(this.#oralRefinements));
      gl.uniform1i(this.#u.oralPhotographicTissue,bank.preparedMaterials.photographicTissue===true?1:0);
      gl.uniform3fv(this.#u.oralTissueTone,(this.#tongueMaterial?.tone??[0,0,0]).map(x=>x/255));
      this.#vao=gl.createVertexArray();this.#vb=gl.createBuffer();if(!this.#vao||!this.#vb)throw Error('Mouth bank geometry allocation failed');gl.bindVertexArray(this.#vao);gl.bindBuffer(gl.ARRAY_BUFFER,this.#vb);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,1,1,-1,-1,1,1,-1,1]),gl.STATIC_DRAW);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
      if(shared){
        this.#tileRegion=shared.tileRegion;
        shared.owners++;
        this.#materialLease=shared;
        this.#texture=shared.texture;
        this.#oralSceneMaterial=shared.material;
        this.#textureBytes=shared.bytes;
      }else{
        this.#texture=gl.createTexture();if(!this.#texture)throw Error('Mouth bank texture allocation failed');gl.activeTexture(gl.TEXTURE9);gl.bindTexture(gl.TEXTURE_2D_ARRAY,this.#texture);for(const[k,v]of[[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D_ARRAY,k,v);
        // Separate oral photographs leave the bottom of regional lip charts unused.
        // The last allocated row stays transparent for linear filtering at the crop.
        if(this.#oralScene&&!exterior.length&&options.tileRects?.length===banks.length&&banks.every(b=>!(b instanceof Uint8Array))){
          const height=Math.min(256,1+Math.max(...options.tileRects.map(([,y,,h])=>y+h)));
          const [x,,width]=options.cropMaterials?alphaChartRegion(banks,256,256):this.#tileRegion;
          this.#tileRegion=alignColorChart(gl,[x,0,width,height],256,256);
        }
        const [,,width,height]=this.#tileRegion;
        this.#textureBytes=uploadPortraitColor(gl,this.#texture,()=>{
          gl.texStorage3D(gl.TEXTURE_2D_ARRAY,1,gl.RGBA8,width,height,count+exterior.length);
          // Packed observations only occupy their registered chart rectangles.
          if(options.tileRects)uploadMakeupLayers(gl,9,this.#texture,256,banks,options.tileRects.entries(),0,this.#tileRegion);
          else for(let i=0;i<count;i++)gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,0,0,0,i,256,256,1,gl.RGBA,gl.UNSIGNED_BYTE,banks[i]);
          exterior.forEach((pixels,i)=>gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,0,0,0,count+i,256,256,1,gl.RGBA,gl.UNSIGNED_BYTE,pixels));
        },width*height*(count+exterior.length)*4);
        if(this.#oralScene){this.#oralSceneMaterial=new PhotographicOralSceneMaterial(gl,bank.preparedMaterials,options.oralScenePixels,{deferErrorCheck:true});this.#textureBytes+=this.#oralSceneMaterial.gpuTextureBytes;}
      }
      if(this.#photographic){
        this.#u.tileVScale=gl.getUniformLocation(this.#program,'tileVScale');
        this.#u.tileXRegion=gl.getUniformLocation(this.#program,'tileXRegion');
      }
      const error=gl.getError();if(error!==gl.NO_ERROR)throw Error('Mouth bank WebGL2 allocation error '+error);
    }catch(e){this.dispose();throw e;}
  }
  get gpuTextureBytes(){return this.#texture?this.#textureBytes+this.#curveBytes:0;}
  get canUpdateMakeup(){return this.#oralScene&&(!this.#materialLease||this.#materialLease.owners===1);}
  retainMaterials(){
    if(!this.#gl||!this.#oralScene)return undefined;
    const lease=this.#materialLease??={gl:this.#gl,texture:this.#texture,material:this.#oralSceneMaterial,
      sampler:this.#oralSceneSampler,bytes:this.#textureBytes,tileRegion:this.#tileRegion,owners:1};
    mouthMaterialLeases.add(lease);
    lease.owners++;
    let released=false;
    return {lease,release(){
      if(released)return;
      released=true;
      releaseMouthMaterials(lease);
    }};
  }
  updateMakeup(materials,targets){
    if(this.#materialLease?.owners>1)throw Error('Mouth materials are shared by a replacement');
    const gl=this.#gl;
    if(targets.has('mouth'))uploadMakeupLayers(gl,9,this.#texture,256,materials.mouth,targets.get('mouth'),0,this.#tileRegion);
    if(targets.has('commissural'))uploadMakeupLayers(gl,9,this.#texture,256,materials.commissuralPixels,targets.get('commissural'),materials.mouth.length);
    if(targets.has('oral'))this.#oralSceneMaterial.updateMakeup(materials.oralPixels);
  }
  reset(){this.#commissuralFrame=null;this.#commonCentreDiagnostic=null;this.#selection=null;this.#centreShift=0;this.#sampling=null;this.#photographicFrame=null;this.#oralSceneFrame=null;}
  get diagnostics(){const t=Math.min(1,(this.#selection?.oralMass??0)/(this.#bank.version===2?HEAD_ORAL_REVEAL_MASS:.16));return{kind:this.#bank.kind,oralRefinements:this.#oralRefinements,portraitRefinements:this.#portraitRefinements,tongueMaterial:this.#tongueMaterial,upperEnamelReference:!this.#photographic&&this.#upperEnamel?{layer:5,projection:"head-oral-chart"}:null,anchors:this.#bank.anchors.map(a=>a.index),coverage:this.#selection?.coverage??0,frontalFallbackCoverage:this.#selection?.frontalFallbackCoverage??0,centreShiftLocal:this.#centreShift,commonCentreDiagnostic:this.#commonCentreDiagnostic,nodes:this.#selection?.nodes??[],oralNodes:this.#oralScene?[]:this.#photographic?(this.#photographicFrame?[{layer:this.#photographicFrame.observation.tile,weight:1}]:[]):this.#selection?.oralNodes??[],oralReveal:this.#oralScene?(this.#oralSceneFrame?1:0):t*t*(3-2*t),lowerLipBend:this.#bank.lowerLipBend?.kind??null,upperLipDrape:this.#bank.upperLipDrape?.kind??null,sampling:this.#sampling};}
  #projectCentre(target,live,opening,width){
    const ref=this.#bank.anchors[0].reference;
    return projectPoseRelativeOralCentre(this.#observedOralCalibration.centreRegistration,{photoOpening:observedPhotoOpening(this.#observedOralCalibration,opening,width),width,referenceFrame:ref.frame,referenceInner8:ref.inner8,target,live,projectNeutralSpeechPoint:p=>this.#head.projectNeutralSpeechPoint(p),rotateOralVector:p=>this.#head.rotateOralVector(p)});
  }
  sharedMandibularFrame({target,rest,live,controls,iod,physicalContact=null}){
    if(this.#bank.version!==2||!this.#bank.mandibularPlane)return null;
    const centre=contour=>{let lo=Infinity,hi=-Infinity;for(let k=0;k<8;k++){const j=(k+1)%8,ax=contour[k*2],bx=contour[j*2];if(Math.min(ax,bx)<=0&&Math.max(ax,bx)>=0&&Math.abs(bx-ax)>1e-7){const y=contour[k*2+1]+(contour[j*2+1]-contour[k*2+1])*(-ax)/(bx-ax);lo=Math.min(lo,y);hi=Math.max(hi,y);}}return (lo+hi)/2;};
    const ref=this.#bank.anchors[0].reference,length=Math.hypot(target[2],target[3]);
    const centreShift=physicalContact?physicalContact.centreShift:usesPoseRelativeOralCentre(this.#observedOralCalibration)?this.#projectCentre(target,live,controls.speechOpening,0).centreShift:centre(rest)+(seoRuntimeCentre(this.#bank,this.#observedOralCalibration,controls.speechOpening,0)??speechApertureCentreResidual(controls.speechOpening,0))*iod/length-centre(live);
    const chart=mouthBankHeadChart(ref.frame,p=>this.#head.projectHeadPoint(p));
    const lower=liveLowerHeadPoint({targetFrame:target,liveContour:live,centreShift,headChart:chart,mouthStretch:0,lowerContourY:physicalContact?observedContactBounds(live,0,physicalContact.contact)[1]:undefined});
    const open=Math.max(0,Math.min(1,controls.speechOpening/.6));
    if(this.#oralDepth&&this.#head.oralArchEnabled)lower.head[1]+=.025*open*open*(3-2*open);
    return sharedMandibularDatum({lowerY:lower.head[1],attachmentY:calibratedMandibularAttachmentY(this.#bank.mandibularPlane,controls.speechJaw,0,this.#observedOralCalibration),
      restLowerY:physicalContact?.referenceContactCentre??innerBoundsPchip(ref.inner8,0)[1],restAttachmentY:calibratedMandibularAttachmentY(this.#bank.mandibularPlane,0,0,this.#observedOralCalibration),jaw:controls.speechJaw});
  }
  get ownsLabialAttachment(){return this.#bank.labialAttachment?.kind===NATIVE_LABIAL_ATTACHMENT;}
  draw({target,rest,live,controls,fields,weights,count,restTexture,noseFloor,iod,appearanceGain=1,physicalContact=null,physicalRestContour=null}){
    // Positive contact phase was solved in this same pass; negative seal values
    // still use the photographic policy directly. Mobile projection retains phase.
    assertSeoRendererBank(this.#authenticatedSeo,this.#bank);const photoOpening=this.#bank.observedClosedContact?(controls.speechOpening>0&&physicalContact?physicalContact.phase:contactPhotoOpening(this.#observedOralCalibration,controls.speechOpening,controls.speechWidth)):observedPhotoOpening(this.#observedOralCalibration,controls.speechOpening,controls.speechWidth);const s=this.#selection=selectMouthBank(this.#bank,controls.speechWidth,controls.speechOpening,fields,weights,count,{smoothMaterials:this.#smoothLipMaterials,frontalMaterialOpening:photoOpening,viewMaterialOpenings:physicalContact?.sourcePhases??null});
    if(!s.nodes.length)return;
    if(this.#oralScene)this.#oralSceneFrame=this.#oralSceneSampler.sample(s.nodes,controls.speechTongueTip??0,{opticalWeights:physicalContact?.opticalWeights??null,materialPhases:physicalContact?.sourcePhases??null});
    else if(this.#photographic)this.#photographicFrame=photographicMouthFrame(this.#bank,s.nodes);
    const centre=contour=>{let lo=Infinity,hi=-Infinity;for(let k=0;k<8;k++){const j=(k+1)%8,ax=contour[k*2],bx=contour[j*2];if(Math.min(ax,bx)<=0&&Math.max(ax,bx)>=0&&Math.abs(bx-ax)>1e-7){const y=contour[k*2+1]+(contour[j*2+1]-contour[k*2+1])*(-ax)/(bx-ax);lo=Math.min(lo,y);hi=Math.max(hi,y);}}return (lo+hi)/2;};
    const length=Math.hypot(target[2],target[3]);
    this.#commonCentreDiagnostic=physicalContact?{...physicalContact,contour:Array.from(physicalContact.contour),closedContour:Array.from(physicalContact.closedContour),referenceContactContour:Array.from(physicalContact.referenceContactContour)}:(usesPoseRelativeOralCentre(this.#observedOralCalibration)?this.#projectCentre(target,live,controls.speechOpening,controls.speechWidth):null);
    this.#centreShift=this.#commonCentreDiagnostic?.centreShift??(centre(rest)+(seoRuntimeCentre(this.#bank,this.#observedOralCalibration,controls.speechOpening,controls.speechWidth)??speechApertureCentreResidual(controls.speechOpening,controls.speechWidth))*iod/length-centre(live));
    if(!Number.isFinite(this.#centreShift)||iod<=0)throw Error('Invalid measured mouth bank centre');
    const ref=this.#bank.anchors[0].reference;
    const lipFlex=this.#volumetricSpeech&&this.#softLipBoundary&&this.#bank.version===2?lipFlexibilityGain(controls.speechOpening,controls.speechWidth):0;
    const externalMaterialActive=this.#bank.observedMobileLabial?.kind===OBSERVED_MOBILE_LABIAL_MATERIAL&&!!(physicalContact?.outerDisplacement||physicalContact?.outerContour);
    if(this.#nativeExterior&&!externalMaterialActive)throw Error('Native mouth exterior is missing');
    let materialCage=null;
    if(this.#bank.observedClosedContact&&!externalMaterialActive){
      const cageInput={sourceContact:physicalRestContour,targetContact:this.#materialContactTransport?this.#materialContactTransport(live,physicalContact):live,centreShift:this.#centreShift,lipFlex,tissueResponse:this.#portraitRefinements.tissue?1:0};
      materialCage=compileMaterialCage({...cageInput,support:projectedMaterialCageSupport(cageInput)});
    }
    this.#commissuralFrame=this.#commissuralTissue?.sample(s.nodes)??null;
    mouthBankChartKnots(ref.inner8,rest,this.#chart);
    const materialAtlasKnots=materialCage?mouthBankChartKnots(ref.inner8,physicalRestContour):null;
    ref.outer20.forEach((p,i)=>this.#outer.set(toFeaturePoint(this.#head.projectReferencePoint(fromFeaturePoint(p,ref.frame)),target),i*2));
    const externalSource=(physicalContact?.outerDisplacement||physicalContact?.outerContour)?this.#outer.slice():null;
    if(physicalContact?.outerContour)this.#outer.set(physicalContact.outerContour);
    else if(externalSource)ref.outer20.forEach((p,i)=>{const q=toFeaturePoint(this.#head.projectNeutralSpeechPoint(fromFeaturePoint(p,ref.frame),Math.min(0,controls.speechOpening)),target);this.#outer.set(q.map((v,axis)=>v+physicalContact.outerDisplacement[2*i+axis]),2*i);});
    // Native external lips keep their own source geometry gates. Their atlas
    // does not use the legacy inner cage or its fixed support certificate.
    const materialProfile=isObservedLipMaterialProfile(this.#bank.observedLipThickness);
    const externalCollar=externalSource&&usesNativeExteriorTransport(this.#bank.observedMobileLabial.exteriorTransport)?certifyExternalLabialCollar(this.#outer,externalSource,{smoothContour:this.#smoothLipContour}):null;
    const materialProfileFrame=materialProfile&&!externalSource?compileLipMaterialProfileFrame(this.#bank.observedLipThickness,materialCage,this.#outer,{smoothContour:this.#smoothLipContour}):null;
    this.#layers.fill(0);this.#weights.fill(0);s.nodes.forEach((n,i)=>{this.#layers[i]=n.layer;this.#weights[i]=n.weight;});
    this.#oralLayers.fill(0);this.#oralWeights.fill(0);s.oralNodes.forEach((n,i)=>{this.#oralLayers[i]=n.layer;this.#oralWeights[i]=n.weight;});
    this.#oralPartitions.fill(0);s.oralNodes.forEach((n,i)=>{const partition=this.#bank.anchors[Math.floor(n.layer/9)].oralPartition;if(partition)this.#oralPartitions.set([partition.splitY,partition.lowerY,1],i*3);});
    if(!this.#photographic)upperDentalShifts(this.#bank.upperDentalRegistration,s.oralNodes,this.#upperShift,this.#volumetricSpeech?this.#head.upperDentalTarget(this.#bank.upperDentalRegistration,this.#bank.anchors):undefined);
    this.#cavityBands.fill(0);s.oralNodes.forEach((n,i)=>{const band=this.#bank.anchors[Math.floor(n.layer/9)].oralPartition?.cavityBand;if(band)this.#cavityBands.set(band,i*2);});
    const gl=this.#gl,u=this.#u;gl.useProgram(this.#program);gl.bindVertexArray(this.#vao);gl.activeTexture(gl.TEXTURE9);gl.bindTexture(gl.TEXTURE_2D_ARRAY,this.#texture);gl.activeTexture(gl.TEXTURE7);gl.bindTexture(gl.TEXTURE_2D,restTexture);
    if(u.tileVScale!=null)gl.uniform1f(u.tileVScale,256/this.#tileRegion[3]);
    if(u.tileXRegion!=null)gl.uniform2f(u.tileXRegion,this.#tileRegion[0],this.#tileRegion[2]);
    if(this.#commissuralTissue){
      const c=this.#commissuralFrame;this.#commissuralIndices.fill(0);this.#commissuralWeights.fill(0);
      c.rows.forEach((r,i)=>{this.#commissuralIndices[i]=r.index;this.#commissuralWeights[i]=r.weight;});
      gl.uniform1i(u.commissuralActive,c.active?1:0);gl.uniform1i(u.commissuralCount,c.rows.length);gl.uniform1iv(u['commissuralIndices[0]'],this.#commissuralIndices);gl.uniform1fv(u['commissuralWeights[0]'],this.#commissuralWeights);
      const cornerX=x=>unflexMaterialAbscissa(x,lipFlex,this.#portraitRefinements.tissue?1:0);
      gl.uniform2fv(u['commissuralCorners[0]'],[materialCage?materialCage.uploadKnots[1][0]:cornerX(live[0]),live[1],materialCage?materialCage.uploadKnots[5][0]:cornerX(live[8]),live[9]]);
    }
    if(this.#bank.observedClosedContact){if(!physicalContact)throw Error('Physical contact geometry is missing');gl.uniform1i(u.observedPhysicalContact,physicalContact.contact?1:0);if(materialCage){gl.uniform1i(u.materialCageIdentity,materialCage.identity?1:0);gl.uniform1f(u.materialCageSupport,materialCage.support);gl.uniform3fv(u['materialCageKnots[0]'],Float32Array.from(materialCage.uploadKnots.flat()));gl.uniform3fv(u['materialCageSource[0]'],Float32Array.from(materialCage.sourceKnots.flat()));gl.uniform3fv(u['materialCageTarget[0]'],Float32Array.from(materialCage.targetKnots.flat()));gl.uniform2fv(u['materialCageAtlasKnots[0]'],materialAtlasKnots);}}
    if(this.#bank.observedMobileLabial?.kind===OBSERVED_MOBILE_LABIAL_MATERIAL){gl.uniform1i(u.externalLabialActive,externalSource?1:0);gl.uniform2fv(u['externalLabialSource[0]'],externalSource??this.#outer);}
    if(externalCollar){gl.uniform4f(u.externalLabialCollarCentres,...externalCollar.targetCentre,...externalCollar.sourceCentre);gl.uniform3f(u.externalLabialCollarTranslation,...externalCollar.shift,externalCollar.translation?1:0);}
    if(externalCollar&&u.externalLabialSkinParameters)gl.uniform4fv(u.externalLabialSkinParameters,externalLabialSkinParameters(this.#outer,externalSource));
    const mobileRibbon=physicalContact?.ribbon??null;
    if(this.#bank.observedMobileLabial)uploadApertureRibbon(gl,u,mobileRibbon);
    if(materialProfileFrame){gl.uniform4fv(u.lipProfileMaterialSupport,materialProfileFrame.support);gl.uniform1f(u.lipProfileUpperCentreX,materialProfileFrame.targetCentreX);}
    gl.uniform1f(u.speechContact,controls.speechContact??0);gl.uniform1f(u.speechLabiodental,controls.speechLabiodental??0);
    if(u.speechSpread)gl.uniform1f(u.speechSpread,controls.speechWidth);
    gl.uniform1i(u.headOralChart,this.#bank.version===2?1:0);
    gl.uniform1f(u.lipTissueVolume,this.#volumetricSpeech&&this.#bank.version===2?lipTissueGain(controls.speechOpening,controls.speechWidth):0);
    gl.uniform1f(u.lipFlex,lipFlex);gl.uniform1i(u.bankCrossfade,appearanceGain<1?1:0);
    const attachment=this.#bank.labialAttachment;gl.uniform1i(u.labialAttachmentEnabled,attachment?1:0);
    if(attachment){
      const local=point=>toFeaturePoint(this.#head.projectReferencePoint(point),target);
      if(attachment.kind===NATIVE_LABIAL_ATTACHMENT){
        gl.uniform2fv(u.labialEntry,local(attachment.entry));gl.uniform2fv(u.labialBand,attachment.band);
        gl.uniform1f(u.labialMotionGain,appearanceGain);
      }else{
        const points=attachment.points.map(p=>local(fromFeaturePoint(p,ref.frame)));
        const scale=Math.hypot(...points[0].map((v,i)=>v-points[4][i]))/Math.hypot(...attachment.points[0].map((v,i)=>v-attachment.points[4][i]));
        gl.uniform3fv(u['labialPath[0]'],new Float32Array(points.flatMap(p=>[...p,attachment.radius*scale])));gl.uniform1f(u.labialBallRadius,attachment.ballRadius*scale);
      }
      const [x0,y0,x1,y1]=attachment.sourceBox;
      const a=local([x0,y0]),b=local([x1,y0]),c=local([x0,y1]),bx=b[0]-a[0],by=b[1]-a[1],cx=c[0]-a[0],cy=c[1]-a[1],det=bx*cy-by*cx;
      const ux=cy/det,uy=-cx/det,vx=-by/det,vy=bx/det;
      gl.uniform3f(u.labialUVX,ux,uy,-ux*a[0]-uy*a[1]);gl.uniform3f(u.labialUVY,vx,vy,-vx*a[0]-vy*a[1]);gl.uniform1i(u.labialTexture,attachment.textureId);
    }
    const dentalReveal=lowerDentalReveal(controls.speechOpening,this.#oralRefinements.lowerTeeth)*(this.#portraitRefinements.oralSpace?1.25:1);
    gl.uniform1f(u.lowerDentalReveal,dentalReveal);
    gl.uniform1i(u.upperEnamel,this.#upperEnamel?1:0);
    gl.uniform1i(u.upperDentition,this.#upperDentition?1:0);
    if(this.#upperEnamel&&!this.#photographic){
      const target=this.#head.upperDentalTarget(this.#bank.upperDentalRegistration,this.#bank.anchors);
      uploadSeoRelease(gl,this.#program,this.#bank);gl.uniform2f(u.upperEnamelDatum,this.#bank.anchors[0].oralPartition.splitY,this.#bank.upperDentalRegistration.sourceY[0]-target);
    }
    const mandibularY=calibratedMandibularAttachmentY(this.#bank.mandibularPlane,controls.speechJaw??controls.speechOpening,controls.speechWidth,this.#observedOralCalibration);
    const curveEnabled=!!this.#bank.mandibularPlane&&this.#head.oralCurveEnabled===true;
    gl.uniform1i(u.mandibularCurveEnabled,curveEnabled?1:0);
    gl.uniform1f(u.maxillaryCurveGain,this.#bank.maxillaryCurve?.gain??0);
    gl.uniform1i(u.sharedMandible,this.#bank.mandibularPlane?1:0);
    gl.uniform2f(u.mandibularPartition,this.#bank.mandibularPlane?.splitY??0,mandibularY);
    const roundShape=usesNativeNarrowAperture(this.#observedOralCalibration,controls.speechWidth)?.7:1;
    const oRounding=this.#roundedSpeech?speechORoundingWeight(controls.speechOpening,controls.speechWidth)*roundShape:0;
    gl.uniform1f(u.lowerLipThickness,!mobileRibbon&&this.#bank.lowerLipThickness?(lowerLipThicknessIOD(this.#bank.lowerLipThickness,controls.speechOpening,controls.speechWidth)-.004*oRounding)*iod/length:0);
    const spatialLip=isObservedLipProfile(this.#bank.observedLipThickness);
    if(!spatialLip){const observedThickness=observedLipThicknessAt(this.#bank.observedLipThickness,photoOpening,controls.speechWidth);gl.uniform2f(u.observedLipThickness,observedThickness[0]*iod/length,observedThickness[1]*iod/length);}
    if(this.#lipSampler&&!externalSource)this.#lipSampler(photoOpening,controls.speechWidth,iod/length,this.#observedLipKnots,this.#observedUpperKnots);
    gl.uniform1i(u.observedLipProfileEnabled,spatialLip?1:0);
    gl.uniform1i(u.observedLipProfileCount,spatialLip?this.#bank.observedLipThickness.x.length:9);
    if(spatialLip&&!externalSource)gl.uniform4fv(u['observedLipProfileKnots[0]'],this.#observedLipKnots);
    const shapeLip=isObservedLipShape(this.#bank.observedLipThickness);
    gl.uniform1i(u.observedLipRegistrationEnabled,this.#bank.observedLipThickness?.kind===OBSERVED_LIP_REGISTERED_SHAPE_KIND||materialProfile?1:0);
    gl.uniform1i(u.observedLipShapeEnabled,shapeLip?1:0);
    if(shapeLip&&!externalSource)gl.uniform2fv(u['observedUpperInnerKnots[0]'],this.#observedUpperKnots);
    const lipOpening=Math.max(0,Math.min(1,controls.speechOpening/.5));
    gl.uniform1f(u.observedLipBlend,!externalSource&&this.#bank.observedLipThickness?lipOpening*lipOpening*(3-2*lipOpening):0);
    gl.uniform1f(u.upperLipLift,mobileRibbon?0:upperLipLiftIOD(this.#bank.upperLipLift,controls.speechOpening,controls.speechWidth)*iod/length);
    gl.uniform1i(u.lowerLipBendEnabled,!mobileRibbon&&this.#bank.lowerLipBend?1:0);
    if(this.#bank.lowerLipBend&&(!mobileRibbon||(this.#photographic&&!this.#oralScene))){
      lowerLipBendKnots(this.#bank.lowerLipBend,controls.speechOpening,controls.speechWidth,iod/length,this.#lowerKnots);
      gl.uniform3fv(u['lowerLipBendKnots[0]'],this.#lowerKnots);
    }
    gl.uniform1i(u.upperLipBendEnabled,!mobileRibbon&&this.#bank.upperLipDrape?1:0);
    if(this.#bank.upperLipDrape&&(!mobileRibbon||(this.#photographic&&!this.#oralScene))){
      lowerLipBendKnots(this.#bank.upperLipDrape,controls.speechOpening,controls.speechWidth,iod/length,this.#upperKnots);
      if(this.#roundedSpeech){speechODrapeKnots(this.#upperKnots,controls.speechOpening,controls.speechWidth,roundShape);observedODrapeKnots(this.#upperKnots,this.#observedOralCalibration,controls.speechOpening,controls.speechWidth,iod/length,live,this.#bank.observedClosedContact?contactPhotoOpening(this.#observedOralCalibration,controls.speechOpening,-1):undefined);}
      gl.uniform3fv(u['upperLipBendKnots[0]'],this.#upperKnots);
    }
    let lowerArch=null;
    if(this.#bank.version===2){
      const chart=mouthBankHeadChart(ref.frame,p=>this.#head.projectHeadPoint(p));
      if(curveEnabled){mandibularCurveKnots(ref.frame,p=>this.#head.projectHeadPoint(p),chart,this.#mandibularCurve);gl.uniform2fv(u['mandibularCurveKnots[0]'],this.#mandibularCurve);}
      let upperArch=null;
      const lower=liveLowerHeadPoint({targetFrame:target,liveContour:live,centreShift:this.#centreShift,headChart:chart,mouthStretch:controls.mouthStretch??0,lowerContourY:physicalContact?observedContactBounds(live,0,physicalContact.contact)[1]:undefined});
      const depthEnabled=this.#oralDepth&&this.#head.oralArchEnabled===true;
      const dental=depthEnabled?oralDepthOffset(ref.frame,chart,v=>this.#head.rotateOralVector(v),.035):[0,0];
      const cavity=depthEnabled?oralDepthOffset(ref.frame,chart,v=>this.#head.rotateOralVector(v),.085):[0,0];
      if(depthEnabled){oralArchKnots(ref.frame,p=>this.#head.projectHeadPoint(p),chart,this.#oralArch);gl.uniform3fv(u['oralArchKnots[0]'],this.#oralArch);}
      const open=Math.max(0,Math.min(1,controls.speechOpening/.6));
      if(depthEnabled)lower.head[1]+=.025*open*open*(3-2*open);
      // Preserve one rigid lower row. Fast lip shape changes no longer move
      // its vertical body datum; closures still occlude it through the lip mask.
      if(this.#head.sharedMandibularFrame){
       // Contact/occlusion constraint: the body trial must not reveal crowns
       // above the accepted lip envelope. Smooth max keeps velocity continuous
       // at contact; the maximum extra recession at equality is .0015 units.
       const proposed=mandibularY+this.#head.sharedMandibularFrame.shiftY;
       lower.head[1]=constrainMandibularExposure(lower.head[1],proposed,controls.speechJaw);
      }
      const contact=this.#oralContact&&depthEnabled;
      const lipRecess=contact?oralContactRecess(ref.frame,target,v=>this.#head.rotateOralVector(v)):[0,0];
      gl.uniform1i(u.oralContact,contact?1:0);gl.uniform2fv(u.oralLipRecess,lipRecess);
      const tongue=this.#tongueMaterial&&this.#oralFloor&&depthEnabled?oralTonguePlacement(this.#bank,controls.speechOpening,controls.speechWidth,controls.speechTongueTip??0):null;
      gl.uniform1i(u.oralTongue,tongue?1:0);if(tongue){gl.uniform4fv(u.oralSoftGeometry,this.#oralRefinements.tongue?tongue.geometry:[0,0,0,0]);gl.uniform2fv(u.tongueBand,tongue.band);gl.uniform1f(u.tongueHeight,tongue.height);gl.uniform3f(u.tongueShape,tongue.articulation.lift,tongue.articulation.widthScale,tongue.articulation.tip);}
      gl.uniform1i(u.oralFloor,this.#oralFloor&&depthEnabled?1:0);gl.uniform1i(u.oralDepth,depthEnabled?1:0);gl.uniform2fv(u.dentalRecess,dental);gl.uniform2fv(u.cavityRecess,cavity);gl.uniform1f(u.oralOpening,controls.speechOpening);
      this.#sampling={materialProfileActive:!!materialProfileFrame,...(externalSource?{externalMaterial:{source:Array.from(externalSource),target:Array.from(this.#outer)}}:{}),...(materialProfileFrame?{materialProfileFrame}:{}),materialCage:materialCage?{identity:materialCage.identity,sourceContact:Array.from(physicalRestContour),knots:materialCage.uploadKnots,sourceAxis:materialCage.sourceAxis,targetAxis:materialCage.targetAxis,minimumInverseDerivative:Math.min(...materialCage.inversePieces.map(p=>p.minimumDerivative))}:null,physicalContact:physicalContact?{contact:physicalContact.contact,closedContour:Array.from(physicalContact.closedContour),phase:physicalContact.phase,referenceContactCentre:physicalContact.referenceContactCentre,beforeGap:physicalContact.beforeGap,afterGap:physicalContact.afterGap}:null,tongue,lowerDentalReveal:dentalReveal,lipFlex,upperArch:upperArch?{...upperArch,knots:Array.from(upperArch.knots)}:null,oralContact:contact,oralLipRecess:lipRecess,oralFloor:this.#oralFloor&&depthEnabled,oralDepth:depthEnabled,dentalRecess:dental,cavityRecess:cavity,oralArch:depthEnabled?Array.from(this.#oralArch):null,frame:Array.from(target),liveContour:Array.from(live),restContour:Array.from(rest),outerContour:Array.from(this.#outer),headChart:{x:Array.from(Float32Array.from(chart.x)),y:Array.from(Float32Array.from(chart.y))},lowerHeadY:lower.head[1],lowerHeadX:this.#volumetricSpeech?lower.head[0]:0,iod,upperDentalShift:Array.from(this.#upperShift),mandibularCurve:curveEnabled?Array.from(this.#mandibularCurve):null,maxillaryCurveGain:this.#bank.maxillaryCurve?.gain??0,mandibularPlane:this.#bank.mandibularPlane?{...this.#bank.mandibularPlane,attachmentY:mandibularY,translationY:lower.head[1]-mandibularY}:null};
      const canthal=mobileRibbon?canthalOralChart({referenceFrame:ref.frame,referenceCanthalFrame:this.#bank.observedMobileLabial.coordinateFrame.referenceCanthalFrame,currentCanthalFrame:physicalContact.currentCanthalFrame,baseline:chart,angularMass:physicalContact.mobileLabial.angularMass}):{chart,diagnostic:null};
      // The dental inverse receives exactly this final chart in the shader.
      // Composing it with the earlier baseline would leave a pose-dependent shear.
      upperArch=this.#upperDentition?rigidUpperArch(ref.frame,p=>this.#head.projectHeadPoint(p),v=>this.#head.rotateOralVector(v),canthal.chart,this.#bank.upperDentalRegistration?.recess):null;
      if(canthal.diagnostic)this.#sampling={...this.#sampling,headChart:{x:Array.from(Float32Array.from(canthal.chart.x)),y:Array.from(Float32Array.from(canthal.chart.y))},canthalOralProjection:canthal.diagnostic};
      if(mobileRibbon&&physicalContact.mobileLabial.angularMass>0&&this.#oralSceneFrame){
       const p=physicalContact.oralClosedOrigin,targetOrigin=[canthal.chart.x,canthal.chart.y].map(row=>row[0]*p[0]+row[1]*p[1]+row[2]);
       this.#oralSceneFrame=registerOralSceneClosedOrigin(this.#oralSceneFrame,{targetOrigin,sourceOrigins:physicalContact.sourceClosedOrigins});
      }
      const nativeHeight=this.#bank.upperDentalRegistration?.verticalAttachment,oralFrame=this.#oralSceneFrame;
      if(upperArch&&nativeHeight&&oralFrame?.closedOriginRegistration){
       // The calibrated lateral source contributes its optical share. The
       // closed datum keeps the maxilla independent of the live lip outline.
       const weight=oralFrame.viewSelection.weights.find(w=>w.anchor===nativeHeight.anchor)?.weight??0;
       if(weight>0){
        const projectedY=upperDentalTargetPoint(upperArch,oralFrame.canonicalUpperDatum)[1];
        const observedY=oralFrame.upperAttachment[1],shift=(observedY-projectedY)*weight;
        upperArch=translateUpperArchHeight(upperArch,canthal.chart,shift);
        this.#sampling.upperVerticalAttachment={anchor:nativeHeight.anchor,weight,projectedY,observedY,shift};
       }
      }
      this.#upperArchFrame=upperArch;
      if(upperArch){gl.uniform3fv(u.upperDentalX,upperArch.x);gl.uniform3fv(u.upperDentalY,upperArch.y);gl.uniform3fv(u['upperDentalKnots[0]'],upperArch.knots);this.#sampling={...this.#sampling,upperArch:{...upperArch,knots:Array.from(upperArch.knots)}};}
      if(this.#oralSceneFrame?.lowerLipOffset){
       const p=lower.screen,wetCentre=[canthal.chart.x,canthal.chart.y].map(row=>row[0]*p[0]+row[1]*p[1]+row[2]);
       const upperIncisalY=upperDentalTargetPoint(upperArch,this.#oralSceneFrame.canonicalUpperDatum)[1];
       this.#oralSceneFrame=registerOralSceneLowerLip(this.#oralSceneFrame,wetCentre,upperIncisalY,controls.speechOpening,photoOpening,controls.speechWidth,this.#maximumSpeechOpening);
       const origin=screenPointFromMouthChart(canthal.chart,this.#oralSceneFrame.lowerAttachment);
       lowerArch=rigidUpperArch(ref.frame,()=>origin,v=>this.#head.rotateOralVector(v),canthal.chart,0);
      }
      gl.uniform3fv(u.oralTransformX,canthal.chart.x);gl.uniform3fv(u.oralTransformY,canthal.chart.y);gl.uniform1f(u.oralOrigin,this.#bank.oralOrigin);gl.uniform1f(u.oralLowerHeadY,lower.head[1]);gl.uniform1f(u.oralLowerHeadX,this.#volumetricSpeech?lower.head[0]:0);
    }
    gl.uniform1i(u.oralNodeCount,s.oralNodes.length);gl.uniform1iv(u['oralLayers[0]'],this.#oralLayers);gl.uniform1fv(u['oralWeights[0]'],this.#oralWeights);
    if(this.#oralScene){
      if(this.#curveTexture){
        gl.activeTexture(gl.TEXTURE0+mouthCurveUnit);
        gl.bindTexture(gl.TEXTURE_2D,this.#curveTexture);
      }
      this.#oralSceneMaterial.apply(u,this.#oralSceneFrame,this.#upperArchFrame,lowerArch);
      gl.uniform1i(u.incisorContactEnabled,this.#oralSceneFrame?1:0);gl.uniform1i(u.upperEnamel,this.#oralSceneFrame?1:0);
      this.#sampling={...this.#sampling,oralScene:photographicOralSceneDiagnostics(this.#oralSceneFrame)};
      if(this.#oralSceneMaterial?.upperProjectionFrame)this.#sampling={...this.#sampling,upperArcadeProjection:this.#oralSceneMaterial.upperProjectionFrame};
      if(this.#commissuralFrame)this.#sampling={...this.#sampling,commissuralTissue:this.#commissuralFrame};
    }else if(this.#photographic){
      const points=this.#sampling?.headChart?photographicHeadApertureSamples({...this.#sampling,centreShift:this.#centreShift,lowerKnots:this.#bank.lowerLipBend?this.#lowerKnots:null,upperKnots:this.#bank.upperLipDrape?this.#upperKnots:null}):[];
      this.#photographicFrame=selectSupportedPhotographicFrame(this.#bank,this.#photographicFrame,s.nodes,this.#photographicBanks,points,controls.speechTongueTip??0);
      const frame=this.#photographicFrame;
      const projection=frame?.projection??{upperShift:[0,0],lowerShift:[0,0],targetGap:[-.25,.4]};
      this.#oralLayers.fill(0);this.#oralWeights.fill(0);
      if(frame){this.#oralLayers[0]=frame.observation.tile;this.#oralWeights[0]=1;}
      gl.uniform1i(u.oralNodeCount,frame?1:0);gl.uniform1iv(u['oralLayers[0]'],this.#oralLayers);gl.uniform1fv(u['oralWeights[0]'],this.#oralWeights);
      gl.uniform4fv(u.photographicShifts,[...projection.upperShift,...projection.lowerShift]);gl.uniform2fv(u.photographicGap,projection.targetGap);gl.uniform4fv(u.photographicBounds,frame?.observation.supportBounds??[0,0,0,0]);
      const contact=frame?this.#photographicContacts.get(frame.observation.tile):null;
      gl.uniform1i(u.incisorContactEnabled,contact?1:0);gl.uniform1i(u.upperEnamel,contact?1:0);if(contact)gl.uniform3fv(u['incisorContactKnots[0]'],contact);
      this.#sampling={...this.#sampling,photographic:frame?{tile:frame.observation.tile,target:frame.target,projection,visibility:frame.observation.visibility,candidateCount:frame.candidateCount,targetCohort:frame.targetCohort,selection:frame.selection,supportSelection:frame.supportSelection,incisorContactObserved:!!contact}:null};
    }
    gl.uniform3fv(u['oralPartitions[0]'],this.#oralPartitions);
    gl.uniform2fv(u['oralCavityBands[0]'],this.#cavityBands);
    gl.uniform1fv(u['oralUpperShift[0]'],this.#upperShift);
    gl.uniform1i(u.softLipBoundary,this.#softLipBoundary?1:0);gl.uniform1i(u.smoothLipContour,this.#smoothLipContour?1:0);gl.uniform1i(u.tiles,9);gl.uniform1i(u.restImage,7);gl.uniform2f(u.imageSize,768,768);gl.uniform4fv(u.targetFrame,target);gl.uniform2fv(u['restContour[0]'],rest);gl.uniform2fv(u['liveContour[0]'],live);gl.uniform2fv(u['outerContour[0]'],this.#outer);gl.uniform2fv(u['chartKnots[0]'],this.#chart);gl.uniform1fv(u['referenceOuterX[0]'],this.#outerX);gl.uniform1i(u.nodeCount,s.nodes.length);gl.uniform1iv(u['layers[0]'],this.#layers);gl.uniform1fv(u['weights[0]'],this.#weights);gl.uniform1f(u.centreShift,this.#centreShift);gl.uniform1f(u.oralMass,s.oralMass);gl.uniform3fv(u.oralFallback,s.fallback);gl.uniform1f(u.noseFloor,noseFloor);gl.uniform1f(u.mouthWidth,controls.mouthWidth);gl.uniform1f(u.mouthCorner,controls.mouthCorner);gl.uniform1f(u.mouthStretch,controls.mouthStretch??0);gl.uniform2f(u.cornerOffset,controls.mouthCornerLeft*1.75,controls.mouthCornerRight*1.75);const draw=()=>gl.drawArrays(gl.TRIANGLES,0,6);
    if(this.ownsLabialAttachment)draw();
    else if(this.#blendGain){
      gl.uniform1f(this.#blendGain,appearanceGain);
      drawOpaqueMouth(gl,appearanceGain,this.#restBlendColor,draw);
    }else drawOralCrossfade(gl,appearanceGain,this.#restBlendColor,draw);
  }
  dispose(){const gl=this.#gl;if(!gl)return;if(this.#materialLease)releaseMouthMaterials(this.#materialLease);else{this.#oralSceneMaterial?.dispose();gl.deleteTexture(this.#texture);}this.#materialLease=null;this.#oralSceneMaterial=null;if(this.#curveTexture)gl.deleteTexture(this.#curveTexture);this.#curveTexture=null;gl.deleteProgram(this.#program);gl.deleteVertexArray(this.#vao);gl.deleteBuffer(this.#vb);this.#texture=null;this.#photographicBanks=null;this.#gl=null;}
}

function releaseMouthMaterials(lease){
 if(--lease.owners===0){
  lease.material.dispose();
  lease.gl.deleteTexture(lease.texture);
 }
}
