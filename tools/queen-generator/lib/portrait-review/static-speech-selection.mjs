/** Exact closure/opening/transition selection used by the public166 review.
 * Keep ties on the first sampled speaking pose, as browser.mjs does. */
export function selectStaticSpeechSamples(poses){
 const speaking=poses.filter(p=>p.pose.activity==='speaking');
 if(!speaking.length)throw Error('No speaking poses');
 const closure=speaking.reduce((a,b)=>(b.pose.closure??0)>(a.pose.closure??0)?b:a);
 const opening=speaking.reduce((a,b)=>b.pose.opening>a.pose.opening?b:a);
 let transition=speaking[0],maximum=-1;
 for(let i=1;i<speaking.length;i++){
  const change=Math.abs(speaking[i].pose.opening-speaking[i-1].pose.opening)+Math.abs(speaking[i].pose.width-speaking[i-1].pose.width);
  if(change>maximum){maximum=change;transition=speaking[i];}
 }
 return {closure,opening,transition};
}
