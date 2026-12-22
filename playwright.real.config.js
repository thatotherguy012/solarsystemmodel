// The real thing: the full edition exactly as it is opened by double-click on this computer, with its real maps, in
// the installed Microsoft Edge, on the real graphics card, at the owner's screen settings (125 % scaling, a view
// about 1536 x 730). The ordinary tests (playwright.config.js) use small synthetic maps, a software renderer and a
// 1440 x 900 window at 100 %, so they can run anywhere; they cannot see what this run sees.
//
//   npm run test:real            needs full-edition/SolarSystem.html (npm run maps, npm run build:full) and a GPU
//   SSM_REAL_FILE=<path>         test another copy
//   SSM_BROWSER=chrome           use Chrome instead of Edge
import { defineConfig } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const file = resolve(process.env.SSM_REAL_FILE || 'full-edition/SolarSystem.html');

export default defineConfig({
  testDir: 'tests/real',
  timeout: 120_000,
  expect: { timeout: 20_000 },
  workers: 1,
  retries: 0,
  reporter: [['list']],
  outputDir: '.test-build/playwright-real',
  use: {
    channel: process.env.SSM_BROWSER || 'msedge',
    launchOptions: { args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] },
    headless: true,
    viewport: { width: 1536, height: 730 },
    deviceScaleFactor: 1.25,
    acceptDownloads: true,
  },
  projects: [{ name: 'real-full', metadata: { appUrl: pathToFileURL(file).href, edition: 'full', file } }],
});
