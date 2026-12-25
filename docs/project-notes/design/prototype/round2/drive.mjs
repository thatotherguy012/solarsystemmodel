import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
export const require = createRequire('repository/package.json');
const { chromium } = require('@playwright/test');
const S = 'coordinator-scratch';
export const HERE = `${S}/ui/design2`;
export const launch = () => chromium.launch({ channel: 'msedge', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl'] });
export async function open(browser, { story = 'small', edition = 'full-edition', w = 1536, h = 730, ui = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1.25 });
  await ctx.addInitScript(() => { try { localStorage.setItem('ssm.ui.tipDismissed', '1'); localStorage.setItem('ssm.ui.scenicLinesNote', '1'); } catch {} });
  const page = await ctx.newPage(); page.setDefaultTimeout(8000);
  page.errors = []; page.on('pageerror', (e) => page.errors.push(String(e.stack ?? e).slice(0, 300)));
  await page.goto(pathToFileURL(`${S}/qa2/frozen/${edition}/SolarSystem.html`).href + '?test=1');
  await page.waitForTimeout(2500);
  await page.addScriptTag({ path: `${HERE}/war.js` });
  await page.evaluate((n) => { const s = window.__s = window.__stories[n](); window.__ssm.applyScenario(s.doc, 'replace'); window.__ssm.app.afterScenarioLoad(); }, story);
  if (ui) {
    for (const f of ['common.css', 'variant-a.css', 'factions.css']) await page.addStyleTag({ path: `${HERE}/${f}` });
    for (const f of ['common.js', 'variant-a.js', 'factions.js']) await page.addScriptTag({ path: `${HERE}/${f}` });
    // the story file's label: the real button, moved beside the story's name, with the words it will carry
    await page.evaluate((war) => { const c = document.querySelector('.story-chip'); if (c) { document.querySelector('.topgroup').append(c); c.hidden = false; c.textContent = war ? 'Ceres War.solarsystem.json · saved 14:32' : 'Keep saving to My Story…'; } window.__startFactions(window.__s); }, story === 'war');
    await page.addScriptTag({ path: `${HERE}/factions-fit.js` });
  }
  await page.waitForTimeout(5500);
  return page;
}
