// Factions, fleets that hold ships, attached fleets and the filter "Show only …", as he uses them: the panel, the card,
// the list, the view, the timeline, the forms, and what is said about older copies of the tool.
import { test, expect, state, openList, openTimeline, toast, objectByName, reloadApp, objectRow } from './helpers.js';
import { installPretendBrowser } from '../lib/pretend-browser.mjs';

/** The war of the unit tests, as a document (made once: five factions, 14 fleets, 143 ships). */
let war = null;
test.beforeAll(async () => {
  const g = globalThis, had = { localStorage: Object.getOwnPropertyDescriptor(g, 'localStorage'), indexedDB: Object.getOwnPropertyDescriptor(g, 'indexedDB') };
  installPretendBrowser();
  const { buildCatalog } = await import('../../src/data/catalog.js');
  const { initEphemeris } = await import('../../src/sim/ephemeris.js');
  initEphemeris(buildCatalog());
  const { makeWar } = await import('../lib/war.mjs');
  war = makeWar(await import('../../src/sim/custom.js'));
  for (const [k, d] of Object.entries(had)) if (d) Object.defineProperty(g, k, d);
});
const T0 = 2461397.5;
const load = async (page, doc) => {
  await page.evaluate((d) => { window.__ssm.applyScenario(d, 'replace'); window.__ssm.app.afterScenarioLoad(); }, doc);
  await page.waitForTimeout(500);
};
const set = (page, patch) => page.evaluate((p) => window.__ssm.store.set(p), patch);
const pick = (page, id) => page.evaluate((x) => window.__ssm.app.pick(x), id);
const label = (page, text) => page.locator('.label-layer .label:visible', { hasText: text });
const undo = (page) => page.keyboard.press('Control+z');
const story = (page) => page.evaluate(() => { const s = window.__ssm.store.get(); return JSON.stringify([s.objects, s.events, s.factions]); });
const ship = (id, name, parent, extra = {}) => ({ id, name, type: 'ship', color: '#8fb8ff', notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true, drive: { kind: 'torch', accelG: 0.02 }, motion: { kind: 'colocated', parent, label: 'Docked' }, ...extra });
/** A small scenario of his own: a fleet and three ships at Mars, a ship at Venus, a second fleet at Mars. */
const pond = () => ({ version: 1, name: 'The Pond', events: [{ id: 'e1', jd: T0 + 3, title: 'The parley', notes: '', color: '#ffcc66' }], factions: [],
  objects: [ship('f1', 'Red Guard', 'mars', { type: 'fleet', color: '#4fd18b' }), ship('s1', 'Ares', 'mars'), ship('s2', 'Hellas', 'mars'), ship('s3', 'Tharsis', 'ceres'), ship('v', 'Venturer', 'venus'), ship('f2', 'Grey Squadron', 'mars', { type: 'fleet', color: '#c9a27a' })],
  view: { jd: T0, focus: 'sun', selection: null, cameraDistance: 3.5 } });

test('without factions the list and the timeline are plain, and the tab says what factions are for', async ({ app }) => {
  await expect(app.locator('.faction-row')).toHaveCount(0);
  await expect(app.locator('#object-list .row.custom')).toHaveCount(8);
  await openTimeline(app);
  await expect(app.locator('.tl-row.group')).toHaveCount(0);
  await app.locator('[data-tab="factions"]').click();
  await expect(app.locator('.fp-empty')).toContainText('You do not need any');
  await expect(app.locator('#search')).toBeHidden();
});

test('a faction is made, named, coloured and given members; colours come and go; each is one step; deleting asks truly', async ({ app }) => {
  await load(app, pond());
  await openList(app);
  await app.locator('[data-tab="factions"]').click();
  const empty = await story(app);
  await app.locator('.fp-empty [data-a="new"]').click();
  await expect(app.locator('[data-k="name"]')).toBeFocused();
  await app.keyboard.type('Mars Republic');
  await app.locator('.fp-colors [data-color="#f0607e"]').click();
  await app.locator('[data-k="notes"]').fill('Fights near home.');
  expect((await state(app, 'factions'))[0]).toMatchObject({ name: 'Mars Republic', color: '#f0607e', notes: 'Fights near home.' });
  await app.locator('#faction-panel [data-a="add"]').click();
  await app.locator('.fp-add [data-k="find"]').fill('red');
  await expect(app.locator('.fp-add label')).toHaveCount(1);
  await app.locator('.fp-add label input').check();
  await app.locator('.fp-add [data-k="find"]').fill('');
  await app.locator('.fp-add label', { hasText: 'Ares' }).locator('input').check();
  await app.locator('.fp-add [data-a="add-ok"]').click();
  await expect(toast(app, 'Red Guard and Ares are in Mars Republic.')).toBeVisible();
  // its own colour is kept, and the faction's is shown: in the view and in the list
  expect((await objectByName(app, 'Ares')).color).toBe('#8fb8ff');
  await expect(label(app, 'Ares').locator('.glyph').first()).toHaveAttribute('style', /#f0607e/);
  await app.locator('[data-a="done"]').click();
  await expect(app.locator('.fp-card')).toContainText('1 fleet, 1 ship');
  await expect(app.locator('.fp-now')).toHaveText('at Mars 1 ship and 1 fleet');
  // taken out again: its own colour is back
  await app.locator('.fp-name').click();
  await app.locator('[data-out]').nth(1).click();
  await app.locator('dialog[open]').getByRole('button', { name: /For the whole story/ }).click();
  await expect(label(app, 'Ares').locator('.glyph').first()).toHaveAttribute('style', /#8fb8ff/);
  // delete: the question is true, and nothing moves
  await app.locator('[data-a="delete"]').click();
  const ask = app.locator('dialog[open]');
  await expect(ask).toContainText('Mars Republic goes; nothing that is in it does. 1 fleet with its ships is then in no faction');
  await ask.getByRole('button', { name: 'Delete' }).click();
  expect(await state(app, 'factions')).toEqual([]);
  await app.locator('body').click({ position: { x: 700, y: 620 } });
  // every step back to the empty start: delete, take out, put in, notes, colour, make (with its name)
  for (const said of ['delete the faction Mars Republic', 'take Ares out of Mars Republic', 'put 2 objects in Mars Republic', 'notes of Mars Republic', 'change the colour of Mars Republic', 'make the faction Mars Republic']) {
    await undo(app);
    await expect(toast(app, `Undone: ${said}`)).toBeVisible();
  }
  expect(await story(app)).toBe(empty);
});

test('a change from one faction to another asks since when, and prefers neither answer; a first faction asks nothing', async ({ app }) => {
  await load(app, { ...pond(), factions: [{ id: 'm', name: 'Mars Republic', color: '#f0607e', notes: '' }, { id: 'n', name: 'Navy', color: '#ff9447', notes: '' }] });
  await pick(app, 'v');
  const box = app.locator('#inspector [data-faction]');
  await box.selectOption({ label: 'Navy' });
  await expect(toast(app, 'Venturer is in Navy.')).toBeVisible();
  await expect(app.locator('dialog[open]')).toHaveCount(0);
  await set(app, { jd: T0 + 10 });
  await box.selectOption({ label: 'Mars Republic' });
  const ask = app.locator('dialog[open]');
  await expect(ask).toContainText('Venturer is in Navy on this date. Since when is it in Mars Republic?');
  await expect(ask.locator('.btn.primary')).toHaveCount(0);
  expect(await app.evaluate(() => document.activeElement.matches('.since-choice button'))).toBe(false);
  // thought better of it: nothing has changed, and the box says so
  await app.keyboard.press('Escape');
  await expect(box).toHaveValue('n');
  await box.selectOption({ label: 'Mars Republic' });
  await ask.getByRole('button', { name: /From this date on/ }).click();
  await expect(toast(app, 'Venturer is in Mars Republic from 2027-01-02 on.')).toBeVisible();
  await expect(label(app, 'Venturer').locator('.glyph').first()).toHaveAttribute('style', /#f0607e/);
  await set(app, { jd: T0 + 9 });
  await expect(box).toHaveValue('n');
  await expect(label(app, 'Venturer').locator('.glyph').first()).toHaveAttribute('style', /#ff9447/);
  await set(app, { jd: T0 + 11 });
  await box.selectOption({ label: 'Navy' });
  await ask.getByRole('button', { name: /For the whole story/ }).click();
  expect((await objectByName(app, 'Venturer')).factionWas).toBeUndefined();
});

test('ships are put in a fleet on a date or from the beginning, are one mark with it, and are detached; the fleet remembers', async ({ app }) => {
  await load(app, pond());
  await openList(app);
  await pick(app, 'f1');
  await app.locator('#inspector [data-act="add-ships"]').click();
  const dlg = app.locator('dialog[open]');
  await expect(dlg.locator('.fc-row', { hasText: 'Venturer' }).locator('input')).toBeDisabled();
  await dlg.locator('.fc-row', { hasText: 'Ares' }).locator('input').check();
  await dlg.locator('.fc-row', { hasText: 'Hellas' }).locator('input').check();
  await dlg.getByRole('button', { name: 'Put 2 ships in' }).click();
  await expect(toast(app, 'Ares and Hellas are in Red Guard.')).toBeVisible();
  await expect(label(app, 'Red Guard')).toContainText('×2');
  await expect(label(app, 'Ares')).toHaveCount(0);
  await expect(app.locator('#inspector')).toContainText('2 ships: Ares, Hellas');
  await expect(app.locator('#object-list .row-wrap[data-wrap="f1"] .children .row')).toHaveCount(2);
  // Venturer is elsewhere, but has never made a trip: from the beginning it can be in it
  await app.locator('#inspector [data-act="add-ships"]').click();
  await dlg.getByText('From the beginning').click();
  await dlg.locator('.fc-row', { hasText: 'Venturer' }).locator('input').check();
  await dlg.getByRole('button', { name: 'Put 1 ship in' }).click();
  await expect(label(app, 'Red Guard')).toContainText('×3');
  // the day before, only the one that was always there
  await set(app, { jd: T0 - 1 });
  await expect(label(app, 'Red Guard')).toContainText('×1');
  await expect(label(app, 'Ares')).toHaveCount(1);
  await expect(app.locator('#object-list .row-wrap[data-wrap="f1"] .children .row')).toHaveCount(1);
  // sent to Venus; ten days on, Ares is detached: it goes on beside the fleet and stays at Venus
  await set(app, { jd: T0 + 1 });
  await app.keyboard.press('g');
  await app.locator('#command-bar').getByText('Go to').waitFor();
  await pick(app, 'venus');
  await expect(toast(app, 'Course set: Venus')).toBeVisible();
  await set(app, { jd: T0 + 11 });
  await app.locator('#inspector .ship-names [data-act="all-ships"]').last().click();
  await app.locator('#inspector .ship-list > div', { hasText: 'Ares' }).getByRole('button', { name: 'Detach' }).click();
  await expect(toast(app, 'Ares has left Red Guard. It goes on to Venus and stays there until you give it a course.')).toBeVisible();
  const apart = () => app.evaluate(() => { const { api, store } = window.__ssm, s = store.get(), p = api.positionOf('s1', s.jd, s.ctx), q = api.positionOf('f1', s.jd, s.ctx); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) * 149597870.7; });
  expect(await apart()).toBeLessThan(1e-3);
  await set(app, { jd: T0 + 14 });
  expect(await apart()).toBeLessThan(1e-3);
  await expect(objectRow(app, 'Ares').locator('.row-where')).toHaveText('→ Venus');
  // undo puts it back
  await undo(app);
  await expect(label(app, 'Red Guard')).toContainText('×3');
});

test('a ship of a fleet that is sent somewhere leaves it, and the line says so', async ({ app }) => {
  const d = pond();
  d.objects[1].motion = { kind: 'colocated', parent: 'f1', joined: true };
  await load(app, d);
  await pick(app, 's1');
  await expect(app.locator('#inspector')).toContainText('In Red Guard');
  await expect(app.locator('#command-bar [data-c="goto"]')).toHaveAttribute('title', /Ares leaves Red Guard by that/);
  await app.keyboard.press('g');
  await pick(app, 'earth');
  await expect(toast(app, 'Ares has left Red Guard.')).toBeVisible();
  await expect(label(app, 'Ares')).toHaveCount(1);
  expect((await objectByName(app, 'Ares')).motion.stops.map((s) => s.ref)).toEqual(['f1', 'mars', 'earth']);
});

test('fleets are attached: one mark with both names, the course is the leader\'s, striped bars; then detached', async ({ app }) => {
  await load(app, { ...pond(), factions: [{ id: 'm', name: 'Mars Republic', color: '#f0607e', notes: '' }, { id: 'n', name: 'Navy', color: '#ff9447', notes: '' }], objects: pond().objects.map((o) => (o.id === 'f1' ? { ...o, faction: 'm' } : o.id === 'f2' ? { ...o, faction: 'n' } : o)) });
  await openList(app);
  await pick(app, 'f2');
  await app.locator('#inspector [data-act="join"]').click();
  const dlg = app.locator('dialog[open]');
  await dlg.locator('.fc-row', { hasText: 'Red Guard' }).locator('input').check();
  await dlg.getByRole('button', { name: 'Attach' }).click();
  await expect(toast(app, 'Grey Squadron travels with Red Guard from now on. Red Guard sets the course.')).toBeVisible();
  const name = label(app, 'Red Guard');
  await expect(name).toHaveCount(1);
  await expect(name).toContainText('Red Guard+ ❖Grey Squadron');
  await expect(name.locator('.glyph').nth(1)).toHaveAttribute('style', /#ff9447/);
  await expect(app.locator('#command-bar')).toContainText('travels with Red Guard, which sets the course');
  await app.keyboard.press('g');
  await expect(toast(app, 'Detach it first, or send Red Guard')).toBeVisible();
  await expect(objectRow(app, 'Grey Squadron').locator('.row-where')).toHaveText('with Red Guard');
  // a click on the second name selects the second fleet; the leader is sent, and both go
  await pick(app, 'f1');
  await app.keyboard.press('g');
  await pick(app, 'jupiter');
  await openTimeline(app);
  await expect(app.locator('.tl-row.lane[data-lane="f2"] .tl-bar.shared')).toHaveCount(1);
  await expect(app.locator('.tl-row.lane[data-lane="f2"]')).toContainText('with Red Guard');
  await expect(app.locator('.tl-next')).toContainText('Under way: 2 fleets');
  await set(app, { jd: T0 + 20 });
  await label(app, 'Grey Squadron').locator('.label-more').click();
  await expect.poll(() => state(app, 'selection')).toBe('f2');
  await app.locator('#command-bar [data-c="detach"]').click();
  await expect(toast(app, 'Grey Squadron has left Red Guard. It goes on to Jupiter')).toBeVisible();
  await expect(app.locator('.tl-row.lane[data-lane="f2"] .tl-bar:not(.shared)')).toHaveCount(1);
});

test('deleting a fleet: the question names its ships in one line and nothing moves', async ({ app }) => {
  await load(app, war);
  await pick(app, 'fl-second-fleet');
  const places = () => app.evaluate(() => { const { api, store } = window.__ssm, s = store.get(); return s.objects.filter((o) => o.id !== 'fl-second-fleet').map((o) => [o.id, ...[0, 9, 33, 90].map((d) => api.positionOf(o.id, s.jd + d, s.ctx))]); });
  // (every trip worked out in the background first: the places are then final)
  let before = await places(), then = null;
  await expect.poll(async () => { then = before; await app.waitForTimeout(600); before = await places(); return JSON.stringify(before) === JSON.stringify(then); }, { timeout: 30000 }).toBe(true);
  await app.locator('#inspector').getByText('Details').click();
  await app.locator('#inspector [data-act="delete"]').click();
  const ask = app.locator('dialog[open]');
  await expect(ask).toContainText('14 other things depend on Second Fleet. Only Second Fleet goes; nothing else moves:');
  await expect(ask.locator('li')).toHaveText(['14 ships (Harrier, Kestrel, Osprey, Merlin, Peregrine and 9 more) stay, each as a ship on its own, with the trips and dates it had in the fleet, in the faction of the fleet.']);
  await ask.getByRole('button', { name: 'Delete' }).click();
  const after = await places();
  let worst = 0;
  before.forEach((b, i) => b.slice(1).forEach((p, k) => { const q = after[i][k + 1]; worst = Math.max(worst, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) * 149597870.7); }));
  expect(worst, 'km').toBeLessThan(1e-3);
});

test('the war: folded in the list, one line per faction where names pile up, a list behind it, and lanes that fold', async ({ app }) => {
  await load(app, war);
  await openList(app);
  await expect(app.locator('.faction-row')).toHaveCount(5);
  await expect(app.locator('.faction-row').first()).toContainText('Navy57 ships');
  await expect(app.locator('#object-list .row.custom:visible')).toHaveCount(0);
  await app.locator('.faction-row').first().click();
  await expect(app.locator('#object-list .row.custom:visible')).toHaveCount(4 + 6 + 3);
  await app.locator('[data-foldall]').click();
  await expect(app.locator('#object-list .row.custom:visible')).toHaveCount(0);
  // hide a whole faction with one click, and show it again
  await app.locator('.faction-row').first().locator('.eye').click();
  await expect(app.locator('.label-pile:visible', { hasText: 'Navy' })).toHaveCount(0);
  await app.locator('.faction-row').first().locator('.eye').click();
  const navy = app.locator('.label-pile:visible', { hasText: 'Navy' });
  await expect(navy).toHaveText(['Navy×32']);
  await navy.click();
  const pop = app.locator('.pile-pop');
  await expect(pop).toContainText('At Earth');
  await expect(pop.locator('.pp-row.in')).toHaveCount(9);
  await expect(pop).toContainText('First Fleet×20 leaves 2027-02-02');
  await pop.locator('.pp-row', { hasText: 'Home Guard' }).click();
  await expect.poll(() => state(app, 'selection')).toBe('fl-home-guard');
  await expect(pop).toBeHidden();
  // selecting opens the faction in the list; what is selected steps out of the pile
  await expect(objectRow(app, 'Home Guard')).toBeVisible();
  await expect(label(app, 'Home Guard')).toHaveCount(1);
  await openTimeline(app);
  await expect(app.locator('.tl-row.group')).toHaveCount(5);
  await expect(app.locator('.tl-row.lane')).toHaveCount(0);
  await app.locator('.tl-row.group .tl-fold').first().click();
  await expect(app.locator('.tl-row.lane').first()).toContainText('First Fleet×20');
  await app.locator('.tl-row.lane .tl-tw[data-fold="fl-second-fleet"]').click();
  await expect(app.locator('.tl-row.ships').first()).toContainText('Harrier');
  await expect(app.locator('.tl-next')).toContainText('Under way: 5 fleets and 7 ships');
});

test('one filter for the list, the view and the timeline; a plain sign, and one click clears it', async ({ app }) => {
  await load(app, war);
  await openList(app);
  await openTimeline(app);
  await app.evaluate(() => window.__ssm.store.set({ selection: 'fl-first-fleet' })); // (without going there: the whole war stays in view)
  await app.locator('#btn-filter').click();
  await app.locator('#filter-menu [data-kind="faction"]', { hasText: 'Mars Republic' }).click();
  await expect(app.locator('#filter-pill')).toContainText('Only Mars Republic');
  expect(await state(app, 'selection'), 'what is not shown is not selected').toBeNull();
  await expect(app.locator('.faction-row')).toHaveCount(1);
  await expect(objectRow(app, 'Red Guard')).toBeVisible();
  await expect.poll(async () => (await app.locator('.label-custom:visible').allTextContents()).filter((t) => !/Mars Republic×20|Phobos Squadron|Cydonia/.test(t))).toEqual([]);
  await expect(label(app, 'Mars Republic')).toHaveCount(1);
  await expect(label(app, 'Navy')).toHaveCount(0);
  await expect(app.locator('.tl-row.group')).toHaveText([/Mars Republic/]);
  const shown = await app.locator('.tl-event').evaluateAll((l) => l.map((e) => e.getAttribute('style').match(/--c:\s*([^;]+)/)[1]));
  expect(new Set(shown)).toEqual(new Set(['#f0607e']));
  // by place: what is at Ceres, and on the way there
  await app.locator('#btn-filter').click();
  await app.locator('#filter-menu [data-kind="place"]', { hasText: 'Ceres' }).click();
  await expect(label(app, 'Third Fleet')).toHaveCount(1);
  await expect(label(app, 'First Fleet')).toHaveCount(0);
  // by tag
  await app.locator('#btn-filter').click();
  await app.locator('#filter-menu [data-kind="tag"]', { hasText: 'Smuggler' }).click();
  await expect(app.locator('.label-custom:visible')).toHaveText([/Marl/]);
  await app.locator('#filter-pill').click();
  await expect(app.locator('#filter-pill')).toBeHidden();
  await expect(app.locator('.faction-row')).toHaveCount(5);
});

test('a fleet that is set aside: one message that names it, a sign on its faction and on it, its ships under it as before', async ({ app }) => {
  const doc = structuredClone(war);
  doc.objects.find((o) => o.id === 'fl-first-fleet').motion = { kind: 'colocated', parent: 'gone-for-good', label: 'Docked' };
  await load(app, doc);
  const said = app.locator('dialog.set-aside-dialog');
  await expect(said).toContainText('21 objects are set aside');
  await expect(said.locator('li')).toHaveCount(2);
  await expect(said.locator('li').nth(1)).toContainText('and 15 more: all depend on First Fleet, which is set aside');
  await said.locator('[data-a="close"]').click();
  await openList(app);
  const navy = app.locator('.faction-row', { hasText: 'Navy' });
  await expect(navy.locator('.row-warn')).toHaveAttribute('title', /^21 objects in it are set aside/);
  await expect(app.locator('.faction-row', { hasText: 'Belt Union' }).locator('.row-warn')).toBeHidden();
  await navy.click();
  await expect(objectRow(app, 'First Fleet').locator('.row-warn')).toBeVisible();
  await expect(objectRow(app, 'Resolute')).toBeHidden(); // (in its fleet)
  await app.locator('[data-wrap="fl-first-fleet"] > .row [data-fold]').click();
  await expect(objectRow(app, 'Resolute').locator('.row-warn')).toBeVisible();
});

test('a fleet stands for its ships where things are listed one by one: the table of distances', async ({ app }) => {
  await load(app, war);
  const single = await app.evaluate(() => { const s = window.__ssm.store.get(); return s.objects.filter((o) => o.type === 'fleet' || !o.motion.joined).length; });
  expect(single).toBeLessThan(60);
  await app.evaluate(() => { window.__ssm.store.set({ detail: 'full' }); window.__ssm.app.pick('fl-second-fleet'); });
  await app.locator('#inspector [data-tab="distances"]').click();
  const rows = app.locator('#inspector .dist-table tbody tr');
  await expect(rows.filter({ hasText: 'First Fleet' })).toHaveCount(1);
  await expect(rows.filter({ hasText: 'Resolute' })).toHaveCount(0);
  await expect(rows.filter({ hasText: 'First Fleet' }).locator('.dot')).toHaveAttribute('style', /#ff9447/);
});

test('an event may belong to a faction and a place; one made under a filter belongs to it', async ({ app }) => {
  await load(app, { ...pond(), factions: [{ id: 'm', name: 'Mars Republic', color: '#f0607e', notes: '' }] });
  await openTimeline(app);
  await app.locator('[data-a="list"]').click();
  await app.locator('dialog[open] tr', { hasText: 'The parley' }).getByTitle('Edit').click();
  await app.locator('[data-e="faction"]').selectOption({ label: 'Mars Republic' });
  await app.locator('[data-e="place"]').selectOption({ label: 'Phobos' });
  await app.locator('dialog[open] [data-a="save"]').click();
  await expect(app.locator('dialog[open] tr', { hasText: 'The parley' })).toContainText('Mars Republic · Phobos');
  expect((await state(app, 'events'))[0]).toMatchObject({ faction: 'm', place: 'phobos', color: '#ffcc66' });
  await app.locator('dialog[open] [data-a="close"]').click();
  await expect(app.locator('.tl-event').first()).toHaveAttribute('style', /#f0607e/);
  await set(app, { filter: { kind: 'place', id: 'mars' } });
  await expect(app.locator('.tl-event')).toHaveCount(1);
  await app.locator('[data-a="add"]').first().click();
  await app.locator('dialog[open] [data-e="title"]').fill('Raid');
  await app.locator('dialog[open] [data-a="save"]').click();
  expect((await state(app, 'events')).find((e) => e.title === 'Raid').place).toBe('mars');
});

test('the form keeps what it does not show, leaves stays in a fleet alone, and refuses to turn a fleet with ships into something else', async ({ app }) => {
  const d = pond();
  d.factions = [{ id: 'm', name: 'Mars Republic', color: '#f0607e', notes: '' }];
  d.objects[0].faction = 'm';
  d.objects[1] = { ...d.objects[1], motion: { kind: 'route', profile: 'thrust', accelG: 0.02, stops: [{ ref: null, kind: 'hold', motion: { kind: 'colocated', parent: 'mars', label: 'Docked' }, arriveJd: null, departJd: T0 - 5 }, { ref: 'f1', joined: true, arriveJd: T0 - 5, departJd: T0 - 1, leg: { profile: 'linear' } }, { ref: 'mars', arriveJd: T0 - 1, departJd: null, left: true, leg: { profile: 'linear' } }] } };
  d.objects[2].motion = { kind: 'colocated', parent: 'f1', joined: true };
  await load(app, d);
  const motions = () => app.evaluate(() => window.__ssm.store.get().objects.map((o) => [o.motion, o.faction ?? null]));
  const before = await motions();
  for (const id of ['s1', 's2', 'f1']) {
    await app.evaluate((x) => window.__ssm.app.openEditor(x), id);
    await app.locator('dialog[open] textarea[data-k="notes"]').fill('Seen to.');
    await app.locator('dialog[open] [data-a="save"]').click();
    await expect(app.locator('dialog[open]')).toHaveCount(0);
  }
  expect(await motions()).toEqual(before);
  await app.evaluate(() => window.__ssm.app.openEditor('f1'));
  await app.locator('dialog[open] [data-k="type"]').selectOption('ship');
  await expect(app.locator('dialog[open] [data-f="summary"]')).toContainText('it stays a fleet');
  await app.keyboard.press('Escape');
  // a trip on from where it left the fleet, added in the form
  await app.evaluate(() => window.__ssm.app.openEditor('s1'));
  await app.locator('dialog[open] summary', { hasText: 'Advanced' }).click();
  await app.locator('dialog[open] [data-f="addstop"]').click();
  await app.locator('dialog[open] [data-a="save"]').click();
  await expect(app.locator('dialog[open]')).toHaveCount(0);
  const stops = (await objectByName(app, 'Ares')).motion.stops;
  expect(stops.map((s) => s.ref)).toEqual([null, 'f1', 'mars', 'earth']);
  expect(stops[2].departJd).toBeCloseTo(T0 + 6, 3);
});

test('ships selected together are made into a fleet', async ({ app }) => {
  const d = pond();
  d.objects[3].motion.parent = 'mars';
  await load(app, d);
  await pick(app, 's1');
  await app.evaluate(() => { window.__ssm.store.set({ multiSelection: ['s2', 's3'] }); });
  await app.locator('#inspector [data-act="new-fleet"]').click();
  await app.locator('dialog[open] input').fill('Third Fleet');
  await app.locator('dialog[open] [data-a="ok"]').click();
  await expect(toast(app, 'Third Fleet is formed at Mars with 3 ships, from this date on.')).toBeVisible();
  await expect(label(app, 'Third Fleet')).toContainText('×3');
  expect((await objectByName(app, 'Third Fleet')).existsFromJd).toBe(T0);
});

test('before factions are first saved the scenario as it was is kept, and a line says where; an older copy that dropped them is made good', async ({ app }) => {
  test.setTimeout(120_000);
  await load(app, pond());
  await app.waitForTimeout(900); // (saved as it is)
  await openList(app);
  await app.locator('[data-tab="factions"]').click();
  await app.locator('#faction-panel [data-a="new"]').click();
  await app.keyboard.type('Navy');
  await expect(toast(app, 'The scenario as it was before is kept as a copy')).toBeVisible();
  await app.locator('#faction-panel [data-a="add"]').click();
  await app.locator('.fp-add label', { hasText: 'Venturer' }).locator('input').check();
  await app.locator('.fp-add [data-a="add-ok"]').click();
  await app.waitForTimeout(900);
  // what an older copy of the tool does with it: each object anew from the fields it knows
  await app.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('ssm.scenario.v1'));
    if (d.factions?.length !== 1) throw new Error('the faction was not saved');
    delete d.factions;
    for (const o of d.objects) { delete o.faction; delete o.factionWas; }
    const set = Storage.prototype.setItem;
    set.call(localStorage, 'ssm.scenario.v1', JSON.stringify(d));
    Storage.prototype.setItem = () => {}; // (this page saves nothing more)
  });
  await reloadApp(app);
  await expect(toast(app, 'They have been put back: 1 faction, 1 object.')).toBeVisible();
  expect((await state(app, 'factions')).map((f) => f.name)).toEqual(['Navy']);
  expect((await objectByName(app, 'Venturer')).faction).toBeTruthy();
});
