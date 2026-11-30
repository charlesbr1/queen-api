import fs from 'node:fs/promises';

/** Versioned style exports own both their binary and their audit report. */
export async function assertNewStyleFiles(out) {
 for(const file of [out,out+'.json']){
  try{await fs.lstat(file);throw Error('Output exists: '+file+'; choose a new versioned name');}
  catch(error){if(error.code!=='ENOENT')throw error;}
 }
}
