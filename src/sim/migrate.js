// One-time care for scenarios saved before the positions of the moons and of the small worlds were corrected.
//
// v0.3.0 kept every moon (except Earth's) on its year-2000 orbit, so most were tens to hundreds of degrees from
// where they really are; and it kept every asteroid, dwarf planet and comet on its 2026 ellipse, so in 2187 most were
// degrees away. Both now sit where JPL Horizons has them. A saved trip to or from one of them therefore ends at a
// different point in space, and its solved arrival time moves a little.
//
//   - A scenario document carries `"ephemeris"`, the generation of positions it was saved with:
//       (none)  v0.3.0: neither corrected;   2  the moons corrected;   3  the small worlds corrected too.
//     The scenario format is still version 1: the field is optional and old builds ignore it.
//   - Before such a document from browser storage is used, it is copied once, unchanged, to
//     `ssm.scenario.v1.before-scenic`. That copy is never overwritten or deleted by the app.
//   - The legs that depend on a corrected world are then re-solved, and the caller is told what changed so it can
//     show one plain message. What it is told is read off by comparing the document before with the document after
//     (`differences` in upgradeRoutes.js), so nothing of the user's can change without being named.
//   - A document also carries `"upgrade"`, the edition of the rules above that it has been through. Edition 1 (no field:
//     every version before 2026-12-23) squeezed a stop to nothing when the ship now arrived after it was to leave, and
//     its message left things out. Edition 2 gives such stops back their length, once, from the kept copies.
import { getBody } from './ephemeris.js';
import { createContext, nameOfStop, referencedIds, isSetAside } from './custom.js';
import { firstLeg, workOut, compareWithKept, differences, fixedLegs, nearMovedDates, hasMoved } from './upgradeRoutes.js';
import { fingerprint } from './storyRules.js';

/** Generation of positions written into scenario documents (see above). */
export const EPHEMERIS_VERSION = 3;
/** Edition of the upgrade's rules written into scenario documents (see above). */
export const UPGRADE_RULES = 2;
export const BACKUP_KEY = 'ssm.scenario.v1.before-scenic';

/**
 * A second copy, beside the first: the scenario as it was just before the MOST RECENT correction. It differs from
 * the first copy when an older copy of the tool has saved the scenario again in between (the old tool and this one
 * share the browser's storage, and the old one writes no marker). This one is replaced each time; the first never.
 */
export const BACKUP_LATEST_KEY = 'ssm.scenario.v1.before-scenic.latest';

/** The story as it was just before stops squeezed by an earlier version were given back their length. */
export const BEFORE_STOPS_KEY = 'ssm.scenario.v1.before-stops';
/** Which kept copies the story in this browser has been checked against (see stopsChecked). */
const CHECKED_KEY = 'ssm.scenario.v1.stops-checked';

/** The text about to be replaced, kept in memory when the browser's storage had no room for it (see holdBackup). */
let heldRaw = null;

const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
/** Write and read back: true only when the storage really holds the text. */
const put = (key, text) => { try { localStorage.setItem(key, text); return localStorage.getItem(key) === text; } catch { return false; } };

/**
 * Keep the raw pre-correction autosave before it is replaced.
 *   - no copy yet: it becomes the first copy (BACKUP_KEY), which is never overwritten or deleted;
 *   - the first copy is this very text: nothing to do;
 *   - the first copy is an older text: this one is kept beside it (BACKUP_LATEST_KEY).
 * Each write is read back. When the storage has no room, the text is held in memory instead and `stored` is false:
 * the caller must then not replace the saved scenario until the user has been offered the text as a file.
 * @param {string} raw the stored JSON text
 * @returns {{made:boolean, stored:boolean}} made: a first copy was made now; stored: the text is safely in storage
 */
export function backupBeforeScenic(raw) {
  const first = read(BACKUP_KEY);
  heldRaw = null;
  if (first === raw) return { made: false, stored: true };
  const stored = first == null ? put(BACKUP_KEY, raw) : put(BACKUP_LATEST_KEY, raw);
  if (!stored) heldRaw = raw;
  return { made: stored && first == null, stored };
}
/** The same care for a story whose squeezed stops are about to be put right: a copy of its own, beside the others. */
export function backupBeforeStops(raw) {
  heldRaw = null;
  const stored = put(BEFORE_STOPS_KEY, raw);
  if (!stored) heldRaw = raw;
  return { made: stored, stored };
}
/** The story as it was just before its stops were put right, or null. */
export const readBeforeStops = () => heldRaw ?? read(BEFORE_STOPS_KEY);

// ---------------------------------------------------------------------------------------------- the kept copies as evidence

/**
 * What the texts kept from before the corrections say, the most recent first: { from, objects }. Every version of this
 * tool that worked trips out again kept the text it began with, so a stop it squeezed to nothing has its length here.
 */
export function keptStories() {
  const out = [];
  for (const key of [BACKUP_LATEST_KEY, BACKUP_KEY]) {
    try {
      const doc = JSON.parse(read(key));
      if (Array.isArray(doc?.objects)) out.push({ from: Number(doc.ephemeris) >= 1 ? Math.floor(Number(doc.ephemeris)) : 1, objects: new Map(doc.objects.filter((o) => o?.id != null).map((o) => [String(o.id), o])) });
    } catch { /* not a scenario: no evidence */ }
  }
  return out.sort((a, b) => b.from - a.from);
}
const evidenceMark = () => fingerprint(`${read(BACKUP_KEY)}|${read(BACKUP_LATEST_KEY)}`);
/**
 * Has the story in this browser been checked for squeezed stops against the kept copies as they are now? A stop can only
 * have been squeezed by an upgrade, and every upgrade leaves a new copy: with the same copies there is nothing new to
 * find. (The document's own `upgrade` field says the same, but an older copy of the tool drops it when it saves; a
 * stop the user then ends at once himself must not be made longer.)
 */
export const stopsChecked = () => read(CHECKED_KEY) === evidenceMark();
export const markStopsChecked = () => { put(CHECKED_KEY, evidenceMark()); };

/**
 * The scenario as it was before the last correction (JSON text): held in memory if it could not be stored, else the
 * latest copy, else the first. Null when there is none.
 */
export function readBackup() { return heldRaw ?? read(BACKUP_LATEST_KEY) ?? read(BACKUP_KEY); }
/** The very first copy, when a later one exists beside it and differs (else null). */
export function readFirstBackup() {
  const first = read(BACKUP_KEY), latest = read(BACKUP_LATEST_KEY);
  return first != null && latest != null && first !== latest ? first : null;
}

/** A scenario's name as the beginning of a file name. */
export const fileStem = (name) => String(name || 'scenario').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'scenario';

/** Hand a text to the user as a file, exactly as it is. Returns the file name, or null outside a browser. */
export function downloadText(file, text, type = 'application/json') {
  if (typeof document === 'undefined') return null;
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = file;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return file;
}

/** The file name under which the text of a scenario from before the correction is handed over. */
export function oldCopyName(raw, first = false) {
  let name = 'scenario';
  try { name = JSON.parse(raw).name; } catch { /* keep the default */ }
  return `${fileStem(name)}-before-position-correction${first ? '-first' : ''}.json`;
}

/**
 * Hand the kept copy to the user as a file: the old scenario exactly as it was saved. It is a record: opened in this
 * version, its trips are worked out again. Returns the file name, or null when there is no copy.
 */
export function downloadBackup(first = false) {
  const raw = first ? readFirstBackup() : readBackup();
  return raw == null ? null : downloadText(oldCopyName(raw, first), raw);
}

/** Has the long "... have moved" message been shown in this browser? (It is a one-time message per correction.) */
const NOTICE_KEYS = { moons: 'ssm.ui.moonNoticeShown', small: 'ssm.ui.smallBodyNoticeShown' };
/** The corrections a document of generation `from` has not had yet. */
const correctionsSince = (from) => (from < 2 ? ['moons', 'small'] : from < 3 ? ['small'] : []);
export function positionNoticeShown(from) {
  try { return correctionsSince(from).every((k) => localStorage.getItem(NOTICE_KEYS[k]) === '1'); } catch { return false; }
}
export function markPositionNoticeShown(from) {
  try { for (const k of correctionsSince(from)) localStorage.setItem(NOTICE_KEYS[k], '1'); } catch { /* ignore */ }
}

/** The dwarf planets whose size was corrected together with the moons (docs/BUILD-LOG.md, Stage 0). */
const RESIZED_DWARFS = new Set(['eris', 'makemake', 'haumea', 'gonggong', 'quaoar', 'sedna', 'orcus']);

const none = (from, sc) => ({ scenario: sc, migrated: false, from, changes: [], kept: [], moved: [], resized: [], events: [], touched: 0, complete: null });

/**
 * Bring a validated scenario up to date: one saved with older positions, or one that an earlier version of this tool
 * upgraded with its mistakes.
 * @param {Object} sc validated scenario (see scenario.js validateScenario)
 * @param {{evidence?:{from:number, objects:Map<string,Object>}[]}} [o] the kept texts to look for squeezed stops in
 *   (default: those in this browser; an empty list: do not look)
 * @returns {{scenario:Object, migrated:boolean, from:number, changes:Object[], kept:Object[], moved:Object[], resized:Object[],
 *   events:Object[], touched:number, complete:Object|null}}
 *   `migrated`: the story has been brought up to date. False for a story that needed nothing, and for one that an
 *     earlier version had upgraded without squeezing a stop (see `complete`);
 *   `from`: the generation it was saved with (1, 2), or 3 for a story whose squeezed stops were put right;
 *   `changes`: every leg whose arrival moved by a second or more: { object, id, leg, from, to, toId, oldJd, newJd }, with
 *     `stop` { oldDays, newDays, departJd, restored } when the ship goes on from there (restored: an earlier version had
 *     squeezed it to nothing), and `departs` { oldJd, newJd } when that departure had to move as well. Where stops were
 *     put right the old dates are those of the kept text, from before any correction;
 *   `kept`: legs at a corrected world that keep their dates: { object, leg, from, to, jd }; with `leavesJd` when that date
 *     can no longer be kept, because the ship now leaves after it. Also, with `left` { was, now } (days), stops that were
 *     left as they are because the user has changed them since; and, with `own`, routes the user has changed since, so
 *     that they can be compared with the kept text only up to there (or not at all);
 *   `moved`: recorded course changes and engine cuts that now lie elsewhere: { object, id, jd, km, toward, cut }, with
 *     `oldJd` when the date had to move too;
 *   `resized`: the user's objects at a dwarf planet whose size was corrected: { object, worlds };
 *   `events`: what the user dated by hand near a date that moved, one for each such date: { id, title, jd, about, object, to,
 *     oldJd, newJd, what: 'arrival'|'departure'|'course change'|'cut' }; with `exists` 'from' | 'until' and `own` for an
 *     object's "Exists" date;
 *   `touched`: how many routes depend on a corrected world;
 *   `complete`: for a story upgraded by an earlier version, whose message left things out: the same lists (from, changes,
 *     ...), reckoned from the kept text to the story as it is. Nothing in the story changes for it.
 */
export function migrateScenario(sc, { evidence = keptStories() } = {}) {
  const from = sc.ephemeris >= 1 ? sc.ephemeris : 1, due = from < EPHEMERIS_VERSION;
  const kept = sc.upgrade >= UPGRADE_RULES ? [] : evidence;
  if (!due && !kept.length) return none(from, sc);
  const start = createContext(sc.objects);
  const seen = sc.objects.map((o) => (kept.length ? compareWithKept(o, kept.map((k) => k.objects.get(o.id)).filter(Boolean), start) : null));
  const squeezed = (k) => seen[k]?.squeezed ?? new Map();
  const mended = new Set(sc.objects.filter((o, k) => squeezed(k).size).map((o) => o.id));
  const test = due ? (id) => hasMoved(id, from) || mended.has(id) : (id) => mended.has(id);
  // Three passes: a ship that follows another ship sees that ship's new route in the next one. Each pass begins with
  // the routes as they were saved, so that nothing is added up.
  let objects = sc.objects;
  for (let pass = 0; pass < 3 && (due || mended.size); pass++) {
    for (let k = 0; k < objects.length; k++) {
      const ctx = createContext(objects), o = sc.objects[k], legs = [firstLeg(o, ctx, (id) => id !== o.id && test(id)), ...squeezed(k).keys()].filter((i) => i >= 0);
      if (!legs.length || isSetAside(o.id, ctx)) continue; // (an object that cannot be worked out is kept exactly as it is)
      let now = null;
      try { now = workOut(o, ctx, Math.min(...legs), squeezed(k)); } catch { now = null; }
      if (now) objects = objects.map((x, j) => (j === k ? now : x));
    }
  }
  const changed = objects.some((o, k) => JSON.stringify(o.motion) !== JSON.stringify(sc.objects[k].motion));
  // ---- what is different, reckoned from the text before the correction
  const ctx = createContext(objects), since = due ? from : kept[0].from;
  const lists = { from: due ? from : 3, changes: [], kept: [], moved: [], resized: [], events: [], touched: 0 };
  objects.forEach((o, k) => {
    if (o.motion?.kind !== 'route') return;
    const c = seen[k], was = due && !squeezed(k).size ? sc.objects[k].motion.stops : c?.before;
    if (firstLeg(o, ctx, (id) => hasMoved(id, since)) >= 0) lists.touched++;
    if (was) {
      const d = differences(was, o, ctx, squeezed(k));
      lists.changes.push(...d.changes); lists.moved.push(...d.moved);
      lists.kept.push(...fixedLegs(was, o, ctx, (id) => hasMoved(id, since), d.changes));
    }
    if (c && (!due || mended.size)) for (const l of c.left) lists.kept.push({ object: o.name, leg: l.leg, from: nameOfStop(o.motion.stops[l.leg], ctx), to: nameOfStop(o.motion.stops[l.leg + 1], ctx), jd: o.motion.stops[l.leg + 1].arriveJd, left: { was: l.was, now: l.now } });
    if (!due && c && c.own != null && !c.left.length && o.motion.stops.length) lists.kept.push({ object: o.name, own: true });
  });
  // Generation 2 also gave seven dwarf planets their measured sizes. Nothing saved is rewritten for that, but what is
  // shown changes: a station keeps its orbit and is now a different height above a smaller world, and a coasting
  // trip there ends with a different burn. Name the user's objects that are at one of them.
  for (const o of since < 2 ? sc.objects : []) {
    const at = referencedIds(o).filter((id) => RESIZED_DWARFS.has(id));
    if (at.length) lists.resized.push({ object: o.name, worlds: [...new Set(at)].map((id) => getBody(id)?.name ?? id) });
  }
  // Story events and "Exists" dates are never moved: those near a date that did move are named, for the user to look at.
  lists.events = nearMovedDates(sc.events, objects, lists.changes, lists.moved);
  if (!due && !changed) return { ...none(from, sc), complete: lists };
  return { scenario: { ...sc, objects, ephemeris: EPHEMERIS_VERSION, upgrade: UPGRADE_RULES }, migrated: true, ...lists, complete: null };
}

/** The last migration report from loading the autosave, handed to the UI once. */
let pendingReport = null;
export function setMigrationReport(r) { pendingReport = r; }
export function takeMigrationReport() { const r = pendingReport; pendingReport = null; return r; }

// ---------------------------------------------------------------------------------------------- what the last upgrade changed

/** The last upgrade's lists, kept in the browser: { name, at, seen, report }. `seen`: the user has closed the message. */
const LAST_KEY = 'ssm.ui.lastUpgrade';
/** Remember what an upgrade changed, until the next one. (With no room for it, without the old text; else not at all.) */
export function rememberUpgrade(report, { name, seen = false }) {
  const entry = { name, at: new Date().toISOString(), seen, report };
  return put(LAST_KEY, JSON.stringify(entry)) || put(LAST_KEY, JSON.stringify({ ...entry, report: { ...report, original: undefined } }));
}
/** What the last upgrade changed, or null. */
export function lastUpgrade() {
  try { const e = JSON.parse(read(LAST_KEY)); return e && typeof e === 'object' && e.report && typeof e.report === 'object' ? e : null; } catch { return null; }
}
/** The user has closed the message: it does not come back by itself. */
export function upgradeSeen() { const e = lastUpgrade(); if (e && !e.seen) put(LAST_KEY, JSON.stringify({ ...e, seen: true })); }
