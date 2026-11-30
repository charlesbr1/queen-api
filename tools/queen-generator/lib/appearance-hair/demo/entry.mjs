import{QueensStablePortrait}from'../../../../../packages/queen-client/src/index.ts';
import{spiralMotion}from'./spiral-motion.mjs';
const $=id=>document.getElementById(id),state={yaw:0,pitch:0,roll:0,jawOpen:0,blink:0,speechOpening:0,speechWidth:0,eyeHorizontal:0,eyeVertical:0},lifetime=new AbortController();
let players=[],animation=0,mouthStart=null,faceStart=null,info;
function draw(){for(const p of players){p.setControls({...state,jawOpen:state.speechOpening});p.render();}for(const id of['yaw','pitch','roll','speechOpening','speechWidth','blink']){$(id).value=state[id];$(id+'Value').textContent=state[id].toFixed(2);}for(const id of['original','candidate']){const ctx=$(id+'Zoom').getContext('2d');ctx.clearRect(0,0,480,240);ctx.drawImage($(id),270,485,240,120,0,0,480,240);}}
function labels(){for(const[id,on,idle,active]of[['animate',mouthStart!==null,'Animer la bouche','Arrêter la bouche'],['animateFace',faceStart!==null,'Animer le visage','Arrêter le visage']]){$(id).textContent=on?active:idle;$(id).setAttribute('aria-pressed',String(on));}}
function stop(){cancelAnimationFrame(animation);animation=0;mouthStart=faceStart=null;labels();}
function run(){labels();if(animation)return;const tick=t=>{if(mouthStart!==null){const s=(t-mouthStart)/1000;state.speechOpening=(1+Math.sin(s*2))/2;state.speechWidth=Math.sin(s*.9);}if(faceStart!==null)Object.assign(state,spiralMotion(t-faceStart));draw();animation=mouthStart!==null||faceStart!==null?requestAnimationFrame(tick):0;};animation=requestAnimationFrame(tick);}
function pose(opening,width=0,blink=0,angles={}){stop();Object.assign(state,{yaw:0,pitch:0,roll:0,speechOpening:opening,speechWidth:width,blink},angles);draw();}
function status(){const hair=players[1].appearance.find(p=>p.category==='hair');$('status').textContent=hair?`${hair.name} · ${(hair.bytes/1000).toFixed(1)} Ko · .queen original conservé`:'Coupe originale sur les deux portraits';}
async function change(slot,value){
 for(const id of['hairStyle','mouthStyle','eyesStyle'])$(id).disabled=true;
 try{const source=slot==='hair'?(value?'/cut.hair':null):(value?{source:'/makeup.makeup',variant:value}:null);await Promise.all((slot==='hair'?[players[1]]:players).map(p=>p.setAppearance({[slot]:source},{signal:lifetime.signal})));draw();status();}
 catch(error){if(error.name!=='AbortError')$('status').textContent=error.message;}
 finally{for(const id of['hairStyle','mouthStyle','eyesStyle'])$(id).disabled=false;}
}
globalThis.ready=(async()=>{
 info=await(await fetch('/info.json',{signal:lifetime.signal})).json();$('hairStyle').options[1].textContent=info.hair.name;
 for(const variant of info.makeupVariants??[]){const select=$(variant.category==='mouth'?'mouthStyle':'eyesStyle'),option=document.createElement('option');option.value=variant.id;option.textContent=variant.name;select.append(option);}
 const base=await QueensStablePortrait.prepare('/base.queen',{signal:lifetime.signal});
 try{
  players.push(await QueensStablePortrait.load($('original'),base,{signal:lifetime.signal}));
  players.push(await QueensStablePortrait.load($('candidate'),base,{signal:lifetime.signal,appearance:{hair:'/cut.hair'}}));
 }finally{base.dispose();}
 draw();status();
 for(const id of['yaw','pitch','roll','speechOpening','speechWidth','blink'])$(id).oninput=()=>{stop();state[id]=Number($(id).value);draw();};
 $('reset').onclick=()=>pose(0);$('open').onclick=()=>pose(1);$('wide').onclick=()=>pose(.5,1);$('closedEyes').onclick=()=>pose(0,0,1);
 $('left').onclick=()=>pose(1,-1,0,{yaw:-1});$('right').onclick=()=>pose(1,-1,0,{yaw:1});$('up').onclick=()=>pose(.6,.3,0,{pitch:-1});$('down').onclick=()=>pose(.6,-.3,0,{pitch:1});
 $('animate').onclick=()=>{mouthStart=mouthStart===null?performance.now():null;run();};$('animateFace').onclick=()=>{faceStart=faceStart===null?performance.now():null;run();};
 $('background').onchange=()=>document.documentElement.dataset.bg=$('background').value;
 $('hairStyle').onchange=()=>change('hair',$('hairStyle').value==='cut');$('mouthStyle').onchange=()=>change('mouth',$('mouthStyle').value);$('eyesStyle').onchange=()=>change('eyes',$('eyesStyle').value);
})().catch(error=>{$('status').textContent=error.stack;$('status').className='error';for(const p of players)p.dispose();throw error;});
addEventListener('pagehide',()=>{lifetime.abort();stop();for(const p of players)p.dispose();},{once:true});
