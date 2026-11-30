import test from 'node:test';import assert from 'node:assert/strict';
import {summarizeNativeSelection as summarize} from '../lib/portrait-build/native-quality-summary.mjs';
const hash=i=>i.toString(16).padStart(64,'0');
const frame=(id,n)=>({id,rgb:{sha256:hash(n)},landmarks:{sha256:hash(n+100)}});
const attempt=(id,n,accepted)=>({frame:frame(id,n),quality:{accepted}});
test('native expression outcomes distinguish first candidate, retry, refusal and unvisited roles',()=>{
 const s={schema:'queen.expression-selection.v1',status:'failed',attempts:[attempt('a',1,true),attempt('b',2,false),attempt('b',3,true),attempt('c',4,false)],frames:[frame('a',1),frame('b',3)]};
 const r=summarize(s,['a','b','c','d']);assert.deepEqual(r.counts,{roles:4,observedRoles:3,firstCandidate:1,afterRetry:1,rejected:1,unfinished:1,logicalAttempts:4});assert.equal(r.stagePassed,false);assert.equal(r.visualAccepted,false);
});
test('native correction attempt zero is still a retry; failed global coverage never becomes a stage pass',()=>{
 const a={pointId:5,attempt:0,rgb:{sha256:hash(1)},landmarks:{sha256:hash(101)},quality:{accepted:false},pose:{quality:{accepted:true}}};
 const b={...a,attempt:0,rgb:{sha256:hash(2)},quality:{accepted:true},nativeCorrection:{}};
 const s={schema:'queen.head.neutral-view-selection.v1',status:'failed',attempts:[a,b],selected:[b],coverage:{accepted:false}};
 const r=summarize(s,[5]);assert.equal(r.counts.afterRetry,1);assert.equal(r.angularCoveragePassed,false);assert.equal(r.stagePassed,false);
 assert.throws(()=>summarize({...s,status:'complete'},[5]),/falsely marked/);
});
test('summary refuses forged or ambiguous selection and does not accept expression quality with refused pose',()=>{
 const s={schema:'queen.expression-selection.v1',status:'complete',attempts:[attempt('a',1,true)],frames:[frame('a',1)]};
 for(const mutate of [x=>x.frames[0].landmarks.sha256=hash(8),x=>x.attempts[0].quality.accepted=false,x=>x.frames.push(frame('a',1)),x=>x.frames[0].id='foreign',x=>x.attempts.push(attempt('a',1,true))]){const bad=structuredClone(s);mutate(bad);assert.throws(()=>summarize(bad,['a']));}
 const a={pointId:5,rgb:{sha256:hash(1)},landmarks:{sha256:hash(2)},quality:{accepted:true},pose:{quality:{accepted:false}}};
 assert.throws(()=>summarize({schema:'queen.head.neutral-view-selection.v1',status:'complete',attempts:[a],selected:[a]},[5]),/measurement evidence/);
 a.pose={quality:{accepted:true},correctionStable:false};
 assert.throws(()=>summarize({schema:'queen.head.neutral-view-selection.v1',status:'complete',attempts:[a],selected:[a]},[5]),/measurement evidence/);
 assert.throws(()=>summarize(s,['a','a']),/unique/);
});

test('native summary includes the final optional acquisition in the established bounded budget',()=>{
 const attempts=Array.from({length:9},(_,n)=>({pointId:5,rgb:{sha256:hash(n+1)},landmarks:{sha256:hash(n+101)},quality:{accepted:n===8},pose:{quality:{accepted:true}}}));
 const s={schema:'queen.head.neutral-view-selection.v1',status:'complete',attempts,selected:[attempts[8]]};
 assert.equal(summarize(s,[5]).counts.afterRetry,1);
 assert.throws(()=>summarize({...s,attempts:[...attempts,attempts[0]]},[5]),/budget/);
});


test('interrupted expression acquisition keeps measured refusals distinct from exhausted roles',()=>{
 const s={schema:'queen.expression-selection.v1',status:'failed',attempts:[attempt('a',1,true),attempt('b',2,false)],
  frames:[frame('a',1)],unfinished:['b','c'],termination:{kind:'incomplete'}};
 const r=summarize(s,['a','b','c']);assert.equal(r.counts.firstCandidate,1);assert.equal(r.counts.rejected,0);assert.equal(r.counts.unfinished,2);
 for(const unfinished of [['a'],['b','b'],['foreign']])assert.throws(()=>summarize({...s,unfinished},['a','b','c']),/unfinished/);
 assert.throws(()=>summarize({...s,status:'complete'},['a','b','c']),/unfinished/);
 assert.throws(()=>summarize({...s,termination:undefined},['a','b','c']),/unfinished/);
});
