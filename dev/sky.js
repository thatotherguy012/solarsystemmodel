// Demo of the scenic sky (src/scene/scenic/sky.js) on its own page: http://localhost:5173/dev/sky.html
//
// Drag to look around (ecliptic north is up). Query parameters, all optional:
//   look=<star name | preset | ra,dec>   aim the camera there, celestial north up. Presets: orion, crux, dipper,
//                                        centre (galactic centre), summer (the Summer Triangle), scorpius, pole
//   fov=<degrees>          vertical field of view (default 60)
//   labels=<magnitude>     label named stars brighter than this (default 2.6; 0 = none)
//   maps=test | full | <url of a maps folder>     load a Milky Way map through the map manager:
//                          test = /.test-build/full/maps/ (synthetic, made by `npm run build:test`), full = /maps/
//                          (the real maps, with `npm run dev:full`)
//   marks=1                circle the places where the synthetic test map has its coloured markers
//   glow=1                 without a map: the approximate (illustrative) galactic glow
//   limit=<magnitude>      faintest star drawn (default 6.5)       eye=<magnitude>  pointLook's limit (default 6.5)
//   bright=<x>             sky brightness                          glare=<0..1>     the shared uGlareDim
//   mw=<x> mwsat=<x> mwcon=<x>   Milky Way map gain, saturation, contrast           level=<0..2> largest map level
//   sat=<x>  contrast=<x>  star colour saturation; how fast faint stars fade (0 = pointLook() as it is)
//   ui=0                   no labels and no read-out (for pixel checks)
// From the console or `screenshot.mjs --eval`: window.__sky = { sky, lookAt(nameOrRa, dec), harness, stats() }.
import * as THREE from 'three';
import { createHarness } from './harness.js';
import { createSky } from '../src/scene/scenic/sky.js';
import { createMapManager } from '../src/scene/scenic/maps.js';
import { sharedUniforms } from '../src/scene/scenic/lighting.js';
import { namedStars, raDecToEcliptic, eclipticToRaDec, galacticToEcliptic } from '../src/scene/scenic/stars.js';

const q = new URLSearchParams(location.search);
const num = (k, d) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : d);
const fov = num('fov', 60);

/** [ra, dec] of the view presets. */
const PRESETS = {
  orion: [83.8, -1], crux: [187, -58], dipper: [170, 68], centre: [266.4, -29], center: [266.4, -29],
  summer: [295, 30], scorpius: [253, -32], pole: [0, 89.9], carina: [140, -58], cassiopeia: [15, 60],
};
/** Places of the coloured markers in the synthetic test map (scripts/maps/make-test-maps.mjs, SKY_MARKS). */
const TEST_MARKS = [[266.4, -29, 'galactic centre: red'], [279.23, 38.78, 'Vega: green'], [101.29, -16.72, 'Sirius: magenta'],
  [0, 90, 'north celestial pole: blue'], [90, 0, 'RA 6h Dec 0: yellow'], [0, 0, 'RA 0 Dec 0: cyan']];

const h = createHarness({ distance: 1, fov });
const { camera, scene } = h;

// ---- the Milky Way map, when asked for
let maps = null;
const mapsArg = q.get('maps');
if (mapsArg) {
  const base = mapsArg === 'test' ? '/.test-build/full/maps/' : mapsArg === 'full' ? '/maps/' : mapsArg.replace(/\/?$/, '/');
  try {
    const manifest = await (await fetch(`${base}manifest.json`)).json();
    maps = createMapManager({ manifest, base });
  } catch (err) { console.warn(`no map manifest at ${base}: stars only (${err.message})`); }
}

const sky = createSky({
  maps, glow: q.get('glow') === '1', limitMag: num('limit', undefined), eyeLimitMag: num('eye', undefined),
  saturation: num('sat', undefined), milkyWayGain: num('mw', undefined), milkyWaySaturation: num('mwsat', undefined),
  milkyWayContrast: num('mwcon', undefined),
  milkyWayMaxLevel: num('level', undefined), brightness: num('bright', undefined), faintContrast: num('contrast', undefined),
});
scene.add(sky.object);
sky.setVisible(true);
sharedUniforms().uGlareDim.value = num('glare', 0);

// ---- aiming: a fixed view toward (ra, dec) with celestial north up, or free orbiting
const NORTH = new THREE.Vector3(...raDecToEcliptic(0, 90));
let aim = null;
function lookAt(nameOrRa, dec) {
  let d = null;
  if (typeof nameOrRa === 'number') d = raDecToEcliptic(nameOrRa, dec);
  else {
    const key = String(nameOrRa).trim().toLowerCase();
    const m = key.match(/^(-?[\d.]+)\s*,\s*(-?[\d.]+)$/);
    if (m) d = raDecToEcliptic(Number(m[1]), Number(m[2]));
    else if (PRESETS[key]) d = raDecToEcliptic(...PRESETS[key]);
    else d = sky.starDirection(key)?.toArray() ?? null;
  }
  if (!d) { console.warn(`sky demo: cannot aim at "${nameOrRa}"`); return false; }
  aim = new THREE.Vector3(...d);
  return true;
}
if (q.has('look')) lookAt(q.get('look'));
else camera.position.set(...raDecToEcliptic(83.8, -1)).multiplyScalar(-1); // start facing Orion

// ---- labels
const labelBox = document.getElementById('labels');
const labelMag = num('labels', 2.6);
const labels = [];
function addLabel(text, dir, cls) {
  const el = document.createElement('div');
  el.textContent = text;
  if (cls) el.className = cls;
  labelBox.appendChild(el);
  labels.push({ el, dir: new THREE.Vector3(...dir) });
}
for (const s of namedStars()) if (s.mag < labelMag) addLabel(s.name, s.dir);
if (q.get('marks') === '1') {
  for (const [ra, dec, text] of TEST_MARKS) addLabel(text, raDecToEcliptic(ra, dec), 'mark');
  addLabel('galactic north pole', galacticToEcliptic(0, 90), 'mark');
}

const info = document.getElementById('info');
const v = new THREE.Vector3();
let frame = 0;
h.onFrame(() => {
  if (aim) {
    // look from the origin along the aim direction, celestial north up (the harness's controls are overridden)
    camera.position.copy(aim).multiplyScalar(-1);
    camera.up.copy(NORTH);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
  }
  sky.update({ pxPerRad: h.pxPerRad, camPos: camera.position, width: h.width, height: h.height, look: 'scenic' }, { maps, quality: { name: 'high', maxLevel: 2 } });
  maps?.endFrame();
  for (const l of labels) {
    // a star is at infinity: project its direction from the camera's own position
    v.copy(l.dir).add(camera.position).project(camera);
    const on = v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05;
    l.el.style.display = on ? '' : 'none';
    if (on) { l.el.style.left = `${((v.x + 1) / 2) * h.width}px`; l.el.style.top = `${((1 - v.y) / 2) * h.height}px`; }
  }
  if (frame++ % 20 === 0) {
    const c = eclipticToRaDec(camera.getWorldDirection(v).toArray());
    const s = sky.stats();
    info.textContent = `looking at RA ${(c.raDeg / 15).toFixed(2)} h, Dec ${c.decDeg.toFixed(1)}; field ${fov} deg; ${s.stars} stars to magnitude ${s.limitMag}; ` +
      `Milky Way: ${s.milkyWay}${s.milkyWay === 'map' ? ` (${s.milkyWayWidth} px)` : ''}${s.illustrative.length ? ' (ILLUSTRATIVE)' : ''}`;
  }
});
if (q.get('ui') === '0') { labelBox.style.display = 'none'; info.style.display = 'none'; }

window.__sky = { sky, lookAt, harness: h, maps, stats: () => sky.stats(), uniforms: sharedUniforms() };
h.ready();
