// The story file, click for click: saving to a file, reopening, a refused permission, saves that fail, stored text
// that cannot be read, a newer file on disk, going back to an earlier copy, and a browser without the file functions.
// The disk is a pretend one (tests/e2e/fake-disk.js says what that leaves untested).
import { readFileSync } from 'node:fs';
import { test, expect, openApp, reloadApp, state, toast } from './helpers.js';
import { installPretendDisk, removeFileFunctions } from './fake-disk.js';
import { civilToJd } from '../../src/astro/time.js';

const T0 = civilToJd(2187, 3, 1);
const FILE = '/docs/My Story.solarsystem.json';
const station = (id, name) => ({
  id, name, type: 'station', color: '#5aa9ff', notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true,
  motion: { kind: 'orbit', parent: 'earth', aKm: 42164, e: 0, iDeg: 0, omDeg: 0, wDeg: 0, m0Deg: 0, epochJd: T0 },
});
/** A story as this version of the tool saves it (so that no positions are corrected on opening). */
const story = (over = {}) => ({
  version: 1, ephemeris: 3, name: 'My Story', savedAt: new Date().toISOString(),
  objects: [station('st', 'Gateway')], events: [{ id: 'e1', jd: T0 + 3, title: 'Arrival', notes: '', color: '#ffcc66' }],
  view: { jd: T0, focus: 'sun', selection: null, markerPx: 4 }, ...over,
});

/** Put a text in the browser's storage before the app's own scripts run (once: reloads must not put it back). */
async function seed(page, text) {
  await page.addInitScript((t) => {
    if (localStorage.getItem('__seeded')) return;
    localStorage.setItem('__seeded', '1');
    localStorage.setItem('ssm.scenario.v1', t);
  }, typeof text === 'string' ? text : JSON.stringify(text));
}
/** Collect what would fail the `app` fixture: console errors and uncaught exceptions. */
function watch(page) {
  const problems = [];
  page.on('pageerror', (err) => problems.push(`uncaught: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') problems.push(`console.error: ${msg.text()}`); });
  return problems;
}
const chip = (page) => page.locator('#story-file-chip');
const notice = (page, id) => page.locator(`.story-notice[data-notice="${id}"]`);
const menuItem = async (page, act) => { await page.locator('#scenario-menu-btn').click(); return page.locator(`#scenario-menu [data-act="${act}"]`); };
/** Rename the scenario as a user does: click its name in the top bar, type, Enter. The autosave follows. */
async function rename(page, name) {
  await page.locator('#scenario-name').click();
  await page.locator('.scenario-name-input').fill(name);
  await page.locator('.scenario-name-input').press('Enter');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('ssm.scenario.v1')).name)).toBe(name);
}
const onDisk = (disk, path = FILE) => JSON.parse(disk.text(path));
/** Open the app with a story in the browser and the story file already chosen. */
async function withStoryFile(page, appUrl, doc = story()) {
  const disk = await installPretendDisk(page);
  await seed(page, doc);
  await openApp(page, appUrl);
  disk.nextSave = FILE;
  await (await menuItem(page, 'file-save')).click();
  await expect(chip(page)).toContainText('My Story.solarsystem.json · saved');
  return disk;
}
/** Close the page and open it again: the browser's permission is gone, as in Microsoft Edge. */
async function comeBack(page, disk) {
  disk.newVisit();
  await reloadApp(page, 4000);
}

// ------------------------------------------------------------------ saving to a file

test('Save to a file: the story goes into the chosen file, the top bar names it, and every change follows', async ({ page, appUrl }) => {
  const problems = watch(page);
  const disk = await installPretendDisk(page);
  await seed(page, story());
  await openApp(page, appUrl);
  // before: the top bar says where the story is, quietly
  await expect(chip(page)).toHaveText('In this browser only');
  await expect(page.locator('.story-notice')).toHaveCount(0);

  disk.nextSave = FILE;
  const item = await menuItem(page, 'file-save');
  await expect(item).toHaveText('Save to a file…');
  await item.click();
  await expect(toast(page, 'Saved to My Story.solarsystem.json')).toBeVisible();
  await expect(chip(page)).toHaveText(/^My Story\.solarsystem\.json · saved \d\d:\d\d$/);
  // the file is the version 1 scenario document
  const doc = onDisk(disk);
  expect(doc.version).toBe(1);
  expect(doc.name).toBe('My Story');
  expect(doc.objects.map((o) => o.name)).toEqual(['Gateway']);
  expect(Object.keys(doc).sort()).toEqual(['ephemeris', 'events', 'name', 'objects', 'savedAt', 'version', 'view']);

  // a change made in the app reaches the file by itself
  await rename(page, 'Chapter Two');
  await expect.poll(() => onDisk(disk).name).toBe('Chapter Two');
  // the menu now offers another file, and the label opens the plain account of where the story is
  await expect(await menuItem(page, 'file-save')).toHaveText('Save to a different file…');
  await page.locator('#scenario-menu-btn').click();
  await chip(page).click();
  const about = page.locator('dialog.modal', { hasText: 'Where your story is kept' });
  await expect(about).toContainText('Your story is kept in the file My Story.solarsystem.json');
  await expect(about).toContainText('choose Allow');
  await about.locator('[data-a="close"]').click();
  expect(problems).toEqual([]);
});

test('a cancelled Save dialog changes nothing and says nothing', async ({ page, appUrl }) => {
  const disk = await installPretendDisk(page);
  await seed(page, story());
  await openApp(page, appUrl);
  disk.nextSave = null;
  await (await menuItem(page, 'file-save')).click();
  await page.waitForTimeout(600);
  await expect(chip(page)).toHaveText('In this browser only');
  await expect(page.locator('.story-notice')).toHaveCount(0);
  expect(disk.files.size).toBe(0);
});

// ------------------------------------------------------------------ coming back

test('reopening: one plain button, "Keep saving to …", and then it carries on', async ({ page, appUrl }) => {
  const problems = watch(page);
  const disk = await withStoryFile(page, appUrl);
  await comeBack(page, disk);

  const waiting = notice(page, 'waiting');
  await expect(waiting).toBeVisible();
  await expect(waiting).toContainText('Your story file is waiting');
  await expect(waiting).toContainText('Choose Allow');
  await expect(chip(page)).toHaveText('My Story.solarsystem.json · not saving yet');
  expect(disk.asked).toBe(0); // the browser's question is only asked after a click
  // it is not a passing message: still there seconds later, and work done meanwhile is kept in the browser
  await rename(page, 'Typed while waiting');
  await page.waitForTimeout(3500);
  await expect(waiting).toBeVisible();
  expect(onDisk(disk).name).toBe('My Story');

  await waiting.getByRole('button', { name: 'Keep saving to My Story.solarsystem.json' }).click();
  await expect(waiting).toHaveCount(0);
  await expect(chip(page)).toHaveText(/^My Story\.solarsystem\.json · saved \d\d:\d\d$/);
  expect(disk.asked).toBe(1);
  await expect.poll(() => onDisk(disk).name).toBe('Typed while waiting');
  await rename(page, 'And on');
  await expect.poll(() => onDisk(disk).name).toBe('And on');
  expect(problems).toEqual([]);
});

test('reopening in a browser that does not ask again: no button, saving just carries on', async ({ page, appUrl }) => {
  const disk = await withStoryFile(page, appUrl);
  await reloadApp(page, 4000); // (the permission is kept)
  await expect(chip(page)).toContainText('My Story.solarsystem.json · saved');
  await expect(page.locator('.story-notice')).toHaveCount(0);
  await rename(page, 'No question asked');
  await expect.poll(() => onDisk(disk).name).toBe('No question asked');
  expect(disk.asked).toBe(0);
});

test('"Not now" puts the notice aside; the label keeps saying so and brings it back', async ({ page, appUrl }) => {
  const disk = await withStoryFile(page, appUrl);
  await comeBack(page, disk);
  await notice(page, 'waiting').getByRole('button', { name: 'Not now' }).click();
  await expect(notice(page, 'waiting')).toHaveCount(0);
  await expect(chip(page)).toHaveText('My Story.solarsystem.json · not saving yet');
  await chip(page).click();
  await expect(notice(page, 'waiting')).toBeVisible();
});

test('a refused permission: a lasting message with what to do, and nothing lost', async ({ page, appUrl }) => {
  const problems = watch(page);
  const disk = await withStoryFile(page, appUrl);
  await comeBack(page, disk);
  disk.answer = 'denied';
  await notice(page, 'waiting').getByRole('button', { name: /Keep saving/ }).click();

  const refused = notice(page, 'refused');
  await expect(refused).toBeVisible();
  await expect(refused).toContainText('Not saving to My Story.solarsystem.json');
  await expect(refused).toContainText('Nothing is lost');
  await expect(chip(page)).toHaveText('My Story.solarsystem.json · NOT saved');
  await rename(page, 'After the refusal');
  await page.waitForTimeout(3500);
  await expect(refused).toBeVisible();
  expect(onDisk(disk).name).toBe('My Story');
  // "Download a copy" hands over the story as it is now
  const [file] = await Promise.all([page.waitForEvent('download'), refused.getByRole('button', { name: 'Download a copy' }).click()]);
  expect(file.suggestedFilename()).toBe('After the refusal.solarsystem.json');
  expect(JSON.parse(readFileSync(await file.path(), 'utf8')).name).toBe('After the refusal');
  // "Try again", this time allowed
  disk.answer = 'granted';
  await refused.getByRole('button', { name: 'Try again' }).click();
  await expect(refused).toHaveCount(0);
  await expect.poll(() => onDisk(disk).name).toBe('After the refusal');
  expect(problems).toEqual([]);
});

// ------------------------------------------------------------------ saves that fail

test('a save that fails (the file is open in another program): a lasting message, and it clears itself when the save works', async ({ page, appUrl }) => {
  const problems = watch(page);
  const disk = await withStoryFile(page, appUrl);
  disk.failWrite = 'InvalidStateError';
  await rename(page, 'While it is locked');

  const failed = notice(page, 'failed:in-use');
  await expect(failed).toBeVisible();
  await expect(failed).toContainText('Your last changes did not reach My Story.solarsystem.json');
  await expect(failed).toContainText('Another program has it open');
  await expect(failed).toContainText('still kept in this browser');
  await expect(chip(page)).toHaveText('My Story.solarsystem.json · NOT saved');
  await expect(failed.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(failed.getByRole('button', { name: 'Save to a different file…' })).toBeVisible();
  await expect(failed.getByRole('button', { name: 'Download a copy' })).toBeVisible();
  await page.waitForTimeout(4000);
  await expect(failed).toBeVisible(); // not a toast
  expect(onDisk(disk).name).toBe('My Story');

  disk.failWrite = null;
  await rename(page, 'Free again');
  await expect(failed).toHaveCount(0);
  await expect(chip(page)).toContainText('· saved');
  await expect.poll(() => onDisk(disk).name).toBe('Free again');
  expect(problems).toEqual([]);
});

test('the browser\'s storage is full: said so at once, with "Save to a file…" and "Download a copy"', async ({ page, appUrl }) => {
  const disk = await installPretendDisk(page);
  await seed(page, story());
  await openApp(page, appUrl);
  // fill what is left of the storage, then change the story
  await page.evaluate(() => {
    let chunk = 'x'.repeat(1 << 20), n = 0;
    while (chunk.length >= 16) { try { localStorage.setItem(`fill.${n}`, chunk); n++; } catch { chunk = chunk.slice(0, chunk.length >> 1); } }
  });
  await page.locator('#scenario-name').click();
  await page.locator('.scenario-name-input').fill(`A much longer name for the story ${'that does not fit '.repeat(3)}`);
  await page.locator('.scenario-name-input').press('Enter');

  const full = notice(page, 'browser');
  await expect(full).toBeVisible();
  await expect(full).toContainText('The browser\'s own storage did not take your last changes');
  await expect(full).toContainText('They are on screen only');
  await expect(chip(page)).toHaveText('NOT saved');
  // saving to a file puts them somewhere safe, and the message says so
  disk.nextSave = FILE;
  await full.getByRole('button', { name: 'Save to a file…' }).click();
  await expect(full).toContainText('They are safe in My Story.solarsystem.json');
  expect(onDisk(disk).name).toContain('A much longer name');
  // once there is room again the message goes by itself
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('fill.')) localStorage.removeItem(k); });
  await rename(page, 'Room again');
  await expect(full).toHaveCount(0);
});

// ------------------------------------------------------------------ stored text that cannot be read

test('damaged stored text: it is kept, the user is told, and nothing is saved over it meanwhile', async ({ page, appUrl }) => {
  const raw = '{"version":1,"name":"My Story","objects":[{"id":"st","na';
  const problems = watch(page);
  await installPretendDisk(page);
  await seed(page, raw);
  await openApp(page, appUrl);

  const dialog = page.locator('dialog.modal', { hasText: 'Your saved story could not be read' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('What is on screen is the example, not your story');
  await expect(dialog).toContainText('has not been thrown away or written over');
  // the text is still what the storage holds (the first delivery replaced it with the example at once), also seconds later
  await page.waitForTimeout(4000);
  expect(await page.evaluate(() => localStorage.getItem('ssm.scenario.v1'))).toBe(raw);
  expect(await page.evaluate(() => localStorage.getItem('ssm.scenario.v1.damaged'))).toBe(raw);
  // it can be had as a file, and the ways on are offered
  const [file] = await Promise.all([page.waitForEvent('download'), dialog.locator('[data-a="text"]').click()]);
  expect(readFileSync(await file.path(), 'utf8')).toBe(raw);
  await expect(dialog.locator('[data-a="copies"]')).toBeVisible();
  await expect(dialog.locator('[data-a="open"]')).toBeVisible();
  // carrying on: saving starts again, and the set-aside text stays
  await dialog.locator('[data-a="go"]').click();
  await expect.poll(() => page.evaluate(() => { try { return JSON.parse(localStorage.getItem('ssm.scenario.v1')).name; } catch { return null; } })).toBe('Example scenario');
  expect(await page.evaluate(() => localStorage.getItem('ssm.scenario.v1.damaged'))).toBe(raw);
  // and it is among the earlier copies, to be downloaded at any time
  await (await menuItem(page, 'copies')).click();
  const copies = page.locator('dialog.modal', { hasText: 'Go back to an earlier copy' });
  await expect(copies.locator('li', { hasText: 'Text that could not be read' })).toHaveCount(1);
  expect(problems).toEqual([]);
});

test('stored text of which a part cannot be read: what was left out is named, and the whole text is kept', async ({ page, appUrl }) => {
  const doc = story();
  doc.objects.push({ ...station('x', 'Broken Relay'), motion: { kind: 'teleport' } });
  const raw = JSON.stringify(doc);
  await installPretendDisk(page);
  await seed(page, raw);
  await openApp(page, appUrl);
  const dialog = page.locator('dialog.modal', { hasText: 'Part of your saved story could not be read' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('li')).toContainText('Broken Relay');
  expect(await state(page, 'scenarioName')).toBe('My Story');
  await page.waitForTimeout(4000);
  expect(await page.evaluate(() => localStorage.getItem('ssm.scenario.v1'))).toBe(raw);
  await dialog.locator('[data-a="go"]').click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('ssm.scenario.v1')).objects.length)).toBe(1);
  expect(await page.evaluate(() => localStorage.getItem('ssm.scenario.v1.damaged'))).toBe(raw);
});

// ------------------------------------------------------------------ a newer file on disk

test('the file on disk is newer: the tool says so and asks; choosing the file loads it and keeps the browser\'s copy', async ({ page, appUrl }) => {
  const problems = watch(page);
  const disk = await withStoryFile(page, appUrl);
  const elsewhere = JSON.stringify({ ...onDisk(disk), name: 'Edited on the laptop', savedAt: '2026-12-23T09:15:00.000Z', objects: [station('st', 'Gateway'), station('s2', 'Second Station')] }, null, 2);
  disk.change(FILE, elsewhere);
  await comeBack(page, disk);
  await notice(page, 'waiting').getByRole('button', { name: /Keep saving/ }).click();

  const q = notice(page, 'question:file-newer');
  await expect(q).toBeVisible();
  await expect(q).toContainText('is not what this browser last saved there');
  await expect(q).toContainText('Nothing has been overwritten');
  expect(disk.text(FILE)).toBe(elsewhere);
  expect(await state(page, 'scenarioName')).toBe('My Story');

  await q.getByRole('button', { name: 'Choose which to use…' }).click();
  const dialog = page.locator('dialog.modal', { hasText: 'Two versions of your story' });
  await expect(dialog.locator('.story-side').first()).toContainText('Edited on the laptop');
  await expect(dialog.locator('.story-side').first()).toContainText('2 objects, 1 event');
  await expect(dialog.locator('.story-side').nth(1)).toContainText('My Story');
  await expect(dialog.locator('.story-side').nth(1)).toContainText('1 object, 1 event');
  await dialog.locator('[data-a="file"]').click();

  await expect(q).toHaveCount(0);
  await expect.poll(() => state(page, 'scenarioName')).toBe('Edited on the laptop');
  expect((await state(page, 'objects')).length).toBe(2);
  await expect(chip(page)).toContainText('· saved');
  // what the browser had is among the earlier copies
  await (await menuItem(page, 'copies')).click();
  await expect(page.locator('dialog.modal .story-copies li', { hasText: 'before the story file\'s version was used' })).toContainText('“My Story”');
  expect(problems).toEqual([]);
});

test('both changed: choosing the browser\'s copy writes it, and what the file held is kept', async ({ page, appUrl }) => {
  const disk = await withStoryFile(page, appUrl);
  await comeBack(page, disk);
  await rename(page, 'Changed here');
  const there = JSON.stringify({ ...onDisk(disk), name: 'Changed there' }, null, 2);
  disk.change(FILE, there);
  await notice(page, 'waiting').getByRole('button', { name: /Keep saving/ }).click();
  await notice(page, 'question:both-changed').getByRole('button', { name: 'Choose which to use…' }).click();
  const dialog = page.locator('dialog.modal', { hasText: 'Two versions of your story' });
  expect(disk.text(FILE)).toBe(there);
  await dialog.locator('[data-a="browser"]').click();
  await expect.poll(() => onDisk(disk).name).toBe('Changed here');
  await (await menuItem(page, 'copies')).click();
  await expect(page.locator('dialog.modal .story-copies li', { hasText: 'The story file as it was before' })).toContainText('“Changed there”');
});

// ------------------------------------------------------------------ earlier copies

test('going back to an earlier copy: listed by date, opened after the present state is kept too', async ({ page, appUrl }) => {
  const problems = watch(page);
  const then = new Date(); then.setDate(then.getDate() - 2); then.setHours(18, 30, 0, 0);
  const disk = await installPretendDisk(page);
  await seed(page, story({ savedAt: then.toISOString() }));
  await openApp(page, appUrl);
  disk.nextSave = FILE;
  await (await menuItem(page, 'file-save')).click();
  await expect(chip(page)).toContainText('· saved');
  await rename(page, 'Today, with a mistake');

  await (await menuItem(page, 'copies')).click();
  const dialog = page.locator('dialog.modal', { hasText: 'Go back to an earlier copy' });
  const rows = dialog.locator('.story-copies li');
  await expect(rows).toHaveCount(2);
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const words = (d) => `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
  await expect(rows.first()).toContainText(words(new Date()));
  await expect(rows.first()).toContainText('“Today, with a mistake”');
  await expect(rows.nth(1)).toContainText(words(then));
  await expect(rows.nth(1)).toContainText('as you left it that day · 1 object, 1 event');
  await expect(rows.nth(1)).toContainText('“My Story”');
  // a copy can be downloaded as it is
  const [file] = await Promise.all([page.waitForEvent('download'), rows.nth(1).locator('[data-a="download"]').click()]);
  expect(JSON.parse(readFileSync(await file.path(), 'utf8')).name).toBe('My Story');

  await rows.nth(1).locator('[data-a="open"]').click();
  const sure = page.locator('dialog.modal', { hasText: 'Go back to this copy?' });
  await expect(sure).toContainText('The story as it is now is kept as a copy first');
  await sure.locator('[data-a="ok"]').click();
  await expect.poll(() => state(page, 'scenarioName')).toBe('My Story');
  await expect(toast(page, 'Went back to the copy of')).toBeVisible();
  await expect.poll(() => onDisk(disk).name).toBe('My Story'); // the story file follows

  // the state before going back is in the list, and one can return to it
  await (await menuItem(page, 'copies')).click();
  const again = page.locator('dialog.modal', { hasText: 'Go back to an earlier copy' });
  const kept = again.locator('.story-copies li', { hasText: 'Before going back to the copy of' });
  await expect(kept).toContainText('“Today, with a mistake”');
  await kept.locator('[data-a="open"]').click();
  await page.locator('dialog.modal', { hasText: 'Go back to this copy?' }).locator('[data-a="ok"]').click();
  await expect.poll(() => state(page, 'scenarioName')).toBe('Today, with a mistake');
  expect(problems).toEqual([]);
});

test('a new empty scenario keeps the one it replaces among the earlier copies', async ({ page, appUrl }) => {
  await installPretendDisk(page);
  await seed(page, story());
  await openApp(page, appUrl);
  await rename(page, 'Three weeks of work');
  await (await menuItem(page, 'new')).click();
  const sure = page.locator('dialog.modal', { hasText: 'New scenario' });
  await expect(sure).toContainText('kept among the earlier copies');
  await sure.locator('[data-a="ok"]').click();
  await expect.poll(() => state(page, 'scenarioName')).toBe('Untitled scenario');
  await (await menuItem(page, 'copies')).click();
  await expect(page.locator('dialog.modal .story-copies li', { hasText: 'Before a new empty scenario was started' })).toContainText('“Three weeks of work”');
});

// ------------------------------------------------------------------ opening a story file

test('Open a story file: asked first, then its story is on screen and saving goes to that file', async ({ page, appUrl }) => {
  const disk = await installPretendDisk(page);
  await seed(page, story());
  await openApp(page, appUrl);
  const other = '/docs/From the laptop.solarsystem.json';
  disk.change(other, JSON.stringify(story({ name: 'Brought from the laptop', objects: [station('a', 'Alpha'), station('b', 'Bravo')] }), null, 2));
  disk.nextOpen = other;
  await (await menuItem(page, 'file-open')).click();
  const sure = page.locator('dialog.modal', { hasText: 'Open this story file?' });
  await expect(sure).toContainText('“Brought from the laptop” from From the laptop.solarsystem.json (2 objects, 1 event');
  await expect(sure).toContainText('kept among the earlier copies first');
  expect(await state(page, 'scenarioName')).toBe('My Story'); // nothing yet
  await sure.locator('[data-a="ok"]').click();
  await expect.poll(() => state(page, 'scenarioName')).toBe('Brought from the laptop');
  await expect(chip(page)).toContainText('From the laptop.solarsystem.json · saved');
  await rename(page, 'Edited here');
  await expect.poll(() => onDisk(disk, other).name).toBe('Edited here');
});

test('a file that is not a story is refused in plain words', async ({ page, appUrl }) => {
  const disk = await installPretendDisk(page);
  await seed(page, story());
  await openApp(page, appUrl);
  disk.change('/docs/notes.json', '{"shopping":["tea"]}');
  disk.nextOpen = '/docs/notes.json';
  await (await menuItem(page, 'file-open')).click();
  const dialog = page.locator('dialog.modal', { hasText: 'That file could not be opened' });
  await expect(dialog).toContainText('It is not a story this tool can read');
  await expect(dialog).toContainText('Nothing was changed');
  expect(await state(page, 'scenarioName')).toBe('My Story');
});

// ------------------------------------------------------------------ a browser without the file functions

test('where the browser has no file functions: no "Save to a file…", a clear "Download a copy", and no errors', async ({ page, appUrl }) => {
  const problems = watch(page);
  await removeFileFunctions(page);
  await seed(page, story());
  await openApp(page, appUrl);
  await expect(chip(page)).toBeHidden();
  await page.locator('#scenario-menu-btn').click();
  await expect(page.locator('#scenario-menu [data-act="file-save"]')).toBeHidden();
  await expect(page.locator('#scenario-menu [data-act="file-open"]')).toBeHidden();
  const downloadItem = page.locator('#scenario-menu [data-act="export"]');
  await expect(downloadItem).toHaveText('Download a copy (export .json)');
  const [file] = await Promise.all([page.waitForEvent('download'), downloadItem.click()]);
  expect(file.suggestedFilename()).toBe('My Story.solarsystem.json');
  // autosave in the browser as before, and the dated copies still work
  await rename(page, 'Still autosaved');
  await (await menuItem(page, 'copies')).click();
  await expect(page.locator('dialog.modal .story-copies li').first()).toContainText('“Still autosaved”');
  expect(problems).toEqual([]);
});

// ------------------------------------------------------------------ nothing new in the way

test('at the owner\'s window size the label fits the top bar and a notice does not cover the menus', async ({ page, appUrl }) => {
  await page.setViewportSize({ width: 1536, height: 730 });
  const disk = await withStoryFile(page, appUrl);
  await comeBack(page, disk);
  await expect(notice(page, 'waiting')).toBeVisible();
  const fit = await page.evaluate(() => {
    const bar = document.getElementById('topbar');
    const box = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; };
    return { overflow: bar.scrollWidth - bar.clientWidth, bar: box(bar), chip: box(document.getElementById('story-file-chip')), notice: box(document.querySelector('.story-notice')), actions: box(document.querySelector('#topbar .actions')) };
  });
  expect(fit.overflow).toBeLessThanOrEqual(0);
  expect(fit.chip.r).toBeLessThanOrEqual(fit.actions.l);
  expect(fit.notice.t).toBeGreaterThanOrEqual(fit.bar.b); // under the top bar, not over it
  // the Scenario menu still opens and can be used with the notice up
  await expect(await menuItem(page, 'copies')).toBeVisible();
});
