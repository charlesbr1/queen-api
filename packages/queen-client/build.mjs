import { build } from 'esbuild';
import { mkdtemp, readFile, writeFile, mkdir, rm, copyFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compactReader } from './build/compact-reader.mjs';
const root = fileURLToPath(new URL('.', import.meta.url));
const headIdentity = spawnSync(process.execPath, [path.resolve(root, '../../tools/queen-generator/scripts/update-observed-head-build-identity.mjs'), '--check'], {stdio: 'inherit'});
if (headIdentity.error) throw headIdentity.error;
if (headIdentity.status !== 0) throw new Error('Observed head model identity must be regenerated and corrections revalidated');
const dist = path.join(root, 'dist'), temporary = await mkdtemp(path.join(tmpdir(), 'queen-client-types-'));
try {
  const tsc = path.resolve(root, '../../node_modules/tsc7/bin/tsc');
  const check = spawnSync(process.execPath, [tsc, '-p', path.join(root, 'tsconfig.json'), '--emitDeclarationOnly', '--outDir', temporary, '--tsBuildInfoFile', path.join(temporary, '.tsbuildinfo')], { stdio: 'inherit' });
  if (check.error) throw check.error;
  if (check.status !== 0) throw new Error('Queen client declaration build failed');
  const result = await build({absWorkingDir:root,entryPoints:['src/index.ts','src/photo-body.ts'],outdir:dist,bundle:true,splitting:true,platform:'browser',format:'esm',target:'es2022',write:false,metafile:true,plugins:[compactReader()],external:['@cercle/queen-commons','@cercle/queen-commons/*']});
  if (result.outputFiles.some(output => /queens\.buddy\.(?:compact|expressionTracks2D|nodal2D)|class QueensRenderer|class QueensObserved/.test(output.text))) throw new Error('Unsupported reader in Queen client bundle');
  await rm(dist, { recursive: true, force: true }); await mkdir(dist, { recursive: true });
  await Promise.all(result.outputFiles.map(output => writeFile(output.path, output.contents)));
  const pending=['index.d.ts','photo-body.d.ts'], copied=new Set();
  while(pending.length){
    const relative=pending.pop(); if(copied.has(relative))continue; copied.add(relative);
    const source=path.resolve(temporary,relative); if(!source.startsWith(temporary+path.sep))throw new Error('Unsafe declaration import');
    const text=await readFile(source,'utf8'), destination=path.join(dist,relative);
    await mkdir(path.dirname(destination),{recursive:true});await copyFile(source,destination);
    for(const match of text.matchAll(/(?:from\s*|import\s*\(\s*)["'](\.[^"']+)["']/g)){
      const target=path.normalize(path.join(path.dirname(relative),match[1])).replace(/\.mjs$/,'.d.mts').replace(/\.js$/,'.d.ts');
      pending.push(target);
    }
  }
} finally { await rm(temporary, { recursive: true, force: true }); }
