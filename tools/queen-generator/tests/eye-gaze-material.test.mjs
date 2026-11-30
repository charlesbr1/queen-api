import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareEyeGazeMaterials,relightIris,EYE_GAZE_BYTES,EYE_GAZE_LAYERS,EYE_GAZE_SIZE} from '../../../packages/queen-client/src/head/stable-appearance/eye-gaze-material.mjs';

function photograph(){
 const width=320,height=160,rgba=new Uint8Array(width*height*4);
 const contour=[[-.5,0],[-.2,-.1],[.2,-.1],[.5,0],[.2,.1],[-.2,.1]];
 const eyes=[90,235].map((x,i)=>({frame:[x,80,100,0],contour:i?contour.map(([x,y])=>[-x,y]):contour,pupil:[x,80],radius:22}));
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  let color=[220,0,190]; // conspicuous eyelid/skin, never a valid iris donor
  for(const eye of eyes){
   const xx=(x-eye.pupil[0])/100,half=Math.min(.1,(.5-Math.abs(xx))/3);
   if(half>0&&Math.abs(y-80)<half*100){
    const radius=Math.hypot(x-eye.pupil[0],y-80);
    color=radius<8?[12,12,12]:radius<22?[52,92,58]:[205,200,190];
   }
  }
  rgba.set([...color,255],(y*width+x)*4);
 }
 return {rgba,width,height,eyes};
}

test('Iris light separation is reversible without clipping glints or changing pigment hue',()=>{
 for(const rgb of [[0,0,0],[12,12,12],[52,92,58],[245,250,247],[255,255,255]])for(const exposure of[-1.5,-.7,0,.7,1.5]){
  const lit=relightIris(rgb,[exposure,exposure,exposure]),restored=relightIris(lit,[-exposure,-exposure,-exposure]);
  assert.ok(lit.every(v=>v>=0&&v<=255));
  assert.ok(restored.every((v,c)=>Math.abs(v-rgb[c])<1e-10),'Photographic values survive both transforms');
  if(rgb[1])assert.ok(Math.abs(lit[0]/lit[1]-rgb[0]/rgb[1])<1e-12,'Hue ratio retained');
 }
});

test('The photographed upper-lid shadow does not remain baked into moving iris pigment',()=>{
 for(const slope of [[4,4,4],[5,3,1]]){
 const p=photograph();
 for(let y=0;y<p.height;y++)for(let x=0;x<p.width;x++){
  const k=(y*p.width+x)*4;if(p.rgba[k]!==52)continue;
  const lit=relightIris([52,92,58],slope.map(v=>v*(y-80)/100));
  for(let c=0;c<3;c++)p.rgba[k+c]=Math.round(lit[c]);
 }
 const result=prepareEyeGazeMaterials(p.rgba,p.width,p.height,p.eyes);
 const sample=(layer,x,y)=>{const k=(Math.round((y/1.08+1)*.5*127)*128+Math.round((x/1.08+1)*.5*127))*4;return Array.from(layer.slice(k,k+3));};
 for(const eye of[0,1]){
  assert.ok(result.diagnostics[eye].lightingSlope.every((v,c)=>Math.abs(v-slope[c])<.7),'Broad illumination recovered independently of radial pigment');
  const top=sample(result.layers[eye*2+1],0,-.65),bottom=sample(result.layers[eye*2+1],0,.65);
  assert.ok(Math.max(...top.map((v,c)=>Math.abs(v-bottom[c])))<5,'Looking down cannot reveal a darker reconstructed hemisphere');
  assert.ok(Math.abs(top[1]-92)<5&&Math.abs(bottom[1]-92)<5,'Original pigment tone retained');
  assert.deepEqual(sample(result.layers[eye*2+1],0,-.20),[12,12,12],'The pupil does not receive pigment compensation');
  assert.deepEqual(sample(result.layers[eye*2+1],0,.20),[12,12,12]);
 }
 }
});

test('Occluded iris sectors use visible radial donors, never the photographed lids',()=>{
 const p=photograph(),before=p.rgba.slice(),result=prepareEyeGazeMaterials(p.rgba,p.width,p.height,p.eyes);
 assert.deepEqual(p.rgba,before);assert.equal(result.bytes,EYE_GAZE_BYTES);assert.equal(result.layers.length,EYE_GAZE_LAYERS);
 assert.ok(result.layers.slice(4).every(layer=>layer.every(value=>value===0)),'No reflection is added without photographic evidence');
 for(const i of[1,3]){
  const iris=result.layers[i];assert.equal(iris.length,EYE_GAZE_SIZE**2*4);
  for(let k=0;k<iris.length;k+=4){
   assert.ok(Math.max(...iris.slice(k,k+3))<=iris[k+3],'Premultiplied iris');
   if(iris[k+3]>230)assert.ok(iris[k]<=iris[k+1]+1,'No magenta lid contamination');
  }
  const k=(64*EYE_GAZE_SIZE+64)*4;assert.ok(iris[k]<20,'Pupil retained');
 }
 assert.ok(result.diagnostics.every(d=>d.reconstructedSamples>0));
});

test('Neutral iris can move away without revealing a duplicate iris in the sclera',()=>{
 const p=photograph(),r=prepareEyeGazeMaterials(p.rgba,p.width,p.height,p.eyes);
 for(const i of[0,2]){
  const centre=(64*EYE_GAZE_SIZE+64)*4;
  assert.ok(r.layers[i][centre]>190,'Hidden white comes from the same eye’s visible sclera');
  assert.equal(r.layers[i][centre+3],255);
 }
});

function scleraSample(layer,x,y,channels=3){
 const col=Math.round((x+.65)/1.3*(EYE_GAZE_SIZE-1)),row=Math.round((y+.4)/.8*(EYE_GAZE_SIZE-1));
 const index=(row*EYE_GAZE_SIZE+col)*4;
 return layer.slice(index,index+channels);
}

test('Photographed vessels survive on their own side of each sclera',()=>{
 const p=photograph();
 const baseline=prepareEyeGazeMaterials(p.rgba,p.width,p.height,p.eyes).layers;
 for(let x=115;x<128;x++){
  const y=80+Math.round((x-121)*.18);
  for(const row of[y,y+1])p.rgba.set([201,174,174,255],(row*p.width+x)*4);
 }
 const {layers}=prepareEyeGazeMaterials(p.rgba,p.width,p.height,p.eyes);
 const vessel=scleraSample(layers[0],.31,0),adjacent=scleraSample(layers[0],.31,-.027);
 assert.ok(vessel[0]-vessel[1]>15,'The photographed chromatic residual remains visible');
 assert.ok(adjacent[0]-adjacent[1]<10,'The vessel is not spread into a pink band');
 assert.deepEqual(layers[2],baseline[2],'The other eye keeps its own pigment and supplemental pattern');
 assert.ok(scleraSample(layers[0],0,0)[0]-scleraSample(layers[0],0,0)[1]<12,'Occluded tissue uses only a restrained continuation');
});

test('A smooth source acquires sparse, asymmetric vessels without broad redness',()=>{
 const p=photograph();
 const {layers}=prepareEyeGazeMaterials(p.rgba,p.width,p.height,p.eyes);
 const maps=[0,2].map(index=>{
  const texture=layers[index],marks=[];
  let count=0,total=0,peak=0,soft=0;
  for(let y=65;y<81;y++)for(let x=19;x<109;x++){
   const u=Math.abs(1.3*x/127-.65),v=.8*y/127-.4;
   if(u>.39||v>.87*Math.min(.1,(.5-u)/3))continue;
   const k=(y*128+x)*4;if(texture[k+3]<230)continue;
   const redBias=texture[k]-texture[k+1];
   count++;total+=redBias;peak=Math.max(peak,redBias);
   if(redBias>=20)marks.push(k);
   else if(redBias>5)soft++;
  }
  assert.ok(peak<=55&&total/count<12,`Vessels stay local and do not redden the whole white (${peak}, ${total/count})`);
  assert.ok(marks.length>3&&marks.length<count*.24,`Only a small part of the white carries a distinct trace (${marks.length}/${count})`);
  assert.ok(soft>marks.length,'Soft tissue colour surrounds the fine traces');
  return marks;
 });
 assert.notDeepEqual(maps[0],maps[1],'Each eye has its own vascular placement');
});

test('A highlight on the white is separated into the surface light atlas',()=>{
 const p=photograph();
 for(let y=78;y<=81;y++)for(let x=117;x<=121;x++)p.rgba.set([248,243,233,255],(y*p.width+x)*4);
 const {layers}=prepareEyeGazeMaterials(p.rgba,p.width,p.height,p.eyes);
 const pigment=scleraSample(layers[0],.29,0),light=scleraSample(layers[4],.29,0,4);
 assert.deepEqual(light.slice(0,3),new Uint8Array(3),'The scleral highlight cannot enter the corneal light channels');
 assert.ok(light[3]>16,'The highlight belongs to the wet sclera');
 assert.ok(pigment[0]<230,'It is not also baked into the sclera');
 assert.ok(pigment[0]+light[3]>235,'Separating it preserves the photographed radiance');
 assert.deepEqual(scleraSample(layers[5],.29,0,4),new Uint8Array(4));
});

test('Invalid or fully occluded iris evidence fails explicitly',()=>{
 const p=photograph();
 assert.throws(()=>prepareEyeGazeMaterials(p.rgba.subarray(4),p.width,p.height,p.eyes),/photograph/);
 assert.throws(()=>prepareEyeGazeMaterials(p.rgba,p.width,p.height,[p.eyes[0],{...p.eyes[1],radius:0}]),/geometry/);
 const closed=p.eyes.map(e=>({...e,contour:e.contour.map(p=>[p[0],0])}));
 assert.throws(()=>prepareEyeGazeMaterials(p.rgba,p.width,p.height,closed),/visible (radial|sclera) donor/);
});

test('A uniformly lit photographed sclera is not darkened during reconstruction',()=>{
 const p=photograph(),r=prepareEyeGazeMaterials(p.rgba,p.width,p.height,p.eyes);
 for(const i of[0,2])for(const [x,y] of [[60,60],[64,64],[68,68]]){
  const k=(y*EYE_GAZE_SIZE+x)*4;
  for(const [c,expected] of [205,200,190].entries())assert.ok(Math.abs(r.layers[i][k+c]-expected)<=1,'No second artificial shadow');
 }
});

test('Hidden sclera retains the photographed two-dimensional light gradient',()=>{
 const p=photograph();
 for(let y=0;y<p.height;y++)for(let x=0;x<p.width;x++){
  const k=(y*p.width+x)*4;if(p.rgba[k]!==205)continue;
  const eye=p.eyes.find(e=>Math.abs(x-e.pupil[0])<50);
  const light=185+.22*(x-eye.pupil[0])+.8*(y-80);
  p.rgba.set([light,light-5,light-10,255],k);
 }
 const r=prepareEyeGazeMaterials(p.rgba,p.width,p.height,p.eyes);
 const red=(layer,x,y)=>layer[(Math.round((y+.4)/.8*127)*128+Math.round((x+.65)/1.3*127))*4];
 for(const i of[0,2]){
  assert.ok(red(r.layers[i],.12,0)-red(r.layers[i],-.12,0)>3,'Horizontal volume survives the occluded iris');
  assert.ok(red(r.layers[i],0,.05)-red(r.layers[i],0,-.05)>3,'Vertical volume survives the occluded iris');
  assert.ok(Math.abs(red(r.layers[i],0,0)-185)<4,'No gray fill or artificial white');
 }
});

test('White contamination at the photographed iris rim is separated from the moving iris',()=>{
 const p=photograph();
 for(let y=0;y<p.height;y++)for(let x=0;x<p.width;x++){
  for(const e of p.eyes){
   const radius=Math.hypot(x-e.pupil[0],y-80),xx=Math.abs(x-e.pupil[0])/100,half=Math.min(.1,(.5-xx)/3);
   if(radius>=19&&radius<22&&Math.abs(y-80)<half*100){
    const k=(y*p.width+x)*4;[52,92,58].forEach((v,c)=>p.rgba[k+c]=Math.round(v*.4+[205,200,190][c]*.6));
   }
  }
 }
 const result=prepareEyeGazeMaterials(p.rgba,p.width,p.height,p.eyes);let checked=0;
 for(const layer of[1,3])for(let y=0;y<128;y++)for(let x=0;x<128;x++){
  const radius=Math.hypot((x/127*2-1)*1.08,(y/127*2-1)*1.08),k=(y*128+x)*4,a=result.layers[layer][k+3];
  if(radius<.94||radius>.97||a<20)continue;
  assert.ok(result.layers[layer][k]*255/a<80,'No pale rim in the foreground iris');checked++;
 }
 assert.ok(checked>100);
});

test('The reconstructed ocular material cannot cover photographed upper or lower skin',()=>{
 const p=photograph(),result=prepareEyeGazeMaterials(p.rgba,p.width,p.height,p.eyes);
 for(const layer of[0,2]){
  for(let y=0;y<128;y++)for(let x=0;x<128;x++){
   const localX=-.65+1.3*x/127,localY=-.4+.8*y/127,k=(y*128+x)*4;
   if(Math.abs(localX)<.18&&(localY<-.10||localY>.112))assert.equal(result.layers[layer][k+3],0,'Skin stays in front of the eye material');
  }
  assert.equal(result.layers[layer][(64*128+64)*4+3],255,'The interior remains fully covered');
 }
});

test('Photographed catchlights keep their eye coordinates while the iris carries diffuse pigment',()=>{
 const p=photograph();
 for(let y=0;y<p.height;y++)for(let x=0;x<p.width;x++)for(const e of p.eyes){
  const d=Math.hypot(x-(e.pupil[0]-12),y-72);
  if(d<4){const t=Math.max(0,1-d/4),k=(y*p.width+x)*4;for(let c=0;c<3;c++)p.rgba[k+c]=Math.round(p.rgba[k+c]*(1-t)+245*t);}
 }
 const result=prepareEyeGazeMaterials(p.rgba,p.width,p.height,p.eyes);
 const legacy=prepareEyeGazeMaterials(p.rgba,p.width,p.height,p.eyes,{separateReflections:false});
 assert.equal(legacy.layers.length,4,'A frozen reader still receives its four-layer atlas');
 for(const [eye,layer] of [1,3].entries()){
  const iris=result.layers[layer];let light=0,legacyLight=0,hidden=0;
  for(let y=0;y<128;y++)for(let x=0;x<128;x++){
   const qx=(x/127*2-1)*1.08,qy=(y/127*2-1)*1.08,k=(y*128+x)*4;
   if(Math.abs(qx+.55)<.08&&Math.abs(qy+.36)<.08){
    light=Math.max(light,iris[k]);
    legacyLight=Math.max(legacyLight,legacy.layers[layer][k]);
   }
   if(Math.abs(qx)<.10&&qy<-.55&&qy>-.72){
    assert.ok(iris[k+1]-iris[k]>25,'Hidden pigment stays green, not a gray reflected arc');hidden++;
   }
  }
  assert.ok(light<100,'The reflected light no longer rides on the moving iris');
  assert.ok(legacyLight>180,'The old shader can still use the photographed reflection');
  assert.ok(hidden>50);
  const reflection=result.layers[4+eye];
  let peak=0,peakX=0,peakY=0;
  for(let y=0;y<128;y++)for(let x=0;x<128;x++){
   const strength=reflection[(y*128+x)*4];
   if(strength>peak){peak=strength;peakX=-.65+1.3*x/127;peakY=-.4+.8*y/127;}
  }
  assert.ok(peak>130,'The extracted highlight survives in the independent layer');
  assert.ok(Math.abs(peakX+.12)<.02&&Math.abs(peakY+.08)<.02,'The layer follows the photographed eyelid frame');
  assert.equal(scleraSample(reflection,peakX,peakY,4)[3],0,'Corneal light does not mark the white');
 }
});

test('Sixteen measured lid points preserve the curved aperture above the iris',()=>{
 const p=photograph();
 for(const [index,e]of p.eyes.entries())e.contour=Array.from({length:16},(_,i)=>{const angle=Math.PI+i*Math.PI/8;return[(index?-1:1)*.5*Math.cos(angle),.22*Math.sin(angle)];});
 for(let y=0;y<p.height;y++)for(let x=0;x<p.width;x++)for(const e of p.eyes){
  const u=(x-e.pupil[0])/50,v=(y-80)/22;
  if(u*u+v*v<1){const radius=Math.hypot(x-e.pupil[0],y-80);p.rgba.set([...(radius<8?[12,12,12]:radius<22?[52,92,58]:[205,200,190]),255],(y*p.width+x)*4);}
 }
 const result=prepareEyeGazeMaterials(p.rgba,p.width,p.height,p.eyes);
 const alpha=(layer,x,y)=>layer[(Math.round((y+.4)/.8*127)*128+Math.round((x+.65)/1.3*127))*4+3];
 for(const i of[0,2]){
  assert.ok(alpha(result.layers[i],0,-.18)>240,'Central upper aperture is curved, not flattened to the side points');
  for(const x of[-.42,.42])assert.equal(alpha(result.layers[i],x,-.18),0,'Skin near each canthus remains outside');
 }
});

test('The dense occlusion contour does not admit eyelid pigment into iris completion',()=>{
 const p=photograph();
 for(const [index,e]of p.eyes.entries()){
  e.donorContour=e.contour;
  e.contour=Array.from({length:16},(_,i)=>{const angle=Math.PI+i*Math.PI/8;return[(index?-1:1)*.5*Math.cos(angle),.22*Math.sin(angle)];});
 }
 const result=prepareEyeGazeMaterials(p.rgba,p.width,p.height,p.eyes);
 for(const layer of[1,3])for(let k=0;k<result.layers[layer].length;k+=4){
  const pixel=result.layers[layer].slice(k,k+4);
  if(pixel[3]>230)assert.ok(pixel[0]<=pixel[1]+1,'The wider eyelid aperture must not introduce magenta skin');
 }
});

test('Completed sclera crosses the conservative donor boundary without a visible light step',()=>{
 const p=photograph();
 for(const [index,e]of p.eyes.entries()){
  e.donorContour=e.contour;
  e.contour=Array.from({length:16},(_,i)=>{const angle=Math.PI+i*Math.PI/8;return[(index?-1:1)*.5*Math.cos(angle),.22*Math.sin(angle)];});
 }
 // The two visible whites have broad, different photographic illumination.
 // The six donor points exclude the lower strip; that strip is nevertheless
 // inside the measured ocular aperture and visible when the iris moves away.
 for(let y=0;y<p.height;y++)for(let x=0;x<p.width;x++)for(const e of p.eyes){
  const xx=(x-e.pupil[0])/100,yy=(y-80)/100;
  if((xx/.5)**2+(yy/.22)**2>=1)continue;
  const radius=Math.hypot(xx,yy),light=180+20*Math.exp(-(((xx-.30)/.1)**2))-20*Math.exp(-(((xx+.30)/.1)**2));
  const color=radius<.08?[12,12,12]:radius<.22?[52,92,58]:[light,light-5,light-10];
  p.rgba.set([...color,255],(y*p.width+x)*4);
 }
 const r=prepareEyeGazeMaterials(p.rgba,p.width,p.height,p.eyes);
 for(const layer of[0,2])for(const x of[-.14,.14]){
  const col=Math.round((x+.65)/1.3*127);
  for(let row=78;row<87;row++)for(let c=0;c<3;c++){
   const here=(row*128+col)*4+c,next=here+128*4;
   assert.ok(Math.abs(r.layers[layer][next]-r.layers[layer][here])<=1,'No material boundary inside the visible white');
  }
 }
});

test('The continuous diffuse white preserves pink canthi and their wet photographic glints',()=>{
 const p=photograph();
 for(let y=77;y<=82;y++)for(let x=0;x<p.width;x++)for(const e of p.eyes){
  const dx=Math.abs(x-e.pupil[0]);
  if(dx>=39&&dx<=49)p.rgba.set([178,80,68,255],(y*p.width+x)*4);
  if(dx>=42&&dx<=44&&y>=79&&y<=80)p.rgba.set([246,241,233,255],(y*p.width+x)*4);
 }
 const r=prepareEyeGazeMaterials(p.rgba,p.width,p.height,p.eyes);
 for(const layer of[0,2]){
  const at=x=>{const col=Math.round((x+.65)/1.3*127),k=(64*128+col)*4;return Array.from(r.layers[layer].slice(k,k+3));};
  const tissue=at(.46),glint=at(.43);
  assert.ok(tissue[0]-tissue[1]>80&&tissue[1]<90,'Pink tissue is retained instead of replaced with white');
  assert.ok(glint[0]>230&&glint[1]>225&&glint[2]>220,'The wet canthus reflection is not flattened into the diffuse field');
 }
});

test('Photographed lash shadow is not extrapolated as a gray patch behind the neutral iris',()=>{
 const p=photograph();
 const baseline=prepareEyeGazeMaterials(p.rgba,p.width,p.height,p.eyes).layers;
 for(let y=72;y<=77;y++)for(let x=0;x<p.width;x++){
  const k=(y*p.width+x)*4;
  if(p.rgba[k]===205)p.rgba.set([80,79,76,255],k);
 }
 const r=prepareEyeGazeMaterials(p.rgba,p.width,p.height,p.eyes);
 // The shader owns contact shadow at the live eyelid. The intrinsic white
 // beneath it must retain the measured diffuse tone, including both sides
 // of the former iris footprint when a lateral gaze uncovers it.
 for(const layer of[0,2])for(const x of[-.29,-.20,0,.20,.29]){
  const col=Math.round((x+.65)/1.3*127),row=Math.round((-.04+.4)/.8*127),k=(row*128+col)*4;
  assert.ok(r.layers[layer][k]>=200,'No baked gray slab from the stationary photographic lashes');
  for(let c=0;c<3;c++)assert.ok(Math.abs(r.layers[layer][k+c]-baseline[layer][k+c])<=2,
    'The stationary lash shadow does not alter the white or its vascular tint');
 }
});

test('Extrapolated diffuse radiance saturates instead of wrapping at either RGB bound',()=>{
 for(const bright of[false,true]){
  const p=photograph();
  for(let y=0;y<p.height;y++)for(let x=0;x<p.width;x++){
   const k=(y*p.width+x)*4;if(p.rgba[k]!==205)continue;
   const eye=p.eyes.find(e=>Math.abs(x-e.pupil[0])<50),u=(x-eye.pupil[0])/100;
   const value=bright?Math.min(255,265-100*u*u):Math.max(0,-4+50*u*u);
   p.rgba.set([value,value,value,255],k);
  }
  const r=prepareEyeGazeMaterials(p.rgba,p.width,p.height,p.eyes);
  for(const layer of[0,2]){
   const rgb=r.layers[layer].slice((64*128+64)*4,(64*128+64)*4+3);
   assert.ok(rgb.every(v=>bright?v>=250:v<=5),bright?'Saturated white cannot wrap to black':'Dark radiance cannot wrap to white');
  }
 }
});

test('A sparse shadow-side sclera donor cannot be removed by the brighter side’s floor',()=>{
 for(const direction of [-1,1]){
  const p=photograph();
  for(let y=0;y<p.height;y++)for(let x=0;x<p.width;x++)for(const eye of p.eyes){
   const dx=(x-eye.pupil[0])*direction,k=(y*p.width+x)*4;
   if(dx<22||dx>=50||p.rgba[k]!==205)continue;
   const rgb=dx>=27&&dx<=30?[90,85,80]:[125,80,55];
   p.rgba.set([...rgb,255],k);
  }
  const result=prepareEyeGazeMaterials(p.rgba,p.width,p.height,p.eyes);
  const at=(layer,x)=>layer[(64*128+Math.round((x+.65)/1.3*127))*4];
  for(const i of [0,2]){
   assert.ok(at(result.layers[i],direction*.28)<140,'Measured dark white survives a globally bright donor population');
   assert.ok(at(result.layers[i],direction*-.28)>180,'The independently photographed bright side remains bright');
   assert.ok(at(result.layers[i],0)>100&&at(result.layers[i],0)<195,'Hidden sclera interpolates both sides');
  }
 }
});
