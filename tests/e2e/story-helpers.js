// What the click-through tests of the scenario file share (tests/e2e/story-file.spec.js, story-promises.spec.js): a
// pretend disk, a scenario planted in the browser, the label, the line and the dialogs.
import { readFileSync } from 'node:fs';
import { expect, openApp, renameScenario, reloadApp as steadyReload } from './helpers.js';
import { installPretendDisk } from './fake-disk.js';
import { civilToJd } from '../../src/astro/time.js';

export const T0 = civilToJd(2187, 3, 1);
export const FILE = '/docs/My Story.solarsystem.json';
export const OLDEST = JSON.parse(readFileSync(new URL('../fixtures/old-stories.json', import.meta.url), 'utf8')).oldest;
export const station = (id, name) => ({
  id, name, type: 'station', color: '#5aa9ff', notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true,
  motion: { kind: 'orbit', parent: 'earth', aKm: 42164, e: 0, iDeg: 0, omDeg: 0, wDeg: 0, m0Deg: 0, epochJd: T0 },
});
/** A story as this version of the tool saves it (so that no positions are corrected on opening). */
export const story = (over = {}) => ({
  version: 1, ephemeris: 3, name: 'My Story', savedAt: new Date().toISOString(),
  objects: [station('st', 'Gateway')], events: [{ id: 'e1', jd: T0 + 3, title: 'Arrival', notes: '', color: '#ffcc66' }],
  view: { jd: T0, focus: 'sun', selection: null, markerPx: 4 }, ...over,
});

/** Put a text in the browser's storage before the app's own scripts run (once: reloads must not put it back). */
export async function seed(page, text) {
  await page.addInitScript((t) => {
    if (localStorage.getItem('__seeded')) return;
    localStorage.setItem('__seeded', '1');
    localStorage.setItem('ssm.scenario.v1', t);
  }, typeof text === 'string' ? text : JSON.stringify(text));
}
/** Collect what would fail the `app` fixture: console errors and uncaught exceptions. */
export function watch(page) {
  const problems = [];
  page.on('pageerror', (err) => problems.push(`uncaught: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') problems.push(`console.error: ${msg.text()}`); });
  return problems;
}
export const chip = (page) => page.locator('#story-file-chip');
/** What the label reads, as a person reads it: "My Story · saved 14:32". */
export const label = async (page) => {
  await page.waitForFunction(() => document.getElementById('story-file-chip')?.dataset.ready === '1'); // (nothing is shown until the remembered file has been looked for)
  return page.evaluate(() => [...document.querySelectorAll('#story-file-chip > span')].map((s) => s.textContent).filter(Boolean).join(' '));
};
export const line = (page) => page.locator('#story-line');
export const dialog = (page, title) => page.locator('dialog.modal', { hasText: title });
export const menuItem = async (page, act) => { await page.locator('#scenario-menu-btn').click(); return page.locator(`#scenario-menu [data-act="${act}"]`); };
export const stored = (page) => page.evaluate(() => { try { return JSON.parse(localStorage.getItem('ssm.scenario.v1')); } catch { return null; } });
/** Type a new name for the scenario as a user does: click its name in the top row, Rename…, type, Enter. */
export const type = renameScenario;
/** ... and wait until the browser's copy has it (the autosave). */
export async function rename(page, name) {
  await type(page, name);
  await expect.poll(async () => (await stored(page))?.name).toBe(name);
}
export const onDisk = (disk, path = FILE) => JSON.parse(disk.text(path));
/** The file as another computer's copy of the tool leaves it: changed, and its counter further on. */
export function elsewhere(text, change, by = 1) {
  const d = JSON.parse(text);
  Object.assign(d, change);
  d.story = { ...(d.story ?? {}), rev: (d.story?.rev ?? 0) + by };
  return JSON.stringify(d, null, 2);
}
/** Open the app with a story in the browser and the story file already chosen. */
export async function withStoryFile(page, appUrl, doc = story(), path = FILE) {
  const disk = await installPretendDisk(page);
  await seed(page, doc);
  await openApp(page, appUrl);
  await saveToFile(page, disk, path);
  await expect(chip(page)).toHaveAttribute('data-state', 'saved');
  return disk;
}
/** Close the page and open it again: the browser's permission is gone, as in Microsoft Edge. */
export async function comeBack(page, disk) {
  disk.newVisit();
  await steadyReload(page, 4000);
}
/** Every control of the view's toolbar that is on screen is really clickable: nothing of the story file lies over it. */
export async function coveredControls(page) {
  return page.evaluate(() => {
    const mine = (el) => !!el?.closest?.('#story-line, #story-file-slot');
    const out = [];
    for (const el of document.querySelectorAll('.overlay-top button, .overlay-top input, #topbar button, #topbar input')) {
      if (mine(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || el.closest('[hidden]') || getComputedStyle(el).visibility === 'hidden') continue;
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (mine(top)) out.push(el.id || el.textContent.trim().slice(0, 30) || el.className);
    }
    return out;
  });
}

/** Make the browser's store of earlier copies refuse new copies, as when it is full. */
export async function refusingCopies(page) {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...a) {
      if (window.__refuseCopies && this.name === 'copies') throw new DOMException('The store is full.', 'QuotaExceededError');
      return put.apply(this, a);
    };
  });
}

/**
 * "Save to a file…" as a person does it: the menu item, the message that says what the Save dialog will do (choose a
 * new name; an existing file is replaced by Windows), then the Save dialog, which here answers `path`.
 */
export async function saveToFile(page, disk, path = FILE) {
  disk.nextSave = path;
  await (await menuItem(page, 'file-save')).click();
  await dialog(page, /Save to a (different )?file/).locator('[data-a=go]').click();
}

/** The reload that tells a browser that has lost its storage from a fault of the tool: see reloadApp in helpers.js. */
export { reloadApp as steadyReload, lostStorage } from './helpers.js';
