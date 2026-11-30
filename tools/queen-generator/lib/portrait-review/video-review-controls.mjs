/** Read-only playback controls for already encoded evidence. Seeking or slowing
 * a clip changes consultation only; it cannot alter its media or render report. */
export function videoReview({source,label}) {
 const section=document.createElement('section'),title=document.createElement('h3'),video=document.createElement('video');
 title.textContent=label;video.src=source;video.controls=true;video.preload='metadata';video.style.cssText='display:block;width:600px;max-width:100%;max-height:58vh;object-fit:contain';video.setAttribute('aria-label',label);
 const controls=document.createElement('div'),status=document.createElement('p'),instant=document.createElement('input'),speed=document.createElement('select');
 controls.style.cssText='display:flex;gap:8px;flex-wrap:wrap;align-items:center';
 instant.type='number';instant.min='0';instant.step='0.04';instant.value='0';instant.style.width='90px';instant.setAttribute('aria-label',label+' — instant en secondes');
 speed.setAttribute('aria-label',label+' — vitesse de lecture');
 for(const [value,text]of [[1,'Vitesse normale'],[0.5,'Ralenti ×0,5'],[0.25,'Ralenti ×0,25'],[0.1,'Ralenti ×0,1']]){const option=document.createElement('option');option.value=String(value);option.textContent=text;speed.append(option);}
 const refresh=()=>{const duration=Number.isFinite(video.duration)?video.duration:0;status.textContent=`${video.paused?'Arrêt':'Lecture'} · ${video.currentTime.toFixed(3)} / ${duration.toFixed(3)} s · vitesse ×${video.playbackRate}`;if(duration)instant.max=String(duration);};
 const seek=value=>{if(!Number.isFinite(value)||!Number.isFinite(video.duration))return;video.pause();video.currentTime=Math.max(0,Math.min(video.duration,value));};
 const button=(text,action)=>{const b=document.createElement('button');b.type='button';b.textContent=text;b.addEventListener('click',action);controls.append(b);};
 button('Début',()=>seek(0));button('−0,04 s',()=>seek(video.currentTime-0.04));button('+0,04 s',()=>seek(video.currentTime+0.04));controls.append(instant);button('Aller à l’instant',()=>seek(Number(instant.value)));
 button('Lire',()=>{void video.play().catch(error=>{status.textContent='Lecture impossible : '+error.message;});});button('Pause',()=>video.pause());controls.append(speed);
 speed.addEventListener('change',()=>{video.playbackRate=Number(speed.value);refresh();});
 for(const event of ['loadedmetadata','seeked','timeupdate','pause','play','ratechange'])video.addEventListener(event,refresh);
 video.addEventListener('error',()=>{status.textContent='Le navigateur ne peut pas décoder cet enregistrement.';});
 const note=document.createElement('p');note.textContent='Consultation du fichier enregistré. Un pas de 0,04 s demande un instant ; il ne garantit pas une image encodée distincte. Le ralenti ne constitue pas un nouveau contrôle du calage son/image.';
 section.append(title,video,controls,status,note);refresh();return section;
}
