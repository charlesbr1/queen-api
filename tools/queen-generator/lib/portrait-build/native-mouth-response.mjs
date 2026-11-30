import {featureFrame,toFeaturePoint,fromFeaturePoint,compileLocalFeatures} from '../nodal2d/authoring-features.mjs';
import {canonical} from '../photo-pipeline/lib/files.mjs';
import {measuredLipChart,measuredLipBounds} from './observed-lip-registration.mjs';
const equal=(a,b)=>canonical(a)===canonical(b);
const need=(ok,message)=>{if(!ok)throw Error(message);};

export function measuredMouthEndpoint(chart){
 if(!chart.reviewed)return chart.points;
 const lo=chart.reviewed[0][0][0],hi=chart.reviewed[0].at(-1)[0],xs=[1,2,3].map(i=>lo+(hi-lo)*i/4);
 const source=[chart.reviewed[0][0],...xs.map(x=>[x,measuredLipBounds(chart,x)[0]]),chart.reviewed[0].at(-1),...xs.toReversed().map(x=>[x,measuredLipBounds(chart,x)[1]])].map(p=>fromFeaturePoint(p,chart.frame));
 const sourceFrame=featureFrame(source,0,4);return source.map(p=>toFeaturePoint(p,sourceFrame));
}

/** Experimental interpolation of two observed endpoints in their own mouth
 * frames. No pixels, neutral contour, tooth attachment or head field is mixed.
 * The weight is an explicit review choice, not an automatic quality decision.
 */
export function interpolateMouthEndpoint(primary,alternative,weight){
 need(Number.isFinite(weight)&&weight>=0&&weight<=1,'Mouth response weight must be within [0, 1]');
 for(const points of [primary,alternative]){
  need(Array.isArray(points)&&points.length===8&&points.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)),'Eight measured mouth points required');
 }
 const frames=[primary,alternative].map(p=>featureFrame(p,0,4));
 const local=[primary,alternative].map((points,i)=>points.map(p=>toFeaturePoint(p,frames[i])));
 for(const points of local){
  need(points.every(p=>Math.abs(p[0])<=.501&&Math.abs(p[1])<.45),'Mouth endpoint outside measured support');
  need(points.slice(0,5).every((p,i,a)=>i===0||p[0]>a[i-1][0])&&[points[0],points[7],points[6],points[5],points[4]].every((p,i,a)=>i===0||p[0]>a[i-1][0]),'Folded mouth contour');
  need([1,2,3].every(i=>points[i][1]<points[8-i][1]),'Crossed mouth contour');
 }
 if(weight===0)return structuredClone(primary);
 // Keep the primary frame: alternate photo framing is not articulation.
 return local[0].map((p,i)=>fromFeaturePoint(p.map((v,j)=>v*(1-weight)+local[1][i][j]*weight),frames[0]).map(Math.round));
}

export function interpolateNativeMouthResponse(primary,alternative,weight){
 need(primary.manifest.version===4&&alternative.manifest.version===4,'Native v4 authoring sources required; final portraits are not inputs');
 need(equal(primary.manifest.sources,alternative.manifest.sources),'Native mouth sources belong to different heads');
 const a=primary.rig.manifest,b=alternative.rig.manifest;
 need(a.version>=3&&b.version===a.version&&equal(a.head,b.head)&&equal(a.size,b.size)&&equal(a.tracks,b.tracks),'Native mouth rigs differ outside expression acquisition');
 const i=a.tracks.findIndex(t=>t.anchor===0&&t.channel==='jawOpen');
 need(i>=0&&a.features[i].polygons.length===1&&b.features[i].polygons.length===1,'One frontal mouth endpoint required');
 const pa=a.features[i].polygons[0],pb=b.features[i].polygons[0];
 need(equal(pa.from,pb.from),'Mouth neutral contour differs');
 need(a.features.every((f,j)=>j===i||equal(f,b.features[j])),'Other native expressions differ');
 for(const key of ['reference','source','target','indices'])need(equal(Array.from(primary.geometry[key]),Array.from(alternative.geometry[key])),'Head geometry differs');
 const rig={...primary.rig,manifest:structuredClone(a)};
 rig.manifest.features[i].polygons[0].to=interpolateMouthEndpoint(pa.to,pb.to,weight);
 compileLocalFeatures(rig);
 return {rig,audit:{kind:'interpolated-native-mouth-response-v1',alternativeWeight:weight,
  primaryEndpoint:pa.to,alternativeEndpoint:pb.to,compiledEndpoint:rig.manifest.features[i].polygons[0].to,
  coordinateSpace:'each-observation-mouth-frame',neutralUnchanged:true,headUnchanged:true,photographsMixed:false,
  automaticSelection:false,visualAccepted:false}};
}

/** Fit the native endpoint's support to this subject's observed lip grid.
 * Only the frontal expression endpoint changes. Its neutral contour, eyes,
 * head, tooth materials and all source photographs remain byte-identical.
 */
export function observedNativeMouthResponse(native,rows,profile){
 need(native.manifest.version===4,'Measured native v4 required');
 const m=native.rig.manifest,i=m.tracks.findIndex(t=>t.anchor===0&&t.channel==='jawOpen');
 need(m.version>=3&&i>=0&&m.features[i].polygons.length===1,'One frontal native mouth endpoint required');
 const row=rows.find(r=>r.width===0&&r.opening===1);
 need(row&&['observed-oral-calibration-v1','reader-aperture-oral-calibration-v3'].includes(profile.kind),'Qualified full lip observation required');
 const chart=measuredLipChart(row,{canonicalCorners:false});
 // Eight rig samples represent support, not the complete dense trace.
 const points=measuredMouthEndpoint(chart);
 const poly=m.features[i].polygons[0],neutral=poly.from.map(p=>p.map((v,j)=>v/16384*m.size[j]));
 const frame=featureFrame(neutral,0,4),rest=neutral.map(p=>toFeaturePoint(p,frame)),lm=native.manifest.motionRig.landmarks;
 const eye=([a,b])=>[(lm[a][0]+lm[b][0])*384,(lm[a][1]+lm[b][1])*384],left=eye([33,133]),right=eye([263,362]);
 const iod=Math.hypot(right[0]-left[0],right[1]-left[1]),length=Math.hypot(frame[2],frame[3]);
 const required=Math.max(...profile.increasesIOD.map(r=>r[2]));
 const gap=rest[6][1]-rest[2][1]+required*iod/length;
 const measuredGap=points[6][1]-points[2][1],centre=(points[6][1]+points[2][1])/2;
 need(measuredGap>0&&required>0,'No measurable open lip endpoint');
 const fitted=points.map(([x,y])=>[x,centre+(y-centre)*gap/measuredGap]);
 // Corners remain attached to the endpoint's own similarity frame.
 fitted[0]=[-.5,0];fitted[4]=[.5,0];
 need(fitted.every(p=>Math.abs(p[0])<=.501&&Math.abs(p[1])<.45),'Observed aperture exceeds native endpoint support');
 const endpoint=fitted.map(p=>fromFeaturePoint(p,frame).map((v,j)=>Math.round(v/m.size[j]*16384)));
 // Reuse the contour checks; weight zero leaves these measured coordinates.
 interpolateMouthEndpoint(endpoint,endpoint,0);
 const rig={...native.rig,manifest:structuredClone(m)};rig.manifest.features[i].polygons[0].to=endpoint;compileLocalFeatures(rig);
 return {rig,audit:{kind:'observed-native-mouth-response-v1',sourceRgbSha256:row.rgb.sha256,
  sourceBindings:profile.sourceBindings,requiredIncreaseIOD:required,measuredContour:points,compiledEndpoint:endpoint,
  ...(chart.reviewed?{reviewedBoundary:row.observedCavityBoundary.contour,contourSampling:'three-interior-samples-per-branch-with-observed-commissures',denseBoundaryUsedByCalibration:true,endpointIsDenseBoundary:false}:{}),
  neutralUnchanged:true,headUnchanged:true,photographsMixed:false,automaticSelection:true,visualAccepted:false}};
}
