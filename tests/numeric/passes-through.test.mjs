// A path that goes through the Sun or a world says so (src/sim/legPhysics.js legPassesThrough; the line on screen is
// made by src/ui/legInfo.js). The tool works a trip out as if the Sun and the worlds were points, so a path can go
// straight through one; such a trip keeps its dates (stories saved earlier were worked out that way). Runs offline.
//   node --test tests/numeric/passes-through.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installPretendBrowser } from '../lib/pretend-browser.mjs';

installPretendBrowser();
const { buildCatalog } = await import('../../src/data/catalog.js');
const { initEphemeris } = await import('../../src/sim/ephemeris.js');
const C = await import('../../src/sim/custom.js');
const TR = await import('../../src/sim/trajectory.js');
const { legPassesThrough } = await import('../../src/sim/legPhysics.js');
const { planCourse } = await import('../../src/sim/commands.js');
const { civilToJd } = await import('../../src/astro/time.js');

initEphemeris(buildCatalog());
const T = civilToJd(2187, 3, 14);
const KM = 149597870.7;
const base = { color: '#ff8a3d', notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true };
const orbit = (parent, aKm, m0Deg = 0) => ({ kind: 'orbit', parent, aKm, e: 0, iDeg: 0, omDeg: 0, wDeg: 0, m0Deg, epochJd: T });
const ship = (id, name, motion, accelG = 0.3) => ({ ...base, id, name, type: 'ship', drive: { kind: 'torch', accelG }, motion });
const station = (id, name, motion) => ({ ...base, id, name, type: 'station', motion });
/** Send `id` to `target` with "Go to", and work its trip out in full. Returns { objects, ctx, leg }. */
function sent(objects, id, target, jd = T) {
  const plan = planCourse(objects.find((o) => o.id === id), { ref: target }, {}, jd, C.createContext(objects));
  assert.equal(plan.ok, true, plan.reason);
  const now = objects.map((o) => (o.id === id ? { ...o, motion: plan.apply(true) } : o));
  const ctx = C.createContext(now);
  const leg = C.legData(ctx.byId.get(id), 0, ctx);
  if (leg.thrustParams) TR.computeTrajectoryNow('thrust', leg.thrustParams);
  return { objects: now, ctx, leg: C.legData(ctx.byId.get(id), 0, ctx) };
}

test('a gentle torch trip from Earth to Uranus in 2187 passes through the Sun, and says where', () => {
  // Zephyr, 0.002 g (the second reviewer's case): the build before undo flew it through the inside of the Sun, and so
  // does this one, with the same arrival date
  const { ctx, leg } = sent([ship('z', 'Zephyr', { kind: 'colocated', parent: 'earth' }, 0.002)], 'z', 'uranus');
  assert.equal(C.thrustStatus(leg), 'refined');
  const through = legPassesThrough(leg, ctx);
  assert.deepEqual(through.map((p) => p.id), ['sun']);
  assert.ok(through[0].distAu * KM < 695700, `it comes within ${(through[0].distAu * KM).toFixed(0)} km of the Sun's centre, inside its radius`);
  assert.ok(through[0].jd > leg.t0 && through[0].jd < leg.t1);
});

test('an ordinary trip passes through nothing; a world the trip starts or ends at is not named', () => {
  const a = sent([ship('a', 'Ardent', { kind: 'colocated', parent: 'earth' })], 'a', 'mars');
  assert.deepEqual(legPassesThrough(a.leg, a.ctx), [], 'Earth to Mars at 0.3 g');
  // from a base on Mars to Earth: it starts at Mars, and is not said to pass through Mars
  const b = sent([{ ...base, id: 'ob', name: 'Olympus Base', type: 'base', motion: { kind: 'colocated', parent: 'mars', label: 'Surface', lat: 18.65, lon: 226.2 } }, ship('s', 'Shuttle', { kind: 'colocated', parent: 'ob' })], 's', 'earth');
  assert.deepEqual(legPassesThrough(b.leg, b.ctx), []);
});

test('between two stations on opposite sides of a moon, the straight torch path goes through the moon', () => {
  const objects = [station('s1', 'North Port', orbit('europa', 9000, 0)), station('s2', 'South Port', orbit('europa', 9000, 180)), ship('h', 'Hopper', { kind: 'colocated', parent: 's1', label: 'Docked' })];
  const { ctx, leg } = sent(objects, 'h', 's2');
  const through = legPassesThrough(leg, ctx);
  assert.deepEqual(through.map((p) => p.id), ['europa']);
  assert.ok(through[0].distAu * KM < 1560.8);
});

test('the look is taken once for a path, not again at every change to the story', () => {
  // (Kept under the leg's record, which is made anew whenever the story changes, it was taken again at every key
  // typed into the ship's notes: 10 to 40 ms each, where a key had cost 2 ms.)
  const first = sent([ship('z', 'Zephyr', { kind: 'colocated', parent: 'earth' }, 0.002)], 'z', 'uranus');
  const found = legPassesThrough(first.leg, first.ctx);
  // the same story with a note typed into it: a new context, a new record of the leg, the same path
  const typed = first.objects.map((o) => ({ ...o, notes: 'a note' }));
  const ctx2 = C.createContext(typed);
  const leg2 = C.legData(ctx2.byId.get('z'), 0, ctx2);
  assert.notEqual(leg2, first.leg);
  const t0 = performance.now();
  for (let k = 0; k < 50; k++) assert.equal(legPassesThrough(C.legData(ctx2.byId.get('z'), 0, C.createContext(typed)), ctx2), found, 'the very answer found before');
  assert.ok((performance.now() - t0) / 50 < 3, `a look at a known path takes ${((performance.now() - t0) / 50).toFixed(2)} ms`);
  // another path is another answer: the same ship leaving ten days later
  const later = sent([ship('z', 'Zephyr', { kind: 'colocated', parent: 'earth' }, 0.002)], 'z', 'uranus', T + 10);
  assert.notEqual(legPassesThrough(later.leg, later.ctx), found);
});

test('the screen is not kept waiting for a first look: it is told a moment later', async () => {
  const { legPassesThroughSoon } = await import('../../src/sim/legPhysics.js');
  const { ctx, leg } = sent([ship('z', 'Zephyr', { kind: 'colocated', parent: 'earth' }, 0.002)], 'z', 'uranus', T + 20);
  let told = 0;
  const stop = TR.onTrajectoryUpdate(() => { told++; });
  const t0 = performance.now();
  assert.equal(legPassesThroughSoon(leg, ctx), null, 'not known yet, and no waiting');
  assert.ok(performance.now() - t0 < 2, `asking took ${(performance.now() - t0).toFixed(2)} ms`);
  assert.equal(legPassesThroughSoon(leg, ctx), null, 'asked again meanwhile: still one look, not two');
  await new Promise((r) => setTimeout(r, 250));
  stop();
  assert.ok(told >= 1, 'the screen was told');
  const known = legPassesThroughSoon(leg, ctx);
  assert.ok(Array.isArray(known), 'known now');
  assert.equal(known, legPassesThrough(leg, ctx), 'and it is the answer of the look itself');
  // a leg with nothing to look at answers at once
  assert.deepEqual(legPassesThroughSoon(null), []);
});

// ---------------------------------------------------------------------------------------------- the final review: C1

test('C1: a 60-year coast from Venus to Neptune falls to within the Sun on day 17, between the first two dates looked at: it is said', () => {
  // The final review's case (p1.mjs). The path was looked at on 241 even dates, 91 days apart on this trip. The ship
  // is at Venus on the first and far outside on the second: its distance from the Sun was simply greater at the
  // second, and the fall to the Sun and back between the two left no trace.
  const coaster = { ...base, id: 'c', name: 'Longfall', type: 'ship', drive: { kind: 'coast' }, motion: { kind: 'colocated', parent: 'venus' } };
  const jd = T + 130;
  const plan = planCourse(coaster, { ref: 'neptune' }, { mode: 'rendezvous', durationDays: 60 * 365.25 }, jd, C.createContext([coaster]));
  assert.equal(plan.ok, true, plan.reason);
  const flown = { ...coaster, motion: plan.apply(true) };
  const ctx = C.createContext([flown]);
  let leg = C.legData(flown, 0, ctx);
  if (leg.nbodyParams) TR.computeTrajectoryNow('ballistic', leg.nbodyParams);
  leg = C.legData(flown, 0, ctx);
  // how near the Sun the path really goes, by brute force: its place every quarter of an hour for the first 40 days,
  // then closer and closer round the nearest of those
  const far = (t) => { const r = C.legState(leg, t).r; return Math.hypot(r[0], r[1], r[2]) * KM; };
  let deepest = Infinity, when = 0;
  for (let t = leg.t0; t < leg.t0 + 40; t += 1 / 96) { const d = far(t); if (d < deepest) { deepest = d; when = t; } }
  for (let a = when - 1 / 96, z = when + 1 / 96, k = 0; k < 80; k++) { const p = a + (z - a) / 3, q = z - (z - a) / 3; if (far(p) < far(q)) z = q; else a = p; when = (a + z) / 2; deepest = far(when); }
  assert.ok(deepest < 695700, `the path goes within ${deepest.toFixed(0)} km of the Sun's centre, on day ${(when - leg.t0).toFixed(1)}`);
  const t0 = performance.now();
  const through = legPassesThrough(leg, ctx);
  const ms = performance.now() - t0;
  assert.deepEqual(through.map((p) => p.id), ['sun']);
  assert.ok(Math.abs(through[0].distAu * KM - deepest) < 2000 && Math.abs(through[0].jd - when) < 0.02, `found on day ${(through[0].jd - leg.t0).toFixed(2)} at ${(through[0].distAu * KM).toFixed(0)} km`);
  assert.ok(ms < 1500, `the look took ${ms.toFixed(0)} ms`);
});
