import { context } from 'esbuild';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const help = 'Usage: node examples/browser/serve.mjs [--port 4173 | --check]';
const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--help') {
  console.log(help);
  process.exit(0);
}
const check = args.length === 1 && args[0] === '--check';
const validPort = args.length === 2 && args[0] === '--port' && /^(0|[1-9]\d{0,4})$/.test(args[1]) && Number(args[1]) <= 65535;
if (args.length && !check && !validPort) throw new Error(help);
const port = validPort ? Number(args[1]) : 4173;
const source = fileURLToPath(new URL('.', import.meta.url));
const directory = await mkdtemp(path.join(tmpdir(), 'queen-viewer-'));
let build;
try {
  await Promise.all(['index.html', 'viewer.css'].map(file => copyFile(path.join(source, file), path.join(directory, file))));
  build = await context({
    entryPoints: [path.join(source, 'viewer.mjs')],
    outfile: path.join(directory, 'viewer.js'),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
  });
  await build.rebuild();
  if (check) {
    console.log('Queen browser example bundled successfully.');
  } else {
    const listener = await build.serve({ host: '127.0.0.1', port, servedir: directory });
    console.log(`Queen portrait viewer: http://127.0.0.1:${listener.port}/`);
    await new Promise(resolve => {
      process.once('SIGINT', resolve);
      process.once('SIGTERM', resolve);
    });
  }
} finally {
  await build?.dispose();
  await rm(directory, { recursive: true, force: true });
}
