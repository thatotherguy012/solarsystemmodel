// Derived physics of route legs for display: hyperbolic excess speeds, parking-orbit / capture delta-v,
// closest planetary approaches and impacts (ballistic legs, from the N-body refinement), gravity audits
// (brachistochrone legs), constant-thrust maneuver summaries (thrust legs) and patched-conic flyby analysis at
// zero-dwell stops. All inputs in internal units (AU, days); outputs keep AU/day for speeds unless the name says
// otherwise.
import { AU_KM, G0_M_S2, kmToAu, auDayToKmS, auDay2ToMS2 } from '../astro/constants.js';
import { vsub, vlen } from '../astro/vec3.js';
import { parkingOrbitDeltaV, flybyAnalysis } from '../astro/nbody.js';
import { getBody, getMu, getState, getStateUncached, allBodies, moonsOf, isMuEstimated, perturberIdFor, getPerturber } from './ephemeris.js';
import { legData, legNbody, legAudit, legSpec, legSolution, legThrustRefined, thrustStatus, stopFrameBodyOf, isFlybyStop, isHold, legState, objectOf, stopStandIn } from './custom.js';
import { announceTrajectoryUpdate } from './trajectory.js';

const GAS_GIANTS = new Set(['jupiter', 'saturn', 'uranus', 'neptune']);

/** Gravity-audit thresholds on maxRatio = peak required engine acceleration / profile acceleration. */
export const AUDIT_OK = 1.1;
export const AUDIT_MARGINAL = 1.5;

/**
 * Default parking-orbit altitude (km) about a natural body: 300 km for rocky planets and major moons, 10% of the
 * radius for gas giants, max(5 km, 0.5 R) for small bodies (dwarf planets, asteroids, comets and moons under
 * 100 km radius). Null for the Sun (no parking orbit).
 */
export function defaultParkAltKm(body) {
  if (!body || body.type === 'star') return null;
  if (body.type === 'planet') return GAS_GIANTS.has(body.id) ? 0.1 * body.radiusKm : 300;
  if (body.type === 'moon' && body.radiusKm >= 100) return 300;
  return Math.max(5, 0.5 * body.radiusKm);
}

/**
 * Gravity context of a route stop for departure/capture burns. `jd`: the date of the burn (for a stop at a fleet, which moves).
 * @returns {{bodyId:string|null, gm:number, radiusKm?:number, parkAltKm?:number, parkRadiusAu?:number,
 *   source?:'stop'|'object'|'default', gmEstimated?:boolean}}
 *   gm = 0 means "no parking orbit": the burn is a straight velocity match (Δv = v∞).
 */
export function stopGravity(stop, ctx, jd = null) {
  const bodyId = stopFrameBodyOf(stop, ctx, jd);
  if (!bodyId || bodyId === 'sun') return { bodyId, gm: 0 };
  const b = getBody(bodyId);
  let altKm, source;
  const own = isHold(stop) ? stopStandIn(stop)?.motion ?? stop.motion : stop?.ref && !getBody(stop.ref) ? ctx.byId.get(stop.ref)?.motion : null;
  if (stop.parkAltKm != null && Number.isFinite(stop.parkAltKm)) { altKm = stop.parkAltKm; source = 'stop'; }
  else if (own?.kind === 'orbit' && own.parent === bodyId && own.aKm > b.radiusKm) { altKm = own.aKm - b.radiusKm; source = 'object'; }
  else { altKm = defaultParkAltKm(b); source = 'default'; }
  return {
    bodyId, gm: getMu(bodyId), radiusKm: b.radiusKm, parkAltKm: altKm, parkRadiusAu: kmToAu(b.radiusKm + altKm),
    source, gmEstimated: isMuEstimated(bodyId),
  };
}

/**
 * Burn at one end of a ballistic leg.
 * @param {Object} stop route stop
 * @param {number} vinf hyperbolic excess speed (AU/day) relative to the stop's frame body
 * @param {boolean} flyby the stop is a zero-dwell flyby (no burn here; see routeFlybys)
 * @returns {{kind:'flyby'|'park'|'direct'|'intercept'|'cut', dv:number, g?:Object}}
 */
export function endBurn(stop, vinf, ctx, flyby, jd = null) {
  if (flyby) return { kind: 'flyby', dv: 0 };
  const g = stopGravity(stop, ctx, jd);
  if (!(g.gm > 0)) return { kind: 'direct', dv: vinf, g };
  return { kind: 'park', dv: parkingOrbitDeltaV(vinf, g.gm, g.parkRadiusAu), g };
}

/**
 * Display summary of a ballistic leg. Uses the N-body refinement when available (status 'nbody'), the two-body
 * Lambert solution otherwise ('pending' while computing, 'failed' when targeting did not converge). Intercept legs
 * have no arrival burn (the arrival v∞ is the closing speed); a leg cut short by a course change never reaches its
 * arrival burn.
 * @returns {null|{status:'nbody'|'pending'|'failed', vinfDep:number, vinfArr:number, dep:Object, arr:Object,
 *   totalDv:number, closest:Object[], impacts:Object[], correctionMS:number|null, missKm:number|null, ms:number|null}}
 */
export function ballisticSummary(leg, ctx) {
  if (leg?.profile !== 'ballistic' || !leg.ballistic) return null;
  const nb = legNbody(leg);
  const useNb = !!nb?.ok;
  const bl = leg.ballistic;
  const v0 = useNb ? nb.v0 : bl.v1, v1 = useNb ? nb.vEnd : bl.v2;
  const vinfDep = vlen(vsub(v0, bl.vFrameDep)), vinfArr = vlen(vsub(v1, bl.vFrameArr));
  const dep = endBurn(leg.fromStop, vinfDep, ctx, leg.depFlyby, leg.t0);
  const arr = leg.cut ? { kind: 'cut', dv: 0 } : leg.mode === 'intercept' ? { kind: 'intercept', dv: 0 } : endBurn(leg.toStop, vinfArr, ctx, leg.arrFlyby, leg.t1);
  return {
    status: useNb ? 'nbody' : nb ? 'failed' : 'pending',
    vinfDep, vinfArr, dep, arr, totalDv: dep.dv + arr.dv,
    closest: useNb ? nb.closest.slice(0, 3).map((c) => ({ ...c, close: c.distAu < 2 * c.soiAu })) : [],
    impacts: useNb ? nb.impacts : [],
    correctionMS: useNb ? auDayToKmS(nb.correctionAuDay) * 1000 : null,
    missKm: nb ? nb.missAu * AU_KM : null,
    ms: nb?.ms ?? null, workLimit: !!nb?.workLimit,
  };
}

// ---- paths that go through the Sun or a world ----
//
// The tool works a trip out as if the Sun and the worlds were points: nothing stops a path from going straight
// through one. Such a trip keeps its dates (stories saved earlier were worked out that way), and says so in words.

const PASS_SAMPLES = 240;
/**
 * What has been found, by the path it was found for. The answer is kept under what the path is (the job that works it
 * out, or its two ends and dates, and which solution is flown), not under the leg's record: that record is made anew
 * at every change to the story, and looking again cost 10 to 40 ms at each key typed into a ship's notes.
 */
const passCache = new Map();
const PASS_KEPT = 2000;
/** The most dates the ship's place is taken at for one path (see the dates in legPassesThrough). */
const PASS_MOST = 4000;
const fx = (a) => (Array.isArray(a) ? a.map((x) => Number(x).toFixed(11)).join(',') : '');
/** A text that is the same for two legs exactly when they fly the same path between the same dates. */
function pathKey(leg, t1, sol, local) {
  const flown = leg.profile === 'thrust' ? `${leg.thrustKey ?? ''}|${sol ? (sol === leg.thrust?.kin ? 'k' : 'r') : 'n'}|${sol?.arriveJd ?? ''}`
    : leg.profile === 'ballistic' ? `${leg.nbodyKey ?? ''}|${sol?.ok ? 'n' : '2'}`
      : '';
  return [leg.profile, leg.t0, t1, fx(leg.P0), fx(leg.P1), leg.accel ?? '', flown, [...local].sort().join('+')].join('|');
}

/** The lowest point of f between a and b (f has one dip there). */
function lowest(f, a, b) {
  const G = 0.6180339887498949;
  let c = b - G * (b - a), d = a + G * (b - a), fc = f(c), fd = f(d);
  for (let k = 0; k < 48 && b - a > 1e-9; k++) {
    if (fc < fd) { b = d; d = c; fd = fc; c = b - G * (b - a); fc = f(c); }
    else { a = c; c = d; fc = fd; d = a + G * (b - a); fd = f(d); }
  }
  return fc < fd ? { t: c, d: fc } : { t: d, d: fd };
}

/** n + 1 even dates from t0 to t1. */
function evenDates(t0, t1, n) {
  const ts = new Array(n + 1);
  for (let k = 0; k <= n; k++) ts[k] = t0 + ((t1 - t0) * k) / n;
  return ts;
}

/**
 * The deepest dip of f below R between the dates ts, or null. `ds`: f at those dates. A dip shows as a date at which
 * f is lower than at the dates on either side; and, where it is known which way f is going at each date (`rates`:
 * negative while falling), as two neighbouring dates with f falling at the first and rising at the second. (Without
 * the second sign a dive between the first two dates was never seen: f was simply higher at the second. A ship that
 * coasted 60 years from Venus to Neptune fell to within 342,000 km of the Sun's centre on day 17; the first two
 * dates looked at were 91 days apart.)
 */
function dipBelow(f, ds, ts, R, rates = null) {
  const n = ds.length - 1;
  let best = null;
  const look = (a, b) => { const m = lowest(f, a, b); if (m.d < R && (!best || m.d < best.d)) best = m; };
  for (let k = 1; k < n; k++) {
    if (!(ds[k] <= ds[k - 1] && ds[k] <= ds[k + 1]) || (ds[k] === ds[k - 1] && ds[k] === ds[k + 1])) continue;
    look(ts[k - 1], ts[k + 1]);
  }
  if (rates) for (let k = 0; k < n; k++) if (rates[k] < 0 && rates[k + 1] > 0) look(ts[k], ts[k + 1]);
  return best;
}

/** What is needed to look at a leg's path, and the text it is remembered under; null when there is nothing to look at. */
function pathOf(leg, ctx) {
  if (!leg || leg.provisionalState || leg.profile === 'drift') return null;
  const t0 = leg.t0, t1 = leg.tEnd ?? leg.t1;
  if (!(t1 > t0) || !leg.P0 || !leg.P0.every(Number.isFinite)) return null;
  const sol = leg.profile === 'thrust' ? legSolution(leg) : leg.profile === 'ballistic' ? legNbody(leg) : null;
  // The Sun, the planets and the dwarf planets are always looked at, and their moons where the path comes near. A
  // small body (asteroid, comet) only when the leg starts or ends in its neighbourhood: nothing meets one by chance.
  const local = new Set();
  if (ctx) for (const [st, jd] of [[leg.fromStop, leg.t0], [leg.toStop, leg.t1]]) { try { const id = stopFrameBodyOf(st, ctx, jd); if (id) local.add(id); } catch { /* no frame body */ } }
  return { key: pathKey(leg, t1, sol, local), t0, t1, local };
}

const looking = new Set();
/**
 * The same as legPassesThrough for the screen, which must not be kept waiting: what is known already is given at
 * once. A path not yet looked at is looked at in a moment, null is given for now, and those who show trips are told
 * when the answer is there, as they are told when a trip has been worked out. (Looked at on the spot, the first
 * look made selecting a ship, setting a course and opening its form a few milliseconds slower each.)
 * @returns {Object[]|null} null: not known yet
 */
export function legPassesThroughSoon(leg, ctx = null) {
  const path = pathOf(leg, ctx);
  if (!path) return [];
  const hit = passCache.get(path.key);
  if (hit) return hit;
  if (!looking.has(path.key)) {
    looking.add(path.key);
    setTimeout(() => {
      looking.delete(path.key);
      try { legPassesThrough(leg, ctx); } finally { announceTrajectoryUpdate(); }
    }, 0);
  }
  return null;
}

/**
 * The Sun and the worlds that a leg's path passes through, in the order it meets them:
 * [{ id, jd, distAu }] (the date and the distance from the centre at the deepest point).
 *
 * A world the leg starts or ends at (on it, or within two radii of its centre) is not listed: the tool does not model
 * the climb from a surface or out of a low orbit, and a ship leaving a base for the far side of its world would
 * otherwise say this every time.
 */
export function legPassesThrough(leg, ctx = null) {
  const path = pathOf(leg, ctx);
  if (!path) return [];
  const { key, t0, t1, local } = path;
  const hit = passCache.get(key);
  if (hit) return hit;
  const ship = (t) => legState(leg, t).r;
  const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const to = (id) => (id === 'sun' ? (t) => vlen(ship(t)) : (t) => vlen(vsub(ship(t), getStateUncached(id, t).r)));
  const out = [];
  try {
    // ---- The dates at which the ship's place is taken, once for all the worlds.
    //
    // 241 even dates to begin with. Then more where the path needs them: the date at which the ship is nearest the
    // Sun between two dates (it was falling at the first and climbing at the second), and dates between any two at
    // which its distance from the Sun differs by more than a quarter. So a dive at the Sun, and a quick crossing of
    // the inner worlds' orbits, are looked at closely however long the whole trip is. (Even dates alone are 91 days
    // apart on a 60-year coast: a fall to the Sun and back between two of them left no trace.)
    const take = (t) => {
      const s = legState(leg, t);
      const d = vlen(s.r);
      let rate = Array.isArray(s.v) ? dot(s.r, s.v) : NaN;
      if (!Number.isFinite(rate)) { const e = (t1 - t0) * 1e-7, fwd = t + e <= t1; rate = (fwd ? 1 : -1) * (vlen(ship(fwd ? t + e : t - e)) - d); }
      return { t, p: s.r, v: Array.isArray(s.v) && s.v.every(Number.isFinite) ? s.v : null, d, rate, apse: false };
    };
    const pts = evenDates(t0, t1, PASS_SAMPLES).map(take);
    // (the worlds are looked at at the even dates, as before, and more finely only where the path crosses their
    // distance from the Sun: see below. The dates added here serve the Sun, and say where those crossings are.)
    const even = pts.slice();
    const gap = (t1 - t0) * 1e-7;
    for (let k = 0; k < pts.length - 1 && pts.length < PASS_MOST;) {
      const a = pts[k], b = pts[k + 1];
      let mid = null;
      if (b.t - a.t > gap) {
        if (a.rate < 0 && b.rate > 0 && !a.apse && !b.apse) { mid = take(lowest((t) => vlen(ship(t)), a.t, b.t).t); mid.apse = true; }
        else if (Math.abs(b.d - a.d) > 0.25 * Math.min(a.d, b.d)) mid = take((a.t + b.t) / 2);
      }
      if (mid && mid.t - a.t > gap / 4 && b.t - mid.t > gap / 4) pts.splice(k + 1, 0, mid); else k++;
    }
    const N = pts.length - 1;
    const ts = pts.map((x) => x.t), ps = pts.map((x) => x.p);
    // how near the Sun and how far from it the path goes, so that a world whose own distance from the Sun never falls
    // in that range is not looked at at all (most are not: a trip from Earth to Mars has no business with Neptune)
    let nearest = Infinity, farthest = 0, stride = 0;
    for (let k = 0; k <= N; k++) {
      if (pts[k].d < nearest) nearest = pts[k].d;
      if (pts[k].d > farthest) farthest = pts[k].d;
      if (k) stride = Math.max(stride, vlen(vsub(ps[k], ps[k - 1])));
    }
    /**
     * The distances from the Sun (at every date) or from a world (at the even dates), the dates themselves, and
     * which way each distance is going (null where the ship's speed is not known).
     */
    const coarse = (id) => {
      if (id === 'sun') return { ds: pts.map((x) => x.d), dates: ts, rates: pts.map((x) => x.rate) };
      const n = even.length, ds = new Array(n), rates = new Array(n);
      let known = true;
      for (let k = 0; k < n; k++) {
        const b = getStateUncached(id, even[k].t);
        const rel = vsub(even[k].p, b.r);
        ds[k] = vlen(rel);
        if (even[k].v && Array.isArray(b.v)) rates[k] = dot(rel, vsub(even[k].v, b.v)); else known = false;
      }
      return { ds, dates: even.map((x) => x.t), rates: known ? rates : null };
    };
    /** A world's least and greatest distance from the Sun during the leg, and the room to leave round that range. */
    const rangeOf = (b) => {
      let lo = Infinity, hi = 0, step = 0, last = null;
      for (let k = 0; k <= 8; k++) {
        const r = vlen(getStateUncached(b.id, t0 + ((t1 - t0) * k) / 8).r);
        if (r < lo) lo = r;
        if (r > hi) hi = r;
        if (last != null) step = Math.max(step, Math.abs(r - last));
        last = r;
      }
      // (room for what lies between the dates looked at, for the world's size, and for its moons)
      return { lo, hi, step, room: stride + step + kmToAu(b.radiusKm) + (moonsOf(b.id).length ? 0.3 : 0) };
    };
    const check = (b, f, ds, dates, rates = null) => {
      const R = kmToAu(b.radiusKm);
      if (!(R > 0) || f(t0) < 2 * R || f(t1) < 2 * R) return;
      const dip = dipBelow(f, ds, dates, R, rates);
      if (dip && !out.some((p) => p.id === b.id)) out.push({ id: b.id, jd: dip.t, distAu: dip.d });
    };
    /** Runs of n + 1 dates at which `near(k)` holds, each widened by one date either side: [first, last] indices. */
    const runs = (near, n) => {
      const list = [];
      for (let k = 0; k <= n; k++) {
        if (!near(k)) continue;
        let e = k;
        while (e < n && near(e + 1)) e++;
        list.push([Math.max(0, k - 1), Math.min(n, e + 1)]);
        k = e;
      }
      return list;
    };
    for (const b of allBodies()) {
      if (b.type === 'moon') continue;
      if (b.type !== 'star' && b.type !== 'planet' && b.type !== 'dwarf' && b.type != null && !local.has(b.id)) continue;
      const range = b.id === 'sun' ? null : rangeOf(b);
      if (range && (farthest < range.lo - range.room || nearest > range.hi + range.room)) continue;
      const f = to(b.id), { ds, dates: at, rates } = coarse(b.id);
      check(b, f, ds, at, rates);
      // A world goes round the Sun while the ship is on its way: where the path is at the world's own distance from
      // the Sun, and the dates there are further apart than a fortieth of the world's year, it is looked at that
      // finely. (On a trip of decades the dates far from the Sun are months apart, and Mercury's year is 88 days.)
      if (range) {
        const year = 2 * Math.PI * Math.sqrt((range.lo * range.lo * range.lo) / getMu('sun'));
        // (between two dates the ship's distance from the Sun lies between its values at them: the nearest point
        // to the Sun is itself one of the dates)
        const m = range.step + 4 * kmToAu(b.radiusKm);
        const crossing = (k) => k < N && Math.min(pts[k].d, pts[k + 1].d) < range.hi + m && Math.max(pts[k].d, pts[k + 1].d) > range.lo - m;
        for (let k = 0; k < N && year > 0; k++) {
          if (!crossing(k)) continue;
          let e = k;
          while (crossing(e + 1)) e++;
          let widest = 0;
          for (let q = k; q <= e; q++) widest = Math.max(widest, ts[q + 1] - ts[q]);
          if (widest > year / 40) {
            const dates = evenDates(ts[k], ts[e + 1], Math.min(1500, Math.max(8, Math.ceil((ts[e + 1] - ts[k]) / (year / 40)))));
            check(b, f, dates.map(f), dates);
          }
          k = e;
        }
      }
      // its moons, wherever the path comes near enough to them (looked at more finely there: a moon goes round in days)
      for (const mid of moonsOf(b.id)) {
        const m = getBody(mid);
        if (!m?.radiusKm) continue;
        const rel = vlen(vsub(getStateUncached(mid, t0).r, getStateUncached(b.id, t0).r));
        const limit = 1.5 * rel + 3 * kmToAu(m.radiusKm);
        const period = 2 * Math.PI * Math.sqrt((rel * rel * rel) / getMu(b.id));
        const fm = to(mid);
        for (const [i, j] of runs((k) => ds[k] < limit, ds.length - 1)) {
          const dates = evenDates(at[i], at[j], Math.min(1500, Math.max(40, Math.ceil((at[j] - at[i]) / (period / 40)))));
          check(m, fm, dates.map(fm), dates);
        }
      }
    }
  } catch { /* a path that cannot be evaluated has nothing to say here */ }
  out.sort((p, q) => p.jd - q.jd);
  passCache.set(key, out);
  if (passCache.size > PASS_KEPT) passCache.delete(passCache.keys().next().value);
  return out;
}

/** The paths waiting for a look in a quiet moment (see legPassesThroughLater): key -> [leg, ctx]. */
const later = new Map();
let laterTimer = null;
/**
 * Have a leg's path looked at in a quiet moment, so that the answer is there when the leg is shown: one look at a
 * time, with a pause after each, and those who show trips are told only when something was found. (Looked at only
 * when a ship was clicked, the warning came a moment after the panel and pushed the notes box under it down.)
 */
export function legPassesThroughLater(leg, ctx = null) {
  const path = pathOf(leg, ctx);
  if (!path || passCache.has(path.key) || looking.has(path.key) || later.has(path.key)) return;
  later.set(path.key, [leg, ctx]);
  const next = () => {
    laterTimer = null;
    const first = later.entries().next().value;
    if (!first) return;
    later.delete(first[0]);
    let found = [];
    try { found = legPassesThrough(first[1][0], first[1][1]); } catch { /* nothing to say */ }
    if (found.length) announceTrajectoryUpdate();
    if (later.size) laterTimer = setTimeout(next, 30);
  };
  laterTimer ??= setTimeout(next, 250);
}

/**
 * Peak speed (AU/day) along a maneuver solution: the solver's value, or the maximum over its integration samples / 128
 * evenly spaced states (intercept solutions do not report one). Cached on the solution object.
 */
export function solutionPeakSpeed(sol) {
  if (!sol) return NaN;
  if (Number.isFinite(sol.peakSpeed)) return sol.peakSpeed;
  if (sol._peak == null) {
    let peak = 0;
    if (sol.samples?.length) for (const s of sol.samples) peak = Math.max(peak, vlen(s.v));
    else for (let k = 0; k <= 128; k++) peak = Math.max(peak, vlen(sol.stateAt(sol.arriveJd - sol.T + (sol.T * k) / 128).v));
    sol._peak = peak;
  }
  return sol._peak;
}

/**
 * Summary of a constant-thrust (torch) leg, or null.
 * @returns {null|{mode:string, accelG:number, departJd:number, arriveJd:number, T:number, flipJd:number|null,
 *   peakSpeed:number, deltaV:number, closingSpeed:number|null, status:'pending'|'refined'|'approximate'|'none',
 *   failed:boolean, sol:Object|null}}
 */
export function thrustSummary(leg) {
  if (leg?.profile !== 'thrust') return null;
  const sol = legSolution(leg);
  const accelG = auDay2ToMS2(leg.thrust?.a ?? NaN) / G0_M_S2;
  if (!sol) return { mode: leg.mode, accelG, failed: true, status: 'none', sol: null };
  const flipJd = leg.mode === 'intercept' ? null : sol.flipJd ?? null;
  let closing = null;
  if (leg.mode === 'intercept') {
    if (Number.isFinite(sol.closingSpeed)) closing = sol.closingSpeed;
    else { const s = sol.stateAt(sol.arriveJd), t = leg.targetFn(sol.arriveJd); closing = vlen(vsub(s.v, t.v)); }
  }
  // a leg cut short by a course change burned only until the cut
  const flownT = leg.cut ? Math.max(0, Math.min(sol.T, leg.tEnd - leg.t0)) : sol.T;
  return {
    mode: leg.mode, accelG, departJd: leg.t0, arriveJd: sol.arriveJd, T: sol.T, flipJd, peakSpeed: solutionPeakSpeed(sol),
    deltaV: (leg.thrust.a ?? 0) * flownT, plannedDeltaV: sol.deltaV, closingSpeed: closing, status: thrustStatus(leg),
    failed: false, sol, refineFailure: legThrustRefined(leg)?.refineFailure ?? null, workLimit: !!legThrustRefined(leg)?.workLimit,
  };
}

/**
 * Gravity-audit summary of a brachistochrone leg, or { status: 'pending' }.
 * status: 'ok' (maxRatio <= 1.1) | 'marginal' (<= 1.5) | 'fail'.
 */
export function auditSummary(leg) {
  if (leg?.profile !== 'brachistochrone' || !leg.auditKey) return null;
  const r = legAudit(leg);
  if (!r) return { status: 'pending' };
  if (!r.ok) return { status: 'error', error: r.error };
  return auditFromResult(r);
}

/** Classify a raw brachistochroneGravityAudit result (with aProfile). */
export function auditFromResult(r) {
  const status = r.maxRatio <= AUDIT_OK ? 'ok' : r.maxRatio <= AUDIT_MARGINAL ? 'marginal' : 'fail';
  return {
    status, maxRatio: r.maxRatio, peakG: auDay2ToMS2(r.peakRequired) / G0_M_S2, profileG: auDay2ToMS2(r.aProfile) / G0_M_S2,
    dvEngine: r.deltaVEngine, dvIdeal: r.deltaVIdeal, lossPct: r.gravityLossFraction * 100, worstJd: r.worstJd,
  };
}

/**
 * Patched-conic analysis of every flyby (zero-dwell intermediate stop between two ballistic legs) on a route.
 * @returns {{stopIndex:number, jd:number, ref:string|null, bodyId:string|null, pending:boolean, fb?:Object,
 *   mismatchAuDay?:number, verdict:{level:'ok'|'warn'|'err'|'info', text:string}, dv:number}[]}
 */
export function routeFlybys(obj, ctx) {
  const m = obj?.motion;
  if (m?.kind !== 'route') return [];
  const out = [];
  for (let i = 1; i < m.stops.length - 1; i++) {
    if (!isFlybyStop(m.stops, i)) continue;
    if (legSpec(m, i - 1).profile !== 'ballistic' || legSpec(m, i).profile !== 'ballistic') continue;
    const stop = m.stops[i];
    const jd = stop.arriveJd;
    const legIn = legData(obj, i - 1, ctx), legOut = legData(obj, i, ctx);
    if (!legIn.ballistic || !legOut.ballistic) {
      out.push({ stopIndex: i, jd, ref: stop.ref, bodyId: null, pending: false, dv: NaN, verdict: { level: 'err', text: 'No ballistic solution on an adjacent leg' } });
      continue;
    }
    const nbIn = legNbody(legIn), nbOut = legNbody(legOut);
    const vIn = nbIn?.ok ? nbIn.vEnd : legIn.ballistic.v2;
    const vOut = nbOut?.ok ? nbOut.v0 : legOut.ballistic.v1;
    const pending = !nbIn || !nbOut;
    const planet = perturberIdFor(stop.ref, (id) => objectOf(id, ctx));
    if (!planet) {
      const dv = vlen(vsub(vOut, vIn));
      out.push({ stopIndex: i, jd, ref: stop.ref, bodyId: null, pending, mismatchAuDay: dv, dv,
        verdict: { level: 'info', text: `No gravity assist modelled here: Δv ≈ ${auDayToKmS(dv).toFixed(2)} km/s to change course` } });
      continue;
    }
    const pb = getBody(planet);
    const fb = flybyAnalysis(vIn, vOut, getState(planet, jd).v, getMu(planet), kmToAu(pb.radiusKm));
    let verdict, dv = 0;
    if (fb.turnTooSharp) verdict = { level: 'err', text: 'Turn too sharp: periapsis below the surface' };
    else if (fb.feasibleUnpowered) verdict = { level: 'ok', text: 'Unpowered gravity assist feasible' };
    else { dv = fb.poweredDeltaVAuDay; verdict = { level: 'warn', text: `Needs powered flyby: Δv ≈ ${auDayToKmS(dv).toFixed(2)} km/s` }; }
    out.push({ stopIndex: i, jd, ref: stop.ref, bodyId: planet, pending, fb, dv, verdict, soiAu: getPerturber(planet)?.soiAu });
  }
  return out;
}

/**
 * Whole-route delta-v totals for routes with ballistic or torch legs: ballistic burns, constant-thrust Δv (a × burn
 * time, only up to a course change for cut legs) and powered-flyby Δv. Brachistochrone and linear legs are not
 * counted (they have their own per-leg figures).
 * @returns {{total:number, legs:number, flybys:number, pending:boolean}|null}
 */
export function routeDeltaV(obj, ctx) {
  const m = obj?.motion;
  if (m?.kind !== 'route' || m.stops.length < 2) return null;
  let legs = 0, pending = false, counted = 0;
  for (let i = 0; i < m.stops.length - 1; i++) {
    if (m.stops[i].departJd == null || m.stops[i + 1].arriveJd == null) continue;
    const prof = legSpec(m, i).profile;
    if (prof === 'ballistic') {
      const s = ballisticSummary(legData(obj, i, ctx), ctx);
      if (!s) continue;
      legs += s.totalDv;
      counted++;
      if (s.status === 'pending') pending = true;
    } else if (prof === 'thrust') {
      const t = thrustSummary(legData(obj, i, ctx));
      if (!t || t.failed) continue;
      legs += t.deltaV;
      counted++;
      if (t.status === 'pending') pending = true;
    }
  }
  if (!counted) return null;
  let flybys = 0;
  for (const f of routeFlybys(obj, ctx)) { if (Number.isFinite(f.dv)) flybys += f.dv; if (f.pending) pending = true; }
  return { total: legs + flybys, legs, flybys, pending };
}
