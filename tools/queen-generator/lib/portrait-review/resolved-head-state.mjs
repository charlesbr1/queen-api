import {calibratedSpeechControls} from '../../../../packages/queen-client/src/head/stable-appearance/speech-opening-response.mjs';

/** Compact public diagnostics for final raw-head image reuse. Cached mouth
 * material diagnostics are excluded: they can describe the last active oral
 * draw while a closed pose uses its native rest route. */
const need=(v,m)=>{if(!v)throw Error(m);};
const finite=v=>typeof v==='number'&&Number.isFinite(v);
const copy=v=>JSON.parse(JSON.stringify(v));
export function resolvedHeadState(diagnostics){
 const controls=diagnostics?.motion?.controls,frame=diagnostics?.localMouth?.frame;
 if(diagnostics?.state!=='ready'||!controls||!Array.isArray(frame))return{schema:'queen.resolved-static-head.v1',available:false,reason:'Public ready-state, head controls or mouth frame unavailable'};
 return{schema:'queen.resolved-static-head.v1',available:true,state:diagnostics.state,motionControls:copy(controls),mouthFrame:Array.from(frame),
  observedHeadWeights:diagnostics.motion.observedHead?.nodeWeights?Array.from(diagnostics.motion.observedHead.nodeWeights):null,
  semanticArticulation:diagnostics.speechArticulation===undefined?null:copy(diagnostics.speechArticulation)};
}
export function validateResolvedHeadState(value,runtimeInput,{required=false,articulationResponse}={}){
 need(value?.schema==='queen.resolved-static-head.v1'&&typeof value.available==='boolean','Resolved head-state declaration required');
 if(!value.available){need(!required&&typeof value.reason==='string'&&value.reason.length>0,'Resolved head state unavailable for reuse');return{available:false,reuseEligible:false};}
 need(value.state==='ready'&&value.motionControls&&typeof value.motionControls==='object'&&!Array.isArray(value.motionControls)&&Object.values(value.motionControls).every(finite),'Invalid resolved head controls');
 need(Array.isArray(value.mouthFrame)&&value.mouthFrame.length===4&&value.mouthFrame.every(finite)&&Math.hypot(...value.mouthFrame.slice(2))>0,'Invalid resolved mouth frame');
 need(value.observedHeadWeights===null||Array.isArray(value.observedHeadWeights)&&value.observedHeadWeights.every(finite),'Invalid resolved head weights');
 need(runtimeInput?.api?.length===1&&runtimeInput.api[0]==='setControls'&&runtimeInput.controls,'Resolved raw-head state requires its actual public call');
 const c=calibratedSpeechControls(runtimeInput.controls,articulationResponse);
 const expected={yaw:c.yaw,pitch:c.pitch,roll:c.roll??0,brow:c.brow??0,speechOpening:c.speechOpening??(c.jawOpen>0?c.jawOpen:-.16),speechWidth:c.speechWidth??0,speechProtrusion:c.speechProtrusion??0};
 for(const[k,v]of Object.entries(expected))need(finite(v)&&value.motionControls[k]===v,'Resolved head control differs: '+k);
 need(c.speechJaw===undefined?!Object.hasOwn(value.motionControls,'speechJaw'):value.motionControls.speechJaw===c.speechJaw,'Resolved head jaw coupling differs');
 need(value.semanticArticulation===null,'Raw control call retained semantic articulation');
 return{available:true,reuseEligible:true};
}
