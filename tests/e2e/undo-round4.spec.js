// What the two hostile reviews of undo and safe deleting found (2026-12-23), clicked through in the browser: each
// test here fails on the build that was reviewed (commit e34e6c6). The arithmetic behind them is pinned in
// tests/numeric (delete-rule, set-aside, history, trip-table, undo-random).
import { test, expect, state, objectByName, toast, cameraAtRest } from './helpers.js';

const T = 2461396.5; // 2026-12-22 00:00 UTC
const AU_KM = 149597870.7;
const base = { color: '#ff8a3d', notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true };
const orbit = (parent, aKm) => ({ kind: 'orbit', parent, aKm, e: 0, iDeg: 0, omDeg: 0, wDeg: 0, m0Deg: 0, epochJd: T });
const ship = (id, name, motion, extra = {}) => ({ ...base, id, name, type: 'ship', drive: { kind: 'torch', accelG: 0.3 }, motion, ...extra });
const station = (id, name, motion) => ({ ...base, id, name, type: 'station', motion });
const docked = (parent) => ({ kind: 'colocated', parent, label: 'Docked' });

const sizes = (page) => page.evaluate(() => window.__ssm.history.size());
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
const row = (page, name) => page.locator('#object-list .row.custom', { hasText: name }).first();
/** Where an object is at a date (AU), and where the camera is in space (AU), as the page works them out. */
const placeOf = (page, id, jd) => page.evaluate(({ id, jd }) => { const { store, api } = window.__ssm; return api.positionOf(id, jd, store.get().ctx); }, { id, jd });
const cameraInSpace = (page) => page.evaluate(() => {
  const { store, api, app } = window.__ssm, s = store.get();
  const F = api.positionOf(s.focus, s.jd, s.ctx) ?? [0, 0, 0];
  const p = app.view.camera.position, t = app.view.controls.target;
  return { focus: s.focus, at: [F[0] + p.x, F[1] + p.y, F[2] + p.z], looksAt: [F[0] + t.x, F[1] + t.y, F[2] + t.z], distance: Math.hypot(p.x - t.x, p.y - t.y, p.z - t.z) };
});
/**
 * A line at the bottom of the view, looked at in one go: is it still on screen, and has it its button? (Waiting for
 * "no button" would also be satisfied by the line running out its nine seconds, button and all.)
 */
const lineNow = (locator) => locator.evaluate((el) => ({ onScreen: el.isConnected && el.classList.contains('show'), button: !!el.querySelector('.toast-action') }));
const gapKm = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * AU_KM;
/** Is this element what is on top at its own middle (nothing is drawn over it)? */
const onTop = (locator) => locator.evaluate((el) => {
  // (a line without a button lets clicks through, so for this look it is made to answer the pointer for a moment)
  const was = el.style.pointerEvents;
  el.style.pointerEvents = 'auto';
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  el.style.pointerEvents = was;
  return !!hit && (hit === el || el.contains(hit));
});

test('R5-1: deleting a ship that is merely parked moves nothing that stays with it', async ({ app }) => {
  // Bulldog flew to Mars long ago and is parked there; Lancer flies to Bulldog, stays 200 days and goes on to Earth.
  const trip = (stops) => ({ kind: 'route', profile: 'thrust', accelG: 0.3, stops });
  const leg = { profile: 'thrust', mode: 'rendezvous', accelG: 0.3 };
  await setStory(app, [
    ship('b', 'Bulldog', trip([{ ref: 'earth', arriveJd: null, departJd: T - 400 }, { ref: 'mars', arriveJd: T - 396, departJd: null, leg }])),
    ship('l', 'Lancer', docked('earth')),
  ], { jd: T - 20 });
  // Lancer's course is set by the tool itself: to Bulldog with G
  await row(app, 'Lancer').click();
  await keys(app, 'g');
  await row(app, 'Bulldog').click();
  await expect(app.locator('.toast.has-action', { hasText: 'Course set' })).toBeVisible();
  const arrive = (await objectByName(app, 'Lancer')).motion.stops.at(-1).arriveJd;
  const dates = [arrive - 2, arrive - 0.01, arrive + 0.01, arrive + 1, arrive + 60, arrive + 200, arrive + 900];
  await app.evaluate((jd) => window.__ssm.store.set({ jd }), arrive + 30); // during the stay
  const before = [];
  for (const t of dates) before.push(await placeOf(app, 'l', t));
  await row(app, 'Bulldog').hover();
  await row(app, 'Bulldog').locator('[data-del]').click();
  const dialog = app.locator('dialog.modal');
  await expect(dialog).toContainText('Only Bulldog goes; nothing else moves:');
  await expect(dialog.locator('.delete-deps li')).toHaveText(['Lancer has a trip that ends at it: the trip keeps its dates and uses the place where Bulldog would have been.']);
  await dialog.locator('[data-a="ok"]').click();
  await expect(toast(app, 'Deleted Bulldog')).toBeVisible();
  for (const [k, t] of dates.entries()) {
    const km = gapKm(before[k], await placeOf(app, 'l', t));
    expect(km, `Lancer has not moved at date ${k} (it was 54 to 81 million km off)`).toBeLessThan(1e-3);
  }
  await expect(app.locator('#object-list .row.custom', { hasText: 'Lancer' })).toBeVisible();
  expect(await app.evaluate(() => window.__ssm.store.get().ctx.problems.size)).toBe(0);
});

test('R5-2: a trip to where a deleted station was is solved again when it is edited, like any other trip', async ({ app }) => {
  await setStory(app, [station('gw', 'Gateway', orbit('mars', 20000)), ship('w', 'Wren', docked('earth'))], { jd: T });
  await row(app, 'Wren').click();
  await keys(app, 'g');
  await row(app, 'Gateway').click();
  await expect(app.locator('.toast.has-action', { hasText: 'Course set' })).toBeVisible();
  const first = (await objectByName(app, 'Wren')).motion.stops;
  const duration = first[1].arriveJd - first[0].departJd;
  await row(app, 'Gateway').hover();
  await row(app, 'Gateway').locator('[data-del]').click();
  await app.locator('dialog.modal [data-a="ok"]').click();
  await expect(toast(app, 'Deleted Gateway')).toBeVisible();

  // edit Wren: leave three days later
  await row(app, 'Wren').hover();
  await row(app, 'Wren').locator('[data-edit]').click();
  const form = app.locator('dialog.modal');
  await expect(form.locator('table.stops tbody tr').nth(1)).toContainText('Where Gateway was');
  await expect(form.locator('table.stops tbody tr').nth(1)).toContainText('solved from the drive');
  const depart = form.locator('table.stops tbody tr').nth(0).locator('[data-s="departStr"]');
  await depart.fill('2026-12-25 00:00');
  await expect(form.locator('[data-a="save"]')).toBeEnabled();
  await form.locator('[data-a="save"]').click();
  await expect(toast(app, 'Saved Wren')).toBeVisible();

  const stops = (await objectByName(app, 'Wren')).motion.stops;
  expect(stops[0].departJd).toBeCloseTo(T + 3, 6);
  expect(stops[1]).toMatchObject({ ref: null, kind: 'hold', was: 'Gateway' });
  // the saved arrival is the departure plus the trip, not the old date beside a new duration
  expect(Math.abs((stops[1].arriveJd - stops[0].departJd) - duration), 'the trip takes as long as before, three days later').toBeLessThan(0.25);
  expect(stops[1].arriveJd).toBeGreaterThan(first[1].arriveJd + 2);
  // the saved date, the leg as it is worked out, and the picture agree: no jump at the saved arrival
  const solved = await app.evaluate(() => { const { store, api } = window.__ssm, s = store.get(); const o = s.objects.find((x) => x.name === 'Wren'); return api.legArrival(api.legData(o, 0, s.ctx)); });
  expect(Math.abs(solved - stops[1].arriveJd) * 1440, 'saved arrival and worked-out arrival, in minutes').toBeLessThan(30);
  const a = await placeOf(app, 'w', stops[1].arriveJd - 0.01), b = await placeOf(app, 'w', stops[1].arriveJd + 0.01);
  expect(gapKm(a, b), 'the ship does not jump when the saved arrival date comes (it jumped 81 million km)').toBeLessThan(200000);
  // moving the departure far later is no longer refused
  await row(app, 'Wren').hover();
  await row(app, 'Wren').locator('[data-edit]').click();
  await form.locator('table.stops tbody tr').nth(0).locator('[data-s="departStr"]').fill('2027-02-01 00:00');
  await expect(form.locator('[data-f="summary"] .msg.err')).toHaveCount(0);
  await expect(form.locator('[data-a="save"]')).toBeEnabled();
  await form.locator('[data-a="cancel"]').click();
});

test('R5-3: the Undo button on a line works only while its step is the latest; nothing is written back to a deleted station', async ({ app }) => {
  await setStory(app, [station('S', 'Gateway Station', orbit('earth', 42164)), ship('a', 'Ardent', docked('S')), ship('t', 'Tender', docked('a'))], { jd: T });
  await row(app, 'Ardent').click();
  await keys(app, 'g');
  await app.locator('#object-list .row[data-id="mars"]').click();
  const course = app.locator('.toast', { hasText: 'Course set' });
  await expect(course.locator('.toast-action')).toBeVisible();
  // within the life of that line, delete the station
  await row(app, 'Gateway Station').hover();
  await row(app, 'Gateway Station').locator('[data-del]').click();
  // (with the keyboard: the pointer stays on the list. A line with a button stays while the pointer is on it and goes
  // two seconds after the pointer leaves, and the Delete button of the question is just where the line appears.)
  await app.locator('dialog.modal [data-a="ok"]').press('Enter');
  const deleted = app.locator('.toast', { hasText: 'Deleted Gateway Station' });
  await expect(deleted.locator('.toast-action')).toBeVisible();
  // the older line is still there and has lost its button: it never offers what it cannot do
  expect(await lineNow(course)).toEqual({ onScreen: true, button: false });
  expect(JSON.stringify(await state(app, 'objects'))).not.toContain('"parent":"S"');
  expect(await app.evaluate(() => window.__ssm.store.get().ctx.problems.size)).toBe(0);
  // a third change: now the delete's line has no button either
  await app.evaluate(() => window.__ssm.store.set({ scenarioName: 'Renamed meanwhile' }));
  expect(await lineNow(deleted)).toEqual({ onScreen: true, button: false });
  // Ctrl+Z is the way, in order: the name, the delete, the course
  await keys(app, 'Control+z');
  await keys(app, 'Control+z');
  expect((await state(app, 'objects')).map((o) => o.name)).toContain('Gateway Station');
  await keys(app, 'Control+z');
  expect((await objectByName(app, 'Ardent')).motion).toEqual(docked('S'));
  expect(await app.evaluate(() => window.__ssm.store.get().ctx.problems.size)).toBe(0);
  expect(await sizes(app)).toEqual({ undo: 0, redo: 3 });
});

test('R5-7 and F4: in the events list, lines can be read, Ctrl+Z takes back only what was done there, and typing is never thrown away', async ({ app }) => {
  await setStory(app, [station('S', 'Beacon', orbit('earth', 42164)), ship('a', 'Ardent', orbit('mars', 9000))], { jd: T });
  await app.evaluate((T) => window.__ssm.store.set({ events: [
    { id: 'e1', jd: T + 1, title: 'Alpha', notes: 'first', color: '#ffcc66' }, { id: 'e2', jd: T + 2, title: 'Beta', notes: 'second', color: '#ff8a3d' }] }), T);
  await app.evaluate(() => window.__ssm.history.clear());
  // a change behind the list: delete an object first
  await row(app, 'Beacon').hover();
  await row(app, 'Beacon').locator('[data-del]').click();
  await app.locator('dialog.modal [data-a="ok"]').click();
  await expect(toast(app, 'Deleted Beacon')).toBeVisible();
  await app.locator('#timeline [data-a="list"]').click();
  const list = app.locator('dialog.modal');
  await expect(list.locator('h2')).toHaveText('Story events');
  // Ctrl+Z in the list does not reach behind it
  await list.locator('h2').click();
  await app.keyboard.press('Control+z');
  await expect(toast(app, 'Nothing more to undo in this list. Close it to undo other changes.')).toBeVisible();
  expect((await state(app, 'objects')).map((o) => o.name)).toEqual(['Ardent']);
  // that line is drawn inside the dialog, on top, where it can be read
  const line = toast(app, 'Nothing more to undo in this list');
  expect(await line.evaluate((el) => !!el.closest('dialog'))).toBe(true);
  expect(await onTop(line)).toBe(true);

  // delete Beta: its line is readable too and has an Undo button
  await list.locator('tr', { hasText: 'Beta' }).locator('[data-a="del"]').click();
  const gone = app.locator('.toast', { hasText: 'Deleted the event “Beta”' });
  await expect(gone.locator('.toast-action')).toBeVisible();
  expect(await onTop(gone)).toBe(true);
  // edit Alpha, type, click the heading, Ctrl+Z: the typing stays and Beta does not come back under it
  await list.locator('tr', { hasText: 'Alpha' }).locator('[data-a="edit"]').click();
  await list.locator('tr.editing [data-e="title"]').fill('Alpha, rewritten');
  await list.locator('tr.editing [data-e="notes"]').fill('A whole paragraph of new notes.');
  await list.locator('h2').click();
  await app.keyboard.press('Control+z');
  // The key belongs to the typing: the row is still open with what was typed, and nothing in the story moved. (The
  // browser's own undo may take back the last thing typed, the notes, as it does in any text box; its own redo
  // brings that back. Before, the list was redrawn from the story and all of it was gone for good.)
  await expect(list.locator('tr.editing')).toHaveCount(1);
  await expect(list.locator('tr.editing [data-e="title"]')).toHaveValue('Alpha, rewritten');
  expect(['A whole paragraph of new notes.', 'first']).toContain(await list.locator('tr.editing [data-e="notes"]').inputValue());
  await expect(list.locator('tr', { hasText: 'Beta' })).toHaveCount(0);
  expect((await state(app, 'events')).map((e) => e.title)).toEqual(['Alpha']);
  await list.locator('tr.editing [data-e="notes"]').fill('A whole paragraph of new notes.');
  await list.locator('tr.editing [data-a="save"]').click();
  await expect(list.locator('tr', { hasText: 'Alpha, rewritten' })).toHaveCount(1);
  // now nothing is being typed: Ctrl+Z takes back the edit, then the delete, both made in this list, and no more
  await list.locator('h2').click();
  await app.keyboard.press('Control+z');
  await expect(list.locator('tr', { hasText: 'Alpha, rewritten' })).toHaveCount(0);
  await app.keyboard.press('Control+z');
  await expect(list.locator('tr', { hasText: 'Beta' })).toHaveCount(1);
  await app.keyboard.press('Control+z');
  expect((await state(app, 'objects')).map((o) => o.name), 'the object deleted behind the list is not brought back from here').toEqual(['Ardent']);
  // ＋ Add event, a title, Save: one step
  const before = (await sizes(app)).undo;
  await list.locator('[data-a="add"]').click();
  await list.locator('tr.editing [data-e="title"]').fill('Landing');
  await list.locator('tr.editing [data-a="save"]').click();
  expect((await sizes(app)).undo).toBe(before + 1);
  await list.locator('[data-a="close"]').click();
  await expect(app.locator('#btn-undo')).toHaveAttribute('title', 'Undo: add event “Landing” (Ctrl+Z)');
  await keys(app, 'Control+z');
  expect((await state(app, 'events')).map((e) => e.title)).toEqual(['Alpha', 'Beta']);
  // with the list closed, Ctrl+Z reaches the object again
  await keys(app, 'Control+z');
  expect((await state(app, 'objects')).map((o) => o.name)).toEqual(['Beacon', 'Ardent']);
});

test('R5-9 and F5: an object that is set aside is not followed, not measured from or to, and its commands are greyed with the reason', async ({ app }) => {
  await setStory(app, [ship('m', 'Tender Rook', docked('id-zz91-gone')), station('g', 'Good', orbit('mars', 9000))], { jd: T, detail: 'simple' });
  await app.locator('dialog.set-aside-dialog [data-a="close"]').click();
  await row(app, 'Good').click();
  await cameraAtRest(app);
  const before = await cameraInSpace(app);
  // click the ⚠ object in the list, as Help advises
  await row(app, 'Tender Rook').click();
  expect(await state(app, 'selection')).toBe('m');
  expect(await state(app, 'focus'), 'the camera goes on following what it followed').toBe('g');
  await expect(app.locator('#follow-pill')).not.toContainText('Tender Rook');
  await expect(app.locator('#inspector')).not.toContainText('Camera follows');
  await cameraAtRest(app);
  const after = await cameraInSpace(app);
  expect(gapKm(before.at, after.at), 'the view has not moved (it flew into the Sun)').toBeLessThan(1);
  await expect(app.locator('#inspector')).toContainText('Set aside');
  // what cannot work on it is greyed, with the reason on hover; the drive and the form still work
  for (const cmd of ['goto', 'intercept', 'cut', 'course']) {
    await expect(app.locator(`#inspector [data-cmd="${cmd}"]`)).toBeDisabled();
    await expect(app.locator(`#inspector [data-cmd="${cmd}"]`)).toHaveAttribute('title', /Tender Rook is set aside: it has no place to leave from/);
    await expect(app.locator(`#command-bar [data-c="${cmd}"]`)).toBeDisabled();
  }
  await expect(app.locator('#inspector [data-cmd="drive"]')).toBeEnabled();
  await expect(app.locator('#inspector [data-act="edit"]')).toBeVisible();
  await expect(app.locator('#inspector [data-act="focus"]')).toHaveCount(0);
  await expect(app.locator('#inspector [data-act="measure"]')).toHaveCount(0);
  // the G key says why instead of asking for a destination
  await keys(app, 'g');
  await expect(app.locator('.toast-error')).toContainText('Tender Rook is set aside: it has no place to leave from');
  expect(await state(app, 'command')).toBeFalsy();
  // measuring to it from something sound is refused in words, and no line is drawn from the Sun
  await row(app, 'Good').click();
  await app.locator('#inspector [data-act="measure"]').click();
  await row(app, 'Tender Rook').click();
  await expect(app.locator('.toast-error', { hasText: 'has no place to measure to' })).toBeVisible();
  const m = await state(app, 'measure');
  expect(!m || !m.b).toBe(true);
});

test('F6: the form of an object that is set aside opens on what is wrong, shows nothing as chosen, and never an internal code', async ({ app }) => {
  const trip = { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [
    { ref: 'earth', arriveJd: null, departJd: T + 1 }, { ref: 'id-zz91-gate', arriveJd: T + 5, departJd: null, leg: { profile: 'thrust', mode: 'rendezvous', accelG: 0.3 } }] };
  await setStory(app, [
    { ...base, id: 'ob', name: 'Olympus Base', type: 'base', motion: { kind: 'colocated', parent: 'mars', label: 'Surface' } },
    ship('m', 'Tender Rook', docked('id-zz91-gone')), ship('c', 'Courier', trip)], { jd: T, detail: 'simple' });
  await app.locator('dialog.set-aside-dialog [data-a="close"]').click();
  // a ship that was docked at something that is gone
  await row(app, 'Tender Rook').hover();
  await row(app, 'Tender Rook').locator('[data-edit]').click();
  const form = app.locator('dialog.modal');
  await expect(form.locator('[data-f="aside-why"]')).toContainText('Set aside: this object was placed at something that is no longer in this story. Choose where it is.');
  await expect(form.locator('details.advanced')).toHaveAttribute('open', '');
  // nothing is shown as chosen (it showed Olympus Base, where the ship had never been)
  expect(await form.locator('[data-f="loc"] select').evaluate((el) => el.selectedIndex)).toBe(-1);
  await expect(form.locator('[data-f="locnote"]')).toHaveText('It was at something that is no longer in the story. Choose where it is now.');
  await expect(form.locator('[data-f="lost-place"]')).toHaveText('It was at something that is no longer in the story. Choose where it is now.');
  await expect(form.locator('[data-f="summary"] .msg.err')).toContainText('Choose where it is: it was at something that is no longer in the story.');
  await expect(form).not.toContainText('zz91');
  await expect(form.locator('[data-a="save"]')).toBeDisabled();
  // choosing a place puts it right
  await form.locator('[data-f="loc"] select').selectOption('earth');
  await expect(form.locator('[data-f="lost-place"]')).toHaveCount(0);
  await expect(form.locator('[data-a="save"]')).toBeEnabled();
  await form.locator('[data-a="save"]').click();
  expect(await app.evaluate(() => [...window.__ssm.store.get().ctx.problems.keys()])).toEqual(['c']);

  // a ship whose trip stops at something that is gone
  await row(app, 'Courier').hover();
  await row(app, 'Courier').locator('[data-edit]').click();
  await expect(form.locator('[data-f="aside-why"]')).toContainText('a stop of its trip is something that is no longer in this story');
  await expect(form.locator('details.advanced')).toHaveAttribute('open', '');
  const stop = form.locator('table.stops tbody tr').nth(1);
  await expect(stop.locator('[data-f="lost-stop"]')).toHaveText('This stop was something that is no longer in the story. Choose another place for it, or remove the stop.');
  expect(await stop.locator('[data-f="ref"] select').evaluate((el) => el.selectedIndex), 'not shown as "Fixed point (x, y, z)…"').toBe(-1);
  await expect(form.locator('[data-f="summary"] .msg.err').first()).toContainText('Stop 2: what this stop was at is no longer in the story.');
  await expect(form).not.toContainText('zz91');
  await expect(form).not.toContainText('unknown object');
  await stop.locator('[data-f="ref"] select').selectOption('mars');
  await expect(stop.locator('[data-f="lost-stop"]')).toHaveCount(0);
  await expect(form.locator('[data-a="save"]')).toBeEnabled();
  await form.locator('[data-a="save"]').click();
  expect(await app.evaluate(() => window.__ssm.store.get().ctx.problems.size)).toBe(0);
});

test('F6: after a delete that had no place to hand on, the form names what the stop was', async ({ app }) => {
  // Selfish is placed at itself (set aside); Caller's trip stops at it. Deleting Selfish leaves Caller's stop without a
  // place, under the name of what it was.
  const trip = { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [
    { ref: 'earth', arriveJd: null, departJd: T + 1 }, { ref: 'x', arriveJd: T + 5, departJd: T + 9, leg: { profile: 'thrust', mode: 'rendezvous', accelG: 0.3 } },
    { ref: 'mars', arriveJd: T + 14, departJd: null, leg: { profile: 'thrust', mode: 'rendezvous', accelG: 0.3 } }] };
  await setStory(app, [ship('x', 'Selfish', docked('x')), ship('c', 'Caller', trip)], { jd: T });
  await app.locator('dialog.set-aside-dialog [data-a="close"]').click();
  await row(app, 'Selfish').hover();
  await row(app, 'Selfish').locator('[data-del]').click();
  const q = app.locator('dialog.modal');
  await expect(q.locator('.delete-deps li')).toHaveText(['Caller has a trip that stops at it: Selfish has no place itself (it is set aside), so Caller will have none either and stays set aside until you edit it.']);
  await q.locator('[data-a="ok"]').click();
  expect(JSON.stringify(await state(app, 'objects'))).not.toContain('"ref":"x"');
  await row(app, 'Caller').hover();
  await row(app, 'Caller').locator('[data-edit]').click();
  const form = app.locator('dialog.modal');
  await expect(form.locator('table.stops tbody tr').nth(1).locator('[data-f="lost-stop"]')).toHaveText('This stop was Selfish, which is no longer in the story. Choose another place for it, or remove the stop.');
  await form.locator('[data-a="cancel"]').click();
});

test('F7: the message about what is set aside waits for another message to close, and then appears in full', async ({ app }) => {
  await app.locator('#timeline [data-a="list"]').click();
  const other = app.locator('dialog.modal', { hasText: 'Story events' });
  await expect(other).toBeVisible();
  await app.evaluate(({ o }) => window.__ssm.store.set({ objects: [...window.__ssm.store.get().objects, o] }), { o: ship('m', 'Tender Rook', docked('id-zz91-gone')) });
  await app.waitForTimeout(1200);
  await expect(app.locator('dialog.set-aside-dialog')).toHaveCount(0);
  await expect(app.locator('.toast', { hasText: 'Set aside' })).toHaveCount(0);
  await other.locator('[data-a="close"]').click();
  const msg = app.locator('dialog.set-aside-dialog');
  await expect(msg.locator('h2')).toHaveText('One object is set aside');
  // F13: the name is said once
  await expect(msg.locator('.set-aside-list li')).toHaveText(['Tender Rook: it was placed at something that is no longer in this story. Edit Tender Rook and choose where it is.']);
  await msg.locator('[data-a="close"]').click();
});

test('F8 and F9: Ctrl+Z works after a slider; Cancel is the default when things depend on what is deleted', async ({ app }) => {
  await setStory(app, [station('S', 'Gateway Station', orbit('earth', 42164)), ship('a', 'Ardent', docked('S')), ship('b', 'Bystander', orbit('mars', 9000))], { jd: T });
  // a change, then the marker-size slider, then Ctrl+Z with the keyboard still on the slider
  await app.evaluate(() => window.__ssm.store.set({ scenarioName: 'A new name' }));
  await app.locator('#marker-size').focus();
  await app.keyboard.press('ArrowRight');
  await app.keyboard.press('Control+z');
  await expect(app.locator('#scenario-name')).not.toHaveText('A new name');
  expect(await sizes(app)).toEqual({ undo: 0, redo: 1 });
  // deleting something others depend on: Enter does not delete
  await row(app, 'Gateway Station').hover();
  await row(app, 'Gateway Station').locator('[data-del]').click();
  const q = app.locator('dialog.modal');
  await expect(q.locator('.delete-deps li')).toHaveCount(1);
  await expect(q.locator('[data-a="cancel"]')).toBeFocused();
  await app.keyboard.press('Enter');
  await expect(q).toHaveCount(0);
  expect((await state(app, 'objects')).length).toBe(3);
  // nothing depends on the bystander: Delete is one key away, as before
  await row(app, 'Bystander').hover();
  await row(app, 'Bystander').locator('[data-del]').click();
  await expect(q.locator('[data-a="ok"]')).toBeFocused();
  await app.keyboard.press('Enter');
  expect((await state(app, 'objects')).map((o) => o.name)).toEqual(['Gateway Station', 'Ardent']);
});

test('F12: undo and redo never make the view jump; what was followed, selected and measured to comes back with the object', async ({ app }) => {
  await setStory(app, [station('S', 'Gateway Station', orbit('earth', 42164)), ship('b', 'Bystander', orbit('mars', 9000))], { jd: T });
  // add a ship with the form: the camera goes to it
  await app.locator('#btn-add').click();
  const form = app.locator('dialog.modal');
  await form.locator('[data-k="name"]').fill('Newcomer');
  await form.locator('[data-a="save"]').click();
  await expect(toast(app, 'Created Newcomer')).toBeVisible();
  const id = (await objectByName(app, 'Newcomer')).id;
  expect(await state(app, 'focus')).toBe(id);
  await cameraAtRest(app);
  const near = await cameraInSpace(app);
  // undo the adding: the ship goes, the camera stays where it is (it flew 3.5 AU out, round the Sun)
  await keys(app, 'Control+z');
  expect(await objectByName(app, 'Newcomer')).toBeNull();
  expect(await state(app, 'selection')).toBeNull();
  // (from where it is the camera follows the world the ship was at: A2 of the final review; it followed the Sun)
  expect(await state(app, 'focus')).toBe('earth');
  await cameraAtRest(app);
  const stayed = await cameraInSpace(app);
  expect(gapKm(near.at, stayed.at), 'the camera has not moved').toBeLessThan(1);
  expect(Math.abs(stayed.distance / near.distance - 1), 'nor has the zoom').toBeLessThan(1e-6);
  // redo: the ship is back, selected and followed again, and the view is where it was
  await keys(app, 'Control+y');
  expect(await state(app, 'selection')).toBe(id);
  expect(await state(app, 'focus')).toBe(id);
  await cameraAtRest(app);
  const again = await cameraInSpace(app);
  expect(gapKm(near.at, again.at)).toBeLessThan(1);

  // delete the station that is followed and measured to; undo: followed, selected and measured to again
  await row(app, 'Gateway Station').click();
  await app.evaluate(() => window.__ssm.store.set({ measure: { a: 'S', b: 'mars' } }));
  await cameraAtRest(app);
  const atStation = await cameraInSpace(app);
  await app.locator('#inspector [data-act="delete"]').click();
  await app.locator('dialog.modal [data-a="ok"]').click();
  await expect(toast(app, 'Deleted Gateway Station')).toBeVisible();
  expect(await state(app, 'focus')).toBe('earth');
  await cameraAtRest(app);
  const left = await cameraInSpace(app);
  expect(gapKm(atStation.at, left.at), 'after the delete the camera is where it was, not out at the Sun').toBeLessThan(1);
  await toast(app, 'Deleted Gateway Station').locator('.toast-action').click();
  expect(await state(app, 'selection')).toBe('S');
  expect(await state(app, 'focus')).toBe('S');
  expect(await state(app, 'measure')).toEqual({ a: 'S', b: 'mars' });
  await cameraAtRest(app);
  const back = await cameraInSpace(app);
  expect(gapKm(atStation.at, back.at)).toBeLessThan(1);
});

test('a path that passes through the Sun says so, in the inspector and in the route form; the dates stand', async ({ app }) => {
  // Zephyr: 0.002 g, Earth to Uranus, leaving 2187-03-14. Its path goes through the Sun (the tool treats the Sun as a
  // point), and always did; the arrival date is the one the build before gave.
  const zephyr = { ...base, id: 'z', name: 'Zephyr', type: 'ship', drive: { kind: 'torch', accelG: 0.002 }, motion: { kind: 'route', profile: 'thrust', accelG: 0.002, stops: [
    { ref: 'earth', arriveJd: null, departJd: 2519917.5 }, { ref: 'uranus', arriveJd: 2520276.102322861, departJd: null, leg: { profile: 'thrust', mode: 'rendezvous', accelG: 0.002 } }] } };
  const plain = ship('p', 'Plain', { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [
    { ref: 'earth', arriveJd: null, departJd: 2519917.5 }, { ref: 'mars', arriveJd: 2519921.7, departJd: null, leg: { profile: 'thrust', mode: 'rendezvous', accelG: 0.3 } }] });
  await setStory(app, [zephyr, plain], { jd: 2519937.5, detail: 'simple', selection: 'z' });
  const warn = app.locator('#inspector [data-f="passes-through"]');
  await expect(warn).toContainText('This path passes through the Sun.', { timeout: 30000 });
  await expect(app.locator('#inspector')).toContainText('2188-03-06'); // the arrival the build before gave (the first version of undo made it 2188-01-11)
  // the Full inspector says it with the leg
  await app.evaluate(() => window.__ssm.store.set({ detail: 'full' }));
  await expect(app.locator('#inspector [data-f="passes-through"]').first()).toContainText('This path passes through the Sun.');
  // both looks
  await app.evaluate(() => window.__ssm.store.set({ look: 'scenic' }));
  await expect(app.locator('#inspector [data-f="passes-through"]').first()).toBeVisible();
  await app.evaluate(() => window.__ssm.store.set({ look: 'chart' }));
  // the route form
  await app.locator('#inspector [data-act="edit"]').click();
  await expect(app.locator('dialog.modal .leg-notes [data-f="passes-through"]')).toContainText('This path passes through the Sun.');
  await app.locator('dialog.modal [data-a="cancel"]').click();
  // an ordinary trip says nothing of the kind
  await row(app, 'Plain').click();
  await expect(app.locator('#inspector')).toContainText('Mars');
  await expect(app.locator('#inspector [data-f="passes-through"]')).toHaveCount(0);
});
