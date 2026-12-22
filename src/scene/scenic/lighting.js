// Shared lighting conventions of the scenic look: units, exposure, tone mapping, and the brightness of points.
// Every scenic shader (surfaces, atmospheres, rings, the Sun, the sky) uses the uniforms and GLSL in this file, so
// they agree on how bright things are.
//
// UNITS. Shaders work in linear light, in "radiance units" where
//     1.0 = a perfectly white matte (Lambert) surface facing the Sun at 1 AU.
// So a surface of albedo A, lit at an angle with cosine c, at d AU from the Sun, has radiance  A * c / d^2.
// The Sun's own disc is PI / (PI * (R_sun / 1 AU)^2) = 46,200 in these units; a first-magnitude star spread over one
// pixel is around 1e-5. A camera (or an eye) cannot show both, which is what exposure is for.
//
// EXPOSURE. `uExposure` multiplies radiance before tone mapping. In "auto" mode the renderer sets it to about d^2 of
// the body the camera follows, so Neptune (30 AU, sunlight 900 times weaker) looks as well lit as Earth. In "true
// sunlight" mode it stays at the 1 AU value, to show how dim it really is out there.
//
// TONE MAPPING. `scenicTonemap(rgb)` (GLSL below) applies the exposure and a curve that is linear in the mid-tones
// with a soft shoulder, so highlights roll off instead of clipping to flat white. The renderer's own toneMapping stays off (NoToneMapping):
// the Chart look and the user's markers, lines and labels must not change. A scenic fragment shader therefore ends
//     gl_FragColor = vec4(scenicTonemap(radiance), alpha);
//     #include <colorspace_fragment>
// (the colorspace chunk converts linear to the canvas's sRGB).
import * as THREE from 'three';
import { AU_KM } from '../../astro/constants.js';

/** Sun's radius in AU. */
export const SUN_RADIUS_AU = 695700 / AU_KM;
/** Radiance of the Sun's disc centre-to-limb average, in the units above. */
export const SUN_DISC_RADIANCE = 1 / (SUN_RADIUS_AU * SUN_RADIUS_AU);
/** Apparent magnitude of the Sun from 1 AU (V band). */
export const SUN_MAG_1AU = -26.74;

/**
 * Uniforms shared by every scenic material. Put the same objects into each material's `uniforms`
 * (`...sharedUniforms()`), so one write updates them all.
 */
const shared = {
  /** exposure multiplier applied before tone mapping (see above) */
  uExposure: { value: 1 },
  /** 0..1 extra dimming of faint things (stars, night lights) when a bright sunlit surface fills the view */
  uGlareDim: { value: 0 },
};
export const sharedUniforms = () => shared;

/** Set the exposure (called once per frame by the scenic module). */
export function setExposure(x) { shared.uExposure.value = x; }
export const getExposure = () => shared.uExposure.value;

/** GLSL: declarations + scenicTonemap(). Include once in a fragment shader, after three's <common>. */
export const TONEMAP_GLSL = /* glsl */ `
uniform float uExposure;
// Linear up to T, so differences of albedo read truly (the Moon stays dark grey beside Earth's clouds: a cloud is
// 6.7 times the Moon's brightness and shows as 6.1 times), then an extended-Reinhard shoulder up to the white point
// WHITE, so the lit side of fresh ice or a cloud deck rolls off instead of clipping to flat white.
vec3 scenicTonemap(vec3 radiance) {
  const float T = 0.6, WHITE = 6.0;
  vec3 x = max(radiance, 0.0) * uExposure;
  vec3 u = max(x - T, 0.0) / (1.0 - T);
  float U = (WHITE - T) / (1.0 - T);
  vec3 s = u * (1.0 + u / (U * U)) / (1.0 + u);
  return clamp(min(x, vec3(T)) + (1.0 - T) * s, 0.0, 1.0);
}
`;

/**
 * Brightness of a point of light (a star, or a world too small on screen to show a disc).
 * Returns the sprite's radius in pixels and its peak intensity (0..1, linear) for an apparent magnitude, as seen
 * with the current exposure. Faint points keep a 1-pixel core and fade; bright ones grow.
 * Stars and distant worlds both go through this, so Jupiter among the stars looks right.
 * @param {number} mag apparent visual magnitude
 * @param {number} [limitMag] magnitude that is just visible (default 6.5, the naked-eye limit)
 * @returns {{sizePx:number, intensity:number}}
 */
export function pointLook(mag, limitMag = 6.5) {
  // flux relative to a magnitude-0 point
  const flux = Math.pow(10, -0.4 * mag);
  const limitFlux = Math.pow(10, -0.4 * limitMag);
  // perceptual: brightness grows with the 0.4 power of flux; the limit maps to a barely visible 0.08
  const b = 0.08 * Math.pow(flux / limitFlux, 0.4);
  const intensity = Math.min(1, b);
  // once the core saturates, extra light makes the point bigger (as glare does in an eye or a camera)
  const sizePx = b <= 1 ? 0.9 + 0.6 * b : Math.min(3.4, 1.5 * Math.pow(b, 0.22));
  return { sizePx, intensity };
}

/**
 * How many magnitudes fainter than at full phase a rough, airless world is at a given phase angle: the Moon's
 * measured law, 0.026 |a| + 4.0e-9 a^4 with a in degrees (Allen, Astrophysical Quantities, 3rd ed. 1973, section 66:
 * V(1, a) = +0.21 + 0.026 |a| + 4.0e-9 a^4, fitted to the Moon out to about 150 degrees). A dusty, cratered surface
 * shadows itself: at half phase it gives 2.60 magnitudes (the Moon is one eleventh as bright as at full), where a
 * smooth matte ball gives 1.24 (a third as bright).
 * @param {number} phaseRad phase angle Sun - body - observer
 * @returns {number} magnitudes, 0 at full phase
 */
export function roughPhaseDimming(phaseRad) {
  const deg = Math.min(Math.abs(phaseRad) * (180 / Math.PI), 180);
  return 0.026 * deg + 4.0e-9 * deg * deg * deg * deg;
}

/**
 * Apparent magnitude of a sunlit sphere.
 * @param {number} radiusAu body radius
 * @param {number} albedo geometric albedo
 * @param {number} dSunAu distance Sun - body
 * @param {number} dObsAu distance observer - body
 * @param {number} phaseRad phase angle Sun - body - observer
 * @param {number} [rough] 0..1: how far the world follows the phase law of a rough, airless surface
 *   (roughPhaseDimming) in place of a smooth matte ball's. 0, the default, is the smooth ball, as it always was;
 *   1 is the Moon. In between, the two laws are mixed in magnitudes. The brightness at full phase is the same
 *   whatever this is: the geometric albedo already fixes it.
 */
export function sphereMagnitude(radiusAu, albedo, dSunAu, dObsAu, phaseRad, rough = 0) {
  // Lambert-sphere phase function, 1 at full phase
  const a = Math.abs(phaseRad);
  const phi = (Math.sin(a) + (Math.PI - a) * Math.cos(a)) / Math.PI;
  const flux = albedo * Math.max(phi, 1e-4) * (radiusAu * radiusAu) / (dSunAu * dSunAu * dObsAu * dObsAu);
  const mag = SUN_MAG_1AU - 2.5 * Math.log10(Math.max(flux, 1e-300));
  if (!(rough > 0)) return mag;
  // swap the stated share of the smooth ball's dimming with phase for the rough surface's
  const smoothDim = -2.5 * Math.log10(Math.max(phi, 1e-4));
  return mag + Math.min(rough, 1) * (roughPhaseDimming(a) - smoothDim);
}

/** A soft round sprite for points of light (white core, smooth falloff), shared by stars and distant worlds. */
let pointTex = null;
export function pointTexture() {
  if (pointTex) return pointTex;
  const n = 64;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.18, 'rgba(255,255,255,0.85)');
  grd.addColorStop(0.45, 'rgba(255,255,255,0.22)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, n, n);
  pointTex = new THREE.CanvasTexture(c);
  pointTex.colorSpace = THREE.NoColorSpace;
  return pointTex;
}
