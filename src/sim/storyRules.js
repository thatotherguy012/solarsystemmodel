// Rules for the story file and its dated copies. Nothing here touches the browser or the disk, so every rule can be
// tested on its own (tests/numeric/story-file.test.mjs). The code that acts on them is src/sim/storyFile.js.
//
// The one idea everything rests on: THE ORDER OF VERSIONS IS RECORDED, NEVER GUESSED.
//   - A story carries a tag and a counter, `story: { id, rev }`, in the browser's copy and in the file. The counter goes
//     up each time the story itself (name, objects, events) is saved changed.
//   - The browser's copy also says which version of the file it grew out of (`fileBase`: id, rev and a fingerprint of
//     that version's story), written in the same save as the story.
//   - A version is named by its stamp { id, rev, d } (d: the fingerprint).
// The file is written without a question only when it holds exactly the version the story on screen grew out of.
// (The first version of this code took "the file has not changed since this browser wrote it" for "the browser's copy
// is the newer one". It is not: the browser's copy may be older, or another story altogether. See docs/BUILD-LOG.md.)

/** JSON with the keys of every object in alphabetical order, so that two documents that say the same compare equal. */
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).filter((k) => value[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * The story itself as one string: its name, objects and events. The save time, the view (the clock, the camera, what
 * is selected or hidden), the tag and the counter are left out, so moving the clock or looking around is no change.
 * @param {Object|null} doc a scenario document (best: one that has been through validateScenario)
 * @returns {string} '' when there is no document
 */
export function contentKey(doc) {
  if (!doc || typeof doc !== 'object') return '';
  return stable([doc.name ?? '', doc.objects ?? [], doc.events ?? []]);
}

/** One 53-bit hash of a string (cyrb53). */
function hash53(str, seed) {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/**
 * A short fingerprint of a story (of its contentKey): 106 bits and its length. Two different stories with the same
 * fingerprint are not a practical possibility; the same story always has the same one, on any computer.
 */
export function fingerprint(key) {
  const s = String(key ?? '');
  return `${hash53(s, 1).toString(16).padStart(14, '0')}${hash53(s, 7919).toString(16).padStart(14, '0')}-${s.length.toString(36)}`;
}

/** A new tag for a new story. */
export function newStoryId() {
  let s = '';
  while (s.length < 14) s += Math.random().toString(36).slice(2);
  return s.slice(0, 14);
}

/** The tag and counter a document carries, cleaned: { id: string|null, rev: whole number >= 0 }. */
export function storyOf(doc) {
  const s = doc?.story;
  const id = typeof s?.id === 'string' && s.id ? s.id : null;
  const rev = Number.isFinite(s?.rev) && s.rev >= 0 ? Math.floor(s.rev) : 0;
  return { id, rev };
}

/** Are two stamps the very same version? (A missing stamp is the same as nothing.) */
export function sameStamp(a, b) {
  return !!a && !!b && (a.id ?? null) === (b.id ?? null) && (a.rev ?? 0) === (b.rev ?? 0) && a.d === b.d;
}

/**
 * Does the file hold a version that the story on screen grew out of, given one version `b` it is KNOWN to have grown
 * out of? Yes when the file's story is that version's word for word (the same fingerprint), the tags do not disagree,
 * and the file's counter is not past the story's own.
 *   - The fingerprint is what matters: writing a later version of a story over that very story loses nothing.
 *   - The counter guards one case: the file went on past the story on screen and then came back to an earlier state
 *     (he went back to an earlier copy on another visit). An older browser copy must not then bring back what he undid.
 *   - A missing tag on one side is no disagreement: a browser copy saved before the story got its tag, or one that the
 *     browser handed back a moment old, is still the same story if its words are the same.
 */
function grewOutOf(file, b, mine) {
  if (!b || file.d !== b.d) return false;
  if (file.id != null && b.id != null && file.id !== b.id) return false;
  if (file.id != null && mine.id != null && file.id !== mine.id) return false;
  return file.rev <= mine.rev;
}

/**
 * What to do on meeting the story file (on coming back, or just before writing it).
 * @param {{file:{id:string|null,rev:number,d:string}|null, mine:{id:string|null,rev:number,d:string},
 *   bases:({id:string|null,rev:number,d:string}|null)[], standIn?:boolean}} v
 *   file: the version the file holds now (null: it cannot be read as a story); mine: the story on screen;
 *   bases: the versions the story on screen is KNOWN to have grown out of: the version of the file recorded with the
 *   browser's copy, and the versions this page itself has loaded and saved since (any of them may have reached the file);
 *   standIn: what is on screen is the tool's own example, put there because the browser had no readable story.
 * @returns {{action:'same'|'write'|'ask', relation:string, preferred:'file'|'browser'|null, browserMayReplace:boolean}}
 *   same: the file holds the story on screen; nothing to write.
 *   write: the file holds exactly a version the story on screen grew out of (see grewOutOf): it is written, no question.
 *   ask: anything else. `preferred` is the choice offered as the default, and it is never the older one: where the order
 *   cannot be told there is none. `browserMayReplace`: whether "use this browser's version" is offered at all: another
 *   story (another tag) and the stand-in example are never offered for writing into this file.
 *   relation: 'file-later' | 'browser-later' | 'both-changed' | 'other-story' | 'no-tag' | 'stand-in' | 'unreadable'
 */
export function judgeVersions({ file, mine, bases = [], standIn = false }) {
  if (!file) return { action: 'ask', relation: 'unreadable', preferred: null, browserMayReplace: !standIn };
  if (file.d === mine.d) return { action: 'same', relation: 'same', preferred: null, browserMayReplace: false };
  if (standIn) return { action: 'ask', relation: 'stand-in', preferred: 'file', browserMayReplace: false };
  if (bases.some((b) => grewOutOf(file, b, mine))) return { action: 'write', relation: 'continuation', preferred: null, browserMayReplace: true };
  // not a continuation: a question. Which way it leans is read from the tags and counters alone.
  if (mine.id == null || file.id == null) return { action: 'ask', relation: 'no-tag', preferred: null, browserMayReplace: true };
  if (mine.id !== file.id) return { action: 'ask', relation: 'other-story', preferred: null, browserMayReplace: false };
  if (file.rev > mine.rev) return { action: 'ask', relation: 'file-later', preferred: 'file', browserMayReplace: true };
  if (file.rev < mine.rev) return { action: 'ask', relation: 'browser-later', preferred: 'browser', browserMayReplace: true };
  return { action: 'ask', relation: 'both-changed', preferred: null, browserMayReplace: true };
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

/** Dated copies kept: the most recent days on which the story changed. */
export const KEEP_DAYS = 14;
/** Copies of a story that was about to be replaced: the most recently kept. (Said in Help, README and the dialog.) */
export const KEEP_BEFORE = 20;
export const KEEP_DAMAGED = 3;

/**
 * What to do with a story, for the dated copy of `day`.
 * A dated copy is only ever replaced by a later version of the same story (same tag, higher counter).
 * @param {{stamp:{id:string|null,rev:number,d:string}, day:string, copies:{id:string, kind:string, day:string, stamp?:Object}[]}} a
 * @returns {{action:'nothing'|'write'|'other'|'older', id:string}}
 *   nothing: a dated copy already holds this very story (a day gets a copy only if the story changed);
 *   write: store it as the day's copy: there is none yet, or the one there is an earlier version of this story;
 *   other: the day's copy holds another story. It must not be lost: it is set aside as a copy of its own first;
 *   older: the day's copy holds a LATER version of this story. It stays; the older one is never written over it.
 */
export function dayCopyVerdict({ stamp, day, copies }) {
  const id = `day:${day}`;
  if (!stamp?.d || !day) return { action: 'nothing', id };
  const days = copies.filter((c) => c.kind === 'day');
  if (days.some((c) => c.stamp?.d === stamp.d)) return { action: 'nothing', id };
  const there = days.find((c) => c.day === day);
  if (!there) return { action: 'write', id };
  const s = there.stamp;
  if (!s || (s.id ?? null) !== (stamp.id ?? null)) return { action: 'other', id };
  return { action: stamp.rev > s.rev ? 'write' : 'older', id };
}

/**
 * Which copies to keep and which to drop.
 *   - dated copies: the `keepDays` most recent days that have one (days on which the story changed, not calendar
 *     days: someone who writes once a week keeps fourteen weeks). A copy dated in the future (the clock was wrong
 *     once) counts like any other and stops nothing;
 *   - "before ..." copies: the `keepBefore` most recently KEPT (by when they were kept, not by any date of the story
 *     or of a file: a copy just kept is never the first to go);
 *   - damaged texts: the `keepDamaged` most recently kept.
 * @param {{id:string, kind:'day'|'before'|'damaged', day?:string, keptAt?:string, at?:string}[]} copies
 * @returns {{keep:string[], drop:string[]}} ids
 */
export function planCopies(copies, { keepDays = KEEP_DAYS, keepBefore = KEEP_BEFORE, keepDamaged = KEEP_DAMAGED } = {}) {
  const newest = (a, b) => (a < b ? 1 : a > b ? -1 : 0);
  const kept = (c) => c.keptAt ?? c.at ?? '';
  const keep = new Set();
  const days = copies.filter((c) => c.kind === 'day').sort((a, b) => newest(a.day, b.day));
  for (const c of days.slice(0, keepDays)) keep.add(c.id);
  for (const [kind, n] of [['before', keepBefore], ['damaged', keepDamaged]]) {
    const list = copies.filter((c) => c.kind === kind).sort((a, b) => newest(kept(a), kept(b)));
    for (const c of list.slice(0, n)) keep.add(c.id);
  }
  return { keep: copies.filter((c) => keep.has(c.id)).map((c) => c.id), drop: copies.filter((c) => !keep.has(c.id)).map((c) => c.id) };
}

/** The story file's name without its ending: "My Story.solarsystem.json" -> "My Story". */
export function baseName(fileName) {
  return String(fileName || 'story').replace(/\.solarsystem\.json$/i, '').replace(/\.json$/i, '') || 'story';
}

/**
 * A name shortened in the middle to at most `max` characters: "A very long name of a story" -> "A very lo…a story".
 * (The label in the top bar shows the file's name this way, so that the words after it are never cut.)
 */
export function shortName(name, max = 24) {
  const s = String(name ?? '');
  if (s.length <= max) return s;
  const head = Math.ceil((max - 1) / 2), tail = Math.floor((max - 1) / 2);
  return `${s.slice(0, head).trimEnd()}…${s.slice(s.length - tail).trimStart()}`;
}

/** The sub-folder, beside the story file, that holds its earlier copies. */
export const copiesFolderName = (fileName) => `${baseName(fileName)} - earlier copies`;

/** The file name of a copy inside that sub-folder. */
export function copyFileName(fileName, copy) {
  const base = baseName(fileName);
  if (copy.kind === 'day') return `${base} ${copy.day}.solarsystem.json`;
  return `${base} ${copy.kind === 'damaged' ? 'damaged text' : 'before'} ${stampOf(copy.keptAt ?? copy.at)}.${copy.kind === 'damaged' ? 'txt' : 'solarsystem.json'}`;
}

/**
 * Read a copy's file name back: { kind, day } or { kind, day, at }, or null when the file is not one of this story's
 * copies. (Only files that match are ever listed, and only dated ones are ever deleted from the folder.)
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
 * file NoModificationAllowedError, a refused permission NotAllowedError or SecurityError. 'stuck' is this tool's own:
 * the write did not finish in time.)
 * @returns {'permission'|'read-only'|'in-use'|'missing'|'disk-full'|'stuck'|'other'}
 */
export function failureKind(err) {
  const n = err?.name ?? '';
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'permission';
  if (n === 'NoModificationAllowedError') return 'read-only';
  if (n === 'InvalidStateError' || n === 'InvalidModificationError') return 'in-use';
  if (n === 'NotFoundError') return 'missing';
  if (n === 'QuotaExceededError') return 'disk-full';
  if (n === 'TimeoutError') return 'stuck';
  return 'other';
}
