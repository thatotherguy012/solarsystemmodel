// Demo of the scenic atmospheres (src/scene/scenic/atmosphere.js) on their own page:
//   http://localhost:5173/dev/atmosphere.html?world=earth&phase=90&dist=3
//
// One world at the origin with a plain globe of this page's own underneath (matte, a few coloured patches, some of
// them bright like cloud), the atmosphere plugin on top, driven exactly as scenic/index.js drives a plugin.
// Query parameters, all optional:
//   world=earth|mars|venus|titan|pluto|triton     (default earth)
//   phase=<degrees>      angle Sun - world - camera: 0 = Sun behind the camera, 90 = half lit, 180 = backlit (default 60)
//   dist=<radii>         camera distance from the world's centre, in its radii (default 3)
//   elev=<degrees>       camera latitude above the plane that holds the Sun (default 15)
//   fov=<degrees>        vertical field of view (default 50)
//   ox=<radii> oy=<radii>   aim this far right / up of the world's centre
//   aim=limb&az=<degrees>   aim at the limb instead: az 0 = the right-hand (sunward) edge, 90 = top, 180 = left;
//                           lift=<radii> moves the aim outward from the limb (default 0)
//   quality=low|medium|high   (default high)        air=0   no atmosphere (to compare)
//   steps=<n> sub=<n>    override that level's steps along a ray and rays across a limb pixel (for tuning)
//   ground=wrap|sky      how the demo globe is lit: a softened terminator (default; soft=<softness>), or the
//                        atmosphere's own atmoGroundLight() (direct Sun through the slant path + sky light)
//   aerial=1             the demo globe draws the air in front of itself (ATMO_SURFACE_GLSL), the shell only the limb
//   sun=1                draw the Sun's disc (true size and radiance)       stars=1   a few stars behind
//   exp=<x>              exposure as a multiple of the automatic one (default 1)
//   tilt=<degrees>       tilt of the world's axis toward the camera (default 20)       ui=0   no text
// From the console or `screenshot.mjs --eval`: window.__atmo = { plugin, item, world, bench(n) }.
import * as THREE from 'three';
import { createHarness } from './harness.js';
import { bodySphere } from '../src/scene/scenic/geometry.js';
import { sharedUniforms, setExposure, TONEMAP_GLSL, SUN_RADIUS_AU, SUN_DISC_RADIANCE } from '../src/scene/scenic/lighting.js';
import { createAtmospheres, atmosphereUniforms, atmosphereWorld, ATMO_QUALITY } from '../src/scene/scenic/atmosphere.js';
import { ATMO_UNIFORMS_GLSL, ATMO_CORE_GLSL, ATMO_SURFACE_GLSL } from '../src/scene/scenic/glsl/atmoChunks.js';
import { AU_KM } from '../src/astro/constants.js';

const q = new URLSearchParams(location.search);
const num = (k, d) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : d);
const DEG = Math.PI / 180;

/** Semi-axes (km), distance from the Sun (AU) and the demo globe's colours: [dark, mid, bright] reflectances. */
const WORLDS = {
  earth: { radii: [6378.137, 6378.137, 6356.752], sunAu: 1, palette: [[0.03, 0.06, 0.11], [0.22, 0.2, 0.11], [0.8, 0.8, 0.8]], soft: 0.12 },
  mars: { radii: [3396.19, 3396.19, 3376.2], sunAu: 1.524, palette: [[0.13, 0.08, 0.05], [0.33, 0.2, 0.1], [0.5, 0.45, 0.42]], soft: 0.06 },
  venus: { radii: [6051.8, 6051.8, 6051.8], sunAu: 0.723, palette: [[0.78, 0.74, 0.6], [0.85, 0.82, 0.68], [0.9, 0.88, 0.76]], soft: 0.25 },
  titan: { radii: [2575, 2575, 2575], sunAu: 9.58, palette: [[0.12, 0.09, 0.05], [0.2, 0.15, 0.08], [0.28, 0.2, 0.1]], soft: 0.25 },
  pluto: { radii: [1188.3, 1188.3, 1188.3], sunAu: 39.5, palette: [[0.2, 0.13, 0.09], [0.5, 0.4, 0.32], [0.85, 0.8, 0.72]], soft: 0.03 },
  triton: { radii: [1352.6, 1352.6, 1352.6], sunAu: 30.07, palette: [[0.55, 0.5, 0.5], [0.72, 0.68, 0.66], [0.85, 0.8, 0.8]], soft: 0.03 },
  // an airless control: the plugin must draw nothing
  moon: { radii: [1737.4, 1737.4, 1737.4], sunAu: 1, palette: [[0.06, 0.06, 0.06], [0.12, 0.12, 0.11], [0.2, 0.2, 0.19]], soft: 0.02 },
};
const id = WORLDS[q.get('world')] ? q.get('world') : 'earth';
const W = WORLDS[id];
const phase = num('phase', 60) * DEG, elev = num('elev', 15) * DEG, tilt = num('tilt', 20) * DEG;
const dist = Math.max(num('dist', 3), 1.0005), fov = num('fov', 50);
const quality = { name: ['low', 'medium', 'high'].includes(q.get('quality')) ? q.get('quality') : 'high', pixelRatio: 2 };
if (q.has('steps')) ATMO_QUALITY[quality.name].steps = num('steps', 16);
if (q.has('sub')) ATMO_QUALITY[quality.name].sub = num('sub', 4);
const aerial = q.get('aerial') === '1', groundSky = q.get('ground') === 'sky' || aerial;

const radiiAu = W.radii.map((x) => x / AU_KM);
const a = radiiAu[0];
// camera on the -y side, raised by `elev`; the Sun turned from the camera's direction by `phase` about z
const camDir = new THREE.Vector3(0, -Math.cos(elev), Math.sin(elev));
const sunDir = [Math.sin(phase), -Math.cos(phase), 0];
const h = createHarness({ distance: dist * a, fov, dir: camDir.toArray() });
const { camera, scene, controls } = h;
const right = new THREE.Vector3().crossVectors(camDir.clone().negate(), new THREE.Vector3(0, 0, 1)).normalize();
const up = new THREE.Vector3().crossVectors(right, camDir.clone().negate()).normalize();
let ox = num('ox', 0), oy = num('oy', 0);
if (q.get('aim') === 'limb') {
  // the limb is where the line of sight touches the sphere: at dist / sqrt(dist^2 - 1) radii in the plane of the centre
  const rr = (dist / Math.sqrt(dist * dist - 1)) * (1 + num('lift', 0)), az = num('az', 0) * DEG;
  ox = rr * Math.cos(az); oy = rr * Math.sin(az);
}
controls.target.copy(right.clone().multiplyScalar(ox * a)).add(up.clone().multiplyScalar(oy * a));
controls.minDistance = 0;
controls.enableDamping = false;
controls.update();

setExposure(W.sunAu * W.sunAu * num('exp', 1));

// the world's axes: z (north) tilted toward the camera
const frame = { x: [1, 0, 0], y: [0, Math.cos(tilt), Math.sin(tilt)], z: [0, -Math.sin(tilt), Math.cos(tilt)] };
const dot = (p, r) => p[0] * r[0] + p[1] * r[1] + p[2] * r[2];

// ---- the demo globe
const atmoU = atmosphereUniforms(id, W.radii[0]);
const useAtmo = !!atmoU && groundSky;
const globe = new THREE.Mesh(bodySphere(128, 64), new THREE.ShaderMaterial({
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
    ${useAtmo ? ATMO_UNIFORMS_GLSL + ATMO_CORE_GLSL + ATMO_SURFACE_GLSL : ''}
    varying vec3 vDir;
    uniform vec3 uSunDirObj, uCamPosObj, uRadii, uDark, uMid, uBright;
    uniform float uSunIrr, uSoft;
    void main() {
      #include <logdepthbuf_fragment>
      vec3 d = normalize(vDir);
      vec3 n = normalize(d / uRadii);
      float mu0 = dot(n, uSunDirObj);
      // a few "continents" and "cloud" patches, enough to see what the air does over dark and bright ground
      float land = smoothstep(0.02, 0.1, sin(d.x * 3.1 + 1.0) * sin(d.y * 2.7 + 0.5) * sin(d.z * 3.3 + 2.0) + 0.4 * sin(d.x * 7.0 + d.y * 5.0) * sin(d.z * 6.0 + d.x * 3.0));
      float cloud = smoothstep(0.55, 0.75, sin(d.x * 9.3 + d.z * 7.1 + 3.0) * sin(d.y * 11.1 - d.x * 6.0 + 1.0) + 0.6 * sin(d.z * 23.0 + d.y * 19.0) * sin(d.x * 17.0 - d.z * 5.0));
      vec3 albedo = mix(mix(uDark, uMid, land), uBright, cloud);
      ${useAtmo ? 'vec3 lit = atmoGroundLight(mu0);' : 'vec3 lit = vec3(clamp((mu0 + uSoft) / (1.0 + uSoft), 0.0, 1.0));'}
      vec3 radiance = albedo * lit * uSunIrr;
      ${aerial && atmoU ? 'vec3 aT, aI; atmoAerial(d, uCamPosObj, uSunDirObj, uRadii, 16, aT, aI); radiance = radiance * aT + aI * uSunIrr;' : ''}
      gl_FragColor = vec4(scenicTonemap(radiance), 1.0);
      #include <colorspace_fragment>
    }`,
  uniforms: {
    ...sharedUniforms(),
    ...(useAtmo ? atmoU : {}),
    uSunDirObj: { value: new THREE.Vector3() }, uCamPosObj: { value: new THREE.Vector3() },
    uRadii: { value: new THREE.Vector3(1, radiiAu[1] / a, radiiAu[2] / a) },
    uDark: { value: new THREE.Vector3(...W.palette[0]) }, uMid: { value: new THREE.Vector3(...W.palette[1]) }, uBright: { value: new THREE.Vector3(...W.palette[2]) },
    uSunIrr: { value: 1 / (W.sunAu * W.sunAu) }, uSoft: { value: num('soft', W.soft) },
  },
}));
if (aerial && atmoU) globe.material.userData.atmoAerial = true;
globe.frustumCulled = false;
globe.scale.set(...radiiAu);
globe.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(...frame.x), new THREE.Vector3(...frame.y), new THREE.Vector3(...frame.z)));
globe.material.uniforms.uSunDirObj.value.set(dot(frame.x, sunDir), dot(frame.y, sunDir), dot(frame.z, sunDir));
scene.add(globe);

// ---- the Sun's disc, and a few stars, to see what the limb does to things behind it
if (q.get('sun') === '1') {
  const sun = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      ${TONEMAP_GLSL}
      void main() {
      #include <logdepthbuf_fragment>
        gl_FragColor = vec4(scenicTonemap(vec3(${SUN_DISC_RADIANCE.toFixed(1)})), 1.0);
      #include <colorspace_fragment>
      }`,
    uniforms: { ...sharedUniforms() },
  }));
  sun.position.set(...sunDir).multiplyScalar(W.sunAu);
  sun.scale.setScalar(SUN_RADIUS_AU);
  sun.frustumCulled = false;
  scene.add(sun);
}
if (q.get('stars') === '1') {
  const n = 4000, pos = new Float32Array(n * 3);
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < n; i++) {
    const z = 2 * rnd() - 1, t = 2 * Math.PI * rnd(), r = Math.sqrt(1 - z * z);
    pos.set([1e4 * r * Math.cos(t), 1e4 * r * Math.sin(t), 1e4 * z], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const stars = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xbfc8d8, size: 2, sizeAttenuation: false, depthWrite: false }));
  stars.frustumCulled = false;
  stars.renderOrder = -1;
  scene.add(stars);
}

// ---- the plugin, driven as scenic/index.js drives it
const group = new THREE.Group();
scene.add(group);
const plugin = createAtmospheres();
const item = {
  body: { id, name: id, radiusKm: W.radii[0], type: 'planet' }, surface: { terminator: num('soft', W.soft) }, e: { rel: [0, 0, 0], camDist: dist * a, visible: true },
  radiiAu, px: 0, disc: true, frame, sunDir, sunDist: W.sunAu, mesh: globe, material: globe.material,
};
const ctx = { items: new Map([[id, item]]), quality, group, sunPos: sunDir.map((x) => x * W.sunAu) };
plugin.setVisible(q.get('air') !== '0');

const info = document.getElementById('info');
if (q.get('ui') === '0') info.style.display = 'none';
let frameNo = 0;
h.onFrame(() => {
  const cd = camera.position.length();
  item.e.camDist = cd;
  item.px = (a / cd) * h.pxPerRad;
  const cam = camera.position.toArray().map((x) => x / a);
  globe.material.uniforms.uCamPosObj.value.set(dot(frame.x, cam), dot(frame.y, cam), dot(frame.z, cam));
  plugin.update({ camPos: camera.position, pxPerRad: h.pxPerRad, width: h.width, height: h.height, camera, look: 'scenic' }, ctx);
  if (frameNo++ % 30 === 0) {
    const s = plugin.debug().shells[0];
    info.textContent = `${id}: phase ${num('phase', 60)} deg, camera ${(cd / a).toFixed(3)} radii, radius ${item.px.toFixed(0)} px; ` +
      (s ? `air: ${s.steps} steps, ${s.passes} pass${s.passes > 1 ? 'es' : ''}, ${s.farFaces ? 'far' : 'near'} faces, ${s.groundBySurface ? 'ground by the surface shader' : 'ground by the shell'}, tables ${s.buildMs} ms` : 'no air drawn');
  }
});

/** Milliseconds per frame, measured by drawing n frames and then waiting for the graphics card to finish. */
async function bench(n = 40) {
  const gl = h.renderer.getContext();
  const px = new Uint8Array(4);
  const run = () => {
    const t0 = performance.now();
    for (let i = 0; i < n; i++) h.renderer.render(scene, camera);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return (performance.now() - t0) / n;
  };
  run();
  const withAir = run();
  plugin.setVisible(false);
  plugin.update({ camPos: camera.position, pxPerRad: h.pxPerRad, camera }, ctx);
  run();
  const without = run();
  plugin.setVisible(true);
  return { withAir, without, air: withAir - without, width: h.renderer.domElement.width, height: h.renderer.domElement.height };
}

window.__atmo = { plugin, item, world: atmosphereWorld(id, W.radii[0]), harness: h, bench };
h.ready();
