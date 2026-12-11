// Development preview: electron desktop/preview/main.cjs
const { app, BrowserWindow, ipcMain, nativeTheme, shell } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { tmpdir } = require('node:os');
const { mkdtempSync } = require('node:fs');

const desktop = path.resolve(__dirname, '..');
// Finder and Launch Services can start Electron with "/" as its working directory.
// Run Vite and its CSS scanners relative to this checkout.
process.chdir(path.resolve(desktop, '..'));
const operations = new Map();
let server;
let workbench;

app.setName('阅片搭子');
nativeTheme.themeSource = 'dark';
app.setPath('userData', mkdtempSync(path.join(tmpdir(), 'yuepian-preview-profile-')));

async function openWorkbench() {
  const { createServer } = await import('vite');
  server = await createServer({
    configFile: path.join(desktop, 'ui/vite.config.ts'),
    cacheDir: path.join(app.getPath('userData'), 'vite'),
    server: {
      host: '127.0.0.1', port: 0, strictPort: false, hmr: false,
      fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.dev.vars*', '**/.wrangler/**'] },
    },
    plugins: [{
      name: 'electron-preview-bridge',
      enforce: 'pre',
      resolveId(id, importer) {
        if (id === '../bridge' && importer?.startsWith(path.join(desktop, 'ui') + path.sep)) {
          return path.join(__dirname, 'bridge.ts');
        }
      },
    }],
  });
  const { build } = await import('esbuild');
  const runtime = path.join(app.getPath('userData'), 'runtime.mjs');
  await build({ entryPoints: [path.join(desktop, 'sidecar/runtime.ts')], bundle: true, platform: 'node', format: 'esm', outfile: runtime });
  const { execute, errorBody } = await import(pathToFileURL(runtime).href);
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  workbench = new BrowserWindow({
    title: '阅片搭子', backgroundColor: '#121315', width: 1440, height: 920, minWidth: 760, minHeight: 540, show: false,
    ...(process.platform === 'darwin' && { titleBarStyle: 'hiddenInset' }),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  function fromWorkbench(event) {
    return event.senderFrame === workbench?.webContents.mainFrame && new URL(event.senderFrame.url).origin === origin;
  }
  ipcMain.handle('workbench:run', async (event, id, method, input) => {
    if (!fromWorkbench(event) || !['status', 'analyze', 'chat'].includes(method) || typeof id !== 'string' || operations.has(id)) {
      throw new Error('无效的工作台操作。');
    }
    const controller = new AbortController();
    operations.set(id, controller);
    try {
      const data = await execute(method, input, progress => event.senderFrame?.send('workbench:progress', id, progress), fetch, controller.signal);
      return { data };
    } catch (error) {
      return { failure: errorBody(error) };
    } finally {
      operations.delete(id);
    }
  });
  ipcMain.on('workbench:cancel', (event, id) => {
    if (fromWorkbench(event)) operations.get(id)?.abort();
  });
  workbench.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== origin) event.preventDefault();
  });
  workbench.webContents.setWindowOpenHandler(({ url }) => {
    if (new URL(url).protocol === 'https:') void shell.openExternal(url);
    return { action: 'deny' };
  });
  workbench.once('ready-to-show', () => { workbench.show(); workbench.focus(); });
  await workbench.loadURL(origin);
  console.log('阅片搭子 Electron 预览', app.getVersion(), process.versions.electron, origin);
}

app.whenReady().then(openWorkbench).catch(error => { console.error(error); app.exit(1); });
app.on('window-all-closed', () => {
  for (const operation of operations.values()) operation.abort();
  void server?.close();
  app.quit();
});
