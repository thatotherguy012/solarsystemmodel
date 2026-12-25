// Factions as they are saved and read, and the care for a scenario that has been through an older copy of the tool.
//
//   scenario   factions: [{ id, name, color, notes }]
//   object     faction: <id>          its faction (none: not there)
//              factionWas: [{ until, faction }]   earlier ones, each until a date, when it changed on a date
//   event      faction: <id>, place: <id of a world or an object>     both optional
//
// All of it is optional and the format stays version 1. An older copy of the tool reads a scenario with factions without
// a complaint, but builds every object and event anew from the fields it knows: when it saves, the factions, who is in
// them and what events belong to are gone. (Who is in which FLEET survives: that is part of an object's course.) So
// with every save this version also keeps a small record of its own beside the scenario (RECORD_KEY), and when it opens
// a scenario that has lost its factions meanwhile, it puts them back by the objects' ids (recoverFactions).
import { setFactionOf } from './fleets.js';

/** Colours offered for a faction: told apart on the dark picture, and from one another. */
export const FACTION_COLORS = ['#ff9447', '#f0607e', '#d96fd6', '#9a86ff', '#5aa2ff', '#5cc8e8', '#4fd18b', '#a8d653', '#e8c547', '#c9a27a', '#c3ccdb'];
export const RECORD_KEY = 'ssm.scenario.v1.factions';

const COLOR = /^#[0-9a-f]{6}$/i;
const text = (v) => (typeof v === 'string' && v ? v : null);

/** The first colour that no faction has yet. */
export const freeColor = (factions) => FACTION_COLORS.find((c) => !factions.some((f) => f.color.toLowerCase() === c)) ?? FACTION_COLORS[factions.length % FACTION_COLORS.length];

/** The factions of a document, cleaned: each with an id of its own, a name and a colour that can be read. */
export function readFactions(doc) {
  const out = [], seen = new Set();
  for (const f of Array.isArray(doc?.factions) ? doc.factions : []) {
    const id = text(f?.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name: String(f.name ?? 'Faction').trim() || 'Faction', color: COLOR.test(f.color ?? '') ? f.color : FACTION_COLORS[out.length % FACTION_COLORS.length], notes: String(f.notes ?? '') });
  }
  return out;
}
/** What an object's record says of its factions, as fields to put on the object ({}: none). `known`: the ids there are. */
export function objectFactions(o, known) {
  const is = (id) => (text(id) && known.has(id) ? id : null);
  const was = (Array.isArray(o?.factionWas) ? o.factionWas : []).filter((w) => Number.isFinite(w?.until)).sort((a, b) => a.until - b.until);
  let out = {};
  for (const [i, w] of was.entries()) out = setFactionOf(out, is(w.faction), i ? was[i - 1].until : null);
  const now = is(o?.faction);
  out = was.length ? setFactionOf(out, now, was[was.length - 1].until) : now ? { faction: now } : {};
  return out;
}
/** The same for an event: { faction?, place? }. */
export const eventLinks = (e, known) => ({ ...(text(e?.faction) && known.has(e.faction) ? { faction: e.faction } : {}), ...(text(e?.place) ? { place: e.place } : {}) });

/**
 * What of the factions in a document cannot be read and is left out, or read as something else: one sentence each, for the message that a part
 * of the scenario could not be read. (That message keeps the text as it was before anything is saved over it: loadStored in scenario.js.)
 */
export function factionProblems(doc) {
  const out = [], seen = new Map(), list = doc?.factions;
  const called = (x) => (typeof x?.name === 'string' && x.name.trim() ? `“${x.name.trim()}”` : 'without a name');
  if (list != null && !Array.isArray(list)) out.push('The list of factions cannot be read: there are none on screen.');
  for (const f of Array.isArray(list) ? list : []) {
    const id = text(f?.id);
    if (!id) out.push(`A faction ${called(f)} has lost the mark by which things belong to it. It is left out.`);
    else if (seen.has(id)) out.push(`Two factions carry the same mark: ${seen.get(id)} and ${called(f)}. Only the first is on screen, and what was in either is in that one.`);
    else { seen.set(id, called(f)); if (f.color != null && !COLOR.test(f.color)) out.push(`The colour of the faction ${called(f)} cannot be read. It has another one.`); }
  }
  const gone = (id) => id != null && id !== '' && !(text(id) && seen.has(id));
  for (const o of Array.isArray(doc?.objects) ? doc.objects : []) {
    if (!o || typeof o !== 'object') continue;
    if (gone(o.faction)) out.push(`${String(o.name ?? 'An object')} is in a faction that is not in this scenario. It is in none on screen.`);
    if (o.factionWas == null) continue;
    if (!Array.isArray(o.factionWas)) { out.push(`${String(o.name ?? 'An object')}: its earlier factions cannot be read.`); continue; }
    const undated = o.factionWas.filter((w) => !Number.isFinite(w?.until)).length, lost = o.factionWas.filter((w) => Number.isFinite(w?.until) && gone(w.faction)).length;
    if (undated) out.push(`${String(o.name ?? 'An object')}: ${undated === 1 ? 'a change of faction has' : `${undated} changes of faction have`} no date that can be read, and ${undated === 1 ? 'is' : 'are'} left out.`);
    if (lost) out.push(`${String(o.name ?? 'An object')} was for a time in a faction that is not in this scenario. For that time it is in none on screen.`);
  }
  for (const e of Array.isArray(doc?.events) ? doc.events : []) {
    if (e && gone(e.faction)) out.push(`The event “${String(e.title ?? 'Event')}” belongs to a faction that is not in this scenario. It belongs to none on screen.`);
    if (e?.place != null && !text(e.place)) out.push(`The place of the event “${String(e.title ?? 'Event')}” cannot be read. It has none on screen.`);
  }
  return out.length > 12 ? [...out.slice(0, 11), `And ${out.length - 11} more of the same kind.`] : out;
}

/** Does a scenario hold what an older copy of the tool drops when it saves: factions, or events that belong to one or have a place? */
export const usesFactions = ({ factions = [], events = [] }) => factions.length > 0 || events.some((e) => e.faction || e.place);

/** Does a scenario hold anything an older copy of the tool does not know: factions, or ships that are members of fleets? */
export function usesGroups({ objects = [], factions = [], events = [] }) {
  return factions.length > 0 || events.some((e) => e.place || e.faction)
    || objects.some((o) => o.faction || o.motion?.joined || (o.motion?.stops ?? []).some?.((s) => s?.joined));
}

// ---------------------------------------------------------------------------------------------- a merge

/**
 * The factions of a scenario that is merged into another. One with a name that is there already is taken for the same
 * faction; the others are added, under a new id where theirs is taken.
 * @returns {{factions:Object[], map:Map<string,string>}} the list for both, and what each incoming id becomes
 */
export function mergeFactions(mine, theirs, newId) {
  const out = mine.slice(), map = new Map();
  for (const f of theirs) {
    const same = mine.find((x) => x.name.trim().toLowerCase() === f.name.trim().toLowerCase());
    const id = same ? same.id : out.some((x) => x.id === f.id) ? newId() : f.id;
    map.set(f.id, id);
    if (!same) out.push({ ...f, id });
  }
  return { factions: out, map };
}
/** An object or an event with its faction (and earlier ones) under the ids of a merge. */
export function remapFactions(x, map) {
  if (!map.size) return x;
  const to = (id) => map.get(id) ?? id, out = { ...x };
  if (x.faction) out.faction = to(x.faction);
  if (x.factionWas) out.factionWas = x.factionWas.map((w) => ({ ...w, faction: w.faction ? to(w.faction) : w.faction }));
  return out;
}

// ---------------------------------------------------------------------------------------------- the record beside the scenario

let written; // the record's text as this page last wrote it (undefined: not yet)
/** Keep the factions beside the scenario that has just been saved (or take the record away when it has none). */
export function keepRecord(doc) {
  const { factions = [], objects, events } = doc;
  let t = null;
  if (factions.length) {
    const who = {}, what = {};
    for (const o of objects) if (o.faction || o.factionWas) who[o.id] = [o.faction ?? null, ...(o.factionWas ? [o.factionWas] : [])];
    for (const e of events) if (e.faction || e.place) what[e.id] = [e.faction ?? null, e.place ?? null];
    t = JSON.stringify({ name: doc.name, story: doc.story?.id ?? null, count: objects.length, factions, objects: who, events: what });
  }
  if (t === written) return;
  try { if (t) localStorage.setItem(RECORD_KEY, t); else localStorage.removeItem(RECORD_KEY); written = t; } catch { /* no room: then there is no record; the scenario itself has everything */ }
}

/**
 * Put back the factions a scenario has lost in an older copy of the tool. `doc`: the document as read; `sc`: the
 * validated scenario. Only when the scenario is without doubt the one the record belongs to: the same tag, or (a very
 * old copy drops the tag) the same name and nearly all of its objects.
 * @returns {{scenario:Object, report:{factions:number, objects:number, events:number, without:number}}|null}
 */
export function recoverFactions(doc, sc) {
  if (Array.isArray(doc?.factions)) return null;
  let r;
  try { r = JSON.parse(localStorage.getItem(RECORD_KEY)); } catch { return null; }
  if (!r || !Array.isArray(r.factions) || !r.objects || typeof r.objects !== 'object') return null;
  const factions = readFactions(r), known = new Set(factions.map((f) => f.id));
  if (!factions.length) return null;
  const ids = Object.keys(r.objects), here = new Set(sc.objects.map((o) => o.id)), found = ids.filter((id) => here.has(id)).length;
  const tag = doc?.story?.id ?? null;
  const sure = tag && r.story ? tag === r.story : r.name === sc.name && ids.length > 0 && found >= 0.8 * ids.length;
  if (!sure) return null;
  let n = 0, m = 0;
  const objects = sc.objects.map((o) => { const w = r.objects[o.id]; if (!Array.isArray(w)) return o; n++; return { ...o, ...objectFactions({ faction: w[0], factionWas: w[1] }, known) }; });
  const events = sc.events.map((e) => { const w = r.events?.[e.id]; if (!Array.isArray(w)) return e; m++; return { ...e, ...eventLinks({ faction: w[0], place: w[1] }, known) }; });
  return { scenario: { ...sc, objects, events, factions }, report: { factions: factions.length, objects: n, events: m, without: objects.length - n } };
}

let pending = null;
/** What was put back on opening, for the page to say once. */
export const noteRecovered = (report) => { pending = report; };
export const takeRecovered = () => { const r = pending; pending = null; return r; };
