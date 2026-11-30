#!/usr/bin/env node
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {generateQueenHead, preflightQueenHead, loadLocalManifest, STAGES, RAW_STAGES, OBSERVED_STAGES, EXPRESSION_STAGES, LOWER_GRID_STEPS, STABLE_STEPS} from './index.mjs';
import {requireThat, safeError} from './lib/errors.mjs';
import {requireObservedPhotoRecipe} from './lib/observed-policy.mjs';

export function parseArgs(args) {
  const options={};
  for(let i=0;i<args.length;i++) {
    const flag=args[i];
    requireThat(['--help','--check','--resume','--manifest','--photo','--output-dir','--until'].includes(flag) && !Object.hasOwn(options,flag),'CLI','Unknown or repeated flag');
    if(['--help','--check','--resume'].includes(flag)) options[flag]=true;
    else {requireThat(typeof args[i+1]==='string' && !args[i+1].startsWith('--'),'CLI','Missing flag value');options[flag]=args[++i];}
  }
  if(!options['--help']) {
    requireThat(options['--photo']&&options['--output-dir'],'CLI','Photo and output directory are required');
    requireThat(!options['--until']||[...STAGES,...RAW_STAGES,...OBSERVED_STAGES,...EXPRESSION_STAGES,...LOWER_GRID_STEPS,...STABLE_STEPS].includes(options['--until']),'CLI','Unknown terminal stage');
  }
  return options;
}
export async function main(args=process.argv.slice(2), {observedOnly=false}={}) {
  const flags=parseArgs(args);
  if(flags['--help']) {console.log('queen-head-photo --manifest LOCAL.json --photo SOURCE.png --output-dir FRESH [--check] [--resume] [--until STAGE]\nManifest may also come from QUEEN_HEAD_MANIFEST. --check hashes local inputs only. Outputs are diagnostic observed heads, optionally with native expression tracks; never productionAccepted.');return;}
  const {runtime,template}=await loadLocalManifest(flags['--manifest']);
  if(observedOnly) requireObservedPhotoRecipe(runtime);
  runtime.resume=flags['--resume']??false;
  if(flags['--until']) runtime.until=flags['--until'];
  const controller=new AbortController();
  const stop=()=>controller.abort();process.once('SIGINT',stop);process.once('SIGTERM',stop);
  try {
    const options={photo:path.resolve(flags['--photo']),outputDir:path.resolve(flags['--output-dir']),runtime,template,signal:controller.signal};
    const result=flags['--check']?await preflightQueenHead(options):await generateQueenHead({...options,onProgress:event=>process.stderr.write(JSON.stringify(event)+'\n')});
    console.log(JSON.stringify(result,null,2));
    if(result.status==='blocked') process.exitCode=2;
  } finally {process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) main().catch(error=>{
  const safe=safeError(error);console.error(JSON.stringify({error:safe.code,message:safe.message,headOnly:true,productionAccepted:false}));
  process.exitCode=safe.code==='CANCELLED'?130:1;
});
