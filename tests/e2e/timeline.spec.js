// The clock and the timeline at the bottom of the window (README, "Time" and "The timeline"): one date, trips as bars,
// events by name or as a count, previous and next, measuring a gap, ships and bars linked, lanes that can fold, and a
// scenario with 150 ships.
import { test, expect, reloadApp, state, objectByName, toast, openTimeline } from './helpers.js';
import { civilToJd } from '../../src/astro/time.js';

test.use({ listOpen: false });
const strip = (app) => app.locator('.tl-strip');
const lane = (app, name) => app.locator('.tl-row.lane', { hasText: name });
/** where a date stands on the strip, in page pixels */
const xOf = (app, jd) => app.evaluate((d) => { const w = window.__ssm.app.timeline.window, r = document.querySelector('.tl-strip').getBoundingClientRect(); return r.left + ((d - w.start) / w.span) * r.width; }, jd);
const ardent = async (app) => (await objectByName(app, 'Ardent')).motion.stops;

/** Replace what is on the timeline: `n` ships of which two in three are sent somewhere, and `events` events. */
const many = (app, n, events = 0) => app.evaluate(({ n, events }) => {
  const { store, history } = window.__ssm, T = Math.floor(store.get().jd) + 0.5;
  const worlds = ['earth', 'mars', 'ceres', 'vesta', 'jupiter', 'venus'], colors = ['#ff9447', '#f0607e', '#4fd18b', '#5cc8e8', '#e8c547'];
  const base = { notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true, type: 'ship', drive: { kind: 'torch', accelG: 0.02 } };
  const objects = Array.from({ length: n }, (_, i) => {
    const from = worlds[i % 6], to = worlds[(i + 1 + (i % 4)) % 6], a = T - 20 + (i * 37) % 90, b = a + 12 + (i * 13) % 25;
    const motion = i % 3 === 2 || from === to ? { kind: 'colocated', parent: from, label: 'In orbit (unspecified)' }
      : { kind: 'route', profile: 'brachistochrone', accelG: 0.02, stops: [{ ref: from, arriveJd: null, departJd: a }, { ref: to, arriveJd: b, departJd: null }] };
    return { ...base, id: `s${i}`, name: `Ship ${String(i).padStart(3, '0')}`, color: colors[i % 5], motion };
  });
  store.set({ objects, events: Array.from({ length: events }, (_, i) => ({ id: `e${i}`, jd: T - 15 + i * 2.3, title: `Event number ${i}`, notes: '', color: colors[i % 5] })), selection: null, focus: 'sun', timelineSpan: null });
  history.clear();
}, { n, events });

test('one date, shown once: a click into it, another date typed, Enter; Esc leaves it; the Julian day only in Full mode', async ({ app }) => {
  const text = app.locator('#timebar [data-f="text"]');
  const said = (await text.inputValue()).slice(0, 10);
  expect(await app.evaluate((d) => document.getElementById('bottombar').innerText.includes(d), said), 'written nowhere else in the bar').toBe(false);
  await text.click();
  // the click has selected all of it: typing replaces it
  await app.keyboard.type('2187-03-14 06:42');
  await app.keyboard.press('Enter');
  expect(await state(app, 'jd')).toBeCloseTo(civilToJd(2187, 3, 14, 6, 42), 6);
  await expect(text).toHaveValue('2187-03-14 06:42');
  await expect(text).not.toBeFocused();
  await text.click();
  await app.keyboard.type('nonsense');
  await expect(text).toHaveClass(/invalid/);
  await app.keyboard.press('Escape');
  await expect(text).toHaveValue('2187-03-14 06:42');
  await openTimeline(app);
  await expect(app.locator('.tb-extra')).toContainText('Speed');
  await expect(app.locator('.tb-extra')).not.toContainText('Rate');
  await expect(app.locator('.tb-jd')).toBeHidden();
  await app.evaluate(() => window.__ssm.app.pick('mars'));
  await app.locator('#detail-switch [data-detail="full"]').click();
  await expect(app.locator('.tb-jd')).toHaveText(/^JD 25\d{5}\.\d{5}$/);
});

test('More opens the rest above the row that was there, by a click and never by hover, without moving that row; Less closes it; it is remembered', async ({ app }) => {
  const at = async () => { const out = {}; for (const s of ['.tb-clock', '.tl-strip', '.tl-more']) out[s] = await app.locator(s).boundingBox(); return out; };
  const before = await at();
  await strip(app).hover();
  await app.locator('.tl-more').hover();
  await expect(app.locator('.tl-top')).toBeHidden();
  await app.locator('.tl-more').click();
  await expect(app.locator('.tl-top')).toBeVisible();
  await expect(app.locator('.tl-more')).toHaveText('Less');
  expect(await at()).toEqual(before);
  for (const a of ['fit', 'add', 'list', 'measure', 'marks']) await expect(app.locator(`.tl-top [data-a="${a}"]`)).toBeVisible();
  for (const f of ['step', 'rate']) await expect(app.locator(`.tb-extra [data-f="${f}"]`)).toBeVisible();
  await reloadApp(app);
  await expect(app.locator('.tl-top')).toBeVisible();
  await app.locator('.tl-more').click();
  await expect(app.locator('.tl-top')).toBeHidden();
});

test('a trip is one bar from its departure to its arrival, over its dates, in the colour of the ship; opened there is one lane for each ship', async ({ app }) => {
  // slim: thin lines, one row for each of the three ships
  await expect(app.locator('.tl-line')).toHaveCount(4); // (Ardent goes to Mars and on to Ceres)
  await openTimeline(app);
  await expect(app.locator('.tl-row.lane .tl-name')).toHaveText(['Ardent', 'Hermes', 'Far Horizon']);
  await expect(app.locator('.tl-row.group')).toHaveCount(0); // no factions: nothing to fold
  const hermes = await objectByName(app, 'Hermes'), s = hermes.motion.stops;
  const bar = lane(app, 'Hermes').locator('.tl-bar');
  await expect(bar).toHaveText('Earth → Mars');
  const b = await bar.evaluate((e) => { const r = e.getBoundingClientRect(); return [r.left, r.right]; });
  expect(Math.abs(b[0] - (await xOf(app, s[0].departJd)))).toBeLessThan(1.5);
  expect(Math.abs(b[1] - (await xOf(app, s[1].arriveJd)))).toBeLessThan(1.5);
  expect(await bar.evaluate((e) => e.style.getPropertyValue('--c'))).toBe(hermes.color);
  // the flip of the torch ship is a mark in its bar; "Marks" hides the small marks
  await expect(lane(app, 'Far Horizon').locator('.tl-ms[data-kind="flip"]')).toHaveCount(1);
  await app.locator('[data-a="marks"]').click();
  await expect(app.locator('.tl-ms')).toHaveCount(0);
  await app.locator('[data-a="marks"]').click();
  await expect(app.locator('.tl-ms').first()).toBeAttached();
});

test('selection and timeline are linked: a selected ship lights up its lane, a click on a bar or a name selects the ship', async ({ app }) => {
  await openTimeline(app);
  const hermes = (await objectByName(app, 'Hermes')).id, far = (await objectByName(app, 'Far Horizon')).id;
  await lane(app, 'Hermes').locator('.tl-bar').click({ position: { x: 20, y: 7 } });
  expect(await state(app, 'selection')).toBe(hermes);
  await expect(lane(app, 'Hermes')).toHaveClass(/\bhi\b/);
  await lane(app, 'Far Horizon').locator('.tl-name').click();
  expect(await state(app, 'selection')).toBe(far);
  await expect(app.locator('.tl-row.hi .tl-name')).toHaveText(['Far Horizon']);
  // the slim strip lights it up as well
  await app.locator('.tl-more').click();
  await expect(app.locator('.tl-line.sel')).toHaveCount(1);
  await app.keyboard.press('Escape');
  await expect(app.locator('.tl-line.sel')).toHaveCount(0);
});

test('events carry their names; crowded ones fold into a count that opens a list', async ({ app }) => {
  await expect(app.locator('.tl-event', { hasText: 'Hermes departs' })).toBeVisible();
  await expect(app.locator('.tl-event', { hasText: 'Opposition watch' })).toBeVisible();
  const count = app.locator('.tl-count');
  await expect(count).toHaveText('2');
  await count.click();
  const list = app.locator('.tl-list');
  await expect(list.locator('button')).toHaveCount(2);
  await expect(list).toContainText('Ardent departs Earth');
  await app.keyboard.press('Escape');
  await expect(list).toBeHidden();
  await count.click();
  await list.locator('button', { hasText: 'Ardent arrives Mars' }).click();
  await expect(list).toBeHidden();
  expect(await state(app, 'jd')).toBeCloseTo((await state(app, 'events'))[1].jd, 6);
  // a click on a name goes there too; hovering says how far it is from the clock
  await app.locator('.tl-event', { hasText: 'Hermes departs' }).hover();
  await expect(app.locator('.tl-tip')).toContainText(/Hermes departs.*in 1\d d/);
  await app.locator('.tl-event', { hasText: 'Hermes departs' }).click();
  expect(await state(app, 'jd')).toBeCloseTo((await state(app, 'events'))[2].jd, 6);
});

test('previous and next, as buttons and as keys, step through events, departures and arrivals and say what is there', async ({ app }) => {
  const stops = await ardent(app), ev = await state(app, 'events');
  const jd = () => state(app, 'jd');
  await app.locator('[data-a="next"]').click();
  expect(await jd()).toBeCloseTo(stops[0].departJd, 6);
  await expect(toast(app, 'Ardent departs Earth')).toBeVisible();
  await app.locator('[data-a="next"]').click();
  expect(await jd()).toBeCloseTo(stops[1].arriveJd, 6);
  // (Ardent leaves Mars for Ceres twenty days later; there is no event for that, but it is a departure)
  await app.keyboard.press('Shift+Period');
  await app.keyboard.press('Shift+Period');
  expect(await jd()).toBeCloseTo(Math.min(stops[1].departJd, ev[2].jd) === ev[2].jd ? stops[1].departJd : ev[2].jd, 6);
  await app.keyboard.press('Shift+Comma');
  expect(await jd()).toBeCloseTo(Math.min(stops[1].departJd, ev[2].jd), 6);
  await app.locator('[data-a="prev"]').click();
  expect(await jd()).toBeCloseTo(stops[1].arriveJd, 6);
  // the comma and the full stop alone are still the steps of the clock
  const before = await jd();
  await app.keyboard.press('.');
  expect(await jd()).toBeCloseTo(before + 1, 6);
  // beyond the last one it says so and stays
  await app.evaluate(() => window.__ssm.store.set({ jd: 2600000.5 }));
  await app.locator('[data-a="next"]').click();
  expect(await jd()).toBe(2600000.5);
  await expect(toast(app, 'Nothing later')).toBeVisible();
});

test('measuring a gap: a drag along the dates reads the time between two points and settles on events; Esc or a click clears it', async ({ app }) => {
  const s = await strip(app).boundingBox(), ev = await state(app, 'events'), jd = await state(app, 'jd');
  const a = await xOf(app, ev[2].jd), b = await xOf(app, ev[3].jd);
  await app.mouse.move(a + 3, s.y + s.height - 5);
  await app.mouse.down();
  await app.mouse.move((a + b) / 2, s.y + s.height - 5, { steps: 4 });
  await app.mouse.move(b - 3, s.y + s.height - 5, { steps: 4 });
  await expect(app.locator('.tl-next')).toContainText('Hermes departs');
  await expect(app.locator('.tl-next')).toContainText('Opposition watch');
  await app.mouse.up();
  await expect(app.locator('.tl-strip .tl-gap b')).toHaveText(`${Math.round(ev[3].jd - ev[2].jd)} d`);
  // 14: finished, it stays readable above the timeline, and is not a box that waits for the mouse to move
  await expect(app.locator('.tl-tip')).toBeHidden();
  await expect(app.locator('.tl-next')).toHaveText(/^370 d from Hermes departs to Opposition watch/);
  expect(await state(app, 'jd'), 'measuring does not move the clock').toBe(jd);
  await app.keyboard.press('Escape');
  await expect(app.locator('.tl-strip .tl-gap')).toBeHidden();
  await expect(app.locator('.tl-next')).toContainText('Next: Ardent');
  // with "Measure a gap" pressed, any drag measures, also one that starts among the lanes
  await openTimeline(app);
  await app.locator('[data-a="measure"]').click();
  const l = await lane(app, 'Hermes').locator('.tl-track').boundingBox();
  const w = await app.evaluate(() => window.__ssm.app.timeline.window);
  await app.mouse.move(l.x + 500, l.y + 10);
  await app.mouse.down();
  await app.mouse.move(l.x + 600, l.y + 10, { steps: 5 });
  await app.mouse.up();
  const gap = await app.evaluate(() => window.__ssm.app.timeline.gap);
  expect(Math.abs(gap.b - gap.a - (100 / l.width) * w.span), 'the 100 pixels of the drag, but for what an end settled on').toBeLessThan((12 / l.width) * w.span);
  await expect(app.locator('[data-a="measure"]')).toHaveAttribute('aria-pressed', 'false');
  await app.mouse.click(s.x + 300, s.y + 34);
  await expect(app.locator('.tl-strip .tl-gap')).toBeHidden();
});

test('the clock is dragged by its handle, a click sets it, a drag elsewhere moves through time, the wheel zooms', async ({ app }) => {
  const s = await strip(app).boundingBox();
  const win = () => app.evaluate(() => ({ ...window.__ssm.app.timeline.window }));
  await app.mouse.click(s.x + 0.6 * s.width, s.y + 28);
  const w = await win();
  expect(await state(app, 'jd')).toBeCloseTo(w.start + 0.6 * w.span, 0);
  await app.mouse.move(s.x + 0.6 * s.width, s.y + 24);
  await app.mouse.down();
  await app.mouse.move(s.x + 0.7 * s.width, s.y + 24, { steps: 5 });
  await app.mouse.up();
  expect(await state(app, 'jd')).toBeCloseTo(w.start + 0.7 * w.span, 0);
  expect(await win()).toEqual(w);
  const jd = await state(app, 'jd');
  await app.mouse.move(s.x + 0.4 * s.width, s.y + 30);
  await app.mouse.down();
  await app.mouse.move(s.x + 0.5 * s.width, s.y + 30, { steps: 5 });
  await app.mouse.up();
  await expect.poll(async () => (await win()).start).toBeCloseTo(w.start - 0.1 * w.span, 0);
  expect(await state(app, 'jd')).toBe(jd);
  await app.mouse.wheel(0, -400);
  await expect.poll(async () => (await win()).span).toBeLessThan(w.span * 0.7);
});

test('the line above says what is next, and a click on it selects the ship', async ({ app }) => {
  const next = app.locator('.tl-next'), stops = await ardent(app);
  await expect(next).toHaveText('Next: Ardent → Mars, leaving in 10 days');
  await app.evaluate((d) => window.__ssm.store.set({ jd: d }), stops[0].departJd + 1);
  await expect(next).toContainText(/Next arrival: Ardent at Mars in \d d( \d+ h)?/);
  await next.locator('button').first().click();
  expect(await state(app, 'selection')).toBe((await objectByName(app, 'Ardent')).id);
});

test('150 ships: only the lanes in sight are in the page, they scroll, stand over their dates, and redrawing stays quick', async ({ app }) => {
  await many(app, 150, 40);
  await openTimeline(app);
  await expect.poll(() => app.evaluate(() => window.__ssm.app.timeline.rows.length)).toBe(100);
  expect(await app.locator('.tl-row').count()).toBeLessThan(25);
  const s = await strip(app).boundingBox(), t = await app.locator('.tl-track').first().boundingBox();
  expect(Math.abs(s.x - t.x) + Math.abs(s.width - t.width), 'a bar stands over its dates, scroll bar or not').toBeLessThan(1);
  // the lane of a ship selected elsewhere is brought into sight
  await app.evaluate(() => window.__ssm.store.set({ selection: 's148' }));
  const mine = app.locator('.tl-row.hi');
  await expect(mine).toHaveText(/Ship 148/);
  const lanes = await app.locator('.tl-lanes').boundingBox(), m = await mine.boundingBox();
  expect(m.y).toBeGreaterThanOrEqual(lanes.y - 1);
  expect(m.y + m.height).toBeLessThanOrEqual(lanes.y + lanes.height + 1);
  // no name of an event runs into the next mark
  const clash = await app.evaluate(() => { const by = {}; for (const e of document.querySelectorAll('.tl-event, .tl-count')) { const r = e.getBoundingClientRect(); (by[Math.round(r.top / 4)] ??= []).push([r.left, r.right]); } return Object.values(by).flatMap((l) => l.sort((a, b) => a[0] - b[0]).filter((x, i) => i && x[0] < l[i - 1][1] - 2)).length; });
  expect(clash).toBe(0);
  const ms = await app.evaluate(() => {
    const el = document.querySelector('.tl-strip'), r = el.getBoundingClientRect(), T = window.__ssm.app.timeline, times = [];
    for (let i = 0; i < 12; i++) { const t0 = performance.now(); T.setGrouping(null); el.getBoundingClientRect(); times.push(performance.now() - t0); void r; }
    return times.sort((a, b) => a - b)[6];
  });
  expect(ms, 'working the lanes out afresh and drawing them (ms)').toBeLessThan(60);
  // slim: one band, brighter where more ships are under way
  await app.locator('.tl-more').click();
  await expect(app.locator('.tl-line-row.band i').first()).toBeAttached();
  await app.locator('.tl-next').getByText('Under way:').waitFor();
});

test('the lanes can be grouped and fold (what factions and fleets will use): folded, a group is one line with its impacts', async ({ app }) => {
  await many(app, 12);
  await openTimeline(app);
  await expect.poll(() => app.evaluate(() => window.__ssm.app.timeline.rows.length)).toBe(8);
  await app.evaluate(() => window.__ssm.app.timeline.setGrouping((objects) => [{ id: 'g1', name: 'First', color: '#ff9447', ids: objects.slice(0, 6).map((o) => o.id) }]));
  const group = app.locator('.tl-row.group');
  await expect(group).toHaveText(/First/);
  await expect(app.locator('.tl-row.lane')).toHaveCount(4); // (those that no group names)
  await group.locator('.tl-fold').click();
  await expect(app.locator('.tl-row.lane')).toHaveCount(8);
  await expect(group.locator('.tl-fold')).toHaveAttribute('aria-expanded', 'true');
  await group.locator('.tl-fold').click();
  await expect(app.locator('.tl-row.lane')).toHaveCount(4);
  await app.evaluate(() => window.__ssm.app.timeline.setGrouping(null));
  await expect(group).toHaveCount(0);
});
