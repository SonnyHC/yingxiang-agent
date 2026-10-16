import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const runtime = join(root, '.sites-runtime');
mkdirSync(runtime, { recursive: true });
const outfile = join(runtime, 'radiography.test.mjs');
await build({
  absWorkingDir: root,
  entryPoints: ['tests/radiography.test.ts'],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
});
const run = spawnSync(process.execPath, ['--test', outfile], { stdio: 'inherit' });
if (run.error) console.error(run.error.message);
process.exit(run.status ?? 1);
