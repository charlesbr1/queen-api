import {photographicOralSourcePoint,photographicOralSourceUV} from './photographic-oral-material.mjs';
import {innerBoundsPchip} from './mouth-bank-head-chart.mjs';
import {pchipSample} from './mouth-bank-lower-lip.mjs';
const need=(value,message)=>{if(!value)throw new RangeError(message);};
const smooth=t=>{t=Math.max(0,Math.min(1,t));return t*t*(3-2*t);};

/** Selection probes, not a coverage certificate. The shader owns final AA,
 * contact and physical lip controls; missing source support is never filled. */
export function photographicHeadApertureSamples({frame,liveContour,headChart,centreShift,lowerKnots,upperKnots}){
 need(frame?.length===4&&liveContour?.length===16&&headChart?.x?.length===3&&headChart?.y?.length===3&&
  [...frame,...liveContour,...headChart.x,...headChart.y,centreShift].every(Number.isFinite),'Finite live photographic aperture required');
 const contour=Array.from({length:8},(_,i)=>Array.from(liveContour.slice(i*2,i*2+2)));
 // Both lip arcs must exist at each queried x. Rounded/narrow mouths do not
 // span the fixed [-.45,.45] grid used by the neutral aperture. Sample the
 // actual intersection instead; keep innerBoundsPchip's strict rejection.
 const arcs=[contour.slice(0,5),[...contour.slice(4),contour[0]]];
 const left=Math.max(-.5,...arcs.map(arc=>Math.min(...arc.map(p=>p[0]))));
 const right=Math.min(.5,...arcs.map(arc=>Math.max(...arc.map(p=>p[0]))));
 need(right-left>1e-7,'Unobservable photographic aperture horizontal domain');
 const delta=(knots,x)=>{
  if(!knots||x===0)return 0;
  need(knots.length===21&&Array.from(knots).every(Number.isFinite),'Finite photographic lip knots required');
  const xs=[],ys=[],slopes=[];for(let i=0;i<7;i++){xs.push(knots[i*3]);ys.push(knots[i*3+1]);slopes.push(knots[i*3+2]);}
  return pchipSample(xs,ys,slopes,Math.abs(x));
 };
 const points=[];
 for(let i=0;i<19;i++){
  const x=left+(right-left)*(i+1)/20,bounds=innerBoundsPchip(contour,x).map(y=>y+centreShift*(1-smooth(Math.abs(x)/.5)));
  const gap=bounds[1]-bounds[0];if(gap<=1e-7)continue;
  bounds[1]+=Math.min(Math.max(0,delta(lowerKnots,x)),gap*.5);
  bounds[0]+=Math.min(Math.max(0,delta(upperKnots,x)),(bounds[1]-bounds[0])*.5);
  for(let j=1;j<=9;j++){
   const y=bounds[0]+(bounds[1]-bounds[0])*j/10,p=[frame[0]+x*frame[2]-y*frame[3],frame[1]+x*frame[3]+y*frame[2]];
   points.push([headChart.x,headChart.y].map(c=>c[0]*p[0]+c[1]*p[1]+c[2]));
  }
 }
 return points;
}

export function photographicAlphaAt(pixels,point,observation){
 need(pixels instanceof Uint8Array&&[256*128,256*256*4].includes(pixels.length),'Delivered photographic alpha or RGBA required');
 const uv=photographicOralSourceUV(point,observation);if(uv===null)return 0;
 const x=uv[0]*256-.5,y=uv[1]*256-.5,x0=Math.floor(x),y0=Math.floor(y),tx=x-x0,ty=y-y0;
 const alpha=(a,b)=>{a=Math.min(255,Math.max(0,a));b=Math.min(255,Math.max(128,b));return pixels[pixels.length===256*128?(b-128)*256+a:(b*256+a)*4+3]/255;};
 return (1-ty)*((1-tx)*alpha(x0,y0)+tx*alpha(x0+1,y0))+ty*((1-tx)*alpha(x0,y0+1)+tx*alpha(x0+1,y0+1));
}

/** Keep the dominant acquired head angle. All its acquired normal openings and
 * widths compete by delivered alpha support, independently of lip weights.
 * The lip shape supplies occlusion; an oral source's photographed lip width
 * does not force a dental texture switch. Each complete photo
 * translates rigidly at the common qualified incisal target; no tissue or tooth
 * scales. The score ranks sources and is explicitly not a quality pass. */
export function selectSupportedPhotographicFrame(bank,frame,nodes,banks,points,tongueTip=0){
 if(frame===null)return null;
 need(Array.isArray(points)&&points.length<=2048&&points.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)),'Bounded finite oral support probes required');
 const observations=new Map(bank.preparedMaterials.observations.map(o=>[o.tile,o])),candidates=[];
 const articulators=bank.preparedMaterials.kind==='photographic-oral-material-v2'?bank.preparedMaterials.articulators.observations:[];
 if(articulators.length)need(Number.isFinite(tongueTip)&&tongueTip>=0&&tongueTip<=1,'Finite photographic tongue command required');
 const extras=new Set(articulators.map(row=>row.tile));
 // A closed node contributes lip pixels only. An extra stored underneath it
 // must never enter the normal observation path, even when that lip is active.
 const sameAngle=observation=>observation.pose.slice(0,2).every((v,i)=>v===frame.observation.pose[i]);
 const choices=[...observations.values()].filter(o=>!extras.has(o.tile)&&sameAngle(o)).map(o=>({layer:o.tile,weight:nodes.find(n=>n.layer===o.tile)?.weight??0,commandTarget:0,extra:false}));
 const active=articulators.filter(row=>tongueTip>0&&sameAngle(observations.get(row.tile)));
 for(const row of active)choices.push({layer:row.tile,weight:nodes.find(node=>node.layer===row.parentTile)?.weight??0,commandTarget:row.target,extra:true});
 for(const node of choices){
  const observation=observations.get(node.layer);
  if(!observation||!sameAngle(observation))continue;
  const common=frame.rigidTarget??frame.target;
  let shift=[0,0],attachment='identity';
  if(observation.registration.upper&&common.upper){
   shift=[common.upper[0]-observation.registration.upper[0],common.upper[1]-observation.registration.upper[2]];attachment='upper-incisal';
  }else if(observation.registration.lower&&common.lower){
   shift=[common.lower[0]-observation.registration.lower[0],common.lower[1]-observation.registration.lower[1]];attachment='lower-incisal';
  }
  const target={upper:observation.registration.upper?[observation.registration.upper[0]+shift[0],observation.registration.upper[2]+shift[1]]:null,
   lower:observation.registration.lower?[observation.registration.lower[0]+shift[0],observation.registration.lower[1]+shift[1]]:null};
  // A rigidly translated destination may leave the source atlas rectangle.
  // Only inverse source coordinates are bounded by that observed rectangle.
  // Equal shifts make this neutral interpolation interval an exact translation.
  need(shift.every(v=>Number.isFinite(v)&&Math.abs(v)<=1.3),'Invalid rigid photographic translation');
  const projection={upperShift:shift.slice(),lowerShift:shift.slice(),targetGap:[-.25,.4]};
  const alpha=points.map(p=>photographicAlphaAt(banks[observation.tile],photographicOralSourcePoint(p,projection),observation));
  const coverage=alpha.length?alpha.reduce((a,b)=>a+b,0)/alpha.length:0;
  candidates.push({observation,target,projection,weight:node.weight,attachment,coverage,commandTarget:node.commandTarget,
   zeroAlphaSamples:alpha.filter(a=>a===0).length,partialAlphaSamples:alpha.filter(a=>a>0&&a<1).length});
 }
 need(candidates.length>0,'Current photographic pose has no acquired opening');
 // Nearest acquired command is deliberately discrete: blending whole photos
 // would produce double teeth. Missing support is ranked first, never filled.
 // This is a pilot selection rule, not proof of perceptual continuity.
 candidates.sort((a,b)=>(active.length?(a.zeroAlphaSamples-b.zeroAlphaSamples||Math.abs(a.commandTarget-tongueTip)-Math.abs(b.commandTarget-tongueTip)):0)||b.coverage-a.coverage||b.weight-a.weight||a.observation.tile-b.observation.tile);
 const selected=candidates[0];
 return {...frame,observation:selected.observation,target:selected.target,projection:selected.projection,
  selection:active.length?'observed-articulator-rigid-photo':'observed-support-rigid-photo',targetCohort:{registration:selected.attachment,candidateCount:selected.attachment==='identity'?0:(frame.rigidTargetCohort?.[selected.attachment==='upper-incisal'?'upper':'lower']??frame.targetCohort?.candidateCount??0)},
  supportSelection:{baselineTile:frame.observation.tile,selectedTile:selected.observation.tile,samples:points.length,
   geometryApproximation:true,qualityPassed:false,rigidWholePhotograph:true,candidateDomain:'all-acquired-openings-and-widths-same-angle',
   ...(active.length?{articulation:{control:'tongueTip',requested:tongueTip,selectedTarget:selected.commandTarget,availableTargets:[...new Set(candidates.map(c=>c.commandTarget))].sort((a,b)=>a-b),selection:'nearest-acquired-command',discrete:true,temporalContinuityProven:false}}:{}),
   candidates:candidates.map(({observation,weight,attachment,coverage,zeroAlphaSamples,partialAlphaSamples,commandTarget})=>({tile:observation.tile,weight,attachment,meanAlpha:coverage,zeroAlphaSamples,partialAlphaSamples,...(active.length?{commandTarget}:{})}))}};
}
