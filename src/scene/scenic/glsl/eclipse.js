// Eclipses between a planet and its moons, computed per pixel in the surface shader (brief task 1.6). No shadow maps:
// at these scales (a 3,000 km moon 400,000 km from a planet 5 AU from the Sun) nothing else is accurate enough.
//
// THE GEOMETRY. From a point on a world, the Sun is a disc of angular radius `sunAng`, and a neighbour (a moon in
// front of the Sun, or the planet itself) is another disc. The sunlight that still arrives is 1 minus the fraction of
// the Sun's disc that the neighbour covers: the overlap area of two circles. That one number gives the dark umbra
// (Sun fully covered), the soft penumbra around it (partly covered), and the annular case (the neighbour looks
// smaller than the Sun: the shadow never gets fully dark), all with the right widths, because they come from the
// Sun's true size and the neighbour's true size and distance.
//
// To keep the numbers well behaved both discs are measured as lengths in the plane through the neighbour's centre,
// at right angles to the sunward ray: the neighbour's radius `ro`, the Sun's cone there `rs` = distance x sunAng, and
// the distance `dd` at which the ray passes the neighbour's centre.
//
// THE OVERLAP FORMULA is exact (two circular segments), written so that single-precision arithmetic on a graphics
// card stays accurate when one disc is thousands of times the other (Jupiter seen from Io against the Sun):
//   - scale so the smaller disc has radius 1, the larger radius B, centres D apart;
//   - x = ((D - B)(D + B) + 1) / (2 D) is the distance of the common chord from the small disc's centre. Writing
//     D^2 - B^2 as (D - B)(D + B) avoids subtracting two huge squares;
//   - small disc's segment: acos(x) - x sqrt(1 - x^2);
//   - large disc's segment: B^2 (asin(q) - q sqrt(1 - q^2)) with q = c / B and c = half the chord. When q is small
//     that is a tiny difference of large terms, so it is summed as a series, (2/3) c^2 q (1 + 3 q^2 / 10 + ...),
//     which also has the right limit (a straight edge, segment 0) as B grows without bound.
// `sunHiddenFraction` below is the JavaScript twin of the GLSL; tests/numeric/surfaces.test.mjs checks it against a
// direct double-precision evaluation, and in emulated single precision.
//
// OBLATE PLANETS. Jupiter and Saturn are 6 and 10 percent flattened, which moves the edge of their shadow by
// thousands of kilometres. Space is squashed along the occluder's spin axis by (equatorial / polar radius), which
// turns the spheroid into a sphere and keeps straight rays straight, so the edge of the shadow is exact. The axis is
// taken to be the receiving body's own z axis unless the caller supplies `pole` (true to within a degree or two for
// every regular moon, whose orbits and spins lie in their planet's equator).

/** Most occluders a surface shader handles (the same number as MAX_OCCLUDERS in scenic/index.js). */
export const ECLIPSE_MAX_OCCLUDERS = 8;

/**
 * GLSL. Needs three's <common> (for PI). Declares the uniforms
 *   uOcc[8]      xyz = centre of the occluder in body axes (equatorial radii of the receiving body), w = its radius
 *   uOccPole[8]  xyz = the occluder's spin axis in body axes, w = equatorial / polar radius - 1
 *   uOccCount    how many are in use
 * and `float ssEclipse(vec3 P, vec3 L, float sunAng)`: the fraction of sunlight (0..1) reaching the point P (body
 * axes, equatorial radii) when the Sun is in the direction L with angular radius sunAng (radians).
 */
export const ECLIPSE_GLSL = /* glsl */ `
uniform vec4 uOcc[${ECLIPSE_MAX_OCCLUDERS}];
uniform vec4 uOccPole[${ECLIPSE_MAX_OCCLUDERS}];
uniform int uOccCount;

// Fraction of a disc of radius a that lies inside a disc of radius b >= a whose centre is d away (see the file header).
float ssLens(float a, float b, float d) {
  float B = b / a, D = d / a;
  if (D >= B + 1.0) return 0.0;
  if (D <= B - 1.0) return 1.0;
  float x = clamp(((D - B) * (D + B) + 1.0) / (2.0 * D), -1.0, 1.0);
  float c = sqrt(1.0 - x * x);
  float q = c / B, q2 = q * q;
  float segSmall = acos(x) - x * c;
  float segBig = q < 0.5
    ? 0.6666667 * c * c * q * (1.0 + q2 * (0.3 + q2 * (0.1607143 + q2 * (0.1041667 + q2 * 0.0745739))))
    : B * B * (asin(min(q, 1.0)) - q * sqrt(max(1.0 - q2, 0.0)));
  return clamp((segSmall + segBig) * 0.3183098861837907, 0.0, 1.0);
}

// Fraction of the Sun's disc (radius rs) hidden by an occluder's disc (radius ro) when their centres are dd apart.
float ssSunHidden(float rs, float ro, float dd) {
  float a = min(rs, ro), b = max(rs, ro);
  // an occluder that looks smaller than the Sun can hide at most the ratio of the areas (an annular eclipse)
  float most = min(1.0, (ro * ro) / (rs * rs));
  return most * ssLens(a, b, dd);
}

float ssEclipse(vec3 P, vec3 L, float sunAng) {
  float vis = 1.0;
  for (int i = 0; i < ${ECLIPSE_MAX_OCCLUDERS}; i++) {
    if (i >= uOccCount) break;
    vec4 o = uOcc[i], ax = uOccPole[i];
    vec3 v = o.xyz - P;
    // squash along the occluder's spin axis: an oblate planet becomes a sphere of its equatorial radius
    v += ax.xyz * (dot(v, ax.xyz) * ax.w);
    vec3 l = normalize(L + ax.xyz * (dot(L, ax.xyz) * ax.w));
    float t = dot(v, l);                 // distance to the occluder along the sunward ray
    if (t <= 0.0) continue;              // it is behind this point: no shadow
    float dd = length(v - t * l);        // how far the ray passes from the occluder's centre
    float rs = max(t * sunAng, 1e-6);    // radius of the Sun's cone at the occluder
    vis *= 1.0 - ssSunHidden(rs, o.w, dd);
  }
  return vis;
}
`;

/**
 * JavaScript twin of the GLSL `ssSunHidden`: the fraction (0..1) of the Sun's disc hidden by an occluder's disc.
 * The three lengths share one unit (angles, or lengths in the plane of the occluder).
 * @param {number} rs radius of the Sun's disc
 * @param {number} ro radius of the occluder's disc
 * @param {number} dd distance between the two centres
 * @param {{single?:boolean}} [opts] single: round every step to single precision, as a graphics card does (tests)
 * @returns {number}
 */
export function sunHiddenFraction(rs, ro, dd, opts = {}) {
  const f = opts.single ? Math.fround : (x) => x;
  const a = Math.min(rs, ro), b = Math.max(rs, ro);
  const most = Math.min(1, f(f(ro * ro) / f(rs * rs)));
  const B = f(b / a), D = f(dd / a);
  if (D >= f(B + 1)) return 0;
  if (D <= f(B - 1)) return most;
  const x = Math.max(-1, Math.min(1, f(f(f(f(D - B) * f(D + B)) + 1) / f(2 * D))));
  const c = f(Math.sqrt(f(1 - f(x * x))));
  const q = f(c / B), q2 = f(q * q);
  const segSmall = f(f(Math.acos(x)) - f(x * c));
  const segBig = q < 0.5
    ? f(f(f(0.6666667 * f(c * c)) * q) * f(1 + f(q2 * f(0.3 + f(q2 * f(0.1607143 + f(q2 * f(0.1041667 + f(q2 * 0.0745739)))))))))
    : f(f(B * B) * f(f(Math.asin(Math.min(q, 1))) - f(q * f(Math.sqrt(Math.max(f(1 - q2), 0))))));
  return most * Math.max(0, Math.min(1, f(f(segSmall + segBig) * 0.3183098861837907)));
}

/**
 * JavaScript twin of the GLSL `ssEclipse`: the fraction of sunlight reaching a point, given the neighbours that may
 * be in the way. Everything is in the receiving body's axes, in units of its equatorial radius (as scenic/index.js
 * passes them to the surface material). Also usable outside the shader, for example to find when an eclipse begins.
 * @param {number[]} point [x, y, z] where the light is wanted
 * @param {number[]} sunDir unit vector toward the Sun
 * @param {number} sunAngRadius the Sun's angular radius, radians
 * @param {{center:number[], radius:number, polarRadius?:number, pole?:number[]}[]} occluders
 * @returns {number} 0 (total eclipse) .. 1 (full sunlight)
 */
export function sunVisibility(point, sunDir, sunAngRadius, occluders) {
  let vis = 1;
  for (const o of occluders) {
    const ax = o.pole ?? [0, 0, 1];
    const k = o.polarRadius > 0 ? o.radius / o.polarRadius - 1 : 0;
    const squash = (p) => { const s = (p[0] * ax[0] + p[1] * ax[1] + p[2] * ax[2]) * k; return [p[0] + ax[0] * s, p[1] + ax[1] * s, p[2] + ax[2] * s]; };
    const v = squash([o.center[0] - point[0], o.center[1] - point[1], o.center[2] - point[2]]);
    let l = squash(sunDir);
    const ll = Math.hypot(l[0], l[1], l[2]);
    l = [l[0] / ll, l[1] / ll, l[2] / ll];
    const t = v[0] * l[0] + v[1] * l[1] + v[2] * l[2];
    if (t <= 0) continue;
    const dd = Math.hypot(v[0] - t * l[0], v[1] - t * l[1], v[2] - t * l[2]);
    vis *= 1 - sunHiddenFraction(Math.max(t * sunAngRadius, 1e-6), o.radius, dd);
  }
  return vis;
}
