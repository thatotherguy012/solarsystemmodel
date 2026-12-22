// Development page for Saturn's rings (see rings.html for the query parameters). It builds the same per-frame
// records the scenic module hands to a plugin (fc, ctx with one ITEM for Saturn) and calls the real plugin, so what
// is seen here is what the app will draw. The globe is a simple stand-in with the rings' shadow on it, which also
// exercises RING_SHADOW_GLSL.
import * as THREE from 'three';
import { createHarness } from './harness.js';
import { AU_KM } from '../src/astro/constants.js';
import { bodySphere } from '../src/scene/scenic/geometry.js';
import { setExposure, sharedUniforms, TONEMAP_GLSL, SUN_RADIUS_AU } from '../src/scene/scenic/lighting.js';
import { createRings, ringIOverF, RING_SYSTEMS } from '../src/scene/scenic/rings.js';
import { RING_SHADOW_GLSL, ringProfileMipTexture, ringProfileAt, RING_INNER_KM, RING_OUTER_KM } from '../src/scene/scenic/ringProfile.js';

const q = new URLSearchParams(location.search);
const num = (k, d) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : d);
const DEG = Math.PI / 180;

const sunElev = num('sunElev', 20);
const view = q.get('view') === 'unlit' ? 'unlit' : 'lit';
const camElev = num('camElev', 20);
const phaseWanted = num('phase', 25);
const dist = num('dist', 8);
const fov = num('fov', 30);
const sunDist = num('sunDist', 9.55);
const look = (q.get('look') || '0,0').split(',').map(Number);

// Saturn: equatorial and polar radii at the 1-bar level (IAU), km
const RADII_KM = [60268, 60268, 54364];
const a = RADII_KM[0] / AU_KM;

// ---- geometry in BODY axes (z = pole): the Sun, then a camera direction with the wanted phase angle
const sB = Math.sin(sunElev * DEG), cB = Math.cos(sunElev * DEG);
const sunBody = [cB, 0, sB];
const side = (sunElev >= 0 ? 1 : -1) * (view === 'lit' ? 1 : -1);
const camLat = side * Math.abs(camElev) * DEG;
// cos(phase) = sun . cam = cos B' cos B cos(az) + sin B' sin B  ->  azimuth of the camera from the Sun's
const cosAz = Math.min(1, Math.max(-1, (Math.cos(phaseWanted * DEG) - sB * Math.sin(camLat)) / (cB * Math.cos(camLat))));
const az = Math.acos(cosAz);
let camBody = [Math.cos(camLat) * Math.cos(az), Math.cos(camLat) * Math.sin(az), Math.sin(camLat)].map((v) => v * dist);
// cam=x,y,z puts the camera at an exact place instead (Saturn radii, body axes; x towards the Sun's side)
if (q.has('cam')) camBody = q.get('cam').split(',').map(Number);
const camLen = Math.hypot(...camBody);
const phase = Math.acos((sunBody[0] * camBody[0] + sunBody[1] * camBody[1] + sunBody[2] * camBody[2]) / camLen) / DEG;

// ---- the body frame in scene axes, and where Saturn sits relative to the scene origin
let frame = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
let rel = [0, 0, 0];
if (q.get('frame') === 'tilt') {
  const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.47, -0.3, 0.8));
  const e = m.elements;
  frame = { x: [e[0], e[1], e[2]], y: [e[4], e[5], e[6]], z: [e[8], e[9], e[10]] };
  rel = [0.0021, -0.0013, 0.0007];
}
const toScene = (v) => [0, 1, 2].map((k) => frame.x[k] * v[0] + frame.y[k] * v[1] + frame.z[k] * v[2]);

const h = createHarness({ distance: dist * a, fov, background: q.get('bg') ? `#${q.get('bg')}` : '#000000' });
const target = toScene([look[0] * a, look[1] * a, 0]).map((v, k) => v + rel[k]);
const camScene = toScene(camBody.map((v) => v * a));
h.camera.position.set(rel[0] + camScene[0], rel[1] + camScene[1], rel[2] + camScene[2]);
h.controls.target.set(target[0], target[1], target[2]);
h.camera.lookAt(h.controls.target);

const exposure = q.has('exposure') && q.get('exposure') !== 'auto' ? Number(q.get('exposure')) : sunDist * sunDist;
setExposure(exposure);

const group = new THREE.Group();
h.scene.add(group);

// ---- a stand-in globe: matte with limb darkening and faint belts, shadowed by the rings
const globe = new THREE.Mesh(bodySphere(128, 64), new THREE.ShaderMaterial({
  uniforms: {
    ...sharedUniforms(),
    uSunDirObj: { value: new THREE.Vector3(...sunBody) },
    uSunIrr: { value: 1 / (sunDist * sunDist) },
    uCamPosObj: { value: new THREE.Vector3() },
    uRadii: { value: new THREE.Vector3(1, RADII_KM[1] / RADII_KM[0], RADII_KM[2] / RADII_KM[0]) },
    uRingProfile: { value: ringProfileMipTexture() },
    uRingTexels: { value: ringProfileMipTexture().image.width },
    uRingRange: { value: new THREE.Vector2(RING_INNER_KM / RADII_KM[0], RING_OUTER_KM / RADII_KM[0]) },
    uSunAngRadius: { value: Math.asin(SUN_RADIUS_AU / sunDist) },
  },
  vertexShader: /* glsl */ `
    #include <common>
    #include <logdepthbuf_pars_vertex>
    varying vec3 vDir;
    void main() {
      vDir = position;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      #include <logdepthbuf_vertex>
    }`,
  fragmentShader: /* glsl */ `
    #include <common>
    #include <logdepthbuf_pars_fragment>
    ${TONEMAP_GLSL}
    ${RING_SHADOW_GLSL}
    varying vec3 vDir;
    uniform vec3 uSunDirObj, uCamPosObj, uRadii;
    uniform float uSunIrr, uSunAngRadius, uRingTexels;
    uniform sampler2D uRingProfile;
    uniform vec2 uRingRange;
    void main() {
      #include <logdepthbuf_fragment>
      vec3 d = normalize(vDir);
      vec3 p = d * uRadii;
      vec3 n = normalize(d / uRadii);
      vec3 V = normalize(uCamPosObj - p);
      float lit = clamp((dot(n, uSunDirObj) + 0.1) / 1.1, 0.0, 1.0);
      float mu = max(dot(n, V), 0.0);
      float shade = lit * mix(1.0, sqrt(mu) * pow(lit, 0.25), 0.45) * step(1e-5, lit);
      float lat = asin(clamp(d.z, -1.0, 1.0));
      float belts = 1.0 + 0.06 * sin(lat * 14.0) + 0.04 * sin(lat * 31.0 + 1.0);
      vec3 albedo = vec3(0.86, 0.70, 0.42) * belts;
      float sh = ringShadow(uRingProfile, uRingTexels, p, uSunDirObj, uRingRange, uSunAngRadius);
      gl_FragColor = vec4(scenicTonemap(albedo * shade * sh * uSunIrr), 1.0);
      #include <colorspace_fragment>
    }`,
}));
globe.frustumCulled = false;
globe.visible = q.get('planet') !== '0';
group.add(globe);

// ---- background stars, to see them through the rings
if (q.get('stars') === '1') {
  const n = 6000, pos = new Float32Array(3 * n);
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < n; i++) {
    const z = 2 * rnd() - 1, t = 2 * Math.PI * rnd(), s = Math.sqrt(1 - z * z);
    pos.set([40 * s * Math.cos(t), 40 * s * Math.sin(t), 40 * z], 3 * i);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const stars = new THREE.Points(g, new THREE.PointsMaterial({ color: '#ffffff', size: 2.5, sizeAttenuation: false }));
  stars.frustumCulled = false;
  h.scene.add(stars);
}

// ---- a made-up ring map through the full-edition code path
function fakeMaps(kind) {
  if (!kind) return { info: () => null, get: () => null };
  const innerKm = 74500, outerKm = 140220, w = 4096, hgt = 4; // a different range from the profile's, on purpose
  const data = new Uint8Array(w * hgt * 4);
  const enc = (x) => Math.round(255 * Math.pow(Math.min(1, Math.max(0, x)), 1 / 2.2));
  let seed = 99;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  let n1 = 0, n2 = 0;
  for (let i = 0; i < w; i++) {
    const r = innerKm + ((i + 0.5) / w) * (outerKm - innerKm);
    const p = ringProfileAt(r);
    // the look of the sunlit face at a 20 degree tilt, with fine made-up ringlets on top
    n1 += (rnd() - 0.5 - n1) * 0.5; n2 += (rnd() - 0.5 - n2) * 0.08;
    const fine = 1 + 1.2 * n1 + 1.5 * n2;
    let c = ringIOverF({ tau: p.tau, albedo: p.albedo, dust: p.dust, mu: 0.34, mu0: 0.34, alpha: 0.2, lit: true }).map((v) => v * 1.6 * fine);
    if (kind === 'marks') {
      c = [0.5, 0.5, 0.5];
      if (r > 117570 && r < 122050) c = [0.9, 0.08, 0.08];
      if (r > 133000 && r < 134200) c = [0.08, 0.8, 0.08];
    }
    for (let j = 0; j < hgt; j++) {
      const k = 4 * (j * w + i);
      data[k] = enc(c[0]); data[k + 1] = enc(c[1]); data[k + 2] = enc(c[2]);
      data[k + 3] = kind === 'marks' ? 255 : Math.round(255 * (1 - Math.exp(-p.tau * fine)));
    }
  }
  const tex = new THREE.DataTexture(data, w, hgt, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return { info: (id, layer) => (id === 'saturn' && layer === 'rings' ? { innerKm, outerKm, levels: [{ key: 'fake', w, h: hgt }] } : null), get: (id, layer) => (id === 'saturn' && layer === 'rings' ? tex : null) };
}
const maps = fakeMaps(q.get('map'));

// ---- the plugin, fed as the scenic module feeds it
// fine=0 switches the illustrative fine grooves off, fine=<number> sets their strength
const systems = q.has('fine') ? { saturn: { ...RING_SYSTEMS.saturn, fineStructure: num('fine', 0) } } : RING_SYSTEMS;
const rings = createRings({ maps, systems });
const sunScene = toScene(sunBody);
const item = {
  body: { id: 'saturn', name: 'Saturn', type: 'planet', color: '#e3d1a0' },
  surface: { albedo: 0.499, terminator: 0.1, limbDarken: 0.45 },
  e: { rel, camDist: dist * a, visible: true },
  radiiAu: RADII_KM.map((km) => km / AU_KM),
  px: 0, disc: true, frame, sunDir: sunScene, sunDist, mesh: globe,
};
const items = new Map([['saturn', item]]);
const basis = new THREE.Matrix4().makeBasis(new THREE.Vector3(...frame.x), new THREE.Vector3(...frame.y), new THREE.Vector3(...frame.z));
globe.quaternion.setFromRotationMatrix(basis);
globe.position.set(rel[0], rel[1], rel[2]);
globe.scale.set(item.radiiAu[0], item.radiiAu[1], item.radiiAu[2]);
const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];

h.onFrame(() => {
  const c = h.camera.position;
  const d = [c.x - rel[0], c.y - rel[1], c.z - rel[2]];
  item.e.camDist = Math.hypot(d[0], d[1], d[2]);
  item.px = (a / item.e.camDist) * h.pxPerRad;
  globe.material.uniforms.uCamPosObj.value.set(dot(frame.x, d) / a, dot(frame.y, d) / a, dot(frame.z, d) / a);
  const fc = { jd: 2461396.5, F: [0, 0, 0], camPos: c, pxPerRad: h.pxPerRad, width: h.width, height: h.height, look: 'scenic', sunlight: 'auto' };
  rings.update(fc, { items, maps, quality: { name: 'high', maxLevel: 2 }, group, sunPos: sunScene.map((v) => v * sunDist) });
});

document.getElementById('info').textContent =
  `sunElev ${sunElev}  view ${view}  camElev ${(Math.asin(camBody[2] / camLen) / DEG).toFixed(2)}  phase ${phase.toFixed(1)}${!q.has('cam') && Math.abs(phase - phaseWanted) > 0.5 ? ` (asked ${phaseWanted})` : ''}  dist ${camLen.toFixed(2)} Rs  fov ${fov}  exposure ${exposure.toFixed(1)}${q.get('map') ? `  map ${q.get('map')}` : ''}${q.get('frame') ? `  frame ${q.get('frame')}` : ''}`;
window.__rings = { rings, item, harness: h };
h.ready();
