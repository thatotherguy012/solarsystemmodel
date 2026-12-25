// The scenario file, click for click. The disk is a pretend one (tests/e2e/fake-disk.js says what that leaves untested).
//
// The tests marked B1 … M6, m1 … m7 are the findings of two hostile reviews of the first version (commit 93487ff),
// written as what must hold: they fail on 93487ff. There an old scenario, or the example, could be written over the
// scenario file without a question; a second tab put its old scenario back over the newer one; and a notice lay over the
// view's own controls on every visit.
import { readFileSync } from 'node:fs';
import { test, expect, openApp, state, toast } from './helpers.js';
import { installPretendDisk, removeFileFunctions } from './fake-disk.js';
import {
  T0, FILE, OLDEST, station, story, seed, watch, chip, label, line, dialog, menuItem, stored, type, rename, onDisk, elsewhere, withStoryFile,
  comeBack, coveredControls, refusingCopies, saveToFile, steadyReload as reloadApp, lostStorage,
} from './story-helpers.js';

// ------------------------------------------------------------------ saving to a file

test('Save to a file: the scenario goes into the chosen file, the top bar names it, and every change follows', async ({ page, appUrl }) => {
  const problems = watch(page);
  const disk = await installPretendDisk(page);
  await seed(page, story());
  await openApp(page, appUrl);
  expect(await label(page)).toBe('In this browser only');
  await expect(line(page)).toBeHidden();

  disk.nextSave = FILE;
  const item = await menuItem(page, 'file-save');
  await expect(item).toHaveText('Save to a file…');
  await item.click();
  // S1: before the browser's Save dialog opens he is told to choose a new name, and where an existing file is opened instead
  const first = dialog(page, 'Choose where your scenario is to be kept');
  await expect(first).toContainText('Do not choose a file that already exists');
  await expect(first).toContainText('Open a scenario file…');
  expect(disk.files.size, 'the Save dialog has not been opened yet').toBe(0);
  await first.locator('[data-a=go]').click();
  await expect(toast(page, 'Saved to My Story.solarsystem.json')).toBeVisible();
  await expect.poll(() => label(page)).toMatch(/^My Story · saved \d\d:\d\d$/);
  await expect(chip(page)).toHaveAttribute('title', /My Story\.solarsystem\.json/); // the whole name is in the tooltip
  const doc = onDisk(disk);
  expect(doc.version).toBe(1);
  expect(doc.name).toBe('My Story');
  expect(doc.objects.map((o) => o.name)).toEqual(['Gateway']);
  expect(Object.keys(doc).sort()).toEqual(['ephemeris', 'events', 'name', 'objects', 'savedAt', 'story', 'upgrade', 'version', 'view']);

  await rename(page, 'Chapter Two');
  await expect.poll(() => onDisk(disk).name).toBe('Chapter Two');
  await expect(await menuItem(page, 'file-save')).toHaveText('Save to a different file…');
  await page.locator('#scenario-menu-btn').click();
  await chip(page).click();
  const about = dialog(page, 'Where your scenario is kept');
  await expect(about).toContainText('Your scenario is kept in the file My Story.solarsystem.json');
  await expect(about).toContainText('choose Allow');
  await about.locator('[data-a="close"]').click();
  expect(problems).toEqual([]);
});

test('a cancelled Save dialog changes nothing and says nothing', async ({ page, appUrl }) => {
  const disk = await installPretendDisk(page);
  await seed(page, story());
  await openApp(page, appUrl);
  await saveToFile(page, disk, null); // (the browser's Save dialog is cancelled)
  await page.waitForTimeout(600);
  await expect(page.locator('dialog.modal')).toHaveCount(0);
  expect(await label(page)).toBe('In this browser only');
  await expect(line(page)).toBeHidden();
  expect(disk.files.size).toBe(0);
});

test('M3 while a write has not finished the label does not say "saved"', async ({ page, appUrl }) => {
  const disk = await installPretendDisk(page);
  await seed(page, story());
  await openApp(page, appUrl);
  disk.hang = true;
  await saveToFile(page, disk, FILE);
  await page.waitForTimeout(2500);
  expect(await label(page)).toBe('My Story · saving…');
  await expect(toast(page, 'Saved to')).toHaveCount(0);
});

// ------------------------------------------------------------------ coming back (guarantee 12: nothing over the view)

test('M6 reopening: the label itself is the button "Keep saving to …"; nothing is laid over the view; then it carries on', async ({ page, appUrl }) => {
  const problems = watch(page);
  await page.setViewportSize({ width: 1536, height: 730 });
  const disk = await withStoryFile(page, appUrl);
  await comeBack(page, disk);

  expect(await label(page)).toBe('Keep saving to My Story');
  await expect(chip(page)).toHaveAttribute('data-state', 'waiting');
  await expect(chip(page)).toHaveAttribute('title', /choose Allow/);
  await expect(line(page)).toBeHidden();
  await expect(page.locator('.story-notice, .story-notices')).toHaveCount(0);
  expect(await coveredControls(page)).toEqual([]);
  // the label is in the top bar, not over the 3D view
  const box = await chip(page).boundingBox(), bar = await page.locator('#topbar').boundingBox();
  expect(box.y + box.height).toBeLessThanOrEqual(bar.y + bar.height);
  expect(disk.asked).toBe(0); // the browser's question is only asked after a click

  // work done meanwhile is kept in the browser, and reaches the file without any question once he allows it
  await rename(page, 'Typed while waiting');
  expect(onDisk(disk).name).toBe('My Story');
  await chip(page).click();
  await expect.poll(() => label(page)).toMatch(/^My Story · saved \d\d:\d\d$/);
  expect(disk.asked).toBe(1);
  await expect(page.locator('dialog.modal')).toHaveCount(0);
  await expect.poll(() => onDisk(disk).name).toBe('Typed while waiting');
  await rename(page, 'And on');
  await expect.poll(() => onDisk(disk).name).toBe('And on');
  expect(problems).toEqual([]);
});

test('reopening in a browser that does not ask again: no button, saving just carries on', async ({ page, appUrl }) => {
  const disk = await withStoryFile(page, appUrl);
  await reloadApp(page, 4000); // (the permission is kept)
  await expect(chip(page)).toHaveAttribute('data-state', 'saved');
  await expect(line(page)).toBeHidden();
  await rename(page, 'No question asked');
  await expect.poll(() => onDisk(disk).name).toBe('No question asked');
  expect(disk.asked).toBe(0);
});

test('a refused permission: one slim line and the label say so; the dialog says what to do; nothing is lost', async ({ page, appUrl }) => {
  const problems = watch(page);
  const disk = await withStoryFile(page, appUrl);
  await comeBack(page, disk);
  disk.answer = 'denied';
  await chip(page).click();

  await expect(line(page)).toBeVisible();
  await expect(line(page)).toContainText('Not saving to My Story.solarsystem.json: the browser was not allowed to write to it.');
  expect(await label(page)).toBe('My Story · NOT saving');
  await rename(page, 'After the refusal');
  await page.waitForTimeout(3500);
  await expect(line(page)).toBeVisible(); // not a passing message
  expect(onDisk(disk).name).toBe('My Story');
  // what to do
  await line(page).locator('[data-f="act"]').click();
  const d = dialog(page, 'Your scenario file is not being saved');
  await expect(d).toContainText('Nothing is lost');
  await expect(d).toContainText('choose Allow');
  const [file] = await Promise.all([page.waitForEvent('download'), d.locator('[data-a="download"]').click()]);
  expect(file.suggestedFilename()).toBe('After the refusal.solarsystem.json');
  await expect(toast(page, 'Downloaded After the refusal.solarsystem.json')).toBeVisible(); // (m7: it used to say "Exported")
  disk.answer = 'granted';
  await d.locator('[data-a="retry"]').click();
  await expect(line(page)).toBeHidden();
  await expect.poll(() => onDisk(disk).name).toBe('After the refusal');
  expect(problems).toEqual([]);
});

// ------------------------------------------------------------------ saves that fail

test('M6 a save that fails: one line that covers no control and can be put aside; then the label alone says so; it clears itself', async ({ page, appUrl }) => {
  const problems = watch(page);
  await page.setViewportSize({ width: 1536, height: 730 });
  const disk = await withStoryFile(page, appUrl);
  disk.failWrite = 'InvalidStateError';
  await rename(page, 'While it is locked');

  await expect(line(page)).toBeVisible();
  await expect(line(page)).toContainText('Not saved: another program has it open (My Story).');
  expect(await label(page)).toBe('My Story · NOT saved');
  // one line high, and nothing of the toolbar is under it, in either look
  for (const look of ['chart', 'scenic']) {
    await page.evaluate((l) => window.__ssm.store.set({ look: l }), look);
    await page.waitForTimeout(300);
    const box = await line(page).boundingBox();
    expect(box.height, `one line in ${look}`).toBeLessThanOrEqual(34);
    expect(await coveredControls(page), `no control is covered in ${look}`).toEqual([]);
  }
  await page.waitForTimeout(3000);
  await expect(line(page)).toBeVisible(); // it stays
  expect(onDisk(disk).name).toBe('My Story');
  // the dialog has the reason in full and the ways out
  await line(page).locator('[data-f="act"]').click();
  const d = dialog(page, 'Your scenario file is not being saved');
  await expect(d).toContainText('Another program has it open');
  await expect(d).toContainText('kept in this browser');
  for (const a of ['retry', 'save', 'download']) await expect(d.locator(`[data-a="${a}"]`)).toBeVisible();
  await d.locator('[data-a="close"]').click();
  // put aside: the line goes, the label keeps saying it
  await line(page).locator('[data-f="aside"]').click();
  await expect(line(page)).toBeHidden();
  expect(await label(page)).toBe('My Story · NOT saved');
  await rename(page, 'Still locked');
  await page.waitForTimeout(800);
  await expect(line(page)).toBeHidden(); // the same trouble does not come back as a line

  disk.failWrite = null;
  await rename(page, 'Free again');
  await expect.poll(() => label(page)).toMatch(/^My Story · saved/);
  await expect.poll(() => onDisk(disk).name).toBe('Free again');
  expect(problems).toEqual([]);
});

test('M6 the line is not shown in "View from here" or while a place is picked on a globe', async ({ page, appUrl }) => {
  const disk = await withStoryFile(page, appUrl);
  disk.failWrite = 'InvalidStateError';
  await rename(page, 'Locked');
  await expect(line(page)).toBeVisible();
  for (const mode of ['be-there', 'globe-picking']) {
    await page.evaluate((c) => document.getElementById('app').classList.add(c), mode);
    await expect(line(page)).toBeHidden();
    await page.evaluate((c) => document.getElementById('app').classList.remove(c), mode);
  }
  await expect(line(page)).toBeVisible();
});

test('m1 a long file name: the words after it are never cut, the whole name is in the tooltip, and what stands beside the label stays put', async ({ page, appUrl }) => {
  await page.setViewportSize({ width: 1536, height: 730 });
  const LONG = '/docs/The Long Dark Between the Worlds, book two, second draft.solarsystem.json';
  const disk = await installPretendDisk(page);
  await seed(page, story());
  await openApp(page, appUrl);
  // where the next thing in the top row begins, measured from the label's slot (the scenario's own name, to the left of both, changes in this test)
  const besideLeft = () => page.evaluate(() => Math.round(document.getElementById('look-switch').getBoundingClientRect().left - document.getElementById('story-file-slot').getBoundingClientRect().left));
  /** the state words lie wholly inside the label, and the label inside its slot */
  const whole = () => page.evaluate(() => {
    const c = document.getElementById('story-file-chip').getBoundingClientRect(), s = document.querySelector('.story-chip-state').getBoundingClientRect();
    const slot = document.getElementById('story-file-slot').getBoundingClientRect(), st = document.querySelector('.story-chip-state');
    return s.left >= c.left - 0.5 && s.right <= c.right + 0.5 && c.right <= slot.right + 0.5 && st.scrollWidth <= st.clientWidth + 1;
  });
  const before = await besideLeft();
  await saveToFile(page, disk, LONG);
  await expect.poll(() => label(page)).toMatch(/^The Long Da…cond draft · saved \d\d:\d\d$/);
  await expect(chip(page)).toHaveAttribute('title', /The Long Dark Between the Worlds, book two, second draft\.solarsystem\.json/);
  expect(await whole()).toBe(true);
  expect(await besideLeft()).toBe(before);
  disk.failWrite = 'NoModificationAllowedError';
  await type(page, 'x');
  await expect.poll(() => label(page)).toBe('The Long Da…cond draft · NOT saved');
  expect(await whole()).toBe(true);
  disk.failWrite = null;
  await comeBack(page, disk);
  expect(await label(page)).toBe('Keep saving to The Long Da…cond draft');
  expect(await whole()).toBe(true);
  expect(await besideLeft()).toBe(before);
});

test('the browser\'s storage is full: said so at once, with "Save to a file…" and "Download a copy"', async ({ page, appUrl }) => {
  const disk = await installPretendDisk(page);
  await seed(page, story());
  await openApp(page, appUrl);
  await page.evaluate(() => {
    let chunk = 'x'.repeat(1 << 20), n = 0;
    while (chunk.length >= 16) { try { localStorage.setItem(`fill.${n}`, chunk); n++; } catch { chunk = chunk.slice(0, chunk.length >> 1); } }
  });
  await type(page, `A much longer name for the scenario ${'that does not fit '.repeat(3)}`);

  await expect(line(page)).toBeVisible();
  await expect(line(page)).toContainText('The browser\'s own storage did not take your last changes (it is full). They are on screen only.');
  expect(await label(page)).toBe('NOT saved');
  await line(page).locator('[data-f="act"]').click();
  const d = dialog(page, 'The browser did not save your last changes');
  await expect(d).toContainText('on screen only');
  disk.nextSave = FILE;
  await d.locator('[data-a="save"]').click();
  await dialog(page, 'Choose where your scenario is to be kept').locator('[data-a=go]').click();
  await expect.poll(() => label(page)).toMatch(/^My Story · saved/);
  expect(onDisk(disk).name).toContain('A much longer name');
  await expect(line(page)).toContainText('They are safe in My Story.solarsystem.json.');
});

// ------------------------------------------------------------------ guarantee 1, click for click

test('B1 the browser\'s storage was full: on the next visit the newer scenario in the file is not replaced; the tool asks, and the file is the default', async ({ page, appUrl }) => {
  const problems = watch(page);
  const disk = await withStoryFile(page, appUrl);
  await page.evaluate(() => {
    let chunk = 'x'.repeat(1 << 20), n = 0;
    while (chunk.length >= 16) { try { localStorage.setItem(`fill.${n}`, chunk); n++; } catch { chunk = chunk.slice(0, chunk.length >> 1); } }
  });
  await type(page, `My Story, chapters 1 to 9 all planned ${'x'.repeat(40)}`);
  await expect.poll(() => onDisk(disk).name).toContain('chapters 1 to 9'); // the file has the work
  expect((await stored(page)).name).toBe('My Story'); // the browser's copy stayed behind
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('fill.')) localStorage.removeItem(k); });
  await comeBack(page, disk);
  expect(await state(page, 'scenarioName')).toBe('My Story');

  await chip(page).click(); // "Keep saving to My Story"
  await expect.poll(() => label(page)).toBe('My Story · needs your answer');
  expect(onDisk(disk).name).toContain('chapters 1 to 9'); // NOT overwritten
  await line(page).locator('[data-f="act"]').click();
  const d = dialog(page, 'Two versions of your scenario');
  await expect(d).toContainText('holds a later version than this browser');
  await expect(d.locator('[data-a="file"]')).toHaveClass(/primary/);
  await expect(d.locator('[data-a="browser"]')).not.toHaveClass(/primary/);
  await d.locator('[data-a="file"]').click();
  await expect.poll(() => state(page, 'scenarioName')).toContain('chapters 1 to 9');
  await expect.poll(async () => (await stored(page)).name).toContain('chapters 1 to 9');
  expect(problems).toEqual([]);
});

test('B2 a second tab that was left idle does not put its old scenario back, however it is closed or reloaded (no scenario file needed)', async ({ page, appUrl, context }) => {
  await seed(page, story());
  await openApp(page, appUrl);
  const B = await context.newPage();
  await openApp(B, appUrl);
  await B.waitForTimeout(1500);
  // work in the first tab
  await rename(page, 'Long work in the first tab');
  const newer = await page.evaluate(() => localStorage.getItem('ssm.scenario.v1'));
  // the idle tab is put aside, brought back, and reloaded
  await page.bringToFront();
  await B.bringToFront();
  await B.waitForTimeout(600);
  await B.reload();
  await B.waitForFunction(() => window.__ssm && window.__ssm.app.view && window.__ssm.app.view.items.length > 0);
  expect(await B.evaluate(() => localStorage.getItem('ssm.scenario.v1'))).toBe(newer);
  expect(await state(B, 'scenarioName')).toBe('Long work in the first tab');
});

test('B2 a tab that finds the scenario saved from another tab does not save over it: it says so, and "Load the newer scenario" is safe', async ({ page, appUrl, context }) => {
  await seed(page, story());
  await openApp(page, appUrl);
  const B = await context.newPage();
  await openApp(B, appUrl);
  await rename(page, 'Long work in the first tab');
  const newer = await page.evaluate(() => localStorage.getItem('ssm.scenario.v1'));
  // the stale tab says so at once, and typing in it does not overwrite the newer scenario
  await expect(B.locator('#story-line')).toContainText('Another tab has saved this scenario. Changes made here are kept only as a copy until you choose.');
  expect(await label(B)).toBe('NOT saving · another tab is ahead');
  await type(B, 'Typed in the stale tab');
  await B.waitForTimeout(4000);
  expect(await B.evaluate(() => localStorage.getItem('ssm.scenario.v1'))).toBe(newer);
  // what to do
  await B.locator('#story-line [data-f="act"]').click();
  const d = B.locator('dialog.modal', { hasText: 'Another tab has saved this scenario' });
  await expect(d).toContainText('this tab has stopped saving');
  await d.locator('[data-a="load"]').click();
  await B.waitForFunction(() => window.__ssm && window.__ssm.store.get().scenarioName === 'Long work in the first tab');
  expect(await B.evaluate(() => localStorage.getItem('ssm.scenario.v1'))).toBe(newer);
  // and what the stale tab had typed is among the earlier copies
  await B.locator('#scenario-menu-btn').click();
  await B.locator('#scenario-menu [data-act="copies"]').click();
  await expect(B.locator('dialog.modal .story-copies li', { hasText: 'before the scenario saved from another tab was loaded' })).toContainText('“Typed in the stale tab”');
});

test('B3 damaged browser text, then "Carry on with the example": the example is never written over the scenario file', async ({ page, appUrl }) => {
  const problems = watch(page);
  const disk = await withStoryFile(page, appUrl);
  await rename(page, 'Three weeks of work');
  await expect.poll(() => onDisk(disk).name).toBe('Three weeks of work');
  const fileText = disk.text(FILE);
  await page.evaluate(() => localStorage.setItem('ssm.scenario.v1', localStorage.getItem('ssm.scenario.v1').slice(0, 300)));
  await comeBack(page, disk);
  const damaged = dialog(page, 'Your saved scenario could not be read');
  await expect(damaged).toContainText('the example is never written into it');
  await damaged.locator('[data-a="go"]').click();
  await page.waitForTimeout(1500);

  await chip(page).click(); // "Keep saving to My Story"
  await expect.poll(() => label(page)).toBe('My Story · needs your answer');
  expect(disk.text(FILE)).toBe(fileText);
  await line(page).locator('[data-f="act"]').click();
  const d = dialog(page, 'Your scenario file');
  await expect(d).toContainText('What is on screen is the example');
  await expect(d).toContainText('The example is never written into your scenario file');
  await expect(d.locator('[data-a="browser"]')).toHaveCount(0); // not offered at all
  await expect(d.locator('[data-a="file"]')).toHaveClass(/primary/);
  await d.locator('[data-a="file"]').click();
  await expect.poll(() => state(page, 'scenarioName')).toBe('Three weeks of work');
  expect(disk.text(FILE)).toBe(fileText);
  expect(problems).toEqual([]);
});

test('B3 where the browser remembers the permission, nothing is written to the file while the "could not be read" message is up', async ({ page, appUrl }) => {
  const disk = await withStoryFile(page, appUrl);
  await rename(page, 'Three weeks of work');
  await expect.poll(() => onDisk(disk).name).toBe('Three weeks of work');
  const fileText = disk.text(FILE);
  await page.evaluate(() => localStorage.setItem('ssm.scenario.v1', localStorage.getItem('ssm.scenario.v1').slice(0, 300)));
  await reloadApp(page, 4000); // (the permission is kept)
  await expect(dialog(page, 'Your saved scenario could not be read')).toBeVisible();
  await page.waitForTimeout(3000);
  expect(disk.text(FILE)).toBe(fileText);
  expect(await label(page)).toBe('My Story · not saving yet');
});

test('the file was changed on another computer: the tool says so and asks; choosing the file loads it and keeps the browser\'s version', async ({ page, appUrl }) => {
  const problems = watch(page);
  const disk = await withStoryFile(page, appUrl);
  const there = elsewhere(disk.text(FILE), { name: 'Edited on the laptop', savedAt: '2026-12-23T09:15:00.000Z', objects: [station('st', 'Gateway'), station('s2', 'Second Station')] });
  disk.change(FILE, there);
  await comeBack(page, disk);
  await chip(page).click();

  await expect(line(page)).toContainText('My Story.solarsystem.json and the scenario in this browser differ. Nothing has been overwritten.');
  expect(disk.text(FILE)).toBe(there);
  expect(await state(page, 'scenarioName')).toBe('My Story');
  await chip(page).click(); // the label opens the question too
  const d = dialog(page, 'Two versions of your scenario');
  await expect(d.locator('.story-side').first()).toContainText('Edited on the laptop');
  await expect(d.locator('.story-side').first()).toContainText('2 objects, 1 event');
  await expect(d.locator('.story-side').nth(1)).toContainText('My Story');
  await expect(d.locator('[data-a="file"]')).toHaveClass(/primary/);
  await d.locator('[data-a="file"]').click();

  await expect(line(page)).toBeHidden();
  await expect.poll(() => state(page, 'scenarioName')).toBe('Edited on the laptop');
  expect((await state(page, 'objects')).length).toBe(2);
  await expect(chip(page)).toHaveAttribute('data-state', 'saved');
  await (await menuItem(page, 'copies')).click();
  await expect(page.locator('dialog.modal .story-copies li', { hasText: 'before the scenario file\'s version was used' })).toContainText('“My Story”');
  expect(problems).toEqual([]);
});

test('both changed: no default; choosing the browser\'s version writes it, and what the file held is kept', async ({ page, appUrl }) => {
  const disk = await withStoryFile(page, appUrl);
  await comeBack(page, disk);
  await rename(page, 'Changed here');
  const there = elsewhere(disk.text(FILE), { name: 'Changed there' });
  disk.change(FILE, there);
  await chip(page).click();
  await line(page).locator('[data-f="act"]').click();
  const d = dialog(page, 'Two versions of your scenario');
  await expect(d).toContainText('were both changed after they last agreed');
  await expect(d.locator('.btn.primary')).toHaveCount(0); // no default
  expect(disk.text(FILE)).toBe(there);
  await d.locator('[data-a="browser"]').click();
  await expect.poll(() => onDisk(disk).name).toBe('Changed here');
  await (await menuItem(page, 'copies')).click();
  await expect(page.locator('dialog.modal .story-copies li', { hasText: 'as it was before this browser\'s version replaced it' })).toContainText('“Changed there”');
});

test('B4 the file changes again while the question is open: nothing is replaced, and the question shows the new state', async ({ page, appUrl }) => {
  const disk = await withStoryFile(page, appUrl);
  await comeBack(page, disk);
  await rename(page, 'Changed here');
  disk.change(FILE, elsewhere(disk.text(FILE), { name: 'There, first' }));
  await chip(page).click();
  await line(page).locator('[data-f="act"]').click();
  const d = dialog(page, 'Two versions of your scenario');
  await expect(d).toContainText('There, first');
  const second = elsewhere(disk.text(FILE), { name: 'There, second' });
  disk.change(FILE, second);
  await d.locator('[data-a="browser"]').click();
  await expect(toast(page, 'The file changed again while you were deciding')).toBeVisible();
  expect(disk.text(FILE)).toBe(second);
  await expect(dialog(page, 'Two versions of your scenario')).toContainText('There, second');
});

test('m5 a scenario file that is not where it was is asked about, not written again silently', async ({ page, appUrl }) => {
  const disk = await withStoryFile(page, appUrl);
  await comeBack(page, disk);
  disk.files.delete(FILE);
  await chip(page).click();
  await expect(line(page)).toContainText('My Story.solarsystem.json is not where it was. Nothing has been written.');
  expect(disk.files.has(FILE)).toBe(false);
  await line(page).locator('[data-f="act"]').click();
  const d = dialog(page, 'The scenario file is not where it was');
  for (const a of ['stop', 'save', 'open', 'browser']) await expect(d.locator(`[data-a="${a}"]`)).toBeVisible();
  await d.locator('[data-a="browser"]').click();
  await expect.poll(() => (disk.files.has(FILE) ? onDisk(disk).name : null)).toBe('My Story');
});

// ------------------------------------------------------------------ guarantee 2: kept first, checked, or nothing happens


test('B5 no copy can be made: "New empty scenario" does not go ahead, the scenario can be downloaded, and only then "Go ahead" is offered', async ({ page, appUrl }) => {
  const problems = watch(page);
  await refusingCopies(page);
  const disk = await withStoryFile(page, appUrl);
  await rename(page, 'Three weeks of work');
  await expect.poll(() => onDisk(disk).name).toBe('Three weeks of work');
  await page.evaluate(() => { window.__refuseCopies = true; });

  await (await menuItem(page, 'new')).click();
  await dialog(page, 'New scenario').locator('[data-a="ok"]').click();
  const d = dialog(page, 'A copy could not be kept');
  await expect(d).toContainText('Nothing was changed');
  await expect(d.locator('[data-a="go"]')).toBeDisabled();
  // cancelling leaves everything as it was
  await d.locator('[data-a="cancel"]').click();
  expect(await state(page, 'scenarioName')).toBe('Three weeks of work');
  expect(onDisk(disk).name).toBe('Three weeks of work');
  // with the download made, he may go ahead
  await (await menuItem(page, 'new')).click();
  await dialog(page, 'New scenario').locator('[data-a="ok"]').click();
  const again = dialog(page, 'A copy could not be kept');
  // (R3-18: a Save dialog that is cancelled is no file; the text is written where he says and read back, and only then may he go ahead)
  disk.nextSave = null;
  await again.locator('[data-a="download"]').click();
  await expect(again.locator('[data-a="go"]')).toBeDisabled();
  disk.nextSave = '/docs/Three weeks, kept by hand.solarsystem.json';
  await again.locator('[data-a="download"]').click();
  await expect(again.locator('[data-a="go"]')).toBeEnabled();
  expect(JSON.parse(disk.text('/docs/Three weeks, kept by hand.solarsystem.json')).name).toBe('Three weeks of work');
  await again.locator('[data-a="go"]').click();
  await expect.poll(() => state(page, 'scenarioName')).toBe('Untitled scenario');
  expect(onDisk(disk).name).toBe('Three weeks of work'); // and the file is left alone
  expect(problems).toEqual([]);
});

test('B4 the copy store refuses while a question is answered: the file is not overwritten unless its text has been downloaded', async ({ page, appUrl }) => {
  await refusingCopies(page);
  const disk = await withStoryFile(page, appUrl);
  await comeBack(page, disk);
  await rename(page, 'Changed here');
  const there = elsewhere(disk.text(FILE), { name: 'Changed there' });
  disk.change(FILE, there);
  await chip(page).click();
  await line(page).locator('[data-f="act"]').click();
  await page.evaluate(() => { window.__refuseCopies = true; });
  await dialog(page, 'Two versions of your scenario').locator('[data-a="browser"]').click();
  const d = dialog(page, 'A copy could not be kept');
  await expect(d).toContainText('what the file holds now');
  expect(disk.text(FILE)).toBe(there);
  disk.nextSave = '/docs/as it was there.solarsystem.json';
  await d.locator('[data-a="download"]').click();
  await expect(d.locator('[data-a="go"]')).toBeEnabled();
  expect(disk.text('/docs/as it was there.solarsystem.json')).toBe(there);
  await d.locator('[data-a="go"]').click();
  await expect.poll(() => onDisk(disk).name).toBe('Changed here');
});

// ------------------------------------------------------------------ guarantees 8 to 10

test('B6 a scenario file with something this version cannot show: named before opening, and carried along untouched through every save', async ({ page, appUrl }) => {
  const problems = watch(page);
  const disk = await installPretendDisk(page);
  await seed(page, story());
  await openApp(page, appUrl);
  const other = '/docs/From the laptop.solarsystem.json';
  const ship = { ...station('x', 'PRECIOUS SHIP'), motion: { kind: 'warp', factor: 9 }, crew: ['Ada', 'Bo'] };
  const text = JSON.stringify(story({ name: 'Brought from the laptop', objects: [station('a', 'Alpha'), ship] }), null, 2);
  disk.change(other, text);
  disk.nextOpen = other;
  await (await menuItem(page, 'file-open')).click();
  const sure = dialog(page, 'Open this scenario file?');
  await expect(sure).toContainText('One thing in this file is not shown by this version of the tool');
  await expect(sure.locator('li')).toContainText('PRECIOUS SHIP');
  await expect(sure).toContainText('written back unchanged with every save');
  await sure.locator('[data-a="ok"]').click();
  await expect.poll(() => label(page)).toMatch(/^From the laptop · saved/);
  expect((await state(page, 'objects')).map((o) => o.name)).toEqual(['Alpha']);
  expect(disk.text(other)).toBe(text); // opening does not rewrite it
  await rename(page, 'A small edit');
  await expect.poll(() => onDisk(disk, other).name).toBe('A small edit');
  // the ship is still in the file, exactly as it was, in its place
  expect(onDisk(disk, other).objects.map((o) => o.name)).toEqual(['Alpha', 'PRECIOUS SHIP']);
  expect(onDisk(disk, other).objects[1]).toEqual(ship);
  expect(problems).toEqual([]);
});

test('B6 a scenario file whose factions are damaged: said before opening, kept as it is, and not written to until he says so', async ({ page, appUrl }) => {
  const problems = watch(page);
  const disk = await installPretendDisk(page);
  await seed(page, story());
  await openApp(page, appUrl);
  const other = '/docs/From the laptop.solarsystem.json';
  const text = JSON.stringify(story({ name: 'Brought from the laptop', factions: [{ id: 'f1', name: 'Belters', color: '#aa5500' }], objects: [{ ...station('a', 'Alpha'), faction: 'f1' }, { ...station('b', 'Bravo'), faction: 'a-faction-that-is-gone' }] }), null, 2);
  disk.change(other, text);
  disk.nextOpen = other;
  await (await menuItem(page, 'file-open')).click();
  const sure = dialog(page, 'Open this scenario file?');
  await expect(sure).toContainText('One thing in this file cannot be read');
  await expect(sure.locator('li')).toContainText('Bravo is in a faction that is not in this scenario');
  await expect(sure).toContainText('not written to until you say so');
  await sure.locator('[data-a="ok"]').click();

  // as long as nothing changes, the file holds what is on screen; the first change is NOT written: he is asked
  await expect.poll(() => label(page)).toMatch(/^From the laptop · saved/);
  await rename(page, 'A small edit');
  await expect.poll(() => label(page)).toBe('From the laptop · needs your answer');
  await expect(line(page)).toContainText('Part of From the laptop.solarsystem.json could not be read, so it is not being written to.');
  await page.waitForTimeout(1500);
  expect(disk.text(other)).toBe(text); // the file is as it was
  await line(page).locator('[data-f="act"]').click();
  const q = dialog(page, 'Part of the scenario file cannot be read');
  await expect(q.locator('li')).toContainText('Bravo');
  expect(await q.locator('.modal-foot .btn.primary').count(), 'nothing is highlighted').toBe(0);
  await q.locator('[data-a="later"]').click();
  // its original text is among the copies, and the dialog offers the ways on
  await (await menuItem(page, 'copies')).click();
  await expect(page.locator('dialog.modal .story-copies li', { hasText: 'with the parts that could not be read' })).toHaveCount(1);
  await page.locator('dialog.modal [data-a="close"]').click();
  await chip(page).click();
  const again = dialog(page, 'Part of the scenario file cannot be read');
  for (const a of ['stop', 'save', 'browser']) await expect(again.locator(`[data-a="${a}"]`)).toBeVisible();
  await again.locator('[data-a="browser"]').click(); // "Write to it anyway"
  await expect.poll(() => onDisk(disk, other).name).toBe('A small edit');
  expect(problems).toEqual([]);
});

test('M2 opening a scenario file from before the positions were corrected: said beforehand, the original kept and offered, then the file rewritten', async ({ page, appUrl }) => {
  const disk = await installPretendDisk(page);
  await seed(page, story());
  await openApp(page, appUrl);
  const other = '/docs/Book 2.solarsystem.json';
  disk.change(other, OLDEST);
  disk.nextOpen = other;
  await (await menuItem(page, 'file-open')).click();
  const sure = dialog(page, 'Open this scenario file?');
  await expect(sure).toContainText('the file is then rewritten');
  await expect(sure).toContainText('kept among the earlier copies first');
  await sure.locator('[data-a="ok"]').click();
  // the upgrade message (the asteroid session's) is handed the file's original text
  const notice = page.locator('dialog.modal', { hasText: 'have moved to their real positions' });
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('the file “Book 2.solarsystem.json” as it was before it was opened here');
  await expect(notice).toContainText('(the scenario file itself is rewritten with the corrected dates)');
  const [file] = await Promise.all([page.waitForEvent('download'), notice.locator('[data-a="copy"]').click()]);
  expect(readFileSync(await file.path(), 'utf8')).toBe(OLDEST);
  await notice.locator('[data-a="ok"]').click();
  await expect.poll(() => disk.text(other) !== OLDEST).toBe(true); // rewritten with the corrected scenario
  // and the original is among the earlier copies, saying what opening it does
  await (await menuItem(page, 'copies')).click();
  const row = page.locator('dialog.modal .story-copies li', { hasText: 'Book 2.solarsystem.json as it was before' });
  await expect(row).toContainText('its trips are worked out again');
  // R4-8: going back to that record says, in the question itself, that the dates will be the new ones
  await row.locator('[data-a="open"]').click();
  const back = dialog(page, 'Go back to this copy?');
  await expect(back).toContainText('its trips are worked out again, so on screen it has the new dates, not the old ones');
  await back.locator('[data-a="cancel"]').click();
});

test('M1 "New empty scenario" does not go into the scenario file: the dialog says so, the file is left as it is, the new scenario is in the browser only', async ({ page, appUrl }) => {
  const disk = await withStoryFile(page, appUrl);
  await rename(page, 'Three weeks of work');
  await expect.poll(() => onDisk(disk).name).toBe('Three weeks of work');
  const fileText = disk.text(FILE);
  await (await menuItem(page, 'new')).click();
  const sure = dialog(page, 'New scenario');
  await expect(sure).toContainText('My Story.solarsystem.json holds the scenario you have now and stays as it is; the new one is not in a file until you click the scenario\'s name at the top and choose Save to a file…');
  await sure.locator('[data-a="ok"]').click();
  await expect.poll(() => state(page, 'scenarioName')).toBe('Untitled scenario');
  await expect.poll(() => label(page)).toBe('In this browser only');
  await rename(page, 'A new book');
  await page.waitForTimeout(1500);
  expect(disk.text(FILE)).toBe(fileText);
  await (await menuItem(page, 'copies')).click();
  await expect(page.locator('dialog.modal .story-copies li', { hasText: 'Before a new empty scenario was started' })).toContainText('“Three weeks of work”');
});

test('M1 the example and an import that replaces leave the scenario file alone too', async ({ page, appUrl }) => {
  const disk = await withStoryFile(page, appUrl);
  const fileText = disk.text(FILE);
  await (await menuItem(page, 'example')).click();
  const sure = dialog(page, 'Load example');
  await expect(sure).toContainText('My Story.solarsystem.json holds the scenario you have now and stays as it is');
  await sure.locator('[data-a="ok"]').click();
  await expect.poll(() => state(page, 'scenarioName')).toBe('Example scenario');
  await page.waitForTimeout(1500);
  expect(disk.text(FILE)).toBe(fileText);
  expect(await label(page)).toBe('In this browser only');
});

// ------------------------------------------------------------------ stored text that cannot be read

test('damaged stored text: it is kept, the user is told, and nothing is saved over it meanwhile', async ({ page, appUrl }) => {
  const raw = '{"version":1,"name":"My Story","objects":[{"id":"st","na';
  const problems = watch(page);
  await installPretendDisk(page);
  await seed(page, raw);
  await openApp(page, appUrl);

  const d = dialog(page, 'Your saved scenario could not be read');
  await expect(d).toBeVisible();
  await expect(d).toContainText('What is on screen is the example, not your scenario');
  await expect(d).toContainText('has not been thrown away or written over');
  await page.waitForTimeout(4000);
  expect(await page.evaluate(() => localStorage.getItem('ssm.scenario.v1'))).toBe(raw);
  expect(await page.evaluate(() => localStorage.getItem('ssm.scenario.v1.damaged'))).toBe(raw);
  const [file] = await Promise.all([page.waitForEvent('download'), d.locator('[data-a="text"]').click()]);
  expect(readFileSync(await file.path(), 'utf8')).toBe(raw);
  await expect(d.locator('[data-a="copies"]')).toBeVisible();
  await expect(d.locator('[data-a="open"]')).toBeVisible();
  await d.locator('[data-a="go"]').click();
  await expect.poll(async () => (await stored(page))?.name).toBe('Example scenario');
  expect(await page.evaluate(() => localStorage.getItem('ssm.scenario.v1.damaged'))).toBe(raw);
  await (await menuItem(page, 'copies')).click();
  await expect(dialog(page, 'Go back to an earlier copy').locator('li', { hasText: 'Text that could not be read' })).toHaveCount(1);
  expect(problems).toEqual([]);
});

test('stored text with something this version cannot show: it is said, no message stands in the way, and it is still there after the next save', async ({ page, appUrl }) => {
  const doc = story();
  const relay = { ...station('x', 'Broken Relay'), motion: { kind: 'teleport' } };
  doc.objects.push(relay);
  await installPretendDisk(page);
  await seed(page, JSON.stringify(doc));
  await openApp(page, appUrl);
  await expect(toast(page, 'One thing in your scenario is not shown by this version of the tool')).toContainText('Broken Relay');
  await expect(page.locator('dialog.modal')).toHaveCount(0);
  expect((await state(page, 'objects')).map((o) => o.name)).toEqual(['Gateway']);
  await rename(page, 'Edited beside it');
  expect((await stored(page)).objects.map((o) => o.name)).toEqual(['Gateway', 'Broken Relay']);
  expect((await stored(page)).objects[1]).toEqual(relay);
});

test('stored text whose factions are damaged: what is wrong is named, and the whole text is kept', async ({ page, appUrl }) => {
  const doc = story();
  doc.objects[0].faction = 'a-faction-that-is-gone';
  const raw = JSON.stringify(doc);
  await installPretendDisk(page);
  await seed(page, raw);
  await openApp(page, appUrl);
  const d = dialog(page, 'Part of your saved scenario could not be read');
  await expect(d).toBeVisible();
  await expect(d.locator('li')).toContainText('Gateway is in a faction that is not in this scenario');
  expect(await state(page, 'scenarioName')).toBe('My Story');
  await page.waitForTimeout(4000);
  expect(await page.evaluate(() => localStorage.getItem('ssm.scenario.v1'))).toBe(raw);
  await d.locator('[data-a="go"]').click();
  await expect.poll(async () => (await stored(page))?.objects[0].faction).toBeUndefined();
  expect(await page.evaluate(() => localStorage.getItem('ssm.scenario.v1.damaged'))).toBe(raw);
});

test('the browser comes back with no scenario at all, though earlier copies are here: the tool says where the work still is', async ({ page, appUrl }) => {
  const disk = await withStoryFile(page, appUrl);
  await rename(page, 'Three weeks of work');
  await expect.poll(() => onDisk(disk).name).toBe('Three weeks of work');
  const fileText = disk.text(FILE);
  // (what a browser that loses its storage leaves: nothing under the scenario's key; the copies are kept elsewhere)
  await page.evaluate(() => { localStorage.removeItem('ssm.scenario.v1'); });
  await comeBack(page, disk);
  expect(await state(page, 'scenarioName')).toBe('Example scenario');
  await expect(toast(page, 'This browser holds no saved scenario, so the example is on screen.')).toContainText('Earlier copies of your work are still here (the latest: “Three weeks of work”)');
  // the example does not go into his file, and his scenario comes back from the copies
  await page.waitForTimeout(1500);
  expect(disk.text(FILE)).toBe(fileText);
  await (await menuItem(page, 'copies')).click();
  await dialog(page, 'Go back to an earlier copy').locator('.story-copies li', { hasText: '“Three weeks of work”' }).first().locator('[data-a="open"]').click();
  await dialog(page, 'Go back to this copy?').locator('[data-a="ok"]').click();
  await expect.poll(() => state(page, 'scenarioName')).toBe('Three weeks of work');
  expect(disk.text(FILE)).toBe(fileText);
});

// ------------------------------------------------------------------ earlier copies

test('going back to an earlier copy: listed by date, opened after the present state is kept too, and the scenario file follows', async ({ page, appUrl }) => {
  const problems = watch(page);
  const then = new Date(); then.setDate(then.getDate() - 2); then.setHours(18, 30, 0, 0);
  const disk = await withStoryFile(page, appUrl, story({ savedAt: then.toISOString() }));
  await rename(page, 'Today, with a mistake');
  await expect.poll(() => onDisk(disk).name).toBe('Today, with a mistake');

  await (await menuItem(page, 'copies')).click();
  const d = dialog(page, 'Go back to an earlier copy');
  // m7: what is said about the copies is what is kept
  await expect(d).toContainText('each of the 14 most recent days on which it changed');
  await expect(d).toContainText('the 20 most recently kept of those');
  const rows = d.locator('.story-copies li');
  await expect(rows).toHaveCount(2);
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const words = (x) => `${x.getDate()} ${months[x.getMonth()]} ${x.getFullYear()}`;
  await expect(rows.first()).toContainText(words(new Date()));
  await expect(rows.first()).toContainText('“Today, with a mistake”');
  await expect(rows.nth(1)).toContainText(words(then));
  await expect(rows.nth(1)).toContainText('as you left it that day · 1 object, 1 event');
  const [file] = await Promise.all([page.waitForEvent('download'), rows.nth(1).locator('[data-a="download"]').click()]);
  expect(JSON.parse(readFileSync(await file.path(), 'utf8')).name).toBe('My Story');

  await rows.nth(1).locator('[data-a="open"]').click();
  const sure = dialog(page, 'Go back to this copy?');
  await expect(sure).toContainText('The scenario as it is now is kept as a copy first');
  await expect(sure).toContainText('My Story.solarsystem.json is kept first and then follows');
  await sure.locator('[data-a="ok"]').click();
  await expect.poll(() => state(page, 'scenarioName')).toBe('My Story');
  await expect.poll(() => onDisk(disk).name).toBe('My Story');
  await expect(chip(page)).toHaveAttribute('data-state', 'saved'); // no question: it is the same scenario going on

  await (await menuItem(page, 'copies')).click();
  const kept = dialog(page, 'Go back to an earlier copy').locator('.story-copies li', { hasText: 'Before going back to the copy of' });
  await expect(kept).toContainText('“Today, with a mistake”');
  await kept.locator('[data-a="open"]').click();
  await dialog(page, 'Go back to this copy?').locator('[data-a="ok"]').click();
  await expect.poll(() => state(page, 'scenarioName')).toBe('Today, with a mistake');
  expect(problems).toEqual([]);
});

// ------------------------------------------------------------------ opening a scenario file

test('Open a scenario file: asked first, then its scenario is on screen and saving goes to that file; the file itself is not rewritten by opening', async ({ page, appUrl }) => {
  const disk = await installPretendDisk(page);
  await seed(page, story());
  await openApp(page, appUrl);
  const other = '/docs/From the laptop.solarsystem.json';
  const text = JSON.stringify(story({ name: 'Brought from the laptop', objects: [station('a', 'Alpha'), station('b', 'Bravo')] }), null, 2);
  disk.change(other, text);
  disk.nextOpen = other;
  await (await menuItem(page, 'file-open')).click();
  const sure = dialog(page, 'Open this scenario file?');
  await expect(sure).toContainText('“Brought from the laptop” from From the laptop.solarsystem.json (2 objects, 1 event');
  await expect(sure).toContainText('kept among the earlier copies first');
  expect(await state(page, 'scenarioName')).toBe('My Story');
  await sure.locator('[data-a="ok"]').click();
  await expect.poll(() => state(page, 'scenarioName')).toBe('Brought from the laptop');
  await expect.poll(() => label(page)).toMatch(/^From the laptop · saved/);
  await page.waitForTimeout(1500);
  expect(disk.text(other)).toBe(text);
  await rename(page, 'Edited here');
  await expect.poll(() => onDisk(disk, other).name).toBe('Edited here');
});

test('a file that is not a scenario is refused in plain words', async ({ page, appUrl }) => {
  const disk = await installPretendDisk(page);
  await seed(page, story());
  await openApp(page, appUrl);
  disk.change('/docs/notes.json', '{"shopping":["tea"]}');
  disk.nextOpen = '/docs/notes.json';
  await (await menuItem(page, 'file-open')).click();
  const d = dialog(page, 'That file could not be opened');
  await expect(d).toContainText('It is not a scenario this tool can read');
  await expect(d).toContainText('Nothing was changed');
  expect(await state(page, 'scenarioName')).toBe('My Story');
});

// ------------------------------------------------------------------ a browser without the file functions

test('m3 where the browser has no file functions: it says the scenario is in this browser only, offers "Download a copy", and suggests nothing it cannot do', async ({ page, appUrl }) => {
  const problems = watch(page);
  await removeFileFunctions(page);
  await seed(page, story());
  await openApp(page, appUrl);
  await expect(chip(page)).toBeVisible();
  expect(await label(page)).toBe('In this browser only');
  await chip(page).click();
  const about = dialog(page, 'Where your scenario is kept');
  await expect(about).toContainText('This browser cannot write straight to a file of yours');
  await expect(about.locator('[data-a="save"]')).toHaveCount(0);
  await about.locator('[data-a="close"]').click();
  await page.locator('#scenario-menu-btn').click();
  await expect(page.locator('#scenario-menu [data-act="file-save"]')).toBeHidden();
  await expect(page.locator('#scenario-menu [data-act="file-open"]')).toBeHidden();
  const item = page.locator('#scenario-menu [data-act="export"]');
  await expect(item).toHaveText('Download a copy (export .json)');
  const [file] = await Promise.all([page.waitForEvent('download'), item.click()]);
  expect(file.suggestedFilename()).toBe('My Story.solarsystem.json');
  // the Import dialog does not point at a menu item that is not there
  await (await menuItem(page, 'import')).click();
  const imp = dialog(page, 'Import scenario');
  await expect(imp).toContainText('This browser cannot write to a file of yours. To keep one, click the scenario\'s name at the top, then Download a copy.');
  await expect(imp).not.toContainText('Save to a file');
  await imp.locator('[data-a="close"]').click();
  // the copies still work, and their dialog does not speak of a scenario file
  await rename(page, 'Still autosaved');
  await (await menuItem(page, 'copies')).click();
  const copies = dialog(page, 'Go back to an earlier copy');
  await expect(copies.locator('.story-copies li').first()).toContainText('“Still autosaved”');
  await expect(copies).not.toContainText('your scenario file is not affected');
  expect(problems).toEqual([]);
});

// ------------------------------------------------------------------ the look at the file once a minute

test('once a minute, while the tab is in view, the tool looks at the file by itself; a tab that is not in view does not', async ({ page, appUrl }) => {
  // (the test does not wait a minute: it takes hold of what the page has asked to be run every 60 seconds, and runs it)
  await page.addInitScript(() => {
    const real = window.setInterval;
    window.setInterval = function (fn, ms, ...rest) { if (ms === 60000) (window.__everyMinute ??= []).push(fn); return real.call(window, fn, ms, ...rest); };
  });
  const disk = await withStoryFile(page, appUrl);
  expect(await page.evaluate(() => window.__everyMinute?.length), 'one thing is done every minute').toBe(1);
  const minute = () => page.evaluate(() => window.__everyMinute.forEach((fn) => fn()));
  // another computer changes the file; nobody touches this page. A page is not told of that: the label still says "saved"
  disk.change(FILE, elsewhere(disk.text(FILE), { name: 'Continued on the laptop' }));
  await page.waitForTimeout(1500);
  await expect(chip(page)).toHaveAttribute('data-state', 'saved');
  // the tab is behind another window: the minute passes, and the file is not looked at
  await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }));
  await minute();
  await page.waitForTimeout(800);
  await expect(chip(page)).toHaveAttribute('data-state', 'saved');
  // in view again: the next minute finds the change, says so, and has written nothing
  await page.evaluate(() => { delete document.visibilityState; });
  await minute();
  await expect(chip(page)).toHaveAttribute('data-state', 'question');
  await expect(line(page)).toContainText('My Story.solarsystem.json and the scenario in this browser differ. Nothing has been overwritten.');
  expect(onDisk(disk).name).toBe('Continued on the laptop');
  expect(await state(page, 'scenarioName')).toBe('My Story');
});

// ------------------------------------------------------------------ what the second review found in the interface

test('R3-16 after damaged browser text, his own scenario brought back from a copy is not called "another scenario", and the file carries on', async ({ page, appUrl }) => {
  const disk = await withStoryFile(page, appUrl);
  await rename(page, 'Three weeks of work');
  await expect.poll(() => onDisk(disk).name).toBe('Three weeks of work');
  const fileText = disk.text(FILE);
  await page.evaluate(() => localStorage.setItem('ssm.scenario.v1', localStorage.getItem('ssm.scenario.v1').slice(0, 300)));
  await comeBack(page, disk);
  await dialog(page, 'Your saved scenario could not be read').locator('[data-a="copies"]').click();
  const row = dialog(page, 'Go back to an earlier copy').locator('.story-copies li', { hasText: '“Three weeks of work”' }).first();
  await row.locator('[data-a="open"]').click();
  const sure = dialog(page, 'Go back to this copy?');
  await expect(sure).toContainText('My Story.solarsystem.json is kept first and then follows');
  await expect(sure).not.toContainText('another scenario');
  await sure.locator('[data-a="ok"]').click();
  await expect.poll(() => state(page, 'scenarioName')).toBe('Three weeks of work');
  expect(await label(page)).toBe('Keep saving to My Story');
  await chip(page).click();
  await expect(chip(page)).toHaveAttribute('data-state', 'saved'); // no question: it is the scenario the file holds
  await expect(page.locator('dialog.modal')).toHaveCount(0);
  expect(disk.text(FILE)).toBe(fileText);
});

test('R3-17 a remembered file that belongs to another scenario than the one on screen is not offered as "Keep saving to …"', async ({ page, appUrl }) => {
  const disk = await withStoryFile(page, appUrl);
  const fileText = disk.text(FILE);
  // another scenario, with a tag of its own, is what this browser holds on the next visit
  await page.evaluate((text) => localStorage.setItem('ssm.scenario.v1', text), JSON.stringify(story({ name: 'Another book', story: { id: 'another-book-1', rev: 4 } })));
  await comeBack(page, disk);
  expect(await state(page, 'scenarioName')).toBe('Another book');
  expect(await label(page)).toBe('Open My Story…');
  await rename(page, 'Another book, chapter two');
  await chip(page).click();
  await expect(chip(page)).toHaveAttribute('data-state', 'question');
  await chip(page).click();
  const q = dialog(page, 'The scenario file holds another scenario');
  await expect(q).toContainText('A different scenario is never written into your scenario file');
  await expect(q.locator('[data-a="browser"]')).toHaveCount(0);
  expect(await q.locator('.modal-foot .btn.primary').count(), 'nothing is highlighted').toBe(0);
  expect(disk.text(FILE)).toBe(fileText);
});

for (const [w, h] of [[1100, 600], [1280, 720]]) {
  test(`R4-5 R4-6 at ${w} x ${h}, with a long scenario name, a long file name and an object open: the line's buttons can be reached and its reason is never cut`, async ({ page, appUrl }) => {
    await page.setViewportSize({ width: w, height: h });
    const LONG = '/docs/The Long Dark Between the Worlds, book two, second draft, as sent to the editor in May.solarsystem.json';
    const disk = await installPretendDisk(page);
    await seed(page, story({ name: 'The Long Dark Between the Worlds, book two (draft)' }));
    await openApp(page, appUrl);
    await saveToFile(page, disk, LONG);
    await expect(chip(page)).toHaveAttribute('data-state', 'saved');
    await page.evaluate(() => window.__ssm.store.set({ selection: 'st' })); // (the object's panel is open on the right)
    await expect(page.locator('#inspector')).toBeVisible();
    /** each button of the line lies inside the window, and a click at its middle reaches it */
    const reachable = () => page.evaluate(() => [...document.querySelectorAll('#story-line button')].map((b) => {
      const r = b.getBoundingClientRect();
      return r.width > 2 && r.left >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight && b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    }));
    /** the words up to the file's name (what is wrong) are not cut off */
    const reasonWhole = () => page.evaluate(() => {
      const el = document.querySelector('#story-line .story-line-text'), text = el.textContent, end = text.indexOf(' (') > 0 ? text.indexOf(' (') : text.length;
      const r = document.createRange(); r.setStart(el.firstChild, 0); r.setEnd(el.firstChild, end);
      return r.getBoundingClientRect().right <= el.getBoundingClientRect().right + 0.5;
    });
    for (const [fail, words] of [['InvalidStateError', 'Not saved: another program has it open'], ['NoModificationAllowedError', 'Not saved: the file is read-only']]) {
      disk.failWrite = fail;
      await page.evaluate((n) => window.__ssm.store.set({ scenarioName: n }), `The Long Dark Between the Worlds, book two (${fail})`);
      await expect(line(page)).toContainText(words);
      expect(await reachable(), `${fail}: both buttons of the line can be clicked`).toEqual([true, true]);
      expect(await reasonWhole(), `${fail}: the reason is not cut`).toBe(true);
      expect(await coveredControls(page), `${fail}: the line covers nothing`).toEqual([]);
    }
    // the words of the label are whole too
    expect(await page.evaluate(() => { const st = document.querySelector('.story-chip-state'); return st.scrollWidth <= st.clientWidth + 1; })).toBe(true);
  });
}

test('R4-7 the question about two versions says what the file holds that this version of the tool cannot show, in plain words', async ({ page, appUrl }) => {
  const disk = await withStoryFile(page, appUrl);
  await comeBack(page, disk);
  disk.change(FILE, elsewhere(disk.text(FILE), { name: 'Edited on the laptop', objects: [station('st', 'Gateway'), { ...station('x', 'PRECIOUS SHIP'), motion: { kind: 'warp' } }] }));
  await chip(page).click();
  await expect(chip(page)).toHaveAttribute('data-state', 'question');
  await chip(page).click();
  const q = dialog(page, 'Two versions of your scenario');
  await expect(q).toContainText('One thing in the file is not shown by this version of the tool, and stays in it if you use the file');
  await expect(q).toContainText('“PRECIOUS SHIP” moves in a way this version of the tool does not know');
  await expect(q).not.toContainText('objects[');
  await expect(q).not.toContainText('unknown motion kind');
});

// (How often the test browser handed a reloaded page an empty storage in this run: the test's world, see steadyReload.)
test.afterAll(() => { if (lostStorage.count) console.log(`[story-file] the test browser lost its localStorage over a reload ${lostStorage.count} time(s) in this run; it was put back each time before the tool started`); });
