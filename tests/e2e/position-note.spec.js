// The inspector's "Position:" line: how far a world's place can be trusted on the date the clock shows.
import { test, expect, openApp, openList } from './helpers.js';
import { civilToJd } from '../../src/astro/time.js';

const STORY = civilToJd(2187, 3, 14, 6, 42);
/** id, date, the words, and whether it is a warning */
const CASES = [
  ['jupiter', STORY, /^Position: within about 0\.\d+° \([\d,]+ km\) of NASA JPL on this date\.$/, false],
  ['europa', STORY, /^Position: within about 0\.\d+° \([\d,]+ km\) of NASA JPL on this date, seen from Jupiter\.$/, false],
  ['ceres', STORY, /^Position: within about 0\.01° \(75,000 km\) of NASA JPL on this date\.$/, false],
  ['encke', STORY, /^Position: this comet could be days early or late on this date\..*real return in 1901 by 5 days\.$/, true],
  ['apophis', STORY, /^Position: could be anywhere on its orbit on this date\./, true],
  ['mars', civilToJd(2350, 1, 1), /^Position: not checked against NASA JPL for this date \(checked from 1900 to 2300\)\.$/, true],
];

test('every world says how far its position can be trusted, in both looks and in Simple and Full', async ({ page, appUrl }) => {
  const problems = [];
  page.on('pageerror', (err) => problems.push(err.message));
  await openApp(page, appUrl);
  const line = page.locator('#inspector [data-f="position"]'), badge = page.locator('#inspector [data-f="badges"] .badge', { hasText: 'Position uncertain' });
  for (const look of ['scenic', 'chart']) {
    for (const detail of ['simple', 'full']) {
      for (const [id, jd, words, warns] of CASES) {
        await page.evaluate((s) => window.__ssm.store.set(s), { look, detail, selection: id, jd });
        await expect(line, `${id}, ${look}, ${detail}`).toHaveText(words);
        await expect(line).toBeVisible();
        await expect(badge).toHaveCount(warns ? 1 : 0);
        await expect(line.locator(warns ? '.prov-made' : '.prov-real')).toHaveCount(1);
      }
    }
  }
  // it stays in view whichever tab is open
  await page.evaluate((s) => window.__ssm.store.set(s), { selection: 'ceres', jd: STORY });
  for (const tab of ['distances', 'orbit', 'overview']) {
    await page.locator(`#inspector .tab[data-tab="${tab}"]`).click();
    await expect(line).toBeVisible();
    await expect(line).toHaveText(CASES[2][2]);
  }
  // the Sun and the writer's own things have no such line
  await page.evaluate(() => window.__ssm.store.set({ selection: 'sun' }));
  await expect(line).toHaveText('');
  await page.evaluate(() => { const { store } = window.__ssm; store.set({ selection: store.get().objects[0].id }); });
  await expect(line).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('the line follows the clock and the person: search, type a date, read', async ({ page, appUrl }) => {
  await openApp(page, appUrl);
  const line = page.locator('#inspector [data-f="position"]'), type = async (date) => { await page.fill('#timebar [data-f="text"]', date); await page.press('#timebar [data-f="text"]', 'Enter'); };
  await type('2187-03-14 06:42');
  await openList(page);
  await page.fill('#search', 'Ceres');
  await page.press('#search', 'Enter');
  await expect(line).toHaveText(CASES[2][2]);
  await type('2350-01-01 00:00');
  await expect(line).toHaveText(/^Position: not checked against NASA JPL for this date \(checked from 1900 to 2300\)\. The app keeps Ceres on its last known orbit\./);
  await type('2026-12-22 12:00');
  await expect(line).toHaveText(/^Position: within about 0\.01°/);
});
