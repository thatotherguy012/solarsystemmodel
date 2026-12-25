// Factions: saved, read, undone, merged, and put back when an older copy of the tool has dropped them
// (src/sim/factions.js, src/sim/store.js, src/sim/scenario.js). Runs offline.
//   node --test tests/numeric/factions.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installPretendBrowser } from '../lib/pretend-browser.mjs';

installPretendBrowser();
const { buildCatalog } = await import('../../src/data/catalog.js');
const { initEphemeris } = await import('../../src/sim/ephemeris.js');
const C = await import('../../src/sim/custom.js');
const F = await import('../../src/sim/fleets.js');
const FA = await import('../../src/sim/factions.js');
const S = await import('../../src/sim/store.js');
const { store, history } = S;
const SC = await import('../../src/sim/scenario.js');
const { planCourse } = await import('../../src/sim/commands.js');
const { makeWar, WAR_T0 } = await import('../lib/war.mjs');
initEphemeris(buildCatalog());

const T = WAR_T0;
const load = (doc) => { const r = SC.validateScenario(JSON.parse(JSON.stringify(doc))); assert.deepEqual(r.errors, []); SC.applyScenario(r.scenario, 'replace'); };
const story = () => { const d = SC.serializeScenario(); return JSON.stringify([d.objects, d.events, d.factions ?? null, d.name, d.kept ?? null]); };
const obj = (id) => store.get().ctx.byId.get(id);
const now = () => F.groupsNow(store.get());
const small = () => SC.exampleScenario(T);

/** One change: one step, undone to the letter, redone to the letter. */
function step(label, make) {
  const before = story(), n = history.size().undo;
  const id = make();
  assert.ok(id != null, `${label}: it changed something`);
  const after = story();
  assert.notEqual(after, before, label);
  assert.equal(history.size().undo, n + 1, `${label}: one step`);
  assert.equal(history.undoLabel(), label);
  history.undo();
  assert.equal(story(), before, `${label}: undone to the letter`);
  history.redo();
  assert.equal(story(), after, `${label}: redone to the letter`);
}

test('a scenario of today opens unchanged, and is saved as it was: no new field, every colour as it was', () => {
  const doc = small();
  load(doc);
  const s = store.get(), g = now();
  assert.deepEqual(s.factions, []);
  for (const o of doc.objects) { assert.equal(g.colorOf(o.id), o.color); assert.equal(g.factionOf(o.id), null); assert.equal(g.fleetOf(o.id), null); }
  const out = SC.serializeScenario();
  assert.deepEqual(out.objects, doc.objects);
  assert.deepEqual(out.events, [...doc.events].sort((a, b) => a.jd - b.jd));
  assert.ok(!('factions' in out));
  assert.equal(out.version, 1);
});

test('the war survives saving and opening whole', () => {
  const war = makeWar(C);
  load(war);
  const out = JSON.parse(JSON.stringify(SC.serializeScenario()));
  assert.deepEqual(out.objects, war.objects);
  assert.deepEqual(out.factions, war.factions);
  assert.equal(out.events.filter((e) => e.faction && e.place).length, 41);
  load(out);
  assert.equal(now().shipsOf('fl-first-fleet').length, 20);
});

test('undo covers every new kind of change, exactly', () => {
  load({ ...small(), objects: [...small().objects, ...['Lynx', 'Otter', 'Marten'].map((name) => ({ id: `s-${name}`, name, type: 'ship', color: '#99aabb', notes: '', tags: [], motion: { kind: 'colocated', parent: 'mars', label: 'Docked' } })),
    { id: 'guard', name: 'Mars Guard', type: 'fleet', color: '#aabbcc', notes: '', tags: [], drive: { kind: 'torch', accelG: 0.02 }, motion: { kind: 'colocated', parent: 'mars', label: 'Docked' } },
    { id: 'second', name: 'Second Fleet', type: 'fleet', color: '#aabbcc', notes: '', tags: [], drive: { kind: 'torch', accelG: 0.02 }, motion: { kind: 'colocated', parent: 'mars', label: 'Docked' } }] });
  store.set({ jd: T + 1 });
  step('make the faction Navy', () => S.upsertFaction({ id: 'n', name: 'Navy', color: '#ff9447' }));
  step('make the faction Mars', () => S.upsertFaction({ id: 'm', name: 'Mars', color: '#f0607e' }));
  step('rename the faction Mars to Mars Republic', () => S.upsertFaction({ id: 'm', name: 'Mars Republic' }));
  step('change the colour of Navy', () => S.upsertFaction({ id: 'n', color: '#5aa2ff' }));
  step('put 3 objects in Navy', () => S.assignFaction(['ex-ardent', 'ex-gateway', 'guard'], 'n'));
  assert.equal(now().colorOf('ex-ardent'), '#5aa2ff');
  assert.equal(obj('ex-ardent').color, '#ff8a3d', 'its own colour is kept');
  step('put Lynx in Mars Guard', () => S.joinFleetNow(['s-Lynx'], 'guard'));
  assert.equal(now().factionOf('s-Lynx'), 'n', 'in a fleet: the fleet\'s faction');
  assert.equal(S.assignFaction(['s-Lynx'], 'm'), null, 'a ship in a fleet has the fleet\'s faction: nothing is changed');
  step('put 2 ships in Mars Guard', () => S.joinFleetNow(['s-Otter', 's-Marten'], 'guard', { fromStart: true }));
  assert.equal(F.staysOf(obj('s-Otter'))[0].from, -Infinity);
  assert.equal(F.staysOf(obj('s-Lynx'))[0].from, T + 1);
  store.set({ jd: T + 3 });
  step('attach Mars Guard to Second Fleet', () => S.joinFleetNow(['guard'], 'second'));
  assert.equal(now().leaderOf('s-Lynx'), 'second');
  store.set({ jd: T + 5 });
  step('detach Mars Guard from Second Fleet', () => S.leaveFleetNow(['guard']));
  step('detach Lynx from Mars Guard', () => S.leaveFleetNow(['s-Lynx']));
  assert.equal(now().factionOf('s-Lynx'), 'n', 'it stays in the faction of the fleet it left');
  assert.equal(F.groupsOf(store.get()).at(T).factionOf('s-Lynx'), null, 'and before it joined it was in none');
  step('put Lynx in Mars Republic', () => S.assignFaction(['s-Lynx'], 'm', T + 5));
  assert.deepEqual([T, T + 4, T + 5].map((d) => F.groupsOf(store.get()).at(d).factionOf('s-Lynx')), [null, 'n', 'm']);
  step('take Lynx out of its faction', () => S.assignFaction(['s-Lynx'], null));
  assert.equal(obj('s-Lynx').factionWas, undefined, 'for the whole story');
  step('make the fleet Pickets', () => S.formFleet({ id: 'p', name: 'Pickets', type: 'fleet', color: '#123456', notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true, motion: { kind: 'colocated', parent: 'mars', label: 'Docked' } }, ['s-Lynx']));
  assert.equal(obj('p').existsFromJd, T + 5, 'a fleet formed on a date begins on it');
  const ev = store.get().events[0];
  step(`edit event “${ev.title}”`, () => S.upsertEvent({ ...ev, faction: 'n', place: 'mars' }));
  step('delete the faction Navy', () => S.deleteFaction('n'));
  assert.equal(now().colorOf('ex-ardent'), '#ff8a3d', 'its own colour is back');
  assert.ok(!store.get().events.some((e) => e.faction), 'the event is in no faction');
  step('delete Mars Guard', () => S.deleteObject('guard'));
  // notes typed key by key are one step
  const before = story();
  for (const t of ['I', 'In', 'Ind']) S.upsertFaction({ id: 'm', notes: t }, { merge: 'faction-notes:m:1' });
  assert.equal(history.undoLabel(), 'notes of Mars Republic');
  history.undo();
  assert.equal(story(), before);
  // the filter lets go of what is no longer there
  store.set({ filter: { kind: 'faction', id: 'm' } });
  S.deleteFaction('m');
  assert.equal(store.get().filter, null);
});

test('a ship sent somewhere leaves its fleet and stays in its faction; the ships of a fleet whose past is changed are brought up to date in the same step', () => {
  load(makeWar(C));
  store.set({ jd: T });
  const go = (id, ref) => { const s = store.get(), p = planCourse(obj(id), { ref }, {}, s.jd, s.ctx); assert.ok(p.ok, p.reason); return S.setMotions([{ id, motion: p.apply(true) }], `send ${obj(id).name}`); };
  step('send Harrier', () => go('sh-harrier', 'venus'));
  assert.equal(now().fleetOf('sh-harrier'), null);
  assert.equal(now().factionOf('sh-harrier'), 'f-navy');
  assert.equal(now().shipsOf('fl-second-fleet').length, 13);
  assert.equal(S.takeFleetNews(), null);
  store.set({ jd: T + 10 });
  S.leaveFleetNow(['sh-kestrel']);
  store.set({ jd: T + 5 });
  const mars = obj('sh-kestrel').motion.stops.at(-1).arriveJd;
  step('send Second Fleet', () => go('fl-second-fleet', 'jupiter'));
  assert.notEqual(obj('sh-kestrel').motion.stops.at(-1).arriveJd, mars);
  assert.equal(obj('sh-kestrel').motion.stops.at(-1).ref, 'mars', 'it still goes to Mars');
});

test('a merge joins factions of the same name and keeps the others apart', () => {
  load(makeWar(C));
  const other = { version: 1, name: 'Book Two', factions: [{ id: 'f-navy', name: 'Pirates', color: '#222222' }, { id: 'x', name: 'navy ', color: '#333333' }], events: [{ id: 'e', jd: T, title: 'Raid', faction: 'f-navy', place: 'p1' }],
    objects: [{ id: 'p1', name: 'Den', type: 'base', faction: 'f-navy', motion: { kind: 'colocated', parent: 'vesta' } }, { id: 'p2', name: 'Loyal', type: 'ship', faction: 'x', factionWas: [{ until: T, faction: 'f-navy' }], motion: { kind: 'colocated', parent: 'p1' } }] };
  const r = SC.validateScenario(other);
  history.step('merge', () => SC.applyScenario(r.scenario, 'merge'));
  const s = store.get(), pirates = s.factions.find((f) => f.name === 'Pirates');
  assert.equal(s.factions.length, 6, 'one new faction: the other has a name that is there already');
  assert.notEqual(pirates.id, 'f-navy');
  assert.equal(obj('p1').faction, pirates.id);
  assert.equal(obj('p2').faction, 'f-navy');
  assert.equal(obj('p2').factionWas[0].faction, pirates.id);
  assert.equal(s.events.find((e) => e.title === 'Raid').faction, pirates.id);
  history.undo();
  assert.equal(store.get().factions.length, 5);
});

test('damaged or strange faction data is read as far as it makes sense', () => {
  const r = SC.validateScenario({ version: 1, factions: [{ id: 'a', name: ' ', color: 'red' }, null, { name: 'no id' }, { id: 'a', name: 'twice' }, { id: 'b', name: 'B', color: '#010203', notes: 5 }],
    objects: [{ id: 'o', name: 'O', faction: { id: 'f1' }, motion: { kind: 'fixed', x: 1, y: 0, z: 0 } }, { id: 'p', name: 'P', faction: 'b', factionWas: [{ until: 'x', faction: 'a' }, { until: 9, faction: 'gone' }, { until: 5, faction: 'a' }], motion: { kind: 'fixed', x: 1, y: 0, z: 0 } }], events: [{ jd: 1, faction: 'zz', place: 7 }] });
  assert.equal(r.ok, true);
  assert.equal(r.errors.length, 9, r.errors.join(' | ')); // (each is named, and the text is kept: see tests/numeric/factions-review.test.mjs, m12)
  assert.deepEqual(r.scenario.factions.map((f) => [f.id, f.name, f.notes]), [['a', 'Faction', ''], ['b', 'B', '5']]);
  assert.equal(r.scenario.objects[0].faction, undefined);
  assert.deepEqual(r.scenario.objects[1].factionWas, [{ until: 5, faction: 'a' }, { until: 9, faction: null }]);
  assert.ok(!('faction' in r.scenario.events[0]) && !('place' in r.scenario.events[0]));
});

/** What an older copy of the tool does when it opens and saves: every object and event anew from the fields it knows. */
function throughOlder(doc, { tag = true } = {}) {
  const keep = (x, keys) => Object.fromEntries(keys.filter((k) => k in x).map((k) => [k, x[k]]));
  return { version: 1, ephemeris: doc.ephemeris, upgrade: doc.upgrade, name: doc.name, savedAt: 'later', ...(tag ? { story: doc.story } : {}), ...(doc.kept ? { kept: doc.kept } : {}), view: doc.view,
    objects: doc.objects.map((o) => keep(o, ['id', 'name', 'type', 'color', 'notes', 'tags', 'existsFromJd', 'existsUntilJd', 'showPath', 'motion', 'drive'])),
    events: doc.events.map((e) => keep(e, ['id', 'jd', 'title', 'notes', 'color'])) };
}

test('factions an older copy of the tool has dropped are put back when the scenario is opened again, and only then', () => {
  for (const tag of [true, false]) {
    localStorage.clear();
    load({ ...makeWar(C), ...(tag ? { story: { id: 'war-tag', rev: 3 } } : {}) });
    store.set({ jd: T + 2 });
    S.leaveFleetNow(['sh-harrier']);
    assert.ok(SC.saveNow());
    const mine = JSON.parse(localStorage.getItem(SC.STORAGE_KEY)), was = story();
    // the older copy saves it; he has also made a new ship there and deleted an old one
    const older = throughOlder(mine, { tag });
    older.objects.push({ ...older.objects.at(-1), id: 'new-one', name: 'New One' });
    older.objects = older.objects.filter((o) => o.id !== 'pl-hermes-depot');
    localStorage.setItem(SC.STORAGE_KEY, JSON.stringify(older));
    assert.equal(SC.loadStored().status, 'loaded');
    const s = store.get();
    assert.deepEqual(FA.takeRecovered(), { factions: 5, objects: 168, events: 41, without: 1 });
    assert.equal(FA.takeRecovered(), null, 'said once');
    assert.equal(s.factions.length, 5);
    assert.equal(now().factionOf('sh-harrier'), 'f-navy');
    assert.equal(now().fleetOf('sh-kestrel'), 'fl-second-fleet', 'who is in which fleet had survived by itself');
    const back = JSON.parse(was);
    assert.deepEqual(s.objects.filter((o) => o.id !== 'new-one'), back[0].filter((o) => o.id !== 'pl-hermes-depot'));
    assert.deepEqual(s.events, back[1]);
    // another scenario in its place gets nothing
    localStorage.setItem(SC.STORAGE_KEY, JSON.stringify({ ...throughOlder(small(), { tag }), name: 'The Ceres War' }));
    SC.loadStored();
    assert.equal(FA.takeRecovered(), null);
    assert.deepEqual(store.get().factions, []);
  }
  // factions he has deleted himself do not come back
  localStorage.clear();
  load(makeWar(C));
  SC.saveNow();
  for (const f of store.get().factions) S.deleteFaction(f.id);
  SC.saveNow();
  assert.equal(localStorage.getItem(FA.RECORD_KEY), null);
  SC.loadStored();
  assert.deepEqual(store.get().factions, []);
});

test('the situation report: by faction, each fleet once with its ships on one line, as it was on that date', async () => {
  const { buildReport, defaultSelection } = await import('../../src/sim/report.js');
  load(makeWar(C));
  store.set({ jd: T });
  S.leaveFleetNow(['sh-harrier']);
  const report = (jd) => { const s = store.get(), d = defaultSelection(s, jd); return buildReport(s, { jd, ...d, windowDays: 30 }).markdown; };
  const r = report(T + 1);
  assert.match(r, /^## Navy \(faction\)$/m);
  assert.match(r, /^- Ships: {6}13 \(Kestrel, Osprey, /m);
  assert.match(r, /^### Harrier \(ship\)$/m, 'the ship that has left has an entry of its own');
  assert.doesNotMatch(r, /^### Kestrel/m);
  assert.match(report(T - 1), /^- Ships: {6}14 \(Harrier, Kestrel, /m, 'the day before it was in the fleet');
  assert.match(r, /Ultimatum to Ceres · Navy · Ceres/);
  const rows = r.split('## Distances and signal delays')[1].split('##')[0].split('\n').length;
  assert.ok(rows < 2500, `${rows} lines of distances`);
  // without factions and fleets with ships it is what it was
  load(small());
  assert.match(report(T), /^## Custom objects$/m);
  assert.match(report(T), /^### Ardent \(ship\)$/m);
});

test('a change of a name, a colour, notes or a faction works no trip out again', () => {
  load(makeWar(C));
  const s = store.get(), v = s.ctx.motionVersion, leg = C.legData(obj('fl-first-fleet'), 0, s.ctx);
  S.assignFaction(['fl-first-fleet', 'pl-the-exchange'], 'f-mars');
  S.patchObject('fl-first-fleet', { notes: 'x' });
  S.upsertObject({ ...obj('fl-first-fleet'), name: 'Grand Fleet' });
  const c = store.get().ctx;
  assert.equal(c.motionVersion, v);
  assert.equal(C.legData(obj('fl-first-fleet'), 0, c), leg);
  S.upsertObject({ ...obj('pl-the-exchange'), motion: { kind: 'colocated', parent: 'mars' } });
  assert.notEqual(store.get().ctx.motionVersion, v);
});
