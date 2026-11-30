/** Exact PNG consultation of encoded frames. Video playback remains separate. */
export function encodedFrameReview({label,frames,durationSeconds}) {
 const section=document.createElement('section'),title=document.createElement('h2'),image=document.createElement('img'),controls=document.createElement('div'),status=document.createElement('p');
 title.textContent=label;image.style.cssText='display:block;width:768px;max-width:100%';controls.style.cssText='display:flex;gap:8px;flex-wrap:wrap';let index=0;
 const show=()=>{const frame=frames[index];image.src='/frames/'+frame.file;image.alt=`Trame encodée ${frame.index}`;status.textContent=`Trame ${index+1}/${frames.length} · PTS ${frame.ptsSeconds.toFixed(6)} s · suivante ${frames[index+1]?.ptsSeconds.toFixed(6)??'fin'} · durée du fichier ${durationSeconds.toFixed(6)} s`;};
 for(const [text,delta]of [['Première trame',-Infinity],['Trame précédente',-1],['Trame suivante',1],['Dernière trame',Infinity]]){const b=document.createElement('button');b.textContent=text;b.addEventListener('click',()=>{index=Math.max(0,Math.min(frames.length-1,index+delta));show();});controls.append(b);}
 const input=document.createElement('input');input.type='number';input.min='0';input.max=String(frames.length-1);input.step='1';input.value='0';input.setAttribute('aria-label','Indice de trame encodée');controls.append(input);
 const go=document.createElement('button');go.textContent='Afficher cette trame';go.addEventListener('click',()=>{const n=Number(input.value);if(Number.isSafeInteger(n)&&n>=0&&n<frames.length){index=n;show();}});controls.append(go);
 section.append(title,controls,status,image);show();return section;
}
