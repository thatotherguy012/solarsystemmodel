import fs from 'node:fs';
import { launch, open, HERE } from './drive.mjs';
// node shoot.mjs war,small [1,2,…]
const which = (process.argv[2] || 'war,small').split(','), only = process.argv[3]?.split(','), want = (n) => !only || only.includes(n);
const meas = `(${fs.readFileSync(`${HERE}/measure.js`, 'utf8').replace(/^\/\/.*\n/, '').trim().replace(/;$/, '')})()`;
const F = `${HERE}/shares.json`, shares = fs.existsSync(F) ? JSON.parse(fs.readFileSync(F)) : {};
const b = await launch(); let fails = 0;
for (const v of which) {
  const war = v === 'war'; let p = await open(b, { story: v });
  const ev = (f, a) => p.evaluate(f, a), ok = (n, x) => { if (!x) fails++; console.log(v, x ? 'ok  ' : 'FAIL', n); };
  const snap = async (n) => { await p.mouse.move(1240, 4); await p.evaluate(() => { document.activeElement?.closest?.('.fp') || document.activeElement?.blur?.(); document.querySelector('#toasts').replaceChildren(); }); await p.waitForTimeout(600); const s = await ev(meas); (shares[v] ??= {})[n] = s; await p.screenshot({ path: `${HERE}/shots/${v}-${n}.png` }); console.log(v, n, s, p.errors.join('|')); };
  const st = (k) => ev((k) => window.__ssm.store.get()[k], k), sheet = { click: () => p.locator('#topbar button', { hasText: 'Objects' }).click() };
  if (want('1')) await snap('1-first');
  if (want('4')) { const r = await p.locator('#bottombar').boundingBox(); await p.screenshot({ path: `${HERE}/shots/${v}-4-slim.png`, clip: { x: 0, y: r.y - 30, width: 1536, height: 730 - r.y + 30 } }); (shares[v] ??= {})['4-slim'] = await ev(meas);
    const j0 = await st('jd'); await p.keyboard.press('Shift+Period'); ok('key > goes to the next event', await st('jd') > j0); await p.keyboard.press('Shift+Comma'); await p.locator('.fx-step').last().click(); ok('button: next event', await st('jd') > j0); await ev((j) => window.__ssm.store.set({ jd: j }), j0);
    if (await p.locator('.fx-strip .cnt').count()) { await p.locator('.fx-strip .cnt').first().click(); ok('count opens a list', await p.locator('.fx-evpop button[data-jump]').count() > 1); await p.keyboard.press('Escape'); ok('Esc closes the list', !(await p.locator('.fx-evpop').isVisible())); }
    await p.locator('#timebar .date-text').fill('2027-01-03'); await p.keyboard.press('Enter'); ok('typed date', Math.abs(await st('jd') - j0 - 11) < 0.01); await ev((j) => window.__ssm.store.set({ jd: j }), j0); await p.waitForTimeout(400); }
  if (want('2')) {
    await sheet.click(); await p.waitForTimeout(300);
    if (war) { await p.locator('.fx-g .tg', { hasText: 'Navy' }).click(); await p.locator('.fx-row .tw[data-open="fl-second-fleet"]').click(); } else await p.locator('.fx-row .tw[data-open="ex-perimeter"]').click();
    ok('fleet opens to its ships', await p.locator('.fx-row.d2').count() === (war ? 14 : 3)); await snap('2-list');
    const eye = p.locator('.fx-g', { hasText: war ? 'Belt Union' : 'Traders' }).locator('.fx-eye'); await eye.click(); await p.waitForTimeout(400);
    ok('eye hides a whole faction', await ev(() => { const s = window.__ssm.store.get(), f = window.__fx.factions[2].id; const g = s.objects.filter((o) => s.hiddenIds.includes(o.id)); return g.length > 1 && new Set(g.map((o) => o.faction)).size === 1 && !!f; })); if (war) await p.screenshot({ path: `${HERE}/shots/${v}-x-hidden.png` }); await eye.click(); ok('and shows it again', (await st('hiddenIds')).length === 0);
    await p.locator('#search').fill(war ? 'kestrel' : 'lynx'); await p.waitForTimeout(300); ok('search finds a ship inside a folded fleet', await p.locator('.fx-row.d2').count() === 1); await p.locator('#search').press('Enter'); await p.waitForTimeout(700); ok('Enter selects it', /kestrel|lynx/.test(await st('selection'))); await p.locator('#search').press('Escape'); await p.keyboard.press('Escape'); await sheet.click();
  }
  if (want('3')) {
    await ev(() => window.__ssm.store.set({ selection: null, focus: 'sun', jd: window.__stories.T0 })); await p.locator('#tools-menu-btn').click(); await p.locator('#tools-menu button', { hasText: 'Factions' }).click(); await p.waitForTimeout(400); await snap('3a-factions');
    await p.locator('.fp-main[data-edit]').first().click(); await p.locator('.fp [data-k=name]').fill(war ? 'Terran Navy' : 'Home Navy'); await p.locator('.sw [data-c="#9b8cff"]').click(); await p.waitForTimeout(300);
    ok('new colour reaches the fleets and ships', await ev(() => window.__ssm.store.get().objects.filter((o) => o.faction === 'navy').every((o) => o.color === '#9b8cff')));
    await p.locator('[data-addopen]').click(); await p.locator('[data-pick]').first().check(); await p.locator('[data-pick]').nth(1).check(); await snap('3b-edit');
    const n0 = await ev(() => window.__ssm.store.get().objects.filter((o) => o.faction === 'navy').length); await p.locator('[data-putin]').click(); ok('puts the picked things in', await ev((n) => window.__ssm.store.get().objects.filter((o) => o.faction === 'navy').length > n, n0));
    await p.locator('.toast-action').last().click(); await p.waitForTimeout(300); ok('Undo takes them out', await ev((n) => window.__ssm.store.get().objects.filter((o) => o.faction === 'navy').length === n, n0));
    await p.locator('[data-ask]').click(); await p.waitForTimeout(300); await p.locator('.ask').scrollIntoViewIfNeeded(); await p.screenshot({ path: `${HERE}/shots/${v}-x-delete.png` }); const tot = (await st('objects')).length; await p.locator('[data-delete]').click(); await p.waitForTimeout(300);
    ok('deleting a faction keeps every object', (await st('objects')).length === tot && await ev(() => !window.__fx.facOf('navy'))); await p.locator('.toast-action').last().click(); await p.waitForTimeout(300); ok('Undo brings it back', await ev(() => !!window.__fx.facOf('navy')));
    await p.locator('[data-newf]').click(); await p.keyboard.type('Pirates'); ok('new faction', await ev(() => window.__fx.factions.at(-1).name === 'Pirates'));
    await p.context().close(); p = await open(b, { story: v });
  }
  if (want('5')) {
    await p.locator('.time-more').click(); await p.waitForTimeout(400); const box0 = await p.locator('.fx-strip').boundingBox();
    await p.locator(`.fx-lanes .l0 .gu .nm`, { hasText: 'Navy' }).click(); if (war) await p.locator('.fx-lanes [data-lane="fl-second-fleet"]').click();
    const y = box0.y + box0.height - 6, x = (j) => ev(([j, l, w]) => l + ((window.__stories.T0 + j - window.__fx.T.start) / window.__fx.T.span) * w, [j, box0.x, box0.width]);
    const [a, c] = war ? [18, 25.4] : [38, 100]; await p.mouse.move(await x(a), y); await p.mouse.down(); await p.mouse.move(await x((a + c) / 2), y, { steps: 4 }); await p.mouse.move(await x(c), y, { steps: 4 }); await p.mouse.up();
    ok('a dragged gap is read out', /\d+ d/.test(await p.locator('.fx-strip .gapband b').innerText())); await snap('5-timeline');
    const bar = p.locator('.fx-lanes .bar').first(); await bar.hover(); await p.waitForTimeout(200); ok('hover tells how far from the clock', /in \d|ago/.test(await p.locator('.fx-tip').innerText())); await p.screenshot({ path: `${HERE}/shots/${v}-x-hover.png` });
    await bar.click(); await p.waitForTimeout(600); ok('clicking a bar selects its ship or fleet', !!(await st('selection')) && await p.locator('.ln.hi').count() > 0); if (war) await p.screenshot({ path: `${HERE}/shots/${v}-x-everything.png` });
    await p.locator('.tl-presets [data-span="7"]').click(); ok('1 wk', await ev(() => window.__fx.T.span === 7)); await p.locator('.tl-presets [data-a=fit]').click();
    await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await p.context().close(); p = await open(b, { story: v });
  }
  if (want('6')) {
    await sheet.click(); await p.locator('.fx-filter > .btn').click(); await p.waitForTimeout(200); await p.screenshot({ path: `${HERE}/shots/${v}-x-filtermenu.png` }); await p.locator(`.fx-pop [data-kind=faction]`, { hasText: war ? 'Mars Republic' : 'Navy' }).click(); await p.locator('.time-more').click(); await p.waitForTimeout(300);
    if (war) await p.locator('.fx-g .tg').first().click(); await p.locator('.fx-lanes .l0 .gu .nm').first().click(); await snap('6-filter');
    ok('only that faction in the list and the timeline', await p.locator('.fx-g').count() === 1 && await p.locator('.fx-lanes .l0').count() === 1); await p.locator('.fx-pill').click(); await p.waitForTimeout(300); ok('one click clears it', await p.locator('.fx-g').count() > 1 && !(await p.locator('.fx-pill').isVisible())); await sheet.click(); await p.locator('.time-more').click(); await p.waitForTimeout(400);
  }
  if (want('7')) {
    if (war) { await p.locator('.pile[data-b=earth] button', { hasText: 'Navy' }).click(); await p.waitForTimeout(300); ok('folded name opens', await p.locator('.pc-o').count() > 3); }
    else { await ev(() => { window.__ssm.app.view.moveCamera({ id: 'jupiter', distance: 0.045 }); window.__ssm.store.set({ focus: 'jupiter' }); }); await p.waitForTimeout(1500); await ev(() => window.__ssm.app.view.moveCamera({ id: 'jupiter', distance: 0.045 })); await p.waitForTimeout(2500); }
    await snap('7-names'); if (war) { await p.locator('.pc-o', { hasText: 'First Fleet' }).click(); await p.waitForTimeout(3500); ok('and picks a fleet', await st('selection') === 'fl-first-fleet'); await p.screenshot({ path: `${HERE}/shots/${v}-x-parked.png` }); }
  }
  if (want('8')) {
    await ev((id) => window.__ssm.app.pick(id), war ? 'fl-second-fleet' : 'ex-perimeter'); await p.waitForTimeout(3500); if (war) { await ev(() => window.__ssm.app.view.moveCamera({ id: 'fl-second-fleet', distance: 0.9 })); await p.waitForTimeout(1500); } await snap('8-fleet');
    const n = await ev(() => { const s = window.__ssm.store.get(); return s.objects.filter((o) => o.fleet === s.selection).length; }); await p.locator('.sh [data-detach]').nth(1).click(); await p.waitForTimeout(500);
    ok('Detach a ship', await ev((n) => { const s = window.__ssm.store.get(); return s.objects.filter((o) => o.fleet === s.selection).length === n - 1; }, n)); await p.screenshot({ path: `${HERE}/shots/${v}-x-detached.png` }); await p.locator('.toast-action').last().click(); await p.waitForTimeout(300);
    await p.locator('.sh .nm').first().click(); await p.waitForTimeout(900); ok('a ship says which fleet it is in', await p.locator('.fx-insp [data-detach]').count() === 1); await p.screenshot({ path: `${HERE}/shots/${v}-x-ship.png` });
    const c = await ev(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); const a = r('#command-bar'), i = r('#inspector'), t = r('.fx-now'), f = r('#bottombar'); return (a.width === 0 || (a.right < i.left && a.bottom <= f.top)) && i.bottom <= f.top; }); ok('command bar, card and clock keep clear of each other', c);
  }
  await p.context().close();
  if (want('9')) { p = await open(b, { story: v, edition: 'light' }); await snap('9-chart'); await p.context().close(); }
}
await b.close(); fs.writeFileSync(F, JSON.stringify(shares, null, 1)); console.log(fails ? `${fails} FAILED` : 'all checks passed', 'DONE');
