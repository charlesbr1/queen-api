import {prepareSpeech} from 'queen-static-speech';
import {composeStableSpeechArticulation} from 'queen-static-articulation';
import {assertQueensSpeechPose} from 'queen-static-pose';
import {selectStaticSpeechSamples} from './static-speech-selection.mjs';
const status=document.querySelector('#status'),button=document.querySelector('#resolve');
const sha=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',v)),x=>x.toString(16).padStart(2,'0')).join('');
async function json(url,value){const r=await fetch(url,value===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});if(!r.ok)throw Error(await r.text());return r.json();}
button.onclick=async()=>{
 button.disabled=true;let config;
 try{
  config=await json('/config');const context=new OfflineAudioContext(1,1,16000),phrases=[],jobs=[];
  const checked=async record=>{const r=await fetch(record.url);if(!r.ok)throw Error('Missing source '+record.url);const b=await r.arrayBuffer();if(await sha(b)!==record.sha256)throw Error('Source hash differs');return b;};
  for(const row of config.phrases){
   status.textContent='Résolution '+(phrases.length+1)+'/'+config.phrases.length+' · '+row.id;
   const audio=await context.decodeAudioData(await checked(row.audio));if(audio.sampleRate!==16000)throw Error('OfflineAudioContext rate differs');
   const channels=Array.from({length:audio.numberOfChannels},(_,i)=>audio.getChannelData(i));
   const mono=Float32Array.from(channels[0],(_,i)=>channels.reduce((s,c)=>s+c[i],0)/channels.length);
   const alignment=JSON.parse(new TextDecoder().decode(await checked(row.alignment)));
   const compiled=prepareSpeech(mono,row.transcript,alignment,config.selectionRunId+'-'+row.id,channels),poses=[];
   for(let t=.04;t<audio.duration;t+=.04){const pose=compiled.samplePose(t);assertQueensSpeechPose(pose);poses.push({seconds:t,pose});}
   const selection=selectStaticSpeechSamples(poses);
   for(const sample of ['closure','opening','transition']){
    const chosen=selection[sample],headMotion=Array(19).fill(0),pose=JSON.parse(JSON.stringify(chosen.pose));
    jobs.push({id:row.id+'-'+sample,api:'semantic',headMotion,speechPose:pose,expectedNormalizedHead:{yaw:0,pitch:0},expectedArticulation:composeStableSpeechArticulation(headMotion,pose),phrase:row.id,sample,audioSeconds:chosen.seconds});
   }
   phrases.push({id:row.id,duration:audio.duration,sampleRate:audio.sampleRate,frames:audio.length,channels:channels.length,pcmFloat32ChannelsSha256:await Promise.all(channels.map(c=>sha(c.buffer))),monoFloat32Sha256:await sha(mono.buffer),sampledAtSeconds:'.04; t<audio.duration; t+=.04',sampled:poses.length,selected:Object.fromEntries(Object.entries(selection).map(([k,p])=>[k,{seconds:p.seconds,pose:p.pose}]))});
  }
  const result=await json('/result',{token:config.token,jobs,phrases,environment:{userAgent:navigator.userAgent,language:navigator.language,offlineSampleRate:16000,hardwareConcurrency:navigator.hardwareConcurrency}});
  status.textContent='Terminé · '+jobs.length+' entrées sémantiques exactes · aucun rendu ni lecture audio';document.querySelector('#result').textContent=JSON.stringify(result,null,2);
 }catch(e){status.textContent='Refus : '+e.message;if(config)await json('/refusal',{token:config.token,message:e.message}).catch(()=>{});}
};
