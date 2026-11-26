import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const desktop = fileURLToPath(new URL('..', import.meta.url));
const root = path.dirname(desktop);
const native = path.join(desktop, 'src-tauri');
const resources = path.join(native, 'resources');
const binaries = path.join(native, 'binaries');
for (const dest of [resources, binaries]) mkdirSync(dest, { recursive: true });
await build({ entryPoints: [path.join(desktop, 'sidecar/main.ts')], outfile: path.join(resources, 'agent.mjs'), bundle: true, platform: 'node', target: 'node24', format: 'esm', legalComments: 'eof' });

const version = '24.22.3';
const runtime = process.env.YUEPIAN_NODE_BINARY || process.execPath;
const [actualVersion, platform, arch] = JSON.parse(execFileSync(runtime, ['-p', 'JSON.stringify([process.versions.node, process.platform, process.arch])'], { encoding: 'utf8' }));
if (actualVersion !== version) throw new Error('Use the official Node.js ' + version + ' runtime (or set YUEPIAN_NODE_BINARY to its executable).');
const triple = platform === 'win32' && arch === 'x64' ? 'x86_64-pc-windows-msvc'
  : platform === 'darwin' && arch === 'arm64' ? 'aarch64-apple-darwin'
  : platform === 'darwin' && arch === 'x64' ? 'x86_64-apple-darwin' : undefined;
if (!triple) throw new Error('Unsupported desktop build platform ' + platform + '-' + arch);
if (platform === 'darwin') {
  const linked = execFileSync('otool', ['-L', runtime], { encoding: 'utf8' }).trimEnd().split('\n').slice(1);
  if (linked.some(line => !/^\s*\/(System\/Library|usr\/lib)\//.test(line))) throw new Error('Use a standalone official Node.js binary. This binary links local libraries.');
}
const sidecar = path.join(binaries, 'yuepian-node-' + triple + (platform === 'win32' ? '.exe' : ''));
copyFileSync(runtime, sidecar);
chmodSync(sidecar, 0o755);
copyFileSync(path.join(desktop, 'licenses', 'NODE-' + version + '.txt'), path.join(resources, 'NODE-LICENSE'));

execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--config', 'desktop/ui/vite.config.ts'], { cwd: root, stdio: 'inherit' });
