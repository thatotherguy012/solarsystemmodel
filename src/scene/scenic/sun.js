// The Sun of the scenic look (brief task 1.7): its disc, and the glare an eye or a lens puts around it.
//
// THE DISC is a sphere of the Sun's true size at its true place, turning on the Sun's real axis (IAU model, the
// 25.4-day Carrington rotation). Its radiance comes out of the shared units of lighting.js: the disc AVERAGES
// SUN_DISC_RADIANCE (46,200 white-surface units), so it answers to the exposure like everything else. At an
// exposure set for sunlit worlds that is thousands of times over the top of the tone curve and the disc is a clean
// white; when the exposure comes down (exposure.js does that when the Sun fills the view) its limb darkening and
// surface show.
//   Limb darkening: I(mu) / I(centre) = 1 - u - v + u mu + v mu^2, mu = cosine of the angle between the line of
//   sight and the local vertical: the standard quadratic law. In green light (550 nm) u = 0.93, v = -0.23 (Allen's
//   Astrophysical Quantities, ed. Cox, 2000): 0.71 of the centre half-way to the limb in mu, 0.39 at mu = 0.1,
//   0.30 at the very edge, 0.805 averaged over the disc. The fall is steeper in blue and gentler in red, which is
//   why the limb looks warmer than the centre; see LIMB_U for where the red and blue numbers come from.
//   Colour: sunlight is the white of this scene (a white surface in sunlight is drawn white). The disc and its glare
//   carry the small difference between sunlight and the display's white (a 5,772 K black body against D65,
//   6,504 K): a faintly warm white. Once every channel is over the top of the tone curve the disc is plain white,
//   as in any photograph; the warmth shows in the glare around it and on the disc itself at a low exposure.
//   Surface: the edition's map of the Sun when it has one (used for its light and dark only: the Sun is not orange),
//   else a generated one: granulation at its true scale (about 1,400 km cells, seen only from very close), a faint
//   mottle, and a handful of sunspots in the two activity belts. BOTH ARE ILLUSTRATIVE (surfaceInfo() says so): the
//   pattern is seeded and fixed, it turns with the Sun, it does not boil, and it is not today's Sun.
//
// THE GLARE is what a lens (or an eye) adds around a light far too bright for it: scattered light, strongest right
// beside the source. It is one camera-facing quad centred on the Sun, drawn last, over everything (it happens in
// the lens, so it lies over a planet in the foreground too), with three parts:
//   bloom   falls as 1/angle^3: the tight blaze that swallows the disc's edge
//   veil    falls as 1/angle^2: the wide soft glow (the shape of the eye's veiling glare, Stiles-Holladay; about
//           forty times fainter here than in an eye, a clean camera lens)
//   rays    six thin diffraction rays and six fainter ones between them, fixed to the camera as an iris's are
// All three scale with ONE number, `glare` = glareExposure / (distance to the Sun)^2 (exposure.js): 1 for the Sun from
// Earth at Earth's exposure. Because each part falls off as a power of the angle, the size of the glare on screen
// grows as about the square root of that number: overwhelming from Mercury, a small blaze from Earth, a brilliant
// star with short rays from Neptune. Far out nothing of it is left and the Sun is the same point of light as any
// star of its magnitude (pointLook of lighting.js), which is the last term of the shader.
//   It is combined with the picture by "screen" blending (result = glare + picture x (1 - glare)) rather than plain
//   addition: blending happens on display-encoded values, where plain addition would more than double a mid-grey
//   that should only gain a little; screen is close to adding the light itself.
//   It must not shine through a world: it is multiplied by the fraction of the Sun's disc the camera can see
//   (sunVisibleFraction of exposure.js: circle against circle, as for a solar eclipse), so it dies smoothly as the
//   Sun sets behind a limb and a ring of it survives an annular cover. The disc itself is hidden by depth.
//
// No animation, no lens-flare ghosts, no render targets: two draw calls.
import * as THREE from 'three';
import { bodyFrame } from '../../astro/rotation.js';
import { bodySphere, LONLAT_GLSL } from './geometry.js';
import { sharedUniforms, TONEMAP_GLSL, getExposure, pointLook, SUN_RADIUS_AU, SUN_DISC_RADIANCE, SUN_MAG_1AU } from './lighting.js';
import { sunVisibleFraction, GLARE_VEIL } from './exposure.js';

/**
 * Limb-darkening coefficients u, v of I(mu) / I(centre) = 1 - u - v + u mu + v mu^2 for the display's red, green and
 * blue (about 610, 550 and 465 nm).
 * Green is the published 550 nm row of the table in Allen's Astrophysical Quantities (Cox 2000): u = 0.93, v = -0.23.
 * Red and blue are the neighbouring rows of the same table (600 nm: 0.88, -0.23; 450 nm: 0.99, -0.17; 500 nm: 0.97,
 * -0.22), interpolated to the display's primaries. All rows were checked on 2026-12-22 against a transcription of
 * the table (clv.pro, M. Sobotka 2003); the book itself was not seen.
 */
export const LIMB_U = [0.87, 0.93, 0.98];
export const LIMB_V = [-0.23, -0.23, -0.19];
/**
 * Colour of sunlight relative to the display's white, luminance 1 (linear sRGB): a black body at the Sun's
 * effective temperature, 5,772 K (chromaticity x = 0.3265, y = 0.3359), against D65.
 */
export const SUN_TINT = [1.112, 0.976, 0.913];
/**
 * Glare, as radiance at angle a (radians) from a Sun of strength 1: bloom C3 / a^3, veil C2 / a^2, rays CR / a^2
 * along each ray; rayLength = how far a ray reaches at strength 1 (radians). The bloom is given for the app's
 * 50 degree view: it is a blur of fixed size in the picture, so through a longer lens it is tighter in angle
 * (update() divides C3 by the magnification), while a 1/a^2 veil and the rays keep their size.
 */
export const GLARE = { C3: 3.6e-6, C2: GLARE_VEIL, CR: 4.0e-4, rayLength: 0.085 };
/** Tangent of half the field of view the glare constants are given for (50 degrees). */
const REF_TAN_HALF_FOV = Math.tan((25 * Math.PI) / 180);
/**
 * How much of SUN_TINT the glare carries. Half: a wide, faint veil in the full tint reads as brown haze on a black
 * sky, where a lens's own scatter looks a clean grey-white.
 */
export const GLARE_TINT = 0.5;
/** The glare quad reaches out to where the veil has fallen to this (exposed radiance): under one step of an 8-bit screen. */
const GLARE_FLOOR = 2.5e-4;
/** The disc mesh is drawn from this apparent radius (px) up; below about 3 px the point of light takes over. */
const DISC_MIN_PX = 0.6;
const POINT_FULL_PX = 1.4, POINT_GONE_PX = 3;
/** Standard deviation of the point of light's Gaussian, per pixel of pointLook().sizePx (the value sky.js uses). */
const POINT_SIGMA = 0.85;
/** Map level by apparent radius in pixels, as for the worlds (index.js). */
const LEVEL_PX = [220, 520];
const N_SPOTS = 8;
const ZERO = Object.freeze([0, 0, 0]);

const DISC_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}`;

const DISC_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
${TONEMAP_GLSL}
${LONLAT_GLSL}
varying vec3 vDir;
uniform vec3 uCamPosObj;      // camera in the Sun's own axes, in solar radii
uniform float uRadiance;      // mean radiance of the disc (lighting.js units)
uniform vec3 uTint;           // colour of sunlight on this display (x any extinction on the way)
uniform vec3 uLimbU;          // limb darkening, I = 1 - u - v + u mu + v mu^2, per colour
uniform vec3 uLimbV;
uniform sampler2D uMap;
uniform float uHasMap;
uniform float uMapStrength;
uniform float uGranulation;   // 1 = draw granulation when it is resolved, 0 = never (low quality)
uniform vec4 uSpots[${N_SPOTS}];  // sunspots: unit centre (the Sun's axes), radius in radians

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
vec3 hash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}
float vnoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash13(i), hash13(i + vec3(1, 0, 0)), f.x), mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), f.x), mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
// distances to the nearest and second nearest cell centre, and a random number of the nearest cell: the cell
// pattern of convection
vec3 cells(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  float d1 = 9.0, d2 = 9.0, id = 0.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
    vec3 g = vec3(float(x), float(y), float(z));
    vec3 h = hash33(i + g);
    vec3 r = g + h - f;
    float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; id = h.x; } else if (d < d2) d2 = d;
  }
  return vec3(sqrt(d1), sqrt(d2), id);
}

// Generated surface (illustrative): brightness relative to the quiet photosphere.
float generatedSurface(vec3 n) {
  // large, faint patches and a finer mottle, so the disc is not perfectly even
  float s = 1.0 + 0.05 * (vnoise(n * 3.1 + 7.0) - 0.5) + 0.03 * (vnoise(n * 23.0) - 0.5) + 0.02 * (vnoise(n * 61.0) - 0.5);
  // granulation: bright cells about 1,400 km across with darker lanes between them, cell differing from cell;
  // drawn only when a cell covers a few pixels (finer than that it would only shimmer)
  float perPx = length(fwidth(n)) * 500.0;
  float show = uGranulation * (1.0 - smoothstep(0.18, 0.45, perPx));
  if (show > 0.0) {
    vec3 c = cells(n * 500.0);
    float cell = smoothstep(0.02, 0.26, c.y - c.x);
    s *= 1.0 + show * (0.34 * (cell - 0.75) + 0.14 * (c.z - 0.5) + 0.08 * (0.45 - c.x));
  }
  // sunspots: a dark umbra inside a grey penumbra, with a ragged edge
  float rag = 1.0 + 0.30 * (vnoise(n * 140.0) - 0.5);
  for (int k = 0; k < ${N_SPOTS}; k++) {
    float w = uSpots[k].w;
    float d = length(n - uSpots[k].xyz) * rag;
    if (d < w * 1.2) {
      float shade = mix(0.24, 0.74, smoothstep(0.36 * w, 0.50 * w, d));
      s *= mix(shade, 1.0, smoothstep(0.90 * w, 1.08 * w, d));
    }
  }
  return s;
}

void main() {
  #include <logdepthbuf_fragment>
  vec3 n = normalize(vDir);
  vec3 V = normalize(uCamPosObj - n);
  float mu = clamp(dot(n, V), 0.0, 1.0);
  // limb darkening, each colour normalised so that its average over the disc is 1:
  // the integral of (1 - u - v + u mu + v mu^2) 2 mu dmu over the disc is 1 - u/3 - v/2
  vec3 limb = (1.0 - uLimbU - uLimbV + uLimbU * mu + uLimbV * mu * mu) / (1.0 - uLimbU / 3.0 - uLimbV / 2.0);
  float surface;
  if (uHasMap > 0.5) {
    // the map gives light and dark only, relative to its own average (its smallest mip level)
    const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
    float rel = dot(sampleLonLat(uMap, n).rgb, LUMA) / max(dot(textureLod(uMap, vec2(0.5), 20.0).rgb, LUMA), 1e-4);
    surface = mix(1.0, rel, uMapStrength);
  } else {
    surface = generatedSurface(n);
  }
  vec3 radiance = uRadiance * uTint * limb * surface;
  gl_FragColor = vec4(scenicTonemap(radiance), 1.0);
  #include <colorspace_fragment>
}`;

const GLARE_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
uniform vec3 uCentre;   // the Sun, scene axes
uniform vec3 uRight;    // unit vectors across the line of sight to the Sun, along the screen's x and y
uniform vec3 uUp;
uniform float uDist;    // camera to Sun
uniform float uTanMax;  // tangent of the angle the quad reaches from the Sun's centre
varying vec2 vTan;
void main() {
  vTan = position.xy * uTanMax;
  vec3 world = uCentre + (uRight * vTan.x + uUp * vTan.y) * uDist;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  #include <logdepthbuf_vertex>
}`;

const GLARE_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
${TONEMAP_GLSL}
varying vec2 vTan;
uniform float uGlare;     // strength (1 = the Sun from Earth at Earth's exposure), times the visible fraction of the disc
uniform float uRho;       // the Sun's angular radius, radians
uniform float uPxPerRad;
uniform float uAngMax;    // the quad's reach, radians
uniform vec3 uTint;
uniform vec3 uPoint;      // point of light: peak (0..1), sqrt(2) x standard deviation in pixels, unused
uniform vec4 uCoef;       // C3, C2, CR, ray length (radians at strength 1)

void main() {
  #include <logdepthbuf_fragment>
  float t = length(vTan);
  float a = atan(t);                         // angle from the Sun's centre
  vec2 p = vTan / max(t, 1e-9) * a * uPxPerRad;  // the same in pixels, as a screen offset
  float rpx = a * uPxPerRad;
  // softened by the disc's own size (a disc's glare is flat across the disc) and never sharper than a pixel
  float soft = 0.75 / uPxPerRad;
  float q = a * a + uRho * uRho + soft * soft;
  float bloom = uCoef.x / (q * sqrt(q));
  float veil = uCoef.y / q;
  // diffraction rays: six lines through the Sun 30 degrees apart, alternately strong and weak, each a thin streak
  // of constant width that fades along its length; fixed to the screen like the iris that makes them
  float rays = 0.0;
  float reach = uCoef.w * sqrt(max(uGlare, 1e-9));
  for (int k = 0; k < 6; k++) {
    float ang = 0.2967 + float(k) * 0.5235988;
    vec2 u = vec2(cos(ang), sin(ang));
    float across = p.x * u.y - p.y * u.x;
    float weak = mod(float(k), 2.0);
    float vary = 1.0 - 0.13 * mod(float(k) * 1.7, 2.0);  // not all alike
    // wide-skirted across (a Lorentzian): where a ray is bright its skirts show and it looks thick, further out
    // only its core is left, so it tapers as rays do in photographs
    float wid = 0.7 + 0.004 * rpx;
    float line = 1.0 / (1.0 + across * across / (wid * wid));
    rays += mix(1.0, 0.22, weak) * vary * line * exp(-a / (reach * mix(1.0, 0.55, weak) * vary));
  }
  rays *= uCoef.z / q;
  // fade to nothing at the quad's edge, where the veil is below what the screen can show anyway
  float window = 1.0 - smoothstep(0.5, 1.0, a / uAngMax);
  float glare = uGlare * (bloom + veil + rays) * window;
  // uGlare already holds the exposure of the glare, so undo the one scenicTonemap() applies
  vec3 col = scenicTonemap(glare * uTint / uExposure);
  // far from the Sun nothing of the glare is left: the same point of light as any star of this magnitude
  col += uPoint.x * exp(-rpx * rpx / (uPoint.y * uPoint.y));
  gl_FragColor = vec4(min(col, 1.0), 1.0);
  #include <colorspace_fragment>
  // a wide, faint gradient shows steps in 8 bits: break them up with a fixed pattern (not animated)
  float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  gl_FragColor.rgb = max(gl_FragColor.rgb + dither / 255.0 * smoothstep(0.0, 2.0 / 255.0, gl_FragColor.g), 0.0);
}`;

/** Small seeded generator (mulberry32), so the generated Sun is the same every time. */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Illustrative sunspots: four pairs in the activity belts (latitudes 9 to 25 degrees, alternately north and
 * south, spread around the Sun so some are always in view), each a larger leading spot and a smaller one following
 * it a little nearer the pole, as real groups lie.
 * @returns {THREE.Vector4[]} unit centre in the Sun's axes, radius in radians
 */
function makeSpots() {
  const rnd = seeded(0x53554e);
  const out = [];
  const put = (lat, lon, r) => out.push(new THREE.Vector4(Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat), r));
  for (let g = 0; g < N_SPOTS / 2; g++) {
    const north = g % 2 === 0 ? 1 : -1;
    const lat = north * (9 + 16 * rnd()) * Math.PI / 180;
    const lon = (-180 + (360 / (N_SPOTS / 2)) * (g + 0.7 * (rnd() - 0.5))) * Math.PI / 180;
    const r = 0.013 + 0.012 * rnd(); // 9,000 to 17,000 km to the edge of the penumbra: large spots, as at a maximum
    put(lat, lon, r);
    put(lat + north * 0.012, lon - (0.055 + 0.03 * rnd()), r * (0.45 + 0.25 * rnd()));
  }
  return out;
}

/**
 * The Sun of the scenic look, as a plugin of scenic/index.js.
 *
 *   scenic.use(createSun({ maps, exposure }));
 *
 * Each frame, update(fc, ctx) places the disc at ctx.sunPos and sizes the glare. It reads the adapted glare
 * exposure and the visible fraction of the disc from `exposure.state` (the holder of exposure.js, updated earlier
 * in the same frame); without a holder it works both out itself from the exposure in force.
 * An optional `fc.sunExtinction` ([r, g, b], 0..1) dims and colours the disc and the glare: a place for a sky to
 * put the reddening of a sunset later.
 *
 * @param {{maps?:{get:Function, has?:Function, info?:Function}, exposure?:{state:Object}}} [deps]
 * @returns {{name:string, update:(fc:Object, ctx:Object)=>void, setVisible:(on:boolean)=>void, busy:()=>boolean,
 *   surfaceInfo:()=>{source:'map'|'generated', illustrative:boolean, note:string}, debug:()=>Object,
 *   disc:THREE.Mesh, glare:THREE.Mesh}}
 */
export function createSun({ maps = null, exposure = null } = {}) {
  const blank = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  blank.needsUpdate = true;

  const discMaterial = new THREE.ShaderMaterial({
    name: 'scenic-sun-disc',
    vertexShader: DISC_VERT,
    fragmentShader: DISC_FRAG,
    uniforms: {
      ...sharedUniforms(),
      uCamPosObj: { value: new THREE.Vector3(0, 0, 200) },
      uRadiance: { value: SUN_DISC_RADIANCE },
      uTint: { value: new THREE.Vector3(...SUN_TINT) },
      uLimbU: { value: new THREE.Vector3(...LIMB_U) },
      uLimbV: { value: new THREE.Vector3(...LIMB_V) },
      uMap: { value: blank },
      uHasMap: { value: 0 },
      // the edition's map is an artist's rendering with far more contrast than the photosphere has: use half of it
      uMapStrength: { value: 0.5 },
      uGranulation: { value: 1 },
      uSpots: { value: makeSpots() },
    },
  });
  const disc = new THREE.Mesh(bodySphere(128, 64), discMaterial);
  disc.name = 'scenic-sun';
  disc.frustumCulled = false; // positions are focus-relative over huge ranges: the bounds are unreliable

  const glareMaterial = new THREE.ShaderMaterial({
    name: 'scenic-sun-glare',
    vertexShader: GLARE_VERT,
    fragmentShader: GLARE_FRAG,
    uniforms: {
      ...sharedUniforms(),
      uCentre: { value: new THREE.Vector3() },
      uRight: { value: new THREE.Vector3(1, 0, 0) },
      uUp: { value: new THREE.Vector3(0, 0, 1) },
      uDist: { value: 1 },
      uTanMax: { value: 1 },
      uAngMax: { value: 0.78 },
      uGlare: { value: 0 },
      uRho: { value: SUN_RADIUS_AU },
      uPxPerRad: { value: 1000 },
      uTint: { value: new THREE.Vector3(...SUN_TINT) },
      uPoint: { value: new THREE.Vector3(0, 3, 0) },
      uCoef: { value: new THREE.Vector4(GLARE.C3, GLARE.C2, GLARE.CR, GLARE.rayLength) },
    },
    // "screen": result = glare + picture x (1 - glare), see the header; the canvas's alpha is left alone
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcColorFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
    transparent: true,
    depthTest: false,   // it happens in the lens: over everything, hidden only by the visible-fraction test
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const glare = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), glareMaterial);
  glare.name = 'scenic-sun-glare';
  glare.frustumCulled = false;
  glare.renderOrder = 1000; // after every other transparent thing in the scene

  const basis = new THREE.Matrix4(), ax = new THREE.Vector3(), ay = new THREE.Vector3(), az = new THREE.Vector3();
  const toSun = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3();
  let added = false, shown = true, textured = false;
  const last = { px: 0, d: 1, glare: 0, visible: 1, by: null, disc: false, textured: false, angMaxDeg: 0 };

  function update(fc, ctx) {
    if (!added) { ctx.group.add(disc, glare); added = true; }
    const s = ctx.sunPos, cam = fc.camPos;
    toSun.set(s[0] - cam.x, s[1] - cam.y, s[2] - cam.z);
    const d = Math.max(toSun.length(), SUN_RADIUS_AU * 1.0001);
    toSun.divideScalar(toSun.length() || 1);
    const pxPerRad = fc.pxPerRad;
    const px = (SUN_RADIUS_AU / d) * pxPerRad;
    const rho = Math.asin(Math.min(1, SUN_RADIUS_AU / d));
    const E = getExposure();
    const tint = fc.sunExtinction ?? null;
    const tr = tint ? tint[0] : 1, tg = tint ? tint[1] : 1, tb = tint ? tint[2] : 1;

    // ---- the disc
    const f = bodyFrame('sun', fc.jd);
    basis.makeBasis(ax.fromArray(f.x), ay.fromArray(f.y), az.fromArray(f.z));
    disc.quaternion.setFromRotationMatrix(basis);
    disc.position.set(s[0], s[1], s[2]);
    disc.scale.setScalar(SUN_RADIUS_AU);
    // hidden with its eye icon in the object list: gone from the map view like any other world (it still lights
    // everything, and it is never hidden in the sky of "View from here")
    const userHid = !fc.beThere && !!fc.hidden?.has?.('sun');
    disc.visible = shown && !userHid && px >= DISC_MIN_PX;
    const du = discMaterial.uniforms;
    const cx = (cam.x - s[0]) / SUN_RADIUS_AU, cy = (cam.y - s[1]) / SUN_RADIUS_AU, cz = (cam.z - s[2]) / SUN_RADIUS_AU;
    du.uCamPosObj.value.set(cx * f.x[0] + cy * f.x[1] + cz * f.x[2], cx * f.y[0] + cy * f.y[1] + cz * f.y[2], cx * f.z[0] + cy * f.z[1] + cz * f.z[2]);
    du.uTint.value.set(SUN_TINT[0] * tr, SUN_TINT[1] * tg, SUN_TINT[2] * tb);
    du.uGranulation.value = fc.quality === 'low' || ctx.quality?.name === 'low' ? 0 : 1;
    // Ask for the map only when it could be seen: a disc of some size that is not burnt out to white (the usual
    // case, in which loading it would only spend the map budget).
    let map = null;
    if (maps && px > 24 && E * SUN_DISC_RADIANCE < 8) {
      const level = px < LEVEL_PX[0] ? 0 : px < LEVEL_PX[1] ? 1 : 2;
      map = maps.get('sun', 'color', Math.min(level, ctx.quality?.maxLevel ?? 2));
    }
    du.uMap.value = map ?? blank;
    du.uHasMap.value = map ? 1 : 0;
    textured = !!map;

    // ---- the glare
    const st = exposure?.state;
    // without the holder: the rule of targetExposure() for an exposure that simply follows sunlight (base = E)
    const glareExposure = st ? st.glareExposure : fc.sunlight === 'true' ? E : Math.sqrt(E);
    const vis = st ? st.sun : sunVisibleFraction([cam.x, cam.y, cam.z], s, ctx.items.values());
    const visible = st ? vis.visible : vis.fraction;
    const strength = (glareExposure / (d * d)) * visible * Math.max(tr, tg, tb);
    // the point of light the Sun is when it is too small to show a disc
    const look = pointLook(SUN_MAG_1AU + 5 * Math.log10(d) - 2.5 * Math.log10(E));
    const pointFade = px <= POINT_FULL_PX ? 1 : Math.max(0, 1 - (px - POINT_FULL_PX) / (POINT_GONE_PX - POINT_FULL_PX));
    const point = look.intensity * pointFade * visible * Math.max(tr, tg, tb);
    // reach of the quad: out to where the veil is too faint to show, and always past the disc and the point
    let angMax = Math.sqrt((strength * GLARE.C2) / GLARE_FLOOR);
    angMax = Math.min(1.2, Math.max(angMax, 1.6 * rho + 14 / pxPerRad));
    glare.visible = shown && !userHid && (strength > 1e-7 || point > 0.003);
    if (glare.visible) {
      const gu = glareMaterial.uniforms;
      // A partly hidden Sun glares from the part that shows: centre the quad on that part's centre of light
      // (a sliver at a planet's limb must not put its blaze on the planet), and let it be as small as that part.
      const off = vis.offset ?? ZERO;
      toSun.x += off[0]; toSun.y += off[1]; toSun.z += off[2];
      toSun.normalize();
      // screen axes, squared up to the line of sight to the Sun, so the rays keep their place on the screen
      const m = fc.camera?.matrixWorld?.elements;
      if (m) { right.set(m[0], m[1], m[2]); up.set(m[4], m[5], m[6]); } else { right.set(1, 0, 0); up.set(0, 0, 1); }
      right.addScaledVector(toSun, -right.dot(toSun));
      if (right.lengthSq() < 1e-6) right.copy(up).cross(toSun).negate(); // the Sun is exactly side-on: any axis will do
      right.normalize();
      up.crossVectors(right, toSun);
      gu.uCentre.value.set(cam.x + toSun.x * d, cam.y + toSun.y * d, cam.z + toSun.z * d);
      gu.uRight.value.copy(right);
      gu.uUp.value.copy(up);
      gu.uDist.value = d;
      gu.uAngMax.value = angMax;
      gu.uTanMax.value = Math.tan(angMax);
      gu.uGlare.value = strength;
      // its size: that of the visible part when that is a sliver off to one side, the whole disc's when what is
      // left surrounds the centre (a ring around a moon in transit glares like the disc it nearly is)
      const offCentre = Math.min(1, Math.hypot(off[0], off[1], off[2]) / (0.4 * rho));
      gu.uRho.value = rho * (1 + offCentre * (Math.sqrt(visible) - 1));
      gu.uPxPerRad.value = pxPerRad;
      const k = 1 / Math.max(tr, tg, tb, 1e-6); // the strength already carries how much any extinction dims it
      gu.uTint.value.set((1 + GLARE_TINT * (SUN_TINT[0] - 1)) * tr * k, (1 + GLARE_TINT * (SUN_TINT[1] - 1)) * tg * k, (1 + GLARE_TINT * (SUN_TINT[2] - 1)) * tb * k);
      // drawn as sky.js draws a star and index.js a distant world: a Gaussian of standard deviation 0.85 sizePx
      gu.uPoint.value.set(point, POINT_SIGMA * Math.SQRT2 * look.sizePx, 0);
      // magnification of this view over the 50 degree one (1 in the app's main view; a long lens in "be there")
      const zoom = fc.height > 0 ? (pxPerRad * 2 * REF_TAN_HALF_FOV) / fc.height : 1;
      gu.uCoef.value.x = GLARE.C3 / zoom;
    }
    Object.assign(last, { px, d, glare: strength, visible, by: vis.by ?? null, disc: disc.visible, textured, angMaxDeg: (angMax * 180) / Math.PI });
  }

  return {
    name: 'sun',
    update,
    setVisible(on) {
      shown = !!on;
      if (!on) { disc.visible = false; glare.visible = false; }
      // coming back to the scenic look: start from the right exposure, not from where it was left
      else exposure?.reset?.();
    },
    /** True while the exposure is still adapting: a renderer that draws on demand must keep drawing (scenic.busy()). */
    busy: () => !!exposure && !exposure.state.settled,
    /**
     * What the Sun's surface is drawn from, for the inspector: both kinds are illustrative (ground rule 2).
     * @returns {{source:'map'|'generated', illustrative:boolean, note:string}}
     */
    surfaceInfo() {
      const info = maps?.info?.('sun', 'color') ?? null;
      return textured
        ? { source: 'map', illustrative: true, note: `Surface pattern: an artist's map${info?.credit ? ` (${info.credit})` : ''}, not an observation. Limb darkening follows the measured law.` }
        : { source: 'generated', illustrative: true, note: 'Sunspots and granulation are generated, not observed: they show the kind of thing that is there, not today\'s Sun. Limb darkening follows the measured law.' };
    },
    /** For tests: apparent radius (px), glare strength, visible fraction of the disc and what hides it. */
    debug: () => ({ ...last }),
    disc,
    glare,
  };
}
