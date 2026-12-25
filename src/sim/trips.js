// Trips: what the timeline draws as bars. A trip runs from a departure to the arrival it leads to; a flyby or a change
// of course on the way does not end it, they are marks on it. A ship whose engines are off drifts: that is a stretch of
// its own, not a trip. Derived from the routes and the milestones (src/sim/milestones.js), never saved.
//
// Also here, because they need nothing but trips and events: the lanes of the opened timeline as a tree of groups that
// can fold, what is under way and what comes next, and the moments that "previous" and "next" step through.
import { isWaypoint, isFlybyStop, legSpec, legData, isSetAside, stopFrameBodyOf } from './custom.js';
import { stopName } from './milestones.js';
import { isFleet, staysOf } from './fleets.js';
import { planetOf } from './filter.js';

/** The marks a trip can carry. Impacts show at every level of the timeline; the others only on an opened lane. */
export const MARK_KINDS = ['flip', 'flyby', 'approach', 'course', 'engines', 'impact'];
/** Two moments closer than this (days) are one: about a minute. */
const SAME = 1 / 1440;

/**
 * @typedef {Object} Trip
 * @property {string} id       stable: the object's id and the first leg
 * @property {string} objId
 * @property {'trip'|'drift'} kind
 * @property {number} a        start (JD)
 * @property {number} b        end (JD); Infinity for a ship that drifts on for good
 * @property {string} from     where it leaves from ('' when it starts in open space)
 * @property {string} to       where it is bound for ('' when nowhere)
 * @property {string|null} fromId, toId  the planet or small world of each, or null
 * @property {string} [shared] an attached fleet's: the fleet whose trip it is (it is in that fleet's list too)
 * @property {boolean} cut     the engines were cut before it got there
 * @property {number[]} legs   the legs of the route it is made of
 * @property {import('./milestones.js').Milestone[]} marks flips, flybys, close approaches, course changes, impacts
 */

/**
 * The trips of every object with a route.
 * @param {Object[]} objects
 * @param {import('./custom.js').CustomContext} ctx
 * @param {import('./milestones.js').Milestone[]} milestones of the same objects
 * @returns {Trip[]} by object, in the objects' order, then by date
 */
export function computeTrips(objects, ctx, milestones) {
  const byObj = new Map();
  for (const m of milestones) { if (!byObj.has(m.objId)) byObj.set(m.objId, []); byObj.get(m.objId).push(m); }
  const out = [];
  for (const o of objects) {
    if (o.motion?.kind !== 'route' || !Array.isArray(o.motion.stops) || o.motion.stops.length < 2 || isSetAside(o.id, ctx)) continue;
    out.push(...tripsOf(o, ctx, byObj.get(o.id) ?? []));
  }
  // A fleet attached to another makes that one's trips for as long as it is with it. (A ship in a fleet has no trips of
  // its own for that time: they are the fleet's.)
  const attached = objects.filter((o) => isFleet(o) && staysOf(o).length);
  if (!attached.length) return out;
  const own = new Map(), all = new Map(), byId = new Map(objects.map((o) => [o.id, o]));
  for (const t of out) { if (!own.has(t.objId)) own.set(t.objId, []); own.get(t.objId).push(t); }
  const allOf = (id, depth = 0) => {
    if (all.has(id) || depth > 30) return all.get(id) ?? [];
    all.set(id, []);
    const list = [...(own.get(id) ?? [])];
    for (const b of staysOf(byId.get(id))) for (const t of allOf(b.fleet, depth + 1)) {
      const a = Math.max(t.a, b.from), e = Math.min(t.b, b.until);
      if (e > a) list.push({ ...t, id: `${id}~${t.id}`, objId: id, a, b: e, cut: t.cut || e < t.b, marks: t.marks.filter((m) => m.jd >= a && m.jd <= e), shared: t.shared ?? t.objId });
    }
    all.set(id, list.sort((x, y) => x.a - y.a));
    return list;
  };
  const extra = attached.flatMap((o) => allOf(o.id).filter((t) => t.shared));
  return [...out, ...extra];
}

const named = (stop, ctx) => (stop && !(isWaypoint(stop) && !stop.was) ? stopName(stop, ctx) : '');

function tripsOf(o, ctx, ms) {
  const m = o.motion, stops = m.stops, n = stops.length;
  const out = [];
  let cur = null;
  // (the rest of the trip its fleet was on: from where the fleet had set out)
  const startOf = (i) => { const B = stops[i + 1]; return (B.aborted ?? B).leg?.along ? legData(o, i, ctx).fromStop ?? stops[i] : stops[i]; };
  const worldOf = (s) => planetOf(stopFrameBodyOf(s, ctx));
  const at = (i, kinds) => ms.find((x) => x.leg === i && kinds.includes(x.kind));
  const push = (t) => { out.push(t); return t; };
  for (let i = 0; i < n - 1; i++) {
    const A = stops[i], B = stops[i + 1];
    if (A.departJd == null || B.arriveJd == null || !(B.arriveJd > A.departJd)) { cur = null; continue; }
    const profile = legSpec(m, i).profile;
    const end = at(i, ['arrive', 'flyby', 'course', 'engines'])?.jd ?? B.arriveJd;
    // (the time spent with a ship that was deleted since: a stay, not a trip)
    if (A.was && B.was && isWaypoint(A) && isWaypoint(B) && profile === 'linear') { cur = null; continue; }
    if (profile === 'drift') {
      push({ id: `${o.id}:${i}`, objId: o.id, kind: 'drift', a: A.departJd, b: end, from: '', to: '', fromId: null, toId: null, cut: false, legs: [i], marks: [] });
      cur = null;
      continue;
    }
    const goesOn = cur && (isFlybyStop(stops, i) || (isWaypoint(A) && !A.was));
    if (!goesOn) { const S = startOf(i); cur = push({ id: `${o.id}:${i}`, objId: o.id, kind: 'trip', a: A.departJd, b: end, from: named(S, ctx), to: '', fromId: worldOf(S), toId: null, cut: false, legs: [], marks: [] }); }
    cur.legs.push(i);
    cur.b = Math.max(cur.a, end);
    cur.to = named(B.aborted ?? B, ctx);
    cur.toId = worldOf(B.aborted ?? B);
    // the engines are cut here, for a while or for good: the trip ends without an arrival
    if (isWaypoint(B) && !B.was && (i + 1 === n - 1 || legSpec(m, i + 1).profile === 'drift')) { cur.cut = !!B.aborted; cur = null; }
  }
  const last = stops[n - 1], end = out[out.length - 1];
  if (end && end.legs.includes(n - 2)) {
    const flewOn = (isWaypoint(last) && !last.was && (last.vx || last.vy || last.vz)) || (last.ref && legSpec(m, n - 2).mode === 'intercept');
    if (flewOn) push({ id: `${o.id}:${n - 1}`, objId: o.id, kind: 'drift', a: end.b, b: Infinity, from: '', to: '', fromId: null, toId: null, cut: false, legs: [n - 1], marks: [] });
  }
  for (const x of ms) {
    if (!MARK_KINDS.includes(x.kind)) continue;
    const t = out.find((k) => k.legs.includes(x.leg));
    if (t) t.marks.push(x);
  }
  return out;
}

// ------------------------------------------------------------------ lanes, in groups that can fold

/**
 * @typedef {Object} LaneGroup
 * @property {string} id
 * @property {string} name     '' for the one group that holds everything while there is no grouping: it has no line of
 *                             its own and cannot be folded, so without groups the timeline is one plain line per ship
 * @property {string|null} color
 * @property {{obj:Object, trips:Trip[]}[]} lanes
 * @property {LaneGroup[]} groups groups inside this one (a fleet in a faction)
 */

/**
 * The lanes of the opened timeline as a tree of groups: every object that has a trip gets a lane, in the objects' order.
 * @param {Object[]} objects
 * @param {Trip[]} trips
 * @param {null | ((objects:Object[]) => {id:string, name:string, color?:string|null, ids:string[], groups?:Object[]}[])} grouping
 *   how the objects are grouped; null: one unnamed group with everything. An object that no group names is put in an
 *   unnamed group at the end, so nothing is ever lost from the timeline.
 * @returns {LaneGroup[]}
 */
export function laneTree(objects, trips, grouping = null) {
  const byObj = new Map();
  for (const t of trips) { if (!byObj.has(t.objId)) byObj.set(t.objId, []); byObj.get(t.objId).push(t); }
  const byId = new Map(objects.map((o) => [o.id, o]));
  const seen = new Set();
  const lane = (id) => { if (seen.has(id) || !byObj.has(id) || !byId.has(id)) return null; seen.add(id); return { obj: byId.get(id), trips: byObj.get(id) }; };
  const build = (g) => ({
    id: g.id, name: g.name ?? '', color: g.color ?? null,
    groups: (g.groups ?? []).map(build).filter((x) => x.lanes.length || x.groups.length),
    lanes: (g.ids ?? []).map(lane).filter(Boolean),
  });
  const groups = grouping?.(objects) ?? null;
  const out = groups ? groups.map(build).filter((g) => g.lanes.length || g.groups.length) : [];
  const rest = objects.map((o) => lane(o.id)).filter(Boolean);
  if (rest.length) out.push({ id: '', name: '', color: null, groups: [], lanes: rest });
  return out;
}

/** Every trip in a group, those of the groups inside it included. */
export const tripsIn = (g) => [...g.groups.flatMap(tripsIn), ...g.lanes.flatMap((l) => l.trips)];

/**
 * The lines of the opened timeline, from the tree: a line for each named group, and under an open one its groups and
 * lanes. An unnamed group has no line and is always open.
 * @param {LaneGroup[]} tree
 * @param {(id:string) => boolean} isOpen
 * @returns {({kind:'group', depth:number, group:LaneGroup, open:boolean} | {kind:'lane', depth:number, obj:Object, trips:Trip[]})[]}
 */
export function laneRows(tree, isOpen, depth = 0) {
  const rows = [];
  for (const g of tree) {
    const head = g.name !== '', open = !head || isOpen(g.id);
    if (head) rows.push({ kind: 'group', depth, group: g, open });
    if (!open) continue;
    const d = depth + (head ? 1 : 0);
    rows.push(...laneRows(g.groups, isOpen, d), ...g.lanes.map((l) => ({ kind: 'lane', depth: d, ...l })));
  }
  return rows;
}

/** Trips that overlap or touch, joined into stretches: what a folded group shows. Each has the trips that make it up. */
export function mergeTrips(trips) {
  const out = [];
  for (const t of [...trips].sort((x, y) => x.a - y.a)) {
    const last = out[out.length - 1];
    if (last && t.a <= last.b) { last.b = Math.max(last.b, t.b); last.trips.push(t); } else out.push({ a: t.a, b: t.b, trips: [t] });
  }
  return out;
}

/** How many trips are under way, date by date: [{a, b, n}], only where there is one. */
export function tripDensity(trips) {
  const steps = new Map();
  for (const t of trips) { steps.set(t.a, (steps.get(t.a) ?? 0) + 1); if (Number.isFinite(t.b)) steps.set(t.b, (steps.get(t.b) ?? 0) - 1); }
  const at = [...steps.keys()].sort((x, y) => x - y);
  const out = [];
  let n = 0;
  at.forEach((a, i) => { n += steps.get(a); if (n > 0) out.push({ a, b: at[i + 1] ?? Infinity, n }); });
  return out;
}

// ------------------------------------------------------------------ what is under way, what comes next

/**
 * @param {Trip[]} trips
 * @param {{jd:number}[]} events
 * @param {number} jd
 * @returns {{underWay:Trip[], arrival:Trip|null, departure:Trip|null, event:Object|null}} the next arrival is that of
 *   something under way now; a trip that was cut off does not arrive
 */
export function nextUp(trips, events, jd) {
  const real = trips.filter((t) => t.kind === 'trip');
  const own = (t) => !t.shared; // (said once: of the fleet that sets the course)
  const underWay = real.filter((t) => t.a <= jd && t.b > jd);
  const first = (list, key) => list.reduce((best, t) => (!best || t[key] < best[key] ? t : best), null);
  return {
    underWay,
    arrival: first(underWay.filter((t) => t.to && !t.cut && own(t)), 'b'),
    departure: first(real.filter((t) => t.a > jd && own(t)), 'a'),
    event: events.filter((e) => e.jd > jd + SAME).reduce((best, e) => (!best || e.jd < best.jd ? e : best), null),
  };
}

/**
 * What is under way at a date, as it is counted wherever it is said: { fleets, ships } (a ship in a fleet goes with its fleet; a fleet
 * that travels with another is a fleet too), and in words: "2 fleets and 3 ships", or '' for nothing.
 */
export function movers(trips, jd, ctx) {
  const ids = new Set(trips.filter((t) => t.kind === 'trip' && t.a <= jd && t.b > jd).map((t) => t.objId)), fleets = [...ids].filter((id) => isFleet(ctx.byId.get(id))).length, ships = ids.size - fleets;
  const say = (n, w) => (n ? `${n} ${w}${n === 1 ? '' : 's'}` : '');
  return { ids, fleets, ships, text: [say(fleets, 'fleet'), say(ships, 'ship')].filter(Boolean).join(' and ') };
}

/**
 * The moments that "previous" and "next" stop at: story events, departures and arrivals, by date; those at the same
 * minute are one stop. An event of the user's that says what a milestone says ("Ardent arrives Mars" beside "Ardent
 * arrives at Mars") is said once, in the user's words.
 * @param {{jd:number, title:string}[]} events
 * @param {import('./milestones.js').Milestone[]} milestones
 * @returns {{jd:number, titles:string[]}[]}
 */
export function moments(events, milestones) {
  const verb = { depart: /\b(depart|leav|left|sail|launch|set(s|ting)? (off|out))/i, arrive: /\b(arriv|reach|land|dock)/i };
  const says = (e, m) => Math.abs(e.jd - m.jd) < SAME && m.objName && e.title.toLowerCase().includes(m.objName.toLowerCase()) && verb[m.kind].test(e.title);
  const all = [...events.map((e) => ({ jd: e.jd, title: e.title })), ...milestones.filter((m) => (m.kind === 'depart' || m.kind === 'arrive') && !events.some((e) => says(e, m))).map((m) => ({ jd: m.jd, title: m.title }))]
    .sort((x, y) => x.jd - y.jd);
  const out = [];
  for (const x of all) {
    const last = out[out.length - 1];
    if (last && x.jd - last.jd < SAME) { if (!last.titles.includes(x.title)) last.titles.push(x.title); } else out.push({ jd: x.jd, titles: [x.title] });
  }
  return out;
}

/** The moment before (dir -1) or after (dir 1) a date, or null. */
export function stepMoment(list, jd, dir) {
  if (dir > 0) return list.find((x) => x.jd > jd + SAME / 2) ?? null;
  for (let i = list.length - 1; i >= 0; i--) if (list[i].jd < jd - SAME / 2) return list[i];
  return null;
}
