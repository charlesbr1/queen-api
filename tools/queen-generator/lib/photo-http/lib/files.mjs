import fs from 'node:fs/promises';
import {constants,createReadStream} from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {ensure} from './errors.mjs';

export const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export function inside(root,file) {const rel=path.relative(root,file);return rel!==''&&rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel);}
export async function noLinks(file,{missing=false}={}) {
  let cursor=path.parse(path.resolve(file)).root;
  for(const part of path.resolve(file).split(path.sep).filter(Boolean)) {
    cursor=path.join(cursor,part);let stat;
    try{stat=await fs.lstat(cursor);}catch(error){if(missing&&error.code==='ENOENT')return;throw error;}
    ensure(!stat.isSymbolicLink(),'SYMLINK','Symbolic links are forbidden at this boundary');
  }
}
export async function localRoot(file) {
  ensure(typeof file==='string'&&path.isAbsolute(file)&&!file.includes('\0'),'CONFIG','Explicit canonical writeRoot required');
  await noLinks(file);ensure((await fs.stat(file)).isDirectory(),'CONFIG','writeRoot must already exist');return path.resolve(file);
}
export async function privateDirectory(file) {
  await noLinks(file,{missing:true});
  try{await fs.mkdir(file,{mode:0o700});}catch(error){if(error.code!=='EEXIST')throw error;}
  const stat=await fs.lstat(file);
  ensure(stat.isDirectory()&&!stat.isSymbolicLink()&&(stat.mode&0o777)===0o700&&(typeof process.getuid!=='function'||stat.uid===process.getuid()),'PRIVATE_DIRECTORY','Private log directory must be owned by this user with mode 0700');
}
export async function readBounded(file,limit,{expected,privateMode=false}={}) {
  await noLinks(file);
  const handle=await fs.open(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
  try {
    const before=await handle.stat();
    ensure(before.isFile()&&before.size>0&&before.size<=limit,'FILE_LIMIT','Local file exceeds the allowed bounds');
    if(privateMode)ensure((before.mode&0o777)===0o600&&(typeof process.getuid!=='function'||before.uid===process.getuid()),'TOKEN_FILE','Token file must be owned by this user with mode 0600');
    const bytes=Buffer.alloc(before.size+1);let used=0;
    while(used<bytes.length){const n=await handle.read(bytes,used,bytes.length-used,null);if(!n.bytesRead)break;used+=n.bytesRead;}
    const after=await handle.stat();
    ensure(used===before.size&&after.size===before.size&&after.mtimeMs===before.mtimeMs&&after.ctimeMs===before.ctimeMs,'FILE_CHANGED','Local file changed while being checked');
    const result=bytes.subarray(0,used),hash=sha(result);
    if(expected)ensure(digest(expected.sha256)&&expected.sha256===hash&&(expected.bytes===undefined||expected.bytes===used),'OUTPUT_CHANGED','Diagnostic archive hash or length differs',409);
    return {bytes:result,sha256:hash,length:used};
  } finally {await handle.close();}
}
export async function readTokenFile(file) {
  ensure(typeof file==='string'&&path.isAbsolute(file),'TOKEN_FILE','Explicit local token file required');
  const {bytes}=await readBounded(file,512,{privateMode:true});
  const token=bytes.toString('utf8').replace(/\r?\n$/,'');
  ensure(/^[!-~]{32,256}$/.test(token),'TOKEN_FILE','Token must contain 32–256 printable ASCII characters without whitespace');
  return token;
}
export async function verifyBounded(file,limit,expected) {
  await noLinks(file);const handle=await fs.open(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
  try {
    const before=await handle.stat();ensure(before.isFile()&&before.size>0&&before.size<=limit,'FILE_LIMIT','Local file exceeds the allowed bounds');
    const hash=createHash('sha256');let bytes=0;
    for await(const chunk of createReadStream('',{fd:handle.fd,autoClose:false,highWaterMark:256*1024})) {bytes+=chunk.length;ensure(bytes<=limit,'FILE_LIMIT','Archive exceeds its byte limit');hash.update(chunk);}
    const after=await handle.stat();ensure(bytes===before.size&&after.size===bytes&&before.mtimeMs===after.mtimeMs&&before.ctimeMs===after.ctimeMs,'FILE_CHANGED','Archive changed while being checked');
    const sha256=hash.digest('hex');ensure(digest(expected.sha256)&&sha256===expected.sha256,'OUTPUT_CHANGED','Diagnostic archive hash differs',409);return {sha256,length:bytes};
  } finally {await handle.close();}
}
export async function appendPrivate(file,value) {
  await noLinks(file);
  const handle=await fs.open(file,constants.O_WRONLY|constants.O_APPEND|(constants.O_NOFOLLOW??0));
  try {const stat=await handle.stat();ensure(stat.isFile()&&(stat.mode&0o777)===0o600,'PRIVATE_LOG','Private job log is invalid');await handle.writeFile(JSON.stringify(value)+'\n');}
  finally {await handle.close();}
}
