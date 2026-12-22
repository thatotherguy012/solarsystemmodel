// End-to-end tests run in the installed Chrome (no browser download), against two targets:
//   dev   the Vite dev server
//   file  the single-file build opened from disk (file://), as a double-click does
// Headless Chrome uses the SwiftShader software renderer so the tests work without a graphics card.
// That is for correctness only: never judge rendering speed from these runs.
import { defineConfig } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const PORT = 5199;
/** `npm test` builds a throw-away copy; set SSM_FILE to test another build (e.g. standalone/SolarSystem.html). */
const lightFile = resolve(process.env.SSM_FILE || '.test-build/standalone/SolarSystem.html');

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  workers: 2,
  retries: 0,
  reporter: [['list']],
  outputDir: '.test-build/playwright',
  use: {
    channel: process.env.SSM_BROWSER || 'chrome',
    headless: true,
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
    launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] },
  },
  projects: [
    { name: 'dev', metadata: { appUrl: `http://localhost:${PORT}/` } },
    { name: 'file', metadata: { appUrl: pathToFileURL(lightFile).href } },
  ],
  webServer: {
    command: `npx vite --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
