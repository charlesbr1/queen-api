import test from 'node:test';
import assert from 'node:assert/strict';
import {primaryNativeIncisalBranch} from '../lib/portrait-authoring/native-incisal-branch.mjs';
const boundary=[[776,873],[784,875],[789,880],[794,880],[801,880],[808,882],[813,886],[820,885],[829,886],[833,887],[842,886],[850,887],[857,885],[867,884],[871,881],[878,881],[882,874],[884,870],[882,864],[878,859]];
const measured={probes:[[837,885.75],[861,884.75]],datum:[849,885.25]};
test('posterior x-return cannot invent a tongue-crossing diagonal in lower ownership',()=>{
 const original=structuredClone(boundary),result=primaryNativeIncisalBranch(boundary,measured);
 assert.deepEqual(result.points.slice(-4),[[871,881],[878,881],[882,874],[884,870]]);
 assert.equal(result.discardedPosteriorReturn,2);
 assert.deepEqual(result.points.filter(p=>p[0]>=837&&p[0]<=861),[measured.probes[0],measured.datum,measured.probes[1]]);
 assert.deepEqual(boundary,original);assert.equal(result.maskUnchanged,true);
 // At x=875 the actual incisal branch is y=881. The old sorted shortcut
 // y=868.43 falsely classified the photographed tongue at (875,872).
 const edge=result.points.findIndex(p=>p[0]===871),a=result.points[edge],b=result.points[edge+1];
 const y=a[1]+(875-a[0])/(b[0]-a[0])*(b[1]-a[1]);assert.equal(y,881);assert.ok(872<y);
});
test('contour direction does not change the selected photographed branch',()=>{
 assert.deepEqual(primaryNativeIncisalBranch(boundary.toReversed(),measured).points,primaryNativeIncisalBranch(boundary,measured).points);
});
test('ambiguous repeated central branches and unsupported probes are rejected',()=>{
 assert.throws(()=>primaryNativeIncisalBranch([[0,0],[4,1],[0,2],[4,3]],{probes:[[1,0],[3,0]],datum:[2,0]}),/exactly one/);
 assert.throws(()=>primaryNativeIncisalBranch(boundary,{probes:[[700,0],[750,0]],datum:[725,0]}),/exactly one/);
});
