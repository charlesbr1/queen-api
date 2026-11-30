import test from 'node:test';import assert from 'node:assert/strict';
import {compileMaterialCage,projectedMaterialCageSupport} from '../src/head/stable-appearance/mouth-material-cage.mjs';
import {observedLipPhotoY} from '../src/head/stable-appearance/observed-lip-thickness.mjs';
import {mouthBankFragmentSource} from '../src/head/stable-appearance/MouthBankRenderer.mjs';
import {MOUTH_BANK_CHART_GLSL} from '../src/head/stable-appearance/mouth-bank-chart.mjs';
const contour=(xs,ys,gap=0)=>[...xs.map((x,i)=>[x,ys[i]-(i&&i<4?gap/2:0)]),...[3,2,1].map(i=>[xs[i],ys[i]+gap/2])].flat();
const source=contour([-.5,-.25,0,.25,.5],[.01,.02,.03,.025,.005]);
test('identical physical source and target gives exact identity for every material point',()=>{
 const c=compileMaterialCage({sourceContact:source,targetContact:source});assert.equal(c.identity,true);
 for(let i=0;i<100;i++){const p=[-.8+i*.016,.12-Math.sin(i)*.2];assert.deepEqual(c.forward(p),p);assert.deepEqual(c.inverse(p),p);}
});
test('closed cage preserves distinct photographed outer offsets and its inverse without creating aperture',()=>{
 const target=contour([-.47,-.21,.01,.24,.52],[.06,.07,.08,.07,.065]),c=compileMaterialCage({sourceContact:source,targetContact:target});
 for(const p of [[-.51,.02],[-.45,-.03],[.51,.015],[.6,.2],[-.6,-.2]]){const q=c.forward(p),r=c.inverse(q);assert.ok(Math.max(...r.map((v,i)=>Math.abs(v-p[i])))<1e-14);assert.ok(Math.abs(q[1]-c.targetMid(q[0])-(p[1]-c.sourceMid(p[0])))<1e-14);}
 assert.notEqual(c.forward([-.51,.02])[1],target[1]);
});
test('narrow open correspondence maps all five material abscissae and rejoins identity with C1 tails',()=>{
 const target=contour([-.4,-.2,0,.2,.4],[.04,.04,.04,.04,.04],.2),c=compileMaterialCage({sourceContact:source,targetContact:target});
 for(let i=0;i<5;i++)assert.ok(Math.abs(c.inverseX(c.targetAxis[i])-c.sourceAxis[i])<1e-14);
 for(const x of [-.72,.72]){assert.equal(c.inverseX(x),x);assert.equal(c.inverseDerivative(x),1);assert.ok(Math.abs(c.inverseDerivative(x+(x<0?1:-1)*1e-8)-1)<1e-6);}
 for(const p of c.inversePieces)assert.ok(p.minimumDerivative>0);
});
test('folded, nonnumeric and unsupported correspondences are rejected without repair',()=>{
 for(const mutate of [a=>a[2]=a[4],a=>a[0]=-.8,a=>a[1]='0',a=>a[7]=NaN]){const t=source.slice();mutate(t);assert.throws(()=>compileMaterialCage({sourceContact:source,targetContact:t}));}
 // A near-support source cannot join this target with the required identity
 // endpoint tangent. Keep the refusal; no measured point is moved to fit it.
 const s=contour([-.71,-.3,0,.3,.71],[0,0,0,0,0]),t=contour([-.1,-.08,0,.08,.1],[0,0,0,0,0]);assert.throws(()=>compileMaterialCage({sourceContact:s,targetContact:t}),/folds/);
});
test('the complete measured inverse keeps narrow rounding and identity tails strictly ordered',()=>{
 const target=contour([-.1,-.08,0,.08,.1],[.02,.03,.04,.03,.02],.15),before=target.slice(),c=compileMaterialCage({sourceContact:source,targetContact:target});
 assert.deepEqual(target,before);
 for(let i=0;i<5;i++)assert.ok(Math.abs(c.inverseX(c.targetAxis[i])-c.sourceAxis[i])<1e-14);
 for(const p of c.inversePieces)assert.ok(p.minimumDerivative>0);
 let previous=-.72;
 for(let i=1;i<=4096;i++){const x=-.72+1.44*i/4096,y=c.inverseX(x);assert.ok(y>previous);assert.ok(c.inverseDerivative(x)>0);previous=y;}
 for(const x of [-.65,-.3,0,.3,.65]){const p=[x,.12],back=c.inverse(c.forward(p));assert.ok(Math.max(...back.map((v,i)=>Math.abs(v-p[i])))<1e-14);}
});
test('declared support is applied to the X inverse and both Y transport datums',()=>{
 const s=contour([-.75,-.3,0,.3,.75],[.01,.02,.03,.02,.01]),t=contour([-.74,-.29,.01,.31,.76],[.02,.03,.04,.03,.02]),c=compileMaterialCage({sourceContact:s,targetContact:t,support:.8});
 for(const p of [[.76,.1],[-.77,-.1],[.81,.3]]){const r=c.inverse(c.forward(p));assert.ok(Math.max(...r.map((v,i)=>Math.abs(v-p[i])))<1e-14);}
});
test('existing terminal flex is part of the material correspondence without changing its physical contour',()=>{
 const target=contour([-.5,-.25,0,.25,.5],[.04,.04,.04,.04,.04],.2),before=target.slice(),c=compileMaterialCage({sourceContact:source,targetContact:target,lipFlex:1,tissueResponse:1});
 assert.deepEqual(target,before);assert.ok(c.targetAxis[0]>-.5&&c.targetAxis[4]<.5);
 for(let i=0;i<5;i++)assert.ok(Math.abs(c.inverseX(c.targetAxis[i])-c.sourceAxis[i])<1e-14);
 assert.throws(()=>compileMaterialCage({sourceContact:target,targetContact:target}),/closed datum/);
});
test('four band boundaries and their interior return through G inverse then F inverse exactly once',()=>{
 const target=contour([-.46,-.23,.02,.25,.52],[.06,.07,.08,.075,.06],.18),c=compileMaterialCage({sourceContact:source,targetContact:target,centreShift:.015}),x=.08;
 const mid=c.targetMid(x),live=[mid-.09,mid+.09],outer=[mid-.19,mid+.26],delta=[-.035,.045],finalOuter=outer.map((v,i)=>v+delta[i]);
 const inverseG=y=>observedLipPhotoY(y,live,outer,delta,-.42);
 const forwardG=y=>{let lo=-.32,hi=.72;for(let i=0;i<60;i++){const m=(lo+hi)/2;if(inverseG(m)<y)lo=m;else hi=m;}return(lo+hi)/2;};
 const borders=[outer[0],live[0],live[1],outer[1]],expectedBorders=[finalOuter[0],live[0],live[1],finalOuter[1]];
 for(let i=0;i<4;i++){assert.ok(Math.abs(forwardG(borders[i])-expectedBorders[i])<1e-14);const sourcePoint=c.inverse([x,borders[i]]),f=c.forward(sourcePoint),g=[f[0],forwardG(f[1])],restored=c.inverse([g[0],inverseG(g[1])]);assert.ok(Math.max(...restored.map((v,k)=>Math.abs(v-sourcePoint[k])))<1e-14);}
 for(const [lo,hi]of [[outer[0],live[0]],[live[1],outer[1]]])for(const t of [.1,.5,.9]){const y=lo+(hi-lo)*t,p=c.inverse([x,y]),g=forwardG(c.forward(p)[1]),back=c.inverse([x,inverseG(g)]);assert.ok(Math.max(...back.map((v,k)=>Math.abs(v-p[k])))<1e-14);}
 // F is a material median map, not an aperture-removal operation.
 assert.ok(c.inverse([x,live[1]])[1]>c.inverse([x,live[0]])[1]);
 const p=c.inverse([x,outer[0]]);assert.notDeepEqual(c.inverse(p),p);
});
test('the scene shader composes one photo inverse after G and shares the inverse X of both material charts',()=>{
 const source=mouthBankFragmentSource({preparedMaterials:{kind:'photographic-oral-scene-v2'},observedClosedContact:{}});
 assert.ok(source.includes('vec2 q=materialCageInverse(vec2(p.x,mix(photoY,warpY(photoY,oldOuter,baseOuter),xInfluence)))'));
 assert.ok(source.includes('baseOuter=outerBounds(p.x),outer=baseOuter'));
 assert.ok(source.includes('materialSourceChartX(materialCageInverseX(x))'));
 assert.ok(source.includes('materialSourceOuterChartX(materialCageInverseX(x),top)'));
 assert.ok(source.includes('if(!physicalDomain)interior=0.'));
 assert.equal((source.match(/vec2 q=materialCageInverse/g)??[]).length,1);
 // Geometry/contact trims keep their original chart. Only material reads
 // switch to the new shared inverse; no aperture change is hidden in F.
 assert.ok(source.includes(MOUTH_BANK_CHART_GLSL));
 assert.ok(source.includes('float innerX=materialInnerChartX(p.x),lipX='));
 assert.ok(source.includes('corner=smoothstep(.28,.50,abs(mouthChartX(p.x)))'));
});
test('uploaded material median follows both target branches, including asymmetric abscissae and tails',async()=>{
 const {pchipSample}=await import('../src/head/stable-appearance/mouth-bank-lower-lip.mjs');
 const {materialTransportTail,mouthMaterialTransportBounds}=await import('../src/head/stable-appearance/mouth-material-transport.mjs');
 const target=contour([-.41,-.23,.02,.24,.49],[.04,.06,.08,.055,.03],.23);target[10]=.29;target[12]=-.01;target[14]=-.19;
 const c=compileMaterialCage({sourceContact:source,targetContact:target}),knots=c.targetKnots.map(p=>p.map(Math.fround));
 const sample=x=>{
  if(x<knots[0][0]||x>knots[4][0]){const k=x<knots[0][0]?0:4;return materialTransportTail(x,knots[k].slice(0,2),(knots[k][2]+knots[k+5][2])/2);}
  return [knots.slice(0,5),knots.slice(5)].map(branch=>pchipSample(branch.map(p=>p[0]),branch.map(p=>p[1]),branch.map(p=>p[2]),x)).reduce((a,b)=>a+b)/2;
 };
 for(let i=0;i<=400;i++){const x=-.72+1.44*i/400,b=mouthMaterialTransportBounds(target,x);assert.equal(c.targetMid(x),(b[0]+b[1])/2);assert.ok(Math.abs(sample(x)-c.targetMid(x))<2e-8);assert.equal(c.forwardX(x),c.forward([x,.1])[0]);}
 const shader=mouthBankFragmentSource({preparedMaterials:{kind:'photographic-oral-scene-v2'},observedClosedContact:{}});
 const displacement=shader.slice(shader.indexOf('float materialCageDisplacement('),shader.indexOf('vec2 materialCageInverse(vec2'));
 assert.ok(displacement.includes('materialCageTargetMid(flexCornerX(x))'));assert.ok(!displacement.includes('innerTransportBounds'));
});

test('external native material uses the same native columns for closed and open observations',()=>{
 const bank={preparedMaterials:{kind:'photographic-oral-scene-v3'},observedClosedContact:{},observedMobileLabial:{kind:'observed-five-view-mobile-labial-material-v3'},anchors:Array.from({length:5},()=>({nodes:Array.from({length:9},(_,i)=>({opening:[0,.5,1][i%3]}))}))};
 const source=mouthBankFragmentSource(bank);
 assert.match(source,/lipX=externalLabialActive\?innerX:mix/);
 assert.match(source,/innerX=externalLabialActive\?outerChartX\(p.x,top\):materialInnerChartX\(p.x\)/);
 assert.doesNotMatch(source,/externalColumnMode|externalLegacyUOffset/);
 assert.match(source,/if\(externalLabialActive\)return externalLabialInverse\(p\)/);
 assert.doesNotMatch(source,/externalEndpointSlope/);
 // Native silhouette extrema can precede the anatomical commissure.
 assert.match(source,/int k=outsideRight\?right:left/);
 const legacy=mouthBankFragmentSource({...bank,observedMobileLabial:{kind:'observed-five-view-mobile-labial-v2'}});
 assert.doesNotMatch(legacy,/externalLabialActive|externalColumnMode/);
});

test('strict cage compilation rejects a projected corner when given only the old fixed support',()=>{
 // Actual temporal-36 axes: strictly ordered but the last material coordinate
 // belongs beyond the declared ±.72 support. The strict compiler must keep
 // refusing this declaration; projection support is a separate explicit input.
 const sx=[-.503064692,-.278351635,-.072374851,.167340502,.496111602],tx=[-.583441913,-.275195956,.013862672,.333142310,.721444964];
 const closed=contour(sx,[0,0,0,0,0]),target=contour(tx,[0,0,0,0,0],.1);
 assert.throws(()=>compileMaterialCage({sourceContact:closed,targetContact:target}),/exceeds its support/);
});


test('projected support is continuous, retains the acquired chart and stays inside the existing quad',()=>{
 for(let i=0;i<=2000;i++){
  const extent=.65+(.92-.65)*i/2001,target=contour([-extent,-.25,0,.25,extent],[0,0,0,0,0],.1),support=projectedMaterialCageSupport({sourceContact:source,targetContact:target});
  assert.ok(support>extent&&support<.92);
 }
 assert.equal(projectedMaterialCageSupport({sourceContact:source,targetContact:source}),.72);
 for(const extent of[.92,1,Infinity])assert.throws(()=>projectedMaterialCageSupport({sourceContact:source,targetContact:contour([-extent,-.25,0,.25,extent],[0,0,0,0,0])}));
 const shader=mouthBankFragmentSource({preparedMaterials:{kind:'photographic-oral-scene-v2'},observedClosedContact:{}});
 assert.match(shader,/uniform float materialCageSupport/);
 assert.match(shader,/materialCageIdentity\|\|abs\(x\)>=materialCageSupport/);
 assert.match(shader,/materialCageSource\[0\]\.z,materialCageSupport/);
 assert.match(shader,/materialCageTarget\[5\]\.z\),materialCageSupport/);
});

test('native skin continuation is explicit and independent of acquired corner patches',()=>{
 const bank={preparedMaterials:{kind:'photographic-oral-scene-v3'},observedClosedContact:{},observedMobileLabial:{kind:'observed-five-view-mobile-labial-material-v3'},anchors:Array.from({length:5},()=>({nodes:Array.from({length:9},(_,i)=>({opening:[0,.5,1][i%3]}))}))};
 const old=mouthBankFragmentSource(bank);
 const oldFull=mouthBankFragmentSource({...bank,commissuralTissue:{kind:'observed-commissural-tissue-v2',alpha:'complement-reviewed-native-opening-coverage-v1'}});
 const oldSkin=mouthBankFragmentSource({...bank,commissuralTissue:{kind:'observed-commissural-tissue-v2',alpha:'complement-reviewed-native-labial-silhouette-v1'}});
 const skin=mouthBankFragmentSource({...bank,observedMobileLabial:{...bank.observedMobileLabial,exteriorTransport:'constant-boundary-displacement-v1'}});
 const branch=shader=>shader.slice(shader.indexOf('vec4 externalBranch(float x,bool top){'),shader.indexOf('bool externalLipDomain(float x){'));
 assert.equal(branch(oldFull),branch(old));
 assert.equal(branch(oldSkin),branch(old));
 assert.match(branch(old),/if\(abs\(x\)>=.72\)return vec4\(x,0.,0.,x\)/);
 assert.doesNotMatch(branch(skin),/abs\(x\)>=.72/);
 assert.match(branch(skin),/float dx=s.x-t.x,dy=s.y-t.y,y=t.y/);
 for(const shader of[old,oldFull,oldSkin])assert.doesNotMatch(shader,/externalExteriorInverse/);
 assert.match(skin,/if\(!externalLipDomain\(p.x\)\|\|p.y<upper.z\|\|p.y>lower.z\)return externalExteriorInverse\(p\)/);
 for(const shader of[old,oldFull,skin]){
  assert.match(shader,/color=combined\*edge/);
  assert.doesNotMatch(shader,/q=mix\(localPoint,q,edge\)/);
 }
});


test('explicit outer envelope is not expanded by a material-only tail beyond a turned aperture',()=>{
 const bank={preparedMaterials:{kind:'photographic-oral-scene-v3'},observedClosedContact:{},observedMobileLabial:{kind:'observed-five-view-mobile-labial-material-v3',exteriorTransport:'constant-boundary-displacement-v1'},anchors:Array.from({length:5},()=>({nodes:Array.from({length:9},(_,i)=>({opening:[0,.5,1][i%3]}))}))};
 const shader=mouthBankFragmentSource(bank),line=shader.match(/if\(!externalLabialActive\)\{outer\.x=min\(outer\.x,live\.x-minimumLip\);outer\.y=max\(outer\.y,live\.y\+minimumLip\);\}/)?.[0];
 assert.ok(line);
 const apply=new Function('externalLabialActive','outer','live','minimumLip','min','max',line+';return outer;');
 // Native LEFT silhouette extends to -.541, while the actual aperture starts
 // at -.489. This outer point lies in that photographed silhouette-only band.
 const boundary={x:-.18,y:-.12},tail={x:-.025,y:-.025};
 assert.deepEqual(apply(true,{...boundary},tail,0,Math.min,Math.max),boundary);
 assert.equal(apply(false,{...boundary},tail,0,Math.min,Math.max).y,tail.y);
 const profiled=mouthBankFragmentSource({...bank,observedLipThickness:{kind:'observed-lip-material-profile-v6'}});
 assert.equal(profiled.split(line).length-1,2,'main and material-profile geometry both preserve the explicit envelope');
 const legacy=mouthBankFragmentSource({...bank,observedMobileLabial:{...bank.observedMobileLabial,exteriorTransport:undefined}});
 assert.doesNotMatch(legacy,/if\(!externalLabialActive\)\{outer\.x=min/);
});
