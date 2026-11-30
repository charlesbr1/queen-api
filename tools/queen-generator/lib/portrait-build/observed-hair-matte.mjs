import {fileRecord,readJson} from '../photo-pipeline/lib/files.mjs';

const finite=(n,min,max)=>Number.isFinite(n)&&n>=min&&n<=max;
const pair=(v,min,max)=>Array.isArray(v)&&v.length===2&&v.every(n=>finite(n,min,max))&&v[0]<v[1];
const requireValid=(condition,message)=>{if(!condition)throw Error(message);};

export async function readObservedHairMatte(file){
 const {record,value}=await readJson(file);
 const {kind,labelsSha256,side,rows,frontDepthPx,rearThickness,rearInsetPx,support,references}=value;
 const angular=kind==='queen.observed-angular-hair-matte-v1';
 const pairedRows=angular?4:2;
 requireValid((angular||kind==='queen.observed-hair-matte-and-depth-v1')&&/^[a-f0-9]{64}$/.test(labelsSha256)&&
  ['image-left','image-right'].includes(side)&&(angular||finite(frontDepthPx,-90,90))&&finite(rearThickness,.05,1)&&
  pair(rearInsetPx,0,64)&&Array.isArray(rows)&&rows.length>=4&&rows.length<=96&&rows.every((row,i)=>
   Array.isArray(row)&&row.length===pairedRows&&finite(row[0],0,767)&&row.slice(1).every(x=>finite(x,0,420))&&
   (!i||row[0]>rows[i-1][0])),
 'Invalid observed hair matte and depth');
 const windows=angular?['frontMatte','rearDepth','rearTip']:['frontMatte','rearMatte','frontDepth','rearDepth','rearTip'];
 requireValid(windows.every(name=>Array.isArray(support?.[name])&&support[name].length===(name==='rearTip'?2:3)&&
  support[name].every(range=>pair(range,0,767)))&&(angular||pair(support?.frontDepthExterior,0,420)),
 'Invalid observed hair support');
 if(angular){
  requireValid((value.yawSign===1||value.yawSign===-1)&&Array.isArray(value.curve)&&value.curve.length===2&&
   value.curve.every(x=>finite(x,.2,1))&&finite(value.tipClearance,0,.65),'Invalid angular hair matte transition');
 }
 const records=[record],poses=[],roles=new Set();
 requireValid(Array.isArray(references)&&references.length>=3&&references.length<=12,'Measured bilateral and intermediate hair references required');
 for(const {role,ids,render,reference,measurement} of references){
  requireValid(['left','right','left-intermediate','right-intermediate','neutral'].includes(role)&&!roles.has(role)&&
   Array.isArray(ids)&&ids.length===2&&ids[0]!==ids[1], 'Invalid hair reference pose role');
  roles.add(role);
  const [source,target,pose]=await Promise.all([fileRecord(reference.path,{expected:reference}),
   fileRecord(render.path,{expected:render}),readJson(measurement.path,{expected:measurement})]);
  const [a,b]=ids.map(id=>pose.value.rows?.find(r=>r.id===id));
  const delta=Object.fromEntries(['yaw','pitch','roll'].map(axis=>[axis,Math.abs(a?.angles?.[axis]-b?.angles?.[axis])]));
  requireValid(pose.value.schema==='queen.native-pose.measurements.v1'&&pose.value.sourceRgbEdited===false&&
   a?.faces===1&&b?.faces===1&&a.imageSha256===target.sha256&&b.imageSha256===source.sha256&&
   Object.values(delta).every(d=>d<=2), 'Hair reference differs from the target by more than two degrees');
  records.push(source,target,pose.record);
  poses.push({role,deltaDegrees:delta,render:target,reference:source,measurement:pose.record});
 }
 requireValid(roles.has('left')&&roles.has('right')&&(roles.has('left-intermediate')||roles.has('right-intermediate')),
 'Extreme and intermediate hair reference poses required');
 return {value,record,records,poses};
}
