// Round 3: some of the majors of the second hostile review, as what must hold. Run against a42852f they FAIL.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { installPretendBrowser } from '../lib/pretend-browser.mjs';

const env = installPretendBrowser();
const { buildCatalog } = await import('../../src/data/catalog.js');
const { initEphemeris } = await import('../../src/sim/ephemeris.js');
const { store } = await import('../../src/sim/store.js');
const scenario = await import('../../src/sim/scenario.js');
const { EPHEMERIS_VERSION } = await import('../../src/sim/migrate.js');
const engine = await import('../../src/sim/storyFile.js');
const { judgeVersions } = await import('../../src/sim/storyRules.js');
const { civilToJd } = await import('../../src/astro/time.js');

initEphemeris(buildCatalog());
const { disk, storage, access, fire } = env;
const KEY = scenario.STORAGE_KEY;
const FILE = '/docs/My Story.solarsystem.json';
const T0 = civilToJd(2187, 3, 1);
const station = (id, name) => ({
  id, name, type: 'station', color: '#5aa9ff', notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true,
  motion: { kind: 'orbit', parent: 'earth', aKm: 42164, e: 0, iDeg: 0, omDeg: 0, wDeg: 0, m0Deg: 0, epochJd: T0 },
});
const story = (over = {}) => ({
  version: 1, ephemeris: EPHEMERIS_VERSION, name: 'My Story', savedAt: new Date().toISOString(),
  objects: [station('st', 'Gateway'), station('s2', 'Pallas Quick')], events: [{ id: 'e1', jd: T0 + 3, title: 'Arrival', notes: '', color: '#ffcc66' }],
  view: { jd: T0, focus: 'sun' }, ...over,
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function settle() { for (let i = 0; i < 6; i++) { await Promise.race([engine._idle(), sleep(60)]); await sleep(3); } }
async function visit() {
  await settle();
  engine._forgetForTests();
  disk.newVisit();
  const stored = scenario.loadStored();
  if (stored.status !== 'loaded') scenario.applyScenario(scenario.exampleScenario(T0), 'replace');
  await engine.startStoryFile(stored);
  await settle();
  return stored;
}
async function computer(doc = story()) {
  await settle();
  engine._forgetForTests();
  scenario.releaseDamaged();
  storage.clear(); storage.full = false;
  globalThis.indexedDB.wipe(); globalThis.indexedDB.refuse.clear();
  disk.reset();
  storage.setItem(KEY, JSON.stringify(doc));
  return visit();
}
async function computerWithFile(doc) {
  await computer(doc);
  disk.nextSave = FILE;
  assert.equal((await engine.saveToFile()).ok, true);
  await settle();
}
async function rename(name) { store.set({ scenarioName: name }); const ok = scenario.saveNow(); await settle(); return ok; }
const st = () => engine.storyFile.get();
const onDisk = (p = FILE) => JSON.parse(disk.text(p));
const everywhere = async () => JSON.stringify([...disk.files.values()].map((f) => f.text).concat([storage.getItem(KEY)], await Promise.all((await engine.listCopies()).map((c) => engine.copyText(c)))));

test('R3-4 another tab that only moves its clock does not put this tab behind: work here goes on being saved', async () => {
  await computer();
  const other = JSON.parse(storage.getItem(KEY)); other.view = { ...other.view, jd: T0 + 1 }; other.savedAt = new Date(Date.now() + 1000).toISOString();
  storage.setItem(KEY, JSON.stringify(other));
  fire('storage', { key: KEY });
  await settle();
  assert.equal(st().behind, false);
  assert.equal(await rename('AN EVENING OF WORK'), true);
  assert.equal(JSON.parse(storage.getItem(KEY)).name, 'AN EVENING OF WORK');
});

test('R3-4 work done in a tab that IS behind is kept as a copy at once, and every later change renews it', async () => {
  await computer();
  // another tab changes the story and saves
  const other = JSON.parse(storage.getItem(KEY)); other.name = 'changed in the other tab'; other.story = { ...(other.story ?? {}), rev: (other.story?.rev ?? 0) + 1 };
  storage.setItem(KEY, JSON.stringify(other));
  fire('storage', { key: KEY });
  await settle();
  assert.equal(st().behind, true);
  await rename('AN EVENING OF WORK IN THE BEHIND TAB');
  await settle();
  assert.equal(st().tabs.kept, true, 'the state says that what this tab holds is kept');
  assert.ok((await everywhere()).includes('AN EVENING OF WORK IN THE BEHIND TAB'), 'the work is among the copies');
  await rename('AND AN HOUR MORE');
  await settle();
  assert.ok((await everywhere()).includes('AND AN HOUR MORE'), 'the copy follows the work');
  assert.equal((await engine.listCopies()).filter((c) => c.id.startsWith('tab:')).length, 1, 'one copy, renewed');
  assert.equal(JSON.parse(storage.getItem(KEY)).name, 'changed in the other tab', 'the other tab\'s story is not overwritten');
});

test('R3-4 a behind tab whose copy store refuses says that its work is not kept', async () => {
  await computer();
  const other = JSON.parse(storage.getItem(KEY)); other.name = 'changed in the other tab'; other.story = { ...(other.story ?? {}), rev: (other.story?.rev ?? 0) + 1 };
  storage.setItem(KEY, JSON.stringify(other));
  globalThis.indexedDB.refuse.add('copies');
  fire('storage', { key: KEY });
  await rename('work with nowhere to go');
  await settle();
  assert.equal(st().behind, true);
  assert.equal(st().tabs.kept, false, 'said at once, so that the line can offer the download');
  globalThis.indexedDB.refuse.clear();
});

test('R3-6 a renamed file is not silently created again once the folder is granted', async () => {
  await computerWithFile();
  disk.nextFolder = '/docs';
  assert.equal((await engine.chooseFolder()).ok, true);
  await rename('chapter two');
  await visit();
  // he renames the file in Explorer
  const f = disk.files.get(FILE); disk.files.delete(FILE); disk.files.set('/docs/My Story, final.solarsystem.json', f);
  await engine.keepSaving();
  await settle();
  assert.equal(disk.files.has(FILE), false, `the file must not be made again without a question (state: ${st().status})`);
});

test('R3-9 an object the browser\'s copy holds but this version cannot read is carried along, and a healthy file is not written without a question', async () => {
  await computerWithFile();
  await rename('chapter two');
  assert.equal(onDisk().objects.length, 2);
  // one object in the browser's copy becomes unreadable (damage, or a newer version of the tool in another tab)
  const mine = JSON.parse(storage.getItem(KEY)); mine.objects[1].motion = { kind: 'a-kind-from-somewhere-else' };
  storage.setItem(KEY, JSON.stringify(mine));
  const stored = await visit();
  assert.equal(stored.status, 'loaded');
  assert.equal(stored.skipped, undefined, 'nothing is left out any more, so nothing is held');
  assert.equal(store.get().objects.length, 1, 'what this version can show is on screen');
  assert.equal(scenario.serializeScenario().objects.length, 2, 'and the other object is still in the text, untouched');
  await engine.keepSaving();
  await settle();
  assert.equal(st().status, 'question', 'a browser text with an unreadable item is not trusted as a later version of the file: he is asked');
  assert.equal(st().question.preferred, null);
  assert.equal(onDisk().objects.length, 2);
  assert.equal(onDisk().objects[1].motion.kind, 'orbit', 'the healthy file is as it was');
});

test('R3-10 "Save to a file" onto an existing file that cannot be read at that moment does not overwrite it', async () => {
  await computer();
  const OTHER = '/docs/Another Book.solarsystem.json';
  disk.change(OTHER, JSON.stringify(story({ name: 'ANOTHER BOOK, TWO YEARS OF WORK' })));
  const read = access.read;
  let failed = 0;
  access.read = async (h) => { if (h.path === OTHER && !failed++) throw Object.assign(new Error('The requested file could not be read'), { name: 'NotReadableError' }); return read(h); };
  disk.nextSave = OTHER;
  await engine.saveToFile();
  await settle();
  access.read = read;
  assert.ok((await everywhere()).includes('TWO YEARS OF WORK'), 'what the file held must still exist somewhere');
});

test('R3-11 going back to a copy of a different book does not put it into the present book\'s file', async () => {
  await computerWithFile(story({ name: 'BOOK B' }));
  const bookA = JSON.stringify({ ...story({ name: 'BOOK A' }), story: { id: 'another-tag', rev: 7 } });
  assert.equal(await engine.keepBefore(bookA, 'Book A, as it was'), true);
  await visit(); // the label reads "Keep saving to …"
  assert.equal(st().status, 'waiting');
  assert.equal((await engine.replaceStory(bookA, 'before going back')).ok, true);
  await settle();
  await engine.keepSaving();
  await settle();
  assert.equal(onDisk().name, 'BOOK B', `Book B's file must still hold Book B (state: ${st().status})`);
});

test('R3-12 with the computer\'s clock wrong, a copy just made is not deleted by the next one', async () => {
  await computer();
  for (let i = 0; i < 20; i++) assert.equal(await engine.keepBefore(JSON.stringify(story({ name: `earlier ${i}` })), `copy ${i}`), true);
  mock.timers.enable({ apis: ['Date'], now: new Date('2019-02-03T10:00:00Z') });
  try {
    assert.equal(await engine.keepBefore(JSON.stringify(story({ name: 'KEPT A MOMENT AGO' })), 'the one that matters'), true);
    assert.equal(await engine.keepBefore(JSON.stringify(story({ name: 'the next one' })), 'next'), true);
    const names = (await engine.listCopies()).map((c) => c.name);
    assert.ok(names.includes('KEPT A MOMENT AGO'), 'the copy made a moment ago must still be there');
  } finally { mock.timers.reset(); }
});

test('R3-8 after a split there is no default: counters decide nothing', () => {
  const base = { id: 't', rev: 4, d: 'base' };
  const weekendOnTheLaptop = { id: 't', rev: 7, d: 'laptop' }; // three saves
  const fiveSmallEditsHere = { id: 't', rev: 9, d: 'here' };
  assert.equal(judgeVersions({ file: weekendOnTheLaptop, mine: fiveSmallEditsHere, bases: [base] }).preferred, null);
  assert.equal(judgeVersions({ file: { id: 't', rev: 12, d: 'laptop' }, mine: fiveSmallEditsHere, bases: [base] }).preferred, null, 'both sides have changed: the file is not the default either');
});
