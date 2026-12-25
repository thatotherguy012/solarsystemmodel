// The one fix list after the review of the layout and the timeline (docs/BUILD-LOG.md, "The review of the layout"):
// each test here is named by its number in that list, and fails on the build that was reviewed (53e03a1).
import { test, expect, openApp, reloadApp, state, objectByName, objectRow, openList, openTimeline, renameScenario, selectObject, toast } from './helpers.js';
import { civilToJd } from '../../src/astro/time.js';

test.use({ listOpen: false });
const YEAR = 365.25;
const win = (app) => app.evaluate(() => ({ ...window.__ssm.app.timeline.window }));
/** where the clock stands in the timeline: 0 at its left end, 1 at its right */
const clockAt = async (app) => { const w = await win(app); return ((await state(app, 'jd')) - w.start) / w.span; };
const stripBox = (app) => app.locator('.tl-strip').boundingBox();
const nowJd = () => civilToJd(2187, 3, 14, 6, 42);
/** Put these events into the story, beside the example's trips. */
const setEvents = (app, list) => app.evaluate((ev) => { window.__ssm.store.set({ events: ev.map((e, i) => ({ id: `e${i}`, notes: '', color: '#ffcc66', ...e })).sort((a, b) => a.jd - b.jd) }); }, list);

test('1: whenever the clock jumps, the timeline shows it at once, also just after the timeline was moved by hand', async ({ app }) => {
  const s = await stripBox(app), text = app.locator('#timebar [data-f="text"]');
  const typed = async (d) => { await text.click(); await app.keyboard.type(d); await app.keyboard.press('Enter'); };
  /** the clock's handle is on the strip, and the strip's dates hold the clock's date */
  const shown = async (what) => { expect(await clockAt(app), what).toBeGreaterThanOrEqual(0); expect(await clockAt(app), what).toBeLessThanOrEqual(1); await expect(app.locator('.tl-cursor'), what).toBeVisible(); };
  await app.mouse.move(s.x + 300, s.y + 26);
  await app.mouse.wheel(0, -200);
  await typed('2187-03-14 06:42');
  await shown('a typed date, just after the wheel');
  await app.mouse.move(s.x + 300, s.y + 30); await app.mouse.down(); await app.mouse.move(s.x + 500, s.y + 30, { steps: 3 }); await app.mouse.up();
  await app.keyboard.press('n');
  await shown('N, just after a drag');
  await app.mouse.move(s.x + 300, s.y + 26);
  await app.mouse.wheel(0, 200);
  await app.evaluate((jd) => window.__ssm.store.set({ jd }), nowJd()); // (as a Jump button in a dialog does)
  await shown('a jump from elsewhere, just after the wheel');
  // a drag that is still going on holds the timeline; when it ends, the clock is shown
  await app.mouse.move(s.x + 300, s.y + 30); await app.mouse.down(); await app.mouse.move(s.x + 420, s.y + 30, { steps: 3 });
  const held = (await win(app)).start;
  await app.evaluate(() => window.__ssm.store.set({ jd: 2461399.5 }));
  expect((await win(app)).start).toBeCloseTo(held, 6);
  await app.mouse.up();
  await shown('after the drag');
});

const CENTURIES = [civilToJd(1611, 1, 7), civilToJd(2300, 6, 1)];
/** The example with a story round it that is centuries long, the clock among a few near events. */
const longStory = async (app) => {
  const T = await state(app, 'jd');
  await setEvents(app, [{ jd: CENTURIES[0], title: 'Prologue' }, { jd: T + 30, title: 'Sailing' }, { jd: T + 60, title: 'Landing' }, { jd: T + 200, title: 'War' }, { jd: CENTURIES[1], title: 'Epilogue' }]);
};

test('2a: a span button shows that much time, a little of it behind the clock and the rest still to come', async ({ app }) => {
  await openTimeline(app);
  for (const span of ['7', '365.25', '3652.5']) {
    await app.locator(`[data-span="${span}"]`).click();
    expect((await win(app)).span).toBeCloseTo(Number(span), 3);
    expect(await clockAt(app)).toBeGreaterThan(0.1); expect(await clockAt(app)).toBeLessThan(0.3);
  }
});

test('2b: a scenario opens near its clock, also when the whole of it was the last thing looked at', async ({ app }) => {
  await longStory(app);
  await openTimeline(app);
  await app.locator('[data-a="fit"]').click();
  await app.waitForTimeout(700); // (until it is autosaved)
  await reloadApp(app);
  expect((await win(app)).span).toBeLessThan(3 * YEAR);
  expect(await clockAt(app)).toBeGreaterThanOrEqual(0); expect(await clockAt(app)).toBeLessThanOrEqual(1);
});

test('2c: "Whole scenario" shows all of it, however many centuries, and says how long it is; "Near the clock" goes back to the opening view', async ({ app }) => {
  await longStory(app);
  await reloadApp(app);
  const opening = await win(app);
  await openTimeline(app);
  await app.locator('[data-a="fit"]').click();
  let w = await win(app);
  expect(w.start).toBeLessThan(CENTURIES[0]); expect(w.start + w.span).toBeGreaterThan(CENTURIES[1]);
  await expect(app.locator('.tl-event, .tl-count').first()).toBeVisible();
  expect(await app.locator('.tl-more-n').allTextContents()).toEqual(['', '']);
  await expect(toast(app, /The whole scenario: 689\.\d years, from 1611-01-07 to 2300-06-01/)).toBeVisible();
  await app.locator('[data-a="near"]').click();
  w = await win(app);
  expect(w.span).toBeCloseTo(opening.span, 0); expect(w.start).toBeCloseTo(opening.start, 0);
});

test('3: with the timeline closed the bar says the speed when time runs or the speed is unusual, and that time runs backwards; the keys give a sign', async ({ app }) => {
  const bar = app.locator('#bottombar'), SEEN = { useInnerText: true }; // (only what can be seen: the closed bar still holds the menus)
  await expect(app.locator('.tl-top')).toBeHidden();
  await expect(bar).not.toContainText('day/s', SEEN);
  const height = (await bar.boundingBox()).height;
  await app.keyboard.press(']');
  await expect(bar).toContainText('1 week/s', SEEN);
  await expect(toast(app, 'Speed: 1 week/s')).toBeVisible();
  await app.keyboard.press('[');
  await expect(bar).not.toContainText('week/s', SEEN); // (one day a second goes without saying …)
  await app.keyboard.press(' ');
  await expect(bar).toContainText('1 day/s', SEEN); // (… but not while time runs)
  await app.keyboard.press(' ');
  for (let i = 0; i < 9; i++) await app.keyboard.press(']');
  await expect(toast(app, 'Speed: 10 yr/s (the fastest)')).toBeVisible();
  await expect(app.locator('.toast.show')).toHaveCount(1); // (nine presses, one line)
  await app.evaluate(() => window.__ssm.store.set({ rate: -86400, stepDays: 7 }));
  await expect(bar).toContainText('1 day/s, backwards', SEEN);
  await expect(bar).toContainText('step 7 d', SEEN);
  expect((await bar.boundingBox()).height, 'it costs no room').toBe(height);
  await openTimeline(app);
  await app.locator('[data-a="reverse"]').click();
  await expect(toast(app, 'Time runs forwards: 1 day/s')).toBeVisible();
  await expect(app.locator('.tb-state')).toHaveText('step 7 d');
});

test("4: from 960 pixels up, whatever sheets are open, every one of the ship's commands can be clicked", async ({ app }) => {
  test.setTimeout(120_000);
  await openList(app);
  await app.evaluate((id) => window.__ssm.app.pick(id), (await objectByName(app, 'Ardent')).id);
  const look = () => app.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(() => {
    const box = (q) => { const r = document.querySelector(q).getBoundingClientRect(); return { l: r.left, r: r.right }; };
    const dead = [...document.querySelectorAll('#command-bar button, #command-bar .cb-who')].filter((b) => { const r = b.getBoundingClientRect(); return [[r.left + 2, r.top + r.height / 2], [r.right - 2, r.top + r.height / 2], [r.left + r.width / 2, r.top + r.height / 2]].some(([x, y]) => !b.contains(document.elementFromPoint(x, y))); }).map((b) => b.textContent.trim());
    done({ bar: box('#command-bar'), list: box('#sidebar'), insp: box('#inspector'), dead, buttons: document.querySelectorAll('#command-bar button').length });
  })); }));
  for (const open of [false, true]) {
    await app.evaluate((on) => window.__ssm.app.timeline.setOpen(on), open);
    for (const detail of ['simple', 'full']) {
      await app.evaluate((d) => window.__ssm.store.set({ detail: d }), detail);
      for (const width of [960, 1040, 1100, 1200, 1280, 1536]) {
        await app.setViewportSize({ width, height: width < 1300 ? 600 : 730 });
        const at = await look(), where = `${width} wide, ${detail}, timeline ${open ? 'opened' : 'closed'}`;
        expect(at.dead, where).toEqual([]);
        expect(at.buttons, where).toBe(5);
        expect(at.bar.l, where).toBeGreaterThanOrEqual(at.list.r);
        expect(at.bar.r, where).toBeLessThanOrEqual(at.insp.l);
      }
    }
  }
  // and it works: at 960 wide, "Go to" starts choosing a destination, whose words are clear of the sheets too
  await app.setViewportSize({ width: 960, height: 600 });
  await app.locator('#command-bar [data-c="goto"]').click();
  expect((await state(app, 'command'))?.mode).toBe('goto');
  const at = await look();
  expect(at.bar.l).toBeGreaterThanOrEqual(at.list.r); expect(at.bar.r).toBeLessThanOrEqual(at.insp.l);
});

test("4: keeping the ship's commands clear gives no errors in the page when the sheets open and close", async ({ app }) => {
  await app.evaluate(() => { window.__errors = []; addEventListener('error', (e) => window.__errors.push(e.message)); });
  await app.evaluate((id) => window.__ssm.app.pick(id), (await objectByName(app, 'Ardent')).id);
  await openList(app);
  for (let i = 0; i < 4; i++) {
    await app.locator('#timeline [data-a="more"]').click();
    await app.evaluate(() => new Promise((r) => { setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(r)), 200); }));
  }
  expect(await app.evaluate(() => window.__errors)).toEqual([]);
});

test('5: after find, a name and Enter, the keys work on the object that was found', async ({ app }) => {
  await app.locator('#btn-find').click();
  await app.keyboard.type('Ardent');
  await app.keyboard.press('Enter');
  expect(await state(app, 'selection')).toBe((await objectByName(app, 'Ardent')).id);
  await app.keyboard.press('g');
  expect((await state(app, 'command'))?.mode).toBe('goto');
  expect(await state(app, 'search'), 'the key was not typed into the search box').toBe('Ardent');
  await app.keyboard.press('Escape');
  await app.keyboard.press('i');
  await expect(app.locator('#inspector-body')).toBeHidden();
});

test('6: a count opens its list also where the clock stands on it', async ({ app }) => {
  const T = await state(app, 'jd');
  await setEvents(app, [{ jd: T + 100, title: 'One' }, { jd: T + 101, title: 'Two' }, { jd: T + 102, title: 'Three' }]);
  const count = app.locator('.tl-count'), list = app.locator('.tl-list');
  await expect(count).toHaveText('3');
  for (const jd of [T + 99, T + 100, T + 101, T + 102, T + 103]) {
    await app.evaluate((d) => window.__ssm.store.set({ jd: d }), jd);
    for (const f of [0.15, 0.5, 0.85]) {
      // (read in one step: when the trips have been worked out, soon after opening, the timeline is drawn afresh)
      const b = await app.evaluate(() => { const r = document.querySelector('.tl-count').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
      await app.mouse.click(b.x + f * b.w, b.y + b.h / 2);
      await expect(list, `clock at ${jd - T}, ${f} of the way`).toBeVisible();
      await app.keyboard.press('Escape');
      await expect(list).toBeHidden();
    }
  }
  expect(await state(app, 'jd'), 'the clock was not moved').toBe(T + 103);
});

test('7 and 8: the Events window and the tooltip of "Full technical detail" describe the tool as it is', async ({ app }) => {
  expect(await app.locator('[data-full-detail]').getAttribute('title')).toContain('the Julian day under More at the bottom');
  await app.evaluate(() => window.__ssm.app.openEvents());
  await expect(app.locator('.ms-section')).toContainText('shown on the timeline as the ends of the trips and the small marks on them');
  await expect(app.locator('.ms-section')).not.toContainText('hollow ticks');
});

test('10: a long scenario name can be read in full: in the tooltip, at the head of the menu, and while renaming', async ({ app }) => {
  await app.setViewportSize({ width: 1536, height: 730 });
  const LONG = 'The Long Dark Between the Worlds, book two, second draft with the new ending';
  await renameScenario(app, LONG);
  expect(await app.locator('#scenario-name').getAttribute('title')).toContain(LONG);
  await app.locator('#scenario-name').click();
  await expect(app.locator('#scenario-menu .menu-label')).toHaveText(LONG);
  const head = await app.locator('#scenario-menu .menu-label').evaluate((e) => [e.scrollWidth, e.clientWidth]);
  expect(head[0]).toBeLessThanOrEqual(head[1]);
  await app.locator('#scenario-menu [data-act="rename"]').click();
  const input = await app.locator('.scenario-name-input').evaluate((e) => [e.scrollWidth, e.clientWidth]);
  expect(input[0], 'the box shows all of it').toBeLessThanOrEqual(input[1] + 1);
});

test('11: in "View from here" a click on a ship of the timeline says why it is not selected', async ({ app }) => {
  await selectObject(app, 'Olympus Base');
  await openTimeline(app);
  await app.locator('#inspector [data-act="view-here"]').click();
  await expect(app.locator('#be-there-panel')).toBeVisible();
  for (const what of ['.tl-row.lane .tl-name', '.tl-row.lane .tl-bar']) {
    await app.evaluate(() => document.getElementById('toasts').replaceChildren());
    await app.locator(what).last().click({ position: { x: 8, y: 6 } });
    await expect(toast(app, 'Leave “View from here” first')).toBeVisible();
  }
});

test('9 and 12: Help tells of the grey band, and messages send him to the menu by what he sees: the scenario\'s name', async ({ app }) => {
  await app.evaluate(() => window.__ssm.app.openHelp());
  await expect(app.locator('dialog .help')).toContainText("The scenario's name at the top → Go back to an earlier copy…");
  await expect(app.locator('dialog .help')).not.toContainText('Scenario ▾');
  await expect(app.locator('dialog .help')).toContainText('grey band'); // (9)
  await app.keyboard.press('Escape');
  await app.locator('#scenario-name').click();
  await app.locator('#scenario-menu [data-act="new"]').click();
  await expect(app.locator('dialog.modal')).toContainText("click the scenario's name at the top, then Go back to an earlier copy…");
});

test('13: a search that finds nothing says so, with one click to clear it, also when the list is opened again later', async ({ app }) => {
  await app.locator('#btn-find').click();
  await app.keyboard.type('zeppelin');
  const none = app.locator('#sidebar').getByText('Nothing matches “zeppelin”.');
  await expect(none).toBeVisible();
  await app.locator('#collapse-left').click();
  await app.locator('#expand-left').click();
  await expect(none).toBeVisible();
  await app.locator('#sidebar').getByRole('button', { name: 'Show everything again' }).click();
  await expect(none).toBeHidden();
  await expect(objectRow(app, 'Ardent')).toBeVisible();
  await expect(app.locator('#search')).toHaveValue('');
});

test("14: the words on hover stay clear of the ship's commands and of the selected ship", async ({ app }) => {
  await app.setViewportSize({ width: 1536, height: 730 });
  await app.evaluate((id) => window.__ssm.app.pick(id), (await objectByName(app, 'Ardent')).id);
  for (const open of [false, true]) {
    await app.evaluate((on) => window.__ssm.app.timeline.setOpen(on), open);
    await app.waitForTimeout(100);
    const s = await stripBox(app), bar = await app.locator('#command-bar').boundingBox(), tip = app.locator('.tl-tip');
    for (const [f, y] of [[0.1, 7], [0.5, 26], [0.6, 42], ...(open ? [[0.3, -30], [0.5, -52]] : [])]) {
      await app.mouse.move(s.x + f * s.width, s.y + y);
      await expect(tip).toBeVisible();
      const t = await tip.boundingBox();
      expect(t.y, `open ${open}, at ${f}, ${y}: below the commands`).toBeGreaterThanOrEqual(bar.y + bar.height);
    }
    await app.mouse.move(700, 200);
    await expect(tip).toBeHidden();
  }
});

test('15: an event just added and never edited is gone when he leaves it; one with something typed in it is kept', async ({ app }) => {
  const before = await state(app, 'events'), sizes = () => app.evaluate(() => window.__ssm.history.size());
  const add = async () => { await app.locator('#timeline [data-a="add"]').click(); await expect(app.locator('dialog tr.editing')).toBeVisible(); };
  await openTimeline(app);
  await add();
  await app.keyboard.press('Escape');
  await expect(app.locator('dialog')).toHaveCount(0);
  expect(await state(app, 'events')).toEqual(before);
  expect(await sizes(), 'and nothing of it is left to undo or redo').toEqual({ undo: 0, redo: 0 });
  // the same with Cancel, with Done, and in the list's own "Add event"
  await add();
  await app.locator('dialog tr.editing [data-a="cancel"]').click();
  await app.locator('dialog [data-a="add"]').click();
  await app.locator('dialog [data-a="close"]').click();
  expect(await state(app, 'events')).toEqual(before);
  // something typed is kept, as one step
  await add();
  await app.locator('dialog tr.editing [data-e="title"]').fill('Mutiny');
  await app.keyboard.press('Escape');
  await expect(app.locator('dialog')).toHaveCount(0);
  expect((await state(app, 'events')).map((e) => e.title)).toContain('Mutiny');
  expect(await sizes()).toEqual({ undo: 1, redo: 0 });
  // also when the date beside it cannot be read: what he wrote is not thrown away with it
  await add();
  await app.locator('dialog tr.editing [data-e="title"]').fill('Truce');
  await app.locator('dialog tr.editing [data-e="date"]').fill('some day');
  await app.keyboard.press('Escape');
  await expect(toast(app, 'Event “Truce” saved at')).toBeVisible();
  expect((await state(app, 'events')).map((e) => e.title)).toContain('Truce');
});

test('16: a click with Shift in the list adds a ship and marks no text', async ({ app }) => {
  await openList(app);
  await objectRow(app, 'Ardent').click();
  await objectRow(app, 'Far Horizon').click({ modifiers: ['Shift'] });
  expect((await state(app, 'multiSelection')).length).toBe(1);
  expect(await app.evaluate(() => String(getSelection()))).toBe('');
});

test('decided: on the closed strip a click always sets the clock, also on the line of a trip; in the opened lanes it selects the ship', async ({ app }) => {
  const hermes = await objectByName(app, 'Hermes'), jd = hermes.motion.stops[0].departJd + 100;
  const at = await app.evaluate((d) => { const l = document.querySelector('.tl-line[data-trip^="ex-hermes"]').getBoundingClientRect(), s = document.querySelector('.tl-strip').getBoundingClientRect(), w = window.__ssm.app.timeline.window; return { x: s.left + ((d - w.start) / w.span) * s.width, y: l.top + l.height / 2 }; }, jd);
  await app.mouse.click(at.x, at.y);
  expect(Math.abs((await state(app, 'jd')) - jd)).toBeLessThan(1);
  expect(await state(app, 'selection')).toBe(null);
  await openTimeline(app);
  await app.locator('.tl-row.lane', { hasText: 'Hermes' }).locator('.tl-bar').click({ position: { x: 20, y: 7 } });
  expect(await state(app, 'selection')).toBe(hermes.id);
  expect(Math.abs((await state(app, 'jd')) - jd), 'and does not move the clock').toBeLessThan(1);
});

test('decided: a click on an event while time runs stops time there, and Help says so', async ({ app }) => {
  const ev = (await state(app, 'events')).find((e) => e.title === 'Opposition watch');
  await app.locator('#timebar [data-a="play"]').click();
  await app.locator('.tl-event', { hasText: 'Opposition watch' }).click();
  expect(await state(app, 'playing')).toBe(false);
  expect(await state(app, 'jd')).toBeCloseTo(ev.jd, 6);
  await app.evaluate(() => window.__ssm.app.openHelp());
  await expect(app.locator('dialog .help')).toContainText('if time is running, it stops there');
});

test('18: the first message names what is on the button: a question mark', async ({ page, appUrl }) => {
  await openApp(page, appUrl);
  await expect(toast(page, 'the question mark at the top right is Help')).toBeVisible();
});
