/** Both branches must be observed at an abscissa before a symmetric profile
 * can compare them. The domain follows the actual projected/rounded contour,
 * rather than the unrounded nominal mouth frame. */
export function lipProfileContourDomain(points){
 if(points?.length===16)points=Array.from({length:8},(_,i)=>[points[i*2],points[i*2+1]]);
 if(!Array.isArray(points)||points.length!==8||Array.from(points).some(p=>p?.length!==2||Array.from(p).some(v=>typeof v!=='number'||!Number.isFinite(v))))throw Error('Eight finite lip profile points required');
 const upper=points.slice(0,5).map(p=>p[0]),lower=[...points.slice(4),points[0]].map(p=>p[0]);
 const domain=[Math.max(Math.min(...upper),Math.min(...lower)),Math.min(Math.max(...upper),Math.max(...lower))];
 if(!(domain[0]<0&&domain[1]>0))throw Error('Lip profile has no observed central domain');
 return domain;
}

/** Absence is explicit. Never clamp an out-of-domain request to a commissure
 * or manufacture another contour value to keep a calibration running. */
export function symmetricLipProfileBounds(pose,x){
 const d=pose.contourDomain;
 if(!Number.isFinite(x)||x<0||!Array.isArray(d)||d.length!==2||!d.every(Number.isFinite)||!(d[0]<0&&d[1]>0)||typeof pose.bounds!=='function')throw Error('Invalid observed lip profile domain');
 if(-x<d[0]||x>d[1])return null;
 return[pose.bounds(-x),pose.bounds(x)];
}
