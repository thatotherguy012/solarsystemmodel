// The scenic look (brief stage 1): worlds at true size, turning on their real axes, lit only by the Sun.
//
// This module owns everything the Scenic look draws for natural bodies. bodies.js still computes positions, labels,
// orbit lines and the screen items used for picking (so labels, selection and every tool work in both looks); in the
// scenic look it hides its own marker spheres and this module draws instead:
//   - a textured, shaded ellipsoid for every world that is big enough on screen to show a disc;
//   - a point of light, as bright as the world would really appear, for every world that is not.
// Feature modules (atmospheres, rings, the Sun, the sky, eclipses) plug in through `plugins`.
//
// PLUGINS. A feature module is { name, update(fc, ctx), setVisible?(on) }, registered with scenic.use(plugin). Each frame,
// after the worlds are placed, `plugin.update(fc, ctx)` is called with the renderer's frame context `fc` (jd, F = the
// heliocentric position of the scene origin, camPos, pxPerRad, width, height, look, sunlight, quality ...) and
//   ctx = { items, maps, quality, group, sunPos }
//   items: Map id -> ITEM, one per natural body except the Sun:
//     body      catalog descriptor          surface   record from src/data/surfaces.js
//     e         bodies.js entry: e.rel = position relative to the scene origin (AU), e.camDist, e.visible
//     radiiAu   [a, b, c] semi-axes         px        apparent equatorial radius in pixels
//     disc      true when drawn as a disc   mesh      its THREE.Mesh (null until first needed)
//     frame     body axes {x, y, z} in scene (= ecliptic) axes, set while it is a disc
//     sunDir    unit vector body -> Sun (scene axes)        sunDist   distance from the Sun, AU
//   sunPos: the Sun's position relative to the scene origin (AU). A plugin adds its own objects to `group`.
import * as THREE from 'three';
import { AU_KM } from '../../astro/constants.js';
import { bodyRadiiKm } from '../../astro/rotation.js';
import { getBodyFrame, getPosition, moonsOf } from '../../sim/ephemeris.js';
import { surfaceOf } from '../../data/surfaces.js';
import { createMapManager } from './maps.js';
import { bodySphere } from './geometry.js';
import { createBodyMaterial, updateBodyMaterial } from './bodyMaterial.js';
import { setExposure, sphereMagnitude, pointLook, sharedUniforms, SUN_RADIUS_AU } from './lighting.js';
import { createSky } from './sky.js';
import { createRings } from './rings.js';
import { createExposure } from './exposure.js';
import { createSun } from './sun.js';
import { createAtmospheres } from './atmosphere.js';

/** Below this apparent radius (pixels) a world is drawn as a point of light instead of a disc. */
export const DISC_MIN_PX = 1.4;
/** At most this many shadow-casting neighbours are handed to a surface shader. */
export const MAX_OCCLUDERS = 8;
/** Map level by apparent radius in pixels: 2K below the first, 4K below the second, 8K above. */
const LEVEL_PX = [220, 520];

// A point of light is drawn exactly as sky.js draws a star: a Gaussian evaluated per pixel, whose peak is
// pointLook().intensity and whose half-width is pointLook().sizePx. A world among the stars then looks like a star
// of the same magnitude (a mip-mapped sprite came out as a softer, dimmer blob).
const POINT_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute float aSize;   // radius of the visible core, CSS pixels
attribute vec3 aColor;   // colour * intensity, linear
uniform float uPixelRatio;
varying vec3 vColor;
varying vec2 vShape;     // x = sprite width in device pixels, y = 1 / (2 sigma^2)
void main() {
  vColor = aColor;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  float sigma = max(0.85 * aSize * uPixelRatio, 0.42);
  gl_PointSize = 2.0 * ceil(4.0 * sigma) + 1.0;
  vShape = vec2(gl_PointSize, 0.5 / (sigma * sigma));
  #include <logdepthbuf_vertex>
}`;
const POINT_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
varying vec3 vColor;
varying vec2 vShape;
void main() {
  #include <logdepthbuf_fragment>
  vec2 d = (gl_PointCoord - 0.5) * vShape.x;
  gl_FragColor = vec4(vColor * exp(-dot(d, d) * vShape.y), 1.0);
  #include <colorspace_fragment>
}`;

/**
 * @param {{scene:THREE.Scene, renderer:THREE.WebGLRenderer, bodies:{entries:Object[], byId:Map}, invalidate?:()=>void}} deps
 */
export function createScenic({ scene, renderer, bodies, invalidate = () => {} }) {
  const group = new THREE.Group();
  group.name = 'scenic';
  group.visible = false;
  scene.add(group);
  const maps = createMapManager({ anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()), onLoad: invalidate });
  const sphere = bodySphere(128, 64);
  /** id -> { e (bodies.js entry), body, surface, radiiAu, mesh, material, frame, sunDir, sunDist, px } */
  const items = new Map();
  for (const e of bodies.entries) {
    const b = e.body;
    if (b.type === 'star') continue; // the Sun is drawn by its own plugin
    const tri = b.semiAxesKm ?? bodyRadiiKm(b.id);
    const radiiKm = tri && tri[0] > 0 ? tri : [b.radiusKm, b.radiusKm, b.radiusKm];
    items.set(b.id, {
      e, body: b, surface: surfaceOf(b), radiiAu: radiiKm.map((x) => x / AU_KM), mesh: null, material: null,
      frame: null, sunDir: [1, 0, 0], sunDist: 1, px: 0, disc: false,
    });
  }

  // ---- points of light for worlds too small to show a disc
  const capacity = items.size;
  const pGeom = new THREE.BufferGeometry();
  const pPos = new Float32Array(capacity * 3), pCol = new Float32Array(capacity * 3), pSize = new Float32Array(capacity);
  pGeom.setAttribute('position', new THREE.BufferAttribute(pPos, 3).setUsage(THREE.DynamicDrawUsage));
  pGeom.setAttribute('aColor', new THREE.BufferAttribute(pCol, 3).setUsage(THREE.DynamicDrawUsage));
  pGeom.setAttribute('aSize', new THREE.BufferAttribute(pSize, 1).setUsage(THREE.DynamicDrawUsage));
  const points = new THREE.Points(pGeom, new THREE.ShaderMaterial({
    vertexShader: POINT_VERT, fragmentShader: POINT_FRAG, uniforms: { ...sharedUniforms(), uPixelRatio: { value: 1 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  points.frustumCulled = false;
  points.renderOrder = 1;
  group.add(points);

  // ---- the sky: real bright stars, and the Milky Way where the edition has its map (sky.js)
  const sky = createSky({ maps });
  group.add(sky.object);

  const shared = sharedUniforms();
  const basis = new THREE.Matrix4(), ax = new THREE.Vector3(), ay = new THREE.Vector3(), az = new THREE.Vector3();
  const col = new THREE.Color();
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  /** @type {{name:string, update:(fc:Object, ctx:Object)=>void, setVisible?:(v:boolean)=>void}[]} */
  // exposure: what an eye or a camera would settle on for this view (exposure.js); the Sun and its glare (sun.js)
  const exposure = createExposure();
  const sun = createSun({ maps, exposure });
  // draw order: sky (-1000), points of light (1), rings (2), atmospheres (3), the Sun's glare (1000)
  const atmospheres = createAtmospheres();
  const plugins = [sky, createRings({ maps }), sun, atmospheres];
  let quality = { name: 'high', maxLevel: 2 };

  /**
   * Bodies that can throw a shadow on `it` (brief task 1.6: eclipses between a planet and its moons): the planet for
   * a moon, the moons for a planet. Each is { center: [x, y, z], radius } in the body's own axes, in units of its
   * equatorial radius; at most MAX_OCCLUDERS, nearest first.
   */
  function occludersOf(it) {
    const b = it.body;
    const ids = b.type === 'moon' && b.parent ? [b.parent, ...moonsOf(b.parent).filter((id) => id !== b.id)] : moonsOf(b.id);
    if (!ids.length) return NO_OCCLUDERS;
    const f = it.frame, a = it.radiiAu[0], rel = it.e.rel;
    const out = [];
    for (const id of ids) {
      const o = items.get(id);
      if (!o) continue;
      const d = [(o.e.rel[0] - rel[0]) / a, (o.e.rel[1] - rel[1]) / a, (o.e.rel[2] - rel[2]) / a];
      // only bodies on the sunward side can shadow this one
      if (dot(d, it.sunDir) <= 0) continue;
      out.push({ id, center: [dot(f.x, d), dot(f.y, d), dot(f.z, d)], radius: o.radiiAu[0] / a, polarRadius: o.radiiAu[2] / a, dist: Math.hypot(d[0], d[1], d[2]) });
    }
    out.sort((p, q) => p.dist - q.dist);
    return out.length > MAX_OCCLUDERS ? out.slice(0, MAX_OCCLUDERS) : out;
  }

  function ensureMesh(it) {
    if (it.mesh) return;
    const a = it.radiiAu[0];
    it.material = createBodyMaterial(it.body, it.surface, [1, it.radiiAu[1] / a, it.radiiAu[2] / a]);
    it.mesh = new THREE.Mesh(sphere, it.material);
    it.mesh.name = `scenic-${it.body.id}`;
    it.mesh.frustumCulled = false; // positions are focus-relative and huge ranges make the bounds unreliable
    group.add(it.mesh);
  }

  function update(fc) {
    const on = fc.look === 'scenic';
    if (group.visible !== on) { group.visible = on; for (const p of plugins) p.setVisible?.(on); }
    if (!on) return;
    const { jd, F, camPos, pxPerRad } = fc;
    // Meter the view and step the adaptation: "auto" follows the sunlight where the camera looks (so Neptune is as
    // well exposed as Earth), "true sunlight" keeps the one exposure that is right at Earth. Stars and the Milky Way
    // fade (uGlareDim) when a bright surface or the Sun fills the view.
    const ex = exposure.update(fc, { items, sunPos: [-F[0], -F[1], -F[2]] });
    setExposure(ex.exposure);
    shared.uGlareDim.value = ex.glareDim;
    // a point of light is brightened by the glare's exposure, not the full one, so the Sun, worlds seen as points
    // and the stars keep their order of brightness wherever the camera is
    const pointGain = -2.5 * Math.log10(Math.max(ex.glareExposure, 1e-12));
    let n = 0;
    for (const it of items.values()) {
      const e = it.e;
      const rel = e.rel;
      const a = it.radiiAu[0];
      const px = (a / Math.max(e.camDist, 1e-12)) * pxPerRad;
      it.px = px;
      // heliocentric position -> direction and distance to the Sun
      const hx = rel[0] + F[0], hy = rel[1] + F[1], hz = rel[2] + F[2];
      const dSun = Math.hypot(hx, hy, hz) || 1e-9;
      it.sunDist = dSun;
      it.sunDir = [-hx / dSun, -hy / dSun, -hz / dSun];
      it.disc = e.visible && px >= DISC_MIN_PX;
      if (it.disc) {
        ensureMesh(it);
        const f = getBodyFrame(it.body.id, jd);
        it.frame = f;
        basis.makeBasis(ax.fromArray(f.x), ay.fromArray(f.y), az.fromArray(f.z));
        it.mesh.quaternion.setFromRotationMatrix(basis);
        it.mesh.position.set(rel[0], rel[1], rel[2]);
        it.mesh.scale.set(it.radiiAu[0], it.radiiAu[1], it.radiiAu[2]);
        it.mesh.visible = true;
        const cam = [(camPos.x - rel[0]) / a, (camPos.y - rel[1]) / a, (camPos.z - rel[2]) / a];
        const level = px < LEVEL_PX[0] ? 0 : px < LEVEL_PX[1] ? 1 : 2;
        const id = it.body.id, lv = Math.min(level, quality.maxLevel);
        updateBodyMaterial(it.material, {
          body: it.body, surface: it.surface, jd,
          sunDirObj: [dot(f.x, it.sunDir), dot(f.y, it.sunDir), dot(f.z, it.sunDir)],
          sunIrr: 1 / (dSun * dSun),
          // the Sun's angular radius as seen from the body (radians): sets how soft shadow edges are
          sunAngRadius: Math.asin(Math.min(1, SUN_RADIUS_AU / dSun)),
          camPosObj: [dot(f.x, cam), dot(f.y, cam), dot(f.z, cam)],
          colorMap: maps.get(id, 'color', lv),
          /** any other layer of this body ('night', 'clouds', 'spec', 'height', ...), or null */
          getMap: (layer) => maps.get(id, layer, lv),
          mapInfo: (layer) => maps.info(id, layer),
          occluders: occludersOf(it),
          level: lv, px, quality,
        });
      } else if (it.mesh) it.mesh.visible = false;
      // point of light: every visible world below ~3 px (it blends into the disc as the disc grows)
      if (e.visible && px < 3) {
        const toCam = [camPos.x - rel[0], camPos.y - rel[1], camPos.z - rel[2]];
        const dc = Math.hypot(toCam[0], toCam[1], toCam[2]) || 1e-12;
        const phase = Math.acos(Math.max(-1, Math.min(1, dot(it.sunDir, toCam) / dc)));
        const mag = sphereMagnitude(a, it.surface.albedo, dSun, dc, phase) + pointGain;
        const look = pointLook(mag);
        const fade = px < DISC_MIN_PX ? 1 : Math.max(0, 1 - (px - DISC_MIN_PX) / (3 - DISC_MIN_PX));
        col.set(it.body.color).lerp(WHITE, 0.55);
        const k = look.intensity * fade;
        pPos[3 * n] = rel[0]; pPos[3 * n + 1] = rel[1]; pPos[3 * n + 2] = rel[2];
        pCol[3 * n] = col.r * k; pCol[3 * n + 1] = col.g * k; pCol[3 * n + 2] = col.b * k;
        // never smaller than the disc it stands in for, so it grows smoothly into the disc
        pSize[n] = Math.max(look.sizePx, px);
        n++;
      }
    }
    points.material.uniforms.uPixelRatio.value = renderer.getPixelRatio();
    pGeom.setDrawRange(0, n);
    pGeom.attributes.position.needsUpdate = true;
    pGeom.attributes.aColor.needsUpdate = true;
    pGeom.attributes.aSize.needsUpdate = true;
    const ctx = { items, maps, quality, group, sunPos: [-F[0], -F[1], -F[2]] };
    for (const p of plugins) p.update(fc, ctx);
    maps.endFrame();
  }

  return {
    update,
    maps,
    group,
    items,
    /** Register a feature module: { name, update(fc, ctx), setVisible?(on) }. */
    use(plugin) { plugins.push(plugin); plugin.setVisible?.(group.visible); return plugin; },
    plugins,
    /** True while something is still arriving or settling (maps loading, exposure adapting): keep redrawing. */
    busy: () => group.visible && (maps.stats().pending > 0 || plugins.some((p) => p.busy?.())),
    /** Quality level: { name, maxLevel (0 = 2K, 1 = 4K, 2 = 8K), ... }. */
    setQuality(q) {
      quality = { ...quality, ...q };
      maps.setMaxLevel(quality.maxLevel);
      if (quality.starLimitMag) sky.setLimitMag(quality.starLimitMag);
    },
    sky,
    /** For tests: which worlds are drawn as discs, the map statistics, the heliocentric position of a body. */
    debug: () => ({
      discs: [...items.values()].filter((i) => i.disc).map((i) => i.body.id), maps: maps.stats(), exposure: shared.uExposure.value,
      glareDim: shared.uGlareDim.value, exposureState: { ...exposure.state, sun: { ...exposure.state.sun } }, sun: sun.debug(),
    }),
    sun,
    atmospheres,
    positionOf: (id, jd) => getPosition(id, jd),
  };
}

const WHITE = new THREE.Color(1, 1, 1);
const NO_OCCLUDERS = Object.freeze([]);
