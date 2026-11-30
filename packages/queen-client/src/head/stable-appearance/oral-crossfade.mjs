/** The portrait owns this context's blend colour: capture it at construction,
 * then restore that value after every oral crossfade. Reading GL state inside
 * a speech frame can synchronously drain queued rendering. Keep the original
 * constant-alpha composition (including its destination factor) unchanged. */
export function drawOralCrossfade(gl,appearanceGain,restBlendColor,draw){
 if(appearanceGain>=1)return draw();
 gl.blendColor(0,0,0,appearanceGain);gl.blendFunc(gl.CONSTANT_ALPHA,gl.ONE_MINUS_CONSTANT_ALPHA);
 try{return draw();}finally{gl.blendColor(...restBlendColor);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);}
}

// These three photographic profiles have opaque source coverage in the
// crossfade patch. The uploaded alpha can therefore carry the blend weight.
const opaqueMouthSources = new Map([
 [70425,'5a818c73ce21696c71761f08f285aa433dc50f5fffa3d1f385c22e474924f3f7'],
 [77530,'429513bae3322bb6afbb7fadb1b02586155c96341bf12784af908ac1b9c0eb47'],
 [76303,'08c7bbdebf653c614982eef4da78fbec5945999cc3e4ba532b4e15bc3613873f'],
]);

export async function matchesOpaqueMouthSource(source) {
 const expected=opaqueMouthSources.get(source.length);
 if(!expected||!globalThis.crypto?.subtle)return false;
 const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source)));
 return Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('')===expected;
}

export function opaqueMouthFragment(source) {
 const opacity='color+=background*(1.-color.a);';
 if(!source.includes(opacity))throw Error('Opaque mouth crossfade shader hook missing');
 return source.replace('uniform bool bankCrossfade;',
  'uniform bool bankCrossfade;uniform float unifiedMouthGain;')
  .replace(opacity,opacity+'color.a=unifiedMouthGain;');
}

export function drawOpaqueMouth(gl,gain,restBlendColor,draw) {
 gl.blendColor(0,0,0,gain);
 gl.blendFuncSeparate(gl.CONSTANT_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
 try{return draw();}
 finally{gl.blendColor(...restBlendColor);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);}
}
