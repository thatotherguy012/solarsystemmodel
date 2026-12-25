// Automatic route milestones, derived from every custom object's route and its computed leg physics:
// departures, arrivals, flips (turnover of constant-thrust legs), flybys, close planetary approaches (inside two
// sphere-of-influence radii), impacts, course changes and engine cuts (v3 command mode: torch legs flip at their
// computed flip time, intercepts arrive at a closing speed, waypoints record course changes, drift = engines off).
// Milestones are derived data: they are recomputed (debounced) whenever the
// scenario or a background N-body result changes and are never saved to the scenario.
import { AU_KM, auDayToKmS, auDay2ToMS2, G0_M_S2 } from '../astro/constants.js';
import { vlen, vsub } from '../astro/vec3.js';
import { store } from './store.js';
import { onTrajectoryUpdate } from './trajectory.js';
import { legData, legSpec, legArrival, nameOf, nameOfStop, positionOf, isWaypoint, isHold, terminalDrift, driftResult, derivedContext, isSetAside, atPlace } from './custom.js';
import { ballisticSummary, routeFlybys, thrustSummary } from './legPhysics.js';
import { getBody, getPerturbers } from './ephemeris.js';
import { computeTrips } from './trips.js';
import { staysOf, groupsOf, isFleet } from './fleets.js';

/** Milestone kinds with display labels (order = typical order along a leg). */
export const MILESTONE_KINDS = {
  depart: 'Departure',
  flip: 'Flip (turnover)',
  approach: 'Close approach',
  impact: 'Impact',
  flyby: 'Flyby',
  course: 'Course change',
  engines: 'Engines off',
  arrive: 'Arrival',
  join: 'Joins a fleet',
  leave: 'Leaves its fleet',
};

/** Samples per leg when searching straight / thrust legs for planetary approaches (refined afterwards). */
const APPROACH_SAMPLES = 240;
const DEBOUNCE_MS = 250;

/**
 * @typedef {Object} Milestone
 * @property {string} id       stable id (object id, kind, leg index, extra)
 * @property {number} jd
 * @property {keyof MILESTONE_KINDS} kind
 * @property {string} objId
 * @property {string} objName
 * @property {string} color    the object's colour
 * @property {string} title    e.g. "Ardent departs Earth"
 * @property {string} detail   one-line detail ("for Mars · brachistochrone 0.30 g · 4.62 d")
 * @property {number} leg      leg index (0-based)
 * @property {string|null} [bodyId] body involved (approaches, impacts, flybys)
 */

const kms = (auDay) => {
  const v = auDayToKmS(auDay);
  return `${v >= 100 ? Math.round(v).toLocaleString('en-US') : v.toFixed(v >= 10 ? 1 : 2)} km/s`;
};
const gOf = (aAuDay2) => auDay2ToMS2(aAuDay2) / G0_M_S2;
const fmtGShort = (g) => (g >= 0.01 ? `${g.toFixed(2)} g` : `${g.toPrecision(2)} g`);
const days = (d) => (d < 1 ? `${(d * 24).toFixed(1)} h` : d < 100 ? `${d.toFixed(2)} d` : `${Math.round(d)} d`);
function dist(au) {
  const km = au * AU_KM;
  if (km < 1e6) return `${Math.round(km).toLocaleString('en-US')} km`;
  return `${(km / 1e6).toFixed(km < 1e7 ? 2 : 1)} M km`;
}

/** Display name of a route stop (body / object name, course change, start, or the fixed point's coordinates). */
export function stopName(stop, ctx) {
  if (!stop) return '?';
  if (stop.ref) return nameOf(stop.ref, ctx);
  if (stop.was) return nameOfStop(stop, ctx); // "where Gateway Station was": the place of something deleted since
  if (isWaypoint(stop)) return 'the course-change point';
  if (isHold(stop)) return nameOfStop(stop, ctx);
  const f = (x) => (Number(x) || 0).toFixed(2);
  return `waypoint (${f(stop.x)}, ${f(stop.y)}, ${f(stop.z)} AU)`;
}

/**
 * Time of the flip of a constant-thrust leg: an explicit `flipJd` when the leg model provides one (torch rendezvous
 * legs: the solution's flip), else the midpoint of a brachistochrone leg. Torch intercepts never flip.
 */
export function legFlipJd(leg) {
  if (Number.isFinite(leg?.flipJd)) return leg.flipJd;
  if (leg?.profile === 'thrust') { const t = thrustSummary(leg); return t && !t.failed && Number.isFinite(t.flipJd) ? t.flipJd : null; }
  if (leg?.profile === 'brachistochrone' && leg.T > 0) return leg.t0 + leg.T / 2;
  return null;
}

// ------------------------------------------------------------------ close approaches on non-ballistic legs

/** leg data object -> approaches (leg data objects are replaced whenever the leg changes, so this never goes stale) */
const approachCache = new WeakMap();

/**
 * Closest approach of a leg to every planet system that is not one of its endpoints, by sampling the object's own
 * position along the leg and refining the minimum with a golden-section search. Works for any leg profile.
 * Uses a private evaluation context so the shared position memo of the app is not churned.
 * @returns {{id:string, jd:number, distAu:number, soiAu:number, radiusAu:number}[]}
 */
function sampledApproaches(obj, leg, ctx, tEnd = leg.t1) {
  const hit = approachCache.get(leg);
  if (hit && hit.tEnd === tEnd) return hit.list;
  const pctx = derivedContext(ctx);
  const exclude = new Set(leg.endpointIds || []);
  const planets = getPerturbers().filter((p) => !exclude.has(p.id));
  const t0 = leg.t0, t1 = tEnd;
  const pos = (t) => positionOf(obj.id, Math.min(t1, Math.max(t0, t)), pctx) ?? [0, 0, 0];
  const n = APPROACH_SAMPLES;
  const ts = [], ps = [];
  for (let k = 0; k <= n; k++) { const t = t0 + ((t1 - t0) * k) / n; ts.push(t); ps.push(pos(t)); }
  const out = [];
  for (const p of planets) {
    let kMin = 0, dMin = Infinity;
    for (let k = 0; k <= n; k++) {
      const d = vlen(vsub(ps[k], p.state(ts[k]).r));
      if (d < dMin) { dMin = d; kMin = k; }
    }
    // golden-section refinement around the coarse minimum
    let a = ts[Math.max(0, kMin - 1)], b = ts[Math.min(n, kMin + 1)];
    const f = (t) => vlen(vsub(pos(t), p.state(t).r));
    const g = (Math.sqrt(5) - 1) / 2;
    let c = b - g * (b - a), d = a + g * (b - a), fc = f(c), fd = f(d);
    for (let it = 0; it < 40 && b - a > 1e-7; it++) {
      if (fc < fd) { b = d; d = c; fd = fc; c = b - g * (b - a); fc = f(c); }
      else { a = c; c = d; fc = fd; d = a + g * (b - a); fd = f(d); }
    }
    const tm = fc < fd ? c : d, dm = Math.min(fc, fd);
    if (dm < dMin) { dMin = dm; out.push({ id: p.id, jd: tm, distAu: dm, soiAu: p.soiAu, radiusAu: p.radiusAu }); }
    else out.push({ id: p.id, jd: ts[kMin], distAu: dMin, soiAu: p.soiAu, radiusAu: p.radiusAu });
  }
  out.sort((x, y) => x.distAu - y.distAu);
  approachCache.set(leg, { tEnd, list: out });
  return out;
}

// ------------------------------------------------------------------ derivation

/**
 * Derive the milestones of every custom object with a route.
 * @param {Object[]} objects custom objects
 * @param {import('./custom.js').CustomContext} ctx
 * @param {(id:string, jd:number) => string} [colorOf] an object's colour on a date (default: its own)
 * @returns {Milestone[]} sorted by date
 */
export function computeMilestones(objects, ctx, colorOf = null) {
  const out = [];
  for (const o of objects) {
    const m = o.motion;
    if (!isSetAside(o.id, ctx)) for (const b of staysOf(o)) {
      const base = { objId: o.id, objName: o.name, color: o.color || '#ff8800', leg: b.stop ?? 0, bodyId: null, detail: '' }, fleet = nameOf(b.fleet, ctx), own = isFleet(o);
      if (Number.isFinite(b.from)) out.push({ ...base, id: `${o.id}:join:${b.stop}`, kind: 'join', jd: b.from, title: own ? `${o.name} is attached to ${fleet}` : `${o.name} joins ${fleet}` });
      if (Number.isFinite(b.until)) out.push({ ...base, id: `${o.id}:leave:${b.stop}`, kind: 'leave', jd: b.until, title: own ? `${o.name} is detached from ${fleet}` : `${o.name} leaves ${fleet}` });
    }
    if (m?.kind !== 'route' || !Array.isArray(m.stops) || m.stops.length < 2) continue;
    if (isSetAside(o.id, ctx)) continue; // (no trip is worked out for an object that is set aside, so there is nothing to mark)
    try {
      routeMilestones(o, ctx, out);
    } catch (err) {
      // a broken route must never take the timeline down
      if (import.meta.env?.DEV) console.warn('milestones:', o.name, err);
    }
  }
  if (colorOf) for (const x of out) x.color = colorOf(x.objId, x.jd) ?? x.color;
  out.sort((a, b) => a.jd - b.jd || a.objName.localeCompare(b.objName));
  return out;
}

function routeMilestones(o, ctx, out) {
  const m = o.motion;
  const base = { objId: o.id, objName: o.name, color: o.color || '#ff8800' };
  const push = (kind, leg, jd, title, detail, extra = {}) => {
    if (!Number.isFinite(jd)) return;
    out.push({ ...base, id: `${o.id}:${kind}:${leg}${extra.bodyId ? `:${extra.bodyId}` : ''}`, kind, leg, jd, title, detail, bodyId: null, ...extra });
  };
  const flybys = new Map(routeFlybys(o, ctx).map((f) => [f.stopIndex, f]));
  const n = m.stops.length;
  for (let i = 0; i < n - 1; i++) {
    const A = m.stops[i], B = m.stops[i + 1];
    if (A.departJd == null || B.arriveJd == null || !(B.arriveJd > A.departJd)) continue;
    const leg = legData(o, i, ctx, 0);
    // (the rest of the trip its fleet was on when it left it: only what happens from then on is its own)
    const mine = leg.tStart ?? -Infinity, along = leg.tStart != null;
    const from = stopName(along ? leg.fromStop : A, ctx), to = stopName(leg.toStop, ctx); // a cut leg keeps its original destination
    const ts = leg.profile === 'thrust' ? thrustSummary(leg) : null;
    const tArr = leg.cut ? leg.tEnd : ts && !ts.failed ? ts.arriveJd : leg.t1; // when the leg actually ends
    const T = tArr - leg.t0;
    const prof = leg.profile === 'brachistochrone' && leg.accel > 0 ? `brachistochrone ${fmtGShort(gOf(leg.accel))}`
      : ts && !ts.failed ? `torch ${fmtGShort(ts.accelG)}${leg.mode === 'intercept' ? ' intercept' : ''}`
        : leg.fallback ? 'linear (no solution)' : leg.profile === 'drift' ? 'engines off' : leg.mode === 'intercept' ? `${leg.profile} intercept` : leg.profile;

    const sum = leg.profile === 'ballistic' && leg.ballistic ? ballisticSummary(leg, ctx) : null;
    // departures (not after a course change or into a drift: those have their own milestones)
    // (a stay with a ship that was deleted since is kept as two points with a straight line between: no milestones of its own)
    const stay = !!A.was && !!B.was && isWaypoint(A) && isWaypoint(B) && leg.profile === 'linear';
    if (!along && !leg.depFlyby && (!isWaypoint(A) || A.was) && leg.profile !== 'drift' && !stay) {
      push('depart', i, leg.t0, `${o.name} departs ${from}`,
        `for ${to} · ${prof} · ${days(leg.cut ? leg.t1 - leg.t0 : T)} · ${dist(leg.D)}${sum ? ` · v∞ ${kms(sum.vinfDep)}, burn ${kms(sum.dep.dv)}` : ''}`, { bodyId: A.ref ?? null });
    }

    const flip = legFlipJd(leg);
    if (flip != null && flip < tArr && flip >= mine) {
      const peak = ts && !ts.failed ? ts.peakSpeed : leg.vPeak;
      const arrive = ts && !ts.failed ? ts.arriveJd : leg.t1;
      push('flip', i, flip, `${o.name} flips (turnover)`, `${from} → ${to} · peak ${kms(peak)} · then decelerates for ${days(arrive - flip)}`);
    }

    // close approaches and impacts: the N-body result for ballistic legs, sampled geometry for everything else
    let approaches = [], impacts = [];
    if (sum && !leg.cut) {
      if (sum.status === 'nbody') {
        approaches = sum.closest.filter((c) => c.close).map((c) => ({ ...c, radiusAu: (getBody(c.id)?.radiusKm ?? 0) / AU_KM }));
        impacts = sum.impacts.map((x) => ({ ...x, radiusAu: (getBody(x.id)?.radiusKm ?? 0) / AU_KM }));
      } else if (sum.status === 'failed') {
        const sa = sampledApproaches(o, leg, ctx, tArr);
        approaches = sa.filter((c) => c.distAu < 2 * c.soiAu && c.distAu >= c.radiusAu);
        impacts = sa.filter((c) => c.distAu < c.radiusAu);
      }
    } else if (T > 0) {
      const sa = sampledApproaches(o, leg, ctx, tArr);
      approaches = sa.filter((c) => c.distAu < 2 * c.soiAu && c.distAu >= c.radiusAu);
      impacts = sa.filter((c) => c.distAu < c.radiusAu);
    }
    if (along) { approaches = approaches.filter((c) => c.jd >= mine); impacts = impacts.filter((c) => c.jd >= mine); }
    const impacted = new Set(impacts.map((x) => x.id));
    for (const c of approaches) {
      if (impacted.has(c.id)) continue;
      push('approach', i, c.jd, `${o.name} passes ${nameOf(c.id, ctx)}`,
        `${dist(c.distAu)} from the centre (altitude ${dist(c.distAu - c.radiusAu)}) · inside 2 SOI radii · ${from} → ${to}`, { bodyId: c.id });
    }
    for (const x of impacts) {
      push('impact', i, x.jd, `${o.name} IMPACTS ${nameOf(x.id, ctx)}`, `the path enters the planet (${from} → ${to}); change the route`, { bodyId: x.id });
    }

    // end of the leg: course change / engine cut at a waypoint, flyby, or arrival
    if (stay) { /* nothing happens at the end of a stay */ } else if (isWaypoint(B) && !B.was) {
      const speed = kms(Math.hypot(+B.vx || 0, +B.vy || 0, +B.vz || 0));
      const enginesOff = i + 1 === n - 1 || legSpec(m, i + 1).profile === 'drift';
      if (enginesOff) {
        push('engines', i, B.arriveJd, `${o.name} cuts its engines`, `drifting at ${speed}${leg.cut ? ` · was bound for ${to}` : ''}`);
      } else if (leg.profile !== 'drift' || leg.cut) {
        const next = stopName((m.stops[i + 2]?.aborted ?? m.stops[i + 2]), ctx);
        push('course', i, B.arriveJd, `${o.name} changes course`, `${leg.cut ? `was bound for ${to}, ` : ''}now for ${next} · ${speed} at the change`);
      } else {
        const next = stopName((m.stops[i + 2]?.aborted ?? m.stops[i + 2]), ctx);
        push('course', i, B.arriveJd, `${o.name} fires its engines`, `after drifting since ${days(B.arriveJd - leg.t0)} · now for ${next}`);
      }
    } else if (leg.arrFlyby) {
      const fb = flybys.get(i + 1);
      const detail = fb ? `${fb.verdict.text}${fb.fb ? ` · v∞ ${kms(fb.fb.vInfInAuDay)}` : ''}` : `zero-dwell waypoint · ${from} → ${stopName(m.stops[i + 2], ctx)}`;
      push('flyby', i, tArr, `${o.name} ${leg.mode === 'intercept' ? 'intercepts' : 'flies by'} ${to}`, detail, { bodyId: B.ref ?? null });
    } else if (leg.mode === 'intercept') {
      const closing = ts && !ts.failed ? ts.closingSpeed : sum ? sum.vinfArr : NaN;
      push('arrive', i, tArr, `${o.name} intercepts ${to}`, `from ${from} after ${days(T)} · closing speed ${kms(closing)}`, { bodyId: B.ref ?? null });
    } else {
      const dv = leg.profile === 'brachistochrone' ? ` · Δv ${kms(leg.dv)}` : ts && !ts.failed ? ` · Δv ${kms(ts.deltaV)}` : sum ? ` · v∞ ${kms(sum.vinfArr)}, capture ${kms(sum.arr.dv)}` : '';
      push('arrive', i, tArr, `${o.name} arrives ${atPlace(to)}`, `from ${from} after ${days(T)}${dv}`, { bodyId: B.ref ?? null });
    }
  }
  // engines off at the end of the route: impacts found by the N-body drift
  const drift = terminalDrift(o, ctx);
  if (drift) {
    const res = driftResult(drift);
    for (const x of res?.impacts ?? []) {
      push('impact', n - 1, x.jd, `${o.name} IMPACTS ${nameOf(x.id, ctx)}`, 'while drifting with the engines off', { bodyId: x.id });
    }
  }
}

// ------------------------------------------------------------------ live service (debounced, store-driven)

let current = [];
/** the trips that go with `current` (src/sim/trips.js), worked out when they are first asked for */
let trips = null;
let version = 0;
let started = false;
let timer = null;
const listeners = new Set();

function recompute() {
  timer = null;
  const s = store.get();
  const groups = groupsOf(s);
  current = computeMilestones(s.objects, s.ctx, (id, jd) => groups.at(jd).colorOf(id));
  trips = null;
  version++;
  for (const fn of listeners) {
    try { fn(current); } catch (err) { console.error(err); }
  }
}

function schedule() {
  clearTimeout(timer);
  timer = setTimeout(recompute, DEBOUNCE_MS);
}

/**
 * Start keeping the milestone list up to date (idempotent): recomputes on scenario changes and when background
 * N-body results arrive, debounced.
 */
export function startMilestones() {
  if (started) return;
  started = true;
  store.subscribe((_s, changed) => { if (changed.includes('objects') || changed.includes('ctx') || changed.includes('factions')) schedule(); });
  onTrajectoryUpdate(schedule);
  recompute();
}

/** The current milestone list (sorted by date). */
export function getMilestones() {
  if (!started) startMilestones();
  return current;
}

/** The trips of the current routes, as of the same moment as the milestones (src/sim/trips.js). */
export function getTrips() {
  const list = getMilestones(), s = store.get();
  trips ??= computeTrips(s.objects, s.ctx, list);
  return trips;
}

/** Increments whenever the list is recomputed. */
export const milestonesVersion = () => version;

/** Subscribe to recomputations. Returns an unsubscribe function. */
export function onMilestonesChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Milestones with jd in [jd0, jd1], optionally limited to a set of object ids. */
export function milestonesBetween(jd0, jd1, objIds = null) {
  const set = objIds ? new Set(objIds) : null;
  return getMilestones().filter((x) => x.jd >= jd0 && x.jd <= jd1 && (!set || set.has(x.objId)));
}
