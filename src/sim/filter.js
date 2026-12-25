// "Show only …": one filter for the object list, the 3D view and the timeline (store.filter), and the one place that
// says where things are in the big: at which planet, or on the way to which.
//   { kind: 'faction', id }   what is in that faction on the date (id null: in none)
//   { kind: 'tag', id }       what carries that tag; a fleet also when one of its ships does, a ship also when its fleet does
//   { kind: 'place', id }     what is at that world, or on the way there. A planet includes its moons. On the timeline: the trips that
//                             lead there. (What only leaves from there is not on the way there.)
// The filter is a way of looking: it is never saved, and it is no step of the history.
import { getBody, allBodies } from './ephemeris.js';
import { hostWorldId, carrierAt, stopFrameBodyOf, existsAt, isSetAside, nameOf } from './custom.js';
import { groupsOf, isFleet, FLEET_SHIPS } from './fleets.js';

/** The planet a moon goes round; anything else is its own place. */
export function planetOf(id) { const b = getBody(id); return b?.type === 'moon' && b.parent ? b.parent : id ?? null; }

/**
 * Where an object is on a date, in the big: { at } the planet or small world it is at or round (its moons included),
 * { from, to } while it is under way (each null for a point in space), or {} for something in open space.
 */
export function whereabouts(id, jd, ctx) {
  const o = ctx.byId.get(id);
  if (!o || isSetAside(id, ctx)) return {};
  const c = carrierAt(id, jd, ctx);
  if (c?.kind === 'leg') {
    const m = c.obj.motion, A = m.stops[c.leg], B = m.stops[c.leg + 1];
    return { moving: true, from: planetOf(stopFrameBodyOf(A, ctx)), to: planetOf(stopFrameBodyOf(B.aborted ?? B, ctx)) };
  }
  if (c?.kind === 'drift') return { drifting: true };
  const w = hostWorldId(id, jd, ctx);
  return w ? { at: planetOf(w) } : {};
}

/** The world an event took place at, or null. */
export function eventWorld(e, ctx) {
  if (!e.place) return null;
  return getBody(e.place) ? planetOf(e.place) : planetOf(hostWorldId(e.place, e.jd, ctx));
}

const byTag = (o) => o?.tags ?? [];
let memo = null;
/**
 * What the filter lets through on the clock's date, or null when there is none.
 * @returns {null | {kind:string, id:string|null, label:string, color:string|null, object:(id:string)=>boolean,
 *   event:(e:Object)=>boolean, trip:(t:Object)=>boolean}}
 */
export function filterOf(state) {
  const f = state.filter;
  if (!f) return null;
  const groups = groupsOf(state), g = groups.at(state.jd), jd = f.kind === 'place' ? state.jd : 0;
  if (memo && memo.f === f && memo.g === g && memo.ctx === state.ctx && memo.jd === jd) return memo.value;
  const { ctx } = state, seen = new Map();
  const tagged = (id) => (ctx.byId.get(id)?.tags ?? []).includes(f.id);
  const test = {
    faction: (id) => g.factionOf(id) === f.id,
    tag: (id) => tagged(id) || g.shipsOf(id).some(tagged) || (!isFleet(ctx.byId.get(id)) && !!g.fleetOf(id) && tagged(g.fleetOf(id))),
    place: (id) => { const w = whereabouts(id, state.jd, ctx); return w.at === f.id || w.to === f.id; },
  }[f.kind] ?? (() => true);
  const object = (id) => { let v = seen.get(id); if (v === undefined) { v = !!test(id); seen.set(id, v); } return v; };
  const faction = f.kind === 'faction' ? groups.factionById.get(f.id) : null;
  const value = {
    kind: f.kind, id: f.id, object,
    label: f.kind === 'faction' ? faction?.name ?? 'what is in no faction' : f.kind === 'tag' ? f.id : nameOf(f.id, ctx),
    color: faction?.color ?? null,
    event: (e) => (f.kind === 'faction' ? (groups.factionById.has(e.faction) ? e.faction : null) === f.id : f.kind === 'place' ? eventWorld(e, ctx) === f.id : false),
    // (a trip is judged by its own dates: a fleet that changed sides shows in each faction the trips it made for it)
    trip: (t) => (f.kind === 'faction' ? groups.at(t.a).factionOf(t.objId) === f.id : f.kind === 'place' ? t.toId === f.id : object(t.objId)),
  };
  memo = { f, g, ctx: state.ctx, jd, value };
  return value;
}

/** How many of these there are on a date, in words that say what is counted, the same wherever it is said: "57 ships"; without ships "3 things". */
export function countText(objs, jd) {
  const now = objs.filter((o) => existsAt(o, jd)), ships = now.filter((o) => FLEET_SHIPS.has(o.type)).length, n = ships || now.length;
  return n ? `${n} ${ships ? 'ship' : 'thing'}${n === 1 ? '' : 's'}` : '';
}

/**
 * What there is to filter by on the clock's date: every faction, every tag, and every world where anything is or is
 * going, each with how much of it there is (`text`: see countText).
 */
export function filterChoices(state) {
  const { ctx, jd } = state, g = groupsOf(state).at(jd);
  const tags = new Map(), places = new Map(), order = new Map(allBodies().map((b, i) => [b.id, i]));
  const facs = new Map(), put = (map, key, o) => { if (key == null) return; if (!map.has(key)) map.set(key, []); map.get(key).push(o); };
  for (const o of state.objects) {
    if (!existsAt(o, jd)) continue;
    const mine = new Set([...(o.tags ?? []), ...(isFleet(o) ? [] : byTag(ctx.byId.get(g.fleetOf(o.id))))]); // (as the filter: a ship has its fleet's tags too)
    for (const t of mine) put(tags, t, o);
    put(facs, g.factionOf(o.id) ?? '', o);
    const w = whereabouts(o.id, jd, ctx);
    put(places, w.at ?? w.to, o);
  }
  const text = (list) => countText(list ?? [], jd);
  return {
    factions: state.factions.map((f) => ({ id: f.id, name: f.name, color: f.color, text: text(facs.get(f.id)) })),
    none: text(facs.get('')),
    tags: [...tags].map(([id, l]) => ({ id, name: id, text: text(l) })).sort((a, b) => a.name.localeCompare(b.name)),
    places: [...places].map(([id, l]) => ({ id, name: nameOf(id, ctx), text: text(l) })).sort((a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9)),
  };
}
