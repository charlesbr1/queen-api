const smooth=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};

/** Bounded apparent thickness response. Rounded seals retain their calibration. */
export function lipTissueGain(opening,width){
 if(!Number.isFinite(opening)||!Number.isFinite(width))throw new TypeError('Finite lip pose required');
 return smooth(.10,.45,opening)*(1-smooth(0,.60,-width));
}

/** Inverse of an outer-edge adjustment; the entire oral aperture is identity. */
export function lipTissuePhotoY(y,live,outer,delta,noseFloor){
 if(y<live[0]){
  if(delta[0]===0)return y;
  const edge=outer[0]+delta[0];
  return y-delta[0]*(y>=edge?1-smooth(edge,live[0],y):smooth(noseFloor+.10,edge,y));
 }
 if(y>live[1]){
  if(delta[1]===0)return y;
  const edge=outer[1]+delta[1];
  return y-delta[1]*(y<=edge?smooth(live[1],edge,y):1-smooth(edge,.72,y));
 }
 return y;
}

export const LIP_TISSUE_GLSL=`
uniform float lipTissueVolume;
float lipTissuePhotoY(float y,vec2 live,vec2 outer,vec2 delta){
 if(y<live.x){if(delta.x==0.)return y;float edge=outer.x+delta.x;return y-delta.x*(y>=edge?1.-smoothstep(edge,live.x,y):smoothstep(noseFloor+.10,edge,y));}
 if(y>live.y){if(delta.y==0.)return y;float edge=outer.y+delta.y;return y-delta.y*(y<=edge?smoothstep(live.y,edge,y):1.-smoothstep(edge,.72,y));}
 return y;
}
`;
