// Deleting something that other things depend on (src/sim/dependants.js, deleteObject in src/sim/store.js).
// The rule: deleting a thing removes only that thing; everything else stays where it was and goes where it was going,
// and nothing is left that refers to the deleted thing. Runs offline.
//   node --test tests/numeric/delete-rule.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installPretendBrowser } from '../lib/pretend-browser.mjs';

installPretendBrowser();
const { buildCatalog } = await import('../../src/data/catalog.js');
const { initEphemeris } = await import('../../src/sim/ephemeris.js');
const C = await import('../../src/sim/custom.js');
const { withoutObject, dependantsOf, describeDeletion } = await import('../../src/sim/dependants.js');
const { planCourse } = await import('../../src/sim/commands.js');
const { computeTrajectoryNow, pendingTrajectoryCount } = await import('../../src/sim/trajectory.js');
const { store, history, deleteObject } = await import('../../src/sim/store.js');
const { applyScenario, emptyScenario, serializeScenario, validateScenario } = await import('../../src/sim/scenario.js');
const { civilToJd, parseDateToJd } = await import('../../src/astro/time.js');

initEphemeris(buildCatalog());
const T = civilToJd(2187, 3, 14);
const base = { color: '#ff8800', notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true };
const orbit = (parent, aKm) => ({ kind: 'orbit', parent, aKm, e: 0, iDeg: 0, omDeg: 0, wDeg: 0, m0Deg: 0, epochJd: T });
const station = (id = 'st', name = 'Gateway Station', motion = orbit('earth', 42164)) => ({ ...base, id, name, type: 'station', motion });
const ship = (id, name, motion, extra = {}) => ({ ...base, id, name, type: 'ship', drive: { kind: 'torch', accelG: 0.3 }, motion, ...extra });
const torch = (mode = 'rendezvous', g = 0.3) => ({ profile: 'thrust', mode, accelG: g });
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const KM = 1 / 149597870.7;

/** A route solved by the tool itself, as the object form does it. */
function route(ctx, stops, profile = 'thrust', accelG = 0.3) {
  const res = C.resolveRoute({ profile, accelG, stops }, ctx, parseDateToJd);
  assert.deepEqual(res.errors, []);
  return { kind: 'route', profile, accelG, stops: res.stops };
}
/** Work every leg out in full (the background jobs, done now), so that both sides of a comparison are final. */
function settle(ctx) {
  for (let pass = 0; pass < 3; pass++) {
    // (the objects, and the courses kept for deleted ones, which are worked out as objects of their own)
    const all = new Map([...ctx.byId.values()].map((o) => [o.id, o]));
    if (C.keptDef) for (const o of ctx.byId.values()) for (const n of C.keptRefsOf(o.motion)) { const g = C.keptDef(n); if (g) all.set(g.id, g); }
    for (const o of all.values()) {
      if (o.motion?.kind !== 'route' || C.isSetAside(o.id, ctx)) continue;
      for (let i = 0; i < o.motion.stops.length - 1; i++) {
        if (o.motion.stops[i].departJd == null || (o.motion.stops[i + 1].aborted ?? o.motion.stops[i + 1]).arriveJd == null) continue;
        const leg = C.legData(o, i, ctx);
        if (leg.thrustParams) computeTrajectoryNow('thrust', leg.thrustParams);
        if (leg.nbodyParams) computeTrajectoryNow('ballistic', leg.nbodyParams);
        if (leg.driftParams) computeTrajectoryNow('drift', leg.driftParams);
      }
      const d = C.terminalDrift(o, ctx);
      if (d && d.r) C.driftResult(d) ?? computeTrajectoryNow('drift', { key: `${d.t.toFixed(7)}|${d.r.map((x) => x.toFixed(11)).join(',')}|${d.v.map((x) => x.toFixed(13)).join(',')}`, r0: d.r, v0: d.v, t0: d.t });
    }
    ctx.posCache.clear();
  }
}
/** Delete `id` from `objects` by the rule and return { before, after, objects }: both contexts, settled. */
function remove(objects, id, jd = T) {
  const before = C.createContext(objects);
  settle(before);
  const out = withoutObject(id, objects, before, jd);
  const after = C.createContext(out.objects);
  settle(after);
  return { before, after, objects: out.objects, changed: out.changed };
}
/** Where an object is at each of the dates, in both stories: the greatest difference, in km. */
function worstKm(id, before, after, dates) {
  let worst = 0;
  for (const t of dates) worst = Math.max(worst, dist(C.positionOf(id, t, before), C.positionOf(id, t, after)) / KM);
  return worst;
}
const refersTo = (objects, id) => JSON.stringify(objects).includes(`"${id}"`);
const sound = (ctx) => assert.deepEqual([...ctx.problems.keys()], [], 'nothing is set aside afterwards');
/** "Has not moved": to the precision of the arithmetic (a millimetre, in km). In practice the figures are equal to the last bit. */
const EXACT = 1e-6;
const dates = (t0, t1, n = 25) => Array.from({ length: n }, (_, k) => t0 + ((t1 - t0) * k) / (n - 1));

test('a ship docked at a deleted station stays on the station\'s orbit, as a ship on its own', () => {
  const objects = [station(), ship('a', 'Ardent', { kind: 'colocated', parent: 'st', label: 'Docked' })];
  const { before, after, objects: now, changed } = remove(objects, 'st');
  assert.deepEqual(changed, ['a']);
  assert.equal(now.length, 1);
  assert.deepEqual(now[0].motion, station().motion, 'it has the station\'s own motion now');
  assert.ok(!refersTo(now, 'st'));
  sound(after);
  assert.ok(worstKm('a', before, after, dates(T - 400, T + 4000)) < 1e-6, 'it is where it was, at every date');
  assert.deepEqual(objects[1].motion, { kind: 'colocated', parent: 'st', label: 'Docked' }, 'the story before is not touched');
});

test('a ship at a deleted base keeps the base\'s place on its world; one that kept a fixed distance goes on keeping it', () => {
  const baseOnMars = { ...base, id: 'ob', name: 'Olympus Base', type: 'base', motion: { kind: 'colocated', parent: 'mars', label: 'Surface', lat: 18.65, lon: 226.2 } };
  const r1 = remove([baseOnMars, ship('a', 'Ardent', { kind: 'colocated', parent: 'ob', label: 'Docked' })], 'ob');
  assert.deepEqual(r1.objects[0].motion, baseOnMars.motion);
  sound(r1.after);
  // An escort 500 km off a station: it goes on keeping those 500 km from where the station would be, at every date.
  // (The first rule gave the gap up, and the question then said "nothing else moves" of a ship that moved 500 km.)
  const r2 = remove([station(), ship('e', 'Escort', orbit('st', 500))], 'st');
  const keptAs = r2.objects[0].motion.parentKeptId;
  assert.deepEqual(r2.objects[0].motion, { ...orbit('st', 500), parent: null, parentWas: 'Gateway Station', parentKeptId: keptAs });
  assert.deepEqual(C.keptDef(keptAs).motion, station().motion, 'the station\'s motion is kept under that name');
  assert.ok(!refersTo(r2.objects, 'st'));
  assert.ok(worstKm('e', r2.before, r2.after, dates(T - 300, T + 3000, 60)) < EXACT, `it has not moved (${worstKm('e', r2.before, r2.after, dates(T - 300, T + 3000, 60))} km)`);
  sound(r2.after);
  // beside a fixed point in space, the same
  const buoy = { ...base, id: 'bu', name: 'Buoy', type: 'other', motion: { kind: 'fixed', x: 2.5, y: -1, z: 0.1 } };
  const r3 = remove([buoy, ship('e', 'Escort', orbit('bu', 500))], 'bu');
  assert.ok(worstKm('e', r3.before, r3.after, dates(T, T + 300)) < EXACT);
  sound(r3.after);
  // and beside a ship under way: the escort flies on beside the place where the liner would have been
  const liner = ship('liner', 'Liner', route(C.createContext([]), [{ ref: 'earth', departStr: String(T) }, { ref: 'jupiter' }], 'thrust', 0.05));
  const r4 = remove([liner, ship('e', 'Escort', orbit('liner', 500))], 'liner');
  assert.ok(worstKm('e', r4.before, r4.after, dates(T - 5, liner.motion.stops[1].arriveJd + 50, 80)) < EXACT);
  sound(r4.after);
});

test('trips that start from, stop at and end at a deleted station keep their dates and their paths', () => {
  const st = station();
  const ctx0 = C.createContext([st]);
  const out = ship('out', 'Outbound', route(ctx0, [{ ref: 'st', departStr: String(T + 5) }, { ref: 'mars' }]));
  const back = ship('in', 'Inbound', route(ctx0, [{ ref: 'mars', departStr: String(T + 5) }, { ref: 'st' }]));
  const via = ship('via', 'Caller', route(ctx0, [{ ref: 'moon', departStr: String(T + 2) }, { ref: 'st', departStr: '+3' }, { ref: 'mars' }]));
  const slow = ship('slow', 'Freighter', route(ctx0, [{ ref: 'st', departStr: String(T + 10) }, { ref: 'mars', arriveStr: String(T + 250) }], 'ballistic', null), { drive: { kind: 'coast' } });
  const objects = [st, out, back, via, slow];
  const { before, after, objects: now } = remove(objects, 'st');
  assert.ok(!refersTo(now, 'st'), 'nothing refers to the station any more');
  sound(after);
  for (const o of now) {
    const was = objects.find((x) => x.id === o.id);
    assert.deepEqual(o.motion.stops.map((s) => [s.arriveJd, s.departJd]), was.motion.stops.map((s) => [s.arriveJd, s.departJd]), `${o.name}: the dates are the same`);
    for (let i = 0; i < o.motion.stops.length - 1; i++) {
      const a = C.legData(was, i, before), b = C.legData(o, i, after);
      assert.ok(Math.abs(C.legArrival(a) - C.legArrival(b)) < 1e-9, `${o.name} leg ${i + 1}: arrives when it did (${C.legArrival(a)} / ${C.legArrival(b)})`);
      assert.equal(C.thrustStatus(b), C.thrustStatus(a), `${o.name} leg ${i + 1}: worked out as fully as before`);
    }
    const t0 = was.motion.stops[0].departJd, t1 = was.motion.stops[was.motion.stops.length - 1].arriveJd;
    assert.ok(worstKm(o.id, before, after, dates(t0 - 3, t1 + 20, 60)) < 1e-3, `${o.name}: on the same path, before, during and after (${worstKm(o.id, before, after, dates(t0 - 3, t1 + 20, 60))} km)`);
  }
  // the stops that stood at the station now keep its motion, under its name
  const stop = now.find((o) => o.id === 'in').motion.stops[1];
  assert.equal(stop.ref, null);
  assert.equal(stop.kind, 'hold');
  assert.equal(stop.was, 'Gateway Station');
  assert.equal(stop.motion, undefined, 'by its name, not as a copy');
  assert.deepEqual(C.stopStandIn(stop).motion, st.motion);
  assert.equal(C.nameOfStop(stop, after), 'where Gateway Station was');
  // for an older copy of the tool, which does not know a kept place as the end of a torch trip, the stop also carries
  // the point where the station would have been on arrival (it used to aim such a trip at the centre of the Sun)
  assert.ok(dist([stop.x, stop.y, stop.z], C.positionOf('st', stop.arriveJd, before)) < 1e-12);
  // and the form accepts such a route as it is (a kept place may stand anywhere in it)
  const again = C.resolveRoute({ profile: 'thrust', accelG: 0.3, stops: now.find((o) => o.id === 'via').motion.stops.map((s) => (s.kind ? { raw: s } : { ref: s.ref, departStr: s.departJd == null ? '' : String(s.departJd), leg: s.leg })) }, after, parseDateToJd);
  assert.deepEqual(again.errors, []);
});

test('the reviewer\'s case: a docked ship sent off with G, then its station deleted', () => {
  const st = station('st', 'Hub Station');
  let a = ship('a', 'Ardent', { kind: 'colocated', parent: 'st', label: 'Docked' });
  const ctx0 = C.createContext([st, a]);
  const plan = planCourse(a, { ref: 'mars' }, { mode: 'rendezvous' }, T + 5, ctx0);
  assert.ok(plan.ok);
  a = { ...a, motion: plan.apply(true) };
  assert.equal(a.motion.stops[0].kind, 'hold');
  assert.equal(a.motion.stops[0].motion.parent, 'st');
  const jobsBefore = pendingTrajectoryCount();
  const t0 = performance.now();
  const { before, after, objects: now } = remove([st, a], 'st', T + 6);
  const ms = performance.now() - t0;
  assert.ok(ms < 3000, `deleting and working everything out again took ${ms.toFixed(0)} ms (it was 65 seconds)`);
  assert.ok(!refersTo(now, 'st'));
  sound(after);
  assert.deepEqual(C.stopStandIn(now[0].motion.stops[0]).motion, st.motion, 'the trip now starts from the station\'s own orbit');
  assert.equal(now[0].motion.stops[0].was, 'Hub Station');
  const leg = C.legData(now[0], 0, after);
  assert.ok(Math.hypot(...leg.P0) > 0.9, 'it starts near Earth, not at the centre of the Sun');
  assert.equal(C.thrustStatus(leg), 'refined');
  assert.ok(Math.abs(C.legArrival(leg) - C.legArrival(C.legData(a, 0, before))) < 1e-9);
  assert.ok(worstKm('a', before, after, dates(T, T + 20, 50)) < 1e-3);
  assert.ok(pendingTrajectoryCount() <= jobsBefore + 4, 'no pile of background work is left behind');
});

test('a leg that was cut short keeps the part already flown when the place it was bound for is deleted', () => {
  const st = station('st', 'Far Station', orbit('mars', 20000));
  let a = ship('a', 'Ardent', orbit('earth', 7000));
  let ctx = C.createContext([st, a]);
  a = { ...a, motion: planCourse(a, { ref: 'st' }, { mode: 'rendezvous' }, T, ctx).apply(true) };
  ctx = C.createContext([st, a]);
  settle(ctx);
  const mid = T + (a.motion.stops[1].arriveJd - T) * 0.4;
  a = { ...a, motion: planCourse(a, { ref: 'ceres' }, { mode: 'rendezvous' }, mid, ctx).apply(true) };
  assert.equal(a.motion.stops[1].kind, 'waypoint');
  assert.equal(a.motion.stops[1].aborted.ref, 'st', 'the cut leg remembers where it was bound');
  const { before, after, objects: now } = remove([st, a], 'st', mid + 1);
  assert.ok(!refersTo(now, 'st'));
  sound(after);
  assert.equal(now[0].motion.stops[1].aborted.kind, 'hold');
  assert.equal(now[0].motion.stops[1].aborted.was, 'Far Station');
  assert.ok(worstKm('a', before, after, dates(T - 1, a.motion.stops[2].arriveJd + 5, 80)) < 1e-3);
});

test('deleting a ship that is under way: what rode it takes its course; what chased it flies the very same chase', () => {
  const ctx0 = C.createContext([]);
  const liner = ship('liner', 'Liner', route(ctx0, [{ ref: 'earth', departStr: String(T) }, { ref: 'jupiter' }], 'thrust', 0.05));
  const rider = ship('r', 'Pinnace', { kind: 'colocated', parent: 'liner', label: 'Docked' });
  const ctx1 = C.createContext([liner]);
  const chaser = ship('c', 'Chaser', route(ctx1, [{ ref: 'mars', departStr: String(T + 3) }, { ref: 'liner', leg: torch('rendezvous', 0.5) }], 'thrust', 0.5));
  const hunter = ship('h', 'Hunter', route(ctx1, [{ ref: 'mars', departStr: String(T + 4) }, { ref: 'liner', leg: torch('intercept', 0.5) }], 'thrust', 0.5));
  const objects = [liner, rider, chaser, hunter];
  const { before, after, objects: now } = remove(objects, 'liner');
  assert.ok(!refersTo(now, 'liner'));
  sound(after);
  // the rider flies the liner's course
  assert.deepEqual(now.find((o) => o.id === 'r').motion, liner.motion);
  const end = liner.motion.stops[1].arriveJd;
  assert.ok(worstKm('r', before, after, dates(T - 5, end + 30, 60)) < EXACT);
  // The chaser and the hunter were aimed at a moving ship. What stands in for it moves exactly as it moved, so they
  // arrive at the same instant, on the same path, and are where they would have been at every date afterwards too.
  // (The first rule kept one point and the speed there: the chase arrived within seconds, the path was a little
  // off, and after arriving the ship was left behind by what it had caught.)
  for (const id of ['c', 'h']) {
    const was = objects.find((o) => o.id === id), o = now.find((x) => x.id === id);
    const a = C.legData(was, 0, before), b = C.legData(o, 0, after);
    const stop = o.motion.stops[1];
    assert.equal(stop.kind, 'hold');
    assert.equal(stop.was, 'Liner');
    assert.deepEqual(C.stopStandIn(stop).motion, liner.motion, 'the place kept is the liner\'s whole motion');
    assert.equal(C.nameOfStop(stop, after), 'where Liner was');
    assert.equal(C.legArrival(a), C.legArrival(b), `${o.name}: arrives at the same instant`);
    assert.ok(worstKm(id, before, after, dates(T - 2, end + 60, 120)) < EXACT, `${o.name}: where it would have been, at every date (${worstKm(id, before, after, dates(T - 2, end + 60, 120))} km)`);
  }
});

test('R5-1: a ship staying with a ship that is merely parked does not move when that ship is deleted', () => {
  // The reviewer's case. Bulldog flew to Mars long ago and is parked there. Lancer flies to Bulldog, stays 200 days,
  // then goes on to Earth. Delete Bulldog during the stay. The first rule took anything with a trip for a ship under
  // way and turned the stay into two points joined by a straight line: Lancer went from "parked at Bulldog" to
  // empty space, 54 million km off at once and 81 million km sixty days later.
  const ctx0 = C.createContext([]);
  const bulldog = ship('b', 'Bulldog', route(ctx0, [{ ref: 'earth', departStr: String(T - 400) }, { ref: 'mars' }]));
  const ctx1 = C.createContext([bulldog]);
  const lancer = ship('l', 'Lancer', route(ctx1, [{ ref: 'earth', departStr: String(T - 20) }, { ref: 'b', departStr: '+200' }, { ref: 'earth' }]));
  const arrive = lancer.motion.stops[1].arriveJd, leave = lancer.motion.stops[1].departJd;
  assert.ok(arrive < T && leave > T + 100, 'the delete falls in the stay');
  const { before, after, objects: now } = remove([bulldog, lancer], 'b');
  sound(after);
  assert.ok(!refersTo(now, 'b'));
  assert.equal(now[0].motion.stops.length, 3, 'the stay is still one stop');
  assert.equal(C.nameOfStop(now[0].motion.stops[1], after), 'where Bulldog was');
  const span = dates(T - 30, C.legArrival(C.legData(lancer, 1, before)) + 100, 200);
  const worst = worstKm('l', before, after, span);
  assert.ok(worst < EXACT, `Lancer is where it was at every date: on the way, during the stay, on the way home and after (${worst} km)`);
  // the other shapes of the same fault: a ship that ended its trip at a ship parked at a station, and at a moon
  for (const [world, aKm] of [['earth', 42164], ['europa', 4000]]) {
    const st = station('st', 'Gateway Station', orbit(world, aKm));
    const c0 = C.createContext([st]);
    const tug = ship('tug', 'Tug', route(c0, [{ ref: 'mars', departStr: String(T - 300) }, { ref: 'st' }]));
    const c1 = C.createContext([st, tug]);
    const late = ship('late', 'Latecomer', route(c1, [{ ref: 'mars', departStr: String(T - 60) }, { ref: 'tug' }]));
    const waits = ship('w', 'Waiter', route(c1, [{ ref: 'tug', departStr: String(T + 180) }, { ref: 'mars' }]));
    const r = remove([st, tug, late, waits], 'tug');
    sound(r.after);
    for (const id of ['late', 'w']) {
      const km = worstKm(id, r.before, r.after, dates(T - 100, T + 2000, 150));
      assert.ok(km < EXACT, `round ${world}: ${id} is where it was at every date (${km} km)`);
    }
  }
});

test('the question before deleting names everything that depends on the thing, and says the same thing the same way in every case', () => {
  const st = station();
  const ctx0 = C.createContext([st]);
  const objects = [
    st,
    ship('a', 'Ardent', { kind: 'colocated', parent: 'st', label: 'Docked' }),
    { ...base, id: 'h', name: 'Ring Habitat', type: 'habitat', motion: { kind: 'colocated', parent: 'st' } },
    ship('e', 'Escort', orbit('st', 500)),
    ship('f', 'Far Horizon', route(ctx0, [{ ref: 'mars', departStr: String(T - 1) }, { ref: 'st' }])),
    ship('o', 'Outbound', route(ctx0, [{ ref: 'st', departStr: String(T + 5) }, { ref: 'mars' }])),
    ship('s', 'Bystander', orbit('mars', 9000)),
  ];
  const ctx = C.createContext(objects);
  assert.deepEqual(dependantsOf('st', ctx).map((d) => d.obj.name), ['Ardent', 'Ring Habitat', 'Escort', 'Far Horizon', 'Outbound']);
  const said = Object.fromEntries(describeDeletion('st', ctx, T).map((d) => [d.name, d.text]));
  assert.equal(said.Ardent, 'is docked at it: it will stay on the same orbit round Earth, as a ship on its own.');
  assert.equal(said['Ring Habitat'], 'is placed at it: it will stay on the same orbit round Earth, as a habitat on its own.');
  assert.equal(said.Escort, 'keeps a fixed distance from it: it will keep that distance from the place where Gateway Station would have been.');
  assert.equal(said['Far Horizon'], 'has a trip that ends at it and is on its way there now: the trip keeps its dates and uses the place where Gateway Station would have been.');
  assert.equal(said.Outbound, 'has a trip that starts from it: the trip keeps its dates and uses the place where Gateway Station would have been.');
  assert.equal(said.Bystander, undefined);
  assert.deepEqual(describeDeletion('s', ctx, T), [], 'nothing depends on the bystander');
  // of a ship with a trip of its own, under way or long arrived: the same sentences
  const liner = ship('liner', 'Liner', route(C.createContext([]), [{ ref: 'earth', departStr: String(T) }, { ref: 'jupiter' }], 'thrust', 0.05));
  const ctx2 = C.createContext([liner, ship('r', 'Pinnace', { kind: 'colocated', parent: 'liner' }), ship('c', 'Chaser', route(C.createContext([liner]), [{ ref: 'mars', departStr: String(T + 3) }, { ref: 'liner' }])), ship('e', 'Escort', orbit('liner', 500))]);
  const said2 = Object.fromEntries(describeDeletion('liner', ctx2, T).map((d) => [d.name, d.text]));
  assert.equal(said2.Pinnace, 'is docked at it: it takes over the trip Liner has, with the same dates, as a ship on its own.');
  assert.equal(said2.Chaser, 'has a trip that ends at it: the trip keeps its dates and uses the place where Liner would have been.');
  assert.equal(said2.Escort, 'keeps a fixed distance from it: it will keep that distance from the place where Liner would have been.');
  // nothing in any question says that something is not kept, or coasts on, or becomes a point
  for (const t of [...Object.values(said), ...Object.values(said2)]) assert.doesNotMatch(t, /not kept|coasts on|the point where/);
});

test('R5-8: deleting something that is set aside asks a true question and leaves nothing worse than it was', () => {
  const docked = (id, name, parent) => ship(id, name, { kind: 'colocated', parent, label: 'Docked' });
  // A docked at B and B docked at A (a circle): delete A. It said "DockB … will stay at DockB" and placed B at itself.
  {
    const objects = [docked('A', 'DockA', 'B'), docked('B', 'DockB', 'A')];
    const ctx = C.createContext(objects);
    assert.equal(describeDeletion('A', ctx, T)[0].text, 'is docked at it: DockA has no place itself (it is set aside), so DockB will have none either and stays set aside until you edit it.');
    const out = withoutObject('A', objects, ctx).objects;
    assert.deepEqual(out.map((o) => o.motion), [{ kind: 'colocated', parent: null, label: 'Docked', parentWas: 'DockA' }]);
    const after = C.createContext(out);
    assert.equal(after.problems.get('B').kind, 'missing', 'it is set aside for what it is: placed at something that is gone');
    assert.doesNotMatch(JSON.stringify(out), /"parent":"[AB]"/, 'placed neither at the deleted object nor at itself');
  }
  // X placed at itself, Y docked at X, Z's trip stops at X: delete X. Y and Z were left pointing at the deleted object.
  {
    const X = docked('X', 'Selfish', 'X');
    const ctx0 = C.createContext([ship('p', 'Plain', orbit('mars', 9000))]);
    const Z = ship('Z', 'Caller', { ...route(ctx0, [{ ref: 'earth', departStr: String(T) }, { ref: 'p', departStr: '+5' }, { ref: 'mars' }]) });
    Z.motion = { ...Z.motion, stops: Z.motion.stops.map((s) => (s.ref === 'p' ? { ...s, ref: 'X' } : s)) };
    const objects = [X, docked('Y', 'Hanger', 'X'), Z];
    const ctx = C.createContext(objects);
    for (const d of describeDeletion('X', ctx, T)) assert.match(d.text, /Selfish has no place itself \(it is set aside\), so (Hanger|Caller) will have none either and stays set aside until you edit it\.$/);
    const out = withoutObject('X', objects, ctx).objects;
    assert.ok(!refersTo(out, 'X'), 'nothing is left pointing at the deleted object');
    const after = C.createContext(out);
    assert.deepEqual([...after.problems.values()].map((p) => p.kind), ['missing', 'missing']);
    assert.equal(C.nameOfStop(out.find((o) => o.id === 'Z').motion.stops[1], after), 'where Selfish was');
  }
  // Two trips that end at each other: delete one. The question promised a point and a coast; in fact it stays set aside.
  {
    const ctx0 = C.createContext([ship('p', 'Plain', orbit('mars', 9000))]);
    const mk = (id, name, to) => { const o = ship(id, name, route(ctx0, [{ ref: 'earth', departStr: String(T) }, { ref: 'p' }])); o.motion = { ...o.motion, stops: o.motion.stops.map((s) => (s.ref === 'p' ? { ...s, ref: to } : s)) }; return o; };
    const objects = [mk('A', 'Alpha', 'B'), mk('B', 'Bravo', 'A')];
    const ctx = C.createContext(objects);
    assert.equal(describeDeletion('A', ctx, T)[0].text, 'has a trip that ends at it: Alpha has no place itself (it is set aside), so Bravo will have none either and stays set aside until you edit it.');
    const out = withoutObject('A', objects, ctx).objects;
    assert.ok(!refersTo(out, 'A'));
    assert.ok(C.createContext(out).problems.has('B'), 'as the question said');
  }
});

test('a chain: each delete hands the place on, and nothing ever points at what is gone', () => {
  let objects = [station(), ship('b', 'Barge', { kind: 'colocated', parent: 'st' }), ship('a', 'Ardent', { kind: 'colocated', parent: 'b' })];
  const first = C.createContext(objects);
  const p0 = C.positionOf('a', T + 7, first);
  objects = withoutObject('b', objects, first, T).objects;
  assert.deepEqual(objects.find((o) => o.id === 'a').motion, { kind: 'colocated', parent: 'st' });
  const second = C.createContext(objects);
  objects = withoutObject('st', objects, second, T).objects;
  assert.deepEqual(objects, [{ ...ship('a', 'Ardent', station().motion) }]);
  const third = C.createContext(objects);
  sound(third);
  assert.ok(dist(C.positionOf('a', T + 7, third), p0) / KM < 1e-6);
});

test('through the store: delete, then undo, gives back the very objects that were there', () => {
  applyScenario({ ...emptyScenario(), view: { jd: T, focus: 'sun' } }, 'replace');
  const st = station();
  const a = ship('a', 'Ardent', { kind: 'colocated', parent: 'st', label: 'Docked' });
  const o = ship('o', 'Outbound', route(C.createContext([st]), [{ ref: 'st', departStr: String(T + 5) }, { ref: 'mars' }]));
  store.set({ objects: [st, a, o], selection: 'st', focus: 'st' });
  history.clear();
  const held = store.get().objects.slice();
  const step = deleteObject('st');
  assert.ok(history.isLatest(step));
  assert.equal(history.undoLabel(), 'delete Gateway Station');
  let s = store.get();
  assert.deepEqual(s.objects.map((x) => x.name), ['Ardent', 'Outbound']);
  assert.ok(!refersTo(s.objects, 'st'));
  assert.equal(s.selection, null);
  assert.equal(s.focus, 'earth', 'the camera goes on following the world the station was at');
  assert.deepEqual([...s.ctx.problems.keys()], []);
  history.undo();
  s = store.get();
  assert.equal(s.objects.length, 3);
  s.objects.forEach((x, i) => assert.equal(x, held[i], 'the same object as before, not a copy'));
  history.redo();
  assert.ok(!refersTo(store.get().objects, 'st'));
});

test('two ships whose courses involve each other, deleted one after the other: nothing is left pointing at either', () => {
  // Found when the reviewer's random driver was run again (2026-12-23). Hauler waits at Earth. Gig leaves from Hauler
  // for Mars; Hauler then flies to Gig; Yawl flies to Hauler. Delete Gig: Hauler's last stop keeps Gig's course, which
  // starts "from Hauler", so Hauler's own course now involves Hauler. Delete Hauler: the copy of her course kept for
  // Yawl still said "from Hauler", who was gone, and Yawl was set aside although the question had promised it its
  // place. The copy now carries a name, and says that name where it said "Hauler".
  const h0 = ship('H', 'Hauler', { kind: 'colocated', parent: 'earth', label: 'Docked' });
  const gig = ship('G', 'Gig', route(C.createContext([h0]), [{ ref: 'H', departStr: String(T + 1) }, { ref: 'mars' }]));
  const hauler = ship('H', 'Hauler', route(C.createContext([gig, h0]), [{ ref: 'earth', departStr: String(T + 10) }, { ref: 'G' }]));
  const yawl = ship('Y', 'Yawl', route(C.createContext([gig, hauler]), [{ ref: 'venus', departStr: String(T + 20) }, { ref: 'H' }]));
  const rider = ship('R', 'Rider', { kind: 'colocated', parent: 'H', label: 'Docked' });
  const escort = ship('E', 'Escort', orbit('H', 500));
  let objects = [gig, hauler, yawl, rider, escort];
  const first = C.createContext(objects);
  settle(first);
  sound(first);
  const span = dates(T - 5, T + 400, 80);
  const was = Object.fromEntries(['Y', 'R', 'E'].map((id) => [id, span.map((t) => C.positionOf(id, t, first))]));
  let ctx = first;
  for (const [id, name] of [['G', 'Gig'], ['H', 'Hauler']]) {
    const said = describeDeletion(id, ctx, T + 30);
    for (const d of said) assert.doesNotMatch(d.text, /set aside/, `${name}: ${d.name} ${d.text}`);
    objects = withoutObject(id, objects, ctx).objects;
    ctx = C.createContext(objects);
    settle(ctx);
    assert.ok(!refersTo(objects, id), `nothing refers to ${name}`);
    for (const o of objects) assert.deepEqual(C.referencedIds(o).filter((r) => !ctx.byId.has(r) && !['earth', 'mars', 'venus'].includes(r)), [], `${o.name} refers only to what is there`);
    sound(ctx);
    for (const o of objects) if (was[o.id]) {
      const worst = Math.max(...span.map((t, k) => dist(C.positionOf(o.id, t, ctx), was[o.id][k]) / KM));
      assert.ok(worst < EXACT, `after deleting ${name}, ${o.name} is where it was at every date (${worst} km)`);
    }
  }
  // Yawl's stop says the name Hauler's course is kept under. That course ends at where Gig was, and Gig's course, kept
  // too, started from Hauler: it now says the same name, so the two kept courses refer to each other as the ships
  // did. Rider, who was docked at Hauler, has her course; Escort keeps its distance from the same kept course.
  const stop = objects.find((o) => o.id === 'Y').motion.stops[1];
  assert.match(stop.keptId, /^gone:/);
  assert.equal(stop.was, 'Hauler');
  assert.equal(stop.motion, undefined);
  const haulers = C.keptDef(stop.keptId).motion;
  const gigs = C.keptRefsOf(haulers).filter((n) => n !== stop.keptId);
  assert.equal(gigs.length, 1, 'Hauler\'s kept course uses one other: Gig\'s');
  assert.ok(JSON.stringify(C.keptDef(gigs[0]).motion).includes(`"keptId":"${stop.keptId}"`), 'and Gig\'s says Hauler\'s name');
  assert.deepEqual(C.keptRefsOf(objects.find((o) => o.id === 'Y').motion).sort(), [stop.keptId, gigs[0]].sort());
  assert.deepEqual(objects.find((o) => o.id === 'R').motion, haulers);
  assert.equal(objects.find((o) => o.id === 'E').motion.parentKeptId, stop.keptId);
  assert.ok(!JSON.stringify(objects).includes('"motion":{"kind":"route","stops":[{"ref":null,"kind":"hold","motion"'), 'no copy is written into a stop');
  // such a story is saved and read again as it is, and a kept name that nothing declares is a missing reference
  const again = C.createContext(JSON.parse(JSON.stringify(objects)));
  settle(again);
  sound(again);
  assert.ok(Math.max(...span.map((t, k) => dist(C.positionOf('Y', t, again), was.Y[k]) / KM)) < EXACT);
  const broken = [{ ...yawl, motion: { ...yawl.motion, stops: [yawl.motion.stops[0], { ...yawl.motion.stops[1], ref: 'gone:nothing' }] } }];
  assert.equal(C.createContext(broken).problems.get('Y')?.kind, 'missing');
});

test('R5-2: a kept stop handed to the route solver as it is stored is solved again, like the same stop in the form', () => {
  // (the reviewer's t4.mjs and t4b.mjs hand it over this way; the first fix only covered the form's own way)
  const st = station('gw', 'Gateway', orbit('mars', 20000));
  const ctx0 = C.createContext([st]);
  const wren = ship('w', 'Wren', route(ctx0, [{ ref: 'earth', departStr: String(T + 10) }, { ref: 'gw' }]));
  const { after, objects: now } = remove([st, wren], 'gw');
  const kept = now[0].motion.stops[1];
  assert.equal(kept.was, 'Gateway');
  for (const [later, accelG] of [[3, 0.3], [40, 0.3], [0, 0.05]]) {
    const draft = { profile: 'thrust', accelG, stops: [{ ref: 'earth', departStr: String(T + 10 + later) }, { raw: kept }] };
    const res = C.resolveRoute(draft, after, parseDateToJd);
    assert.deepEqual(res.errors, [], `leaving ${later} days later at ${accelG} g`);
    // the same edit of the trip while the station is still there gives the same arrival, to the bit
    const live = C.resolveRoute({ profile: 'thrust', accelG, stops: [{ ref: 'earth', departStr: String(T + 10 + later) }, { ref: 'gw' }] }, ctx0, parseDateToJd);
    assert.equal(res.stops[1].arriveJd, live.stops[1].arriveJd);
    assert.equal(res.stops[1].was, 'Gateway');
    assert.equal(res.stops[1].keptId, kept.keptId);
    assert.deepEqual(C.stopStandIn(res.stops[1]).motion, st.motion);
  }
});

// ---------------------------------------------------------------------------------------------- the final review: A3

const fixture = (name) => JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8'));
/** How many copies of a deleted thing's course are written out inside a motion (the older form), at any depth. */
function copiesIn(m) {
  if (!m) return 0;
  let n = 0;
  if (m.parentMotion) n += 1 + copiesIn(m.parentMotion);
  for (const s of m.stops ?? []) for (const x of [s, s?.aborted]) {
    if (x?.kind !== 'hold' || !x.motion) continue;
    if (x.was != null && (x.motion.parent || x.motion.parentMotion || x.motion.parentKeptId || x.motion.kind === 'route' || x.motion.kind === 'fixed' || x.motion.kind === 'lagrange')) n += 1;
    n += copiesIn(x.motion);
  }
  return n;
}
/** The story as it is saved, read in a fresh process (nothing remembered from this one): tests/lib/reopen-job.mjs. */
function reopened(doc, dates) {
  const dir = mkdtempSync(join(tmpdir(), 'ssm-reopen-'));
  try {
    const file = join(dir, 'story.json');
    writeFileSync(file, JSON.stringify({ doc, dates }));
    const run = spawnSync(process.execPath, [fileURLToPath(new URL('../lib/reopen-job.mjs', import.meta.url)), file], { encoding: 'utf8', maxBuffer: 1 << 28 });
    assert.equal(run.status, 0, run.stderr);
    return JSON.parse(run.stdout.trim().split('\n').pop());
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const worstOf = (ids, dates, where, was) => Math.max(0, ...ids.flatMap((id) => dates.map((t, k) => dist(where(id, t, k), was[id][k]) / KM)));

test('A3: twelve ships that each call three times at the one before, deleted oldest first: the story does not swell, and nothing moves', () => {
  // The final review's case (grow.mjs). Each stop at a deleted ship held a copy of that ship's whole trip, with the
  // copies it held itself inside: 0.43 million characters at the 6th delete, 11.5 million at the 9th, which the
  // browser would not store, and the page fell over at the 10th. A deleted thing's course is now kept once.
  const objects = fixture('calling-ships.json');
  assert.equal(objects.length, 12);
  applyScenario({ ...emptyScenario(), objects }, 'replace');
  const first = store.get().ctx;
  settle(first);
  sound(first);
  const last = Math.max(...objects.flatMap((o) => (o.motion.stops ?? []).map((s) => s.arriveJd ?? 0)));
  const span = dates(T - 5, last + 40, 70);
  const was = Object.fromEntries(objects.map((o) => [o.id, span.map((t) => C.positionOf(o.id, t, first))]));
  const size = () => JSON.stringify(serializeScenario()).length;
  const size0 = size(), texts = [JSON.stringify(store.get().objects)];
  let worst = 0, slowest = 0, biggest = 0;
  for (let k = 0; k < 10; k++) {
    const t0 = performance.now();
    deleteObject(`g${k}`);
    const ctx = store.get().ctx;
    C.checkTrips(ctx);
    slowest = Math.max(slowest, performance.now() - t0);
    biggest = Math.max(biggest, size());
    assert.ok(size() <= 1.5 * size0, `after ${k + 1} deletes the story is ${size()} characters (it began at ${size0})`);
    assert.ok(slowest < 1500, `delete ${k + 1} took ${slowest.toFixed(0)} ms`);
    texts.push(JSON.stringify(store.get().objects));
    settle(ctx);
    sound(ctx);
    worst = Math.max(worst, worstOf(store.get().objects.map((o) => o.id), span, (id, t) => C.positionOf(id, t, ctx), was));
    assert.ok(worst < EXACT, `after ${k + 1} deletes everything left is where it was at every date (${worst} km)`);
  }
  const s = store.get();
  assert.equal(s.objects.length, 2);
  assert.equal(copiesIn(s.objects[0].motion) + copiesIn(s.objects[1].motion), 0, 'no copy is written into a stop');
  const doc = JSON.parse(JSON.stringify(serializeScenario()));
  assert.equal(doc.version, 1);
  assert.equal(Object.keys(doc.kept).length, 10, 'ten courses are kept, each once');
  // read again in a fresh process, as after closing the browser: everything is where it was
  const again = reopened(doc, span);
  assert.deepEqual([again.ok, again.errors, again.problems], [true, [], []]);
  assert.equal(again.text, JSON.stringify(s.objects.map((o) => o.motion)), 'the trips are read as they were saved');
  const far = worstOf(s.objects.map((o) => o.id), span, (id, t, k) => again.at[id][k], was);
  assert.ok(far < EXACT, `reopened, everything is where it was (${far} km)`);
  // undo gives the story back delete by delete, the very text; redo deletes again
  for (let k = 10; k > 0; k--) { history.undo(); assert.equal(JSON.stringify(store.get().objects), texts[k - 1], `undo ${k}`); }
  assert.equal(size(), size0);
  for (let k = 1; k <= 10; k++) { history.redo(); assert.equal(JSON.stringify(store.get().objects), texts[k], `redo ${k}`); }
  console.log(`      [A3] 12 calling ships, 10 deletes: largest saved text ${biggest} characters (began at ${size0}), slowest delete ${slowest.toFixed(0)} ms, worst difference ${Math.max(worst, far)} km`);
});

test('A3: a story saved with copies inside copies opens, is slimmed, and everything is where the build that saved it had it', () => {
  // tests/fixtures/nested-copies-ec4434a.json: two stories as the reviewed build saved them after deletes, and where
  // that build had every object. (The second holds a copy that carries a name of the older kind, by which its own
  // course referred to itself.)
  for (const story of fixture('nested-copies-ec4434a.json').stories) {
    const before = JSON.stringify(story.doc).length;
    assert.ok(story.doc.objects.reduce((n, o) => n + copiesIn(o.motion), 0) > 0, 'the saved story holds copies');
    const res = validateScenario(structuredClone(story.doc));
    assert.equal(res.ok, true, res.errors?.join());
    const objects = res.scenario.objects;
    assert.equal(objects.reduce((n, o) => n + copiesIn(o.motion), 0), 0, `${story.name}: no copy is left written out`);
    applyScenario(res.scenario, 'replace');
    const ctx = store.get().ctx;
    settle(ctx);
    sound(ctx);
    const ids = objects.map((o) => o.id);
    assert.deepEqual(ids, Object.keys(story.at));
    const worst = worstOf(ids, story.dates, (id, t) => C.positionOf(id, t, ctx), story.at);
    assert.ok(worst < EXACT, `${story.name}: everything is where the build that saved it had it (${worst} km)`);
    // saved again it is small, and read again (here, and in a fresh process) it is the same story
    const doc = JSON.parse(JSON.stringify(serializeScenario()));
    const after = JSON.stringify(doc).length;
    // (a story with one copy of each course has nothing to lose: it is given names, a few characters each)
    assert.ok(after < (story.deleted.length > 2 ? before / 3 : before * 1.1), `${story.name}: ${before} characters as it was saved, ${after} saved again`);
    const twice = validateScenario(structuredClone(doc));
    assert.deepEqual(twice.scenario.objects, objects, 'read again, nothing changes any more');
    const again = reopened(doc, story.dates);
    assert.deepEqual([again.ok, again.errors, again.problems], [true, [], []]);
    assert.equal(again.text, JSON.stringify(objects.map((o) => o.motion)));
    const far = worstOf(ids, story.dates, (id, t, k) => again.at[id][k], story.at);
    assert.ok(far < EXACT, `${story.name}: and in a fresh process (${far} km)`);
    console.log(`      [A3] ${story.name}: ${before} characters as saved, ${after} after slimming; worst difference ${Math.max(worst, far)} km`);
  }
});

test('A3: merging a story into itself gives the copies their own kept courses, which see the copies', () => {
  // Alder's trip ends at a station; Birch's ends at Alder. Delete Alder: Birch's stop says Alder's kept course, which
  // ends "at the station". Merge the story into itself: the second Birch must travel to where a second Alder would
  // be, at the SECOND station, so that deleting the first station does not touch it.
  const st = station('st', 'Gateway Station');
  const alder = ship('A', 'Alder', route(C.createContext([st]), [{ ref: 'mars', departStr: String(T + 3) }, { ref: 'st' }]));
  const birch = ship('B', 'Birch', route(C.createContext([st, alder]), [{ ref: 'venus', departStr: String(T + 40) }, { ref: 'A' }]));
  applyScenario({ ...emptyScenario(), objects: [st, alder, birch] }, 'replace');
  deleteObject('A');
  const doc = JSON.parse(JSON.stringify(serializeScenario()));
  applyScenario(validateScenario(structuredClone(doc)).scenario, 'merge');
  let s = store.get();
  assert.equal(s.objects.length, 4);
  const [st1, b1, st2, b2] = s.objects;
  assert.deepEqual([st1.id, b1.id], ['st', 'B']);
  assert.ok(st2.id !== 'st' && b2.id !== 'B');
  assert.deepEqual(C.referencedIds(b1).filter((x) => s.ctx.byId.has(x)), ['st']);
  assert.deepEqual(C.referencedIds(b2).filter((x) => s.ctx.byId.has(x)), [st2.id], 'the copy\'s kept course refers to the copy of the station');
  settle(s.ctx);
  sound(s.ctx);
  const span = dates(T, T + 200, 40);
  const was = span.map((t) => C.positionOf(b2.id, t, s.ctx));
  assert.ok(Math.max(...span.map((t, k) => dist(C.positionOf('B', t, s.ctx), was[k]) / KM)) < EXACT, 'both are in the same place, as the two stations are');
  deleteObject('st');
  s = store.get();
  settle(s.ctx);
  sound(s.ctx);
  assert.equal(s.objects.find((o) => o.id === b2.id), b2, 'the copy is not touched by deleting the first station');
  assert.ok(Math.max(...span.map((t, k) => dist(C.positionOf(b2.id, t, s.ctx), was[k]) / KM)) < EXACT);
  assert.ok(Math.max(...span.map((t, k) => dist(C.positionOf('B', t, s.ctx), was[k]) / KM)) < EXACT);
});
