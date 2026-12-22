// Shared helpers for the end-to-end tests.
import { test as base, expect } from '@playwright/test';

/**
 * `app` fixture: opens the app (dev server or the file opened from disk, depending on the project) with
 * `?test=1`, which exposes `window.__ssm` in built files too, and fails the test on any console error or
 * uncaught exception.
 */
export const test = base.extend({
  appUrl: async ({}, use, testInfo) => { await use(testInfo.project.metadata.appUrl); },
  app: async ({ page, appUrl }, use) => {
    const problems = [];
    page.on('pageerror', (err) => problems.push(`uncaught: ${err.message}`));
    page.on('console', (msg) => { if (msg.type() === 'error') problems.push(`console.error: ${msg.text()}`); });
    await openApp(page, appUrl);
    await use(page);
    expect(problems, 'no console errors or uncaught exceptions').toEqual([]);
  },
});
export { expect };

/** Open the app and wait until the first frame has been drawn. */
export async function openApp(page, appUrl, query = 'test=1') {
  await page.goto(`${appUrl}?${query}`);
  await page.waitForFunction(() => window.__ssm && window.__ssm.app.view && window.__ssm.app.view.items.length > 0);
}

/**
 * Reload the page and wait for the app. Chrome commits localStorage to disk a moment after a write, and a page
 * opened from file:// may be reloaded into a new renderer process that reads the stale copy (seen once in five
 * runs), so give the write time to land first. A person cannot reload that fast.
 */
export async function reloadApp(page) {
  await page.waitForTimeout(1500);
  await page.reload();
  await page.waitForFunction(() => window.__ssm && window.__ssm.app.view && window.__ssm.app.view.items.length > 0);
}

/** Read a value from the app's store. */
export const state = (page, key) => page.evaluate((k) => window.__ssm.store.get()[k], key);

/** The custom object with this name (plain data), or null. */
export const objectByName = (page, name) => page.evaluate((n) => {
  const o = window.__ssm.store.get().objects.find((x) => x.name === n);
  return o ? JSON.parse(JSON.stringify(o)) : null;
}, name);

/** Wait for a toast containing `text`. */
export const toast = (page, text) => page.locator('.toast', { hasText: text }).first();
