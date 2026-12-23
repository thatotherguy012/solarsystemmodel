// Scenarios saved before positions were corrected: trips that involve a corrected world are re-solved, others are left
// alone. Generation 1 (v0.3.0): the moons and the small bodies have moved since. Generation 2: the small bodies only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildCatalog } from '../../src/data/catalog.js';
import { initEphemeris } from '../../src/sim/ephemeris.js';
import { createContext, solveThrustLegNow, solveBrachistochroneTime, legData, legState } from '../../src/sim/custom.js';
import { computeTrajectoryNow } from '../../src/sim/trajectory.js';
import { smallBodyPosition } from '../../src/astro/smallbodies.js';
import { getBody } from '../../src/sim/ephemeris.js';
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
/** A validated document from the time between the two corrections (moons right, small bodies still on old ellipses). */
function middleDoc(objects, events = []) {
  const res = validateScenario({ version: 1, ephemeris: 2, name: 'Middle', objects, events, view: { jd: T0 } });
  assert.ok(res.ok, res.errors.join('; '));
  assert.equal(res.scenario.ephemeris, 2, 'the marker of the document is kept until it is migrated');
  return res.scenario;
}
const torch = (id, name, to, arriveJd, from = 'earth') => ({ ...base, id, name, motion: { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [{ ref: from, arriveJd: null, departJd: T0 }, { ref: to, arriveJd, departJd: null, leg: thrust }] } });
const arrival = (from, to) => solveThrustLegNow({ ref: from, arriveJd: null, departJd: T0 }, { ref: to }, T0, thrust, ctx0).arriveJd;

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

test('documents already saved with the corrected positions are not touched', () => {
  const sc = { ...oldDoc([]), ephemeris: EPHEMERIS_VERSION };
  const mig = migrateScenario(sc);
  assert.equal(mig.migrated, false);
  assert.equal(mig.scenario, sc);
  const ex = validateScenario(JSON.parse(JSON.stringify(exampleScenario(civilToJd(2026, 12, 22))))).scenario;
  assert.equal(ex.ephemeris, EPHEMERIS_VERSION, 'new documents carry the marker');
});

test('the example scenario of v0.3.0: only Ardent, which goes on to Ceres, is looked at', () => {
  const ex = JSON.parse(JSON.stringify(exampleScenario(civilToJd(2026, 12, 22))));
  delete ex.ephemeris;
  const before = validateScenario(JSON.parse(JSON.stringify(ex))).scenario, mig = migrateScenario(validateScenario(ex).scenario);
  assert.equal(mig.migrated, true);
  assert.equal(mig.touched, 1);
  // (in 2027 the old Ceres was still in its right place: the arrival comes out the same to the second, so nothing is listed)
  assert.deepEqual([mig.changes, mig.kept, mig.moved], [[], [], []]);
  for (const [i, o] of mig.scenario.objects.entries()) assert.deepEqual(o, before.objects[i], o.name);
});

test('a document from between the two corrections: trips to asteroids, dwarf planets and comets are re-solved', () => {
  const objects = [
    torch('c1', 'Dawn II', 'ceres', arrival('earth', 'ceres') + 1.3),
    torch('c2', 'Snowball', 'halley', arrival('earth', 'halley') + 0.8),
    torch('c3', 'Stamford', 'charon', arrival('earth', 'charon') + 0.6), // Pluto's moons went with Pluto
    torch('c4', 'Titan Ferry', 'titan', T0 + 11.4), // the moons were right already: not touched, whatever it says
    torch('c5', 'Mule', 'mars', T0 + 5.25),
  ];
  const events = [{ id: 'e1', jd: objects[0].motion.stops[1].arriveJd, title: 'Dawn II at Ceres', notes: '', color: '#ffcc66' }];
  const mig = migrateScenario(middleDoc(objects, events));
  assert.equal(mig.from, 2);
  assert.equal(mig.scenario.ephemeris, EPHEMERIS_VERSION);
  assert.deepEqual(mig.changes.map((c) => c.object).sort(), ['Dawn II', 'Snowball', 'Stamford']);
  assert.equal(mig.touched, 3);
  for (const [i, id] of ['ceres', 'halley', 'charon'].entries()) assert.ok(Math.abs(mig.scenario.objects[i].motion.stops[1].arriveJd - arrival('earth', id)) < 1e-6, id);
  assert.equal(mig.scenario.objects[3].motion.stops[1].arriveJd, T0 + 11.4);
  assert.equal(mig.scenario.objects[4].motion.stops[1].arriveJd, T0 + 5.25);
  assert.deepEqual(mig.events.map((e) => [e.title, e.object, e.to]), [['Dawn II at Ceres', 'Dawn II', 'Ceres']]);
});

test('between the two corrections the dwarf planets kept their sizes, so none is reported as resized', () => {
  const station = { ...base, id: 's1', name: 'Eris Low Station', type: 'station', drive: undefined, motion: { kind: 'orbit', parent: 'eris', aKm: 4129, e: 0, iDeg: 0, nodeDeg: 0, periDeg: 0, m0Deg: 0, epochJd: T0 } };
  assert.equal(migrateScenario(oldDoc([station])).resized.length, 1);
  assert.equal(migrateScenario(middleDoc([station])).resized.length, 0);
});

test('a trip to a base on an asteroid, and one that follows a ship bound for one, count too', () => {
  const camp = { ...base, id: 'camp', name: 'Vesta Camp', type: 'base', drive: undefined, motion: { kind: 'colocated', parent: 'vesta', label: 'Surface' } };
  const ship = torch('v1', 'Hauler', 'camp', arrival('earth', 'vesta') + 0.5);
  const mig = migrateScenario(middleDoc([camp, ship]));
  assert.equal(mig.changes.length, 1);
  assert.deepEqual([mig.changes[0].object, mig.changes[0].to], ['Hauler', 'Vesta Camp']);
  // the base itself keeps its record: it stands on Vesta, wherever Vesta is
  assert.deepEqual(mig.scenario.objects[0], middleDoc([camp]).objects[0]);
});

test('after the correction a trip to Ceres ends at the place JPL has for Ceres', () => {
  const mig = migrateScenario(middleDoc([torch('c1', 'Dawn II', 'ceres', arrival('earth', 'ceres') + 1.3)]));
  const ship = mig.scenario.objects[0], ctx = createContext([ship]), leg = legData(ship, 0, ctx), at = ship.motion.stops[1].arriveJd;
  computeTrajectoryNow('thrust', leg.thrustParams);
  const end = legState(leg, at).r, ceres = smallBodyPosition(getBody('ceres').ephem.model, at);
  assert.ok(Math.hypot(...end.map((x, i) => x - ceres[i])) * 149597870.7 < 100, 'within 100 km');
});

test('a trip to a moon that keeps its dates is still reported: its path and burns changed', () => {
  // a coasting transfer has fixed dates, and so has an arrival typed by hand: neither is re-timed, but both now
  // meet the moon at a different place, so the owner must be told (the first delivery listed only moved arrivals)
  const dep = { ref: 'earth', arriveJd: null, departJd: T0 };
  const coast = { ...base, id: 's7', name: 'Hermes', drive: { kind: 'coast' }, motion: { kind: 'route', profile: 'ballistic', stops: [dep, { ref: 'europa', arriveJd: T0 + 900, departJd: null }] } };
  const typed = { ...base, id: 's8', name: 'Explicit', motion: { kind: 'route', profile: 'brachistochrone', accelG: 0.3, stops: [{ ref: 'mars', arriveJd: null, departJd: T0 }, { ref: 'titan', arriveJd: T0 + 30, departJd: null }] } };
  const planets = { ...base, id: 's9', name: 'Mule', drive: { kind: 'coast' }, motion: { kind: 'route', profile: 'ballistic', stops: [dep, { ref: 'mars', arriveJd: T0 + 250, departJd: null }] } };
  const mig = migrateScenario(oldDoc([coast, typed, planets]));
  assert.equal(mig.changes.length, 0, 'no arrival moved');
  assert.deepEqual(mig.kept.map((c) => [c.object, c.from, c.to]), [['Hermes', 'Earth', 'Europa'], ['Explicit', 'Mars', 'Titan']]);
  assert.equal(mig.kept[0].jd, T0 + 900);
  assert.equal(mig.touched, 2);
  assert.equal(mig.scenario.objects[0].motion.stops[1].arriveJd, T0 + 900);
});

test('a re-timed trip is listed as moved, never as keeping its dates', () => {
  const dep = { ref: 'earth', arriveJd: null, departJd: T0 };
  const truth = solveThrustLegNow(dep, { ref: 'titan' }, T0, thrust, ctx0).arriveJd;
  const ship = { ...base, id: 's10', name: 'Kestrel', motion: { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [dep, { ref: 'titan', arriveJd: truth + 0.37, departJd: null, leg: thrust }] } };
  const mig = migrateScenario(oldDoc([ship]));
  assert.equal(mig.changes.length, 1);
  assert.deepEqual(mig.kept, []);
});

test('what moves without a date moving is reported too: a recorded course change, an object at a resized dwarf planet, an event on an old arrival', () => {
  const dep = { ref: 'earth', arriveJd: null, departJd: T0 };
  const truth = solveThrustLegNow(dep, { ref: 'titan' }, T0, thrust, ctx0).arriveJd;
  const kestrel = { ...base, id: 'k1', name: 'Kestrel', motion: { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [dep, { ref: 'titan', arriveJd: truth + 0.4, departJd: null, leg: thrust }] } };
  // a course change recorded on the way to Io, deliberately off the leg (as if taken with the old Io)
  const io = { ref: 'io', arriveJd: T0 + 8, departJd: null, leg: thrust };
  const wp = { ref: null, kind: 'waypoint', x: 1.5, y: 0.2, z: 0.01, vx: 0.2, vy: 0.1, vz: 0, arriveJd: T0 + 3, departJd: T0 + 3, aborted: io };
  const diverted = { ...base, id: 'd1', name: 'Diverted', motion: { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [dep, wp, { ref: 'mars', arriveJd: T0 + 9, departJd: null, leg: thrust }] } };
  const station = { ...base, id: 's1', name: 'Eris Low Station', type: 'station', drive: undefined, motion: { kind: 'orbit', parent: 'eris', aKm: 4129, e: 0, iDeg: 0, nodeDeg: 0, periDeg: 0, m0Deg: 0, epochJd: T0 } };
  const res = validateScenario({ version: 1, name: 'Old', objects: [kestrel, diverted, station], view: { jd: T0 },
    events: [{ id: 'e1', jd: truth + 0.4, title: 'Kestrel reaches Titan', notes: '', color: '#ffcc66' }, { id: 'e2', jd: T0 + 50, title: 'Unrelated', notes: '', color: '#ffcc66' }] });
  assert.ok(res.ok, res.errors.join('; '));
  const mig = migrateScenario(res.scenario);
  assert.equal(mig.moved.length, 1);
  assert.equal(mig.moved[0].object, 'Diverted');
  assert.equal(mig.moved[0].toward, 'Io');
  assert.ok(mig.moved[0].km > 1000, `the recorded point moved ${mig.moved[0].km.toFixed(0)} km`);
  assert.deepEqual(mig.resized, [{ object: 'Eris Low Station', worlds: ['Eris'] }]);
  assert.equal(mig.events.length, 1);
  assert.deepEqual([mig.events[0].title, mig.events[0].object, mig.events[0].to], ['Kestrel reaches Titan', 'Kestrel', 'Titan']);
  assert.ok(Math.abs(mig.events[0].newJd - truth) < 1e-6);
  // the event itself is not moved
  assert.equal(mig.scenario.events[0].jd, truth + 0.4);
});

// ------------------------------------------------------------------ defects found by the second hostile review

/** Earth to Ceres to Mars with a stop of `stopDays` at Ceres, saved with Ceres on its old path (arrival 5.9 h too early). */
function quickturn(stopDays, more = []) {
  const real = arrival('earth', 'ceres'), old = real - 5.9 / 24;
  const ship = { ...base, id: 'q1', name: 'Quickturn', motion: { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [
    { ref: 'earth', arriveJd: null, departJd: T0 }, { ref: 'ceres', arriveJd: old, departJd: old + stopDays, leg: thrust }, ...(more.length ? more : [{ ref: 'mars', arriveJd: old + 10.7, departJd: null, leg: thrust }])] } };
  return { real, old, ship };
}
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol, `${a} is not ${b}`);

test('a stop that the new arrival overtakes keeps its length, and the departure that moved is reported', () => {
  const MIN29 = 29 / 1440, { real, old, ship } = quickturn(MIN29);
  const mig = migrateScenario(middleDoc([ship])), s = mig.scenario.objects[0].motion.stops;
  near(s[1].arriveJd, real);
  near(s[1].departJd - s[1].arriveJd, MIN29); // (it used to become nothing)
  near(s[2].arriveJd, solveThrustLegNow(s[1], { ref: 'mars' }, s[1].departJd, thrust, ctx0).arriveJd);
  const c = mig.changes.find((x) => x.to === 'Ceres');
  near(c.departs.oldJd, old + MIN29); near(c.departs.newJd, s[1].departJd);
  near(c.stop.oldDays, MIN29); near(c.stop.newDays, MIN29);
});

test('a departure that is still possible stays where it is, and a ship that passes through goes on passing through', () => {
  const long = quickturn(10), a = migrateScenario(middleDoc([long.ship]));
  assert.equal(a.scenario.objects[0].motion.stops[1].departJd, long.old + 10);
  assert.equal(a.changes[0].departs, undefined);
  near(a.changes[0].stop.newDays, 10 - 5.9 / 24, 1e-4);
  const none = quickturn(0), b = migrateScenario(middleDoc([none.ship])), s = b.scenario.objects[0].motion.stops[1];
  assert.equal(s.departJd, s.arriveJd);
  near(b.changes[0].departs.newJd, none.real);
});

test('when a departure moves, an engine cut after it moves with it, and an arrival typed by hand that is now too early is named', () => {
  const at = quickturn(0.02), cut = at.old + 0.02 + 2 / 24, wp = { ref: null, kind: 'waypoint', x: 1, y: 1, z: 0, vx: 0, vy: 0, vz: 0, arriveJd: cut, departJd: null, aborted: { ref: 'mars', arriveJd: at.old + 10.7, departJd: null, leg: thrust } };
  const a = migrateScenario(middleDoc([quickturn(0.02, [wp]).ship])), s = a.scenario.objects[0].motion.stops;
  near(s[2].arriveJd - s[1].departJd, 2 / 24);
  near(a.moved[0].oldJd, cut); near(a.moved[0].jd, s[2].arriveJd);
  const typed = { ref: 'mars', arriveJd: at.old + 0.2, departJd: null, leg: { profile: 'linear' } };
  const b = migrateScenario(middleDoc([quickturn(0.02, [typed]).ship]));
  assert.equal(b.scenario.objects[0].motion.stops[2].arriveJd, at.old + 0.2, 'what was typed is not rewritten');
  assert.equal(b.kept.length, 1);
  assert.ok(b.kept[0].leavesJd > b.kept[0].jd);
});

test('the same trip made twice on one route is reported twice, each with its own old date', () => {
  const real = arrival('earth', 'ceres'), stops = [{ ref: 'earth', arriveJd: null, departJd: T0 }, { ref: 'ceres', arriveJd: real - 0.2, departJd: T0 + 20, leg: thrust }, { ref: 'earth', arriveJd: T0 + 30, departJd: T0 + 60, leg: thrust }, { ref: 'ceres', arriveJd: T0 + 70, departJd: null, leg: thrust }];
  const mig = migrateScenario(middleDoc([{ ...base, id: 'f1', name: 'Ferry', motion: { kind: 'route', profile: 'thrust', accelG: 0.3, stops } }]));
  const there = mig.changes.filter((c) => c.from === 'Earth' && c.to === 'Ceres');
  assert.equal(there.length, 2);
  near(there[0].oldJd, real - 0.2); near(there[1].oldJd, T0 + 70);
});

test('every event within a day of a date that moved, or between its old and its new date, is reported with that date', () => {
  const { real, old, ship } = quickturn(29 / 1440);
  const ev = (id, jd) => ({ id, jd, title: id, notes: '', color: '#ffcc66' });
  const mig = migrateScenario(middleDoc([ship], [ev('lands', old), ev('strike', old + 0.25), ev('eve', old - 0.9), ev('next day', real + 0.95), ev('before', old - 1.1), ev('after', real + 1.1)]));
  const about = (id) => mig.events.filter((e) => e.id === id && e.to === 'Ceres').map((e) => e.what);
  for (const id of ['lands', 'strike', 'eve', 'next day']) assert.deepEqual(about(id), ['arrival', 'departure'], id);
  assert.deepEqual(about('before'), []);
  const strike = mig.events.find((e) => e.id === 'strike');
  near(strike.oldJd, old); near(strike.newJd, real);
  // an arrival that moves by days: what was between the two dates has changed sides
  const late = torch('c1', 'Dawn II', 'ceres', real - 5), mig2 = migrateScenario(middleDoc([late], [ev('between', real - 2.5)]));
  assert.equal(mig2.events.length, 1);
});

test('nothing of the user\'s changes without being named, and nothing is named that did not change', () => {
  const stories = JSON.parse(readFileSync(new URL('../fixtures/old-stories.json', import.meta.url), 'utf8'));
  for (const key of ['small', 'oldest', 'later']) {
    const sc = validateScenario(JSON.parse(stories[key])).scenario, mig = migrateScenario(sc), named = new Set([...mig.changes, ...mig.kept, ...mig.moved].map((c) => c.object));
    sc.objects.forEach((o, k) => {
      const changed = JSON.stringify(o) !== JSON.stringify(mig.scenario.objects[k]);
      if (changed) assert.ok(named.has(o.name), `${key}: ${o.name} changed and is not named`);
      // (trips with fixed dates are named though their record is the same: their path is another one)
      if (!changed && named.has(o.name)) assert.ok(mig.kept.some((c) => c.object === o.name && !['thrust'].includes(o.motion.profile)), `${key}: ${o.name} did not change`);
    });
    assert.deepEqual(mig.scenario.events, sc.events);
  }
  // the ship whose engines were cut in the older build after the first upgrade
  const later = migrateScenario(validateScenario(JSON.parse(stories.later)).scenario);
  assert.deepEqual(later.moved.map((c) => c.object), ['Second Thoughts']);
  assert.deepEqual(later.changes, []);
});
