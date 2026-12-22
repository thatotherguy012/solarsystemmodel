// Validation of the named asteroids, dwarf planets, centaurs and comets (src/astro/smallbodies.js,
// src/data/small-orbits.json) against JPL Horizons.
// Run: node scripts/validate-small-bodies.mjs
//
// The reference (tests/fixtures/small-bodies-horizons.json, fetched by scripts/fetch-small-orbits.mjs) holds Horizons
// positions and velocities at fifteen dates that were not used in the fit: ten across 2000 to 2200, the story date
// 2187-03-14, and four towards the ends of 1900 to 2300.
//   - every body within 0.05 degrees of Horizons, distance included, at every date Horizons covers;
//   - Ceres and Vesta in 2187 within 0.1 degrees (the owner's stories are set there);
//   - speeds within 0.05 km/s;
//   - the stated worst error over all of 1900 to 2300 under half a degree, for every body;
//   - where JPL itself is not sure of a body, the app says so.
import { readFileSync } from 'node:fs';
import { buildCatalog } from '../src/data/catalog.js';
import { initEphemeris, allBodies, getBody, getStateUncached } from '../src/sim/ephemeris.js';
import { TDB_MINUS_UTC_DAYS } from '../src/astro/rotation.js';
import { insideTable } from '../src/astro/smallbodies.js';
import { AU_KM, DAY_S, DEG } from '../src/astro/constants.js';
import { formatJd } from '../src/astro/time.js';

initEphemeris(buildCatalog());
let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
  if (!ok) failures++;
}
const ref = JSON.parse(readFileSync(new URL('../tests/fixtures/small-bodies-horizons.json', import.meta.url), 'utf8'));
const small = allBodies().filter((b) => b.parent === 'sun' && !['planet', 'star'].includes(b.type));
const LIMIT_DEG = 0.05, LIMIT_KMS = 0.05;

console.log('--- Heliocentric positions at up to fifteen dates across 1900-2300 vs JPL Horizons (degrees seen from the Sun; an error of distance counts too) ---');
check('every named small body follows its Horizons orbit', small.length >= 73 && small.every((b) => b.ephem.kind === 'small'), `${small.length} bodies${small.filter((b) => b.ephem.kind !== 'small').map((b) => ' ' + b.id).join('')}`);
const at2187 = ref.jdTdb.findIndex((jd) => formatJd(jd, { time: false }).startsWith('2187-03-14'));
const worst = { id: '', deg: 0 };
for (const b of small) {
  const rows = ref.bodies[b.id];
  if (!rows) { check(`${b.id}: reference positions present`, false); continue; }
  const errs = [], speeds = [], jds = [];
  ref.jdTdb.forEach((jd, k) => {
    if (!rows.r[k]) return;
    const s = getStateUncached(b.id, jd - TDB_MINUS_UTC_DAYS), r = rows.r[k], v = rows.v[k];
    errs.push(Math.hypot(...r.map((x, i) => s.r[i] * AU_KM - x)) / Math.hypot(...r) / DEG);
    speeds.push(Math.hypot(...v.map((x, i) => (s.v[i] * AU_KM) / DAY_S - x)));
    jds.push(jd);
  });
  const m = Math.max(...errs), dv = Math.max(...speeds);
  if (m > worst.deg) { worst.id = b.id; worst.deg = m; }
  check(`${b.id.padEnd(22)} worst ${m.toFixed(4)} deg, ${(dv * 1000).toFixed(1).padStart(5)} m/s (${errs.length} dates)`, m <= LIMIT_DEG && dv <= LIMIT_KMS && errs.length >= (b.id === 'bennu' ? 8 : 15) && jds.every((jd) => insideTable(b.ephem.model, jd)),
    errs.map((e) => e.toFixed(3)).join(' '));
}
console.log(`      worst of all: ${worst.id} ${worst.deg.toFixed(4)} deg`);

console.log('--- The story date, 2187-03-14 06:42 ---');
for (const id of ['ceres', 'vesta']) {
  const r = ref.bodies[id].r[at2187], s = getStateUncached(id, ref.jdTdb[at2187] - TDB_MINUS_UTC_DAYS);
  const km = Math.hypot(...r.map((x, i) => s.r[i] * AU_KM - x)), deg = km / Math.hypot(...r) / DEG;
  check(`${id} within 0.1 deg of Horizons`, deg < 0.1, `${deg.toFixed(4)} deg, ${Math.round(km).toLocaleString('en')} km`);
}

console.log('--- Worst error at any of the Horizons samples from 1900 to 2300 (stated in the data) ---');
for (const type of ['dwarf', 'asteroid', 'trojan', 'centaur', 'neo', 'comet']) {
  const list = small.filter((b) => b.type === type).sort((a, b) => b.fit.worstDeg - a.fit.worstDeg);
  check(`${type.padEnd(8)} ${list.length} bodies, all under 0.5 deg`, list.every((b) => b.fit.worstDeg < 0.5), `worst ${list.slice(0, 3).map((b) => `${b.id} ${b.fit.worstDeg}`).join(', ')}`);
}

console.log('--- Where JPL itself is not sure ---');
for (const b of small) {
  const sigma = ref.bodies[b.id].sigmaDeg, [from, to] = b.ephem.model.sure ?? [null, null];
  if (sigma) {
    const bad = ref.jdTdb.filter((jd, k) => sigma[k] > 0.5 && !(from && Number(formatJd(jd).slice(0, 4)) <= from) && !(to && Number(formatJd(jd).slice(0, 4)) >= to));
    if (bad.length) check(`${b.id}: stated years cover JPL's own doubt`, false, bad.map((jd) => formatJd(jd, { time: false })).join(' '));
  }
  if (!b.ephem.model.sure || from || to) console.log(`      ${b.id.padEnd(22)} ${b.ephem.model.sure ? `sure ${from ? `from ${from}` : 'from 1900'} ${to ? `to ${to}` : 'to 2300'}` : 'JPL states no uncertainty'}`);
}
check('Apophis and Bennu are marked as unknown in 2187', getBody('apophis').ephem.model.sure[1] < 2187 && getBody('bennu').ephem.model.sure[1] < 2187);

console.log(failures ? `\n${failures} SMALL-BODY CHECK(S) FAILED` : '\nALL SMALL-BODY CHECKS PASSED');
process.exit(failures ? 1 : 0);
