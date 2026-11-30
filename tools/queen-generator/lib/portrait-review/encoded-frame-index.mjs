/** Encoded PTS, not renderer callbacks or a requested HTMLVideoElement time.
 * Do not interpolate, fill missing frames, or infer perceptual acceptance. */
export function encodedFrameIndex(probe) {
 const stream=probe.streams?.[0], duration=Number(probe.format?.duration), rows=probe.frames;
 if(!stream || !Number.isSafeInteger(stream.width) || !Number.isSafeInteger(stream.height) || stream.width<1 || stream.height<1 || stream.width>2048 || stream.height>2048 || !Number.isFinite(duration) || duration<=0 || duration>60 || !Array.isArray(rows) || !rows.length || rows.length>900) throw Error('Unbounded or incomplete encoded video');
 if(rows.length*stream.width*stream.height>600000000) throw Error('Decoded image budget exceeded');
 let previous=-Infinity;
 const frames=rows.map((row,index)=>{
  const pts=Number(row.best_effort_timestamp_time);
  if(typeof row.best_effort_timestamp_time!=='string' || !row.best_effort_timestamp_time.trim() || !Number.isFinite(pts) || pts<0 || pts<=previous || pts>duration) throw Error('Missing, repeated or unordered encoded timestamp');
  previous=pts;return {index,ptsSeconds:pts,file:`frame-${String(index).padStart(6,'0')}.png`};
 });
 return {width:stream.width,height:stream.height,codec:stream.codec_name,durationSeconds:duration,frames};
}
