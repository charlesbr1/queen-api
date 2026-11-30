/** Bind each real render to its declared reader. The candidate may require a
 * new format extension; reference archives retain their validated V1 reader. */
export function reviewReaderKey(task, hashes) {
 const key=task.reader??'reference';
 if(!['reference','candidate'].includes(key)||!hashes[key]||task.clientSha256!==hashes[key])
  throw Error('Review task reader does not match its bound client');
 return key;
}
