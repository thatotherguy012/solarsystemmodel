// The story file's label and its one line of trouble in the FULL edition (finding M6 of the hostile review): at the
// owner's window size, in both looks, nothing of it lies over a control of the top bar or of the view's toolbar, the
// line is one line high, and the label's words are whole. (The light edition has the same checks in story-file.spec.js;
// the real full edition, with its real maps, in tests/real/.)
import { test, expect, openApp, reloadApp } from './helpers.js';
import { installPretendDisk } from './fake-disk.js';

const FILE = '/docs/The Long Dark Between the Worlds, book two.solarsystem.json';

/** Controls of the top bar and of the view's toolbar that something of the story file lies over. */
const covered = (page) => page.evaluate(() => {
  const mine = (el) => !!el?.closest?.('#story-line, #story-file-slot');
  const out = [];
  for (const el of document.querySelectorAll('.overlay-top button, .overlay-top input, #topbar button, #topbar input')) {
    if (mine(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || el.closest('[hidden]') || getComputedStyle(el).visibility === 'hidden') continue;
    if (mine(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))) out.push(el.id || el.textContent.trim().slice(0, 30));
  }
  return out;
});
const label = async (page) => {
  await page.waitForFunction(() => document.getElementById('story-file-chip')?.dataset.ready === '1');
  return page.evaluate(() => [...document.querySelectorAll('#story-file-chip > span')].map((s) => s.textContent).filter(Boolean).join(' '));
};
/** the label's words lie wholly inside it, it lies inside the top bar, and the top bar does not overflow */
const whole = (page) => page.evaluate(() => {
  const bar = document.getElementById('topbar'), b = bar.getBoundingClientRect();
  const c = document.getElementById('story-file-chip').getBoundingClientRect(), s = document.querySelector('.story-chip-state').getBoundingClientRect();
  return s.right <= c.right + 0.5 && s.left >= c.left - 0.5 && c.bottom <= b.bottom && bar.scrollWidth <= bar.clientWidth;
});

test('M6 full edition, both looks: the waiting label and the line for a failed save cover no control', async ({ page, appUrl }) => {
  await page.setViewportSize({ width: 1536, height: 730 });
  const disk = await installPretendDisk(page);
  await openApp(page, appUrl);
  disk.nextSave = FILE;
  await page.locator('#scenario-menu-btn').click();
  await page.locator('#scenario-menu [data-act="file-save"]').click();
  await expect(page.locator('#story-file-chip')).toHaveAttribute('data-state', 'saved');

  // the next visit: the label is the button, in the top bar; nothing is laid over the view
  disk.newVisit();
  await reloadApp(page, 4000);
  expect(await label(page)).toMatch(/^Keep saving to The Long Da….*book two$/);
  for (const look of ['scenic', 'chart']) {
    await page.evaluate((l) => window.__ssm.store.set({ look: l }), look);
    await page.waitForTimeout(400);
    await expect(page.locator('#story-line')).toBeHidden();
    expect(await covered(page), `waiting, ${look}`).toEqual([]);
    expect(await whole(page), `the label is whole, ${look}`).toBe(true);
  }
  await page.locator('#story-file-chip').click();
  await expect(page.locator('#story-file-chip')).toHaveAttribute('data-state', 'saved');

  // a save that fails: one line, over no control, in either look
  disk.failWrite = 'InvalidStateError';
  await page.locator('#scenario-name').click();
  await page.locator('.scenario-name-input').fill('While it is locked');
  await page.locator('.scenario-name-input').press('Enter');
  await expect(page.locator('#story-line')).toBeVisible();
  expect(await label(page)).toMatch(/^The Long Da….*book two · NOT saved$/);
  for (const look of ['scenic', 'chart']) {
    await page.evaluate((l) => window.__ssm.store.set({ look: l }), look);
    await page.waitForTimeout(400);
    const box = await page.locator('#story-line').boundingBox();
    expect(box.height, `one line, ${look}`).toBeLessThanOrEqual(34);
    expect(await covered(page), `failed save, ${look}`).toEqual([]);
    expect(await whole(page), `the label is whole, ${look}`).toBe(true);
  }
  // put aside: the line goes, the label keeps saying it
  await page.locator('#story-line [data-f="aside"]').click();
  await expect(page.locator('#story-line')).toBeHidden();
  expect(await label(page)).toMatch(/^The Long Da….*book two · NOT saved$/);
});
