// Defects found by the hostile review of the first delivery, each pinned by a click-through test (the light
// edition: `dev` and `file`). The same things on the real full edition, with real maps and the real graphics card,
// are in tests/real (npm run test:real). See docs/BUILD-LOG.md, "Hostile review".
import { test, expect, reloadApp, state, objectByName, selectObject, cameraAtRest, settle, clickGlobe } from './helpers.js';
import { civilToJd } from '../../src/astro/time.js';

const JD = civilToJd(2026, 12, 22);
const AU_KM = 149597870.7;
const scenic = async (app) => { await app.locator('#look-switch [data-look="scenic"]').click(); await expect.poll(() => state(app, 'look')).toBe('scenic'); };
const item = (app, id) => app.evaluate((x) => { const i = window.__ssm.app.view.items.find((k) => k.id === x); return i ? { x: i.x, y: i.y, r: i.r, visible: i.visible, label: !!i.label?.visible, camDist: i.camDist } : null; }, id);
const canvasBox = (app) => app.locator('canvas.gl-canvas').boundingBox();

test('Scenic: going to a world shows the world itself, from its sunlit side', async ({ app }) => {
  await scenic(app);
  await app.evaluate((jd) => window.__ssm.store.set({ jd, playing: false }), JD + 12.5 / 24);
  await app.evaluate(() => window.__ssm.app.pick('jupiter'));
  await cameraAtRest(app);
  const j = await app.evaluate(() => {
    const { store, app: a, api } = window.__ssm;
    const v = a.view, s = store.get();
    const p = api.getPosition('jupiter', s.jd), d = Math.hypot(p[0], p[1], p[2]);
    const cam = v.camera.position, cd = cam.length();
    // cosine of the angle Sun - Jupiter - camera (Jupiter is the followed world, at the scene's origin)
    return { px: v.scenic.items.get('jupiter').px, cosPhase: -(p[0] * cam.x + p[1] * cam.y + p[2] * cam.z) / (d * cd) };
  });
  // (the first delivery left Jupiter about 20 pixels wide inside its moons' orbits, often as a thin crescent)
  expect(j.px, "Jupiter's radius on screen, pixels").toBeGreaterThan(60);
  expect(j.cosPhase, 'most of the disc is sunlit').toBeGreaterThan(0.6);
  // the Chart look still frames a world with its moons' orbits, as it always has
  await app.locator('#look-switch [data-look="chart"]').click();
  await app.evaluate(() => window.__ssm.app.pick('saturn'));
  await cameraAtRest(app);
  const camKm = await app.evaluate(() => window.__ssm.app.view.camera.position.length() * 149597870.7);
  expect(camKm, 'Chart: the camera stands back far enough for Titan and Iapetus').toBeGreaterThan(3e6);
});

test('a base with a place is drawn at that place, turns with its world and goes out of sight behind it', async ({ app }) => {
  await scenic(app);
  await app.evaluate((jd) => window.__ssm.store.set({ jd, playing: false }), JD + 8 / 24);
  const id = await selectObject(app, 'Olympus Base');
  await cameraAtRest(app);
  const where = () => app.evaluate((oid) => {
    const { store, app: a, api } = window.__ssm;
    const v = a.view, s = store.get();
    const it = v.items.find((i) => i.id === oid), mars = v.items.find((i) => i.id === 'mars');
    const o = s.objects.find((x) => x.id === oid);
    const d = api.lonLatToDirection(api.getBodyFrame('mars', s.jd), o.motion.lon, o.motion.lat);
    const R = api.getBody('mars').radiusKm / 149597870.7;
    const rect = document.querySelector('canvas.gl-canvas').getBoundingClientRect();
    const world = v.camera.position.clone().set(mars.rel[0] + d[0] * R, mars.rel[1] + d[1] * R, mars.rel[2] + d[2] * R);
    const p = world.clone().project(v.camera);
    // is the place on the side of Mars that faces the camera?
    const cam = v.camera.position;
    const facing = d[0] * (cam.x - mars.rel[0]) + d[1] * (cam.y - mars.rel[1]) + d[2] * (cam.z - mars.rel[2]) > R;
    return { marker: { x: it.x, y: it.y, visible: it.visible }, place: { x: (p.x + 1) * 0.5 * rect.width, y: (1 - p.y) * 0.5 * rect.height }, marsR: mars.r, facing };
  }, id);
  const a = await where();
  expect(a.marsR, 'Mars shows a disc').toBeGreaterThan(40);
  expect(a.facing, 'the camera arrives above the base').toBe(true);
  expect(a.marker.visible).toBe(true);
  expect(Math.hypot(a.marker.x - a.place.x, a.marker.y - a.place.y), 'the marker sits on 18.65 N, 226.2 E').toBeLessThan(3);
  // half a Mars day later the place is on the far side: the marker is gone; a full day later it is back
  await app.evaluate(() => { const s = window.__ssm.store; s.set({ jd: s.get().jd + 12.33 / 24 }); });
  await expect.poll(async () => (await where()).marker.visible).toBe(false);
  expect((await where()).facing).toBe(false);
  await app.evaluate(() => { const s = window.__ssm.store; s.set({ jd: s.get().jd + 12.33 / 24 }); });
  await expect.poll(async () => (await where()).marker.visible).toBe(true);
  const b = await where();
  expect(Math.hypot(b.marker.x - b.place.x, b.marker.y - b.place.y)).toBeLessThan(3);
});

test('zooming in on a base or a parked ship never carries the camera inside the planet', async ({ app }) => {
  // (a small window at Low quality: the test browser draws in software, and a planet filling the view is slow)
  test.setTimeout(240_000);
  await app.setViewportSize({ width: 900, height: 560 });
  await app.evaluate(() => window.__ssm.store.set({ quality: 'low' }));
  await scenic(app);
  const box = await canvasBox(app);
  for (const [name, host] of [['Olympus Base', 'mars'], ['Ardent', 'earth']]) {
    await selectObject(app, name);
    await cameraAtRest(app);
    await app.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let k = 0; k < 12; k++) { await app.mouse.wheel(0, -1500); await app.waitForTimeout(120); }
    await cameraAtRest(app);
    const d = await app.evaluate((h) => {
      const { app: a, api } = window.__ssm;
      const it = a.view.items.find((i) => i.id === h);
      return { camKm: it.camDist * 149597870.7, radiusKm: api.getBody(h).radiusKm };
    }, host);
    expect(d.camKm, `${name}: the camera is ${d.camKm.toFixed(0)} km from the centre of a world ${d.radiusKm} km in radius`).toBeGreaterThan(d.radiusKm * 1.05);
  }
});

test("Scenic keeps the user's own objects in view: a camp on an asteroid, and the names of things parked at a world", async ({ app }) => {
  await scenic(app);
  await settle(app);
  // asteroids are switched off in Scenic to begin with; Vesta stays because the camp stands on it
  await expect(app.locator('#toggle-chips [data-key="asteroids"]')).toHaveAttribute('aria-pressed', 'false');
  const camp = await objectByName(app, 'Vesta Mining Camp');
  expect((await item(app, camp.id)).visible, 'Vesta Mining Camp is drawn').toBe(true);
  expect((await item(app, 'vesta')).visible, 'and so is Vesta').toBe(true);
  expect((await item(app, 'pallas')).visible, 'an asteroid with nothing of the user on it is not').toBe(false);
  // with the user's own objects switched off, nothing else comes into view in their place (a slip in this very
  // rule once named every asteroid and comet as soon as the Custom chip was off)
  await app.locator('#toggle-chips [data-key="custom"]').click();
  await settle(app);
  const names = () => app.evaluate(() => [...document.querySelectorAll('.label-layer .label')].filter((e) => e.style.display !== 'none' && e.offsetParent !== null).map((e) => e.dataset.id));
  for (const id of ['pallas', 'hygiea', 'halley', 'vesta']) expect(await names(), `${id} is not named`).not.toContain(id);
  expect(await app.evaluate(() => window.__ssm.app.view.items.every((i) => typeof i.visible === 'boolean' && (!i.label || typeof i.label.visible === 'boolean'))), 'every item is plainly shown or hidden').toBe(true);
  await app.locator('#toggle-chips [data-key="custom"]').click();
  await settle(app);
  // the first object parked at each world keeps its name beside the world's own
  for (const name of ['Ardent', 'Olympus Base']) {
    const o = await objectByName(app, name);
    expect((await item(app, o.id)).label, `${name} is named in the view`).toBe(true);
  }
});

test('the View menu fits a short window: its last items can be reached', async ({ app }) => {
  await app.setViewportSize({ width: 1100, height: 600 });
  await scenic(app);
  await app.locator('#view-menu-btn').click();
  const menu = app.locator('#view-menu');
  await expect(menu).toBeVisible();
  const fit = await app.evaluate(() => {
    const m = document.getElementById('view-menu').getBoundingClientRect();
    const v = document.getElementById('viewport').getBoundingClientRect();
    return { menuBottom: m.bottom, viewBottom: v.bottom };
  });
  expect(fit.menuBottom, 'the menu ends inside the view').toBeLessThanOrEqual(fit.viewBottom);
  // the last item (Scenic quality: High) is reached by scrolling inside the menu, and works
  const high = menu.locator('[data-quality="high"]');
  await high.scrollIntoViewIfNeeded();
  await high.click();
  expect(await state(app, 'quality')).toBe('high');
});

test('picking a place: the globe is lit like a map and says what is in that sky; nothing else answers meanwhile; Esc puts everything back', async ({ app }) => {
  await app.evaluate((jd) => window.__ssm.store.set({ jd, playing: false }), JD);
  await app.evaluate(() => window.__ssm.app.pick('europa'));
  await cameraAtRest(app);
  const before = await app.evaluate(() => { const v = window.__ssm.app.view, s = window.__ssm.store.get(); return { pos: v.camera.position.toArray(), look: s.look, selection: s.selection, focus: s.focus }; });
  await app.getByRole('button', { name: /View from the surface/ }).click();
  await expect.poll(() => state(app, 'globePick').then((g) => g?.body ?? null)).toBe('europa');
  await cameraAtRest(app);
  // the look cannot be switched while a place is asked for, and the lists do not answer
  await expect(app.locator('#look-switch')).toBeHidden();
  expect(await app.evaluate(() => getComputedStyle(document.getElementById('sidebar')).pointerEvents)).toBe('none');
  await expect(app.locator('#globe-pick-banner')).toContainText('evenly lit');
  // a moon is shown from the side that faces its planet: over the middle of the disc Jupiter is high in the sky
  const box = await canvasBox(app);
  await app.mouse.move(box.x + box.width / 2 + 3, box.y + box.height / 2 + 3);
  await app.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const tip = app.locator('.view-tip');
  await expect(tip).toContainText('Jupiter');
  const up = Number((await tip.textContent()).match(/Jupiter (\d+)° up/)?.[1] ?? -1);
  expect(up, 'Jupiter stands high over the middle of the side shown').toBeGreaterThan(60);
  await expect(tip).toContainText(/day there now|night there now/);
  // Esc: no place, and the view, the look and the selection are as they were
  await app.keyboard.press('Escape');
  await expect.poll(() => state(app, 'globePick')).toBeNull();
  await cameraAtRest(app);
  const after = await app.evaluate(() => { const v = window.__ssm.app.view, s = window.__ssm.store.get(); return { pos: v.camera.position.toArray(), look: s.look, selection: s.selection, focus: s.focus }; });
  expect({ ...after, pos: 0 }).toEqual({ ...before, pos: 0 });
  after.pos.forEach((x, i) => expect(Math.abs(x - before.pos[i])).toBeLessThanOrEqual(1e-12 + 1e-9 * Math.abs(before.pos[i])));
  await expect(app.locator('#look-switch')).toBeVisible();
});

test('a place asked for while the camera is still flying: cancelling goes to where the flight was going', async ({ app }) => {
  await app.evaluate(() => window.__ssm.app.pick('mars'));
  // do not wait for the camera: ask at once, then cancel
  await app.evaluate(() => { window.__ssm.app.view.pickOnGlobe('mars'); window.__ssm.app.view.cancelGlobePick(); });
  await cameraAtRest(app);
  const km = await app.evaluate(() => window.__ssm.app.view.camera.position.length() * 149597870.7);
  // (the first delivery left the camera 150 million km from Mars)
  expect(km, 'the camera is near Mars').toBeLessThan(200000);
});

test('inside "View from here": reloading does not move the story date, and no measuring line crosses the sky', async ({ app }) => {
  await app.evaluate((jd) => window.__ssm.store.set({ jd, playing: false }), JD + 8 / 24);
  const base = await selectObject(app, 'Olympus Base');
  await app.evaluate((b) => window.__ssm.store.set({ measure: { a: b, b: 'jupiter' } }), base);
  const measureDrawn = () => app.evaluate(() => { const el = document.querySelector('.label-measure'); return !!el && getComputedStyle(el).display !== 'none' && el.offsetParent !== null && !!el.textContent.trim(); });
  await expect.poll(measureDrawn).toBe(true);
  await app.getByRole('button', { name: 'View from here' }).click();
  await expect.poll(() => state(app, 'beThere').then((b) => !!b)).toBe(true);
  await settle(app);
  expect(await measureDrawn(), 'no measuring box in the sky').toBe(false);
  // move the clock inside the view, as "Next sunset" does, then reload the page
  await app.evaluate(() => { const s = window.__ssm.store; s.set({ jd: s.get().jd + 0.31 }); });
  await app.waitForTimeout(1200); // autosave
  await reloadApp(app);
  expect(await state(app, 'beThere')).toBeNull();
  expect(await state(app, 'jd'), 'the date is the one "Leave" would have put back').toBe(JD + 8 / 24);
  expect(await state(app, 'selection')).toBe(base);
});

test('the eye icon hides the Sun in the Scenic look too', async ({ app }) => {
  await scenic(app);
  await settle(app);
  const sunDrawn = () => app.evaluate(() => { const s = window.__ssm.app.view.scenic.sun; return s.disc.visible || s.glare.visible; });
  await expect.poll(sunDrawn).toBe(true);
  await app.evaluate(() => { const s = window.__ssm.store; s.set({ hiddenIds: [...s.get().hiddenIds, 'sun'] }); });
  await expect.poll(sunDrawn).toBe(false);
});
