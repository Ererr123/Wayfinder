// Run with: npm run test:e2e  (builds, serves dist over HTTP, runs headless Chromium)
import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
// Set E2E_BASE_URL to aim the suite at an already running server (used for mutation checks).
const external = process.env.E2E_BASE_URL;
const baseURL = external ?? 'http://127.0.0.1:4173';

// The GPU is the default: faster, and it tests what users run. E2E_SOFTWARE=1 is for machines
// without one. ANGLE on D3D11 exists only on Windows; elsewhere Chromium picks its backend.
const software = process.env.E2E_SOFTWARE === '1';
const glArgs = software
  ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
  : ['--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : [])];

export default defineConfig({
  testDir: '.',
  outputDir: '../screenshots/artifacts',
  // Tests share nothing but the static server. Software WebGL already uses every core,
  // so parallel workers only help when a GPU does the drawing.
  fullyParallel: true,
  workers: software ? 1 : 8,
  timeout: 90000,
  reporter: [['list']],
  webServer: external ? undefined : {
    command: 'npm run preview',
    cwd: root,
    url: baseURL,
    reuseExistingServer: false,
  },
  use: {
    baseURL,
    launchOptions: { args: glArgs },
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
  ],
});
