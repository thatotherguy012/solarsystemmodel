// The sky of the Scenic look (brief task 1.8): the real bright stars as sharp points, and the Milky Way.
//
//   const sky = scenic.use(createSky({ maps: scenic.maps }));   scenic.group.add(sky.object);
//
// STARS. The 8404 stars of the Yale Bright Star Catalogue down to magnitude 6.5 (src/data/stars.json, decoded by
// stars.js), one THREE.Points. Each star's size and intensity come from pointLook() in lighting.js, the same scale
// the scenic module uses for worlds too far away to show a disc, so Jupiter among the stars looks right. Colour comes
// from the star's B-V index (stars.js). The stars are real data; nothing about them is illustrative.
//
// SHARP POINTS. A star's image is a Gaussian computed in the fragment shader from the pixel's true distance to the
// star: pointLook().intensity is its peak and pointLook().sizePx the radius where it has fallen to half. (A sprite
// texture sampled at five pixels across is blurred by its mipmaps into a soft blob at about half the intended peak;
// the computed profile keeps a faint star to a pixel or two and stays steady while the view turns.)
//
// FAINT STARS. pointLook() alone gives a magnitude-6.5 point a third of the display brightness of a magnitude-0 one.
// That suits a handful of worlds, but with eight thousand stars the sky turns into even speckle and the
// constellations disappear. So below the magnitude where pointLook() reaches full intensity (about -0.4) the stars
// are made to fade progressively faster (DEFAULT_FAINT_CONTRAST): the bright stars stay exactly on the shared scale,
// the faintest end up just visible, as they are to a dark-adapted eye. Display brightness of the core, 0..255:
//   magnitude        0     1     2     3     4     5     6    6.5
//   pointLook()    241   204   173   147   124   104    87    80
//   stars here     240   200   161   126    95    69    48    39
// Pass { faintContrast: 0 } to use pointLook() unchanged, or { pointLook: fn } to use another scale altogether.
//
// MILKY WAY. When the edition has the map layer `milkyway` of body `sky` (full edition: NASA's Deep Star Maps 2020,
// the Milky Way without its bright stars), it is drawn on a box around the camera, looked up per pixel from the view
// direction. THE MAP IS EQUATORIAL: equirectangular in J2000 right ascension and declination, RA 0 at the centre,
// RA increasing to the right, north up: the convention of the body maps with longitude = RA and latitude = Dec. The
// app's axes are ecliptic, so the view direction is turned by the obliquity first.
//
// MAP ENCODING AND LOOK. NASA's file is linear floating point (median of the sky 0.0034, the galactic pole 0.001, the
// Sagittarius star clouds 0.04 to 0.1) with RA increasing to the LEFT (the view from inside the sphere). The map
// pipeline (scripts/maps/recipes.mjs) mirrors it left-right and stores sRGB(6 x linear) with a soft shoulder, and
// records the 6 as `linearGain` in the manifest. Shown like that it is a long-exposure photograph: a grey veil over
// the whole sky and garish star clouds. The eye sees less, so the shader shows
//     map value x gain x (its luminance) ^ (contrast - 1),   colour reduced by `saturation`
// and DEFAULT_MILKY_WAY (gain 0.57, contrast 1.5, saturation 0.7) is tuned on the real file packed that way: the
// brightest cloud in Sagittarius about 140 of 255 on screen, the band 30 to 70, the sky away from it under 10, the
// stars showing through. If the pipeline's linearGain changes, the shader rescales, so the look stays.
//
// LIGHT EDITION. Without the map the sky is stars only, unless the option `glow` is on: then a faint, smooth band
// is computed from the real orientation of the galactic plane. That band is a formula, not an observation, and
// stats().illustrative says so.
//
// AT INFINITY. Both shaders use only the rotation part of the camera's view matrix, so the sky is always centred on
// the camera whatever the group's position, shows no parallax, and cannot be cut by the near or far plane. It is
// drawn first (group.renderOrder, no depth test) and everything else draws over it.
//
// BRIGHTNESS. Stars are on a fixed "dark-adapted eye" scale, independent of the exposure (uExposure): a camera
// exposed for a sunlit world would show no stars at all. The shared uniform uGlareDim (0..1, driven by the scenic
// module when a bright sunlit surface fills the view) takes them away the way glare does: the Milky Way and the
// faintest stars first, the brightest last.
import * as THREE from 'three';
import { OBLIQUITY_J2000_DEG } from '../../astro/constants.js';
import { pointLook, sharedUniforms } from './lighting.js';
import { LONLAT_GLSL } from './geometry.js';
import { loadStars, raDecToEcliptic, starDirection, findStar, bvToRgb, EQUATORIAL_TO_GALACTIC } from './stars.js';

/** Stars fainter than this are not drawn by default: the naked-eye limit, and the catalogue is complete to here. */
export const DEFAULT_LIMIT_MAG = 6.5;
/**
 * How much faster than pointLook()'s own scale the faint stars fade: a star `d` magnitudes fainter than the
 * magnitude where pointLook() reaches full intensity (about -0.4) is drawn as if it were d + c d^2 fainter.
 * 0 = exactly pointLook(). See FAINT STARS at the top of this file.
 */
export const DEFAULT_FAINT_CONTRAST = 0.08;
/**
 * How the Milky Way map is shown by default (see MAP ENCODING AND LOOK at the top of this file): the Milky Way of a
 * dark-adapted eye, plain to see, nearly colourless, stars showing through it. { gain: 1, saturation: 1,
 * contrast: 1 } shows the map exactly as it is stored.
 */
export const DEFAULT_MILKY_WAY = { gain: 0.57, saturation: 0.7, contrast: 1.5 };
/** The map pipeline's `linearGain` that DEFAULT_MILKY_WAY is tuned for. */
const TUNED_LINEAR_GAIN = 6;
/**
 * Width of a star's image: standard deviation of its Gaussian profile, per pixel of pointLook().sizePx. At 0.85
 * sizePx is the radius at which the image has fallen to half its peak: a faint star is a pixel or two across.
 */
const SIGMA_PER_SIZE = 0.85;

const STAR_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute float aSize;   // pointLook().sizePx: radius of the visible core, in CSS pixels
attribute float aLum;    // pointLook().intensity
attribute vec3 aColor;   // colour * intensity, linear
uniform float uGlareDim;
uniform float uBrightness;
uniform float uPixelRatio;
varying vec3 vColor;
varying vec2 vShape;     // x = width of the point sprite in device pixels, y = 1 / (2 sigma^2)
void main() {
  // glare raises the eye's threshold: the faintest stars go first, the brightest last, none are left at 1
  float g = clamp(uGlareDim, 0.0, 1.0);
  float t = mix(-0.2, 1.0, g);
  float seen = smoothstep(t, t + 0.2, aLum) * (1.0 - 0.6 * g) * uBrightness;
  vColor = aColor * seen;
  // rotation only: the stars are at infinity, centred on the camera
  vec4 p = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.0);
  // depth is not used (no depth test); z = 0 keeps the point inside the clip volume whatever the near and far planes
  gl_Position = seen > 0.0005 ? vec4(p.xy, 0.0, p.w) : vec4(2.0, 2.0, 2.0, 1.0);
  float sigma = max(${SIGMA_PER_SIZE.toFixed(3)} * aSize * uPixelRatio, 0.42);
  // the sprite reaches 4 sigma, where the profile is below one display step even for the brightest star
  gl_PointSize = 2.0 * ceil(4.0 * sigma) + 1.0;
  vShape = vec2(gl_PointSize, 0.5 / (sigma * sigma));
  #include <logdepthbuf_vertex>
}`;
const STAR_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
varying vec3 vColor;
varying vec2 vShape;
void main() {
  #include <logdepthbuf_fragment>
  // a Gaussian evaluated at the pixel's true distance from the star: sharp, and steady as the view turns
  vec2 d = (gl_PointCoord - 0.5) * vShape.x;
  float a = exp(-dot(d, d) * vShape.y);
  gl_FragColor = vec4(vColor * a, 1.0);
  #include <colorspace_fragment>
}`;

const MILKY_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vDir;
void main() {
  // the box is centred on the camera, so the position of a point on it is the direction it is seen in (scene axes)
  vDir = position;
  vec4 p = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.0);
  gl_Position = vec4(p.xy, 0.0, p.w);
  #include <logdepthbuf_vertex>
}`;
const MILKY_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
${LONLAT_GLSL}
uniform sampler2D uMap;
uniform int uMode;            // 1 = the map, 2 = the approximate glow
uniform mat3 uToEquatorial;   // scene (ecliptic) axes -> equatorial J2000
uniform mat3 uToGalactic;     // scene (ecliptic) axes -> galactic
uniform float uEncoding;    // brings a map packed with another linearGain to the one the look is tuned for
uniform float uGain;        // the map's own gain
uniform float uMilky;       // brightness of the Milky Way, map or glow
uniform float uSaturation;
uniform float uContrast;
uniform float uGlareDim;
uniform float uBrightness;
varying vec3 vDir;
void main() {
  #include <logdepthbuf_fragment>
  vec3 d = normalize(vDir);
  vec3 c;
  if (uMode == 1) {
    // equatorial direction -> (RA, Dec) -> the map: RA 0 at the centre, RA increasing to the right, north up
    c = sampleLonLat(uMap, uToEquatorial * d).rgb * uEncoding;
    float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = max(mix(vec3(y), c, uSaturation), 0.0);
    // contrast above 1 darkens the sky between the star clouds more than the clouds themselves
    c *= uGain * pow(max(y, 1e-5), uContrast - 1.0);
  } else {
    // ILLUSTRATIVE: a smooth band along the real galactic plane, brighter and thicker toward the galactic centre
    vec3 g = uToGalactic * d;
    float lat = asin(clamp(g.z, -1.0, 1.0)) * 57.29578;
    float lon = atan(g.y, g.x) * 57.29578;
    float toward = 0.5 + 0.5 * g.x / max(length(g.xy), 1e-5);
    // (the square root rounds the crest of the band, so it has no crease along the galactic equator)
    float disc = exp(-(sqrt(lat * lat + 16.0) - 4.0) / mix(5.0, 8.5, toward)) * mix(0.28, 1.0, toward * toward);
    float bulge = exp(-(lon * lon / 392.0 + lat * lat / 98.0));
    c = (0.030 * disc + 0.022 * bulge) * vec3(1.0, 0.97, 0.93);
  }
  float g = clamp(uGlareDim, 0.0, 1.0);
  c *= uMilky * uBrightness * (1.0 - g) * (1.0 - g);
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
  // half a display step of noise, so the faint glow has no visible bands (none on pure black)
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  gl_FragColor.rgb += (n - 0.5) / 255.0 * step(0.5 / 255.0, max(gl_FragColor.r, max(gl_FragColor.g, gl_FragColor.b)));
}`;

/**
 * The sky plugin of the scenic module.
 * @param {Object} [opts]
 * @param {Object|null} [opts.maps] the map manager (scenic.maps); null or absent = no Milky Way map
 * @param {number} [opts.limitMag] draw only stars brighter than this (default 6.5; low quality can pass 5 or 5.5)
 * @param {number} [opts.eyeLimitMag] the magnitude that is just visible, pointLook()'s limit (default 6.5)
 * @param {number} [opts.faintContrast] how much faster than pointLook() faint stars fade (default 0.08; 0 = pointLook()
 *   as it is)
 * @param {(mag:number, limitMag?:number)=>{sizePx:number, intensity:number}} [opts.pointLook] the brightness scale
 *   (default: pointLook of lighting.js, shared with the points of light of distant worlds)
 * @param {number} [opts.saturation] star colour: 1 = physical black-body colour, 0 = all white (default 0.85)
 * @param {number} [opts.brightness] overall multiplier for everything the sky draws (default 1)
 * @param {number} [opts.milkyWayGain] multiplier for the Milky Way map (default 0.57, see MAP ENCODING AND LOOK above)
 * @param {number} [opts.milkyWaySaturation] colour of the Milky Way map: 1 = as mapped, 0 = grey (default 0.7: a
 *   dark-adapted eye sees the Milky Way almost without colour)
 * @param {number} [opts.milkyWayContrast] above 1 darkens the sky between the star clouds more than the clouds
 *   (default 1.5)
 * @param {number} [opts.milkyWayMaxLevel] largest map level used, 0 = 2K, 1 = 4K, 2 = 8K (default 1: an 8K sky would
 *   permanently hold one of the three 8K maps the edition may keep in graphics memory)
 * @param {boolean} [opts.glow] without a map, draw the approximate galactic glow (illustrative; default false)
 * @returns {{name:string, object:THREE.Group, update:Function, setVisible:Function, setBrightness:Function,
 *   setMilkyWayBrightness:Function, setMilkyWayLook:Function, setLimitMag:Function, setMagnitudeOffset:Function,
 *   setGlow:Function, starDirection:Function, findStar:Function, stats:Function, dispose:Function}}
 */
export function createSky(opts = {}) {
  const maps = opts.maps ?? null;
  const cat = loadStars();
  const shared = sharedUniforms();
  let limitMag = opts.limitMag ?? DEFAULT_LIMIT_MAG;
  const eyeLimitMag = opts.eyeLimitMag ?? 6.5;
  let magOffset = 0;
  let glow = !!opts.glow;
  const faintContrast = opts.faintContrast ?? DEFAULT_FAINT_CONTRAST;
  const lookOf = opts.pointLook ?? pointLook;
  const saturation = opts.saturation ?? 0.85;
  const milkyMaxLevel = opts.milkyWayMaxLevel ?? 1;
  const uBrightness = { value: opts.brightness ?? 1 };
  const uPixelRatio = { value: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1 };

  const group = new THREE.Group();
  group.name = 'scenic-sky';
  // a group's renderOrder is the first sort key of its children: the sky is drawn before everything else
  group.renderOrder = -1000;

  // ---- stars, brightest first so a draw range cuts off the faintest
  const n = cat.count;
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => cat.mag[a] - cat.mag[b]);
  const sortedMag = new Float32Array(n);
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n), lum = new Float32Array(n);
  const tint = new Float32Array(n * 3);
  order.forEach((i, k) => {
    sortedMag[k] = cat.mag[i];
    pos.set(raDecToEcliptic(cat.raDeg[i], cat.decDeg[i]), 3 * k);
    tint.set(bvToRgb(cat.bv[i], saturation), 3 * k);
  });
  const sGeom = new THREE.BufferGeometry();
  sGeom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  sGeom.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  sGeom.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  sGeom.setAttribute('aLum', new THREE.BufferAttribute(lum, 1));
  /** Size and intensity of every star from pointLook(): the one brightness scale of the scenic look. */
  function applyLooks() {
    // the magnitude at which pointLook()'s intensity reaches 1 (found numerically, so it follows lighting.js)
    let lo = -30, hi = 30;
    for (let it = 0; it < 50; it++) { const mid = (lo + hi) / 2; if (lookOf(mid, eyeLimitMag).intensity >= 1) lo = mid; else hi = mid; }
    const mSat = lo;
    for (let k = 0; k < n; k++) {
      const m = sortedMag[k] + magOffset;
      const look = lookOf(m > mSat ? m + faintContrast * (m - mSat) * (m - mSat) : m, eyeLimitMag);
      col[3 * k] = tint[3 * k] * look.intensity; col[3 * k + 1] = tint[3 * k + 1] * look.intensity; col[3 * k + 2] = tint[3 * k + 2] * look.intensity;
      size[k] = look.sizePx;
      lum[k] = look.intensity;
    }
    for (const name of ['aColor', 'aSize', 'aLum']) sGeom.attributes[name].needsUpdate = true;
  }
  function applyLimit() {
    // number of stars with magnitude <= limitMag (the array is sorted)
    let lo = 0, hi = n;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (sortedMag[mid] <= limitMag) lo = mid + 1; else hi = mid; }
    sGeom.setDrawRange(0, lo);
  }
  applyLooks();
  applyLimit();
  const sMat = new THREE.ShaderMaterial({
    name: 'scenic-stars', vertexShader: STAR_VERT, fragmentShader: STAR_FRAG,
    uniforms: { ...shared, uBrightness, uPixelRatio },
    transparent: false, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const stars = new THREE.Points(sGeom, sMat);
  stars.name = 'scenic-stars';
  stars.frustumCulled = false;
  stars.renderOrder = 1;
  // the renderer in use decides the pixel ratio; the app may change it with the quality setting
  stars.onBeforeRender = (renderer) => { uPixelRatio.value = renderer.getPixelRatio(); };
  group.add(stars);

  // ---- Milky Way: a box around the camera, each pixel looked up from its view direction
  const eps = OBLIQUITY_J2000_DEG * Math.PI / 180, ce = Math.cos(eps), se = Math.sin(eps);
  // equatorial = rotX(ecliptic, +obliquity): the inverse of equatorialToEcliptic() in astro/planets.js
  const toEquatorial = new THREE.Matrix3().set(1, 0, 0, 0, ce, -se, 0, se, ce);
  const G = EQUATORIAL_TO_GALACTIC;
  const toGalactic = new THREE.Matrix3().set(G[0][0], G[0][1], G[0][2], G[1][0], G[1][1], G[1][2], G[2][0], G[2][1], G[2][2]).multiply(toEquatorial);
  const mUniforms = {
    ...shared, uMap: { value: null }, uMode: { value: 0 }, uToEquatorial: { value: toEquatorial }, uToGalactic: { value: toGalactic },
    uGain: { value: opts.milkyWayGain ?? DEFAULT_MILKY_WAY.gain }, uSaturation: { value: opts.milkyWaySaturation ?? DEFAULT_MILKY_WAY.saturation },
    uContrast: { value: opts.milkyWayContrast ?? DEFAULT_MILKY_WAY.contrast }, uMilky: { value: 1 }, uEncoding: { value: 1 }, uBrightness,
  };
  const mMat = new THREE.ShaderMaterial({
    name: 'scenic-milkyway', vertexShader: MILKY_VERT, fragmentShader: MILKY_FRAG, uniforms: mUniforms,
    side: THREE.BackSide, transparent: false, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const milky = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), mMat);
  milky.name = 'scenic-milkyway';
  milky.frustumCulled = false;
  milky.renderOrder = 0;
  milky.visible = false;
  group.add(milky);

  /** level (index in the manifest) and width of the map texture in use */
  let mapLevel = -1, mapWidth = 0;
  /** Which map level the screen needs: the Milky Way is diffuse, so about half a texel per pixel is enough. */
  function wantedLevel(fc, ctx) {
    const levels = maps.info('sky', 'milkyway')?.levels ?? [];
    const pxPerDeg = (fc?.pxPerRad ?? 1000) * (Math.PI / 180) * uPixelRatio.value;
    let lv = 0;
    while (lv < levels.length - 1 && levels[lv].w / 360 < 0.5 * pxPerDeg) lv++;
    return Math.max(0, Math.min(lv, milkyMaxLevel, ctx?.quality?.maxLevel ?? 2));
  }

  /**
   * Once per frame, after the worlds are placed (scenic plugin contract).
   * @param {Object} [fc] the renderer's frame context (pxPerRad is used to pick the map level)
   * @param {Object} [ctx] the scenic context (quality.maxLevel caps the map level; quality.starLimitMag, when the
   *   quality setting has one, sets the faintest star drawn)
   */
  function update(fc, ctx) {
    const q = ctx?.quality?.starLimitMag;
    if (typeof q === 'number' && q !== limitMag) { limitMag = q; applyLimit(); }
    let tex = null;
    if (maps?.has('sky', 'milkyway')) {
      const lg = Number(maps.info('sky', 'milkyway')?.linearGain);
      mUniforms.uEncoding.value = lg > 0 ? TUNED_LINEAR_GAIN / lg : 1;
      const lv = wantedLevel(fc, ctx);
      tex = maps.get('sky', 'milkyway', lv);
      if (tex && tex !== mUniforms.uMap.value) {
        // a sharper level has arrived (read its size now: the map manager frees the bitmap once it is uploaded)
        mapWidth = tex.image?.width || 0;
        mapLevel = (maps.info('sky', 'milkyway')?.levels ?? []).findIndex((l) => l.w === mapWidth);
      }
    }
    if (tex) { if (mUniforms.uMap.value !== tex) mUniforms.uMap.value = tex; mUniforms.uMode.value = 1; }
    // the glow stands in only when the edition has no Milky Way map at all (not while the map is still loading)
    else mUniforms.uMode.value = glow && !maps?.has('sky', 'milkyway') ? 2 : 0;
    milky.visible = mUniforms.uMode.value !== 0 && uBrightness.value > 0;
    stars.visible = uBrightness.value > 0;
  }

  return {
    name: 'sky',
    /** Add this to the scenic group. Its position does not matter: the sky is always centred on the camera. */
    object: group,
    update,
    setVisible(on) { group.visible = !!on; },
    /** Overall brightness of the sky, stars and Milky Way together (1 = normal, 0 = none). */
    setBrightness(x) { uBrightness.value = Math.max(0, Number(x) || 0); },
    /** Brightness of the Milky Way alone, map or glow, relative to its normal level (1 = normal, 0 = none). */
    setMilkyWayBrightness(x) { mUniforms.uMilky.value = Math.max(0, Number(x) || 0); },
    /**
     * How the Milky Way map is shown: { gain, saturation, contrast }, any subset (see the options of createSky).
     * A test that reads marker colours from a synthetic map asks for them unchanged: { gain: 1, saturation: 1, contrast: 1 }.
     */
    setMilkyWayLook({ gain, saturation, contrast } = {}) {
      if (Number.isFinite(gain)) mUniforms.uGain.value = Math.max(0, gain);
      if (Number.isFinite(saturation)) mUniforms.uSaturation.value = Math.max(0, saturation);
      if (Number.isFinite(contrast)) mUniforms.uContrast.value = Math.max(0.1, contrast);
    },
    /** Draw only stars brighter than this magnitude (the catalogue is complete to 6.5 and ends at 7.96). */
    setLimitMag(m) { limitMag = Number(m); applyLimit(); },
    /** Shift every star's magnitude (negative = brighter) along pointLook()'s scale, e.g. to follow an exposure. */
    setMagnitudeOffset(dm) { if (dm !== magOffset) { magOffset = Number(dm) || 0; applyLooks(); } },
    /** Turn the approximate galactic glow on or off (used only while there is no Milky Way map). ILLUSTRATIVE. */
    setGlow(on) { glow = !!on; },
    /**
     * Direction of a star, as a unit vector in scene (ecliptic J2000) axes.
     * @param {string|number} nameOrHr proper name ("Sirius") or HR number
     * @returns {THREE.Vector3|null}
     */
    starDirection(nameOrHr) { const d = starDirection(nameOrHr); return d ? new THREE.Vector3(d[0], d[1], d[2]) : null; },
    /** Catalogue record of a star by name or HR number: { hr, name, raDeg, decDeg, mag, bv, ... } or null. */
    findStar,
    /** Numbers for tests, the inspector and the credits. */
    stats() {
      const mode = mUniforms.uMode.value;
      return {
        stars: sGeom.drawRange.count, starsInCatalogue: n, limitMag, eyeLimitMag, magnitudeOffset: magOffset,
        brightness: uBrightness.value, glareDim: shared.uGlareDim.value,
        milkyWay: mode === 1 ? 'map' : mode === 2 ? 'glow' : 'none',
        milkyWayLevel: mode === 1 ? mapLevel : -1, milkyWayWidth: mode === 1 ? mapWidth : 0,
        hasMilkyWayMap: !!maps?.has('sky', 'milkyway'),
        milkyWayLook: { gain: mUniforms.uGain.value, saturation: mUniforms.uSaturation.value, contrast: mUniforms.uContrast.value, brightness: mUniforms.uMilky.value },
        /** what in the sky is not from an observation (empty when it is all real) */
        illustrative: mode === 2 ? ['Milky Way glow: a smooth formula along the real galactic plane, not an image of the sky'] : [],
        source: cat.source, fetchedAt: cat.fetchedAt,
      };
    },
    dispose() { sGeom.dispose(); sMat.dispose(); milky.geometry.dispose(); mMat.dispose(); },
  };
}
