// The delivered full edition, as its owner opens it: real maps, Edge, the real graphics card, 125 % scaling.
// Run with `npm run test:real` (see playwright.real.config.js). Every test here exists because the ordinary tests,
// on synthetic maps and a software renderer, passed while the real thing looked broken or did not work as told.
import { existsSync, readFileSync } from 'node:fs';
import { test, expect, state, pixelAt, lookAtSurface, settle, drawnLines, selectObject, cameraAtRest, clickGlobe, openApp, reloadApp } from '../e2e/helpers.js';
import { installPretendDisk } from '../e2e/fake-disk.js';
import { civilToJd } from '../../src/astro/time.js';

test.beforeEach(({}, testInfo) => {
  test.skip(!existsSync(testInfo.project.metadata.file), 'the full edition has not been built on this computer (npm run maps, npm run build:full)');
});

const JD = civilToJd(2026, 12, 22);
const debug = (page) => page.evaluate(() => window.__ssm.app.view.scenic.debug());
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

test('it runs on the real graphics card at 125 % scaling', async ({ app }) => {
  const info = await app.evaluate(() => {
    const gl = document.querySelector('canvas.gl-canvas').getContext('webgl2');
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return { dpr: window.devicePixelRatio, renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : '' };
  });
  expect(info.dpr).toBe(1.25);
  expect(info.renderer, 'a real graphics card, not the software renderer').not.toMatch(/SwiftShader|llvmpipe|Basic Render/i);
});

test('first sight: Scenic, no loose lines, a note that says why, the Sun on screen', async ({ app }) => {
  expect(await state(app, 'look')).toBe('scenic');
  await settle(app);
  expect(await drawnLines(app)).toEqual({ orbit: 0, route: 0, ring: 0 });
  await expect(app.locator('#lines-strip')).toBeVisible();
  // the Sun is the followed object at the centre of the view: its glare is bright, the corner of the sky is dark
  const rect = await app.locator('canvas.gl-canvas').boundingBox();
  const sun = await pixelAt(app, rect.x + rect.width / 2, rect.y + rect.height / 2, 3);
  expect(lum(sun), 'the Sun at the centre').toBeGreaterThan(180);
  const corner = await pixelAt(app, rect.x + rect.width - 30, rect.y + rect.height - 60, 3);
  expect(lum(corner), 'empty sky').toBeLessThan(60);
  await app.locator('#lines-strip [data-f=show]').click();
  await expect.poll(async () => (await drawnLines(app)).orbit).toBeGreaterThan(8);
  expect((await drawnLines(app)).route).toBeGreaterThan(0);
});

test('real maps load and sit the right way round: Earth, Mars, the Moon', async ({ app }) => {
  // the Sahara (23 N, 10 E) is bright sand; the Atlantic (0 N, 330 E) is dark blue
  let v = await lookAtSurface(app, 'earth', 10, 23, { jd: JD, radii: 3 });
  const d = await debug(app);
  expect(d.maps.hasManifest).toBe(true);
  expect(d.maps.bytesLoaded, 'real map bytes were loaded').toBeGreaterThan(1e6);
  const sahara = await pixelAt(app, v.centre.x, v.centre.y, 6);
  expect(sahara[0], `Sahara is sand-coloured: ${sahara.map((x) => x.toFixed(0))}`).toBeGreaterThan(sahara[2] * 1.2);
  v = await lookAtSurface(app, 'earth', 330, 0, { jd: JD, radii: 3 });
  const sea = await pixelAt(app, v.centre.x, v.centre.y, 6);
  expect(sea[2], `the Atlantic is blue: ${sea.map((x) => x.toFixed(0))}`).toBeGreaterThan(sea[0] * 1.15);
  expect(lum(sahara)).toBeGreaterThan(lum(sea) * 1.3);
  // Mars: the bright Tharsis plains (0 N, 250 E) against dark Syrtis Major (8 N, 69 E)
  v = await lookAtSurface(app, 'mars', 250, 0, { jd: JD, radii: 4 });
  const tharsis = await pixelAt(app, v.centre.x, v.centre.y, 6);
  v = await lookAtSurface(app, 'mars', 69, 8, { jd: JD, radii: 4 });
  const syrtis = await pixelAt(app, v.centre.x, v.centre.y, 6);
  expect(lum(tharsis), `Tharsis ${tharsis.map((x) => x.toFixed(0))} is brighter than Syrtis Major ${syrtis.map((x) => x.toFixed(0))}`).toBeGreaterThan(lum(syrtis) * 1.2);
  // the Moon: dark Mare Imbrium (33 N, 344 E) against the bright southern highlands (45 S, 0 E)
  v = await lookAtSurface(app, 'moon', 344, 33, { jd: JD, radii: 4 });
  const mare = await pixelAt(app, v.centre.x, v.centre.y, 6);
  v = await lookAtSurface(app, 'moon', 0, -45, { jd: JD, radii: 4 });
  const highland = await pixelAt(app, v.centre.x, v.centre.y, 6);
  expect(lum(highland), `highlands ${highland.map((x) => x.toFixed(0))} are brighter than Mare Imbrium ${mare.map((x) => x.toFixed(0))}`).toBeGreaterThan(lum(mare) * 1.2);
});

test('selecting Jupiter in Scenic shows Jupiter, and both moon shadows are on it at 12:30 on 2026-12-22', async ({ app }) => {
  await app.evaluate((jd) => window.__ssm.store.set({ jd, playing: false }), JD + 12.5 / 24);
  await app.evaluate(() => window.__ssm.app.pick('jupiter'));
  await cameraAtRest(app);
  await settle(app);
  // the globe is big on screen (the first delivery left it about 22 pixels wide inside its moons' orbits)
  const px = await app.evaluate(() => window.__ssm.app.view.scenic.items.get('jupiter').px);
  expect(px, "Jupiter's radius in pixels").toBeGreaterThan(80);
  // two separate dark spots on the bright disc: count the very dark pixels inside 80 % of the disc
  const c = await app.evaluate(() => {
    const rect = document.querySelector('canvas.gl-canvas').getBoundingClientRect();
    const it = window.__ssm.app.view.items.find((i) => i.id === 'jupiter');
    return { x: rect.left + it.x, y: rect.top + it.y };
  });
  const R = Math.floor(px * 0.8);
  const png = await app.screenshot({ clip: { x: Math.round(c.x - R), y: Math.round(c.y - R), width: 2 * R, height: 2 * R } });
  const sharp = (await import('sharp')).default;
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let dark = 0, lit = 0;
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    const dx = x - info.width / 2, dy = y - info.height / 2;
    if (dx * dx + dy * dy > (info.width / 2) ** 2) continue;
    const i = (y * info.width + x) * 3, l = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    if (l < 25) dark++; else if (l > 70) lit++;
  }
  expect(lit, 'most of the disc is sunlit').toBeGreaterThan(dark * 10);
  expect(dark, 'shadow spots are there').toBeGreaterThan(20);
});

test('Olympus Base is drawn at its place on Mars and turns with the planet', async ({ app }) => {
  await app.evaluate((jd) => window.__ssm.store.set({ jd, playing: false }), JD + 8 / 24);
  const id = await selectObject(app, 'Olympus Base');
  await cameraAtRest(app);
  await settle(app);
  const where = () => app.evaluate((oid) => {
    const { store, app: a, api } = window.__ssm;
    const v = a.view, s = store.get();
    const it = v.items.find((i) => i.id === oid);
    const mars = v.items.find((i) => i.id === 'mars');
    const o = s.objects.find((x) => x.id === oid);
    const d = api.lonLatToDirection(api.getBodyFrame('mars', s.jd), o.motion.lon, o.motion.lat);
    const R = api.getBody('mars').radiusKm / 149597870.7;
    const rect = document.querySelector('canvas.gl-canvas').getBoundingClientRect();
    // Mars is the followed world while its base is selected: its centre is where the view draws it
    const p = v.camera.position.clone().set(mars.rel[0] + d[0] * R, mars.rel[1] + d[1] * R, mars.rel[2] + d[2] * R).project(v.camera);
    return { marker: { x: it.x, y: it.y, visible: it.visible }, place: { x: (p.x + 1) * 0.5 * rect.width, y: (1 - p.y) * 0.5 * rect.height }, marsR: mars.r, marsXY: { x: mars.x, y: mars.y } };
  }, id);
  const a = await where();
  expect(a.marsR, 'Mars shows a disc').toBeGreaterThan(40);
  expect(a.marker.visible).toBe(true);
  expect(Math.hypot(a.marker.x - a.place.x, a.marker.y - a.place.y), 'the marker sits on 18.65 N, 226.2 E').toBeLessThan(3);
  // three hours later the planet has turned by 44 degrees, and the marker with it
  await app.evaluate(() => { const s = window.__ssm.store; s.set({ jd: s.get().jd + 3 / 24 }); });
  await settle(app);
  const b = await where();
  expect(Math.hypot(b.marker.x - b.place.x, b.marker.y - b.place.y)).toBeLessThan(3);
  expect(Math.hypot(b.marker.x - a.marker.x, b.marker.y - a.marker.y), 'it moved with the ground').toBeGreaterThan(15);
});

test('the Europa walk-through of the hand-back report works as written', async ({ app }) => {
  await app.evaluate((jd) => window.__ssm.store.set({ jd, playing: false }), JD);
  await app.evaluate(() => window.__ssm.app.pick('europa'));
  await cameraAtRest(app);
  await app.getByRole('button', { name: /View from the surface/ }).click();
  await expect.poll(() => state(app, 'globePick').then((g) => g?.body ?? null)).toBe('europa');
  await cameraAtRest(app);
  await settle(app);
  const rect = await app.locator('canvas.gl-canvas').boundingBox();
  const cx = rect.x + rect.width / 2, cy = rect.y + rect.height / 2;
  // the globe is lit like a map while a place is picked: its middle is bright even though it is night there
  const mid = await pixelAt(app, cx, cy, 8);
  expect(lum(mid), `the globe in the picker is lit: ${mid.map((x) => x.toFixed(0))}`).toBeGreaterThan(90);
  await app.mouse.move(cx, cy);
  await expect(app.locator('.view-tip')).toContainText('Jupiter');
  await expect(app.locator('.view-tip')).toContainText('° up');
  await app.mouse.click(cx, cy);
  await expect.poll(() => state(app, 'beThere').then((b) => b?.spec?.body ?? null)).toBe('europa');
  await settle(app);
  // Jupiter is high in that sky, 12 degrees wide
  const sky = await app.evaluate(() => JSON.parse(JSON.stringify(window.__ssm.app.beTherePanel.current())));
  const jup = sky.sky.entries.find((e) => e.id === 'jupiter') ?? null;
  expect(jup, 'Jupiter is listed in the sky').not.toBeNull();
  expect(jup.altDeg).toBeGreaterThan(60);
  expect(Math.abs(jup.sizeDeg - 12.17)).toBeLessThan(0.1);
  // look straight up: Jupiter is in the picture
  await app.evaluate(() => window.__ssm.app.view.beThere.lookAtBody('jupiter', window.__ssm.store.get().jd, window.__ssm.store.get().ctx));
  await settle(app);
  const it = await app.evaluate(() => { const i = window.__ssm.app.view.items.find((x) => x.id === 'jupiter'); return { x: i.x, y: i.y, visible: i.visible }; });
  expect(it.visible).toBe(true);
  // (the view is wider inside "View from here": measure the canvas again)
  const box = await app.locator('canvas.gl-canvas').boundingBox();
  const on = await pixelAt(app, box.x + it.x, box.y + it.y, 4);
  expect(lum(on), 'Jupiter is drawn where its name is').toBeGreaterThan(60);
  // and it is not burnt out to plain white: its cloud bands can be told apart
  const strip = await app.screenshot({ clip: { x: Math.round(box.x + it.x - 2), y: Math.round(box.y + it.y - 40), width: 4, height: 80 } });
  const sharpMod = (await import('sharp')).default;
  const st = await sharpMod(strip).removeAlpha().stats();
  expect(Math.max(...st.channels.map((c) => c.stdev)), 'bands across Jupiter differ in brightness').toBeGreaterThan(4);
  await app.keyboard.press('Escape');
  await expect.poll(() => state(app, 'beThere')).toBeNull();
});

test('View from Olympus Base shows ground and sky, saves a picture, and leaving puts the view back', async ({ app }) => {
  await app.evaluate((jd) => window.__ssm.store.set({ jd, playing: false }), JD + 8 / 24);
  await selectObject(app, 'Olympus Base');
  await cameraAtRest(app);
  const before = await app.evaluate(() => { const v = window.__ssm.app.view, s = window.__ssm.store.get(); return { pos: v.camera.position.toArray(), jd: s.jd, selection: s.selection, look: s.look }; });
  await app.getByRole('button', { name: 'View from here' }).click();
  await expect.poll(() => state(app, 'beThere').then((b) => !!b)).toBe(true);
  await settle(app);
  // level view: sky in the upper half, ground in the lower half, and they differ
  await app.evaluate(() => window.__ssm.app.view.beThere.lookAt(180, 0));
  await settle(app);
  const rect = await app.locator('canvas.gl-canvas').boundingBox();
  const skyPx = await pixelAt(app, rect.x + rect.width / 2, rect.y + rect.height * 0.2, 6);
  const groundPx = await pixelAt(app, rect.x + rect.width / 2, rect.y + rect.height * 0.85, 6);
  expect(lum(groundPx), `ground is drawn: ${groundPx.map((x) => x.toFixed(0))}`).toBeGreaterThan(15);
  expect(Math.abs(lum(skyPx) - lum(groundPx)) + Math.abs(skyPx[2] - groundPx[2]), 'sky and ground differ').toBeGreaterThan(12);
  await app.locator('#be-there-panel [data-a="pic"]').click();
  const [download] = await Promise.all([app.waitForEvent('download'), app.locator('#be-there-panel [data-pic="1920x1080"]').click()]);
  expect(download.suggestedFilename()).toContain('1920x1080');
  const file = await download.path();
  const sharp = (await import('sharp')).default;
  const meta = await sharp(file).metadata();
  expect([meta.width, meta.height]).toEqual([1920, 1080]);
  const stats = await sharp(file).stats();
  expect(Math.max(...stats.channels.map((c) => c.stdev)), 'the saved picture is not one flat colour').toBeGreaterThan(5);
  await app.keyboard.press('Escape');
  await expect.poll(() => state(app, 'beThere')).toBeNull();
  await cameraAtRest(app);
  const after = await app.evaluate(() => { const v = window.__ssm.app.view, s = window.__ssm.store.get(); return { pos: v.camera.position.toArray(), jd: s.jd, selection: s.selection, look: s.look }; });
  expect(after.jd).toBe(before.jd);
  expect(after.selection).toBe(before.selection);
  expect(after.look).toBe(before.look);
  after.pos.forEach((x, i) => expect(Math.abs(x - before.pos[i])).toBeLessThanOrEqual(1e-12 + 1e-9 * Math.abs(before.pos[i])));
});

test('a base on Vesta in 2187: Vesta is where JPL has it, and the view from the base works', async ({ app }) => {
  // the date typed as the owner types it, the base found by its name in the search box
  await app.fill('#timebar [data-f="text"]', '2187-03-14 06:42');
  await app.press('#timebar [data-f="text"]', 'Enter');
  await selectObject(app, 'Vesta Mining Camp');
  await cameraAtRest(app);
  const ref = JSON.parse(readFileSync(new URL('../fixtures/small-bodies-horizons.json', import.meta.url), 'utf8'));
  const jd = await state(app, 'jd'), k = ref.jdTdb.findIndex((t) => Math.abs(t - jd) < 1 / 1440 + 70 / 86400);
  expect(k, 'JPL\'s position for this minute is in the fixture').toBeGreaterThanOrEqual(0);
  // where the camp and Vesta are drawn, in km from the Sun, against JPL
  const drawn = await app.evaluate(() => {
    const { app: a, store } = window.__ssm, s = store.get(), items = a.view.items, rel = (id) => items.find((i) => i.id === id)?.rel ?? null;
    const camp = s.objects.find((o) => o.name === 'Vesta Mining Camp').id;
    return { vesta: rel('vesta'), sun: rel('sun'), camp: rel(camp) };
  });
  const km = (p) => p.map((x, i) => (x - drawn.sun[i]) * 149597870.7), jpl = ref.bodies.vesta.r[k];
  expect(drawn.vesta && drawn.sun && drawn.camp, 'Vesta, the camp and the Sun are in the picture').toBeTruthy();
  const off = (p) => Math.hypot(...km(p).map((x, i) => x - jpl[i]));
  expect(off(drawn.vesta), 'km between the Vesta on screen and JPL\'s').toBeLessThan(20000);
  expect(off(drawn.camp)).toBeLessThan(21000);
  // the camp has no place yet: the first "View from here" asks for one, then shows the sky from there
  await app.locator('#inspector [data-act="view-here"]').click();
  await clickGlobe(app, 'vesta');
  await expect(app.locator('#be-there-panel')).toBeVisible();
  await expect(app.locator('#be-there-panel [data-f="place"]')).toContainText('Vesta');
  await settle(app);
  await app.keyboard.press('Escape');
  await expect.poll(() => state(app, 'beThere')).toBeNull();
});

test('speed on this screen: a demanding view holds at least 30 frames a second', async ({ app }) => {
  await lookAtSurface(app, 'earth', 10, 23, { jd: JD, radii: 2.2 });
  const fps = await app.evaluate(() => new Promise((res) => {
    const v = window.__ssm.app.view;
    const n0 = v.perf().rendered, t0 = performance.now();
    const tick = () => { v.invalidate(2); if (performance.now() - t0 < 3000) requestAnimationFrame(tick); else res(((v.perf().rendered - n0) * 1000) / (performance.now() - t0)); };
    tick();
  }));
  console.log(`Earth close-up at 1536 x 730, 125 % scaling: ${fps.toFixed(0)} frames a second`);
  expect(fps).toBeGreaterThan(30);
});

test('close on Earth the sharpest maps load once and the view goes idle (no map file is read twice)', async ({ app }) => {
  // The first delivery read earth-color-8k.js and earth-spec-8k.js over and over at this zoom (2 GB in five
  // minutes): Earth has four 8K layers and the Milky Way is a fifth, for three places in memory.
  await lookAtSurface(app, 'earth', 10, 23, { jd: JD, radii: 1.16 });
  await app.waitForTimeout(6000);
  await settle(app);
  const first = (await debug(app)).maps;
  await app.waitForTimeout(5000);
  const later = (await debug(app)).maps;
  expect(later.pending, 'nothing is still loading').toBe(0);
  expect(later.reloads, 'no map file was read a second time').toBe(0);
  expect(later.bytesLoaded, 'nothing more was read while idle').toBe(first.bytesLoaded);
  expect(later.big, 'at most three 8K maps in memory (the brief)').toBeLessThanOrEqual(3);
  expect(later.readyKeys, "Earth's surface picture has its 8K map").toContain('earth-color-8k');
  // and the view is idle: no frames are drawn with nothing happening
  const idle = await app.evaluate(() => new Promise((res) => { const v = window.__ssm.app.view; const n0 = v.perf().rendered; setTimeout(() => res(v.perf().rendered - n0), 3000); }));
  expect(idle, 'frames drawn in three idle seconds').toBeLessThanOrEqual(6);
});

// ------------------------------------------------------------------ the story file

test('the story file in the delivered edition: save to a file, close, open again, keep saving; nothing lies over the view', async ({ page, appUrl }) => {
  // The disk is a pretend one (a test cannot operate the Save dialog or the browser's own question: see
  // tests/e2e/fake-disk.js). What this shows is that the delivered file has the whole of it, and that at this window
  // size and scaling, in the Scenic look it opens with, the label and the line sit where they should.
  const problems = [];
  page.on('pageerror', (err) => problems.push(`uncaught: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') problems.push(`console.error: ${msg.text()}`); });
  const disk = await installPretendDisk(page);
  await openApp(page, appUrl);
  // A delivered edition built with --no-story-file has none of this (tests/e2e/no-story-file.spec.js checks that it
  // has none): then there is nothing to try here.
  test.skip(await page.evaluate(() => document.documentElement.dataset.storyFile === 'off'), 'this edition was built without the story file');
  const chip = page.locator('#story-file-chip'), line = page.locator('#story-line');
  const label = async () => {
    await page.waitForFunction(() => document.getElementById('story-file-chip')?.dataset.ready === '1');
    return page.evaluate(() => [...document.querySelectorAll('#story-file-chip > span')].map((s) => s.textContent).filter(Boolean).join(' '));
  };
  const FILE = '/docs/Example scenario.solarsystem.json';
  /** controls of the top bar and of the view's toolbar that something of the story file lies over */
  const covered = () => page.evaluate(() => {
    const mine = (el) => !!el?.closest?.('#story-line, #story-file-slot');
    const out = [];
    for (const el of document.querySelectorAll('.overlay-top button, .overlay-top input, #topbar button, #topbar input')) {
      if (mine(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || el.closest('[hidden]') || getComputedStyle(el).visibility === 'hidden') continue;
      if (mine(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))) out.push(el.id || el.textContent.trim().slice(0, 30));
    }
    return out;
  });
  const fits = () => page.evaluate(() => {
    const bar = document.getElementById('topbar'), c = document.getElementById('story-file-chip').getBoundingClientRect(), st = document.querySelector('.story-chip-state').getBoundingClientRect();
    return { overflow: bar.scrollWidth - bar.clientWidth, chipRight: c.right, stateRight: st.right, actionsLeft: document.querySelector('#topbar .actions').getBoundingClientRect().left, searchLeft: Math.round(document.getElementById('search').getBoundingClientRect().left), searchWidth: document.getElementById('search').getBoundingClientRect().width };
  });

  // first sight: one quiet label; nothing over the view
  expect(await label()).toBe('In this browser only');
  await expect(line).toBeHidden();
  const first = await fits();
  expect(first.overflow).toBeLessThanOrEqual(0);

  // Scenario, Save to a file…
  disk.nextSave = FILE;
  await page.locator('#scenario-menu-btn').click();
  await page.locator('#scenario-menu [data-act="file-save"]').click();
  await expect.poll(label).toMatch(/^Example scenario · saved \d\d:\d\d$/);
  expect(JSON.parse(disk.text(FILE)).version).toBe(1);
  let f = await fits();
  expect(f.overflow, 'the top bar still fits with the file\'s name in it').toBeLessThanOrEqual(0);
  expect(f.stateRight, 'the words after the name are not cut').toBeLessThanOrEqual(f.chipRight + 0.5);
  expect(f.chipRight).toBeLessThanOrEqual(f.actionsLeft);
  expect(f.searchLeft, 'the search box has not moved').toBe(first.searchLeft);
  expect(f.searchWidth, 'the search box is still usable').toBeGreaterThan(120);

  // close and open again: the browser's permission is gone, as in Edge. The label is the button; nothing covers a control.
  disk.newVisit();
  await reloadApp(page, 4000);
  expect(await label()).toBe('Keep saving to Example scenario');
  await expect(line).toBeHidden();
  expect(await covered()).toEqual([]);
  await chip.click();
  await expect.poll(label).toMatch(/^Example scenario · saved/);
  await expect(page.locator('dialog.modal')).toHaveCount(0);

  // a change made now reaches the file
  await page.locator('#scenario-name').click();
  await page.locator('.scenario-name-input').fill('Carried on');
  await page.locator('.scenario-name-input').press('Enter');
  await expect.poll(() => JSON.parse(disk.text(FILE)).name).toBe('Carried on');

  // a save that fails: one line, in the Scenic look, over no control
  disk.failWrite = 'InvalidStateError';
  await page.locator('#scenario-name').click();
  await page.locator('.scenario-name-input').fill('While it is locked');
  await page.locator('.scenario-name-input').press('Enter');
  await expect(line).toBeVisible();
  expect((await line.boundingBox()).height).toBeLessThanOrEqual(34);
  expect(await covered()).toEqual([]);
  expect(await label()).toBe('Example scenario · NOT saved');
  expect(problems).toEqual([]);
});

test('undo and deleting in the delivered edition: the question, the line with Undo, Ctrl+Z; nothing new lies over the view', async ({ app }) => {
  // the pair of buttons sits in the top bar, in one row with the rest, at his window size
  const box = (sel) => app.locator(sel).boundingBox();
  const bar = await box('#topbar'), undo = await box('#btn-undo'), redo = await box('#btn-redo'), add = await box('#btn-add'), help = await box('#btn-help'), view = await box('#viewport');
  expect(bar.height).toBeLessThan(60);
  expect(undo.y + undo.height).toBeLessThanOrEqual(view.y);
  expect(redo.x + redo.width).toBeLessThanOrEqual(add.x + 1);
  expect(help.x + help.width).toBeLessThanOrEqual(1536);
  expect(Math.abs(help.y - add.y)).toBeLessThan(3);
  await expect(app.locator('#btn-undo')).toBeDisabled();
  // delete the example's Gateway Station from the list
  const before = await app.evaluate(() => JSON.stringify(window.__ssm.store.get().objects));
  const row = app.locator('#object-list .row.custom', { hasText: 'Gateway Station' });
  await row.hover();
  await row.locator('[data-del]').click();
  const dialog = app.locator('dialog.modal');
  await expect(dialog.locator('h2')).toHaveText('Delete Gateway Station?');
  await expect(dialog).toContainText('Nothing else depends on Gateway Station, so nothing else changes.');
  await expect(dialog).toContainText('You can bring it back with Undo (Ctrl+Z).');
  await dialog.locator('[data-a="ok"]').click();
  const line = app.locator('.toast.has-action', { hasText: 'Deleted Gateway Station' });
  await expect(line).toBeVisible();
  // the line is at the bottom of the view, clear of the view's own controls (the look switch, the chips, the View menu)
  const lineBox = await line.boundingBox();
  for (const sel of ['#look-switch', '#toggle-chips', '#view-menu-btn']) { const b = await box(sel); expect(lineBox.y, `the line is below ${sel}`).toBeGreaterThan(b.y + b.height); }
  expect((await state(app, 'objects')).map((o) => o.name)).not.toContain('Gateway Station');
  await expect(app.locator('#btn-undo')).toHaveAttribute('title', 'Undo: delete Gateway Station (Ctrl+Z)');
  await app.locator('#canvas-host').hover();
  await app.keyboard.press('Control+z');
  expect(await app.evaluate(() => JSON.stringify(window.__ssm.store.get().objects))).toBe(before);
  await expect(line).toHaveCount(0);
  await app.keyboard.press('Control+y');
  expect((await state(app, 'objects')).map((o) => o.name)).not.toContain('Gateway Station');
  await app.locator('#btn-undo').click();
  expect(await app.evaluate(() => JSON.stringify(window.__ssm.store.get().objects))).toBe(before);
});

test('the case that froze the tool for a minute, in the delivered edition: a station deleted under a ship sent off from it', async ({ app }) => {
  const T = civilToJd(2026, 12, 27);
  await app.evaluate((T) => {
    const { store, history } = window.__ssm;
    const base = { color: '#5aa9ff', notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true };
    store.set({ jd: T, playing: false, selection: null, focus: 'sun', objects: [
      { ...base, id: 'st', name: 'Hub Station', type: 'station', motion: { kind: 'orbit', parent: 'earth', aKm: 42164, e: 0, iDeg: 0, omDeg: 0, wDeg: 0, m0Deg: 0, epochJd: T } },
      { ...base, id: 'sh', name: 'Docked Ship', type: 'ship', drive: { kind: 'torch', accelG: 0.3 }, motion: { kind: 'colocated', parent: 'st', label: 'Docked' } },
    ], events: [] });
    history.clear();
  }, T);
  await app.locator('#object-list .row.custom', { hasText: 'Docked Ship' }).click();
  await app.locator('#canvas-host').hover();
  await app.keyboard.press('g');
  await app.locator('#object-list .row[data-id="mars"]').click();
  await expect(app.locator('.toast.has-action', { hasText: 'Course set' })).toBeVisible();
  await app.waitForTimeout(1500);
  const row = app.locator('#object-list .row.custom', { hasText: 'Hub Station' });
  await row.hover();
  await row.locator('[data-del]').click();
  await expect(app.locator('dialog.modal .delete-deps li')).toHaveText(['Docked Ship has a trip that starts from it: the trip keeps its dates and uses the place where Hub Station would have been.']);
  await app.locator('dialog.modal [data-a="ok"]').click();
  // the page goes on answering: sampled for six seconds, it never keeps a question waiting for three
  let worst = 0;
  const t0 = Date.now();
  while (Date.now() - t0 < 6000) {
    const a = Date.now();
    await app.evaluate(() => new Promise((r) => setTimeout(r, 0)));
    worst = Math.max(worst, Date.now() - a);
    await app.waitForTimeout(100);
  }
  expect(worst, `the page went without answering for ${worst} ms (it was 76,000)`).toBeLessThan(3000);
  expect(JSON.stringify(await state(app, 'objects'))).not.toContain('"st"');
  expect(await app.evaluate(() => window.__ssm.store.get().ctx.problems.size)).toBe(0);
  // and it opens again in seconds
  const t1 = Date.now();
  await reloadApp(app);
  expect(Date.now() - t1 - 1500, 'reopening (it was 115,000 ms)').toBeLessThan(20_000);
  expect((await state(app, 'objects')).map((o) => o.name)).toEqual(['Docked Ship']);
  await expect(app.locator('dialog.modal')).toHaveCount(0);
});
