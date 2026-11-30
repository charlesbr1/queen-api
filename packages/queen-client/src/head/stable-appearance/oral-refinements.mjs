/** Independent material refinements. All distances use the native mouth chart;
 * no screen-space offsets, history, random seeds, or additional textures. */
const keys = ['cavity', 'tongue', 'lowerTeeth', 'corners'];
export function resolveOralRefinements(options, enabled = true) {
  if (options !== undefined && (options === null || typeof options !== 'object' || Array.isArray(options))) {
    throw new TypeError('Invalid oral refinements');
  }
  for (const [key, value] of Object.entries(options ?? {})) {
    if (!keys.includes(key) || typeof value !== 'boolean') throw new TypeError('Invalid oral refinement: ' + key);
  }
  return Object.fromEntries(keys.map(key => [key, enabled && (options?.[key] ?? true)]));
}
export function oralRefinementVector(options) { return keys.map(key => options[key] ? 1 : 0); }
export function lowerDentalReveal(opening, enabled) {
  if (!Number.isFinite(opening)) throw new TypeError('Finite oral opening required');
  const t = Math.max(0, Math.min(1, (opening - .25) / .60));
  return enabled ? .010 * t * t * (3 - 2 * t) : 0;
}

export const ORAL_REFINEMENT_UNIFORMS = `
uniform vec4 oralRefinements;
uniform vec3 oralTissueTone;
uniform float lowerDentalReveal;
`;
export const ORAL_REFINEMENT_GLSL = `
// Low-frequency radiance in the recessed head chart. The front floor and
// walls receive a little reflected tissue colour; the upper recess stays dark.
vec3 recessedOralLight(vec2 p,float top,float bottom){
 float v=clamp((p.y-top)/max(bottom-top,.001),0.,1.);
 float centre=exp(-pow((p.x+.025)/.36,2.));
 float floorBounce=smoothstep(.12,.85,v)*centre;
 float wallBounce=exp(-pow((abs(p.x)-.29)/.12,2.))*sin(3.14159265*v);
 // Broad reflected floor light connects the dorsum to the rear walls.
 // It vanishes at the upper recess, so no pink strip returns below enamel.
 float rearBounce=exp(-pow((p.x-.035)/.30,2.))*smoothstep(.04,.34,v)*(1.-smoothstep(.56,.92,v));
 return oralTissueTone*(.080*floorBounce+.030*wallBounce+.024*rearBounce);
}
vec4 illuminateOralVoid(vec4 surface,vec3 bounce,vec3 base,float gain){
 vec3 rgb=surface.rgb/max(surface.a,.00001);
 float voidMask=1.-smoothstep(.065,.22,max(rgb.r,max(rgb.g,rgb.b)));
 // Only low-valued source void can receive this bounce. Enamel and pink
 // tongue detail retain their own shading and premultiplied coverage.
 surface.rgb+=bounce*surface.a*voidMask*gain;
 return surface+vec4(base+bounce,1.)*(max(0.,1.-surface.a)*gain);
}
// Two broad, unequal lobes and a shallow central groove. Derivatives of this
// smooth height field provide normals independently of the photographic grain.
float tongueVolumeLight(float x,float v){
 float left=exp(-pow((x+.115)/.125,2.));
 float right=.80*exp(-pow((x-.115)/.135,2.));
 float groove=.30*exp(-pow((x+.008)/.050,2.));
 float longShape=exp(-pow((v-.57)/.32,2.));
 float dx=.036*longShape*(-2.*(x+.115)/.015625*left-2.*(x-.115)/.018225*right+2.*(x+.008)/.0025*groove);
 float dv=.036*(left+right-groove)*longShape*(-2.*(v-.57)/.1024)/.15;
 vec3 normal=normalize(vec3(-dx,-dv,1.)),light=normalize(vec3(-.35,-.40,1.));
 return clamp((.55+.45*max(0.,dot(normal,light)))/(.55+.45*light.z),.85,1.12);
}
float tongueRearRelief(float x){
 float left=exp(-pow((x+.12)/.12,2.)),right=.72*exp(-pow((x-.12)/.13,2.));
 return .012*(left+right-.25*exp(-pow(x/.05,2.)))*(1.-smoothstep(.27,.39,abs(x)));
}
float softCommissureCoverage(float x,float gain){
 // Replace only the last few percent of the aperture by the already sampled
 // lip tissue. No blur of teeth, no displacement of the outer vermilion.
 float tipDistance=.5-abs(x);
 return 1.-.72*gain*(1.-smoothstep(0.,.035,tipDistance));
}
`;
