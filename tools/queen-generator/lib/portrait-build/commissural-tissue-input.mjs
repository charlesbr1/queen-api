import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {fileRecord,readJson,sha,canonical} from '../photo-pipeline/lib/files.mjs';
import {validateCommissuralTissue,COMMISSURAL_TISSUE_KIND,COMMISSURAL_TISSUE_FULL_KIND,COMMISSURAL_TISSUE_COLOUR,COMMISSURAL_TISSUE_DERIVED_COLOUR} from '../../../../packages/queen-client/src/head/stable-appearance/observed-commissural-tissue.mjs';
const need=(condition,message)=>{if(!condition)throw new Error(message);};
const exact=(value,keys)=>need(value&&Object.keys(value).sort().join(',')===keys.slice().sort().join(','),'Unknown or missing commissural input field');

/** An explicit optional source input. The candidate preparation alone cannot
 * admit itself: an independent source review must bind its immutable bytes.
 * This admission says nothing about transport, runtime appearance or diction.
 */
export async function readCommissuralTissueInput(inputPath,{bank,catalogRecord,replayPhotometry}){
 const records=[];
 async function checked(record){const actual=await fileRecord(record.path,{expected:record});records.push(actual);return actual;}
 async function json(record){const actual=await checked(record);return (await readJson(actual.path,{expected:actual})).value;}
 const inputRecord=await fileRecord(inputPath);records.push(inputRecord);
 const input=(await readJson(inputRecord.path,{expected:inputRecord})).value;
 exact(input,['kind','preparation','sourceReview','preparationHelper']);
 need(input.kind==='observed-commissural-tissue-input-v1','Explicit acquired commissural source input required');
 need(input.preparationHelper.path===fileURLToPath(new URL('./python/commissural_tissue.py',import.meta.url)),'Common commissural preparer provenance required');
 await checked(input.preparationHelper);
 const prep=await json(input.preparation),review=await json(input.sourceReview);
 const derived=prep.colour===COMMISSURAL_TISSUE_DERIVED_COLOUR;
 const full=prep.kind==='observed-commissural-tissue-preparation-v2',textureCount=full?23:15;
 need((full||prep.kind==='observed-commissural-tissue-preparation-v1')&&prep.baseRgbSha256===bank.referenceRgbSha256,'Commissural source belongs to another portrait');
 need(review.kind==='observed-native-commissural-tissue-source-review-v1'
  &&canonical(review.preparation)===canonical(input.preparation)
  &&review.sourceRegionsReviewed===true&&review.oralInteriorIncluded===false
  &&review.sourceColourChanged===derived&&review.weightsRenormalized===false&&review.sourceOnly===true,
  'Bound independent commissural source review required');
 need((derived||prep.colour===COMMISSURAL_TISSUE_COLOUR)&&prep.alpha==='complement-reviewed-native-opening-coverage-v1'
  &&prep.sourceColourChanged===derived&&prep.weightsRenormalized===false&&prep.closedNodesHaveMaterial===full
  &&prep.patchSize===128&&prep.rgbaBytes===textureCount*256*256*4,'Unsupported exterior tissue preparation policy');
 need(catalogRecord&&prep.catalog.path===catalogRecord.path&&prep.catalog.sha256===catalogRecord.sha256&&prep.catalog.bytes===catalogRecord.bytes,'Commissural material must use the same native labial catalog');
 const catalog=await json(prep.catalog),coordinate=await json(prep.coordinateFrame);
 need(catalog.baseRgbSha256===bank.referenceRgbSha256&&coordinate.referenceRgb?.sha256===bank.referenceRgbSha256,'Commissural coordinate/source reference differs');
 await checked(coordinate.referenceRgb);
 if(derived){
  need(typeof replayPhotometry==='function','Derived exterior RGB requires confined native pixel replay');
  exact(prep.photometry,['input','calibration','review']);
  const spec=await json(prep.photometry.input);exact(spec,['kind','calibration','review']);
  need(spec.kind==='queen.commissural-photometry-input.v1'&&canonical(spec.calibration)===canonical(prep.photometry.calibration)&&canonical(spec.review)===canonical(prep.photometry.review),'Exterior photometry provenance differs');
  const calibration=await json(spec.calibration),parameterReview=await json(spec.review);
  need(calibration.kind==='queen.commissural-photometry-calibration.v1'&&calibration.baseRgbSha256===bank.referenceRgbSha256&&calibration.space==='linear-srgb'&&JSON.stringify(calibration.bias)==='[0,0,0]','Exterior linear calibration differs');
  need(parameterReview.kind==='queen.commissural-photometry-review.v1'&&canonical(parameterReview.calibration)===canonical(spec.calibration)&&parameterReview.skinWindowsReviewed===true&&parameterReview.parametersReviewed===true&&parameterReview.sourceOnly===true&&parameterReview.productionAccepted===false,'Independent exterior parameter review required');
  await checked(calibration.referenceNative);
  const reference=catalog.observations.find(e=>e.view===0&&e.width===0&&e.opening===0);
  need(reference?.sourceRgbSha256===bank.referenceRgbSha256,'Closed approved base observation required for exterior photometry');
  const referenceTrace=await json(reference.trace);
  need(canonical(referenceTrace.native)===canonical(calibration.referenceNative),'Exterior photometry reference must be the approved base photograph');
  need(Array.isArray(calibration.cases)&&calibration.cases.length>0&&calibration.cases.length<=60,'Bounded exterior correction cases required');
  const seen=new Set();
  for(const c of calibration.cases){
   const key=c.node+':'+c.side,row=prep.rows.find(r=>r.node===c.node);
   need(Number.isSafeInteger(c.node)&&row&&[0,1].includes(c.side)&&!seen.has(key)&&Array.isArray(c.gains)&&c.gains.length===3&&c.gains.every(g=>typeof g==='number'&&Number.isFinite(g)&&g>=1/16&&g<=16)&&canonical(c.native)===canonical(row.native),'Exterior gain/source binding differs');
   seen.add(key);await checked(c.native);await checked(c.measurement);
  }
 }else need(!prep.photometry,'Undeclared exterior source photometry');
 need(Array.isArray(prep.rows)&&prep.rows.length===(full?45:30)&&Array.isArray(prep.images)&&prep.images.length===textureCount,'Complete declared exterior material required');
 const nodes=bank.anchors.flatMap(a=>a.nodes),expected=nodes.map((n,i)=>full||n.opening>0?i:null).filter(i=>i!==null);
 for(const [index,row]of prep.rows.entries()){
  need(row.index===index&&row.node===expected[index]&&row.sourceRgbSha256===nodes[row.node].sourceRgbSha256,'Commissural prepared node differs from measured bank');
  const entry=catalog.observations.find(e=>e.view===row.view&&e.width===row.width&&e.opening===row.opening);
  need(entry&&entry.sourceRgbSha256===row.sourceRgbSha256,'Commissural observation absent from measured catalog');
  for(const key of ['trace','review','normalization','measurement']){
   need(canonical(row[key])===canonical(entry[key]),'Commissural source binding differs: '+key);
   await checked(row[key]);
  }
  const trace=(await readJson(row.trace.path,{expected:row.trace})).value;
  need(canonical(trace.native)===canonical(row.native),'Commissural native differs from reviewed trace');
  await checked(row.native);
  need(Array.isArray(row.patches)&&row.patches.length===2,'Both observed commissures required');
  for(const [side,p]of row.patches.entries()){
   need(p.side===side,'Ordered commissural sides required');
   await checked(p.nativeCrop);await checked(p.prepared);
  }
 }
 const images=[];
 for(const [index,image]of prep.images.entries()){
  need(image.index===index&&JSON.stringify(image.size)==='[256,256]','Bounded packed commissural image required');
  await checked(image.png);const record=await checked(image.image);
  images.push({textureId:index,size:[256,256],image:new Uint8Array(await fs.readFile(record.path))});
 }
 if(derived){
  await replayPhotometry(input.preparation);
  // Recheck the exact admitted sources after the confined replay.
  for(const r of records)await fileRecord(r.path,{expected:r});
 }
 const descriptor={kind:full?COMMISSURAL_TISSUE_FULL_KIND:COMMISSURAL_TISSUE_KIND,baseRgbSha256:prep.baseRgbSha256,
  evidenceSha256:sha(Buffer.from(canonical({input:inputRecord,records}))),colour:prep.colour,alpha:prep.alpha,encoding:'webp-straight-rgba8',
  patchSize:prep.patchSize,bounds:prep.bounds,blend:prep.blend,
  textures:prep.images.map(i=>({size:i.size,imageSha256:i.image.sha256})),
  observations:prep.rows.map(r=>({node:r.node,sourceRgbSha256:r.sourceRgbSha256}))};
 validateCommissuralTissue(descriptor,bank);
 return {descriptor,images,evidence:{input:inputRecord,records,sourceOnly:true,runtimeAccepted:false}};
}
