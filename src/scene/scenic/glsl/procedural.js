// Generated surfaces for worlds with no map (brief task 1.9): everything nobody has photographed, and every world
// in the light edition. They are meant to be QUIET: a believable backdrop in the body's real colour and brightness,
// never an eye-catching fantasy (no continents, no oceans, no storms). All of it is invented and the inspector says
// so (src/data/surfaces.js, surfaceProvenance).
//
// One function per kind, `SsSurf ssProcedural(vec3 d, vec3 n, float foot, float aux)`, chosen at compile time by PROC_KIND so a
// material only carries the code of its own kind:
//   0 rock   cratered greys and browns, broad darker plains (also comets: darker, rougher)
//   1 ice    bright, with frost patches, long thin lineae and a few craters
//   2 lava   Io: sulphur yellows and oranges, pale frost, small dark paterae
//   3 gas    latitude bands from a per-body profile texture, gently disturbed along the parallels
//   4 haze   Venus, Titan: all but featureless; also the plain blue-and-cloud globe that stands in for Earth
// d = unit direction of the surface point in body axes; n = outward normal of the ellipsoid; foot = the angle one
// pixel covers on the surface (radians): each layer of detail fades out before it gets smaller than a pixel, so a
// small world does not shimmer, and costs nothing once faded. aux = a screen-space derivative the kind needs (gas: the
// latitude one pixel covers); the caller computes it outside any branch, where derivatives are well defined.
//
// Returns the albedo (linear reflectance) and `slope`, the tangential gradient of the relief; the caller tilts the
// lighting normal by it, so crater rims catch the low Sun near the terminator.

/** Kind name (src/data/surfaces.js `procedural`) -> PROC_KIND. */
export const PROC_KIND = { rock: 0, comet: 0, ice: 1, lava: 2, gas: 3, haze: 4, ocean: 4 };

/** Width of a gas giant's band profile texture (texels from south pole to north pole). */
export const BAND_TEXELS = 512;

/** Most lineae (long cracks) an icy surface can have. */
export const LINEAE_MAX = 16;

/**
 * The lineae of an icy world: seeded great-circle arcs (see ssLineae in the GLSL below). Pure: no three.js.
 * @param {number} amount 0..1 from the surface record (`lineae`): how many of the LINEAE_MAX arcs to draw
 * @param {number[]} seed seedOf(body.id)
 * @returns {{poles:Float32Array, sides:Float32Array, count:number}} four numbers per arc in each array:
 *   pole of the circle + half-width in radians; centre of the half that exists + strength
 */
export function lineaeOf(amount, seed) {
  let h = (Math.round(seed[0] * 4) * 73856093) ^ (Math.round(seed[1] * 4) * 19349663) ^ (Math.round(seed[2] * 4) * 83492791);
  const rnd = () => { h = (Math.imul(h, 1103515245) + 12345) >>> 0; return h / 4294967296; };
  const unit = () => {
    // uniform on the sphere
    const z = 2 * rnd() - 1, a = 2 * Math.PI * rnd(), r = Math.sqrt(1 - z * z);
    return [r * Math.cos(a), r * Math.sin(a), z];
  };
  const poles = new Float32Array(4 * LINEAE_MAX), sides = new Float32Array(4 * LINEAE_MAX);
  for (let i = 0; i < LINEAE_MAX; i++) {
    poles.set([...unit(), 0.003 + 0.006 * rnd()], 4 * i);
    sides.set([...unit(), 0.5 + 0.5 * rnd()], 4 * i);
  }
  return { poles, sides, count: Math.round(LINEAE_MAX * Math.min(1, Math.max(0, amount))) };
}

/** GLSL. Needs NOISE_GLSL, three's <common>, and the uniforms declared at the top of this string. */
export const PROCEDURAL_GLSL = /* glsl */ `
uniform int uOct;          // level of detail this frame (quality, size on screen): 2 low, 3 medium, 4 high
// octaves of the broad noise fields: a fourth would be finer than anything they are used for
#define SS_OCT min(uOct, 3)
uniform vec3 uColor;       // albedo colour of the generated surface
uniform vec3 uTint2;       // the kind's second colour (darker plains, frost, cloud)
uniform vec4 uProc;        // x craters, y mottle, z lineae, w rough
uniform vec4 uProc2;       // x detail, y sin(latitude) where polar frost starts (2 = none), z and w: cover thresholds

struct SsSurf { vec3 albedo; vec3 slope; };

#if PROC_KIND == 0 || PROC_KIND == 1
// One size class of craters, scattered on a jittered 3D grid of 'freq' cells per radius. Only the eight cells
// nearest the point are searched, so no crater may reach further than one cell from its own cell's centre: radius
// at most 0.4 cell, influence 1.6 radii, jitter 0.3. A cell whose centre is far from the sphere's surface would
// cut it in a partial ring, so those are skipped, and distance is measured along the surface.
// Returns the slope vector (uphill, dimensionless) in xyz and the weight of bright fresh ejecta in w; 'tone' gets
// the change of brightness that shows a crater when the Sun is high and its relief does not: rim and wall a little
// brighter, floor a little darker.
vec4 ssCraters(vec3 d, float freq, vec3 seed, float density, out float tone) {
  vec3 x = d * freq + seed;
  vec3 base = floor(x - 0.5);
  vec3 g = vec3(0.0);
  float fresh = 0.0;
  tone = 0.0;
  for (int k = 0; k < 8; k++) {
    vec3 cell = base + vec3(float(k & 1), float((k >> 1) & 1), float((k >> 2) & 1));
    vec3 h, h2;
    ssHash36(cell, h, h2);                               // one hash gives the centre (h) and the character (h2)
    vec3 c = cell + 0.5 + (h - 0.5) * 0.6;
    float del = length(c - seed) - freq;                 // centre's height above the surface, in cells
    // most cells hold no crater, and most craters are nowhere near this pixel: leave early (neighbouring pixels
    // take the same way out, so the branch is cheap)
    if (abs(del) > 0.25 || h2.y > density) continue;
    float R = 0.11 + 0.29 * h2.x * h2.x;                 // many small, few large
    vec3 v = x - c;
    float r = sqrt(max(dot(v, v) - del * del, 1e-8));
    float t = r / R;
    if (t >= 1.6) continue;
    // a flattish floor, a wall rising to the rim crest at t = 1, then a short outer slope back to the plain.
    // The wall is about 20 degrees at its steepest, as in a fresh simple crater
    float slope = t < 1.0 ? 0.36 * t * smoothstep(0.15, 0.95, t) : -0.16 * exp(-(t - 1.0) * 4.5) * (1.0 - smoothstep(1.25, 1.6, t));
    // most craters are old and worn nearly flat; one in ten is fresh: sharp, with a bright halo
    float age = 0.2 + 0.8 * h2.z * h2.z;
    g += age * slope * v / r;
    tone += age * ((1.0 - smoothstep(0.0, 0.3, abs(t - 0.95))) - 0.6 * (1.0 - smoothstep(0.35, 0.85, t)));
    fresh += step(0.9, h2.z) * (1.0 - smoothstep(0.7, 1.5, t));
  }
  return vec4(g, fresh);
}

// All size classes. Returns slope in xyz, fresh-ejecta weight in w, and the summed tone (see ssCraters).
vec4 ssCraterField(vec3 d, float foot, float amount, out float tone) {
  vec4 acc = vec4(0.0);
  tone = 0.0;
  if (amount <= 0.0) return acc;
  float f = 3.1;
  for (int i = 0; i < 4; i++) {
    if (i >= uOct) break;                                // quality: low draws two classes, medium three, high four
    // gone before the typical crater of this class is smaller than about two pixels
    float aa = 1.0 - smoothstep(0.045, 0.12, foot * f);
    if (aa > 0.0) {
      // the largest class is basins: fewer and shallower
      float big = i == 0 ? 0.5 : 1.0;
      float tn;
      vec4 c = ssCraters(d, f, uSeed + float(i) * 13.0, clamp(amount * 0.9 * big, 0.0, 1.0), tn);
      acc += c * aa * vec4(vec3(big), 1.0);
      tone += tn * aa * big;
    }
    f *= 2.13;
  }
  acc.xyz *= 0.55 + 0.45 * min(amount, 1.0);
  return acc;
}
#endif

#if PROC_KIND == 0
SsSurf ssProcedural(vec3 d, vec3 n, float foot, float aux) {
  SsSurf s;
  // broad darker plains and a finer mottle; soft edges, so nothing reads as a coastline
  float m = ssFbm(d * 1.7 + uSeed, SS_OCT, foot * 1.7);
  float m2 = ssFbm(d * 6.3 + uSeed.yzx, SS_OCT, foot * 6.3);
  float plains = smoothstep(0.5, 0.68, m);
  vec3 alb = uColor * (1.0 + uProc.y * (0.1 - 0.3 * plains) + 0.2 * (m2 - 0.5));
  alb = mix(alb, alb * uTint2, min(uProc.y, 1.0) * plains);
  float tone;
  vec4 cr = ssCraterField(d, foot, uProc.x, tone);
  alb *= 1.0 + 0.3 * cr.w + 0.14 * tone;
  vec3 g = cr.xyz;
  // small-scale ruggedness in the shading only (strong on comets)
  float aa = 1.0 - smoothstep(0.02, 0.07, foot * 9.0);
  if (uProc.w > 0.0 && aa > 0.0 && uOct >= 3) {
    vec4 r1 = ssNoiseD(d * 9.0 + uSeed.zxy);
    vec4 r2 = ssNoiseD(d * 21.0 + uSeed.yzx);
    g += uProc.w * aa * (0.05 * r1.yzw + 0.03 * r2.yzw);
  }
  // polar frost (Mars), with a slightly ragged edge
  float cap = smoothstep(uProc2.y - 0.012, uProc2.y + 0.012, abs(n.z) + 0.05 * (m2 - 0.5));
  alb = mix(alb, vec3(0.74, 0.76, 0.78), cap);
  s.albedo = alb;
  s.slope = g - dot(g, d) * d;
  return s;
}
#endif

#if PROC_KIND == 1
// Lineae: long thin arcs. Each is part of a great circle (as the real cracks roughly are, since they follow the
// stresses of the whole shell): a seeded pole fixes the circle, a second seeded direction says which half of it
// exists, and a shared slow noise bends them a little. The seeded numbers are the same for every pixel, so they are
// worked out once in JavaScript (lineaeOf) and arrive as uniforms. Returns the darkening, 0..1.
uniform vec4 uLinePole[${LINEAE_MAX}];   // xyz = pole of the great circle, w = half-width on the surface (radians)
uniform vec4 uLineSide[${LINEAE_MAX}];   // xyz = centre of the half that exists, w = strength
uniform int uLineCount;
float ssLineae(vec3 d, float foot) {
  vec4 bend = ssNoiseD(d * 2.3 + uSeed.yzx) - 0.5;
  float ln = 0.0;
  for (int i = 0; i < ${LINEAE_MAX}; i++) {
    if (i >= uLineCount) break;
    vec4 pole = uLinePole[i], side = uLineSide[i];
    float dist = abs(dot(d, pole.xyz) + 0.09 * bend[i & 3]);
    float w = pole.w + foot;
    // a line thinner than a pixel is drawn a pixel wide but fainter, so its total darkness stays the same
    float line = (1.0 - smoothstep(0.5 * w, 1.5 * w, dist)) * (pole.w / w);
    ln = max(ln, line * smoothstep(-0.15, 0.35, dot(d, side.xyz)) * side.w);
  }
  return ln;
}
SsSurf ssProcedural(vec3 d, vec3 n, float foot, float aux) {
  SsSurf s;
  // frost (brighter, whiter) against older, slightly darker and warmer ice
  float m = ssFbm(d * 1.6 + uSeed, SS_OCT, foot * 1.6);
  float m2 = ssFbm(d * 5.1 + uSeed.yzx, SS_OCT, foot * 5.1);
  float old = smoothstep(0.48, 0.7, m);
  vec3 alb = uColor * (1.0 + uProc.y * (0.1 - 0.26 * old) + 0.1 * (m2 - 0.5));
  alb = mix(alb, alb * uTint2, min(uProc.y, 1.0) * old * 0.7);
  // lineae: a few families of long arcs, clearer on the older ice
  if (uLineCount > 0) {
    float ln = ssLineae(d, foot);
    alb = mix(alb, alb * vec3(0.58, 0.44, 0.36), ln * (0.75 + 0.25 * old));
  }
  float tone;
  vec4 cr = ssCraterField(d, foot, uProc.x, tone);
  alb *= 1.0 + 0.2 * cr.w + 0.1 * tone;
  s.albedo = alb;
  s.slope = cr.xyz - dot(cr.xyz, d) * d;
  return s;
}
#endif

#if PROC_KIND == 2
// Small round spots on the same jittered grid as the craters. Returns (dark core, faint ring of fallout).
vec2 ssSpots(vec3 d, float freq, vec3 seed, float foot) {
  vec3 x = d * freq + seed;
  vec3 base = floor(x - 0.5);
  vec2 acc = vec2(0.0);
  for (int k = 0; k < 8; k++) {
    vec3 cell = base + vec3(float(k & 1), float((k >> 1) & 1), float((k >> 2) & 1));
    vec3 h, h2;
    ssHash36(cell, h, h2);
    vec3 c = cell + 0.5 + (h - 0.5) * 0.6;
    float del = length(c - seed) - freq;
    if (abs(del) > 0.25 || h2.y > 0.3) continue;         // no spot in this cell
    float R = 0.04 + 0.09 * h2.x * h2.x;
    vec3 v = x - c;
    float t = sqrt(max(dot(v, v) - del * del, 0.0)) / R;
    if (t >= 4.6) continue;
    float soft = 0.25 + foot * freq / R;
    acc.x += 1.0 - smoothstep(1.0 - soft, 1.0 + soft, t);
    acc.y += step(0.8, h2.z) * smoothstep(1.0, 2.4, t) * (1.0 - smoothstep(2.4, 4.6, t));
  }
  return min(acc, 1.0);
}
SsSurf ssProcedural(vec3 d, vec3 n, float foot, float aux) {
  SsSurf s;
  float m = ssFbm(d * 1.6 + uSeed, SS_OCT, foot * 1.6);
  float m2 = ssFbm(d * 4.3 + uSeed.yzx, SS_OCT, foot * 4.3);
  float m3 = ssFbm(d * 11.0 + uSeed.zxy, 1, foot * 11.0);
  vec3 orange = uColor * vec3(1.0, 0.74, 0.5);
  vec3 pale = mix(uColor, vec3(dot(uColor, vec3(0.2126, 0.7152, 0.0722))), 0.6) * 1.15;   // sulphur-dioxide frost
  vec3 brown = uColor * vec3(0.6, 0.46, 0.35);
  vec3 alb = mix(uColor, orange, uProc.y * smoothstep(0.46, 0.66, m));
  alb = mix(alb, pale, 0.75 * uProc.y * smoothstep(0.54, 0.8, m2) * (1.0 - d.z * d.z));
  alb = mix(alb, brown, 0.65 * smoothstep(0.5, 0.95, abs(d.z) + 0.2 * (m2 - 0.5)));        // darker, redder poles
  alb *= 1.0 + 0.1 * (m3 - 0.5);
  // paterae: gone before they are smaller than a pixel
  float aa = 1.0 - smoothstep(0.012, 0.03, foot);
  if (aa > 0.0) {
    vec2 sp = ssSpots(d, 6.5, uSeed, foot) + ssSpots(d, 13.0, uSeed + 11.0, foot);
    alb = mix(alb, alb * vec3(1.0, 0.62, 0.42), 0.35 * aa * min(sp.y, 1.0));
    alb = mix(alb, uColor * vec3(0.2, 0.16, 0.13), 0.8 * aa * min(sp.x, 1.0));
  }
  s.albedo = alb;
  s.slope = vec3(0.0);
  return s;
}
#endif

#if PROC_KIND == 3
uniform sampler2D uBandTex;   // colour of each latitude relative to the zones, south pole at u = 0
uniform float uBandGain;      // undoes the scaling that keeps the texture within 8 bits
SsSurf ssProcedural(vec3 d, vec3 n, float foot, float aux) {
  SsSurf s;
  float v = asin(clamp(n.z, -1.0, 1.0)) * RECIPROCAL_PI + 0.5;   // planetographic latitude, 0..1
  // disturbances stretched along the parallels, as the winds stretch them (so each field changes far faster
  // with latitude than along a parallel, and it is the latitude rate that decides when it must fade)
  float w1 = ssFbm(vec3(d.xy * 2.6, d.z * 7.0) + uSeed, SS_OCT, foot * 7.0) - 0.5;
  float w2 = ssFbm(vec3(d.xy * 6.0, d.z * 31.0) + uSeed.yzx, 2, foot * 31.0) - 0.5;
  float w3 = ssFbm(vec3(d.xy * 9.0, d.z * 95.0) + uSeed.zxy, 1, foot * 95.0) - 0.5;   // thin streaks
  float lod = log2(max(aux * ${BAND_TEXELS}.0, 1.0));   // aux: how much latitude one pixel covers
  v += uProc2.x * (0.013 * w1 + 0.011 * w2);
  vec3 col = textureLod(uBandTex, vec2(v, 0.5), lod).rgb * uBandGain;
  col *= 1.0 + uProc2.x * (0.22 * w2 + 0.14 * w3 + 0.06 * w1);
  s.albedo = uColor * col;
  s.slope = vec3(0.0);
  return s;
}
#endif

#if PROC_KIND == 4
SsSurf ssProcedural(vec3 d, vec3 n, float foot, float aux) {
  SsSurf s;
  // faint structure stretched along the parallels
  float m = ssFbm(vec3(d.xy * 2.2, d.z * 6.0) + uSeed, SS_OCT, foot * 6.0);
  float m2 = ssFbm(vec3(d.xy * 4.5, d.z * 15.0) + uSeed.yzx, SS_OCT, foot * 15.0);
  float cover = smoothstep(uProc2.z, uProc2.w, 0.6 * m + 0.4 * m2);
  cover *= cover;                                        // thin veils drop out: clear air between the banks
  vec3 alb = mix(uColor, uTint2, cover * uProc2.x);
  float cap = smoothstep(uProc2.y - 0.03, uProc2.y + 0.03, abs(n.z) + 0.1 * (m2 - 0.5));
  alb = mix(alb, vec3(0.8, 0.82, 0.84), cap);
  s.albedo = alb;
  s.slope = vec3(0.0);
  return s;
}
#endif
`;

/** Drawn reflectance below which very dark worlds are lifted (see albedoColor). */
export const DARK_FLOOR = 0.1;
/** Reflectance (luminance) of the open sea of the generated Earth, seen from above with its share of sky. */
export const OCEAN_REFLECTANCE = 0.08;

/** sRGB hex or [r, g, b] 0..1 -> linear [r, g, b]. */
function toLinear(c) {
  const rgb = typeof c === 'string' ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255) : c;
  return rgb.map((v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
}
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/**
 * The albedo colour of a generated surface: the body's hue (its `tint`, or its catalog colour with some of the
 * saturation drained, see `colorKeep`) scaled so the full disc has the body's true geometric albedo under the
 * shading the material uses. A colour that would need a channel above 1 is pulled toward white instead (that is how
 * Neptune's deep-blue marker colour becomes the pale blue it really is). The very darkest worlds are lifted a little
 * (DARK_FLOOR).
 * @param {Object} body catalog descriptor (uses `color`)
 * @param {Object} surface record from surfaceOf()
 * @returns {number[]} linear [r, g, b] reflectance
 */
export function albedoColor(body, surface) {
  let c = toLinear(surface.tint ?? body.color ?? '#aaaaaa');
  let y = Math.max(luma(c), 1e-3);
  // open water is dark: the brightness of the generated Earth comes from its cloud, not from a brighter sea
  if (surface.procedural === 'ocean') return c.map((v) => (v * OCEAN_REFLECTANCE) / y);
  if (!surface.tint && surface.colorKeep < 1) c = c.map((v) => y + (v - y) * surface.colorKeep);
  // geometric albedo of a sphere: lunar shading gives the albedo itself, a Minnaert ball 2 / (2k + 1) of it
  const k = 1 + 0.5 * surface.limbDarken;
  // (capped at 0.92: nothing is whiter than fresh snow, and it leaves room for the faint hue of Venus or Enceladus)
  let target = Math.min(0.92, surface.albedo / (surface.lunar + (1 - surface.lunar) * (2 / (2 * k + 1))));
  // a soft floor: below 0.1 the drawn brightness falls as the square root, so a comet nucleus (albedo 0.04) is a
  // dark shape rather than a black hole on a black sky. The order of brightness between worlds is kept
  if (target < DARK_FLOOR) target = Math.sqrt(target * DARK_FLOOR);
  c = c.map((v) => (v * target) / y);
  const top = Math.max(...c);
  if (top > 1) { const keep = (1 - target) / (top - target); c = c.map((v) => target + (v - target) * keep); }
  return c;
}

/**
 * The latitude profile of a gas giant's bands as BAND_TEXELS RGBA bytes (linear, relative to the zone colour, scaled
 * by 1 / gain to fit 8 bits), south pole first. From the body's `bands` table where it has one (real mean
 * latitudes), otherwise a seeded set of soft bands. Pure: no three.js.
 * @param {Object} surface record from surfaceOf()
 * @param {number[]} seed seedOf(body.id)
 * @returns {{data:Uint8Array, gain:number}}
 */
export function bandProfile(surface, seed) {
  const n = BAND_TEXELS;
  let bands = surface.bands;
  if (!bands) {
    // an unknown giant: a dozen soft belts at seeded latitudes, symmetric enough to look zonal
    let h = Math.round(seed[0] * 4) * 7919 + Math.round(seed[1] * 4) * 104729 + 12345;
    const rnd = () => { h = (Math.imul(h, 1103515245) + 12345) >>> 0; return h / 4294967296; };
    bands = [];
    for (let lat = -62; lat <= 62; lat += 9 + rnd() * 8) bands.push([lat, 2.5 + rnd() * 4, 0.15 + rnd() * 0.5]);
  }
  const polarLat = surface.polar ?? 60;
  const belt = surface.bandTint, pole = surface.polarTint;
  const rows = [];
  let mean = 0, weight = 0, top = 0;
  for (let i = 0; i < n; i++) {
    const lat = -90 + ((i + 0.5) / n) * 180;
    let dark = 0;
    for (const [c, hw, s] of bands) {
      // a belt with soft edges about a degree and a half wide
      const e = Math.min(1, Math.max(0, (hw + 0.75 - Math.abs(lat - c)) / 1.5));
      dark += s * e * e * (3 - 2 * e);
    }
    // the dusky (or, on Uranus, brighter) polar region fades in over 14 degrees
    const p = Math.min(1, Math.max(0, (Math.abs(lat) - polarLat) / 14));
    const ps = p * p * (3 - 2 * p);
    // dark > 0 moves toward the belt colour, dark < 0 brightens the zone
    const rgb = [0, 1, 2].map((k) => (dark >= 0 ? 1 + (belt[k] - 1) * Math.min(dark, 1) : 1 - 0.25 * dark) * (1 + (pole[k] - 1) * ps));
    rows.push(rgb);
    const w = Math.cos((lat * Math.PI) / 180);
    mean += luma(rgb) * w; weight += w;
    top = Math.max(top, ...rgb);
  }
  // normalise so the disc keeps the body's albedo whatever the bands do
  mean /= weight;
  const gain = top / mean;
  const data = new Uint8Array(n * 4);
  rows.forEach((rgb, i) => {
    for (let k = 0; k < 3; k++) data[4 * i + k] = Math.round((255 * rgb[k]) / top);
    data[4 * i + 3] = 255;
  });
  return { data, gain };
}
