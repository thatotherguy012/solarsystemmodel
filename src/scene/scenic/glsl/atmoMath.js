// The atmosphere model in plain JavaScript: the twin of the GLSL in atmoChunks.js, and the builder of the two small
// tables the shader reads. No three.js here, so it runs in Node (tests/numeric/atmospheres.test.mjs).
//
// GEOMETRY. Everything is in units of the planet's radius, around a sphere of radius 1 (an oblate world is stretched
// into a sphere first; see atmosphere.js). A point is described by its height h above the surface. A ray is described
// by scalars only:
//     b      the closest distance of its line from the planet's centre ("impact parameter"); tangent height = b - 1
//     s      the position along the ray, measured from the point of closest approach (negative before it)
//     pds    cosine of the angle between the Sun and the direction from the centre to the closest point
//     dds    cosine of the angle between the Sun and the ray's direction
// so a point at s has radius r = sqrt(b^2 + s^2) and sees the Sun at a zenith cosine (b * pds + s * dds) / r.
//
// LIGHT. Results are "per unit of sunlight": multiply by PI * (sunlight at the body, 1 / d^2) to get the radiance
// units of lighting.js (1 = a white matte surface facing the Sun at 1 AU).
//
// WHAT IS APPROXIMATE (atmosphere.js says the same):
//  1. Forward scattering by haze is treated as no scattering at all ("delta scaling" with the whole asymmetry g): the
//     extinction used everywhere is absorption + (1 - g) * scattering. Light scattered ONCE still uses the true phase
//     function (the correction of Nakajima & Tanaka 1988), so backlit hazes glow as they should.
//  2. Light scattered MORE than once is taken from a small table made in the way of Hillaire 2020: at each height and
//     Sun angle, the once-scattered light arriving from all directions is assumed to be scattered on evenly, and the
//     infinite series of further scatterings is summed as 1 / (1 - f). It is a good estimate for thin air and a
//     plausible one for the thick hazes of Titan and Venus; Titan's result is then held to its observed albedo.
//  3. Light coming up from the SURFACE is dimmed by absorption but only partly by scattering: light scattered out
//     of one line of sight is replaced by light scattered into it from the ground next door. The share that gets
//     through is the Eddington two-stream transmission of a non-absorbing layer (about "half the scattering" seen
//     from above, as in ocean-colour remote sensing, and never less than half at a grazing view). Without this,
//     clouds seen through the air would come out yellowish, and a crescent Earth orange.
//  4. No refraction; the planet's shadow is a clean cylinder softened only by the Sun's size.
import { coefficientsPerM } from '../../../data/atmospheres.js';

/** Sizes of the column table (direction x height) and of the multiple-scattering table (Sun angle x height). */
export const TAU_LUT = { w: 128, h: 64 };
export const MS_LUT = { w: 32, h: 16 };

const TINY = 1e-30;
const FOUR_PI = 4 * Math.PI;

/**
 * Turn a record of src/data/atmospheres.js into the numbers the scattering code uses: lengths in planet radii,
 * coefficients per planet radius.
 * @param {Object} a record of ATMOSPHERES
 * @param {number} radiusKm the planet's radius in the app (the equatorial one for an oblate world)
 */
export function atmosphereModel(a, radiusKm) {
  const c = coefficientsPerM(a);
  const perR = (v) => v.map((x) => x * radiusKm * 1000);
  const top = a.topKm / radiusKm;
  const g = a.haze?.g ?? [0, 0, 0];
  const back = a.haze?.back ?? { g: 0, weight: 0 };
  // first moment of the two-lobe phase function: the share of scattering that delta scaling counts as "straight on"
  const gEff = g.map((x) => (1 - back.weight) * x + back.weight * back.g);
  const layerRayleigh = a.layer?.phase === 'rayleigh' ? 1 : 0;
  const gLayer = layerRayleigh ? [0, 0, 0] : gEff;
  const betaR = perR(c.rayleighScatter);
  const betaMs = perR(c.hazeScatter), betaMa = perR(c.hazeAbsorb);
  const betaLs = perR(c.layerScatter), betaLa = perR(c.layerAbsorb);
  const betaMsS = betaMs.map((x, i) => x * (1 - gEff[i]));
  const betaLsS = betaLs.map((x, i) => x * (1 - gLayer[i]));
  const invHR = a.rayleigh ? radiusKm / a.rayleigh.scaleHeightKm : 1;
  const invHM = a.haze ? radiusKm / a.haze.scaleHeightKm : 1;
  const invLayerW = a.layer ? radiusKm / a.layer.halfWidthKm : 1;
  return {
    name: a.name,
    radiusKm,
    top,
    /** sqrt(top * (2 + top)): the distance from the ground to the top of the air along the horizon */
    horizon: Math.sqrt(top * (2 + top)),
    invHR, invHM,
    layerC: a.layer ? a.layer.centerKm / radiusKm : 0,
    invLayerW,
    /** the table holds columns in units of (scale height, scale height, layer half-width): this turns them back */
    colScale: [1 / invHR, 1 / invHM, 1 / invLayerW],
    betaR,
    betaMs, betaMa, betaMsS, betaMeS: betaMsS.map((x, i) => x + betaMa[i]),
    betaLs, betaLa, betaLsS, betaLeS: betaLsS.map((x, i) => x + betaLa[i]),
    /** true (unscaled) extinction, only for reports and tests */
    betaMe: betaMs.map((x, i) => x + betaMa[i]),
    betaLe: betaLs.map((x, i) => x + betaLa[i]),
    g, gBack: back.g, backW: back.weight, layerRayleigh,
    groundAlbedo: a.groundAlbedo ?? [0.2, 0.2, 0.2],
    surfaceRange: a.surfaceRange ?? [0.05, 0.6],
    hidesSurface: !!a.hidesSurface,
  };
}

/** Relative amount of each ingredient at height h: [gas, haze, layer]. */
export function densities(m, h, out = [0, 0, 0]) {
  out[0] = Math.exp(-h * m.invHR);
  out[1] = Math.exp(-h * m.invHM);
  out[2] = Math.max(0, 1 - Math.abs(h - m.layerC) * m.invLayerW);
  return out;
}

/** Rayleigh phase function (per steradian) for the cosine of the scattering angle. */
export const phaseRayleigh = (c) => (3 / (16 * Math.PI)) * (1 + c * c);
/** Henyey-Greenstein phase function. */
export const phaseHG = (g, c) => (1 - g * g) / (FOUR_PI * Math.pow(Math.max(1 + g * g - 2 * g * c, 1e-6), 1.5));
/** The haze's phase function per colour: a forward lobe and an optional small backward one. */
export function phaseHaze(m, c, out = [0, 0, 0]) {
  const backPart = m.backW > 0 ? m.backW * phaseHG(m.gBack, c) : 0;
  for (let k = 0; k < 3; k++) out[k] = (1 - m.backW) * phaseHG(m.g[k], c) + backPart;
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The column table: how much gas, haze and layer lies between a point and space along a direction. Texel (x, y):
// y = the height, x = the direction, both mapped as in Bruneton & Neyret 2008 so that the horizon, where everything
// changes fastest, gets the most texels. It holds only rays that miss the ground; the planet's shadow is handled
// apart. Optical depths are these columns times coefficients, so one table serves every kind of optical depth.

/** Distance from height h to the top of the air along a direction of zenith cosine mu. */
function distanceToTop(m, h, mu) {
  const r = 1 + h, rmu = r * mu;
  const q = (m.top - h) * (2 + m.top + h);
  const root = Math.sqrt(Math.max(rmu * rmu + q, 0));
  return rmu > 0 ? q / (rmu + root) : -rmu + root;
}

/** Table coordinates in 0..1 for (height, zenith cosine). The twin of the mapping in atmoColumns() in GLSL. */
export function tauLutCoords(m, h, mu) {
  const hh = Math.min(Math.max(h, 0), m.top);
  const rho = Math.sqrt(hh * (2 + hh));
  const d = distanceToTop(m, hh, mu);
  const dMin = m.top - hh, dMax = rho + m.horizon;
  return [Math.min(Math.max((d - dMin) / Math.max(dMax - dMin, 1e-12), 0), 1), rho / m.horizon];
}

/** The inverse of tauLutCoords: [height, zenith cosine]. */
export function tauLutInverse(m, xMu, xR) {
  const rho = m.horizon * xR;
  const r = Math.sqrt(rho * rho + 1);
  const h = (rho * rho) / (r + 1);
  const dMin = m.top - h, dMax = rho + m.horizon;
  const d = dMin + xMu * (dMax - dMin);
  const mu = d <= 1e-12 ? 1 : (m.horizon * m.horizon - rho * rho - d * d) / (2 * r * d);
  return [h, Math.min(Math.max(mu, -1), 1)];
}

/**
 * Columns of gas, haze and layer along a ray from height h to space, by direct integration, in the table's units
 * (scale heights of each ingredient; the layer in half-widths). The path is split at its lowest point and sampled
 * densely there.
 */
export function columnsDirect(m, h, mu, out = [0, 0, 0], n = 40) {
  const r = 1 + h, rmu = r * mu;
  const d = distanceToTop(m, h, mu);
  const tLow = mu < 0 ? Math.min(-rmu, d) : 0;
  const q0 = h * (2 + h);
  let c0 = 0, c1 = 0, c2 = 0;
  for (let part = 0; part < 2; part++) {
    const len = part === 0 ? tLow : d - tLow;
    if (len <= 0) continue;
    const sign = part === 0 ? -1 : 1;
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) / n;
      const t = tLow + sign * len * u * u;
      const qq = Math.max(q0 + t * (t + 2 * rmu), 0);
      const hh = qq / (1 + Math.sqrt(1 + qq));
      const w = (2 * len * u) / n;
      c0 += Math.exp(-hh * m.invHR) * w;
      c1 += Math.exp(-hh * m.invHM) * w;
      c2 += Math.max(0, 1 - Math.abs(hh - m.layerC) * m.invLayerW) * w;
    }
  }
  out[0] = c0 * m.invHR; out[1] = c1 * m.invHM; out[2] = c2 * m.invLayerW;
  return out;
}

/**
 * Build the column table: Float64Array of w * h * 3 (gas, haze, layer), row by row.
 * @returns {{w:number, h:number, data:Float64Array}}
 */
export function buildColumnLut(m, w = TAU_LUT.w, h = TAU_LUT.h) {
  const data = new Float64Array(w * h * 3);
  const col = [0, 0, 0];
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const [hh, mu] = tauLutInverse(m, i / (w - 1), j / (h - 1));
      columnsDirect(m, hh, mu, col);
      data.set(col, (j * w + i) * 3);
    }
  }
  return { w, h, data };
}

/** Bilinear lookup of the three columns (the twin of a GPU texture fetch with linear filtering). */
export function columns(m, lut, h, mu, out = [0, 0, 0]) {
  // tauLutCoords, inlined: this is the innermost call of the table builder
  const top = m.top, hh = h < 0 ? 0 : h > top ? top : h;
  const rho = Math.sqrt(hh * (2 + hh));
  const rmu = (1 + hh) * mu, q = (top - hh) * (2 + top + hh);
  const root = Math.sqrt(Math.max(rmu * rmu + q, 0));
  const d = rmu > 0 ? q / (rmu + root) : root - rmu;
  const dMin = top - hh, dMax = rho + m.horizon;
  let xMu = (d - dMin) / Math.max(dMax - dMin, 1e-12);
  xMu = xMu < 0 ? 0 : xMu > 1 ? 1 : xMu;
  const fx = xMu * (lut.w - 1), fy = (rho / m.horizon) * (lut.h - 1);
  let i0 = Math.floor(fx), j0 = Math.floor(fy);
  if (i0 > lut.w - 2) i0 = lut.w - 2;
  if (j0 > lut.h - 2) j0 = lut.h - 2;
  const ax = fx - i0, ay = fy - j0;
  const dta = lut.data, p = (j0 * lut.w + i0) * 3, pq = p + lut.w * 3;
  const w00 = (1 - ax) * (1 - ay), w10 = ax * (1 - ay), w01 = (1 - ax) * ay, w11 = ax * ay;
  out[0] = dta[p] * w00 + dta[p + 3] * w10 + dta[pq] * w01 + dta[pq + 3] * w11;
  out[1] = dta[p + 1] * w00 + dta[p + 4] * w10 + dta[pq + 1] * w01 + dta[pq + 4] * w11;
  out[2] = dta[p + 2] * w00 + dta[p + 5] * w10 + dta[pq + 2] * w01 + dta[pq + 5] * w11;
  return out;
}

/** Optical depth of a set of columns for light on a single line of sight (delta-scaled, see the header). */
export function tauOf(m, col, out = [0, 0, 0]) {
  const a = col[0] * m.colScale[0], b = col[1] * m.colScale[1], c = col[2] * m.colScale[2];
  for (let k = 0; k < 3; k++) out[k] = m.betaR[k] * a + m.betaMeS[k] * b + m.betaLeS[k] * c;
  return out;
}
/**
 * What is left of the light of an extended, evenly bright ground after the air in front of it (see point 3 of the
 * header). The twin of atmoSurfaceTransmittance() in GLSL.
 * @param {number[]} col columns of the line of sight from the ground to the eye
 * @param {number} mu cosine of the angle between the line of sight and the vertical at the ground
 */
export function surfaceTransmittance(m, col, mu, out = [0, 0, 0]) {
  const a = col[0] * m.colScale[0], b = col[1] * m.colScale[1], c = col[2] * m.colScale[2];
  const u = Math.min(Math.max(mu, 0), 1);
  for (let k = 0; k < 3; k++) {
    const tS = m.betaR[k] * a + m.betaMsS[k] * b + m.betaLsS[k] * c;
    const tA = (m.betaMeS[k] - m.betaMsS[k]) * b + (m.betaLeS[k] - m.betaLsS[k]) * c;
    out[k] = ((2 / 3 + u + (2 / 3 - u) * Math.exp(-tS)) / (4 / 3 + tS * u)) * Math.exp(-tA);
  }
  return out;
}
/** Optical depth of a set of columns with the true extinction (what an instrument pointed at the Sun measures). */
export function tauTrueOf(m, col, out = [0, 0, 0]) {
  const a = col[0] * m.colScale[0], b = col[1] * m.colScale[1], c = col[2] * m.colScale[2];
  for (let k = 0; k < 3; k++) out[k] = m.betaR[k] * a + m.betaMe[k] * b + m.betaLe[k] * c;
  return out;
}

const colTmp = [0, 0, 0];
/** Delta-scaled optical depth from height h to space along zenith cosine mu, per colour. */
export const tauStar = (m, lut, h, mu, out = [0, 0, 0]) => tauOf(m, columns(m, lut, h, mu, colTmp), out);
/** The same with the true extinction. For tests and reports. */
export const tauTrue = (m, lut, h, mu, out = [0, 0, 0]) => tauTrueOf(m, columns(m, lut, h, mu, colTmp), out);

/** The column table as the shader wants it: Float32Array of w * h * 4, rgb = the three columns. */
export function columnLutPixels(lut) {
  const px = new Float32Array(lut.w * lut.h * 4);
  for (let t = 0; t < lut.w * lut.h; t++) {
    for (let k = 0; k < 3; k++) px[t * 4 + k] = Math.min(lut.data[t * 3 + k], 60000);
    px[t * 4 + 3] = 1;
  }
  return px;
}

/** Cosine of the zenith angle of the horizon seen from height h (negative: the horizon dips as you rise). */
export const horizonCos = (h) => -Math.sqrt(Math.max(h, 0) * (2 + h)) / (1 + h);

/**
 * Share of the Sun's disc that the planet does not hide, from height h with the Sun's centre at zenith cosine muS.
 * @param {number} sunAngR the Sun's angular radius, radians
 */
export function sunVisible(h, muS, sunAngR) {
  const x = ((muS - horizonCos(h)) * (1 + h)) / Math.max(sunAngR, 1e-6);
  const t = Math.min(Math.max(0.5 * x + 0.5, 0), 1);
  return t * t * (3 - 2 * t);
}

// ---------------------------------------------------------------------------------------------------------------
// The multiple-scattering table. Texel (x, y): x = the Sun's zenith cosine, spread out near the horizon;
// y = sqrt(height / top).

/** Table coordinates in 0..1 for (height, Sun zenith cosine). The twin of atmoPsi() in GLSL. */
export function msLutCoords(m, h, muS) {
  const x = Math.sign(muS) * Math.sqrt(Math.abs(muS));
  return [0.5 + 0.5 * x, Math.sqrt(Math.min(Math.max(h / m.top, 0), 1))];
}

/** Bilinear lookup of the multiple-scattering table. */
export function msLookup(m, ms, h, muS, out = [0, 0, 0]) {
  if (!ms) { out[0] = out[1] = out[2] = 0; return out; }
  const [u, v] = msLutCoords(m, h, muS);
  const fx = u * (ms.w - 1), fy = v * (ms.h - 1);
  const i0 = Math.min(Math.floor(fx), ms.w - 2), j0 = Math.min(Math.floor(fy), ms.h - 2);
  const ax = fx - i0, ay = fy - j0;
  const d = ms.data, p = (j0 * ms.w + i0) * 3, q = p + ms.w * 3;
  for (let k = 0; k < 3; k++) {
    out[k] = (d[p + k] * (1 - ax) + d[p + 3 + k] * ax) * (1 - ay) + (d[q + k] * (1 - ax) + d[q + 3 + k] * ax) * ay;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Sample points along a ray, and the integral. The twin of atmoIntegrate() in GLSL.
//
// The light reaching the eye is  L = integral of J dT,  where T is the transmittance from the eye to a point and J
// the "source function" there (light scattered toward the eye per unit of extinction). T comes straight from the
// table, so its steps are exact however thick the air; only J is sampled, and J changes slowly with height. The
// points are therefore placed by HEIGHT (quadratically denser toward the low end of each stretch), which puts them
// evenly along a grazing ray near its closest point and close to the ground on a steep one.

/** A reusable buffer for rayPoints. */
export const makeRayBuffer = (n = 64) => ({
  count: 0, h: new Float64Array(2 * n + 2), s: new Float64Array(2 * n + 2), tau: new Float64Array(3 * (2 * n + 2)), tauEnd: [0, 0, 0], colEnd: [0, 0, 0],
});

const cA = [0, 0, 0], cB = [0, 0, 0], tB = [0, 0, 0];
/**
 * @param {number} b impact parameter of the ray
 * @param {number} sCam position of the eye along the ray (very negative = far outside)
 * @param {boolean} ground the ray ends on the ground
 * @param {number} n number of steps down to the ground or to the ray's lowest point; a ray that goes on past its
 *   lowest point gets half as many again for the way out (what is nearer the eye counts for more, and a ray that
 *   just misses the ground must be sampled like its neighbour that just meets it, or the limb shows a seam)
 * @param {Object} buf from makeRayBuffer: filled with `count` points (h, s, tau = optical depth from the eye), and
 *   colEnd = the columns of the whole stretch
 */
export function rayPoints(m, lut, b, sCam, ground, n, buf) {
  buf.count = 0;
  buf.tauEnd[0] = buf.tauEnd[1] = buf.tauEnd[2] = 0;
  buf.colEnd[0] = buf.colEnd[1] = buf.colEnd[2] = 0;
  const top = m.top, ht = b - 1;
  if (ht >= top) return buf;
  const sTop = Math.sqrt((top - ht) * (2 + top + ht));
  const s0 = Math.max(sCam, -sTop);
  const s1 = ground ? -Math.sqrt(Math.max(-ht * (2 + ht), 0)) : sTop;
  if (!(s1 > s0)) return buf;
  const hOf = (s) => Math.max(ht + (s * s) / (Math.sqrt(b * b + s * s) + b), 0);
  // looking up from inside, with the ground behind the eye: count the columns forward (toward space) instead
  const fwd = ht < 0 && s0 > 0;
  const hStart = hOf(s0);
  if (fwd) columns(m, lut, hStart, s0 / (1 + hStart), cA);
  else if (sCam > -sTop) columns(m, lut, hStart, -s0 / (1 + hStart), cA);
  else cA[0] = cA[1] = cA[2] = 0;
  const hasD = s0 < 0, hasA = s1 > 0;
  const nD = hasD ? n : 0, nA = hasA ? (hasD ? Math.ceil(n / 2) : n) : 0, nAll = nD + nA;
  const hLoD = hasD ? hOf(Math.min(s1, 0)) : 0;
  const hLoA = hasA ? hOf(Math.max(s0, 0)) : 0, hHiA = hasA ? hOf(s1) : 0;
  for (let j = 0; j <= nAll; j++) {
    let h, s;
    if (hasD && j <= nD) {
      const u = 1 - j / nD;
      h = Math.max(hLoD + (hStart - hLoD) * u * u, 0);
      s = -Math.sqrt(Math.max((h - ht) * (2 + h + ht), 0));
    } else {
      const u = (j - nD) / Math.max(nA, 1);
      h = Math.max(hLoA + (hHiA - hLoA) * u * u, 0);
      s = Math.sqrt(Math.max((h - ht) * (2 + h + ht), 0));
    }
    columns(m, lut, h, (fwd ? s : -s) / (1 + h), cB);
    for (let k = 0; k < 3; k++) cB[k] = Math.max(fwd ? cA[k] - cB[k] : cB[k] - cA[k], 0);
    tauOf(m, cB, tB);
    buf.h[j] = h; buf.s[j] = s;
    buf.tau[3 * j] = tB[0]; buf.tau[3 * j + 1] = tB[1]; buf.tau[3 * j + 2] = tB[2];
  }
  buf.count = nAll + 1;
  for (let k = 0; k < 3; k++) { buf.tauEnd[k] = tB[k]; buf.colEnd[k] = cB[k]; }
  return buf;
}

const rhoTmp = [0, 0, 0], tauTmp = [0, 0, 0], psiTmp = [0, 0, 0];
/**
 * Source function J at a point: light sent toward the eye per unit of (delta-scaled) extinction, per unit of
 * sunlight. The twin of atmoSource() in GLSL.
 * @param {{tau:Object, ms:Object|null}} luts
 * @param {number} phR Rayleigh phase function for this ray
 * @param {number[]} phM haze phase function for this ray, per colour
 */
export function sourceJ(m, luts, h, muS, phR, phM, sunAngR, out = [0, 0, 0]) {
  densities(m, h, rhoTmp);
  tauStar(m, luts.tau, h, Math.max(muS, horizonCos(h)), tauTmp);
  const vis = sunVisible(h, muS, sunAngR);
  msLookup(m, luts.ms, h, muS, psiTmp);
  for (let k = 0; k < 3; k++) {
    const sR = m.betaR[k] * rhoTmp[0], sM = m.betaMs[k] * rhoTmp[1], sL = m.betaLs[k] * rhoTmp[2];
    const sStar = sR + m.betaMsS[k] * rhoTmp[1] + m.betaLsS[k] * rhoTmp[2];
    const sigT = sR + m.betaMeS[k] * rhoTmp[1] + m.betaLeS[k] * rhoTmp[2];
    const once = (sR * phR + sM * phM[k] + sL * (m.layerRayleigh ? phR : phM[k])) * Math.exp(-tauTmp[k]) * vis;
    out[k] = (once + sStar * psiTmp[k]) / Math.max(sigT, TINY);
  }
  return out;
}

const jPrev = [0, 0, 0], jCur = [0, 0, 0], phTmp = [0, 0, 0];
const sharedBuf = makeRayBuffer(64);
/**
 * Light scattered toward the eye along one ray, and what is left of the light from behind.
 * @param {Object} m model
 * @param {{tau:Object, ms:Object|null}} luts
 * @param {{b:number, pds:number, dds:number, sCam?:number, ground?:boolean, n?:number, sunAngR?:number, cosScatter?:number}} ray
 *   cosScatter: cosine of the scattering angle when it differs from dds (an oblate world's stretched axes)
 * @returns {{L:number[], T:number[], Tsurface:number[]}} L per unit of sunlight (multiply by PI / d^2 for radiance);
 *   T transmittance of the whole stretch for a point of light behind it; Tsurface the same for an extended surface
 */
export function integrateRay(m, luts, ray) {
  const { b, pds, dds, sCam = -1e9, ground = false, n = 16, sunAngR = 0.0046, cosScatter = dds } = ray;
  const buf = rayPoints(m, luts.tau, b, sCam, ground, Math.min(n, 64), sharedBuf);
  const L = [0, 0, 0];
  if (buf.count === 0) return { L, T: [1, 1, 1], Tsurface: [1, 1, 1] };
  const phR = phaseRayleigh(cosScatter);
  phaseHaze(m, cosScatter, phTmp);
  for (let j = 0; j < buf.count; j++) {
    const h = buf.h[j], s = buf.s[j];
    sourceJ(m, luts, h, (b * pds + s * dds) / (1 + h), phR, phTmp, sunAngR, jCur);
    if (j > 0) {
      for (let k = 0; k < 3; k++) {
        const dT = Math.exp(-buf.tau[3 * (j - 1) + k]) - Math.exp(-buf.tau[3 * j + k]);
        L[k] += 0.5 * (jPrev[k] + jCur[k]) * Math.max(dT, 0);
      }
    }
    jPrev[0] = jCur[0]; jPrev[1] = jCur[1]; jPrev[2] = jCur[2];
  }
  return { L, T: buf.tauEnd.map((t) => Math.exp(-t)), Tsurface: surfaceTransmittance(m, buf.colEnd, Math.abs(buf.s[buf.count - 1])) };
}

// ---------------------------------------------------------------------------------------------------------------
// The multiple-scattering table (after Hillaire 2020, section 5.5), in the delta-scaled medium with an even phase
// function.

/** Gauss-Legendre nodes and weights on [-1, 1]. */
const GL = {
  4: [[-0.8611363116, -0.3399810436, 0.3399810436, 0.8611363116], [0.3478548451, 0.6521451549, 0.6521451549, 0.3478548451]],
  6: [[-0.9324695142, -0.6612093865, -0.2386191861, 0.2386191861, 0.6612093865, 0.9324695142],
    [0.1713244924, 0.3607615730, 0.4679139346, 0.4679139346, 0.3607615730, 0.1713244924]],
  8: [[-0.9602898565, -0.7966664774, -0.5255324099, -0.1834346425, 0.1834346425, 0.5255324099, 0.7966664774, 0.9602898565],
    [0.1012285363, 0.2223810345, 0.3137066459, 0.3626837834, 0.3626837834, 0.3137066459, 0.2223810345, 0.1012285363]],
};

/**
 * @param {Object} m model
 * @param {Object} tauLut from buildColumnLut
 * @param {{w?:number, h?:number, nTheta?:4|6|8, nPhi?:number, steps?:number}} [o]
 * @returns {{w:number, h:number, data:Float64Array}} rgb per texel: the evenly spread radiance of light scattered
 *   more than once, per unit of sunlight; multiply by the (delta-scaled) scattering coefficient to get its source
 */
export function buildMsLut(m, tauLut, o = {}) {
  // 12 steps: with fewer, the light of the sky just after sunset comes out up to three times too bright
  const { w = MS_LUT.w, h = MS_LUT.h, nTheta = 6, nPhi = 4, steps = 12 } = o;
  const data = new Float64Array(w * h * 3);
  const [nodes, weights] = GL[nTheta];
  const buf = makeRayBuffer(steps);
  const col = [0, 0, 0], tS = [0, 0, 0];
  const SUN_SOFT = 0.005; // softening of the shadow edge in the table, radians
  const a1 = [0, 0, 0], f1 = [0, 0, 0], a0 = [0, 0, 0], f0 = [0, 0, 0], L2 = [0, 0, 0], F = [0, 0, 0];
  const { betaR, betaMsS, betaMeS, betaLsS, betaLeS, groundAlbedo } = m;
  for (let j = 0; j < h; j++) {
    const v = j / (h - 1);
    const hh = m.top * v * v;
    const r = 1 + hh;
    for (let i = 0; i < w; i++) {
      const x = (2 * i) / (w - 1) - 1;
      const muS = x * Math.abs(x);
      const sinS = Math.sqrt(Math.max(1 - muS * muS, 0));
      L2[0] = L2[1] = L2[2] = 0; F[0] = F[1] = F[2] = 0;
      for (let it = 0; it < nTheta; it++) {
        const ct = nodes[it], st = Math.sqrt(1 - ct * ct);
        const b = r * st, sCam = r * ct;
        const ground = b < 1 && ct < 0;
        for (let ip = 0; ip < nPhi; ip++) {
          // the scene is symmetric about the plane of the zenith and the Sun: half the azimuths are enough
          const phi = (Math.PI * (ip + 0.5)) / nPhi;
          const dds = st * Math.cos(phi) * sinS + ct * muS;
          const pds = st > 1e-9 ? (muS - ct * dds) / st : 0;
          rayPoints(m, tauLut, b, sCam, ground, steps, buf);
          const wDir = weights[it] / (2 * nPhi); // share of the sphere
          for (let p = 0; p < buf.count; p++) {
            const ph = buf.h[p], ps = buf.s[p];
            const mu = (b * pds + ps * dds) / (1 + ph);
            const rho0 = Math.exp(-ph * m.invHR), rho1 = Math.exp(-ph * m.invHM), rho2 = Math.max(0, 1 - Math.abs(ph - m.layerC) * m.invLayerW);
            const vis = sunVisible(ph, mu, SUN_SOFT);
            if (vis > 0) tauOf(m, columns(m, tauLut, ph, Math.max(mu, horizonCos(ph)), col), tS);
            for (let k = 0; k < 3; k++) {
              const sR = betaR[k] * rho0;
              const sStar = sR + betaMsS[k] * rho1 + betaLsS[k] * rho2;
              const sigT = sR + betaMeS[k] * rho1 + betaLeS[k] * rho2;
              a1[k] = sStar / Math.max(sigT, TINY);                              // albedo of the scaled medium here
              f1[k] = vis > 0 ? (a1[k] * Math.exp(-tS[k]) * vis) / FOUR_PI : 0;  // its once-scattered source, even phase
              if (p > 0) {
                const dT = Math.max(Math.exp(-buf.tau[3 * (p - 1) + k]) - Math.exp(-buf.tau[3 * p + k]), 0);
                F[k] += wDir * 0.5 * (a0[k] + a1[k]) * dT;
                L2[k] += wDir * 0.5 * (f0[k] + f1[k]) * dT;
              }
              a0[k] = a1[k]; f0[k] = f1[k];
            }
          }
          if (ground && buf.count > 0) {
            // sunlight bounced off the ground (matte), seen through the air between
            const mu0 = b * pds + buf.s[buf.count - 1] * dds;
            if (mu0 > 0) {
              tauOf(m, columns(m, tauLut, 0, mu0, col), tS);
              surfaceTransmittance(m, buf.colEnd, Math.abs(buf.s[buf.count - 1]), col);
              for (let k = 0; k < 3; k++) L2[k] += wDir * col[k] * (groundAlbedo[k] / Math.PI) * mu0 * Math.exp(-tS[k]);
            }
          }
        }
      }
      for (let k = 0; k < 3; k++) data[(j * w + i) * 3 + k] = L2[k] / Math.max(1 - F[k], 0.02);
    }
  }
  return { w, h, data };
}

/** The multiple-scattering table as the shader wants it: Float32Array of w * h * 4. */
export function msLutPixels(ms) {
  const px = new Float32Array(ms.w * ms.h * 4);
  for (let t = 0; t < ms.w * ms.h; t++) {
    px[t * 4] = ms.data[t * 3]; px[t * 4 + 1] = ms.data[t * 3 + 1]; px[t * 4 + 2] = ms.data[t * 3 + 2]; px[t * 4 + 3] = 1;
  }
  return px;
}

/** Both tables of a world. `ms: false` leaves out multiple scattering. */
export function buildLuts(m, o = {}) {
  const tau = buildColumnLut(m, o.tauW, o.tauH);
  const ms = o.ms === false ? null : buildMsLut(m, tau, o);
  return { tau, ms };
}

// ---------------------------------------------------------------------------------------------------------------
// What the ground gets, and what a whole disc looks like (for the surface shader's twin and for checks).

const gT = [0, 0, 0], gP = [0, 0, 0];
/**
 * Sunlight left after the slant path to the ground, per colour (the twin of atmoSunTransmittance() in GLSL).
 * @param {number} mu0 cosine of the Sun's zenith angle at the ground
 */
export function sunTransmittance(m, luts, mu0, sunAngR = 0.0046, out = [0, 0, 0]) {
  tauStar(m, luts.tau, 0, Math.max(mu0, 0), gT);
  const vis = sunVisible(0, mu0, sunAngR);
  for (let k = 0; k < 3; k++) out[k] = Math.exp(-gT[k]) * vis;
  return out;
}

/**
 * Brightness of a white, matte, level patch of ground, per colour, as a fraction of what it would be with the Sun
 * overhead and no air: direct sunlight through the slant path plus the light of the sky (the twin of
 * atmoGroundLight() in GLSL). Stays above zero a little after sunset: that is twilight.
 */
export function groundLight(m, luts, mu0, sunAngR = 0.0046, out = [0, 0, 0]) {
  sunTransmittance(m, luts, mu0, sunAngR, out);
  msLookup(m, luts.ms, 0, mu0, gP);
  // the table holds the mean radiance of scattered light over all directions; over a dark ground the sky's half is
  // twice that, and a level patch collects PI times the sky's radiance
  for (let k = 0; k < 3; k++) out[k] = Math.max(mu0, 0) * out[k] + 2 * Math.PI * gP[k];
  return out;
}

/**
 * Geometric albedo of the world with its air, per colour: the brightness of the whole disc with the Sun straight
 * behind the observer, relative to a flat white matte disc of the planet's own radius.
 * @param {number[]} [surfaceAlbedo] reflectance of the matte surface underneath (default: the model's groundAlbedo)
 */
export function geometricAlbedo(m, luts, surfaceAlbedo = m.groundAlbedo, nb = 96, n = 24) {
  const out = [0, 0, 0], gl = [0, 0, 0];
  const bMax = 1 + m.top;
  for (let i = 0; i < nb; i++) {
    const b = ((i + 0.5) / nb) * bMax;
    const ground = b < 1;
    const { L, Tsurface } = integrateRay(m, luts, { b, pds: 0, dds: -1, ground, n });
    if (ground) groundLight(m, luts, Math.sqrt(1 - b * b), 0.0046, gl);
    for (let k = 0; k < 3; k++) {
      const I = Math.PI * L[k] + (ground ? Tsurface[k] * surfaceAlbedo[k] * gl[k] : 0);
      out[k] += (2 * I * b * bMax) / nb;
    }
  }
  return out;
}
