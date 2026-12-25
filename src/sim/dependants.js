// What depends on one of the user's objects, and what becomes of it when that object is deleted.
//
// THE RULE: deleting a thing removes only that thing. Every other object is, at every date, exactly where it was
// before, and nothing is left that refers to the deleted thing.
//
// It is kept by keeping the deleted thing's own motion, the whole of it, once, under a name, and writing that name in
// the place of every reference to the thing:
//
//   docked at it, placed on it      the object takes over that motion as its own: a ship docked at a station in
//                                   orbit round Earth is now on that orbit; one docked at a ship that has a trip now
//                                   has that trip
//   a fixed distance from it        the object keeps its distance from the kept motion (`parentKeptId`, its name,
//                                   with `parentWas` = the deleted thing's name)
//   a trip that starts from it,     the stop becomes a KEPT PLACE: a `hold` stop that says the kept motion's name
//   stops at it or ends at it       (`keptId`) and `was` = the deleted thing's name. "Where Gateway Station was" is
//   (also the planned end of a      then where Gateway Station would be at that date, whether it stood still, circled
//   leg that was cut short)         a world, was parked at the end of a trip or was itself under way
//
// A kept motion is worked out by the very code that worked the deleted thing out (src/sim/custom.js, "stand-ins"), so
// the rule holds to the last bit: while parked with the deleted thing, while riding it, while under way to it, and
// after arriving at it. (An earlier version took anything with a trip for "travelling" and kept only a snapshot of
// where it was at one moment: a ship staying with a ship parked at Mars was then moved 81 million km.)
//
// ONCE. The version before this one wrote a copy of the motion into every stop that had referred to the deleted
// thing. A ship that called three times at another then held three copies of that one's trip; deleted in its turn,
// its own trip, with those three inside, went three times into the next: twelve such ships, deleted one after the
// other, made a story of 11 million characters at the ninth delete, which the browser would not store. Now a kept
// motion is in the story once, however many stops use it and however long the chain: the story grows by no more than
// what was deleted. What a name stands for never changes (see keptDefs in src/sim/custom.js): when a kept motion
// refers to the thing being deleted now, it is written again under a new name, and whatever used the old name is
// given the new one.
//
// A FLEET is a special case of the first line. Its ships were parked at it (src/sim/fleets.js): each makes the fleet's
// trips as its own, with the same dates, so that it is not "where the fleet was" but a ship with trips. (A fleet that was
// attached to it does the same.) It is the same place at every date; where that cannot be written down as trips, the
// rule above holds as for any other thing.
//
// One case is different. A thing that is SET ASIDE has no place (it refers to something that is gone, or goes round
// in a circle), so there is no motion to keep. What referred to it is left with no place either: it is, and stays,
// set aside, with nothing pointing at the deleted thing.
import {
  isHold, isSetAside, nameOf, parentName, routePhase, referencedIds, directRefs, positionOf, checkTrips, DRIVE_TYPES,
  keptRefsOf, keptDef, defineKept, keptName, isKeptId, isJoined, carrierAt, createContext, stopFrameBody, legData, terminalDrift,
} from './custom.js';
import { perturberIdFor } from './ephemeris.js';
import { onItsOwn, isFleet, staysOf, memberAt } from './fleets.js';

const clone = (x) => structuredClone(x);
const isPlaced = (m) => m?.kind === 'orbit' || m?.kind === 'colocated';

/** Does this motion refer to object `id` anywhere, also inside a motion kept for a deleted object? */
const refers = (m, id) => !!m && referencedIds({ motion: m }).includes(id);
/** One stop as a motion of its own (to ask what it refers to). */
const alone = (s) => ({ kind: 'route', stops: [{ ...s, aborted: undefined }] });

/**
 * How one object refers to another.
 *   placed      docked at it, placed on it                 circles    keeps a fixed distance from it
 *   starts / stops / ends   a trip that starts from it, stops at it, ends at it (`stop`: the stop's index)
 *   member      a ship in it, or a fleet attached to it (`now`: also at the date asked about)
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
    if (staysOf(o).some((b) => b.fleet === id)) links.push({ how: 'member' });
    if (isPlaced(m) && m.parent === id && !isJoined(m)) links.push({ how: m.kind === 'orbit' ? 'circles' : 'placed' });
    else if (isPlaced(m) && !m.parent && refers(m, id)) links.push({ how: 'kept' });
    if (m.kind === 'route') {
      const n = (m.stops || []).length;
      (m.stops || []).forEach((s, i) => {
        // (the place a trip started from, as a command wrote it: the object's own motion then, docked at this one)
        const at = (x) => !!x && (x.ref === id || (isHold(x) && !x.was && isPlaced(x.motion) && x.motion.parent === id));
        if (isJoined(s) && s.ref === id) { /* said once, above */ } else if (at(s)) links.push({ how: i === 0 ? 'starts' : i === n - 1 ? 'ends' : 'stops', stop: i });
        else if (isHold(s) && refers(alone(s), id)) links.push({ how: 'kept', stop: i });
        if (at(s.aborted)) links.push({ how: 'was-bound', stop: i });
        else if (isHold(s.aborted) && refers(alone(s.aborted), id)) links.push({ how: 'kept', stop: i });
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
  const all = dependantsOf(id, ctx), out = [];
  // the ships of a fleet are one line, however many; each fleet attached to it has its own. The question is asked on a date: its ships are
  // those that are in it then; those that were in it before, or join it later, are said to be so.
  const inIt = (o) => memberAt(o, jd, ctx)?.fleet === id, everIn = all.filter((d) => !isFleet(d.obj) && d.links[0].how === 'member' && d.links.length === 1).map((d) => d.obj);
  const ships = everIn.filter(inIt), once = everIn.filter((o) => !inIt(o));
  /** When it was in it, or with it, seen from this date: "earlier", "later", or both. */
  const when = (list) => { const stays = list.flatMap((o) => staysOf(o).filter((b) => b.fleet === id)), past = stays.some((b) => b.until <= jd), next = stays.some((b) => b.from > jd); return past && next ? 'at another time in the scenario' : next ? 'later in the scenario' : 'earlier in the scenario'; };
  const named = (list) => { const names = list.map((o) => o.name), n = names.length; return n === 1 ? names[0] : `${n} ships (${n <= 6 ? names.join(', ') : `${names.slice(0, 5).join(', ')} and ${n - 5} more`})`; };
  if (ships.length) {
    const n = ships.length, who = named(ships);
    const then = lost ? `${n === 1 ? 'has' : 'have'} no place either: ${X.name} is set aside. ${n === 1 ? 'It stays' : 'They stay'} set aside until you edit ${n === 1 ? 'it' : 'them'}`
      : hasTrip ? `${n === 1 ? 'stays, as a ship' : 'stay, each as a ship'} on its own, with the trips and dates it had in the fleet` : `${n === 1 ? 'stays' : 'stay'} where ${n === 1 ? 'it is, as a ship' : 'they are, each as a ship'} on its own`;
    out.push({ id: ships[0].id, ids: ships.map((o) => o.id), name: who, text: `${then}${X.faction || X.factionWas ? ', in the faction of the fleet' : ''}.` });
  }
  if (once.length) {
    const n = once.length, one = n === 1;
    out.push({ id: once[0].id, ids: once.map((o) => o.id), name: named(once), text: lost ? `${one ? 'is' : 'are'} in it ${when(once)}, and ${one ? 'has' : 'have'} no place for that time either: ${X.name} is set aside.`
      : `${one ? 'is' : 'are'} not in it on this date, but ${one ? 'is' : 'are'} ${when(once)}: ${one ? 'it keeps' : 'they keep'} the trips and dates of that time, ${one ? 'as a ship' : 'each as a ship'} on its own.` });
  }
  const others = all.filter((d) => !everIn.includes(d.obj));
  return [...out, ...others.map(({ obj: o, links }) => {
    const own = `as ${KIND_WORD[o.type] ?? 'a thing'} on its own`;
    const parts = [];
    for (const l of links) {
      if (l.how === 'member') {
        if (!inIt(o) && !lost) { parts.push(`is not ${isFleet(o) ? 'attached to' : 'in'} it on this date, but is ${when([o])}: it keeps the trips and dates of that time, on its own`); continue; }
        const what = isFleet(o) ? 'is attached to it' : 'is a ship of it', root = carrierAt(id, jd, ctx)?.obj, on = isFleet(o) && root && root.id !== id && isFleet(root) ? root : null;
        parts.push(lost ? `${what}: ${X.name} has no place itself (it is set aside), so ${o.name} will have none either and stays set aside until you edit it`
          : `${what}: it goes on ${hasTrip ? 'with the same trips and dates' : 'where it is'}, on its own${isFleet(o) ? on ? `, and stays with ${on.name}, to which ${X.name} is attached` : ', and is no longer attached to anything' : ''}`);
        continue;
      }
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
  })];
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

/**
 * A copy of a motion with every id it refers to passed through `id`, and every name of a kept motion through `name`,
 * as far as the motion is written out (not inside the motions kept under names: those are never changed).
 */
function mapped(m, id, name) {
  if (!m) return m;
  if (isPlaced(m)) {
    const out = { ...m };
    if (m.parent != null) out.parent = id(m.parent);
    if (m.parentMotion) out.parentMotion = mapped(m.parentMotion, id, name);
    if (m.parentKeptId) out.parentKeptId = name(m.parentKeptId);
    return out;
  }
  if (m.kind === 'route' && Array.isArray(m.stops)) {
    const stop = (s) => {
      if (!s) return s;
      const x = { ...s };
      if (s.ref != null) x.ref = id(s.ref);
      if (isHold(s) && s.motion) x.motion = mapped(s.motion, id, name);
      if (isHold(s) && s.keptId) x.keptId = name(s.keptId);
      if (s.aborted) x.aborted = stop(s.aborted);
      return x;
    };
    return { ...m, stops: m.stops.map(stop) };
  }
  return m;
}

/**
 * A motion with every reference to the deleted object X replaced. `K`: what is kept of X (see withoutObject):
 * `nameX`, the name its motion is kept under (null when X has no place to hand on); `rename`, the kept motions that
 * referred to X and are written again, old name -> new name. `where(t)`: X's position at a date, or null (see
 * keptPlace).
 */
function motionWithout(m, X, K, where) {
  if (!m) return m;
  if (isPlaced(m)) {
    if (m.parent === X.id) {
      if (!K.nameX) return { ...withoutKeys(m, ['parentMotion', 'parentKeptId', 'joined']), parent: null, parentWas: m.parentWas ?? X.name };
      // docked at it: its motion, whole. (Where X's own course came back to X, through the kept course of something
      // deleted earlier, that course now says "where X was": which is where this object is.)
      if (m.kind === 'colocated') return clone(keptDef(K.nameX).motion);
      // a fixed distance from it: that distance, from its kept motion
      return { ...m, parent: null, parentWas: X.name, parentKeptId: K.nameX };
    }
    // (the older form, a copy written out: as it was rewritten then)
    if (m.parentMotion) return refers(m.parentMotion, X.id) ? { ...m, parentMotion: motionWithout(m.parentMotion, X, K, where) } : m;
    if (m.parentKeptId && K.rename.has(m.parentKeptId)) return { ...m, parentKeptId: K.rename.get(m.parentKeptId) };
    return m;
  }
  if (m.kind === 'route' && Array.isArray(m.stops)) {
    let same = true;
    const stops = m.stops.map((s) => { const x = stopWithout(s, X, K, where); if (x !== s) same = false; return x; });
    return same ? m : { ...m, stops };
  }
  return m;
}

/**
 * A stop that stands at a kept motion, under the deleted thing's name: by the kept motion's name (`keptId`), or, for
 * a place that cannot be worked out, with what is left of the motion written out. `at`: where that place is at the
 * stop's own date. This version of the tool does not read it; it is the place in plain numbers, for a reader of the
 * file.
 */
function keptPlace(s, motion, was, at = null, keptId = null) {
  const { ref: _r, kind: _k, motion: _m, x: _x, y: _y, z: _z, keptId: _n, joined, ...rest } = s;
  if (joined) rest.atWorld = true; // (it was in that fleet: its trips from there leave from the world where the fleet stood)
  const point = Array.isArray(at) && at.length === 3 && at.every(Number.isFinite) ? { x: at[0], y: at[1], z: at[2] } : {};
  return { ...rest, ref: null, kind: 'hold', ...(motion ? { motion } : {}), was: s.was ?? was, ...(keptId ? { keptId } : {}), ...point };
}

/** One stop with every reference to X replaced (its planned destination too, if its leg was cut short). */
function stopWithout(s, X, K, where) {
  if (!s) return s;
  let out = s;
  if (s.aborted) { const a = stopWithout(s.aborted, X, K, where); if (a !== s.aborted) out = { ...out, aborted: a }; }
  if (out.ref === X.id) {
    // (with nothing to keep: a stop with no place, and the object stays set aside)
    return K.nameX ? keptPlace(out, null, X.name, where(out.arriveJd ?? out.departJd), K.nameX) : keptPlace(out, { kind: 'colocated', parent: null }, X.name);
  }
  if (!isHold(out)) return out;
  if (out.motion && refers(out.motion, X.id)) {
    // The place a trip started from, written by a command (the object's own motion before it left), becomes a kept
    // place like any other once that motion is the motion of something deleted: it is then worked out as that was.
    if (!out.was && K.nameX && out.motion.kind === 'colocated' && out.motion.parent === X.id) return keptPlace(out, null, X.name, null, K.nameX);
    const motion = motionWithout(out.motion, X, K, where);
    return out.was ? { ...out, motion } : keptPlace(out, motion, X.name);
  }
  if (!out.motion && out.keptId && K.rename.has(out.keptId)) return { ...out, keptId: K.rename.get(out.keptId) };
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
  // Ships of a deleted fleet make its trips as their own. Whether that is the very same course is then looked at, ship by ship; for one
  // where it is not (some tangle of trips that involve one another), the fleet's course is kept as for any other thing.
  const asKept = new Set();
  for (let k = 0; ; k++) {
    const r = rewritten(id, objects, ctx, asKept);
    if (!r.onOwn.size || k > 8) return { objects: r.objects, changed: r.changed };
    const after = createContext(r.objects), wrong = [...r.onOwn].filter((x) => !asKept.has(x) && !sameCourse(x, ctx, after, ctx.byId.get(id)));
    if (!wrong.length) return { objects: r.objects, changed: r.changed };
    for (const x of wrong) asKept.add(x);
  }
}

/** Is an object at the same place at every date in two versions of the story, and at the same world for trips to it? (X: what goes.) */
function sameCourse(id, before, after, X) {
  const at = (c) => [perturberIdFor(id, (x) => c.byId.get(x) ?? keptDef(x)), stopFrameBody(id, c)].join('|');
  if (at(before) !== at(after)) return false;
  const marks = [before.byId.get(id), after.byId.get(id), X].flatMap((o) => (o.motion?.stops ?? []).flatMap((s) => [s.arriveJd, s.departJd])).filter(Number.isFinite).sort((a, b) => a - b);
  if (!marks.length) return true;
  const apart = (t) => { const p = positionOf(id, t, before), q = positionOf(id, t, after); return p && q ? Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) : Infinity; };
  // (at the very moment of an arrival the place is that of the thing arrived at, some metres from the course that was worked out)
  if (marks.some((t) => !(apart(t) < 7e-9))) return false; // (a kilometre)
  const dates = marks.flatMap((t, i) => [t - 1e-3, t + 1e-3, ...(marks[i + 1] > t + 0.01 ? [t + (marks[i + 1] - t) * 0.31, t + (marks[i + 1] - t) * 0.77] : [])]);
  for (const t of new Set([marks[0] - 30, ...dates, marks[marks.length - 1] + 40, marks[marks.length - 1] + 900])) {
    if (!(apart(t) < 3e-15)) return false; // (half a millimetre)
    // (and it will still be so when the exact course has been worked out: that is one and the same job, or it is not the same course)
    if (flown(id, t, before) !== flown(id, t, after)) return false;
  }
  return true;
}

/** What an object is flying at a date, wherever it is parked or docked: the name of the job that works that trip out; '' at rest. */
function flown(id, jd, ctx, depth = 0) {
  const o = ctx.byId.get(id) ?? keptDef(id), m = o?.motion;
  if (!m || depth > 40) return '';
  const at = (s) => (s?.ref ? flown(s.ref, jd, ctx, depth + 1) : s?.keptId ? flown(s.keptId, jd, ctx, depth + 1) : s?.motion ? carried(s.motion) : '');
  const carried = (x) => (x.parent || x.parentKeptId ? flown(x.parent ?? x.parentKeptId, jd, ctx, depth + 1) : '');
  if (m.kind !== 'route') return carried(m);
  const ph = routePhase(m, jd);
  if (ph.kind === 'transit') { const l = legData(o, ph.leg, ctx); return l.profile === 'drift' && l.drift ? drifts(l.drift) : l.thrustKey ?? l.nbodyKey ?? l.auditKey ?? l.driftKey ?? l.profile; }
  if (ph.stop == null) return '';
  const drift = ph.kind === 'arrived' ? terminalDrift(o, ctx) : null;
  return drift ? drifts(drift) : at(m.stops[ph.stop]);
}
const drifts = (src) => `drift|${src.t}|${src.r}|${src.v}`;

function rewritten(id, objects, ctx, asKept) {
  const X = ctx.byId.get(id);
  let rest = objects.filter((o) => o.id !== id);
  if (!X) return { objects: rest, changed: [], onOwn: new Set() };
  const raw = noPlaceToKeep(X, ctx) ? null : slimMotion(X.motion);
  // its ships, and fleets attached to it, make its trips as their own from here on
  const onOwn = new Set();
  if (raw && isFleet(X)) rest = rest.map((o) => { const x = onItsOwn(o, X, ctx, asKept.has(o.id)); if (x !== o) onOwn.add(o.id); return x; });
  // The name X's motion is kept under says all that the kept motion depends on: the same name is the same motion, in
  // every version of the story.
  const nameX = raw ? keptName(`${id}|${X.name}|${JSON.stringify(raw)}`) : null;
  // The kept motions in use that refer to X (themselves, or through one another) cannot go on saying "X". Each is
  // written again under a new name. The new names are all settled before any of them is written: kept motions may
  // refer to one another in a ring (a shuttle that left its mother ship, who later flew to the shuttle), and X's own
  // course may come back to X through them.
  const rename = new Map();
  const inUse = new Set();
  for (const o of [X, ...rest]) for (const n of keptRefsOf(o.motion)) inUse.add(n);
  for (const n of inUse) {
    const g = keptDef(n);
    if (g && refers(g.motion, id)) rename.set(n, keptName(`${n}|${nameX ?? id}|${X.name}`));
  }
  const K = { nameX, rename };
  const nowhere = () => null;
  if (raw) defineKept(nameX, X.name, mapped(raw, (x) => x, (n) => rename.get(n) ?? n));
  for (const [n, n2] of rename) defineKept(n2, keptDef(n).was, slimMotion(motionWithout(keptDef(n).motion, X, K, nowhere)));
  const where = (t) => {
    if (!raw || !Number.isFinite(t)) return null;
    try { return positionOf(id, t, ctx); } catch { return null; }
  };
  const changed = [];
  const out = rest.map((o) => {
    if (onOwn.has(o.id)) changed.push(o.id);
    if (!refers(o.motion, id)) return o;
    if (!onOwn.has(o.id)) changed.push(o.id);
    return { ...o, motion: slimMotion(motionWithout(o.motion, X, K, where)) };
  });
  return { objects: out, changed, onOwn };
}

// ---------------------------------------------------------------------------------------------- kept motions in the story

/** Placed at nothing at all: what is left of a reference to a deleted thing that had no place itself. */
const noPlace = (m) => isPlaced(m) && !m.parent && !m.parentMotion && !m.parentKeptId;

/**
 * The name for a kept motion that is written out in a story (the older form), with the motion kept under it.
 * `oldName`: the name that copy carried there, by which its own course referred to itself. (Such a name stood for a
 * newer text after every delete, so it cannot be used as it is: the new one is made from the name and the text.)
 */
function nameFor(motion, was, oldName) {
  if (oldName) {
    const name = keptName(`${oldName}|${was ?? ''}|${JSON.stringify(motion)}`);
    if (!keptDef(name)) { const to = (x) => (x === oldName ? name : x); defineKept(name, was, slimMotion(mapped(motion, to, to))); }
    return name;
  }
  const slim = slimMotion(motion);
  const name = keptName(`${was ?? ''}|${JSON.stringify(slim)}`);
  defineKept(name, was, slim);
  return name;
}

function slimStop(s) {
  if (!s) return s;
  let out = s;
  if (s.aborted) { const a = slimStop(s.aborted); if (a !== s.aborted) out = { ...out, aborted: a }; }
  if (!isHold(s) || !s.motion) return out;
  if (s.was != null && !noPlace(s.motion)) {
    const { motion: _m, keptId: _n, ...rest } = out;
    return { ...rest, keptId: nameFor(s.motion, s.was, s.keptId ?? null) };
  }
  const inner = slimMotion(s.motion);
  return inner === s.motion ? out : { ...out, motion: inner };
}

/**
 * A motion with every kept motion that is written out in it (the older form: copies, and copies inside copies) kept
 * under a name instead, once. Nothing moves: a name is worked out exactly as the copy was. A motion that holds none
 * comes back as it is, the same object.
 */
export function slimMotion(m) {
  if (!m) return m;
  if (isPlaced(m)) {
    if (m.parent || !m.parentMotion) return m;
    const { parentMotion: _m, parentKeptId: _n, ...rest } = m;
    return { ...rest, parentKeptId: nameFor(m.parentMotion, m.parentWas ?? null, m.parentKeptId ?? null) };
  }
  if (m.kind === 'route' && Array.isArray(m.stops)) {
    let same = true;
    const stops = m.stops.map((s) => { const x = slimStop(s); if (x !== s) same = false; return x; });
    return same ? m : { ...m, stops };
  }
  return m;
}

const validKept = (d) => !!d && typeof d === 'object' && !!d.motion && typeof d.motion === 'object'
  && ['orbit', 'colocated', 'lagrange', 'fixed', 'route'].includes(d.motion.kind) && (d.motion.kind !== 'route' || Array.isArray(d.motion.stops));

/**
 * A story that has just been read: its kept motions (`table`, name -> { was, motion }, as keptTable wrote it) are put
 * into this visit's register, and its objects come back with every kept motion by name (a story of the older form is
 * slimmed here). A name that already stands for something else in this visit (a file changed by hand) is given
 * another, for this story.
 * @returns {Object[]} the objects (those that needed no change, as they are)
 */
export function adoptKept(objects, table) {
  const rename = new Map();
  const entries = table && typeof table === 'object' && !Array.isArray(table) ? Object.entries(table).filter(([n, d]) => isKeptId(n) && validKept(d)) : [];
  for (const [n, d] of entries) {
    const g = keptDef(n);
    if (g && JSON.stringify(g.motion) !== JSON.stringify(d.motion)) rename.set(n, keptName(`${n}|${JSON.stringify(d.motion)}`));
  }
  const to = (n) => rename.get(n) ?? n;
  for (const [n, d] of entries) defineKept(to(n), d.was == null ? null : String(d.was), slimMotion(rename.size ? mapped(d.motion, to, to) : d.motion));
  return objects.map((o) => {
    let m = o.motion;
    // (A motion with copies nested thousands deep, which only a file made by hand can hold, is left as it is
    // written: reading a story never fails here. What the tool makes of such an object is as it was.)
    try { m = slimMotion(rename.size ? mapped(o.motion, to, to) : o.motion); } catch (err) { if (!(err instanceof RangeError)) throw err; }
    return m === o.motion ? o : { ...o, motion: m };
  });
}

/**
 * The kept motions a story's objects use (also those the kept motions use in their turn), as they are saved beside
 * the objects: { kept: { name: { was, motion } } }; or {} when the story uses none.
 */
export function keptTable(objects) {
  const kept = {};
  for (const o of objects) for (const n of keptRefsOf(o.motion)) {
    const g = kept[n] ? null : keptDef(n);
    if (g) kept[n] = { was: g.was, motion: g.motion };
  }
  return Object.keys(kept).length ? { kept } : {};
}

/**
 * For a merge, in which some objects are given new ids (`map`: old id -> new id): a motion whose own references have
 * been renamed already comes back with its kept motions seeing the new ids too. (A kept motion that referred to a
 * renamed object is written again under a new name.)
 */
export function remapKept(motion, map) {
  if (!map?.size) return motion;
  const rename = new Map();
  for (const n of keptRefsOf(motion)) {
    const g = keptDef(n);
    const hit = g ? [...new Set(referencedIds({ motion: g.motion }).filter((x) => map.has(x)))].sort() : [];
    if (hit.length) rename.set(n, keptName(`${n}|${hit.map((x) => `${x}>${map.get(x)}`).join('|')}`));
  }
  if (!rename.size) return motion;
  const id = (x) => map.get(x) ?? x, name = (n) => rename.get(n) ?? n;
  for (const [n, n2] of rename) defineKept(n2, keptDef(n).was, mapped(keptDef(n).motion, id, name));
  return mapped(motion, (x) => x, name);
}
