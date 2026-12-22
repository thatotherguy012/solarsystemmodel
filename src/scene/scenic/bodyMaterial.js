// Surface material of a world in the scenic look: one ShaderMaterial per body.
// Brief tasks 1.3 (surfaces), 1.6 (eclipses), 1.9 (worlds nobody has photographed), the ring shadow on Saturn's globe
// (1.5) and gas-giant limb darkening (1.4).
//
// SPACES. The mesh is the unit sphere of geometry.js scaled to the body's radii and turned by its body frame, so
// the vertex `position` is the unit direction in BODY axes (z = north pole, x = longitude 0). Lighting is done in
// body axes: the Sun's direction, the camera and the shadow-casting neighbours are all given in that frame, in units
// of the equatorial radius. That keeps the numbers small and exact however far the body is from the scene origin.
//
// LIGHT. Only the Sun lights a world. Radiance units and tone mapping: see lighting.js.
//
// WHAT IS DRAWN, in the order the fragment shader works:
//   shape      the ellipsoid, plus seeded lumps for bodies too small to be round (surface.lumpy)
//   ground     the colour map if one has arrived, otherwise a generated surface of the body's kind
//              (glsl/procedural.js). Maps arrive progressively and may never arrive (light edition): every layer is
//              optional and switched by a uniform, never by recompiling
//   relief     slopes taken from the height map (Moon, Mars) or from the generated craters tilt the lighting
//              normal, so rims and mountains catch the low Sun near the terminator; true to scale by default
//   shadows    eclipses by the neighbours (glsl/eclipse.js) and, for a ringed planet, the rings' shadow
//   shading    a day-night edge whose softness suits the body; matte, lunar or limb-darkened shading; the
//              opposition surge; sunlight reddened by the air when the Sun is low (Earth, Mars)
//   Earth      sun-glint on water only (layer `spec`), clouds as their own lit layer with a faint shadow (layer
//              `clouds`), city lights only on the night side (layer `night`)
//
// INPUTS set every frame by scenic/index.js through updateBodyMaterial():
//   sunDirObj   unit vector body -> Sun, body axes
//   sunIrr      sunlight strength, 1 / (distance from the Sun in AU)^2
//   sunAngRadius   the Sun's angular radius seen from the body, radians (sets how soft every shadow edge is)
//   camPosObj   camera position, body axes, in equatorial radii
//   colorMap    THREE.Texture or null (null = no map yet, or the light edition: the generated surface is drawn)
//   getMap(layer), mapInfo(layer)   other map layers of this body and their manifest records (null when absent).
//               Used: night, clouds, spec, height (with heightMinKm / heightMaxKm). Optional manifest fields read
//               from the colour layer: gain (brightness multiplier), meanLinear (mean linear luminance of the map:
//               the gain is then chosen so the disc has the body's true albedo)
//   occluders   neighbours that can shadow this body: [{ id, center: [x, y, z], radius, polarRadius, pole? }] in
//               body axes, in equatorial radii (the planet for a moon, the moons for a planet), at most 8.
//               `pole` (unit vector, body axes) is the occluder's spin axis; when absent the body's own z is used
//   px, quality   apparent radius in pixels and { name: 'low' | 'medium' | 'high' }: fewer noise octaves and fewer
//               texture reads when the world is small or the quality is low
//   body, surface, jd, level   not needed per frame (the material remembers its body and surface)
//
// ATMOSPHERE. By default this material knows only what its surface record says about the air: `airTau` reddens and
// dims the sunlight that reaches the ground when the Sun is low, `twilight` colours the last light past the edge,
// and the atmosphere plugin (atmosphere.js) then draws the air over the finished picture. The plugin offers a more
// exact way, in which the surface shader lights its ground with the atmosphere model and draws the air in front of
// itself: pass createBodyMaterial a fourth argument
//     { atmosphere: { uniforms: atmosphereUniforms(body.id, equatorialRadiusKm),
//                     glsl: ATMO_UNIFORMS_GLSL + ATMO_CORE_GLSL + ATMO_SURFACE_GLSL } }
// (from atmosphere.js and glsl/atmoChunks.js). The material is then compiled with ATMO, uses atmoGroundLight(),
// atmoSunTransmittance() and atmoAerial(), ignores airTau and twilight, and sets userData.atmoAerial = true, which
// tells the plugin to leave the ground to it. Without the argument nothing of the atmosphere module is touched.
//
// SPEED. Each kind of generated surface is its own program (PROC_KIND), shared by every body of that kind; the ring
// shadow and the lumpy shape are compiled only into the materials that use them. Inside a program, absent layers are
// skipped with branches on uniforms, which cost nothing; everything that needs screen-space derivatives is computed
// before those branches, so no graphics driver has to flatten them.
import * as THREE from 'three';
import { sharedUniforms, TONEMAP_GLSL } from './lighting.js';
import { LONLAT_GLSL } from './geometry.js';
import * as ringProfile from './ringProfile.js';
import { bodyRadiiKm } from '../../astro/rotation.js';
import { NOISE_GLSL, LUMP_GLSL, seedOf } from './glsl/noise.js';
import { ECLIPSE_GLSL, ECLIPSE_MAX_OCCLUDERS } from './glsl/eclipse.js';
import { PROCEDURAL_GLSL, PROC_KIND, BAND_TEXELS, albedoColor, bandProfile, lineaeOf } from './glsl/procedural.js';

const VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vDir;
#ifdef LUMPY
uniform vec3 uSeed;
${NOISE_GLSL}
${LUMP_GLSL}
#endif
void main() {
  vDir = position;
  vec3 pos = position;
  #ifdef LUMPY
  pos *= ssLump(position).x;   // the same function tilts the normal in the fragment shader
  #endif
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  #include <logdepthbuf_vertex>
}
`;

const FRAG = /* glsl */ `
#include <common>
#include <dithering_pars_fragment>
#include <logdepthbuf_pars_fragment>
${TONEMAP_GLSL}
${LONLAT_GLSL}
varying vec3 vDir;
uniform vec3 uSeed;          // per-body offset into the noise field (from the body's id)
${NOISE_GLSL}
#ifdef LUMPY
${LUMP_GLSL}
#endif
${ECLIPSE_GLSL}
${PROCEDURAL_GLSL}
#ifdef ATMO
/*ATMO_CHUNKS*/
uniform int uAtmoSteps;      // steps along the view ray through the air (quality)
#endif

uniform float uGlareDim;     // lighting.js: dims faint things when a bright surface fills the view
uniform vec3 uSunDirObj;
uniform float uSunIrr;
uniform float uSunAng;       // the Sun's angular radius, radians
uniform vec3 uCamPosObj;
uniform vec3 uRadii;         // semi-axes relative to the equatorial radius: (1, b/a, c/a)
uniform float uQuality;      // 0 low, 1 medium, 2 high

uniform sampler2D uColorMap;
uniform float uHasColorMap;
uniform float uMapGain;      // brightness of the map (maps are stored roughly normalised)
uniform sampler2D uHeightMap;
uniform float uHasHeight;
uniform vec4 uHeight;        // lowest height and height range (radii), texels around the equator, slope exaggeration
uniform sampler2D uSpecMap;  // white = water
uniform float uHasSpec;
uniform sampler2D uCloudMap; // grey = cloud cover
uniform float uHasClouds;
uniform sampler2D uNightMap; // city lights
uniform float uHasNight;
uniform float uNightGain;

uniform float uTerminator;   // softness of the day-night edge: sine of the Sun's depression where the last light goes
uniform float uLunar;        // 0 = matte, 1 = lunar (even disc at full phase)
uniform float uLimbDarken;   // Minnaert exponent k = 1 + uLimbDarken / 2
uniform float uSurge;        // opposition surge
uniform vec3 uAirTau;        // vertical optical depth of the air for direct sunlight (0 = airless)
uniform vec3 uTwilight;      // colour of the sky's light past the day-night edge
uniform vec4 uDichotomy;     // xyz = centre of the dark hemisphere, w = 1 when in use
uniform vec2 uDichoMul;      // brightness of the bright and of the dark hemisphere

// max(x, 0) with a smooth toe that reaches exactly zero at x = -t: the day-night edge.
float ssSoftLit(float x, float t) {
  float c = clamp(x + t, 0.0, 2.0 * t);
  return max(x, t) - t + c * c / (4.0 * t);
}
// Relative air mass toward the Sun at cosine c of its zenith angle (Rozenberg 1966): 1 overhead, 40 on the horizon.
float ssAirMass(float c) {
  c = max(c, 0.0);
  return 1.0 / (c + 0.025 * exp(-11.0 * c));
}

#ifdef HAS_RINGS
uniform sampler2D uRingTex;  // ringProfile.js: a = opacity along the ring plane's normal, u = radius
uniform vec3 uRing;          // inner and outer radius of the profile (equatorial radii), texels along it
// Sunlight left after passing through the rings on its way to the point P. The ring plane is z = 0 in body axes.
// 'width' is the pixel's footprint in profile coordinates (computed by the caller, outside any branch), 'foot'
// the angle it covers on the globe.
float ssRingShadow(vec3 P, vec3 L, float sunAng, vec2 q, float u, float width, float foot) {
  float lz = abs(L.z) < 2e-3 ? (L.z < 0.0 ? -2e-3 : 2e-3) : L.z;
  float s = -P.z / lz;                                   // distance along the sunward ray to the ring plane
  float sinB = abs(lz);                                  // sine of the Sun's elevation above the rings
  // penumbra: the Sun's cone at that distance, stretched along the light's direction by the slant
  float r = max(length(q), 1e-4);
  float along = dot(q, L.xy) / max(r * length(L.xy), 1e-5);
  float blur = 2.0 * s * sunAng * sqrt(1.0 + along * along * (1.0 / (sinB * sinB) - 1.0)) / (uRing.y - uRing.x);
  float w = max(blur, width);
  float lod = log2(max(w * uRing.z, 1.0));
  float a = textureLod(uRingTex, vec2(u, 0.5), lod).a;
  if (uQuality > 1.5) {
    // three taps make the blur a smooth bump instead of a box
    a = 0.5 * a + 0.25 * (textureLod(uRingTex, vec2(u - 0.5 * w, 0.5), lod).a + textureLod(uRingTex, vec2(u + 0.5 * w, 0.5), lod).a);
  }
  // the light crosses the rings at a slant, so it meets more of them: transmission (1 - a)^(1 / sin B).
  // A little light always arrives, scattered by the rings themselves and by the planet's own haze
  float through = mix(pow(max(1.0 - a, 0.0), 1.0 / sinB), 1.0, 0.035);
  float inside = step(0.0, s) * step(0.0, u) * step(u, 1.0);
  // near equinox the whole shadow shrinks to a line on the equator thinner than a pixel: let it fade out
  // instead of flickering
  inside *= clamp(sinB * (uRing.y - uRing.x) / max(2.0 * foot, 1e-6), 0.0, 1.0);
  return mix(1.0, through, inside);
}
#endif

void main() {
  #include <logdepthbuf_fragment>
  vec3 d = normalize(vDir);
  vec3 fw = fwidth(vDir);
  float foot = max(fw.x, max(fw.y, fw.z));              // the angle one pixel covers on the surface, radians

  // ---- shape: ellipsoid, with lumps for small bodies
  vec3 shapeN = d;
  float rr = 1.0;
  #ifdef LUMPY
  vec4 lump = ssLump(d);
  rr = lump.x;
  shapeN = normalize(d * rr - lump.yzw);
  #endif
  vec3 P = d * uRadii * rr;
  vec3 n = normalize(shapeN / uRadii);
  vec3 L = uSunDirObj;
  vec3 V = normalize(uCamPosObj - P);
  float mu0g = dot(n, L);                                // cosine of the Sun's zenith angle on the smooth shape
  float muG = max(dot(n, V), 0.0);

  // ---- map coordinates: one set of seam-free derivatives for every layer (see geometry.js)
  vec2 uv = lonLatUv(d);
  float uB = fract(uv.x + 0.5) - 0.5;
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  if (abs(dFdx(uB)) + abs(dFdy(uB)) < abs(dx.x) + abs(dy.x)) { dx.x = dFdx(uB); dy.x = dFdy(uB); }

  // everything else that needs screen-space derivatives, before any branch
  float aux = 0.0;
  #if PROC_KIND == 3
  aux = fwidth(asin(clamp(n.z, -1.0, 1.0)) * RECIPROCAL_PI);
  #endif
  #ifdef HAS_RINGS
  float ringLz = abs(L.z) < 2e-3 ? (L.z < 0.0 ? -2e-3 : 2e-3) : L.z;
  vec2 ringQ = P.xy - (P.z / ringLz) * L.xy;             // where the sunward ray crosses the ring plane
  float ringU = (length(ringQ) - uRing.x) / (uRing.y - uRing.x);
  float ringW = fwidth(ringU);
  #endif

  // ---- what the ground is made of
  vec3 albedo;
  vec3 slope = vec3(0.0);
  if (uHasColorMap > 0.5) {
    albedo = textureGrad(uColorMap, uv, dx, dy).rgb * uMapGain;
  } else {
    SsSurf g = ssProcedural(d, n, foot, aux);
    albedo = g.albedo;
    slope = g.slope;
    if (uDichotomy.w > 0.5) albedo *= mix(uDichoMul.x, uDichoMul.y, smoothstep(-0.3, 0.4, dot(d, uDichotomy.xyz)));
  }

  // ---- relief from the height map: slopes by central differences, in east and north
  float dip = 0.0;                                       // how far below the horizon the Sun can be and still be seen
  if (uHasHeight > 0.5) {
    float cl = max(sqrt(max(1.0 - d.z * d.z, 0.0)), 1e-3);
    vec3 east = vec3(-d.y, d.x, 0.0) / cl;
    vec3 north = cross(d, east);
    // step: one pixel, but never less than two texels. An 8-bit height map has steps of a hundred metres or
    // more; differencing a coarser level of the map averages them away instead of drawing them as terraces
    float texel = 6.2831853 / uHeight.z;
    float stepA = max(foot, 2.0 * texel);
    float lod = log2(stepA / texel);
    vec2 du = vec2(stepA / (6.2831853 * cl), 0.0), dv = vec2(0.0, stepA / 3.14159265);
    float hE = textureLod(uHeightMap, uv + du, lod).r, hW = textureLod(uHeightMap, uv - du, lod).r;
    float hN = textureLod(uHeightMap, uv + dv, lod).r, hS = textureLod(uHeightMap, uv - dv, lod).r;
    float k = uHeight.y / (2.0 * stepA) * uHeight.w * smoothstep(0.03, 0.1, cl);   // longitudes pinch at the poles
    slope += k * ((hE - hW) * east + (hN - hS) * north);
    dip = sqrt(2.0 * max(uHeight.x + 0.25 * (hE + hW + hN + hS) * uHeight.y, 0.0));
  }

  // ---- sunlight that reaches this point: eclipses and ring shadow
  float sun = 1.0;
  if (uOccCount > 0) sun = ssEclipse(P, L, uSunAng);
  #ifdef HAS_RINGS
  sun *= ssRingShadow(P, L, uSunAng, ringQ, ringU, ringW, foot);
  #endif

  // ---- shading
  vec3 nb = normalize(n - slope);
  float mu0 = dot(nb, L);
  float mu = max(dot(nb, V), 0.0);
  // a slope facing the Sun beyond the terminator is lit only as far as its height lets it see over the horizon
  float gate = clamp((mu0g + uTerminator + dip) * 20.0, 0.0, 1.0);
  float soft = ssSoftLit(mu0, uTerminator) * gate;       // sunlight plus the sky's light past the edge
  float crisp = min(ssSoftLit(mu0, 0.012) * gate, soft); // direct sunlight alone: only the Sun's width softens it
  float cosA = dot(V, L);                                // cosine of the phase angle at this point
  float h = 0.5 + 0.5 * cosA;
  float lunarW = uLunar * h * h * sqrt(h);               // lunar shading gives way to matte at large phase angles
  float matte = soft * pow(max(soft * mu, 1e-5), 0.5 * uLimbDarken);
  float lunar = 2.0 * soft / (soft + mu + 1e-3);         // Lommel-Seeliger, equal to 1 at full phase
  float shade = mix(matte, lunar, lunarW);
  // opposition surge: the surface is brightest looking straight down-Sun (the albedo is defined there)
  float tanHalf = sqrt(max(1.0 - cosA, 0.0) / max(1.0 + cosA, 1e-4));
  shade *= (1.0 + uSurge * 0.06 / (0.06 + tanHalf)) / (1.0 + uSurge);

  // colour of the light: white, or, under air, the direct beam reddened by its long path when the Sun is low,
  // plus the sky. About half of what the air takes out of the beam still reaches the ground as sky light, so the
  // ground never goes dark before the Sun has set; past the edge only the sky's light is left
  vec3 lightCol = vec3(1.0);
  bool air = uAirTau.b > 0.0;
  float airSun = 1.0;
  #ifdef ATMO
  // The atmosphere model's own answer (see the ATMOSPHERE note in the header): what white level ground receives,
  // Sun and sky together. It carries its own cosine and its own twilight, so it replaces 'soft' in the light
  // while the shading keeps its shape (limb, lunar term, relief)
  air = false;
  vec3 beamDown = atmoSunTransmittance(mu0g);
  lightCol = atmoGroundLight(mu0) * (gate * (soft > 1e-4 ? shade / soft : 1.0));
  shade = 1.0;
  #else
  if (air) {
    airSun = ssAirMass(mu0g);
    vec3 beam = exp(-uAirTau * (airSun - 1.0));
    lightCol = mix(uTwilight, beam + 0.5 * (1.0 - beam) * uTwilight, crisp / max(soft, 1e-5));
  }
  #endif

  // ---- clouds: a layer of their own above the ground
  float cover = 0.0, shadow = 0.0;
  vec3 cloudRad = vec3(0.0);
  if (uHasClouds > 0.5) {
    float c0 = textureGrad(uCloudMap, uv, dx, dy).r;
    cover = smoothstep(0.06, 0.8, c0);
    // the cloud that stands between this spot and the Sun. A deck about 11 km up throws its shadow down-Sun,
    // further the lower the Sun is
    float c1 = c0;
    if (uQuality > 0.5) {
      vec3 toSun = L - n * mu0g;
      c1 = textureGrad(uCloudMap, lonLatUv(normalize(d + toSun * (0.0018 / max(mu0g, 0.12)))), dx, dy).r;
    }
    shadow = smoothstep(0.06, 0.8, c1);
    // cloud tops: matte white, brighter where thicker, lit a little past the ground's terminator because they
    // stand higher, and dimmed where a thicker bank lies up-Sun
    float cSoft = ssSoftLit(mu0g + 0.03, uTerminator);
    float cCrisp = min(ssSoftLit(mu0g + 0.03, 0.012), cSoft);
    vec3 cCol = vec3(1.0);
    if (air) {
      // cloud tops stand above about half the air
      vec3 cBeam = exp(-0.5 * uAirTau * (ssAirMass(mu0g + 0.03) - 1.0));
      cCol = mix(uTwilight, cBeam + 0.5 * (1.0 - cBeam) * uTwilight, cCrisp / max(cSoft, 1e-5));
    }
    #ifdef ATMO
    cCol = atmoGroundLight(mu0g + 0.03) / max(cSoft, 1e-4);   // (cloud tops get the ground's light: a little too red)
    #endif
    cloudRad = (0.6 + 0.3 * c0) * cSoft * cCol * (1.0 - 0.4 * smoothstep(0.0, 0.4, c1 - c0));
  }

  // ---- sun-glint, on water only: a tight core (nearly calm water) inside a broad sheen (a steady breeze).
  // Cox and Munk 1954: wave slopes are Gaussian, so the glint is the slope distribution seen in reflection
  vec3 glint = vec3(0.0);
  if (uHasSpec > 0.5) {
    float water = textureGrad(uSpecMap, uv, dx, dy).r;
    vec3 hv = normalize(L + V);
    float nh = max(dot(n, hv), 1e-3);
    float nh2 = nh * nh;
    float t2 = (1.0 - nh2) / nh2;                        // squared slope a wave facet needs to mirror the Sun here
    float fres = 0.02 + 0.98 * pow(1.0 - max(dot(V, hv), 0.0), 5.0);
    float dist = 0.3 * exp(-t2 / 0.006) / 0.006 + 0.7 * exp(-t2 / 0.04) / 0.04;
    float gl = fres * dist / (4.0 * max(muG, 0.08) * nh2 * nh2) * smoothstep(0.0, 0.08, mu0g);
    // dimmed and reddened on the way down only: the way back up to the eye belongs to whoever draws the air in
    // front of the ground (the atmosphere shell, or atmoAerial below)
    vec3 through = air ? exp(-uAirTau * (airSun - 1.0)) : vec3(1.0);
    #ifdef ATMO
    through = beamDown;
    #endif
    glint = water * min(gl, 1.6) * through * (1.0 - 0.85 * shadow);
  }

  // ---- city lights: only where the Sun is down, fading in through twilight, dimmer under cloud
  vec3 lights = vec3(0.0);
  if (uHasNight > 0.5) {
    vec3 nl = textureGrad(uNightMap, uv, dx, dy).rgb;
    float night = 1.0 - smoothstep(-0.11, 0.0, mu0g);
    lights = max(nl - 0.012, 0.0) * uNightGain * night * (1.0 - 0.75 * cover) * mix(1.0, 0.35, uGlareDim);
  }

  vec3 ground = albedo * shade * lightCol * (1.0 - 0.45 * shadow) + glint;
  vec3 radiance = mix(ground, cloudRad, cover) * sun * uSunIrr + lights;
  #ifdef ATMO
  // the air between the eye and this point: dims what is behind it and adds its own scattered sunlight
  vec3 airT, airL;
  atmoAerial(d, uCamPosObj, L, uRadii, uAtmoSteps, airT, airL);
  radiance = radiance * airT + airL * sun * uSunIrr;
  #endif
  gl_FragColor = vec4(scenicTonemap(radiance), 1.0);
  #include <colorspace_fragment>
  // half a step of noise: the long dark gradients of a night side or a giant's limb would otherwise show as bands
  #include <dithering_fragment>
}
`;

/** A 1x1 white texture so samplers are always bound. */
let blank = null;
export function blankTexture() {
  if (!blank) { blank = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); blank.needsUpdate = true; }
  return blank;
}

/**
 * The ring profile with mip levels, so a shadow blurred by the Sun's width or by distance is one filtered read:
 * the ring module's own mip-mapped texture (the very one the ring mesh is drawn from, so shadow and rings agree),
 * or, if a build of that module has none, a mip-mapped copy of its plain profile texture.
 */
let ringTex = null;
function ringShadowTexture() {
  if (ringTex) return ringTex;
  ringTex = ringProfile.ringProfileMipTexture?.() ?? null;
  if (!ringTex) {
    ringTex = ringProfile.ringProfileTexture().clone();
    ringTex.generateMipmaps = true;
    ringTex.minFilter = THREE.LinearMipmapLinearFilter;
    ringTex.needsUpdate = true;
  }
  return ringTex;
}

/** Second colour of each generated kind when the surface record gives none (see glsl/procedural.js). */
function secondColor(surface, color) {
  if (surface.tint2) return surface.tint2;
  switch (surface.procedural) {
    case 'ocean': return [0.74, 0.75, 0.77];                                       // cloud
    case 'haze': return [color[0] * 0.9, color[1] * 0.85, color[2] * 0.76];        // darker, yellower streaks
    case 'ice': return [1.0, 0.92, 0.84];                                          // older ice is a little warmer
    default: return [0.92, 0.96, 1.0];                                             // plains a little cooler than uplands
  }
}

const QUALITY = { low: 0, medium: 1, high: 2 };
/** Steps along the view ray through the air per quality level (the same counts as ATMO_QUALITY in atmosphere.js). */
const ATMO_STEPS = [6, 10, 16];
/** Brightness multiplier for a colour map when neither the surface record nor the manifest says. */
const DEFAULT_MAP_GAIN = 1.25;

/**
 * The surface material of one world.
 * @param {Object} body catalog descriptor
 * @param {Object} surface record from src/data/surfaces.js (surfaceOf)
 * @param {number[]} radiiRel semi-axes relative to the equatorial radius, [1, b/a, c/a]
 * @param {{atmosphere?:{uniforms:Object, glsl:string}|null}} [opts] atmosphere: let this material light its ground with
 *   the atmosphere model and draw the air in front of itself (see ATMOSPHERE in the file header)
 * @returns {THREE.ShaderMaterial}
 */
export function createBodyMaterial(body, surface, radiiRel = [1, 1, 1], opts = {}) {
  const kindName = surface.procedural in PROC_KIND ? surface.procedural : 'rock';
  const kind = PROC_KIND[kindName];
  const seed = seedOf(body.id);
  const tri = body.semiAxesKm ?? bodyRadiiKm(body.id);
  const eqKm = tri && tri[0] > 0 ? tri[0] : body.radiusKm;
  const hasRings = Array.isArray(body.rings) && body.rings.length > 0;
  const defines = { PROC_KIND: kind };
  if (surface.lumpy > 0) defines.LUMPY = 1;
  if (hasRings) defines.HAS_RINGS = 1;
  const atmo = opts.atmosphere?.uniforms && opts.atmosphere?.glsl ? opts.atmosphere : null;
  if (atmo) defines.ATMO = 1;

  const color = albedoColor(body, surface);
  const dich = surface.dichotomy;
  const dLon = ((dich?.lonE ?? 0) * Math.PI) / 180, dLat = ((dich?.lat ?? 0) * Math.PI) / 180;
  const uniforms = {
    ...sharedUniforms(),
    uSunDirObj: { value: new THREE.Vector3(1, 0, 0) },
    uSunIrr: { value: 1 },
    uSunAng: { value: 0.00465 },
    uCamPosObj: { value: new THREE.Vector3(0, 0, 10) },
    uRadii: { value: new THREE.Vector3(...radiiRel) },
    uQuality: { value: 2 },
    uSeed: { value: new THREE.Vector3(...seed) },
    uLumpy: { value: surface.lumpy },
    uOct: { value: 4 },
    uColor: { value: new THREE.Vector3(...color) },
    uTint2: { value: new THREE.Vector3(...secondColor({ ...surface, procedural: kindName }, color)) },
    uProc: { value: new THREE.Vector4(surface.craters, surface.mottle, surface.lineae, surface.rough) },
    uProc2: { value: new THREE.Vector4(surface.detail, surface.caps > 0 ? Math.cos((surface.caps * Math.PI) / 180) : 2,
      kindName === 'ocean' ? 0.46 : 0.25, kindName === 'ocean' ? 0.74 : 0.75) },
    uDichotomy: { value: new THREE.Vector4(Math.cos(dLat) * Math.cos(dLon), Math.cos(dLat) * Math.sin(dLon), Math.sin(dLat), dich ? 1 : 0) },
    uDichoMul: { value: new THREE.Vector2(dich?.bright ?? 1, dich?.dark ?? 1) },
    uColorMap: { value: blankTexture() },
    uHasColorMap: { value: 0 },
    uMapGain: { value: surface.mapGain ?? DEFAULT_MAP_GAIN },
    uHeightMap: { value: blankTexture() },
    uHasHeight: { value: 0 },
    uHeight: { value: new THREE.Vector4(0, 0, 2048, surface.relief) },
    uSpecMap: { value: blankTexture() },
    uHasSpec: { value: 0 },
    uCloudMap: { value: blankTexture() },
    uHasClouds: { value: 0 },
    uNightMap: { value: blankTexture() },
    uHasNight: { value: 0 },
    uNightGain: { value: 0.9 },
    uTerminator: { value: Math.max(surface.terminator, 0.012) },
    uLunar: { value: surface.lunar },
    uLimbDarken: { value: surface.limbDarken },
    uSurge: { value: surface.surge },
    uAirTau: { value: new THREE.Vector3(...surface.airTau) },
    uTwilight: { value: new THREE.Vector3(...surface.twilight) },
    uOcc: { value: new Float32Array(4 * ECLIPSE_MAX_OCCLUDERS) },
    uOccPole: { value: new Float32Array(4 * ECLIPSE_MAX_OCCLUDERS) },
    uOccCount: { value: 0 },
  };
  if (kind === PROC_KIND.gas) {
    const prof = bandProfile(surface, seed);
    const tex = new THREE.DataTexture(prof.data, BAND_TEXELS, 1, THREE.RGBAFormat);
    tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true; tex.wrapS = THREE.ClampToEdgeWrapping; tex.needsUpdate = true;
    uniforms.uBandTex = { value: tex };
    uniforms.uBandGain = { value: prof.gain };
  }
  if (kind === PROC_KIND.ice) {
    const lines = lineaeOf(surface.lineae, seed);
    uniforms.uLinePole = { value: lines.poles };
    uniforms.uLineSide = { value: lines.sides };
    uniforms.uLineCount = { value: lines.count };
  }
  if (hasRings) {
    uniforms.uRingTex = { value: ringShadowTexture() };
    uniforms.uRing = { value: new THREE.Vector3(ringProfile.RING_INNER_KM / eqKm, ringProfile.RING_OUTER_KM / eqKm, ringShadowTexture().image.width) };
  }
  if (atmo) Object.assign(uniforms, atmo.uniforms, { uAtmoSteps: { value: ATMO_STEPS[2] } });
  const fragmentShader = FRAG.replace('/*ATMO_CHUNKS*/', atmo ? atmo.glsl : '');
  const material = new THREE.ShaderMaterial({ name: `scenic-${body.id}`, vertexShader: VERT, fragmentShader, uniforms, defines, dithering: true });
  // what updateBodyMaterial needs to remember about this body; atmoAerial tells the atmosphere plugin that this
  // material draws the air in front of its own ground
  material.userData = { radiusKm: body.radiusKm, surface, maxRadius: Math.max(...radiiRel) * (1 + 1.1 * surface.lumpy), atmoAerial: !!atmo };
  return material;
}

/** Bind a map layer (or the blank texture) and its on/off flag. */
function setLayer(u, texName, flagName, tex) {
  u[texName].value = tex ?? blankTexture();
  u[flagName].value = tex ? 1 : 0;
  return tex;
}

/**
 * Per-frame inputs (see the header). Cheap: sets uniforms only, never recompiles.
 * @param {THREE.ShaderMaterial} material from createBodyMaterial
 * @param {{sunDirObj:number[], sunIrr:number, sunAngRadius?:number, camPosObj:number[], colorMap:THREE.Texture|null,
 *   getMap?:(layer:string)=>THREE.Texture|null, mapInfo?:(layer:string)=>Object|null,
 *   occluders?:{center:number[], radius:number, polarRadius?:number, pole?:number[]}[], px?:number, quality?:{name:string}}} p
 */
export function updateBodyMaterial(material, p) {
  const u = material.uniforms, ud = material.userData, surface = ud.surface;
  u.uSunDirObj.value.fromArray(p.sunDirObj);
  u.uSunIrr.value = p.sunIrr;
  const sunAng = p.sunAngRadius ?? 0.00465 * Math.sqrt(p.sunIrr);
  u.uSunAng.value = sunAng;
  u.uCamPosObj.value.fromArray(p.camPosObj);

  // ---- maps: each layer is used if it has arrived and ignored if not
  const getMap = p.getMap ?? (() => null), mapInfo = p.mapInfo ?? (() => null);
  if (setLayer(u, 'uColorMap', 'uHasColorMap', p.colorMap ?? null)) {
    const info = mapInfo('color');
    // a map whose mean brightness is known is scaled so the disc has the body's true albedo, like a generated one
    const target = surface.albedo / (surface.lunar + (1 - surface.lunar) * (2 / (3 + surface.limbDarken)));
    const auto = info?.meanLinear > 0 ? Math.min(4, Math.max(0.4, Math.min(1, target) / info.meanLinear)) : DEFAULT_MAP_GAIN;
    u.uMapGain.value = surface.mapGain ?? info?.gain ?? auto;
  }
  const height = setLayer(u, 'uHeightMap', 'uHasHeight', getMap('height'));
  if (height) {
    const info = mapInfo('height');
    const lo = info?.heightMinKm ?? -8, hi = info?.heightMaxKm ?? 8;
    u.uHeight.value.set(lo / ud.radiusKm, (hi - lo) / ud.radiusKm, height.image?.width ?? 2048, surface.relief);
  }
  setLayer(u, 'uSpecMap', 'uHasSpec', getMap('spec'));
  setLayer(u, 'uCloudMap', 'uHasClouds', getMap('clouds'));
  setLayer(u, 'uNightMap', 'uHasNight', getMap('night'));

  // ---- neighbours whose shadow (penumbra included) can reach this body now; the rest cost nothing
  const occ = p.occluders ?? [], L = p.sunDirObj, o4 = u.uOcc.value, a4 = u.uOccPole.value;
  let n = 0;
  for (let i = 0; i < occ.length && n < ECLIPSE_MAX_OCCLUDERS; i++) {
    const o = occ[i], c = o.center;
    const t = c[0] * L[0] + c[1] * L[1] + c[2] * L[2];
    if (t <= -o.radius - ud.maxRadius) continue;                                  // wholly behind this body
    const miss = Math.hypot(c[0] - t * L[0], c[1] - t * L[1], c[2] - t * L[2]);   // how far its shadow axis passes
    if (miss > o.radius + Math.max(t, 0) * sunAng * 1.05 + ud.maxRadius * 1.02) continue;
    const pole = o.pole ?? [0, 0, 1];
    o4[4 * n] = c[0]; o4[4 * n + 1] = c[1]; o4[4 * n + 2] = c[2]; o4[4 * n + 3] = o.radius;
    a4[4 * n] = pole[0]; a4[4 * n + 1] = pole[1]; a4[4 * n + 2] = pole[2];
    a4[4 * n + 3] = o.polarRadius > 0 ? o.radius / o.polarRadius - 1 : 0;
    n++;
  }
  u.uOccCount.value = n;

  // ---- level of detail: fewer octaves of noise for a low quality setting or a small disc
  const q = QUALITY[p.quality?.name] ?? 2;
  const px = p.px ?? 1000;
  u.uQuality.value = q;
  if (u.uAtmoSteps) u.uAtmoSteps.value = ATMO_STEPS[q];
  u.uOct.value = Math.max(1, 2 + q - (px < 60 ? 1 : 0) - (px < 14 ? 1 : 0));
}
