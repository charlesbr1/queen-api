import test from 'node:test';import assert from 'node:assert/strict';
import {nativeEyeDiagnostics} from '../lib/portrait-build/native-eye-diagnostics.mjs';
const contour=(x,y)=>[[x-50,y],[x-25,y-14],[x+25,y-14],[x+50,y],[x+25,y+14],[x-25,y+14]];
const base=()=>({imageSize:[768,768],regions:{leftEye:contour(200,300),rightEye:contour(500,300),leftPupil:[[200,300]],rightPupil:[[500,300]]}});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-12,`${a} differs from ${b}`);
test('lateral pupil movement is reported even with unchanged open-eye contours',()=>{
 const source=base(),view=base();view.regions.leftPupil[0][0]+=15;view.regions.rightPupil[0][0]+=15;
 const d=nativeEyeDiagnostics(view,source);for(const p of d.pupilChanges){near(p.alongEyeWidths,.15);near(p.downEyeWidths,0);}
 assert.equal(d.usedForSelection,false);assert.equal(d.calibratedGazeAngles,false);assert.equal(d.visualAccepted,false);assert.equal(d.relativeEyeSeparation,1);
 assert.equal('accepted' in d,false);
});
test('pupil cue survives scale, translation and a modest head roll; framing remains separate',()=>{
 const source=base();source.regions.leftPupil[0]=[215,292];source.regions.rightPupil[0]=[515,292];const view=structuredClone(source),a=.2,c=Math.cos(a),s=Math.sin(a);
 for(const [key,ps]of Object.entries(view.regions))view.regions[key]=ps.map(([x,y])=>[.8*(x*c-y*s)+50,.8*(x*s+y*c)+30]);
 const d=nativeEyeDiagnostics(view,source);for(const p of d.pupilChanges){near(p.alongEyeWidths,0);near(p.downEyeWidths,0);}near(d.relativeEyeSeparation,.8);
});
test('missing or degenerate pupil evidence is explicit, never an invented centered gaze',()=>{
 const source=base(),view=base();delete view.regions.leftPupil;view.regions.rightEye=Array.from({length:6},()=>[1,1]);
 const d=nativeEyeDiagnostics(view,source);assert.deepEqual(d.pupilChanges,[]);assert.equal(d.relativeEyeSeparation,null);
 assert.equal(d.candidate.eyes[0].reason,'single-pupil-unavailable');assert.equal(d.candidate.eyes[1].reason,'eye-corners-degenerate');
 const malformed=base();malformed.regions.leftPupil=[[Infinity,0]];assert.equal(nativeEyeDiagnostics(malformed,source).candidate.eyes[0].status,'unavailable');
});
test('missing image size only withholds framing, and reversing contour corners keeps the screen sign',()=>{
 const view=base();delete view.imageSize;view.regions.leftPupil=[[215,300]];const p=view.regions.leftEye;view.regions.leftEye=[p[3],p[2],p[1],p[0],p[5],p[4]];
 const d=nativeEyeDiagnostics(view,base());near(d.pupilChanges[0].alongEyeWidths,.15);assert.equal(d.relativeEyeSeparation,null);assert.equal(d.candidate.framing.reason,'image-size-unavailable');
});
