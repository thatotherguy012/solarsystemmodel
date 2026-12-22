// Fetch the JPL Horizons reference values that tests/numeric/skyview.test.mjs compares the "be there" view with
// (brief, Appendix B), and write them to tests/fixtures/skyview-horizons.json so the test runs offline.
//
//   node scripts/dev/fetch-skyview-fixture.mjs [--refresh]
//
// Needs network access; answers are cached under .cache/horizons/ (--refresh asks JPL again).
//
// What is fetched
//   1. The Sun's azimuth and elevation from a site on Mars (Olympus Mons, 18.65 N, 226.2 E) every two hours through
//      2026-12-22. Horizons observer table, target 10, CENTER 'coord@499', quantities 4 (airless apparent azimuth and
//      elevation), 13 (angular diameter) and 20 (range).
//   2. A proof of the longitude convention: the same table for the site where THE APP says the Sun is overhead at
//      06:00 UT. If the convention were read the wrong way round, the elevation would not come back as 90 degrees.
//      (Overhead means along the surface normal, so that site's planetodetic latitude equals the Sun's declination.)
//   3. Apparent diameters and lit fractions of Jupiter, Saturn, Earth and the Sun from the centres of Europa, Io,
//      Titan, the Moon, Earth and Mars (quantities 10 and 13).
//
// TWO PITFALLS, both visible in the answer's own header lines (kept in the fixture):
//   - Longitude. Mars is an "IAU west-positive" body for Horizons, which refuses a positive number with the message
//     "Input east-longitude as negative for IAU west-positive body #499". The east longitude 226.2 is therefore SENT
//     AS -226.2, and the header echoes the site back as "133.8 ... {W-lon(deg),Lat(deg),Alt(km)}": 133.8 W = 226.2 E.
//   - Latitude. COORD_TYPE 'GEODETIC' takes the planetodetic latitude (the angle of the surface normal). The app's
//     latitudes are planetocentric (the angle at the centre), so 18.65 is converted with Horizons' own Mars radii
//     (3396.19, 3376.2 km) to 18.857 before it is sent. Sending 18.65 unconverted moves the site 12 km and the Sun
//     by up to 0.2 degrees.
// Times: Horizons' table is in UT at the observer and gives the APPARENT direction (light-time, aberration and
// light-bending applied). The app gives the geometric direction at the same UT instant. For the Sun seen from Mars the
// difference is the aberration of light, about 16 arcseconds (0.005 degrees): the Sun hardly moves in the 13.6
// minutes its light takes, and it is Mars's own orientation at the instant of observation that both use.
import { writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { horizonsText } from '../lib/horizons.mjs';
import { buildCatalog } from '../../src/data/catalog.js';
import { initEphemeris, getState, getBodyFrame } from '../../src/sim/ephemeris.js';
import { directionToLonLat, planetographicLat, planetocentricLat } from '../../src/astro/rotation.js';
import { civilToJd, formatJd } from '../../src/astro/time.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = resolve(ROOT, 'tests', 'fixtures', 'skyview-horizons.json');
const refresh = process.argv.includes('--refresh');

initEphemeris(buildCatalog());

const BASE = { OBJ_DATA: 'NO', MAKE_EPHEM: 'YES', EPHEM_TYPE: 'OBSERVER', ANG_FORMAT: 'DEG', CSV_FORMAT: 'YES', CAL_FORMAT: 'JD', APPARENT: 'AIRLESS' };
/** Horizons' Mars ellipsoid (its header: "Center radii : 3396.19, 3396.19, 3376.2 km"). */
const MARS_F = (3396.19 - 3376.2) / 3396.19;

/** Ask Horizons up to three times. */
async function ask(params, label) {
  let last;
  for (let k = 0; k < 3; k++) {
    try { return await horizonsText(params, { refresh, label }); } catch (err) { last = err; }
  }
  throw new Error(`Horizons could not be reached after three attempts: ${last?.message ?? last}`);
}

/** Rows of a CSV observer table as objects keyed by the column titles Horizons printed above $$SOE. */
function parseTable(text) {
  const a = text.indexOf('$$SOE'), b = text.indexOf('$$EOE');
  if (a < 0 || b < 0) throw new Error('no $$SOE block in the answer');
  const head = text.slice(0, a).trimEnd().split('\n');
  const titles = head[head.length - 2].split(',').map((s) => s.trim());
  return text.slice(a + 5, b).split('\n').filter((l) => l.trim()).map((line) => {
    const cells = line.split(',').map((s) => s.trim());
    const row = {};
    titles.forEach((t, i) => { if (t) row[t] = cells[i]; });
    return row;
  });
}
const headerLines = (text) => text.split('\n').filter((l) => /^(Target body name|Center body name|Center geodetic|Center cylindric|Center pole\/equ|Center radii|Target radii)/.test(l)).map((l) => l.trim().replace(/\s+/g, ' '));
const num = (s) => Number(s);

/** The Sun from a site on Mars. `lonEast`, `latCentric` in the app's convention. */
async function sunFromMarsSite(lonEast, latCentric, jds, label) {
  const latGeodetic = planetographicLat(latCentric, MARS_F);
  // east longitude goes in NEGATIVE for a west-positive body (see the top of this file)
  const query = { ...BASE, COMMAND: '10', CENTER: 'coord@499', COORD_TYPE: 'GEODETIC', SITE_COORD: `${(-lonEast).toFixed(6)},${latGeodetic.toFixed(6)},0`, QUANTITIES: '4,13,20', TLIST: jds.map((x) => x.toFixed(6)).join(' ') };
  const text = await ask(query, label);
  const rows = parseTable(text).map((r) => ({
    jd: num(r['Date_________JDUT']), ut: formatJd(num(r['Date_________JDUT'])), azDeg: num(r['Azi_(a-app)']), elDeg: num(r['Elev_(a-app)']),
    angDiamArcsec: num(r['Ang-diam']), rangeAu: num(r.delta),
  }));
  return { lonEastDeg: lonEast, latCentricDeg: Number(latCentric.toFixed(6)), latGeodeticDeg: Number(latGeodetic.toFixed(6)), heightKm: 0, query, header: headerLines(text), rows };
}

/** Apparent diameter and lit fraction of `target` from the centre of `centre` (Horizons ids). */
async function discFrom(targetId, centreId, target, from, jds) {
  const query = { ...BASE, COMMAND: String(targetId), CENTER: `500@${centreId}`, QUANTITIES: '10,13,20', TLIST: jds.map((x) => x.toFixed(6)).join(' ') };
  const text = await ask(query, `sky-disc-${targetId}`);
  const rows = parseTable(text).map((r) => ({
    jd: num(r['Date_________JDUT']), ut: formatJd(num(r['Date_________JDUT'])), angDiamArcsec: num(r['Ang-diam']), angDiamDeg: Number((num(r['Ang-diam']) / 3600).toFixed(6)),
    litPercent: r['Illu%'] != null && r['Illu%'] !== 'n.a.' ? num(r['Illu%']) : null, rangeAu: num(r.delta),
  }));
  return { target, from, fromPoint: 'centre', query, header: headerLines(text), rows };
}

const D22 = civilToJd(2026, 12, 22), D23 = civilToJd(2026, 12, 23);

// 1. Olympus Mons through the day
const dayJds = Array.from({ length: 13 }, (_, k) => D22 + k / 12);
const olympus = await sunFromMarsSite(226.2, 18.65, dayJds, 'sky-mars-site');

// 2. the site with the Sun at its zenith at 06:00 UT, according to the app: the direction of the Sun in Mars's frame
// gives the longitude and the Sun's declination; the zenith is the surface normal, so the site is the one whose
// planetodetic latitude equals that declination
const t6 = civilToJd(2026, 12, 22, 6);
const sub = directionToLonLat(getBodyFrame('mars', t6), getState('mars', t6).r.map((x) => -x));
const zenithLatCentric = planetocentricLat(sub.latDeg, MARS_F);
const zenith = await sunFromMarsSite(Number(sub.lonDeg.toFixed(4)), zenithLatCentric, [t6], 'sky-mars-zenith');

// 3. discs from the centres of worlds
const discs = [
  await discFrom(599, 502, 'jupiter', 'europa', [D22, D23]),
  await discFrom(599, 501, 'jupiter', 'io', [D22]),
  await discFrom(699, 606, 'saturn', 'titan', [D22]),
  await discFrom(399, 301, 'earth', 'moon', [D22]),
  await discFrom(10, 399, 'sun', 'earth', [D22]),
  await discFrom(10, 499, 'sun', 'mars', [D22]),
];

const doc = {
  source: 'JPL Horizons API (https://ssd.jpl.nasa.gov/api/horizons.api), observer tables; fetched by scripts/dev/fetch-skyview-fixture.mjs',
  fetchedAt: new Date().toISOString(),
  notes: [
    'Times are UT. Azimuth is measured from north through east; elevation from the plane at right angles to the local normal of the reference ellipsoid. Both are airless apparent values (light-time, aberration and light-bending applied); the app gives geometric directions, which differ by about 0.005 degrees for the Sun seen from Mars.',
    'Mars is a west-positive body for Horizons: the east longitude is sent as a negative number, and the header line "Center geodetic" echoes the site as a west longitude (133.8 W = 226.2 E).',
    'The latitude sent is planetodetic, converted from the app\'s planetocentric latitude with the Mars radii 3396.19 and 3376.2 km.',
    'zenithCheck: the site where the app puts the Sun overhead (along the surface normal) at 06:00 UT. Horizons returning an elevation of 90 degrees there shows the longitude convention has been read the right way round.',
    'discs: apparent diameters (Ang-diam, the equatorial width of the full disc) and lit fractions (Illu%) seen from the CENTRE of the world named in "from".',
  ],
  olympusMons: olympus,
  zenithCheck: { appSunDirection: { lonEastDeg: Number(sub.lonDeg.toFixed(4)), declinationDeg: Number(sub.latDeg.toFixed(4)) }, ...zenith },
  discs,
};
await mkdir(dirname(OUT), { recursive: true });
await writeFile(OUT, JSON.stringify(doc, null, 1) + '\n');

console.log(`wrote ${OUT}`);
console.log('Olympus Mons (Horizons):');
for (const r of olympus.rows) console.log(`  ${r.ut}  az ${r.azDeg.toFixed(3)}  el ${r.elDeg.toFixed(3)}  diam ${(r.angDiamArcsec / 3600).toFixed(4)} deg`);
console.log(`zenith check: the app puts the Sun overhead at ${sub.lonDeg.toFixed(3)} E, planetodetic latitude ${sub.latDeg.toFixed(3)} -> Horizons elevation there ${zenith.rows[0].elDeg.toFixed(4)}`);
for (const d of discs) for (const r of d.rows) console.log(`  ${d.target} from ${d.from} ${r.ut}: ${r.angDiamDeg.toFixed(4)} deg${r.litPercent != null ? `, ${r.litPercent}% lit` : ''}`);
