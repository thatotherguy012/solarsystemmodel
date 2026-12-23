// Derived physics of route legs for display: hyperbolic excess speeds, parking-orbit / capture delta-v,
// closest planetary approaches and impacts (ballistic legs, from the N-body refinement), gravity audits
// (brachistochrone legs), constant-thrust maneuver summaries (thrust legs) and patched-conic flyby analysis at
// zero-dwell stops. All inputs in internal units (AU, days); outputs keep AU/day for speeds unless the name says
// otherwise.
import { AU_KM, G0_M_S2, kmToAu, auDayToKmS, auDay2ToMS2 } from '../astro/constants.js';
import { vsub, vlen } from '../astro/vec3.js';
import { parkingOrbitDeltaV, flybyAnalysis } from '../astro/nbody.js';
import { getBody, getMu, getState, getStateUncached, allBodies, moonsOf, isMuEstimated, perturberIdFor, getPerturber } from './ephemeris.js';
import { legData, legNbody, legAudit, legSpec, legSolution, legThrustRefined, thrustStatus, stopFrameBodyOf, isFlybyStop, isHold, legState } from './custom.js';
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
 * Gravity context of a route stop for departure/capture burns.
 * @returns {{bodyId:string|null, gm:number, radiusKm?:number, parkAltKm?:number, parkRadiusAu?:number,
 *   source?:'stop'|'object'|'default', gmEstimated?:boolean}}
 *   gm = 0 means "no parking orbit": the burn is a straight velocity match (Δv = v∞).
 */
export function stopGravity(stop, ctx) {
  const bodyId = stopFrameBodyOf(stop, ctx);
  if (!bodyId || bodyId === 'sun') return { bodyId, gm: 0 };
  const b = getBody(bodyId);
  let altKm, source;
  const own = isHold(stop) ? stop.motion : stop?.ref && !getBody(stop.ref) ? ctx.byId.get(stop.ref)?.motion : null;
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
export function endBurn(stop, vinf, ctx, flyby) {
  if (flyby) return { kind: 'flyby', dv: 0 };
  const g = stopGravity(stop, ctx);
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
  const dep = endBurn(leg.fromStop, vinfDep, ctx, leg.depFlyby);
  const arr = leg.cut ? { kind: 'cut', dv: 0 } : leg.mode === 'intercept' ? { kind: 'intercept', dv: 0 } : endBurn(leg.toStop, vinfArr, ctx, leg.arrFlyby);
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
const PASS_KEPT = 600;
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

/** Distances f(t) at n + 1 even dates from t0 to t1. */
function sampled(f, t0, t1, n) {
  const ds = new Array(n + 1);
  for (let k = 0; k <= n; k++) ds[k] = f(t0 + ((t1 - t0) * k) / n);
  return ds;
}

/** The deepest dip of f below R strictly between t0 and t1, or null. */
function dipBelow(f, ds, t0, t1, R) {
  const n = ds.length - 1, at = (k) => t0 + ((t1 - t0) * k) / n;
  let best = null;
  for (let k = 1; k < n; k++) {
    if (!(ds[k] <= ds[k - 1] && ds[k] <= ds[k + 1]) || (ds[k] === ds[k - 1] && ds[k] === ds[k + 1])) continue;
    const m = lowest(f, at(k - 1), at(k + 1));
    if (m.d < R && (!best || m.d < best.d)) best = m;
  }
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
  if (ctx) for (const st of [leg.fromStop, leg.toStop]) { try { const id = stopFrameBodyOf(st, ctx); if (id) local.add(id); } catch { /* no frame body */ } }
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
  const to = (id) => (id === 'sun' ? (t) => vlen(ship(t)) : (t) => vlen(vsub(ship(t), getStateUncached(id, t).r)));
  // The ship's place at each of the even dates, worked out once for all the worlds; and how near the Sun and how far
  // from it the path goes, so that a world whose own distance from the Sun never falls in that range is not looked
  // at at all (most are not: a trip from Earth to Mars has no business with Neptune).
  const N = PASS_SAMPLES;
  const ts = new Array(N + 1), ps = new Array(N + 1);
  let nearest = Infinity, farthest = 0, stride = 0;
  for (let k = 0; k <= N; k++) {
    ts[k] = t0 + ((t1 - t0) * k) / N;
    ps[k] = ship(ts[k]);
    const r = vlen(ps[k]);
    if (r < nearest) nearest = r;
    if (r > farthest) farthest = r;
    if (k) stride = Math.max(stride, vlen(vsub(ps[k], ps[k - 1])));
  }
  const coarse = (id) => { const ds = new Array(N + 1); for (let k = 0; k <= N; k++) ds[k] = id === 'sun' ? vlen(ps[k]) : vlen(vsub(ps[k], getStateUncached(id, ts[k]).r)); return ds; };
  const outOfReach = (b) => {
    if (b.id === 'sun') return false;
    let lo = Infinity, hi = 0, step = 0, last = null;
    for (let k = 0; k <= 8; k++) {
      const r = vlen(getStateUncached(b.id, t0 + ((t1 - t0) * k) / 8).r);
      if (r < lo) lo = r;
      if (r > hi) hi = r;
      if (last != null) step = Math.max(step, Math.abs(r - last));
      last = r;
    }
    // (room for what lies between the dates looked at, for the world's size, and for its moons)
    const room = stride + step + kmToAu(b.radiusKm) + (moonsOf(b.id).length ? 0.3 : 0);
    return farthest < lo - room || nearest > hi + room;
  };
  const out = [];
  const check = (b, f, ds, a, z) => {
    const R = kmToAu(b.radiusKm);
    if (!(R > 0) || f(t0) < 2 * R || f(t1) < 2 * R) return;
    const dip = dipBelow(f, ds, a, z, R);
    if (dip && !out.some((p) => p.id === b.id)) out.push({ id: b.id, jd: dip.t, distAu: dip.d });
  };
  try {
    for (const b of allBodies()) {
      if (b.type === 'moon') continue;
      if (b.type !== 'star' && b.type !== 'planet' && b.type !== 'dwarf' && b.type != null && !local.has(b.id)) continue;
      if (outOfReach(b)) continue;
      const f = to(b.id), ds = coarse(b.id);
      check(b, f, ds, t0, t1);
      // its moons, wherever the path comes near enough to them (looked at more finely there: a moon goes round in days)
      for (const mid of moonsOf(b.id)) {
        const m = getBody(mid);
        if (!m?.radiusKm) continue;
        const rel = vlen(vsub(getStateUncached(mid, t0).r, getStateUncached(b.id, t0).r));
        const limit = 1.5 * rel + 3 * kmToAu(m.radiusKm);
        const period = 2 * Math.PI * Math.sqrt((rel * rel * rel) / getMu(b.id));
        const fm = to(mid);
        for (let k = 0; k <= PASS_SAMPLES; k++) {
          if (!(ds[k] < limit)) continue;
          let e = k;
          while (e < PASS_SAMPLES && ds[e + 1] < limit) e++;
          const a = t0 + ((t1 - t0) * Math.max(0, k - 1)) / PASS_SAMPLES, z = t0 + ((t1 - t0) * Math.min(PASS_SAMPLES, e + 1)) / PASS_SAMPLES;
          const n = Math.min(1500, Math.max(40, Math.ceil((z - a) / (period / 40))));
          check(m, fm, sampled(fm, a, z, n), a, z);
          k = e;
        }
      }
    }
  } catch { /* a path that cannot be evaluated has nothing to say here */ }
  out.sort((p, q) => p.jd - q.jd);
  passCache.set(key, out);
  if (passCache.size > PASS_KEPT) passCache.delete(passCache.keys().next().value);
  return out;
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
    const planet = perturberIdFor(stop.ref, (id) => ctx.byId.get(id));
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
