// End-to-end tests run in the installed Chrome (no browser download), against two targets:
//   dev   the Vite dev server
//   file  the light edition, one file opened from disk (file://), as a double-click does
//   full  the full edition opened from disk, with a small set of synthetic maps (scripts/maps/make-test-maps.mjs)
// Headless Chrome uses the SwiftShader software renderer so the tests work without a graphics card.
// That is for correctness only: never judge rendering speed from these runs.
import { defineConfig } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const PORT = 5199;
/** `npm test` builds a throw-away copy; set SSM_FILE to test another build (e.g. standalone/SolarSystem.html). */
const lightFile = resolve(process.env.SSM_FILE || '.test-build/standalone/SolarSystem.html');
const fullFile = resolve(process.env.SSM_FULL_FILE || '.test-build/full/SolarSystem.html');
/** Specs named full-*.spec.js need maps: they run only against the full edition; the others run against dev and file. */
const FULL_ONLY = /full-.*\.spec\.js$/;
const FIREFOX = process.env.SSM_BROWSER === 'firefox';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  workers: 2,
  retries: 0,
  reporter: [['list']],
  outputDir: '.test-build/playwright',
  use: {
    // SSM_BROWSER: chrome (default) or msedge, both the installed browsers; firefox = Playwright's own Firefox build
    // (install it once with: npx playwright install firefox)
    ...(FIREFOX
      ? { browserName: 'firefox', launchOptions: { firefoxUserPrefs: { 'webgl.force-enabled': true, 'security.fileuri.strict_origin_policy': true } } }
      : { channel: process.env.SSM_BROWSER || 'chrome', launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] } }),
    headless: true,
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
  },
  projects: [
    { name: 'dev', testIgnore: FULL_ONLY, metadata: { appUrl: `http://127.0.0.1:${PORT}/`, edition: 'light' } },
    { name: 'file', testIgnore: FULL_ONLY, metadata: { appUrl: pathToFileURL(lightFile).href, edition: 'light' } },
    { name: 'full', testMatch: FULL_ONLY, metadata: { appUrl: pathToFileURL(fullFile).href, edition: 'full' } },
  ],
  webServer: {
    // bound to 127.0.0.1 by number: with the name "localhost" Firefox sometimes tried the other address family and
    // was refused
    command: `npx vite --port ${PORT} --strictPort --host 127.0.0.1`,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
