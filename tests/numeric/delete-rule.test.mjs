// Deleting something that other things depend on (src/sim/dependants.js, deleteObject in src/sim/store.js).
// The rule: deleting a thing removes only that thing; everything else stays where it was and goes where it was going,
// and nothing is left that refers to the deleted thing. Runs offline.
//   node --test tests/numeric/delete-rule.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installPretendBrowser } from '../lib/pretend-browser.mjs';

installPretendBrowser();
const { buildCatalog } = await import('../../src/data/catalog.js');
const { initEphemeris } = await import('../../src/sim/ephemeris.js');
const C = await import('../../src/sim/custom.js');
const { withoutObject, dependantsOf, describeDeletion } = await import('../../src/sim/dependants.js');
const { planCourse } = await import('../../src/sim/commands.js');
const { computeTrajectoryNow, pendingTrajectoryCount } = await import('../../src/sim/trajectory.js');
const { store, history, deleteObject } = await import('../../src/sim/store.js');
const { applyScenario, emptyScenario } = await import('../../src/sim/scenario.js');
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
    for (const o of ctx.byId.values()) {
      if (o.motion?.kind !== 'route' || C.isSetAside(o.id, ctx)) continue;
      for (let i = 0; i < o.motion.stops.length - 1; i++) {
        if (o.motion.stops[i].departJd == null || (o.motion.stops[i + 1].aborted ?? o.motion.stops[i + 1]).arriveJd == null) continue;
        const leg = C.legData(o, i, ctx);
        if (leg.thrustParams) computeTrajectoryNow('thrust', leg.thrustParams);
        if (leg.nbodyParams) computeTrajectoryNow('ballistic', leg.nbodyParams);
        if (leg.driftParams) computeTrajectoryNow('drift', leg.driftParams);
      }
      const d = C.terminalDrift(o, ctx);
      if (d) C.driftResult(d) ?? computeTrajectoryNow('drift', { key: `${d.t.toFixed(7)}|${d.r.map((x) => x.toFixed(11)).join(',')}|${d.v.map((x) => x.toFixed(13)).join(',')}`, r0: d.r, v0: d.v, t0: d.t });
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

test('a ship at a deleted base keeps the base\'s place on its world; one that kept a fixed distance keeps the place, not the gap', () => {
  const baseOnMars = { ...base, id: 'ob', name: 'Olympus Base', type: 'base', motion: { kind: 'colocated', parent: 'mars', label: 'Surface', lat: 18.65, lon: 226.2 } };
  const r1 = remove([baseOnMars, ship('a', 'Ardent', { kind: 'colocated', parent: 'ob', label: 'Docked' })], 'ob');
  assert.deepEqual(r1.objects[0].motion, baseOnMars.motion);
  sound(r1.after);
  // an escort 500 km off a station
  const r2 = remove([station(), ship('e', 'Escort', orbit('st', 500))], 'st');
  assert.deepEqual(r2.objects[0].motion, station().motion);
  assert.ok(worstKm('e', r2.before, r2.after, dates(T, T + 30)) < 501, 'within the gap that was given up');
  sound(r2.after);
  // ... but beside a fixed point in space the gap can be kept, and is
  const buoy = { ...base, id: 'bu', name: 'Buoy', type: 'other', motion: { kind: 'fixed', x: 2.5, y: -1, z: 0.1 } };
  const r3 = remove([buoy, ship('e', 'Escort', orbit('bu', 500))], 'bu');
  assert.equal(r3.objects[0].motion.kind, 'fixed');
  assert.ok(worstKm('e', r3.before, r3.after, dates(T, T + 300)) < 1e-3);
  sound(r3.after);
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
  assert.deepEqual(stop.motion, st.motion);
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
  assert.deepEqual(now[0].motion.stops[0].motion, st.motion, 'the trip now starts from the station\'s own orbit');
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

test('deleting a ship that is under way: what rode it takes its course; what chased it ends where it would have been', () => {
  const ctx0 = C.createContext([]);
  const liner = ship('liner', 'Liner', route(ctx0, [{ ref: 'earth', departStr: String(T) }, { ref: 'jupiter' }], 'thrust', 0.05));
  const rider = ship('r', 'Pinnace', { kind: 'colocated', parent: 'liner', label: 'Docked' });
  const ctx1 = C.createContext([liner]);
  const chaser = ship('c', 'Chaser', route(ctx1, [{ ref: 'mars', departStr: String(T + 3) }, { ref: 'liner', leg: torch('rendezvous', 0.5) }], 'thrust', 0.5));
  const hunter = ship('h', 'Hunter', route(ctx1, [{ ref: 'mars', departStr: String(T + 4) }, { ref: 'liner', leg: torch('intercept', 0.5) }], 'thrust', 0.5));
  const objects = [liner, rider, chaser, hunter];
  const { before, after, objects: now } = remove(objects, 'liner', T + 5);
  assert.ok(!refersTo(now, 'liner'));
  sound(after);
  // the rider flies the liner's course
  assert.deepEqual(now.find((o) => o.id === 'r').motion, liner.motion);
  assert.ok(worstKm('r', before, after, dates(T - 5, liner.motion.stops[1].arriveJd + 30, 60)) < 1e-3);
  // the chaser and the hunter arrive when and where they would have
  for (const id of ['c', 'h']) {
    const was = objects.find((o) => o.id === id), o = now.find((x) => x.id === id);
    const a = C.legData(was, 0, before), b = C.legData(o, 0, after);
    const stop = o.motion.stops[1];
    assert.equal(stop.kind, 'waypoint');
    assert.equal(stop.was, 'Liner');
    assert.equal(C.nameOfStop(stop, after), 'where Liner was');
    assert.ok(Math.abs(C.legArrival(a) - C.legArrival(b)) < 2e-5, `${o.name}: arrives within two seconds of when it would have (${((C.legArrival(a) - C.legArrival(b)) * 86400).toFixed(2)} s)`);
    const tArr = C.legArrival(a);
    assert.ok(worstKm(id, before, after, dates(T, tArr - 0.01, 40)) < 2000, `${o.name}: on the same path to within its own length of a moment's flight (${worstKm(id, before, after, dates(T, tArr - 0.01, 40)).toFixed(1)} km)`);
  }
  // the hunter flew through and drifts on with its own speed, as before
  const hEnd = C.legArrival(C.legData(objects[3], 0, before));
  assert.ok(worstKm('h', before, after, dates(hEnd + 1, hEnd + 60, 12)) < 5e5, 'and drifts on the same way afterwards');
});

test('a stay with a ship that is deleted becomes two points: where it was on arrival, and where it would have been at departure', () => {
  const ctx0 = C.createContext([]);
  const liner = ship('liner', 'Liner', route(ctx0, [{ ref: 'earth', departStr: String(T) }, { ref: 'jupiter' }], 'thrust', 0.05));
  const ctx1 = C.createContext([liner]);
  const tender = ship('t', 'Tender', route(ctx1, [{ ref: 'mars', departStr: String(T + 3) }, { ref: 'liner', departStr: '+6', leg: torch('rendezvous', 0.5) }, { ref: 'ceres', leg: torch('rendezvous', 0.5) }], 'thrust', 0.5));
  const { before, after, objects: now } = remove([liner, tender], 'liner', T + 5);
  sound(after);
  const stops = now[0].motion.stops;
  assert.equal(stops.length, 4, 'the stay is two stops now');
  assert.deepEqual(stops.map((s) => s.kind ?? 'place'), ['place', 'waypoint', 'waypoint', 'place']);
  assert.equal(stops[2].leg.profile, 'linear');
  assert.equal(stops[2].departJd, tender.motion.stops[1].departJd, 'it leaves when it would have');
  // it leaves from exactly where the liner would have been, so the trip on to Ceres is the same trip
  const a = C.legData(tender, 1, before), b = C.legData(now[0], 2, after);
  assert.ok(dist(a.P0, b.P0) / KM < 1e-3);
  assert.ok(Math.abs(C.legArrival(a) - C.legArrival(b)) < 1e-9);
  assert.ok(worstKm('t', before, after, dates(tender.motion.stops[1].departJd, C.legArrival(a) + 10, 40)) < 1e-3);
});

test('the question before deleting names everything that depends on the thing, and what becomes of each', () => {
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
  assert.match(said.Escort, /^keeps a fixed distance from it: it will stay on the same orbit round Earth, as a ship on its own \(the distance between the two is not kept\)\.$/);
  assert.equal(said['Far Horizon'], 'has a trip that ends at it and is on its way there now: the trip keeps its dates and uses the place where Gateway Station would have been.');
  assert.equal(said.Outbound, 'has a trip that starts from it: the trip keeps its dates and uses the place where Gateway Station would have been.');
  assert.equal(said.Bystander, undefined);
  assert.deepEqual(describeDeletion('s', ctx, T), [], 'nothing depends on the bystander');
  // and of a ship under way
  const liner = ship('liner', 'Liner', route(C.createContext([]), [{ ref: 'earth', departStr: String(T) }, { ref: 'jupiter' }], 'thrust', 0.05));
  const ctx2 = C.createContext([liner, ship('r', 'Pinnace', { kind: 'colocated', parent: 'liner' }), ship('c', 'Chaser', route(C.createContext([liner]), [{ ref: 'mars', departStr: String(T + 3) }, { ref: 'liner' }]))]);
  const said2 = Object.fromEntries(describeDeletion('liner', ctx2, T).map((d) => [d.name, d.text]));
  assert.equal(said2.Pinnace, 'is docked at it: it will fly the course Liner was on, as a ship on its own.');
  assert.equal(said2.Chaser, 'has a trip that ends at it: the trip keeps its dates and ends at the point where Liner would have been then; from there it coasts on.');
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
  assert.equal(s.focus, 'sun');
  assert.deepEqual([...s.ctx.problems.keys()], []);
  history.undo();
  s = store.get();
  assert.equal(s.objects.length, 3);
  s.objects.forEach((x, i) => assert.equal(x, held[i], 'the same object as before, not a copy'));
  history.redo();
  assert.ok(!refersTo(store.get().objects, 'st'));
});
