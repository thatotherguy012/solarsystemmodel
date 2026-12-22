// Fetch small-body and moon orbital data from JPL and bake it into src/data/*.json.
// Run: npm run fetch-data   (Node 22+, uses global fetch). Never used at runtime.
//
//   src/data/smallbodies.json  <- JPL SBDB API (osculating heliocentric elements + physical params)
//   src/data/moons.json        <- JPL Horizons API: a long-term mean orbit for every moon, fitted to Horizons state
//                                 vectors over the dates Horizons covers (scripts/lib/moon-fit.mjs; the model is
//                                 src/astro/satellites.js). Needs src/data/rotation.json (npm run fetch-rotation).
//   tests/fixtures/moons-horizons.json <- Horizons positions at ten dates across 2000-2200 (scripts/validate-moons.mjs)
//
// Options:
//   --moons     only the moons (smallbodies.json is left alone)
//   --sizes     no download: apply the MEASURED_SIZES table and the size-provenance fields to the existing
//               smallbodies.json (orbits untouched)
//   --small     only the small bodies
//   --refresh   ignore the Horizons cache in .cache/horizons/ and download again
//
// Requests are made sequentially, ~250-350 ms apart. Individual failures are logged and skipped; a moon whose fit
// fails keeps its previous record. The script always writes whatever it obtained.
import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { horizonsHeader } from './lib/horizons.mjs';
import { fitMoon, referencePositions, toSamples, modelPosition, TEST_DATES } from './lib/moon-fit.mjs';
import { planetState } from '../src/astro/planets.js';
import rotationData from '../src/data/rotation.json' with { type: 'json' };

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = resolve(ROOT, 'src', 'data');
const DELAY_MS = 250;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** [sstr, display name] per category (DESIGN.md §3.1). */
const SMALL_BODIES = {
  dwarf: [
    ['Pluto', 'Pluto'], ['1', 'Ceres'], ['136199', 'Eris'], ['136108', 'Haumea'], ['136472', 'Makemake'],
    ['225088', 'Gonggong'], ['50000', 'Quaoar'], ['90377', 'Sedna'], ['90482', 'Orcus'],
  ],
  asteroid: [
    ['2', 'Pallas'], ['3', 'Juno'], ['4', 'Vesta'], ['5', 'Astraea'], ['6', 'Hebe'], ['7', 'Iris'], ['8', 'Flora'],
    ['9', 'Metis'], ['10', 'Hygiea'], ['15', 'Eunomia'], ['16', 'Psyche'], ['19', 'Fortuna'], ['21', 'Lutetia'],
    ['24', 'Themis'], ['29', 'Amphitrite'], ['31', 'Euphrosyne'], ['52', 'Europa'], ['65', 'Cybele'],
    ['87', 'Sylvia'], ['88', 'Thisbe'], ['107', 'Camilla'], ['121', 'Hermione'], ['216', 'Kleopatra'],
    ['243', 'Ida'], ['253', 'Mathilde'], ['324', 'Bamberga'], ['511', 'Davida'], ['532', 'Herculina'],
    ['704', 'Interamnia'], ['951', 'Gaspra'],
  ],
  trojan: [['588', 'Achilles'], ['624', 'Hektor'], ['617', 'Patroclus'], ['884', 'Priamus']],
  neo: [
    ['433', 'Eros'], ['1036', 'Ganymed'], ['1566', 'Icarus'], ['1862', 'Apollo'], ['1221', 'Amor'],
    ['3200', 'Phaethon'], ['3753', 'Cruithne'], ['4179', 'Toutatis'], ['25143', 'Itokawa'], ['65803', 'Didymos'],
    ['99942', 'Apophis'], ['101955', 'Bennu'], ['162173', 'Ryugu'], ['2062', 'Aten'],
  ],
  centaur: [['2060', 'Chiron'], ['10199', 'Chariklo'], ['944', 'Hidalgo'], ['5145', 'Pholus']],
  comet: [
    ['1P', 'Halley'], ['2P', 'Encke'], ['9P', 'Tempel 1'], ['67P', 'Churyumov-Gerasimenko'], ['81P', 'Wild 2'],
    ['103P', 'Hartley 2'], ['109P', 'Swift-Tuttle'], ['C/1995 O1', 'Hale-Bopp'], ['46P', 'Wirtanen'],
    ['55P', 'Tempel-Tuttle'], ['21P', 'Giacobini-Zinner'], ['19P', 'Borrelly'],
  ],
};

/**
 * Moons: [Horizons id, name, Horizons centre, parent app id, locked].
 * `locked` moons keep one face to their planet: their mean longitude is tied to their IAU rotation model, so they
 * stay locked at any date. The six others are fitted freely.
 */
const MOONS = [
  [401, 'Phobos', 499, 'mars', true], [402, 'Deimos', 499, 'mars', true],
  [501, 'Io', 599, 'jupiter', true], [502, 'Europa', 599, 'jupiter', true], [503, 'Ganymede', 599, 'jupiter', true],
  [504, 'Callisto', 599, 'jupiter', true], [505, 'Amalthea', 599, 'jupiter', true], [506, 'Himalia', 599, 'jupiter', false],
  [601, 'Mimas', 699, 'saturn', true], [602, 'Enceladus', 699, 'saturn', true], [603, 'Tethys', 699, 'saturn', true],
  [604, 'Dione', 699, 'saturn', true], [605, 'Rhea', 699, 'saturn', true], [606, 'Titan', 699, 'saturn', true],
  [607, 'Hyperion', 699, 'saturn', false], [608, 'Iapetus', 699, 'saturn', true], [609, 'Phoebe', 699, 'saturn', false],
  [705, 'Miranda', 799, 'uranus', true], [701, 'Ariel', 799, 'uranus', true], [702, 'Umbriel', 799, 'uranus', true],
  [703, 'Titania', 799, 'uranus', true], [704, 'Oberon', 799, 'uranus', true],
  [801, 'Triton', 899, 'neptune', true], [802, 'Nereid', 899, 'neptune', false], [808, 'Proteus', 899, 'neptune', true],
  // Nix and Hydra orbit the Pluto-Charon barycentre (centre code 9): about Pluto itself their path is a wobbling
  // loop, not an ellipse. They are fitted about the barycentre and the app adds the barycentre's offset from Pluto.
  [901, 'Charon', 999, 'pluto', true], [902, 'Nix', 9, 'pluto', false], [903, 'Hydra', 9, 'pluto', false],
];
/** First and last full year of each satellite ephemeris in Horizons (probed 2026-12-21). */
const COVERAGE = { mars: [1601, 2599], jupiter: [1601, 2599], saturn: [1751, 2249], uranus: [1601, 2399], neptune: [1801, 2199], pluto: [1801, 2199] };
const COVERAGE_OVERRIDE = { himalia: [1801, 2198] };
/** Approximate orbital periods (days) of the free moons, only used to choose a sampling step. */
const FREE_PERIODS = { himalia: 250.56, hyperion: 21.28, phoebe: 550.3, nereid: 360.13, nix: 24.85, hydra: 38.2 };
/** GM of the moons' centres, km^3/s^2 (catalog values; Pluto from SMALL_PHYS below). */
const PARENT_GM = { mars: 42828.37, jupiter: 126686534, saturn: 37931187, uranus: 5793939, neptune: 6836529, pluto: 869.6 };
const PLANET_KEYS = { mars: 'mars', jupiter: 'jupiter', saturn: 'saturn', uranus: 'uranus', neptune: 'neptune' };
/**
 * IAU prime-meridian terms (index into the kernel's NUT_PREC_PM list) that the fit replaces with its own.
 * Mimas: term 5 (S5, -44.85 deg) is the Mimas-Tethys libration. Its IAU period and amplitude differ from Horizons
 * enough that patching it needs two large, nearly cancelling sinusoids; fitting the libration afresh gives one clean
 * term (43.4 deg, 70.6 yr) that behaves outside the fitted span.
 */
const DROP_PM_TERMS = { mimas: [4] };

/** Fallback physical data for moons: name -> [radius km, GM km^3/s^2 | null] (DESIGN.md §3.4). */
const MOON_PHYS = {
  Phobos: [11.1, 0.0007], Deimos: [6.2, 0.0001], Io: [1821.6, 5959.9], Europa: [1560.8, 3202.7],
  Ganymede: [2634.1, 9887.8], Callisto: [2410.3, 7179.3], Amalthea: [83.5, null], Himalia: [85, null],
  Mimas: [198.2, 2.5], Enceladus: [252.1, 7.2], Tethys: [531.1, 41.2], Dione: [561.4, 73.1], Rhea: [763.8, 153.9],
  Titan: [2574.7, 8978.1], Hyperion: [135, null], Iapetus: [734.5, 120.5], Phoebe: [106.5, null],
  Miranda: [235.8, 4.4], Ariel: [578.9, 86.4], Umbriel: [584.7, 81.5], Titania: [788.4, 228.2], Oberon: [761.4, 192.4],
  Triton: [1353.4, 1427.6], Nereid: [170, null], Proteus: [210, null],
  Charon: [606, 105.9], Nix: [25, null], Hydra: [27, null],
};
/** Fallback physical data for small bodies that SBDB lacks. */
const SMALL_PHYS = { pluto: { radiusKm: 1188.3, gmKm3S2: 869.6, source: 'Nimmo et al. (2017), Icarus 287, 12 (New Horizons): mean radius 1188.3 ± 1.6 km' } };

/**
 * Measured sizes. SBDB has no diameter for these seven, and the fallback (size from the absolute magnitude H with an
 * assumed 10% reflectivity) is far too large for bright, icy worlds: it drew Eris bigger than Mars.
 * `radiusKm` is the mean (volume-equivalent) radius; `semiAxesKm` an ellipsoid, where one has been measured.
 * Each figure was checked against its publication on 2026-12-22.
 */
const MEASURED_SIZES = {
  eris: { radiusKm: 1163, source: 'Sicardy et al. (2011), Nature 478, 493: stellar occultation, radius 1163 ± 6 km' },
  makemake: { radiusKm: 715, source: 'Ortiz et al. (2012), Nature 491, 566: stellar occultation, 1430 ± 9 by 1502 ± 45 km; Brown (2013), ApJ 767, L7: mean radius 715 ± 7 km' },
  haumea: { radiusKm: 798, semiAxesKm: [1161, 852, 513], source: 'Ortiz et al. (2017), Nature 550, 219: stellar occultation, ellipsoid semi-axes 1161 ± 30, 852 ± 4, 513 ± 16 km (volume-equivalent radius 798 km)' },
  gonggong: { radiusKm: 615, source: 'Kiss et al. (2019), Icarus 334, 3: diameter 1230 ± 50 km (thermal emission and the orbit of its moon Xiangliu)' },
  quaoar: { radiusKm: 555, source: 'Braga-Ribas et al. (2013), ApJ 773, 26: stellar occultation, equivalent radius 555 ± 2.5 km' },
  sedna: { radiusKm: 498, source: 'Pál et al. (2012), A&A 541, L6 (Herschel): diameter 995 ± 80 km' },
  orcus: { radiusKm: 455, source: 'Brown & Butler (2018), AJ 156, 164 (ALMA): diameter 910 +50/-40 km' },
};
/** Reflectivity assumed when SBDB has neither a diameter nor an albedo. */
const ASSUMED_ALBEDO = { comet: 0.04, other: 0.10 };

/** Size from the absolute magnitude H and a geometric albedo p (km, radius). */
const radiusFromH = (H, p) => (1329 / Math.sqrt(p)) * Math.pow(10, -H / 5) / 2;

/**
 * Final radius and its provenance for a small-body record.
 * @returns {{radiusKm:number, radiusSource:'measured'|'sbdb'|'estimated', radiusNote:string, semiAxesKm?:number[]}}
 */
function sizeOf(id, category, { diameter, H, albedo }) {
  const m = MEASURED_SIZES[id];
  if (m) return { radiusKm: m.radiusKm, radiusSource: 'measured', radiusNote: m.source, ...(m.semiAxesKm ? { semiAxesKm: m.semiAxesKm } : {}) };
  if (diameter) return { radiusKm: round(diameter / 2, 5), radiusSource: 'sbdb', radiusNote: 'JPL Small-Body Database diameter' };
  const fb = SMALL_PHYS[id];
  if (fb?.radiusKm) return { radiusKm: fb.radiusKm, radiusSource: 'measured', radiusNote: fb.source };
  const assumed = ASSUMED_ALBEDO[category === 'comet' ? 'comet' : 'other'];
  if (H !== null && H !== undefined) {
    return {
      radiusKm: round(radiusFromH(H, albedo ?? assumed), 5), radiusSource: 'estimated',
      radiusNote: albedo != null ? `Estimated from brightness (H = ${H}) and its measured albedo ${albedo}` : `Estimated from brightness (H = ${H}) assuming it reflects ${assumed * 100}% of the light; the real size may differ by a factor of two`,
    };
  }
  return { radiusKm: category === 'comet' ? 2 : 5, radiusSource: 'estimated', radiusNote: 'No size or brightness data: a placeholder size' };
}

/** "Tempel 1" -> "tempel-1" */
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};
const round = (x, digits) => (x === null ? null : Number(x.toPrecision(digits)));

async function fetchWithRetry(url, tries = 2) {
  let lastErr;
  for (let k = 0; k < tries; k++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'solar-system-model/0.1 (fetch-data script)' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      lastErr = err;
      await sleep(1000);
    }
  }
  throw lastErr;
}

async function fetchSmallBody(sstr, name, category, usedIds) {
  const url = `https://ssd-api.jpl.nasa.gov/sbdb.api?sstr=${encodeURIComponent(sstr)}&phys-par=1&full-prec=1`;
  const json = JSON.parse(await fetchWithRetry(url));
  if (!json.orbit || !json.object) throw new Error(`unexpected response (${json.code || ''} ${json.message || 'no orbit'})`);
  const el = {};
  for (const e of json.orbit.elements) el[e.name] = num(e.value);
  const phys = {};
  for (const p of json.phys_par || []) phys[p.name] = p.value;

  let id = slug(name);
  if (usedIds.has(id)) id = slug(`${name} ${sstr}`); // e.g. asteroid 52 Europa vs. Jupiter's Europa
  const displayName = usedIds.has(slug(name)) ? `${name} (${sstr})` : name;
  usedIds.add(id);

  const H = num(phys.H) ?? num(phys.M2); // comets: nuclear magnitude as a proxy
  let albedo = num(phys.albedo);
  const diameter = num(phys.diameter);
  const size = sizeOf(id, category, { diameter, H, albedo });
  let gm = num(phys.GM);
  const fb = SMALL_PHYS[id];
  if (fb && gm === null) gm = fb.gmKm3S2;
  const periodDays = el.per ?? (el.n ? 360 / el.n : null);
  return {
    id,
    name: displayName,
    designation: json.object.fullname,
    category,
    orbitClass: json.object.orbit_class?.name ?? null,
    epochJd: num(json.orbit.epoch),
    elements: {
      a: el.a, e: el.e, iDeg: el.i, omDeg: el.om, wDeg: el.w, maDeg: el.ma,
      periodDays, q: el.q, tp: el.tp,
    },
    ...size,
    gmKm3S2: gm,
    rotationHours: num(phys.rot_per),
    albedo,
    H,
  };
}

/** Radius (km) and GM (km^3/s^2) from a Horizons object-data header, with the fallback table. */
function physicalData(header, name) {
  let radiusKm = null;
  // Radius: prefer "Mean radius (km) = x"; accept "Radius (km) = x" unless it is triaxial ("a x b x c").
  const mr = header.match(/Mean radius \(km\)\s*=\s*([0-9.]+)/i);
  if (mr) radiusKm = Number(mr[1]);
  else {
    const r2 = header.match(/Radius \(km\)\s*=\s*([0-9.]+)(\s*x\s*[0-9.]+)?/i);
    if (r2 && !r2[2]) radiusKm = Number(r2[1]);
  }
  const gmMatch = header.match(/GM\s*\(km\^3\/s\^2\)\s*=\s*([0-9.]+(?:[eE][-+]?\d+)?)/);
  let gm = gmMatch ? Number(gmMatch[1]) : null;
  const fb = MOON_PHYS[name];
  if (!(radiusKm > 0)) radiusKm = fb ? fb[0] : 10;
  if (!(gm > 0)) gm = fb ? fb[1] : null;
  return { radiusKm, gmKm3S2: gm };
}

/** Unit normal of a parent's heliocentric orbit (ecliptic J2000). */
function parentOrbitPole(parent, small) {
  const key = PLANET_KEYS[parent];
  if (key) {
    const s = planetState(key, 2451545.0);
    const h = [s.r[1] * s.v[2] - s.r[2] * s.v[1], s.r[2] * s.v[0] - s.r[0] * s.v[2], s.r[0] * s.v[1] - s.r[1] * s.v[0]];
    const n = Math.hypot(...h);
    return h.map((x) => x / n);
  }
  const el = small.find((b) => b.id === parent)?.elements;
  if (!el) return [0, 0, 1];
  const i = el.iDeg * Math.PI / 180, om = el.omDeg * Math.PI / 180;
  return [Math.sin(i) * Math.sin(om), -Math.sin(i) * Math.cos(om), Math.cos(i)];
}

async function fetchMoon([hid, name, center, parent, locked], small, refresh) {
  const id = slug(name);
  const phys = physicalData(await horizonsHeader(hid, { refresh }), name);
  const charonGm = MOON_PHYS.Charon[1];
  const barycentric = center === 9;
  const muKm = barycentric ? PARENT_GM.pluto + charonGm : PARENT_GM[parent] + (phys.gmKm3S2 ?? 0);
  const rot = rotationData.bodies[id];
  if (locked && !rot) throw new Error(`${name} is marked locked but rotation.json has no model for it`);
  const periodDays = locked ? 360 / Math.abs(rot.pm[1]) : FREE_PERIODS[id];
  const def = {
    hid, id, name, center, parent, locked, muKm, periodDays,
    coverage: COVERAGE_OVERRIDE[id] ?? COVERAGE[parent], orbitPole: parentOrbitPole(parent, small), dropPmTerms: DROP_PM_TERMS[id] ?? null,
  };
  const { model, fit } = await fitMoon(def, { refresh, log: (s) => console.log(s) });
  model.meanRateDegPerDay = Number((locked ? rot.pm[1] + (model.lonDriftDegPerDay ?? 0) : model.lonRateDegPerDay).toFixed(10));
  if (barycentric) {
    // position relative to Pluto = position about the barycentre + (Charon's share of the mass) x (Pluto -> Charon)
    model.center = 'barycenter';
    model.baryOf = 'charon';
    model.baryFraction = Number((charonGm / (PARENT_GM.pluto + charonGm)).toFixed(6));
  }
  // independent check at the ten test dates
  const refRows = await referencePositions(def, { refresh });
  const ref = toSamples(refRows.map((s) => ({ jd: s.jdTdb, r: s.rKm, v: [0, 0, 0] })), def);
  const errs = ref.map((s) => {
    const r = modelPosition({ ...model, id }, s).r;
    const c = (r[0] * s.r[0] + r[1] * s.r[1] + r[2] * s.r[2]) / (Math.hypot(...r) * Math.hypot(...s.r));
    return Math.acos(Math.max(-1, Math.min(1, c))) * 180 / Math.PI;
  });
  fit.testDatesMaxDeg = Number(Math.max(...errs).toFixed(4));
  return { record: { id, name, parent, horizonsId: hid, radiusKm: phys.radiusKm, gmKm3S2: phys.gmKm3S2, model, fit }, reference: refRows.map((s) => s.rKm) };
}

/**
 * --sizes: bring an existing smallbodies.json up to the current size rules without downloading anything.
 * Whether SBDB had a diameter is not stored, so it is inferred: a radius equal to the H-magnitude formula means
 * there was none.
 */
async function applySizes(path) {
  const doc = JSON.parse(await readFile(path, 'utf8'));
  let changed = 0;
  for (const b of doc.bodies) {
    const assumed = ASSUMED_ALBEDO[b.category === 'comet' ? 'comet' : 'other'];
    const formula = b.H != null ? round(radiusFromH(b.H, b.albedo ?? assumed), 5) : null;
    const hadDiameter = !(formula != null && Math.abs(formula - b.radiusKm) <= Math.abs(formula) * 2e-5) && !(b.H == null && (b.radiusKm === 2 || b.radiusKm === 5)) && !SMALL_PHYS[b.id] && b.radiusSource !== 'measured';
    const before = b.radiusKm;
    const size = sizeOf(b.id, b.category, { diameter: hadDiameter || b.radiusSource === 'sbdb' ? b.radiusKm * 2 : null, H: b.H, albedo: b.albedo });
    delete b.semiAxesKm;
    // keep the key order stable: size fields sit where radiusKm was
    const out = {};
    for (const [k, v] of Object.entries(b)) {
      if (k === 'radiusSource' || k === 'radiusNote') continue;
      if (k === 'radiusKm') Object.assign(out, size); else out[k] = v;
    }
    for (const k of Object.keys(b)) delete b[k];
    Object.assign(b, out);
    if (before !== b.radiusKm) { changed++; console.log(`${b.id.padEnd(12)} ${before} -> ${b.radiusKm} km  (${b.radiusNote})`); }
  }
  await writeFile(path, JSON.stringify(doc, null, 1) + '\n');
  const est = doc.bodies.filter((b) => b.radiusSource === 'estimated').map((b) => b.id);
  console.log(`Sizes applied: ${changed} changed; ${est.length} still estimated${est.length ? ' (' + est.join(', ') + ')' : ''}.`);
}

async function main() {
  const args = new Set(process.argv.slice(2));
  if (args.has('--sizes')) { await applySizes(resolve(OUT_DIR, 'smallbodies.json')); return; }
  const doSmall = args.has('--small') || !args.has('--moons');
  const doMoons = args.has('--moons') || !args.has('--small');
  const refresh = args.has('--refresh');
  await mkdir(OUT_DIR, { recursive: true });
  const failures = [];
  const meta = { source: '', fetchedAt: new Date().toISOString() };
  const smallPath = resolve(OUT_DIR, 'smallbodies.json'), moonsPath = resolve(OUT_DIR, 'moons.json');

  // Reserve ids used by natural bodies that are not small bodies so collisions get disambiguated.
  const usedIds = new Set(['sun', 'mercury', 'venus', 'earth', 'moon', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune',
    ...MOONS.map((m) => slug(m[1]))]);

  let small = existsSync(smallPath) ? JSON.parse(await readFile(smallPath, 'utf8')).bodies : [];
  if (doSmall) {
    console.log('--- Small bodies (JPL SBDB) ---');
    small = [];
    for (const [category, list] of Object.entries(SMALL_BODIES)) {
      for (const [sstr, name] of list) {
        try {
          const rec = await fetchSmallBody(sstr, name, category, usedIds);
          small.push(rec);
          console.log(`ok   ${category.padEnd(8)} ${rec.id.padEnd(24)} a=${rec.elements.a?.toFixed(4)} e=${rec.elements.e?.toFixed(4)} R=${rec.radiusKm} km`);
        } catch (err) {
          failures.push(`${sstr} (${name}): ${err.message}`);
          console.log(`FAIL ${category.padEnd(8)} ${sstr} (${name}): ${err.message}`);
        }
        await sleep(DELAY_MS);
      }
    }
    await writeFile(smallPath, JSON.stringify({ ...meta, source: 'JPL SBDB API (https://ssd-api.jpl.nasa.gov/sbdb.api)', bodies: small }, null, 1) + '\n');
    console.log(`Wrote ${small.length} small bodies.`);
  }

  if (doMoons) {
    console.log('--- Moons (JPL Horizons): fitting long-term mean orbits ---');
    const previous = existsSync(moonsPath) ? JSON.parse(await readFile(moonsPath, 'utf8')).moons : [];
    const moons = [], reference = {};
    for (const def of MOONS) {
      const id = slug(def[1]);
      console.log(`${def[1]} (${def[0]})${def[4] ? ', locked' : ', free'}`);
      try {
        const { record, reference: ref } = await fetchMoon(def, small, refresh);
        moons.push(record);
        reference[id] = ref;
        const f = record.fit;
        console.log(`ok   ${id.padEnd(10)} a=${record.model.aKm.toFixed(0)} km e=${record.model.e.toFixed(5)} rms ${f.rmsDeg} deg, worst ${f.maxDeg} deg, ten dates worst ${f.testDatesMaxDeg} deg${f.corrections.length ? ' [' + f.corrections.length + ' correction(s)]' : ''}`);
      } catch (err) {
        failures.push(`${def[0]} (${def[1]}): ${err.message}`);
        console.log(`FAIL ${def[0]} (${def[1]}): ${err.message}`);
        const old = previous.find((m) => m.id === id);
        if (old?.model) moons.push(old);
      }
    }
    await writeFile(moonsPath, JSON.stringify({
      ...meta,
      source: 'JPL Horizons API (https://ssd.jpl.nasa.gov/api/horizons.api): mean orbits fitted to state vectors relative to the parent, ecliptic J2000',
      note: 'model: see src/astro/satellites.js. Angles in degrees, rates in degrees per day from J2000 TDB, pole = unit vector of the reference plane (ecliptic J2000). fit: residuals against Horizons, degrees as seen from the planet.',
      moons,
    }, null, 1) + '\n');
    const fixture = resolve(ROOT, 'tests', 'fixtures', 'moons-horizons.json');
    await mkdir(dirname(fixture), { recursive: true });
    await writeFile(fixture, JSON.stringify({
      source: 'JPL Horizons state vectors relative to the parent body centre (Nix, Hydra: the Pluto system barycentre), ecliptic J2000, km',
      fetchedAt: meta.fetchedAt, jdTdb: TEST_DATES, moons: reference,
    }) + '\n');
    console.log(`Wrote ${moons.length} moons and the ten-date reference fixture.`);
  }
  if (failures.length) {
    console.log(`${failures.length} failure(s):\n  ${failures.join('\n  ')}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
