import test from 'node:test';
import assert from 'node:assert/strict';
import {validateSpeechOpeningResponse,speechOpeningResponse,calibratedSpeechControls} from '../src/head/stable-appearance/speech-opening-response.mjs';

const response={kind:'upper-range-opening-response-v1',unchangedThrough:.5,maximum:.75};
test('absent response preserves legacy controls by identity',()=>{
 const c={speechOpening:1,speechJaw:1,jawOpen:1,speechWidth:1};
 assert.equal(calibratedSpeechControls(c,undefined),c);assert.equal(speechOpeningResponse(1,undefined),1);
});
test('closures, small openings and labiodental controls remain exact',()=>{
 validateSpeechOpeningResponse(response);
 for(const x of [-.16,0,.02,.1,.4,.5])assert.equal(speechOpeningResponse(x,response),x);
 const f={speechOpening:.4,speechJaw:.2,speechLabiodental:1,speechWidth:0};
 assert.deepEqual(calibratedSpeechControls(f,response),f);
 assert.deepEqual(calibratedSpeechControls({speechOpening:-.16,speechJaw:0},response),{speechOpening:-.16,speechJaw:0});
});
test('upper response is monotone, C1 and never exceeds the old articulation domain',()=>{
 assert.equal(speechOpeningResponse(1,response),.75);
 let previous=-.16;
 for(let i=0;i<=1160;i++){const x=-.16+i/1000,y=speechOpeningResponse(x,response);assert(y>=previous-1e-12);assert(y<=x+1e-12);assert(y<=.75+1e-12);previous=y;}
 const h=1e-6;assert(Math.abs((speechOpeningResponse(.5+h,response)-.5)/h-1)<3e-6);
 assert(Math.abs((.75-speechOpeningResponse(1-h,response))/h)<3e-6);
});
test('independent semantic jaw and legacy alias follow the same single calibration',()=>{
 const input={speechOpening:1,speechJaw:1,jawOpen:1,speechWidth:-1,yaw:.7},before={...input};
 assert.deepEqual(calibratedSpeechControls(input,response),{...input,speechOpening:.75,speechJaw:.75,jawOpen:.75});
 assert.deepEqual(input,before);
 for(const x of [NaN,Infinity,1.1,-.2])assert.throws(()=>calibratedSpeechControls({speechOpening:x},response));
});
test('unknown, increasing and non-monotone authoring recipes are refused',()=>{
 for(const value of [{...response,maximum:1},{...response,maximum:.6},{...response,unchangedThrough:.9},{...response,maximum:NaN},{...response,subject:'x'},{}])assert.throws(()=>validateSpeechOpeningResponse(value));
});
test('optional width response caps both widening controls and preserves narrowing',()=>{
 const width={unchangedThrough:.5,maximum:.76},authored={...response,width};
 validateSpeechOpeningResponse(authored);
 const wide={speechOpening:1,speechWidth:1,mouthWidth:1};
 assert.deepEqual(calibratedSpeechControls(wide,response),{...wide,speechOpening:.75});
 assert.deepEqual(calibratedSpeechControls(wide,authored),{speechOpening:.75,speechWidth:.76,mouthWidth:.76});
 const intermediate={speechOpening:.45,speechWidth:.5,mouthWidth:-1};
 assert.deepEqual(calibratedSpeechControls(intermediate,authored),intermediate);
 for(const invalid of [null,undefined,{...width,maximum:1},{...width,extra:true}])assert.throws(()=>validateSpeechOpeningResponse({...response,width:invalid}));
 assert.throws(()=>calibratedSpeechControls({mouthWidth:1.01},authored));
});
