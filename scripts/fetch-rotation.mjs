// Fetch body-orientation constants from NAIF and bake them into src/data/rotation.json.
// Run: npm run fetch-rotation   (needs network access; never used at runtime)
//
// Source: NAIF generic planetary constants kernel pck00011.tpc, which carries the IAU WGCCRE 2015 report's
// pole and prime-meridian models, including the periodic ("nutation / precession") terms.
//   https://naif.jpl.nasa.gov/pub/naif/generic_kernels/pck/pck00011.tpc
//
// Model stored per body (SPICE conventions; T = Julian centuries, d = days, both from J2000 TDB):
//   RA  = ra[0]  + ra[1] T  + ra[2] T^2  + sum nutRa[i]  sin(angle_i)      degrees, ICRF
//   Dec = dec[0] + dec[1] T + dec[2] T^2 + sum nutDec[i] cos(angle_i)
//   W   = pm[0]  + pm[1] d  + pm[2] d^2  + sum nutPm[i]  sin(angle_i)
//   angle_i = system.angles[i][0] + [i][1] T (+ [i][2] T^2 where the system has quadratic terms)
// `radii` are the kernel's triaxial radii in km (equatorial a, b and polar c).
//
// The kernel has no orientation for a few catalog bodies. `SUPPLEMENT` below lists published spin periods
// (and a pole, where one has been measured) for them. Anything in the supplement is drawn with a made-up
// prime meridian, and the app marks such bodies "illustrative".
import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'src', 'data', 'rotation.json');
const CACHE = resolve(ROOT, '.cache', 'naif', 'pck00011.tpc');
const URL_PCK = 'https://naif.jpl.nasa.gov/pub/naif/generic_kernels/pck/pck00011.tpc';

/** NAIF body code -> app body id. */
const BODIES = {
  10: 'sun', 199: 'mercury', 299: 'venus', 399: 'earth', 301: 'moon', 499: 'mars', 401: 'phobos', 402: 'deimos',
  599: 'jupiter', 501: 'io', 502: 'europa', 503: 'ganymede', 504: 'callisto', 505: 'amalthea',
  699: 'saturn', 601: 'mimas', 602: 'enceladus', 603: 'tethys', 604: 'dione', 605: 'rhea', 606: 'titan', 608: 'iapetus', 609: 'phoebe',
  799: 'uranus', 701: 'ariel', 702: 'umbriel', 703: 'titania', 704: 'oberon', 705: 'miranda',
  899: 'neptune', 801: 'triton', 808: 'proteus', 999: 'pluto', 901: 'charon',
  2000001: 'ceres', 2000002: 'pallas', 2000004: 'vesta', 2000021: 'lutetia', 2000052: 'europa-52', 2000433: 'eros',
  2000511: 'davida', 2431010: 'ida', 9511010: 'gaspra', 2025143: 'itokawa',
  1000005: 'borrelly', 1000012: 'churyumov-gerasimenko', 1000093: 'tempel-1',
};

/**
 * Bodies the kernel has no orientation for. `periodHours` is the published sidereal spin period; `pole` (ICRF RA/Dec,
 * degrees) only where one has been measured. `chaotic` marks tumbling bodies whose orientation cannot be predicted.
 */
const SUPPLEMENT = {
  himalia: { periodHours: 7.7819, source: 'Pilcher, Mottola & Denk (2012), Icarus 219, 741: rotation period 7.7819 h' },
  hyperion: { periodHours: 13 * 24, chaotic: true, source: 'Chaotic tumbling (Wisdom, Peale & Mignard 1984; Cassini): no fixed period, about 13 days at Voyager 2' },
  nereid: { periodHours: 11.594, source: 'Kiss et al. (2016), MNRAS 457, 2908 (K2): rotation period 11.594 h' },
  nix: { periodHours: 43.9, source: 'Weaver et al. (2016), Science 351, aae0030 (New Horizons): 1.829 d, not synchronous' },
  hydra: { periodHours: 10.31, source: 'Weaver et al. (2016), Science 351, aae0030 (New Horizons): 0.4295 d, not synchronous' },
  haumea: { periodHours: 3.915341, pole: { ra: 285.1, dec: -10.6 }, source: 'Ortiz et al. (2017), Nature 550, 219: ring pole RA 285.1, Dec -10.6 (taken as the spin pole), period 3.915341 h' },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function download() {
  let lastErr;
  for (let k = 0; k < 3; k++) {
    try {
      const res = await fetch(URL_PCK, { headers: { 'User-Agent': 'solar-system-model (fetch-rotation script)' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      await mkdir(dirname(CACHE), { recursive: true });
      await writeFile(CACHE, text);
      return text;
    } catch (err) { lastErr = err; await sleep(1500); }
  }
  console.warn(`Download failed (${lastErr.message}); trying the cached copy at ${CACHE}`);
  return readFile(CACHE, 'latin1');
}

/** Parse the `\begindata` sections of a SPICE text kernel into { NAME: number[] } (later assignments win). */
export function parseTextKernel(text) {
  let data = '', inData = false;
  for (const line of text.split(/\r?\n/)) {
    const s = line.trim();
    if (s === '\\begindata') { inData = true; continue; }
    if (s === '\\begintext') { inData = false; continue; }
    if (inData) data += line + '\n';
  }
  const kv = {};
  const re = /([A-Z][A-Z0-9_]*)\s*=\s*(\([^)]*\)|[-+0-9.DEde]+)/g;
  let m;
  while ((m = re.exec(data))) {
    const nums = m[2].replace(/[()]/g, ' ').trim().split(/[\s,]+/).filter(Boolean).map((t) => Number(t.replace(/[Dd]/, 'e')));
    if (nums.every(Number.isFinite)) kv[m[1]] = nums;
  }
  return kv;
}

const trimZeros = (a) => { const out = (a ?? []).slice(); while (out.length && out[out.length - 1] === 0) out.pop(); return out; };

async function main() {
  const text = await download();
  const kv = parseTextKernel(text);
  const systems = {};
  for (const [k, v] of Object.entries(kv)) {
    const m = k.match(/^BODY(\d+)_NUT_PREC_ANGLES$/);
    if (!m) continue;
    const degree = kv[`BODY${m[1]}_MAX_PHASE_DEGREE`]?.[0] ?? 1;
    const width = degree + 1;
    const angles = [];
    for (let i = 0; i + width <= v.length; i += width) angles.push(v.slice(i, i + width));
    systems[m[1]] = { degree, angles };
  }
  const bodies = {};
  const missing = [];
  for (const [code, id] of Object.entries(BODIES)) {
    const p = (name) => kv[`BODY${code}_${name}`];
    if (!p('POLE_RA') || !p('POLE_DEC') || !p('PM')) { missing.push(`${id} (${code})`); continue; }
    const sys = Number(code) < 1000 ? String(Math.floor(Number(code) / 100)) : null;
    const rec = { naif: Number(code), ra: p('POLE_RA'), dec: p('POLE_DEC'), pm: p('PM') };
    const nutRa = trimZeros(p('NUT_PREC_RA')), nutDec = trimZeros(p('NUT_PREC_DEC')), nutPm = trimZeros(p('NUT_PREC_PM'));
    if (nutRa.length || nutDec.length || nutPm.length) {
      if (!sys || !systems[sys]) throw new Error(`${id}: periodic terms but no BODY${sys}_NUT_PREC_ANGLES`);
      Object.assign(rec, { system: sys, nutRa, nutDec, nutPm });
    }
    if (p('RADII')) rec.radii = p('RADII');
    bodies[id] = rec;
  }
  // Drop systems no listed body uses.
  const used = new Set(Object.values(bodies).map((b) => b.system).filter(Boolean));
  for (const k of Object.keys(systems)) if (!used.has(k)) delete systems[k];

  const doc = {
    source: 'NAIF generic PCK pck00011.tpc (IAU WGCCRE 2015 report)',
    url: URL_PCK,
    fetchedAt: new Date().toISOString(),
    note: 'RA, Dec, W in degrees. T = Julian centuries and d = days from J2000 TDB. Periodic terms: sin for RA and W, cos for Dec. See scripts/fetch-rotation.mjs.',
    systems, bodies, supplement: SUPPLEMENT,
  };
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify(doc, null, 1) + '\n');
  console.log(`Wrote ${OUT}: ${Object.keys(bodies).length} bodies, ${Object.keys(systems).length} systems with periodic terms, ${Object.keys(SUPPLEMENT).length} supplement entries.`);
  if (missing.length) console.log(`No orientation in the kernel for: ${missing.join(', ')}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error(err); process.exit(1); });
}
