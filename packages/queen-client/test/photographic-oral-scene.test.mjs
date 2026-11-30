import test from 'node:test';
import assert from 'node:assert/strict';
import {isPhotographicOralScene,validatePhotographicOralScene,photographicOralSceneFrame,photographicOralSceneForMouthBank,compilePhotographicOralSceneForMouthBank,photographicOralSceneSamples,oralSceneTextureUV,registerOralSceneClosedOrigin,registerOralSceneLowerLip} from '../src/head/stable-appearance/photographic-oral-scene.mjs';
import {isPreparedOralMaterial,validatePreparedOralMaterial} from '../src/head/stable-appearance/prepared-oral-material.mjs';
import {PhotographicOralSceneMaterial} from '../src/head/stable-appearance/PhotographicOralSceneMaterial.mjs';
import {MouthBankRenderer,mouthBankFragmentSource,ORAL_SCENE_MOUTH_BANK_FRAGMENT_SOURCE as shader} from '../src/head/stable-appearance/MouthBankRenderer.mjs';
import {prepareOralScenePixels} from '../src/head/stable-appearance/portrait-materials.mjs';
import {observedPhotoOpening} from '../src/head/stable-appearance/observed-oral-calibration.mjs';
import {packPhotographicOralAtlas} from '../src/head/stable-appearance/photographic-oral-atlas.mjs';
import {selectMouthBank} from '../src/head/stable-appearance/mouth-bank-selection.mjs';
import {lipOpeningMaterialWeights,lipMaterialWeights} from '../src/head/stable-appearance/lip-material-weights.mjs';
import {upperDentalTargetPoint} from '../src/head/stable-appearance/upper-dentition.mjs';
import {compileApertureRibbon} from '../src/head/stable-appearance/aperture-ribbon.mjs';
import {withMobileOralSoftDomain} from '../src/head/stable-appearance/mobile-oral-soft-domain.mjs';
import {withOralAnatomicalOwnershipFragment} from '../src/head/stable-appearance/oral-ownership-shader.mjs';
const hash=n=>n.toString(16).padStart(64,'0');
test('lower incisal registration preserves one translation and the measured cavity clearance',()=>{
 const plate={observation:{id:'lower'},shift:[0,.1]},photo={upperShift:[0,0],lowerShift:[.1,.2]};
 const source={canonical:photo,tissues:[photo,photo],upperAttachment:[0,0],lowerAttachment:[0,.3],
  support:{upper:{shift:[0,0]},lower:plate},lowerLipOffset:[.02,-.1,.4]};
 const frame={...source,contributions:[{weight:1,frame:source}]};
 const result=registerOralSceneLowerLip(frame,[0,.2],.1,.5);
 near(result.lowerAttachment[0],.02);near(result.lowerAttachment[1],.16);
 near(result.lowerLipRegistration.visible,.04);
 assert.deepEqual(result.canonical.upperShift,photo.upperShift);
 assert.deepEqual(result.support.upper,source.support.upper);
 near(result.support.lower.shift[1],-.04);
 assert.deepEqual(result.tissues[0].lowerShift,result.canonical.lowerShift);
 assert.deepEqual(result.contributions[0].frame.lowerAttachment,result.lowerAttachment);
 assert.deepEqual(frame.support.lower.shift,[0,.1]);
});

test('width-specific enamel coverage reaches the approved extent at the calibrated maximum',()=>{
 const photo={upperShift:[0,0],lowerShift:[0,0]};
 const frame={canonical:photo,tissues:[photo,photo],lowerAttachment:[0,.3],
  support:{upper:{shift:[0,0]},lower:{shift:[0,.1]}},lowerLipOffset:[0,-.08,.4],viewIndex:3};
 const active={...frame,contributions:[{weight:1,frame}],
  maximumWidthExposure:[{view:3,width:-1,depth:0,fraction:0}]};
 const visible=(opening,width)=>registerOralSceneLowerLip(active,[0,.3],.1,opening,.65,width,.91).lowerLipRegistration.visible;
 near(visible(.91,-1),0);
 near(visible(.5,-1),.08);
 near(visible(.91,0),.08);
 near(visible(.91,1),.08);
 assert.ok(visible(.8,-1)<visible(.6,-1));
});

test('soft-domain transport requires the exact native chart, not merely identical RGB and raster bounds',()=>{
 const s=wholeUpperScene(),normal=s.observations[0],soft=s.observations.find(o=>o.role==='buccal');
 soft.sourceRgbSha256=normal.sourceRgbSha256;soft.generationSha256=normal.generationSha256;
 assert.equal(withMobileOralSoftDomain(shader,s),shader);
 normal.nativeChartSha256=hash(80);soft.nativeChartSha256=hash(81);
 assert.equal(withMobileOralSoftDomain(shader,s),shader);
 soft.nativeChartSha256=normal.nativeChartSha256;
 validatePhotographicOralScene(s);assert.notEqual(withMobileOralSoftDomain(shader,s),shader);
 for(const change of[o=>o.generationSha256=hash(90),o=>o.texture.bounds=o.texture.bounds.map((v,i)=>v-(i===0?.01:0)),o=>delete o.nativeChartSha256]){
  const bad=structuredClone(s);change(bad.observations.find(o=>o.role==='buccal'));assert.equal(withMobileOralSoftDomain(shader,bad),shader);
 }
 const bad=structuredClone(s);bad.observations[0].nativeChartSha256='unbound';assert.throws(()=>validatePhotographicOralScene(bad),/SHA256/);
});
test('soft completion uses reviewed cavity bounds for both normal and tongue-tip sources',()=>{
 const s=wholeUpperScene(),normal=s.observations[0],soft=s.observations.find(o=>o.role==='buccal');
 soft.sourceRgbSha256=normal.sourceRgbSha256;soft.generationSha256=normal.generationSha256;
 normal.nativeChartSha256=soft.nativeChartSha256=hash(80);
 const legacy=withMobileOralSoftDomain(shader,s);
 assert(legacy.includes('if(!oralSceneCurve(row+1,x,cuts)||cuts.y<=cuts.x)'));
 assert(legacy.includes('if(oralSceneCurve(row+2,tx,tipCuts)&&tipCuts.y>tipCuts.x)'));
 s.anatomicalOwnership={kind:'observed-oral-anatomical-ownership-v1',evidenceSha256:hash(81),lowerArcades:[],cavityDomains:[{observation:normal.id,lowerBoundary:normal.partition.lower.map(([x,y])=>[x,y-.01]),evidenceSha256:hash(82)}],mobileLabial:[],softExclusions:[]};
 validatePhotographicOralScene(s);
 const before=structuredClone(s),owned=withMobileOralSoftDomain(shader,s);
 assert(owned.includes('if(!oralSceneCurve(row+1,x,cuts)||!oralSourceCavityCuts(row+1,x,cuts)||cuts.y<=cuts.x)'));
 assert(owned.includes('if(oralSceneCurve(row+2,tx,tipCuts)&&oralSourceCavityCuts(row+2,tx,tipCuts)&&tipCuts.y>tipCuts.x)'));
 assert.deepEqual(s,before); // reviewed data, source addresses and RGBA are not changed
 delete s.anatomicalOwnership;assert.equal(withMobileOralSoftDomain(shader,s),legacy);
});
test('coupled native lips complete cavity only from each acquired tissue partition',()=>{
 const s=wholeUpperScene(),normal=s.observations[0],soft=s.observations.find(o=>o.role==='buccal');
 validatePhotographicOralScene(s);
 assert.notEqual(normal.sourceRgbSha256,soft.sourceRgbSha256);
 const before=structuredClone(s);
 assert.equal(withMobileOralSoftDomain(shader,s),shader);
 const coupled=withMobileOralSoftDomain(shader,s,{observedAperture:true});
 assert(coupled.includes('vec3 domain=oralSceneDomains[row+1]'));
 assert(coupled.includes('vec3 tipDomain=oralSceneDomains[row+2];float tx=mix(tipDomain.x,tipDomain.y,uv.x)'));
 assert(coupled.includes('if(native.a<1.)native+=(1.-native.a)*oralMobileInterIncisal(view,uv)'));
 assert.deepEqual(s,before);
 delete normal.partition;
 assert.equal(withMobileOralSoftDomain(shader,s,{observedAperture:true}),shader);
});
test('lateral tissue borrows a live address only in a shared native chart and measured lower margin',()=>{
 const s=wholeUpperScene(),normal=s.observations[0],buccal=s.observations[3];
 buccal.sourceRgbSha256=normal.sourceRgbSha256;buccal.generationSha256=normal.generationSha256;
 normal.nativeChartSha256=buccal.nativeChartSha256=hash(84);
 const lower={...s.observations[2],id:'observed-lower',plate:'lower',texture:{...normal.texture,imageRef:4},registration:[0,.25]};
 delete lower.wholeUpperArcade;s.observations.push(lower);s.views[0].support.lower=lower.id;
 s.anatomicalOwnership={kind:'observed-oral-anatomical-ownership-v1',evidenceSha256:hash(85),lowerArcades:[{observation:lower.id,upperBoundary:[[-.3,.2],[-.2,.2],[.2,.2],[.3,.2]],evidenceSha256:hash(86)}],cavityDomains:[],mobileLabial:[],softExclusions:[]};
 validatePhotographicOralScene(s);
 const owned=withOralAnatomicalOwnershipFragment(shader,s),before=structuredClone(s);
 const coupled=withMobileOralSoftDomain(owned,s,{observedAperture:true});
 const margin=coupled.match(/float oralMobileLowerMargin\(int row,float x\)\{([\s\S]*?)\n\}/)[1].replace(/\b(?:int|float) /g,'let ');
 const sample=new Function('oralSceneCurveRows','smoothstep','row','x',margin);
 const smoothstep=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
 for(const [x,expected]of[[-.4,1],[-.25,.5],[0,0],[.25,.5],[.4,1]])near(sample([4],smoothstep,0,x),expected);
 assert.equal(sample([3],smoothstep,0,-.4),0);
 assert(coupled.includes('tissue.rgb+=lateral*(soft.rgb*tissue.a-tissue.rgb*soft.a)'));
 assert(coupled.includes('return upper+lower*(1.-uw)+tissue*(1.-uw)*(1.-lw)*(lowerWhole?1.-lower.a:1.);'));
 assert.equal(withMobileOralSoftDomain(owned,s),coupled);
 assert.deepEqual(s,before);
 assert(!coupled.includes('float lateral=1.;'));
 s.softTissueTransport='live-native-aperture-v1';
 assert.throws(()=>withMobileOralSoftDomain(owned,s,{observedAperture:true}),/full native aperture/);
 const x=Array.from({length:161},(_,i)=>-.4+i*.005);
 normal.partition.upper=x.map(v=>[v,.06]);
 normal.partition.lower=x.map(v=>[v,.18]);
 validatePhotographicOralScene(s);
 assert.throws(()=>withMobileOralSoftDomain(owned,s),/full native aperture/);
 const live=withMobileOralSoftDomain(owned,s,{observedAperture:true});
 assert(live.includes('float lateral=1.;'));
 assert(live.includes('return upper+lower*(1.-uw)+tissue*(1.-uw)*(1.-lw)*(lowerWhole?1.-lower.a:1.);'));
 delete s.softTissueTransport;
 buccal.nativeChartSha256=hash(87);
 assert(!withMobileOralSoftDomain(owned,s,{observedAperture:true}).includes('oralMobileLowerMargin'));
});
function scene(){
 const observations=[0,1].map(i=>({id:'observed-'+i,sourceRgbSha256:hash(i+1),generationSha256:hash(i+3),evidenceSha256:hash(i+5),texture:{imageRef:i,width:100+i*20,height:70+i*14,bounds:[-.5,-.2,.5,.5],coordinateConvention:'outer-texel-edges',premultiplied:true},registration:{upper:[0,.05],lower:[0,.25]},upperEdgePoints:[-.2,-.1,0,.1,.2].map(x=>[x,.05]),partition:{upper:[[-.5,.06],[0,.06],[.5,.06]],lower:[[-.5,.1],[0,.23],[.5,.1]],evidenceSha256:hash(i+7)}}));
 return{kind:'photographic-oral-scene-v1',baseRgbSha256:hash(9),coordinateFrame:{kind:'canthi-registered-mouth-chart-v1',evidenceSha256:hash(10)},observations,views:[{pose:[0,0],canonicalObservation:'observed-0',upperAttachment:[0,.05],lowerAttachmentSamples:[{opening:.5,point:[0,.20],evidenceSha256:hash(11)},{opening:1,point:[0,.30],evidenceSha256:hash(12)}],tissueTrack:{control:'tongueTip',samples:[{command:0,observation:'observed-0'},{command:.7,observation:'observed-1'}]}}]};
}
const frame=(s,command=0)=>photographicOralSceneFrame(s,0,[{opening:1,weight:1}],command);
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9);
test('independent oral scene is a prepared material with dense image references',()=>{const s=scene();assert.ok(isPhotographicOralScene(s));assert.ok(isPreparedOralMaterial(s));assert.equal(validatePreparedOralMaterial(s),s);});
test('oral coordinates cannot silently reinterpret an iris-registered archive as canthal',()=>{const s=scene();s.coordinateFrame.kind='iris-registered-mouth-chart-v1';assert.throws(()=>validatePhotographicOralScene(s),/Common measured head chart/);});
test('variable texture sizes use explicit outer-edge UV bounds and exact texel centres',()=>{for(const o of scene().observations){const t=o.texture;for(const [x,y]of[[0,0],[t.width-1,t.height-1]]){const p=[t.bounds[0]+(x+.5)*(t.bounds[2]-t.bounds[0])/t.width,t.bounds[1]+(y+.5)*(t.bounds[3]-t.bounds[1])/t.height],uv=oralSceneTextureUV(p,t);near(uv[0],(x+.5)/t.width);near(uv[1],(y+.5)/t.height);}assert.equal(oralSceneTextureUV([-1,0],t),null);}});
test('canonical dental sampling is rigid and unaffected by the tissue command',()=>{const s=scene(),h=1e-6;for(const [p,key]of[[[0,.03],'upper'],[[0,.4],'lower']]){const a=photographicOralSceneSamples(p,frame(s));for(const c of[.1,.35,.7,1]){const b=photographicOralSceneSamples(p,frame(s,c));assert.deepEqual(a,b);for(let axis=0;axis<2;axis++){const q=p.slice();q[axis]+=h;const v=photographicOralSceneSamples(q,frame(s,c))[key];for(let k=0;k<2;k++)near((v[k]-b[key][k])/h,axis===k?1:0);}}}});
test('tissue weights interpolate without changing their dental reference',()=>{const s=scene();for(const c of[0,.1,.35,.7]){const f=frame(s,c),p=photographicOralSceneSamples([0,.15],f);near(f.tissueWeight,c/.7);assert.equal(f.canonical.observation.id,'observed-0');assert.equal(p.tissues.length,2);near(p.tissues.reduce((a,b)=>a+b.weight,0),1);for(const t of p.tissues)assert.ok(t.point[1]>=.06&&t.point[1]<=.23);}});
test('jaw targets use only declared measured states and retain positive-weight normalization',()=>{const s=scene(),f=photographicOralSceneFrame(s,0,[{opening:.5,weight:.25},{opening:1,weight:.75}],0);near(f.lowerAttachment[1],.275);assert.throws(()=>photographicOralSceneFrame(s,0,[{opening:.7,weight:1}],0),/Unacquired/);assert.throws(()=>photographicOralSceneFrame(s,0,[{opening:1,weight:0}],0),/contribution/);assert.throws(()=>photographicOralSceneFrame(s,0,[{opening:1,weight:1e308}],0),/contribution/);});
test('bad references, nonfinite geometry and inconsistent partitions are rejected',()=>{for(const change of[s=>s.baseRgbSha256='bad',s=>s.observations[0].texture.imageRef=1,s=>s.observations[0].texture.bounds[2]=-.5,s=>s.observations[0].registration.upper[1]=NaN,s=>s.observations[0].partition.lower[1][0]=.1,s=>s.observations[0].upperEdgePoints[0][1]=Infinity,s=>s.views[0].canonicalObservation='absent',s=>s.views[0].tissueTrack.samples[1].command=0]){const s=scene();change(s);assert.throws(()=>validatePhotographicOralScene(s),RangeError);}});
function fakeGL(){let next=1;const uploads=[],deleted=[],gl={uploads,deleted,NO_ERROR:0,TEXTURE_2D:1,TEXTURE_MIN_FILTER:2,TEXTURE_MAG_FILTER:3,TEXTURE_WRAP_S:4,TEXTURE_WRAP_T:5,LINEAR:6,NEAREST:7,CLAMP_TO_EDGE:8,RGBA8:9,RGBA32F:10,RGBA:11,UNSIGNED_BYTE:12,FLOAT:13,MAX_TEXTURE_IMAGE_UNITS:14,MAX_TEXTURE_SIZE:15,TEXTURE10:100,TEXTURE13:103,createTexture:()=>next++,getParameter:k=>k===15?4096:16,getError:()=>0,activeTexture:()=>{},bindTexture:()=>{},texParameteri:()=>{},texStorage2D:()=>{},texSubImage2D:(...args)=>uploads.push(args),deleteTexture:t=>deleted.push(t)};return gl;}
test('GPU packs native observations at one-to-one scale without altering their bytes',()=>{const s=scene(),gl=fakeGL(),pixels=s.observations.map((o,k)=>Uint8Array.from({length:o.texture.width*o.texture.height*4},(_,i)=>i%4===3?255:(i*7+k*73)%256)),atlas=packPhotographicOralAtlas(s.observations,pixels,4096,65*1024*1024),material=new PhotographicOralSceneMaterial(gl,s,pixels);assert.equal(gl.uploads.length,2);assert.deepEqual(gl.uploads[0][8],atlas.pixels);for(const [i,o]of s.observations.entries()){const slot=atlas.slots.get(o.id);assert.equal(slot.width,o.texture.width);assert.equal(slot.height,o.texture.height);for(let y=0;y<slot.height;y++){const start=((slot.y+y)*atlas.width+slot.x)*4;assert.deepEqual(atlas.pixels.subarray(start,start+slot.width*4),pixels[i].subarray(y*slot.width*4,(y+1)*slot.width*4));}}assert.equal(material.gpuTextureBytes,atlas.pixels.length+3*2*16);material.dispose();assert.equal(material.gpuTextureBytes,0);assert.equal(gl.deleted.length,2);});
test('invalid decoded premultiplication is rejected before allocating GPU resources',()=>{const s=scene(),gl=fakeGL(),pixels=s.observations.map(o=>new Uint8Array(o.texture.width*o.texture.height*4));pixels[1][0]=1;assert.throws(()=>new PhotographicOralSceneMaterial(gl,s,pixels),/premultiplied/);assert.equal(gl.deleted.length,0);});

test('strict scene envelopes bound every attachment and the cumulative image allocation',()=>{
 for(const change of[s=>s.fixturePath='/private/photo',s=>s.observations[0].texture.path='photo.png',s=>s.observations[0].registration.lower[0]=4.001,s=>s.observations[0].upperEdgePoints[0][1]=-4.01,s=>s.views[0].upperAttachment[1]=4.01,s=>s.views[0].lowerAttachmentSamples[0].point[1]=4.01,s=>s.views.push(structuredClone(s.views[0]))]){const s=scene();change(s);assert.throws(()=>validatePhotographicOralScene(s),RangeError);}
 const s=scene();s.observations=Array.from({length:5},(_,i)=>({...structuredClone(s.observations[i%2]),id:'observed-'+i,texture:{...s.observations[0].texture,imageRef:i,width:2048,height:2048}}));
 assert.throws(()=>validatePhotographicOralScene(s),/resource limit/);
});
function bank(s=scene()){
 const inner=[[-.5,0],[-.35,-.05],[0,-.08],[.35,-.05],[.5,0],[.35,.08],[0,.1],[-.35,.08]],frame=[384,384,100,0],outer=Array.from({length:20},(_,i)=>[-.55*Math.cos(i*Math.PI/10),-.17*Math.sin(i*Math.PI/10)]);
 const anchors=Array.from({length:5},(_,index)=>({index,reference:{frame,inner8:inner,outer20:outer},oralFallbackRgb:[0,0,0],nodes:Array.from({length:9},(_,n)=>({width:[-1,0,1][Math.floor(n/3)],opening:[0,.5,1][n%3]}))}));
 return {version:2,oralOrigin:-.25,preparedMaterials:s,anchors,upperLipLift:{kind:'measured-upper-lip-lift-v1',openings:[0,.5,1],widths:[-1,0,1],valuesIOD:Array.from({length:3},()=>[0,0,0])}};
}
test('lip-state contributions select acquired views explicitly and never borrow frontal tissue',()=>{
 const s=scene(),b=bank(s);
 const f=photographicOralSceneForMouthBank(s,b,[{layer:4,weight:.6},{layer:5,weight:.4}],.35);
 near(f.lowerAttachment[1],.24);near(f.tissueWeight,.5);assert.equal(f.viewSelection.transitionQualified,false);
 assert.equal(photographicOralSceneForMouthBank(s,b,[{layer:3,weight:1}],0),null);
 assert.throws(()=>photographicOralSceneForMouthBank(s,b,[{layer:13,weight:1}],0),/no acquired oral scene/);
 assert.throws(()=>photographicOralSceneForMouthBank(s,b,[{layer:4,weight:.5},{layer:4,weight:.5}],0),/Valid lip/);
 s.views.push({...structuredClone(s.views[0]),pose:[-1,0]});assert.equal(photographicOralSceneForMouthBank(s,b,[{layer:4,weight:.4},{layer:13,weight:.6}],0).viewIndex,1);
});
test('crossing equal angular weights preserves continuous measured attachments and source weights',()=>{
 const s=scene(),v=structuredClone(s.views[0]);v.pose=[-1,0];v.upperAttachment=[.12,.08];v.lowerAttachmentSamples[0].point=[.10,.25];v.lowerAttachmentSamples[1].point=[.10,.35];s.views.push(v);const b=bank(s);
 const evaluate=w=>photographicOralSceneForMouthBank(s,b,[{layer:5,weight:1-w},{layer:14,weight:w}],.35);
 for(const w of [0,.1,.499999,.5,.500001,.9,1]){const f=evaluate(w);near(f.upperAttachment[0],.12*w);near(f.lowerAttachment[1],.30+.05*w);near(f.contributions.reduce((a,c)=>a+c.weight,0),1);
  for(const {frame:g}of f.contributions){assert.deepEqual(g.upperAttachment,f.upperAttachment);assert.deepEqual(g.lowerAttachment,f.lowerAttachment);for(const p of[g.canonical,...g.tissues])for(let i=0;i<2;i++){near(p.observation.registration.upper[i]+p.upperShift[i],f.upperAttachment[i]);near(p.observation.registration.lower[i]+p.lowerShift[i],f.lowerAttachment[i]);}}
 }
 const before=evaluate(.499999),after=evaluate(.500001);assert.equal(before.viewIndex,0);assert.equal(after.viewIndex,1);near(after.upperAttachment[0]-before.upperAttachment[0],.12*.000002);
 assert.equal(evaluate(0).contributions.length,1);assert.equal(evaluate(1).contributions.length,1);
});

test('calibrated view phases drive the same native jaw states while optical masses remain independent of opening',()=>{
 const s=scene(),left=structuredClone(s.views[0]);left.pose=[-1,0];left.lowerAttachmentSamples[0].point=[0,.21];left.lowerAttachmentSamples[1].point=[0,.39];s.views.push(left);
 const b=bank(s),phases=[.7,.3,null,null,null],selection=selectMouthBank(b,0,1,[0,1],[.4,.6],2,{smoothMaterials:true,frontalMaterialOpening:.7,viewMaterialOpenings:phases});
 const f=photographicOralSceneForMouthBank(s,b,selection.nodes,0,{opticalWeights:[.4,.6,0,0,0],materialPhases:phases});
 assert.deepEqual(f.contributions.map(c=>c.weight),[.4,.6]);assert.deepEqual(f.viewSelection.materialPhases,phases);near(f.lowerAttachment[1],.4*.24+.6*.21);
 const oldMass=photographicOralSceneForMouthBank(s,b,selection.nodes,0);assert.notDeepEqual(oldMass.contributions.map(c=>c.weight),[.4,.6]);
 assert.ok(selection.nodes.some(n=>n.layer===12||n.layer===13));assert.ok(!selection.nodes.some(n=>n.layer===14));
 assert.throws(()=>selectMouthBank(b,0,1,[0,1],[.4,.6],2,{viewMaterialOpenings:[.7,null,null,null,null]}),/no measured opening phase/);
 assert.throws(()=>photographicOralSceneForMouthBank(s,b,selection.nodes,0,{opticalWeights:[1,0,0,0,0]}),/optical view/);
 for(const p of [1e-30,1e-24,1e-12,.2,.5,.8]){
  const a=lipOpeningMaterialWeights(p,.12),old=lipMaterialWeights(2*p-1,.12);a.forEach((v,i)=>near(v,old[i]));assert.ok(a[1]>0);
 }
 assert.throws(()=>lipOpeningMaterialWeights(-.1,.12));
});

test('the measured closed origin registers both arches and tissue together, independently of their visible edges',()=>{
 const s=scene();s.views.push({...structuredClone(s.views[0]),pose:[-1,0]});const f=photographicOralSceneForMouthBank(s,bank(s),[{layer:5,weight:.4},{layer:14,weight:.6}],.35),before=structuredClone(f),origins=[[0,0],[-.04,.15],null,null,null],target=[-.01,.02],registered=registerOralSceneClosedOrigin(f,{targetOrigin:target,sourceOrigins:origins}),delta=[.014,-.07];
 assert.deepEqual(f,before);registered.closedOriginRegistration.delta.forEach((v,i)=>near(v,delta[i]));
 for(let i=0;i<2;i++){near(registered.lowerAttachment[i]-registered.upperAttachment[i],f.lowerAttachment[i]-f.upperAttachment[i]);near(registered.upperAttachment[i],f.upperAttachment[i]+delta[i]);}
 for(const c of registered.contributions){const original=f.contributions.find(q=>q.anchor===c.anchor).frame,priorMaterials=[original.canonical,...original.tissues],materials=[c.frame.canonical,...c.frame.tissues];for(let j=0;j<materials.length;j++){assert.equal(materials[j].observation,priorMaterials[j].observation);for(const key of['upperShift','lowerShift'])materials[j][key].forEach((v,i)=>near(v,priorMaterials[j][key][i]+delta[i]));}}
 assert.equal(registered.closedOriginRegistration.independentPlateTranslation,false);assert.equal(registered.closedOriginRegistration.sourcePixelsChanged,false);
 assert.throws(()=>registerOralSceneClosedOrigin(f,{targetOrigin:target,sourceOrigins:[[0,0],null,null,null,null]}),/Missing acquired/);
});
test('combined rotations use three acquired views and reject an unacquired contribution even at small weight',()=>{
 const s=scene();s.views.push({...structuredClone(s.views[0]),pose:[-1,0]},{...structuredClone(s.views[0]),pose:[0,-1]});
 const f=photographicOralSceneForMouthBank(s,bank(s),[{layer:5,weight:.2},{layer:14,weight:.3},{layer:23,weight:.5}],0);
 assert.deepEqual(f.contributions.map(c=>c.weight),[.2,.3,.5]);assert.equal(f.viewSelection.kind,'registered-acquired-view-blend');
 assert.throws(()=>photographicOralSceneForMouthBank(s,bank(s),[{layer:5,weight:.999},{layer:32,weight:.001}],0),/no acquired oral scene/);
 s.views.push({...structuredClone(s.views[0]),pose:[1,0]});assert.throws(()=>photographicOralSceneForMouthBank(s,bank(s),[{layer:5,weight:.25},{layer:14,weight:.25},{layer:23,weight:.25},{layer:32,weight:.25}],0),/three acquired/);
});
test('oral atlas rejects allocation overruns and its texel edges cannot leak a neighbour',()=>{
 const s=scene(),pixels=s.observations.map(o=>new Uint8Array(o.texture.width*o.texture.height*4).fill(127)),atlas=packPhotographicOralAtlas(s.observations,pixels,256,1000000);
 for(const slot of atlas.slots.values())for(const v of[0,.00001,.5,.99999,1])for(const [offset,size,extent]of[[slot.x,slot.width,atlas.width],[slot.y,slot.height,atlas.height]]){
  const uv=(offset+Math.max(.5/size,Math.min(1-.5/size,v))*size)/extent,texel=uv*extent-.5;
  assert.ok(texel>=offset-1e-10&&texel<=offset+size-1+1e-10);
 }
 assert.throws(()=>packPhotographicOralAtlas(s.observations,pixels,99,1000000),/dimensions/);
 assert.throws(()=>packPhotographicOralAtlas(s.observations,pixels,256,100),/resource limit/);
 assert.throws(()=>packPhotographicOralAtlas([s.observations[0],s.observations[0]],pixels,256,1000000),/Unique/);
});
test('scene shader samples independent observations and uses geometric aperture without a bank-mass fade',()=>{
 assert.equal(mouthBankFragmentSource(bank()),shader);
 assert.ok(shader.includes('float oralCoverage=interior;'));
 assert.ok(shader.includes('combined=oral*oralCoverage+combined*(1.-interior)'));
 assert.ok(!shader.includes('photographicOralSourcePoint'));
 assert.ok(!shader.includes('tongueMaterial('));assert.ok(!shader.includes('palateMaterial('));
 const start=shader.indexOf('vec4 headOralMaterial('),end=shader.indexOf('uniform bool labialAttachmentEnabled;',start);
 assert.ok(!shader.slice(start,end).includes('oralSample('));
});
test('renderer binds independent samplers on first rest and reports actual scene coverage',()=>{
 const b=bank(),gl=fakeGL(),uniforms=new Map();Object.assign(gl,{BLEND_COLOR:21,MAX_ARRAY_TEXTURE_LAYERS:22,getParameter:key=>key===21?[0,0,0,0]:256,getProgramParameter:()=>true,getUniformLocation:(_p,key)=>key,getProgramInfoLog:()=>'',getShaderInfoLog:()=>''});
 for(const name of ['createProgram','createShader','createVertexArray','createBuffer'])gl[name]=()=>({});
 for(const name of ['shaderSource','useProgram','compileShader','attachShader','linkProgram','deleteShader','deleteProgram','deleteVertexArray','deleteBuffer','bindVertexArray','bindBuffer','bufferData','enableVertexAttribArray','vertexAttribPointer','texStorage3D','texSubImage3D','blendColor','blendFunc','drawArrays'])gl[name]=()=>{};
 for(const name of ['uniform1i','uniform1f','uniform2f','uniform3f','uniform1iv','uniform1fv','uniform2fv','uniform3fv','uniform4fv'])gl[name]=(key,...args)=>uniforms.set(key,args.map(v=>ArrayBuffer.isView(v)||Array.isArray(v)?Array.from(v):v));
 const pixels=Array.from({length:45},()=>new Uint8Array(256*256*4)),oralScenePixels=b.preparedMaterials.observations.map(o=>new Uint8Array(o.texture.width*o.texture.height*4)),head={projectReferencePoint:p=>p,projectHeadPoint:p=>p};
 const r=new MouthBankRenderer(gl,b,pixels,head,{oralScenePixels}),ref=b.anchors[0].reference,controls={speechWidth:0,speechOpening:0,speechJaw:0,mouthWidth:0,mouthCorner:0,mouthStretch:0,mouthCornerLeft:0,mouthCornerRight:0},args={target:ref.frame,rest:Float32Array.from(ref.inner8.flat()),live:Float32Array.from(ref.inner8.flat()),controls,fields:[0],weights:[1],count:1,restTexture:{},noseFloor:-.42,iod:100};
 r.draw(args);assert.deepEqual(uniforms.get('oralSceneEnabled'),[0]);for(const [name,unit]of[['oralSceneAtlas',10],['oralSceneCurves',11]])assert.deepEqual(uniforms.get(name),[unit]);assert.equal(r.diagnostics.oralReveal,0);
 r.draw({...args,controls:{...controls,speechOpening:.025,speechJaw:.025,speechTongueTip:.35}});assert.deepEqual(uniforms.get('oralSceneEnabled'),[1]);assert.equal(r.diagnostics.oralReveal,1);assert.deepEqual(r.diagnostics.oralNodes,[]);near(r.diagnostics.sampling.oralScene.tissueWeight,.5);assert.equal(r.diagnostics.sampling.oralScene.coverageMode,'geometric-aperture');
 const retained=r.retainMaterials(),replacement=new MouthBankRenderer(gl,b,pixels,head,{mouthResources:retained.lease});
 assert.equal(gl.uploads.length,2);assert.equal(replacement.gpuTextureBytes,r.gpuTextureBytes);
 assert.equal(r.canUpdateMakeup,false);assert.equal(replacement.canUpdateMakeup,false);
 assert.throws(()=>r.updateMakeup({},new Map()),/shared by a replacement/);
 r.dispose();assert.equal(r.gpuTextureBytes,0);assert.equal(gl.deleted.length,0);
 retained.release();retained.release();
 assert.equal(replacement.canUpdateMakeup,true);
 replacement.draw({...args,controls:{...controls,speechOpening:.025,speechJaw:.025,speechTongueTip:.35}});
 near(replacement.diagnostics.sampling.oralScene.tissueWeight,.5);
 replacement.dispose();assert.equal(gl.deleted.length,3);
 const observed={kind:'canthal-reader-oral-calibration-v4',increasesIOD:[[0,.2,.39],[0,.2,.39],[0,.2,.39]],centreRegistration:{kind:'canthal-pose-relative-oral-centres-v1',coordinateFrameKind:'canthi-registered-mouth-chart-v1',referenceFrame:ref.frame,centresHeadY:[[.02,.06,.1],[.02,.06,.1],[.02,.06,.1]]}};
 let projectedRestPoints=0;
 const canthalHead={...head,projectNeutralSpeechPoint:p=>{projectedRestPoints++;return p;},rotateOralVector:p=>p.slice(0,2)};
 const canthal=new MouthBankRenderer(gl,b,pixels,canthalHead,{oralScenePixels,observedOralCalibration:observed});
 canthal.draw({...args,controls:{...controls,speechOpening:1,speechJaw:1}});
 assert.equal(projectedRestPoints,8);assert.ok(canthal.diagnostics.commonCentreDiagnostic);
 assert.ok(Math.abs(uniforms.get('centreShift')[0]-.08*observedPhotoOpening(observed,1,0))<1e-7);
 assert.deepEqual(canthal.diagnostics.commonCentreDiagnostic.neutralScreen,[384,385]);
 canthal.reset();assert.equal(canthal.diagnostics.commonCentreDiagnostic,null);canthal.dispose();
});
test('oral media preparation preserves variable image dimensions and premultiplies once',async()=>{
 const s=scene(),saved={bitmap:globalThis.createImageBitmap,canvas:globalThis.OffscreenCanvas},sizes=[],closed=[];
 const media=s.observations.map((o,i)=>({textureId:i,image:new Uint8Array([i]),size:[o.texture.width,o.texture.height]}));
 globalThis.createImageBitmap=async blob=>{const i=new Uint8Array(await blob.arrayBuffer())[0];return {width:media[i].size[0],height:media[i].size[1],close:()=>closed.push(i)};};
 globalThis.OffscreenCanvas=class{constructor(w,h){this.width=w;this.height=h;sizes.push([w,h]);}getContext(){return {clearRect(){},drawImage(){},getImageData(_x,_y,w,h){const rgba=new Uint8ClampedArray(w*h*4);for(let i=0;i<rgba.length;i+=4)rgba.set([200,100,50,128],i);return {data:rgba};}};}};
 try{const p=await prepareOralScenePixels(s,media);assert.deepEqual(sizes,[[Math.max(...media.map(m=>m.size[0])),Math.max(...media.map(m=>m.size[1]))]]);assert.deepEqual(closed,[0,1]);for(const [i,bytes]of p){assert.equal(bytes.length,media[i].size[0]*media[i].size[1]*4);assert.deepEqual([...bytes.subarray(0,4)],[100,50,25,128]);}await assert.rejects(prepareOralScenePixels(s,[{...media[0],size:[1,1]},media[1]]),/binding mismatch/);}
 finally{globalThis.createImageBitmap=saved.bitmap;globalThis.OffscreenCanvas=saved.canvas;}
});

test('v3 soft native material has no dental attachment and cannot alter rigid plate registration',()=>{
 const s=scene();s.kind='photographic-oral-scene-v3';s.observations.forEach(o=>o.role='articulated');s.views[0].support={upper:null,lower:null};s.views[0].buccalObservation='soft-native';
 const soft={id:'soft-native',role:'buccal',viewPose:[0,0],sourceRgbSha256:hash(31),generationSha256:hash(32),evidenceSha256:hash(33),admissibleRegionEvidenceSha256:hash(34),texture:{...s.observations[0].texture,imageRef:2},boundary:{upper:[[-.4,.1],[0,0],[.4,.1]],lower:[[-.4,.1],[0,.4],[.4,.1]]}};s.observations.push(soft);
 validatePhotographicOralScene(s);const f=frame(s),base=frame(scene());assert.deepEqual(f.canonical.upperShift,base.canonical.upperShift);assert.deepEqual(f.canonical.lowerShift,base.canonical.lowerShift);assert.deepEqual(f.buccal,{observation:soft});
 const moved=registerOralSceneClosedOrigin({...f,contributions:[{weight:1,anchor:0,frame:f}]},{targetOrigin:[.02,.03],sourceOrigins:[[0,0],null,null,null,null]});assert.deepEqual(moved.buccal,f.buccal);
 const gl=fakeGL(),values=new Map();for(const key of['uniform1i','uniform2f','uniform1iv','uniform2fv','uniform3fv','uniform4fv'])gl[key]=(u,...a)=>values.set(u,a);const uniforms=new Proxy({},{get:(_,k)=>k});
 const pixels=s.observations.map(o=>new Uint8Array(o.texture.width*o.texture.height*4));const gpu=new PhotographicOralSceneMaterial(gl,s,pixels);gpu.apply(uniforms,f);
 assert.equal(values.get('oralSceneStride')[0],6);assert.deepEqual(Array.from(values.get('oralSceneBuccalCounts[0]')[0]),[3,3,0,0,0,0]);assert.deepEqual(values.get('oralSceneShifts[0]')[0].slice(20,24),[0,0,0,0]);gpu.dispose();
 const old=structuredClone(s);old.kind='photographic-oral-scene-v2';assert.throws(()=>validatePhotographicOralScene(old));
 const bad=structuredClone(s);bad.observations[2].boundary.lower[1][1]=-.1;assert.throws(()=>validatePhotographicOralScene(bad),/crosses/);
});

function wholeUpperScene(){
 const s=scene();s.kind='photographic-oral-scene-v3';s.observations.forEach(o=>o.role='articulated');
 const upper={id:'entire-upper',role:'support',plate:'upper',viewPose:[0,0],sourceRgbSha256:hash(41),generationSha256:hash(42),evidenceSha256:hash(43),admissibleRegionEvidenceSha256:hash(44),texture:{...s.observations[0].texture,imageRef:2},registration:[.03,.08],wholeUpperArcade:{kind:'single-observed-upper-arcade-v1',lowerBoundary:[[-.4,.015],[0,.09],[.4,.015]],contactPoints:[-.2,-.1,0,.1,.2].map(x=>[x,.04]),evidenceSha256:hash(45)}};
 const soft={id:'soft-native',role:'buccal',viewPose:[0,0],sourceRgbSha256:hash(31),generationSha256:hash(32),evidenceSha256:hash(33),admissibleRegionEvidenceSha256:hash(34),texture:{...s.observations[0].texture,imageRef:3},boundary:{upper:[[-.4,.1],[0,0],[.4,.1]],lower:[[-.4,.1],[0,.4],[.4,.1]]}};
 s.observations.push(upper,soft);s.views[0].support={upper:upper.id,lower:null};s.views[0].buccalObservation=soft.id;return s;
}
test('photographic canonical route keeps the standard rigid maxillary path active',()=>{
 const s=wholeUpperScene();s.anatomicalOwnership={kind:'observed-oral-anatomical-ownership-v1',evidenceSha256:hash(90),lowerArcades:[],cavityDomains:[],mobileLabial:[],softExclusions:[]};
 const upper=s.observations[2],soft=s.observations[3];soft.sourceRgbSha256=upper.sourceRgbSha256;soft.generationSha256=upper.generationSha256;
 s.upperArcadeProjection={kind:'observed-global-upper-arcade-projection-v1',evidenceSha256:hash(91),contextPairs:[{upper:upper.id,buccal:soft.id}]};
 s.anatomicalOwnership.softExclusions=[{observation:upper.id,softObservation:soft.id,evidenceSha256:hash(92)}];
 const b=bank(s);b.observedClosedContact={};b.observedMobileLabial={kind:'observed-five-view-mobile-labial-v2',coordinateFrame:{referenceCanthalFrame:[384,200,150,0]}};
 const gl=fakeGL(),uniforms=new Map();Object.assign(gl,{BLEND_COLOR:21,MAX_ARRAY_TEXTURE_LAYERS:22,getParameter:key=>key===21?[0,0,0,0]:256,getProgramParameter:()=>true,getUniformLocation:(_p,key)=>key,getProgramInfoLog:()=>'',getShaderInfoLog:()=>''});
 for(const name of ['createProgram','createShader','createVertexArray','createBuffer'])gl[name]=()=>({});
 for(const name of ['shaderSource','useProgram','compileShader','attachShader','linkProgram','deleteShader','deleteProgram','deleteVertexArray','deleteBuffer','bindVertexArray','bindBuffer','bufferData','enableVertexAttribArray','vertexAttribPointer','texStorage3D','texSubImage3D','blendColor','blendFunc','drawArrays'])gl[name]=()=>{};
 for(const name of ['uniform1i','uniform1f','uniform2f','uniform3f','uniform1iv','uniform1fv','uniform2fv','uniform3fv','uniform4fv'])gl[name]=(key,...args)=>uniforms.set(key,args.map(v=>ArrayBuffer.isView(v)||Array.isArray(v)?Array.from(v):v));
 const pixels=Array.from({length:45},()=>new Uint8Array(256*256*4)),oralScenePixels=s.observations.map(o=>new Uint8Array(o.texture.width*o.texture.height*4)),head={projectReferencePoint:p=>p,projectHeadPoint:p=>p,rotateOralVector:v=>v.slice(0,2)};
 const renderer=new MouthBankRenderer(gl,b,pixels,head,{oralScenePixels}),ref=b.anchors[0].reference,contour=Float32Array.from(ref.inner8.flat()),closed=contour.slice();
 for(let k=1;k<4;k++){const other=(8-k)%8,y=(closed[k*2+1]+closed[other*2+1])*.5;closed[k*2+1]=closed[other*2+1]=y;}
 const args={target:ref.frame,rest:contour,live:contour,physicalRestContour:closed,physicalContact:{phase:.5,contact:false,centreShift:0,contour,closedContour:closed,referenceContactContour:closed},controls:{speechWidth:0,speechOpening:.5,speechJaw:.5,mouthWidth:0,mouthCorner:0,mouthStretch:0,mouthCornerLeft:0,mouthCornerRight:0},fields:[0],weights:[1],count:1,restTexture:{},noseFloor:-.42,iod:100};renderer.draw(args);
 assert.deepEqual(uniforms.get('upperDentition'),[1]);assert(renderer.diagnostics.sampling.upperArch);
 assert(uniforms.has('oralCanonicalOffset'));assert(uniforms.has('oralSceneIncisals[0]'));assert(uniforms.has('oralCanonicalSoftTexels'));assert(!uniforms.has('oralUpperFields[0]'));
 const fragment=mouthBankFragmentSource(b);assert(fragment.includes('oralCanonicalEnamel(row+3,oralCanonicalSourcePoint(p))'));assert(fragment.includes('oralSceneUpperCut(row+3,upperSource.x,ownerCut)'));
 assert(!fragment.includes('whole?ownerCut+oralSceneShifts[row+3].y'));
 const ribbon=compileApertureRibbon({x:[-.5,-.25,0,.25,.5],mean:[0,0,0,0,0],gap:[0,.1,.2,.1,0]});
 renderer.draw({...args,physicalContact:{...args.physicalContact,ribbon,currentCanthalFrame:[384,200,145,30],mobileLabial:{angularMass:.7},sourcePhases:[.5,.5,.5,.5,.5],opticalWeights:[1,0,0,0,0],oralClosedOrigin:[384,384],sourceClosedOrigins:Array.from({length:5},()=>[0,0])}});
 const sampling=renderer.diagnostics.sampling,chart=sampling.headChart,arch=sampling.upperArch;
 assert(sampling.canthalOralProjection);assert.notDeepEqual(chart,sampling.canthalOralProjection.baseline);
 const screen=p=>{const q=upperDentalTargetPoint(arch,p),a=chart.x,b=chart.y,det=a[0]*b[1]-a[1]*b[0],x=q[0]-a[2],y=q[1]-b[2];return[(x*b[1]-a[1]*y)/det,(a[0]*y-x*b[0])/det];};
 const start=screen([0,0]),end=screen([0,.05]),expected=head.rotateOralVector([0,.05*ref.frame[2],0]);
 assert(Math.abs((end[0]-start[0])-expected[0])<1e-5);assert(Math.abs((end[1]-start[1])-expected[1])<1e-5);
 assert.deepEqual(uniforms.get('upperDentalX')[0],arch.x);renderer.dispose();
});
test('whole upper arcade owns its photograph, curved partition and contact edge together',()=>{
 const s=wholeUpperScene(),f=frame(s),p=[.3,.03],q=photographicOralSceneSamples(p,f),legacy=structuredClone(s);delete legacy.observations[2].wholeUpperArcade;
 assert.equal(f.upperPlateOwner,'entire-upper');assert.equal(q.upperPlateOwner,'entire-upper');assert.equal(q.canonicalUpperFallback,false);
 assert.equal(q.upperWeight,0);assert.equal(q.tissues.length,2);assert.equal(photographicOralSceneSamples(p,frame(legacy)).upperWeight,1);
 assert.deepEqual(f.upperAttachment,frame(legacy).upperAttachment);assert.deepEqual(f.lowerAttachment,frame(legacy).lowerAttachment);
 for(const p of [[0,-.05],[.1,-.02]]){const a=photographicOralSceneSamples(p,f);assert.equal(a.upperWeight,1);near(a.upper[0],p[0]+.03);near(a.upper[1],p[1]+.03);}
 // Beyond the acquired curve domain there is no invented/clamped partition.
 const outside=photographicOralSceneSamples([.45,.03],f);assert.equal(outside.outsidePartitionDomain,true);assert.deepEqual(outside.tissues,[]);
});
test('whole upper arcade rejects a different plate, an unbound curve or a cut through its measured teeth',()=>{
 for(const mutate of [s=>s.observations[2].wholeUpperArcade=null,s=>s.observations[2].plate='lower',s=>s.observations[2].wholeUpperArcade.evidenceSha256='bad',s=>s.observations[2].wholeUpperArcade.lowerBoundary[1][1]=.02,s=>s.observations[2].wholeUpperArcade.lowerBoundary[1][0]=-.5,s=>s.observations[2].wholeUpperArcade.contactPoints[0][0]=-.45]){const s=wholeUpperScene();mutate(s);assert.throws(()=>validatePhotographicOralScene(s));}
});
test('GPU whole upper selection and F contact uniforms use one bound native source, including closed-origin movement',()=>{
 const s=wholeUpperScene(),f=frame(s),gl=fakeGL(),values=new Map();for(const key of['uniform1i','uniform2f','uniform1iv','uniform2fv','uniform3fv','uniform4fv'])gl[key]=(u,...a)=>values.set(u,a);const uniforms=new Proxy({},{get:(_,k)=>k});
 const material=new PhotographicOralSceneMaterial(gl,s,s.observations.map(o=>new Uint8Array(o.texture.width*o.texture.height*4)));
 const moved=registerOralSceneClosedOrigin({...f,contributions:[{weight:1,anchor:0,frame:f}]},{targetOrigin:[.02,.03],sourceOrigins:[[0,0],null,null,null,null]});material.apply(uniforms,moved);
 assert.deepEqual(Array.from(values.get('oralSceneSupports[0]')[0]),[2,0,0,0,0,0]);
 const contact=Array.from(values.get('oralSceneIncisals[0]')[0]);s.observations[2].wholeUpperArcade.contactPoints.forEach((p,k)=>{assert.ok(Math.abs(contact[k*2]-(p[0]-.03+.02))<1e-7);assert.ok(Math.abs(contact[k*2+1]-(p[1]-.03+.03))<1e-7);});
 assert.equal(moved.upperPlateOwner,'entire-upper');assert.deepEqual(s.observations[2].registration,[.03,.08]);material.dispose();
});

import {compileUpperArcadeProjection,withUpperArcadeProjectionFragment} from '../src/head/stable-appearance/upper-arcade-material.mjs';
import {projectUpperArcadePoint,unprojectUpperArcadePoint} from '../src/head/stable-appearance/upper-arcade-projection.mjs';
test('global upper projection preserves the datum and binds F contacts, source lookup and native context to one field',()=>{
 const s=wholeUpperScene(),a=s.observations[2],soft=s.observations[3];soft.sourceRgbSha256=a.sourceRgbSha256;soft.generationSha256=a.generationSha256;
 const b=structuredClone(a);b.id='other-upper';b.texture.imageRef=4;b.viewPose=[1,0];b.registration=[.01,.06];b.wholeUpperArcade.lowerBoundary.forEach(p=>p[1]+=.12*p[0]+.3*p[0]*p[0]);b.wholeUpperArcade.contactPoints.forEach(p=>p[1]=0);
 const wall=structuredClone(soft);wall.id='other-soft';wall.texture.imageRef=5;wall.viewPose=[1,0];s.observations.push(b,wall);
 s.views.push({...structuredClone(s.views[0]),pose:[1,0],support:{upper:b.id,lower:null},buccalObservation:wall.id});
 s.upperArcadeProjection={kind:'observed-global-upper-arcade-projection-v1',evidenceSha256:hash(91),contextPairs:[{upper:a.id,buccal:soft.id}]};validatePhotographicOralScene(s);
 const f0=frame(s),f1=photographicOralSceneFrame(s,1,[{opening:.5,weight:1}],0),f={...f0,contributions:[{weight:.4,frame:f0},{weight:.6,frame:f1}]},projection=compileUpperArcadeProjection(s).sample(f);
 assert.deepEqual(projection.map(p=>p.sameNativeContext),[true,false]);
 for(const [j,p]of projection.entries()){
  assert.deepEqual(projectUpperArcadePoint(p,p.sourceDatum),p.targetDatum);assert.equal(p.scaleX,1);
  for(const [i,q]of [a,b][j].wholeUpperArcade.contactPoints.entries()){assert.deepEqual(p.contacts[i],projectUpperArcadePoint(p,q));const inverse=unprojectUpperArcadePoint(p,p.contacts[i]);inverse.forEach((v,k)=>near(v,q[k]));}
 }
 const gl=fakeGL(),values=new Map();for(const key of['uniform1i','uniform2f','uniform1iv','uniform2fv','uniform3fv','uniform4fv'])gl[key]=(u,...args)=>values.set(u,args.map(x=>ArrayBuffer.isView(x)?Array.from(x):x));
 const gpu=new PhotographicOralSceneMaterial(gl,s,s.observations.map(o=>new Uint8Array(o.texture.width*o.texture.height*4))),uniforms=new Proxy({},{get:(_,k)=>k});gpu.apply(uniforms,f);
 assert.deepEqual(values.get('oralUpperSameNativeContext')[0],[1,0,0]);
 const contacts=new Float32Array(10);projection.forEach((p,j)=>p.contacts.forEach((q,k)=>q.forEach((v,i)=>contacts[k*2+i]+=f.contributions[j].weight*v)));
 assert.deepEqual(values.get('oralSceneIncisals[0]')[0],Array.from(contacts));
 assert.deepEqual(gpu.upperProjectionFrame,projection);gpu.apply(uniforms,null);assert.equal(gpu.upperProjectionFrame,null);gpu.dispose();
 const projectedShader=withUpperArcadeProjectionFragment(shader);
 assert.ok(projectedShader.includes('oralUpperSourcePoint(view,p)'));assert.ok(!projectedShader.includes('id==11'));assert.ok(projectedShader.includes('if(!oralSceneUpperCut(row,q.x,cut)||q.y<cut)return vec4(0.);'));
 assert.ok(!shader.includes('oralUpperFields'));
 const invalid=structuredClone(s);invalid.upperArcadeProjection.contextPairs.push({upper:b.id,buccal:soft.id});assert.throws(()=>validatePhotographicOralScene(invalid),/Context/);
 const missing=structuredClone(s);delete missing.observations[4].wholeUpperArcade;assert.throws(()=>validatePhotographicOralScene(missing),/whole upper owner/);
});


test('compiled oral scene owns frozen data and shares exact material observations',()=>{
 const s=scene(),b=bank(s),compiled=compilePhotographicOralSceneForMouthBank(s,b),nodes=[{layer:4,weight:.6},{layer:5,weight:.4}];
 const expected=structuredClone(photographicOralSceneForMouthBank(s,b,nodes,.35)),actual=compiled.sample(nodes,.35);
 assert.deepEqual(actual,expected);
 assert.equal(actual.canonical.observation,compiled.scene.observations[0]);
 assert.notEqual(actual.canonical.observation,s.observations[0]);
 assert.throws(()=>{actual.canonical.observation.partition.upper[0][1]=4;},TypeError);
 s.observations[0].partition.upper[0][1]=4;s.views[0].upperAttachment[1]=3;b.anchors[0].nodes[4].opening=.7;
 assert.deepEqual(compiled.sample(nodes,.35),expected);
 assert.throws(()=>photographicOralSceneForMouthBank(s,b,nodes,.35),RangeError);
});

test('compiled scene retains dynamic rejections and observed opening tolerance',()=>{
 const s=scene(),b=bank(s);b.anchors[0].nodes[4].opening=.5+5e-10;
 const compiled=compilePhotographicOralSceneForMouthBank(s,b),nodes=[{layer:4,weight:1}];
 assert.deepEqual(compiled.sample(nodes,0),photographicOralSceneForMouthBank(s,b,nodes,0));
 for(const [ns,command,options] of [[[...nodes,...nodes],0,{}],[nodes,NaN,{}],[[{layer:45,weight:1}],0,{}],[nodes,0,{opticalWeights:[0,1,0,0,0]}],[[{layer:4,weight:-1}],0,{}]]){
  assert.throws(()=>compiled.sample(ns,command,options),RangeError);
 }
 assert.equal(compiled.sample([{layer:3,weight:1}],0),null);
 const bad=scene();bad.observations[0].texture.bounds[0]=Infinity;
 assert.throws(()=>compilePhotographicOralSceneForMouthBank(bad,b),RangeError);
});
