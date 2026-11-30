import {decodeNodalMedia} from '../nodal2d/media.mjs';
import {hairRimRows,refineHairEdgeMaterial} from './hair-edge-material.mjs';
import {splitHairStrands} from './hair-strands.mjs';
import {prepareTerminalHairHermite} from './TerminalHairHermiteRenderer.mjs';
import {isPhotographicOralScene,validatePhotographicOralScene} from './photographic-oral-scene.mjs';
import {featureEyeSources,prepareEyeGazeMaterials} from './eye-gaze-material.mjs';
import {alphaChartRegion} from './makeup-texture.mjs';

/** Bind each observed oral photograph at its declared native chart size. */
function bindOralMedia(descriptor,media){
 if(!isPhotographicOralScene(descriptor))return [];
 validatePhotographicOralScene(descriptor);
 if(!Array.isArray(media)||media.length!==descriptor.observations.length)throw Error('Observed oral media count mismatch');
 for(const [index,entry] of media.entries()){
  const t=descriptor.observations[index].texture;
  if(entry?.textureId!==index||entry.size?.[0]!==t.width||entry.size?.[1]!==t.height||entry.regions)throw Error('Observed oral media binding mismatch');
 }
 return media;
}

export async function prepareOralScenePixels(descriptor,media,{signal}={}){
 if(!isPhotographicOralScene(descriptor))return null;
 const pixels=await decodeNodalMedia({manifest:{},media:bindOralMedia(descriptor,media)},{signal});
 return new Map(pixels.entries());
}

function samePhoto(a,b){
 return a===b||Boolean(a&&b&&a.image.length===b.image.length&&
  JSON.stringify(a.regions??null)===JSON.stringify(b.regions??null)&&
  (a.image===b.image||a.image.every((value,index)=>value===b.image[index])));
}

// Both rear photographs of Vesper's low bun retain a skin fringe around
// the ear cutout. The photographic ear is drawn by the front layer.
const rearEarFringePhotos = new Set([
 '677e0b0450f1c50095eae9f1b8af4369f3de063a8ce90b41574ded87871672f6',
 '70aa33a52e8a9bbfe98091039b62edf7ed2adaa7f78cece931314f91b41ada03',
]);
function trimRearEarFringe(pixels,width){
 // Read alpha toward the cutout before visiting those rows and columns.
 for(let y=491;y>=436;y--)for(let x=194;x<=243;x++){
  const i=(y*width+x)*4,alpha=pixels[i+3];
  if(!alpha)continue;
  const sideRim=x<=222&&y<=483&&pixels[i+7*4+3]<12;
  const lowerRim=x>=209&&y>=478&&pixels[i-5*width*4+3]<12;
  if(!sideRim&&!lowerRim)continue;
  const red=pixels[i]/alpha,warmth=(pixels[i]-pixels[i+1])/alpha;
  const skin=Math.max(0,Math.min(1,(red-.225)/.14,(warmth-.052)/.065));
  const edge=Math.min(1,(y-435)/5,(492-y)/5);
  const tip=lowerRim?Math.max(0,Math.min(1,(230-x)/7,(489-y)/6)):0;
  const keep=(1-skin*edge)*(1-.60*tip);
  for(let c=0;c<4;c++)pixels[i+c]=Math.round(pixels[i+c]*keep);
 }
}

/** CPU-only preparation. No canvas/context belonging to a visible portrait is touched. */
export async function prepareHeadMaterials(decoded,{shared,portraitRefinements,hairRelief,signal,precomputeEyes,separateEyeReflections}){
 const m=decoded.manifest,rim=decoded.hairVolume.rim.pixels,edgeDiagnostics=[];
 const [w,h]=m.size,rows=rim&&(portraitRefinements.hairEdges||hairRelief)?hairRimRows(rim,w,h):null;
 const groups=[decoded.hairAppearance,decoded.faceAppearance,decoded.hairVolume];
 const [neutral,closed]=decoded.rig.media,region=neutral.regions?.[0];
 const neutralIsFull=!neutral.regions||(neutral.regions.length===1&&region.source.join(',')===[0,0,w,h].join(',')&&region.destination.join(',')==='0,0');
 const reuseNeutral=neutralIsFull&&samePhoto({...neutral,regions:undefined},decoded.media[0]);
 // If the expression chart is separate, put it first so eye reconstruction
 // can still overlap the other bitmap decodes.
 const separateNeutral=precomputeEyes&&!reuseNeutral;
 const mainIndex=separateNeutral?1:0;
 const faceStart=mainIndex+1+(decoded.hairAppearance?.media.length??0),faceEnd=faceStart+(decoded.faceAppearance?.media.length??0);
 const rearEnd=faceEnd+(decoded.hairVolume?.media.length??0);
 const trimEarFringe=!decoded.hasObservedHead&&!decoded.observedHead;
 const sharedClosed=shared&&samePhoto(closed,shared.decoded.rig.media[1])?shared.materials.features[1]:null;
 const featureStart=rearEnd+(reuseNeutral||separateNeutral?0:1);
 let rawPhoto,preparedEyes;
 const photos=await decodeNodalMedia({manifest:{size:m.size},
  media:[...(separateNeutral?[neutral]:[]),decoded.media[0],...groups.flatMap(group=>group?.media??[]),
   ...(reuseNeutral||separateNeutral?[]:[neutral]),...(sharedClosed?[]:[closed])]},{signal,bitmapLimit:shared?3:2,
  compactRegions:index=>index===featureStart,
  transform(pixels,index){
   if(index===mainIndex&&reuseNeutral)rawPhoto=pixels;
   if(precomputeEyes&&index===0){
    const geometry=featureEyeSources(decoded.rig,{referenceIris:true,motionLandmarks:m.motionRig?.landmarks,
     nativeIris:m.nativeIris,nativeIrisRadii:m.nativeIrisRadii});
    // Frozen readers still consume the four-layer eye atlas.
    preparedEyes={...geometry,pixels,materials:prepareEyeGazeMaterials(pixels,w,h,geometry.sources,
     {separateReflections:separateEyeReflections===true})};
   }
   const rearView=m.hairVolume.views[index-faceEnd];
   if(trimEarFringe&&rearView&&rearEarFringePhotos.has(rearView.imageSha256))trimRearEarFringe(pixels,w);
   if(!portraitRefinements.hairEdges||!rim||index<mainIndex||index>=rearEnd||index>=faceStart&&index<faceEnd)return pixels;
   const result=refineHairEdgeMaterial(pixels,rim,w,h,rows,pixels!==rawPhoto);
   edgeDiagnostics[index]=result.diagnostics;
   return result.pixels;
  }});
 const photo=[photos[mainIndex]];
 let index=mainIndex+1;
 const [hair,face,rear]=groups.map(group=>group?group.media.map(()=>photos[index++]):null);
 let volume=rear;
 const volumeRegion=rear&&alphaChartRegion(rear,w,h);
 const caps=m.hairVolume?.terminalCaps??[];
 const terminalSites=volume&&caps.length?prepareTerminalHairHermite(volume[0],photo[0],decoded.geometry.reference,decoded.geometry.indices,caps,...m.size,!!m.hairVolume?.upperCapClosure):null;
 let strandDiagnostics=null;
 if(volume&&hairRelief&&rim){
  const originalAlpha=new Uint8Array(w*h);
  const layers=volume.map(p=>splitHairStrands(p,rim,w,h,rows,originalAlpha));
  strandDiagnostics=layers.map(l=>({...l.diagnostics,depthFraction:portraitRefinements.hairEdges?.80:.92}));
  volume=[...layers.map(l=>l.body),...layers.map(l=>l.strands)];
 }
 const features=[
  reuseNeutral?rawPhoto:separateNeutral?photos[0]:photos[rearEnd],
  sharedClosed??photos[featureStart],
 ];
 signal?.throwIfAborted();
 return {photo,hair,face,volume,volumeRegion,terminalSites,strandDiagnostics,features,edgeDiagnostics:edgeDiagnostics.filter(Boolean),preparedEyes};
}

export async function prepareMouthMaterials(decoded,signal){
 const bank=decoded.mouthBank;
 if(!bank)return {mouth:null,oralPixels:null,commissuralPixels:null};
 const descriptor=decoded.manifest.mouthBank;
 const chartSize=[256,256],atMouthSize=entry=>({...entry,chartSize});
 const tiles=bank.tiles.map(atMouthSize);
 const oral=bindOralMedia(descriptor.preparedMaterials,bank.oralMedia);
 const commissural=descriptor.commissuralTissue?bank.commissuralMedia.map(atMouthSize):[];
 // One canvas and four bitmap slots for all the small photos. The oral
 // observations no longer wait for the last lip tile to finish decoding.
 const end=tiles.length+oral.length;
 const pixels=await decodeNodalMedia({manifest:{},media:[...tiles,...oral,...commissural]},{signal,compactRegions:true});
 return {mouth:pixels.slice(0,tiles.length),
  oralPixels:oral.length?new Map(pixels.slice(tiles.length,end).entries()):null,
  commissuralPixels:commissural.length?pixels.slice(end):null};
}

export async function preparePortraitMaterials(decoded,options){
 const {shared,signal}=options;
 if(shared){
  const head=await prepareHeadMaterials(decoded,options),{mouth,oralPixels,commissuralPixels}=shared.materials;
  return {...head,mouth,oralPixels,commissuralPixels};
 }
 const [head,mouth]=await Promise.allSettled([prepareHeadMaterials(decoded,options),prepareMouthMaterials(decoded,signal)]);
 if(head.status==='rejected')throw head.reason;
 if(mouth.status==='rejected')throw mouth.reason;
 return {...head.value,...mouth.value};
}
