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
import { createExposure, DIM_LO, DIM_HI } from './exposure.js';
import { createSun } from './sun.js';
import { createAtmospheres, atmosphereUniforms } from './atmosphere.js';
import { createGround } from './ground.js';
import { ATMO_UNIFORMS_GLSL, ATMO_CORE_GLSL, ATMO_SURFACE_GLSL } from './glsl/atmoChunks.js';
import { atmosphereOf } from '../../data/atmospheres.js';
import { phaseRoughness } from '../../sim/skyview.js';

/** Below this apparent radius (pixels) a world is drawn as a point of light instead of a disc. */
export const DISC_MIN_PX = 1.4;
/** Above this apparent radius the point of light is gone and only the disc is drawn. */
const POINT_MAX_PX = 2.1;
/** At most this many shadow-casting neighbours are handed to a surface shader. */
export const MAX_OCCLUDERS = 8;
/** Map level by apparent radius in pixels: 2K below the first, 4K below the second, 8K above. */
const LEVEL_PX = [150, 330];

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
  const unit3 = (v) => { const n = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / n, v[1] / n, v[2] / n]; };
  /** @type {{name:string, update:(fc:Object, ctx:Object)=>void, setVisible?:(v:boolean)=>void}[]} */
  // exposure: what an eye or a camera would settle on for this view (exposure.js); the Sun and its glare (sun.js)
  const exposure = createExposure();
  const sun = createSun({ maps, exposure });
  // draw order: sky (-1000), points of light (1), rings (2), atmospheres (3), the Sun's glare (1000)
  const atmospheres = createAtmospheres();
  // the ground and sky of "View from here" (ground.js): it draws only while the view is from a world's surface, and
  // runs before the Sun so that the Sun is dimmed and reddened by the air it is seen through
  const ground = createGround({ maps, invalidate });
  const plugins = [sky, createRings({ maps }), ground, sun, atmospheres];
  let quality = { name: 'high', maxLevel: 2 };
  let lastVenusRadar = false;

  /**
   * Bodies that can throw a shadow on `it` (brief task 1.6: eclipses between a planet and its moons): the planet for
   * a moon, the moons for a planet. Each is { center: [x, y, z], radius } in the body's own axes, in units of its
   * equatorial radius; at most MAX_OCCLUDERS, nearest first.
   */
  function occludersOf(it, jdNow) {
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
      // the occluder's own spin axis (its flattening is about that axis), in this body's axes
      const oz = (o.disc && o.frame ? o.frame : getBodyFrame(id, jdNow)).z;
      out.push({
        id, center: [dot(f.x, d), dot(f.y, d), dot(f.z, d)], radius: o.radiiAu[0] / a, polarRadius: o.radiiAu[2] / a,
        pole: [dot(f.x, oz), dot(f.y, oz), dot(f.z, oz)], dist: Math.hypot(d[0], d[1], d[2]),
      });
    }
    out.sort((p, q) => p.dist - q.dist);
    return out.length > MAX_OCCLUDERS ? out.slice(0, MAX_OCCLUDERS) : out;
  }

  /**
   * The manifest record of a layer, with `meanLinear` (the map's mean linear luminance) worked out once from the
   * packed `meanSrgb`: the surface shader uses it to give the disc the world's true brightness.
   */
  function layerInfo(id, layer) {
    const L = maps.info(id, layer);
    if (L && L.meanLinear === undefined) {
      const c = L.meanSrgb;
      const lin = (v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
      L.meanLinear = Array.isArray(c) ? 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]) : null;
    }
    return L;
  }

  function ensureMesh(it) {
    if (it.mesh) return;
    const a = it.radiiAu[0];
    // A world with air whose ground can be seen (Earth, Mars, Pluto, Triton): the surface shader lights its ground
    // through the atmosphere model and draws the air in front of itself, which is exact and has no seam; the
    // atmosphere shell then only draws what the globe does not cover. Not at Low quality (it costs a few
    // milliseconds a frame): there the shell does the whole job in one cheaper pass. The choice is made when the
    // world is first drawn.
    const air = quality.name !== 'low' && atmosphereOf(it.body.id) && !atmosphereOf(it.body.id).hidesSurface ? atmosphereUniforms(it.body.id, a * AU_KM) : null;
    const opts = air ? { atmosphere: { uniforms: air, glsl: ATMO_UNIFORMS_GLSL + ATMO_CORE_GLSL + ATMO_SURFACE_GLSL } } : undefined;
    it.material = createBodyMaterial(it.body, it.surface, [1, it.radiiAu[1] / a, it.radiiAu[2] / a], opts);
    it.mesh = new THREE.Mesh(sphere, it.material);
    it.mesh.name = `scenic-${it.body.id}`;
    it.mesh.frustumCulled = false; // positions are focus-relative and huge ranges make the bounds unreliable
    group.add(it.mesh);
  }

  function update(fc) {
    lastVenusRadar = !!fc.venusRadar;
    const on = fc.look === 'scenic';
    if (group.visible !== on) { group.visible = on; for (const p of plugins) p.setVisible?.(on); }
    if (!on) return;
    const { jd, F, camPos, pxPerRad } = fc;
    // Meter the view and step the adaptation: "auto" follows the sunlight where the camera looks (so Neptune is as
    // well exposed as Earth), "true sunlight" keeps the one exposure that is right at Earth. Stars and the Milky Way
    // fade (uGlareDim) when a bright surface or the Sun fills the view.
    // standing on a world, the exposure is the one the ground plugin worked out for the place last frame (lit
    // ground, overcast, eclipse, night), never so high that the sky in view burns out
    const placeMeter = fc.beThere?.onSurface ? ground.meter() : null;
    // (under an opaque sky nothing in the sky can be burnt out, so the eye may open as far as the gloom asks)
    const ex = exposure.update(fc, { items, sunPos: [-F[0], -F[1], -F[2]], placeExposure: placeMeter?.exposure ?? null, placeFree: placeMeter?.kind === 'opaque' });
    setExposure(ex.exposure);
    // "View from here" on a world with air: the sky's own brightness hides the stars too (the ground plugin says by
    // how much, from the frame before), unless the user asked to see them anyway
    const there = fc.beThere ?? null;
    const skyDim = there?.onSurface ? ground.skyDim() : 0;
    shared.uGlareDim.value = there?.showStars ? 0 : Math.max(ex.glareDim, skyDim);
    // the world stood on is not drawn as a far-away globe: the ground plugin draws its ground and sky round the eye
    const hostId = there?.onSurface ? there.obs.host : null;
    // worlds seen as points of light fade in a bright day sky as the stars do
    const pointDay = there?.showStars ? 1 : 1 - 0.97 * skyDim;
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
      it.disc = e.visible && px >= DISC_MIN_PX && it.body.id !== hostId;
      /** apparent magnitude while the world is a point of light (null while it shows a disc or is not drawn) */
      it.mag = null;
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
        // Venus: the eye sees the cloud tops; the radar surface is an option (View menu)
        const colorLayer = id === 'venus' && fc.venusRadar && maps.has('venus', 'radar') ? 'radar' : 'color';
        updateBodyMaterial(it.material, {
          body: it.body, surface: it.surface, jd,
          // while a place is being picked on this world it is lit from the camera, like a map: every place on the
          // side you look at can be seen, day or night (the banner says so)
          sunDirObj: fc.globePick === id ? unit3([dot(f.x, cam), dot(f.y, cam), dot(f.z, cam)]) : [dot(f.x, it.sunDir), dot(f.y, it.sunDir), dot(f.z, it.sunDir)],
          sunIrr: 1 / (dSun * dSun),
          // the Sun's angular radius as seen from the body (radians): sets how soft shadow edges are
          sunAngRadius: Math.asin(Math.min(1, SUN_RADIUS_AU / dSun)),
          camPosObj: [dot(f.x, cam), dot(f.y, cam), dot(f.z, cam)],
          colorMap: maps.get(id, colorLayer, lv),
          /** any other layer of this body ('night', 'clouds', 'spec', 'height', ...), or null */
          getMap: (layer) => maps.get(id, layer, lv),
          mapInfo: (layer) => layerInfo(id, layer === 'color' ? colorLayer : layer),
          // (and no eclipse shadows then: its planet stands behind the camera, in the way of that pretend Sun)
          occluders: fc.globePick === id ? [] : occludersOf(it, jd),
          level: lv, px, quality,
        });
      } else if (it.mesh) it.mesh.visible = false;
      // point of light: every visible world too small for a disc; it fades out quickly once the disc takes over, so
      // the glow does not sit round a small crescent
      if (e.visible && px < POINT_MAX_PX && it.body.id !== hostId) {
        const toCam = [camPos.x - rel[0], camPos.y - rel[1], camPos.z - rel[2]];
        const dc = Math.hypot(toCam[0], toCam[1], toCam[2]) || 1e-12;
        const phase = Math.acos(Math.max(-1, Math.min(1, dot(it.sunDir, toCam) / dc)));
        // (the same brightness as the sky list gives: an airless, rough world away from full phase is much
        // fainter than a smooth ball; the Moon at half phase is an eleventh of the full Moon, not a third)
        if (it.rough == null) it.rough = phaseRoughness(it.body);
        const mag = sphereMagnitude(a, it.surface.albedo, dSun, dc, phase, it.rough) + pointGain;
        it.mag = mag - pointGain;
        const look = pointLook(mag);
        const fade = px < DISC_MIN_PX ? 1 : Math.max(0, 1 - (px - DISC_MIN_PX) / (POINT_MAX_PX - DISC_MIN_PX));
        col.set(it.body.color).lerp(WHITE, 0.55);
        const k = look.intensity * fade * pointDay;
        pPos[3 * n] = rel[0]; pPos[3 * n + 1] = rel[1]; pPos[3 * n + 2] = rel[2];
        pCol[3 * n] = col.r * k; pCol[3 * n + 1] = col.g * k; pCol[3 * n + 2] = col.b * k;
        // Far away, a point's size stands for its brightness (a star-like glow). As the world nears the size at
        // which its real disc is drawn, the glow shrinks to that disc's own size: otherwise the disc appears as a
        // dark pip inside a glow several times its width, and zooming OUT made a world grow and brighten.
        const u = Math.min(1, Math.max(0, (px - 0.25) / (DISC_MIN_PX - 0.25)));
        let sizePx = look.sizePx + (Math.max(px, 0.9) - look.sizePx) * u * u * (3 - 2 * u);
        // and a moon beside its planet's small disc is never a blob bigger than a third of that disc
        if (it.body.type === 'moon') {
          const p = items.get(it.body.parent);
          const ppx = p ? (p.radiiAu[0] / Math.max(p.e.camDist, 1e-12)) * pxPerRad : 0;
          if (ppx >= DISC_MIN_PX) sizePx = Math.min(sizePx, Math.max(0.9, 0.34 * ppx));
        }
        // never smaller than the disc it stands in for, so it grows smoothly into the disc
        pSize[n] = Math.max(sizePx, px);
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
    // Standing on a world: sunlit ground in view hides the stars as a bright sky does (this is what blanks them by
    // day on the Moon), and with the Sun below the horizon only the sky and the ground count. The uniforms are read
    // when the frame is drawn, so setting them here still takes effect this frame.
    const gm = there?.onSurface ? ground.meter() : null;
    if (gm) {
      // (an eye on sunlit ground is adapted to the ground all round it, not only to the part in the picture: count
      // at least a third of the surroundings as ground, so that looking up at a black day sky shows no stars)
      const bright = Math.max(gm.groundFraction ?? 0, 0.35) * Math.min(1, 4 * (gm.ground ?? 0) * shared.uExposure.value);
      const t = Math.min(1, Math.max(0, (bright - DIM_LO) / (DIM_HI - DIM_LO)));
      const groundDim = t * t * (3 - 2 * t);
      // By day on any ground, the stars are out of sight: sunlit ground all round the eye, whatever its colour,
      // leaves it far too bright-adapted (they were plain from dark Phobos and Ceres at midday, and gone from the
      // Moon). "Day" is any real part of the Sun's disc above the horizon and not hidden by an eclipse.
      const day = Math.min(1, 6 * (gm.sunUp ?? 0) * ((gm.sunlight ?? 0) / Math.max(gm.open ?? 1, 1e-12)));
      shared.uGlareDim.value = there.showStars ? 0 : Math.max(gm.sunUp > 0 ? shared.uGlareDim.value : 0, ground.skyDim(), groundDim, day);
    }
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
    /** The ground-and-sky plugin of "View from here". */
    ground,
    /** Whether Venus is being shown by radar (for the inspector's provenance note). */
    venusRadar: () => lastVenusRadar,
    positionOf: (id, jd) => getPosition(id, jd),
  };
}

const WHITE = new THREE.Color(1, 1, 1);
const NO_OCCLUDERS = Object.freeze([]);
