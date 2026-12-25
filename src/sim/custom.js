// Custom objects (ships, fleets, stations, bases, probes): motion models and evaluation. DESIGN.md §5 (+ v2, v3).
//
// Motion kinds: orbit · colocated · lagrange · fixed · route.
// Route legs (v3: per leg) fly as: thrust (constant-thrust rendezvous / intercept from the actual departure state,
// src/astro/maneuver.js, refined under gravity) · ballistic (Lambert + N-body) · brachistochrone (legacy straight
// line) · linear · drift (engines off, N-body coast).
// Route stops: a body / custom object (`ref`), a fixed point (`ref: null`, x, y, z), a waypoint (`kind: 'waypoint'`,
// x, y, z, vx, vy, vz: a snapshot of the ship's state where a course change or engine cut happened; `aborted` keeps
// the stop the cut leg was originally flying to, so the ship's history is unchanged), or a hold (`kind: 'hold'`,
// `motion`: a motion that is the stop's place). A command writes a hold as the first stop of an object that was not
// on a route (its previous motion). Deleting an object turns every stop that stood at it into a hold that keeps the
// deleted object's whole motion, a route included, and carries `was`, its name: a KEPT PLACE, which may stand
// anywhere in a route and is worked out exactly as the deleted object was (see "stand-ins" below, and
// src/sim/dependants.js).
// A stop's optional `leg` ({ profile, mode, accelG }) defines the leg arriving at it; otherwise the route's
// `profile` / `accelG` apply (v1/v2 routes).
// A ship in a fleet is a ship parked at that fleet: a stop with `ref` = the fleet and `joined: true`, from the date it
// joined to the date it left (or `{ kind: 'colocated', parent: fleet, joined: true }`: in it from the beginning). A
// fleet attached to another fleet is the same, one level up. `left: true` marks the place where one left its fleet;
// `leg.along` the rest of the trip the fleet was on when one left it (see "fleets" below and src/sim/fleets.js).
// Everything is heliocentric ecliptic J2000, AU, days, radians internally.
import { AU_KM, DEG, GM_SUN, G0_M_S2, mS2ToAuDay2, auDay2ToMS2 } from '../astro/constants.js';
import { vadd, vsub, vscale, vlen, vdist, vlerp, vcross, vnorm } from '../astro/vec3.js';
import { elementsToState, stateToElements, meanMotion } from '../astro/kepler.js';
import { lambert, propagateUniversal, brachistochroneFraction, brachistochroneTime } from '../astro/lambert.js';
import { lagrangePoint } from '../astro/lagrange.js';
import { interpolateSamples } from '../astro/nbody.js';
import { solveRendezvous, solveIntercept } from '../astro/maneuver.js';
import { hasBody, getState, getStateUncached, getPosition, getMu, getBody, perturberIdFor, restStops } from './ephemeris.js';
import { requestTrajectory, peekTrajectory, isTrajectoryPending, computeTrajectoryNow, trajGeneration, trajectoryKey, stateKey } from './trajectory.js';

/** How deep other modules follow references when they ask what a trip depends on (src/sim/upgradeRoutes.js, observer.js). */
export const MAX_DEPTH = 4;
/**
 * How long a chain of things placed at one another, or parked at one another, may be before it is given up. A circle
 * is caught exactly, long before this, by the two guards (customPosition and legData); this is only a last net.
 */
const CHAIN_LIMIT = 32;
/**
 * Half-step (days) for finite-difference velocities of custom objects (~8.6 s). The spec's 0.005 d would
 * under-read speeds in low orbits by ~4% (chord vs arc over a 56° arc of a 92-minute orbit).
 */
const FD_STEP = 1e-4;
/** How far ahead (days) the dashed drift path of a ship with its engines off is drawn. */
export const DRIFT_DRAW_DAYS = 3 * 365.25;

export const OBJECT_TYPES = ['ship', 'fleet', 'station', 'habitat', 'base', 'probe', 'other'];
export const TYPE_GLYPHS = { ship: '◆', fleet: '❖', station: '◎', habitat: '⊚', base: '⌂', probe: '✧', other: '●' };
export const MOTION_KINDS = ['orbit', 'colocated', 'lagrange', 'fixed', 'route'];
/** Object types that get a drive (and the command bar). */
export const DRIVE_TYPES = new Set(['ship', 'fleet', 'probe']);
export const DEFAULT_ACCEL_G = 0.3;
export const LEG_PROFILES = ['thrust', 'ballistic', 'brachistochrone', 'linear', 'drift'];

let versionCounter = 0;

/**
 * @typedef {Object} CustomContext
 * @property {Map<string, Object>} byId   custom objects by id
 * @property {number} version            bumps whenever the object set changes
 * @property {number} motionVersion      bumps only when a motion changes (what is remembered of trips is good for one of these)
 * @property {Map<string, string>} errors object id -> error message (cycles, missing references)
 * @property {Map<number, Map<string, number[]>>} posCache
 * @property {Map<string, Problem>} problems  the objects that are set aside (see below): object id -> why
 * @property {Map<string, Set<string>>} usedBy  object id -> the ids of the objects that refer to it
 * @property {Object[]} work  what is being worked out right now, outermost first: legs and positions (see legData)
 */

/**
 * Why an object is set aside.
 *
 * An object is SET ASIDE when where it is cannot be worked out: it is placed at, or travels to or from, something
 * that is no longer in the story; it refers to itself; it is part of a circle (A is placed at B and B at A; A's trip
 * ends at B and B's ends at A); or it depends on an object that is set aside. Such an object stays in the story and
 * is saved with it. It is not drawn, and nothing is ever worked out from it or for it: no position,
 * no leg, no background job. (Before, a missing reference was answered with the point [0, 0, 0], which is the centre
 * of the Sun, and trips were worked out from there. One such trip froze the tool for a minute at every opening.)
 * @typedef {Object} Problem
 * @property {'missing'|'self'|'circle'|'depends'|'chain'} kind
 * @property {string} why     the fact, as a clause without a full stop: "Ardent was placed at something that is no longer in this story"
 * @property {string} advice  what puts it right: "Edit Ardent and choose where it is."
 * @property {string} text    the whole message, in sentences
 * @property {string} [short] the fact as it reads after the object's name and a colon: "it was placed at something …"
 * @property {string[]} [ids] the members of a circle, each depending on the next
 */

/**
 * Create an evaluation context for a set of custom objects. The references between them are checked here, once,
 * without any arithmetic: see Problem.
 * @param {Object[]} objects
 * @param {CustomContext|null} [prev] the context before a change: when no object's motion has changed (a name, a colour,
 *   a faction, notes), every trip that has been worked out stays as it is, and is not looked at again
 * @returns {CustomContext}
 */
export function createContext(objects, prev = null) {
  const same = !!prev && !prev.problems.size && !prev.work?.length && sameMotions(prev.byId, objects);
  const version = ++versionCounter;
  const ctx = {
    byId: new Map(objects.map((o) => [o.id, o])), version, motionVersion: same ? prev.motionVersion : version, errors: new Map(), posCache: same ? prev.posCache : new Map(),
    problems: new Map(), usedBy: new Map(), work: [], provisional: 0, tentative: 0,
    /** the kept places that carry a name in this story (see keptIdFor): name -> stand-in */
    kept: new Map(),
  };
  for (const o of objects) namedKept(o.motion, (id, g) => { if (g && !ctx.kept.has(id)) ctx.kept.set(id, g); });
  findProblems(ctx);
  return ctx;
}

/** Are these the same objects, in the same order, each with the very same motion? */
function sameMotions(byId, objects) {
  if (byId.size !== objects.length) return false;
  let i = 0;
  for (const o of byId.values()) { const x = objects[i++]; if (x.id !== o.id || x.motion !== o.motion) return false; }
  return true;
}

/**
 * A context over the same objects with caches of its own (positions worked out under other rules, as the light-lag
 * view and the milestones do). What is set aside is shared: it is a fact about the story, not about a cache.
 */
export function derivedContext(ctx, extra = {}) {
  return { ...ctx, errors: new Map(), posCache: new Map(), ...extra };
}

/** Is this object set aside (see Problem)? */
export const isSetAside = (id, ctx) => ctx?.problems !== undefined && ctx.problems.has(id);
/** Why an object is set aside, or null. */
export const problemOf = (id, ctx) => ctx?.problems?.get(id) ?? null;
/** The point a set-aside object answers with when it is asked for a position all the same. Nothing is worked out from it. */
const NOWHERE = () => [0, 0, 0];

const problemListeners = new Set();
/** Be told when an object is found to be set aside while trips are being worked out (a circle). Returns a function that stops it. */
export function onProblems(fn) { problemListeners.add(fn); return () => problemListeners.delete(fn); }

function setProblem(ctx, id, p) {
  if (ctx.problems.has(id)) return false;
  // (`short`: the same fact as it reads after the object's name and a colon, without saying the name again)
  const name = ctx.byId.get(id)?.name;
  if (p.short == null && name) {
    if (p.why.startsWith(`${name} `)) p = { ...p, short: `it ${p.why.slice(name.length + 1)}` };
    else if (p.why.startsWith(`a stop of ${name}'s trip is ${name} itself`)) p = { ...p, short: 'a stop of its trip is the object itself' };
    else if (p.why.startsWith(`a stop of ${name}'s trip `)) p = { ...p, short: `a stop of its trip ${p.why.slice(`a stop of ${name}'s trip `.length)}` };
  }
  const text = `${p.why[0].toUpperCase()}${p.why.slice(1)}. It is still in your story and is saved with it, but it is not drawn and nothing is worked out for it until this is put right. ${p.advice}`;
  ctx.problems.set(id, { ...p, text });
  ctx.errors.set(id, `Set aside: ${p.why}`);
  return true;
}

/** Every object that refers to a set-aside object is set aside with it. */
function spreadProblems(ctx) {
  const queue = [...ctx.problems.keys()];
  while (queue.length) {
    const id = queue.pop();
    for (const user of ctx.usedBy.get(id) ?? []) {
      const o = ctx.byId.get(user);
      if (!o || ctx.problems.has(user)) continue;
      const on = nameOf(id, ctx);
      if (setProblem(ctx, user, { kind: 'depends', on: id, why: `${o.name} depends on ${on}, which is set aside`, advice: `Put ${on} right first.` })) queue.push(user);
    }
  }
}

/** "Ardent is placed at Bravo" / "Ardent's trip ends at Bravo": how object `a` depends on `bId`. */
function linkText(a, bId, ctx) {
  const b = nameOf(bId, ctx), m = a?.motion || {}, name = a?.name ?? 'It';
  if ((isJoined(m) && m.parent === bId) || (m.stops || []).some((s) => isJoined(s) && s.ref === bId)) return `${name} is ${a.type === 'fleet' ? 'attached to' : 'in'} ${b}`;
  if ((m.kind === 'orbit' || m.kind === 'colocated') && m.parent === bId) return `${name} is placed at ${b}`;
  if (m.kind === 'route') {
    const stops = m.stops || [];
    const at = (s) => !!s && (s.ref === bId || s.aborted?.ref === bId || (isHold(s) && s.motion?.parent === bId));
    if (at(stops[stops.length - 1])) return `${name}'s trip ends at ${b}`;
    const i = stops.findIndex(at);
    if (i === 0) return `${name}'s trip starts from ${b}`;
    if (i > 0) return `${name}'s trip stops at ${b}`;
  }
  return `${name} depends on ${b}`;
}

/** Set aside the members of a circle (each depends on the next, the last on the first), and all that depends on them. */
function markCircle(ctx, ids, how) {
  // (the stand-in of a deleted object can be part of a circle too: what is set aside for it are the objects that keep it)
  const all = ids.filter((id, k) => ids.indexOf(id) === k);
  const members = all.filter((id) => ctx.byId.has(id));
  for (const id of all) {
    if (ctx.byId.has(id)) continue;
    ctx.problems.set(id, { kind: 'circle', ids: all, why: 'it depends on itself', advice: '', text: '' }); // a stand-in or a draft: nothing more is asked of it
    for (const o of ctx.byId.values()) {
      if (!members.includes(o.id) && standInIdsOf(o.motion).includes(id)) members.push(o.id);
    }
  }
  if (!members.length) { ctx.posCache.clear(); return; }
  const links = members.map((id, k) => linkText(ctx.byId.get(id), members[(k + 1) % members.length], ctx));
  const placed = how === 'placed';
  const tail = members.length === 1 ? ', so it cannot be worked out'
    : placed ? (members.length === 2 ? ', so neither has a place' : ', so none of them has a place')
      : members.length === 2 ? ', so each waits for the other' : ', so they go round in a circle';
  const why = (links.length > 1 ? `${links.slice(0, -1).join(', ')} and ${links[links.length - 1]}` : links[0]) + tail;
  const advice = placed ? 'Edit one of them and choose another place.' : members.length === 1 ? 'Edit it and choose another stop.' : 'Give one of them another destination.';
  let fresh = false;
  for (const id of members) fresh = setProblem(ctx, id, { kind: 'circle', ids: members, why, advice }) || fresh;
  spreadProblems(ctx);
  ctx.posCache.clear();
  if (fresh && problemListeners.size) {
    if (!ctx.told) { ctx.told = true; queueMicrotask(() => { ctx.told = false; for (const fn of problemListeners) { try { fn(ctx); } catch { /* a listener must never stop the working out */ } } }); }
  }
}

/**
 * A figure of a motion that cannot be read, in words ("the size of its orbit"), or null when all can. A story's text
 * can be changed by hand, and a file can be damaged: an orbit of size 0, or a word where a number belongs, gave no
 * place at all, and nothing said why the object was missing from the picture. (A number written as text, "7000", is
 * read as that number, as it always was.)
 */
export function figureFault(m) {
  if (!m) return null;
  const num = (v) => (typeof v === 'number' ? Number.isFinite(v) : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)));
  const opt = (v) => v == null || num(v);
  if (m.kind === 'orbit') {
    if (!(num(m.aKm) && Number(m.aKm) > 0)) return 'the size of its orbit';
    if (!opt(m.e) || (m.e != null && !(Number(m.e) >= 0 && Number(m.e) < 1))) return 'the shape of its orbit';
    if (![m.iDeg, m.omDeg, m.wDeg, m.m0Deg].every(opt)) return 'an angle of its orbit';
    if (!opt(m.epochJd)) return 'the date its orbit is counted from';
    return null;
  }
  if (m.kind === 'colocated') return [m.lat, m.lon, m.altM].every(opt) ? null : 'its place on the ground';
  if (m.kind === 'lagrange') return m.point == null || /^L[1-5]$/.test(m.point) ? null : 'its balance point';
  if (m.kind === 'fixed') return [m.x, m.y, m.z].every(num) ? null : 'its place in space';
  if (m.kind === 'route') {
    if (!Array.isArray(m.stops)) return 'the stops of its trip';
    if (m.accelG != null && !(num(m.accelG) && Number(m.accelG) > 0)) return 'the acceleration of its drive';
    for (const s of m.stops) for (const x of [s, s?.aborted]) {
      if (x === undefined || (x === null && s !== null)) continue;
      if (!x || typeof x !== 'object') return 'a stop of its trip';
      if (!opt(x.arriveJd) || !opt(x.departJd)) return 'a date of its trip';
      if (!opt(x.parkAltKm)) return 'a height of its trip';
      if (x.leg?.accelG != null && !(num(x.leg.accelG) && Number(x.leg.accelG) > 0)) return 'the acceleration of its drive';
      if (isWaypoint(x)) { if (![x.x, x.y, x.z].every(num) || ![x.vx, x.vy, x.vz].every(opt)) return 'a point of its trip'; continue; }
      if (isHold(x)) { const inner = x.motion ? figureFault(x.motion) : null; if (inner) return inner; continue; }
      if (!x.ref && ![x.x, x.y, x.z].every(num)) return 'a point of its trip';
    }
  }
  return null;
}

/**
 * Has this motion, or a place kept inside it, no place at all: placed at nothing (no parent and no kept motion in its
 * stead)? That is what is left of a reference to a deleted object that could not be worked out itself.
 */
export function motionLost(m, seen = null) {
  if (!m) return false;
  // (a kept motion by its name: lost when nothing declares the name, or when what it declares is lost. Kept motions
  // may refer to one another in a ring, as the objects did: each is looked into once.)
  const named = (name) => {
    const g = keptDefs.get(name);
    if (!g) return true;
    seen ??= new Set();
    if (seen.has(name)) return false;
    seen.add(name);
    return motionLost(g.motion, seen);
  };
  if (m.kind === 'orbit' || m.kind === 'colocated') return m.parent ? false : m.parentMotion ? motionLost(m.parentMotion, seen) : m.parentKeptId ? named(m.parentKeptId) : true;
  const lostStop = (x) => isHold(x) && (x.motion ? motionLost(x.motion, seen) : x.keptId ? named(x.keptId) : false);
  if (m.kind === 'route') return (m.stops || []).some((s) => lostStop(s) || lostStop(s?.aborted));
  return false;
}

/** The references that can be judged without any arithmetic: something missing, itself, a circle of places. */
function findProblems(ctx) {
  if (!hasBody('sun')) return; // the catalogue of worlds is not loaded yet (the store's empty start): nothing to judge
  const custom = (id) => ctx.byId.has(id);
  for (const o of ctx.byId.values()) {
    const m = o.motion || {};
    const refs = referencedIds(o).filter((id) => id != null && id !== '');
    const own = directRefs(m);
    for (const r of refs) {
      if (hasBody(r) || !custom(r) || r === o.id) continue;
      if (!ctx.usedBy.has(r)) ctx.usedBy.set(r, new Set());
      ctx.usedBy.get(r).add(o.id);
    }
    const placed = m.kind === 'orbit' || m.kind === 'colocated';
    const lostStop = m.kind === 'route' && motionLost(m);
    const fault = figureFault(m);
    if (fault) {
      setProblem(ctx, o.id, { kind: 'figures', why: `${o.name} has a figure that cannot be read (${fault})`, advice: `Edit ${o.name} and enter it again.` });
    } else if (m.kind === 'lagrange') {
      if (!(hasBody(m.primary) && hasBody(m.secondary))) setProblem(ctx, o.id, { kind: 'missing', why: `${o.name} is at a balance point between two worlds, and one of the two is not a world of this tool`, advice: `Edit ${o.name} and choose where it is.` });
    } else if (own.includes(o.id)) {
      setProblem(ctx, o.id, placed
        ? { kind: 'self', why: `${o.name} is placed at itself`, advice: `Edit ${o.name} and choose where it is.` }
        : { kind: 'self', why: `a stop of ${o.name}'s trip is ${o.name} itself`, advice: `Edit ${o.name} and choose another stop.` });
    } else if (refs.some((r) => !hasBody(r) && !custom(r)) || keptRefsOf(m).some((r) => !ctx.kept.has(r) && !keptDefs.has(r)) || (placed && motionLost(m)) || lostStop) {
      setProblem(ctx, o.id, placed
        ? { kind: 'missing', why: `${o.name} was placed at something that is no longer in this story`, advice: `Edit ${o.name} and choose where it is.` }
        : { kind: 'missing', why: `a stop of ${o.name}'s trip is something that is no longer in this story`, advice: `Edit ${o.name} and choose another stop.` });
    }
  }
  // circles of things placed at one another (each object has at most one such parent, so a walk finds them)
  const parentOf = (o) => { const m = o.motion || {}; return (m.kind === 'orbit' || m.kind === 'colocated') && custom(m.parent) && m.parent !== o.id ? ctx.byId.get(m.parent) : null; };
  const seen = new Map(); // id -> 1 on the walk in hand, 2 finished
  for (const o of ctx.byId.values()) {
    const chain = [];
    let cur = o;
    while (cur && !seen.has(cur.id)) { seen.set(cur.id, 1); chain.push(cur.id); cur = parentOf(cur); }
    if (cur && seen.get(cur.id) === 1) markCircle(ctx, chain.slice(chain.indexOf(cur.id)), 'placed');
    for (const id of chain) seen.set(id, 2);
  }
  spreadProblems(ctx);
}

/**
 * Work out every trip once, so that a circle among trips is found now and not when it happens to be drawn. (A
 * circle of trips cannot be seen without working them out: A's trip may well end at B while B's started from A.)
 * @param {CustomContext} ctx
 * @param {string[]|null} [ids] only these objects (and nothing is lost by that: a change can only break the object
 *   changed and those that refer to it, see dependentsOf)
 * @returns {Map<string, Problem>} ctx.problems
 */
export function checkTrips(ctx, ids = null) {
  const list = ids ? ids.map((id) => ctx.byId.get(id)).filter(Boolean) : [...ctx.byId.values()];
  for (const o of list) {
    const m = o.motion;
    if (m?.kind !== 'route' || !Array.isArray(m.stops) || !m.stops.length) continue;
    const times = [m.stops[0].departJd ?? m.stops[0].arriveJd, m.stops[m.stops.length - 1].arriveJd ?? m.stops[m.stops.length - 1].departJd];
    for (const s of m.stops) if (isJoined(s)) times.push(s.arriveJd, s.departJd != null ? s.departJd - 1e-6 : null); // (a stay in a fleet: at both its ends)
    for (const t of times) if (Number.isFinite(t) && !ctx.problems.has(o.id)) customPosition(o, t, ctx, 0);
    for (let i = 0; i < m.stops.length - 1 && !ctx.problems.has(o.id); i++) {
      if (m.stops[i].departJd == null || m.stops[i + 1].arriveJd == null) continue;
      legData(o, i, ctx, 0);
    }
  }
  return ctx.problems;
}

/**
 * Would this object be set aside if it were saved as it is (see Problem)? It is tried in a copy of the story, so
 * nothing in the story on screen is touched. Used before saving a form and before setting a course, so that a circle
 * is refused with its reason instead of being made.
 * @param {Object} candidate the object as it would be saved (its id may be new)
 * @param {Object[]} objects the story's objects now
 * @returns {(Problem & {root:Problem})|null} root: the problem at the bottom of it (its own, unless it only depends on
 *   another object that has one)
 */
export function problemIfSaved(candidate, objects) {
  const list = objects.some((o) => o.id === candidate.id) ? objects.map((o) => (o.id === candidate.id ? candidate : o)) : [...objects, candidate];
  const ctx = createContext(list);
  if (!ctx.problems.has(candidate.id)) checkTrips(ctx, [candidate.id, ...dependentsOf(candidate.id, ctx)]);
  const p = ctx.problems.get(candidate.id) ?? null;
  if (!p) return null;
  // the fault itself, when this object only depends on the one that has it (so that the reason given is the true one)
  let root = p;
  for (let k = 0; k < 50 && root.kind === 'depends' && ctx.problems.get(root.on); k++) root = ctx.problems.get(root.on);
  return { ...p, root };
}

/** The ids of every object that refers to `id`, directly or through others (not `id` itself). */
export function dependentsOf(id, ctx) {
  const out = new Set(), queue = [id];
  while (queue.length) for (const user of ctx.usedBy?.get(queue.pop()) ?? []) if (user !== id && !out.has(user)) { out.add(user); queue.push(user); }
  return [...out];
}

function jdCache(ctx, jd) {
  // A place remembered for a date may rest on a trip (a ship drifting on after its trip, one docked at a ship under
  // way). When the worked-out answer of any trip arrives, what was remembered is dropped. (The page also clears it a
  // frame later; until then, and in anything that does not run in the page, a trip set up in between took its
  // target's place at its own departure date from before that answer, and was then worked out as another trip.)
  const gen = trajGeneration();
  if (ctx.posGen !== gen) { ctx.posGen = gen; if (ctx.posCache.size) ctx.posCache.clear(); }
  let m = ctx.posCache.get(jd);
  if (!m) {
    m = new Map();
    ctx.posCache.set(jd, m);
    if (ctx.posCache.size > 32) ctx.posCache.delete(ctx.posCache.keys().next().value);
  }
  return m;
}

/** True if `id` names a natural body or a custom object in ctx. */
export function idExists(id, ctx) {
  return hasBody(id) || ctx.byId.has(id);
}

/** Display name for any id. */
export function nameOf(id, ctx) {
  if (id == null) return 'fixed point';
  const b = getBody(id);
  if (b) return b.name;
  const o = ctx?.byId.get(id);
  return o ? o.name : 'something no longer in the story';
}

/** Display name of a route stop. */
export function nameOfStop(stop, ctx) {
  if (!stop) return '—';
  if (stop.ref) return nameOf(stop.ref, ctx);
  if (stop.was) return `where ${stop.was} was`; // the place of something that has been deleted since
  if (isWaypoint(stop)) return 'course change';
  if (isHold(stop)) return `start (${stop.motion ? motionSummary({ motion: stop.motion }, ctx).toLowerCase() : 'previous motion'})`;
  return 'point in space';
}

/** Whether a custom object exists (is shown) at jd. */
export function existsAt(obj, jd) {
  if (obj.existsFromJd != null && jd < obj.existsFromJd) return false;
  if (obj.existsUntilJd != null && jd > obj.existsUntilJd) return false;
  return true;
}

/**
 * The drive of an object: `{ kind: 'torch', accelG }` | `{ kind: 'coast' }` | null (stations, bases, habitats,
 * `drive: { kind: 'none' }`). Ships, fleets and probes saved before v3 infer it from their route
 * (brachistochrone at X g -> torch X g; ballistic -> coast; otherwise torch at 0.3 g).
 */
export function driveOf(obj) {
  if (!obj) return null;
  const d = obj.drive;
  if (d?.kind === 'torch') return { kind: 'torch', accelG: d.accelG > 0 ? d.accelG : DEFAULT_ACCEL_G };
  if (d?.kind === 'coast') return { kind: 'coast' };
  if (d?.kind === 'none' || !DRIVE_TYPES.has(obj.type)) return null;
  const m = obj.motion;
  if (m?.kind === 'route') {
    if (m.profile === 'ballistic') return { kind: 'coast' };
    if ((m.profile === 'brachistochrone' || m.profile === 'thrust') && m.accelG > 0) return { kind: 'torch', accelG: m.accelG };
  }
  return { kind: 'torch', accelG: DEFAULT_ACCEL_G };
}

// ------------------------------------------------------------------ stops

export const isWaypoint = (s) => s?.kind === 'waypoint';
export const isHold = (s) => s?.kind === 'hold';

// ------------------------------------------------------------------ fleets
//
// What the working out of positions needs to know of fleets: which stops are stays in one, and what a fleet is doing at
// a date, seen through the fleets it may itself be attached to. Everything else about them is in src/sim/fleets.js.

/** Is this motion, or this stop, a stay in a fleet (a ship's), or with a fleet (an attached fleet's)? */
export const isJoined = (x) => !!x && x.joined === true && !!(x.ref || x.parent);

/**
 * What the thing that carries `id` is doing at a date: the fleet itself, or the one it is attached to, and so on up.
 * @returns {{kind:'leg', obj:Object, leg:number} | {kind:'drift', obj:Object} | {kind:'place', obj:Object, stop:Object|null} | null}
 *   leg: under way on that leg of obj's route; drift: its engines are off; place: at rest (stop: the stop of its route it
 *   is at, null when it has no route); null: it has no place
 */
export function carrierAt(id, jd, ctx, depth = 0) {
  const o = objectOf(id, ctx);
  if (!o || depth > CHAIN_LIMIT || isSetAside(o.id, ctx)) return null;
  const m = o.motion || {};
  if (m.kind !== 'route') return isJoined(m) ? carrierAt(m.parent, jd, ctx, depth + 1) : { kind: 'place', obj: o, stop: null };
  const ph = routePhase(m, jd);
  if (ph.kind === 'invalid') return null;
  if (ph.kind === 'transit') return legSpec(m, ph.leg).profile === 'drift' ? { kind: 'drift', obj: o } : { kind: 'leg', obj: o, leg: ph.leg };
  const s = m.stops[ph.stop];
  if (isJoined(s)) return carrierAt(s.ref, jd, ctx, depth + 1);
  if (ph.kind === 'arrived' && terminalDrift(o, ctx, depth)) return { kind: 'drift', obj: o };
  // (a stay in a fleet that has been deleted since, whose course is kept: it goes on being carried by that)
  if (s?.atWorld && s.keptId) return carrierAt(s.keptId, jd, ctx, depth + 1);
  return { kind: 'place', obj: o, stop: s };
}

/** Do two stops name the same place (whatever their dates)? */
function samePlaceStop(a, b) {
  if (!a || !b) return false;
  if (a.ref || b.ref) return a.ref === b.ref;
  if ((a.kind ?? null) !== (b.kind ?? null) || (a.keptId ?? null) !== (b.keptId ?? null)) return false;
  return a.keptId ? true : JSON.stringify([a.x, a.y, a.z, a.motion ?? null]) === JSON.stringify([b.x, b.y, b.z, b.motion ?? null]);
}

/**
 * The leg that a leg marked `along` is the rest of: the trip the fleet was on when the ship left it from stop A, bound
 * for B. Null when the fleet was not on such a trip at that moment (its course has been changed since): the leg is then
 * worked out as any other, from where the fleet was.
 */
export function alongLeg(A, B, ctx) {
  const id = A?.ref && !hasBody(A.ref) ? A.ref : isKeptPlace(A) ? A.keptId ?? null : null;
  if (!id || A.departJd == null || !B?.leg?.along) return null;
  const c = carrierAt(id, A.departJd, ctx);
  if (c?.kind !== 'leg') return null;
  const m = c.obj.motion, end = m.stops[c.leg + 1].aborted ?? m.stops[c.leg + 1];
  const theirs = legSpec(m, c.leg);
  return samePlaceStop(end, B) && theirs.profile === B.leg.profile && theirs.mode === (B.leg.mode ?? 'rendezvous') && (theirs.accelG ?? null) === (B.leg.accelG ?? null) ? c : null;
}

// ------------------------------------------------------------------ stand-ins for deleted objects
//
// When an object is deleted, its whole motion is kept, ONCE, under a name, and whatever referred to the object says
// that name in its place:
//   a stop     { ref: null, kind: 'hold', was: 'Gateway Station', keptId: 'gone:1x2y3z' }
//   a parent   { kind: 'orbit', parent: null, parentWas: 'Gateway Station', parentKeptId: 'gone:1x2y3z', aKm, ... }
// The motion kept under a name is worked out as an object of its own, the STAND-IN, through the very code that worked
// the deleted object out (customPosition, routeState, legData), so that "where Gateway Station was" is, at every date
// and to the last bit, where Gateway Station would be.
//
// What a name stands for never changes: when a kept motion has to say something else (the next object is deleted, and
// it referred to that one), it is written again under another name, and whatever used the old name is given the new
// one (src/sim/dependants.js). So one register (keptDefs) serves every version of every story of a visit: the one on
// screen, the ones undo goes back to, a file being read. A story is saved with the kept motions its objects use, in a
// table of its own beside the objects (keptTable there), and they are put back into the register when it is read.
//
// (Before this, each stop carried a copy of the motion itself: { ..., was, motion: { ... } }, and a parent
// `parentMotion`. Ships that called at one another several times then held copies inside copies, three times as much
// at every delete, until the story could not be saved. Those forms are still read, and are worked out as they were;
// a story that holds them is rewritten into names when it is opened: slimMotion in src/sim/dependants.js.)

const standInByMotion = new WeakMap();
const standInById = new Map();
/** The kept motions of this visit, by name: name -> stand-in. Nothing is ever changed or taken out. */
const keptDefs = new Map();
/** The stand-in kept under a name, or null. */
export const keptDef = (name) => keptDefs.get(name) ?? null;
/**
 * Keep a motion under a name, for good. (A name that is taken keeps what it has: by the way names are made, that is
 * the same motion.) Returns the stand-in: { id: name, name: 'where X was', was, motion, standIn: true }.
 */
export function defineKept(name, was, motion) {
  let g = keptDefs.get(name);
  if (!g) {
    g = { id: name, name: was ? `where ${was} was` : 'the place of a deleted object', was: was ?? null, motion, standIn: true };
    keptDefs.set(name, g);
  }
  return g;
}
/** A name for a kept motion, made from a text that says all it depends on. */
export const keptName = (text) => `${KEPT_PREFIX}${textHash(text)}`;
function textHash(s) {
  let a = 0x811c9dc5, b = 0x1b873593;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = (Math.imul(b ^ (b >>> 15), 0x85ebca6b) + c) | 0; }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}
/** A stored kept place as the draft of a stop (see resolveRoute). */
function keptDraft(raw, routeProfile) {
  const profile = raw.leg?.profile ?? routeProfile;
  const flyby = !!raw.flyby || (raw.arriveJd != null && raw.arriveJd === raw.departJd);
  return {
    ref: null, kept: { motion: raw.motion, was: raw.was, keptId: raw.keptId ?? null }, atWorld: raw.atWorld === true, x: '', y: '', z: '',
    arriveStr: profile === 'thrust' || raw.arriveJd == null ? '' : String(raw.arriveJd),
    departStr: flyby || raw.departJd == null ? '' : String(raw.departJd),
    parkAltStr: raw.parkAltKm != null ? String(raw.parkAltKm) : '', flyby, leg: raw.leg ?? null,
  };
}

/** Ids of stand-ins begin with this; no object of a story has such an id. */
const KEPT_PREFIX = 'gone:'; // (a function declaration above uses it: it is only called after this line has run)
/** Is this the id of a kept place (a stand-in), not of an object of the story? */
export const isKeptId = (id) => typeof id === 'string' && id.startsWith(KEPT_PREFIX);
/**
 * The stand-in for a motion written out in the story itself (the older form, and a few small ones: the place a ship
 * started from, once that was beside something deleted): { id, name, motion, standIn: true }. `keptId`: the name
 * that copy carries in an older story, whose own course referred to itself by it; without one, the id is made from
 * what the motion says.
 */
export function standInOf(motion, was = null, keptId = null) {
  let g = standInByMotion.get(motion);
  if (g) return g;
  const id = keptId ?? `${KEPT_PREFIX}${textHash(JSON.stringify(motion))}`;
  // (a named one is made for each copy of the motion: the same name may stand for a newer text of it in another
  // version of the story, an undo away)
  g = keptId ? null : standInById.get(id);
  if (!g) {
    g = { id, name: was ? `where ${was} was` : 'the place of a deleted object', motion, standIn: true };
    standInById.delete(id);
    standInById.set(id, g);
    if (standInById.size > 4000) standInById.delete(standInById.keys().next().value);
  }
  standInByMotion.set(motion, g);
  return g;
}
/** Is this stop the kept place of a deleted object (by name, or in the older form with the motion written out)? */
export const isKeptPlace = (s) => isHold(s) && s.was != null && (!!s.motion || !!s.keptId);
/** The stand-in a kept place stands at, or null (no kept place, or a name that nothing in this visit declares). */
export const stopStandIn = (s) => (!isKeptPlace(s) ? null : s.motion ? standInOf(s.motion, s.was, s.keptId ?? null) : keptDefs.get(s.keptId) ?? null);
/** The stand-in a motion is placed at, when that is the place of a deleted object; or null. */
export const parentStandIn = (m) => (!m || m.parent ? null : m.parentMotion ? standInOf(m.parentMotion, m.parentWas, m.parentKeptId ?? null)
  : m.parentKeptId ? keptDefs.get(m.parentKeptId) ?? null : null);
/** Has this kept place (a stop) no place at all: nothing declares its name, or what is kept cannot be placed? */
export const keptPlaceLost = (s) => isKeptPlace(s) && motionLost({ kind: 'route', stops: [{ ...s, aborted: undefined }] });
/** Is this motion placed at the kept place of a deleted object (whether or not that place can be worked out)? */
export const hasKeptParent = (m) => !!m && !m.parent && (!!m.parentMotion || !!m.parentKeptId);
/** One of the user's objects, or the stand-in of a deleted one, by id. */
export const objectOf = (id, ctx) => ctx.byId.get(id) ?? ctx.kept?.get(id) ?? standInById.get(id) ?? keptDefs.get(id) ?? null;
/** Every named kept place inside a motion, at any depth: visit(keptId, stand-in). */
function namedKept(m, visit, depth = 0) {
  if (!m || depth > 40) return;
  if ((m.kind === 'orbit' || m.kind === 'colocated') && !m.parent && m.parentMotion) {
    if (m.parentKeptId) visit(m.parentKeptId, parentStandIn(m));
    namedKept(m.parentMotion, visit, depth + 1);
  }
  if (m.kind === 'route') for (const s of m.stops || []) for (const x of [s, s?.aborted]) {
    if (!isHold(x) || !x.motion) continue;
    if (x.keptId && isKeptPlace(x)) visit(x.keptId, stopStandIn(x));
    namedKept(x.motion, visit, depth + 1);
  }
}
/** The ids of every stand-in a motion uses, at any depth (also those the kept motions use in their turn). */
function standInIdsOf(m) {
  const out = [], seen = new Set();
  const into = (g) => { out.push(g.id); if (!seen.has(g)) { seen.add(g); walk(g.motion); } }; // (kept motions may refer to one another in a ring)
  const walk = (mm) => {
    if (!mm) return;
    const p = parentStandIn(mm);
    if (p) into(p);
    if (mm.kind === 'route') for (const s of mm.stops || []) for (const x of [s, s?.aborted]) {
      if (!isHold(x)) continue;
      const g = stopStandIn(x);
      if (g) into(g);
      else if (x.motion) walk(x.motion);
    }
  };
  walk(m);
  return out;
}
/** Has this placed motion something to be placed at (an object, a world, or a kept motion)? */
const hasParent = (m, ctx) => (m.parent ? idExists(m.parent, ctx) : !!parentStandIn(m));
/** Where the thing a motion is placed at is, or null. */
export function parentPosition(m, jd, ctx, depth = 0) {
  if (m.parent) return positionOf(m.parent, jd, ctx, depth);
  const g = parentStandIn(m);
  return g ? customPosition(g, jd, ctx, depth) : null;
}
function parentVelocity(m, jd, ctx, depth) {
  if (m.parent) return velocityOf(m.parent, jd, ctx, depth);
  const g = parentStandIn(m);
  return g ? objectVelocity(g, jd, ctx, depth) : [0, 0, 0];
}
/** The name of what a motion is placed at: a world, an object, or "where Gateway Station was". */
export const parentName = (m, ctx) => (m.parent ? nameOf(m.parent, ctx) : m.parentWas ? `where ${m.parentWas} was` : nameOf(m.parent, ctx));
/**
 * "at Mars", but "where Gateway Station was": the place of a deleted thing is named by a clause, and takes no "at".
 * One wording for it everywhere: "Parked where Gateway Station was", "arrives where Gateway Station was", "keeping its
 * distance from where Gateway Station was". (It read "Parked at where", "arrives at where", "Holding formation with where".)
 */
export const atPlace = (name) => (/^where /.test(name) ? name : `at ${name}`);
/** Is this motion placed at the place of a deleted thing (its name is then "where X was")? */
export const atKeptPlace = (m) => !!m && !m.parent && m.parentWas != null;
const isZero = (v) => !v || (v[0] === 0 && v[1] === 0 && v[2] === 0);

/**
 * State of a waypoint stop at t: the stored snapshot at its epoch (arrival), propagated as a two-body coast for other
 * times (a waypoint with zero velocity holds its position).
 */
export function waypointState(s, t) {
  const r0 = [+s.x || 0, +s.y || 0, +s.z || 0], v0 = [+s.vx || 0, +s.vy || 0, +s.vz || 0];
  const t0 = s.arriveJd ?? s.departJd ?? t;
  if (t === t0 || isZero(v0)) return { r: r0, v: v0 };
  return propagateUniversal(r0, v0, t - t0, GM_SUN);
}

/**
 * Heliocentric position of any id (natural body or custom object).
 * @returns {number[]|null}
 */
export function positionOf(id, jd, ctx, depth = 0) {
  if (hasBody(id)) return getPosition(id, jd);
  const obj = objectOf(id, ctx);
  if (!obj) return null;
  return customPosition(obj, jd, ctx, depth);
}

/**
 * Heliocentric velocity (AU/day) of any id. Custom objects use analytic velocities where the motion has them
 * (orbits, co-location, route legs, drift) and a central finite difference otherwise.
 */
export function velocityOf(id, jd, ctx, depth = 0) {
  if (hasBody(id)) return getState(id, jd).v;
  const obj = objectOf(id, ctx);
  return obj ? objectVelocity(obj, jd, ctx, depth) : [0, 0, 0];
}
function objectVelocity(obj, jd, ctx, depth) {
  if (depth > CHAIN_LIMIT || isSetAside(obj.id, ctx)) return [0, 0, 0];
  if (obj.motion?.kind === 'route') return routeState(obj, jd, ctx, depth).v;
  return motionVelocity(obj.motion || {}, jd, ctx, depth, obj.id);
}

/** Velocity of a non-route motion. */
function motionVelocity(m, jd, ctx, depth, ownerId) {
  if (m.kind === 'orbit' && hasParent(m, ctx)) {
    const { el, mu } = orbitMotionElements(m);
    return vadd(parentVelocity(m, jd, ctx, depth + 1), elementsToState(el, mu, jd).v);
  }
  if (m.kind === 'colocated' && hasParent(m, ctx)) return parentVelocity(m, jd, ctx, depth + 1);
  if (m.kind === 'fixed') return [0, 0, 0];
  const o = { id: ownerId, motion: m };
  const a = computePosition(o, jd + FD_STEP, ctx, depth), b = computePosition(o, jd - FD_STEP, ctx, depth);
  return vscale(vsub(a, b), 1 / (2 * FD_STEP));
}

/** GM (AU^3/day^2) usable as an orbit centre. Custom objects have negligible gravity (0). */
export function muOf(id) {
  return hasBody(id) ? getMu(id) : 0;
}

/** Kepler elements object for an `orbit` motion. */
export function orbitMotionElements(m) {
  const mu = muOf(m.parent);
  const a = m.aKm / AU_KM;
  return {
    el: { a, e: m.e ?? 0, i: (m.iDeg ?? 0) * DEG, om: (m.omDeg ?? 0) * DEG, w: (m.wDeg ?? 0) * DEG, M: (m.m0Deg ?? 0) * DEG,
      epoch: m.epochJd ?? 2451545.0, n: mu > 0 ? meanMotion(a, mu) : 0 },
    mu,
  };
}

function flag(ctx, id, msg) {
  if (!ctx.errors.has(id)) ctx.errors.set(id, msg);
}

/** Position of a route stop at time t. */
function stopPosition(stop, t, ctx, depth, ownerId) {
  if (stop.ref) {
    const p = positionOf(stop.ref, t, ctx, depth + 1);
    if (!p) { flag(ctx, ownerId, `Route stop references a missing object (${stop.ref})`); return [0, 0, 0]; }
    if (ctx.errors.has(stop.ref) && !hasBody(stop.ref)) flag(ctx, ownerId, `Depends on ${nameOf(stop.ref, ctx)}, which has an error`);
    return p;
  }
  if (isWaypoint(stop)) return waypointState(stop, t).r;
  const g = stopStandIn(stop);
  if (g) return customPosition(g, t, ctx, depth + 1); // (exactly as positionOf did for the object that was deleted)
  if (isHold(stop)) return stop.motion ? computePosition({ id: ownerId, motion: stop.motion }, t, ctx, depth + 1) : [0, 0, 0];
  return [Number(stop.x) || 0, Number(stop.y) || 0, Number(stop.z) || 0];
}

function stopVelocity(stop, t, ctx, depth, ownerId = '') {
  if (stop.ref) return velocityOf(stop.ref, t, ctx, depth + 1);
  if (isWaypoint(stop)) return waypointState(stop, t).v;
  const g = stopStandIn(stop);
  if (g) return objectVelocity(g, t, ctx, depth + 1);
  if (isHold(stop)) return stop.motion ? motionVelocity(stop.motion, t, ctx, depth + 1, ownerId) : [0, 0, 0];
  return [0, 0, 0];
}

/** Heliocentric state of a ship sitting at a route stop at time t: { r, v }. */
export function stopStateOf(stop, t, ctx, depth = 0, ownerId = '') {
  if (stop.ref && hasBody(stop.ref)) { const s = getState(stop.ref, t); return { r: s.r, v: s.v }; }
  if (isWaypoint(stop)) return waypointState(stop, t);
  return { r: stopPosition(stop, t, ctx, depth, ownerId), v: stopVelocity(stop, t, ctx, depth, ownerId) };
}

/**
 * Natural body whose frame (and gravity) a stop reference sits in: a natural body itself, or the body a custom
 * object orbits / is co-located with (followed through chains of custom objects). Null for Lagrange points,
 * fixed points, route-kind objects and anything else.
 * @returns {string|null}
 */
export function stopFrameBody(ref, ctx, depth = 0) {
  if (!ref || depth > MAX_DEPTH) return null;
  if (hasBody(ref)) return ref;
  return motionFrameBody(objectOf(ref, ctx)?.motion, ctx, depth);
}
/** The same for a motion at depth `depth` (a kept parent counts as one more object in the chain, as it did when it existed). */
function motionFrameBody(m, ctx, depth) {
  const rest = restStops(m); // (a ship that has only joined and left fleets where it was)
  if (rest) {
    if (depth + 1 > MAX_DEPTH) return null;
    const of = (s) => (s.ref ? stopFrameBody(s.ref, ctx, depth + 1) : motionFrameBody((stopStandIn(s) ?? s).motion, ctx, depth + 1)), first = of(rest[0]);
    return rest.every((s) => of(s) === first) ? first : null;
  }
  if (m?.kind !== 'orbit' && m?.kind !== 'colocated') return null;
  const g = parentStandIn(m);
  if (!g) return stopFrameBody(m.parent, ctx, depth + 1);
  return depth + 1 > MAX_DEPTH ? null : motionFrameBody(g.motion, ctx, depth + 1);
}

/**
 * A STOP AT A FLEET THAT STANDS AT A WORLD is a stop at that world. So it is for a ship that was in the fleet (`joined`), and for a trip
 * to a fleet (`atWorld`, written by the commands): the trip leaves the world, or arrives there, and is worked out as if the fleet
 * were not between. (Without that the world's own pull at the very place the ship starts from is reckoned in, no exact course is
 * found, and the ship flies a rough one.) Which world, depends on the date: the fleet moves. A stop at any other object, and
 * every stop saved before fleets held ships, is without such a mark and is worked out as it always was.
 * @returns {Object|null|undefined} the stop the fleet is at on that date; null: at none, it is under way; undefined: not such a stop
 */
export function berthOf(stop, jd, ctx) {
  if (!stop || !(stop.joined === true || stop.atWorld === true)) return undefined;
  const t = jd ?? stop.departJd ?? stop.arriveJd, id = stop.ref ?? stop.keptId ?? stop.motion?.parent ?? stop.motion?.parentKeptId ?? null;
  if (!id || t == null || hasBody(id)) return undefined;
  const c = carrierAt(id, t, ctx);
  if (c?.kind === 'place') return c.stop ?? { ref: null, kind: 'hold', motion: c.obj.motion };
  if (c?.kind !== 'leg') return null;
  // (at the very moment it sets out it is still there, and at the very moment it arrives it is there already)
  const A = c.obj.motion.stops[c.leg], B = c.obj.motion.stops[c.leg + 1];
  return A.departJd === t ? A : !B.aborted && B.arriveJd === t ? B : null;
}

/**
 * stopFrameBody for a whole stop (hold stops in orbit about / co-located with a body use that body). `jd`: the date, for a stop at a
 * fleet (see berthOf); without it the date the stop is left, or else reached.
 */
export function stopFrameBodyOf(stop, ctx, jd = null, depth = 0) {
  if (!stop) return null;
  const berth = depth < 8 ? berthOf(stop, jd, ctx) : undefined;
  if (berth !== undefined) return stopFrameBodyOf(berth, ctx, jd ?? stop.departJd ?? stop.arriveJd, depth + 1);
  if (stop.ref) return stopFrameBody(stop.ref, ctx);
  const g = stopStandIn(stop);
  if (g) return motionFrameBody(g.motion, ctx, 0);
  const m = isHold(stop) ? stop.motion : null;
  if (m?.kind === 'orbit' || m?.kind === 'colocated') return stopFrameBody(m.parent, ctx);
  return null;
}

/**
 * Velocity that hyperbolic excess speeds are measured against at a stop: the frame body's heliocentric velocity
 * (so a station in low orbit reports v∞ relative to its planet, not to its own orbital motion), otherwise the
 * stop's own velocity (zero for a fixed point, the stored velocity for a waypoint).
 */
export function stopFrameVelocity(stop, t, ctx, depth = 0) {
  const b = stopFrameBodyOf(stop, ctx, t);
  if (b) return getState(b, t).v;
  return stopVelocity(stop, t, ctx, depth);
}

/** Perturber whose gravity is switched off near this stop (patched-conic endpoint), or null. `jd`: the date the leg leaves it, or arrives. */
export function stopPerturberId(stop, ctx, jd = null, depth = 0) {
  const look = (id) => objectOf(id, ctx);
  const berth = depth < 8 ? berthOf(stop, jd, ctx) : undefined;
  if (berth !== undefined) return stopPerturberId(berth, ctx, jd ?? stop.departJd ?? stop.arriveJd, depth + 1);
  if (stop?.ref) return perturberIdFor(stop.ref, look);
  const g = stopStandIn(stop);
  if (g) return perturberIdFor(g.id, look);
  const m = isHold(stop) ? stop.motion : null;
  if (!m) return null;
  if (m.kind === 'orbit' || m.kind === 'colocated') return perturberIdFor(m.parent, look);
  if (m.kind === 'lagrange') return perturberIdFor(m.primary === 'sun' ? m.secondary : m.primary, look);
  return null;
}

/** The perturbers at the two ends of a leg from A, left at t0, to B, reached at t1. */
export const legEndpoints = (A, t0, B, t1, ctx) => [...new Set([stopPerturberId(A, ctx, t0), stopPerturberId(B, ctx, t1)].filter(Boolean))];

/** True when stop i of a route is a zero-dwell intermediate stop (arrival == departure) at a body: a flyby. */
export function isFlybyStop(stops, i) {
  const s = stops?.[i];
  return !!s && !s.left && !isWaypoint(s) && (!isHold(s) || isKeptPlace(s)) && i > 0 && i < stops.length - 1 && s.arriveJd != null && s.arriveJd === s.departJd;
}

/**
 * Target function { r, v } (heliocentric) of a destination stop for the maneuver solvers.
 * @returns {(jd:number) => {r:number[], v:number[]}}
 */
export function stopTargetFn(stop, ctx) {
  if (stop.ref && hasBody(stop.ref)) { const id = stop.ref; return (t) => getStateUncached(id, t); }
  if (stop.ref) { const id = stop.ref; return (t) => ({ r: positionOf(id, t, ctx) ?? [0, 0, 0], v: velocityOf(id, t, ctx) }); }
  if (isWaypoint(stop)) return (t) => waypointState(stop, t);
  // the kept place of a deleted object: asked exactly as that object was
  const g = stopStandIn(stop);
  if (g) return (t) => ({ r: customPosition(g, t, ctx, 0), v: objectVelocity(g, t, ctx, 0) });
  if (isHold(stop) && stop.motion) { const m = stop.motion; return (t) => ({ r: computePosition({ id: '', motion: m }, t, ctx, 1), v: motionVelocity(m, t, ctx, 1, '') }); }
  const r = [Number(stop.x) || 0, Number(stop.y) || 0, Number(stop.z) || 0];
  return () => ({ r, v: [0, 0, 0] });
}

// ------------------------------------------------------------------ legs

/**
 * Definition of leg i (stop i -> stop i+1): { profile, mode: 'rendezvous'|'intercept', accelG }. The arriving stop's
 * `leg` (or, for a cut leg, the leg of the stop it was originally flying to) wins over the route defaults.
 */
export function legSpec(m, i) {
  const B = m.stops?.[i + 1];
  const L = (B?.aborted ?? B)?.leg;
  if (L?.profile && LEG_PROFILES.includes(L.profile)) {
    return { profile: L.profile, mode: L.mode === 'intercept' ? 'intercept' : 'rendezvous', accelG: L.accelG ?? m.accelG ?? null };
  }
  return { profile: m.profile ?? 'linear', mode: 'rendezvous', accelG: m.accelG ?? null };
}

/** True when a stop's position can change with other objects' trajectories (custom references). */
function stopDynamic(stop, ctx) {
  if (!stop) return false;
  if (stop.ref) return !hasBody(stop.ref);
  if (isKeptPlace(stop)) return true; // (as the deleted object was: one of the user's objects)
  if (isHold(stop)) return (stop.motion?.parent && !hasBody(stop.motion.parent)) || hasKeptParent(stop.motion) || false;
  return false;
}

/**
 * Constant-thrust leg setup: kinematic (gravity-free) solution from the departure state `dep` at t0 to stop B, and
 * the parameters of the gravity-refinement job (cache key built from the stop data).
 * @param {string[] | ((arriveJd:number) => string[])} endpointIds the perturbers at its ends (legEndpoints), or a function that gives
 *   them for the date of arrival, which is only known here
 * @returns {{a:number, kin:Object, targetFn:Function, params:Object|null}}
 */
export function thrustSetup(dep, t0, B, spec, endpointIds, ctx) {
  const a = mS2ToAuDay2((spec.accelG > 0 ? spec.accelG : DEFAULT_ACCEL_G) * G0_M_S2);
  const targetFn = stopTargetFn(B, ctx);
  let kin;
  try {
    kin = spec.mode === 'intercept' ? solveIntercept(dep.r, dep.v, t0, targetFn, a) : solveRendezvous(dep.r, dep.v, t0, targetFn, a);
  } catch (err) {
    // Never a stack overflow: swallowed here, it let the level above carry on and dive again, without end.
    if (err instanceof RangeError) throw err;
    kin = { ok: false, reason: String(err?.message ?? err) };
  }
  if (!kin.ok || !(kin.T > 0)) return { a, kin: { ...kin, ok: false }, targetFn, params: null };
  // The job is named after what its target does, not after who the target is: where it is when the ship leaves and
  // where it is when the ship arrives. A trip to a station, and the same trip to "where the station was" once the
  // station has been deleted, are then one and the same job, and the answer already worked out goes on being used.
  // (Named after the target's id, the trip was worked out afresh after every such delete, and until that was done
  // the ship flew its rougher solution without gravity: for a moment it was not where it had been.)
  let tgtKey;
  if (B.ref && hasBody(B.ref)) tgtKey = B.ref;
  else if (B.ref || isKeptPlace(B) || (isHold(B) && B.motion)) tgtKey = `obj@${stateKey(targetFn(kin.arriveJd).r, [0, 0, 0])}@${stateKey(targetFn(t0).r, [0, 0, 0])}`;
  else tgtKey = `pt:${stateKey(targetFn(t0).r, targetFn(t0).v)}`;
  if (typeof endpointIds === 'function') endpointIds = endpointIds(kin.arriveJd);
  const key = [t0.toFixed(7), stateKey(dep.r, dep.v), spec.mode, a.toPrecision(12), tgtKey, endpointIds.join('+')].join('|');
  // (`kin`: the job refines this very solution under gravity. It was found here, where a ship that is asked about
  // while its own trip is in hand answers as if it had not left; looked for again by the job, later and without
  // that, it could be another solution altogether: see planManeuver.)
  return { a, kin, targetFn, params: { key, P0: dep.r, V0: dep.v, t0, a, mode: spec.mode, targetFn, Tkin: kin.T, endpointIds, kin } };
}

/**
 * Solve a constant-thrust leg now (gravity-refined; synchronous, ~10-80 ms, cached): used when a command or the
 * route editor needs the arrival time.
 * @returns {{ok:boolean, arriveJd?:number, sol?:Object, kin?:Object, reason?:string}}
 */
export function solveThrustLegNow(fromStop, toStop, t0, spec, ctx) {
  for (const s of [fromStop, toStop]) if (stopSetAside(s, ctx)) return { ok: false, reason: `${nameOfStop(s, ctx)} is set aside and has no place` };
  const dep = stopStateOf(fromStop, t0, ctx, 0, '');
  const th = thrustSetup(dep, t0, toStop, spec, (t1) => legEndpoints(fromStop, t0, toStop, t1, ctx), ctx);
  if (!th.params) return { ok: false, kin: th.kin, reason: th.kin.reason || 'the solver did not converge' };
  const res = computeTrajectoryNow('thrust', th.params);
  const sol = res?.ok ? res.sol : th.kin;
  return { ok: true, arriveJd: sol.arriveJd, sol, kin: th.kin, refined: !!res?.gravityRefined };
}

/** Leg cache: `${objId}#${legIndex}` -> { key, data } */
const legCache = new Map();

/**
 * Derived data for leg i of a route (from stop i to stop i+1). Ballistic legs carry the two-body Lambert solution
 * immediately and queue the N-body refinement (`nbodyKey`, see legNbody); brachistochrone legs queue a gravity
 * audit (`auditKey`); thrust legs carry the kinematic solution and queue the gravity refinement (`thrustKey`); drift
 * legs queue an N-body coast (`driftKey`). For a leg cut short by a course change, t1 is the planned arrival at the
 * original destination and tEnd the cut time.
 * @returns {Object} { i, t0, t1, tEnd, T, P0, V0, P1, D, profile, mode, accelG, cut, accel, vPeak, dv, ballistic?, thrust?,
 *   drift?, fallback, fromId, toId, fromStop, toStop, depFlyby, arrFlyby, endpointIds, nbodyKey?, auditKey?, thrustKey?, driftKey? }
 */
export function legData(obj, i, ctx, depth = 0) {
  if (isSetAside(obj.id, ctx)) return setAsideLeg(obj, i);
  const m = obj.motion;
  const A = m.stops[i], Bcut = m.stops[i + 1];
  const B = Bcut.aborted ?? Bcut;
  // nor from or to an object that is set aside, whoever asks (a draft in a form, the planner's trial trip)
  if (stopSetAside(A, ctx) || stopSetAside(B, ctx) || stopSetAside(Bcut, ctx)) return setAsideLeg(obj, i);
  const spec = legSpec(m, i);
  const dynamic = spec.profile === 'drift' || stopDynamic(A, ctx) || stopDynamic(B, ctx);
  const prevKey = spec.profile === 'drift' && i > 0 ? JSON.stringify(m.stops[i - 1]) + JSON.stringify(legSpec(m, i - 1)) : '';
  const key = `${ctx.motionVersion}|${dynamic ? trajGeneration() : ''}|${JSON.stringify(spec)}|${m.stops.length}|${JSON.stringify(A)}|${JSON.stringify(Bcut)}|${prevKey}`;
  const ck = `${obj.id}#${i}`;
  const c = legCache.get(ck);
  if (c && c.key === key) return c.data;
  // ---- A leg that is asked for while it is being worked out.
  //
  // This is NOT yet a circle. The solver of a torch leg tries arrival dates on its way to the answer, also dates far
  // later than the true one, and at such a date the other ship may already be chasing this one: Fox flies past
  // Hound, Hound gives chase two hours later. Working Fox's leg out, a trial date after Hound's departure asks where
  // Hound is, which asks where Fox is, which is the leg in hand. The story is sound: Fox passed before Hound left.
  //
  // So such a question gets a PROVISIONAL answer (the ship as if it had not yet left on that leg, which is where it
  // really is before the leg begins), and everything worked out on top of it is marked as resting on it: it serves
  // the trial that asked, and is kept nowhere. When the leg in hand has its solution, the solution itself is looked
  // at once more (touchLeg): only the dates it really rests on, no trials. If that look needs the leg itself, the
  // trip needs itself (A's trip ends at B while B's trip ends at A): a circle, and the objects on the way round are
  // set aside. If it needs nothing provisional, the leg is sound and is kept.
  const stack = (ctx.work ??= []);
  let at = -1;
  for (let k = stack.length - 1; k >= 0; k--) if (stack[k].leg && stack[k].key === ck) { at = k; break; }
  if (at >= 0) {
    const f = stack[at];
    if (f.checking && !ctx.provisional) {
      f.circle ??= stack.slice(at).map((x) => x.id);
      // The verdict is in: this is a circle, and it will be marked when the leg that is being checked is done.
      // Nothing worked out above it from here on can change that, so it is cut short (see ctx.verdict below).
      ctx.verdict ??= f;
      rests(ctx, stack, at + 1, f);
    } else rests(ctx, stack, at, f);
    return provisionalLeg(obj, i, f, ctx);
  }
  // A circle has been found beneath (ctx.verdict), and the work above it is only being wound up: every further
  // question gets the same empty answer at once. (Going on working legs out there, among ships that all chase one
  // another, took minutes.)
  if (ctx.verdict) return nowhereLeg(obj, i);
  // ---- An answer that rests on a provisional one is kept for as long as the work it belongs to is in hand.
  //
  // Such an answer goes into no lasting cache (it is only good for the trial that asked). But the trial asks again
  // and again: the solver of Ardent's leg asks where Bulldog is at dozens of dates, each of which needs Bulldog's
  // leg, which asks where Corsair is at dozens of dates... Worked out afresh each time, four ships intercepting one
  // another in a ring took 20 seconds to be refused, and a story holding such a ring 27 seconds to open. The answer
  // is the same every time while the same legs are in hand beneath it and the provisional answers it rested on are
  // the same ones, so it is remembered for exactly that long (restMemo, emptied when the work in hand is done).
  const mk = `${ck}|${ctx.provisional | 0}|${legsInHand(stack)}`;
  const kept = ctx.restMemo?.get(mk);
  if (kept && kept.key === key && stillRests(ctx, stack, kept.hits)) return kept.data;
  const frame = { leg: true, n: ++frameCount, key: ck, id: obj.id, resting: false, checking: false, circle: null, hits: null, before: (jd) => stopStateOf(A, jd, ctx, depth, obj.id) };
  stack.push(frame);
  let data;
  try {
    data = workOutLeg(obj, i, ctx, depth, spec);
    if (frame.resting && !isSetAside(obj.id, ctx)) {
      frame.resting = false; frame.checking = true;
      touchLeg(obj, i, data, ctx, depth);
      frame.checking = false;
      if (frame.circle) markCircle(ctx, frame.circle, 'trips');
    }
  } finally {
    stack.pop();
    if (ctx.verdict === frame) ctx.verdict = null;
    if (!stack.length) { ctx.restMemo = null; ctx.verdict = null; }
  }
  if (isSetAside(obj.id, ctx)) return setAsideLeg(obj, i); // found to be in a circle, or to depend on one, meanwhile
  if (frame.resting) {
    data.tentative = true;
    ctx.tentative = (ctx.tentative ?? 0) + 1;
    if (stack.length && frame.hits?.size) {
      // This leg could only be worked out by asking about work that is still in hand beneath it (Hound's chase, asked
      // for by the solver of Fox's leg, needs to know where Fox will be). For that work it is as if this leg had not
      // begun: the ship where it is before it leaves. That is the same answer at every trial, it does not depend on
      // the half-finished work that asked, and it is what is true whenever the story is sound (Fox has passed before
      // Hound sets out). The work that asked is then checked on its finished solution (touchLeg). Handing over this
      // leg as worked out against a provisional Fox instead made Fox's own leg come out as another trip, and a
      // chase that had just been accepted was set aside. Kept in no lasting cache; remembered for this work only.
      const asIf = provisionalLeg(obj, i, frame, ctx);
      (ctx.restMemo ??= new Map()).set(mk, { key, data: asIf, hits: frame.hits });
      return asIf;
    }
    return data;
  }
  // background work is asked for only now that the leg is known to be sound
  if (data.driftParams) data.driftKey = requestTrajectory('drift', data.driftParams, data.trajGroup).key;
  if (data.thrustParams) data.thrustKey = requestTrajectory('thrust', data.thrustParams, data.trajGroup).key;
  if (data.nbodyParams) data.nbodyKey = requestTrajectory('ballistic', data.nbodyParams, data.trajGroup).key;
  if (data.auditParams) data.auditKey = requestTrajectory('audit', data.auditParams, data.trajGroup).key;
  legCache.set(ck, { key, data });
  return data;
}

/** Does this stop stand at an object that is set aside? */
export function stopSetAside(s, ctx) {
  if (!s) return false;
  if (s.ref) return isSetAside(s.ref, ctx);
  if (!isHold(s) || !(s.motion || s.keptId)) return false;
  const own = { kind: 'route', stops: [{ ...s, aborted: undefined }] }; // (the stop by itself, as a motion)
  if (motionLost(own)) return true;
  const g = stopStandIn(s);
  if (g && isSetAside(g.id, ctx)) return true;
  return referencedIds({ motion: own }).some((id) => id != null && !hasBody(id) && (isSetAside(id, ctx) || !ctx.byId.has(id)));
}

/** How deep provisional answers may rest on one another (see provisionalLeg). */
const PROVISIONAL_DEPTH = 3;

/** A leg that answers "nowhere" at once: what is handed out while the work above a found circle is wound up. */
function nowhereLeg(obj, i) {
  const leg = setAsideLeg(obj, i);
  leg.setAside = false;
  leg.tentative = true;
  leg.provisionalState = () => ({ r: NOWHERE(), v: [0, 0, 0] });
  return leg;
}

/** Each piece of work in hand has a number of its own (see legData, restMemo). */
let frameCount = 0;

/**
 * Mark the work in hand, from index `from` up, as resting on a provisional answer (see legData). `hit`: the piece
 * of work that was asked for again and gave that answer; what lies above it notes that it rested on it, and whether
 * it was being checked at the time (a leg asked for again while it is being checked is a circle, not a trial).
 */
function rests(ctx, stack, from, hit = null) {
  let above = false;
  for (let k = 0; k < stack.length; k++) {
    const f = stack[k];
    if (k >= from) f.resting = true;
    if (hit && above) (f.hits ??= new Map()).set(hit.n, hit.leg ? !!hit.checking : null);
    if (f === hit) above = true;
  }
  ctx.tentative = (ctx.tentative ?? 0) + 1;
}

/** The legs in hand, by their numbers: part of the name a resting answer is remembered under. */
function legsInHand(stack) {
  let s = '';
  for (const f of stack) if (f.leg) s += `${f.n},`;
  return s;
}

/**
 * Is everything a remembered answer rested on still in hand, and in the same state (being checked or not)? If so,
 * the work in hand now rests on it too, exactly as it did when the answer was worked out.
 */
function stillRests(ctx, stack, hits) {
  for (const [n, checking] of hits) {
    const f = stack.find((x) => x.n === n);
    if (!f || (f.leg && !!f.checking !== checking)) return false;
  }
  for (const [n, checking] of hits) {
    const at = stack.findIndex((x) => x.n === n);
    rests(ctx, stack, checking === true ? at + 1 : at, stack[at]);
  }
  return true;
}

/** The provisional answer for a leg that is still being worked out: the ship as if it had not left on it (see legData). */
function provisionalLeg(obj, i, frame, ctx) {
  const leg = setAsideLeg(obj, i);
  leg.setAside = false;
  leg.tentative = true;
  leg.provisionalState = (jd) => {
    // (a provisional answer that itself needs provisional answers, several deep, is a trial of a trial: it gets a
    // fixed answer, or two ships each asking for the other's speed would never stop asking)
    if ((ctx.provisional ?? 0) >= PROVISIONAL_DEPTH) return { r: NOWHERE(), v: [0, 0, 0] };
    ctx.provisional = (ctx.provisional ?? 0) + 1;
    try { return frame.before(jd); } finally { ctx.provisional--; }
  };
  return leg;
}

/** The worked-out answer of a torch leg's refinement under gravity, if it is there (it is asked for nowhere here). */
const refinedNow = (data) => (data.thrustParams ? peekTrajectory(trajectoryKey('thrust', data.thrustParams)) : null);
/** The date at which a torch leg's arrival is judged (see touchLeg), or null. */
function arrivalToJudge(data) {
  const res = refinedNow(data);
  if (res?.ok && res.sol && Number.isFinite(res.sol.arriveJd)) return res.sol.arriveJd;
  if (Number.isFinite(data.t1)) return data.t1;
  return data.thrust?.kin?.ok ? data.thrust.kin.arriveJd : null;
}

/**
 * Ask once more for exactly what a leg's solution rests on, and nothing else: where it starts, and where its end is
 * at the date it arrives. (No trial dates: those are the solver's own business.) Called by legData for a leg that
 * was worked out with a provisional answer somewhere beneath it.
 */
function touchLeg(obj, i, data, ctx, depth) {
  const m = obj.motion;
  const A = m.stops[i], Bcut = m.stops[i + 1];
  const B = Bcut.aborted ?? Bcut;
  if (data.profile === 'drift') { arrivalStateOf(obj, i, ctx, depth); stopPosition(Bcut, data.tEnd, ctx, depth, obj.id); return; }
  stopStateOf(A, data.t0, ctx, depth, obj.id);
  // Where its end is when it arrives. "When it arrives" is the date of the solution that is flown: the one worked out
  // under gravity, if that is there; until it is, the arrival date the story itself holds, which is that solution's
  // date in any story the tool saved. Not the date of the gravity-free solution: that can be many minutes later,
  // and a ship that had flown past another then seemed to arrive after the other had set out to chase it, so that a
  // chase just accepted, or a story just opened, had both ships set aside.
  const when = data.profile === 'thrust' && data.targetFn ? arrivalToJudge(data) : null;
  if (when != null) data.targetFn(when);
  else stopPosition(B, data.t1, ctx, depth, obj.id);
  if (data.profile === 'ballistic') { stopFrameVelocity(A, data.t0, ctx, depth); stopFrameVelocity(B, data.t1, ctx, depth); }
}

/** A leg of a set-aside object: its dates, and nothing worked out (a straight line of no length, no background job). */
function setAsideLeg(obj, i) {
  const m = obj.motion;
  const A = m.stops[i], Bcut = m.stops[i + 1];
  const B = Bcut.aborted ?? Bcut;
  const t0 = A.departJd, tEnd = Bcut.arriveJd, t1 = B.arriveJd ?? tEnd;
  return {
    i, t0, t1, tEnd, T: t1 - t0, P0: NOWHERE(), V0: null, P1: NOWHERE(), D: 0, profile: 'linear', mode: 'rendezvous', accelG: null,
    cut: !!Bcut.aborted, fromId: A.ref ?? null, toId: B.ref ?? null, accel: NaN, vPeak: NaN, dv: NaN, vAvg: NaN, fallback: true,
    ballistic: null, thrust: null, drift: null, targetFn: null,
    fromStop: A, toStop: B, cutStop: Bcut.aborted ? Bcut : null, depFlyby: false, arrFlyby: false, endpointIds: [],
    nbodyKey: null, nbodyParams: null, auditKey: null, auditParams: null, thrustKey: null, thrustParams: null, driftKey: null, driftParams: null,
    trajGroup: obj.trajGroup ?? 'route', setAside: true,
  };
}

/** The working out of one leg (see legData, which guards and caches it). */
function workOutLeg(obj, i, ctx, depth, spec) {
  const m = obj.motion;
  const A = m.stops[i], Bcut = m.stops[i + 1];
  const B = Bcut.aborted ?? Bcut;
  const t0 = A.departJd, tEnd = Bcut.arriveJd, t1 = B.arriveJd ?? tEnd;
  // The rest of the trip its fleet was on: that very leg, from its own beginning, so that the ship goes on exactly where
  // the fleet does. (`tStart`: from when on it is this ship's.) Only a ship that left a fleet under way has such a leg.
  const fleet = B.leg?.along ? alongLeg(A, B, ctx) : null;
  if (fleet) {
    const leg = legData(fleet.obj, fleet.leg, ctx, depth + 1);
    if (!leg.setAside) return { ...leg, i, tEnd, cut: !!Bcut.aborted, cutStop: Bcut.aborted ? Bcut : null, arrFlyby: isFlybyStop(m.stops, i + 1), tStart: t0, alongOf: fleet.obj.id, trajGroup: obj.trajGroup ?? 'route' };
  }
  const endpointIds = legEndpoints(A, t0, B, t1, ctx);
  const data = {
    i, t0, t1, tEnd, T: t1 - t0, P0: null, V0: null, P1: null, D: NaN, profile: spec.profile, mode: spec.mode, accelG: spec.accelG,
    cut: !!Bcut.aborted, fromId: A.ref ?? null, toId: B.ref ?? null, accel: NaN, vPeak: NaN, dv: NaN, vAvg: NaN, fallback: false,
    ballistic: null, thrust: null, drift: null, targetFn: null,
    fromStop: A, toStop: B, cutStop: Bcut.aborted ? Bcut : null, depFlyby: isFlybyStop(m.stops, i), arrFlyby: isFlybyStop(m.stops, i + 1), endpointIds,
    nbodyKey: null, nbodyParams: null, auditKey: null, auditParams: null, thrustKey: null, thrustParams: null, driftKey: null, driftParams: null,
    trajGroup: obj.trajGroup ?? 'route',
  };
  const T = data.T;
  if (spec.profile === 'drift') {
    const src = arrivalStateOf(obj, i, ctx, depth);
    data.drift = src;
    data.P0 = src.r; data.V0 = src.v;
    data.driftParams = driftParamsOf(src);
    data.P1 = stopPosition(Bcut, tEnd, ctx, depth, obj.id);
    data.D = vdist(data.P0, data.P1);
  } else if (spec.profile === 'thrust') {
    const dep = stopStateOf(A, t0, ctx, depth, obj.id);
    data.P0 = dep.r; data.V0 = dep.v;
    const th = thrustSetup(dep, t0, B, spec, (when) => legEndpoints(A, t0, B, when, ctx), ctx);
    if (th.params) data.endpointIds = th.params.endpointIds;
    data.thrust = { a: th.a, kin: th.kin, mode: spec.mode };
    data.targetFn = th.targetFn;
    data.accel = th.a;
    if (th.params) {
      data.thrustParams = th.params;
      data.P1 = th.targetFn(th.kin.arriveJd).r;
    } else {
      data.fallback = true;
      data.P1 = stopPosition(B, t1, ctx, depth, obj.id);
    }
    data.D = vdist(data.P0, data.P1);
  } else {
    const P0 = stopPosition(A, t0, ctx, depth, obj.id), P1 = stopPosition(B, t1, ctx, depth, obj.id);
    const D = vdist(P0, P1);
    Object.assign(data, {
      P0, P1, D, V0: null,
      accel: T > 0 ? (4 * D) / (T * T) : NaN, vPeak: T > 0 ? (2 * D) / T : NaN, dv: T > 0 ? (4 * D) / T : NaN, vAvg: T > 0 ? D / T : NaN,
    });
    if (spec.profile === 'ballistic' && T > 0) {
      const sol = lambert(P0, P1, T, GM_SUN, true);
      if (sol.ok) {
        const vDep = stopFrameVelocity(A, t0, ctx, depth), vArr = stopFrameVelocity(B, t1, ctx, depth);
        const el = stateToElements(P0, sol.v1, GM_SUN, t0);
        data.ballistic = {
          v1: sol.v1, v2: sol.v2, vFrameDep: vDep, vFrameArr: vArr, vinfDep: vlen(vsub(sol.v1, vDep)), vinfArr: vlen(vsub(sol.v2, vArr)),
          a: el.a, e: el.e, rp: el.rp, iDeg: el.i / DEG,
        };
        data.nbodyParams = { P0, t0, P1, t1, v1: sol.v1, endpointIds };
      } else {
        data.fallback = true; // no ballistic solution -> linear
      }
    } else if (spec.profile === 'brachistochrone' && T > 0 && D > 0) {
      data.auditParams = { P0, P1, t0, T, a: data.accel, endpointIds };
    }
  }
  return data;
}

/** Cached result for a queued job key, re-requesting it if it was evicted. */
function peekOrRequest(key, kind, params, group) {
  if (!key) return null;
  const r = peekTrajectory(key);
  if (!r && !isTrajectoryPending(key)) requestTrajectory(kind, params, group);
  return r;
}

/**
 * N-body result of a ballistic leg ({ ok, v0, vEnd, samples, closest, impacts, correctionAuDay, ... }), or null
 * while it is being computed. Re-queues the job if the result was evicted from the cache.
 */
export function legNbody(leg) {
  return peekOrRequest(leg?.nbodyKey, 'ballistic', leg?.nbodyParams, leg?.trajGroup);
}

/** Gravity-audit result of a brachistochrone leg, or null while it is being computed. */
export function legAudit(leg) {
  return peekOrRequest(leg?.auditKey, 'audit', leg?.auditParams, leg?.trajGroup);
}

/** Gravity-refinement job result of a thrust leg ({ ok, sol, gravityRefined }), or null while it is computing. */
export function legThrustRefined(leg) {
  return peekOrRequest(leg?.thrustKey, 'thrust', leg?.thrustParams, leg?.trajGroup);
}

/**
 * The solution a thrust leg currently flies: the gravity-refined one when available, else the kinematic one.
 * @returns {Object|null} maneuver solution (arriveJd, T, stateAt, peakSpeed, deltaV, flipJd?, closingSpeed?, samples?)
 */
export function legSolution(leg) {
  if (leg?.profile !== 'thrust' || !leg.thrust) return null;
  const r = legThrustRefined(leg);
  if (r?.ok && r.sol) return r.sol;
  return leg.thrust.kin.ok ? leg.thrust.kin : null;
}

/** Status of a thrust leg's gravity refinement: 'pending' | 'refined' | 'approximate' | 'none'. */
export function thrustStatus(leg) {
  if (!leg?.thrustKey) return 'none';
  const r = peekTrajectory(leg.thrustKey);
  if (!r) return 'pending';
  return r.ok && r.gravityRefined ? 'refined' : 'approximate';
}

/** Arrival time actually flown on a leg (thrust legs: the solution's; otherwise the planned arrival). */
export function legArrival(leg) {
  const sol = legSolution(leg);
  return sol ? sol.arriveJd : leg.t1;
}

// ---- drift (engines off)

function driftParamsOf(src) {
  if (!src._params) src._params = { key: `${src.t.toFixed(7)}|${stateKey(src.r, src.v)}`, r0: src.r, v0: src.v, t0: src.t };
  return src._params;
}

/** N-body drift job result for a drift source, or null while computing. */
export function driftResult(src) {
  const p = driftParamsOf(src);
  return peekOrRequest(trajectoryKey('drift', p), 'drift', p, 'route');
}

/**
 * State of a ship coasting with its engines off from `src` ({ r, v, t }) at jd: N-body (Sun + 8 planets) while the
 * job's span covers jd, two-body beyond it (and while the job is still computing).
 */
export function driftState(src, jd) {
  if (!(jd > src.t)) return { r: src.r.slice(), v: src.v.slice() };
  const res = driftResult(src);
  if (res?.ok) {
    if (jd <= res.t1) return interpolateSamples(res.samples, jd);
    const last = res.samples[res.samples.length - 1];
    return propagateUniversal(last.r, last.v, jd - last.jd, GM_SUN);
  }
  return propagateUniversal(src.r, src.v, jd - src.t, GM_SUN);
}

/**
 * Work out now, in full, how an object with its engines off is moving at a date (its trip up to there, and the drift):
 * for a place that is about to be written down as a point. (The background would do it a moment later, and the point
 * written from the rougher first answer would lie beside the path.)
 */
export function settleDrift(o, jd, ctx) {
  const m = o.motion;
  if (m?.kind !== 'route') return;
  for (let i = 0; i < m.stops.length - 1; i++) {
    if (m.stops[i].departJd == null || !(m.stops[i + 1].arriveJd > m.stops[i].departJd) || m.stops[i].departJd > jd) continue;
    const leg = legData(o, i, ctx);
    if (leg.thrustParams) computeTrajectoryNow('thrust', leg.thrustParams);
    if (leg.nbodyParams) computeTrajectoryNow('ballistic', leg.nbodyParams);
    if (leg.driftParams) computeTrajectoryNow('drift', leg.driftParams);
  }
  ctx.posCache.clear();
  const src = terminalDrift(o, ctx);
  if (src?.r) { computeTrajectoryNow('drift', driftParamsOf(src)); ctx.posCache.clear(); }
}

/** End state { r, v, t } of an intercept-capable leg (thrust or ballistic), or null. */
export function legEndState(leg) {
  if (leg.profile === 'thrust') {
    const sol = legSolution(leg);
    if (!sol) return null;
    const s = sol.stateAt(sol.arriveJd);
    return { r: s.r, v: s.v, t: sol.arriveJd };
  }
  if (leg.profile === 'ballistic' && leg.ballistic) {
    const nb = legNbody(leg);
    if (nb?.ok) { const last = nb.samples[nb.samples.length - 1]; return { r: last.r, v: nb.vEnd, t: leg.t1 }; }
    return { r: leg.P1, v: leg.ballistic.v2, t: leg.t1 };
  }
  return null;
}

/**
 * The ship's state { r, v, t } on arrival at stop i: a waypoint's snapshot; the end of an intercept leg (the ship
 * flies through the target); otherwise the stop's own state at the arrival time.
 */
export function arrivalStateOf(obj, i, ctx, depth = 0) {
  const m = obj.motion, s = m.stops[i];
  const t = s.arriveJd ?? s.departJd;
  // (a waypoint that stands where a deleted ship was is a place like any other: a ship that flew through it keeps
  // its own speed, as it did when the ship was still there)
  if (isWaypoint(s) && !s.was) return { ...waypointState(s, t), t };
  if (i > 0 && !s.aborted) {
    const spec = legSpec(m, i - 1);
    if (spec.mode === 'intercept' && (spec.profile === 'thrust' || spec.profile === 'ballistic')) {
      const end = legEndState(legData(obj, i - 1, ctx, depth));
      if (end) return end;
    }
  }
  if (isWaypoint(s)) return { ...waypointState(s, t), t };
  return { ...stopStateOf(s, t, ctx, depth, obj.id), t };
}

const driftCache = new WeakMap();

/**
 * Drift source { r, v, t } after the last stop of a route, or null: a route that ends at a waypoint with non-zero
 * velocity (engines cut) or with an intercept leg (the ship flies through the target) coasts on from there.
 * (Only while that last leg is itself being worked out, and so only for a question asked from inside that work, the
 * leg's provisional stand-in is returned instead: it has `provisionalState`, and no r, v, t.)
 */
export function terminalDrift(obj, ctx, depth = 0) {
  const m = obj?.motion;
  const n = m?.stops?.length ?? 0;
  if (m?.kind !== 'route' || n < 1 || isSetAside(obj.id, ctx)) return null;
  const sig = `${ctx.motionVersion}|${trajGeneration()}`;
  const c = driftCache.get(obj);
  if (c && c.sig === sig && c.motion === m) return c.src;
  const last = m.stops[n - 1];
  let src = null;
  const tentativeBefore = ctx.tentative ?? 0;
  if (isWaypoint(last)) {
    if (!isZero([+last.vx || 0, +last.vy || 0, +last.vz || 0])) src = arrivalStateOf(obj, n - 1, ctx, depth);
  } else if (n >= 2 && last.arriveJd != null && m.stops[n - 2].departJd != null) {
    const spec = legSpec(m, n - 2);
    if (spec.mode === 'intercept' && (spec.profile === 'thrust' || spec.profile === 'ballistic')) {
      const leg = legData(obj, n - 2, ctx, depth);
      // That leg is still being worked out, and a trial of its own solver asks where this ship is after it: the
      // provisional answer (see legData) is handed on as it is, for routeState. Never "parked at its last stop":
      // for a ship that flies past another, which then chases it, that stop is the chaser, and the chaser's place
      // is this ship's place: a circle that is not in the story.
      if (leg.provisionalState) return leg;
      const end = legEndState(leg);
      if (end) src = end;
    }
  }
  if ((ctx.tentative ?? 0) === tentativeBefore) driftCache.set(obj, { sig, src, motion: m }); // (not what rests on a provisional answer)
  return src;
}

// ---- state along a leg

function linearState(P0, P1, t0, T, jd) {
  const tau = T > 0 ? Math.min(1, Math.max(0, (jd - t0) / T)) : 1;
  return { r: vlerp(P0, P1, tau), v: T > 0 ? vscale(vsub(P1, P0), 1 / T) : [0, 0, 0] };
}

/** State { r, v } along a leg at time jd (t0 <= jd <= tEnd). */
export function legState(leg, jd) {
  if (leg.provisionalState) return leg.provisionalState(jd);
  const T = leg.T;
  switch (leg.profile) {
    case 'thrust': {
      const sol = legSolution(leg);
      if (!sol) return linearState(leg.P0, leg.P1, leg.t0, T, jd);
      if (jd < sol.arriveJd) return sol.stateAt(jd);
      const tg = leg.targetFn(jd);
      return { r: tg.r, v: tg.v };
    }
    case 'drift':
      return driftState(leg.drift, jd);
    case 'ballistic': {
      if (!leg.ballistic) return linearState(leg.P0, leg.P1, leg.t0, T, jd);
      const nb = legNbody(leg);
      if (nb?.ok) return interpolateSamples(nb.samples, jd);
      return propagateUniversal(leg.P0, leg.ballistic.v1, jd - leg.t0, GM_SUN);
    }
    case 'brachistochrone': {
      const tau = T > 0 ? (jd - leg.t0) / T : 1;
      const f = brachistochroneFraction(tau);
      const fd = tau <= 0 || tau >= 1 ? 0 : (tau < 0.5 ? 4 * tau : 4 * (1 - tau)) / T;
      return { r: vlerp(leg.P0, leg.P1, f), v: vscale(vsub(leg.P1, leg.P0), fd) };
    }
    default:
      return linearState(leg.P0, leg.P1, leg.t0, T, jd);
  }
}

/**
 * Locate jd on a route. Returns { kind: 'before'|'parked'|'transit'|'arrived', stop?, leg? }.
 */
export function routePhase(m, jd) {
  const stops = m.stops || [];
  const n = stops.length;
  if (n === 0) return { kind: 'invalid' };
  if (n === 1) return { kind: 'parked', stop: 0 };
  if (stops[0].departJd == null || jd < stops[0].departJd) return { kind: 'before', stop: 0 };
  for (let i = 0; i < n - 1; i++) {
    const A = stops[i], B = stops[i + 1];
    if (A.departJd == null) return { kind: 'parked', stop: i };
    if (jd < A.departJd) return { kind: 'parked', stop: i };
    if (B.arriveJd == null) return { kind: 'parked', stop: i };
    if (B.arriveJd === A.departJd) continue; // (a leg of no length, as on joining or leaving a fleet: it is at the next stop at once)
    // at the instant of a zero-dwell intermediate stop (course change, flyby) the ship is already on the next leg
    const passThrough = i + 1 < n - 1 && B.departJd === B.arriveJd;
    if (jd < B.arriveJd || (jd === B.arriveJd && !passThrough)) return { kind: 'transit', leg: i };
  }
  return { kind: 'arrived', stop: n - 1 };
}

/** State { r, v } of a route object at jd. */
export function routeState(obj, jd, ctx, depth = 0) {
  if (isSetAside(obj.id, ctx)) return { r: NOWHERE(), v: [0, 0, 0] };
  const m = obj.motion;
  const ph = routePhase(m, jd);
  if (ph.kind === 'invalid') return { r: [0, 0, 0], v: [0, 0, 0] };
  if (ph.kind === 'transit') return legState(legData(obj, ph.leg, ctx, depth), jd);
  if (ph.kind === 'arrived') {
    const src = terminalDrift(obj, ctx, depth);
    if (src?.provisionalState) return src.provisionalState(jd);
    if (src) return driftState(src, jd);
  }
  return stopStateOf(m.stops[ph.stop], jd, ctx, depth, obj.id);
}

/**
 * The world one of the user's objects is at or round at a date: the world of a base, of a station in orbit, of a ship
 * parked or docked there (followed through other objects, and through the courses kept for deleted ones). Null for
 * something under way, at a point in space, or with no place. Used when the thing the camera follows is deleted: the
 * camera then follows this world (src/sim/store.js).
 * @returns {string|null} a body id
 */
export function hostWorldId(id, jd, ctx, depth = 0) {
  if (id == null || depth > 2 * MAX_DEPTH) return null;
  if (hasBody(id)) return id === 'sun' ? null : id;
  const o = objectOf(id, ctx);
  if (!o || isSetAside(o.id, ctx)) return null;
  const of = (m) => {
    if (!m) return null;
    if (m.kind === 'orbit' || m.kind === 'colocated') return hostWorldId(m.parent ?? parentStandIn(m)?.id ?? null, jd, ctx, depth + 1);
    if (m.kind === 'lagrange') return hostWorldId(m.point === 'L1' || m.point === 'L2' ? m.secondary : m.primary, jd, ctx, depth + 1);
    return null;
  };
  const m = o.motion || {};
  if (m.kind !== 'route') return of(m);
  const ph = routePhase(m, jd);
  if (ph.kind === 'transit' || ph.stop == null) return null;
  if (ph.kind === 'arrived' && terminalDrift(o, ctx)) return null;
  const s = m.stops[ph.stop];
  if (s?.ref) return hostWorldId(s.ref, jd, ctx, depth + 1);
  if (!isHold(s)) return null;
  const g = stopStandIn(s);
  return g ? hostWorldId(g.id, jd, ctx, depth + 1) : of(s.motion);
}

/** The body / object a route ship is parked at (for the label offset), or null while moving or drifting. */
export function routeAnchor(obj, jd, ctx) {
  const m = obj.motion;
  const ph = routePhase(m, jd);
  if (ph.kind === 'transit' || ph.stop == null || isSetAside(obj.id, ctx)) return null;
  if (ph.kind === 'arrived' && terminalDrift(obj, ctx)) return null; // (flying on, or not worked out yet)
  const s = m.stops[ph.stop];
  if (s?.ref) return s.ref;
  const own = isHold(s) ? stopStandIn(s)?.motion ?? s.motion : null; // (its starting place, or the kept course of something deleted)
  if (own?.kind === 'colocated') return own.parent;
  return null;
}

// ------------------------------------------------------------------ evaluation

function computePosition(obj, jd, ctx, depth) {
  const m = obj.motion || {};
  switch (m.kind) {
    case 'orbit': {
      const pp = parentPosition(m, jd, ctx, depth + 1);
      if (!pp) { flag(ctx, obj.id, `Orbit parent is missing (${m.parent})`); return [0, 0, 0]; }
      const { el, mu } = orbitMotionElements(m);
      return vadd(pp, elementsToState(el, mu, jd).r);
    }
    case 'colocated': {
      const pp = parentPosition(m, jd, ctx, depth + 1);
      if (!pp) { flag(ctx, obj.id, `Parent is missing (${m.parent})`); return [0, 0, 0]; }
      return pp;
    }
    case 'lagrange': {
      if (!hasBody(m.primary) || !hasBody(m.secondary)) { flag(ctx, obj.id, 'Lagrange primary/secondary must be natural bodies'); return [0, 0, 0]; }
      const P = getState(m.primary, jd), S = getState(m.secondary, jd);
      const normal = vnorm(vcross(vsub(S.r, P.r), vsub(S.v, P.v)));
      return lagrangePoint(P.r, getMu(m.primary), S.r, getMu(m.secondary), m.point || 'L1',
        normal[0] || normal[1] || normal[2] ? normal : [0, 0, 1]);
    }
    case 'fixed':
      return [Number(m.x) || 0, Number(m.y) || 0, Number(m.z) || 0];
    case 'route':
      return routeState(obj, jd, ctx, depth).r;
    default:
      return [0, 0, 0];
  }
}

/**
 * Heliocentric position of a custom object (memoized per ctx and jd). Guards reference cycles.
 * @returns {number[]}
 */
export function customPosition(obj, jd, ctx, depth = 0) {
  if (isSetAside(obj.id, ctx)) return NOWHERE();
  const cache = jdCache(ctx, jd);
  const hit = cache.get(obj.id);
  if (hit) return hit;
  // The same object asked for at the same moment while that is being worked out. With nothing but places in
  // between (two ships each parked at the other) it needs itself: a circle, and the objects in hand, from that one
  // on, are set aside. With a trip being worked out in between it is a trial of that trip's solver, and gets a
  // provisional answer: see legData.
  const stack = (ctx.work ??= []);
  if (ctx.verdict) return NOWHERE(); // (a circle has been found beneath: the work above it is only being wound up)
  const key = `${obj.id}@${jd}`;
  let at = -1;
  for (let k = stack.length - 1; k >= 0; k--) if (!stack[k].leg && stack[k].key === key) { at = k; break; }
  if (at >= 0) {
    let trip = null;
    for (let k = at + 1; k < stack.length && !trip; k++) if (stack[k].leg) trip = stack[k];
    if (ctx.provisional) { rests(ctx, stack, at, stack[at]); return NOWHERE(); }
    if (!trip) { markCircle(ctx, stack.slice(at).map((f) => f.id), 'trips'); return NOWHERE(); }
    rests(ctx, stack, at, stack[at]);
    if ((ctx.provisional ?? 0) >= PROVISIONAL_DEPTH) return NOWHERE();
    ctx.provisional = (ctx.provisional ?? 0) + 1;
    try { return trip.before(jd).r; } finally { ctx.provisional--; }
  }
  if (depth > CHAIN_LIMIT) {
    if (setProblem(ctx, obj.id, { kind: 'chain', why: `${obj.name} hangs on a chain of more than ${CHAIN_LIMIT} things, each placed at the next`, advice: `Edit ${obj.name} and place it at a world.` })) { spreadProblems(ctx); ctx.posCache.clear(); }
    return NOWHERE();
  }
  const frame = { leg: false, n: ++frameCount, key, id: obj.id, resting: false, hits: null };
  stack.push(frame);
  let r;
  try {
    r = computePosition(obj, jd, ctx, depth);
  } finally {
    stack.pop();
    if (!stack.length) ctx.restMemo = null;
  }
  if (isSetAside(obj.id, ctx)) return NOWHERE();
  if (frame.resting) return r; // rests on a provisional answer: for the trial that asked, and kept nowhere
  for (const ref of referencedIds(obj)) {
    if (ref !== obj.id && ctx.errors.has(ref) && !hasBody(ref)) flag(ctx, obj.id, `Depends on ${nameOf(ref, ctx)}, which has an error`);
    if (ref === obj.id) flag(ctx, obj.id, 'References itself');
  }
  if (!ctx.errors.has(obj.id) || depth === 0) cache.set(obj.id, r);
  return r;
}

/**
 * Full state of a custom object for the inspector.
 * @returns {{r:number[], v:number[], legInfo:Object|null, error:string|null}}
 */
export function customState(obj, jd, ctx) {
  const r = customPosition(obj, jd, ctx, 0);
  const v = velocityOf(obj.id, jd, ctx, 0);
  let legInfo = null;
  if (isSetAside(obj.id, ctx)) return { r, v, legInfo, error: ctx.errors.get(obj.id) ?? 'Set aside', setAside: true };
  if (obj.motion?.kind === 'route') {
    const ph = routePhase(obj.motion, jd);
    legInfo = { phase: ph };
    if (ph.kind === 'transit') {
      const leg = legData(obj, ph.leg, ctx, 0);
      legInfo.leg = leg;
      legInfo.tau = leg.T > 0 ? (jd - leg.t0) / leg.T : 1;
    } else if (ph.kind === 'before' && obj.motion.stops.length > 1) {
      legInfo.next = legData(obj, 0, ctx, 0);
    } else if (ph.kind === 'parked' && ph.stop < obj.motion.stops.length - 1 && obj.motion.stops[ph.stop].departJd != null) {
      legInfo.next = legData(obj, ph.stop, ctx, 0);
    } else if (ph.kind === 'arrived') {
      legInfo.drift = terminalDrift(obj, ctx);
    }
  }
  return { r, v, legInfo, error: ctx.errors.get(obj.id) ?? null };
}

// ------------------------------------------------------------------ drawing

/** Async status of a leg's background computations, used to detect when its drawn path is stale. */
function legStatusSig(leg) {
  const st = (key) => (key ? (peekTrajectory(key) ? 'k' : 'p') : '-');
  if (leg.profile === 'drift') return `d${st(leg.driftKey)}`;
  if (leg.profile === 'thrust') return `t${st(leg.thrustKey)}`;
  if (leg.profile === 'ballistic') return `b${st(leg.nbodyKey)}`;
  return '-';
}

/** Signature of a route's drawn path state (changes when a background trajectory for it arrives). */
export function pathSignature(obj, ctx) {
  const m = obj.motion;
  if (m?.kind !== 'route' || !m.stops || m.stops.length < 1 || isSetAside(obj.id, ctx)) return '';
  const parts = [];
  for (let i = 0; i < m.stops.length - 1; i++) {
    const A = m.stops[i], B = m.stops[i + 1];
    if (A.departJd == null || B.arriveJd == null || !(B.arriveJd > A.departJd)) continue;
    parts.push(legStatusSig(legData(obj, i, ctx, 0)));
  }
  const d = terminalDrift(obj, ctx);
  if (d) parts.push(`e${d.t.toFixed(6)}${peekTrajectory(trajectoryKey('drift', driftParamsOf(d))) ? 'k' : 'p'}`);
  return parts.join(',');
}

/** Merge two sorted time lists (clipped to [t0, t1]), dropping near-duplicates. */
function mergeTimes(a, b, t0, t1) {
  const out = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    const t = j >= b.length || (i < a.length && a[i] <= b[j]) ? a[i++] : b[j++];
    if (t < t0 || t > t1) continue;
    if (!out.length || t - out[out.length - 1] > 1e-7) out.push(t);
  }
  return out;
}

const uniformTimes = (t0, t1, n) => Array.from({ length: n + 1 }, (_, k) => t0 + ((t1 - t0) * k) / n);

/**
 * Polylines for drawing a route: one per transfer leg (sampled over the time it is actually flown: a cut leg ends at
 * the course change), plus the dashed drift path after a route that ends with the engines off. Integrator steps of
 * N-body / gravity-refined legs are merged into the uniform grid (dense near planetary encounters). Points are stored
 * relative to `origin` (the leg's start point) to keep float32 precision on the GPU; `jds` holds the time of every
 * point (for the past/future split).
 * @returns {{leg:number|'drift', t0:number, t1:number, origin:number[], points:number[][], jds:number[], profile:string,
 *   style:'solid'|'drift', fallback:boolean, nbody:null|'pending'|'ok'|'failed'}[]}
 */
export function customPath(obj, ctx, samples = 256) {
  const m = obj.motion;
  if (!m || m.kind !== 'route' || !m.stops || m.stops.length < 1 || isSetAside(obj.id, ctx)) return [];
  const out = [];
  for (let i = 0; i < m.stops.length - 1; i++) {
    const A = m.stops[i], B = m.stops[i + 1];
    if (A.departJd == null || B.arriveJd == null || !(B.arriveJd > A.departJd)) continue;
    const leg = legData(obj, i, ctx, 0);
    const tA = leg.tStart ?? leg.t0;
    let tB = leg.tEnd;
    let extra = [];
    let nbody = null;
    if (leg.profile === 'ballistic' && leg.ballistic) {
      const nb = legNbody(leg);
      nbody = nb ? (nb.ok ? 'ok' : 'failed') : 'pending';
      if (nb?.ok) extra = nb.samples.map((s) => s.jd);
    } else if (leg.profile === 'thrust') {
      const sol = legSolution(leg);
      if (sol) { tB = Math.min(tB, Math.max(tA, sol.arriveJd)); if (sol.samples) extra = sol.samples.map((s) => s.jd); }
    } else if (leg.profile === 'drift') {
      const res = driftResult(leg.drift);
      if (res?.ok) extra = res.samples.map((s) => s.jd);
    }
    const jds = mergeTimes(uniformTimes(tA, tB, samples), extra, tA, tB);
    const origin = leg.P0;
    const pts = jds.map((t) => vsub(legState(leg, t).r, origin));
    out.push({
      leg: i, t0: tA, t1: tB, origin, points: pts, jds, profile: leg.profile, style: leg.profile === 'drift' ? 'drift' : 'solid',
      fallback: leg.fallback, nbody,
    });
  }
  const d = terminalDrift(obj, ctx);
  if (d) {
    const t1 = d.t + DRIFT_DRAW_DAYS;
    const res = driftResult(d);
    const jds = mergeTimes(uniformTimes(d.t, t1, samples * 2), res?.ok ? res.samples.map((s) => s.jd) : [], d.t, t1);
    const pts = jds.map((t) => vsub(driftState(d, t).r, d.r));
    out.push({ leg: 'drift', t0: d.t, t1, origin: d.r, points: pts, jds, profile: 'drift', style: 'drift', fallback: false, nbody: null });
  }
  return out;
}

// ------------------------------------------------------------------ route solving / validation

/**
 * Brachistochrone travel time (days) from `fromStop` departing at t0 to a (possibly moving) `toStop` at
 * constant acceleration accelG (g), iterating T <- t(|S1(t0+T) - S0(t0)|) 12 times (§5).
 */
export function solveBrachistochroneTime(fromStop, toStop, t0, accelG, ctx) {
  const a = mS2ToAuDay2(accelG * G0_M_S2);
  const P0 = stopPosition(fromStop, t0, ctx, 0, '');
  let T = brachistochroneTime(vdist(stopPosition(toStop, t0, ctx, 0, ''), P0), a);
  for (let k = 0; k < 12; k++) T = brachistochroneTime(vdist(stopPosition(toStop, t0 + T, ctx, 0, ''), P0), a);
  return T;
}

/**
 * Parse a stop time field. Accepts absolute dates (parseDateToJd syntax), "+N" / "+Nd" / "+Nh" relative to
 * `baseJd`, or a raw number (JD). Returns { jd } | { blank:true } | { error }.
 */
export function parseStopTime(str, baseJd, parseDateToJd) {
  if (str == null) return { blank: true };
  const s = String(str).trim();
  if (!s) return { blank: true };
  const rel = s.match(/^\+\s*([0-9]*\.?[0-9]+)\s*(d|days?|h|hours?|y|yr|years?)?$/i);
  if (rel) {
    if (baseJd == null || !Number.isFinite(baseJd)) return { error: 'relative time needs a previous time' };
    let v = parseFloat(rel[1]);
    const u = (rel[2] || 'd').toLowerCase();
    if (u.startsWith('h')) v /= 24;
    else if (u.startsWith('y')) v *= 365.25;
    return { jd: baseJd + v };
  }
  if (/^\d{7}(\.\d+)?$/.test(s)) return { jd: parseFloat(s) };
  const jd = parseDateToJd(s);
  if (Number.isFinite(jd)) return { jd };
  return { error: 'unrecognised date' };
}

/** Normalise a leg definition from the editor / a scenario file. */
export function normalizeLegDef(L) {
  if (!L || !LEG_PROFILES.includes(L.profile)) return null;
  const out = { profile: L.profile };
  if (L.profile === 'thrust' || L.profile === 'ballistic') out.mode = L.mode === 'intercept' ? 'intercept' : 'rendezvous';
  if (L.profile === 'thrust' || L.profile === 'brachistochrone') { const g = Number(L.accelG); if (g > 0) out.accelG = g; }
  return out;
}

/**
 * Resolve and validate a route draft. Draft stops carry raw strings `arriveStr`/`departStr` (or numbers
 * arriveJd/departJd), an optional per-leg definition `leg` ({ profile, mode, accelG }), or `raw` (a waypoint / hold
 * stop kept verbatim). Brachistochrone legs with an empty arrival are solved from `accelG`; thrust legs always have
 * their arrival solved (constant-thrust rendezvous / intercept from the departure state, refined under gravity).
 * @returns {{ stops:Object[], errors:string[], warnings:string[], legs:Object[] }}
 */
export function resolveRoute(draft, ctx, parseDateToJd) {
  const errors = [], warnings = [];
  const stops = [];
  const n = draft.stops.length;
  if (n < 2) errors.push('A route needs at least two stops.');
  let prevTime = null;
  let prevValid = true;
  for (let i = 0; i < n; i++) {
    let d = draft.stops[i];
    const label = `Stop ${i + 1}`;
    // (a kept place handed over as it is stored, by code that does not know it as a stop like any other: the same
    // stop as a draft, so that its arrival is solved again and never kept beside a trip that no longer fits it)
    if (d.raw && isKeptPlace(d.raw) && !keptPlaceLost(d.raw)) d = keptDraft(d.raw, draft.profile);
    if (d.raw) {
      // course-change waypoint or start hold, recorded by a command: kept as is
      const stop = structuredClone(d.raw);
      if (isHold(stop) && i > 0 && !stop.was && !stop.left) errors.push(`${label}: the start position can only be the first stop.`);
      // (the place where a ship left its fleet, or the end of the trip it finished: it may leave from there at a date typed)
      if (stop.departJd == null && i < n - 1 && !isJoined(stop) && d.departStr !== undefined) {
        const p = parseStopTime(d.departStr, stop.arriveJd, parseDateToJd);
        if (p.error) errors.push(`${label} departure: ${p.error}.`);
        else if (p.blank) errors.push(`${label}: departure time required.`);
        else if (!(p.jd >= stop.arriveJd)) errors.push(`${label}: departure must not be before arrival.`);
        else stop.departJd = p.jd;
      }
      const t = stop.arriveJd ?? stop.departJd;
      if (t != null && prevTime != null && !(t >= prevTime)) errors.push(`${label}: this course change (${nameOfStop(stop, ctx)}) happens before the previous time; remove it or fix the earlier times.`);
      prevTime = stop.departJd ?? stop.arriveJd ?? prevTime;
      prevValid = true;
      stops.push(stop);
      continue;
    }
    // (a kept place, "where Gateway Station was", is a stop like any other: its arrival is solved against it again)
    const stop = d.kept ? { ref: null, kind: 'hold', ...(d.kept.motion ? { motion: d.kept.motion } : {}), was: d.kept.was, ...(d.kept.keptId ? { keptId: d.kept.keptId } : {}), arriveJd: null, departJd: null } : { ref: d.ref || null, arriveJd: null, departJd: null };
    if (d.atWorld && (d.kept || ctx.byId.get(stop.ref)?.type === 'fleet')) stop.atWorld = true; // (see berthOf)
    const legDef = i > 0 ? normalizeLegDef(d.leg) : null;
    if (legDef) stop.leg = legDef;
    const profile = legDef?.profile ?? draft.profile;
    const flyby = !!d.flyby && i > 0 && i < n - 1;
    if (flyby) stop.flyby = true;
    // optional parking-orbit altitude (km) used for departure/capture delta-v at this stop
    const parkRaw = d.parkAltStr !== undefined ? String(d.parkAltStr).trim() : (d.parkAltKm != null ? String(d.parkAltKm) : '');
    if (parkRaw !== '') {
      const alt = Number(parkRaw);
      if (!Number.isFinite(alt) || alt < 0) errors.push(`${label}: parking altitude must be a non-negative number of km.`);
      else stop.parkAltKm = alt;
    }
    let valid = true;
    if (d.kept) {
      if (stopSetAside(stop, ctx)) { errors.push(`${label}: ${nameOfStop(stop, ctx)} cannot be worked out any more. Choose another place for this stop, or remove it.`); valid = false; }
    } else if (!stop.ref) {
      const x = Number(d.x), y = Number(d.y), z = Number(d.z);
      if (![x, y, z].every(Number.isFinite) || [d.x, d.y, d.z].some((v) => v === '' || v == null)) {
        errors.push(`${label}: fixed point needs numeric x, y, z.`);
        valid = false;
      }
      stop.x = x || 0; stop.y = y || 0; stop.z = z || 0;
    } else if (!idExists(stop.ref, ctx)) { errors.push(`${label}: what this stop was at is no longer in the story. Choose another place for it, or remove the stop.`); valid = false; }
    else if (isSetAside(stop.ref, ctx)) { errors.push(`${label}: ${nameOf(stop.ref, ctx)} is set aside and has no place (it has a ⚠ in the list of objects). Put it right first, or choose another stop.`); valid = false; }
    // arrival
    if (i > 0) {
      if (profile === 'thrust') {
        if (prevTime != null && valid && prevValid) {
          const prev = { ...stops[i - 1], departJd: prevTime };
          const spec = { profile: 'thrust', mode: legDef?.mode ?? 'rendezvous', accelG: legDef?.accelG ?? draft.accelG ?? DEFAULT_ACCEL_G };
          const res = solveThrustLegNow(prev, stop, prevTime, spec, ctx);
          if (res.ok) { stop.arriveJd = res.arriveJd; stop.solved = true; }
          else errors.push(`${label}: no constant-thrust solution from the previous stop (${res.reason}).`);
        } else errors.push(`${label}: the arrival is solved from the previous stop's departure; fix that first.`);
      } else {
        const p = d.arriveStr !== undefined ? parseStopTime(d.arriveStr, prevTime, parseDateToJd) : (d.arriveJd != null ? { jd: d.arriveJd } : { blank: true });
        const accelG = profile === 'brachistochrone' ? (legDef?.accelG ?? draft.accelG) : null;
        if (p.error) errors.push(`${label} arrival: ${p.error}.`);
        else if (p.blank) {
          const canSolve = profile === 'brachistochrone' && accelG > 0;
          if (canSolve && prevTime != null && valid && prevValid) {
            const T = solveBrachistochroneTime(stops[i - 1], stop, prevTime, accelG, ctx);
            stop.arriveJd = prevTime + T;
            stop.solved = true;
          } else if (canSolve) errors.push(`${label}: arrival cannot be solved until the previous stop and departure are valid.`);
          else errors.push(`${label}: arrival time required${profile === 'brachistochrone' ? ' (or set an acceleration to solve it)' : ''}.`);
        } else stop.arriveJd = p.jd;
      }
      if (stop.arriveJd != null && prevTime != null && !(stop.arriveJd > prevTime)) errors.push(`${label}: arrival must be after the previous departure.`);
      if (stop.arriveJd != null) prevTime = stop.arriveJd;
    }
    // departure (a flyby departs the instant it arrives)
    if (flyby) {
      if (stop.arriveJd == null) errors.push(`${label}: a flyby needs an arrival time.`);
      else stop.departJd = stop.arriveJd;
    } else if (i < n - 1) {
      const p = d.departStr !== undefined ? parseStopTime(d.departStr, prevTime, parseDateToJd) : (d.departJd != null ? { jd: d.departJd } : { blank: true });
      if (p.error) errors.push(`${label} departure: ${p.error}.`);
      else if (p.blank) errors.push(`${label}: departure time required.`);
      else {
        stop.departJd = p.jd;
        if (i > 0 && stop.arriveJd != null && !(stop.departJd >= stop.arriveJd)) errors.push(`${label}: departure must not be before arrival.`);
        prevTime = stop.departJd;
      }
    }
    prevValid = valid;
    // where the kept place is at this stop's own date, for older copies of the tool only (this one does not read it)
    if (d.kept && valid) {
      const t = stop.arriveJd ?? stop.departJd;
      const p = Number.isFinite(t) ? stopPosition(stop, t, ctx, 0, '') : null;
      if (p && p.every(Number.isFinite)) { stop.x = p[0]; stop.y = p[1]; stop.z = p[2]; }
    }
    stops.push(stop);
  }
  // legs summary (only when consistent)
  const legs = [];
  if (!errors.length && n >= 2) {
    const tmp = { id: `__draft_${Math.random()}`, motion: { kind: 'route', profile: draft.profile, accelG: draft.accelG ?? undefined, stops } };
    for (let i = 0; i < n - 1; i++) {
      if (stops[i].departJd == null || stops[i + 1].arriveJd == null || stops[i + 1].arriveJd === stops[i].departJd) continue;
      const leg = legData(tmp, i, ctx, 0);
      legs.push(leg);
      const spec = legSpec(tmp.motion, i);
      if (spec.profile === 'brachistochrone') {
        const accelG = auDay2ToMS2(leg.accel) / G0_M_S2;
        const nominal = spec.accelG;
        if (nominal > 0 && !stops[i + 1].solved && !leg.cut && Math.abs(accelG / nominal - 1) > 0.01) {
          warnings.push(`Leg ${i + 1}: the explicit arrival time needs ${accelG.toPrecision(3)} g, not the nominal ${nominal} g (clear the arrival to solve it from the acceleration).`);
        }
        if (accelG < 0.01) warnings.push(`Leg ${i + 1}: ${accelG.toFixed(4)} g is below ~0.01 g; solar gravity is not negligible at this thrust.`);
      }
      if (spec.profile === 'thrust' && spec.accelG > 0 && spec.accelG < 0.003) warnings.push(`Leg ${i + 1}: below ~0.003 g the Sun's pull is a large fraction of the thrust; the solution is approximate.`);
      if (spec.profile === 'ballistic' && leg.fallback) warnings.push(`Leg ${i + 1}: no ballistic solution; drawn as a straight line.`);
      if (spec.profile === 'ballistic' && leg.ballistic && leg.ballistic.e >= 1) warnings.push(`Leg ${i + 1}: hyperbolic transfer (e = ${leg.ballistic.e.toFixed(2)}); very fast for a ballistic coast.`);
    }
    if (stops.some((st, i) => st.flyby && !(legSpec(tmp.motion, i - 1).profile === 'ballistic' && legSpec(tmp.motion, i).profile === 'ballistic'))) {
      warnings.push('Flyby stops get a gravity-assist analysis only between ballistic legs; elsewhere they are zero-dwell waypoints.');
    }
    for (let i = 0; i < n - 1; i++) legCache.delete(`${tmp.id}#${i}`);
  }
  return { stops, errors, warnings, legs };
}

const PROFILE_LABEL = { thrust: 'torch', ballistic: 'ballistic', brachistochrone: 'brachistochrone', linear: 'linear', drift: 'drift' };

/** Short human description of a motion. */
export function motionSummary(obj, ctx) {
  const m = obj.motion || {};
  switch (m.kind) {
    case 'orbit': return atKeptPlace(m) ? `A fixed distance from ${parentName(m, ctx)}` : `Orbit about ${parentName(m, ctx)}`;
    case 'colocated': return isJoined(m) ? `${obj.type === 'fleet' ? 'With' : 'In'} ${parentName(m, ctx)}` : `${m.label ? m.label + ' — ' : ''}${atPlace(parentName(m, ctx))}`;
    case 'lagrange': return `${nameOf(m.primary, ctx)}–${nameOf(m.secondary, ctx)} ${m.point}`;
    case 'fixed': return 'Fixed heliocentric point';
    case 'route': {
      const profiles = new Set();
      for (let i = 0; i < m.stops.length - 1; i++) if (m.stops[i + 1].arriveJd == null || m.stops[i + 1].arriveJd !== m.stops[i].departJd) profiles.add(PROFILE_LABEL[legSpec(m, i).profile] ?? legSpec(m, i).profile);
      const prof = [...profiles].join(' + ') || PROFILE_LABEL[m.profile] || m.profile;
      const accel = m.profile === 'brachistochrone' && m.accelG && profiles.size === 1 ? `, ${m.accelG} g` : '';
      return `Route (${prof}${accel}): ${m.stops.filter((s, i) => !(s.left && m.stops[i + 1])).map((s) => (isJoined(s) ? `with ${nameOf(s.ref, ctx)}` : s.ref ? nameOf(s.ref, ctx) : s.was ? nameOfStop(s, ctx) : isWaypoint(s) ? '(course change)' : isHold(s) ? 'start' : 'point')).join(' → ')}`;
    }
    default: return 'Unknown motion';
  }
}

/**
 * The ids a motion itself refers to: what it is placed at, the stops of its trip, the place a command recorded as
 * its start. Not what the kept motions of deleted objects inside it refer to (those are worked out as objects of
 * their own, and may well come back to this one at another date, as the deleted object's trip did).
 */
export function directRefs(m) {
  if (!m) return [];
  if (m.kind === 'orbit' || m.kind === 'colocated') return m.parent ? [m.parent] : [];
  if (m.kind === 'lagrange') return [m.primary, m.secondary];
  if (m.kind === 'route') {
    const out = [];
    for (const s of m.stops || []) for (const x of [s, s?.aborted]) {
      if (!x) continue;
      if (x.ref) out.push(x.ref);
      else if (isHold(x) && !x.was && x.motion) out.push(...directRefs(x.motion));
    }
    return out;
  }
  return [];
}

/**
 * Everything a motion refers to by id, at any depth: worlds, objects of the story, the names of kept motions, and
 * what those kept motions refer to in their turn. (`seen`: the names already looked into. Kept motions may refer to
 * one another in a ring, as the objects did.)
 */
function allRefs(m, seen = null) {
  if (!m) return [];
  const named = (name) => {
    seen ??= new Set();
    if (seen.has(name)) return [];
    seen.add(name);
    const g = keptDefs.get(name);
    return g ? [name, ...allRefs(g.motion, seen)] : [name];
  };
  if (m.kind === 'orbit' || m.kind === 'colocated') return m.parent ? [m.parent] : m.parentMotion ? allRefs(m.parentMotion, seen) : m.parentKeptId ? named(m.parentKeptId) : [m.parent];
  if (m.kind === 'lagrange') return [m.primary, m.secondary];
  if (m.kind === 'route') {
    const out = [];
    for (const s of m.stops) for (const x of [s, s?.aborted]) {
      if (!x) continue;
      if (x.ref) out.push(x.ref);
      if (!isHold(x)) continue;
      if (x.motion) out.push(...allRefs(x.motion, seen));
      else if (x.keptId) out.push(...named(x.keptId));
    }
    return out;
  }
  return [];
}

/**
 * Ids referenced by an object's motion: worlds and objects of the story. (Not the names of kept places, which are
 * no objects: see keptRefsOf.)
 */
export function referencedIds(obj) {
  return allRefs(obj.motion || {}).filter((id) => !isKeptId(id));
}

/** The names of the kept motions a motion uses, at any depth (also those the kept motions use in their turn). */
export function keptRefsOf(m) {
  return allRefs(m || {}).filter(isKeptId);
}
