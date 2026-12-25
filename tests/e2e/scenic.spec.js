// The Scenic / Chart switch (brief task 1.1), in the light edition: both looks, the remembered choice, and layers
// that belong to each look.
import { test, expect, reloadApp, state, layerSwitch } from './helpers.js';

const debug = (page) => page.evaluate(() => window.__ssm.app.view.scenic.debug());

test('the light edition starts in Chart, switches to Scenic and remembers it', async ({ app }) => {
  expect(await app.evaluate(() => window.__ssm.edition)).toBe('light');
  expect(await state(app, 'look')).toBe('chart');
  await expect(app.locator('#look-switch [data-look="chart"]')).toHaveAttribute('aria-pressed', 'true');
  await app.locator('#layers-menu-btn').click();
  await expect(app.locator('.marker-size')).toBeVisible();

  await app.locator('#look-switch [data-look="scenic"]').click();
  await app.locator('#layers-menu-btn').click();
  await expect(app.locator('#toggle-chips')).toBeVisible();
  expect(await state(app, 'look')).toBe('scenic');
  await expect(app.locator('#app')).toHaveAttribute('data-look', 'scenic');
  await expect(app.locator('.marker-size')).toBeHidden();
  // no maps in the light edition: nothing is ever requested
  const d = await debug(app);
  expect(d.maps.hasManifest).toBe(false);
  expect(d.maps.bytesLoaded).toBe(0);

  await reloadApp(app);
  expect(await state(app, 'look')).toBe('scenic');
});

test('Scenic hides orbit lines, the grid and the belt by default, without touching the Chart layers', async ({ app }) => {
  const chartToggles = await state(app, 'toggles');
  expect(chartToggles.orbits).toBe(true);
  expect(chartToggles.grid).toBe(true);
  await app.locator('#look-switch [data-look="scenic"]').click();
  for (const key of ['orbits', 'belt']) await expect(app.locator(`#toggle-chips [data-key="${key}"]`)).toHaveAttribute('aria-pressed', 'false');
  await expect(app.locator('#toggle-chips [data-key="labels"]')).toHaveAttribute('aria-pressed', 'true');
  // switching a layer on in Scenic is remembered for Scenic only
  await (await layerSwitch(app, 'orbits')).click();
  await expect(app.locator('#toggle-chips [data-key="orbits"]')).toHaveAttribute('aria-pressed', 'true');
  expect((await state(app, 'scenicToggles')).orbits).toBe(true);
  expect(await state(app, 'toggles')).toEqual(chartToggles);
  await app.locator('#look-switch [data-look="chart"]').click();
  await expect(app.locator('#toggle-chips [data-key="belt"]')).toHaveAttribute('aria-pressed', 'true');
  expect(await state(app, 'toggles')).toEqual(chartToggles);
});

test('Scenic draws worlds at true size: a disc when close, a point of light when far', async ({ app }) => {
  await app.locator('#look-switch [data-look="scenic"]').click();
  // from 3.5 AU nothing but the Sun is big enough to be a disc
  await app.waitForTimeout(300);
  expect((await debug(app)).discs).toEqual([]);
  // labels, selection and picking still work: every planet has a screen item
  const planets = await app.evaluate(() => window.__ssm.app.view.items.filter((i) => ['earth', 'mars', 'jupiter', 'saturn'].includes(i.id) && i.visible).length);
  expect(planets).toBe(4);
  // follow Jupiter: it becomes a disc, and its true on-screen radius is what the item reports
  await app.locator('#object-list .row[data-id="jupiter"]').click();
  await expect.poll(async () => (await debug(app)).discs.includes('jupiter')).toBe(true);
  await app.waitForTimeout(1200); // the camera glides to its new distance
  const info = await app.evaluate(() => {
    const it = window.__ssm.app.view.items.find((i) => i.id === 'jupiter');
    const cam = window.__ssm.app.view.camera;
    const h = document.querySelector('canvas.gl-canvas').getBoundingClientRect().height;
    const expected = (69911 / 149597870.7 / it.camDist) * (h / 2) / Math.tan((cam.fov * Math.PI) / 360);
    return { r: it.r, expected };
  });
  expect(info.r).toBeGreaterThan(4);
  expect(Math.abs(info.r - info.expected) / info.expected).toBeLessThan(0.01);
  // the exposure follows the sunlight out there (Jupiter: about 5.2 AU, so about 27 times the 1 AU exposure)
  await expect.poll(async () => (await debug(app)).exposure).toBeGreaterThan(20);
  expect((await debug(app)).exposure).toBeLessThan(35);
});

test('nothing is redrawn while time is paused and nothing moves', async ({ app }) => {
  const perf = () => app.evaluate(() => window.__ssm.app.view.perf());
  for (const look of ['chart', 'scenic']) {
    await app.evaluate((l) => window.__ssm.store.set({ look: l, playing: false }), look);
    await app.locator('#canvas-host').hover();
    // let the camera, the exposure and anything loading settle: wait until a whole second passes with at most the
    // safety frame drawn
    await expect.poll(async () => { const p = await perf(); await app.waitForTimeout(1000); return (await perf()).rendered - p.rendered; }, { timeout: 30000 }).toBeLessThanOrEqual(2);
    const a = await perf();
    await app.waitForTimeout(3000);
    const b = await perf();
    // three seconds at 60 frames a second would be 180 redraws; only the once-a-second safety frame is allowed
    expect(b.rendered - a.rendered, `${look}: redraws while idle`).toBeLessThanOrEqual(5);
    expect(b.skipped - a.skipped, `${look}: animation frames skipped while idle`).toBeGreaterThan(60);
    // zooming redraws
    await app.mouse.wheel(0, -200);
    await app.waitForTimeout(400);
    const c = await perf();
    expect(c.rendered - b.rendered, `${look}: redraws after a wheel zoom`).toBeGreaterThanOrEqual(3);
  }
  // running time redraws continuously
  const d = await perf();
  await app.evaluate(() => window.__ssm.store.set({ playing: true }));
  await app.waitForTimeout(1500);
  await app.evaluate(() => window.__ssm.store.set({ playing: false }));
  const e = await perf();
  expect(e.rendered - d.rendered).toBeGreaterThan(6); // the software renderer of the test browser is slow
});

test('quality: an automatic pick, and the View menu to change it', async ({ app }) => {
  await app.locator('#look-switch [data-look="scenic"]').click();
  await app.waitForTimeout(300);
  let perf = await app.evaluate(() => window.__ssm.app.view.perf());
  // the test Chrome draws in software and is picked as Low; a browser on the real graphics card is picked higher
  const software = /swiftshader|llvmpipe|software/i.test(perf.gpu);
  expect(perf.autoPick).toBe(software ? 'low' : perf.autoPick);
  expect(['low', 'medium', 'high']).toContain(perf.autoPick);
  expect(perf.quality).toBe(perf.autoPick);
  await app.locator('#view-menu-btn').click();
  await expect(app.locator('#view-menu [data-quality="auto"]')).toHaveAttribute('aria-checked', 'true');
  await app.locator('#view-menu [data-quality="high"]').click();
  await expect(app.locator('#view-menu [data-quality="high"]')).toHaveAttribute('aria-checked', 'true');
  await app.waitForTimeout(300);
  perf = await app.evaluate(() => window.__ssm.app.view.perf());
  expect(perf.quality).toBe('high');
  // "true sunlight": one fixed exposure, set for Earth
  await app.locator('#view-menu [data-sunlight]').click();
  expect(await state(app, 'sunlight')).toBe('true');
  await app.keyboard.press('Escape');
  await app.locator('#object-list .row[data-id="neptune"]').click();
  // one fixed exposure, the one that is right at Earth, although Neptune's sunlight is 900 times weaker
  // (the exposure adapts over about half a second of drawn frames, so wait for it rather than for the clock)
  await expect.poll(async () => (await app.evaluate(() => window.__ssm.app.view.scenic.debug())).exposure, { timeout: 15000 }).toBeCloseTo(1, 1);
  await reloadApp(app);
  expect(await state(app, 'quality')).toBe('high');
  expect(await state(app, 'sunlight')).toBe('true');
  // the options are not offered in the Chart look
  await app.locator('#look-switch [data-look="chart"]').click();
  await app.locator('#view-menu-btn').click();
  await expect(app.locator('#view-menu [data-quality="high"]')).toBeHidden();
});
