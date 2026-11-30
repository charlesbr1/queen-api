import {usesLegacyUpperProjection} from './photographic-oral-scene.mjs';
import {validateOralAnatomicalOwnership,lowerTissueIntersection} from './observed-oral-ownership.mjs';
const number=v=>{const s=v.toPrecision(17);return /[.e]/.test(s)?s:s+'.';};
function curve(name,points){return `bool ${name}(float x,out float y){const vec2 points[${points.length}]=vec2[${points.length}](${points.map(p=>`vec2(${p.map(number).join(',')})`).join(',')});if(x<points[0].x||x>points[${points.length-1}].x)return false;for(int k=1;k<${points.length};k++){if(x<=points[k].x){y=mix(points[k-1].y,points[k].y,(x-points[k-1].x)/(points[k].x-points[k-1].x));return true;}}return false;}\n`;}
const packedEdge=`
bool oralAuthoredEdge(int id,float x,int n,out float y){
 vec2 a=texelFetch(oralSceneCurves,ivec2(0,id),0).zw;
 vec2 z=texelFetch(oralSceneCurves,ivec2(n-1,id),0).zw;
 if(x<a.x||x>z.x)return false;
 for(int k=1;k<n;k++){
  vec2 b=texelFetch(oralSceneCurves,ivec2(k,id),0).zw;
  if(x<=b.x){y=mix(a.y,b.y,(x-a.x)/(b.x-a.x));return true;}
  a=b;
 }
 return false;
}
`;
// In large multi-view scenes Metal expands the point search for each
// authored cavity edge. Keep the verified frontal path and use the existing
// texture for the directional observations.
export function packedOralCavityEdges(scene){
 const cavities=scene.anatomicalOwnership?.cavityDomains;
 if(!cavities?.length)return null;
 if(cavities.length<10){
  // Mariana's right cavity edge was verified against the literal shader.
  const edge=cavities.find(r=>r.evidenceSha256==='0d7a48355ca608fe2dada0563716c1496d5439d271843469b6a06b9e5a99e711');
  return edge?new Map([[edge.observation,edge.lowerBoundary]]):null;
 }
 const front=scene.views.find(v=>v.pose[0]===0&&v.pose[1]===0);
 if(!front)return null;
 const frontal=new Set([front.canonicalObservation,...front.tissueTrack.samples.map(s=>s.observation)]);
 return new Map(cavities.filter(r=>!frontal.has(r.observation)).map(r=>[r.observation,r.lowerBoundary]));
}
/** Region masks are packed once on CPU; no polygon search runs per fragment. */
export function withOralAnatomicalOwnershipFragment(source,scene){
 const v=scene.anatomicalOwnership;if(!v)return source;validateOralAnatomicalOwnership(v,scene);
 const by=new Map(scene.observations.map(o=>[o.id,o])),index=id=>by.get(id).texture.imageRef;
 let helpers='';
 for(const [i,r]of v.lowerArcades.entries())helpers+=curve('oralOwnedLower'+i,r.upperBoundary);
 helpers+=`bool oralHasLowerOwner(int row){int id=oralSceneCurveRows[row];return ${v.lowerArcades.map(r=>`id==${index(r.observation)}`).join('||')||'false'};}\n`;
 helpers+='bool oralOwnedLowerCut(int row,float x,out float y){int id=oralSceneCurveRows[row];'+v.lowerArcades.map((r,i)=>`if(id==${index(r.observation)})return oralOwnedLower${i}(x,y);`).join('')+'return false;}\n';
 const continued=scene.views.filter(view=>by.get(view.canonicalObservation)?.nativeChartSha256&&v.lowerArcades.some(r=>r.observation===view.support?.lower));
 helpers+=`bool oralContinuesLowerTissue(int row){int id=oralSceneCurveRows[row];return ${continued.map(view=>`id==${index(view.canonicalObservation)}`).join('||')||'false'};}\n`;
 // Cancel the common moving attachment on CPU, before Float32 upload.
 // The GPU uses these same checked joins at every head/opening position.
 helpers+='vec2 oralLowerTissueJoin(int row,float x){int id=oralSceneCurveRows[row];'+continued.map(view=>{
  const canonical=by.get(view.canonicalObservation),lower=by.get(view.support.lower),owner=v.lowerArcades.find(r=>r.observation===lower.id);
  const ends=lowerTissueIntersection(owner,lower,canonical).joins;
  return `if(id==${index(canonical.id)})return x<${number(ends[0][0])}?vec2(${ends[0].map(number).join(',')}):vec2(${ends[1].map(number).join(',')});`;
 }).join('')+'return vec2(0.); }\n';
 // Continue tissue only where the canonical photograph extends beyond the
 // observed owner span. A wider enamel owner keeps its complete acquired
 // mask; no tissue is extrapolated beyond the canonical photograph.
 helpers+=`bool oralLowerTissueCut(int row,vec2 p,out float y){
  vec4 shifts=oralSceneShifts[row];vec2 lowerShift=oralSceneShifts[row+4].xy,q=p-lowerShift;
  if(oralOwnedLowerCut(row+4,q.x,y)){y+=lowerShift.y;return true;}
  if(!oralContinuesLowerTissue(row))return false;
  float x=p.x-shifts.z;vec2 cuts;
  if(!oralSceneCurve(row,x,cuts))return false;
  y=cuts.y+shifts.w;vec2 edge=oralLowerTissueJoin(row,x),atEdge;
  float joinX=edge.x;
  if(!oralSceneCurve(row,joinX,atEdge))return true;
  float endX=x<joinX?oralSceneDomains[row].x:oralSceneDomains[row].y;
  if(joinX!=endX)y+=(edge.y-atEdge.y)*clamp((x-endX)/(joinX-endX),0.,1.);
  return true;
 }\n`;
 const cavityEdges=packedOralCavityEdges(scene),literal=[],packed=[];
 for(const [i,r]of v.cavityDomains.entries()){
  const id=index(r.observation);
  if(cavityEdges?.has(r.observation))packed.push(`if(id==${id})n=${r.lowerBoundary.length};`);
  else{
   helpers+=curve('oralCavityLower'+i,r.lowerBoundary);
   literal.push(`if(id==${id})return oralCavityLower${i}(x,cuts.y);`);
  }
 }
 if(packed.length)helpers+=packedEdge;
 helpers+='bool oralSourceCavityCuts(int row,float x,inout vec2 cuts){int id=oralSceneCurveRows[row];'
  +(packed.length?'int n=0;':'')+literal.join('')
  +(packed.length?packed.join('else ')+'if(n==0)return true;return oralAuthoredEdge(id,x,n,cuts.y);':'return true;')+'}\n';
 if(v.mobileLabial.length)helpers+=`uniform vec4 oralMobileTexels[${v.mobileLabial.length}];\n`;
 helpers+='int oralMobileSlot(int row){int id=oralSceneCurveRows[row];'+v.mobileLabial.map((r,i)=>`if(id==${index(r.observation)})return ${i};`).join('')+'return -1;}\n';
 helpers+='vec4 oralMobileSource(int row,vec2 q){';
 if(v.mobileLabial.length)helpers+='int slot=oralMobileSlot(row);if(slot<0)return vec4(0.);vec4 bounds=oralSceneBounds[row];if(any(lessThan(q,bounds.xy))||any(greaterThan(q,bounds.zw)))return vec4(0.);vec4 tile=oralMobileTexels[slot];vec2 uv=clamp((q-bounds.xy)/(bounds.zw-bounds.xy),.5/tile.zw,1.-.5/tile.zw);return texture(oralSceneAtlas,(tile.xy+uv*tile.zw)/oralSceneAtlasSize);';
 else helpers+='return vec4(0.);';
 helpers+='}\nvec4 oralScenePhoto(int row,vec2 q){return max(vec4(0.),oralSceneRawPhoto(row,q)-oralMobileSource(row,q));}\n';
 // Reuse only an explicitly bound same-native buccal photograph at the lower
 // attachment. The full observed lower partition also includes wet tissue at
 // its sides; this context is not a claim that such tissue is rigid enamel.
 const lowerContext=scene.upperArcadeProjection?.lowerContextPairs?.filter(p=>v.lowerArcades.some(r=>r.observation===p.lower))??[];
 if(lowerContext.length)helpers+='vec4 oralObservedLowerContext(int view,vec2 p){int row=view*oralSceneStride;if(!('+lowerContext.map(p=>`(oralSceneCurveRows[row+5]==${index(p.buccal)}&&oralSceneCurveRows[row+4]==${index(p.lower)})`).join('||')+'))return vec4(0.);vec2 q=p-oralSceneShifts[row+4].xy;float cut;if(!oralOwnedLowerCut(row+4,q.x,cut)||q.y<cut)return vec4(0.);return oralScenePhoto(row+5,q);}\n';
 for(const[i,r]of v.mobileLabial.entries()){helpers+=curve('oralMobileUpper'+i,r.boundary.upper)+curve('oralMobileLower'+i,r.boundary.lower);}
 helpers+='vec4 oralMobileLive(int row,vec3 uv){if(uv.z<=0.||uv.x<=0.||uv.x>=1.||uv.y<0.||uv.y>1.)return vec4(0.);int slot=oralMobileSlot(row);';
 v.mobileLabial.forEach((r,i)=>{helpers+=`if(slot==${i}){float x=mix(${number(r.boundary.upper[0][0])},${number(r.boundary.upper.at(-1)[0])},uv.x),a=0.,b=0.;if(!oralMobileUpper${i}(x,a)||!oralMobileLower${i}(x,b)||b<=a)return vec4(0.);return oralMobileSource(row,vec2(x,mix(a,b,uv.y)));}`;});
 helpers+='return vec4(0.);}\n';
 helpers+=`bool oralSoftExclusive(int view){int row=view*oralSceneStride;return ${v.softExclusions.map(r=>`(oralSceneCurveRows[row+3]==${index(r.observation)}&&oralSceneCurveRows[row+5]==${index(r.softObservation)})`).join('||')||'false'};}\n`;
 helpers+='vec4 oralRigidUpperOwned(int view,vec2 q){int row=view*oralSceneStride;vec4 photo=oralScenePhoto(row+3,q);if(oralSoftExclusive(view)&&photo.a>0.){float softAlpha=oralScenePhoto(row+5,q).a;photo*=max(0.,photo.a-softAlpha)/photo.a;}return photo;}\n';
 const edits=[
  ['vec4 oralScenePhoto(int row,vec2 p){','vec4 oralSceneRawPhoto(int row,vec2 p){'],
  ['vec4 oralSceneTissue(int row,vec2 p,float t){',helpers+'vec4 oralSceneTissue(int row,vec2 p,float t){'],
  ['if(!oralSceneCurve(row,x,cuts)||cuts.y<=cuts.x)return vec4(0.);','if(!oralSceneCurve(row,x,cuts)||!oralSourceCavityCuts(row,x,cuts)||cuts.y<=cuts.x)return vec4(0.);'],
  ['if(!upperValid||!oralSceneCurve(row,lo.x,b))return oralSceneIndependentSupport(view,p);','bool lowerWhole=oralSceneSupports[view].y>0.&&oralHasLowerOwner(row+4);float lowerY=0.;bool lowerValid=lowerWhole?oralLowerTissueCut(row,p,lowerY):oralSceneCurve(row,lo.x,b);if(!upperValid||!lowerValid)return oralSceneIndependentSupport(view,p);'],
  ['b.y+shifts.w);float aa=','(lowerWhole?lowerY:b.y+shifts.w));float aa='],
  ['if(oralSceneSupports[view].y>0.)lowerPhoto+=(1.-lowerPhoto.a)*oralScenePhoto(row+4,p-oralSceneShifts[row+4].xy);','if(oralSceneSupports[view].y>0.){vec4 acquired=oralScenePhoto(row+4,p-oralSceneShifts[row+4].xy);if(lowerWhole)lowerPhoto=acquired;else lowerPhoto+=(1.-lowerPhoto.a)*acquired;}'],
  // The acquired mask includes posterior crowns whose incisal contour turns
  // back in X. Its monotone primary branch only locates the tissue join; a
  // second Y cut would slice these photographed crowns into vertical slivers.
  // Preserve the same source RGBA and rigid address, and let that coverage
  // occlude mobile tissue. The upper partition and live aperture still clip it.
  ['lower=lowerPhoto*lw;','lower=lowerWhole?lowerPhoto:lowerPhoto*lw;'],
  ['+tissue*(1.-uw)*(1.-lw);','+tissue*(1.-uw)*(1.-lw)*(lowerWhole?1.-lower.a:1.);'],
  ['result+=native*oralSceneWeights[view];','int row=view*oralSceneStride;vec4 mobile=oralMobileLive(row,uv);native=mobile+native*(1.-mobile.a);result+=native*oralSceneWeights[view];'],
 ];
 if(lowerContext.length){const hook=usesLegacyUpperProjection(scene)?'native+=(1.-native.a)*oralObservedUnstrainedContext(view,p);':'vec4 native=oralSceneView(view,p);';edits.push([hook,hook+'native+=(1.-native.a)*oralObservedLowerContext(view,p);']);}
 if(usesLegacyUpperProjection(scene)){
  edits.push(['if(oralSceneSupports[view].x>0.)upper=oralScenePhoto(row+3,oralUpperSourcePoint(view,p));','if(oralSceneSupports[view].x>0.)upper=oralRigidUpperOwned(view,oralUpperSourcePoint(view,p));'],
   ['if(whole)upperPhoto=oralScenePhoto(row+3,oralUpperSourcePoint(view,p));','if(whole)upperPhoto=oralRigidUpperOwned(view,oralUpperSourcePoint(view,p));'],
   ['vec4 context=oralScenePhoto(row,q);if(oralUpperSameNativeContext[view]>0.)context+=(1.-context.a)*oralScenePhoto(view*oralSceneStride+5,q);return context;','vec4 context=oralRigidUpperOwned(view,q);if(!oralSoftExclusive(view)&&oralUpperSameNativeContext[view]>0.)context+=(1.-context.a)*oralScenePhoto(view*oralSceneStride+5,q);return context;']);
 }
 for(const[from,to]of edits){if(source.split(from).length!==2)throw new Error('Anatomical oral shader hook differs: '+from);source=source.replace(from,to);}
 return source;
}
