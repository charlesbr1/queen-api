/** Local lip-width calibration. Zero preserves the source lip width.
 * The compact support excludes the nose, eyes, jaw outline and neck.
 * This is a bounded deformation of the native mouth photograph, not a new
 * phonetic engine or a claim of full facial-expression support. */
export function mouthWidthControl(value = 0) {
  if (!Number.isFinite(value) || value < -1 || value > 1) {
    throw new RangeError('mouthWidth must be finite and within [-1, 1]');
  }
  return value;
}

export function mouthCornerControl(value = 0) {
  if (!Number.isFinite(value) || value < -1 || value > 1) {
    throw new RangeError('mouthCorner must be finite and within [-1, 1]');
  }
  return value;
}

// Shared GLSL used only by the mouth patch. Horizontal support is monotone:
// at the calibrated extremes its derivative stays positive (tested over the
// complete interval), so narrowing cannot fold or duplicate facial tissue.
export const MOUTH_WIDTH_GLSL = `
uniform float mouthWidth;
uniform float mouthCorner;
float widthWeight(float x){return 1.-smoothstep(.48,.82,abs(x));}
vec2 mouthWidthPoint(vec2 p){
 if(mouthWidth==0.||abs(p.x)>=.82)return p;
 float vertical=(1.-smoothstep(.16,.40,abs(p.y-.08)))*smoothstep(noseFloor+.02,noseFloor+.10,p.y);
 float a=mouthWidth*(mouthWidth<0.?.28:.14)*vertical;
 if(a==0.)return p;
 float lo=0.,hi=.82,x=abs(p.x);
 for(int i=0;i<14;i++){float mid=(lo+hi)*.5;float mapped=mid*(1.+a*widthWeight(mid));if(mapped<x)lo=mid;else hi=mid;}
 return vec2(sign(p.x)*(lo+hi)*.5,p.y);
}
float cornerSupport(float y,float top){return smoothstep(top,-.02,y)*(1.-smoothstep(.22,.50,y));}
vec2 mouthCornerPoint(vec2 p){
 float top=max(-.42,noseFloor+.10);
 if(mouthCorner==0.||abs(p.x)>=.78||p.y<=top||p.y>=.50||top>=-.04)return p;
 float side=smoothstep(.12,.42,abs(p.x))*(1.-smoothstep(.50,.78,abs(p.x)));
 // Limit the vertical derivative even when the nose is unusually close.
 float amplitude=mouthCorner*min(.055,.20*(-.02-top))*side;
 if(amplitude==0.)return p;
 float lo=top,hi=.50;
 for(int i=0;i<14;i++){float mid=(lo+hi)*.5;float mapped=mid-amplitude*cornerSupport(mid,top);if(mapped<p.y)lo=mid;else hi=mid;}
 return vec2(p.x,(lo+hi)*.5);
}
`;
