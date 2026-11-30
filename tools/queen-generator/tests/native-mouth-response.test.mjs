import test from 'node:test';import assert from 'node:assert/strict';
import {interpolateMouthEndpoint,interpolateNativeMouthResponse} from '../lib/portrait-build/native-mouth-response.mjs';
const shape=(upper,lower)=>[[100,200],[125,upper],[150,upper],[175,upper],[200,200],[175,lower],[150,lower],[125,lower]];
test('intermediate moves both inner lips, preserves corners and does not mutate observations',()=>{
 const a=shape(190,220),b=shape(180,240),saved=JSON.stringify([a,b]);
 assert.deepEqual(interpolateMouthEndpoint(a,b,.5),shape(185,230));assert.equal(JSON.stringify([a,b]),saved);
 assert.deepEqual(interpolateMouthEndpoint(a,b,0),a);assert.deepEqual(interpolateMouthEndpoint(a,b,1),b);
});
test('alternate scale, translation and roll cannot transfer photographic framing',()=>{
 const a=shape(190,220),b=shape(180,240),theta=.2;
 const mapped=b.map(([x,y])=>[400+2*(x*Math.cos(theta)-y*Math.sin(theta)),500+2*(x*Math.sin(theta)+y*Math.cos(theta))]);
 assert.deepEqual(interpolateMouthEndpoint(a,mapped,.5),shape(185,230));
});
test('unsupported extrapolation, folded or crossed contours and final archives fail closed',()=>{
 for(const w of [-.01,1.01,NaN,Infinity])assert.throws(()=>interpolateMouthEndpoint(shape(190,220),shape(180,240),w),/weight/);
 assert.throws(()=>interpolateMouthEndpoint(shape(230,220),shape(180,240),.5),/Crossed/);
 const folded=shape(190,220);folded[2][0]=110;assert.throws(()=>interpolateMouthEndpoint(folded,shape(180,240),.5),/Folded/);
 assert.throws(()=>interpolateNativeMouthResponse({manifest:{version:5}},{manifest:{version:4}},.5),/final portraits/);
});
