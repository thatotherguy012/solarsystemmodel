import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
export const require = createRequire('repository/package.json');
const { chromium } = require('@playwright/test');
export const UI='coordinator-scratch/ui';
export const launch = () => chromium.launch({ channel: 'msedge', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
export async function open(browser, { edition='full', w=1536, h=730, variant=null }={}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1.25 });
  await ctx.addInitScript(() => { try { localStorage.setItem('ssm.ui.tipDismissed', '1'); localStorage.setItem('ssm.ui.scenicLinesNote', '1'); } catch {} });
  const page = await ctx.newPage();
  page.errors=[]; page.on('pageerror', e=>page.errors.push(String(e)));
  await page.goto(pathToFileURL(`${UI}/build/${edition}/SolarSystem.html`).href + '?test=1');
  await page.waitForTimeout(2500);
  if (variant) {
    await page.addStyleTag({ path: `${UI}/design/common.css` });
    await page.addStyleTag({ path: `${UI}/design/variant-${variant}.css` });
    await page.addScriptTag({ path: `${UI}/design/common.js` });
    await page.addScriptTag({ path: `${UI}/design/variant-${variant}.js` });
    await page.evaluate(() => window.dispatchEvent(new Event('resize')));
  }
  await page.waitForTimeout(7000);
  return page;
}
