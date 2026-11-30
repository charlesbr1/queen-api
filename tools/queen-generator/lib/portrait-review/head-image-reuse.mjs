import {isDeepStrictEqual} from 'node:util';
import {validateResolvedHeadState} from './resolved-head-state.mjs';
const need=(v,m)=>{if(!v)throw Error(m);};
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const defaults={yaw:0,pitch:0,roll:0,jawOpen:0,blink:0,speechOpening:-.16,speechWidth:0,eyeHorizontal:0,eyeVertical:0,speechTongueTip:0,speechLabiodental:0,speechContact:0,brow:0,speechProtrusion:0};
/** Compare actual raw API calls with documented per-call defaults. An omitted
 * independent jaw remains distinct from an explicit numerical jaw. */
export function completeRawHeadInput(input){
 need(isDeepStrictEqual(input?.api,['setControls'])&&input.controls&&typeof input.controls==='object'&&!Array.isArray(input.controls),'Complete raw public head input required');
 need(Object.entries(input.controls).every(([k,v])=>(Object.hasOwn(defaults,k)||k==='speechJaw')&&typeof v==='number'&&Number.isFinite(v)),'Unknown or nonfinite raw head input');
 const controls={...defaults,...input.controls};
 if(!Object.hasOwn(input.controls,'speechOpening'))controls.speechOpening=input.controls.jawOpen>0?input.controls.jawOpen:-.16;
 return{api:['setControls'],controls,jawCoupling:Object.hasOwn(input.controls,'speechJaw')?'explicit':'articulation-opening'};
}
/** This authorizes a mapping to an existing final full PNG only. Callers must
 * separately verify file bytes, decoded RGBA and source capture provenance. */
export function requireNativeHeadImageReuse({expectedInput,actualInput,resolvedState,expectedPair,actualPair,imageProof,articulationResponse}){
 for(const pair of[expectedPair,actualPair])need(digest(pair?.archiveSha256)&&digest(pair?.clientSha256),'Explicit archive and public reader hashes required');
 need(isDeepStrictEqual(expectedPair,actualPair),'Head image reuse belongs to another final pair');
 need(isDeepStrictEqual(completeRawHeadInput(expectedInput),completeRawHeadInput(actualInput)),'Head image reuse public API arguments differ');
 validateResolvedHeadState(resolvedState,actualInput,{required:true,articulationResponse});
 need(imageProof?.width===768&&imageProof?.height===768&&digest(imageProof.pngSha256)&&digest(imageProof.rgbaSha256)&&typeof imageProof.file==='string','Complete full native PNG proof required');
 return{sameFinalPair:true,completePublicInputEquivalent:true,resolvedRawHeadStateVerified:true,PNGBytesAndRGBADecodingRequired:true,visualAccepted:false};
}
