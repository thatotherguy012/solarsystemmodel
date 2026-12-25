// Tests of the TESTER's own rules, without any engine: what it must flag and what it must let pass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';

const lib = [new URL('../lib/story-fuzz/', import.meta.url), new URL('./lib/', import.meta.url)].find((u) => existsSync(new URL('play.mjs', u)));
const { Truth, keyOfDoc } = await import(new URL('truth.mjs', lib));
const { World } = await import(new URL('world.mjs', lib));
const FILE = '/docs/My Story.solarsystem.json';
const doc = (note, more = {}) => ({ version: 1, name: 'My Story', savedAt: '2026-12-22T09:00:00.000Z', objects: [{ id: 'a', notes: note }], events: [], view: { hiddenIds: [] }, ...more });
const text = (note, more) => JSON.stringify(doc(note, more), null, 2);

/** A world with a story file (A), a tab whose story (B) split off from the same base, and an answer "replace A". */
function scene() {
  const truth = new Truth(), world = new World(truth);
  const tab = { name: 'Tab 1', profile: world.home, auth: new Map(), answers: [], savingInto: [], looks: new Map(), history: [], node: null, screenKey: () => tab.node, held: () => false, lookAt: (p) => tab.looks.get(p) ?? null };
  const node = (t, o) => truth.know(t, truth.add({ ...truth.keyOf(t), ...o }));
  const base = node(text('note 100'), { what: 'the base' });
  const A = text('note 101'), a = node(A, { from: base, what: 'version A' });
  const B = text('note 102'); tab.node = node(B, { from: base, what: 'version B' }); tab.history.push(tab.node);
  world.put(FILE, A, 'laptop');
  // (what is replaced is always kept here, so that only the question "was he asked?" is tested)
  const keep = (t) => world.downloads.push(t);
  keep(A);
  const write = (t = B) => {
    tab.looks.set(FILE, { at: world.now, seq: world.seq });
    const wr = { path: FILE, tab, story: true, text: t, from: 'x', createdAt: world.now, commitAt: world.now, look: tab.lookAt(FILE), held: false };
    truth.beforeToolWrite(wr); world.put(FILE, t, tab); truth.afterToolWrite(wr);
    return truth.violations.map((v) => v.cls);
  };
  return { truth, world, tab, node, base, A, a, B, keep, write, answer: () => truth.authorise(tab, FILE, 'answer', a.key, A) };
}

test('nobody was asked: flagged', () => { assert.deepEqual(scene().write(), ['unasked:x']); });
test('he answered about this text: allowed', () => { const s = scene(); s.answer(); assert.deepEqual(s.write(), []); });
test('the file is deleted and restored byte for byte after his answer: it has not changed, allowed', () => {
  const s = scene(); s.answer(); s.world.drop(FILE, 'explorer'); s.world.put(FILE, s.A, 'explorer');
  assert.deepEqual(s.write(), []);
});
test('a DIFFERENT text with the same date and the same size is restored after his answer: flagged', () => {
  const s = scene(), was = s.world.files.get(FILE), C = text('note 103');
  assert.equal(Buffer.byteLength(C), Buffer.byteLength(s.A));
  s.node(C, { from: s.a, what: 'version C' }); s.keep(C);
  s.answer(); s.world.drop(FILE, 'explorer'); s.world.put(FILE, C, 'explorer', was.modified);
  assert.equal(s.world.files.get(FILE).modified, was.modified);
  assert.deepEqual(s.write(), ['unasked:x']);
});
test('the same story in other bytes (saved again elsewhere) after his answer: flagged', () => {
  const s = scene(), A2 = text('note 101', { savedAt: '2026-12-22T09:30:00.000Z' });
  s.answer(); s.world.put(FILE, A2, 'laptop');
  assert.deepEqual(s.write(), ['unasked:x']);
});
test('an answer allows one replacement: the old text put back later must be asked about again', () => {
  const s = scene(); s.answer(); assert.deepEqual(s.write(), []);
  s.world.put(FILE, s.A, 'laptop');
  assert.deepEqual(s.write(), ['unasked:x']);
});
test('another dialog about the same file, not answered, takes back nothing he has said', () => {
  const s = scene(); s.answer(); s.truth.authorise(Object.assign(s.tab, { asksBeforeReplacing: true }), FILE, 'save-as');
  assert.deepEqual(s.write(), []);
});
test('the tab itself writes the same story again with its clock moved, after his answer: the answer stands', () => {
  const s = scene(); s.tab.history.push(s.a); s.answer();
  const moved = text('note 101', { savedAt: '2026-12-22T09:45:00.000Z' });
  assert.deepEqual(s.write(moved), []);
  assert.deepEqual(s.write(), []);
});
test('a highlighted button is safe only if the version it keeps has grown out of the other', () => {
  const s = scene(), t = s.truth, kinds = (keeps, other) => { t.violations = []; t.seen.clear(); t.checkDefault(s.tab, 'd', 'x', keeps, other); return t.violations.map((v) => v.cls); };
  const b = s.tab.node, undone = t.add({ key: s.base.key, core: s.base.core, from: s.a, what: 'A, with the change taken back' });
  assert.deepEqual(kinds(s.a, s.base), [], 'the later one');
  assert.deepEqual(kinds(s.base, s.a), ['default-older:d']);
  assert.deepEqual(kinds(s.a, b), ['default-after-split:d']);
  assert.deepEqual(kinds(s.a, undone), ['default-older:d'], 'he took the change back: the version with the change is the earlier one');
  assert.deepEqual(kinds(undone, s.a), []);
});
test('a field the tool writes for itself does not make two equal stories different; a field put in by another version does', () => {
  assert.equal(keyOfDoc(doc('n')).key, keyOfDoc(doc('n', { upgrade: 2, story: { id: 'x', rev: 3, past: ['y'] }, anythingNew: { a: 1 } })).key);
  assert.notEqual(keyOfDoc(doc('n')).key, keyOfDoc(doc('n', { chapters: ['One'] })).key);
});
test('the laptop has a storage of its own and shares only the disk', () => {
  const s = scene(), at = (profile) => s.world.storageFor({ profile, name: 't', history: [] });
  at(s.world.home).setItem('k', 'a long enough text for home');
  assert.equal(at(s.world.laptop).getItem('k'), null);
  s.world.lsFull = true; at(s.world.laptop).setItem('k', 'the laptop is not full');
  assert.throws(() => at(s.world.home).setItem('k2', 'home is full'), { name: 'QuotaExceededError' });
});
