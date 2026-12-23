// The story file: the scenario kept in a real file the user chose, written after every autosave, so that the story
// no longer depends on the browser's storage. The browser's storage stays as a second copy, exactly as before.
//
// What this code guarantees (docs/BUILD-LOG.md, "The story file, after the hostile reviews", has the reasons):
//   1. The file is never overwritten on a guess. It is written without a question only when it holds exactly the
//      version the story on screen grew out of (judgeVersions in storyRules.js). In every other case the user is
//      asked, and the older one is never the default.
//   2. Whatever is about to be replaced (a file's content, the story on screen) is kept as a copy first, and the copy is
//      read back to check that it is there. If it cannot be kept, nothing is replaced: the caller is told, with the text.
//   3. A copy just kept is never the first to be deleted.
//   4. Nothing is written to the file while saving is held, or while another tab has the newer story.
//   5. A dated copy is replaced only by a later version of the same story.
//   6. "Saved" means the write finished. A write that does not finish in time is reported, and does not hold up
//      whatever comes after it.
//   - The file is the version 1 scenario document (serializeScenario), with the story's tag and counter in it.
//   - The chosen file is remembered between visits (its handle is kept in IndexedDB). The browser decides whether it
//     may be used again without asking. Microsoft Edge 159, for a page opened from disk, asks on every visit and only
//     after a click (measured); the code handles both answers.
import {
  serializeScenario, validateScenario, applyScenario, onSave, saveNow, exportFileName, releaseDamaged, savingHeld, STORAGE_KEY,
  storyIdentity, setStoryIdentity, currentStamp, getFileBase, setFileBase, behindOtherTab, storedText, noteOtherTabSaved, takeOverFromOtherTab,
} from './scenario.js';
import { migrateScenario } from './migrate.js';
import { fileAccess, remembered, copyStore, STORY_FILE_ON } from './fileAccess.js';
import {
  contentKey, fingerprint, newStoryId, storyOf, sameStamp, judgeVersions, dayOf, dayCopyVerdict, planCopies, copiesFolderName, copyFileName,
  parseCopyFileName, failureKind,
} from './storyRules.js';

/** While only the view has moved (the clock, the camera), the file is rewritten at most this often. */
const VIEW_WRITE_GAP_MS = 60_000;
/** The copies in the folder are brought up to date at most this often (and when the page is put aside). */
const MIRROR_GAP_MS = 60_000;
/** A read or a write of the file that has not finished after this long is given up as stuck. */
let LIMIT_MS = 20_000;
/** A write that takes longer than this shows as "saving…". */
const SLOW_MS = 1500;

/**
 * @typedef {Object} StoryFileState
 * @property {boolean} supported   the browser can save straight to a file
 * @property {boolean} folders     it can also be given a folder
 * @property {string|null} fileName    the story file's name, or null when none is in use
 * @property {string|null} folderName  the granted folder that holds it (copies are written there too), or null
 * @property {'none'|'waiting'|'held'|'saved'|'failed'|'refused'|'question'} status
 *   none: no story file. waiting: a file is remembered, and the browser wants the user's say-so before it is used
 *   again. held: the file may be used, but saving is held by a message on screen or by another tab; nothing is read
 *   or written until that ends. saved: the last write finished and the file holds the story. failed: the last write
 *   did not happen (fileProblem). refused: the browser's permission question was answered no. question: the user
 *   must decide something before the file is written again (question).
 * @property {'asking'|'writing'|null} busy  asking: the browser's own permission question is up. writing: a write has
 *   been under way for more than a moment.
 * @property {number|null} savedAt     when the file was last written by this page (ms)
 * @property {{kind:string, message:string}|null} fileProblem   why the last write to the file failed
 * @property {{full:boolean, message:string}|null} browserProblem  the browser's own storage refused the last save
 * @property {Object|null} question    what is asked: { kind, relation, preferred, browserMayReplace, file, browser }
 *   kind: 'versions' (the file and the story on screen differ) | 'unreadable' (the file is not a story) | 'partial'
 *   (part of the file cannot be read: writing it would drop that part) | 'missing' (the file is not where it was)
 * @property {boolean} behind          another tab has saved a newer story: this page saves nothing
 * @property {boolean} copies          dated copies can be kept in this browser (IndexedDB works)
 * @property {boolean} ready           the remembered file has been looked for (until then nothing is known, and the
 *   label shows nothing rather than "In this browser only" for a moment)
 */
const fresh = () => ({
  supported: false, folders: false, fileName: null, folderName: null, status: 'none', busy: null, savedAt: null,
  fileProblem: null, browserProblem: null, question: null, behind: false, copies: false, ready: false,
});
let state = fresh();
const listeners = new Set();
function set(patch) {
  state = { ...state, ...patch };
  for (const fn of [...listeners]) { try { fn(state); } catch { /* one listener must not stop the others */ } }
}
/** The story file's state, for the interface. */
export const storyFile = {
  get: () => state,
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};

let fileHandle = null;
let folderHandle = null;
/** The file's date and size as this page last read or wrote it (a cheap first look before every write). */
let seen = null;
/** Versions this page tried to write when the write failed or was given up: one of them may have landed all the same. */
let landing = [];
/** The newest document waiting to be written to the file: { doc, stamp }. */
let wanted = null;
let viewTimer = null;
let lastWriteAt = 0;
/** What is on screen is the tool's own example, put there because the browser had no readable story: its fingerprint. */
let standIn = null;
/**
 * Versions the story on screen is known to have grown out of, besides the recorded base: the one found in the browser
 * on opening and each one this page has saved since the file was last written. Any of them may be what the file holds
 * (the page was closed between the file's write and the note of it): the story on screen is a later version of each.
 */
let trail = [];
/** One file operation at a time. */
let chain = Promise.resolve();
const serial = (job) => { const p = chain.then(job, job); chain = p.catch(() => {}); return p; };

/** A promise that gives up after LIMIT_MS with a TimeoutError (the work itself cannot be cancelled, only left). */
function limited(promise) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('It did not finish in time.'), { name: 'TimeoutError' })), LIMIT_MS); timer.unref?.(); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

// ---------------------------------------------------------------------------------------------- reading a story

/** The story in a text: { ok, stamp, scenario, errors, doc } (ok false: not a story this tool can read). */
export function readStory(text) {
  let doc;
  try { doc = JSON.parse(text); } catch (err) { return { ok: false, stamp: null, errors: [`Not a story file: ${err.message}`] }; }
  let res;
  try { res = validateScenario(doc); } catch (err) { return { ok: false, stamp: null, errors: [err.message] }; }
  if (!res.ok) return { ok: false, stamp: null, errors: res.errors };
  return { ok: true, stamp: { ...storyOf(doc), d: fingerprint(contentKey(res.scenario)) }, scenario: res.scenario, errors: res.errors, doc };
}
/** Name, counts and save time of a document, for showing to the user. */
function summaryOf(doc) {
  return {
    name: String(doc?.name ?? ''), objects: Array.isArray(doc?.objects) ? doc.objects.length : 0,
    events: Array.isArray(doc?.events) ? doc.events.length : 0, savedAt: typeof doc?.savedAt === 'string' ? doc.savedAt : null,
  };
}
const pretty = (doc) => JSON.stringify(doc, null, 2);
/** The story on screen as a document with its tag and counter, and its stamp. */
function present() {
  const stamp = currentStamp();
  const doc = { ...serializeScenario(), story: stamp.id ? { id: stamp.id, rev: stamp.rev } : { rev: stamp.rev } };
  return { doc, stamp, text: pretty(doc) };
}
/** Is what is on screen still the tool's own stand-in example (and so not the user's work)? */
const isStandIn = () => standIn != null && currentStamp().d === standIn;

// ---------------------------------------------------------------------------------------------- copies

/** What is known of each copy kept in the browser (everything but its text). */
let copyIndex = [];
let mirrorTimer = null;
/** id -> what was written into the folder during this visit. */
const mirrored = new Map();

const metaOf = (rec) => ({
  id: rec.id, kind: rec.kind, day: rec.day, at: rec.at, keptAt: rec.keptAt ?? rec.at, label: rec.label ?? '', name: rec.name, objects: rec.objects,
  events: rec.events, stamp: rec.stamp ?? null,
});

function makeRecord(kind, id, text, at, label) {
  const read = readStory(text);
  const s = read.ok ? summaryOf(read.doc) : { name: '', objects: 0, events: 0 };
  const now = new Date().toISOString();
  return { id, kind, day: dayOf(at), at: new Date(at).toISOString(), keptAt: now, label, name: s.name, objects: s.objects, events: s.events, stamp: read.stamp, text };
}

/**
 * Store a copy and CHECK it: the record is read back and its text compared. Only then are older copies let go, and
 * never the one just kept (the "before" copies go by when they were kept).
 * @returns {Promise<boolean>} true only when the copy is in the store, whole
 */
async function putChecked(rec) {
  if (!(await copyStore.put(rec))) return false;
  const back = await copyStore.one(rec.id);
  if (!back || back.text !== rec.text) return false;
  copyIndex = [...copyIndex.filter((c) => c.id !== rec.id), metaOf(rec)];
  const { drop } = planCopies(copyIndex);
  for (const id of drop) { if (id === rec.id) continue; await copyStore.del(id); mirrored.delete(id); copyIndex = copyIndex.filter((c) => c.id !== id); }
  scheduleMirror();
  return true;
}

/**
 * Keep a text as a copy of its own, outside the daily ones (before going back, before a file's version is used, …),
 * and check that it is kept. A story that is already among these copies is not stored twice: its copy is renewed, so
 * that it counts as kept now.
 * @returns {Promise<boolean>} true only when the text is safely among the copies
 */
export async function keepBefore(text, label, kind = 'before') {
  const now = new Date();
  const d = readStory(text).stamp?.d ?? null;
  let id = null;
  if (d) id = copyIndex.find((c) => c.kind === kind && c.stamp?.d === d)?.id ?? null;
  else id = (await copyStore.all()).find((c) => c.kind === kind && c.text === text)?.id ?? null;
  return putChecked(makeRecord(kind, id ?? `${kind}:${now.toISOString()}:${(copySeq++).toString(36)}`, text, now, label));
}
let copySeq = 0;

/**
 * The story on screen is about to be replaced as a whole: keep it as a copy first, checked.
 * @returns {Promise<{kept:boolean, text:string}>} kept false: no copy could be made (the caller must not go on unless
 *   the user has the text some other way). The tool's own stand-in example needs no keeping and counts as kept.
 */
export async function keepPresentStory(label) {
  const { text } = present();
  if (isStandIn() || savingHeld()) return { kept: true, text }; // what is on screen is only the stand-in, not the user's
  return { kept: await keepBefore(text, label).catch(() => false), text };
}

/** The story as it is now, for the dated copy of today (see dayCopyVerdict). */
async function noteDayCopy(doc, stamp, when = new Date()) {
  if (!stamp?.d) return;
  const day = dayOf(when);
  const { action, id } = dayCopyVerdict({ stamp, day, copies: copyIndex });
  if (action === 'nothing' || action === 'older') return;
  if (action === 'other') {
    // the day's copy is another story: it is set aside (checked) before this one takes the day
    const old = await copyStore.one(id);
    const twin = old ? copyIndex.find((c) => c.kind === 'before' && c.stamp?.d && c.stamp.d === old.stamp?.d) : null;
    if (old && !(await keepBefore(old.text, twin?.label || 'The story that was here earlier that day'))) return;
  }
  await putChecked(makeRecord('day', id, pretty(doc), when, ''));
}
let copying = Promise.resolve();
/** Dated copies are made one after another, in the order of the saves. */
const queueDayCopy = (doc, stamp) => { copying = copying.then(() => noteDayCopy(doc, stamp)).catch(() => {}); };

function scheduleMirror() {
  if (!folderHandle || mirrorTimer) return;
  mirrorTimer = setTimeout(() => { mirrorTimer = null; serial(mirrorCopies); }, MIRROR_GAP_MS);
  mirrorTimer.unref?.(); // (Node, in the unit tests: a waiting timer must not keep the test alive)
}

/** Write the copies kept in the browser into the sub-folder beside the story file, and drop dated files past the limit. */
async function mirrorCopies() {
  if (!folderHandle || !state.fileName || state.status !== 'saved') return;
  try {
    const sub = await limited(fileAccess.dirIn(folderHandle, copiesFolderName(state.fileName), true));
    const all = await copyStore.all();
    const present_ = new Set(await limited(fileAccess.list(sub)));
    for (const rec of all) {
      const name = copyFileName(state.fileName, rec);
      const mark = rec.stamp?.d ?? rec.keptAt ?? rec.at;
      if (mirrored.get(rec.id) === mark && present_.has(name)) continue;
      // a copy that is already there under this name and is not today's is left alone: it may have come from another computer
      if (present_.has(name) && !(rec.kind === 'day' && rec.day === dayOf(new Date()))) { mirrored.set(rec.id, mark); continue; }
      const fh = await fileAccess.fileIn(sub, name, true);
      await limited(fileAccess.write(fh, rec.text));
      mirrored.set(rec.id, mark);
      present_.add(name);
    }
    // only dated copies of this story, written under this tool's own naming, are ever removed
    const days = [...present_].map((name) => ({ name, parsed: parseCopyFileName(state.fileName, name) })).filter((f) => f.parsed?.kind === 'day');
    const { drop } = planCopies(days.map((f) => ({ id: f.name, kind: 'day', day: f.parsed.day, at: f.parsed.day })));
    for (const name of drop) await fileAccess.remove(sub, name);
  } catch { /* the copies stay in the browser; the story file's own failures are reported by the write itself */ }
}

/**
 * Every earlier copy there is: those kept in the browser and, when a folder is granted, the files beside the story
 * file (which may include copies made on another computer). Newest first.
 */
export async function listCopies() {
  await copying;
  const out = new Map(copyIndex.map((c) => [c.id, { ...c, where: 'browser' }]));
  if (folderHandle && state.fileName && state.status === 'saved') {
    try {
      const sub = await limited(fileAccess.dirIn(folderHandle, copiesFolderName(state.fileName), false));
      for (const name of sub ? await limited(fileAccess.list(sub)) : []) {
        const p = parseCopyFileName(state.fileName, name);
        if (!p) continue;
        const id = p.kind === 'day' ? `day:${p.day}` : `folder:${name}`;
        const twin = p.kind === 'day' ? out.get(id) : [...out.values()].find((c) => c.kind === 'before' && copyFileName(state.fileName, c) === name);
        if (twin) { twin.where = 'both'; twin.file = name; continue; }
        let s = { name: '', objects: 0, events: 0 };
        try { const got = await limited(fileAccess.read(await fileAccess.fileIn(sub, name))); s = summaryOf(JSON.parse(got.text)); } catch { continue; }
        out.set(id, { id, kind: p.kind, day: p.day, at: p.at ?? `${p.day}T23:59:59`, keptAt: p.at ?? `${p.day}T23:59:59`, label: '', ...s, where: 'folder', file: name });
      }
    } catch { /* the folder cannot be read just now: the browser's copies are listed */ }
  }
  const when = (c) => (c.kind === 'day' ? `${c.day}T23:59:59.999Z` : new Date(c.keptAt ?? c.at).toISOString());
  return [...out.values()].sort((a, b) => (when(a) < when(b) ? 1 : when(a) > when(b) ? -1 : 0));
}

/** The text of one copy from listCopies(), or null when it cannot be read any more. */
export async function copyText(entry) {
  if (entry.where !== 'folder') {
    const rec = await copyStore.one(entry.id);
    if (rec) return rec.text;
  }
  if (entry.file && folderHandle) {
    try {
      const sub = await limited(fileAccess.dirIn(folderHandle, copiesFolderName(state.fileName), false));
      return (await limited(fileAccess.read(await fileAccess.fileIn(sub, entry.file)))).text;
    } catch { return null; }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------- writing the file

function fail(err) {
  set({ status: 'failed', busy: null, fileProblem: { kind: failureKind(err), message: String(err?.message ?? err ?? '') } });
}

/** Put a question to the user: nothing is written to the file until it is answered. */
function ask(kind, got, judged = {}) {
  wanted = null;
  const read = got ? readStory(got.text) : { ok: false, errors: [] };
  const mine = present();
  set({
    status: 'question', busy: null,
    question: {
      kind, relation: judged.relation ?? kind, preferred: judged.preferred ?? null, browserMayReplace: judged.browserMayReplace ?? !isStandIn(),
      standIn: isStandIn(),
      file: got ? { text: got.text, modified: got.modified, readable: read.ok, skipped: read.ok ? read.errors : [], rev: read.stamp?.rev ?? null, tagged: !!read.stamp?.id, ...summaryOf(read.ok ? read.doc : null) } : null,
      browser: { ...summaryOf(mine.doc), rev: mine.stamp.rev, tagged: !!mine.stamp.id },
    },
  });
}

/**
 * Look at the file and decide (judgeVersions) what may be done with it.
 * @returns {Promise<{go:'write'|'same'|'asked'|'failed', got?:Object, fileStamp?:Object}>} asked: a question has been
 *   put and nothing may be written; failed: the file could not be read (reported).
 */
async function look(mine) {
  let got;
  try { got = await limited(fileAccess.read(fileHandle)); } catch (err) {
    if (failureKind(err) === 'missing') { ask('missing', null, { browserMayReplace: !isStandIn() }); return { go: 'asked' }; }
    fail(err);
    return { go: 'failed' };
  }
  seen = { modified: got.modified, size: got.size };
  if (got.text.trim() === '') {
    // an empty file holds nothing that could be lost; but the stand-in example is not what belongs in it
    if (isStandIn()) { ask('unreadable', got, { browserMayReplace: false }); return { go: 'asked' }; }
    return { go: 'write', got, fileStamp: null };
  }
  const read = readStory(got.text);
  if (!read.ok) { ask('unreadable', got, judgeVersions({ file: null, mine, standIn: isStandIn() })); return { go: 'asked' }; }
  // one of this page's own writes that was given up, or reported an error, has landed after all: it is the base
  if (landing.some((s) => sameStamp(s, read.stamp))) setFileBase(read.stamp);
  const judged = judgeVersions({ file: read.stamp, mine, bases: [getFileBase(), ...trail], standIn: isStandIn() });
  if (judged.action === 'ask') { ask('versions', got, judged); return { go: 'asked' }; }
  if (read.errors.length) {
    // part of the file cannot be read by this tool: writing the story back would drop that part for good
    ask('partial', got, { relation: 'partial', browserMayReplace: true });
    return { go: 'asked' };
  }
  if (judged.action === 'same') {
    // the same story: take over the file's tag and the higher counter, so that both go on from one version
    const me = storyIdentity();
    setStoryIdentity({ id: read.stamp.id ?? me.id, rev: Math.max(read.stamp.rev, me.rev), d: read.stamp.d });
    setFileBase({ ...read.stamp });
    return { go: 'same', got, fileStamp: read.stamp };
  }
  return { go: 'write', got, fileStamp: read.stamp };
}

/**
 * Write a document to the story file. "Saved" is set only when the write has finished; a write that does not finish
 * in LIMIT_MS is given up and reported, so that whatever comes next is not held up behind it.
 * @returns {Promise<boolean>} true when the file now holds the document
 */
async function writeFile(doc, stamp) {
  const slow = setTimeout(() => set({ busy: 'writing' }), SLOW_MS);
  slow.unref?.();
  try {
    const st = await limited(fileAccess.write(fileHandle, pretty(doc)));
    seen = { modified: st.modified, size: st.size };
    setFileBase(stamp);
    landing = [];
    trail = [stamp];
    lastWriteAt = Date.now();
    set({ status: 'saved', busy: null, savedAt: lastWriteAt, fileProblem: null, question: null });
    return true;
  } catch (err) {
    landing = [...landing.slice(-5), stamp]; // it may have reached the disk all the same: recognised at the next look
    seen = null;
    fail(err);
    return false;
  } finally { clearTimeout(slow); }
}

/**
 * The story on screen with a tag: a story gets its tag when it first goes into a file. Where the file it is about to
 * be written to already has one (`fileId`), it takes that one: it is the same story going on.
 */
function tagged(fileId = null) {
  const me = storyIdentity();
  if (me.id == null) {
    const id = fileId ?? newStoryId();
    setStoryIdentity({ ...me, id });
    // dated copies of this very story (the same fingerprint), made before it had a tag, are the same story: say so,
    // or the next change would take them for another story's
    const d = currentStamp().d;
    copying = copying.then(async () => {
      for (const c of copyIndex.filter((x) => x.kind === 'day' && x.stamp && x.stamp.id == null && (x.stamp.d === d || x.stamp.d === me.d))) {
        const rec = await copyStore.one(c.id);
        if (rec && (await copyStore.put({ ...rec, stamp: { ...rec.stamp, id } }))) c.stamp = { ...c.stamp, id };
      }
    }).catch(() => {});
  }
  return present();
}

/**
 * The ordinary save: look at the file first (its date and size; its content if those are not as this page left
 * them), and write only if it holds exactly the version the story on screen grew out of.
 */
async function saveToTheFile({ doc, stamp }) {
  if (savingHeld() || behindOtherTab()) return false;
  try {
    let known = false;
    if (seen && getFileBase()) {
      try { const st = await limited(fileAccess.stat(fileHandle)); known = st.modified === seen.modified && st.size === seen.size; } catch (err) { if (failureKind(err) !== 'missing') throw err; }
    }
    if (!known) {
      const found = await look(stamp);
      if (found.go === 'asked' || found.go === 'failed') return false;
      if (found.go === 'same') { set({ status: 'saved', fileProblem: null, question: null }); return true; }
      // a story without a tag going into a file that has one: it takes the file's, and is saved again with it
      if (stamp.id == null && found.fileStamp?.id) { tagged(found.fileStamp.id); saveNow(); return false; }
    }
    return await writeFile(doc, stamp);
  } catch (err) {
    fail(err);
    return false;
  }
}

const canWrite = () => !!fileHandle && (state.status === 'saved' || state.status === 'failed');

async function pump() {
  while (wanted && canWrite()) {
    const next = wanted;
    wanted = null;
    await saveToTheFile(next);
  }
}

/** Told about every save to the browser's storage (scenario.js saveNow), whether it worked or not. */
function handleSave(what) {
  if (what.behind) { if (!state.behind) set({ behind: true }); return; }
  const { ok, error, doc, stamp } = what;
  trail = [...trail.slice(-40), stamp];
  const full = !ok && /quota|exceeded|full/i.test(`${error?.name ?? ''} ${error?.message ?? ''}`);
  if (ok ? state.browserProblem : !state.browserProblem) set({ browserProblem: ok ? null : { full, message: String(error?.message ?? '') } });
  queueDayCopy(doc, stamp);
  // saving was held when the file was last looked at (a message was on screen): it is met now
  if (state.status === 'held' && !savingHeld()) { serial(meet); return; }
  if (!canWrite()) return;
  if (stamp.id == null) {
    // A story without a tag (opened from a file that has none): while the file holds this very story there is nothing
    // to write, so a file that is merely opened is not rewritten. Once the story changes it gets its tag and is saved again.
    if (getFileBase()?.d === stamp.d) return;
    serial(async () => { tagged(); saveNow(); });
    return;
  }
  // Only the view moved (the clock is running, the camera turned): no need to rewrite the file every few seconds.
  if (state.status === 'saved' && sameStamp(stamp, getFileBase()) && Date.now() - lastWriteAt < VIEW_WRITE_GAP_MS) {
    wanted = { doc, stamp };
    if (!viewTimer) { viewTimer = setTimeout(() => { viewTimer = null; serial(pump); }, VIEW_WRITE_GAP_MS - (Date.now() - lastWriteAt)); viewTimer.unref?.(); }
    return;
  }
  wanted = { doc, stamp };
  serial(pump);
}

/** Write what is waiting, now (the page is being put aside or closed). Nothing is saved that this page did not change. */
function flush() {
  if (viewTimer) { clearTimeout(viewTimer); viewTimer = null; }
  if (wanted) serial(pump);
  if (mirrorTimer) { clearTimeout(mirrorTimer); mirrorTimer = null; serial(mirrorCopies); }
}

// ---------------------------------------------------------------------------------------------- meeting the file

/**
 * The file may be used (permission is there): look at it and carry on, write, or ask. Not while saving is held or
 * another tab has the newer story: then the file is left alone until that has ended.
 */
async function meet() {
  if (!fileHandle) return;
  if (savingHeld() || behindOtherTab()) { set({ status: 'held', busy: null }); return; }
  const mine = present();
  const found = await look(mine.stamp);
  if (found.go === 'asked' || found.go === 'failed') return;
  if (found.go === 'same') {
    lastWriteAt = Date.now(); // (in step with the file: the moving clock alone does not rewrite it for a minute)
    set({ status: 'saved', busy: null, savedAt: found.got.modified, fileProblem: null, question: null });
    serial(mirrorCopies);
    return;
  }
  // The file holds exactly what the story on screen grew out of. If this version of the tool has corrected positions
  // in the story since, the file's text is the last one from before that: it is kept (checked) before it is replaced.
  if (found.got && found.got.text.trim() !== '' && Number(readStory(found.got.text).doc?.ephemeris ?? 1) < Number(mine.doc.ephemeris ?? 1)) {
    if (!(await keepBefore(found.got.text, `${state.fileName} as it was before the positions in it were corrected (a record: opened here, its trips are worked out again and it gives the new dates)`))) {
      ask('versions', found.got, { relation: 'no-copy', preferred: null, browserMayReplace: true });
      return;
    }
  }
  set({ status: 'saved' });
  if (storyIdentity().id == null && found.fileStamp?.id) tagged(found.fileStamp.id); // (the same story: it takes the file's tag)
  saveNow(); // (what this page has changed and not yet saved goes into the browser's copy first, as always)
  const now = tagged();
  if (await writeFile(now.doc, now.stamp)) serial(mirrorCopies);
}

// ---------------------------------------------------------------------------------------------- the user's actions

/**
 * "Save to a file…": ask where, write the story there, and remember the file. Must follow a click.
 * If the chosen file already holds something, that is kept as a copy first (checked).
 * @param {{withoutCopy?:boolean}} [o] withoutCopy: the user has been offered what the file holds as a download and
 *   said to go ahead (see noCopy below); the file last chosen is used, without asking where again
 * @returns {Promise<{ok:boolean, cancelled?:boolean, remembered?:boolean, message?:string, noCopy?:boolean, text?:string}>}
 *   message: why no file could be chosen at all. noCopy: the chosen file holds something and no copy of it could be
 *   kept: nothing was written; `text` is what it holds.
 */
let pendingSave = null;
export function saveToFile({ withoutCopy = false } = {}) {
  return serial(async () => {
    saveNow();
    let h = withoutCopy ? pendingSave : null;
    if (!h) {
      // (the dialog itself could not be shown, or the browser refused the place chosen: said by the caller, in words)
      try { h = await fileAccess.pickSave(exportFileName(serializeScenario().name)); } catch (err) { return { ok: false, message: String(err?.message ?? err ?? '') }; }
      if (!h) return { ok: false, cancelled: true };
    }
    pendingSave = null;
    // what the chosen file holds now, if anything, is about to be replaced by another story: keep it first
    let old = null;
    try { old = await limited(fileAccess.read(h)); } catch { /* a new file */ }
    if (old && old.text.trim() !== '' && readStory(old.text).stamp?.d !== currentStamp().d && !withoutCopy) {
      const name = fileAccess.name(h);
      if (!(await keepBefore(old.text, `${name} as it was before another story was saved over it`, readStory(old.text).ok ? 'before' : 'damaged'))) {
        pendingSave = h;
        return { ok: false, noCopy: true, text: old.text, name };
      }
    }
    fileHandle = h; folderHandle = null; seen = null; wanted = null; landing = [];
    mirrored.clear();
    await remembered.del('folder');
    const kept = (await remembered.set('file', h)) === true;
    // (not "saved" until the write has finished: until then the label says that it is being saved)
    set({ fileName: fileAccess.name(h), folderName: null, status: 'none', question: null, fileProblem: null, busy: 'writing', savedAt: null });
    const now = tagged();
    const ok = await writeFile(now.doc, now.stamp);
    if (ok) saveNow();
    return { ok, remembered: kept };
  });
}

/**
 * "Open a story file…", first half: ask which file and read it. Must follow a click. Nothing is changed yet.
 * @returns {Promise<{ok:boolean, cancelled?:boolean, errors?:string[], pick?:Object}>}
 *   pick: { handle, name, text, modified, summary, skipped, older } (skipped: parts of the file that cannot be read;
 *   older: the file was saved before the positions were corrected, so its trips will be worked out again)
 */
export async function pickStoryFile() {
  let h;
  try { h = await fileAccess.pickOpen(); } catch (err) { return { ok: false, errors: [String(err?.message ?? err)] }; }
  if (!h) return { ok: false, cancelled: true };
  let got;
  try { got = await limited(fileAccess.read(h)); } catch (err) { return { ok: false, errors: [`The file could not be read: ${err?.message ?? err}`] }; }
  const read = readStory(got.text);
  if (!read.ok) return { ok: false, errors: read.errors };
  const older = migrateScenario(read.scenario).migrated;
  return { ok: true, pick: { handle: h, name: fileAccess.name(h), text: got.text, modified: got.modified, size: got.size, summary: summaryOf(read.doc), skipped: read.errors, older } };
}

/**
 * "Open a story file…", second half, after the user has agreed: the story on screen is kept as a copy (checked), the
 * file's story takes its place, and the file becomes the story file. Must follow a click (the browser is asked for
 * permission to write to the file).
 *   - A file with parts that cannot be read, and a file from before the positions were corrected, have their original
 *     text kept as a copy first (checked): writing the story back would change the file.
 *   - A file with parts that cannot be read is not written to until the user agrees (the question 'partial').
 * @param {Object} pick from pickStoryFile
 * @param {{beforeLabel:string, withoutCopy?:boolean}} o
 * @returns {Promise<{ok:boolean, noCopy?:boolean, text?:string, what?:'screen'|'file', report?:Object|null, mayWrite?:boolean, errors?:string[]}>}
 *   noCopy: a copy could not be kept (of the story on screen, or of the file's original text): nothing was changed
 */
export function adoptStoryFile(pick, { beforeLabel, withoutCopy = false } = {}) {
  return serial(async () => {
    const read = readStory(pick.text);
    if (!read.ok) return { ok: false, errors: read.errors };
    if (!withoutCopy) {
      const mine = await keepPresentStory(beforeLabel);
      if (!mine.kept) return { ok: false, noCopy: true, text: mine.text, what: 'screen' };
      if ((pick.skipped.length || pick.older) && !(await keepBefore(pick.text, pick.older
        ? `${pick.name} as it was before it was opened here (a record: opened here, its trips are worked out again and it gives the new dates)`
        : `${pick.name} as it was before it was opened here, with the parts that could not be read`))) return { ok: false, noCopy: true, text: pick.text, what: 'file' };
    }
    let answer = 'denied';
    set({ busy: 'asking' });
    try { answer = await fileAccess.permission(pick.handle); if (answer !== 'granted') answer = await fileAccess.ask(pick.handle); } catch { answer = 'denied'; }
    const res = putOnScreen(read, pick.text, {
      original: pick.older ? { text: pick.text, label: `the file “${pick.name}” as it was before it was opened here. The file itself now holds the story with the corrected dates`, fileName: pick.name.replace(/(\.solarsystem)?\.json$/i, '') + '-before-position-correction.json' } : null,
    });
    fileHandle = pick.handle; folderHandle = null; wanted = null; landing = []; trail = [];
    seen = { modified: pick.modified, size: pick.size };
    mirrored.clear();
    await remembered.del('folder');
    await remembered.set('file', pick.handle);
    // the story on screen is the file's version (plus, perhaps, the correction of positions): the file is its base
    setFileBase(read.stamp);
    lastWriteAt = Date.now(); // (a file that is merely opened is not rewritten: only a change to the story writes it)
    set({ fileName: pick.name, folderName: null, question: null, fileProblem: null, busy: null, status: answer === 'granted' ? 'saved' : 'refused', savedAt: answer === 'granted' ? pick.modified : null });
    if (answer === 'granted') {
      if (pick.skipped.length) ask('partial', { text: pick.text, modified: pick.modified }, { relation: 'partial', browserMayReplace: true });
      else saveNow(); // (the file is written only if the story differs from what it holds: after a correction of positions)
    }
    return { ...res, mayWrite: answer === 'granted' && !pick.skipped.length, partial: pick.skipped.length > 0 };
  });
}

/**
 * "Keep saving to …": the remembered file needs the user's say-so again. Must follow a click; the browser then
 * asks its own question. One question only: where a folder was granted, the folder is asked for and the story file
 * is reached through it.
 */
export function keepSaving() {
  return serial(async () => {
    if (!fileHandle) return false;
    let answer = 'denied';
    set({ busy: 'asking' });
    try { answer = await fileAccess.ask(folderHandle ?? fileHandle); } catch { answer = 'denied'; }
    if (answer !== 'granted') { set({ status: 'refused', busy: null }); return false; }
    await reachThroughFolder();
    set({ fileProblem: null, busy: null });
    await meet();
    return true;
  });
}

async function reachThroughFolder() {
  if (!folderHandle || !state.fileName) return;
  try { fileHandle = await fileAccess.fileIn(folderHandle, state.fileName, true); } catch { /* the remembered handle is used as it is */ }
}

/** "Try again" after a failed write. Must follow a click when the failure was a matter of permission. */
export function retrySave() {
  if (state.fileProblem?.kind === 'permission' || state.status === 'refused' || state.status === 'waiting') return keepSaving();
  return serial(async () => { if (!fileHandle) return false; set({ status: 'failed' }); saveNow(); return saveToTheFile(tagged()); });
}

/**
 * Answer a question.
 *   'file': the file's story replaces the one on screen (which is kept as a copy first, checked).
 *   'browser': the story on screen is written over the file (whose text is kept as a copy first, checked). Only where
 *     the question offers it; also the answer "write it again" when the file is missing and "write to it anyway" when
 *     part of it cannot be read.
 * The file is read again first: if it is no longer what the question showed, nothing is done and the question is put
 * afresh ({ changed: true }).
 * @returns {Promise<{ok:boolean, changed?:boolean, noCopy?:boolean, text?:string, what?:'screen'|'file', report?:Object|null, errors?:string[]}>}
 */
export function answerQuestion(choice, { withoutCopy = false } = {}) {
  return serial(async () => {
    const q = state.question;
    if (!q) return { ok: false };
    if (savingHeld() || behindOtherTab()) return { ok: false };
    // ---- the file as it is NOW (it may have changed while the question was open)
    let got = null;
    try { got = await limited(fileAccess.read(fileHandle)); } catch (err) { if (failureKind(err) !== 'missing') { fail(err); return { ok: false }; } }
    if ((got?.text ?? null) !== (q.file?.text ?? null)) {
      seen = null;
      set({ status: 'saved', question: null });
      const found = await look(present().stamp);
      if (found.go === 'write' || found.go === 'same') { set({ status: 'saved' }); if (found.go === 'write') { const now = tagged(); await writeFile(now.doc, now.stamp); saveNow(); } }
      return { ok: false, changed: true };
    }
    const read = got ? readStory(got.text) : { ok: false };
    if (choice === 'file') {
      if (!read.ok) return { ok: false, errors: read.errors ?? ['The file cannot be read as a story.'] };
      if (!withoutCopy) {
        const mine = await keepPresentStory('This browser\'s version, before the story file\'s version was used instead');
        if (!mine.kept) return { ok: false, noCopy: true, text: mine.text, what: 'screen' };
        const older = migrateScenario(read.scenario).migrated;
        if ((older || read.errors.length) && !(await keepBefore(got.text, `${state.fileName} as it was before its story was put on screen${older ? ' (a record: opened here, its trips are worked out again and it gives the new dates)' : ''}`))) return { ok: false, noCopy: true, text: got.text, what: 'file' };
      }
      const older = migrateScenario(read.scenario).migrated;
      const res = putOnScreen(read, got.text, {
        original: older ? { text: got.text, label: `the file “${state.fileName}” as it was before this. The file itself now holds the story with the corrected dates`, fileName: `${state.fileName.replace(/(\.solarsystem)?\.json$/i, '')}-before-position-correction.json` } : null,
      });
      setFileBase(read.stamp);
      trail = [];
      seen = { modified: got.modified, size: got.size };
      lastWriteAt = Date.now();
      set({ status: 'saved', question: null, savedAt: got.modified, fileProblem: null });
      if (read.errors.length) ask('partial', got, { relation: 'partial', browserMayReplace: true });
      else saveNow();
      return res;
    }
    // ---- 'browser': what is on screen goes into the file
    if (!q.browserMayReplace || isStandIn()) return { ok: false };
    if (got && got.text.trim() !== '' && !withoutCopy) {
      const label = read.ok ? `${state.fileName} as it was before this browser's version replaced it` : `The text of ${state.fileName}, which could not be read as a story`;
      if (!(await keepBefore(got.text, label, read.ok ? 'before' : 'damaged'))) return { ok: false, noCopy: true, text: got.text, what: 'file' };
    }
    // the version written is later than both: the file's tag (if it has one) and a counter past the two
    const me = storyIdentity();
    setStoryIdentity({ id: (read.ok ? read.stamp.id : null) ?? me.id ?? newStoryId(), rev: Math.max(me.rev, read.ok ? read.stamp.rev : 0), d: null });
    set({ status: 'failed', question: null });
    saveNow();
    const now = tagged();
    const ok = await writeFile(now.doc, now.stamp);
    if (ok) saveNow();
    return { ok };
  });
}

/** "Stop saving to this file": the file stays exactly as it is; the tool forgets it. */
export function stopUsingFile() {
  return serial(async () => {
    fileHandle = null; folderHandle = null; seen = null; wanted = null; landing = []; pendingSave = null;
    mirrored.clear();
    setFileBase(null);
    // (a build without the story file never looks at what an earlier build remembered, and so never forgets it either)
    if (STORY_FILE_ON) { await remembered.del('file'); await remembered.del('folder'); await remembered.del('synced'); }
    set({ fileName: null, folderName: null, status: 'none', busy: null, fileProblem: null, question: null, savedAt: null });
    return true;
  });
}

/**
 * The story on screen is about to be replaced by ANOTHER story (a new empty one, the example, an import): the present
 * file is let go at once, before the new story's first save, so that the other story can never go into it. The file
 * stays exactly as it is.
 */
export function letFileGo() {
  fileHandle = null; folderHandle = null; seen = null; wanted = null; landing = [];
  setFileBase(null);
  if (state.fileName) set({ fileName: null, folderName: null, status: 'none', busy: null, fileProblem: null, question: null, savedAt: null });
  return stopUsingFile();
}

/**
 * "Keep the earlier copies in the story's folder too…": ask for the folder that holds the story file. Must follow a
 * click. From then on the copies are also written as ordinary files in a sub-folder there.
 * @returns {Promise<{ok:boolean, cancelled?:boolean, reason?:'not-the-folder'|'failed', message?:string}>}
 */
export function chooseFolder() {
  return serial(async () => {
    if (!fileHandle || !fileAccess.folders()) return { ok: false, reason: 'failed' };
    let dir;
    try { dir = await fileAccess.pickFolder(fileHandle); } catch (err) { return { ok: false, reason: 'failed', message: String(err?.message ?? err) }; }
    if (!dir) return { ok: false, cancelled: true };
    if (!(await fileAccess.holds(dir, fileHandle))) return { ok: false, reason: 'not-the-folder' };
    folderHandle = dir;
    await remembered.set('folder', dir);
    await reachThroughFolder();
    set({ folderName: fileAccess.name(dir) });
    mirrored.clear();
    await mirrorCopies();
    return { ok: true };
  });
}

/** Put a story that has been read on screen; positions are corrected as for an imported file. */
function putOnScreen(read, text, { original = null, keepTag = null } = {}) {
  const mig = migrateScenario(read.scenario);
  applyScenario(mig.scenario, 'replace');
  standIn = null;
  // which version it is: the text's own tag and counter (or, when going back within one story, that story's), with the
  // fingerprint of the text as read, so that the next save counts one up only if the story has changed since
  setStoryIdentity(keepTag ?? { ...read.stamp });
  releaseDamaged();
  const report = mig.migrated
    ? { from: mig.from, changes: mig.changes, kept: mig.kept, moved: mig.moved, resized: mig.resized, events: mig.events, touched: mig.touched, backedUp: false, copyStored: true, source: 'import', ...(original ? { original } : {}) }
    : null;
  return { ok: true, report, skipped: read.errors };
}

/**
 * "Go back to an earlier copy…": put the copy on screen in place of the present story, which is kept as a copy first
 * (checked). It stays the same story for the file: the copy's content becomes the next version, so the story file
 * follows without a question.
 * @returns {Promise<{ok:boolean, noCopy?:boolean, text?:string, errors?:string[], report?:Object|null, skipped?:string[]}>}
 */
export function replaceStory(text, beforeLabel, { withoutCopy = false } = {}) {
  return serial(async () => {
    const read = readStory(text);
    if (!read.ok) return { ok: false, errors: read.errors };
    if (!withoutCopy) {
      const mine = await keepPresentStory(beforeLabel);
      if (!mine.kept) return { ok: false, noCopy: true, text: mine.text, what: 'screen' };
    }
    const me = storyIdentity();
    const res = putOnScreen(read, text, { keepTag: { id: me.id ?? read.stamp.id, rev: Math.max(me.rev, read.stamp.rev), d: null } });
    saveNow();
    return res;
  });
}

// ---------------------------------------------------------------------------------------------- another tab

/**
 * Another tab has saved a newer story and this page is to load it: what this page has that the other does not is kept
 * as a copy first (checked). The caller then reloads the page.
 * @returns {Promise<{kept:boolean, text:string}>}
 */
export async function keepMineBeforeLoadingOther() {
  const mine = present();
  const other = readStory(storedText() ?? '');
  if (other.ok && other.stamp.d === mine.stamp.d) return { kept: true, text: mine.text };
  if (isStandIn()) return { kept: true, text: mine.text };
  return { kept: await keepBefore(mine.text, 'This tab\'s version, before the story saved from another tab was loaded').catch(() => false), text: mine.text };
}

/**
 * "Keep this tab's version instead": what the other tab saved is kept as a copy first (checked); then this page's
 * story takes its place in the browser, as the later version.
 * @returns {Promise<{ok:boolean, noCopy?:boolean, text?:string}>}
 */
export function keepThisTabInstead({ withoutCopy = false } = {}) {
  return serial(async () => {
    const other = storedText();
    if (other && !withoutCopy && !(await keepBefore(other, 'The story saved from another tab, before this tab\'s version replaced it', readStory(other).ok ? 'before' : 'damaged'))) return { ok: false, noCopy: true, text: other };
    takeOverFromOtherTab();
    set({ behind: false });
    if (state.status === 'held') await meet();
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
/**
 * For the unit tests: forget everything this page holds in memory, as closing and reopening the page does. What is
 * remembered in IndexedDB and what is on the (pretend) disk stay, exactly as between two real visits.
 */
export function _forgetForTests() {
  fileHandle = null; folderHandle = null; seen = null; wanted = null; landing = []; trail = []; lastWriteAt = 0; copyIndex = []; standIn = null; pendingSave = null;
  if (viewTimer) clearTimeout(viewTimer);
  if (mirrorTimer) clearTimeout(mirrorTimer);
  viewTimer = null; mirrorTimer = null; mirrored.clear(); started = false; chain = Promise.resolve(); copying = Promise.resolve();
  LIMIT_MS = 20_000;
  state = fresh();
}

/**
 * Start: listen to every save, keep the story as it was found among the copies, and look for a remembered file.
 * @param {{status:'none'|'loaded'|'damaged', raw?:string, skipped?:string[]}} stored what scenario.js found in the
 *   browser's storage (loadStored)
 */
export async function startStoryFile(stored = { status: 'none' }) {
  if (started) return;
  started = true;
  set({ supported: fileAccess.supported(), folders: fileAccess.supported() && fileAccess.folders(), behind: behindOtherTab() });
  // with no readable story in the browser, what is on screen is the tool's own example: it is nobody's work
  standIn = stored.status === 'loaded' ? null : currentStamp().d;
  if (!listening) onSave(handleSave);
  if (typeof window !== 'undefined' && !listening) {
    // another tab or window (this tool, its other edition, or an older copy of the tool) has saved the same story
    window.addEventListener('storage', (ev) => { if (ev.key === STORAGE_KEY) noteOtherTabSaved(); });
    // (No save here: a tab that has changed nothing writes nothing. Only what this page itself has waiting is written.)
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
    window.addEventListener('pagehide', flush);
  }
  listening = true;

  // ---- copies: what the browser's storage held on arrival is the story as it was last left
  const all = await copyStore.all();
  copyIndex = all.map(metaOf);
  set({ copies: await copyStore.available() });
  if (stored.raw && (stored.status === 'damaged' || stored.skipped?.length)) {
    await keepBefore(stored.raw, stored.status === 'damaged' ? 'The text in the browser\'s storage, which could not be read as a story' : 'The text in the browser\'s storage, part of which could not be read', 'damaged');
  } else if (stored.status === 'loaded' && stored.raw) {
    const found = readStory(stored.raw);
    if (found.ok) trail = [found.stamp];
    if (found.ok && !copyIndex.some((c) => c.stamp?.d === found.stamp.d)) {
      const when = Number.isNaN(Date.parse(found.doc.savedAt ?? '')) ? new Date() : new Date(found.doc.savedAt);
      const corrected = found.stamp.d !== currentStamp().d;
      const { action, id } = dayCopyVerdict({ stamp: found.stamp, day: dayOf(when), copies: copyIndex });
      // Start-up never puts a story over a dated copy that holds something else or something later: it goes beside it.
      if (action === 'write' && !corrected) await putChecked(makeRecord('day', id, stored.raw, when, ''));
      else await keepBefore(stored.raw, corrected
        ? 'As it was saved, before the positions in it were corrected (a record: opened here, its trips are worked out again and it gives the new dates)'
        : 'As it was found in this browser on opening');
    }
    const now = present();
    queueDayCopy(now.doc, now.stamp);
  }

  // ---- the remembered file
  if (!state.supported) { set({ ready: true }); return; }
  fileHandle = (await remembered.get('file')) ?? null;
  if (!fileHandle) { set({ ready: true }); return; }
  folderHandle = (await remembered.get('folder')) ?? null;
  await serial(async () => {
    const names = { fileName: fileAccess.name(fileHandle), folderName: folderHandle ? fileAccess.name(folderHandle) : null };
    const perm = await fileAccess.permission(folderHandle ?? fileHandle);
    if (perm !== 'granted') { set({ ...names, status: 'waiting', ready: true }); return; }
    set({ ...names, status: 'held', ready: true }); // (until the file has been looked at: never "saved" before that)
    await reachThroughFolder();
    await meet();
  });
}
