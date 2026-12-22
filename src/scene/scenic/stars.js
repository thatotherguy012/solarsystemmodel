// The bright-star catalogue of the scenic sky, as plain numbers (no three.js, no DOM: importable in Node for tests).
//
// DATA. src/data/stars.json is the Yale Bright Star Catalogue, 5th revised edition (public domain), baked by
// scripts/fetch-stars.mjs: 9096 stars down to V = 7.96 (complete to about 6.5, the naked-eye limit), with J2000
// right ascension and declination, V magnitude, B-V colour and HR number, plus proper names for about 130 of them.
// Proper motion is ignored: positions are for the year 2000 (Arcturus, the fastest bright star, is 0.12 degrees
// away from there by 2187).
//
// FRAMES. The catalogue is equatorial J2000; the app's scene axes are ecliptic J2000 (x toward the equinox,
// z = ecliptic north). Directions returned here are in the app's axes, turned with the same
// equatorialToEcliptic() the rest of the app uses.
//
// COLOUR. B-V -> effective temperature (Ballesteros 2012) -> chromaticity of a black body at that temperature
// (Kim et al. 2002 fit to the Planckian locus) -> linear sRGB, white-balanced so a star like the Sun is white (what
// an eye adapted to sunlight sees). Real star colours are pale: Betelgeuse is a soft orange, Rigel a faint blue-white.
import catalogue from '../../data/stars.json' with { type: 'json' };
import { equatorialToEcliptic, eclipticToEquatorial } from '../../astro/planets.js';

const DEG = Math.PI / 180;
/** Bytes per star in the packed catalogue (see scripts/fetch-stars.mjs). */
const REC = 10;
/** B-V of the Sun: the colour that is drawn white. */
export const BV_SUN = 0.653;

function decodeBase64(b64) {
  if (typeof atob === 'function') {
    const s = atob(b64);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

let loaded = null;
/**
 * The decoded catalogue (decoded once, then shared). Arrays are indexed by star, in HR order.
 * @returns {{count:number, hr:Uint16Array, raDeg:Float64Array, decDeg:Float64Array, mag:Float32Array, bv:Float32Array,
 *   bvEstimated:Set<number>, names:Map<number,string>, source:string, licence:string, fetchedAt:string, frame:string}}
 *   `names` maps HR number -> proper name; `bvEstimated` holds the HR numbers whose B-V is estimated from the
 *   spectral type because the catalogue has none.
 */
export function loadStars() {
  if (loaded) return loaded;
  const bytes = decodeBase64(catalogue.data);
  const n = catalogue.count;
  if (bytes.length !== n * REC) throw new Error(`stars.json: expected ${n * REC} bytes of star data, found ${bytes.length}`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const hr = new Uint16Array(n), raDeg = new Float64Array(n), decDeg = new Float64Array(n), mag = new Float32Array(n), bv = new Float32Array(n);
  const skip = new Set(catalogue.noPosition);
  let h = 0;
  for (let k = 0; k < n; k++) {
    do { h++; } while (skip.has(h));
    const o = k * REC;
    hr[k] = h;
    raDeg[k] = (view.getUint16(o, true) + view.getUint8(o + 2) * 65536) / 2400;
    decDeg[k] = (view.getUint16(o + 3, true) + view.getUint8(o + 5) * 65536 - 324000) / 3600;
    mag[k] = view.getInt16(o + 6, true) / 100;
    bv[k] = view.getInt16(o + 8, true) / 100;
  }
  const names = new Map(Object.entries(catalogue.names).map(([k, v]) => [Number(k), v]));
  loaded = {
    count: n, hr, raDeg, decDeg, mag, bv, bvEstimated: new Set(catalogue.bvEstimatedHr), names,
    source: catalogue.source, licence: catalogue.licence, fetchedAt: catalogue.fetchedAt, frame: catalogue.frame,
  };
  return loaded;
}

/**
 * Unit vector, in the app's ecliptic J2000 axes, of a direction given in equatorial J2000 coordinates.
 * @param {number} raDeg right ascension, degrees
 * @param {number} decDeg declination, degrees
 * @returns {number[]} [x, y, z]
 */
export function raDecToEcliptic(raDeg, decDeg) {
  const a = raDeg * DEG, d = decDeg * DEG, c = Math.cos(d);
  return equatorialToEcliptic([c * Math.cos(a), c * Math.sin(a), Math.sin(d)]);
}

/**
 * Right ascension and declination (degrees, J2000) of a direction given in the app's ecliptic axes.
 * @param {number[]} v direction (any length)
 * @returns {{raDeg:number, decDeg:number}}
 */
export function eclipticToRaDec(v) {
  const e = eclipticToEquatorial(v);
  const r = Math.hypot(e[0], e[1], e[2]) || 1;
  return { raDeg: ((Math.atan2(e[1], e[0]) / DEG) + 360) % 360, decDeg: Math.asin(Math.max(-1, Math.min(1, e[2] / r))) / DEG };
}

let index = null;
function buildIndex() {
  const s = loadStars();
  index = { byHr: new Map(), byName: new Map() };
  for (let k = 0; k < s.count; k++) index.byHr.set(s.hr[k], k);
  for (const [hr, name] of s.names) index.byName.set(name.toLowerCase(), index.byHr.get(hr));
  return index;
}

/**
 * Look a star up by proper name (any case: "Sirius", "vega") or by HR number (2491, "2491" or "HR 2491").
 * @param {string|number} nameOrHr
 * @returns {{index:number, hr:number, name:string|null, raDeg:number, decDeg:number, mag:number, bv:number, bvEstimated:boolean}|null}
 */
export function findStar(nameOrHr) {
  const ix = index ?? buildIndex();
  const s = loadStars();
  let k;
  if (typeof nameOrHr === 'number') k = ix.byHr.get(nameOrHr);
  else {
    const t = String(nameOrHr ?? '').trim().toLowerCase();
    k = ix.byName.get(t);
    if (k === undefined) { const m = t.match(/^(?:hr\s*)?(\d+)$/); if (m) k = ix.byHr.get(Number(m[1])); }
  }
  if (k === undefined) return null;
  const hr = s.hr[k];
  return { index: k, hr, name: s.names.get(hr) ?? null, raDeg: s.raDeg[k], decDeg: s.decDeg[k], mag: s.mag[k], bv: s.bv[k], bvEstimated: s.bvEstimated.has(hr) };
}

/**
 * Direction of a star as a unit vector in the app's scene (ecliptic J2000) axes.
 * @param {string|number} nameOrHr proper name or HR number
 * @returns {number[]|null} [x, y, z], or null when the catalogue has no such star
 */
export function starDirection(nameOrHr) {
  const s = findStar(nameOrHr);
  return s ? raDecToEcliptic(s.raDeg, s.decDeg) : null;
}

/**
 * Every star that has a proper name, brightest first (for labels and search).
 * @returns {{hr:number, name:string, mag:number, dir:number[]}[]}
 */
export function namedStars() {
  const s = loadStars();
  return [...s.names].map(([hr, name]) => { const f = findStar(hr); return { hr, name, mag: f.mag, dir: raDecToEcliptic(f.raDeg, f.decDeg) }; })
    .sort((a, b) => a.mag - b.mag);
}

/**
 * Effective temperature of a star from its B-V colour index (Ballesteros 2012, EPL 97, 34008).
 * @param {number} bv
 * @returns {number} kelvin
 */
export function bvToTemperature(bv) {
  const x = 0.92 * Math.max(-0.4, Math.min(6, bv));
  return 4600 * (1 / (x + 1.7) + 1 / (x + 0.62));
}

/** Linear sRGB (not normalised) of a black body, from the Kim et al. (2002) fit to the Planckian locus (1667 K to 25000 K). */
function blackBodyRgb(kelvin) {
  const T = Math.max(1667, Math.min(25000, kelvin));
  const x = T < 4000
    ? -0.2661239e9 / T ** 3 - 0.2343589e6 / T ** 2 + 0.8776956e3 / T + 0.179910
    : -3.0258469e9 / T ** 3 + 2.1070379e6 / T ** 2 + 0.2226347e3 / T + 0.240390;
  const y = T < 2222 ? -1.1063814 * x ** 3 - 1.34811020 * x ** 2 + 2.18555832 * x - 0.20219683
    : T < 4000 ? -0.9549476 * x ** 3 - 1.37418593 * x ** 2 + 2.09137015 * x - 0.16748867
      : 3.0817580 * x ** 3 - 5.87338670 * x ** 2 + 3.75112997 * x - 0.37001483;
  const X = x / y, Z = (1 - x - y) / y; // Y = 1
  return [3.2404542 * X - 1.5371385 - 0.4985314 * Z, -0.9692660 * X + 1.8760108 + 0.0415560 * Z, 0.0556434 * X - 0.2040259 + 1.0572252 * Z];
}

const SUN_RGB = blackBodyRgb(bvToTemperature(BV_SUN));

/**
 * Colour of a star from its B-V index: linear sRGB with the largest channel at 1, white for a star like the Sun.
 * @param {number} bv B-V colour index
 * @param {number} [saturation] 1 = the physical colour, 0 = white, above 1 = exaggerated
 * @returns {number[]} [r, g, b], each 0..1
 */
export function bvToRgb(bv, saturation = 1) {
  const c = blackBodyRgb(bvToTemperature(bv));
  let r = Math.max(0, c[0] / SUN_RGB[0]), g = Math.max(0, c[1] / SUN_RGB[1]), b = Math.max(0, c[2] / SUN_RGB[2]);
  let m = Math.max(r, g, b);
  r /= m; g /= m; b /= m;
  if (saturation !== 1) {
    r = Math.max(0, 1 + (r - 1) * saturation); g = Math.max(0, 1 + (g - 1) * saturation); b = Math.max(0, 1 + (b - 1) * saturation);
    m = Math.max(r, g, b, 1e-6);
    r /= m; g /= m; b /= m;
  }
  return [r, g, b];
}

/**
 * Rotation from equatorial J2000 to galactic coordinates (rows: toward the galactic centre, toward l = 90 in the
 * plane, toward the north galactic pole), as defined for the Hipparcos catalogue (ESA SP-1200, vol. 1, eq. 1.5.11).
 */
export const EQUATORIAL_TO_GALACTIC = [
  [-0.0548755604162154, -0.8734370902348850, -0.4838350155487132],
  [0.4941094278755837, -0.4448296299600112, 0.7469822444972189],
  [-0.8676661490190047, -0.1980763734312015, 0.4559837761750669],
];

/**
 * Unit vector, in the app's ecliptic axes, of a direction given in galactic coordinates.
 * @param {number} lDeg galactic longitude, degrees
 * @param {number} bDeg galactic latitude, degrees
 * @returns {number[]} [x, y, z]
 */
export function galacticToEcliptic(lDeg, bDeg) {
  const l = lDeg * DEG, b = bDeg * DEG;
  const g = [Math.cos(b) * Math.cos(l), Math.cos(b) * Math.sin(l), Math.sin(b)];
  const M = EQUATORIAL_TO_GALACTIC;
  // the matrix is a rotation: its transpose takes galactic back to equatorial
  return equatorialToEcliptic([0, 1, 2].map((i) => M[0][i] * g[0] + M[1][i] * g[1] + M[2][i] * g[2]));
}
