// Automatic exposure of the scenic look (brief task 1.7), and the geometry it shares with the Sun's glare.
//
// Sunlight falls off as 1/d^2: a white surface at Neptune is 900 times darker than one at Earth, and the Sun's own
// disc is 46,000 times brighter than either (units: see lighting.js). No screen shows that range, so, like an eye or
// a camera, the scenic look picks an EXPOSURE (the multiplier `uExposure` of lighting.js) for what is in view.
//
//   'auto' (default)   The exposure suits the sunlight where the camera is looking: d^2 of the body the camera
//                      follows, corrected by the sunlit worlds actually in view, so a world 30 AU out is exposed as
//                      well as Earth is. It comes down when the Sun's disc fills much of the view, so that the disc
//                      shows its limb darkening and surface instead of a blank, and when a long lens is pointed so
//                      near the Sun that its glare would flood the frame.
//   'true'             "True sunlight": the exposure that is right at Earth, kept everywhere. This is what a camera
//                      locked at its Earth setting would record: Saturn about 90 times dimmer, Neptune about 900.
//                      There is deliberately NO adaptation to distance here: the whole point of the mode is a fixed
//                      yardstick, and any adaptation would make "900 times dimmer" untrue of what is on screen. (A
//                      person out there would not see it so dark: an eye adapts, which is what 'auto' shows.) Only
//                      the two stop-downs for the Sun itself remain, because a blank white screen shows nothing to
//                      anyone.
//
// The value moves towards its target over about half a second, as an eye adapts, and then SETTLES: once within half
// a per cent it snaps to the target and `settled` turns true, so a renderer that draws on demand can stop.
//
// Two more numbers come out of the same metering:
//   glareExposure   the exposure the Sun's glare is drawn with (sun.js). In 'auto' it gets only half of the distance
//                   compensation (in stops), see targetExposure(): with all of it the Sun would look exactly the same
//                   from Neptune as from Earth, and the picture would no longer say that it is a point out there.
//   glareDim        0..1, how much stars, the Milky Way and night lights are dimmed (the shared uniform uGlareDim):
//                   they are plain in a view that is mostly dark sky and fade as sunlit surface or an unhidden Sun
//                   takes over the view, as they do for an eye or a camera (no stars in Apollo's daylit pictures).
//
// Everything here is plain arithmetic on plain data (no three.js), so it runs under `node --test`.
import { AU_KM } from '../../astro/constants.js';

/** Sun's radius in AU, and the mean radiance of its disc in white-surface units (the same values as lighting.js). */
export const SUN_RADIUS_AU = 695700 / AU_KM;
export const SUN_DISC_RADIANCE = 1 / (SUN_RADIUS_AU * SUN_RADIUS_AU);

/** Auto exposure never goes outside this range: sunlight from 0.01 AU (2 solar radii) to 100 AU. */
export const EXPOSURE_MIN = 1e-4;
export const EXPOSURE_MAX = 1e4;
/**
 * When the Sun is the subject, the exposure that puts the disc's MEAN radiance at this level (in units of a white
 * sunlit surface at a correct exposure): the centre comes out a luminous near-white on the shoulder of the tone
 * curve, the limb at roughly a third of its radiance, so limb darkening and surface detail both read.
 */
export const SUN_SUBJECT_LEVEL = 0.9;
/** The glare's share of the distance compensation is worked out from a base exposure no lower than this (0.32 AU). */
export const GLARE_BASE_MIN = 0.1;
/**
 * The veil of the Sun's glare: its radiance at angle a (radians) from a Sun of glare strength 1 is GLARE_VEIL / a^2
 * (sun.js draws it; it is here because the exposure has to know how much of the frame it floods).
 */
export const GLARE_VEIL = 2.6e-4;
/**
 * The exposure is held down so that the veil is no brighter than this (exposed radiance, 1 = a white sunlit
 * surface) half a view-height from an unhidden Sun in the frame. Not reached in the app's ordinary 50 degree view
 * outside 0.2 AU; it is what stops a long lens pointed near the Sun from showing only a white frame.
 */
export const VEIL_MAX = 0.03;
/**
 * The Sun starts to pull the exposure down when its disc covers this fraction of the view, and owns it at the
 * second (a disc about 5% and 13% of the view's height across). The band is kept narrow on purpose: between a Sun
 * that blazes and a Sun that shows its face lies an exposure at which it is only a hard white disc.
 */
export const SUN_AREA_LO = 1.5e-3;
export const SUN_AREA_HI = 8e-3;
/** A sunlit disc starts to count for the metering at this lit area on screen (px^2), and counts fully at the second. */
export const DISC_AREA_LO = 30;
export const DISC_AREA_HI = 450;
/** Below this apparent radius (px) a world is a point of light and is not metered (index.js uses the same number). */
export const METER_MIN_PX = 1.4;
/**
 * In a world's shadow, with next to nothing sunlit in view, an eye or a camera opens up: by up to this factor
 * (about two and a half stops). It is what lets Saturn's rings be seen glowing from behind the planet.
 */
export const SHADE_BOOST = 6;
/** Standing on a world: the place's own exposure may exceed the metered one by at most this factor. */
export const PLACE_OVER = 2;
/**
 * Highlight protection: a sunlit world that shows a real disc in the frame is exposed at most this many times over
 * its own correct exposure (1 / the sunlight on it), however dark the rest of the frame is. Standing on the night
 * side of Europa, the eye opens up for the dark ground and the dark sky, and Jupiter, 12 degrees wide and in full
 * sunlight, came out plain white.
 */
export const HIGHLIGHT_OVER = 1.25;
/** The boost is whole while less than SHADE_LIT_LO of the view is brightly sunlit, and gone at SHADE_LIT_HI. */
export const SHADE_LIT_LO = 0.002;
export const SHADE_LIT_HI = 0.03;
/** Stars are at full strength while less than DIM_LO of the view is brightly sunlit, and gone at DIM_HI. */
export const DIM_LO = 0.015;
export const DIM_HI = 0.22;
/** An unhidden Sun inside the frame dims the sky by up to this much on its own. */
export const SUN_DIM_MAX = 0.9;
/** Adaptation time constant, seconds: 95% of a change is done after three of these (about half a second). */
export const ADAPT_TAU = 0.16;
/** Within this (natural log of the ratio; 0.004 = 0.4%) the exposure snaps to its target and is settled. */
export const SETTLE_TOL = 0.004;
/** Longest time step taken in one frame, so the adaptation is still seen after the renderer has been idle. */
export const ADAPT_MAX_DT = 1 / 30;

/** Tangent of half the app's ordinary field of view (50 degrees). */
const REF_VIEW_HALF = Math.tan((25 * Math.PI) / 180);

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => Math.hypot(a[0], a[1], a[2]);
/** Angle between two vectors, accurate for very small and very large angles alike (acos is not). */
function angleBetween(a, b) {
  const cx = a[1] * b[2] - a[2] * b[1], cy = a[2] * b[0] - a[0] * b[2], cz = a[0] * b[1] - a[1] * b[0];
  return Math.atan2(Math.hypot(cx, cy, cz), dot(a, b));
}

// ------------------------------------------------------------------------------------------------ eclipse geometry

/**
 * A disc partly covered by another disc in front of it, as in a solar eclipse. All three arguments are angles in
 * the same unit (or any lengths in the same unit).
 *   fraction  the part of the disc that is NOT covered: 1 when the discs do not touch; 0 when the occulter is
 *             larger and covers the disc; 1 - (ro/rs)^2 when a smaller occulter lies wholly inside (annular); the
 *             lens-shaped overlap in between
 *   shift     how far the centre of light of what is left lies from the disc's centre, on the side away from the
 *             occulter (0 when clear, up to rs for the last sliver): where a glare should be centred
 * Written to stay accurate when the occulter is enormously larger than the disc (a planet's limb against the Sun),
 * where the textbook formula loses all its digits.
 * @param {number} rs radius of the disc (the Sun)
 * @param {number} ro radius of the occulting disc
 * @param {number} sep separation of the two centres
 * @returns {{fraction:number, shift:number}}
 */
export function coverOf(rs, ro, sep) {
  if (!(rs > 0)) return { fraction: sep >= ro ? 1 : 0, shift: 0 }; // a point: seen or not
  if (!(ro > 0) || sep >= rs + ro) return { fraction: 1, shift: 0 };
  if (sep <= ro - rs) return { fraction: 0, shift: 0 };
  // The covered part's first moment about the disc's centre is (the occulter's share of it) x sep, whatever the
  // shapes: the two circular segments' own moments, 2/3 h^3 each, cancel. What is left balances it.
  if (sep <= rs - ro) return { fraction: 1 - (ro * ro) / (rs * rs), shift: (ro * ro * sep) / (rs * rs - ro * ro) };
  // The limbs cross in two points. x1 = distance from the disc's centre to the chord joining them (negative when
  // the chord lies beyond the centre), x2 = the same for the occulter; h = half the chord.
  const x1 = ((sep - ro) * (sep + ro) + rs * rs) / (2 * sep);
  const x2 = sep - x1;
  const h = Math.sqrt(Math.max(0, rs * rs - x1 * x1));
  // area of the circular segment a chord cuts from a circle of radius r, the chord at distance x from the centre
  const segment = (r, x) => {
    const phi = Math.atan2(h, x);
    // phi - sin(phi) cos(phi) cancels badly for a small angle (a huge occulter): use its series there
    return r * r * (phi < 1e-2 ? (2 / 3) * phi * phi * phi * (1 - phi * phi / 5) : phi - Math.sin(phi) * Math.cos(phi));
  };
  const mine = segment(rs, x1), theirs = segment(ro, x2);
  const left = Math.PI * rs * rs - mine - theirs;
  if (!(left > 0)) return { fraction: 0, shift: 0 };
  return { fraction: Math.min(1, left / (Math.PI * rs * rs)), shift: Math.min(rs, (theirs * sep) / left) };
}

/**
 * Fraction of a disc that is not covered by another disc in front of it ({@link coverOf}, the fraction alone).
 * @param {number} rs radius of the disc (the Sun)
 * @param {number} ro radius of the occulting disc
 * @param {number} sep separation of the two centres
 * @returns {number} 0..1
 */
export const visibleFraction = (rs, ro, sep) => coverOf(rs, ro, sep).fraction;

/**
 * How far a line of sight clears the limb of an ellipsoid, as an angle in the space where the ellipsoid is the unit
 * sphere (positive: clear of it). `toBody` = body centre minus camera, `dir` = the line of sight.
 */
function scaledMargin(frame, radii, toBody, dir) {
  const cam = [-dot(toBody, frame.x) / radii[0], -dot(toBody, frame.y) / radii[1], -dot(toBody, frame.z) / radii[2]];
  const v = [dot(dir, frame.x) / radii[0], dot(dir, frame.y) / radii[1], dot(dir, frame.z) / radii[2]];
  const limb = Math.asin(Math.min(1, 1 / norm(cam)));
  return angleBetween([-cam[0], -cam[1], -cam[2]], v) - limb;
}

/**
 * Fraction of the Sun's disc that the camera can see past the worlds in front of it (0 = hidden, 1 = clear).
 * Every visible world is tested, as a circle against a circle in angle; a flattened world that is drawn as a disc
 * (so its body frame is known) is tested with its true ellipsoid limb, so the glare goes out exactly where the
 * drawn Sun goes behind the drawn planet, at Saturn's pole as at its equator. Several partial covers multiply.
 * @param {number[]} camPos camera position, scene axes, AU
 * @param {number[]} sunPos the Sun's centre, scene axes, AU (ctx.sunPos)
 * @param {Iterable<Object>} items ITEM records of scenic/index.js (uses e.rel, e.visible, radiiAu, frame)
 * @returns {{fraction:number, by:string|null, offset:number[]}} `by` = id of the world that hides most, or null;
 *   `offset` = where the centre of light of the visible part lies, as a small vector (radians, scene axes, across
 *   the line of sight) to add to the unit direction of the Sun's centre
 */
export function sunVisibleFraction(camPos, sunPos, items) {
  const toSun = [sunPos[0] - camPos[0], sunPos[1] - camPos[1], sunPos[2] - camPos[2]];
  const dSun = norm(toSun);
  const offset = [0, 0, 0];
  if (!(dSun > SUN_RADIUS_AU)) return { fraction: 1, by: null, offset };
  const rs = Math.asin(SUN_RADIUS_AU / dSun);
  const sunDir = [toSun[0] / dSun, toSun[1] / dSun, toSun[2] / dSun];
  let fraction = 1, by = null, least = 1;
  for (const it of items) {
    const e = it.e;
    if (!e || !e.visible) continue; // a hidden world is not drawn, so it hides nothing
    const bx = e.rel[0] - camPos[0], by_ = e.rel[1] - camPos[1], bz = e.rel[2] - camPos[2];
    const d = Math.hypot(bx, by_, bz);
    const R = it.radiiAu;
    if (!(d > 0) || d >= dSun) continue; // only worlds nearer than the Sun can hide it
    const ro = Math.asin(Math.min(1, R[0] / d)); // by the equatorial (largest) radius: a safe first test
    // nearly every world is nowhere near the Sun in the sky: drop those with one dot product
    if ((bx * sunDir[0] + by_ * sunDir[1] + bz * sunDir[2]) / d < Math.cos(Math.min(Math.PI, ro + rs + 1e-3))) continue;
    const toBody = [bx, by_, bz];
    const sep = angleBetween(toBody, sunDir);
    if (sep >= ro + rs) continue;
    let roEff = ro;
    const flattened = (R[0] - Math.min(R[1], R[2])) / R[0] > 2e-3;
    if (flattened && it.frame && sep > 1e-9) {
      // Where is the true limb along the line from the Sun's centre to the body's centre? Measure the clearance in
      // the unit-sphere space (exact at the limb itself), and its scale by a small step towards the body.
      const m0 = scaledMargin(it.frame, R, toBody, sunDir);
      const step = Math.max(sep * 1e-4, 1e-9);
      const k = Math.sin(step) / Math.sin(sep);
      // sunDir turned by `step` towards the body's centre (spherical interpolation, unit length to first order)
      const c0 = Math.sin(sep - step) / Math.sin(sep);
      const dir2 = [c0 * sunDir[0] + k * toBody[0] / d, c0 * sunDir[1] + k * toBody[1] / d, c0 * sunDir[2] + k * toBody[2] / d];
      const scale = (m0 - scaledMargin(it.frame, R, toBody, dir2)) / step;
      if (scale > 0.5 && scale < 2) roEff = sep - m0 / scale;
    }
    const cover = coverOf(rs, roEff, sep);
    const f = cover.fraction;
    if (f < least) { least = f; by = it.body?.id ?? null; }
    fraction *= f;
    if (fraction <= 0) break;
    if (cover.shift > 0 && sep > 1e-12) {
      // away from the occulter: the part of (Sun direction - body direction) that lies across the line of sight
      const c = Math.cos(sep), k = cover.shift / Math.sin(sep);
      for (let i = 0; i < 3; i++) offset[i] += k * (c * sunDir[i] - toBody[i] / d);
    }
  }
  if (fraction <= 0) return { fraction: 0, by, offset: [0, 0, 0] };
  return { fraction, by: fraction < 1 ? by : null, offset };
}

// ------------------------------------------------------------------------------------------------------- metering

/** Camera axes (unit vectors in scene axes) from a three.js camera's world matrix, or null when there is none. */
function cameraAxes(camera) {
  const m = camera?.matrixWorld?.elements;
  if (!m) return null;
  return { right: [m[0], m[1], m[2]], up: [m[4], m[5], m[6]], forward: [-m[8], -m[9], -m[10]] };
}

/**
 * Where a disc falls on the screen: its area inside the viewport (px^2) and how far its centre is inside the frame.
 * A box-overlap estimate: exact for a disc wholly inside or one that covers the whole view, smooth in between,
 * which is what a meter needs (no jumps as a world crosses the edge of the frame).
 */
function onScreen(axes, toCentre, px, W, H, pxPerRad) {
  if (!axes) return { area: Math.min(Math.PI * px * px, W * H), inside: 1 }; // no camera given: assume it is in view
  const z = dot(toCentre, axes.forward);
  if (!(z > 0)) return { area: 0, inside: 0 };
  const sx = W / 2 + (dot(toCentre, axes.right) / z) * pxPerRad;
  const sy = H / 2 - (dot(toCentre, axes.up) / z) * pxPerRad;
  const ox = Math.max(0, Math.min(sx + px, W) - Math.max(sx - px, 0));
  const oy = Math.max(0, Math.min(sy + px, H) - Math.max(sy - px, 0));
  const box = ox * oy, full = 4 * px * px;
  // a disc fills pi/4 of its box; once the box is mostly cut off by the frame, what is left of it is all disc
  const area = full > 0 ? box * (Math.PI / 4 + (1 - Math.PI / 4) * (1 - box / full)) : 0;
  const margin = 0.06 * Math.min(W, H);
  const inside = smoothstep(-margin, margin, Math.min(sx, W - sx, sy, H - sy));
  return { area, inside };
}

/**
 * @typedef {Object} Metering what the camera sees, reduced to the numbers the exposure depends on
 * @property {'auto'|'true'} mode
 * @property {number} dRef distance from the Sun (AU) of what the camera follows
 * @property {number} viewArea viewport area, px^2
 * @property {number} [viewHalf] tangent of half the vertical field of view (default: the app's 50 degree view)
 * @property {{d:number, px:number, visible:number, inView:number, onScreen:number, by:string|null, offset:number[]}} sun
 *   d = camera to Sun (AU); px = apparent radius; visible = fraction of the disc not hidden by a world (0..1) and
 *   by = the world that hides it; offset = centre of light of the visible part (see sunVisibleFraction);
 *   inView = fraction of the disc inside the frame; onScreen = 0..1, 1 when its centre is well inside the frame
 * @property {{id:string, irr:number, area:number, albedo:number}[]} discs sunlit worlds drawn as discs:
 *   irr = sunlight on them (1 / d^2), area = lit area inside the frame (px^2)
 */

/**
 * Meter the view: reduce the frame context and the scenic items to a {@link Metering}.
 * Reads only fresh values (e.rel, e.camDist, e.visible, radiiAu, surface.albedo), so it can run before the scenic
 * module has placed its meshes for the frame.
 * @param {Object} fc frame context of renderer.js (F, camPos, pxPerRad, width, height, sunlight, camera)
 * @param {{items:Map<string,Object>, sunPos?:number[]}} ctx
 * @returns {Metering}
 */
export function meterView(fc, ctx) {
  const F = fc.F, W = fc.width, H = fc.height, f = fc.pxPerRad;
  const cam = [fc.camPos.x, fc.camPos.y, fc.camPos.z];
  const sunPos = ctx.sunPos ?? [-F[0], -F[1], -F[2]];
  const axes = cameraAxes(fc.camera);
  const each = () => (ctx.items?.values ? ctx.items.values() : ctx.items ?? []);

  const discs = [];
  for (const it of each()) {
    const e = it.e;
    if (!e || !e.visible) continue;
    const bx = e.rel[0] - cam[0], by = e.rel[1] - cam[1], bz = e.rel[2] - cam[2];
    const dc = Math.hypot(bx, by, bz);
    const px = (it.radiiAu[0] / Math.max(dc, 1e-12)) * f;
    if (px < METER_MIN_PX) continue;
    const toBody = [bx, by, bz];
    const h = [e.rel[0] + F[0], e.rel[1] + F[1], e.rel[2] + F[2]]; // heliocentric
    const dSun = norm(h) || 1e-9;
    // lit fraction of the disc: (1 + cos phase) / 2, phase = angle Sun - body - camera
    const lit = 0.5 * (1 + dot(h, toBody) / (dSun * Math.max(dc, 1e-12)));
    const area = onScreen(axes, toBody, px, W, H, f).area * lit;
    if (area > 0) discs.push({ id: it.body?.id ?? '', irr: 1 / (dSun * dSun), area, albedo: it.surface?.albedo ?? 0.3 });
  }

  const toSun = [sunPos[0] - cam[0], sunPos[1] - cam[1], sunPos[2] - cam[2]];
  const d = norm(toSun) || 1e-9;
  const spx = (SUN_RADIUS_AU / d) * f;
  const scr = onScreen(axes, toSun, spx, W, H, f);
  const vis = sunVisibleFraction(cam, sunPos, each());
  const sun = { d, px: spx, visible: vis.fraction, by: vis.by, offset: vis.offset, inView: spx > 0 ? Math.min(1, scr.area / (Math.PI * spx * spx)) : scr.inside, onScreen: scr.inside };

  // What the camera follows is at F. When that is the Sun itself there is no sunlit subject there, so the sunlight
  // at the camera stands in (a craft beside the camera would be lit by it); blended so nothing jumps on the way.
  const dF = norm(F), dCam = norm([F[0] + cam[0], F[1] + cam[1], F[2] + cam[2]]);
  const t = smoothstep(0.02, 0.1, dF);
  const dRef = dCam + (dF - dCam) * t;

  return { mode: fc.sunlight === 'true' ? 'true' : 'auto', dRef, viewArea: Math.max(1, W * H), viewHalf: H / 2 / f, sun, discs };
}

// ------------------------------------------------------------------------------------------------------- the rule

/**
 * The exposure a view calls for. Pure: the same metering always gives the same answer.
 *
 * base           'true': 1 (the Earth value). 'auto': 1 / (sunlight on the subject) = dRef^2, where the sunlit discs
 *                in view pull the "subject" towards the most brightly lit of them as they grow on screen (so a world
 *                looked at through a long lens is exposed for itself, not for the craft the camera rides on);
 *                clamped to EXPOSURE_MIN..EXPOSURE_MAX.
 * exposure       base, brought down to the Sun-as-subject value as the Sun's disc takes over the view (by area,
 *                blended in stops between SUN_AREA_LO and SUN_AREA_HI), and held down so that the glare of a Sun
 *                in the frame does not flood it (VEIL_MAX; a matter for long lenses).
 *                In a world's shadow with nothing sunlit in view it is raised by up to SHADE_BOOST ('auto' only).
 * glareExposure  exposure / sqrt(base). A lens or an eye scatters a fixed share of the Sun's light, so with a
 *                correct exposure the glare is as strong at Neptune as at Earth: the camera's gain is up 900 times
 *                and the Sun is 900 times fainter. That is true, but it hides the one thing the picture should say,
 *                that the Sun out there is a brilliant point. So the glare gets half of the distance compensation
 *                (in stops): in 'auto' it fades as 1/d instead of not at all; in 'true' (base = 1) it follows the
 *                exposure exactly, 1/d^2. Inside Mercury's orbit (base below GLARE_BASE_MIN) the half-rule stops
 *                growing the glare, so that a lowered exposure shows the disc and not a wash of glare over it.
 * glare          glareExposure / d_sun^2: how strong the Sun's glare is; 1 = the Sun from Earth at Earth's exposure.
 * glareDim       see the file header.
 * @param {Metering} m
 * @returns {{exposure:number, base:number, glareExposure:number, glare:number, glareDim:number, sunWeight:number}}
 */
/**
 * The most exposure the sunlit discs in view allow before one of them burns out (see HIGHLIGHT_OVER): for each, its
 * own correct exposure times HIGHLIGHT_OVER, blended in (in stops) as the disc grows from DISC_AREA_LO to
 * DISC_AREA_HI lit pixels, so that a far-off dot holds nothing back and a thin backlit crescent very little.
 * @param {Metering} m
 * @param {number} exposure the exposure otherwise called for
 * @returns {number} `exposure`, or less
 */
export function highlightCap(m, exposure) {
  let e = exposure;
  for (const d of m.discs) {
    const g = smoothstep(DISC_AREA_LO, DISC_AREA_HI, d.area);
    const cap = HIGHLIGHT_OVER / d.irr;
    if (g > 0 && e > cap) e = Math.exp((1 - g) * Math.log(e) + g * Math.log(cap));
  }
  return e;
}

export function targetExposure(m) {
  let base = 1;
  if (m.mode !== 'true') {
    const dRef = Math.max(m.dRef, 1e-3);
    base = dRef * dRef;
    let sw = 0, sp = 0, most = 0;
    for (const d of m.discs) {
      const g = smoothstep(DISC_AREA_LO, DISC_AREA_HI, d.area);
      if (g <= 0) continue;
      most = Math.max(most, g);
      sw += g;
      sp += g * d.irr ** 4; // a steep mean: the most brightly lit world in view dominates, as it does for an eye
    }
    // blended in stops, by how much of a disc the largest of them is
    if (sw > 0) base = Math.exp((1 - most) * Math.log(base) - most * 0.25 * Math.log(sp / sw));
    base = clamp(base, EXPOSURE_MIN, EXPOSURE_MAX);
  }
  const s = m.sun;
  const sunArea = s ? (Math.PI * s.px * s.px * s.visible * s.inView) / m.viewArea : 0;
  const w = sunArea > 0 ? smoothstep(Math.log10(SUN_AREA_LO), Math.log10(SUN_AREA_HI), Math.log10(sunArea)) : 0;
  const forDisc = Math.min(base, SUN_SUBJECT_LEVEL / SUN_DISC_RADIANCE);
  let exposure = w > 0 ? Math.exp((1 - w) * Math.log(base) + w * Math.log(forDisc)) : base;
  if (m.mode !== 'true' && s && s.visible < 1) {
    // the camera is in a world's shadow (wholly when visible = 0): open up, unless sunlit ground fills the view
    let lit = 0;
    for (const d of m.discs) lit += (d.area / m.viewArea) * Math.min(1, 4 * d.albedo * d.irr * exposure);
    const shade = (1 - s.visible) ** 2 * (1 - smoothstep(SHADE_LIT_LO, SHADE_LIT_HI, lit));
    exposure *= Math.exp(shade * Math.log(SHADE_BOOST));
  }
  if (m.mode !== 'true') exposure = Math.min(exposure, highlightCap(m, exposure));
  const glarePerExposure = 1 / Math.sqrt(Math.max(base, GLARE_BASE_MIN));
  const half = Math.atan(m.viewHalf ?? REF_VIEW_HALF); // half the field of view, radians
  if (s && s.visible > 0 && s.onScreen > 0) {
    // the veil half a view-height from the Sun, per unit of exposure; the exposure that puts it at VEIL_MAX
    const cap = (VEIL_MAX * half * half * s.d * s.d) / (GLARE_VEIL * glarePerExposure * s.visible * s.onScreen);
    exposure *= (1 + (exposure / cap) ** 4) ** -0.25; // a smooth "the smaller of the two"
  }
  const glareExposure = exposure * glarePerExposure;
  const glare = s ? glareExposure / (s.d * s.d) : 0;

  // Fraction of the view that is brightly lit: each world's lit area, weighted by how bright it comes out at this
  // exposure (a world that is dim on screen, as in 'true' mode far out, hides no stars), plus the Sun's own disc.
  let bright = sunArea * Math.min(1, 4 * SUN_DISC_RADIANCE * exposure);
  for (const d of m.discs) bright += (d.area / m.viewArea) * Math.min(1, 4 * d.albedo * d.irr * exposure);
  const dimSurface = smoothstep(DIM_LO, DIM_HI, bright);
  // an unhidden Sun in the frame: by how bright its veil lies over the frame, relative to the Sun from Earth in
  // the app's 50 degree view (in that view this is simply the glare strength), from nothing at a thousandth of it
  const refHalf = Math.atan(REF_VIEW_HALF);
  const veil = (glare * refHalf * refHalf) / (half * half);
  // (a little later than at first: the opening view, 3.5 AU out with the Sun in the frame, had a sky almost empty of stars)
  const dimSun = s ? s.visible * s.onScreen * SUN_DIM_MAX * smoothstep(-2.4, 0.1, Math.log10(Math.max(veil, 1e-12))) : 0;
  // and at an exposure taken down for the Sun's disc (w) no star could register at all
  const glareDim = 1 - (1 - dimSurface) * (1 - dimSun) * (1 - w);
  return { exposure, base, glareExposure, glare, glareDim, sunWeight: w };
}

/**
 * One step of the adaptation: move the current values towards the target as an eye does, exponentially in stops
 * with time constant `tau`; within SETTLE_TOL it lands exactly on the target and reports `settled`.
 * @param {{exposure:number, glareExposure:number, glareDim:number}} cur
 * @param {{exposure:number, glareExposure:number, glareDim:number}} target
 * @param {number} dt seconds since the last step (Infinity: jump to the target)
 * @param {number} [tau] seconds
 * @returns {{exposure:number, glareExposure:number, glareDim:number, settled:boolean}}
 */
export function adaptStep(cur, target, dt, tau = ADAPT_TAU) {
  // A frame with no usable numbers (a date so far off that a world has no position) must not poison the eye for
  // good: an unusable target is ignored, and an unusable present value jumps straight to the target. (One absurd
  // date typed into the date box left the whole Scenic picture flat grey until the page was reloaded.)
  const good = (v) => Number.isFinite(v.exposure) && v.exposure > 0 && Number.isFinite(v.glareExposure) && v.glareExposure > 0 && Number.isFinite(v.glareDim);
  if (!good(target)) return { exposure: cur.exposure, glareExposure: cur.glareExposure, glareDim: cur.glareDim, settled: true };
  if (!good(cur)) return { exposure: target.exposure, glareExposure: target.glareExposure, glareDim: target.glareDim, settled: true };
  const k = dt === Infinity ? 1 : 1 - Math.exp(-Math.max(0, dt) / tau);
  const stops = (a, b) => Math.exp(Math.log(a) + (Math.log(b) - Math.log(a)) * k);
  const next = {
    exposure: stops(cur.exposure, target.exposure),
    glareExposure: stops(cur.glareExposure, target.glareExposure),
    glareDim: cur.glareDim + (target.glareDim - cur.glareDim) * k,
  };
  const near = (a, b) => Math.abs(Math.log(a / b)) < SETTLE_TOL;
  const settled = near(next.exposure, target.exposure) && near(next.glareExposure, target.glareExposure)
    && Math.abs(next.glareDim - target.glareDim) < SETTLE_TOL;
  return settled
    ? { exposure: target.exposure, glareExposure: target.glareExposure, glareDim: target.glareDim, settled: true }
    : { ...next, settled: false };
}

/**
 * The exposure of the scenic look, with its memory: meter, adapt, report.
 *
 *   const exposure = createExposure();
 *   // each frame, before anything reads the shared uniforms:
 *   const ex = exposure.update(fc, { items, sunPos });
 *   setExposure(ex.exposure); sharedUniforms().uGlareDim.value = ex.glareDim;
 *   if (!ex.settled) invalidate();        // draw-on-demand: keep drawing until the eye has adapted
 *
 * @param {{tau?:number, now?:()=>number}} [opts] `now` returns seconds (default: performance.now() / 1000)
 */
export function createExposure(opts = {}) {
  const tau = opts.tau ?? ADAPT_TAU;
  const now = opts.now ?? (() => performance.now() / 1000);
  /**
   * The current values. `sun` is this frame's {@link Metering} record of the Sun (not smoothed: geometry is already
   * continuous), `glare` the strength of its glare at the adapted exposure, `target` what the view calls for.
   */
  const state = {
    exposure: 1, glareExposure: 1, glareDim: 0, glare: 0, settled: true, mode: 'auto',
    sun: { d: 1, px: 0, visible: 1, inView: 0, onScreen: 0, by: null, offset: [0, 0, 0] }, target: null, metering: null,
  };
  let fresh = true, last = 0;
  return {
    state,
    /**
     * Meter this frame's view and step the adaptation.
     * @param {Object} fc frame context
     * @param {{items:Map<string,Object>, sunPos?:number[], placeExposure?:number|null, placeFree?:boolean}} ctx
     * @param {number} [t] time in seconds (default: the clock given at creation)
     * @returns {typeof state}
     */
    update(fc, ctx, t = now()) {
      const m = meterView(fc, ctx);
      const target = targetExposure(m);
      // "View from here" on a world: the place's own exposure (ctx.placeExposure, from the ground plugin) replaces
      // the metered one, the glare keeping its proportion. Not in "true sunlight", which is one fixed exposure.
      // It is held to PLACE_OVER times what the sunlit worlds in view call for, so that a planet in the sky is not
      // burnt out to white by an eye opened up for ground under a low Sun; except under an opaque sky
      // (ctx.placeFree), where there is nothing in the sky to burn out and the gloom would otherwise stay too dark.
      if (ctx.placeExposure > 0 && m.mode !== 'true') {
        // (and never past what keeps a sunlit world in that sky from burning out, unless the sky is opaque)
        const e = ctx.placeFree ? ctx.placeExposure : highlightCap(m, Math.min(ctx.placeExposure, target.exposure * PLACE_OVER));
        target.glareExposure *= e / target.exposure;
        target.exposure = e;
      }
      const dt = fresh ? Infinity : clamp(t - last, 0, ADAPT_MAX_DT);
      fresh = false;
      last = t;
      Object.assign(state, adaptStep(state, target, dt, tau));
      state.mode = m.mode;
      state.sun = m.sun;
      state.glare = state.glareExposure / (m.sun.d * m.sun.d);
      state.target = target;
      state.metering = m;
      return state;
    },
    /** Forget the adaptation: the next update jumps straight to its target (call when the scenic look is switched on). */
    reset() { fresh = true; },
  };
}
