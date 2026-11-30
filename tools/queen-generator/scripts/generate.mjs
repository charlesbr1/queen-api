#!/usr/bin/env node
/** Public photo -> own measured observations -> current stable portrait. */
import {main} from '../lib/portrait-build/cli.mjs';
import {safeError} from '../lib/photo-pipeline/lib/errors.mjs';
main(process.argv.slice(2)).catch(error=>{
  const safe=safeError(error);
  console.error(JSON.stringify({error:safe.code,message:safe.message,headOnly:false,productionAccepted:false}));
  process.exitCode=safe.code==='CANCELLED'?130:1;
});
