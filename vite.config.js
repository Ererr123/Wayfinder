import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

// Absolute globs: a bare **/data/** would also hide public/data and src/js/data.
const root = fileURLToPath(new URL('.', import.meta.url)).replaceAll('\\', '/');

// Pure-JS SGP4 only: stub out satellite.js v7's optional WASM/pthreads batch modules.
const stubSatelliteWasm = {
  name: 'stub-satellite-wasm',
  enforce: 'pre',
  resolveId(id, importer) {
    if (
      id === '#wasm-single-thread'
      || id === '#wasm-multi-thread'
      || (importer && importer.replaceAll('\\', '/').includes('/node_modules/satellite.js/') && id === './wasm/index.js')
    ) {
      return '\0satellite-wasm-stub';
    }
    return null;
  },
  load(id) {
    if (id === '\0satellite-wasm-stub') return 'export {};';
    return null;
  },
};

export default defineConfig({
  base: './',
  plugins: [stubSatelliteWasm],
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three')) return 'vendor-three';
          if (id.includes('node_modules/astronomy-engine')) return 'vendor-astronomy';
          if (id.includes('node_modules/satellite.js')) return 'vendor-satellite';
        },
      },
    },
  },
  preview: { host: '127.0.0.1' },
  server: { watch: { ignored: [`${root}data/**`, `${root}.claude/**`, `${root}tests/**`] } },
});
