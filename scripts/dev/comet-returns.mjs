// How far can JPL's present orbit of a comet be trusted away from today? Horizons keeps a separate orbit for each past
// return, fitted to the observations of that return. This compares the date of closest approach to the Sun in each of
// them with the one the app's table gives for the same instant (the table follows JPL's present orbit, run backwards
// and forwards).
// Run: node scripts/dev/comet-returns.mjs [<id> ...]     (asks Horizons; answers are cached)
import { readFileSync } from 'node:fs';
import { horizonsText } from '../lib/horizons.mjs';
import { smallBodyEllipse, insideTable } from '../../src/astro/smallbodies.js';
import { civilToJd, formatJd } from '../../src/astro/time.js';

const only = process.argv.slice(2);
const { bodies } = JSON.parse(readFileSync(new URL('../../src/data/smallbodies.json', import.meta.url), 'utf8'));
const orbits = JSON.parse(readFileSync(new URL('../../src/data/small-orbits.json', import.meta.url), 'utf8')).bodies;

/** The app's perihelion passage nearest to a date (JD). */
export function perihelionNear(model, jd) {
  let t = jd;
  for (let k = 0; k < 12; k++) {
    const el = smallBodyEllipse(model, t);
    const M = el.M > Math.PI ? el.M - 2 * Math.PI : el.M;
    const dt = -M / el.n;
    t += dt;
    if (Math.abs(dt) < 1e-5) break;
  }
  return t;
}

for (const b of bodies.filter((x) => x.category === 'comet' && (!only.length || only.includes(x.id)))) {
  const model = orbits[b.id], des = b.designation.match(/^(\d+P)/)?.[1];
  if (!model || !des) continue;
  const list = await horizonsText({ COMMAND: `DES=${des};NOFRAG`, OBJ_DATA: 'YES', MAKE_EPHEM: 'NO' }, { label: `list-${b.id}` });
  const recs = [...list.matchAll(/^\s+(9\d{7})\s+(\d{4})\s/gm)].map((m) => ({ rec: m[1], year: Number(m[2]) })).filter((r) => r.year >= 1899 && r.year < 2020);
  // a handful spread over the span is enough
  const pick = [...new Set([0, 0.2, 0.4, 0.6, 0.8, 1].map((f) => Math.round(f * (recs.length - 1))))].map((k) => recs[k]).filter(Boolean);
  const cells = [];
  for (const r of pick) {
    const head = await horizonsText({ COMMAND: `${r.rec};`, OBJ_DATA: 'YES', MAKE_EPHEM: 'NO' }, { label: `rec-${b.id}` });
    const tp = Number(head.match(/TP=\s*(24\d{5}\.\d+)/)?.[1]);
    const epoch = Number(head.match(/EPOCH=\s*(24\d{5}(?:\.\d+)?)/)?.[1]);
    if (!Number.isFinite(tp) || !Number.isFinite(epoch) || tp < civilToJd(1900, 1, 1) || !insideTable(model, epoch)) continue;
    // like with like: both dates are those of the ellipse at the old solution's own epoch
    const el = smallBodyEllipse(model, epoch), turn = (2 * Math.PI) / el.n;
    const raw = epoch - el.M / el.n, app = raw + turn * Math.round((tp - raw) / turn);
    cells.push(`${formatJd(tp, { time: false })}: ${(app - tp).toFixed(2)} d`);
  }
  const next = [2061.6, 2126.5, 2187.2].map((y) => perihelionNear(model, civilToJd(Math.floor(y), 1, 1) + (y % 1) * 365)).filter((t, k, a) => a.indexOf(t) === k);
  console.log(`${b.name.padEnd(24)} app minus observed return: ${cells.join(', ') || 'no older solutions'}\n${''.padEnd(24)} app's returns near 2061, 2126, 2187: ${next.map((t) => formatJd(t, { time: false })).join(', ')}`);
}
