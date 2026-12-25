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
//
// After the second hostile review (docs/BUILD-LOG.md, "round 3"):
//   - A question has a default only when one side is exactly the common base. Counters decide nothing after a split.
//   - Copies are ordered and limited by a running number, never by the computer's clock.
//   - What may be done with the file is decided here, in one function (decideFile), from what was just read.

/** JSON with the keys of every object in alphabetical order, so that two documents that say the same compare equal. */
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).filter((k) => value[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * The story itself as one string: EVERYTHING in the text that he would miss. Its name, objects and events; which
 * objects are hidden and which layers are shown; fields this version of the tool does not know; and the items it cannot
 * read (they are carried along untouched, see validateScenario). Left out: the save time, the story clock, the camera,
 * the selection and the panel layout (moving the clock or looking around is no change, and they are simply taken from
 * whichever version is used), the tag and the counter.
 * It is taken from a settled form, so that the same file gives the same string at every reading: events in date order,
 * the hidden list sorted, the layers with their defaults filled in, and the items that cannot be read in an order of
 * their own (where they stood among the others is not part of the story).
 * @param {Object|null} doc a scenario that has been through validateScenario
 * @returns {string} '' when there is no document
 */
export function contentKey(doc) {
  if (!doc || typeof doc !== 'object') return '';
  const events = [...(doc.events ?? [])].sort((a, b) => (a.jd - b.jd) || (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0));
  const aside = (doc.aside ?? []).map((a) => stable([a.in, a.raw])).sort();
  // (the list of factions: their names, colours and notes are part of the scenario; what belongs to which is a field of
  // each object and event, covered there. Left out when there are none, as it is left out of the text.)
  return stable([doc.name ?? '', doc.objects ?? [], events, [...(doc.hidden ?? [])].sort(), doc.layers ?? {}, doc.extra ?? {}, doc.viewExtra ?? {}, aside, ...(doc.factions?.length ? [doc.factions] : [])]);
}
/** The story as the first builds of the story file fingerprinted it (name, objects, events): only for comparing with a fingerprint they recorded. */
export function contentKeyV1(doc) {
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
  return `2.${hash53(s, 1).toString(16).padStart(14, '0')}${hash53(s, 7919).toString(16).padStart(14, '0')}-${s.length.toString(36)}`;
}
/** The fingerprint as the first builds of the story file made it (no "2." in front), of contentKeyV1. */
export function fingerprintV1(key) {
  const s = String(key ?? '');
  return `${hash53(s, 1).toString(16).padStart(14, '0')}${hash53(s, 7919).toString(16).padStart(14, '0')}-${s.length.toString(36)}`;
}
/**
 * Do two stamps name the same story text? By their fingerprints; a stamp read from a text also carries the old kind
 * (`d1`), so that a version recorded by an earlier build is still recognised.
 */
export function sameText(a, b) {
  if (!a || !b || a.d == null || b.d == null) return false;
  return a.d === b.d || (a.d1 != null && a.d1 === b.d) || (b.d1 != null && b.d1 === a.d);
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

/**
 * The name of one version in a story's own record of its past: its counter and its fingerprint together. (The
 * fingerprint alone will not do: add an event and take it out again, and the text is what it was before, yet it is a
 * later version.)
 */
export const versionKey = (stamp) => `${stamp?.rev ?? 0}:${stamp?.d}`;

/** Are two stamps the very same version? (A missing stamp is the same as nothing.) */
export function sameStamp(a, b) {
  return !!a && !!b && (a.id ?? null) === (b.id ?? null) && (a.rev ?? 0) === (b.rev ?? 0) && sameText(a, b);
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
  if (!b || !sameText(file, b)) return false;
  if (file.id != null && b.id != null && file.id !== b.id) return false;
  if (file.id != null && mine.id != null && file.id !== mine.id) return false;
  return file.rev <= mine.rev;
}

/**
 * What to do on meeting the story file (on coming back, or just before writing it).
 * @param {{file:{id:string|null,rev:number,d:string}|null, mine:{id:string|null,rev:number,d:string},
 *   bases:({id:string|null,rev:number,d:string}|null)[], base?:{id:string|null,rev:number,d:string}|null, standIn?:boolean}} v
 *   file: the version the file holds now (null: it cannot be read as a story); mine: the story on screen;
 *   bases: the versions the story on screen is KNOWN to have grown out of: the version of the file recorded with the
 *   browser's copy, the versions whose writing was begun, and the versions this page itself has loaded and saved since
 *   (any of them may have reached the file);
 *   base: the version the file was last KNOWN to hold (recorded with the browser's copy), or null;
 *   standIn: what is on screen is the tool's own example, not the user's work.
 * @returns {{action:'same'|'write'|'ask', relation:string, preferred:'file'|null, browserMayReplace:boolean}}
 *   same: the file holds the story on screen; nothing to write.
 *   write: the file holds exactly a version the story on screen grew out of (see grewOutOf): it is written, no question.
 *   ask: anything else. `preferred` is the choice offered as the default. There is one only when one side is exactly
 *   the common base: the tool's example on screen (the file), or a browser copy that has not changed since it last saw
 *   the file, with the file further on under the same tag (the file). After a split (both changed) nothing is
 *   preferred, whatever the counters say: a weekend's work in three saves must not lose the default to five small edits.
 *   The browser's version is never the default: where it simply continues the file there is no question at all.
 *   `browserMayReplace`: whether "use this browser's version" is offered at all: another story (another tag) and the
 *   example are never offered for writing into this file.
 *   relation: 'file-later' (this browser has no changes of its own) | 'both-changed' | 'file-differs' (this browser has
 *   no changes of its own, and the file is not further on: an older version may have been put back) | 'unknown-order'
 *   (no version of the file is on record here) | 'other-story' | 'no-tag' | 'stand-in' | 'unreadable'
 */
export function judgeVersions({ file, mine, bases = [], base = null, standIn = false, standInSure = standIn }) {
  if (!file) return { action: 'ask', relation: 'unreadable', preferred: null, browserMayReplace: !standIn };
  if (sameText(file, mine)) return { action: 'same', relation: 'same', preferred: null, browserMayReplace: false };
  // (standIn: what is on screen is taken for the tool's example, and is not offered for writing into the file.
  // standInSure: it is KNOWN to be the untouched example by its mark; only then is the file highlighted. A story that
  // merely has the example's objects may still hold something of his, such as which objects are hidden.)
  if (standIn) return { action: 'ask', relation: 'stand-in', preferred: standInSure ? 'file' : null, browserMayReplace: false };
  if (bases.some((b) => grewOutOf(file, b, mine))) return { action: 'write', relation: 'continuation', preferred: null, browserMayReplace: true };
  // not a continuation: a question
  if (mine.id == null || file.id == null) return { action: 'ask', relation: 'no-tag', preferred: null, browserMayReplace: true };
  if (mine.id !== file.id) return { action: 'ask', relation: 'other-story', preferred: null, browserMayReplace: false };
  // The file's version names the story on screen among the versions it grew out of (`past`): it contains it, and using
  // the file loses nothing. That is the ONLY default. A higher counter proves nothing: another computer can count up
  // from an earlier point and then be written over the file.
  if ((file.past ?? []).includes(versionKey(mine))) return { action: 'ask', relation: 'file-later', preferred: 'file', browserMayReplace: true };
  if (!base) return { action: 'ask', relation: 'unknown-order', preferred: null, browserMayReplace: true };
  const mineIsBase = sameText(mine, base) && (mine.rev ?? 0) === (base.rev ?? 0) && (base.id == null || base.id === mine.id);
  if (mineIsBase) return { action: 'ask', relation: 'file-differs', preferred: null, browserMayReplace: true };
  return { action: 'ask', relation: 'both-changed', preferred: null, browserMayReplace: true };
}

/**
 * What a text read from the story file is.
 * @typedef {{kind:'story'|'empty'|'newer'|'other'|'missing', text?:string, stamp?:Object|null, partial?:boolean}} FileFound
 *   story: a story this tool can read (stamp: its tag, counter and fingerprint; partial: parts of it cannot be read);
 *   empty: nothing in it; newer: saved by a newer version of this tool; other: not a story; missing: it is not there.
 */

/**
 * THE decision about the story file. It is taken from what was read from the file a moment ago, never from what the
 * page remembers, and nothing but this function's answer 'write' leads to a write.
 * @param {{found:FileFound, mine:Object, bases:Object[], base:Object|null, standIn:boolean,
 *   first?:{replace?:string|null}|null, answer?:{choice:'file'|'browser'}|null,
 *   question?:{file:{text:string}|null, browserMayReplace:boolean}|null, view?:boolean}} v
 *   found: what the file holds NOW; mine: the story on screen; bases, base, standIn: as for judgeVersions;
 *   first: the user has just chosen this file in the Save dialog (replace: the text he agreed to have replaced, when
 *   the file was found to hold something); answer: the user's answer to `question`, which must be the question on
 *   screen at this moment; view: only the view has moved, and it is time to write it.
 * @returns {{do:'instep'|'write'|'take'|'ask', copyFirst?:boolean, why?:string, ask?:{kind:string, relation:string, preferred:'file'|null, browserMayReplace:boolean}}}
 *   instep: the file holds the story on screen. write: write the story on screen (copyFirst: what the file holds is
 *   kept as a copy first, checked). take: the file's story replaces the one on screen. ask: a question, as it stands now.
 */
export function decideFile({ found, mine, bases = [], base = null, standIn = false, standInSure = standIn, first = null, answer = null, question = null, view = false }) {
  // an answer counts only if it was given to a question about exactly the text the file holds now
  const about = question ? (question.file?.text ?? null) : undefined;
  const answered = !!answer && !!question && about === (found.kind === 'missing' ? null : found.text);
  const mayReplace = answered && answer.choice === 'browser' && question.browserMayReplace && !standIn;
  const asking = (kind, j = {}) => ({ do: 'ask', ask: { kind, relation: j.relation ?? kind, preferred: j.preferred ?? null, browserMayReplace: j.browserMayReplace ?? !standIn } });

  if (found.kind === 'missing') return mayReplace ? { do: 'write', copyFirst: false, why: 'answered' } : asking('missing');
  if (found.kind === 'empty') {
    if (first) return { do: 'write', copyFirst: false, why: 'first' };
    return mayReplace ? { do: 'write', copyFirst: false, why: 'answered' } : asking('empty');
  }
  if (found.kind === 'newer') return asking('newer', { browserMayReplace: false });
  if (first && first.replace != null && first.replace === found.text) return { do: 'write', copyFirst: true, why: 'first' };
  if (found.kind === 'other') return mayReplace ? { do: 'write', copyFirst: true, why: 'answered' } : asking('unreadable');
  // ---- a story
  const j = judgeVersions({ file: found.stamp, mine, bases, base, standIn, standInSure });
  if (j.action === 'same') return view && !found.partial ? { do: 'write', copyFirst: false, why: 'view' } : { do: 'instep' };
  if (first) return asking('occupied', { relation: j.relation, browserMayReplace: true });
  if (answered && answer.choice === 'file') return { do: 'take' };
  if (mayReplace) return { do: 'write', copyFirst: true, why: 'answered' };
  if (j.action === 'ask') return asking('versions', j);
  // a continuation; but a file with parts this tool cannot read would lose them when written back
  if (found.partial) return asking('partial', { relation: 'partial', browserMayReplace: true });
  return { do: 'write', copyFirst: false, why: 'continuation' };
}

/**
 * Another tab has saved the browser's copy: how do the two stand?
 * @param {{mine:{id:string|null,rev:number,d:string}, saved:{id:string|null,rev:number,d:string|null},
 *   other:{id:string|null,rev:number,d:string}|null, hasBeen?:(d:string)=>boolean}} v
 *   mine: the story on this tab's screen now; saved: the story as this tab last saved or loaded it; other: what the
 *   browser's storage holds now (null: it cannot be read as a story); hasBeen: has the story on this tab's screen been
 *   this text, on this page, since it was last replaced as a whole?
 * @returns {{relation:'same'|'older'|'newer'|'untagged'|'both-changed'|'other-story'|'unreadable', preferred:'mine'|'theirs'|null, changedHere:boolean}}
 *   same: the two differ in the view only.
 *   newer: what the other tab saved names this tab's stored version among those it grew out of, and this tab has no
 *   changes of its own: loading it loses nothing, and that is the default.
 *   older: both carry the same tag, this tab's story has been that very text, the other does not name this tab's story
 *   in its past, and its counter is behind: keeping this tab's is the default.
 *   untagged: an older copy of the tool saved it. It records no versions, so it may hold changes of its own (or be this
 *   story with something taken out on purpose): nothing is preferred.
 *   both-changed, other-story, unreadable: nothing is preferred.
 */
export function judgeTabs({ mine, saved, other, hasBeen = () => false }) {
  const changedHere = saved?.d != null && mine.d !== saved.d;
  if (!other) return { relation: 'unreadable', preferred: null, changedHere };
  if (other.d === mine.d) return { relation: 'same', preferred: 'theirs', changedHere: false };
  const past = other.past ?? [];
  // no tag and no record of its own past: an older copy of the tool saved it
  if (other.id == null && past.length === 0) return { relation: 'untagged', preferred: null, changedHere };
  if (other.id != null && mine.id != null && other.id !== mine.id) return { relation: 'other-story', preferred: null, changedHere };
  // (a scenario that has never been in a file carries no tag, in either tab; its record of its past says as much as with one)
  // it names what this tab last stored among the versions it grew out of, and this tab has nothing more: it contains it
  if (saved?.d != null && past.includes(versionKey(saved)) && !changedHere) return { relation: 'newer', preferred: 'theirs', changedHere };
  // this tab's story has been that text, it does not name this tab's story in its past, and its counter is behind.
  // Only where both carry the same tag: counters of a scenario without a tag do not belong to one line of versions (an
  // older copy of the tool in between starts them afresh), and a text this tab has been can come back as a LATER
  // change: an object taken out again in another tab. (The random tester found that, seed 5442.)
  if (other.id != null && mine.id != null && hasBeen(other) && !past.includes(versionKey(mine)) && other.rev < (saved?.rev ?? mine.rev)) return { relation: 'older', preferred: 'mine', changedHere };
  return { relation: 'both-changed', preferred: null, changedHere };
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
/** What a tab held while another tab was ahead: its own kind, so that no number of other copies can push it out. */
export const KEEP_TAB = 50;

/**
 * What to do with a story, for the dated copy of `day`.
 * A dated copy is only ever replaced by a version that is KNOWN to contain it: one that this very page has seen the
 * story on screen grow out of (`hasBeen`). Tags and counters are not enough for that: an older copy of the tool, a
 * full storage or another tab can each leave two different stories with the same tag and a plausible counter.
 * @param {{stamp:{id:string|null,rev:number,d:string}, day:string, copies:{id:string, kind:string, day:string, stamp?:Object}[],
 *   hasBeen?:(d:string)=>boolean}} a hasBeen: has the story on screen been this text, on this page, since it was last
 *   replaced as a whole?
 * @returns {{action:'nothing'|'write'|'other'|'older', id:string}}
 *   older: the day's copy holds a LATER version of this story (it names this one in its past). It stays.
 *   nothing: a dated copy already holds this very story (a day gets a copy only if the story changed);
 *   write: store it as the day's copy: there is none yet, or the one there is a version this story grew out of;
 *   other: the day's copy holds something else (another story, or a version this page has never seen). It must not be
 *   lost: it is set aside as a copy of its own first.
 */
export function dayCopyVerdict({ stamp, day, copies, hasBeen = () => false }) {
  const id = `day:${day}`;
  if (!stamp?.d || !day) return { action: 'nothing', id };
  const days = copies.filter((c) => c.kind === 'day');
  if (days.some((c) => c.stamp?.d === stamp.d)) return { action: 'nothing', id };
  const there = days.find((c) => c.day === day);
  if (!there) return { action: 'write', id };
  // the day's copy names this very version in its own past: it is the LATER one, and stays
  if ((there.stamp?.past ?? []).includes(versionKey(stamp))) return { action: 'older', id };
  return { action: there.stamp?.d != null && hasBeen(there.stamp) ? 'write' : 'other', id };
}

/**
 * Which copies to keep and which to drop. Everything goes by the running number each copy was given when it was last
 * stored (`seq`), never by a date: the computer's clock can be wrong, and a copy made a moment ago must never be the
 * first to go.
 *   - dated copies: the `keepDays` most recently stored (one per day on which the story changed; someone who writes
 *     once a week keeps fourteen weeks);
 *   - "before ..." copies: the `keepBefore` most recently kept;
 *   - damaged texts: the `keepDamaged` most recently kept.
 * Copies with the same number (two tabs storing in the same instant) are kept or dropped together, kept if in doubt.
 * @param {{id:string, kind:'day'|'before'|'damaged', seq?:number}[]} copies
 * @returns {{keep:string[], drop:string[]}} ids
 */
export function planCopies(copies, { keepDays = KEEP_DAYS, keepBefore = KEEP_BEFORE, keepDamaged = KEEP_DAMAGED, keepTab = KEEP_TAB } = {}) {
  const keep = new Set();
  for (const [kind, n] of [['day', keepDays], ['before', keepBefore], ['damaged', keepDamaged], ['tab', keepTab]]) {
    const list = copies.filter((c) => c.kind === kind).sort((a, b) => (b.seq ?? 0) - (a.seq ?? 0));
    const last = list[Math.min(n, list.length) - 1];
    for (const c of list) if (last && (c.seq ?? 0) >= (last.seq ?? 0)) keep.add(c.id);
    // a copy that stands in for a text whose replacement is still under way is never let go, however many come after it
    for (const c of list) if (c.pin) keep.add(c.id);
  }
  return { keep: copies.filter((c) => keep.has(c.id)).map((c) => c.id), drop: copies.filter((c) => !keep.has(c.id)).map((c) => c.id) };
}

/**
 * Give every copy a running number: those that have one keep it; those from before copies were numbered are put in
 * the order they were kept, below all the numbered ones.
 * @param {{id:string, seq?:number, keptAt?:string, at?:string}[]} copies
 * @returns {Map<string, number>} id -> number
 */
export function numberCopies(copies) {
  const old = copies.filter((c) => !Number.isFinite(c.seq)).sort((a, b) => {
    const ka = a.keptAt ?? a.at ?? '', kb = b.keptAt ?? b.at ?? '';
    return ka < kb ? -1 : ka > kb ? 1 : a.id < b.id ? -1 : 1;
  });
  const out = new Map();
  old.forEach((c, i) => out.set(c.id, i + 1 - old.length)); // (zero and below: under every number ever given out)
  for (const c of copies) if (Number.isFinite(c.seq)) out.set(c.id, c.seq);
  return out;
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
  m = /^before (\d{4}-\d{2}-\d{2}) (\d{2})\.(\d{2})\.(\d{2})(?: \(\d+\))?\.solarsystem\.json$/.exec(rest);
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
