import {fileRecord,readJson,sha,canonical} from '../photo-pipeline/lib/files.mjs';
import {UPPER_ARCADE_PROJECTION_KIND,ARCADE_CONTEXT_PROJECTION_KIND,validateUpperArcadeProjection,compileUpperArcadeProjection} from '../../../../packages/queen-client/src/head/stable-appearance/upper-arcade-material.mjs';
const need=(p,m)=>{if(!p)throw new Error(m);};
/** Bind the explicit projection policy to the existing reviewed scene. The
 * author supplies no fit coefficients, texture replacements or opacity values.
 * Same-native context is derived from exact photograph AND coordinate evidence. */
export async function readUpperArcadeProjectionInput(inputPath,{preparation,preparationRecord}){
 const records=[];
 async function checked(record){const actual=await fileRecord(record.path,{expected:record});records.push(actual);return actual;}
 async function json(record){const actual=await checked(record);return(await readJson(actual.path,{expected:actual})).value;}
 const inputRecord=await fileRecord(inputPath);records.push(inputRecord);
 const input=(await readJson(inputRecord.path,{expected:inputRecord})).value;
 const lowerContext=input?.kind==='observed-global-upper-arcade-projection-input-v2';
 need(input&&Object.keys(input).sort().join(',')==='kind,preparation'&&(lowerContext||input.kind==='observed-global-upper-arcade-projection-input-v1'),'Explicit upper-arcade projection input required');
 need(preparation&&preparationRecord&&canonical(input.preparation)===canonical(preparationRecord),'Upper projection must bind the actual oral preparation');
 await checked(input.preparation);
 const evidence=await json(preparation.evidence),scene=preparation.scene;
 need(evidence.kind==='native-photographic-oral-scene-preparation-evidence-v1'&&evidence.observations?.length===scene.observations.length,'Bound native observation evidence required');
 const by=new Map(scene.observations.map(o=>[o.id,o])),contextPairs=[],lowerContextPairs=[],rows=[];
 for(const view of scene.views){
  const owner=by.get(view.support?.upper),buccal=by.get(view.buccalObservation);
  need(owner?.wholeUpperArcade&&buccal?.role==='buccal','Every view requires its observed whole upper owner and buccal source');
  const ur=evidence.observations[owner.texture.imageRef],br=evidence.observations[buccal.texture.imageRef];
  need(ur.sha256===owner.evidenceSha256&&br.sha256===buccal.evidenceSha256,'Oral scene observation evidence differs');
  const a=await json(ur),b=await json(br);
  need(a.input?.id===owner.id&&b.input?.id===buccal.id&&a.wholeUpperArcade,'Evidence role differs from owner');
  need(a.sourceRGBExactlyUnchanged===true&&b.sourceRGBExactlyUnchanged===true&&a.maskAlphaNeverExceedsPhotographicAlpha===true&&b.maskAlphaNeverExceedsPhotographicAlpha===true,'Observed context cannot change source RGB or increase native alpha');
  const nativeA=await checked(a.input.native),nativeB=await checked(b.input.native);
  const same=nativeA.sha256===nativeB.sha256&&nativeA.bytes===nativeB.bytes&&canonical(a.sourceCanthalFrame)===canonical(b.sourceCanthalFrame)&&owner.sourceRgbSha256===buccal.sourceRgbSha256&&owner.generationSha256===buccal.generationSha256;
  if(same)contextPairs.push({upper:owner.id,buccal:buccal.id});
  rows.push({upper:owner.id,buccal:buccal.id,upperEvidence:ur,buccalEvidence:br,sameNativeContext:same});
  const lower=by.get(view.support?.lower);
  if(lowerContext&&lower){
   const lr=evidence.observations[lower.texture.imageRef];need(lr.sha256===lower.evidenceSha256,'Lower context evidence differs');
   const c=await json(lr);need(c.input?.id===lower.id&&c.sourceRGBExactlyUnchanged===true&&c.maskAlphaNeverExceedsPhotographicAlpha===true,'Lower context requires unchanged observed pixels');
   const nativeC=await checked(c.input.native);
   const sameLower=nativeC.sha256===nativeB.sha256&&nativeC.bytes===nativeB.bytes&&canonical(c.sourceCanthalFrame)===canonical(b.sourceCanthalFrame)&&lower.sourceRgbSha256===buccal.sourceRgbSha256&&lower.generationSha256===buccal.generationSha256;
   if(sameLower)lowerContextPairs.push({lower:lower.id,buccal:buccal.id});
   rows.push({lower:lower.id,buccal:buccal.id,lowerEvidence:lr,buccalEvidence:br,sameNativeContext:sameLower});
  }
 }
 const descriptor={kind:lowerContext?ARCADE_CONTEXT_PROJECTION_KIND:UPPER_ARCADE_PROJECTION_KIND,evidenceSha256:sha(Buffer.from(canonical({input:inputRecord,records,rows}))),contextPairs,...(lowerContext?{lowerContextPairs}:{})};
 validateUpperArcadeProjection(descriptor,scene);
 const compiled=compileUpperArcadeProjection({...scene,upperArcadeProjection:descriptor});
 return{descriptor,evidence:{input:inputRecord,records,rows,profiles:Object.fromEntries(compiled.profiles),sourceRGBChanged:false,sourceAlphaChanged:false,widthChanged:false,rigid3DProjection:false,individualDentalDeformation:false,visualAccepted:false}};
}
