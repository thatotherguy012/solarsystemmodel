// Development page for the Sun and the exposure of the scenic look (src/scene/scenic/sun.js, exposure.js).
// It builds the frame context and the items the scenic module would hand to the plugin, with plain lit spheres as
// stand-in worlds and a random star field, so every case is one address:
//
//   http://localhost:5173/dev/sun.html?view=planet&au=1&mode=auto
//
//   view=planet (default)  three spheres (mid grey, dark "Moon" grey, icy white) and the Sun in one frame
//        au=1                distance from the Sun, AU          sep=58   angle between the Sun and the big sphere, degrees
//        psize=7             apparent radius of the big sphere, degrees
//   view=eclipse           the Sun at the limb of a sphere; look at it with a long lens (fov=3)
//        h=0                 where the limb is, in solar radii from the Sun's centre: 1 = just clear, 0 = half
//                            hidden, -1 = just gone
//        psize=20            apparent radius of the sphere, degrees
//        ratio=0.8           instead of psize: the sphere's apparent radius as a fraction of the Sun's (an annular
//                            cover); h is then the offset of the two centres in solar radii
//   view=sun               the Sun as the subject
//        rs=5                camera distance in solar radii     dir=x,y,z  from which side
//   view=tones             seven spheres lit face-on, albedo 0.06 (sea) 0.12 (the Moon) 0.3 0.6 0.8 (cloud) 1.0 1.4 (fresh
//                          ice), the Sun behind the camera: for judging the tone curve
//   curve=alt              draw everything on this page with the alternative tone curve below instead of the one in
//                          lighting.js (a comparison for the review of the curve; nothing in the app uses it)
//   mode=auto|true         exposure mode ("true sunlight")
//   fov=50                 field of view, degrees               exp=<number>  force the exposure instead of metering
//   map=1                  give the Sun a (made-up) map, to try the textured path        q=low   low quality
//   stars=0                no star field                        hud=0   no read-out
//   jd=2461396.5           date (the Sun turns)                 adapt=1 start from exposure 1 and adapt (to watch it settle)
//
// Screenshot:  node scripts/dev/screenshot.mjs --raw --gpu --target http://localhost:5173/dev/sun.html --query "au=1" --out x.png
import * as THREE from 'three';
import { createHarness } from './harness.js';
import { createSun } from '../src/scene/scenic/sun.js';
import { createExposure, SUN_RADIUS_AU, GLARE_BASE_MIN } from '../src/scene/scenic/exposure.js';
import { setExposure, sharedUniforms, TONEMAP_GLSL, pointLook, pointTexture } from '../src/scene/scenic/lighting.js';
import { AU_KM } from '../src/astro/constants.js';

const q = new URLSearchParams(location.search);
const num = (k, d) => (q.has(k) && q.get(k) !== '' && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : d);
const view = q.get('view') ?? 'planet';
const mode = q.get('mode') === 'true' ? 'true' : 'auto';
const au = Math.max(num('au', 1), 0.011);
const fov = num('fov', 50);
const jd = num('jd', 2461396.5);
const DEG = Math.PI / 180;

/**
 * An alternative tone curve, kept here only to compare against lighting.js's: exactly linear up to 0.6 of white,
 * then a shoulder (extended Reinhard) that reaches white at radiance x exposure = 6.
 */
const ALT_TONEMAP_GLSL = /* glsl */ `
uniform float uExposure;
vec3 scenicTonemap(vec3 radiance) {
  const float T = 0.6, WHITE = 6.0;
  vec3 x = max(radiance, 0.0) * uExposure;
  vec3 u = max(x - T, 0.0) / (1.0 - T);
  float U = (WHITE - T) / (1.0 - T);
  vec3 s = u * (1.0 + u / (U * U)) / (1.0 + u);
  return clamp(min(x, vec3(T)) + (1.0 - T) * s, 0.0, 1.0);
}
`;
const altCurve = q.get('curve') === 'alt';
const TONEMAP = altCurve ? ALT_TONEMAP_GLSL : TONEMAP_GLSL;

const h = createHarness({ distance: 1e-3, fov });
const { scene, camera, controls } = h;
camera.fov = fov;
camera.updateProjectionMatrix();

/** Heliocentric position of the scene origin (the body the camera follows), and the Sun relative to it. */
const F = view === 'sun' ? [0, 0, 0] : [au, 0, 0];
const sunPos = [-F[0], -F[1], -F[2]];
const sunV = new THREE.Vector3(...sunPos);

// ---------------------------------------------------------------------------------------------- stand-in worlds
const SPHERE_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vN;
void main() {
  vN = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}`;
const SPHERE_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
${TONEMAP}
varying vec3 vN;
uniform vec3 uSunDir;
uniform float uIrr;
uniform vec3 uAlbedo;
void main() {
  #include <logdepthbuf_fragment>
  float c = max(dot(normalize(vN), uSunDir), 0.0);
  gl_FragColor = vec4(scenicTonemap(uAlbedo * c * uIrr), 1.0);
  #include <colorspace_fragment>
}`;
const unitSphere = new THREE.SphereGeometry(1, 96, 48);
const items = new Map();
function addWorld(id, pos, radiusAu, albedo, colour = [1, 1, 1]) {
  const hx = pos.x + F[0], hy = pos.y + F[1], hz = pos.z + F[2];
  const dSun = Math.hypot(hx, hy, hz);
  const mat = new THREE.ShaderMaterial({
    vertexShader: SPHERE_VERT, fragmentShader: SPHERE_FRAG,
    uniforms: {
      ...sharedUniforms(),
      uSunDir: { value: new THREE.Vector3(-hx / dSun, -hy / dSun, -hz / dSun) },
      uIrr: { value: 1 / (dSun * dSun) },
      uAlbedo: { value: new THREE.Vector3(...colour).multiplyScalar(albedo) },
    },
  });
  const mesh = new THREE.Mesh(unitSphere, mat);
  mesh.position.copy(pos);
  mesh.scale.setScalar(radiusAu);
  mesh.frustumCulled = false;
  scene.add(mesh);
  items.set(id, {
    body: { id }, surface: { albedo }, radiiAu: [radiusAu, radiusAu, radiusAu], frame: null, mesh,
    e: { rel: [pos.x, pos.y, pos.z], camDist: 1, visible: true }, px: 0, disc: false, sunDist: dSun, sunDir: mat.uniforms.uSunDir.value.toArray(),
  });
}

const RP = 6371 / AU_KM;
const Z = new THREE.Vector3(0, 0, 1);
const camPos = new THREE.Vector3(), target = new THREE.Vector3();
let note = '';

if (view === 'sun') {
  const rs = Math.max(num('rs', 5), 1.16);
  const dir = (q.get('dir') ?? '0.25,-1,0.2').split(',').map(Number);
  camPos.set(dir[0], dir[1], dir[2]).normalize().multiplyScalar(rs * SUN_RADIUS_AU);
  target.set(0, 0, 0);
  note = `the Sun from ${rs} solar radii`;
} else if (view === 'eclipse') {
  const dSun0 = au;
  const rho = Math.asin(SUN_RADIUS_AU / dSun0);
  const ratio = num('ratio', 0);
  const alpha = ratio > 0 ? ratio * rho : num('psize', 20) * DEG;
  const offset = num('h', 0);
  const sep = ratio > 0 ? offset * rho : alpha + offset * rho; // wanted angle between the sphere's centre and the Sun's
  const dcam = RP / Math.sin(alpha);
  // camera on the far side of the sphere from the Sun, off the line by `sep`; two rounds allow for the Sun not
  // being infinitely far away
  let beta = sep;
  for (let i = 0; i < 4; i++) {
    camPos.set(Math.cos(beta), Math.sin(beta), 0).multiplyScalar(dcam);
    const toSun = sunV.clone().sub(camPos), toBody = camPos.clone().negate();
    beta += sep - toSun.angleTo(toBody);
  }
  addWorld('occulter', new THREE.Vector3(0, 0, 0), RP, 0.3, [0.75, 0.85, 1]);
  target.copy(sunV);
  note = ratio > 0 ? `a sphere ${ratio} of the Sun's size, centres ${offset} solar radii apart` : `limb ${offset} solar radii from the Sun's centre`;
} else if (view === 'tones') {
  const albedos = [0.06, 0.12, 0.3, 0.6, 0.8, 1.0, 1.4];
  // the camera between the Sun and a row of spheres, so each shows its fully lit face
  camPos.set(-1, 0.0, 0.12).normalize().multiplyScalar(12 * RP);
  target.set(0, 0, 0);
  albedos.forEach((a, i) => addWorld(`albedo ${a}`, new THREE.Vector3(0, (i - (albedos.length - 1) / 2) * 2.3 * RP, 0), RP, a));
  note = `albedo ${albedos.join(', ')} at ${au} AU, lit face-on`;
} else {
  const sep = num('sep', 58) * DEG, psize = num('psize', 7) * DEG;
  const dcam = RP / Math.sin(psize);
  const tilt = -0.42;
  camPos.set(Math.cos(sep), Math.sin(sep) * Math.cos(tilt), Math.sin(sep) * Math.sin(tilt)).multiplyScalar(dcam);
  const toSun = sunV.clone().sub(camPos).normalize(), toBody = camPos.clone().negate().normalize();
  const look = toSun.clone().add(toBody).normalize();
  target.copy(camPos).addScaledVector(look, dcam);
  const right = look.clone().cross(Z).normalize(), up = right.clone().cross(look);
  addWorld('grey', new THREE.Vector3(0, 0, 0), RP, 0.3, [0.8, 0.9, 1]);
  // a dark one and a white one beside it, to judge the tone curve: the Moon's grey against ice
  const side = toBody.clone().cross(up).normalize();
  addWorld('dark', new THREE.Vector3().addScaledVector(up, 1.55 * RP).addScaledVector(side, 0.3 * RP), 0.42 * RP, 0.12);
  addWorld('ice', new THREE.Vector3().addScaledVector(up, -1.55 * RP).addScaledVector(side, 0.3 * RP), 0.42 * RP, 1.0);
  note = `three spheres ${au} AU from the Sun (albedo 0.30, 0.12, 1.00)`;
}
camera.position.copy(camPos);
controls.target.copy(target);
controls.update();

// ---------------------------------------------------------------------------------------------- a stand-in sky
if (q.get('stars') !== '0') {
  const n = 2600, pos = new Float32Array(n * 3), size = new Float32Array(n), bright = new Float32Array(n);
  let seed = 12345;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < n; i++) {
    const z = 2 * rnd() - 1, a = 2 * Math.PI * rnd(), r = Math.sqrt(1 - z * z);
    pos.set([1e5 * r * Math.cos(a), 1e5 * r * Math.sin(a), 1e5 * z], 3 * i);
    // about as many stars per magnitude as the real sky has, down to the naked-eye limit
    const look = pointLook(6.5 + 2 * Math.log10(Math.max(rnd(), 1e-4)));
    size[i] = look.sizePx * 5 * h.renderer.getPixelRatio();
    bright[i] = look.intensity;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  g.setAttribute('aBright', new THREE.BufferAttribute(bright, 1));
  const stars = new THREE.Points(g, new THREE.ShaderMaterial({
    uniforms: { ...sharedUniforms(), uSprite: { value: pointTexture() } },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute float aSize; attribute float aBright; varying float vBright;
      void main() { vBright = aBright; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = aSize;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform sampler2D uSprite; uniform float uGlareDim; varying float vBright;
      void main() {
        #include <logdepthbuf_fragment>
        float a = texture2D(uSprite, gl_PointCoord).r * vBright * (1.0 - uGlareDim);
        gl_FragColor = vec4(vec3(a), a);
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  stars.frustumCulled = false;
  scene.add(stars);
}

// ---------------------------------------------------------------------------------------------- the Sun
/** A made-up map (orange, blotchy, like the artist's textures in circulation) to try the textured path. */
function fakeMap() {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#e8891c';
  g.fillRect(0, 0, c.width, c.height);
  let seed = 7;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < 5000; i++) {
    const x = rnd() * c.width, y = rnd() * c.height, r = 3 + rnd() * 14;
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    const dark = rnd() < 0.45;
    grd.addColorStop(0, dark ? 'rgba(120,40,0,0.55)' : 'rgba(255,225,120,0.55)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  return t;
}
const mapTex = q.get('map') === '1' ? fakeMap() : null;
const maps = { get: (body, layer) => (body === 'sun' && layer === 'color' ? mapTex : null), has: () => !!mapTex, info: () => (mapTex ? { illustrative: true, credit: 'dev page' } : null) };
const quality = { name: q.get('q') === 'low' ? 'low' : 'high', maxLevel: 2 };
const group = new THREE.Group();
scene.add(group);
const exposure = createExposure();
const sun = createSun({ maps, exposure });
if (altCurve) for (const m of [sun.disc.material, sun.glare.material]) { m.fragmentShader = m.fragmentShader.replace(TONEMAP_GLSL, ALT_TONEMAP_GLSL); m.needsUpdate = true; }
const forced = q.has('exp') ? num('exp', 1) : null;
const hud = document.getElementById('hud');
if (q.get('hud') === '0') hud.style.display = 'none';
if (q.get('adapt') === '1') exposure.update({ F: [1, 0, 0], camPos: new THREE.Vector3(0, 0, 1e-3), pxPerRad: h.pxPerRad, width: h.width, height: h.height, sunlight: 'true' }, { items: new Map() });

let frames = 0, settledAt = null;
h.onFrame(() => {
  const pxPerRad = (h.height / 2) / Math.tan((fov * Math.PI) / 360);
  for (const it of items.values()) {
    it.e.camDist = camera.position.distanceTo(it.mesh.position);
    it.px = (it.radiiAu[0] / it.e.camDist) * pxPerRad;
    it.disc = it.px >= 1.4;
  }
  // the frame context and plugin context of the app (renderer.js, scenic/index.js)
  const fc = { jd, F, camera, camPos: camera.position, pxPerRad, width: h.width, height: h.height, look: 'scenic', sunlight: mode, quality: quality.name };
  const ctx = { items, maps, quality, group, sunPos };
  const ex = exposure.update(fc, ctx);
  if (forced != null) { ex.exposure = forced; ex.glareExposure = forced / Math.sqrt(Math.max(ex.target.base, GLARE_BASE_MIN)); ex.glare = ex.glareExposure / (ex.sun.d * ex.sun.d); }
  setExposure(ex.exposure);
  sharedUniforms().uGlareDim.value = ex.glareDim;
  sun.update(fc, ctx);
  frames++;
  if (ex.settled && settledAt == null) settledAt = frames;
  const d = sun.debug();
  hud.textContent = [
    `${note}   mode ${mode}${forced != null ? ' (exposure forced)' : ''}   fov ${fov} deg`,
    `exposure ${ex.exposure.toPrecision(4)} (base ${ex.target.base.toPrecision(4)}, Sun weight ${ex.target.sunWeight.toFixed(2)})   settled ${ex.settled} (frame ${settledAt ?? '-'})`,
    `Sun: ${d.d.toPrecision(4)} AU, radius ${d.px.toFixed(2)} px, visible ${(d.visible * 100).toFixed(1)}%${d.by ? ` (behind ${d.by})` : ''}, glare ${d.glare.toPrecision(3)}, reach ${d.angMaxDeg.toFixed(1)} deg, ${sun.surfaceInfo().source} surface`,
    `sky dimmed ${(ex.glareDim * 100).toFixed(0)}%`,
  ].join('\n');
  window.__sun = { exposure: ex, sun: d, h, plugin: sun, group };
});
h.ready();
