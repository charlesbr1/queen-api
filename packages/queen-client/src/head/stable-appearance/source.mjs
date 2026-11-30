import {LIMITS} from './schema.mjs';
const aborted=signal=>{if(signal?.aborted)throw signal.reason??new DOMException('Aborted','AbortError');};
/** Read one archive, bounding streamed downloads even without Content-Length.
 * @param {string|URL|ArrayBuffer|ArrayBufferView} source
 * @param {{signal?: AbortSignal, maxBytes?: number, consumeBytes?: (bytes: number) => void}} [options]
 */
export async function readStableSource(source,{signal,maxBytes=LIMITS.archive,consumeBytes}={}){
 if(!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>LIMITS.archive)throw new RangeError('Invalid archive byte limit');
 aborted(signal);
 if(source instanceof ArrayBuffer||ArrayBuffer.isView(source)){if(source.byteLength>maxBytes)throw new RangeError('Queen archive exceeds size limit');consumeBytes?.(source.byteLength);return source;}
 if(typeof source!=='string'&&!(source instanceof URL))throw new TypeError('Expected a Queen archive URL or bytes');
 const response=await fetch(source,signal?{signal}:{});
 if(!response.ok){await response.body?.cancel();throw new Error('Queen load failed: HTTP '+response.status);}
 if(Number(response.headers.get('content-length'))>maxBytes){await response.body?.cancel();throw new RangeError('Queen archive exceeds size limit');}
 if(!response.body)throw new Error('Queen response has no body');
 const reader=response.body.getReader(),parts=[];let length=0;
 try{for(;;){aborted(signal);const {value,done}=await reader.read();if(done)break;length+=value.byteLength;if(length>maxBytes)throw new RangeError('Queen archive exceeds size limit');consumeBytes?.(value.byteLength);parts.push(value);}aborted(signal);}
 catch(error){await reader.cancel().catch(()=>{});throw error;}finally{reader.releaseLock();}
 const bytes=new Uint8Array(length);let offset=0;for(const p of parts){bytes.set(p,offset);offset+=p.byteLength;}return bytes;
}
