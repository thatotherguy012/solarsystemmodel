// Stories that an earlier version of this tool upgraded with a mistake: when a ship now arrived after it was to leave, its
// stop became nothing. This version gives such stops back their length, once, from the texts kept in the browser
// (src/sim/migrate.js, src/sim/upgradeRoutes.js). The stories are what those older builds really left behind
// (tests/fixtures/upgraded-stories.json).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const shelf = new Map();
globalThis.localStorage = { getItem: (k) => shelf.get(k) ?? null, setItem: (k, v) => { shelf.set(k, String(v)); }, removeItem: (k) => { shelf.delete(k); }, key: (i) => [...shelf.keys()][i] ?? null, get length() { return shelf.size; } };
const { buildCatalog } = await import('../../src/data/catalog.js');
const { initEphemeris } = await import('../../src/sim/ephemeris.js');
const { createContext, solveThrustLegNow } = await import('../../src/sim/custom.js');
const { validateScenario, loadStored, saveNow, serializeScenario } = await import('../../src/sim/scenario.js');
const { store } = await import('../../src/sim/store.js');
const M = await import('../../src/sim/migrate.js');
const { migrateScenario, BACKUP_KEY, BACKUP_LATEST_KEY, BEFORE_STOPS_KEY, lastUpgrade, takeMigrationReport } = M;
const { civilToJd } = await import('../../src/astro/time.js');

initEphemeris(buildCatalog());
const REAL = JSON.parse(readFileSync(new URL('../fixtures/upgraded-stories.json', import.meta.url), 'utf8'));
const KEY = 'ssm.scenario.v1';
const read = (text) => validateScenario(JSON.parse(text)).scenario;
const kept = (...texts) => texts.filter(Boolean).map((t) => { const d = JSON.parse(t); return { from: d.ephemeris ?? 1, objects: new Map(d.objects.map((o) => [o.id, o])) }; });
const stops = (sc, name) => sc.objects.find((o) => o.name === name).motion.stops;
const length = (s) => (s.departJd - s.arriveJd) * 1440;
const near = (a, b, tol = 0.5 / 86400) => (a == null && b == null) || Math.abs(a - b) <= tol;
beforeEach(() => { shelf.clear(); takeMigrationReport(); });

for (const [key, names] of [['straight', ['Quickturn', 'Shuttle Twice', 'Dock Boat']], ['chain', ['Quickturn', 'Shuttle Twice', 'Dock Boat']], ['storyFile', ['Quickturn', 'Shuttle Twice', 'Dock Boat']], ['tangle', ['Typed Dash', 'Halted']]]) {
  test(`${key}: the squeezed stops have their length again, and everything is as if this version had made the upgrade`, () => {
    const { now, first, latest } = REAL[key];
    const fixed = migrateScenario(read(now), { evidence: kept(latest, first) }), direct = migrateScenario(read(latest ?? first), { evidence: [] });
    assert.equal(fixed.migrated, true);
    assert.equal(fixed.from, 3);
    assert.deepEqual(fixed.changes.filter((c) => c.stop?.restored).map((c) => c.object), names);
    direct.scenario.objects.forEach((o, k) => (o.motion.stops ?? []).forEach((s, i) => {
      const r = fixed.scenario.objects[k].motion.stops[i];
      assert.ok(near(s.arriveJd, r.arriveJd) && near(s.departJd, r.departJd), `${o.name}, stop ${i}`);
      if (s.x != null) assert.ok(Math.hypot(s.x - r.x, s.y - r.y, s.z - r.z) * 149597870.7 < 5, `${o.name}: the recorded point`);
    }));
    // the list is reckoned from the dates before the first correction, and it is the complete one
    const lines = (m) => m.changes.map((c) => [c.object, c.leg, Math.round(c.oldJd * 1440), Math.round(c.newJd * 1440), c.departs ? Math.round(c.departs.newJd * 1440) : null]);
    assert.deepEqual(lines(fixed), lines(direct));
    assert.deepEqual(fixed.events.map((e) => [e.title, e.object, e.what]), direct.events.map((e) => [e.title, e.object, e.what]));
    assert.deepEqual(fixed.scenario.events, read(now).events, 'story events are not touched');
    // nothing is done twice
    assert.equal(fixed.scenario.upgrade, 2);
    assert.equal(migrateScenario(fixed.scenario, { evidence: kept(latest, first) }).migrated, false);
  });
}

test('Quickturn, Shuttle Twice and Dock Boat: 29, 14 and 43 minutes', () => {
  const sc = migrateScenario(read(REAL.straight.now), { evidence: kept(REAL.straight.first) }).scenario;
  for (const [name, i, min] of [['Quickturn', 1, 28.8], ['Shuttle Twice', 2, 14.4], ['Dock Boat', 1, 43.2]]) assert.ok(Math.abs(length(stops(sc, name)[i]) - min) < 0.01, name);
});

/** The story after the old upgrade, with something the user has done to it since. */
function since(change) { const doc = JSON.parse(REAL.straight.now), at = (n) => doc.objects.find((o) => o.name === n); change(at, doc); return migrateScenario(read(JSON.stringify(doc)), { evidence: kept(REAL.straight.first) }); }
const restored = (m) => m.changes.filter((c) => c.stop?.restored).map((c) => c.object);

test('what the user has set himself since stays, and is named', () => {
  // he has given the stop two hours: it is his now
  const own = since((at) => { const s = at('Quickturn').motion.stops[1]; s.departJd = s.arriveJd + 2 / 24; });
  assert.deepEqual(restored(own), ['Shuttle Twice', 'Dock Boat']);
  assert.ok(Math.abs(length(stops(own.scenario, 'Quickturn')[1]) - 120) < 0.01);
  const left = own.kept.filter((c) => c.left);
  assert.equal(left.length, 1);
  assert.deepEqual([left[0].object, left[0].to, Math.round(left[0].left.was * 1440), Math.round(left[0].left.now * 1440)], ['Quickturn', 'Ceres', 29, 120]);
  // he has changed the departure from Earth: the route is his from the first stop on, and the empty stop in it is named
  const doc = JSON.parse(REAL.straight.now), begin = doc.objects.find((o) => o.name === 'Quickturn').motion.stops[0].departJd;
  const earlier = since((at) => { at('Quickturn').motion.stops[0].departJd = begin - 1; });
  assert.deepEqual(restored(earlier), ['Shuttle Twice', 'Dock Boat']);
  assert.equal(stops(earlier.scenario, 'Quickturn')[0].departJd, begin - 1);
  assert.deepEqual(earlier.kept.filter((c) => c.left).map((c) => c.object), ['Quickturn']);
  // a stop he has turned into a fly-by, on which the old version did nothing: not taken for a squeezed one
  const flyby = since((at) => { const s = at('Ceres Runner').motion.stops; s[1].departJd = s[1].arriveJd; });
  assert.equal(length(stops(flyby.scenario, 'Ceres Runner')[1]), 0);
  assert.ok(!restored(flyby).includes('Ceres Runner'));
});

test('a new name, new notes, a new ship, a deleted one, a later stop added: the squeezed stops are found all the same', () => {
  const m = since((at, doc) => {
    Object.assign(at('Quickturn'), { name: 'Quickturn II', notes: 'renamed since', color: '#123456' });
    at('Dock Boat').motion.stops.at(-1).departJd = at('Dock Boat').motion.stops.at(-1).arriveJd + 3;
    at('Dock Boat').motion.stops.push({ ref: 'mars', arriveJd: at('Dock Boat').motion.stops.at(-1).departJd + 9, departJd: null, leg: { profile: 'thrust', mode: 'rendezvous', accelG: 0.3 } });
    doc.objects = doc.objects.filter((o) => o.name !== 'Eros Tug');
    doc.objects.push({ ...structuredClone(at('Mars Shuttle')), id: 'new-one', name: 'Newcomer' });
  });
  assert.deepEqual(restored(m), ['Quickturn II', 'Shuttle Twice', 'Dock Boat']);
  const q = m.scenario.objects.find((o) => o.name === 'Quickturn II');
  assert.deepEqual([q.notes, q.color], ['renamed since', '#123456']);
  // his later stop is still there, and its trip begins where the ship now is
  const boat = stops(m.scenario, 'Dock Boat');
  assert.equal(boat.length, 4);
  assert.equal(boat[3].ref, 'mars');
  const t = solveThrustLegNow(boat[2], { ref: 'mars' }, boat[2].departJd, boat[3].leg, createContext(m.scenario.objects)).arriveJd;
  assert.ok(near(boat[3].arriveJd, t, 2 / 86400));
  assert.ok(!m.scenario.objects.some((o) => o.name === 'Eros Tug'));
  assert.deepEqual(stops(m.scenario, 'Newcomer'), stops(m.scenario, 'Mars Shuttle'));
});

test('a ship bound for a ship whose stop is put right is worked out again too', () => {
  const T0 = civilToJd(2187, 3, 1), thrust = { profile: 'thrust', mode: 'rendezvous', accelG: 0.3 };
  const m = since((at, doc) => {
    const q = at('Quickturn'), ctx = createContext(doc.objects);
    const go = { ref: 'earth', arriveJd: null, departJd: T0 + 12 };
    doc.objects.push({ ...structuredClone(q), id: 'chaser', name: 'Chaser', motion: { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [go, { ref: q.id, arriveJd: solveThrustLegNow(go, { ref: q.id }, go.departJd, thrust, ctx).arriveJd, departJd: null, leg: thrust }] } });
  });
  const c = stops(m.scenario, 'Chaser'), q = m.scenario.objects.find((o) => o.name === 'Quickturn');
  assert.ok(near(c[1].arriveJd, solveThrustLegNow(c[0], { ref: q.id }, c[0].departJd, thrust, createContext(m.scenario.objects)).arriveJd, 2 / 86400));
});

test('a stop at a moon, squeezed when the moons were corrected, is put right with the upgrade of the small worlds', () => {
  const T0 = civilToJd(2187, 3, 1), thrust = { profile: 'thrust', mode: 'rendezvous', accelG: 0.3 };
  const base = { type: 'ship', color: '#ff8800', notes: '', tags: [], drive: { kind: 'torch', accelG: 0.3 }, id: 't1', name: 'Titan Stop' };
  const real = solveThrustLegNow({ ref: 'earth', departJd: T0 }, { ref: 'titan' }, T0, thrust, createContext([])).arriveJd;
  const route = (arr, dep) => ({ ...base, motion: { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [{ ref: 'earth', arriveJd: null, departJd: T0 }, { ref: 'titan', arriveJd: arr, departJd: dep, leg: thrust }, { ref: 'mars', arriveJd: solveThrustLegNow({ ref: 'titan', departJd: dep }, { ref: 'mars' }, dep, thrust, createContext([])).arriveJd, departJd: null, leg: thrust }] } });
  const text = (o, ephemeris) => JSON.stringify({ version: 1, ...(ephemeris ? { ephemeris } : {}), name: 'M', objects: [o], events: [], view: { jd: T0 } });
  const old = text(route(real - 0.3, real - 0.3 + 20 / 1440)); // before any correction: twenty minutes
  const m = migrateScenario(read(text(route(real, real), 2)), { evidence: kept(old) });
  assert.equal(m.from, 2);
  assert.deepEqual(restored(m), ['Titan Stop']);
  assert.ok(Math.abs(length(m.scenario.objects[0].motion.stops[1]) - 20) < 0.01);
  // a fly-by the user made of it himself, before the moons moved, is one: the ship was to leave after it arrived
  const own = migrateScenario(read(text(route(real - 0.3, real - 0.3), 2)), { evidence: kept(old) });
  assert.deepEqual(restored(own), []);
});

test('opening the browser\'s story: the text as it was is kept first, the repair is saved, and it is done once only', () => {
  shelf.set(KEY, REAL.straight.now); shelf.set(BACKUP_KEY, REAL.straight.first);
  assert.equal(loadStored().status, 'loaded');
  const report = takeMigrationReport();
  assert.equal(report.from, 3);
  assert.equal(shelf.get(BEFORE_STOPS_KEY), REAL.straight.now, 'the story as it was, to the last character');
  assert.equal(shelf.get(BACKUP_KEY), REAL.straight.first, 'the first copy is not touched');
  const saved = JSON.parse(shelf.get(KEY));
  assert.deepEqual([saved.version, saved.ephemeris, saved.upgrade], [1, 3, 2]);
  assert.ok(Math.abs(length(saved.objects.find((o) => o.name === 'Quickturn').motion.stops[1]) - 28.8) < 0.01);
  assert.equal(saved.story.rev, 1, 'a later version of the same story');
  assert.equal(lastUpgrade().seen, false);
  // the next visit
  const before = shelf.get(KEY);
  loadStored();
  assert.equal(takeMigrationReport(), null);
  assert.equal(shelf.get(KEY), before);
  // an older copy of the tool opens the story and saves it (it drops what it does not know), and the user now makes the
  // stop at Ceres a fly-by himself: that is not undone
  const doc = JSON.parse(before); delete doc.upgrade; delete doc.story;
  const s = doc.objects.find((o) => o.name === 'Quickturn').motion.stops[1]; s.departJd = s.arriveJd;
  shelf.set(KEY, JSON.stringify(doc));
  loadStored();
  assert.equal(takeMigrationReport(), null);
  assert.equal(length(store.get().objects.find((o) => o.name === 'Quickturn').motion.stops[1]), 0);
});

test('no room for the copy: nothing is written over the story until the user has been offered it', async () => {
  const { releaseSaving } = await import('../../src/sim/scenario.js');
  shelf.set(KEY, REAL.straight.now); shelf.set(BACKUP_KEY, REAL.straight.first);
  const put = localStorage.setItem; localStorage.setItem = (k, v) => { if (k === BEFORE_STOPS_KEY) throw new Error('QuotaExceededError'); put(k, v); };
  try {
    loadStored();
    assert.equal(takeMigrationReport().copyStored, false);
    assert.equal(saveNow(), false);
    assert.equal(shelf.get(KEY), REAL.straight.now);
    assert.equal(M.readBackup(), REAL.straight.now, 'the text on offer is the one about to be replaced');
    releaseSaving();
    assert.equal(JSON.parse(shelf.get(KEY)).upgrade, 2);
  } finally { localStorage.setItem = put; }
});

test('a story upgraded by an earlier version without squeezing a stop: nothing changes, and the complete list is told once', () => {
  const less = (text) => { const d = JSON.parse(text); d.objects = d.objects.filter((o) => !['Quickturn', 'Shuttle Twice', 'Dock Boat'].includes(o.name)); return JSON.stringify(d); };
  shelf.set(KEY, less(REAL.straight.now)); shelf.set(BACKUP_KEY, less(REAL.straight.first));
  loadStored();
  assert.equal(takeMigrationReport(), null, 'no upgrade has taken place');
  assert.equal(shelf.get(KEY), less(REAL.straight.now), 'not a character is written');
  const last = lastUpgrade();
  assert.equal(last.seen, false);
  assert.ok(last.report.events.some((e) => e.title.startsWith('Strike begins')), 'the events the old message did not mention');
  M.upgradeSeen();
  loadStored();
  assert.equal(lastUpgrade().seen, true);
});

test('a story of this version, or one without kept texts, is never looked at; new stories carry the mark', () => {
  assert.equal(migrateScenario(read(REAL.straight.now), { evidence: [] }).migrated, false);
  assert.equal(serializeScenario().upgrade, 2);
  assert.equal(migrateScenario({ ...read(REAL.straight.now), upgrade: 2 }, { evidence: kept(REAL.straight.first) }).migrated, false);
});
