// Undo and redo, deleting what other things depend on, and the stories that used to freeze the tool: clicked through
// in the browser, against the dev server and against the single file opened from disk.
import { test, expect, reloadApp, state, objectByName, toast } from './helpers.js';

const KEY = 'ssm.scenario.v1';
const T = 2461396.5; // 2026-12-22 00:00 UTC
const base = { color: '#ff8a3d', notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true };
const orbit = (parent, aKm) => ({ kind: 'orbit', parent, aKm, e: 0, iDeg: 0, omDeg: 0, wDeg: 0, m0Deg: 0, epochJd: T });
const torchTrip = (from, to, t0 = T + 1, t1 = T + 6) => ({ kind: 'route', profile: 'thrust', accelG: 0.3, stops: [
  { ref: from, arriveJd: null, departJd: t0 }, { ref: to, arriveJd: t1, departJd: null, leg: { profile: 'thrust', mode: 'rendezvous', accelG: 0.3 } }] });

const names = (page) => page.evaluate(() => window.__ssm.store.get().objects.map((o) => o.name));
const sizes = (page) => page.evaluate(() => window.__ssm.history.size());
/** The keyboard belongs to the page, not to a text field. */
const keys = async (page, combo) => { await page.locator('#canvas-host').hover(); await page.keyboard.press(combo); };
/** How long the page takes to answer, sampled for a while: the longest single wait. A frozen page does not answer. */
async function longestWait(page, forMs) {
  const t0 = Date.now();
  let worst = 0;
  while (Date.now() - t0 < forMs) {
    const a = Date.now();
    await page.evaluate(() => new Promise((r) => setTimeout(r, 0)));
    worst = Math.max(worst, Date.now() - a);
    await page.waitForTimeout(100);
  }
  return worst;
}
/** Put a story on screen as the test's starting point (not as an edit: nothing to undo yet). */
async function setStory(page, objects, extra = {}) {
  await page.evaluate(({ objects, extra }) => {
    const { store, history } = window.__ssm;
    store.set({ objects, events: [], selection: null, multiSelection: [], focus: 'sun', playing: false, detail: 'full', ...extra });
    history.clear();
  }, { objects, extra });
}

test('delete from the list, then Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z', async ({ app }) => {
  await expect(app.locator('#btn-undo')).toBeDisabled();
  await expect(app.locator('#btn-redo')).toBeDisabled();
  const row = app.locator('#object-list .row.custom', { hasText: 'Gateway Station' });
  await row.hover();
  await row.locator('[data-del]').click();
  const dialog = app.locator('dialog.modal');
  await expect(dialog.locator('h2')).toHaveText('Delete Gateway Station?');
  await expect(dialog).toContainText('Nothing else depends on Gateway Station');
  await expect(dialog).toContainText('You can bring it back with Undo (Ctrl+Z).');
  await expect(dialog).not.toContainText('cannot be undone');
  await dialog.locator('[data-a="ok"]').click();
  await expect(toast(app, 'Deleted Gateway Station')).toBeVisible();
  await expect(toast(app, 'Deleted Gateway Station').locator('.toast-action')).toHaveText('Undo');
  expect(await names(app)).not.toContain('Gateway Station');
  await expect(app.locator('#btn-undo')).toBeEnabled();
  await expect(app.locator('#btn-undo')).toHaveAttribute('title', 'Undo: delete Gateway Station (Ctrl+Z)');

  await keys(app, 'Control+z');
  await expect(toast(app, 'Undone: delete Gateway Station')).toBeVisible();
  expect(await names(app)).toEqual(['Gateway Station', 'Tsiolkovsky Yards', 'Ardent', 'Hermes', 'Olympus Base', 'Perimeter Watch', 'Far Horizon', 'Vesta Mining Camp']);
  await expect(app.locator('#object-list .row.custom', { hasText: 'Gateway Station' })).toBeVisible();
  await expect(app.locator('#btn-redo')).toHaveAttribute('title', 'Redo: delete Gateway Station (Ctrl+Y)');
  // the line that offered to undo it has gone: there is nothing left for its button to do
  await expect(toast(app, 'Deleted Gateway Station')).toHaveCount(0);

  await keys(app, 'Control+y');
  expect(await names(app)).not.toContain('Gateway Station');
  await keys(app, 'Control+z');
  expect(await names(app)).toContain('Gateway Station');
  await keys(app, 'Control+Shift+z');
  expect(await names(app)).not.toContain('Gateway Station');
  // and with the buttons
  await app.locator('#btn-undo').click();
  expect(await names(app)).toContain('Gateway Station');
  await app.locator('#btn-redo').click();
  expect(await names(app)).not.toContain('Gateway Station');
  // it is saved like any other change, and is still so after a reload
  await reloadApp(app);
  expect(await names(app)).not.toContain('Gateway Station');
  expect(await sizes(app)).toEqual({ undo: 0, redo: 0 });
});

test('undo an edit and a typed note with the keyboard; a text field keeps its own undo', async ({ app }) => {
  // rename Ardent in the form
  const row = app.locator('#object-list .row.custom', { hasText: 'Ardent' });
  await row.hover();
  await row.locator('[data-edit]').click();
  const dialog = app.locator('dialog.modal');
  await dialog.locator('[data-k="name"]').fill('Ardent II');
  // while the form is open, Ctrl+Z belongs to its fields, not to the story
  await dialog.locator('[data-k="name"]').press('Control+z');
  expect(await sizes(app)).toEqual({ undo: 0, redo: 0 });
  await dialog.locator('[data-k="name"]').fill('Ardent II');
  await dialog.locator('[data-a="save"]').click();
  await expect(toast(app, 'Saved Ardent II')).toBeVisible();
  expect(await names(app)).toContain('Ardent II');
  // (a step that renames says both names: after undoing it, "edit Ardent II" would name something no longer there)
  await expect(app.locator('#btn-undo')).toHaveAttribute('title', /^Undo: (rename Ardent to Ardent II|edit Ardent \(renamed Ardent II\)) \(Ctrl\+Z\)$/);

  // notes, typed in the inspector: every key is saved, and the visit to the box is one step
  await app.evaluate(() => window.__ssm.store.set({ selection: 'ex-hermes', detail: 'simple' }));
  const notes = app.locator('#inspector textarea[data-notes]');
  await notes.click();
  await notes.press('Control+End');
  await notes.pressSequentially(' Late again.');
  expect((await objectByName(app, 'Hermes')).notes).toBe('Slow freighter, Hohmann-ish. Late again.');
  expect(await sizes(app)).toEqual({ undo: 2, redo: 0 });
  // Ctrl+Z in the box is the browser's own undo of the typing: the story follows the box, and no step is added
  await notes.press('Control+z');
  const inBox = await notes.inputValue();
  expect(inBox).not.toBe('Slow freighter, Hohmann-ish. Late again.');
  expect((await objectByName(app, 'Hermes')).notes).toBe(inBox);
  expect((await sizes(app)).undo).toBeLessThanOrEqual(2);
  expect(await names(app)).toContain('Ardent II'); // the story's own undo was not touched

  // typed again; then out of the box (a click beside it), and the keyboard undoes the story
  await notes.fill('Slow freighter, Hohmann-ish. Late again.');
  expect(await sizes(app)).toEqual({ undo: 2, redo: 0 });
  await app.locator('#inspector .panel-head span').click();
  await keys(app, 'Control+z');
  await expect(toast(app, 'Undone: notes of Hermes')).toBeVisible();
  expect((await objectByName(app, 'Hermes')).notes).toBe('Slow freighter, Hohmann-ish.');
  await expect(app.locator('#inspector textarea[data-notes]')).toHaveValue('Slow freighter, Hohmann-ish.');
  await keys(app, 'Control+z');
  expect(await names(app)).toContain('Ardent');
  expect(await names(app)).not.toContain('Ardent II');
  await expect(app.locator('#object-list .row.custom', { hasText: 'Ardent' }).first()).toBeVisible();
  await keys(app, 'Control+y');
  expect(await names(app)).toContain('Ardent II');

  // typing in the search box and pressing Ctrl+Z there leaves the story alone
  const before = await sizes(app);
  await app.fill('#search', 'Mars');
  await app.press('#search', 'Control+z');
  expect(await sizes(app)).toEqual(before);
  expect(await names(app)).toContain('Ardent II');
});

test('undo does not move the date, the selection or the look; the scenario name and an event are steps', async ({ app }) => {
  await app.locator('#scenario-name').click();
  await app.locator('.scenario-name-input').fill('The Long Night');
  await app.locator('.scenario-name-input').press('Enter');
  await app.locator('#timeline [data-a="add"]').click();
  const dialog = app.locator('dialog.modal');
  await dialog.locator('tr.editing [data-e="title"]').fill('Muster');
  await dialog.locator('tr.editing [data-a="save"]').click();
  // in the list of events, a delete has its line with an Undo button, drawn where it can be read, and Ctrl+Z works
  // there for what was done in the list (the list redraws itself)
  await dialog.locator('tr', { hasText: 'Muster' }).locator('[data-a="del"]').click();
  await expect(app.locator('.toast.has-action', { hasText: 'Deleted the event “Muster”' })).toBeVisible();
  await expect(dialog.locator('tr', { hasText: 'Muster' })).toHaveCount(0);
  await dialog.locator('h2').click();
  await app.keyboard.press('Control+z');
  await expect(dialog.locator('tr', { hasText: 'Muster' })).toHaveCount(1);
  await dialog.locator('[data-a="close"]').click();

  await app.evaluate(() => { const { store } = window.__ssm; store.set({ jd: store.get().jd + 77, selection: 'mars', focus: 'jupiter', look: 'chart' }); });
  const view = await app.evaluate(() => { const s = window.__ssm.store.get(); return [s.jd, s.selection, s.focus, s.look]; });
  await keys(app, 'Control+z'); // the making of the event: ＋ Event and the title given to it are one step
  expect((await state(app, 'events')).length).toBe(4);
  await keys(app, 'Control+z'); // the name
  await expect(app.locator('#scenario-name')).toHaveText('Example scenario');
  expect(await app.evaluate(() => { const s = window.__ssm.store.get(); return [s.jd, s.selection, s.focus, s.look]; })).toEqual(view);
  expect(await sizes(app)).toEqual({ undo: 0, redo: 3 }); // (the name, the event made, the event deleted)
  // nothing more to undo: a plain word, not silence
  await keys(app, 'Control+z');
  await expect(toast(app, 'Nothing to undo.')).toBeVisible();
});

test('a course given with G: its Undo button and Ctrl+Z are one and the same history', async ({ app }) => {
  await app.locator('#object-list .row.custom', { hasText: 'Perimeter Watch' }).click();
  const before = (await objectByName(app, 'Perimeter Watch')).motion;
  await keys(app, 'g');
  await app.locator('#object-list .row[data-id="mars"]').click();
  await expect(app.locator('.toast.has-action', { hasText: 'Course set' })).toBeVisible();
  expect((await objectByName(app, 'Perimeter Watch')).motion.kind).toBe('route');
  await expect(app.locator('#btn-undo')).toHaveAttribute('title', 'Undo: set the course of Perimeter Watch (Ctrl+Z)');
  expect(await sizes(app)).toEqual({ undo: 1, redo: 0 });
  await keys(app, 'Control+z');
  expect((await objectByName(app, 'Perimeter Watch')).motion).toEqual(before);
  await expect(app.locator('.toast.has-action', { hasText: 'Course set' })).toHaveCount(0);
  await keys(app, 'Control+y');
  expect((await objectByName(app, 'Perimeter Watch')).motion.kind).toBe('route');
  // a second course: the line's button takes exactly that step back while it is the latest
  await keys(app, 't');
  await app.locator('#object-list .row[data-id="ceres"]').click();
  const line = app.locator('.toast', { hasText: 'Ceres' });
  await expect(line.locator('.toast-action')).toBeVisible();
  expect((await objectByName(app, 'Perimeter Watch')).motion.stops.at(-1).ref).toBe('ceres');
  await line.locator('.toast-action').click();
  await expect(toast(app, 'Course change undone')).toBeVisible();
  expect((await objectByName(app, 'Perimeter Watch')).motion.stops.at(-1).ref).toBe('mars'); // back on the course before that one
  // a third course, then another change: the line keeps its words and loses its button (a step is never undone
  // out of order; Ctrl+Z steps back through both)
  await keys(app, 't');
  await app.locator('#object-list .row[data-id="vesta"]').click();
  const third = app.locator('.toast', { hasText: 'Vesta' });
  await expect(third.locator('.toast-action')).toBeVisible();
  // (the line is drawn one frame after it is made: src/ui/toast.js adds "show" then. The look "in one go" below asks
  // for that class, so wait for the frame first: on a busy computer the look came before it, and the test failed
  // though the tool was right. C4 of the final review.)
  await expect(third).toHaveClass(/\bshow\b/);
  await app.evaluate(() => window.__ssm.store.set({ scenarioName: 'Renamed meanwhile' }));
  // (looked at in one go: waiting for "no button" would also be satisfied by the line running out its nine seconds)
  expect(await third.evaluate((el) => ({ onScreen: el.isConnected && el.classList.contains('show'), button: !!el.querySelector('.toast-action') }))).toEqual({ onScreen: true, button: false });
  await keys(app, 'Control+z');
  expect(await state(app, 'scenarioName')).not.toBe('Renamed meanwhile');
  expect((await objectByName(app, 'Perimeter Watch')).motion.stops.at(-1).ref).toBe('vesta');
  await keys(app, 'Control+z');
  expect((await objectByName(app, 'Perimeter Watch')).motion.stops.at(-1).ref).toBe('mars');
});

test('the question before deleting names what depends on the thing and what becomes of each; nothing is left pointing at it', async ({ app }) => {
  await setStory(app, [
    { ...base, id: 'st', name: 'Hub Station', type: 'station', motion: orbit('earth', 42164) },
    { ...base, id: 'a', name: 'Ardent', type: 'ship', drive: { kind: 'torch', accelG: 0.3 }, motion: { kind: 'colocated', parent: 'st', label: 'Docked' } },
    { ...base, id: 'f', name: 'Far Horizon', type: 'probe', drive: { kind: 'torch', accelG: 0.3 }, motion: torchTrip('mars', 'st', T - 1, T + 4) },
    { ...base, id: 'o', name: 'Outbound', type: 'ship', drive: { kind: 'torch', accelG: 0.3 }, motion: torchTrip('st', 'mars', T + 5, T + 10) },
    { ...base, id: 'b', name: 'Bystander', type: 'ship', drive: { kind: 'torch', accelG: 0.3 }, motion: orbit('mars', 9000) },
  ], { jd: T, selection: 'st', hiddenIds: ['st'] });
  const drawn = (id) => app.evaluate((id) => !!window.__ssm.app.view.items.find((i) => i.id === id && i.visible), id);
  await app.locator('#inspector [data-act="delete"]').click();
  const dialog = app.locator('dialog.modal');
  await expect(dialog.locator('h2')).toHaveText('Delete Hub Station?');
  await expect(dialog).toContainText('3 other things depend on Hub Station. Only Hub Station goes; nothing else moves:');
  await expect(dialog.locator('.delete-deps li')).toHaveCount(3);
  await expect(dialog.locator('.delete-deps li').nth(0)).toHaveText('Ardent is docked at it: it will stay on the same orbit round Earth, as a ship on its own.');
  await expect(dialog.locator('.delete-deps li').nth(1)).toHaveText('Far Horizon has a trip that ends at it and is on its way there now: the trip keeps its dates and uses the place where Hub Station would have been.');
  await expect(dialog.locator('.delete-deps li').nth(2)).toHaveText('Outbound has a trip that starts from it: the trip keeps its dates and uses the place where Hub Station would have been.');
  await expect(dialog).not.toContainText('Bystander');
  await expect(dialog).toContainText('You can bring everything back with Undo (Ctrl+Z).');
  // Cancel changes nothing
  await dialog.locator('[data-a="cancel"]').click();
  expect((await names(app)).length).toBe(5);
  expect(await sizes(app)).toEqual({ undo: 0, redo: 0 });

  const farBefore = await app.evaluate(() => { const { store } = window.__ssm; const s = store.get(); return JSON.stringify(s.objects.find((o) => o.id === 'f').motion.stops.map((x) => [x.arriveJd, x.departJd])); });
  await app.locator('#inspector [data-act="delete"]').click();
  await dialog.locator('[data-a="ok"]').click();
  await expect(toast(app, 'Deleted Hub Station')).toBeVisible();
  const after = await state(app, 'objects');
  expect(after.map((o) => o.name)).toEqual(['Ardent', 'Far Horizon', 'Outbound', 'Bystander']);
  expect(JSON.stringify(after)).not.toContain('"st"');
  expect(after[0].motion).toEqual(orbit('earth', 42164));
  // (the station's orbit is kept once, under a name, and the stops say that name: A3 of the final review)
  expect(after[1].motion.stops[1]).toMatchObject({ ref: null, kind: 'hold', was: 'Hub Station' });
  const keptAs = after[1].motion.stops[1].keptId;
  expect(keptAs).toMatch(/^gone:/);
  expect(after[1].motion.stops[1].motion).toBeUndefined();
  await expect.poll(async () => (await app.evaluate((KEY) => JSON.parse(localStorage.getItem(KEY)), KEY)).kept?.[keptAs]?.motion, { timeout: 8000 }).toEqual(orbit('earth', 42164));
  expect(JSON.stringify(after[1].motion.stops.map((x) => [x.arriveJd, x.departJd]))).toBe(farBefore);
  expect(after[2].motion.stops[0]).toMatchObject({ ref: null, kind: 'hold', was: 'Hub Station', keptId: keptAs });
  expect(await app.evaluate(() => window.__ssm.store.get().ctx.problems.size)).toBe(0);
  // Ardent is drawn, on its own (selected, so that it shows at this zoom, where a ship in orbit round Earth is one dot with Earth)
  await app.locator('#object-list .row.custom', { hasText: 'Ardent' }).click();
  await expect.poll(() => drawn('a')).toBe(true);
  // the inspector names the stop by what was there
  await app.locator('#object-list .row.custom', { hasText: 'Far Horizon' }).click();
  await expect(app.locator('#inspector-body')).toContainText('where Hub Station was');

  // Undo on the line: the station and every reference to it are back, and it is hidden again as it was
  await toast(app, 'Deleted Hub Station').locator('.toast-action').click();
  await expect(toast(app, 'Hub Station is back')).toBeVisible();
  const back = await state(app, 'objects');
  expect(back.map((o) => o.name)).toEqual(['Hub Station', 'Ardent', 'Far Horizon', 'Outbound', 'Bystander']);
  expect(back[1].motion).toEqual({ kind: 'colocated', parent: 'st', label: 'Docked' });
  expect(back[2].motion.stops[1].ref).toBe('st');
  expect(await state(app, 'hiddenIds')).toEqual(['st']);
});

test('timed: a station deleted under a ship that was sent off from it no longer freezes the tool, and the story reopens in seconds', async ({ app }) => {
  test.setTimeout(120_000);
  await setStory(app, [
    { ...base, id: 'st', name: 'Hub Station', type: 'station', motion: orbit('earth', 42164) },
    { ...base, id: 'sh', name: 'Docked Ship', type: 'ship', drive: { kind: 'torch', accelG: 0.3 }, motion: { kind: 'colocated', parent: 'st', label: 'Docked' } },
  ], { jd: T + 5 });
  // the torch trip, given as a person gives it: select the ship, G, click Mars
  await app.locator('#object-list .row.custom', { hasText: 'Docked Ship' }).click();
  await keys(app, 'g');
  await app.locator('#object-list .row[data-id="mars"]').click();
  await expect(app.locator('.toast.has-action', { hasText: 'Course set' })).toBeVisible();
  expect((await objectByName(app, 'Docked Ship')).motion.stops[0]).toMatchObject({ kind: 'hold', motion: { kind: 'colocated', parent: 'st' } });
  await app.waitForTimeout(1500);
  // delete the station through the inspector
  await app.locator('#object-list .row.custom', { hasText: 'Hub Station' }).click();
  await app.locator('#inspector [data-act="delete"]').click();
  await expect(app.locator('dialog.modal .delete-deps li')).toHaveText(['Docked Ship has a trip that starts from it: the trip keeps its dates and uses the place where Hub Station would have been.']);
  const t0 = Date.now();
  await app.locator('dialog.modal [data-a="ok"]').click();
  const worst = await longestWait(app, 6000);
  expect(worst, `the page went without answering for ${worst} ms after the delete (it was 76,000)`).toBeLessThan(3000);
  expect(Date.now() - t0).toBeLessThan(12_000);
  const ship = await objectByName(app, 'Docked Ship');
  expect(JSON.stringify(ship)).not.toContain('"st"');
  expect(ship.motion.stops[0]).toMatchObject({ ref: null, kind: 'hold', keptId: expect.stringMatching(/^gone:/) });
  await expect.poll(async () => (await app.evaluate((KEY) => JSON.parse(localStorage.getItem(KEY)), KEY)).kept?.[ship.motion.stops[0].keptId]?.motion, { timeout: 8000 }).toEqual(orbit('earth', 42164));
  expect(await app.evaluate(() => window.__ssm.store.get().ctx.problems.size)).toBe(0);
  // reopen: the story comes back from the browser's storage, in seconds
  await app.waitForTimeout(1500);
  const t1 = Date.now();
  await app.reload();
  await app.waitForFunction(() => window.__ssm && window.__ssm.app.view && window.__ssm.app.view.items.length > 0);
  const opened = Date.now() - t1;
  const worst2 = await longestWait(app, 5000);
  expect(opened, `reopening took ${opened} ms (it was 115,000)`).toBeLessThan(20_000);
  expect(worst2, `the page went without answering for ${worst2} ms after reopening`).toBeLessThan(3000);
  expect(await names(app)).toEqual(['Docked Ship']);
  await expect(app.locator('dialog.modal')).toHaveCount(0);
});

test('timed: a story the old delete left damaged opens at once, loses nothing, and says what is wrong with which object', async ({ app }) => {
  test.setTimeout(120_000);
  // what the old delete left in the browser's storage: the station gone, the ship's trip still starting from it
  const damaged = {
    version: 1, ephemeris: 3, upgrade: 99, name: 'Damaged by the old delete', savedAt: '2026-12-22T12:00:00.000Z', events: [],
    objects: [
      { ...base, id: 'sh', name: 'Docked Ship', type: 'ship', drive: { kind: 'torch', accelG: 0.3 }, motion: { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [
        { ref: null, kind: 'hold', motion: { kind: 'colocated', parent: 'st', label: 'Docked' }, arriveJd: null, departJd: T + 5 },
        { ref: 'mars', arriveJd: T + 10.04, departJd: null, leg: { profile: 'thrust', mode: 'rendezvous', accelG: 0.3 } }] } },
      { ...base, id: 'tender', name: 'Tender', type: 'ship', drive: { kind: 'torch', accelG: 0.3 }, motion: { kind: 'colocated', parent: 'st', label: 'Docked' } },
      { ...base, id: 'shuttle', name: 'Shuttle', type: 'ship', drive: { kind: 'torch', accelG: 0.3 }, motion: torchTrip('sh', 'ceres', T + 12, T + 20) },
      { ...base, id: 'fine', name: 'Bystander', type: 'ship', drive: { kind: 'torch', accelG: 0.3 }, motion: torchTrip('earth', 'mars') },
    ],
    view: { jd: T + 6, focus: 'sun', selection: null },
  };
  await app.evaluate(({ KEY, text }) => localStorage.setItem(KEY, text), { KEY, text: JSON.stringify(damaged) });
  await app.waitForTimeout(1500);
  const t0 = Date.now();
  await app.reload();
  await app.waitForFunction(() => window.__ssm && window.__ssm.app.view && window.__ssm.app.view.items.length > 0);
  const opened = Date.now() - t0;
  expect(opened, `opening took ${opened} ms (it was 115,000)`).toBeLessThan(20_000);
  const dialog = app.locator('dialog.modal.set-aside-dialog');
  await expect(dialog).toBeVisible();
  const worst = await longestWait(app, 5000);
  expect(worst, `the page went without answering for ${worst} ms after opening`).toBeLessThan(3000);
  await expect(dialog.locator('h2')).toHaveText('3 objects are set aside');
  await expect(dialog).toContainText('They are still in your story and saved with it.');
  await expect(dialog.locator('.set-aside-list li')).toHaveText([
    // (each name is said once)
    'Docked Ship: a stop of its trip is something that is no longer in this story. Edit Docked Ship and choose another stop.',
    'Tender: it was placed at something that is no longer in this story. Edit Tender and choose where it is.',
    'Shuttle: it depends on Docked Ship, which is set aside. Put Docked Ship right first.',
  ]);
  // nothing was removed from the story
  expect(await names(app)).toEqual(['Docked Ship', 'Tender', 'Shuttle', 'Bystander']);
  await dialog.locator('[data-a="show"]').click();
  expect(await state(app, 'selection')).toBe('sh');
  await expect(app.locator('#inspector-body [data-f="set-aside"]')).toContainText('It is still in your story and is saved with it, but it is not drawn and nothing is worked out for it until this is put right.');
  // marked in the list, not drawn in the picture; the sound ship is drawn as ever
  for (const n of ['Docked Ship', 'Tender', 'Shuttle']) await expect(app.locator('#object-list .row.custom', { hasText: n }).locator('.row-warn')).toBeVisible();
  await expect(app.locator('#object-list .row.custom', { hasText: 'Bystander' }).locator('.row-warn')).toBeHidden();
  const drawn = await app.evaluate(() => Object.fromEntries(window.__ssm.app.view.items.filter((i) => i.kind === 'custom').map((i) => [i.id, i.visible])));
  expect(drawn).toEqual({ sh: false, tender: false, shuttle: false, fine: true });
  // a change is saved with all four still there, the broken reference as it was
  await app.evaluate(() => window.__ssm.store.set({ scenarioName: 'Still all here' }));
  await app.waitForTimeout(1500);
  const stored = JSON.parse(await app.evaluate((KEY) => localStorage.getItem(KEY), KEY));
  expect(stored.objects.map((o) => o.id)).toEqual(['sh', 'tender', 'shuttle', 'fine']);
  expect(stored.objects[0].motion.stops[0].motion.parent).toBe('st');
  // putting it right brings it back: the tender is given a place again
  await app.evaluate(() => { const { store } = window.__ssm; store.set({ objects: store.get().objects.map((o) => (o.id === 'tender' ? { ...o, motion: { kind: 'orbit', parent: 'earth', aKm: 42164, e: 0, iDeg: 0, omDeg: 0, wDeg: 0, m0Deg: 0, epochJd: 2461396.5 } } : o)) }); });
  await expect(app.locator('#object-list .row.custom', { hasText: 'Tender' }).locator('.row-warn')).toBeHidden();
  expect(await app.evaluate(() => [...window.__ssm.store.get().ctx.problems.keys()].sort())).toEqual(['sh', 'shuttle']);
});

test('timed: a scenario file in which two torch trips end at each other opens with a plain message instead of hanging', async ({ app }) => {
  test.setTimeout(120_000);
  const doc = {
    version: 1, ephemeris: 3, upgrade: 99, name: 'Chasing in a circle', events: [],
    objects: [
      { ...base, id: 'a', name: 'Alpha', type: 'ship', drive: { kind: 'torch', accelG: 0.3 }, motion: torchTrip('earth', 'b') },
      { ...base, id: 'b', name: 'Bravo', type: 'ship', drive: { kind: 'torch', accelG: 0.3 }, motion: torchTrip('mars', 'a') },
      { ...base, id: 'w', name: 'Watcher', type: 'ship', drive: { kind: 'torch', accelG: 0.3 }, motion: torchTrip('ceres', 'a') },
      { ...base, id: 'f', name: 'Bystander', type: 'ship', drive: { kind: 'torch', accelG: 0.3 }, motion: torchTrip('earth', 'mars') },
    ],
    view: { jd: T + 3, focus: 'sun', selection: null },
  };
  await app.locator('#scenario-menu-btn').click();
  await app.locator('#scenario-menu [data-act="import"]').click();
  const imp = app.locator('dialog.modal');
  await imp.locator('[data-f="file"]').setInputFiles({ name: 'circle.solarsystem.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(doc)) });
  await expect(imp.locator('[data-f="preview"]')).toContainText('Chasing in a circle');
  await imp.locator('[data-a="replace"]').click();
  const t0 = Date.now();
  await app.locator('dialog.modal', { hasText: 'Replace scenario' }).locator('[data-a="ok"]').click();
  const notice = app.locator('dialog.modal.set-aside-dialog');
  await expect(notice).toBeVisible({ timeout: 15_000 });
  const took = Date.now() - t0;
  expect(took, `the message came after ${took} ms (before, the tool never came back)`).toBeLessThan(10_000);
  const worst = await longestWait(app, 5000);
  expect(worst, `the page went without answering for ${worst} ms`).toBeLessThan(3000);
  await expect(notice.locator('h2')).toHaveText('3 objects are set aside');
  await expect(notice.locator('.set-aside-list li').nth(0)).toHaveText(/^Alpha and Bravo: (Alpha's trip ends at Bravo and Bravo's trip ends at Alpha|Bravo's trip ends at Alpha and Alpha's trip ends at Bravo), so each waits for the other\. Give one of them another destination\.$/);
  await expect(notice.locator('.set-aside-list li').nth(1)).toHaveText('Watcher: it depends on Alpha, which is set aside. Put Alpha right first.');
  await notice.locator('[data-a="close"]').click();
  expect(await names(app)).toEqual(['Alpha', 'Bravo', 'Watcher', 'Bystander']);
  // the story was replaced: Undo does not reach back, and says where the story from before is
  await expect(app.locator('#btn-undo')).toBeDisabled();
  await expect(app.locator('#btn-undo')).toHaveAttribute('title', /Nothing to undo: the story was replaced\. The story from before is among the earlier copies: Scenario ▾, Go back to an earlier copy…/);
  await keys(app, 'Control+z');
  await expect(toast(app, 'Undo does not reach back before the story was replaced. The story from before is among the earlier copies: Scenario ▾, Go back to an earlier copy…')).toBeVisible();
  // giving Bravo another destination puts all three right, and that is a step like any other
  await app.locator('#object-list .row.custom', { hasText: 'Bravo' }).click();
  await app.evaluate(() => { const { store } = window.__ssm; store.set({ objects: store.get().objects.map((o) => (o.id === 'b' ? { ...o, motion: { ...o.motion, stops: [o.motion.stops[0], { ...o.motion.stops[1], ref: 'ceres' }] } } : o)) }); });
  await app.waitForTimeout(800);
  expect(await app.evaluate(() => window.__ssm.store.get().ctx.problems.size)).toBe(0);
  await expect(app.locator('#object-list .row-warn:visible')).toHaveCount(0);
  await keys(app, 'Control+z');
  await expect(app.locator('dialog.modal.set-aside-dialog')).toBeVisible(); // set aside again, and told again
});

test('a course that would make two ships wait for each other is refused, with the reason', async ({ app }) => {
  await setStory(app, [
    { ...base, id: 'a', name: 'Alpha', type: 'ship', drive: { kind: 'torch', accelG: 0.3 }, motion: torchTrip('earth', 'b', T, T + 5) },
    { ...base, id: 'b', name: 'Bravo', type: 'ship', drive: { kind: 'torch', accelG: 0.3 }, motion: orbit('mars', 9000) },
  ], { jd: T + 1 });
  await app.locator('#object-list .row.custom', { hasText: 'Bravo' }).click();
  await keys(app, 't');
  await app.locator('#object-list .row.custom', { hasText: 'Alpha' }).click();
  await expect(app.locator('.toast-error')).toContainText('No course: Bravo: with this course, ');
  await expect(app.locator('.toast-error')).toContainText('so each waits for the other');
  expect((await objectByName(app, 'Bravo')).motion.kind).toBe('orbit');
  expect(await sizes(app)).toEqual({ undo: 0, redo: 0 });
});

test('replacing the story forgets what could be undone; while "View from here" is on, undo waits', async ({ app }) => {
  const row = app.locator('#object-list .row.custom', { hasText: 'Hermes' });
  await row.hover();
  await row.locator('[data-del]').click();
  await app.locator('dialog.modal [data-a="ok"]').click();
  expect(await sizes(app)).toEqual({ undo: 1, redo: 0 });
  // "View from here": the story is not to change under the feet of the view
  await app.evaluate(() => window.__ssm.beThere.enter({ kind: 'surface', body: 'moon', lat: 0, lon: 0 }));
  await expect(app.locator('#btn-undo')).toBeDisabled();
  await app.keyboard.press('Control+z');
  await expect(toast(app, 'Leave “View from here” first; then undo.')).toBeVisible();
  expect(await names(app)).not.toContain('Hermes');
  await app.evaluate(() => window.__ssm.beThere.exit());
  await expect(app.locator('#btn-undo')).toBeEnabled();
  // the example put in the story's place: nothing of the old one to undo, and the line says where it is
  await app.locator('#scenario-menu-btn').click();
  await app.locator('#scenario-menu [data-act="example"]').click();
  await expect(app.locator('dialog.modal')).toContainText('The present one is kept among the earlier copies first');
  await app.locator('dialog.modal [data-a="ok"]').click();
  await expect(toast(app, 'Loaded the example scenario. The one before is among the earlier copies (Scenario ▾).')).toBeVisible();
  expect(await sizes(app)).toEqual({ undo: 0, redo: 0 });
  expect(await names(app)).toContain('Hermes');
  await expect(app.locator('#btn-undo')).toBeDisabled();
  await app.locator('#btn-undo').hover({ force: true });
  await expect(app.locator('#btn-undo')).toHaveAttribute('title', /the story was replaced/);
});

test('at his window size the Undo and Redo pair sits in the top bar and covers nothing', async ({ app }) => {
  await app.setViewportSize({ width: 1536, height: 730 });
  await app.waitForTimeout(300);
  const box = async (sel) => app.locator(sel).boundingBox();
  const bar = await box('#topbar'), undo = await box('#btn-undo'), redo = await box('#btn-redo'), add = await box('#btn-add'), help = await box('#btn-help'), search = await box('#search'), view = await box('#viewport');
  expect(bar.height).toBeLessThan(60); // one row, as before
  for (const b of [undo, redo]) {
    expect(b.y).toBeGreaterThanOrEqual(bar.y);
    expect(b.y + b.height).toBeLessThanOrEqual(bar.y + bar.height);
    expect(b.y + b.height).toBeLessThanOrEqual(view.y); // above the 3D view, not on it
  }
  expect(undo.x).toBeGreaterThan(search.x + search.width);
  expect(redo.x).toBeGreaterThanOrEqual(undo.x + undo.width - 1);
  expect(add.x).toBeGreaterThanOrEqual(redo.x + redo.width - 1);
  expect(help.x + help.width).toBeLessThanOrEqual(1536);
  expect(Math.abs(help.y - add.y)).toBeLessThan(3); // nothing wrapped onto a second row
  // nothing of this work is drawn inside the 3D view
  expect(await app.evaluate(() => [...document.querySelectorAll('#viewport .undo-pair, #viewport #btn-undo')].length)).toBe(0);
});
