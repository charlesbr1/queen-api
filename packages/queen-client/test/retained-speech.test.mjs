import { build } from 'esbuild';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

const source = path.join(import.meta.dirname, 'speech');
const output = await mkdtemp(path.join(tmpdir(), 'queen-speech-tests-'));
const target = path.join(output, 'retained-tests.mjs');
try {
  const files = (await readdir(source)).filter(file => file.endsWith('.test.ts')).sort();
  // Discover all tests in one synchronous module evaluation. No later build may
  // write into the directory while an earlier test group's cleanup is running.
  await build({
    stdin: {
      contents: files.map(file => `import ${JSON.stringify('./' + file)};`).join('\n'),
      resolveDir: source,
      loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: target,
    logLevel: 'silent',
  });
  await import(pathToFileURL(target));
} catch (error) {
  await rm(output, { recursive: true, force: true });
  throw error;
}
// Registration follows the only import; every compilation has already settled.
test.after(() => rm(output, { recursive: true, force: true }));
