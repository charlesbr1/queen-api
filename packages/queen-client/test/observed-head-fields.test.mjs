import test from 'node:test';
import assert from 'node:assert/strict';
import {compileObservedHeadFields} from '../src/head/stable-appearance/observed-head-fields.mjs';
import {LIMITS} from '../src/head/stable-appearance/schema.mjs';

const bindings = {meshSha256:'1'.repeat(64), modelSha256:'2'.repeat(64), calibrationSha256:'3'.repeat(64)};
const field = (layer, indices, xy) => ({layer, indices:Uint16Array.from(indices), xy:Float32Array.from(xy)});
const node = (yawSign=1, pitchSign=1) => ({support:{kind:'quadrant-c1-saturated-product-v1', yawSign, pitchSign, yawFull:.8, pitchFull:.6}, fields:[field('front-hair',[1,3],[.02,.01,.03,-.01])]});
const descriptor = (nodes=[node()]) => ({kind:'observed-head-fields-v1', coordinateConvention:'normalized-projected-head-xy-before-roll', vertexCount:5, bindings:{...bindings}, nodes});
const targets = () => [new Float32Array(10).fill(.5), new Float32Array(10).fill(.25)];

test('neutral, cardinal and unobserved signed quadrants remain bit exact', () => {
  const runtime=compileObservedHeadFields(descriptor(),5,bindings);
  for(const [yaw,pitch] of [[0,0],[1,0],[0,1],[-1,1],[1,-1],[-1,-1]]) {
    const [front,rear]=targets(), f=front.slice(), r=rear.slice();
    assert.equal(runtime.apply(front,rear,yaw,pitch)[0],0);
    assert.deepEqual(front,f);assert.deepEqual(rear,r);
  }
});

test('skin, frontal lock and rear shell have explicit independent targets', () => {
  const n=node();n.fields=[field('skin',[0],[.01,.02]),field('front-hair',[1],[.03,.04]),field('rear-hair',[2],[-.02,.03])];
  const runtime=compileObservedHeadFields(descriptor([n]),5,bindings),[front,rear]=targets();
  assert.equal(runtime.apply(front,rear,.8,.6)[0],1);
  const expectedFront=new Float32Array([.5+n.fields[0].xy[0],.5+n.fields[0].xy[1],.5+n.fields[1].xy[0],.5+n.fields[1].xy[1],.5,.5,.5,.5,.5,.5]);
  const expectedRear=new Float32Array([.25,.25,.25,.25,.25+n.fields[2].xy[0],.25+n.fields[2].xy[1],.25,.25,.25,.25]);
  assert.deepEqual(front,expectedFront);assert.deepEqual(rear,expectedRear);
});

test('four measured quadrants do not mirror or add corrections across axes', () => {
  const nodes=[node(1,1),node(1,-1),node(-1,1),node(-1,-1)],runtime=compileObservedHeadFields(descriptor(nodes),5,bindings);
  for(let i=0;i<nodes.length;i++) {
    const [front,rear]=targets(),s=nodes[i].support;
    assert.deepEqual(Array.from(runtime.apply(front,rear,s.yawSign,s.pitchSign)),nodes.map((_,j)=>i===j?1:0));
    assert.equal(front[2],Math.fround(.5+nodes[i].fields[0].xy[0]));
  }
});

test('shared photography weights are continuous and flat at support boundaries', () => {
  const runtime=compileObservedHeadFields(descriptor(),5,bindings);
  const weight=(y,p)=>runtime.apply(...targets(),y,p)[0],h=1e-5;
  assert.equal(weight(.4,.3),.25);
  assert.equal(weight(1,1),1);
  assert.ok(Math.abs((weight(h,.6)-weight(0,.6))/h)<1e-3);
  assert.ok(Math.abs((weight(.8,.6)-weight(.8-h,.6))/h)<1e-3);
  assert.ok(Math.abs((weight(.8,h)-weight(.8,0))/h)<1e-3);
  assert.ok(Math.abs((weight(.8,.6)-weight(.8,.6-h))/h)<1e-3);
});

test('a projection fork shares validated fields and keeps its own pose weights', () => {
  const source=descriptor();
  const rendered=compileObservedHeadFields(source,5,bindings);
  const reference=rendered.fork();
  source.nodes[0].fields[0].xy.fill(0);
  const [front,rear]=targets();
  rendered.apply(front,rear,1,1);
  assert.equal(front[2],Math.fround(.5+.02));
  reference.apply(...targets(),0,0);
  assert.deepEqual(Array.from(rendered.weights),[1]);
  assert.deepEqual(Array.from(reference.weights),[0]);
});

test('mesh, model and effective calibration bindings are independently mandatory', () => {
  for(const key of Object.keys(bindings)) {
    const d=descriptor();d.bindings[key]='0'.repeat(64);
    assert.throws(()=>compileObservedHeadFields(d,5,bindings),/binding/);
    const expected={...bindings};delete expected[key];
    assert.throws(()=>compileObservedHeadFields(descriptor(),5,expected),/binding/i);
  }
  assert.throws(()=>compileObservedHeadFields(descriptor(),6,bindings),/descriptor/);
});

test('every archive envelope and coordinate convention is exact', () => {
  for(const get of [d=>d,d=>d.bindings,d=>d.nodes[0],d=>d.nodes[0].support,d=>d.nodes[0].fields[0]]) {
    const d=descriptor();get(d).unexpected=true;assert.throws(()=>compileObservedHeadFields(d,5,bindings),/property/);
  }
  for(const get of [d=>d,d=>d.bindings,d=>d.nodes[0],d=>d.nodes[0].support,d=>d.nodes[0].fields[0]]) {
    const d=descriptor(),v=get(d);delete v[Object.keys(v)[0]];assert.throws(()=>compileObservedHeadFields(d,5,bindings));
  }
  const d=descriptor();d.coordinateConvention='screen-pixels';assert.throws(()=>compileObservedHeadFields(d,5,bindings),/descriptor/);
  assert.throws(()=>compileObservedHeadFields(null,5,bindings),/envelope/);
  const accessor=descriptor();Object.defineProperty(accessor,'kind',{get(){throw Error('must not read accessor');}});assert.throws(()=>compileObservedHeadFields(accessor,5,bindings),/property/);
});

test('empty and zero fields cannot masquerade as measured observations', () => {
  const mutations=[d=>d.nodes=[],d=>d.nodes[0].fields=[],d=>d.nodes[0].fields[0]=field('front-hair',[],[]),d=>d.nodes[0].fields[0].xy.fill(0)];
  for(const mutate of mutations){const d=descriptor();mutate(d);assert.throws(()=>compileObservedHeadFields(d,5,bindings));}
  for(const vertexCount of [0,3,LIMITS.vertices+1,Infinity]){const d=descriptor();d.vertexCount=vertexCount;assert.throws(()=>compileObservedHeadFields(d,vertexCount,bindings),/descriptor/);}
});

test('single and accumulated displacement bounds reject overflow payloads', () => {
  const boundary=descriptor();boundary.nodes[0].fields=[field('front-hair',[1],[.18,0])];assert.doesNotThrow(()=>compileObservedHeadFields(boundary,5,bindings));
  for(const xy of [[.181,0],[.13,.13],[Number.MAX_VALUE,0]]) {
    const d=descriptor();d.nodes[0].fields=[field('front-hair',[1],xy)];assert.throws(()=>compileObservedHeadFields(d,5,bindings));
  }
  const d=descriptor();d.nodes[0].fields=[field('skin',[1],[.1,0]),field('front-hair',[1],[.1,0])];assert.throws(()=>compileObservedHeadFields(d,5,bindings),/combined/);
});

test('nonfinite target inputs fail before any coordinate is mutated', () => {
  const runtime=compileObservedHeadFields(descriptor(),5,bindings);
  for(const [which,value] of [[0,NaN],[0,Infinity],[1,-Infinity]]) {
    const pair=targets();pair[which][9]=value;const before=pair.map(x=>x.slice());
    assert.throws(()=>runtime.apply(...pair,.8,.6),/Nonfinite/);assert.deepEqual(pair,before);
  }
});

test('malformed sparse fields and ambiguous interpolation are rejected', () => {
  const mutations=[
    d=>d.nodes.push(node()), d=>d.nodes[0].support.yawFull=0,
    d=>d.nodes[0].support.pitchSign=0, d=>d.nodes[0].fields.push(field('front-hair',[],[])),
    d=>d.nodes[0].fields[0].indices=Uint16Array.from([3,1]),
    d=>d.nodes[0].fields[0].indices=Uint16Array.from([1,1]),
    d=>d.nodes[0].fields[0].indices=Uint16Array.from([1,5]),
    d=>d.nodes[0].fields[0].xy=new Float32Array(3),
    d=>d.nodes[0].fields[0].xy[0]=NaN,
    d=>d.nodes[0].fields[0].xy[1]=Infinity,
    d=>d.nodes[0].fields[0].layer='unknown'
  ];
  for(const mutate of mutations){const d=descriptor();mutate(d);assert.throws(()=>compileObservedHeadFields(d,5,bindings));}
});

test('compiled data cannot drift through caller mutation and targets cannot alias', () => {
  const d=descriptor(),runtime=compileObservedHeadFields(d,5,bindings),expected=d.nodes[0].fields[0].xy[0];
  d.nodes[0].fields[0].xy.fill(9);d.nodes[0].fields[0].indices.fill(0);d.nodes[0].support.yawFull=.1;
  const [front,rear]=targets();runtime.apply(front,rear,.8,.6);assert.equal(front[2],Math.fround(.5+expected));assert.equal(front[0],.5);
  assert.throws(()=>runtime.apply(front,front,.8,.6),/alias/);
  assert.throws(()=>runtime.apply(front,rear,NaN,0),/control/);
  assert.throws(()=>runtime.apply(front,rear,1.01,0),/control/);
});

test('a measured yaw-axis field preserves quadrant targets, neutral and protected vertices',()=>{
  const negative=node(-1,-1),positive=node(-1,1);negative.fields=[field('skin',[1],[.04,.02])];positive.fields=[field('skin',[1],[.02,.04])];
  const axis={support:{kind:'yaw-axis-c1-bridge-v1',yawSign:-1,yawFull:.7,pitchNegativeFull:.6,pitchPositiveFull:.6},fields:[field('skin',[1],[.03,.03]),field('rear-hair',[3],[.02,0])]};
  const old=compileObservedHeadFields(descriptor([negative,positive]),5,bindings),next=compileObservedHeadFields(descriptor([negative,positive,axis]),5,bindings);
  for(const pose of[[0,0],[-.8,-.6],[-.8,.6],[1,.4]]){const a=targets(),b=targets();old.apply(...a,...pose);next.apply(...b,...pose);assert.deepEqual(b,a);}
  const [front,rear]=targets();assert.deepEqual([...next.apply(front,rear,-.7,0)],[0,0,1]);
  assert.equal(front[2],Math.fround(.5+axis.fields[0].xy[0]));assert.equal(rear[6],Math.fround(.25+axis.fields[1].xy[0]));
  for(const i of[0,2,4]){assert.equal(front[2*i],.5);assert.equal(front[2*i+1],.5);assert.equal(rear[2*i],.25);assert.equal(rear[2*i+1],.25);}
});
