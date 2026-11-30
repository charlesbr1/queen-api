// The source photograph and base material move to paired coordinates before
// compositing. This shader never changes the head's output coverage alpha.
export const OBSERVED_HEAD_PHOTO_GLSL=`
uniform highp sampler2D referenceFields;
uniform sampler2D observedAtlas;
uniform int observedPatchCount;
uniform vec2 observedChartSize;
uniform vec4 observedCrops[8];
uniform vec4 observedAtlasRects[8];
uniform vec4 observedMapGeometry[8];
uniform ivec4 observedMapGrid[8];
uniform float observedPatchWeights[8];
vec2 observedMapFetch(int index,ivec2 point){
 int stride=textureSize(referenceFields,0).x;
 int entry=stride+observedMapGrid[index].z+point.y*observedMapGrid[index].x+point.x;
 return texelFetch(referenceFields,ivec2(entry%stride,entry/stride),0).rg;
}
vec2 observedResidual(int index,vec2 uv){
 vec2 point=(uv*observedChartSize-observedMapGeometry[index].xy)/observedMapGeometry[index].zw;
 ivec2 size=observedMapGrid[index].xy;
 if(any(lessThan(point,vec2(0.)))||any(greaterThan(point,vec2(size-ivec2(1)))))return vec2(0.);
 ivec2 a=ivec2(floor(point)),b=min(a+ivec2(1),size-ivec2(1));vec2 t=fract(point);
 return mix(mix(observedMapFetch(index,a),observedMapFetch(index,ivec2(b.x,a.y)),t.x),mix(observedMapFetch(index,ivec2(a.x,b.y)),observedMapFetch(index,b),t.x),t.y);
}
vec4 observedPhoto(int index,vec2 uv){
 vec2 pixel=uv*observedChartSize-observedCrops[index].xy;
 if(any(lessThan(pixel,vec2(0.)))||any(greaterThan(pixel,observedCrops[index].zw)))return vec4(0.);
 vec2 at=observedAtlasRects[index].xy+clamp(pixel,vec2(.5),observedCrops[index].zw-.5);
 return texture(observedAtlas,at/vec2(textureSize(observedAtlas,0)));
}
`;
export const OBSERVED_HEAD_COORDINATES_GLSL=`
vec2 baseMaterialUV=referenceUV;
vec2 observedSampleUV[8];
for(int i=0;i<8;i++){
 observedSampleUV[i]=referenceUV;if(i>=observedPatchCount)break;
 float w=observedPatchWeights[i];
 // With partial photographic confidence the base remains visible at w=1.
 // Keep its paired coordinates at that endpoint; legacy opaque maps retain
 // their original exact endpoint path.
 if(w>0.&&observedMapGrid[i].w!=0&&(w<1.||observedMapGrid[i].w==2)){
  vec2 base=referenceUV;
  // A zero residual is already the unique fixed point of the admitted
  // contraction. Avoid sixteen identical iterations outside the local field.
  if(observedMapGrid[i].w==2&&all(equal(observedResidual(i,base),vec2(0.))))continue;
  for(int iteration=0;iteration<16;iteration++)base=referenceUV-w*observedResidual(i,base);
  observedSampleUV[i]=base+observedResidual(i,base);
  if(any(notEqual(base,referenceUV)))baseMaterialUV=base;
 }
}
`;
export const OBSERVED_HEAD_COMPOSITE_GLSL=`
for(int i=0;i<8;i++){
 if(i>=observedPatchCount)break;float w=observedPatchWeights[i];if(w<=0.)continue;
 vec4 observedTexel=observedPhoto(i,observedSampleUV[i]);
 color.rgb=mix(color.rgb,observedTexel.rgb/max(observedTexel.a,.00001)*reference.a,observedTexel.a*w);
}
`;
