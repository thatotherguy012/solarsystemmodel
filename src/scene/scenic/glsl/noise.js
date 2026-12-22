// GLSL noise used by the generated surfaces (brief task 1.9) and the lumpy shapes of small bodies.
//
// WHY AN INTEGER HASH. The usual fract(sin(x) * 43758.5) trick gives different numbers on different graphics cards,
// because sin() is not specified exactly. A world must look the same on every machine and on every visit ("seeded by
// id"), so everything here is built on an integer hash (PCG, Jarzynski and Olano 2020, "Hash Functions for GPU
// Rendering"), which is exact. WebGL2 only (unsigned integers).
//
// All functions take a point in 3D; a surface shader passes the unit direction of the surface point (times a
// frequency, plus the body's seed offset), so there is no seam and no pinching at the poles.

/** GLSL: hash, value noise with analytic derivatives, and a small fbm. Include once per shader stage. */
export const NOISE_GLSL = /* glsl */ `
uvec3 ssPcg3(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
// three numbers in [0, 1) for an integer-valued cell
vec3 ssHash33(vec3 cell) {
  return vec3(ssPcg3(uvec3(ivec3(cell)))) * 2.3283064365386963e-10;
}
// six numbers in [0, 1) from one hash: the high and the low halves of its three words (16 bits each is plenty
// for placing and shaping a crater)
void ssHash36(vec3 cell, out vec3 a, out vec3 b) {
  uvec3 v = ssPcg3(uvec3(ivec3(cell)));
  a = vec3(v >> 16u) * 1.52587890625e-5;
  b = vec3(v & 65535u) * 1.52587890625e-5;
}
// One number in [0, 1) for an integer-valued cell. Lattice noise calls this eight times per sample, so it is a
// lighter hash than PCG: three multiplies to mix the coordinates, then a two-round integer finaliser
// (the "lowbias32" constants of Chris Wellons' hash-prospector).
float ssHash13(vec3 cell) {
  ivec3 c = ivec3(cell);
  uint h = uint(c.x) * 2376512323u ^ uint(c.y) * 3625334849u ^ uint(c.z) * 3407524639u;
  h ^= h >> 16u; h *= 2146121005u; h ^= h >> 15u; h *= 2221713035u; h ^= h >> 16u;
  return float(h) * 2.3283064365386963e-10;
}

// Value noise in [0, 1] with its gradient: vec4(value, d/dx, d/dy, d/dz). Quintic fade, so the gradient is smooth
// enough to shade with (after Inigo Quilez, "value noise derivatives").
vec4 ssNoiseD(vec3 x) {
  vec3 i = floor(x), w = x - i;
  vec3 u = w * w * w * (w * (w * 6.0 - 15.0) + 10.0);
  vec3 du = 30.0 * w * w * (w * (w - 2.0) + 1.0);
  float a = ssHash13(i), b = ssHash13(i + vec3(1.0, 0.0, 0.0)), c = ssHash13(i + vec3(0.0, 1.0, 0.0)), d = ssHash13(i + vec3(1.0, 1.0, 0.0));
  float e = ssHash13(i + vec3(0.0, 0.0, 1.0)), f = ssHash13(i + vec3(1.0, 0.0, 1.0)), g = ssHash13(i + vec3(0.0, 1.0, 1.0)), h = ssHash13(i + vec3(1.0, 1.0, 1.0));
  float k1 = b - a, k2 = c - a, k3 = e - a, k4 = a - b - c + d, k5 = a - c - e + g, k6 = a - b - e + f, k7 = -a + b + c - d + e - f - g + h;
  return vec4(
    a + k1 * u.x + k2 * u.y + k3 * u.z + k4 * u.x * u.y + k5 * u.y * u.z + k6 * u.z * u.x + k7 * u.x * u.y * u.z,
    du * vec3(k1 + k4 * u.y + k6 * u.z + k7 * u.y * u.z, k2 + k5 * u.z + k4 * u.x + k7 * u.z * u.x, k3 + k6 * u.x + k5 * u.y + k7 * u.x * u.y));
}
// Value noise in [0, 1], value only.
float ssNoise(vec3 x) {
  vec3 i = floor(x), w = x - i;
  vec3 u = w * w * w * (w * (w * 6.0 - 15.0) + 10.0);
  float a = ssHash13(i), b = ssHash13(i + vec3(1.0, 0.0, 0.0)), c = ssHash13(i + vec3(0.0, 1.0, 0.0)), d = ssHash13(i + vec3(1.0, 1.0, 0.0));
  float e = ssHash13(i + vec3(0.0, 0.0, 1.0)), f = ssHash13(i + vec3(1.0, 0.0, 1.0)), g = ssHash13(i + vec3(0.0, 1.0, 1.0)), h = ssHash13(i + vec3(1.0, 1.0, 1.0));
  return mix(mix(mix(a, b, u.x), mix(c, d, u.x), u.y), mix(mix(e, f, u.x), mix(g, h, u.x), u.y), u.z);
}
// A few octaves of value noise, in [0, 1] and centred on 0.5. The octave count is a uniform (quality, size on
// screen), so the loop has a fixed upper bound and breaks early. 'perPixel' is how many cycles of the first octave
// one pixel covers (pixel footprint times frequency): an octave fades to its mean as it nears three pixels per
// cycle, so a small or distant world never shimmers, and the faded octaves are not even computed.
float ssFbm(vec3 x, int octaves, float perPixel) {
  float sum = 0.0, amp = 0.5, norm = 0.0;
  for (int i = 0; i < 5; i++) {
    if (i >= octaves) break;
    float keep = 1.0 - smoothstep(0.12, 0.35, perPixel);
    norm += amp;
    if (keep <= 0.0) { sum += amp * 0.5; }
    else { sum += amp * mix(0.5, ssNoise(x), keep); }
    x = x * 2.03 + vec3(17.13, 5.71, 9.37);
    amp *= 0.5;
    perPixel *= 2.03;
  }
  return sum / max(norm, 1e-4);
}
`;

/**
 * GLSL: the lumpy shape of a small body with no measured shape. `ssLump(dir)` returns vec4(radius factor, tangential
 * gradient of the radius on the unit sphere). The vertex shader moves the vertex out to the factor; the fragment
 * shader evaluates the same function to tilt the shading normal, so the two always agree.
 * Needs NOISE_GLSL and the uniforms uSeed (vec3) and uLumpy (float, 0..~0.3).
 */
export const LUMP_GLSL = /* glsl */ `
uniform float uLumpy;
vec4 ssLump(vec3 dir) {
  // two low octaves: a potato, not a rock pile (anything finer is surface texture, not shape)
  vec4 n1 = ssNoiseD(dir * 1.15 + uSeed.zxy);
  vec4 n2 = ssNoiseD(dir * 2.6 + uSeed.yzx + 7.0);
  // (the finer octave is kept weak: stronger, its hollows turn their backs on the Sun and read as black holes)
  float v = (n1.x - 0.5) * 1.5 + (n2.x - 0.5) * 0.35;
  vec3 g = n1.yzw * (1.5 * 1.15) + n2.yzw * (0.35 * 2.6);
  g -= dot(g, dir) * dir;
  return vec4(1.0 + uLumpy * v, uLumpy * g);
}
`;

/**
 * The seed offset of a body: three numbers in [8, 72) from its id (FNV-1a hash), stable for ever.
 * @param {string} id
 * @returns {number[]} [x, y, z]
 */
export function seedOf(id) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  const next = () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return (h >>> 0) / 4294967296; };
  // quarter steps keep the offsets exactly representable in single precision at every octave frequency
  return [0, 0, 0].map(() => 8 + Math.round(next() * 256) / 4);
}
