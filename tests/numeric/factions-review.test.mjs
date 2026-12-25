// The review of factions and fleets (2026-12-25): one test for each finding that has its cause below the page. The names are those of the
// list: M1 to M5, m8, m12, m13. (What is seen on the page: tests/e2e/factions-review.spec.js.) Runs offline.
//   node --test tests/numeric/factions-review.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installPretendBrowser } from '../lib/pretend-browser.mjs';

installPretendBrowser();
const { buildCatalog } = await import('../../src/data/catalog.js');
const { initEphemeris } = await import('../../src/sim/ephemeris.js');
const C = await import('../../src/sim/custom.js');
const F = await import('../../src/sim/fleets.js');
const S = await import('../../src/sim/store.js');
const SC = await import('../../src/sim/scenario.js');
const TR = await import('../../src/sim/trajectory.js');
const { planCourse } = await import('../../src/sim/commands.js');
const { describeDeletion } = await import('../../src/sim/dependants.js');
const { objectStatus } = await import('../../src/sim/report.js');
const { observerState } = await import('../../src/sim/observer.js');
const { civilToJd, parseDateToJd } = await import('../../src/astro/time.js');
const { store, history } = S;

initEphemeris(buildCatalog());
const T = civilToJd(2187, 3, 14), KM = 149597870.7;
const FACTIONS = [{ id: 'n', name: 'Navy', color: '#ff9447', notes: '' }, { id: 'm', name: 'Mars Republic', color: '#f0607e', notes: '' }, { id: 'b', name: 'Belt Union', color: '#4fd18b', notes: '' }];
const base = { color: '#8fb8ff', notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true };
const at = (parent) => ({ kind: 'colocated', parent, label: 'Docked' }), inFleet = (id) => ({ kind: 'colocated', parent: id, joined: true });
const ship = (id, name, motion, x = {}) => ({ ...base, id, name, type: 'ship', drive: { kind: 'torch', accelG: 0.02 }, motion, ...x });
const fleet = (id, name, motion, x = {}) => ({ ...ship(id, name, motion), type: 'fleet', ...x });
const route = (stops, objects = [], accelG = 0.02) => { const r = C.resolveRoute({ profile: 'thrust', accelG, stops }, C.createContext(objects), parseDateToJd); assert.deepEqual(r.errors, []); return { kind: 'route', profile: 'thrust', accelG, stops: r.stops }; };
const trip = (from, dep, ...rest) => route([{ ref: from, departStr: String(T + dep) }, ...rest]);
/** Put a story into the store, through the reading of a saved one. */
function load(objects, factions = FACTIONS) {
  const r = SC.validateScenario(JSON.parse(JSON.stringify({ version: 1, ephemeris: 3, upgrade: 2, name: 'Review', events: [], objects, factions })));
  assert.deepEqual(r.errors, []);
  SC.applyScenario(r.scenario, 'replace');
  store.set({ jd: T });
}
const obj = (id) => store.get().ctx.byId.get(id), G = (jd) => F.groupsOf(store.get()).at(jd), clock = (jd) => store.set({ jd });
/** Every course of the story worked out exactly, as the page does it in the background. */
function settle(ctx = store.get().ctx) {
  for (let k = 0; k < 3; k++) for (const o of ctx.byId.values()) C.settleDrift(o, T + 3000, ctx);
  ctx.posCache.clear();
  return ctx;
}
const km = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) * KM;
const dates = (a, b, n = 80) => Array.from({ length: n }, (_, k) => T + a + ((b - a) * k) / (n - 1));
const places = (id, list) => { const ctx = settle(); return list.map((t) => C.positionOf(id, t, ctx)); };
const same = (a, b, list, what) => a.forEach((p, k) => assert.ok(km(p, b[k]) < 1e-5, `${what}: ${km(p, b[k])} km on day ${(list[k] - T).toFixed(2)}`));
const changes = (id, from = -50, to = 500) => { const out = []; let last; for (let d = from; d <= to; d++) { const f = G(T + d).factionOf(id); if (f !== last) { out.push(`${d === from ? 'start' : d}:${f ?? '-'}`); last = f; } } return out.join(' '); };

// ---------------------------------------------------------------------------------------------- M1

test('M1: what a ship would no longer do if it joined a fleet is known beforehand, from a date and from the beginning', () => {
  load([ship('a', 'Ardent', trip('earth', 5, { ref: 'mars', departStr: '+10' }, { ref: 'ceres' })), ship('h', 'Hermes', trip('earth', 9, { ref: 'mars' })), ship('q', 'Quail', at('earth'))]);
  const { ctx } = store.get();
  assert.deepEqual(['a', 'h', 'q'].map((id) => F.laterPlans(obj(id), T, ctx)?.text ?? null), ['Earth → Mars → Ceres', 'Earth → Mars', null]);
  assert.deepEqual(['a', 'h', 'q'].map((id) => F.laterPlans(obj(id), null, ctx)?.text ?? null), ['Earth → Mars → Ceres', 'Earth → Mars', null]);
  assert.equal(F.laterPlans(obj('a'), T, ctx).from, T + 5);
  assert.equal(F.laterPlans(obj('a'), T + 6, ctx).text, 'Mars → Ceres', 'under way: where it is bound for');
});

// ---------------------------------------------------------------------------------------------- M2

test('M2: a ship put "from the beginning" into a fleet formed on a date is in it from that day, and is a ship on its own before', () => {
  load([ship('a', 'Ardent', at('earth')), ship('h', 'Hermes', at('earth'))]);
  clock(T + 10);
  S.formFleet(fleet('f', 'New fleet', at('earth')), ['a']);
  clock(T + 20);
  S.joinFleetNow(['h'], 'f', { fromStart: true });
  for (const id of ['a', 'h']) {
    assert.deepEqual([T, T + 9.99, T + 10, T + 30].map((t) => G(t).fleetOf(id)), [null, null, 'f', 'f'], id);
    assert.deepEqual([T, T + 9.99].map((t) => G(t).carrierOf(id)), [id, id], 'it is seen itself');
    assert.ok(C.existsAt(obj(id), T));
  }
  assert.equal(obj('h').motion.stops[1].arriveJd, T + 10);
  assert.doesNotMatch(objectStatus(obj('h'), T, store.get().ctx), /exist/i);
});

test('M2: a fleet that begins and ends: its ships are there before and after, on their own, and nothing jumps', () => {
  load([fleet('f', 'Guard', trip('mars', 20, { ref: 'earth', departStr: '+50' }, { ref: 'venus' }), { faction: 'n' }), ship('a', 'Ares', inFleet('f'), { faction: 'm' }), ship('b', 'Badger', inFleet('f'), { faction: 'm' })]);
  const f = obj('f'), s1 = f.motion.stops[1];
  // it ends while it is on the way, and once more: while it lies at Earth, before the last trip
  for (const [end, stays] of [[(T + 20 + s1.arriveJd) / 2, 'earth'], [s1.arriveJd + 7, 'earth']]) {
    S.upsertObject({ ...f, existsFromJd: T + 5, existsUntilJd: end });
    const news = S.takeFleetNews(), g0 = G(T), g1 = G(T + 6), g2 = G(end + 1);
    assert.deepEqual(news.ended.map((x) => [x.id, x.fleet, x.jd]), [['a', 'f', end], ['b', 'f', end]]);
    assert.deepEqual([g0, g1, g2].map((g) => g.fleetOf('a')), [null, 'f', null]);
    assert.deepEqual([g0, g1, g2].map((g) => g.factionOf('a')), ['m', 'n', 'n'], 'before it is in its own faction; it keeps the fleet\'s when it leaves');
    const ctx = settle();
    for (const t of [T, T + 5, T + 20, end]) assert.ok(km(C.positionOf('a', t - 1e-6, ctx), C.positionOf('a', t + 1e-6, ctx)) < 60, `no jump on day ${t - T}`);
    assert.equal(C.hostWorldId('a', s1.arriveJd + 200, ctx), stays, 'it does not make the trips the fleet no longer makes');
    assert.ok(C.existsAt(obj('a'), T + 900));
    assert.match(objectStatus(obj('a'), T, ctx), /Mars/);
    assert.ok(observerState({ kind: 'object', id: 'a' }, T, ctx).ok, 'one can stand on it before the fleet is formed');
    // taking the end off again puts them back; undo does so exactly
    S.upsertObject({ ...f, existsFromJd: null, existsUntilJd: null });
    assert.deepEqual([obj('a').motion, obj('a').faction, obj('a').factionWas], [inFleet('f'), 'm', undefined]);
    history.undo(); history.undo();
    assert.deepEqual(obj('a').motion, inFleet('f'));
  }
});

test('M2: a ship that left a fleet later than the fleet\'s end leaves on the day it ends, and still makes its own trips', () => {
  load([fleet('f', 'Guard', at('mars')), ship('a', 'Ares', inFleet('f'))]);
  clock(T + 40); S.leaveFleetNow(['a']);
  clock(T + 50);
  const p = planCourse(obj('a'), { ref: 'earth' }, {}, T + 50, store.get().ctx);
  S.setMotions([{ id: 'a', motion: p.apply(true) }], 'go');
  const later = obj('a').motion.stops.at(-1).arriveJd;
  S.upsertObject({ ...obj('f'), existsUntilJd: T + 30 });
  assert.equal(G(T + 31).fleetOf('a'), null);
  assert.equal(G(T + 29).fleetOf('a'), 'f');
  const m = obj('a').motion;
  assert.deepEqual([m.stops.at(-1).ref, m.stops.at(-1).arriveJd], ['earth', later]);
  assert.equal(C.hostWorldId('a', T + 45, store.get().ctx), 'mars');
});

// ---------------------------------------------------------------------------------------------- M3

test('M3: a change of faction holds until the next one that is noted, which stays; leaving is a change like any other', () => {
  load([ship('a', 'Schist', at('ceres'), { faction: 'b' })]);
  S.assignFaction(['a'], 'n', T + 200);
  S.assignFaction(['a'], 'm', T + 100);
  assert.equal(changes('a'), 'start:b 100:m 200:n');
  S.assignFaction(['a'], null, T + 150);
  assert.equal(changes('a'), 'start:b 100:m 150:- 200:n');
  S.assignFaction(['a'], null, T + 300);
  assert.equal(changes('a'), 'start:b 100:m 150:- 200:n 300:-');
  S.assignFaction(['a'], 'b', T + 100); // on the date of another change: that one is changed
  assert.equal(changes('a'), 'start:b 150:- 200:n 300:-');
  assert.deepEqual(F.nextFactionChange(obj('a'), T + 160), { jd: T + 200, faction: 'n' });
  assert.equal(F.nextFactionChange(obj('a'), T + 300), null);
  S.assignFaction(['a'], 'm');
  assert.equal(changes('a'), 'start:m', 'for the whole story: as if it had never been anything else');
  for (let k = 0; k < 6; k++) history.undo();
  assert.deepEqual([obj('a').faction, obj('a').factionWas], ['b', undefined]);
});

// ---------------------------------------------------------------------------------------------- M4

test('M4: put in a fleet and taken out at once: everything is as it was, the faction and the trips too', () => {
  const pennant = ship('p', 'Pennant', trip('earth', 30, { ref: 'venus' }), { faction: 'm' });
  load([fleet('h', 'Home Guard', at('earth'), { faction: 'n' }), fleet('g', 'Other', at('earth'), { faction: 'b' }), pennant, ship('q', 'Quail', at('earth'), { faction: 'm' })]);
  const before = structuredClone([obj('p'), obj('q')]);
  S.joinFleetNow(['p', 'q'], 'h');
  assert.equal(G(T).factionOf('p'), 'n');
  S.leaveFleetNow(['p', 'q']);
  assert.deepEqual([obj('p'), obj('q')], before);
  // also after a reload, when the steps are forgotten: the faction (the trips were taken off, and that was said)
  S.joinFleetNow(['p', 'q'], 'h');
  load(JSON.parse(JSON.stringify(store.get().objects)));
  S.leaveFleetNow(['p', 'q']);
  assert.deepEqual([obj('q'), obj('p').faction, obj('p').factionWas], [before[1], 'm', undefined]);
  // when what it hung on has been given another course meanwhile, the old one no longer fits, and is not put back
  load([fleet('h', 'Home Guard', at('earth')), fleet('g', 'Other', at('earth')), ship('q', 'Quail', trip('earth', 30, { ref: 'mars' }))]);
  clock(T + 2); S.joinFleetNow(['q'], 'g'); // (in Other from day 2)
  clock(T + 9); S.joinFleetNow(['q'], 'h');
  S.setMotions([{ id: 'g', motion: trip('earth', 4, { ref: 'venus' }) }], 'send Other away');
  S.leaveFleetNow(['q']);
  { const c = settle(), t = T + 9; assert.ok(km(C.positionOf('q', t - 1e-6, c), C.positionOf('q', t + 1e-6, c)) < 60, 'it does not jump'); }
  // straight from one fleet into another and out again: it is in the first again
  load([fleet('h', 'Home Guard', at('earth'), { faction: 'n' }), fleet('g', 'Other', at('earth'), { faction: 'b' }), ship('q', 'Quail', inFleet('h'))]);
  clock(T + 5); S.joinFleetNow(['q'], 'g');
  load(JSON.parse(JSON.stringify(store.get().objects))); clock(T + 5);
  S.leaveFleetNow(['q']);
  assert.deepEqual([T, T + 5, T + 50].map((t) => G(t).fleetOf('q')), ['h', 'h', 'h']);
  // a day in it is a stay: then it keeps the fleet's faction
  clock(T + 6); S.leaveFleetNow(['q']);
  assert.equal(G(T + 7).factionOf('q'), 'n');
});

// ---------------------------------------------------------------------------------------------- M5

test('M5: a ship that leaves a fleet on the very date it sets out leaves the world: the same exact trip as a ship that leaves it itself', () => {
  for (const how of ['from the beginning', 'attached']) {
    const list = [fleet('f', 'First Fleet', trip('earth', 30, { ref: 'ceres', departStr: '+40' }, { ref: 'mars' })), ship('s', 'Ares', inFleet(how === 'attached' ? 'g' : 'f')), ship('x', 'Same', at('earth')), ...(how === 'attached' ? [fleet('g', 'Second Fleet', inFleet('f'))] : [])];
    load(list); clock(T + 30);
    const ctx = store.get().ctx;
    S.setMotions(['s', 'x'].map((id) => ({ id, motion: planCourse(obj(id), { ref: 'vesta' }, {}, T + 30, ctx).apply(true) })), 'go');
    const c = settle(), legOf = (id) => { const o = c.byId.get(id); return C.legData(o, o.motion.stops.length - 2, c); };
    assert.equal(legOf('s').thrustKey, legOf('x').thrustKey, how);
    assert.equal(C.thrustStatus(legOf('s')), 'refined', 'worked out exactly');
    assert.equal(obj('s').motion.stops.at(-1).arriveJd, obj('x').motion.stops.at(-1).arriveJd);
    // and deleting the fleet moves it nowhere
    const when = dates(-20, 200), was = places('s', when);
    S.deleteObject('f');
    same(was, places('s', when), when, `deleting First Fleet (${how})`);
  }
});

test('M5: also a trip saved without its starting world, from a stay in a fleet, stays where it is when the fleet is deleted', () => {
  const f = fleet('f', 'First Fleet', trip('earth', 30, { ref: 'ceres' }));
  // (as the version before this one saved it)
  const s = ship('s', 'Ares', { kind: 'route', profile: 'thrust', accelG: 0.02, stops: [{ ref: 'f', joined: true, arriveJd: null, departJd: T + 30 }, { ref: 'vesta', arriveJd: T + 66.7, departJd: null, leg: { profile: 'thrust', mode: 'rendezvous', accelG: 0.02 } }] });
  load([f, s]);
  const when = dates(-20, 200), was = places('s', when), leg = C.legData(obj('s'), 0, store.get().ctx);
  assert.equal(C.thrustStatus(leg), 'refined');
  S.deleteObject('f');
  same(was, places('s', when), when, 'deleting First Fleet');
});

test('M5: a trip to a fleet that stands at a world ends at that world; one to a ship there, and one saved earlier, is as it was', () => {
  const plan = { ref: 'mars', departStr: '+300' }; // (it is at Mars when the others arrive, and goes on later)
  load([fleet('f', 'Mars Guard', trip('earth', -200, plan, { ref: 'ceres' })), ship('k', 'Kestrel', trip('earth', -200, plan, { ref: 'ceres' })), ship('a', 'Ares', at('earth')), ship('b', 'Badger', at('earth')), ship('c', 'Cutter', at('earth'))]);
  const ctx = store.get().ctx, go = (id, ref) => { const m = planCourse(obj(id), { ref }, {}, T, ctx).apply(true); return { ...obj(id), motion: m }; };
  const [toFleet, toShip, toMars] = [go('a', 'f'), go('b', 'k'), go('c', 'mars')], c = C.createContext([...ctx.byId.values()].map((o) => ({ a: toFleet, b: toShip, c: toMars }[o.id] ?? o)));
  settle(c);
  const leg = (id) => C.legData(c.byId.get(id), 0, c);
  assert.deepEqual([leg('a').endpointIds, leg('b').endpointIds, leg('c').endpointIds], [['earth', 'mars'], ['earth'], ['earth', 'mars']]);
  assert.equal(C.thrustStatus(leg('a')), 'refined');
  // the same stop as a story saved before fleets held ships has it: without the mark, worked out as it always was
  const old = structuredClone(toFleet); delete old.motion.stops.at(-1).atWorld;
  const c2 = C.createContext([...ctx.byId.values()].map((o) => (o.id === 'a' ? old : o)));
  assert.deepEqual(C.legData(old, 0, c2).endpointIds, ['earth']);
});
// ---------------------------------------------------------------------------------------------- the smaller ones

test('m7: "only Mars" means what is there and what is on the way there, on the timeline as in the list', async () => {
  const { computeMilestones } = await import('../../src/sim/milestones.js');
  const { computeTrips } = await import('../../src/sim/trips.js');
  const { filterOf } = await import('../../src/sim/filter.js');
  load([ship('to', 'Bound', trip('earth', -2, { ref: 'mars' })), ship('fro', 'Leaving', trip('mars', -2, { ref: 'earth' })), ship('at', 'There', at('mars'))]);
  store.set({ filter: { kind: 'place', id: 'mars' } });
  const s = store.get(), f = filterOf(s), trips = computeTrips(s.objects, s.ctx, computeMilestones(s.objects, s.ctx));
  assert.deepEqual(s.objects.filter((o) => f.object(o.id)).map((o) => o.name), ['Bound', 'There']);
  assert.deepEqual(trips.filter(f.trip).map((t) => t.objId), ['to']);
  store.set({ filter: null });
});

test('m8: the question before deleting a fleet speaks of the ships that are in it on this date, and says of the others when they were', () => {
  load([fleet('f', 'First Fleet', at('earth')), fleet('g', 'Home Guard', at('earth')), ship('a', 'Resolute', inFleet('f')), ship('b', 'Audacious', inFleet('f')), ship('c', 'Vigilant', at('earth'))]);
  S.joinFleetNow(['g'], 'f');
  clock(T + 10); S.leaveFleetNow(['a']); S.leaveFleetNow(['g']);
  clock(T + 200); S.joinFleetNow(['c'], 'f');
  const said = (jd) => describeDeletion('f', store.get().ctx, jd).map((d) => `${d.name} ${d.text}`);
  const now = said(T + 90);
  assert.equal(now.length, 3);
  assert.match(now[0], /^Audacious stays where it is/);
  assert.match(now[1], /^2 ships \(Resolute, Vigilant\) are not in it on this date, but are at another time in the scenario/);
  assert.match(now[2], /^Home Guard is not attached to it on this date, but is earlier in the scenario/);
  assert.match(said(T + 5)[0], /^2 ships \(Resolute, Audacious\) stay/);
  assert.match(said(T + 5)[2], /^Home Guard is attached to it/);
});

test('m12: damaged faction data is never dropped without a word: each thing is named, and the text is kept before anything is saved over it', () => {
  const good = { version: 1, ephemeris: 3, upgrade: 2, name: 'Hurt', events: [{ id: 'e', jd: T, title: 'Parley', notes: '', color: '#ffcc66', faction: 'zz' }], factions: [FACTIONS[0], { ...FACTIONS[1], id: 'n' }],
    objects: [ship('a', 'Ardent', at('earth'), { faction: 'gone' }), ship('b', 'Badger', at('earth'), { faction: 'n', factionWas: [{ faction: 'n' }, { until: T, faction: null }] })] };
  localStorage.clear();
  localStorage.setItem('ssm.scenario.v1', JSON.stringify(good));
  const r = SC.loadStored();
  assert.equal(r.status, 'loaded');
  assert.equal(r.kept, true);
  assert.equal(r.skipped.length, 4);
  for (const word of [/“Navy” and “Mars Republic”/, /Ardent is in a faction that is not in this scenario/, /Badger: a change of faction has no date/, /“Parley” belongs to a faction/]) assert.ok(r.skipped.some((x) => word.test(x)), `${word}: ${r.skipped.join(' | ')}`);
  assert.equal(SC.saveNow(), false, 'nothing is saved over it until he has been told');
  assert.equal(SC.readDamaged(), JSON.stringify(good));
  assert.ok(r.skipped.every((x) => !/\bid\b|faction: /.test(x)), 'in plain words');
  SC.releaseDamaged();
  // what this version itself saves is read without a word
  load([ship('a', 'Ardent', at('earth'), { faction: 'n' })]);
  S.assignFaction(['a'], null, T + 3); S.assignFaction(['a'], 'b', T + 9);
  assert.deepEqual(SC.validateScenario(JSON.parse(JSON.stringify(SC.serializeScenario()))).errors, []);
});

test('c16: the factions something has been in are those it really was in, also through a fleet that changed its own', () => {
  load([fleet('f', 'Raiders', at('ceres'), { faction: 'b' }), ship('a', 'Schist', inFleet('f'))]);
  S.assignFaction(['f'], 'm', T + 5);
  clock(T + 20); S.leaveFleetNow(['a']);
  clock(T + 30); S.assignFaction(['a'], 'n', T + 30);
  assert.deepEqual(F.groupsOf(store.get()).factionsOf('a').map((w) => [w.faction, w.until - T]), [['b', 5], ['m', 30], ['n', Infinity]]);
});
void TR;

test('M5: a route typed in the form to a fleet that stands at a world ends at that world too, and a stop deleted since keeps doing so', () => {
  load([fleet('f', 'Mars Guard', trip('earth', -200, { ref: 'mars', departStr: '+300' }, { ref: 'ceres' })), ship('a', 'Ares', at('earth'))]);
  const { ctx } = store.get(), draft = (atWorld) => C.resolveRoute({ profile: 'thrust', accelG: 0.02, stops: [{ ref: 'earth', departStr: String(T + 3) }, { ref: 'f', atWorld }] }, ctx, parseDateToJd);
  const [marked, old] = [draft(true), draft(false)];
  assert.deepEqual([marked.legs[0].endpointIds, old.legs[0].endpointIds], [['earth', 'mars'], ['earth']]);
  assert.ok(!('atWorld' in old.stops[1]), 'a stop saved without the mark is not given it');
  S.upsertObject({ ...obj('a'), motion: { kind: 'route', profile: 'thrust', accelG: 0.02, stops: marked.stops } });
  const when = dates(-20, 200), was = places('a', when);
  S.deleteObject('f');
  same(was, places('a', when), when, 'deleting Mars Guard');
  assert.equal(obj('a').motion.stops[1].atWorld, true);
});
