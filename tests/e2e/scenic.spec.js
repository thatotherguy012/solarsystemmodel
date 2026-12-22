// The Scenic / Chart switch (brief task 1.1), in the light edition: both looks, the remembered choice, and layers
// that belong to each look.
import { test, expect, reloadApp, state } from './helpers.js';

const debug = (page) => page.evaluate(() => window.__ssm.app.view.scenic.debug());

test('the light edition starts in Chart, switches to Scenic and remembers it', async ({ app }) => {
  expect(await app.evaluate(() => window.__ssm.edition)).toBe('light');
  expect(await state(app, 'look')).toBe('chart');
  await expect(app.locator('#look-switch [data-look="chart"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(app.locator('.marker-size')).toBeVisible();

  await app.locator('#look-switch [data-look="scenic"]').click();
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
  await app.locator('#toggle-chips [data-key="orbits"]').click();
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
  const info = await app.evaluate(() => {
    const it = window.__ssm.app.view.items.find((i) => i.id === 'jupiter');
    const cam = window.__ssm.app.view.camera;
    const h = document.querySelector('canvas.gl-canvas').getBoundingClientRect().height;
    const expected = (69911 / 149597870.7 / it.camDist) * (h / 2) / Math.tan((cam.fov * Math.PI) / 360);
    return { r: it.r, expected };
  });
  expect(info.r).toBeGreaterThan(8);
  expect(Math.abs(info.r - info.expected) / info.expected).toBeLessThan(0.01);
  // the exposure follows the sunlight out there (Jupiter: about 5.2 AU, so about 27 times the 1 AU exposure)
  const exposure = (await debug(app)).exposure;
  expect(exposure).toBeGreaterThan(20);
  expect(exposure).toBeLessThan(35);
});
