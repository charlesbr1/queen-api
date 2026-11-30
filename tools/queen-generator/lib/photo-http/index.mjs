import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID,createHash,timingSafeEqual} from 'node:crypto';
import {generateQueenHead,loadCore} from './lib/core.mjs';
import {ensure,TransportError,publicError,generationError} from './lib/errors.mjs';
import {localRoot,privateDirectory,noLinks,inside,digest,readBounded,verifyBounded,appendPrivate} from './lib/files.mjs';
import {decodeQueenNodal2D} from '../nodal2d/decoder.mjs';
import {decodeQueenExpressionTracks} from '../nodal2d/expression-codec.mjs';
import {decodeStableAppearance} from '../stable-appearance/codec.mjs';
import {decodeRuntimePortrait} from '../../../../packages/queen-client/src/head/stable-appearance/runtime-codec.mjs';
import {requireCurrentPortrait} from '../portrait-build/build.mjs';
import {imageRecord} from '../photo-pipeline/lib/images.mjs';

export {TransportError} from './lib/errors.mjs';
export {readTokenFile} from './lib/files.mjs';
export {loadCore} from './lib/core.mjs';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const terminal=new Set(['diagnostic','staged','raw','failed','cancelled']);
const progressStates=new Set(['checking','running','complete','reused','cancelled','failed']);
const defaults={maxBodyBytes:16*1024,maxQueued:8,maxHistory:64,maxList:50,maxRequests:16,maxArchiveBytes:64*1024*1024,maxViewBytes:8*1024*1024,maxArchiveReads:2};
function limitsFor(value) {
  const limits={...defaults,...value};
  ensure(Object.keys(limits).every(k=>Object.hasOwn(defaults,k))&&Object.values(limits).every(n=>Number.isSafeInteger(n)&&n>0),'CONFIG','Invalid transport limits');
  for(const [key,max] of Object.entries({maxBodyBytes:64*1024,maxQueued:32,maxHistory:256,maxList:100,maxRequests:32,maxArchiveBytes:128*1024*1024,maxViewBytes:16*1024*1024,maxArchiveReads:4}))ensure(limits[key]<=max,'CONFIG','Transport limit exceeds its hard cap');
  return Object.freeze(limits);
}
function originFor(value) {
  if(value===undefined)return;
  let url;try{url=new URL(value);}catch{ensure(false,'CONFIG','allowedOrigin must be an explicit HTTP(S) origin');}
  ensure(['http:','https:'].includes(url.protocol)&&url.origin===value&&!url.username&&!url.password,'CONFIG','allowedOrigin must be one exact HTTP(S) origin');return value;
}
function assertDiagnostic(result) {
  ensure(result?.schema==='queen.head.result.v1'&&result.diagnostic===true&&typeof result.headOnly==='boolean'&&result.productionAccepted===false&&result.visualAccepted===false&&
    result.fullExpressionsValidated===false&&result.publicIntegration===false,'RESULT_INVALID','Core returned an invalid diagnostic result');
}
function safeDetails(error,token) {
  let detail='';try{detail=typeof error?.stack==='string'?error.stack:String(error?.message??'Local error');}catch{detail='Unserializable local error';}
  return detail.split(token).join('[REDACTED]').slice(0,8192);
}

/** Memory-only serial transport. This function never changes the core or its
 * diagnostic acceptance policy, and does not start a listener by itself. */
export async function createQueenHeadServer({runtime,template,token,allowedOrigin,until,generate=generateQueenHead,limits:requestedLimits={},portraitMode=false}={}) {
  ensure(typeof token==='string'&&/^[!-~]{32,256}$/.test(token),'CONFIG','A 32–256 character private bearer token is required');
  ensure(runtime&&template&&typeof generate==='function','CONFIG','Runtime, template and generation API are required');
  const core=await loadCore(),stages=new Set([...core.STAGES,...(core.RAW_STAGES??[]),...(core.OBSERVED_STAGES??[]),...(core.EXPRESSION_STAGES??[]),...(core.LOWER_GRID_STEPS??[]),...(core.STABLE_STEPS??[])]);
  if(portraitMode)for(const stage of ['qualifyOral','acquireOralMaterials','calibratePortrait','preparePortrait','compileMouth','prepareFibers','encodeImages','encodePortrait','compilePortrait'])stages.add(stage);
  runtime=structuredClone(runtime);template=structuredClone(template);
  const boundUntil=until??runtime.until;
  ensure(boundUntil===undefined||stages.has(boundUntil),'CONFIG','Unknown operator terminal stage');
  delete runtime.until;runtime.resume=false;
  const root=await localRoot(runtime.writeRoot),origin=originFor(allowedOrigin),limits=limitsFor(requestedLimits);
  const logRoot=path.join(root,'.queen-head-http');await privateDirectory(logRoot);
  const expectedAuth=createHash('sha256').update('Bearer '+token).digest();
  const jobs=new Map(),queue=[];let active=null,pumping=null,closing=false,stopping=null,requests=0,archiveReads=0;
  const sockets=new Set();
  const requestWaiters=[];
  const drainedRequests=()=>requests===0?Promise.resolve():new Promise(resolve=>requestWaiters.push(resolve));
  const log=async(job,event,error)=>{
    try{await appendPrivate(job.log,{at:new Date().toISOString(),event,...(error?{code:generationError(error).code,details:safeDetails(error,token)}:{})});}
    catch{job.logUnavailable=true;}
  };
  function snapshot(job) {
    return {id:job.id,status:job.status,diagnostic:true,headOnly:!runtime.recipe?.expressionTracks,productionAccepted:false,visualAccepted:false,fullExpressionsValidated:false,
      createdAt:job.createdAt,...(job.startedAt?{startedAt:job.startedAt}:{}),...(job.finishedAt?{finishedAt:job.finishedAt}:{}),
      ...(job.progress?{progress:job.progress}:{}),...(job.error?{error:job.error}:{}),...(job.nextStage?{nextStage:job.nextStage}:{}),
      ...(job.rawViews?{rawSourceSha256:job.rawSourceSha256,rawViews:job.rawViews.map(({pointId,yaw,pitch,sha256,bytes})=>({pointId,yaw,pitch,sha256,bytes,requestedPoseIsMeasured:false,url:'/jobs/'+job.id+'/views/'+pointId}))}:{}),
      ...(job.archive?{output:{sha256:job.archive.sha256,bytes:job.archive.bytes,url:'/jobs/'+job.id+'/queen'}}:{})};
  }
  function prune() {
    const ended=[...jobs.values()].filter(j=>terminal.has(j.status));
    while(ended.length>limits.maxHistory)jobs.delete(ended.shift().id);
  }
  function progress(job,event) {
    if(terminal.has(job.status)||!event||typeof event!=='object')return;
    if((stages.has(event.stage)||['preflight','job'].includes(event.stage))&&progressStates.has(event.status))job.progress={stage:event.stage,status:event.status};
  }
  function archivePath(file,job) {
    ensure(typeof file==='string'&&path.isAbsolute(file)&&file===path.resolve(file)&&path.extname(file)==='.queen'&&inside(job.outputDir,file),'OUTPUT_PATH','Archive must belong to this server-assigned job',409);
  }
  async function archive(file,expected,job) {
    archivePath(file,job);
    ensure(archiveReads<limits.maxArchiveReads,'DOWNLOAD_BUSY','Too many archive reads',429);
    archiveReads++;
    let held=true;
    try{return {...await readBounded(file,limits.maxArchiveBytes,{expected}),release:()=>{if(held){held=false;archiveReads--;}}};}catch(error){archiveReads--;throw error;}
  }
  async function validateResult(job,result) {
    assertDiagnostic(result);
    ensure(result.headOnly===!runtime.recipe?.expressionTracks,'RESULT_INVALID','Core expression scope differs from the configured job');
    if(result.status==='raw') {
      ensure(result.output===null&&result.outputSha256===null&&result.nextStage===null&&digest(result.rawSourceSha256)&&Array.isArray(result.completedStages)&&result.completedStages.includes('visionRaw')&&Array.isArray(result.rawViews)&&result.rawViews.length>0&&result.rawViews.length<=17,'RESULT_INVALID','Complete raw observations required');
      const views=[],ids=new Set();
      for(const row of result.rawViews) {
        ensure(Number.isInteger(row.pointId)&&row.pointId>=0&&row.pointId<=16&&!ids.has(row.pointId)&&[row.yaw,row.pitch].every(v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=30)&&digest(row.sha256),'RESULT_INVALID','Invalid raw observation metadata');
        ensure(typeof row.rgb==='string'&&path.isAbsolute(row.rgb)&&row.rgb===path.resolve(row.rgb)&&path.extname(row.rgb)==='.png'&&inside(job.outputDir,row.rgb),'OUTPUT_PATH','Raw image must belong to its assigned job',409);
        const checked=await imageRecord(row.rgb,{size:768,expected:{sha256:row.sha256}});
        ensure(checked.bytes<=limits.maxViewBytes,'RESULT_INVALID','Raw image exceeds its bound');
        ids.add(row.pointId);views.push({...row,bytes:checked.bytes});
      }
      job.rawViews=views;job.rawSourceSha256=result.rawSourceSha256;return 'raw';
    }
    if(result.status==='staged') {
      ensure(result.output===null&&result.outputSha256===null&&stages.has(result.nextStage),'RESULT_INVALID','Invalid staged result');job.nextStage=result.nextStage;return 'staged';
    }
    ensure(result.status==='diagnostic'&&result.nextStage===null&&Array.isArray(result.completedStages)&&(result.completedStages.includes('compile')||result.completedStages.includes('compileObserved'))&&digest(result.outputSha256),'RESULT_INVALID','Compiled diagnostic result required');
    archivePath(result.output,job);
    const checked=await verifyBounded(result.output,limits.maxArchiveBytes,{sha256:result.outputSha256});
    const candidate=await readBounded(result.output,limits.maxArchiveBytes,{expected:{sha256:checked.sha256,bytes:checked.length}});
    if(!result.headOnly)ensure(result.completedStages.includes('compileExpressions'),'RESULT_INVALID','Missing expression compilation');
    const stable=runtime.recipe?.stableAppearance!==undefined;
    if(stable)ensure(!result.headOnly&&result.completedStages.includes('compileStable'),'RESULT_INVALID','Missing stable appearance compilation');
    try {
      const decoded=await (portraitMode?decodeRuntimePortrait:stable?decodeStableAppearance:result.headOnly?decodeQueenNodal2D:decodeQueenExpressionTracks)(candidate.bytes);
      if(portraitMode){ensure(result.completedStages.includes('compilePortrait'),'RESULT_INVALID','Current portrait stage required');requireCurrentPortrait(decoded);}
    }catch{ensure(false,'RESULT_INVALID','Archive does not satisfy the configured portrait contract');}
    const receiptFile=result.output+'.receipt.json';
    const receiptBytes=await readBounded(receiptFile,2*1024*1024);let receipt;
    try{receipt=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(receiptBytes.bytes));}catch{ensure(false,'RESULT_INVALID','Invalid compiler receipt');}
    ensure(receipt.diagnostic===true&&receipt.headOnly===result.headOnly&&receipt.visualAccepted===false&&receipt.publicIntegration===false&&receipt.fullExpressionsValidated===false&&
      receipt.output?.file===result.output&&receipt.output.sha256===checked.sha256&&receipt.output.bytes===checked.length,'RESULT_INVALID','Compiler receipt does not bind this diagnostic archive');
    job.archive={file:result.output,sha256:checked.sha256,bytes:checked.length};return 'diagnostic';
  }
  function schedule() {
    if(pumping||closing)return;
    pumping=(async()=>{
      while(!closing&&queue.length) {
        const job=queue.shift();if(job.status!=='queued')continue;
        active=job;job.controller=new AbortController();job.status='running';job.startedAt=new Date().toISOString();
        try {
          await log(job,'started');
          const jobRuntime=structuredClone(runtime);if(boundUntil!==undefined)jobRuntime.until=boundUntil;
          const result=await generate({photo:job.photo,outputDir:job.outputDir,runtime:jobRuntime,template:structuredClone(template),
            signal:job.controller.signal,onProgress:event=>progress(job,event)});
          if(job.controller.signal.aborted)job.status='cancelled';
          else {const status=await validateResult(job,result);job.status=job.controller.signal.aborted?'cancelled':status;if(job.status==='cancelled')delete job.archive;}
          await log(job,job.status);
        } catch(error) {
          job.status=job.controller.signal.aborted?'cancelled':'failed';
          if(job.status==='failed')job.error=error instanceof TransportError?publicError(error):generationError(error);
          await log(job,job.status,error);
        } finally {job.finishedAt=new Date().toISOString();delete job.controller;active=null;prune();}
      }
    })().finally(()=>{pumping=null;if(!closing&&queue.length)schedule();});
  }
  async function readBody(req) {
    ensure(/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']??''),'CONTENT_TYPE','Send a JSON object',415);
    ensure(!req.headers['content-encoding']||req.headers['content-encoding']==='identity','CONTENT_ENCODING','Compressed request bodies are unsupported',415);
    const length=req.headers['content-length'];if(length!==undefined)ensure(/^\d+$/.test(length)&&Number(length)<=limits.maxBodyBytes,'BODY_LIMIT','Request body exceeds its limit',413);
    const chunks=[];let count=0;
    for await(const chunk of req){count+=chunk.length;ensure(count<=limits.maxBodyBytes,'BODY_LIMIT','Request body exceeds its limit',413);chunks.push(chunk);}
    ensure(count>0,'INVALID_JSON','Nonempty JSON object required',400);let body;
    try{body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}catch{ensure(false,'INVALID_JSON','Invalid UTF-8 JSON',400);}
    ensure(body&&typeof body==='object'&&!Array.isArray(body)&&Object.keys(body).length===1&&Object.hasOwn(body,'photo')&&
      typeof body.photo==='string'&&body.photo.length<=4096&&path.isAbsolute(body.photo)&&!body.photo.includes('\0'),'JOB_INPUT','Only one absolute local photo path is accepted',400);
    return body;
  }
  async function enqueue(photo) {
    ensure(!closing,'STOPPING','Service is stopping',503);
    ensure(queue.length<limits.maxQueued,'QUEUE_FULL','Local generation queue is full',429);
    const id=randomUUID(),outputDir=path.join(root,id);
    await noLinks(outputDir,{missing:true});
    let exists=false;try{await fs.lstat(outputDir);exists=true;}catch(error){if(error.code!=='ENOENT')throw error;}
    ensure(!exists,'DESTINATION_EXISTS','Server-assigned destination already exists',409);
    // Recheck after I/O: concurrent submissions must not overfill the queue.
    ensure(!closing,'STOPPING','Service is stopping',503);ensure(queue.length<limits.maxQueued,'QUEUE_FULL','Local generation queue is full',429);
    const file=path.join(logRoot,id+'.jsonl');await fs.writeFile(file,JSON.stringify({at:new Date().toISOString(),event:'accepted'})+'\n',{flag:'wx',mode:0o600});
    // The handler reserves an admission slot across this I/O. Shutdown wins any
    // submission still writing its private log; no job may enter the stopped queue.
    ensure(!closing,'STOPPING','Service is stopping',503);
    const job={id,photo,outputDir,log:file,status:'queued',createdAt:new Date().toISOString()};
    jobs.set(id,job);queue.push(job);prune();schedule();return job;
  }
  let admissions=0;
  const server=http.createServer({maxHeaderSize:8192},async(req,res)=>{
    const respond=(status,value,extra={})=>{
      if(res.destroyed||res.writableEnded)return;
      res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff',...extra});res.end(JSON.stringify(value));
    };
    let counted=false;
    try {
      ensure(requests<limits.maxRequests,'REQUEST_LIMIT','Too many local requests',429);requests++;counted=true;
      const address=server.address();const expectedHost=address&&typeof address==='object'?'127.0.0.1:'+address.port:'';
      ensure(req.headers.host===expectedHost,'LOCAL_ONLY','Loopback host required',403);
      const incomingOrigin=req.headers.origin;
      ensure(incomingOrigin===undefined||(origin!==undefined&&incomingOrigin===origin),'ORIGIN','Origin is not allowed',403);
      ensure(typeof req.url==='string'&&req.url.startsWith('/')&&!req.url.startsWith('//')&&req.url.length<=2048,'URL','Invalid local route',400);
      const url=new URL(req.url,'http://127.0.0.1');
      const route=/^\/jobs\/([a-f0-9-]+)(\/queen|\/views\/([0-9]|1[0-6]))?$/.exec(url.pathname);
      const knownPath=url.pathname==='/jobs'||(route&&uuid.test(route[1]));
      if(req.method==='OPTIONS') {
        ensure(origin!==undefined&&incomingOrigin===origin&&knownPath,'ORIGIN','Explicit allowed origin required',403);
        const methods=url.pathname==='/jobs'?['GET','POST']:route[2]?['GET']:['GET','DELETE'];
        const headers=(req.headers['access-control-request-headers']??'').toLowerCase().split(',').map(x=>x.trim()).filter(Boolean);
        ensure(methods.includes(req.headers['access-control-request-method'])&&headers.includes('authorization')&&headers.every(x=>['authorization','content-type'].includes(x))&&!url.search,'CORS','Invalid preflight',403);
        res.writeHead(204,{'access-control-allow-origin':origin,'vary':'Origin','access-control-allow-methods':methods.join(', '),'access-control-allow-headers':'authorization, content-type','cache-control':'no-store'});res.end();return;
      }
      const auth=req.headers.authorization??'';
      const occurrences=req.rawHeaders.filter((_,i)=>i%2===0&&req.rawHeaders[i].toLowerCase()==='authorization').length;
      ensure(occurrences===1&&timingSafeEqual(createHash('sha256').update(auth).digest(),expectedAuth),'AUTH','Bearer authorization required',401);
      if(incomingOrigin!==undefined){res.setHeader('access-control-allow-origin',origin);res.setHeader('vary','Origin');}
      ensure(!closing,'STOPPING','Service is stopping',503);
      if(req.method==='POST'&&url.pathname==='/jobs') {
        ensure(!url.search,'QUERY','Job query parameters are unsupported',400);
        const body=await readBody(req);
        ensure(queue.length+admissions<limits.maxQueued,'QUEUE_FULL','Local generation queue is full',429);
        admissions++;
        try{const job=await enqueue(body.photo);respond(202,{...snapshot(job),statusUrl:'/jobs/'+job.id});}finally{admissions--;}
        return;
      }
      if(req.method==='GET'&&url.pathname==='/jobs') {
        ensure([...url.searchParams.keys()].every(k=>['limit','before'].includes(k))&&['limit','before'].every(k=>url.searchParams.getAll(k).length<=1),'QUERY','Invalid list parameters',400);
        const value=url.searchParams.get('limit')??String(limits.maxList);
        ensure(/^[1-9]\d*$/.test(value)&&Number(value)<=limits.maxList,'QUERY','Invalid list limit',400);
        const before=url.searchParams.get('before'),all=[...jobs.values()].reverse();let start=0;
        if(before!==null){ensure(uuid.test(before),'QUERY','Invalid list cursor',400);const i=all.findIndex(j=>j.id===before);ensure(i>=0,'QUERY','List cursor no longer retained',400);start=i+1;}
        const selected=all.slice(start,start+Number(value));
        respond(200,{jobs:selected.map(snapshot),next:all.length>start+selected.length?selected.at(-1)?.id??null:null,
          counts:{active:active?1:0,queued:queue.length,retained:jobs.size},limits:{maxQueued:limits.maxQueued,maxHistory:limits.maxHistory,maxList:limits.maxList}});return;
      }
      ensure(route&&uuid.test(route[1]),'NOT_FOUND','Route not found',404);
      ensure(!url.search,'QUERY','Job query parameters are unsupported',400);
      const job=jobs.get(route[1]);ensure(job,'NOT_FOUND','Job not retained',404);
      if(req.method==='GET'&&!route[2]){respond(200,snapshot(job));return;}
      if(req.method==='GET'&&route[3]!==undefined) {
        ensure(job.status==='raw'&&job.rawViews,'NOT_READY','Raw observations are unavailable',409);
        const row=job.rawViews.find(r=>r.pointId===Number(route[3]));ensure(row,'NOT_FOUND','Raw observation not found',404);
        ensure(!req.headers.range,'RANGE','Partial image downloads are unsupported',416);
        ensure(archiveReads<limits.maxArchiveReads,'DOWNLOAD_BUSY','Too many reads',429);archiveReads++;
        try {
          const checked=await readBounded(row.rgb,limits.maxViewBytes,{expected:{sha256:row.sha256,bytes:row.bytes}});
          if(res.destroyed||res.writableEnded)return;
          res.writeHead(200,{'content-type':'image/png','content-length':checked.length,'cache-control':'no-store','x-content-type-options':'nosniff','x-queen-raw-observation':'true','etag':'"sha256-'+checked.sha256+'"'});
          await new Promise(resolve=>{res.once('close',resolve);res.end(checked.bytes,resolve);});return;
        } finally {archiveReads--;}
      }
      if(req.method==='DELETE'&&!route[2]) {
        if(job.status==='queued') {
          const i=queue.indexOf(job);if(i>=0)queue.splice(i,1);job.status='cancelled';job.finishedAt=new Date().toISOString();await log(job,'cancelled-in-queue');prune();respond(200,snapshot(job));return;
        }
        if(['running','cancelling'].includes(job.status)) {job.status='cancelling';job.controller.abort();await log(job,'cancellation-requested');respond(202,snapshot(job));return;}
        ensure(job.status==='cancelled','JOB_FINISHED','Job has already finished; artifacts are retained',409);respond(200,snapshot(job));return;
      }
      if(req.method==='GET'&&route[2]) {
        ensure(job.status==='diagnostic'&&job.archive,'NOT_READY','Verified diagnostic archive is not available',409);
        ensure(!req.headers.range,'RANGE','Partial archive downloads are unsupported',416);
        const checked=await archive(job.archive.file,{sha256:job.archive.sha256,bytes:job.archive.bytes},job);
        try {
          if(res.destroyed||res.writableEnded)return;
          res.writeHead(200,{'content-type':'application/octet-stream','content-length':checked.length,'content-disposition':`attachment; filename="head-${job.id}.queen"`,
            'cache-control':'no-store','x-content-type-options':'nosniff','x-queen-diagnostic':'true','x-queen-head-only':String(!runtime.recipe?.expressionTracks),'etag':'"sha256-'+checked.sha256+'"'});
          await new Promise(resolve=>{res.once('close',resolve);res.end(checked.bytes,resolve);});return;
        } finally {checked.release();}
      }
      throw new TransportError('METHOD','Method is unsupported',405);
    } catch(error) {
      if(!res.headersSent)respond(error instanceof TransportError?error.status:500,{error:publicError(error),headOnly:!runtime.recipe?.expressionTracks,productionAccepted:false});
      else res.destroy();
      req.resume();
    } finally {if(counted&&--requests===0)for(const resolve of requestWaiters.splice(0))resolve();}
  });
  server.requestTimeout=15000;server.headersTimeout=10000;server.keepAliveTimeout=1000;server.timeout=15000;server.maxConnections=32;
  server.on('connection',socket=>{sockets.add(socket);socket.once('close',()=>sockets.delete(socket));});
  // Every supported listen shape is normalized to literal IPv4 loopback.
  const nativeListen=server.listen.bind(server);
  server.listen=(port,hostOrCallback,callback)=>{
    ensure(!closing,'STOPPING','Service is stopping');ensure(Number.isInteger(port)&&port>=0&&port<=65535,'PORT','Port must be 0–65535');
    ensure(hostOrCallback===undefined||typeof hostOrCallback==='function'||hostOrCallback==='127.0.0.1','LOCAL_ONLY','Listener must bind to 127.0.0.1');
    return nativeListen(port,'127.0.0.1',typeof hostOrCallback==='function'?hostOrCallback:callback);
  };
  async function listen(port=0) {
    ensure(!server.listening,'LISTENING','Listener is already running');
    await new Promise((resolve,reject)=>{
      const failed=()=>{server.removeListener('listening',ready);reject(new TransportError('LISTEN_FAILED','Loopback listener could not start'));};
      const ready=()=>{server.removeListener('error',failed);resolve();};
      server.once('error',failed);server.once('listening',ready);
      try{server.listen(port);}catch(error){server.removeListener('error',failed);server.removeListener('listening',ready);reject(error);}
    });
    return {host:'127.0.0.1',port:server.address().port};
  }
  function stop() {
    if(stopping)return stopping;
    closing=true;
    const queuedLogs=[];
    for(const job of queue.splice(0)) {job.status='cancelled';job.finishedAt=new Date().toISOString();queuedLogs.push(log(job,'cancelled-on-stop'));}
    if(active){active.status='cancelling';active.controller.abort();}
    const closed=new Promise(resolve=>{
      if(!server.listening){resolve();return;}
      server.close(()=>resolve());server.closeIdleConnections?.();for(const socket of sockets)socket.destroy();
    });
    stopping=(async()=>{await Promise.all([closed,pumping??Promise.resolve(),...queuedLogs,drainedRequests()]);prune();})();return stopping;
  }
  return {server,listen,stop,limits};
}
