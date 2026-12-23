// No missing or circular reference may start a computation that does not end, and none may cost the user an object.
//
// The hostile review of 2026-12-22 measured: deleting a station that a ship was docked at, when that ship had been sent
// to Mars, froze the tool for 69 seconds, and every later opening took minutes; a scenario in which two torch trips end
// at each other never opened at all. The cause of the first (measured here before the fix): a missing reference was
// answered with the point [0, 0, 0], the centre of the Sun; the Sun's pull there came out as "not a number"; the
// integrator's step size became "not a number" too, and each of its 16 runs spun through 400,000 steps without moving
// forward in time (38 million evaluations, 65 s). The cause of the second: the count of hops that guards against
// circles was started again at each torch leg, and the stack overflow that ended the recursion was swallowed.
//
// Each layer of the fix is pinned here on its own. Runs offline.
//   node --test tests/numeric/set-aside.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installPretendBrowser } from '../lib/pretend-browser.mjs';

installPretendBrowser();
const { buildCatalog } = await import('../../src/data/catalog.js');
const { initEphemeris, getPerturbers, getStateUncached } = await import('../../src/sim/ephemeris.js');
const N = await import('../../src/astro/nbody.js');
const { planManeuver } = await import('../../src/astro/maneuver.js');
const C = await import('../../src/sim/custom.js');
const TR = await import('../../src/sim/trajectory.js');
const { planCourse } = await import('../../src/sim/commands.js');
const { store, history } = await import('../../src/sim/store.js');
const { applyScenario, validateScenario, serializeScenario, loadStored, saveNow, STORAGE_KEY } = await import('../../src/sim/scenario.js');
const { migrateScenario } = await import('../../src/sim/migrate.js');
const { setAsideEntries } = await import('../../src/ui/setAside.js').catch(() => ({ setAsideEntries: null }));
const { civilToJd, parseDateToJd } = await import('../../src/astro/time.js');
const { GM_SUN, mS2ToAuDay2, G0_M_S2 } = await import('../../src/astro/constants.js');

initEphemeris(buildCatalog());
const T = civilToJd(2026, 12, 22);
const base = { color: '#ff8800', notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true };
const orbit = (parent, aKm) => ({ kind: 'orbit', parent, aKm, e: 0, iDeg: 0, omDeg: 0, wDeg: 0, m0Deg: 0, epochJd: T });
const ship = (id, name, motion, extra = {}) => ({ ...base, id, name, type: 'ship', drive: { kind: 'torch', accelG: 0.3 }, motion, ...extra });
const torch = (mode = 'rendezvous', g = 0.3) => ({ profile: 'thrust', mode, accelG: g });
const trip = (from, to, leg = torch(), t0 = T + 1, t1 = T + 6) => ({ kind: 'route', profile: 'thrust', accelG: 0.3, stops: [{ ref: from, arriveJd: null, departJd: t0 }, { ref: to, arriveJd: t1, departJd: null, leg }] });
/** Everything the screen asks of a story: every object's state, every route's lines. Returns the milliseconds it took. */
function workOut(ctx, jd = T + 3) {
  const t0 = performance.now();
  for (const o of ctx.byId.values()) { C.customState(o, jd, ctx); C.pathSignature(o, ctx); C.customPath(o, ctx); }
  C.checkTrips(ctx);
  return performance.now() - t0;
}
const within = (ms, limit, what) => assert.ok(ms < limit, `${what} took ${ms.toFixed(0)} ms (limit ${limit})`);

// ---------------------------------------------------------------------------------------------- layer 1: the numbers

test('the Sun\'s pull is finite everywhere: nothing at its very centre, and unchanged outside it', () => {
  const g = N.makeAccel([], {});
  assert.ok(g([0, 0, 0], T).every((x) => x === 0), 'no pull at the centre (it was "not a number")');
  for (const r of [[1e-9, 0, 0], [0, 1e-4, 0], [N.SUN_RADIUS_AU * 0.5, 0, 0]]) assert.ok(g(r, T).every(Number.isFinite));
  // continuous at the surface, and the point-mass law outside it (1 AU: 2.959e-4 AU/day^2 towards the Sun)
  const R = N.SUN_RADIUS_AU;
  assert.ok(Math.abs(g([R * (1 - 1e-9), 0, 0], T)[0] / g([R * (1 + 1e-9), 0, 0], T)[0] - 1) < 1e-6);
  assert.ok(Math.abs(g([1, 0, 0], T)[0] + GM_SUN) < 1e-18);
  assert.ok(Math.abs(g([0, 0.3, 0], T)[1] + GM_SUN / 0.09) < 1e-15);
});

test('the integrator stops at once on anything that is not a finite number, and says so', () => {
  let calls = 0;
  const bad = (r) => { calls++; return [NaN, NaN, NaN]; };
  const a = N.integrate(bad, [1, 0, 0], [0, 0.017, 0], T, T + 10);
  assert.equal(a.failed, 'not-finite');
  assert.ok(calls < 20, `it asked ${calls} times, not 2.8 million`);
  assert.deepEqual(a.r, [1, 0, 0], 'the last good state is given back');
  // a pull that turns bad part of the way
  calls = 0;
  const later = (r, jd) => { calls++; return jd > T + 3 ? [Infinity, 0, 0] : [0, 0, 0]; };
  const b = N.integrate(later, [1, 0, 0], [0, 0.017, 0], T, T + 10);
  assert.equal(b.failed, 'not-finite');
  assert.ok(b.samples[b.samples.length - 1].jd <= T + 3.5 && calls < 2000);
  // a start that is not a number
  assert.equal(N.integrate((r) => [0, 0, 0], [NaN, 0, 0], [0, 0, 0], T, T + 1).failed, 'not-finite');
  // an honest run reaches its end and says nothing
  const sun = N.makeAccel([], {});
  const ok = N.integrate(sun, [1, 0, 0], [0, Math.sqrt(GM_SUN), 0], T, T + 365.25);
  assert.equal(ok.failed, null);
  assert.ok(Math.hypot(ok.r[0] - 1, ok.r[1]) < 1e-3, 'one year on a circular orbit comes back to the start');
  // and one that runs out of steps says that
  assert.equal(N.integrate(sun, [1, 0, 0], [0, Math.sqrt(GM_SUN), 0], T, T + 365.25, { maxSteps: 5 }).failed, 'steps');
});

test('a torch trip from the centre of the Sun: the very job that froze the tool ends within its work limit', () => {
  const a = mS2ToAuDay2(0.3 * G0_M_S2);
  const targetFn = (t) => getStateUncached('mars', t);
  const cached = N.cachePerturbers(getPerturbers(), T, T + 12);
  let evals = 0;
  const g = N.makeAccel(cached, { endpointIds: ['mars'] });
  const counted = (r, jd) => { evals++; return g(r, jd); };
  const t0 = performance.now();
  let stopped = false;
  try { planManeuver('rendezvous', [0, 0, 0], [0, 0, 0], T, targetFn, a, N.meterWork(counted, TR.JOB_WORK_LIMIT)); } catch (err) { stopped = err instanceof N.WorkLimitError; }
  const ms = performance.now() - t0;
  assert.ok(evals <= TR.JOB_WORK_LIMIT, `${evals} evaluations (it was 38,400,112)`);
  within(ms, 4000, 'the job');
  // through the job runner the trip keeps its solution without gravity, marked approximate
  const res = TR.computeThrust({ P0: [0, 0, 0], V0: [0, 0, 0], t0: T, a, mode: 'rendezvous', targetFn, Tkin: 6.7, endpointIds: ['mars'] });
  assert.equal(res.ok, true);
  assert.equal(res.gravityRefined, false);
  assert.ok(stopped ? /more work/.test(res.refineFailure) : true);
  assert.ok(Number.isFinite(res.sol.arriveJd));
});

test('the work limit stops a job that asks for too much, and no honest trip comes near it', () => {
  // honest trips, counted
  const count = (kind, params) => { TR.computeTrajectoryNow(kind, params); };
  const ctx = C.createContext([
    ship('m', 'ToMars', trip('earth', 'mars')),
    ship('n', 'ToNeptune', trip('earth', 'neptune', torch('rendezvous', 0.01), T, T + 300)),
    ship('s', 'Slow', trip('earth', 'neptune', torch('rendezvous', 0.001), T, T + 900)),
  ]);
  for (const o of ctx.byId.values()) {
    const leg = C.legData(o, 0, ctx);
    const t0 = performance.now();
    count('thrust', leg.thrustParams);
    within(performance.now() - t0, 4000, `${o.name}'s refinement`);
    assert.equal(C.thrustStatus(leg), 'refined', `${o.name} is refined under gravity, not cut off`);
  }
  // a metered function stops exactly at its limit
  let n = 0;
  const m = N.meterWork(() => { n++; return [0, 0, 0]; }, 100);
  assert.throws(() => { for (let i = 0; i < 1000; i++) m([1, 0, 0], T); }, N.WorkLimitError);
  assert.equal(n, 100);
  assert.equal(m.count(), 101);
  // drift and ballistic jobs over the limit answer "not worked out", never hang
  const spin = { r0: [N.SUN_RADIUS_AU * 0.2, 0, 0], v0: [0, 0, 0], t0: T, span: 4000 };
  const t1 = performance.now();
  const d = TR.computeDrift(spin);
  within(performance.now() - t1, 4000, 'a drift that never leaves the Sun');
  assert.ok(d.ok === false || d.samples.length > 1);
});

// ---------------------------------------------------------------------------------------------- layer 2: set aside

test('the story the old delete left behind: opens at once, loses nothing, says what is wrong and with which object', () => {
  // exactly what the reviewer made: a station, a ship docked at it and sent to Mars with G, the station then removed
  // by the old delete, which left the ship's route pointing at it
  const st = { ...base, id: 'st', name: 'Hub Station', type: 'station', motion: orbit('earth', 42164) };
  let a = ship('sh', 'Ardent', { kind: 'colocated', parent: 'st', label: 'Docked' });
  a = { ...a, motion: planCourse(a, { ref: 'mars' }, { mode: 'rendezvous' }, T + 5, C.createContext([st, a])).apply(true) };
  const shuttle = ship('sh2', 'Shuttle', trip('sh', 'ceres', torch(), T + 8, T + 12));
  const docked = ship('d', 'Tender', { kind: 'colocated', parent: 'st', label: 'Docked' });
  const fine = ship('f', 'Bystander', trip('earth', 'mars'));
  const damaged = [a, shuttle, docked, fine];
  const jobs = TR.pendingTrajectoryCount();
  const t0 = performance.now();
  const ctx = C.createContext(damaged);
  const ms = workOut(ctx, T + 6) + (performance.now() - t0);
  within(ms, 1500, 'working the whole damaged story out');
  assert.deepEqual([...ctx.problems.keys()].sort(), ['d', 'sh', 'sh2']);
  assert.equal(ctx.problems.get('sh').kind, 'missing');
  assert.equal(ctx.problems.get('sh').why, 'a stop of Ardent\'s trip is something that is no longer in this story');
  assert.match(ctx.problems.get('sh').text, /It is still in your story and is saved with it, but it is not drawn and nothing is worked out for it until this is put right\. Edit Ardent and choose another stop\.$/);
  assert.equal(ctx.problems.get('d').why, 'Tender was placed at something that is no longer in this story');
  assert.equal(ctx.problems.get('sh2').kind, 'depends');
  assert.equal(ctx.problems.get('sh2').why, 'Shuttle depends on Ardent, which is set aside');
  // nothing was worked out for them: no leg, no background job (the bystander's one leg is all that was asked for)
  assert.ok(TR.pendingTrajectoryCount() <= jobs + 1);
  assert.equal(C.legData(a, 0, ctx).setAside, true);
  assert.deepEqual(C.customPath(a, ctx), []);
  assert.equal(C.customState(a, T + 6, ctx).setAside, true);
  assert.ok(!C.isSetAside('f', ctx) && C.legData(fine, 0, ctx).thrustParams, 'the sound ship is worked out as ever');
  // through loading and saving, every object is still there, exactly
  const doc = { version: 1, ephemeris: 3, upgrade: 99, name: 'Damaged', objects: damaged, events: [], view: { jd: T + 6, focus: 'sun' } };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(doc));
  const t1 = performance.now();
  assert.equal(loadStored().status, 'loaded');
  within(performance.now() - t1, 1500, 'opening it from the browser\'s storage');
  assert.deepEqual(store.get().objects.map((o) => o.name), ['Ardent', 'Shuttle', 'Tender', 'Bystander']);
  assert.deepEqual(serializeScenario().objects.map((o) => o.motion), damaged.map((o) => o.motion), 'saved again as it was, the broken reference included');
  assert.equal(saveNow(), true);
  assert.deepEqual(JSON.parse(localStorage.getItem(STORAGE_KEY)).objects.map((o) => o.id), ['sh', 'sh2', 'd', 'f']);
  assert.deepEqual(history.size(), { undo: 0, redo: 0 });
});

test('an older damaged story goes through the upgrade of saved work untouched and at once', () => {
  const a = ship('sh', 'Ardent', { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [{ ref: null, kind: 'hold', motion: { kind: 'colocated', parent: 'gone' }, arriveJd: null, departJd: T + 5 }, { ref: 'phobos', arriveJd: T + 10, departJd: null, leg: torch() }] });
  const res = validateScenario({ version: 1, ephemeris: 1, name: 'Old and damaged', objects: [a], events: [] });
  const t0 = performance.now();
  const mig = migrateScenario(res.scenario, { evidence: [] });
  within(performance.now() - t0, 1500, 'the upgrade');
  assert.deepEqual(mig.scenario.objects[0].motion, a.motion, 'kept exactly as it is');
});

test('two torch trips that end at each other: named, set aside, and done in a moment', () => {
  const A = ship('a', 'Alpha', trip('earth', 'b')), B = ship('b', 'Bravo', trip('mars', 'a'));
  const watcher = ship('w', 'Watcher', trip('ceres', 'a'));
  const fine = ship('f', 'Bystander', trip('earth', 'mars'));
  const ctx = C.createContext([A, B, watcher, fine]);
  assert.equal(ctx.problems.size, 0, 'a circle of trips cannot be seen without working them out');
  within(workOut(ctx), 1500, 'working the circle out (it never ended before)');
  assert.deepEqual([...ctx.problems.keys()].sort(), ['a', 'b', 'w']);
  for (const id of ['a', 'b']) {
    const p = ctx.problems.get(id);
    assert.equal(p.kind, 'circle');
    assert.deepEqual([...p.ids].sort(), ['a', 'b']);
    assert.match(p.why, /^(Alpha's trip ends at Bravo and Bravo's trip ends at Alpha|Bravo's trip ends at Alpha and Alpha's trip ends at Bravo), so each waits for the other$/);
    assert.equal(p.advice, 'Give one of them another destination.');
  }
  assert.equal(ctx.problems.get('w').why, 'Watcher depends on Alpha, which is set aside');
  assert.ok(!C.isSetAside('f', ctx));
  // whichever is asked first, the same two are found
  const again = C.createContext([A, B, watcher, fine]);
  C.customState(watcher, T + 3, again);
  assert.deepEqual([...again.problems.keys()].sort(), ['a', 'b', 'w']);
  // and with intercepts, coasting trips and fixed-time trips
  for (const leg of [torch('intercept'), { profile: 'ballistic', mode: 'rendezvous' }, { profile: 'brachistochrone', accelG: 0.3 }, { profile: 'linear' }]) {
    const c = C.createContext([ship('a', 'Alpha', trip('earth', 'b', leg, T + 1, T + 200)), ship('b', 'Bravo', trip('mars', 'a', leg, T + 1, T + 200))]);
    within(workOut(c, T + 50), 1500, `a circle of ${leg.profile} trips`);
    assert.deepEqual([...c.problems.keys()].sort(), ['a', 'b'], leg.profile);
  }
});

test('circles of every other shape: placed at each other, three in a ring, parked at each other, itself', () => {
  const placed = C.createContext([ship('a', 'Alpha', { kind: 'colocated', parent: 'b' }), ship('b', 'Bravo', { kind: 'colocated', parent: 'a' })]);
  assert.equal(placed.problems.get('a').why, 'Alpha is placed at Bravo and Bravo is placed at Alpha, so neither has a place');
  assert.equal(placed.problems.get('a').advice, 'Edit one of them and choose another place.');
  within(workOut(placed), 500, 'two placed at each other');
  const ring = C.createContext([ship('a', 'Alpha', trip('earth', 'b')), ship('b', 'Bravo', trip('mars', 'c')), ship('c', 'Charlie', trip('ceres', 'a'))]);
  within(workOut(ring), 1500, 'three in a ring');
  assert.deepEqual([...ring.problems.keys()].sort(), ['a', 'b', 'c']);
  assert.match(ring.problems.get('b').why, /so they go round in a circle$/);
  const parked = C.createContext([
    ship('a', 'Alpha', { kind: 'route', profile: 'linear', stops: [{ ref: 'b', arriveJd: null, departJd: null }] }),
    ship('b', 'Bravo', { kind: 'route', profile: 'linear', stops: [{ ref: 'a', arriveJd: null, departJd: null }] }),
  ]);
  within(workOut(parked), 500, 'two parked at each other');
  assert.deepEqual([...parked.problems.keys()].sort(), ['a', 'b']);
  const self = C.createContext([ship('a', 'Alpha', { kind: 'colocated', parent: 'a' }), ship('b', 'Bravo', trip('earth', 'b'))]);
  assert.equal(self.problems.get('a').why, 'Alpha is placed at itself');
  assert.equal(self.problems.get('b').why, 'a stop of Bravo\'s trip is Bravo itself');
  within(workOut(self), 500, 'self-reference');
  // mixed: a ship docked at a ship whose trip ends at the first
  const mixed = C.createContext([ship('a', 'Alpha', { kind: 'colocated', parent: 'b' }), ship('b', 'Bravo', trip('mars', 'a'))]);
  within(workOut(mixed), 1500, 'docked at a ship that is on its way to it');
  assert.deepEqual([...mixed.problems.keys()].sort(), ['a', 'b']);
});

test('nothing sound is refused: a shuttle and its mother ship, a long convoy, a long chain of docked things', () => {
  // a shuttle leaves a liner and flies to Mars; later the liner goes to fetch the shuttle. Each refers to the other,
  // and yet nothing waits on itself: the shuttle left from where the liner WAS.
  const linerStart = { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [{ ref: 'earth', arriveJd: null, departJd: T }, { ref: 'ceres', arriveJd: T + 8, departJd: T + 40, leg: torch() }, { ref: 'sh', arriveJd: T + 46, departJd: null, leg: torch() }] };
  const shuttle = ship('sh', 'Shuttle', trip('li', 'mars', torch(), T + 12, T + 18));
  const ctx = C.createContext([ship('li', 'Liner', linerStart), shuttle]);
  within(workOut(ctx, T + 20), 3000, 'the liner and its shuttle');
  assert.deepEqual([...ctx.problems.keys()], [], 'neither is set aside');
  assert.ok(C.legData(ctx.byId.get('li'), 1, ctx).thrustParams && C.legData(shuttle, 0, ctx).thrustParams);
  // a convoy of eight, each chasing the one in front (the old count of hops stopped at four only for non-torch legs)
  const convoy = [ship('c0', 'Lead', trip('earth', 'mars', torch(), T + 1, T + 6))];
  for (let k = 1; k < 8; k++) convoy.push(ship(`c${k}`, `Follower ${k}`, trip('earth', `c${k - 1}`, torch(), T + 1 + k * 0.2, T + 7)));
  const cc = C.createContext(convoy);
  within(workOut(cc), 4000, 'a convoy of eight');
  assert.deepEqual([...cc.problems.keys()], []);
  // twelve things docked one at the next (four was the limit; a circle is now caught exactly, so a chain need not be cut short)
  const chain = [{ ...base, id: 'k0', name: 'Yard', type: 'station', motion: orbit('earth', 42164) }];
  for (let k = 1; k < 12; k++) chain.push(ship(`k${k}`, `Hull ${k}`, { kind: 'colocated', parent: `k${k - 1}` }));
  const kc = C.createContext(chain);
  workOut(kc);
  assert.deepEqual([...kc.problems.keys()], []);
  const p = C.positionOf('k11', T, kc), q = C.positionOf('k0', T, kc);
  assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 1e-12, 'the last hull is where the yard is');
  assert.ok(Math.hypot(...p) > 0.9, 'and not at the centre of the Sun');
});

test('a course or a change that would close a circle is refused with its reason, before it is made', () => {
  const A = ship('a', 'Alpha', orbit('earth', 7000)), B = ship('b', 'Bravo', orbit('mars', 9000));
  let ctx = C.createContext([A, B]);
  const first = planCourse(A, { ref: 'b' }, { mode: 'rendezvous' }, T, ctx);
  assert.ok(first.ok, 'Alpha may go to Bravo');
  const A2 = { ...A, motion: first.apply(true) };
  ctx = C.createContext([A2, B]);
  const t0 = performance.now();
  // (Bravo flies to meet Alpha on the way: a course the solver finds, and that would make each wait for the other)
  const second = planCourse(B, { ref: 'a' }, { mode: 'intercept' }, T + 1, ctx);
  within(performance.now() - t0, 1500, 'refusing the second course');
  assert.equal(second.ok, false);
  assert.match(second.reason, /^that would go round in a circle \(.*Bravo's trip ends at Alpha.*so each waits for the other\)$/);
  assert.deepEqual([...ctx.problems.keys()], [], 'the story on screen is not touched by the trial');
  // the same through the form's check
  const p = C.problemIfSaved({ ...B, motion: trip('mars', 'a') }, [A2, B]);
  assert.equal(p.kind, 'circle');
  assert.equal(C.problemIfSaved({ ...B, motion: trip('mars', 'ceres') }, [A2, B]), null);
  assert.equal(C.problemIfSaved(ship('n', 'New', { kind: 'colocated', parent: 'a' }), [A2, B]), null, 'a new ship docked at Alpha is fine');
  // nothing goes to, or sets out from, an object that is set aside
  const lost = ship('l', 'Lost', { kind: 'colocated', parent: 'gone' });
  ctx = C.createContext([A, lost]);
  assert.match(planCourse(A, { ref: 'l' }, {}, T, ctx).reason, /Lost is set aside and has no place to go to/);
  assert.match(planCourse(lost, { ref: 'mars' }, {}, T, ctx).reason, /Lost is set aside/);
  assert.equal(C.problemIfSaved(ship('n', 'New', { kind: 'colocated', parent: 'l' }), [A, lost]).why, 'New depends on Lost, which is set aside');
});

test('putting it right brings the object back: nothing about being set aside is stored in the story', () => {
  const lost = ship('l', 'Lost', { kind: 'colocated', parent: 'gone' });
  let ctx = C.createContext([lost]);
  assert.ok(C.isSetAside('l', ctx));
  assert.deepEqual(Object.keys(lost).sort(), Object.keys(ship('l', 'Lost', {})).sort(), 'the object itself carries no mark');
  ctx = C.createContext([{ ...lost, motion: orbit('mars', 9000) }]);
  assert.ok(!C.isSetAside('l', ctx));
  assert.ok(Math.hypot(...C.positionOf('l', T, ctx)) > 1);
});

test('the message lists each reason once, the objects at fault before those that only depend on them', { skip: !setAsideEntries }, () => {
  const ctx = C.createContext([
    ship('a', 'Alpha', trip('earth', 'b')), ship('b', 'Bravo', trip('mars', 'a')),
    ship('w1', 'Watcher', trip('ceres', 'a')), ship('w2', 'Second Watcher', trip('ceres', 'a')),
    ship('l', 'Lost', { kind: 'colocated', parent: 'gone' }),
  ]);
  C.checkTrips(ctx);
  const e = setAsideEntries(ctx);
  assert.equal(e.length, 3);
  assert.deepEqual(e.map((x) => x.depends), [false, false, true]);
  assert.deepEqual(e.find((x) => x.names.includes('Alpha')).names.sort(), ['Alpha', 'Bravo']);
  assert.deepEqual(e[2].names.sort(), ['Second Watcher', 'Watcher']);
  assert.equal(e[2].why, 'both depend on Alpha, which is set aside');
});
