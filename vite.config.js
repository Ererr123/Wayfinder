import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

// Absolute globs: a bare **/data/** would also hide public/data and src/js/data.
const root = fileURLToPath(new URL('.', import.meta.url)).replaceAll('\\', '/');

export default defineConfig({
  base: './',
  build: { target: 'es2022', sourcemap: false },
  preview: { host: '127.0.0.1' },
  server: { watch: { ignored: [`${root}data/**`, `${root}.claude/**`, `${root}tests/**`] } },
});
