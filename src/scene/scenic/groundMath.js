// The arithmetic of "standing on a world" (brief stage 2, tasks 2.3 to 2.5), in plain JavaScript: no three.js, no
// DOM, so it runs under `node --test` (tests/numeric/ground.test.mjs). ground.js draws with it, and
// glsl/groundChunks.js holds the same formulas in GLSL: where a function here has a twin there, the comment says so.
//
// AXES. Everything local is in the observer's own axes, [east, north, up], in METRES from the eye: that is the point
// of brief 2.3 (no large numbers on the ground). The eye stands `eyeM` above a sphere of radius `radiusM` (the
// world's radius under the observer plus the altitude of the place).
//
// LIGHT. Radiance units are those of lighting.js: 1.0 = a white matte surface facing the Sun at 1 AU.
//
// THE SKY is the atmosphere model of glsl/atmoMath.js (read its header for what is approximate), integrated along
// each line of sight from the eye, which is inside the air. Heights there are in planet radii.
import { atmosphereOf } from '../../data/atmospheres.js';
import {
  columns, tauOf, tauStar, sourceJ, phaseRayleigh, phaseHaze, horizonCos, sunVisible, msLookup, densities, groundLight,
} from './glsl/atmoMath.js';

const DEG = Math.PI / 180;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** Luminance of a linear [r, g, b]. */
export const luminance = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/** Eye height above the ground when the observer does not give one, metres. */
export const EYE_HEIGHT_M = 2;

// ---------------------------------------------------------------------------------------------------- the horizon

/**
 * The horizon of a smooth sphere seen from a height above it.
 * @param {number} radiusM radius of the ground sphere, metres
 * @param {number} eyeM height of the eye above it, metres
 * @returns {{dipRad:number, dipDeg:number, distM:number, arcM:number}} dip: how far the horizon lies below level;
 *   distM: straight-line distance from the eye to the horizon; arcM: the same measured along the ground
 */
export function horizon(radiusM, eyeM) {
  const h = Math.max(eyeM, 0);
  // h (2R + h) is (R + h)^2 - R^2 without the subtraction of two huge squares
  const distM = Math.sqrt(h * (2 * radiusM + h));
  const dipRad = Math.atan2(distM, radiusM);
  return { dipRad, dipDeg: dipRad / DEG, distM, arcM: radiusM * dipRad };
}

/**
 * Distance from the eye to the ground along a unit direction (local axes), or Infinity when the line of sight clears
 * the horizon. The twin of groundDistance() in GLSL. Written as c / (b + sqrt(b^2 - c)) so that single precision
 * keeps its digits two metres above a sphere six thousand kilometres across.
 * @param {number[]} dir unit [east, north, up]
 * @param {number} radiusM radius of the ground sphere
 * @param {number} eyeM height of the eye above it
 * @param {(x:number)=>number} [f] rounding applied to every step (Math.fround emulates a graphics card)
 */
export function groundDistance(dir, radiusM, eyeM, f = (x) => x) {
  const A = f(radiusM + eyeM);
  const b = f(-dir[2] * A);
  const c = f(eyeM * f(2 * radiusM + eyeM));
  const disc = f(f(b * b) - c);
  if (!(dir[2] < 0) || disc < 0) return Infinity;
  return f(c / f(b + f(Math.sqrt(disc))));
}

/**
 * Fraction of the Sun's disc that stands above a straight horizon (0 = set, 0.5 = its centre is on the horizon,
 * 1 = clear). The twin of sunAbove() in GLSL.
 * @param {number} altRad altitude of the Sun's centre above level
 * @param {number} dipRad how far the horizon lies below level
 * @param {number} sunAngR the Sun's angular radius
 */
export function sunAboveHorizon(altRad, dipRad, sunAngR) {
  const x = clamp((altRad + dipRad) / Math.max(sunAngR, 1e-9), -1, 1);
  return clamp(0.5 + (x * Math.sqrt(1 - x * x) + Math.asin(x)) / Math.PI, 0, 1);
}

// ------------------------------------------------------------------------------------------- which kind of sky

/**
 * Worlds whose sky cannot be seen through from the ground (brief 2.5). They are drawn as an even overcast.
 *
 * WHAT IS FROM THE LITERATURE AND WHAT IS NOT. (Second fact-check, 2026-12-22: the numbers that were "typed from
 * memory" were compared with published sources. Each line below says what was read, what was corrected, and what
 * is still an estimate.)
 * Venus, the light level. `meanFraction`: about 2.5 percent of the sunlight that falls on Venus reaches the ground,
 *   averaged over the planet: Tomasko et al. 1980 (J. Geophys. Res. 85, 8167), from the Pioneer Venus probes, who give
 *   about 17 W/m2 absorbed at the ground; Venera 8 found about 1.5 percent at its site (Avduevsky et al. 1973, J.
 *   Atmos. Sci. 30, 1215). Both figures were read from abstracts on 2026-12-22, not from the papers. Venera 11
 *   measured 89.4 W/m2 coming down at its site, 3.4 percent of the sunlight at Venus (as given by Grandidier et al.
 *   2018, IEEE J. Photovolt. 8, 1621). These are for all of sunlight, not for visible light alone, which is assumed
 *   here to fare the same.
 * Venus, how the level follows the Sun's height: NOT measured. It is the two-stream result for a thick layer that
 *   scatters without absorbing, light on the ground proportional to mu (2/3 + mu), mu = sine of the Sun's height.
 * Venus, the colour (`tint`, relative red, green, blue): AN ESTIMATE. That the light at the ground is orange is
 *   measured: the Venera 9 and 10 photometers found a spectrum at the surface that answers to an orange colour
 *   (Golovin, Moshkin & Ekonomov 1977, in translation NASA TM-75716). The three ratios themselves are from no
 *   table: they were typed from memory of the Venera 13 and 14 spectra, which fall steeply towards the blue
 *   (Moroz et al.).
 * Venus, `fogPerM`: computed, not measured: Rayleigh scattering by carbon dioxide at 92 bar and 737 K (NASA Venus
 *   Fact Sheet, read 2026-12-22) with the cross-section of Sneep and Ubachs 2005 and its wavelength^-4.13 scaling,
 *   as atmospheres.js uses them. (Recomputed on 2026-12-22 when the scaling was corrected from 4.08: red fell and
 *   blue rose by one percent.) It says green light is scattered once in about a kilometre: distant ground fades
 *   into the sky.
 * Venus, `twilight` (how fast the light dies after sunset, as a sine of the Sun's depth): a guess.
 * Titan, the light level and colour: NOT a constant. They come from the app's own model of Titan's haze
 *   (atmospheres.js). The haze's optical depth there is measured (Tomasko et al. 2008); its albedo and its forward
 *   lobe are fitted, so that Titan has its measured brightness seen from outside AND so that the light on the
 *   ground is what Huygens found: 10 to 11 percent of the sunlight at the top of the air (Tomasko et al. 2005,
 *   Nature 438, 765, as cited by Hoerst 2017, J. Geophys. Res. Planets 122, 432; a figure for all of sunlight,
 *   assumed here to hold for visible light). With the Sun 60 degrees up the model lights white level ground to
 *   8.8 percent of what a white card facing the Sun would show without air, which is 10 percent of the sunlight
 *   falling on a level surface above the air (before the haze was put at its measured depth, on 2026-12-22, the
 *   same two figures were 9.1 and 10.5). That is a thousandth of full sunlight on Earth and about that of ten
 *   minutes after sunset there (M. Tomasko's statement of 2005, read on 2026-12-22 as quoted on a web forum, not
 *   from the paper). The colour, red to green to blue as 1 : 0.26 : 0.015, is the model's and is not measured.
 * `groundAlbedo` (red, green, blue reflectance of the soil). The map of either world shows its clouds or haze,
 *   never its ground.
 *   Venus: dark and without colour in visible light. Golovin et al. 1977 give the albedo of the ground at the
 *   Venera 9 and 10 sites as about 0.1 (its change with wavelength only in a figure, good to 25 or 30 percent);
 *   Pieters et al. found the surface at those sites dark and without significant colour in visible light,
 *   brighter only beyond 0.7 micrometres (their conference abstract, NASA NTRS 19870013979, was read; their
 *   paper of 1986, Science 234, 1379, was seen in a search summary only). Hence 0.10 in all three colours.
 *   (Until 2026-12-22 a reddish 0.16, 0.13, 0.10 stood here, typed from memory: the sources do not bear out
 *   the tilt.)
 *   Titan: AN ESTIMATE. The reflectance at the Huygens site has a red slope in visible light and peaks between
 *   800 and 900 nm (Schroeder & Keller 2008, Planet. Space Sci. 56, 753, whose values are higher than those of
 *   Tomasko et al. 2005); the peak is about 0.18 near 830 nm (seen in a search summary only, not read in a paper).
 *   No numbers for 440 to 680 nm were reached. The three used here keep the slope and stay under the peak: the
 *   red was lowered from 0.18 to 0.16 on 2026-12-22, because 0.18 belongs at 830 nm and not at 680.
 */
export const OPAQUE_SKIES = {
  venus: {
    meanFraction: 0.025,
    tint: [1.0, 0.55, 0.12],
    twilight: 0.05,
    fogPerM: [4.07e-4, 9.77e-4, 2.46e-3],
    groundAlbedo: [0.10, 0.10, 0.10],
    gloom: 'an orange-yellow gloom',
  },
  titan: {
    fromModel: true,
    groundAlbedo: [0.16, 0.13, 0.08],
    gloom: 'a deep orange-brown twilight',
  },
};

/**
 * What the sky of a world is, seen from its ground.
 *   'none'    no air worth drawing: a black sky, the Sun blazing, stars hidden only by the exposure
 *   'air'     air that can be seen through: the scattering integral
 *   'opaque'  Venus and Titan: nothing in the sky can be seen; an even overcast
 * `clearHaze` (the option labelled "not real" in the interface) draws an opaque world as if it had no air at all.
 * Venus is left without any, not with thin air, because even without its clouds 92 bar of carbon dioxide would hide
 * the Sun's disc; and Titan likewise, so that Saturn is seen as plainly as it can be.
 * @param {string} bodyId
 * @param {boolean} [clearHaze]
 * @returns {'air'|'opaque'|'none'}
 */
export function skyKind(bodyId, clearHaze = false) {
  if (Object.hasOwn(OPAQUE_SKIES, bodyId)) return clearHaze ? 'none' : 'opaque';
  return atmosphereOf(bodyId) ? 'air' : 'none';
}

// ------------------------------------------------------------------------------------------------ the sky integral

/** The lowest line of sight the sky integral is asked for, as a sine of its height: anything lower uses this one. */
export const SKY_MIN_MU = 2e-4;

const cEye = [0, 0, 0], cPt = [0, 0, 0], tPt = [0, 0, 0], jPrev = [0, 0, 0], jCur = [0, 0, 0], phM = [0, 0, 0];

/**
 * Light of the sky along one line of sight from an eye inside the air, and how much of what lies behind it gets
 * through. The twin of groundSky() in GLSL.
 *
 * This is atmoIntegrate() / integrateRay() of the atmosphere model, cut down to the one case met on the ground: the
 * eye inside the air, looking outward. The transmittance comes from the model's column table and only the smooth
 * source function is sampled, at heights spaced quadratically from the eye to the top of the air, exactly as there.
 * The one difference: the columns are always counted FORWARD (from each point out to space along the ray). The
 * general routine does that only when the ray's line passes under the ground behind the eye; from a mountain top it
 * would count them backward through the whole air on the far side, and lose digits in the half-float table.
 *
 * @param {Object} m atmosphereModel()
 * @param {{tau:Object, ms:Object|null}} luts buildLuts()
 * @param {{h:number, mu:number, muS:number, dds:number, n?:number, sunAngR?:number}} ray
 *   h: height of the eye, planet radii; mu: sine of the line of sight's height above level; muS: the same for the
 *   Sun; dds: cosine of the angle between the line of sight and the Sun; n: steps
 * @returns {{L:number[], T:number[]}} L per unit of sunlight (multiply by PI x sunlight for radiance); T what is
 *   left of a point of light behind the air
 */
export function skyIntegrate(m, luts, ray) {
  const { n = 16, sunAngR = 0.0046, dds } = ray;
  const h = clamp(ray.h, 0, m.top);
  const mu = Math.max(ray.mu, SKY_MIN_MU);
  const L = [0, 0, 0], T = [1, 1, 1];
  if (h >= m.top) return { L, T };
  const r0 = 1 + h, s0 = r0 * mu;
  // b = closest distance of the ray's line from the centre; ht = b - 1, from b^2 - 1 = h (2 + h) - s0^2 so that a
  // height of a few metres is not lost beside the 1 (it would be, in the shader's single precision)
  const b = r0 * Math.sqrt(Math.max(1 - mu * mu, 0)), ht = (h * (2 + h) - s0 * s0) / (b + 1);
  // the Sun's direction resolved along the ray and across it: pds as in atmoMath.js
  const pds = b > 1e-6 ? (ray.muS * r0 - s0 * dds) / b : 0;
  columns(m, luts.tau, h, mu, cEye);
  const phR = phaseRayleigh(dds);
  phaseHaze(m, dds, phM);
  let tp0 = 1, tp1 = 1, tp2 = 1;
  for (let j = 0; j <= n; j++) {
    const u = j / n;
    const hh = h + (m.top - h) * u * u;
    const s = Math.sqrt(Math.max((hh - ht) * (2 + hh + ht), 0));
    const r = 1 + hh;
    columns(m, luts.tau, hh, Math.min(s / r, 1), cPt);
    for (let k = 0; k < 3; k++) cPt[k] = Math.max(cEye[k] - cPt[k], 0);
    tauOf(m, cPt, tPt);
    sourceJ(m, luts, hh, (b * pds + s * dds) / r, phR, phM, sunAngR, jCur);
    const t0 = Math.exp(-tPt[0]), t1 = Math.exp(-tPt[1]), t2 = Math.exp(-tPt[2]);
    if (j > 0) {
      L[0] += 0.5 * (jPrev[0] + jCur[0]) * Math.max(tp0 - t0, 0);
      L[1] += 0.5 * (jPrev[1] + jCur[1]) * Math.max(tp1 - t1, 0);
      L[2] += 0.5 * (jPrev[2] + jCur[2]) * Math.max(tp2 - t2, 0);
    }
    jPrev[0] = jCur[0]; jPrev[1] = jCur[1]; jPrev[2] = jCur[2];
    tp0 = t0; tp1 = t1; tp2 = t2;
  }
  T[0] = tp0; T[1] = tp1; T[2] = tp2;
  return { L, T };
}

/** Unit vector [east, north, up] for a compass bearing and a height, both in degrees (north 0, east 90). */
export function localDirection(azDeg, altDeg) {
  const a = azDeg * DEG, e = altDeg * DEG;
  return [Math.sin(a) * Math.cos(e), Math.cos(a) * Math.cos(e), Math.sin(e)];
}

/**
 * Radiance of the sky in one direction, and what is left of anything behind it.
 * @param {Object} m model     @param {Object} luts its tables
 * @param {{heightM:number, view:number[], sun:number[], sunlight?:number, steps?:number, sunAngR?:number}} o
 *   heightM: the eye above the model's surface; view, sun: unit [east, north, up]; sunlight: 1 / d^2 (times what an
 *   eclipse leaves)
 * @returns {{radiance:number[], transmittance:number[]}}
 */
export function skyRadiance(m, luts, o) {
  const { view, sun, sunlight = 1, steps = 16, sunAngR = 0.0046 } = o;
  const dds = view[0] * sun[0] + view[1] * sun[1] + view[2] * sun[2];
  const r = skyIntegrate(m, luts, { h: o.heightM / (m.radiusKm * 1000), mu: view[2], muS: sun[2], dds, n: steps, sunAngR });
  return { radiance: r.L.map((x) => x * Math.PI * sunlight), transmittance: r.T };
}

/**
 * The sky of any world in one direction, whatever kind of sky it has: what is up there, and what shows through it.
 *   'none'    no light of its own, and everything behind it is seen
 *   'opaque'  the overcast's light, and nothing behind it is seen
 *   'air'     the scattering integral
 * @param {{bodyId:string, clearHaze?:boolean, air?:{model:Object, luts:Object}|null, heightM?:number, view:number[],
 *   sun:number[], sunlight?:number, steps?:number, sunAngR?:number}} o air: the world's atmosphere model and tables
 *   (needed for 'air', and for Titan's overcast)
 * @returns {{kind:'air'|'opaque'|'none', radiance:number[], transmittance:number[]}}
 */
export function skyOf(o) {
  const kind = skyKind(o.bodyId, !!o.clearHaze);
  if (kind === 'none') return { kind, radiance: [0, 0, 0], transmittance: [1, 1, 1] };
  if (kind === 'opaque') {
    const k = overcastSky(o.view[2]);
    return { kind, radiance: overcastLight(o.bodyId, o.sun[2], o.sunlight ?? 1, o.air ?? null).map((x) => x * k), transmittance: [0, 0, 0] };
  }
  const r = skyRadiance(o.air.model, o.air.luts, { heightM: o.heightM ?? EYE_HEIGHT_M, view: o.view, sun: o.sun, sunlight: o.sunlight, steps: o.steps, sunAngR: o.sunAngR });
  return { kind, radiance: r.radiance, transmittance: r.transmittance };
}

const tS = [0, 0, 0];
/**
 * What is left of the Sun's own light when it reaches the eye, per colour: this is what reddens the setting Sun.
 * A Sun below level is given the value at the horizon (the ground hides it anyway).
 * @param {number} heightM the eye above the model's surface
 * @param {number} sunMu sine of the Sun's height above level
 */
export function sunTransmittance(m, luts, heightM, sunMu) {
  const h = clamp(heightM / (m.radiusKm * 1000), 0, m.top);
  tauStar(m, luts.tau, h, Math.max(sunMu, SKY_MIN_MU, horizonCos(h)), tS);
  return [Math.exp(-tS[0]), Math.exp(-tS[1]), Math.exp(-tS[2])];
}

const psi = [0, 0, 0], rho = [0, 0, 0];
/**
 * Everything the ground pass needs from the air, worked out once per frame (the Sun stands at the same height over
 * the whole patch of ground in view, and the eye's height does not change along a line of sight that ends a few
 * kilometres away):
 *   direct    radiance of a white matte surface FACING the Sun, lit by the Sun alone through its slant path
 *   ambient   radiance of white LEVEL ground lit by the sky alone (twilight included)
 *   haze      the air between the eye and the ground. Along a path of t metres what is left of the ground's light is
 *             exp(-ext t), and the air adds (1 - exp(-ext t)) x (rayleigh x phaseR + mie x phaseM + even), where the
 *             phase functions are those of the model for the angle between the line of sight and the Sun. That is
 *             the model's source function at the eye, split by phase function. (Thin or thick, the result tends to
 *             the colour of the sky at the horizon as the ground recedes.)
 * All in radiance units, sunlight and eclipse included.
 * @param {{heightM:number, sunMu:number, sunlight?:number, sunAngR?:number, sunUp?:number}} o sunUp: fraction of
 *   the Sun's disc above the ground's own horizon (default: from sunMu, for level ground)
 */
export function groundAir(m, luts, o) {
  const { sunMu, sunlight = 1, sunAngR = 0.0046 } = o;
  const h = clamp(o.heightM / (m.radiusKm * 1000), 0, m.top);
  const up = o.sunUp ?? sunAboveHorizon(Math.asin(clamp(sunMu, -1, 1)), 0, sunAngR);
  const tSun = sunTransmittance(m, luts, o.heightM, sunMu);
  msLookup(m, luts.ms, h, sunMu, psi);
  densities(m, h, rho);
  // the air around the eye sees the Sun for as long as the model's own smooth sphere lets it
  const vis = sunVisible(h, sunMu, sunAngR);
  const metres = m.radiusKm * 1000;
  const out = { direct: [0, 0, 0], ambient: [0, 0, 0], haze: { ext: [0, 0, 0], rayleigh: [0, 0, 0], mie: [0, 0, 0], even: [0, 0, 0] } };
  for (let k = 0; k < 3; k++) {
    out.direct[k] = sunlight * tSun[k] * up;
    // the table holds the mean scattered radiance over all directions: level ground collects 2 PI of it (atmoMath.js)
    out.ambient[k] = sunlight * 2 * Math.PI * psi[k];
    const sR = m.betaR[k] * rho[0], sM = m.betaMs[k] * rho[1], sL = m.betaLs[k] * rho[2];
    const sStar = sR + m.betaMsS[k] * rho[1] + m.betaLsS[k] * rho[2];
    const sigT = Math.max(sR + m.betaMeS[k] * rho[1] + m.betaLeS[k] * rho[2], 1e-30);
    const lit = Math.PI * sunlight * tSun[k] * vis / sigT;
    out.haze.ext[k] = sigT / metres;
    out.haze.rayleigh[k] = lit * (sR + (m.layerRayleigh ? sL : 0));
    out.haze.mie[k] = lit * (sM + (m.layerRayleigh ? 0 : sL));
    out.haze.even[k] = Math.PI * sunlight * sStar * psi[k] / sigT;
  }
  return out;
}

// ------------------------------------------------------------------------------------------------- overcast skies

/** A smooth "no less than zero": x well above zero, an exponential tail of width s below it. */
const softPlus = (x, s) => (x > 20 * s ? x : s * Math.log1p(Math.exp(x / s)));

/**
 * Radiance of white level ground under an opaque sky, per colour (brief 2.5: brighter by day than by night).
 * See OPAQUE_SKIES for where the numbers come from.
 * @param {string} bodyId 'venus' | 'titan'
 * @param {number} sunMu sine of the Sun's height above level
 * @param {number} sunlight 1 / d^2, times what an eclipse leaves
 * @param {{model:Object, luts:Object}|null} [air] the world's atmosphere model and tables (needed for Titan)
 * @returns {number[]} [r, g, b]
 */
export function overcastLight(bodyId, sunMu, sunlight, air = null) {
  const o = OPAQUE_SKIES[bodyId];
  if (!o) return [0, 0, 0];
  if (o.fromModel) {
    if (!air) return [0, 0, 0];
    return groundLight(air.model, air.luts, sunMu).map((x) => x * sunlight);
  }
  const mu = softPlus(sunMu, o.twilight);
  // two-stream transmission of a thick layer that scatters without absorbing, scaled so that its mean over the
  // day side is the measured fraction: the mean of mu (2/3 + mu) over the sunlit hemisphere's flux is 4/3 of mu's
  const level = o.meanFraction * mu * (2 / 3 + mu) / (4 / 3);
  const y = luminance(o.tint);
  return o.tint.map((c) => (sunlight * level * c) / y);
}

/**
 * Radiance of an overcast sky at a given height above the horizon, as a multiple of the radiance of white level
 * ground under it: the standard overcast sky (Moon and Spencer 1942, the CIE overcast sky), three times as bright
 * overhead as at the horizon. Its light on level ground is 7 PI / 9 of the zenith's radiance, hence the 9/7.
 * The twin of the overcast pass in GLSL.
 * @param {number} mu sine of the height above the horizon
 */
export const overcastSky = (mu) => (9 / 7) * (1 + 2 * clamp(mu, 0, 1)) / 3;

/** Extinction of the air at ground level under an opaque sky, per metre and per colour (distant ground fades). */
export function overcastFog(bodyId, air = null) {
  const o = OPAQUE_SKIES[bodyId];
  if (!o) return [0, 0, 0];
  if (o.fogPerM) return o.fogPerM;
  if (!air) return [0, 0, 0];
  const m = air.model, metres = m.radiusKm * 1000;
  return [0, 1, 2].map((k) => (m.betaR[k] + m.betaMeS[k]) / metres);
}

// ------------------------------------------------------------------------------- light from the other worlds

/**
 * Light from a sunlit world in the sky (Earthshine on the Moon, Jupiter-shine on Europa, moonlight): the radiance of
 * a white matte surface facing that world, in units of full sunlight at 1 AU. It is the definition of the geometric
 * albedo: at full phase a sphere returns albedo x (radius / distance)^2 of the sunlight that falls on it. The phase
 * law is that of a matte sphere, as in lighting.js.
 * @param {number} albedo geometric albedo
 * @param {number} radiusAu its radius      @param {number} sunDistAu its distance from the Sun
 * @param {number} distAu its distance from the observer
 * @param {number} phaseRad angle Sun - world - observer
 */
export function worldshine(albedo, radiusAu, sunDistAu, distAu, phaseRad) {
  const a = Math.abs(phaseRad);
  const phi = (Math.sin(a) + (Math.PI - a) * Math.cos(a)) / Math.PI;
  return (albedo * Math.max(phi, 0) * radiusAu * radiusAu) / (sunDistAu * sunDistAu * distAu * distAu);
}

// --------------------------------------------------------------------------------------- stars, and the exposure

/**
 * How much the sky's own brightness should fade the stars: 0 under a dark sky, 1 under a bright one.
 * An eye sees stars against a sky by its absolute brightness, so this depends on the sky's luminance in the units of
 * lighting.js and not on the exposure. The two ends are set on Earth's twilight as this model draws it: all stars
 * hidden until about sunset, the brightest out with the Sun 4 to 6 degrees down, every star out by about 10
 * (in life the faintest take until 15 to 18). An airless world's sky has no brightness: 0, even at noon.
 * @param {number} skyLuminance mean luminance of the sky away from the Sun
 */
export function skyDimOf(skyLuminance) {
  if (!(skyLuminance > 0)) return 0;
  return smoothstep(-6.0, -2.5, Math.log10(skyLuminance));
}

/** Directions the sky is metered in: heights above the horizon and bearings from the Sun, degrees. */
const METER_ALT = [15, 40, 75], METER_AZ = [50, 130];

/**
 * Mean radiance of the sky away from the Sun (six lines of sight, eight steps each): for skyDimOf() and for the
 * exposure.
 * @param {{heightM:number, sunMu:number, sunlight?:number, sunAngR?:number}} o
 * @returns {number[]} [r, g, b]
 */
export function meterSky(m, luts, o) {
  const { sunMu, sunlight = 1, sunAngR = 0.0046 } = o;
  const h = o.heightM / (m.radiusKm * 1000), sunC = Math.sqrt(Math.max(1 - sunMu * sunMu, 0));
  const sum = [0, 0, 0];
  for (const alt of METER_ALT) {
    for (const az of METER_AZ) {
      const mu = Math.sin(alt * DEG), c = Math.cos(alt * DEG);
      const dds = c * Math.cos(az * DEG) * sunC + mu * sunMu;
      const r = skyIntegrate(m, luts, { h, mu, muS: sunMu, dds, n: 8, sunAngR });
      for (let k = 0; k < 3; k++) sum[k] += r.L[k];
    }
  }
  const k = (Math.PI * sunlight) / (METER_ALT.length * METER_AZ.length);
  return sum.map((x) => x * k);
}

/** The automatic exposure is never raised by more than this on a surface (about fourteen stops). */
export const BOOST_MAX = 2e4;
/**
 * How far to raise the automatic exposure when the place is dimmer than open sunlight (after sunset, in an eclipse,
 * under an overcast, by planet-light): a suggestion for the code that owns the exposure.
 * An eye adapts, but not all the way, or dusk would look like noon. `relative` = light on a white card lying on the
 * ground, as a fraction of unobstructed sunlight at this distance from the Sun; the card is then shown at
 * relative^0.3 of white: 1 at noon, 0.5 under Titan's haze, 0.15 at the end of civil twilight, 0.03 by full Moon.
 * @param {number} relative
 * @returns {number} a multiplier, 1 .. BOOST_MAX
 */
export function exposureBoost(relative) {
  if (!(relative > 0)) return BOOST_MAX;
  return clamp(Math.pow(relative, -0.7), 1, BOOST_MAX);
}

// ----------------------------------------------------------------------------------- what the ground looks like

/**
 * The generated ground of each kind of world (surfaces.js `procedural`). ALL OF IT IS ILLUSTRATIVE: nobody measured
 * the stones at the spot the user picked. Each number is a strength, 0 = none, 1 = the usual.
 *   stones      loose rocks, from pebbles to boulders       stoneTone   their brightness against the soil
 *   craters     small bowls, a few to a few tens of metres  mottle      broad light and dark patches
 *   undulation  gentle rise and fall, seen by its shading   grain       fine speckle of the soil
 *   water       1 = open water: ripples, no stones (Earth without a map, or where its map says sea)
 */
export const GROUND_LOOKS = {
  rock: { stones: 1, stoneTone: 0.8, craters: 0.6, mottle: 0.6, undulation: 1, grain: 1, water: 0 },
  comet: { stones: 1.4, stoneTone: 0.85, craters: 0.3, mottle: 0.5, undulation: 1.6, grain: 1.2, water: 0 },
  ice: { stones: 0.35, stoneTone: 1.12, craters: 0.25, mottle: 0.8, undulation: 1.2, grain: 0.6, water: 0 },
  lava: { stones: 0.25, stoneTone: 0.7, craters: 0, mottle: 1.3, undulation: 0.7, grain: 0.8, water: 0 },
  haze: { stones: 0.9, stoneTone: 0.85, craters: 0, mottle: 0.5, undulation: 0.8, grain: 1, water: 0 },
  gas: { stones: 0, stoneTone: 1, craters: 0, mottle: 0.3, undulation: 0.5, grain: 0.3, water: 0 },
  ocean: { stones: 0.8, stoneTone: 0.8, craters: 0, mottle: 0.7, undulation: 1, grain: 1, water: 0 },
};

/**
 * The ground of a world: the look of its kind, with craters only where there is no air to speak of (rain, wind and
 * lava wipe small craters out: Earth, Venus and Titan have none, Mars few).
 * @param {Object} surface record from surfaceOf()
 * @param {string} bodyId
 * @param {{hasMap?:boolean}} [o]
 */
export function groundLook(surface, bodyId, o = {}) {
  const look = { ...(GROUND_LOOKS[surface?.procedural] ?? GROUND_LOOKS.rock) };
  const air = atmosphereOf(bodyId);
  if (air?.rayleigh) look.craters = bodyId === 'mars' ? 0.15 : 0;
  if (Number.isFinite(surface?.craters)) look.craters *= Math.min(1.5, Math.max(0.2, surface.craters));
  // Earth without a map is drawn in its average colour, the blue of its seas: so draw the sea
  if (surface?.procedural === 'ocean' && !o.hasMap) Object.assign(look, { water: 1, stones: 0, craters: 0 });
  return look;
}

/**
 * The sentence the interface shows about the ground and sky (ground rule 2: never pass invention off as data).
 * Plain English, no dashes.
 * @param {{kind:'air'|'opaque'|'none', bodyId:string, bodyName?:string, hasMap:boolean, clearHaze?:boolean}} o
 */
export function groundNote(o) {
  const opaque = Object.hasOwn(OPAQUE_SKIES, o.bodyId);
  let note;
  if (opaque) note = 'Ground is illustrative: its colour and its shape are generated, because the maps of this world show its clouds and not its ground.';
  else if (o.hasMap) note = 'Ground is illustrative: its colour comes from the map at this spot, its shape is generated.';
  else note = 'Ground is illustrative: its colour is the average colour of this world, its shape is generated.';
  if (opaque && o.clearHaze) note += ' The haze is cleared, which is not real: the sky is drawn as if this world had no air.';
  else if (opaque) note += ` The sky is opaque: nothing in it can be seen from the ground, only ${OPAQUE_SKIES[o.bodyId].gloom}.`;
  return note;
}

/**
 * A stable offset for the generated ground, so that two places on a world do not show the same stones: metres east
 * and north, from the place's latitude and longitude (multiples of a quarter metre under 4 km, which single
 * precision holds exactly).
 */
export function groundSeed(bodyId, latDeg = 0, lonDeg = 0) {
  let h = 2166136261;
  const key = `${bodyId}|${Math.round(latDeg * 1e4)}|${Math.round(lonDeg * 1e4)}`;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
  const next = () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return (h >>> 0) / 4294967296; };
  return [Math.round(next() * 16384) / 4, Math.round(next() * 16384) / 4];
}
