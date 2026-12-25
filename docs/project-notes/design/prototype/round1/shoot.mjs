import fs from 'node:fs';
import { launch, open, UI } from './drive.mjs';
// node shoot.mjs [variants csv] [states csv]
const vs = (process.argv[2] || 'current,a,b,c').split(','), only = process.argv[3]?.split(',');
const meas = `(${fs.readFileSync(`${UI}/design/measure.js`, 'utf8').replace(/^\/\/.*\n/, '').trim().replace(/;$/, '')})()`;
const file = `${UI}/design/shares.json`;
const shares = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : {};
const want = (s) => !only || only.includes(s);
const pick = (p, name) => p.evaluate((n) => { const s = window.__ssm.store.get(); const o = s.objects.find((o) => o.name.toLowerCase() === n); window.__ssm.app.pick(o ? o.id : n); }, name);
const b = await launch();
for (const v of vs) {
  const variant = v === 'current' ? null : v;
  const snap = async (p, st) => { await p.waitForTimeout(400); const sh = await p.evaluate(meas); (shares[v] ??= {})[st] = sh; await p.screenshot({ path: `${UI}/design/shots/${v}-${st}.png` }); console.log(v, st, sh, p.errors.join('|')); };
  if (['1-first', '2-planet', '3-ship', '4-time'].some(want)) {
    const p = await open(b, { variant });
    if (want('1-first')) await snap(p, '1-first');
    if (want('2-planet')) { await pick(p, 'jupiter'); await p.waitForTimeout(2500); await p.evaluate(() => window.__ssm.app.view.moveCamera({ id: 'jupiter', distance: 215000 / 149597870.7 })); await p.waitForTimeout(5000); await snap(p, '2-planet'); }
    if (want('3-ship')) { await pick(p, 'ardent'); await p.waitForTimeout(5000); await snap(p, '3-ship'); }
    if (want('4-time')) {
      await p.evaluate(() => { window.__ssm.app.deselect(); window.__ssm.store.set({ focus: 'sun' }); window.__ssm.app.view.setView('inner'); });
      if (variant) await p.locator('.time-more').click();
      await p.locator('#timeline [data-span="30.4375"]').click();
      await p.locator('#timebar .date-text').fill('2027-01-03 12:00'); await p.keyboard.press('Enter');
      await p.waitForTimeout(3500);
      await p.locator('.tl-ms[data-kind=arrive]').first().hover();
      await snap(p, '4-time');
    }
    await p.context().close();
  }
  if (want('5-chart')) { const p = await open(b, { variant, edition: 'light' }); await snap(p, '5-chart'); await p.context().close(); }
  if (want('6-small')) { const p = await open(b, { variant, w: 1100, h: 600 }); await pick(p, 'ardent'); await p.waitForTimeout(4000); await snap(p, '6-small'); await p.context().close(); }
}
await b.close();
fs.writeFileSync(file, JSON.stringify(shares, null, 1));
