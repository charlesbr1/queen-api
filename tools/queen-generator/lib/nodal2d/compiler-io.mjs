import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {requireThat} from './schema.mjs';
import {readEncodedImageDimensions} from './container-v2.mjs';
const JSON_LIMIT=2*1024*1024,FILE_LIMIT=8*1024*1024;
const sha256=b=>createHash('sha256').update(b).digest('hex');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
function reference(r) {
  requireThat(r && typeof r === 'object' && !Array.isArray(r),'Expected file reference');
  requireThat(typeof (r.file ?? r.path) === 'string','Missing file path');
  r = {...r,file:r.file ?? r.path};
  requireThat(typeof r.file === 'string' && r.file.length > 0 && digest(r.sha256) && Number.isSafeInteger(r.bytes) && r.bytes > 0, 'Invalid file/hash reference');
}
async function inputFile(file, limit) {
  requireThat(typeof file === 'string' && file.length > 0, 'Missing input file');
  requireThat(!/\.(?:p|queen)$/i.test(file), 'Avatar .p/.queen inputs are forbidden');
  const resolved = await fs.realpath(file);
  requireThat(!/\.(?:p|queen)$/i.test(resolved), 'Avatar .p/.queen inputs are forbidden');
  const handle = await fs.open(resolved,'r');
  try {
    const stat = await handle.stat();
    requireThat(stat.isFile() && stat.size > 0 && stat.size <= limit, 'Input file size limit');
    // Bounded read even if another process changes the file after stat().
    const buffer = Buffer.alloc(stat.size + 1);
    let used = 0;
    while (used < buffer.length) {
      const {bytesRead} = await handle.read(buffer,used,buffer.length-used,null);
      if (!bytesRead) break;
      used += bytesRead;
    }
    requireThat(used === stat.size, 'Input changed while reading');
    const bytes = buffer.subarray(0,used);
    return {file:resolved,bytes,sha256:sha256(bytes)};
  } finally { await handle.close(); }
}
async function jsonFile(file) {
  const result = await inputFile(file,JSON_LIMIT);
  return {...result,dir:path.dirname(result.file),value:JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(result.bytes))};
}
async function checked(r, dir, limit = FILE_LIMIT) {
  reference(r);
  const file = r.file ?? r.path;
  const result = await inputFile(path.resolve(dir,file),limit);
  requireThat(result.bytes.length === r.bytes && result.sha256 === r.sha256, 'Input hash/length mismatch: '+file);
  return result;
}

function dimensions(bytes, file, size) {
  const ext = path.extname(file).toLowerCase();
  requireThat(ext === '.png' || ext === '.webp', 'Only PNG/WebP observation images supported');
  const d = readEncodedImageDimensions(bytes,ext === '.png' ? 'image/png' : 'image/webp');
  requireThat(same([d.width,d.height],size), 'Observation image dimensions mismatch');
}

async function absent(file) {
  try { await fs.lstat(file); } catch(e) { if(e.code === 'ENOENT') return;throw e; }
  throw new Error('Output already exists: '+file);
}
async function publish(output,bytes,receiptFile,receipt) {
  const dir = path.dirname(output);
  await fs.mkdir(dir,{recursive:true});
  await absent(output);await absent(receiptFile);
  const token = randomUUID(),a = path.join(dir,'.queen-'+token+'.tmp'),b = path.join(dir,'.receipt-'+token+'.tmp');
  let linkedOutput = false;
  try {
    for (const [file,data] of [[a,bytes],[b,Buffer.from(JSON.stringify(receipt,null,2)+'\n')]]) {
      const h = await fs.open(file,'wx',0o644);
      try { await h.writeFile(data);await h.sync(); } finally { await h.close(); }
    }
    // Hard links publish complete files atomically and fail if either name exists.
    // They avoid POSIX rename's overwrite semantics. The pair is not a transaction.
    await fs.link(a,output);linkedOutput = true;
    await fs.link(b,receiptFile);
  } catch(e) {
    if (linkedOutput) {
      const [created,current] = await Promise.all([fs.stat(a),fs.lstat(output)]);
      if(created.ino === current.ino && created.dev === current.dev) await fs.unlink(output);
    }
    throw e;
  } finally { await fs.rm(a,{force:true});await fs.rm(b,{force:true}); }
}

// Shared bounded file/provenance IO for the observation-driven compiler.
export {inputFile,jsonFile,checked,dimensions,absent,publish};
