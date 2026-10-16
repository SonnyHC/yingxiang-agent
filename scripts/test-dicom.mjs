import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
mkdirSync('.sites-runtime', { recursive: true });
await build({ entryPoints: ['tests/dicom.test.ts'], outfile: '.sites-runtime/dicom.test.mjs', bundle: true, platform: 'node', format: 'esm' });
const run = spawnSync(process.execPath, ['--test', '.sites-runtime/dicom.test.mjs'], { stdio: 'inherit' });
process.exit(run.status ?? 1);
