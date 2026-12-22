// Demo of "standing on a world" (src/scene/scenic/ground.js) on its own page. It stands in for the real "view from
// here" mode: it puts the camera at the scene's origin on a chosen world, builds the observer and fc.beThere itself,
// draws the stars, the Sun and the other worlds through the scenic module with fc.F = the observer's position, and
// the ground plugin on top.
//
//   http://localhost:5173/dev/ground.html?world=mars&lat=18.65&lon=226.2&sun=4&look=sun
//
// Query parameters, all optional:
//   world=<id>            the world stood on (default earth)
//   lat=<deg> lon=<deg>   planetocentric latitude, east longitude (default 20, 0)
//   alt=<metres>          height of the place above the world's reference surface (default 0)
//   eye=<metres>          eye height (default 2)
//   stand=1               with alt: stand on ground at that height. By default the page does what src/sim/observer.js
//                         does: a place given an altitude sees the reference surface from that height, as from a mast
//   date=<UTC date>       e.g. 2026-12-22T12:00 (default 2026-12-22T00:00), or jd=<julian date>
//   sun=<deg>|noon        move the clock forward from `date` to when the Sun stands this high here (noon: at its
//                         highest); when=set (default) | rise picks the falling or the rising crossing
//   az=<deg> el=<deg>     where the camera looks: compass bearing (north 0, east 90) and height (default 180, 8)
//   look=sun|<body id>    look at the Sun or at a world instead; dx=<deg> dy=<deg> then shift the aim right / up
//   fov=<deg>             vertical field of view, 2 to 100 (default 60)
//   clearHaze=1           Venus, Titan: as if there were no air (the option labelled "not real")
//   stars=1               show the stars even under a bright sky
//   quality=low|medium|high   (default high)
//   maps=0                do not load maps for the ground (the light edition's look). By default, on the light dev
//                         server, the ground alone gets the packed maps that server still serves at /maps/ (when
//                         the project has them), and the worlds in the sky keep their light-edition look. On a
//                         full-edition server the ground shares the scenic module's own maps, which the page asks
//                         for beside itself: the server must then serve the maps folder at /dev/maps/ as well
//   expose=auto|open|<x>  exposure: the plugin's suggestion (default), the scenic look's own automatic exposure,
//                         or a fixed number
//   ground=0              without the ground plugin (to compare)             hud=0   no text
// Drag to look around, scroll to change the field of view.
// From the console or `screenshot.mjs --eval`: window.__ground = { ground, scenic, obs, lookAt(az, el), bench(n) }.
import * as THREE from 'three';
import { buildCatalog } from '../src/data/catalog.js';
import { initEphemeris, allBodies, getBody, getPosition, getBodyFrame } from '../src/sim/ephemeris.js';
import { bodyRadiiKm } from '../src/astro/rotation.js';
import { AU_KM } from '../src/astro/constants.js';
import { parseDateToJd, formatJd } from '../src/astro/time.js';
import { createScenic } from '../src/scene/scenic/index.js';
import { createGround } from '../src/scene/scenic/ground.js';
import { createMapManager } from '../src/scene/scenic/maps.js';
import { QUALITY } from '../src/scene/scenic/quality.js';
import { sharedUniforms, setExposure } from '../src/scene/scenic/lighting.js';
import { horizon, EYE_HEIGHT_M } from '../src/scene/scenic/groundMath.js';

const q = new URLSearchParams(location.search);
const num = (k, d) => (q.has(k) && q.get(k) !== '' && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : d);
const DEG = Math.PI / 180;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

initEphemeris(buildCatalog());
const host = getBody(q.get('world')) && getBody(q.get('world')).type !== 'star' ? q.get('world') : 'earth';
const body = getBody(host);
const lat = num('lat', 20), lon = num('lon', 0), altM = num('alt', 0), eyeM = Math.max(num('eye', EYE_HEIGHT_M), 0.01);
let jd = q.has('jd') ? num('jd', 2461396.5) : parseDateToJd(q.get('date') ?? '2026-12-22T00:00') ?? 2461396.5;
const qualityName = QUALITY[q.get('quality')] ? q.get('quality') : 'high';
const quality = QUALITY[qualityName];

/**
 * The observer at a place on a world: what src/sim/observer.js hands to the view, worked out here so the demo does not
 * depend on it. The world is its reference ellipsoid; `up` is the ellipsoid's outward normal. As there, altKm is the
 * height of the EYE above the reference surface, and the dip of the horizon is that of the reference surface seen
 * from there (or, for a place below it, of ground that much lower seen from eye height). With stand=1 no dip is
 * given, and the ground plugin then stands the eye on ground at that height.
 */
function observerAt(id, latDeg, lonDeg, altitudeM, eye, atJd) {
  const b = getBody(id), f = getBodyFrame(id, atJd);
  const tri = b.semiAxesKm ?? bodyRadiiKm(id);
  const [ra, rb, rc] = tri && tri[0] > 0 ? tri : [b.radiusKm, b.radiusKm, b.radiusKm];
  const la = latDeg * DEG, lo = lonDeg * DEG;
  const dir = [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)];   // in the world's own axes
  const rKm = 1 / Math.hypot(dir[0] / ra, dir[1] / rb, dir[2] / rc);                       // the surface along it
  const nB = unit([dir[0] / (ra * ra), dir[1] / (rb * rb), dir[2] / (rc * rc)]);           // the ellipsoid's normal
  const toScene = (v) => [f.x[0] * v[0] + f.y[0] * v[1] + f.z[0] * v[2], f.x[1] * v[0] + f.y[1] * v[1] + f.z[1] * v[2], f.x[2] * v[0] + f.y[2] * v[1] + f.z[2] * v[2]];
  const up = toScene(nB);
  let east = cross(f.z, up);
  if (Math.hypot(...east) < 1e-9) east = f.y;   // at a pole any east will do
  east = unit(east);
  const north = cross(up, east);
  const centre = getPosition(id, atJd), p = toScene(dir);
  const liftKm = (altitudeM + eye) / 1000;
  const pos = [0, 1, 2].map((k) => centre[k] + (p[k] * rKm + up[k] * liftKm) / AU_KM);
  const hz = horizon((rKm + Math.min(0, altitudeM / 1000)) * 1000, Math.max(0, altitudeM) + eye);
  return {
    ok: true, kind: 'surface', label: `on ${b.name} at ${latDeg.toFixed(2)}° N, ${lonDeg.toFixed(2)}° E`, pos, vel: [0, 0, 0],
    host: id, hostDistKm: rKm + liftKm, hostRadiusKm: rKm, altKm: liftKm, dipDeg: q.get('stand') === '1' ? undefined : hz.dipDeg,
    lat: latDeg, lon: lonDeg, eyeM: eye, axes: { east, north, up }, bearing: 'compass', thrust: null,
  };
}

/** Height of the Sun above level at the place, degrees. */
function sunAltitude(atJd) {
  const o = observerAt(host, lat, lon, altM, eyeM, atJd);
  return Math.asin(dot(unit([-o.pos[0], -o.pos[1], -o.pos[2]]), o.axes.up)) / DEG;
}

// sun=<deg>|noon: step the clock forward to when the Sun stands that high (one turn of the world at most twice over)
if (q.has('sun')) {
  // length of the world's day against the Sun, from how fast the Sun's bearing changes
  const turn = (t) => { const o = observerAt(host, lat, lon, altM, eyeM, t); const s = [-o.pos[0], -o.pos[1], -o.pos[2]]; return Math.atan2(dot(s, o.axes.east), dot(s, o.axes.north)); };
  let rate = Math.abs(((turn(jd + 0.002) - turn(jd) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) / 0.002;
  if (!(rate > 1e-3)) rate = 2 * Math.PI;
  const day = Math.min((2 * Math.PI) / rate, 400), step = day / 2880;
  if (q.get('sun') === 'noon') {
    let best = jd, top = -99;
    for (let i = 0; i <= 2880; i++) { const a = sunAltitude(jd + i * step); if (a > top) { top = a; best = jd + i * step; } }
    jd = best;
  } else {
    const want = num('sun', 5), rising = q.get('when') === 'rise';
    let prev = sunAltitude(jd);
    for (let i = 1; i <= 5760; i++) {
      const a = sunAltitude(jd + i * step);
      if ((rising ? prev < want && a >= want : prev > want && a <= want)) {
        // refine by bisection
        let lo = jd + (i - 1) * step, hi = jd + i * step;
        for (let k = 0; k < 30; k++) { const mid = (lo + hi) / 2; if ((sunAltitude(mid) < want) === rising) lo = mid; else hi = mid; }
        jd = (lo + hi) / 2;
        break;
      }
      prev = a;
    }
  }
}

const obs = observerAt(host, lat, lon, altM, eyeM, jd);
const { east: E, north: N, up: U } = obs.axes;
const toLocal = (v) => [dot(v, E), dot(v, N), dot(v, U)];
const fromLocal = (v) => [0, 1, 2].map((k) => E[k] * v[0] + N[k] * v[1] + U[k] * v[2]);

// ---- renderer, set up as the app's (logarithmic depth buffer, no renderer tone mapping, sRGB output)
const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality.pixelRatio));
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color('#000000');
let fov = Math.min(100, Math.max(2, num('fov', 60)));
const camera = new THREE.PerspectiveCamera(fov, 1, 1e-7, 1e7);
camera.up.set(U[0], U[1], U[2]);
camera.position.set(0, 0, 0);
let width = 1, height = 1;
function resize() {
  width = window.innerWidth; height = window.innerHeight;
  renderer.setSize(width, height);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

// ---- the worlds: the little of bodies.js that the scenic module reads
const entries = allBodies().map((b) => ({ id: b.id, body: b, rel: [0, 0, 0], camDist: 1, visible: true }));
const bodies = { entries, byId: new Map(entries.map((e) => [e.id, e])) };
function placeBodies() {
  for (const e of entries) {
    const W = getPosition(e.id, jd);
    e.rel = [W[0] - obs.pos[0], W[1] - obs.pos[1], W[2] - obs.pos[2]];
    e.camDist = Math.hypot(e.rel[0], e.rel[1], e.rel[2]);
    // the coordinator hides the host's own globe and its outside-view air while the view is from its surface
    e.visible = e.id !== host;
  }
}
placeBodies();

const scenic = createScenic({ scene, renderer, bodies });
scenic.setQuality(quality);
// The ground's maps. In the full edition they are the scenic module's own (one manager: two would fight over the
// callback the map files call). The light dev server still serves the packed maps at /maps/ when the project has
// them, so the ground can be tried with them here.
let groundMaps = scenic.maps, mapsNote = scenic.maps.stats().hasManifest ? 'the edition\'s maps' : 'no maps';
if (!scenic.maps.stats().hasManifest && q.get('maps') !== '0') {
  try {
    const manifest = await (await fetch('/maps/manifest.json')).json();
    groundMaps = createMapManager({ manifest, base: '/maps/', anisotropy: 8 });
    mapsNote = 'maps for the ground only, from /maps/';
  } catch { mapsNote = 'no maps'; }
}
const ground = createGround({ maps: groundMaps });
// before the Sun, as the coordinator must register it (it sets fc.sunExtinction, which sun.js reads)
if (q.get('ground') !== '0') scenic.plugins.splice(scenic.plugins.indexOf(scenic.sun), 0, ground);

// ---- where the camera looks
let az = num('az', 180), el = num('el', 8);
const look = q.get('look');
if (look) {
  const target = look === 'sun' ? [-obs.pos[0], -obs.pos[1], -obs.pos[2]] : bodies.byId.get(look)?.rel;
  if (target) {
    const l = toLocal(unit(target));
    az = Math.atan2(l[0], l[1]) / DEG + num('dx', 0);
    el = Math.asin(l[2]) / DEG + num('dy', 0);
  }
}
function aim() {
  el = Math.min(89.9, Math.max(-89.9, el));
  const a = az * DEG, e = el * DEG;
  const d = fromLocal([Math.sin(a) * Math.cos(e), Math.cos(a) * Math.cos(e), Math.sin(e)]);
  camera.fov = fov;
  camera.updateProjectionMatrix();
  camera.lookAt(d[0], d[1], d[2]);
  camera.updateMatrixWorld();
}
let drag = null;
renderer.domElement.addEventListener('pointerdown', (ev) => { drag = { x: ev.clientX, y: ev.clientY, az, el }; renderer.domElement.setPointerCapture(ev.pointerId); });
renderer.domElement.addEventListener('pointermove', (ev) => {
  if (!drag) return;
  const k = fov / height;
  az = drag.az - (ev.clientX - drag.x) * k; el = drag.el + (ev.clientY - drag.y) * k;
});
renderer.domElement.addEventListener('pointerup', () => { drag = null; });
renderer.domElement.addEventListener('wheel', (ev) => { fov = Math.min(100, Math.max(2, fov * Math.exp(ev.deltaY * 0.001))); ev.preventDefault(); }, { passive: false });

const shared = sharedUniforms();
const expose = q.get('expose') ?? 'auto';
const showStars = q.get('stars') === '1';
const hud = document.getElementById('info');
if (q.get('hud') === '0') hud.style.display = 'none';
const beThere = { obs, onSurface: true, clearHaze: q.get('clearHaze') === '1', showStars, fovDeg: fov };

function frameContext() {
  beThere.fovDeg = fov;
  return {
    jd, F: obs.pos, camera, camPos: camera.position, camDistance: 0, pxPerRad: (height / 2) / Math.tan((fov * DEG) / 2), width, height,
    look: 'scenic', sunlight: 'auto', quality: qualityName, venusRadar: false, beThere,
  };
}

/** One frame: what the renderer and the coordinator's code will do between them. */
function draw() {
  aim();
  const fc = frameContext();
  scenic.update(fc);
  // the exposure: this page stands in for the code that owns it (no adaptation over time here: it jumps)
  const m = ground.meter();
  const openExposure = shared.uExposure.value;
  if (m && expose === 'auto') setExposure(m.exposure);
  else if (Number.isFinite(Number(expose)) && expose !== '') setExposure(Number(expose));
  // the stars: faded by the sky's own brightness, by sunlit ground in the frame (the rule exposure.js applies to a
  // sunlit world in view), and by the Sun's glare only while the Sun is up
  if (m) {
    const bright = m.groundFraction * Math.min(1, 4 * m.ground * shared.uExposure.value);
    const t = Math.min(1, Math.max(0, (bright - 0.015) / (0.22 - 0.015)));
    shared.uGlareDim.value = showStars ? 0 : Math.max(m.sunUp > 0 ? shared.uGlareDim.value : 0, ground.skyDim(), t * t * (3 - 2 * t));
  }
  renderer.render(scene, camera);
  return { fc, m, openExposure };
}

let frames = 0;
function loop() {
  const { m, openExposure } = draw();
  if (frames++ % 20 === 0) {
    const d = ground.debug(), info = ground.info();
    hud.textContent = d ? [
      `${obs.label}, ${altM} m above the reference surface   ${formatJd(jd, { seconds: true })} (jd ${jd.toFixed(5)})   looking ${((az % 360) + 360) % 360 | 0}° / ${el.toFixed(1)}°, field ${fov.toFixed(1)}°   quality ${qualityName}, ${mapsNote}`,
      `sky: ${d.kind}${d.kind === 'air' ? ` (${d.skySteps} steps)` : ''}   eye ${d.eyeM.toFixed(1)} m above the ground drawn   horizon ${(d.horizonM / 1000).toFixed(3)} km away, ${d.dipDeg.toFixed(3)}° below level   Sun ${d.sunAltDeg.toFixed(2)}° up, ${(d.sunUp * 100).toFixed(0)}% of its disc above the horizon${d.eclipse < 1 ? `, eclipse leaves ${(d.eclipse * 100).toFixed(1)}%` : ''}`,
      `light: white card ${m.white.toExponential(2)}, ground ${m.ground.toExponential(2)}, sky ${m.sky.toExponential(2)}, sky in view ${m.viewSky.toExponential(2)}, other world ${d.shine.toExponential(2)}   Sun through the air ${d.sunExt ? d.sunExt.map((x) => x.toFixed(3)).join(' ') : 'untouched'}`,
      `exposure ${shared.uExposure.value.toPrecision(3)} (${expose}; the scenic look alone: ${openExposure.toPrecision(3)}, suggested ${m.exposure.toPrecision(3)}, boost ${m.boost.toFixed(1)})   stars dimmed ${(shared.uGlareDim.value * 100).toFixed(0)}% (sky alone ${(ground.skyDim() * 100).toFixed(0)}%)`,
      info.note,
    ].join('\n') : 'the ground plugin draws nothing';
  }
  if (frames > 4 && groundMaps.stats().pending === 0 && scenic.maps.stats().pending === 0) window.__ready = true;
  if (groundMaps !== scenic.maps) groundMaps.endFrame();   // (the scenic module ends the frame of its own manager)
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

/**
 * Milliseconds per frame, measured by drawing n frames and then waiting for the graphics card to finish: with the
 * ground plugin, and without it.
 */
async function bench(n = 60) {
  const gl = renderer.getContext();
  const px = new Uint8Array(4);
  const run = () => {
    const t0 = performance.now();
    for (let i = 0; i < n; i++) renderer.render(scene, camera);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return (performance.now() - t0) / n;
  };
  draw();
  run();
  const withGround = run();
  ground.setVisible(false);
  draw();
  run();
  const without = run();
  ground.setVisible(true);
  draw();
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return {
    withGround, without, ground: withGround - without, width: renderer.domElement.width, height: renderer.domElement.height,
    sky: ground.debug()?.kind, quality: qualityName, gpu: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown',
  };
}

window.__ground = {
  ground, scenic, obs, bodies, renderer, camera, bench, draw,
  lookAt(a, e) { az = a; el = e; },
  setFov(f) { fov = f; },
  state: () => ({ jd, az, el, fov, debug: ground.debug(), meter: ground.meter(), info: ground.info(), exposure: shared.uExposure.value, glareDim: shared.uGlareDim.value }),
};
