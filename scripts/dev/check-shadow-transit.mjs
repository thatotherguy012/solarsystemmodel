// Development check: does JPL Horizons agree that a moon's shadow is on its planet at a given time?
//
//   node scripts/dev/check-shadow-transit.mjs [--date "2026-12-22 12:30"] [--planet 599] [--moons 501,502] [--radius-km 71492]
//
// Seen from the Sun's centre, a moon that lies within the planet's angular radius of the planet's centre, and is
// nearer the Sun than the planet, casts its shadow on the planet. Prints, for the date and half an hour either side,
// that separation in planet radii from Horizons and from the app's own moon model. Needs network access (cached).
import { horizonsVectorsAt } from '../lib/horizons.mjs';
import { parseDateToJd, formatJd } from '../../src/astro/time.js';
import { buildCatalog } from '../../src/data/catalog.js';
import { initEphemeris, getPosition } from '../../src/sim/ephemeris.js';

initEphemeris(buildCatalog());

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : def; };
const jd0 = parseDateToJd(arg('date', '2026-12-22 12:30'));
const planet = arg('planet', '599');
const moons = arg('moons', '501,502').split(',');
const radiusKm = Number(arg('radius-km', '71492'));
const AU_KM = 149597870.7;
const APP_IDS = { 599: 'jupiter', 501: 'io', 502: 'europa', 503: 'ganymede', 504: 'callisto', 699: 'saturn', 606: 'titan' };
const jds = [jd0 - 0.5 / 24, jd0, jd0 + 0.5 / 24];

const sep = (p, m) => {
  const dp = Math.hypot(...p), dm = Math.hypot(...m);
  const cos = (p[0] * m[0] + p[1] * m[1] + p[2] * m[2]) / (dp * dm);
  const angle = Math.acos(Math.min(1, cos));
  return { radii: angle / Math.asin(radiusKm / dp), nearer: dm < dp };
};

const TDB = 69.184 / 86400; // Horizons vector tables are in TDB; the app's dates are UTC
const tdb = jds.map((jd) => jd + TDB);
const km = (p) => p.map((x) => x * AU_KM);
const pv = await horizonsVectorsAt(planet, '10', tdb);
for (const moon of moons) {
  const mv = await horizonsVectorsAt(moon, '10', tdb);
  jds.forEach((jd, i) => {
    const h = sep(pv[i].r, mv[i].r);
    let app = '';
    if (APP_IDS[planet] && APP_IDS[moon]) {
      const a = sep(km(getPosition(APP_IDS[planet], jd)), km(getPosition(APP_IDS[moon], jd)));
      app = `   app: ${a.radii.toFixed(3)} radii${a.nearer ? '' : ' (behind)'}`;
    }
    console.log(`${formatJd(jd)}  ${APP_IDS[moon] ?? moon}: Horizons ${h.radii.toFixed(3)} planet radii from the centre as seen from the Sun${h.nearer ? ', in front: ' + (h.radii < 1 ? 'SHADOW ON THE PLANET' : 'no shadow') : ', behind the planet'}${app}`);
  });
}
