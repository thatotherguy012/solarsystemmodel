// The story file as a whole (src/sim/storyFile.js, src/sim/scenario.js), run against a pretend disk and a pretend
// browser store (tests/lib/pretend-browser.mjs): saving to a file, coming back, a newer file on disk, a refused
// permission, failed saves, damaged stored text, dated copies and going back to one.
// What this cannot show is the real browser: its dialogs, its permission question and real writing to disk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installPretendBrowser } from '../lib/pretend-browser.mjs';

const env = installPretendBrowser(); // before the app's modules are loaded: they look for the browser when imported
const { buildCatalog } = await import('../../src/data/catalog.js');
const { initEphemeris } = await import('../../src/sim/ephemeris.js');
const { store } = await import('../../src/sim/store.js');
const scenario = await import('../../src/sim/scenario.js');
const { EPHEMERIS_VERSION } = await import('../../src/sim/migrate.js');
const engine = await import('../../src/sim/storyFile.js');
const { dayOf, copiesFolderName } = await import('../../src/sim/storyRules.js');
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
const story = (over = {}) => ({
  version: 1, ephemeris: EPHEMERIS_VERSION, name: 'My Story', savedAt: new Date().toISOString(),
  objects: [station('st', 'Gateway')], events: [{ id: 'e1', jd: T0 + 3, title: 'Arrival', notes: '', color: '#ffcc66' }],
  view: { jd: T0, focus: 'sun' }, ...over,
});

/** Wait until the engine has nothing under way (file operations run one after another; copies are stored aside). */
async function settle() {
  for (let i = 0; i < 6; i++) { await engine._idle(); await new Promise((r) => setTimeout(r, 3)); }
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
  globalThis.indexedDB.wipe();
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
const st = () => engine.storyFile.get();
const onDisk = (path = FILE) => JSON.parse(disk.text(path));
const inBrowser = () => JSON.parse(storage.getItem(KEY));
const copies = async () => { await settle(); return engine.listCopies(); };

// ------------------------------------------------------------------ saving to a file

test('Save to a file writes the version 1 document, nothing added, and every later save goes there too', async () => {
  await computer();
  assert.equal(st().status, 'none');
  disk.nextSave = FILE;
  const res = await engine.saveToFile();
  assert.deepEqual([res.ok, res.remembered], [true, true]);
  assert.equal(st().status, 'saved');
  assert.equal(st().fileName, 'My Story.solarsystem.json');
  const doc = onDisk();
  assert.equal(doc.version, 1);
  assert.deepEqual(Object.keys(doc).sort(), Object.keys(scenario.serializeScenario()).sort(), 'the file is the scenario document and nothing else');
  assert.equal(disk.text(FILE), JSON.stringify(doc, null, 2), 'written to be read by a person too');
  assert.ok(scenario.validateScenario(doc).ok);

  assert.equal(await rename('Chapter Two'), true);
  assert.equal(onDisk().name, 'Chapter Two');
  assert.equal(inBrowser().name, 'Chapter Two', 'the browser keeps its own copy as before');
  assert.equal(st().status, 'saved');
  assert.ok(st().savedAt > 0);
});

test('a cancelled Save dialog changes nothing', async () => {
  await computer();
  disk.nextSave = null;
  assert.deepEqual(await engine.saveToFile(), { ok: false, cancelled: true });
  assert.equal(st().status, 'none');
  assert.equal(disk.files.size, 0);
});

// ------------------------------------------------------------------ coming back

test('coming back: the file is remembered, nothing is written until the user says so, then it carries on', async () => {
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
  assert.equal(st().status, 'saved');
  assert.equal(onDisk().name, 'Written while waiting', 'the file was as this browser left it, so it is brought up to date without a question');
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

// ------------------------------------------------------------------ a newer file on disk

test('the file was changed on another computer: the tool asks, and overwrites neither', async () => {
  await computerWithFile();
  await visit();
  const elsewhere = JSON.stringify({ ...onDisk(), name: 'Edited on the laptop', savedAt: '2026-12-23T09:00:00.000Z' }, null, 2);
  disk.change(FILE, elsewhere);
  await engine.keepSaving();
  await settle();
  assert.equal(st().status, 'question');
  assert.equal(st().question.verdict, 'file-newer');
  assert.equal(st().question.file.name, 'Edited on the laptop');
  assert.equal(st().question.browser.name, 'My Story');
  assert.equal(disk.text(FILE), elsewhere, 'the file is untouched');
  assert.equal(inBrowser().name, 'My Story', 'the browser\'s copy is untouched');
  // work done before answering stays in the browser and does not reach the file
  await rename('Typed before answering');
  assert.equal(disk.text(FILE), elsewhere);
});

test('choosing the file: its story comes on screen, and what the browser had is kept as a copy', async () => {
  await computerWithFile();
  await visit();
  disk.change(FILE, JSON.stringify({ ...onDisk(), name: 'Edited on the laptop' }, null, 2));
  await engine.keepSaving();
  const res = await engine.answerQuestion('file');
  await settle();
  assert.equal(res.ok, true);
  assert.equal(store.get().scenarioName, 'Edited on the laptop');
  assert.equal(inBrowser().name, 'Edited on the laptop');
  assert.equal(st().status, 'saved');
  assert.equal(st().question, null);
  const kept = (await copies()).filter((c) => c.kind === 'before');
  assert.equal(kept.length, 1);
  assert.equal(kept[0].name, 'My Story');
  // and saving goes on to the file
  await rename('Carried on');
  assert.equal(onDisk().name, 'Carried on');
});

test('both changed: the tool asks; choosing the browser\'s copy writes it and keeps the file\'s text as a copy', async () => {
  await computerWithFile();
  await visit();
  await rename('Changed here');
  const there = JSON.stringify({ ...onDisk(), name: 'Changed there' }, null, 2);
  disk.change(FILE, there);
  await engine.keepSaving();
  await settle();
  assert.equal(st().question.verdict, 'both-changed');
  assert.equal(disk.text(FILE), there);
  const res = await engine.answerQuestion('browser');
  await settle();
  assert.equal(res.ok, true);
  assert.equal(onDisk().name, 'Changed here');
  const kept = (await copies()).filter((c) => c.kind === 'before');
  assert.deepEqual(kept.map((c) => c.name), ['Changed there']);
  assert.equal(await engine.copyText(kept[0]), there, 'the copy is the file\'s text exactly as it was');
});

test('the file is changed by something else while the page is open: the next save asks instead of overwriting', async () => {
  await computerWithFile();
  const other = JSON.stringify({ ...onDisk(), name: 'Saved by another tab' }, null, 2);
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

test('a file that cannot be read as a story is never written over without asking', async () => {
  await computerWithFile();
  await visit();
  disk.change(FILE, '{"version":1,"name":"My St');
  await engine.keepSaving();
  await settle();
  assert.equal(st().status, 'question');
  assert.equal(st().question.verdict, 'file-unreadable');
  assert.equal(disk.text(FILE), '{"version":1,"name":"My St');
  await engine.answerQuestion('browser');
  await settle();
  assert.equal(onDisk().name, 'My Story');
  const damaged = (await copies()).filter((c) => c.kind === 'damaged');
  assert.equal(await engine.copyText(damaged[0]), '{"version":1,"name":"My St', 'the unreadable text is kept as it was');
});

test('a deleted story file is simply written again', async () => {
  await computerWithFile();
  await visit();
  disk.files.delete(FILE);
  await engine.keepSaving();
  await settle();
  assert.equal(st().status, 'saved');
  assert.equal(onDisk().name, 'My Story');
});

// ------------------------------------------------------------------ saves that fail

test('a file locked by another program: the failure is reported, tried again with every change, and cleared when it works', async () => {
  await computerWithFile();
  disk.failWrite = 'InvalidStateError';
  assert.equal(await rename('While locked'), true, 'the browser\'s own copy is still saved');
  assert.equal(st().status, 'failed');
  assert.equal(st().fileProblem.kind, 'in-use');
  assert.equal(onDisk().name, 'My Story');
  assert.equal(inBrowser().name, 'While locked');
  await rename('Still locked');
  assert.equal(st().status, 'failed');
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
  assert.equal(stored.status, 'damaged');
  assert.equal(stored.reason, 'not-json');
  assert.equal(stored.kept, true);
  assert.equal(scenario.readDamaged(), raw, 'set aside exactly as found');
  // the example is on screen (visit() put it there, as main.js does), and autosave would overwrite the text: it must not
  assert.equal(scenario.saveNow(), false);
  store.set({ scenarioName: 'Typing over it' });
  assert.equal(scenario.saveNow(), false);
  assert.equal(storage.getItem(KEY), raw, 'still the text that was found');
  const damaged = (await copies()).filter((c) => c.kind === 'damaged');
  assert.equal(damaged.length, 1);
  assert.equal(await engine.copyText(damaged[0]), raw, 'and it is among the copies too');
  // once the message has been shown and closed, saving goes on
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

test('a text of which only part can be read: the rest is loaded, the whole text is kept, and saving waits', async () => {
  const doc = story();
  doc.objects.push({ ...station('x', 'Broken'), motion: { kind: 'teleport' } });
  const raw = JSON.stringify(doc);
  const stored = await computer(raw);
  assert.equal(stored.status, 'loaded');
  assert.equal(stored.skipped.length, 1);
  assert.match(stored.skipped[0], /Broken/);
  assert.equal(store.get().objects.length, 1, 'what could be read is on screen');
  assert.equal(scenario.readDamaged(), raw);
  assert.equal(scenario.saveNow(), false, 'the next save would drop the unread object for good: it waits');
  assert.equal(storage.getItem(KEY), raw);
  scenario.releaseDamaged();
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

// ------------------------------------------------------------------ dated copies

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

test('going back to an earlier copy puts it on screen and keeps the present state as a copy first', async () => {
  const then = new Date(); then.setDate(then.getDate() - 1);
  await computerWithFile(story({ savedAt: then.toISOString() }));
  await rename('Today\'s mistake');
  const old = (await copies()).find((c) => c.day === dayOf(then));
  const res = await engine.replaceStory(await engine.copyText(old), 'Before going back to the copy of yesterday');
  await settle();
  assert.equal(res.ok, true);
  assert.equal(store.get().scenarioName, 'My Story');
  assert.equal(inBrowser().name, 'My Story');
  assert.equal(onDisk().name, 'My Story', 'the story file follows');
  const before = (await copies()).filter((c) => c.kind === 'before');
  assert.deepEqual(before.map((c) => [c.name, c.label]), [['Today\'s mistake', 'Before going back to the copy of yesterday']]);
  // and one can go forward again from the same list
  await engine.replaceStory(await engine.copyText(before[0]), 'Before going forward again');
  assert.equal(store.get().scenarioName, 'Today\'s mistake');
});

test('a story replaced as a whole (new scenario, example, import) is kept as a copy first', async () => {
  await computer();
  await rename('Three weeks of work');
  await engine.keepPresentStory('Before a new empty scenario was started');
  scenario.applyScenario(scenario.emptyScenario(), 'replace');
  scenario.saveNow();
  const list = await copies();
  assert.ok(list.some((c) => c.kind === 'before' && c.name === 'Three weeks of work'), 'the replaced story is in the list');
  assert.ok(list.some((c) => c.kind === 'day' && c.name === 'Untitled scenario'), 'today\'s copy is the new, empty one');
});

test('today\'s copy is set aside before a damaged start could overwrite it with the example', async () => {
  await computer();
  await rename('Written this morning');
  storage.setItem(KEY, '{"version":1,"na');
  await visit();
  scenario.releaseDamaged();
  await rename('Example, edited');
  const list = await copies();
  assert.ok(list.some((c) => c.kind === 'before' && c.name === 'Written this morning'), 'this morning\'s story is still there');
});

test('with the story\'s folder granted, the copies are also files beside the story file, and one question covers both on return', async () => {
  const then = new Date(); then.setDate(then.getDate() - 2);
  await computerWithFile(story({ savedAt: then.toISOString() }));
  // a folder that does not hold the story file is refused, in words
  disk.dirs.add('/elsewhere');
  disk.nextFolder = '/elsewhere';
  assert.deepEqual(await engine.chooseFolder(), { ok: false, reason: 'not-the-folder' });
  assert.equal(st().folderName, null);
  disk.nextFolder = '/docs';
  assert.deepEqual(await engine.chooseFolder(), { ok: true });
  assert.equal(st().folderName, 'docs');
  const sub = `/docs/${copiesFolderName('My Story.solarsystem.json')}`;
  assert.equal(JSON.parse(disk.text(`${sub}/My Story ${dayOf(then)}.solarsystem.json`)).name, 'My Story');
  // on return, one question (for the folder), and the story file is reached through it
  await visit();
  assert.equal(st().status, 'waiting');
  const asked = disk.asked;
  await engine.keepSaving();
  await settle();
  assert.equal(disk.asked, asked + 1);
  assert.equal(st().status, 'saved');
  await rename('Through the folder');
  assert.equal(onDisk().name, 'Through the folder');
  // a copy made on another computer and synced into the folder is listed too
  disk.change(`${sub}/My Story 2026-11-30.solarsystem.json`, JSON.stringify(story({ name: 'From the laptop' })));
  const list = await copies();
  const foreign = list.find((c) => c.day === '2026-11-30');
  assert.deepEqual([foreign.where, foreign.name], ['folder', 'From the laptop']);
  assert.equal(JSON.parse(await engine.copyText(foreign)).name, 'From the laptop');
});

// ------------------------------------------------------------------ opening a story file, and letting go of one

test('Open a story file: nothing changes until agreed; then its story is on screen, the old one is kept, and saving goes to it', async () => {
  await computer();
  const other = '/docs/Other.solarsystem.json';
  disk.change(other, JSON.stringify(story({ name: 'Brought from the laptop', objects: [station('a', 'Alpha'), station('b', 'Bravo')] }), null, 2));
  disk.nextOpen = other;
  const picked = await engine.pickStoryFile();
  assert.equal(picked.ok, true);
  assert.deepEqual([picked.pick.name, picked.pick.summary.name, picked.pick.summary.objects], ['Other.solarsystem.json', 'Brought from the laptop', 2]);
  assert.equal(store.get().scenarioName, 'My Story', 'nothing changed yet');
  const res = await engine.adoptStoryFile(picked.pick, 'Before Other.solarsystem.json was opened');
  await settle();
  assert.deepEqual([res.ok, res.mayWrite], [true, true]);
  assert.equal(store.get().scenarioName, 'Brought from the laptop');
  assert.equal(st().fileName, 'Other.solarsystem.json');
  assert.equal(st().status, 'saved');
  assert.ok((await copies()).some((c) => c.kind === 'before' && c.name === 'My Story'));
  await rename('Edited here');
  assert.equal(onDisk(other).name, 'Edited here');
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
