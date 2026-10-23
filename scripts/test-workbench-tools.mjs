import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
mkdirSync('.sites-runtime', { recursive: true });
await build({ entryPoints: ['tests/workbench-tools.test.ts'], outfile: '.sites-runtime/workbench-tools.test.mjs', bundle: true, platform: 'node', format: 'esm', packages: 'external' });
const run = spawnSync(process.execPath, ['--test', '.sites-runtime/workbench-tools.test.mjs'], { stdio: 'inherit' });
process.exit(run.status ?? 1);
