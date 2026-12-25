// The scenario file: the scenario kept in a real file the user chose, so that the scenario no longer depends on the
// browser's storage. The browser's storage stays as a second copy, exactly as before.
//
// HOW THIS IS BUILT (docs/BUILD-LOG.md, "The scenario file, round 3", has the reasons).
//
// Two hostile reviews went round an engine that asked of each of its states "may I write now?". The answer came from
// what the page remembered, and a page's memory can be wrong. So:
//
//   NO STATE PERMITS A WRITE. States only say what the label shows. A write to the scenario file can come out of ONE
//   function, run(), and run() begins by reading the file.
//
// The road, every time, with no shortcut (run, writeStory):
//   1. Gate: a file is linked, the browser allows it on this visit, saving is not held, this tab is not behind, and no
//      earlier write to this file may still land. Otherwise nothing is read or written.
//   2. Read the file now. A read that fails or is slow ends the run; it is never "empty", "new" or "may write".
//   3. Judge what was read (decideFile in storyRules.js): in step, a continuation, a first write into a file just
//      chosen, an answer to the very question that is on screen about exactly this text; anything else is a question.
//   4. Keep first: whatever is about to be replaced by something that is not its plain continuation is stored as a
//      copy and read back (and written into the folder, where one is granted). No confirmed copy: nothing is written.
//   5. Write so that it can be taken back: the text goes into the browser's temporary file; just before the swap the
//      real file is read once more, and if it is no longer what step 2 read, or time is up, the write is aborted.
//   6. Read back. Only a completed read sets what the page knows about the file.
//
// "Saved" is never set. It is worked out (isInStep, derive): the last completed read found exactly the scenario on
// screen, and no write of this page is under way or may still land.
//
// A write whose close() does not come back cannot be stopped (measured in Microsoft Edge 159). It is "in doubt", and
// while it is, no other write to that file is started: so it can never land over a newer text of this page's.
import {
  serializeScenario, validateScenario, applyScenario, onSave, saveNow, exportFileName, releaseDamaged, savingHeld, STORAGE_KEY, SCENARIO_VERSION,
  storyIdentity, setStoryIdentity, currentStamp, getFileBase, setFileBase, getFileTried, noteFileTried, startNewLineage, isExample, storyEpoch, hasBeen,
  behindOtherTab, storedText, noteOtherTabSaved, takeOverFromOtherTab, storedIdentity, holdFileBaseBack,
} from './scenario.js';
import { store } from './store.js';
import { migrateScenario } from './migrate.js';
import { fileAccess, remembered, copyStore, STORY_FILE_ON } from './fileAccess.js';
import {
  contentKey, contentKeyV1, fingerprint, fingerprintV1, newStoryId, storyOf, decideFile, judgeTabs, dayOf, dayCopyVerdict, planCopies, numberCopies,
  copiesFolderName, copyFileName, parseCopyFileName, failureKind,
} from './storyRules.js';

/** While only the view has moved (the clock, the camera), the file is rewritten at most this often. */
const VIEW_WRITE_GAP_MS = 60_000;
/** The copies in the folder are brought up to date at most this often (and when the page is put aside). */
const MIRROR_GAP_MS = 60_000;
/** While the tab is in view, the file is looked at again this often by itself. */
const LOOK_GAP_MS = 60_000;
/** A read or a write of the file that has not finished after this long is given up; and so long after the scenario
 *  changed, a file that is still not in step is reported as NOT saved. */
let LIMIT_MS = 20_000;
/** What makes the scenario on screen another scenario for the file (see the fingerprint in storyRules.js). */
const STORY_KEYS = ['objects', 'events', 'scenarioName', 'hiddenIds', 'toggles', 'factions'];

/**
 * @typedef {Object} StoryFileState   what the interface shows. All of it is worked out from the facts below (derive).
 * @property {boolean} supported   the browser can save straight to a file
 * @property {boolean} folders     it can also be given a folder
 * @property {string|null} fileName    the scenario file's name, or null when none is in use
 * @property {string|null} folderName  the granted folder that holds it (copies are written there too), or null
 * @property {'none'|'waiting'|'refused'|'held'|'checking'|'saving'|'saved'|'question'|'failed'} status
 *   none: no scenario file. waiting: a file is remembered; the browser wants the user's say-so before it is used on this
 *   visit. refused: the browser's question was answered no. held: saving is held by a message on screen, or another
 *   tab is ahead. checking: the file is being looked at for the first time. saving: the scenario has changed and the file
 *   is being brought in step. saved: the last completed read of the file found exactly the scenario on screen, and
 *   no write is under way or in doubt. question: the user must decide. failed: the file is NOT in step (fileProblem).
 * @property {'asking'|null} busy  asking: the browser's own permission question is up
 * @property {number|null} savedAt     when the file was last found to hold the scenario on screen (ms)
 * @property {{kind:string, message:string, text?:string, what?:string}|null} fileProblem   why the file is not in step
 * @property {{full:boolean, message:string}|null} browserProblem  the browser's own storage refused the last save
 * @property {Object|null} question    { id, kind, relation, preferred, browserMayReplace, standIn, file, browser }
 *   kind: 'versions' | 'unreadable' | 'partial' | 'missing' | 'empty' | 'newer'
 * @property {boolean} behind          another tab has saved another story: this page saves nothing
 * @property {{relation:string, preferred:'mine'|'theirs'|null, changedHere:boolean, kept:boolean|null}|null} tabs
 *   how this tab and the other one stand (judgeTabs), and whether what this tab holds is safely kept as a copy
 * @property {boolean} copies          dated copies can be kept in this browser (IndexedDB works)
 * @property {boolean} ready           the remembered file has been looked for
 * @property {boolean} thisStory       the remembered file is, as far as is on record, the file of the scenario on screen
 * @property {'browser'|'folder'|'both'|null} keptIn  where the last text that was about to be replaced was kept
 */
const fresh = () => ({
  supported: false, folders: false, fileName: null, folderName: null, status: 'none', busy: null, savedAt: null,
  fileProblem: null, browserProblem: null, question: null, behind: false, tabs: null, copies: false, ready: false,
  thisStory: true, keptIn: null,
});
let state = fresh();
const listeners = new Set();
/** The scenario file's state, for the interface. */
export const storyFile = {
  // (how two tabs stand is said for what the storage holds at THIS moment: see tabsStandNow)
  get: () => { tabsStandNow(); return state; },
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};

// ---------------------------------------------------------------------------------------------- the facts

/** The scenario file in use: { handle, name, fresh } (fresh: just chosen in the Save dialog, nothing written yet). */
let link = null;
/** The tag of the scenario the remembered file belongs to (kept with the handle), or null when not on record. */
let linkStory = null;
let folderHandle = null;
/** May the file be used on this visit? 'no' (not asked yet) | 'yes' | 'refused' */
let allowed = 'no';
let asking = false;
/** What the last COMPLETED read of the file found: { kind, text, stamp, partial, modified, at }. Nothing else says what the file holds. */
let fact = null;
/**
 * True from the moment a reading under way shows that the file's date or size is not what the last completed read
 * found, until a read has completed: something has changed, and "saved" is not said meanwhile. (Date and size are used
 * for this only: to doubt. They never stand in for reading and judging.)
 */
let suspect = false;
/** A write of this page's that is under way. */
let writing = null;
/** Writes that were given up but have not come back: any of them may still land. */
let doubt = [];
/** The question on screen, if any. */
let question = null;
let qSeq = 0;
/** Why the last run ended without the file in step: { kind, message, ... }. */
let trouble = null;
const STUCK = Object.freeze({ kind: 'stuck', message: '' });
/** Since when the file has not been in step with the scenario on screen (ms), or null. */
let offSince = null;
let limitTimer = null;
let savedAt = null;
let keptIn = null;
let ready = false;
let browserProblem = null;
/** How this tab and another one stand, when this tab is behind. */
let tabs = null;
let tabCopyOf = null;
const tabId = newStoryId();
/**
 * Versions the scenario on screen is known to have grown out of, besides the recorded ones: each one this page has saved
 * to the browser since the file was last known to be in step. Any of them may be what the file holds.
 */
let trail = [];
let lastWriteAt = 0;
let viewTimer = null;
let lookTimer = null;
/** After a read that failed, the file is read again by itself: how often already, and the timer. */
let rereads = 0;
let rereadTimer = null;
/** A label: the next write keeps what the file holds as a copy first (he went back to an earlier copy of this scenario). */
let keepNext = null;
/** One file operation at a time. */
let chain = Promise.resolve();
const serial = (job) => { const p = chain.then(job, job); chain = p.catch(() => {}); return p; };

/** A promise that gives up after LIMIT_MS with a TimeoutError (the work itself is not stopped by this). */
function limited(promise) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('It did not finish in time.'), { name: 'TimeoutError' })), LIMIT_MS); timer.unref?.(); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** Time for measuring how long something has lasted: it never jumps, whatever is done to the computer's clock. */
const tick = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());
let memo = { key: null, d: null };
/** The fingerprint of the scenario on screen right now (worked out again only when the scenario has changed). */
function screenD() {
  const s = store.get();
  if (!memo.key || STORY_KEYS.some((k) => memo.key[k] !== s[k])) memo = { key: Object.fromEntries(STORY_KEYS.map((k) => [k, s[k]])), d: currentStamp().d };
  return memo.d;
}
const doubtHere = () => !!link && doubt.some((t) => t.link === link);

/** Does the file, as far as the last completed read knows, hold exactly the scenario on screen, with nothing under way? */
function isInStep() {
  if (!link || allowed !== 'yes' || !fact || fact.kind !== 'scenario' || suspect || writing || doubtHere() || lookOverdue()) return false;
  const me = storyIdentity();
  if (fact.stamp.id != null && me.id != null && fact.stamp.id !== me.id) return false;
  return fact.stamp.d === screenD();
}

/**
 * When a look at the file was asked for (he came back to the tab, a minute has passed, something changed) and has not
 * been made yet. A look waits its turn behind whatever is under way; when that is something slow (a store for copies
 * that does not answer), "saved" must not stand meanwhile on the strength of the look before. After two seconds the
 * label says "checking…" until the file has been read. (The random tester's seed 4011004.)
 */
let lookDue = null, lookDueTimer = null;
const LOOK_GRACE_MS = 2000;
const lookOverdue = () => lookDue != null && tick() - lookDue >= LOOK_GRACE_MS;
function lookAskedFor() {
  if (lookDue != null) return;
  lookDue = tick();
  lookDueTimer = setTimeout(() => { lookDueTimer = null; refresh(); }, LOOK_GRACE_MS + 5);
  lookDueTimer.unref?.();
}
function lookMade() {
  if (lookDue == null) return;
  lookDue = null;
  if (lookDueTimer) { clearTimeout(lookDueTimer); lookDueTimer = null; }
}
/** How long an answer to a question may wait for its turn and still be acted on (see answerQuestion). */
const ANSWER_WAIT_MS = 3000;
/** Is the remembered file, as far as is on record, the file of the scenario on screen? (Decides the label's words only.) */
function belongs() {
  if (!link) return true;
  if (allowed === 'yes' && fact) return true;
  // (a scenario that carries the tag the file was last known by is that file's scenario, whatever else is on record:
  // his own scenario brought back from an earlier copy, say)
  const me = storyIdentity();
  if (linkStory != null && me.id != null && !isStandIn()) return linkStory === me.id;
  const base = getFileBase();
  if (!base) return false;
  return linkStory == null || base.id == null || linkStory === base.id;
}

/** Everything the interface shows, worked out from the facts. */
function derive() {
  const usable = !!link && allowed === 'yes';
  const inStep = usable && isInStep();
  if (inStep || !usable) offSince = null; else if (offSince == null) offSince = tick();
  let status = 'none', fileProblem = null;
  if (!link) status = 'none';
  else if (allowed === 'refused') status = 'refused';
  else if (allowed !== 'yes') status = 'waiting';
  else if (savingHeld() || behindOtherTab()) status = 'held';
  else if (question) status = 'question';
  else if (inStep) status = 'saved';
  else if (trouble) { status = 'failed'; fileProblem = trouble; }
  else if (tick() - offSince < LIMIT_MS) {
    status = fact && !lookOverdue() ? 'saving' : 'checking';
    if (!limitTimer) { limitTimer = setTimeout(() => { limitTimer = null; refresh(); }, offSince + LIMIT_MS - tick() + 5); limitTimer.unref?.(); }
  } else { status = 'failed'; fileProblem = STUCK; }
  return {
    fileName: link?.name ?? null, folderName: folderHandle ? fileAccess.name(folderHandle) : null, status, fileProblem,
    busy: asking ? 'asking' : null, savedAt, question, browserProblem, behind: behindOtherTab(), tabs, ready, thisStory: belongs(), keptIn,
  };
}
/** Work the state out again and tell the interface if anything it shows has changed. */
function refresh(extra = null) {
  const next = { ...state, ...(extra ?? {}), ...derive() };
  let changed = false;
  for (const k of Object.keys(next)) if (next[k] !== state[k]) { changed = true; break; }
  if (!changed) return;
  state = next;
  for (const fn of [...listeners]) { try { fn(state); } catch { /* one listener must not stop the others */ } }
}

// ---------------------------------------------------------------------------------------------- reading a scenario

/** The scenario in a text: { ok, stamp, scenario, errors, doc } (ok false: not a scenario this tool can read). */
export function readStory(text) {
  let doc;
  try { doc = JSON.parse(text); } catch (err) { return { ok: false, stamp: null, errors: [`Not a scenario file: ${err.message}`] }; }
  let res;
  try { res = validateScenario(doc); } catch (err) { return { ok: false, stamp: null, errors: [err.message] }; }
  if (!res.ok) return { ok: false, stamp: null, errors: res.errors };
  // (d1: the fingerprint as the first builds of the scenario file made it, so that a version they recorded is still known)
  return { ok: true, stamp: { ...storyOf(doc), d: fingerprint(contentKey(res.scenario)), d1: fingerprintV1(contentKeyV1(res.scenario)), past: res.scenario.story?.past ?? [] }, scenario: res.scenario, errors: res.errors, notShown: res.notShown ?? [], doc };
}
/**
 * What a text read from the file is (see FileFound in storyRules.js): a scenario, an empty file, a file from a newer
 * version of this tool, or something else.
 */
function understand(got) {
  const base = { text: got.text, modified: got.modified ?? null, size: got.size ?? null };
  if (got.text.trim() === '') return { ...base, kind: 'empty' };
  let doc = null;
  try { doc = JSON.parse(got.text); } catch { /* not JSON */ }
  if (doc && typeof doc === 'object' && Number(doc.version) > SCENARIO_VERSION) return { ...base, kind: 'newer' };
  const read = readStory(got.text);
  if (!read.ok) return { ...base, kind: 'other', errors: read.errors };
  return { ...base, kind: 'scenario', stamp: read.stamp, partial: read.errors.length > 0, read };
}
/** Name, counts and save time of a document, for showing to the user. */
function summaryOf(doc) {
  return {
    name: String(doc?.name ?? ''), objects: Array.isArray(doc?.objects) ? doc.objects.length : 0,
    events: Array.isArray(doc?.events) ? doc.events.length : 0, savedAt: typeof doc?.savedAt === 'string' ? doc.savedAt : null,
  };
}
const pretty = (doc) => JSON.stringify(doc, null, 2);
/** The scenario on screen as a document with its tag and counter, and its stamp. */
function present() {
  const stamp = currentStamp();
  const doc = serializeScenario();
  return { doc, stamp, text: pretty(doc) };
}
/** Is what is on screen the tool's own example, unchanged (and so not the user's work)? */
const isStandIn = () => isExample();
/** Is what is on screen KNOWN to be the tool's untouched example, so that it needs no keeping? (Strictly: by its mark.) */
const nothingOfHis = () => isExample({ strict: true });
/** Was this document saved before a correction this version of the tool makes (so that writing it back changes it)? */
/**
 * Has the user been given exactly this text as a file? (`downloaded` is the text he saved.) A text of the scenario on
 * screen carries the moment it was made, so two texts of the same scenario count as the same.
 */
function hasAsFile(downloaded, text) {
  if (downloaded == null || text == null) return false;
  if (downloaded === text) return true;
  const a = readStory(downloaded), b = readStory(text);
  return a.ok && b.ok && a.errors.length === 0 && b.errors.length === 0 && a.stamp.d === b.stamp.d && (a.stamp.id ?? null) === (b.stamp.id ?? null);
}
const olderEdition = (doc, mine) => Number(doc?.ephemeris ?? 1) < Number(mine?.ephemeris ?? 1) || Number(doc?.upgrade ?? 1) < Number(mine?.upgrade ?? 1);
const RECORD = ' (a record: opened here, its trips are worked out again and it gives the new dates)';

// ---------------------------------------------------------------------------------------------- copies

/** What is known of each copy kept in the browser (everything but its text). */
let copyIndex = [];
let mirrorTimer = null;
/** id -> what was written into the folder during this visit. */
const mirrored = new Map();
let copySeq = 0;

const metaOf = (rec) => ({
  id: rec.id, kind: rec.kind, day: rec.day, at: rec.at, keptAt: rec.keptAt ?? rec.at, seq: rec.seq, rawSeq: rec.seq ?? null, pin: rec.pin ?? null, label: rec.label ?? '', name: rec.name, objects: rec.objects,
  events: rec.events, stamp: rec.stamp ?? null,
});

function makeRecord(kind, id, text, at, label) {
  const read = readStory(text);
  const s = read.ok ? summaryOf(read.doc) : { name: '', objects: 0, events: 0 };
  const now = new Date().toISOString();
  return { id, kind, day: dayOf(at), at: new Date(at).toISOString(), keptAt: now, label, name: s.name, objects: s.objects, events: s.events, stamp: read.stamp, text };
}

/** Bring the list of copies in step with the store (another tab may have added or dropped some), cheaply. */
async function syncCopyIndex() {
  const ids = await copyStore.ids?.();
  if (!ids) return;
  const there = new Set(ids);
  copyIndex = copyIndex.filter((c) => there.has(c.id));
  const known = new Set(copyIndex.map((c) => c.id));
  for (const id of ids) {
    if (known.has(id)) continue;
    const rec = await copyStore.one(id);
    if (rec) copyIndex.push(metaOf(rec));
  }
  const numbers = numberCopies(copyIndex);
  for (const c of copyIndex) c.seq = numbers.get(c.id);
}

/**
 * Store a copy and CHECK it: the record is read back and its text compared. It gets the next running number; older
 * copies are let go by that number only (planCopies), so the one just kept is never among them, whatever the clock says.
 * @returns {Promise<boolean>} true only when the copy is in the store, whole
 */
async function putChecked(rec, { onlyIfSeq } = {}) {
  await syncCopyIndex();
  const floor = copyIndex.reduce((m, c) => Math.max(m, c.seq ?? 0), 0);
  rec.seq = (await copyStore.nextNumber?.(floor)) ?? floor + 1;
  // (onlyIfSeq: the copy with this id must still be the one that was judged, or absent if none was: another tab may
  // have put a newer one there meanwhile, and that is never written over unseen)
  if (onlyIfSeq !== undefined && copyStore.putIfSeq) { if ((await copyStore.putIfSeq(rec, onlyIfSeq)) !== true) return false; }
  else if (!(await copyStore.put(rec))) return false;
  const back = await copyStore.one(rec.id);
  if (!back || back.text !== rec.text) return false;
  copyIndex = [...copyIndex.filter((c) => c.id !== rec.id), metaOf(rec)];
  if (planCopies(copyIndex).drop.some((id) => id !== rec.id)) {
    // Something is over the limit. Another tab may have stored or renewed copies since this list was made: the list is
    // read afresh from the store, and each copy is deleted only if it still carries the number it was judged by.
    const all = await copyStore.all();
    if (all.some((c) => c.id === rec.id)) {
      copyIndex = all.map(metaOf);
      const numbers = numberCopies(copyIndex);
      for (const c of copyIndex) c.seq = numbers.get(c.id);
      for (const id of planCopies(copyIndex).drop) {
        if (id === rec.id) continue;
        const c = copyIndex.find((x) => x.id === id);
        const raw = all.find((x) => x.id === id);
        if (copyStore.dropIfSeq) await copyStore.dropIfSeq(id, raw?.seq); else await copyStore.del(id);
        mirrored.delete(id);
        copyIndex = copyIndex.filter((x) => x !== c);
      }
    }
  }
  scheduleMirror();
  return true;
}

/**
 * Keep a text as a copy of its own, outside the daily ones (before going back, before a file's version is used, …),
 * and check that it is kept. A scenario that is already among these copies is not stored twice: its copy is renewed, so
 * that it counts as kept now.
 * @returns {Promise<boolean>} true only when the text is safely among the copies
 */
export async function keepBefore(text, label, kind = 'before', { keepLabel = false, pin = false, unpin = false } = {}) {
  const now = new Date();
  const d = readStory(text).stamp?.d ?? null;
  let twin = null;
  if (d) twin = copyIndex.find((c) => c.kind === kind && c.stamp?.d === d && !c.id.startsWith('tab:')) ?? null;
  else twin = (await copyStore.all()).find((c) => c.kind === kind && c.text === text) ?? null;
  // (keepLabel: the scenario is already among the copies under a label that says more, such as why he set it aside)
  const rec = makeRecord(kind, twin?.id ?? `${kind}:${now.toISOString()}:${(copySeq++).toString(36)}:${tabId.slice(0, 4)}`, text, now, keepLabel && twin?.label ? twin.label : label);
  // (pin: this copy stands in for what a write is about to replace. Until that write has come back it is not let go.)
  // (two reasons to pin, each let go by its own event: a write of this page's that is under way; the browser's storage
  // refusing saves. The second is marked as such, so that the end of a write does not let it go.)
  if (pin === 'storage') rec.pin = `storage:${tabId}`;
  else if (pin) { rec.pin = tabId; pinned.add(rec.id); }
  // (a copy that is pinned stays pinned when the same scenario is kept again for another reason: only its owner lets it go)
  else if (!unpin && twin?.pin) rec.pin = twin.pin;
  return putChecked(rec);
}
/** Copies this page has pinned while a write of its own was under way. */
const pinned = new Set();
/** The write has come back (landed or not): the copies that stood in for what it replaced count like any others again. */
function unpinCopies() {
  if (!pinned.size) return;
  const ids = [...pinned];
  pinned.clear();
  queueCopy(async () => {
    for (const id of ids) {
      const rec = await copyStore.one(id);
      if (!rec || rec.pin !== tabId) continue;
      delete rec.pin;
      if (copyStore.putIfSeq) await copyStore.putIfSeq(rec, rec.seq ?? null); else await copyStore.put(rec);
      const m = copyIndex.find((c) => c.id === id);
      if (m) m.pin = null;
    }
  });
}

/** The same text as a dated file in the folder beside the scenario file, read back. A name already there is never written over. */
async function keepInFolder(text, kind) {
  const sub = await limited(fileAccess.dirIn(folderHandle, copiesFolderName(link.name), true));
  const names = new Set(await limited(fileAccess.list(sub)));
  const first = copyFileName(link.name, { kind, keptAt: new Date().toISOString() });
  let name = first;
  for (let i = 2; names.has(name); i++) name = first.replace(/(\.solarsystem\.json|\.txt)$/, ` (${i})$1`);
  const fh = await fileAccess.fileIn(sub, name, true);
  await limited(fileAccess.write(fh, text));
  return (await limited(fileAccess.read(fh))).text === text;
}

/**
 * Keep what the scenario file holds, because it is about to be replaced by something that is not its plain
 * continuation: in the browser's copies (checked) and, where the folder is granted, as a dated file there (checked).
 * One confirmed copy is enough to go on; `where` says which.
 * @returns {Promise<{ok:boolean, where:'browser'|'folder'|'both'|null}>}
 */
async function keepReplaced(text, label, kind = 'before', opts = {}) {
  const inBrowser = await keepBefore(text, label, kind, opts).catch(() => false);
  const inFolder = folderHandle && link ? await keepInFolder(text, kind).catch(() => false) : false;
  keptIn = inBrowser && inFolder ? 'both' : inBrowser ? 'browser' : inFolder ? 'folder' : null;
  return { ok: inBrowser || inFolder, where: keptIn };
}

/**
 * The scenario on screen is about to be replaced as a whole: keep it as a copy first, checked.
 * @returns {Promise<{kept:boolean, text:string}>} kept false: no copy could be made (the caller must not go on unless
 *   the user has the text some other way). The tool's own example needs no keeping and counts as kept.
 */
export async function keepPresentStory(label) {
  const { text } = present();
  if (nothingOfHis() || savingHeld()) return { kept: true, text }; // what is on screen is not the user's work, or not yet the scenario
  return { kept: await keepBefore(text, label).catch(() => false), text };
}

/**
 * The scenario on screen is about to be replaced as a whole, and the caller will replace it THE MOMENT this resolves
 * (with nothing awaited in between). A copy store can be slow, and he can go on typing while it answers: so the scenario
 * is kept again until what is kept is exactly what is on screen.
 * @param {string} label
 * @param {{downloaded?:string|null}} [o] a text the user has been given as a file: if it is the scenario on screen, no copy is needed
 * @returns {Promise<{kept:boolean, text:string}>} kept false: no copy could be made of the scenario as it is now
 */
export async function keepPresentForReplacing(label, { downloaded = null } = {}) {
  let last = present().text;
  for (let i = 0; i < 8; i++) {
    const now = present();
    if (hasAsFile(downloaded, now.text)) return { kept: true, text: now.text };
    const res = await keepPresentStory(label);
    last = res.text;
    if (!res.kept) return res;
    if (nothingOfHis() || savingHeld() || readStory(res.text).stamp?.d === currentStamp().d) return res;
  }
  return { kept: false, text: last };
}

/**
 * The scenario as it is now, for the dated copy of today (see dayCopyVerdict). Another tab may store today's copy in the
 * same moment: the copy is put in place only of the one that was judged, and if that has changed meanwhile the whole
 * is judged again (a few times), so that this scenario is not left without a copy.
 */
async function noteDayCopy(doc, stamp, when = new Date()) {
  if (!stamp?.d) return;
  const day = dayOf(when);
  for (let attempt = 0; attempt < 4; attempt++) {
    await syncCopyIndex();
    // Today's copy as the store holds it NOW: another tab may have put its own there since this page last looked, and
    // what this page remembers of it would then be judged in its place.
    const today = await copyStore.one(`day:${day}`);
    copyIndex = copyIndex.filter((c) => c.id !== `day:${day}`);
    if (today) copyIndex.push(metaOf(today));
    const { action, id } = dayCopyVerdict({ stamp, day, copies: copyIndex, hasBeen });
    if (action === 'nothing') return;
    if (action === 'older') { await keepBefore(pretty(doc), 'An earlier version, kept beside the later one of that day').catch(() => false); return; }
    const there = copyIndex.find((c) => c.id === id) ?? null;
    if (action === 'other') {
      // the day's copy is another scenario, or a version this page has never seen the scenario be: it is set aside (checked)
      // before this one takes the day
      const old = await copyStore.one(id);
      if (!old) continue; // (gone, or not readable just now: judged again)
      const twin = copyIndex.find((c) => c.kind === 'before' && c.stamp?.d && c.stamp.d === old.stamp?.d);
      if (!(await keepBefore(old.text, twin?.label || `“${old.name || 'Another scenario'}”, which was the scenario here earlier that day`))) {
        // it cannot be set aside (the store refuses): today's copy stays as it is, and this scenario is kept beside it if at all possible
        await keepBefore(pretty(doc), 'The scenario as it was, kept beside the copy of that day').catch(() => false);
        return;
      }
      if (await putChecked(makeRecord('day', id, pretty(doc), when, ''), { onlyIfSeq: old.seq ?? null })) return;
      continue;
    }
    if (await putChecked(makeRecord('day', id, pretty(doc), when, ''), { onlyIfSeq: there ? (there.rawSeq ?? null) : null })) return;
  }
}
let copying = Promise.resolve();
/** Copies are made one after another, in the order of the saves. */
const queueCopy = (job) => { copying = copying.then(job).catch(() => {}); return copying; };
const queueDayCopy = (doc, stamp) => queueCopy(() => noteDayCopy(doc, stamp));

function scheduleMirror() {
  if (!folderHandle || mirrorTimer) return;
  mirrorTimer = setTimeout(() => { mirrorTimer = null; serial(mirrorCopies); }, MIRROR_GAP_MS);
  mirrorTimer.unref?.(); // (Node, in the unit tests: a waiting timer must not keep the test alive)
}

/** Write the copies kept in the browser into the sub-folder beside the scenario file, and drop dated files past the limit. */
async function mirrorCopies() {
  if (!folderHandle || !link || allowed !== 'yes' || !isInStep()) return;
  try {
    const sub = await limited(fileAccess.dirIn(folderHandle, copiesFolderName(link.name), true));
    const all = await copyStore.all();
    const present_ = new Set(await limited(fileAccess.list(sub)));
    for (const rec of all) {
      if (rec.id.startsWith('tab:')) continue;
      const name = copyFileName(link.name, rec);
      const mark = rec.stamp?.d ?? rec.keptAt ?? rec.at;
      if (mirrored.get(rec.id) === mark && present_.has(name)) continue;
      // a copy that is already there under this name and is not today's is left alone: it may have come from another computer
      if (present_.has(name) && !(rec.kind === 'day' && rec.day === dayOf(new Date()))) { mirrored.set(rec.id, mark); continue; }
      const fh = await fileAccess.fileIn(sub, name, true);
      await limited(fileAccess.write(fh, rec.text));
      mirrored.set(rec.id, mark);
      present_.add(name);
    }
    // only dated copies of this scenario, written under this tool's own naming, are ever removed; the days go by their date
    // here (files from another computer carry no number), and only past the limit
    const days = [...present_].map((name) => ({ name, parsed: parseCopyFileName(link.name, name) })).filter((f) => f.parsed?.kind === 'day');
    days.sort((a, b) => (a.parsed.day < b.parsed.day ? -1 : 1));
    const { drop } = planCopies(days.map((f, i) => ({ id: f.name, kind: 'day', seq: i + 1 })));
    for (const name of drop) await fileAccess.remove(sub, name);
  } catch { /* the copies stay in the browser; the scenario file's own failures are reported by the write itself */ }
}

/**
 * Every earlier copy there is: those kept in the browser (most recently kept first, by their running number) and,
 * when a folder is granted, the files beside the scenario file that are not in the browser (they may come from another
 * computer), put in by their date.
 */
export async function listCopies() {
  await copying;
  await syncCopyIndex();
  const when = (c) => (c.kind === 'day' ? `${c.day}T23:59:59.999Z` : new Date(c.keptAt ?? c.at).toISOString());
  const out = copyIndex.map((c) => ({ ...c, where: 'browser' })).sort((a, b) => (b.seq ?? 0) - (a.seq ?? 0));
  if (folderHandle && link && allowed === 'yes') {
    try {
      const sub = await limited(fileAccess.dirIn(folderHandle, copiesFolderName(link.name), false));
      const extra = [];
      for (const name of sub ? await limited(fileAccess.list(sub)) : []) {
        const p = parseCopyFileName(link.name, name);
        if (!p) continue;
        const id = p.kind === 'day' ? `day:${p.day}` : `folder:${name}`;
        const twin = p.kind === 'day' ? out.find((c) => c.id === id) : out.find((c) => c.kind === 'before' && copyFileName(link.name, c) === name);
        if (twin) { twin.where = 'both'; twin.file = name; continue; }
        let s = { name: '', objects: 0, events: 0 };
        try { const got = await limited(fileAccess.read(await fileAccess.fileIn(sub, name))); s = summaryOf(JSON.parse(got.text)); } catch { continue; }
        extra.push({ id, kind: p.kind, day: p.day, at: p.at ?? `${p.day}T23:59:59`, keptAt: p.at ?? `${p.day}T23:59:59`, label: '', ...s, where: 'folder', file: name });
      }
      for (const e of extra.sort((a, b) => (when(a) < when(b) ? 1 : -1))) {
        const i = out.findIndex((c) => when(c) < when(e));
        if (i < 0) out.push(e); else out.splice(i, 0, e);
      }
    } catch { /* the folder cannot be read just now: the browser's copies are listed */ }
  }
  return out;
}

/** The text of one copy from listCopies(), or null when it cannot be read any more. */
export async function copyText(entry) {
  if (entry.where !== 'folder') {
    const rec = await copyStore.one(entry.id);
    if (rec) return rec.text;
  }
  if (entry.file && folderHandle && link) {
    try {
      const sub = await limited(fileAccess.dirIn(folderHandle, copiesFolderName(link.name), false));
      return (await limited(fileAccess.read(await fileAccess.fileIn(sub, entry.file)))).text;
    } catch { return null; }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------- the one road to the file

/** Put a question to the user (or keep the one that is up, if nothing about it has changed). */
function putQuestion(ask, found, mine) {
  const read = found.kind === 'scenario' ? found.read : null;
  const text = found.kind === 'missing' ? null : found.text;
  const same = question && question.kind === ask.kind && question.relation === ask.relation && question.preferred === ask.preferred
    && question.browserMayReplace === ask.browserMayReplace && (question.file?.text ?? null) === text && question.browser.rev === mine.stamp.rev
    && question.browser.name === mine.doc.name;
  trouble = null;
  if (same) return;
  question = {
    id: ++qSeq, kind: ask.kind, relation: ask.relation, preferred: ask.preferred, browserMayReplace: ask.browserMayReplace, standIn: isStandIn(),
    file: text == null ? null : {
      text, modified: found.modified, readable: !!read, skipped: read ? read.errors : [], notShown: read?.notShown ?? [], rev: read?.stamp.rev ?? null, tagged: !!read?.stamp.id,
      ...summaryOf(read?.doc ?? null),
    },
    browser: { ...summaryOf(mine.doc), rev: mine.stamp.rev, tagged: !!mine.stamp.id, d: mine.stamp.d },
  };
}
/**
 * The scenario on screen has changed while a question is up. A default was worked out for the scenario as it was: "this
 * browser has no changes of its own" is no longer so. Nothing is highlighted from now on (and the question counts as
 * a new one, so a dialog still showing the old one answers nothing).
 */
function requalifyQuestion() {
  const q = question;
  if (!q || !q.preferred) return;
  if (q.browser.d === screenD() && (!q.standIn || isStandIn())) return;
  question = { ...q, id: ++qSeq, preferred: null, relation: q.relation === 'file-later' ? 'both-changed' : q.relation };
}

/**
 * Read a file that may be the scenario file itself, reached by another handle (picked again in a dialog). If it is, the
 * reading counts like any other look at the scenario file: doubt as soon as its date or size differ, and what it holds
 * is the fact from then on.
 */
async function readAny(handle) {
  const same = !!link && (handle === link.handle || !!(await fileAccess.sameFile?.(handle, link.handle)));
  let got;
  try { got = await limited(fileAccess.read(handle, same ? { onMeta: doubtIfChanged } : {})); } catch (err) {
    // the scenario file itself could not be read: that it still holds the scenario is not known any more
    if (same && link) { if (failureKind(err) === 'missing') fact = { kind: 'missing', text: null, modified: null, at: Date.now() }; else suspect = true; refresh(); if (allowed === 'yes') wantRun(); }
    throw err;
  }
  if (same && link) noteLooked(got);
  return got;
}
/** A completed read of the scenario file, made outside the road: it is what the file holds now. */
function noteLooked(got) {
  fact = { ...understand(got), at: Date.now() }; suspect = false;
  refresh();
  if (allowed === 'yes' && !isInStep()) wantRun();
}
/** Told the file's date and size while a reading is under way: if they are not as last found, the file has changed. */
function doubtIfChanged(meta) {
  if (!fact || suspect) return;
  if (fact.modified !== meta.modified || (fact.size != null && fact.size !== meta.size)) { suspect = true; refresh(); }
}

/** A scenario without a tag gets one: the file's, when it is going into a file that has one (the same scenario going on). */
function tagged(fileId = null) {
  const me = storyIdentity();
  if (me.id != null) return;
  const id = fileId ?? newStoryId();
  setStoryIdentity({ ...me, id });
  retagCopies(null, id, [me.d, currentStamp().d]);
}
/** Dated copies of this very scenario, made under its earlier tag (or before it had one), are the same story: say so. */
function retagCopies(from, to, fingerprints = null) {
  queueCopy(async () => {
    for (const c of copyIndex.filter((x) => x.kind === 'day' && x.stamp && (x.stamp.id ?? null) === from && (fingerprints ? fingerprints.includes(x.stamp.d) : hasBeen(x.stamp)))) {
      const rec = await copyStore.one(c.id);
      if (rec && (await copyStore.put({ ...rec, stamp: { ...rec.stamp, id: to } }))) c.stamp = { ...c.stamp, id: to };
    }
  });
}
function rememberLinkStory() {
  const id = storyIdentity().id ?? null;
  if (id === linkStory) return;
  linkStory = id;
  remembered.set('fileStory', id);
}

/**
 * Begin one write. The text goes into the browser's temporary file; `expect` is asked just before the swap, and the
 * write is aborted unless it says yes. `landed`: true (the swap was made), false (it failed or was aborted before the
 * swap: the file is untouched), null (it failed during the swap: only a read can tell).
 */
function startWrite(target, text, expect) {
  const t = { link: target, text, givenUp: false, closing: false, landed: null, error: null, stream: null };
  t.done = (async () => {
    if (!fileAccess.openWrite) { t.closing = true; await fileAccess.write(target.handle, text); return; }
    const w = await fileAccess.openWrite(target.handle);
    t.stream = w;
    try {
      if (t.givenUp) throw Object.assign(new Error('Given up.'), { name: 'TimeoutError' });
      await w.write(text);
      if (t.givenUp) throw Object.assign(new Error('Given up.'), { name: 'TimeoutError' });
      if (expect && !(await expect())) throw Object.assign(new Error('The file changed while it was being written.'), { name: 'ChangedError' });
      if (t.givenUp) throw Object.assign(new Error('Given up.'), { name: 'TimeoutError' });
    } catch (err) { try { await w.abort(); } catch { /* nothing to take back */ } throw err; }
    t.closing = true;
    await w.close();
  })().then(() => { t.landed = true; }, (err) => { t.error = err; t.landed = t.closing ? null : false; });
  return t;
}

/**
 * THE ROAD. Every write to the scenario file comes out of this function, and it begins by reading the file.
 * @param {{answer?:{choice:'file'|'browser'}, view?:boolean, downloaded?:string|null, choosing?:boolean}} [intent]
 *   answer: the user's answer to the question that is on screen at this moment; view: only the view has moved and it is
 *   time to write it; downloaded: a text the user has been given as a file (a copy of exactly that text may be skipped);
 *   choosing: called from "Save to a file…", which reports a file that holds something instead of asking here
 * @returns {Promise<Object>} { ok:true, wrote?|instep?|report? } or { ok:false, gate?|unread?|asked?|changed?|noCopy?|stuck?|occupied? }
 */
async function run(intent = {}) {
  if (!link || allowed !== 'yes') { lookMade(); return { ok: false, gate: 'not-open' }; }
  if (savingHeld() || behindOtherTab()) { lookMade(); refresh(); return { ok: false, gate: 'stopped' }; }
  if (doubtHere()) { lookMade(); trouble = STUCK; refresh(); return { ok: false, gate: 'doubt', stuck: true }; }
  const target = link;
  const answering = !!intent.answer;
  refresh();
  try {
    for (let round = 0; round < 5; round++) {
      // ---- read the file NOW. A read that fails or is slow is never "nothing there".
      let found;
      const reading = fileAccess.read(target.handle, { onMeta: doubtIfChanged });
      lookMade(); // (the look is under way: from here what the reading finds, or that it fails, decides)
      try {
        const got = await limited(reading);
        // A look that finds the file letter for letter as the last look found it, with the same scenario on screen and
        // nothing asked of it: the last judgement stands, and the text need not be taken apart again. (The file HAS
        // been read; only the working out is saved. Once a minute, for hours, this is nearly every look.)
        if (settled && !intent.answer && !intent.view && !target.fresh && link === target && fact && fact.kind !== 'missing' && got.text === fact.text
          && settled.text === got.text && settled.d === screenD() && settled.id === storyIdentity().id && settled.question === question && !trouble && !suspect) {
          fact = { ...fact, at: Date.now() };
          return settled.result;
        }
        found = understand(got);
      } catch (err) {
        // (given up on, but not forgotten: when it does come back, what it found is what the file holds then)
        if (err?.name === 'TimeoutError') {
          const stillThatFile = async () => !!link && (link === target || !!(await fileAccess.sameFile?.(target.handle, link.handle)));
          reading.then(async (got) => { if (await stillThatFile()) noteLooked(got); }, async (late) => {
            if (failureKind(late) === 'missing' && await stillThatFile()) { fact = { kind: 'missing', text: null, modified: null, at: Date.now() }; suspect = false; refresh(); wantRun(); }
          });
        }
        if (failureKind(err) === 'missing') found = { kind: 'missing', text: null, modified: null };
        else {
          // The file could not be read: whether it still holds the scenario is not known any more, and "saved" is not said
          // until a read has succeeded. It is tried again by itself a few times (a sync tool may have had it for a moment).
          suspect = true;
          if (!question) trouble = { kind: failureKind(err), message: String(err?.message ?? err ?? ''), reading: true };
          if (rereads < 3 && !rereadTimer) { rereadTimer = setTimeout(() => { rereadTimer = null; wantRun(); }, [3000, 15_000, 60_000][rereads++]); rereadTimer.unref?.(); }
          return { ok: false, unread: true, message: String(err?.message ?? err ?? '') };
        }
      }
      if (link !== target) return { ok: false, gate: 'not-open' };
      fact = { ...found, at: Date.now() }; suspect = false; rereads = 0;
      if (trouble?.reading) trouble = null;
      // the action was asked for while another scenario was on screen: it is not carried out on this one
      if (intent.epoch != null && storyEpoch() !== intent.epoch) return { ok: false, replaced: true };
      // ---- the scenario on screen; what this page has changed goes into the browser's copy first, as always
      let mine = present();
      if (mine.stamp.d !== storyIdentity().d) {
        saveFromTheRoad();
        if (savingHeld() || behindOtherTab()) return { ok: false, gate: 'stopped' };
        mine = present();
      }
      const verdict = decideFile({
        found, mine: mine.stamp, bases: [getFileBase(), ...getFileTried(), ...trail], base: getFileBase(), standIn: isStandIn(), standInSure: nothingOfHis(),
        first: target.fresh ? { replace: target.replace ?? null } : null, answer: intent.answer ?? null, question, view: !!intent.view,
      });
      // His answer was for the file as the question showed it. If this reading finds it otherwise, the answer is spent:
      // it is not kept in hand for a later round of this run, when the file may have gone back to how it was.
      if (intent.answer && verdict.do !== 'take' && verdict.why !== 'answered') intent = { ...intent, answer: null };
      settled = null;
      if (verdict.do === 'ask') {
        if (target.fresh && intent.choosing) return { ok: false, occupied: true, found, ask: verdict.ask };
        // (a file chosen earlier whose first write never came about, and which now holds something: judged like any other)
        if (target.fresh) { target.fresh = false; target.replace = null; continue; }
        putQuestion(verdict.ask, found, mine);
        if (found.kind !== 'missing') settled = { text: found.text, d: screenD(), id: storyIdentity().id, question, result: { ok: false, asked: true, changed: false } };
        return { ok: false, asked: true, changed: answering };
      }
      if (verdict.do === 'instep') {
        // the same story: take over the file's tag and the higher counter, so that both go on from one version
        const me = storyIdentity();
        setStoryIdentity({ id: found.stamp.id ?? me.id, rev: Math.max(found.stamp.rev, me.rev), d: found.stamp.d });
        setFileBase({ id: found.stamp.id ?? me.id, rev: found.stamp.rev, d: found.stamp.d });
        trail = [];
        question = null; trouble = null; target.fresh = false;
        if (savedAt == null || state.status !== 'saved') savedAt = found.modified ?? Date.now();
        if (!lastWriteAt) lastWriteAt = Date.now(); // (in step with the file: the moving clock alone does not rewrite it for a minute)
        rememberLinkStory();
        settled = { text: found.text, d: screenD(), id: storyIdentity().id, question: null, result: { ok: true, instep: true } };
        return { ok: true, instep: true };
      }
      if (verdict.do === 'take') return await takeFile(found, intent);
      const res = await writeStory(target, found, mine, verdict, intent);
      if (res.again) continue;
      return res;
    }
    trouble = { kind: 'other', message: 'The file kept changing while it was being saved.' };
    return { ok: false };
  } finally { refresh(); }
}

/** Steps 4 to 6 of the road. Called by run() only, and only with decideFile's 'write'. */
async function writeStory(target, found, mine, verdict, intent) {
  // ---- which version this is
  if (verdict.why === 'first' && !target.own) {
    // his own file from now on: a scenario of its own, so that two files never share a tag
    target.own = true;
    const old = storyIdentity().id;
    const id = startNewLineage();
    retagCopies(old, id);
  } else if (verdict.why === 'answered' && found.kind === 'scenario') {
    // he chose this browser's version: it is later than both, under the file's tag if the file has one
    const me = storyIdentity();
    setStoryIdentity({ id: found.stamp.id ?? me.id ?? newStoryId(), rev: Math.max(me.rev, found.stamp.rev), d: null });
  } else if (storyIdentity().id == null) tagged(found.kind === 'scenario' ? found.stamp.id : null);
  if (currentStamp().id !== mine.stamp.id || storyIdentity().d == null) { saveFromTheRoad(); if (savingHeld() || behindOtherTab()) return { ok: false, gate: 'stopped' }; mine = present(); }

  // ---- keep first: what is about to be replaced by something that is not its plain continuation
  const rewrites = found.kind === 'scenario' && olderEdition(found.read.doc, mine.doc); // (this version's corrections change the file)
  if ((verdict.copyFirst || rewrites || keepNext) && found.text && found.text.trim() !== '' && intent.downloaded !== found.text) { // (the file's text: exactly)
    const label = rewrites && !verdict.copyFirst ? `${target.name} as it was before the dates in it were corrected${RECORD}`
      : keepNext && !verdict.copyFirst ? keepNext
        : found.kind === 'scenario' ? `${target.name} as it was before this browser's version replaced it` : `The text of ${target.name}, which could not be read as a scenario`;
    const kept = await keepReplaced(found.text, label, found.kind === 'scenario' ? 'before' : 'damaged', { keepLabel: !verdict.copyFirst && !rewrites, pin: true });
    if (!kept.ok) {
      trouble = { kind: 'no-copy', message: '', text: found.text, what: 'file' };
      return { ok: false, noCopy: true, text: found.text, what: 'file' };
    }
  }

  if (link !== target) { unpinCopies(); return { ok: false, gate: 'not-open' }; }
  if (intent.epoch != null && storyEpoch() !== intent.epoch) { unpinCopies(); return { ok: false, replaced: true }; }
  if (currentStamp().d !== mine.stamp.d) { unpinCopies(); return { again: true }; } // (the scenario changed while the copy was being kept: the newest is what is written)

  // ---- write, so that it can be taken back until the swap
  if (found.kind === 'missing' && folderHandle) {
    try { target.handle = (await fileAccess.fileIn(folderHandle, target.name, true)) ?? target.handle; } catch { /* the remembered handle is tried */ }
  }
  const text = pretty(mine.doc);
  noteFileTried(mine.stamp); // (recognised as this page's own if it lands after the page has gone)
  const stillAsRead = async () => {
    try { const now = await fileAccess.read(target.handle); return found.kind === 'missing' ? now.text === '' : now.text === found.text; } catch (err) { return found.kind === 'missing' && failureKind(err) === 'missing'; }
  };
  const t = startWrite(target, text, stillAsRead);
  writing = t;
  refresh();
  let timer;
  const settled = await Promise.race([t.done.then(() => true), new Promise((resolve) => { timer = setTimeout(() => resolve(false), LIMIT_MS); timer.unref?.(); })]);
  clearTimeout(timer);
  writing = null;
  if (!settled) {
    // Given up. Before the swap it is aborted and cannot land. During the swap it cannot be stopped: it is in doubt,
    // and until it comes back no other write to this file is started.
    t.givenUp = true;
    if (t.stream && !t.closing) t.stream.abort().catch(() => {});
    doubt.push(t);
    // (when it comes back, landed or not, what the file holds is NOT known until it has been read: the earlier reading
    // is not trusted for that moment either)
    t.done.then(() => { doubt = doubt.filter((x) => x !== t); unpinCopies(); suspect = true; refresh(); wantRun(); });
    trouble = STUCK;
    return { ok: false, stuck: true };
  }
  unpinCopies();
  if (t.landed === false) {
    if (t.error?.name === 'ChangedError') return { again: true }; // someone else has written: read and judge again
    trouble = { kind: failureKind(t.error), message: String(t.error?.message ?? '') };
    return { ok: false };
  }

  // ---- read back: only a read says what the file holds
  let back;
  try { back = understand(await limited(fileAccess.read(target.handle))); } catch (err) {
    fact = null;
    const why = t.landed === null ? t.error : err;
    trouble = { kind: failureKind(why), message: String(why?.message ?? '') };
    return { ok: false };
  }
  fact = { ...back, at: Date.now() }; suspect = false;
  if (back.text !== text) {
    if (t.landed === null) { trouble = { kind: failureKind(t.error), message: String(t.error?.message ?? '') }; return { ok: false }; }
    return { again: true }; // something else is in the file now: read and judge again
  }
  // the file holds this version
  setFileBase(mine.stamp);
  trail = [mine.stamp];
  lastWriteAt = Date.now(); savedAt = lastWriteAt;
  trouble = null; question = null; keepNext = null; target.fresh = false; target.replace = null;
  rememberLinkStory();
  if (currentStamp().d !== mine.stamp.d) return { again: true }; // the scenario has changed while this was written
  return { ok: true, wrote: true };
}

/** "Use the file": the file's scenario, as just read, replaces the one on screen, which is kept as a copy first. */
async function takeFile(found, intent) {
  const read = found.read;
  const older = migrateScenario(read.scenario).migrated;
  if ((older || found.partial) && intent.downloaded !== found.text
    && !(await keepBefore(found.text, `${link.name} as it was before its scenario was put on screen${older ? RECORD : ''}`))) return { ok: false, noCopy: true, text: found.text, what: 'file' };
  const mine = await keepPresentForReplacing('This browser\'s version, before the scenario file\'s version was used instead', { downloaded: intent.downloaded });
  if (!mine.kept) return { ok: false, noCopy: true, text: mine.text, what: 'screen' };
  // (nothing is awaited from here until the file's scenario is on screen)
  const res = putOnScreen(read, {
    original: older ? { text: found.text, label: `the file “${link.name}” as it was before this (the scenario file itself is rewritten with the corrected dates)`, fileName: `${link.name.replace(/(\.solarsystem)?\.json$/i, '')}-before-position-correction.json` } : null,
  });
  setFileBase(found.stamp);
  trail = [];
  question = null; trouble = null;
  savedAt = found.modified ?? Date.now();
  lastWriteAt = Date.now();
  rememberLinkStory();
  saveNow();
  return res;
}

/** Put a scenario that has been read on screen; positions are corrected as for an imported file. */
function putOnScreen(read, { original = null, identity = null } = {}) {
  const mig = migrateScenario(read.scenario);
  applyScenario(mig.scenario, 'replace');
  // which version it is: the text's own tag and counter, with the fingerprint of the text as read, so that the next
  // save counts one up only if the scenario has changed since
  setStoryIdentity(identity ?? { ...read.stamp });
  releaseDamaged();
  memo = { key: null, d: null };
  const report = mig.migrated
    ? { from: mig.from, changes: mig.changes, kept: mig.kept, moved: mig.moved, resized: mig.resized, events: mig.events, touched: mig.touched, backedUp: false, copyStored: true, source: 'import', ...(original ? { original } : {}) }
    : null;
  return { ok: true, report, skipped: read.errors };
}

/** True while the road itself saves the scenario to the browser: that save is part of the run under way, not a reason for another. */
let ownSave = false;
function saveFromTheRoad() { ownSave = true; try { return saveNow(); } finally { ownSave = false; } }
/**
 * The browser's storage has refused a save. What it still holds is then the only text of an EARLIER scenario or version
 * in the browser; when a later save gets through, it is replaced. So it is kept as a copy now, and that copy is not let
 * go, however many others come after it, until a save has got through; then it counts as kept at that moment.
 */
let storageKept = null;
function keepWhatStorageHolds() {
  const held = storedText();
  if (!held || storageKept) return;
  storageKept = held;
  const kind = readStory(held).ok ? 'before' : 'damaged';
  queueCopy(async () => { if (!(await keepBefore(held, 'What the browser\'s storage held while it was full', kind, { pin: 'storage', keepLabel: true }).catch(() => false)) && storageKept === held) storageKept = null; });
}
/**
 * The browser's storage has refused this save: what is on screen is in no store of the browser's. It is kept as this
 * tab's own copy (the same one a tab that is behind keeps), renewed with every refused save. The copies made before a
 * scenario is replaced do not push it out, however many come after it. (The day's copy held it too, until another tab
 * put its own scenario there; then it was one of the twenty, and the twenty-first let it go: the tester's seed 3017677.)
 */
function keepWhatThisTabHolds() {
  queueCopy(async () => {
    if (!browserProblem || nothingOfHis()) return;
    const mine = present();
    if (tabCopyOf === mine.stamp.d) return;
    const kept = await putChecked(makeRecord('tab', `tab:${tabId}`, mine.text, new Date(), 'What this tab held while the browser\'s storage refused to save it')).catch(() => false);
    tabCopyOf = kept ? mine.stamp.d : null;
  });
}
function releaseWhatStorageHeld() {
  const held = storageKept;
  storageKept = null;
  // kept once more, without the pin: it counts as kept NOW, when the storage has just stopped holding it
  queueCopy(() => keepBefore(held, 'What the browser\'s storage held while it was full', readStory(held).ok ? 'before' : 'damaged', { keepLabel: true, unpin: true }).catch(() => false));
}
/** The last look that ended without a write: the text it read, the scenario then on screen, and how it ended. */
let settled = null;
let runWanted = false;
/** Ask for a run of the road (one waiting at most: it reads the file and the scenario as they are when it starts). */
function wantRun() {
  if (!link || allowed !== 'yes') { refresh(); return; }
  lookAskedFor();
  if (runWanted) return;
  runWanted = true;
  serial(async () => { runWanted = false; await run({}); });
}

/** Told about every save to the browser's storage (scenario.js saveNow), whether it worked or not. */
function handleSave(what) {
  if (what.behind) { noteBehind(); return; }
  const { ok, error, doc, stamp } = what;
  trail = [...trail.slice(-40), stamp];
  const full = !ok && /quota|exceeded|full/i.test(`${error?.name ?? ''} ${error?.message ?? ''}`);
  if (ok ? browserProblem : !browserProblem) browserProblem = ok ? null : { full, message: String(error?.message ?? '') };
  if (!ok) { keepWhatStorageHolds(); keepWhatThisTabHolds(); } else if (storageKept) releaseWhatStorageHeld();
  queueDayCopy(doc, stamp);
  if (!link || allowed !== 'yes' || ownSave) { refresh(); return; }
  // Only the view moved (the clock is running, the camera turned): no need to rewrite the file every few seconds.
  if (isInStep()) {
    if (!viewTimer) { viewTimer = setTimeout(() => { viewTimer = null; serial(() => run({ view: true })); }, Math.max(0, VIEW_WRITE_GAP_MS - (Date.now() - lastWriteAt))); viewTimer.unref?.(); }
    refresh();
    return;
  }
  wantRun();
}

/** Write what is waiting, now (the page is being put aside or closed). Nothing is saved that this page did not change. */
function flush() {
  if (viewTimer) { clearTimeout(viewTimer); viewTimer = null; serial(() => run({ view: true })); }
  if (mirrorTimer) { clearTimeout(mirrorTimer); mirrorTimer = null; serial(mirrorCopies); }
}

/** Look at the file again (he has come back to the tab, or time has passed): the same road, which writes only what it may. */
export function lookNow() { wantRun(); return chain; }

// ---------------------------------------------------------------------------------------------- the user's actions

let pendingSave = null;
/** The link as it stands, to put back if a new one does not come about. */
const holdLink = () => ({ link, linkStory, folderHandle, allowed, fact, question, trouble, savedAt, lastWriteAt, trail });
function restoreLink(h) { ({ link, linkStory, folderHandle, allowed, fact, question, trouble, savedAt, lastWriteAt, trail } = h); }
/** A new link takes over what is in doubt for the same file (two handles can be one file). */
async function carryDoubt(from, to) {
  // (every write still in doubt is asked, not only those of the link just before: the file may have been let go and
  // chosen again in between)
  for (const t of doubt) if (t.link !== to && await fileAccess.sameFile?.(t.link.handle, to.handle)) t.link = to;
}

/**
 * "Save to a file…": ask where, write the scenario there, and remember the file. Must follow a click.
 *   - The chosen file is read first. If that fails, nothing is written (it is not taken for a new file).
 *   - An empty file is written. A file that holds something is NOT: the caller is told what it holds (`occupied`), asks
 *     the user, and calls again with `replace: <that text>`; what the file holds is then kept as a copy first.
 *   - The scenario becomes a scenario of its own (a new tag): two files never share one.
 * @param {{replace?:string|null, downloaded?:string|null}} [o]
 * @returns {Promise<{ok:boolean, cancelled?:boolean, remembered?:boolean, message?:string, unreadable?:boolean,
 *   occupied?:boolean, noCopy?:boolean, text?:string, name?:string, summary?:Object, readable?:boolean, behind?:boolean}>}
 */
export function saveToFile({ replace = null, downloaded = null } = {}) {
  const epoch = storyEpoch(); // (the scenario he means is the one on screen NOW)
  return serial(async () => {
    if (behindOtherTab()) return { ok: false, behind: true };
    if (storyEpoch() !== epoch) return { ok: false, replaced: true };
    saveNow();
    let h = replace != null || downloaded != null ? pendingSave : null;
    if (!h) {
      // (the dialog itself could not be shown, or the browser refused the place chosen: said by the caller, in words)
      try { h = await fileAccess.pickSave(exportFileName(serializeScenario().name)); } catch (err) { return { ok: false, message: String(err?.message ?? err ?? '') }; }
      if (!h) return { ok: false, cancelled: true };
    }
    pendingSave = null;
    const name = fileAccess.name(h);
    // another scenario has been put on screen while the dialog was open: the file he chose was not chosen for that one
    if (storyEpoch() !== epoch) return { ok: false, replaced: true, name };
    const before = holdLink();
    const next = { handle: h, name, fresh: true, replace };
    await carryDoubt(link, next);
    link = next; folderHandle = null; allowed = 'yes'; fact = null; question = null; trouble = null; savedAt = null; lastWriteAt = 0;
    const res = await run({ downloaded, choosing: true, epoch });
    next.replace = null; // (his say-so to replace what the file held was for this attempt: a later one asks again)
    if (link !== next) return { ok: false, replaced: true, name }; // (the file was let go meanwhile: a new scenario took the screen)
    if (res.replaced) { restoreLink(before); if (link) { fact = null; trouble = null; question = null; if (allowed === 'yes') wantRun(); } refresh(); return { ok: false, replaced: true, name }; }
    if (res.ok) {
      mirrored.clear();
      await remembered.del('folder');
      const kept = (await remembered.set('file', h)) === true;
      rememberLinkStory();
      refresh();
      return { ok: true, remembered: kept };
    }
    if (res.occupied || res.noCopy || res.unread) {
      // nothing was written and the file is not taken on: everything is as it was
      const found = res.found;
      restoreLink(before);
      if (!res.unread) pendingSave = h;
      // The scenario file is the one in use again. What was known of it before this attempt is not relied on (the file he
      // chose may be that very file, and has been read, written to or found changed meanwhile): it is read afresh.
      if (link) { fact = null; suspect = false; trouble = null; question = null; if (allowed === 'yes') wantRun(); }
      refresh();
      if (res.unread || found?.kind === 'missing') return { ok: false, unreadable: true, message: res.message ?? 'The file is not there any more.', name };
      if (res.noCopy) return { ok: false, noCopy: true, text: res.text, name };
      return { ok: false, occupied: true, name, text: found.text, readable: found.kind === 'scenario', newer: found.kind === 'newer', summary: summaryOf(found.read?.doc ?? null) };
    }
    // the file is his choice; the write did not come about (locked, stuck): the label says NOT saved, and "Try again" goes down the road
    mirrored.clear();
    await remembered.del('folder');
    await remembered.set('file', h);
    refresh();
    return { ok: false, failed: true };
  });
}

/**
 * "Open a scenario file…", first half: ask which file and read it. Must follow a click. Nothing is changed yet.
 * @returns {Promise<{ok:boolean, cancelled?:boolean, errors?:string[], newer?:boolean, pick?:Object}>}
 *   pick: { handle, name, text, modified, summary, skipped, older, repair } (skipped: parts of the file that cannot be
 *   read; older: its trips will be worked out again; repair: because an earlier version shortened stops by mistake)
 */
export async function pickStoryFile() {
  let h;
  try { h = await fileAccess.pickOpen(); } catch (err) { return { ok: false, errors: [String(err?.message ?? err)] }; }
  if (!h) return { ok: false, cancelled: true };
  let got;
  try { got = await readAny(h); } catch (err) { return { ok: false, errors: [`The file could not be read: ${err?.message ?? err}`] }; }
  const found = understand(got);
  if (found.kind === 'newer') return { ok: false, newer: true, name: fileAccess.name(h), errors: ['It was saved by a newer version of this tool.'] };
  if (found.kind !== 'scenario') return { ok: false, errors: found.errors ?? ['The file is empty.'] };
  const mig = migrateScenario(found.read.scenario);
  return { ok: true, pick: { handle: h, name: fileAccess.name(h), text: got.text, modified: got.modified, size: got.size, summary: summaryOf(found.read.doc), skipped: found.read.errors, notShown: found.read.notShown ?? [], older: mig.migrated, repair: mig.migrated && mig.from >= 3 } };
}

/**
 * "Open a scenario file…", second half, after the user has agreed: the scenario on screen is kept as a copy (checked), the
 * file's scenario takes its place, and the file becomes the scenario file. Must follow a click (the browser is asked for
 * permission to write to the file). The file is read again first: if it is no longer what he was shown, nothing is done.
 * @param {Object} pick from pickStoryFile
 * @param {{beforeLabel:string, downloaded?:string|null}} o
 * @returns {Promise<{ok:boolean, changed?:boolean, noCopy?:boolean, text?:string, what?:'screen'|'file', report?:Object|null, mayWrite?:boolean, errors?:string[], behind?:boolean}>}
 */
export function adoptStoryFile(pick, { beforeLabel, downloaded = null } = {}) {
  return serial(async () => {
    if (behindOtherTab()) return { ok: false, behind: true };
    let got;
    try { got = await readAny(pick.handle); } catch (err) { return { ok: false, errors: [`The file could not be read: ${err?.message ?? err}`] }; }
    if (got.text !== pick.text) return { ok: false, changed: true };
    let found = understand(got);
    if (found.kind !== 'scenario') return { ok: false, errors: found.errors ?? [] };
    let answer = 'denied';
    asking = true; refresh();
    try { answer = await fileAccess.permission(pick.handle); if (answer !== 'granted') answer = await fileAccess.ask(pick.handle); } catch { answer = 'denied'; }
    asking = false;
    if ((pick.skipped.length || pick.older) && downloaded !== pick.text && !(await keepBefore(pick.text, pick.older
      ? `${pick.name} as it was before it was opened here${RECORD}`
      : `${pick.name} as it was before it was opened here, with the parts that could not be read`))) { refresh(); return { ok: false, noCopy: true, text: pick.text, what: 'file' }; }
    const mine = await keepPresentForReplacing(beforeLabel, { downloaded });
    if (!mine.kept) { refresh(); return { ok: false, noCopy: true, text: mine.text, what: 'screen' }; }
    // the file once more, the moment before its scenario goes on screen: what is shown as "saved" must be what it holds NOW
    try { got = await readAny(pick.handle); } catch (err) { refresh(); return { ok: false, errors: [`The file could not be read: ${err?.message ?? err}`] }; }
    if (got.text !== pick.text) { refresh(); return { ok: false, changed: true }; }
    if (readStory(mine.text).stamp?.d !== currentStamp().d && !nothingOfHis() && !savingHeld() && !hasAsFile(downloaded, present().text)) { refresh(); return { ok: false, changed: true }; } // (he typed during that last read)
    found = understand(got);
    const read = found.read;
    const res = putOnScreen(read, {
      original: pick.older ? { text: pick.text, label: `the file “${pick.name}” as it was before it was opened here (the scenario file itself is rewritten with the corrected dates)`, fileName: pick.name.replace(/(\.solarsystem)?\.json$/i, '') + '-before-position-correction.json' } : null,
    });
    const next = { handle: pick.handle, name: pick.name, fresh: false };
    await carryDoubt(link, next);
    link = next; folderHandle = null; question = null; trouble = null; trail = [];
    allowed = answer === 'granted' ? 'yes' : 'refused';
    fact = answer === 'granted' ? { ...found, at: Date.now() } : null;
    savedAt = answer === 'granted' ? (got.modified ?? Date.now()) : null;
    mirrored.clear();
    await remembered.del('folder');
    await remembered.set('file', pick.handle);
    // the scenario on screen is the file's version (plus, perhaps, the correction of positions): the file is its base
    setFileBase(read.stamp);
    lastWriteAt = Date.now(); // (a file that is merely opened is not rewritten: only a change to the scenario writes it)
    rememberLinkStory();
    saveNow(); // (the file is written only if the scenario differs from what it holds: the road decides)
    refresh();
    return { ...res, mayWrite: answer === 'granted' && !pick.skipped.length, partial: pick.skipped.length > 0 };
  });
}

/**
 * "Keep saving to …": the remembered file needs the user's say-so again. Must follow a click; the browser then asks its
 * own question. One question only: where a folder was granted, the folder is asked for and the scenario file is reached
 * through it (without creating it: a file that is not there is asked about).
 */
export function keepSaving() {
  return serial(async () => {
    if (!link) return false;
    let answer = 'denied';
    asking = true; refresh();
    try { answer = await fileAccess.ask(folderHandle ?? link.handle); } catch { answer = 'denied'; }
    asking = false;
    if (answer !== 'granted') { allowed = 'refused'; refresh(); return false; }
    allowed = 'yes';
    trouble = null;
    await reachThroughFolder();
    await run({});
    return true;
  });
}

async function reachThroughFolder() {
  if (!folderHandle || !link) return;
  try { const h = await fileAccess.fileIn(folderHandle, link.name, false); if (h) link.handle = h; } catch { /* the remembered handle is used as it is */ }
}

/** "Try again": a new run of the road, which reads and judges like any other. Must follow a click when permission is the trouble. */
export function retrySave() {
  if (!link) return Promise.resolve(false);
  if (allowed !== 'yes' || state.fileProblem?.kind === 'permission') return keepSaving();
  return serial(async () => (await run({})).ok === true);
}

/** "Go ahead" after a text that could not be kept as a copy has been saved as a file by the user: only that copy is skipped. */
export function goAheadWithout(text) {
  return serial(() => run({ downloaded: text }));
}

/**
 * Answer the question that is on screen.
 *   'file': the file's scenario replaces the one on screen (which is kept as a copy first, checked).
 *   'browser': the scenario on screen is written over the file (whose text is kept as a copy first, checked). Only where
 *     the question offers it; also "write it again" when the file is missing, and "write to it anyway".
 * The answer goes down the road like everything else: the file is read again, and the answer counts only if it was
 * given to the question that is on screen now, about exactly the text the file holds now.
 * @param {'file'|'browser'} choice
 * @param {{id?:number|null, downloaded?:string|null}} [o] id: the question the dialog was showing (a dialog that has
 *   gone stale answers nothing); downloaded: a text the user has been given as a file
 * @returns {Promise<{ok:boolean, stale?:boolean, changed?:boolean, unread?:boolean, noCopy?:boolean, text?:string, what?:'screen'|'file', report?:Object|null, errors?:string[]}>}
 */
export function answerQuestion(choice, { id = null, downloaded = null } = {}) {
  const epoch = storyEpoch(), asked = tick();
  return serial(async () => {
    // An answer is his word about what he was looking at when he gave it. If it had to wait its turn (a read that did
    // not come back was ahead of it), the file may be another by then; for a file that "is not where it was" the text
    // cannot tell. So an answer that could not be acted on within three seconds does nothing, and the question stays.
    // (The random tester's seed 4028330: "Write it again", twenty seconds behind a slow read, after the file had come
    // back and been moved away once more.)
    if (tick() - asked > ANSWER_WAIT_MS) return { ok: false, unread: true };
    const q = question;
    if (!q || (id != null && id !== q.id) || storyEpoch() !== epoch) return { ok: false, stale: true };
    if (savingHeld() || behindOtherTab()) return { ok: false };
    if (choice === 'browser' && (!q.browserMayReplace || isStandIn())) return { ok: false };
    if (choice === 'file' && !q.file?.readable) return { ok: false, errors: ['The file cannot be read as a scenario.'] };
    return run({ answer: { choice }, downloaded, epoch });
  });
}

/** "Stop saving to this file": the file stays exactly as it is; the tool forgets it. */
export function stopUsingFile() {
  return serial(async () => {
    forgetLink();
    // (a build without the scenario file never looks at what an earlier build remembered, and so never forgets it either)
    if (STORY_FILE_ON) { await remembered.del('file'); await remembered.del('folder'); await remembered.del('fileStory'); await remembered.del('synced'); }
    refresh();
    return true;
  });
}
function forgetLink() {
  lookMade();
  link = null; linkStory = null; folderHandle = null; allowed = 'no'; fact = null; question = null; trouble = null; savedAt = null; pendingSave = null; keepNext = null; trail = [];
  if (viewTimer) { clearTimeout(viewTimer); viewTimer = null; }
  mirrored.clear();
  setFileBase(null);
}

/**
 * The scenario on screen is about to be replaced by ANOTHER scenario (a new empty one, the example, an import, an earlier copy
 * of another scenario): the present file is let go at once, before the new scenario's first save, so that the other scenario can
 * never go into it. The file stays exactly as it is.
 */
export function letFileGo() {
  forgetLink();
  refresh();
  return stopUsingFile();
}

/**
 * How the scenario file stands towards the scenario on screen, for sentences that speak of it (they must be true).
 * @returns {{file:string|null, holds?:'present'|'not-present'|'not-open'}} present: the last read found exactly the
 *   scenario on screen; not-open: the browser has not allowed the file on this visit, so nothing is known of it today
 */
export function fileStanding() {
  if (!link) return { file: null };
  if (allowed !== 'yes') return { file: link.name, holds: 'not-open' };
  return { file: link.name, holds: isInStep() ? 'present' : 'not-present' };
}
/** Bring the file in step if that can be done without a question, and say how it stands then. */
export function bringUpToDate() {
  return serial(async () => { if (link && allowed === 'yes') { saveNow(); await run({}); } return fileStanding(); });
}

/**
 * "Keep the earlier copies in the scenario's folder too…": ask for the folder that holds the scenario file. Must follow a
 * click. From then on the copies are also written as ordinary files in a sub-folder there.
 * @returns {Promise<{ok:boolean, cancelled?:boolean, reason?:'not-the-folder'|'failed', message?:string}>}
 */
export function chooseFolder() {
  return serial(async () => {
    if (!link || !fileAccess.folders()) return { ok: false, reason: 'failed' };
    let dir;
    try { dir = await fileAccess.pickFolder(link.handle); } catch (err) { return { ok: false, reason: 'failed', message: String(err?.message ?? err) }; }
    if (!dir) return { ok: false, cancelled: true };
    if (!(await fileAccess.holds(dir, link.handle))) return { ok: false, reason: 'not-the-folder' };
    folderHandle = dir;
    await remembered.set('folder', dir);
    await reachThroughFolder();
    refresh();
    mirrored.clear();
    await mirrorCopies();
    return { ok: true };
  });
}

/** The tag of the scenario the scenario file belongs to, as far as is on record (null: not on record). */
function fileTag() {
  if (!link) return null;
  return linkStory ?? getFileBase()?.id ?? (fact?.kind === 'scenario' ? fact.stamp.id : null) ?? null;
}

/**
 * What going back to this copy would mean for the scenario file. It is the FILE's scenario the copy is compared with, not
 * whatever happens to be on screen (after the browser's text was lost, the example is on screen, and his own scenario
 * brought back from a copy is still the file's scenario).
 * @param {string} text the copy
 * @param {string|null} [tag] the tag on record for the copy (listCopies gives it as entry.stamp.id)
 * @returns {{file:string|null, relation:'no-file'|'same'|'other'|'unknown'}} same: an earlier version of the scenario the
 *   file belongs to. other: another scenario (the file will be left alone). unknown: no tag is on record for the copy or
 *   for the file, so it cannot be told: the user is asked which it is.
 */
export function describeCopy(text, tag = null) {
  if (!link) return { file: null, relation: 'no-file' };
  const read = readStory(text);
  const id = tag ?? (read.ok ? read.stamp.id : null);
  const ft = fileTag();
  if (id != null && ft != null) return { file: link.name, relation: id === ft ? 'same' : 'other' };
  // no tag on one side: the very text the file is known to hold is the same scenario; anything else cannot be told
  const known = fact?.kind === 'scenario' ? fact.stamp.d : getFileBase()?.d ?? null;
  return { file: link.name, relation: read.ok && known != null && read.stamp.d === known ? 'same' : 'unknown' };
}

/**
 * "Go back to an earlier copy…": put the copy on screen in place of the present scenario, which is kept as a copy first
 * (checked). The copy carries the tag it had when it was kept.
 *   - A copy of the scenario the file belongs to: the scenario file stays. What it holds is kept first, and it follows if
 *     the copy is a plain continuation of it; otherwise he is asked, as always.
 *   - A copy of ANOTHER story: the present file is let go, untouched, exactly as for a new scenario.
 *   - A copy that cannot be told (no tag on record): the caller asks the user and passes `as`.
 * @param {string} text
 * @param {string} beforeLabel
 * @param {{downloaded?:string|null, as?:'same'|'other'|null, tag?:string|null}} [o] tag: the tag on record for the copy
 *   (listCopies gives it as entry.stamp.id); as: the user's answer for a copy that cannot be told
 * @returns {Promise<{ok:boolean, needChoice?:boolean, behind?:boolean, noCopy?:boolean, text?:string, errors?:string[], report?:Object|null, skipped?:string[], fileLetGo?:string|null}>}
 */
export function replaceStory(text, beforeLabel, { downloaded = null, as = null, tag = null } = {}) {
  return serial(async () => {
    if (behindOtherTab()) return { ok: false, behind: true };
    const read = readStory(text);
    if (!read.ok) return { ok: false, errors: read.errors };
    let relation = describeCopy(text, tag).relation;
    if (relation === 'unknown') { if (as !== 'same' && as !== 'other') return { ok: false, needChoice: true }; relation = as; }
    const mine = await keepPresentForReplacing(beforeLabel, { downloaded });
    if (!mine.kept) return { ok: false, noCopy: true, text: mine.text, what: 'screen' };
    // (nothing is awaited from here until the copy is on screen)
    const me = storyIdentity();
    const copyTag = tag ?? read.stamp.id;
    const ft = fileTag();
    const fileLetGo = relation === 'other' && link ? link.name : null;
    // He has said of a copy that cannot be told that it is an earlier version of the file's scenario. That lets the file
    // follow without a further question only if the file is KNOWN, at this moment, to hold the scenario that is on screen
    // (which is kept). Otherwise nothing is on record for it any more, and the next look at the file asks.
    const unsure = as === 'same' && describeCopy(text, tag).relation === 'unknown' && !!link && !isInStep();
    if (relation === 'other') forgetLink(); // (before the copy's first save: it can never go into the other scenario's file)
    // Which version is it?
    let identity;
    const onScreenIsThatStory = relation === 'same' ? (me.id != null && (ft == null || me.id === ft)) : (copyTag == null || me.id == null || copyTag === me.id);
    if ((relation === 'same' || relation === 'no-file') && onScreenIsThatStory && !isStandIn()) {
      // an earlier state of the scenario that is on screen: it becomes that scenario's NEXT version (a counter past both)
      identity = { id: me.id ?? copyTag, rev: Math.max(me.rev, read.stamp.rev), d: null, example: null };
    } else {
      // another scenario than the one on screen (or the example is on screen): the tag and counter the copy was kept with;
      // where he said that an untagged copy is the file's scenario, the file's tag
      identity = { id: copyTag ?? (relation === 'same' ? ft : null), rev: read.stamp.rev, d: read.stamp.d, example: null };
    }
    const res = putOnScreen(read, { identity });
    // (the file follows on his word, given for this visit: what the file holds is kept first, and nothing of that is
    // put into the browser's copy, so that a later visit asks instead of writing an earlier state over the file)
    if (relation === 'same' && link) { keepNext = `${link.name} as it was before an earlier copy was brought back`; holdFileBaseBack(); }
    if (unsure) { setFileBase(null); trail = []; }
    if (fileLetGo) { await remembered.del('file'); await remembered.del('folder'); await remembered.del('fileStory'); }
    saveNow();
    refresh();
    return { ...res, fileLetGo };
  });
}

// ---------------------------------------------------------------------------------------------- another tab

/**
 * This tab is behind: another tab has saved another scenario. What this tab holds is kept as a copy AT ONCE (checked),
 * and every later change renews that one copy, so that work done here never exists on screen only.
 */
/** The text of the browser's storage for which `tabs` was last worked out. */
let tabsFor = null;
/**
 * How this tab and the other stand is said for what the browser's storage holds NOW. The other tab can save again
 * (another scenario altogether, say: it loaded the example) and the browser tells this page a moment later; a click
 * in that moment must not find "Load what the other tab saved" highlighted for what was there before. So whoever
 * reads the state gets it worked out afresh if the storage has changed since. (The random tester's seed 3032755.)
 */
function tabsStandNow() {
  if (!tabs || freshening || !behindOtherTab()) return;
  const text = storedText() ?? '';
  if (text === tabsFor) return;
  freshening = true;
  try {
    const there = readStory(text);
    const now = judgeTabs({ mine: currentStamp(), saved: storedIdentity(), other: there.ok ? there.stamp : null, hasBeen });
    tabs = { ...now, kept: now.relation === 'same' || nothingOfHis() ? true : (tabCopyOf === screenD() ? true : null) };
    tabsFor = text;
    refresh();
  } finally { freshening = false; }
}
let freshening = false;
function noteBehind() {
  // How the two tabs stand is worked out AT ONCE, from what the storage holds now. The copy below can take long (a
  // store that does not answer), and what was worked out for an EARLIER save of the other tab must not stand meanwhile:
  // a highlighted "load what the other tab saved" would then load what an older copy of the tool has put there since
  // (the tester's seed 3016168).
  if (behindOtherTab()) {
    const text = storedText() ?? '';
    const there = readStory(text);
    const now = judgeTabs({ mine: currentStamp(), saved: storedIdentity(), other: there.ok ? there.stamp : null, hasBeen });
    tabs = { ...now, kept: now.relation === 'same' || nothingOfHis() ? true : (tabCopyOf === screenD() ? true : null) };
    tabsFor = text;
  }
  refresh();
  return queueCopy(async () => {
    if (!behindOtherTab()) return;
    const mine = present();
    const other = readStory(storedText() ?? '');
    const j = judgeTabs({ mine: mine.stamp, saved: storedIdentity(), other: other.ok ? other.stamp : null, hasBeen });
    let kept = tabs?.kept ?? null;
    if (j.relation === 'same' || nothingOfHis()) kept = true;
    else if (tabCopyOf !== mine.stamp.d) {
      kept = await putChecked(makeRecord('tab', `tab:${tabId}`, mine.text, new Date(), 'What this tab held while another tab was ahead')).catch(() => false);
      tabCopyOf = kept ? mine.stamp.d : null;
    }
    // (the copy store can be slow, and he can go on typing meanwhile: the tabs are judged again as they stand NOW, so
    // that a judgement made before the wait never replaces a newer one)
    const now = present();
    const textNow = storedText() ?? '';
    const otherNow = readStory(textNow);
    const jNow = judgeTabs({ mine: now.stamp, saved: storedIdentity(), other: otherNow.ok ? otherNow.stamp : null, hasBeen });
    tabsFor = textNow;
    // (kept: what was just found out stands if the scenario is still the one that was kept or could not be kept; if he
    // changed it during the wait, that is not known yet, and it is kept again)
    const changedMeanwhile = now.stamp.d !== mine.stamp.d;
    tabs = { ...jNow, kept: jNow.relation === 'same' || nothingOfHis() ? true : (changedMeanwhile ? null : kept) };
    refresh();
    if (changedMeanwhile && tabs.kept == null && behindOtherTab()) noteBehind();
  });
}
/** The scenario on screen has changed in a tab that is behind: how the two tabs stand is worked out again at once. */
function rejudgeTabs() {
  if (!behindOtherTab() || !tabs) return;
  const text = storedText() ?? '';
  const other = readStory(text);
  tabs = { ...judgeTabs({ mine: currentStamp(), saved: storedIdentity(), other: other.ok ? other.stamp : null, hasBeen }), kept: tabCopyOf === screenD() ? true : null };
  tabsFor = text;
}
/** Would closing this tab now lose sight of something? (A behind tab that holds what the browser's storage does not.) */
function leavingLosesSight() {
  if (!behindOtherTab()) return false;
  const other = readStory(storedText() ?? '');
  const j = judgeTabs({ mine: currentStamp(), saved: storedIdentity(), other: other.ok ? other.stamp : null, hasBeen });
  return j.relation !== 'same' && !(j.relation === 'newer' && !j.changedHere) && !nothingOfHis();
}

/**
 * Another tab has saved and this page is to load that: what this page holds is kept as a copy first (checked). The
 * caller then reloads the page.
 * @returns {Promise<{kept:boolean, text:string}>}
 */
export async function keepMineBeforeLoadingOther() {
  const mine = present();
  const other = readStory(storedText() ?? '');
  if (other.ok && other.stamp.d === mine.stamp.d) return { kept: true, text: mine.text };
  if (nothingOfHis()) return { kept: true, text: mine.text };
  return { kept: await keepBefore(mine.text, 'This tab\'s version, before the scenario saved from another tab was loaded').catch(() => false), text: mine.text };
}

/**
 * "Keep this tab's version": what the other tab saved is kept as a copy first (checked); then this page's scenario takes
 * its place in the browser, as the later version.
 * @returns {Promise<{ok:boolean, noCopy?:boolean, text?:string}>}
 */
export function keepThisTabInstead({ downloaded = null } = {}) {
  return serial(async () => {
    const other = storedText();
    if (other && !hasAsFile(downloaded, other) && !(await keepBefore(other, 'The scenario saved from another tab, before this tab\'s version replaced it', readStory(other).ok ? 'before' : 'damaged'))) return { ok: false, noCopy: true, text: other };
    takeOverFromOtherTab();
    tabs = null; tabCopyOf = null;
    refresh();
    if (link && allowed === 'yes') await run({});
    return { ok: true };
  });
}

// ---------------------------------------------------------------------------------------------- start-up

let started = false;
let listening = false;

/** For the unit tests: resolves when no file operation and no copy is under way. */
export const _idle = () => Promise.all([chain, copying]);
/** For the unit tests: how long a read or write may take before it is given up. */
export function _setLimitForTests(ms) { LIMIT_MS = ms; }
/** For the unit tests: the facts behind the state. */
export const _facts = () => ({ allowed, fact, doubt: doubt.length, writing: !!writing, trouble, trail: [...trail], handle: link?.handle ?? null });
/**
 * For the unit tests: forget everything this page holds in memory, as closing and reopening the page does. What is
 * remembered in IndexedDB and what is on the (pretend) disk stay, exactly as between two real visits.
 */
/** For the tests: something slow takes its turn on the road to the file (as a store for copies that does not answer would). */
export function _holdTheRoadForTests(ms) { return serial(() => new Promise((r) => setTimeout(r, ms))); }
export function _forgetForTests() {
  lookMade();
  link = null; linkStory = null; folderHandle = null; allowed = 'no'; asking = false; fact = null; suspect = false; writing = null; doubt = []; question = null; trouble = null;
  offSince = null; savedAt = null; keptIn = null; ready = false; browserProblem = null; tabs = null; tabCopyOf = null; trail = []; lastWriteAt = 0;
  keepNext = null; copyIndex = []; pendingSave = null; runWanted = false; settled = null; memo = { key: null, d: null };
  for (const t of [viewTimer, mirrorTimer, limitTimer, rereadTimer]) if (t) clearTimeout(t);
  if (lookTimer) clearInterval(lookTimer);
  viewTimer = null; mirrorTimer = null; limitTimer = null; lookTimer = null; rereadTimer = null; rereads = 0;
  mirrored.clear(); started = false; chain = Promise.resolve(); copying = Promise.resolve();
  LIMIT_MS = 20_000;
  state = fresh();
}

/**
 * Start: listen to every save, keep the scenario as it was found among the copies, and look for a remembered file.
 * @param {{status:'none'|'loaded'|'damaged', raw?:string, skipped?:string[]}} stored what scenario.js found in the
 *   browser's storage (loadStored)
 */
export async function startStoryFile(stored = { status: 'none' }) {
  if (started) return;
  started = true;
  refresh({ supported: fileAccess.supported(), folders: fileAccess.supported() && fileAccess.folders() });
  if (!listening) {
    onSave(handleSave);
    // the label follows the scenario on screen itself, not the autosave: from the moment it changes, it is not "saved"
    store.subscribe((_s, changed) => { if (changed.some((k) => STORY_KEYS.includes(k))) { requalifyQuestion(); rejudgeTabs(); refresh(); } });
  }
  if (typeof window !== 'undefined' && !listening) {
    // another tab or window (this tool, its other edition, or an older copy of the tool) has saved the browser's copy
    window.addEventListener('storage', (ev) => { if (ev.key === STORAGE_KEY) noteOtherTabSaved(); });
    // (No save here: a tab that has changed nothing writes nothing. Only what this page itself has waiting is written.)
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); else wantRun(); });
    window.addEventListener('pagehide', flush);
    window.addEventListener('focus', () => wantRun());
    // a tab that is behind and holds something the browser's storage does not: the browser's own "leave?" question
    window.addEventListener('beforeunload', (ev) => { if (leavingLosesSight()) { ev.preventDefault(); ev.returnValue = ''; } });
    // A page is not told when a file changes on disk. While the tab is in view the file is looked at once a minute by
    // itself (besides on coming back to the tab, before every write and on "Try again"), so that "saved 14:02" does
    // not stand for an hour beside a file another computer has changed.
    if (typeof setInterval === 'function') {
      lookTimer = setInterval(() => { if (document.visibilityState !== 'hidden' && link && allowed === 'yes' && !savingHeld() && !behindOtherTab() && !doubtHere()) wantRun(); }, LOOK_GAP_MS);
      lookTimer.unref?.();
    }
  }
  listening = true;

  // ---- copies: what the browser's storage held on arrival is the scenario as it was last left. (Queued, never waited
  // for: a copy store that is slow or hangs must not keep the label, the file or a message from appearing.)
  const firstStamp = stored.status === 'loaded' && stored.raw ? readStory(stored.raw) : null;
  if (firstStamp?.ok) trail = [firstStamp.stamp];
  queueCopy(async () => {
  const all = await copyStore.all();
  copyIndex = all.map(metaOf);
  const numbers = numberCopies(copyIndex);
  for (const c of copyIndex) c.seq = numbers.get(c.id);
  refresh({ copies: await copyStore.available() });
  if (stored.raw && (stored.status === 'damaged' || stored.skipped?.length)) {
    await keepBefore(stored.raw, stored.status === 'damaged' ? 'The text in the browser\'s storage, which could not be read as a scenario' : 'The text in the browser\'s storage, part of which could not be read', 'damaged');
  } else if (stored.status === 'loaded' && stored.raw) {
    const found = firstStamp;
    if (found.ok && !copyIndex.some((c) => c.stamp?.d === found.stamp.d)) {
      const when = Number.isNaN(Date.parse(found.doc.savedAt ?? '')) ? new Date() : new Date(found.doc.savedAt);
      const corrected = found.stamp.d !== currentStamp().d;
      const { action, id } = dayCopyVerdict({ stamp: found.stamp, day: dayOf(when), copies: copyIndex, hasBeen });
      // Start-up never puts a scenario over a dated copy that holds something else or something later: it goes beside it.
      if (action === 'write' && !corrected) await putChecked(makeRecord('day', id, stored.raw, when, ''));
      else await keepBefore(stored.raw, corrected ? `As it was saved, before the dates in it were corrected${RECORD}` : 'As it was found in this browser on opening');
    }
    // (the scenario as found is kept above. Today's copy is touched only if the tool's own correction has changed it since:
    // a scenario that was merely opened must not push today's copy aside)
    const now = present();
    if (found.ok && now.stamp.d !== found.stamp.d) await noteDayCopy(now.doc, now.stamp);
  }
  });

  // ---- the remembered file
  if (!state.supported) { ready = true; refresh(); return; }
  const handle = (await remembered.get('file')) ?? null;
  if (!handle) { ready = true; refresh(); return; }
  link = { handle, name: fileAccess.name(handle), fresh: false };
  linkStory = (await remembered.get('fileStory')) ?? null;
  folderHandle = (await remembered.get('folder')) ?? null;
  await serial(async () => {
    const perm = await fileAccess.permission(folderHandle ?? link.handle);
    ready = true;
    if (perm !== 'granted') { allowed = 'no'; refresh(); return; }
    allowed = 'yes';
    refresh(); // (until the file has been read: never "saved" before that)
    await reachThroughFolder();
    await run({});
    serial(mirrorCopies);
  });
}
