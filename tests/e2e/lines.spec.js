// The lines in the view (orbit lines, the orbit rings of stations, ships' routes) in the two looks.
// These tests read what is actually drawn, not what the chips say: the first delivery passed a test of the chips
// while the Scenic look drew the ships' routes with no orbits round them, which looked like broken pieces of orbit.
import { test, expect, reloadApp, state, drawnLines, selectObject, layerSwitch } from './helpers.js';

const scenic = (app) => app.locator('#look-switch [data-look="scenic"]').click();
const chart = (app) => app.locator('#look-switch [data-look="chart"]').click();
const note = (app) => app.locator('#lines-strip');
/** the switch as the page has it (what it says), whether or not the Layers list is open; clickChip opens the list first */
const chip = (app, key) => app.locator(`#toggle-chips [data-key="${key}"]`);
const clickChip = async (app, key) => { await (await layerSwitch(app, key)).click(); await app.keyboard.press('Escape'); };

test('Scenic starts with no lines of any kind and says why; one click brings every line back, and it is remembered', async ({ app }) => {
  // Chart, as the light edition opens: orbits, routes and station rings are all drawn, and there is no note
  await expect.poll(async () => (await drawnLines(app)).orbit).toBeGreaterThan(8);
  const inChart = await drawnLines(app);
  expect(inChart.orbit).toBeGreaterThan(8);
  expect(inChart.route).toBeGreaterThan(0);
  await expect(note(app)).toBeHidden();

  await scenic(app);
  await expect.poll(() => drawnLines(app)).toEqual({ orbit: 0, route: 0, ring: 0 });
  await expect(note(app)).toBeVisible();
  await expect(note(app)).toContainText("orbit lines and ships' routes are hidden");

  await note(app).locator('[data-f=show]').click();
  await expect(chip(app, 'orbits')).toHaveAttribute('aria-pressed', 'true');
  await expect(note(app)).toBeHidden();
  await expect.poll(async () => (await drawnLines(app)).orbit).toBeGreaterThan(8);
  expect((await drawnLines(app)).route).toBeGreaterThan(0);

  // switching the lines off again by hand does not bring the note back: he has found the switch
  await clickChip(app, 'orbits');
  await expect.poll(() => drawnLines(app)).toEqual({ orbit: 0, route: 0, ring: 0 });
  await expect(note(app)).toBeHidden();
  await clickChip(app, 'orbits');

  await reloadApp(app);
  expect(await state(app, 'look')).toBe('scenic');
  await expect(note(app)).toBeHidden();
  await expect.poll(async () => (await drawnLines(app)).orbit).toBeGreaterThan(8);
  expect((await drawnLines(app)).route).toBeGreaterThan(0);
});

test('the note can be dismissed, and stays dismissed', async ({ app }) => {
  await scenic(app);
  await expect(note(app)).toBeVisible();
  await note(app).locator('[data-f=dismiss]').click();
  await expect(note(app)).toBeHidden();
  await expect.poll(() => drawnLines(app)).toEqual({ orbit: 0, route: 0, ring: 0 });
  await chart(app);
  await scenic(app);
  await expect(note(app)).toBeHidden();
  await reloadApp(app);
  await expect(note(app)).toBeHidden();
});

test('with the lines off in Scenic, a ship that is selected still shows its own route, and only its own', async ({ app }) => {
  await scenic(app);
  await expect.poll(() => drawnLines(app)).toEqual({ orbit: 0, route: 0, ring: 0 });
  const id = await selectObject(app, 'Ardent');
  await expect.poll(async () => (await drawnLines(app)).route).toBeGreaterThan(0);
  const names = await app.evaluate(() => {
    const out = new Set();
    window.__ssm.app.view.scene.traverse((o) => { if (o.isLine && o.visible && /^route-/.test(o.name)) out.add(o.name); });
    return [...out];
  });
  expect(names).toEqual([`route-${id}`]);
  expect((await drawnLines(app)).orbit).toBe(0);
});

test('Chart draws ships\' routes whatever the Orbits chip says, as it always has', async ({ app }) => {
  expect(await state(app, 'look')).toBe('chart');
  // (routes worked out under gravity arrive a moment after the page opens: wait until their number holds still)
  let before = -1;
  await expect.poll(async () => { const n = (await drawnLines(app)).route; const same = n > 0 && n === before; before = n; return same; }, { intervals: [700] }).toBe(true);
  await clickChip(app, 'orbits');
  await expect.poll(async () => (await drawnLines(app)).orbit).toBe(0);
  expect((await drawnLines(app)).route).toBe(before);
  await expect(note(app)).toBeHidden();
});

/**
 * How far (pixels) a world's own orbit line passes from the world's centre on the screen, worked out the way the
 * graphics card does it: the line's stored points and its placement both in single precision.
 */
const lineGapPx = (page, id) => page.evaluate((bodyId) => {
  const v = window.__ssm.app.view;
  let line = null;
  v.scene.traverse((o) => { if (o.isLine && o.name === `orbit-${bodyId}`) line = o; });
  if (!line || !line.visible) return null;
  const cam = v.camera;
  cam.updateMatrixWorld();
  line.updateMatrixWorld();
  const f = Math.fround;
  const mv = cam.matrixWorldInverse.clone().multiply(line.matrixWorld).elements.map(f);
  const pr = cam.projectionMatrix.elements.map(f);
  const rect = document.querySelector('canvas.gl-canvas').getBoundingClientRect();
  const pos = line.geometry.getAttribute('position').array, n = line.geometry.drawRange.count;
  const pts = [];
  for (let k = 0; k < n; k++) {
    const x = pos[3 * k], y = pos[3 * k + 1], z = pos[3 * k + 2];
    const ex = f(f(f(mv[0] * x) + f(mv[4] * y)) + f(f(mv[8] * z) + mv[12]));
    const ey = f(f(f(mv[1] * x) + f(mv[5] * y)) + f(f(mv[9] * z) + mv[13]));
    const ez = f(f(f(mv[2] * x) + f(mv[6] * y)) + f(f(mv[10] * z) + mv[14]));
    if (ez >= 0) { pts.push(null); continue; } // behind the camera
    const cx = f(pr[0] * ex), cy = f(pr[5] * ey), cw = -ez;
    pts.push([(cx / cw + 1) * 0.5 * rect.width, (1 - cy / cw) * 0.5 * rect.height]);
  }
  const it = v.items.find((i) => i.id === bodyId);
  let best = Infinity;
  for (let k = 0; k + 1 < pts.length; k++) {
    const a = pts[k], b = pts[k + 1];
    if (!a || !b) continue;
    const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((it.x - a[0]) * dx + (it.y - a[1]) * dy) / L2)) : 0;
    best = Math.min(best, Math.hypot(it.x - (a[0] + t * dx), it.y - (a[1] + t * dy)));
  }
  return { gap: best, r: it.r };
}, id);

test('close up, a world sits on its own orbit line, also far from the Sun and while time runs', async ({ app }) => {
  // (the old tool drew Pluto's, Halley's and Sedna's lines tens of pixels off them at this zoom, and Earth's line
  // 56 pixels from Earth's centre; in the Scenic look one zooms in this far all the time)
  const moveTo = (id, radii) => app.evaluate(({ id, radii }) => {
    const { store, app: a, api } = window.__ssm;
    store.set({ focus: id, selection: id, playing: false });
    a.view.moveCamera({ id, distance: radii * api.getBody(id).radiusKm / 149597870.7, animate: false, recentre: true });
  }, { id, radii });
  for (const look of ['chart', 'scenic']) {
    await app.evaluate((l) => window.__ssm.store.set({ look: l, markerPx: 0 }), look);
    if (look === 'scenic') await app.evaluate(() => { const s = window.__ssm.store.get(); if (!s.scenicToggles.orbits) document.querySelector('#toggle-chips [data-key="orbits"]').click(); });
    for (const id of ['earth', 'mars', 'pluto', 'sedna', 'halley', 'io', 'titan']) {
      await moveTo(id, 4);
      for (const stepDays of [0, 0.01, 0.37, 11]) {
        if (stepDays) await app.evaluate((d) => { const s = window.__ssm.store; s.set({ jd: s.get().jd + d }); }, stepDays);
        await expect.poll(async () => (await lineGapPx(app, id))?.gap ?? 999, { message: `${look}: ${id} after ${stepDays} days` }).toBeLessThan(2.5);
      }
    }
  }
});
