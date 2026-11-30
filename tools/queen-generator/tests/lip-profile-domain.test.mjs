import test from 'node:test';
import assert from 'node:assert/strict';
import {lipProfileContourDomain,symmetricLipProfileBounds} from '../lib/portrait-build/lip-profile-domain.mjs';
import {roundSpeechInnerContour} from '../../../packages/queen-client/src/head/stable-appearance/speech-rounding.mjs';
import {innerBoundsPchip} from '../../../packages/queen-client/src/head/stable-appearance/mouth-bank-head-chart.mjs';
import {lowerLipBendProfile} from '../../../packages/queen-client/src/head/stable-appearance/mouth-bank-lower-lip.mjs';
const contour=()=>Float32Array.from([-.5,0,-.25,-.04,0,-.05,.25,-.04,.5,0,.25,.07,0,.1,-.25,.07]);
test('rounded observed domain rejects the nominal outer queries without querying or extending its contour',()=>{
 const live=roundSpeechInnerContour(contour(),.5,-1),domain=lipProfileContourDomain(live),queries=[];
 assert.ok(Math.abs(domain[0]+.32)<1e-7&&Math.abs(domain[1]-.32)<1e-7);
 const pose={contourDomain:domain,bounds:x=>{queries.push(x);return innerBoundsPchip(live,x);}};
 for(const x of [.4,.45,.5])assert.equal(symmetricLipProfileBounds(pose,x),null);
 assert.deepEqual(queries,[]);assert.throws(()=>pose.bounds(.4),/Unobservable inner mouth contour/);
 queries.length=0;const pair=symmetricLipProfileBounds(pose,.3);assert.equal(pair.length,2);assert.deepEqual(queries,[-.3,.3]);
});
test('both observed sides are required for a symmetric correction',()=>{
 const queries=[],pose={contourDomain:[-.37,.32],bounds:x=>{queries.push(x);return[-.03,.05];}};
 assert.equal(symmetricLipProfileBounds(pose,.35),null);assert.deepEqual(queries,[]);
 assert.deepEqual(symmetricLipProfileBounds(pose,.32),[[-.03,.05],[-.03,.05]]);
});
test('out-of-domain zeros meet the last profile interval with zero derivative and do not open a commissure',()=>{
 const live=roundSpeechInnerContour(contour(),.5,-1),edge=lipProfileContourDomain(live)[1],x=[0,.1,.2,.3,.4,.45,.5],values=[0,.01,.02,.015,0,0,0];
 const profile=lowerLipBendProfile({x,widths:[-1,0,1],openings:[0,.5,1],valuesIOD:Array.from({length:3},()=>[x.map(()=>0),values,values])},.5,-1);
 assert.equal(profile.sampleIOD(.4),0);assert.equal(profile.slopes[4],0);assert.equal(profile.slopes[5],0);
 const h=1e-6;assert.ok(Math.abs(profile.sampleIOD(.4-h)/h)<1e-5);
 // Existing renderer bounds both profile displacements by half the actual
 // aperture and fades near contact. An unobserved abscissa is never queried.
 const aa=.0001,smooth=t=>{t=Math.max(0,Math.min(1,t));return t*t*(3-2*t);};
 const effective=q=>{if(q>edge)return 0;const b=innerBoundsPchip(live,q),gap=Math.max(0,b[1]-b[0]);return Math.min(profile.sampleIOD(q),.5*gap)*smooth((gap-2*aa)/(2*aa));};
 assert.ok(profile.sampleIOD(edge)>0);for(const q of [edge-h,edge,edge+h])assert.equal(effective(q),0);
});
test('invalid or collapsed observed domains cannot replace calibration evidence',()=>{
 for(const p of [null,[],Array(8),Array.from({length:8},()=>[0,0]),Array.from({length:8},()=>['0',0])])assert.throws(()=>lipProfileContourDomain(p));
 for(const x of [-.1,NaN,Infinity])assert.throws(()=>symmetricLipProfileBounds({contourDomain:[-.3,.3],bounds:()=>[0,0]},x));
});
