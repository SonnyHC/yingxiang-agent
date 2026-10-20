import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const runtime = join(root, '.sites-runtime');
mkdirSync(runtime, { recursive: true });
const outfile = join(runtime, 'auth.test.mjs');

// Bundle the real auth implementation and route handlers against empty,
// test-owned bindings. Never load .dev.vars, provider secrets, or a server.
await build({
  absWorkingDir: root,
  entryPoints: ['tests/auth.test.ts'],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  plugins: [{
    name: 'offline-auth-environment',
    setup(build) {
      build.onResolve({ filter: /^cloudflare:workers$/ }, args => ({
        path: args.path,
        namespace: 'offline-auth',
      }));
      build.onLoad({ filter: /.*/, namespace: 'offline-auth' }, () => ({
        contents: 'export const env = Object.create(null);', loader: 'js',
      }));
    },
  }],
});
const run = spawnSync(process.execPath, ['--test', outfile], { stdio: 'inherit' });
if (run.error) console.error(run.error.message);
process.exit(run.status ?? 1);
