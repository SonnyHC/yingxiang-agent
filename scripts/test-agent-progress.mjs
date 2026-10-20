import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { syntheticAuthBindings } from '../tests/auth-fixture.mjs';
mkdirSync('.sites-runtime', { recursive: true });
await build({
  entryPoints: ['tests/agent-progress.test.ts'], outfile: '.sites-runtime/agent-progress.test.mjs', bundle: true, platform: 'node', format: 'esm',
  plugins: [{ name: 'offline-worker-environment', setup(build) {
    build.onResolve({ filter: /^cloudflare:workers$/ }, () => ({ path: 'worker-env', namespace: 'offline' }));
    build.onLoad({ filter: /.*/, namespace: 'offline' }, () => ({ contents: `export const env = { ...${JSON.stringify(syntheticAuthBindings)}, MODEL_PIPELINE: "dual", VISION_PROVIDER: "qwen", VISION_API_KEY: "synthetic-test-key-not-real", REVIEW_PROVIDER: "deepseek", REVIEW_API_KEY: "synthetic-review-not-real", REVIEW_IMAGE_INPUT: "false" };`, loader: 'js' }));
  } }],
});
const run = spawnSync(process.execPath, ['--test', '.sites-runtime/agent-progress.test.mjs'], { stdio: 'inherit' });
process.exit(run.status ?? 1);
