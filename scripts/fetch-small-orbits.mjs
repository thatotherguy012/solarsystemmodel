// Fetch the long-term orbits of the named small bodies from JPL Horizons and bake them into the app's data.
// Run: npm run fetch-small-orbits   (Node 22+). Never used at runtime.
//
//   src/data/small-orbits.json                 <- per body, the ellipse it is on at a list of dates from 1898 to 2302
//                                                 (method: scripts/lib/small-body-fit.mjs, use: src/astro/smallbodies.js)
//   tests/fixtures/small-bodies-horizons.json  <- Horizons state vectors at fifteen dates that are not used in the
//                                                 fit (scripts/validate-small-bodies.mjs)
//
// The list of bodies is src/data/smallbodies.json (npm run fetch-data). Horizons' answers are cached in
// .cache/horizons/ (git-ignored, about 200 MB for a full run).
//
// Options:  --refresh        ignore the cache and download again
//           <id> [<id> ...]  only these bodies; the others keep their records
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { regularSamples, closePassages, passageSamples, samplesAt, statedUncertainty, sureYears, solutionHeader, spanOf, PROMISED } from './lib/small-body-samples.mjs';
import { fitSmallBody, toAu } from './lib/small-body-fit.mjs';
import { TEST_DATES } from './lib/moon-fit.mjs';
import { smallBodyPosition } from '../src/astro/smallbodies.js';
import { TDB_MINUS_UTC_DAYS } from '../src/astro/rotation.js';
import { AU_KM, DEG } from '../src/astro/constants.js';
import { civilToJd } from '../src/astro/time.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'src', 'data', 'small-orbits.json');
const FIXTURE = resolve(ROOT, 'tests', 'fixtures', 'small-bodies-horizons.json');

/**
 * Largest error allowed at any Horizons sample, degrees as seen from the Sun. Far worlds get a finer figure: they
 * move so slowly that a small angle is already a noticeable error of speed.
 */
const TOLERANCE = { dwarf: 0.002, asteroid: 0.01, trojan: 0.01, centaur: 0.01, neo: 0.02, comet: 0.02 };
const toleranceOf = (b) => ({ ceres: 0.01, 'hale-bopp': 0.004 }[b.id] ?? TOLERANCE[b.category]);

/** Check dates (JD TDB): the ten of the moons' check across 2000 to 2200, and five more out to the ends. */
const CHECK_DATES = [
  ...TEST_DATES, civilToJd(1900, 1, 1, 6), civilToJd(1950, 7, 1, 6), civilToJd(2187, 3, 14, 6, 42), civilToJd(2250, 5, 1, 6), civilToJd(2299, 12, 31, 6),
].sort((a, b) => a - b);

const args = process.argv.slice(2), refresh = args.includes('--refresh'), only = args.filter((a) => !a.startsWith('--'));
const { bodies } = JSON.parse(await readFile(resolve(ROOT, 'src', 'data', 'smallbodies.json'), 'utf8'));
const old = existsSync(OUT) ? JSON.parse(await readFile(OUT, 'utf8')) : { bodies: {} };
const oldFix = existsSync(FIXTURE) ? JSON.parse(await readFile(FIXTURE, 'utf8')) : { bodies: {} };
const records = {}, reference = {}, failures = [];

for (const b of bodies) {
  if (only.length && !only.includes(b.id)) { records[b.id] = old.bodies[b.id]; reference[b.id] = oldFix.bodies[b.id]; continue; }
  try {
    const opts = { refresh };
    const head = b.id === 'pluto' ? { ref: 'DE441' } : await solutionHeader(b, opts);
    const regular = await regularSamples(b, opts), sets = [regular], passages = closePassages(b, regular);
    for (const p of passages) {
      const rows = await passageSamples(b, p, opts);
      // a pass that a reader may want to watch (Apophis and Earth, 2029): eight times finer than the rest
      sets.push(p.distAu < 0.01 ? rows.map((s) => ({ ...s, w: 8 })) : rows);
    }
    const samples = toAu(...sets);
    const { model, fit } = fitSmallBody(b, samples, toleranceOf(b), console.log);
    // check dates outside what Horizons covers (Bennu) stay empty
    const span = spanOf(b), covered = CHECK_DATES.filter((jd) => jd > span.start && jd < span.start + span.days);
    const check = await samplesAt(b, covered, opts);
    if (check.length !== covered.length) throw new Error(`${check.length} of ${covered.length} check dates`);
    const at = (rows) => CHECK_DATES.map((jd) => (covered.includes(jd) ? rows[covered.indexOf(jd)] : null));
    const stated = b.id === 'pluto' || b.id === 'bennu' ? null : await statedUncertainty(b, covered, opts);
    const sigma = stated && at(stated);
    // (the asteroids, trojans and dwarf planets are known to a few thousandths of a degree at worst: see `sigmaDeg`)
    const loose = ['neo', 'comet', 'centaur'].includes(b.category) && b.id !== 'bennu';
    const sure = b.id === 'bennu' ? [null, 2135] : loose ? await sureYears(b, opts) : [null, null];
    const errs = check.map((s) => {
      const r = smallBodyPosition(model, s.jd - TDB_MINUS_UTC_DAYS), t = s.r.map((x) => x / AU_KM);
      return Math.hypot(r[0] - t[0], r[1] - t[1], r[2] - t[2]) / Math.hypot(...t) / DEG;
    });
    records[b.id] = {
      ...model, solution: head.ref, sure,
      fit: { worstDeg: Number(fit.worstDeg.toFixed(4)), rmsDeg: Number(fit.rmsDeg.toFixed(4)), worstSpeedMs: Number(fit.worstSpeedMs.toFixed(1)) },
    };
    reference[b.id] = { solution: head.ref, r: at(check.map((s) => s.r.map((x) => Math.round(x)))), v: at(check.map((s) => s.v.map((x) => Number(x.toFixed(6))))), sigmaDeg: sigma };
    console.log(`ok   ${b.id.padEnd(22)} ${String(fit.knots).padStart(4)} dates, ${String(JSON.stringify(model).length).padStart(6)} bytes, worst ${fit.worstDeg.toFixed(4)} deg, rms ${fit.rmsDeg.toFixed(4)}, speed ${fit.worstSpeedMs.toFixed(1)} m/s, check dates ${Math.max(...errs).toFixed(4)}${passages.length ? `, ${passages.length} close passage(s)` : ''}${sigma ? `` : ', no covariance'}, sure ${JSON.stringify(sure)}`);
  } catch (err) {
    failures.push(`${b.id}: ${err.message}`);
    console.log(`FAIL ${b.id}: ${err.message}`);
    if (old.bodies[b.id]) { records[b.id] = old.bodies[b.id]; reference[b.id] = oldFix.bodies[b.id]; }
  }
}
const fetchedAt = new Date().toISOString();
await writeFile(OUT, JSON.stringify({
  source: 'JPL Horizons API (https://ssd.jpl.nasa.gov/api/horizons.api): heliocentric state vectors, ecliptic J2000, DE441 with the 16 largest asteroids; Pluto is the barycentre of its system',
  note: 'Format: see src/astro/smallbodies.js. sure: the years between which JPL itself states an uncertainty under 0.5 degrees (null at an end: to the end of 1900 to 2300; null for the pair: none stated). fit: worst and rms distance from Horizons over 1900 to 2300, in degrees as seen from the Sun, and the worst speed error.',
  fetchedAt, promised: PROMISED, bodies: records,
}).replace(/("[a-z0-9-]+":\{"(?:x|parts)":)/g, '\n$1') + '\n');
await mkdir(dirname(FIXTURE), { recursive: true });
await writeFile(FIXTURE, JSON.stringify({
  source: 'JPL Horizons state vectors relative to the Sun, ecliptic J2000, km and km/s, at dates not used in the fit; sigmaDeg: JPL\'s own 1-sigma uncertainty across the line of sight, degrees seen from the Sun (null: the orbit solution states none)',
  fetchedAt, jdTdb: CHECK_DATES, bodies: reference,
}).replace(/("[a-z0-9-]+":\{"solution":)/g, '\n$1') + '\n');
console.log(`Wrote ${Object.keys(records).length} orbits.${failures.length ? `\n${failures.length} failure(s):\n  ${failures.join('\n  ')}` : ''}`);
