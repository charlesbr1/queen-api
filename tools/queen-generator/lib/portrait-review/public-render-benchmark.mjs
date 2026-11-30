import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {parseArgs} from 'node:util';
import {fileRecord,freshJson,noLinks,within} from '../photo-pipeline/lib/files.mjs';
import {loadNativePoseCapture,loadNativeBuildPoseCapture,loadHistoricalNativePoseCapture} from './native-pose-capture.mjs';
import {freezePublicBenchmarkCases,PUBLIC_BENCHMARK_POLICY,validatePublicBenchmark,summarizePublicBenchmark} from './public-benchmark-core.mjs';

const need=(v,m)=>{if(!v)throw Error(m);};
export const publicBenchmarkHtml=`<!doctype html><html lang="fr"><meta charset="utf-8"><title>Queen · mesures publiques CPU et GPU</title><style>body{background:#24212b;color:#fff;font:16px system-ui;margin:20px}button{font:inherit;padding:10px}canvas{display:block;width:min(768px,90vw);height:auto;background:#7a7a7a}pre{white-space:pre-wrap}</style><h1>Queen · mesures publiques CPU et GPU</h1><p>Paire explicitement liée. Premier rendu,30échauffements puis120mesures par cas. Aucune lecture de pixels ni capture vidéo durant les mesures.</p><button id="benchmark">Mesurer la paire liée</button><p id="status" role="status">Prêt · ne lancer qu’après choix de la paire à qualifier</p><canvas width="768" height="768"></canvas><pre id="result"></pre><script type="module" src="/app.js"></script></html>`;

export async function preparePublicBenchmark({root,runPath,buildPath,clientPath,sourceBindingPath,candidateBindingPath,historicalRun=false,historicalCaptureBindingPath,historicalCaptureResultPath,outputDir}){
 root=path.resolve(root);const historicalCapture=Boolean(historicalCaptureBindingPath||historicalCaptureResultPath);
 need([Boolean(runPath),Boolean(buildPath),historicalCapture].filter(Boolean).length===1,'Exactly one completed source review, native build or historical capture required');
 need(historicalCapture?historicalCaptureBindingPath&&historicalCaptureResultPath&&!sourceBindingPath&&!clientPath&&!historicalRun:runPath?historicalRun&&!sourceBindingPath&&!clientPath:!historicalRun&&Boolean(sourceBindingPath),'Historical reviews require explicit historicalRun, captures require both binding and result; current builds require a bundle/module source binding');
 need(!candidateBindingPath||Boolean(buildPath),'Diagnostic benchmarks require a current native build and its source binding');
 const out=path.resolve(outputDir);need(within(root,out),'Benchmark output escaped project');await noLinks(out,{missing:true});await fs.mkdir(out,{recursive:false});
 const planPath=path.join(out,'plan.json');await freshJson(planPath,{schema:'queen.public-native-pose-plan.v1',jobs:freezePublicBenchmarkCases(),policy:PUBLIC_BENCHMARK_POLICY});
 const selected=historicalCapture?await loadHistoricalNativePoseCapture(root,historicalCaptureBindingPath,historicalCaptureResultPath,planPath):buildPath?await loadNativeBuildPoseCapture(root,buildPath,clientPath,planPath,sourceBindingPath,candidateBindingPath):await loadNativePoseCapture(root,runPath,planPath);
 const entry=path.join(import.meta.dirname,'public-benchmark-browser.mjs'),core=path.join(import.meta.dirname,'public-benchmark-core.mjs');
 const {build}=createRequire(path.join(root,'package.json'))('esbuild');
 const bundled=await build({entryPoints:[entry],bundle:true,format:'esm',platform:'browser',nodePaths:[path.join(root,'node_modules')],alias:{'queen-benchmark-client':selected.client.path},metafile:true,write:false});
 await fileRecord(selected.client.path,{expected:selected.client});
 const javascript=bundled.outputFiles[0].contents;await fs.writeFile(path.join(out,'app.js'),javascript,{flag:'wx'});
 for(const [source,name]of[[import.meta.filename,'public-render-benchmark.mjs'],[entry,'public-benchmark-browser.mjs'],[core,'public-benchmark-core.mjs']])await fs.copyFile(source,path.join(out,name),fs.constants.COPYFILE_EXCL);
 const dependencies=[];for(const input of Object.keys(bundled.metafile.inputs))dependencies.push(await fileRecord(path.resolve(input)));
 const bundle={javascript:await fileRecord(path.join(out,'app.js')),dependencies};
 const config={...selected,policy:{...PUBLIC_BENCHMARK_POLICY},bundle,token:randomUUID()};
 const binding={schema:'queen.bound-public-benchmark.v1',sourceMode:historicalCapture?'explicit-historical-native-capture':buildPath?'current-build-bound-module-graph':'explicit-historical-frozen-review',...(historicalCapture?{historicalCapture:selected.historicalCapture,historicalCaptureVerification:selected.historicalCaptureVerification}:{}),currentSource:Boolean(selected.currentSource),historicalRun,sourceClientBinding:selected.sourceClientBinding??null,sourceClientModules:selected.sourceClientModules??[],sourceReview:selected.sourceReview,sourceBuild:selected.sourceBuild??null,archive:selected.archive,client:selected.client,baselineClient:selected.baselineClient??selected.client,candidateBinding:selected.candidateBinding??null,diagnosticOnly:Boolean(selected.candidateBinding),sourcePlan:selected.sourcePlan,policy:config.policy,bundle,toolSnapshots:await Promise.all(['public-render-benchmark.mjs','public-benchmark-browser.mjs','public-benchmark-core.mjs'].map(n=>fileRecord(path.join(out,n)))),bindingHelper:await fileRecord(path.join(import.meta.dirname,'native-pose-capture.mjs')),pixelReadback:false,mediaRecorderUsed:false,visualAccepted:false,performanceAccepted:false,productionAccepted:false};
 await freshJson(path.join(out,'binding.json'),binding);return{out,config,javascript};
}

export async function servePublicBenchmark(options){
 const prepared=await preparePublicBenchmark(options),{out,config,javascript}=prepared;let actualPort,closed=false,lastState='ready';
 const verifySources=async()=>{for(const r of [config.sourcePlan,config.client,...(config.baselineClient?[config.baselineClient]:[]),...(config.candidateBinding?[config.candidateBinding]:[]),...(config.sourceClientBinding?[config.sourceClientBinding,...config.sourceClientModules]:[]),config.bundle.javascript,...config.bundle.dependencies])await fileRecord(r.path,{expected:r});};
 const server=http.createServer(async(req,res)=>{try{
  const origin='http://127.0.0.1:'+actualPort;need(req.headers.host==='127.0.0.1:'+actualPort,'Local benchmark host required');const route=new URL(req.url,origin).pathname;res.setHeader('Cache-Control','no-store');
  if(req.method==='POST'&&['/result','/partial'].includes(route)){
   need(req.headers.origin===origin&&!closed,'Fresh same-origin benchmark result required');let bytes='';for await(const chunk of req){bytes+=chunk;need(bytes.length<=20*1024*1024,'Bounded benchmark report required');}
   const input=JSON.parse(bytes);need(input.token===config.token,'Benchmark token differs');const report=input.report;await verifySources();
   if(route==='/partial'){need(report?.complete===false,'Explicit failed benchmark required');await freshJson(path.join(out,'partial-result.json'),report);lastState='partial';res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({preserved:true,visualAccepted:false,performanceAccepted:false}));}
   const check=validatePublicBenchmark(report,config),summary={firstFrameAfterLoad:report.firstFrameAfterLoad,load:report.load,environment:report.environment,cases:report.cases.map(c=>({id:c.id,warmup:c.warmup,...summarizePublicBenchmark(c.samples),actualRafSubmissionGapMs:c.actualRafSubmissionGapMs,actualSubmitGapMs:c.actualSubmitGapMs,queryBackpressureCallbacks:c.queryBackpressureCallbacks,cadenceSkippedCallbacks:c.cadenceSkippedCallbacks})),visibilityChanges:report.visibilityChanges,...check};
   await freshJson(path.join(out,'result.json'),report);await freshJson(path.join(out,'summary.json'),summary);closed=true;lastState='complete';res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({saved:true,summary}));
  }
  need(req.method==='GET','Unsupported benchmark request');
  if(route==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(publicBenchmarkHtml);}
  if(route==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(javascript);}
  if(route==='/config'){await verifySources();res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(config));}
  if(route==='/state'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({state:lastState,complete:closed,archive:config.archive.sha256,client:config.client.sha256,cases:config.jobs.length}));}
  need(route==='/archive','Unknown benchmark source');await fileRecord(config.archive.path,{expected:config.archive,packOutput:true});res.setHeader('Content-Type','application/octet-stream');return res.end(await fs.readFile(config.archive.path));
 }catch(error){res.writeHead(400,{'Content-Type':'text/plain'});res.end(error.message);}});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(options.port??60936,'127.0.0.1',resolve);});actualPort=server.address().port;
 const state={url:'http://127.0.0.1:'+actualPort+'/',cases:config.jobs.length,out,awaitingExplicitButton:true};await freshJson(path.join(out,'server.json'),state);return{server,...state};
}

if(process.argv[1]&&path.resolve(process.argv[1])===import.meta.filename){const {values:o}=parseArgs({options:{...Object.fromEntries(['reference-root','source-run','source-build','client','client-source-binding','candidate-binding','historical-capture-binding','historical-capture-result','output-dir','port'].map(k=>[k,{type:'string'}])),'historical-run':{type:'boolean'}},strict:true});need(o['reference-root']&&o['output-dir'],'Explicit project root and fresh output required');const r=await servePublicBenchmark({root:o['reference-root'],runPath:o['source-run'],buildPath:o['source-build'],clientPath:o.client,sourceBindingPath:o['client-source-binding'],candidateBindingPath:o['candidate-binding'],historicalCaptureBindingPath:o['historical-capture-binding'],historicalCaptureResultPath:o['historical-capture-result'],historicalRun:Boolean(o['historical-run']),outputDir:o['output-dir'],port:Number(o.port??60936)});console.log(JSON.stringify({url:r.url,cases:r.cases,out:r.out,awaitingExplicitButton:true}));}
