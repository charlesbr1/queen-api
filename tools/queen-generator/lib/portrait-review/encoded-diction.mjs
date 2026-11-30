/** Encoded presentation timestamps complement (never replace) the audio-clock
 * submission evidence. The existing 200ms / ten-frames-per-second limits also
 * apply to actual video frames; a fast JavaScript loop alone cannot pass. */
export function validateEncodedDiction({timestamps,audioDuration,audioStartOffsetMs}){
 if(!Number.isFinite(audioDuration)||audioDuration<=0||!Number.isFinite(audioStartOffsetMs)||audioStartOffsetMs<0||audioStartOffsetMs>1000||!Array.isArray(timestamps)||timestamps.length<2||timestamps.length>audioDuration*180+180)throw Error('Invalid encoded diction evidence');
 let maximumGapMs=0,excessive=false;
 for(let i=0;i<timestamps.length;i++){const t=timestamps[i];if(!Number.isFinite(t)||t<0||(i&&t<=timestamps[i-1]))throw Error('Invalid encoded presentation clock');if(i){const prior=timestamps[i-1],gap=t-prior,rounding=2*Number.EPSILON*Math.max(1,Math.abs(t),Math.abs(prior));maximumGapMs=Math.max(maximumGapMs,gap*1000);if(gap-.2>rounding)excessive=true;}}
 const coverage=timestamps[0]<=.1&&timestamps.at(-1)>=audioDuration+audioStartOffsetMs/1000;
 const passed=coverage&&timestamps.length>=audioDuration*10&&!excessive;
 return {technicalEncodedTimingPassed:passed,maximumEncodedGapMs:maximumGapMs,frames:timestamps.length,coverage,diagnosis:passed?null:{stage:'capture',reason:!coverage?'encoded-coverage':excessive?'encoded-frame-gap':'encoded-frame-count',regenerateArchive:false},visualAccepted:false};
}
