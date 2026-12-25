// What is in the sky of an observer (brief Stage 2, task 2.6): for the Sun and every world worth naming, where it
// stands, how big it looks, how much of it is lit and how bright it is; the same in plain words for a writer's
// notes; and the next sunrise, sunset, noon and eclipse. Pure mathematics: no DOM, no three.js of its own.
// The observer (where the eye is, which way is up) comes from observer.js.
//
// What is and is not modelled
//   - LIGHT-TIME IS IGNORED. Directions are geometric: where each world IS at the given instant, not where its light
//     left from. For the Sun, and for a planet or moon seen from its own neighbourhood, the difference is at most the
//     aberration of light, about 20 arcseconds (0.006 degrees) at Earth's orbital speed. It matters only for fast
//     things seen from far away: Io seen from Earth is shown where it is now, some 40 minutes of its orbit (5 degrees
//     round Jupiter, 12 arcseconds on Earth's sky) ahead of where a telescope on Earth would see it.
//   - No refraction. On Earth the real Sun still shows when it is about half a degree below the true horizon, so a
//     real sunrise comes about two minutes before the one computed here (at mid latitudes).
//   - Sizes are of the reference ellipsoid (IAU radii): the widest extent of the disc as seen from the observer.
//     Rings, mountains and atmospheres are not counted.
//   - Brightness is that of a sphere of the world's albedo (lighting.js sphereMagnitude). How it fades with phase
//     depends on the surface: a world with air or cloud fades as a smooth matte ball does; an airless world of rock
//     or ice fades faster, as the Moon does (one eleventh as bright at half phase as at full), in the measure its
//     surface record calls it Moon-like (see phaseRoughness). Good to a few tenths of a magnitude for most worlds,
//     worse for a thin crescent and for anything seen from very close.
//   - Shadows are not applied to brightness: a moon inside its planet's shadow is still listed at its sunlit
//     magnitude.
//   - Daylight: from the ground of a world whose air scatters sunlight (Earth, Mars) the day sky hides every point
//     of light fainter than magnitude -5; those entries are marked `lostInDaylight`. An airless world's day sky is
//     black, and nothing is hidden there.
import { AU_KM, DEG, GM_SUN } from '../astro/constants.js';
import { vsub, vdot, vcross, vlen, vscale } from '../astro/vec3.js';
import { formatJd } from '../astro/time.js';
import { sphereMagnitude, SUN_MAG_1AU } from '../scene/scenic/lighting.js';
import { coverOf, SUN_RADIUS_AU } from '../scene/scenic/exposure.js';
import { surfaceOf } from '../data/surfaces.js';
import { atmosphereOf, verticalOpticalDepths } from '../data/atmospheres.js';
import { allBodies, getBody, getState, getStateUncached, getBodyFrame, moonsOf, getMu } from './ephemeris.js';
import { existsAt, positionOf, isSetAside } from './custom.js';
import { fleetAt, isFleet } from './fleets.js';
import { observerState, radiiOf } from './observer.js';

/** The Moon's apparent diameter from Earth, degrees: the yardstick of sizeInWords (it ranges from 0.49 to 0.56). */
export const MOON_FROM_EARTH_DEG = 0.52;
/** Faintest magnitude the naked eye sees under a dark sky. */
export const NAKED_EYE_MAG = 6.5;
/** Smallest disc the eye can tell from a point, degrees (one arcminute). */
export const DISC_MIN_DEG = 1 / 60;
/** An eclipse counts when at least this fraction of the Sun's disc is covered (so a transit of a speck does not). */
export const ECLIPSE_MIN_COVER = 0.005;
/**
 * Under a sunlit sky of air, a point of light has to be brighter than this magnitude to be seen. Venus at its very
 * best (-4.9) can be picked out of Earth's day sky by someone who knows exactly where to look, and nothing fainter
 * can: so nothing up to and including Venus is called visible by day, and the words "brighter than Venus ever gets
 * from Earth" (brightnessInWords, below -5) mark what is.
 */
const DAYLIGHT_POINT_MAG = -5;
/**
 * The Sun is said to be "on the horizon" when its centre is within this many degrees of level (the rule of the
 * panel's own line in src/ui/beThere.js: three quarters of a degree, about one and a half widths of the Sun seen
 * from Earth), or when its disc is cut by the true horizon. See sunOnHorizon.
 */
const ON_HORIZON_DEG = 0.75;

/**
 * @typedef {Object} SkyEntry
 * @property {string} id
 * @property {string} name
 * @property {'body'|'object'} kind
 * @property {string} type         catalog type ('star', 'planet', 'moon', ...) or the user's object type
 * @property {number[]} dir        unit vector from the observer, ecliptic J2000
 * @property {number} distKm
 * @property {number} azDeg        0..360 in the observer's axes (see ObserverState.bearing)
 * @property {number} altDeg       -90..90 above the observer's level plane
 * @property {number} sizeDeg      apparent diameter, degrees (0 for the user's objects)
 * @property {number} lit          0..1 fraction of the disc that is sunlit as seen from here (1 for the Sun; NaN for
 *                                 the user's objects)
 * @property {number} mag          apparent magnitude from here (NaN when it cannot be estimated)
 * @property {boolean} above       above the true horizon (any part of the disc) and so not behind the host. For the
 *                                 host itself: true from orbit (it is in view below), false on its surface (it is
 *                                 the ground)
 * @property {null|'host'|'haze'|string} hiddenBy  what hides it: the host, an opaque sky, or the id of a world in front
 * @property {boolean} isHost
 * @property {boolean} lostInDaylight  true when it is above the horizon and nothing is in front of it, yet it cannot
 *                                 be seen because the day sky is too bright: the observer stands on a world whose air
 *                                 scatters sunlight (skyKindFromGround 'air'), the Sun is up and not wholly eclipsed,
 *                                 and this is a world showing no disc (under one arcminute) and fainter than
 *                                 magnitude -5. Always false for the Sun, the host, anything showing a disc (the
 *                                 Moon from Earth, Phobos from Mars), the user's objects (their brightness is not
 *                                 known), and everything seen from an airless world, from orbit or from space
 */

// ------------------------------------------------------------------------------------------------- small helpers

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const mod360 = (x) => ((x % 360) + 360) % 360;
/** Angle between two vectors, accurate for very small angles (acos is not). */
function angleBetween(a, b) {
  return Math.atan2(vlen(vcross(a, b)), vdot(a, b));
}
const the = (name) => (name === 'Sun' || name === 'Moon' ? `the ${name}` : name);
const The = (name) => (name === 'Sun' || name === 'Moon' ? `The ${name}` : name);

/**
 * The outline of a world's ellipsoid seen from far off along `view` (from the observer towards the world): the widest
 * and narrowest half-widths of its disc in km, and `toward(d)`, the half-width in the direction of `d` across the
 * sky. The shadow of an ellipsoid of shape matrix Q on a plane is the ellipse P Q P^T.
 */
function outline(body, jd, view) {
  const [a, b, c] = radiiOf(body);
  if (Math.abs(a - c) < 1e-4 * a && Math.abs(a - b) < 1e-4 * a) return { maxKm: a, minKm: a, toward: () => a };
  const frame = getBodyFrame(body.id, jd);
  const pick = Math.abs(view[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const e1 = vscale(vcross(view, pick), 1 / vlen(vcross(view, pick)));
  const e2 = vcross(view, e1);
  const q = (u, v) => a * a * vdot(u, frame.x) * vdot(v, frame.x) + b * b * vdot(u, frame.y) * vdot(v, frame.y) + c * c * vdot(u, frame.z) * vdot(v, frame.z);
  const m11 = q(e1, e1), m12 = q(e1, e2), m22 = q(e2, e2);
  const tr = m11 + m22, det = m11 * m22 - m12 * m12;
  const root = Math.sqrt(Math.max(0, tr * tr / 4 - det));
  const maxKm = Math.sqrt(tr / 2 + root), minKm = Math.sqrt(Math.max(tr / 2 - root, 0));
  const toward = (d) => {
    const x = vdot(d, e1), y = vdot(d, e2);
    const n = Math.hypot(x, y);
    if (!(n > 1e-12) || !(det > 0)) return Math.sqrt(maxKm * minKm);
    const ux = x / n, uy = y / n;
    return 1 / Math.sqrt((m22 * ux * ux - 2 * m12 * ux * uy + m11 * uy * uy) / det);
  };
  return { maxKm, minKm, toward };
}

/**
 * What a world's sky is like from its own ground, decided from src/data/atmospheres.js:
 *   'opaque'  nothing beyond the air can be seen from the ground. That is so when the record says the surface is
 *             never seen through the air (`hidesSurface`: Titan), when the sphere the app draws is a cloud deck with
 *             the ground beneath it (`surfaceLevel` names the cloud tops: Venus), or when the vertical optical depth
 *             of the air in green light is above 3 (less than 5% of a beam gets straight through; Titan again: about 9)
 *   'none'    no air worth the name (no record, or an optical depth under 0.02: Pluto, Triton): a black sky
 *   'air'     a sky lit by its air that can still be seen through (Earth, Mars)
 * @param {string} bodyId
 * @returns {'opaque'|'air'|'none'}
 */
export function skyKindFromGround(bodyId) {
  const a = atmosphereOf(bodyId);
  if (!a) return 'none';
  const tau = verticalOpticalDepths(a).total[1];
  if (a.hidesSurface || /cloud/i.test(a.surfaceLevel ?? '') || tau > 3) return 'opaque';
  return tau < 0.02 ? 'none' : 'air';
}

/**
 * How far a world's brightness follows the phase law of a rough, airless surface (the Moon's) instead of a smooth
 * matte ball's, 0..1: the last argument of lighting.js sphereMagnitude. Decided from the data the app already has:
 *   - a world whose ground is never seen from outside (an 'opaque' sky: Venus, Titan) is 0: its light comes from
 *     cloud and haze;
 *   - any other world is as rough as its surface record says it is Moon-like (`lunar` in src/data/surfaces.js):
 *     1 for the Moon, Mercury, Phobos and the asteroids; about a half for the bright icy moons, whose frost
 *     scatters light many times and so fades less steeply; 0 for Earth and the four giant planets, whose light
 *     comes from air, cloud and sea.
 * Mars is the one world with air that is not 0: its dust-laden air is thin enough to see the ground through, its
 * record says 0.4, and that mix gives 0.46, 0.70 and 1.78 magnitudes of fading at phase angles of 34, 47 and 90
 * degrees, against 0.62, 0.78 and 1.71 measured (Mallama & Hilton 2018, Astronomy and Computing 25, 10); a smooth
 * ball gives 0.17, 0.33 and 1.24.
 * @param {Object} body catalog descriptor
 * @returns {number}
 */
export function phaseRoughness(body) {
  if (skyKindFromGround(body.id) === 'opaque') return 0;
  const lunar = surfaceOf(body).lunar;
  return Number.isFinite(lunar) ? clamp(lunar, 0, 1) : 0;
}
/** Apparent magnitude of a world: `d` AU from the observer, `dSun` AU from the Sun, at phase angle `phase` (radians). */
function worldMagnitude(body, dSun, d, phase) {
  return sphereMagnitude(body.radiusKm / AU_KM, surfaceOf(body).albedo, dSun, d, phase, phaseRoughness(body));
}

// ------------------------------------------------------------------------------------------------------- the sky

/** Azimuth and altitude (degrees) of a unit direction in an observer's axes. */
function azAlt(dir, axes) {
  return {
    azDeg: mod360(Math.atan2(vdot(dir, axes.east), vdot(dir, axes.north)) / DEG),
    altDeg: Math.asin(clamp(vdot(dir, axes.up), -1, 1)) / DEG,
  };
}

/**
 * Everything worth naming in the sky of an observer, brightest first.
 *
 * Listed: the Sun; the host (the world stood on or circled, `isHost`); every world brighter than magnitude 6.5 or at
 * least one arcminute across, whether above the horizon or not; the host's own planet and the other moons of that
 * planet, and the host's own moons, when they are above the horizon, however faint; and the user's other objects
 * (direction and distance only: size 0, magnitude NaN; a fleet stands for the ships in it).
 *
 * @param {import('./observer.js').ObserverState} obs an observer with `ok` true
 * @param {number} jd
 * @param {Object} ctx
 * @param {{clearHaze?:boolean, limitMag?:number}} [opts] clearHaze: show what an opaque sky (Venus, Titan) hides
 * @returns {{sun:SkyEntry, entries:SkyEntry[], sunUp:boolean, sunVisible:number, eclipsedBy:string|null, opaque:boolean}|null}
 *   `entries` includes the Sun (first: it is the brightest; the same object as `sun`) and the host.
 *   sunUp: some part of the Sun's disc is above the true horizon (always true with no host).
 *   sunVisible: fraction of the Sun's disc (0..1) not covered by any world other than the host; `eclipsedBy` is the
 *   world covering most of it, or null. opaque: the sky hides everything (and `clearHaze` was not asked for).
 *   Null when `obs` is not a usable observer.
 */
export function skyFrom(obs, jd, ctx, opts = {}) {
  if (!obs?.ok) return null;
  const limitMag = opts.limitMag ?? NAKED_EYE_MAG;
  const { axes } = obs;
  const hasHost = !!obs.host;
  const groundSky = obs.kind === 'surface' && hasHost ? skyKindFromGround(obs.host) : null;
  const opaque = groundSky === 'opaque' && !opts.clearHaze;
  const hostBody = hasHost ? getBody(obs.host) : null;
  // the host's family: its planet, that planet's other moons, and its own moons
  const family = new Set();
  if (hostBody) {
    for (const m of moonsOf(hostBody.id)) family.add(m);
    if (hostBody.parent && hostBody.parent !== 'sun') {
      family.add(hostBody.parent);
      for (const m of moonsOf(hostBody.parent)) family.add(m);
    }
    family.delete(hostBody.id);
  }

  // ---- the Sun
  const toSun = vscale(obs.pos, -1);
  const dSun = vlen(toSun);
  const sunDir = dSun > 0 ? vscale(toSun, 1 / dSun) : [1, 0, 0];
  const rs = Math.asin(Math.min(1, SUN_RADIUS_AU / Math.max(dSun, 1e-12)));
  const sunIsHost = obs.host === 'sun';
  const sunAA = azAlt(sunDir, axes);
  const sunUp = !hasHost || sunIsHost || sunAA.altDeg + rs / DEG > -obs.dipDeg;
  const sun = {
    id: 'sun', name: 'Sun', kind: 'body', type: 'star', dir: sunDir, distKm: dSun * AU_KM, ...sunAA, sizeDeg: (2 * rs) / DEG,
    lit: 1, mag: SUN_MAG_1AU + 5 * Math.log10(Math.max(dSun, 1e-12)), above: sunUp, hiddenBy: null, isHost: sunIsHost,
    lostInDaylight: false,
  };

  // ---- every natural body: geometry first (all of them can hide things), then the choice of what to list
  const recs = [];
  for (const body of allBodies()) {
    if (body.id === 'sun') continue;
    const P = getState(body.id, jd).r;
    const rel = vsub(P, obs.pos);
    const d = vlen(rel);
    if (!(d > 0) || !Number.isFinite(d)) continue;
    const dir = vscale(rel, 1 / d);
    const isHost = body.id === obs.host;
    const shape = outline(body, jd, dir);
    const radiusRad = Math.asin(Math.min(1, shape.maxKm / (d * AU_KM)));
    recs.push({ body, P, d, dir, isHost, shape, radiusRad });
  }

  // ---- how much of the Sun the other worlds cover (the host is the horizon, and is left out)
  let sunVisible = 1, eclipsedBy = null, least = 1;
  for (const r of recs) {
    if (r.isHost || r.d >= dSun) continue;
    const sep = angleBetween(r.dir, sunDir);
    if (sep >= rs + r.radiusRad) continue;
    // the limb that matters is the one facing the Sun's centre (Jupiter's polar radius is 6.5% less than its equatorial)
    const ro = Math.asin(Math.min(1, r.shape.toward(vsub(sunDir, r.dir)) / (r.d * AU_KM)));
    const f = coverOf(rs, ro, sep).fraction;
    if (f < least) { least = f; eclipsedBy = r.body.id; }
    sunVisible *= f;
  }
  if (!(sunVisible < 1)) eclipsedBy = null;

  /** The id of the nearest world whose disc covers the direction `dir` at distance `d`, or null. */
  const occulter = (dir, d, selfId) => {
    let by = null, nearest = Infinity;
    for (const r of recs) {
      if (r.isHost || r.body.id === selfId || r.d >= d || r.d >= nearest) continue;
      const sep = angleBetween(r.dir, dir);
      if (sep >= r.radiusRad) continue;
      if (sep < Math.asin(Math.min(1, r.shape.toward(vsub(dir, r.dir)) / (r.d * AU_KM)))) { by = r.body.id; nearest = r.d; }
    }
    return by;
  };
  const hide = (above, dir, d, selfId) => {
    if (!above) return hasHost ? 'host' : null;
    if (opaque) return 'haze';
    return occulter(dir, d, selfId);
  };

  if (!sunUp) sun.hiddenBy = 'host';
  else if (opaque) sun.hiddenBy = 'haze';
  else if (sunVisible <= 0) sun.hiddenBy = eclipsedBy;

  // Daylight: under a sunlit sky of air a point of light is lost unless it is brighter than Venus ever is. (A total
  // eclipse puts the daylight out, and the planets show; an airless world's day sky is black.)
  const daylit = groundSky === 'air' && sunUp && sunVisible > 0;
  const lostToDay = (e) => daylit && e.above && e.hiddenBy == null && e.sizeDeg < DISC_MIN_DEG && !(e.mag <= DAYLIGHT_POINT_MAG);

  // ---- entries for the worlds
  const entries = [];
  for (const r of recs) {
    const { body, P, d, dir } = r;
    const aa = azAlt(dir, axes);
    const dBodySun = vlen(P);
    const cosPhase = clamp(vdot(P, vsub(P, obs.pos)) / (Math.max(dBodySun, 1e-12) * d), -1, 1);
    const phase = Math.acos(cosPhase); // angle Sun - body - observer
    if (r.isHost) {
      // the host: straight down. From orbit its disc spans what the horizon leaves; on the ground it is the ground.
      const onGround = obs.kind === 'surface';
      entries.push({
        id: body.id, name: body.name, kind: 'body', type: body.type, dir, distKm: d * AU_KM, ...aa,
        sizeDeg: 2 * (90 - obs.dipDeg), lit: onGround ? (sunUp ? 1 : 0) : 0.5 * (1 + cosPhase),
        mag: onGround ? NaN : worldMagnitude(body, dBodySun, d, phase),
        above: !onGround, hiddenBy: null, isHost: true, lostInDaylight: false,
      });
      continue;
    }
    const sizeDeg = (2 * r.radiusRad) / DEG;
    const mag = worldMagnitude(body, dBodySun, d, phase);
    const above = !hasHost || aa.altDeg + sizeDeg / 2 > -obs.dipDeg;
    const worthNaming = mag < limitMag || sizeDeg >= DISC_MIN_DEG || (family.has(body.id) && above);
    if (!worthNaming) continue;
    const e = {
      id: body.id, name: body.name, kind: 'body', type: body.type, dir, distKm: d * AU_KM, ...aa, sizeDeg,
      lit: 0.5 * (1 + cosPhase), mag, above, hiddenBy: hide(above, dir, d, body.id), isHost: false, lostInDaylight: false,
    };
    e.lostInDaylight = lostToDay(e);
    entries.push(e);
  }
  // brightest first; worlds whose brightness cannot be given (the ground underfoot) after the rest
  entries.sort((a, b) => (Number.isFinite(a.mag) ? a.mag : Infinity) - (Number.isFinite(b.mag) ? b.mag : Infinity));
  if (!sunIsHost) entries.unshift(sun);

  // ---- the user's other objects: direction and distance only
  const objects = [];
  for (const o of ctx?.byId?.values() ?? []) {
    if (o.id === obs.id || !existsAt(o, jd) || isSetAside(o.id, ctx)) continue; // (set aside: it has no place in any sky)
    if (!isFleet(o) && fleetAt(o, jd) != null && ctx.byId.has(fleetAt(o, jd))) continue; // (a ship in a fleet is where the fleet is, and that is listed)
    // where a viewer aboard it would be (so a parked ship is on its parking orbit, not at the planet's centre);
    // a base with no place yet is put at its world's centre, which is right to within the world's own disc
    const there = observerState({ kind: 'object', id: o.id }, jd, ctx);
    const P = there.ok ? there.pos : positionOf(o.id, jd, ctx);
    if (!P || !P.every(Number.isFinite)) continue;
    const rel = vsub(P, obs.pos);
    const d = vlen(rel);
    if (!(d > 1e-12)) continue; // docked with the observer (closer than about 150 m): no direction to give
    const dir = vscale(rel, 1 / d);
    const aa = azAlt(dir, axes);
    const above = !hasHost || aa.altDeg > -obs.dipDeg;
    objects.push({
      id: o.id, name: o.name, kind: 'object', type: o.type ?? 'other', dir, distKm: d * AU_KM, ...aa, sizeDeg: 0, lit: NaN, mag: NaN,
      above, hiddenBy: hide(above, dir, d, null), isHost: false, lostInDaylight: false,
    });
  }
  objects.sort((a, b) => a.distKm - b.distKm);
  entries.push(...objects);

  return { sun, entries, sunUp, sunVisible, eclipsedBy, opaque };
}

// --------------------------------------------------------------------------------------------------------- words

const FRACTION_WORDS = [[6, 'sixth'], [7, 'seventh'], [8, 'eighth'], [9, 'ninth'], [10, 'tenth'], [12, 'twelfth'], [15, 'fifteenth'], [20, 'twentieth'], [25, 'twenty-fifth'], [30, 'thirtieth'], [40, 'fortieth']];

/** "about half", "about two thirds", ... for a ratio below 0.85. */
function fractionWords(ratio) {
  if (ratio >= 0.7) return 'about three quarters';
  if (ratio >= 0.58) return 'about two thirds';
  if (ratio >= 0.42) return 'about half';
  if (ratio >= 0.29) return 'about a third';
  if (ratio >= 0.225) return 'about a quarter';
  if (ratio >= 0.18) return 'about a fifth';
  const n = 1 / ratio;
  let best = FRACTION_WORDS[0];
  for (const f of FRACTION_WORDS) if (Math.abs(f[0] - n) < Math.abs(best[0] - n)) best = f;
  return `about one ${best[1]}`;
}

/**
 * An apparent diameter in human terms, measured against the Moon seen from Earth (0.52 degrees):
 *   "12.2° across, about 23 times as wide as the Moon from Earth"
 *   "0.54° across, about as wide as the Moon from Earth"
 *   "0.33° across, about two thirds as wide as the Moon from Earth"
 *   "3.0 arcminutes across, about one tenth as wide as the Moon from Earth"
 *   "a point of light"                         (under one arcminute: the eye sees no disc)
 *   "140° across, about three quarters of the sky from horizon to horizon"   (45 degrees and more)
 * @param {number} sizeDeg apparent diameter, degrees
 * @returns {string}
 */
export function sizeInWords(sizeDeg) {
  if (!Number.isFinite(sizeDeg) || sizeDeg < DISC_MIN_DEG) return 'a point of light';
  if (sizeDeg >= 45) {
    const f = sizeDeg / 180;
    const part = f >= 0.97 ? 'the whole of' : f >= 0.85 ? 'nearly all of' : `${fractionWords(f)} of`;
    return `${Math.round(sizeDeg)}° across, ${part} the sky from horizon to horizon`;
  }
  const figure = sizeDeg >= 3 ? `${sizeDeg.toFixed(1)}°` : sizeDeg >= 1 / 6 ? `${sizeDeg.toFixed(2)}°` : `${(sizeDeg * 60).toFixed(1)} arcminutes`;
  const ratio = sizeDeg / MOON_FROM_EARTH_DEG;
  let than;
  if (ratio >= 99.5) than = `about ${Math.round(ratio / 10) * 10} times as wide as`;
  else if (ratio >= 2.5) than = `about ${Math.round(ratio)} times as wide as`;
  else if (ratio >= 1.75) than = 'about twice as wide as';
  else if (ratio >= 1.2) than = 'about one and a half times as wide as';
  else if (ratio >= 0.85) than = 'about as wide as';
  else than = `${fractionWords(ratio)} as wide as`;
  return `${figure} across, ${than} the Moon from Earth`;
}

/**
 * An apparent magnitude in human terms. The yardsticks are what is seen from Earth: the Sun (-26.7), the full Moon
 * (-12.7), Venus at its best (-4.9), Jupiter (-2.9 at best), Sirius (-1.5) and the faintest naked-eye stars (6.5).
 * @param {number} mag
 * @returns {string}
 */
export function brightnessInWords(mag) {
  if (!Number.isFinite(mag)) return 'brightness not estimated';
  const timesSun = Math.pow(10, -0.4 * (mag - SUN_MAG_1AU));
  const timesMoon = Math.pow(10, -0.4 * (mag + 12.7));
  const round2 = (x) => Number(x.toPrecision(x >= 10 ? 2 : 1)).toLocaleString('en-US');
  if (timesSun >= 1.2) return `about ${round2(timesSun)} times as bright as the Sun from Earth`;
  if (timesSun >= 0.8) return 'about as bright as the Sun from Earth';
  if (timesSun >= 0.01) return `about ${Math.round(timesSun * 100)}% as bright as the Sun from Earth`;
  if (timesMoon >= 1.5) return `about ${round2(timesMoon)} times as bright as the full Moon from Earth`;
  if (timesMoon >= 0.6) return 'about as bright as the full Moon from Earth';
  if (mag < -8) return 'far brighter than Venus ever gets from Earth';
  if (mag < -5) return 'brighter than Venus ever gets from Earth';
  if (mag < -3.5) return 'as bright as Venus from Earth';
  if (mag < -2) return 'as bright as Jupiter from Earth';
  if (mag < -0.5) return 'as bright as the brightest stars';
  if (mag < 1.5) return 'as bright as a first-magnitude star';
  if (mag < 3.5) return 'an easy naked-eye star';
  if (mag < 5.5) return 'a faint naked-eye star';
  if (mag <= NAKED_EYE_MAG) return 'at the limit of the naked eye under a dark sky';
  if (mag < 10) return 'too faint to see without binoculars';
  return 'too faint to see without a telescope';
}

const COMPASS_16 = ['north', 'north-north-east', 'north-east', 'east-north-east', 'east', 'east-south-east', 'south-east', 'south-south-east',
  'south', 'south-south-west', 'south-west', 'west-south-west', 'west', 'west-north-west', 'north-west', 'north-north-west'];
const HEADING_8 = ['dead ahead', 'ahead and to the right', 'to the right', 'behind and to the right', 'behind', 'behind and to the left', 'to the left', 'ahead and to the left'];

/**
 * A bearing in words.
 * @param {number} azDeg azimuth in the observer's axes
 * @param {'compass'|'heading'} bearing 'compass': one of the 16 compass points ("north-east", "west-south-west");
 *   'heading': "dead ahead", "ahead and to the right", "to the right", "behind and to the right", "behind", ...
 * @returns {string}
 */
export function bearingInWords(azDeg, bearing) {
  if (!Number.isFinite(azDeg)) return '';
  const az = mod360(azDeg);
  if (bearing === 'heading') return HEADING_8[Math.round(az / 45) % 8];
  return COMPASS_16[Math.round(az / 22.5) % 16];
}

/** "5 h 12 min", "45 min", "2 d 3 h", "96 d": a waiting time in plain figures. */
export function durationInWords(days) {
  const s = Math.max(0, Math.round(days * 86400));
  if (s < 60) return `${s} s`;
  const min = Math.round(s / 60);
  if (min < 60) return `${min} min`;
  if (min < 48 * 60) { const h = Math.floor(min / 60), m = min % 60; return m ? `${h} h ${m} min` : `${h} h`; }
  const hours = Math.round(s / 3600);
  const d = Math.floor(hours / 24), h = hours % 24;
  if (d < 60) return h ? `${d} d ${h} h` : `${d} d`;
  return `${Math.round(days)} d`;
}

const pct = (x) => `${Math.round(clamp(x, 0, 1) * 100)}%`;
const deg0 = (x) => `${Math.round(Math.abs(x))}°`;

/** Where something stands, in the words that fit the observer's kind of place. */
function whereInWords(e, obs) {
  const b = bearingInWords(e.azDeg, obs.bearing);
  const side = obs.bearing === 'heading' ? b : `to the ${b}`;
  const flat = Math.abs(e.altDeg) < 0.5; // rounds to nought: say so in words, not as "0°"
  if (obs.kind === 'surface') {
    if (e.altDeg >= 85) return 'almost straight overhead';
    if (flat) return `on the horizon in the ${b}`;
    return `${deg0(e.altDeg)} ${e.altDeg >= 0 ? 'above' : 'below'} the horizon in the ${b}`;
  }
  if (obs.kind === 'orbit') {
    if (e.altDeg >= 85) return 'almost straight overhead';
    if (e.altDeg <= -85) return 'almost straight down';
    if (flat) return `level with the observer, ${side}`;
    return `${deg0(e.altDeg)} ${e.altDeg >= 0 ? 'above' : 'below'} level, ${side}`;
  }
  if (obs.thrust) {
    if (e.altDeg >= 85) return 'almost straight overhead';
    if (e.altDeg <= -85) return 'almost straight underfoot';
    if (flat) return `level with the deck, ${side}`;
    return `${deg0(e.altDeg)} ${e.altDeg >= 0 ? 'above' : 'below'} the level of the deck, ${side}`;
  }
  if (flat) return `in the plane of the planets, ${side}`;
  return `${deg0(e.altDeg)} ${e.altDeg >= 0 ? 'north' : 'south'} of the plane of the planets, ${side}`;
}

/**
 * True when the Sun is to be called "on the horizon" for an observer on the ground: its disc is cut by the true
 * horizon (its centre is no further from the true horizon than its own radius), or its centre is within three
 * quarters of a degree of level. The second part is the rule of the panel's own line, "The Sun is on the horizon."
 * (src/ui/beThere.js), so that the panel and the copied description use the same words at the same moment; the
 * first part is what holds at the very moment "next sunrise" or "next sunset" moves the clock to, on any world
 * (on Phobos the true horizon lies 1.1 degrees below level; from Mercury the Sun is up to 1.7 degrees wide).
 * @param {SkyEntry} sun the Sun's entry (skyFrom().sun)
 * @param {import('./observer.js').ObserverState} obs
 * @returns {boolean}
 */
export function sunOnHorizon(sun, obs) {
  if (!sun || obs?.kind !== 'surface' || !Number.isFinite(sun.altDeg)) return false;
  // a hundredth of a degree of grace: the moment of sunrise or sunset is found to half a second, not exactly
  const cut = Math.abs(sun.altDeg + obs.dipDeg) <= sun.sizeDeg / 2 + 0.01;
  return cut || Math.abs(sun.altDeg) < ON_HORIZON_DEG;
}

/** One sentence about a world in the sky. */
function worldSentence(e, obs) {
  const where = whereInWords(e, obs);
  if (e.sizeDeg >= DISC_MIN_DEG) {
    // the Moon seen from Earth IS the yardstick: give its size without comparing it with itself
    const size = e.id === 'moon' && obs.host === 'earth' ? sizeInWords(e.sizeDeg).split(',')[0] : sizeInWords(e.sizeDeg);
    return `${The(e.name)} is ${size}, ${pct(e.lit)} lit, ${where}.`;
  }
  // never present as a sight what the day sky hides (describeSky gathers these into one closing sentence instead)
  if (e.lostInDaylight) return `${The(e.name)} is ${where}, but lost in the daylight.`;
  return `${The(e.name)} is a point of light, ${brightnessInWords(e.mag)}, ${where}.`;
}

/** "Venus, Mercury" (brightest first, as given), cut short when it would run on: "..., Vesta and 3 more". */
function nameList(list, most = 6) {
  const names = list.map((e) => the(e.name));
  return names.length > most ? `${names.slice(0, most).join(', ')} and ${names.length - most} more` : names.join(', ');
}

/**
 * A short factual paragraph about the sky, for a writer's notes: where and when, whether it is day or night, where
 * the Sun is and how big, then the two or three most striking things in view with size, phase and direction.
 * Plain English, figures only: no colour, no mood.
 *
 * Only what could be seen is described as a sight. By day on a world with air (Earth, Mars) the planets are above
 * the horizon but the bright sky hides them: they are named in one closing sentence, "Also above the horizon but
 * lost in the daylight: Venus, Mercury.", and never as points of light. Anything showing a disc (the Moon from
 * Earth, Phobos from Mars) is seen by day and stays described. When the Sun's disc is cut by the horizon the
 * sentence is "The Sun is on the horizon in the west, ...", the words of the panel's own line (see sunOnHorizon).
 * @param {import('./observer.js').ObserverState} obs
 * @param {ReturnType<typeof skyFrom>} sky
 * @param {number} jd
 * @returns {string}
 */
export function describeSky(obs, sky, jd) {
  if (!obs?.ok || !sky) return obs?.label ? `${obs.label}.` : '';
  const out = [`${obs.label}, ${formatJd(jd)}.`];
  const sun = sky.sun;
  const sunSize = sizeInWords(sun.sizeDeg);
  const sunLooks = sunSize === 'a point of light' ? `a point of light, ${brightnessInWords(sun.mag)}` : sunSize;
  const hostName = obs.host ? the(getBody(obs.host)?.name ?? obs.host) : '';
  const eclipse = () => {
    if (!sky.eclipsedBy || !(sky.sunVisible < 0.995)) return;
    const by = The(getBody(sky.eclipsedBy)?.name ?? sky.eclipsedBy);
    out.push(sky.sunVisible <= 0 ? `${by} hides the Sun completely.` : `${by} covers ${pct(1 - sky.sunVisible)} of the Sun's disc.`);
  };

  if (obs.kind === 'surface') {
    const where = whereInWords(sun, obs);
    if (sky.opaque) {
      out.push(`It is ${sky.sunUp ? 'day' : 'night'}, and the sky is opaque: haze hides the Sun's disc and everything beyond it.`);
      out.push(`Behind the haze the Sun is ${where}${sky.sunUp ? `, ${sunLooks}` : ''}.`);
    } else if (sunOnHorizon(sun, obs)) {
      // rising or setting: neither day nor night, and the same words as the panel's line
      out.push(`The Sun is on the horizon in the ${bearingInWords(sun.azDeg, obs.bearing)}, ${sunLooks}.`);
      if (sky.sunUp) eclipse();
    } else if (sky.sunUp) {
      out.push(`It is day. The Sun is ${where}, ${sunLooks}.`);
      eclipse();
    } else if (sun.altDeg > -obs.dipDeg - 6) {
      out.push(`The Sun is just below the horizon in the ${bearingInWords(sun.azDeg, obs.bearing)}.`);
    } else {
      out.push(`It is night. The Sun is ${where}.`);
    }
  } else if (obs.kind === 'orbit') {
    if (sky.sunUp) { out.push(`The Sun is in view, ${whereInWords(sun, obs)}, ${sunLooks}.`); eclipse(); }
    else out.push(`The Sun is hidden behind ${hostName}.`);
  } else {
    if (obs.thrust) out.push(`The ship is under thrust at ${obs.thrust.g >= 0.095 ? obs.thrust.g.toFixed(2) : obs.thrust.g.toFixed(3)} g, and "up" is the direction of that thrust.`);
    if (obs.azimuthRef === 'ecliptic-north') out.push('Bearings take ecliptic north as north.');
    if (obs.azimuthRef === 'sun') out.push('Bearings take the direction of the Sun as ahead.');
    out.push(`The Sun is ${(sun.distKm / AU_KM).toFixed(2)} AU away, ${whereInWords(sun, obs)}, ${sunLooks}.`);
    eclipse();
  }

  // the host seen from orbit is the largest thing in view
  const host = sky.entries.find((e) => e.isHost);
  if (host && obs.kind === 'orbit') out.push(`${The(host.name)} lies below, ${sizeInWords(host.sizeDeg)}, ${pct(host.lit)} lit.`);

  // the most striking things: discs by size, then points by brightness
  const seen = sky.entries.filter((e) => e.kind === 'body' && e.id !== 'sun' && !e.isHost && e.above
    && (e.hiddenBy == null || (sky.opaque && e.hiddenBy === 'haze')) && (e.sizeDeg >= DISC_MIN_DEG || e.mag <= NAKED_EYE_MAG));
  const isDisc = (e) => e.sizeDeg >= MOON_FROM_EARTH_DEG / 2;
  seen.sort((a, b) => (isDisc(b) - isDisc(a)) || (isDisc(a) ? b.sizeDeg - a.sizeDeg : a.mag - b.mag));
  // what the day sky hides is not a sight: it goes into one closing sentence, brightest first. Only worlds that
  // would be easy to see at night are worth naming there (brighter than magnitude 3.5: the planets, not the moons
  // of Jupiter that sit at the limit of the eye beside it)
  const shown = seen.filter((e) => !e.lostInDaylight);
  const lost = seen.filter((e) => e.lostInDaylight && e.mag < 3.5).sort((a, b) => a.mag - b.mag);
  const top = shown.slice(0, host && obs.kind === 'orbit' ? 2 : 3);
  if (top.length) {
    if (sky.opaque) out.push('Also behind the haze:');
    for (const e of top) out.push(worldSentence(e, obs));
  } else if (!lost.length) {
    out.push(obs.host && obs.kind === 'surface' ? 'No other world bright enough to see with the naked eye is above the horizon.' : 'No other world bright enough to see with the naked eye is in view.');
  }
  if (lost.length) out.push(`Also above the horizon but lost in the daylight: ${nameList(lost)}.`);
  return out.join(' ');
}

// -------------------------------------------------------------------------------------------------------- events

const SECOND = 1 / 86400;

/** Period (days) of a world's path round the Sun (its planet's, for a moon), from its present distance and speed. */
function sunPeriodDays(bodyId, jd) {
  let b = getBody(bodyId);
  while (b && b.parent && b.parent !== 'sun') b = getBody(b.parent);
  if (!b || b.id === 'sun') return 365.25;
  const s = getStateUncached(b.id, jd);
  const a = 1 / (2 / vlen(s.r) - vdot(s.v, s.v) / GM_SUN);
  return a > 0 && Number.isFinite(a) ? 2 * Math.PI * Math.sqrt((a * a * a) / GM_SUN) : 365.25;
}

/**
 * Hours for one turn of a world, signed (negative = backwards), as the app actually turns it. The catalogue's
 * period where it has one; otherwise measured from the world's rotation model over one minute (Phoebe and comet
 * Borrelly have an IAU model but no period in the catalogue: their day was taken for their year). 0 = no spin known.
 */
function spinHoursOf(bodyId, jd) {
  const hours = getBody(bodyId)?.rotationHours;
  if (hours) return hours;
  const dt = 1 / 1440;
  const f0 = getBodyFrame(bodyId, jd), f1 = getBodyFrame(bodyId, jd + dt);
  if (!f0?.x || !f1?.x || !f0.z) return 0;
  const ang = Math.atan2(vdot(vcross(f0.x, f1.x), f0.z), vdot(f0.x, f1.x)); // radians turned in dt, about the north pole
  return Math.abs(ang) > 1e-10 ? ((2 * Math.PI) / ang) * dt * 24 : 0;
}

/**
 * How fast the sky turns for an observer: `turn` = one turn of the world under a surface point, or one trip round
 * an orbit (days); `solar` = the time from one noon to the next (for the Sun, the world's own journey round the Sun
 * adds to or takes from each turn: Mercury turns three times for each of its days). Null when the observer has no
 * horizon (in flight, in open space).
 */
function turnOf(obs, jd) {
  if (!obs.ok || !obs.host || obs.host === 'sun') return null;
  const year = sunPeriodDays(obs.host, jd);
  if (obs.kind === 'surface') {
    const hours = spinHoursOf(obs.host, jd);
    if (!hours) return { turn: year, solar: year }; // no known spin: only the year moves the Sun
    const spin = Math.abs(hours) / 24, rate = Math.sign(hours) / spin - 1 / year;
    return { turn: spin, solar: Math.abs(rate) > 1e-9 ? 1 / Math.abs(rate) : year };
  }
  if (obs.kind === 'orbit') {
    const hs = getStateUncached(obs.host, jd);
    const r = vlen(vsub(obs.pos, hs.r)), v = vsub(obs.vel, hs.v), mu = getMu(obs.host);
    if (!(mu > 0) || !(r > 0)) return null;
    let a = 1 / (2 / r - vdot(v, v) / mu);
    if (!(a > 0) || !Number.isFinite(a)) a = r;
    const turn = 2 * Math.PI * Math.sqrt((a * a * a) / mu);
    return { turn, solar: turn, shadow: Math.asin(Math.min(1, (obs.hostRadiusKm / AU_KM) / r)) / Math.PI };
  }
  return null;
}

/** The Sun's height for an observer at t: `alt` of its centre and `limb`, its upper edge above the true horizon (degrees). */
function sunHeight(spec, t, ctx) {
  const obs = observerState(spec, t, ctx, { uncached: true });
  if (!obs.ok || !obs.host || obs.host === 'sun' || (obs.kind !== 'surface' && obs.kind !== 'orbit')) return null;
  const d = vlen(obs.pos);
  if (!(d > 0)) return null;
  const alt = Math.asin(clamp(-vdot(obs.pos, obs.axes.up) / d, -1, 1)) / DEG;
  return { alt, limb: alt + Math.asin(Math.min(1, SUN_RADIUS_AU / d)) / DEG + obs.dipDeg, obs };
}

/** Root of an increasing sign change of g between lo (g <= 0) and hi (g > 0), to about half a second. */
function bisectUp(g, lo, hi) {
  for (let k = 0; k < 60 && hi - lo > 0.5 * SECOND; k++) {
    const mid = 0.5 * (lo + hi);
    if (g(mid) > 0) hi = mid; else lo = mid;
  }
  return hi;
}
/** Time of the largest value of g between a and b (one hump assumed), by golden-section search to under a second. */
function peakTime(g, a, b) {
  const K = (Math.sqrt(5) - 1) / 2;
  let x1 = b - K * (b - a), x2 = a + K * (b - a), g1 = g(x1), g2 = g(x2);
  for (let k = 0; k < 80 && b - a > 0.2 * SECOND; k++) {
    if (g1 < g2) { a = x1; x1 = x2; g1 = g2; x2 = a + K * (b - a); g2 = g(x2); }
    else { b = x2; x2 = x1; g2 = g1; x1 = b - K * (b - a); g1 = g(x1); }
  }
  return 0.5 * (a + b);
}

/**
 * The next time after t0 that g goes from not-positive to positive, sampling every `step` for `span` and refining by
 * bisection. A hump that rises above zero and falls back between two samples (a day shorter than the step) is found
 * from the shape of the samples. `g` returns NaN where it has no value, which ends the search.
 */
function nextRise(g, t0, step, span) {
  let tA = t0, gA = g(tA);
  if (!Number.isFinite(gA)) return null;
  let tB = tA + step, gB = g(tB);
  if (!Number.isFinite(gB)) return null;
  if (gA <= 0 && gB > 0) return bisectUp(g, tA, tB);
  for (let tC = tB + step; tB - t0 < span; tC += step) {
    const gC = g(tC);
    if (!Number.isFinite(gC)) return null;
    if (gB <= 0 && gC > 0) return bisectUp(g, tB, tC);
    if (gA <= 0 && gB <= 0 && gC <= 0 && gB > gA && gB >= gC) {
      // a peak under the samples: does it break the surface?
      const tp = peakTime(g, tA, tC);
      if (g(tp) > 0) return bisectUp(g, tA, tp);
    } else if (gA > 0 && gB > 0 && gC > 0 && gB < gA && gB <= gC) {
      // a dip between positive samples: if it goes under, the rise is on its far side
      const tp = peakTime((t) => -g(t), tA, tC);
      if (g(tp) <= 0) return bisectUp(g, tp, tC);
    }
    tA = tB; gA = gB; tB = tC; gB = gC;
  }
  return null;
}

/** The next time after t0 that g passes through a maximum. */
function nextPeak(g, t0, step, span) {
  let tA = t0, gA = g(tA), tB = tA + step, gB = g(tB);
  if (!Number.isFinite(gA) || !Number.isFinite(gB)) return null;
  // still climbing at the start, yet lower one step on: the top lies inside the first step
  if (gB <= gA && g(t0 + step / 64) > gA) return peakTime(g, tA, tB);
  for (let tC = tB + step; tB - t0 < span; tC += step) {
    const gC = g(tC);
    if (!Number.isFinite(gC)) return null;
    if (gB > gA && gB >= gC) return peakTime(g, tA, tC);
    tA = tB; gA = gB; tB = tC; gB = gC;
  }
  return null;
}

/** The far look-ahead of sunEvent reaches this many orbits of the world round the Sun ahead ... */
const FAR_ORBITS = 1.05;
/** ... in no more than this many strides ... */
const FAR_STRIDES = 3000;
/** ... looking turn by turn at no more than this many turns in all ... */
const FAR_TURNS = 20000;
/**
 * ... and sampling the Sun's true height about this many times before it settles for a turn that is sure to hold a
 * crossing. A usual search takes 150 to 800 samples (3 to 25 ms); this many take 0.1 to 0.3 s.
 */
const FAR_SAMPLES = 10000;

/**
 * The polar night and the midnight Sun: the next time after the close search of sunEvent has given up that `g`
 * (the Sun's upper edge above the true horizon, or its negative for a sunset) goes from not-positive to positive,
 * for a place on a world's surface. Null when there is none within a little over one orbit of the world.
 *
 * At a high latitude nothing happens for weeks or months (Tromso has no sunrise for nearly eight weeks of winter,
 * Earth's poles for half a year, a pole of Uranus's moon Miranda for 42 years), and sampling the Sun's true height
 * a hundred times a turn all that way would take minutes. But whether the Sun CAN cross the horizon in a given turn
 * follows from two angles alone: the latitude of the place (of its "up", so the flattening of the world is allowed
 * for) and the latitude the Sun stands over, `dec` (the angle between the direction to the Sun and the world's
 * equator). In one turn the Sun's upper edge swings between
 *     highest = 90 - |lat - dec| + edge      and      lowest = -90 + |lat + dec| + edge,
 * `edge` being the Sun's radius plus the dip of the horizon, and it can cross the horizon only if the highest is
 * above it and the lowest below. So the look-ahead strides forward (a turn at a time, or longer strides where an
 * orbit holds more than 3,000 turns) working out only `dec`, which is cheap; where a stride can hold a crossing it
 * looks turn by turn; and only in the turns that can hold one does it sample the Sun's true height as the close
 * search does. No crossing is stepped over: `dec` runs smoothly from one end of a stride to the other, and the test
 * allows a margin for how far it can bow in between and for the place being off the world's centre.
 *
 * One case is cut short. At a latitude where the Sun's edge only grazes the horizon at a solstice, the turns that
 * "can" hold a crossing by that margin, yet hold none, may run to hundreds (the Sun's latitude hardly changes near
 * a solstice). After 10,000 samples the search stops looking into such turns and goes on to the first turn in
 * which the Sun is SURE to cross (highest above and lowest below the horizon by the margin). What it may pass over
 * is a rise of the Sun's edge by no more than twice the margin, about a hundredth of a degree: less than the model
 * is good for (it leaves out refraction, which lifts the Sun half a degree on Earth).
 *
 * @param {(t:number) => number} g as for nextRise
 * @param {import('./observer.js').ObserverState} obs the place at `jd`, on a surface
 * @param {{turn:number, solar:number}} plan turnOf(obs)
 * @param {number} jd the asking moment
 * @param {number} from where the close search started
 * @param {number} span how far the close search looked
 * @param {number} step the close search's step, kept here
 * @returns {number|null}
 */
function farRise(g, obs, plan, jd, from, span, step) {
  const host = obs.host;
  const day = Math.min(plan.turn, plan.solar), longDay = Math.max(plan.turn, plan.solar);
  const pole = getBodyFrame(host, jd)?.z;
  if (!pole || !(day > 0) || !(step > 0)) return null;
  // begin a turn inside what the close search covered, so that nothing falls between the two
  const start = Math.max(from, from + span - day), end = from + FAR_ORBITS * sunPeriodDays(host, jd);
  if (!(end > start)) return null;
  const lat = Math.asin(clamp(vdot(obs.axes.up, pole), -1, 1)) / DEG;
  /**
   * The Sun over the world at t: the latitude it stands over (from the world's own pole at t, so a pole that drifts
   * over the years is followed), its radius plus the dip of the horizon (degrees), and its distance (AU).
   */
  const sunOver = (t) => {
    const r = getStateUncached(host, t).r, d = vlen(r), z = getBodyFrame(host, t)?.z;
    if (!(d > 0) || !z) return null;
    return { dec: Math.asin(clamp(-vdot(r, z) / d, -1, 1)) / DEG, edge: Math.asin(Math.min(1, SUN_RADIUS_AU / d)) / DEG + obs.dipDeg, d };
  };
  /**
   * The Sun's upper edge and the horizon while the Sun's latitude runs from a.dec to b.dec, give or take m:
   * `can` = somewhere in that run a turn's highest is above the horizon and its lowest below (a crossing is
   * possible); `must` = that is so everywhere in the run (a full turn within it is sure to hold one).
   */
  const crossing = (a, b, m) => {
    const lo = Math.min(a.dec, b.dec) - m, hi = Math.max(a.dec, b.dec) + m;
    const nearest = (x) => Math.max(0, lo - x, x - hi), farthest = (x) => Math.max(Math.abs(x - lo), Math.abs(x - hi));
    const most = Math.max(a.edge, b.edge), least = Math.min(a.edge, b.edge);
    return {
      can: 90 - nearest(lat) + most > 0 && -90 + nearest(-lat) + least < 0,
      must: 90 - farthest(lat) + least > 0 && -90 + farthest(-lat) + most < 0,
    };
  };
  const strides = Math.min(FAR_STRIDES, Math.max(1, Math.ceil((end - start) / day)));
  const stride = (end - start) / strides;
  const turnsPerStride = Math.max(1, Math.round(stride / day));
  let samples = 0, turns = 0;
  const counted = (t) => { samples++; return g(t); };
  let before = null, s0 = sunOver(start), s1 = sunOver(start + stride);
  for (let k = 0; k < strides; k++) {
    if (!s0 || !s1) return null;
    const t0 = start + k * stride;
    const s2 = k + 1 < strides ? sunOver(t0 + 2 * stride) : null;
    // the margin: how far `dec` can bow away from a straight run between two samples (its second difference, eight
    // times what a smooth curve needs), the angle the place is off the world's centre as seen from the Sun, and a
    // two-hundredth of a degree for good measure
    const bow = Math.max(before ? Math.abs(s1.dec - 2 * s0.dec + before.dec) : 0, s2 ? Math.abs(s2.dec - 2 * s1.dec + s0.dec) : 0);
    const m = 0.005 + bow + (obs.hostDistKm / AU_KM / Math.min(s0.d, s1.d)) / DEG;
    if (crossing(s0, s1, m).can) {
      let a = s0;
      for (let j = 0; j < turnsPerStride; j++) {
        const u0 = t0 + (j / turnsPerStride) * stride, u1 = t0 + ((j + 1) / turnsPerStride) * stride;
        const b = j + 1 < turnsPerStride ? sunOver(u1) : s1;
        if (!b || ++turns > FAR_TURNS || samples > 3 * FAR_SAMPLES) return null;
        const c = crossing(a, b, m), spent = samples > FAR_SAMPLES;
        if (spent ? c.must : c.can) {
          // two steps of overlap, so that a brief rise right at the join of two turns is seen whole; and once only
          // sure turns are looked into, two days more, in which the Sun must both set and rise
          const begin = Math.max(from, u0 - 2 * step);
          const t = nextRise(counted, begin, step, u1 - begin + (spent ? 2 * longDay : 0));
          if (t != null) return t;
        }
        a = b;
      }
    }
    before = s0; s0 = s1; s1 = s2;
  }
  return null;
}

/** No event, and nothing worth remembering about the search. */
const NOTHING = { event: null, grace: 0, hold: 0 };

/**
 * Sunrise, sunset or noon for an observer with a horizon.
 * Returns { event, grace, hold }: the event (its sentence in two parts, `lead` + " in ..." + `rest`), how much later
 * than the asking moment an event has to be to count as the next one (days), and for how long an answer of "none"
 * may be kept (days). See nextEvent.
 */
function sunEvent(spec, jd, ctx, kind) {
  const obs0 = observerState(spec, jd, ctx, { uncached: true });
  const plan = turnOf(obs0, jd);
  if (!plan) return NOTHING;
  // step: a hundredth of a turn or so; in a wide orbit, short enough not to step over the world's shadow
  let step = Math.min(plan.turn, plan.solar) / 96;
  if (plan.shadow) step = Math.max(Math.min(step, 0.4 * plan.turn * plan.shadow), plan.turn / 5000);
  // the close search covers three turns of the world, or a day and a quarter of its own where the day is longer
  // than that (noon stops there; a sunrise or sunset not found in it is looked for further ahead, see below)
  const span = Math.min(Math.max(3 * plan.turn, 1.25 * plan.solar), 1100);
  const where = obs0.kind === 'orbit' ? 'level' : 'the horizon';
  // "Next" means later than now by more than the search can resolve (2 seconds; more on a slowly turning world,
  // where the Sun's height near noon changes too little to time it finer). Without this, asking again from the
  // moment just found could find the same event once more.
  const grace = Math.max(2 * SECOND, 1e-5 * plan.solar);
  const from = jd + grace;
  const none = { event: null, grace, hold: 0.25 * Math.min(plan.turn, plan.solar) };
  if (kind === 'noon') {
    const t = nextPeak((x) => sunHeight(spec, x, ctx)?.alt ?? NaN, from, step, span);
    if (t == null) return none;
    const h = sunHeight(spec, t, ctx);
    if (!h) return none;
    const high = `${deg0(h.alt)} ${h.alt >= 0 ? 'above' : 'below'} ${where}`;
    return { grace, hold: 0, event: { kind, jd: t, altDeg: h.alt, lead: obs0.kind === 'orbit' ? 'The Sun is highest' : 'Local noon', rest: `, at ${formatJd(t)}, with the Sun ${high}.` } };
  }
  const dir = kind === 'sunset' ? -1 : 1;
  const g = (x) => { const h = sunHeight(spec, x, ctx); return h ? dir * h.limb : NaN; };
  let t = nextRise(g, from, step, span);
  // nothing close by, on the ground: the polar night or the midnight Sun. Look up to an orbit ahead (see farRise).
  if (t == null && obs0.kind === 'surface') t = farRise(g, obs0, plan, jd, from, span, step);
  if (t == null) return none;
  return { grace, hold: 0, event: { kind, jd: t, lead: dir > 0 ? 'Sunrise' : 'Sunset', rest: `, at ${formatJd(t)}.` } };
}

/** Worlds that could come between this observer and the Sun: the host's family, and anything already looming large. */
function eclipseCandidates(obs, jd) {
  const ids = new Set();
  const host = obs.host ? getBody(obs.host) : null;
  if (host) {
    for (const m of moonsOf(host.id)) ids.add(m);
    if (host.parent && host.parent !== 'sun') {
      ids.add(host.parent);
      for (const m of moonsOf(host.parent)) ids.add(m);
    }
  }
  const dSun = vlen(obs.pos);
  const rs = Math.asin(Math.min(1, SUN_RADIUS_AU / dSun));
  for (const b of allBodies()) {
    const d = vlen(vsub(getStateUncached(b.id, jd).r, obs.pos));
    if (d > 0 && Math.asin(Math.min(1, radiiOf(b)[0] / (d * AU_KM))) >= 0.02 * rs) ids.add(b.id);
  }
  ids.delete('sun');
  if (host) ids.delete(host.id);
  return [...ids].map((id) => getBody(id)).filter(Boolean);
}

/**
 * The Sun and one candidate world at t: `m` = how far their discs are from touching (radians, negative when they
 * overlap), the fraction of the Sun covered, and an upper bound on how fast `m` can shrink (radians per day).
 */
function coverGeometry(obs, body, t) {
  const s = getStateUncached(body.id, t);
  const rel = vsub(s.r, obs.pos);
  const d = vlen(rel), dSun = vlen(obs.pos);
  if (!(d > 0) || !(dSun > 0) || d >= dSun) return null;
  const toSun = vscale(obs.pos, -1);
  const rs = Math.asin(Math.min(1, SUN_RADIUS_AU / dSun));
  const sep = angleBetween(rel, toSun);
  let ro = Math.asin(Math.min(1, Math.max(...radiiOf(body)) / (d * AU_KM)));
  if (ro < 0.03 * rs) return null; // cannot cover half a percent of the Sun from here
  // near contact, use the limb that faces the Sun (a flattened world's polar limb is nearer its centre)
  if (sep - rs - ro < 0.25 * (rs + ro)) {
    const view = vscale(rel, 1 / d);
    ro = Math.asin(Math.min(1, outline(body, t, view).toward(vsub(vscale(toSun, 1 / dSun), view)) / (d * AU_KM)));
  }
  const c = coverOf(rs, ro, sep);
  return {
    m: sep - rs - ro, sep, rs, ro, cover: 1 - c.fraction,
    rate: vlen(vsub(s.v, obs.vel)) / d + vlen(obs.vel) / dSun,
  };
}

/** Error of the app's own Moon (src/astro/planets.js moonGeocentric: "accuracy ~0.01-0.05 deg"), degrees from Earth's centre. */
const MOON_MODEL_ERROR_DEG = 0.03;

/**
 * How well the app knows the direction from an observer to a world, in degrees: the moons run on mean orbits fitted
 * to JPL Horizons, and each carries the fit's root-mean-square error as seen from its planet (catalog `fit.rmsDeg`;
 * Phobos 0.19, Europa 0.06). Seen from nearer than the planet's centre the same error in kilometres is a larger
 * angle. Both the world looked at and the moon stood on (or circled) count.
 */
function directionErrorDeg(obs, body, jd, dAu) {
  let sum = 0;
  for (const id of new Set([body.id, obs.host])) {
    const b = id ? getBody(id) : null;
    const rms = b?.id === 'moon' ? MOON_MODEL_ERROR_DEG : b?.fit?.rmsDeg;
    if (!(rms > 0) || !b.parent || b.parent === 'sun') continue;
    const fromParent = vlen(vsub(getStateUncached(b.id, jd).r, getStateUncached(b.parent, jd).r));
    sum += (rms * fromParent / dAu) ** 2;
  }
  return Math.sqrt(sum);
}

/** An eclipse counts as the NEXT one when its greatest moment is more than this after the asking moment (days). */
const ECLIPSE_GRACE = 30 * SECOND;

/** The next eclipse of the Sun seen by an observer: see nextEvent. Returns { event, grace, hold } as sunEvent does. */
function eclipseEvent(spec, jd, ctx) {
  const at = (t) => observerState(spec, t, ctx, { uncached: true });
  const obs0 = at(jd);
  if (!obs0.ok || obs0.kind === 'flight') return NOTHING;
  const plan = turnOf(obs0, jd);
  const candidates = eclipseCandidates(obs0, jd);
  // give up after two years, or 400 turns of the world (or of the orbit), whichever comes first
  const span = plan ? Math.min(730.5, 400 * plan.turn) : 730.5;
  const none = { event: null, grace: ECLIPSE_GRACE, hold: span / 100 };
  if (!candidates.length) return none;
  const hMax = plan ? Math.min(plan.turn / 4, 1) : 1;
  const usable = (o) => o.ok && o.kind !== 'flight';
  const sunUpAt = (o) => {
    if (!o.host) return true;
    const d = vlen(o.pos);
    return Math.asin(clamp(-vdot(o.pos, o.axes.up) / d, -1, 1)) / DEG + Math.asin(Math.min(1, SUN_RADIUS_AU / d)) / DEG > -o.dipDeg;
  };
  let t = jd, tPrev = jd;
  for (let n = 0; n < 400000 && t - jd <= span; n++) {
    const obs = at(t);
    if (!usable(obs)) return NOTHING;
    let step = hMax, hit = null;
    for (const body of candidates) {
      const g = coverGeometry(obs, body, t);
      if (!g) continue;
      if (g.m < 0 && (!hit || g.m < hit.g.m)) hit = { body, g };
      // No contact can come sooner than m / rate. Half of that, but never less than the time to cross a tenth of
      // the two discs (so the search steps INTO an eclipse instead of creeping up to it for ever), and never so
      // far that the world could move more than 0.35 radians across the sky: the rate is worked out for the
      // present distance, and over a step that size the distance cannot shrink enough to double it.
      step = Math.min(step, Math.min(Math.max(0.5 * g.m, 0.1 * (g.rs + g.ro)), 0.35) / Math.max(g.rate, 1e-12));
    }
    if (!hit) { tPrev = t; t += Math.max(step, 0.2 * SECOND); continue; }

    // ---- inside an eclipse by hit.body: find its first and last contacts and its deepest moment
    const { body } = hit;
    const margin = (x) => { const o = at(x); const g = usable(o) ? coverGeometry(o, body, x) : null; return g ? g.m : 1; };
    const pace = 0.25 * (hit.g.rs + hit.g.ro) / Math.max(hit.g.rate, 1e-12);
    let tOut = t + pace;
    for (let k = 0; k < 20000 && margin(tOut) < 0 && tOut - jd <= span; k++) tOut += pace;
    // The Sun never comes out again in the time searched (a station at the point behind a planet where the planet
    // always covers the Sun): there is no "next" eclipse to move the clock to, and no end to bisect for.
    if (margin(tOut) < 0) return { ...NOTHING, alwaysHiddenBy: body.name };
    const tEnd = bisectUp(margin, Math.max(t, tOut - pace), tOut);
    const tStart = tPrev < t && margin(tPrev) >= 0 ? bisectUp((x) => -margin(x), tPrev, t) : jd;
    const tDeep = peakTime((x) => -margin(x), tStart, tEnd);
    // the moment of greatest cover WITH THE SUN ABOVE THE HORIZON: the deepest moment if the Sun is up then, else
    // the best of the sunlit part of the eclipse (which is then where the Sun crosses the horizon)
    const coverAt = (x) => { const o = at(x); const g = usable(o) && sunUpAt(o) ? coverGeometry(o, body, x) : null; return g ? { o, g } : null; };
    // (an eclipse whose deepest moment is now, or already past, is not the NEXT one: half a minute's grace, so that
    // asking again from the moment just found moves on to the following eclipse)
    const later = tDeep > jd + ECLIPSE_GRACE;
    let best = later ? coverAt(tDeep) : null, tBest = tDeep;
    if (!best && later) {
      const N = 240, a = Math.max(tStart, jd), w = (tEnd - a) / N;
      let kBest = -1;
      for (let k = 0; k <= N; k++) {
        const c = coverAt(a + k * w);
        if (c && (!best || c.g.cover > best.g.cover)) { best = c; kBest = k; }
      }
      if (best) {
        // slide to the horizon crossing on the side of the deepest moment
        const toward = Math.sign(tDeep - (a + kBest * w)) || 1;
        const tn = a + (kBest + toward) * w;
        tBest = a + kBest * w;
        if (tn >= a && tn <= tEnd && !coverAt(tn)) {
          let lo = tBest, hi = tn;
          for (let k = 0; k < 40 && Math.abs(hi - lo) > 0.5 * SECOND; k++) { const mid = 0.5 * (lo + hi); if (coverAt(mid)) lo = mid; else hi = mid; }
          tBest = lo;
          best = coverAt(tBest) ?? best;
        }
      }
    }
    if (best && tBest > jd + ECLIPSE_GRACE && best.g.cover >= ECLIPSE_MIN_COVER) {
      const { g } = best;
      const name = The(body.name);
      const total = g.cover >= 0.9995;
      const ring = !total && g.ro < g.rs && g.sep <= g.rs - g.ro; // the world lies wholly inside the Sun's disc
      let what;
      if (total) what = `${name} covers the whole Sun (a total eclipse).`;
      else if (ring) what = `${name} crosses the face of the Sun and covers ${pct(g.cover)} of it (${g.cover >= 0.5 ? 'an annular eclipse, leaving a ring of sunlight' : 'a transit'}).`;
      else what = `${name} covers ${pct(g.cover)} of the Sun (a partial eclipse).`;
      // Never pass a guess off as data: where the app's orbit for the moon involved is no better than a quarter of
      // the two discs together, the season is right but this particular pass, its time and its depth are not sure.
      const errDeg = directionErrorDeg(best.o, body, tBest, vlen(vsub(getStateUncached(body.id, tBest).r, best.o.pos)));
      const approximate = errDeg > 0.25 * (g.rs + g.ro) / DEG;
      if (approximate) what += ` This is approximate: the app places ${the(body.name)} only to about ${errDeg < 0.095 ? errDeg.toFixed(2) : errDeg.toFixed(1)}° as seen from here, so the time and the amount covered may be off, and a pass like this one may in truth just miss.`;
      return {
        grace: ECLIPSE_GRACE, hold: 0,
        event: {
          kind: 'eclipse', jd: tBest, by: body.id, cover: g.cover, total, annular: ring && g.cover >= 0.5, startJd: tStart, endJd: tEnd,
          approximate, uncertaintyDeg: errDeg, lead: 'Eclipse', rest: `, at ${formatJd(tBest)}. ${what}`,
        },
      };
    }
    // nothing to report from this one (too slight, already past its greatest, or all of it below the horizon)
    tPrev = tEnd;
    t = tEnd + Math.max(pace * 0.2, SECOND);
  }
  return none;
}

/**
 * Answers already worked out, so that a panel which shows "Sunrise in 5 h 12 min" and asks again every second does
 * not search again every second (an eclipse search can take up to a second on Mars). Keyed by the kind of event and
 * the place; each entry remembers the moment the search started from.
 */
const eventMemo = new Map();
const EVENT_KINDS = new Set(['sunrise', 'sunset', 'noon', 'eclipse']);

/**
 * The next event after `jd` for a place: { jd, text, kind, ... } or null when there is none within the search.
 *
 *   'sunrise'  the Sun's upper edge comes over the true horizon (no refraction; see the top of this file)
 *   'sunset'   the Sun's upper edge goes under it
 *   'noon'     the Sun at its highest (`altDeg` in the result)
 *   'eclipse'  the next time a world other than the host covers at least half a percent of the Sun's disc while the
 *              Sun is above the horizon. `jd` is the moment of greatest cover; the result also has `by` (the world),
 *              `cover` (0..1), `total`, `annular`, the first and last contacts `startJd`, `endJd`, and
 *              `approximate` (true when the app's orbit for the moon involved is too coarse to be sure of this
 *              particular pass: Phobos and Deimos from Mars, one small moon from another; the text then says so).
 *
 * The search steps forward at a pace fitted to how fast the sky turns (a 96th of the world's turn on a surface, of
 * the orbit's period in orbit; for an eclipse, a pace set by how far the Sun and each candidate world are apart and
 * how fast they can close), then refines to about a second. Noon is looked for over three turns of the world (or a
 * day and a quarter of its own, where that is longer); an eclipse over two years or 400 turns; after that the answer
 * is null. A sunrise or sunset is looked for over the same three turns and then, for a place on the ground, as far
 * ahead as a little over one orbit of the world round the Sun, so that the end of a polar night or of a midnight
 * Sun is found weeks, months or (on a moon of Uranus) decades ahead (see farRise; it takes some tens of
 * milliseconds). It is null only where the Sun does not cross the horizon in all that time (the poles of Mercury),
 * and from orbit after the three turns. For a ship in flight or a place in open space sunrise, sunset and noon are
 * null: there is no horizon.
 *
 * "Next" means later than `jd` by more than the search can resolve: 2 seconds for sunrise, sunset and noon (more on
 * a slowly turning world), 30 seconds for an eclipse. So asking again from the moment just found gives the event
 * after it, and a "next" button never sticks.
 *
 * Answers are remembered: asked again for a later moment that is still before the event found, the same event comes
 * back at once with its waiting time brought up to date (it is, by construction, still the next one). An answer of
 * "none" is kept for a short while (a quarter of a turn; a hundredth of the eclipse search's span), which only means
 * that an event right at the far end of the search may be reported that much later than it could have been.
 *
 * @param {{kind:'object', id:string}|{kind:'surface', body:string, lat:number, lon:number, altM?:number}} spec
 * @param {number} jd
 * @param {Object} ctx
 * @param {'sunrise'|'sunset'|'noon'|'eclipse'} kind
 * @param {{fresh?:boolean}} [opts] fresh: search again even if an answer is remembered (the tests use it to show
 *   that remembered answers and fresh ones agree)
 * @returns {{jd:number, text:string, kind:string}|null}
 */
let lastAlwaysHidden = null;
/** After nextEvent(..., 'eclipse') found none: the world that covers the Sun all the time from there, or null. */
export const sunAlwaysHiddenBy = () => lastAlwaysHidden;

export function nextEvent(spec, jd, ctx, kind, opts = {}) {
  try {
    if (!spec || !Number.isFinite(jd) || !EVENT_KINDS.has(kind)) return null;
    // the place: an object's path can change whenever the scenario does (a new context), a point on a world never
    const key = spec.kind === 'object' ? `${kind}|object|${spec.id}|${ctx?.version ?? ''}` : `${kind}|${spec.kind}|${spec.body}|${spec.lat}|${spec.lon}|${spec.altM ?? 0}`;
    let found = eventMemo.get(key);
    const stillGood = !opts.fresh && found && jd >= found.from && (found.event ? found.event.jd > jd + found.grace : jd <= found.from + found.hold);
    if (!stillGood) {
      found = { from: jd, ...(kind === 'eclipse' ? eclipseEvent(spec, jd, ctx) : sunEvent(spec, jd, ctx, kind)) };
      eventMemo.delete(key);
      eventMemo.set(key, found);
      if (eventMemo.size > 64) eventMemo.delete(eventMemo.keys().next().value);
    }
    if (kind === 'eclipse') lastAlwaysHidden = found.event ? null : found.alwaysHiddenBy ?? null;
    if (!found.event) return null;
    const { lead, rest, ...event } = found.event;
    return { ...event, text: `${lead} in ${durationInWords(event.jd - jd)}${rest}` };
  } catch {
    // a search that fails is a search that found nothing
    return null;
  }
}
