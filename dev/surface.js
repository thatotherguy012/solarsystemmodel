// Development page for the surface material (src/scene/scenic/bodyMaterial.js): the real geometry and the real
// material, fed exactly what scenic/index.js feeds them, but with one world (or a small set-up of worlds) chosen by
// the query string, so each case is one screenshot:
//
//   node scripts/dev/screenshot.mjs --raw --gpu --target http://localhost:5173/dev/surface.html \
//        --query "scene=earth&phase=60" --out <png> --size 1400x900
//
// Query parameters
//   scene     moon | earth | mars | jupiter | saturn | venus | titan | rock | ice | lava | comet | lumpy | haze | gas
//             | sheet | any catalog id (for example scene=iapetus)
//   ids       scene=sheet: comma-separated catalog ids drawn side by side (default: a mix of generated worlds)
//   phase     phase angle Sun - world - camera, degrees (default 60; 0 = full, 180 = new)
//   lon, lat  the point under the camera, degrees east and north (default 0, 8)
//   sunlat    latitude of the Sun over the world, degrees (default 0; Saturn -20)
//   dist      camera distance in radii of the world (default 3.3)
//   maps      1 | 0: use the stand-in maps (default 1 for earth, moon, mars; they are drawn on this page, they
//             are NOT the real maps). layers=color,night,clouds,spec,height picks a subset
//   delay     milliseconds before the stand-in maps "arrive" (to watch the generated surface give way to them)
//   eclipse   moonShadow (Io and Ganymede shadows on Jupiter) | inShadow (a moon half in its planet's shadow;
//             moon=europa|moon|io..., depth=-1..1 moves it in or out) | earthMoon (the Moon's shadow on Earth)
//   quality   low | medium | high (default high)
//   exposure  a number, or auto (default: the square of the distance from the Sun, as the app does)
//   rings     0 hides the stand-in ring drawn around a ringed planet
//   atmo      1: use the optional atmosphere hook (the material lights its ground with the atmosphere model of
//             src/scene/scenic/atmosphere.js and draws the air in front of itself; the limb's glow is the plugin's job
//             and is not drawn on this page)
//   bench     1: time 120 frames and print the result on the page
//   hud       0 hides the caption
import * as THREE from 'three';
import { createHarness } from './harness.js';
import { bodySphere } from '../src/scene/scenic/geometry.js';
import { createBodyMaterial, updateBodyMaterial } from '../src/scene/scenic/bodyMaterial.js';
import { setExposure, sharedUniforms, TONEMAP_GLSL, SUN_RADIUS_AU } from '../src/scene/scenic/lighting.js';
import { ringProfileTexture, RING_INNER_KM, RING_OUTER_KM } from '../src/scene/scenic/ringProfile.js';
import { buildCatalog } from '../src/data/catalog.js';
import { surfaceOf, surfaceProvenance } from '../src/data/surfaces.js';
import { bodyRadiiKm } from '../src/astro/rotation.js';
import { atmosphereUniforms } from '../src/scene/scenic/atmosphere.js';
import { ATMO_UNIFORMS_GLSL, ATMO_CORE_GLSL, ATMO_SURFACE_GLSL } from '../src/scene/scenic/glsl/atmoChunks.js';

const Q = new URLSearchParams(location.search);
const num = (k, d) => (Q.has(k) && Q.get(k) !== '' && !Number.isNaN(Number(Q.get(k))) ? Number(Q.get(k)) : d);
const DEG = Math.PI / 180;
const catalog = new Map(buildCatalog().map((b) => [b.id, b]));

// ------------------------------------------------------------------ stand-in maps (drawn here; not the real ones)

function hash3(x, y, z) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1440662683);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const f = (t) => t * t * (3 - 2 * t);
  const u = f(x - xi), v = f(y - yi), w = f(z - zi);
  const l = (a, b, t) => a + (b - a) * t;
  return l(l(l(hash3(xi, yi, zi), hash3(xi + 1, yi, zi), u), l(hash3(xi, yi + 1, zi), hash3(xi + 1, yi + 1, zi), u), v),
    l(l(hash3(xi, yi, zi + 1), hash3(xi + 1, yi, zi + 1), u), l(hash3(xi, yi + 1, zi + 1), hash3(xi + 1, yi + 1, zi + 1), u), v), w);
}
function fbm(x, y, z, oct = 4) {
  let s = 0, a = 0.5, n = 0;
  for (let i = 0; i < oct; i++) { s += a * vnoise(x, y, z); n += a; x = x * 2.03 + 17.1; y = y * 2.03 + 5.7; z = z * 2.03 + 9.3; a *= 0.5; }
  return s / n;
}
const dirOf = (lon, lat) => [Math.cos(lat * DEG) * Math.cos(lon * DEG), Math.cos(lat * DEG) * Math.sin(lon * DEG), Math.sin(lat * DEG)];
/** Angle in degrees between two points given as (east longitude, latitude). */
function sep(lon1, lat1, lon2, lat2) {
  const a = dirOf(lon1, lat1), b = dirOf(lon2, lat2);
  return Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) / DEG;
}
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const srgb8 = (lin) => Math.round(255 * (lin <= 0.0031308 ? 12.92 * lin : 1.055 * Math.pow(lin, 1 / 2.4) - 0.055));

/**
 * A map as the map manager would deliver it: equirectangular, longitude 0 at the centre, east to the right, and
 * v = 0 at the SOUTH edge (so row 0 of the data is the southernmost).
 * @param {(lon:number, lat:number, i:number, j:number) => number[]} fn  [r, g, b] in bytes for the texel centre
 */
function makeMap(w, h, fn, srgb) {
  const data = new Uint8Array(w * h * 4);
  for (let j = 0; j < h; j++) {
    const lat = -90 + ((j + 0.5) / h) * 180;
    for (let i = 0; i < w; i++) {
      const c = fn(-180 + ((i + 0.5) / w) * 360, lat, i, j);
      const k = 4 * (j * w + i);
      data[k] = c[0]; data[k + 1] = c[1]; data[k + 2] = c[2]; data[k + 3] = 255;
    }
  }
  return wrapMap(data, w, h, srgb);
}
function wrapMap(data, w, h, srgb) {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true;
  return t;
}

// Very rough outlines, enough to tell land from sea and to recognise the globe. [east longitude, latitude] pairs.
const LAND = [
  [[-17, 15], [-16, 24], [-6, 35], [10, 37], [22, 32], [32, 31], [35, 24], [43, 12], [51, 12], [42, -2], [40, -15], [35, -24], [27, -34], [18, -34], [12, -17], [9, -1], [9, 4], [-8, 5], [-15, 10]],
  [[-9, 37], [-9, 43], [-1, 44], [-4, 48], [2, 51], [8, 54], [8, 57], [5, 59], [6, 62], [14, 68], [26, 71], [40, 67], [60, 69], [70, 73], [90, 76], [105, 77], [113, 74], [140, 73], [160, 70], [178, 68], [178, 65], [163, 60], [156, 51], [141, 53], [135, 43], [129, 40], [127, 35], [122, 31], [120, 24], [110, 21], [108, 12], [104, 9], [100, 13], [98, 9], [98, 16], [94, 17], [91, 22], [87, 21], [80, 15], [78, 8], [73, 17], [72, 21], [67, 24], [57, 25], [52, 28], [48, 30], [51, 24], [57, 20], [52, 17], [45, 13], [43, 13], [39, 21], [35, 28], [36, 36], [27, 37], [26, 40], [23, 38], [20, 40], [16, 38], [12, 44], [8, 44], [3, 43], [0, 39], [-5, 36]],
  [[-168, 66], [-156, 71], [-130, 70], [-110, 68], [-95, 72], [-82, 73], [-78, 63], [-65, 60], [-56, 52], [-66, 45], [-70, 42], [-76, 35], [-81, 31], [-80, 25], [-84, 30], [-90, 30], [-97, 27], [-97, 21], [-91, 19], [-87, 21], [-88, 16], [-83, 10], [-78, 8], [-82, 8], [-87, 13], [-95, 16], [-105, 20], [-110, 23], [-113, 31], [-117, 33], [-122, 37], [-124, 43], [-124, 48], [-131, 55], [-140, 60], [-152, 60], [-158, 57], [-165, 61]],
  [[-78, 8], [-72, 12], [-62, 10], [-52, 5], [-50, 0], [-35, -6], [-39, -14], [-41, -22], [-48, -28], [-57, -38], [-65, -42], [-69, -52], [-74, -52], [-73, -38], [-70, -20], [-76, -14], [-81, -5], [-80, 0]],
  [[114, -22], [122, -17], [130, -12], [136, -12], [142, -11], [146, -19], [153, -26], [150, -37], [144, -38], [137, -34], [131, -32], [124, -33], [115, -34]],
  [[44, -13], [50, -15], [47, -25], [44, -22]], [[-5, 50], [1, 51], [-2, 58], [-6, 56]], [[109, 1], [117, 6], [118, -3], [111, -3]],
  [[131, -1], [141, -3], [150, -10], [138, -8]], [[130, 31], [136, 35], [141, 38], [142, 44], [140, 41], [135, 34]],
];
const ICE = [[[-52, 60], [-42, 60], [-22, 70], [-20, 80], [-35, 83], [-60, 82], [-72, 78], [-55, 70]]];
function inPoly(poly, x, y) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** 0 sea, 1 land, 2 ice. */
function earthKind(lon, lat) {
  if (lat < -70 + 4 * Math.sin(3 * lon * DEG) || ICE.some((p) => inPoly(p, lon, lat))) return 2;
  if (lat > 84) return 2;
  return LAND.some((p) => inPoly(p, lon, lat)) ? 1 : 0;
}
const CITIES = [[-74, 40.7, 3], [-87.6, 41.8, 2], [-118, 34, 2.5], [-99, 19.4, 2.5], [-46.6, -23.5, 2.5], [-58.4, -34.6, 2], [0, 51.5, 2.5], [2.3, 48.9, 2.5], [13, 52.5, 2], [37.6, 55.7, 2.5],
  [31, 30, 2.5], [28, -26, 2], [3.4, 6.5, 2], [77, 28.6, 3.5], [72.8, 19, 3], [116, 40, 3], [121, 31, 3.5], [114, 22.5, 3], [139.7, 35.7, 3.5], [127, 37.5, 2.5], [106.8, -6.2, 2.5], [151, -34, 1.5],
  [145, -37.8, 1.5], [55, 25, 1.5], [29, 41, 2], [12.5, 42, 1.5], [-3.7, 40.4, 1.5], [100.5, 13.7, 2], [67, 25, 2], [90.4, 23.8, 2.5], [-122, 37.8, 1.5], [-80, 26, 1.5], [-95, 30, 1.5], [-79.4, 43.7, 1.5],
  [-43, -23, 2], [-77, -12, 1.2], [-74, 4.7, 1.2], [36.8, -1.3, 1], [18.4, -34, 1], [51.4, 35.7, 2], [44.4, 33.3, 1.2], [69.2, 41.3, 1], [104, 30.6, 2], [103.8, 1.35, 1.5], [121, 14.6, 1.5], [80, 13, 2], [88.4, 22.6, 2.5],
  [9, 45.5, 2], [19, 47.5, 1.2], [21, 52, 1.2], [30.5, 50.4, 1.2], [-84, 34, 1.5], [-77, 39, 2], [-71, 42.3, 1.5], [-112, 33.4, 1], [-123, 49, 1], [113, 34.7, 2], [108.9, 34.3, 1.5], [126.6, 45.7, 1], [135.5, 34.7, 2.5]];

function earthMaps() {
  const W = 2048, H = 1024;
  const kind = new Uint8Array(W * H);
  const color = makeMap(W, H, (lon, lat, i, j) => {
    const k = earthKind(lon, lat);
    kind[j * W + i] = k;
    const d = dirOf(lon, lat);
    const n = fbm(d[0] * 9 + 3, d[1] * 9 + 7, d[2] * 9 + 1, 4);
    if (k === 2) return [srgb8(0.78), srgb8(0.8), srgb8(0.83)];
    if (k === 0) { const s = 0.9 + 0.3 * n; return [srgb8(0.012 * s), srgb8(0.035 * s), srgb8(0.09 * s)]; }
    // land: forest near the equator and in the temperate belts, desert in the subtropics, tundra in the far north
    const a = Math.abs(lat);
    const desert = smooth(12, 22, a) * (1 - smooth(30, 40, a)) * smooth(0.35, 0.6, n + 0.15);
    const cold = smooth(55, 68, a);
    let c = [0.045 + 0.03 * n, 0.09 + 0.05 * n, 0.03 + 0.02 * n];
    c = c.map((v, q) => v + ([0.32, 0.25, 0.14][q] - v) * desert);
    c = c.map((v, q) => v + ([0.16, 0.15, 0.12][q] - v) * cold);
    return c.map(srgb8);
  }, true);
  const spec = makeMap(W, H, (lon, lat, i, j) => { const v = kind[j * W + i] === 0 ? 255 : 0; return [v, v, v]; }, false);
  // city lights: clusters around a list of real cities, on land only
  const acc = new Float32Array(W * H);
  let seed = 12345;
  const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 4294967296; };
  const gauss = () => (rnd() + rnd() + rnd() + rnd() - 2) * 1.2;
  for (const [clon, clat, wgt] of CITIES) {
    const count = Math.round(wgt * 260);
    for (let q = 0; q < count; q++) {
      const far = rnd() < 0.5 ? 0.6 : 3.2;
      const lat = clat + gauss() * far, lon = clon + (gauss() * far) / Math.max(0.3, Math.cos(clat * DEG));
      const i = Math.floor(((((lon + 180) % 360) + 360) % 360 / 360) * W), j = Math.floor(((lat + 90) / 180) * H);
      if (j < 0 || j >= H || kind[j * W + i] !== 1) continue;
      acc[j * W + i] += far < 1 ? 0.55 : 0.22;
    }
  }
  const night = makeMap(W, H, (lon, lat, i, j) => { const v = Math.min(1, acc[j * W + i]); return [srgb8(v), srgb8(v * 0.72), srgb8(v * 0.38)]; }, true);
  // clouds: a warped noise with more cover along the equator and in the storm tracks, less in the subtropics
  const clouds = makeMap(1024, 512, (lon, lat) => {
    const d = dirOf(lon, lat);
    const wx = fbm(d[0] * 2.1 + 11, d[1] * 2.1 + 5, d[2] * 2.1 + 2, 3) - 0.5, wy = fbm(d[0] * 2.1 + 31, d[1] * 2.1 + 17, d[2] * 2.1 + 23, 3) - 0.5;
    const n = fbm(d[0] * 3.2 + 2.4 * wx, d[1] * 3.2 + 2.4 * wy, d[2] * 5.5 + 1.2 * wx, 5);
    const a = Math.abs(lat);
    const more = 0.06 * Math.exp(-((a - 5) ** 2) / 60) + 0.09 * Math.exp(-((a - 52) ** 2) / 200) - 0.07 * Math.exp(-((a - 24) ** 2) / 90);
    const v = Math.round(255 * smooth(0.47, 0.72, n + more));
    return [v, v, v];
  }, false);
  return { color, spec, night, clouds };
}

/** Craters scattered over a sphere, for the stand-in height maps: [lon, lat, radius in degrees, depth km]. */
function randomCraters(count, seed0, rMin, rMax, latLimit = 80) {
  let seed = seed0;
  const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 4294967296; };
  const out = [];
  for (let i = 0; i < count; i++) {
    const lat = Math.asin((2 * rnd() - 1) * Math.sin(latLimit * DEG)) / DEG, lon = -180 + 360 * rnd();
    const r = rMin * Math.pow(rMax / rMin, Math.pow(rnd(), 2.2));
    out.push([lon, lat, r, rnd()]);
  }
  return out;
}
/** Add craters to a height field (km): bowl, raised rim, short outer slope. kmPerDeg sets depth from radius. */
function stampCraters(hgt, W, H, craters, kmPerDeg, maxDepth) {
  for (const [clon, clat, r, u] of craters) {
    const depth = Math.min(maxDepth, 0.4 * r * kmPerDeg * 0.5) * (0.6 + 0.4 * u), rim = 0.22 * depth;
    const reach = 1.7 * r, jr = Math.ceil((reach / 180) * H), ir = Math.ceil((reach / 360) * W / Math.max(0.15, Math.cos(clat * DEG)));
    const jc = Math.floor(((clat + 90) / 180) * H), ic = Math.floor(((clon + 180) / 360) * W);
    for (let j = Math.max(0, jc - jr); j <= Math.min(H - 1, jc + jr); j++) {
      const lat = -90 + ((j + 0.5) / H) * 180;
      for (let di = -ir; di <= ir; di++) {
        const i = (((ic + di) % W) + W) % W;
        const t = sep(-180 + ((i + 0.5) / W) * 360, lat, clon, clat) / r;
        if (t >= 1.7) continue;
        hgt[j * W + i] += t < 1 ? -depth + (depth + rim) * t * t : rim * Math.exp(-(t - 1) * 4) * (1 - smooth(1.3, 1.7, t));
      }
    }
  }
}
function heightTexture(hgt, W, H, loKm, hiKm) {
  const data = new Uint8Array(W * H * 4);
  for (let k = 0; k < W * H; k++) {
    const v = Math.round(255 * Math.max(0, Math.min(1, (hgt[k] - loKm) / (hiKm - loKm))));   // 8 bits, like the packed maps
    data[4 * k] = data[4 * k + 1] = data[4 * k + 2] = v; data[4 * k + 3] = 255;
  }
  return wrapMap(data, W, H, false);
}

// Moon: the near-side maria and a few rayed craters at their real places, the rest random.
const MARIA = [[-16, 33, 19], [17, 28, 11], [31, 8, 13], [59, 17, 8.5], [51, -8, 10], [34, -15, 6.5], [-17, -21, 12], [-39, -24, 7.5], [-57, 18, 22], [-45, 40, 9], [0, 56, 7], [-25, 57, 7], [25, 56, 7], [87, -3, 6], [-95, -20, 5]];
const RAYED = [[-11.4, -43.3, 1.4, 4.7], [-20.1, 9.6, 1.55, 3.8], [-38, 8.1, 0.55, 2.6], [-47.5, 23.7, 0.66, 3], [-4, -84, 1.1, 3], [102, 4, 1, 3], [-70, -30, 1.2, 3]];
function moonMaps() {
  const W = 2048, H = 1024;
  const hgt = new Float32Array(W * H), mare = new Float32Array(W * H);
  for (let j = 0; j < H; j++) {
    const lat = -90 + ((j + 0.5) / H) * 180;
    for (let i = 0; i < W; i++) {
      const lon = -180 + ((i + 0.5) / W) * 360, d = dirOf(lon, lat);
      const wob = 3 * (fbm(d[0] * 5 + 2, d[1] * 5 + 9, d[2] * 5 + 4, 3) - 0.5);
      let m = 0;
      for (const [mlon, mlat, r] of MARIA) m = Math.max(m, 1 - smooth(r * 0.82, r * 1.05, sep(lon, lat, mlon, mlat) + wob * 2));
      mare[j * W + i] = m;
      // highlands stand a couple of kilometres above the mare plains, and are rough
      hgt[j * W + i] = (1 - m) * (1.4 + 2.2 * (fbm(d[0] * 3 + 1, d[1] * 3 + 5, d[2] * 3 + 8, 4) - 0.5)) - m * 1.8;
    }
  }
  const craters = randomCraters(900, 4242, 0.35, 5.5, 88);
  const fresh = RAYED.map(([lon, lat, r]) => [lon, lat, r, 1]);
  // fewer craters on the young mare plains
  const keep = craters.filter(([lon, lat, r]) => {
    const i = Math.floor(((lon + 180) / 360) * W), j = Math.floor(((lat + 90) / 180) * H);
    return mare[j * W + i] < 0.5 || r < 0.9 && hash3(i, j, 7) < 0.35;
  });
  stampCraters(hgt, W, H, keep, 30.3, 4.5);
  stampCraters(hgt, W, H, fresh, 30.3, 4.7);
  const height = heightTexture(hgt, W, H, -8, 8);
  const color = makeMap(W, H, (lon, lat, i, j) => {
    const d = dirOf(lon, lat), m = mare[j * W + i];
    const n = fbm(d[0] * 14 + 3, d[1] * 14 + 1, d[2] * 14 + 6, 4);
    let a = (0.135 + 0.05 * (n - 0.5)) * (1 - m) + (0.058 + 0.02 * (n - 0.5)) * m;
    for (const [rlon, rlat, r] of RAYED) {
      const t = sep(lon, lat, rlon, rlat) / r;
      if (t < 14) {
        // bright floor and rim, then streaks of ray thrown outward
        const ang = Math.atan2(lat - rlat, (lon - rlon) * Math.cos(rlat * DEG));
        const streak = Math.pow(Math.max(0, Math.sin(ang * 6.5 + rlon) * Math.sin(ang * 3.5 + 1.3)), 2);
        a += 0.07 * (1 - smooth(0.8, 1.8, t)) + 0.05 * streak * (1 - smooth(1.5, 14, t)) * smooth(1, 1.6, t);
      }
    }
    return [srgb8(a * 1.03 / 1.25), srgb8(a / 1.25), srgb8(a * 0.95 / 1.25)];   // the material multiplies maps by 1.25
  }, true);
  return { color, height, info: { height: { heightMinKm: -8, heightMaxKm: 8 } } };
}

// Mars: the great volcanoes, the canyon and the big basins at their real places; the albedo markings are rough.
function marsMaps() {
  const W = 2048, H = 1024;
  const hgt = new Float32Array(W * H);
  const E = (lon) => (lon > 180 ? lon - 360 : lon);   // east longitude 0..360 -> -180..180
  const shields = [[E(226.2), 18.65, 5.2, 21.2, 0.7, 2.8], [E(239), -9, 3.6, 17.8, 0.9, 1], [E(247), 1, 3.2, 14, 0.5, 2.5], [E(256), 11, 3.4, 18.2, 0.5, 2], [147.2, 25, 3.4, 13.9, 0.2, 0.8]];
  for (let j = 0; j < H; j++) {
    const lat = -90 + ((j + 0.5) / H) * 180;
    for (let i = 0; i < W; i++) {
      const lon = -180 + ((i + 0.5) / W) * 360, d = dirOf(lon, lat);
      const n = fbm(d[0] * 4 + 5, d[1] * 4 + 2, d[2] * 4 + 9, 4) - 0.5;
      // northern lowlands, southern highlands
      let h = 1.6 - 5.2 * smooth(-5 + 30 * n, 35 + 30 * n, lat) + 1.6 * n;
      h += 7.5 * Math.exp(-((sep(lon, lat, E(253), -2) / 24) ** 2));                        // Tharsis bulge
      h += 2.5 * Math.exp(-((sep(lon, lat, 147, 22) / 14) ** 2));                           // Elysium rise
      const hel = sep(lon, lat, 70, -42) / 16;
      h += -8.2 * (1 - smooth(0.55, 1.0, hel)) + 1.6 * Math.exp(-(((hel - 1.12) / 0.16) ** 2));   // Hellas
      const arg = sep(lon, lat, E(318), -50) / 8;
      h += -4.2 * (1 - smooth(0.5, 1.0, arg)) + 1.0 * Math.exp(-(((arg - 1.1) / 0.18) ** 2));     // Argyre
      // Valles Marineris: a canyon 7 km deep running east from the Tharsis rise
      const el = ((lon + 360) % 360);
      if (el > 266 && el < 325) {
        const across = Math.abs(lat - (-7 - 0.09 * (el - 290) + 1.2 * Math.sin(el * 0.35)));
        h -= 7 * (1 - smooth(0.7, 1.9, across)) * smooth(266, 272, el) * (1 - smooth(316, 325, el));
      }
      hgt[j * W + i] = h;
    }
  }
  // shield volcanoes: [lon, lat, radius deg, summit height above datum, caldera radius deg, caldera depth km]
  for (const [slon, slat, r, top, cr, cd] of shields) {
    const jr = Math.ceil(((r * 1.2) / 180) * H), ir = Math.ceil(((r * 1.2) / 360) * W / Math.cos(slat * DEG));
    const jc = Math.floor(((slat + 90) / 180) * H), ic = Math.floor(((slon + 180) / 360) * W);
    for (let j = jc - jr; j <= jc + jr; j++) {
      const lat = -90 + ((j + 0.5) / H) * 180;
      for (let di = -ir; di <= ir; di++) {
        const i = (((ic + di) % W) + W) % W, t = sep(-180 + ((i + 0.5) / W) * 360, lat, slon, slat) / r;
        if (t >= 1.1) continue;
        const base = hgt[j * W + i];
        // gentle flanks, then a scarp several kilometres high at the edge
        const cone = (top - base) * (0.22 + 0.78 * Math.pow(Math.max(0, 1 - t), 0.85)) * (1 - smooth(0.93, 1.03, t));
        hgt[j * W + i] = base + Math.max(0, cone) - cd * (1 - smooth(cr / r * 0.8, cr / r, t));
      }
    }
  }
  stampCraters(hgt, W, H, randomCraters(520, 777, 0.4, 3.2, 85).filter(([, lat]) => lat < 28), 59.2, 1.8);
  const height = heightTexture(hgt, W, H, -9, 22);
  const color = makeMap(W, H, (lon, lat, i, j) => {
    const d = dirOf(lon, lat);
    const n = fbm(d[0] * 3.3 + 8, d[1] * 3.3 + 3, d[2] * 3.3 + 5, 4), n2 = fbm(d[0] * 17 + 1, d[1] * 17 + 4, d[2] * 17 + 2, 3);
    // dark markings: Syrtis Major, Acidalia, and a broken belt across the southern tropics
    let dark = Math.max(1 - smooth(5, 9, sep(lon, lat * 0.6, 69, 8 * 0.6)), 1 - smooth(9, 15, sep(lon, lat, E(330), 47)));
    dark = Math.max(dark, smooth(0.5, 0.62, n) * (1 - smooth(18, 30, Math.abs(lat + 28))));
    const bright = [0.34, 0.185, 0.085], dk = [0.14, 0.085, 0.055];
    let c = bright.map((v, q) => (v + (dk[q] - v) * 0.85 * dark) * (0.92 + 0.16 * n2));
    const cap = Math.max(smooth(79, 82, lat + 3 * (n - 0.5)), smooth(84, 87, -lat + 3 * (n - 0.5)));
    c = c.map((v) => v + (0.6 - v) * cap);
    return c.map((v) => srgb8(v / 1.25));
  }, true);
  return { color, height, info: { height: { heightMinKm: -9, heightMaxKm: 22 } } };
}

// ------------------------------------------------------------------ the scene

const PRESET = {
  moon: { id: 'moon', maps: 'moon', phase: 90 },
  earth: { id: 'earth', maps: 'earth' },
  mars: { id: 'mars', maps: 'mars' },
  jupiter: { id: 'jupiter' }, gas: { id: 'jupiter' },
  saturn: { id: 'saturn', sunlat: -20, lat: 14 },
  venus: { id: 'venus' }, titan: { id: 'titan' }, haze: { id: 'titan' },
  rock: { id: 'mercury' }, ice: { id: 'europa' }, lava: { id: 'io' },
  comet: { id: 'churyumov-gerasimenko' }, lumpy: { id: 'hyperion' },
};
const SHEET_DEFAULT = 'mercury,callisto,europa,ganymede,io,enceladus,pluto,eris,sedna,iapetus,hyperion,vesta,halley,phobos,eros';
/** Distance from the Sun (AU) used for the sunlight and the Sun's apparent size. */
const SUN_AU = { mercury: 0.387, venus: 0.723, earth: 1, mars: 1.524, jupiter: 5.203, saturn: 9.537, uranus: 19.19, neptune: 30.07, pluto: 39.5 };
function sunDistance(body) {
  let b = body;
  while (b && b.parent && b.parent !== 'sun') b = catalog.get(b.parent);
  return SUN_AU[b?.id] ?? b?.ephem?.elements?.a ?? 1;
}
function radiiKmOf(body) {
  const tri = body.semiAxesKm ?? bodyRadiiKm(body.id);
  return tri && tri[0] > 0 ? tri : [body.radiusKm, body.radiusKm, body.radiusKm];
}

const sceneName = Q.get('scene') ?? 'earth';
const eclipse = Q.get('eclipse');
const preset = PRESET[sceneName] ?? {};
const qualityName = Q.get('quality') ?? 'high';
let phase = num('phase', preset.phase ?? 60), camLon = num('lon', 0), camLat = num('lat', preset.lat ?? 8);
let sunLat = num('sunlat', preset.sunlat ?? 0), dist = num('dist', 3.3);

/** Scene units per equatorial radius of the main world (the size is arbitrary: lighting works in radii). */
const UNIT = 1e-4;
const sphere = bodySphere(128, 64);
/** { body, surface, mesh, material, eqKm, radiiKm, posKm: [x, y, z] relative to the main world, maps, info } */
const worlds = [];
const h = createHarness({ distance: UNIT * dist, fov: sceneName === 'sheet' ? 16 : 50 });
let mainKm = 1;

function addWorld(id, posKm = [0, 0, 0], mapSet = null) {
  const body = catalog.get(id);
  if (!body) throw new Error(`no such body: ${id}`);
  const surface = surfaceOf(body), radiiKm = radiiKmOf(body);
  // atmo=1: the material lights its ground with the atmosphere model and draws the air in front of itself
  const atmoU = Q.get('atmo') === '1' ? atmosphereUniforms(id, radiiKm[0]) : null;
  const material = createBodyMaterial(body, surface, radiiKm.map((r) => r / radiiKm[0]),
    atmoU ? { atmosphere: { uniforms: atmoU, glsl: ATMO_UNIFORMS_GLSL + ATMO_CORE_GLSL + ATMO_SURFACE_GLSL } } : {});
  const mesh = new THREE.Mesh(sphere, material);
  mesh.frustumCulled = false;
  h.scene.add(mesh);
  const w = { body, surface, mesh, material, eqKm: radiiKm[0], radiiKm, posKm, maps: {}, info: {}, pending: mapSet, mapSet };
  worlds.push(w);
  return w;
}

const MAP_MAKERS = { earth: earthMaps, moon: moonMaps, mars: marsMaps };
function deliverMaps(w) {
  if (!w.pending || !MAP_MAKERS[w.pending]) return;
  const made = MAP_MAKERS[w.pending]();
  const want = Q.get('layers')?.split(',');
  for (const [layer, tex] of Object.entries(made)) if (layer !== 'info' && (!want || want.includes(layer))) w.maps[layer] = tex;
  w.info = made.info ?? {};
  w.pending = null;
}

// Sun direction: at the asked phase angle from the camera, at the asked latitude
function sunDirection() {
  const cl = camLat * DEG, sl = sunLat * DEG;
  const c = (Math.cos(phase * DEG) - Math.sin(cl) * Math.sin(sl)) / (Math.cos(cl) * Math.cos(sl));
  const dl = Math.acos(Math.max(-1, Math.min(1, c))) / DEG;
  return dirOf(camLon + dl, sunLat);
}

let sunAu = 1;
const useMaps = Q.get('maps') !== '0';
if (sceneName === 'sheet') {
  const ids = (Q.get('ids') ?? SHEET_DEFAULT).split(',').filter((id) => catalog.has(id));
  const cols = Math.ceil(Math.sqrt(ids.length * 1.6)), rows = Math.ceil(ids.length / cols);
  // side by side in the plane facing the camera; each world is drawn the same size, in its own units
  const cam = dirOf(camLon, camLat), right = [-Math.sin(camLon * DEG), Math.cos(camLon * DEG), 0];
  const up = [cam[1] * right[2] - cam[2] * right[1], cam[2] * right[0] - cam[0] * right[2], cam[0] * right[1] - cam[1] * right[0]];
  ids.forEach((id, k) => {
    const cx = ((k % cols) - (cols - 1) / 2) * 2.5, cy = ((rows - 1) / 2 - Math.floor(k / cols)) * 2.5;
    const w = addWorld(id);
    w.sheetPos = [0, 1, 2].map((q) => right[q] * cx + up[q] * cy);
  });
  dist = num('dist', Math.max(cols * 2.5 * (h.height / h.width), rows * 2.5) / (2 * Math.tan(8 * DEG)) * 1.05);
  sunAu = num('sunau', 1);
} else if (eclipse === 'moonShadow') {
  // Io and Ganymede between Jupiter and the Sun, their shadows on the cloud tops (Cassini, Hubble)
  phase = num('phase', 25); camLat = num('lat', 3); sunLat = num('sunlat', 2);
  const jup = addWorld('jupiter');
  mainKm = jup.eqKm;
  const L = sunDirection();
  const place = (id, orbitKm, lonOff, latOff) => {
    // on the line from the chosen cloud-top point toward the Sun, at the moon's orbital distance
    const spot = dirOf(camLon + lonOff, latOff).map((v) => v * mainKm);
    const b = 2 * (spot[0] * L[0] + spot[1] * L[1] + spot[2] * L[2]), c = mainKm * mainKm - orbitKm * orbitKm;
    const t = (-b + Math.sqrt(b * b - 4 * c)) / 2;
    addWorld(id, spot.map((v, q) => v + L[q] * t));
  };
  place('io', 421700, num('iolon', 2), num('iolat', 12));
  place('ganymede', 1070400, num('ganlon', -22), num('ganlat', -24));
  sunAu = 5.203;
} else if (eclipse === 'inShadow') {
  // a moon half inside its planet's shadow: the planet sits up-Sun, offset so the shadow's edge crosses the moon
  const moonId = Q.get('moon') ?? 'europa';
  phase = num('phase', 12);
  const moon = addWorld(moonId, [0, 0, 0], useMaps && moonId === 'moon' ? 'moon' : null);
  mainKm = moon.eqKm;
  const planet = catalog.get(moon.body.parent);
  const orbitKm = (moon.body.ephem.elements?.a ?? 0.00257) * 149597870.7;
  const L = sunDirection();
  const side = [-L[1], L[0], 0].map((v) => v / Math.hypot(L[0], L[1]));
  const off = radiiKmOf(planet)[0] + num('depth', 0) * moon.eqKm;
  addWorld(planet.id, [0, 1, 2].map((q) => L[q] * orbitKm + side[q] * off)).mesh.visible = false;   // far out of view
  sunAu = sunDistance(planet);
} else if (eclipse === 'earthMoon') {
  // the Moon's shadow on Earth, seen from near the Sun's direction (DSCOVR / EPIC, 9 March 2016)
  phase = num('phase', 9); camLat = num('lat', 12); sunLat = num('sunlat', 6);
  const earth = addWorld('earth', [0, 0, 0], useMaps ? 'earth' : null);
  mainKm = earth.eqKm;
  const L = sunDirection();
  const spot = dirOf(camLon + num('spotlon', 14), num('spotlat', 16)).map((v) => v * mainKm);
  const moonDist = num('moonkm', 372000);
  addWorld('moon', spot.map((v, q) => v + L[q] * moonDist));   // far out of view: no maps needed
  sunAu = 1;
} else {
  const id = preset.id ?? sceneName;
  const w = addWorld(catalog.has(id) ? id : 'earth', [0, 0, 0], useMaps ? preset.maps ?? null : null);
  mainKm = w.eqKm;
  sunAu = num('sunau', sunDistance(w.body));
}

const delay = num('delay', 0);
if (delay > 0) setTimeout(() => worlds.forEach(deliverMaps), delay); else worlds.forEach(deliverMaps);

// ---- a stand-in ring (the real one is src/scene/scenic/rings.js): just enough to compare with photographs
const ringed = worlds.find((w) => Array.isArray(w.body.rings) && w.body.rings.length);
let ringMat = null;
if (ringed && Q.get('rings') !== '0') {
  const scale = UNIT / mainKm;
  const geo = new THREE.RingGeometry(RING_INNER_KM * scale, RING_OUTER_KM * scale, 1024, 2);
  ringMat = new THREE.ShaderMaterial({
    uniforms: { ...sharedUniforms(), uTex: { value: ringProfileTexture() }, uRange: { value: new THREE.Vector2(RING_INNER_KM * scale, RING_OUTER_KM * scale) },
      uSun: { value: new THREE.Vector3(1, 0, 0) }, uCam: { value: new THREE.Vector3() }, uIrr: { value: 1 }, uPlanet: { value: new THREE.Vector2(ringed.eqKm * scale, ringed.radiiKm[2] / ringed.eqKm) } },
    vertexShader: `#include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vPos;
      void main() { vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `#include <common>
      #include <logdepthbuf_pars_fragment>
      ${TONEMAP_GLSL}
      uniform sampler2D uTex; uniform vec2 uRange; uniform vec3 uSun; uniform vec3 uCam; uniform float uIrr; uniform vec2 uPlanet; varying vec3 vPos;
      void main() {
        #include <logdepthbuf_fragment>
        vec4 t = texture2D(uTex, vec2((length(vPos.xy) - uRange.x) / (uRange.y - uRange.x), 0.5));
        // the planet's shadow: squash z so the planet is a sphere, then a ray-sphere test toward the Sun
        vec3 p = vec3(vPos.xy, 0.0) / uPlanet.x, l = normalize(vec3(uSun.xy, uSun.z / uPlanet.y));
        float b = dot(p, l), disc = b * b - dot(p, p) + 1.0;
        float lit = (disc > 0.0 && b < 0.0) ? 0.0 : 1.0;
        // seen from the unlit side, only light that leaks through shows
        float sameSide = step(0.0, uSun.z * uCam.z);
        float bright = mix(0.25 * (1.0 - t.a), 1.0, sameSide) * (0.35 + 0.65 * abs(uSun.z));
        gl_FragColor = vec4(scenicTonemap(t.rgb * bright * lit * uIrr), t.a);
        #include <colorspace_fragment>
      }`,
    transparent: true, side: THREE.DoubleSide, depthWrite: false,
  });
  const ring = new THREE.Mesh(geo, ringMat);
  ring.frustumCulled = false; ring.renderOrder = 2;
  h.scene.add(ring);
}

// ---- camera
const camDir = dirOf(camLon, camLat);
h.camera.position.set(camDir[0], camDir[1], camDir[2]).multiplyScalar(UNIT * dist);
h.camera.lookAt(0, 0, 0);
h.controls.target.set(0, 0, 0);
h.controls.update();

const sunDir = sunDirection();
const exposure = Q.get('exposure') && Q.get('exposure') !== 'auto' ? Number(Q.get('exposure')) : Math.min(Math.max(sunAu * sunAu, 0.02), 6000);
const hud = document.getElementById('hud');

h.onFrame(() => {
  setExposure(exposure);
  const cam = h.camera.position;
  for (const w of worlds) {
    // in a sheet every world is its own unit; otherwise all share the main world's scale
    const scale = sceneName === 'sheet' ? UNIT / w.eqKm : UNIT / mainKm;
    const pos = w.sheetPos ? w.sheetPos.map((v) => v * UNIT) : w.posKm.map((v) => v * scale);
    const a = w.eqKm * scale;
    w.mesh.position.set(pos[0], pos[1], pos[2]);
    w.mesh.scale.set(w.radiiKm[0] * scale, w.radiiKm[1] * scale, w.radiiKm[2] * scale);
    const camObj = [(cam.x - pos[0]) / a, (cam.y - pos[1]) / a, (cam.z - pos[2]) / a];
    const occluders = [];
    if (!w.sheetPos) {
      for (const o of worlds) {
        if (o === w) continue;
        const c = [0, 1, 2].map((q) => (o.posKm[q] - w.posKm[q]) / w.eqKm);
        if (c[0] * sunDir[0] + c[1] * sunDir[1] + c[2] * sunDir[2] <= 0) continue;
        occluders.push({ id: o.body.id, center: c, radius: o.eqKm / w.eqKm, polarRadius: o.radiiKm[2] / w.eqKm });
      }
    }
    w.px = (1 / Math.hypot(...camObj)) * h.pxPerRad;
    updateBodyMaterial(w.material, {
      body: w.body, surface: w.surface, jd: 2451545,
      sunDirObj: sunDir, sunIrr: 1 / (sunAu * sunAu), sunAngRadius: Math.asin(Math.min(1, SUN_RADIUS_AU / sunAu)),
      camPosObj: camObj, colorMap: w.maps.color ?? null,
      getMap: (layer) => w.maps[layer] ?? null, mapInfo: (layer) => w.info[layer] ?? null,
      occluders, level: 0, px: w.px, quality: { name: qualityName },
    });
  }
  if (ringMat) { ringMat.uniforms.uSun.value.fromArray(sunDir); ringMat.uniforms.uCam.value.copy(cam); ringMat.uniforms.uIrr.value = 1 / (sunAu * sunAu); }
});

if (Q.get('hud') !== '0') {
  const main = worlds[0];
  const want = Q.get('layers')?.split(',');
  const has = (layer) => !!main.mapSet && (!want || want.includes(layer));
  const prov = surfaceProvenance(main.body, { hasColorMap: has('color'), hasClouds: main.mapSet === 'earth' && has('clouds') });
  hud.textContent = `${eclipse ? `eclipse ${eclipse}` : sceneName}: ${worlds.map((w) => w.body.name).join(', ')} | phase ${phase}\u00b0 | quality ${qualityName} | Sun at ${Number(sunAu.toFixed(2))} AU`
    + `${main.mapSet ? ' | STAND-IN maps drawn by this page' : ''}\n${prov.illustrative ? `illustrative: ${prov.reasons.join(' ')}` : 'not illustrative'}`;
}

// ---- timing: draw frames back to back, forcing each to finish, and report the average
if (Q.get('bench') === '1') {
  setTimeout(() => {
    const gl = h.renderer.getContext(), px = new Uint8Array(4), frames = 120;
    const run = () => { h.renderer.render(h.scene, h.camera); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
    for (let i = 0; i < 10; i++) run();
    const t0 = performance.now();
    for (let i = 0; i < frames; i++) run();
    const ms = (performance.now() - t0) / frames;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    hud.textContent += `\nbench: ${ms.toFixed(2)} ms per frame (${(1000 / ms).toFixed(0)} fps) at ${h.width}x${h.height}, `
      + `${dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'unknown GPU'}`;
    window.__bench = ms;
  }, 600);
}

window.__surface = { worlds, h, sunDir };
h.ready();
