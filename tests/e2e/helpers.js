// Shared helpers for the end-to-end tests.
import { test as base, expect } from '@playwright/test';
import sharp from 'sharp';

/**
 * `app` fixture: opens the app (dev server or the file opened from disk, depending on the project) with
 * `?test=1`, which exposes `window.__ssm` in built files too, and fails the test on any console error or
 * uncaught exception.
 */
export const test = base.extend({
  appUrl: async ({}, use, testInfo) => { await use(testInfo.project.metadata.appUrl); },
  /** Console errors a test expects (regular expressions), e.g. the browser's own line for a deliberately missing file. */
  allowConsole: [[], { option: true }],
  /**
   * The object list is a sheet that is closed when the tool is first opened. Most tests work with its rows, so the
   * fixture opens it with its button first; tests about first sight and about the layout set this to false.
   */
  listOpen: [true, { option: true }],
  app: async ({ page, appUrl, allowConsole, listOpen }, use) => {
    const problems = [];
    page.on('pageerror', (err) => problems.push(`uncaught: ${err.message}`));
    page.on('console', (msg) => { if (msg.type() === 'error' && !allowConsole.some((re) => re.test(msg.text()))) problems.push(`console.error: ${msg.text()}`); });
    await openApp(page, appUrl);
    if (listOpen) await openList(page);
    await use(page);
    expect(problems, 'no console errors or uncaught exceptions').toEqual([]);
  },
});
export { expect };

/** Open the app and wait until the first frame has been drawn. */
export async function openApp(page, appUrl, query = 'test=1') {
  await page.goto(`${appUrl}?${query}`);
  await page.waitForFunction(() => window.__ssm && window.__ssm.app.view && window.__ssm.app.view.items.length > 0);
}

/** Open the object list with the "Objects" button, if it is closed. */
export async function openList(page) {
  if (await page.locator('#sidebar').isVisible()) return;
  await page.locator('#expand-left').click();
  await expect(page.locator('#sidebar')).toBeVisible();
}

/** Bring out the rest of the clock and timeline with "More", if it is not out. */
export async function openTimeline(page) {
  if (!(await page.locator('.tl-top').isVisible())) await page.locator('#timeline [data-a="more"]').click();
  await expect(page.locator('.tl-top')).toBeVisible();
  // (what stands above it moves up with the next frame)
  await page.evaluate(() => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); }));
}

/** A switch of the Layers list ('orbits', 'labels' …, or 'main' / 'planets' of the light-lag view), with the list open. */
export async function layerSwitch(page, key) {
  if (!(await page.locator('#layers-menu').isVisible())) await page.locator('#layers-menu-btn').click();
  return page.locator(`#layers-menu [data-key="${key}"], #layers-menu [data-ll="${key}"]`);
}

/** Rename the scenario as a person does: its name opens the menu, "Rename…" puts a box in the name's place. */
export async function renameScenario(page, name) {
  await page.locator('#scenario-name').click();
  await page.locator('#scenario-menu [data-act="rename"]').click();
  await page.locator('.scenario-name-input').fill(name);
  await page.locator('.scenario-name-input').press('Enter');
}

/**
 * Reload the page as a person's browser would (with its storage as it was) and wait for the app.
 *
 * A page opened from disk in a BRAND-NEW browser profile, on a busy computer, is now and then handed an empty (or
 * older) localStorage after a reload. That is the test's world, not the tool: it was measured in Chrome at 27 of 232
 * reloads in new profiles and 0 of 30 in a profile that had been used before, and a page with none of the tool's code
 * in it loses an entry the same way (docs/BUILD-LOG.md, "The scenario file, rebuilt"). So that it cannot make a test
 * fail, and cannot HIDE a fault of the tool either, the two are told apart by a mark the tool never touches:
 *   - before the reload a mark is written into localStorage, and the mark and all that the storage holds are noted in
 *     window.name, which a reload keeps;
 *   - when the page loads again, before any of the tool's code has run: if the mark is NOT in the storage, the
 *     browser lost the storage, and what it held is put back;
 *   - if the mark is there, the storage is the browser's own, and whatever the tool then finds in it (an older
 *     scenario, say) is the tool's doing and fails the test as before.
 * Each loss is counted (lostStorage) and written to the test's output.
 */
export async function reloadApp(page, settleMs = 1500) {
  if (!steadied.has(page)) {
    steadied.add(page);
    await page.addInitScript(() => {
      let note = null;
      try { note = JSON.parse(window.name); } catch { /* no reload of ours */ }
      if (!note || typeof note.testMark !== 'string') return;
      window.name = '';
      if (localStorage.getItem('__test.mark') === note.testMark) return;
      window.__storageWasLost = note.held ? 'put back' : 'too large to put back';
      if (!note.held) return;
      localStorage.clear();
      for (const [k, v] of Object.entries(note.held)) localStorage.setItem(k, v);
    });
  }
  await page.waitForTimeout(settleMs);
  await page.evaluate((m) => {
    localStorage.setItem('__test.mark', m);
    const held = Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)]));
    // (a storage filled to the brim on purpose is not carried along: such a test is as it was before)
    const small = Object.values(held).reduce((n, v) => n + v.length, 0) < 1_500_000;
    window.name = JSON.stringify({ testMark: m, held: small ? held : null });
  }, `mark-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  await page.reload();
  await page.waitForFunction(() => window.__ssm && window.__ssm.app.view && window.__ssm.app.view.items.length > 0);
  const lost = await page.evaluate(() => window.__storageWasLost ?? null);
  if (lost) { lostStorage.count++; console.log(`[the test's world] the browser handed the reloaded page a storage without the test's mark (${lost})`); }
}
const steadied = new WeakSet();
/** How often the test browser lost its storage over a reload in this run (never a reason to fail: see reloadApp). */
export const lostStorage = { count: 0 };

/** Mean colour [r, g, b] of a small square of the page around (x, y), in CSS pixels of the viewport. */
export async function pixelAt(page, x, y, half = 2) {
  const png = await page.screenshot({ clip: { x: Math.round(x) - half, y: Math.round(y) - half, width: 2 * half + 1, height: 2 * half + 1 } });
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const sum = [0, 0, 0];
  for (let i = 0; i < data.length; i += info.channels) { sum[0] += data[i]; sum[1] += data[i + 1]; sum[2] += data[i + 2]; }
  const n = data.length / info.channels;
  return sum.map((v) => v / n);
}

/**
 * Put the camera over a point of a world's surface (east longitude, latitude in degrees) at `radii` body radii from
 * the centre, in the Scenic look, and wait until the scene has settled (maps loaded). Returns where given surface
 * points land on the page: { centre: {x, y}, points: [{x, y}, ...] } in viewport pixels.
 * With `lit` (the default) the date is moved, within one turn of the world after `jd`, to when the Sun is highest
 * over that point, so the point is in daylight.
 */
export async function lookAtSurface(page, body, lonDeg, latDeg, { radii = 4, jd = null, also = [], lit = true } = {}) {
  await page.evaluate(({ body, lonDeg, latDeg, radii, jd, lit }) => {
    const { store, app, api } = window.__ssm;
    store.set({ look: 'scenic', playing: false, selection: null, focus: body, ...(jd ? { jd } : {}) });
    if (lit) {
      const t0 = store.get().jd;
      const turnDays = Math.abs(api.getBody(body).rotationHours || 24) / 24;
      let best = t0, bestDot = -2;
      for (let k = 0; k < 96; k++) {
        const t = t0 + (turnDays * k) / 96;
        const d = api.lonLatToDirection(api.getBodyFrame(body, t), lonDeg, latDeg);
        const p = api.getPosition(body, t), n = Math.hypot(p[0], p[1], p[2]);
        const dot = -(d[0] * p[0] + d[1] * p[1] + d[2] * p[2]) / n;
        if (dot > bestDot) { bestDot = dot; best = t; }
      }
      store.set({ jd: best });
    }
    const t = store.get().jd;
    const d = api.lonLatToDirection(api.getBodyFrame(body, t), lonDeg, latDeg);
    const dir = app.view.camera.position.clone().set(d[0], d[1], d[2]);
    app.view.moveCamera({ id: body, distance: radii * api.getBody(body).radiusKm / 149597870.7, dir, animate: false, recentre: true });
  }, { body, lonDeg, latDeg, radii, jd, lit });
  // Wait until the view has really been redrawn from the new place and has finished loading and settling: maps are
  // only asked for when a frame is drawn, and the software renderer of the test browser can take a while per frame.
  await settle(page);
  return page.evaluate(({ body, also }) => {
    const { store, app, api } = window.__ssm;
    const t = store.get().jd;
    const frame = api.getBodyFrame(body, t);
    const R = api.getBody(body).radiusKm / 149597870.7;
    const cam = app.view.camera;
    const rect = document.querySelector('canvas.gl-canvas').getBoundingClientRect();
    const project = (lon, lat) => {
      const d = api.lonLatToDirection(frame, lon, lat);
      // the followed body is at the scene origin
      const v = cam.position.clone().set(d[0] * R, d[1] * R, d[2] * R).project(cam);
      return { x: rect.left + (v.x + 1) * 0.5 * rect.width, y: rect.top + (1 - v.y) * 0.5 * rect.height };
    };
    return { centre: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }, points: also.map(([lon, lat]) => project(lon, lat)) };
  }, { body, also });
}

/** Wait until the Scenic view has drawn a few fresh frames and nothing is loading or adapting any more. */
export async function settle(page) {
  const from = await page.evaluate(() => { window.__ssm.app.view.invalidate(4); return window.__ssm.app.view.perf().rendered; });
  await page.waitForFunction((n) => {
    const v = window.__ssm.app.view;
    return v.perf().rendered >= n + 4 && !v.scenic.busy() && v.scenic.debug().maps.pending === 0;
  }, from, { timeout: 60000 });
  await page.waitForTimeout(250);
}

/** Read a value from the app's store. */
export const state = (page, key) => page.evaluate((k) => window.__ssm.store.get()[k], key);

/** The custom object with this name (plain data), or null. */
export const objectByName = (page, name) => page.evaluate((n) => {
  const o = window.__ssm.store.get().objects.find((x) => x.name === n);
  return o ? JSON.parse(JSON.stringify(o)) : null;
}, name);

/** Wait for a toast containing `text`. */
export const toast = (page, text) => page.locator('.toast', { hasText: text }).first();

// ------------------------------------------------------------------ "View from here" (tests/e2e/be-there.spec.js)

/**
 * The row of one of the user's objects in the object list, by its own name. (Not by any text in the row: at its end a
 * row says where the object is, which can be another object's name.)
 */
export const objectRow = (page, name) => page.locator('#object-list .row.custom', { has: page.locator('.row-name', { hasText: name }) });

/** Select one of the user's objects by name, with a click on its row in the object list. Returns its id. */
export async function selectObject(page, name) {
  const o = await objectByName(page, name);
  await openList(page);
  await page.locator(`#object-list .row.custom[data-id="${o.id}"]`).click();
  await expect.poll(() => state(page, 'selection')).toBe(o.id);
  return o.id;
}

/** Select a natural body (planet, moon, asteroid) as a click on it does, wherever its row is in the object list. */
export async function selectBody(page, id) {
  await page.evaluate((b) => window.__ssm.app.pick(b), id);
  await expect.poll(() => state(page, 'selection')).toBe(id);
}

/**
 * The camera, as plain numbers: where it is, how it is turned and what it turns about, in the scene's own
 * coordinates (relative to the followed object).
 */
export const cameraState = (page) => page.evaluate(() => {
  const v = window.__ssm.app.view;
  return {
    position: v.camera.position.toArray(), quaternion: v.camera.quaternion.toArray(), up: v.camera.up.toArray(),
    fov: v.camera.fov, target: v.controls.target.toArray(), controlsEnabled: v.controls.enabled,
  };
});

/**
 * How far two camera states are apart: the largest difference of any of their numbers, positions being measured
 * against the camera's own distance from what it turns about (so the figure means the same near a moon and far out).
 */
export function cameraDifference(a, b) {
  const dist = Math.hypot(a.position[0] - a.target[0], a.position[1] - a.target[1], a.position[2] - a.target[2]) || 1;
  const gap = (x, y, scale) => Math.max(...x.map((v, i) => Math.abs(v - y[i]))) / scale;
  return Math.max(
    gap(a.position, b.position, dist), gap(a.target, b.target, dist), gap(a.quaternion, b.quaternion, 1), gap(a.up, b.up, 1),
    Math.abs(a.fov - b.fov), a.controlsEnabled === b.controlsEnabled ? 0 : 1,
  );
}

/**
 * The most a camera at rest may differ between two looks at it. The orbit controls rewrite the camera's position
 * from its angles on every frame, which at most positions creeps by about one part in 10^14 of its distance per
 * frame (it always has); anything a person could see is a million times larger than this.
 */
export const CAMERA_SAME = 1e-9;

/** Wait until the camera has come to rest (it glides for about half a second to a newly followed object). */
export async function cameraAtRest(page) {
  let last = null;
  await expect.poll(async () => {
    // Ask for frames, and count them: a camera that has not moved because nothing was drawn in between (a busy
    // page just after loading) is not yet known to be at rest.
    const now = { camera: await cameraState(page), drawn: await page.evaluate(() => { const v = window.__ssm.app.view; v.invalidate(3); return v.perf().rendered; }) };
    const still = !!last && now.drawn >= last.drawn + 2 && cameraDifference(now.camera, last.camera) < CAMERA_SAME;
    last = now;
    return still;
  }, { intervals: [400], timeout: 30000 }).toBe(true);
}

/** What the 3D view says about "View from here" (app.view.beThere.info()) as plain data, or null when it is off. */
export const beThereInfo = (page) => page.evaluate(() => {
  const i = window.__ssm.app.view.beThere?.info?.();
  return i ? JSON.parse(JSON.stringify(i)) : null;
});

/**
 * The observer and the sky that the writer's panel works from, worked out afresh for the current place and time:
 * { obs, sky } as plain data, or null when the view is off.
 */
export const beThereSky = (page) => page.evaluate(() => {
  const c = window.__ssm.app.beTherePanel.current();
  return c ? JSON.parse(JSON.stringify(c)) : null;
});

/**
 * While the globe picker is open: wait for the view to arrive at the world, then click the middle of its disc.
 * The world is the one the camera follows meanwhile, so its centre is where the view's item for it is drawn.
 */
export async function clickGlobe(page, bodyId) {
  await expect.poll(() => state(page, 'globePick').then((g) => g?.body ?? null)).toBe(bodyId);
  await cameraAtRest(page);
  const at = await page.evaluate((id) => {
    const rect = document.querySelector('canvas.gl-canvas').getBoundingClientRect();
    const it = window.__ssm.app.view.items.find((i) => i.id === id);
    const inView = it && Number.isFinite(it.x) && Number.isFinite(it.y) && it.x > 0 && it.y > 0 && it.x < rect.width && it.y < rect.height;
    return inView ? { x: rect.left + it.x, y: rect.top + it.y } : { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }, bodyId);
  await page.mouse.click(at.x, at.y);
}

// ------------------------------------------------------------------ lines in the view (tests/e2e/lines.spec.js)

/**
 * Which lines are actually drawn in the 3D view just now: counts of visible line objects, { orbit, route, ring }
 * (orbit lines of natural bodies, ships' routes, the orbit rings of stations). What a chip says is not what is on
 * the screen, so tests about lines read this. Visibility is set when a frame is drawn: poll it after a change.
 */
export const drawnLines = (page) => page.evaluate(() => {
  const out = { orbit: 0, route: 0, ring: 0 };
  window.__ssm.app.view.scene.traverse((o) => {
    if (!o.isLine) return;
    for (let p = o; p; p = p.parent) if (!p.visible) return;
    if (/^orbit-/.test(o.name)) out.orbit++;
    else if (/^route-/.test(o.name)) out.route++;
    else if (/^ring-/.test(o.name)) out.ring++;
  });
  return out;
});
