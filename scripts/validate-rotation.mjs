// Validation of src/astro/rotation.js against JPL Horizons (brief, Appendix A).
// Run: node scripts/validate-rotation.mjs
//
// Reference values: JPL Horizons observer tables, quantities 14 (sub-observer longitude and latitude) and
// 15 (sub-solar longitude and latitude), geocentric unless stated, planetodetic latitudes, fetched 2026-12-21.
// Method: evaluate the target at (date - light time to the observer); the sub-observer point is the direction from
// the target to the observer in the target's body frame, the sub-solar point the direction to the Sun.
import { buildCatalog } from '../src/data/catalog.js';
import { initEphemeris, getStateUncached, equatorialPlane, getBody } from '../src/sim/ephemeris.js';
import { bodyFrame, directionToLonLat, lonLatToDirection, localAxes, toWestLon, fromWestLon, planetographicLat, planetocentricLat, bodyFlattening, iauAngles, hasRotationModel, poleDirection } from '../src/astro/rotation.js';
import { eclipticToEquatorial } from '../src/astro/planets.js';
import { civilToJd } from '../src/astro/time.js';
import { LIGHT_S_PER_AU, DAY_S, DEG } from '../src/astro/constants.js';
import { vsub, vlen, vscale, vdot, vnorm } from '../src/astro/vec3.js';

initEphemeris(buildCatalog());
let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
  if (!ok) failures++;
}
const angDiff = (a, b) => { let d = (a - b) % 360; if (d > 180) d -= 360; if (d < -180) d += 360; return d; };

/** Sub-observer and sub-solar points of `target` seen from `observer` at jd (UTC): east longitudes, planetodetic latitudes. */
export function subPoints(target, observer, jd) {
  const rObs = getStateUncached(observer, jd).r;
  let lt = 0, rT = getStateUncached(target, jd).r;
  for (let k = 0; k < 4; k++) {
    lt = (vlen(vsub(rT, rObs)) * LIGHT_S_PER_AU) / DAY_S;
    rT = getStateUncached(target, jd - lt).r;
  }
  const frame = bodyFrame(target, jd - lt);
  const f = bodyFlattening(target);
  const obs = directionToLonLat(frame, vsub(rObs, rT));
  const sun = directionToLonLat(frame, vscale(rT, -1));
  return {
    obsLon: obs.lonDeg, obsLat: planetographicLat(obs.latDeg, f), sunLon: sun.lonDeg, sunLat: planetographicLat(sun.latDeg, f), lightDays: lt,
  };
}

/**
 * Set while the moons still run on their year-2000 elements (brief task 0.3): Europa's sub-observer point as seen
 * from Jupiter is then far off and is reported as PENDING instead of failing. Removed when the moons are repaired.
 */
const MOONS_PENDING = false;

// [target, observer, date (UT), sub-observer lon, lat, sub-solar lon, lat, longitude sense, tolerance deg]
const D22 = civilToJd(2026, 12, 22), D23 = civilToJd(2026, 12, 23);
const ROWS = [
  ['mars', 'earth', D22, 332.744, 23.066, 7.802, 15.717, 'W', 0.15],
  ['mars', 'earth', D23, 323.423, 23.060, 358.272, 15.873, 'W', 0.15],
  ['jupiter', 'earth', D22, 99.021, -0.518, 107.888, -0.025, 'W', 0.15],
  ['jupiter', 'earth', D23, 249.654, -0.521, 258.411, -0.030, 'W', 0.15],
  ['saturn', 'earth', D22, 155.255, -7.589, 149.901, -10.845, 'W', 0.15],
  ['saturn', 'earth', D23, 245.955, -7.605, 240.587, -10.862, 'W', 0.15],
  ['uranus', 'earth', D22, 82.065, 73.617, 84.272, 74.754, 'E', 0.15],
  ['uranus', 'earth', D23, 223.148, 73.586, 225.430, 74.764, 'E', 0.15],
  ['moon', 'earth', D22, 355.373, -6.555, 24.474, -1.241, 'E', 0.15],
  ['moon', 'earth', D23, 357.292, -6.067, 12.348, -1.217, 'E', 0.15],
  // Europa from Jupiter depends on where the app puts Europa: tolerance 1 degree (brief, Appendix A)
  ['europa', 'jupiter', D22, 0.656, 0.001, 129.778, -0.483, 'W', 1.0],
  ['europa', 'jupiter', D23, 2.268, 0.004, 231.148, -0.487, 'W', 1.0],
];

console.log('--- Appendix A: sub-observer and sub-solar points vs JPL Horizons ---');
let worst = 0;
for (const [target, observer, jd, oLon, oLat, sLon, sLat, sense, tol] of ROWS) {
  const p = subPoints(target, observer, jd);
  const lon = (x) => (sense === 'W' ? toWestLon(x) : x);
  const errs = [angDiff(lon(p.obsLon), oLon), p.obsLat - oLat, angDiff(lon(p.sunLon), sLon), p.sunLat - sLat];
  const e = Math.max(...errs.map(Math.abs));
  if (tol < 1) worst = Math.max(worst, e);
  const day = jd === D22 ? '2026-12-22' : '2026-12-23';
  if (MOONS_PENDING && target === 'europa' && e > tol) { console.log(`PENDING  ${target} from ${observer} ${day}  worst error ${e.toFixed(1)} deg: waits for the moon repair (task 0.3)`); continue; }
  check(`${target} from ${observer} ${day}`, e <= tol,
    `sub-obs ${lon(p.obsLon).toFixed(3)} ${sense}, ${p.obsLat.toFixed(3)} (ref ${oLon}, ${oLat}); sub-solar ${lon(p.sunLon).toFixed(3)} ${sense}, ${p.sunLat.toFixed(3)} (ref ${sLon}, ${sLat}); worst error ${e.toFixed(3)} deg, tolerance ${tol}`);
}
console.log(`      worst error over the planet and Moon rows: ${worst.toFixed(3)} deg`);

console.log('--- Poles ---');
{
  // Mars: the full 2015 model at 2026 (brief: RA 317.652, Dec 52.870), not the constant terms (317.269, 54.433)
  const a = iauAngles('mars', D22);
  check('Mars pole 2026 RA ~317.652, Dec ~52.870', Math.abs(a.raDeg - 317.652) < 0.01 && Math.abs(a.decDeg - 52.870) < 0.01, `RA ${a.raDeg.toFixed(3)}, Dec ${a.decDeg.toFixed(3)}`);
  const eq = equatorialPlane('mars', D22);
  const z = eclipticToEquatorial(eq.pole);
  const ra = ((Math.atan2(z[1], z[0]) / DEG) + 360) % 360, dec = Math.asin(z[2]) / DEG;
  check('equatorialPlane(mars) uses the time-dependent pole', Math.abs(ra - a.raDeg) < 1e-6 && Math.abs(dec - a.decDeg) < 1e-6, `i ${(eq.i / DEG).toFixed(3)} deg to the ecliptic`);
  check('Mars obliquity to its orbit ~25.2 deg (ecliptic tilt 26.7)', Math.abs(eq.i / DEG - 26.72) < 0.3, `${(eq.i / DEG).toFixed(2)}`);
  const e = equatorialPlane('earth', D22);
  check('Earth obliquity ~23.44 deg', Math.abs(e.i / DEG - 23.44) < 0.02, `${(e.i / DEG).toFixed(4)}`);
  const s = equatorialPlane('saturn', D22);
  check('Saturn tilt to the ecliptic ~28.05 deg', Math.abs(s.i / DEG - 28.05) < 0.1, `${(s.i / DEG).toFixed(3)}`);
  const u = equatorialPlane('uranus', D22);
  // IAU north for a planet is the pole north of the invariable plane, so Uranus reads 82.2 (not 97.8) and spins retrograde
  check('Uranus IAU pole 82.2 deg from ecliptic north', Math.abs(u.i / DEG - 82.23) < 0.2, `${(u.i / DEG).toFixed(2)}`);
}

console.log('--- Earth turns on UT ---');
{
  // The Sun crosses the Greenwich meridian near 12:00 UT (equation of time on 2026-12-22: about +1.5 min)
  const jd = civilToJd(2026, 12, 22, 12, 0, 0);
  const frame = bodyFrame('earth', jd);
  const sun = directionToLonLat(frame, vscale(getStateUncached('earth', jd).r, -1));
  const lon = sun.lonDeg > 180 ? sun.lonDeg - 360 : sun.lonDeg;
  check('Sun within 1 degree of the Greenwich meridian at 12:00 UT, 2026-12-22', Math.abs(lon) < 1, `sub-solar lon ${lon.toFixed(3)} E, lat ${sun.latDeg.toFixed(3)}`);
  check('sub-solar latitude at the December solstice ~ -23.43', Math.abs(sun.latDeg + 23.43) < 0.05, `${sun.latDeg.toFixed(3)}`);
  // 2000-03-20 07:35 UT equinox: sub-solar latitude ~0
  const eq = directionToLonLat(bodyFrame('earth', civilToJd(2000, 3, 20, 7, 35)), vscale(getStateUncached('earth', civilToJd(2000, 3, 20, 7, 35)).r, -1));
  check('sub-solar latitude ~0 at the March 2000 equinox', Math.abs(eq.latDeg) < 0.02, `${eq.latDeg.toFixed(4)}`);
}

console.log('--- Helpers ---');
{
  const frame = bodyFrame('mars', D22);
  const orth = Math.abs(vdot(frame.x, frame.y)) + Math.abs(vdot(frame.y, frame.z)) + Math.abs(vdot(frame.x, frame.z));
  check('frame axes orthonormal', orth < 1e-12 && Math.abs(vlen(frame.x) - 1) < 1e-12 && Math.abs(vlen(frame.z) - 1) < 1e-12);
  const d = lonLatToDirection(frame, 226.2, 18.65);
  const back = directionToLonLat(frame, d);
  check('lon/lat -> direction -> lon/lat round trip', Math.abs(back.lonDeg - 226.2) < 1e-9 && Math.abs(back.latDeg - 18.65) < 1e-9);
  const ax = localAxes(frame, 226.2, 18.65);
  check('local east/north/up orthonormal, north toward the pole', Math.abs(vdot(ax.east, ax.north)) < 1e-12 && Math.abs(vdot(ax.east, ax.up)) < 1e-12 && vdot(ax.north, frame.z) > 0);
  check('west/east longitude conversion', toWestLon(226.2) === 133.8 && Math.abs(fromWestLon(133.8) - 226.2) < 1e-12);
  const f = bodyFlattening('saturn');
  check('planetographic <-> planetocentric latitude', Math.abs(planetocentricLat(planetographicLat(31.2, f), f) - 31.2) < 1e-10 && planetographicLat(31.2, f) > 31.2, `Saturn f = ${f.toFixed(4)}`);
}

console.log('--- Bodies without an IAU model get a stable, flagged orientation ---');
{
  const a = bodyFrame('nereid', D22), b = bodyFrame('nereid', D22), c = bodyFrame('nereid', D22 + 11.594 / 24);
  check('Nereid: illustrative, repeatable', a.illustrative && a.kind === 'made-up' && vlen(vsub(a.x, b.x)) === 0);
  check('Nereid: turns once per 11.594 h', vlen(vsub(a.x, c.x)) < 1e-6 && vlen(vsub(a.z, c.z)) === 0);
  const h = bodyFrame('haumea', D22);
  check('Haumea: published pole, made-up meridian', h.illustrative && h.kind === 'pole-only' && vlen(vsub(h.z, poleDirection('haumea', D22))) < 1e-12);
  const made = bodyFrame('sedna', D22, { periodHours: getBody('sedna').rotationHours });
  check('Sedna: made-up pole within 30 deg of ecliptic north', made.illustrative && made.z[2] > Math.cos(30.001 * DEG));
  check('Mars, Europa, Charon have real models', hasRotationModel('mars') && hasRotationModel('europa') && hasRotationModel('charon') && !bodyFrame('charon', D22).illustrative);
  const ids = buildCatalog().map((b) => b.id);
  const missing = ['ceres', 'pallas', 'vesta', 'lutetia', 'europa-52', 'eros', 'davida', 'ida', 'gaspra', 'itokawa', 'borrelly', 'churyumov-gerasimenko', 'tempel-1'].filter((id) => !ids.includes(id) || !hasRotationModel(id));
  check('small-body ids in rotation.json match the catalog', missing.length === 0, missing.join(', '));
}

console.log(failures ? `\n${failures} ROTATION CHECK(S) FAILED` : '\nALL ROTATION CHECKS PASSED');
process.exit(failures ? 1 : 0);
