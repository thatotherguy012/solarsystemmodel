// Saturn's rings: how bright and how transparent they are at each distance from the planet (brief task 1.5).
//
// One table serves both the ring mesh (rings.js) and the shadow the rings throw on Saturn (bodyMaterial.js), so the
// two always agree. This file is the INTERFACE; the numbers below are a first, coarse version.
//
//   RING_INNER_KM, RING_OUTER_KM   radial range covered by the profile (from Saturn's centre, in the ring plane)
//   ringOpacityAt(rKm)             0..1: fraction of light blocked along the ring-plane normal (1 - exp(-tau))
//   ringProfileTexture()           N x 1 RGBA texture: rgb = colour (linear), a = opacity; u = (r - inner) / (outer - inner)
import * as THREE from 'three';

export const RING_INNER_KM = 66900;
export const RING_OUTER_KM = 140500;

/** [radius km, normal optical depth, [r, g, b] linear colour] control points, linearly interpolated. */
const PROFILE = [
  [66900, 0.0, [0.5, 0.45, 0.4]],     // D ring (very faint)
  [74658, 0.05, [0.45, 0.4, 0.36]],   // C ring inner edge
  [92000, 0.12, [0.5, 0.45, 0.4]],    // C ring outer edge
  [92050, 1.2, [0.78, 0.72, 0.62]],   // B ring inner edge
  [117580, 2.5, [0.85, 0.79, 0.68]],  // B ring outer edge
  [117630, 0.05, [0.5, 0.45, 0.4]],   // Cassini Division
  [122170, 0.08, [0.5, 0.45, 0.4]],
  [122220, 0.6, [0.8, 0.75, 0.66]],   // A ring inner edge
  [133420, 0.5, [0.8, 0.75, 0.66]],
  [133430, 0.0, [0.8, 0.75, 0.66]],   // Encke Gap (325 km wide, centred 133,589 km)
  [133750, 0.0, [0.8, 0.75, 0.66]],
  [133760, 0.5, [0.8, 0.75, 0.66]],
  [136775, 0.5, [0.8, 0.75, 0.66]],   // A ring outer edge
  [136800, 0.0, [0.8, 0.75, 0.66]],
  [140500, 0.0, [0.8, 0.75, 0.66]],
];

function sample(rKm) {
  if (rKm <= PROFILE[0][0] || rKm >= PROFILE[PROFILE.length - 1][0]) return { tau: 0, color: PROFILE[0][2] };
  let i = 1;
  while (PROFILE[i][0] < rKm) i++;
  const [r0, t0, c0] = PROFILE[i - 1], [r1, t1, c1] = PROFILE[i];
  const f = (rKm - r0) / (r1 - r0);
  return { tau: t0 + (t1 - t0) * f, color: [0, 1, 2].map((k) => c0[k] + (c1[k] - c0[k]) * f) };
}

/** Fraction of light blocked along the ring-plane normal at radius rKm (0 outside the rings). */
export function ringOpacityAt(rKm) {
  return 1 - Math.exp(-sample(rKm).tau);
}
/** Normal optical depth at radius rKm. */
export const ringOpticalDepthAt = (rKm) => sample(rKm).tau;

let tex = null;
/** The profile as a texture (see the header). */
export function ringProfileTexture(n = 2048) {
  if (tex) return tex;
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const s = sample(RING_INNER_KM + ((i + 0.5) / n) * (RING_OUTER_KM - RING_INNER_KM));
    data[4 * i] = Math.round(255 * s.color[0]); data[4 * i + 1] = Math.round(255 * s.color[1]); data[4 * i + 2] = Math.round(255 * s.color[2]);
    data[4 * i + 3] = Math.round(255 * (1 - Math.exp(-s.tau)));
  }
  tex = new THREE.DataTexture(data, n, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping; tex.needsUpdate = true;
  return tex;
}
