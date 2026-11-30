import test from'node:test';import assert from'node:assert/strict';import{OBSERVED_HEAD_COORDINATES_GLSL}from'../src/head/stable-appearance/observed-head-photo-shader.mjs';
// A bounded nonlinear correspondence exposes the w=1 jump hidden by an opaque
// photograph. The oracle solves the implicit material point independently by
// bisection; the shader uses its bounded sixteen-step contraction.
const residual=x=>.012*Math.sin(Math.PI*x),base=x=>.1+.7*x,photo=x=>.2+.5*x;
function reference(x,w){let lo=x-.02,hi=x+.02;for(let i=0;i<80;i++){const m=(lo+hi)/2;if(m+w*residual(m)<x)lo=m;else hi=m;}return(lo+hi)/2;}
function sample(x,w,confidence,variant){let b=x;if(w>0&&(w<1||variant===2))for(let i=0;i<16;i++)b=x-w*residual(b);const observed=w>0&&(w<1||variant===2)?b+residual(b):x;return base(b)*(1-w*confidence)+photo(observed)*w*confidence;}
test('fractional and zero confidence remain continuous at acquired native endpoint',()=>{assert.match(OBSERVED_HEAD_COORDINATES_GLSL,/w<1\.\|\|observedMapGrid\[i\]\.w==2/);for(const confidence of[0,.2,.7,1])for(const x of[.2,.4,.7]){const b=reference(x,1),expected=base(b)*(1-confidence)+photo(x)*confidence;assert.ok(Math.abs(sample(x,1,confidence,2)-expected)<1e-12);assert.ok(Math.abs(sample(x,1-1e-8,confidence,2)-sample(x,1,confidence,2))<1e-8);}assert.ok(Math.abs(sample(.4,1-1e-8,.2,1)-sample(.4,1,.2,1))>.001);});
test('zero-weight base and legacy opaque endpoint are preserved',()=>{for(const x of[.2,.4,.7]){assert.equal(sample(x,0,.2,2),base(x));assert.equal(sample(x,1,1,1),photo(x));assert.ok(Math.abs(sample(x,1,1,2)-photo(x))<1e-12);}});
test('partial-confidence paired sampling follows one common material point',()=>{for(const w of[.01,.2,.5,.9,1]){const x=.4,b=reference(x,w),e=b+residual(b),a=.35;assert.ok(Math.abs(sample(x,w,a,2)-(base(b)*(1-w*a)+photo(e)*w*a))<1e-12);}});
