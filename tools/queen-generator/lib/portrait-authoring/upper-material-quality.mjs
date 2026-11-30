/** Exercise the delivery material consumer before accepting a native photo. */
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {cleanUpperOralRims} from '../portrait-build/oral-clean.mjs';
import {completeUpperEnamel} from '../portrait-build/upper-enamel.mjs';
import {completeUpperLaterals} from '../../../../packages/queen-client/src/head/stable-appearance/upper-dentition.mjs';
import {observedUpperCrownRuns} from '../../../../packages/queen-client/src/head/stable-appearance/upper-crown-observation.mjs';
export function qualifyUpperMaterial(bank,pixels){
 if(bank.version!==2||bank.anchors?.length!==1||!(pixels instanceof Uint8Array)||pixels.length!==256*256*4)throw Error('One native frontal upper material required');
 const input=Array.from({length:9},()=>pixels),clean=cleanUpperOralRims(bank,input);
 const end=Math.min(255,128+Math.floor((bank.anchors[0].oralPartition.splitY-bank.oralOrigin)/bank.oralDepth*127));
 const {roots,runs}=observedUpperCrownRuns(clean.banks[5],end);
 const columns=Array.from(roots,(root,x)=>({x,root,run:runs[x]})).filter(c=>c.root>=0);
 const evidence={kind:'delivery-upper-material-probe-v1',sourceRgbSha256:bank.anchors[0].nodes[5].sourceRgbSha256,measuredBeforeContinuation:true,columns:columns.length,range:columns.length?[columns[0].x,columns.at(-1).x]:null,maximumRun:Math.max(...runs),end,sourceRgbEdited:false,visualAccepted:false};
 const enamel=completeUpperEnamel(bank,clean.banks,{removeContactSeam:true});
 try{const result=completeUpperLaterals(bank,enamel.banks,{extraPosteriorTooth:true,observedBanks:clean.banks});return {...evidence,status:result.span?'accepted':'rejected',reason:result.span?null:'disconnected-or-insufficient-crown-row',span:result.span,boundarySelection:result.boundarySelection??[],donors:result.donors??[]};}
 catch(error){if(error.code!=='UPPER_DENTAL_DONOR_SUPPORT')throw error;return {...evidence,status:'rejected',reason:'insufficient-photographed-posterior-donor',details:error.details};}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const bytes=fs.readFileSync(0);if(bytes.length>512*1024)throw Error('Bounded material input required');const input=JSON.parse(bytes);process.stdout.write(JSON.stringify(qualifyUpperMaterial(input.bank,new Uint8Array(Buffer.from(input.pixels,'base64'))))+'\n');}
