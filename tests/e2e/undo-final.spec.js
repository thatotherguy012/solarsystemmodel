// The final review of undo and safe deleting (2026-12-24): its findings, clicked through in the browser. Each test
// here fails on the build that was reviewed (commit ec4434a) and passes on the fix. The arithmetic behind them is in
// tests/numeric (set-aside, delete-rule, history, passes-through).
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { test, expect, reloadApp, state, objectByName, toast, cameraAtRest, openTimeline, openList, objectRow } from './helpers.js';

const KEY = 'ssm.scenario.v1';
const AU_KM = 149597870.7;
const T = 2461396.5; // 2026-12-22 00:00 UTC
const base = { color: '#ff8a3d', notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true };
const orbit = (parent, aKm) => ({ kind: 'orbit', parent, aKm, e: 0, iDeg: 0, omDeg: 0, wDeg: 0, m0Deg: 0, epochJd: T });
const ship = (id, name, motion, extra = {}) => ({ ...base, id, name, type: 'ship', drive: { kind: 'torch', accelG: 0.3 }, motion, ...extra });
const station = (id, name, motion) => ({ ...base, id, name, type: 'station', motion });
const docked = (parent) => ({ kind: 'colocated', parent, label: 'Docked' });
const leg = (mode = 'rendezvous', accelG = 0.3) => ({ profile: 'thrust', mode, accelG });

const sizes = (page) => page.evaluate(() => window.__ssm.history.size());
const problems = (page) => page.evaluate(() => [...window.__ssm.store.get().ctx.problems.values()].map((p) => p.why));
/** The keyboard belongs to the page, not to a text field. */
const keys = async (page, combo) => { await page.locator('#canvas-host').hover(); await page.keyboard.press(combo); };
/** Put a story on screen as the test's starting point (not as an edit: nothing to undo yet). */
async function setStory(page, objects, extra = {}) {
  await page.evaluate(({ objects, extra }) => {
    const { store, history } = window.__ssm;
    store.set({ objects, events: [], selection: null, multiSelection: [], focus: 'sun', measure: null, playing: false, detail: 'full', ...extra });
    history.clear();
  }, { objects, extra });
}
const row = (page, name) => objectRow(page, name).first();
const cameraInSpace = (page) => page.evaluate(() => {
  const { store, api, app } = window.__ssm, s = store.get();
  const F = api.positionOf(s.focus, s.jd, s.ctx) ?? [0, 0, 0];
  const p = app.view.camera.position, t = app.view.controls.target;
  return { focus: s.focus, at: [F[0] + p.x, F[1] + p.y, F[2] + p.z], looksAt: [F[0] + t.x, F[1] + t.y, F[2] + t.z],
    distance: Math.hypot(p.x - t.x, p.y - t.y, p.z - t.z), fromFocus: Math.hypot(p.x, p.y, p.z), panned: Math.hypot(t.x, t.y, t.z) };
});
const gapKm = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * AU_KM;
/** The story as the browser has it stored (the tool saves a moment after a change). */
const stored = (page) => page.evaluate((KEY) => JSON.parse(localStorage.getItem(KEY)), KEY);
const delFromList = async (page, name) => { await row(page, name).hover(); await row(page, name).locator('[data-del]').click(); await page.locator('dialog.modal [data-a="ok"]').press('Enter'); };
const lineNow = (locator) => locator.evaluate((el) => ({ onScreen: el.isConnected && el.classList.contains('show'), button: !!el.querySelector('.toast-action') && !el.querySelector('.toast-action').hidden }));

/**
 * What the 3D view shows, in figures a person would agree with: how much of it is one flat colour, and how many
 * colours it has. A blank view (inside the Sun's glare, or plain paper) is nearly all one colour.
 */
async function picture(page, file = null) {
  await page.evaluate(() => window.__ssm.app.view.invalidate(6));
  await page.waitForTimeout(700);
  const png = await page.locator('#canvas-host').screenshot(file ? { path: file } : {});
  const { data, info } = await sharp(png).removeAlpha().resize(160, 90, { fit: 'fill', kernel: 'nearest' }).raw().toBuffer({ resolveWithObject: true });
  const seen = new Map();
  for (let i = 0; i < data.length; i += info.channels) { const k = (data[i] >> 3) << 10 | (data[i + 1] >> 3) << 5 | (data[i + 2] >> 3); seen.set(k, (seen.get(k) ?? 0) + 1); }
  const n = data.length / info.channels;
  return { colours: seen.size, flat: Math.max(...seen.values()) / n };
}

test('A1: a saved story holding a ring of four intercepts opens at once and says why the four are set aside; by commands, the course that closes the ring is refused in a moment', async ({ app }) => {
  // The ring was refused, rightly, but only after 20 seconds of a frozen page, and a story that held one took 27
  // seconds to open (the build before undo: 0.035 s).
  const places = ['earth', 'mars', 'venus', 'ceres'];
  const D0 = 2519914.5;
  const ring = places.map((p, k) => ship(`r${k}`, `Ring ${k}`, { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [
    { ref: p, arriveJd: null, departJd: D0 + k * 0.5 }, { ref: `r${(k + 1) % 4}`, arriveJd: D0 + 6 + k, departJd: null, leg: leg('intercept') }] }));
  await app.evaluate(({ KEY, doc }) => localStorage.setItem(KEY, JSON.stringify(doc)), { KEY, doc: { version: 1, ephemeris: 3, upgrade: 99, name: 'Ring', objects: ring, events: [], view: { jd: D0 + 6, focus: 'sun' } } });
  const t0 = Date.now();
  await app.reload();
  await app.waitForFunction(() => window.__ssm && window.__ssm.app.view && window.__ssm.app.view.items.length > 0);
  await expect(app.locator('dialog.set-aside-dialog')).toBeVisible();
  const opened = Date.now() - t0;
  expect(opened, `the story opened and said what is set aside in ${opened} ms`).toBeLessThan(8000);
  expect((await problems(app)).length).toBe(4);
  await expect(app.locator('dialog.set-aside-dialog')).toContainText('go round in a circle');
  await app.locator('dialog.set-aside-dialog [data-a="close"]').click();
  await openList(app); // (this story was put into the browser's storage by hand: it opens with the list closed)
  // by commands: three courses are sound, the fourth would close the ring
  const D = 2519917.5; // 2187-03-14
  await setStory(app, [ship('s0', 'Ardent', docked('earth')), ship('s1', 'Bulldog', docked('mars')), ship('s2', 'Corsair', docked('venus')), ship('s3', 'Drake', docked('ceres'))], { jd: D });
  const names = ['Ardent', 'Bulldog', 'Corsair', 'Drake'];
  for (let k = 0; k < 3; k++) {
    await row(app, names[k]).click();
    await keys(app, 't');
    await row(app, names[k + 1]).click();
    await expect(app.locator('.toast', { hasText: 'Course set' }).last()).toBeVisible();
    await app.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  }
  await row(app, 'Drake').click();
  await keys(app, 't');
  const t1 = Date.now();
  await row(app, 'Ardent').click();
  await expect(app.locator('.toast', { hasText: /No course/ })).toBeVisible();
  const refused = Date.now() - t1;
  expect(refused, `the refusal came after ${refused} ms`).toBeLessThan(3000);
  await expect(app.locator('.toast', { hasText: /No course/ })).toContainText(/go round in a circle|waits for the other/);
  expect((await objectByName(app, 'Drake')).motion.kind, 'nothing was saved for Drake').toBe('colocated');
  expect(await problems(app)).toEqual([]);
});

for (const look of ['chart', 'scenic']) {
  test(`A2 (${look}): after deleting the thing he follows the camera follows its world; saved and reopened, the view can be read; so can Re-centre`, async ({ app }, testInfo) => {
    // The camera stayed put, rightly, but "followed the Sun" from there: the world slid out of view as time moved,
    // and the story was saved as "the Sun, from 9,000 km": it opened on a blank screen, inside the Sun's glare. So
    // did "Re-centre on the Sun", the very button the tool offered after such a delete.
    await setStory(app, [station('S', 'Gateway Station', orbit('earth', 42164)), ship('b', 'Bystander', orbit('mars', 9000))], { jd: T, look });
    await row(app, 'Gateway Station').click();
    await cameraAtRest(app);
    const atStation = await cameraInSpace(app);
    await app.locator('#inspector [data-act="delete"]').click();
    await app.locator('dialog.modal [data-a="ok"]').click();
    await expect(toast(app, 'Deleted Gateway Station')).toBeVisible();
    expect(await state(app, 'focus'), 'the camera now follows the world the station was at').toBe('earth');
    await cameraAtRest(app);
    const left = await cameraInSpace(app);
    expect(gapKm(atStation.at, left.at), 'and it has not moved').toBeLessThan(1);
    await expect(app.locator('#follow-pill [data-f="name"]')).toHaveText('Earth');
    // time moves: the spot it looks at stays with Earth (it used to stay with the Sun, and Earth left the picture)
    await app.evaluate((jd) => window.__ssm.store.set({ jd }), T + 40);
    await cameraAtRest(app);
    const later = await cameraInSpace(app);
    const earth = await app.evaluate((jd) => window.__ssm.api.getPosition('earth', jd), T + 40);
    expect(Math.abs(gapKm(later.looksAt, earth) - 42164), 'the view is still beside Earth 40 days on').toBeLessThan(50);
    // what is saved: followed from as far as the camera really is from Earth
    await expect.poll(async () => (await stored(app)).view?.focus, { timeout: 8000 }).toBe('earth');
    await expect.poll(async () => Math.abs((await stored(app)).view.cameraDistance / later.fromFocus - 1), { timeout: 8000 }).toBeLessThan(1e-3);
    expect(later.fromFocus * AU_KM, 'outside Earth').toBeGreaterThan(6371 * 1.15);
    await reloadApp(app);
    // (the look is a setting of the browser, not of the story: the test put it on without saving it, so put it on again)
    await app.evaluate((look) => window.__ssm.store.set({ look }), look);
    await cameraAtRest(app);
    const opened = await cameraInSpace(app);
    expect(opened.focus).toBe('earth');
    expect(await state(app, 'look')).toBe(look);
    expect(Math.abs(opened.distance / later.fromFocus - 1), 'opened at the distance it was saved from').toBeLessThan(1e-3);
    const seen = await picture(app, testInfo.outputPath(`a2-reopened-${look}.png`));
    expect(seen.flat, `the reopened view is not one flat colour (${JSON.stringify(seen)})`).toBeLessThan(0.93);
    expect(seen.colours).toBeGreaterThan(12);

    // a ship under way has no world: the Sun is followed, from where the camera is; Re-centre then shows the Sun from
    // that far, not from the close-up distance
    const D = 2519917.5;
    await setStory(app, [ship('c', 'Corsair', { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [{ ref: 'earth', arriveJd: null, departJd: D }, { ref: 'jupiter', arriveJd: D + 12.6, departJd: null, leg: leg() }] })], { jd: D + 6, look });
    await row(app, 'Corsair').click();
    await cameraAtRest(app);
    const close = await cameraInSpace(app);
    await app.locator('#inspector [data-act="delete"]').click();
    await app.locator('dialog.modal [data-a="ok"]').click();
    await expect(toast(app, 'Deleted Corsair')).toBeVisible();
    expect(await state(app, 'focus')).toBe('sun');
    await cameraAtRest(app);
    const stayed = await cameraInSpace(app);
    expect(gapKm(close.at, stayed.at)).toBeLessThan(1);
    await expect(app.locator('#follow-pill [data-f="sun"]')).toHaveText('Re-centre on the Sun');
    await app.locator('#follow-pill [data-f="sun"]').click();
    await cameraAtRest(app);
    const centred = await cameraInSpace(app);
    expect(centred.panned * AU_KM, 'centred on the Sun').toBeLessThan(1);
    expect(centred.distance, 'from about where the camera was, not from the close-up distance').toBeGreaterThan(0.5);
    expect(Math.abs(centred.distance / stayed.fromFocus - 1)).toBeLessThan(1e-3);
    const sun = await picture(app, testInfo.outputPath(`a2-recentred-${look}.png`));
    expect(sun.flat, `after Re-centre the view is not one flat colour (${JSON.stringify(sun)})`).toBeLessThan(0.985);
    expect(sun.colours).toBeGreaterThan(6);
    // and a story that an earlier version saved "following the Sun" from inside its glare opens at the usual distance
    await expect.poll(async () => (await stored(app)).view?.focus, { timeout: 8000 }).toBe('sun');
    await app.evaluate((KEY) => { const d = JSON.parse(localStorage.getItem(KEY)); d.view.focus = 'sun'; d.view.cameraDistance = 9000 / 149597870.7; localStorage.setItem(KEY, JSON.stringify(d)); }, KEY);
    await app.reload();
    await app.waitForFunction(() => window.__ssm && window.__ssm.app.view && window.__ssm.app.view.items.length > 0);
    await cameraAtRest(app);
    expect((await cameraInSpace(app)).distance, 'the usual distance for the Sun').toBeCloseTo(3.5, 3);
  });
}

test('A2 (N4): an overview, or a pan by hand, counts as choosing something else: undo then leaves the view alone', async ({ app }) => {
  for (const chooses of ['nothing', 'Inner system', 'a pan by hand']) {
    await setStory(app, [station('S', 'Gateway Station', orbit('earth', 42164)), ship('b', 'Bystander', orbit('mars', 9000))], { jd: T, look: 'chart' });
    await row(app, 'Gateway Station').click();
    await cameraAtRest(app);
    await delFromList(app, 'Gateway Station');
    await expect(toast(app, 'Deleted Gateway Station')).toBeVisible();
    expect(await state(app, 'focus')).toBe('earth');
    if (chooses === 'Inner system') {
      await app.locator('#view-menu-btn').click();
      await app.locator('#view-menu [data-view="inner"]').click();
    } else if (chooses === 'a pan by hand') {
      const box = await app.locator('#canvas-host').boundingBox();
      await app.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await app.mouse.down({ button: 'right' });
      await app.mouse.move(box.x + box.width / 2 + 160, box.y + box.height / 2 + 60, { steps: 6 });
      await app.mouse.up({ button: 'right' });
    }
    await cameraAtRest(app);
    const before = await cameraInSpace(app);
    await keys(app, 'Control+z');
    expect((await state(app, 'objects')).map((o) => o.name)).toEqual(['Gateway Station', 'Bystander']);
    await cameraAtRest(app);
    const after = await cameraInSpace(app);
    if (chooses === 'nothing') expect(after.focus, 'followed again').toBe('S');
    else {
      expect(after.focus, `after ${chooses} the view is left alone`).toBe(before.focus);
      expect(gapKm(before.at, after.at), 'and the camera has not moved').toBeLessThan(1);
    }
  }
});

test('A3: twelve ships that each call three times at the one before, deleted one after the other: every delete is quick and saved, and the story stays small', async ({ app }) => {
  // 11.5 million characters at the ninth delete, "NOT saved", and the page fell over at the tenth.
  const objects = JSON.parse(readFileSync(new URL('../fixtures/calling-ships.json', import.meta.url), 'utf8'));
  await setStory(app, objects, { jd: objects[1].motion.stops[0].departJd, detail: 'simple' });
  await expect.poll(async () => (await stored(app)).objects?.length, { timeout: 8000 }).toBe(12);
  const began = JSON.stringify(await stored(app)).length;
  for (let k = 0; k < 10; k++) {
    const name = `Ship ${String.fromCharCode(65 + k)}`;
    const t0 = Date.now();
    await delFromList(app, name);
    await expect(app.locator('.toast', { hasText: `Deleted ${name}` })).toBeVisible();
    const took = Date.now() - t0;
    expect(took, `deleting ${name} took ${took} ms`).toBeLessThan(6000);
    await app.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  }
  expect(await problems(app)).toEqual([]);
  await expect.poll(async () => (await stored(app)).objects?.length, { timeout: 8000 }).toBe(2);
  const doc = await stored(app);
  const size = JSON.stringify(doc).length;
  expect(size, `the saved story is ${size} characters (it began at ${began})`).toBeLessThan(1.5 * began);
  expect(Object.keys(doc.kept ?? {}).length, 'ten courses are kept, each once').toBe(10);
  await reloadApp(app);
  expect((await state(app, 'objects')).map((o) => o.name)).toEqual(['Ship K', 'Ship L']);
  expect(await problems(app)).toEqual([]);
  await expect(app.locator('dialog.set-aside-dialog')).toHaveCount(0);
});

test('A4: the form of a ship whose trip has lost a stop opens on that stop, does not offer an empty "Starting location", asks before a trip is replaced, and drops its warning when cured', async ({ app }) => {
  await app.setViewportSize({ width: 1536, height: 730 }); // his window
  const trip = { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [
    { ref: 'earth', arriveJd: null, departJd: T + 1 }, { ref: 'venus', arriveJd: T + 4, departJd: T + 20, leg: leg() },
    { ref: 'id-zz91-gate', arriveJd: T + 30, departJd: T + 60, leg: leg() }, { ref: 'mars', arriveJd: T + 70, departJd: null, leg: leg() }] };
  await setStory(app, [ship('h', 'Homebound', trip)], { jd: T, detail: 'simple' });
  await app.locator('dialog.set-aside-dialog [data-a="close"]').click();
  await row(app, 'Homebound').hover();
  await row(app, 'Homebound').locator('[data-edit]').click();
  const form = app.locator('dialog.modal');
  await expect(form.locator('[data-f="aside-why"]')).toContainText('The part to change is marked below.');
  // the marked stop is in view (it lay below the fold, at y 682 to 740 of 730)
  const mark = form.locator('[data-f="lost-stop"]');
  await expect(mark).toBeVisible();
  const inView = await mark.evaluate((el) => { const r = el.getBoundingClientRect(), b = el.closest('.modal-body').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, bodyTop: b.top, bodyBottom: b.bottom, win: window.innerHeight }; });
  expect(inView.top, JSON.stringify(inView)).toBeGreaterThanOrEqual(inView.bodyTop);
  expect(inView.bottom, JSON.stringify(inView)).toBeLessThanOrEqual(Math.min(inView.bodyBottom, inView.win));
  // no empty "Starting location" list: the field says the trip in words
  await expect(form.locator('[data-f="locrow"]')).toBeHidden();
  await expect(form.locator('[data-f="loclabel"]')).toHaveText('Where it is');
  await expect(form.locator('[data-f="triptext"]')).toHaveText('On a trip: Earth → Venus → something no longer in the story → Mars.');
  // replacing the trip by a place is possible, and asks first, in words
  await form.locator('[data-f="replacetrip"]').click();
  await expect(form.locator('[data-f="locrow"]')).toBeVisible();
  await form.locator('[data-f="loc"] select').selectOption('mars');
  await expect(form.locator('[data-a="save"]')).toBeEnabled();
  await form.locator('[data-a="save"]').click();
  const ask = app.locator('dialog.modal', { hasText: 'Replace the trip?' });
  await expect(ask).toContainText('Homebound has a trip: Earth → Venus → something no longer in the story → Mars.');
  await expect(ask).toContainText('The trip goes, with all its stops and dates.');
  await ask.locator('[data-a="cancel"]').click();
  expect((await objectByName(app, 'Homebound')).motion.kind, 'nothing was saved').toBe('route');
  await expect(form.locator('h2').first()).toHaveText('Edit — Homebound');
  await form.locator('[data-a="cancel"]').first().click();
  // the cure: choose another place for the stop; the warning goes, and the trip is kept
  await row(app, 'Homebound').hover();
  await row(app, 'Homebound').locator('[data-edit]').click();
  await expect(form.locator('[data-f="aside-why"]')).toBeVisible();
  await form.locator('table.stops tbody tr').nth(2).locator('[data-f="ref"] select').selectOption('ceres');
  await expect(form.locator('[data-a="save"]')).toBeEnabled({ timeout: 30000 });
  await expect(form.locator('[data-f="aside-why"]')).toBeHidden();
  await expect(form.locator('[data-f="aside-cured"]')).toBeVisible();
  await form.locator('[data-a="save"]').click();
  await expect(toast(app, 'Saved Homebound')).toBeVisible();
  const saved = (await objectByName(app, 'Homebound')).motion;
  expect([saved.kind, saved.stops.length, saved.stops[2].ref]).toEqual(['route', 4, 'ceres']);
  expect(await problems(app)).toEqual([]);
});

test('A5: the Undo button on a line is not offered while a form is open or an event is being edited', async ({ app }) => {
  // The line is shown inside the open dialog. Its button brought a deleted station back behind an open form, which
  // then saved the ship as it had read it; in the events list it threw away what was being typed.
  await setStory(app, [station('D', 'Dock', orbit('earth', 42164)), ship('a', 'Ardent', docked('D'))], { jd: T, detail: 'simple' });
  await delFromList(app, 'Dock');
  const line = app.locator('.toast', { hasText: 'Deleted Dock' });
  await expect(line.locator('.toast-action')).toBeVisible();
  const rewritten = (await objectByName(app, 'Ardent')).motion;
  expect(rewritten.kind, 'Ardent has taken over the dock\'s orbit').toBe('orbit');
  await row(app, 'Ardent').hover();
  await row(app, 'Ardent').locator('[data-edit]').click();
  const form = app.locator('dialog.modal');
  await form.locator('[data-k="name"]').fill('Ardent II');
  await expect(line.locator('.toast-action')).toBeHidden();
  expect(await lineNow(line), 'the words are still there, the button is not').toEqual({ onScreen: true, button: false });
  // (even a click made by a script on the hidden button does nothing)
  await line.locator('.toast-action').evaluate((el) => el.click());
  expect((await state(app, 'objects')).map((o) => o.name)).toEqual(['Ardent']);
  await form.locator('[data-a="save"]').click();
  await expect(toast(app, 'Saved Ardent II')).toBeVisible();
  expect((await objectByName(app, 'Ardent II')).motion, 'saved as it was after the delete').toEqual(rewritten);
  expect(await problems(app)).toEqual([]);

  // the events list: delete Gamma, edit Beta, type: the line's button is gone, and the typing stays
  await app.evaluate((T) => { window.__ssm.store.set({ events: [
    { id: 'e1', jd: T + 1, title: 'Alpha', notes: '', color: '#ffcc66' }, { id: 'e2', jd: T + 2, title: 'Beta', notes: '', color: '#ff8a3d' }, { id: 'e3', jd: T + 3, title: 'Gamma', notes: '', color: '#ffcc66' }] }); window.__ssm.history.clear(); }, T);
  await app.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  await openTimeline(app);
  await app.locator('#timeline [data-a="list"]').click();
  const list = app.locator('dialog.modal');
  await list.locator('tr', { hasText: 'Gamma' }).locator('[data-a="del"]').click();
  const gone = app.locator('.toast', { hasText: 'Deleted the event “Gamma”' });
  await expect(gone.locator('.toast-action')).toBeVisible();
  await list.locator('tr', { hasText: 'Beta' }).locator('[data-a="edit"]').click();
  await list.locator('tr.editing [data-e="title"]').fill('Beta, rewritten');
  await expect(gone.locator('.toast-action')).toBeHidden();
  await gone.locator('.toast-action').evaluate((el) => el.click());
  await expect(list.locator('tr.editing [data-e="title"]')).toHaveValue('Beta, rewritten');
  expect((await state(app, 'events')).map((e) => e.title)).toEqual(['Alpha', 'Beta']);
});

test('A6: a chase given a moment after the quarry has passed is flown: neither ship is set aside', async ({ app }) => {
  // 14 March 2026: Alder (0.05 g) at Earth, Birch (1 g) at the Moon. Alder intercepts Birch; 0.01 days after it has
  // passed, Birch intercepts Alder. It said "Course set", then "2 objects are set aside".
  const D = 2461113.5;
  await setStory(app, [ship('A', 'Alder', docked('earth'), { drive: { kind: 'torch', accelG: 0.05 } }), ship('B', 'Birch', docked('moon'), { drive: { kind: 'torch', accelG: 1 } })], { jd: D, detail: 'simple' });
  await row(app, 'Alder').click();
  await keys(app, 't');
  await row(app, 'Birch').click();
  await expect(app.locator('.toast', { hasText: 'Course set' })).toBeVisible();
  const passes = (await objectByName(app, 'Alder')).motion.stops.at(-1).arriveJd;
  await app.evaluate((jd) => window.__ssm.store.set({ jd }), passes + 0.01);
  await app.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  await row(app, 'Birch').click();
  await keys(app, 't');
  await row(app, 'Alder').click();
  await expect(app.locator('.toast', { hasText: 'Course set' })).toBeVisible();
  expect((await objectByName(app, 'Birch')).motion.kind).toBe('route');
  // the trips are worked out in full in the background: still nothing is set aside
  await app.waitForTimeout(4000);
  expect(await problems(app)).toEqual([]);
  await expect(app.locator('dialog.set-aside-dialog')).toHaveCount(0);
  // and not after the story is opened again, when every trip is worked out anew with the chase in the story (the
  // trip of the ship that was passed then came out as another one, 27 hours longer, and both were set aside)
  const before = (await state(app, 'objects')).map((o) => o.motion.stops.at(-1).arriveJd);
  await reloadApp(app);
  await app.waitForTimeout(5000);
  expect(await problems(app)).toEqual([]);
  await expect(app.locator('dialog.set-aside-dialog')).toHaveCount(0);
  expect((await state(app, 'objects')).map((o) => o.motion.stops.at(-1).arriveJd)).toEqual(before);
  const flown = await app.evaluate(() => { const { store, api } = window.__ssm, s = store.get(); return s.objects.map((o) => api.legArrival(api.legData(o, 0, s.ctx))); });
  expect(Math.abs(flown[0] - before[0]) * 1440, 'Alder passes Birch at the minute the story says').toBeLessThan(0.01);
});

test('B1, B2, B3, B6: the events list answers Ctrl+Z from anywhere; a line goes when its change is undone; Ctrl+Z outside a box leaves an edit alone; undo says where', async ({ app }) => {
  await setStory(app, [station('S', 'Beacon', orbit('earth', 42164)), ship('a', 'Ardent', orbit('mars', 9000))], { jd: T });
  await app.evaluate((T) => { window.__ssm.store.set({ events: [
    { id: 'e1', jd: T + 1, title: 'Alpha', notes: 'first', color: '#ffcc66' }, { id: 'e2', jd: T + 2, title: 'Beta', notes: 'second', color: '#ff8a3d' }] }); window.__ssm.history.clear(); }, T);
  // B2: delete Beacon, rename the story, then undo both: the line "Deleted Beacon" is no longer true, and goes
  await delFromList(app, 'Beacon');
  const line = app.locator('.toast', { hasText: 'Deleted Beacon' });
  await expect(line).toHaveClass(/\bshow\b/);
  await app.evaluate(() => window.__ssm.store.set({ scenarioName: 'Renamed meanwhile' }));
  expect(await lineNow(line)).toEqual({ onScreen: true, button: false });
  await keys(app, 'Control+z');
  await keys(app, 'Control+z');
  // B6: where the thing is
  await expect(app.locator('.toast', { hasText: 'Undone: delete Beacon' })).toContainText('Undone: delete Beacon · in orbit around Earth');
  expect(await line.evaluateAll((els) => els.filter((el) => el.classList.contains('show')).length), 'the line has gone with its change').toBe(0);
  await app.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));

  // B1: in the events list, after a click on a bin the keyboard is on the page itself: Ctrl+Z still answers
  await openTimeline(app);
  await app.locator('#timeline [data-a="list"]').click();
  const list = app.locator('dialog.modal');
  await list.locator('tr', { hasText: 'Beta' }).locator('[data-a="del"]').click();
  await app.keyboard.press('Control+z'); // (the bin that was clicked is gone: the keyboard is on the page)
  await expect(list.locator('tr', { hasText: 'Beta' })).toHaveCount(1);
  await app.keyboard.press('Control+z'); // nothing more of this list's own
  await expect(toast(app, 'Nothing more to undo in this list. Close it to undo other changes.')).toBeVisible();
  expect((await state(app, 'objects')).map((o) => o.name), 'and nothing behind the list was touched').toEqual(['Beacon', 'Ardent']);

  // B3: an event is being edited; Ctrl+Z pressed outside its boxes does nothing at all
  await list.locator('tr', { hasText: 'Alpha' }).locator('[data-a="edit"]').click();
  await list.locator('tr.editing [data-e="title"]').fill('Alpha, rewritten');
  await list.locator('tr.editing [data-e="notes"]').fill('A whole paragraph of new notes.');
  await list.locator('h2').click();
  await app.keyboard.press('Control+z');
  await expect(list.locator('tr.editing [data-e="title"]')).toHaveValue('Alpha, rewritten');
  await expect(list.locator('tr.editing [data-e="notes"]')).toHaveValue('A whole paragraph of new notes.');
  // in a box it takes back the last typing there, as in any text box
  await list.locator('tr.editing [data-e="notes"]').pressSequentially(' More.');
  await app.keyboard.press('Control+z');
  expect(await list.locator('tr.editing [data-e="notes"]').inputValue()).not.toBe('A whole paragraph of new notes. More.');
  await list.locator('tr.editing [data-a="cancel"]').click();
  // B6: an event far from the part of the timeline on screen: undo says its date
  await list.locator('[data-a="add"]').click();
  await list.locator('tr.editing [data-e="date"]').fill('2187-06-01 12:00');
  await list.locator('tr.editing [data-e="title"]').fill('Far bell');
  await list.locator('tr.editing [data-a="save"]').click();
  await list.locator('[data-a="close"]').click();
  await app.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  await keys(app, 'Control+z');
  await expect(app.locator('.toast', { hasText: 'Undone: add event “Far bell”' })).toContainText('· dated 2187-06-01 12:00');
});

test('B4: the place of a deleted thing is named the same way everywhere, in words a person would say', async ({ app }) => {
  const st = station('S', 'Gateway Station', orbit('earth', 42164));
  const parked = ship('p', 'Parker', { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [{ ref: 'mars', arriveJd: null, departJd: T - 20 }, { ref: 'S', arriveJd: T - 12, departJd: null, leg: leg() }] });
  const escort = ship('e', 'Escort', orbit('S', 500));
  await setStory(app, [st, parked, escort], { jd: T, detail: 'simple' });
  await delFromList(app, 'Gateway Station');
  await row(app, 'Parker').click();
  await expect(app.locator('#inspector [data-f="status"]')).toContainText('Parked where Gateway Station was');
  await row(app, 'Escort').click();
  await expect(app.locator('#inspector [data-f="status"]')).toContainText('Keeping its distance from where Gateway Station was');
  const words = await app.evaluate(() => document.body.innerText);
  expect(words).not.toMatch(/at where|with where|around where/);
});

test('B5: the warning that a path passes through the Sun is there with the panel, and the notes box keeps its place', async ({ app }) => {
  const zephyr = { ...base, id: 'z', name: 'Zephyr', type: 'ship', drive: { kind: 'torch', accelG: 0.002 }, motion: { kind: 'route', profile: 'thrust', accelG: 0.002, stops: [
    { ref: 'earth', arriveJd: null, departJd: 2519917.5 }, { ref: 'uranus', arriveJd: 2520276.102322861, departJd: null, leg: leg('rendezvous', 0.002) }] } };
  await setStory(app, [zephyr, ship('p', 'Plain', orbit('mars', 9000))], { jd: 2519937.5, detail: 'simple' });
  // (the trip is worked out in the background, and its path is looked at in a quiet moment after that)
  await app.waitForTimeout(6000);
  const first = await app.evaluate(async () => {
    document.querySelector('#object-list .row.custom[data-id="z"]').click();
    const look = () => ({ warning: !!document.querySelector('#inspector [data-f="passes-through"]'), notes: document.querySelector('#inspector textarea[data-notes]')?.getBoundingClientRect().top ?? null });
    const now = look();
    await new Promise((r) => setTimeout(r, 400));
    return { now, later: look() };
  });
  expect(first.now.warning, 'the warning is there at once').toBe(true);
  expect(first.now.notes).not.toBeNull();
  expect(Math.abs(first.later.notes - first.now.notes), 'the notes box has not moved').toBeLessThan(1);
});

test('B7: a list of dependants too long for the window says that it goes on', async ({ app }) => {
  await app.setViewportSize({ width: 1100, height: 600 });
  const many = Array.from({ length: 23 }, (_, k) => ship(`s${k}`, `Tender ${k + 1}`, docked('S')));
  await setStory(app, [station('S', 'Gateway Station', orbit('earth', 42164)), ...many], { jd: T, detail: 'simple' });
  await row(app, 'Gateway Station').hover();
  await row(app, 'Gateway Station').locator('[data-del]').click();
  const ask = app.locator('dialog.modal');
  await expect(ask).toContainText('23 other things depend on Gateway Station');
  await expect(ask.locator('[data-f="more"]')).toHaveText('The list is longer than fits here: scroll it to read all 23.');
  const fits = await ask.locator('[data-f="more"]').evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; });
  expect(fits, 'that line itself is in view').toBe(true);
  await ask.locator('[data-a="cancel"]').click();
});

test('C2: while a place is being chosen on the map for a form, the story behind it is not changed; Esc or a click brings the form back as it was', async ({ app }) => {
  await setStory(app, [station('S', 'Gateway Station', orbit('ceres', 4000)), ship('a', 'Ardent', docked('S')), ship('t', 'Tender', docked('a')), station('q', 'Quay', orbit('mars', 9000))], { jd: T, detail: 'simple' });
  await app.evaluate(() => window.__ssm.store.set({ scenarioName: 'Before' }));
  await row(app, 'Tender').hover();
  await row(app, 'Tender').locator('[data-edit]').click();
  const form = app.locator('dialog.modal');
  await form.locator('textarea[data-k="notes"]').fill('typed notes');
  await form.locator('[data-f="mapbtn"]').click();
  await expect(app.locator('#command-bar')).toContainText('Place');
  // deleting the ship itself, and Ctrl+Z, wait until the place is chosen
  await row(app, 'Tender').hover();
  await row(app, 'Tender').locator('[data-del]').click();
  await expect(toast(app, 'Finish choosing the place first (Esc cancels); then delete.')).toBeVisible();
  expect((await state(app, 'objects')).map((o) => o.name)).toContain('Tender');
  await keys(app, 'Control+z');
  await expect(toast(app, 'Finish choosing the place first (Esc cancels); then undo.')).toBeVisible();
  expect(await state(app, 'scenarioName')).toBe('Before');
  await expect(app.locator('#btn-undo')).toBeDisabled();
  // Esc: the form is back, with what was typed
  await keys(app, 'Escape');
  await expect(form.locator('h2')).toHaveText('Edit — Tender');
  await expect(form.locator('textarea[data-k="notes"]')).toHaveValue('typed notes');
  // again, and this time a place is clicked: the same form, with the place
  await form.locator('[data-f="mapbtn"]').click();
  await app.locator('#object-list .row[data-id="mars"]').click();
  await expect(form.locator('h2')).toHaveText('Edit — Tender');
  await expect(form.locator('textarea[data-k="notes"]')).toHaveValue('typed notes');
  expect(await form.locator('[data-f="loc"] select').inputValue()).toBe('mars');
  await form.locator('[data-a="save"]').click();
  await expect(toast(app, 'Saved Tender')).toBeVisible();
  const saved = await objectByName(app, 'Tender');
  expect([saved.id, saved.notes, saved.motion.parent]).toEqual(['t', 'typed notes', 'mars']);
  expect((await state(app, 'objects')).length).toBe(4);
});

test('C3: an object whose saved figures cannot be read is set aside, and the list says why', async ({ app }) => {
  await setStory(app, [ship('o', 'Odd', { ...orbit('earth', 7000), aKm: 0 }), ship('g', 'Good', orbit('mars', 9000))], { jd: T, detail: 'simple' });
  const said = app.locator('dialog.set-aside-dialog');
  await expect(said).toContainText('Odd');
  await expect(said).toContainText('a figure that cannot be read (the size of its orbit)');
  expect((await problems(app)).length).toBe(1);
});
