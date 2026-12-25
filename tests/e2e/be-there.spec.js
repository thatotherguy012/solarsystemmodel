// "View from here" (brief stage 2: tasks 2.1, 2.2, 2.5 and 2.6, and the Gate 2 line): a place gets a location, the
// button in the inspector starts the view, the writer's panel says what is in the sky, and leaving puts everything
// back. Run against the dev server and against the light edition opened from disk.
import { readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import {
  test, expect, state, objectByName, toast, selectObject, selectBody, cameraState, cameraAtRest, cameraDifference, CAMERA_SAME,
  beThereInfo, beThereSky, clickGlobe,
} from './helpers.js';

const panel = (page) => page.locator('#be-there-panel');
const banner = (page) => page.locator('#globe-pick-banner');
const inspectorButton = (page, act) => page.locator(`#inspector [data-act="${act}"]`);

/** Select one of the example's objects and start the view from it with the inspector's button. */
async function viewFrom(page, name) {
  const id = await selectObject(page, name);
  await inspectorButton(page, 'view-here').click();
  await expect(panel(page)).toBeVisible();
  // the 3D view has taken the place up (its first frame from there has been drawn)
  await expect.poll(async () => (await beThereInfo(page))?.obs?.ok ?? false).toBe(true);
  return id;
}

/** Export the scenario through the Scenario menu and return the parsed file and its path. */
async function exportScenario(page, testInfo, fileName) {
  await page.locator('#scenario-menu-btn').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#scenario-menu [data-act="export"]').click()]);
  const path = testInfo.outputPath(fileName);
  await download.saveAs(path);
  return { path, doc: JSON.parse(readFileSync(path, 'utf8')) };
}

/** Open the form of one of the user's objects, with the "Co-located" section in view (it is under Advanced in Simple). */
async function openForm(page, name) {
  await selectObject(page, name);
  await inspectorButton(page, 'edit').click();
  const dialog = page.locator('dialog.modal');
  await expect(dialog).toBeVisible();
  await showAdvanced(dialog);
  return dialog;
}
async function showAdvanced(dialog) {
  const advanced = dialog.locator('details.advanced');
  if (!(await advanced.evaluate((d) => d.open))) await advanced.locator('> summary').click();
  await expect(dialog.locator('[data-p="latStr"]')).toBeVisible();
}

test('Olympus Base has its place on Mars, and "View from here" shows the sky from it', async ({ app }) => {
  const base = await objectByName(app, 'Olympus Base');
  expect(base.motion).toStrictEqual({ kind: 'colocated', parent: 'mars', label: 'Surface', lat: 18.65, lon: 226.2 });
  // the Vesta camp is left without a place on purpose
  expect((await objectByName(app, 'Vesta Mining Camp')).motion).toStrictEqual({ kind: 'colocated', parent: 'vesta', label: 'Surface' });

  await selectObject(app, 'Olympus Base');
  await expect(app.locator('#inspector-body')).toContainText('18.65° N, 226.20° E');
  await expect(inspectorButton(app, 'view-here')).toHaveText('View from here');
  await inspectorButton(app, 'view-here').click();

  await expect(panel(app)).toBeVisible();
  expect((await state(app, 'beThere')).spec).toEqual({ kind: 'object', id: base.id });
  expect(await state(app, 'look')).toBe('scenic');
  await expect(panel(app).locator('[data-f="place"]')).toContainText('Olympus Base');
  await expect(panel(app).locator('[data-f="place"]')).toContainText('Mars');
  await expect(panel(app).locator('[data-f="place"]')).toContainText('18.65° N, 226.20° E');
  // the Sun is either listed in the sky or named as being below the horizon
  await expect(panel(app).locator('[data-f="sky"]')).toContainText('Sun');
  const { obs, sky } = await beThereSky(app);
  expect(obs.kind).toBe('surface');
  expect(obs.host).toBe('mars');
  if (sky.sunUp) await expect(panel(app).locator('.bt-row[data-look="sun"]')).toBeVisible();
  else await expect(panel(app).locator('.bt-hidden-line', { hasText: 'Below the horizon' })).toContainText('the Sun');
  // what is made up is marked
  await expect(panel(app).locator('.badge', { hasText: 'Ground is illustrative' })).toBeVisible();
  expect((await panel(app).locator('.badge', { hasText: 'Ground is illustrative' }).getAttribute('title')).length).toBeGreaterThan(20);

  // the 3D view itself stands there: the camera is at the observer, looking out
  await expect.poll(async () => (await beThereInfo(app))?.obs?.kind ?? null).toBe('surface');
  const info = await beThereInfo(app);
  expect(info.obs.lat).toBeCloseTo(18.65, 6);
  expect(info.obs.lon).toBeCloseTo(226.2, 6);
  expect(info.fovDeg).toBeCloseTo(60, 6);
  expect((await cameraState(app)).position).toEqual([0, 0, 0]);
  await expect(panel(app).locator('[data-f="looking"]')).toContainText('Field of view 60°');

  // the object list, the inspector and the map tools step aside; the time bar stays and works
  await expect(app.locator('#inspector')).toBeHidden();
  await expect(app.locator('#sidebar')).toBeHidden();
  await expect(app.locator('#command-bar')).toBeHidden();
  await expect(app.locator('#bottombar')).toBeVisible();
  await expect(app.locator('#timebar [data-f="text"]')).toBeVisible();
  const jd = await state(app, 'jd');
  await app.locator('#timebar [data-a="fwd"]').click();
  expect(await state(app, 'jd')).toBeGreaterThan(jd);

  // field-of-view buttons, and a click on a row turns the view to it
  await panel(app).locator('[data-fov="20"]').click();
  await expect.poll(async () => (await beThereInfo(app)).fovDeg).toBeCloseTo(20, 6);
  await expect(panel(app).locator('[data-f="looking"]')).toContainText('Field of view 20°');
  await expect(panel(app).locator('[data-fov="20"]')).toHaveAttribute('aria-pressed', 'true');
  const rows = panel(app).locator('.bt-row');
  if (await rows.count()) {
    const target = await rows.first().getAttribute('data-look');
    await rows.first().click();
    const want = (await beThereSky(app)).sky.entries.find((e) => e.id === target);
    await expect.poll(async () => Math.abs((await beThereInfo(app)).altDeg - want.altDeg)).toBeLessThan(0.5);
  }

  // the panel folds away to a strip and comes back
  // (the view fills the window whatever is open: what it gains is what the panel no longer covers)
  const covered = (await panel(app).boundingBox()).width;
  await panel(app).locator('[data-a="collapse"]').click();
  await expect(panel(app).locator('[data-f="sky"]')).toBeHidden();
  await expect.poll(async () => (await panel(app).boundingBox()).width).toBeLessThan(covered - 250);
  await panel(app).locator('[data-a="expand"]').click();
  await expect(panel(app).locator('[data-f="sky"]')).toBeVisible();

  await panel(app).locator('[data-a="leave"]').click();
  await expect(panel(app)).toBeHidden();
  await expect(app.locator('#inspector')).toBeVisible();
  await expect(app.locator('#sidebar')).toBeVisible();
});

test('leaving with Esc puts the camera, the time, the look and the selection back exactly', async ({ app }) => {
  const id = await selectObject(app, 'Olympus Base');
  await cameraAtRest(app);
  const before = {
    camera: await cameraState(app),
    ...(await app.evaluate(() => {
      const s = window.__ssm.store.get();
      return { jd: s.jd, selection: s.selection, multiSelection: s.multiSelection, focus: s.focus, look: s.look, playing: s.playing,
        sidebarCollapsed: s.sidebarCollapsed, inspectorCollapsed: s.inspectorCollapsed, appClass: document.getElementById('app').className };
    })),
  };
  expect(before.selection).toBe(id);
  expect(before.look).toBe('chart');

  await inspectorButton(app, 'view-here').click();
  await expect(panel(app)).toBeVisible();
  await expect.poll(async () => (await beThereInfo(app))?.obs?.ok ?? false).toBe(true);

  // look around, zoom, and move the clock
  const box = await app.locator('canvas.gl-canvas').boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const look0 = await beThereInfo(app);
  await app.mouse.move(cx, cy);
  await app.mouse.down();
  await app.mouse.move(cx + 160, cy + 60, { steps: 8 });
  await app.mouse.up();
  await app.mouse.wheel(0, -300);
  await expect.poll(async () => (await beThereInfo(app)).fovDeg).toBeLessThan(look0.fovDeg);
  const look1 = await beThereInfo(app);
  expect(Math.abs(look1.azDeg - look0.azDeg) + Math.abs(look1.altDeg - look0.altDeg)).toBeGreaterThan(3);
  // the panel follows the view about twice a second
  await expect(panel(app).locator('[data-f="looking"]')).toContainText(`Field of view ${look1.fovDeg >= 10 ? Math.round(look1.fovDeg) : Math.round(look1.fovDeg * 10) / 10}°`);
  await app.locator('#timebar [data-a="fwd"]').click();
  await app.locator('#timebar [data-a="fwd"]').click();
  expect(await state(app, 'jd')).toBeGreaterThan(before.jd + 1.5);
  expect(await state(app, 'look')).toBe('scenic');
  expect((await cameraState(app)).position).toEqual([0, 0, 0]);

  // keys that belong to the hidden map tools do nothing meanwhile; Space still plays and pauses
  await app.keyboard.press('g');
  expect(await state(app, 'command')).toBe(null);
  await app.keyboard.press('i');
  expect(await state(app, 'inspectorCollapsed')).toBe(before.inspectorCollapsed);

  await app.keyboard.press('Escape');
  await expect(panel(app)).toBeHidden();
  expect(await state(app, 'beThere')).toBe(null);
  await cameraAtRest(app);
  const after = {
    camera: await cameraState(app),
    ...(await app.evaluate(() => {
      const s = window.__ssm.store.get();
      return { jd: s.jd, selection: s.selection, multiSelection: s.multiSelection, focus: s.focus, look: s.look, playing: s.playing,
        sidebarCollapsed: s.sidebarCollapsed, inspectorCollapsed: s.inspectorCollapsed, appClass: document.getElementById('app').className };
    })),
  };
  // The time, the selection, the followed object, the look and the layout: the very same values.
  expect({ ...after, camera: null }).toStrictEqual({ ...before, camera: null });
  // The camera: put back to the last digit, and then only its own creep while at rest can move it (see CAMERA_SAME;
  // a view that came back a hair off, by one pixel of a drag, would differ by more than a thousand times this).
  const moved = cameraDifference(after.camera, before.camera);
  console.log(`camera after leaving the view: differs by ${moved} of its distance (0 = the same to the last digit)`);
  expect(moved, 'camera position, direction, field of view').toBeLessThan(CAMERA_SAME);
  expect(after.camera.fov).toBe(before.camera.fov);
  expect(after.camera.controlsEnabled).toBe(true);
  await expect(app.locator('#inspector')).toBeVisible();
  await expect(app.locator('#inspector-body')).toContainText('Olympus Base');
  // and one more Esc now clears the selection, as it always did
  await app.keyboard.press('Escape');
  expect(await state(app, 'selection')).toBe(null);
});

test('"Leave and keep this time" goes back to the view but leaves the clock where it was moved', async ({ app }) => {
  await viewFrom(app, 'Gateway Station');
  const jd0 = await state(app, 'jd');
  await app.locator('#timebar [data-a="fwd"]').click();
  const jd1 = await state(app, 'jd');
  expect(jd1).toBeGreaterThan(jd0);
  await panel(app).locator('[data-a="leave-keep"]').click();
  await expect(panel(app)).toBeHidden();
  expect(await state(app, 'jd')).toBe(jd1);
  expect(await state(app, 'selection')).toBe((await objectByName(app, 'Gateway Station')).id);
});

test('every object of the example scenario can be viewed from', async ({ app }) => {
  test.setTimeout(300_000);
  const objects = await state(app, 'objects');
  expect(objects.length).toBe(8);
  for (const o of objects) {
    await selectObject(app, o.name);
    await inspectorButton(app, 'view-here').click();
    if (o.name === 'Vesta Mining Camp') {
      // no place yet: the globe picker opens on its world instead of a guess, and the choice is kept
      await expect(banner(app)).toBeVisible();
      await expect(banner(app)).toContainText('Click the place on Vesta');
      await expect(panel(app)).toBeHidden();
      await clickGlobe(app, 'vesta');
      await expect(toast(app, 'Saved: Vesta Mining Camp stands at')).toBeVisible();
      await expect(banner(app)).toBeHidden();
      const camp = await objectByName(app, o.name);
      expect(camp.motion.lat).toBeGreaterThanOrEqual(-90);
      expect(camp.motion.lat).toBeLessThanOrEqual(90);
      expect(camp.motion.lon).toBeGreaterThanOrEqual(0);
      expect(camp.motion.lon).toBeLessThan(360);
      expect(camp.motion).toMatchObject({ kind: 'colocated', parent: 'vesta', label: 'Surface' });
    }
    await expect(panel(app), `${o.name}: the panel is shown`).toBeVisible();
    await expect(panel(app).locator('[data-f="place"]')).toContainText(o.name);
    await expect.poll(async () => (await beThereInfo(app))?.obs?.id ?? null, { message: `${o.name}: the 3D view stands there` }).toBe(o.id);
    const { obs, sky } = await beThereSky(app);
    expect(obs.ok, `${o.name}: has a place to look from`).toBe(true);
    expect(sky.entries.length, `${o.name}: something is named in its sky`).toBeGreaterThan(3);
    expect(sky.entries.every((e) => Number.isFinite(e.azDeg) && Number.isFinite(e.altDeg)), `${o.name}: every direction is a number`).toBe(true);
    await expect(panel(app).locator('[data-f="sky"]')).toContainText('Sun');
    // never the centre of a planet: a view from inside a world would have the world all round it
    if (obs.host) expect(obs.altKm, `${o.name}: above the ground of ${obs.host}`).toBeGreaterThan(0);
    await app.keyboard.press('Escape');
    await expect(panel(app)).toBeHidden();
    expect(await state(app, 'beThere')).toBe(null);
    expect(await state(app, 'selection')).toBe(o.id);
  }
  // the second time the Vesta camp needs no picking
  await selectObject(app, 'Vesta Mining Camp');
  await inspectorButton(app, 'view-here').click();
  await expect(panel(app)).toBeVisible();
  await expect(banner(app)).toBeHidden();
});

test('a ship under thrust: up is the way it accelerates, and it has no sunrise', async ({ app }) => {
  // the Ardent leaves Earth ten days after the example starts and burns all the way
  const ardent = await objectByName(app, 'Ardent');
  const depart = ardent.motion.stops[0].departJd;
  await app.evaluate((jd) => window.__ssm.store.set({ jd, playing: false }), depart + 1);
  await viewFrom(app, 'Ardent');
  const { obs } = await beThereSky(app);
  expect(obs.kind).toBe('flight');
  expect(obs.thrust.g).toBeCloseTo(0.3, 1);
  await expect(panel(app).locator('[data-f="place"]')).toContainText('under thrust at 0.30 g');
  await expect(panel(app).locator('[data-f="frame"]')).toContainText('Up is the way the ship accelerates');
  await expect(panel(app).locator('.badge', { hasText: 'Ground is illustrative' })).toHaveCount(0);
  for (const kind of ['sunrise', 'sunset', 'noon']) {
    const btn = panel(app).locator(`[data-ev="${kind}"]`);
    await expect(btn).toHaveAttribute('aria-disabled', 'true');
    expect(await btn.getAttribute('title')).toContain('no horizon');
  }
  // pressing one says why and leaves the clock alone (the button is greyed, not dead: a person can still click it)
  await panel(app).locator('[data-ev="sunrise"]').click({ force: true });
  await expect(toast(app, 'There is no horizon out here')).toBeVisible();
  expect(await state(app, 'jd')).toBe(depart + 1);
});

test('"Next sunset" moves the clock forward to when the Sun is at the horizon', async ({ app }) => {
  await viewFrom(app, 'Olympus Base');
  const jd0 = await state(app, 'jd');
  const sunset = panel(app).locator('[data-ev="sunset"]');
  await expect(sunset).toHaveAttribute('aria-disabled', 'false');
  await sunset.click();
  await expect.poll(() => state(app, 'jd')).toBeGreaterThan(jd0);
  const jd1 = await state(app, 'jd');
  // a day on Mars is 24 h 40 min: the next sunset is less than that away
  expect(jd1 - jd0).toBeLessThan(1.03);
  expect(await state(app, 'playing')).toBe(false);
  await expect(panel(app).locator('[data-f="eventText"]')).toContainText('Sunset at');
  await expect(panel(app).locator('[data-f="eventText"]')).toContainText('The clock moved forward');
  await expect(panel(app).locator('[data-f="date"]')).not.toHaveText('');

  // worked out afresh from the observer and the sky, not from the search: the Sun's upper edge is on the horizon
  const at = await beThereSky(app);
  const limb = at.sky.sun.altDeg + at.sky.sun.sizeDeg / 2 + at.obs.dipDeg;
  expect(Math.abs(limb), 'the Sun\'s upper edge above the true horizon, degrees').toBeLessThan(0.05);
  expect(Math.abs(at.sky.sun.altDeg)).toBeLessThan(0.6);
  // the view has turned to the Sun, with the horizon in the lower part of the picture
  await expect.poll(async () => { const i = await beThereInfo(app); return Math.abs(((i.azDeg - at.sky.sun.azDeg + 540) % 360) - 180); }).toBeLessThan(0.5);
  expect((await beThereInfo(app)).altDeg).toBeCloseTo(at.sky.sun.altDeg + 9, 0);
  // and it is a sunset, not a sunrise: a quarter of an hour earlier the Sun stood higher
  const earlier = await app.evaluate((jd) => {
    const { store, app: a } = window.__ssm;
    const now = store.get().jd;
    store.set({ jd });
    const alt = a.beTherePanel.current().sky.sun.altDeg;
    store.set({ jd: now });
    return alt;
  }, jd1 - 0.01);
  expect(earlier).toBeGreaterThan(at.sky.sun.altDeg + 1);

  // pressed again from that very moment it goes on to the following sunset, about one Mars day later
  await sunset.click();
  await expect.poll(() => state(app, 'jd')).toBeGreaterThan(jd1 + 0.9);
  expect((await state(app, 'jd')) - jd1).toBeLessThan(1.1);
  // sunrise and local noon work the same way
  const jd2 = await state(app, 'jd');
  await panel(app).locator('[data-ev="noon"]').click();
  await expect.poll(() => state(app, 'jd')).toBeGreaterThan(jd2);
  await expect(panel(app).locator('[data-f="eventText"]')).toContainText('Local noon at');
  expect((await beThereSky(app)).sky.sun.altDeg).toBeGreaterThan(20);

  // an eclipse: from Olympus Mons the two small moons of Mars cross the face of the Sun now and then
  const jd3 = await state(app, 'jd');
  await panel(app).locator('[data-ev="eclipse"]').click();
  await expect.poll(() => state(app, 'jd'), { timeout: 30000 }).toBeGreaterThan(jd3);
  await expect(panel(app).locator('[data-f="eventText"]')).toContainText('Eclipse at');
  const ecl = await beThereSky(app);
  expect(['phobos', 'deimos']).toContain(ecl.sky.eclipsedBy);
  expect(ecl.sky.sunVisible).toBeLessThan(1);
  expect(ecl.sky.sunUp).toBe(true);
  await expect(panel(app).locator('.bt-sun-line')).toContainText('The Sun is in eclipse');
});

test('Titan: the sky is opaque from the ground, and "Clear the haze (not real)" shows where Saturn would be', async ({ app }) => {
  // the middle of the side of Titan that always faces Saturn
  await app.evaluate(() => window.__ssm.beThere.enter({ kind: 'surface', body: 'titan', lat: 0, lon: 0 }));
  await expect(panel(app)).toBeVisible();
  await expect(panel(app).locator('[data-f="place"]')).toContainText('Titan');
  const skyList = panel(app).locator('[data-f="sky"]');
  await expect(skyList).toContainText('Nothing in the sky can be seen from the ground here');
  await expect(skyList.locator('.bt-row')).toHaveCount(0);
  // it still says what is up there behind the haze
  await expect(skyList.locator('.bt-hidden-line', { hasText: 'hidden by the haze' })).toContainText('Saturn');

  const haze = panel(app).locator('[data-o="clearHaze"]');
  await expect(haze).toBeVisible();
  await expect(panel(app).locator('label', { hasText: 'Clear the haze (not real)' })).toBeVisible();
  await expect(panel(app).locator('[data-f="hazeNote"]')).toBeHidden();
  await haze.check();
  expect((await state(app, 'beThere')).clearHaze).toBe(true);
  const saturn = skyList.locator('.bt-row[data-look="saturn"]');
  await expect(saturn).toBeVisible();
  await expect(saturn).toContainText('across');
  await expect(skyList).not.toContainText('Nothing in the sky can be seen');
  await expect(panel(app).locator('[data-f="hazeNote"]')).toBeVisible();
  await expect(panel(app).locator('[data-f="hazeNote"]')).toContainText('not what a person standing here would see');
  // Saturn from Titan is about 5.7 degrees wide (brief, Appendix B)
  const sat = (await beThereSky(app)).sky.entries.find((e) => e.id === 'saturn');
  expect(sat.sizeDeg).toBeGreaterThan(5.2);
  expect(sat.sizeDeg).toBeLessThan(6.2);
  expect(sat.altDeg).toBeGreaterThan(60);
  // the description for the notes stays with what is real
  expect(await app.evaluate(() => window.__ssm.app.beTherePanel.describe())).toContain('opaque');

  await haze.uncheck();
  await expect(skyList).toContainText('Nothing in the sky can be seen from the ground here');
  await expect(panel(app).locator('[data-o="showStars"]')).not.toBeChecked();
  await panel(app).locator('[data-o="showStars"]').check();
  expect((await state(app, 'beThere')).showStars).toBe(true);

  // an ordinary sky does not offer the option
  await app.keyboard.press('Escape');
  await expect(panel(app)).toBeHidden();
  await viewFrom(app, 'Olympus Base');
  await expect(panel(app).locator('[data-o="clearHaze"]')).toBeHidden();
  await expect(panel(app).locator('[data-f="sky"]')).not.toContainText('Nothing in the sky can be seen');
});

test('"View from the surface…" asks for a place on the globe, and Esc cancels the asking first', async ({ app }) => {
  await selectBody(app, 'moon');
  await cameraAtRest(app);
  const before = await cameraState(app);
  const button = inspectorButton(app, 'view-surface');
  await expect(button).toHaveText('View from the surface…');
  // Esc while picking cancels the pick and nothing else: no view, and the selection is still there
  await button.click();
  await expect(banner(app)).toContainText('Click the place on the Moon.');
  await expect(banner(app)).toContainText('Esc cancels');
  await app.keyboard.press('Escape');
  await expect(banner(app)).toBeHidden();
  expect(await state(app, 'globePick')).toBe(null);
  expect(await state(app, 'beThere')).toBe(null);
  expect(await state(app, 'selection')).toBe('moon');
  await cameraAtRest(app);
  expect(cameraDifference(await cameraState(app), before), 'the view is back where it was').toBeLessThan(CAMERA_SAME);
  expect(await state(app, 'look')).toBe('chart');
  // the Cancel button does the same
  await button.click();
  await expect(banner(app)).toBeVisible();
  await banner(app).locator('[data-a="cancel"]').click();
  await expect(banner(app)).toBeHidden();
  expect(await state(app, 'beThere')).toBe(null);

  await button.click();
  await clickGlobe(app, 'moon');
  await expect(panel(app)).toBeVisible();
  const spec = (await state(app, 'beThere')).spec;
  expect(spec.kind).toBe('surface');
  expect(spec.body).toBe('moon');
  expect(Math.abs(spec.lat)).toBeLessThanOrEqual(90);
  expect(spec.lon).toBeGreaterThanOrEqual(0);
  expect(spec.lon).toBeLessThan(360);
  await expect(panel(app).locator('[data-f="place"]')).toContainText('Moon');
  // the Earth is in the sky of the near side, or named as below the horizon on the far side: about 2 degrees wide
  const earth = (await beThereSky(app)).sky.entries.find((e) => e.id === 'earth');
  expect(earth.sizeDeg).toBeGreaterThan(1.7);
  expect(earth.sizeDeg).toBeLessThan(2.1);
  await expect(panel(app).locator('[data-f="sky"]')).toContainText('Earth');
  // worlds without solid ground do not offer it
  await app.keyboard.press('Escape');
  await expect(panel(app)).toBeHidden();
  await selectBody(app, 'jupiter');
  await expect(inspectorButton(app, 'view-surface')).toHaveCount(0);
  await selectBody(app, 'sun');
  await expect(inspectorButton(app, 'view-surface')).toHaveCount(0);
});

test('"Copy description" gives a paragraph that names the place', async ({ app }) => {
  await viewFrom(app, 'Olympus Base');
  // The test browser's clipboard needs a permission that a file opened from disk cannot be given: stand in for it
  // and catch what is written.
  await app.evaluate(() => {
    window.__copied = null;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__copied = t; } } });
  });
  await panel(app).locator('[data-a="copy"]').click();
  await expect(toast(app, 'Description copied')).toBeVisible();
  const text = await app.evaluate(() => window.__copied);
  expect(text).toContain('Olympus Base');
  expect(text).toContain('Mars');
  expect(text).toContain('Sun');
  expect(text.length).toBeGreaterThan(120);
  expect(text.split('. ').length, 'several sentences').toBeGreaterThan(2);
  expect(text, 'no dashes used as punctuation').not.toMatch(/[—–]| - /);
  await expect(panel(app).locator('[data-f="copyBox"]')).toBeHidden();

  // when the browser refuses, the text is shown in a small box, selected, ready for Ctrl+C
  await app.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('refused'); } } });
  });
  await panel(app).locator('[data-a="copy"]').click();
  const box = panel(app).locator('[data-f="copyText"]');
  await expect(box).toBeVisible();
  expect(await box.inputValue()).toBe(text);
  const selected = await box.evaluate((ta) => ta.value.slice(ta.selectionStart, ta.selectionEnd));
  expect(selected).toBe(text);
  // Esc in that box closes the box, not the view
  await box.press('Escape');
  await expect(box).toBeHidden();
  await expect(panel(app)).toBeVisible();
});

test('"Save picture" gives a PNG of exactly the size asked for, named after the place and the date', async ({ app }, testInfo) => {
  test.setTimeout(180_000);
  await viewFrom(app, 'Olympus Base');
  // "Save picture" offers three sizes
  await expect(panel(app).locator('[data-pic]').first()).toBeHidden();
  await panel(app).locator('[data-a="pic"]').click();
  await expect(panel(app).locator('[data-pic]')).toHaveText(['This window', '1920 x 1080', '3840 x 2160']);
  await expect(panel(app).locator('[data-pic]').first()).toBeVisible();

  const [small] = await Promise.all([
    app.waitForEvent('download'),
    app.evaluate(() => { window.__ssm.app.beTherePanel.savePicture(640, 360); }),
  ]);
  expect(small.suggestedFilename()).toMatch(/^View from Olympus Base \d{4}-\d{2}-\d{2} \d{4} UTC 640x360\.png$/);
  const smallPath = testInfo.outputPath('small.png');
  await small.saveAs(smallPath);
  const meta = await sharp(smallPath).metadata();
  expect(meta.format).toBe('png');
  expect([meta.width, meta.height]).toEqual([640, 360]);

  // the button for the window's own size: as many pixels as the view has on screen, and none of the interface
  const canvas = await app.evaluate(() => { const c = document.querySelector('canvas.gl-canvas'); return [c.width, c.height]; });
  const [own] = await Promise.all([app.waitForEvent('download'), panel(app).locator('[data-pic="window"]').click()]);
  const ownPath = testInfo.outputPath('window.png');
  await own.saveAs(ownPath);
  const ownMeta = await sharp(ownPath).metadata();
  expect([ownMeta.width, ownMeta.height]).toEqual(canvas);
  await expect(toast(app, 'Picture saved')).toBeVisible();
  // the view goes back to its own size afterwards
  expect(await app.evaluate(() => { const c = document.querySelector('canvas.gl-canvas'); return [c.width, c.height]; })).toEqual(canvas);

  await panel(app).locator('[data-a="pic"]').click();
  const [hd] = await Promise.all([app.waitForEvent('download', { timeout: 120_000 }), panel(app).locator('[data-pic="1920x1080"]').click()]);
  const hdPath = testInfo.outputPath('hd.png');
  await hd.saveAs(hdPath);
  const hdMeta = await sharp(hdPath).metadata();
  expect([hdMeta.width, hdMeta.height]).toEqual([1920, 1080]);
});

test('a place survives export and import, and a base without one gains no fields', async ({ app }, testInfo) => {
  const first = await exportScenario(app, testInfo, 'first.json');
  expect(first.doc.version).toBe(1);
  const olympus = first.doc.objects.find((o) => o.name === 'Olympus Base');
  const vesta = first.doc.objects.find((o) => o.name === 'Vesta Mining Camp');
  expect(olympus.motion).toStrictEqual({ kind: 'colocated', parent: 'mars', label: 'Surface', lat: 18.65, lon: 226.2 });
  expect(Object.keys(vesta.motion).sort()).toEqual(['kind', 'label', 'parent']);

  // the form: saving something else keeps the place, and shows it
  let dialog = await openForm(app, 'Olympus Base');
  await expect(dialog.locator('[data-p="latStr"]')).toHaveValue('18.65');
  await expect(dialog.locator('[data-p="lonStr"]')).toHaveValue('226.2');
  await expect(dialog.locator('[data-p="altStr"]')).toHaveValue('');
  await expect(dialog).toContainText('The place is used for drawing and for the view from it only. Trips still aim at Mars itself, as before.');
  await dialog.locator('[data-k="notes"]').fill('Changed in the test.');
  await dialog.locator('[data-a="save"]').click();
  await expect(toast(app, 'Saved Olympus Base')).toBeVisible();
  expect((await objectByName(app, 'Olympus Base')).motion).toStrictEqual(olympus.motion);

  // the form: a place and an altitude for the Vesta camp; a west longitude is turned into degrees east
  dialog = await openForm(app, 'Vesta Mining Camp');
  await expect(dialog.locator('[data-p="latStr"]')).toHaveValue('');
  await dialog.locator('[data-p="latStr"]').fill('-12.5');
  await expect(dialog.locator('[data-f="summary"]')).toContainText('Give both a latitude and a longitude');
  await expect(dialog.locator('[data-a="save"]')).toBeDisabled();
  await dialog.locator('[data-p="lonStr"]').fill('-30');
  await dialog.locator('[data-p="altStr"]').fill('150');
  await expect(dialog.locator('[data-f="summary"]')).toContainText('12.50° S, 330.00° E');
  await expect(dialog.locator('[data-a="save"]')).toBeEnabled();
  await dialog.locator('[data-a="save"]').click();
  await expect(toast(app, 'Saved Vesta Mining Camp')).toBeVisible();
  const placed = { kind: 'colocated', parent: 'vesta', label: 'Surface', lat: -12.5, lon: 330, altM: 150 };
  expect((await objectByName(app, 'Vesta Mining Camp')).motion).toStrictEqual(placed);

  // export, change the name, import it back in place of the current scenario: the fields are intact
  const second = await exportScenario(app, testInfo, 'second.json');
  expect(second.doc.version).toBe(1);
  expect(second.doc.objects.find((o) => o.name === 'Vesta Mining Camp').motion).toStrictEqual(placed);
  expect(second.doc.objects.find((o) => o.name === 'Olympus Base').motion).toStrictEqual(olympus.motion);
  const editedPath = testInfo.outputPath('Places.solarsystem.json');
  writeFileSync(editedPath, JSON.stringify({ ...second.doc, name: 'Places' }));
  await app.locator('#scenario-menu-btn').click();
  await app.locator('#scenario-menu [data-act="import"]').click();
  const imp = app.locator('dialog.modal', { hasText: 'Import scenario' });
  await imp.locator('[data-f="file"]').setInputFiles(editedPath);
  await expect(imp.locator('[data-f="preview"]')).toContainText('Places');
  await imp.locator('[data-a="replace"]').click();
  await app.locator('dialog.modal', { hasText: 'Replace scenario' }).locator('[data-a="ok"]').click();
  await expect(toast(app, 'Loaded Places')).toBeVisible();
  expect((await objectByName(app, 'Vesta Mining Camp')).motion).toStrictEqual(placed);
  expect((await objectByName(app, 'Olympus Base')).motion).toStrictEqual(olympus.motion);

  // emptying the fields takes them out of the file again: nothing is left behind
  dialog = await openForm(app, 'Vesta Mining Camp');
  for (const k of ['latStr', 'lonStr', 'altStr']) await dialog.locator(`[data-p="${k}"]`).fill('');
  await dialog.locator('[data-a="save"]').click();
  await expect(toast(app, 'Saved Vesta Mining Camp')).toBeVisible();
  const third = await exportScenario(app, testInfo, 'third.json');
  expect(Object.keys(third.doc.objects.find((o) => o.name === 'Vesta Mining Camp').motion).sort()).toEqual(['kind', 'label', 'parent']);
});

test('"Pick on globe" in the form fills in the place, and Esc brings the form back unchanged', async ({ app }) => {
  let dialog = await openForm(app, 'Vesta Mining Camp');
  await dialog.locator('[data-k="notes"]').fill('Typed before picking.');
  // Esc while picking: the form comes back as it was
  await dialog.locator('[data-f="pickglobe"]').click();
  await expect(dialog).toHaveCount(0);
  await expect(banner(app)).toContainText('Click the place on Vesta');
  await app.keyboard.press('Escape');
  await expect(banner(app)).toBeHidden();
  dialog = app.locator('dialog.modal');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[data-k="notes"]')).toHaveValue('Typed before picking.');
  await expect(dialog.locator('[data-p="latStr"]')).toHaveValue('');

  // a click on the globe: the form comes back with the place filled in
  await dialog.locator('[data-f="pickglobe"]').click();
  await expect(dialog).toHaveCount(0);
  await clickGlobe(app, 'vesta');
  dialog = app.locator('dialog.modal');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[data-p="latStr"]')).toHaveValue(/^-?\d+(\.\d+)?$/);
  await expect(dialog.locator('[data-p="lonStr"]')).toHaveValue(/^\d+(\.\d+)?$/);
  await expect(dialog.locator('[data-k="notes"]')).toHaveValue('Typed before picking.');
  const lat = Number(await dialog.locator('[data-p="latStr"]').inputValue());
  const lon = Number(await dialog.locator('[data-p="lonStr"]').inputValue());
  await dialog.locator('[data-a="save"]').click();
  await expect(toast(app, 'Saved Vesta Mining Camp')).toBeVisible();
  const camp = await objectByName(app, 'Vesta Mining Camp');
  expect(camp.motion).toStrictEqual({ kind: 'colocated', parent: 'vesta', label: 'Surface', lat, lon });
  expect(camp.notes).toBe('Typed before picking.');
  // with a place of its own, the view starts at once
  await inspectorButton(app, 'view-here').click();
  await expect(panel(app)).toBeVisible();
  await expect(banner(app)).toBeHidden();
  await expect(panel(app).locator('[data-f="place"]')).toContainText('Vesta');
});

test('Help explains the view, and what in it is real', async ({ app }) => {
  await app.locator('#btn-help').click();
  const help = app.locator('dialog.modal .help');
  const section = help.locator('section', { has: app.locator('h3', { hasText: /^View from here$/ }) });
  await expect(section).toBeVisible();
  for (const expected of ['View from the surface', 'Pick on globe', 'Next sunrise', 'Copy description', 'Save picture', 'Ground is illustrative', 'Clear the haze (not real)', 'Leave and keep this time']) {
    await expect(section, `help mentions "${expected}"`).toContainText(expected);
  }
  expect(await section.innerText(), 'no dashes used as punctuation').not.toMatch(/[—–]| - /);
});
