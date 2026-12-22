// Scenarios saved before the moons were corrected: trips that involve a moon are re-solved, others are left alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCatalog } from '../../src/data/catalog.js';
import { initEphemeris } from '../../src/sim/ephemeris.js';
import { createContext, solveThrustLegNow, solveBrachistochroneTime, legData, legState } from '../../src/sim/custom.js';
import { computeTrajectoryNow } from '../../src/sim/trajectory.js';
import { validateScenario, exampleScenario } from '../../src/sim/scenario.js';
import { migrateScenario, EPHEMERIS_VERSION } from '../../src/sim/migrate.js';
import { civilToJd } from '../../src/astro/time.js';

initEphemeris(buildCatalog());
const T0 = civilToJd(2187, 3, 1);
const base = { type: 'ship', color: '#ff8800', notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true, drive: { kind: 'torch', accelG: 0.3 } };
const thrust = { profile: 'thrust', mode: 'rendezvous', accelG: 0.3 };
const ctx0 = createContext([]);

/** A validated pre-scenic document (no `ephemeris` field). */
function oldDoc(objects) {
  const res = validateScenario({ version: 1, name: 'Old', objects, events: [], view: { jd: T0 } });
  assert.ok(res.ok, res.errors.join('; '));
  assert.equal(res.scenario.ephemeris, 1);
  return res.scenario;
}

test('a torch trip to a moon is re-solved and reported', () => {
  const dep = { ref: 'earth', arriveJd: null, departJd: T0 };
  const truth = solveThrustLegNow(dep, { ref: 'titan' }, T0, thrust, ctx0).arriveJd;
  const stale = truth + 0.37; // what the old moon position would have given, more or less
  const ship = { ...base, id: 's1', name: 'Kestrel', motion: { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [dep, { ref: 'titan', arriveJd: stale, departJd: null, leg: thrust }] } };
  const mig = migrateScenario(oldDoc([ship]));
  assert.equal(mig.migrated, true);
  assert.equal(mig.scenario.ephemeris, EPHEMERIS_VERSION);
  assert.equal(mig.touched, 1);
  assert.equal(mig.changes.length, 1);
  assert.deepEqual([mig.changes[0].object, mig.changes[0].from, mig.changes[0].to], ['Kestrel', 'Earth', 'Titan']);
  assert.ok(Math.abs(mig.changes[0].oldJd - stale) < 1e-9);
  const arrive = mig.scenario.objects[0].motion.stops[1].arriveJd;
  assert.ok(Math.abs(arrive - truth) < 1e-6, `arrival re-solved: ${arrive} vs ${truth}`);
  // the input document is not modified
  assert.equal(ship.motion.stops[1].arriveJd, stale);
});

test('a trip that does not involve a moon is left exactly as saved', () => {
  const odd = T0 + 9.123; // not what the solver would give
  const ship = { ...base, id: 's2', name: 'Mule', motion: { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [{ ref: 'earth', arriveJd: null, departJd: T0 }, { ref: 'mars', arriveJd: odd, departJd: null, leg: thrust }] } };
  const toMoon = { ...base, id: 's3', name: 'Luna Bus', motion: { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [{ ref: 'earth', arriveJd: null, departJd: T0 }, { ref: 'moon', arriveJd: T0 + 0.5, departJd: null, leg: thrust }] } };
  const mig = migrateScenario(oldDoc([ship, toMoon]));
  assert.equal(mig.changes.length, 0);
  assert.equal(mig.touched, 0, "Earth's Moon was not changed, so trips to it are not touched");
  assert.equal(mig.scenario.objects[0].motion.stops[1].arriveJd, odd);
  assert.equal(mig.scenario.objects[1].motion.stops[1].arriveJd, T0 + 0.5);
});

test('a solved brachistochrone leg to a moon is re-solved; an explicit arrival is kept', () => {
  const dep = { ref: 'mars', arriveJd: null, departJd: T0 };
  const T = solveBrachistochroneTime(dep, { ref: 'europa' }, T0, 0.3, ctx0);
  const solved = { ...base, id: 's4', name: 'Solved', motion: { kind: 'route', profile: 'brachistochrone', accelG: 0.3, stops: [dep, { ref: 'europa', arriveJd: T0 + T + 0.2, departJd: null, solved: true }] } };
  const explicit = { ...base, id: 's5', name: 'Explicit', motion: { kind: 'route', profile: 'brachistochrone', accelG: 0.3, stops: [dep, { ref: 'europa', arriveJd: T0 + T + 0.2, departJd: null }] } };
  const mig = migrateScenario(oldDoc([solved, explicit]));
  assert.equal(mig.touched, 2);
  assert.equal(mig.changes.length, 1);
  assert.equal(mig.changes[0].object, 'Solved');
  assert.ok(Math.abs(mig.scenario.objects[0].motion.stops[1].arriveJd - (T0 + T)) < 1e-9);
  assert.equal(mig.scenario.objects[1].motion.stops[1].arriveJd, T0 + T + 0.2);
});

test('a course change on the way to a moon is put back on the leg, and the next leg follows', () => {
  const dep = { ref: 'earth', arriveJd: null, departJd: T0 };
  const io = { ref: 'io', arriveJd: T0 + 8, departJd: null, leg: thrust };
  const cut = T0 + 3;
  // snapshot deliberately off the leg (as if taken with the old Io position)
  const wp = { ref: null, kind: 'waypoint', x: 1.5, y: 0.2, z: 0.01, vx: 0.2, vy: 0.1, vz: 0, arriveJd: cut, departJd: cut, aborted: io };
  const mars = { ref: 'mars', arriveJd: T0 + 9, departJd: null, leg: thrust };
  const ship = { ...base, id: 's6', name: 'Diverted', motion: { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [dep, wp, mars] } };
  const mig = migrateScenario(oldDoc([ship]));
  const stops = mig.scenario.objects[0].motion.stops;
  // expected snapshot: the state on the Earth -> Io torch leg at the cut time
  const ctx = createContext(mig.scenario.objects);
  const leg = legData(mig.scenario.objects[0], 0, ctx);
  computeTrajectoryNow('thrust', leg.thrustParams);
  const st = legState(leg, cut);
  for (const [k, v] of [['x', st.r[0]], ['y', st.r[1]], ['z', st.r[2]], ['vx', st.v[0]], ['vy', st.v[1]], ['vz', st.v[2]]]) {
    assert.ok(Math.abs(stops[1][k] - v) < 1e-9, `waypoint ${k} lies on the leg`);
  }
  assert.notEqual(stops[1].x, 1.5);
  // the leg after the course change departs from the corrected state, so its arrival is solved again
  const truth = solveThrustLegNow(stops[1], { ref: 'mars' }, cut, thrust, ctx).arriveJd;
  assert.ok(Math.abs(stops[2].arriveJd - truth) < 1e-6);
  assert.ok(mig.changes.some((c) => c.to === 'Mars'));
});

test('documents already saved with the corrected moons are not touched', () => {
  const sc = { ...oldDoc([]), ephemeris: EPHEMERIS_VERSION };
  const mig = migrateScenario(sc);
  assert.equal(mig.migrated, false);
  assert.equal(mig.scenario, sc);
  const ex = validateScenario(JSON.parse(JSON.stringify(exampleScenario(civilToJd(2026, 12, 22))))).scenario;
  assert.equal(ex.ephemeris, EPHEMERIS_VERSION, 'new documents carry the marker');
});

test('the example scenario of v0.3.0 has no trip that involves a moon', () => {
  const ex = JSON.parse(JSON.stringify(exampleScenario(civilToJd(2026, 12, 22))));
  delete ex.ephemeris;
  const mig = migrateScenario(validateScenario(ex).scenario);
  assert.equal(mig.migrated, true);
  assert.equal(mig.touched, 0);
  assert.equal(mig.changes.length, 0);
});
