// What depends on one of the user's objects, and what becomes of it when that object is deleted.
//
// THE RULE: deleting a thing removes only that thing. Everything else stays where it was and goes where it was going.
//
//   placed at it (docked, on its surface)   takes over its place and motion, as a thing on its own: a ship docked at
//                                           a station in orbit round Earth stays on that orbit
//   circling it at a fixed distance         the same; the distance between the two is not kept (only a fixed point in
//                                           space can carry it)
//   a trip that starts from it, stops at    keeps its dates and uses the place where the deleted thing would have been:
//   it or ends at it                        the stop keeps the deleted thing's own motion (a "hold" stop, which may
//                                           now stand anywhere in a route, with `was` = the deleted thing's name)
//   ... and the deleted thing was itself    the stop becomes a snapshot of its position and speed at that moment (a
//   travelling                              waypoint stop with `was`); a ship that had joined it coasts on from there,
//                                           one that flew through it drifts on with its own speed as before, and a
//                                           stay with it becomes two snapshots, at arrival and at departure
//
// Afterwards nothing refers to the deleted object. Every rewrite is symbolic where it can be (the deleted thing's
// motion is written in its place), so it is exact at all times; only a deleted traveller needs numbers.
import { elementsToState } from '../astro/kepler.js';
import {
  isHold, legData, legArrival, legSpec, positionOf, velocityOf, stopStateOf, isSetAside, orbitMotionElements,
  nameOf, routePhase, DRIVE_TYPES,
} from './custom.js';
import { computeTrajectoryNow } from './trajectory.js';

const clone = (x) => structuredClone(x);
const isPlaced = (m) => m?.kind === 'orbit' || m?.kind === 'colocated';
const finite3 = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);

/** Does this stop stand at object `id` (as its place, or as the parent of the motion a hold keeps)? */
function stopAt(s, id) {
  return !!s && (s.ref === id || (isHold(s) && isPlaced(s.motion) && s.motion.parent === id));
}

/**
 * How one object refers to another.
 * @typedef {{how:'placed'|'circles'|'starts'|'stops'|'ends'|'was-bound', stop?:number}} Link
 */

/**
 * The objects that refer to `id` directly, each with how. (Those that depend on it only through another object are
 * not listed: what they refer to stays.)
 * @returns {{obj:Object, links:Link[]}[]}
 */
export function dependantsOf(id, ctx) {
  const out = [];
  for (const o of ctx.byId.values()) {
    if (o.id === id) continue;
    const m = o.motion || {}, links = [];
    if (isPlaced(m) && m.parent === id) links.push({ how: m.kind === 'orbit' ? 'circles' : 'placed' });
    if (m.kind === 'route') {
      const n = (m.stops || []).length;
      (m.stops || []).forEach((s, i) => {
        if (stopAt(s, id)) links.push({ how: i === 0 ? 'starts' : i === n - 1 ? 'ends' : 'stops', stop: i });
        if (stopAt(s.aborted, id)) links.push({ how: 'was-bound', stop: i });
      });
    }
    if (links.length) out.push({ obj: o, links });
  }
  return out;
}

const KIND_WORD = { ship: 'a ship', fleet: 'a fleet', probe: 'a probe', station: 'a station', habitat: 'a habitat', base: 'a base', other: 'a thing' };

/** "the same orbit round Earth": where the deleted thing is, said of the thing that takes its place. */
function placeWords(X, ctx) {
  const m = X.motion || {};
  if (m.kind === 'orbit') return `on the same orbit round ${nameOf(m.parent, ctx)}`;
  if (m.kind === 'colocated') return `at ${nameOf(m.parent, ctx)}`;
  if (m.kind === 'lagrange') return `at the same balance point (${nameOf(m.primary, ctx)}–${nameOf(m.secondary, ctx)} ${m.point ?? ''})`.replace(' )', ')');
  if (m.kind === 'fixed') return 'at the same point in space';
  return 'where it was';
}

/**
 * What deleting `id` means for everything that depends on it, in plain sentences for the question before deleting.
 * @returns {{id:string, name:string, text:string}[]} one entry per dependant; empty when nothing depends on it
 */
export function describeDeletion(id, ctx, jd) {
  const X = ctx.byId.get(id);
  if (!X) return [];
  const travelling = X.motion?.kind === 'route';
  return dependantsOf(id, ctx).map(({ obj: o, links }) => {
    const own = `as ${KIND_WORD[o.type] ?? 'a thing'} on its own`;
    const parts = [];
    for (const l of links) {
      if (l.how === 'placed') {
        const what = DRIVE_TYPES.has(o.type) ? 'is docked at it' : 'is placed at it';
        parts.push(travelling ? `${what}: it will fly the course ${X.name} was on, ${own}`
          : `${what}: it will stay ${placeWords(X, ctx)}, ${own}`);
      } else if (l.how === 'circles') {
        parts.push(travelling ? `keeps a fixed distance from it: it will fly the course ${X.name} was on, ${own} (the distance between the two is not kept)`
          : `keeps a fixed distance from it: it will stay ${placeWords(X, ctx)}, ${own}${X.motion?.kind === 'fixed' ? '' : ' (the distance between the two is not kept)'}`);
      } else {
        const ph = o.motion?.kind === 'route' ? routePhase(o.motion, jd) : null;
        const onWay = l.how !== 'starts' && ph?.kind === 'transit' && ph.leg === l.stop - 1 ? ' and is on its way there now' : '';
        const fact = l.how === 'starts' ? 'has a trip that starts from it'
          : l.how === 'ends' ? `has a trip that ends at it${onWay}`
            : l.how === 'stops' ? `has a trip that stops at it${onWay}`
              : 'was heading for it before a change of course';
        const then = l.how === 'was-bound' ? 'the part of that trip already flown stays as it is'
          : !travelling ? `the trip keeps its dates and uses the place where ${X.name} would have been`
            : l.how === 'ends' ? `the trip keeps its dates and ends at the point where ${X.name} would have been then; from there it coasts on`
              : `the trip keeps its dates and uses the point where ${X.name} would have been then`;
        parts.push(`${fact}: ${then}`);
      }
    }
    return { id: o.id, name: o.name, text: `${parts.join('; ')}.` };
  });
}

// ---------------------------------------------------------------------------------------------- the rewrite

/** The motion of something that was placed at X, or kept a fixed distance from it, once X is gone. */
function inherit(m, X) {
  const xm = X.motion || {};
  if (m.kind === 'orbit' && xm.kind === 'fixed') {
    // a fixed distance from a fixed point is a fixed point: the one case where the gap can be kept
    const { el, mu } = orbitMotionElements(m);
    const off = elementsToState(el, mu, el.epoch).r;
    if (finite3(off)) return { ...clone(xm), x: (Number(xm.x) || 0) + off[0], y: (Number(xm.y) || 0) + off[1], z: (Number(xm.z) || 0) + off[2] };
  }
  return clone(xm);
}

/**
 * A stop that keeps the motion of a deleted thing as its place. `at` is where that place is at the stop's own date:
 * this version does not read it, but an older copy of the tool, which does not know such a stop as the end of a torch
 * trip, aims there instead of at the centre of the Sun.
 */
function keptPlace(s, motion, was, at = null) {
  const { ref: _r, kind: _k, motion: _m, ...keep } = s;
  return { ...keep, ref: null, kind: 'hold', motion, was: s.was ?? was, ...(finite3(at) ? { x: at[0], y: at[1], z: at[2] } : {}) };
}

/** Where the deleted thing X is at the date of stop s (null when it cannot be worked out). */
function placeAt(s, X, ctx, jd) {
  const t = s.arriveJd ?? s.departJd ?? jd;
  if (!Number.isFinite(t) || isSetAside(X.id, ctx)) return null;
  const p = positionOf(X.id, t, ctx);
  return finite3(p) ? p : null;
}

/** A stop with no place at all (the deleted thing could not be worked out, so there is nothing to keep): set aside. */
const lostPlace = (s, was) => keptPlace(s, { kind: 'colocated', parent: null }, was);

/** A snapshot stop: position and speed at one moment. */
function snapshotStop(s, st, arriveJd, departJd, was, extra = {}) {
  const { ref: _r, kind: _k, motion: _m, x: _x, y: _y, z: _z, vx: _vx, vy: _vy, vz: _vz, arriveJd: _a, departJd: _d, ...keep } = s;
  return { ...keep, ref: null, kind: 'waypoint', x: st.r[0], y: st.r[1], z: st.r[2], vx: st.v[0], vy: st.v[1], vz: st.v[2], arriveJd, departJd, was: s.was ?? was, ...extra };
}

/** Where stop `s` of object `o` is at time t, as long as the deleted traveller X is still there to be asked. */
function stateAtStop(s, o, X, ctx, t) {
  if (!Number.isFinite(t) || isSetAside(X.id, ctx)) return null;
  const st = s.ref === X.id ? { r: positionOf(X.id, t, ctx), v: velocityOf(X.id, t, ctx) } : stopStateOf(s, t, ctx, 0, o.id);
  return finite3(st?.r) && finite3(st?.v) ? { r: st.r.slice(), v: st.v.slice() } : null;
}

/** The leg that arrives at stop i, worked out in full (its refined arrival is what the ship really flies), or null. */
function arrivingLeg(o, i, ctx) {
  if (i < 1 || isSetAside(o.id, ctx)) return null;
  const A = o.motion.stops[i - 1], B = o.motion.stops[i];
  if (A.departJd == null || (B.aborted ?? B).arriveJd == null) return null;
  const leg = legData(o, i - 1, ctx);
  if (leg.thrustParams) computeTrajectoryNow('thrust', leg.thrustParams);
  return leg;
}

/**
 * Stop i of object o (or the planned destination of a cut leg) stood at the traveller X: what takes its place.
 * @returns {Object[]} one stop, or two for a stay (arrival and departure)
 */
function snapshots(s, i, o, X, ctx, jd, { planned = false } = {}) {
  const leg = arrivingLeg(o, i, ctx);
  const tArr = leg && legSpec(o.motion, i - 1).profile === 'thrust' && Number.isFinite(legArrival(leg)) ? legArrival(leg) : s.arriveJd;
  const tA = tArr ?? s.departJd ?? jd;
  const at = stateAtStop(s, o, X, ctx, tA);
  if (!at) return [lostPlace(s, X.name)];
  if (planned || s.arriveJd == null) return [snapshotStop(s, at, s.arriveJd == null ? null : tA, planned ? (s.departJd ?? null) : s.departJd, X.name)];
  if (s.departJd == null || !(s.departJd > tA)) return [snapshotStop(s, at, tA, s.departJd == null ? null : tA, X.name)];
  // a stay with the traveller: where it was on arrival, and where it would have been at departure
  const leaving = stateAtStop(s, o, X, ctx, s.departJd);
  if (!leaving) return [snapshotStop(s, at, tA, s.departJd, X.name)];
  const { leg: _l, aborted: _ab, flyby: _f, parkAltKm: _p, solved: _s, ...plain } = s;
  return [snapshotStop(s, at, tA, tA, X.name), snapshotStop(plain, leaving, s.departJd, s.departJd, X.name, { leg: { profile: 'linear' } })];
}

/** One stop rewritten: [stop] or [arrival, departure]. */
function rewriteStop(s, i, o, X, ctx, jd) {
  const travelling = X.motion?.kind === 'route';
  let out = s;
  if (stopAt(s.aborted, X.id)) {
    const planned = s.aborted;
    const now = !travelling ? (planned.ref === X.id ? keptPlace(planned, clone(X.motion), X.name, placeAt(planned, X, ctx, jd)) : { ...planned, motion: inherit(planned.motion, X), was: planned.was ?? X.name })
      : snapshots(planned, i, o, X, ctx, jd, { planned: true })[0];
    out = { ...out, aborted: now };
  }
  if (!stopAt(s, X.id)) return [out];
  if (!travelling) return [out.ref === X.id ? keptPlace(out, clone(X.motion), X.name, placeAt(out, X, ctx, jd)) : { ...out, motion: inherit(out.motion, X), was: out.was ?? X.name }];
  return snapshots(out, i, o, X, ctx, jd);
}

/** Object o as it is once X is deleted. */
function rewrite(o, X, ctx, jd) {
  const m = o.motion || {};
  if (isPlaced(m) && m.parent === X.id) return { ...o, motion: inherit(m, X) };
  if (m.kind === 'route' && Array.isArray(m.stops)) {
    const stops = [];
    m.stops.forEach((s, i) => stops.push(...rewriteStop(s, i, o, X, ctx, jd)));
    return { ...o, motion: { ...m, stops } };
  }
  return o;
}

/**
 * The story's objects once `id` is deleted, by the rule at the top of this file.
 * @param {string} id
 * @param {Object[]} objects the store's list
 * @param {import('./custom.js').CustomContext} ctx the context of that list (the deleted object is still in it)
 * @param {number} jd the date on screen (used only for a stop that has no date of its own)
 * @returns {{objects:Object[], changed:string[]}} the new list, and the ids of the objects that were rewritten
 */
export function withoutObject(id, objects, ctx, jd) {
  const X = ctx.byId.get(id);
  const rest = objects.filter((o) => o.id !== id);
  if (!X) return { objects: rest, changed: [] };
  const users = new Set(dependantsOf(id, ctx).map((d) => d.obj.id));
  const changed = [];
  const out = rest.map((o) => {
    if (!users.has(o.id)) return o;
    changed.push(o.id);
    return rewrite(o, X, ctx, jd);
  });
  return { objects: out, changed };
}
