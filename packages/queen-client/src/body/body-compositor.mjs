import {releasePortraitProgram,submitSharedPortraitProgram} from '../head/stable-appearance/shader-program.mjs';
import {createNeckMesh,deformNeckMesh,projectNeckMeshPoint,createJunctionChart,projectJunctionChart} from './neck-mesh.mjs';
import {createHairRibbon,deformHairRibbon} from './hair-ribbon.mjs';
import {createShoulderLock,deformShoulderLock} from './front-hair-motion.mjs';
import {mobileFrontHairRibbon,publishMobileFrontHair} from './mobile-front-hair.mjs';
import {createGarmentMesh,deformGarmentMesh,garmentAnchorOffset} from './garment-mesh.mjs';
import {createCervicalVolume,deformCervicalVolume} from './cervical-volume.mjs';
import {projectChinShadow} from './body-lighting.mjs';
import {NECK_TURN_GLSL,neckSkinContactProgress,neckTurnX,projectNeckTurn} from './neck-turn.mjs';
import {markReusableBodyComposition} from '../head/stable-appearance/portrait-composition.mjs';
import {EAR_PATCH_SIZE} from '../appearance/jewel-layer.mjs';
import {PHOTO_JEWEL_MATTE_GLSL} from '../appearance/photo-jewel-matte.mjs';
import {uploadPortraitColor} from '../head/stable-appearance/makeup-texture.mjs';
import {alignColorPhoto,alignedPhotoUV} from './color-photo.mjs';

const VS=`#version 300 es
precision highp float;
layout(location=0)in vec2 position;layout(location=1)in vec2 texcoord;layout(location=2)in float gain;
uniform vec2 viewport;uniform bool neckGeometry;out vec2 uv;out float photoGain;
${NECK_TURN_GLSL}
void main(){
 uv=texcoord;photoGain=gain;
 float x=neckGeometry?turnNeckX(position.x,position.y):position.x;
 gl_Position=vec4(x/viewport.x*2.-1.,1.-position.y/viewport.y*2.,0.,1.);
}`;
const frontLocksTop=704;
const maxPhotoRimKnots=16;
const bodyFragment=square=>`#version 300 es
precision highp float;
uniform sampler2D image;uniform sampler2D neckCut;uniform sampler2D garment,shirtBand;uniform sampler2D skinGuide;uniform bool hasSkinGuide,skinUnmix;
uniform sampler2D jewels,ears;${square?'const bool hasJewels=false;uniform bool jewelNeckHairMasked,neckHairMask,earHairMask;':'uniform bool hasJewels,jewelNeckHairMasked,neckHairMask,earHairMask;'}
uniform vec4 earPatches[2];
uniform sampler2D frontLocks;${square?'const bool hasFrontLocks=false;':'uniform bool hasFrontLocks;'}uniform vec2 frontLocksChart,frontLockJoin;
uniform sampler2D shoulderSkin;uniform vec2 rearShoulders,rearReach,rearFlow,garmentShoulders,garmentFrontRim;uniform bool wardrobeCoverage,rearShoulderUnderlap;uniform int wardrobeCollar,shirtBandMode,rightNeckRimMode;uniform vec4 wardrobeRim,bareShoulderShadow;
uniform float rightNeckHandoffWeight;
uniform vec4 neckShadowPatch,rearFiberPatch,neckOverlapPatch,garmentForegroundOverlap;
uniform vec4 garmentTipTrim;
uniform bool coverSkinUnderForeground;
uniform bool coverCollarSkin,coverCollarRearHair;
uniform bool rearCollarOverHair;
uniform vec4 garmentPortraitTrim;
uniform vec4 skinRecovery;
uniform sampler2D headPhoto;
uniform vec4 frontLockTrim,frontLockRect,frontLockSkin,leftShoulderHeights;
uniform float leftShoulderWidth;
${square?'const vec3 exposedNeck=vec3(0.);':'uniform vec3 exposedNeck;'}
uniform vec2 photographedNeck,rearJoinY;
uniform vec4 shoulderToneRest,shoulderToneProjected;
uniform float shoulderToneLift;
uniform vec4 bareShoulderHandoff,bareNapeMatch,neckTonePatch,shoulderPhotoHandoff;
uniform vec4 v03ShoulderRows;
uniform vec2 rearStart;
uniform vec4 bareNapeRim,bareNapeShadow;uniform float bareNapeRimWeight,bareNapeShadowWeight;
uniform float neckToneLift;${square?'const bool keepPhotoNeckRim=false;':'uniform bool keepPhotoNeckRim;'}
uniform vec2 viewport,bodySize;uniform float portraitPixelScale;uniform vec4 materialRect;${square?'uniform bool semantic,advanced,lightingOn;const bool hasGarment=false;':'uniform bool semantic,advanced,hasGarment,lightingOn;'}uniform int mode;
uniform vec2 neckUnderJaw;
uniform vec4 neckSkinContact;
uniform float neckContactOpacity;
uniform float neckContactPivotSlope;
${square?'const bool framedPortrait=true;':'uniform bool framedPortrait;'}
uniform vec2 neckContactShadow;
uniform bool neckContactMatchLight;
uniform bool neckContactFollowPhoto;
uniform bool neckContactFeather;
uniform float neckContactFeatherWidth;
uniform float neckContactRimDonorInset;
uniform float neckContactUpperReach;
uniform float neckContactNotchReach;
uniform vec3 neckContactRimFill;
uniform bool neckContactCleanRim;
uniform bool neckContactPreserveJaw;
uniform bool fillUnderJaw;
uniform vec4 upperNeckTone,neckShadowDetail,neckShadowBand;
uniform vec4 photoNeckShadowRegion;
uniform float photoNeckShadowLift;
uniform vec2 neckShadowDetailDonor;
uniform bool neckShadowDetailReduce;
uniform vec4 leftNeckRim,leftShoulderRimTone;
uniform vec4 leftRearShoulderJoin;
uniform vec2 leftNeckRimTangent;
uniform vec4 photoNeckEdgeTrim;
uniform float photoNeckEdgeMaxTrim;
uniform int photoRimKnotCount;
uniform float photoRimInset,photoRimSide;
uniform vec2 photoNeckRim[${maxPhotoRimKnots}];
uniform vec4 leftNeckOutline,rightNeckOutline;
uniform vec2 skinMean,skinDistance,skinLuminance;uniform vec3 skinPrecision;
uniform vec2 shadowCenter,shadowAxis,shadowRadii,contact;uniform vec4 shadowReference;uniform float shadowOpacity,shadowSoftness;
in vec2 uv;in float photoGain;out vec4 color;
${NECK_TURN_GLSL}
vec4 clothAt(vec2 pixel){if(!hasGarment||pixel.x<0.||pixel.y<0.||pixel.x>=bodySize.x||pixel.y>=bodySize.y)return vec4(0.);return texture(garment,vec2(pixel.x/bodySize.x,1.-pixel.y/bodySize.y));}
const vec3 luminance=vec3(.2126,.7152,.0722);
float skinChroma(vec3 rgb){
 vec2 d=rgb.rg/max(.00001,rgb.r+rgb.g+rgb.b)-skinMean;
 return skinPrecision.x*d.x*d.x+2.*skinPrecision.y*d.x*d.y+skinPrecision.z*d.y*d.y;
}
float skin(vec4 c){
 if(!advanced)return 1.;
 vec3 rgb=c.rgb/max(c.a,.00001);
 return (1.-smoothstep(skinDistance.x,skinDistance.y,skinChroma(rgb)))*smoothstep(skinLuminance.x,skinLuminance.y,dot(rgb,luminance));
}
float collarNeckSkin(vec4 c){
 vec3 rgb=c.rgb/max(c.a,.00001);
 float warmth=rgb.r-rgb.b;
 // The neck can be dark enough to fall below the general skin key.
 float shaded=smoothstep(.09,.17,dot(rgb,luminance))*smoothstep(.065,.13,warmth)*
  smoothstep(.17,.23,warmth/max(.01,dot(rgb,vec3(1.))));
 return max(skin(c),shaded);
}
float wardrobeSkin(vec2 p,vec2 h,vec4 sampleColor){
 vec2 stepUV=vec2(4./768.,0.);
 float left=skin(texture(image,h-stepUV)),right=skin(texture(image,h+stepUV));
 float above=skin(texture(image,h+stepUV.yx)),below=skin(texture(image,h-stepUV.yx));
 // A narrow specular strand can match skin in isolation. Confirm the
 // material over a neighbourhood before handing it to the collar.
 float clearSkin=smoothstep(.4,.84,skin(sampleColor))*smoothstep(.40,.84,(left+right+above+below)*.25);
 float atLeft=smoothstep(-13.,5.,p.x-wardrobeRim.x)*(1.-smoothstep(52.,79.,p.x-wardrobeRim.x));
 if(atLeft<=0.)return clearSkin;
 // In the neck's cast shadow, the adjoining skin confirms a looser key.
 vec3 rgb=sampleColor.rgb/max(sampleColor.a,.00001);
 float mutedSkin=(1.-smoothstep(23.,44.,skinChroma(rgb)))*smoothstep(.10,.17,dot(rgb,luminance));
 float inward=skin(texture(image,h+vec2(31./768.,0.)));
 return max(clearSkin,atLeft*mutedSkin*smoothstep(.26,.83,inward));
}
vec4 recoverBareShoulder(vec4 color,vec2 ref){
 vec2 start=bareShoulderShadow.xy,end=bareShoulderShadow.zw;
 vec2 p=(ref-start)/(end-start);
 float area=smoothstep(0.,.34,p.x)*(1.-smoothstep(.824,1.,p.x))*
   smoothstep(0.,.237,p.y)*(1.-smoothstep(.778,1.,p.y));
 if(area<=0.||color.a<=.001)return color;
 float stepY=1./materialRect.w;
 float inner=texture(image,uv-vec2(0.,9.*stepY)).a;
 float middle=texture(image,uv-vec2(0.,16.*stepY)).a;
 float outer=texture(image,uv-vec2(0.,23.*stepY)).a;
 float edge=1.-smoothstep(.08,.94,(inner+2.*middle+outer)*.25);
 vec4 donor=texture(image,uv+vec2(0.,14.*stepY));
 float light=dot(donor.rgb/max(donor.a,.00001)-color.rgb/color.a,luminance);
 // Recover illumination at the rim, keeping the native alpha and texture.
 color.rgb=min(vec3(color.a),color.rgb+vec3(clamp(light,0.,.15)*area*edge*color.a*.88));
 return color;
}
float junctionPatch(vec2 p,vec4 region,float solid);
vec2 headPhotoPoint(vec2 sourcePixel){
 vec2 posed=jawPhotoPoint(cheekEarPhotoPoint(sourcePixel,neckUnderJaw.y),neckUnderJaw.y);
 float weight=junctionPatch(posed,photoNeckEdgeTrim,.18);
 if(weight<=0.||photoNeckEdgeMaxTrim==0.)return posed;
 // Measure how far this row protrudes. A fixed offset would also recess
 // the rows where the photographed neck already meets the target.
 float side=sign(photoNeckEdgeMaxTrim);
 vec2 target=vec2(photoNeckEdgeTrim.x,768.-posed.y)/768.;
 if(texture(headPhoto,target).a<=.5)return posed;
 float inside=0.,outside=abs(photoNeckEdgeMaxTrim);
 for(int step=0;step<5;step++){
  float mid=.5*(inside+outside);
  float alpha=texture(headPhoto,target+vec2(side*mid/768.,0.)).a;
  if(alpha>.5)inside=mid;else outside=mid;
 }
 // Use the same source coordinates for the photo and its cut.
 posed.x+=side*.5*(inside+outside)*weight;
 return posed;
}
float neckRimHair(vec4 rim){
 return smoothstep(.20,.75,rim.a)*(1.-smoothstep(.12,.55,skin(rim)));
}
vec4 posedNeckPhoto(vec2 pixel){
 vec2 q=headPhotoPoint(nativeNeckPoint(pixel))/768.;
 return texture(image,vec2(q.x,1.-q.y));
}
vec4 softNeckPhoto(vec2 p){
 return .50*posedNeckPhoto(p)+.25*(posedNeckPhoto(p-vec2(0.,4.))+posedNeckPhoto(p+vec2(0.,4.)));
}
float photographedNeckEdge(float rim,float row,float side,int steps){
 float outside=-8.,inside=30.;
 float dark=dot(posedNeckPhoto(vec2(rim-side*outside,row)).rgb,luminance);
 float light=dot(posedNeckPhoto(vec2(rim-side*inside,row)).rgb,luminance);
 if(light-dark<.065)return rim;
 float threshold=mix(dark,light,.47);
 for(int i=0;i<steps;i++){
  float x=.5*(outside+inside);
  float value=dot(posedNeckPhoto(vec2(rim-side*x,row)).rgb,luminance);
  if(value<threshold)outside=x;else inside=x;
 }
 return rim-side*.5*(inside+outside);
}
// The V03 photo was cut along the former shoulder line in its native chart.
float v03ShoulderEdge(float x){
 if(x<384.){
  return 699.+.36*(216.-x)-.17*max(x-216.,0.)-.45*max(x-241.,0.)-.64*max(x-252.,0.);
 }
 return 700.+.375*(x-524.)+.205*min(x-524.,0.)-.11*max(x-660.,0.);
}
float v03ShoulderOffset(float x){
 return x<384.?smoothstep(151.,213.,x)*(v03ShoulderRows.x+(x-235.)*v03ShoulderRows.y):
  v03ShoulderRows.z+(x-520.)*v03ShoulderRows.w;
}
vec2 v03HairChart(vec2 point){
 return point-vec2(0.,v03ShoulderOffset(point.x));
}
bool v03TiltedShoulder(){
 return any(greaterThan(abs(v03ShoulderRows),vec4(.05)));
}
float v03ShoulderLead(float x){
 if(x>=384.)return 14.;
 return v03TiltedShoulder()?8.*smoothstep(151.,177.,x)*(1.-smoothstep(192.,222.,x)):0.;
}
vec4 nativeHeadAt(vec2 pixel,out float garmentVisibility);
vec4 extendUpperNeck(vec2 pixel,vec4 native,float cloth){
 float shift=neckTurnLateral.w;
 if(neckSkinContact.z<=0.||shift==0.||neckContactOpacity<=0.||cloth>=.08)return native;
 float y=pixel.y-neckTurnJaw.y,side=sign(shift);
 float vertical=(neckContactCleanRim?1.:
  smoothstep(-9.-neckContactUpperReach,-2.-.54*neckContactUpperReach,y))*
  (1.-smoothstep(neckSkinContact.z*.65,neckSkinContact.z,y));
 if(vertical<=0.)return native;
 float x=side*(neckSkinContact.x-pixel.x);
 float upperFill=neckContactRimFill.x;
 if(x<-10.-upperFill||x>55.)return native;

 vec2 axis=jawFrame.zw,normal=vec2(-axis.y,axis.x),local=pixel-jawFrame.xy;
 float t=dot(local,axis)/jawFit.z;
 if(t<=0.||t>=1.)return native;
 float height=t*(1.-t)*(jawFit.x+jawFit.y*t);
 float below=sign(axis.x)*(dot(local,normal)-height);
 if(below<=(neckContactCleanRim?-16.:-12.-.68*neckContactUpperReach))return native;

 // Follow the posed jaw contact and the photographed rim. The opacity
 // follows yaw independently, so the contact stays attached under the jaw.
 float upper=neckSkinContact.x-side*3.9;
 // Let the clean rim pass behind the cheek using the posed jaw guide for
 // its upper edge. A fixed horizontal fade can show across the shadow.
 if(neckContactCleanRim)upper+=side*.16*min(y,0.);
 float lower=photographedNeckEdge(neckSkinContact.x,neckTurnJaw.y+neckSkinContact.z,side,5);
 float position=clamp(y/neckSkinContact.z,0.,1.);
 float rim=mix(upper,lower,position);
 if(!neckContactCleanRim)rim-=side*4.4*position*(1.-position);
 // Extend the upper contact only as far as the line joining the jaw
 // anchor to the photographed neck. Fade the extension into that neck.
 float skinLine=mix(neckSkinContact.x,lower,position);
 if(upperFill>0.){
  float taper=1.-smoothstep(neckSkinContact.z*.36,neckSkinContact.z*.84,y);
  rim+=side*clamp(side*(skinLine-rim),0.,upperFill)*taper;
 }
 x=side*(rim-pixel.x);
 // Taper the extra reach into the cheek so the upper tip can hide behind
 // it as the patch pivots, without widening the lower contact.
 x-=neckContactUpperReach*.37*(1.-smoothstep(-8.,17.,y));
 // Reveal the outer rim around its lower attachment. The jaw mask,
 // interior blend and donor stay in the photographed neck's frame.
 // Extend the coverage at the hollow while keeping the texture and
 // interior blend registered to the original photographed rim.
 float notchReach=neckContactNotchReach*smoothstep(2.,12.,y)*(1.-smoothstep(23.,42.,y));
 float revealX=x+notchReach-max(0.,neckSkinContact.z-y)*neckContactPivotSlope;
 float edge=smoothstep(-1.65,1.65,revealX);
 if(edge<=0.||x>=46.)return native;

 // Carry more of the donor photograph’s vertical detail into the join.
 float donorY=neckTurnJaw.y+neckSkinContact.y+.64*y-6.9;
 float interior=mix(26.,9.,smoothstep(.40,.95,position));
 float useOriginal=smoothstep(interior,interior+18.,x);
 float donorX=pixel.x-side*neckSkinContact.w*(1.-smoothstep(9.,34.,x));
 if(neckContactCleanRim)donorX=mix(donorX,rim-side*neckSkinContact.w,.4);
 if(neckContactFollowPhoto){
  // Move the donor along the jaw so it stays within the same cast shadow.
  // Let the donor follow the pixel as well, retaining the photo's texture.
  float dh=jawFit.x*(1.-2.*t)+jawFit.y*t*(2.-3.*t);
  vec2 tangent=axis*jawFit.z+normal*dh;
  float slope=clamp(tangent.y/(sign(axis.x)*max(1.,abs(tangent.x))),-.9,.9);
  donorX=pixel.x-side*(neckSkinContact.w-.40*clamp(x,0.,20.));
  donorY=pixel.y+clamp(slope*(donorX-pixel.x),-16.,24.);
 }

 float unusedCoverage;
 vec4 donor=nativeHeadAt(vec2(donorX,donorY),unusedCoverage);
 float shade=neckContactCleanRim||neckContactFollowPhoto?1.:
  1.-mix(.085,.046,step(0.,side))*(1.-smoothstep(0.,12.,below));
 if(neckContactFeather&&!neckContactFollowPhoto){
  // Match the donor to the light on the nearby neck while retaining its
  // texture. Ignore the reference when it falls on hair or background.
  vec2 reference=neckContactCleanRim?
   vec2(neckSkinContact.x-side*(neckSkinContact.w+8.),pixel.y+26.):
   pixel+vec2(-side*12.,8.);
  vec4 nearby=nativeHeadAt(reference,unusedCoverage);
  // Soften the lighting reference vertically. The donor still supplies
  // the individual pixels and their texture.
  if(neckContactCleanRim)nearby=.50*nearby+.25*(
   posedNeckPhoto(reference-vec2(0.,12.))+posedNeckPhoto(reference+vec2(0.,12.)));
  float light=dot(nearby.rgb,luminance)/max(.025,dot(donor.rgb,luminance));
  float matchTone=smoothstep(.78,.99,nearby.a)*smoothstep(.34,.55,light);
  float gain=neckContactCleanRim?clamp(light,.74,1.25):clamp(light,.66,1.03);
  shade*=mix(1.,gain,matchTone*(neckContactCleanRim?.97:.88));
 }
 donor.rgb*=shade;
 float rimBandWeight=0.;
 if(neckContactRimDonorInset>0.){
  // Use the photographed skin just inside the rim. Its brightness also
  // distinguishes the dark strand fringe from the cheek above the join.
  float bandX=lower-side*(neckContactRimDonorInset+.12*clamp(x,0.,24.));
  float bandY=neckTurnJaw.y+neckSkinContact.z+3.+.24*y;
  vec2 bandPoint=vec2(bandX,bandY);
  vec4 band=mix(posedNeckPhoto(bandPoint),softNeckPhoto(bandPoint),.55);
  vec3 bandChroma=band.rgb/max(.01,dot(band.rgb,vec3(1.)));
  vec3 skinChromaAtDonor=donor.rgb/max(.01,dot(donor.rgb,vec3(1.)));
  vec3 bandColor=band.rgb*(donor.a/max(.01,band.a));
  float brighter=smoothstep(0.,.025,dot(bandColor-donor.rgb,luminance));
  float confidence=smoothstep(.86,.99,band.a)*(1.-smoothstep(.032,.072,length(bandChroma-skinChromaAtDonor)));
  float upperWeight=1.-smoothstep(.36,.85,position);
  rimBandWeight=upperWeight*confidence*brighter;
  donor.rgb=mix(donor.rgb,bandColor,rimBandWeight);
 }
 // At the old rim, mixed hair pixels cannot cover the new neck. The jaw
 // itself stays in front, with the skin-to-skin boundary following its guide.
 float jaw=1.-smoothstep(-1.,2.85,below);
 float lightRatio=dot(native.rgb,luminance)/max(.025,dot(donor.rgb,luminance));
 float originalSkin=smoothstep(.68,.96,lightRatio);
 vec3 baseChroma=native.rgb/max(.01,dot(native.rgb,vec3(1.)));
 vec3 donorChroma=donor.rgb/max(.01,dot(donor.rgb,vec3(1.)));
 float similar=1.-smoothstep(.035,.078,length(baseChroma-donorChroma));
 // Keep clear photographed skin around the fill. Its lighting and texture
 // already belong to this row; mixed hair pixels still use the donor.
 float skinHere=smoothstep(.91,1.17,lightRatio)*
  smoothstep(.75,.98,native.a)*similar;
 // Strongly lit skin can differ in colour from the shaded donor. Keep it
 // inside the neck when the portrait's skin key confirms the material.
 float brightSkin=smoothstep(1.04,1.26,lightRatio)*smoothstep(.91,.99,native.a)*
  smoothstep(3.,14.,x)*max(similar,smoothstep(.10,.58,skin(native)));
 float behind=1.-max(jaw*originalSkin,max(skinHere,brightSkin));

 if(neckContactRimFill.z>0.){
  // Where rear hair used to meet the skin, carry the texture across the
  // old contact and feather it into the neck below the cheek.
  float overlap=smoothstep(-3.,4.,below)*(1.-smoothstep(6.,neckContactRimFill.z,x));
  behind=max(behind,overlap);
 }
 float protection=smoothstep(-4.,-1.,below);
 float underlay=smoothstep(-12.,-6.,below);
 if(neckContactCleanRim){
  // The old rim contains mixed skin and hair. Keep the photographed
  // cheek where both its colour and its light match skin.
  float matchColor=1.-smoothstep(.018,.060,length(baseChroma-donorChroma));
  behind=1.-smoothstep(.96,1.13,lightRatio)*matchColor;
  protection=1.;
  underlay=.94*smoothstep(-16.,-6.,below);
  edge=smoothstep(-1.5,7.,revealX);
 }else if(neckContactFeather){
  // The old silhouette can contain a dark hair sliver just behind the
  // cheek. Fill it without advancing into the cheek's lit skin.
  float hairAtJaw=1.-smoothstep(.46,.71,lightRatio);
  // Carry the same skin over the dark remnant of the old rim below the jaw.
  hairAtJaw=max(hairAtJaw,rimBandWeight*(1.-smoothstep(.64,.92,lightRatio)));
  hairAtJaw*=smoothstep(.82,.99,native.a);
  protection=max(protection,hairAtJaw*smoothstep(-12.,-4.,below));
  underlay=mix(underlay,smoothstep(-13.,-9.,below),hairAtJaw);
  // An opaque photograph can carry a wider fade at the hair boundary
  // while a neck edge against the background keeps its antialiasing.
  float hairFeather=.88*smoothstep(.82,.98,native.a);
  if(neckContactRimFill.z>0.){
   // Keep the antialiased skin edge through the short handoff to rear hair.
   // The wider photographic feather can pinch the first opaque rows.
   float handoff=smoothstep(12.,19.,y)*(1.-smoothstep(24.,34.,y));
   hairFeather*=1.-handoff;
  }
  edge=mix(edge,smoothstep(-1.65,neckContactFeatherWidth,revealX),hairFeather);
 }
 if(neckContactUpperReach>0.&&!neckContactCleanRim){
  // Continue behind the cheek only where the old rim is hair or background.
  // Keep the lit jaw and the inner part of the neck on their own texture.
  float gap=max(1.-smoothstep(.22,.94,native.a),1.-smoothstep(.47,.72,lightRatio));
  float contact=gap*(1.-smoothstep(8.,23.,x))*
   smoothstep(-12.-.68*neckContactUpperReach,-5.-.54*neckContactUpperReach,below);
  protection=max(protection,contact);
  underlay=max(underlay,contact);
 }
 float coverage=edge*vertical*(1.-useOriginal)*neckContactOpacity*
  (1.-smoothstep(0.,.08,cloth))*smoothstep(.82,.99,donor.a);
 // Shade the extension along the jaw without darkening the photographed
 // skin it overlaps. Otherwise the overlap can read as a second contour.
 float contactGain=mix(neckContactShadow.x,1.,smoothstep(-6.,neckContactShadow.y,below));
 contactGain=max(contactGain,min(1.,lightRatio));
 donor.rgb*=contactGain;
 if(neckContactRimFill.y>0.&&!neckContactFollowPhoto){
  // Keep the donor texture and bring its tone towards the skin on this row.
  vec2 refPoint=pixel+vec2(-side*(neckSkinContact.w+3.),0.);
  if(neckContactRimFill.z>0.)
   refPoint.x=skinLine-side*13.;
  vec2 q=refPoint-jawFrame.xy;
  float refT=clamp(dot(q,axis)/jawFit.z,0.,1.);
  float refHeight=refT*(1.-refT)*(jawFit.x+jawFit.y*refT);
  float refBelow=sign(axis.x)*(dot(q,normal)-refHeight);
  refPoint.y+=max(0.,7.-refBelow)/max(.4,abs(axis.x));
  vec4 localSkin=softNeckPhoto(refPoint);
  vec3 chroma=localSkin.rgb/max(.01,dot(localSkin.rgb,vec3(1.)));
  float valid=smoothstep(.84,.99,localSkin.a)*(1.-smoothstep(.04,.105,length(chroma-donorChroma)));
  vec3 color=localSkin.rgb*(donor.a/max(.01,localSkin.a));
  donor.rgb=mix(donor.rgb,color,valid*neckContactRimFill.y);
 }
 if(neckContactMatchLight&&!neckContactFollowPhoto&&coverage*underlay>0.){
  // Read the light from the same cast shadow, further into the posed neck.
  // Match averaged light so the donor keeps its own fine texture.
  vec2 reference=vec2(rim-side*(neckSkinContact.w+7.),pixel.y);
  vec2 refLocal=reference-jawFrame.xy;
  float refT=clamp(dot(refLocal,axis)/jawFit.z,0.,1.);
  float refHeight=refT*(1.-refT)*(jawFit.x+jawFit.y*refT);
  float refBelow=sign(axis.x)*(dot(refLocal,normal)-refHeight);
  reference.y+=max(0.,4.-refBelow)/max(.4,abs(axis.x));
  vec4 nearby=softNeckPhoto(reference),sampledDonor=softNeckPhoto(vec2(donorX,donorY));
  float refLight=dot(nearby.rgb,luminance)/max(.01,nearby.a);
  float donorLight=dot(sampledDonor.rgb,luminance)*shade*contactGain/max(.01,sampledDonor.a);
  float ratio=refLight/max(.025,donorLight);
  vec3 refChroma=nearby.rgb/max(.01,dot(nearby.rgb,vec3(1.)));
  float confidence=smoothstep(.84,.99,min(nearby.a,sampledDonor.a))*smoothstep(.60,.80,ratio)*
   (1.-smoothstep(.035,.080,length(refChroma-donorChroma)));
  donor.rgb*=mix(1.,clamp(ratio,.82,1.),confidence);
 }
 if(neckContactFollowPhoto&&neckContactRimFill.y>0.&&coverage*underlay>0.){
  // Read the neck just inside the join. Move the reference farther in as
  // the lower part of the patch reaches the bright photographic rim.
  float inset=neckSkinContact.w+mix(-4.,6.,smoothstep(15.,24.,y));
  float inward=max(x+4.,inset);
  vec2 reference=vec2(rim-side*inward,pixel.y);
  vec2 refLocal=reference-jawFrame.xy;
  float refT=clamp(dot(refLocal,axis)/jawFit.z,0.,1.);
  float refHeight=refT*(1.-refT)*(jawFit.x+jawFit.y*refT);
  float refBelow=sign(axis.x)*(dot(refLocal,normal)-refHeight);
  reference.y+=max(0.,4.-refBelow)/max(.4,abs(axis.x));

  // Correct the average colour in the shadow while retaining the donor's
  // high frequency texture and the original coverage of the extension.
  vec4 nearby=softNeckPhoto(reference);
  vec4 donorAverage=softNeckPhoto(vec2(donorX,donorY));
  vec3 referenceRGB=nearby.rgb/max(.01,nearby.a);
  vec3 donorRGB=donorAverage.rgb/max(.01,donorAverage.a);
  float confidence=smoothstep(.85,.98,min(nearby.a,donorAverage.a));
  float toneBlend=neckContactRimFill.y*(1.-.70*smoothstep(18.,35.,y));
  vec3 delta=clamp(referenceRGB-donorRGB*contactGain,vec3(-.14),vec3(.14));
  donor.rgb=clamp(donor.rgb+delta*donor.a*confidence*toneBlend,vec3(0.),vec3(donor.a));
 }
 // Fill the gap behind the jaw's fractional silhouette before deciding
 // how much of its old hair-contaminated border to replace.
 vec4 behindJaw=native+donor*(1.-native.a);
 vec4 overOldEdge=donor+native*(1.-donor.a);
 if(neckContactCleanRim){
  // Keep the underlying brightness where the old rim still carries skin.
  vec3 corrected=min(vec3(donor.a),donor.rgb*clamp(lightRatio,1.,1.14));
  overOldEdge.rgb=corrected+native.rgb*(1.-donor.a);
 }
 float blend=behind*protection;
 vec4 join=mix(behindJaw,overOldEdge,blend);
 if(neckContactRimFill.z>0.){
  // The old rim can still show through after the donor is tone matched.
  // Feather that seam into the skin under the jaw without changing coverage.
  float overlapEnd=neckContactRimFill.z;
  float nativeLight=dot(native.rgb,luminance)/max(.01,native.a);
  float donorLight=dot(donor.rgb,luminance)/max(.01,donor.a);
  float darker=1.-smoothstep(.90,1.04,nativeLight/max(.01,donorLight));
  float fringe=smoothstep(-9.,-3.,below)*(1.-smoothstep(10.,overlapEnd+4.,x))*
   (1.-smoothstep(19.,32.,y))*darker;
  float nearJaw=smoothstep(-4.,1.,below)*smoothstep(3.,9.,y)*(1.-smoothstep(23.,33.,y));
  float seam=smoothstep(3.,7.,x)*(1.-smoothstep(overlapEnd-1.,overlapEnd+6.,x))*nearJaw;
  float repair=max(fringe,.90*seam)*smoothstep(.55,.94,native.a);
  join.rgb=mix(behindJaw.rgb,overOldEdge.rgb,max(blend,repair));
 }
 if(neckContactPreserveJaw){
  // Keep the original jaw where the neck donor would cast a second shadow.
  // Dark hair pixels that the donor fills keep their existing blend.
  float cheek=(1.-smoothstep(3.,13.,below))*smoothstep(.70,.98,native.a);
  float darkening=dot(behindJaw.rgb-join.rgb,luminance);
  join.rgb=mix(join.rgb,behindJaw.rgb,cheek*smoothstep(0.,.018,darkening));
 }
 return mix(native,join,coverage*underlay);
}
vec4 underJaw(vec2 pixel,vec4 foreground){
 float shift=neckTurnLateral.w;
 if(!fillUnderJaw||shift==0.)return foreground;
 float width=neckUnderJaw.y;
 float t=(pixel.y-neckTurnJaw.y)/width;
 if(t<=.025||t>=.55)return foreground;
 float edge=neckUnderJaw.x;
 float side=sign(shift);
 float inward=(edge-pixel.x)*side;
 float filletWidth=min(.016*width,.16*abs(shift));
 float joinWidth=min(.027*width,.27*abs(shift));
 if(inward<-filletWidth-joinWidth-1.25||inward>.25*width)return foreground;
 // The warped photograph defines the exposed silhouette. Only cover the
 // tip of a rear lock that opens onto the background below the flank.
 float row=1.-pixel.y/768.;
 float stepY=width/768.;
 float rimX=(edge+side*1.5)/768.;
 float hair=max(neckRimHair(texture(image,vec2(rimX,row))),
  neckRimHair(texture(image,vec2(rimX,row+.075*width/768.))));
 if(hair<=.001)return foreground;
 float outerX=(edge+side*3.)/768.;
 float nearAlpha=dot(vec3(texture(image,vec2(outerX,row-.11*stepY)).a,
  texture(image,vec2(outerX,row-.16*stepY)).a,texture(image,vec2(outerX,row-.21*stepY)).a),vec3(.25,.5,.25));
 float farAlpha=texture(image,vec2(outerX,row-.40*stepY)).a;
 float clearance=1.-mix(smoothstep(.18,.93,nearAlpha),smoothstep(.20,.94,farAlpha),.78);
 float rearHair=hair*clearance*(1.-smoothstep(.43,.55,t));
 if(rearHair<=0.)return foreground;
 float window=smoothstep(-.025,.055,t)*(1.-smoothstep(.49,.72,t))*
  smoothstep(0.,.23*width,2.*abs(shift));
 // Sample past the mixed hair pixels, and return to the original skin
 // coordinates gradually along the inside of the strip.
 float offset=max(.14*width,1.45*abs(shift));
 float blend=1.-smoothstep(0.,2.5*offset,inward);
 vec2 neck=vec2((pixel.x-side*offset*blend)/768.,row);
 vec4 neckSkin=texture(image,neck);
 float merge=1.-smoothstep(.12*width,.23*width,inward);
 // Fill the hollow where the jaw meets the flank. A short outward arc
 // blends back into the vertical neck edge below the junction.
 // Ease the arc and its coverage forward together only at the contact.
 float contact=smoothstep(.052,.10,t)*(1.-smoothstep(.125,.19,t));
 float contactT=t+.019*contact;
 float cornerY=1.-clamp((contactT-.065)/.19,0.,1.);
 float cornerRadius=min(.064*width,1.2*abs(shift));
 float fillet=filletWidth*smoothstep(.04,.125,t)*(1.-smoothstep(.145,.29,t));
 // Where the photographed flank sits farther out, approach its edge before
 // handing the silhouette back. Use one anchor below the jaw for all rows.
 float nativeJoin=0.;
 float joinWeight=smoothstep(.145,.30,t)*(1.-smoothstep(.345,.45,t));
 if(joinWeight>0.){
  vec2 anchor=vec2(edge+side*.60*joinWidth,neckTurnJaw.y+.35*width);
  vec2 p=nativeNeckPoint(anchor);
  vec4 guide=texture(image,vec2(p.x/768.,1.-p.y/768.));
  nativeJoin=joinWidth*joinWeight*smoothstep(.22,.62,skin(guide))*smoothstep(.5,.96,guide.a);
 }
 float inset=cornerRadius*(1.-sqrt(max(0.,1.-cornerY*cornerY)))-fillet-nativeJoin;
 float feather=mix(.75,1.25,cornerY)+.45*contact;
 float roundedEdge=smoothstep(inset-feather,inset+feather,inward);
 float emerge=smoothstep(.045,.22,contactT+.68*inward/width);
 // Keep the contact shade at the edge. Further in, let the neck texture
 // take over so the old tip of the lock does not show through the skin.
 float hairOverlap=rearHair*emerge;
 float interior=smoothstep(0.,.10*width,inward);
 float hairRemaining=1.-hairOverlap;
 hairOverlap=mix(hairOverlap,1.-hairRemaining*hairRemaining*hairRemaining,interior);
 float cover=window*roundedEdge*hairOverlap*merge*smoothstep(.05,.38,skin(neckSkin));
 return mix(foreground,neckSkin+foreground*(1.-neckSkin.a),cover);
}
// The projected neck cut samples its neighbours. A nearly transparent
// neighbour contains no reliable colour and must not veto skin replacement.
float matchSkin(vec2 h,vec4 c){if(c.a<.35)return 1.;vec4 g=texture(skinGuide,h);if(g.a<.05)return 1.;vec3 actual=c.rgb/max(c.a,.00001),expected=g.rgb/max(g.a,.00001);if(skinUnmix&&g.a<.995){
 // A partially covered sample contains both hair and the old skin. Its skin
 // contribution is a lower bound, not another opaque skin photograph. Testing
 // it against neighbouring mixed colours leaves a skin-coloured fringe.
 float available=dot(actual,vec3(.2126,.7152,.0722)),required=dot(g.rgb,vec3(.2126,.7152,.0722));return smoothstep(.45,.9,available/max(.01,required));
 }float ratio=dot(actual,vec3(.2126,.7152,.0722))/max(.02,dot(expected,vec3(.2126,.7152,.0722)));vec2 ca=actual.rg/max(.00001,actual.r+actual.g+actual.b),ce=expected.rg/max(.00001,expected.r+expected.g+expected.b);return smoothstep(.45,.9,ratio)*(1.-smoothstep(.035,.12,length(ca-ce)));}
float outsideNeckOpening(vec2 p){
 if(!wardrobeCoverage||wardrobeCollar==1)return 0.;
 vec2 left=wardrobeRim.xy,right=wardrobeRim.zw;
 float shoulderLeft=(1.-smoothstep(left.x-9.,left.x+3.,p.x))*smoothstep(left.y-4.,left.y+5.,p.y);
 float shoulderRight=smoothstep(right.x-3.,right.x+9.,p.x)*smoothstep(right.y-4.,right.y+5.,p.y);
 return max(shoulderLeft,shoulderRight);
}
vec4 frontLockAt(vec2 p){
 float x=p.x-frontLocksChart.x;
 if(x<0.||x>=frontLocksChart.y||p.y<${frontLocksTop}.||p.y>=bodySize.y)return vec4(0.);
 return texture(frontLocks,vec2(x/frontLocksChart.y,(bodySize.y-p.y)/(bodySize.y-${frontLocksTop}.)));
}
float lockShadow(vec2 p){
 if(!hasFrontLocks||!lightingOn||p.y<750.)return 0.;
 vec2 s=p-vec2(2.,4.);
 float a=(2.*frontLockAt(s).a+frontLockAt(s+vec2(4.,0.)).a+frontLockAt(s-vec2(4.,0.)).a+
   frontLockAt(s+vec2(0.,5.)).a+frontLockAt(s-vec2(0.,5.)).a)/6.;
 return .19*a*smoothstep(750.,810.,p.y);
}
float lockOwnership(vec2 p, float a){
 if(p.y>=768.)return 1.;
 if(p.y<=frontLockJoin.x)return 0.;
 // Extend the ownership matte slightly past the visible bristles. This clears
 // native hairs at the join without deleting the underlying skin or cloth.
 float support=max(a,max(frontLockAt(p+vec2(6.,0.)).a,frontLockAt(p-vec2(6.,0.)).a));
 support=max(support,max(frontLockAt(p+vec2(0.,5.)).a,frontLockAt(p-vec2(0.,5.)).a));
 float takeover=smoothstep(frontLockJoin.x,frontLockJoin.y,p.y)*smoothstep(.015,.24,support);
 // On garments, faint separate fibres still use the native hair at the join.
 return wardrobeCoverage&&wardrobeCollar==0?takeover*smoothstep(.04,.58,a):takeover;
}
float exposedSideAt(vec2 pixel){
 float side=smoothstep(-20.,20.,pixel.x-exposedNeck.x);
 return mix(step(.001,exposedNeck.y),step(.001,exposedNeck.z),side);
}
float outerCollarEdge(vec2 pixel,float clothCoverage){
 float x=pixel.x-exposedNeck.x;
 if(wardrobeCollar==1||exposedNeck.x<=0.||abs(x)<86.||pixel.y<682.||pixel.y>760.)return 0.;
 // Clip the narrow skin strip outside a shoulder seam. The neckline
 // remains open where an inward sample is skin rather than fabric.
 float inner=clothAt(pixel-vec2(sign(x)*12.,0.)).a;
 return exposedSideAt(pixel)*smoothstep(86.,105.,abs(x))*smoothstep(682.,698.,pixel.y)*
  (1.-smoothstep(747.,760.,pixel.y))*smoothstep(.65,.98,inner)*(1.-smoothstep(.22,.82,clothCoverage));
}
float junctionPatch(vec2 p,vec4 region,float solid){
 if(region.z<=0.)return 0.;
 return 1.-smoothstep(solid,1.,length((p-region.xy)/region.zw));
}
float neckOutlineWeight(vec2 pixel){
 float shift=neckTurnLateral.w;
 if(shift==0.)return 0.;
 bool left=shift>0.;
 vec4 outline=left?leftNeckOutline:rightNeckOutline;
 if(outline.y<=0.)return 0.;
 float side=left?1.-smoothstep(outline.x,outline.y,pixel.x):smoothstep(outline.y,outline.x,pixel.x);
 return side*(1.-smoothstep(outline.z,outline.w,pixel.y))*smoothstep(0.,9.,abs(shift));
}
vec2 shoulderUV(vec2 pixel){
 return vec2(pixel.x/bodySize.x,(bodySize.y-pixel.y)/(bodySize.y-640.));
}
vec4 smoothShoulderEdge(vec4 skinSample,vec2 ref,vec2 pixel){
 if(ref.x>=leftShoulderWidth||abs(ref.y-leftShoulderHeights.x)>32.)return skinSample;
 float t=clamp(ref.x/leftShoulderWidth,0.,1.),s=1.-t;
 float edge=dot(leftShoulderHeights,vec4(s*s*s,3.*s*s*t,3.*s*t*t,t*t*t));
 float influence=(1.-smoothstep(.72,1.,t))*(1.-smoothstep(9.,20.,abs(ref.y-edge)));
 if(influence<=0.)return skinSample;
 // Replace the narrow edge band with nearby skin, including the old matte's
 // colour fringe. A fade below the contour preserves the photographic shading.
 float inset=12.*(1.-smoothstep(0.,25.,ref.y-edge))/materialRect.w;
 vec4 inside=texture(image,uv+vec2(0.,inset));
 vec4 repaired=inside*smoothstep(edge-.9,edge+.9,ref.y);
 return mix(skinSample,repaired,influence*(1.-clothAt(pixel).a));
}
float rightShoulderWeight(vec2 pixel){
 if(!keepPhotoNeckRim)return 0.;
 return smoothstep(109.,139.,pixel.x-exposedNeck.x)*smoothstep(688.,710.,pixel.y);
}
float bareShoulderWeight(vec2 pixel){
 float right=rightShoulderWeight(pixel);
 if(!keepPhotoNeckRim||wardrobeCollar!=0)return right;
 float left=smoothstep(111.,148.,exposedNeck.x-pixel.x)*smoothstep(688.,707.,pixel.y);
 return max(right,left);
}
float photographicRimWeight(vec2 pixel){
 if(!keepPhotoNeckRim)return 0.;
 float side=smoothstep(74.,111.,abs(pixel.x-exposedNeck.x));
 return side*smoothstep(631.,645.,pixel.y)*(1.-smoothstep(710.,747.,pixel.y))*
  (1.-bareShoulderWeight(pixel));
}
float neckRimX(float y){
 float lo=(leftNeckRim.x-leftNeckRim.z-19.)/768.;
 float hi=(leftNeckRim.x+leftNeckRim.z)/768.;
 for(int i=0;i<7;i++){
  float x=(lo+hi)*.5;
  if(texture(image,vec2(x,y)).a<.5)lo=x;else hi=x;
 }
 return (lo+hi)*.5;
}
vec4 rimToneAt(float y,float distance){
 vec2 p=vec2(neckRimX(y)+distance,y),tangent=vec2(.16,1.)/768.;
 return .50*texture(image,p)+.25*(texture(image,p-2.*tangent)+texture(image,p+2.*tangent));
}
vec3 coveredRimToneDelta(vec4 center,vec2 uv,float inward){
 // Match the broad light to skin just inside the flank. Preserve the
 // fine detail separately and taper the remaining highlight at the edge.
 vec2 stepUV=vec2(1./768.,0.);
 vec2 donor=uv+stepUV*(28.-clamp(inward,0.,24.)*.50);
 vec4 reference=.50*texture(image,donor)+.25*(texture(image,donor+vec2(6.,6.)/768.)+
  texture(image,donor-vec2(6.,6.)/768.));
 vec3 rgb=center.rgb/max(.01,center.a),ref=reference.rgb/max(.01,reference.a);
 float source=dot(rgb,luminance),referenceLight=dot(ref,luminance);
 vec3 color=rgb/max(.01,dot(rgb,vec3(1.)));
 vec3 refColor=ref/max(.01,dot(ref,vec3(1.)));
 float rimSkin=(1.-smoothstep(.048,.112,length(color-refColor)))*smoothstep(.085,.14,source);
 float confidence=mix(rimSkin,1.,smoothstep(2.,13.,inward))*smoothstep(.84,.97,min(center.a,reference.a));
 float thinRim=.005*(1.-smoothstep(0.,5.,inward));
 float target=referenceLight+thinRim;
 vec4 fine=.50*center+.25*(texture(image,uv-stepUV*2.5)+texture(image,uv+stepUV*2.5));
 float light=dot(fine.rgb/max(.01,fine.a),luminance);
 // At the hair contact the horizontal filter can include hair.
 light=mix(source,light,smoothstep(3.,12.,inward));
 float detail=clamp(source-light,-.018,.018);
 float corrected=clamp(target+detail*smoothstep(4.,12.,inward),.50*source,2.25*source);
 // Restore the tone of neighbouring skin while preserving small-scale detail.
 float chromaWeight=.58*smoothstep(.008,.052,abs(target-light));
 vec3 chroma=mix(rgb/max(.03,source),ref/max(.03,referenceLight),chromaWeight);
 return confidence*(corrected*chroma-rgb);
}
vec3 photoRimToneDelta(vec4 c,vec2 uv){
 vec2 p=vec2(photoRimSide>0.?uv.x:1.-uv.x,1.-uv.y)*768.;
 float top=photoNeckRim[0].y,bottom=photoNeckRim[photoRimKnotCount-1].y;
 if(p.y<=top||p.y>=bottom)return vec3(0.);
 vec2 a=photoNeckRim[0];
 for(int i=1;i<${maxPhotoRimKnots};i++){
  vec2 b=photoNeckRim[i];
  if(p.y<=b.y){
   float slope=(b.x-a.x)/max(.01,b.y-a.y);
   float rim=a.x+slope*(p.y-a.y);
   float x=p.x-rim;
   float weight=smoothstep(-14.,-8.,x)*(1.-smoothstep(2.,6.,x))*
    smoothstep(top,top+13.,p.y)*(1.-smoothstep(bottom-4.,bottom,p.y));
   if(weight<=0.)return vec3(0.);
   // Compare with skin immediately inside the strip. Only remove the
   // excess light, preserving darker mixed hair pixels and the neck shadow.
   vec2 stepUV=normalize(vec2(photoRimSide,slope))/768.;
   vec4 near=texture(image,uv+4.5*stepUV),inside=texture(image,uv+8.*stepUV);
   vec3 rgb=c.rgb/max(c.a,.01),nearRGB=near.rgb/max(near.a,.01),insideRGB=inside.rgb/max(inside.a,.01);
   float nearLight=dot(nearRGB,luminance),insideLight=dot(insideRGB,luminance);
   // On a steep edge the closest sample can still be on the hair side.
   float useNear=smoothstep(.58,.86,nearLight/max(.01,insideLight))*(1.-smoothstep(.0,.014,nearLight-insideLight));
   vec3 donor=mix(insideRGB,nearRGB,useNear);
   // The diagonal samples can reach brighter skin on the jaw or shoulder.
   // Keep the local cast shadow when the same row has a valid skin sample.
   float rowX=(max(p.x,rim)+photoRimInset)/768.;
   vec4 row=texture(image,vec2(photoRimSide>0.?rowX:1.-rowX,uv.y));
   vec3 rowRGB=row.rgb/max(row.a,.01);
   float rowLight=dot(rowRGB,luminance),donorLight=dot(donor,luminance);
   float rowWeight=(1.-smoothstep(-.012,.006,rowLight-donorLight))*
    smoothstep(.38,.59,rowLight/max(.01,donorLight))*smoothstep(.84,.97,row.a);
   donor=mix(donor,rowRGB,rowWeight);
   float light=dot(rgb,luminance),target=dot(donor,luminance),excess=light-target;
   float match=smoothstep(.009,.052,excess)*smoothstep(.84,.97,min(c.a,min(near.a,inside.a)));
   return c.a*weight*match*(mix(rgb*target/max(light,.01),donor,.65)-rgb);
  }
  a=b;
 }
 return vec3(0.);
}
vec3 shoulderRimToneDelta(vec4 color,vec2 pixel,float cloth){
 float weight=junctionPatch(pixel,leftShoulderRimTone,.42)*smoothstep(0.,5.,-neckTurnLateral.w);
 if(weight<=0.||cloth>.12||color.a<=.001)return vec3(0.);
 vec2 uv=shoulderUV(pixel),stepUV=vec2(0.,1./(bodySize.y-640.));
 vec4 outer=texture(shoulderSkin,uv+7.*stepUV);
 vec4 near=texture(shoulderSkin,uv-7.*stepUV);
 vec4 inside=texture(shoulderSkin,uv-8.*stepUV);
 // The photo and the plate meet on slightly different rows. Let the
 // nearby plate locate the overlap and use its skin as the colour reference.
 float band=(1.-smoothstep(.12,.96,outer.a))*smoothstep(.46,.94,near.a)*
  smoothstep(.82,.99,inside.a)*(1.-smoothstep(.01,.12,cloth));
 vec3 rgb=color.rgb/color.a,ref=inside.rgb/max(.01,inside.a);
 vec3 rgbChroma=rgb/max(.01,dot(rgb,vec3(1.))),refChroma=ref/max(.01,dot(ref,vec3(1.)));
 float toneMatch=1.-smoothstep(.035,.088,length(rgbChroma-refChroma));
 float light=dot(rgb,luminance);
 float referenceLight=dot(ref,luminance);
 float insideSkin=smoothstep(.68,.98,texture(shoulderSkin,uv).a);
 float change=clamp(referenceLight+.004-light,-.09,.008*insideSkin);
 vec3 tone=mix(rgb/max(.01,light),ref/max(.01,referenceLight),.55*smoothstep(.002,.025,abs(change)));
 return color.a*weight*band*toneMatch*(clamp((light+change)*tone,vec3(0.),vec3(1.))-rgb);
}
float wetNeckTurn(){
 // The photographic rim needs the later shoulder handoff on the far side.
 return rightNeckRimMode==3?smoothstep(5.,9.5,-neckTurnLateral.w)*rightNeckHandoffWeight:0.;
}
vec4 nativeHeadAt(vec2 pixel,out float garmentVisibility){
 vec4 cloth=clothAt(pixel);garmentVisibility=1.;
 vec4 lock=vec4(0.);
 if(hasFrontLocks&&pixel.y>frontLockJoin.x){
  lock=frontLockAt(pixel);
  cloth.rgb*=1.-lockShadow(pixel);
 }
 if(pixel.x<0.||pixel.y<0.||pixel.x>=768.||pixel.y>=768.){
  garmentVisibility=1.-lock.a;
  return lock+cloth*garmentVisibility;
 }
 // Register the photographed shoulder to the common plate. The
 // surrounding fibres follow the same warp across the contact point.
 float leftShoulder=keepPhotoNeckRim&&wardrobeCollar==0?
  smoothstep(99.,145.,exposedNeck.x-pixel.x)*smoothstep(658.,714.,pixel.y):0.;
 vec2 sourcePixel=nativeNeckPoint(pixel-vec2(8.,6.)*leftShoulder),q=headPhotoPoint(sourcePixel)/768.,h=vec2(q.x,1.-q.y),headUV=h;
 if(exposedNeck.x>0.){
  // The lower skin photograph hands off to the body across an overlap.
  // Inset exposed skin gradually before the head chart ends.
  float side=pixel.x-exposedNeck.x,edge=side<0.?exposedNeck.y:exposedNeck.z;
  float inset=edge*smoothstep(715.,759.,pixel.y)*smoothstep(127.,167.,abs(side));
  headUV.x+=sign(side)*inset/768.;
 }
 vec4 photo=texture(image,headUV);
 if(photoRimKnotCount>1)photo.rgb+=photoRimToneDelta(photo,headUV);
 vec4 c=underJaw(pixel,photo),f=texture(neckCut,h);float coverage=semantic?cloth.a:0.,confidence=1.;
 float cut=(semantic?f.r:f.a),frontHair=(1.-f.g)*f.b;
 float foregroundOverlap=junctionPatch(sourcePixel,garmentForegroundOverlap,.56);
 float fittedCloth=coverSkinUnderForeground?foregroundOverlap:0.;
 if(fittedCloth>0.){
  // The collar covers exposed skin while retaining the dark fibres at the join.
  vec3 rgb=c.rgb/max(.00001,c.a);
  float brightness=dot(rgb,vec3(.2126,.7152,.0722));
  float hair=(1.-smoothstep(.12,.28,brightness))*(1.-smoothstep(.035,.105,rgb.r-rgb.b));
  foregroundOverlap*=hair*smoothstep(.08,.62,c.a);
 }
 // Lift the broad shadow without mixing in pixels from another patch of skin.
 // Tilt the falloff along the mark and fade it before it reaches the jaw.
 vec2 neckOffset=sourcePixel-upperNeckTone.xy;
 vec2 tonePoint=sourcePixel+vec2(.50*neckOffset.y,0.);
 float neckLift=.15*junctionPatch(tonePoint,upperNeckTone,.18)*
   smoothstep(-12.,7.,neckOffset.y+.82*neckOffset.x)*smoothstep(.65,.96,c.a);
 // An authored donor can sample nearby skin away from the hair edge.
 // Keep the broader jaw shadow and blend only inside the localized mark.
 bool localDonor=any(notEqual(neckShadowDetailDonor,vec2(0.)));
 // Bright specks on the rim follow the photo lookup through jaw warping.
 vec2 detailPoint=neckShadowDetailReduce?vec2(headUV.x,1.-headUV.y)*768.:sourcePixel;
 float detailWeight=junctionPatch(detailPoint,neckShadowDetail,localDonor?.27:.45);
 if(detailWeight>0.&&(localDonor||c.a>.8)){
  vec2 offset=localDonor?neckShadowDetailDonor:vec2(0.,.88*neckShadowDetail.w);
  vec2 donorUV=headUV+vec2(offset.x,-offset.y)/768.;
  vec4 donor=texture(image,donorUV);
  if(localDonor){
   vec2 stepUV=vec2(2.,1.)/768.;
   donor=.50*donor+.25*(texture(image,donorUV-stepUV)+texture(image,donorUV+stepUV));
  }
  vec3 rgb=c.rgb/max(c.a,.001),fill=donor.rgb/max(donor.a,.001);
  float drop=dot(fill-rgb,luminance);
  float donorWeight=neckShadowDetailReduce?smoothstep(0.,.026,-drop):smoothstep(-.01,.026,drop);
  float toneWeight=localDonor?donorWeight*smoothstep(.55,.96,c.a):
   smoothstep(.008,.07,drop)*smoothstep(.10,.58,skin(donor));
  float repair=detailWeight*smoothstep(.65,.97,donor.a)*toneWeight;
  c.rgb=mix(c.rgb,fill*c.a,repair);
 }
 // Carry the colour of the same neck flank through the narrow photo seam.
 vec2 seam=sourcePixel-neckShadowBand.xy;
 float belowJaw=smoothstep(-10.,7.,seam.y-.57*seam.x);
 float band=junctionPatch(sourcePixel,neckShadowBand,.50)*belowJaw*
   (1.-smoothstep(0.,7.,neckTurnLateral.w));
 if(band>0.&&c.a>.90){
  vec2 donorUV=headUV+vec2(-.12,-.93)*neckShadowBand.w/768.;
  vec4 donor=texture(image,donorUV);
  float valid=smoothstep(.70,.98,donor.a)*smoothstep(.08,.40,skin(donor));
  c.rgb=mix(c.rgb,donor.rgb*c.a/max(donor.a,.001),band*valid);
 }
 // Follow the photographic silhouette when sampling across the baked seam. Extend
 // the falloff down the flank so the corrected tone meets the shoulder.
 vec3 rimColorDelta=vec3(0.);
 if(leftNeckRimTangent.y<-.0001){
  vec2 fromCenter=sourcePixel-leftNeckRim.xy;
  float along=-fromCenter.y/(768.*leftNeckRimTangent.y);
  float inward=fromCenter.x-along*768.*leftNeckRimTangent.x;
  float weight=(1.-smoothstep(.30,1.,abs(fromCenter.y)/leftNeckRim.w))*
   smoothstep(-2.,4.,inward)*(1.-smoothstep(leftNeckRim.z*.68,leftNeckRim.z,inward))*
   smoothstep(0.,5.,-neckTurnLateral.w);
  if(weight>0.)rimColorDelta=weight*coveredRimToneDelta(c,headUV,inward);
 }else{
  vec4 rimRegion=leftNeckRim+vec4(-5.,7.,6.,14.);
  float rimWeight=leftNeckRim.z>0.?
   junctionPatch(sourcePixel,rimRegion,.50)*mix(.54,1.,smoothstep(1.,9.,abs(neckTurnLateral.w))):0.;
  if(rimWeight>0.&&c.a>.55){
   float distance=headUV.x-neckRimX(headUV.y),offsetY=sourcePixel.y-leftNeckRim.y;
   float upperY=headUV.y+(offsetY+29.)/768.,lowerY=headUV.y+(offsetY-42.)/768.;
   vec4 broad=mix(rimToneAt(upperY,distance),rimToneAt(lowerY,distance),smoothstep(-29.,42.,offsetY));
   vec2 dx=vec2(1.45/768.,0.);
   vec4 fine=.46*c+.27*(texture(image,headUV-dx)+texture(image,headUV+dx));
   rimColorDelta=(broad.rgb/max(.05,broad.a)-fine.rgb/max(.05,fine.a))*
    rimWeight*smoothstep(.55,.96,min(c.a,broad.a));
  }
 }
 vec3 photoToneDelta=vec3(neckLift)+rimColorDelta;
 if(photoNeckShadowLift>0.){
  float weight=junctionPatch(vec2(headUV.x,1.-headUV.y)*768.,photoNeckShadowRegion,.24);
  if(weight>0.){
   vec3 rgb=photo.rgb/max(.01,photo.a);
   float light=dot(rgb,luminance);
   // Lift the cast shadow without replacing the fine strands or changing
   // the colour that the skin and garment ownership tests see.
   float shadedSkin=smoothstep(.18,.33,light)*smoothstep(.075,.17,rgb.r-rgb.b)*
    (1.-smoothstep(.36,.57,light))*smoothstep(.65,.98,photo.a);
   photoToneDelta+=vec3(photoNeckShadowLift*weight*shadedSkin);
  }
 }
 if(framedPortrait){
  // Keep the original shoulders and strands in the square crop.
  // The body path below can instead hand those pixels to its own layers.
  c.rgb=clamp(c.rgb+c.a*photoToneDelta,vec3(0.),vec3(c.a));
  return c;
 }
 if(advanced&&(f.r>.0001||coverage>.0001)){
  vec2 stepSize=vec2(2./768.);
  if(hasSkinGuide){confidence=matchSkin(h,c);confidence=min(confidence,matchSkin(h+vec2(stepSize.x,0.),texture(image,h+vec2(stepSize.x,0.))));confidence=min(confidence,matchSkin(h-vec2(stepSize.x,0.),texture(image,h-vec2(stepSize.x,0.))));confidence=min(confidence,matchSkin(h+vec2(0.,stepSize.y),texture(image,h+vec2(0.,stepSize.y))));confidence=min(confidence,matchSkin(h-vec2(0.,stepSize.y),texture(image,h-vec2(0.,stepSize.y))));cut*=confidence;confidence*=texture(skinGuide,h).a;}
  else{confidence=skin(c);confidence=min(confidence,skin(texture(image,h+vec2(stepSize.x,0.))));confidence=min(confidence,skin(texture(image,h-vec2(stepSize.x,0.))));confidence=min(confidence,skin(texture(image,h+vec2(0.,stepSize.y))));confidence=min(confidence,skin(texture(image,h-vec2(0.,stepSize.y))));}
 }
 if(exposedNeck.x>0.){
  // On an exposed side the active head defines the upper neck. Ease
  // into the body plate before the photographic shoulder begins.
  float side=smoothstep(66.,103.,abs(pixel.x-exposedNeck.x));
  cut*=1.-side*(1.-smoothstep(697.,739.,pixel.y));
 }
 if(photographedNeck.y>0.){
  // Keep the skin lighting of the selected portrait through the upper
  // neck. Hand off to the common body photo above the collarbones.
  vec2 offset=pixel-photographedNeck;
  float blend=smoothstep(-59.,-36.,offset.y)*(1.-smoothstep(39.,74.,offset.y))*
    (1.-smoothstep(115.,162.,abs(offset.x)));
  cut*=1.-blend;
 }
 // These patches are authored in the active haircut's chart. The skin patch
 // reveals the neck beneath the baked shadow and the fiber patch keeps the
 // opaque hair mass while dropping the thin stray end.
 cut=max(cut,.96*junctionPatch(sourcePixel,neckShadowPatch,.42)*smoothstep(658.,670.,pixel.y));
 // Keep the active neck photo where the shared plate would introduce a seam.
 // The garment retains its ownership.
 cut*=1.-junctionPatch(sourcePixel,neckOverlapPatch,.72);
 float skinSide=1.;
 if(garmentFrontRim.x>0.){
  // The shared separation guide can mistake blonde foreground hair for
  // skin. Protect the lock through both the skin and garment passes.
  float rim=mix(garmentFrontRim.x,garmentFrontRim.y,clamp((sourcePixel.y-640.)/128.,0.,1.));
  skinSide=smoothstep(rim-10.,rim+3.,sourcePixel.x);
  cut*=skinSide;
 }
 // The clipped lock can expose its old photographed root. Reveal the
 // underlying neck over the same area to avoid a second contour.
 if(hasFrontLocks)cut=max(cut,junctionPatch(sourcePixel,frontLockSkin,.48));
 float skinCoverage=0.;
 if(skinRecovery.y>0.&&pixel.y>640.){
  // The guide belongs to the original haircut. Recover warm skin exposed
  // by another cut without giving the garment ownership of dark strands.
  vec3 rgb=c.rgb/max(c.a,.00001);
  float brightness=dot(rgb,vec3(.2126,.7152,.0722));
  float warmth=(rgb.r-rgb.b)/max(.01,brightness);
  skinCoverage=smoothstep(.095,.20,brightness)*smoothstep(.19,.37,warmth);
  cut*=smoothstep(skinRecovery.z-24.,skinRecovery.w-20.,sourcePixel.y);
  float left=1.-smoothstep(skinRecovery.x,skinRecovery.y,sourcePixel.x);
  if(left>0.){
   // Dissolve the old shadow into the moving neck wherever it is opaque.
   vec2 neckUV=vec2(pixel.x/bodySize.x,(bodySize.y-pixel.y)/(bodySize.y-640.));
   float reserve=smoothstep(.93,.998,texture(shoulderSkin,neckUV).a);
   float handoff=smoothstep(skinRecovery.z,skinRecovery.w,sourcePixel.y);
   cut=max(cut,left*handoff*skinCoverage*reserve);
  }
 }
 if(bareShoulderHandoff.y>bareShoulderHandoff.x){
  // Let the shared shoulder own exposed skin below the photographed neck.
  // At the edge of the join, hair from the same photo remains in front.
  float side=1.-smoothstep(bareShoulderHandoff.x,bareShoulderHandoff.y,sourcePixel.x);
  float handoff=side*smoothstep(bareShoulderHandoff.z,bareShoulderHandoff.w,sourcePixel.y);
  vec3 rgb=c.rgb/max(c.a,.00001);
  float warmSkin=(1.-smoothstep(21.,48.,skinChroma(rgb)))*smoothstep(.22,.34,dot(rgb,luminance));
  float activeSkin=max(smoothstep(.15,.72,skin(c)),warmSkin);
  cut=max(cut,handoff*activeSkin);
  if(rearShoulderUnderlap&&!wardrobeCoverage){
   vec2 chart=v03HairChart(vec2(headUV.x,1.-headUV.y)*768.);
   float side=1.-smoothstep(251.,267.,chart.x)+smoothstep(482.,499.,chart.x);
   float edge=v03ShoulderEdge(chart.x);
   // Dissolve the photographed cut into the continued strands before
   // reaching the skin baked into the old shoulder edge.
   float lead=v03ShoulderLead(chart.x);
   cut=max(cut,side*smoothstep(edge-16.-lead,edge-2.-lead,chart.y));
  }
 }
 if(shoulderPhotoHandoff.w>shoulderPhotoHandoff.z){
  // Retire the old shoulder on either side of the animated neck. Unlike
  // the skin replacement mask, this coverage does not move the neck mesh.
  float left=1.-smoothstep(shoulderPhotoHandoff.x-14.,shoulderPhotoHandoff.x+11.,sourcePixel.x);
  float right=smoothstep(shoulderPhotoHandoff.y-12.,shoulderPhotoHandoff.y+11.,sourcePixel.x);
  float handoff=max(left,right)*smoothstep(shoulderPhotoHandoff.z,shoulderPhotoHandoff.w,sourcePixel.y);
  vec4 guide=texture(skinGuide,h);
  vec3 rgb=c.rgb/max(c.a,.00001);
  float light=dot(rgb,luminance);
  float photoSkin=smoothstep(.19,.34,light)*smoothstep(.17,.70,skin(c));
  float litSkin=smoothstep(.29,.45,light)*smoothstep(.31,.77,guide.a)*smoothstep(.07,.14,rgb.r-rgb.b);
  float oldCloth=smoothstep(.006,.055,rgb.b-rgb.g)*smoothstep(.28,.43,rgb.r);
  float side=step(.5*(shoulderPhotoHandoff.x+shoulderPhotoHandoff.y),sourcePixel.x);
  float hasRearHair=mix(rearShoulders.x,rearShoulders.y,side);
  float material=mix(1.,max(max(photoSkin,litSkin),oldCloth),hasRearHair);
  cut=max(cut,handoff*material);
 }
 float photoRim=photographicRimWeight(pixel);
 cut*=1.-photoRim;
 if(keepPhotoNeckRim){
  // At the outer shoulder the body supplies the silhouette. Hide the
  // old skin edge from the head photo while keeping the bun in place.
  float shoulder=rightShoulderWeight(pixel);
  vec3 rgb=c.rgb/max(.00001,c.a);
  // The light skin fringe is distinct from the darker copper ends of
  // the bun. Apply the luminance test to both skin estimates.
  float light=smoothstep(.36,.49,dot(rgb,luminance));
  float warmSkin=1.-smoothstep(24.,52.,skinChroma(rgb));
  cut=max(cut,shoulder*light*max(smoothstep(.14,.61,skin(c)),warmSkin));
 }
 // Let the head own the antialiased silhouette where it clips the body plate.
 float outline=neckOutlineWeight(pixel);
 cut*=mix(1.,smoothstep(.55,.98,c.a),outline);
 cut*=1.-foregroundOverlap;
 if(rearShoulderUnderlap&&bareShoulderHandoff.y>bareShoulderHandoff.x&&!wardrobeCoverage){
  vec2 chart=v03HairChart(vec2(headUV.x,1.-headUV.y)*768.);
  // The outer strands have their own photographic alpha. The shared skin
  // separation guide breaks up the translucent fibres on this side.
  float rim=(1.-smoothstep(159.,205.,chart.x))*smoothstep(609.,640.,chart.y);
  c=mix(c,photo,rim);
  float edge=v03ShoulderEdge(chart.x);
  float lead=v03ShoulderLead(chart.x);
  cut=mix(cut,smoothstep(edge-16.-lead,edge-2.-lead,chart.y),rim);
  if(v03TiltedShoulder()){
   // The rolled photo can expose the old shoulder past the hair tip.
   vec3 rgb=photo.rgb/max(.001,photo.a);
   float oldSkin=smoothstep(.048,.096,rgb.r-rgb.b)*smoothstep(.14,.24,rgb.r);
   float shoulder=smoothstep(687.,711.,chart.y)*smoothstep(151.,177.,chart.x)*
    (1.-smoothstep(200.,225.,chart.x));
   cut=max(cut,oldSkin*shoulder);
  }
 }
 if(rearShoulderUnderlap&&wardrobeCollar==2&&pixel.x<245.&&pixel.y>665.){
  // The photographed tip carries a warm fringe from the old shoulder.
  // Use the neighbouring fibres where the lock now continues behind knit.
  vec2 chart=vec2(headUV.x,1.-headUV.y)*768.;
  float edge=v03ShoulderEdge(chart.x);
  float band=smoothstep(edge-29.,edge-12.,chart.y)*(1.-smoothstep(226.,249.,chart.x));
  vec3 rgb=c.rgb/max(.001,c.a);
  float fringe=smoothstep(.017,.056,rgb.r-rgb.b)*smoothstep(.065,.17,dot(rgb,luminance));
  vec4 donor=texture(image,headUV+vec2(2.,11.)/768.);
  vec3 strand=donor.rgb/max(.001,donor.a);
  float dark=(1.-smoothstep(.13,.26,dot(strand,luminance)))*smoothstep(.74,.98,donor.a);
  c.rgb=mix(c.rgb,strand*c.a,band*fringe*dark);
 }
 if(rearStart.y>=640.&&rearStart.y<738.&&pixel.x>480.&&pixel.y>rearStart.y){
  // The short rear lock contains the old shoulder edge in its photo.
  // Retire those skin pixels only where the current shoulder is absent.
  vec3 rgb=c.rgb/max(.001,c.a);
  float oldSkin=smoothstep(.025,.060,rgb.r-rgb.b)*smoothstep(.12,.20,rgb.r);
  float shoulder=texture(shoulderSkin,shoulderUV(pixel)).a;
  float outside=smoothstep(498.,512.,pixel.x)*(1.-smoothstep(.06,.72,shoulder));
  cut=max(cut,oldSkin*outside*smoothstep(rearStart.y+11.,rearStart.y+22.,pixel.y));
 }
 c*=(1.-cut)*(1.-smoothstep(754./768.,1.,q.y));
 c*=1.-outerCollarEdge(pixel,coverage)*smoothstep(.20,.7,skin(c));
 if(shoulderToneProjected.z>0.){
  // The common plate owns this overlap where it has opaque skin.
  // Keep the animated photograph at the outer antialiased edge.
  float bodySkin=texture(shoulderSkin,shoulderUV(pixel)).a;
  float replaceShoulder=junctionPatch(pixel,shoulderToneProjected,.32)*
    smoothstep(724.,747.,pixel.y)*smoothstep(.55,.98,bodySkin)*smoothstep(.15,.64,skin(c));
  c*=1.-smoothstep(.08,.65,replaceShoulder);
 }
 if(neckToneLift>0.){
  float area=junctionPatch(pixel,neckTonePatch,.27);
  float visibleSkin=smoothstep(.23,.67,skin(c));
  c.rgb=min(vec3(c.a),c.rgb+vec3(c.a*neckToneLift*area*visibleSkin));
 }
 float napeLight=bareNapeShadowWeight*junctionPatch(pixel,bareNapeShadow,.55);
 if(napeLight>0.&&c.a>0.){
  // Soften the narrow cast shadow using skin farther inside the same
  // photograph. The hair and the silhouette retain their native coverage.
  vec3 rgb=c.rgb/c.a;
  float value=dot(rgb,luminance);
  vec2 donor=h+vec2(24./768.,0.);
  vec4 inner=.5*texture(image,donor)+.25*(texture(image,donor+vec2(0.,4./768.))+texture(image,donor-vec2(0.,4./768.)));
  vec3 innerRgb=inner.rgb/max(.00001,inner.a);
  float innerValue=dot(innerRgb,luminance);
  float litSkin=smoothstep(.18,.29,innerValue)*smoothstep(.85,.99,inner.a);
  float edgeSkin=smoothstep(.10,.206,value)*(1.-smoothstep(37.,72.,skinChroma(rgb)));
  float lift=min(.155,max(0.,innerValue-value-.016))*litSkin*edgeSkin*napeLight;
  c.rgb=min(vec3(c.a),c.rgb+c.a*lift);
 }
 float trim=junctionPatch(sourcePixel,rearFiberPatch,.68)*(1.-smoothstep(.62,.92,c.a));
 trim=max(trim,junctionPatch(pixel,garmentPortraitTrim,.72));
 c*=1.-trim;
 float skinOwner=wardrobeCoverage&&pixel.y>=640.?wardrobeSkin(pixel,h,c):0.;
 float frontRoot=0.;
 if(wardrobeCoverage&&hasFrontLocks&&pixel.y>=640.){
  // The upper lock is already in front of the collar. Use its actual
  // coverage to retain the fibres at the join with the head photograph.
  float root=frontLockAt(vec2(pixel.x,max(pixel.y,${frontLocksTop}.+4.))).a;
  frontRoot=smoothstep(.36,.88,root);
  if(frontLockJoin.x<=${frontLocksTop}.){
   frontRoot*=(1.-smoothstep(.23,.68,skinOwner))*smoothstep(640.,675.,pixel.y);
  }else frontRoot*=smoothstep(651.,685.,pixel.y)*(1.-smoothstep(.3,.78,skinOwner));
  skinOwner*=1.-frontRoot;
 }
 float outside=outsideNeckOpening(pixel);
 if(wardrobeCollar==1&&coverage>0.){
  // The two raised shirt wings pass behind the photographed neck.
  // The lapels take over as the fabric falls onto the shoulders.
  vec2 neckUV=shoulderUV(pixel);
  vec2 chartStep=vec2(1.5/bodySize.x,1.5/(bodySize.y-640.));
  float neckAlpha=(4.*texture(shoulderSkin,neckUV).a+
    texture(shoulderSkin,neckUV+vec2(chartStep.x,0.)).a+
    texture(shoulderSkin,neckUV-vec2(chartStep.x,0.)).a+
    texture(shoulderSkin,neckUV+vec2(0.,chartStep.y)).a+
    texture(shoulderSkin,neckUV-vec2(0.,chartStep.y)).a)*.125;
  vec2 photoStep=vec2(1.5/768.,0.);
  float neighbourSkin=(skin(texture(image,h-photoStep))+skin(texture(image,h+photoStep))+
    skin(texture(image,h-photoStep.yx))+skin(texture(image,h+photoStep.yx)))*.25;
  float skinAlpha=max(c.a*mix(skinOwner,neighbourSkin,.70),neckAlpha);
  if(exposedNeck.x>0.&&rearShoulders.y>0.){
   // A light linen lapel must cover the fibres that pass behind it.
   // Follow the active photograph at the side of the neck, where the
   // common shoulder matte can extend across a few strands.
   vec4 photo=texture(image,headUV);
   float light=dot(photo.rgb,luminance)/max(.00001,photo.a);
   float photoSkin=smoothstep(.30,.76,skin(photo))*smoothstep(.31,.50,light);
   float linen=dot(cloth.rgb,luminance)/max(.00001,coverage);
   float side=smoothstep(504.,525.,pixel.x)*(1.-smoothstep(703.,718.,pixel.y))*
    smoothstep(.48,.63,linen)*smoothstep(.35,.92,photo.a);
   skinAlpha=mix(skinAlpha,min(skinAlpha,photoSkin),side);
  }
  float innerBand=step(384.,sourcePixel.x)*(1.-smoothstep(525.,535.,sourcePixel.x));
  float rearCollar=max(1.-smoothstep(702.,720.,pixel.y),
    innerBand*(1.-smoothstep(727.,742.,sourcePixel.y)));
  if(shirtBandMode>0){
   vec2 uv=vec2(pixel.x/bodySize.x,1.-pixel.y/bodySize.y);
   float band=clamp(texture(shirtBand,uv).a/max(.00001,cloth.a),0.,1.);
   float preserveSkin=smoothstep(.34,.67,skinAlpha);
   if(shirtBandMode==2){
    // The facing has already been drawn beneath the neck. Keep its front
    // copy only where it needs to cover rear hair. Read skin from the active
    // photograph before the junction matte removes part of that photograph.
    float rearHair=mix(rearShoulders.x,rearShoulders.y,step(384.,pixel.x));
    float photoSkin=collarNeckSkin(photo)*smoothstep(.22,.87,photo.a);
    preserveSkin=1.-rearHair*(1.-smoothstep(.17,.56,max(skinAlpha,photoSkin)));
   }
   cloth*=1.-band*preserveSkin;
  }else cloth*=1.-rearCollar*smoothstep(.12,.91,skinAlpha);
  coverage=cloth.a;
 }
 // Isolated skin fragments at a translucent shoulder edge have no opaque
 // neighbours. The rim and the cloth underneath confirm their ownership.
 float fringe=outside*smoothstep(.50,.95,coverage)*(1.-smoothstep(.36,.84,c.a));
 skinOwner=max(skinOwner,fringe*smoothstep(.3,.8,skin(c))*(1.-frontRoot));
 if(wardrobeCollar==2&&outside>0.){
  // The bare-shoulder photograph carries a translucent skin rim beyond
  // the clothed silhouette. Key it by material even when its neighbours
  // are transparent, while retaining the darker loose strands.
  vec2 eligible=max(rearShoulders,vec2(step(.001,exposedNeck.x)));
  float left=eligible.x*(1.-smoothstep(wardrobeRim.x-18.,wardrobeRim.x-3.,pixel.x));
  float right=eligible.y*smoothstep(wardrobeRim.z+3.,wardrobeRim.z+18.,pixel.x);
  vec3 rgb=c.rgb/max(c.a,.00001);
  float skinRim=smoothstep(.26,.40,dot(rgb,luminance))*
   (1.-smoothstep(27.,52.,skinChroma(rgb)));
  float side=max(left,right)*smoothstep(695.,707.,pixel.y);
  float rearAtSide=mix(rearShoulders.x,rearShoulders.y,step(384.,pixel.x));
  if(rearAtSide>0.&&side>0.&&c.a>0.){
   // Match both sides of the old photographic shoulder edge. A sample
   // from the rear hair restores its continuity where skin was removed.
   vec4 above=texture(image,headUV+vec2(0.,14./768.));
   vec4 below=texture(image,headUV-vec2(0.,5./768.));
   float underSkin=smoothstep(.06,.31,max(skin(below),skin(texture(image,headUV-vec2(0.,8./768.)))));
   float overHair=smoothstep(.5,.94,above.a)*(1.-smoothstep(.10,.58,skin(above)));
   float mixedSkin=smoothstep(.075,.17,dot(rgb,luminance))*
    (1.-smoothstep(25.,56.,skinChroma(rgb)));
   float handoff=outside*side*underSkin*overHair*mixedSkin*(1.-smoothstep(.03,.34,coverage));
   c.rgb=mix(c.rgb,above.rgb*(c.a/max(above.a,.00001)),handoff);
   skinOwner*=1.-handoff;
   skinRim*=1.-handoff;
  }
  skinOwner=max(skinOwner,side*skinRim);
 }
 c*=1.-outside*skinOwner*skinSide;
 float rearCollarOwnership=0.;
 if(rearCollarOverHair){
  // The collar is already in the background pass. Replace its overlap
  // with the rear strands in the photo without reducing silhouette alpha.
  vec4 rearFabric=texture(shirtBand,vec2(pixel.x/bodySize.x,1.-pixel.y/bodySize.y));
  float side=step(384.,pixel.x);
  float rearHairSide=mix(rearShoulders.x,rearShoulders.y,side);
  if(rearFabric.a>0.&&rearHairSide>0.){
   // A bright reflection on hair can match the skin key. Confirm it is
   // connected to skin farther inside the neck before retaining it.
   vec2 inward=vec2(mix(1.,-1.,side)/768.,0.);
   vec2 across=vec2(0.,2./768.);
   vec4 inner=texture(image,headUV+3.*inward);
   float innerSkin=collarNeckSkin(inner);
   float connectedSkin=min(innerSkin,min(collarNeckSkin(texture(image,headUV+5.*inward-across)),
    min(collarNeckSkin(texture(image,headUV+5.*inward+across)),collarNeckSkin(texture(image,headUV+14.*inward)))));
   // Require support in adjacent rows so isolated hair highlights cannot
   // punch holes in the facing.
   vec2 nearEdge=headUV+2.*inward;
   float neighbourSkin=max(collarNeckSkin(texture(image,nearEdge-1.5*across)),
    collarNeckSkin(texture(image,nearEdge+1.5*across)));
   float skinSample=collarNeckSkin(c);
   if(side>0.){
    connectedSkin=min(connectedSkin,collarNeckSkin(texture(image,headUV+9.*inward)));
    // Keep the boundary crisp while smoothing one-pixel steps along the neck.
    skinSample=.5*skinSample+.25*(collarNeckSkin(texture(image,headUV-.6*across))+
     collarNeckSkin(texture(image,headUV+.6*across)));
   }
   float photoSkin=smoothstep(.15,.76,skinSample)*smoothstep(.28,.70,min(connectedSkin,neighbourSkin));
   // At fractional coverage, use skin just inside the edge to keep dark
   // hair from bleeding into the antialiasing against the light fabric.
   float outerSkin=collarNeckSkin(texture(image,headUV-mix(2.5,4.,side)*inward));
   if(side>0.&&photoSkin>0.){
    // Round the intersection of the diagonal skin edge and front lapel.
    float lapel=smoothstep(.10,.82,clothAt(pixel+vec2(4.,0.)).a);
    float neckEdge=1.-smoothstep(.20,.70,outerSkin);
    float atJoin=smoothstep(696.,706.,pixel.y)*(1.-smoothstep(719.,731.,pixel.y));
    photoSkin*=1.-.94*lapel*neckEdge*atJoin;
   }
   rearCollarOwnership=rearFabric.a*(1.-photoSkin)*(1.-frontRoot);
   vec3 innerRgb=inner.rgb*c.a/max(inner.a,.00001);
   float darkRim=smoothstep(.019,.13,dot(innerRgb-c.rgb,luminance)/max(c.a,.00001));
   float rim=side*(1.-smoothstep(.20,.67,outerSkin))*darkRim;
   float edge=max(1.-smoothstep(.54,.94,photoSkin),.9*rim)*smoothstep(.42,.79,innerSkin);
   vec3 skinRgb=mix(c.rgb,innerRgb,edge);
   vec3 overlap=mix(rearFabric.rgb*c.a,skinRgb*rearFabric.a,photoSkin);
   c.rgb=mix(c.rgb,overlap+c.rgb*(1.-rearFabric.a),1.-frontRoot);
  }
 }

 // Only the selected sides of the haircut sit behind the shoulders. Use the
 // projected skin coverage so hair outside the body silhouette stays visible.
 float rearSide=rearShoulders.x*(1.-smoothstep(246.,281.,pixel.x))+
  rearShoulders.y*smoothstep(452.,485.,pixel.x);
 float rear=smoothstep(rearJoinY.x,rearJoinY.y,pixel.y)*rearSide;
 float wetTurn=wetNeckTurn();
 if(wetTurn>0.){
  // Keep the photographed wet strands above the shoulder until the
  // two silhouettes begin to run in the same direction.
  float right=smoothstep(463.,479.,pixel.x)*(1.-smoothstep(522.,545.,pixel.x));
  rear=mix(rear,smoothstep(rearJoinY.x+8.,rearJoinY.y+4.,pixel.y)*rearSide,right*wetTurn);
 }
 // Finish the handoff only at the shoulder, where the underlying skin
 // matte can cover the trailing hair completely.
 float shoulderJoin=junctionPatch(pixel,leftRearShoulderJoin,.62)*rearShoulders.x*
  (1.-smoothstep(.01,.08,coverage));
 rear=max(rear,shoulderJoin);
 float ownership;vec3 replace;
 if(advanced&&skinUnmix&&hasSkinGuide){
  vec4 g=texture(skinGuide,h);float skinPart=f.b*g.a*matchSkin(h,c),back=(1.-f.b)*step(.9,f.a);
  ownership=clamp(skinPart+back,0.,1.);replace=c.rgb*back+g.rgb/max(g.a,.00001)*c.a*skinPart;
 }else{ownership=clamp(advanced?((1.-f.b)*step(.9,f.a)+f.b*f.g*confidence):(1.-frontHair),0.,1.);replace=c.rgb*ownership;}
 if(coverage>0.&&dot(rearShoulders,vec2(1.))>0.&&pixel.y>680.){
  // The collar can cover skin photographed in deep shadow next to a front
  // lock. Trust the opaque skin guide there, while retaining dark strands.
  vec4 guide=texture(skinGuide,h);
  vec3 actual=c.rgb/max(c.a,.00001);
  vec2 chroma=actual.rg/max(.01,dot(actual,vec3(1.)));
  vec2 expected=guide.rg/max(.01,dot(guide.rgb,vec3(1.)));
  float shadowSkin=smoothstep(.10,.21,dot(actual,vec3(.2126,.7152,.0722)))*
   (1.-smoothstep(.045,.12,length(chroma-expected)))*step(.995,guide.a)*f.g*smoothstep(680.,704.,pixel.y);
  replace=mix(replace,c.rgb,shadowSkin);
  ownership=mix(ownership,1.,shadowSkin);
 }
 if(exposedNeck.x>0.&&coverage>0.){
  // The old skin guide ends at the original hairstyle. A collar also
  // covers skin newly exposed by the active portrait.
  float visibleSkin=exposedSideAt(pixel)*skin(c)*smoothstep(642.,658.,pixel.y);
  ownership=mix(ownership,1.,visibleSkin);
  replace=mix(replace,c.rgb,visibleSkin);
 }
 if(coverage>0.&&skinCoverage>ownership){
  ownership=skinCoverage;
  replace=c.rgb*ownership;
 }
 if(wardrobeCoverage&&coverage>0.&&pixel.y>=640.){
  // Alternate portraits can reveal skin where the native chart had hair.
  // The garment covers that skin while the separate foreground lock remains above it.
  float rearAtRim=outside*mix(rearShoulders.x,rearShoulders.y,step(384.,pixel.x));
  // Across the neck itself, a deep skin shadow must not erase the knit
  // edge. Feather out before reaching the foreground hair at either side.
  float neckInterior=smoothstep(22.,44.,pixel.x-wardrobeRim.x)*
   smoothstep(22.,44.,wardrobeRim.z-pixel.x);
  if(wardrobeCollar==2){
   // On the fitted roll, fabric owns the neck to the side seam.
   // Front locks still composite above the garment.
   float wrapped=smoothstep(-9.,10.,pixel.x-wardrobeRim.x)*
     smoothstep(-9.,10.,wardrobeRim.z-pixel.x);
   if(hasFrontLocks){
    float leftRoot=garmentFrontRim.x>0.?270.:251.;
    float leftLock=(1.-rearShoulders.x)*(1.-smoothstep(leftRoot,leftRoot+20.,pixel.x));
    float rightLock=(1.-rearShoulders.y)*smoothstep(484.,504.,pixel.x);
    float foreground=max(leftLock,rightLock)*(1.-smoothstep(.12,.72,skinOwner));
    neckInterior*=1.-foreground;
    wrapped*=1.-foreground;
   }
   neckInterior=max(neckInterior,wrapped);
  }
  ownership=max(skinOwner,max(rearAtRim,wardrobeCollar==0?0.:neckInterior)*(1.-frontRoot));
  replace=c.rgb*ownership;
 }
 // Only the visible neck or the uncovered hair can receive shoulder skin.
 // The facing already owns its pixels in the head photograph.
 rear*=(1.-frontRoot)*(1.-photoRim)*(1.-rearCollarOwnership);
 // Keep the photographic hair boundary on the right side until the
 // shoulder actually meets the lock below it.
 if(neckTurnLateral.w<0.)rear*=1.-outline;
 if(rear>0.){
  vec4 shoulder=texture(shoulderSkin,shoulderUV(pixel));
  // Skin is already drawn below this pass. Exchange the overlapping
  // colour without changing the head alpha.
  c.rgb=mix(c.rgb,c.rgb*(1.-shoulder.a)+shoulder.rgb*c.a,rear);
 }
 if(coverage>0.&&rearSide>0.){
  // A raised collar can cross the rear lock above the bare shoulder.
  float coveredRear=(shirtBandMode>0?1.:smoothstep(655.,682.,pixel.y))*rearSide;
  replace=mix(replace,c.rgb,coveredRear);
  ownership=mix(ownership,1.,coveredRear);
 }
 if(coverage>0.){
  // On the sides with no foreground lock, the authored garment rim can
  // cover new skin outside the original portrait's separation guide.
  float shoulderCover=garmentShoulders.x*(1.-smoothstep(277.,295.,pixel.x))+
   garmentShoulders.y*smoothstep(425.,444.,pixel.x);
  shoulderCover=max(shoulderCover,fittedCloth);
  replace=mix(replace,c.rgb,shoulderCover);
  ownership=mix(ownership,1.,shoulderCover);
  ownership*=skinSide*(1.-foregroundOverlap);
  replace*=skinSide*(1.-foregroundOverlap);
  if(coverCollarSkin&&pixel.y>=640.){
   // Use the active photo at the edge of the collar. The original skin
   // guide can describe a different haircut there.
   float coveredSkin=smoothstep(.24,.68,skin(c));
   ownership=mix(ownership,1.,coveredSkin);
   replace=mix(replace,c.rgb,coveredSkin);
  }
 }
 if(coverCollarRearHair&&coverage>0.){
  // The front cloth covers the same photographed rear hair as the lining.
  float rearHairSide=mix(rearShoulders.x,rearShoulders.y,step(384.,pixel.x));
  float cover=rearHairSide*(1.-frontRoot);
  ownership=mix(ownership,1.,cover);
  replace=mix(replace,c.rgb,cover);
 }
 // Keep the original skin under a partially covered garment, and replace its
 // contribution exactly once. Compositing this head over an already blended
 // garment would square cloth alpha (50% fabric became only 25% visible).
 garmentVisibility=1.-c.a+c.a*ownership;
 float alpha=c.a*(1.-cloth.a*ownership);
 vec4 retained=vec4(clamp(c.rgb-cloth.a*replace,vec3(0.),vec3(alpha)),alpha);
 retained.rgb=clamp(retained.rgb+alpha*photoToneDelta,vec3(0.),vec3(alpha));
 retained.rgb+=shoulderRimToneDelta(retained,pixel,coverage);
 vec4 native=retained+cloth*garmentVisibility;
 if(!hasFrontLocks||pixel.y<=frontLockJoin.x)return native;
 // Keep native strands where the separate lock is thin over the bright shirt.
 float takeover=lockOwnership(pixel,lock.a)*mix(1.,smoothstep(.22,.82,lock.a),foregroundOverlap);
 vec4 beneath=vec4(replace,c.a*ownership);
 vec4 surface=cloth+beneath*(1.-cloth.a);
 garmentVisibility=mix(garmentVisibility,(1.-beneath.a)*(1.-lock.a),takeover);
 return mix(native,lock+surface*(1.-lock.a),takeover);
}
float oval(vec2 p,vec2 center,vec2 axis,vec2 radius){vec2 d=p-center,v=vec2(-axis.y,axis.x),q=vec2(dot(d,axis),dot(d,v))/radius;return exp(-dot(q,q)/shadowSoftness);}
${PHOTO_JEWEL_MATTE_GLSL}
vec4 necklacePhotoHair(vec2 p,float region,inout vec4 metal){
 float area=!jewelNeckHairMasked&&p.y>=materialRect.y?1.:region;
 if(area<=0.)return vec4(0.);
 vec2 native=headPhotoPoint(nativeNeckPoint(p));
 vec2 photoUV=vec2(native.x/768.,1.-native.y/768.);
 if(wardrobeCollar==0&&max(rearReach.x,rearReach.y)>0.&&region>.40){
  // The reconstructed rear lock can extend past the original photograph.
  // The authored hair mask still occludes metal outside the posed skin.
  float skinSupport=texture(shoulderSkin,shoulderUV(p)).a;
  metal*=1.-smoothstep(.40,.85,region)*(1.-smoothstep(.24,.70,skinSupport));
 }
 return photoNeckHair(photoUV,area,region);
}
float rearMaterial(vec4 strand){
 float light=dot(strand.rgb,luminance)/max(strand.a,.00001);
 return (1.-skin(strand))*(1.-smoothstep(.28,.44,light));
}
vec4 braidPhoto(vec2 source){
 vec4 strand=texture(image,source);
 vec3 rgb=strand.rgb/max(.001,strand.a);
 // The photographed lower edge contains a narrow band of warm skin.
 // Recover its colour from the braid just above while retaining its alpha.
 float warm=smoothstep(.016,.052,rgb.r-rgb.b)*smoothstep(.09,.17,dot(rgb,luminance));
 if(warm>0.){
  vec4 donor=texture(image,source+vec2(3.,9.)/768.);
  vec3 hair=donor.rgb/max(.001,donor.a);
  float support=smoothstep(.42,.92,donor.a)*(1.-smoothstep(.14,.26,dot(hair,luminance)));
  strand.rgb=mix(strand.rgb,hair*strand.a,warm*support);
 }
 return strand;
}
vec4 rearUnderlap(vec2 p){
 float reach=p.x<384.?rearReach.x:rearReach.y;
 float start=p.x<384.?rearStart.x:rearStart.y;
 if(keepPhotoNeckRim&&wardrobeCollar==0&&p.x>384.&&reach<=0.){
  // Continue the bun a few pixels where the old shoulder concealed it.
  // Only draw the donor next to the new shoulder edge and behind the skin.
  float side=p.x-exposedNeck.x;
  float window=smoothstep(111.,125.,side)*(1.-smoothstep(145.,159.,side))*
   smoothstep(690.,703.,p.y)*(1.-smoothstep(722.,734.,p.y));
  if(window<=0.)return vec4(0.);
  float contact=smoothstep(.35,.90,texture(shoulderSkin,shoulderUV(p+vec2(0.,8.))).a);
  if(contact<=0.)return vec4(0.);
  vec2 donor=headPhotoPoint(nativeNeckPoint(p-vec2(.7,7.)));
  vec4 strand=texture(image,vec2(donor.x/768.,1.-donor.y/768.));
  float light=dot(strand.rgb,luminance)/max(.00001,strand.a);
  return strand*window*contact*(1.-smoothstep(.26,.40,light));
 }
 bool hasHandoff=bareShoulderHandoff.y>bareShoulderHandoff.x;
 float firstRow=hasHandoff?bareShoulderHandoff.z-8.:min(675.,start-4.);
 if(reach<=0.||p.y<firstRow||p.y>=768.+reach)return vec4(0.);
 if(rearShoulderUnderlap&&wardrobeCollar==0&&hasHandoff){
  vec2 chart=v03HairChart(headPhotoPoint(nativeNeckPoint(p)));
  bool left=chart.x<384.;
  float side=left?1.-smoothstep(251.,267.,chart.x):smoothstep(482.,499.,chart.x);
  float edge=v03ShoulderEdge(chart.x);
  float lead=v03ShoulderLead(chart.x);
  float depth=max(0.,chart.y-edge+22.+lead);
  // Stretch the photographed strands continuously across the old cut,
  // sampling above it in the direction that the hair falls.
  float x=left?min(chart.x+.40*depth,249.):max(chart.x-.40*depth,522.);
  float y=min(chart.y-.87*depth,v03ShoulderEdge(x)-9.-lead);
  if(left&&chart.x<216.&&v03TiltedShoulder()){
   // Stay inside the same lock when its tip approaches the old skin line.
   float reserve=smoothstep(151.,177.,chart.x)*(1.-smoothstep(190.,216.,chart.x))*
    smoothstep(edge-29.,edge-12.,chart.y);
   x+=8.*reserve;
   y-=14.*reserve;
  }
  vec4 strand=texture(image,vec2(x,768.-y-v03ShoulderOffset(x))/768.);
  return strand*rearMaterial(strand)*side*smoothstep(edge-26.-lead,edge-15.-lead,chart.y);
 }
 if(rearShoulderUnderlap&&wardrobeCollar==0){
  // A narrower shoulder exposes the old diagonal cut in the rear hair.
  // Extend from the interior of that side's real strands, behind the skin.
  bool left=p.x<384.;
  float y=smoothstep(646.,792.,p.y);
  float edge=left?smoothstep(mix(102.,56.,y),mix(126.,79.,y),p.x):
                  1.-smoothstep(mix(657.,714.,y),mix(679.,738.,y),p.x);
  float inside=left?1.-smoothstep(247.,272.,p.x):smoothstep(487.,517.,p.x);
  // Fill the narrow openings above the cloth without covering the lapel.
  float corner=left?smoothstep(231.,238.,p.x)*(1.-smoothstep(245.,251.,p.x)):
                    smoothstep(515.,522.,p.x)*(1.-smoothstep(526.,533.,p.x));
  float row=smoothstep(693.,700.,p.y)*(1.-smoothstep(710.,720.,p.y));
  float shoulder=corner*row*smoothstep(.12,.83,clothAt(p+vec2(0.,16.)).a);
  float x=left?clamp(p.x+29.,111.,242.):clamp(p.x-27.,523.,663.);
  float height=clamp(p.y-63.,607.,718.);
  vec2 donor=headPhotoPoint(nativeNeckPoint(vec2(x,height)));
  vec4 strand=texture(image,vec2(donor.x/768.,1.-donor.y/768.));
  return strand*rearMaterial(strand)*edge*inside*shoulder*smoothstep(640.,666.,p.y);
 }
 float side=rearShoulders.x*(1.-smoothstep(235.,267.,p.x))+
  rearShoulders.y*smoothstep(484.,521.,p.x);
 bool napeUnderlap=hasHandoff&&bareNapeMatch.z>0.&&p.x<384.;
 if(napeUnderlap){
  float lower=1.-smoothstep(bareShoulderHandoff.w+reach,bareShoulderHandoff.w+reach+8.,p.y);
  float inner=1.-smoothstep(bareNapeMatch.x-7.,bareNapeMatch.x+16.,p.x);
  side=max(side,lower*inner);
 }
 if(side<=0.)return vec4(0.);
 vec4 underlap=vec4(0.);
 bool shortRight=p.x>480.&&start<738.;
 if(p.y>=start-(shortRight?4.:0.)){
  // Continue the lower photographic strands under the moving shoulder. The
  // body is drawn after this pass and occludes the extension at its contour.
  float flow=p.x<384.?rearFlow.x:rearFlow.y;
  float y=start+(p.y-start)*29./(30.+reach),x=p.x;
  if(flow>=0.){
   // Carry the direction of the strands across the bottom of the head chart.
   float anchor=start+8.;
   y=min(p.y,anchor)+max(0.,p.y-anchor)*13./(22.+reach);
   x-=sign(p.x-384.)*flow*(p.y-y);
  }
  vec2 source=vec2(x,768.-y)/768.;
  vec4 strand=shortRight?braidPhoto(source):texture(image,source);
  float light=dot(strand.rgb,luminance)/max(strand.a,.00001);
  float material=flow>=0.?1.-smoothstep(.22,.42,light):rearMaterial(strand);
  underlap=strand*material*smoothstep(start,start+15.,p.y)*
   (1.-smoothstep(start+20.+reach,start+30.+reach,p.y));
  if(shortRight){
   // Retain the photographed outer contour while bringing the inner
   // braid into contact with the actual shoulder matte.
   float contact=texture(shoulderSkin,shoulderUV(p-vec2(28.,0.))).a;
   float inner=smoothstep(.16,.78,contact)*smoothstep(start-4.,start+10.,p.y);
   vec4 fill=braidPhoto(vec2(x+19.,768.-min(y,start+14.))/768.);
   vec3 rgb=fill.rgb/max(.001,fill.a);
   float dark=1.-smoothstep(.16,.30,dot(rgb,luminance));
   float warmSkin=smoothstep(.06,.10,rgb.r-rgb.b)*smoothstep(.17,.27,rgb.r);
   underlap+=fill*dark*(1.-warmSkin)*inner*(1.-underlap.a);
  }
 }
 float looseRoll=rearShoulderUnderlap&&wardrobeCollar==2?
  (1.-smoothstep(222.,242.,p.x))*smoothstep(667.,688.,p.y):0.;
 if(wardrobeCoverage&&(wardrobeCollar==0||p.y>=730.||looseRoll>0.)){
  // The clothed shoulder can sit just below the original skin silhouette.
  // Close only the narrow opening along the cloth, with hair from above it.
  float reach=mix(14.,35.,looseRoll);
  float edge=clothAt(p+vec2(0.,reach)).a*(1.-clothAt(p).a);
  if(wardrobeCollar!=0&&p.y<730.)edge*=looseRoll;
  if(edge>0.){
   vec2 donor=headPhotoPoint(nativeNeckPoint(p-vec2(0.,reach+6.)));
   vec4 strand=texture(image,vec2(donor.x/768.,1.-donor.y/768.));
   strand*=rearMaterial(strand)*edge;
   underlap+=strand*(1.-underlap.a);
  }
 }
 if(hasHandoff){
  // Carry the photographed nape below the skin handoff, behind the neck.
  // The torso drawn over it determines where the strand ends.
  float lead=smoothstep(bareShoulderHandoff.z,bareShoulderHandoff.w,p.y);
  float fadeStart=bareShoulderHandoff.w+(napeUnderlap?.52:.28)*reach;
  float fadeEnd=bareShoulderHandoff.w+(napeUnderlap?1.14:1.)*reach;
  float fade=1.-smoothstep(fadeStart,fadeEnd,p.y);
  float napeCover=napeUnderlap?smoothstep(bareShoulderHandoff.z-5.,bareShoulderHandoff.z+20.,p.y):lead;
  float horizontal=napeUnderlap?mix(10.,6.,smoothstep(678.,704.,p.y))*napeCover:6.*lead;
  vec2 donor=headPhotoPoint(nativeNeckPoint(p-vec2(horizontal,reach*lead)));
  vec4 strand=texture(image,vec2(donor.x/768.,1.-donor.y/768.));
  underlap+=strand*rearMaterial(strand)*napeCover*fade*(1.-underlap.a);
 }
 return underlap*side;
}
float rightSkinEdge(float row,bool photographed){
 float low=476.,high=600.;
 for(int i=0;i<8;i++){
  float x=.5*(low+high);
  vec2 p=vec2(x,row);
  bool skin;
  if(photographed){
   vec4 photo=posedNeckPhoto(p);
   skin=photo.a>.65&&photo.r>.30*photo.a;
  }else skin=texture(shoulderSkin,shoulderUV(p)).a>.5;
  if(skin)low=x;
  else high=x;
 }
 return .5*(low+high);
}
float looseHairShoulderEdge(float rim,float row){
 float outer=rim-28.,inner=rim+24.;
 if(texture(shoulderSkin,shoulderUV(vec2(outer,row))).a>=.5||
    texture(shoulderSkin,shoulderUV(vec2(inner,row))).a<=.5)return rim;
 for(int i=0;i<7;i++){
  float x=.5*(outer+inner);
  if(texture(shoulderSkin,shoulderUV(vec2(x,row))).a>.5)inner=x;
  else outer=x;
 }
 return .5*(outer+inner);
}
float rightPhotoNeckRim(float row,float threshold){
 float curve=max(0.,row-646.);
 float anchor=496.+.013*curve*curve+.55*neckTurnLateral.w;
 float inner=anchor-22.,outer=anchor+18.;
 float skinLight=dot(posedNeckPhoto(vec2(inner,row)).rgb,luminance);
 float hairLight=dot(posedNeckPhoto(vec2(outer,row)).rgb,luminance);
 if(skinLight-hairLight<.055)return anchor;
 float level=mix(hairLight,skinLight,threshold);
 for(int i=0;i<8;i++){
  float x=.5*(inner+outer);
  if(dot(posedNeckPhoto(vec2(x,row)).rgb,luminance)>level)inner=x;
  else outer=x;
 }
 return .5*(inner+outer);
}
float looseHairRightRim(float y,float turn){
 float t=(y-690.)/40.;
 float curve=510.90+t*(26.91+t*(16.44+1.68*t));
 float away=1.-min(abs(turn)/12.55,1.);
 return curve+mix(away*(.19*(y-670.)-3.),neckTurnLateral.x-495.62,1.-smoothstep(651.,686.,y));
}
vec4 rightNeckRim(vec2 pixel,vec4 current){
 if(rightNeckRimMode==0||pixel.x<455.||pixel.x>553.||pixel.y<=621.||pixel.y>=716.)return current;
 float y=pixel.y;
 if(rightNeckRimMode==1||rightNeckRimMode==3){
  // Restore light within the shadowed skin, keeping the hair and matte.
  float arc=max(0.,y-646.);
  float rim=492.+.075*arc+.012*arc*arc+.56*neckTurnLateral.w;
  float inward=rim-pixel.x;
  float band=smoothstep(-2.,2.5,inward)*(1.-smoothstep(15.,34.,inward))*
   smoothstep(621.,645.,y)*(1.-smoothstep(670.,703.,y));
  if(band<=0.||current.a<.1)return current;
  vec4 donor=softNeckPhoto(pixel-vec2(19.,0.));
  vec3 rgb=current.rgb/current.a,skin=donor.rgb/max(.001,donor.a);
  float light=dot(rgb,luminance),reference=dot(skin,luminance);
  float chroma=rgb.r-rgb.b;
  float warm=smoothstep(.115,.238,chroma/max(.01,dot(rgb,vec3(1.))))*smoothstep(.024,.074,chroma);
  float wetTurn=wetNeckTurn();
  if(wetTurn>0.&&y>648.){
   vec4 photo=posedNeckPhoto(pixel);
   // Skin transferred by the shoulder can otherwise turn a few mixed
   // strand pixels into a bright point when the rim is relit.
   float photoSkin=smoothstep(.033,.097,(photo.r-photo.b)/max(.001,photo.a));
   warm*=mix(1.,photoSkin,smoothstep(648.,656.,y)*wetTurn);
  }
  float lift=min(max(0.,reference-light-.035),1.95*light)*band*warm*smoothstep(.83,.99,donor.a);
  current.rgb=min(vec3(current.a),current.rgb+current.a*skin*(lift/max(.01,reference)));
  return current;
 }
 if(y<=640.)return current;
 vec4 facing=texture(shirtBand,vec2(pixel.x/bodySize.x,1.-y/bodySize.y));
 float contact=smoothstep(.48,.94,facing.a)*smoothstep(640.,650.,y)*(1.-smoothstep(702.,716.,y));
 if(contact<=0.)return current;
 // Give the visible neck and the lining a single shared edge. The braid
 // leaves the photograph lower down, where the shoulder owns the skin.
 float rim=rightPhotoNeckRim(y,.43)-5.*smoothstep(677.,703.,y);
 if(rearShoulderUnderlap){
  float turn=neckTurnLateral.w;
  rim=mix(rim,looseHairRightRim(y,turn),smoothstep(4.,10.,turn));
 }
 float distance=rim-pixel.x;
 float band=1.-smoothstep(6.,16.,abs(distance));
 if(band<=0.)return current;
 vec2 samplePoint=vec2(min(pixel.x,rim-5.)-6.*(1.-smoothstep(2.,12.,distance)),y);
 vec4 skin=posedNeckPhoto(samplePoint);
 vec4 plate=texture(shoulderSkin,shoulderUV(samplePoint));
 skin=mix(skin,plate,smoothstep(674.,704.,y)*smoothstep(.83,.99,plate.a));
 vec4 joined=mix(facing,skin,smoothstep(-.85,1.15,distance));
 float cover=max(current.a,joined.a);
 return mix(current,vec4(joined.rgb*(cover/max(.001,joined.a)),cover),
  contact*band*smoothstep(.75,.98,skin.a));
}
vec4 rightShirtHandoff(vec2 pixel,vec4 current){
 float y=pixel.y;
 if(rightNeckHandoffWeight<=0.||pixel.x<503.||pixel.x>543.||y<=686.||y>=724.)return current;
 // Follow the end of the projected facing where it disappears into the
 // lapel. The skin plate owns the opening below this point.
 float inner=507.,outer=551.;
 float row=1.-y/bodySize.y;
 if(texture(shirtBand,vec2(inner/bodySize.x,row)).a<.65)return current;
 for(int i=0;i<8;i++){
  float x=.5*(inner+outer);
  if(texture(shirtBand,vec2(x/bodySize.x,row)).a>.5)inner=x;
  else outer=x;
 }
 float rim=.5*(inner+outer)+.9;
 float inward=rim-pixel.x;
 float start=rearShoulderUnderlap?smoothstep(692.,698.,y):smoothstep(686.,700.,y);
 float width=rearShoulderUnderlap?9.:6.;
 float band=(1.-smoothstep(width,15.,abs(inward)))*
  start*(1.-smoothstep(710.,724.,y))*rightNeckHandoffWeight;
 float underFacing=0.;
 if(rearShoulderUnderlap){
  float opening=inward-.90*max(0.,698.-y);
  underFacing=smoothstep(.2,2.,opening)*(1.-smoothstep(11.,18.,opening))*
   smoothstep(691.,694.,y)*(1.-smoothstep(698.,702.,y))*rightNeckHandoffWeight;
 }
 if(max(band,underFacing)<=0.)return current;
 float inset=max(0.,13.-.80*inward);
 vec2 skinPoint=pixel-vec2(inset,0.);
 vec4 skin=texture(shoulderSkin,shoulderUV(skinPoint));
 vec4 plate=texture(shoulderSkin,shoulderUV(pixel));
 skin=mix(skin,plate,smoothstep(.80,.99,plate.a));
 if(rearShoulderUnderlap){
  // The lower corner of the facing meets the photograph before the
  // projected shoulder has complete coverage at this angle.
  vec4 photo=posedNeckPhoto(skinPoint-vec2(3.,0.));
  skin=mix(photo,skin,smoothstep(.73,.98,skin.a)*smoothstep(693.,703.,y));
 }
 vec4 lapel=clothAt(vec2(max(pixel.x,rim+1.4),y));
 float mixWeight=band*smoothstep(.72,.98,skin.a)*smoothstep(.83,.98,lapel.a);
 vec4 joined=mix(lapel,skin,smoothstep(-1.,1.1,inward));
 float cover=max(current.a,joined.a);
 vec4 result=mix(current,vec4(joined.rgb*(cover/max(.001,joined.a)),cover),mixWeight);
 if(underFacing>0.){
  // Restore the strip of skin below the angled facing while retaining
  // the continuous contact shadow where the fabric actually meets it.
  vec2 source=pixel-vec2(12.,0.);
  vec4 interior=texture(shoulderSkin,shoulderUV(source));
  interior=mix(softNeckPhoto(source),interior,smoothstep(.72,.98,interior.a));
  vec3 skinRGB=interior.rgb/max(.001,interior.a);
  float deficit=dot(skinRGB-result.rgb/max(.001,result.a),luminance);
  float restore=underFacing*smoothstep(.007,.039,deficit)*smoothstep(.80,.98,interior.a);
  result.rgb=mix(result.rgb,skinRGB*result.a,restore);
 }
 return result;
}
vec4 wetNeckHandoff(vec2 pixel,vec4 current){
 float y=pixel.y;
 float turn=wetNeckTurn();
 if(turn<=0.||pixel.x<461.||pixel.x>551.||y<=642.||y>=706.)return current;
 // Join the photographed neck and the projected shoulder with their
 // respective tangents, so the handoff cannot form a step in the flank.
 float top=647.,bottom=701.,length=bottom-top;
 float photoAbove=rightPhotoNeckRim(top-4.,.37),photoBelow=rightPhotoNeckRim(top+4.,.37);
 float start=.5*(photoAbove+photoBelow);
 float end=rightSkinEdge(bottom,false);
 float rise=(end-start)/length;
 if(rise<.25||rise>1.15)return current;
 float enter=clamp((photoBelow-photoAbove)*.125,-.10,.21);
 float leave=clamp((rightSkinEdge(bottom+4.,false)-rightSkinEdge(bottom-4.,false))*.125,
  rise,2.4*rise);
 float t=clamp((y-top)/length,0.,1.);
 float rim=mix(start,end,t*t*(3.-2.*t))+length*t*(1.-t)*(enter*(1.-t)-leave*t);
 rim+=min(0.,y-top)*enter+max(0.,y-bottom)*leave;
 float inward=rim-pixel.x;
 float band=(1.-smoothstep(5.,13.,inward))*
  (1.-smoothstep(13.,22.,-inward))*smoothstep(642.,654.,y)*(1.-smoothstep(695.,706.,y))*turn;
 if(band<=0.)return current;
 vec2 skinPoint=pixel-vec2(max(0.,13.-.75*inward),0.);
 vec4 skin=softNeckPhoto(skinPoint);
 vec4 plate=texture(shoulderSkin,shoulderUV(skinPoint));
 skin=mix(skin,plate,smoothstep(665.,699.,y)*smoothstep(.80,.99,plate.a));
 vec4 strand=posedNeckPhoto(vec2(max(pixel.x,rim+2.7),min(y,696.)));
 float support=smoothstep(.84,.99,min(skin.a,strand.a));
 // Keep one narrow skin-to-hair transition throughout the overlap.
 vec3 joined=mix(strand.rgb/max(.001,strand.a),skin.rgb/max(.001,skin.a),
  smoothstep(-1.15,.95,inward));
 current.rgb=mix(current.rgb,joined*current.a,band*support);
 return current;
}
vec4 headAt(vec2 pixel,out float garmentVisibility){
 vec4 native=nativeHeadAt(pixel,garmentVisibility);
 // The donor and the seam both use the original photographic lighting.
 vec4 result=extendUpperNeck(pixel,native,clothAt(pixel).a);
 result=rightNeckRim(pixel,result);
 if(rightNeckRimMode==3)result=wetNeckHandoff(pixel,result);
 if(rightNeckRimMode==4)result=rightShirtHandoff(pixel,result);
 if(rearStart.y>=640.&&rearStart.y<738.&&pixel.x>480.&&pixel.x<590.){
  float y=pixel.y-rearStart.y;
  float join=smoothstep(1.,10.,y)*(1.-smoothstep(55.,63.,y));
  if(join>0.){
   // Meet the shoulder below its bend. The slope must grow through the
   // join as it does on the photograph, without an inward hook.
   float fromRow=rearStart.y+7.,toRow=rearStart.y+60.;
   float from=rightSkinEdge(fromRow,true),to=rightSkinEdge(toRow,false);
   float length=toRow-fromRow,t=clamp((pixel.y-fromRow)/length,0.,1.);
   float slope=max(.05,(to-from)/length);
   float leave=max(slope,(rightSkinEdge(toRow+4.,false)-rightSkinEdge(toRow-4.,false))*.125);
   float photoSlope=(rightSkinEdge(fromRow+4.,true)-rightSkinEdge(fromRow-4.,true))*.125;
   float enter=clamp(photoSlope,0.,max(0.,(8.*slope-leave)/7.));
   float power=clamp((leave-enter)/max(.01,slope-enter),1.,8.);
   float rim=from+length*(enter*t+(slope-enter)*pow(t,power));
   rim+=min(0.,pixel.y-fromRow)*enter;
   float shoulderEdge=rightSkinEdge(pixel.y,false);
   float reserve=clamp(rim-shoulderEdge,0.,27.);
   vec2 skinPoint=pixel-vec2(reserve,0.);
   // The old shoulder matte contains a dark rim even in some opaque
   // pixels. Antialias the new edge and read the colour farther in.
   float inset=6.*smoothstep(-11.,-3.,skinPoint.x-shoulderEdge);
   vec4 donor=texture(shoulderSkin,shoulderUV(skinPoint-vec2(inset,0.)));
   float cover=(1.-smoothstep(-1.,1.,pixel.x-rim))*smoothstep(.60,.95,donor.a);
   vec4 skin=vec4(donor.rgb*(cover/max(.001,donor.a)),cover);
   float overlap=1.-smoothstep(6.,12.,shoulderEdge-pixel.x);
   result=mix(result,skin+result*(1.-skin.a),join*overlap);
  }
 }
 if(!hasGarment||!rearShoulderUnderlap||bareShoulderHandoff.y<=bareShoulderHandoff.x||wardrobeCoverage)return result;
 float turn=neckTurnLateral.w;
 bool left=turn<0.;
 float y=pixel.y-v03ShoulderOffset(pixel.x);
 float row=left?smoothstep(632.,654.,y)*(1.-smoothstep(725.,744.,y)):
  smoothstep(624.,641.,y)*(1.-smoothstep(687.,704.,y));
 float weight=row*smoothstep(4.,10.,abs(turn));
 if(weight<=0.)return result;
 // Smooth the exposed neck flank through the handoff to the shoulder.
 // The curves follow the measured silhouette at the two yaw limits.
 float spread=max(0.,y-680.);
 float rim=looseHairRightRim(y,turn);
 if(left){
  float away=1.-min(abs(turn)/12.55,1.);
  rim=257.5-.095*(y-650.)-.013*spread*spread+
   mix(-5.*away,neckTurnLateral.x-268.56,1.-smoothstep(651.,686.,y));
 }
 if(left&&y>678.&&abs(pixel.x-rim)<48.){
  // Use the actual projected shoulder as it emerges below the photographed
  // neck. Round the intersection of the two silhouettes.
  rim=mix(rim,looseHairShoulderEdge(rim,pixel.y),smoothstep(679.,712.,y));
 }
 float side=left?1.:-1.;
 float inward=side*(pixel.x-rim);
 float upperSkin=1.-smoothstep(669.,693.,y);
 weight*=inward<0.?1.-smoothstep(5.,13.,-inward):
  1.-smoothstep(left?13.:mix(3.,10.,upperSkin),left?24.:mix(12.,22.,upperSkin),inward);
 if(left&&weight>0.&&!v03TiltedShoulder()){
  // At level yaw, retain the photographed edge wherever the underlying
  // shoulder and rear strands already close the join.
  float open=(1.-result.a)*(1.-texture(shoulderSkin,shoulderUV(pixel)).a);
  if(open>.02)open*=1.-rearUnderlap(pixel).a;
  weight*=smoothstep(.02,.26,open);
 }
 if(weight>0.){
  float skinAlpha=smoothstep(-.9,1.,inward);
  float unused;
  float inset=left?16.:mix(9.,15.,upperSkin);
  vec2 skinPoint=pixel+vec2(side*max(0.,inset-.68*inward),0.);
  vec4 skinDonor=nativeHeadAt(skinPoint,unused);
  skinDonor+=posedNeckPhoto(skinPoint)*(1.-skinDonor.a);
  if(left&&y>682.){
   vec4 shoulder=texture(shoulderSkin,shoulderUV(skinPoint));
   skinDonor=mix(skinDonor,shoulder,smoothstep(682.,709.,y)*smoothstep(.78,.98,shoulder.a));
   // The replacement rim may cross the wider body at intermediate angles.
   // Once the shoulder owns a pixel, keep the hair donor behind it.
   vec4 here=texture(shoulderSkin,shoulderUV(pixel));
   float owns=smoothstep(687.,707.,y)*smoothstep(.48,.98,here.a);
   skinAlpha=max(skinAlpha,owns);
   skinDonor=mix(skinDonor,here,owns);
  }
  vec2 hair=v03HairChart(headPhotoPoint(nativeNeckPoint(pixel+vec2(-side*max(0.,10.+inward),-9.))));
  hair.x=left?min(hair.x,243.):max(hair.x,521.);
  hair.y=min(hair.y,v03ShoulderEdge(hair.x)-(left?24.:27.));
  vec4 strand=texture(image,vec2(hair.x,768.-hair.y-v03ShoulderOffset(hair.x))/768.);
  result=mix(result,mix(strand,skinDonor,skinAlpha),weight);
 }
 if(left){
  if(wardrobeCollar==0&&pixel.y>640.&&abs(pixel.x-rim)<26.){
   float anchor=clamp(neckTurnLateral.x-268.56,252.,267.);
   float offset=v03ShoulderOffset(anchor),row=pixel.y-offset;
   // As the rear lock tilts away, let its existing projected join take over.
   float tilt=max(abs(v03ShoulderRows.x),abs(v03ShoulderRows.z));
   float handoff=smoothstep(642.,649.,row)*(1.-smoothstep(673.,683.,row))*
    smoothstep(640.,646.,pixel.y)*smoothstep(4.,6.,abs(turn))*(1.-smoothstep(.6,3.2,tilt));
   if(handoff>0.){
    // Join the photo to the shoulder with a monotone edge. Sample each
    // material inside its own side so the old mixed edge cannot reappear.
    float topRow=646.+offset,bottomRow=678.+offset;
    float top=photographedNeckEdge(anchor,topRow,-1.,8);
    float bottom=looseHairShoulderEdge(anchor,bottomRow);
    float slope=max(.03,(top-bottom)/32.);
    float photoSlope=(photographedNeckEdge(anchor,topRow-4.,-1.,8)-
      photographedNeckEdge(anchor,topRow+4.,-1.,8))*.125;
    float shoulderSlope=(looseHairShoulderEdge(anchor,bottomRow-4.)-
      looseHairShoulderEdge(anchor,bottomRow+4.))*.125;
    float leave=clamp(shoulderSlope,slope,3.*slope);
    float enter=clamp(photoSlope,.45*slope,min(.95*slope,(6.*slope-leave)/5.));
    float power=clamp((leave-enter)/max(.01,slope-enter),1.,6.);
    float t=clamp((pixel.y-topRow)/32.,0.,1.);
    float edge=top-32.*(enter*t+(slope-enter)*pow(t,power))-
     min(0.,pixel.y-topRow)*enter-max(0.,pixel.y-bottomRow)*leave;
    float distance=pixel.x-edge;
    float width=1.-smoothstep(4.,12.,abs(distance));
    if(width>0.){
     float photoEdge=photographedNeckEdge(rim,pixel.y,-1.,8);
     vec4 strand=posedNeckPhoto(vec2(min(pixel.x,photoEdge-4.)+.32*min(0.,distance),pixel.y));
     vec4 skin=posedNeckPhoto(vec2(max(pixel.x,photoEdge+5.)+.32*max(0.,distance),pixel.y));
     vec4 shoulder=texture(shoulderSkin,shoulderUV(vec2(max(pixel.x,edge+4.),pixel.y)));
     float plate=smoothstep(662.,677.,row)*smoothstep(.80,.98,shoulder.a);
     skin.rgb=mix(skin.rgb,shoulder.rgb*(skin.a/max(.001,shoulder.a)),.76*plate);
     vec4 contact=mix(strand,skin,smoothstep(-1.,1.,distance));
     float cover=max(result.a,contact.a);
     result=mix(result,vec4(contact.rgb*(cover/max(.001,contact.a)),cover),
      handoff*width*smoothstep(.84,.98,min(strand.a,skin.a)));
    }
   }
   float tiltedHandoff=smoothstep(.8,3.6,tilt)*smoothstep(669.,680.,pixel.y)*
    (1.-smoothstep(706.,722.,pixel.y))*smoothstep(4.,6.,abs(turn));
   if(tiltedHandoff>0.){
    // Where the tilted hair meets the shoulder, replace the semitransparent
    // old outline with strands on the outside of the projected skin.
    float edge=looseHairShoulderEdge(rim,pixel.y);
    float distance=pixel.x-edge;
    float width=distance<0.?1.-smoothstep(5.,12.,-distance):1.-smoothstep(12.,23.,distance);
    vec4 shoulder=texture(shoulderSkin,shoulderUV(vec2(max(pixel.x,edge+4.),pixel.y)));
    vec4 strand=posedNeckPhoto(vec2(min(pixel.x,edge-4.),pixel.y-18.));
    float dark=1.-smoothstep(.16,.27,dot(strand.rgb,luminance)/max(.001,strand.a));
    float strandSupport=dark*smoothstep(.78,.98,strand.a);
    float ratio=dot(result.rgb,luminance)*shoulder.a/max(.001,dot(shoulder.rgb,luminance)*result.a);
    float skinSupport=1.-smoothstep(.68,.88,ratio);
    float support=mix(strandSupport,skinSupport,smoothstep(1.,5.,distance));
    vec4 contact=mix(strand,shoulder,smoothstep(-1.,1.,distance));
    float cover=max(result.a,contact.a);
    result=mix(result,vec4(contact.rgb*(cover/max(.001,contact.a)),cover),
     tiltedHandoff*width*support*smoothstep(.78,.98,shoulder.a));
   }
  }
  // Once the old rim crosses the shoulder, its rear fibres must no longer
  // cover the new skin, even when a combined pose lowers the rim.
  float overlap=smoothstep(686.,702.,y)*(1.-smoothstep(735.,744.,y))*
   (1.-smoothstep(21.,39.,inward))*smoothstep(4.,10.,abs(turn));
  if(overlap>0.){
   vec4 shoulder=texture(shoulderSkin,shoulderUV(pixel));
   float dark=dot(shoulder.rgb-result.rgb*shoulder.a,luminance);
   result=mix(result,shoulder+result*(1.-shoulder.a),
    overlap*smoothstep(.28,.91,shoulder.a)*smoothstep(.025,.11,dark));
  }
 }
 return result;
}
void main(){
 if(mode==10){color=rearUnderlap(uv*bodySize);return;}
 if(mode==3){color=vec4(.05,.8,1.,.8);return;}
 if(mode==7||mode==8){
  vec2 p=vec2(gl_FragCoord.x*portraitPixelScale,bodySize.y-gl_FragCoord.y*portraitPixelScale);
  vec2 metalUV=vec2(uv.x,uv.y*(mode==7&&neckHairMask?.5:1.));
  color=texture(jewels,metalUV);
  if(color.a<=0.)return;
  bool hasFacing=shirtBandMode==2&&p.y<768.;
  float clothCoverage=mode==7||hasFacing?clothAt(p).a:0.;
  float facing=hasFacing?texture(shirtBand,vec2(p.x/bodySize.x,1.-p.y/bodySize.y)).a:0.;
  float fabric=max(clothCoverage,facing);
  float collarSupport=hasFacing?1.-smoothstep(728.,746.,p.y):0.;
  if(collarSupport>0.){
   // Keep the return within the lapels when a translucent fabric edge
   // happens to have the same colour as skin.
   float inside=smoothstep(wardrobeRim.x-31.,wardrobeRim.x-24.,p.x)*
    (1.-smoothstep(wardrobeRim.z+17.,wardrobeRim.z+24.,p.x));
   color*=mix(1.,inside,collarSupport);
   if(color.a<=0.)return;
  }
  float garmentVisibility;
  vec4 surface=vec4(0.);
  if(mode==8||hasFacing)surface=headAt(p,garmentVisibility);
  if(mode==8){
   // The rear arc goes behind the silhouette. Never leave it suspended in
   // a transparent gap between the deformed neck and a shirt collar.
   color*=smoothstep(.04,.70,surface.a);
   if(hasFacing)color*=1.-smoothstep(.02,.45,fabric);
   return;
  }
  if(hasFacing){
   // The raw shirt plate includes facing that was placed behind the skin.
   // Resolve the neck photograph over the posed shoulder beneath it.
   if(surface.a<.99){
    surface+=texture(shoulderSkin,shoulderUV(p))*(1.-surface.a);
   }
   float neckSkin=smoothstep(.35,.75,collarNeckSkin(surface))*smoothstep(.72,.98,surface.a);
   // At collar height the chain needs skin support, including at the
   // translucent edges of the facing, where a fabric sample can be clear.
   clothCoverage=max(collarSupport,smoothstep(.015,.20,fabric))*(1.-neckSkin);
  }
  color*=1.-clothCoverage;
  if(color.a<=0.)return;
  vec4 foreground=vec4(0.);
  float takeover=0.;
  if(hasFrontLocks&&p.y>frontLockJoin.x){
   foreground=frontLockAt(p);
   takeover=lockOwnership(p,foreground.a);
  }
  if(takeover<1.&&p.y<768.){
   float region=neckHairMask?texture(jewels,metalUV+vec2(0.,.5)).a:0.;
   foreground=mix(necklacePhotoHair(p,region,color),foreground,takeover);
  }
  if(foreground.a>=.999){color=vec4(0.);return;}
  // The existing framebuffer already contains the foreground. Source-atop
  // dims the backdrop by the metal alpha, so restore the foreground's share
  // and transmit the metal only through the uncovered part.
  color.rgb=color.rgb*(1.-foreground.a)+foreground.rgb*color.a;
  return;
 }
 if(mode==2){
  vec2 p=uv*bodySize;float visible;color=headAt(p,visible);
  if(hasJewels){
   for(int ear=0;ear<2;ear++){
    vec4 earPlacement=earPatches[ear];
    if(earPlacement.z==2.||p.y>=768.)continue;
    vec2 earUV=(p-earPlacement.xy)/${EAR_PATCH_SIZE}.;
    if(any(lessThan(earUV,vec2(0.)))||any(greaterThanEqual(earUV,vec2(1.))))continue;
    vec2 sampleUV=vec2((earUV.x+float(ear))*.5,earUV.y*(earHairMask?.5:1.));
    vec4 metal=texture(ears,sampleUV);
    if(metal.a>0.){
     // Keep the photograph at the pixels where the cheek passes in front.
     // The metal remains visible over hair behind the lobe.
     float medial=earPlacement.z*(earPlacement.w-p.x);
     vec2 photoPoint=headPhotoPoint(nativeNeckPoint(p))/768.;
     if(earPlacement.z!=0.)metal*=1.-cheekCoverage(photoPoint,medial,earPlacement.z);
     metal*=1.-clothAt(p).a;
     if(earHairMask){
      vec2 mask=texture(ears,sampleUV+vec2(0.,.5)).rg;
      if(max(mask.r,mask.g)>0.){
       color=earMetalBehindHair(color,metal,photoPoint,mask);
       continue;
      }
     }
     color=metal+color*(1.-metal.a);
    }
   }
  }
  return;
 }
 if(mode==5){color=texture(image,vec2(uv.x,1.-uv.y));return;}
 if(mode==6){vec2 p=uv*bodySize;float visible;headAt(p,visible);float a=clothAt(p).a*visible;color=vec4(vec3(a),1.);return;}
 color=texture(image,uv);if(mode==1&&semantic){color=vec4(color.rgb,1.);return;}
 if(mode==11){
  // Taper off the dark photographic fringe at the end of the cloth.
  color*=1.-junctionPatch(uv,garmentTipTrim,.62);
  return;
 }
 if(mode==9){
  color*=1.-junctionPatch(frontLockRect.xy+uv*frontLockRect.zw,frontLockTrim,.7);
  return;
 }
 if(mode==4){
  vec2 pixel=vec2(gl_FragCoord.x,viewport.y-gl_FragCoord.y),ref=materialRect.xy+uv*materialRect.zw;
  bool recoverSkin=skinRecovery.y>0.&&ref.y<skinRecovery.w;
  float outline=neckOutlineWeight(pixel);
  if(recoverSkin||outline>0.){
   vec2 headUV=headPhotoPoint(nativeNeckPoint(pixel))/768.;
   float nativeAlpha=texture(headPhoto,vec2(headUV.x,1.-headUV.y)).a;
   if(recoverSkin){
    float join=smoothstep(skinRecovery.z,skinRecovery.w,ref.y);
    color*=mix(smoothstep(.02,.85,nativeAlpha),1.,join);
   }
   // The moving body plate can protrude past the head on the far side.
   color*=mix(1.,smoothstep(.55,.98,nativeAlpha),outline);
  }
  float napeRim=step(.001,bareNapeRimWeight)*junctionPatch(pixel,bareNapeRim,.80);
  if(napeRim>0.){
   // Use the animated photograph as the edge of the upper nape.
   // Below this overlap the common shoulder still supplies the outline.
   float drop=pixel.y-bareNapeRim.y;
   float blend=smoothstep(5.,63.,drop);
   float expansion=mix(20.,0.,bareNapeRimWeight)+24.*blend;
   vec2 p=headPhotoPoint(nativeNeckPoint(pixel+vec2(expansion,0.)))/768.;
   float coverage=texture(skinGuide,vec2(p.x,1.-p.y)).a;
   color*=mix(1.,smoothstep(.65,.995,coverage),napeRim);
  }
  if(neckToneLift>0.){
   float area=junctionPatch(pixel,neckTonePatch,.27);
   color.rgb=min(vec3(color.a),color.rgb+vec3(color.a*neckToneLift*area));
  }
  if(leftShoulderWidth>0.)color=smoothShoulderEdge(color,ref,pixel);
  if(all(greaterThan(bareShoulderShadow.zw,bareShoulderShadow.xy)))color=recoverBareShoulder(color,ref);
  color*=1.-outsideNeckOpening(pixel);
  if(exposedNeck.x>0.){
   vec2 headUV=vec2(pixel.x/768.,1.-pixel.y/768.);
   float silhouette=texture(skinGuide,headUV).a;
   // Release the edge first over the clavicle, where the two atlases
   // have different outer extents and the shoulder owns the silhouette.
   float shoulder=smoothstep(142.,185.,abs(pixel.x-exposedNeck.x));
   float bodyOwns=max(smoothstep(711.-19.*shoulder,748.-16.*shoulder,ref.y),bareShoulderWeight(pixel));
   color*=mix(silhouette,1.,bodyOwns);
   color*=1.-outerCollarEdge(pixel,clothAt(pixel).a);
   float rim=photographicRimWeight(pixel);
   if(rim>0.){
    // Match the original moving contour on the side of the neck.
    // An opaque bun also has alpha, but it cannot reveal the skin plate.
    vec2 p=headPhotoPoint(nativeNeckPoint(pixel))/768.;
    vec4 photo=texture(skinGuide,vec2(p.x,1.-p.y));
    float light=dot(photo.rgb,luminance)/max(.00001,photo.a);
    float skinEdge=smoothstep(.12,.55,skin(photo))*smoothstep(.19,.38,light)*photo.a;
    color*=mix(1.,skinEdge,rim);
   }
  }
  if(shoulderToneLift>0.){
   // Match the exposed shoulder to the active portrait across the overlap.
   // Just outside the upper photo, use nearby opaque skin and fade back
   // to the calibrated body plate below the join.
   float support=junctionPatch(ref,shoulderToneRest,.20);
   if(support>0.){
    vec2 h=vec2(pixel.x/768.,1.-pixel.y/768.);
    vec4 here=texture(skinGuide,h),inside=texture(skinGuide,h+vec2(16.,-3.)/768.);
    vec4 source=mix(inside,here,smoothstep(.40,.95,here.a));
    float blend=support*smoothstep(701.,727.,pixel.y)*(1.-smoothstep(745.,777.,pixel.y))*
      smoothstep(.35,.90,source.a)*smoothstep(.13,.59,skin(source));
    vec3 corrected=min(vec3(color.a),color.rgb+color.a*shoulderToneLift*support);
    color.rgb=mix(corrected,color.a*source.rgb/max(source.a,.00001),blend);
   }
  }
  // Give the exposed side the active portrait's skin lighting through the
  // overlap, where the common body may carry another hairstyle's shadow.
  if(bareNapeMatch.z>0.&&color.a>.001){
   float weight=junctionPatch(pixel,bareNapeMatch,.37);
   if(weight>0.){
    vec2 source=headPhotoPoint(nativeNeckPoint(pixel));
    // Use a short band of opaque neck skin. At the rim the closest sample
    // may contain hair or background, so give it zero weight.
    vec3 sampleSum=vec3(0.);
    float total=0.;
    for(int offset=0;offset<4;offset++){
     vec2 pos=source+vec2(float(offset)*7.,0.);
     vec4 sampleColor=texture(skinGuide,vec2(pos.x/768.,1.-pos.y/768.));
     vec3 rgb=sampleColor.rgb/max(sampleColor.a,.00001);
     float valid=smoothstep(.24,.40,dot(rgb,luminance))*smoothstep(.09,.18,rgb.r-rgb.b)*smoothstep(.78,.99,sampleColor.a);
     float contribution=valid*exp2(-float(offset)*.68);
     total+=contribution;
     sampleSum+=rgb*contribution;
    }
    vec3 match=sampleSum/max(.001,total);
    vec3 difference=clamp(match-color.rgb/color.a,vec3(-.018),vec3(.25));
    color.rgb+=difference*color.a*weight*smoothstep(.05,.63,total)*.93;
   }
  }
  if(!lightingOn)return;
  float before=oval(ref,shadowReference.xy,vec2(1.,0.),shadowReference.zw),after=oval(pixel,shadowCenter,shadowAxis,shadowRadii);
  float movingShadow=(1.-shadowOpacity*after)/max(.5,1.-shadowOpacity*before);
  movingShadow=mix(1.,clamp(movingShadow,.86,1.16),smoothstep(650.,690.,ref.y));
  float r=contact.x,nearby=clothAt(pixel+vec2(0.,r)).a*2.+clothAt(pixel-vec2(0.,r)).a*2.;
  nearby+=clothAt(pixel+vec2(r,0.)).a+clothAt(pixel-vec2(r,0.)).a;
  nearby+=clothAt(pixel+vec2(r,r)*.7).a+clothAt(pixel+vec2(-r,r)*.7).a+clothAt(pixel+vec2(r,-r)*.7).a+clothAt(pixel-vec2(r,r)*.7).a;
  float ao=contact.y*nearby/10.*(1.-clothAt(pixel).a);
  color.rgb*=clamp(photoGain*movingShadow*(1.-ao),.72,1.3);
  color.rgb*=1.-lockShadow(pixel);
 }
}`;
const FRAMED_PHOTO_FS=`#version 300 es
precision highp float;
uniform sampler2D image;
in vec2 uv;
out vec4 color;
void main(){
 vec2 pixel=uv*vec2(768.);
 vec2 point=pixel/768.;
 vec4 photo=texture(image,vec2(point.x,1.-point.y));
 color=vec4(clamp(photo.rgb,vec3(0.),vec3(photo.a)),photo.a);
}`;

// Bound the corrections in the same 768-pixel chart as the fragment shader.
// A point outside the union is unchanged by each stage of the inverse warp.
function framedCorrectionBounds(turn, contactX, upperTone, detail, band, shadowLift, leftRim, rimTangent, edgeTrim, rimKnots, rimSide){
 let left=768,right=0,top=768;
 const include=(x0,x1,y0)=>{left=Math.min(left,x0);right=Math.max(right,x1);top=Math.min(top,y0);};
 const patch=(p,extraX=0,extraY=0)=>{
  if(p[2]>0)include(p[0]-Math.abs(p[2])-extraX,p[0]+Math.abs(p[2])+extraX,p[1]-Math.abs(p[3])-extraY);
 };
 patch(upperTone,.5*Math.abs(upperTone[3]));
 patch(detail);patch(band);patch(shadowLift);patch(edgeTrim);
 if(leftRim[2]>0){
  const [tx,ty]=rimTangent;
  const drift=ty<-.0001?Math.abs(leftRim[3]*tx/ty):11;
  patch(leftRim,Math.max(2,drift+2),7);
 }
 if(rimKnots){
  for(let i=0;i<rimKnots.length;i+=2){
   const x=rimSide===1?rimKnots[i]:768-rimKnots[i];
   include(x-14,x+14,rimKnots[i+1]);
  }
 }
 if(turn){
  const halfWidth=turn.underJaw[1];
  const [x,,radius,shift]=turn.lateral;
  const spread=radius+Math.abs(shift);
  include(x-spread,x+spread,turn.jaw[1]);
  const edge=turn.underJaw[0],underJawReach=.25*halfWidth+2;
  include(edge-underJawReach,edge+underJawReach,turn.jaw[1]);
  const strip=([x,y,ax,ay],span,normalReach)=>{
   include(x+Math.min(0,ax*span)-Math.abs(ay)*normalReach,
    x+Math.max(0,ax*span)+Math.abs(ay)*normalReach,
    y+Math.min(0,ay*span)-Math.abs(ax)*normalReach);
  };
  if(turn.jawCurve){
   const {frame,fit:[a,b,span]}=turn.jawCurve;
   // t*(1-t) is at most 1/4. Include the cast-shadow offset, sampling
   // band and the upper reach of the extended neck contact.
   const normalReach=.25*(Math.abs(a)+Math.abs(b))+Math.max(.265*halfWidth,25);
   strip(frame,span,normalReach);
   if(contactX!==undefined)include(contactX-56,contactX+56,
    frame[1]+Math.min(0,frame[3]*span)-Math.abs(frame[2])*normalReach);
  }
  if(turn.cheekEar){
   const {frame,shape:[span,bend]}=turn.cheekEar;
   // t can reach 1.24, so |t*(1-t)| stays below .30.
   strip(frame,span*1.24,.30*Math.abs(bend)+.36*halfWidth);
  }
 }
 // Round outwards for single-precision uniforms and coverage at the scissor.
 if(![left,right,top].every(Number.isFinite))return [0,768,0];
 if(left>=right)return [0,0,768];
 const clamp=value=>Math.max(0,Math.min(768,value));
 return [clamp(Math.floor(left)-2),clamp(Math.ceil(right)+2),clamp(Math.floor(top)-2)];
}

const quad=([x,y,w,h])=>({positions:Float32Array.from([x,y,x+w,y,x,y+h,x+w,y+h]),uv:Float32Array.from([0,0,1,0,0,1,1,1]),indices:Uint16Array.from([0,1,2,1,3,2])});
function createTexture(gl){
 const t=gl.createTexture();if(!t)throw Error('Body texture allocation');
 gl.bindTexture(gl.TEXTURE_2D,t);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
 return t;
}
// Compile the portrait's unreachable body and garment branches out of the
// GPU program. The two programs still share every photographic correction.
const bodyFragments=[bodyFragment(false),bodyFragment(true)];
export const submitBodyProgram=(gl,square=false)=>submitSharedPortraitProgram(gl,VS,bodyFragments[Number(square)],'Body and collar');
export const submitFramedPhotoProgram=gl=>submitSharedPortraitProgram(gl,VS,FRAMED_PHOTO_FS,'Square portrait photo');

/** Same-context body composition. The photographic face is never relit.
 * @param {any} body
 * @param {{projectSurfacePoint:(p:readonly [number,number])=>readonly [number,number],readPose?:(frame:import("../portrait-composition.js").QueensPortraitCompositionFrame)=>({yaw?:number,yawLimit?:number,pitch?:number,roll?:number,bodyLift?:number}|undefined),readWireframe?:()=>boolean,headOnly?:boolean,framing?:'portrait'|'body',readPortraitSize?:()=>number,projectHairPoint?:(p:readonly [number,number],layer:'front'|'rear')=>readonly [number,number],readGarmentMask?:()=>boolean,readLightingEnabled?:()=>boolean,drawJewels?:Function,rearShoulders?:readonly ('left'|'right')[]}} options
 */
export function createNeckBodyComposition(body,{projectSurfacePoint,readPose,readWireframe=()=>false,headOnly:referenceOnly=false,framing='body',readPortraitSize,projectHairPoint,readGarmentMask=()=>false,readLightingEnabled=()=>true,drawJewels,rearShoulders=[],junctionPatches}={}){
 const restPose={};
 if(!body?.materials||typeof projectSurfacePoint!=='function')throw new TypeError('Prepared body and surface projection required');
 if(framing!=='portrait'&&framing!=='body')throw new RangeError('Invalid portrait framing');
 const framedPortrait=framing==='portrait';
 const headOnly=referenceOnly||framedPortrait;
 const portraitSize=framedPortrait&&readPortraitSize?readPortraitSize:()=>768;
 return gl=>{
  const d=body.manifest,advanced=d.version===3,mesh=createNeckMesh(d.rig),volume=advanced?createCervicalVolume(mesh,d.anatomy):null;
  const size=framedPortrait?[768,768]:d.size;
  const correctPhoto=advanced&&!referenceOnly;
  const patches=correctPhoto?junctionPatches:undefined;
  const shoulderPhotoHandoff=patches?.shoulderPhotoHandoff;
  if(shoulderPhotoHandoff!==undefined&&(!Array.isArray(shoulderPhotoHandoff)||shoulderPhotoHandoff.length!==4||
    !shoulderPhotoHandoff.every(value=>Number.isFinite(value)&&value>=0&&value<=768)||
    shoulderPhotoHandoff[0]>=shoulderPhotoHandoff[1]||shoulderPhotoHandoff[2]>=shoulderPhotoHandoff[3]))
   throw new RangeError('Invalid photographic shoulder handoff');
  const neckFlankScale=patches?.neckFlankScale??1;
  if(!Number.isFinite(neckFlankScale)||neckFlankScale<0||neckFlankScale>1)
   throw new RangeError('Invalid neck flank correction scale');
  const neckContactRise=patches?.neckContactRise??1;
  if(!Number.isFinite(neckContactRise)||neckContactRise<.5||neckContactRise>1)
   throw new RangeError('Invalid neck contact rise');
  const cheekEarJoin=patches?.cheekEarJoin;
  if(cheekEarJoin&&Object.entries(cheekEarJoin).some(([side,join])=>{
   if((side!=='left'&&side!=='right')||!Array.isArray(join)||join.length!==3||!join.every(Number.isFinite))
    return true;
   const [lobe,cheek,jaw]=join;
   return lobe<0||lobe>1||cheek<=0||cheek>1.5||jaw<0||jaw>1;
  }))throw new RangeError('Invalid cheek and ear junction');
  const neckContactFadeEnd=patches?.neckContactFadeEnd??.75;
  if(!Number.isFinite(neckContactFadeEnd)||neckContactFadeEnd<=0||neckContactFadeEnd>1)
   throw new RangeError('Invalid neck contact fade end');
  const neckContactPivotEnd=patches?.neckContactPivotEnd??neckContactFadeEnd;
  if(!Number.isFinite(neckContactPivotEnd)||neckContactPivotEnd<=0||neckContactPivotEnd>1)
   throw new RangeError('Invalid neck contact pivot end');
  const neckContactFadeCurve=patches?.neckContactFadeCurve??'cubic';
  if(neckContactFadeCurve!=='cubic'&&neckContactFadeCurve!=='ease-out')
   throw new RangeError('Invalid neck contact fade curve');
  const authoredPivot=patches?.neckContactPivotDegrees??0;
  const pivotDegrees=typeof authoredPivot==='number'?{left:authoredPivot,right:authoredPivot}:authoredPivot;
  if(typeof pivotDegrees!=='object'||Array.isArray(pivotDegrees)||Object.entries(pivotDegrees).some(([side,degrees])=>
   (side!=='left'&&side!=='right')||!Number.isFinite(degrees)||degrees<0||degrees>=90))
   throw new RangeError('Invalid neck contact pivot angle');
  const neckContactPivotRadians={
   left:(pivotDegrees.left??0)*Math.PI/180,
   right:(pivotDegrees.right??0)*Math.PI/180,
  };
  const neckContactShadow=patches?.neckContactShadow;
  if(neckContactShadow&&Object.entries(neckContactShadow).some(([side,value])=>{
   const [gain,falloff]=Array.isArray(value)?value:[value,18];
   return (side!=='left'&&side!=='right')||(Array.isArray(value)&&value.length!==2)||
    !Number.isFinite(gain)||gain<.5||gain>1||!Number.isFinite(falloff)||falloff<8||falloff>60;
  }))throw new RangeError('Invalid neck contact shadow');

  const neckContactFeatherWidth=patches?.neckContactFeatherWidth;
  if(neckContactFeatherWidth&&Object.entries(neckContactFeatherWidth).some(([side,width])=>
   (side!=='left'&&side!=='right')||!Number.isFinite(width)||width<2||width>20))
   throw new RangeError('Invalid neck contact feather width');
  const neckContactUpperReach=patches?.neckContactUpperReach;
  if(neckContactUpperReach&&Object.entries(neckContactUpperReach).some(([side,reach])=>
   (side!=='left'&&side!=='right')||!Number.isFinite(reach)||reach<0||reach>18))
   throw new RangeError('Invalid neck contact upper reach');
  const neckContactNotchReach=patches?.neckContactNotchReach;
  if(neckContactNotchReach&&Object.entries(neckContactNotchReach).some(([side,reach])=>
   (side!=='left'&&side!=='right')||!Number.isFinite(reach)||reach<0||reach>12))
   throw new RangeError('Invalid neck contact notch reach');
  const neckContactRimFill=patches?.neckContactRimFill;
  if(neckContactRimFill&&Object.entries(neckContactRimFill).some(([side,fill])=>{
   if((side!=='left'&&side!=='right')||!Array.isArray(fill)||fill.length<2||fill.length>3||!fill.every(Number.isFinite))return true;
   const [reach,tone,overlap]=fill;
   return reach<=0||reach>18||tone<0||tone>1||(overlap!==undefined&&(overlap<8||overlap>28));
  }))throw new RangeError('Invalid neck contact rim fill');
  const neckContactRimDonorInset=patches?.neckContactRimDonorInset;
  if(neckContactRimDonorInset&&Object.entries(neckContactRimDonorInset).some(([side,inset])=>
   (side!=='left'&&side!=='right')||!Number.isFinite(inset)||inset<=0||inset>16))
   throw new RangeError('Invalid neck contact rim donor inset');
  const leftRim=patches?.leftNeckRim;
  const leftRimTangent=patches?.leftNeckRimTangent;
  const photoRim=patches?.photoNeckRim;
  const photoRimPoints=photoRim?.points;
  const photoRimSide=photoRim?.side==='right'?-1:1;
  const photoRimInset=photoRim?.inset??3.5;
  if(photoRim!==undefined&&((photoRim?.side!=='left'&&photoRim?.side!=='right')||
   !Array.isArray(photoRimPoints)||photoRimPoints.length<2||photoRimPoints.length>maxPhotoRimKnots||
   photoRimPoints.some((point,i)=>!Array.isArray(point)||point.length!==2||point.some(v=>!Number.isFinite(v)||v<0||v>768)||
    (i>0&&point[1]<=photoRimPoints[i-1][1]))))throw new RangeError('Invalid photo neck rim');
  if(!Number.isFinite(photoRimInset)||photoRimInset<1||photoRimInset>8)
   throw new RangeError('Invalid photo neck rim inset');
  const photoRimKnots=photoRimPoints?new Float32Array(photoRimPoints.length*2):null;
  const shadowLift=patches?.photoNeckShadowLift;
  if(shadowLift!==undefined&&(!Array.isArray(shadowLift)||shadowLift.length!==5||
    !shadowLift.every(Number.isFinite)||shadowLift[2]<=0||shadowLift[3]<=0||shadowLift[4]<0||shadowLift[4]>255))
   throw new RangeError('Invalid photo neck shadow lift');
  if(leftRimTangent!==undefined&&(!Array.isArray(leftRim)||leftRim.length!==4||
    !leftRim.every(Number.isFinite)||leftRim[2]<=0||leftRim[3]<=0||
    !Array.isArray(leftRimTangent)||leftRimTangent.length!==2||
    !leftRimTangent.every(Number.isFinite)||leftRimTangent[1]<=0))
   throw new RangeError('Invalid left neck rim tangent');
  const collar=advanced&&!framedPortrait&&d.garment?createGarmentMesh(d.garment,body.materials.front.rect,patches?.garmentShoulderLift):null;
  const garmentFit=collar&&patches?.garmentFit?.id===d.id?patches.garmentFit:undefined;
  const shoulderSides=['left','right'].map(side=>Number(advanced&&!headOnly&&rearShoulders.includes(side)));
  const leftShoulderRimTone=shoulderSides[0]?patches?.leftShoulderRimTone:undefined;
  const leftRearShoulderJoin=shoulderSides[0]?patches?.leftRearShoulderJoin:undefined;
  const photoNeckEdgeTrim=patches?.photoNeckEdgeTrim;
  if(photoNeckEdgeTrim!==undefined&&(!Array.isArray(photoNeckEdgeTrim)||photoNeckEdgeTrim.length!==5||
    !photoNeckEdgeTrim.every(Number.isFinite)||photoNeckEdgeTrim[2]<=0||photoNeckEdgeTrim[3]<=0||
    Math.abs(photoNeckEdgeTrim[4])>.4*photoNeckEdgeTrim[2]))
   throw new RangeError('Invalid photographic neck edge trim');
  if(leftRearShoulderJoin!==undefined&&(!Array.isArray(leftRearShoulderJoin)||leftRearShoulderJoin.length!==4||
    !leftRearShoulderJoin.every(Number.isFinite)||leftRearShoulderJoin[2]<=0||leftRearShoulderJoin[3]<=0))
   throw new RangeError('Invalid left rear shoulder join');
  if(leftShoulderRimTone!==undefined&&(!Array.isArray(leftShoulderRimTone)||leftShoulderRimTone.length!==4||
    !leftShoulderRimTone.every(Number.isFinite)||leftShoulderRimTone[2]<=0||leftShoulderRimTone[3]<=0))
   throw new RangeError('Invalid left shoulder rim tone region');
  const skinRecovery=framedPortrait?undefined:patches?.skinRecovery;
  const followNeckOutline=!collar||garmentFit?.followNeckOutline;
  const leftNeckOutline=followNeckOutline?patches?.leftNeckOutline:undefined;
  const rightNeckOutline=followNeckOutline?patches?.rightNeckOutline:undefined;
  const needsHeadPhoto=skinRecovery||leftNeckOutline||rightNeckOutline||photoNeckEdgeTrim;
  const [joinStart,joinEnd]=patches?.frontLockJoin??[725,756];
  if(!Number.isFinite(joinStart)||!Number.isFinite(joinEnd)||joinStart<frontLocksTop||joinEnd>768||joinEnd<=joinStart)
   throw new RangeError('Invalid front hair join range');
  const authoredReach=(!d.garment&&patches?.bareRearReach)||patches?.rearReach;
  const rearReach=shoulderSides.map((enabled,index)=>enabled?
   Math.max(0,Math.min(64,authoredReach?.[index]??0)):0);
  const rearStart=!d.garment&&patches?.bareRearStart?patches.bareRearStart:[738,738];
  if(!Array.isArray(rearStart)||rearStart.length!==2||
   rearStart.some(row=>!Number.isFinite(row)||row<640||row>738))
   throw new RangeError('Invalid bare rear underlap start');
  const garmentShoulders=['left','right'].map(side=>Number(patches?.garmentShoulders?.includes(side)??false));
  const garmentFrontRim=patches?.garmentFrontRim??[0,0];
  const neckMeasurements=framedPortrait?undefined:patches?.exposedNeck;
  const exposedNeck=neckMeasurements?.garmentId&&neckMeasurements.garmentId!==d.id?undefined:neckMeasurements;
  const shoulderTone=framedPortrait?undefined:patches?.shoulderTone;
  const coverage=patches?.wardrobeCoverage;
  const wardrobeCoverage=Boolean(collar&&(coverage===true||Array.isArray(coverage)&&coverage.includes(d.id)));
  const collarFit=wardrobeCoverage?patches.collarFitByGarment?.[d.id]:undefined;
  const openNeck=!collar||collarFit==='behind-neck';
  const bareNapeMatch=openNeck?patches?.bareNapeMatch:undefined;
  const bareNapeRim=collar?undefined:patches?.bareNapeRim;
  const bareNapeShadow=collar?undefined:patches?.bareNapeShadow;
  const [leftSkinInset,rightSkinInset]=exposedNeck?.skinInsets??[0,0];
  const rearFlow=shoulderSides.map((enabled,index)=>enabled?
   Math.max(-1,Math.min(1,patches?.rearFlow?.[index]??-1)):-1);
  function projectPatch(patch, project){
   if(!patch)return [0,0,0,0];
   const [x,y,rx,ry]=patch;
   const center=project([x/768,y/768]);
   return [center[0]*768,center[1]*768,rx,ry];
  }
  const jewelLayer=!headOnly&&drawJewels;
  const jewelGarmentId=d.garment?d.id:undefined;
  const projectEarHair=projectHairPoint ? point=>projectHairPoint(point,'front') : undefined;
  let turn=null;
  function projectNeck(point){
   const [x,y]=projectNeckMeshPoint(mesh,point);
   return [turn?neckTurnX(x,y,turn):x,y];
  }
  const cut=createJunctionChart(body.materials.cut.rect,advanced?25:13,advanced?17:9),base=quad(body.materials.base.rect),front=collar??quad(body.materials.front.rect),screen=quad([0,0,...size]);
  const necklaceQuad=jewelLayer?quad([0,0,0,0]):null;
  function necklaceGeometry(rect){
   if(!rect)return screen;
   const [x,y,w,h]=rect;
   necklaceQuad.positions.set([x,y,x+w,y,x,y+h,x+w,y+h]);
   return necklaceQuad;
  }
  const useShirtBand=collarFit==='behind-neck'&&Boolean(body.materials.rear);
  const rearCollar=collar&&body.materials.rear&&(!useShirtBand||garmentFit?.moveRearCollar)?
   createGarmentMesh(d.garment,body.materials.rear.rect):null;
  const shirtBandMode=useShirtBand?(rearCollar&&garmentFit?.preserveSkinUnderFacing?2:1):0;
  const rightNeckRim=patches?.rightNeckRim;
  const rightNeckRimMode=!d.garment?(rightNeckRim==='bare-skin'?1:rightNeckRim==='bare-skin-handoff'?3:0):
   shirtBandMode===2?(rightNeckRim==='shirt-facing'?2:rightNeckRim==='shirt-facing-handoff'?4:0):0;
  const rearCollarGarments=patches?.rearCollarOverHairFor;
  const rearCollarOverHair=Boolean(rearCollar&&shoulderSides.some(Boolean)&&
   (Array.isArray(rearCollarGarments)?rearCollarGarments.includes(d.id):rearCollarGarments===d.id));
  const projectShirtBand=useShirtBand||rearCollarOverHair;
  const guide=body.materials.skinGuide?createJunctionChart(body.materials.skinGuide.rect,advanced?25:13,advanced?17:9):null;
  const collarContacts=[];
  const tipTrim=garmentFit?.tipTrim;
  const [frontX,frontY,frontWidth,frontHeight]=body.materials.front.rect;
  const tipTrimUV=tipTrim&&[(tipTrim[0]-frontX)/frontWidth,(tipTrim[1]-frontY)/frontHeight,
   tipTrim[2]/frontWidth,tipTrim[3]/frontHeight];
  if(collar&&exposedNeck&&!garmentFit?.collarContacts?.length){
   const {pixels,rect:[left,top,width,height]}=body.materials.neck;
   const center=Math.round(exposedNeck.center-left);
   const rim=d.garment.rim;
   const corners=[rim[1],rim.at(-2)];
   for(const [i,clearance] of exposedNeck.collarClearance.entries()){
    if(!clearance)continue;
    const side=i===0?-1:1,fabric=corners[i];
    const y=fabric[1]+5,row=Math.max(0,Math.min(height-1,Math.round(y-top)));
    if(pixels[(row*width+center)*4+3]<200)continue;
    let x=center;
    while(x+side>=0&&x+side<width&&pixels[(row*width+x+side)*4+3]>=200)x+=side;
    collarContacts.push({fabric,skin:[left+x+side*clearance,y]});
   }
  }
  const baseReference=base.positions.slice(),frontReference=front.positions.slice();
  const neckUV=d.version>=2?Float32Array.from(mesh.reference,(v,k)=>(v-body.materials.neck.rect[k%2])/body.materials.neck.rect[2+k%2]):mesh.uv;
  const fittedShirtFacing=shirtBandMode===2;
  const usesShoulderSkin=shoulderSides.some(Boolean)||Boolean(skinRecovery||shoulderTone);
  const shoulderSkinRect=[0,640,d.size[0],d.size[1]-640];
  const shoulderProfile=advanced&&!framedPortrait&&!headOnly&&(!d.garment||fittedShirtFacing)?
   patches?.bareLeftShoulderProfile:undefined;
  if(shoulderProfile){
   const width=body.materials.neck.rect[2],inner=344;
   if(!Array.isArray(shoulderProfile)||shoulderProfile.length<2||shoulderProfile.length>16||
    shoulderProfile.some((row,i)=>!Array.isArray(row)||row.length!==3||!row.every(Number.isFinite)||
     row[0]<640||row[0]>d.size[1]||i>0&&row[0]<=shoulderProfile[i-1][0]||
     row[1]<0||row[1]>=inner||row[2]<-32||row[2]>=inner||
     1.5*Math.abs(row[1]-row[2])>=inner-row[2]))
    throw new RangeError('Invalid bare shoulder profile');
   // Re-register the left skin contour in its own chart so both the
   // visible skin and the hair occlusion matte follow the same shoulder.
   let row=1;
   for(let k=0;k<neckUV.length;k+=2){
    const x=mesh.reference[k],y=mesh.reference[k+1];
    if(x>=inner||y<shoulderProfile[0][0]||y>shoulderProfile.at(-1)[0])continue;
    while(y>shoulderProfile[row][0])row++;
    const [top,sourceTop,targetTop]=shoulderProfile[row-1];
    const [bottom,sourceBottom,targetBottom]=shoulderProfile[row];
    const t=(y-top)/(bottom-top);
    const from=sourceTop+t*(sourceBottom-sourceTop),to=targetTop+t*(targetBottom-targetTop);
    const weight=Math.max(0,Math.min(1,(inner-x)/(inner-to)));
    // The open collar reveals this same flank. Fade the registration where
    // the front lapel begins so the garment mask still owns the shoulders.
    const opening=fittedShirtFacing?Math.max(0,Math.min(1,(730-y)/24)):1;
    neckUV[k]+=(from-to)*weight*weight*(3-2*weight)*opening*opening*(3-2*opening)/width;
   }
  }
  const clavicleLift=patches?.clavicleLift;
  if(clavicleLift!==undefined){
   if(!Array.isArray(clavicleLift)||clavicleLift.length!==5||!clavicleLift.every(Number.isFinite))
    throw new RangeError('Invalid clavicle registration');
   const [cx,cy,rx,ry,lift]=clavicleLift;
   if(rx<=0||ry<=0||Math.abs(lift)>Math.min(ry/4,12))
    throw new RangeError('Invalid clavicle registration');
   // Adjust the relief inside the opaque skin while keeping the geometry of
   // the torso contour, collar and shoulder locks at their existing anchors.
   for(let k=0;k<neckUV.length;k+=2){
    const distance=Math.max(Math.abs(mesh.reference[k]-cx)/rx,Math.abs(mesh.reference[k+1]-cy)/ry);
    const weight=Math.max(0,Math.min(1,(1-distance)/.48));
    neckUV[k+1]+=lift*weight*weight*(3-2*weight)/body.materials.neck.rect[3];
   }
  }
  const contourWeights=p=>Float32Array.from(mesh.headWeight,(_,k)=>{const [x,y,w,h]=p.rect,xx=Math.max(0,Math.min(w-1,Math.round(mesh.reference[2*k]-x))),yy=Math.max(0,Math.min(h-1,Math.round(mesh.reference[2*k+1]-y))),r=p.pixels[(yy*w+xx)*4]/255,t=Math.max(0,Math.min(1,(mesh.reference[2*k+1]-744)/66));return Math.max(r,t*t*(3-2*t));});
  const nativeWeights=volume&&!framedPortrait?contourWeights(body.materials.cut):null;
  const alternateWeights=volume&&!framedPortrait&&body.materials.alternateCut?contourWeights(body.materials.alternateCut):null;
  const contourConstraint=volume?{positions:mesh.positions.slice(),weights:nativeWeights}:null;
  const hair=(d.hair??[]).map(h=>createHairRibbon(h,body.materials[h.image].rect));if(hair.length&&!headOnly&&typeof projectHairPoint!=='function')throw new TypeError('Hair extensions require the SDK hair projection');
  const lines=[];for(let i=0;i<mesh.indices.length;i+=3){const[a,b,c]=mesh.indices.subarray(i,i+3);lines.push(a,b,b,c,c,a);}const lineIndices=Uint16Array.from(lines);
  const oldFramebuffer=gl.getParameter(gl.FRAMEBUFFER_BINDING),oldUnit=gl.getParameter(gl.ACTIVE_TEXTURE);gl.activeTexture(gl.TEXTURE0);const oldTexture=gl.getParameter(gl.TEXTURE_BINDING_2D);
  const owned=[],program=submitBodyProgram(gl,framedPortrait).take(),vao=gl.createVertexArray(),vb=gl.createBuffer(),uvb=gl.createBuffer(),gainb=gl.createBuffer(),ib=gl.createBuffer(),fbo=framedPortrait?null:gl.createFramebuffer();let disposed=false,previousPose={},shadow=null,lightingEnabled=false,gpuTextureBytes=0;
  let photoProgram,photoUniforms;
  let lockSource, locks=[], lockPlate, lockPlateDirty=false;
  let alignedPhotos;
  function ownTexture(p,color=false,align=false){
   const t=createTexture(gl),[,,w,h]=p.rect;
   const {width,height,pixels}=align?alignColorPhoto(gl,p):{width:w,height:h,pixels:p.pixels};
   if(width!==w||height!==h)(alignedPhotos??=new WeakMap()).set(t,[width,height]);
   owned.push(t);
   gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
   const upload=()=>gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,width,height,0,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
   const bytes=width*height*4;
   if(color&&p.pixels)gpuTextureBytes+=uploadPortraitColor(gl,t,upload,bytes);
   else{upload();gpuTextureBytes+=bytes;}
   return t;
  }
  const names=['viewport','bodySize','materialRect','image','neckCut','garment','skinGuide','hasSkinGuide','skinUnmix','semantic','advanced','hasGarment','lightingOn','mode','skinMean','skinPrecision','skinDistance','skinLuminance','shadowCenter','shadowAxis','shadowRadii','shadowReference','shadowOpacity','shadowSoftness','contact','jewels','hasJewels','jewelNeckHairMasked','ears','earPatches[0]','shoulderSkin','rearShoulders','rearReach','rearFlow','rearShoulderUnderlap','garmentShoulders','garmentFrontRim','wardrobeCoverage','wardrobeRim','bareShoulderShadow','wardrobeCollar','shirtBand','shirtBandMode','rightNeckRimMode','neckTonePatch','neckToneLift','keepPhotoNeckRim'];
  const jewelSizes=new Map();
  function uploadJewel(name,canvas){
   const {width,height}=canvas;
   const target=textures[name];
   if(target)gl.bindTexture(gl.TEXTURE_2D,target);
   else owned.push(textures[name]=createTexture(gl));
   const [oldWidth,oldHeight]=jewelSizes.get(name)??[0,0];
   if(width!==oldWidth||height!==oldHeight){
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE,canvas);
    jewelSizes.set(name,[width,height]);
    gpuTextureBytes+=(width*height-oldWidth*oldHeight)*4;
   }else gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,canvas);
  }
  const u=Object.fromEntries(names.map(n=>[n,gl.getUniformLocation(program,n)])),textures={};
  u.earHairMask=gl.getUniformLocation(program,'earHairMask');
  u.neckHairMask=gl.getUniformLocation(program,'neckHairMask');
  u.frontLockJoin=gl.getUniformLocation(program,'frontLockJoin');
  u.neckShadowPatch=gl.getUniformLocation(program,'neckShadowPatch');
  u.garmentPortraitTrim=gl.getUniformLocation(program,'garmentPortraitTrim');
  u.rearFiberPatch=gl.getUniformLocation(program,'rearFiberPatch');
  u.neckOverlapPatch=gl.getUniformLocation(program,'neckOverlapPatch');
  u.skinRecovery=gl.getUniformLocation(program,'skinRecovery');
  u.headPhoto=gl.getUniformLocation(program,'headPhoto');
  u.neckTurnLateral=gl.getUniformLocation(program,'neckTurnLateral');
  u.neckTurnJaw=gl.getUniformLocation(program,'neckTurnJaw');
  u.neckTurnVertical=gl.getUniformLocation(program,'neckTurnVertical');
  u.neckUnderJaw=gl.getUniformLocation(program,'neckUnderJaw');
  u.neckSkinContact=gl.getUniformLocation(program,'neckSkinContact');
  u.neckContactOpacity=gl.getUniformLocation(program,'neckContactOpacity');
  u.framedPortrait=gl.getUniformLocation(program,'framedPortrait');
  u.portraitPixelScale=gl.getUniformLocation(program,'portraitPixelScale');
  u.neckContactPivotSlope=gl.getUniformLocation(program,'neckContactPivotSlope');
  u.neckContactShadow=gl.getUniformLocation(program,'neckContactShadow');
  u.neckContactMatchLight=gl.getUniformLocation(program,'neckContactMatchLight');
  u.neckContactFollowPhoto=gl.getUniformLocation(program,'neckContactFollowPhoto');
  u.neckContactFeather=gl.getUniformLocation(program,'neckContactFeather');
  u.neckContactFeatherWidth=gl.getUniformLocation(program,'neckContactFeatherWidth');
  u.neckContactRimDonorInset=gl.getUniformLocation(program,'neckContactRimDonorInset');
  u.neckContactUpperReach=gl.getUniformLocation(program,'neckContactUpperReach');
  u.neckContactNotchReach=gl.getUniformLocation(program,'neckContactNotchReach');
  u.neckContactRimFill=gl.getUniformLocation(program,'neckContactRimFill');
  u.neckContactCleanRim=gl.getUniformLocation(program,'neckContactCleanRim');
  u.neckContactPreserveJaw=gl.getUniformLocation(program,'neckContactPreserveJaw');
  u.fillUnderJaw=gl.getUniformLocation(program,'fillUnderJaw');
  u.upperNeckTone=gl.getUniformLocation(program,'upperNeckTone');
  u.photoNeckShadowRegion=gl.getUniformLocation(program,'photoNeckShadowRegion');
  u.photoNeckShadowLift=gl.getUniformLocation(program,'photoNeckShadowLift');
  u.neckShadowDetail=gl.getUniformLocation(program,'neckShadowDetail');
  u.neckShadowDetailDonor=gl.getUniformLocation(program,'neckShadowDetailDonor');
  u.neckShadowDetailReduce=gl.getUniformLocation(program,'neckShadowDetailReduce');
  u.neckShadowBand=gl.getUniformLocation(program,'neckShadowBand');
  u.garmentForegroundOverlap=gl.getUniformLocation(program,'garmentForegroundOverlap');
  u.garmentTipTrim=gl.getUniformLocation(program,'garmentTipTrim');
  u.coverSkinUnderForeground=gl.getUniformLocation(program,'coverSkinUnderForeground');
  u.coverCollarSkin=gl.getUniformLocation(program,'coverCollarSkin');
  u.coverCollarRearHair=gl.getUniformLocation(program,'coverCollarRearHair');
  u.rearCollarOverHair=gl.getUniformLocation(program,'rearCollarOverHair');
  u.leftNeckRim=gl.getUniformLocation(program,'leftNeckRim');
  u.leftShoulderRimTone=gl.getUniformLocation(program,'leftShoulderRimTone');
  u.leftRearShoulderJoin=gl.getUniformLocation(program,'leftRearShoulderJoin');
  u.leftNeckRimTangent=gl.getUniformLocation(program,'leftNeckRimTangent');
  u.photoNeckEdgeTrim=gl.getUniformLocation(program,'photoNeckEdgeTrim');
  u.photoNeckEdgeMaxTrim=gl.getUniformLocation(program,'photoNeckEdgeMaxTrim');
  u.photoRimKnotCount=gl.getUniformLocation(program,'photoRimKnotCount');
  u.photoRimInset=gl.getUniformLocation(program,'photoRimInset');
  u.photoRimSide=gl.getUniformLocation(program,'photoRimSide');
  u.photoNeckRim=gl.getUniformLocation(program,'photoNeckRim[0]');
  u.leftNeckOutline=gl.getUniformLocation(program,'leftNeckOutline');
  u.rightNeckOutline=gl.getUniformLocation(program,'rightNeckOutline');
  u.cheekEarFrame=gl.getUniformLocation(program,'cheekEarFrame');
  u.cheekEarShape=gl.getUniformLocation(program,'cheekEarShape');
  u.cheekEarJoin=gl.getUniformLocation(program,'cheekEarJoin');
  u.jawFrame=gl.getUniformLocation(program,'jawFrame');
  u.jawFit=gl.getUniformLocation(program,'jawFit');
  u.jawKnots=gl.getUniformLocation(program,'jawKnots[0]');
  u.neckGeometry=gl.getUniformLocation(program,'neckGeometry');
  u.frontLocks=gl.getUniformLocation(program,'frontLocks');
  u.hasFrontLocks=gl.getUniformLocation(program,'hasFrontLocks');
  u.frontLocksChart=gl.getUniformLocation(program,'frontLocksChart');
  const lockTrim=patches?.frontLockTrim;
  const [shoulderWidth,...shoulderHeights]=patches?.leftShoulder??[0,0,0,0,0];
  u.frontLockRect=gl.getUniformLocation(program,'frontLockRect');
  u.frontLockTrim=gl.getUniformLocation(program,'frontLockTrim');
  u.frontLockSkin=gl.getUniformLocation(program,'frontLockSkin');
  u.leftShoulderWidth=gl.getUniformLocation(program,'leftShoulderWidth');
  u.exposedNeck=gl.getUniformLocation(program,'exposedNeck');
  u.photographedNeck=gl.getUniformLocation(program,'photographedNeck');
  u.rearJoinY=gl.getUniformLocation(program,'rearJoinY');
  u.rightNeckHandoffWeight=gl.getUniformLocation(program,'rightNeckHandoffWeight');
  u.shoulderToneRest=gl.getUniformLocation(program,'shoulderToneRest');
  u.shoulderToneProjected=gl.getUniformLocation(program,'shoulderToneProjected');
  u.shoulderToneLift=gl.getUniformLocation(program,'shoulderToneLift');
  u.bareShoulderHandoff=gl.getUniformLocation(program,'bareShoulderHandoff');
  u.v03ShoulderRows=gl.getUniformLocation(program,'v03ShoulderRows');
  u.rearStart=gl.getUniformLocation(program,'rearStart');
  u.shoulderPhotoHandoff=gl.getUniformLocation(program,'shoulderPhotoHandoff');
  u.bareNapeMatch=gl.getUniformLocation(program,'bareNapeMatch');
  u.bareNapeRim=gl.getUniformLocation(program,'bareNapeRim');
  u.bareNapeRimWeight=gl.getUniformLocation(program,'bareNapeRimWeight');
  u.bareNapeShadow=gl.getUniformLocation(program,'bareNapeShadow');
  u.bareNapeShadowWeight=gl.getUniformLocation(program,'bareNapeShadowWeight');
  u.leftShoulderHeights=gl.getUniformLocation(program,'leftShoulderHeights');
  try{
   if(!vao||!vb||!uvb||!gainb||!ib||(!framedPortrait&&!fbo))throw Error('Body GPU allocation');
   if(framedPortrait){
    photoProgram=submitFramedPhotoProgram(gl).take();
    photoUniforms=Object.fromEntries(['viewport','neckGeometry','image'].map(name=>[name,gl.getUniformLocation(photoProgram,name)]));
    // The square pass never paints the body, garment or guide. Its sampler
    // uniforms still need complete textures, so all use one clear texel.
    textures.base=ownTexture({rect:[0,0,1,1],pixels:null});
    textures.mask=textures.guide=textures.base;
   }else{
    for(const[name,p]of Object.entries(body.materials)){
     const color=!['cut','alternateCut','skinGuide','alternateSkinGuide'].includes(name);
     textures[name]=ownTexture(p,color,name==='rear');
    }
    textures.mask=ownTexture({rect:[0,0,768,768],pixels:null});
    textures.cloth=ownTexture({rect:[0,0,...d.size],pixels:null});
    if(usesShoulderSkin)textures.shoulderSkin=ownTexture({rect:shoulderSkinRect,pixels:null});
    // Native resolution is required for the fractional skin matte between fine
    // hairs. Downsampling creates mixed guide pixels in otherwise opaque hair.
    textures.guide=ownTexture({rect:[0,0,768,768],pixels:null});
    if(projectShirtBand)textures.shirtBand=ownTexture({rect:[0,0,...d.size],pixels:null});
    gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);for(const t of[textures.mask,textures.cloth,textures.guide,textures.shirtBand].filter(Boolean)){gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t,0);if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Body framebuffer');}
   }
  }catch(e){for(const t of owned)gl.deleteTexture(t);releasePortraitProgram(gl,program);if(photoProgram)releasePortraitProgram(gl,photoProgram);gl.deleteVertexArray(vao);for(const b of[vb,uvb,gainb,ib])gl.deleteBuffer(b);gl.deleteFramebuffer(fbo);throw e;}
  finally{gl.bindFramebuffer(gl.FRAMEBUFFER,oldFramebuffer);gl.bindTexture(gl.TEXTURE_2D,oldTexture);gl.activeTexture(oldUnit);}
  const rearGeometry=rearCollar??front,rearSize=textures.rear&&alignedPhotos?.get(textures.rear);
  const rearUV=rearSize?alignedPhotoUV(rearGeometry.uv,body.materials.rear.rect,...rearSize):rearGeometry.uv;
  function deleteLockTexture(texture,rect){
   gl.deleteTexture(texture);
   owned.splice(owned.indexOf(texture),1);
   const [width,height]=alignedPhotos?.get(texture)??rect.slice(2);
   gpuTextureBytes-=gl.isCompressedColor?.(texture)?Math.ceil(width/4)*Math.ceil(height/4)*16:width*height*4;
  }
  function deleteLockPlate(plate){
   if(plate.extended)deleteLockTexture(plate.extended.texture,plate.extended.rect);
   deleteLockTexture(plate.texture,plate.rect);
  }
  function updateLocks(source){
   if(source===lockSource)return;
   for(const {texture,rect} of locks)deleteLockTexture(texture,rect);
   locks=[];
   lockSource=undefined;
   if(lockPlate)deleteLockPlate(lockPlate);
   lockPlate=undefined;
   if(!source)return;
   const premultiply=gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
   try{
    for(const lock of source){
     const ribbon=createShoulderLock(lock);
     const texture=ownTexture(lock,true,true),size=alignedPhotos?.get(texture);
     if(size)ribbon.uv=alignedPhotoUV(ribbon.uv,lock.rect,...size);
     // The shader uses this rect with the adjusted UV to recover chart coordinates.
     const sampleRect=size?[lock.rect[0],lock.rect[1],...size]:lock.rect;
     locks.push({...lock,ribbon,texture,sampleRect});
    }
    lockSource=source;
   }finally{gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,premultiply);}
  }
  function paintFrontLocks({rect,texture},bottom,local=false){
   const width=local?rect[2]:d.size[0];
   gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,texture,0);
   gl.viewport(local?0:-rect[0],0,width,bottom);
   gl.uniform2f(u.viewport,width,bottom);
   gl.clear(gl.COLOR_BUFFER_BIT);
   for(const lock of locks){
    if(lockTrim)gl.uniform4f(u.frontLockRect,...lock.sampleRect);
    drawGeometry(local?mobileFrontHairRibbon(lock.ribbon,rect[0]):lock.ribbon,lock.texture,lockTrim?9:0);
   }
  }
  function drawFrontLocks(time,pose){
   let left=d.size[0],right=0;
   for(const {ribbon,contact} of locks){
    deformShoulderLock(ribbon,contact,projectHairPoint??projectSurfacePoint,projectNeck,time,pose);
    left=Math.min(left,ribbon.left);
    right=Math.max(right,ribbon.right);
    lockPlateDirty||=ribbon.changed;
   }
   left=Math.max(0,Math.min(d.size[0]-1,Math.floor(left)));
   right=Math.max(left+1,Math.min(d.size[0],Math.ceil(right)));
   if(!lockPlate||left<lockPlate.rect[0]||right>lockPlate.rect[0]+lockPlate.rect[2]){
    // Leave room for the next poses and for the small shadow kernel.
    left=Math.max(0,Math.min(left,lockPlate?.rect[0]??left)-24);
    right=Math.min(d.size[0],Math.max(right,lockPlate?lockPlate.rect[0]+lockPlate.rect[2]:right)+24);
    const rect=[left,frontLocksTop,right-left,d.size[1]-frontLocksTop];
    const previous=lockPlate;
    gl.activeTexture(gl.TEXTURE6);
    const premultiply=gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
    try{lockPlate={rect,texture:ownTexture({rect,pixels:null})};}
    finally{gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,premultiply);}
    if(previous)deleteLockPlate(previous);
    gl.bindTexture(gl.TEXTURE_2D,textures.base);
    lockPlateDirty=true;
   }
   const {rect,texture}=lockPlate;
   const dirty=lockPlateDirty;
   if(dirty){
    // Translate the chart over the smaller target and keep native texel size.
    paintFrontLocks(lockPlate,d.size[1]);
    lockPlateDirty=false;
   }
   if(gl.setMobileFrontHair){
    publishMobileFrontHair(gl,locks,lockPlate,d.size,dirty,ownTexture,deleteLockTexture,paintFrontLocks);
    gl.uniform2f(u.viewport,...d.size);
   }
   gl.activeTexture(gl.TEXTURE6);gl.bindTexture(gl.TEXTURE_2D,texture);
   gl.uniform2f(u.frontLocksChart,rect[0],rect[2]);
   gl.uniform1i(u.hasFrontLocks,1);
  }
  let screenUploaded=false;
  function drawGeometry(g,tex,mode,uv=g.uv,indices=g.indices,primitive=gl.TRIANGLES,gains=null,projectedHead=null){
   gl.useProgram(program);gl.bindVertexArray(vao);
   const staticScreen=framedPortrait&&g===screen;
   if(!staticScreen||!screenUploaded){
    const usage=staticScreen?gl.STATIC_DRAW:gl.DYNAMIC_DRAW;
    for(const[location,buffer,values,size]of[[0,vb,g.positions,2],[1,uvb,uv,2],[2,gainb,gains??(g.unitGain??=new Float32Array(g.positions.length/2).fill(1)),1]]){
     gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,values,usage);
     gl.enableVertexAttribArray(location);gl.vertexAttribPointer(location,size,gl.FLOAT,false,0,0);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ib);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,indices,usage);
    screenUploaded=staticScreen;
   }
   gl.uniform1i(u.neckGeometry,g===mesh||g===collar||g===rearCollar?1:0);
   // The necklace also resolves the head where the fitted shirt faces the skin.
   const samplesHead=mode===2||mode===6||mode===8||(mode===7&&shirtBandMode===2);
   gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,tex);gl.uniform1i(u.image,0);
   gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,samplesHead?textures.mask:textures.base);gl.uniform1i(u.neckCut,1);
   gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,!headOnly&&[2,4,6,7,8,10].includes(mode)?textures.cloth:textures.base);gl.uniform1i(u.garment,2);
   gl.activeTexture(gl.TEXTURE3);gl.bindTexture(gl.TEXTURE_2D,samplesHead?textures.guide:(projectedHead??textures.base));gl.uniform1i(u.skinGuide,3);gl.uniform1i(u.hasSkinGuide,body.materials.skinGuide?1:0);gl.uniform1i(u.skinUnmix,d.guideModel==='skin-unmix-v1'?1:0);
   gl.uniform1i(u.semantic,d.version>=2?1:0);gl.uniform1i(u.advanced,advanced?1:0);gl.uniform1i(u.hasGarment,headOnly?0:1);gl.uniform1i(u.lightingOn,lightingEnabled?1:0);gl.uniform1i(u.mode,mode);gl.uniform2f(u.bodySize,...size);gl.uniform4f(u.materialRect,...body.materials.neck.rect);
   if(advanced){const s=d.skinKey,l=d.lighting;gl.uniform2f(u.skinMean,...s.mean);gl.uniform3f(u.skinPrecision,...s.precision);gl.uniform2f(u.skinDistance,...s.distance);gl.uniform2f(u.skinLuminance,...s.luminance);gl.uniform2f(u.contact,l.contact.radius,l.contact.opacity);gl.uniform1f(u.shadowOpacity,l.chin.opacity);gl.uniform1f(u.shadowSoftness,l.chin.softness);if(shadow){gl.uniform2f(u.shadowCenter,...shadow.center);gl.uniform2f(u.shadowAxis,...shadow.axis);gl.uniform2f(u.shadowRadii,...shadow.radius);gl.uniform4f(u.shadowReference,...shadow.reference);}}
   gl.drawElements(primitive,indices.length,gl.UNSIGNED_SHORT,0);
  }
  return markReusableBodyComposition({
   get width(){return framedPortrait?portraitSize():size[0];},
   get height(){return framedPortrait?portraitSize():size[1];},
   get portraitSize(){return portraitSize();},
   get gpuTextureBytes(){return disposed?0:gpuTextureBytes;},
   /** Diagnostic readback, bottom-left origin. Never used by the render loop. */
   readGarmentCoverage(){
    if(disposed)throw Error('Body composition disposed');const pixels=new Uint8Array(d.size[0]*d.size[1]*4);
    if(framedPortrait)return{pixels,width:d.size[0],height:d.size[1],origin:'bottom-left'};
    const drawFbo=gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),readFbo=gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),pack=gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING);
    try{gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,textures.cloth,0);gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null);gl.readPixels(0,0,...d.size,gl.RGBA,gl.UNSIGNED_BYTE,pixels);return{pixels,width:d.size[0],height:d.size[1],origin:'bottom-left'};}
    finally{gl.bindBuffer(gl.PIXEL_PACK_BUFFER,pack);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,drawFbo);gl.bindFramebuffer(gl.READ_FRAMEBUFFER,readFbo);}
   },
   get diagnostics(){return{experimental:true,vertices:mesh.reference.length/2,triangles:mesh.indices.length/3,minimumTriangleArea:mesh.minimumArea/2,pose:previousPose,bytes:body.bytes,neckModel:volume?'cervical-volume-v1':'anchored-chart',lightingEnabled,normalGainRange:volume?.shadeRange??[1,1],chinShadow:shadow,garment:collar?{vertices:collar.reference.length/2,triangles:collar.indices.length/3,minimumTriangleArea:collar.minimumArea/2,maximumDisplacement:collar.maximumDisplacement}:null,hair:[...hair,...locks.map(lock=>lock.ribbon)].map(h=>({id:h.descriptor.id,layer:h.descriptor.layer,vertices:h.reference.length/2,minimumArea:h.minimumArea/2}))};},
   draw(frame){
    if(disposed)throw Error('Body composition disposed');const pose=readPose?.(frame)??restPose;lightingEnabled=advanced&&!headOnly&&readLightingEnabled();
    const alternate=frame.alternatePhoto&&textures.alternateCut;
    turn=correctPhoto?projectNeckTurn(d.anatomy.profile,body.jawline,projectSurfacePoint,pose.yaw,neckFlankScale,neckContactRise):null;
    if(!framedPortrait){
     deformNeckMesh(mesh,projectSurfacePoint,pose);
     if(volume){
      contourConstraint.positions.set(mesh.positions);
      contourConstraint.weights=alternate?alternateWeights:nativeWeights;
      deformCervicalVolume(mesh,volume,projectSurfacePoint,pose,lightingEnabled?d.lighting:null,contourConstraint);
     }
     projectJunctionChart(cut,projectSurfacePoint);
     if(guide)projectJunctionChart(guide,projectSurfacePoint);
     if(advanced)shadow=projectChinShadow(d.lighting,projectSurfacePoint,pose);
     if(!headOnly)for(const h of hair)deformHairRibbon(h,projectHairPoint,pose);
     for(let i=0;i<base.positions.length;i++)base.positions[i]=baseReference[i]+(i%2?(pose.bodyLift??0):0);
     const fittedContacts=garmentFit?.collarContacts?.map(contact=>{
      if(!contact.rightTurnOnly)return contact;
      const t=Math.max(0,Math.min(1,((pose.yaw??0)-2)/12));
      return {...contact,weight:t*t*(3-2*t)};
     });
     if(collar)deformGarmentMesh(collar,projectSurfacePoint,pose,fittedContacts?.length?fittedContacts:collarContacts);else for(let i=0;i<front.positions.length;i++)front.positions[i]=frontReference[i]+(i%2?(pose.bodyLift??0):0);
     if(rearCollar&&!headOnly)deformGarmentMesh(rearCollar,projectSurfacePoint,pose,garmentFit?.moveRearCollar?fittedContacts:undefined);
    }
    previousPose={...pose};
    const frontHair=advanced&&!headOnly&&d.size[1]>768?frame.frontHair:undefined;
    let plate=null;
    if(jewelLayer)plate=jewelLayer({size:d.size,pose,projectNeck,garmentId:jewelGarmentId,photographicEarOcclusion:advanced,
     photographicNeckOcclusion:advanced,splitNeckPlates:true,projectEarHair});
    const necklaceNeedsSkin=fittedShirtFacing&&Boolean(plate?.front)&&!usesShoulderSkin;
    const units=[gl.TEXTURE0,gl.TEXTURE1,gl.TEXTURE2,gl.TEXTURE3];
    if(plate)units.push(gl.TEXTURE4,gl.TEXTURE5);
    if(frontHair||lockSource)units.push(gl.TEXTURE6);
    if(usesShoulderSkin||necklaceNeedsSkin)units.push(gl.TEXTURE7);
    if(needsHeadPhoto)units.push(gl.TEXTURE8);
    if(projectShirtBand)units.push(gl.TEXTURE9);
    const active=gl.getParameter(gl.ACTIVE_TEXTURE),bindings=[];for(const unit of units){gl.activeTexture(unit);bindings.push(gl.getParameter(gl.TEXTURE_BINDING_2D));}
    const oldDither=gl.isEnabled(gl.DITHER),oldProgram=gl.getParameter(gl.CURRENT_PROGRAM),oldVAO=gl.getParameter(gl.VERTEX_ARRAY_BINDING),oldFbo=gl.getParameter(gl.FRAMEBUFFER_BINDING);gl.disable(gl.DITHER);
    try{
     gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);gl.disable(gl.SCISSOR_TEST);gl.colorMask(true,true,true,true);gl.depthMask(false);gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);gl.blendEquation(gl.FUNC_ADD);
     gl.useProgram(program);
     gl.uniform1i(u.framedPortrait,framedPortrait?1:0);
     gl.uniform1f(u.portraitPixelScale,framedPortrait?768/frame.width:1);
     gl.uniform1i(u.headPhoto,needsHeadPhoto?8:0);
     if(needsHeadPhoto){
      gl.activeTexture(gl.TEXTURE8);
      gl.bindTexture(gl.TEXTURE_2D,frame.texture);
     }
     let contactX;
     if(turn){
      gl.uniform4f(u.neckTurnLateral,...turn.lateral);
      gl.uniform4f(u.neckTurnJaw,...turn.jaw);
      gl.uniform3f(u.neckTurnVertical,...turn.vertical);
      gl.uniform2f(u.neckUnderJaw,...turn.underJaw);
      const contactBySide=patches?.neckSkinContact??frame.neckSkinContact??(frame.alternatePhoto?undefined:d.neckSkinContact);
      const yaw=pose.yaw??0;
      const contactSide=yaw>0?'left':'right';
      const contact=contactBySide===false?undefined:contactBySide?.[contactSide];
      const opacity=turn.jawCurve&&contact?
       neckSkinContactProgress(yaw,pose.yawLimit,contact[4],neckContactFadeEnd,neckContactFadeCurve):0;
      gl.uniform1f(u.neckContactOpacity,opacity);
      if(contact){
       const [rimOffset,donorDepth,depth,donorInset]=contact;
       contactX=turn.underJaw[0]+rimOffset;
       gl.uniform4f(u.neckSkinContact,contactX,donorDepth,depth,donorInset);
       const pivot=neckContactPivotEnd===neckContactFadeEnd?opacity:
        neckSkinContactProgress(yaw,pose.yawLimit,contact[4],neckContactPivotEnd,neckContactFadeCurve);
       gl.uniform1f(u.neckContactPivotSlope,Math.tan(neckContactPivotRadians[contactSide]*(1-pivot)));
       const shadow=neckContactShadow?.[contactSide]??1;
       const [shadowGain,shadowFalloff]=Array.isArray(shadow)?shadow:[shadow,18];
       gl.uniform2f(u.neckContactShadow,shadowGain,shadowFalloff);
       gl.uniform1i(u.neckContactMatchLight,patches?.neckContactMatchLight===true?1:0);
       gl.uniform1i(u.neckContactFollowPhoto,Number(patches?.neckContactFollowPhoto?.includes(contactSide)??false));
       gl.uniform1i(u.neckContactFeather,Number(patches?.neckContactFeather?.includes(contactSide)??false));
       gl.uniform1f(u.neckContactFeatherWidth,neckContactFeatherWidth?.[contactSide]??13);
       gl.uniform1f(u.neckContactRimDonorInset,neckContactRimDonorInset?.[contactSide]??0);
       gl.uniform1f(u.neckContactUpperReach,neckContactUpperReach?.[contactSide]??0);
       gl.uniform1f(u.neckContactNotchReach,neckContactNotchReach?.[contactSide]??0);
       const fill=neckContactRimFill?.[contactSide];
       gl.uniform3f(u.neckContactRimFill,fill?.[0]??0,fill?.[1]??0,fill?.[2]??0);
       gl.uniform1i(u.neckContactCleanRim,Number(patches?.neckContactCleanRim?.includes(contactSide)??false));
       gl.uniform1i(u.neckContactPreserveJaw,Number(patches?.neckContactPreserveJaw?.includes(contactSide)??false));
      }else gl.uniform4f(u.neckSkinContact,0,0,0,0);
      const fillUnderJaw=patches?.fillUnderJaw;
      const fillOnThisSide=typeof fillUnderJaw==='boolean'?fillUnderJaw:fillUnderJaw?.[contactSide];
      gl.uniform1i(u.fillUnderJaw,fillOnThisSide===false?0:1);
     }else{
      gl.uniform4f(u.neckTurnLateral,0,0,0,0);
      gl.uniform4f(u.neckTurnJaw,0,0,0,0);
      gl.uniform3f(u.neckTurnVertical,0,0,0);
      gl.uniform2f(u.neckUnderJaw,0,0);
      gl.uniform1i(u.fillUnderJaw,0);
      gl.uniform1f(u.neckContactOpacity,0);
     }
     if(turn?.cheekEar){
      gl.uniform4f(u.cheekEarFrame,...turn.cheekEar.frame);
      gl.uniform4f(u.cheekEarShape,...turn.cheekEar.shape);
      const side=turn.cheekEar.shape[2]<0?'left':'right';
      gl.uniform3f(u.cheekEarJoin,...(cheekEarJoin?.[side]??[0,0,0]));
     }else gl.uniform4f(u.cheekEarShape,0,0,0,0);
     if(turn?.jawCurve){
      gl.uniform4f(u.jawFrame,...turn.jawCurve.frame);
      gl.uniform4f(u.jawFit,...turn.jawCurve.fit);
      gl.uniform3fv(u.jawKnots,turn.jawCurve.knots);
     }else gl.uniform4f(u.jawFit,0,0,0,0);
     gl.uniform2f(u.rearShoulders,...shoulderSides);
     gl.uniform2f(u.rearReach,...rearReach);
     const projectedRearStart=rearStart.map((row,side)=>{
      if(row===738||!(pose.pitch||pose.roll))return row;
      const anchor=[(side===0?248:520)/768,row/768];
      // Follow an early cut lifted by the pose, retaining the overlap
      // when the photographed lock moves farther down.
      return Math.min(row,768*(projectHairPoint?.(anchor,'rear')??projectSurfacePoint(anchor))[1]);
     });
     gl.uniform2f(u.rearStart,...projectedRearStart);
     gl.uniform1i(u.rearShoulderUnderlap,patches?.rearShoulderUnderlap===true?1:0);
     gl.uniform2f(u.garmentShoulders,...garmentShoulders);
     gl.uniform2f(u.garmentFrontRim,...garmentFrontRim);
     gl.uniform1i(u.wardrobeCoverage,wardrobeCoverage?1:0);
     gl.uniform1i(u.wardrobeCollar,collarFit==='behind-neck'?1:collarFit==='wrap-neck'?2:0);
     gl.uniform1i(u.shirtBandMode,shirtBandMode);
     gl.uniform1i(u.rightNeckRimMode,rightNeckRimMode);
     // In strong tilt the projected photograph already owns this handoff.
     const tilt=Math.hypot(pose.pitch??0,1.5*(pose.roll??0));
     const handoffFade=Math.max(0,Math.min(1,(tilt-2.5)/5));
     let handoffWeight=1-handoffFade*handoffFade*(3-2*handoffFade);
     if(rightNeckRimMode===4&&patches?.rearShoulderUnderlap){
      // Fade the loose-hair repair as the lining comes into view.
      const turnFade=Math.max(0,Math.min(1,(Math.abs((pose.yaw??0)-1)-6)/5));
      handoffWeight*=1-turnFade*turnFade*(3-2*turnFade);
     }
     gl.uniform1f(u.rightNeckHandoffWeight,handoffWeight);
     gl.uniform1i(u.rearCollarOverHair,rearCollarOverHair?1:0);
     gl.uniform1i(u.keepPhotoNeckRim,exposedNeck&&patches?.keepPhotoNeckRim===true?1:0);
     gl.uniform1i(u.shirtBand,projectShirtBand?9:0);
     if(projectShirtBand){gl.activeTexture(gl.TEXTURE9);gl.bindTexture(gl.TEXTURE_2D,textures.base);}
     const neckTone=patches?.neckTone;
     if(neckTone){
      const [x,y,rx,ry,lift,yawBias=0]=neckTone;
      const [px,py]=projectNeck([x,y]);
      const yaw=Math.max(-1,Math.min(1,(pose.yaw??0)/14));
      gl.uniform1f(u.neckToneLift,lift*(1-yawBias*(1+yaw))/255);
      gl.uniform4f(u.neckTonePatch,px,py,rx,ry);
     }else gl.uniform1f(u.neckToneLift,0);
     const shoulderShadow=openNeck?patches?.bareShoulderShadow:undefined;
     const shoulderHandoff=openNeck?patches?.bareShoulderHandoff:undefined;
     gl.uniform4f(u.bareShoulderHandoff,...(shoulderHandoff??[0,0,0,0]));
     let shoulderRows=[0,0,0,0];
     if(!collar&&shoulderHandoff&&patches?.rearShoulderUnderlap&&((pose.pitch??0)||(pose.roll??0))){
      // Bind the old cut to the rear hair that actually carried it in the photo.
      const project=projectHairPoint??projectSurfacePoint;
      const at=(x,y)=>768*project([x/768,y/768],'rear')[1];
      const left=at(235,688),right=at(520,698);
      shoulderRows=[left-688,(left-at(175,688))/60,right-698,(at(590,698)-right)/70];
     }
     gl.uniform4f(u.v03ShoulderRows,...shoulderRows);
     if(shoulderPhotoHandoff){
      const [left,right,top,bottom]=shoulderPhotoHandoff;
      const center=(left+right)/2;
      const at=(x,y,axis)=>768*projectSurfacePoint([x/768,y/768])[axis];
      gl.uniform4f(u.shoulderPhotoHandoff,at(left,top,0),at(right,top,0),at(center,top,1),at(center,bottom,1));
     }else gl.uniform4f(u.shoulderPhotoHandoff,0,0,0,0);
     gl.uniform4f(u.bareShoulderShadow,...(shoulderShadow??[0,0,0,0]));
     const napeTurn=Math.max(0,Math.min(1,(-(pose.yaw??0)-2)/7));
     gl.uniform1f(u.bareNapeShadowWeight,bareNapeShadow?napeTurn*napeTurn*(3-2*napeTurn):0);
     gl.uniform4f(u.bareNapeShadow,...projectPatch(bareNapeShadow,projectSurfacePoint));
     gl.uniform1f(u.bareNapeRimWeight,bareNapeRim?napeTurn*napeTurn*(3-2*napeTurn):0);
     gl.uniform4f(u.bareNapeRim,...projectPatch(bareNapeRim,projectSurfacePoint));
     if(bareNapeMatch){
      const [x,y,rx,ry]=bareNapeMatch;
      const [px,py]=projectNeck([x,y]);
      gl.uniform4f(u.bareNapeMatch,px,py,rx,ry);
     }else gl.uniform4f(u.bareNapeMatch,0,0,0,0);
     if(wardrobeCoverage){
      const {follow,rim}=collar.rig,lift=pose.bodyLift??0;
      const rimPoint=([x,y])=>{
       const [dx,dy]=garmentAnchorOffset(collar.rig,projectSurfacePoint,x,y,lift);
       const px=x+follow*dx,py=y+lift+follow*dy;
       return [turn?neckTurnX(px,py,turn):px,py];
      };
      gl.uniform4f(u.wardrobeRim,...rimPoint(rim[0]),...rimPoint(rim.at(-1)));
     }else gl.uniform4f(u.wardrobeRim,0,0,0,0);
     gl.uniform2f(u.frontLockJoin,joinStart,joinEnd);
     gl.uniform2f(u.rearFlow,...rearFlow);
     gl.uniform3f(u.exposedNeck,exposedNeck?projectSurfacePoint([exposedNeck.center/768,685/768])[0]*768:0,leftSkinInset,rightSkinInset);
     const neckPhoto=patches?.photographedNeck;
     const neckPhotoCenter=neckPhoto?projectSurfacePoint([neckPhoto[0]/768,neckPhoto[1]/768]):[0,0];
     gl.uniform2f(u.photographedNeck,neckPhotoCenter[0]*768,neckPhotoCenter[1]*768);
     gl.uniform2f(u.rearJoinY,...(patches?.rearJoinY??[655,682]));
     if(shoulderTone){
      const [x,y,rx,ry,lift]=shoulderTone;
      const [px,py]=projectNeck([x,y]);
      gl.uniform4f(u.shoulderToneRest,x,y,rx,ry);
      gl.uniform4f(u.shoulderToneProjected,px,py,rx,ry);
      gl.uniform1f(u.shoulderToneLift,lift/255);
     }else{
      gl.uniform4f(u.shoulderToneProjected,0,0,0,0);
      gl.uniform1f(u.shoulderToneLift,0);
     }
     gl.uniform4f(u.neckShadowPatch,...projectPatch(patches?.shadow,projectSurfacePoint));
     gl.uniform4f(u.garmentPortraitTrim,...(garmentFit?.portraitTrim??[0,0,0,0]));
     gl.uniform4f(u.neckOverlapPatch,...projectPatch(patches?.overlap,projectSurfacePoint));
     const upperNeckTone=projectPatch(patches?.upperNeckTone,projectSurfacePoint);
     gl.uniform4f(u.upperNeckTone,...upperNeckTone);
     const shadowLiftRegion=projectPatch(shadowLift,projectSurfacePoint);
     gl.uniform4f(u.photoNeckShadowRegion,...shadowLiftRegion);
     gl.uniform1f(u.photoNeckShadowLift,(shadowLift?.[4]??0)/255);
     const shadowDetail=patches?.neckShadowDetail;
     const detailRegion=projectPatch(shadowDetail,projectSurfacePoint);
     gl.uniform4f(u.neckShadowDetail,...detailRegion);
     const donorOffset=patches?.neckShadowDetailDonor;
     gl.uniform1i(u.neckShadowDetailReduce,shadowDetail&&donorOffset&&patches?.neckShadowDetailReduce===true?1:0);
     if(shadowDetail&&donorOffset){
      const [x,y]=projectSurfacePoint([(shadowDetail[0]+donorOffset[0])/768,(shadowDetail[1]+donorOffset[1])/768]);
      gl.uniform2f(u.neckShadowDetailDonor,x*768-detailRegion[0],y*768-detailRegion[1]);
     }else gl.uniform2f(u.neckShadowDetailDonor,0,0);
     const neckShadowBand=projectPatch(patches?.neckShadowBand,projectSurfacePoint);
     gl.uniform4f(u.neckShadowBand,...neckShadowBand);
     gl.uniform4f(u.garmentForegroundOverlap,...projectPatch(garmentFit?.foregroundOverlap,projectSurfacePoint));
     if(tipTrimUV)gl.uniform4f(u.garmentTipTrim,...tipTrimUV);
     gl.uniform1i(u.coverSkinUnderForeground,garmentFit?.coverSkinUnderForeground===true?1:0);
     gl.uniform1i(u.coverCollarRearHair,garmentFit?.coverRearHair===true?1:0);
     gl.uniform1i(u.coverCollarSkin,patches?.coverCollarSkin===true?1:0);
     const leftRimRegion=projectPatch(leftRim,projectSurfacePoint);
     gl.uniform4f(u.leftNeckRim,...leftRimRegion);
     gl.uniform4f(u.leftShoulderRimTone,...(leftShoulderRimTone??[0,0,0,0]));
     gl.uniform4f(u.leftRearShoulderJoin,...(leftRearShoulderJoin??[0,0,0,0]));
     const photoEdgeRegion=projectPatch(photoNeckEdgeTrim,projectSurfacePoint);
     gl.uniform4f(u.photoNeckEdgeTrim,...photoEdgeRegion);
     gl.uniform1f(u.photoNeckEdgeMaxTrim,photoNeckEdgeTrim?.[4]??0);
     let rimTangent=[0,0];
     if(leftRim&&leftRimTangent){
      const [x,y]=projectSurfacePoint([(leftRim[0]+leftRimTangent[0])/768,(leftRim[1]+leftRimTangent[1])/768]);
      rimTangent=[x-leftRimRegion[0]/768,leftRimRegion[1]/768-y];
     }
     gl.uniform2f(u.leftNeckRimTangent,...rimTangent);
     gl.uniform1i(u.photoRimKnotCount,photoRimKnots?photoRimKnots.length/2:0);
     if(photoRimKnots){
      gl.uniform1f(u.photoRimInset,photoRimInset);
      gl.uniform1f(u.photoRimSide,photoRimSide);
      for(const [i,[x,y]] of photoRimPoints.entries()){
       const [px,py]=projectSurfacePoint([x/768,y/768]);
       photoRimKnots[2*i]=(photoRimSide===1?px:1-px)*768;
       photoRimKnots[2*i+1]=py*768;
      }
      gl.uniform2fv(u.photoNeckRim,photoRimKnots);
     }
     gl.uniform4f(u.leftNeckOutline,...(leftNeckOutline??[0,0,0,0]));
     gl.uniform4f(u.rightNeckOutline,...(rightNeckOutline??[0,0,0,0]));
     gl.uniform4f(u.skinRecovery,...(skinRecovery??[0,0,0,0]));
     gl.uniform4f(u.rearFiberPatch,...projectPatch(patches?.fiber,point=>projectHairPoint?.(point,'rear')??projectSurfacePoint(point)));
     if(lockTrim){
      gl.uniform4f(u.frontLockTrim,...lockTrim);
      const [x,y,rx,ry]=projectPatch(lockTrim,point=>projectHairPoint?.(point,'front')??projectSurfacePoint(point));
      gl.uniform4f(u.frontLockSkin,x,y,rx+4,ry+5);
     }else gl.uniform4f(u.frontLockSkin,0,0,0,0);
     if(shoulderWidth){
      gl.uniform1f(u.leftShoulderWidth,shoulderWidth);
      gl.uniform4f(u.leftShoulderHeights,...shoulderHeights);
     }else gl.uniform1f(u.leftShoulderWidth,0);
     gl.uniform1i(u.shoulderSkin,usesShoulderSkin?7:0);
     gl.uniform1i(u.hasFrontLocks,0);
     gl.uniform1i(u.frontLocks,frontHair?6:0);
     if(frontHair||lockSource){
      gl.activeTexture(gl.TEXTURE6);
      updateLocks(frontHair);
      gl.bindTexture(gl.TEXTURE_2D,textures.base);
     }
     gl.clearColor(0,0,0,0);
     // A framed portrait has no body matte or garment. These textures start clear.
     if(!framedPortrait){
      gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,textures.mask,0);gl.viewport(0,0,768,768);gl.clear(gl.COLOR_BUFFER_BIT);gl.uniform2f(u.viewport,768,768);if(!headOnly)drawGeometry(cut,alternate?textures.alternateCut:textures.cut,1);
     }
     gl.uniform1i(u.hasJewels,plate?.ears?1:0);gl.uniform1i(u.jewels,plate?.front||plate?.back?4:0);gl.uniform1i(u.jewelNeckHairMasked,plate?.neckHairMasked?1:0);
     gl.uniform1i(u.ears,plate?.ears?5:0);
     gl.uniform1i(u.earHairMask,plate?.earHairMask?1:0);
     gl.uniform1i(u.neckHairMask,plate?.neckHairMask?1:0);
     const [leftEar,rightEar]=plate?.earPatches??[];
     const emptyEar=[0,0,2,0];
     gl.uniform4fv(u['earPatches[0]'],[...(leftEar??emptyEar),...(rightEar??emptyEar)]);
     if(plate){
      gl.activeTexture(gl.TEXTURE4);
      const premultiply=gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
      try{
       gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
       if(plate.back)uploadJewel('rearJewels',plate.back);
       if(plate.front)uploadJewel('jewels',plate.front);
       if(plate.ears){gl.activeTexture(gl.TEXTURE5);uploadJewel('ears',plate.ears);}
      }
      finally{gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,premultiply);}
     }
     if(!framedPortrait){
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,textures.guide,0);gl.viewport(0,0,768,768);gl.clear(gl.COLOR_BUFFER_BIT);if(!headOnly&&guide)drawGeometry(guide,alternate?textures.alternateSkinGuide:textures.skinGuide,0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,textures.cloth,0);gl.viewport(0,0,...d.size);gl.clear(gl.COLOR_BUFFER_BIT);gl.uniform2f(u.viewport,...d.size);if(!headOnly)drawGeometry(front,textures.front,tipTrimUV?11:0);
     }
     if(projectShirtBand){
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,textures.shirtBand,0);
      gl.activeTexture(gl.TEXTURE9);gl.bindTexture(gl.TEXTURE_2D,textures.base);
      gl.clear(gl.COLOR_BUFFER_BIT);drawGeometry(rearGeometry,textures.rear,0,rearUV);
      gl.activeTexture(gl.TEXTURE9);gl.bindTexture(gl.TEXTURE_2D,textures.shirtBand);
     }
     if(locks.length)drawFrontLocks(frame.time,pose);
     if(usesShoulderSkin||necklaceNeedsSkin){
      gl.activeTexture(gl.TEXTURE7);
      if(!textures.shoulderSkin){
       const premultiply=gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
       try{textures.shoulderSkin=ownTexture({rect:shoulderSkinRect,pixels:null});}
       finally{gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,premultiply);}
      }
      gl.bindTexture(gl.TEXTURE_2D,textures.base);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,textures.shoulderSkin,0);
      gl.viewport(0,0,...d.size);gl.clear(gl.COLOR_BUFFER_BIT);
      drawGeometry(mesh,textures.neck,4,neckUV,mesh.indices,gl.TRIANGLES,volume.shade,(exposedNeck||bareNapeMatch||bareNapeRim)?frame.texture:null);
      gl.activeTexture(gl.TEXTURE7);gl.bindTexture(gl.TEXTURE_2D,textures.shoulderSkin);
     }
     gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight);gl.clear(gl.COLOR_BUFFER_BIT);gl.uniform2f(u.viewport,...size);
     if(plate?.back){
      gl.activeTexture(gl.TEXTURE4);gl.bindTexture(gl.TEXTURE_2D,textures.rearJewels);
      drawGeometry(necklaceGeometry(plate.rearNeckRect??plate.neckRect),frame.texture,8);
     }
     if(!headOnly){
      if(rearReach.some(Boolean))drawGeometry(screen,frame.texture,10);
      for(const h of hair.filter(h=>h.descriptor.layer==='rear'))drawGeometry(h,textures[h.descriptor.image],0);
      drawGeometry(base,textures.base,0);
      if(rearCollar)drawGeometry(rearCollar,textures.rear,0,rearUV);
      drawGeometry(mesh,textures.neck,volume?4:0,neckUV,mesh.indices,gl.TRIANGLES,volume?.shade,(exposedNeck||bareNapeMatch||bareNapeRim)?frame.texture:null);
     }
     if(framedPortrait){
      const [left,right,top]=framedCorrectionBounds(turn,contactX,upperNeckTone,detailRegion,neckShadowBand,shadowLiftRegion,leftRimRegion,rimTangent,photoEdgeRegion,photoRimKnots,photoRimSide);
      const {drawingBufferWidth:width,drawingBufferHeight:height}=gl;
      const x0=Math.floor(left*width/768),x1=Math.ceil(right*width/768);
      const y=height-Math.floor(top*height/768);
      // Draw the correction once and fill the rest with the photographic copy.
      gl.enable(gl.SCISSOR_TEST);
      try{
       gl.scissor(x0,0,x1-x0,y);
       drawGeometry(screen,frame.texture,2);
       gl.useProgram(photoProgram);
       gl.uniform2f(photoUniforms.viewport,...size);
       gl.uniform1i(photoUniforms.neckGeometry,0);
       gl.uniform1i(photoUniforms.image,0);
       const copy=(x,y,w,h)=>{
        if(w<=0||h<=0)return;
        gl.scissor(x,y,w,h);
        gl.drawElements(gl.TRIANGLES,screen.indices.length,gl.UNSIGNED_SHORT,0);
       };
       copy(0,y,width,height-y);
       copy(0,0,x0,y);
       copy(x1,0,width-x1,y);
      }finally{
       gl.disable(gl.SCISSOR_TEST);
       gl.useProgram(program);
      }
     }else drawGeometry(screen,frame.texture,2);
     if(plate?.front){
      gl.activeTexture(gl.TEXTURE4);gl.bindTexture(gl.TEXTURE_2D,textures.jewels);
      if(necklaceNeedsSkin)gl.uniform1i(u.shoulderSkin,7);
      // Source-atop keeps the avatar alpha intact, including at antialiased edges.
      gl.blendFuncSeparate(gl.DST_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ZERO,gl.ONE);
      try{drawGeometry(necklaceGeometry(plate.neckRect),frame.texture,7);}
      finally{
       gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
       if(necklaceNeedsSkin)gl.uniform1i(u.shoulderSkin,0);
      }
     }
     if(!headOnly)for(const h of hair.filter(h=>h.descriptor.layer==='front'))drawGeometry(h,textures[h.descriptor.image],0);
     if(readWireframe())drawGeometry(mesh,framedPortrait?textures.base:textures.neck,3,neckUV,lineIndices,gl.LINES);
     if(!headOnly&&readGarmentMask()){gl.disable(gl.BLEND);drawGeometry(screen,frame.texture,6);}
    }finally{gl.bindFramebuffer(gl.FRAMEBUFFER,oldFbo);gl.useProgram(oldProgram);gl.bindVertexArray(oldVAO);for(const[i,unit]of units.entries()){gl.activeTexture(unit);gl.bindTexture(gl.TEXTURE_2D,bindings[i]);}gl.activeTexture(active);if(oldDither)gl.enable(gl.DITHER);}
   },
   dispose(){if(disposed)return;disposed=true;for(const t of owned)gl.deleteTexture(t);releasePortraitProgram(gl,program);if(photoProgram)releasePortraitProgram(gl,photoProgram);gl.deleteVertexArray(vao);for(const b of[vb,uvb,gainb,ib])gl.deleteBuffer(b);gl.deleteFramebuffer(fbo);},
  });
 };
}
