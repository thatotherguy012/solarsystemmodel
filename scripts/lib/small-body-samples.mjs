// JPL Horizons state vectors of the catalogue's named small bodies, for measuring and fitting them.
//
// Every body is sampled at a regular step across SPAN (a little more than 1900 to 2300, so that the fitted span has
// clean ends), relative to the Sun's centre, ecliptic J2000. Where a body passes close to a planet its path bends
// within hours, so those passages are sampled again at a finer step (`closePassages`). Responses are cached in
// .cache/horizons/ (git-ignored).
import { horizonsVectors, horizonsVectorsAt, horizonsText } from './horizons.mjs';
import { planetState, PLANET_ELEMENTS } from '../../src/astro/planets.js';
import { AU_KM } from '../../src/astro/constants.js';
import { TDB_MINUS_UTC_DAYS } from '../../src/astro/rotation.js';
import { civilToJd, jdToCivil } from '../../src/astro/time.js';

/** First sample (JD TDB, 1898-11-05) and length: 144 x 1024 days, to 2302-07-28. All knots lie on this grid. */
export const SPAN = { start: 2414600.5, days: 144 * 1024 };
/** The span the app promises (TDB dates): 1900-01-01 to 2300-01-01. */
export const PROMISED = [civilToJd(1900, 1, 1), civilToJd(2300, 1, 1)];

/**
 * The span of one body. Bennu's path in Horizons is a fixed product of the OSIRIS-REx mission that ends on 2135-09-30,
 * five days after Bennu passes Earth closer than the Moon: nobody can say yet where that pass sends it.
 */
export const spanOf = (b) => (b.id === 'bennu' ? { start: civilToJd(2135, 9, 28) - 84 * 1024, days: 84 * 1024 } : SPAN);

/** Sampling step in days per category (a power of two). */
const STEP = { dwarf: 32, asteroid: 16, trojan: 16, centaur: 16, neo: 8, comet: 8 };
export const stepOf = (b) => (b.id === 'ceres' ? 16 : STEP[b.category]);

/**
 * Horizons target of a catalogue record. Pluto is the barycentre of its system (code 9): the app's Pluto carries no
 * 6.4-day wobble round that point (2,100 km), and neither did the ellipse it replaces.
 */
export function horizonsTarget(b) {
  if (b.id === 'pluto') return '9';
  if (b.category !== 'comet') return `${b.designation.match(/^\d+/)[0]};`;
  // periodic comets have one orbit solution per return; CAP asks for the current one, NOFRAG leaves out fragments
  const des = b.designation.match(/^(\d+P|C\/\d+ [A-Z]\d+)/)[1];
  return `DES=${des};CAP;NOFRAG;`;
}

/** Regular samples across SPAN: [{ jd (TDB), r (km), v (km/s) }]. */
export function regularSamples(b, opts = {}) {
  return horizonsVectors(horizonsTarget(b), 10, `JD${spanOf(b).start}`, `JD${spanOf(b).start + spanOf(b).days}`, `${stepOf(b)} d`, opts);
}

/** State vectors at chosen dates (JD TDB). */
export const samplesAt = (b, jds, opts = {}) => horizonsVectorsAt(horizonsTarget(b), 10, jds, opts);

const PLANETS = ['mercury', 'venus', 'emb', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'];
/** GM of each planet system, km^3/s^2. */
const GM = { mercury: 22031.9, venus: 324858.6, emb: 403503.2, mars: 42828.4, jupiter: 126712764, saturn: 37940585, uranus: 5794556, neptune: 6836527 };

/**
 * Passages so close to a planet that the regular step does not resolve the bend in the path.
 * @returns {{planet:string, jd:number, distAu:number, bendKmS:number, from:number, days:number, step:number}[]}
 */
export function closePassages(b, samples) {
  const step = stepOf(b), span = spanOf(b), out = [];
  for (const key of PLANETS) {
    const reach = PLANET_ELEMENTS[key].el[0] * 0.25; // nothing farther than this can bend a path sharply
    const n = samples.length, d = new Float64Array(n).fill(Infinity);
    for (let k = 0; k < n; k++) {
      const r = samples[k].r.map((x) => x / AU_KM), rn = Math.hypot(...r);
      if (Math.abs(rn - PLANET_ELEMENTS[key].el[0]) > reach + 0.25 * PLANET_ELEMENTS[key].el[0]) continue;
      const p = planetState(key, samples[k].jd - TDB_MINUS_UTC_DAYS).r;
      d[k] = Math.hypot(r[0] - p[0], r[1] - p[1], r[2] - p[2]);
    }
    for (let k = 1; k < n - 1; k++) {
      if (!(d[k] <= d[k - 1] && d[k] < d[k + 1])) continue;
      // closest point of the straight relative path through this sample
      const s = samples[k], p = planetState(key, s.jd - TDB_MINUS_UTC_DAYS);
      const rel = s.r.map((x, i) => x - p.r[i] * AU_KM), rv = s.v.map((x, i) => x - (p.v[i] * AU_KM) / 86400);
      const v2 = rv.reduce((a, x) => a + x * x, 0), v = Math.sqrt(v2);
      const tc = Math.max(-step, Math.min(step, -rel.reduce((a, x, i) => a + x * rv[i], 0) / v2 / 86400));
      const dmin = Math.max(2e4, Math.hypot(...rel.map((x, i) => x + rv[i] * tc * 86400)));
      const bend = Math.min(v, (2 * GM[key]) / (dmin * v)); // km/s, impulse approximation
      if (bend * (step / 2) * 86400 < 2000) continue; // under 2000 km of sideways error inside one step
      const time = dmin / v / 86400; // days it takes to pass
      if (time > 3 * step) continue; // slow and wide: the regular samples follow the bend
      const fine = Math.max(1 / 16, Math.min(step / 2, 2 ** Math.floor(Math.log2(time / (bend > 5 ? 8 : 2)))));
      const half = Math.max(2 * step, Math.ceil((24 * time) / step) * step);
      const from = Math.max(span.start, s.jd - Math.min(half, 64 * step)), to = Math.min(span.start + span.days, s.jd + Math.min(half, 64 * step));
      out.push({ planet: key, jd: s.jd + tc, distAu: dmin / AU_KM, bendKmS: bend, from, days: to - from, step: fine });
    }
  }
  return out.sort((a, c) => a.jd - c.jd);
}

/** Fine samples of one passage. Horizons takes whole units only, so fractions of a day are asked for in minutes. */
export async function passageSamples(b, p, opts = {}) {
  const step = p.step >= 1 ? `${p.step} d` : `${p.step * 1440} m`;
  return horizonsVectors(horizonsTarget(b), 10, `JD${p.from}`, `JD${p.from + p.days}`, step, opts);
}

/**
 * JPL's own 1-sigma position uncertainty at chosen dates (JD TDB), as an angle seen from the Sun (degrees).
 * Null for a body whose orbit solution carries no covariance.
 */
export async function statedUncertainty(b, jds, opts = {}) {
  const text = await horizonsText({
    OBJ_DATA: 'NO', MAKE_EPHEM: 'YES', EPHEM_TYPE: 'VECTORS', REF_PLANE: 'ECLIPTIC', REF_SYSTEM: 'ICRF', OUT_UNITS: 'KM-S', VEC_TABLE: '2r', VEC_CORR: 'NONE', CSV_FORMAT: 'YES',
    COMMAND: horizonsTarget(b), CENTER: '500@10', TLIST: jds.map((x) => x.toFixed(6)).join(' '),
  }, { ...opts, label: `unc-${b.id}` });
  const body = text.slice(text.indexOf('$$SOE') + 5, text.indexOf('$$EOE'));
  const rows = body.split('\n').map((l) => l.split(',').map((x) => x.trim())).filter((c) => c.length > 13);
  if (!rows.length || rows.some((c) => c[8] === 'n.a.')) return null;
  return rows.map((c) => {
    const r = Math.hypot(Number(c[2]), Number(c[3]), Number(c[4]));
    return Number(((Math.hypot(Number(c[9]), Number(c[10])) / r) * (180 / Math.PI)).toPrecision(3));
  });
}

/** A stated uncertainty above this (1 sigma, degrees seen from the Sun) counts as "JPL does not know". */
export const UNSURE_DEG = 0.5;

/**
 * JPL's own 1-sigma uncertainty every 180 days over the promised span: [{ jd (TDB), deg (seen from the Sun), km,
 * days (km divided by the speed: how early or late the body may be on its path) }]; null when none is stated.
 */
export async function uncertaintyRows(b, opts = {}) {
  const text = await horizonsText({
    OBJ_DATA: 'NO', MAKE_EPHEM: 'YES', EPHEM_TYPE: 'VECTORS', REF_PLANE: 'ECLIPTIC', REF_SYSTEM: 'ICRF', OUT_UNITS: 'KM-S', VEC_TABLE: '2r', VEC_CORR: 'NONE', CSV_FORMAT: 'YES',
    COMMAND: horizonsTarget(b), CENTER: '500@10', START_TIME: `JD${PROMISED[0]}`, STOP_TIME: `JD${PROMISED[1]}`, STEP_SIZE: '180 d',
  }, { ...opts, label: `sure-${b.id}` });
  const rows = text.slice(text.indexOf('$$SOE') + 5, text.indexOf('$$EOE')).split('\n').map((l) => l.split(',').map((x) => x.trim())).filter((c) => c.length > 13);
  if (!rows.length || rows[0][8] === 'n.a.') return null;
  return rows.map((row) => {
    const c = row.map(Number), km = Math.hypot(c[8], c[9], c[10]);
    return { jd: c[0], deg: (Math.hypot(c[9], c[10]) / Math.hypot(c[2], c[3], c[4])) * (180 / Math.PI), km, days: km / Math.hypot(c[5], c[6], c[7]) / 86400 };
  });
}

/**
 * The years between which JPL itself is sure of the body's place: that uncertainty stays under UNSURE_DEG.
 * [null, null] = sure over the whole promised span; null = the solution states no uncertainty.
 */
export async function sureYears(b, opts = {}) {
  const rows = await uncertaintyRows(b, opts);
  if (!rows) return null;
  let from = null, to = null;
  for (const { jd, deg } of rows) {
    if (!(deg > UNSURE_DEG)) continue;
    const year = jdToCivil(jd).year;
    if (jd < 2461000) from = year + 1; else if (to === null) to = year;
  }
  return [from, to];
}

/** Horizons' own account of the orbit solution: record, solution date, observations. */
export async function solutionHeader(b, opts = {}) {
  const text = await horizonsText({ COMMAND: horizonsTarget(b), OBJ_DATA: 'YES', MAKE_EPHEM: 'NO' }, { ...opts, label: `hdr-${b.id}` });
  const m = text.match(/Rec #:\s*(\d+).*?Soln\.date:\s*(\S+)\s*# obs:\s*(.+?)\s*$/m);
  const ref = text.match(/soln ref\.=\s*([^,\n]+)/i);
  return { rec: m?.[1] ?? null, date: m?.[2] ?? null, obs: m?.[3] ?? null, ref: ref?.[1]?.trim() ?? null, text };
}
