import {fileRecord,readJson,canonical} from '../photo-pipeline/lib/files.mjs';
import {validateOralAnatomicalOwnership} from '../../../../packages/queen-client/src/head/stable-appearance/observed-oral-ownership.mjs';
import {primaryNativeIncisalBranch} from '../portrait-authoring/native-incisal-branch.mjs';
import {toFeaturePoint,fromFeaturePoint} from '../../../../packages/queen-client/src/head/nodal2d/local-features.mjs';
const need=(v,m)=>{if(!v)throw new Error(m);};
const same=(a,b)=>canonical(a)===canonical(b);
/** Admit reviewed anatomical roles, never an already rendered portrait or
 * author-supplied shader/opacity coefficients. Native photos stay unchanged. */
export async function readOralAnatomicalOwnershipInput(inputPath,{preparation,preparationRecord}){
 const records=[];
 const check=async r=>{const a=await fileRecord(r.path,{expected:r});records.push(a);return a;};
 const json=async r=>(await readJson((await check(r)).path,{expected:r})).value;
 const inputRecord=await fileRecord(inputPath);records.push(inputRecord);const input=(await readJson(inputPath,{expected:inputRecord})).value;
 need(input?.kind==='observed-oral-anatomical-ownership-input-v1'&&Object.keys(input).sort().join(',')==='kind,manifest,preparation,review','Explicit anatomical ownership input required');
 need(preparation&&preparationRecord&&same(input.preparation,preparationRecord),'Anatomical roles must bind the actual oral preparation');await check(input.preparation);
 const manifest=await json(input.manifest),review=await json(input.review);
 need(manifest.kind==='observed-oral-anatomical-ownership-source-manifest-v1'&&manifest.sourceOnly===true&&manifest.productionAccepted===false&&same(manifest.sourceScene,preparationRecord),'Bound anatomical source manifest required');
 need(review.kind==='observed-oral-anatomical-ownership-source-review-v1'&&review.sourceOnly===true&&review.sourceRolesReviewed===true&&review.productionAccepted===false&&same(review.manifest,input.manifest)&&same(review.sourceScene,preparationRecord),'Independent source-role review must bind this exact manifest');
 need(Array.isArray(manifest.evidence)&&manifest.evidence.length>0&&manifest.evidence.length<=128,'Bound source-role evidence required');for(const r of manifest.evidence)await check(r);
 const evidenceHashes=new Set(manifest.evidence.map(r=>r.sha256));
 let lowerLipRegistration;
 if(manifest.lowerLipRegistration){
  const r=await json(manifest.lowerLipRegistration);
  need(r.kind==='observed-incisal-to-wet-lip-source-v1'&&same(r.sourceScene,preparationRecord)&&
   r.rows?.length===10&&same(r.rows.map(q=>[q.pose,q.opening]),preparation.scene.views.flatMap(v=>v.lowerAttachmentSamples.map(s=>[v.pose,s.opening]))),
   'Lower lip registration differs from the acquired scene');
  await check(r.catalogue);await check(r.upperCatalogue);
  for(const row of r.rows)for(const source of [row.measurement,row.incisalEvidence,row.incisalReview,row.upperEvidence,row.geometry])await check(source);
  lowerLipRegistration={kind:'incisal-to-wet-lip-v1',samples:preparation.scene.views.map((_,i)=>r.rows.slice(i*2,i*2+2).map(q=>q.offset)),
   frontVisibleSpan:r.frontVisibleSpan,evidenceSha256:manifest.lowerLipRegistration.sha256};
  if(r.frontEnamel){
   const enamel=await json(r.frontEnamel);
   const front=r.rows.find(row=>row.pose.every(n=>n===0)&&row.opening===1);
   need(enamel.kind==='observed-lower-enamel-lateral-span-v1'&&same(enamel.native,front.native)&&
    same(enamel.measurement,front.measurement),'Lower enamel span must bind the frontal incisal observation');
   await check(enamel.native);
   lowerLipRegistration.frontEnamelSpan=enamel.chartAbscissae;
  }
  if(r.maximumWidthExposure){
   const rows=[];
   need(Array.isArray(r.maximumWidthExposure)&&r.maximumWidthExposure.length<=10,'Bounded maximum width dental observations required');
   async function checkedWidthExposure(row,opening){
    const {view,width,depth,fraction}=row;
    const viewPose=preparation.scene.views[view]?.pose;
    const approved=await json(row.approval);
    need(viewPose&&approved.cards&&Object.values(approved.cards).some(card=>same(card.evidence,row.geometry)&&same(card.native,row.native)),
     'Maximum width dental observation must bind an approved native contour');
    const contour=await json(row.geometry);
    const measured=(await json(row.measurement)).rows.find(source=>source.id===contour.role);
    need(same(contour.native,row.native)&&same(contour.poseEvidence,row.measurement)&&measured?.native.sha256===row.native.sha256&&
     measured.width===width&&measured.opening===opening&&[depth,fraction].every(Number.isFinite)&&
     ((depth===0&&fraction===0)===!contour.traces.lowerTeeth?.length),
     'Maximum width dental exposure disagrees with the native enamel contour');
    await check(row.native);
    return {depth,fraction};
   }
   for(const row of r.maximumWidthExposure){
    const {view,width,halfOpening}=row;
    const peak=await checkedWidthExposure(row,1);
    need(!halfOpening||halfOpening.view===view&&halfOpening.width===width,'Half opening must use the same width and view');
    rows.push({view,width,...peak,...(halfOpening?{halfOpening:await checkedWidthExposure(halfOpening,.5)}:{})});
   }
   lowerLipRegistration.maximumWidthExposure=rows;
  }
 }
 const descriptor={kind:'observed-oral-anatomical-ownership-v1',evidenceSha256:input.review.sha256,...manifest.roles};validateOralAnatomicalOwnership(descriptor,preparation.scene);
 for(const rows of Object.values(manifest.roles))for(const r of rows)need(evidenceHashes.has(r.evidenceSha256),'Anatomical role lacks its source evidence');
 const preparedEvidence=await json(preparation.evidence),by=new Map(preparation.scene.observations.map(o=>[o.id,o])),loaded=new Map();
 async function observation(id){
  if(loaded.has(id))return loaded.get(id);const o=by.get(id),r=preparedEvidence.observations[o.texture.imageRef];need(r.sha256===o.evidenceSha256,'Anatomical observation evidence differs');const e=await json(r),source=e.input??e;
  need(source.id===id,'Anatomical source observation differs');
  for(const key of['native','generation','normalization','measurement'])if(source[key])await check(source[key]);
  const value={o,e,source};loaded.set(id,value);return value;
 }
 for(const rows of Object.values(manifest.roles))for(const r of rows)await observation(r.observation);
 // A posterior enamel contour may return in x. A scalar ownership cut must
 // follow its primary incisal branch, never a sorted shortcut through tongue.
 // Replay source-bound native boundary evidence before admitting the role.
 for(const role of descriptor.lowerArcades){
  const boundaryRecord=manifest.evidence.find(r=>r.sha256===role.evidenceSha256);
  if(!boundaryRecord.path.endsWith('.json'))continue;
  const boundary=await json(boundaryRecord);
  if(boundary.kind!=='native-whole-lower-arcade-boundary-candidate-v1')continue;
  const region=await json(boundary.sourceMaterialRegion),measured=await json(boundary.incisalMeasurement);
  const {e,source}=await observation(role.observation);
  need(same(boundary.source,source.native)&&same(region.source,source.native)&&same(measured.native,source.native),'Incisal branch must bind its own native photograph');
  const extractedRegion=await json(source.admissibleRegion);
  need(same(extractedRegion.source,source.native),'Extracted lower mask must bind its own native photograph');
  // Provenance wrappers may differ, but the ownership branch must describe
  // exactly the anatomical geometry used to extract this material. Sharing
  // a photograph alone cannot authorize a second, different enamel outline.
  for(const key of ['coordinateConvention','plate','viewPose','polygon','incisalBoundaryNative']){
   need(Object.hasOwn(region,key)&&Object.hasOwn(extractedRegion,key)&&same(region[key],extractedRegion[key]),'Whole lower ownership differs from the extracted native region geometry: '+key);
  }
  need(same(measured.point,boundary.representativeDatum),'Incisal branch must retain the measured datum');
  const primary=primaryNativeIncisalBranch(region.incisalBoundaryNative,{probes:boundary.observedProbePoints,datum:boundary.representativeDatum});
  need(same(primary.points,boundary.upperBoundaryNative),'Whole lower ownership shortcuts the native primary incisal branch');
  const frame=await json(preparedEvidence.coordinateFrame),size=Array.isArray(measured.nativeSize)?measured.nativeSize[0]:measured.nativeSize;
  need(Number.isFinite(size)&&size>0,'Measured native image size required');
  const chart=primary.points.map(p=>toFeaturePoint(fromFeaturePoint(toFeaturePoint(p.map(n=>(n+.5)*768/size-.5),e.sourceCanthalFrame),frame.canthalFrame),frame.mouthFrame));
  need(same(chart,role.upperBoundary),'Whole lower ownership differs from the source-bound incisal branch chart');
  if(boundary.sourceCavityPartitionChanged===true){
   const view=preparation.scene.views.find(v=>v.support?.lower===role.observation),normal=by.get(view?.canonicalObservation);
   const paired=descriptor.cavityDomains.find(r=>r.observation===normal?.id);
   need(normal?.partition&&paired?.evidenceSha256===role.evidenceSha256,'Changed incisal branch requires its bound source cavity partition');
   const native=normal.partition.lower,lo=chart[0][0],hi=chart.at(-1)[0];
   const y=x=>{for(let i=1;i<native.length;i++)if(x<=native[i][0]){const a=native[i-1],b=native[i];return a[1]+(b[1]-a[1])*(x-a[0])/(b[0]-a[0]);}throw Error('Incisal branch leaves observed source cavity');};
   // Same endpoint continuation as oralLowerTissueCut: preserve the native
   // outer endpoints while meeting the measured incisal branch at each join.
   const continuation=(p,edge,end)=>[p[0],p[1]+(edge[1]-y(edge[0]))*Math.max(0,Math.min(1,(p[0]-end)/(edge[0]-end)))];
   const expected=[...native.filter(p=>p[0]<lo).map(p=>continuation(p,chart[0],native[0][0])),...chart,...native.filter(p=>p[0]>hi).map(p=>continuation(p,chart.at(-1),native.at(-1)[0]))];
   need(same(expected,paired.lowerBoundary),'Source cavity differs from its primary incisal ownership branch');
  }
 }
 for(const r of descriptor.softExclusions){
  const a=await observation(r.observation),b=await observation(r.softObservation);
  need(a.e.sourceRGBExactlyUnchanged===true&&b.e.sourceRGBExactlyUnchanged===true&&a.e.maskAlphaNeverExceedsPhotographicAlpha===true&&b.e.maskAlphaNeverExceedsPhotographicAlpha===true,'Soft ownership cannot change photographic RGB or increase alpha');
  for(const key of['native','generation','normalization'])need(a.source[key]&&b.source[key]&&same(a.source[key],b.source[key]),'Soft ownership requires identical native/generation/normalization evidence');
  need(same(a.e.sourceCanthalFrame,b.e.sourceCanthalFrame)&&same(a.e.sampling.bounds,b.e.sampling.bounds)&&same(a.o.texture.bounds,b.o.texture.bounds)&&a.o.texture.width===b.o.texture.width&&a.o.texture.height===b.o.texture.height,'Soft ownership requires identical observed coordinate and sampling domains');
 }
 return{descriptor,lowerLipRegistration,evidence:{input:inputRecord,manifest:input.manifest,review:input.review,records,sourceRGBChanged:false,sourceAlphaIncreased:false,openingOrDentalDatumChanged:false,sourceOnly:true,visualAccepted:false,productionAccepted:false}};
}
