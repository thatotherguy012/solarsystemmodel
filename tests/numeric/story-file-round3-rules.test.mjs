// Round 3: the rest of the second hostile review's findings and the twelve rules, as what must hold.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  engine, scenario, rules, store, disk, storage, fire, KEY, FILE, T0, story, station, sleep, settle, visit, computer, computerWithFile, rename, elsewhere,
  otherTabSaves, st, onDisk, inBrowser, copies, everywhere,
} from '../lib/story-harness.mjs';

const { decideFile, judgeTabs } = rules;
const S = (id, rev, d) => ({ id, rev, d });

// ------------------------------------------------------------------ rule 1: one road, and buttons carry no permission

test('rule 1: nothing but a continuation, a first write, or an answer to THIS question about THIS text leads to a write', () => {
  const mine = S('x', 12, 'M'), base = S('x', 11, 'B');
  const fileStory = (stamp, text = 'T') => ({ kind: 'story', text, stamp });
  const q = (text, browserMayReplace = true) => ({ file: text == null ? null : { text }, browserMayReplace });
  const run = (o) => decideFile({ mine, bases: [base], base, standIn: false, ...o }).do;
  assert.equal(run({ found: fileStory(S('x', 12, 'M')) }), 'instep');
  assert.equal(run({ found: fileStory(base) }), 'write', 'a continuation');
  assert.equal(run({ found: fileStory(S('x', 14, 'F')) }), 'ask');
  // an answer counts only for the question on screen, and only if it was asked about exactly this text
  assert.equal(run({ found: fileStory(S('x', 14, 'F'), 'T'), answer: { choice: 'browser' }, question: q('T') }), 'write');
  assert.equal(run({ found: fileStory(S('x', 15, 'G'), 'CHANGED SINCE'), answer: { choice: 'browser' }, question: q('T') }), 'ask', 'the file changed after the question was asked');
  assert.equal(run({ found: fileStory(S('x', 14, 'F'), 'T'), answer: { choice: 'browser' }, question: null }), 'ask', 'no question is on screen');
  assert.equal(run({ found: fileStory(S('x', 14, 'F'), 'T'), answer: { choice: 'browser' }, question: q('T', false) }), 'ask', 'the question did not offer it');
  assert.equal(run({ found: fileStory(S('x', 14, 'F'), 'T'), answer: { choice: 'file' }, question: q('T') }), 'take');
  assert.equal(run({ found: fileStory(S('x', 14, 'F'), 'T'), answer: { choice: 'browser' }, question: q('T'), standIn: true }), 'ask', 'never the example');
  // an empty file is written only when he has just chosen it in the Save dialog
  assert.equal(run({ found: { kind: 'empty', text: '' } }), 'ask');
  assert.equal(run({ found: { kind: 'empty', text: '' }, first: {} }), 'write');
  // a file chosen in the Save dialog that holds something: only with his say-so for exactly that text
  assert.equal(run({ found: fileStory(S('y', 3, 'O'), 'OTHER BOOK'), first: {} }), 'ask');
  assert.equal(run({ found: fileStory(S('y', 3, 'O'), 'OTHER BOOK'), first: { replace: 'OTHER BOOK' } }), 'write');
  assert.equal(run({ found: fileStory(S('y', 3, 'O'), 'OTHER BOOK, CHANGED'), first: { replace: 'OTHER BOOK' } }), 'ask');
  // a file from a newer version of the tool is never replaced, whatever was clicked
  assert.equal(run({ found: { kind: 'newer', text: 'N' }, answer: { choice: 'browser' }, question: q('N') }), 'ask');
  assert.equal(decideFile({ found: { kind: 'newer', text: 'N' }, mine, bases: [], base: null }).ask.browserMayReplace, false);
  // a file that is not there: asked; written again only on his answer
  assert.equal(run({ found: { kind: 'missing', text: null } }), 'ask');
  assert.equal(run({ found: { kind: 'missing', text: null }, answer: { choice: 'browser' }, question: q(null) }), 'write');
  // what is kept first: everything that is not a plain continuation
  assert.equal(decideFile({ found: fileStory(base), mine, bases: [base], base }).copyFirst, false);
  assert.equal(decideFile({ found: fileStory(S('x', 14, 'F'), 'T'), mine, bases: [base], base, answer: { choice: 'browser' }, question: q('T') }).copyFirst, true);
});

test('rule 1: a dialog that has gone stale answers nothing', async () => {
  await computerWithFile();
  await visit();
  await rename('Changed here');
  disk.change(FILE, elsewhere(disk.text(FILE), { name: 'Changed there' }));
  await engine.keepSaving();
  await settle();
  const first = st().question.id;
  // the file changes again while the dialog is open; a look puts the question afresh
  disk.change(FILE, elsewhere(disk.text(FILE), { name: 'Changed there, again' }));
  await engine.lookNow();
  await settle();
  assert.notEqual(st().question.id, first, 'a new question');
  const res = await engine.answerQuestion('browser', { id: first }); // the old dialog's button
  await settle();
  assert.deepEqual([res.ok, res.stale], [false, true]);
  assert.equal(onDisk().name, 'Changed there, again');
});

test('rule 2: a read that fails while he answers leaves the question open and nothing changed', async () => {
  await computerWithFile();
  await visit();
  await rename('Changed here');
  disk.change(FILE, elsewhere(disk.text(FILE), { name: 'Changed there' }));
  await engine.keepSaving();
  await settle();
  let failed = 0;
  disk.hook = (op) => { if (op === 'read' && !failed++) throw Object.assign(new Error('The requested file could not be read'), { name: 'NotReadableError' }); return null; };
  const res = await engine.answerQuestion('file');
  await settle();
  disk.hook = null;
  assert.deepEqual([res.ok, res.unread], [false, true]);
  assert.equal(st().status, 'question', 'still a question: never "failed", never "may write"');
  assert.equal(store.get().scenarioName, 'Changed here');
  assert.equal((await engine.answerQuestion('file', { id: st().question.id })).ok, true, 'and it can be answered again');
  assert.equal(store.get().scenarioName, 'Changed there');
});

test('rule 2: a remembered file that is found empty is asked about, not written', async () => {
  await computerWithFile();
  await visit();
  disk.change(FILE, '');
  await rename('One more line');
  await engine.keepSaving();
  await settle();
  assert.deepEqual([st().status, st().question.kind], ['question', 'empty']);
  assert.equal(disk.text(FILE), '');
});

// ------------------------------------------------------------------ rule 3: "saved" is worked out

test('R3-15 from the moment the story changes the label is not "saved"; a read that hangs ends in NOT saved', async () => {
  await computerWithFile();
  assert.equal(st().status, 'saved');
  engine._setLimitForTests(80);
  disk.hook = (op) => (op === 'read' ? new Promise(() => {}) : null); // every read hangs
  store.set({ scenarioName: 'Typed just now' });
  assert.equal(st().status, 'saving', 'at once, before the autosave has even run');
  scenario.saveNow();
  await sleep(40);
  assert.equal(st().status, 'saving');
  await sleep(200);
  assert.equal(st().status, 'failed', 'after the limit, whichever step was the slow one');
  disk.hook = null;
});

test('R3-15 on coming back "saved" is not shown before the file has been read', async () => {
  await computerWithFile();
  await rename('Chapter two');
  await settle();
  engine._forgetForTests();
  const seen = [];
  engine.storyFile.subscribe((s) => seen.push(s.status));
  let release;
  disk.hook = (op) => (op === 'read' && !release ? new Promise((r) => { release = r; }) : null);
  const starting = engine.startStoryFile(scenario.loadStored()); // (the permission is still there: no new visit)
  for (let i = 0; i < 400 && !release; i++) await sleep(10); // (until the start has reached its reading of the file, however busy the computer is)
  assert.equal(typeof release, 'function', 'the start reads the file');
  await sleep(30);
  assert.ok(!seen.includes('saved'), `no "saved" while the read is under way (seen: ${[...new Set(seen)].join(', ')})`);
  release();
  await starting; await settle();
  assert.equal(st().status, 'saved');
});

test('rule 3: a change made by another computer is found at the next look, and "saved" goes', async () => {
  await computerWithFile();
  assert.equal(st().status, 'saved');
  disk.change(FILE, elsewhere(disk.text(FILE), { name: 'Changed on the laptop' }));
  await engine.lookNow();
  await settle();
  assert.equal(st().status, 'question');
  assert.equal(st().question.preferred, 'file', 'this browser has no changes of its own: the file is the default');
});

test('rule 3: a write begun and landed after the page has gone is recognised on the next visit as this page\'s own', async () => {
  await computerWithFile();
  engine._setLimitForTests(80);
  let release;
  disk.hook = (op) => (op === 'close' && !release ? new Promise((r) => { release = r; }) : null);
  await rename('Written as the page was closed');
  await sleep(150);
  // more work reaches the browser only
  disk.hook = null;
  await rename('And one more edit');
  assert.equal(onDisk().name, 'My Story');
  await settle();
  engine._forgetForTests(); // the page is closed...
  release(); // ...and only then does its write land
  await sleep(20);
  await visit();
  assert.equal(onDisk().name, 'Written as the page was closed');
  await engine.keepSaving();
  await settle();
  assert.equal(st().status, 'saved', 'no question: the file holds a version this story grew out of');
  assert.equal(onDisk().name, 'And one more edit');
});

// ------------------------------------------------------------------ rule 4: truthful lineage

test('R3-20 two files made from one story do not share a tag, and the afternoon\'s work gets its dated copy', async () => {
  await computerWithFile();
  const first = onDisk().story.id;
  const SECOND = '/docs/Second.solarsystem.json';
  disk.nextSave = SECOND;
  assert.equal((await engine.saveToFile()).ok, true);
  await settle();
  assert.notEqual(onDisk(SECOND).story.id, first);
  assert.equal(onDisk().story.id, first, 'the first file is as it was');
  await rename('An afternoon in the second file');
  const today = (await copies()).filter((c) => c.kind === 'day');
  assert.ok(today.some((c) => c.name === 'An afternoon in the second file'), 'today\'s copy follows the story');
});

test('R3-14 the tool\'s own example is still known as that on the next visit: it never goes into the story file', async () => {
  await computerWithFile(story({ name: 'Three weeks of work' }));
  storage.setItem(KEY, '{"version":1,"objects":[{"cut short');
  await visit();
  scenario.releaseDamaged(); // "Carry on with the example": it is saved in the browser
  await settle();
  assert.equal(inBrowser().name, 'Example scenario');
  await visit(); // the SECOND visit: the browser now holds a readable story, the example
  await engine.keepSaving();
  await settle();
  assert.deepEqual([st().question.relation, st().question.preferred, st().question.browserMayReplace], ['stand-in', 'file', false]);
  assert.equal(onDisk().name, 'Three weeks of work');
  assert.equal((await engine.answerQuestion('browser')).ok, false, 'and it cannot be forced');
  assert.equal(onDisk().name, 'Three weeks of work');
});

test('R3-14 the example as an older copy of the tool saved it (no tag, no mark) is known by what it holds', async () => {
  await computerWithFile(story({ name: 'Three weeks of work' }));
  const ex = scenario.exampleScenario(T0); delete ex.story; // an older build opened once, found nothing, and saved its example
  storage.setItem(KEY, JSON.stringify({ ...ex, savedAt: new Date().toISOString() }));
  await visit();
  await engine.keepSaving();
  await settle();
  assert.deepEqual([st().question.relation, st().question.browserMayReplace], ['stand-in', false]);
  assert.equal(onDisk().name, 'Three weeks of work');
});

test('R3-16 after the browser\'s text was lost, his own story brought back from a copy is still the file\'s story', async () => {
  await computerWithFile(story({ name: 'Three weeks of work' }));
  await rename('Three weeks and a day');
  storage.setItem(KEY, 'garbage');
  await visit();
  scenario.releaseDamaged();
  await settle();
  const own = (await copies()).find((c) => c.name === 'Three weeks and a day');
  const text = await engine.copyText(own);
  assert.equal(engine.describeCopy(text, own.stamp?.id).relation, 'same');
  const res = await engine.replaceStory(text, 'before', { tag: own.stamp?.id });
  assert.deepEqual([res.ok, res.fileLetGo], [true, null]);
  await engine.keepSaving();
  await settle();
  assert.equal(st().status, 'saved', 'the file holds this very story: nothing to ask');
  assert.equal(onDisk().name, 'Three weeks and a day');
});

// ------------------------------------------------------------------ rule 5: another story never goes into the present file

test('rule 5: a copy with no tag on record is offered both ways, and each does what it says', async () => {
  for (const as of ['same', 'other']) {
    await computerWithFile(story({ name: 'BOOK B' }));
    await rename('BOOK B, chapter two');
    const untagged = JSON.stringify(story({ name: 'AN OLD DRAFT' }));
    const before = disk.text(FILE);
    assert.equal(engine.describeCopy(untagged).relation, 'unknown');
    assert.equal((await engine.replaceStory(untagged, 'before')).needChoice, true, 'not without his answer');
    assert.equal(store.get().scenarioName, 'BOOK B, chapter two');
    const res = await engine.replaceStory(untagged, 'before', { as });
    await settle();
    assert.equal(res.ok, true);
    assert.equal(store.get().scenarioName, 'AN OLD DRAFT');
    if (as === 'same') {
      assert.equal(onDisk().name, 'AN OLD DRAFT', 'an earlier version of this story: the file follows');
      assert.ok((await everywhere()).includes('BOOK B, chapter two'), 'what the file held is kept');
      assert.equal(st().status, 'saved');
    } else {
      assert.equal(disk.text(FILE), before, 'another story: the file is left exactly as it was');
      assert.deepEqual([res.fileLetGo, st().status], ['My Story.solarsystem.json', 'none']);
    }
  }
});

// ------------------------------------------------------------------ rule 7: tabs

test('rule 7: how two tabs stand; a default only where one version names the other in its past', () => {
  const mine = S('x', 12, 'M'), key = (s) => `${s.rev}:${s.d}`;
  const yes = () => true, no = () => false;
  // an older copy of the tool saved it: it records no versions and may hold changes of its own: no default
  assert.deepEqual(judgeTabs({ mine, saved: mine, other: S(null, 0, 'O'), hasBeen: yes }), { relation: 'untagged', preferred: null, changedHere: false });
  // it names what this tab stored in its past, and this tab has nothing more: it contains it
  assert.deepEqual(judgeTabs({ mine, saved: mine, other: { ...S('x', 15, 'O'), past: [key(mine)] } }), { relation: 'newer', preferred: 'theirs', changedHere: false });
  // a higher counter alone proves nothing
  assert.deepEqual(judgeTabs({ mine, saved: mine, other: S('x', 15, 'O') }), { relation: 'both-changed', preferred: null, changedHere: false });
  // it contains what this tab stored, but this tab has changed since: a split
  assert.deepEqual(judgeTabs({ mine: S('x', 12, 'M2'), saved: mine, other: { ...S('x', 15, 'O'), past: [key(mine)] } }), { relation: 'both-changed', preferred: null, changedHere: true });
  // this tab's story has been that version, it does not name this tab's in its past, and its counter is behind
  assert.deepEqual(judgeTabs({ mine, saved: mine, other: S('x', 9, 'O'), hasBeen: yes }), { relation: 'older', preferred: 'mine', changedHere: false });
  assert.deepEqual(judgeTabs({ mine, saved: mine, other: S('x', 9, 'O'), hasBeen: no }), { relation: 'both-changed', preferred: null, changedHere: false });
  assert.deepEqual(judgeTabs({ mine, saved: mine, other: S('y', 40, 'O') }), { relation: 'other-story', preferred: null, changedHere: false });
  // a scenario that has never been in a file carries no tag in either tab: its record of its past says as much as with one
  const bare = S(null, 3, 'M');
  assert.deepEqual(judgeTabs({ mine: bare, saved: bare, other: { ...S(null, 5, 'O'), past: [key(bare), '4:x'] } }), { relation: 'newer', preferred: 'theirs', changedHere: false });
  assert.deepEqual(judgeTabs({ mine: S(null, 3, 'M2'), saved: bare, other: { ...S(null, 5, 'O'), past: [key(bare)] } }), { relation: 'both-changed', preferred: null, changedHere: true });
  assert.deepEqual(judgeTabs({ mine: bare, saved: bare, other: { ...S(null, 5, 'O'), past: ['4:x', '5:O'] } }), { relation: 'both-changed', preferred: null, changedHere: false });
  // ... and no tag with no past at all is still what an older copy of the tool leaves: no default, whatever this tab has
  assert.deepEqual(judgeTabs({ mine: bare, saved: bare, other: S(null, 0, 'O'), hasBeen: yes }), { relation: 'untagged', preferred: null, changedHere: false });
  // without a tag "this tab has been that text, and its counter is lower" proves nothing: the other tab can have taken
  // out again what this tab added, after an older copy of the tool started the counting afresh (the tester's seed 5442)
  assert.deepEqual(judgeTabs({ mine: bare, saved: bare, other: { ...S(null, 1, 'O'), past: ['0:M', '1:O'] }, hasBeen: yes }), { relation: 'both-changed', preferred: null, changedHere: false });
  // a tag on one side only, and a past that does not name this tab's version: nothing is preferred
  assert.deepEqual(judgeTabs({ mine, saved: mine, other: { ...S(null, 40, 'O'), past: ['39:q'] }, hasBeen: no }), { relation: 'both-changed', preferred: null, changedHere: false });
  assert.deepEqual(judgeTabs({ mine, saved: mine, other: S('x', 30, 'M') }), { relation: 'same', preferred: 'theirs', changedHere: false });
  assert.deepEqual(judgeTabs({ mine, saved: mine, other: null }), { relation: 'unreadable', preferred: null, changedHere: false });
});

test('R3-7 beside a tab of an older copy of the tool, its story is not called newer, and nothing is highlighted', async () => {
  await computerWithFile();
  await rename('Today\'s version');
  otherTabSaves({ name: 'What the old tab still had' }, { keepTag: false });
  await settle();
  assert.equal(st().behind, true);
  assert.deepEqual([st().tabs.relation, st().tabs.preferred, st().tabs.kept], ['untagged', null, true], 'said to be from an older copy of the tool; nothing highlighted (it may hold changes of its own)');
  assert.ok((await everywhere()).includes('Today\'s version'));
  assert.equal((await engine.keepThisTabInstead()).ok, true);
  await settle();
  assert.equal(inBrowser().name, 'Today\'s version');
  assert.ok((await everywhere()).includes('What the old tab still had'), 'the other one is kept first');
  assert.equal(st().status, 'saved');
});

test('R3-17 a tab that is behind does not open, go back or save to a file until he has chosen between the tabs', async () => {
  await computerWithFile();
  otherTabSaves({ name: 'Changed in the other tab' });
  await settle();
  const SECOND = '/docs/Second.solarsystem.json';
  disk.change(SECOND, JSON.stringify(story({ name: 'Second' })));
  disk.nextOpen = SECOND;
  const picked = await engine.pickStoryFile();
  assert.equal((await engine.adoptStoryFile(picked.pick, { beforeLabel: 'x' })).behind, true);
  assert.equal((await engine.replaceStory(JSON.stringify(story({ name: 'A copy' })), 'x')).behind, true);
  disk.nextSave = '/docs/Third.solarsystem.json';
  assert.equal((await engine.saveToFile()).behind, true);
  assert.equal(st().fileName, 'My Story.solarsystem.json');
  assert.equal(store.get().scenarioName, 'My Story');
});

// ------------------------------------------------------------------ rule 8: sentences come from the true state

test('R3-5 what may be said about the file before the story is replaced: only what is so', async () => {
  await computerWithFile();
  assert.deepEqual(engine.fileStanding(), { file: 'My Story.solarsystem.json', holds: 'present' });
  await visit(); // a new visit: the browser has not allowed the file yet
  await rename('An evening\'s work');
  assert.deepEqual(await engine.bringUpToDate(), { file: 'My Story.solarsystem.json', holds: 'not-open' }, 'the file does NOT have the present story, and that is known');
  await engine.keepSaving();
  await settle();
  assert.deepEqual(await engine.bringUpToDate(), { file: 'My Story.solarsystem.json', holds: 'present' });
  disk.failWrite = 'InvalidStateError';
  store.set({ scenarioName: 'One more line' });
  assert.equal((await engine.bringUpToDate()).holds, 'not-present', 'the file is locked: it could not be brought up to date');
  disk.failWrite = null;
});

// ------------------------------------------------------------------ rule 10: the folder

test('rule 10: with the folder granted, what is about to be replaced is also written there, before the story file is touched', async () => {
  await computerWithFile();
  disk.nextFolder = '/docs';
  assert.equal((await engine.chooseFolder()).ok, true);
  await visit();
  await rename('Changed here');
  const there = elsewhere(disk.text(FILE), { name: 'Changed there' });
  disk.change(FILE, there);
  await engine.keepSaving();
  await settle();
  let order = [];
  disk.hook = (op, path) => { if (op === 'close' || op === 'write-plain') order.push(path); return null; };
  globalThis.indexedDB.refuse.add('copies'); // the browser's copy store refuses: the folder's copy alone must do
  const res = await engine.answerQuestion('browser', { id: st().question.id });
  await settle();
  globalThis.indexedDB.refuse.clear();
  assert.equal(res.ok, true, 'one confirmed copy is enough to go on');
  assert.equal(st().keptIn, 'folder', 'and the state says where it is');
  const inFolder = [...disk.files.entries()].filter(([p]) => p.includes(' - earlier copies/') && p.includes(' before '));
  assert.ok(inFolder.some(([, f]) => f.text === there), 'the replaced text is a file in the folder');
  assert.equal(onDisk().name, 'Changed here');
});

test('rule 10: with neither copy confirmed nothing is written', async () => {
  await computerWithFile();
  await visit();
  await rename('Changed here');
  const there = elsewhere(disk.text(FILE), { name: 'Changed there' });
  disk.change(FILE, there);
  await engine.keepSaving();
  await settle();
  globalThis.indexedDB.refuse.add('copies');
  const res = await engine.answerQuestion('browser');
  globalThis.indexedDB.refuse.clear();
  assert.deepEqual([res.ok, res.noCopy, res.what], [false, true, 'file']);
  assert.equal(disk.text(FILE), there);
});

// ------------------------------------------------------------------ the small ones

test('R3-13 a file from a newer version of the tool is called that, and is never replaced', async () => {
  await computerWithFile();
  await visit();
  const newer = JSON.stringify({ version: 2, name: 'From the next version', things: [] });
  disk.change(FILE, newer);
  await rename('One more line');
  await engine.keepSaving();
  await settle();
  assert.deepEqual([st().question.kind, st().question.browserMayReplace, st().question.preferred], ['newer', false, null]);
  assert.equal((await engine.answerQuestion('browser')).ok, false);
  assert.equal(disk.text(FILE), newer);
});

test('S2 "go ahead" for one text that could not be kept skips that copy only', async () => {
  await computerWithFile();
  await visit();
  await rename('Changed here');
  const there = elsewhere(disk.text(FILE), { name: 'Changed there' });
  disk.change(FILE, there);
  await engine.keepSaving();
  await settle();
  globalThis.indexedDB.refuse.add('copies');
  const first = await engine.answerQuestion('file'); // the story on screen cannot be kept
  assert.deepEqual([first.ok, first.noCopy, first.what], [false, true, 'screen']);
  // he downloads THAT text and goes ahead: the other copy this action needs is still needed (none here), and a
  // download of something else does not count
  const wrong = await engine.answerQuestion('file', { downloaded: there });
  assert.deepEqual([wrong.ok, wrong.noCopy], [false, true], 'a download of another text is no leave to skip this copy');
  assert.equal((await engine.answerQuestion('file', { downloaded: first.text })).ok, true);
  globalThis.indexedDB.refuse.clear();
  assert.equal(store.get().scenarioName, 'Changed there');
});

// ------------------------------------------------------------------ rule 11 with undo (src/sim/history.js)

test('rule 11: what this version does not know survives an edit, an undo and a redo, and is in the saved text all along', async () => {
  const { history, patchObject } = await import('../../src/sim/store.js');
  const known = { ...station('a', 'Alpha'), crew: 12, cargo: { kind: 'ice', tonnes: 400 } }; // fields a later version adds
  const unreadable = { id: 'w1', name: 'Wormhole', motion: { kind: 'wormhole', to: 'elsewhere' } };
  await computer(story({ objects: [known, unreadable], chapters: [{ id: 'c1', title: 'The Belt' }] }));
  const text = () => { scenario.saveNow(); return JSON.parse(storage.getItem(KEY)); };
  const intact = (doc, when) => {
    assert.equal(doc.objects.find((o) => o.id === 'a').crew, 12, `${when}: the object's unknown field`);
    assert.deepEqual(doc.objects.find((o) => o.id === 'a').cargo, { kind: 'ice', tonnes: 400 }, `${when}: and its unknown part`);
    assert.deepEqual(doc.objects.find((o) => o.id === 'w1'), unreadable, `${when}: the object this version cannot read`);
    assert.deepEqual(doc.chapters, [{ id: 'c1', title: 'The Belt' }], `${when}: the document's unknown field`);
  };
  intact(text(), 'as loaded');
  history.step('notes of Alpha', () => patchObject('a', { notes: 'edited here' }));
  intact(text(), 'after an edit');
  assert.equal(text().objects.find((o) => o.id === 'a').notes, 'edited here');
  history.undo();
  intact(text(), 'after undo');
  assert.equal(text().objects.find((o) => o.id === 'a').notes, '');
  history.redo();
  intact(text(), 'after redo');
  assert.equal(text().objects.find((o) => o.id === 'a').notes, 'edited here');
});

// ------------------------------------------------------------------ factions are part of the scenario (src/sim/factions.js)

test('factions: a new name or colour of a faction is a change to the scenario, written to the file as a new version; a scenario without factions keeps its fingerprint', async () => {
  const { fingerprint, contentKey } = rules;
  const plain = scenario.validateScenario(story()).scenario;
  const withNone = scenario.validateScenario({ ...story(), factions: [] }).scenario;
  assert.equal(fingerprint(contentKey(withNone)), fingerprint(contentKey(plain)), 'an empty list of factions changes nothing');
  const belt = [{ id: 'belt', name: 'The Belt', color: '#5aa9ff', notes: '' }];
  await computerWithFile(story({ factions: belt }));
  assert.deepEqual(onDisk().factions, belt, 'the factions are in the file');
  const before = onDisk().story.rev;
  store.set({ factions: [{ ...belt[0], name: 'The Belt Compact' }] });
  assert.equal(st().status, 'saving', 'the label follows at once: this is a change to the scenario');
  scenario.saveNow();
  await settle();
  assert.equal(onDisk().factions[0].name, 'The Belt Compact');
  assert.equal(onDisk().story.rev, before + 1, 'one version on');
  assert.equal(st().status, 'saved');
  // the other computer's copy with only another faction colour is another version: he is asked, nothing is taken for the same
  await visit();
  disk.change(FILE, elsewhere(disk.text(FILE), { factions: [{ ...belt[0], name: 'The Belt Compact', color: '#ff7a5a' }] }));
  await engine.keepSaving();
  await settle();
  assert.equal(st().status, 'question', 'a file that differs only in a faction\'s colour is not "the same scenario"');
});

// ------------------------------------------------------------------ what the random tester found on fresh sequences (2026-12-25)

test('a tab whose saves the browser refuses keeps what it holds as its own copy, and twenty later copies do not push it out (seed 3017677)', async () => {
  await computer();
  storage.full = true;
  assert.equal(await rename('Work the browser would not take'), false);
  await settle();
  const mine = (await copies()).filter((c) => c.kind === 'tab');
  assert.deepEqual(mine.map((c) => c.name), ['Work the browser would not take']);
  // every refused save renews that one copy
  await rename('Work the browser would not take, and more');
  assert.deepEqual((await copies()).filter((c) => c.kind === 'tab').map((c) => c.name), ['Work the browser would not take, and more']);
  // long use: more copies "before a scenario was replaced" than are kept
  for (let i = 0; i < 24; i++) await engine.keepBefore(JSON.stringify(story({ name: `Another book ${i}` })), `Before book ${i} was replaced`);
  await settle();
  const all = await copies();
  assert.equal(all.filter((c) => c.kind === 'before').length <= 21, true, 'the copies made before a replacement are still limited');
  assert.equal(all.some((c) => c.kind === 'tab' && c.name === 'Work the browser would not take, and more'), true, 'what the tab holds is still among the copies');
  storage.full = false;
});

test('going back to an earlier copy: the file follows in this visit, its text kept first; after a visit in between he is asked instead (seed 3006662)', async () => {
  const then = new Date(); then.setDate(then.getDate() - 1);
  await computerWithFile(story({ savedAt: then.toISOString() }));
  await rename('Chapter two');
  assert.equal(onDisk().name, 'Chapter two');
  // the file cannot be written for now (another program has it), and he changes something more
  disk.failWrite = 'InvalidStateError';
  await rename('Chapter three');
  assert.equal(onDisk().name, 'Chapter two');
  const old = (await copies()).find((c) => c.kind === 'day' && c.day === rules.dayOf(then));
  const res = await engine.replaceStory(await engine.copyText(old), 'Before going back to the copy of yesterday', { tag: old.stamp?.id });
  await settle();
  assert.equal(res.ok, true);
  assert.equal(store.get().scenarioName, 'My Story');
  assert.equal(onDisk().name, 'Chapter two', 'the file could not follow yet');
  assert.equal(inBrowser().fileBase, undefined, 'that the file is to follow is not written into the browser\'s copy');
  assert.equal(inBrowser().fileTried, undefined);
  // the tool is closed and opened again before the file has followed; the other program has let go of the file
  disk.failWrite = null;
  const fileText = disk.text(FILE);
  await visit({ keepPermission: true });
  assert.equal(st().status, 'question', 'an earlier state is not written over the file without a question on a later visit');
  assert.equal(st().question.preferred, null);
  assert.equal(disk.text(FILE), fileText);
  const done = await engine.answerQuestion('browser', { id: st().question.id });
  await settle();
  assert.equal(done.ok, true);
  assert.equal(onDisk().name, 'My Story');
  assert.equal((await copies()).some((c) => c.name === 'Chapter two'), true, 'what the file held is among the copies');
  assert.equal((await copies()).some((c) => c.name === 'Chapter three'), true, 'and so is what was on screen before he went back');
});

test('two tabs: when the other tab saves again, how they stand is worked out at once, even while the copy store does not answer (seed 3016168)', async () => {
  await computer();
  globalThis.indexedDB.stall.add('copies');
  // the other tab goes on from what this tab has: loading it would lose nothing
  const first = JSON.parse(storage.getItem(KEY));
  first.name = 'continued in the other tab';
  first.story = { ...first.story, rev: (first.story?.rev ?? 0) + 1, past: [...(first.story?.past ?? []), `${scenario.storedIdentity().rev}:${scenario.storedIdentity().d}`] };
  storage.setItem(KEY, JSON.stringify(first));
  fire('storage', { key: KEY });
  await sleep(20);
  assert.equal(st().behind, true);
  assert.equal(st().tabs.preferred, 'theirs');
  // then an older copy of the tool saves its own text there: no tag, no record of versions
  otherTabSaves({ name: 'as the old copy of the tool had it' }, { keepTag: false });
  assert.equal(st().tabs.relation, 'untagged', 'known the moment the storage changes, not when the copy store answers');
  assert.equal(st().tabs.preferred, null, 'and nothing is highlighted any more');
  globalThis.indexedDB.stall.clear();
  await settle();
});

test('two tabs: what the other tab has saved since, before the browser has told this page, already counts when the state is read (seed 3032755)', async () => {
  await computer();
  const first = JSON.parse(storage.getItem(KEY));
  first.name = 'continued in the other tab';
  first.story = { ...first.story, rev: (first.story?.rev ?? 0) + 1, past: [...(first.story?.past ?? []), `${scenario.storedIdentity().rev}:${scenario.storedIdentity().d}`] };
  storage.setItem(KEY, JSON.stringify(first));
  fire('storage', { key: KEY });
  await settle();
  assert.equal(st().tabs.preferred, 'theirs');
  // the other tab then loads another scenario altogether; the browser's word of it has not reached this page yet
  storage.setItem(KEY, JSON.stringify(story({ name: 'Another scenario altogether', story: { id: null, rev: 1, past: ['1:x'] } })));
  assert.equal(st().tabs.preferred, null, 'nothing is highlighted for what was there a moment ago');
  assert.notEqual(st().tabs.relation, 'newer');
});

test('a look at the file that was asked for and cannot be made for a while: "saved" does not stand meanwhile (seed 4011004)', async () => {
  await computerWithFile();
  assert.equal(st().status, 'saved');
  // something slow is under way on the road to the file (here: a job that waits three seconds), and he comes back to the tab
  const busy = engine._holdTheRoadForTests(3000);
  disk.change(FILE, elsewhere(disk.text(FILE), { name: 'Changed on the laptop meanwhile' }));
  fire('visibilitychange');
  await sleep(300);
  assert.equal(st().status, 'saved', 'for a moment the last look still stands');
  await sleep(2100);
  assert.equal(st().status, 'checking', 'after two seconds without the look, "saved" is not said');
  await busy;
  await settle();
  assert.equal(st().status, 'question', 'and when the look is made, the change is found');
});

test('an answer that had to wait behind something slow is not acted on: the question stays (seed 4028330)', async () => {
  await computerWithFile();
  await visit();
  disk.files.delete(FILE);
  await engine.keepSaving();
  await settle();
  assert.equal(st().question?.kind, 'missing');
  // the road to the file is busy for four seconds (a read that does not come back), and he clicks "Write it again"
  const busy = engine._holdTheRoadForTests(4000);
  const answer = engine.answerQuestion('browser', { id: st().question.id });
  await busy;
  const res = await answer;
  await settle();
  assert.equal(res.ok, false);
  assert.equal(res.unread, true, 'said as "could not be read just now": nothing was changed');
  assert.equal(disk.files.has(FILE), false, 'the file was not made again on the strength of an answer four seconds old');
  assert.equal(st().question?.kind, 'missing', 'the question is still there');
  // answered again, with the road free, it is acted on
  assert.equal((await engine.answerQuestion('browser', { id: st().question.id })).ok, true);
  await settle();
  assert.equal(disk.files.has(FILE), true);
});
