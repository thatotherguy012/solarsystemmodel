// The main flows of the tool, run against the dev server and against the single file opened from disk:
// open, search, select, focus, play time, add a ship, send it to Mars, undo, export, import,
// situation report, light-lag view. (Brief §4, task 0.1.)
import { readFileSync, writeFileSync } from 'node:fs';
import { test, expect, state, objectByName, toast } from './helpers.js';
import { civilToJd } from '../../src/astro/time.js';

test('opens with the example scenario and draws the scene', async ({ app }) => {
  await expect(app.locator('#scenario-name')).toHaveText('Example scenario');
  await expect(app.locator('canvas.gl-canvas')).toBeVisible();
  // sidebar lists the natural bodies and the eight example objects
  await expect(app.locator('#object-list .row[data-id="jupiter"]')).toBeVisible();
  expect(await app.locator('#object-list .row.custom').count()).toBe(8);
  expect((await state(app, 'objects')).length).toBe(8);
  // the renderer produced screen items for the planets
  const planets = await app.evaluate(() => window.__ssm.app.view.items.filter((i) => ['earth', 'mars', 'jupiter'].includes(i.id)).length);
  expect(planets).toBe(3);
  // the canvas is not blank: some pixel differs from the background
  const lit = await app.evaluate(() => {
    const c = document.querySelector('canvas.gl-canvas');
    const probe = document.createElement('canvas');
    probe.width = 200; probe.height = 120;
    const g = probe.getContext('2d');
    return new Promise((res) => requestAnimationFrame(() => {
      g.drawImage(c, 0, 0, probe.width, probe.height);
      const d = g.getImageData(0, 0, probe.width, probe.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 90) n++;
      res(n);
    }));
  });
  expect(lit).toBeGreaterThan(5);
});

test('search, select and focus', async ({ app }) => {
  await app.fill('#search', 'Jupit');
  await app.press('#search', 'Enter');
  expect(await state(app, 'selection')).toBe('jupiter');
  expect(await state(app, 'focus')).toBe('jupiter');
  await expect(app.locator('#follow-pill [data-f="name"]')).toHaveText('Jupiter');
  await expect(app.locator('#inspector-body')).toContainText('Jupiter');
  // clicking a row in the object list selects and follows it
  await app.fill('#search', '');
  await app.locator('#object-list .row[data-id="mars"]').click();
  expect(await state(app, 'selection')).toBe('mars');
  await expect(app.locator('#follow-pill [data-f="name"]')).toHaveText('Mars');
  // Esc clears the selection but keeps following
  await app.locator('#canvas-host').hover();
  await app.keyboard.press('Escape');
  expect(await state(app, 'selection')).toBe(null);
  expect(await state(app, 'focus')).toBe('mars');
});

test('time: play, pause, step and typed dates', async ({ app }) => {
  const jd0 = await state(app, 'jd');
  await app.locator('#timebar [data-a="play"]').click();
  await expect.poll(() => state(app, 'jd')).toBeGreaterThan(jd0 + 0.2);
  await app.locator('#timebar [data-a="play"]').click();
  expect(await state(app, 'playing')).toBe(false);
  const jd1 = await state(app, 'jd');
  await app.locator('#timebar [data-a="fwd"]').click();
  expect(await state(app, 'jd')).toBeCloseTo(jd1 + (await state(app, 'stepDays')), 9);
  await app.fill('#timebar [data-f="text"]', '2187-03-14 06:42');
  await app.press('#timebar [data-f="text"]', 'Enter');
  expect(await state(app, 'jd')).toBeCloseTo(civilToJd(2187, 3, 14, 6, 42), 6);
  await expect(app.locator('#timebar [data-f="date"]')).toContainText('2187-03-14 06:42');
});

test('add a ship, send it to Mars, undo', async ({ app }) => {
  await app.locator('#btn-add').click();
  const dialog = app.locator('dialog.modal');
  await dialog.locator('[data-k="name"]').fill('Test Courier');
  await dialog.locator('[data-a="save"]').click();
  await expect(toast(app, 'Created Test Courier')).toBeVisible();
  const made = await objectByName(app, 'Test Courier');
  expect(made.type).toBe('ship');
  expect(made.motion.kind).toBe('orbit');
  expect(made.motion.parent).toBe('earth');
  expect(await state(app, 'selection')).toBe(made.id);
  await expect(app.locator('#object-list .row.custom', { hasText: 'Test Courier' })).toBeVisible();

  // Go to (G), then pick Mars from the object list
  await app.locator('#canvas-host').hover();
  await app.keyboard.press('g');
  expect((await state(app, 'command'))?.mode).toBe('goto');
  await app.locator('#object-list .row[data-id="mars"]').click();
  await expect(app.locator('.toast.has-action')).toBeVisible();
  const sent = await objectByName(app, 'Test Courier');
  expect(sent.motion.kind).toBe('route');
  const last = sent.motion.stops[sent.motion.stops.length - 1];
  expect(last.ref).toBe('mars');
  const tripDays = last.arriveJd - (await state(app, 'jd'));
  expect(tripDays).toBeGreaterThan(1.5);
  expect(tripDays).toBeLessThan(12); // 0.3 g torch, Earth -> Mars

  // Undo restores the parking orbit
  await app.locator('.toast.has-action .toast-action').click();
  await expect(toast(app, 'Course change undone')).toBeVisible();
  const undone = await objectByName(app, 'Test Courier');
  expect(undone.motion).toEqual(made.motion);
});

test('export, then import the file again', async ({ app }, testInfo) => {
  await app.locator('#scenario-menu-btn').click();
  const [download] = await Promise.all([
    app.waitForEvent('download'),
    app.locator('#scenario-menu [data-act="export"]').click(),
  ]);
  expect(download.suggestedFilename()).toBe('Example scenario.solarsystem.json');
  const saved = testInfo.outputPath('export.json');
  await download.saveAs(saved);
  const doc = JSON.parse(readFileSync(saved, 'utf8'));
  expect(doc.version).toBe(1);
  expect(doc.objects.length).toBe(8);
  expect(doc.events.length).toBe(4);
  expect(doc.objects.find((o) => o.name === 'Olympus Base').motion.parent).toBe('mars');

  // rename, drop two objects, and import it back, replacing the current scenario
  const edited = { ...doc, name: 'Round trip', objects: doc.objects.slice(0, 6) };
  const editedPath = testInfo.outputPath('Round trip.solarsystem.json');
  writeFileSync(editedPath, JSON.stringify(edited));
  await app.locator('#scenario-menu-btn').click();
  await app.locator('#scenario-menu [data-act="import"]').click();
  const dialog = app.locator('dialog.modal', { hasText: 'Import scenario' });
  await dialog.locator('[data-f="file"]').setInputFiles(editedPath);
  await expect(dialog.locator('[data-f="preview"]')).toContainText('Round trip');
  await dialog.locator('[data-a="replace"]').click();
  await app.locator('dialog.modal', { hasText: 'Replace scenario' }).locator('[data-a="ok"]').click();
  await expect(toast(app, 'Loaded Round trip')).toBeVisible();
  await expect(app.locator('#scenario-name')).toHaveText('Round trip');
  expect((await state(app, 'objects')).length).toBe(6);
  // it was also autosaved, so a reload brings it back
  await app.reload();
  await app.waitForFunction(() => window.__ssm && window.__ssm.app.view.items.length > 0);
  await expect(app.locator('#scenario-name')).toHaveText('Round trip');
});

test('situation report', async ({ app }) => {
  await app.locator('#tools-menu-btn').click();
  await app.locator('#tools-menu [data-act="report"]').click();
  const dialog = app.locator('dialog.modal');
  const preview = dialog.locator('[data-f="preview"]');
  await expect(preview).toHaveValue(/Ardent/);
  const text = await preview.inputValue();
  for (const expected of ['Example scenario', 'Gateway Station', 'Olympus Base', 'On the surface of Mars', 'Signal', 'AU']) {
    expect(text, `report mentions "${expected}"`).toContain(expected);
  }
  await dialog.locator('[data-a="close"]').click();
  await expect(dialog).toHaveCount(0);
});

test('light-lag view', async ({ app }) => {
  await app.locator('#object-list .row[data-id="earth"]').click();
  const chip = app.locator('[data-ll="main"]');
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  // the other visible custom objects get a ghost with a "seen ... ago" label
  await expect.poll(() => app.locator('.ll-label', { hasText: 'seen' }).count()).toBeGreaterThan(0);
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
});
