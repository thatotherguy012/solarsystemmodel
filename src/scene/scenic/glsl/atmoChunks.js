// GLSL of the atmosphere model (brief task 1.4), as string chunks, so that the shell drawn round a world
// (atmosphere.js), a surface shader that wants the air in front of its own ground, and the Stage 2 "sky seen from
// the ground" can all use the same code. The JavaScript twin, with the explanation of the method and of what is
// approximate, is atmoMath.js: read its header first.
//
// Everything works in STRETCHED BODY AXES: the body's own axes, divided by its semi-axes, so the planet is the unit
// sphere and the air a shell of constant thickness round it. Lengths are planet radii. A ray is described by
// scalars: b (closest distance of its line from the centre), s (position along it from the closest point),
// pds and dds (cosines between the Sun and, respectively, the direction to the closest point and the ray).
//
//   ATMO_UNIFORMS_GLSL   the uniforms of one world's air (set once per world by atmosphereUniforms() in atmosphere.js)
//   ATMO_CORE_GLSL       densities, the two tables, phase functions, the source function, the integral along a ray,
//                        and what the ground receives:
//                          vec3 atmoSunTransmittance(float cosSunZenith)   sunlight left after the slant path to the ground
//                          vec3 atmoGroundLight(float cosSunZenith)        brightness of white level ground: Sun + sky
//                          void atmoIntegrate(...)                         light scattered along any ray, eye inside or out
//   ATMO_SURFACE_GLSL    atmoAerial(): the air between the eye and a point of the surface, for a surface shader
//
// No chunk reads the depth buffer: rays are intersected with the planet's sphere analytically, which is exact with
// the logarithmic depth buffer and at any distance.
//
// STAGE 2, THE SKY FROM THE GROUND. The same atmoIntegrate() draws it. For an eye at height h above the surface,
// looking along a unit direction d (stretched body axes), with `up` the unit vector from the planet's centre to the eye:
//     float mu = dot(up, d);                           // cosine of the view's zenith angle
//     float b = (1.0 + h) * sqrt(1.0 - mu * mu);       // closest distance of the ray's line from the centre
//     float sCam = (1.0 + h) * mu;                     // the eye's place on the ray (positive: looking upward)
//     bool ground = mu < 0.0 && b < 1.0;               // the ray ends on the ground
//     float dds = dot(d, sun);
//     float pds = b > 1e-6 ? (dot(up, sun) * (1.0 + h) - sCam * dds) / b : 0.0;
//     atmoIntegrate(b, pds, dds, sCam, ground, steps, dds, L, col);
//     sky = ATMO_PI * sunlight * L;   what is behind (Sun, stars, a moon) is dimmed by exp(-atmoTauOf(col)).
// The ground itself is lit by atmoGroundLight(). On Venus and Titan the same call gives the opaque sky, and
// exp(-atmoTauOf(col)) says truthfully that nothing shows through it.
import { TAU_LUT, MS_LUT } from './atmoMath.js';

export const ATMO_UNIFORMS_GLSL = /* glsl */ `
uniform sampler2D uAtmoColumns; // gas, haze and layer between a point and space: x = direction, y = height
uniform vec3 uAtmoColScale;   // turns the table's columns (in scale heights) into planet radii of material
uniform sampler2D uAtmoMs;    // light scattered more than once: x = the Sun's zenith cosine, y = sqrt(height / top)
uniform vec4 uAtmoShape;      // (top of the air, 1 / gas scale height, 1 / haze scale height, sqrt(top * (2 + top)))
uniform vec4 uAtmoLayer;      // (layer's centre height, 1 / its half-width, 1 if it scatters like gas, 0)
uniform vec3 uAtmoBetaR;      // gas scattering per planet radius at height 0
uniform vec3 uAtmoBetaMs;     // haze scattering, true value: for light scattered once
uniform vec3 uAtmoBetaMsS;    // haze scattering, delta-scaled: for light scattered again
uniform vec3 uAtmoBetaMeS;    // haze extinction, delta-scaled
uniform vec3 uAtmoBetaLs;     // the same three for the layer
uniform vec3 uAtmoBetaLsS;
uniform vec3 uAtmoBetaLeS;
uniform vec3 uAtmoG;          // asymmetry of the haze's forward lobe, per colour
uniform vec2 uAtmoBack;       // (asymmetry, weight) of its small backward lobe
uniform float uAtmoSunAngR;   // the Sun's angular radius seen from the body, radians
`;

export const ATMO_CORE_GLSL = /* glsl */ `
const vec2 ATMO_TAU_SIZE = vec2(${TAU_LUT.w}.0, ${TAU_LUT.h}.0);
const vec2 ATMO_MS_SIZE = vec2(${MS_LUT.w}.0, ${MS_LUT.h}.0);
const float ATMO_PI = 3.141592653589793;

// relative amount of (gas, haze, layer) at height h
vec3 atmoDensity(float h) {
  return vec3(exp(-h * uAtmoShape.y), exp(-h * uAtmoShape.z), max(0.0, 1.0 - abs(h - uAtmoLayer.x) * uAtmoLayer.y));
}

// Columns of (gas, haze, layer) from height h to space along a direction of zenith cosine mu (a ray that misses
// the ground). The mapping is Bruneton & Neyret's: by the distance to the top of the air, so the horizon gets the
// most texels. Products such as (top - h) * (2 + top + h) replace differences of squares, which would lose all
// their digits for air a thousandth of a radius thick.
vec3 atmoColumns(float h, float mu) {
  float top = uAtmoShape.x;
  h = clamp(h, 0.0, top);
  float rho = sqrt(h * (2.0 + h));
  float rmu = (1.0 + h) * mu;
  float q = (top - h) * (2.0 + top + h);
  float root = sqrt(max(rmu * rmu + q, 0.0));
  float d = rmu > 0.0 ? q / (rmu + root) : root - rmu;
  float dMin = top - h, dMax = rho + uAtmoShape.w;
  vec2 x = vec2(clamp((d - dMin) / max(dMax - dMin, 1e-9), 0.0, 1.0), rho / uAtmoShape.w);
  return textureLod(uAtmoColumns, (x * (ATMO_TAU_SIZE - 1.0) + 0.5) / ATMO_TAU_SIZE, 0.0).rgb;
}
// optical depth of a set of columns for light on one line of sight (delta-scaled)
vec3 atmoTauOf(vec3 col) {
  col *= uAtmoColScale;
  return uAtmoBetaR * col.x + uAtmoBetaMeS * col.y + uAtmoBetaLeS * col.z;
}
// What is left of the light of an extended, evenly bright ground after the air in front of it. Absorption dims it
// fully, scattering only partly: light scattered out of the line of sight is replaced by light scattered into it
// from the ground next door. The share that gets through is the Eddington two-stream transmission of a
// non-absorbing layer.   col: columns from the ground to the eye;   mu: cosine of the view's zenith angle at the ground
vec3 atmoSurfaceTransmittance(vec3 col, float mu) {
  col *= uAtmoColScale;
  vec3 tS = uAtmoBetaR * col.x + uAtmoBetaMsS * col.y + uAtmoBetaLsS * col.z;
  vec3 tA = (uAtmoBetaMeS - uAtmoBetaMsS) * col.y + (uAtmoBetaLeS - uAtmoBetaLsS) * col.z;
  mu = clamp(mu, 0.0, 1.0);
  return (0.6666667 + mu + (0.6666667 - mu) * exp(-tS)) / (1.3333333 + tS * mu) * exp(-tA);
}
vec3 atmoTau(float h, float mu) { return atmoTauOf(atmoColumns(h, mu)); }

// Light scattered more than once, as an evenly spread radiance per unit of sunlight.
vec3 atmoPsi(float h, float muS) {
  vec2 x = vec2(0.5 + 0.5 * sign(muS) * sqrt(abs(muS)), sqrt(clamp(h / uAtmoShape.x, 0.0, 1.0)));
  return textureLod(uAtmoMs, (x * (ATMO_MS_SIZE - 1.0) + 0.5) / ATMO_MS_SIZE, 0.0).rgb;
}

// zenith cosine of the horizon from height h
float atmoHorizonCos(float h) { return -sqrt(max(h, 0.0) * (2.0 + h)) / (1.0 + h); }

// share of the Sun's disc the planet leaves uncovered (its shadow, with an edge as soft as the Sun is wide)
float atmoSunVisible(float h, float muS) {
  return smoothstep(-1.0, 1.0, (muS - atmoHorizonCos(h)) * (1.0 + h) / max(uAtmoSunAngR, 1e-6));
}

float atmoPhaseR(float c) { return 0.0596831037 * (1.0 + c * c); }
vec3 atmoHG(vec3 g, float c) {
  vec3 k = max(1.0 + g * g - 2.0 * g * c, vec3(1e-6));
  return (1.0 - g * g) * 0.0795774715 / (k * sqrt(k));
}
vec3 atmoPhaseM(float c) {
  return (1.0 - uAtmoBack.y) * atmoHG(uAtmoG, c) + uAtmoBack.y * atmoHG(vec3(uAtmoBack.x), c);
}

// Source function: light sent along the ray per unit of extinction, per unit of sunlight, at height h where the
// Sun stands at zenith cosine muS. Once-scattered light uses the true phase functions (phR, phM); the rest is the
// table's even glow.
vec3 atmoSource(float h, float muS, float phR, vec3 phM) {
  vec3 rho = atmoDensity(h);
  vec3 sR = uAtmoBetaR * rho.x;
  vec3 sStar = sR + uAtmoBetaMsS * rho.y + uAtmoBetaLsS * rho.z;
  vec3 sigT = sR + uAtmoBetaMeS * rho.y + uAtmoBetaLeS * rho.z;
  float vis = atmoSunVisible(h, muS);
  vec3 once = vec3(0.0);
  if (vis > 0.0) {
    vec3 phL = mix(phM, vec3(phR), uAtmoLayer.z);
    once = (sR * phR + uAtmoBetaMs * rho.y * phM + uAtmoBetaLs * rho.z * phL) * exp(-atmoTau(h, max(muS, atmoHorizonCos(h)))) * vis;
  }
  return (once + sStar * atmoPsi(h, muS)) / max(sigT, vec3(1e-25));
}

// height of the point at position s on a ray of impact parameter b (ht = b - 1)
float atmoHeightAt(float b, float ht, float s) { return ht + s * s / (sqrt(b * b + s * s) + b); }

// Light scattered toward the eye along a ray, per unit of sunlight (multiply by PI * sunlight for radiance), and the
// columns of the whole stretch (to the ground when 'ground', else out through the far side): what is behind is
// dimmed by exp(-atmoTauOf(colEnd)) if it is a point of light, by atmoSurfaceTransmittance(colEnd, mu) if it is the ground.
//   sCam   the eye's position on the ray (very negative: far outside; the eye may be inside the air)
//   n      number of steps down to the ground or to the ray's lowest point; a ray that goes on past its lowest point
//          gets half as many again for the way out (what is nearer the eye counts for more, and a ray that just
//          misses the ground must be sampled like its neighbour that just meets it, or the limb shows a seam)
//   cosScatter  cosine of the scattering angle (ray against Sun, in TRUE axes)
// L = integral of J dT: the transmittance T comes from the table, so its steps are exact however thick the air, and
// only the smooth source function J is sampled, at heights spaced quadratically toward the low end of each stretch.
void atmoIntegrate(float b, float pds, float dds, float sCam, bool ground, int n, float cosScatter, out vec3 L, out vec3 colEnd) {
  L = vec3(0.0);
  colEnd = vec3(0.0);
  float top = uAtmoShape.x, ht = b - 1.0;
  if (ht >= top) return;
  float sTop = sqrt((top - ht) * (2.0 + top + ht));
  float s0 = max(sCam, -sTop);
  float s1 = ground ? -sqrt(max(-ht * (2.0 + ht), 0.0)) : sTop;
  if (s1 <= s0) return;
  // looking up from inside with the ground behind the eye: count optical depth forward, toward space
  bool fwd = ht < 0.0 && s0 > 0.0;
  float hStart = atmoHeightAt(b, ht, s0);
  vec3 col0 = vec3(0.0);
  if (fwd) col0 = atmoColumns(hStart, s0 / (1.0 + hStart));
  else if (sCam > -sTop) col0 = atmoColumns(hStart, -s0 / (1.0 + hStart));
  bool hasD = s0 < 0.0, hasA = s1 > 0.0;
  int nD = hasD ? n : 0;
  int nA = hasA ? (hasD ? (n + 1) / 2 : n) : 0;
  int nAll = nD + nA;
  float hLoD = hasD ? atmoHeightAt(b, ht, min(s1, 0.0)) : 0.0;
  float hLoA = hasA ? atmoHeightAt(b, ht, max(s0, 0.0)) : 0.0;
  float hHiA = hasA ? atmoHeightAt(b, ht, s1) : 0.0;
  float phR = atmoPhaseR(cosScatter);
  vec3 phM = atmoPhaseM(cosScatter);
  vec3 jPrev = vec3(0.0), tPrev = vec3(1.0);
  for (int j = 0; j <= nAll; j++) {
    float h, s;
    if (hasD && j <= nD) {
      float u = 1.0 - float(j) / float(nD);
      h = max(hLoD + (hStart - hLoD) * u * u, 0.0);
      s = -sqrt(max((h - ht) * (2.0 + h + ht), 0.0));
    } else {
      float u = float(j - nD) / float(max(nA, 1));
      h = max(hLoA + (hHiA - hLoA) * u * u, 0.0);
      s = sqrt(max((h - ht) * (2.0 + h + ht), 0.0));
    }
    float r = 1.0 + h;
    vec3 col = max(fwd ? col0 - atmoColumns(h, s / r) : atmoColumns(h, -s / r) - col0, 0.0);
    vec3 T = exp(-atmoTauOf(col));
    vec3 J = atmoSource(h, (b * pds + s * dds) / r, phR, phM);
    if (j > 0) L += 0.5 * (jPrev + J) * max(tPrev - T, 0.0);
    jPrev = J;
    tPrev = T;
    colEnd = col;
  }
}

// Columns of the same stretch without the scattered light (one or two table lookups).
vec3 atmoColumnsThrough(float b, float sCam, bool ground) {
  float top = uAtmoShape.x, ht = b - 1.0;
  if (ht >= top) return vec3(0.0);
  float sTop = sqrt((top - ht) * (2.0 + top + ht));
  float s0 = max(sCam, -sTop);
  float s1 = ground ? -sqrt(max(-ht * (2.0 + ht), 0.0)) : sTop;
  if (s1 <= s0) return vec3(0.0);
  float h0 = atmoHeightAt(b, ht, s0), h1 = max(atmoHeightAt(b, ht, s1), 0.0);
  if (ht < 0.0 && s0 > 0.0) return max(atmoColumns(h0, s0 / (1.0 + h0)) - atmoColumns(h1, s1 / (1.0 + h1)), 0.0);
  vec3 col0 = sCam > -sTop ? atmoColumns(h0, -s0 / (1.0 + h0)) : vec3(0.0);
  return max(atmoColumns(h1, -s1 / (1.0 + h1)) - col0, 0.0);
}

// Sunlight left after the slant path down to the ground, per colour, where the Sun's zenith cosine is mu0.
// This is what reddens the ground and the clouds along the day-night line.
vec3 atmoSunTransmittance(float mu0) {
  return exp(-atmoTau(0.0, max(mu0, 0.0))) * atmoSunVisible(0.0, mu0);
}

// Brightness of white, matte, level ground as a fraction of full overhead sunlight without air: the direct Sun
// through its slant path, plus the sky (the table holds the mean scattered radiance over all directions; over dark
// ground the sky's half is twice that, and level ground collects PI times the sky's radiance). It stays a little
// above zero after sunset, which is twilight: a surface shader that uses this needs no softened terminator.
vec3 atmoGroundLight(float mu0) {
  return max(mu0, 0.0) * atmoSunTransmittance(mu0) + 2.0 * ATMO_PI * atmoPsi(0.0, mu0);
}
`;

export const ATMO_SURFACE_GLSL = /* glsl */ `
// The air between the eye and a point of the surface, for a surface shader working in body axes.
//   dir     the surface point as a unit direction in body axes (the scenic sphere's vertex position)
//   cam     the eye in body axes, in equatorial radii        sun   unit vector to the Sun, body axes
//   radii   the body's semi-axes over its equatorial radius: (1, b/a, c/a)
// Use:  radiance = radiance * transmittance + inscatter * sunlight   (sunlight = 1 / d^2, before tone mapping).
void atmoAerial(vec3 dir, vec3 cam, vec3 sun, vec3 radii, int steps, out vec3 transmittance, out vec3 inscatter) {
  vec3 camS = cam / radii;
  vec3 d = normalize(dir - camS);
  float sG = dot(dir, d);
  vec3 perp = dir - sG * d;
  float b = length(perp);
  vec3 sunS = normalize(sun / radii);
  float pds = b > 1e-6 ? dot(perp, sunS) / b : 0.0;
  vec3 L, col;
  atmoIntegrate(b, pds, dot(d, sunS), sG - distance(dir, camS), true, steps, dot(normalize(d * radii), sun), L, col);
  transmittance = atmoSurfaceTransmittance(col, -sG);
  inscatter = ATMO_PI * L;
}
`;
