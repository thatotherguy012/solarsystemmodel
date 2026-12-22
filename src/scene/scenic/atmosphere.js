// Atmospheres of the scenic look (brief task 1.4): ONE scattering shader, driven by the settings of
// src/data/atmospheres.js. For every world that has settings and is drawn as a disc, this plugin keeps a shell (the
// body's ellipsoid, enlarged to the top of its air) and draws on it the light the air scatters toward the camera and
// the dimming of whatever is behind.
//
// THE PHYSICS is in glsl/atmoMath.js (JavaScript twin, with the explanation and the list of what is approximate) and
// glsl/atmoChunks.js (GLSL): scattering by gas, haze and one extra layer, integrated along each view ray; the
// planet's shadow; a table of the air between any point and space; a second table for light scattered more than once.
//
// SPACES. The shell is the unit sphere of geometry.js scaled and turned like the body, so the vertex `position` is a
// direction in BODY axes. The shader works in "stretched" body axes (divided by the semi-axes), where an oblate
// planet is the unit sphere and its air has an even thickness. Lengths are planet radii, so the numbers stay small
// and exact at any distance from the scene's origin.
//
// NO DEPTH READS. The ray through a pixel is intersected with the planet's sphere analytically. That is exact with
// the logarithmic depth buffer, and it lets the shader work from far away down to inside the air (Stage 2).
//
// ANTI-ALIASING. From most distances the air is thinner than a pixel (Earth's blue line is 8 km of scale height).
// Sampling it at pixel centres would make the limb sparkle and crawl. Instead each pixel takes its own footprint in
// "distance of the ray from the planet's centre", splits it into the part that meets the ground, the part that
// passes through the air and the part above it, and averages the air part with a few rays. A shell far thinner than
// a pixel therefore fades smoothly to the right total brightness instead of shimmering, and the shell is made a pixel
// and a half larger than the air so the mesh's own edge never shows.
//
// BLENDING. The picture so far (surface, stars, Sun) is already tone-mapped and sRGB-encoded in the canvas, and a
// WebGL blend can only do  result = c + a * picture  with factors that cannot read the picture. What is wanted is
//     shown(T * radiance_behind + scattered)        shown() = tone curve + sRGB encoding, T = transmittance.
// At Medium and High quality two draws of the same shell do it:
//   1. EXTINCTION  (blend: picture * a, per colour; cheap: table lookups only)
//   2. SCATTER     (blend: picture + c; the integral)
// with a and c chosen so that the result is exact for two reference radiances behind the pixel and close between:
//   - against space: black (so the limb's glow is exact) and either a star-like faint light or, where the ray points
//     at the Sun's disc, the disc's radiance. The Sun seen through the limb therefore stays white until the air has
//     removed enough of it to come down off the top of the tone curve, then turns yellow, orange and red and fades
//     out at the bottom: it reddens and flattens, and it can neither vanish early nor be doubled.
//   - over the ground: a dark and a bright surface (settings.surfaceRange) lit as the ground there is lit. A plain
//     "add the haze" would brighten oceans far too much and whiten nothing; a plain "alpha" would lose the colour
//     of the dimming. The error left is a few percent for reflectances between the two references.
// At Low quality ONE draw does both (blend: c + (1 - alpha) * picture): the dimming is then grey, not coloured.
//
// A SURFACE SHADER CAN DO BETTER for the ground, and cheaper: include ATMO_UNIFORMS_GLSL + ATMO_CORE_GLSL +
// ATMO_SURFACE_GLSL, light its ground with atmoGroundLight(), call atmoAerial() before its own tone mapping, put the
// uniforms of atmosphereUniforms() in its material, and set material.userData.atmoAerial = true. The plugin then
// leaves the ground to it and draws only what the globe's mesh does not cover (exact, and no blend guesswork).
//
// COST. Nothing is compiled per frame: the step counts are uniforms. The tables are built once per world (some tens
// of milliseconds each), in the browser's idle time after the first frame; a world that is needed sooner builds
// its own on the spot.
import * as THREE from 'three';
import { AU_KM } from '../../astro/constants.js';
import { atmosphereOf } from '../../data/atmospheres.js';
import { bodySphere } from './geometry.js';
import { sharedUniforms, TONEMAP_GLSL, SUN_RADIUS_AU, SUN_DISC_RADIANCE } from './lighting.js';
import { atmosphereModel, buildLuts, columnLutPixels, msLutPixels, tauStar, integrateRay } from './glsl/atmoMath.js';
import { ATMO_UNIFORMS_GLSL, ATMO_CORE_GLSL } from './glsl/atmoChunks.js';

/**
 * Per quality level: steps along a view ray, the most rays averaged across a pixel at the limb, and whether the
 * dimming and the glow are drawn in one pass (grey dimming) or two (coloured dimming).
 */
export const ATMO_QUALITY = {
  low: { steps: 6, sub: 2, onePass: true },
  medium: { steps: 10, sub: 3, onePass: false },
  high: { steps: 16, sub: 4, onePass: false },
};
/** Draw order: after the worlds, the points of light and the rings (2), before selection marks and the Sun's glare. */
export const ATMOSPHERE_RENDER_ORDER = 3;

const VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
uniform float uShell;   // radius of the shell in planet radii
varying vec3 vPos;      // the point on the shell, stretched body axes
void main() {
  vPos = position * uShell;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}
`;

// One fragment shader, compiled three ways: ATMO_EXTINCTION (the multiplying pass), neither (the adding pass),
// ATMO_SINGLE (both in one, for Low quality).
const FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
${TONEMAP_GLSL}
${ATMO_UNIFORMS_GLSL}
${ATMO_CORE_GLSL}
varying vec3 vPos;
uniform vec3 uCam;              // camera, stretched body axes, planet radii
uniform vec3 uSunDir;           // unit vector to the Sun, stretched body axes (for the geometry of light and shadow)
uniform vec3 uSunDirTrue;       // the same in true body axes (for the scattering angle)
uniform vec3 uRadii;            // semi-axes over the equatorial radius
uniform float uSunIrr;          // sunlight at the body, 1 / d^2
uniform float uPixAngle;        // angle one pixel covers, radians
uniform float uGroundBySurface; // 1: the surface shader draws the air in front of the ground itself
uniform float uHideSurface;     // 1: the ground is never seen through this air; paint over it
uniform vec2 uSurfaceRange;     // reflectance of a dark and of a bright surface (for blending only)
uniform float uSurfaceSoft;     // the surface shader's terminator softness (for blending only)
uniform float uSunDiscRadiance;
uniform float uRefHeight;       // height at which the extinction pass samples the source function
uniform float uInvFilterH;      // 1 / (the height over which the air's brightness changes a lot)
uniform float uNightCos;        // Sun's zenith cosine at the ground below which no air above that ground is lit
uniform int uSteps;
uniform int uSubSamples;

vec3 srgbEncode(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0031308)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c)); }
vec3 srgbDecode(vec3 c) { return mix(c / 12.92, pow((max(c, vec3(0.04045)) + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c)); }
// what the canvas holds for a radiance: tone-mapped, then sRGB-encoded
vec3 shown(vec3 radiance) { return srgbEncode(scenicTonemap(radiance)); }

void main() {
  #include <logdepthbuf_fragment>
  vec3 d = normalize(vPos - uCam);
  float sP = dot(vPos, d);
  vec3 perp = vPos - sP * d;            // closest point of the ray's line to the planet's centre
  float b = length(perp);
  float sCam = sP - distance(vPos, uCam);
  float pds = b > 1e-6 ? dot(perp, uSunDir) / b : 0.0;
  float dds = dot(d, uSunDir);
  vec3 dTrue = normalize(d * uRadii);
  float cosScatter = dot(dTrue, uSunDirTrue);
  float top = uAtmoShape.x;

  // The pixel's footprint in b, split into ground, air and space. The globe is drawn as a mesh of flat facets,
  // whose outline lies up to GROUND_SAG inside the true sphere: rays that close to the edge are treated as passing
  // through the air at the very limb, so no sliver of "ground" is ever expected where the mesh has none.
  const float GROUND_SAG = 7e-4;
  float edge = 1.0 - GROUND_SAG;
  float fG = 0.0, fL = 0.0, lo = b, hi = b, bG = b;
  if (sCam < 0.0) {
    float w = max(uPixAngle * -sCam, 1e-7);
    float b0 = b - 0.5 * w, b1 = b + 0.5 * w;
    fG = clamp((edge - b0) / w, 0.0, 1.0);
    lo = max(b0, edge);
    hi = min(b1, 1.0 + top);
    fL = max(hi - lo, 0.0) / w;
    if (b1 > edge) bG = 0.5 * (max(b0, 0.0) + edge);
  } else {
    // looking outward from inside the air: one ray, which cannot meet the ground
    fL = b < 1.0 + top ? 1.0 : 0.0;
  }
  if (uGroundBySurface > 0.5) {
    // Well inside the globe's outline there is nothing for the shell to add when the surface draws its own air.
    // The depth test would throw these fragments away anyway, but only after the shader has run (it writes the
    // logarithmic depth), so leave now.
    if (fG >= 1.0) discard;
    // The shell is then drawn by its far faces with the depth test, so these fragments are exactly the part of the
    // pixel that the globe's own mesh does not cover: all of it is air or space, none of it ground.
    float rest = 1.0 - fG;
    if (rest > 1e-3) fL /= rest;
    // a pixel the globe's mesh was expected to cover and did not: give it the air at the very limb
    else { lo = 1.0; hi = 1.0; fL = 1.0; }
    fG = 0.0;
  }
  bool ownGround = fG > 0.0;
  if (fL <= 0.0 && !ownGround) discard;

  vec3 tG = vec3(1.0);    // what is left of the ground's own light after the air in front of it
  vec3 iG = vec3(0.0);    // radiance scattered in front of the ground (the integral)
  vec3 jRef = vec3(0.0);  // one sample of the source function: the extinction pass's stand-in for the integral
  vec3 dG = vec3(0.0);    // optical depth in front of the ground for a single line of sight
  vec3 eLo = vec3(0.0), eHi = vec3(0.0);
  if (ownGround) {
    float htG = bG - 1.0;
    float muG = sqrt(max(-htG * (2.0 + htG), 0.0));   // cosine of the view's zenith angle at the ground
    float mu0 = bG * pds - muG * dds;                 // cosine of the Sun's zenith angle there
    vec3 col;
#ifdef ATMO_EXTINCTION
    col = atmoColumnsThrough(bG, sCam, true);
#else
    if (mu0 > uNightCos) {
      vec3 L;
      atmoIntegrate(bG, pds, dds, sCam, true, uSteps, cosScatter, L, col);
      iG = ATMO_PI * uSunIrr * L;
    } else {
      // deep night: no air above this ground sees the Sun or its twilight
      col = atmoColumnsThrough(bG, sCam, true);
    }
#endif
    // the ground is an extended surface: light scattered out of this line of sight is partly made up from next door
    tG = atmoSurfaceTransmittance(col, muG);
    dG = atmoTauOf(col);
#ifndef ATMO_SINGLE
    // One sample of the source function, part of the way down, stands for the scattered light when the blend
    // factor is chosen. Both passes compute it identically, so the scatter pass makes up for its error exactly
    // at the dark reference.
    float hRef = min(uRefHeight, max(atmoHeightAt(bG, htG, sCam), 0.0));
    float sRef = -sqrt(max((hRef - htG) * (2.0 + hRef + htG), 0.0));
    jRef = ATMO_PI * uSunIrr * atmoSource(hRef, (bG * pds + sRef * dds) / (1.0 + hRef), atmoPhaseR(cosScatter), atmoPhaseM(cosScatter));
#endif
    // light on the ground there: by this model, and by the softened terminator the surface shader may use instead;
    // the dark reference takes the lesser and the bright one the greater, so either kind of surface is bracketed
    vec3 eSky = atmoGroundLight(mu0);
    vec3 eWrap = vec3(clamp((mu0 + uSurfaceSoft) / (1.0 + uSurfaceSoft), 0.0, 1.0));
    eLo = uSunIrr * min(eSky, eWrap);
    eHi = uSunIrr * max(eSky, eWrap);
  }

  vec3 tL = vec3(1.0);    // mean transmittance of the air part of the footprint
  vec3 iL = vec3(0.0);    // mean radiance scattered in it
  if (fL > 0.0) {
    tL = vec3(0.0);
    // rays across the air part of the footprint, denser toward its lower edge where the air is
    int K = clamp(int(ceil((hi - lo) * uInvFilterH)), 1, uSubSamples);
    for (int k = 0; k < K; k++) {
      float t = (float(k) + 0.5) / float(K);
      float bk = max(K == 1 ? 0.5 * (lo + hi) : lo + (hi - lo) * t * t, 1.0);
      float wk = K == 1 ? 1.0 : 2.0 * t / float(K);
#ifdef ATMO_EXTINCTION
      vec3 col = atmoColumnsThrough(bk, sCam, false);
#else
      vec3 L, col;
      atmoIntegrate(bk, pds, dds, sCam, false, uSteps, cosScatter, L, col);
      iL += wk * ATMO_PI * uSunIrr * L;
#endif
      tL += wk * exp(-atmoTauOf(col));
    }
  }

  // The blend factors (see BLENDING in the header): result = c + a * canvas.
  float faint = 0.002 / uExposure;
  vec3 a, c;
  if (ownGround) {
    // Unknown: the ground's radiance S. The pixel should show  fG * (tG * S + iG) + fL * iL  (space behind the air
    // part taken as black), and the canvas holds about fG * shown(S): the globe's own edge is anti-aliased by
    // coverage. Exact for a dark and a bright ground.
    vec3 sLo = uSurfaceRange.x * eLo, sHi = max(uSurfaceRange.y * eHi, sLo + faint);
    vec3 yLo = shown(sLo), yHi = shown(sHi);
#ifdef ATMO_SINGLE
    vec3 glow = fG * iG + fL * iL;
#else
    vec3 glow = fG * jRef * (1.0 - exp(-dG)) + fL * jRef * (1.0 - tL);
#endif
    vec3 zLo = shown(fG * tG * sLo + glow), zHi = shown(fG * tG * sHi + glow);
    a = clamp((zHi - zLo) / max(fG * (yHi - yLo), vec3(1e-5)), 0.0, 1.0);
#ifdef ATMO_SINGLE
    // one grey factor for all three colours: split its error evenly between the dark and the bright ground
    a = vec3(dot(a, vec3(0.2126, 0.7152, 0.0722)));
    c = clamp(0.5 * (zLo + zHi) - a * fG * 0.5 * (yLo + yHi), 0.0, 1.0);
#else
    c = clamp(shown(fG * (tG * sLo + iG) + fL * iL) - a * fG * yLo, 0.0, 1.0);
#endif
    if (uHideSurface > 0.5) {
      // air that hides its ground (Titan): the ball is the haze alone, whatever the surface shader drew
      a = vec3(0.0);
      c = shown(fG * iG + fL * iL);
    }
  } else {
    // Behind the pixel: space, black or holding a point of light, or the Sun's disc where the ray points at it.
    float inSun = cosScatter > 0.0 ? 1.0 - smoothstep(0.9, 1.1, length(cross(dTrue, uSunDirTrue)) / max(uAtmoSunAngR, 1e-6)) : 0.0;
    vec3 behind = vec3(mix(faint, uSunDiscRadiance, inSun));
    a = clamp(shown((fL * tL + 1.0 - fL) * behind) / shown(behind), 0.0, 1.0);
#ifdef ATMO_SINGLE
    a = vec3(dot(a, vec3(0.2126, 0.7152, 0.0722)));
#endif
    c = shown(fL * iL);
  }
#ifdef ATMO_EXTINCTION
  gl_FragColor = vec4(srgbDecode(a), 1.0);
#else
  // a grain of half a display step (interleaved gradient noise), so the smooth glow does not band in 8 bits
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  c = max(c + step(vec3(1e-4), c) * grain / 255.0, 0.0);
  gl_FragColor = vec4(srgbDecode(c), 1.0 - a.g);
#endif
  #include <colorspace_fragment>
}
`;

// ---------------------------------------------------------------------------------------------------------------
// One world's air: the model, its two tables as textures, and the uniforms that do not change from frame to frame.

/** id -> { id, settings, model, luts, uniforms, refHeight, filterH, nightCos, buildMs } | null */
const worlds = new Map();

function lutTexture(pixels, w, h) {
  // half floats: linear filtering of them is part of WebGL2 itself, with no extension to depend on
  const data = new Uint16Array(pixels.length);
  for (let i = 0; i < pixels.length; i++) data[i] = THREE.DataUtils.toHalfFloat(pixels[i]);
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : 0);

/**
 * The air of a world, built on first use and shared by the plugin and by any surface shader.
 * @param {string} bodyId
 * @param {number} radiusKm the body's (equatorial) radius in the app
 * @returns {Object|null} null for a world without settings
 */
export function atmosphereWorld(bodyId, radiusKm) {
  if (worlds.has(bodyId)) return worlds.get(bodyId);
  const settings = atmosphereOf(bodyId);
  if (!settings) { worlds.set(bodyId, null); return null; }
  const t0 = now();
  const m = atmosphereModel(settings, radiusKm);
  const luts = buildLuts(m);
  // height at which the air below, seen from above, is about half of what counts (optical depth 1, or half the total)
  const tmp = [0, 0, 0];
  const want = Math.min(1, 0.5 * tauStar(m, luts.tau, 0, 1, tmp)[1]);
  let lo = 0, hi = m.top;
  for (let i = 0; i < 24; i++) { const mid = 0.5 * (lo + hi); if (tauStar(m, luts.tau, mid, 1, tmp)[1] > want) lo = mid; else hi = mid; }
  // the scale height of whichever ingredient scatters most sets how finely the limb must be sampled
  const strength = (beta, invH) => (beta[0] + beta[1] + beta[2]) / invH;
  const filterH = strength(m.betaR, m.invHR) >= strength(m.betaMs, m.invHM) ? 1 / m.invHR : 1 / m.invHM;
  // A ray that ends on the ground stays within the angle `reach` of that ground while it is in the air, and the top
  // of the air sees the Sun down to `reach` below the horizon; 8 degrees more covers the twilight in the table.
  const reach = Math.acos(1 / (1 + m.top));
  const nightCos = -Math.sin(Math.min(2 * reach + 0.14, Math.PI / 2));
  const v3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
  const uniforms = {
    uAtmoColumns: { value: lutTexture(columnLutPixels(luts.tau), luts.tau.w, luts.tau.h) },
    uAtmoMs: { value: lutTexture(msLutPixels(luts.ms), luts.ms.w, luts.ms.h) },
    uAtmoColScale: { value: v3(m.colScale) },
    uAtmoShape: { value: new THREE.Vector4(m.top, m.invHR, m.invHM, m.horizon) },
    uAtmoLayer: { value: new THREE.Vector4(m.layerC, m.invLayerW, m.layerRayleigh, 0) },
    uAtmoBetaR: { value: v3(m.betaR) },
    uAtmoBetaMs: { value: v3(m.betaMs) },
    uAtmoBetaMsS: { value: v3(m.betaMsS) },
    uAtmoBetaMeS: { value: v3(m.betaMeS) },
    uAtmoBetaLs: { value: v3(m.betaLs) },
    uAtmoBetaLsS: { value: v3(m.betaLsS) },
    uAtmoBetaLeS: { value: v3(m.betaLeS) },
    uAtmoG: { value: v3(m.g) },
    uAtmoBack: { value: new THREE.Vector2(m.gBack, m.backW) },
    uAtmoSunAngR: { value: 0.0046 },
  };
  const world = { id: bodyId, settings, model: m, luts, uniforms, refHeight: 0.5 * (lo + hi), filterH, nightCos, buildMs: now() - t0 };
  worlds.set(bodyId, world);
  return world;
}

/**
 * The uniforms a surface shader needs to use ATMO_UNIFORMS_GLSL + ATMO_CORE_GLSL (+ ATMO_SURFACE_GLSL) for a world:
 * spread them into its material. They are the very objects the shell uses, so the plugin keeps `uAtmoSunAngR`
 * current. Returns null for a world without air.
 * @param {string} bodyId
 * @param {number} radiusKm the body's (equatorial) radius in the app
 */
export function atmosphereUniforms(bodyId, radiusKm) {
  return atmosphereWorld(bodyId, radiusKm)?.uniforms ?? null;
}

/** @param {'extinction'|'scatter'|'single'} kind */
function shellMaterial(world, kind) {
  const blend = {
    // picture * a   (the canvas's alpha is left alone in all three)
    extinction: { blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor },
    // picture + c
    scatter: { blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor },
    // c + (1 - alpha) * picture
    single: { blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor },
  }[kind];
  return new THREE.ShaderMaterial({
    name: `scenic-atmosphere-${world.id}-${kind}`,
    vertexShader: VERT,
    fragmentShader: FRAG,
    defines: kind === 'extinction' ? { ATMO_EXTINCTION: 1 } : kind === 'single' ? { ATMO_SINGLE: 1 } : {},
    uniforms: {
      ...sharedUniforms(),
      ...world.uniforms,
      uShell: { value: 1 },
      uCam: { value: new THREE.Vector3(0, 0, 10) },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uSunDirTrue: { value: new THREE.Vector3(1, 0, 0) },
      uRadii: { value: new THREE.Vector3(1, 1, 1) },
      uSunIrr: { value: 1 },
      uPixAngle: { value: 1e-3 },
      uGroundBySurface: { value: 0 },
      uHideSurface: { value: world.model.hidesSurface ? 1 : 0 },
      uSurfaceRange: { value: new THREE.Vector2(world.model.surfaceRange[0], world.model.surfaceRange[1]) },
      uSurfaceSoft: { value: 0.05 },
      uSunDiscRadiance: { value: SUN_DISC_RADIANCE },
      uRefHeight: { value: world.refHeight },
      uInvFilterH: { value: 1 / (0.75 * world.filterH) },
      uNightCos: { value: world.nightCos },
      uSteps: { value: 16 },
      uSubSamples: { value: 4 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    ...blend,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  });
}

/** Uniforms set every frame: one set of objects shared by a world's three materials. */
const FRAME_UNIFORMS = ['uShell', 'uCam', 'uSunDir', 'uSunDirTrue', 'uRadii', 'uSunIrr', 'uPixAngle', 'uGroundBySurface', 'uSurfaceSoft', 'uSteps', 'uSubSamples'];

/**
 * The atmospheres plugin of the scenic look: scenic.use(createAtmospheres()).
 * @param {{renderOrder?:number}} [opts]
 * @returns {{name:string, update:(fc:Object, ctx:Object)=>void, setVisible:(on:boolean)=>void,
 *   transmittanceAlong:(id:string, origin:number[], dir:number[])=>number[]|null, debug:()=>Object}}
 */
export function createAtmospheres({ renderOrder = ATMOSPHERE_RENDER_ORDER } = {}) {
  const sphere = bodySphere(128, 64);
  // a flat-faced sphere lies a little inside the true one (by up to 6e-4 of the radius at the middle of a face)
  const FACET = 1.0008;
  /** id -> { world, meshes: {extinction, scatter, single}, uniforms (the per-frame ones), it, onePass } | null */
  const shells = new Map();
  const active = [];
  const basis = new THREE.Matrix4(), ax = new THREE.Vector3(), ay = new THREE.Vector3(), az = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  let visible = true;

  function ensure(it, group) {
    let sh = shells.get(it.body.id);
    if (sh !== undefined) return sh;
    const world = atmosphereWorld(it.body.id, it.radiiAu[0] * AU_KM);
    if (!world) { shells.set(it.body.id, null); return null; }
    const meshes = {};
    let first = null;
    // created in the order they must be drawn: three.js breaks ties of draw order by age
    for (const kind of ['extinction', 'scatter', 'single']) {
      const mat = shellMaterial(world, kind);
      if (first) for (const k of FRAME_UNIFORMS) mat.uniforms[k] = first.uniforms[k];
      else first = mat;
      const mesh = new THREE.Mesh(sphere, mat);
      mesh.name = `scenic-atmosphere-${it.body.id}-${kind}`;
      mesh.frustumCulled = false; // positions are focus-relative, as for the worlds
      mesh.visible = false;
      group.add(mesh);
      meshes[kind] = mesh;
    }
    sh = { world, meshes, uniforms: first.uniforms, it, onePass: false, far: false };
    shells.set(it.body.id, sh);
    return sh;
  }

  const hide = (sh) => { for (const k in sh.meshes) sh.meshes[k].visible = false; };

  /** Build the tables of every world with air while nothing else is going on, one world per idle moment. */
  function warmUp(items) {
    if (typeof window === 'undefined') return;
    const todo = [...items.values()].filter((it) => atmosphereOf(it.body.id)).map((it) => [it.body.id, it.radiiAu[0] * AU_KM]);
    const idle = typeof window.requestIdleCallback === 'function' ? (fn) => window.requestIdleCallback(fn, { timeout: 5000 }) : (fn) => setTimeout(fn, 400);
    const next = () => { const job = todo.shift(); if (job) { atmosphereWorld(job[0], job[1]); idle(next); } };
    idle(next);
  }
  let warmed = false;

  function update(fc, ctx) {
    if (!warmed) { warmed = true; warmUp(ctx.items); }
    active.length = 0;
    const q = ATMO_QUALITY[ctx.quality?.name] ?? ATMO_QUALITY.high;
    // pixels the renderer really draws per CSS pixel (renderer.js: the smaller of the screen's and the level's)
    const dpr = Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, ctx.quality?.pixelRatio ?? 2);
    const near = fc.camera?.near ?? 1e-7;
    for (const it of ctx.items.values()) {
      if (!atmosphereOf(it.body.id)) continue;
      const drawn = visible && it.disc && it.frame;
      const sh = drawn ? ensure(it, ctx.group) : shells.get(it.body.id);
      if (!sh) continue;
      if (!drawn) { hide(sh); continue; }
      sh.it = it;
      const u = sh.uniforms, f = it.frame, rel = it.e.rel, a = it.radiiAu[0];
      const ry = it.radiiAu[1] / a, rz = it.radiiAu[2] / a;
      const cam = [(fc.camPos.x - rel[0]) / a, (fc.camPos.y - rel[1]) / a, (fc.camPos.z - rel[2]) / a];
      // stretched body axes: divide each body-axis component by the semi-axis ratio
      u.uCam.value.set(dot(f.x, cam), dot(f.y, cam) / ry, dot(f.z, cam) / rz);
      const sx = dot(f.x, it.sunDir), sy = dot(f.y, it.sunDir), sz = dot(f.z, it.sunDir);
      u.uSunDirTrue.value.set(sx, sy, sz);
      u.uSunDir.value.set(sx, sy / ry, sz / rz).normalize();
      u.uRadii.value.set(1, ry, rz);
      u.uSunIrr.value = 1 / (it.sunDist * it.sunDist);
      sh.world.uniforms.uAtmoSunAngR.value = Math.asin(Math.min(1, SUN_RADIUS_AU / it.sunDist));
      u.uPixAngle.value = 1 / (fc.pxPerRad * dpr);
      // a small disc needs fewer steps: its air covers a handful of pixels and none of them shows detail
      u.uSteps.value = it.px < 12 ? Math.min(q.steps, 6) : q.steps;
      u.uSubSamples.value = q.sub;
      u.uSurfaceSoft.value = it.surface?.terminator ?? 0.05;
      // a surface shader that says so (material.userData.atmoAerial) draws the air in front of its own ground;
      // air that hides its ground is drawn whole by the shell whatever the surface shader does
      const bySurface = !!it.material?.userData?.atmoAerial && !sh.world.model.hidesSurface;
      u.uGroundBySurface.value = bySurface ? 1 : 0;
      // the shell: the top of the air, the facets' sag, and a pixel and a half so its own edge never shows
      const shell = (1 + sh.world.model.top) * FACET + 1.5 / Math.max(it.px * dpr, 0.05);
      u.uShell.value = shell;
      // WHICH FACES. When the shell draws the air over the ground itself: from outside, the near faces with the
      // depth test, so a moon in front hides the air; from inside (or so close that the near plane would cut the
      // near faces) the far faces without the test: the ground is found analytically, and nothing can stand between
      // the camera and air it is already in. When the surface shader draws its own air: always the far faces WITH
      // the depth test. They lie behind the globe, so they survive exactly where the globe's mesh is not, sample by
      // sample: the limb joins the globe's anti-aliased edge without a seam or a double layer, from inside or out.
      const inside = u.uCam.value.length() < shell * 1.05 + (3 * near) / a;
      sh.far = bySurface || inside;
      sh.onePass = q.onePass;
      basis.makeBasis(ax.fromArray(f.x), ay.fromArray(f.y), az.fromArray(f.z));
      quat.setFromRotationMatrix(basis);
      for (const kind in sh.meshes) {
        const mesh = sh.meshes[kind];
        mesh.visible = q.onePass ? kind === 'single' : kind !== 'single';
        if (!mesh.visible) continue;
        mesh.position.set(rel[0], rel[1], rel[2]);
        mesh.quaternion.copy(quat);
        mesh.scale.set(it.radiiAu[0] * shell, it.radiiAu[1] * shell, it.radiiAu[2] * shell);
        mesh.material.side = sh.far ? THREE.BackSide : THREE.FrontSide;
        mesh.material.depthTest = bySurface || !inside;
      }
      active.push(sh);
    }
    // farthest world first, and for each world extinction before scatter
    active.sort((p, q2) => q2.it.e.camDist - p.it.e.camDist);
    for (let i = 0; i < active.length; i++) {
      const m = active[i].meshes;
      m.extinction.renderOrder = renderOrder + 0.002 * i;
      m.scatter.renderOrder = m.single.renderOrder = renderOrder + 0.002 * i + 0.001;
    }
  }

  /**
   * How much light gets through a world's air along a straight line, per colour (0 where the line meets the
   * ground, 1 where it misses the air): for a module that wants to dim or redden something seen through a limb,
   * such as the Sun's glare. Uses the delta-scaled optical depth, like everything drawn.
   * @param {string} id a world that is currently drawn with its air
   * @param {number[]} origin start of the line, scene coordinates (AU, relative to the scene's origin)
   * @param {number[]} dir unit direction of the line, scene axes
   * @returns {number[]|null} [r, g, b], or null if the world has no shell at the moment
   */
  function transmittanceAlong(id, origin, dir) {
    const sh = shells.get(id);
    if (!sh || !sh.it?.frame) return null;
    const it = sh.it, f = it.frame, a = it.radiiAu[0], ry = it.radiiAu[1] / a, rz = it.radiiAu[2] / a;
    const o = [(origin[0] - it.e.rel[0]) / a, (origin[1] - it.e.rel[1]) / a, (origin[2] - it.e.rel[2]) / a];
    const p = [dot(f.x, o), dot(f.y, o) / ry, dot(f.z, o) / rz];
    let d = [dot(f.x, dir), dot(f.y, dir) / ry, dot(f.z, dir) / rz];
    const dl = Math.hypot(d[0], d[1], d[2]);
    d = [d[0] / dl, d[1] / dl, d[2] / dl];
    const sCam = dot(p, d);
    const b = Math.sqrt(Math.max(dot(p, p) - sCam * sCam, 0));
    if (b < 1 && sCam < 0) return [0, 0, 0];
    return integrateRay(sh.world.model, { tau: sh.world.luts.tau, ms: null }, { b, pds: 0, dds: 0, sCam, n: 2 }).T;
  }

  return {
    name: 'atmospheres',
    update,
    setVisible(on) {
      visible = on;
      if (!on) for (const sh of shells.values()) if (sh) hide(sh);
    },
    transmittanceAlong,
    /** For tests: which worlds have a shell on screen, how it is drawn, and how long the tables took to build. */
    debug: () => ({
      shells: [...shells.entries()].filter(([, sh]) => sh && (sh.meshes.scatter.visible || sh.meshes.single.visible)).map(([id, sh]) => ({
        id, farFaces: sh.far, passes: sh.onePass ? 1 : 2, steps: sh.uniforms.uSteps.value,
        groundBySurface: sh.uniforms.uGroundBySurface.value === 1, buildMs: Math.round(sh.world.buildMs),
      })),
    }),
  };
}
