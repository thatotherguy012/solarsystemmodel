// A build made with `--no-story-file` (scripts/build-edition.mjs) cannot reach a file of the user's at all. This test
// makes such a build (the light edition, into .test-build/no-story-file) and checks, in the built page opened from
// disk: no menu items, no label, no file function touched although this browser "remembers" a story file from an
// earlier build, nothing in Help or the dialogs that points at a file, and the story saved in the browser as ever,
// with its earlier copies. It runs once (in the group that opens the light edition from disk).
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, expect, openApp, reloadApp, renameScenario } from './helpers.js';
import { installPretendDisk } from './fake-disk.js';

const OUT = resolve('.test-build/no-story-file');
let built = '';

test.beforeAll(async ({}, testInfo) => {
  test.skip(testInfo.project.name !== 'file', 'one build is enough: checked where the light edition is opened from disk');
  test.setTimeout(240_000);
  built = execFileSync(process.execPath, ['scripts/build-edition.mjs', '--edition', 'light', '--out', OUT, '--quiet', '--no-story-file'], { encoding: 'utf8' });
});

test('a build without the story file: nothing on the page leads to a file, a remembered file is not touched, and the story is saved in the browser as ever', async ({ page }) => {
  expect(built, 'the build says plainly which kind it is').toMatch(/scenario file: OFF/);
  const problems = [];
  page.on('pageerror', (err) => problems.push(`uncaught: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') problems.push(`console.error: ${msg.text()}`); });

  // every call the page makes to a file function would be seen here; and this browser remembers a story file from an
  // earlier build, with the permission still given (the worst case: that build would write at once)
  const disk = await installPretendDisk(page);
  const calls = [];
  await page.exposeFunction('__spyOnDisk', (op) => { calls.push(op); });
  await page.addInitScript(() => {
    const fake = window.__ssmFileAccess;
    for (const k of Object.keys(fake)) { const f = fake[k]; fake[k] = (...a) => { window.__spyOnDisk(k); return f(...a); }; }
  });
  const FILE = '/docs/My Story.solarsystem.json';
  const onDiskBefore = JSON.stringify({ version: 1, name: 'As the earlier build left it', objects: [], events: [] }, null, 2);
  disk.files.set(FILE, { text: onDiskBefore, modified: disk.clock });
  disk.grants.add(FILE);
  const url = pathToFileURL(resolve(OUT, 'SolarSystem.html')).href;
  await page.goto(`${url}?test=1`);
  await page.evaluate(() => new Promise((done, fail) => {
    const rq = indexedDB.open('ssm-story', 1);
    rq.onupgradeneeded = () => { rq.result.createObjectStore('kv'); rq.result.createObjectStore('copies', { keyPath: 'id' }); };
    rq.onerror = () => fail(rq.error);
    rq.onsuccess = () => { const tx = rq.result.transaction('kv', 'readwrite'); tx.objectStore('kv').put({ pretend: true, kind: 'file', path: '/docs/My Story.solarsystem.json', name: 'My Story.solarsystem.json' }, 'file'); tx.oncomplete = () => { rq.result.close(); done(); }; };
  }));
  calls.length = 0;
  await openApp(page, url);
  expect(await page.evaluate(() => document.documentElement.dataset.storyFile)).toBe('off');

  // ---- no label, no "Keep saving to …", no menu items
  await expect(page.locator('#story-file-chip')).toHaveCount(0);
  await expect(page.locator('#story-file-slot')).toHaveCount(0);
  await expect(page.locator('#story-line')).toBeHidden();
  await page.locator('#scenario-menu-btn').click();
  const items = await page.locator('#scenario-menu [role=menuitem]').evaluateAll((els) => els.filter((e) => !e.hidden).map((e) => e.textContent.trim()));
  expect(items.join(' | ')).not.toMatch(/Save to a|scenario file|story file|Keep saving/i);
  expect(items).toContain('Go back to an earlier copy…');
  expect(items.some((t) => /^Download a copy/.test(t))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.getByText(/Keep saving to/)).toHaveCount(0);

  // ---- the story is saved in the browser as ever, and an earlier copy of it is kept
  await renameScenario(page, 'Chapter one, without a file');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('ssm.scenario.v1')).name)).toBe('Chapter one, without a file');
  await reloadApp(page);
  expect(await page.evaluate(() => window.__ssm.store.get().scenarioName)).toBe('Chapter one, without a file');
  await page.locator('#scenario-menu-btn').click();
  await page.locator('#scenario-menu [data-act="copies"]').click();
  const copies = page.locator('dialog.modal', { hasText: 'Go back to an earlier copy' });
  await expect(copies.locator('.story-copies li').first()).toBeVisible();
  expect(await copies.innerText()).not.toMatch(/Save to a file|scenario file|story file/i);
  await copies.locator('[data-a=close]').click();

  // ---- "New empty scenario" keeps the present story as a copy, and still touches no file and forgets none
  await page.locator('#scenario-menu-btn').click();
  await page.locator('#scenario-menu [data-act="new"]').click();
  const confirm = page.locator('dialog.modal', { hasText: 'New scenario' });
  expect(await confirm.innerText()).not.toMatch(/Save to a file|scenario file|story file|\.solarsystem\.json/i);
  await confirm.locator('[data-a=ok]').click();
  await expect.poll(() => page.evaluate(() => window.__ssm.store.get().objects.length)).toBe(0);

  // ---- Help and the Import dialog point at nothing this build cannot do
  await page.locator('#btn-help').click();
  const help = page.locator('dialog.modal', { hasText: 'Help' });
  const helpText = await help.innerText();
  expect(helpText).not.toMatch(/Save to a file|Open a (scenario|story) file|Keep saving to|your (scenario|story) file|Microsoft Edge and Google Chrome can|Firefox cannot/i);
  expect(helpText).toMatch(/Saving, and where your scenario is kept/);
  expect(helpText).toMatch(/Download a copy/);
  expect(helpText).toMatch(/Go back to an earlier copy/);
  await help.locator('.modal-x').click();
  await page.locator('#scenario-menu-btn').click();
  await page.locator('#scenario-menu [data-act="import"]').click();
  const imp = page.locator('dialog.modal', { hasText: 'Import scenario' });
  expect(await imp.innerText()).not.toMatch(/Save to a file|cannot write to a file/i);
  await imp.locator('[data-a=close]').click();

  // ---- no file function was called, the file is as it was, and what the earlier build remembered is still remembered
  expect(calls.filter((op) => !['supported', 'folders', 'name'].includes(op)), 'no file function was called').toEqual([]);
  expect(disk.asked, 'the browser was not asked for anything').toBe(0);
  expect(disk.text(FILE)).toBe(onDiskBefore);
  const still = await page.evaluate(() => new Promise((done) => { const rq = indexedDB.open('ssm-story', 1); rq.onsuccess = () => { const g = rq.result.transaction('kv').objectStore('kv').get('file'); g.onsuccess = () => done(g.result?.path ?? null); }; }));
  expect(still, 'the remembered file was not forgotten either').toBe(FILE);
  expect(problems, 'no console errors or uncaught exceptions').toEqual([]);
});
