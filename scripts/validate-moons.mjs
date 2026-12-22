// Validation of the moons' long-term orbits (src/astro/satellites.js, src/data/moons.json) against JPL Horizons.
// Run: node scripts/validate-moons.mjs
//
// Brief task 0.3, pass criteria:
//   - every locked moon within 1 degree of Horizons at ten dates across 2000-2200
//     (reference: tests/fixtures/moons-horizons.json, fetched by scripts/fetch-data.mjs --moons);
//   - the others (Himalia, Hyperion, Phoebe, Nereid, Nix, Hydra): the measured error is stated and bounded;
//   - a locked moon's facing angle stays inside its natural wobble in 2000, 2026, 2100, 2187 and 2500.
import { readFileSync } from 'node:fs';
import { buildCatalog } from '../src/data/catalog.js';
import { initEphemeris, getBody, getStateUncached, getBodyFrame, allBodies } from '../src/sim/ephemeris.js';
import { satelliteState } from '../src/astro/satellites.js';
import { directionToLonLat, TDB_MINUS_UTC_DAYS, bodyRadiiKm } from '../src/astro/rotation.js';
import { civilToJd } from '../src/astro/time.js';
import { AU_KM, DEG } from '../src/astro/constants.js';
import { vsub, vlen, vdot, vscale } from '../src/astro/vec3.js';

initEphemeris(buildCatalog());
let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
  if (!ok) failures++;
}
const ref = JSON.parse(readFileSync(new URL('../tests/fixtures/moons-horizons.json', import.meta.url), 'utf8'));
const moons = allBodies().filter((b) => b.ephem.kind === 'satellite');
const sep = (a, b) => Math.acos(Math.max(-1, Math.min(1, vdot(a, b) / (vlen(a) * vlen(b))))) / DEG;

/** Stated bounds (degrees at the ten dates) for the moons that are not locked, with the reason for the error. */
const FREE_BOUNDS = {
  himalia: [1.5, 'irregular moon: the Sun reshapes its orbit continuously; four fitted longitude terms leave about 1 deg'],
  hyperion: [4.5, 'locked in a 4:3 resonance with Titan: its ellipse and longitude swing with several periods; one fitted term (9 deg, 1.75 yr) leaves 2-4 deg'],
  phoebe: [1.0, 'irregular retrograde moon; two fitted longitude terms'],
  nereid: [2.0, 'eccentricity 0.75: near periapsis it moves fast, so a small timing error is a large angle (worst 12 deg over all samples, under 1 deg at the test dates)'],
  nix: [0.5, 'fitted about the Pluto-Charon barycentre'],
  hydra: [0.5, 'fitted about the Pluto-Charon barycentre'],
};

console.log('--- Positions at ten dates across 2000-2200 vs JPL Horizons (degrees as seen from the planet) ---');
const worstLocked = { id: '', err: 0 };
for (const b of moons) {
  const rows = ref.moons[b.id];
  if (!rows) { check(`${b.id}: reference positions present`, false); continue; }
  const errs = rows.map((rKm, k) => {
    const jd = ref.jdTdb[k] - TDB_MINUS_UTC_DAYS;
    // the fixture is relative to the model's own centre (the barycentre for Nix and Hydra)
    return sep(satelliteState(b.ephem.model, jd).r, rKm.map((x) => x / AU_KM));
  });
  const worst = Math.max(...errs);
  const list = errs.map((e) => e.toFixed(2)).join(' ');
  if (b.locked) {
    if (worst > worstLocked.err) { worstLocked.id = b.id; worstLocked.err = worst; }
    check(`${b.id.padEnd(10)} locked, worst ${worst.toFixed(3)} deg (limit 1)`, worst <= 1, list);
  } else {
    const [bound, why] = FREE_BOUNDS[b.id] ?? [1, ''];
    check(`${b.id.padEnd(10)} free,   worst ${worst.toFixed(3)} deg (stated bound ${bound})`, worst <= bound, `${list}  [${why}]`);
  }
}
console.log(`      worst locked moon: ${worstLocked.id} ${worstLocked.err.toFixed(3)} deg`);

console.log('--- Facing angle of locked moons: longitude and latitude of the planet in the moon\'s sky frame ---');
console.log('      (a locked moon sees its planet near longitude 0; the wobble is the optical libration, about 2e)');
const YEARS = [2000, 2026, 2100, 2187, 2500];
for (const b of moons.filter((m) => m.locked)) {
  const m = b.ephem.model;
  const wobble = 2 * m.e / DEG;
  // the fitted offset is measured along the direction of motion; east longitude runs the other way for a moon whose
  // IAU prime meridian turns backwards (the moons of Uranus, Triton)
  const mean = m.lonOffsetDeg * Math.sign(m.meanRateDegPerDay);
  const cells = [];
  let worstLon = 0, worstLat = 0;
  for (const y of YEARS) {
    const jd = civilToJd(y, 6, 1);
    const rel = vsub(getStateUncached(b.id, jd).r, getStateUncached(b.parent, jd).r);
    const ll = directionToLonLat(getBodyFrame(b.id, jd), vscale(rel, -1));
    const lon = ll.lonDeg > 180 ? ll.lonDeg - 360 : ll.lonDeg;
    cells.push(`${y}: ${lon.toFixed(1)}`);
    worstLon = Math.max(worstLon, Math.abs(lon - mean));
    worstLat = Math.max(worstLat, Math.abs(ll.latDeg));
  }
  // allowance: optical libration 2e (5% slack) + 0.3 deg for the tilt between the orbit and the IAU equator
  const limit = 1.05 * wobble + 0.3;
  check(`${b.id.padEnd(10)} stays within ${limit.toFixed(2)} deg of its mean facing (${mean.toFixed(2)})`, worstLon <= limit && worstLat <= 1.5,
    `${cells.join(', ')}; worst departure ${worstLon.toFixed(2)}, latitude ${worstLat.toFixed(2)}`);
}

console.log('--- Far outside the fitted span (information only) ---');
for (const id of ['io', 'europa', 'mimas', 'titan', 'iapetus', 'triton', 'charon']) {
  const b = getBody(id);
  const cells = [-1000, 1000, 3000].map((y) => {
    const jd = civilToJd(y, 6, 1);
    const rel = vsub(getStateUncached(id, jd).r, getStateUncached(b.parent, jd).r);
    const ll = directionToLonLat(getBodyFrame(id, jd), vscale(rel, -1));
    return `${y}: ${(ll.lonDeg > 180 ? ll.lonDeg - 360 : ll.lonDeg).toFixed(1)}, ${ll.latDeg.toFixed(1)}`;
  });
  console.log(`      ${id.padEnd(8)} facing lon, lat  ${cells.join(' | ')}`);
}

console.log('--- Jupiter seen from Europa (brief section 2 and Appendix B; JPL: 81.6% lit, 12.17 deg wide) ---');
for (const [d, lit, width] of [[22, 81.6, 12.17], [23, 82.9, 12.15]]) {
  const jd = civilToJd(2026, 12, d);
  const J = getStateUncached('jupiter', jd).r, E = getStateUncached('europa', jd).r;
  const toSun = vscale(J, -1), toEuropa = vsub(E, J);
  const phase = Math.acos(vdot(toSun, toEuropa) / (vlen(toSun) * vlen(toEuropa)));
  const litPct = 50 * (1 + Math.cos(phase));
  const widthDeg = 2 * Math.asin(bodyRadiiKm('jupiter')[0] / (vlen(toEuropa) * AU_KM)) / DEG;
  check(`2026-12-${d}: Jupiter ${litPct.toFixed(1)}% lit (JPL ${lit}), ${widthDeg.toFixed(2)} deg wide (JPL ${width})`, Math.abs(litPct - lit) < 0.5 && Math.abs(widthDeg - width) < 0.03);
}

console.log('--- Model sanity ---');
{
  const bad = moons.filter((b) => !(b.ephem.model.aKm > 0) || !(b.ephem.model.e >= 0 && b.ephem.model.e < 1) || !b.fit);
  check('28 moons, all with a model and fit statistics', moons.length === 28 && bad.length === 0, bad.map((b) => b.id).join(', '));
  const s = getStateUncached('titan', civilToJd(2026, 12, 22)), p = getStateUncached('saturn', civilToJd(2026, 12, 22));
  const speed = vlen(vsub(s.v, p.v)) * AU_KM / 86400;
  check('Titan orbital speed ~5.57 km/s', Math.abs(speed - 5.57) < 0.25, `${speed.toFixed(3)} km/s`);
  const nix = getBody('nix').ephem.model;
  check('Nix and Hydra are modelled about the Pluto-Charon barycentre', nix.baryOf === 'charon' && Math.abs(nix.baryFraction - 0.1086) < 0.002);
}

console.log(failures ? `\n${failures} MOON CHECK(S) FAILED` : '\nALL MOON CHECKS PASSED');
process.exit(failures ? 1 : 0);
