// The full edition opened from disk (file://), with the synthetic test maps of scripts/maps/make-test-maps.mjs:
// maps load through script tags, sit the right way round on their world, sharpen as the camera approaches, respect
// the memory limit, and a missing map falls back to the light-edition look without an error. (Brief task 1.2.)
import { test, expect, state, pixelAt, lookAtSurface, settle, reloadApp } from './helpers.js';
import { civilToJd } from '../../src/astro/time.js';

const JD = civilToJd(2026, 12, 22);
const debug = (page) => page.evaluate(() => window.__ssm.app.view.scenic.debug());
// a pure colour of the test map, whatever the lighting and tone curve make of its brightness
const red = (c) => c[0] > 90 && c[1] < 0.4 * c[0] && c[2] < 0.4 * c[0];
const green = (c) => c[1] > 90 && c[0] < 0.4 * c[1] && c[2] < 0.4 * c[1];

test('the full edition starts in Scenic and its first frame loads next to nothing', async ({ app }) => {
  expect(await app.evaluate(() => window.__ssm.edition)).toBe('full');
  expect(await state(app, 'look')).toBe('scenic');
  await expect(app.locator('#look-switch [data-look="scenic"]')).toHaveAttribute('aria-pressed', 'true');
  const d = await debug(app);
  expect(d.maps.hasManifest).toBe(true);
  // brief: show the first scenic frame having loaded no more than 15 MB of maps
  expect(d.maps.bytesLoaded).toBeLessThanOrEqual(15 * 1024 * 1024);
});

test('a map sits the right way round: landmarks, east and north (Mars)', async ({ app }) => {
  // (the example scenario's Olympus Base is drawn on that very spot: put the user's markers away for this)
  await app.evaluate(() => { const s = window.__ssm.store; s.set({ hiddenIds: s.get().objects.map((o) => o.id) }); });
  // straight down on Olympus Mons (18.65 N, 226.2 E): the test map has a red disc there
  let v = await lookAtSurface(app, 'mars', 226.2, 18.65, { jd: JD });
  expect(red(await pixelAt(app, v.centre.x, v.centre.y)), 'Olympus Mons under the camera').toBe(true);
  // Syrtis Major (8 N, 69 E): green
  v = await lookAtSurface(app, 'mars', 69, 8, { jd: JD });
  expect(green(await pixelAt(app, v.centre.x, v.centre.y)), 'Syrtis Major under the camera').toBe(true);
  // over 0 N, 0 E at local noon: the test map is blue-tinted east of the prime meridian and yellow-tinted west of
  // it, and lighter in the north. A mirrored map swaps the tints; an upside-down one swaps north and south.
  v = await lookAtSurface(app, 'mars', 0, 0, { jd: JD, also: [[25, 0], [-25, 0], [0, 35], [0, -35]] });
  const [east, west, north, south] = [];
  const px = [];
  for (const p of v.points) px.push(await pixelAt(app, p.x, p.y));
  // (compared with each other, not with fixed numbers: Mars's dusty air warms every colour a little, by an amount
  // that differs slightly between browsers)
  const blueOverRed = (c) => c[2] / Math.max(c[0], 1);
  expect(blueOverRed(px[0]), `25 E is bluer than red: ${px[0].map((x) => x.toFixed(0))}`).toBeGreaterThan(1.1);
  expect(blueOverRed(px[1]), `25 W is redder than blue: ${px[1].map((x) => x.toFixed(0))}`).toBeLessThan(0.9);
  expect(blueOverRed(px[0]), 'east is much bluer than west').toBeGreaterThan(blueOverRed(px[1]) * 1.6);
  const lum = (c) => c[0] + c[1] + c[2];
  expect(lum(px[2]), 'north is lighter than south').toBeGreaterThan(lum(px[3]) * 1.25);
  void east; void west; void north; void south;
});

test('landmarks on the Moon and Io', async ({ app }) => {
  for (const [body, lon, lat, check, name] of [['moon', 349, -43, red, 'Tycho'], ['moon', 59, 17, green, 'Mare Crisium'], ['io', 51, 13, red, 'Loki Patera'], ['io', 105, -19, green, 'Pele']]) {
    const v = await lookAtSurface(app, body, lon, lat, { jd: JD, radii: 5 });
    const c = await pixelAt(app, v.centre.x, v.centre.y);
    expect(check(c), `${name} on ${body}: ${c.map((x) => x.toFixed(0))}`).toBe(true);
  }
});

/**
 * The view fills the window. Close to a world at High quality that is twice the pixels it was when panels stood beside
 * the view, and the software renderer of the test browser does not get through them in a minute: these tests, which are
 * about which maps are loaded and not about the layout, use a smaller window (close in, it still asks for the largest).
 */
const SMALLER = { width: 700, height: 560 };

test.describe('missing map', () => {
test.use({ viewport: SMALLER });
// the browser itself logs one line for the file that is not there; the app must not add anything to it
test.use({ allowConsole: [/ERR_FILE_NOT_FOUND/] });
test('maps sharpen as the camera approaches, and a missing map falls back quietly', async ({ app }) => {
  // the test browser's software renderer gets Low quality (2K maps only) by default: ask for High
  await app.evaluate(() => window.__ssm.store.set({ quality: 'high' }));
  // from far away: the smallest level only
  await lookAtSurface(app, 'mars', 0, 0, { jd: JD, radii: 30 });
  let levels = await app.evaluate(() => window.__ssm.app.view.scenic.maps.stats());
  expect(levels.ready).toBeGreaterThanOrEqual(1);
  const before = levels.bytesLoaded;
  // close in: the sharper levels arrive
  await lookAtSurface(app, 'mars', 0, 0, { jd: JD, radii: 1.3 });
  await expect.poll(async () => (await debug(app)).maps.bytesLoaded).toBeGreaterThan(before);
  // Venus is listed in the manifest but its file does not exist: it is drawn with its light-edition look, no error
  await lookAtSurface(app, 'venus', 0, 0, { jd: JD, radii: 4 });
  const d = await debug(app);
  expect(d.discs).toContain('venus');
  expect(d.maps.failed).toBe(1);
  // and it is not a black ball: the middle of its sunlit disc is bright
  const v = await lookAtSurface(app, 'venus', 0, 0, { jd: JD, radii: 4 });
  const c = await pixelAt(app, v.centre.x, v.centre.y);
  expect(c[0] + c[1] + c[2], 'Venus is drawn with its plain look').toBeGreaterThan(200);
});
});

test.describe('the largest maps', () => {
test.use({ viewport: SMALLER });
test('never more than three of the largest maps in graphics memory', async ({ app }) => {
  await app.evaluate(() => window.__ssm.store.set({ quality: 'high' }));
  // visit five mapped worlds close up, one after another: each wants its largest map
  for (const body of ['mars', 'moon', 'io', 'europa', 'ganymede', 'callisto']) {
    await lookAtSurface(app, body, 0, 0, { jd: JD, radii: 1.3 });
    await settle(app);
    expect((await debug(app)).maps.big, `after visiting ${body}`).toBeLessThanOrEqual(3);
  }
  // and the largest maps really are in use (the limit is not met by never loading them)
  expect((await debug(app)).maps.big).toBeGreaterThanOrEqual(2);
});
});

test('Low quality keeps to the smallest maps', async ({ app }) => {
  // the software renderer of the test Chrome is picked as Low automatically; elsewhere, choose Low
  const perf = await app.evaluate(() => window.__ssm.app.view.perf());
  if (/swiftshader|llvmpipe|software/i.test(perf.gpu)) expect(perf.autoPick).toBe('low');
  else {
    // choose Low in the View menu and start again, so that nothing loaded at a higher quality is still in memory
    await app.locator('#look-switch [data-look="scenic"]').click();
    await app.locator('#view-menu-btn').click();
    await app.locator('#view-menu [data-quality="low"]').click();
    await app.keyboard.press('Escape');
    await reloadApp(app);
  }
  await lookAtSurface(app, 'mars', 0, 0, { jd: JD, radii: 1.3 });
  await app.waitForTimeout(500);
  const m = (await debug(app)).maps;
  expect(m.big).toBe(0);
  // Mars at 2K and, where the edition has one, the Milky Way at 2K: nothing sharper
  expect(m.ready).toBeLessThanOrEqual(2);
  expect(m.bytesLoaded).toBeLessThan(20000);
});

test('the sky map sits the right way round, and the named stars are where the map says', async ({ app }) => {
  // The synthetic sky map (equatorial frame, right ascension to the right) has coloured discs at known places.
  // Aim the view near each place and read the colour where that direction lands on the page.
  const EPS = (23.4392911 * Math.PI) / 180;
  const fromRaDec = (ra, dec) => {
    const a = (ra * Math.PI) / 180, d = (dec * Math.PI) / 180;
    const x = Math.cos(d) * Math.cos(a), y = Math.cos(d) * Math.sin(a), z = Math.sin(d);
    return [x, y * Math.cos(EPS) + z * Math.sin(EPS), -y * Math.sin(EPS) + z * Math.cos(EPS)]; // equatorial -> ecliptic
  };
  // a channel counts as "on" well above the others (the small test map is a JPEG, so edges bleed a little)
  const on = (c, k) => c[k] > 100 && c[k] > 0.7 * Math.max(...c), off = (c, k) => c[k] < 0.55 * Math.max(...c);
  const is = {
    red: (c) => on(c, 0) && off(c, 1) && off(c, 2), green: (c) => on(c, 1) && off(c, 0) && off(c, 2),
    blue: (c) => on(c, 2) && off(c, 0) && off(c, 1), magenta: (c) => on(c, 0) && on(c, 2) && off(c, 1),
    yellow: (c) => on(c, 0) && on(c, 1) && off(c, 2), cyan: (c) => on(c, 1) && on(c, 2) && off(c, 0),
  };
  await app.evaluate(() => {
    const { store, app } = window.__ssm;
    store.set({ look: 'scenic', focus: 'sun', selection: null, playing: false });
    store.set({ scenicToggles: { ...store.get().scenicToggles, labels: false, custom: false, asteroids: false, comets: false, moons: false } });
    const sky = app.view.scenic.sky;
    sky.setMilkyWayLook({ gain: 1, saturation: 1, contrast: 1 }); // show the map as stored
    sky.setLimitMag(-5); // no star points over the markers
  });
  const places = [
    ['the galactic centre', fromRaDec(266.4, -29.0), 'red'],
    ['RA 6h, Dec 0', fromRaDec(90, 0), 'yellow'],
    ['RA 0, Dec 0', fromRaDec(0, 0), 'cyan'],
    ['the north celestial pole', fromRaDec(0, 90), 'blue'],
    // the star catalogue and the map must agree: the map's Vega and Sirius discs are where the catalogue's stars are
    ['Vega', null, 'green'], ['Sirius', null, 'magenta'],
  ];
  for (const [name, dir, colour] of places) {
    const p = await app.evaluate(({ name, dir }) => {
      const { app } = window.__ssm;
      const d = dir ?? app.view.scenic.sky.starDirection(name).toArray();
      // look 15 degrees to one side of the place, so the Sun (the centre of the view) is not on top of it
      const ref = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
      const side = [d[1] * ref[2] - d[2] * ref[1], d[2] * ref[0] - d[0] * ref[2], d[0] * ref[1] - d[1] * ref[0]];
      const n = Math.hypot(...side);
      const look = [0, 1, 2].map((k) => d[k] + 0.27 * side[k] / n);
      const cam = app.view.camera;
      app.view.moveCamera({ id: 'sun', distance: 40, dir: cam.position.clone().set(-look[0], -look[1], -look[2]), animate: false, recentre: true });
      // wait until the camera has really moved there (a frame has to be drawn first), then project the place
      const ln = Math.hypot(...look);
      return new Promise((res) => {
        const t0 = performance.now();
        const check = () => {
          const p = cam.position, n = p.length() || 1;
          const aligned = -(p.x * look[0] + p.y * look[1] + p.z * look[2]) / (n * ln) > 0.9999;
          if (!aligned && performance.now() - t0 < 8000) { setTimeout(check, 50); return; }
          cam.updateMatrixWorld();
          const rect = document.querySelector('canvas.gl-canvas').getBoundingClientRect();
          const v = p.clone().set(p.x + d[0] * 1e4, p.y + d[1] * 1e4, p.z + d[2] * 1e4).project(cam);
          res({ x: rect.left + (v.x + 1) * 0.5 * rect.width, y: rect.top + (1 - v.y) * 0.5 * rect.height });
        };
        setTimeout(check, 100);
      });
    }, { name, dir });
    await settle(app);
    expect(Number.isFinite(p.x) && Number.isFinite(p.y) && p.x > 0 && p.y > 0, `${name} lands on the page: ${JSON.stringify(p)}`).toBe(true);
    const c = await pixelAt(app, p.x, p.y);
    expect(is[colour](c), `${name} should be ${colour}: ${c.map((x) => x.toFixed(0))}`).toBe(true);
  }
});
