/** Authored once, shared across subjects. Text cannot grant photo acceptance. */
import wording from './fixed-prompts.json' with {type:'json'};
import candidate from './fixed-prompts-v2.json' with {type:'json'};
import {requireThat} from '../photo-pipeline/lib/errors.mjs';
export const FIXED_NATIVE_PROMPT_POLICIES=Object.freeze(['fixed-native-instructions-v1','fixed-native-instructions-v2']);
export const FIXED_ORAL_PROMPT_POLICIES=Object.freeze(['fixed-natural-lip-pose-v1','fixed-natural-lip-pose-v2']);
export const isFixedNativePromptPolicy=value=>FIXED_NATIVE_PROMPT_POLICIES.includes(value);
export const isFixedOralPromptPolicy=value=>FIXED_ORAL_PROMPT_POLICIES.includes(value);
requireThat(candidate.schema==='queen.authored-pose-prompts.v2'&&candidate.prompts.length===50&&
 new Set(candidate.prompts.map(r=>r.kind+':'+r.role)).size===50&&candidate.prompts.every(r=>typeof r.prompt==='string'&&r.prompt.length>0&&r.prompt.length<=4096),
 'CONFIG','Complete bounded fixed prompt candidate required');
function candidatePrompt(kind,match){
 const rows=candidate.prompts.filter(r=>r.kind===kind&&match(r));
 requireThat(rows.length===1,'CONFIG','One authored candidate required for this pose');return rows[0].prompt;
}
export function fixedHeadPrompt(request,policy='fixed-native-instructions-v1'){
 requireThat(isFixedNativePromptPolicy(policy),'CONFIG','Unknown fixed native prompt policy');
 const {yaw,pitch}=request;
 requireThat([yaw,pitch].every(Number.isFinite)&&((yaw===0)!==(pitch===0))&&Math.max(Math.abs(yaw),Math.abs(pitch))<=30,
  'CONFIG','Fixed head prompt requires a bounded cardinal pose');
 const direction=yaw?(yaw<0?'left':'right'):(pitch<0?'up':'down');
 if(policy==='fixed-native-instructions-v2')return candidatePrompt('head',r=>r.role===String({left:5,right:13,up:10,down:1}[direction]));
 return wording.head[direction].replace('{degrees}',String(Math.abs(yaw||pitch)))+' '+wording.headExpression+' '+wording.preserveHead;
}
export function fixedExpressionPrompt(row,policy='fixed-native-instructions-v1'){
 requireThat(isFixedNativePromptPolicy(policy),'CONFIG','Unknown fixed native prompt policy');
 requireThat((row.amount??1)===1&&['jawOpen','blink'].includes(row.channel),'CONFIG','Fixed expression prompt requires a full mouth or blink endpoint');
 if(policy==='fixed-native-instructions-v2')return candidatePrompt('expression',r=>r.role===(row.channel==='blink'?'frontal-blink':['frontal','left','up','right','down'][row.anchor]+'-mouth'));
 return row.channel==='blink'?wording.expressions.blink:
  wording.expressions[row.anchor===0?'frontOpen':'angledOpen']+' '+wording.preserveExpression;
}
export function fixedOralPrompt(angle,{jawOpen,mouthWidth},policy='fixed-natural-lip-pose-v1'){
 requireThat(isFixedOralPromptPolicy(policy),'CONFIG','Unknown fixed oral prompt policy');
 requireThat(['front','left','right','up','down'].includes(angle)&&[0,.5,1].includes(jawOpen)&&[-1,0,1].includes(mouthWidth)&&
  !(jawOpen===0&&mouthWidth===0),'CONFIG','Fixed oral prompt requires one of the forty acquired poses');
 if(policy==='fixed-natural-lip-pose-v2')return candidatePrompt('oral',r=>r.angle===angle&&r.expression.jawOpen===jawOpen&&r.expression.mouthWidth===mouthWidth);
 const aperture=jawOpen===0?'closed':jawOpen===.5?(angle==='front'?'frontSmall':'small'):(angle==='front'?'frontOpen':'open');
 const shape=jawOpen===0?(mouthWidth<0?'narrowClosed':'wideClosed'):mouthWidth<0?'narrow':mouthWidth>0?'wide':'neutral';
 return wording.oral[aperture]+' '+wording.oral[shape]+' '+wording.preserveExpression;
}
