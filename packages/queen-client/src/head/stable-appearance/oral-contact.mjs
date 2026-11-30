/** Inner oral contact only. The lip contours, pigment calibration and dental
 * coordinates stay authoritative. The wet edge masks the material behind the
 * lips; its support fades out before a sealed/subpixel aperture. */
export function oralContactRecess(frame,target,rotate){
 const length=Math.hypot(frame[2],frame[3]),den=target[2]**2+target[3]**2;
 if(!Number.isFinite(length+den)||length<=0||den<=0)throw new RangeError('Invalid oral contact frame');
 const delta=rotate([0,0,.025*length]);
 if(delta?.length!==2||!delta.every(Number.isFinite))throw new RangeError('Invalid oral contact projection');
 return [(delta[0]*target[2]+delta[1]*target[3])/den,(-delta[0]*target[3]+delta[1]*target[2])/den];
}
export const ORAL_CONTACT_GLSL=`
uniform bool oralContact;
uniform vec2 oralLipRecess;
vec3 oralContactColor(vec3 oral,vec3 lipEdge,vec2 p,vec2 bounds,float aa,float softenLower){
 float gap=max(0.,bounds.y-bounds.x);
 float contactGain=smoothstep(.04,.20,oralOpening)*smoothstep(4.*aa,9.*aa,gap);
 if(contactGain==0.)return oral;
 // The inner edge is a narrow, shaded continuation of the photographed lip,
 // not an enlargement of the outer vermilion or a new opening curve.
 float upperDistance=max(0.,p.y-bounds.x),lowerDistance=max(0.,bounds.y-p.y);
 float upperDepth=min(.010+max(0.,oralLipRecess.y),.12*gap);
 // Restrict the softer wet contact to the central lower tissue. Enamel
 // and the dark side commissures keep their existing contact treatment.
 float lowerSoft=softenLower*(1.-smoothstep(.30,.44,abs(p.x)))*(1.-smoothstep(.30,.48,max(oral.g,oral.b)))*smoothstep(1.38,1.62,oral.r/max(oral.g,.005));
 float lowerDepth=min(.020+max(0.,-oralLipRecess.y),.12*gap);
 float upperRim=1.-smoothstep(0.,upperDepth,upperDistance);
 float lowerRim=1.-smoothstep(0.,lowerDepth,lowerDistance);
 float rim=max(upperRim,lowerRim)*contactGain*.85;
 // Contact shadow has a bounded reach in mouth units, independent of the
 // total aperture height. Central enamel keeps its photographed brightness.
 float topContact=1.-smoothstep(0.,.035,upperDistance);
 float bottomContact=1.-smoothstep(0.,mix(.030,.014,lowerSoft),lowerDistance);
 vec3 shaded=oral*(1.-max(.14*topContact,mix(.14,.030,lowerSoft)*bottomContact)*contactGain);
 float wetGain=mix(.55,.89,lowerSoft*lowerRim);
 vec3 result=mix(shaded,lipEdge*wetGain,rim);
 float corner=oralRefinements.w*lipFlex*smoothstep(.34,.48,abs(p.x))*contactGain;
 float darkness=1.-smoothstep(.045,.18,max(result.r,max(result.g,result.b)));
 return mix(result,max(result,lipEdge*.17),.35*corner*darkness);
}
`;
