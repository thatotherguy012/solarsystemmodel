// Development tool: measure how fast the Scenic look draws on this computer's graphics card.
//
//   node scripts/dev/perf.mjs [--target light|full|dev|<path or URL>] [--size 2560x1440] [--seconds 6]
//                             [--quality high|medium|low|auto] [--views "earth:3,saturn:8,..."]
//
// Opens the app in the installed Chrome WITH the real graphics card, vertical sync and the 60-frames-a-second cap
// switched off, so the figure is what the card can do, not what the screen shows. For each view (a body and a camera
// distance in body radii) it runs time slowly, so the view is redrawn every frame, and counts frames.
// Headless Chrome is used so nothing pops up; numbers in a visible window are the same or slightly better.
import { chromium } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : def; };
const TARGETS = { dev: 'http://localhost:5173/', light: 'standalone/SolarSystem.html', full: 'full-edition/SolarSystem.html' };
let target = TARGETS[arg('target', 'light')] ?? arg('target');
if (!/^https?:|^file:/.test(target)) {
  if (!existsSync(target)) { console.error(`not found: ${target}`); process.exit(2); }
  target = pathToFileURL(resolve(target)).href;
}
const [w, h] = arg('size', '2560x1440').split('x').map(Number);
const seconds = Number(arg('seconds', '6'));
const quality = arg('quality', 'high');
const views = arg('views', 'sun:0,earth:3,moon:3,mars:3,jupiter:4,saturn:8,neptune:4').split(',').map((v) => { const [id, r] = v.split(':'); return { id, radii: Number(r) }; });

const browser = await chromium.launch({
  channel: 'chrome', headless: true,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit'],
});
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
const problems = [];
page.on('pageerror', (e) => problems.push(e.message));
await page.goto(`${target}?test=1`);
await page.waitForFunction(() => window.__ssm && window.__ssm.app.view.items.length > 0, null, { timeout: 60000 });
await page.evaluate((q) => {
  // hide the panels so the 3D view fills the window, as a full-screen scenic view would
  const st = document.createElement('style');
  st.textContent = '#topbar,#sidebar,#inspector,#bottombar,.overlay-top,.overlay-info,#toasts{display:none!important}#app{grid-template:1fr/1fr!important}#viewport{grid-area:1/1!important}';
  document.head.appendChild(st);
  window.dispatchEvent(new Event('resize'));
  window.__ssm.store.set({ look: 'scenic', quality: q, playing: false });
}, quality);
await page.waitForTimeout(800);
const info = await page.evaluate(() => { const c = document.querySelector('canvas.gl-canvas'); return { gpu: window.__ssm.app.view.perf().gpu, w: c.width, h: c.height, edition: window.__ssm.edition }; });
console.log(`graphics card: ${info.gpu}`);
console.log(`edition: ${info.edition}; drawing ${info.w} x ${info.h} pixels; quality: ${quality}; ${seconds} s per view`);
const rows = [];
for (const v of views) {
  await page.evaluate(({ id, radii }) => {
    const { store, app, api } = window.__ssm;
    store.set({ focus: id, selection: null, playing: false });
    const R = api.getBody(id).radiusKm / 149597870.7;
    app.view.moveCamera({ id, distance: radii > 0 ? radii * R : 3.5, animate: false, recentre: true });
  }, v);
  // let maps arrive and the exposure settle
  await page.waitForFunction(() => window.__ssm.app.view.scenic.debug().maps.pending === 0, null, { timeout: 60000 });
  await page.waitForTimeout(1500);
  const r = await page.evaluate(async (sec) => {
    const { store, app } = window.__ssm;
    store.set({ playing: true, rate: 60 }); // one minute per second: everything moves a little, every frame is drawn
    await new Promise((res) => setTimeout(res, 500));
    const a = app.view.perf(), t0 = performance.now();
    await new Promise((res) => setTimeout(res, sec * 1000));
    const b = app.view.perf(), t1 = performance.now();
    store.set({ playing: false });
    return { fps: (b.rendered - a.rendered) / ((t1 - t0) / 1000), quality: b.quality, discs: app.view.scenic.debug().discs.length, maps: app.view.scenic.debug().maps };
  }, seconds);
  rows.push({ view: v.radii > 0 ? `${v.id} from ${v.radii} radii` : 'inner system, 3.5 AU', ...r });
  console.log(`  ${rows.at(-1).view.padEnd(26)} ${r.fps.toFixed(0).padStart(5)} frames/s   quality ${r.quality}, ${r.discs} disc(s), ${r.maps.ready} map(s) in memory (${r.maps.big} of the largest size)`);
}
await browser.close();
const worst = rows.reduce((m, r) => (r.fps < m.fps ? r : m), rows[0]);
console.log(`slowest view: ${worst.view}, ${worst.fps.toFixed(0)} frames/s`);
if (problems.length) { console.log(`page errors:\n  ${problems.join('\n  ')}`); process.exitCode = 1; }
