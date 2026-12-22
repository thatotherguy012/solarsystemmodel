// The full edition opened from disk (file://), with the synthetic test maps of scripts/maps/make-test-maps.mjs:
// maps load through script tags, sit the right way round on their world, sharpen as the camera approaches, respect
// the memory limit, and a missing map falls back to the light-edition look without an error. (Brief task 1.2.)
import { test, expect, state, pixelAt, lookAtSurface } from './helpers.js';
import { civilToJd } from '../../src/astro/time.js';

const JD = civilToJd(2026, 12, 22);
const debug = (page) => page.evaluate(() => window.__ssm.app.view.scenic.debug());
const red = (c) => c[0] > 150 && c[1] < 90 && c[2] < 90;
const green = (c) => c[1] > 150 && c[0] < 90 && c[2] < 90;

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
  const blueish = (c) => c[2] > c[0] * 1.3, yellowish = (c) => c[0] > c[2] * 1.3;
  expect(blueish(px[0]), `25 E is blue-tinted: ${px[0].map((x) => x.toFixed(0))}`).toBe(true);
  expect(yellowish(px[1]), `25 W is yellow-tinted: ${px[1].map((x) => x.toFixed(0))}`).toBe(true);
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

test.describe('missing map', () => {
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

test('never more than three of the largest maps in graphics memory', async ({ app }) => {
  await app.evaluate(() => window.__ssm.store.set({ quality: 'high' }));
  // visit five mapped worlds close up, one after another: each wants its largest map
  for (const body of ['mars', 'moon', 'io', 'europa', 'ganymede', 'callisto']) {
    await lookAtSurface(app, body, 0, 0, { jd: JD, radii: 1.3 });
    await app.waitForTimeout(300);
    expect((await debug(app)).maps.big, `after visiting ${body}`).toBeLessThanOrEqual(3);
  }
  expect((await debug(app)).maps.big).toBe(3);
});

test('Low quality keeps to the smallest maps', async ({ app }) => {
  // the software renderer of the test Chrome is picked as Low automatically; elsewhere, choose Low
  const perf = await app.evaluate(() => window.__ssm.app.view.perf());
  if (/swiftshader|llvmpipe|software/i.test(perf.gpu)) expect(perf.autoPick).toBe('low');
  else await app.evaluate(() => window.__ssm.store.set({ quality: 'low' }));
  await lookAtSurface(app, 'mars', 0, 0, { jd: JD, radii: 1.3 });
  await app.waitForTimeout(500);
  const m = (await debug(app)).maps;
  expect(m.big).toBe(0);
  expect(m.ready).toBe(1);
});
