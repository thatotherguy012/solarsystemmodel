// The layout: the picture fills the window, everything else floats over it (README, "The window").
// First sight, the two sheets, the Layers list, the scenario's name, what is in sight in each state and how much of the
// window is left for the picture. The timeline has its own file (timeline.spec.js).
import { test, expect, openApp, reloadApp, state, objectByName, openTimeline, layerSwitch, renameScenario, objectRow } from './helpers.js';

const OWNER = { width: 1536, height: 730 }; // his window: a 1920 x 1080 screen at 125 %
test.use({ listOpen: false });

/**
 * The share of the window (per cent) with nothing of the interface over the 3D view: the window less the union of the
 * boxes of everything that is drawn or takes a click (counted as in the mock-ups of this layout).
 */
const clearShare = (page) => page.evaluate(() => {
  const W = innerWidth, H = innerHeight, S = 2, gw = Math.floor(W / S), gh = Math.floor(H / S), grid = new Uint8Array(gw * gh);
  const alpha = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return 0; const p = m[1].split(/[ ,/]+/); return p.length > 3 ? +p[3] : 1; };
  const host = document.querySelector('#canvas-host');
  const walk = (e, clip) => {
    if (e === host) return;
    const cs = getComputedStyle(e);
    if (cs.display === 'none') return;
    let c = clip;
    const q = e.getBoundingClientRect();
    if (cs.display !== 'contents') {
      const r = { l: Math.max(q.left, clip.l), t: Math.max(q.top, clip.t), r: Math.min(q.right, clip.r), b: Math.min(q.bottom, clip.b) };
      const paints = e.id !== 'viewport' && e.id !== 'app' && (alpha(cs.backgroundColor) > 0 || /^(BUTTON|INPUT|SELECT|svg)$/i.test(e.tagName) || [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()));
      if (paints && cs.visibility !== 'hidden' && r.r > r.l && r.b > r.t) for (let y = Math.max(0, Math.floor(r.t / S)); y < Math.min(gh, Math.ceil(r.b / S)); y++) for (let x = Math.max(0, Math.floor(r.l / S)); x < Math.min(gw, Math.ceil(r.r / S)); x++) grid[y * gw + x] = 1;
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') c = r;
    }
    for (const k of e.children) walk(k, c);
  };
  walk(document.querySelector('#app'), { l: 0, t: 0, r: W, b: H });
  return 100 * (1 - grid.reduce((n, v) => n + v, 0) / grid.length);
});
/** Controls in sight that something else lies over: their middle does not answer to them. */
const covered = (page, sel) => page.evaluate((q) => [...document.querySelectorAll(q)].filter((b) => {
  const r = b.getBoundingClientRect();
  if (r.width < 2 || r.height < 2 || getComputedStyle(b).visibility === 'hidden') return false;
  const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return !(b === at || b.contains(at) || at?.contains(b));
}).map((b) => b.id || b.textContent.trim().slice(0, 30)), sel);
const box = (page, sel) => page.locator(sel).boundingBox();
const quiet = async (page) => { for (const sel of ['#lines-strip', '#tip-strip']) { const x = page.locator(`${sel} [data-f="dismiss"]`); if (await x.isVisible()) await x.click(); } };

test('first sight: the picture fills the window, the list is closed, no inspector, the clock and the timeline in sight', async ({ app }) => {
  await app.setViewportSize(OWNER);
  const view = await box(app, '#viewport');
  expect([view.x, view.y, view.width, view.height]).toEqual([0, 0, OWNER.width, OWNER.height]);
  await expect(app.locator('#sidebar')).toBeHidden();
  await expect(app.locator('#inspector')).toBeHidden();
  await expect(app.locator('#timebar [data-f="text"]')).toBeVisible();
  await expect(app.locator('.tl-strip')).toBeVisible();
  await expect(app.locator('.tl-top')).toBeHidden();
  await expect(app.locator('.tl-next')).toContainText('Next: Ardent → Mars, leaving in 10 days');
  // on the Sun, with the view on it, there is nothing to say about following
  await expect(app.locator('#follow-pill')).toBeHidden();
  expect(await covered(app, '#topbar button, #bottombar button, #bottombar input')).toEqual([]);
});

test('the share of the window left for the picture, at his window size, in both looks', async ({ app }) => {
  await app.setViewportSize(OWNER);
  await quiet(app);
  const ardent = (await objectByName(app, 'Ardent')).id;
  for (const look of ['scenic', 'chart']) {
    await app.locator(`#look-switch [data-look="${look}"]`).click();
    await quiet(app);
    expect(await clearShare(app), `nothing selected, ${look}`).toBeGreaterThanOrEqual(90);
    await app.evaluate((id) => window.__ssm.app.pick(id), ardent);
    await expect(app.locator('#inspector')).toBeVisible();
    await expect(app.locator('#command-bar')).toBeVisible();
    expect(await clearShare(app), `a ship selected, ${look}`).toBeGreaterThanOrEqual(75);
    await app.keyboard.press('Escape');
    await openTimeline(app);
    expect(await clearShare(app), `the timeline opened, ${look}`).toBeGreaterThanOrEqual(75);
    await app.locator('#timeline [data-a="more"]').click();
  }
});

test('the object list opens and closes with its button, its arrow and O; the magnifying glass opens it ready to type; the picture does not move', async ({ app }) => {
  const view = await box(app, '#viewport');
  const sun = () => app.evaluate(() => { const i = window.__ssm.app.view.items.find((x) => x.id === 'sun'); return [i.x, i.y].map(Math.round); });
  const before = await sun();
  const btn = app.locator('#expand-left'), list = app.locator('#sidebar');
  await btn.click();
  await expect(list).toBeVisible();
  await expect(btn).toHaveAttribute('aria-expanded', 'true');
  expect(await box(app, '#viewport')).toEqual(view);
  expect(await sun(), 'nothing in the picture has moved').toEqual(before);
  await btn.click();
  await expect(list).toBeHidden();
  await app.keyboard.press('o');
  await expect(list).toBeVisible();
  await app.locator('#collapse-left').click();
  await expect(list).toBeHidden();
  await app.locator('#btn-find').click();
  await expect(app.locator('#search')).toBeFocused();
  await app.keyboard.type('Jupit');
  await app.keyboard.press('Enter');
  expect(await state(app, 'selection')).toBe('jupiter');
  // the search box stands on top of the list it filters
  const s = await box(app, '#search'), l = await box(app, '#object-list');
  expect(s.y + s.height).toBeLessThanOrEqual(l.y + 1);
  await expect(app.locator('#object-list .row[data-id="mars"]')).toBeHidden();
  // open or closed, it is found as it was left
  await reloadApp(app);
  await expect(list).toBeVisible();
});

test('a row says where the object is; its pencil, bin and eye show on the row under the mouse and on the selected one', async ({ app }) => {
  await app.locator('#expand-left').click();
  const row = (name) => objectRow(app, name);
  await expect(row('Olympus Base').locator('.row-where')).toHaveText('Mars');
  await expect(row('Ardent').locator('.row-where')).toHaveText('Earth');
  const tools = (name) => row(name).locator('.row-tools').evaluate((e) => getComputedStyle(e).opacity);
  await app.mouse.move(700, 300);
  expect(await tools('Hermes')).toBe('0');
  await row('Hermes').hover();
  expect(await tools('Hermes')).toBe('1');
  await expect(row('Hermes').locator('.row-where')).toBeHidden();
  await row('Ardent').click();
  await app.mouse.move(700, 300);
  expect(await tools('Ardent')).toBe('1');
  expect(await tools('Hermes')).toBe('0');
  // under way it says where to
  const jd = (await objectByName(app, 'Ardent')).motion.stops[0].departJd + 1;
  await app.evaluate((d) => window.__ssm.store.set({ jd: d, selection: null }), jd);
  await expect(row('Ardent').locator('.row-where')).toHaveText('→ Mars');
  // hidden: the crossed-out eye stays in sight
  await row('Hermes').hover();
  await row('Hermes').locator('.eye').click();
  await app.mouse.move(700, 300);
  await expect(row('Hermes').locator('.eye')).toHaveAttribute('aria-pressed', 'true');
  expect(await tools('Hermes')).toBe('1');
});

test('the inspector comes with a selection and goes with it; put away, it stays a small tab until asked for', async ({ app }) => {
  await app.setViewportSize(OWNER);
  const insp = app.locator('#inspector');
  await app.evaluate(() => window.__ssm.app.pick('mars'));
  await expect(insp).toBeVisible();
  // facts first, then what can be done, the small print last and folded
  const y = async (sel) => (await box(app, `#inspector ${sel}`)).y;
  expect(await y('[data-f="simple"]')).toBeLessThan(await y('[data-act="focus"]'));
  expect(await y('[data-act="focus"]')).toBeLessThan(await y('[data-f="position"]'));
  await expect(app.locator('#inspector [data-act="focus"]')).toHaveText('Following');
  await app.locator('#look-switch [data-look="scenic"]').click();
  await expect(app.locator('#inspector [data-f="about-line"]')).toContainText('About this picture: partly illustrative');
  await expect(app.locator('#inspector [data-f="provenance"]')).toBeHidden();
  await app.locator('#inspector [data-f="about-line"]').click();
  await expect(app.locator('#inspector [data-f="provenance"]')).toContainText('Rotation: real');
  // it does not lie over the middle of the picture, where the selected thing is
  expect((await box(app, '#inspector')).x).toBeGreaterThan(OWNER.width / 2 + 200);
  await app.locator('#collapse-right').click();
  await expect(app.locator('#inspector-body')).toBeHidden();
  expect((await box(app, '#inspector')).width).toBeLessThan(40);
  await app.evaluate(() => window.__ssm.app.pick('venus'));
  await expect(app.locator('#inspector-body')).toBeHidden();
  await app.keyboard.press('i');
  await expect(app.locator('#inspector-body')).toContainText('Venus');
  await app.keyboard.press('Escape');
  await expect(insp).toBeHidden();
});

test("a ship's commands are on the bar over the picture, and only there; the bar covers neither the ship nor the inspector", async ({ app }) => {
  for (const size of [OWNER, { width: 1100, height: 600 }]) {
    await app.setViewportSize(size);
    await app.evaluate((id) => window.__ssm.app.pick(id), (await objectByName(app, 'Ardent')).id);
    await openTimeline(app);
    await expect(app.locator('#command-bar [data-c]')).toHaveCount(5);
    await expect(app.locator('#inspector')).not.toContainText('Cut engines');
    const bar = await box(app, '#command-bar'), insp = await box(app, '#inspector'), time = await box(app, '#bottombar');
    expect(bar.x + bar.width, 'clear of the inspector').toBeLessThanOrEqual(insp.x);
    expect(bar.y + bar.height, 'above the clock').toBeLessThanOrEqual(time.y);
    expect(insp.y + insp.height).toBeLessThanOrEqual(time.y);
    expect(bar.y, 'below the middle of the picture').toBeGreaterThan(size.height / 2 + 10);
    expect(await covered(app, '#topbar button, #command-bar button, #inspector .panel-head button')).toEqual([]);
    // (in a low window the panel scrolls: what is further down is reached that way)
    await app.locator('#inspector [data-act="measure"]').scrollIntoViewIfNeeded();
    expect(await covered(app, '#inspector [data-act="measure"]')).toEqual([]);
    await app.keyboard.press('Escape');
  }
});

test('every layer, the light-lag view and the marker size are in the Layers list, which stays open while they are switched', async ({ app }) => {
  await app.locator('#layers-menu-btn').click();
  for (const key of ['orbits', 'labels', 'moons', 'asteroids', 'comets', 'custom', 'belt']) {
    const b = await layerSwitch(app, key);
    await expect(b).toBeVisible();
    const was = (await state(app, 'toggles'))[key];
    await b.click();
    expect((await state(app, 'toggles'))[key], key).toBe(!was);
    await expect(b).toHaveAttribute('aria-pressed', String(!was));
    await b.click();
    expect((await state(app, 'toggles'))[key], key).toBe(was);
  }
  await app.locator('#marker-size').fill('9');
  expect(await state(app, 'markerPx')).toBe(9);
  await (await layerSwitch(app, 'main')).click();
  await expect(app.locator('#layers-menu [data-ll="caption"]')).toHaveText('select an observer');
  await expect(app.locator('#layers-menu-btn')).toHaveClass(/ll-on/);
  await app.keyboard.press('Escape');
  await expect(app.locator('#layers-menu')).toBeHidden();
  // the rest of what is drawn is in View, with the switch for full technical detail (also when nothing is selected)
  await app.locator('#view-menu-btn').click();
  for (const sel of ['[data-view="top"]', '[data-view="kuiper"]', '[data-toggle="grid"]', '[data-toggle="kirkwood"]', '[data-toggle="beltMean"]']) await expect(app.locator(`#view-menu ${sel}`)).toBeVisible();
  await expect(app.locator('.tb-jd')).toBeHidden();
  await app.locator('#view-menu [data-full-detail]').click();
  expect(await state(app, 'detail')).toBe('full');
  await openTimeline(app);
  await expect(app.locator('.tb-jd')).toContainText('JD 24');
});

test("the scenario's name opens its menu, and Rename… puts a box in its place", async ({ app }) => {
  await app.locator('#scenario-name').click();
  await expect(app.locator('#scenario-menu')).toBeVisible();
  for (const act of ['rename', 'copies', 'import', 'export', 'new', 'example']) await expect(app.locator(`#scenario-menu [data-act="${act}"]`)).toBeVisible();
  await app.keyboard.press('Escape');
  await expect(app.locator('#scenario-menu')).toBeHidden();
  await renameScenario(app, 'The Long Night');
  await expect(app.locator('#scenario-name')).toHaveText('The Long Night');
  expect(await state(app, 'scenarioName')).toBe('The Long Night');
});

test('a small window: one row on top, nothing over a control, and everything can be reached', async ({ app }) => {
  await app.setViewportSize({ width: 1100, height: 600 });
  await quiet(app);
  await app.evaluate(() => window.__ssm.app.pick('saturn'));
  await app.locator('#expand-left').click();
  const parts = ['#top-left', '#top-view', '#topbar .actions'];
  const boxes = []; for (const p of parts) boxes.push(await box(app, p));
  for (const b of boxes) { expect(b.height).toBeLessThan(40); expect(b.x).toBeGreaterThanOrEqual(0); expect(b.x + b.width).toBeLessThanOrEqual(1100); }
  expect(boxes[0].x + boxes[0].width).toBeLessThanOrEqual(boxes[1].x);
  expect(boxes[1].x + boxes[1].width).toBeLessThanOrEqual(boxes[2].x);
  expect(await covered(app, '#topbar button, #bottombar button, #bottombar input, #sidebar .panel-head button, #sidebar input')).toEqual([]);
  await openTimeline(app);
  expect(await covered(app, '#bottombar .tl-top button, #bottombar .tb-extra select, #bottombar .tb-extra button')).toEqual([]);
  const extra = await box(app, '.tb-extra'), top = await box(app, '.tl-top');
  expect(extra.x + extra.width, 'the two halves of the control row do not run into each other').toBeLessThanOrEqual(top.x);
});

test('a scenario saved with the old layout opens with the list closed and nothing lost', async ({ page, appUrl }) => {
  await openApp(page, appUrl);
  const doc = await page.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('ssm.scenario.v1'));
    delete d.view.sheets; d.view.sidebarCollapsed = false; d.view.inspectorCollapsed = true; d.view.selection = 'mars'; d.name = 'From before';
    return d;
  });
  await page.addInitScript((d) => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('ssm.scenario.v1', JSON.stringify(d)); } }, doc);
  await reloadApp(page);
  await expect(page.locator('#scenario-name')).toHaveText('From before');
  await expect(page.locator('#sidebar')).toBeHidden();
  await expect(page.locator('#inspector-body')).toContainText('Mars');
  expect(await state(page, 'objects')).toEqual(doc.objects);
  expect(await state(page, 'events')).toEqual(doc.events);
});
