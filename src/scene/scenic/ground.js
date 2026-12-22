// Standing on a world (brief stage 2, tasks 2.3 to 2.5): the sky seen from inside the air, and the local ground with
// the horizon in the right place. A plugin of the scenic look:
//
//   const ground = createGround({ maps, invalidate });
//   plugins = [sky, rings, ground, sun, atmospheres];     // BEFORE sun: see THE SUN below
//
// It draws nothing unless fc.beThere?.onSurface. Then the camera is at the scene's origin, the origin is the observer
// (fc.beThere.obs: host world, latitude, longitude, altitude, eye height, and the local axes east / north / up as
// unit vectors in scene axes), and this module draws two full-screen passes around it:
//
//   1. THE SKY, in front of everything the other plugins have drawn (stars, Milky Way, the Sun's disc, planets and
//      moons), by the kind of sky the world has (skyKind() in groundMath.js):
//        'air'     Earth, Mars, Pluto, Triton: the scattering integral of the atmosphere model (atmosphere.js,
//                  glsl/atmoMath.js) along every line of sight, from an eye inside the air. It adds the sky's own
//                  light and dims what is behind it.
//        'opaque'  Venus, Titan: an even overcast in the colour that filters down. Nothing behind it is seen.
//        'none'    airless worlds, and Venus or Titan with "clear the haze (not real)": no sky pass at all.
//   2. THE GROUND, in front of everything: a sphere of the world's radius under the eye, so the horizon lies at the
//      right distance and dips by the right angle (a small moon's is visibly close and curved). The dip is the
//      observer's own (obs.dipDeg), so the picture agrees with the panel's list and its sunrise times. Its colour comes
//      from the world's map at each spot when the edition has one, otherwise from the world's own tint; its stones,
//      craters and undulation are generated. IT IS ILLUSTRATIVE and info() says so. It is lit by the real Sun (by as
//      much of its disc as is above the horizon, less what an eclipse hides), by the sky, and by the brightest world
//      in the sky (Earthshine, Jupiter-shine); with air, distant ground fades into the colour of the horizon.
//
// ALL OF IT IS LOCAL (brief 2.3). The shaders work in the observer's own axes, in metres from the eye; nothing on
// the ground is ever a large number. The geometry and the lighting arithmetic are in groundMath.js (plain
// JavaScript, tested in Node), the GLSL in glsl/groundChunks.js.
//
// BLENDING, and what it approximates. Every scenic shader writes tone-mapped, display-encoded colour, and a WebGL
// blend cannot read the picture. The sky pass blends  result = c + k x picture:
//   c = exactly what an empty sky should show, so the sky's own colour and brightness are exact;
//   k = one grey number per pixel for "how much of what is behind survives", chosen so that a thing of middling
//       brightness behind the air (a moon in a day sky, a star) comes out right. Brighter or fainter things are a
//       little off, and the dimming is grey: a moon low in the sky is dimmed but not reddened.
// The Sun is the one thing that must redden, and it does, by another road: see next.
//
// THE SUN. update() puts into fc.sunExtinction what is left of the Sun's light when it reaches the eye, per colour
// (the air along the line to its centre, times the fraction of its disc above the horizon; zero under an opaque
// sky). That is the hook sun.js already has: it dims and reddens the disc and, in proportion, the glare round it.
// So this plugin must run BEFORE sun in the plugin list. (If it runs after, the Sun's disc and glare are simply
// neither dimmed nor reddened; the ground still hides them below the horizon, and an opaque sky still covers them.)
//
// DRAW ORDER (all in the transparent queue, no depth test):
//   sky with air 900       after every world, point of light, ring and atmosphere shell; before the Sun's glare
//   Sun's glare  1000      (sun.js) a lens effect: it lies over the sky, already dimmed through fc.sunExtinction
//   overcast     1001      after the glare, so nothing whatever shows through an opaque sky
//   ground       1002      last: it covers the Sun's disc and glare, stars and worlds below the true horizon
// The app's own marks (selection rings, ship markers, lines: draw orders up to 22) come before the sky as well, so by
// day they are dimmed like anything else behind the air, and the ground hides them below the horizon. createGround
// takes other orders ({ orders }) if that is not wanted.
// The coordinator hides the host world's own globe and its outside-view atmosphere shell while this draws.
//
// EXPOSURE. The shaders use the shared uExposure like every other. What the code that owns the exposure needs to
// know is in meter(): the light on the ground, the brightness of the sky in view, and a suggested exposure.
import * as THREE from 'three';
import { AU_KM } from '../../astro/constants.js';
import { getBodyFrame } from '../../sim/ephemeris.js';
import { sharedUniforms, TONEMAP_GLSL, SUN_RADIUS_AU, SUN_DISC_RADIANCE } from './lighting.js';
import { LONLAT_GLSL } from './geometry.js';
import { atmosphereWorld } from './atmosphere.js';
import { ATMO_UNIFORMS_GLSL, ATMO_CORE_GLSL } from './glsl/atmoChunks.js';
import { sunVisibility } from './glsl/eclipse.js';
import { albedoColor } from './glsl/procedural.js';
import { SUN_TINT, LIMB_U, LIMB_V } from './sun.js';
import {
  GROUND_VERT, GROUND_SHARED_GLSL, GROUND_SKY_GLSL, GROUND_SKY_MAIN, GROUND_OVERCAST_MAIN, GROUND_DETAIL_GLSL, GROUND_MAIN,
} from './glsl/groundChunks.js';
import {
  EYE_HEIGHT_M, OPAQUE_SKIES, horizon, sunAboveHorizon, skyKind, skyIntegrate, sunTransmittance, groundAir, overcastLight,
  overcastSky, overcastFog, worldshine, skyDimOf, meterSky, exposureBoost, groundLook, groundNote, groundSeed, luminance,
} from './groundMath.js';

/**
 * Per quality level: steps of the sky integral along each line of sight (as atmosphere.js), and whether stones throw
 * shadows (a second search of the stones, toward the Sun).
 */
export const GROUND_QUALITY = { low: { skySteps: 6, shadows: false }, medium: { skySteps: 10, shadows: true }, high: { skySteps: 16, shadows: true } };
/** Draw orders: see DRAW ORDER at the top of this file. */
export const GROUND_ORDERS = { sky: 900, overcast: 1001, ground: 1002 };
/**
 * Display level (linear, 0..1) of the "thing of middling brightness" the sky's blend is exact for: about what the
 * Moon's disc, a planet or a bright star shows as at a correct exposure.
 */
const MID_GREY = 0.15;
/** meter(): the sky in view is not to be shown brighter than this on average (linear, 1 = white). */
const SKY_KEY = 0.3;
/** meter(): nor the glow beside a Sun that is in the frame (GLOW_AT from its centre, radians) brighter than this. */
const GLOW_KEY = 0.9;
/**
 * meter(): by day an eye, like a camera, also adapts to what it is looking at. A frame that would come out darker
 * than this on average (open sea under a noon sky, dark rock under a black one) is opened up for, by at most
 * SCENE_OVER. Without it, noon over the ocean looked like dusk.
 */
const SCENE_KEY = 0.2;
const SCENE_OVER = 2;
const GLOW_AT = 5 * Math.PI / 180;
/** meter(): in a low Sun the eye adapts to things that face it; they count for this share of a card facing the Sun. */
const LOW_SUN_SHARE = 0.3;
/** A map's brightness when its manifest record does not say (the value bodyMaterial.js uses). */
const DEFAULT_MAP_GAIN = 1.25;
/** Where the view is metered: the centre and four points half-way to the corners (in units of the half-view). */
const METER_POINTS = [[0, 0], [0.5, 0.5], [-0.5, 0.5], [0.5, -0.5], [-0.5, -0.5]];

const DEG = Math.PI / 180;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const ZERO = Object.freeze([0, 0, 0]);
const v3 = () => ({ value: new THREE.Vector3() });

/** Names of the atmosphere model's uniforms (ATMO_UNIFORMS_GLSL): copied from the host world's set when it changes. */
const ATMO_KEYS = ['uAtmoColumns', 'uAtmoMs', 'uAtmoColScale', 'uAtmoShape', 'uAtmoLayer', 'uAtmoBetaR', 'uAtmoBetaMs', 'uAtmoBetaMsS',
  'uAtmoBetaMeS', 'uAtmoBetaLs', 'uAtmoBetaLsS', 'uAtmoBetaLeS', 'uAtmoG', 'uAtmoBack'];

let blank = null;
function blankTexture() {
  if (!blank) { blank = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); blank.needsUpdate = true; }
  return blank;
}

/** Mean linear luminance of a map from its manifest record (as layerInfo() of scenic/index.js works it out). */
function meanLinearOf(info) {
  const c = info?.meanSrgb;
  if (!Array.isArray(c)) return null;
  const lin = (v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
  return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
}

/**
 * The ground-and-sky plugin of the scenic look.
 * @param {{maps?:{get:Function, has:Function, info:Function}|null, invalidate?:()=>void,
 *   orders?:{sky?:number, overcast?:number, ground?:number}}} [deps]
 *   maps: the map manager of the scenic module (null or absent: the light edition's look).
 *   invalidate: the renderer's "draw again" call. It is part of the plugin contract; nothing here arrives late (the
 *   maps are the map manager's business, and it already asks for a redraw when one lands), so it is never called.
 *   orders: other draw orders than GROUND_ORDERS, should the scene need them (see DRAW ORDER at the top).
 * @returns {{name:string, group:THREE.Group, update:(fc:Object, ctx:Object)=>void, setVisible:(v:boolean)=>void,
 *   busy:()=>boolean, skyDim:()=>number, info:()=>Object|null, meter:()=>Object|null, sunExtinction:()=>number[]|null,
 *   debug:()=>Object|null, meshes:{sky:THREE.Mesh, overcast:THREE.Mesh, ground:THREE.Mesh}, dispose:()=>void}}
 */
export function createGround({ maps = null, orders = {} } = {}) {
  const order = { ...GROUND_ORDERS, ...orders };
  const group = new THREE.Group();
  group.name = 'scenic-ground';

  // one triangle that covers the screen
  const tri = new THREE.BufferGeometry();
  tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));

  // uniforms the passes share
  const common = {
    ...sharedUniforms(),
    uLocal: { value: new THREE.Matrix3() },
    uGeom: { value: new THREE.Vector4(6371000, EYE_HEIGHT_M, 0, 0.0046) },
    uSunL: v3(),
  };
  const head = `#include <common>\n${TONEMAP_GLSL}\n`;
  const pass = { transparent: true, depthTest: false, depthWrite: false };

  const atmoUniforms = { uAtmoSunAngR: { value: 0.0046 } };
  for (const k of ATMO_KEYS) atmoUniforms[k] = { value: null };
  atmoUniforms.uAtmoColumns.value = blankTexture();
  atmoUniforms.uAtmoMs.value = blankTexture();
  const skyMaterial = new THREE.ShaderMaterial({
    name: 'scenic-ground-sky',
    vertexShader: GROUND_VERT,
    fragmentShader: `${head}${ATMO_UNIFORMS_GLSL}${ATMO_CORE_GLSL}${GROUND_SHARED_GLSL}${GROUND_SKY_GLSL}${GROUND_SKY_MAIN}`,
    uniforms: {
      ...common, ...atmoUniforms,
      uSky: { value: new THREE.Vector4(0, 1, MID_GREY, 0) },
      uSkySteps: { value: 16 },
      uSunExt: { value: new THREE.Vector3(1, 1, 1) },
      uSunTint: { value: new THREE.Vector3(...SUN_TINT) },
      uLimbU: { value: new THREE.Vector3(...LIMB_U) },
      uLimbV: { value: new THREE.Vector3(...LIMB_V) },
      uSunDiscRadiance: { value: SUN_DISC_RADIANCE },
    },
    ...pass,
    // result = c + (1 - alpha) x picture; the canvas's own alpha is left alone
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  });
  const overcastMaterial = new THREE.ShaderMaterial({
    name: 'scenic-ground-overcast',
    vertexShader: GROUND_VERT,
    fragmentShader: `${head}${GROUND_SHARED_GLSL}${GROUND_OVERCAST_MAIN}`,
    uniforms: { ...common, uOvercast: v3() },
    ...pass,
    blending: THREE.NoBlending,
  });
  const groundMaterial = new THREE.ShaderMaterial({
    name: 'scenic-ground',
    vertexShader: GROUND_VERT,
    fragmentShader: `${head}${LONLAT_GLSL}${GROUND_SHARED_GLSL}${GROUND_DETAIL_GLSL}${GROUND_MAIN}`,
    uniforms: {
      ...common,
      uSeed: { value: new THREE.Vector2() },
      uLook: { value: new THREE.Vector4(1, 0, 0.6, 1) },
      uLook2: { value: new THREE.Vector4(1, 0.8, 0, 0) },
      uTint: { value: new THREE.Vector3(0.2, 0.2, 0.2) },
      uColorMap: { value: blankTexture() }, uHasMap: { value: 0 }, uMapGain: { value: DEFAULT_MAP_GAIN },
      uWaterMap: { value: blankTexture() }, uHasWater: { value: 0 },
      uBodyUp: { value: new THREE.Vector3(0, 0, 1) },
      uBodyLocal: { value: new THREE.Matrix3() },
      uDirect: v3(), uAmbient: v3(), uShine: v3(), uShineL: { value: new THREE.Vector3(0, 0, 1) },
      uHazeExt: v3(), uHazeR: v3(), uHazeM: v3(), uHazeC: v3(), uHazeG: v3(), uHazeBack: { value: new THREE.Vector2() },
      uSkyMean: v3(),
    },
    ...pass,
    // the horizon's edge is one pixel soft: plain "over" blending with the coverage as alpha
    blending: THREE.NormalBlending,
  });

  const mk = (name, material, renderOrder) => {
    const mesh = new THREE.Mesh(tri, material);
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.renderOrder = renderOrder;
    mesh.visible = false;
    group.add(mesh);
    return mesh;
  };
  const skyMesh = mk('scenic-ground-sky', skyMaterial, order.sky);
  const overcastMesh = mk('scenic-ground-overcast', overcastMaterial, order.overcast);
  const groundMesh = mk('scenic-ground', groundMaterial, order.ground);

  let shown = true, added = false;
  /** What was drawn last frame (null when nothing): read by info(), meter(), skyDim(), debug(). */
  let state = null;
  let skyCacheKey = '', skyMean = [0, 0, 0];
  let lastKey = '';
  const occ = [];

  function off() {
    skyMesh.visible = overcastMesh.visible = groundMesh.visible = false;
    if (state) { state = null; lastKey = ''; }
  }

  /** Fraction of sunlight an eclipse leaves at the observer (the scene's origin): glsl/eclipse.js, in scene axes. */
  function eclipseAt(items, hostId, sunDir, sunAngR, dSun, jd) {
    occ.length = 0;
    for (const o of items.values()) {
      const r = o.e?.rel;
      if (!r || o.body.id === hostId) continue;
      const R = o.radiiAu[0];
      const t = dot(r, sunDir);
      if (t <= 0 || t >= dSun) continue;   // only what stands between the observer and the Sun
      const miss = Math.hypot(r[0] - t * sunDir[0], r[1] - t * sunDir[1], r[2] - t * sunDir[2]);
      if (miss > R + t * sunAngR * 1.05) continue;
      // a flattened planet's shadow has a flattened edge: give its spin axis
      const flat = o.radiiAu[2] < R * 0.998;
      occ.push({ center: r, radius: R, polarRadius: o.radiiAu[2], pole: flat ? getBodyFrame(o.body.id, jd).z : undefined });
    }
    return occ.length ? sunVisibility(ZERO, sunDir, sunAngR, occ) : 1;
  }

  /**
   * The world that lights the ground most after the Sun (Earth over the Moon, Jupiter over Europa): its direction in
   * local axes and the radiance of a white surface facing it.
   */
  function brightestWorld(items, hostId, axes, dipRad, air, heightM) {
    let best = 0, dir = null;
    for (const o of items.values()) {
      const r = o.e?.rel;
      if (!r || o.body.id === hostId) continue;
      const dist = Math.hypot(r[0], r[1], r[2]);
      if (!(dist > 0)) continue;
      const cosPhase = -dot(o.sunDir, r) / dist;   // Sun - world - observer
      let e = worldshine(o.surface?.albedo ?? 0.2, o.radiiAu[0], o.sunDist, dist, Math.acos(clamp(cosPhase, -1, 1)));
      if (e <= best) continue;
      const up = dot(r, axes.up) / dist;
      // fades out as the world sets (half a degree is near enough for anything big enough to matter)
      e *= clamp((Math.asin(clamp(up, -1, 1)) + dipRad) / 0.01 + 0.5, 0, 1);
      if (e <= best) continue;
      best = e;
      dir = [dot(r, axes.east) / dist, dot(r, axes.north) / dist, up];
    }
    if (!dir) return { dir: [0, 0, 1], light: [0, 0, 0] };
    // through the air it is dimmed like anything else in the sky
    const T = air ? sunTransmittance(air.model, air.luts, heightM, dir[2]) : [1, 1, 1];
    return { dir, light: T.map((x) => x * best) };
  }

  function update(fc, ctx) {
    if (!added) { ctx.group.add(group); added = true; }
    const bt = fc.beThere ?? null, obs = bt?.obs ?? null;
    const it = obs?.host ? ctx.items.get(obs.host) : null;
    if (!shown || !bt?.onSurface || !obs?.axes || !it) { off(); return; }
    const host = obs.host;
    const kind = skyKind(host, !!bt.clearHaze);
    const q = GROUND_QUALITY[ctx.quality?.name] ?? GROUND_QUALITY.high;

    // ---- the place: a sphere under the eye, and the eye's height above it
    const eqKm = it.radiiAu[0] * AU_KM;
    const refM = (obs.hostRadiusKm > 0 ? obs.hostRadiusKm : eqKm) * 1000;   // the world's reference surface, under the observer
    const heightM = Math.max((Number(obs.altKm) || 0) * 1000, 0);          // the eye above it (observer.js: altKm includes the eye's own height)
    let eyeM = obs.eyeM > 0 ? obs.eyeM : EYE_HEIGHT_M, radiusM;
    const dip = Number(obs.dipDeg) * DEG;
    if (dip > 0 && dip < 1.5) {
      // The observer says how far the horizon lies below level (obs.dipDeg): the panel's list of what is up, and the
      // times of sunrise and sunset, go by it, so the picture must too. Draw the one sphere about the world's centre
      // that has its horizon there. (As observer.js works the dip out, a place given an altitude is seen from that
      // height above the reference surface, as from a mast; a place in a hollow stands on ground that much lower.)
      const centreM = refM + (Number(obs.altKm) || 0) * 1000;             // the eye's distance from the world's centre
      eyeM = Math.max(2 * centreM * Math.sin(0.5 * dip) ** 2, 1e-3);      // centreM (1 - cos dip), without losing its digits
      radiusM = centreM - eyeM;
    } else {
      // no dip given: the eye stands eyeM above ground that lies altKm (less the eye's height) above the reference surface
      radiusM = refM + (Number(obs.altKm) || 0) * 1000 - eyeM;
    }
    radiusM = Math.max(radiusM, 1);
    const hz = horizon(radiusM, eyeM);
    const axes = obs.axes, E = axes.east, N = axes.north, U = axes.up;

    // ---- the Sun from here
    const sp = ctx.sunPos, dSun = Math.hypot(sp[0], sp[1], sp[2]) || 1e-9;
    const sunScene = [sp[0] / dSun, sp[1] / dSun, sp[2] / dSun];
    const sunL = [dot(sunScene, E), dot(sunScene, N), dot(sunScene, U)];
    const sunAngR = Math.asin(Math.min(1, SUN_RADIUS_AU / dSun));
    const open = 1 / (dSun * dSun);                               // unobstructed sunlight at this distance
    const eclipse = eclipseAt(ctx.items, host, sunScene, sunAngR, dSun, fc.jd);
    const sunlight = open * eclipse;
    const sunUp = sunAboveHorizon(Math.asin(clamp(sunL[2], -1, 1)), hz.dipRad, sunAngR);

    // ---- light and air, by the kind of sky
    let direct = [sunlight, sunlight, sunlight], ambient = [0, 0, 0], sunExt = null, air = null;
    const haze = { ext: [0, 0, 0], rayleigh: [0, 0, 0], mie: [0, 0, 0], even: [0, 0, 0], g: [0, 0, 0], back: [0, 0] };
    let skyNow = [0, 0, 0], overcast = null;
    if (kind === 'air') {
      const world = atmosphereWorld(host, eqKm);
      air = { model: world.model, luts: world.luts };
      const m = world.model;
      const T = sunTransmittance(m, world.luts, heightM, sunL[2]);
      sunExt = [T[0] * sunUp, T[1] * sunUp, T[2] * sunUp];
      // the air between the eye and the ground is taken at the height half-way between them (exact for an eye two
      // metres up; from a great height the air's thinning along the line of sight is averaged, not followed)
      const ga = groundAir(m, world.luts, { heightM: Math.max(heightM - 0.5 * eyeM, 0), sunMu: sunL[2], sunlight, sunAngR, sunUp: 1 });
      direct = ga.direct; ambient = ga.ambient;
      Object.assign(haze, ga.haze, { g: m.g, back: [m.gBack, m.backW] });
      const su = skyMaterial.uniforms;
      if (su.uAtmoColumns.value !== world.uniforms.uAtmoColumns.value) for (const k of ATMO_KEYS) su[k].value = world.uniforms[k].value;
      su.uAtmoSunAngR.value = sunAngR;
      su.uSky.value.set(heightM / (m.radiusKm * 1000), sunlight, MID_GREY, 0);
      // deep night: no air in sight is lit, and the integral is skipped
      su.uSkySteps.value = sunL[2] < world.nightCos ? 0 : q.skySteps;
      su.uSunExt.value.set(Math.max(sunExt[0], 1e-9), Math.max(sunExt[1], 1e-9), Math.max(sunExt[2], 1e-9));
      // the sky away from the Sun, for skyDim() and for what water mirrors (only when the Sun has moved)
      const key = `${host}|${Math.round(heightM)}|${sunL[2].toFixed(5)}|${sunlight.toPrecision(4)}`;
      if (key !== skyCacheKey) { skyCacheKey = key; skyMean = meterSky(m, world.luts, { heightM, sunMu: sunL[2], sunlight, sunAngR }); }
      skyNow = skyMean;
    } else if (kind === 'opaque') {
      const o = OPAQUE_SKIES[host];
      if (o.fromModel) { const world = atmosphereWorld(host, eqKm); air = { model: world.model, luts: world.luts }; }
      overcast = overcastLight(host, sunL[2], sunlight, air);
      direct = [0, 0, 0];
      ambient = overcast;
      haze.ext = overcastFog(host, air);
      haze.even = overcast.map((x) => x * overcastSky(0));
      skyNow = overcast.map((x) => x * overcastSky(0.5));
      sunExt = [0, 0, 0];
      overcastMaterial.uniforms.uOvercast.value.fromArray(overcast);
      air = null;
    } else if (sunUp < 1) {
      sunExt = [sunUp, sunUp, sunUp];
    }
    // the hook of sun.js: dims and reddens the Sun's disc and its glare (this plugin runs before sun)
    if (sunExt) fc.sunExtinction = sunExt;

    const shine = kind === 'opaque' ? { dir: [0, 0, 1], light: [0, 0, 0] } : brightestWorld(ctx.items, host, axes, hz.dipRad, air, heightM);

    // ---- uniforms of the place
    common.uLocal.value.set(E[0], N[0], U[0], E[1], N[1], U[1], E[2], N[2], U[2]);
    common.uGeom.value.set(radiusM, eyeM, hz.dipRad, sunAngR);
    common.uSunL.value.fromArray(sunL);

    // ---- the ground: what it is made of
    const gu = groundMaterial.uniforms;
    const opaqueWorld = OPAQUE_SKIES[host] ?? null;   // its maps show cloud or haze, never the ground
    const lv = ctx.quality?.maxLevel ?? 2;
    const useMap = !opaqueWorld && !!maps?.has?.(host, 'color');
    const tex = useMap ? maps.get(host, 'color', lv) : null;
    const placeKey = `${host}|${obs.lat}|${obs.lon}|${useMap}`;
    if (placeKey !== lastKey) {
      lastKey = placeKey;
      const look = groundLook(it.surface, host, { hasMap: useMap });
      gu.uLook.value.set(look.stones, look.craters, look.mottle, look.undulation);
      gu.uLook2.value.set(look.grain, look.stoneTone, look.water, 0);
      gu.uTint.value.fromArray(opaqueWorld ? opaqueWorld.groundAlbedo : albedoColor(it.body, it.surface));
      gu.uSeed.value.fromArray(groundSeed(host, obs.lat ?? 0, obs.lon ?? 0));
      if (useMap) {
        // as bodyMaterial.js: a map whose mean brightness is known is scaled so the world has its true albedo
        const s = it.surface, info = maps.info(host, 'color');
        const target = s.albedo / (s.lunar + (1 - s.lunar) * (2 / (3 + s.limbDarken)));
        const mean = meanLinearOf(info);
        const auto = mean > 0 ? clamp(Math.min(1, target) / mean, 0.4, 4) : DEFAULT_MAP_GAIN;
        gu.uMapGain.value = s.mapGain ?? info?.gain ?? auto;
      }
    }
    gu.uLook2.value.w = q.shadows ? 1 : 0;
    gu.uColorMap.value = tex ?? blankTexture();
    gu.uHasMap.value = tex ? 1 : 0;
    const waterTex = useMap && maps.has(host, 'spec') ? maps.get(host, 'spec', lv) : null;
    gu.uWaterMap.value = waterTex ?? blankTexture();
    gu.uHasWater.value = waterTex ? 1 : 0;
    // the place in the world's own axes, for the map: its direction from the centre, and the local axes
    const f = getBodyFrame(host, fc.jd);
    const toBody = (v) => [dot(f.x, v), dot(f.y, v), dot(f.z, v)];
    const eB = toBody(E), nB = toBody(N), uB = toBody(U);
    gu.uBodyLocal.value.set(eB[0], nB[0], uB[0], eB[1], nB[1], uB[1], eB[2], nB[2], uB[2]);
    if (Number.isFinite(obs.lat) && Number.isFinite(obs.lon)) {
      const la = obs.lat * DEG, lo = obs.lon * DEG;
      gu.uBodyUp.value.set(Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la));
    } else gu.uBodyUp.value.fromArray(uB);

    // ---- the ground: how it is lit
    gu.uDirect.value.fromArray(direct);
    gu.uAmbient.value.fromArray(ambient);
    gu.uShine.value.fromArray(shine.light);
    gu.uShineL.value.fromArray(shine.dir);
    gu.uHazeExt.value.fromArray(haze.ext);
    gu.uHazeR.value.fromArray(haze.rayleigh);
    gu.uHazeM.value.fromArray(haze.mie);
    gu.uHazeC.value.fromArray(haze.even);
    gu.uHazeG.value.fromArray(haze.g);
    gu.uHazeBack.value.fromArray(haze.back);
    gu.uSkyMean.value.fromArray(skyNow);

    skyMesh.visible = kind === 'air';
    overcastMesh.visible = kind === 'opaque';
    groundMesh.visible = true;

    // ---- metering: the light on the ground, and the sky in view
    const facing = luminance(direct) * sunUp, other = luminance(ambient) + luminance(shine.light) * Math.max(shine.dir[2], 0);
    const white = facing * Math.max(sunL[2], 0) + other;
    // what the eye adapts to: a level card, but in a low Sun the slopes and stones that face it, which are lit in full
    const lit = facing * Math.max(sunL[2], LOW_SUN_SHARE) + other;
    const soil = luminance(gu.uTint.value.toArray());
    let viewSum = 0, viewSky = 0, nSky = 0, viewGlow = 0, groundFraction = 0.5;
    const cam = fc.camera, me = cam?.matrixWorld?.elements;
    const skyLit = kind === 'air' && skyMaterial.uniforms.uSkySteps.value > 0;
    const skyAt = (mu, dds) => luminance(skyIntegrate(air.model, air.luts, { h: heightM / (air.model.radiusKm * 1000), mu, muS: sunL[2], dds, n: 8, sunAngR }).L) * Math.PI * sunlight;
    if (me && cam.isPerspectiveCamera) {
      const tanV = Math.tan((cam.fov * DEG) / 2) / (cam.zoom || 1), tanH = tanV * cam.aspect;
      // how much of the frame the ground fills: where the horizon crosses it (the camera is held level, not rolled)
      const pitch = Math.asin(clamp(-(me[8] * U[0] + me[9] * U[1] + me[10] * U[2]), -1, 1));
      const below = pitch + hz.dipRad;
      groundFraction = Math.abs(below) >= Math.PI / 2 - 1e-6 ? (below < 0 ? 1 : 0) : clamp(0.5 - (0.5 * Math.tan(below)) / tanV, 0, 1);
      for (const [px, py] of METER_POINTS) {
        const a = px * tanH, b = py * tanV;
        const ds = [a * me[0] + b * me[4] - me[8], a * me[1] + b * me[5] - me[9], a * me[2] + b * me[6] - me[10]];
        const len = Math.hypot(ds[0], ds[1], ds[2]) || 1;
        const d = [dot(ds, E) / len, dot(ds, N) / len, dot(ds, U) / len];
        if (Math.asin(clamp(d[2], -1, 1)) < -hz.dipRad) { viewSum += soil * white; continue; }
        const y = skyLit ? skyAt(d[2], dot(d, sunL)) : kind === 'opaque' ? luminance(overcast) * overcastSky(d[2]) : 0;
        viewSum += y; viewSky += y; nSky++;
      }
      // the glow beside the Sun, when the Sun is up and in the frame or just outside it: the brightest sky there is
      const sz = -(sunScene[0] * me[8] + sunScene[1] * me[9] + sunScene[2] * me[10]);
      if (skyLit && sunUp > 0 && sz > 0) {
        const nx = Math.abs(sunScene[0] * me[0] + sunScene[1] * me[1] + sunScene[2] * me[2]) / (sz * tanH);
        const ny = Math.abs(sunScene[0] * me[4] + sunScene[1] * me[5] + sunScene[2] * me[6]) / (sz * tanV);
        const inFrame = clamp((1.6 - Math.max(nx, ny)) / 0.5, 0, 1);
        if (inFrame > 0) viewGlow = inFrame * sunUp * skyAt(Math.max(sunL[2], 0.01), Math.cos(GLOW_AT));
      }
    }
    if (nSky) viewSky /= nSky;
    const forPlace0 = exposureBoost(lit / open) / open;
    // by day only (it fades out with the Sun and under an eclipse): the night's exposure is the eye's half-adaptation
    const viewMean = viewSum / METER_POINTS.length;
    const dayness = clamp(sunUp * (sunlight / open), 0, 1);
    // (under a sky that is itself bright, that is, with air: on an airless world the sunlit ground is exposed as
    // any sunlit world is from space, so that the Moon's soil is as dark underfoot as it is from orbit)
    const forScene = kind === 'air' && viewMean > 0 ? clamp(SCENE_KEY / (viewMean * forPlace0), 1, SCENE_OVER) : 1;
    const forPlace = forPlace0 * (1 + (forScene - 1) * dayness);
    const forSky = Math.min(viewSky > 0 ? SKY_KEY / viewSky : Infinity, viewGlow > 0 ? GLOW_KEY / viewGlow : Infinity);

    state = {
      host, kind, hasMap: useMap, mapShown: !!tex, clearHaze: !!bt.clearHaze,
      radiusM, eyeM, heightM, horizonM: hz.distM, dipDeg: hz.dipDeg,
      sunAltDeg: Math.asin(clamp(sunL[2], -1, 1)) / DEG, sunUp, eclipse, sunlight, open, sunExt,
      skySteps: kind === 'air' ? skyMaterial.uniforms.uSkySteps.value : 0,
      white, ground: soil * white, sky: luminance(skyNow), skyRgb: skyNow, view: viewSum / METER_POINTS.length, viewSky, viewGlow, groundFraction,
      skyDim: kind === 'opaque' ? 1 : kind === 'air' ? skyDimOf(luminance(skyNow)) : 0,
      lit, boost: exposureBoost(lit / open), exposure: Math.min(forPlace, forSky),
      shine: luminance(shine.light),
    };
  }

  return {
    name: 'ground',
    group,
    update,
    setVisible(v) { shown = !!v; if (!shown) off(); },
    /** Nothing here arrives late (the maps are the map manager's business): never busy. */
    busy: () => false,
    /**
     * How much the sky's own brightness should fade the stars this frame: 0 at night and on any airless world,
     * towards 1 as the sky brightens, 1 under an opaque sky. (An airless world's stars are hidden by day only by the
     * glare of its sunlit ground, which is the exposure's business: see groundFraction in meter().)
     */
    skyDim: () => (state ? state.skyDim : 0),
    /**
     * For the interface. null when nothing is drawn (not on a surface).
     * @returns {{sky:'air'|'opaque'|'none', groundIllustrative:true, note:string, hasMap:boolean, horizonKm:number, dipDeg:number}|null}
     */
    info() {
      if (!state) return null;
      return {
        sky: state.kind, groundIllustrative: true,
        note: groundNote({ kind: state.kind, bodyId: state.host, hasMap: state.hasMap, clearHaze: state.clearHaze }),
        hasMap: state.hasMap, horizonKm: state.horizonM / 1000, dipDeg: state.dipDeg,
      };
    },
    /**
     * What the code that owns the exposure needs, as of the last update (null when nothing is drawn). Luminances
     * are in the units of lighting.js (1 = a white surface facing the Sun at 1 AU).
     *   open        unobstructed sunlight at this distance from the Sun, 1 / d^2: 1 / open is the automatic
     *               exposure the scenic look already uses for a sunlit world here
     *   sunlight    the same less what an eclipse hides;  sunUp: fraction of the Sun's disc above the true horizon
     *   white       luminance of a white card lying on the ground: Sun through the air, sky, and planet-light
     *   ground      luminance of the ground itself (by the world's usual soil, not by the map at this spot)
     *   sky         mean luminance of the sky away from the Sun
     *   viewSky     mean luminance of the sky inside the frame (0 when the frame holds none): bright when the
     *               camera looks toward a low Sun;  view: mean luminance of the whole frame, ground included
     *   viewGlow    luminance of the sky five degrees from the Sun, when the Sun is up and inside the frame (else 0)
     *   groundFraction   how much of the frame the ground fills, 0..1. With `ground` it is what exposure.js needs
     *               to treat the sunlit ground as it treats a sunlit world in view: stars fade (uGlareDim) as
     *               groundFraction x min(1, 4 x ground x exposure) goes from 0.015 to 0.22 (DIM_LO, DIM_HI there).
     *               That, not skyDim(), is what hides the stars by day on an airless world.
     *   lit         what an eye adapts to here: the level card, or three tenths of a card facing the Sun if that is
     *               more (in a low Sun the slopes and stones that face it are lit in full)
     *   boost       how far to raise the automatic exposure because the place is dimmer than open sunlight (dusk,
     *               overcast, eclipse, night by planet-light): exposureBoost(lit / open) of groundMath.js
     *   exposure    A SUGGESTION for uExposure in "auto": min(boost / open, 0.3 / viewSky, 0.9 / viewGlow), that
     *               is, exposed for the ground as an eye half-adapts to it, but never so far that the sky in view
     *               burns out (which is what keeps a sunset's colours). Feed it to the existing adaptation as the
     *               target.
     */
    meter() {
      if (!state) return null;
      const s = state;
      return {
        kind: s.kind, open: s.open, sunlight: s.sunlight, sunUp: s.sunUp, eclipse: s.eclipse,
        white: s.white, lit: s.lit, ground: s.ground, sky: s.sky, viewSky: s.viewSky, viewGlow: s.viewGlow, view: s.view,
        groundFraction: s.groundFraction, boost: s.boost, exposure: s.exposure,
      };
    },
    /** What update() put into fc.sunExtinction this frame ([r, g, b], 0..1), or null when it left it alone. */
    sunExtinction: () => state?.sunExt ?? null,
    /** For tests and the demo page. */
    debug: () => (state ? { ...state, passes: { sky: skyMesh.visible, overcast: overcastMesh.visible, ground: groundMesh.visible } } : null),
    meshes: { sky: skyMesh, overcast: overcastMesh, ground: groundMesh },
    /** Free the graphics objects (tests). */
    dispose() { tri.dispose(); skyMaterial.dispose(); overcastMaterial.dispose(); groundMaterial.dispose(); },
  };
}
