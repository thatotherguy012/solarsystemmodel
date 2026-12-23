// One honest trip, worked out in full by a given build of the tool. tests/numeric/trip-table.test.mjs works each trip
// of the table out with the build in hand and compares it, figure for figure, with what the build before undo gave
// (tests/fixtures/trips-2a2d369.json, made by scripts/make-trip-table.mjs with this same function). After the
// second reviewer's jobs.mjs (round-4 review, 2026-12-23).
//
// A trip's key says everything about it:
//   "torch 0.001g earth-saturn rendezvous 2187"  a torch ship at Earth on 14 March of that year, sent to Saturn with
//                                                "Go to" ("intercept": with "Intercept")
//   "coast earth-eris auto 2187"                 a coast ship, the duration chosen by the tool
//   "coast earth-neptune 120yr 2026"             a coast of that many years

const BASE = { color: '#f80', notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true };

/**
 * @param {string} key
 * @param {{C:Object, TR:Object, planCourse:Function, civilToJd:Function}} M the build's own modules: src/sim/custom.js,
 *   src/sim/trajectory.js, planCourse of src/sim/commands.js, civilToJd of src/astro/time.js
 * @returns {Object} what the trip came to, as plain data: { T, arr, ok, ref, fail, miss, iter, steps, mid, dv }
 *   (duration in days, arrival date, solved?, refined under gravity?, why not, miss at the end in AU, iterations,
 *   integrator steps, the ship's position half way, delta-v or departure velocity); { no } when no course was offered
 */
export function tripJob(key, M) {
  const p = key.split(' ');
  const torch = p[0] === 'torch';
  const year = Number(p[p.length - 1]);
  const [from, ...rest] = (torch ? p[2] : p[1]).split('-');
  const to = rest.join('-');
  const drive = torch ? { kind: 'torch', accelG: parseFloat(p[1]) } : { kind: 'coast' };
  const opts = torch ? { mode: p[3] } : p[2] === 'auto' ? { mode: 'rendezvous' } : { mode: 'rendezvous', durationDays: parseFloat(p[2]) * 365.25 };
  const jd = M.civilToJd(year, 3, 14);
  const o = { ...BASE, id: 's', name: 'S', type: 'ship', drive, motion: { kind: 'colocated', parent: from } };
  const ctx = M.C.createContext([o]);
  let r;
  try {
    const plan = M.planCourse(o, { ref: to }, opts, jd, ctx);
    if (!plan.ok) r = { no: plan.reason };
    else {
      const m = plan.apply(true);
      const o2 = { ...o, motion: m };
      const c2 = M.C.createContext([o2]);
      const leg = M.C.legData(o2, 0, c2);
      const j = M.TR.computeTrajectoryNow(leg.thrustParams ? 'thrust' : 'ballistic', leg.thrustParams ?? leg.nbodyParams);
      c2.posCache.clear();
      const mid = M.C.positionOf('s', (leg.t0 + leg.t1) / 2, c2);
      r = {
        T: plan.T, arr: m.stops.at(-1).arriveJd, ok: j.ok, ref: j.gravityRefined, fail: j.refineFailure ?? j.error, miss: j.missAu,
        iter: j.iterations, steps: j.steps, mid, dv: j.sol?.deltaV ?? j.v0,
      };
    }
  } catch (err) {
    r = { err: String(err.message) };
  }
  return JSON.parse(JSON.stringify(r)); // (as it is written to the table: what is undefined is left out)
}
