import test from'node:test';import assert from'node:assert/strict';
import{createNeckMesh,deformNeckMesh}from'../src/body/neck-mesh.mjs';
import{createCervicalVolume,deformCervicalVolume,validateCervicalVolume}from'../src/body/cervical-volume.mjs';
import{createGarmentMesh,deformGarmentMesh}from'../src/body/garment-mesh.mjs';
import{createShoulderLock,deformShoulderLock}from'../src/body/front-hair-motion.mjs';
import{validateSkinKey,skinConfidence,validateBodyLighting,projectChinShadow}from'../src/body/body-lighting.mjs';
import{validateBodyJunction}from'../src/body/body-junction.mjs';
const rig=()=>({kind:'anchored-neck-shoulders-v2',columns:25,rows:25,profile:[[650,240,540,1],[700,205,570,.94],[760,95,665,.73],[790,0,768,.60],[850,0,768,.32],[900,0,768,.16],[970,0,768,0],[1024,0,768,0]],relief:16});
const anatomy=()=>({kind:'cervical-volume-v1',pivot:[384,810],profile:[[650,268,496,78],[700,237,526,72],[760,130,624,54],[820,0,768,34],[900,0,768,20],[1024,0,768,0]],twistGain:.85,pitchGain:.7,rollGain:.75});
const garment=()=>({kind:'elastic-collar-v1',columns:33,rows:33,rim:[[245,660],[260,650],[295,690],[340,708],[385,712],[435,704],[475,684],[500,650],[520,666]],depth:128,follow:.34,lateralFeather:48,maxMotion:16});
const skin=()=>({kind:'skin-chroma-v1',mean:[.425,.316],precision:[4464,567,9501],distance:[4,12],luminance:[.08,.176]});
const lighting=()=>({kind:'relative-photo-v1',direction:[-.25,-.45,.86],ambient:.65,diffuse:.35,strength:.7,range:[.84,1.16],chin:{point:[384,625],offset:[0,28],radius:[74,16],opacity:.14,softness:.65},contact:{radius:3.5,opacity:.18}});
const close=(a,b,e=1e-4)=>assert.ok(Math.abs(a-b)<e,`${a} != ${b}`);
test('shoulder hair stays registered at the head and bends beyond its shoulder contact', () => {
 const contact = [164, 829];
 const ribbon = createShoulderLock({id: 'front', rect: [-87, 704, 415, 506], contact});
 const {reference, positions, descriptor: {columns}} = ribbon;
 const identity = point => point;
 deformShoulderLock(ribbon, contact, identity, identity);
 assert.deepEqual(positions, reference);

 const turn = ([x, y]) => [x + (26 + (y * 768 - 748) * .22) / 768, y];
 const shoulder = ([x, y]) => [x + 2, y];
 deformShoulderLock(ribbon, contact, turn, shoulder);
 const offsetAt = row => {
  const i = 2 * (row * columns + 4);
  return positions[i] - reference[i];
 };
 close(offsetAt(0), 26 + (704 - 748) * .22);
 const contactRow = ribbon.motionRows.findIndex(({y}) => y >= contact[1]);
 const bendingRow = ribbon.motionRows.findIndex(({y}) => y >= 890);
 const freeRow = ribbon.motionRows.findIndex(({y}) => y >= 950);
 assert.ok(offsetAt(contactRow) > 2 && offsetAt(freeRow) > offsetAt(contactRow));
 assert.ok(offsetAt(freeRow) < offsetAt(0));
 assert.ok(offsetAt(freeRow) > offsetAt(ribbon.motionRows.length - 1));
 const first = 2 * bendingRow * columns, last = first + 2 * (columns - 1);
 assert.ok(Math.abs(positions[last + 1] - positions[first + 1]) > 1);
 close(Math.hypot(positions[last] - positions[first], positions[last + 1] - positions[first + 1]), 415);
 assert.ok(ribbon.minimumArea > 0);
 deformShoulderLock(ribbon, contact, turn, shoulder);
 assert.equal(ribbon.changed, false);
});
test('free hair lags a turn at either frame rate and settles without moving its attachments', () => {
 const contact = [384, 829];
 const lock = {id: 'front', rect: [240, 704, 288, 430], contact};
 const moving = createShoulderLock(lock), still = createShoulderLock(lock);
 const center = row => 2 * (row * moving.descriptor.columns + 4);
 const shoulderRow = moving.motionRows.findLastIndex(({y}) => y <= contact[1]);
 const middleRow = moving.motionRows.findIndex(({y}) => y >= 880);
 const tip = center(moving.motionRows.length - 1);
 const identity = point => point;
 const render = (ribbon, yaw, time, animateHair) => deformShoulderLock(ribbon, contact,
  ([x, y]) => [x - yaw * 2 / 768, y], identity, time, {yaw, animateHair});
 const run = frames => {
  for (let frame = 0; frame <= frames; frame++) render(moving, 12 * frame / frames, 200 * frame / frames);
  render(still, 12);
  for (const i of [center(0), center(shoulderRow)]) close(moving.positions[i], still.positions[i]);
  const middle = center(middleRow);
  const springGain = ({shoulderWeight, tipWeight}) => shoulderWeight + tipWeight;
  const middleLag = (moving.positions[middle] - still.positions[middle]) / springGain(moving.motionRows[middleRow]);
  const tipLag = moving.positions[tip] - still.positions[tip];
  assert.ok(middleLag < tipLag / springGain(moving.motionRows.at(-1)) - 1);
  return tipLag;
 };
 const lag = run(12);
 const tipGain = moving.motionRows.at(-1).tipGain;
 assert.ok(lag / tipGain > 4 && lag / tipGain < 17);
 close(run(6), lag, .03);
 render(moving, 12, 260);
 assert.ok(moving.positions[tip] - still.positions[tip] < lag);
 let rebound = 0;
 for (let t = 280; t <= 680; t += 20) {
  render(moving, 12, t);
  rebound = Math.min(rebound, moving.positions[tip] - still.positions[tip]);
 }
 assert.ok(rebound / tipGain < -.1);
 assert.deepEqual(moving.positions, still.positions);
 render(moving, 12, 700);
 assert.equal(moving.changed, false);
 render(moving, 9, 730);
 assert.ok(moving.positions[tip] < render(still, 9)[tip]);
 render(still, 12);
 render(moving, 12, 1500);
 assert.deepEqual(moving.positions, still.positions);
 render(moving, 10, 1520);
 render(moving, 12, 1530, false);
 assert.deepEqual(moving.positions, still.positions);

 // Two poses can share a timestamp when the caller redraws in the same tick.
 render(moving, -16, 1600);
 render(moving, 16, 1600);
 render(still, 16);
 assert.deepEqual(moving.positions, still.positions);

 const followThrough = frameTimes => {
  const ribbon = createShoulderLock(lock);
  for (let t = 0; t <= 200; t += 20) render(ribbon, 12 * t / 200, t);
  for (const t of frameTimes) render(ribbon, 12 + (t - 200) / 25, t);
  return ribbon.positions[tip];
 };
 // A dropped frame during a gradual turn must keep the spring moving.
 close(followThrough([325]), followThrough([225, 250, 275, 300, 325]), .1);
});
test('a lateral swing keeps the hanging arc length close to its rest length', () => {
 const contact = [384, 829];
 const ribbon = createShoulderLock({id: 'front', rect: [240, 704, 288, 430], contact});
 const center = row => 2 * (row * ribbon.descriptor.columns + 4);
 const first = ribbon.motionRows.findLastIndex(({y}) => y <= contact[1]);
 const last = ribbon.motionRows.length - 1;
 const identity = point => point;
 const posed = deformShoulderLock(ribbon, contact, identity, identity, undefined, {yaw: 16});
 let length = 0;
 for (let row = first + 1; row <= last; row++) {
  const a = center(row - 1), b = center(row);
  length += Math.hypot(posed[b] - posed[a], posed[b + 1] - posed[a + 1]);
 }
 const rest = ribbon.reference[center(last) + 1] - ribbon.reference[center(first) + 1];
 assert.ok(posed[center(last) + 1] < ribbon.reference[center(last) + 1] - 1);
 close(length, rest, .1);
});
test('the free length drops less during a nod without pulling the lock off the shoulder', () => {
 const contact = [384, 830];
 const lock = {id: 'front', rect: [240, 704, 288, 432], contact};
 const measure = direction => {
  const ribbon = createShoulderLock(lock);
  for (let frame = 0; frame <= 12; frame++) {
   const nod = direction * frame / 12;
   // Move the attachment with the shoulder to isolate the spring from the slide.
   deformShoulderLock(ribbon, contact, ([x, y]) => [x, y + 4 * nod / 768],
    ([x, y]) => [x, y + 4 * nod], frame * 1000 / 60, {pitch: -9 * nod});
  }
  const offsetAt = row => {
   const i = 2 * (row * ribbon.descriptor.columns + 4) + 1;
   return ribbon.positions[i] - ribbon.reference[i];
  };
  const shoulder = ribbon.motionRows.findIndex(({y}) => y === contact[1]);
  assert.ok(shoulder > 0 && ribbon.minimumArea > .01);
  close(offsetAt(0), 4 * direction);
  close(offsetAt(shoulder), 4 * direction);
  return Math.abs(offsetAt(ribbon.motionRows.length - 1) - offsetAt(shoulder));
 };
 const drop = measure(1), lift = measure(-1);
 assert.ok(drop > 0 && drop < .8 * lift, `tip travel: ${drop} down, ${lift} up`);
});
test('Mariana’s visible tip keeps 36% of its original motion relative to the shoulder', () => {
 const contact = [162, 828];
 const ribbon = createShoulderLock({id: 'mar01-shoulder-lock', rect: [-68, 704, 401, 520], contact});
 const posed = deformShoulderLock(ribbon, contact, ([x, y]) => [x + 30 / 768, y + 20 / 768],
  ([x, y]) => [x + 5, y - 4]);
 const {column, fraction} = ribbon.motionPivot;
 const offsetAt = (row, axis) => {
  const i = 2 * (row * ribbon.descriptor.columns + column) + axis;
  const offset = posed[i] - ribbon.reference[i], adjacent = posed[i + 2] - ribbon.reference[i + 2];
  return offset + fraction * (adjacent - offset);
 };
 close(offsetAt(0, 0), 30);
 // The upper part keeps the original slide; the last opaque rows taper to the tip gain.
 close(offsetAt(10, 0), 16.5568);
 close(offsetAt(23, 0) - 5, .36 * 9.75);
 close(offsetAt(23, 1) + 4, .36 * 4.6464);
 assert.ok(ribbon.minimumArea > .01);
});
test('collar bends locally with cervical attachments while its torso and shoulders remain fixed',()=>{
 const g=createGarmentMesh(garment(),[0,640,768,384]);deformGarmentMesh(g,p=>p);assert.deepEqual(g.positions,g.reference);
 deformGarmentMesh(g,p=>[p[0]+.01,p[1]+.08*(p[0]-.5)]);
 const left=11,right=21;assert.ok(g.positions[2*left+1]<g.reference[2*left+1]);assert.ok(g.positions[2*right+1]>g.reference[2*right+1]);
 for(const k of[0,32,32*33,33*33-1]){close(g.positions[2*k],g.reference[2*k]);close(g.positions[2*k+1],g.reference[2*k+1]);}
 assert.ok(g.minimumArea>0&&g.maximumDisplacement>0&&g.maximumDisplacement<8);
 assert.throws(()=>deformGarmentMesh(g,()=>[NaN,0]),/projection/);
});
test('an authored shoulder lift keeps the neckline and torso registered',()=>{
 const rect=[0,640,768,384],base=createGarmentMesh(garment(),rect);
 const lifted=createGarmentMesh(garment(),rect,[218,21,545,13]);
 assert.deepEqual(lifted.uv,base.uv);
 assert.deepEqual(lifted.anchors,base.anchors);
 close(lifted.reference[1],base.reference[1]-21);
 close(lifted.reference[65],base.reference[65]-13);
 close(lifted.reference[33],base.reference[33]);
 assert.deepEqual(lifted.reference.slice(-66),base.reference.slice(-66));
 for(const roll of[-1,0,1]){
  deformGarmentMesh(lifted,p=>[p[0]+roll*.012,p[1]+roll*(p[0]-.5)*.03]);
  assert.ok(lifted.minimumArea>.01);
 }
 assert.throws(()=>createGarmentMesh(garment(),rect,[218,NaN,545,13]),/shoulder adjustment/);
});
test('cervical volume preserves neutral registration, exact upper anchors and fixed shoulder tips',()=>{
 const m=createNeckMesh(rig()),v=createCervicalVolume(m,anatomy());deformCervicalVolume(m,v,p=>p,{},lighting());assert.deepEqual(m.positions,m.reference);for(const gain of v.shade)close(gain,1);
 const project=p=>[p[0]+.025,p[1]-.015];deformCervicalVolume(m,v,project,{yaw:16,pitch:-9,roll:6,bodyLift:2},lighting());
 for(let i=0;i<25;i++){close(m.positions[2*i],m.reference[2*i]+19.2);close(m.positions[2*i+1],m.reference[2*i+1]-11.52);}
 for(const row of[10,16,24])for(const col of[0,24]){const k=row*25+col;close(m.positions[2*k],m.reference[2*k]);close(m.positions[2*k+1],m.reference[2*k+1]+2);}
 assert.ok(m.minimumArea>0);assert.notDeepEqual(v.normals,v.referenceNormals);assert.notDeepEqual(v.positions,v.reference);
 assert.ok(v.shade.some(x=>Math.abs(x-1)>.005));for(const x of v.shade)assert.ok(x>=.83999&&x<=1.16001);
 for(let i=0;i<v.normals.length;i+=3)close(Math.hypot(...v.normals.subarray(i,i+3)),1);
});
test('combined supported rotations keep the volumetric neck and collar unfolded',()=>{
 for(const yaw of[-16,0,16])for(const pitch of[-9,0,9])for(const roll of[-6,0,6]){
  const m=createNeckMesh(rig()),v=createCervicalVolume(m,anatomy()),g=createGarmentMesh(garment(),[0,640,768,384]);const project=p=>[p[0]+yaw*.0015-roll*.0005,p[1]+pitch*.001+roll*(p[0]-.5)*.01];
  deformCervicalVolume(m,v,project,{yaw,pitch,roll},lighting());deformGarmentMesh(g,project);assert.ok(m.minimumArea>.01&&g.minimumArea>.01);
 }
});
test('photographic boundary constraints retain the reviewed attachment while allowing volumetric motion in the core',()=>{
 const m=createNeckMesh(rig()),v=createCervicalVolume(m,anatomy()),pose={yaw:16,pitch:-9,roll:6},project=p=>[p[0]+.025,p[1]-.015];deformNeckMesh(m,project,pose);const baseline=m.positions.slice(),weights=new Float32Array(625).fill(1);
 for(let row=0;row<25;row++)for(const col of[0,1,23,24])weights[row*25+col]=0;
 deformCervicalVolume(m,v,project,pose,lighting(),{positions:baseline,weights});for(let k=0;k<625;k++)if(!weights[k]){close(m.positions[2*k],baseline[2*k]);close(m.positions[2*k+1],baseline[2*k+1]);}
 assert.ok(m.positions.some((value,k)=>weights[Math.floor(k/2)]&&Math.abs(value-baseline[k])>.1));assert.ok(m.minimumArea>.01);
});
test('current-frame skin confidence protects dark hair and neutral highlights from garment punch-through',()=>{
 const s=validateSkinKey(skin());assert.ok(skinConfidence([.62,.46,.38],s)>.95);assert.equal(skinConfidence([.08,.065,.055],s),0);assert.equal(skinConfidence([.3,.3,.3],s),0);
 const invalid=skin();invalid.precision=[1,2,1];assert.throws(()=>validateSkinKey(invalid),/covariance/);
});
test('chin shadow follows projected articulation and orientation without changing the neutral reference',()=>{
 const l=validateBodyLighting(lighting()),n=projectChinShadow(l,p=>p);close(n.center[0],384);close(n.center[1],653);close(n.radius[0],74);close(n.radius[1],16);
 const changed=projectChinShadow(l,p=>[1.05*p[0]-.025,p[1]+.02],{pitch:9});close(changed.center[1],653+15.36);assert.ok(changed.radius[0]>n.radius[0]&&changed.radius[1]>n.radius[1]);assert.deepEqual(changed.reference,n.reference);
});
test('format v3 authenticates bounded motion and lighting descriptors alongside local media',()=>{
 const digest='a'.repeat(64),d={schema:'queen.body.junction',version:3,id:'motion-test',reviewState:'draft',baseSha256:digest,size:[768,1024],rig:rig(),images:Object.fromEntries(['base','neck','front','cut'].map((name,i)=>[name,{chunk:i+1,rect:name==='cut'?[0,640,768,128]:[0,640,768,384]}])),provenance:{recipeSha256:digest,reviewNote:'fixture'},hair:[],garment:garment(),anatomy:anatomy(),skinKey:skin(),lighting:lighting()};assert.equal(validateBodyJunction(d),d);
 const bad=structuredClone(d);bad.anatomy.profile.at(-1)[0]=1000;assert.throws(()=>validateBodyJunction(bad),/cover neck/);
 const guided=structuredClone(d);guided.images.skinGuide={chunk:5,rect:[0,640,768,128]};assert.equal(validateBodyJunction(guided),guided);guided.images.skinGuide.rect[1]=500;assert.throws(()=>validateBodyJunction(guided),/preserve face/);
 const separated=structuredClone(d);separated.images.skinGuide={chunk:5,rect:[0,640,768,128]};separated.guideModel='skin-unmix-v1';assert.equal(validateBodyJunction(separated),separated);separated.guideModel='unknown';assert.throws(()=>validateBodyJunction(separated),/separation model/);
 const intensity=lighting();intensity.chin.opacity=NaN;assert.throws(()=>validateBodyLighting(intensity),/shadow/);
 const a=anatomy();a.twistGain=2;assert.throws(()=>validateCervicalVolume(a),/gains/);
});
