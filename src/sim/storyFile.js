// The story file: the scenario kept in a real file the user chose, written after every autosave, so that the story
// no longer depends on the browser's storage. The browser's storage stays as a second copy, exactly as before.
//
//   - The file is the version 1 scenario document (serializeScenario), nothing added.
//   - The chosen file is remembered between visits (its handle is kept in IndexedDB). The browser decides whether it
//     may be used again without asking. Microsoft Edge 159, for a page opened from disk, asks on every visit and only
//     after a click (measured, see docs/BUILD-LOG.md); the code handles both answers: "granted" carries straight on,
//     "prompt" waits for the user's click (keepSaving).
//   - Neither the file nor the browser's copy is ever replaced by the other without asking, except in the one safe
//     case: the file still holds exactly what this browser last put there (judgeFile in storyRules.js).
//   - Dated copies: the story as it was left on each of the last 14 days it changed, kept in IndexedDB, and as
//     ordinary files in a sub-folder beside the story file when the user has granted that folder.
//   - A save that fails anywhere becomes part of the state here, for the interface to show until it is put right
//     (src/ui/storyFileUi.js). Nothing is only written to the console.
import {
  serializeScenario, validateScenario, applyScenario, onSave, saveNow, exportFileName, releaseDamaged, savingHeld, STORAGE_KEY,
} from './scenario.js';
import { migrateScenario } from './migrate.js';
import { fileAccess, remembered, copyStore } from './fileAccess.js';
import {
  contentKey, judgeFile, dayOf, dayCopyNeeded, planCopies, copiesFolderName, copyFileName, parseCopyFileName, failureKind,
} from './storyRules.js';

/** While only the view has moved (the clock, the camera), the file is rewritten at most this often. */
const VIEW_WRITE_GAP_MS = 60_000;
/** The copies in the folder are brought up to date at most this often (and when the page is put aside). */
const MIRROR_GAP_MS = 60_000;

/**
 * @typedef {Object} StoryFileState
 * @property {boolean} supported   the browser can save straight to a file
 * @property {boolean} folders     it can also be given a folder
 * @property {string|null} fileName    the story file's name, or null when none is in use
 * @property {string|null} folderName  the granted folder that holds it (dated copies are written there too), or null
 * @property {'none'|'waiting'|'saved'|'failed'|'refused'|'question'} status
 *   none: no story file. waiting: a file is remembered, and the browser wants the user's say-so before it is used
 *   again. saved: the file holds the story. failed: the last write failed (fileProblem). refused: the user (or the
 *   browser) said no to the permission question. question: the file and the browser's copy differ and the user
 *   must choose (question).
 * @property {number|null} savedAt     when the file was last written by this page (ms)
 * @property {{kind:string, message:string}|null} fileProblem   why the last write to the file failed
 * @property {{full:boolean, message:string}|null} browserProblem  the browser's own storage refused the last save
 * @property {Object|null} question    { verdict, file: { text, name, objects, events, savedAt, modified, readable }, browser: {...} }
 * @property {boolean} otherTab        another tab or window has just saved this same story
 * @property {boolean} copies          dated copies can be kept in this browser (IndexedDB works)
 */
let state = {
  supported: false, folders: false, fileName: null, folderName: null, status: 'none', savedAt: null,
  fileProblem: null, browserProblem: null, question: null, otherTab: false, copies: false,
};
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
/** The story as this browser last wrote or read it in the file: { key, modified, size }. Remembered between visits. */
let synced = null;
/** The newest document waiting to be written to the file. */
let wanted = null;
let viewTimer = null;
let lastWriteAt = 0;
/** One file operation at a time. */
let chain = Promise.resolve();
const serial = (job) => { const p = chain.then(job, job); chain = p.catch(() => {}); return p; };

// ---------------------------------------------------------------------------------------------- reading a story

/** The story in a document as a comparable string, or null when it is not a scenario. */
function keyOfDoc(doc) {
  try { const res = validateScenario(doc); return res.ok ? contentKey(res.scenario) : null; } catch { return null; }
}
/** The story in a text: { ok, key, scenario, errors, doc } (ok false: not a story this tool can read). */
export function readStory(text) {
  let doc;
  try { doc = JSON.parse(text); } catch (err) { return { ok: false, key: null, errors: [`Not a story file: ${err.message}`] }; }
  let res;
  try { res = validateScenario(doc); } catch (err) { return { ok: false, key: null, errors: [err.message] }; }
  if (!res.ok) return { ok: false, key: null, errors: res.errors };
  return { ok: true, key: contentKey(res.scenario), scenario: res.scenario, errors: res.errors, doc };
}
/** Name, counts and save time of a document, for showing to the user. */
function summaryOf(doc) {
  return {
    name: String(doc?.name ?? ''), objects: Array.isArray(doc?.objects) ? doc.objects.length : 0,
    events: Array.isArray(doc?.events) ? doc.events.length : 0, savedAt: typeof doc?.savedAt === 'string' ? doc.savedAt : null,
  };
}
const pretty = (doc) => JSON.stringify(doc, null, 2);

// ---------------------------------------------------------------------------------------------- dated copies

/** What is known of each copy kept in the browser (everything but its text). */
let copyIndex = [];
let lastCopyKey = null;
let mirrorTimer = null;
/** id -> key of the copies already written into the folder during this visit. */
const mirrored = new Map();

const metaOf = (rec) => ({ id: rec.id, kind: rec.kind, day: rec.day, at: rec.at, label: rec.label ?? '', name: rec.name, objects: rec.objects, events: rec.events, key: rec.key });

function makeRecord(kind, id, text, when, label, key) {
  let s = { name: '', objects: 0, events: 0 };
  try { s = summaryOf(JSON.parse(text)); } catch { /* a damaged text has no summary */ }
  return { id, kind, day: dayOf(when), at: new Date(when).toISOString(), label, name: s.name, objects: s.objects, events: s.events, key, text };
}

async function putCopy(rec) {
  const ok = await copyStore.put(rec);
  if (!ok) return false;
  copyIndex = [...copyIndex.filter((c) => c.id !== rec.id), metaOf(rec)];
  const { drop } = planCopies(copyIndex);
  for (const id of drop) { await copyStore.del(id); mirrored.delete(id); }
  copyIndex = copyIndex.filter((c) => !drop.includes(c.id));
  scheduleMirror();
  return true;
}

/** The story as it now is becomes today's copy, if it has changed since the newest dated copy. */
async function noteDayCopy(doc, when = new Date()) {
  const key = keyOfDoc(doc);
  if (!key || key === lastCopyKey) return;
  lastCopyKey = key;
  const day = dayOf(when);
  const { write, id } = dayCopyNeeded({ key, day, copies: copyIndex });
  if (write) await putCopy(makeRecord('day', id, pretty(doc), when, '', key));
}

/**
 * Keep a text as a copy of its own, outside the daily ones ("before going back", "before the file's version was
 * used", ...). Nothing is kept twice: a copy that already holds this very story is left as it is.
 * @returns {Promise<boolean>} true when the text is safely among the copies
 */
export async function keepBefore(text, label, when = new Date()) {
  const key = readStory(text).key;
  // (today's dated copy does not count: it is rewritten as the day goes on)
  const today = dayOf(new Date());
  if (key && copyIndex.some((c) => c.key === key && (c.kind === 'before' || (c.kind === 'day' && c.day !== today)))) return true;
  return putCopy(makeRecord('before', `before:${new Date(when).toISOString()}`, text, when, label, key));
}

/**
 * The story on screen is about to be replaced as a whole (a new scenario, the example, an import): keep it as a copy
 * first. The text is taken at once; the storing goes on in the background.
 * @returns {Promise<boolean>}
 */
export function keepPresentStory(label) {
  if (savingHeld()) return Promise.resolve(false); // what is on screen is only the stand-in example, not the user's
  const text = pretty(serializeScenario());
  return keepBefore(text, label).catch(() => false);
}

/** Keep a text that could not be read as a story. */
async function keepDamagedCopy(text, label) {
  const all = await copyStore.all();
  if (all.some((c) => c.kind === 'damaged' && c.text === text)) return true;
  const now = new Date();
  return putCopy(makeRecord('damaged', `damaged:${now.toISOString()}`, text, now, label, null));
}

function scheduleMirror() {
  if (!folderHandle || mirrorTimer) return;
  mirrorTimer = setTimeout(() => { mirrorTimer = null; serial(mirrorCopies); }, MIRROR_GAP_MS);
  mirrorTimer.unref?.(); // (Node, in the unit tests: a waiting timer must not keep the test alive)
}

/** Write the copies kept in the browser into the sub-folder beside the story file, and drop dated files past the limit. */
async function mirrorCopies() {
  if (!folderHandle || !state.fileName || state.status === 'waiting' || state.status === 'refused') return;
  try {
    const sub = await fileAccess.dirIn(folderHandle, copiesFolderName(state.fileName), true);
    const all = await copyStore.all();
    const present = new Set(await fileAccess.list(sub));
    for (const rec of all) {
      const name = copyFileName(state.fileName, rec);
      if (mirrored.get(rec.id) === (rec.key ?? rec.at) && present.has(name)) continue;
      // a copy that is already there under this name and is not today's is left alone: it may have come from another computer
      if (present.has(name) && !(rec.kind === 'day' && rec.day === dayOf(new Date()))) { mirrored.set(rec.id, rec.key ?? rec.at); continue; }
      const fh = await fileAccess.fileIn(sub, name, true);
      await fileAccess.write(fh, rec.text);
      mirrored.set(rec.id, rec.key ?? rec.at);
      present.add(name);
    }
    // only dated copies of this story, written under this tool's own naming, are ever removed
    const days = [...present].map((name) => ({ name, parsed: parseCopyFileName(state.fileName, name) })).filter((f) => f.parsed?.kind === 'day');
    const { drop } = planCopies(days.map((f) => ({ id: f.name, kind: 'day', day: f.parsed.day, at: f.parsed.day })));
    for (const name of drop) await fileAccess.remove(sub, name);
  } catch { /* the copies stay in the browser; the story file's own failures are reported by writeDoc */ }
}

/**
 * Every earlier copy there is: those kept in the browser and, when a folder is granted, the files beside the story
 * file (which may include copies made on another computer). Newest first.
 * @returns {Promise<{id:string, kind:string, day:string, at:string, label:string, name:string, objects:number, events:number, where:'browser'|'folder'|'both', file?:string}[]>}
 */
export async function listCopies() {
  const out = new Map(copyIndex.map((c) => [c.id, { ...c, where: 'browser' }]));
  if (folderHandle && state.fileName && (state.status === 'saved' || state.status === 'failed' || state.status === 'question')) {
    try {
      const sub = await fileAccess.dirIn(folderHandle, copiesFolderName(state.fileName), false);
      for (const name of sub ? await fileAccess.list(sub) : []) {
        const p = parseCopyFileName(state.fileName, name);
        if (!p) continue;
        const id = p.kind === 'day' ? `day:${p.day}` : `folder:${name}`;
        const twin = p.kind === 'day' ? out.get(id) : [...out.values()].find((c) => c.kind === 'before' && copyFileName(state.fileName, c) === name);
        if (twin) { twin.where = 'both'; twin.file = name; continue; }
        let s = { name: '', objects: 0, events: 0 };
        try { const got = await fileAccess.read(await fileAccess.fileIn(sub, name)); s = summaryOf(JSON.parse(got.text)); } catch { continue; }
        out.set(id, { id, kind: p.kind, day: p.day, at: p.at ?? `${p.day}T23:59:59`, label: '', ...s, where: 'folder', file: name });
      }
    } catch { /* the folder cannot be read just now: the browser's copies are listed */ }
  }
  return [...out.values()].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

/** The text of one copy from listCopies(), or null when it cannot be read any more. */
export async function copyText(entry) {
  if (entry.where !== 'folder') {
    const rec = (await copyStore.all()).find((c) => c.id === entry.id);
    if (rec) return rec.text;
  }
  if (entry.file && folderHandle) {
    try {
      const sub = await fileAccess.dirIn(folderHandle, copiesFolderName(state.fileName), false);
      return (await fileAccess.read(await fileAccess.fileIn(sub, entry.file))).text;
    } catch { return null; }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------- writing the file

function fail(err) {
  const kind = failureKind(err);
  set({ status: 'failed', fileProblem: { kind, message: String(err?.message ?? err ?? '') } });
}

function markSynced(key, st) {
  synced = { key, modified: st.modified, size: st.size };
  remembered.set('synced', synced);
}

function ask(verdict, got, doc) {
  const read = readStory(got.text);
  wanted = null;
  set({
    status: 'question',
    question: {
      verdict,
      file: { text: got.text, modified: got.modified, readable: read.ok, ...summaryOf(read.ok ? read.doc : null) },
      browser: summaryOf(doc),
    },
  });
}

/**
 * Write a document to the story file. Just before, the file's date and size are compared with what this page left
 * there: if something else has changed the story in it (another computer through a synced folder, another tab), the
 * write is not made and the user is asked instead.
 * @returns {Promise<boolean>} true when the file now holds the document
 */
async function writeDoc(doc, { check = true } = {}) {
  const key = keyOfDoc(doc);
  try {
    if (check && synced) {
      let st = null;
      try { st = await fileAccess.stat(fileHandle); } catch (err) { if (failureKind(err) !== 'missing') throw err; }
      if (st && (st.modified !== synced.modified || st.size !== synced.size)) {
        const got = await fileAccess.read(fileHandle);
        const fileKey = got.text.trim() === '' ? synced.key : readStory(got.text).key;
        if (fileKey !== synced.key && fileKey !== key) {
          ask(judgeFile({ fileKey, browserKey: key, syncedKey: synced.key }), got, doc);
          return false;
        }
      }
    }
    const st = await fileAccess.write(fileHandle, pretty(doc));
    markSynced(key, st);
    lastWriteAt = Date.now();
    set({ status: 'saved', savedAt: lastWriteAt, fileProblem: null, question: null });
    return true;
  } catch (err) {
    fail(err);
    return false;
  }
}

const canWrite = () => !!fileHandle && (state.status === 'saved' || state.status === 'failed');

async function pump() {
  while (wanted && canWrite()) {
    const doc = wanted;
    wanted = null;
    await writeDoc(doc);
  }
}

/** Told about every save to the browser's storage (scenario.js saveNow), whether it worked or not. */
function handleSave({ ok, error, doc }) {
  const full = !ok && /quota|exceeded|full/i.test(`${error?.name ?? ''} ${error?.message ?? ''}`);
  if (ok ? state.browserProblem : !state.browserProblem) set({ browserProblem: ok ? null : { full, message: String(error?.message ?? '') } });
  noteDayCopy(doc).catch(() => {});
  if (!canWrite()) return;
  const key = keyOfDoc(doc);
  // Only the view moved (the clock is running, the camera turned): no need to rewrite the file every few seconds.
  if (state.status === 'saved' && synced && key === synced.key && Date.now() - lastWriteAt < VIEW_WRITE_GAP_MS) {
    wanted = doc;
    if (!viewTimer) { viewTimer = setTimeout(() => { viewTimer = null; serial(pump); }, VIEW_WRITE_GAP_MS - (Date.now() - lastWriteAt)); viewTimer.unref?.(); }
    return;
  }
  wanted = doc;
  serial(pump);
}

/** Write what is waiting, now (the page is being put aside or closed). */
function flush() {
  if (viewTimer) { clearTimeout(viewTimer); viewTimer = null; }
  if (wanted) serial(pump);
  if (mirrorTimer) { clearTimeout(mirrorTimer); mirrorTimer = null; serial(mirrorCopies); }
}

// ---------------------------------------------------------------------------------------------- meeting the file

/** Read the file and decide, by the rule in storyRules.js, whether to carry on, write, or ask. */
async function meetFile() {
  const doc = serializeScenario();
  const browserKey = keyOfDoc(doc);
  let got;
  try { got = await fileAccess.read(fileHandle); } catch (err) {
    // the file is not where it was (moved, renamed, deleted): the next write puts it back; nothing to compare with
    if (failureKind(err) === 'missing') { set({ status: 'saved' }); await writeDoc(doc, { check: false }); return; }
    fail(err);
    return;
  }
  if (got.text.trim() === '') { set({ status: 'saved' }); await writeDoc(doc, { check: false }); return; }
  const read = readStory(got.text);
  const verdict = judgeFile({ fileKey: read.key, browserKey, syncedKey: synced?.key ?? null });
  if (verdict === 'same') {
    markSynced(browserKey, got);
    set({ status: 'saved', savedAt: got.modified, fileProblem: null, question: null });
    serial(mirrorCopies);
    return;
  }
  if (verdict === 'browser-newer') {
    // The file is as this browser left it. If this version of the tool has since corrected positions in the story,
    // the file's text is the last one from before that: keep it among the copies before it is replaced.
    if (Number(read.doc?.ephemeris ?? 1) < Number(doc.ephemeris ?? 1)) await keepBefore(got.text, 'The story file as it was before the positions in it were corrected', new Date(got.modified));
    set({ status: 'saved' });
    await writeDoc(doc, { check: false });
    serial(mirrorCopies);
    return;
  }
  ask(verdict, got, doc);
}

// ---------------------------------------------------------------------------------------------- the user's actions

/**
 * "Save to a file…": ask where, write the story there, and remember the file. Must follow a click.
 * @returns {Promise<{ok:boolean, cancelled?:boolean, remembered?:boolean, message?:string}>} message: why no file could be
 *   chosen at all. A write that fails after a file was chosen is in the state (status 'failed').
 */
export function saveToFile() {
  return serial(async () => {
    const doc = serializeScenario();
    let h;
    // (the dialog itself could not be shown, or the browser refused the place chosen: said by the caller, in words)
    try { h = await fileAccess.pickSave(exportFileName(doc.name)); } catch (err) { return { ok: false, message: String(err?.message ?? err ?? '') }; }
    if (!h) return { ok: false, cancelled: true };
    fileHandle = h; folderHandle = null; synced = null; wanted = null;
    mirrored.clear();
    await remembered.del('folder');
    await remembered.del('synced');
    const kept = (await remembered.set('file', h)) === true;
    set({ fileName: fileAccess.name(h), folderName: null, status: 'saved', question: null, fileProblem: null });
    const ok = await writeDoc(serializeScenario(), { check: false });
    return { ok, remembered: kept };
  });
}

/**
 * "Open a story file…", first half: ask which file and read it. Must follow a click. Nothing is changed yet.
 * @returns {Promise<{ok:boolean, cancelled?:boolean, errors?:string[], pick?:Object}>} pick: { handle, name, text, summary, skipped }
 */
export async function pickStoryFile() {
  let h;
  try { h = await fileAccess.pickOpen(); } catch (err) { return { ok: false, errors: [String(err?.message ?? err)] }; }
  if (!h) return { ok: false, cancelled: true };
  let got;
  try { got = await fileAccess.read(h); } catch (err) { return { ok: false, errors: [`The file could not be read: ${err?.message ?? err}`] }; }
  const read = readStory(got.text);
  if (!read.ok) return { ok: false, errors: read.errors };
  return { ok: true, pick: { handle: h, name: fileAccess.name(h), text: got.text, modified: got.modified, summary: summaryOf(read.doc), skipped: read.errors } };
}

/**
 * "Open a story file…", second half, after the user has agreed: the story on screen is kept as a copy, the file's
 * story takes its place, and the file becomes the story file. Must follow a click (the browser is asked for
 * permission to write to the file).
 * @returns {Promise<{ok:boolean, report:Object|null, mayWrite:boolean}>}
 */
export function adoptStoryFile(pick, beforeLabel) {
  return serial(async () => {
    let answer = 'denied';
    try { answer = await fileAccess.permission(pick.handle); if (answer !== 'granted') answer = await fileAccess.ask(pick.handle); } catch { answer = 'denied'; }
    const res = await replaceStoryNow(pick.text, beforeLabel);
    if (!res.ok) return { ...res, mayWrite: false };
    fileHandle = pick.handle; folderHandle = null; wanted = null;
    mirrored.clear();
    await remembered.del('folder');
    await remembered.set('file', pick.handle);
    set({ fileName: pick.name, folderName: null, question: null, fileProblem: null, status: answer === 'granted' ? 'saved' : 'refused' });
    const now = serializeScenario();
    if (answer === 'granted') {
      // the file already holds this story unless the positions in it have just been corrected
      if (keyOfDoc(now) === readStory(pick.text).key) { markSynced(keyOfDoc(now), { modified: pick.modified, size: new Blob([pick.text]).size }); set({ savedAt: pick.modified }); } else await writeDoc(now, { check: false });
    } else { synced = null; await remembered.del('synced'); }
    return { ...res, mayWrite: answer === 'granted' };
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
    try { answer = await fileAccess.ask(folderHandle ?? fileHandle); } catch { answer = 'denied'; }
    if (answer !== 'granted') { set({ status: 'refused' }); return false; }
    await reachThroughFolder();
    set({ fileProblem: null });
    await meetFile();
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
  return serial(async () => { if (!fileHandle) return false; return writeDoc(serializeScenario()); });
}

/**
 * Answer the question "the file and this browser's copy differ: which do you want?".
 * 'file': the file's story replaces the one on screen (which is kept as a copy first).
 * 'browser': the story on screen is written over the file (whose text is kept as a copy first).
 * @returns {Promise<{ok:boolean, report?:Object|null, errors?:string[]}>}
 */
export function answerQuestion(choice) {
  return serial(async () => {
    const q = state.question;
    if (!q) return { ok: false };
    if (choice === 'file') {
      const res = await replaceStoryNow(q.file.text, 'This browser\'s copy, before the story file\'s version was used instead');
      if (!res.ok) return res;
      const now = serializeScenario(), key = keyOfDoc(now);
      set({ status: 'saved', question: null });
      if (key === readStory(q.file.text).key) { markSynced(key, { modified: q.file.modified, size: new Blob([q.file.text]).size }); set({ savedAt: q.file.modified }); } else await writeDoc(now, { check: false });
      return res;
    }
    const kept = q.file.readable
      ? await keepBefore(q.file.text, 'The story file as it was before this browser\'s copy replaced it', new Date(q.file.modified))
      : await keepDamagedCopy(q.file.text, 'The story file\'s text, which could not be read as a story');
    set({ status: 'saved', question: null });
    const ok = await writeDoc(serializeScenario(), { check: false });
    return { ok, kept };
  });
}

/** "Stop saving to this file": the file stays where it is; the tool forgets it. */
export function stopUsingFile() {
  return serial(async () => {
    fileHandle = null; folderHandle = null; synced = null; wanted = null;
    mirrored.clear();
    await remembered.del('file'); await remembered.del('folder'); await remembered.del('synced');
    set({ fileName: null, folderName: null, status: 'none', fileProblem: null, question: null, savedAt: null });
    return true;
  });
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

/**
 * Put another story on screen in place of the present one (an earlier copy, a file's version). The present story is
 * kept as a copy first. Positions are corrected as for an imported file.
 * @returns {Promise<{ok:boolean, errors?:string[], report?:Object|null, skipped?:string[]}>}
 */
async function replaceStoryNow(text, beforeLabel) {
  const read = readStory(text);
  if (!read.ok) return { ok: false, errors: read.errors };
  // (while saving is held because the stored text was damaged, what is on screen is only the example: not the user's)
  if (!savingHeld()) await keepBefore(pretty(serializeScenario()), beforeLabel);
  const mig = migrateScenario(read.scenario);
  applyScenario(mig.scenario, 'replace');
  lastCopyKey = null;
  releaseDamaged();
  saveNow();
  const report = mig.migrated
    ? { from: mig.from, changes: mig.changes, kept: mig.kept, moved: mig.moved, resized: mig.resized, events: mig.events, touched: mig.touched, backedUp: false, copyStored: true, source: 'import' }
    : null;
  return { ok: true, report, skipped: read.errors };
}
export const replaceStory = (text, beforeLabel) => serial(() => replaceStoryNow(text, beforeLabel));

// ---------------------------------------------------------------------------------------------- start-up

let started = false;
let listening = false;

/** For the unit tests: resolves when no file operation is under way. */
export const _idle = () => chain;
/**
 * For the unit tests: forget everything this page holds in memory, as closing and reopening the page does. What is
 * remembered in IndexedDB and what is on the (pretend) disk stay, exactly as between two real visits.
 */
export function _forgetForTests() {
  fileHandle = null; folderHandle = null; synced = null; wanted = null; lastWriteAt = 0; lastCopyKey = null; copyIndex = [];
  if (viewTimer) clearTimeout(viewTimer);
  if (mirrorTimer) clearTimeout(mirrorTimer);
  viewTimer = null; mirrorTimer = null; mirrored.clear(); started = false; chain = Promise.resolve();
  state = { supported: false, folders: false, fileName: null, folderName: null, status: 'none', savedAt: null, fileProblem: null, browserProblem: null, question: null, otherTab: false, copies: false };
}

/**
 * Start: listen to every save, keep the story as it was loaded among the copies, and look for a remembered file.
 * @param {{status:'none'|'loaded'|'damaged', raw?:string, skipped?:string[]}} stored what scenario.js found in the
 *   browser's storage (loadStored)
 */
export async function startStoryFile(stored = { status: 'none' }) {
  if (started) return;
  started = true;
  set({ supported: fileAccess.supported(), folders: fileAccess.supported() && fileAccess.folders() });
  if (!listening) onSave(handleSave);
  if (typeof window !== 'undefined' && !listening) {
    // another tab or window (this tool, its other edition, or the older tool) has saved the same story
    window.addEventListener('storage', (ev) => { if (ev.key === STORAGE_KEY && ev.newValue != null && !state.otherTab) set({ otherTab: true }); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { saveNow(); flush(); } });
    window.addEventListener('pagehide', flush);
  }
  listening = true;

  // ---- copies: what the browser's storage held on arrival is the story as it was last left
  const all = await copyStore.all();
  copyIndex = all.map(metaOf);
  set({ copies: await copyStore.available() });
  if (stored.raw && (stored.status === 'damaged' || stored.skipped?.length)) {
    // Today's dated copy is rewritten as the day goes on. With the stored text unreadable, what is on screen is the
    // example (or only part of the story): set today's copy aside first, so that it is not overwritten by that.
    const todays = all.find((c) => c.id === `day:${dayOf(new Date())}`);
    if (todays) await putCopy({ ...todays, id: `before:${todays.at}`, kind: 'before', label: 'As you left it earlier that day, before the saved text was found unreadable' });
    await keepDamagedCopy(stored.raw, stored.status === 'damaged' ? 'The text in the browser\'s storage, which could not be read as a story' : 'The text in the browser\'s storage, part of which could not be read');
  } else if (stored.status === 'loaded' && stored.raw) {
    const before = readStory(stored.raw);
    const now = serializeScenario();
    if (before.ok) {
      const when = Number.isNaN(Date.parse(before.doc.savedAt ?? '')) ? new Date() : new Date(before.doc.savedAt);
      if (before.key !== keyOfDoc(now)) await keepBefore(stored.raw, 'As it was saved, before the positions in it were corrected', when);
      else { const { write, id } = dayCopyNeeded({ key: before.key, day: dayOf(when), copies: copyIndex }); if (write) await putCopy(makeRecord('day', id, pretty(before.doc), when, '', before.key)); lastCopyKey = before.key; }
    }
    await noteDayCopy(now);
  }

  // ---- the remembered file
  if (!state.supported) return;
  fileHandle = (await remembered.get('file')) ?? null;
  if (!fileHandle) return;
  folderHandle = (await remembered.get('folder')) ?? null;
  synced = (await remembered.get('synced')) ?? null;
  set({ fileName: fileAccess.name(fileHandle), folderName: folderHandle ? fileAccess.name(folderHandle) : null });
  await serial(async () => {
    const perm = await fileAccess.permission(folderHandle ?? fileHandle);
    if (perm !== 'granted') { set({ status: 'waiting' }); return; }
    await reachThroughFolder();
    await meetFile();
  });
}
