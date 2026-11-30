import {observedAperture,observedCentre} from './observed-oral-calibration.mjs';
const binding={"archiveSHA":"2048bab97314b08ceb95e4f1c9adf62900178404ae004d465ce7a6c67d1e56d1","bankSHA":"5db2bdf077622ab72d2ec7f8e744a004467c90899ece20ea959861e0fb23a6ad","sourceY":[-0.04526917121116161,-0.007353503061587627,-0.06755593560968247,0.004309657525017069,0.09145942797407272],"targetY":[-0.04526917121116161,-0.04526917121116161,-0.10496168256706634,-0.04526917121116161,0.03976013216410181],"sourceBindings":[{"width":0,"opening":0,"sourceRgbSha256":"615f427591506989f6ec92785121c87ed8e2fd9e716a021eb4a3343d55b967c4"},{"width":0,"opening":1,"sourceRgbSha256":"70458ce85aa91fd437347cde6e846fa395420bfa5909a3c46b52a44abe4bcfd9"},{"width":0,"opening":0.5,"sourceRgbSha256":"321270f2ec9b4854095e410eeff5edd08bb73af952695ead683c13147456a563"},{"width":-1,"opening":0,"sourceRgbSha256":"c30a2fc8b5525aa975ce7cbca3e34b26a572cbb9b34cc3f7bd25f682143ff552"},{"width":1,"opening":0,"sourceRgbSha256":"70831568205302a1bb3e86051379a9f0f365b75ea58e6433e49e3b41a7ffbb04"},{"width":-1,"opening":0.5,"sourceRgbSha256":"cd848c31d11e4253f90b3d4791060ab110373175a6ef2cc27c820d1b656473b7"},{"width":1,"opening":0.5,"sourceRgbSha256":"c7d55c0207d4b2f233c191582d79e4caa3ef4e4101b484f989c185b594b0171e"},{"width":-1,"opening":1,"sourceRgbSha256":"6e4e95ba9a0174c10ec4cf173612fbddbeb28e293d05219f793712926c2ab50a"},{"width":1,"opening":1,"sourceRgbSha256":"8b68eb79a0a13686dd31705e4094915b7917051cc7bb92a04b1dba4902d5c2f9"}],"calibratedFrontTargetY":-0.014075094129227077};
const banks=new WeakMap(),registrations=new WeakMap();
const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
/** Register only bytes verified by the runtime decoder and the complete exact V7 bank. No option or numeric registration can grant this identity. */
export async function authenticateSeoRuntimeBank(bytes,bank){
 if(!bank||!same(bank.upperDentalRegistration?.sourceY,binding.sourceY)||!same(bank.upperDentalRegistration?.targetY,binding.targetY)||!same(bank.observedOralCalibration?.sourceBindings,binding.sourceBindings))return false;
 const frozenJSON=JSON.stringify(bank);
 if(await digest(new TextEncoder().encode(frozenJSON))!==binding.bankSHA||await digest(bytes)!==binding.archiveSHA)return false;
 banks.set(bank,frozenJSON);registrations.set(bank.upperDentalRegistration,bank);return true;
}
// Unregistered archives have no authenticated identity to recheck. Avoid
// serializing their complete oral bank at every frame. Registered banks retain
// the exact JSON equality check, including rejection after any mutation.
export function seoRuntimeBankEnabled(bank){return !!bank&&banks.has(bank)&&banks.get(bank)===JSON.stringify(bank);}
export function seoCalibratedRegistration(registration){
 const bank=registrations.get(registration);if(!seoRuntimeBankEnabled(bank))return registration;
 const delta=registration.sourceY[0]-binding.calibratedFrontTargetY;
 return {...registration,targetY:registration.targetY.map(value=>value-delta)};
}
export function seoObservedCentre(bank,opening,width){
 if(!seoRuntimeBankEnabled(bank))return undefined;
 return observedAperture({increasesIOD:bank.observedOralCalibration.centresIOD},opening,width);
}
export function seoRuntimeCentre(bank,data,opening,width){
 return seoRuntimeBankEnabled(bank)?seoObservedCentre(bank,opening,width):observedCentre(data,opening,width);
}
export function uploadSeoRelease(gl,program,bank){
 if(seoRuntimeBankEnabled(bank))gl.uniform1i(gl.getUniformLocation(program,"privatePalatalJunctionEnabled"),1);
}

/** A compiled Seo program must never draw a bank whose authenticated JSON changed. */
export function assertSeoRendererBank(authenticatedAtConstruction,bank){
 if(authenticatedAtConstruction&&!seoRuntimeBankEnabled(bank))throw Error('Authenticated Seo bank changed after renderer construction');
}
