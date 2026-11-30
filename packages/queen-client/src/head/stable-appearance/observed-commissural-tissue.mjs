/** Acquired exterior tissue beside the measured oral opening.
 * This optional material never changes the aperture, old lip atlases, or source
 * weights. V1 retains the prior closed rendering; V2 acquires exterior tissue
 * for all measured expressions, including the original neutral base.
 */
export const COMMISSURAL_TISSUE_KIND='observed-commissural-tissue-v1';
export const COMMISSURAL_TISSUE_FULL_KIND='observed-commissural-tissue-v2';
export const COMMISSURAL_TISSUE_COLOUR='native-srgb-unmodified-exterior-v1';
export const COMMISSURAL_TISSUE_DERIVED_COLOUR='reviewed-linear-srgb-diagonal-exterior-v1';
const need=(value,message)=>{if(!value)throw new RangeError(message);};
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const vector=(value,n)=>Array.isArray(value)&&value.length===n&&value.every(Number.isFinite);
function exact(value,keys){need(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join(',')===keys.slice().sort().join(','),'Unknown or missing commissural tissue field');}

export function validateCommissuralTissue(value,bank){
 exact(value,['kind','baseRgbSha256','evidenceSha256','colour','alpha','encoding','patchSize','bounds','blend','textures','observations']);
 const full=value.kind===COMMISSURAL_TISSUE_FULL_KIND;
 need((full||value.kind===COMMISSURAL_TISSUE_KIND)&&[COMMISSURAL_TISSUE_COLOUR,COMMISSURAL_TISSUE_DERIVED_COLOUR].includes(value.colour)&&value.alpha==='complement-reviewed-native-opening-coverage-v1','Unsupported commissural tissue semantics');
 need(hash(value.baseRgbSha256)&&hash(value.evidenceSha256)&&value.baseRgbSha256===bank?.referenceRgbSha256,'Commissural tissue reference differs');
 need(value.encoding==='webp-straight-rgba8','Exterior images require explicit straight RGBA encoding');
 need(value.patchSize===128&&vector(value.bounds,4),'Bounded commissural texture coordinates required');
 const [x0,y0,x1,y1]=value.bounds;
 need(x0<0&&x1>0&&y0<0&&y1>0&&value.bounds.every(v=>Math.abs(v)<=.3),'Exterior tissue sampling domain is invalid');
 exact(value.blend,['centres','radii','innerRadius']);
 const {centres,radii,innerRadius}=value.blend;
 need(Array.isArray(centres)&&centres.length===2&&centres.every(c=>vector(c,2))&&vector(radii,2)&&radii.every(v=>v>0)&&Number.isFinite(innerRadius)&&innerRadius>0&&innerRadius<1,'Finite C1 commissural blend required');
 for(const c of centres)need(c[0]-radii[0]>=x0&&c[0]+radii[0]<=x1&&c[1]-radii[1]>=y0&&c[1]+radii[1]<=y1,'Commissural blend exceeds acquired texture domain');
 need(Array.isArray(value.textures)&&value.textures.length===(full?23:15),'Complete packed commissural textures required');
 for(const t of value.textures){exact(t,['size','imageSha256']);need(vector(t.size,2)&&t.size.every(v=>v===256)&&hash(t.imageSha256),'Invalid commissural image binding');}
 const nodes=bank?.anchors?.flatMap(a=>a.nodes);
 need(Array.isArray(nodes)&&nodes.length===45&&Array.isArray(value.observations)&&value.observations.length===(full?45:30),'Complete declared native grid required for commissural material');
 if(full){
  const neutral=bank.anchors.filter(a=>a.index===0).flatMap(a=>a.nodes.filter(n=>n.width===0&&n.opening===0));
  need(neutral.length===1&&neutral[0].sourceRgbSha256===bank.referenceRgbSha256,'Neutral closed exterior must retain the approved base photograph');
 }
 const expected=nodes.map((n,i)=>full||n.opening>0?i:null).filter(i=>i!==null);
 need(expected.length===(full?45:30),'Commissural material lacks declared bank nodes');
 for(const [i,o]of value.observations.entries()){
  exact(o,['node','sourceRgbSha256']);
  need(o.node===expected[i]&&hash(o.sourceRgbSha256)&&o.sourceRgbSha256===nodes[o.node].sourceRgbSha256,'Commissural tissue belongs to another material observation');
 }
 return value;
}

/** Prepare the lookup once, then preserve the original sampling weights.
 * V1 retains its open-only grid; V2 explicitly acquires closed expression skin.
 * A missing declared source is refused, never a visibility renormalization.
 * Packed index i: image floor(i/2), row i%2; left/right are its two columns.
 */
export function compileCommissuralTissue(value,bank){
 validateCommissuralTissue(value,bank);
 const lookup=new Int16Array(45).fill(-1);
 value.observations.forEach((o,i)=>{lookup[o.node]=i;});
 const openNodes=bank.anchors.flatMap(a=>a.nodes.map(n=>n.opening>0));
 return Object.freeze({descriptor:value,sample(nodes){
  need(Array.isArray(nodes)&&nodes.length>0&&nodes.length<=27,'Finite original mouth material contributions required');
  let total=0,openMass=0,closedMass=0;const rows=[],seen=new Set();
  for(const n of nodes){
   need(Number.isInteger(n.layer)&&n.layer>=0&&n.layer<45&&!seen.has(n.layer)&&Number.isFinite(n.weight)&&n.weight>=0&&n.weight<=1,'Invalid or duplicate commissural material contribution');
   seen.add(n.layer);total+=n.weight;const index=lookup[n.layer];
   if(openNodes[n.layer])openMass+=n.weight;else closedMass+=n.weight;
   if(index>=0)rows.push({node:n.layer,index,texture:Math.floor(index/2),row:index%2,weight:n.weight});
  }
  need(Math.abs(total-1)<=32*Number.EPSILON,'Commissural weights must already sum to one');
  return {rows,openMass,closedMass,active:rows.some(r=>r.weight>0)};
 }});
}

export const COMMISSURAL_TISSUE_UNIFORMS=['commissuralActive','commissuralCount','commissuralIndices[0]','commissuralWeights[0]','commissuralTextureBase','commissuralBounds','commissuralBlendCentres[0]','commissuralRadii','commissuralInnerRadius','commissuralCorners[0]'];
const GLSL=`
uniform bool commissuralActive;
uniform int commissuralCount,commissuralTextureBase,commissuralIndices[27];
uniform float commissuralWeights[27],commissuralInnerRadius;
uniform vec4 commissuralBounds;
uniform vec2 commissuralBlendCentres[2],commissuralRadii,commissuralCorners[2];
vec2 commissuralHeadPoint(vec2 local){
 vec3 imagePoint=vec3(targetFrame.xy+vec2(local.x*targetFrame.z-local.y*targetFrame.w,local.x*targetFrame.w+local.y*targetFrame.z),1.);
 return vec2(dot(oralTransformX,imagePoint),dot(oralTransformY,imagePoint));
}
vec4 observedCommissuralExterior(vec4 prior,vec2 local){
 if(!commissuralActive)return prior;
 vec2 headPoint=commissuralHeadPoint(local);
 for(int side=0;side<2;side++){
  vec2 delta=headPoint-commissuralHeadPoint(commissuralCorners[side]);
  if(any(lessThan(delta,commissuralBounds.xy))||any(greaterThan(delta,commissuralBounds.zw)))continue;
  float radius=length((delta-commissuralBlendCentres[side])/commissuralRadii);
  if(radius>=1.)continue;
  float blend=1.-smoothstep(commissuralInnerRadius,1.,radius);
  vec2 coordinate=(delta-commissuralBounds.xy)/(commissuralBounds.zw-commissuralBounds.xy);
  vec4 observed=vec4(0.);
  for(int i=0;i<27;i++){
   if(i>=commissuralCount)break;
   int materialIndex=commissuralIndices[i];
   vec2 uv=(vec2(float(side*128),float((materialIndex%2)*128))+vec2(.5)+127.*coordinate)/256.;
   observed+=texture(tiles,vec3(uv,float(commissuralTextureBase+materialIndex/2)))*commissuralWeights[i];
  }
  prior=observed*blend+prior*(1.-observed.a*blend);
 }
 return prior;
}
`;

export function withCommissuralTissueFragment(source){
 // Exterior photographs support skin behind the measured lip. Applying them
 // after the lip composite replaces vermilion with a round patch of skin.
 const main='void main(){',composition='vec4 combined=mix(photo,vec4(lip.rgb/max(lip.a,.00001),1.),lipMask*lip.a);';
 need(source.split(main).length===2&&source.split(composition).length===2,'Observed commissural shader hooks differ');
 return source.replace(main,GLSL+'\n'+main).replace(composition,'vec4 combined=mix(observedCommissuralExterior(photo,localPoint),vec4(lip.rgb/max(lip.a,.00001),1.),lipMask*lip.a);');
}
