// Development tool: the pictures of "View from here" (brief stage 2, Gate 2), taken with the app's own
// "Save picture" (app.view.savePicture), so they carry no interface.
//
//   node scripts/dev/there-shots.mjs [--target full|light|dev|<path or URL>] [--out docs/screenshots/scenic/be-there]
//                                    [--only 01,05] [--size 1600x900] [--wait 2500]
//
// Opens the app in the installed Chrome with the real graphics card. For each view it sets the date, starts the
// view from the place (a point on a world, or one of the example scenario's objects by name), optionally turns to
// a body or a direction and sets the field of view, waits for maps and the eye's adaptation to settle, and saves.
import { chromium } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';
import { existsSync, mkdirSync } from 'node:fs';
import sharp from 'sharp';
import { parseDateToJd } from '../../src/astro/time.js';

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : def; };
const TARGETS = { dev: 'http://localhost:5173/', light: 'standalone/SolarSystem.html', full: 'full-edition/SolarSystem.html' };
let target = TARGETS[arg('target', 'full')] ?? arg('target');
if (!/^https?:|^file:/.test(target)) {
  if (!existsSync(target)) { console.error(`not found: ${target}`); process.exit(2); }
  target = pathToFileURL(resolve(target)).href;
}
const out = resolve(arg('out', 'docs/screenshots/scenic/be-there'));
const [W, H] = arg('size', '1600x900').split('x').map(Number);
const wait = Number(arg('wait', '2500'));
const only = arg('only', null)?.split(',');

/**
 * The views. `from`: { surface: [body, lat, lon, altM?] } or { object: '<name in the example scenario>' }.
 * `date`: UTC, or { after: 'depart', object, hours } for a time measured from a ship's departure.
 * `look`: { body } or { az, alt } (degrees in the observer's axes), then `fov`.
 */
export const VIEWS = [
  { name: '01-jupiter-from-europa', from: { surface: ['europa', 2, 293] }, date: '2026-12-22 00:00', look: { body: 'jupiter', down: 10 }, fov: 60,
    caption: 'Jupiter from the ice of Europa, 2026-12-22: 12.2° wide and 82% lit, as JPL has it' },
  { name: '02-sunset-olympus-base', from: { object: 'Olympus Base' }, date: '2026-12-22 14:58', look: { body: 'sun', down: -6 }, fov: 60,
    caption: 'Sunset at Olympus Base, Mars: a butterscotch sky, and a cooler glow round the Sun' },
  { name: '03-earth-from-the-moon', from: { surface: ['moon', 12, 50] }, date: '2026-12-15 00:00', look: { body: 'earth', down: 16 }, fov: 40,
    caption: 'Earth from the Moon, 2026-12-15: nearly 2° wide, almost four times the width of the Moon in our sky' },
  { name: '04-saturn-from-rhea', from: { surface: ['rhea', 6, 292] }, date: '2026-12-22 16:00', look: { body: 'saturn', down: 10 }, fov: 60,
    caption: 'Saturn from Rhea: 13° wide, the rings edge-on because Rhea circles in their plane' },
  { name: '05-from-the-ardent-under-thrust', from: { object: 'Ardent' }, date: { after: 'depart', object: 'Ardent', hours: 1.5 }, look: { body: 'earth' }, fov: 14,
    caption: 'From the Ardent an hour and a half out of Earth, under thrust at 0.3 g: Earth falling behind (a long lens, 14° across)' },
  { name: '06-earth-noon', from: { surface: ['earth', 28, 15] }, date: '2026-12-22 11:00', look: { az: 150, alt: 14 }, fov: 70,
    caption: 'Midday in the Sahara: the sky is blue because the air is, paler towards the horizon' },
  { name: '07-earth-dusk', from: { surface: ['earth', 28, 15] }, date: '2026-12-22 16:10', look: { body: 'sun', down: -7 }, fov: 60,
    caption: 'The same place at sunset' },
  { name: '08-titan-as-it-is', from: { surface: ['titan', 10, 295] }, date: '2026-12-25 00:00', look: { body: 'saturn', down: 12 }, fov: 60,
    caption: 'Titan as it is: Saturn is up there, and cannot be seen' },
  { name: '09-titan-haze-cleared', from: { surface: ['titan', 10, 295] }, date: '2026-12-25 00:00', look: { body: 'saturn', down: 12 }, fov: 60, options: { clearHaze: true },
    caption: 'The same view with "Clear the haze (not real)": Saturn, 5.5° wide' },
  { name: '10-gateway-station', from: { object: 'Gateway Station' }, date: '2026-12-22 15:00', look: { body: 'earth' }, fov: 40,
    caption: 'Earth from Gateway Station at geostationary height: 17° wide' },
];

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  await page.goto(`${target}?test=1&quality=high`);
  await page.waitForFunction(() => window.__ssm && window.__ssm.app.view.items.length > 0, null, { timeout: 60000 });
  // the example scenario as made on a fixed date (its ships' dates count from the day it is made)
  await page.evaluate((jd0) => { window.__ssm.applyScenario(window.__ssm.exampleScenario(jd0)); }, parseDateToJd('2026-12-22 00:00'));
  const settle = async () => {
    await page.waitForTimeout(wait);
    await page.waitForFunction(() => !window.__ssm.app.view.scenic.busy(), null, { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(300);
  };
  for (const v of VIEWS) {
    if (only && !only.some((o) => v.name.startsWith(o))) continue;
    const jd = typeof v.date === 'string' ? parseDateToJd(v.date) : null;
    const res = await page.evaluate(async ({ v, jd }) => {
      const { store, app } = window.__ssm;
      const s = store.get();
      const byName = (n) => s.objects.find((o) => o.name === n);
      let when = jd;
      if (when == null) {
        const o = byName(v.date.object);
        when = o.motion.stops[0].departJd + v.date.hours / 24;
      }
      const spec = v.from.surface
        ? { kind: 'surface', body: v.from.surface[0], lat: v.from.surface[1], lon: v.from.surface[2], altM: v.from.surface[3] ?? 0 }
        : { kind: 'object', id: byName(v.from.object).id };
      if (store.get().beThere) store.set({ beThere: null });
      store.set({ jd: when, playing: false });
      const st = store.get();
      store.set({ look: 'scenic', beThere: { spec, showStars: !!v.options?.showStars, clearHaze: !!v.options?.clearHaze,
        prev: { jd: st.jd, selection: st.selection, multiSelection: st.multiSelection, focus: st.focus, look: st.look, playing: st.playing } } });
      await new Promise((r) => setTimeout(r, 600));
      if (v.look?.body) app.view.beThere.lookAtBody(v.look.body);
      else if (v.look) app.view.beThere.lookAt(v.look.az, v.look.alt);
      await new Promise((r) => setTimeout(r, 100));
      const i = app.view.beThere.info();
      if (!i) return { failed: true };
      // `down`: look this many degrees below the body, so the horizon and some ground come into the picture
      if (v.look?.down) app.view.beThere.lookAt(i.azDeg, i.altDeg - v.look.down);
      if (v.fov) app.view.beThere.setFov(v.fov);
      return { label: i.obs.label, kind: i.obs.kind, sky: i.sky };
    }, { v, jd });
    if (res.failed) { console.log(`FAILED ${v.name}: the view could not be started`); continue; }
    await settle();
    const b64 = await page.evaluate(async ({ W, H }) => {
      const blob = await window.__ssm.app.view.savePicture({ width: W, height: H });
      const buf = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
      return btoa(s);
    }, { W, H });
    const file = join(out, `${v.name}.jpg`);
    await sharp(Buffer.from(b64, 'base64')).jpeg({ quality: 88 }).toFile(file);
    const where = await page.evaluate(() => { const i = window.__ssm.app.view.beThere.info(); return `looking az ${i.azDeg.toFixed(1)}, alt ${i.altDeg.toFixed(1)}, fov ${i.fovDeg}`; });
    console.log(`saved ${file}  (${res.label}; ${res.kind}; sky ${res.sky}; ${where})`);
  }
  if (problems.length) console.log('PROBLEMS:', [...new Set(problems)].slice(0, 6).join(' | '));
  await browser.close();
}
