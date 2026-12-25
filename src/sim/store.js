// Tiny observable application state. The single source of mutable app state (DESIGN.md §10).
import { createContext, isSetAside, referencedIds, hostWorldId } from './custom.js';
import { createHistory } from './history.js';
import { withoutObject } from './dependants.js';
import { groupsNow, groupsOf, stayAt, joinFleet, leaveFleet, leftByCourse, followFleets, setFactionOf, withoutFaction, isFleet } from './fleets.js';
import { hasBody } from './ephemeris.js';
import { nowJd } from '../astro/time.js';
import { EDITION } from '../edition.js';

/** Default visibility toggles. */
export const DEFAULT_TOGGLES = {
  orbits: true, labels: true, grid: true, moons: true, asteroids: true, comets: true, custom: true, belt: true, kirkwood: false, beltMean: false,
};

const DETAIL_KEY = 'ssm.ui.detail';
const LOOK_KEY = 'ssm.ui.look';
const SCENIC_TOGGLES_KEY = 'ssm.ui.scenicToggles';
const QUALITY_KEY = 'ssm.ui.quality';
const SUNLIGHT_KEY = 'ssm.ui.sunlight';
const VENUS_RADAR_KEY = 'ssm.ui.venusRadar';

/**
 * Layers the Scenic look hides by default: it shows the sky as it is, so no orbit lines, grids or belt dots until
 * you switch them on. The Scenic look keeps its own on/off choices (remembered in this browser), so switching looks
 * never changes the Chart look's layers, which are saved with the scenario.
 */
export const SCENIC_TOGGLE_DEFAULTS = { orbits: false, grid: false, belt: false, kirkwood: false, beltMean: false, asteroids: false, comets: false };
export const QUALITY_LEVELS = ['auto', 'low', 'medium', 'high'];

const readLocal = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const writeLocal = (key, value) => { try { localStorage.setItem(key, value); } catch { /* ignore */ } };
/** The look to start in: the remembered choice, else Scenic for the full edition and Chart for the light one. */
function loadLook() {
  const v = readLocal(LOOK_KEY);
  return v === 'scenic' || v === 'chart' ? v : EDITION === 'full' ? 'scenic' : 'chart';
}
function loadScenicToggles() {
  try { const v = JSON.parse(readLocal(SCENIC_TOGGLES_KEY) ?? 'null'); if (v && typeof v === 'object') return { ...SCENIC_TOGGLE_DEFAULTS, ...v }; } catch { /* ignore */ }
  return { ...SCENIC_TOGGLE_DEFAULTS };
}
function loadDetail() {
  try { return localStorage.getItem(DETAIL_KEY) === 'full' ? 'full' : 'simple'; } catch { return 'simple'; }
}

/**
 * @typedef {Object} AppState
 * @property {number} jd            current simulation time (JD, UTC-ish)
 * @property {boolean} playing
 * @property {number} rate          sim seconds per real second (negative = reverse)
 * @property {number} stepDays      step size for the step buttons
 * @property {string} focus         id the camera is centred on
 * @property {string|null} selection id shown in the inspector
 * @property {Object} toggles       { orbits, labels, grid, moons, asteroids, comets, custom }
 * @property {number} markerPx      minimum on-screen body radius (0 = true scale)
 * @property {{a:string,b:string}|null} measure
 * @property {boolean} measureArmed next pick sets measure endpoint b
 * @property {Object[]} objects     custom objects (§5)
 * @property {import('./custom.js').CustomContext} ctx evaluation context derived from objects
 * @property {Object[]} events      story events { id, jd, title, notes, color, faction?, place? }
 * @property {Object[]} factions    { id, name, color, notes }, in his order (src/sim/factions.js)
 * @property {{kind:'faction'|'tag'|'place', id:string|null}|null} filter  "Show only …": what the list, the view and the
 *                                  timeline are narrowed to (src/sim/filter.js); a way of looking, never saved
 * @property {string} scenarioName
 * @property {string} search        object-browser filter text
 * @property {number|null} cameraDistance last known camera distance (AU), persisted in the scenario view
 * @property {string[]} hiddenIds   bodies / custom objects hidden individually (eye toggles in the object list)
 * @property {boolean} sidebarCollapsed   the object list's sheet is closed
 * @property {boolean} inspectorCollapsed the inspector is put away to a small tab (it shows only while something is selected)
 * @property {number|null} timelineSpan   visible span of the timeline (days); null = what lies together round the clock
 * @property {string[]} multiSelection   further ships selected with shift-click (commands apply to all of them)
 * @property {{mode:'goto'|'intercept'|'place', ids:string[]}|null} command  targeting mode of the command bar
 * @property {'simple'|'full'} detail     inspector / editor detail level (UI preference, localStorage)
 * @property {'scenic'|'chart'} look       Scenic (true sizes, real light) or Chart (markers, lines, grids); localStorage
 * @property {Object} scenicToggles         the Scenic look's own layer choices, overriding `toggles` (localStorage)
 * @property {'auto'|'low'|'medium'|'high'} quality  rendering quality of the Scenic look (localStorage)
 * @property {'auto'|'true'} sunlight       'auto': exposure follows the sunlight where you look; 'true': as dim as it really is
 * @property {boolean} venusRadar           Scenic look, full edition: show Venus's radar surface instead of its cloud tops
 * @property {BeThere|null} beThere         "View from here" (brief stage 2): set while the view is from a place, else null.
 *                                          Not saved: it is a way of looking, not part of the story.
 * @property {{body:string}|null} globePick  set while the user is asked to click a place on a world (the globe picker)
 */

/**
 * Where a view is from.
 *   { kind: 'object', id }                        one of the user's objects (base, ship, station, fleet, probe ...)
 *   { kind: 'surface', body, lat, lon, altM? }    a point on a solid world: degrees, east positive, planetocentric
 *                                                 latitude; altM = metres above the reference surface (default 0)
 * @typedef {{kind:'object', id:string} | {kind:'surface', body:string, lat:number, lon:number, altM?:number}} ObserverSpec
 */
/**
 * @typedef {Object} BeThere
 * @property {ObserverSpec} spec
 * @property {boolean} showStars   show the stars even when the sky's glare would hide them
 * @property {boolean} clearHaze   Venus and Titan: draw the sky as if the haze were not there (not real)
 * @property {{jd:number, selection:string|null, multiSelection:string[], focus:string, look:string, playing:boolean}} prev
 *           what to put back on leaving (the renderer keeps the camera itself)
 */

function createStore(initial) {
  let state = initial;
  const subs = new Set();
  return {
    /** @returns {AppState} */
    get: () => state,
    /**
     * Shallow-merge `patch` into the state and notify subscribers with the list of changed keys.
     * @param {Partial<AppState>} patch
     */
    set(patch) {
      const changed = [];
      for (const k of Object.keys(patch)) if (state[k] !== patch[k]) changed.push(k);
      if (!changed.length) return;
      if (patch.objects && patch.objects !== state.objects && !patch.ctx) patch = { ...patch, ctx: createContext(patch.objects, state.ctx) };
      if (patch.ctx && !changed.includes('ctx')) changed.push('ctx');
      state = { ...state, ...patch };
      for (const fn of subs) fn(state, changed);
    },
    /**
     * Subscribe to changes. Returns an unsubscribe function.
     * @param {(state:AppState, changed:string[]) => void} fn
     */
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
}

export const store = createStore({
  jd: nowJd(),
  playing: false,
  rate: 86400,
  stepDays: 1,
  focus: 'sun',
  /** counts the changes of `focus` that nobody asked for (see quietly): the camera then stays where it is */
  focusQuiet: 0,
  /**
   * counts the times the user has chosen where to look without choosing another object to follow: an overview
   * (Inner system ...), Re-centre, a pan by hand (src/scene/renderer.js). An undo that brings back the thing he was
   * following only follows it again if this has not moved since (src/sim/history.js, viewStamp).
   */
  viewChoice: 0,
  selection: null,
  toggles: { ...DEFAULT_TOGGLES },
  markerPx: 4,
  measure: null,
  measureArmed: false,
  objects: [],
  ctx: createContext([]),
  events: [],
  factions: [],
  filter: null,
  scenarioName: 'Untitled scenario',
  search: '',
  cameraDistance: null,
  hiddenIds: [],
  sidebarCollapsed: true,
  inspectorCollapsed: false,
  timelineSpan: null,
  multiSelection: [],
  command: null,
  detail: loadDetail(),
  look: loadLook(),
  scenicToggles: loadScenicToggles(),
  quality: QUALITY_LEVELS.includes(readLocal(QUALITY_KEY)) ? readLocal(QUALITY_KEY) : 'auto',
  sunlight: readLocal(SUNLIGHT_KEY) === 'true' ? 'true' : 'auto',
  venusRadar: readLocal(VENUS_RADAR_KEY) === '1',
  beThere: null,
  globePick: null,
});

/**
 * A change of the followed object that the user did not ask for: the thing he was following has gone (deleted, or
 * taken away by an undo), or an undo has brought it back. The view must not jump. The renderer sees the counter
 * change with the focus: it leaves the camera exactly where it is when the old focus is gone, and glides to a focus
 * that has come back without changing the zoom (src/scene/renderer.js). Before, the camera flew to the Sun, 3.5 AU out.
 */
export const quietly = (patch) => ('focus' in patch ? { ...patch, focusQuiet: (store.get().focusQuiet ?? 0) + 1 } : patch);

/**
 * Let go of what points at an object that is no longer in the story: the selection, the followed object, the
 * measuring line. (After an undo or a redo; deleting does the same for the object it deletes.)
 * @param {AppState} [before] the state before the change that took the objects away: the camera then goes on
 *   following the world the followed thing was at (see afterFollowing)
 */
export function dropStaleReferences(before = null) {
  const s = store.get();
  const there = (id) => id != null && (hasBody(id) || s.ctx.byId.has(id));
  const patch = {};
  if (s.selection && !there(s.selection)) patch.selection = null;
  if (s.multiSelection.some((id) => !there(id))) patch.multiSelection = s.multiSelection.filter(there);
  if (s.focus !== 'sun' && !there(s.focus)) patch.focus = before ? afterFollowing(s.focus, s.jd, before.ctx) : 'sun';
  if (s.measure && ((s.measure.a && !there(s.measure.a)) || (s.measure.b && !there(s.measure.b)))) { patch.measure = null; patch.measureArmed = false; }
  if (s.filter && ((s.filter.kind === 'faction' && s.filter.id != null && !s.factions.some((f) => f.id === s.filter.id)) || (s.filter.kind === 'place' && !there(s.filter.id)))) patch.filter = null;
  if (Object.keys(patch).length) store.set(quietly(patch));
}

/**
 * What the camera follows once the thing it followed is gone: the world that thing was at or round (the world of a
 * base, of a station in orbit, of a ship parked there), so that the view goes on travelling with what he was looking
 * at; the Sun for something that was under way or out in space. Either way the camera does not move when the thing
 * goes (see quietly). (It used to be the Sun always: as soon as time moved, the world slid out of the picture, and the
 * story was saved as "follows the Sun, from 9,000 km", which opened on a blank screen.)
 */
export function afterFollowing(id, jd, ctx) {
  try { return hostWorldId(id, jd, ctx) ?? 'sun'; } catch { return 'sun'; }
}

/**
 * Undo and redo for the story (src/sim/history.js): the one history of the app. Every change of the objects, the
 * events or the scenario's name that goes through the store is a step in it, named by the action that made it.
 */
export const history = createHistory(store, {
  limit: 100, cleanUp: dropStaleReferences,
  // what a step may take from the view and its opposite gives back (see history.js): never the camera's place itself
  viewKeys: ['selection', 'multiSelection', 'focus', 'measure'], viewPatch: (p) => quietly(p),
  // (the followed object is given back only if he has not chosen where to look since: see viewChoice)
  viewStamp: () => store.get().viewChoice, stampedKeys: ['focus'],
});

/**
 * Start viewing from a place ("View from here"). The Scenic look is used while it lasts, whatever look was on.
 * Calling it again while already there moves to the new place and keeps what leaving will restore.
 * @param {ObserverSpec} spec
 */
export function enterBeThere(spec) {
  const s = store.get();
  if (!spec || (spec.kind !== 'object' && spec.kind !== 'surface')) return;
  const prev = s.beThere?.prev ?? { jd: s.jd, selection: s.selection, multiSelection: s.multiSelection, focus: s.focus, look: s.look, playing: s.playing };
  store.set({
    beThere: { spec, showStars: s.beThere?.showStars ?? false, clearHaze: s.beThere?.clearHaze ?? false, prev },
    look: 'scenic', command: null, measureArmed: false, globePick: null,
  });
}

/**
 * Leave "View from here": the camera, the selection and (unless keepTime) the story clock go back to where they were.
 * @param {{keepTime?:boolean}} [opts]
 */
export function exitBeThere({ keepTime = false } = {}) {
  const s = store.get();
  if (!s.beThere) return;
  const p = s.beThere.prev;
  store.set({
    beThere: null, look: p.look, selection: p.selection, multiSelection: p.multiSelection, focus: p.focus,
    ...(keepTime ? {} : { jd: p.jd, playing: p.playing }),
  });
}

/** Change the options of the current "View from here" ({ showStars, clearHaze }). */
export function setBeThereOptions(patch) {
  const b = store.get().beThere;
  if (!b) return;
  const next = { ...b };
  if ('showStars' in patch) next.showStars = !!patch.showStars;
  if ('clearHaze' in patch) next.clearHaze = !!patch.clearHaze;
  store.set({ beThere: next });
}

/** Switch the Simple / Full detail level (remembered in this browser). */
export function setDetail(detail) {
  const v = detail === 'full' ? 'full' : 'simple';
  try { localStorage.setItem(DETAIL_KEY, v); } catch { /* ignore */ }
  store.set({ detail: v });
}

/** Switch between the Scenic and the Chart look (remembered in this browser). */
export function setLook(look) {
  const v = look === 'scenic' ? 'scenic' : 'chart';
  writeLocal(LOOK_KEY, v);
  store.set({ look: v });
}

/** Rendering quality of the Scenic look (remembered in this browser). */
export function setQuality(q) {
  const v = QUALITY_LEVELS.includes(q) ? q : 'auto';
  writeLocal(QUALITY_KEY, v);
  store.set({ quality: v });
}

/** Venus in the Scenic look: its cloud tops (what the eye sees) or, in the full edition, its surface as radar sees it. */
export function setVenusRadar(on) {
  writeLocal(VENUS_RADAR_KEY, on ? '1' : '0');
  store.set({ venusRadar: !!on });
}

/** 'auto' (exposure follows the sunlight where you look) or 'true' (as dim as it really is out there). */
export function setSunlight(mode) {
  const v = mode === 'true' ? 'true' : 'auto';
  writeLocal(SUNLIGHT_KEY, v);
  store.set({ sunlight: v });
}

let effFor = null, effValue = null;
/** The layer switches in force: the scenario's toggles, with the Scenic look's own choices on top while it is on. */
export function effectiveToggles(state = store.get()) {
  if (state.look !== 'scenic') return state.toggles;
  if (!effFor || effFor.t !== state.toggles || effFor.s !== state.scenicToggles) {
    effFor = { t: state.toggles, s: state.scenicToggles };
    effValue = { ...state.toggles, ...state.scenicToggles };
  }
  return effValue;
}

/** Switch a layer on or off in the current look. */
export function setToggle(key, value) {
  const s = store.get();
  if (s.look === 'scenic') {
    const next = { ...s.scenicToggles, [key]: !!value };
    writeLocal(SCENIC_TOGGLES_KEY, JSON.stringify(next));
    store.set({ scenicToggles: next });
  } else store.set({ toggles: { ...s.toggles, [key]: !!value } });
}

/** All selected ids: the primary selection first, then shift-clicked extras. */
export function selectedIds(state = store.get()) {
  const out = state.selection ? [state.selection] : [];
  for (const id of state.multiSelection) if (!out.includes(id)) out.push(id);
  return out;
}

/** Clear the selection (the camera keeps following its focus). */
export function deselect() {
  store.set({ selection: null, multiSelection: [] });
}

/** Shift-click: add a custom object to (or remove it from) the multi-selection. */
export function toggleMultiSelect(id) {
  const s = store.get();
  if (!s.selection) { store.set({ selection: id, multiSelection: [] }); return; }
  if (s.selection === id) {
    const [next, ...rest] = s.multiSelection;
    store.set({ selection: next ?? null, multiSelection: rest });
    return;
  }
  const has = s.multiSelection.includes(id);
  store.set({ multiSelection: has ? s.multiSelection.filter((x) => x !== id) : [...s.multiSelection, id] });
}

// ------------------------------------------------------------------ per-object visibility

let hiddenArr = null;
let hiddenSet = new Set();

/** The individually hidden ids as a Set (memoized on the store array). */
export function hiddenSetOf(state = store.get()) {
  if (state.hiddenIds !== hiddenArr) { hiddenArr = state.hiddenIds; hiddenSet = new Set(hiddenArr); }
  return hiddenSet;
}

/** Hide (hidden = true) or show the given ids. */
export function setHidden(ids, hidden) {
  const set = new Set(store.get().hiddenIds);
  for (const id of ids) { if (hidden) set.add(id); else set.delete(id); }
  store.set({ hiddenIds: [...set] });
}

/** Toggle one id's individual visibility. */
export function toggleHidden(id) {
  setHidden([id], !hiddenSetOf().has(id));
}

// ------------------------------------------------------------------ actions

/** Generate a unique id. */
export function newId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

/**
 * Select an object and centre the camera on it (the single click behaviour). An object that is set aside has no
 * place to centre on: it is selected, so that its reason can be read, and the camera stays where it is. (It used to
 * be sent to the middle of the Sun.)
 */
export function selectAndFocus(id) {
  if (!id) return;
  if (isSetAside(id, store.get().ctx)) { store.set({ selection: id, multiSelection: [] }); return; }
  store.set({ selection: id, focus: id, multiSelection: [] });
}

/**
 * Stop following, and stop measuring from or to, an object that is set aside: it has no place. The camera goes back
 * to following the Sun from where it is (it does not move). Called whenever what is set aside may have changed.
 */
export function letGoOfSetAside() {
  const s = store.get();
  const patch = {};
  if (s.focus !== 'sun' && isSetAside(s.focus, s.ctx)) patch.focus = 'sun';
  if (s.measure && (isSetAside(s.measure.a, s.ctx) || isSetAside(s.measure.b, s.ctx))) { patch.measure = null; patch.measureArmed = false; }
  if (Object.keys(patch).length) store.set(quietly(patch));
}

// Each of these is one step of the history, and returns that step's id (null when nothing changed). The label is
// what the step does, as it reads after "Undo: ".

/** Are two records the same but for one field? */
const sameBut = (a, b, key) => JSON.stringify({ ...a, [key]: null }) === JSON.stringify({ ...b, [key]: null });

// ---- what a change of a fleet's course means for ships that join or leave it later (src/sim/fleets.js, followFleets)

/** What the last change did to other ships: { moved, missed, ended } (see followFleets), for the line that says so. */
let news = null;
/** What the last change did to ships that join or leave a fleet later, or on the day it ends: { moved: [ids], missed, ended: [{ id, fleet, jd }] }, once. */
export function takeFleetNews() { const n = news; news = null; return n; }
/** The list with those ships brought up to date (no time is spent when nothing joins or leaves a fleet on a date). */
function followed(next) {
  news = null;
  const r = followFleets(next, store.get().ctx);
  if (r.moved.length || r.missed.length || r.ended.length) news = { moved: r.moved, missed: r.missed, ended: r.ended };
  return r.objects;
}

/** Insert or replace a custom object. */
export function upsertObject(obj) {
  const list = store.get().objects;
  const i = list.findIndex((o) => o.id === obj.id);
  const next = followed(i >= 0 ? list.map((o) => (o.id === obj.id ? obj : o)) : [...list, obj]);
  // (a step that renames says both names: after undoing it, "edit <the new name>" named something no longer there)
  const was = i >= 0 ? list[i].name : null;
  const label = i < 0 ? `add ${obj.name}` : was === obj.name ? `edit ${obj.name}`
    : sameBut(list[i], obj, 'name') ? `rename ${was} to ${obj.name}` : `edit ${was} (renamed ${obj.name})`;
  return history.step(label, () => store.set({ objects: next }));
}

/**
 * Patch fields of a custom object without touching its motion (e.g. notes autosave).
 * @param {{label?:string, merge?:string}} [how] label: the step's name; merge: a key under which the steps that
 *   follow one another become one (every key typed into the notes box during one visit to it)
 */
export function patchObject(id, patch, { label = null, merge = null } = {}) {
  const list = store.get().objects;
  const o = list.find((x) => x.id === id);
  if (!o) return null;
  return history.step(label ?? `change ${o.name}`, () => store.set({ objects: list.map((x) => (x.id === id ? { ...x, ...patch } : x)) }), { merge });
}

/**
 * Give several objects a new motion (a course) as one step. `changes`: [{ id, motion }]. One that was in a fleet, or
 * attached to one, has left it by that: it stays in the fleet's faction.
 */
export function setMotions(changes, label) {
  const s = store.get(), list = s.objects, groups = groupsOf(s);
  // Nothing is ever written that refers to something not in the story: such a course is left out, whoever hands it
  // in. (A course kept from before, put back after the station it started from had been deleted, once did this.)
  const there = new Set(list.map((o) => o.id));
  const sound = changes.filter((c) => referencedIds({ motion: c.motion }).every((id) => id == null || id === '' || hasBody(id) || there.has(id)));
  if (!sound.length) return null;
  const byId = new Map(sound.map((c) => [c.id, c.motion]));
  const next = followed(list.map((o) => (byId.has(o.id) ? leftByCourse(o, byId.get(o.id), s.jd, (jd) => groups.at(jd).factionOf(o.id), s.ctx) : o)));
  return history.step(label, () => store.set({ objects: next }));
}

// ---- factions

const nameList = (names, what) => (names.length === 1 ? names[0] : `${names.length} ${what}`);
const namesOf = (ids) => { const { byId } = store.get().ctx; return ids.map((id) => byId.get(id)?.name).filter(Boolean); };

/**
 * Make a faction, or change one ({ id, name, color, notes }). `merge`: steps with the same key that follow one another
 * are one; a key that begins with 'faction-made:' belongs to the making (its first name is part of it).
 */
export function upsertFaction(f, { merge = null } = {}) {
  const making = !!merge?.startsWith('faction-made:');
  const list = store.get().factions, old = list.find((x) => x.id === f.id);
  const next = old ? list.map((x) => (x.id === f.id ? { ...old, ...f } : x)) : [...list, { color: '#9aa6b8', notes: '', ...f }];
  const now = next.find((x) => x.id === f.id);
  const label = !old || making ? `make the faction ${now.name}` : old.name !== now.name ? `rename the faction ${old.name} to ${now.name}`
    : old.color !== now.color ? `change the colour of ${now.name}` : old.notes !== now.notes ? `notes of ${now.name}` : `change ${now.name}`;
  return history.step(label, () => store.set({ factions: next }), { merge, relabel: making });
}

/** Delete a faction. Its members and its events stay as they are, in no faction. */
export function deleteFaction(id) {
  const s = store.get(), f = s.factions.find((x) => x.id === id);
  if (!f) return null;
  const objects = s.objects.map((o) => withoutFaction(o, id));
  const events = s.events.map((e) => { if (e.faction !== id) return e; const { faction: _f, ...rest } = e; return rest; });
  const filter = s.filter?.kind === 'faction' && s.filter.id === id ? null : s.filter;
  return history.step(`delete the faction ${f.name}`, () => store.set({ factions: s.factions.filter((x) => x.id !== id), objects, events, filter }));
}

/**
 * Put objects in a faction (null: in none). A ship that is in a fleet has the fleet's: it is left out.
 * @param {number|null} [fromJd] from this date on; null: for the whole story
 */
export function assignFaction(ids, faction, fromJd = null) {
  const s = store.get(), g = groupsNow(s), set = new Set(ids.filter((id) => { const o = s.ctx.byId.get(id); return o && (isFleet(o) || !g.fleetOf(id)); }));
  if (!set.size) return null;
  const f = s.factions.find((x) => x.id === faction), who = nameList(namesOf([...set]), 'objects');
  const next = s.objects.map((o) => (set.has(o.id) ? setFactionOf(o, f ? f.id : null, fromJd) : o));
  return history.step(f ? `put ${who} in ${f.name}` : `take ${who} out of ${set.size === 1 ? 'its faction' : 'their factions'}`, () => store.set({ objects: next }));
}

// ---- fleets (the rules are in src/sim/fleets.js; whether something can join is asked there first: whyNotJoin)

/** Put ships in a fleet, or attach fleets to it, on the clock's date, or from the beginning: from the day it is formed, if it is formed on a day. */
export function joinFleetNow(ids, fleetId, { fromStart = false } = {}) {
  const s = store.get(), fleet = s.ctx.byId.get(fleetId);
  if (!fleet || !ids.length) return null;
  const attach = ids.every((id) => isFleet(s.ctx.byId.get(id)));
  const next = followed(joinFleet(s.objects, ids, fleetId, fromStart ? fleet.existsFromJd ?? null : s.jd, s.ctx)), who = nameList(namesOf(ids), attach ? 'fleets' : 'ships');
  return history.step(attach ? `attach ${who} to ${fleet.name}` : `put ${who} in ${fleet.name}`, () => store.set({ objects: next }));
}

/**
 * The object as it was before it was put in a fleet, if that was at this very moment and nothing has been done with it since: its
 * trips too, which were taken off then. Null when that cannot be known (the steps are kept only while the page is open), and when anything
 * that its course hangs on has been given another since: it would not fit any more.
 */
function beforeJoining(id) {
  const { ctx, jd } = store.get(), o = ctx.byId.get(id), c = stayAt(o, jd)?.from === jd ? history.lastChange(id) : null;
  if (!c?.before || c.after !== o || stayAt(c.before, jd)?.fleet === stayAt(o, jd).fleet) return null;
  const then = new Map(c.then.map((x) => [x.id, x])), all = new Set([id]);
  for (const x of all) for (const ref of referencedIds(x === id ? c.before : then.get(x))) if (ref != null && ref !== '' && !hasBody(ref) && then.has(ref)) all.add(ref);
  return [...all].every((x) => x === id || ctx.byId.get(x)?.motion === then.get(x).motion) ? c.before : null;
}

/** Take ships out of their fleet, or fleets from the one they are attached to, on the clock's date. One put in at this moment is as it was before. */
export function leaveFleetNow(ids) {
  const s = store.get(), g = groupsNow(s), list = ids.filter((id) => g.fleetOf(id));
  if (!list.length) return null;
  const from = s.ctx.byId.get(g.fleetOf(list[0])), was = new Map(list.map((id) => [id, beforeJoining(id)]).filter(([, o]) => o));
  const next = followed(leaveFleet(s.objects, list.filter((id) => !was.has(id)), s.jd, s.ctx, (id) => g.factionOf(id)).map((o) => was.get(o.id) ?? o));
  return history.step(`detach ${nameList(namesOf(list), list.every((id) => isFleet(s.ctx.byId.get(id))) ? 'fleets' : 'ships')} from ${from?.name ?? 'the fleet'}`, () => store.set({ objects: next }));
}

/**
 * Make a fleet of ships that are at one place. It begins there, on the clock's date or from the beginning.
 * @param {Object} fleet the new fleet, with its place (`motion`)
 */
export function formFleet(fleet, ids, { fromStart = false } = {}) {
  const s = store.get(), all = [...s.objects, fromStart ? fleet : { ...fleet, existsFromJd: s.jd }];
  const next = followed(joinFleet(all, ids, fleet.id, fromStart ? null : s.jd, createContext(all)));
  return history.step(`make the fleet ${fleet.name}`, () => store.set({ objects: next }));
}

/**
 * Delete a custom object. Only that object goes: whatever was placed at it or travels to or from it is rewritten
 * first so that it stays where it was and goes where it was going, and nothing is left that refers to the deleted
 * object (the rule is in src/sim/dependants.js). The selection, the followed object and a measuring line let go of it.
 */
export function deleteObject(id) {
  const s = store.get();
  const o = s.ctx.byId.get(id);
  if (!o) return null;
  const patch = { objects: withoutObject(id, s.objects, s.ctx).objects };
  // (an event that took place at it has no place any more)
  if (s.events.some((e) => e.place === id)) patch.events = s.events.map((e) => { if (e.place !== id) return e; const { place: _p, ...rest } = e; return rest; });
  if (s.filter?.kind === 'place' && s.filter.id === id) patch.filter = null;
  if (s.selection === id) patch.selection = null;
  if (s.multiSelection.includes(id)) patch.multiSelection = s.multiSelection.filter((x) => x !== id);
  if (s.focus === id) patch.focus = afterFollowing(id, s.jd, s.ctx); // (from where the camera is: see quietly)
  if (s.measure && (s.measure.a === id || s.measure.b === id)) patch.measure = null;
  if (s.hiddenIds.includes(id)) patch.hiddenIds = s.hiddenIds.filter((x) => x !== id);
  return history.step(`delete ${o.name}`, () => store.set(quietly(patch)));
}

/**
 * Insert or replace a story event (kept sorted by date).
 * @param {{making?:boolean}} [how] making: this is the making of a new event, or the first saving of the one just
 *   made: the two are one step, named after the event as it was saved ("add event “Landing”")
 */
export function upsertEvent(ev, { making = false } = {}) {
  const all = store.get().events;
  const old = all.find((e) => e.id === ev.id);
  const list = all.filter((e) => e.id !== ev.id);
  list.push(ev);
  list.sort((a, b) => a.jd - b.jd);
  const label = making || !old ? `add event “${ev.title}”`
    : old.title === ev.title ? `edit event “${ev.title}”`
      : sameBut(old, ev, 'title') ? `rename event “${old.title}” to “${ev.title}”` : `edit event “${old.title}” (renamed “${ev.title}”)`;
  return history.step(label, () => store.set({ events: list }), making ? { merge: `event-made:${ev.id}`, relabel: true } : {});
}

/**
 * Take back an event that has just been made and was never saved with anything in it: as if it had not been made, so
 * nothing is left of it in the history either (it is the other half of the same step; see `making` above).
 */
export function dropNewEvent(id) {
  const all = store.get().events;
  const e = all.find((x) => x.id === id);
  if (e) history.step(`delete event “${e.title}”`, () => store.set({ events: all.filter((x) => x.id !== id) }), { merge: `event-made:${id}` });
}

export function deleteEvent(id) {
  const all = store.get().events;
  const e = all.find((x) => x.id === id);
  if (!e) return null;
  return history.step(`delete event “${e.title}”`, () => store.set({ events: all.filter((x) => x.id !== id) }));
}
