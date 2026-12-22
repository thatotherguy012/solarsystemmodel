// Planetary rings in the scenic look (brief task 1.5): Saturn's rings as a sheet of scattering particles.
//
// GEOMETRY. The rings are about 10 m thick and 270,000 km across: an infinitely thin sheet in the body's equatorial
// plane (z = 0 in body axes), at true size. The mesh is only a PROXY, a very flat solid that encloses the sheet
// (proxyDisc); each fragment casts its line of sight onto the plane z = 0 itself and writes the depth of that point. Two
// things come from doing it this way:
//   - seen edge-on, a flat mesh is thinner than a pixel and the rasteriser can only draw broken dashes. The proxy is
//     lifted off the plane by about a pixel (as seen from the camera), so every pixel the rings cross is drawn, and
//     the shader averages several lines of sight across such a pixel: the rings thin to a hairline, then to nothing;
//   - the radius under a pixel, and how much ring the pixel covers, are known exactly, so the profile is read at the
//     right mip level (no moire from the fine structure at grazing angles).
// The shader works in body axes with lengths in equatorial radii, like bodyMaterial.js.
//
// LIGHT. A sheet of particles of normal optical depth tau, lit by the Sun at elevation B' (mu0 = |sin B'|) and seen
// at elevation B (mu = |sin B|), scatters sunlight once towards the viewer with (Chandrasekhar 1960, single
// scattering by a plane-parallel layer; I/F = 1 is a white matte surface facing the Sun):
//     same side as the Sun (reflection)     I/F = w P / 4 * mu0 / (mu + mu0) * (1 - exp(-tau/mu - tau/mu0))
//     other side (diffuse transmission)     I/F = w P / 4 * mu0 / (mu - mu0) * (exp(-tau/mu) - exp(-tau/mu0))
// with w the particles' albedo and P their phase function. That is why the two faces look different: on the sunlit
// face brightness grows with the amount of material and saturates (B ring brightest); on the other face it peaks
// where tau is about mu and falls to nothing where the ring is opaque (B ring dark, C ring and Cassini Division
// glowing). What is behind shows through by exp(-tau/mu).
//
// PHASE FUNCTION: two lobes (choices, see PHOTOMETRY below).
//   - big particles (centimetres to metres, nearly all of the main rings): a backscattering power law
//     P(alpha) = c (pi - alpha)^3.09, the "Callisto-like" law Dones, Cuzzi & Showalter (1993, Icarus 105) fitted to
//     Voyager photometry of the A ring, times a narrow opposition surge (about 35% inside half a degree);
//   - fine dust (the F and D rings, the gaps, a few per cent of the main rings): a forward-scattering
//     Henyey-Greenstein lobe, g = 0.75. This is what makes the rings glow when the Sun is behind them.
// A small multiple-scattering term (isotropic, Hapke's approximation of Chandrasekhar's H-functions) fills in the
// dense rings, and EMPIRICALLY less light is let through to the unlit face where the particles clump into
// self-gravity wakes (A and B rings), as Cassini's unlit-side pictures show. Both are marked below.
//
// SHADOW. Saturn's shadow is cast by the planet's spheroid (radiiAu of the item), with a soft edge as wide as the
// Sun's disc makes it (plus one pixel of anti-aliasing).
//
// MAP. In the full edition a `rings` map (RGBA strip along the radius, u = 0 at manifest innerKm, u = 1 at outerKm)
// adds fine radial detail and tints the colour. The profile (ringProfile.js) stays in charge of how much material
// there is, so gaps, shadows on the planet and transparency agree in both editions.
// Without a map (light edition) the A and B rings get faint made-up grooves instead, finer than the profile holds:
// ILLUSTRATIVE, see FINE_STRUCTURE and RING_ILLUSTRATIVE_NOTE.
//
// PLUGIN. createRings({ maps }) returns { name: 'rings', update(fc, ctx), setVisible(on) } for scenic.use().
// The shader needs the renderer's logarithmic depth buffer (the app's renderer and dev/harness.js both have it).
import * as THREE from 'three';
import { AU_KM } from '../../astro/constants.js';
import { getBodyFrame } from '../../sim/ephemeris.js';
import { sharedUniforms, TONEMAP_GLSL, SUN_RADIUS_AU } from './lighting.js';
import { RING_INNER_KM, RING_OUTER_KM, ringDetailTextures } from './ringProfile.js';

// ---- photometry: constants and JavaScript twins of the shader's formulas ------------------------------------------------

/**
 * The scattering model's constants (see the header). Chosen, not measured, unless noted.
 *   bigExponent     power-law exponent of the big particles' phase function (Dones et al. 1993: 3.09, measured)
 *   oppositionGain  extra brightness at exactly zero phase (0.35 = 35%)
 *   oppositionHalf  tan(alpha / 2) at which the surge has halved (0.003 = 0.34 degrees)
 *   dustG           Henyey-Greenstein asymmetry of the dust lobe (forward)
 *   dustAlbedo      single-scattering albedo of dust
 *   wakeK           EMPIRICAL: diffuse transmission is multiplied by exp(-wakeK * tau) where the ring is clumped
 *                   into wakes (chosen by eye so the unlit A ring is no brighter than the Cassini Division)
 *   msK             multiply scattered light leaks through a thick ring as exp(-msK * tau)
 */
export const PHOTOMETRY = { bigExponent: 3.09, oppositionGain: 0.35, oppositionHalf: 0.003, dustG: 0.75, dustAlbedo: 0.85, wakeK: 2.0, msK: 1.2 };

/** Normalisation of the power-law phase function: c with (1/2) * integral of c (pi - a)^n sin a da = 1. */
const BIG_NORM = (() => {
  const n = PHOTOMETRY.bigExponent, steps = 4000, h = Math.PI / steps;
  let sum = 0;
  for (let i = 0; i <= steps; i++) {
    const x = i * h;
    sum += (i === 0 || i === steps ? 1 : i % 2 ? 4 : 2) * Math.pow(x, n) * Math.sin(x);
  }
  return 2 / ((sum * h) / 3);
})();

/**
 * Phase function of the big ring particles (4 pi normalised without the surge, which adds under 1% to the integral).
 * @param {number} alpha phase angle Sun - particle - viewer, radians (0 = Sun behind the viewer)
 */
export function phaseBig(alpha) {
  const a = Math.min(Math.max(alpha, 0), Math.PI);
  return BIG_NORM * Math.pow(Math.PI - a, PHOTOMETRY.bigExponent) * (1 + PHOTOMETRY.oppositionGain / (1 + Math.tan(a / 2) / PHOTOMETRY.oppositionHalf));
}

/**
 * Phase function of dust: Henyey-Greenstein, forward scattering.
 * @param {number} alpha phase angle, radians (pi = looking straight at the Sun through the dust)
 */
export function phaseDust(alpha) {
  const g = PHOTOMETRY.dustG, d = 1 + g * g + 2 * g * Math.cos(alpha); // cos(scattering angle) = -cos(alpha)
  return (1 - g * g) / (d * Math.sqrt(d));
}

/**
 * Single scattering, sunlit face: mu0 / (mu + mu0) * (1 - exp(-tau/mu - tau/mu0)). Multiply by w P / 4 for I/F.
 * @param {number} tau normal optical depth
 * @param {number} mu sine of the viewer's elevation above the ring plane (positive)
 * @param {number} mu0 sine of the Sun's elevation above the ring plane (positive)
 */
export function slabReflect(tau, mu, mu0) {
  const a = tau / mu, b = tau / mu0;
  return a + b > 0 ? (a / (a + b)) * (1 - Math.exp(-(a + b))) : 0;
}

/**
 * Single scattering, unlit face: mu0 / (mu - mu0) * (exp(-tau/mu) - exp(-tau/mu0)), written so that it stays exact
 * where mu = mu0 (there it is tau/mu * exp(-tau/mu)). Multiply by w P / 4 for I/F.
 */
export function slabTransmit(tau, mu, mu0) {
  const a = tau / mu, b = tau / mu0, x = Math.abs(b - a);
  return a * Math.exp(-Math.min(a, b)) * (x < 1e-4 ? 1 - x / 2 : (1 - Math.exp(-x)) / x);
}

/** Hapke's approximation of Chandrasekhar's H-function for isotropic scatterers of albedo w. */
const hFunction = (x, w) => (1 + 2 * x) / (1 + 2 * x * Math.sqrt(1 - w));

/**
 * Brightness of a piece of ring: the JavaScript twin of the fragment shader (without the planet's shadow and the map).
 * @param {{tau:number, albedo:number[], dust?:number, wake?:number, mu:number, mu0:number, alpha:number, lit:boolean}} p
 *   tau normal optical depth; albedo [r, g, b] of the big particles; dust = fraction of tau in dust; wake = 1 where
 *   the ring is clumped; mu, mu0 = sines of the viewer's and the Sun's elevation; alpha = phase angle, radians;
 *   lit = the viewer is on the same side as the Sun
 * @returns {number[]} I/F in r, g, b (1 = a white matte surface facing the Sun)
 */
export function ringIOverF({ tau, albedo, dust = 0, wake = 0, mu, mu0, alpha, lit }) {
  const m = Math.max(mu, 1e-4), m0 = Math.max(mu0, 1e-4);
  const single = lit ? slabReflect(tau, m, m0) : slabTransmit(tau, m, m0);
  const pb = phaseBig(alpha), pd = phaseDust(alpha);
  const peak = Math.max(albedo[0], albedo[1], albedo[2], 1e-6);
  const thick = slabReflect(tau, m, m0) * (1 - Math.exp(-2 * tau));
  const through = lit ? 1 : Math.exp(-PHOTOMETRY.wakeK * tau * wake);
  return albedo.map((w) => {
    const wDust = PHOTOMETRY.dustAlbedo * (0.5 + 0.5 * (w / peak));
    const wEff = w + (wDust - w) * dust;
    const ms = wEff * (hFunction(m, wEff) * hFunction(m0, wEff) - 1) * thick * (lit ? 1 : Math.exp(-PHOTOMETRY.msK * tau));
    return 0.25 * (((1 - dust) * w * pb + dust * wDust * pd) * single + ms) * through;
  });
}

/**
 * Fraction of the light from behind that a ring lets through along a line of sight: exp(-tau / mu).
 * @param {number} tau normal optical depth
 * @param {number} mu sine of the line of sight's elevation above the ring plane
 */
export const ringTransmission = (tau, mu) => Math.exp(-tau / Math.max(Math.abs(mu), 1e-4));

// ---- shaders -----------------------------------------------------------------------------------------------------------

/** A number as a GLSL float literal. */
const glf = (x) => { const s = String(x); return /[.e]/.test(s) ? s : `${s}.0`; };
/** Most lines of sight averaged across one pixel (used where the sheet is seen nearly edge-on). */
const MAX_SAMPLES = 8;

const VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
uniform float uOuterR;           // outer radius of the rings, equatorial radii
uniform vec3 uCamPosObj;         // camera, body axes, equatorial radii
uniform float uPadAngle;         // about one pixel, radians
varying vec3 vRay;               // from the camera to this point of the proxy: only its direction is used
void main() {
  // lift the two faces of the proxy off the ring plane by about a pixel as seen from the camera, so that rings seen
  // edge-on still cover the pixels they cross (position.z is +1 on the north face, -1 on the south face)
  vec4 mv = modelViewMatrix * vec4(position.xy, 0.0, 1.0);
  float lift = uPadAngle * length(mv.xyz) / length(modelViewMatrix[2].xyz);
  vec3 p = vec3(position.xy, position.z * lift);
  vRay = p * uOuterR - uCamPosObj;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  #include <logdepthbuf_vertex>
}
`;

const FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
${TONEMAP_GLSL}
varying vec3 vRay;
uniform vec3 uSunDirObj;         // unit vector to the Sun, body axes
uniform float uSunIrr;           // sunlight, 1 / (distance in AU)^2
uniform float uSunAngRadius;     // the Sun's angular radius seen from here, radians
uniform vec3 uCamPosObj;         // camera, body axes, equatorial radii
uniform vec3 uRadii;             // the planet's semi-axes / equatorial radius
uniform sampler2D uOptics;       // r = tau, g = tau of dust, b = tau of wake-clumped material (ringProfile.js)
uniform sampler2D uColor;        // rgb = particle albedo
uniform vec3 uProfMap;           // profile coordinate u = radius * x + y; z = its width in texels
uniform sampler2D uRingMap;      // full edition: RGBA strip along the radius (sRGB colour, alpha = opacity)
uniform float uHasMap;
uniform vec4 uMapMap;            // map coordinate u = radius * x + y; z = its width in texels; w = mip level of "coarse"
uniform float uOuterR;           // outer radius of the rings, equatorial radii
uniform float uFade;             // 1 normally; fades the rings in when they are only a few pixels across
uniform vec3 uGlobeRef;          // rough brightness (I/F) of the planet's sunlit globe: see "what is behind" below
uniform vec2 uGlobeShade;        // the globe's terminator softness and limb darkening (surfaces.js)
uniform vec2 uFine;              // x = strength of the made-up fine structure (0 = none), y = equatorial radius in km

const float BIG_N = ${glf(PHOTOMETRY.bigExponent)};
const float BIG_NORM = ${glf(BIG_NORM)};
const float OPP_GAIN = ${glf(PHOTOMETRY.oppositionGain)};
const float OPP_HALF = ${glf(PHOTOMETRY.oppositionHalf)};
const float DUST_G = ${glf(PHOTOMETRY.dustG)};
const float DUST_ALBEDO = ${glf(PHOTOMETRY.dustAlbedo)};
const float WAKE_K = ${glf(PHOTOMETRY.wakeK)};
const float MS_K = ${glf(PHOTOMETRY.msK)};
const int MAX_SAMPLES = ${MAX_SAMPLES};

float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
// sRGB transfer functions (the canvas blends encoded values: see "what is behind")
float encodeS(float x) { return x <= 0.0031308 ? 12.92 * x : 1.055 * pow(x, 1.0 / 2.4) - 0.055; }
vec3 decodeS(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }

// ILLUSTRATIVE fine structure (light edition only: with a ring map the detail comes from the map). The real rings
// are grooved on every scale down to the limit of Cassini's pictures; the profile knows nothing finer than a few
// hundred km. This adds unmeasured ripples of 45 to 420 km to the brightness of the clumped (A and B) rings, so
// they do not look like polished plastic close up. The ripples are not real features.
float hash1(float n) {
  uint x = uint(int(n));
  x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16;
  return float(x) / 4294967295.0;
}
float ripple(float x) {
  float i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(hash1(i), hash1(i + 1.0), f) * 2.0 - 1.0;
}
// km = radius, span = radial stretch of ring under the line of sight: ripples finer than that are left out
float fineStructure(float km, float span) {
  return 0.5 * ripple(km / 420.0) * (1.0 - smoothstep(100.0, 250.0, span))
       + 0.3 * ripple(km / 130.0 + 17.0) * (1.0 - smoothstep(32.0, 78.0, span))
       + 0.2 * ripple(km / 45.0 + 41.0) * (1.0 - smoothstep(11.0, 27.0, span));
}

// Where the line of sight along n meets the ring plane: xy = the point, z = its distance from the camera
// (negative: it does not).
vec3 planeHit(vec3 n) {
  float s = -uCamPosObj.z / n.z;
  if (!(s > 0.0) || s > 1e7) return vec3(0.0, 0.0, -1.0);
  return vec3(uCamPosObj.xy + s * n.xy, s);
}

// Saturn's shadow: 1 in sunlight, 0 in the umbra. The spheroid becomes the unit sphere when space is divided by its
// semi-axes; a ring particle is in shadow when the ray from it to the Sun passes within 1 of the centre.
// edge = half the stretch of ring under this line of sight (anti-aliasing).
float planetShadow(vec3 P, vec3 S, float edge) {
  vec3 p = P / uRadii;
  vec3 s = normalize(S / uRadii);
  float along = dot(p, s);                       // negative: the planet lies towards the Sun
  float dmin = length(p - along * s);            // closest approach of the ray to the centre
  // soft edge: the Sun's disc (the penumbra widens with distance behind the planet) plus the anti-aliasing
  float w = max(-dot(P, S), 0.0) * uSunAngRadius + edge + 1e-6;
  return mix(smoothstep(1.0 - w, 1.0 + w, dmin), 1.0, step(0.0, along));
}

// One line of sight (unit vector n from the camera). du = stretch of profile coordinate it stands for, foot = the
// same as a length. Returns rgb = light scattered by the rings towards the camera (radiance), a = fraction of the
// light from behind that gets through. s = distance to the ring (negative: this line of sight shows no ring);
// behind = brightness on screen of the planet's globe behind the ring there (0 = sky).
vec4 ringSample(vec3 n, float du, float foot, out float s, out float behind) {
  s = -1.0; behind = 0.0;
  vec3 hit = planeHit(n);
  if (hit.z < 0.0) return vec4(0.0, 0.0, 0.0, 1.0);
  vec3 P = vec3(hit.xy, 0.0);
  float r = length(P.xy);
  float u = r * uProfMap.x + uProfMap.y;
  if (u <= 0.0 || u >= 1.0) return vec4(0.0, 0.0, 0.0, 1.0);

  // the planet's globe on this line of sight: in front of the ring it hides it, behind it is the backdrop
  vec3 ro = P / uRadii, rd = n / uRadii;
  float rl = length(rd);
  rd /= rl;
  float bq = dot(ro, rd), disc = bq * bq - (dot(ro, ro) - 1.0);
  vec3 V = -n;
  if (disc > 0.0) {
    float sq = sqrt(disc);
    if (bq > 0.0) { if ((bq - sq) / rl < hit.z) return vec4(0.0, 0.0, 0.0, 1.0); }
    else {
      vec3 gn = normalize((ro + (-bq - sq) * rd) / uRadii);   // the globe's normal where the line of sight meets it
      float lit = clamp((dot(gn, uSunDirObj) + uGlobeShade.x) / (1.0 + uGlobeShade.x), 0.0, 1.0);
      float shade = lit * mix(1.0, sqrt(max(dot(gn, V), 0.0)) * pow(lit, 0.25), uGlobeShade.y);
      behind = lum(scenicTonemap(uGlobeRef * shade * uSunIrr));
    }
  }

  float lod = log2(max(du * uProfMap.z, 1.0));
  vec4 optics = textureLod(uOptics, vec2(u, 0.5), lod);
  vec3 albedo = textureLod(uColor, vec2(u, 0.5), lod).rgb;
  float tau = optics.r;
  if (tau < 1e-7) return vec4(0.0, 0.0, 0.0, 1.0);
  float dustF = clamp(optics.g / tau, 0.0, 1.0);
  float wakeTau = optics.b;

  // full edition: finer structure and tint from the ring map. The profile decides how much material there is on the
  // large scale (so the gaps and the shadows agree everywhere); the map modulates it on scales the profile lacks.
  if (uHasMap > 0.5) {
    float um = r * uMapMap.x + uMapMap.y;
    float lodFine = log2(max(du * uMapMap.x / uProfMap.x * uMapMap.z, 1.0));
    vec4 mf = textureLod(uRingMap, vec2(um, 0.5), lodFine);
    vec4 mc = textureLod(uRingMap, vec2(um, 0.5), max(lodFine, uMapMap.w));
    float valid = step(0.0, um) * step(um, 1.0);
    vec3 cf = decodeS(mf.rgb), cc = decodeS(mc.rgb);
    // brightness of the strip as it would look over black, fine against coarse
    float d = clamp((lum(cf) * mf.a + 0.004) / (lum(cc) * mc.a + 0.004), 0.5, 1.8);
    d = mix(1.0, d, valid);
    // a brighter band is more material where the ring is thin, and brighter particles where it is already opaque
    float thick = 1.0 - exp(-2.0 * tau);
    tau *= mix(d, 1.0, thick);
    wakeTau *= mix(d, 1.0, thick);
    albedo *= mix(1.0, d, thick);
    // tint: the map's hue at the profile's brightness
    float lc = lum(cc);
    vec3 hue = cc / max(lc, 1e-4);
    albedo = mix(albedo, lum(albedo) * hue, 0.7 * valid * smoothstep(0.01, 0.05, lc * mc.a));
    albedo = min(albedo, vec3(0.98));
  } else if (uFine.x > 0.0) {
    float amp = uFine.x * clamp(wakeTau / tau, 0.0, 1.0) * (0.35 + 0.65 * smoothstep(0.6, 1.6, tau));
    float d = 1.0 + amp * fineStructure(r * uFine.y, du / uProfMap.x * uFine.y);
    float thick = 1.0 - exp(-2.0 * tau);
    tau *= mix(d, 1.0, thick);
    wakeTau *= mix(d, 1.0, thick);
    albedo = min(albedo * mix(1.0, d, thick), vec3(0.98));
  }

  vec3 S = uSunDirObj;
  float mu = max(abs(n.z), 1e-4);                // sine of the line of sight's elevation above the ring plane
  float mu0 = max(abs(S.z), 1e-4);               // sine of the Sun's elevation
  float litSide = step(0.0, S.z * uCamPosObj.z); // 1: the viewer is on the sunlit side
  float cosA = clamp(dot(S, V), -1.0, 1.0);
  float alpha = acos(cosA);                      // phase angle

  // phase functions: big particles scatter back (with an opposition surge), dust scatters forward
  float pBig = BIG_NORM * pow(PI - alpha, BIG_N) * (1.0 + OPP_GAIN / (1.0 + tan(0.5 * alpha) / OPP_HALF));
  float gd = 1.0 + DUST_G * DUST_G + 2.0 * DUST_G * cosA;
  float pDust = (1.0 - DUST_G * DUST_G) / (gd * sqrt(gd));
  vec3 wDust = DUST_ALBEDO * (0.5 + 0.5 * albedo / max(max(albedo.r, albedo.g), max(albedo.b, 1e-6)));

  // single scattering by the sheet (Chandrasekhar): a, b = optical depth along the view and along the sunlight
  float a = tau / mu, b = tau / mu0;
  float reflectS = a / (a + b) * (1.0 - exp(-(a + b)));
  float x = abs(b - a);
  float transmitS = a * exp(-min(a, b)) * (x < 1e-4 ? 1.0 - 0.5 * x : (1.0 - exp(-x)) / x);
  float single = mix(transmitS, reflectS, litSide);

  // multiple scattering, roughly: isotropic, Hapke's H-functions; needs a thick ring, and leaks through one weakly
  vec3 wEff = mix(albedo, wDust, dustF);
  vec3 gam = sqrt(1.0 - wEff);
  vec3 hh = (1.0 + 2.0 * mu) / (1.0 + 2.0 * mu * gam) * (1.0 + 2.0 * mu0) / (1.0 + 2.0 * mu0 * gam);
  vec3 ms = wEff * (hh - 1.0) * reflectS * (1.0 - exp(-2.0 * tau)) * mix(exp(-MS_K * tau), 1.0, litSide);

  // EMPIRICAL: clumped (wake) regions let less scattered light through to the unlit face
  float through = mix(exp(-WAKE_K * wakeTau), 1.0, litSide);

  vec3 iof = 0.25 * (((1.0 - dustF) * albedo * pBig + dustF * wDust * pDust) * single + ms) * through;
  s = hit.z;
  return vec4(iof * uSunIrr * planetShadow(P, S, 0.5 * foot), exp(-a));
}

void main() {
  vec3 n = normalize(vRay);
  // how the line of sight turns from this pixel to the next (the same for any surface: it is the camera's own)
  vec3 dnx = dFdx(n), dny = dFdy(n);
  // g: the direction on screen in which the line of sight's tilt to the ring plane changes fastest; h: across it
  vec2 g = vec2(dnx.z, dny.z);
  float gl = length(g);
  g = gl > 0.0 ? g / gl : vec2(0.0, 1.0);
  vec3 dng = g.x * dnx + g.y * dny, dnh = -g.y * dnx + g.x * dny;
  // the stretch of ring plane under this pixel, along g and across it
  vec3 a0 = planeHit(normalize(n - 0.5 * dng)), a1 = planeHit(normalize(n + 0.5 * dng));
  vec3 b0 = planeHit(normalize(n - 0.5 * dnh)), b1 = planeHit(normalize(n + 0.5 * dnh));
  bool whole = a0.z > 0.0 && a1.z > 0.0;
  float foot = whole ? length(a1.xy - a0.xy) : 1e6;
  float duG = whole ? abs(length(a1.xy) - length(a0.xy)) * uProfMap.x : 1.0;
  float duH = b0.z > 0.0 && b1.z > 0.0 ? abs(length(b1.xy) - length(b0.xy)) * uProfMap.x : 1.0;
  // one line of sight is enough unless the pixel covers a good part of the rings (edge-on, or far away)
  int count = int(clamp(ceil(8.0 * foot / uOuterR), 1.0, float(MAX_SAMPLES)));
  float fc = float(count);
  float du = max(duG / fc, duH);

  vec3 radiance = vec3(0.0);
  float T = 0.0, behind = 0.0, sNear = 1e30, hits = 0.0;
  for (int i = 0; i < MAX_SAMPLES; i++) {
    if (i >= count) break;
    float s, bh;
    vec4 c = ringSample(normalize(n + ((float(i) + 0.5) / fc - 0.5) * dng), du, foot / fc, s, bh);
    radiance += c.rgb;
    T += c.a;
    if (s > 0.0) { sNear = min(sNear, s); behind = max(behind, bh); hits += 1.0; }
  }
  if (hits < 0.5) discard;
  radiance /= fc;
  T /= fc;

  // the depth of the ring itself, not of the proxy (logarithmic depth buffer: see three's logdepthbuf_fragment)
  #if defined( USE_LOGARITHMIC_DEPTH_BUFFER )
    gl_FragDepth = vIsPerspective == 0.0 ? gl_FragCoord.z : log2(1.0 + sNear * (vFragDepth - 1.0) / length(vRay)) * logDepthBufFC * 0.5;
  #endif

  // WHAT IS BEHIND. Light from behind is dimmed by T = exp(-tau/mu). The canvas blends sRGB-encoded, tone-mapped
  // colours, where "ring + T * background" would come out far too bright (a thin ring crossing the globe would
  // brighten it instead of veiling it). So the colour is the ring alone (exact over black sky), and the alpha is
  // chosen so that the blend comes out right over a background of a reference brightness: the planet's globe at the
  // point behind this fragment (estimated with the surface shader's plain shading), or, over the sky, a fairly
  // bright star. A background that differs from the reference is still dimmed, a little too much or too little.
  vec3 ringOut = scenicTonemap(radiance);
  behind = max(behind, 0.25);
  float ringD = lum(ringOut);
  float keep = clamp((encodeS(min(ringD + T * behind, 1.0)) - encodeS(ringD)) / encodeS(behind), 0.0, 1.0);

  // thinner than a fraction of a pixel, even several lines of sight catch the sheet only now and then: fade it out
  // (a real ring seen edge-on all but vanishes)
  float k = uFade * smoothstep(0.06, 0.45, 2.0 * uOuterR / foot);

  gl_FragColor = vec4(ringOut * k, (1.0 - keep) * k);
  #include <colorspace_fragment>
}
`;

// ---- the ring systems ---------------------------------------------------------------------------------------------------

/**
 * ILLUSTRATIVE. Strength of the made-up fine structure drawn when there is no ring map (see fineStructure() in the
 * shader): ripples of up to this fraction in the brightness of the A and B rings, on scales of 45 to 420 km, which
 * the measured profile does not hold. 0 switches it off. They are not real features and must be described as
 * illustrative wherever the scene's contents are listed (RING_ILLUSTRATIVE_NOTE).
 */
export const FINE_STRUCTURE = 0.3;
/** Text for the inspector / credits about what in the rings is not measured. */
export const RING_ILLUSTRATIVE_NOTE = 'Rings: positions of gaps and ring edges, and the amount of material, are measured (Cassini). Without a ring map, grooves finer than about 500 km are illustrative.';

/**
 * Ring systems by body id. To add another ringed body, add its radial range and a function returning its profile
 * textures in the format of ringDetailTextures() (ringProfile.js). Only Saturn has a measured profile here.
 * `fineStructure` is the strength of the illustrative ripples (0 or absent = none).
 * @type {Record<string, {innerKm:number, outerKm:number, textures:()=>{optics:THREE.Texture, color:THREE.Texture}, mapLayer:string, fineStructure?:number}>}
 */
export const RING_SYSTEMS = {
  saturn: { innerKm: RING_INNER_KM, outerKm: RING_OUTER_KM, textures: () => ringDetailTextures(), mapLayer: 'rings', fineStructure: FINE_STRUCTURE },
};

/** The rings are drawn from this apparent outer radius (pixels) and are fully present at the second value. */
export const RING_MIN_PX = [1.5, 3.5];
/** Map level by apparent outer radius in pixels: the 2K strip below the first, 4K below the second, 8K above. */
const MAP_LEVEL_PX = [350, 1000];
/** The ring map is "coarse" (large-scale, left to the profile) beyond this many km. */
const MAP_COARSE_KM = 1500;
/** Drawn after the points of light and the sky, so that stars and far worlds behind the rings are dimmed by them. */
export const RING_RENDER_ORDER = 2;
/** How far the proxy's faces are lifted off the ring plane, in pixels as seen from the camera. */
const PAD_PX = 1.5;

/**
 * The proxy: a closed disc of outer radius just over 1, whose north face has z = +1 and south face z = -1 (the
 * vertex shader turns that into a lift of about a pixel, growing with distance from the camera, so the solid is a
 * very flat double cone). Its BACK faces are drawn: a line of sight leaves the solid exactly once wherever the
 * camera is, above the rings, level with them, or inside the proxy itself when it skims the ring plane, so every
 * pixel the rings might touch is shaded once. The faces are divided along the radius so that the lifted surface
 * follows that cone closely.
 */
function proxyDisc(segments = 96, bands = 6) {
  const pos = [0, 0, 1, 0, 0, -1], idx = [];
  const rOut = 1.02 / Math.cos(Math.PI / segments);
  // vertex (band j = 1..bands, segment i, face f = 0 north / 1 south)
  const at = (j, i, f) => 2 + ((j - 1) * segments + (i % segments)) * 2 + f;
  for (let j = 1; j <= bands; j++) {
    const r = (rOut * j) / bands;
    for (let i = 0; i < segments; i++) {
      const a = (2 * Math.PI * i) / segments, c = r * Math.cos(a), sn = r * Math.sin(a);
      pos.push(c, sn, 1, c, sn, -1);
    }
  }
  for (let i = 0; i < segments; i++) {
    idx.push(0, at(1, i, 0), at(1, i + 1, 0));   // north face, counter-clockwise seen from the north
    idx.push(1, at(1, i + 1, 1), at(1, i, 1));   // south face, counter-clockwise seen from the south
    for (let j = 1; j < bands; j++) {
      idx.push(at(j, i, 0), at(j + 1, i, 0), at(j + 1, i + 1, 0), at(j, i, 0), at(j + 1, i + 1, 0), at(j, i + 1, 0));
      idx.push(at(j, i, 1), at(j + 1, i + 1, 1), at(j + 1, i, 1), at(j, i, 1), at(j, i + 1, 1), at(j + 1, i + 1, 1));
    }
    // rim, facing outwards
    idx.push(at(bands, i, 0), at(bands, i, 1), at(bands, i + 1, 1), at(bands, i, 0), at(bands, i + 1, 1), at(bands, i + 1, 0));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), rOut * 1.01);
  return g;
}

let blank = null;
const blankTexture = () => {
  if (!blank) { blank = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); blank.needsUpdate = true; }
  return blank;
};

/**
 * The rings plugin of the scenic look.
 * @param {{maps?:{get:Function, info:Function}, systems?:typeof RING_SYSTEMS}} [deps] the map manager (optional: the
 *   one in the frame's ctx is used otherwise) and the ring systems to draw
 * @returns {{name:'rings', update:(fc:Object, ctx:Object)=>void, setVisible:(on:boolean)=>void, meshes:Map<string, THREE.Mesh>}}
 */
export function createRings({ maps = null, systems = RING_SYSTEMS } = {}) {
  /** body id -> mesh */
  const meshes = new Map();
  const basis = new THREE.Matrix4(), ax = new THREE.Vector3(), ay = new THREE.Vector3(), az = new THREE.Vector3();
  const col = new THREE.Color();
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const geometry = proxyDisc();
  let shown = true;

  function ensureMesh(it, sys, group) {
    let mesh = meshes.get(it.body.id);
    if (mesh) return mesh;
    const tex = sys.textures();
    const a = it.radiiAu[0], aKm = a * AU_KM;
    // the profile coordinate u = (r_km - inner) / (outer - inner), with r in equatorial radii
    const span = sys.outerKm - sys.innerKm;
    // what the globe behind the rings looks like, roughly (bodyMaterial.js: plain colour scaled to the albedo)
    col.set(it.body.color);
    const gain = Math.min(1.6, (it.surface?.albedo ?? 0.3) / 0.3);
    const material = new THREE.ShaderMaterial({
      name: `scenic-rings-${it.body.id}`,
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        ...sharedUniforms(),
        uSunDirObj: { value: new THREE.Vector3(1, 0, 0.3).normalize() },
        uSunIrr: { value: 1 },
        uSunAngRadius: { value: 0.0005 },
        uCamPosObj: { value: new THREE.Vector3(0, -10, 3) },
        uRadii: { value: new THREE.Vector3(1, it.radiiAu[1] / a, it.radiiAu[2] / a) },
        uOptics: { value: tex.optics },
        uColor: { value: tex.color },
        uProfMap: { value: new THREE.Vector3(aKm / span, -sys.innerKm / span, tex.optics.image.width) },
        uRingMap: { value: blankTexture() },
        uHasMap: { value: 0 },
        uMapMap: { value: new THREE.Vector4(1, 0, 1, 0) },
        uOuterR: { value: sys.outerKm / aKm },
        uPadAngle: { value: 0.001 },
        uFade: { value: 1 },
        uGlobeRef: { value: new THREE.Vector3(col.r * gain, col.g * gain, col.b * gain) },
        uGlobeShade: { value: new THREE.Vector2(it.surface?.terminator ?? 0.1, it.surface?.limbDarken ?? 0) },
        uFine: { value: new THREE.Vector2(sys.fineStructure ?? 0, aKm) },
      },
      side: THREE.BackSide, // see proxyDisc()
      transparent: true,
      depthWrite: false,
      // premultiplied: colour = light scattered by the rings, alpha = how much of what is behind they hide
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    mesh = new THREE.Mesh(geometry, material);
    mesh.name = `scenic-rings-${it.body.id}`;
    mesh.frustumCulled = false; // positions are focus-relative, as for the worlds
    mesh.renderOrder = RING_RENDER_ORDER;
    mesh.userData.aKm = aKm;
    group.add(mesh);
    meshes.set(it.body.id, mesh);
    return mesh;
  }

  function update(fc, ctx) {
    const mapsNow = maps ?? ctx.maps;
    for (const id of Object.keys(systems)) {
      const it = ctx.items.get(id);
      const sys = systems[id];
      let mesh = meshes.get(id);
      if (!it) { if (mesh) mesh.visible = false; continue; }
      const e = it.e, rel = e.rel, a = it.radiiAu[0];
      const outerAu = sys.outerKm / AU_KM;
      const px = (outerAu / Math.max(e.camDist, 1e-12)) * fc.pxPerRad; // apparent outer radius of the rings
      if (!shown || !e.visible || px < RING_MIN_PX[0]) { if (mesh) mesh.visible = false; continue; }
      mesh = ensureMesh(it, sys, ctx.group);
      // the world's own frame is only kept up to date while it is drawn as a disc; the rings can be bigger than that
      const f = (it.disc && it.frame) || getBodyFrame(id, fc.jd);
      if (!f) { mesh.visible = false; continue; }
      basis.makeBasis(ax.fromArray(f.x), ay.fromArray(f.y), az.fromArray(f.z));
      mesh.quaternion.setFromRotationMatrix(basis);
      mesh.position.set(rel[0], rel[1], rel[2]);
      mesh.scale.setScalar(outerAu);
      mesh.visible = true;
      const u = mesh.material.uniforms;
      const cam = [(fc.camPos.x - rel[0]) / a, (fc.camPos.y - rel[1]) / a, (fc.camPos.z - rel[2]) / a];
      u.uCamPosObj.value.set(dot(f.x, cam), dot(f.y, cam), dot(f.z, cam));
      u.uSunDirObj.value.set(dot(f.x, it.sunDir), dot(f.y, it.sunDir), dot(f.z, it.sunDir));
      u.uSunIrr.value = 1 / (it.sunDist * it.sunDist);
      u.uSunAngRadius.value = Math.asin(Math.min(1, SUN_RADIUS_AU / it.sunDist));
      u.uPadAngle.value = PAD_PX / fc.pxPerRad;
      const t = (px - RING_MIN_PX[0]) / (RING_MIN_PX[1] - RING_MIN_PX[0]);
      u.uFade.value = Math.min(1, Math.max(0, t));
      // full edition: the ring map, sharper as the rings grow on screen
      const info = mapsNow?.info?.(id, sys.mapLayer);
      let map = null;
      if (info && info.innerKm > 0 && info.outerKm > info.innerKm) {
        const level = px < MAP_LEVEL_PX[0] ? 0 : px < MAP_LEVEL_PX[1] ? 1 : 2;
        map = mapsNow.get(id, sys.mapLayer, Math.min(level, ctx.quality?.maxLevel ?? 2));
        if (map) {
          const span = info.outerKm - info.innerKm, w = map.image?.width ?? 2048;
          const aKm = mesh.userData.aKm;
          u.uMapMap.value.set(aKm / span, -info.innerKm / span, w, Math.max(0, Math.log2((MAP_COARSE_KM * w) / span)));
        }
      }
      u.uRingMap.value = map ?? blankTexture();
      u.uHasMap.value = map ? 1 : 0;
    }
  }

  return {
    name: 'rings',
    update,
    setVisible(on) { shown = on; if (!on) for (const m of meshes.values()) m.visible = false; },
    meshes,
  };
}
