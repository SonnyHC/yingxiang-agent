import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const bundleDir = fileURLToPath(new URL('../src-tauri/target/release/bundle/', import.meta.url));
const asset = (subdir, suffix) => {
  const dir = path.join(bundleDir, subdir);
  const names = readdirSync(dir).filter(name => name.endsWith(suffix));
  assert.equal(names.length, 1, 'expected one ' + suffix + ' in ' + dir);
  return path.join(dir, names[0]);
};
let node, agent;
const directory = mkdtempSync(path.join(os.tmpdir(), 'yuepian-install-'));
try {
  if (process.platform === 'darwin') {
    const dmg = asset('dmg', '.dmg');
    execFileSync('hdiutil', ['verify', dmg], { stdio: 'inherit' });
    const mount = path.join(directory, 'mounted');
    execFileSync('hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mount, dmg]);
    try {
      const app = path.join(mount, readdirSync(mount).find(name => name.endsWith('.app')));
      execFileSync('codesign', ['--verify', '--deep', '--strict', app]);
      node = path.join(app, 'Contents', 'MacOS', 'yuepian-node');
      agent = path.join(app, 'Contents', 'Resources', 'agent.mjs');
      checkOperation();
    } finally { execFileSync('hdiutil', ['detach', mount]); }
  } else if (process.platform === 'win32') {
    const install = path.join(directory, 'application');
    execFileSync(asset('nsis', '.exe'), ['/S', '/D=' + install], { timeout: 120_000 });
    node = path.join(install, 'yuepian-node.exe');
    agent = path.join(install, 'agent.mjs');
    try { checkOperation(); }
    finally {
      const uninstall = path.join(install, 'uninstall.exe');
      if (existsSync(uninstall)) execFileSync(uninstall, ['/S', '_?=' + install], { timeout: 90_000 });
    }
  } else throw new Error('Unsupported test platform.');
} finally { rmSync(directory, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }); }

function checkOperation() {
  const msg = { method: 'analyze', input: { bodyPart: '胸部', mode: 'demo' }, installId: randomUUID() };
  const stdout = execFileSync(node, [agent], { input: JSON.stringify(msg), encoding: 'utf8', timeout: 20_000 });
  const result = JSON.parse(stdout);
  assert.equal(result.type, 'result');
  assert.equal(result.data.mode, 'demo');
  assert.ok(result.data.report.draft.length);
  console.log('Packaged runtime and resources produced the offline teaching report.');
}
