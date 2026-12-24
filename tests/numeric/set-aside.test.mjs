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
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installPretendBrowser } from '../lib/pretend-browser.mjs';

installPretendBrowser();
const { buildCatalog } = await import('../../src/data/catalog.js');
const { initEphemeris, getPerturbers, getStateUncached } = await import('../../src/sim/ephemeris.js');
const N = await import('../../src/astro/nbody.js');
const { planManeuver } = await import('../../src/astro/maneuver.js');
const C = await import('../../src/sim/custom.js');
const TR = await import('../../src/sim/trajectory.js');
const LB = await import('../../src/astro/lambert.js');
const S = await import('../../src/sim/store.js');
const { planCourse, finalCourse: checkedCourse } = await import('../../src/sim/commands.js');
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
// (finalCourse checks a course as it will be saved. A build that has none saved the course as planned: run against
// such a build, the tests below then fail on what that build did, not on a missing name.)
const finalCourse = checkedCourse ?? ((obj, plan) => ({ ok: true, motion: plan.apply(true) }));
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

test('R5-5: gravity is what it always was wherever it was a number, deep inside the Sun too', () => {
  // The first fix softened the Sun's pull inside its radius. A path through the Sun is nonsense, but saved trips had
  // been worked out with that nonsense, and with another pull their solver landed elsewhere or nowhere: 2 of 228
  // ordinary coasting trips failed, and torch trips through the Sun moved by weeks. The pull is the point-mass law
  // again at every point where that is a number, to the last bit.
  const g = N.makeAccel([], {});
  for (const r of [[1, 0, 0], [0, 0.3, 0], [0.00465, 0, 0], [0.002, -0.001, 0.0005], [1e-4, 0, 0], [0, 0, 1e-9]]) {
    const rn = Math.hypot(r[0], r[1], r[2]), k = -GM_SUN / (rn * rn * rn);
    assert.deepEqual(g(r, T), [k * r[0], k * r[1], k * r[2]], `at ${rn} AU from the centre`);
  }
  assert.equal(N.SUN_RADIUS_AU, undefined, 'there is no softened core');
  // At the very centre it is not a number, as it never was. Nothing is made up there: the run stops (next test).
  assert.ok(g([0, 0, 0], T).every(Number.isNaN));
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
  // it is stopped by its cause, the pull that is not a number, at the first step: not by any limit on the work
  assert.equal(stopped, false);
  assert.ok(evals < 5000, `${evals} evaluations (it was 38,400,112)`);
  within(ms, 1000, 'the job');
  // through the job runner the trip keeps its solution without gravity, marked approximate
  const res = TR.computeThrust({ P0: [0, 0, 0], V0: [0, 0, 0], t0: T, a, mode: 'rendezvous', targetFn, Tkin: 6.7, endpointIds: ['mars'] });
  assert.equal(res.ok, true);
  assert.equal(res.gravityRefined, false);
  assert.ok(stopped ? /more work/.test(res.refineFailure) : true);
  assert.ok(Number.isFinite(res.sol.arriveJd));
});

test('R5-4: the limit on work is a last net far above any honest trip; it is not what stops a run that cannot end', () => {
  // (The first limit, 300,000, cut off gentle torch trips and long coasts that the build before had solved, and gave
  // them other dates without a word. The most an honest trip was measured to need is about 3 million.)
  assert.ok(TR.JOB_WORK_LIMIT >= 50_000_000, `the limit is ${TR.JOB_WORK_LIMIT}`);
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
  const spin = { r0: [0.00465 * 0.2, 0, 0], v0: [0, 0, 0], t0: T, span: 4000 };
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
  assert.match(second.reason, /^with this course, .*Bravo's trip ends at Alpha.*so each waits for the other$/, 'the fault itself, said once');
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

// ---------------------------------------------------------------------------------------------- the round-4 review

test('R5-5: the simple two-body path of a coasting trip never leaves its own orbit', () => {
  // The reviewer: a coast ship, Earth to Saturn, leaving 2187-06-12 and taking 6 years, was "511085412099 AU from the
  // Sun" a quarter of the way. The path is drawn by propagateUniversal when the full solution is not there; on orbits
  // that all but fall into the Sun (e near 1) its Newton iteration ran off and the result was taken as it stood.
  const { propagateUniversal } = LB;
  const ctx = C.createContext([]);
  let n = 0;
  const cases = [['saturn', 6, civilToJd(2187, 6, 12)], ['neptune', 30, civilToJd(2187, 11, 30)], ['mars', 0.6, civilToJd(2187, 6, 12)]];
  for (let k = 0; k < 12; k++) for (const [to, y] of [['saturn', 5], ['saturn', 6], ['uranus', 12], ['neptune', 30], ['pluto', 45], ['sedna', 200]]) cases.push([to, y, civilToJd(2187, 3, 1) + 10 + 31 * k]);
  for (const [to, years, t0] of cases) {
    const days = years * 365.25;
    const o = { id: `c-${to}-${years}-${t0}`, motion: { kind: 'route', profile: 'ballistic', stops: [{ ref: 'earth', arriveJd: null, departJd: t0 }, { ref: to, arriveJd: t0 + days, departJd: null }] } };
    const leg = C.legData(o, 0, ctx);
    if (!leg.ballistic) continue;
    n++;
    const v = leg.ballistic.v1, r0 = Math.hypot(...leg.P0);
    // the orbit's far point, from its energy and its angular momentum
    const energy = (v[0] ** 2 + v[1] ** 2 + v[2] ** 2) / 2 - GM_SUN / r0;
    const h = Math.hypot(leg.P0[1] * v[2] - leg.P0[2] * v[1], leg.P0[2] * v[0] - leg.P0[0] * v[2], leg.P0[0] * v[1] - leg.P0[1] * v[0]);
    const a = -GM_SUN / (2 * energy), e = Math.sqrt(Math.max(0, 1 + (2 * energy * h * h) / (GM_SUN * GM_SUN)));
    const far = energy < 0 ? a * (1 + e) : Infinity;
    for (let q = 0; q <= 100; q++) {
      const st = propagateUniversal(leg.P0, v, (days * q) / 100, GM_SUN);
      const d = Math.hypot(...st.r);
      assert.ok(st.r.every(Number.isFinite) && st.v.every(Number.isFinite), `${to}, ${years} y: a position that is a number, ${q} % of the way`);
      assert.ok(d <= far * (1 + 1e-6) + 1e-9, `${to}, ${years} y, leaving JD ${t0}: ${d} AU from the Sun ${q} % of the way, on an orbit that never goes beyond ${far} AU`);
    }
    const end = propagateUniversal(leg.P0, v, days, GM_SUN);
    assert.ok(Math.hypot(end.r[0] - leg.P1[0], end.r[1] - leg.P1[1], end.r[2] - leg.P1[2]) < 1e-4, `${to}, ${years} y: it ends where it was going`);
  }
  assert.ok(n > 60, `${n} coasting trips were looked at`);
});

test('R5-6: a sound chase is accepted: one ship flies past another, and that one then gives chase', () => {
  // Hound is at the Moon, Fox at Earth. Fox flies past Hound; a few hours later Hound sets course for Fox. It was
  // refused as "a circle" (5 of the reviewer's 9 cases): the solver of Hound's trip tries arrival dates and asks where
  // Fox is then, Fox's own trip asks where Hound was, and the guard took that question for a trip that needs itself.
  for (const [start, place, g, wait] of [['earth', 'moon', 0.3, 0.02], ['earth', 'moon', 0.3, 0.2], ['earth', 'moon', 1, 0.1], ['earth', 'moon', 0.3, 1.2], ['mars', 'phobos', 0.3, 0.05], ['earth', 'mars', 0.3, 0.1], ['earth', 'mars', 1, 0.05], ['jupiter', 'europa', 0.3, 0.1], ['earth', 'mars', 0.3, 5]]) {
    const hound = ship('H', 'Hound', { kind: 'colocated', parent: place, label: 'Docked' }, { drive: { kind: 'torch', accelG: 1 } });
    let fox = ship('F', 'Fox', { kind: 'colocated', parent: start, label: 'Docked' }, { drive: { kind: 'torch', accelG: g } });
    let ctx = C.createContext([fox, hound]);
    const past = planCourse(fox, { ref: 'H' }, { mode: 'intercept' }, T, ctx);
    assert.equal(past.ok, true, past.reason);
    fox = { ...fox, motion: past.apply(true) };
    ctx = C.createContext([fox, hound]);
    const when = fox.motion.stops.at(-1).arriveJd + wait;
    const chase = planCourse(hound, { ref: 'F' }, { mode: 'rendezvous' }, when, ctx);
    assert.equal(chase.ok, true, `${start} to ${place}, ${g} g, chase ${wait} d later: ${chase.reason}`);
    // and once made, both fly: nothing is set aside, and the chaser ends beside the one it chased
    const both = [fox, { ...hound, motion: chase.apply(true) }];
    const after = C.createContext(both);
    within(workOut(after, when + 0.5), 4000, 'working the chase out');
    assert.deepEqual([...after.problems.keys()], [], `${start} to ${place}: both fly`);
    const end = both[1].motion.stops.at(-1).arriveJd;
    const gap = Math.hypot(...C.positionOf('H', end + 0.01, after).map((x, k) => x - C.positionOf('F', end + 0.01, after)[k])) * 149597870.7;
    assert.ok(gap < 5000, `${start} to ${place}: the chaser is beside the one it chased (${gap.toFixed(0)} km)`);
  }
});

test('R5-6: an older story with such a chase opens with both ships flying', () => {
  // made by the build before (2a2d369), which accepted the course: Fox from Earth past the ship at the Moon, which
  // then chases it. The first version of the circle check set both aside on opening.
  const story = JSON.parse('[{"color":"#ff8a3d","notes":"","tags":[],"existsFromJd":null,"existsUntilJd":null,"showPath":true,"id":"A","name":"Fox","type":"ship","drive":{"kind":"torch","accelG":0.3},"motion":{"kind":"route","profile":"thrust","accelG":0.3,"stops":[{"ref":"earth","arriveJd":null,"departJd":2519917.5},{"ref":"B","arriveJd":2519917.689001026,"departJd":null,"leg":{"profile":"thrust","mode":"intercept","accelG":0.3}}]}},{"color":"#ff8a3d","notes":"","tags":[],"existsFromJd":null,"existsUntilJd":null,"showPath":true,"id":"B","name":"Hound","type":"ship","drive":{"kind":"torch","accelG":1},"motion":{"kind":"route","profile":"thrust","accelG":1,"stops":[{"ref":"moon","arriveJd":null,"departJd":2519917.789001026},{"ref":"A","arriveJd":2519918.0165187023,"departJd":null,"leg":{"profile":"thrust","mode":"rendezvous","accelG":1}}]}}]');
  const ctx = C.createContext(story);
  within(workOut(ctx, 2519917.9), 4000, 'opening it');
  assert.deepEqual([...ctx.problems.values()].map((p) => p.why), [], 'neither is set aside');
  // Fox is on its way to where Hound was (the Moon) and passes it; Hound leaves the Moon later and catches Fox
  const moon = (t) => getStateUncached('moon', t).r;
  const km = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 149597870.7;
  assert.ok(km(C.positionOf('A', 2519917.689, ctx), moon(2519917.689)) < 5000, 'Fox passes the Moon when its trip says');
  assert.ok(km(C.positionOf('B', 2519917.75, ctx), moon(2519917.75)) < 1, 'Hound is still at the Moon then');
  assert.ok(km(C.positionOf('B', 2519918.03, ctx), C.positionOf('A', 2519918.03, ctx)) < 5000, 'and has caught Fox at the end of its chase');
  assert.ok(Math.hypot(...C.positionOf('A', 2519918.03, ctx)) > 0.5, 'nobody is at the centre of the Sun');
});

test('R5-6: when a course really cannot be worked out, the reason given is the true one, said once', () => {
  // Alpha's trip ends at Bravo. Sending Bravo to Alpha before Alpha has left closes a real circle.
  const alpha = ship('A', 'Alpha', trip('earth', 'B', torch(), T + 5, T + 9));
  const bravo = ship('B', 'Bravo', { kind: 'colocated', parent: 'mars', label: 'Docked' });
  const ctx = C.createContext([alpha, bravo]);
  const plan = planCourse(bravo, { ref: 'A' }, { mode: 'rendezvous' }, T, ctx);
  if (!plan.ok) {
    assert.doesNotMatch(plan.reason, /which is set aside/, 'it does not blame something that is not set aside');
    assert.equal((plan.reason.match(/go round in a circle|waits for the other/g) ?? []).length, 1, `the reason is said once: ${plan.reason}`);
  }
});

test('R5-9: an object that is set aside is never followed, and nothing is measured from or to it', () => {
  applyScenario({ version: 1, name: 'Aside', objects: [ship('m', 'MissDock', { kind: 'colocated', parent: 'gone', label: 'Docked' }), ship('g', 'Good', orbit('mars', 9000))], events: [], view: { jd: T, focus: 'sun' } }, 'replace');
  assert.ok(C.isSetAside('m', store.get().ctx));
  // selecting it selects it, and the camera stays with what it was following
  store.set({ focus: 'g', selection: null });
  S.selectAndFocus('m');
  assert.equal(store.get().selection, 'm');
  assert.equal(store.get().focus, 'g', 'the camera does not go to an object that has no place');
  // something sound is followed as ever
  S.selectAndFocus('g');
  assert.equal(store.get().focus, 'g');
  // an object that becomes set aside while it is followed and measured from is let go of, quietly: the camera stays
  store.set({ focus: 'm', measure: { a: 'm', b: 'g' } });
  const quiet = store.get().focusQuiet;
  S.letGoOfSetAside();
  assert.equal(store.get().focus, 'sun');
  assert.equal(store.get().measure, null);
  assert.ok(store.get().focusQuiet > quiet, 'and the view is told not to jump (it used to fly to the Sun)');
});

test('a ship sent off from a ship that is parked at a planet: the job that ground on for minutes ends at once', () => {
  // Found by the random test once the first, far too low limit on work was gone (2026-12-23). Far Horizon has a trip
  // of its own and waits at Earth to begin it. Tender, docked at Far Horizon, is sent to a point in space at 0.3 g.
  // Earth is not known as Tender's departure world (it left from a ship), so Tender starts at Earth's very centre
  // with Earth's whole pull on it, cannot climb away, and swings to and fro through the planet for ever. The solver
  // then tried trips up to a thousand years long. One such trip cost 38 to 100 million evaluations (20 to 55 s); the
  // build before undo did not finish it in three minutes.
  const D0 = 2519920.5; // 2187-03-17, the day of the case the random test found
  const far = ship('fh', 'Far Horizon', { kind: 'route', profile: 'brachistochrone', accelG: 0.01, stops: [{ ref: 'earth', arriveJd: null, departJd: D0 + 57 }, { ref: 'neptune', arriveJd: D0 + 215, departJd: null, solved: true }] });
  const buoy = { ...base, id: 'bu', name: 'Buoy', type: 'other', motion: { kind: 'fixed', x: 2.2784363930113614, y: 0.4139136546291411, z: 0.07032112963497639 } };
  // on that day, and on other days and to other places: whatever the geometry, the job ends in a moment
  for (const [day, to] of [[D0 + 10, 'bu'], [D0, 'bu'], [D0 + 3, 'mars'], [T + 3, 'bu'], [T + 40, 'jupiter']]) {
    let tender = ship('t', 'Tender', { kind: 'colocated', parent: 'fh', label: 'Docked' });
    const parked = { ...far, motion: { ...far.motion, stops: [{ ...far.motion.stops[0], departJd: day + 57 }, { ...far.motion.stops[1], arriveJd: day + 215 }] } };
    const plan = planCourse(tender, { ref: to }, { mode: 'rendezvous' }, day, C.createContext([parked, buoy, tender]));
    assert.equal(plan.ok, true, plan.reason);
    const t0 = performance.now();
    tender = { ...tender, motion: plan.apply(true) };
    const leg = C.legData(tender, 0, C.createContext([parked, buoy, tender]));
    assert.ok(!leg.thrustParams.endpointIds.includes('earth'), 'Earth is not known as its departure world');
    const job = TR.computeTrajectoryNow('thrust', leg.thrustParams);
    within(performance.now() - t0, 6000, `setting the course to ${to} and working the trip out`);
    assert.ok(job.work < 4_000_000, `to ${to}: it asked for ${job.work} evaluations (it was 38 to 100 million, and no end in the build before)`);
    // the answer is what the long grind came to: the solution without gravity, marked approximate
    assert.equal(job.ok, true);
    assert.equal(job.gravityRefined, false);
    assert.equal(job.refineFailure, 'shooting did not converge');
    assert.ok(Number.isFinite(job.sol.arriveJd));
    if (day === D0 + 10) {
      assert.equal(job.trapped, 'earth', 'stopped by its cause: the ship is caught by the world it starts inside');
      assert.ok(job.work < 200_000, `the very case: ${job.work} evaluations`);
    }
  }
  // the same trip from Earth itself is worked out under gravity as ever: Earth is then its departure world
  let direct = ship('d', 'Direct', { kind: 'colocated', parent: 'earth', label: 'Docked' });
  direct = { ...direct, motion: planCourse(direct, { ref: 'bu' }, { mode: 'rendezvous' }, T + 3, C.createContext([buoy, direct])).apply(true) };
  const dj = TR.computeTrajectoryNow('thrust', C.legData(direct, 0, C.createContext([buoy, direct])).thrustParams);
  assert.equal(dj.gravityRefined, true);
  assert.equal(dj.trapped, null);
});

test('the watch for a ship caught by a world changes no pull, and leaves alone a ship that only passes', () => {
  const cached = N.cachePerturbers(getPerturbers(), T, T + 30);
  const plain = N.makeAccel(cached, { endpointIds: ['mars'] });
  const watched = N.makeAccel(cached, { endpointIds: ['mars'], trapLimit: 50 });
  const earth = getStateUncached('earth', T + 1).r;
  // the same numbers, to the bit, with and without the watch: far from any world, near one, inside one
  for (const off of [[0.3, 0.2, 0.01], [0.004, 0, 0], [1e-5, 0, 0], [0, 0, 0]]) {
    const r = earth.map((x, k) => x + off[k]);
    assert.deepEqual(watched(r, T + 1), plain(r, T + 1));
  }
  // within Earth's reach for more than the limit, without a break: caught
  const near = earth.map((x, k) => x + [1e-5, 0, 0][k]);
  const w2 = N.makeAccel(cached, { endpointIds: ['mars'], trapLimit: 50 });
  assert.throws(() => { for (let i = 0; i < 60; i++) w2(near, T + 1); }, (err) => err instanceof N.TrappedError && err.bodyId === 'earth');
  // a ship that comes and goes is not: the count starts again each time it is clear of the world
  const w3 = N.makeAccel(cached, { endpointIds: ['mars'], trapLimit: 50 });
  const away = earth.map((x, k) => x + [0.3, 0, 0][k]);
  for (let i = 0; i < 500; i++) { w3(near, T + 1); if (i % 40 === 39) w3(away, T + 1); }
  // and never for the trip's own departure or arrival world
  const w4 = N.makeAccel(cached, { endpointIds: ['earth'], trapLimit: 50 });
  for (let i = 0; i < 500; i++) w4(near, T + 1);
  assert.equal(TR.TRAP_LIMIT, 50000);
});

test('a place remembered for a date is dropped when the answer of a trip arrives', () => {
  // Found when the reviewer's random driver was run again (2026-12-23). Runner flies past Europa and drifts on; Chaser
  // is sent after it. Where Runner is, long after, rests on its drift being worked out with the planets' pull. A
  // place remembered from before that answer arrived was used again afterwards, at the chaser's own departure date,
  // so the chaser's trip was set up, and worked out, as a slightly different trip (72 seconds and, a year on, 16.7
  // million km away) until the next change to the story made everything be worked out afresh.
  const D0 = 2519988.5;
  const runner = ship('r', 'Runner', { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [
    { ref: 'ceres', arriveJd: null, departJd: D0 }, { ref: 'europa', arriveJd: D0 + 8.884603046, departJd: null, leg: torch('intercept', 0.3) }] });
  const ctx = C.createContext([runner]);
  const t = D0 + 107; // long after it flew past
  const before = C.positionOf('r', t, ctx); // its drift not yet worked out with the planets' pull: the simple path
  const leg = C.legData(runner, 0, ctx);
  TR.computeTrajectoryNow('thrust', leg.thrustParams);
  const src = C.terminalDrift(runner, ctx);
  TR.computeTrajectoryNow('drift', { key: `${src.t.toFixed(7)}|${src.r.map((x) => x.toFixed(11)).join(',')}|${src.v.map((x) => x.toFixed(13)).join(',')}`, r0: src.r, v0: src.v, t0: src.t });
  const after = C.positionOf('r', t, ctx); // the same context, asked again without anything being cleared by hand
  const fresh = C.positionOf('r', t, C.createContext([runner]));
  assert.deepEqual(after, fresh, 'the place is the one a fresh look gives');
  assert.ok(Math.hypot(...after.map((x, k) => x - before[k])) * 149597870.7 > 1000, 'and not the one remembered from before the answer');
});

// ---------------------------------------------------------------------------------------------- the final review

test('A1: ships that intercept one another in a ring, of any size, are refused in a moment', () => {
  // Four ships, each sent with T after the next, the last after the first: the refusal was right but took 20
  // seconds, and a story holding such a ring took 27 seconds to open (the reviewed build; the one before it
  // answered in 0.035 s). An answer that rests on a provisional one was kept nowhere, so the same legs were worked
  // out again at every trial of every solver above them.
  const places = ['earth', 'mars', 'venus', 'ceres', 'jupiter'];
  const D0 = 2519914.5;
  const leg = (mode) => ({ profile: 'thrust', mode, accelG: 0.3 });
  const ring = (n, mode) => Array.from({ length: n }, (_, k) => ship(`r${k}`, `Ring ${k}`, { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [
    { ref: places[k % 5], arriveJd: null, departJd: D0 + k * 0.5 }, { ref: `r${(k + 1) % n}`, arriveJd: D0 + 6 + k, departJd: null, leg: leg(mode) }] }));
  const everyone = (n) => Array.from({ length: n }, (_, i) => ship(`r${i}`, `Pack ${i}`, { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [
    { ref: places[i % 5], arriveJd: null, departJd: D0 + i },
    ...Array.from({ length: n - 1 }, (_, k) => { const t = D0 + 20 + i * 3 + k * 40; return { ref: `r${(i + 1 + k) % n}`, arriveJd: t, departJd: k < n - 2 ? t : null, leg: leg('intercept') }; })] }));
  const stories = [['ring of intercepts 4', ring(4, 'intercept')]];
  for (let n = 2; n <= 12; n++) { if (n !== 4) stories.push([`ring of intercepts ${n}`, ring(n, 'intercept')]); stories.push([`ring of ${n}`, ring(n, 'rendezvous')]); }
  for (const n of [3, 5, 7]) stories.push([`everyone chases everyone, ${n} ships`, everyone(n)]);
  for (const [what, objects] of stories) {
    const t0 = performance.now();
    const ctx = C.createContext(objects);
    const ms = workOut(ctx, D0 + 6) + (performance.now() - t0);
    within(ms, 500, what);
    assert.equal(ctx.problems.size, objects.length, `${what}: every one of them is set aside`);
    assert.match([...ctx.problems.values()][0].why, /so each waits for the other|so they go round in a circle/);
  }
  // made with the commands, as the reviewer did: three courses are sound, the fourth closes the ring and is refused
  const T87 = civilToJd(2187, 3, 14);
  let four = ['earth', 'mars', 'venus', 'ceres'].map((p, k) => ship(`s${k}`, ['Ardent', 'Bulldog', 'Corsair', 'Drake'][k], { kind: 'colocated', parent: p, label: 'Docked' }));
  for (let k = 0; k < 3; k++) {
    const plan = planCourse(four[k], { ref: `s${k + 1}` }, { mode: 'intercept' }, T87, C.createContext(four));
    assert.equal(plan.ok, true, plan.reason);
    const course = finalCourse(four[k], plan, four);
    assert.equal(course.ok, true, course.reason);
    four = four.map((o) => (o.id === `s${k}` ? { ...o, motion: course.motion } : o));
  }
  const t1 = performance.now();
  const last = planCourse(four[3], { ref: 's0' }, { mode: 'intercept' }, T87, C.createContext(four));
  const verdict = last.ok ? finalCourse(four[3], last, four) : last;
  within(performance.now() - t1, 500, 'the refusal of the course that closes the ring');
  assert.equal(verdict.ok, false);
  assert.match(verdict.reason, /go round in a circle|waits for the other/);
});

test('A6: a chase is checked as it is saved: accepted, it is flown; neither ship is set aside afterwards', () => {
  // The reviewer's cases. Alder (0.05 g) at Earth, Birch (1 g) at the Moon: Alder flies past Birch; a quarter of an
  // hour after it has passed, Birch gives chase. The course was accepted and both ships were set aside the next
  // moment: the check judged Alder's arrival by its gravity-free solution, which at 0.05 g comes many minutes after
  // the one that is saved and flown, so that Alder seemed still under way when Birch set out after it. Ten more
  // cases (Earth and Mars) were refused outright for the same reason.
  for (const [year, a, b, gA, gB, wait, mode] of [[2026, 'earth', 'moon', 0.05, 1, 0.01, 'intercept'], [2026, 'mars', 'phobos', 0.05, 1, 0.05, 'intercept'],
    [2026, 'earth', 'mars', 0.05, 1, 0.01, 'rendezvous'], [2026, 'earth', 'mars', 0.05, 1, 0.05, 'intercept'], [2187, 'mars', 'earth', 0.05, 1, 0.01, 'intercept'], [2187, 'jupiter', 'europa', 0.05, 1, 0.2, 'rendezvous']]) {
    const jd = civilToJd(year, 3, 14);
    let alder = ship('A', 'Alder', { kind: 'colocated', parent: a, label: 'Docked' }, { drive: { kind: 'torch', accelG: gA } });
    let birch = ship('B', 'Birch', { kind: 'colocated', parent: b, label: 'Docked' }, { drive: { kind: 'torch', accelG: gB } });
    const past = planCourse(alder, { ref: 'B' }, { mode: 'intercept' }, jd, C.createContext([alder, birch]));
    assert.equal(past.ok, true, past.reason);
    alder = { ...alder, motion: finalCourse(alder, past, [alder, birch]).motion };
    const arrive = alder.motion.stops.at(-1).arriveJd;
    const what = `${a} to ${b}, ${year}, chase ${wait} d after the pass (${mode})`;
    const chase = planCourse(birch, { ref: 'A' }, { mode }, arrive + wait, C.createContext([alder, birch]));
    assert.equal(chase.ok, true, `${what}: ${chase.reason}`);
    const course = finalCourse(birch, chase, [alder, birch]);
    assert.equal(course.ok, true, `${what}: ${course.reason}`);
    birch = { ...birch, motion: course.motion };
    // the story as saved, read again: nothing is set aside, at once and after every trip has been worked out in full
    const saved = JSON.parse(JSON.stringify([alder, birch]));
    const ctx = C.createContext(saved);
    C.checkTrips(ctx);
    assert.deepEqual([...ctx.problems.values()].map((p) => p.why), [], `${what}: at once`);
    for (let pass = 0; pass < 3; pass++) for (const o of saved) { const L = C.legData(o, 0, ctx); if (L.thrustParams) TR.computeTrajectoryNow('thrust', L.thrustParams); }
    C.checkTrips(ctx);
    assert.deepEqual([...ctx.problems.values()].map((p) => p.why), [], `${what}: after the trips are worked out`);
    // and it is flown: Alder arrives when the story says, and Birch, once arrived, is with or past Alder, not at the Sun
    assert.ok(Math.abs(C.legArrival(C.legData(saved[0], 0, ctx)) - arrive) < 1e-6, `${what}: Alder arrives when the story says`);
    const end = saved[1].motion.stops.at(-1).arriveJd;
    const gap = Math.hypot(...C.positionOf('B', end, ctx).map((x, k) => x - C.positionOf('A', end, ctx)[k])) * 149597870.7;
    assert.ok(gap < 20000, `${what}: Birch reaches Alder (${gap.toFixed(0)} km apart at its arrival)`);
    assert.ok(Math.hypot(...C.positionOf('A', end, ctx)) > 0.3);
  }
  // And the story must stay sound when it is opened again: in a fresh process, where no trip has been worked out
  // yet (the browser after a reload). There the trip of the ship that was passed is worked out under gravity anew,
  // with the chase now in the story; that search began again from nothing and settled on another "solution", 27
  // hours later, at which the chaser is under way: both ships were set aside, although the check above had passed
  // in the visit that made the story.
  const made = [];
  for (const [year, a, b, wait] of [[2026, 'earth', 'moon', 0.01], [2026, 'mars', 'phobos', 0.05]]) {
    const jd = civilToJd(year, 3, 14);
    let alder = ship('A', 'Alder', { kind: 'colocated', parent: a, label: 'Docked' }, { drive: { kind: 'torch', accelG: 0.05 } });
    let birch = ship('B', 'Birch', { kind: 'colocated', parent: b, label: 'Docked' }, { drive: { kind: 'torch', accelG: 1 } });
    alder = { ...alder, motion: finalCourse(alder, planCourse(alder, { ref: 'B' }, { mode: 'intercept' }, jd, C.createContext([alder, birch])), [alder, birch]).motion };
    const passes = alder.motion.stops.at(-1).arriveJd;
    birch = { ...birch, motion: finalCourse(birch, planCourse(birch, { ref: 'A' }, { mode: 'intercept' }, passes + wait, C.createContext([alder, birch])), [alder, birch]).motion };
    made.push({ name: `made here: ${a} to ${b}, chase ${wait} d after the pass`, objects: [alder, birch] });
  }
  // (and six stories as the reviewed build saved them, which that build then set aside)
  const savedThen = JSON.parse(readFileSync(new URL('../fixtures/chases-ec4434a.json', import.meta.url), 'utf8')).stories
    .map((s) => ({ name: `saved by the reviewed build: ${s.kk}, ${s.y}, chase ${s.w} d after the pass`, objects: s.objects }));
  for (const { name, objects } of [...made, ...savedThen]) {
    const [alder, birch] = objects;
    const passes = alder.motion.stops.at(-1).arriveJd, catches = birch.motion.stops.at(-1).arriveJd;
    const again = reopened({ version: 1, ephemeris: 3, upgrade: 99, name: 'Chase', objects, events: [], view: null }, [passes, catches]);
    assert.deepEqual([again.ok, again.errors, again.problems], [true, [], []], `${name}: opened again, nothing is set aside, also after every trip is worked out`);
    const far = (k) => Math.hypot(...again.at.A[k].map((x, n) => x - again.at.B[k][n])) * 149597870.7;
    assert.ok(far(0) < 5000, `${name}: Alder passes Birch when the story says (${far(0).toFixed(0)} km apart then)`);
    assert.ok(far(1) < 20000, `${name}: Birch reaches Alder when the story says (${far(1).toFixed(0)} km apart then)`);
  }
  // a course that really closes a circle is refused before anything is saved, with the fault itself
  const one = ship('A', 'Alpha', trip('earth', 'B', torch(), T + 5, T + 9));
  const two = ship('B', 'Bravo', { kind: 'colocated', parent: 'mars', label: 'Docked' });
  const plan = planCourse(two, { ref: 'A' }, { mode: 'rendezvous' }, T, C.createContext([one, two]));
  const verdict = plan.ok ? finalCourse(two, plan, [one, two]) : plan;
  assert.equal(verdict.ok, false);
  assert.match(verdict.reason, /waits for the other/);
});

test('C3: a figure that cannot be read (an orbit of size 0, a word where a number belongs) sets the object aside, with the reason', () => {
  // The story's text can be changed by hand. Such an object had no place and was simply missing from the picture:
  // not drawn, not set aside, nothing said.
  const good = ship('g', 'Good', orbit('mars', 9000));
  const cases = [
    [{ ...orbit('earth', 7000), aKm: 0 }, /size of its orbit/],
    [{ ...orbit('earth', 7000), aKm: 'seven thousand' }, /size of its orbit/],
    [{ ...orbit('earth', 7000), e: 1.4 }, /shape of its orbit/],
    [{ ...orbit('earth', 7000), iDeg: 'steep' }, /an angle of its orbit/],
    [{ ...orbit('earth', 7000), epochJd: 'yesterday' }, /date its orbit is counted from/],
    [{ kind: 'fixed', x: 2.2, y: 'left a bit', z: 0 }, /its place in space/],
    [{ kind: 'colocated', parent: 'mars', label: 'Surface', lat: 'north', lon: 10 }, /its place on the ground/],
    [{ kind: 'lagrange', primary: 'earth', secondary: 'moon', point: 'L9' }, /its balance point/],
    [trip('earth', 'mars', torch(), T + 1, 'soon'), /a date of its trip/],
    [{ ...trip('earth', 'mars', torch(), T + 1, T + 9), accelG: 'fast' }, /acceleration of its drive/],
  ];
  for (const [motion, why] of cases) {
    const bad = ship('b', 'Odd', motion);
    const rider = ship('r', 'Rider', { kind: 'colocated', parent: 'b', label: 'Docked' });
    const ctx = C.createContext([bad, rider, good]);
    const p = C.problemOf('b', ctx);
    assert.ok(p, `${JSON.stringify(motion).slice(0, 80)}: it is set aside`);
    assert.match(p.why, /^Odd has a figure that cannot be read \(/);
    assert.match(p.why, why);
    assert.match(p.advice, /Edit Odd and enter it again/);
    assert.match(C.problemOf('r', ctx).why, /depends on Odd, which is set aside/);
    assert.equal(C.problemOf('g', ctx), null, 'nothing else is touched');
    assert.doesNotThrow(() => C.positionOf('b', T + 2, ctx));
  }
  // every figure the tool itself writes is read: numbers, numbers as text (an older habit), and nothing at all where a figure is optional
  for (const motion of [orbit('earth', 7000), { ...orbit('earth', 7000), aKm: '7000', e: undefined, iDeg: null }, { kind: 'fixed', x: '2.2', y: -0.7, z: 0 },
    { kind: 'colocated', parent: 'mars', label: 'Surface', lat: 18.65, lon: 226.2 }, { kind: 'lagrange', primary: 'earth', secondary: 'moon', point: 'L1' }, trip('earth', 'mars', torch(), T + 1, T + 9)]) {
    assert.equal(C.figureFault(motion), null, JSON.stringify(motion).slice(0, 80));
  }
});
