// Protecting saved work when positions are corrected (brief ground rule 4 and task 0.3): a scenario saved by v0.3.0 is
// copied untouched to `ssm.scenario.v1.before-scenic` before it is used, its trips that involve a moon, an asteroid, a
// dwarf planet or a comet are re-solved, and one plain message lists the changed arrivals. A scenario saved between the
// two corrections (the moons first, the small bodies later) goes the same way for its small bodies.
import { test, expect, openApp, reloadApp, state, objectByName } from './helpers.js';
import { civilToJd } from '../../src/astro/time.js';

const T0 = civilToJd(2187, 3, 1);
const base = { type: 'ship', color: '#ff8800', notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true, drive: { kind: 'torch', accelG: 0.3 } };
const thrust = { profile: 'thrust', mode: 'rendezvous', accelG: 0.3 };
/** A document as v0.3.0 wrote it: no `ephemeris` field, and an arrival at Titan solved for the old Titan. */
const OLD_DOC = JSON.stringify({
  version: 1, name: 'My Story', savedAt: '2026-11-30T10:00:00.000Z',
  objects: [
    { ...base, id: 'k1', name: 'Kestrel', motion: { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [{ ref: 'earth', arriveJd: null, departJd: T0 }, { ref: 'titan', arriveJd: T0 + 11.4, departJd: null, leg: thrust }] } },
    { ...base, id: 'm1', name: 'Mule', motion: { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [{ ref: 'earth', arriveJd: null, departJd: T0 }, { ref: 'mars', arriveJd: T0 + 5.25, departJd: null, leg: thrust }] } },
    { ...base, id: 'b1', name: 'Europa Deep', type: 'base', drive: undefined, motion: { kind: 'colocated', parent: 'europa', label: 'Surface' } },
  ],
  events: [{ id: 'e1', jd: T0 + 11.4, title: 'Kestrel reaches Titan', notes: '', color: '#ffcc66' }],
  view: { jd: T0, focus: 'saturn', selection: null, markerPx: 4 },
});

/** Put the old document in browser storage before the app's own scripts run (once: reloads must not re-seed it). */
async function seedOldSave(page) {
  await page.addInitScript((doc) => {
    if (localStorage.getItem('__seeded')) return;
    localStorage.setItem('__seeded', '1');
    localStorage.setItem('ssm.scenario.v1', doc);
  }, OLD_DOC);
}

test('an old save is backed up, its moon trip re-solved, and the change announced once', async ({ page, appUrl }) => {
  const problems = [];
  page.on('pageerror', (err) => problems.push(err.message));
  page.on('console', (msg) => { if (msg.type() === 'error') problems.push(msg.text()); });
  await seedOldSave(page);
  await openApp(page, appUrl);

  // the untouched copy
  expect(await page.evaluate(() => localStorage.getItem('ssm.scenario.v1.before-scenic'))).toBe(OLD_DOC);

  // one plain message: Kestrel's arrival at Titan changed, Mule (Earth -> Mars) is not mentioned
  const dialog = page.locator('dialog.modal', { hasText: 'The moons and the small worlds have moved' });
  await expect(dialog).toBeVisible();
  const items = dialog.locator('li');
  // (two lines: the trip, and the story event that sat on its old arrival time)
  await expect(items).toHaveCount(2);
  await expect(items.nth(1)).toContainText('Kestrel reaches Titan');
  await expect(items.first()).toContainText('Kestrel');
  await expect(items.first()).toContainText('Earth → Titan');
  await expect(items.first()).toContainText('was 2187-03-12');
  // the kept copy is offered as a file, in plain words (the first delivery showed a storage key instead)
  await expect(dialog).not.toContainText('ssm.scenario');
  await expect(dialog).toContainText('never deletes it');
  const [copy] = await Promise.all([page.waitForEvent('download'), dialog.locator('[data-a="copy"]').click()]);
  expect(copy.suggestedFilename()).toBe('my-story-before-position-correction.json');
  const { readFileSync } = await import('node:fs');
  expect(readFileSync(await copy.path(), 'utf8')).toBe(OLD_DOC);
  await expect(dialog).not.toContainText('Mule');
  await dialog.locator('[data-a="ok"]').click();
  // and it stays on offer under Scenario
  await page.locator('#scenario-menu-btn').click();
  await expect(page.locator('#scenario-menu [data-act="old-copy"]')).toBeVisible();
  await page.locator('#scenario-menu-btn').click(); // close it again

  // the stored arrival is the re-solved one; the Mars trip is exactly as saved
  const kestrel = await objectByName(page, 'Kestrel');
  const mule = await objectByName(page, 'Mule');
  expect(Math.abs(kestrel.motion.stops[1].arriveJd - (T0 + 11.4))).toBeGreaterThan(1e-4);
  expect(mule.motion.stops[1].arriveJd).toBe(T0 + 5.25);
  expect(await state(page, 'scenarioName')).toBe('My Story');
  expect((await state(page, 'events'))[0].jd).toBe(T0 + 11.4);

  // the working copy was saved with the marker, so a reload neither repeats the message nor touches the backup
  const stored = JSON.parse(await page.evaluate(() => localStorage.getItem('ssm.scenario.v1')));
  expect(stored.version).toBe(1);
  expect(stored.ephemeris).toBe(3);
  // (a page opened from disk hands its saved data to the browser a moment later; reloading sooner can read the old copy)
  await reloadApp(page, 4000);
  await expect(page.locator('dialog.modal')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('ssm.scenario.v1.before-scenic'))).toBe(OLD_DOC);
  expect((await objectByName(page, 'Kestrel')).motion.stops[1].arriveJd).toBe(kestrel.motion.stops[1].arriveJd);
  expect(problems).toEqual([]);
});

test('an existing backup is never overwritten', async ({ page, appUrl }) => {
  await page.addInitScript((doc) => {
    if (localStorage.getItem('__seeded')) return;
    localStorage.setItem('__seeded', '1');
    localStorage.setItem('ssm.scenario.v1.before-scenic', '{"keep":"me"}');
    localStorage.setItem('ssm.scenario.v1', doc);
  }, OLD_DOC);
  await openApp(page, appUrl);
  await expect(page.locator('dialog.modal', { hasText: 'The moons and the small worlds have moved' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('ssm.scenario.v1.before-scenic'))).toBe('{"keep":"me"}');
});

// ------------------------------------------------------------------ defects found by the hostile review

test('an existing first copy is kept, and the text now being replaced is kept beside it (after a visit to the old tool)', async ({ page, appUrl }) => {
  // The old tool and this one share the browser's storage, and the old one writes no marker: every visit to it makes
  // this one correct the scenario again. The first copy must stay, and what is replaced THIS time must be kept too
  // (the first delivery promised "exactly as it was before this change" while holding only the stale first copy).
  await page.addInitScript((doc) => {
    if (localStorage.getItem('__seeded')) return;
    localStorage.setItem('__seeded', '1');
    localStorage.setItem('ssm.scenario.v1.before-scenic', '{"first":"copy"}');
    localStorage.setItem('ssm.ui.moonNoticeShown', '1');
    localStorage.setItem('ssm.scenario.v1', doc);
  }, OLD_DOC);
  await openApp(page, appUrl);
  const dialog = page.locator('dialog.modal', { hasText: 'The moons and the small worlds have moved' });
  await expect(dialog).toBeVisible(); // an arrival moved, so the full message is shown again
  expect(await page.evaluate(() => localStorage.getItem('ssm.scenario.v1.before-scenic'))).toBe('{"first":"copy"}');
  expect(await page.evaluate(() => localStorage.getItem('ssm.scenario.v1.before-scenic.latest'))).toBe(OLD_DOC);
  // the button gives the text just replaced; the first copy is on offer beside it
  const [copy] = await Promise.all([page.waitForEvent('download'), dialog.locator('[data-a="copy"]').click()]);
  const { readFileSync } = await import('node:fs');
  expect(readFileSync(await copy.path(), 'utf8')).toBe(OLD_DOC);
  const [first] = await Promise.all([page.waitForEvent('download'), dialog.locator('[data-a="first"]').click()]);
  expect(readFileSync(await first.path(), 'utf8')).toBe('{"first":"copy"}');
});

test('with the storage full, nothing is written over the old scenario until its copy has been offered as a file', async ({ page, appUrl }) => {
  // fill the storage so that the copy cannot be stored (the first delivery then replaced the scenario anyway and
  // said a copy existed)
  await page.addInitScript((doc) => {
    if (localStorage.getItem('__seeded')) return;
    localStorage.setItem('__seeded', '1');
    localStorage.setItem('ssm.scenario.v1', doc);
    let chunk = 'x'.repeat(1 << 20), n = 0;
    while (chunk.length >= 64) {
      try { localStorage.setItem(`fill.${n}`, chunk); n++; } catch { chunk = chunk.slice(0, chunk.length >> 1); }
    }
  }, OLD_DOC);
  await openApp(page, appUrl);
  const dialog = page.locator('dialog.modal', { hasText: 'The moons and the small worlds have moved' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('could not be kept');
  await expect(dialog).not.toContainText('never deletes it');
  expect(await page.evaluate(() => localStorage.getItem('ssm.scenario.v1.before-scenic'))).toBeNull();
  // the old text is still what the storage holds, also after the clock has moved (autosave is held back)
  await page.evaluate(() => { const s = window.__ssm.store; s.set({ jd: s.get().jd + 1 }); });
  await page.waitForTimeout(4000);
  expect(await page.evaluate(() => localStorage.getItem('ssm.scenario.v1'))).toBe(OLD_DOC);
  // the old text can be saved as a file from the message
  const [copy] = await Promise.all([page.waitForEvent('download'), dialog.locator('[data-a="copy"]').click()]);
  const { readFileSync } = await import('node:fs');
  expect(readFileSync(await copy.path(), 'utf8')).toBe(OLD_DOC);
  // once the message is closed, saving goes on (make room first, as a user would have to)
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('fill.')) localStorage.removeItem(k); });
  await dialog.locator('[data-a="ok"]').click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('ssm.scenario.v1')).ephemeris ?? null)).toBe(3);
});

test('the message lists what it changed without moving a date: coasting trips, course changes, resized dwarf planets, stale events', async ({ page, appUrl }) => {
  const doc = JSON.parse(OLD_DOC);
  doc.objects.push(
    { ...base, id: 'h1', name: 'Hermes II', drive: { kind: 'coast' }, motion: { kind: 'route', profile: 'ballistic', stops: [{ ref: 'earth', arriveJd: null, departJd: T0 }, { ref: 'europa', arriveJd: T0 + 900, departJd: null }] } },
    { ...base, id: 'e1s', name: 'Eris Low Station', type: 'station', drive: undefined, motion: { kind: 'orbit', parent: 'eris', aKm: 4129, e: 0, iDeg: 0, nodeDeg: 0, periDeg: 0, m0Deg: 0, epochJd: T0 } },
  );
  await page.addInitScript((text) => {
    if (localStorage.getItem('__seeded')) return;
    localStorage.setItem('__seeded', '1');
    localStorage.setItem('ssm.scenario.v1', text);
  }, JSON.stringify(doc));
  await openApp(page, appUrl);
  const dialog = page.locator('dialog.modal', { hasText: 'The moons and the small worlds have moved' });
  await expect(dialog).toBeVisible();
  // the coasting trip to Europa keeps its dates and is listed as such
  await expect(dialog).toContainText('keeps its dates');
  await expect(dialog.locator('li', { hasText: 'Hermes II' })).toContainText('Earth → Europa: still arrives');
  // the station at a resized dwarf planet is named
  await expect(dialog).toContainText('Seven dwarf planets');
  await expect(dialog.locator('li', { hasText: 'Eris Low Station' })).toContainText('Eris');
  // the event that sat on Kestrel's old arrival time is named with the new arrival
  await expect(dialog.locator('li', { hasText: 'Kestrel reaches Titan' })).toContainText('is still at 2187-03-12');
  await expect(dialog.locator('li', { hasText: 'Kestrel reaches Titan' })).toContainText('Kestrel now reaches Titan at 2187-03-16');
  // and the paragraph about the copy comes before the lists, not below them
  const order = await dialog.evaluate((el) => { const t = el.textContent; return [t.indexOf('never deletes it'), t.indexOf('worked out again')]; });
  expect(order[0]).toBeGreaterThan(0);
  expect(order[0]).toBeLessThan(order[1]);
});

// ------------------------------------------------------------------ the second correction: asteroids, dwarf planets, comets

/** A document from between the two corrections: the moons were right, Ceres still 88 million km off. */
const MIDDLE_DOC = JSON.stringify({
  version: 1, ephemeris: 2, name: 'Belt Story', savedAt: '2026-12-20T10:00:00.000Z',
  objects: [
    { ...base, id: 'd1', name: 'Dawn II', motion: { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [{ ref: 'earth', arriveJd: null, departJd: T0 }, { ref: 'ceres', arriveJd: T0 + 9.5, departJd: null, leg: thrust }] } },
    { ...base, id: 'k1', name: 'Kestrel', motion: { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [{ ref: 'earth', arriveJd: null, departJd: T0 }, { ref: 'titan', arriveJd: T0 + 14.4, departJd: null, leg: thrust }] } },
    { ...base, id: 'v1', name: 'Vesta Camp', type: 'base', drive: undefined, motion: { kind: 'colocated', parent: 'vesta', label: 'Surface' } },
  ],
  events: [], view: { jd: T0, focus: 'ceres', selection: null, markerPx: 4 },
});

test('a scenario from between the two corrections: only its trips to small worlds change, and the first copy stays', async ({ page, appUrl }) => {
  const problems = [];
  page.on('pageerror', (err) => problems.push(err.message));
  page.on('console', (msg) => { if (msg.type() === 'error') problems.push(msg.text()); });
  // the owner has seen the message about the moons and has the copy that was made then
  await page.addInitScript((doc) => {
    if (localStorage.getItem('__seeded')) return;
    localStorage.setItem('__seeded', '1');
    localStorage.setItem('ssm.scenario.v1.before-scenic', '{"first":"copy"}');
    localStorage.setItem('ssm.ui.moonNoticeShown', '1');
    localStorage.setItem('ssm.scenario.v1', doc);
  }, MIDDLE_DOC);
  await openApp(page, appUrl);
  const dialog = page.locator('dialog.modal', { hasText: 'The asteroids, dwarf planets and comets have moved' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('li', { hasText: 'Dawn II' })).toContainText('Earth → Ceres');
  await expect(dialog).not.toContainText('Kestrel');
  await expect(dialog).not.toContainText('Seven dwarf planets');
  // both copies are kept: the very first one, and the scenario as it was a moment ago
  expect(await page.evaluate(() => localStorage.getItem('ssm.scenario.v1.before-scenic'))).toBe('{"first":"copy"}');
  expect(await page.evaluate(() => localStorage.getItem('ssm.scenario.v1.before-scenic.latest'))).toBe(MIDDLE_DOC);
  await dialog.locator('[data-a="ok"]').click();
  const dawn = await objectByName(page, 'Dawn II');
  expect(Math.abs(dawn.motion.stops[1].arriveJd - (T0 + 9.5))).toBeGreaterThan(1e-4);
  expect((await objectByName(page, 'Kestrel')).motion.stops[1].arriveJd).toBe(T0 + 14.4);
  const stored = JSON.parse(await page.evaluate(() => localStorage.getItem('ssm.scenario.v1')));
  expect(stored.version).toBe(1);
  expect(stored.ephemeris).toBe(3);
  await reloadApp(page, 4000);
  await expect(page.locator('dialog.modal')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('the inspector says what a small body follows, and warns where JPL itself is unsure', async ({ page, appUrl }) => {
  const problems = [];
  page.on('pageerror', (err) => problems.push(err.message));
  await openApp(page, appUrl);
  const show = (id, jd) => page.evaluate(([i, t]) => window.__ssm.store.set({ selection: i, jd: t, detail: 'full' }), [id, jd]);
  const inspector = page.locator('#inspector');
  for (const id of ['vesta', 'pluto', 'halley', 'wild-2']) {
    await show(id, T0);
    await expect(inspector).toContainText('follows NASA JPL, 1900–2300');
  }
  await show('vesta', T0);
  await expect(inspector).not.toContainText('Position uncertain');
  await show('apophis', T0);
  await expect(inspector).toContainText('Position uncertain');
  await expect(inspector).toContainText('not certain where Apophis will be after about 2106');
  await expect(inspector.locator('[data-f="position"]')).toHaveCount(1);
  await inspector.locator('.tab[data-tab="orbit"]').click();
  await expect(inspector).toContainText('Never more than 0.02° from JPL');
  expect(problems).toEqual([]);
});
