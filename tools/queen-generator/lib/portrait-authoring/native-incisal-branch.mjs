const need=(value,message)=>{if(!value)throw new RangeError(message);};
const point=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);

/** A photographed posterior tooth may turn back in x. Its complete polygon
 * remains the enamel mask, but sorting that contour into y(x) invents a
 * diagonal through the tongue. Select the contiguous incisal branch that
 * contains the measured central probes, without changing any lateral point.
 * Probe refinements replace only their declared central interval. */
export function primaryNativeIncisalBranch(boundary,{probes,datum}){
 need(Array.isArray(boundary)&&boundary.length>=2&&boundary.every(point),'Native incisal polyline required');
 need(Array.isArray(probes)&&probes.length===2&&probes.every(point)&&point(datum),'Two measured incisal probes and their datum required');
 const ordered=probes.map(p=>p.slice()).sort((a,b)=>a[0]-b[0]);
 need(ordered[0][0]<datum[0]&&datum[0]<ordered[1][0],'Measured datum must lie between its probes');
 const runs=[];let start=0,sign=0;
 for(let i=1;i<boundary.length;i++){
  const next=Math.sign(boundary[i][0]-boundary[i-1][0]);
  if(next===0||sign!==0&&next!==sign){
   if(i-start>=2)runs.push(boundary.slice(start,i));
   start=next===0?i:i-1;sign=next;
  }else sign=next;
 }
 if(boundary.length-start>=2)runs.push(boundary.slice(start));
 const candidates=runs.map(run=>run[0][0]<run.at(-1)[0]?run:run.toReversed()).filter(run=>run[0][0]<=ordered[0][0]&&run.at(-1)[0]>=ordered[1][0]);
 need(candidates.length===1,'Incisal probes must identify exactly one contiguous monotone branch; never sort a folded contour');
 const branch=candidates[0],points=[...branch.filter(p=>p[0]<ordered[0][0]),ordered[0],datum,ordered[1],...branch.filter(p=>p[0]>ordered[1][0])].map(p=>p.slice());
 return {points,sourceBranch:branch.map(p=>p.slice()),discardedPosteriorReturn:boundary.length-branch.length,maskUnchanged:true};
}
