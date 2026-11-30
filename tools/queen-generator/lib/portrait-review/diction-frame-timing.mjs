/** Observe public capture calls without touching the reader or changing its pose.
 * These are CPU wall times, not GPU execution or encoded presentation times.
 * They help distinguish animation callback waits from pose/render submission.
 * The existing audio-clock quality gate remains authoritative and unchanged. */
export function drawTimedDictionFrame({seconds,compiled,player,now}) {
 const started=now(),pose=compiled.samplePose(seconds),sampled=now();
 player.setSpeechPose(pose);const applied=now();
 player.render();const rendered=now();
 return {pose,timing:{samplePoseMs:sampled-started,setSpeechPoseMs:applied-sampled,renderCallMs:rendered-applied,totalDrawMs:rendered-started}};
}
