import {featureFrame} from './local-features.mjs';

/** Anatomical eye frame in the shared 768-pixel chart.
 * Eye centres are the midpoints of both canthi, never the moving irises.
 * Float32 rounding and the observability bound match native authoring.
 */
export function commonCanthalFrame(landmarks){
 if(!Array.isArray(landmarks)||landmarks.length!==478||Array.from(landmarks).some(p=>!Array.isArray(p)||p.length!==3||Array.from(p).some(v=>typeof v!=='number'||!Number.isFinite(v))))throw Error('Measured finite face landmarks required');
 const centres=[[33,133],[263,362]].map(([a,b])=>[(landmarks[a][0]+landmarks[b][0])*384,(landmarks[a][1]+landmarks[b][1])*384]);
 const frame=featureFrame(centres,0,1);
 if(Math.hypot(frame[2],frame[3])<=50)throw Error('Unobservable canthal registration');
 return frame;
}
