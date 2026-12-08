const { contextBridge, ipcRenderer } = require('electron');

if (process.platform === 'darwin') {
  window.addEventListener('DOMContentLoaded', () => { document.documentElement.dataset.electronTitlebar = 'inset'; });
}

contextBridge.exposeInMainWorld('workbenchPreview', {
  run: (id, method, input) => ipcRenderer.invoke('workbench:run', id, method, input),
  cancel: id => ipcRenderer.send('workbench:cancel', id),
  subscribe(id, notify) {
    const listener = (_event, operation, progress) => { if (operation === id) notify(progress); };
    ipcRenderer.on('workbench:progress', listener);
    return () => ipcRenderer.off('workbench:progress', listener);
  },
});
