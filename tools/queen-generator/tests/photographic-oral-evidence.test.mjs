import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {readPhotographicLipSupport} from '../lib/portrait-build/photographic-oral-evidence.mjs';

test('reviewed exteriors replace only their own photometric evidence',async t=>{
 const directory=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'queen-lip-support-')));
 t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const hashes=Array.from({length:9},(_,i)=>String(i).repeat(64));
 const anchor={referenceRgbSha256:hashes[0],evidenceSha256:'e'.repeat(64),nodes:hashes.map(sourceRgbSha256=>({sourceRgbSha256}))};
 const support=hashes.slice(1).map(sourceRgbSha256=>({sourceRgbSha256}));
 const write=rows=>fs.writeFile(path.join(directory,'lip-support.json'),JSON.stringify({schema:'queen.photographic-outer-lip-support.v1',referenceRgbSha256:anchor.referenceRgbSha256,evidenceSha256:anchor.evidenceSha256,outerLipSupport:rows}));
 const read=reviewedRows=>readPhotographicLipSupport(directory,{anchors:[anchor]},{reviewedRows});
 await write(support);assert.deepEqual(await read([]),support);
 const reviewed={rgb:{sha256:hashes[1]},observedExternalLipBoundary:{sourceRgbSha256:hashes[1],fullContourReviewed:true}};
 await write(support.slice(1));assert.deepEqual(await read([reviewed]),support.slice(1));
 await assert.rejects(read([]),/Every unreviewed/);
 await assert.rejects(read([{...reviewed,observedExternalLipBoundary:{...reviewed.observedExternalLipBoundary,fullContourReviewed:false}}]),/Every unreviewed/);
 await assert.rejects(read([reviewed,reviewed]),/Duplicate or foreign/);
 await assert.rejects(read([{...reviewed,rgb:{sha256:hashes[2]}}]),/Duplicate or foreign/);
 await write(support);await assert.rejects(read([reviewed]),/Every unreviewed/);
});
