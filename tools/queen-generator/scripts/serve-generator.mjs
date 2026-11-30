#!/usr/bin/env node
/** Public loopback API for the complete current portrait generator.
 * A validated download still requires external visual review with the current
 * client; this transport neither renders portraits nor certifies appearance.
 * Routes and authentication: docs/http-api.md. */
import {main} from '../lib/photo-http/cli.mjs';
import {publicError} from '../lib/photo-http/lib/errors.mjs';
main(process.argv.slice(2), {observedOnly:true,currentPortrait:true}).catch(error=>{
  console.error(JSON.stringify({error:publicError(error),headOnly:false,productionAccepted:false}));
  process.exitCode=1;
});
