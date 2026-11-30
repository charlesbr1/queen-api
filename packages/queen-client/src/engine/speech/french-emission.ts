import { speechSampleTime } from "@cercle/queen-commons/internal/buddy/speech/speech-sample-time";
import type { QueensAlignedPhone, QueensWordAlignment } from "@cercle/queen-commons/internal/buddy/speech/word-alignment";
import { QUEENS_VISEME_CUE_STRIDE, type QueensVisemeCueTrack } from "../../buddy/speech/viseme-cue-track.js";

const FRAME=80; // 5 ms at 16 kHz.
const SHORT_EMISSION=640;
const ISOLATED_VOWEL=/^[aeɛəioɔuyøœɑ]$/u;
const STOP=/^[bp]$/u;

// Signed width, corner lift and central stretch are calibrated separately.
// Aperture, jaw and the two contact channels still come from the compiler.
export const FRENCH_EMISSION_LIP_SHAPES: Readonly<Partial<Record<string, {width:number;cornerY:number;stretchY:number}>>> = {
  e:{width:.40,cornerY:.52,stretchY:.16},
  i:{width:.48,cornerY:.34,stretchY:.025},
  ɛ:{width:.31,cornerY:.24,stretchY:.12},
  ə:{width:.035,cornerY:.07,stretchY:.045},
  a:{width:.045,cornerY:.08,stretchY:.10},
  o:{width:-.25,cornerY:.03,stretchY:.15},
  ɔ:{width:-.19,cornerY:.055,stretchY:.15},
  u:{width:-.36,cornerY:.015,stretchY:.19},
  y:{width:-.28,cornerY:.025,stretchY:.085},
  ø:{width:-.24,cornerY:.04,stretchY:.12},
  œ:{width:-.18,cornerY:.05,stretchY:.12},
  s:{width:.22,cornerY:.16,stretchY:.025},
  z:{width:.22,cornerY:.16,stretchY:.025},
  ʃ:{width:-.24,cornerY:.025,stretchY:.15},
  ʒ:{width:-.24,cornerY:.025,stretchY:.15},
  f:{width:.07,cornerY:.06,stretchY:.035},
  v:{width:.07,cornerY:.06,stretchY:.035},
};

/** Measure the voiced envelope connected to a short vowel's emission. */
function vowelSupport(pcm: Float32Array, phone: QueensAlignedPhone, left: number, right: number) {
  const first=Math.ceil(Math.max(left,phone.startSample-1760)/FRAME);
  const last=Math.floor(Math.min(right,phone.endSample+2160)/FRAME);
  const anchor=Math.floor((phone.startSample+phone.endSample)/(2*FRAME));
  if(anchor<first||anchor>=last)return null;

  const envelope=new Float32Array(last-first);
  let peak=0;
  for(let frame=first;frame<last;frame++){
    let sum=0;
    for(let at=frame*FRAME;at<(frame+1)*FRAME;at++)sum+=pcm[at]!**2;
    peak=Math.max(peak,envelope[frame-first]=Math.sqrt(sum/FRAME));
  }
  const threshold=Math.max(.002,.20*peak);
  if(envelope[anchor-first]!<threshold)return null;
  let start=anchor,end=anchor+1;
  while(start>first&&envelope[start-first-1]!>=threshold)start--;
  while(end<last&&envelope[end-first]!>=threshold)end++;
  if((end-start)*FRAME<800)return null;
  return {startSample:speechSampleTime(start*FRAME),endSample:speechSampleTime(end*FRAME)};
}

/** ZIPA emissions remain the exported timing. This copy is only for animation. */
interface StopRelease {
  readonly stop: QueensAlignedPhone;
  readonly voicing: number;
}

export function prepareFrenchSpeechArticulation(pcm: Float32Array, words: QueensWordAlignment, relevantEnd: number) {
  const releases: StopRelease[]=[];
  let changed=false;
  const visualWords=words.map((word,index)=>{
    const phones=word.phones;
    const vowel=phones?.at(-1);
    const previousPhone=phones?.at(-2);
    const afterStop=previousPhone!==undefined&&STOP.test(previousPhone.symbol);
    const isolated=phones?.length===1;
    if(!phones||!vowel||!ISOLATED_VOWEL.test(vowel.symbol)||
       vowel.endSample-vowel.startSample>SHORT_EMISSION)return word;

    const previous=words[index-1],next=words[index+1];
    // Require separation from other words before borrowing duration from
    // silence. For a stop + vowel, the measured consonant also bounds attack.
    if(previous&&isolated&&word.startSample-previous.endSample<1280)return word;
    if(next&&next.startSample-word.endSample<1280)return word;
    const left=previousPhone?.endSample??Math.round(((previous?.endSample??0)+word.startSample)/2);
    const right=next?Math.floor((word.endSample+next.startSample)/2):relevantEnd;
    const support=vowelSupport(pcm,vowel,left,Math.min(right,relevantEnd,pcm.length));
    if(!support||support.endSample<=word.endSample)return word;

    if(afterStop&&support.startSample-previousPhone.endSample<=1280){
      releases.push({stop:previousPhone,voicing:support.startSample});
    }
    const startSample=isolated||afterStop?speechSampleTime(Math.min(vowel.startSample,support.startSample)):vowel.startSample;
    changed=true;
    const visualVowel={...vowel,startSample,endSample:support.endSample};
    return {...word,startSample:isolated?visualVowel.startSample:word.startSample,
      endSample:visualVowel.endSample,phones:[...phones.slice(0,-1),visualVowel]};
  });
  return {words:changed?visualWords:words,releases};
}

/** Keep the measured /b p/ sealed. Complete reopening within 40 ms of voicing. */
export function refineStopReleases(track: QueensVisemeCueTrack, releases: readonly StopRelease[]) {
  if(!releases.length)return;
  let offset=0;
  for(const {stop,voicing} of releases){
    while(offset<track.length&&track[offset+3]!<=stop.endSample)offset+=QUEENS_VISEME_CUE_STRIDE;
    if(offset>=track.length)break;
    const attackEnd=track[offset+1]!,releaseStart=track[offset+2]!,end=track[offset+3]!;
    // A shared cue for adjacent stops may extend beyond this vowel.
    if(attackEnd>stop.startSample||releaseStart<stop.endSample||releaseStart>voicing+560)continue;
    const start=Math.min(releaseStart,Math.max(stop.endSample,voicing));
    track[offset+2]=start;
    track[offset+3]=Math.min(end,Math.max(start+1,voicing+640));
  }
}
