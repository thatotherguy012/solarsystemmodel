// Fleets that hold ships, with dates, and fleets attached to one another.
//
// A SHIP IN A FLEET IS A SHIP PARKED AT THAT FLEET, and its own route says from when until when:
//
//   { ref: <fleet>, joined: true, arriveJd: <joined>, departJd: <left, or null> }     a stop of its route
//   { kind: 'colocated', parent: <fleet>, joined: true }                              in it from the beginning
//
// So while it is in the fleet it is where the fleet is, whatever is done to the fleet's course, at any date; the trips it
// made before stay in its route and the trips it makes afterwards follow in it; and everything that understands a stop
// at an object (positions, deleting, "set aside", the light-lag view, older copies of the tool) understands it.
// An ATTACHED FLEET is the same one level up: a fleet parked at another fleet, which sets the course for both.
//
// This file: who is in what at a date (groupsOf), and the changes: joining, leaving, deleting a fleet, and what becomes
// of ships that joined or left later when a fleet is sent elsewhere at an earlier date (followFleets). All of it works on
// plain lists of objects and changes none in place; src/sim/store.js makes the steps of the history.
import { vsub, vlen } from '../astro/vec3.js';
import { AU_KM } from '../astro/constants.js';
import {
  createContext, carrierAt, isJoined, isWaypoint, isHold, legSpec, routePhase, routeState, terminalDrift,
  customPosition, velocityOf, positionOf, stopStateOf, hostWorldId, existsAt, isSetAside, dependentsOf, settleDrift, checkTrips, stopFrameBodyOf, nameOf, driveOf, DEFAULT_ACCEL_G, alongLeg, problemIfSaved, berthOf,
} from './custom.js';
import { hasBody } from './ephemeris.js';
import { workOut } from './upgradeRoutes.js';

/** What can be a member of a fleet: things that fly. (A fleet joined to a fleet is attached, not a member.) */
export const FLEET_SHIPS = new Set(['ship', 'probe']);
export const isFleet = (o) => o?.type === 'fleet';
/** The leg of no length that leads into a fleet, or out of one. */
const HOP = { profile: 'linear' };
/** "At the same place": this close, and hardly moving against each other. */
const TOGETHER_KM = 1000, TOGETHER_AU_DAY = 1e-4;
const clone = (x) => structuredClone(x);

// ---------------------------------------------------------------------------------------------- reading

/**
 * The stays of an object in fleets, in order: { fleet, from, until, stop }. `from` is -Infinity for one that has been
 * there from the beginning, `until` Infinity while it has not left; `stop`: the stop of its route (null: no route).
 */
export function staysOf(o) {
  const m = o?.motion;
  if (!m) return [];
  if (m.kind === 'colocated') return isJoined(m) ? [{ fleet: m.parent, from: -Infinity, until: Infinity, stop: null }] : [];
  if (m.kind !== 'route' || !Array.isArray(m.stops)) return [];
  const out = [];
  m.stops.forEach((s, i) => {
    if (!isJoined(s)) return;
    const last = i === m.stops.length - 1;
    out.push({ fleet: s.ref, from: i === 0 ? -Infinity : s.arriveJd ?? -Infinity, until: last ? Infinity : s.departJd ?? Infinity, stop: i });
  });
  return out;
}
/** The stay an object is in at a date, or null. (On the date it leaves it has left.) */
export const stayAt = (o, jd) => staysOf(o).find((b) => jd >= b.from && jd < b.until) ?? null;
/** The id of the fleet an object is in, or attached to, at a date; or null. (Whether that fleet exists then: see memberAt.) */
export const fleetAt = (o, jd) => stayAt(o, jd)?.fleet ?? null;
/**
 * The stay an object is in at a date, in a fleet that exists then; or null. Being in a fleet never makes a ship stop existing: before
 * its fleet is formed, and after it has ended, it is a ship on its own.
 */
export function memberAt(o, jd, ctx) { const b = stayAt(o, jd), f = b && ctx.byId.get(b.fleet); return f && existsAt(f, jd) ? b : null; }

/**
 * An object that is with a fleet which does not exist at a date (not formed yet, or ended) is on its own, and is and does what the
 * fleet's own course says: that course as an object of this one's name. Any other object: itself.
 */
export function stoodFor(o, jd, ctx) {
  for (let k = 0; k < 40; k++) {
    const b = stayAt(o, jd), f = b && ctx.byId.get(b.fleet);
    if (!f || existsAt(f, jd)) return o;
    o = { ...f, name: o.name, type: o.type, existsFromJd: null, existsUntilJd: null };
  }
  return o;
}

/** The object's own faction at a date (not that of a fleet it may be in): `factionWas` holds the earlier ones. */
export function ownFactionAt(o, jd) {
  for (const w of o?.factionWas ?? []) if (jd < w.until) return w.faction ?? null;
  return o?.faction ?? null;
}

const EMPTY = [];
/** Just after a date (an object still exists on its last date). */
const after = (jd) => jd + 1e-9;

/**
 * Who is in what, at every date. Between two dates at which anything joins, leaves, appears, ends or changes faction
 * nothing changes, so what is worked out for one date holds until the next (`epoch`): while time runs, the page
 * compares one number a frame.
 * @param {Object[]} objects
 * @param {{id:string, name:string, color:string}[]} factions
 */
export function buildGroups(objects, factions) {
  const byId = new Map(objects.map((o) => [o.id, o]));
  const factionById = new Map(factions.map((f) => [f.id, f]));
  const dates = new Set();
  const add = (jd) => { if (Number.isFinite(jd)) dates.add(jd); };
  let any = false; // is any object in a fleet at any date?
  for (const o of objects) {
    for (const b of staysOf(o)) if (byId.has(b.fleet)) { any = true; add(b.from); add(b.until); }
    add(o.existsFromJd);
    if (Number.isFinite(o.existsUntilJd)) add(after(o.existsUntilJd));
    for (const w of o.factionWas ?? EMPTY) add(w.until);
  }
  const at = [...dates].sort((a, b) => a - b);
  const epoch = (jd) => { let lo = 0, hi = at.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (at[mid] <= jd) lo = mid + 1; else hi = mid; } return lo; };
  const made = new Map();

  function make(jd) {
    const fleetOf = new Map(), ships = new Map(), attached = new Map(), factionOf = new Map();
    for (const o of objects) {
      const f = fleetAt(o, jd);
      if (f == null || f === o.id || !byId.has(f) || !existsAt(byId.get(f), jd)) continue;
      fleetOf.set(o.id, f);
      if (!existsAt(o, jd)) continue;
      const into = isFleet(o) ? attached : ships;
      if (!into.has(f)) into.set(f, []);
      into.get(f).push(o.id);
    }
    const known = (id) => (id != null && factionById.has(id) ? id : null);
    const faction = (o, depth = 0) => {
      if (factionOf.has(o.id)) return factionOf.get(o.id);
      const f = isFleet(o) ? null : byId.get(fleetOf.get(o.id));
      const v = f && depth < 8 ? faction(f, depth + 1) : known(ownFactionAt(o, jd));
      factionOf.set(o.id, v);
      return v;
    };
    for (const o of objects) faction(o);
    /** the fleet that sets the course for this one: itself, unless it is attached to another */
    const leaderOf = (id) => { let x = id; for (let k = 0; k < 40 && fleetOf.has(x); k++) x = fleetOf.get(x); return x; };
    const under = (id, list) => { for (const a of attached.get(id) ?? EMPTY) if (!list.includes(a)) { list.push(a); under(a, list); } return list; };
    return {
      /** the fleet it is in (a ship) or attached to (a fleet), or null */
      fleetOf: (id) => fleetOf.get(id) ?? null,
      /** the ships in a fleet that exist at this date, by id */
      shipsOf: (id) => ships.get(id) ?? EMPTY,
      /** the fleets attached to this one directly */
      attachedTo: (id) => attached.get(id) ?? EMPTY,
      leaderOf,
      /** every fleet that travels as one body with this one, the leader first (only itself when nothing is attached) */
      bodyOf: (id) => { const l = leaderOf(id); return [l, ...under(l, [])]; },
      /** what is drawn for this object: itself, or the leading fleet that carries it */
      carrierOf: leaderOf,
      name: (id) => byId.get(id)?.name ?? '',
      factionOf: (id) => factionOf.get(id) ?? null,
      colorOf: (id) => factionById.get(factionOf.get(id))?.color ?? byId.get(id)?.color ?? '#9aa6b8',
    };
  }
  /** The faction of one object at a date, a ship's in a fleet being the fleet's. */
  const factionAt = (o, jd, depth = 0) => {
    const f = isFleet(o) || depth > 8 ? null : byId.get(fleetAt(o, jd));
    if (f && f !== o && existsAt(f, jd)) return factionAt(f, jd, depth + 1);
    const own = ownFactionAt(o, jd);
    return own != null && factionById.has(own) ? own : null;
  };
  return {
    any, factions, factionById, dates: at, epoch,
    /** Every faction an object is in, one after the other: [{ faction, from, until }] (from -Infinity, until Infinity), whether by itself or through a fleet. */
    factionsOf(id) {
      const o = byId.get(id), out = [];
      if (!o) return out;
      for (const [i, t] of [-Infinity, ...at].entries()) {
        const faction = factionAt(o, i ? t : (at[0] ?? 0) - 1), last = out[out.length - 1];
        if (!last) out.push({ faction, from: t, until: Infinity });
        else if (last.faction !== faction) { last.until = t; out.push({ faction, from: t, until: Infinity }); }
      }
      return out;
    },
    /** Who is in what at a date. The same object for every date of the same stretch. */
    at(jd) {
      const k = epoch(jd);
      let g = made.get(k);
      if (!g) { g = { ...make(k === 0 ? (at[0] ?? jd) - 1 : at[k - 1]), epoch: k }; made.set(k, g); if (made.size > 64) made.delete(made.keys().next().value); }
      return g;
    },
  };
}

let last = null;
/** The groups of the scenario on screen (kept until its objects or factions change). */
export function groupsOf(state) {
  if (!last || last.objects !== state.objects || last.list !== state.factions) last = { objects: state.objects, list: state.factions, groups: buildGroups(state.objects, state.factions ?? EMPTY) };
  return last.groups;
}
/** Who is in what on the clock's date. */
export const groupsNow = (state) => groupsOf(state).at(state.jd);

// ---------------------------------------------------------------------------------------------- places and routes

/** The place alone of a stop: without its dates, and without what belongs to the trip that led there. */
function bareStop(s) {
  const { arriveJd: _a, departJd: _d, leg: _l, flyby: _f, aborted: _x, solved: _s, joined, left: _w, ...place } = clone(s);
  return joined ? { ...place, atWorld: true } : place;
}
/** The same stop for one that is not in that fleet itself: at the fleet, and at the world where it stands (berthOf in custom.js). */
function unjoined(s) {
  if (!s.joined) return s;
  const { joined: _j, ...x } = s;
  return { ...x, atWorld: true };
}
/** The place of a motion that is no route, as a stop. */
const stopOfMotion = (m) => (m.kind === 'colocated' && m.parent && !isJoined(m) && m.lat == null ? { ref: m.parent } : { ref: null, kind: 'hold', motion: clone(m) });

/** A ship's state at a date as a stop: from there it flies on as it was flying (engines off). */
const waypointAt = (st, jd, extra = {}) => ({ ref: null, kind: 'waypoint', x: st.r[0], y: st.r[1], z: st.r[2], vx: st.v[0], vy: st.v[1], vz: st.v[2], arriveJd: jd, departJd: jd, ...extra });

/** A stop's planned destination, without what a later change of course did to it. */
function planned(s) { const p = clone(s.aborted ?? s); delete p.aborted; return p; }

/** The defaults of a route for something that had none. */
function routeDefaults(o) {
  if (o.motion?.kind === 'route') { const { stops: _s, ...rest } = o.motion; return rest; }
  const d = driveOf(o);
  return d?.kind === 'coast' ? { kind: 'route', profile: 'ballistic' } : { kind: 'route', profile: 'thrust', accelG: d?.accelG ?? DEFAULT_ACCEL_G };
}
/** A route of one stop that says no date is a place: written as one. */
function tidy(m) {
  if (m.kind !== 'route' || m.stops.length !== 1) return m;
  const s = m.stops[0];
  if (s.arriveJd != null || s.departJd != null) return m;
  if (isJoined(s)) return { kind: 'colocated', parent: s.ref, joined: true };
  return isHold(s) && s.motion && s.was == null ? s.motion : m;
}

/**
 * The route of an object up to a date, as it was flown, ending where it is then: what it was to do afterwards is gone.
 * @returns {Object[]} stops; the last one ends at jd
 */
function historyUntil(o, jd, ctx) {
  const m = o.motion || {};
  if (m.kind !== 'route' || !m.stops?.length) {
    return [isJoined(m) ? { ref: m.parent, joined: true, arriveJd: null, departJd: jd } : { ref: null, kind: 'hold', motion: clone(m), arriveJd: null, departJd: jd }];
  }
  const ph = routePhase(m, jd);
  if (ph.kind === 'transit') {
    const st = routeState(o, jd, ctx);
    return [...m.stops.slice(0, ph.leg + 1).map(clone), waypointAt(st, jd, { aborted: planned(m.stops[ph.leg + 1]) })];
  }
  const keep = m.stops.slice(0, (ph.stop ?? 0) + 1).map(clone), end = keep[keep.length - 1];
  if (ph.kind === 'arrived' && terminalDrift(o, ctx) && !(isWaypoint(end) && end.arriveJd === jd)) {
    const st = routeState(o, jd, ctx);
    end.departJd = end.arriveJd ?? jd;
    return [...keep, waypointAt(st, jd, { leg: { profile: 'drift' } })];
  }
  // (a stay that began at this very moment has not been one: joined and gone again at the same date)
  // (nor has a place where it has just been left by a fleet, when it joins another at that moment)
  if ((isJoined(end) || end.left) && end.arriveJd === jd && keep.length > 1) { keep.pop(); keep[keep.length - 1].departJd = jd; return keep; }
  end.departJd = jd;
  return keep;
}

/** The world an object is at or round at a date; also at the very moment it sets out from it, or gets there. */
function worldAt(id, jd, ctx) {
  const c = carrierAt(id, jd, ctx);
  return c?.kind === 'leg' ? stopFrameBodyOf(berthOf({ ref: id, joined: true }, jd, ctx) ?? null, ctx, jd) : hostWorldId(id, jd, ctx);
}
/** Where a fleet is at rest at a date, as a bare stop (at the very moment it sets out it still is); null while it is under way or drifts. */
function restingAt(fleetId, jd, ctx) {
  let s = { ref: fleetId, joined: true };
  for (let k = 0; k < 40; k++) {
    const b = berthOf(s, jd, ctx);
    if (b === undefined) return bareStop(isHold(s) && s.motion && s.was == null ? stopOfMotion(s.motion) : s);
    if (b === null) return null;
    s = b;
  }
  return null;
}
/**
 * The stop from which a ship of a fleet starts on a course of its own at a date: the place where the fleet is at rest, or the point
 * where it drifts. [] when the fleet is under way: the ship then starts from the stay itself, at the fleet's speed. Null: nowhere.
 */
function startsFrom(fleetId, jd, ctx) {
  const rest = restingAt(fleetId, jd, ctx);
  if (rest) return [{ ...rest, arriveJd: jd, departJd: jd, left: true, leg: { ...HOP } }];
  const c = carrierAt(fleetId, jd, ctx);
  return !c ? null : c.kind === 'leg' ? [] : [{ ...stopsAfterLeaving(fleetId, jd, ctx)[0], departJd: jd }];
}
/** Are two objects at the same place at a date: at the same world, or at one point of the same course? */
export function areTogether(a, b, jd, ctx) {
  if (isSetAside(a.id, ctx) || isSetAside(b.id, ctx)) return false;
  const wa = worldAt(a.id, jd, ctx), wb = worldAt(b.id, jd, ctx);
  if (wa || wb) return wa === wb;
  const d = vlen(vsub(customPosition(a, jd, ctx), customPosition(b, jd, ctx))) * AU_KM;
  return d < TOGETHER_KM && vlen(vsub(velocityOf(a.id, jd, ctx), velocityOf(b.id, jd, ctx))) < TOGETHER_AU_DAY;
}

/** Would `o` be going round in a circle in `fleetId`: is that fleet itself in, or attached to, o (at any date)? */
export function wouldCircle(o, fleetId, ctx) {
  const seen = new Set(), walk = (id) => {
    if (id === o.id) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    return staysOf(ctx.byId.get(id)).some((b) => walk(b.fleet));
  };
  return walk(fleetId);
}

/** Why an object cannot join a fleet (or be attached to it) at a date, in words, or null when it can. */
export function whyNotJoin(o, fleet, jd, ctx) {
  const word = isFleet(o) ? 'attached to' : 'put in';
  if (!isFleet(fleet)) return `${fleet?.name ?? 'That'} is not a fleet.`;
  if (o.id === fleet.id) return 'A fleet cannot be attached to itself.';
  if (!isFleet(o) && !FLEET_SHIPS.has(o.type)) return `${o.name} is a ${o.type}: only ships and probes can be in a fleet.`;
  for (const x of [o, fleet]) if (isSetAside(x.id, ctx)) return `${x.name} is set aside: it has no place. Put it right first.`;
  if (fleetAt(o, jd) === fleet.id) return `${o.name} is already ${isFleet(o) ? 'attached to' : 'in'} ${fleet.name}.`;
  if (wouldCircle(o, fleet.id, ctx)) return `${fleet.name} is itself attached to ${o.name}. Detach it first.`;
  if (!existsAt(o, jd) || !existsAt(fleet, jd)) return `${(existsAt(o, jd) ? fleet : o).name} does not exist on this date.`;
  if (!areTogether(o, fleet, jd, ctx)) return `${o.name} is not where ${fleet.name} is on this date, so it cannot be ${word} it now.`;
  return null;
}

/** Has it stayed where it is since the beginning (no trip before this date)? Then it can be in a fleet from the beginning. */
export function neverMoved(o, jd) {
  const m = o.motion || {};
  if (m.kind !== 'route') return true;
  const s = m.stops?.[0];
  return !s || s.departJd == null || jd < s.departJd;
}

/**
 * The motion of an object that joins a fleet at a date. What it did before stays; what it was to do afterwards goes.
 * @param {number|null} jd null: it has been in the fleet from the beginning
 */
export function joinMotion(o, fleetId, jd, ctx) {
  if (jd == null) return { kind: 'colocated', parent: fleetId, joined: true };
  return { ...routeDefaults(o), stops: [...historyUntil(o, jd, ctx), { ref: fleetId, joined: true, arriveJd: jd, departJd: null, leg: { ...HOP } }] };
}

/**
 * The stops that follow a stay that ends at a date: where one is that has just left what carried it.
 *   at rest        the place where the fleet is, as a stop of its own: it stays there when the fleet goes on
 *   under way      the rest of that trip, exactly as the fleet flies it; it then stays where it arrives
 *   engines off    it drifts on from the same point at the same speed
 */
function stopsAfterLeaving(fleetId, jd, ctx) {
  const c = carrierAt(fleetId, jd, ctx);
  if (!c) return null;
  if (c.kind === 'leg') {
    const m = c.obj.motion, end = planned(m.stops[c.leg + 1]), spec = legSpec(m, c.leg);
    return [{ ...bareStop(end), arriveJd: end.arriveJd, departJd: null, ...(end.solved ? { solved: true } : {}), leg: { profile: spec.profile, mode: spec.mode, ...(spec.accelG != null ? { accelG: spec.accelG } : {}), along: true } }];
  }
  if (c.kind === 'drift') settleDrift(c.obj, jd, ctx);
  if (c.kind === 'drift') return [waypointAt({ r: customPosition(c.obj, jd, ctx), v: velocityOf(c.obj.id, jd, ctx) }, jd, { left: true, leg: { ...HOP } })];
  return [{ ...(c.stop ? bareStop(c.stop) : stopOfMotion(c.obj.motion)), arriveJd: jd, departJd: null, left: true, leg: { ...HOP } }];
}

/**
 * The motion of an object that leaves its fleet at a date, or null when it is in none then. `back`: one that came straight from another
 * fleet at that very moment is in that one again (false: it leaves both).
 */
export function leaveMotion(o, jd, ctx, back = true) {
  const b = stayAt(o, jd);
  if (!b) return null;
  const keep = historyUntil(o, jd, ctx), end = keep[keep.length - 1];
  if (!isJoined(end) || (b.from === jd && back)) { // (it joined at this very moment: it is as if it had not, also when it came straight from another fleet)
    end.departJd = null;
    return tidy({ ...routeDefaults(o), stops: keep });
  }
  const next = stopsAfterLeaving(end.ref, jd, ctx);
  return next ? { ...routeDefaults(o), stops: [...keep, ...next] } : null;
}

/**
 * Where a new course starts for one that is in a fleet: its history up to now, and the stop it leaves from. (For
 * courseBase in src/sim/commands.js.) Under way, that is the stay itself: it leaves from where the fleet is then.
 */
export function leaveForCourse(o, jd, ctx) {
  const b = stayAt(o, jd);
  if (!b) return null;
  const keep = historyUntil(o, jd, ctx), end = keep[keep.length - 1];
  if (!isJoined(end)) return keep;
  const start = startsFrom(end.ref, jd, ctx);
  return start && [...keep, ...start];
}

/**
 * What an object is still to do after a date (null: all it ever does), and would no longer do if it joined a fleet then: in words,
 * "Earth → Mars → Ceres", and the date it sets out. Null when it has nothing planned.
 * @returns {{text:string, from:number|null}|null}
 */
export function laterPlans(o, jd, ctx) {
  const m = o.motion;
  if (m?.kind !== 'route' || !m.stops?.length) return null;
  const ph = jd == null ? { kind: 'before', stop: 0 } : routePhase(m, jd), at = ph.kind === 'transit' ? null : ph.stop ?? 0, from = at == null ? ph.leg + 1 : at + 1;
  const named = (s) => (s.ref ? nameOf(s.ref, ctx) : s.was ? `where ${s.was} was` : isWaypoint(s) ? null : 'a point in space');
  const to = m.stops.slice(from).map((s) => s.aborted ?? s).filter((s) => !s.left).map(named).filter(Boolean);
  if (!to.length) return null;
  const A = at == null ? null : m.stops[at], world = A && stopFrameBodyOf(A, ctx, A.departJd);
  return { text: [...(world ? [nameOf(world, ctx)] : []), ...to].join(' → '), from: A?.departJd ?? null };
}

// ---------------------------------------------------------------------------------------------- factions on objects

/** The same object with this faction history: earlier ones ({ until, faction }), then the one from then on. */
function withFaction(o, was, faction) {
  const list = [];
  for (const w of was) {
    const end = list[list.length - 1];
    if (end && (end.faction ?? null) === (w.faction ?? null)) end.until = w.until; else list.push({ until: w.until, faction: w.faction ?? null });
  }
  while (list.length && (list[list.length - 1].faction ?? null) === (faction ?? null)) list.pop();
  const { faction: _f, factionWas: _w, ...rest } = o;
  return { ...rest, ...(faction != null ? { faction } : {}), ...(list.length ? { factionWas: list } : {}) };
}
/**
 * The object in another faction (null: in none).
 * @param {number|null} fromJd from this date until the next change that is noted, or for good; the days before and that later change
 *   stay as they are. Null: for the whole story
 */
export function setFactionOf(o, faction, fromJd = null) {
  if (fromJd == null) return withFaction(o, [], faction);
  const was = o.factionWas ?? [], head = was.filter((w) => w.until <= fromJd), rest = was.filter((w) => w.until > fromJd);
  if (head[head.length - 1]?.until !== fromJd) head.push({ until: fromJd, faction: ownFactionAt(o, fromJd) });
  // (a change that is noted for a later date stays: this one holds until then)
  return rest.length ? withFaction(o, [...head, { until: rest[0].until, faction }, ...rest.slice(1)], o.faction ?? null) : withFaction(o, head, faction);
}
/** The next change of faction that is noted for an object after a date: { jd, faction }, or null. */
export function nextFactionChange(o, jd) {
  const w = (o?.factionWas ?? []).find((x) => x.until > jd);
  return w ? { jd: w.until, faction: ownFactionAt(o, w.until) } : null;
}
/** The object without a faction that is being deleted. */
export function withoutFaction(o, id) {
  if (o.faction !== id && !(o.factionWas ?? []).some((w) => w.faction === id)) return o;
  return withFaction(o, (o.factionWas ?? []).map((w) => (w.faction === id ? { ...w, faction: null } : w)), o.faction === id ? null : o.faction ?? null);
}
/** The object in the factions X had from one date to another; its own before and after. */
function withFactionsOf(o, X, from, until) {
  const at = [from, until, ...(o.factionWas ?? []).map((w) => w.until), ...(X.factionWas ?? []).map((w) => w.until)].filter(Number.isFinite).sort((a, b) => a - b);
  const value = (jd) => ownFactionAt(jd >= from && jd < until ? X : o, jd);
  if (!at.length) return withFaction(o, [], value(0));
  return withFaction(o, at.map((jd, i) => ({ until: jd, faction: value(i ? at[i - 1] : jd - 1) })), value(at[at.length - 1]));
}
/** One that leaves a fleet stays in the fleet's faction from then on; the days before it was in the fleet keep its own. */
function keepFleetFaction(o, faction, jd, sinceEver) {
  if (isFleet(o) || ownFactionAt(o, jd) === faction) return o;
  return setFactionOf(o, faction, sinceEver && !o.factionWas?.length ? null : jd);
}
/** Has this stay lasted since ever: from the beginning, in a fleet that has none? */
const sinceEver = (b, fleet) => b.from === -Infinity && fleet?.existsFromJd == null;

// ---------------------------------------------------------------------------------------------- the changes, on lists

const replaced = (objects, map) => (map.size ? objects.map((o) => map.get(o.id) ?? o) : objects);

/** Put ships in a fleet, or attach fleets to it, at a date (null: from the beginning). */
export function joinFleet(objects, ids, fleetId, jd, ctx) {
  const map = new Map();
  for (const id of ids) { const o = ctx.byId.get(id); if (o) map.set(id, { ...o, motion: joinMotion(o, fleetId, jd, ctx) }); }
  return replaced(objects, map);
}
/**
 * Why putting these in that fleet would leave something without a place (a circle of trips, or of stays in the past),
 * in words; or null. It is tried on a copy.
 */
export function joinProblem(objects, ids, fleetId, jd, ctx) {
  const next = joinFleet(objects, ids, fleetId, jd, ctx), c = createContext(next);
  checkTrips(c);
  const p = newProblem(c, ctx)?.[1] ?? followProblem(next, ctx);
  return p ? `${p.why[0].toUpperCase()}${p.why.slice(1)}.` : null;
}
/** The first object that is set aside in one version of the story and not in another, one that is itself at fault if there is one. */
function newProblem(now, before) {
  const list = [...now.problems].filter(([id]) => !before.problems.has(id));
  return list.find(([, x]) => x.kind !== 'depends') ?? list[0] ?? null;
}
/**
 * Would the ships that leave a fleet later be left without a place once they are brought up to date (followFleets)? So it is
 * when a fleet is sent to a ship that leaves it only afterwards: the ship would be on its way to itself.
 */
export function followProblem(next, before) {
  const r = followFleets(next, before);
  if (!r.moved.length && !r.missed.length) return null;
  const was = createContext(next), c = createContext(r.objects);
  checkTrips(was); checkTrips(c);
  const p = newProblem(c, was);
  if (!p) return null;
  const { name } = c.byId.get(p[0]);
  const why = `${name} leaves its fleet at a later date, and its way from there would lead back to itself`, advice = `Choose another destination, or change first what ${name} does later.`;
  return { kind: 'circle', why, advice, root: { kind: 'circle', why, advice } };
}
/** Why an object cannot be saved like this (problemIfSaved of custom.js), the ships that leave or join its fleet later included; or null. */
export function problemAfter(candidate, objects) {
  const p = problemIfSaved(candidate, objects);
  if (p || !objects.some((o) => o.id === candidate.id) || !anyDated(objects)) return p;
  return followProblem(objects.map((o) => (o.id === candidate.id ? candidate : o)), createContext(objects));
}
/** Take ships out of their fleet, or fleets from the one they are attached to, at a date. `factionOf(id)`: their faction then. */
export function leaveFleet(objects, ids, jd, ctx, factionOf) {
  const map = new Map();
  for (const id of ids) {
    const o = ctx.byId.get(id), b = o && stayAt(o, jd);
    let motion = b && leaveMotion(o, jd, ctx);
    // (back in the fleet it came from, unless that has been sent to it meanwhile: each would wait for the other)
    if (motion && b.from === jd && stayAt({ motion }, jd) && problemIfSaved({ ...o, motion }, objects)) motion = leaveMotion(o, jd, ctx, false);
    // (put in and taken out again at one moment: it has never been in that fleet, and not in its faction either)
    if (motion) map.set(id, b.from === jd ? { ...o, motion } : keepFleetFaction({ ...o, motion }, factionOf(id), jd, sinceEver(b, ctx.byId.get(b.fleet))));
  }
  return replaced(objects, map);
}
/**
 * An object that is in a fleet given a new motion of its own (a course set from there): it keeps the fleet's faction.
 * `factionAt(jd)`: its faction at a date. (One that was put in at this very moment has not been in it, but in what it came from.)
 */
export function leftByCourse(o, motion, jd, factionAt, ctx) {
  const b = stayAt(o, jd), now = { ...o, motion };
  if (!b || stayAt(now, jd)) return now;
  const from = b.from === jd ? staysOf(o).find((x) => x.until === jd) : b;
  return from ? keepFleetFaction(now, factionAt(from === b ? jd : jd - 1e-6), jd, sinceEver(from, ctx.byId.get(from.fleet))) : now;
}

/**
 * The route of X from one date to another, as stops of another's route: the same places and the very same trips. Null
 * when that cannot be written down (it begins in the middle of a trip): the caller then keeps X's course as the course
 * of something deleted.
 */
function itinerary(X, from, until, keepJoined, ctx) {
  const m = X.motion || {};
  // (with its leg spelt out: the route it goes into may have other defaults)
  const plain = (s, i) => {
    const x = clone(s), end = x.aborted ?? x;
    if (!keepJoined && x.joined) { delete x.joined; x.atWorld = true; }
    if (i > 0 && !end.leg) { const { profile, mode, accelG } = legSpec(m, i - 1); end.leg = { profile, mode, ...(accelG != null ? { accelG } : {}) }; }
    return x;
  };
  if (m.kind !== 'route') {
    const place = isJoined(m) ? { ref: m.parent, ...(keepJoined ? { joined: true } : { atWorld: true }) } : stopOfMotion(m);
    return { stops: [{ ...place, arriveJd: from === -Infinity ? null : from, departJd: until === Infinity ? null : until, left: true }], cutAt: null };
  }
  const ph = from === -Infinity ? { kind: 'before', stop: 0 } : routePhase(m, from);
  if (ph.stop == null || (ph.kind === 'arrived' && terminalDrift(X, ctx))) return null;
  const p = ph.stop, stops = [];
  const flewOn = until !== Infinity ? terminalDrift(X, ctx) : null; // (it flew through its last stop, or cut its engines: it does not stay there)
  for (let i = p; i < m.stops.length; i++) {
    const s = plain(m.stops[i], i), last = m.stops[i];
    if (i === p && from !== -Infinity) { delete s.leg; delete s.flyby; delete s.aborted; s.arriveJd = from; s.left = true; }
    if (i > p && s.arriveJd != null && s.arriveJd >= until) {
      // it was left on the way there: the trip up to that moment
      if (s.arriveJd === until && !s.aborted) { s.departJd = until; stops.push(s); return { stops, cutAt: null, last }; }
      return { stops, cutAt: s };
    }
    stops.push(s);
    if (flewOn && i === m.stops.length - 1) {
      if (s.arriveJd == null || s.arriveJd >= until) return null;
      settleDrift(X, until, ctx);
      s.departJd = s.arriveJd;
      stops.push(waypointAt({ r: customPosition(X, until, ctx), v: velocityOf(X.id, until, ctx) }, until, { leg: { profile: 'drift' } }));
      return { stops, cutAt: null };
    }
    if (s.departJd == null || s.departJd >= until) { s.departJd = until === Infinity ? s.departJd : until; return { stops, cutAt: null, last }; }
  }
  if (until !== Infinity) stops[stops.length - 1].departJd = until;
  return { stops, cutAt: null };
}

/**
 * An object that was in the fleet X, now that X is to go: it makes X's trips as its own, on the same dates.
 * @param {boolean} [asKept] leave its stays in a route as they are: the general rule of deleting then keeps X's own course for them
 * @returns {Object} the object; a stay that could not be rewritten is left in it, for the general rule of deleting
 */
export function onItsOwn(o, X, ctx, asKept = false) {
  let motion = o.motion, now = o;
  const own = isFleet(o);
  const stays = staysOf(o).filter((b) => b.fleet === X.id);
  if (!stays.length) return o;
  if (motion.kind === 'colocated') {
    const m = X.motion || {};
    motion = clone(m);
    if (!own) { delete motion.joined; if (motion.stops) motion.stops = motion.stops.map(unjoined); }
  } else if (!asKept) {
    for (const b of [...stays].reverse()) { // (from the last to the first, so that the numbers of the stops hold)
      const stops = motion.stops.slice(), next = stops[b.stop + 1];
      if (b.stop > 0 && stops[b.stop].leg?.profile !== HOP.profile) continue; // (a trip leads to the fleet itself)
      const it = itinerary(X, b.from, b.until, own, ctx);
      if (!it) continue;
      const put = it.stops;
      if (b.stop > 0) put[0].leg = { ...HOP }; else delete put[0].left;
      let skip = 1;
      if (it.cutAt) {
        if (next && alongLeg(stops[b.stop], next.aborted ?? next, ctx)) {
          // it finished that trip: the trip is now its own from its beginning
          const whole = clone(next);
          delete (whole.aborted ?? whole).leg.along;
          put.push(whole);
          skip = 2;
        } else put.push(waypointAt(stopStateOf({ ref: X.id }, b.until, ctx), b.until, { aborted: planned(it.cutAt) }));
      } else if (next) {
        // it left at the very moment X set out, and made that trip to its end: X's stops of that moment come with it
        const along = alongLeg(stops[b.stop], next.aborted ?? next, ctx), from = X.motion.stops?.indexOf(it.last) ?? -1;
        if (along?.obj.id === X.id && from >= 0) {
          for (let k = from + 1; k <= along.leg; k++) { const s = own ? clone(X.motion.stops[k]) : unjoined(clone(X.motion.stops[k])); if (k === along.leg) s.departJd = b.until; put.push(s); }
          const whole = clone(next);
          delete (whole.aborted ?? whole).leg.along;
          put.push(whole);
          skip = 2;
        }
      }
      stops.splice(b.stop, skip, ...put);
      motion = { ...motion, stops };
    }
  }
  now = { ...o, motion };
  // in the time it was with the fleet it was in the fleet's faction: that is now its own for that time
  if (!own) for (const b of stays) now = withFactionsOf(now, X, b.from, b.until);
  return now;
}

// ---------------------------------------------------------------------------------------------- a fleet's past is changed

/** Where a fleet is and what it is doing at a date, as a text to compare: the same text, nothing to do. */
function doing(id, jd, ctx) {
  const c = carrierAt(id, jd, ctx);
  if (!c) return 'nowhere';
  if (c.kind === 'leg') { const m = c.obj.motion; return `leg|${JSON.stringify([m.stops[c.leg].departJd, bareStop(m.stops[c.leg]), planned(m.stops[c.leg + 1]), legSpec(m, c.leg)])}`; }
  if (c.kind === 'drift') return `drift|${customPosition(c.obj, jd, ctx).map((x) => x.toFixed(9))}`;
  return `place|${JSON.stringify(c.stop ? bareStop(c.stop) : stopOfMotion(c.obj.motion))}`;
}

/** Is there anything in this list that joins or leaves a fleet on a date? (If not, nothing can have to follow a change.) */
const anyDated = (objects) => objects.some((o) => staysOf(o).some((b) => b.from !== -Infinity || b.until !== Infinity));

/**
 * Bring the ships that join or leave a fleet up to date after a change of courses. A ship that left it at a
 * later date now leaves from wherever the fleet is then, and its later trips get new dates; one that was to join it at
 * a place where it no longer is stays where it was. Nothing is touched where the fleet is and does what it did.
 * @param {Object[]} objects the new list
 * @param {import('./custom.js').CustomContext} before the context of the list before
 * @returns {{objects:Object[], moved:string[], missed:{id:string, fleet:string, jd:number}[], ended:{id:string, fleet:string, jd:number}[]}}
 *   moved: ships whose later trips were worked out again; missed: ships that no longer join; ended: ships that leave a fleet on the day it ends
 */
export function followFleets(objects, before) {
  const moved = new Set(), missed = [], ended = [];
  let list = endStays(objects, before, ended);
  if (!anyDated(list)) return { objects: list, moved: [], missed, ended };
  // One ship at a time, each on the story as it then is, until there is nothing more to do. (The limit is a last net.)
  for (let k = 0; k < 4 * objects.length + 8; k++) {
    const ctx = createContext(list);
    const changed = list.filter((o) => before.byId.has(o.id) && before.byId.get(o.id).motion !== o.motion).map((o) => o.id);
    if (!changed.length) break;
    // everything whose place depends on something that has changed: fleets attached to it, things placed at it
    const touched = new Set(changed);
    for (const id of changed) for (const d of dependentsOf(id, ctx)) touched.add(d);
    let found = null;
    for (const o of list) {
      if (!touched.has(o.id) || !before.byId.has(o.id) || isSetAside(o.id, ctx)) continue;
      for (const b of staysOf(o)) {
        if (b.stop == null || !ctx.byId.has(b.fleet) || isSetAside(b.fleet, ctx)) continue;
        found = rejoin(o, b, ctx) ?? releave(o, b, ctx, before);
        if (found) break;
      }
      if (found) break;
    }
    if (!found) break;
    if (found.missed) missed.push(found.missed); else moved.add(found.obj.id);
    list = list.map((o) => (o.id === found.obj.id ? found.obj : o));
  }
  return { objects: list, moved: [...moved], missed, ended };
}

// ---- a fleet that ends
//
// A ship is in its fleet no longer than the fleet exists. When a fleet is given an end (or a ship joins one that has one) its ships leave
// it on that day, as if they had been detached then. When the end is moved further away, or taken off, those that left for that reason
// alone are in it again.

const isEnd = Number.isFinite;
/** Bring stays in line with the ends of their fleets, where a fleet or a ship has changed. `ended`: is told who leaves when. */
function endStays(objects, before, ended) {
  const fleets = new Map(objects.filter(isFleet).map((f) => [f.id, f]));
  if (![...fleets.values()].some((f) => isEnd(f.existsUntilJd) || isEnd(before.byId.get(f.id)?.existsUntilJd))) return objects;
  let list = objects;
  for (const { id } of objects) {
    let o = list.find((x) => x.id === id);
    const start = o, put = (x) => { list = list.map((y) => (y.id === id ? x : y)); o = x; };
    for (const b of staysOf(o)) {
      const e0 = before.byId.get(b.fleet)?.existsUntilJd, e1 = fleets.get(b.fleet)?.existsUntilJd;
      if (isEnd(e0) && b.until === e0 && fleets.has(b.fleet) && (e1 == null || e1 > e0)) { const x = rejoined(o, b, fleets.get(b.fleet), before); if (x) { put(x); break; } }
    }
    for (let k = 0; k < 20; k++) {
      const b = staysOf(o).find((x) => { const f = fleets.get(x.fleet), e = f?.existsUntilJd; return isEnd(e) && x.from < e && x.until > e && (before.byId.get(id) !== o || before.byId.get(f.id) !== f); });
      if (!b) break;
      const f = fleets.get(b.fleet), x = endStay(o, b, f.existsUntilJd, createContext(list));
      if (!x) break;
      put(keepFleetFaction(x, ownFactionAt(f, f.existsUntilJd), f.existsUntilJd, false));
      ended.push({ id, fleet: b.fleet, jd: f.existsUntilJd });
    }
    // (moved from one end to another: in the message only when it leaves on another day than before)
    if (o !== start && JSON.stringify(o) === JSON.stringify(before.byId.get(id))) put(before.byId.get(id));
  }
  return list;
}
/** The object with a stay that ends on this date; what it did after the stay it still does, from where it then is. */
function endStay(o, b, jd, ctx) {
  if (b.until === Infinity) { const motion = leaveMotion({ ...o }, jd, ctx); return motion && { ...o, motion }; }
  const stops = o.motion.stops, next = stops[b.stop + 1], fresh = stopsAfterLeaving(b.fleet, jd, ctx);
  if (!fresh) return null;
  const head = [...stops.slice(0, b.stop).map(clone), { ...clone(stops[b.stop]), departJd: jd }], tail = stops.slice(b.stop + (next.left ? 2 : 1)).map(clone), [place] = fresh;
  const goes = next.left ? next.departJd : b.until, first = tail[0]?.aborted ?? tail[0];
  if (first?.leg?.along) delete first.leg.along; // (the rest of a trip that its fleet, which has ended, no longer makes: its own now)
  if (tail.length && isWaypoint(place)) { // (it drifts on until then)
    const probe = { ...o, motion: { ...o.motion, stops: [...head, place] } }, c = createContext([...ctx.byId.values()].map((x) => (x.id === o.id ? probe : x)));
    settleDrift(probe, goes, c);
    if (goes > jd) fresh.push(waypointAt(routeState(probe, goes, c), goes, { leg: { profile: 'drift' } }));
  } else place.departJd = tail.length ? Math.max(goes, place.arriveJd) : place.departJd ?? null;
  return workOut({ ...o, motion: { ...o.motion, stops: [...head, ...fresh, ...tail] } }, ctx, b.stop);
}
/** The object in its fleet again, if it left it only because the fleet ended, and has done nothing since; or null. */
function rejoined(o, b, fleet, before) {
  const fresh = stopsAfterLeaving(b.fleet, b.until, before), stops = o.motion.stops ?? [], tail = stops.slice(b.stop + 1);
  if (!fresh || tail.length !== fresh.length || JSON.stringify(tail.map(bareStop)) !== JSON.stringify(fresh.map(bareStop)) || (tail[0].departJd != null && !isWaypoint(tail[0]))) return null;
  const now = { ...o, motion: tidy({ ...o.motion, stops: [...stops.slice(0, b.stop).map(clone), { ...clone(stops[b.stop]), departJd: null }] }) };
  // (the faction it kept from the fleet on that day)
  const was = o.factionWas ?? [], w = was[was.length - 1];
  return w?.until === b.until && (o.faction ?? null) === ownFactionAt(fleet, b.until) ? withFaction(now, was.slice(0, -1), w.faction ?? null) : now;
}

/** A stay whose fleet is no longer at the place where the ship was to join it: the ship stays where it was. */
function rejoin(o, b, ctx) {
  if (b.from === -Infinity || b.stop === 0) return null;
  const stops = o.motion.stops, prev = stops[b.stop - 1], own = stops[b.stop];
  // (a trip before it has become longer: it is still on its way on the day it was to join, and stays where that trip ends)
  if (own.leg?.profile === HOP.profile && prev.arriveJd != null && prev.arriveJd > own.arriveJd) {
    const there = { ...clone(prev), departJd: isWaypoint(prev) ? prev.arriveJd : null };
    return { obj: { ...o, motion: tidy({ ...o.motion, stops: [...stops.slice(0, b.stop - 1).map(clone), there] }) }, missed: { id: o.id, fleet: b.fleet, jd: own.arriveJd } };
  }
  if (own.leg?.profile !== HOP.profile || own.arriveJd !== prev.departJd) return null; // (it flew to the fleet)
  // where the ship is just before, without the stay
  const alone = tidy({ ...o.motion, stops: [...stops.slice(0, b.stop - 1).map(clone), { ...clone(prev), departJd: isWaypoint(prev) ? prev.departJd : null }] });
  const probe = { ...o, motion: alone };
  const c2 = createContext([...ctx.byId.values()].map((x) => (x.id === o.id ? probe : x)));
  if (isWaypoint(prev) ? closeTo(o, b, ctx) : areTogether(probe, ctx.byId.get(b.fleet), b.from, c2)) return null;
  return { obj: isWaypoint(prev) ? { ...o, motion: resume(o, b) } : probe, missed: { id: o.id, fleet: b.fleet, jd: b.from } };
}
/** It was to join in the middle of a trip: is the fleet still at that point? */
function closeTo(o, b, ctx) {
  const w = o.motion.stops[b.stop - 1], p = positionOf(b.fleet, b.from, ctx);
  return !!p && Math.hypot(p[0] - w.x, p[1] - w.y, p[2] - w.z) * AU_KM < TOGETHER_KM;
}
/** The trip it was on when it was to join goes on to its end. */
function resume(o, b) {
  const stops = o.motion.stops.slice(0, b.stop).map(clone), w = stops.pop();
  if (w.aborted) stops.push({ ...w.aborted, departJd: null }); else stops.push(w);
  return tidy({ ...o.motion, stops });
}

/** A stay that ends while the fleet now does something else than it did: what follows is worked out from there again. */
function releave(o, b, ctx, before) {
  if (b.until === Infinity) return null;
  const stops = o.motion.stops, next = stops[b.stop + 1];
  // (the place it stayed at may itself have moved: a ship it was docked at, which has been sent elsewhere since)
  const there = !(next.left && !isWaypoint(next) && !besides(next, b, ctx));
  if (there && before.byId.has(b.fleet) && doing(b.fleet, b.until, before) === doing(b.fleet, b.until, ctx) && leavesSoundly(o, b, ctx)) return null;
  const head = stops.slice(0, b.stop + 1).map(clone);
  let tail = stops.slice(b.stop + 1).map(clone);
  const fresh = stopsAfterLeaving(b.fleet, b.until, ctx);
  if (!fresh) return null;
  // (it went straight over to another fleet that has been deleted since, whose course is kept: is that still where this one is?)
  const over = !next.left && !isJoined(next) && !next.aborted && next.leg?.profile === HOP.profile && next.arriveJd === b.until;
  if (over && besides(next, b, ctx)) return null;
  // (it was given a course of its own at that moment, from the place where the fleet was: it starts from where the fleet is now)
  const sent = next.left && next.arriveJd === b.until && next.departJd === b.until && tail.length > 1;
  if (sent) {
    const start = startsFrom(b.fleet, b.until, ctx), rest = tail.slice(1);
    if (!start) return null;
    if (isWaypoint(rest[0]) && rest[0].leg?.profile === 'drift' && rest[0].arriveJd === b.until) {
      // (it cut its engines there and then: it drifts on from where the fleet is now, or stays there if the fleet is at rest)
      rest.shift();
      if (start.length && !isWaypoint(start[0])) start[0].departJd = rest.length ? b.until : null;
      else { settleDrift(ctx.byId.get(b.fleet), b.until, ctx); start.splice(0, 1, waypointAt({ r: customPosition(ctx.byId.get(b.fleet), b.until, ctx), v: velocityOf(b.fleet, b.until, ctx) }, b.until, { leg: { profile: 'drift' } })); }
    }
    tail = [...start, ...rest];
  } else if (next.left || over) {
    // it stayed where the fleet was: it stays where the fleet is now, or finishes the trip the fleet is now on
    const [place] = fresh;
    if (place.left) { place.departJd = isWaypoint(place) ? b.until : tail[0].departJd; if (tail[0].parkAltKm != null) place.parkAltKm = tail[0].parkAltKm; }
    else place.departJd = tail[0].departJd == null ? null : Math.max(tail[0].departJd, place.arriveJd);
    const rest = tail.slice(1);
    // (it drifted on from there with its engines off: from a place where it is at rest it does not, nor for no time at all)
    while (place.left && rest.length && isWaypoint(rest[0]) && rest[0].leg?.profile === 'drift' && !rest[0].aborted && (!isWaypoint(place) || rest[0].arriveJd === b.until)) {
      const w = rest.shift();
      if (!isWaypoint(place)) place.departJd = rest.length ? w.departJd : null;
    }
    tail = [place, ...rest];
  } else if (isJoined(next)) {
    return null; // (straight into another fleet: whether it still can is asked there, see rejoin)
  } else {
    // it went on to somewhere at once, or finished the fleet's trip: it goes there from where the fleet is now
    const first = tail[0], to = first.aborted ?? first;
    const same = fresh[0].leg?.along && alongLeg({ ...head[b.stop] }, { ...to, leg: { ...to.leg, along: true } }, ctx);
    if (to.leg?.along && !same) delete to.leg.along;
    if (!same) { const start = startsFrom(b.fleet, b.until, ctx); if (!start) return null; tail.unshift(...start); }
  }
  const again = workOut({ ...o, motion: { ...o.motion, stops: [...head, ...tail] } }, ctx, b.stop);
  if (JSON.stringify(again.motion) === JSON.stringify(o.motion)) return null;
  return { obj: again };
}
/** Is a stop at the world where the fleet is when a stay ends, or at the same point? */
function besides(stop, b, ctx) {
  const id = stop.keptId ?? stop.ref, there = worldAt(b.fleet, b.until, ctx);
  if (there && (id && !hasBody(id) ? worldAt(id, b.until, ctx) : stopFrameBodyOf(stop, ctx, b.until)) === there) return true;
  const p = stopStateOf(stop, b.until, ctx)?.r, q = positionOf(b.fleet, b.until, ctx);
  return !!p && !!q && vlen(vsub(p, q)) * AU_KM < TOGETHER_KM;
}
/** Does what follows a stay fit what the fleet is doing when it ends? (True after it has been worked out again.) */
function leavesSoundly(o, b, ctx) {
  const next = o.motion.stops[b.stop + 1], to = next?.aborted ?? next;
  return !to?.leg?.along || !!alongLeg(o.motion.stops[b.stop], to, ctx);
}
