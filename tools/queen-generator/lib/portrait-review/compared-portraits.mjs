/** Real public readers and their own archives. This UI never changes a decoded
 * portrait or substitutes geometry after validation. Numeric capture is not a
 * visual acceptance; each requested state keeps its own explicit failure. */
export async function installComparedPortraits({readers,configUrl}){
 const config=await(await fetch(configUrl)).json(),status=document.querySelector('#status'),select=document.querySelector('#pose'),report=document.querySelector('#report'),roles=[],sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
 let busy=false,current=0;
 for(const variant of config.variants){
  const response=await fetch(variant.archive.url),bytes=await response.arrayBuffer();if(!response.ok||bytes.byteLength!==variant.archive.bytes||await sha(bytes)!==variant.archive.sha256)throw Error('Archive binding differs: '+variant.id);
  const canvas=document.querySelector('#'+variant.id),player=await readers[variant.id].load(canvas,bytes);player.resize(768,768);roles.push({variant,canvas,player});
 }
 const plan=await(await fetch(config.plan.url)).json();for(const [i,job]of plan.cases.entries()){const option=document.createElement('option');option.value=String(i);option.textContent=job.label??job.id;select.append(option);}
 const render=async index=>{
  if(busy)return;busy=true;try{
   current=index;select.value=String(index);const job=plan.cases[index],rows=[];status.textContent='Rendu : '+job.id;
   for(const role of roles){
    const controls={...plan.defaults,...job.controls};let failure=null,hash=null,diagnostics=null;
    try{role.player.setHeadMotionState(new Float64Array(19));role.player.setControls(controls);role.player.render();const gl=role.canvas.getContext('webgl2'),pixels=new Uint8Array(768*768*4);gl.readPixels(0,0,768,768,gl.RGBA,gl.UNSIGNED_BYTE,pixels);const error=gl.getError();if(error!==gl.NO_ERROR)throw Error('WebGL error '+error);hash=await sha(pixels);diagnostics=role.player.diagnostics;
     const mouth=document.querySelector('#'+role.variant.id+'-mouth');mouth.getContext('2d').drawImage(role.canvas,230,400,300,250,0,0,600,500);
     role.canvas.style.visibility='visible';mouth.style.visibility='visible';
    }catch(error){failure=error.message;role.canvas.style.visibility='hidden';document.querySelector('#'+role.variant.id+'-mouth').style.visibility='hidden';}
    rows.push({role:role.variant.id,archive:role.variant.archive,controls,rgbaSha256:hash,failure,diagnostics});
   }
   const result={kind:'queen.actual-compared-portrait-state.v1',createdAt:new Date().toISOString(),id:job.id,index,states:plan.cases.length,rows,visualAccepted:false,productionAccepted:false};report.textContent=JSON.stringify(result,null,2);status.textContent=rows.some(r=>r.failure)?job.id+' · refus : '+rows.filter(r=>r.failure).map(r=>r.role+' / '+r.failure).join('; '):job.id+' · deux rendus GPU prêts';return result;
  }finally{busy=false;}
 };
 select.onchange=()=>render(Number(select.value));document.querySelector('#previous').onclick=()=>render((current-1+plan.cases.length)%plan.cases.length);document.querySelector('#next').onclick=()=>render((current+1)%plan.cases.length);
 for(const[id,job]of Object.entries(config.shortcuts??{})){const b=document.querySelector('#'+id);b.onclick=()=>render(plan.cases.findIndex(c=>c.id===job));b.disabled=false;}
 for(const id of ['pose','previous','next'])document.querySelector('#'+id).disabled=false;
 const initial=await render(0);window.addEventListener('pagehide',()=>roles.forEach(r=>r.player.dispose()));return {config,plan,render,initial};
}
