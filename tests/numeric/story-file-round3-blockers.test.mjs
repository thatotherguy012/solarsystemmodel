// Round 3: the three blockers of the second hostile review, as what must hold. Run against a42852f they FAIL.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installPretendBrowser } from '../lib/pretend-browser.mjs';

const env = installPretendBrowser();
const { buildCatalog } = await import('../../src/data/catalog.js');
const { initEphemeris } = await import('../../src/sim/ephemeris.js');
const { store } = await import('../../src/sim/store.js');
const scenario = await import('../../src/sim/scenario.js');
const { EPHEMERIS_VERSION } = await import('../../src/sim/migrate.js');
const engine = await import('../../src/sim/storyFile.js');
const { civilToJd } = await import('../../src/astro/time.js');

initEphemeris(buildCatalog());
const { disk, storage, access } = env;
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function settle() {
  for (let i = 0; i < 6; i++) { await Promise.race([engine._idle(), sleep(60)]); await sleep(3); }
}
async function visit() {
  await settle();
  engine._forgetForTests();
  disk.newVisit();
  const stored = scenario.loadStored();
  if (stored.status !== 'loaded') scenario.applyScenario(scenario.exampleScenario(T0), 'replace');
  await engine.startStoryFile(stored);
  await settle();
}
async function computerWithFile() {
  await settle();
  engine._forgetForTests();
  scenario.releaseDamaged();
  storage.clear(); storage.full = false;
  globalThis.indexedDB.wipe(); globalThis.indexedDB.refuse.clear();
  disk.reset();
  storage.setItem(KEY, JSON.stringify(story()));
  await visit();
  disk.nextSave = FILE;
  assert.equal((await engine.saveToFile()).ok, true);
  await settle();
}
async function rename(name) { store.set({ scenarioName: name }); const ok = scenario.saveNow(); await settle(); return ok; }
function elsewhere(text, change) {
  const d = JSON.parse(text);
  Object.assign(d, change);
  d.story = { ...(d.story ?? {}), rev: (d.story?.rev ?? 0) + 5 };
  return JSON.stringify(d, null, 2);
}
const st = () => engine.storyFile.get();
const onDisk = () => JSON.parse(disk.text(FILE));
const everywhere = async () => JSON.stringify([disk.text(FILE), storage.getItem(KEY), ...(await Promise.all((await engine.listCopies()).map((c) => engine.copyText(c))))]);

for (const then of ['Try again', 'an ordinary edit', 'only the clock moves']) {
  test(`R3-1 a read that fails while he answers "Use the file", then ${then}: the laptop's version is not overwritten`, async () => {
    await computerWithFile();
    await rename('ch1-2');
    assert.equal(st().status, 'saved');
    // the laptop saves a later version; a new visit here
    disk.change(FILE, elsewhere(disk.text(FILE), { name: 'WRITTEN ON THE LAPTOP' }));
    await visit();
    assert.equal(st().status, 'waiting');
    await engine.keepSaving();
    await settle();
    assert.equal(st().status, 'question');
    assert.equal(st().question.preferred, 'file');
    // he clicks "Use the file"; that one read fails
    const read = access.read;
    let failed = 0;
    access.read = async (h) => { if (!failed++) throw Object.assign(new Error('The requested file could not be read'), { name: 'NotReadableError' }); return read(h); };
    await engine.answerQuestion('file');
    await settle();
    access.read = read;
    if (then === 'Try again') await engine.retrySave();
    else if (then === 'an ordinary edit') await rename('ch1-3 typed here');
    else { store.set({ jd: store.get().jd + 1 }); scenario.saveNow(); }
    await settle();
    await sleep(50);
    await settle();
    const laptopKept = (await everywhere()).includes('LAPTOP');
    assert.ok(laptopKept, `the laptop's text must still exist somewhere (file now: "${onDisk().name}", label state: ${st().status})`);
    assert.equal(onDisk().name, 'WRITTEN ON THE LAPTOP', 'and the file must not have been written without his answer');
  });
}

test('R3-2 "Try again" in a dialog that has gone stale does not overwrite a newer file', async () => {
  await computerWithFile();
  disk.failWrite = 'InvalidStateError'; // locked by a sync tool
  await rename('ch1 plus one line');
  assert.equal(st().status, 'failed');
  // he opens "What to do…"; meanwhile the laptop's version arrives and the lock goes
  disk.change(FILE, elsewhere(disk.text(FILE), { name: 'WRITTEN ON THE LAPTOP' }));
  disk.failWrite = null;
  store.set({ jd: store.get().jd + 1 }); scenario.saveNow(); // the clock runs under the open dialog
  await settle();
  assert.equal(st().status, 'question', 'the autosave rightly finds the newer file and asks');
  await engine.retrySave(); // the old dialog still offers "Try again"
  await settle();
  assert.equal(onDisk().name, 'WRITTEN ON THE LAPTOP', `the file must not be overwritten (label state: ${st().status})`);
});

test('R3-3 a write whose swap does not come back: no other write is started, it cannot land over newer text, and "saved" waits for the truth', async () => {
  await computerWithFile();
  engine._setLimitForTests(80);
  // write 1 hangs in its close(): it reaches the disk only when released, and cannot be stopped
  let release;
  disk.hook = (op) => (op === 'close' && !release ? new Promise((resolve) => { release = resolve; }) : null);
  await rename('first edit (its write hangs)');
  await sleep(150);
  await settle();
  assert.equal(st().status, 'failed', 'after the limit: NOT saved');
  assert.equal(st().fileProblem.kind, 'stuck');
  disk.hook = null;
  await rename('second edit');
  assert.equal(st().status, 'failed', 'still NOT saved: the first write may still land, so no second one is started');
  assert.equal(onDisk().name, 'My Story', 'and nothing has been written meanwhile');
  release(); // now write 1 finishes
  await sleep(60);
  await settle();
  assert.equal(onDisk().name, 'second edit', 'once it has come back, the latest story is written');
  assert.equal(st().status, 'saved');
});

test('R3-3 a write that is slow BEFORE its swap is taken back: it never lands, and the next save goes through', async () => {
  await computerWithFile();
  engine._setLimitForTests(80);
  let release;
  disk.hook = (op) => (op === 'write' && !release ? new Promise((resolve) => { release = resolve; }) : null);
  await rename('first edit (slow before the swap)');
  await sleep(150);
  await settle();
  assert.equal(st().status, 'failed');
  release(); // the slow step comes back: the write sees that it was given up, and aborts
  disk.hook = null;
  await sleep(40);
  await settle();
  await rename('second edit');
  assert.equal(onDisk().name, 'second edit');
  assert.equal(st().status, 'saved');
  await sleep(60);
  assert.equal(onDisk().name, 'second edit', 'the first write never landed');
});

test('R3-3 the file is changed by another computer between the read and the swap: the write is taken back and he is asked', async () => {
  await computerWithFile();
  let done = false;
  disk.hook = (op) => { if (op === 'write' && !done) { done = true; disk.change(FILE, elsewhere(disk.text(FILE), { name: 'WRITTEN ON THE LAPTOP' })); } return null; };
  await rename('typed here at the same moment');
  disk.hook = null;
  assert.equal(onDisk().name, 'WRITTEN ON THE LAPTOP', 'the laptop\'s text is not overwritten');
  assert.equal(st().status, 'question');
});
