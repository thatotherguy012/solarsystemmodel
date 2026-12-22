// GLSL of "standing on a world" (brief stage 2, tasks 2.3 to 2.5): the sky seen from inside the air, and the local
// ground. Plain strings, put together by ground.js; the arithmetic and its explanation are in groundMath.js, whose
// functions are the JavaScript twins of the ones here (tests/numeric/ground.test.mjs runs those).
//
// EVERYTHING IS LOCAL. The three passes are full-screen triangles. The vertex shader turns each corner of the screen
// into a view ray in the observer's own axes (east, north, up), and from there on the fragment shaders know nothing
// of the solar system: the eye is the origin, lengths are METRES, the ground is a sphere whose centre lies
// (radius + eye height) straight below. No pass reads or writes depth.
//
//   GROUND_VERT           the view ray of each pixel, from the camera's own matrices (so any camera works: the wide
//                         view, a long lens, the tiles of a saved picture)
//   GROUND_SHARED_GLSL    what the passes share: display encoding, the ground sphere, the Sun's disc at the horizon
//   GROUND_SKY_GLSL       groundSky(): the scattering integral of the atmosphere model from an eye inside the air
//   GROUND_SKY_MAIN       pass 1 with air: adds the sky's light and dims what is behind it
//   GROUND_OVERCAST_MAIN  pass 1 under an opaque sky (Venus, Titan): an even overcast that hides everything
//   GROUND_DETAIL_GLSL    the generated ground: soil, stones, small craters, gentle rise and fall. ILLUSTRATIVE.
//   GROUND_MAIN           pass 2: the ground, lit, hazed by the air, covering everything below the true horizon

export const GROUND_VERT = /* glsl */ `
uniform mat3 uLocal;   // columns: the observer's east, north and up in scene axes
varying vec3 vDir;     // this pixel's view ray in local axes (not unit length; linear across the screen)
void main() {
  // undo the projection: a point at depth 1 in front of the camera, for this corner of the screen
  vec3 dv = vec3((position.x + projectionMatrix[2][0]) / projectionMatrix[0][0],
                 (position.y + projectionMatrix[2][1]) / projectionMatrix[1][1], -1.0);
  vec3 dw = transpose(mat3(viewMatrix)) * dv;   // camera axes -> scene axes (the camera's position does not matter)
  vDir = dw * uLocal;                           // scene axes -> (east, north, up)
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const GROUND_SHARED_GLSL = /* glsl */ `
varying vec3 vDir;
uniform vec4 uGeom;   // ground sphere's radius (m), eye's height above it (m), dip of the horizon (rad), the Sun's angular radius (rad)
uniform vec3 uSunL;   // unit vector to the Sun, local axes

vec3 srgbEncode(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0031308)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c)); }
vec3 srgbDecode(vec3 c) { return mix(c / 12.92, pow((max(c, vec3(0.04045)) + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c)); }
// what the canvas holds for a radiance: tone-mapped, then sRGB-encoded
vec3 shown(vec3 radiance) { return srgbEncode(scenicTonemap(radiance)); }
float gLum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
// a fixed grain of half a display step (interleaved gradient noise), so smooth skies do not band in 8 bits
float gGrain() { return fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5; }

// Fraction of the Sun's disc above a straight horizon that lies 'dip' below level, for a Sun whose centre stands at
// the height whose sine is sinAlt. Twin: sunAboveHorizon() in groundMath.js.
float sunAbove(float sinAlt, float dip) {
  float x = clamp((asin(clamp(sinAlt, -1.0, 1.0)) + dip) / max(uGeom.w, 1e-6), -1.0, 1.0);
  return clamp(0.5 + (x * sqrt(1.0 - x * x) + asin(x)) * 0.3183098861837907, 0.0, 1.0);
}

// Distance along the unit ray d to the ground, in metres. The quadratic is solved as c / (b + sqrt(b^2 - c)), which
// keeps its digits in single precision two metres above a sphere thousands of kilometres across (the textbook
// b - sqrt(b^2 - c) subtracts two numbers a million times larger than the answer). A ray that just clears the
// horizon is given the horizon's own distance. Twin: groundDistance() in groundMath.js.
float groundDistance(vec3 d) {
  float A = uGeom.x + uGeom.y;
  float b = max(-d.z, 0.0) * A;
  float c = uGeom.y * (2.0 * uGeom.x + uGeom.y);
  return c / (b + sqrt(max(b * b - c, 0.0)));
}
`;

// The sky integral. Needs ATMO_UNIFORMS_GLSL + ATMO_CORE_GLSL of atmoChunks.js before it.
export const GROUND_SKY_GLSL = /* glsl */ `
// Light of the sky along one line of sight from an eye inside the air, per unit of sunlight (multiply by PI x sunlight
// for radiance), and what is left of a point of light behind the air. Twin: skyIntegrate() in groundMath.js.
//   h     height of the eye, planet radii          mu    sine of the line of sight's height above level
//   muS   the same for the Sun                     dds   cosine of the angle between the line of sight and the Sun
// This is atmoIntegrate() of atmoChunks.js cut down to the case met on the ground (eye inside, looking outward): the
// transmittance comes from the column table, only the smooth source function is sampled, at heights spaced
// quadratically from the eye to the top of the air. One difference: the columns are always counted forward, from each
// point out to space. atmoIntegrate() does that only when the ray's line passes under the ground behind the eye;
// from a mountain it would count them backward through all the air on the far side and lose digits in the table.
void groundSky(float h, float mu, float muS, float dds, int n, out vec3 L, out vec3 T) {
  L = vec3(0.0);
  T = vec3(1.0);
  float top = uAtmoShape.x;
  if (h >= top) return;
  vec3 col0 = atmoColumns(h, mu);
  if (n < 1) { T = exp(-atmoTauOf(col0)); return; }   // deep night: no air in sight is lit
  float r0 = 1.0 + h, s0 = r0 * mu;
  float b = r0 * sqrt(max(1.0 - mu * mu, 0.0));
  // ht = b - 1, from b^2 - 1 = h (2 + h) - s0^2 so that a height of a few metres is not lost beside the 1
  float ht = (h * (2.0 + h) - s0 * s0) / (b + 1.0);
  float pds = b > 1e-6 ? (muS * r0 - s0 * dds) / b : 0.0;
  float phR = atmoPhaseR(dds);
  vec3 phM = atmoPhaseM(dds);
  vec3 jPrev = vec3(0.0), tPrev = vec3(1.0);
  for (int j = 0; j <= n; j++) {
    float u = float(j) / float(n);
    float hh = h + (top - h) * u * u;
    float s = sqrt(max((hh - ht) * (2.0 + hh + ht), 0.0));
    float r = 1.0 + hh;
    vec3 col = max(col0 - atmoColumns(hh, min(s / r, 1.0)), 0.0);
    vec3 Tj = exp(-atmoTauOf(col));
    vec3 J = atmoSource(hh, (b * pds + s * dds) / r, phR, phM);
    if (j > 0) L += 0.5 * (jPrev + J) * max(tPrev - Tj, 0.0);
    jPrev = J;
    tPrev = Tj;
  }
  T = tPrev;
}
`;

// Pass 1 with air. Blend: result = c + (1 - alpha) x picture.
//   c exactly what an empty sky should show, shown(S); so the sky's own colour is exact.
//   1 - alpha = how much of the picture behind survives, one grey number (a WebGL blend cannot read the picture, and
//   one pass cannot dim red, green and blue differently). It is chosen so that a mid-grey thing behind the air (a
//   moon by day, a star) comes out right, and on the Sun's disc so that the disc does: sun.js has already dimmed and
//   reddened the whole disc by the air toward its centre (fc.sunExtinction, set by ground.js), so there the factor
//   only corrects for the difference between this pixel's line of sight and the centre's: the lower limb of a
//   setting Sun is a little dimmer than the upper.
export const GROUND_SKY_MAIN = /* glsl */ `
uniform vec4 uSky;        // eye's height (planet radii), sunlight here (1 / d^2, times what an eclipse leaves), display level of the mid-grey reference, 0
uniform int uSkySteps;
uniform vec3 uSunExt;     // what sun.js has already applied to the Sun's disc
uniform vec3 uSunTint;    // colour of sunlight on this display (sun.js)
uniform vec3 uLimbU;      // the Sun's limb darkening (sun.js)
uniform vec3 uLimbV;
uniform float uSunDiscRadiance;

void main() {
  vec3 d = normalize(vDir);
  float elev = atan(d.z, length(d.xy));
  float pix = max(fwidth(elev), 1e-7);
  // below the horizon the ground pass covers everything; a pixel and a half of overlap leaves no gap at the edge
  if (elev < -uGeom.z - 1.5 * pix) discard;
  // the lowest lines of sight share the horizon's: the sky does not change in the last hundredth of a degree
  // (2e-4 is SKY_MIN_MU of groundMath.js)
  float mu = max(d.z, 2e-4);
  vec3 dir = vec3(normalize(d.xy + vec2(1e-20, 0.0)) * sqrt(1.0 - mu * mu), mu);
  float dds = dot(dir, uSunL);
  vec3 L, T;
  groundSky(uSky.x, mu, uSunL.z, dds, uSkySteps, L, T);
  vec3 S = ATMO_PI * uSky.y * L;
  vec3 c = shown(S);

  // how much of what is behind survives: a mid-grey thing, or the Sun's disc
  vec3 ref = vec3(uSky.z / uExposure);
  float keep = gLum(shown(T * ref + S) - c) / max(gLum(shown(ref)), 1e-5);
  float cosSun = dot(d, uSunL);
  if (cosSun > 0.0) {
    float x = length(cross(d, uSunL)) / max(sin(uGeom.w), 1e-7);   // distance from the Sun's centre in solar radii
    float inSun = 1.0 - smoothstep(0.9, 1.1, x);
    if (inSun > 0.0) {
      float m = sqrt(max(1.0 - x * x, 0.0));
      vec3 disc = uSunDiscRadiance * uSunTint * (1.0 - uLimbU - uLimbV + uLimbU * m + uLimbV * m * m) / (1.0 - uLimbU / 3.0 - uLimbV / 2.0);
      float keepSun = gLum(shown(T * disc + S) - c) / max(gLum(shown(uSunExt * disc)), 1e-5);
      keep = mix(keep, keepSun, inSun);
    }
  }
  keep = clamp(keep, 0.0, 1.0);
  c = max(c + step(vec3(1e-4), c) * gGrain() / 255.0, 0.0);
  gl_FragColor = vec4(srgbDecode(c), 1.0 - keep);
  #include <colorspace_fragment>
}
`;

// Pass 1 under an opaque sky. No blending: nothing behind it is seen.
export const GROUND_OVERCAST_MAIN = /* glsl */ `
uniform vec3 uOvercast;   // radiance of white level ground under this sky
void main() {
  vec3 d = normalize(vDir);
  float elev = atan(d.z, length(d.xy));
  float pix = max(fwidth(elev), 1e-7);
  if (elev < -uGeom.z - 1.5 * pix) discard;
  // the standard overcast sky: three times as bright overhead as at the horizon (twin: overcastSky() in groundMath.js)
  vec3 sky = uOvercast * (9.0 / 7.0) * (1.0 + 2.0 * clamp(d.z, 0.0, 1.0)) / 3.0;
  gl_FragColor = vec4(scenicTonemap(sky), 1.0);
  #include <colorspace_fragment>
  gl_FragColor.rgb = max(gl_FragColor.rgb + step(vec3(1e-4), gl_FragColor.rgb) * gGrain() / 255.0, 0.0);
}
`;

// The generated ground. ILLUSTRATIVE, all of it: nobody has measured the stones at the place the user picked.
// It works in metres on the ground plane (east, north). Every layer fades out before it gets smaller than a pixel,
// and a faded layer is not computed.
//
// STONES are the one thing drawn with real shape, because a flat picture of a stone looks like a stain: each is half
// an ellipsoid sitting on the ground, and the pixel's line of sight is intersected with it exactly (a ray against a
// sphere, after stretching the stone's height to its width). A line of sight that ends on the ground can only have
// passed through stones that stand along its track over the ground, toward the eye; those cells are searched, three
// abreast, as far as the tallest stone of the layer can reach. The same search toward the Sun says whether a bit of
// ground lies in a stone's shadow. Stones stand on the smooth sphere: they cannot break the line of the horizon.
export const GROUND_DETAIL_GLSL = /* glsl */ `
// Integer hashes (exact, so the same ground on every graphics card; see noise.js for why not sin()).
uint gMix(uint h) { h ^= h >> 16u; h *= 2146121005u; h ^= h >> 15u; h *= 2221713035u; h ^= h >> 16u; return h; }
uint gCell(ivec2 c, uint layer) { return gMix(uint(c.x) * 2376512323u ^ uint(c.y) * 3625334849u ^ layer * 3407524639u); }
float gHash1(ivec2 c, uint layer) { return float(gCell(c, layer)) * 2.3283064365386963e-10; }
vec4 gHash4(ivec2 c, uint layer) {
  uint a = gCell(c, layer), b = gMix(a ^ 2654435769u);
  return vec4(float(a >> 16u), float(a & 65535u), float(b >> 16u), float(b & 65535u)) * 1.52587890625e-5;
}
// Value noise in [0, 1] with its gradient: (value, d/dx, d/dy). Quintic fade, smooth enough to shade with.
vec3 gNoiseD(vec2 x, uint layer) {
  vec2 i = floor(x), w = x - i;
  vec2 u = w * w * w * (w * (w * 6.0 - 15.0) + 10.0);
  vec2 du = 30.0 * w * w * (w * (w - 2.0) + 1.0);
  ivec2 c = ivec2(i);
  float a = gHash1(c, layer), b = gHash1(c + ivec2(1, 0), layer), e = gHash1(c + ivec2(0, 1), layer), f = gHash1(c + ivec2(1, 1), layer);
  float k1 = b - a, k2 = e - a, k4 = a - b - e + f;
  return vec3(a + k1 * u.x + k2 * u.y + k4 * u.x * u.y, du * vec2(k1 + k4 * u.y, k2 + k4 * u.x));
}
// how much of a layer whose features are 'size' metres across survives a pixel that covers 'foot' metres
float gKeep(float size, float foot) { return 1.0 - smoothstep(0.3, 0.9, foot / size); }

const float G_STONE_R = 0.3;     // largest stone of a layer: radius, in cells
const float G_STONE_K = 0.75;    // tallest stone: height over radius

// One layer of stones against one ray. The ray starts on the ground at p (metres east, north) and climbs along the
// unit vector e (e.z > 0): toward the eye, or toward the Sun. Returns how much of the pixel the stone covers (0 =
// the ray meets none), with, for the stone struck nearest the far end of the ray: s = how far along the ray,
// nrm = its surface normal there, rnd = a number of its own. 'soft' = the width of the edge, metres; maxCols = how
// many cells along the ray's track are searched beyond the one it starts in.
// A low ray stays under the tallest stone for a long way. Where the search cannot follow it that far the stones are
// drawn lower, and the layer fades out before that shows (gStoneFade): far-off ground has no stones.
float gStoneFade(vec3 e, float maxCols) {
  float rise = e.z / max(length(e.xy), 1e-5);
  return smoothstep(0.3, 0.7, (maxCols - 0.5) * rise / (G_STONE_K * G_STONE_R));
}
float gStoneRay(vec2 p, vec3 e, float cell, uint layer, float density, float soft, int maxCols, out float sHit, out vec3 nrm, out float rnd) {
  sHit = -1.0; nrm = vec3(0.0, 0.0, 1.0); rnd = 0.5;
  float cover = 0.0;
  float flat2 = dot(e.xy, e.xy), flatLen = sqrt(flat2);
  vec2 dir = flatLen > 1e-5 ? e.xy / flatLen : vec2(1.0, 0.0);
  float major = max(abs(dir.x), abs(dir.y));
  vec2 stride = dir * (cell / major);                         // one cell along the track's main axis
  ivec2 side = abs(dir.x) >= abs(dir.y) ? ivec2(0, 1) : ivec2(1, 0);
  float rise = e.z / max(flatLen, 1e-5);                      // height gained per metre over the ground
  float reach = G_STONE_K * G_STONE_R * cell / max(rise, 1e-3) + G_STONE_R * cell;
  int cols = int(clamp(ceil(reach * major / cell), 1.0, float(maxCols)));
  // a stone taller than the search can follow is drawn lower (far away, where it is a few pixels high)
  float hCap = (float(cols) - 0.5) * (cell / major) * rise;
  for (int j = -1; j <= cols; j++) {
    ivec2 c0 = ivec2(floor((p + stride * float(j)) / cell));
    for (int k = -1; k <= 1; k++) {
      ivec2 c = c0 + side * k;
      vec4 h = gHash4(c, layer);
      if (h.w > density) continue;
      float r = cell * mix(0.05, G_STONE_R, h.z * h.z);
      float H = min(r * (0.4 + (G_STONE_K - 0.4) * h.x), hCap);
      vec2 q = p - (vec2(c) + 0.5 + (h.xy - 0.5) * 0.4) * cell;   // from the stone's centre to the ray's foot
      // stretch the height so the stone is a sphere of radius r: |q + s e.xy|^2 + (s m)^2 = r^2
      float m = e.z * r / max(H, 1e-5);
      float A = flat2 + m * m, B = dot(q, e.xy), C = dot(q, q) - r * r;
      float sMid = max(-B / A, 0.0);                           // where the ray passes closest to the stone's centre
      float miss = sqrt(max(dot(q, q) + sMid * (2.0 * B + sMid * A), 0.0));
      float on = 1.0 - smoothstep(r - soft, r + soft, miss);
      if (on <= 0.0) continue;
      float s = (-B + sqrt(max(B * B - A * C, 0.0))) / A;      // the far crossing: the side the ray leaves by
      if (s <= 0.0 || s < sHit) continue;
      sHit = s; cover = on; rnd = h.y;
      vec2 hx = q + s * e.xy;
      nrm = normalize(vec3(hx / (r * r), s * e.z / max(H * H, 1e-9)));
    }
  }
  return cover;
}

struct GroundSurf {
  float tone;    // multiplies the soil's reflectance
  vec2 slope;    // gradient of the relief (east, north): tilts the lighting normal
};

// One layer of small craters: a bowl with a raised rim, seen only by its shading.
void gCraters(vec2 g, float cell, uint layer, float density, float foot, inout GroundSurf s) {
  float keep = gKeep(cell * 0.25, foot);
  if (keep <= 0.0 || density <= 0.0) return;
  vec2 q = g / cell;
  vec2 i0 = floor(q), fq = q - i0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec4 h = gHash4(ivec2(i0) + ivec2(x, y), layer);
    if (h.w > density) continue;
    float r = cell * mix(0.1, 0.42, h.z * h.z);
    vec2 p = (fq - (vec2(float(x), float(y)) + 0.5 + (h.xy - 0.5) * 0.5)) * cell;
    float xr = length(p) / r;
    if (xr > 1.9) continue;
    // slope along the radius: up toward the rim inside the bowl, down again outside it
    float fresh = 0.5 + 0.5 * h.x;
    float sl = 0.5 * xr * (1.0 - smoothstep(0.8, 1.05, xr)) - 0.3 * smoothstep(0.9, 1.05, xr) * exp(-(xr - 1.0) * 4.5);
    s.slope += keep * fresh * sl * p / max(length(p), 1e-4);
    // fresh rims are a little brighter than the old soil
    s.tone *= 1.0 + keep * 0.12 * (fresh - 0.5) * smoothstep(0.7, 1.0, xr) * (1.0 - smoothstep(1.0, 1.9, xr));
  }
}

// The soil at a point: g = metres east and north (with the place's own offset), foot = what a pixel covers there
// (m), footN = the same along its long side: relief is faded by that one, because a slope that changes within the
// pixel flips between lit and unlit in a low Sun and would sparkle. look = (stones, craters, mottle, undulation),
// look2 = (grain, tone of the stones, water, 0).
GroundSurf groundSoil(vec2 g, float foot, float footN, vec4 look, vec4 look2, float water) {
  GroundSurf s = GroundSurf(1.0, vec2(0.0));
  float land = 1.0 - water;
  // broad light and dark patches
  float kA = gKeep(260.0, foot), kB = gKeep(55.0, foot);
  float mot = 0.0;
  if (kA > 0.0) mot += kA * (gNoiseD(g / 260.0, 1u).x - 0.5);
  if (kB > 0.0) mot += kB * 0.6 * (gNoiseD(g / 55.0 + 17.3, 2u).x - 0.5);
  s.tone *= 1.0 + 0.5 * look.z * mot * land;
  // gentle rise and fall: amplitude over wavelength gives the slope
  float und = look.w * 0.6 * land;
  if (und > 0.0) {
    float k1 = gKeep(140.0, footN), k2 = gKeep(37.0, footN), k3 = gKeep(9.0, footN);
    if (k1 > 0.0) s.slope += und * k1 * (6.0 / 140.0) * gNoiseD(g / 140.0 + 3.1, 3u).yz;
    if (k2 > 0.0) s.slope += und * k2 * (1.6 / 37.0) * gNoiseD(g / 37.0 + 9.7, 4u).yz;
    if (k3 > 0.0) s.slope += und * k3 * (0.35 / 9.0) * gNoiseD(g / 9.0 + 5.3, 5u).yz;
  }
  // the soil's fine speckle, and the roughness that goes with it
  float gr = look2.x * land;
  if (gr > 0.0) {
    float k1 = gKeep(0.6, foot), k2 = gKeep(0.13, foot), k3 = gKeep(0.03, foot), k4 = gKeep(0.008, foot);
    float sp = 0.0;
    if (k1 > 0.0) { vec3 n = gNoiseD(g / 0.6 + 1.7, 6u); sp += 0.5 * k1 * (n.x - 0.5); s.slope += gr * gKeep(0.6, footN) * 0.06 * n.yz; }
    if (k2 > 0.0) { vec3 n = gNoiseD(g / 0.13 + 4.1, 7u); sp += 0.45 * k2 * (n.x - 0.5); s.slope += gr * gKeep(0.13, footN) * 0.09 * n.yz; }
    if (k3 > 0.0) { vec3 n = gNoiseD(g / 0.03 + 2.9, 8u); sp += 0.4 * k3 * (n.x - 0.5); s.slope += gr * gKeep(0.03, footN) * 0.08 * n.yz; }
    if (k4 > 0.0) sp += 0.35 * k4 * (gNoiseD(g / 0.008 + 7.7, 9u).x - 0.5);
    s.tone *= 1.0 + 0.45 * gr * sp;
  }
  if (land > 0.0 && look.y > 0.0) {
    gCraters(g, 90.0, 20u, 0.3 * look.y * land, footN, s);
    gCraters(g, 14.0, 21u, 0.35 * look.y * land, footN, s);
  }
  if (water > 0.0) {
    // open water: nothing but ripples
    float k1 = gKeep(4.0, foot), k2 = gKeep(0.7, foot);
    k1 = gKeep(4.0, footN); k2 = gKeep(0.7, footN);
    if (k1 > 0.0) s.slope += water * k1 * 0.05 * (gNoiseD(g / 4.0 + 1.1, 40u).yz + gNoiseD(g.yx / 2.3 + 6.1, 41u).zy * 0.8);
    if (k2 > 0.0) s.slope += water * k2 * 0.06 * gNoiseD(g / 0.7 + 8.3, 42u).yz;
  }
  return s;
}
`;

// Pass 2: the ground. Needs LONLAT_GLSL of geometry.js (for lonLatUv) before it.
export const GROUND_MAIN = /* glsl */ `
uniform vec2 uSeed;          // this place's offset into the generated ground, metres
uniform vec4 uLook;          // stones, craters, mottle, undulation
uniform vec4 uLook2;         // grain, tone of the stones, water (1 = open water everywhere), 1 = stones throw shadows
uniform vec3 uTint;          // the soil's reflectance when there is no map
uniform sampler2D uColorMap; // the world's colour map (equirectangular, longitude 0 at the centre)
uniform float uHasMap;
uniform float uMapGain;
uniform sampler2D uWaterMap; // white = water (Earth)
uniform float uHasWater;
uniform vec3 uBodyUp;        // the observer's place as a unit direction in the world's own axes
uniform mat3 uBodyLocal;     // columns: local east, north and up in the world's own axes
uniform vec3 uDirect;        // radiance of a white surface facing the Sun, lit by the Sun alone (air and eclipse included)
uniform vec3 uAmbient;       // radiance of white level ground lit by the sky alone
uniform vec3 uShine;         // the same for the brightest world in the sky (Earthshine, Jupiter-shine)
uniform vec3 uShineL;        // unit vector to it, local axes
uniform vec3 uHazeExt;       // extinction of the air at eye level, per metre
uniform vec3 uHazeR;         // what the air adds: the part that scatters like gas ...
uniform vec3 uHazeM;         // ... the part that scatters like haze ...
uniform vec3 uHazeC;         // ... and the part that is the same in every direction
uniform vec3 uHazeG;         // the haze's forward lobe, per colour
uniform vec2 uHazeBack;      // its backward lobe: (asymmetry, weight)
uniform vec3 uSkyMean;       // mean radiance of the sky (for what water mirrors)

vec3 hazeHG(vec3 g, float c) {
  vec3 k = max(1.0 + g * g - 2.0 * g * c, vec3(1e-6));
  return (1.0 - g * g) * 0.0795774715 / (k * sqrt(k));
}

// the three sizes of stone: boulders, cobbles, gravel (cell in metres, share of cells that hold one)
const vec3 STONE_CELL = vec3(6.0, 0.8, 0.2);
const vec3 STONE_SHARE = vec3(0.05, 0.22, 0.4);
const ivec3 STONE_COLS = ivec3(8, 5, 4);   // how far each is searched for along a ray's track, in cells

void main() {
  vec3 d = normalize(vDir);
  float elev = atan(d.z, length(d.xy));
  // screen-space derivatives first, before any branch
  float pix = max(fwidth(elev), 1e-7);
  float pixAng = 0.7071 * length(vec2(length(dFdx(d)), length(dFdy(d))));
  // how much of this pixel lies below the true horizon: the edge is one pixel soft
  float cover = clamp((-uGeom.z - elev) / pix + 0.5, 0.0, 1.0);
  if (cover <= 0.0) discard;

  float t = groundDistance(d);
  vec3 P = d * t;                                              // the point of ground, metres from the eye
  vec3 n0 = normalize(vec3(P.xy, P.z + uGeom.x + uGeom.y));    // the sphere's own normal there
  float graze = max(-dot(d, n0), 0.02);
  float foot = t * pixAng / sqrt(graze);                       // what a pixel covers there (between its long and short sides)
  vec2 g = P.xy + uSeed;

  // ---- colour: the map at that very spot when the edition has one, else the world's own tint
  vec3 dirBody = normalize(uBodyUp + uBodyLocal * (vec3(P.xy, P.z + uGeom.y) / uGeom.x));
  vec2 uv = lonLatUv(dirBody);
  vec3 albedo = uTint;
  float water = uLook2.z;
  if (uHasMap > 0.5) {
    // metres per texel at this latitude, against what the pixel covers
    float texel = 6.2831853 * uGeom.x * max(sqrt(max(1.0 - dirBody.z * dirBody.z, 0.0)), 0.05) / float(textureSize(uColorMap, 0).x);
    albedo = textureLod(uColorMap, uv, max(log2(foot / texel), 0.0)).rgb * uMapGain;
  }
  if (uHasWater > 0.5) water = smoothstep(0.35, 0.65, textureLod(uWaterMap, uv, 0.0).r);

  // ---- the generated soil
  GroundSurf soil = groundSoil(g, foot, t * pixAng / graze, uLook, uLook2, water);
  vec3 tx = normalize(vec3(n0.z, 0.0, -n0.x)), ty = cross(n0, tx);
  vec3 n = normalize(n0 - soil.slope.x * tx - soil.slope.y * ty);
  float tone = soil.tone;

  // ---- stones: which one, if any, this line of sight meets before the ground; else, is the ground in a shadow
  float sunMu = dot(n0, uSunL);
  float up = sunAbove(sunMu, 0.0);       // how much of the Sun's disc stands above this ground's own horizon
  float stones = uLook.x * (1.0 - water);
  float rock = 0.0, shade = 0.0;
  if (stones > 0.0) {
    vec3 toEye = -d;
    float sBest = -1.0, sHit, rnd, rockRnd = 0.5, rockCell = 1.0;
    vec3 nr, rockN = n;
    float edge = t * pixAng;             // a pixel's width at that distance
    for (int i = 0; i < 3; i++) {
      float cell = STONE_CELL[i];
      float keep = gKeep(cell * 0.25, foot) * gStoneFade(toEye, float(STONE_COLS[i]));
      if (keep <= 0.0) continue;
      float on = gStoneRay(g, toEye, cell, 30u + uint(i), STONE_SHARE[i] * stones, max(edge, 0.002 * cell), STONE_COLS[i], sHit, nr, rnd) * keep;
      if (on > 0.0 && sHit > sBest) { sBest = sHit; rock = on; rockN = nr; rockRnd = rnd; rockCell = cell; }
    }
    if (uLook2.w > 0.5 && up > 0.0 && uSunL.z > 0.0) {
      // boulders and cobbles throw shadows; the edge is as soft as the Sun is wide, a little way from the stone
      for (int i = 0; i < 2; i++) {
        float cell = STONE_CELL[i];
        float keep = gKeep(cell * 0.25, foot) * gStoneFade(toEye, float(STONE_COLS[i]));
        if (keep <= 0.0) continue;
        shade = max(shade, gStoneRay(g, uSunL, cell, 30u + uint(i), STONE_SHARE[i] * stones, max(edge, 0.01 * cell), STONE_COLS[i], sHit, nr, rnd) * keep);
      }
    }
    if (rock > 0.0) {
      // on a stone: its own normal, knocked about a little so it is not an egg, and its own tone
      vec3 lump = gNoiseD(g * (3.0 / rockCell) + rockRnd * 41.0, 50u) + 0.5 * gNoiseD(g * (11.0 / rockCell) + rockRnd * 17.0, 51u);
      float rough = gKeep(rockCell * 0.1, foot);
      vec3 rn = normalize(rockN + vec3(0.3 * rough * lump.yz + 0.25 * soil.slope, 0.0));
      rn = normalize(rn.x * tx + rn.y * ty + rn.z * n0);
      n = normalize(mix(n, rn, rock));
      tone = mix(tone, uLook2.y * (0.75 + 0.5 * rockRnd) * (0.9 + 0.2 * soil.tone) * (1.0 + 0.2 * rough * (lump.x - 0.75)), rock);
      shade *= 1.0 - rock;               // (a stone's own dark side is shaded by its normal)
    }
  }
  albedo *= tone;

  // ---- light: the Sun, the sky, another world
  vec3 sunLight = uDirect * up;
  shade *= up;                           // no Sun, no shadows
  vec3 E = sunLight * max(dot(n, uSunL), 0.0) * (1.0 - shade)
    + uAmbient * (0.6 + 0.4 * n.z) * (1.0 - 0.3 * shade)
    + uShine * max(dot(n, uShineL), 0.0);
  // light bounced off the sunlit ground all round fills the shadows a little (on an airless world they are
  // dark, not black)
  E += sunLight * max(sunMu, 0.0) * 0.22 * gLum(albedo) * (1.0 - 0.4 * n.z);
  vec3 rad = albedo * E;
  if (water > 0.0) {
    // water: dark, and a mirror for the sky at a low angle (Schlick's approximation of Fresnel's law), with the
    // Sun's reflection broken up by the ripples
    vec3 r = reflect(d, n);
    float f = 0.02 + 0.98 * pow(1.0 - max(dot(-d, n), 0.0), 5.0);
    vec3 mirror = uSkyMean * (0.6 + 0.8 * clamp(1.0 - r.z, 0.0, 1.0)) + sunLight * 120.0 * pow(max(dot(r, uSunL), 0.0), 900.0);
    rad = mix(rad, mix(rad * 0.6, mirror, f), water);
  }

  // ---- the air between: distant ground fades into the colour of the sky at the horizon
  vec3 T = exp(-uHazeExt * t);
  float c = dot(d, uSunL);
  vec3 air = uHazeR * (0.0596831037 * (1.0 + c * c)) + uHazeM * ((1.0 - uHazeBack.y) * hazeHG(uHazeG, c) + uHazeBack.y * hazeHG(vec3(uHazeBack.x), c)) + uHazeC;
  rad = rad * T + air * (1.0 - T);

  gl_FragColor = vec4(scenicTonemap(rad), cover);
  #include <colorspace_fragment>
  gl_FragColor.rgb = max(gl_FragColor.rgb + step(vec3(1e-4), gl_FragColor.rgb) * gGrain() / 255.0, 0.0);
}
`;
