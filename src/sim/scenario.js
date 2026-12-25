// Scenario persistence: serialize/validate/apply, localStorage autosave, JSON export, example scenario. §9.
import { store, newId, DEFAULT_TOGGLES, history } from './store.js';
import { createContext, resolveRoute, MOTION_KINDS, OBJECT_TYPES } from './custom.js';
import { adoptKept, keptTable, remapKept } from './dependants.js';
import { readFactions, factionProblems, objectFactions, eventLinks, mergeFactions, remapFactions, keepRecord, recoverFactions, noteRecovered } from './factions.js';
import { nowJd, parseDateToJd } from '../astro/time.js';
import {
  EPHEMERIS_VERSION, UPGRADE_RULES, backupBeforeScenic, backupBeforeStops, keptStories, stopsChecked, markStopsChecked, migrateScenario, setMigrationReport, rememberUpgrade, lastUpgrade,
} from './migrate.js';
import { contentKey, fingerprint, newStoryId, storyOf } from './storyRules.js';

export const STORAGE_KEY = 'ssm.scenario.v1';
export const SCENARIO_VERSION = 1;

// ---------------------------------------------------------------------------------------------- which version is which
// The order of versions is recorded, never guessed (src/sim/storyRules.js has the rules, src/sim/storyFile.js uses them).

/**
 * The story on screen: its tag, its counter, and the fingerprint of the story as this page last saved or loaded it.
 * The counter goes up by one each time the story itself is saved changed. A story last saved by an older copy of the
 * tool has no tag (id null) until it is first written to a file.
 */
let identity = { id: null, rev: 0, d: null };
/** The version of the story file that the story on screen grew out of: { id, rev, d }, or null when none is known. */
let fileBase = null;
/** The exact text this page last read from, or wrote to, the browser's storage (null: there was none). */
let seenText = null;
/** True once another tab has been found to have saved the browser's copy after this page read or wrote it. */
let behind = false;

/** A { id, rev, d } record as stored in a document, cleaned; null when it is not one. */
function baseOf(b) {
  if (!b || typeof b !== 'object' || typeof b.d !== 'string') return null;
  return { ...storyOf({ story: b }), d: b.d };
}
/** The fingerprint of the story in a document (null: not a scenario). */
export function fingerprintOf(doc) {
  try { const res = validateScenario(doc); return res.ok ? fingerprint(contentKey(res.scenario)) : null; } catch { return null; }
}
/** The tag and counter of the story on screen, with the fingerprint of the story as it is on screen right now. */
export function currentStamp() { return { id: identity.id, rev: identity.rev, d: fingerprintOf(serializeScenario()) }; }
/** The story on screen as this page last saved or loaded it: { id, rev, d }. */
export const storyIdentity = () => ({ ...identity });
/**
 * Say which version the story on screen is (after a file's story, or an earlier copy, has been put on screen).
 * With `d` the fingerprint the next save compares with: the counter goes up at that save only if the story differs.
 */
export function setStoryIdentity({ id = null, rev = 0, d = null } = {}) { identity = { id, rev, d }; }
export const getFileBase = () => (fileBase ? { ...fileBase } : null);
/**
 * Record which version of the story file the story on screen grew out of (after the file was written or read).
 * It is put into the browser's copy at once, quietly (the story has not changed, so this is no new version), but only
 * if that copy holds this version or a later one saved by this page. A browser copy that is older than the file (its
 * storage was full when the file was written) must never come to say that it grew out of the file's newer version:
 * that is the very mistake that let an old story overwrite a newer file.
 */
export function setFileBase(stamp) {
  fileBase = stamp ? { id: stamp.id ?? null, rev: stamp.rev ?? 0, d: stamp.d } : null;
  if (saveHeld || damagedHeld || behind || seenText == null) return;
  try {
    if (storedText() !== seenText) return; // another tab has saved: its copy is not this page's to mark
    const doc = JSON.parse(seenText);
    const there = storyOf(doc);
    if (fileBase) {
      if ((there.id ?? null) !== (fileBase.id ?? null) || there.rev < fileBase.rev) return; // the stored story is not that version or a later one
      doc.fileBase = fileBase;
    } else delete doc.fileBase;
    const text = JSON.stringify(doc);
    localStorage.setItem(STORAGE_KEY, text);
    seenText = text;
  } catch { /* it goes in with the next save */ }
}
/** Has another tab saved the browser's copy since this page read or wrote it? (This page then saves nothing.) */
export const behindOtherTab = () => behind;
/** What the browser's storage holds right now (the other tab's story, when this page is behind), or null. */
export function storedText() { try { return localStorage.getItem(STORAGE_KEY) || null; } catch { return null; } } // (an empty text is nothing)
/** Told (by the browser's storage event) that another tab has just saved. */
export function noteOtherTabSaved() {
  if (behind) return;
  const now = storedText();
  if (now != null && now !== seenText) { behind = true; tell({ behind: true }); }
}
/**
 * "Keep this tab's version instead": the story on screen takes the place of what the other tab saved. The caller has
 * kept the other one as a copy first. The counter is put past both, so that this is the later version.
 */
export function takeOverFromOtherTab() {
  const other = storedText();
  let rev = identity.rev;
  try { rev = Math.max(rev, storyOf(JSON.parse(other)).rev); } catch { /* the other text has no counter */ }
  identity = { ...identity, rev, d: null };
  seenText = other;
  behind = false;
  return saveNow();
}

/** Serialize the current state into a scenario document. */
export function serializeScenario(state = store.get()) {
  return {
    version: SCENARIO_VERSION,
    // which generation of positions the solved times belong to (optional field; see src/sim/migrate.js)
    ephemeris: EPHEMERIS_VERSION,
    // which edition of the upgrade's rules the story has been through (optional too; see src/sim/migrate.js)
    upgrade: UPGRADE_RULES,
    name: state.scenarioName,
    savedAt: new Date().toISOString(),
    // the story's tag and counter (optional fields: older builds ignore them, and drop them when they save)
    story: identity.id ? { id: identity.id, rev: identity.rev } : { rev: identity.rev },
    objects: state.objects,
    // the motions kept for deleted objects, each once, by the names the objects use (optional field: src/sim/dependants.js)
    ...keptTable(state.objects),
    events: state.events,
    // (optional: a scenario without factions is written as it always was; src/sim/factions.js)
    ...(state.factions?.length ? { factions: state.factions } : {}),
    view: {
      // "View from here" borrows the clock, the selection and the followed object. What is saved is what "Leave"
      // would put back, so closing or reloading the page inside the view does not move the story date.
      jd: state.beThere?.prev ? state.beThere.prev.jd : state.jd,
      focus: state.beThere?.prev ? state.beThere.prev.focus : state.focus,
      selection: state.beThere?.prev ? state.beThere.prev.selection : state.selection,
      toggles: state.toggles,
      markerPx: state.markerPx, cameraDistance: state.cameraDistance ?? null,
      hiddenIds: state.hiddenIds, sidebarCollapsed: state.sidebarCollapsed, inspectorCollapsed: state.inspectorCollapsed,
      // (optional: these two were set while the list and the inspector were sheets over the picture; see applyScenario)
      sheets: true,
      timelineSpan: state.timelineSpan ?? null,
    },
  };
}

/**
 * Validate a parsed scenario document.
 * @returns {{ok:boolean, errors:string[], scenario?:Object}}
 */
export function validateScenario(doc) {
  const errors = [];
  if (!doc || typeof doc !== 'object') return { ok: false, errors: ['Not a JSON object.'] };
  if (doc.version !== SCENARIO_VERSION) errors.push(`Unsupported scenario version ${JSON.stringify(doc.version)} (expected ${SCENARIO_VERSION}).`);
  if (!Array.isArray(doc.objects)) errors.push('"objects" must be an array.');
  if (doc.events !== undefined && !Array.isArray(doc.events)) errors.push('"events" must be an array.');
  if (errors.length) return { ok: false, errors };
  const factions = readFactions(doc), known = new Set(factions.map((f) => f.id));
  errors.push(...factionProblems(doc));
  const objects = [];
  doc.objects.forEach((o, i) => {
    if (!o || typeof o !== 'object') { errors.push(`objects[${i}] is not an object.`); return; }
    if (!o.motion || !MOTION_KINDS.includes(o.motion.kind)) { errors.push(`objects[${i}] (${o.name ?? 'unnamed'}): unknown motion kind.`); return; }
    if (o.motion.kind === 'route' && !Array.isArray(o.motion.stops)) { errors.push(`objects[${i}] (${o.name ?? 'unnamed'}): route without stops.`); return; }
    objects.push({
      id: String(o.id ?? newId()), name: String(o.name ?? 'Unnamed'), type: OBJECT_TYPES.includes(o.type) ? o.type : 'other',
      color: typeof o.color === 'string' ? o.color : '#ff8800', notes: String(o.notes ?? ''),
      tags: Array.isArray(o.tags) ? o.tags.map(String) : [],
      existsFromJd: Number.isFinite(o.existsFromJd) ? o.existsFromJd : null,
      existsUntilJd: Number.isFinite(o.existsUntilJd) ? o.existsUntilJd : null,
      showPath: o.showPath !== false, motion: o.motion,
      ...(validDrive(o.drive) ? { drive: validDrive(o.drive) } : {}),
      ...objectFactions(o, known),
    });
  });
  const events = [];
  (doc.events ?? []).forEach((e, i) => {
    if (!e || !Number.isFinite(e.jd)) { errors.push(`events[${i}] has no numeric jd.`); return; }
    events.push({ id: String(e.id ?? newId()), jd: e.jd, title: String(e.title ?? 'Event'), notes: String(e.notes ?? ''), color: typeof e.color === 'string' ? e.color : '#ffcc66', ...eventLinks(e, known) });
  });
  return {
    ok: true, errors,
    scenario: {
      version: SCENARIO_VERSION, ephemeris: Number(doc.ephemeris) >= 1 ? Math.floor(Number(doc.ephemeris)) : 1,
      upgrade: Number(doc.upgrade) >= 1 ? Math.floor(Number(doc.upgrade)) : 1,
      name: String(doc.name ?? 'Imported scenario'), objects: adoptKept(objects, doc.kept), events, factions, view: doc.view ?? null,
      story: storyOf(doc), fileBase: baseOf(doc.fileBase),
    },
  };
}

/** A drive record { kind: 'torch', accelG } | { kind: 'coast' } | { kind: 'none' }, or null when invalid / absent. */
function validDrive(d) {
  if (!d || typeof d !== 'object') return null;
  if (d.kind === 'torch') return { kind: 'torch', accelG: Number(d.accelG) > 0 ? Number(d.accelG) : 0.3 };
  if (d.kind === 'coast' || d.kind === 'none') return { kind: d.kind };
  return null;
}

function remapRefs(motion, map) {
  const m = structuredClone(motion);
  const r = (id) => (id != null && map.has(id) ? map.get(id) : id);
  if (m.kind === 'orbit' || m.kind === 'colocated') m.parent = r(m.parent);
  if (m.parentMotion) m.parentMotion = remapRefs(m.parentMotion, map); // (the place kept for something that held a fixed distance)
  if (m.kind === 'route') {
    m.stops = m.stops.map((s) => {
      const out = { ...s, ref: r(s.ref) };
      if (s.aborted) out.aborted = { ...s.aborted, ref: r(s.aborted.ref), ...(s.aborted.kind === 'hold' && s.aborted.motion ? { motion: remapRefs(s.aborted.motion, map) } : {}) };
      if (s.kind === 'hold' && s.motion) out.motion = remapRefs(s.motion, map);
      return out;
    });
  }
  return m;
}

/**
 * Apply a validated scenario to the store.
 * @param {Object} sc validated scenario
 * @param {'replace'|'merge'} mode
 */
export function applyScenario(sc, mode = 'replace') {
  const s = store.get();
  if (mode === 'merge') {
    const used = new Set([...s.objects.map((o) => o.id), ...s.events.map((e) => e.id)]);
    const map = new Map();
    for (const o of sc.objects) if (used.has(o.id)) map.set(o.id, newId());
    const both = mergeFactions(s.factions, sc.factions ?? [], newId);
    const objects = sc.objects.map((o) => remapFactions({ ...o, id: map.get(o.id) ?? o.id, motion: remapKept(remapRefs(o.motion, map), map) }, both.map));
    const events = sc.events.map((e) => remapFactions({ ...e, ...(used.has(e.id) ? { id: newId() } : {}), ...(e.place && map.has(e.place) ? { place: map.get(e.place) } : {}) }, both.map));
    store.set({ objects: [...s.objects, ...objects], events: [...s.events, ...events].sort((a, b) => a.jd - b.jd), ...(both.factions.length !== s.factions.length ? { factions: both.factions } : {}) });
    return;
  }
  const v = sc.view || {};
  const objects = sc.objects;
  // The story on screen is now this one: its tag and counter are its own. (No fingerprint yet: the next save counts
  // as a change, unless the caller says otherwise with setStoryIdentity.)
  identity = { ...storyOf(sc), d: null };
  // Whether the object list and the inspector are open. In a scenario saved before they became sheets over the
  // picture, "open" was how they always stood, beside the picture: it opens with the list closed, as the tool now
  // starts, and with the inspector there when something is selected.
  const sheets = v.sheets === true;
  store.set({
    scenarioName: sc.name,
    objects,
    ctx: createContext(objects),
    events: [...sc.events].sort((a, b) => a.jd - b.jd),
    factions: sc.factions ?? [],
    filter: null,
    jd: Number.isFinite(v.jd) ? v.jd : s.jd,
    focus: typeof v.focus === 'string' ? v.focus : 'sun',
    selection: typeof v.selection === 'string' ? v.selection : null,
    toggles: { ...DEFAULT_TOGGLES, ...(v.toggles || {}) },
    markerPx: Number.isFinite(v.markerPx) ? v.markerPx : 4,
    cameraDistance: Number.isFinite(v.cameraDistance) ? v.cameraDistance : null,
    hiddenIds: Array.isArray(v.hiddenIds) ? v.hiddenIds.filter((x) => typeof x === 'string') : [],
    // panel layout: keep the current layout when the document does not specify one (new / example scenario)
    sidebarCollapsed: typeof v.sidebarCollapsed === 'boolean' ? !sheets || v.sidebarCollapsed : s.sidebarCollapsed,
    inspectorCollapsed: typeof v.inspectorCollapsed === 'boolean' ? sheets && v.inspectorCollapsed : s.inspectorCollapsed,
    timelineSpan: Number.isFinite(v.timelineSpan) && v.timelineSpan > 0 ? v.timelineSpan : null,
    measure: null,
    measureArmed: false,
    playing: false,
    multiSelection: [],
    command: null,
  });
  // Another story is on screen now. Undo does not reach back into the one before: that one is kept among the earlier
  // copies by whoever replaced it (src/sim/storyFile.js), and with a story file in use a different file is written.
  history.clear();
}

/** Where a stored text that could not be read as a scenario is kept, untouched, so that nothing replaces it unseen. */
export const DAMAGED_KEY = 'ssm.scenario.v1.damaged';

/**
 * True while nothing may be written over a stored text that could not be read (see loadStored): the user has not
 * been told yet.
 */
let damagedHeld = false;

/** Keep the unreadable text beside the scenario. Returns true when it is safely there (read back). */
function keepDamaged(raw) {
  try { localStorage.setItem(DAMAGED_KEY, raw); return localStorage.getItem(DAMAGED_KEY) === raw; } catch { return false; }
}
/** The last stored text that could not be read, or null. */
export function readDamaged() { try { return localStorage.getItem(DAMAGED_KEY); } catch { return null; } }
/** The user has been told about the unreadable text (and offered it as a file): saving goes on as usual from now. */
export function releaseDamaged() { if (!damagedHeld) return; damagedHeld = false; saveNow(); }

/**
 * Load the autosaved scenario, if any.
 *
 * A stored text that cannot be read (cut short, not a scenario, or written by a newer version of the tool) is never
 * replaced without a word: it is copied to DAMAGED_KEY, saving is held back, and the caller is told, so that it can
 * say what happened and offer the text, the dated copies and the story file (src/ui/storyFileUi.js). The same when
 * only part of it could be read: what could be read is loaded, and the whole text is kept.
 * @returns {{status:'none'|'loaded'|'damaged', raw?:string, reason?:'not-json'|'not-a-scenario'|'newer-version'|'failed',
 *   errors?:string[], skipped?:string[], kept?:boolean}}
 *   raw: the stored text as it was found; kept: the unreadable text is safely in DAMAGED_KEY;
 *   skipped: objects or events that were left out because they could not be read
 */
export function loadStored() {
  let raw = null;
  try { raw = localStorage.getItem(STORAGE_KEY); } catch { return { status: 'none' }; }
  seenText = raw || null; behind = false; fileBase = null;
  if (!raw) return { status: 'none' };
  const damaged = (reason, errors = []) => { damagedHeld = true; return { status: 'damaged', raw, reason, errors, kept: keepDamaged(raw) }; };
  let doc;
  try { doc = JSON.parse(raw); } catch { return damaged('not-json'); }
  let res;
  try { res = validateScenario(doc); } catch { return damaged('not-a-scenario'); }
  if (!res.ok) return damaged(Number(doc?.version) > SCENARIO_VERSION ? 'newer-version' : 'not-a-scenario', res.errors);
  // part of it could not be read: those objects or events are left out of what is loaded, so the next save would
  // drop them for good. Keep the whole text first, and hold saving until the user has been told.
  let kept;
  if (res.errors.length) { damagedHeld = true; kept = keepDamaged(raw); }
  const partly = res.errors.length ? { skipped: res.errors, kept } : {};
  // the version this text is, and the version of the story file it grew out of, as they were recorded with it
  const found = { ...res.scenario.story, d: fingerprint(contentKey(res.scenario)) };
  const base = res.scenario.fileBase;
  const adopt = () => { identity = { ...found }; fileBase = base; };
  try {
    let sc = res.scenario;
    // an older copy of the tool has saved it since, and dropped the factions: they are put back
    const back = recoverFactions(doc, sc);
    if (back) { sc = back.scenario; noteRecovered(back.report); }
    // the kept texts, read before anything new is kept: what each stop was before an earlier version squeezed it
    const evidence = sc.upgrade < UPGRADE_RULES && !stopsChecked() ? keptStories() : [];
    const due = sc.ephemeris < EPHEMERIS_VERSION;
    const mig = due || evidence.length ? migrateScenario(sc, { evidence }) : null;
    if (mig?.migrated) {
      // Saved with older positions, or upgraded by an earlier version that squeezed stops to nothing: an untouched copy
      // is kept first; then the story as it has been worked out takes its place.
      const copy = due ? backupBeforeScenic(raw) : backupBeforeStops(raw);
      sc = mig.scenario;
      const report = { ...reportOf(mig), backedUp: copy.made, copyStored: copy.stored, source: 'autosave' };
      setMigrationReport(report);
      // (remembered before the new dates are saved: whatever happens to this page, the message comes back until it is closed)
      if (copy.stored && tellsSomething(report)) rememberUpgrade(report, { name: sc.name });
      applyScenario(sc, 'replace');
      adopt(); // (the fingerprint is that of the text as found: if the correction changed the story, the save below counts one up)
      // The saved text is replaced only once its copy is safe. With the browser's storage full the copy could not
      // be stored: nothing is written until the user has been offered it as a file (the upgrade message does that
      // and then calls releaseSaving). Until then the old text is still what the storage holds.
      if (!copy.stored) saveHeld = true;
      else if (saveNow()) markStopsChecked(); // (saving can be held for another reason too: then this is all done again next time)
      return { status: 'loaded', raw, ...partly };
    }
    if (mig?.complete) {
      // An earlier version upgraded this story, and squeezed no stop: nothing is changed. But its message left things
      // out (events, "Exists" dates, engines cut, a trip made twice): the complete list is told once, if the story
      // comes straight from such a version (those since keep a counter), and is there to look up in any case.
      const report = { ...reportOf(mig.complete), backedUp: false, copyStored: true, source: 'autosave' };
      const straight = sc.story.id == null && sc.story.rev === 0;
      if (tellsSomething(report) && (straight || !lastUpgrade())) rememberUpgrade(report, { name: sc.name, seen: !straight });
      markStopsChecked();
    }
    applyScenario(sc, 'replace');
    adopt();
    return { status: 'loaded', raw, ...partly };
  } catch {
    return damaged('failed');
  }
}

/** Is anything of the user's different, or in need of a look? */
const tellsSomething = (r) => r.changes.length + r.kept.filter((k) => !k.own).length + r.moved.length + r.resized.length > 0;
/** The lists of an upgrade, without the story itself. */
const reportOf = (m) => ({ from: m.from, changes: m.changes, kept: m.kept, moved: m.moved, resized: m.resized, events: m.events, touched: m.touched });

/** Load the autosaved scenario, if any. Returns true when one was applied. (See loadStored for what else can happen.) */
export function loadFromStorage() { return loadStored().status === 'loaded'; }

/** True while nothing may be written to storage (see loadStored: the old text has no safe copy yet). */
let saveHeld = false;
/** The user has been offered the old text as a file: saving goes on as usual from now. */
export function releaseSaving() { if (!saveHeld) return; saveHeld = false; if (saveNow()) markStopsChecked(); }
/** Is saving held back just now, for either reason? */
export const savingHeld = () => saveHeld || damagedHeld;

/** Told about every attempt to save: ({ ok, error, doc, stamp }), or ({ behind: true }). src/sim/storyFile.js listens. */
const saveListeners = new Set();
function tell(what) { for (const fn of saveListeners) { try { fn(what); } catch { /* a listener must never stop saving */ } } }
/** Be told about every save, whether it worked or not. Returns a function that stops it. */
export function onSave(fn) { saveListeners.add(fn); return () => saveListeners.delete(fn); }

/**
 * Write the current scenario to localStorage now, and tell the listeners (the story file is written from there).
 *
 * Before writing, the storage is looked at: if it no longer holds what this page last read or wrote there, another
 * tab has saved since, and this page writes nothing, neither here nor to the story file. It tells the listeners
 * ({ behind: true }), which say so on screen and offer to load the newer story. (A tab that only sat there used to
 * put its old story back over the newer one.)
 * @returns {boolean} true when the browser's storage holds it. False is never silent: a held save has its own
 *   message on screen, and a refused one is reported to the listeners, which show it (src/ui/storyFileUi.js).
 */
export function saveNow() {
  if (saveHeld || damagedHeld) return false;
  if (behind) return false;
  const there = storedText();
  if (there != null && there !== seenText) { behind = true; tell({ behind: true }); return false; }
  const plain = serializeScenario();
  const d = fingerprintOf(plain);
  if (d !== identity.d) identity = { ...identity, rev: identity.rev + 1, d };
  const doc = { ...plain, story: identity.id ? { id: identity.id, rev: identity.rev } : { rev: identity.rev } };
  // (which version of the story file this grew out of goes into the same text: the two are never from different moments)
  const text = JSON.stringify(fileBase ? { ...doc, fileBase } : doc);
  let ok = true, error = null;
  try { localStorage.setItem(STORAGE_KEY, text); seenText = text; } catch (err) { ok = false; error = err; }
  if (ok) keepRecord(doc);
  tell({ ok, error, doc, stamp: { ...identity } });
  return ok;
}

const SAVE_KEYS = new Set(['objects', 'events', 'factions', 'jd', 'focus', 'selection', 'toggles', 'markerPx', 'scenarioName', 'cameraDistance',
  'hiddenIds', 'sidebarCollapsed', 'inspectorCollapsed', 'timelineSpan']);

/** Debounced (500 ms, max wait 3 s) autosave on any persisted change. */
export function startAutosave() {
  let timer = null, firstPending = 0;
  store.subscribe((_s, changed) => {
    if (!changed.some((k) => SAVE_KEYS.has(k))) return;
    const now = performance.now();
    if (!timer) firstPending = now;
    clearTimeout(timer);
    const wait = now - firstPending > 3000 ? 0 : 500;
    timer = setTimeout(() => { timer = null; saveNow(); }, wait);
  });
  window.addEventListener('beforeunload', () => { if (timer) saveNow(); });
}

/** File name for exports: "<name>.solarsystem.json". */
export function exportFileName(name) {
  const base = (name || 'scenario').trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ') || 'scenario';
  return `${base}.solarsystem.json`;
}

/** Trigger a download of the current scenario as pretty-printed JSON. Returns the file name. */
export function exportScenario() {
  const doc = serializeScenario();
  const blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = exportFileName(doc.name);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return a.download;
}

/** An empty scenario document. */
export function emptyScenario() {
  return { version: SCENARIO_VERSION, ephemeris: EPHEMERIS_VERSION, upgrade: UPGRADE_RULES, name: 'Untitled scenario', story: { id: newStoryId(), rev: 0 }, objects: [], events: [], view: { jd: nowJd(), focus: 'sun', cameraDistance: 3.5 } };
}

/**
 * Example scenario relative to today (00:00 UTC). Route arrivals are solved with the §5 solver so the
 * example is self-consistent.
 */
export function exampleScenario(now = nowJd()) {
  const t = Math.floor(now - 0.5) + 0.5; // today 00:00 UTC (or the given date, for tests)
  const ctx = createContext([]);
  const solve = (profile, accelG, stops) => {
    const res = resolveRoute({ profile, accelG, stops }, ctx, parseDateToJd);
    // Round solved times to the minute for tidy display.
    return res.stops.map((s) => ({
      ...s,
      arriveJd: s.arriveJd == null ? null : Math.round(s.arriveJd * 1440) / 1440,
      departJd: s.departJd == null ? null : Math.round(s.departJd * 1440) / 1440,
    }));
  };
  const ardentStops = solve('brachistochrone', 0.3, [
    { ref: 'earth', departStr: String(t + 10) },
    { ref: 'mars', arriveStr: '', departStr: '+20' },
    { ref: 'ceres', arriveStr: '' },
  ]);
  const farStops = solve('brachistochrone', 0.01, [
    { ref: 'earth', departStr: String(t + 60) },
    { ref: 'neptune', arriveStr: '' },
  ]);
  const base = { notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true };
  const objects = [
    { ...base, id: 'ex-gateway', name: 'Gateway Station', type: 'station', color: '#5aa9ff', tags: ['Civil'],
      notes: 'Geostationary-altitude transfer hub (drawn in the ecliptic plane).',
      motion: { kind: 'orbit', parent: 'earth', aKm: 42164, e: 0, iDeg: 0, omDeg: 0, wDeg: 0, m0Deg: 0, epochJd: t } },
    { ...base, id: 'ex-yards', name: 'Tsiolkovsky Yards', type: 'habitat', color: '#b48cff', tags: ['Industry'],
      notes: 'Shipyard at Earth–Moon L2.', motion: { kind: 'lagrange', primary: 'earth', secondary: 'moon', point: 'L2' } },
    { ...base, id: 'ex-ardent', name: 'Ardent', type: 'ship', color: '#ff8a3d', tags: ['Navy', 'Act 1'], drive: { kind: 'torch', accelG: 0.3 },
      notes: 'Fast courier. 0.3 g torch drive, flip-and-burn.', motion: { kind: 'route', profile: 'brachistochrone', accelG: 0.3, stops: ardentStops } },
    { ...base, id: 'ex-hermes', name: 'Hermes', type: 'ship', color: '#e8d44d', tags: ['Freight'], drive: { kind: 'coast' },
      notes: 'Slow freighter, Hohmann-ish.',
      motion: { kind: 'route', profile: 'ballistic', stops: [
        { ref: 'earth', arriveJd: null, departJd: t + 30 },
        { ref: 'mars', arriveJd: t + 30 + 240, departJd: null },
      ] } },
    { ...base, id: 'ex-olympus', name: 'Olympus Base', type: 'base', color: '#ff6b6b', tags: ['Colony'],
      // its place on Mars: Olympus Mons, 18.65° N, 226.2° E (IAU/USGS gazetteer; brief 2.1). Used for drawing and
      // for "View from here" only; trips still aim at the planet.
      notes: 'Surface settlement on the flank of Olympus Mons.', motion: { kind: 'colocated', parent: 'mars', label: 'Surface', lat: 18.65, lon: 226.2 } },
    { ...base, id: 'ex-perimeter', name: 'Perimeter Watch', type: 'fleet', color: '#4fd18b', tags: ['Navy'], drive: { kind: 'torch', accelG: 0.5 },
      notes: 'Picket squadron just outside Callisto’s orbit.',
      motion: { kind: 'orbit', parent: 'jupiter', aKm: 1.9e6, e: 0, iDeg: 2, omDeg: 0, wDeg: 0, m0Deg: 0, epochJd: t } },
    { ...base, id: 'ex-farhorizon', name: 'Far Horizon', type: 'probe', color: '#7fe3ff', tags: ['Science'], drive: { kind: 'torch', accelG: 0.01 },
      notes: 'Uncrewed 0.01 g fusion probe to Neptune.', motion: { kind: 'route', profile: 'brachistochrone', accelG: 0.01, stops: farStops } },
    // left without a place on purpose: the first "View from here" asks for one on the globe, as it does for any
    // base saved before places existed
    { ...base, id: 'ex-vesta', name: 'Vesta Mining Camp', type: 'base', color: '#d6a35c', tags: ['Industry'],
      notes: 'Regolith processing outpost.', motion: { kind: 'colocated', parent: 'vesta', label: 'Surface' } },
  ];
  const events = [
    { id: 'ev-ardent-dep', jd: t + 10, title: 'Ardent departs Earth', notes: '', color: '#ff8a3d' },
    { id: 'ev-ardent-arr', jd: ardentStops[1].arriveJd, title: 'Ardent arrives Mars', notes: '', color: '#ff8a3d' },
    { id: 'ev-hermes-dep', jd: t + 30, title: 'Hermes departs', notes: '', color: '#e8d44d' },
    { id: 'ev-opposition', jd: t + 400, title: 'Opposition watch', notes: '', color: '#5aa9ff' },
  ];
  return {
    version: SCENARIO_VERSION, ephemeris: EPHEMERIS_VERSION, upgrade: UPGRADE_RULES, name: 'Example scenario', story: { id: newStoryId(), rev: 0 }, objects, events,
    view: { jd: t, focus: 'sun', selection: null, toggles: { ...DEFAULT_TOGGLES }, markerPx: 4, cameraDistance: 3.5 },
  };
}
