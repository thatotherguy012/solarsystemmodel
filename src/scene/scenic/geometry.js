// Shared geometry of the scenic look.
import * as THREE from 'three';

const cache = new Map();

/**
 * Unit sphere in BODY axes: z = spin pole (north), x = longitude 0 on the equator, y = longitude 90 east.
 * `position` is the unit direction of each vertex, so a mesh scaled by (a, b, c) and turned by the body's frame is
 * the body's ellipsoid. `uv` = (east longitude / 360 + 0.5, latitude / 180 + 0.5): longitude 0 at the centre of a
 * map, east to the right, north up. (Scenic surface shaders compute longitude and latitude per pixel from the
 * direction instead, which has no seam and no pinching at the poles; the uv attribute is for simple materials.)
 * @param {number} [lonSegments] segments around (default 128)
 * @param {number} [latSegments] segments pole to pole (default 64)
 */
export function bodySphere(lonSegments = 128, latSegments = 64) {
  const key = `${lonSegments}x${latSegments}`;
  if (cache.has(key)) return cache.get(key);
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= latSegments; j++) {
    const lat = -Math.PI / 2 + (Math.PI * j) / latSegments;
    for (let i = 0; i <= lonSegments; i++) {
      const lon = -Math.PI + (2 * Math.PI * i) / lonSegments;
      pos.push(Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat));
      uv.push(i / lonSegments, j / latSegments);
    }
  }
  const row = lonSegments + 1;
  for (let j = 0; j < latSegments; j++) {
    for (let i = 0; i < lonSegments; i++) {
      const a = j * row + i, b = a + 1, c = a + row, d = c + 1;
      idx.push(a, b, d, a, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
  cache.set(key, g);
  return g;
}

/** GLSL: longitude/latitude lookup coordinates from a unit direction in body axes, without a seam at 180 degrees. */
export const LONLAT_GLSL = /* glsl */ `
// uv for an equirectangular map (longitude 0 at the centre, east right, north up) from a unit direction in body axes.
// atan() jumps at longitude 180, which would give the texture lookup a huge derivative there (a visible seam of the
// smallest mip). Taking the derivative of whichever of two equivalent u values is continuous avoids it.
vec2 lonLatUv(vec3 d) {
  float u = atan(d.y, d.x) * 0.15915494309189535 + 0.5;
  float v = asin(clamp(d.z, -1.0, 1.0)) * 0.3183098861837907 + 0.5;
  return vec2(u, v);
}
vec4 sampleLonLat(sampler2D map, vec3 d) {
  vec2 uv = lonLatUv(d);
  float uB = fract(uv.x + 0.5) - 0.5;
  vec2 dx = vec2(dFdx(uv.x), dFdx(uv.y)), dy = vec2(dFdy(uv.x), dFdy(uv.y));
  if (abs(dFdx(uB)) + abs(dFdy(uB)) < abs(dx.x) + abs(dy.x)) { dx.x = dFdx(uB); dy.x = dFdy(uB); }
  return textureGrad(map, uv, dx, dy);
}
`;
