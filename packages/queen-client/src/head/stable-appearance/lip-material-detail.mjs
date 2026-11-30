/** Recover a little of the photographed fine detail attenuated by interpolation.
 * Only the interior of the lip tissue participates: contact, silhouette, alpha
 * and oral material are unchanged. No alternate pose or invented texture is used.
 */
export const LIP_MATERIAL_DETAIL_GLSL = `
vec4 lipMaterialSample(float u,float v){
 vec4 result=vec4(0.);
 for(int i=0;i<27;i++){if(i>=nodeCount)break;result+=texture(tiles,vec3(u,v,float(layers[i])))*weights[i];}
 return result;
}
vec4 material(float x,float v){
 float u=(.5+255.*clamp((x+.65)/1.3,0.,1.))/256.;
 vec4 result=lipMaterialSample(u,v);
 float tissue=clamp(v<.25?(v*256.-.5)/63.:(v*256.-64.5)/63.,0.,1.);
 float concentration=0.,total=0.;for(int i=0;i<27;i++){if(i>=nodeCount)break;concentration+=weights[i]*weights[i];total+=weights[i];}
 float blendLoss=clamp(1.-concentration/max(.0001,total*total),0.,1.);
 float gain=(.50+.50*blendLoss)*smoothstep(.08,.20,tissue)*(1.-smoothstep(.80,.92,tissue))*smoothstep(.04,.18,oralOpening)*(1.-smoothstep(.40,.50,abs(x)));
 if(gain<=0.)return result;
 vec4 localMean=.25*(lipMaterialSample(u-.008,v)+lipMaterialSample(u+.008,v)+lipMaterialSample(u,v-.004)+lipMaterialSample(u,v+.004));
 result.rgb=clamp(result.rgb+gain*vec3(clamp(dot(result.rgb-localMean.rgb,vec3(.2126,.7152,.0722)),-.045,.045)),vec3(0.),vec3(result.a));
 return result;
}
`;
