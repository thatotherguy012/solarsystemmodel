// Is the inspector's "Position: within about ..." line true? Compares the figure the app shows for a world on a date
// (src/sim/accuracy.js, src/ui/orbitNote.js) with the real error, measured here against JPL Horizons positions at dates
// that the measurement behind the figure did not use.
// Run: node scripts/validate-accuracy.mjs     (offline: the reference positions are in tests/fixtures/)
import { readFileSync } from 'node:fs';
import { buildCatalog } from '../src/data/catalog.js';
import { initEphemeris, allBodies, getBody, getStateUncached } from '../src/sim/ephemeris.js';
import { positionAccuracy } from '../src/sim/accuracy.js';
import { positionNote, roundUp, WARN_DEG } from '../src/ui/orbitNote.js';
import { satelliteState } from '../src/astro/satellites.js';
import { TDB_MINUS_UTC_DAYS } from '../src/astro/rotation.js';
import { formatJd } from '../src/astro/time.js';
import { AU_KM, DEG } from '../src/astro/constants.js';
import { vsub, vlen, vdot, vcross } from '../src/astro/vec3.js';

initEphemeris(buildCatalog());
let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
  if (!ok) failures++;
}
const load = (f) => JSON.parse(readFileSync(new URL(`../tests/fixtures/${f}.json`, import.meta.url), 'utf8'));
const angle = (a, b) => Math.atan2(vlen(vcross(a, b)), vdot(a, b)) / DEG;
const seen = new Set();

/** Compare one body at every reference date: `at(jd)` gives the app's position (AU) from the same centre as `rows`. */
function compare(id, jdTdb, rows, at) {
  const lines = [], ratios = [];
  let ok = true, worst = 0;
  rows.forEach((km, k) => {
    if (!km) return;
    const jd = jdTdb[k] - TDB_MINUS_UTC_DAYS, a = positionAccuracy(id, jd);
    if (!a.checked) return;
    const jpl = km.map((x) => x / AU_KM), mine = at(jd), deg = angle(mine, jpl), off = vlen(vsub(mine, jpl)) * AU_KM;
    worst = Math.max(worst, deg); ratios.push(a.deg / Math.max(deg, 1e-6));
    if (deg > roundUp(a.deg) || off > roundUp(a.km)) { ok = false; lines.push(`${formatJd(jd, { time: false })}: really ${deg.toFixed(4)}° and ${off.toFixed(0)} km, shown ${roundUp(a.deg)}° and ${roundUp(a.km)} km`); }
  });
  seen.add(id);
  ratios.sort((p, q) => p - q);
  check(`${id.padEnd(22)} ${String(ratios.length).padStart(2)} dates, really up to ${worst.toFixed(4)}°`, ok && ratios.length > 0, ok ? '' : lines.join('; '));
}

console.log('--- The figure shown is never smaller than the real error (degrees and km) ---');
const planets = load('planets-horizons'), moons = load('moons-horizons'), small = load('small-bodies-horizons');
for (const [id, rows] of Object.entries(planets.bodies)) compare(id, planets.jdTdb, rows, (jd) => (id === 'moon' ? vsub(getStateUncached('moon', jd).r, getStateUncached('earth', jd).r) : getStateUncached(id, jd).r));
// (the moons' reference is relative to the centre of each moon's own model: the balance point for Nix and Hydra)
for (const [id, rows] of Object.entries(moons.moons)) compare(id, moons.jdTdb, rows, (jd) => satelliteState(getBody(id).ephem.model, jd).r);
for (const [id, b] of Object.entries(small.bodies)) compare(id, small.jdTdb, b.r, (jd) => getStateUncached(id, jd).r);
const missing = allBodies().filter((b) => b.id !== 'sun' && !seen.has(b.id));
check(`every world of the app was compared (${seen.size})`, missing.length === 0, missing.map((b) => b.id).join(' '));

console.log('--- The warning is there when it should be ---');
let warned = 0, quiet = 0, wrong = [];
for (const b of allBodies()) {
  if (b.id === 'sun') continue;
  for (let jd = 2305447.5; jd < 2634166.5; jd += 1461.7) { // 1600 to 2500
    const a = positionAccuracy(b.id, jd), n = positionNote(b.id, jd);
    const should = !a.checked || a.lost || a.deg > WARN_DEG || !!a.jets || !!a.unstated?.returned;
    if (n.warn !== should || (!a.checked && /within|°/.test(n.text))) wrong.push(`${b.id} ${formatJd(jd, { time: false })}`);
    if (n.warn) warned++; else quiet++;
  }
}
check(`warning exactly when over ${WARN_DEG}°, outside the checked years, or JPL cannot say`, wrong.length === 0, `${warned} notes with, ${quiet} without${wrong.length ? `; wrong: ${wrong.slice(0, 5).join(', ')}` : ''}`);

console.log(failures ? `\n${failures} ACCURACY CHECK(S) FAILED` : '\nALL ACCURACY CHECKS PASSED');
process.exit(failures ? 1 : 0);
