import test from 'node:test';import assert from 'node:assert/strict';
import {deriveSubjectOralCalibration,deriveObservedLipThickness,registeredUpperSourceX,measuredLipChart,measuredLipBounds} from '../lib/portrait-build/observed-lip-registration.mjs';
import {OBSERVED_LIP_MATERIAL_PROFILE_KIND,validateObservedLipThickness} from '../../../packages/queen-client/src/head/stable-appearance/observed-lip-thickness.mjs';
import {commonCanthalFrame} from '../../../packages/queen-client/src/head/nodal2d/canthal-frame.mjs';
import {sampleLipCurve} from '../../../packages/queen-client/src/head/stable-appearance/lip-outer-curve.mjs';
const hash=n=>n.toString(16).padStart(64,'0'),frame=[380,500,120,0],toPixel=([x,y])=>[380+120*x,500+120*y];
function fixture(){
 const rows=[];
 for(const width of [-1,0,1])for(const opening of [0,.5,1]){
  const landmarks=Array.from({length:478},()=>[0,0,0]);for(const [i,x]of [[33,280],[133,320],[362,440],[263,480]])landmarks[i]=[x/768,360/768,0];
  const upper=[[-.52,0],...Array.from({length:9},(_,k)=>{const x=(k-4)/10;return[x+.035*width*(1-4*x*x),-.22+.03*x];}),[.53,0]],lower=[upper[0],...Array.from({length:9},(_,k)=>{const x=(k-4)/10;return[x+.045*width*(1-4*x*x),.30+.06*x];}),upper.at(-1)];
  const outerLips=Array.from({length:14},()=>[380,500]);outerLips[13]=toPixel([-.5,0]);outerLips[7]=toPixel([.5,0]);
  const gap=.02+.12*opening,innerLips=[[-.25,-gap/2],[0,-gap/2],[.25,-gap/2],[.25,gap/2],[0,gap/2],[-.25,gap/2]].map(toPixel);
  rows.push({width,opening,reference:width===0&&opening===0,rgb:{sha256:hash(rows.length+1)},landmarks,vision:{regions:{outerLips,innerLips}},mouth:{centralOpeningPx:gap*120,outer20:{points:[...upper,...lower.slice(1,-1).toReversed()].map(toPixel)}}});
 }
 const neutral=rows[3],reference={frame,outer20:neutral.mouth.outer20.points.map(([x,y])=>[(x-380)/120,(y-500)/120])};
 const contact={kind:'observed-closed-oral-contact-v1',baseRgbSha256:neutral.rgb.sha256,coordinateFrame:{kind:'canthi-registered-mouth-chart-v1',referenceFrame:frame,referenceCanthalFrame:Array.from(commonCanthalFrame(neutral.landmarks))},interpolation:'convex-c1-width-v1',observations:[-1,0,1].map((width,k)=>({width,sourceRgbSha256:rows[k*3].rgb.sha256,nativeSha256:hash(20+k),evidenceSha256:hash(30+k),reviewSha256:hash(40+k),nativeSize:[1024,1024],uncertaintyNativePx:1.5,points:[-.6,-.3,0,.3,.6].map(u=>[u,u,.025+.003*width+.01*u])}))};
 const calibration=deriveSubjectOralCalibration({anchors:[{referenceRgbSha256:neutral.rgb.sha256,reference}]},rows,{closedContact:contact});
 return{rows,reference,contact,calibration};
}
test('v6 measures both branch charts at all nine nodes and uses one physical closed datum',()=>{
 const f=fixture(),before=structuredClone(f.rows),p=deriveObservedLipThickness(f.calibration,f.rows,{spatial:true,upperReference:f.reference,closedContact:f.contact});
 assert.equal(p.kind,OBSERVED_LIP_MATERIAL_PROFILE_KIND);assert.deepEqual(f.rows,before);
 const refBranches=[f.reference.outer20.slice(0,11),[f.reference.outer20[0],...f.reference.outer20.slice(11).toReversed(),f.reference.outer20[10]]];
 for(const [wi,w]of [-1,0,1].entries())for(const [oi,o]of [0,.5,1].entries())for(const branch of [0,1]){
  const row=f.rows[wi*3+oi],c=measuredLipChart(row),outer=row.mouth.outer20.points.map(([x,y])=>[(x-380)/120,(y-500)/120]),curve=branch===0?outer.slice(0,11):[outer[0],...outer.slice(11).toReversed(),outer[10]];
  for(const [i,u]of p.x.entries()){
   const x=registeredUpperSourceX(refBranches[branch],curve,u),inside=o===0?.025+.003*w+.01*x:measuredLipBounds(c,x)[branch],expected=(branch? -1:1)*(inside-sampleLipCurve(curve,x))*120/160;
   assert.ok(Math.abs(p[branch?'lowerIOD':'upperIOD'][wi][oi][i]-expected)<1e-12);
  }
 }
 const changed=structuredClone(f.rows);for(const r of changed.filter(r=>r.opening===0)){r.mouth.centralOpeningPx=100;r.vision.regions.innerLips=r.vision.regions.innerLips.map(([x])=>[x,900]);}
 assert.deepEqual(deriveObservedLipThickness(f.calibration,changed,{spatial:true,upperReference:f.reference,closedContact:f.contact}),p);
});
test('material profiles bind the exact reference branch addresses and physical contact evidence',()=>{
 const f=fixture(),p=deriveObservedLipThickness(f.calibration,f.rows,{spatial:true,upperReference:f.reference,closedContact:f.contact}),bank={referenceRgbSha256:f.calibration.referenceRgbSha256,observedOralCalibration:f.calibration,observedClosedContact:f.contact,anchors:[{reference:f.reference}]};
 assert.doesNotThrow(()=>validateObservedLipThickness(p,bank));
 for(const mutate of [x=>x.materialCoordinates.upperX[3]+=.01,x=>x.materialCoordinates.lowerX[5]='0',x=>x.materialCoordinates.referenceFrame[1]++,x=>x.materialCoordinates.closedContactBindings[0].evidenceSha256=hash(999),x=>x.materialCoordinates.extra=true]){const q=structuredClone(p);mutate(q);assert.throws(()=>validateObservedLipThickness(q,bank));}
 assert.throws(()=>deriveObservedLipThickness(f.calibration,f.rows,{closedContact:f.contact}),/registered/);
});
test('central profiles retain real terminal returns without admitting ambiguous or interior folds',()=>{
 const f=fixture(),row=f.rows[2];
 // The reference has sufficient observed central support; only the acquired
 // rounded source doubles back at its two terminal segments.
 f.reference.outer20[1][0]=-.49;f.reference.outer20[9][0]=.49;
 row.mouth.outer20.points[1]=toPixel([-.54,-.22]);
 row.mouth.outer20.points[9]=toPixel([.55,-.20]);
 const before=structuredClone(row),p=deriveObservedLipThickness(f.calibration,f.rows,{spatial:true,upperReference:f.reference,closedContact:f.contact});
 assert.deepEqual(row,before);assert.ok(p.upperIOD[0][2].every(x=>Number.isFinite(x)&&x>0));
 const ref=f.reference.outer20.slice(0,11),source=row.mouth.outer20.points.slice(0,11).map(([x,y])=>[(x-380)/120,(y-500)/120]);
 assert.equal(registeredUpperSourceX(ref,source,0),source[5][0]);
 assert.throws(()=>registeredUpperSourceX(ref,source,-.5),/terminal/);
 assert.throws(()=>registeredUpperSourceX(ref,source,-.49),/terminal/);
 const folded=structuredClone(source);folded[5][0]=folded[4][0]-.01;
 assert.throws(()=>registeredUpperSourceX(ref,folded,0),/interior/);
});
test('legacy unregistered lower sampling still rejects a terminal fold instead of clamping a trimmed graph',()=>{
 const f=fixture();
 f.rows[2].mouth.outer20.points[19]=toPixel([-.54,.3]);
 assert.throws(()=>deriveObservedLipThickness(f.calibration,f.rows,{spatial:true,upperReference:f.reference}),/Invalid lip curve/);
});
