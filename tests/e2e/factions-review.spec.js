// The review of factions and fleets (2026-12-25), on the page: one test for each finding he would see (M1 to M4, m6 to m13, c14, c15), and
// what the review itself had not tried. (What lies below the page: tests/numeric/factions-review.test.mjs.)
import { test, expect, state, openList, openTimeline, toast, objectRow } from './helpers.js';
import { installPretendBrowser } from '../lib/pretend-browser.mjs';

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
const load = async (page, doc) => { await page.evaluate((d) => { window.__ssm.applyScenario(d, 'replace'); window.__ssm.app.afterScenarioLoad(); }, doc); await page.waitForTimeout(500); };
const set = (page, patch) => page.evaluate((p) => window.__ssm.store.set(p), patch);
const pick = (page, id) => page.evaluate((x) => window.__ssm.app.pick(x), id);
const obj = (page, id) => page.evaluate((x) => window.__ssm.store.get().objects.find((o) => o.id === x) ?? null, id);
const act = (page, a) => page.locator(`#inspector-body [data-act="${a}"]`).first();
const dialog = (page) => page.locator('dialog.fleet-modal');
const also = (page) => dialog(page).locator('[data-f="also"]');
const row = (page, name) => dialog(page).locator('.fc-row', { hasText: name }).locator('input');
const ok = (page) => dialog(page).locator('[data-a="ok"]');
const FACTIONS = [{ id: 'n', name: 'Navy', color: '#ff9447', notes: '' }, { id: 'm', name: 'Mars Republic', color: '#f0607e', notes: '' }, { id: 'b', name: 'Belt Union', color: '#4fd18b', notes: '' }];
const at = (parent) => ({ kind: 'colocated', parent, label: 'Docked' }), inFleet = (id) => ({ kind: 'colocated', parent: id, joined: true });
/** A course of straight legs, so that no solver is needed: [world, arrives, leaves] (days from T0). */
const course = (...stops) => ({ kind: 'route', profile: 'linear', stops: stops.map(([ref, a, d]) => ({ ref, arriveJd: a == null ? null : T0 + a, departJd: d == null ? null : T0 + d })) });
const thing = (id, name, motion, x = {}) => ({ id, name, type: 'ship', color: '#8fb8ff', notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true, drive: { kind: 'torch', accelG: 0.02 }, motion, ...x });
/** A small scenario: two fleets and four ships at Earth, some with trips ahead. */
const small = () => ({ version: 1, name: 'The Pond', events: [{ id: 'e0', jd: T0 - 9, title: 'The parley', notes: '', color: '#ffcc66', faction: 'n' }, { id: 'e1', jd: T0 - 4, title: 'The quarrel', notes: '', color: '#ffcc66' }], factions: FACTIONS,
  objects: [thing('h', 'Home Guard', at('earth'), { type: 'fleet', faction: 'n' }), thing('r', 'Red Guard', at('earth'), { type: 'fleet', faction: 'm' }),
    thing('a', 'Ardent', course(['earth', null, 10], ['mars', 60, 70], ['ceres', 150, null])), thing('e', 'Hermes', course(['earth', null, 20], ['mars', 80, null])), thing('p', 'Pennant', at('earth'), { faction: 'm' }), thing('q', 'Quail', at('earth')), thing('v', 'Venturer', at('venus'), { faction: 'b' })],
  view: { jd: T0, focus: 'sun', selection: null, cameraDistance: 3.5 } });

test('M1: every way of putting a ship in a fleet names the trips it takes off beforehand, with Cancel as the default, and says so afterwards', async ({ app }) => {
  await load(app, small());
  await openList(app);
  const before = await obj(app, 'a');
  // New fleet…
  await app.locator('[data-tab="factions"]').click();
  await app.locator('#faction-panel [data-a="new-fleet"]').click();
  await row(app, 'Quail').check();
  await expect(also(app)).toBeHidden();
  await expect(ok(app)).toHaveClass(/primary/);
  await row(app, 'Ardent').check();
  await row(app, 'Hermes').check();
  await expect(also(app)).toContainText('These planned trips are taken off:');
  await expect(also(app).locator('li')).toHaveText(['Ardent: Earth → Mars → Ceres', 'Hermes: Earth → Mars']);
  await expect(dialog(app).locator('[data-a="cancel"]')).toHaveClass(/primary/);
  await expect(ok(app)).not.toHaveClass(/primary/);
  await dialog(app).locator('.fc-newname input').fill('Third Fleet');
  await app.keyboard.press('Enter'); // (the default: nothing is done)
  await expect(dialog(app)).toHaveCount(0);
  expect(await obj(app, 'a')).toEqual(before);
  for (const start of [false, true]) {
    await app.locator('#faction-panel [data-a="new-fleet"]').click();
    if (start) await dialog(app).locator('input[value="start"]').check();
    await row(app, 'Ardent').check();
    await expect(also(app).locator('li')).toHaveText(['Ardent: Earth → Mars → Ceres']);
    await ok(app).click();
    await expect(toast(app, 'is formed at Earth')).toContainText('Taken off: Ardent (Earth → Mars → Ceres).');
    await app.keyboard.press('Control+z');
    expect(await obj(app, 'a')).toEqual(before);
  }
  // Add ships… (from this date on, and from the beginning)
  for (const start of [false, true]) {
    await pick(app, 'h');
    await act(app, 'add-ships').click();
    if (start) await dialog(app).locator('input[value="start"]').check();
    await row(app, 'Hermes').check();
    await expect(also(app)).toContainText('Hermes: Earth → Mars');
    await ok(app).click();
    await expect(toast(app, 'Hermes is in Home Guard').last()).toContainText('Taken off: Hermes (Earth → Mars).');
    await app.keyboard.press('Control+z');
  }
  // Put in a fleet…
  await pick(app, 'a');
  await act(app, 'join').click();
  await row(app, 'Home Guard').check();
  await expect(also(app)).toContainText('Ardent: Earth → Mars → Ceres');
  await expect(dialog(app).locator('[data-a="cancel"]')).toHaveClass(/primary/);
  await dialog(app).locator('[data-a="cancel"]').click();
  // several ships selected: Make a fleet of them…
  await set(app, { selection: 'a', multiSelection: ['e'] });
  await app.locator('[data-act="new-fleet"]').click();
  await expect(also(app).locator('li')).toHaveText(['Ardent: Earth → Mars → Ceres', 'Hermes: Earth → Mars']);
  await ok(app).click();
  await expect(toast(app, 'New fleet is formed at Earth with 2 ships')).toBeVisible();
  const made = await state(app, 'selection');
  expect((await obj(app, made)).type).toBe('fleet');
  await expect(act(app, 'all-ships')).toBeVisible();
});

test('M2: a ship put in a fleet "from the day it was formed" is there before that day, by itself, in the list, the view and its panel', async ({ app }) => {
  await load(app, small());
  await openList(app);
  await set(app, { jd: T0 + 2 });
  await app.locator('[data-tab="factions"]').click();
  await app.locator('#faction-panel [data-a="new-fleet"]').click();
  await row(app, 'Pennant').check();
  await ok(app).click();
  await expect(dialog(app)).toHaveCount(0);
  const fleet = await state(app, 'selection');
  await set(app, { jd: T0 + 5 });
  await act(app, 'add-ships').click();
  await expect(dialog(app).locator('.fc-when')).toContainText('From the day it was formed (2026-12-25; for ships that were where it was on that day)');
  await dialog(app).locator('input[value="start"]').check();
  await row(app, 'Quail').check();
  await expect(also(app)).toContainText('Quail becomes Mars Republic from 2026-12-25 on, and stays so after leaving it.');
  await ok(app).click();
  await expect(toast(app, 'Quail is in New fleet, from 2026-12-25 on, the day it was formed')).toBeVisible();
  await set(app, { jd: T0 });
  await pick(app, 'q');
  await expect(app.locator('#inspector')).toContainText('Quail');
  await expect(app.locator('#inspector')).not.toContainText('exist');
  await expect(app.locator('#inspector')).toContainText('joins New fleet');
  await expect(app.locator('.label-custom:visible', { hasText: 'Quail' })).toHaveCount(1);
  await set(app, { jd: T0 + 5 });
  await expect(app.locator('#inspector')).toContainText('In New fleet');
  expect(fleet).toBeTruthy();
});

test('M3: a change of faction keeps the later one and says so; leaving a faction asks the same two choices, in the panel and with the ✕', async ({ app }) => {
  await load(app, small());
  await openList(app);
  const select = app.locator('#inspector-body select[data-faction]'), history = () => app.evaluate(() => { const o = window.__ssm.store.get().objects.find((x) => x.id === 'v'); return [(o.factionWas ?? []).map((w) => `${w.faction}<${w.until - 2461397.5}`).join(' '), o.faction ?? null]; });
  await pick(app, 'v');
  await set(app, { jd: T0 + 200 });
  await select.selectOption({ label: 'Navy' });
  await dialog(app).locator('[data-a="date"]').click();
  await set(app, { jd: T0 + 100 });
  await select.selectOption({ label: 'Mars Republic' });
  await expect(dialog(app)).toContainText('until 2027-07-11');
  await expect(dialog(app)).toContainText('The days before keep Belt Union.');
  await expect(dialog(app)).toContainText('From 2027-07-11 on it is in Navy, as noted.');
  await expect(dialog(app)).toContainText('The change noted for 2027-07-11 is forgotten.');
  await dialog(app).locator('[data-a="date"]').click();
  await expect(toast(app, 'Venturer is in Mars Republic from 2027-04-02 until 2027-07-11.')).toBeVisible();
  expect(await history()).toEqual(['b<100 m<200', 'n']);
  // out of it: asked too, and noted by date
  await set(app, { jd: T0 + 150 });
  await select.selectOption({ label: 'In no faction' });
  await expect(dialog(app)).toContainText('Since when is it in no faction?');
  await dialog(app).locator('[data-a="date"]').click();
  expect(await history()).toEqual(['b<100 m<150 null<200', 'n']);
  await expect(app.locator('#inspector')).toContainText('Later');
  // the ✕ in the faction's list
  await set(app, { jd: T0 + 210 });
  await app.locator('[data-tab="factions"]').click();
  await app.locator('.fp-card[data-f="n"] .fp-name').click();
  await app.locator('[data-out="v"]').click();
  await expect(dialog(app)).toContainText('Venturer is in Navy on this date.');
  await dialog(app).locator('[data-a="cancel"]').click();
  expect(await history()).toEqual(['b<100 m<150 null<200', 'n']);
  await app.locator('[data-out="v"]').click();
  await dialog(app).locator('[data-a="date"]').click();
  expect(await history()).toEqual(['b<100 m<150 null<200 n<210', null]);
});

test('M4: put in the wrong fleet and taken out at once: all as before; otherwise it stays with the fleet\'s faction, and that is said', async ({ app }) => {
  await load(app, small());
  const before = await obj(app, 'p');
  await pick(app, 'p');
  await act(app, 'join').click();
  await row(app, 'Home Guard').check();
  await expect(also(app)).toContainText('In a fleet a ship has the fleet’s faction: Pennant becomes Navy from 2026-12-23 on, and stays so after leaving it.');
  await ok(app).click();
  await expect(toast(app, 'Pennant is in Home Guard')).toBeVisible();
  await act(app, 'detach').click();
  await expect(toast(app, 'Pennant has left Home Guard')).toContainText('It is in Mars Republic, as before.');
  expect(await obj(app, 'p')).toEqual(before);
  await act(app, 'join').click();
  await row(app, 'Home Guard').check();
  await ok(app).click();
  await set(app, { jd: T0 + 3 });
  await act(app, 'detach').click();
  await expect(toast(app, 'It stays with Navy.')).toContainText('Pennant has left Home Guard. It stays at Earth. It stays with Navy.');
});

test('m6: in the war no mark is without a name or a count; fleets are always named; a count opens the list of what it stands for', async ({ app }) => {
  await load(app, war);
  await set(app, { sidebarCollapsed: true });
  const look = () => app.evaluate(() => {
    const v = window.__ssm.app.view, by = window.__ssm.store.get().ctx.byId, own = v.items.filter((i) => (i.kind === 'custom' || i.kind === 'pile') && i.visible && !i.behind && i.x > 0 && i.x < innerWidth && i.y > 0 && i.y < innerHeight);
    const counted = new Set([...document.querySelectorAll('.label-here:not([hidden])')].flatMap((e) => v.hereAt?.(e.dataset.id) ?? []));
    return { marks: own.length, silent: own.filter((i) => !i.label.visible && !counted.has(i.id)).map((i) => by.get(i.id)?.name ?? i.id), fleets: own.filter((i) => by.get(i.id)?.type === 'fleet' && !i.label.visible).length };
  });
  for (const look3d of ['scenic', 'chart']) {
    await set(app, { look: look3d });
    await app.waitForTimeout(600);
    const r = await look();
    expect(r.marks).toBeGreaterThan(15);
    expect(r.silent).toEqual([]);
    expect(r.fleets).toBe(0);
  }
  await expect(app.locator('.label-custom:visible', { hasText: 'Second Fleet' })).toHaveText(/Second Fleet.*×14/);
  // where names still have no room there is a count, and it opens
  await app.setViewportSize({ width: 1100, height: 600 });
  await app.waitForTimeout(600);
  expect((await look()).silent).toEqual([]);
  const count = app.locator('.label-here:visible').first();
  await expect(count).toHaveText(/^\+\d+$/);
  const n = Number((await count.textContent()).slice(1));
  await count.click();
  await expect(app.locator('.pile-pop .pp-row')).toHaveCount(n);
  await app.locator('.pile-pop .pp-row').first().click();
  await expect.poll(() => state(app, 'selection')).not.toBeNull();
});

test('m7 and m9: "Only Mars" is one thing in the list, on the timeline and in the line above; the same thing has the same number, and says what is counted', async ({ app }) => {
  await load(app, war);
  await openList(app);
  await openTimeline(app);
  // the numbers
  await app.locator('#btn-filter').click();
  await expect(app.locator('#filter-menu [data-kind="faction"]', { hasText: 'Navy' })).toContainText('57 ships');
  await app.locator('#filter-menu [data-kind="faction"]', { hasText: 'Navy' }).click();
  await expect(app.locator('#object-list .group-toggle').first()).toContainText('Only Navy64 things');
  await expect(app.locator('.faction-row').first()).toContainText('57 ships');
  await expect(app.locator('.tl-next')).toContainText('Under way: 2 fleets and 2 ships');
  await expect(app.locator('.tl-row.group .tl-n').first()).toHaveText('2 fleets and 2 ships under way');
  await app.locator('[data-tab="factions"]').click();
  await expect(app.locator('.fp-card[data-f="f-navy"]')).toContainText('4 fleets, 57 ships, 3 bases and stations');
  await expect(app.locator('.fp-card[data-f="f-navy"] .fp-now')).toHaveText('at Earth 32 ships · 2 fleets and 2 ships under way (25 ships in all)');
  // the place
  await app.locator('[data-tab="objects"]').click();
  await app.locator('#btn-filter').click();
  await app.locator('#filter-menu [data-kind="place"]', { hasText: 'Mars' }).click();
  const r = await app.evaluate(() => {
    const { store, app: a } = window.__ssm, s = store.get(), jd = s.jd, bars = [...document.querySelectorAll('.tl-block')].map((e) => e.dataset.tip);
    return { next: document.querySelector('.tl-next').innerText, bars, jd, ok: !!a };
  });
  expect(r.next).toMatch(/at Mars/);
  expect(r.next).not.toMatch(/at Earth|→ Earth/);
  await app.locator('[data-foldall]').click();
  await expect(objectRow(app, 'Second Fleet')).toBeVisible();
  await expect(app.locator('#object-list .row.custom', { hasText: 'Phobos Squadron' })).toHaveCount(0);
  for (let k = 0; k < 5; k++) await app.evaluate(() => document.querySelector('.tl-row.group .tl-fold[aria-expanded="false"]')?.click());
  const to = await app.locator('.tl-bar').evaluateAll((l) => l.map((e) => e.getAttribute('aria-label')));
  expect(to.length).toBeGreaterThan(3);
  expect(to.filter((t) => !/→ Mars/.test(t))).toEqual([]);
});

test('m10: a search says what the filter hides, and shows it with one click; what is selected is always drawn', async ({ app }) => {
  await load(app, war);
  await openList(app);
  await set(app, { filter: { kind: 'faction', id: 'f-navy' } });
  const box = app.locator('#sidebar input[type="search"]'), none = app.locator('#search-none');
  await box.fill('Ares');
  await expect(none).toContainText('Ares is hidden by the filter (Only Navy).');
  await expect(none).not.toContainText('Nothing matches');
  await none.locator('button').click();
  await expect(objectRow(app, 'Ares')).toBeVisible();
  expect(await state(app, 'filter')).toBeNull();
  await box.fill('zzz');
  await expect(none).toContainText('Nothing matches “zzz”.');
  await box.fill('');
  await set(app, { filter: { kind: 'faction', id: 'f-navy' } });
  await pick(app, 'fl-phobos-squadron');
  await expect(app.locator('.label-custom.selected:visible')).toContainText('Phobos Squadron');
});

test('m11: on both lanes a trip made together is striped in the colours of both fleets and says who travels with whom', async ({ app }) => {
  const doc = small();
  doc.objects[1].motion = course(['earth', null, 30], ['mars', 90, null]);
  await load(app, doc);
  await pick(app, 'h');
  await act(app, 'join').click();
  await row(app, 'Red Guard').check();
  await ok(app).click();
  await openTimeline(app);
  await app.evaluate(() => document.querySelectorAll('.tl-row.group .tl-fold[aria-expanded="false"]').forEach((b) => b.click()));
  for (const [lane, other] of [['h', 'Red Guard'], ['r', 'Home Guard']]) {
    const line = app.locator(`.tl-row.lane[data-lane="${lane}"]`), bar = line.locator('.tl-bar');
    await expect(bar).toHaveCount(1);
    await expect(bar).toHaveAttribute('aria-label', new RegExp(`with ${other}`));
    await expect(line.locator('.tl-head')).toContainText(`with ${other}`);
    const stripes = await bar.locator('.tl-stripes').getAttribute('style');
    expect(stripes).toContain('#ff9447');
    expect(stripes).toContain('#f0607e');
  }
});

test('m12 and m13: damaged faction data is named and kept; a file an older version has saved gets its factions back on import, if he likes', async ({ app }) => {
  await load(app, small());
  await app.waitForTimeout(1500); // (saved, with the record beside it)
  const older = await app.evaluate(() => { const d = JSON.parse(localStorage.getItem('ssm.scenario.v1')); delete d.factions; for (const x of [...d.objects, ...d.events]) { delete x.faction; delete x.factionWas; delete x.place; } return JSON.stringify(d); });
  const file = (name, text) => ({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
  await app.evaluate(() => window.__ssm.app.openImport());
  const box = app.locator('dialog.modal', { hasText: 'Import scenario' });
  await box.locator('[data-f="file"]').setInputFiles(file('pond.solarsystem.json', older));
  await expect(box.locator('[data-f="preview"]')).toContainText('last saved by an older version of the tool, which does not know factions');
  await expect(box.locator('[data-f="back"]')).toBeChecked();
  await box.locator('[data-a="replace"]').click();
  await app.locator('dialog.modal', { hasText: 'Replace scenario' }).locator('[data-a="ok"]').click();
  await expect(toast(app, 'with its 3 factions put back')).toBeVisible();
  expect((await state(app, 'factions')).map((f) => f.name)).toEqual(['Navy', 'Mars Republic', 'Belt Union']);
  expect((await obj(app, 'p')).faction).toBe('m');
  // damaged
  const hurt = JSON.parse(JSON.stringify(small()));
  hurt.objects[4].faction = 'nowhere';
  hurt.name = 'Hurt';
  await app.evaluate(() => window.__ssm.app.openImport());
  await box.locator('[data-f="file"]').setInputFiles(file('hurt.solarsystem.json', JSON.stringify(hurt)));
  await expect(box.locator('[data-f="preview"]')).toContainText('Pennant is in a faction that is not in this scenario');
  await box.locator('[data-a="close"]').click();
});

test('c14 and c15: the notice about older versions says what is true, once; the question before deleting a faction reads as a sentence', async ({ app }) => {
  const doc = small();
  doc.factions = []; doc.events = []; for (const o of doc.objects) delete o.faction;
  await load(app, doc);
  await app.waitForTimeout(1200);
  await pick(app, 'q');
  await act(app, 'join').click();
  await row(app, 'Home Guard').check();
  await ok(app).click();
  const notice = app.locator('.toast', { hasText: 'is kept as a copy' });
  await expect(notice).toContainText('An older version of the tool shows the ships docked at their fleet, and keeps them there.');
  await expect(notice).not.toContainText('drops the factions');
  await app.evaluate(() => document.querySelectorAll('.toast').forEach((e) => e.remove()));
  await app.keyboard.press('Control+z');
  await app.keyboard.press('Control+y');
  await app.waitForTimeout(900);
  await expect(notice).toHaveCount(0);
  await load(app, small());
  await openList(app);
  await app.locator('[data-tab="factions"]').click();
  await app.locator('.fp-card[data-f="n"] .fp-name').click();
  await app.locator('#faction-panel [data-a="delete"]').click();
  await expect(app.locator('dialog.modal')).toContainText('1 fleet with its ships is then in no faction');
  await app.keyboard.press('Escape');
});

// ------------------------------------------------------------------ what the review had not tried

test('on each side of a dated change of faction the view, the list and the timeline have the colour of that time', async ({ app }) => {
  const doc = small();
  doc.objects[1] = { ...doc.objects[1], motion: course(['earth', null, 10], ['mars', 60, 90], ['earth', 150, null]), faction: 'b', factionWas: [{ until: T0 + 75, faction: 'm' }] };
  await load(app, doc);
  await openList(app);
  await openTimeline(app);
  const seen = () => app.evaluate(() => { const v = window.__ssm.app.view, e = v._debug.custom.entries.get('r'); return { mark: `#${e.marker.material.color.getHexString()}`, dot: document.querySelector('#object-list .row[data-id="r"] .glyph').style.color, bars: [...document.querySelectorAll('.tl-row.lane[data-lane="r"] .tl-bar')].map((b) => b.getAttribute('style').match(/--c:\s*([^;]+)/)[1]) }; });
  const rgb = { m: 'rgb(240, 96, 126)', b: 'rgb(79, 209, 139)' };
  for (const [day, f, hex] of [[74.9, 'm', '#f0607e'], [75, 'b', '#4fd18b'], [75.1, 'b', '#4fd18b'], [20, 'm', '#f0607e'], [120, 'b', '#4fd18b']]) {
    await set(app, { jd: T0 + day });
    await expect.poll(async () => (await seen()).mark, { message: `day ${day}` }).toBe(hex);
    await app.evaluate(() => document.querySelectorAll('.tl-row.group .tl-fold[aria-expanded="false"]').forEach((b) => b.click()));
    const s = await seen();
    expect(s.dot).toBe(rgb[f]);
    expect(s.bars, 'each trip keeps the colour of the faction it was made for').toEqual(['#f0607e', '#4fd18b']);
  }
});

test('previous and next event and the Undo on a line work in every state of the filter', async ({ app }) => {
  await load(app, small());
  await openTimeline(app);
  for (const filter of [null, { kind: 'faction', id: 'n' }, { kind: 'faction', id: null }, { kind: 'place', id: 'mars' }, { kind: 'tag', id: 'none' }]) {
    await set(app, { filter, jd: T0 - 6 });
    await app.waitForTimeout(150);
    await app.locator('#timeline [data-a="prev"]').click();
    // (only what is shown is stopped at: the parley belongs to the Navy, the quarrel to nobody)
    const want = !filter || filter.id === 'n' ? T0 - 9 : T0 - 6;
    expect(await state(app, 'jd'), JSON.stringify(filter)).toBeCloseTo(want, 6);
    // a change made under the filter is undone by the button on its line, and by nothing else
    await set(app, { jd: T0 });
    const text = JSON.stringify(await state(app, 'objects'));
    await pick(app, 'q');
    await act(app, 'join').click();
    await row(app, 'Home Guard').check();
    await ok(app).click();
    await toast(app, 'Quail is in Home Guard').getByRole('button', { name: 'Undo' }).click();
    expect(JSON.stringify(await state(app, 'objects'))).toBe(text);
    await app.evaluate(() => document.querySelectorAll('.toast').forEach((e) => e.remove()));
  }
});

test('Detach all, and Intercept given to a ship of a fleet: they leave it, say so, and one Undo puts all back', async ({ app }) => {
  const doc = small();
  for (const id of ['p', 'q']) doc.objects.find((o) => o.id === id).motion = inFleet('h');
  delete doc.objects.find((o) => o.id === 'p').faction;
  await load(app, doc);
  await set(app, { jd: T0 + 1 });
  const before = JSON.stringify(await state(app, 'objects'));
  await pick(app, 'h');
  await act(app, 'all-ships').click();
  await act(app, 'detach-all').click();
  await expect(toast(app, 'Pennant and Quail have left Home Guard')).toContainText('They stay at Earth. They stay with Navy.');
  expect((await obj(app, 'q')).motion.stops.at(-1).left).toBe(true);
  await app.keyboard.press('Control+z');
  expect(JSON.stringify(await state(app, 'objects'))).toBe(before);
  // Intercept
  await pick(app, 'q');
  await app.keyboard.press('t');
  await expect.poll(() => state(app, 'command')).not.toBeNull();
  await pick(app, 'mars');
  await expect(toast(app, 'Quail has left Home Guard')).toContainText('It stays with Navy.');
  const q = await obj(app, 'q');
  expect([q.motion.stops.at(-1).ref, q.motion.stops.at(-1).leg.mode, q.faction]).toEqual(['mars', 'intercept', 'n']);
  await app.keyboard.press('Control+z');
  expect(JSON.stringify(await state(app, 'objects'))).toBe(before);
});

test('two tabs: factions made in one are not lost through the other, and the other says that it is behind', async ({ app }) => {
  await load(app, small());
  await app.waitForTimeout(4000);
  const second = await app.context().newPage();
  await second.goto(app.url());
  await second.waitForFunction(() => window.__ssm?.app.view?.items.length > 0);
  await expect.poll(() => second.evaluate(() => window.__ssm.store.get().factions.length)).toBe(3);
  await second.evaluate(() => { const s = window.__ssm.store; s.set({ factions: [...s.get().factions, { id: 'x', name: 'Free Traders', color: '#e8c547', notes: '' }] }); });
  await expect.poll(() => second.evaluate(() => JSON.parse(localStorage.getItem('ssm.scenario.v1')).factions.length), { timeout: 20_000 }).toBe(4);
  // the first tab changes something: it may not put its older story over the newer one
  await expect.poll(() => app.evaluate(() => JSON.parse(localStorage.getItem('ssm.scenario.v1')).factions.length), { timeout: 20_000 }).toBe(4);
  await app.evaluate(() => { const s = window.__ssm.store; s.set({ objects: s.get().objects.map((o) => (o.id === 'q' ? { ...o, notes: 'late' } : o)) }); });
  await app.waitForTimeout(4000);
  expect(await second.evaluate(() => JSON.parse(localStorage.getItem('ssm.scenario.v1')).factions.map((f) => f.name))).toEqual(['Navy', 'Mars Republic', 'Belt Union', 'Free Traders']);
  await second.close();
});

test('a trip to a fleet given with G ends at the world where the fleet stands, and the form gives it back as it was', async ({ app }) => {
  const doc = small();
  doc.objects[1].motion = course(['venus', null, -300], ['mars', -200, 400], ['ceres', 500, null]);
  await load(app, doc);
  await pick(app, 'q');
  await app.keyboard.press('g');
  await expect.poll(() => state(app, 'command')).not.toBeNull();
  await pick(app, 'r');
  await expect(toast(app, 'Red Guard')).toBeVisible();
  const before = await obj(app, 'q');
  expect(before.motion.stops.at(-1)).toMatchObject({ ref: 'r', atWorld: true });
  await app.evaluate(() => window.__ssm.app.openEditor('q'));
  const form = app.locator('dialog.modal', { hasText: 'Edit' });
  await form.locator('input').first().fill('Quail II');
  await form.locator('[data-a="save"]').click();
  await expect(form).toHaveCount(0);
  const after = await obj(app, 'q');
  expect(after.name).toBe('Quail II');
  expect(after.motion.stops.at(-1)).toMatchObject({ ref: 'r', atWorld: true });
  expect(Math.abs(after.motion.stops.at(-1).arriveJd - before.motion.stops.at(-1).arriveJd)).toBeLessThan(1e-4);
});
