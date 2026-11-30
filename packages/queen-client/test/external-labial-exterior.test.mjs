import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {certifyExternalLabialCollar,externalLabialSkinParameters} from '../src/head/stable-appearance/external-labial-material.mjs';
import {monotoneSlope} from '../src/head/stable-appearance/lip-outer-curve.mjs';
const text=readFileSync(new URL('../src/head/stable-appearance/external-labial-material.mjs',import.meta.url),'utf8');
const body=name=>{const start=text.indexOf(' '+name+'('),a=text.indexOf('{',start);let depth=1,b=a+1;for(;depth;b++)depth+=(text[b]==='{')-(text[b]==='}');return text.slice(a+1,b-1).replace(/\b(?:int|float|bool|vec2|vec4) (?=\w+=)/g,'let ');};
const v2=(x,y=x)=>({x,y}),v4=(x,y,z,w)=>({x,y,z,w});
const map=(fn,a,b)=>typeof a==='number'?fn(a,b):v2(fn(a.x,b.x),fn(a.y,b.y));
const min=(a,b)=>map(Math.min,a,b),max=(a,b)=>map(Math.max,a,b),clamp=(x,a,b)=>min(b,max(a,x)),mix=(a,b,t)=>typeof a==='number'?a+(b-a)*t:v2(a.x+(b.x-a.x)*t,a.y+(b.y-a.y)*t);
const endSlope=(a,b,ha,hb)=>{const m=((2*ha+hb)*a-ha*b)/(ha+hb);return m*a<=0?0:a*b<0?Math.sign(a)*Math.min(Math.abs(m),3*Math.abs(a)):m;};
const hermite=(x,a,b,ma,mb)=>{const t=(x-a.x)/(b.x-a.x),h=b.x-a.x;return(2*t**3-3*t*t+1)*a.y+(t**3-2*t*t+t)*h*ma+(-2*t**3+3*t*t)*b.y+(t**3-t*t)*h*mb;};
const address=new Function('outerContour','externalValue','smoothLipContour','vec2','abs','clamp','mix','innerSlope','endSlope','cageHermite','x','k','channel',body('externalSegment'));
const nativeOrdinate=new Function('externalLabialSource','smoothLipContour','vec2','abs','clamp','mix','innerSlope','endSlope','cageHermite','x','k',body('externalNativeSourceY'));
const smoothstep=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);};
const releaseAboveLip=new Function('externalLabialSource','noseFloor','vec2','max','min','clamp','mix','smoothstep','p','donor','targetCentre','sourceCentre',body('externalReleaseAboveLip'));
const releaseUpperCorner=new Function('externalLabialSource','externalNativeSourceY','oralOpening','vec2','abs','sign','max','min','mix','smoothstep','p','donor','upperMargin','exteriorDistance',body('externalReleaseUpperCorner'));
const releaseSkinClearance=new Function('externalLabialSkinParameters','externalLabialSource','externalNativeSourceY','oralOpening','int','vec2','abs','max','min','smoothstep','p','donor','targetMargin','exteriorDistance',body('externalReleaseSkinClearance'));
const releaseLateralSkin=new Function('externalLabialSkinParameters','externalLabialSource','oralOpening','int','vec2','abs','smoothstep','p','donor','sourceCentre','exteriorDistance',body('externalReleaseLateralSkin').replace('let ray=donor-sourceCentre;','let ray=vec2(donor.x-sourceCentre.x,donor.y-sourceCentre.y);'));
function shaderSkinParameters(target,source){
 const flat=points=>points.flatMap(({x,y})=>[x,y]);
 const values=externalLabialSkinParameters(flat(target),flat(source));
 return [v4(...values.slice(0,4)),v4(...values.slice(4))];
}
// Execute the production shader's control flow, replacing only vector
// arithmetic with JavaScript's explicit two-component operations.
const inverse=new Function('outerContour','externalCross','externalCollarPoint','vec2','externalLabialCollarCentres','externalLabialCollarTranslation','externalReleaseAboveLip','p',body('externalExteriorInverse').replace('externalLabialCollarCentres.xy','vec2(externalLabialCollarCentres.x,externalLabialCollarCentres.y)').replace('externalLabialCollarCentres.zw','vec2(externalLabialCollarCentres.z,externalLabialCollarCentres.w)'));
function oracle(points,source=points,noseFloor=-.42){
 const T=points.map(p=>v2(...p)),S=source.map(p=>v2(...p));
 const collar=certifyExternalLabialCollar(points.flat(),source.flat()),centres=v4(...collar.targetCentre,...collar.sourceCentre),translation={x:collar.shift[0],y:collar.shift[1],z:collar.translation?1:0};
 const correspondence=(x,k,ch,data=S)=>address(T,(j,c)=>c===0?data[j].x:data[j].y,true,v2,Math.abs,clamp,mix,monotoneSlope,endSlope,hermite,x,k,ch);
 const segment=(x,k,ch,data=S)=>ch===1&&data===S?nativeOrdinate(S,true,v2,Math.abs,clamp,mix,monotoneSlope,endSlope,hermite,correspondence(x,k,0),k):correspondence(x,k,ch,data);
 const curve=(k,t)=>{const x=T[k].x+(T[(k+1)%20].x-T[k].x)*t;return v2(x,segment(x,k,1,T));};
 const branch=(x,top)=>{
  let edge=null;
  for(let k=0;k<20;k++){const a=T[k].x,b=T[(k+1)%20].x;if(x<Math.min(a,b)||x>Math.max(a,b)||Math.abs(b-a)<=1e-7)continue;const y=segment(x,k,1,T);if(!edge||(top?y<edge.z:y>edge.z))edge=v4(segment(x,k,0),segment(x,k,1),y,0);}
  if(edge)return edge;
  const right=x>Math.max(...T.map(p=>p.x));const k=T.reduce((best,p,i)=>(right?p.x>T[best].x:p.x<T[best].x)?i:best,0);
  return v4(x+S[k].x-T[k].x,S[k].y,T[k].y,0);
 };
 const release=(p,donor,targetCentre,sourceCentre)=>releaseAboveLip(S,noseFloor,v2,max,min,clamp,mix,smoothstep,p,donor,targetCentre,sourceCentre);
 return{curve,segment,branch,inverse:p=>inverse(T,(a,b)=>a.x*b.y-a.y*b.x,(t,k,source)=>{const x=T[k].x+(T[(k+1)%20].x-T[k].x)*t;return source?v2(segment(x,k,0),segment(x,k,1)):curve(k,t);},v2,centres,translation,release,v2(...p))};
}
const fixture=angle=>Array.from({length:20},(_,k)=>{const t=Math.PI+k*Math.PI/10,x=.55*Math.cos(t),y=.23*Math.sin(t);return[x*Math.cos(angle)-y*Math.sin(angle),x*Math.sin(angle)+y*Math.cos(angle)];});
function distance(a,b){return Math.hypot(a.x-b.x,a.y-b.y);}

test('upper-corner release requires outward travel and clearance above the whole source interval',()=>{
 const source=fixture(0).map(p=>v2(...p));
 const ordinate=(x,k)=>nativeOrdinate(source,true,v2,Math.abs,clamp,mix,monotoneSlope,endSlope,hermite,x,k);
 const p=v2(.54,-.13),donor=v2(.47,-.13);
 const sample=(query,old,margin=.06,opening=.6,distance=.06)=>releaseUpperCorner(source,ordinate,opening,v2,Math.abs,Math.sign,max,min,mix,smoothstep,query,old,margin,distance);
 const moved=sample(p,donor);
 assert(moved.x>donor.x&&moved.x<=p.x);
 assert.equal(moved.y,donor.y);
 const unsafe=v2(donor.x,-.02);
 assert.deepEqual(sample(p,unsafe),unsafe);
 assert.deepEqual(sample(v2(.46,p.y),donor),donor);
 assert.deepEqual(sample(p,donor,0),donor);
 assert.deepEqual(sample(p,donor,.06,.02),donor);
 assert.deepEqual(sample(p,donor,.06,.6,.19),donor);
});

test('upper clearance expands skin depth on the stretched side and preserves contact and orientation',()=>{
 const source=fixture(0).map(p=>v2(...p)),target=source.map(p=>v2(p.x>0?p.x*1.06:p.x,p.y));
 const parameters=shaderSkinParameters(target,source);
 const ordinate=(x,k)=>nativeOrdinate(source,true,v2,Math.abs,clamp,mix,monotoneSlope,endSlope,hermite,x,k);
 const sample=(query,old,margin=.06,opening=.6,distance=.06)=>releaseSkinClearance(parameters,source,ordinate,opening,Math.trunc,v2,Math.abs,max,min,smoothstep,query,old,margin,distance);
 const p=v2(.55,-.13),donor=v2(.55,-.06);
 assert.equal(sample(p,donor).x,donor.x);
 assert(sample(p,donor).y<donor.y);
 assert.deepEqual(sample(v2(-p.x,p.y),v2(-donor.x,donor.y)),v2(-donor.x,donor.y));
 assert(sample(p,donor,0).y<donor.y);
 assert(sample(p,donor,-.012).y<donor.y);
 assert.deepEqual(sample(p,donor,-.036),donor);
 assert.deepEqual(sample(p,donor,.06,.02),donor);
 assert.deepEqual(sample(p,donor,.06,.6,.19),donor);
 assert(sample(p,v2(.55,.01),0).y<0);
 assert.deepEqual(sample(p,v2(.55,.05),0),v2(.55,.05));
 assert.deepEqual(sample(p,v2(.55,-.20)),v2(.55,-.20));
 for(const margin of [-.028,-.018,-.003,0,.008,.016,.035,.065]){
  let previous=Infinity;
  for(let depth=-.048;depth<.19;depth+=.001){
   const moved=sample(p,v2(.55,-depth),margin);
   assert(moved.y<previous);
   previous=moved.y;
  }
 }
});

test('lateral release preserves the lip tip and only samples farther into exterior skin',()=>{
 const source=fixture(0).map(p=>v2(...p)),target=source.map(p=>v2(p.x*1.06,p.y));
 const parameters=shaderSkinParameters(target,source);
 const sample=(query,old,opening=.6,distance=.06)=>releaseLateralSkin(parameters,source,opening,Math.trunc,v2,Math.abs,smoothstep,query,old,v2(0),distance);
 for(const side of [-1,1]){
  const p=v2(side*.60,0),donor=v2(side*.57,0);
  const moved=sample(p,donor);
  assert(side*moved.x>side*donor.x);
  assert.equal(moved.y,donor.y);
  assert.deepEqual(sample(v2(side*.56,0),donor),donor);
  assert.deepEqual(sample(p,donor,.6,0),donor);
  const onRay=v2(side*.54,-.067),radial=sample(p,onRay);
  assert(side*radial.x>side*onRay.x&&radial.y<onRay.y);
  assert(Math.abs(radial.y/radial.x-onRay.y/onRay.x)<1e-12);
  assert.deepEqual(sample(v2(p.x,.14),donor),donor);
  assert.deepEqual(sample(p,donor,.02),donor);
  let previous=0;
  for(let x=.50;x<=.68;x+=.001){
   const moved=sample(p,v2(side*x,-.11));
   assert(side*moved.x>previous);
   previous=side*moved.x;
  }
 }
 // A corner can travel vertically while its lateral silhouette is stable.
 const lifted=source.map(p=>v2(p.x,p.y-.035));
 const gates=shaderSkinParameters(lifted,source)[1];
 assert(gates.x>.8&&gates.y>.8);
 const receding=lifted.map(p=>v2(p.x*.92,p.y));
 const protectedGates=shaderSkinParameters(receding,source)[1];
 assert.equal(protectedGates.x,0);
 assert.equal(protectedGates.y,0);
});

test('actual exterior shader is identity on skin above/below corners and reversed-X hinges',()=>{
 for(const angle of [0,.58,-.63]){
  const points=fixture(angle),q=oracle(points),shift=[.03,-.04],moved=oracle(points,points.map(p=>p.map((v,i)=>v+shift[i])));
  for(const[x,y]of [[-.7,-.35],[-.7,.35],[.7,-.35],[.7,.35],[0,-.5],[0,.5],[-.58,0],[.58,0]]){
   assert.ok(distance(q.inverse([x,y]),v2(x,y))<1e-5);
   if(y>=0)assert.ok(distance(moved.inverse([x,y]),v2(x+shift[0],y+shift[1]))<1e-5);
  }
 }
});

test('upper skin reaches identity at the nose support and never crosses the source lip',()=>{
 const target=fixture(0),source=target.map(([x,y])=>[x+.03,y-.04]);
 const q=oracle(target,source),upper=Math.min(...source.map(p=>p[1]));
 assert.deepEqual(q.inverse([0,-.32]),v2(0,-.32));
 const bridge=q.inverse([0,-.30]);
 assert.ok(bridge.x>0&&bridge.x<.03&&bridge.y<-.30&&bridge.y>-.34);
 for(let y=-.40;y<upper;y+=.001)assert.ok(q.inverse([0,y]).y<upper);
 assert.ok(distance(q.inverse([0,-.230001]),v2(.03,-.270001))<1e-8);
});

test('actual exterior shader preserves every observed C1 donor at the boundary',()=>{
 const points=fixture(0);points[0]=[-.54,0];
 const source=points.map((p,k)=>[p[0]+.02*Math.cos(k*Math.PI/10),p[1]+.035*Math.cos(k*Math.PI/10)]);
 const q=oracle(points,source);
 for(let k=0;k<20;k++)for(const t of [.001,.13,.47,.83,.999]){
  const p=q.curve(k,t),top=Math.abs(q.branch(p.x,true).z-p.y)<1e-9;if(!top&&Math.abs(q.branch(p.x,false).z-p.y)>1e-9)continue;const b=q.branch(p.x,top);
  const out=q.inverse([p.x,p.y+(top?-1:1)*1e-8]);
  assert.ok(distance(out,v2(b.x,b.y))<2e-5,'outside must meet the exact vermilion donor');
 }
 let previous=q.inverse([-.65,-.08]);
 for(let y=-.0799;y<=.08;y+=.0001){const current=q.inverse([-.65,y]);assert.ok(distance(current,previous)<.00015);previous=current;}
});

const captures=[{"name":"left-neutral","source":[-0.505439281463623,-0.01838104799389839,-0.4934089481830597,-0.06701435893774033,-0.46540936827659607,-0.12684102356433868,-0.3944517970085144,-0.20844508707523346,-0.2629799544811249,-0.27715763449668884,-0.11616170406341553,-0.2279576063156128,0.048105377703905106,-0.2622225880622864,0.23238883912563324,-0.19314922392368317,0.35107213258743286,-0.1185680702328682,0.43326514959335327,-0.04351232200860977,0.49333223700523376,0.027788212522864342,0.42855796217918396,0.11038419604301453,0.34083235263824463,0.20725063979625702,0.2116204798221588,0.3643820285797119,0.04370275139808655,0.4944530725479126,-0.12828843295574188,0.5131688714027405,-0.2708168625831604,0.4797171354293823,-0.3753680884838104,0.35220202803611755,-0.4538012444972992,0.15557298064231873,-0.4843890964984894,0.06398724764585495],"target":[-0.4384150505065918,-0.052693650126457214,-0.46468430757522583,-0.14461101591587067,-0.45191943645477295,-0.21952614188194275,-0.39673173427581787,-0.2959556579589844,-0.2808000445365906,-0.34757760167121887,-0.13651251792907715,-0.3108995854854584,0.04754148796200752,-0.32715117931365967,0.2601693272590637,-0.23183131217956543,0.4172772467136383,-0.12256317585706711,0.5450347065925598,-0.06833383440971375,0.6244549751281738,0.011279757134616375,0.571712851524353,0.12268296629190445,0.4793616533279419,0.19494448602199554,0.3349689841270447,0.3597729802131653,0.15007704496383667,0.46073442697525024,-0.05561536177992821,0.474384069442749,-0.21460556983947754,0.41607120633125305,-0.32698696851730347,0.3054744303226471,-0.3905165493488312,0.1837090700864792,-0.41924339532852173,0.06669332832098007]},{"name":"right-f","source":[-0.5143733024597168,-0.01673879474401474,-0.4370151460170746,-0.05717947706580162,-0.3475082814693451,-0.10537614673376083,-0.2185290902853012,-0.16943247616291046,-0.03397178649902344,-0.22752942144870758,0.12549909949302673,-0.1805460900068283,0.27259960770606995,-0.21506591141223907,0.3887021541595459,-0.15559138357639313,0.4493918716907501,-0.09430419653654099,0.474842369556427,-0.03362046927213669,0.48545581102371216,0.02463996782898903,0.44081607460975647,0.09438501298427582,0.3896477520465851,0.16876019537448883,0.32023683190345764,0.2796449363231659,0.20331427454948425,0.3836406469345093,0.05650031566619873,0.40125203132629395,-0.10236473381519318,0.3744971454143524,-0.24770644307136536,0.2715413570404053,-0.38144463300704956,0.13388851284980774,-0.4578229784965515,0.058133263140916824],"target":[-0.5410429239273071,-0.039816323667764664,-0.45960086584091187,-0.10126731544733047,-0.3433615267276764,-0.14954723417758942,-0.19196093082427979,-0.22971893846988678,0.022658850997686386,-0.3021343946456909,0.20056580007076263,-0.26190969347953796,0.35003381967544556,-0.2881265878677368,0.46734142303466797,-0.22718076407909393,0.5323674082756042,-0.148945614695549,0.558243453502655,-0.07943737506866455,0.5559768080711365,-0.011360717006027699,0.5272287726402283,0.07246523350477219,0.47999265789985657,0.16710692644119263,0.39603883028030396,0.2749558389186859,0.27243807911872864,0.32374340295791626,0.1105397567152977,0.3593544661998749,-0.08097504079341888,0.34119880199432373,-0.2515096366405487,0.2631033658981323,-0.38813692331314087,0.13944725692272186,-0.4804687798023224,0.05504361912608147]}];

function inside(p,points){
 let value=false;
 for(let i=0;i<points.length;i++){const a=points[i],b=points[(i+1)%points.length];if((a[1]>p.y)!==(b[1]>p.y)&&p.x<(b[0]-a[0])*(p.y-a[1])/(b[1]-a[1])+a[0])value=!value;}
 return value;
}
test('both captured silhouette turnovers transport exterior rays outside the source',()=>{
 for(const capture of captures){
  const target=Array.from({length:20},(_,i)=>capture.target.slice(2*i,2*i+2)),source=Array.from({length:20},(_,i)=>capture.source.slice(2*i,2*i+2));
  certifyExternalLabialCollar(capture.target,capture.source);
  const q=oracle(target,source),sourceCubic=Array.from({length:20*64},(_,i)=>{const k=Math.floor(i/64),t=(i%64)/64,x=target[k][0]+(target[(k+1)%20][0]-target[k][0])*t;return[q.segment(x,k,0),q.segment(x,k,1)];}),left=capture.name==='left-neutral',k=left?1:9,dx=left?-.005:.005,dy=left?.05:.06;
  const p=[target[k][0]+dx,target[k][1]+dy],old=v2(source[k][0]+dx,source[k][1]+dy);
  assert.equal(inside(v2(...p),target),false);assert.equal(inside(old,sourceCubic),true,'old displacement sampled photographed lip');
  assert.equal(inside(q.inverse(p),sourceCubic),false,'production cubic radial inverse must stay outside');
  // Sweep complete exterior rays, including the old upper/lower midpoint
  // transition and both sides of every angular wedge junction.
  const ct=[0,1].map(axis=>target.reduce((sum,v)=>sum+v[axis]/20,0));
  for(let angle=0;angle<Math.PI*2;angle+=.017){
   const p=[ct[0]+Math.cos(angle),ct[1]+Math.sin(angle)];
   assert.equal(inside(q.inverse(p),sourceCubic),false);
  }
 }
});
test('C1 collar certification rejects a folded angular domain',()=>{
 const points=fixture(0),flat=points.flat();
 assert.doesNotThrow(()=>certifyExternalLabialCollar(flat,flat));
 points[2]=[.4,.4];
 assert.throws(()=>certifyExternalLabialCollar(points.flat(),flat),/fold/);
});


test('coupled boundary donor follows the native source C1 chart after a target turnover',()=>{
 for(const capture of captures){
  const target=Array.from({length:20},(_,i)=>capture.target.slice(2*i,2*i+2)),source=Array.from({length:20},(_,i)=>capture.source.slice(2*i,2*i+2)),q=oracle(target,source),S=source.map(p=>v2(...p));
  for(let k=0;k<20;k++)for(const t of [.13,.37,.54,.83]){
   const x=target[k][0]+(target[(k+1)%20][0]-target[k][0])*t,sx=q.segment(x,k,0);
   const trueY=address(S,(j,c)=>c===0?S[j].x:S[j].y,true,v2,Math.abs,clamp,mix,monotoneSlope,endSlope,hermite,sx,k,1);
   assert.ok(Math.abs(q.segment(x,k,1)-trueY)<1e-12);
  }
 }
});

// Captured left-wide geometry had a visible fold above the native upper lip.
test('upper skin bridge preserves orientation on the captured extreme yaw',()=>{
 const target=[
  [-0.467377245426178,0.037575095891952515],
  [-0.4677276611328125,-0.0304659903049469],
  [-0.45182308554649353,-0.08513710647821426],
  [-0.39950743317604065,-0.1342805176973343],
  [-0.3015744686126709,-0.15660764276981354],
  [-0.17563508450984955,-0.12472797930240631],
  [-0.012902515940368176,-0.1449485570192337],
  [0.18015894293785095,-0.08705123513936996],
  [0.32787391543388367,-0.020340925082564354],
  [0.4463268220424652,0.029097823426127434],
  [0.5265222787857056,0.08452153950929642],
  [0.4646879732608795,0.19126856327056885],
  [0.3630247712135315,0.29608920216560364],
  [0.22289913892745972,0.4190542697906494],
  [0.05342601612210274,0.49341434240341187],
  [-0.1335424780845642,0.5012529492378235],
  [-0.27030399441719055,0.4531877040863037],
  [-0.36394521594047546,0.3631986379623413],
  [-0.4153951108455658,0.2587476074695587],
  [-0.4366576671600342,0.14375457167625427],
 ];
 const source=[
  [-0.497672975063324,0.018830807879567146],
  [-0.48337268829345703,-0.018895521759986877],
  [-0.45065179467201233,-0.06370074301958084],
  [-0.378762811422348,-0.12664562463760376],
  [-0.2534981369972229,-0.17304213345050812],
  [-0.10593864321708679,-0.1333349496126175],
  [0.05534762144088745,-0.17425468564033508],
  [0.2494274228811264,-0.14247047901153564],
  [0.37098050117492676,-0.09236245602369308],
  [0.45265164971351624,-0.0354432612657547],
  [0.5127106308937073,0.02376701682806015],
  [0.4471970200538635,0.11347753554582596],
  [0.3528191149234772,0.21518419682979584],
  [0.22681038081645966,0.36149299144744873],
  [0.06569056957960129,0.48198890686035156],
  [-0.09357792139053345,0.5046101212501526],
  [-0.21455159783363342,0.4816570580005646],
  [-0.3180082440376282,0.37581518292427063],
  [-0.41596055030822754,0.1975410431623459],
  [-0.4655883312225342,0.10118819773197174],
 ];
 const noseFloor=-0.4262261225384896,support=noseFloor+.10,upper=Math.min(...source.map(p=>p[1]));
 const q=oracle(target,source,noseFloor),step=.001;
 const orientation=(x,y)=>{
  const left=q.inverse([x-step,y]),right=q.inverse([x+step,y]);
  const top=q.inverse([x,y-step]),bottom=q.inverse([x,y+step]);
  return (right.x-left.x)*(bottom.y-top.y)-(right.y-left.y)*(bottom.x-top.x);
 };
 for(let x=-.47;x<.49;x+=.02){
  assert.ok(distance(q.inverse([x,support]),v2(x,support))<1e-10);
  for(let y=support+.004;y<upper-.004;y+=.006){
   assert.ok(orientation(x,y)>0,`upper skin reverses orientation at ${x}, ${y}`);
   assert.ok(q.inverse([x,y]).y<upper,'release must sample above the photographed lip');
  }
 }
 // These cheek pixels sampled the hair when the target ray was evaluated
 // at the more superior donor ordinate instead of using the query X.
 for(const [x,y]of [[.518,-.084],[.559,-.082],[.608,-.089],[.558,-.050]]){
  const donor=q.inverse([x,y]);
  assert.ok(Math.abs(donor.x-x)<.08,'upper release must keep the donor on the cheek');
  assert.ok(donor.y<upper&&orientation(x,y)>0);
 }
});
