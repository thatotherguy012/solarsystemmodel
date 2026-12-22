// Body orientation: where each world's north pole and prime meridian point, for any date.
//
// Data: src/data/rotation.json, baked by scripts/fetch-rotation.mjs from NAIF's pck00011.tpc (the IAU WGCCRE 2015
// pole and prime-meridian models, with their periodic terms).
//
// Conventions
//   - Frames returned here are in the app's frame: ecliptic J2000 (x toward the equinox, z = ecliptic north).
//   - A body frame is { x, y, z }: z = spin pole (IAU "north"), x = the prime meridian on the equator
//     (longitude 0, latitude 0), y = z cross x (longitude 90 E).
//   - Longitude is positive EAST everywhere inside the app (right-handed about z), latitude is planetocentric.
//     Convert to west longitudes or planetographic latitudes only at the edges (see toWestLon, planetographicLat).
//   - `jd` is the app's date, UTC. The IAU models run on TDB, 69.184 s ahead of UTC (32.184 s + 37 leap seconds;
//     the app does not model leap seconds, so the offset is constant). Earth is the exception: its turning is what
//     UT measures, so Earth's prime meridian is computed from UT directly (sidereal time), not from the kernel's
//     low-precision Earth model.
import rotationData from '../data/rotation.json' with { type: 'json' };
import moonData from '../data/moons.json' with { type: 'json' };
import { DEG, J2000_JD, JULIAN_CENTURY } from './constants.js';
import { equatorialToEcliptic } from './planets.js';

/** TDB - UTC in days (constant; see above). */
export const TDB_MINUS_UTC_DAYS = 69.184 / 86400;

const BODIES = rotationData.bodies;
const SYSTEMS = rotationData.systems;
const SUPPLEMENT = rotationData.supplement ?? {};

const mod360 = (x) => ((x % 360) + 360) % 360;
/** How far from the year 2000 (centuries) the straight-line drift of a pole is followed. */
const POLE_DRIFT_CENTURIES = 15;

/**
 * Spin corrections for locked moons. A few IAU rotation models run at a rate, or with a libration, that differs
 * from the moon's real orbit as JPL Horizons has it (Iapetus, Mimas, Miranda and others). A moon that keeps one face
 * to its planet turns exactly as fast as it orbits, so where the orbit fit (scripts/lib/moon-fit.mjs) needed a
 * longitude drift or sinusoids on top of the IAU-derived mean longitude, the same terms are added to the moon's
 * prime-meridian angle here. Orbit and rotation then stay locked at any date.
 *
 * `drop` lists IAU prime-meridian terms (indices into nutPm) that the fit replaced with its own: Mimas's 44.85-degree
 * libration term, whose period and amplitude differ enough from Horizons that correcting it would need two large,
 * nearly cancelling sinusoids (fine inside the fitted span, wild outside it).
 */
const SPIN_CORRECTIONS = new Map();
for (const m of moonData.moons ?? []) {
  const c = m.model;
  if (c?.locked && (c.lonDriftDegPerDay || c.lonTerms?.length || c.dropIauPmTerms?.length)) {
    SPIN_CORRECTIONS.set(m.id, { drift: c.lonDriftDegPerDay ?? 0, terms: c.lonTerms ?? [], drop: c.dropIauPmTerms ?? null });
  }
}
/** True for a locked moon whose turn follows its fitted orbit instead of the plain IAU prime-meridian rate. */
export const hasSpinCorrection = (id) => SPIN_CORRECTIONS.has(id);
/** Correction (degrees) added to a locked moon's IAU prime-meridian angle at d days from J2000 TDB; 0 for others. */
export function spinCorrectionDeg(id, d) {
  const c = SPIN_CORRECTIONS.get(id);
  if (!c) return 0;
  let w = c.drift * d;
  for (const [amp, rate, phase] of c.terms) w += amp * Math.sin((rate * d + phase) * DEG);
  return w;
}

/** True when the body has a real (IAU) pole and prime-meridian model. */
export const hasRotationModel = (id) => id in BODIES;
/** Supplement record ({ periodHours, pole?, chaotic?, source }) for bodies the kernel does not cover, or null. */
export const rotationSupplement = (id) => SUPPLEMENT[id] ?? null;
/** Triaxial radii [a, b, c] in km from the kernel, or null. */
export const bodyRadiiKm = (id) => BODIES[id]?.radii ?? null;
/** Flattening (a - c) / a of the body's reference ellipsoid (0 when unknown). */
export function bodyFlattening(id) {
  const r = BODIES[id]?.radii;
  return r && r[0] > 0 ? (r[0] - r[2]) / r[0] : 0;
}
/** Provenance line for Help / the inspector. */
export const ROTATION_INFO = { source: rotationData.source, url: rotationData.url, fetchedAt: rotationData.fetchedAt, count: Object.keys(BODIES).length };

/**
 * IAU pole right ascension, declination and prime-meridian angle W (degrees, ICRF) at `jd` (UTC).
 * Earth uses precession + sidereal time from UT. Locked moons include their spin correction (see above) unless
 * `raw` is set (`dropPm` then lists prime-meridian terms to leave out; used by the orbit fit). Returns null when
 * the body has no model.
 * @returns {{raDeg:number, decDeg:number, wDeg:number}|null}
 */
export function iauAngles(id, jd, raw = false, dropPm = null) {
  if (id === 'earth') return earthAngles(jd);
  const b = BODIES[id];
  if (!b) return null;
  const d = jd + TDB_MINUS_UTC_DAYS - J2000_JD;
  const T = d / JULIAN_CENTURY;
  // The slow drift of a pole is given as a straight line through the present. Followed for thousands of years it
  // carries the pole right round the sky (Iapetus's by 80 degrees by the year 9000, which made that moon lurch
  // along its orbit, since its place on the orbit follows its rotation). Beyond 15 centuries either side of 2000
  // the pole stays where the line had it then.
  const Tp = Math.max(-POLE_DRIFT_CENTURIES, Math.min(POLE_DRIFT_CENTURIES, T));
  let ra = b.ra[0] + b.ra[1] * Tp + (b.ra[2] ?? 0) * Tp * Tp;
  let dec = b.dec[0] + b.dec[1] * Tp + (b.dec[2] ?? 0) * Tp * Tp;
  let w = b.pm[0] + b.pm[1] * d + (b.pm[2] ?? 0) * d * d + (raw ? 0 : spinCorrectionDeg(id, d));
  const drop = raw ? dropPm : SPIN_CORRECTIONS.get(id)?.drop;
  if (b.system) {
    const angles = SYSTEMS[b.system].angles;
    const n = Math.max(b.nutRa.length, b.nutDec.length, b.nutPm.length);
    for (let i = 0; i < n; i++) {
      const cr = b.nutRa[i] ?? 0, cd = b.nutDec[i] ?? 0, cw = drop?.includes(i) ? 0 : b.nutPm[i] ?? 0;
      if (!cr && !cd && !cw) continue;
      const a = angles[i];
      const th = (a[0] + a[1] * T + (a[2] ?? 0) * T * T) * DEG;
      const s = Math.sin(th);
      if (cr) ra += cr * s;
      if (cd) dec += cd * Math.cos(th);
      if (cw) w += cw * s;
    }
  }
  return { raDeg: ra, decDeg: dec, wDeg: w };
}

/**
 * Earth: mean pole of date from IAU 1976 precession (RA = -zeta, Dec = 90 - theta) and the prime meridian from
 * Greenwich mean sidereal time of UT (W = GMST - 90 - z). Nutation (17") and UT1-UTC (< 0.9 s) are ignored.
 */
function earthAngles(jd) {
  const dUt = jd - J2000_JD;
  const T = (dUt + TDB_MINUS_UTC_DAYS) / JULIAN_CENTURY;
  const zeta = (2306.2181 * T + 0.30188 * T * T + 0.017998 * T * T * T) / 3600;
  const z = (2306.2181 * T + 1.09468 * T * T + 0.018203 * T * T * T) / 3600;
  const theta = (2004.3109 * T - 0.42665 * T * T - 0.041833 * T * T * T) / 3600;
  const Tu = dUt / JULIAN_CENTURY;
  const gmst = 280.46061837 + 360.98564736629 * dUt + 0.000387933 * Tu * Tu - (Tu * Tu * Tu) / 38710000;
  return { raDeg: -zeta, decDeg: 90 - theta, wDeg: gmst - 90 - z };
}

/** Body axes (ecliptic J2000) from pole RA/Dec and prime-meridian angle W (degrees, ICRF). */
export function frameFromAngles(raDeg, decDeg, wDeg) {
  const a = raDeg * DEG, d = decDeg * DEG, w = wDeg * DEG;
  const ca = Math.cos(a), sa = Math.sin(a), cd = Math.cos(d), sd = Math.sin(d);
  const z = [cd * ca, cd * sa, sd];
  // N: ascending node of the body's equator on the ICRF equator; M = z x N, 90 degrees further along the equator.
  const N = [-sa, ca, 0];
  const M = [-sd * ca, -sd * sa, cd];
  const cw = Math.cos(w), sw = Math.sin(w);
  const x = [N[0] * cw + M[0] * sw, N[1] * cw + M[1] * sw, N[2] * cw + M[2] * sw];
  const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  return { x: equatorialToEcliptic(x), y: equatorialToEcliptic(y), z: equatorialToEcliptic(z) };
}

/** Small deterministic hash of an id -> [0, 1). */
function hash01(id, salt = 0) {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13;
  return ((h >>> 0) % 1000003) / 1000003;
}

/**
 * Axes of a body in the app's frame at `jd` (UTC).
 *
 * Bodies with an IAU model get their real orientation. Others get a stable made-up one, flagged
 * `illustrative: true`: the pole is the published one where the supplement has it, else it is tilted up to 30
 * degrees from ecliptic north in a direction derived from the id; the prime meridian starts at an angle derived
 * from the id and turns at the known spin period (`opts.periodHours`, or the supplement's), or stays put when no
 * period is known.
 *
 * @param {string} id
 * @param {number} jd UTC
 * @param {{periodHours?:number|null, raw?:boolean, dropPm?:number[]}} [opts] `raw`: the IAU model without the spin
 *   correction (with `dropPm`: without those prime-meridian terms)
 * @returns {{x:number[], y:number[], z:number[], illustrative:boolean, kind:'iau'|'earth'|'pole-only'|'made-up'}}
 */
export function bodyFrame(id, jd, opts = {}) {
  const ang = iauAngles(id, jd, !!opts.raw, opts.dropPm ?? null);
  if (ang) return { ...frameFromAngles(ang.raDeg, ang.decDeg, ang.wDeg), illustrative: false, kind: id === 'earth' ? 'earth' : 'iau' };
  const sup = SUPPLEMENT[id];
  const period = sup?.periodHours ?? opts.periodHours ?? null;
  const d = jd + TDB_MINUS_UTC_DAYS - J2000_JD;
  const w = hash01(id, 1) * 360 + (period ? (360 * 24 / period) * d : 0);
  if (sup?.pole) return { ...frameFromAngles(sup.pole.ra, sup.pole.dec, w), illustrative: true, kind: 'pole-only' };
  // made-up pole: tilt from ecliptic north (the frame's z) by up to 30 degrees toward a seeded azimuth
  const tilt = hash01(id, 2) * 30 * DEG, az = hash01(id, 3) * 2 * Math.PI;
  const z = [Math.sin(tilt) * Math.cos(az), Math.sin(tilt) * Math.sin(az), Math.cos(tilt)];
  const n = [-Math.sin(az), Math.cos(az), 0];
  const m = [z[1] * n[2] - z[2] * n[1], z[2] * n[0] - z[0] * n[2], z[0] * n[1] - z[1] * n[0]];
  const cw = Math.cos(w * DEG), sw = Math.sin(w * DEG);
  const x = [n[0] * cw + m[0] * sw, n[1] * cw + m[1] * sw, n[2] * cw + m[2] * sw];
  const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  return { x, y, z, illustrative: true, kind: 'made-up' };
}

/** Spin-pole unit vector (ecliptic J2000) at `jd`, or null when the body has no real or published pole. */
export function poleDirection(id, jd) {
  const ang = iauAngles(id, jd);
  if (ang) return frameFromAngles(ang.raDeg, ang.decDeg, 0).z;
  const sup = SUPPLEMENT[id];
  if (sup?.pole) return frameFromAngles(sup.pole.ra, sup.pole.dec, 0).z;
  return null;
}

/** Unit vector (ecliptic J2000) of the surface point at east longitude / planetocentric latitude (degrees). */
export function lonLatToDirection(frame, lonDeg, latDeg) {
  const l = lonDeg * DEG, b = latDeg * DEG;
  const cx = Math.cos(b) * Math.cos(l), cy = Math.cos(b) * Math.sin(l), cz = Math.sin(b);
  return [
    frame.x[0] * cx + frame.y[0] * cy + frame.z[0] * cz,
    frame.x[1] * cx + frame.y[1] * cy + frame.z[1] * cz,
    frame.x[2] * cx + frame.y[2] * cy + frame.z[2] * cz,
  ];
}

/** East longitude (0..360) and planetocentric latitude (degrees) of a direction given in the ecliptic J2000 frame. */
export function directionToLonLat(frame, dir) {
  const dot = (a) => a[0] * dir[0] + a[1] * dir[1] + a[2] * dir[2];
  const x = dot(frame.x), y = dot(frame.y), z = dot(frame.z);
  const r = Math.hypot(x, y, z) || 1;
  return { lonDeg: mod360(Math.atan2(y, x) / DEG), latDeg: Math.asin(Math.max(-1, Math.min(1, z / r))) / DEG };
}

/** Local east, north and up unit vectors (ecliptic J2000) at a surface point of a spherical body. */
export function localAxes(frame, lonDeg, latDeg) {
  const l = lonDeg * DEG;
  const up = lonLatToDirection(frame, lonDeg, latDeg);
  const east = [
    -frame.x[0] * Math.sin(l) + frame.y[0] * Math.cos(l),
    -frame.x[1] * Math.sin(l) + frame.y[1] * Math.cos(l),
    -frame.x[2] * Math.sin(l) + frame.y[2] * Math.cos(l),
  ];
  const north = [up[1] * east[2] - up[2] * east[1], up[2] * east[0] - up[0] * east[2], up[0] * east[1] - up[1] * east[0]];
  return { east, north, up };
}

/** East longitude -> west longitude (both 0..360). */
export const toWestLon = (lonEastDeg) => mod360(360 - lonEastDeg);
/** West longitude -> east longitude (both 0..360). */
export const fromWestLon = (lonWestDeg) => mod360(360 - lonWestDeg);
/** Planetocentric -> planetographic (planetodetic) latitude for flattening f, degrees. */
export function planetographicLat(latCentricDeg, f) {
  if (!f) return latCentricDeg;
  return Math.atan(Math.tan(latCentricDeg * DEG) / ((1 - f) * (1 - f))) / DEG;
}
/** Planetographic (planetodetic) -> planetocentric latitude for flattening f, degrees. */
export function planetocentricLat(latGraphicDeg, f) {
  if (!f) return latGraphicDeg;
  return Math.atan(Math.tan(latGraphicDeg * DEG) * (1 - f) * (1 - f)) / DEG;
}
