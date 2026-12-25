// What the round-3 tests of the story file share: a pretend browser with the tool's modules loaded in it, and the
// few moves a test makes (a fresh computer, a new visit, an edit, another computer changing the file).
import assert from 'node:assert/strict';
import { installPretendBrowser } from './pretend-browser.mjs';

export const env = installPretendBrowser(); // before the app's modules are loaded: they look for the browser when imported
const { buildCatalog } = await import('../../src/data/catalog.js');
const { initEphemeris } = await import('../../src/sim/ephemeris.js');
export const { store } = await import('../../src/sim/store.js');
export const scenario = await import('../../src/sim/scenario.js');
const { EPHEMERIS_VERSION, UPGRADE_RULES } = await import('../../src/sim/migrate.js');
export const engine = await import('../../src/sim/storyFile.js');
export const rules = await import('../../src/sim/storyRules.js');
const { civilToJd } = await import('../../src/astro/time.js');

initEphemeris(buildCatalog());
export const { disk, storage, access, fire } = env;
export const KEY = scenario.STORAGE_KEY;
export const FILE = '/docs/My Story.solarsystem.json';
export const T0 = civilToJd(2187, 3, 1);
export const station = (id, name) => ({
  id, name, type: 'station', color: '#5aa9ff', notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true,
  motion: { kind: 'orbit', parent: 'earth', aKm: 42164, e: 0, iDeg: 0, omDeg: 0, wDeg: 0, m0Deg: 0, epochJd: T0 },
});
/** A story as an OLDER build left it in the browser: no tag, no counter. */
export const story = (over = {}) => ({
  version: 1, ephemeris: EPHEMERIS_VERSION, upgrade: UPGRADE_RULES, name: 'My Story', savedAt: new Date().toISOString(),
  objects: [station('st', 'Gateway'), station('s2', 'Pallas Quick')], events: [{ id: 'e1', jd: T0 + 3, title: 'Arrival', notes: '', color: '#ffcc66' }],
  view: { jd: T0, focus: 'sun' }, ...over,
});
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Wait until the engine has nothing under way. */
export async function settle() { for (let i = 0; i < 6; i++) { await Promise.race([engine._idle(), sleep(60)]); await sleep(3); } }
/** Close the page and open it again: memory and permissions are gone; the browser's stores and the disk stay. */
export async function visit({ keepPermission = false } = {}) {
  await settle();
  engine._forgetForTests();
  disk.hook = null;
  if (!keepPermission) disk.newVisit();
  const stored = scenario.loadStored();
  if (stored.status !== 'loaded') scenario.applyScenario(scenario.exampleScenario(T0), 'replace');
  await engine.startStoryFile(stored);
  await settle();
  return stored;
}
/** A fresh computer whose browser holds this story (null: nothing). */
export async function computer(doc = story()) {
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
export async function computerWithFile(doc) {
  await computer(doc);
  disk.nextSave = FILE;
  assert.equal((await engine.saveToFile()).ok, true);
  await settle();
}
/** Change the story as the user does, and let the autosave happen. */
export async function rename(name) { store.set({ scenarioName: name }); const ok = scenario.saveNow(); await settle(); return ok; }
/** The file as another computer's copy of this tool leaves it: changed, and its counter further on. */
export function elsewhere(text, change, by = 1) {
  const d = JSON.parse(text);
  Object.assign(d, change);
  d.story = { ...(d.story ?? {}), rev: (d.story?.rev ?? 0) + by };
  return JSON.stringify(d, null, 2);
}
/** Another tab saves this into the browser's storage. */
export function otherTabSaves(change, { keepTag = true, by = 1 } = {}) {
  const d = JSON.parse(storage.getItem(KEY));
  Object.assign(d, change);
  d.savedAt = new Date(Date.now() + 1000).toISOString();
  if (keepTag) d.story = { ...(d.story ?? {}), rev: (d.story?.rev ?? 0) + by }; else { delete d.story; delete d.fileBase; delete d.fileTried; }
  storage.setItem(KEY, JSON.stringify(d));
  fire('storage', { key: KEY });
}
export const st = () => engine.storyFile.get();
export const onDisk = (p = FILE) => JSON.parse(disk.text(p));
export const inBrowser = () => JSON.parse(storage.getItem(KEY));
export const copies = async () => { await settle(); return engine.listCopies(); };
/** Every text that still exists anywhere: files, the browser's storage, the copies. */
export const everywhere = async () => JSON.stringify([...disk.files.values()].map((f) => f.text).concat([storage.getItem(KEY)], await Promise.all((await copies()).map((c) => engine.copyText(c)))));
