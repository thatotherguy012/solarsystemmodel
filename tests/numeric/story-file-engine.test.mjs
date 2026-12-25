// The story file as a whole (src/sim/storyFile.js, src/sim/scenario.js), run against a pretend disk and a pretend
// browser store (tests/lib/pretend-browser.mjs).
//
// Most of these tests are the findings of two hostile reviews of the first version (commit 93487ff), written as what
// must hold. Those are marked with the finding's name (B1 … M5) and fail on 93487ff: there the browser's copy was taken
// for the newer one whenever the file had not changed, and an old story, or the example, was written over the file.
// What this cannot show is the real browser: its dialogs, its permission question and real writing to disk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installPretendBrowser } from '../lib/pretend-browser.mjs';

const env = installPretendBrowser(); // before the app's modules are loaded: they look for the browser when imported
const { buildCatalog } = await import('../../src/data/catalog.js');
const { initEphemeris } = await import('../../src/sim/ephemeris.js');
const { store } = await import('../../src/sim/store.js');
const scenario = await import('../../src/sim/scenario.js');
const { EPHEMERIS_VERSION } = await import('../../src/sim/migrate.js');
const engine = await import('../../src/sim/storyFile.js');
const { copyStore } = await import('../../src/sim/fileAccess.js');
const { dayOf, copiesFolderName, KEEP_BEFORE } = await import('../../src/sim/storyRules.js');
const { civilToJd } = await import('../../src/astro/time.js');

initEphemeris(buildCatalog());
const { disk, storage } = env;
const KEY = scenario.STORAGE_KEY;
const FILE = '/docs/My Story.solarsystem.json';
const T0 = civilToJd(2187, 3, 1);
const station = (id, name) => ({
  id, name, type: 'station', color: '#5aa9ff', notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true,
  motion: { kind: 'orbit', parent: 'earth', aKm: 42164, e: 0, iDeg: 0, omDeg: 0, wDeg: 0, m0Deg: 0, epochJd: T0 },
});
/** A story as an OLDER build left it in the browser: no tag, no counter. */
const story = (over = {}) => ({
  version: 1, ephemeris: EPHEMERIS_VERSION, name: 'My Story', savedAt: new Date().toISOString(),
  objects: [station('st', 'Gateway')], events: [{ id: 'e1', jd: T0 + 3, title: 'Arrival', notes: '', color: '#ffcc66' }],
  view: { jd: T0, focus: 'sun' }, ...over,
});
/** A text really saved by the oldest build (positions not corrected: opening it works the trips out again). */
const OLDEST = JSON.parse(readFileSync(new URL('../fixtures/old-stories.json', import.meta.url), 'utf8')).oldest;

/** Wait until the engine has nothing under way (file operations run one after another; copies are stored aside). */
async function settle() {
  for (let i = 0; i < 6; i++) { await Promise.race([engine._idle(), new Promise((r) => setTimeout(r, 60))]); await new Promise((r) => setTimeout(r, 3)); }
}
/** Close the page and open it again: memory is gone, permissions are gone, the browser's stores and the disk stay. */
async function visit({ keepPermission = false } = {}) {
  await settle();
  engine._forgetForTests();
  if (!keepPermission) disk.newVisit();
  const stored = scenario.loadStored();
  if (stored.status !== 'loaded') scenario.applyScenario(scenario.exampleScenario(T0), 'replace');
  await engine.startStoryFile(stored);
  await settle();
  return stored;
}
/** A fresh computer whose browser holds this story. */
async function computer(doc = story()) {
  await settle();
  engine._forgetForTests();
  scenario.releaseDamaged();
  storage.clear(); storage.full = false;
  globalThis.indexedDB.wipe(); globalThis.indexedDB.refuse.clear();
  disk.reset();
  if (doc) storage.setItem(KEY, typeof doc === 'string' ? doc : JSON.stringify(doc));
  return visit();
}
/** ... and a story file chosen for it. */
async function computerWithFile(doc) {
  await computer(doc);
  disk.nextSave = FILE;
  assert.equal((await engine.saveToFile()).ok, true);
  await settle();
}
/** Change the story as the user does (the name is part of the story), and let the autosave happen. */
async function rename(name) { store.set({ scenarioName: name }); const ok = scenario.saveNow(); await settle(); return ok; }
/** The file as another computer's copy of this tool leaves it: changed, and its counter one up. */
function elsewhere(text, change) {
  const d = JSON.parse(text);
  Object.assign(d, change);
  d.story = { ...(d.story ?? {}), rev: (d.story?.rev ?? 0) + 1 };
  return JSON.stringify(d, null, 2);
}
const st = () => engine.storyFile.get();
const onDisk = (path = FILE) => JSON.parse(disk.text(path));
const inBrowser = () => JSON.parse(storage.getItem(KEY));
const copies = async () => { await settle(); return engine.listCopies(); };
const copyNames = async (kind) => (await copies()).filter((c) => !kind || c.kind === kind).map((c) => c.name);

// ------------------------------------------------------------------ saving to a file

test('Save to a file writes the scenario document with the story\'s tag and counter, and every later save goes there too', async () => {
  await computer();
  assert.equal(st().status, 'none');
  disk.nextSave = FILE;
  const res = await engine.saveToFile();
  assert.deepEqual([res.ok, res.remembered], [true, true]);
  assert.equal(st().status, 'saved');
  assert.equal(st().fileName, 'My Story.solarsystem.json');
  const doc = onDisk();
  assert.equal(doc.version, 1, 'the format is still version 1');
  assert.deepEqual(Object.keys(doc).sort(), ['ephemeris', 'events', 'name', 'objects', 'savedAt', 'story', 'upgrade', 'version', 'view'], 'the scenario document, plus the tag and counter; nothing about this browser');
  assert.equal(typeof doc.story.id, 'string');
  assert.equal(disk.text(FILE), JSON.stringify(doc, null, 2), 'written to be read by a person too');
  assert.ok(scenario.validateScenario(doc).ok);

  assert.equal(await rename('Chapter Two'), true);
  assert.equal(onDisk().name, 'Chapter Two');
  assert.equal(inBrowser().name, 'Chapter Two', 'the browser keeps its own copy as before');
  assert.equal(onDisk().story.id, doc.story.id, 'the same story');
  assert.equal(onDisk().story.rev, doc.story.rev + 1, 'a change to the story counts one up');
  assert.deepEqual(inBrowser().fileBase.rev, onDisk().story.rev, 'and the browser\'s copy says which version of the file it grew out of');
  assert.ok(st().savedAt > 0);
});

test('the counter goes up when the story changes, not when the clock or the camera moves', async () => {
  await computerWithFile();
  const rev = inBrowser().story.rev;
  store.set({ jd: T0 + 5 }); scenario.saveNow();
  store.set({ focus: 'mars' }); scenario.saveNow();
  assert.equal(inBrowser().story.rev, rev);
  await rename('A change');
  assert.equal(inBrowser().story.rev, rev + 1);
});

test('a cancelled Save dialog changes nothing', async () => {
  await computer();
  disk.nextSave = null;
  assert.deepEqual(await engine.saveToFile(), { ok: false, cancelled: true });
  assert.equal(st().status, 'none');
  assert.equal(disk.files.size, 0);
});

test('saving into a file that holds another story: nothing is written until he agrees, and then that file\'s text is kept first', async () => {
  await computer();
  const older = JSON.stringify(story({ name: 'An older book' }), null, 2);
  disk.change(FILE, older);
  disk.nextSave = FILE;
  const res = await engine.saveToFile();
  assert.deepEqual([res.ok, res.occupied, res.summary.name, res.text], [false, true, 'An older book', older], 'he is told what the file holds');
  assert.equal(disk.text(FILE), older, 'and nothing has been written');
  assert.equal(st().status, 'none', 'nor is the file taken on');
  // he agrees to replace exactly that text
  assert.equal((await engine.saveToFile({ replace: older })).ok, true);
  assert.equal(onDisk().name, 'My Story');
  assert.ok((await copyNames('before')).includes('An older book'));
});

// ------------------------------------------------------------------ coming back

test('coming back: the file is remembered, nothing is written until the user says so, then it carries on without a question', async () => {
  await computerWithFile();
  await visit();
  assert.equal(st().status, 'waiting');
  assert.equal(st().fileName, 'My Story.solarsystem.json');
  assert.equal(disk.asked, 0, 'the browser\'s question is never asked without a click');
  // work done while it waits goes to the browser only; nothing is lost, nothing fails
  await rename('Written while waiting');
  assert.equal(onDisk().name, 'My Story');
  assert.equal(inBrowser().name, 'Written while waiting');
  assert.equal(st().status, 'waiting');
  // the one button
  assert.equal(await engine.keepSaving(), true);
  await settle();
  assert.equal(disk.asked, 1);
  assert.equal(st().status, 'saved', 'the file held exactly the version this story grew out of: written, no question');
  assert.equal(onDisk().name, 'Written while waiting');
});

test('coming back after the page was closed between the browser\'s save and the file\'s: still no question', async () => {
  await computerWithFile();
  // the browser has the edit; the file does not (the write was cut off by closing)
  disk.failWrite = 'InvalidStateError';
  await rename('Typed just before closing');
  disk.failWrite = null;
  assert.equal(onDisk().name, 'My Story');
  await visit();
  await rename('And more the next day');
  await engine.keepSaving();
  await settle();
  assert.equal(st().status, 'saved');
  assert.equal(onDisk().name, 'And more the next day');
});

test('the browser hands back its copy a moment old (the same story, without its tag or its note of the file): still no question', async () => {
  // Chromium writes a page's storage to disk a moment after the page saves; a page opened from disk and reloaded at
  // once can be handed the older text. If that text is the same story word for word, it is still a continuation.
  await computer();
  const untagged = storage.getItem(KEY);
  disk.nextSave = FILE;
  await engine.saveToFile();
  await settle();
  const id = onDisk().story.id;
  storage.setItem(KEY, untagged);
  await visit();
  assert.equal(inBrowser().story, undefined);
  await rename('Typed after coming back');
  await engine.keepSaving();
  await settle();
  assert.equal(st().status, 'saved');
  assert.equal(onDisk().name, 'Typed after coming back');
  assert.equal(onDisk().story.id, id, 'the story keeps the tag the file already had');
  assert.equal(inBrowser().story.id, id);
});

test('coming back in a browser that does not ask again: saving carries on by itself', async () => {
  await computerWithFile();
  await visit({ keepPermission: true });
  assert.equal(st().status, 'saved');
  assert.equal(disk.asked, 0);
  await rename('No question');
  assert.equal(onDisk().name, 'No question');
});

test('a refused permission: said so, nothing written, nothing lost, and it can be tried again', async () => {
  await computerWithFile();
  await visit();
  disk.answer = 'denied';
  assert.equal(await engine.keepSaving(), false);
  assert.equal(st().status, 'refused');
  await rename('After the refusal');
  assert.equal(onDisk().name, 'My Story');
  assert.equal(inBrowser().name, 'After the refusal');
  disk.answer = 'granted';
  await engine.retrySave();
  await settle();
  assert.equal(st().status, 'saved');
  assert.equal(onDisk().name, 'After the refusal');
});

// ------------------------------------------------------------------ guarantee 1: the file is never overwritten on a guess

test('B1 the browser\'s storage was full: on the next visit the file with the newer story is NOT replaced by the browser\'s older one', async () => {
  await computerWithFile();
  storage.full = true;
  await rename('Chapters 1 to 9');
  assert.equal(onDisk().name, 'Chapters 1 to 9', 'the file has the work');
  assert.equal(inBrowser().name, 'My Story', 'the browser\'s copy stayed behind');
  storage.full = false;
  await visit();
  assert.ok((await copyNames()).includes('Chapters 1 to 9'), 'the dated copy with the newer story survives the opening');
  await engine.keepSaving();
  await settle();
  assert.equal(onDisk().name, 'Chapters 1 to 9', 'the file still holds the newer story');
  assert.equal(st().status, 'question');
  assert.deepEqual([st().question.relation, st().question.preferred], ['file-later', 'file'], 'and the older one is not the default');
  const res = await engine.answerQuestion('file');
  await settle();
  assert.equal(res.ok, true);
  assert.equal(store.get().scenarioName, 'Chapters 1 to 9');
  assert.equal(inBrowser().name, 'Chapters 1 to 9');
});

test('B2 a tab that has changed nothing writes nothing when it is hidden, closed or reloaded', async () => {
  await computer();
  const newer = JSON.stringify(story({ name: 'Saved by the other tab' }));
  storage.setItem(KEY, newer); // another tab saves
  globalThis.document.visibilityState = 'hidden';
  env.fire('visibilitychange'); env.fire('pagehide');
  globalThis.document.visibilityState = 'visible';
  await settle();
  assert.equal(storage.getItem(KEY), newer);
});

test('B2 a tab does not save over a story that another tab saved after this one loaded; it says so', async () => {
  await computerWithFile();
  const fileBefore = disk.text(FILE);
  const newer = JSON.stringify(story({ name: 'Saved by the other tab' }));
  storage.setItem(KEY, newer);
  assert.equal(await rename('Typed in the stale tab'), false);
  assert.equal(storage.getItem(KEY), newer, 'the browser\'s copy is the other tab\'s');
  assert.equal(disk.text(FILE), fileBefore, 'and the file is not written from the stale tab');
  assert.equal(st().behind, true);
  assert.equal(scenario.behindOtherTab(), true);
});

test('B2 the storage event alone (the other tab saved, this one did nothing) marks this tab as behind', async () => {
  await computer();
  storage.setItem(KEY, JSON.stringify(story({ name: 'Saved by the other tab' })));
  env.fire('storage', { key: KEY });
  assert.equal(st().behind, true);
});

test('"Keep this tab\'s version instead": the other tab\'s story is kept as a copy first, then this one is the later version', async () => {
  await computerWithFile();
  const other = JSON.stringify({ ...inBrowser(), name: 'Saved by the other tab', story: { ...inBrowser().story, rev: inBrowser().story.rev + 4 } });
  storage.setItem(KEY, other);
  await rename('Typed in this tab');
  assert.equal(st().behind, true);
  const res = await engine.keepThisTabInstead();
  await settle();
  assert.equal(res.ok, true);
  assert.equal(st().behind, false);
  assert.equal(inBrowser().name, 'Typed in this tab');
  assert.ok(inBrowser().story.rev > JSON.parse(other).story.rev, 'its counter is past the other\'s');
  assert.ok((await copyNames('before')).includes('Saved by the other tab'));
});

test('B2 the browser\'s copy was put back to an older story by an older build\'s tab: the file is not overwritten', async () => {
  await computerWithFile();
  const old = storage.getItem(KEY);
  await rename('Chapters 1 to 9');
  storage.setItem(KEY, old);
  await visit();
  await engine.keepSaving();
  await settle();
  assert.equal(onDisk().name, 'Chapters 1 to 9');
  assert.equal(st().question.preferred, 'file');
});

test('B3 damaged browser text, then "carry on with the example": the example is never written over the story file', async () => {
  await computerWithFile();
  await rename('Three weeks of work');
  storage.setItem(KEY, storage.getItem(KEY).slice(0, 200));
  await visit();
  scenario.releaseDamaged();
  await settle();
  await engine.keepSaving();
  await settle();
  assert.equal(onDisk().name, 'Three weeks of work');
  assert.equal(st().status, 'question');
  assert.deepEqual([st().question.relation, st().question.preferred, st().question.browserMayReplace], ['stand-in', 'file', false]);
  assert.deepEqual(await engine.answerQuestion('browser'), { ok: false }, 'the example cannot be chosen for the file');
  assert.equal(onDisk().name, 'Three weeks of work');
  // the default answer puts the story back
  await engine.answerQuestion('file');
  await settle();
  assert.equal(store.get().scenarioName, 'Three weeks of work');
});

test('B3 missing browser text: the example is not written over the story file, and the file is offered', async () => {
  await computerWithFile();
  await rename('Three weeks of work');
  storage.removeItem(KEY);
  await visit();
  await engine.keepSaving();
  await settle();
  assert.equal(onDisk().name, 'Three weeks of work');
  assert.equal(st().question.preferred, 'file');
});

test('B3 an EMPTY text in the browser\'s storage is nothing at all: no talk of another tab, and the file is still not overwritten', async () => {
  await computerWithFile();
  await rename('Three weeks of work');
  storage.setItem(KEY, '');
  const stored = await visit();
  assert.equal(stored.status, 'none');
  assert.equal(scenario.saveNow(), true, 'the example is saved in the browser as on a first run');
  assert.equal(st().behind, false);
  await engine.keepSaving();
  await settle();
  assert.equal(onDisk().name, 'Three weeks of work');
  assert.deepEqual([st().question.relation, st().question.preferred], ['stand-in', 'file']);
});

test('B3 an example that has been worked on is another story: it is not offered for writing into that file either', async () => {
  await computerWithFile();
  storage.removeItem(KEY);
  await visit();
  await rename('My edited example');
  await engine.keepSaving();
  await settle();
  assert.deepEqual([st().question.relation, st().question.browserMayReplace], ['other-story', false]);
  assert.equal(onDisk().name, 'My Story');
});

test('B3 while saving is held (the stored text could not be read) nothing is written to the file, permission remembered or not', async () => {
  await computerWithFile();
  await rename('Three weeks of work');
  storage.setItem(KEY, storage.getItem(KEY).slice(0, 200));
  const before = disk.text(FILE);
  await visit({ keepPermission: true });
  assert.equal(disk.text(FILE), before);
  assert.equal(st().status, 'held');
  // when the message is closed the file is met, and the question is put: still nothing written
  scenario.releaseDamaged();
  await settle();
  assert.equal(disk.text(FILE), before);
  assert.equal(st().status, 'question');
});

test('the file was changed on another computer: a question, "Use the file" the default, neither overwritten', async () => {
  await computerWithFile();
  await visit();
  const there = elsewhere(disk.text(FILE), { name: 'Edited on the laptop', savedAt: '2026-12-23T09:00:00.000Z' });
  disk.change(FILE, there);
  await engine.keepSaving();
  await settle();
  assert.equal(st().status, 'question');
  assert.deepEqual([st().question.kind, st().question.relation, st().question.preferred], ['versions', 'file-later', 'file']);
  assert.equal(st().question.file.name, 'Edited on the laptop');
  assert.equal(st().question.browser.name, 'My Story');
  assert.equal(disk.text(FILE), there, 'the file is untouched');
  assert.equal(inBrowser().name, 'My Story', 'the browser\'s copy is untouched');
  await rename('Typed before answering');
  assert.equal(disk.text(FILE), there, 'work done before answering does not reach the file');
});

test('choosing the file: its story comes on screen, and what the browser had is kept as a copy', async () => {
  await computerWithFile();
  await visit();
  disk.change(FILE, elsewhere(disk.text(FILE), { name: 'Edited on the laptop' }));
  await engine.keepSaving();
  const res = await engine.answerQuestion('file');
  await settle();
  assert.equal(res.ok, true);
  assert.equal(store.get().scenarioName, 'Edited on the laptop');
  assert.equal(inBrowser().name, 'Edited on the laptop');
  assert.equal(st().status, 'saved');
  assert.equal(st().question, null);
  assert.deepEqual(await copyNames('before'), ['My Story']);
  await rename('Carried on');
  assert.equal(onDisk().name, 'Carried on');
});

test('both changed from the same version: a question with no default; choosing the browser\'s keeps the file\'s text first', async () => {
  await computerWithFile();
  await visit();
  await rename('Changed here');
  const there = elsewhere(disk.text(FILE), { name: 'Changed there' });
  disk.change(FILE, there);
  await engine.keepSaving();
  await settle();
  assert.deepEqual([st().question.relation, st().question.preferred, st().question.browserMayReplace], ['both-changed', null, true]);
  assert.equal(disk.text(FILE), there);
  const res = await engine.answerQuestion('browser');
  await settle();
  assert.equal(res.ok, true);
  assert.equal(onDisk().name, 'Changed here');
  assert.ok(onDisk().story.rev > JSON.parse(there).story.rev, 'what is written is the later version of the two');
  const kept = (await copies()).filter((c) => c.kind === 'before');
  assert.deepEqual(kept.map((c) => c.name), ['Changed there']);
  assert.equal(await engine.copyText(kept[0]), there, 'the copy is the file\'s text exactly as it was');
});

test('the browser\'s copy is further on, but the file is not what it grew out of: a question with NO default (R3-8)', async () => {
  await computerWithFile();
  await visit();
  await rename('One'); await rename('Two'); await rename('Three');
  disk.change(FILE, elsewhere(disk.text(FILE), { name: 'Touched elsewhere once' }));
  await engine.keepSaving();
  await settle();
  assert.deepEqual([st().question.relation, st().question.preferred], ['both-changed', null]);
  assert.equal(onDisk().name, 'Touched elsewhere once');
});

test('another story in the browser (another tag) is not offered for writing into the file', async () => {
  await computerWithFile();
  await visit();
  storage.setItem(KEY, JSON.stringify({ ...story({ name: 'A different book' }), story: { id: 'anotherstory01', rev: 7 } }));
  await visit();
  await engine.keepSaving();
  await settle();
  assert.deepEqual([st().question.relation, st().question.preferred, st().question.browserMayReplace], ['other-story', null, false]);
  assert.deepEqual(await engine.answerQuestion('browser'), { ok: false });
  assert.equal(onDisk().name, 'My Story');
});

test('an older build saved the browser\'s copy (no tag left) and the file has one: both choices, no default, each kept first', async () => {
  await computerWithFile();
  const fileText = disk.text(FILE);
  // the older build opens the story, changes it and saves it without the tag, the counter and the note of the file
  storage.setItem(KEY, JSON.stringify(story({ name: 'Edited in the old tool' })));
  await visit();
  assert.equal(inBrowser().story, undefined);
  await engine.keepSaving();
  await settle();
  assert.deepEqual([st().question.relation, st().question.preferred, st().question.browserMayReplace], ['no-tag', null, true]);
  assert.equal(disk.text(FILE), fileText);
  await engine.answerQuestion('browser');
  await settle();
  assert.equal(onDisk().name, 'Edited in the old tool');
  assert.equal(onDisk().story.id, JSON.parse(fileText).story.id, 'it carries on as the same story');
  assert.ok((await copyNames('before')).includes('My Story'), 'what the file held is kept');
});

test('B4 the file\'s text is in the copies even when the file is old and the limit of such copies is reached', async () => {
  await computerWithFile();
  for (let i = 0; i < KEEP_BEFORE; i++) await engine.keepBefore(JSON.stringify(story({ name: `Earlier ${i}` })), `kept ${i}`);
  await visit();
  await rename('Changed here');
  disk.files.set(FILE, { text: elsewhere(disk.text(FILE), { name: 'Changed there, long ago', savedAt: '2020-01-01T00:00:00.000Z' }), modified: Date.now() - 400 * 86_400_000 });
  await engine.keepSaving();
  await settle();
  assert.equal(st().status, 'question');
  await engine.answerQuestion('browser');
  await settle();
  assert.ok((await copyNames('before')).includes('Changed there, long ago'), 'a copy just kept is never the first to go');
});

test('B4 the file changes again while the question is open: nothing is replaced, and the question is put afresh', async () => {
  await computerWithFile();
  await visit();
  await rename('Changed here');
  disk.change(FILE, elsewhere(disk.text(FILE), { name: 'There, first' }));
  await engine.keepSaving();
  await settle();
  const second = elsewhere(disk.text(FILE), { name: 'There, second' });
  disk.change(FILE, second);
  const res = await engine.answerQuestion('browser');
  await settle();
  assert.deepEqual([res.ok, res.changed], [false, true]);
  assert.equal(disk.text(FILE), second, 'the later version is still in the file');
  assert.equal(st().status, 'question');
  assert.equal(st().question.file.name, 'There, second', 'and the question now shows it');
});

test('B4 the copy store refuses: the file is not overwritten, and the caller is given the text', async () => {
  await computerWithFile();
  await visit();
  await rename('Changed here');
  const there = elsewhere(disk.text(FILE), { name: 'Changed there' });
  disk.change(FILE, there);
  await engine.keepSaving();
  await settle();
  globalThis.indexedDB.refuse.add('copies');
  const res = await engine.answerQuestion('browser');
  await settle();
  assert.deepEqual([res.ok, res.noCopy, res.text], [false, true, there]);
  assert.equal(disk.text(FILE), there);
  // once he has the text some other way (the download) and says so, it goes ahead
  const again = await engine.answerQuestion('browser', { downloaded: there });
  await settle();
  assert.equal(again.ok, true);
  assert.equal(onDisk().name, 'Changed here');
});

test('the file is changed by something else while the page is open: the next save asks instead of overwriting', async () => {
  await computerWithFile();
  const other = elsewhere(disk.text(FILE), { name: 'Saved by another program' });
  disk.change(FILE, other);
  await rename('Mine');
  assert.equal(st().status, 'question');
  assert.equal(disk.text(FILE), other);
  assert.equal(inBrowser().name, 'Mine');
});

test('a file that only has a new date (a sync tool touched it) is not a question', async () => {
  await computerWithFile();
  disk.change(FILE, disk.text(FILE));
  await rename('Mine');
  assert.equal(st().status, 'saved');
  assert.equal(onDisk().name, 'Mine');
});

test('a file that cannot be read as a story is never written over without asking; its text is kept when it is', async () => {
  await computerWithFile();
  await visit();
  disk.change(FILE, '{"version":1,"name":"My St');
  await engine.keepSaving();
  await settle();
  assert.deepEqual([st().status, st().question.kind], ['question', 'unreadable']);
  assert.equal(disk.text(FILE), '{"version":1,"name":"My St');
  await engine.answerQuestion('browser');
  await settle();
  assert.equal(onDisk().name, 'My Story');
  const damaged = (await copies()).filter((c) => c.kind === 'damaged');
  assert.equal(await engine.copyText(damaged[0]), '{"version":1,"name":"My St', 'the unreadable text is kept as it was');
});

test('m5 a story file that is no longer where it was is not written again silently: it is asked about', async () => {
  await computerWithFile();
  await visit();
  disk.files.delete(FILE);
  await engine.keepSaving();
  await settle();
  assert.deepEqual([st().status, st().question.kind], ['question', 'missing']);
  assert.equal(disk.files.has(FILE), false);
  await engine.answerQuestion('browser'); // "write it again in the same place"
  await settle();
  assert.equal(st().status, 'saved');
  assert.equal(onDisk().name, 'My Story');
});

// ------------------------------------------------------------------ guarantees 2 and 3: kept first, checked, and not the first to go

test('B5 no copy can be made: the present story is reported as not kept, and going back to a copy refuses', async () => {
  await computer();
  await rename('Three weeks of work');
  globalThis.indexedDB.refuse.add('copies');
  const kept = await engine.keepPresentStory('Before a new empty scenario was started');
  assert.equal(kept.kept, false);
  assert.equal(JSON.parse(kept.text).name, 'Three weeks of work', 'the caller is given the text to offer as a download');
  const res = await engine.replaceStory(JSON.stringify(story({ name: 'Another' })), 'Before going back');
  assert.deepEqual([res.ok, res.noCopy], [false, true]);
  assert.equal(store.get().scenarioName, 'Three weeks of work', 'nothing was replaced');
  // with the text downloaded and his say-so, it goes ahead
  assert.equal((await engine.replaceStory(JSON.stringify(story({ name: 'Another' })), 'Before going back', { downloaded: kept.text })).ok, true);
  assert.equal(store.get().scenarioName, 'Another');
});

test('a copy is only reported as kept when it can be read back whole', async () => {
  await computer();
  assert.equal(await engine.keepBefore(JSON.stringify(story({ name: 'Kept' })), 'x'), true);
  globalThis.indexedDB.refuse.add('copies');
  assert.equal(await engine.keepBefore(JSON.stringify(story({ name: 'Not kept' })), 'x'), false);
  globalThis.indexedDB.refuse.clear();
  assert.deepEqual(await copyNames('before'), ['Kept']);
});

test('M5 keeping a story that is already among the copies renews it: it is not the first to go', async () => {
  await computer();
  await engine.keepBefore(JSON.stringify(story({ name: 'The important one' })), 'first kept');
  for (let i = 0; i < KEEP_BEFORE - 1; i++) await engine.keepBefore(JSON.stringify(story({ name: `Filler ${i}` })), `kept ${i}`);
  await engine.keepBefore(JSON.stringify(story({ name: 'The important one' })), 'kept again, just now');
  await engine.keepBefore(JSON.stringify(story({ name: 'One more' })), 'one more');
  const names = await copyNames('before');
  assert.equal(names.length, KEEP_BEFORE);
  assert.ok(names.includes('The important one'));
  assert.ok(!names.includes('Filler 0'), 'the one kept longest ago went');
  assert.equal((await copies()).find((c) => c.name === 'The important one').label, 'kept again, just now');
});

// ------------------------------------------------------------------ guarantees 8 to 10: files that are not plain continuations

test('B6 a story file with an object this version cannot read: the object is carried along and written back untouched', async () => {
  await computer();
  const other = '/docs/Other.solarsystem.json';
  const broken = { ...station('x', 'Broken Relay'), motion: { kind: 'teleport', to: 'somewhere', inSeconds: 3 }, madeBy: 'a later version' };
  const text = JSON.stringify(story({ name: 'From the laptop', objects: [station('a', 'Alpha'), broken], chapters: [{ id: 'c1', title: 'The Belt' }] }), null, 2);
  disk.change(other, text);
  disk.nextOpen = other;
  const picked = await engine.pickStoryFile();
  assert.equal(picked.ok, true);
  assert.equal(picked.pick.skipped.length, 0, 'nothing is skipped any more');
  const res = await engine.adoptStoryFile(picked.pick, { beforeLabel: 'before' });
  await settle();
  assert.equal(res.ok, true);
  assert.equal(store.get().objects.length, 1, 'what this version can show is on screen');
  assert.equal(disk.text(other), text, 'opening it writes nothing');
  assert.equal(st().status, 'saved');
  await rename('A small edit');
  assert.equal(st().status, 'saved', 'no question: writing it back loses nothing');
  const back = onDisk(other);
  assert.equal(back.name, 'A small edit');
  assert.deepEqual(back.objects[1], broken, 'the object this version cannot read is in the file exactly as it was');
  assert.deepEqual(back.chapters, [{ id: 'c1', title: 'The Belt' }], 'and so is a field it does not know');
});

test('M2 opening a story file from before the positions were corrected keeps its original text before the file is rewritten', async () => {
  await computer();
  const other = '/docs/Old.solarsystem.json';
  disk.change(other, OLDEST);
  disk.nextOpen = other;
  const picked = await engine.pickStoryFile();
  assert.equal(picked.pick.older, true);
  const res = await engine.adoptStoryFile(picked.pick, { beforeLabel: 'before' });
  await settle();
  assert.equal(res.ok, true);
  assert.equal(res.report.original.text, OLDEST, 'the message about the correction is handed the original text');
  assert.match(res.report.original.label, /as it was before it was opened here/);
  assert.notEqual(disk.text(other), OLDEST, 'the file now holds the corrected story');
  const all = await copies();
  let kept = null;
  for (const c of all) if ((await engine.copyText(c)) === OLDEST) kept = c;
  assert.ok(kept, 'and the original text is among the copies');
  assert.match(kept.label, /its trips are worked out again/, 'the copy says what opening it does');
});

test('M2 if the original text of an older file cannot be kept, the file is not opened at all', async () => {
  await computer();
  const other = '/docs/Old.solarsystem.json';
  disk.change(other, OLDEST);
  disk.nextOpen = other;
  const picked = await engine.pickStoryFile();
  // the file's original cannot be kept
  const put = copyStore.put;
  let n = 0;
  copyStore.put = (rec) => (++n === 1 ? Promise.resolve(undefined) : put(rec)); // (the file's original is kept first)
  const res = await engine.adoptStoryFile(picked.pick, { beforeLabel: 'before' });
  copyStore.put = put;
  assert.deepEqual([res.ok, res.noCopy, res.what], [false, true, 'file']);
  assert.equal(res.text, OLDEST);
  assert.equal(disk.text(other), OLDEST);
  assert.equal(store.get().scenarioName, 'My Story');
});

test('M1 a new, different story does not go into the present story file: the file is let go and stays as it is', async () => {
  await computerWithFile();
  await rename('Three weeks of work');
  const before = disk.text(FILE);
  assert.equal((await engine.keepPresentStory('Before a new empty scenario was started')).kept, true);
  engine.letFileGo();
  scenario.applyScenario(scenario.emptyScenario(), 'replace');
  scenario.saveNow();
  await settle();
  assert.equal(disk.text(FILE), before);
  assert.deepEqual([st().status, st().fileName], ['none', null]);
  assert.equal(inBrowser().fileBase, undefined, 'the new story has no file');
  await visit();
  assert.equal(st().status, 'none', 'and the file is not picked up again on the next visit');
  assert.ok((await copyNames('before')).includes('Three weeks of work'));
});

test('going back to an earlier copy keeps the present state first, and the story file follows without a question', async () => {
  const then = new Date(); then.setDate(then.getDate() - 1);
  await computerWithFile(story({ savedAt: then.toISOString() }));
  await rename('Today\'s mistake');
  const old = (await copies()).find((c) => c.kind === 'day' && c.day === dayOf(then));
  const res = await engine.replaceStory(await engine.copyText(old), 'Before going back to the copy of yesterday', { tag: old.stamp?.id });
  await settle();
  assert.equal(res.ok, true);
  assert.equal(store.get().scenarioName, 'My Story');
  assert.equal(inBrowser().name, 'My Story');
  assert.equal(st().status, 'saved');
  assert.equal(onDisk().name, 'My Story', 'the story file follows');
  const before = (await copies()).filter((c) => c.kind === 'before');
  assert.deepEqual(before.map((c) => [c.name, c.label]), [['Today\'s mistake', 'Before going back to the copy of yesterday']]);
  await engine.replaceStory(await engine.copyText(before[0]), 'Before going forward again', { tag: before[0].stamp?.id });
  await settle();
  assert.equal(onDisk().name, 'Today\'s mistake');
});

// ------------------------------------------------------------------ saves that fail (guarantee 7)

test('M3 a write that never finishes is not shown as saved; it is given up, reported, and does not hold up what comes next', async () => {
  await computer();
  engine._setLimitForTests(80);
  disk.nextSave = FILE;
  disk.hang = true;
  const first = engine.saveToFile();
  await new Promise((r) => setTimeout(r, 30));
  assert.notEqual(st().status, 'saved', 'not "saved" while the write is still going');
  assert.equal((await first).ok, false);
  assert.deepEqual([st().status, st().fileProblem.kind], ['failed', 'stuck']);
  // the next action is not stuck behind it
  disk.hang = false;
  disk.nextSave = '/docs/Somewhere else.solarsystem.json';
  assert.equal((await engine.saveToFile()).ok, true);
  assert.equal(st().status, 'saved');
  assert.equal(onDisk('/docs/Somewhere else.solarsystem.json').name, 'My Story');
});

test('M3/R3-3 a later write that hangs: the label does not go on saying "saved", and no second write is started behind it', async () => {
  await computerWithFile();
  engine._setLimitForTests(80);
  disk.hang = true; // (its swap never comes back: such a write cannot be stopped, and may still land)
  await rename('Never reaches the file');
  await new Promise((r) => setTimeout(r, 200));
  await settle();
  assert.deepEqual([st().status, st().fileProblem.kind], ['failed', 'stuck']);
  disk.hang = false;
  await rename('Typed afterwards');
  assert.equal(st().status, 'failed', 'NOT saved: while the first write may still land, nothing else is written to that file');
  assert.equal(onDisk().name, 'My Story');
  assert.equal(inBrowser().name, 'Typed afterwards', 'the browser has it, as always');
});

test('m6 a write that reaches the disk but is reported as failed is recognised by reading the file back: no false alarm, no false question', async () => {
  await computerWithFile();
  disk.lateError = 'InvalidStateError';
  await rename('Landed, but reported as failed');
  assert.equal(onDisk().name, 'Landed, but reported as failed');
  assert.equal(st().status, 'saved', 'the read after the write found the story in the file: that is what counts');
  disk.lateError = null;
  await rename('The next change');
  assert.equal(st().status, 'saved');
  assert.equal(onDisk().name, 'The next change');
});

test('a file locked by another program: reported, tried again with every change, and cleared when it works', async () => {
  await computerWithFile();
  disk.failWrite = 'InvalidStateError';
  assert.equal(await rename('While locked'), true, 'the browser\'s own copy is still saved');
  assert.deepEqual([st().status, st().fileProblem.kind], ['failed', 'in-use']);
  assert.equal(onDisk().name, 'My Story');
  assert.equal(inBrowser().name, 'While locked');
  disk.failWrite = null;
  await rename('Unlocked');
  assert.equal(st().status, 'saved');
  assert.equal(st().fileProblem, null);
  assert.equal(onDisk().name, 'Unlocked');
});

test('a read-only file and a vanished drive are told apart', async () => {
  await computerWithFile();
  disk.failWrite = 'NoModificationAllowedError';
  await rename('A');
  assert.equal(st().fileProblem.kind, 'read-only');
  disk.failWrite = 'NotFoundError';
  await rename('B');
  assert.equal(st().fileProblem.kind, 'missing');
  disk.failWrite = null;
  await engine.retrySave();
  await settle();
  assert.equal(st().status, 'saved');
  assert.equal(onDisk().name, 'B');
});

test('the browser\'s storage is full: said so, and the story file is still written', async () => {
  await computerWithFile();
  storage.full = true;
  assert.equal(await rename('Too big for the browser'), false);
  assert.equal(st().browserProblem.full, true);
  assert.equal(inBrowser().name, 'My Story', 'the browser kept its last good copy');
  assert.equal(onDisk().name, 'Too big for the browser', 'the file has the change');
  assert.equal(st().status, 'saved');
  assert.equal(inBrowser().fileBase.rev < onDisk().story.rev, true, 'the browser\'s old copy does not claim to have grown out of the file\'s newer version');
  storage.full = false;
  await rename('Room again');
  assert.equal(st().browserProblem, null);
  assert.equal(inBrowser().name, 'Room again');
});

test('the browser\'s storage is full and there is no story file: the failure is reported, not swallowed', async () => {
  await computer();
  storage.full = true;
  assert.equal(await rename('Nowhere to go'), false);
  assert.equal(st().browserProblem.full, true);
  assert.equal(st().status, 'none');
});

test('while only the clock moves, the file is not rewritten every few seconds; a change to the story is written at once', async () => {
  await computerWithFile();
  const before = disk.writes;
  for (let i = 1; i <= 5; i++) { store.set({ jd: T0 + i }); scenario.saveNow(); await settle(); }
  assert.equal(disk.writes, before, 'five saves of the moving clock, no write to the file yet');
  assert.equal(inBrowser().view.jd, T0 + 5, 'the browser has each of them');
  await rename('A real change');
  assert.equal(disk.writes, before + 1);
  assert.equal(onDisk().view.jd, T0 + 5, 'and the file then has the clock too');
});

// ------------------------------------------------------------------ stored text that cannot be read

test('damaged stored text is kept, not replaced by the example, and nothing is saved over it until the user has been told', async () => {
  const raw = '{"version":1,"name":"My Story","objects":[{"id":"st","na';
  const stored = await computer(raw);
  assert.deepEqual([stored.status, stored.reason, stored.kept], ['damaged', 'not-json', true]);
  assert.equal(scenario.readDamaged(), raw, 'set aside exactly as found');
  assert.equal(scenario.saveNow(), false);
  store.set({ scenarioName: 'Typing over it' });
  assert.equal(scenario.saveNow(), false);
  assert.equal(storage.getItem(KEY), raw, 'still the text that was found');
  const damaged = (await copies()).filter((c) => c.kind === 'damaged');
  assert.equal(damaged.length, 1);
  assert.equal(await engine.copyText(damaged[0]), raw, 'and it is among the copies too');
  scenario.releaseDamaged();
  assert.notEqual(storage.getItem(KEY), raw);
  assert.equal(scenario.readDamaged(), raw, 'the set-aside text stays');
});

test('a text written by a newer version of the tool is recognised as that, and kept', async () => {
  const raw = JSON.stringify({ ...story(), version: 2 });
  const stored = await computer(raw);
  assert.deepEqual([stored.status, stored.reason, stored.kept], ['damaged', 'newer-version', true]);
  assert.equal(scenario.saveNow(), false);
  assert.equal(storage.getItem(KEY), raw);
  scenario.releaseDamaged();
});

test('a stored text with an item this version cannot read: everything is loaded or carried along, nothing is dropped, and saving does not wait', async () => {
  const doc = story();
  const broken = { ...station('x', 'Broken'), motion: { kind: 'teleport' } };
  doc.objects.push(broken);
  const raw = JSON.stringify(doc);
  const stored = await computer(raw);
  assert.equal(stored.status, 'loaded');
  assert.equal(stored.skipped, undefined);
  assert.equal(store.get().objects.length, 1, 'what can be shown is on screen');
  assert.equal(scenario.saveNow(), true, 'saving goes on: the next save drops nothing');
  assert.deepEqual(JSON.parse(storage.getItem(KEY)).objects.at(-1), broken, 'the item is in the saved text exactly as it was');
  const res = scenario.validateScenario(JSON.parse(raw));
  assert.equal(res.notShown.length, 1);
  assert.match(res.notShown[0], /“Broken” moves in a way this version of the tool does not know/, 'said in plain words');
});

test('with the storage full the damaged text cannot be set aside: the caller is told so, and it is still not overwritten', async () => {
  await computer(null);
  const raw = '{"version":1,"na';
  storage.setItem(KEY, raw);
  storage.full = true;
  engine._forgetForTests();
  const stored = scenario.loadStored();
  assert.deepEqual([stored.status, stored.kept], ['damaged', false]);
  assert.equal(scenario.saveNow(), false);
  assert.equal(storage.getItem(KEY), raw);
  storage.full = false;
  scenario.releaseDamaged();
});

// ------------------------------------------------------------------ dated copies (guarantees 6 and 11)

test('the story as it was found on opening is the copy of the day it was last saved; a change makes today\'s copy', async () => {
  const then = new Date(); then.setDate(then.getDate() - 3); then.setHours(18, 0, 0, 0);
  await computer(story({ savedAt: then.toISOString() }));
  let list = await copies();
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].kind, list[0].day, list[0].name, list[0].objects, list[0].events], ['day', dayOf(then), 'My Story', 1, 1]);
  // looking around is not a change: no new copy
  store.set({ jd: T0 + 9 }); scenario.saveNow();
  assert.equal((await copies()).length, 1);
  // a change today: today's copy, and the earlier day's copy is untouched
  await rename('Changed today');
  await rename('Changed today, twice');
  list = await copies();
  assert.deepEqual(list.map((c) => [c.day, c.name]), [[dayOf(new Date()), 'Changed today, twice'], [dayOf(then), 'My Story']]);
  assert.equal(JSON.parse(await engine.copyText(list[1])).name, 'My Story');
});

test('B1/B2 start-up never replaces a dated copy with an older story: the older one is kept beside it', async () => {
  await computerWithFile();
  const old = storage.getItem(KEY);
  await rename('Chapters 1 to 9');
  storage.setItem(KEY, old); // the browser's copy is the older story again (a full storage, or an older build's tab)
  await visit();
  const list = await copies();
  assert.equal(list.find((c) => c.kind === 'day' && c.day === dayOf(new Date())).name, 'Chapters 1 to 9');
  assert.ok(list.some((c) => c.kind === 'before' && c.name === 'My Story' && /found in this browser on opening/.test(c.label)));
});

test('a dated copy that holds another story is set aside, not overwritten, when a new story takes the day', async () => {
  await computer();
  await rename('Written this morning');
  await engine.keepPresentStory('Before the example was loaded');
  scenario.applyScenario(scenario.exampleScenario(T0), 'replace');
  await rename('The example, edited');
  const list = await copies();
  assert.equal(list.find((c) => c.kind === 'day' && c.day === dayOf(new Date())).name, 'The example, edited');
  assert.ok(list.some((c) => c.kind === 'before' && c.name === 'Written this morning'));
});

test('today\'s copy survives a damaged start: the example does not take its place unseen', async () => {
  await computer();
  await rename('Written this morning');
  storage.setItem(KEY, '{"version":1,"na');
  await visit();
  scenario.releaseDamaged();
  await rename('Example, edited');
  assert.ok((await copyNames('before')).includes('Written this morning'), 'this morning\'s story is still there');
});

test('M4 a copy dated in the future (the clock was wrong once) does not stop today\'s copy', async () => {
  await computer();
  const future = new Date(); future.setDate(future.getDate() + 400);
  const text = JSON.stringify({ ...story({ name: 'From the future' }), story: { id: 'future00000001', rev: 3 } });
  await copyStore.put({ id: `day:${dayOf(future)}`, kind: 'day', day: dayOf(future), at: future.toISOString(), keptAt: future.toISOString(), label: '', name: 'From the future', objects: 1, events: 1, stamp: engine.readStory(text).stamp, text });
  await visit();
  await rename('Written today');
  const list = await copies();
  assert.ok(list.some((c) => c.kind === 'day' && c.day === dayOf(new Date()) && c.name === 'Written today'));
  assert.ok(list.some((c) => c.name === 'From the future'), 'and the future-dated one is left alone');
});

test('with the story\'s folder granted, the copies are also files beside the story file, and one question covers both on return', async () => {
  const then = new Date(); then.setDate(then.getDate() - 2);
  await computerWithFile(story({ savedAt: then.toISOString() }));
  disk.dirs.add('/elsewhere');
  disk.nextFolder = '/elsewhere';
  assert.deepEqual(await engine.chooseFolder(), { ok: false, reason: 'not-the-folder' });
  assert.equal(st().folderName, null);
  disk.nextFolder = '/docs';
  assert.deepEqual(await engine.chooseFolder(), { ok: true });
  assert.equal(st().folderName, 'docs');
  const sub = `/docs/${copiesFolderName('My Story.solarsystem.json')}`;
  assert.equal(JSON.parse(disk.text(`${sub}/My Story ${dayOf(then)}.solarsystem.json`)).name, 'My Story');
  await visit();
  assert.equal(st().status, 'waiting');
  const asked = disk.asked;
  await engine.keepSaving();
  await settle();
  assert.equal(disk.asked, asked + 1);
  assert.equal(st().status, 'saved');
  await rename('Through the folder');
  assert.equal(onDisk().name, 'Through the folder');
  disk.change(`${sub}/My Story 2026-11-30.solarsystem.json`, JSON.stringify(story({ name: 'From the laptop' })));
  const foreign = (await copies()).find((c) => c.day === '2026-11-30');
  assert.deepEqual([foreign.where, foreign.name], ['folder', 'From the laptop']);
  assert.equal(JSON.parse(await engine.copyText(foreign)).name, 'From the laptop');
});

// ------------------------------------------------------------------ opening a story file, and letting go of one

test('Open a story file: nothing changes until agreed; then its story is on screen, the old one is kept, and saving goes to it', async () => {
  await computer();
  const other = '/docs/Other.solarsystem.json';
  const text = JSON.stringify(story({ name: 'Brought from the laptop', objects: [station('a', 'Alpha'), station('b', 'Bravo')] }), null, 2);
  disk.change(other, text);
  disk.nextOpen = other;
  const picked = await engine.pickStoryFile();
  assert.equal(picked.ok, true);
  assert.deepEqual([picked.pick.name, picked.pick.summary.name, picked.pick.summary.objects, picked.pick.older, picked.pick.skipped.length], ['Other.solarsystem.json', 'Brought from the laptop', 2, false, 0]);
  assert.equal(store.get().scenarioName, 'My Story', 'nothing changed yet');
  const res = await engine.adoptStoryFile(picked.pick, { beforeLabel: 'Before Other.solarsystem.json was opened' });
  await settle();
  assert.deepEqual([res.ok, res.mayWrite], [true, true]);
  assert.equal(store.get().scenarioName, 'Brought from the laptop');
  assert.equal(st().fileName, 'Other.solarsystem.json');
  assert.equal(st().status, 'saved');
  assert.equal(disk.text(other), text, 'a file that is simply opened is not rewritten');
  assert.ok((await copyNames('before')).includes('My Story'));
  await rename('Edited here');
  assert.equal(onDisk(other).name, 'Edited here');
  assert.equal(typeof onDisk(other).story.id, 'string', 'the story gets its tag when it is first written');
});

test('a file that is not a story is refused in words, and nothing changes', async () => {
  await computer();
  disk.change('/docs/notes.json', '{"shopping":["tea"]}');
  disk.nextOpen = '/docs/notes.json';
  const picked = await engine.pickStoryFile();
  assert.equal(picked.ok, false);
  assert.ok(picked.errors.length > 0);
  assert.equal(store.get().scenarioName, 'My Story');
  assert.equal(st().status, 'none');
});

test('Stop saving to this file: the file stays as it is and is forgotten', async () => {
  await computerWithFile();
  await engine.stopUsingFile();
  assert.equal(st().status, 'none');
  await rename('After stopping');
  assert.equal(onDisk().name, 'My Story');
  await visit();
  assert.equal(st().status, 'none', 'and it is not remembered on the next visit');
});
