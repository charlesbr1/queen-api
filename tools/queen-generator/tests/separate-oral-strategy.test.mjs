import {measuredLipChart} from '../lib/portrait-build/observed-lip-registration.mjs';
import {retryableMaterialFailure} from '../lib/portrait-authoring/acquire-materials.mjs';
import test from 'node:test';import assert from 'node:assert/strict';
import {deriveObservedOralCalibration} from '../lib/portrait-build/observed-oral-calibration.mjs';
import {observedAperture,observedCentre} from '../../../packages/queen-client/src/head/stable-appearance/observed-oral-calibration.mjs';
import {materialCandidates,ORAL_MATERIAL_POLICY} from '../lib/portrait-authoring/acquire-materials.mjs';
function fixture(scale=1){
 const rows=[-1,0,1].flatMap(width=>[0,.5,1].map(opening=>{
  const gap=(2+22*opening)*scale,centre=3*opening*scale;
  const landmarks=Array.from({length:478},()=>[0,0,0]);
  for(const [id,x]of [[33,280],[133,320],[362,440],[263,480],[468,300],[473,460]])landmarks[id]=[x*scale/768,360*scale/768,0];
  const points=[[-.5,0],[-.25,(centre-gap/2)/(120*scale)],[0,(centre-gap/2)/(120*scale)],[.25,(centre-gap/2)/(120*scale)],[.5,0],[.25,(centre+gap/2)/(120*scale)],[0,(centre+gap/2)/(120*scale)],[-.25,(centre+gap/2)/(120*scale)]];
  return {id:width+':'+opening,reference:width===0&&opening===0,width,opening,rgb:{sha256:((width+1)*3+opening*2+1).toString(16).repeat(64)},landmarks,mouth:{centralOpeningPx:gap,frame:[380*scale,500*scale,120*scale,0],innerPatch8:{local:points}}};
 }));return {rows,metadata:{anchors:[{referenceRgbSha256:rows.find(r=>r.reference).rgb.sha256}]}};
}
test('automatic lip calibration uses subject measurements, remains scale invariant and preserves evidence',()=>{
 const {rows,metadata}=fixture(),before=JSON.stringify(rows),profile=deriveObservedOralCalibration(metadata,rows);
 assert.equal(JSON.stringify(rows),before);assert.equal(profile.sourceBindings.length,9);
 for(const width of [-1,0,1]){
  assert.equal(observedAperture(profile,.5,width),11/160);assert.equal(observedAperture(profile,1,width),22/160);
  assert.ok(Math.abs(observedCentre(profile,1,width)-3/160)<1e-12);
 }
 const other=fixture(1.5),scaled=deriveObservedOralCalibration(other.metadata,other.rows);
 assert.deepEqual(scaled.increasesIOD,profile.increasesIOD);
 assert.ok(scaled.centresIOD.flat().every((v,i)=>Math.abs(v-profile.centresIOD.flat()[i])<1e-12));
});
test('unordered openings, unsupported gaps and incomplete lip grids cannot become a calibrated portrait',()=>{
 for(const change of [f=>f.rows.pop(),f=>f.rows.push(f.rows[0]),f=>f.rows[2].mouth.centralOpeningPx=5,f=>f.rows[2].mouth.centralOpeningPx=200]){
  const f=fixture();change(f);assert.throws(()=>deriveObservedOralCalibration(f.metadata,f.rows));
 }
});
test('source aperture and centre calibration are invariant to independent iris motion',()=>{
 const f=fixture(),before=deriveObservedOralCalibration(f.metadata,f.rows);
 for(const [i,row]of f.rows.entries())for(const id of [468,473]){
  row.landmarks[id][0]+=(id===468?-1:1)*(.01+i*.001);
  row.landmarks[id][1]+=(i-4)*.002;
 }
 assert.deepEqual(deriveObservedOralCalibration(f.metadata,f.rows),before);
 const invalid=structuredClone(f);invalid.rows[2].landmarks[33][0]=NaN;
 assert.throws(()=>deriveObservedOralCalibration(invalid.metadata,invalid.rows));
});
test('material selection is deterministic, independent of teeth scores and bounded to two sources/four attempts',()=>{
 const rows=[-1,1,0].map(width=>({row:{width,opening:1,reference:false,mouth:{centralOpeningPx:18},name:'not-an-identity-rule',teethScore:width}}));
 assert.deepEqual(materialCandidates(rows).map(r=>r.row.width),[0,1]);
 rows.reverse();assert.deepEqual(materialCandidates(rows).map(r=>r.row.width),[0,1]);
 assert.equal(ORAL_MATERIAL_POLICY.maximumAttempts,4);assert.equal(ORAL_MATERIAL_POLICY.quantizationBits,4);
 assert.throws(()=>materialCandidates(rows.filter(r=>r.row.width!==0)),/Two distinct/);
 rows.find(r=>r.row.width===0).row.mouth.centralOpeningPx=0;assert.throws(()=>materialCandidates(rows),/Measurable/);
});

import {deriveSubjectOralCalibration,registerSubjectOralCentres,deriveObservedLipThickness} from '../lib/portrait-build/observed-lip-registration.mjs';
function visionFixture(){
 const f=fixture();
 for(const row of f.rows){const [cx,cy,fx,fy]=row.mouth.frame,points=row.mouth.innerPatch8.local.map(([x,y])=>[cx+x*fx-y*fy,cy+x*fy+y*fx]);
  const outer=Array.from({length:14},()=>[cx,cy]);outer[13]=points[0];outer[7]=points[4];
  row.vision={regions:{outerLips:outer,innerLips:[points[1],points[2],points[3],points[5],points[6],points[7]]}};
 }
 return f;
}
test('subject centres retain source displacement in the common canthal chart without fitting a residual surface grid',()=>{
 const f=visionFixture();for(const row of f.rows){const cy=row.mouth.frame[1];row.vision.regions.innerLips=row.vision.regions.innerLips.map(([x,y])=>[x,cy+2.5*(y-cy)]);}
 const profile=registerReaderAperture(deriveSubjectOralCalibration(f.metadata,f.rows)),frame=[380,500,120,0];
 const sample=()=>{throw Error('Source centres must not be resampled into an approximate residual grid');};
 const result=registerSubjectOralCentres(profile,f.rows,sample,{referenceFrame:frame});
 assert.equal(result.kind,'canthal-reader-oral-calibration-v4');assert.equal(result.centresIOD,undefined);
 for(const row of result.centreRegistration.centresHeadY){assert.equal(row[0],0);assert.ok(Math.abs(row[1]-3.75/120)<1e-6);assert.ok(Math.abs(row[2]-7.5/120)<1e-6);}
 for(const row of f.rows){row.teeth={height:999};row.landmarks[468][1]+=.02;row.landmarks[473][1]-=.03;}
 assert.deepEqual(registerSubjectOralCentres(registerReaderAperture(deriveSubjectOralCalibration(f.metadata,f.rows)),f.rows,sample,{referenceFrame:frame}),result);
 assert.throws(()=>registerSubjectOralCentres(profile,f.rows,sample),/reference frame/);
 for(const mutate of [rows=>rows.find(r=>r.width===-1&&r.opening===0).rgb.sha256='f'.repeat(64),rows=>rows.find(r=>r.width===1&&r.opening===0).rgb.sha256='f'.repeat(64),rows=>rows[0].opening=.5,rows=>rows.pop()]){const invalid=structuredClone(f.rows);mutate(invalid);assert.throws(()=>registerSubjectOralCentres(profile,invalid,sample,{referenceFrame:frame}),/source observations/);}
});
test('native contour calibration remains independent of the second landmark detector aperture',()=>{
 const f=visionFixture(),before=deriveSubjectOralCalibration(f.metadata,f.rows);
 for(const row of f.rows)if(row.opening>0)row.mouth.centralOpeningPx*=1.2;
 const after=deriveSubjectOralCalibration(f.metadata,f.rows);assert.deepEqual(after,before);
 f.rows.find(r=>r.reference).rgb.sha256='f'.repeat(64);assert.throws(()=>deriveSubjectOralCalibration(f.metadata,f.rows),/neutral lip reference/);
});

test('both lip thicknesses come from native inner and outer bands, independently of dental material',()=>{
 const f=visionFixture();
 for(const row of f.rows){const [cx,cy,w]=row.mouth.frame;const local=[[-.5,0],...Array.from({length:9},(_,i)=>[-.4+i*.1,-.15]),[.5,0],...Array.from({length:9},(_,i)=>[.4-i*.1,.18])];row.mouth.outer20={points:local.map(([x,y])=>[cx+x*w,cy+y*w])};}
 const profile=deriveSubjectOralCalibration(f.metadata,f.rows),measured=deriveObservedLipThickness(profile,f.rows);
 assert.ok(Math.abs(measured.upperIOD[1][2]-9/160)<1e-7);
 assert.ok(Math.abs(measured.lowerIOD[1][2]-6.6/160)<1e-7);
 assert.deepEqual(measured.sourceBindings,profile.sourceBindings);
});

test('only bound quality diagnoses can spend a further material generation',()=>{
 const generation={sha256:'bound'},failure={schema:'queen.oral-donor-failure.v1',stage:'quality',retryable:true,code:'ORAL_DONOR_QUALITY',generation};
 assert.equal(retryableMaterialFailure({code:'CHILD_FAILED'},failure,generation),true);
 assert.equal(retryableMaterialFailure({code:'ORAL_DONOR_SUPPORT'}),true);
 for(const value of [undefined,{...failure,stage:'provenance'},{...failure,retryable:false},{...failure,generation:{sha256:'other'}}])assert.equal(retryableMaterialFailure({code:'CHILD_FAILED'},value,generation),false);
 assert.equal(retryableMaterialFailure(new TypeError('implementation error')),false);
});

import {assessReaderAperture} from '../lib/portrait-authoring/reader-aperture.mjs';
test('a photograph passing generic opening bounds can still lack V1 articulation coverage',()=>{
 const f=visionFixture(),reference=f.rows.find(r=>r.reference),row=f.rows.find(r=>r.width===0&&r.opening===1);
 const before=JSON.stringify(row),proof=assessReaderAperture(row,reference);
 assert.equal(proof.status,'rejected');assert.ok(proof.missingPixels>2);
 assert.equal(proof.sourceSha256,row.rgb.sha256);assert.equal(JSON.stringify(row),before);
 // A different landmark detector cannot make the exact rendering contour pass.
 row.mouth.centralOpeningPx=200;assert.deepEqual(assessReaderAperture(row,reference),proof);
 const cy=row.mouth.frame[1];row.vision.regions.innerLips=row.vision.regions.innerLips.map(([x,y])=>[x,cy+2*(y-cy)]);
 assert.equal(assessReaderAperture(row,reference).status,'accepted');
 // The endpoint remains a source observation, never a rescaled contour.
 assert.equal(row.mouth.centralOpeningPx,200);assert.throws(()=>assessReaderAperture({...row,opening:0},reference));
});

import {registerReaderAperture} from '../lib/portrait-build/observed-lip-registration.mjs';
import {observedPhotoOpening} from '../../../packages/queen-client/src/head/stable-appearance/observed-oral-calibration.mjs';
test('photo-phase inversion stays separate from the retained canthal centre observations',()=>{
 const f=visionFixture();
 // Preserve identity/framing, enlarge photographed opening support only.
 for(const row of f.rows){const cy=row.mouth.frame[1];row.vision.regions.innerLips=row.vision.regions.innerLips.map(([x,y])=>[x,cy+2.5*(y-cy)]);}
 const raw=deriveSubjectOralCalibration(f.metadata,f.rows),before=JSON.stringify(raw),profile=registerReaderAperture(raw);
 assert.equal(JSON.stringify(raw),before);assert.deepEqual(profile.increasesIOD,raw.increasesIOD);
 const rest=[[-.5,0],[-.25,-.01],[0,-.01],[.25,-.01],[.5,0],[.25,.01],[0,.01],[-.25,.01]].flat();
 const sample=({opening})=>({frame:[380,500+2*opening,120,0],projectedEyes:[[0,0],[160,0]],restContour:rest});
 const result=registerSubjectOralCentres(profile,f.rows,sample,{referenceFrame:[380,500,120,0]});
 for(const [i,width]of [-1,0,1].entries())for(const o of [.5,1]){
  assert.equal(observedPhotoOpening(result,o,width),observedPhotoOpening(profile,o,width));
  assert.ok(Math.abs(result.centreRegistration.centresHeadY[i][o*2]-7.5*o/120)<1e-6);
 }
});

test('spatial vermilion acquisition keeps subject asymmetry and does not import the dental donor',()=>{
 const f=visionFixture();
 for(const row of f.rows){const [cx,cy,w]=row.mouth.frame;const local=[[-.5,0],...Array.from({length:9},(_,i)=>{const x=-.4+i*.1;return [x,-.15-.02*x];}),[.5,0],...Array.from({length:9},(_,i)=>[.4-i*.1,.18])];row.mouth.outer20={points:local.map(([x,y])=>[cx+x*w,cy+y*w])};}
 const profile=deriveSubjectOralCalibration(f.metadata,f.rows),a=deriveObservedLipThickness(profile,f.rows,{spatial:true}),central=deriveObservedLipThickness(profile,f.rows);
 assert.equal(a.kind,'observed-lip-shape-profile-v4');assert.equal(a.upperIOD[1][2].length,33);assert.equal(a.upperInnerOffsetIOD[1][2][16],0);assert.equal(a.upperIOD[1][2][16],central.upperIOD[1][2]);assert.ok(a.upperIOD[1][2][24]>a.upperIOD[1][2][8]);
 f.rows.reverse();for(const row of f.rows)row.teeth={height:999};assert.deepEqual(deriveObservedLipThickness(profile,f.rows,{spatial:true}),a);
});

test('photometric outer support removes measured skin from lip thickness without changing the cavity or neutral source',()=>{
 const f=visionFixture();
 for(const row of f.rows){const [cx,cy,w]=row.mouth.frame;const local=[[-.5,0],...Array.from({length:9},(_,i)=>[-.4+i*.1,-.15]),[.5,0],...Array.from({length:9},(_,i)=>[.4-i*.1,.18])];row.mouth.outer20={points:local.map(([x,y])=>[cx+x*w,cy+y*w])};}
 const profile=deriveSubjectOralCalibration(f.metadata,f.rows),before=deriveObservedLipThickness(profile,f.rows,{spatial:true});
 const support=f.rows.filter(r=>!r.reference).map(row=>{const frame=Array.from(measuredLipChart(row).frame),record=sign=>({kind:'photometric-outer-vermilion-support-v1',sourceColourChanged:false,maximumSearchPx:10,maximumThicknessFraction:.9,sourceFrame:frame,sourceX:Array.from({length:256},(_,i)=>-.65+1.3*i/255),deltaY:Array(256).fill(sign*.005),geometryFallbackColumnIndices:[]});return {sourceRgbSha256:row.rgb.sha256,upper:record(1),lower:record(-1)};});
 const after=deriveObservedLipThickness(profile,f.rows,{spatial:true,outerSupport:support});assert.deepEqual(after.upperInnerOffsetIOD,before.upperInnerOffsetIOD);assert.deepEqual(after.sourceBindings,before.sourceBindings);
 for(const [wi,w]of [-1,0,1].entries())for(const [oi,o]of [0,.5,1].entries())for(const key of ['upperIOD','lowerIOD']){const row=f.rows.find(r=>r.width===w&&r.opening===o);if(row.reference)assert.deepEqual(after[key][wi][oi],before[key][wi][oi]);else assert.ok(after[key][wi][oi].every((v,i)=>v<before[key][wi][oi][i]&&v>0));}
 const uncertain=structuredClone(support);for(const r of uncertain)for(const key of ['upper','lower'])r[key].geometryFallbackColumnIndices=Array.from({length:256},(_,i)=>i);assert.deepEqual(deriveObservedLipThickness(profile,f.rows,{spatial:true,outerSupport:uncertain}),before);
 for(const mutate of [s=>s.pop(),s=>s[0].sourceRgbSha256='0'.repeat(64),s=>s[0].upper.sourceFrame[0]+=1,s=>s[0].upper.deltaY[127]=NaN,s=>s[0].lower.deltaY[127]=.1,s=>s[0].upper.deltaY[127]=1]){const s=structuredClone(support);mutate(s);assert.throws(()=>deriveObservedLipThickness(profile,f.rows,{spatial:true,outerSupport:s}));}
});

test('upper shape follows the same anatomical landmarks as its material, without recentering the person or moving the lower lip',()=>{
 const f=visionFixture(),upper=[[-.5,0],...Array.from({length:9},(_,i)=>{const x=-.4+i*.1;return [x,-.16-.025*Math.cos(20*(x+.1))];}),[.5,0]],lower=Array.from({length:9},(_,i)=>[.4-i*.1,.18]),reference={outer20:[...upper,...lower]};
 for(const row of f.rows){const [cx,cy,w]=row.mouth.frame;row.mouth.outer20={points:reference.outer20.map(([x,y],i)=>[cx+(i<=10&&!row.reference?x+.06*(1-4*x*x):x)*w,cy+y*w])};}
 const profile=deriveSubjectOralCalibration(f.metadata,f.rows),before=JSON.stringify(f.rows),raw=deriveObservedLipThickness(profile,f.rows,{spatial:true}),registered=deriveObservedLipThickness(profile,f.rows,{spatial:true,upperReference:reference});
 assert.equal(registered.kind,'observed-lip-registered-shape-profile-v5');assert.equal(JSON.stringify(f.rows),before);
 assert.deepEqual(registered.lowerIOD,raw.lowerIOD);assert.deepEqual(registered.sourceBindings,raw.sourceBindings);
 // An asymmetric source shift must not move the known outer landmark off
 // its reference address. Inner contour curvature is subtracted explicitly.
 for(const x of [-.2,-.1,0,.1,.2]){
  const i=Math.round((x+.4)/.025),sourceX=x+.06*(1-4*x*x),row=f.rows.find(r=>r.width===0&&r.opening===1),c=measuredLipChart(row);
  const scale=120/160,innerCentre=c.points[2][1],expected=(innerCentre-upper.find(p=>Math.abs(p[0]-x)<1e-10)[1])*scale;
  assert.ok(Math.abs(registered.upperIOD[1][2][i]-registered.upperInnerOffsetIOD[1][2][i]-expected)<1e-7);
  assert.ok(sourceX>x);
 }
 assert.notDeepEqual(registered.upperIOD,raw.upperIOD);
 const folded=structuredClone(reference);folded.outer20[5][0]=folded.outer20[4][0];
 assert.throws(()=>deriveObservedLipThickness(profile,f.rows,{spatial:true,upperReference:folded}),/correspondence/);
});
