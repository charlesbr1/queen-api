import fs from 'node:fs/promises';
import {constants, createReadStream} from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {requireThat} from './errors.mjs';

export const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(k => JSON.stringify(k)+':'+canonical(value[k])).join(',') + '}';
  requireThat(value !== undefined && (typeof value !== 'number' || Number.isFinite(value)), 'CONFIG', 'Recipe must contain finite JSON values');
  return JSON.stringify(value);
}
export const fingerprint = value => sha(Buffer.from(canonical(value)));
export function within(root, file) {
  const relative = path.relative(root, file);
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
}
export function noPack(file) {
  requireThat(typeof file === 'string' && file.length > 0 && !file.includes('\0') &&
    !file.split(/[\\/]/).some(p => /\.(p|queen)$/i.test(p)), 'PACK_INPUT', 'Avatar packs are forbidden as input');
}
export async function noLinks(file, {missing = false} = {}) {
  const absolute = path.resolve(file), parts = absolute.split(path.sep).filter(Boolean);
  let cursor = path.parse(absolute).root;
  for (const part of parts) {
    cursor = path.join(cursor, part);
    let stat;
    try { stat = await fs.lstat(cursor); } catch (error) { if (missing && error.code === 'ENOENT') return; throw error; }
    requireThat(!stat.isSymbolicLink(), 'SYMLINK', 'Symbolic links are forbidden at this boundary');
  }
}
export async function directory(file) {
  noPack(file); await noLinks(file);
  requireThat((await fs.lstat(file)).isDirectory(), 'CONFIG', 'Expected a local directory');
  return path.resolve(file);
}
export async function fileRecord(file, {packOutput = false, executable = false, limit = Infinity, expected} = {}) {
  if (!packOutput) noPack(file);
  // Interpreters and local model-cache files often have legitimate symlinks.
  // Only explicitly configured executables get this exception; sources and
  // artifact references never do. Resolve and reject pack aliases before opening.
  if (!executable) await noLinks(file);
  const resolved = await fs.realpath(file);
  if (!packOutput) noPack(resolved);
  const handle = await fs.open(resolved, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const initial = await handle.stat();
    requireThat(initial.isFile() && (initial.size > 0 || expected?.bytes === 0) && initial.size <= limit, 'FILE_LIMIT', 'Local file is empty, invalid or too large');
    if (executable) await fs.access(resolved, constants.X_OK);
    const hash = createHash('sha256'); let bytes = 0;
    for await (const chunk of createReadStream('', {fd: handle.fd, autoClose: false})) {
      bytes += chunk.length; requireThat(bytes <= limit, 'FILE_LIMIT', 'Local file exceeds size limit'); hash.update(chunk);
    }
    const final = await handle.stat();
    requireThat(initial.size === bytes && final.size === bytes && initial.mtimeMs === final.mtimeMs && initial.ctimeMs === final.ctimeMs,
      'CHANGED', 'Local file changed while being checked');
    const record = {path: path.resolve(file), sha256: hash.digest('hex'), bytes};
    if (expected) requireThat(record.sha256 === expected.sha256 && (expected.bytes === undefined || record.bytes === expected.bytes), 'HASH_MISMATCH', 'Local file hash or length differs');
    return record;
  } finally { await handle.close(); }
}
export async function readJson(file, options = {}) {
  const record = await fileRecord(file, {limit: 2 * 1024 * 1024, ...options});
  const bytes = await fs.readFile(file);
  requireThat(sha(bytes) === record.sha256, 'CHANGED', 'JSON changed while being read');
  let value;
  try { value = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes)); }
  catch { requireThat(false, 'INVALID_JSON', 'Expected bounded UTF-8 JSON'); }
  return {record, value};
}
export async function freshJson(file, value) {
  await noLinks(path.dirname(file));
  await fs.writeFile(file, JSON.stringify(value, null, 2)+'\n', {flag:'wx', mode:0o600});
}
export async function replaceState(file, value) {
  await noLinks(file, {missing:true});
  const temporary = file + '.' + randomUUID() + '.tmp';
  await freshJson(temporary, value);
  try { await fs.rename(temporary, file); } finally { await fs.rm(temporary, {force:true}); }
}
export async function tree(root, {packOutput = false, skip = []} = {}) {
  await noLinks(root); const results = [];
  async function walk(dir) {
    for (const entry of (await fs.readdir(dir, {withFileTypes:true})).sort((a,b) => a.name.localeCompare(b.name))) {
      const absolute = path.join(dir,entry.name), relative = path.relative(root,absolute);
      if (skip.includes(relative) || skip.includes(entry.name)) continue;
      if (!packOutput) noPack(absolute);
      requireThat(!entry.isSymbolicLink(), 'SYMLINK', 'Tree contains a symbolic link');
      if (entry.isDirectory()) await walk(absolute);
      else {
        requireThat(entry.isFile(), 'FILE_LIMIT', 'Tree contains a special file');
        // Empty logs/cache files are inventory items too; they are never stage inputs.
        const stat = await fs.lstat(absolute);
        const rec = stat.size ? await fileRecord(absolute, {packOutput}) : {sha256:sha(Buffer.alloc(0)),bytes:0};
        results.push({file:relative,sha256:rec.sha256,bytes:rec.bytes});
      }
    }
  }
  await walk(root); return results;
}
export async function verifyTree(root, recorded, options = {}) {
  const actual = await tree(root, options);
  requireThat(canonical(actual) === canonical(recorded), 'CACHE_CORRUPT', 'Completed stage inventory changed; use a fresh destination');
}
export async function copyExclusive(source, destination, expected, {packOutput = false} = {}) {
  await fileRecord(source, {expected, packOutput});
  await fs.copyFile(source, destination, constants.COPYFILE_EXCL);
  return fileRecord(destination, {expected, packOutput});
}
