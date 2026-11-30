#!/usr/bin/env node
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createQueenHeadServer,readTokenFile,loadCore} from './index.mjs';
import {ensure,publicError} from './lib/errors.mjs';
import {generatePortrait} from '../portrait-build/generate.mjs';
import {requireObservedPhotoRecipe} from '../photo-pipeline/lib/observed-policy.mjs';

export function parseArgs(args) {
  const result={port:8787};const seen=new Set();
  for(let i=0;i<args.length;i++) {
    const flag=args[i];ensure(['--help','--manifest','--port','--token-file','--allowed-origin','--until'].includes(flag)&&!seen.has(flag),'CLI','Unknown or repeated launcher option');seen.add(flag);
    if(flag==='--help'){result.help=true;continue;}
    ensure(typeof args[i+1]==='string'&&!args[i+1].startsWith('--'),'CLI','Missing launcher option value');const value=args[++i];
    if(flag==='--port'){ensure(/^(0|[1-9]\d*)$/.test(value)&&Number(value)<=65535,'CLI','Port must be 0–65535');result.port=Number(value);}
    else result[flag.slice(2)]=value;
  }
  if(!result.help)ensure(result.manifest&&result['token-file'],'CLI','Local manifest and private token file are required');return result;
}
export async function main(args=process.argv.slice(2), {observedOnly=false,currentPortrait=false}={}) {
  const options=parseArgs(args);
  if(options.help){console.log(`${currentPortrait?'queen-generator-api':'queen-head-http'} --manifest LOCAL.json --port 8787 --token-file PRIVATE_0600 [--allowed-origin http://localhost:3000]${currentPortrait?'':' [--until STAGE]'}\nBinds only 127.0.0.1. Port 0 requests an ephemeral loopback port. Token values are never printed.`);return;}
  const token=await readTokenFile(path.resolve(options['token-file']));
  const core=await loadCore(),{runtime,template}=await core.loadLocalManifest(path.resolve(options.manifest));
  if(observedOnly) requireObservedPhotoRecipe(runtime);
  if(currentPortrait)ensure(!options.until,'CLI','Current portrait API requires the complete pipeline');
  const generate=currentPortrait?generatePortrait:undefined;
  const api=await createQueenHeadServer({runtime,template,token,allowedOrigin:options['allowed-origin'],until:options.until,
    ...(currentPortrait?{generate,portraitMode:true}:{})});
  let resolveStopped;const stopped=new Promise(resolve=>{resolveStopped=resolve;});
  const stop=()=>{api.stop().then(resolveStopped,resolveStopped);};
  process.once('SIGINT',stop);process.once('SIGTERM',stop);
  try {
    const address=await api.listen(options.port);
    console.log(JSON.stringify({...address,diagnostic:true,headOnly:!runtime.recipe?.expressionTracks,productionAccepted:false}));
    await stopped;
  } finally {process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);await api.stop();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().catch(error=>{console.error(JSON.stringify({error:publicError(error),headOnly:true,productionAccepted:false}));process.exitCode=1;});
