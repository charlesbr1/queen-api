import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewReaderKey} from '../lib/portrait-review/reader-selection.mjs';
const hashes={reference:'a'.repeat(64),candidate:'b'.repeat(64)};
test('a candidate format uses the candidate reader while the original keeps its validated reader',()=>{
 assert.equal(reviewReaderKey({reader:'candidate',clientSha256:hashes.candidate},hashes),'candidate');
 assert.equal(reviewReaderKey({reader:'reference',clientSha256:hashes.reference},hashes),'reference');
});
test('reader substitution and unbound candidate requests fail before loading the archive',()=>{
 for(const task of [{reader:'candidate',clientSha256:hashes.reference},{reader:'reference',clientSha256:hashes.candidate},{reader:'other',clientSha256:hashes.reference}])
  assert.throws(()=>reviewReaderKey(task,hashes),/bound client/);
 assert.throws(()=>reviewReaderKey({reader:'candidate',clientSha256:hashes.candidate},{reference:hashes.reference}),/bound client/);
});
test('legacy single-reader reference tasks retain their hash requirement',()=>{
 assert.equal(reviewReaderKey({clientSha256:hashes.reference},hashes),'reference');
 assert.throws(()=>reviewReaderKey({clientSha256:hashes.candidate},hashes),/bound client/);
});
