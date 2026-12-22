// Protecting saved work when the moons are corrected (brief ground rule 4 and task 0.3):
// a scenario saved by v0.3.0 is copied untouched to `ssm.scenario.v1.before-scenic` before it is used, its trips
// that involve a moon are re-solved, and one plain message lists the changed arrivals.
import { test, expect, openApp, reloadApp, state, objectByName } from './helpers.js';
import { civilToJd } from '../../src/astro/time.js';

const T0 = civilToJd(2187, 3, 1);
const base = { type: 'ship', color: '#ff8800', notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true, drive: { kind: 'torch', accelG: 0.3 } };
const thrust = { profile: 'thrust', mode: 'rendezvous', accelG: 0.3 };
/** A document as v0.3.0 wrote it: no `ephemeris` field, and an arrival at Titan solved for the old Titan. */
const OLD_DOC = JSON.stringify({
  version: 1, name: 'My Story', savedAt: '2026-11-30T10:00:00.000Z',
  objects: [
    { ...base, id: 'k1', name: 'Kestrel', motion: { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [{ ref: 'earth', arriveJd: null, departJd: T0 }, { ref: 'titan', arriveJd: T0 + 11.4, departJd: null, leg: thrust }] } },
    { ...base, id: 'm1', name: 'Mule', motion: { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [{ ref: 'earth', arriveJd: null, departJd: T0 }, { ref: 'mars', arriveJd: T0 + 5.25, departJd: null, leg: thrust }] } },
    { ...base, id: 'b1', name: 'Europa Deep', type: 'base', drive: undefined, motion: { kind: 'colocated', parent: 'europa', label: 'Surface' } },
  ],
  events: [{ id: 'e1', jd: T0 + 11.4, title: 'Kestrel reaches Titan', notes: '', color: '#ffcc66' }],
  view: { jd: T0, focus: 'saturn', selection: null, markerPx: 4 },
});

/** Put the old document in browser storage before the app's own scripts run (once: reloads must not re-seed it). */
async function seedOldSave(page) {
  await page.addInitScript((doc) => {
    if (localStorage.getItem('__seeded')) return;
    localStorage.setItem('__seeded', '1');
    localStorage.setItem('ssm.scenario.v1', doc);
  }, OLD_DOC);
}

test('an old save is backed up, its moon trip re-solved, and the change announced once', async ({ page, appUrl }) => {
  const problems = [];
  page.on('pageerror', (err) => problems.push(err.message));
  page.on('console', (msg) => { if (msg.type() === 'error') problems.push(msg.text()); });
  await seedOldSave(page);
  await openApp(page, appUrl);

  // the untouched copy
  expect(await page.evaluate(() => localStorage.getItem('ssm.scenario.v1.before-scenic'))).toBe(OLD_DOC);

  // one plain message: Kestrel's arrival at Titan changed, Mule (Earth -> Mars) is not mentioned
  const dialog = page.locator('dialog.modal', { hasText: 'The moons have moved' });
  await expect(dialog).toBeVisible();
  const items = dialog.locator('li');
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText('Kestrel');
  await expect(items.first()).toContainText('Earth → Titan');
  await expect(items.first()).toContainText('was 2187-03-12');
  await expect(dialog).toContainText('ssm.scenario.v1.before-scenic');
  await expect(dialog).not.toContainText('Mule');
  await dialog.locator('[data-a="ok"]').click();

  // the stored arrival is the re-solved one; the Mars trip is exactly as saved
  const kestrel = await objectByName(page, 'Kestrel');
  const mule = await objectByName(page, 'Mule');
  expect(Math.abs(kestrel.motion.stops[1].arriveJd - (T0 + 11.4))).toBeGreaterThan(1e-4);
  expect(mule.motion.stops[1].arriveJd).toBe(T0 + 5.25);
  expect(await state(page, 'scenarioName')).toBe('My Story');
  expect((await state(page, 'events'))[0].jd).toBe(T0 + 11.4);

  // the working copy was saved with the marker, so a reload neither repeats the message nor touches the backup
  const stored = JSON.parse(await page.evaluate(() => localStorage.getItem('ssm.scenario.v1')));
  expect(stored.version).toBe(1);
  expect(stored.ephemeris).toBe(2);
  // (a page opened from disk hands its saved data to the browser a moment later; reloading sooner can read the old copy)
  await reloadApp(page, 4000);
  await expect(page.locator('dialog.modal')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('ssm.scenario.v1.before-scenic'))).toBe(OLD_DOC);
  expect((await objectByName(page, 'Kestrel')).motion.stops[1].arriveJd).toBe(kestrel.motion.stops[1].arriveJd);
  expect(problems).toEqual([]);
});

test('an existing backup is never overwritten', async ({ page, appUrl }) => {
  await page.addInitScript((doc) => {
    if (localStorage.getItem('__seeded')) return;
    localStorage.setItem('__seeded', '1');
    localStorage.setItem('ssm.scenario.v1.before-scenic', '{"keep":"me"}');
    localStorage.setItem('ssm.scenario.v1', doc);
  }, OLD_DOC);
  await openApp(page, appUrl);
  await expect(page.locator('dialog.modal', { hasText: 'The moons have moved' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('ssm.scenario.v1.before-scenic'))).toBe('{"keep":"me"}');
});
