import test from 'node:test';import assert from 'node:assert/strict';import http from 'node:http';import {readStableSource} from '../../../packages/queen-client/src/head/stable-appearance/source.mjs';
test('Portable source reader enforces byte limits for memory, declared size and streamed bodies',async t=>{
 const server=http.createServer((req,res)=>{if(req.url==='/declared'){res.writeHead(200,{'Content-Length':'4096'});res.end(new Uint8Array(4096));}else{res.writeHead(200,{'Transfer-Encoding':'chunked'});res.write(new Uint8Array(800));res.end(new Uint8Array(800));}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));const base='http://127.0.0.1:'+server.address().port;
 await assert.rejects(readStableSource(new Uint8Array(1025),{maxBytes:1024}),RangeError);for(const route of ['/declared','/stream'])await assert.rejects(readStableSource(base+route,{maxBytes:1024}),/size limit/);assert.equal((await readStableSource(base+'/stream',{maxBytes:2048})).byteLength,1600);
});
test('Portable source reader propagates cancellation and refuses invalid input before download',async()=>{
 const c=new AbortController();c.abort(new Error('cancelled'));await assert.rejects(readStableSource(new Uint8Array(1),{signal:c.signal}),/cancelled/);await assert.rejects(readStableSource(null),TypeError);await assert.rejects(readStableSource(new Uint8Array(1),{maxBytes:Infinity}),RangeError);
});
