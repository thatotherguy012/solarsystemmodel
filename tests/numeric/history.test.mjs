// Undo and redo (src/sim/history.js, and the store's actions in src/sim/store.js): one history for every change of the
// story. Runs offline.
//   node --test tests/numeric/history.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installPretendBrowser } from '../lib/pretend-browser.mjs';

installPretendBrowser();
const { buildCatalog } = await import('../../src/data/catalog.js');
const { initEphemeris } = await import('../../src/sim/ephemeris.js');
const { store, history, upsertObject, patchObject, deleteObject, upsertEvent, deleteEvent, setMotions, setHidden } = await import('../../src/sim/store.js');
const { createHistory, describeChange } = await import('../../src/sim/history.js');
const { applyScenario, exampleScenario, emptyScenario, validateScenario, serializeScenario } = await import('../../src/sim/scenario.js');
const { civilToJd } = await import('../../src/astro/time.js');

initEphemeris(buildCatalog());
const D = civilToJd(2187, 3, 14);
const ship = (id, name, extra = {}) => ({ id, name, type: 'ship', color: '#ff8800', notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true,
  motion: { kind: 'orbit', parent: 'earth', aKm: 7000, e: 0, iDeg: 0, omDeg: 0, wDeg: 0, m0Deg: 0, epochJd: D }, ...extra });
const event = (id, title, jd = D) => ({ id, jd, title, notes: '', color: '#ffcc66' });
/** A fresh, empty story with nothing to undo. */
function fresh() { applyScenario({ ...emptyScenario(), view: { jd: D, focus: 'sun' } }, 'replace'); assert.deepEqual(history.size(), { undo: 0, redo: 0 }); }
const story = () => JSON.stringify({ name: store.get().scenarioName, objects: store.get().objects, events: store.get().events });

test('do, undo, redo: an object added, edited and deleted comes back exactly', () => {
  fresh();
  const empty = story();
  upsertObject(ship('a', 'Kestrel'));
  const added = story();
  upsertObject({ ...ship('a', 'Kestrel'), color: '#00ff00', notes: 'repainted' });
  const edited = story();
  deleteObject('a');
  const deleted = story();
  assert.deepEqual(history.size(), { undo: 3, redo: 0 });
  assert.equal(history.undoLabel(), 'delete Kestrel');
  assert.equal(history.undo(), 'delete Kestrel'); assert.equal(story(), edited);
  assert.equal(history.undoLabel(), 'edit Kestrel');
  assert.equal(history.undo(), 'edit Kestrel'); assert.equal(story(), added);
  assert.equal(history.undo(), 'add Kestrel'); assert.equal(story(), empty);
  assert.equal(history.undo(), null, 'nothing more to undo');
  assert.deepEqual(history.size(), { undo: 0, redo: 3 });
  assert.equal(history.redoLabel(), 'add Kestrel');
  assert.equal(history.redo(), 'add Kestrel'); assert.equal(story(), added);
  assert.equal(history.redo(), 'edit Kestrel'); assert.equal(story(), edited);
  assert.equal(history.redo(), 'delete Kestrel'); assert.equal(story(), deleted);
  assert.equal(history.redo(), null, 'nothing more to redo');
});

test('events and the name of the scenario are steps too', () => {
  fresh();
  upsertEvent(event('e1', 'Launch'));
  upsertEvent({ ...event('e1', 'Launch day'), jd: D + 2 });
  deleteEvent('e1');
  store.set({ scenarioName: 'The Long Night' }); // (the top bar does exactly this: no action of its own)
  assert.equal(history.undoLabel(), 'rename the scenario');
  history.undo();
  assert.equal(store.get().scenarioName, 'Untitled scenario');
  assert.equal(history.undoLabel(), 'delete event “Launch day”');
  history.undo();
  assert.equal(store.get().events[0].title, 'Launch day');
  assert.equal(history.undoLabel(), 'edit event “Launch” (renamed “Launch day”)');
  history.undo();
  assert.equal(store.get().events[0].title, 'Launch');
  assert.equal(store.get().events[0].jd, D);
  assert.equal(history.undoLabel(), 'add event “Launch”');
  history.undo();
  assert.equal(store.get().events.length, 0);
});

test('a new change after an undo drops what could have been redone', () => {
  fresh();
  upsertObject(ship('a', 'Kestrel'));
  upsertObject(ship('b', 'Heron'));
  upsertObject(ship('c', 'Osprey'));
  history.undo(); history.undo();
  assert.deepEqual(history.size(), { undo: 1, redo: 2 });
  upsertObject(ship('d', 'Tern'));
  assert.deepEqual(history.size(), { undo: 2, redo: 0 });
  assert.equal(history.redo(), null);
  assert.deepEqual(store.get().objects.map((o) => o.name), ['Kestrel', 'Tern']);
  history.undo();
  assert.deepEqual(store.get().objects.map((o) => o.name), ['Kestrel']);
});

test('the last 100 steps are kept (at least the 50 asked for); the oldest go first', () => {
  fresh();
  assert.ok(history.limit >= 50);
  for (let i = 0; i < 130; i++) upsertEvent(event(`e${i}`, `Event ${i}`, D + i));
  assert.equal(history.size().undo, 100);
  let n = 0;
  while (history.undo() != null) n++;
  assert.equal(n, 100);
  // the 30 oldest changes are beyond reach: their events are still there
  assert.equal(store.get().events.length, 30);
  assert.deepEqual(store.get().events.map((e) => e.title), Array.from({ length: 30 }, (_, i) => `Event ${i}`));
  n = 0;
  while (history.redo() != null) n++;
  assert.equal(n, 100);
  assert.equal(store.get().events.length, 130);
});

test('what the store holds for an object comes back as it was, with fields this version does not know', () => {
  fresh();
  const o = { ...ship('a', 'Kestrel'), faction: { id: 'f7', name: 'Outer Compact' }, fleet: 'third', motion: { ...ship('a', 'x').motion, laterField: [1, 2, 3] } };
  upsertObject(o);
  const held = store.get().objects[0];
  assert.equal(held, o, 'the store holds the very object it was given');
  patchObject('a', { notes: 'x' });
  assert.deepEqual(store.get().objects[0].faction, { id: 'f7', name: 'Outer Compact' }, 'a patch keeps unknown fields');
  deleteObject('a');
  history.undo(); // the delete
  assert.deepEqual(store.get().objects[0].faction, { id: 'f7', name: 'Outer Compact' });
  assert.deepEqual(store.get().objects[0].motion.laterField, [1, 2, 3]);
  history.undo(); // the notes
  assert.equal(store.get().objects[0], held, 'not a copy: the same object, so nothing can have been dropped');
});

test('typing notes is one step for each visit to the box, and each key is saved as it is typed', () => {
  fresh();
  upsertObject(ship('a', 'Kestrel'));
  for (const text of ['T', 'Th', 'The', 'The ', 'The h', 'The hu', 'The hul', 'The hull']) patchObject('a', { notes: text }, { label: 'notes of Kestrel', merge: 'notes:a:1' });
  assert.equal(store.get().objects[0].notes, 'The hull');
  assert.deepEqual(history.size(), { undo: 2, redo: 0 });
  // a second visit to the box is a second step
  for (const text of ['The hull i', 'The hull is', 'The hull is breached']) patchObject('a', { notes: text }, { label: 'notes of Kestrel', merge: 'notes:a:2' });
  assert.equal(history.size().undo, 3);
  assert.equal(history.undo(), 'notes of Kestrel');
  assert.equal(store.get().objects[0].notes, 'The hull');
  history.undo();
  assert.equal(store.get().objects[0].notes, '');
  history.redo(); history.redo();
  assert.equal(store.get().objects[0].notes, 'The hull is breached');
  // something else in between ends the run of typing
  patchObject('a', { notes: 'A' }, { label: 'notes of Kestrel', merge: 'notes:a:3' });
  upsertEvent(event('e', 'Breach'));
  patchObject('a', { notes: 'AB' }, { label: 'notes of Kestrel', merge: 'notes:a:3' });
  assert.equal(history.size().undo, 6);
});

test('undo changes the story only: the date, the selection, the followed object, the look and the layers stay', () => {
  fresh();
  upsertObject(ship('a', 'Kestrel'));
  upsertObject(ship('b', 'Heron'));
  store.set({ jd: D + 40, selection: 'b', focus: 'mars', look: 'scenic', toggles: { ...store.get().toggles, orbits: false }, markerPx: 9, cameraDistance: 12 });
  patchObject('a', { color: '#123456' });
  history.undo();
  const s = store.get();
  assert.equal(s.jd, D + 40);
  assert.equal(s.selection, 'b');
  assert.equal(s.focus, 'mars');
  assert.equal(s.look, 'scenic');
  assert.equal(s.toggles.orbits, false);
  assert.equal(s.markerPx, 9);
  assert.equal(s.cameraDistance, 12);
  history.redo();
  assert.equal(store.get().jd, D + 40);
  // changing only what is looked at is not a step
  const before = history.size();
  store.set({ jd: D + 80, selection: 'a', focus: 'a', look: 'chart', markerPx: 3 });
  assert.deepEqual(history.size(), before);
});

test('an undo that takes away the selected or followed object lets go of it; nothing points at what is gone', () => {
  fresh();
  upsertObject(ship('a', 'Kestrel'));
  upsertObject(ship('b', 'Heron'));
  store.set({ selection: 'b', focus: 'b', multiSelection: ['a', 'b'], measure: { a: 'a', b: 'b' } });
  history.undo(); // Heron was never added
  const s = store.get();
  assert.equal(s.selection, null);
  assert.equal(s.focus, 'earth', 'the camera goes on following the world Heron was at (A2 of the final review)');
  assert.deepEqual(s.multiSelection, ['a']);
  assert.equal(s.measure, null);
});

test('an object that was hidden when it was deleted comes back hidden, in its place in the list', () => {
  fresh();
  for (const [id, name] of [['a', 'Kestrel'], ['b', 'Heron'], ['c', 'Osprey']]) upsertObject(ship(id, name));
  setHidden(['a', 'b', 'c', 'mars'], true);
  const hiddenBefore = store.get().hiddenIds.slice();
  deleteObject('b');
  assert.ok(!store.get().hiddenIds.includes('b'));
  history.undo();
  assert.deepEqual(store.get().hiddenIds, hiddenBefore);
  history.redo();
  assert.deepEqual(store.get().hiddenIds, hiddenBefore.filter((id) => id !== 'b'));
  history.undo();
  assert.deepEqual(store.get().hiddenIds, hiddenBefore);
});

test('a change made without a name still becomes a step, named from what changed', () => {
  fresh();
  store.set({ objects: [...store.get().objects, ship('a', 'Kestrel')] });
  assert.equal(history.undoLabel(), 'add Kestrel');
  store.set({ objects: store.get().objects.map((o) => ({ ...o, color: '#000000' })) });
  assert.equal(history.undoLabel(), 'change Kestrel');
  store.set({ objects: [] });
  assert.equal(history.undoLabel(), 'delete Kestrel');
  assert.equal(describeChange({ objects: [], events: [], scenarioName: 'a' }, { objects: [], events: [event('e', 'Launch')], scenarioName: 'a' }), 'add event “Launch”');
  assert.equal(describeChange({ objects: [], events: [], scenarioName: 'a' }, { objects: [ship('a', 'A'), ship('b', 'B')], events: [], scenarioName: 'a' }), 'add 2 objects');
  history.undo(); history.undo(); history.undo();
  assert.equal(store.get().objects.length, 0);
});

test('a change that changes nothing is not a step', () => {
  fresh();
  upsertObject(ship('a', 'Kestrel'));
  const n = history.size().undo;
  upsertObject(ship('a', 'Kestrel'));           // saved again, unchanged
  patchObject('a', { notes: '' });               // the same notes
  setMotions([{ id: 'a', motion: ship('a', 'x').motion }], 'set the course of Kestrel');
  deleteObject('nobody');
  deleteEvent('nothing');
  assert.equal(history.size().undo, n);
});

test('several ships given a course at once are one step, and the step can be told apart later', () => {
  fresh();
  upsertObject(ship('a', 'Kestrel'));
  upsertObject(ship('b', 'Heron'));
  const first = setMotions([{ id: 'a', motion: { kind: 'fixed', x: 1, y: 0, z: 0 } }, { id: 'b', motion: { kind: 'fixed', x: 2, y: 0, z: 0 } }], 'set the course of 2 ships');
  assert.ok(history.isLatest(first));
  assert.equal(history.undoLabel(), 'set the course of 2 ships');
  const second = upsertEvent(event('e', 'Muster'));
  assert.ok(!history.isLatest(first) && history.has(first) && history.isLatest(second));
  history.undo(); history.undo();
  assert.ok(!history.has(first) && !history.has(second));
  assert.deepEqual(store.get().objects.map((o) => o.motion.kind), ['orbit', 'orbit']);
});

test('replacing the whole story forgets the history; merging an import is one step that can be undone', () => {
  fresh();
  upsertObject(ship('a', 'Kestrel'));
  upsertEvent(event('e', 'Launch'));
  history.undo();
  assert.deepEqual(history.size(), { undo: 1, redo: 1 });
  const clearsBefore = history.clearCount();
  applyScenario(validateScenario(exampleScenario(D)).scenario, 'replace');
  assert.deepEqual(history.size(), { undo: 0, redo: 0 }, 'a new story: nothing of the old one to undo or redo');
  assert.equal(history.clearCount(), clearsBefore + 1);
  assert.equal(history.undo(), null);
  assert.equal(store.get().scenarioName, 'Example scenario');
  // merge
  const before = story();
  const other = validateScenario({ version: 1, name: 'Second fleet', objects: [ship('m1', 'Tern'), ship('m2', 'Gull')], events: [event('me', 'Arrival')] }).scenario;
  history.step('merge the imported “Second fleet”', () => applyScenario(other, 'merge'));
  assert.equal(store.get().objects.length, 10);
  assert.deepEqual(history.size(), { undo: 1, redo: 0 });
  assert.equal(history.undo(), 'merge the imported “Second fleet”');
  assert.equal(story(), before);
});

test('a history of its own: steps made inside a step belong to it, and an undo is never recorded as a change', () => {
  let state = { objects: [], events: [], scenarioName: 'x', hiddenIds: [] };
  const subs = new Set();
  const st = {
    get: () => state,
    set(patch) { const changed = Object.keys(patch).filter((k) => state[k] !== patch[k]); if (!changed.length) return; state = { ...state, ...patch }; for (const fn of subs) fn(state, changed); },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
  };
  let cleaned = 0, told = 0;
  const h = createHistory(st, { limit: 3, cleanUp: () => { cleaned++; } });
  h.subscribe(() => { told++; });
  h.step('outer', () => {
    st.set({ objects: [{ id: 1 }] });
    h.step('inner', () => st.set({ events: [{ id: 2 }] }));
    st.set({ scenarioName: 'y' });
  });
  assert.deepEqual(h.size(), { undo: 1, redo: 0 });
  assert.equal(h.undoLabel(), 'outer');
  h.undo();
  assert.deepEqual(state, { objects: [], events: [], scenarioName: 'x', hiddenIds: [] });
  assert.equal(cleaned, 1);
  assert.deepEqual(h.size(), { undo: 0, redo: 1 });
  h.redo();
  assert.equal(state.scenarioName, 'y');
  assert.deepEqual(h.size(), { undo: 1, redo: 0 });
  // the limit of this one is three
  for (let i = 0; i < 5; i++) st.set({ scenarioName: `n${i}` });
  assert.equal(h.size().undo, 3);
  assert.ok(told > 0);
  // a step that throws is still recorded as far as it got, and the history stays usable
  assert.throws(() => h.step('half', () => { st.set({ scenarioName: 'half' }); throw new Error('stop'); }));
  assert.equal(h.undoLabel(), 'half');
  h.undo();
  assert.equal(state.scenarioName, 'n4');
});

test('the saved text after undoing everything is the text from before, to the letter', () => {
  applyScenario(validateScenario(exampleScenario(D)).scenario, 'replace');
  const text = () => { const d = serializeScenario(); return JSON.stringify({ ...d, savedAt: null }); };
  const start = text();
  upsertObject(ship('a', 'Kestrel'));
  deleteObject('ex-gateway');
  patchObject('ex-ardent', { notes: 'Changed.' });
  upsertEvent(event('e', 'Launch'));
  deleteEvent('ev-hermes-dep');
  store.set({ scenarioName: 'Other' });
  const end = text();
  assert.notEqual(end, start);
  while (history.undo() != null) { /* all of it */ }
  assert.equal(text(), start);
  while (history.redo() != null) { /* and forward again */ }
  assert.equal(text(), end);
});

test('notes typed and then taken back in the box itself leave no step behind', () => {
  fresh();
  upsertObject(ship('a', 'Kestrel'));
  for (const text of ['L', 'La', 'Lat', 'La', 'L', '']) patchObject('a', { notes: text }, { label: 'notes of Kestrel', merge: 'notes:a:9' });
  assert.deepEqual(history.size(), { undo: 1, redo: 0 }, 'only the adding of the ship is left to undo');
  assert.equal(history.undoLabel(), 'add Kestrel');
});

// ---------------------------------------------------------------------------------------------- the round-4 review

test('R5-3: a step can be asked whether it is still the latest; an older one never is, whatever was done since', () => {
  // The line "Course set … Undo" used to put that ship's old course back although something else had been done
  // since: with the station it was docked at deleted in between, the ship was written back docked at nothing. The
  // button on a line now acts only while its step is the latest (src/ui/historyUi.js); this is what it asks.
  fresh();
  upsertObject(ship('st', 'Gateway'));
  upsertObject(ship('a', 'Ardent', { motion: { kind: 'colocated', parent: 'st', label: 'Docked' } }));
  const course = setMotions([{ id: 'a', motion: { kind: 'colocated', parent: 'mars', label: 'Docked' } }], 'set the course of Ardent');
  assert.equal(history.isLatest(course), true);
  assert.equal(history.undoId(), course);
  const del = deleteObject('st');
  assert.equal(history.isLatest(course), false, 'something else was done since: its button is gone');
  assert.equal(history.has(course), true, 'Ctrl+Z still reaches it, in order');
  assert.equal(history.isLatest(del), true);
  // in order: the delete first, then the course; never a course that refers to something that is not there
  history.undo();
  assert.equal(history.isLatest(course), true);
  assert.equal(history.redoId(), del);
  history.undo();
  const a = store.get().objects.find((o) => o.id === 'a');
  assert.equal(a.motion.parent, 'st');
  assert.ok(store.get().ctx.byId.has('st'), 'and the station it is docked at is there');
  assert.deepEqual([...store.get().ctx.problems.keys()], []);
});

test('F12: an undo that brings back what was followed, selected and measured to gives all three back', () => {
  fresh();
  upsertObject(ship('a', 'Kestrel'));
  upsertObject(ship('b', 'Marlin'));
  history.clear();
  store.set({ selection: 'a', focus: 'a', measure: { a: 'a', b: 'mars' } });
  const quiet0 = store.get().focusQuiet;
  deleteObject('a');
  let s = store.get();
  assert.deepEqual([s.selection, s.focus, s.measure], [null, 'earth', null]); // (Kestrel was in orbit round Earth: see A2 below)
  assert.ok(s.focusQuiet > quiet0, 'the view is told that nobody asked to go anywhere: the camera stays where it is');
  history.undo();
  s = store.get();
  assert.equal(s.selection, 'a', 'selected again');
  assert.equal(s.focus, 'a', 'followed again');
  assert.deepEqual(s.measure, { a: 'a', b: 'mars' }, 'and the measuring line is back');
  // redo takes them away again, undo gives them back again
  history.redo();
  s = store.get();
  assert.deepEqual([s.selection, s.focus, s.measure], [null, 'earth', null]);
  history.undo();
  assert.deepEqual([store.get().selection, store.get().focus], ['a', 'a']);
});

test('F12: what he has chosen since is left alone', () => {
  fresh();
  upsertObject(ship('a', 'Kestrel'));
  upsertObject(ship('b', 'Marlin'));
  history.clear();
  store.set({ selection: 'a', focus: 'a' });
  deleteObject('a');
  store.set({ selection: 'b', focus: 'b' }); // he went on to look at something else
  history.undo();
  assert.equal(store.get().objects.length, 2);
  assert.equal(store.get().selection, 'b');
  assert.equal(store.get().focus, 'b', 'the view does not jump back to what was deleted');
});

test('F12: undoing the adding of the ship that is followed lets go of it quietly, and redoing it follows it again', () => {
  fresh();
  upsertObject(ship('a', 'Kestrel'));
  store.set({ selection: 'a', focus: 'a' }); // (the form selects and follows what it has just made)
  const quiet0 = store.get().focusQuiet;
  history.undo();
  let s = store.get();
  assert.deepEqual([s.objects.length, s.selection, s.focus], [0, null, 'earth']);
  assert.ok(s.focusQuiet > quiet0, 'quietly: the camera stays where it is instead of flying off');
  history.redo();
  s = store.get();
  assert.deepEqual([s.objects.length, s.selection, s.focus], [1, 'a', 'a']);
});

test('F13: a step that renames says both names; making an event and giving it its title is one step', () => {
  fresh();
  upsertObject(ship('a', 'Kestrel'));
  upsertObject({ ...ship('a', 'Mercy Killing') });
  assert.equal(history.undoLabel(), 'rename Kestrel to Mercy Killing');
  upsertObject({ ...ship('a', 'Aurora'), color: '#00ff00' });
  assert.equal(history.undoLabel(), 'edit Mercy Killing (renamed Aurora)');
  upsertObject({ ...ship('a', 'Aurora'), color: '#0000ff' });
  assert.equal(history.undoLabel(), 'edit Aurora');
  // an event: "Add event" makes "Event 1" and opens it for editing; saving it with its title is the same step
  const before = history.size().undo;
  upsertEvent(event('e1', 'Event 1'), { making: true });
  upsertEvent({ ...event('e1', 'Landing'), notes: 'at dawn' }, { making: true });
  assert.equal(history.size().undo, before + 1, 'one step');
  assert.equal(history.undoLabel(), 'add event “Landing”');
  history.undo();
  assert.deepEqual(store.get().events, [], 'one undo takes the whole event away: no "Event 1" is left on the timeline');
  history.redo();
  assert.equal(store.get().events[0].title, 'Landing');
  // later changes are steps of their own, and a renaming says both titles
  upsertEvent({ ...event('e1', 'Touchdown'), notes: 'at dawn' });
  assert.equal(history.undoLabel(), 'rename event “Landing” to “Touchdown”');
  assert.equal(history.size().undo, before + 2);
});

test('R5-3: a course that refers to something not in the story is never written, whoever hands it in', () => {
  // (the reviewer's t3.mjs: the store itself wrote a ship back docked at a station that had been deleted)
  fresh();
  upsertObject(ship('st', 'Gateway'));
  upsertObject(ship('a', 'Ardent', { motion: { kind: 'colocated', parent: 'st', label: 'Docked' } }));
  const old = store.get().objects.find((o) => o.id === 'a').motion;
  setMotions([{ id: 'a', motion: { kind: 'colocated', parent: 'mars', label: 'Docked' } }], 'set the course of Ardent');
  deleteObject('st');
  const steps = history.size().undo;
  assert.equal(setMotions([{ id: 'a', motion: old }], 'put back the course of Ardent'), null, 'refused: it would be docked at nothing');
  assert.equal(history.size().undo, steps);
  assert.equal(store.get().objects.find((o) => o.id === 'a').motion.parent, 'mars');
  assert.ok(!JSON.stringify(store.get().objects).includes('"parent":"st"'));
  // a sound one beside it still goes in
  upsertObject(ship('b', 'Bravo'));
  assert.ok(setMotions([{ id: 'a', motion: old }, { id: 'b', motion: { kind: 'colocated', parent: 'earth', label: 'Docked' } }], 'two courses') != null);
  assert.equal(store.get().objects.find((o) => o.id === 'b').motion.parent, 'earth');
  assert.equal(store.get().objects.find((o) => o.id === 'a').motion.parent, 'mars');
});

// ---------------------------------------------------------------------------------------------- the final review: A2

test('A2: when the thing he follows is deleted, the camera follows the world it was at; the Sun only for something out in space', async () => {
  // It used to be the Sun always. The view did not jump, but as soon as time moved the world he was looking at slid
  // out of the picture, and the story was saved as "follows the Sun" at the close-up distance: it opened on a blank
  // screen, inside the Sun's glare.
  const C = await import('../../src/sim/custom.js');
  const place = (kind, parent, more = {}) => ({ kind, parent, ...more });
  const orbit = (parent, aKm) => ({ kind: 'orbit', parent, aKm, e: 0, iDeg: 0, omDeg: 0, wDeg: 0, m0Deg: 0, epochJd: D });
  const trip = (from, to, t0, t1) => ({ kind: 'route', profile: 'linear', stops: [{ ref: from, arriveJd: null, departJd: t0 }, { ref: to, arriveJd: t1, departJd: null }] });
  const cases = [
    ['a base on Mars', ship('x', 'Olympus Base', { type: 'base', motion: place('colocated', 'mars', { label: 'Surface', lat: 18.65, lon: 226.2 }) }), [], 'mars'],
    ['a station in orbit round Earth', ship('x', 'Gateway Station', { type: 'station', motion: orbit('earth', 42164) }), [], 'earth'],
    ['a ship docked at a station round Earth', ship('x', 'Ardent', { motion: place('colocated', 'st', { label: 'Docked' }) }), [ship('st', 'Gateway Station', { type: 'station', motion: orbit('earth', 42164) })], 'earth'],
    ['a station at the Earth–Moon balance point L1', ship('x', 'Halfway', { type: 'station', motion: { kind: 'lagrange', primary: 'earth', secondary: 'moon', point: 'L1' } }), [], 'moon'],
    ['a ship parked at Mars after its trip', ship('x', 'Corsair', { motion: trip('earth', 'mars', D - 40, D - 10) }), [], 'mars'],
    ['a ship that has not left Earth yet', ship('x', 'Corsair', { motion: trip('earth', 'mars', D + 5, D + 40) }), [], 'earth'],
    ['a ship under way', ship('x', 'Corsair', { motion: trip('earth', 'mars', D - 5, D + 40) }), [], 'sun'],
    ['a buoy at a point in space', ship('x', 'Buoy', { type: 'other', motion: { kind: 'fixed', x: 2.2, y: -0.7, z: 0.05 } }), [], 'sun'],
    ['something set aside', ship('x', 'Lost', { motion: place('colocated', 'nothing-there', { label: 'Docked' }) }), [], 'sun'],
  ];
  for (const [what, x, others, follows] of cases) {
    fresh();
    for (const o of others) upsertObject(o);
    upsertObject(x);
    history.clear();
    if (C.hostWorldId) assert.equal(C.hostWorldId('x', D, store.get().ctx) ?? 'sun', follows, what);
    if (what === 'something set aside') continue; // (it cannot be followed at all: the camera never goes to it)
    store.set({ selection: 'x', focus: 'x', jd: D });
    const quiet0 = store.get().focusQuiet;
    deleteObject('x');
    assert.equal(store.get().focus, follows, `${what}: after the delete the camera follows ${follows}`);
    assert.ok(store.get().focusQuiet > quiet0, `${what}: and it is told not to move`);
    history.undo();
    assert.equal(store.get().focus, 'x', `${what}: an undo follows it again`);
    history.redo();
    assert.equal(store.get().focus, follows);
    history.undo();
  }
  // a ship parked where something deleted was: the world that thing was at
  fresh();
  upsertObject(ship('st', 'Gateway Station', { type: 'station', motion: orbit('mars', 20000) }));
  upsertObject(ship('x', 'Corsair', { motion: trip('earth', 'st', D - 40, D - 10) }));
  deleteObject('st');
  assert.equal(C.hostWorldId('x', D, store.get().ctx), 'mars');
});

test('A2 (N4): an overview or a pan by hand counts as choosing something else: undo then leaves the view alone', () => {
  // Help says the thing is followed again "unless you have chosen something else since". Choosing "Inner system", or
  // panning away by hand, leaves the followed object as the delete left it, so it used not to count.
  for (const chooses of [false, true]) {
    fresh();
    upsertObject(ship('a', 'Kestrel'));
    history.clear();
    store.set({ selection: 'a', focus: 'a' });
    deleteObject('a');
    assert.equal(store.get().focus, 'earth');
    // (what the view does on "Inner system", on Re-centre and at the end of a pan by hand: src/scene/renderer.js)
    if (chooses) store.set({ viewChoice: store.get().viewChoice + 1 });
    history.undo();
    assert.equal(store.get().objects.length, 1);
    assert.equal(store.get().focus, chooses ? 'earth' : 'a', chooses ? 'he has chosen where to look: the view is left alone' : 'followed again');
    assert.equal(store.get().selection, 'a', 'selected again either way: he has not selected anything else');
  }
});
