// What the interface of the scenario file promises the random tester (tests/lib/story-fuzz/tab-round3.mjs).
//
// The tester plays thousands of random sequences against the ENGINE and stands in for the interface with a model of
// its own. Every line marked PROMISE in that model says what the real interface does; a pass of the tester means
// something only if each of them is true of src/ui/storyFileUi.js and src/ui/modals/importExport.js. Each test below
// holds one promise (P1 … P14, as numbered in docs/BUILD-LOG.md) and fails if the interface does otherwise.
import { test, expect, openApp, state, toast } from './helpers.js';
import { installPretendDisk } from './fake-disk.js';
import {
  FILE, story, seed, chip, label, line, dialog, menuItem, stored, rename, onDisk, elsewhere, withStoryFile, comeBack, refusingCopies, saveToFile,
  steadyReload,
} from './story-helpers.js';

const KEY = 'ssm.scenario.v1';
/** The buttons of a dialog's foot that are highlighted. */
const highlighted = (dlg) => dlg.locator('.modal-foot .btn.primary, .modal-foot .btn.danger').evaluateAll((els) => els.filter((e) => !e.hidden).map((e) => e.dataset.a));
/** Change the scenario without the keyboard (while a dialog is open). */
const setName = (page, name) => page.evaluate((n) => window.__ssm.store.set({ scenarioName: n }), name);
/** A second tab of the same browser, on the same scenario. */
async function secondTab(page, appUrl) {
  const other = await page.context().newPage();
  await openApp(other, appUrl);
  return other;
}
/** Make this tab one that is behind: another tab changes the scenario and saves it. */
async function fallBehind(page, appUrl, name = 'Changed in the other tab') {
  const other = await secondTab(page, appUrl);
  await rename(other, name);
  await expect(chip(page)).toHaveAttribute('data-state', 'behind');
  return other;
}
/**
 * Make the browser's store for the earlier copies answer late. Every change to that store is told to the tool
 * `window.__slowCopies` milliseconds after it was made; and the moment a change HAS been made, before the tool is told,
 * `window.__whenStored` is called once (the test's way of typing at exactly that moment). With `window.__slowAll`
 * every answer of the tool's database is that late, the remembered file's too. Call before the app is opened.
 */
async function slowCopyStore(page) {
  await page.addInitScript(() => {
    window.__slowAll = Number(localStorage.getItem('__test.slowAll') || 0);
    const open = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (names, mode, ...rest) {
      const tx = open.call(this, names, mode, ...rest);
      const late = window.__slowAll || (mode === 'readwrite' && [].concat(names).includes('copies') ? window.__slowCopies : 0);
      if (late) Object.defineProperty(tx, 'oncomplete', { configurable: true, set(fn) { tx.addEventListener('complete', () => { const then = window.__whenStored; window.__whenStored = null; then?.(); setTimeout(fn, late); }); } });
      return tx;
    };
  });
}
/** The names of the earlier copies, as the dialog lists them. */
async function copyNames(page) {
  await (await menuItem(page, 'copies')).click();
  const d = dialog(page, 'Go back to an earlier copy');
  await expect(d).toBeVisible();
  const text = await d.locator('.story-copies').innerText().catch(() => '');
  await d.locator('[data-a=close]').click();
  return text;
}

test('P1 the message that the saved scenario could not be read comes up at once, not when the start has finished', async ({ page, appUrl }) => {
  await slowCopyStore(page);
  const disk = await withStoryFile(page, appUrl);
  // on the next visit the browser's text is cut short, and the browser's database (where the tool remembers the file)
  // takes six seconds over every answer: the start of the scenario file, which looks there first, takes at least that long
  await page.evaluate((k) => { localStorage.setItem(k, '{"version":1,"objects":[{"cut short'); localStorage.setItem('__test.slowAll', '6000'); }, KEY);
  await steadyReload(page, 500);
  await expect(dialog(page, 'Your saved scenario could not be read')).toBeVisible({ timeout: 2500 });
  expect(await page.evaluate(() => window.__ssm.app.storyFile.state().ready), 'the start has not finished yet').toBe(false);
  expect(onDisk(disk).name).toBe('My Story');
});

test('P2 "Go ahead" comes only after the text has been saved as a file, and that very text is what is skipped', async ({ page, appUrl }) => {
  await refusingCopies(page);
  const disk = await withStoryFile(page, appUrl);
  await comeBack(page, disk);
  await rename(page, 'Changed here');
  disk.change(FILE, elsewhere(disk.text(FILE), { name: 'Changed there' }));
  await chip(page).click();
  await expect(chip(page)).toHaveAttribute('data-state', 'question');
  await chip(page).click();
  await page.evaluate(() => { window.__refuseCopies = true; });
  await dialog(page, 'Two versions of your scenario').locator('[data-a=file]').click();
  const refusal = dialog(page, 'A copy could not be kept');
  await expect(refusal).toBeVisible();
  await expect(refusal.locator('[data-a=go]')).toBeDisabled();
  expect(await state(page, 'scenarioName')).toBe('Changed here');
  // a Save dialog that is cancelled is no file: still no "Go ahead"
  await refusal.locator('[data-a=download]').click();
  await expect(refusal.locator('[data-a=go]')).toBeDisabled();
  disk.nextSave = '/docs/rescued.solarsystem.json';
  await refusal.locator('[data-a=download]').click();
  await expect(refusal.locator('[data-a=go]')).toBeEnabled();
  expect(JSON.parse(disk.text('/docs/rescued.solarsystem.json')).name).toBe('Changed here');
  await refusal.locator('[data-a=go]').click();
  await expect.poll(() => state(page, 'scenarioName')).toBe('Changed there');
  expect(onDisk(disk).name).toBe('Changed there');
});

test('P3 "Save to a file…" onto a file that holds something: he is asked with nothing highlighted, and only the text he was shown is replaced', async ({ page, appUrl }) => {
  const disk = await installPretendDisk(page);
  await seed(page, story());
  await openApp(page, appUrl);
  const other = JSON.stringify(story({ name: 'Another book, two years of work' }), null, 2);
  disk.change(FILE, other);
  await saveToFile(page, disk, FILE);
  const ask = dialog(page, 'That file already holds something');
  await expect(ask).toBeVisible();
  await expect(ask).toContainText('Another book, two years of work');
  expect(await highlighted(ask)).toEqual([]);
  expect(disk.text(FILE)).toBe(other);
  expect(await label(page)).toBe('In this browser only');
  // the file changes while he is deciding: his "replace" was for the other text, so nothing is written
  const changed = JSON.stringify(story({ name: 'Another book, and one more chapter' }), null, 2);
  disk.change(FILE, changed);
  await ask.locator('[data-a=replace]').click();
  await expect(dialog(page, 'The file changed while you were deciding')).toBeVisible();
  expect(disk.text(FILE)).toBe(changed);
  await dialog(page, 'The file changed while you were deciding').locator('[data-a=ok]').click();
  // asked again, with the text as it is now, he agrees: it is replaced, and what it held is among the earlier copies
  await saveToFile(page, disk, FILE);
  await dialog(page, 'That file already holds something').locator('[data-a=replace]').click();
  await expect(chip(page)).toHaveAttribute('data-state', 'saved');
  expect(onDisk(disk).name).toBe('My Story');
  expect(await copyNames(page)).toContain('Another book, and one more chapter');
});

test('P4 "Open a scenario file…": a file that changed after the question, and a tab that is behind, open nothing', async ({ page, appUrl }) => {
  const disk = await installPretendDisk(page);
  await seed(page, story());
  await openApp(page, appUrl);
  const SECOND = '/docs/Second.solarsystem.json';
  disk.change(SECOND, JSON.stringify(story({ name: 'Second' }), null, 2));
  disk.nextOpen = SECOND;
  await (await menuItem(page, 'file-open')).click();
  const ask = dialog(page, 'Open this scenario file?');
  await expect(ask).toBeVisible();
  disk.change(SECOND, JSON.stringify(story({ name: 'Second, changed meanwhile' }), null, 2));
  await ask.locator('[data-a=ok]').click();
  await expect(dialog(page, 'The file changed while you were deciding')).toBeVisible();
  expect(await state(page, 'scenarioName')).toBe('My Story');
  expect(await label(page)).toBe('In this browser only');
  await dialog(page, 'The file changed while you were deciding').locator('[data-a=ok]').click();
  // in a tab that is behind another tab, the choice between the two tabs comes first
  await fallBehind(page, appUrl);
  disk.nextOpen = SECOND;
  await (await menuItem(page, 'file-open')).click();
  await expect(dialog(page, 'Another tab has saved this scenario')).toBeVisible();
  await expect(dialog(page, 'Open this scenario file?')).toHaveCount(0);
  expect(await state(page, 'scenarioName')).toBe('My Story');
});

test('P5 before another scenario takes the screen, the present one is kept until what is kept is what is on screen', async ({ page, appUrl }) => {
  await slowCopyStore(page);
  await seed(page, story());
  await openApp(page, appUrl);
  await rename(page, 'Chapter one');
  await page.waitForTimeout(1500); // (the autosave and its copy have settled)
  // He types a line at the very moment the copy of the present scenario has been stored, a fifth of a second before
  // the tool is told so: too late for that copy, and too early for the autosave (half a second). If the new scenario
  // took the screen now, that line would be nowhere.
  await page.evaluate(() => { window.__slowCopies = 200; window.__whenStored = () => window.__ssm.store.set({ scenarioName: 'Chapter one, and a line typed meanwhile' }); });
  await (await menuItem(page, 'new')).click();
  await dialog(page, 'New scenario').locator('[data-a=ok]').click();
  await expect.poll(() => state(page, 'scenarioName'), { timeout: 20000 }).toBe('Untitled scenario');
  expect(await page.evaluate(() => window.__whenStored), 'the line was typed').toBeNull();
  await page.evaluate(() => { window.__slowCopies = 0; });
  expect(await copyNames(page)).toContain('Chapter one, and a line typed meanwhile');
});

test('P6 what the question says of the scenario file is what the file holds at that moment', async ({ page, appUrl }) => {
  const disk = await withStoryFile(page, appUrl);
  const says = async () => { await (await menuItem(page, 'new')).click(); const d = dialog(page, 'New scenario'); await expect(d).toBeVisible(); const t = await d.innerText(); await d.locator('[data-a=cancel]').click(); return t; };
  // in step: it holds the present scenario
  await rename(page, 'Chapter two');
  await expect(chip(page)).toHaveAttribute('data-state', 'saved');
  expect(await says()).toContain('My Story.solarsystem.json holds the scenario you have now');
  // locked by another program: it does NOT, and that is said
  disk.failWrite = 'InvalidStateError';
  await rename(page, 'Chapter three');
  const locked = await says();
  expect(locked).not.toContain('holds the scenario you have now');
  expect(locked).toContain('does NOT hold the scenario you have now');
  disk.failWrite = null;
  // a new visit, the file not opened yet: an evening's work is not in it, and that is said
  await comeBack(page, disk);
  await rename(page, 'An evening of work');
  const asleep = await says();
  expect(asleep).not.toContain('holds the scenario you have now');
  expect(asleep).toContain('has not been opened on this visit');
  expect(onDisk(disk).name).toBe('Chapter two');
});

test('P7 in a tab that is behind, New, the example and Import first put the choice between the two tabs', async ({ page, appUrl }) => {
  await seed(page, story());
  await openApp(page, appUrl);
  await fallBehind(page, appUrl);
  for (const act of ['new', 'example']) {
    await (await menuItem(page, act)).click();
    const tabs = dialog(page, 'Another tab has saved this scenario');
    await expect(tabs).toBeVisible();
    await expect(dialog(page, act === 'new' ? 'New scenario' : 'Load example')).toHaveCount(0);
    await tabs.locator('[data-a=close]').click();
  }
  await (await menuItem(page, 'import')).click();
  const imp = dialog(page, 'Import scenario');
  await imp.locator('[data-f=file]').setInputFiles({ name: 'other.solarsystem.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(story({ name: 'Imported' }))) });
  await imp.locator('[data-a=replace]').click();
  await expect(dialog(page, 'Another tab has saved this scenario')).toBeVisible();
  await expect(dialog(page, 'Replace scenario')).toHaveCount(0);
  expect(await state(page, 'scenarioName')).toBe('My Story');
});

test('P8 an import that replaces is a scenario of its own: a new tag and no past, and the file it came from is not written to', async ({ page, appUrl }) => {
  const disk = await withStoryFile(page, appUrl);
  await rename(page, 'Chapter two');
  await expect(chip(page)).toHaveAttribute('data-state', 'saved');
  const fileText = disk.text(FILE), was = JSON.parse(fileText).story;
  expect(was.past.length).toBeGreaterThan(0);
  await (await menuItem(page, 'import')).click();
  const imp = dialog(page, 'Import scenario');
  await imp.locator('[data-f=file]').setInputFiles({ name: 'My Story.solarsystem.json', mimeType: 'application/json', buffer: Buffer.from(fileText) });
  await imp.locator('[data-a=replace]').click();
  await dialog(page, 'Replace scenario').locator('[data-a=ok]').click();
  await expect.poll(async () => (await stored(page))?.story?.id).not.toBe(was.id);
  const now = (await stored(page)).story;
  expect(now.id).toBeTruthy();
  expect(now.past ?? [], 'its past holds its own first version and nothing of the file it came from').toHaveLength(1);
  expect(was.past.length).toBeGreaterThan(1);
  expect(disk.text(FILE)).toBe(fileText);
  expect(await label(page)).toBe('In this browser only');
});

test('P9 a text of the file\'s that could not be kept as a copy is offered as a file, and only then "Go ahead"', async ({ page, appUrl }) => {
  await refusingCopies(page);
  const disk = await withStoryFile(page, appUrl);
  // the file as an earlier version of the tool left it: writing the scenario back changes it, so its text is kept first
  const older = JSON.stringify({ ...JSON.parse(disk.text(FILE)), upgrade: 1 }, null, 2);
  disk.change(FILE, older);
  await page.evaluate(() => { window.__refuseCopies = true; });
  await rename(page, 'Chapter two');
  await expect(chip(page)).toHaveAttribute('data-state', 'failed');
  await expect(line(page)).toContainText('No copy could be kept');
  expect(disk.text(FILE)).toBe(older);
  await line(page).locator('[data-f=act]').click();
  const d = dialog(page, 'A copy could not be kept');
  await expect(d.locator('[data-a=go]')).toBeDisabled();
  disk.nextSave = '/docs/as it was.solarsystem.json';
  await d.locator('[data-a=download]').click();
  await expect(d.locator('[data-a=go]')).toBeEnabled();
  expect(disk.text('/docs/as it was.solarsystem.json')).toBe(older);
  await d.locator('[data-a=go]').click();
  await expect(chip(page)).toHaveAttribute('data-state', 'saved');
  expect(onDisk(disk).name).toBe('Chapter two');
});

test('P10 between two tabs the highlighted button is the one that loses nothing, and after a split or beside an older copy of the tool there is none', async ({ page, appUrl }) => {
  await seed(page, story());
  await openApp(page, appUrl);
  await rename(page, 'Chapter one');
  // the other tab went on from what this tab saved, and this tab has nothing of its own: load it
  const other = await fallBehind(page, appUrl, 'Chapter one, continued in tab two');
  await chip(page).click();
  let tabs = dialog(page, 'Another tab has saved this scenario');
  await expect(tabs).toContainText('a later version');
  expect(await highlighted(tabs)).toEqual(['load']);
  await expect(tabs.locator('[data-a=download]')).toBeVisible();
  // this tab changes too: both have changes, nothing is highlighted (the dialog follows the state by itself)
  await setName(page, 'Chapter one, and something typed here');
  tabs = dialog(page, 'Another tab has saved this scenario');
  await expect(tabs).toContainText('Both tabs have changes');
  expect(await highlighted(tabs)).toEqual([]);
  // he keeps this tab's version; then an OLDER COPY OF THE TOOL saves over it (no tag, no count of versions)
  await tabs.locator('[data-a=mine]').click();
  await expect(chip(page)).not.toHaveAttribute('data-state', 'behind');
  await other.evaluate((k) => { const d = JSON.parse(localStorage.getItem(k)); delete d.story; delete d.fileBase; d.name = 'As the old copy of the tool had it'; localStorage.setItem(k, JSON.stringify(d)); }, KEY);
  await expect(chip(page)).toHaveAttribute('data-state', 'behind');
  await chip(page).click();
  tabs = dialog(page, 'Another tab has saved this scenario');
  await expect(tabs).toContainText('an older copy of the tool');
  expect(await highlighted(tabs)).toEqual([]);
});

test('P11 in the questions about a file that is missing, unreadable, empty or from a newer version, no button that writes is highlighted', async ({ page, appUrl }) => {
  const disk = await withStoryFile(page, appUrl);
  const good = disk.text(FILE);
  const ask = async (title) => { await rename(page, `edit ${Math.random().toString(36).slice(2, 7)}`); await expect(chip(page)).toHaveAttribute('data-state', 'question'); await chip(page).click(); const d = dialog(page, title); await expect(d).toBeVisible(); return d; };
  const close = async (d) => { await d.locator('[data-a=later]').click(); };
  // not a scenario
  disk.change(FILE, 'not a scenario at all');
  let d = await ask('The scenario file cannot be read');
  expect(await highlighted(d)).toEqual([]);
  await expect(d.locator('[data-a=browser]')).toBeVisible();
  await close(d);
  // empty
  disk.change(FILE, '');
  d = await ask('The scenario file is empty');
  expect(await highlighted(d)).toEqual([]);
  await close(d);
  // from a newer version of the tool: never replaced from here
  disk.change(FILE, JSON.stringify({ version: 2, name: 'From the next version', things: [] }));
  d = await ask('The scenario file is from a newer version of the tool');
  expect(await highlighted(d)).toEqual([]);
  await expect(d.locator('[data-a=browser]')).toHaveCount(0);
  await expect(d.locator('[data-a=file]')).toHaveCount(0);
  await close(d);
  // not where it was
  disk.files.delete(FILE);
  d = await ask('The scenario file is not where it was');
  expect(await highlighted(d)).toEqual([]);
  await expect(d.locator('[data-a=browser]')).toBeVisible();
  await close(d);
  expect(disk.files.has(FILE), 'and nothing made it again').toBe(false);
  expect(good.length).toBeGreaterThan(0);
});

test('P12 a dialog answers only the question it shows: when the file changes again, the old dialog goes and the new state is shown', async ({ page, appUrl }) => {
  const disk = await withStoryFile(page, appUrl);
  await comeBack(page, disk);
  await rename(page, 'Changed here');
  disk.change(FILE, elsewhere(disk.text(FILE), { name: 'There, first' }));
  await chip(page).click();
  await expect(chip(page)).toHaveAttribute('data-state', 'question');
  await chip(page).click();
  const first = dialog(page, 'Two versions of your scenario');
  await expect(first).toContainText('There, first');
  const firstId = await page.evaluate(() => window.__ssm.app.storyFile.state().question.id);
  // (for this test only, the first dialog is made to stay on the page after it has gone stale, as a faulty interface
  // might leave it: what its buttons do then shows which question an answer is given to)
  await first.evaluate((d) => { d.close = () => {}; d.remove = () => {}; d.dataset.stale = '1'; });
  // the file changes again, and the tool looks at it (he comes back to the tab)
  const second = elsewhere(disk.text(FILE), { name: 'There, second' });
  disk.change(FILE, second);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => page.evaluate(() => window.__ssm.app.storyFile.state().question.id)).not.toBe(firstId);
  // the dialog of the old question is answered: its answer carries the number of the question IT showed, so nothing is replaced
  await page.locator('dialog.modal[data-stale] [data-a=browser]').evaluate((b) => b.click());
  await expect(toast(page, 'The file changed again while you were deciding')).toBeVisible();
  await page.waitForTimeout(800);
  expect(disk.text(FILE), 'an answer to a question that is no longer the one on screen replaces nothing').toBe(second);
  await expect(chip(page)).toHaveAttribute('data-state', 'question');
  // (the stale dialog is taken off the page; the dialogs of the present question are closed, and it is opened afresh)
  await page.locator('dialog.modal[data-stale]').evaluate((d) => { if (d.open) HTMLDialogElement.prototype.close.call(d); Element.prototype.remove.call(d); });
  for (let i = 0; i < 4 && (await page.locator('dialog.modal [data-a=later]').count()); i++) await page.locator('dialog.modal [data-a=later]').last().click();
  await chip(page).click();
  const now = dialog(page, 'Two versions of your scenario');
  await expect(now).toHaveCount(1);
  await expect(now).toContainText('There, second');
  await expect(now).not.toContainText('There, first');
  // and its answer is for the file as it is now
  await now.locator('[data-a=browser]').click();
  await expect(chip(page)).toHaveAttribute('data-state', 'saved');
  expect(onDisk(disk).name).toBe('Changed here');
  expect(await copyNames(page)).toContain('There, second');
});

test('P13 going back to a copy: its own tag decides; one that cannot be told is asked about with nothing highlighted; another scenario leaves the file alone', async ({ page, appUrl }) => {
  const disk = await withStoryFile(page, appUrl);
  await rename(page, 'Chapter two');
  await expect(chip(page)).toHaveAttribute('data-state', 'saved');
  // a copy with no tag on record, kept before the tool recorded which scenario a copy belongs to
  await page.evaluate((text) => new Promise((done) => {
    const rq = indexedDB.open('ssm-story', 1);
    rq.onsuccess = () => { const tx = rq.result.transaction('copies', 'readwrite'); tx.objectStore('copies').put({ id: 'before:old-draft', kind: 'before', day: '2026-11-01', at: '2026-11-01T10:00:00.000Z', keptAt: '2026-11-01T10:00:00.000Z', label: 'An old draft', name: 'AN OLD DRAFT', objects: 1, events: 1, stamp: null, text }); tx.oncomplete = () => { rq.result.close(); done(); }; };
  }), JSON.stringify(story({ name: 'AN OLD DRAFT' })));
  const fileBefore = disk.text(FILE);
  await (await menuItem(page, 'copies')).click();
  const copies = dialog(page, 'Go back to an earlier copy');
  await copies.locator('.story-copies li', { hasText: 'AN OLD DRAFT' }).locator('[data-a=open]').click();
  await dialog(page, 'Go back to this copy?').locator('[data-a=ok]').click();
  const which = dialog(page, 'Which scenario is this copy?');
  await expect(which).toBeVisible();
  expect(await highlighted(which)).toEqual([]);
  expect(await state(page, 'scenarioName'), 'nothing happens before his answer').toBe('Chapter two');
  await which.locator('[data-a=other]').click();
  await expect.poll(() => state(page, 'scenarioName')).toBe('AN OLD DRAFT');
  expect(await label(page)).toBe('In this browser only');
  expect(disk.text(FILE), 'another scenario: the file is left exactly as it was').toBe(fileBefore);
  expect(await copyNames(page)).toContain('Chapter two');
});

test('P14 "Use the file" is highlighted only when the file\'s version grew out of the one on screen; after a split nothing is', async ({ page, appUrl }) => {
  const disk = await withStoryFile(page, appUrl);
  await comeBack(page, disk);
  // the other computer went on from exactly what this browser has
  disk.change(FILE, elsewhere(disk.text(FILE), { name: 'Continued on the laptop' }));
  await chip(page).click();
  await expect(chip(page)).toHaveAttribute('data-state', 'question');
  await chip(page).click();
  let q = dialog(page, 'Two versions of your scenario');
  await expect(q).toContainText('later version');
  expect(await highlighted(q)).toEqual(['file']);
  // he changes something here while the question is up: now both have changes, and nothing is highlighted
  await setName(page, 'And something typed here');
  q = dialog(page, 'Two versions of your scenario');
  await expect(q).toContainText('Both have changes');
  expect(await highlighted(q)).toEqual([]);
  expect(onDisk(disk).name).toBe('Continued on the laptop');
});
