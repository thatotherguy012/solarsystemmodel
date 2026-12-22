// Development tool: open the app in the installed Chrome, set up a view, and save a PNG.
// "Look at your own work": every visual task is checked from a screenshot taken with this.
//
//   node scripts/dev/screenshot.mjs --out docs/screenshots/x.png [options]
//
//   --target dev|light|full|<path or URL>   what to open (default: light = standalone/SolarSystem.html;
//                                            dev needs `npm run dev -- --port 5173` running)
//   --size 1600x900                         viewport (default 1600x900)
//   --date "2026-12-22 00:00"               simulation date (UTC)
//   --focus <id>                            body or object id to follow (also selects it unless --no-select)
//   --distance <AU> | --distance-km <km>    camera distance from the focus
//   --dir x,y,z                             camera direction from the focus (ecliptic frame, any length)
//   --eval "<js>"                           extra JavaScript run in the page after the view is set (may be async)
//   --wait <ms>                             extra settle time before the capture (default 1200)
//   --hide-ui                               hide the panels and overlays, keep only the 3D view
//   --gpu                                   use the real graphics card (default: SwiftShader, as in the tests)
//   --query "a=b&c=d"                       extra query-string parameters
//   --clip x,y,w,h                          capture only this rectangle
//   --raw                                   the target is not the app but a dev demo page (dev/*.html): only --size, --eval,
//                                           --wait, --gpu, --clip and --query apply; the page must set window.__ready = true
//
// The page is opened with ?test=1 so `window.__ssm` exists in built files.
import { chromium } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { resolve, dirname } from 'node:path';
import { mkdirSync, existsSync } from 'node:fs';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) out[key] = true;
    else { out[key] = next; i++; }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
if (!args.out) { console.error('usage: node scripts/dev/screenshot.mjs --out file.png [options] (see the file header)'); process.exit(2); }
const TARGETS = { dev: 'http://localhost:5173/', light: 'standalone/SolarSystem.html', full: 'full-edition/SolarSystem.html' };
let target = TARGETS[args.target ?? 'light'] ?? args.target;
if (!/^https?:|^file:/.test(target)) {
  if (!existsSync(target)) { console.error(`not found: ${target}`); process.exit(2); }
  target = pathToFileURL(resolve(target)).href;
}
const [w, h] = String(args.size ?? '1600x900').split('x').map(Number);
const gpuArgs = args.gpu
  ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl']
  : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: gpuArgs });
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
const problems = [];
page.on('pageerror', (e) => problems.push(`uncaught: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') problems.push(`console.error: ${m.text()}`); });
const query = ['test=1', args.query].filter(Boolean).join('&');
await page.goto(`${target}${target.includes('?') ? '&' : '?'}${query}`);
if (args.raw) {
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });
  if (args.eval) await page.evaluate((code) => (0, eval)(`(async () => { ${code} })()`), args.eval);
  await page.waitForTimeout(Number(args.wait ?? 1200));
  mkdirSync(dirname(resolve(args.out)), { recursive: true });
  const rawShot = { path: resolve(args.out) };
  if (args.clip) { const [x, y, cw, ch] = String(args.clip).split(',').map(Number); rawShot.clip = { x, y, width: cw, height: ch }; }
  await page.screenshot(rawShot);
  await browser.close();
  console.log(`saved ${args.out} (${w}x${h}, raw page)`);
  if (problems.length) { console.log(`page problems:\n  ${problems.join('\n  ')}`); process.exitCode = 1; }
  process.exit();
}
await page.waitForFunction(() => window.__ssm && window.__ssm.app.view && window.__ssm.app.view.items.length > 0, null, { timeout: 60000 });

await page.evaluate(async (o) => {
  const { store, app } = window.__ssm;
  if (o.date) {
    const m = String(o.date).trim().match(/^(-?\d+)-(\d+)-(\d+)(?:[ T](\d+):(\d+)(?::(\d+))?)?/);
    const [y, mo, d, hh, mm, ss] = [1, 2, 3, 4, 5, 6].map((k) => Number(m[k] ?? 0));
    const a = Math.floor((14 - mo) / 12), yy = y + 4800 - a, mm2 = mo + 12 * a - 3;
    const jdn = d + Math.floor((153 * mm2 + 2) / 5) + 365 * yy + Math.floor(yy / 4) - Math.floor(yy / 100) + Math.floor(yy / 400) - 32045;
    store.set({ jd: jdn + (hh - 12) / 24 + mm / 1440 + ss / 86400, playing: false });
  }
  if (o.focus) store.set(o.noSelect ? { focus: o.focus } : { focus: o.focus, selection: o.focus, multiSelection: [] });
  const distance = o.distanceKm ? Number(o.distanceKm) / 149597870.7 : o.distance ? Number(o.distance) : null;
  let dir = null;
  if (o.dir) { const [x, y, z] = String(o.dir).split(',').map(Number); dir = app.view.camera.position.clone().set(x, y, z); }
  if (distance || dir || o.focus) app.view.moveCamera({ id: o.focus || null, distance, dir, animate: false, recentre: true });
  if (o.hideUi) {
    const st = document.createElement('style');
    st.textContent = '#topbar,#sidebar,#inspector,#bottombar,.overlay-top,.overlay-info,.overlay-banner,#toasts,.command-bar{display:none!important}#app{grid-template:1fr/1fr!important}#viewport{grid-area:1/1!important}';
    document.head.appendChild(st);
    window.dispatchEvent(new Event('resize'));
  }
  await new Promise((r) => setTimeout(r, 300));
  if (o.eval) await (0, eval)(`(async () => { ${o.eval} })()`);
}, { date: args.date, focus: args.focus, noSelect: !!args['no-select'], distance: args.distance, distanceKm: args['distance-km'], dir: args.dir, hideUi: !!args['hide-ui'], eval: args.eval });

await page.waitForTimeout(Number(args.wait ?? 1200));
mkdirSync(dirname(resolve(args.out)), { recursive: true });
const shot = { path: resolve(args.out) };
if (args.clip) { const [x, y, cw, ch] = String(args.clip).split(',').map(Number); shot.clip = { x, y, width: cw, height: ch }; }
await page.screenshot(shot);
const info = await page.evaluate(() => {
  const gl = document.querySelector('canvas.gl-canvas')?.getContext('webgl2');
  const ext = gl?.getExtension('WEBGL_debug_renderer_info');
  return { renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown', jd: window.__ssm.store.get().jd, focus: window.__ssm.store.get().focus };
});
await browser.close();
console.log(`saved ${args.out} (${w}x${h}, focus ${info.focus}, jd ${info.jd.toFixed(4)}, renderer: ${info.renderer})`);
if (problems.length) { console.log(`page problems:\n  ${problems.join('\n  ')}`); process.exitCode = 1; }
