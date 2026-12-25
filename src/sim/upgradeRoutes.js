// The user's routes, when worlds have been moved to their real places: which trips depend on a moved world, how they are
// worked out again, what is different afterwards, and which stops an earlier version of this tool had squeezed to
// nothing. Nothing here touches the browser. Used by src/sim/migrate.js.
import { hasBody, getBody, allBodies } from './ephemeris.js';
import { legSpec, legData, legState, isWaypoint, isHold, nameOfStop, solveThrustLegNow, solveBrachistochroneTime, MAX_DEPTH, stopStandIn, alongLeg } from './custom.js';
import { computeTrajectoryNow } from './trajectory.js';
import { AU_KM } from '../astro/constants.js';

export const SECOND = 1 / 86400;
const MINUTE = 1 / 1440;
/** A recorded point in space that moved by less than this (km) has not moved. */
const POINT_KM = 1;

// ---------------------------------------------------------------------------------------------- what depends on what

/**
 * Has this natural body moved since position generation `from`? Every catalog moon except Earth's Moon was corrected in
 * generation 2, every asteroid, dwarf planet and comet in generation 3; Pluto's moons went with Pluto.
 */
export function hasMoved(id, from) {
  const b = getBody(id);
  if (!b) return false;
  if (b.ephem.kind === 'small') return from < 3;
  if (b.type === 'moon' && b.ephem.kind === 'satellite') return from < 2 || hasMoved(b.parent, from);
  return false;
}

/**
 * Does the position of a stop depend on something for which `test(id)` holds (a natural body, or one of the user's
 * objects), directly or through other objects?
 */
function refDepends(ref, ctx, test, depth) {
  if (!ref || depth > MAX_DEPTH) return false;
  if (test(ref)) return true;
  return hasBody(ref) ? false : motionDepends(ctx.byId.get(ref)?.motion, ctx, test, depth + 1);
}
function motionDepends(m, ctx, test, depth) {
  if (!m || depth > MAX_DEPTH) return false;
  if (m.kind === 'orbit' || m.kind === 'colocated') return refDepends(m.parent, ctx, test, depth);
  if (m.kind === 'lagrange') return refDepends(m.primary, ctx, test, depth) || refDepends(m.secondary, ctx, test, depth);
  if (m.kind === 'route') return (m.stops ?? []).some((s) => stopDepends(s, ctx, test, depth));
  return false;
}
export function stopDepends(s, ctx, test, depth = 0) {
  if (!s) return false;
  if (s.ref && refDepends(s.ref, ctx, test, depth)) return true;
  if (s.aborted && stopDepends(s.aborted, ctx, test, depth)) return true;
  // (its own starting place, or the course kept for something deleted: by its name, or written out in older stories)
  return isHold(s) && motionDepends(stopStandIn(s)?.motion ?? s.motion, ctx, test, depth);
}
const isRoute = (o) => o?.motion?.kind === 'route' && Array.isArray(o.motion.stops) && o.motion.stops.length >= 2;
/** The first leg of a route that begins or ends at something for which `test` holds, or -1. */
export function firstLeg(obj, ctx, test) {
  if (!isRoute(obj)) return -1;
  const s = obj.motion.stops;
  for (let i = 0; i < s.length - 1; i++) if (stopDepends(s[i], ctx, test) || stopDepends(s[i + 1], ctx, test)) return i;
  return -1;
}

// ---------------------------------------------------------------------------------------------- working trips out

/** The arrival the tool itself works out for the leg from A to B; null when its date is fixed (a coasting trip, a typed one). */
function solvedArrival(A, B, spec, ctx) {
  // (the rest of the trip its fleet was on: it arrives when the fleet was to arrive)
  const fleet = B.leg?.along ? alongLeg(A, B, ctx) : null;
  if (fleet) { const end = fleet.obj.motion.stops[fleet.leg + 1]; return (end.aborted ?? end).arriveJd ?? null; }
  if (spec.profile === 'thrust') {
    const res = solveThrustLegNow(A, B, A.departJd, spec, ctx);
    return res.ok && Number.isFinite(res.arriveJd) ? res.arriveJd : null;
  }
  if (spec.profile === 'brachistochrone' && B.solved && spec.accelG > 0) {
    const T = solveBrachistochroneTime(A, B, A.departJd, spec.accelG, ctx);
    return Number.isFinite(T) && T > 0 ? A.departJd + T : null;
  }
  return null;
}

/**
 * Work one route out again from leg `first` on: every later leg follows, because each starts where the one before ended.
 *
 * Departures stay where they are, with one exception: when the new arrival is no longer before the departure that
 * follows it, the ship leaves later, after a stop as long as it was (29 minutes stay 29 minutes). A course change or an
 * engine cut that would then lie before the departure keeps its distance in time from it in the same way.
 * @param {Map<number,{days:number, departJd:number}>} [restore] stops (by number) that an earlier version had squeezed to
 *   nothing: how long each was, and when the ship was to leave
 * @returns {Object} the object with its new route (the one passed in is not changed)
 */
export function workOut(obj, ctx, first, restore = new Map()) {
  const m = obj.motion, stops = structuredClone(m.stops), work = { ...obj, motion: { ...m, stops } };
  /** The ship reaches stop i at `arrive`: when does it leave? */
  const reach = (i, arrive) => {
    const B = stops[i], r = restore.get(i);
    if (r) B.departJd = r.departJd > arrive ? r.departJd : arrive + r.days;
    else if (B.departJd != null) {
      // (a ship that passes through without stopping has a stop of no length, and keeps that too)
      const stop = B.departJd - B.arriveJd;
      if (stop <= 0 || B.departJd <= arrive) B.departJd = arrive + Math.max(0, stop);
    }
    B.arriveJd = arrive;
  };
  if (restore.has(first)) reach(first, stops[first].arriveJd);
  for (let i = first; i < stops.length - 1; i++) {
    const A = stops[i], B = stops[i + 1];
    if (A.departJd == null) break;
    const spec = legSpec(work.motion, i);
    if (isWaypoint(B)) {
      // when the ship was to leave, by the dates this course change was recorded with
      let left = m.stops[i].departJd ?? A.departJd;
      if (restore.has(i) && B.arriveJd != null && B.arriveJd <= left) left = restore.get(i).departJd;
      const later = A.departJd - left;
      if (later > 0 && B.arriveJd != null && B.arriveJd > left && B.arriveJd <= A.departJd) {
        B.arriveJd += later;
        if (B.departJd != null) B.departJd += later;
      }
      // a course change or engine cut: the recorded state must lie on the leg that was being flown
      if ((B.aborted || spec.profile === 'drift') && B.arriveJd != null && B.arriveJd > A.departJd) {
        const leg = legData(work, i, ctx);
        if (leg.thrustParams) computeTrajectoryNow('thrust', leg.thrustParams);
        if (leg.nbodyParams) computeTrajectoryNow('ballistic', leg.nbodyParams);
        if (leg.driftParams) computeTrajectoryNow('drift', leg.driftParams);
        const st = legState(leg, B.arriveJd);
        // (a point that has not moved is left as it was recorded, to the last digit)
        if (st?.r?.every(Number.isFinite) && st?.v?.every(Number.isFinite) && Math.hypot(st.r[0] - B.x, st.r[1] - B.y, st.r[2] - B.z) * AU_KM >= POINT_KM) {
          [B.x, B.y, B.z] = st.r; [B.vx, B.vy, B.vz] = st.v;
        }
      }
      continue;
    }
    if (B.arriveJd == null) continue;
    const arrive = solvedArrival(A, B, spec, ctx);
    if (arrive != null && Math.abs(arrive - B.arriveJd) >= SECOND) reach(i + 1, arrive);
    else if (restore.has(i + 1)) reach(i + 1, B.arriveJd);
  }
  return { ...obj, motion: { ...m, stops } };
}

// ---------------------------------------------------------------------------------------------- stops squeezed to nothing

const near = (a, b) => (a == null || b == null ? a == null && b == null : Math.abs(a - b) < 2 * SECOND);
const length = (s) => (s?.arriveJd != null && s.departJd != null ? s.departJd - s.arriveJd : null);
/** The same stop, as far as the user sets it (where, how it is reached), whatever its dates. */
function sameStop(a, b) {
  if (!a || !b) return false;
  const what = (s) => JSON.stringify([s.ref ?? null, s.kind ?? null, s.leg ?? null, !!s.solved, s.aborted?.ref ?? null, s.ref || isWaypoint(s) ? null : [s.x ?? null, s.y ?? null, s.z ?? null, s.motion ?? null, s.keptId ?? null]]);
  return what(a) === what(b);
}

/**
 * Compare a route with the same route in the kept texts from before the corrections of positions, stop by stop.
 *
 * Versions of this tool before 2026-12-23 worked the trips out again with one mistake: when a ship now arrived after it
 * was to leave, the stop became nothing (departure = arrival). Such a stop is recognised by three things together: it has no
 * length now; it had one in a kept text; and the ship was to leave there before it now arrives. And everything before
 * it must be as that version left it (the same stops, the same departures, arrivals as saved or as worked out).
 * What does not fit is the user's own change, and from there on nothing is taken for a squeezed stop.
 * @param {Object} obj the object now
 * @param {Object[]} kept the same object in the kept texts, the most recent first
 * @returns {{squeezed:Map<number,{days:number, departJd:number}>, own:number|null, left:{leg:number, was:number, now:number}[], before:Object[]|null}}
 *   squeezed: the stops to be given back their length; own: the first stop the user has changed since (null: none);
 *   left: stops from there on that this version would have made longer, but which are the user's now (days);
 *   before: the stops as they were before the corrections, as far as they can be compared (null: not at all)
 */
export function compareWithKept(obj, kept, ctx) {
  const out = { squeezed: new Map(), own: null, left: [], before: null };
  const old = kept.filter(isRoute);
  if (!isRoute(obj) || !old.length) return out;
  const now = obj.motion.stops;
  let like = old.filter((o) => (o.motion.profile ?? null) === (obj.motion.profile ?? null) && (o.motion.accelG ?? null) === (obj.motion.accelG ?? null)
    && sameStop(now[0], o.motion.stops[0]) && near(now[0].departJd, o.motion.stops[0].departJd));
  let source = like[0] ?? null;
  if (!like.length) out.own = 0;
  for (let i = 1; i < now.length && out.own == null; i++) {
    const A = now[i - 1], B = now[i], at = (o) => o.motion.stops[i];
    let fit = like.filter((o) => sameStop(B, at(o)));
    if (isWaypoint(B)) fit = fit.filter((o) => near(B.arriveJd, at(o).arriveJd));
    else if (fit.length && B.arriveJd != null && !fit.some((o) => near(B.arriveJd, at(o).arriveJd))) {
      const t = A.departJd == null ? null : solvedArrival(A, B, legSpec(obj.motion, i - 1), ctx);
      if (t == null || !near(t, B.arriveJd)) fit = [];
    }
    const now0 = length(B) != null && Math.abs(length(B)) < SECOND / 2;
    const longer = now0 ? fit.find((o) => length(at(o)) >= SECOND && at(o).departJd <= B.arriveJd + SECOND) : null;
    if (longer) {
      if (!out.squeezed.size) source = longer;
      out.squeezed.set(i, { days: length(at(longer)), departJd: at(longer).departJd });
    } else if (!isWaypoint(B)) fit = fit.filter((o) => near(B.departJd, at(o).departJd) || (now0 && length(at(o)) != null && length(at(o)) < SECOND));
    if (!fit.length) { out.own = i; break; }
    like = fit;
    if (!like.includes(source)) source = like[0];
  }
  if (out.own == null && !like.some((o) => o.motion.stops.length === now.length)) out.own = now.length;
  for (let i = Math.max(1, out.own ?? now.length); i < now.length; i++) {
    const o = old.find((x) => sameStop({ ...now[i], leg: null, solved: null }, { ...x.motion.stops[i], leg: null, solved: null }) && length(x.motion.stops[i]) >= SECOND);
    const was = o ? length(o.motion.stops[i]) : null;
    if (was != null && length(now[i]) != null && o.motion.stops[i].departJd <= now[i].arriveJd + SECOND && Math.abs(length(now[i]) - was) >= MINUTE) out.left.push({ leg: i - 1, was, now: length(now[i]) });
  }
  if (source && out.own !== 0) out.before = now.map((s, i) => (i < (out.own ?? now.length) ? source.motion.stops[i] : s));
  return out;
}

// ---------------------------------------------------------------------------------------------- what is different

/**
 * What is different in one route, found by comparing the stops before with the object after.
 * @param {Object[]} was the stops before
 * @param {Map} [restored] the stops that have been given back their length
 * @returns {{changes:Object[], moved:Object[]}} see migrateScenario
 */
export function differences(was, after, ctx, restored = new Map()) {
  const changes = [], moved = [], m = after.motion, now = m.stops;
  for (let i = 1; i < now.length; i++) {
    const a = was[i], b = now[i];
    if (isWaypoint(a)) {
      const km = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) * AU_KM;
      // (engines cut: the ship coasts on from there. A course change: it goes on to somewhere else)
      const c = { object: after.name, id: after.id, jd: b.arriveJd, km, toward: a.aborted ? nameOfStop(a.aborted, ctx) : null, cut: i === now.length - 1 || legSpec(m, i).profile === 'drift' };
      if (a.arriveJd != null && Math.abs(b.arriveJd - a.arriveJd) >= SECOND) c.oldJd = a.arriveJd;
      if (km >= POINT_KM || c.oldJd != null) moved.push(c);
      continue;
    }
    if (a.arriveJd == null || b.arriveJd == null || (Math.abs(b.arriveJd - a.arriveJd) < SECOND && !restored.has(i))) continue;
    const c = { object: after.name, id: after.id, leg: i - 1, from: nameOfStop(now[i - 1], ctx), to: nameOfStop(b, ctx), oldJd: a.arriveJd, newJd: b.arriveJd };
    if (b.ref && !hasBody(b.ref)) c.toId = b.ref;
    if (a.departJd != null && b.departJd != null) {
      c.stop = { oldDays: a.departJd - a.arriveJd, newDays: b.departJd - b.arriveJd, departJd: b.departJd, ...(restored.has(i) ? { restored: true } : {}) };
      if (Math.abs(b.departJd - a.departJd) >= SECOND) c.departs = { oldJd: a.departJd, newJd: b.departJd };
    }
    changes.push(c);
  }
  return { changes, moved };
}

/**
 * The legs of a route that begin or end at a moved world and keep a fixed date, so that only their path is different;
 * and those whose fixed arrival now comes before the departure (`leavesJd`), which they did not before.
 */
export function fixedLegs(was, after, ctx, test, changes) {
  const out = [], s = after.motion.stops;
  const backwards = (stops, i) => stops[i].departJd != null && stops[i + 1].arriveJd != null && stops[i + 1].arriveJd <= stops[i].departJd;
  for (let i = 0; i < s.length - 1; i++) {
    const A = s[i], B = s[i + 1];
    if (isWaypoint(B) || B.arriveJd == null || A.departJd == null || changes.some((c) => c.leg === i)) continue;
    const impossible = backwards(s, i) && !backwards(was, i);
    if (!impossible && (!(stopDepends(A, ctx, test) || stopDepends(B, ctx, test)) || solvedArrival(A, B, legSpec(after.motion, i), ctx) != null)) continue;
    out.push({ object: after.name, leg: i, from: nameOfStop(A, ctx), to: nameOfStop(B, ctx), jd: B.arriveJd, ...(impossible ? { leavesJd: A.departJd } : {}) });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------- what is near a moved date

/** Words that say nothing about which ship an event is about. */
const COMMON = new Set(('the and for with from into onto over under after before when then than that this their there where which while until about '
  + 'begin begins began start starts started end ends ended land lands landed landing reach reaches reached arrive arrives arrived arrival leave leaves left '
  + 'departs departure away hour hours day days week weeks month months year years minute minutes one two three four five six seven eight nine ten first last '
  + 'ship ships base station trip crew must will have has had not his her its they them').split(' '));
/** How plainly an event speaks of an object: its name in the event's title or notes, or a word both have (a person, say). */
function speaksOf(event, obj) {
  if (!obj) return 0;
  const said = `${event.title ?? ''} ${event.notes ?? ''}`.toLowerCase(), name = String(obj.name ?? '').toLowerCase();
  const worlds = new Set(allBodies().flatMap((b) => b.name.toLowerCase().split(/[^\p{L}\p{N}]+/u)));
  const words = (t) => new Set(String(t).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3 && !COMMON.has(w) && !worlds.has(w)));
  const about = words(`${obj.name ?? ''} ${obj.notes ?? ''} ${(obj.tags ?? []).join(' ')}`);
  let n = name.length >= 3 && said.includes(name) ? 100 : 0;
  for (const w of words(event.title)) if (about.has(w)) n += 10;
  for (const w of words(event.notes)) if (about.has(w)) n += 1;
  return n;
}

/**
 * Everything dated by hand that is within a day of a date that moved by a minute or more, or between its old and its
 * new date: story events, and the "Exists from" and "Exists until" dates of the ship itself and of what it goes to.
 * None of these is ever moved.
 */
export function nearMovedDates(events, objects, changes, moved) {
  const byId = new Map(objects.map((o) => [o.id, o])), dates = [];
  for (const c of changes) {
    const d = { object: c.object, id: c.id, to: c.to, toId: c.toId };
    dates.push({ ...d, what: 'arrival', oldJd: c.oldJd, newJd: c.newJd });
    // (where a ship passes through without stopping, its departure is its arrival)
    if (c.departs && c.stop.oldDays > 0) dates.push({ ...d, what: 'departure', oldJd: c.departs.oldJd, newJd: c.departs.newJd });
  }
  for (const c of moved) if (c.oldJd != null) dates.push({ object: c.object, id: c.id, to: c.toward, what: c.cut ? 'cut' : 'course change', oldJd: c.oldJd, newJd: c.jd });
  const out = [], close = (jd, d) => Math.abs(d.newJd - d.oldJd) >= MINUTE && jd >= Math.min(d.oldJd, d.newJd) - 1 && jd <= Math.max(d.oldJd, d.newJd) + 1;
  const entry = (d) => ({ object: d.object, to: d.to, what: d.what, oldJd: d.oldJd, newJd: d.newJd });
  for (const o of objects) {
    for (const [exists, jd] of [['from', o.existsFromJd], ['until', o.existsUntilJd]]) {
      if (jd == null) continue;
      for (const d of dates) if ((d.id === o.id || d.toId === o.id) && close(jd, d)) out.push({ exists, id: `${o.id}|${exists}`, title: o.name, jd, own: d.id === o.id, ...entry(d) });
    }
  }
  for (const ev of events ?? []) for (const d of dates) if (close(ev.jd, d)) out.push({ id: ev.id, title: ev.title, jd: ev.jd, about: speaksOf(ev, byId.get(d.id)), ...entry(d) });
  return out;
}
