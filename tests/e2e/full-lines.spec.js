// The full edition opens in the Scenic look: what is on the screen at first sight must not look broken.
import { test, expect, drawnLines } from './helpers.js';

test('the full edition opens with no lines at all, a note that says why, and a button that brings them back', async ({ app }) => {
  expect(await app.evaluate(() => window.__ssm.edition)).toBe('full');
  expect(await app.evaluate(() => window.__ssm.store.get().look)).toBe('scenic');
  await expect.poll(() => drawnLines(app)).toEqual({ orbit: 0, route: 0, ring: 0 });
  await expect(app.locator('#lines-strip')).toBeVisible();
  await app.locator('#lines-strip [data-f=show]').click();
  await expect(app.locator('#lines-strip')).toBeHidden();
  await expect.poll(async () => (await drawnLines(app)).orbit).toBeGreaterThan(8);
  expect((await drawnLines(app)).route).toBeGreaterThan(0);
});
