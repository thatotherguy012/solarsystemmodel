// How far is each world from where NASA JPL has it, by date? Measures the app's own positions against JPL Horizons
// from 1900 to 2300 and writes src/data/accuracy.json, from which the inspector's "Position:" line is made
// (src/sim/accuracy.js). Run: node scripts/measure-accuracy.mjs     (asks Horizons; answers are cached)
//
// Planets, the Moon and the moons: the error is kept per ten years, as TIME: how many days early or late the world
// would have to be on its path to be that far off. On a stretched orbit (Nereid, Mercury) the same lag is a small
// angle far out and a large one close in, so the lag times the speed on the date shown is the honest figure for that
// date, where one figure per decade would be the worst moment of it. For every sample,
//     angle off  <=  turn[decade] x (the world's angular speed at that moment)
//     km off     <=  path[decade] x (its speed at that moment).
// Moons are measured round their planet, everything else round the Sun. The samples are not those of the moons' fit.
//
// Small bodies: they stay within their record's `fit.worstDeg` of JPL's orbit at every date (scripts/lib/
// small-body-fit.mjs), so here only JPL's own doubt about that orbit is kept:
//   sigma    JPL's stated 1-sigma uncertainty, as a lag in days, the largest of each two years (null: none stated);
//   returns  comets: the lag between JPL's present orbit and the one JPL fitted to each past return alone, for each
//            two years: [from (JD), days, year of the return]; the last row, without days, says where they end. This
//            shows what the stated figure leaves out: the comet's own jets. (Encke in 1901: 6 days, where the stated
//            uncertainty is under an hour.)
//   missed   comets: { year: days } between the two orbits at the closest point to the Sun of each of those returns;
//   arc      comets: the years of observations behind JPL's present orbit.
import { readFileSync, writeFileSync } from 'node:fs';
import { horizonsVectors, horizonsVectorsAt, horizonsText } from './lib/horizons.mjs';
import { pickStep } from './lib/moon-fit.mjs';
import { regularSamples, uncertaintyRows, solutionHeader, stepOf, SPAN } from './lib/small-body-samples.mjs';
import { buildCatalog } from '../src/data/catalog.js';
import { initEphemeris, getStateUncached, allBodies, getBody } from '../src/sim/ephemeris.js';
import { smallBodyEllipse } from '../src/astro/smallbodies.js';
import { TDB_MINUS_UTC_DAYS } from '../src/astro/rotation.js';
import { AU_KM, DEG } from '../src/astro/constants.js';
import { civilToJd, jdToCivil } from '../src/astro/time.js';

initEphemeris(buildCatalog());
const FROM = civilToJd(1900, 1, 1), TO = civilToJd(2300, 1, 1), BINS = 40, BIN = (TO - FROM) / BINS;
/** JPL's doubt can grow a hundredfold in ten years (after a close pass): kept in pieces of two years. */
const FINE = 5;
const binOf = (jd) => Math.max(0, Math.min(BINS - 1, Math.floor((jd - FROM) / BIN)));
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const angle = (a, b) => Math.atan2(len(cross(a, b)), a[0] * b[0] + a[1] * b[1] + a[2] * b[2]);
/** Round up to a few figures: a stored bound must not fall below what was measured. */
const up = (x, digits = 3) => { if (!(x > 0)) return 0; const p = 10 ** (Math.floor(Math.log10(x)) - digits + 1); return Number((Math.ceil(x / p - 1e-9) * p).toPrecision(digits)); };

// ---- planets, the Moon, the moons
/** Horizons code and step. The outer planets are the centres of their systems, as in the app's model. */
const PLANETS = { mercury: [199, '11 d'], venus: [299, '11 d'], earth: [399, '11 d'], mars: [499, '13 d'], jupiter: [5, '29 d'], saturn: [6, '29 d'], uranus: [7, '29 d'], neptune: [8, '29 d'] };
const CENTRES = { earth: 399, mars: 499, jupiter: 599, saturn: 699, uranus: 799, neptune: 899, pluto: 999 };
const moonsFile = JSON.parse(readFileSync(new URL('../src/data/moons.json', import.meta.url), 'utf8')).moons;

function measure(id, rows, around) {
  const turn = new Array(BINS).fill(0), path = new Array(BINS).fill(0);
  let worstDeg = 0, worstKm = 0;
  for (const s of rows) {
    const jd = s.jd - TDB_MINUS_UTC_DAYS, a = getStateUncached(id, jd), c = around ? getStateUncached(around, jd) : null;
    const r = a.r.map((x, i) => (x - (c ? c.r[i] : 0)) * AU_KM), v = a.v.map((x, i) => (x - (c ? c.v[i] : 0)) * AU_KM); // km, km/day
    const ang = angle(r, s.r), km = len(r.map((x, i) => x - s.r[i])), k = binOf(jd);
    turn[k] = Math.max(turn[k], ang / (len(cross(r, v)) / len(r) ** 2));
    path[k] = Math.max(path[k], km / len(v));
    worstDeg = Math.max(worstDeg, ang / DEG); worstKm = Math.max(worstKm, km);
  }
  return { worstDeg: up(worstDeg), worstKm: up(worstKm), turn: turn.map((x) => up(x)), path: path.map((x) => up(x)) };
}
const worlds = {};
for (const [id, [code, step]] of Object.entries(PLANETS)) worlds[id] = { years: [1900, 2300], ...measure(id, await horizonsVectors(code, 10, `JD${FROM}`, `JD${TO}`, step)) };
worlds.moon = { years: [1900, 2300], ...measure('moon', await horizonsVectors(301, 399, `JD${FROM}`, `JD${TO}`, '7633m'), 'earth') };
for (const m of moonsFile) {
  const [y0, y1] = m.fit.spanYears, { r, v } = (() => { const a = getStateUncached(m.id, FROM), p = getStateUncached(m.parent, FROM); return { r: a.r.map((x, i) => x - p.r[i]), v: a.v.map((x, i) => x - p.v[i]) }; })();
  const step = pickStep((y1 - y0) * 365.25, 20000, (2 * Math.PI * len(r) ** 2) / len(cross(r, v)));
  const res = measure(m.id, await horizonsVectors(m.horizonsId, CENTRES[m.parent], `${y0}-01-01`, `${y1}-01-01`, `${step}m`), m.parent);
  const last = binOf(civilToJd(y1, 1, 1) - 1) + 1; // decades Horizons does not reach are left out
  // (the worst of the fit's own samples counts too: a maximum depends a little on where the samples fall)
  worlds[m.id] = { years: [y0, y1], ...res, worstDeg: Math.max(res.worstDeg, up(m.fit.maxDeg)), turn: res.turn.slice(0, last), path: res.path.slice(0, last) };
}
// JPL's planets and Moon at the fifteen dates of the small bodies' fixture, none of them a sample above: the reference
// of scripts/validate-accuracy.mjs
const { jdTdb } = JSON.parse(readFileSync(new URL('../tests/fixtures/small-bodies-horizons.json', import.meta.url), 'utf8'));
const planets = {};
for (const [id, [code]] of Object.entries(PLANETS)) planets[id] = (await horizonsVectorsAt(code, 10, jdTdb)).map((s) => s.r.map((x) => Number(x.toFixed(1))));
planets.moon = (await horizonsVectorsAt(301, 399, jdTdb)).map((s) => s.r.map((x) => Number(x.toFixed(1))));
writeFileSync(new URL('../tests/fixtures/planets-horizons.json', import.meta.url), JSON.stringify({ source: 'JPL Horizons, km, ecliptic J2000: planets from the Sun (Jupiter to Neptune: the centre of the system), the Moon from the Earth', jdTdb, bodies: planets }, null, 1).replace(/\[\s+([^[\]]*?)\s+\]/g, (_, x) => `[${x.replace(/\s+/g, ' ')}]`) + '\n');
for (const [id, w] of Object.entries(worlds)) console.log(`${id.padEnd(10)} ${w.years.join('-')}  worst ${w.worstDeg}°  ${w.worstKm} km`);

// ---- small bodies: what JPL itself does not know
const { bodies } = JSON.parse(readFileSync(new URL('../src/data/smallbodies.json', import.meta.url), 'utf8'));
const doubt = {}, compared = [];
/** The app's perihelion passage nearest to a date. */
function perihelionNear(model, jd) {
  let t = jd;
  for (let k = 0; k < 14; k++) { const e = smallBodyEllipse(model, t), M = e.M > Math.PI ? e.M - 2 * Math.PI : e.M; t -= M / e.n; if (Math.abs(M / e.n) < 1e-5) break; }
  return t;
}
for (const b of bodies) {
  if (b.id === 'pluto') continue; // its orbit is part of JPL's planetary ephemeris, which states no such figure
  const rec = {}, model = getBody(b.id).ephem.model;
  // (Bennu's orbit in Horizons is a product of the OSIRIS-REx mission: no uncertainty is attached, and it ends in 2135)
  const rows = b.id === 'bennu' ? null : await uncertaintyRows(b);
  if (rows === null) rec.sigma = null; // JPL states none
  else if (Math.max(...rows.map((x) => x.deg)) > 0.005) { // (less than that is lost in the fit's own 0.02 degrees)
    rec.sigma = new Array(BINS * FINE).fill(0);
    const at = (jd) => Math.max(0, Math.min(BINS * FINE - 1, Math.floor(((jd - FROM) / BIN) * FINE)));
    for (const x of rows) rec.sigma[at(x.jd)] = Math.max(rec.sigma[at(x.jd)], x.days);
    rec.sigma = rec.sigma.map((x) => up(Math.max(x, 1e-5), 2));
  }
  const des = b.category === 'comet' && b.designation.match(/^(\d+P)/)?.[1];
  if (des) {
    const obs = (await solutionHeader(b)).obs?.match(/\((\d{4})-(\d{4})\)/);
    if (obs) rec.arc = [Number(obs[1]), Number(obs[2])];
    const list = await horizonsText({ COMMAND: `DES=${des};NOFRAG`, OBJ_DATA: 'YES', MAKE_EPHEM: 'NO' }, { label: `list-${b.id}` });
    const found = [...list.matchAll(/^\s+(9\d{7})\s+(\d{4})\s/gm)].map((m) => ({ rec: m[1], tp: perihelionNear(model, civilToJd(Number(m[2]), 7, 1)) }));
    // one orbit per return (the newest where JPL lists several), returns from just before 1900 up to today
    const byReturn = [];
    for (const f of found.sort((p, q) => p.tp - q.tp)) {
      if (f.tp < FROM - 400 || f.tp > civilToJd(2027, 1, 1)) continue;
      if (byReturn.length && Math.abs(byReturn.at(-1).tp - f.tp) < 200) byReturn[byReturn.length - 1] = f; else byReturn.push(f);
    }
    const grid = stepOf(b), ours = new Map((await regularSamples(b)).map((s) => [s.jd, s]));
    const snap = (jd) => SPAN.start + Math.round((jd - SPAN.start) / (2 * grid)) * 2 * grid;
    rec.returns = []; rec.missed = {};
    for (let k = 0; k < byReturn.length; k++) {
      const { tp } = byReturn[k], period = (2 * Math.PI) / smallBodyEllipse(model, tp).n;
      const from = Math.max(FROM, k ? (byReturn[k - 1].tp + tp) / 2 : tp - period / 2), to = k + 1 < byReturn.length ? (tp + byReturn[k + 1].tp) / 2 : tp + Math.min(period / 2, 4000);
      const old = await horizonsVectors(`${byReturn[k].rec};`, 10, `JD${snap(from)}`, `JD${snap(to)}`, `${2 * grid} d`);
      const year = jdToCivil(tp).year, pieces = Math.max(1, Math.round((to - from) / (BIN / FINE))), days = new Array(pieces).fill(0);
      const pieceOf = (jd) => Math.max(0, Math.min(pieces - 1, Math.floor(((jd - from) / (to - from)) * pieces)));
      let nearest = Infinity;
      for (const s of old) {
        const p = ours.get(s.jd);
        if (!p) continue;
        const d = len(p.r.map((x, i) => x - s.r[i])) / len(p.v) / 86400;
        days[pieceOf(s.jd)] = Math.max(days[pieceOf(s.jd)], d);
        if (Math.abs(s.jd - tp) < nearest) { nearest = Math.abs(s.jd - tp); rec.missed[year] = Number(d.toFixed(2)); }
        compared.push({ id: b.id, jd: s.jd - TDB_MINUS_UTC_DAYS, year, deg: angle(p.r, s.r) / DEG });
      }
      days.forEach((d, i) => rec.returns.push([Math.round(from + ((to - from) * i) / pieces), up(d, 2), year]));
      if (k + 1 === byReturn.length) rec.returns.push([Math.round(to)]);
    }
  }
  if (Object.keys(rec).length) doubt[b.id] = rec;
}
for (const [id, d] of Object.entries(doubt)) console.log(`${id.padEnd(22)} stated: ${d.sigma ? d.sigma.filter((_, k) => k % 20 === 0).join(' ') : d.sigma === null ? 'none' : 'negligible'}${d.arc ? `  observed ${d.arc.join('-')}` : ''}${d.returns ? `  missed by days: ${Object.entries(d.missed).map(([y, n]) => `${y}:${n}`).join(' ')}` : ''}`);

const out = {
  source: 'JPL Horizons state vectors against the positions of this app (scripts/measure-accuracy.mjs)',
  measuredAt: new Date().toISOString().slice(0, 10),
  note: 'turn, path, sigma: days early or late on its path, the largest measured in each stretch of `bin` days (sigma: `fineBin`) from `from`; returns: [from, days, year]; missed: days off at the Sun. See scripts/measure-accuracy.mjs.',
  from: FROM, bin: BIN, fineBin: BIN / FINE, worlds, doubt,
};
let text = JSON.stringify(out, null, 1).replace(/\[\s+([^[\]]*?)\s+\]/g, (_, x) => `[${x.replace(/\s+/g, ' ')}]`);
writeFileSync(new URL('../src/data/accuracy.json', import.meta.url), text + '\n');
// the comparison of every sample with the figure the app would show for that date
if (process.argv.includes('--compare')) writeFileSync(new URL('../.cache/comet-returns-compared.json', import.meta.url), JSON.stringify(compared));
console.log(`wrote src/data/accuracy.json, ${(text.length / 1024).toFixed(1)} KB (${allBodies().length} worlds in the app)`);
