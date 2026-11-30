export const EYE_GLOBE_RADIUS=.48;
const targetDistanceInEyeSeparations=7;
export const EYE_GAZE_SCALE=Object.freeze([.20,.14]);

/** The controls address a common target in front of the face. Subtract the
 * target's neutral direction per eye so the measured photograph owns the
 * resting vergence. Unlike one shared translation, off-axis deltas vary
 * with each measured eye's position relative to that target. */
export function binocularGazeOffset(horizontal,vertical,frame,pair,out){
 const x=horizontal*EYE_GAZE_SCALE[0],y=-vertical*EYE_GAZE_SCALE[1];
 out[0]=x;out[1]=y;
 if(!frame||pair?.length!==2||(x===0&&y===0))return out;
 const [a,b]=pair,dx=b[0]-a[0],dy=b[1]-a[1],separation=Math.hypot(dx,dy);
 if(separation<=8)return out;
 const sign=Math.abs(a[0]-frame[0])<Math.abs(b[0]-frame[0])?-1:1;
 const distance=2*targetDistanceInEyeSeparations*separation;
 const ox=sign*dx/distance,oy=sign*dy/distance;
 const z=Math.sqrt(EYE_GLOBE_RADIUS*EYE_GLOBE_RADIUS-x*x-y*y);
 const tx=x/z-ox,ty=y/z-oy;
 const front=Math.hypot(ox,oy,1),target=Math.hypot(tx,ty,1);
 out[0]=EYE_GLOBE_RADIUS*(tx/target+ox/front);
 out[1]=EYE_GLOBE_RADIUS*(ty/target+oy/front);
 return out;
}

/** Local optical corrections relative to the neutral photograph. The atlas
 * already contains the frontal corneal distortion; only the change of view
 * is traced. Work in units of the observed iris radius. */
export const OCULAR_OPTICS_GLSL=`
vec2 gazeLidFollow(vec2 rest,float x){
 float gap=rest.y-rest.x;
 if(gap<=0.)return rest;
 float support=(1.-smoothstep(.12,.5,abs(x)))*(1.-smoothstep(.45,1.,amount));
 // The upper lid accompanies downward rotations more strongly, avoiding a
 // strip of white above an iris that would otherwise look startled.
 float upper=clamp(gazeOffset.y*(gazeOffset.y>0.?.64:.38),-.041,.071)*support;
 float lower=clamp(gazeOffset.y*.18,-.022,.022)*support;
 return vec2(min(rest.x+upper,rest.y+lower-.18*gap),rest.y+lower);
}
vec2 refractedIrisPoint(vec2 q,float radial2){
 const float cornealRadius=1.38;
 const float airToCornea=.752;
 vec2 surfaceXY=q/cornealRadius;
 float surfaceZ=sqrt(max(.05,1.-radial2/(cornealRadius*cornealRadius)));
 vec3 normal=vec3(surfaceXY,surfaceZ);
 vec3 front=refract(vec3(0.,0.,-1.),normal,airToCornea);
 vec3 oblique=refract(normalize(vec3(gazeOffset/${EYE_GLOBE_RADIUS},-1.)),normal,airToCornea);
 float depth=.11+max(0.,surfaceZ-.689)*cornealRadius;
 vec2 delta=depth*(oblique.xy/max(.2,-oblique.z)-front.xy/max(.2,-front.z));
 return q+clamp(delta,vec2(-.14),vec2(.14));
}
vec2 scleraSurfacePoint(vec2 sourcePoint,vec2 p,vec2 photoLid){
 // Veins belong to the curved globe. Transport their texture while tapering
 // to the stationary rim and lacrimal tissue where the donor meets the lid.
 vec2 radial=(sourcePoint-referencePupil.xy)/${EYE_GLOBE_RADIUS};
 float forward=sqrt(max(0.,1.-dot(radial,radial)));
 float lidRoom=min(p.y-photoLid.x,photoLid.y-p.y);
 float support=smoothstep(.019,.067,lidRoom)*(1.-smoothstep(.32,.46,abs(sourcePoint.x)));
 return sourcePoint-gazeOffset*(.22+.19*forward)*support;
}
float ocularMaterialWeight(){
 // Keep the photographic rest pose dominant while avoiding a material
 // switch between an almost motionless fixation and its first small shift.
 return mix(.28,1.,smoothstep(0.,.015,max(length(gazeOffset),cornealReflectionDisplacement())));
}
float ocularWetRim(vec2 p,vec2 lid,float pixelFootprint){
 float distance=lid.y-p.y;
 float footprint=max(.002,pixelFootprint);
 float ribbon=1.-smoothstep(.002,.012+footprint,abs(distance-.011));
 float visible=smoothstep(.02,.065,lid.y-lid.x)*(1.-smoothstep(.30,.48,abs(p.x)));
 return .038*ribbon*visible*min(1.,.011/footprint);
}
`;
