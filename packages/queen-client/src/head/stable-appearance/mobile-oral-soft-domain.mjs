import {canonicalUpperObservation} from './photographic-oral-scene.mjs';

function spansNativeAperture(partition,{boundary,texture},{coversAperture=false}={}){
 const curve=partition.upper,step=curve[1][0]-curve[0][0];
 const left=Math.max(boundary.upper[0][0],boundary.lower[0][0]);
 const right=Math.min(boundary.upper.at(-1)[0],boundary.lower.at(-1)[0]);
 const texel=(texture.bounds[2]-texture.bounds[0])/texture.width;
 if(coversAperture)return step<=texel+1e-10&&curve[0][0]<=left&&curve.at(-1)[0]>=right;
 return step<=texel+1e-10&&Math.abs(curve[0][0]-left)<=step&&Math.abs(curve.at(-1)[0]-right)<=step;
}

/** Complete the acquired soft-tissue domain behind the rigid dental plates.
 * A small buccal mask may legitimately exclude a central oral pixel. Its
 * absence must not reveal the closed portrait through an open aperture.
 * Sample only the observed inter-incisal tissue, using the live aperture's
 * coordinates where the existing scene is incomplete or its rigid cuts
 * would strain a fully observed soft material.
 * No source alpha, enamel address or anatomical boundary is modified. */
export function withMobileOralSoftDomain(source,scene,{observedAperture=false}={}){
 if(scene.kind!=='photographic-oral-scene-v3'||!scene.views?.length)return source;
 const by=new Map(scene.observations.map(o=>[o.id,o]));
 const same=(a,b)=>a&&b&&typeof a.nativeChartSha256==='string'&&a.nativeChartSha256===b.nativeChartSha256&&a.sourceRgbSha256===b.sourceRgbSha256&&a.generationSha256===b.generationSha256&&a.texture.width===b.texture.width&&a.texture.height===b.texture.height&&a.texture.bounds.every((v,i)=>v===b.texture.bounds[i]);
 // The aperture abscissa belongs to the buccal photograph. Reuse it only
 // when the normal tissue is the exact same prepared native observation.
 const sharedChart=scene.views.every(v=>{const n=by.get(v.tissueTrack.samples[0].observation),b=by.get(v.buccalObservation);return n?.partition&&same(n,b);});
 const liveTissue=scene.softTissueTransport==='live-native-aperture-v1';
 const lowerOwners=scene.anatomicalOwnership?.lowerArcades??[];
 if(liveTissue&&!(observedAperture&&sharedChart&&canonicalUpperObservation(scene)&&scene.views.every(v=>
  lowerOwners.some(owner=>owner.observation===v.support.lower)&&
  spansNativeAperture(by.get(v.tissueTrack.samples[0].observation).partition,by.get(v.buccalObservation),
   {coversAperture:!!scene.lowerLipRegistration})))){
  throw new RangeError('Live soft tissue requires a full native aperture and both dental owners');
 }
 // The coupled native lip material supplies the live aperture fraction. A
 // different photo can use that fraction in its own measured cavity, without
 // claiming its chart is registered to the buccal photo or extending either.
 if(!sharedChart&&(!observedAperture||!scene.views.every(v=>v.tissueTrack.samples.every(s=>by.get(s.observation)?.partition))))return source;
 const normalDomain=sharedChart?'row+5':'row+1';
 const tipAbscissa=sharedChart?'float tx=x+mix(oralSceneShifts[row+1].x-oralSceneShifts[row+2].x,oralSceneShifts[row+1].z-oralSceneShifts[row+2].z,uv.y);':'vec3 tipDomain=oralSceneDomains[row+2];float tx=mix(tipDomain.x,tipDomain.y,uv.x);';
 // The completion path samples the same observed cavity as the main tissue
 // path. Its original scalar partition is not an alternative authority when
 // reviewed cavity ownership has supplied a different source boundary.
 const owned=!!scene.anatomicalOwnership;
 const helper=`
vec4 oralMobileInterIncisal(int view,vec3 uv){
 if(oralSceneStride!=6||uv.z<=0.||uv.x<=0.||uv.x>=1.||uv.y<0.||uv.y>1.)return vec4(0.);
 int row=view*oralSceneStride;vec3 domain=oralSceneDomains[${normalDomain}];
 float x=mix(domain.x,domain.y,uv.x);vec2 cuts;
 if(!oralSceneCurve(row+1,x,cuts)${owned?'||!oralSourceCavityCuts(row+1,x,cuts)':''}||cuts.y<=cuts.x)return vec4(0.);
 vec4 tissue=oralScenePhoto(row+1,vec2(x,mix(cuts.x,cuts.y,uv.y)));
 float weight=oralSceneTongues[view];
 if(weight>0.){
  ${tipAbscissa}vec2 tipCuts;vec4 tip=vec4(0.);
  if(oralSceneCurve(row+2,tx,tipCuts)${owned?'&&oralSourceCavityCuts(row+2,tx,tipCuts)':''}&&tipCuts.y>tipCuts.x)tip=oralScenePhoto(row+2,vec2(tx,mix(tipCuts.x,tipCuts.y,uv.y)));
  tissue=mix(tissue,tip,weight);
 }
 return tissue;
}
`;
 const once=(a,b)=>{if(source.split(a).length!==2)throw Error('Mobile soft-domain shader hook differs: '+a);source=source.replace(a,b);};
 if(liveTissue&&scene.lowerLipRegistration){
  // The live aperture transports the photographed soft tissue behind both
  // independent dental plates. Near each corner, integrate a bounded
  // inward footprint so an angular photo's compressed lateral return does
  // not project as a sharp vertical seam. Central tissue remains at its
  // measured address and all taps stay within the native cavity.
  once('vec4 oralSceneSample(vec2 p,vec3 uv){',helper+'\nvec4 oralSceneSample(vec2 p,vec3 uv){');
  once('vec4 native=oralSceneView(view,p);if(oralSceneStride==6)native+=(1.-native.a)*oralSceneBuccal(view,uv);',`vec4 native=oralSceneIndependentSupport(view,p);
   vec4 tissue=oralMobileInterIncisal(view,uv);
   float distance=min(uv.x,1.-uv.x);
   if(uv.z>0.&&distance>0.&&distance<.28){
    float footprint=min(distance,.085)*(1.-smoothstep(.18,.28,distance));
    vec3 inward=vec3(uv.x<.5?footprint:-footprint,0.,0.);
    tissue=.4*tissue+.2*oralMobileInterIncisal(view,uv-.4*inward)+.4*oralMobileInterIncisal(view,uv+inward);
   }
   tissue+=(1.-tissue.a)*oralSceneBuccal(view,uv);
   native+=(1.-native.a)*tissue;`);
  return source;
 }
 if(sharedChart&&lowerOwners.length){
  const margin=`float oralMobileLowerMargin(int row,float x){
 int id=oralSceneCurveRows[row];
 ${lowerOwners.map(({observation,upperBoundary:c})=>{
  const [first,next,prior,last]=[c[0],c[1],c.at(-2),c.at(-1)].map(p=>p[0].toPrecision(17));
  return `if(id==${by.get(observation).texture.imageRef}){float left=1.-smoothstep(${first},${next},x),right=smoothstep(${prior},${last},x);return left+right-left*right;}`;
 }).join('\n ')}
 return 0.;
}
vec4 oralMobileInterIncisal(int view,vec3 uv);`;
  once('vec4 oralSceneView(int view,vec2 p){',margin+'\nvec4 oralSceneView(int view,vec2 p,vec3 uv){');
  once('vec4 native=oralSceneView(view,p);','vec4 native=oralSceneView(view,p,uv);');
  const composite='return upper+lower*(1.-uw)+tissue*(1.-uw)*(1.-lw)*(lowerWhole?1.-lower.a:1.);';
  // A complete source aperture lets soft colour move independently of the
  // scalloped rigid dental cuts. Partial charts can only use the measured
  // lateral joins. Keep tissue coverage and both dental plates intact.
  once(composite,`if(lowerWhole&&tissue.a>0.&&lw<1.&&uv.z>0.){
  float lateral=${liveTissue?'1.':'oralMobileLowerMargin(row+4,p.x-oralSceneShifts[row+4].x)'};
  if(lateral>0.){
   vec4 soft=oralMobileInterIncisal(view,uv);
   tissue.rgb+=lateral*(soft.rgb*tissue.a-tissue.rgb*soft.a);
  }
 }
 ${composite}`);
 }
 once('vec4 oralSceneSample(vec2 p,vec3 uv){',helper+'\nvec4 oralSceneSample(vec2 p,vec3 uv){');
 once('result+=native*oralSceneWeights[view];','if(native.a<1.)native+=(1.-native.a)*oralMobileInterIncisal(view,uv);result+=native*oralSceneWeights[view];');
 return source;
}
