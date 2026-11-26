import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const workspace = fileURLToPath(new URL('../../', import.meta.url));

export default defineConfig({
  root: fileURLToPath(new URL('./', import.meta.url)),
  publicDir: fileURLToPath(new URL('../../public/', import.meta.url)),
  resolve: { alias: { '@': workspace } },
  css: { postcss: workspace },
  plugins: [react()],
  server: { host: '127.0.0.1', port: 1420, strictPort: true, fs: { allow: [workspace] } },
  build: { outDir: 'dist', emptyOutDir: true, target: ['chrome105', 'safari16.4'] },
});
