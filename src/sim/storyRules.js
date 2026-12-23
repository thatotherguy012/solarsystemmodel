// Rules for the story file and its dated copies. Nothing here touches the browser or the disk, so every rule can be
// tested on its own (tests/numeric/story-file.test.mjs). The code that acts on them is src/sim/storyFile.js.

/** JSON with the keys of every object in alphabetical order, so that two documents that say the same compare equal. */
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).filter((k) => value[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * The story itself as one string: its name, objects and events. The save time and the view (the clock, the camera,
 * what is selected or hidden) are left out, so moving the clock or looking around does not count as a change.
 * @param {Object|null} doc a scenario document (best: one that has been through validateScenario)
 * @returns {string} '' when there is no document
 */
export function contentKey(doc) {
  if (!doc || typeof doc !== 'object') return '';
  return stable([doc.name ?? '', doc.objects ?? [], doc.events ?? []]);
}

/**
 * What to do on meeting the story file again (on coming back, or just before writing it).
 * Stories are compared, not clocks: two computers' clocks disagree, and a synced folder changes file dates.
 * @param {{fileKey:string|null, browserKey:string, syncedKey:string|null}} k
 *   fileKey: the story in the file now (null: the file could not be read as a story);
 *   browserKey: the story this browser has; syncedKey: the story as it was when this browser last wrote or read
 *   the file (null: not known).
 * @returns {'same'|'browser-newer'|'file-newer'|'both-changed'|'file-unreadable'}
 *   same: nothing to do. browser-newer: the file is as this browser left it; write on. file-newer: only the file
 *   changed (another computer, another browser): ask. both-changed: ask. Neither is overwritten without asking.
 */
export function judgeFile({ fileKey, browserKey, syncedKey }) {
  if (fileKey == null) return 'file-unreadable';
  if (fileKey === browserKey) return 'same';
  if (syncedKey != null && fileKey === syncedKey) return 'browser-newer';
  if (syncedKey != null && browserKey === syncedKey) return 'file-newer';
  return 'both-changed';
}

const pad = (n) => String(n).padStart(2, '0');

/** The calendar day of a moment on this computer's clock, as 'YYYY-MM-DD'. */
export function dayOf(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** A moment as 'YYYY-MM-DD HH.mm.ss' on this computer's clock (safe in a file name). */
export function stampOf(date) {
  const d = date instanceof Date ? date : new Date(date);
  return `${dayOf(d)} ${pad(d.getHours())}.${pad(d.getMinutes())}.${pad(d.getSeconds())}`;
}

export const KEEP_DAYS = 14;
export const KEEP_BEFORE = 8;
export const KEEP_DAMAGED = 3;

/**
 * Should the story, as it now is, be written as a dated copy?
 * A day gets a copy only if the story changed: if the newest dated copy already holds this very story, no.
 * Otherwise the copy for `day` is written (replacing an earlier copy of the same day: a day's copy is the story
 * as it was left that day).
 * @param {{key:string, day:string, copies:{id:string, kind:string, day:string, at:string, key:string}[]}} a
 * @returns {{write:boolean, id:string}}
 */
export function dayCopyNeeded({ key, day, copies }) {
  const id = `day:${day}`;
  const days = copies.filter((c) => c.kind === 'day').sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  if (!key) return { write: false, id };
  if (days.length && days[0].key === key) return { write: false, id };
  // an older day's copy is never replaced by a later look at the same day (the clock was set back, or the story
  // was last saved on an earlier day than the newest copy): it would rewrite history
  if (days.length && days[0].day > day) return { write: false, id };
  return { write: true, id };
}

/**
 * Which copies to keep and which to drop.
 *   - dated copies: the `keepDays` most recent days that have one (days on which the story changed, not calendar
 *     days: someone who writes once a week keeps fourteen weeks);
 *   - "before ..." copies (made before going back, before opening another file, and so on): the newest `keepBefore`;
 *   - damaged texts: the newest `keepDamaged`.
 * @param {{id:string, kind:'day'|'before'|'damaged', day?:string, at:string}[]} copies
 * @returns {{keep:string[], drop:string[]}} ids
 */
export function planCopies(copies, { keepDays = KEEP_DAYS, keepBefore = KEEP_BEFORE, keepDamaged = KEEP_DAMAGED } = {}) {
  const newest = (a, b) => (a < b ? 1 : a > b ? -1 : 0);
  const keep = new Set();
  const days = copies.filter((c) => c.kind === 'day').sort((a, b) => newest(a.day, b.day));
  for (const c of days.slice(0, keepDays)) keep.add(c.id);
  for (const [kind, n] of [['before', keepBefore], ['damaged', keepDamaged]]) {
    const list = copies.filter((c) => c.kind === kind).sort((a, b) => newest(a.at, b.at));
    for (const c of list.slice(0, n)) keep.add(c.id);
  }
  return { keep: copies.filter((c) => keep.has(c.id)).map((c) => c.id), drop: copies.filter((c) => !keep.has(c.id)).map((c) => c.id) };
}

/** The story file's name without its ending: "My Story.solarsystem.json" -> "My Story". */
export function baseName(fileName) {
  return String(fileName || 'story').replace(/\.solarsystem\.json$/i, '').replace(/\.json$/i, '') || 'story';
}

/** The sub-folder, beside the story file, that holds its earlier copies. */
export const copiesFolderName = (fileName) => `${baseName(fileName)} - earlier copies`;

/** The file name of a copy inside that sub-folder. */
export function copyFileName(fileName, copy) {
  const base = baseName(fileName);
  if (copy.kind === 'day') return `${base} ${copy.day}.solarsystem.json`;
  return `${base} ${copy.kind === 'damaged' ? 'damaged text' : 'before'} ${stampOf(copy.at)}.${copy.kind === 'damaged' ? 'txt' : 'solarsystem.json'}`;
}

/**
 * Read a copy's file name back: { kind, day } or { kind, stamp }, or null when the file is not one of this story's copies.
 * (Only files that match are ever listed, and only dated ones are ever deleted from the folder.)
 */
export function parseCopyFileName(fileName, name) {
  const base = baseName(fileName);
  if (!name.startsWith(`${base} `)) return null;
  const rest = name.slice(base.length + 1);
  let m = /^(\d{4}-\d{2}-\d{2})\.solarsystem\.json$/.exec(rest);
  if (m) return { kind: 'day', day: m[1] };
  m = /^before (\d{4}-\d{2}-\d{2}) (\d{2})\.(\d{2})\.(\d{2})\.solarsystem\.json$/.exec(rest);
  if (m) return { kind: 'before', day: m[1], at: `${m[1]}T${m[2]}:${m[3]}:${m[4]}` };
  return null;
}

/**
 * Why a save to the file failed, from the browser's error, as one of a few plain kinds.
 * (Measured in Microsoft Edge 159: a file open in a program that locks it gives InvalidStateError, a read-only
 * file NoModificationAllowedError, a refused permission NotAllowedError or SecurityError.)
 * @returns {'permission'|'read-only'|'in-use'|'missing'|'disk-full'|'other'}
 */
export function failureKind(err) {
  const n = err?.name ?? '';
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'permission';
  if (n === 'NoModificationAllowedError') return 'read-only';
  if (n === 'InvalidStateError' || n === 'InvalidModificationError') return 'in-use';
  if (n === 'NotFoundError') return 'missing';
  if (n === 'QuotaExceededError') return 'disk-full';
  return 'other';
}
