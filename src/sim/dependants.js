// What depends on one of the user's objects, and what becomes of it when that object is deleted.
//
// THE RULE: deleting a thing removes only that thing. Every other object is, at every date, exactly where it was
// before, and nothing is left that refers to the deleted thing.
//
// It is kept by writing the deleted thing's own motion, the whole of it, in the place of every reference to it:
//
//   docked at it, placed on it      the object takes over that motion as its own: a ship docked at a station in
//                                   orbit round Earth is now on that orbit; one docked at a ship that has a trip now
//                                   has that trip
//   a fixed distance from it        the object keeps its distance from a copy of that motion (`parentMotion`, with
//                                   `parentWas` = the deleted thing's name)
//   a trip that starts from it,     the stop becomes a KEPT PLACE: a `hold` stop that carries a copy of that motion
//   stops at it or ends at it       and `was` = the deleted thing's name. "Where Gateway Station was" is then where
//   (also the planned end of a      Gateway Station would be at that date, whether it stood still, circled a world,
//   leg that was cut short)         was parked at the end of a trip or was itself under way
//
// A copy is worked out by the very code that worked the deleted thing out (src/sim/custom.js, "stand-ins"), so the
// rule holds to the last bit: while parked with the deleted thing, while riding it, while under way to it, and after
// arriving at it. The rewrite itself is all copying. (An earlier version took anything with a trip for "travelling"
// and kept only a snapshot of where it was at one moment: a ship staying with a ship parked at Mars was then moved
// 81 million km.)
//
// One case is different. A thing that is SET ASIDE has no place (it refers to something that is gone, or goes round
// in a circle), so there is no motion to keep. What referred to it is left with no place either: it is, and stays,
// set aside, with nothing pointing at the deleted thing.
import {
  isHold, isSetAside, nameOf, parentName, routePhase, referencedIds, directRefs, positionOf, checkTrips, DRIVE_TYPES, keptIdFor,
} from './custom.js';

const clone = (x) => structuredClone(x);
const isPlaced = (m) => m?.kind === 'orbit' || m?.kind === 'colocated';

/** Does this motion refer to object `id` anywhere, also inside a motion kept for a deleted object? */
const refers = (m, id) => !!m && referencedIds({ motion: m }).includes(id);

/**
 * How one object refers to another.
 *   placed      docked at it, placed on it                 circles    keeps a fixed distance from it
 *   starts / stops / ends   a trip that starts from it, stops at it, ends at it (`stop`: the stop's index)
 *   was-bound   a leg cut short had been on its way to it
 *   kept        through the kept place of something deleted earlier, whose own course involved it
 * @typedef {{how:'placed'|'circles'|'starts'|'stops'|'ends'|'was-bound'|'kept', stop?:number}} Link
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
    else if (isPlaced(m) && refers(m.parentMotion, id)) links.push({ how: 'kept' });
    if (m.kind === 'route') {
      const n = (m.stops || []).length;
      (m.stops || []).forEach((s, i) => {
        // (the place a trip started from, as a command wrote it: the object's own motion then, docked at this one)
        const at = (x) => !!x && (x.ref === id || (isHold(x) && !x.was && isPlaced(x.motion) && x.motion.parent === id));
        if (at(s)) links.push({ how: i === 0 ? 'starts' : i === n - 1 ? 'ends' : 'stops', stop: i });
        else if (isHold(s) && refers(s.motion, id)) links.push({ how: 'kept', stop: i });
        if (at(s.aborted)) links.push({ how: 'was-bound', stop: i });
        else if (isHold(s.aborted) && refers(s.aborted.motion, id)) links.push({ how: 'kept', stop: i });
      });
    }
    if (links.length) out.push({ obj: o, links });
  }
  return out;
}

const KIND_WORD = { ship: 'a ship', fleet: 'a fleet', probe: 'a probe', station: 'a station', habitat: 'a habitat', base: 'a base', other: 'a thing' };

/** "on the same orbit round Earth": where the deleted thing is, said of the thing that takes its place. */
function placeWords(X, ctx) {
  const m = X.motion || {};
  if (m.kind === 'orbit') return `on the same orbit round ${parentName(m, ctx)}`;
  if (m.kind === 'colocated') return `at ${parentName(m, ctx)}`;
  if (m.kind === 'lagrange') return `at the same balance point (${nameOf(m.primary, ctx)}–${nameOf(m.secondary, ctx)} ${m.point ?? ''})`.replace(' )', ')');
  if (m.kind === 'fixed') return 'at the same point in space';
  return 'where it was';
}

/**
 * What deleting `id` means for everything that depends on it, in plain sentences for the question before deleting.
 * Every sentence is true of what withoutObject then does, and the same thing is said the same way in every case.
 * @returns {{id:string, name:string, text:string}[]} one entry per dependant; empty when nothing depends on it
 */
export function describeDeletion(id, ctx, jd) {
  const X = ctx.byId.get(id);
  if (!X) return [];
  const hasTrip = X.motion?.kind === 'route';
  const lost = noPlaceToKeep(X, ctx);
  return dependantsOf(id, ctx).map(({ obj: o, links }) => {
    const own = `as ${KIND_WORD[o.type] ?? 'a thing'} on its own`;
    const parts = [];
    for (const l of links) {
      const fact = l.how === 'placed' ? (DRIVE_TYPES.has(o.type) ? 'is docked at it' : 'is placed at it')
        : l.how === 'circles' ? 'keeps a fixed distance from it'
          : l.how === 'starts' ? 'has a trip that starts from it'
            : l.how === 'ends' ? `has a trip that ends at it${onWay(o, l, jd, ctx)}`
              : l.how === 'stops' ? `has a trip that stops at it${onWay(o, l, jd, ctx)}`
                : l.how === 'was-bound' ? 'was heading for it before a change of course'
                  : 'uses the place of something deleted earlier, whose own course involved it';
      let then;
      if (lost) {
        // the deleted thing has no place, so there is none to keep
        then = `${X.name} has no place itself (it is set aside), so ${o.name} will have none either and stays set aside until you edit it`;
      } else if (l.how === 'placed') {
        then = hasTrip ? `it takes over the trip ${X.name} has, with the same dates, ${own}` : `it will stay ${placeWords(X, ctx)}, ${own}`;
      } else if (l.how === 'circles') {
        then = `it will keep that distance from the place where ${X.name} would have been`;
      } else if (l.how === 'was-bound') {
        then = 'the part of that trip already flown stays as it is';
      } else if (l.how === 'kept') {
        then = `that place goes on as before, with the place where ${X.name} would have been in its course`;
      } else {
        then = `the trip keeps its dates and uses the place where ${X.name} would have been`;
      }
      parts.push(`${fact}: ${then}`);
    }
    return { id: o.id, name: o.name, text: `${parts.join('; ')}.` };
  });
}

/** " and is on its way there now", when it is. */
function onWay(o, link, jd, ctx) {
  if (isSetAside(o.id, ctx)) return ''; // (it has no place, so it is on its way nowhere)
  const ph = o.motion?.kind === 'route' ? routePhase(o.motion, jd) : null;
  return ph?.kind === 'transit' && ph.leg === link.stop - 1 ? ' and is on its way there now' : '';
}

/**
 * An object that is set aside has no place to hand on. Nor has one that refers to itself, however that is written.
 * (Its trip is worked out first if it has not been yet: a circle among trips is only found that way.)
 */
function noPlaceToKeep(X, ctx) {
  if (directRefs(X.motion).includes(X.id)) return true;
  try { checkTrips(ctx, [X.id]); } catch { /* then it is judged as it stands */ }
  return isSetAside(X.id, ctx);
}

// ---------------------------------------------------------------------------------------------- the rewrite

function withoutKeys(o, keys) {
  const out = { ...o };
  for (const k of keys) delete out[k];
  return out;
}

/** A copy of a motion in which every reference to object `from`, at any depth, is a reference to `to`. */
function withRef(m, from, to) {
  if (!m) return m;
  const out = { ...m };
  if (isPlaced(m)) {
    if (m.parent === from) out.parent = to;
    if (m.parentMotion) out.parentMotion = withRef(m.parentMotion, from, to);
  } else if (m.kind === 'route' && Array.isArray(m.stops)) {
    const stop = (s) => {
      if (!s) return s;
      const x = { ...s };
      if (s.ref === from) x.ref = to;
      if (isHold(s) && s.motion) x.motion = withRef(s.motion, from, to);
      if (s.aborted) x.aborted = stop(s.aborted);
      return x;
    };
    out.stops = m.stops.map(stop);
  }
  return out;
}

/**
 * A motion with every reference to the deleted object X replaced, also inside the motions kept for objects deleted
 * earlier. `K`: what is kept of X (see withoutObject): `motion`, X's own, to be copied in (null when X has no place
 * to hand on); `keptId`, the name of that copy when X's motion involves X itself; `raw`, X's motion as it stands.
 * `where(t)`: X's position at a date, or null (see keptPlace). `ownerId`: the object whose motion this is.
 */
function motionWithout(m, X, K, where, ownerId = null) {
  if (!m) return m;
  const keep = K.motion;
  if (isPlaced(m)) {
    if (m.parent === X.id) {
      if (!keep) return { ...withoutKeys(m, ['parentMotion', 'parentKeptId']), parent: null, parentWas: m.parentWas ?? X.name };
      const named = K.keptId ? { parentKeptId: K.keptId } : {};
      if (m.kind === 'colocated') {
        // docked at it: its motion, whole. (When that motion involves X itself: the object is now where X was, so
        // "X" inside it is the object; in a place kept for something deleted earlier, it is the named copy.)
        if (!K.keptId) return clone(keep);
        if (ownerId) return clone(withRef(K.raw, X.id, ownerId));
        return { kind: 'colocated', parent: null, parentMotion: clone(keep), parentWas: X.name, ...named };
      }
      // a fixed distance from it: that distance, from a copy of its motion
      return { ...m, parent: null, parentMotion: clone(keep), parentWas: X.name, ...named };
    }
    if (m.parentMotion && refers(m.parentMotion, X.id)) return { ...m, parentMotion: motionWithout(m.parentMotion, X, K, where) };
    return m;
  }
  if (m.kind === 'route' && Array.isArray(m.stops) && refers(m, X.id)) return { ...m, stops: m.stops.map((s) => stopWithout(s, X, K, where)) };
  return m;
}

/**
 * A stop that keeps a motion as its place, under the deleted thing's name. `at`: where that place is at the stop's own
 * date. This version of the tool does not read it; an older copy, which does not know a kept place as the end of a
 * torch trip, aims there instead of at the centre of the Sun.
 */
function keptPlace(s, motion, was, at = null, keptId = null) {
  const { ref: _r, kind: _k, motion: _m, x: _x, y: _y, z: _z, ...rest } = s;
  const point = Array.isArray(at) && at.length === 3 && at.every(Number.isFinite) ? { x: at[0], y: at[1], z: at[2] } : {};
  return { ...rest, ref: null, kind: 'hold', motion, was: s.was ?? was, ...(keptId ? { keptId } : {}), ...point };
}

/** One stop with every reference to X replaced (its planned destination too, if its leg was cut short). */
function stopWithout(s, X, K, where) {
  const keep = K.motion;
  let out = s;
  if (s.aborted && (s.aborted.ref === X.id || (isHold(s.aborted) && refers(s.aborted.motion, X.id)))) out = { ...out, aborted: stopWithout(s.aborted, X, K, where) };
  if (out.ref === X.id) {
    // (with nothing to keep: a stop with no place, and the object stays set aside)
    return keep ? keptPlace(out, clone(keep), X.name, where(out.arriveJd ?? out.departJd), K.keptId) : keptPlace(out, { kind: 'colocated', parent: null }, X.name);
  }
  if (isHold(out) && out.motion && refers(out.motion, X.id)) {
    const motion = motionWithout(out.motion, X, K, where);
    // The place a trip started from, written by a command (the object's own motion before it left), becomes a kept
    // place like any other once that motion is a copy of something deleted: it is then worked out as that was.
    return out.was ? { ...out, motion } : keptPlace(out, motion, X.name);
  }
  return out;
}

/**
 * The story's objects once `id` is deleted, by the rule at the top of this file.
 * @param {string} id
 * @param {Object[]} objects the store's list
 * @param {import('./custom.js').CustomContext} ctx the context of that list (the deleted object is still in it)
 * @returns {{objects:Object[], changed:string[]}} the new list, and the ids of the objects that were rewritten
 */
export function withoutObject(id, objects, ctx) {
  const X = ctx.byId.get(id);
  const rest = objects.filter((o) => o.id !== id);
  if (!X) return { objects: rest, changed: [] };
  const raw = noPlaceToKeep(X, ctx) ? null : X.motion;
  // X's own course may involve X: through the place kept for something deleted earlier, which left from X, say. A
  // copy of that course cannot go on saying "X". It is given a name, and says that name instead (keptIdFor).
  const keptId = raw && refers(raw, id) ? keptIdFor(id, raw) : null;
  const K = { raw, keptId, motion: keptId ? withRef(raw, id, keptId) : raw };
  const where = (t) => {
    if (!raw || !Number.isFinite(t)) return null;
    try { return positionOf(id, t, ctx); } catch { return null; }
  };
  const changed = [];
  const out = rest.map((o) => {
    if (!refers(o.motion, id)) return o;
    changed.push(o.id);
    return { ...o, motion: motionWithout(o.motion, X, K, where, o.id) };
  });
  return { objects: out, changed };
}
