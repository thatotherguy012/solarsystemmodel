// The observer of the "be there" view (brief Stage 2, tasks 2.1 and 2.2): where the eye is, how fast it moves, which
// way is up, and which world bounds its horizon. Pure mathematics: no DOM, no three.js. The sky seen from there is
// worked out in skyview.js.
//
// Conventions (the same as everywhere in the app)
//   - Positions are heliocentric ecliptic J2000 in AU, velocities in AU/day, dates are Julian dates (UTC).
//   - On a world, longitude is positive EAST and latitude is planetocentric (the angle at the world's centre).
//   - `axes` are three unit vectors { east, north, up } with east x north = up. An azimuth is measured from `north`
//     towards `east`, an altitude from the east-north plane towards `up`.
//
// The rules (brief 2.2), in the order observerState() applies them
//   surface   a point of the world's reference ellipsoid (IAU radii), raised by its height along the outward normal.
//             Up is that normal, so the horizon is level; the axes turn with the world, so the sky turns correctly.
//   orbit     the object's real orbit. Up points away from the world's centre.
//   parked    a ship parked at a planet is DRAWN at the planet's centre, which must never be the viewpoint. It is put
//             on a circular parking orbit in the world's equatorial plane instead: at the stop's own parking altitude
//             or the app's default, moving at the circular orbital speed. Where on that circle the ship is at a given
//             minute is not something the app knows, so that part is an assumption (flagged `illustrative`).
//   flight    the ship's real position on its route. Under thrust, up is the felt acceleration (the crew's floor
//             pushes that way). Coasting, up is ecliptic north.
//   space     Lagrange points and fixed points: up is ecliptic north.
import { AU_KM, DEG, G0_M_S2, GM_SUN, J2000_JD, auDay2ToMS2 } from '../astro/constants.js';
import { vadd, vsub, vscale, vdot, vcross, vlen } from '../astro/vec3.js';
import { makeAccel } from '../astro/nbody.js';
import { bodyRadiiKm } from '../astro/rotation.js';
import { surfaceOf } from '../data/surfaces.js';
import { getBody, getState, getStateUncached, getBodyFrame, getMu, getPerturbers } from './ephemeris.js';
import {
  customState, routePhase, legData, legState, legSolution, legNbody, legThrustRefined, driftResult, driftState,
  terminalDrift, stopStateOf, stopFrameBody, stopFrameBodyOf, isWaypoint, isHold, isFlybyStop, existsAt, nameOf, MAX_DEPTH, isKeptPlace, stopStandIn, isJoined,
} from './custom.js';
import { stopGravity, defaultParkAltKm } from './legPhysics.js';

/** Height of the eye above the ground for an observer standing on a world, metres. */
export const EYE_HEIGHT_M = 2;
/**
 * A ship counts as "under thrust" when the crew feels more than this, in Earth gravities. Below it nothing settles
 * on a floor in any useful time (at 1e-4 g a dropped pen takes 45 seconds to fall a metre), and it is well above the
 * numerical noise of the method (a ballistic leg comes out around 1e-7 g).
 */
export const THRUST_THRESHOLD_G = 1e-4;
/** Half-width of the time window (days, about 17 s) over which a ship's velocity is differenced to get its acceleration. */
const FELT_STEP = 2e-4;
/** Step (days, about 86 s) for the finite-difference velocity of a point carried round by a turning world. */
const SPIN_STEP = 1e-3;
const ECLIPTIC_NORTH = [0, 0, 1];

/**
 * @typedef {Object} ObserverState
 * @property {boolean} ok           false when the place cannot be worked out; then only `reason` and `label` are set
 *           (plus `body` and `objectId` for 'needs-location': the world to pick a place on, and the object to store it in)
 * @property {'needs-location'|'missing'|'not-solid'|'not-yet'} [reason]
 *           needs-location: a surface base with no lat/lon (the UI opens the globe picker)
 *           missing: the object, its parent or the world is not there, or its position cannot be worked out
 *           not-solid: a world with no solid surface to stand on (the Sun and the four giant planets)
 *           not-yet: the object does not exist on this date (before it appears, or after it is gone; see `label`)
 * @property {'surface'|'orbit'|'flight'|'space'} kind
 * @property {string} label         plain words, e.g. "Olympus Base, on Mars at 18.65° N, 226.20° E"
 * @property {number[]} pos         heliocentric ecliptic J2000 position, AU (full double precision)
 * @property {number[]} vel         AU/day
 * @property {string|null} host     id of the world stood on or circled (it bounds the horizon), else null
 * @property {number|null} hostDistKm    distance from the host's centre, km (null without a host)
 * @property {number|null} hostRadiusKm  the host's radius under the observer, km (null without a host)
 * @property {number|null} altKm    height above the host's reference surface, km (null without a host)
 * @property {number} dipDeg        how far the true horizon lies below level, degrees. A direction is hidden by the
 *                                  host when its altitude < -dipDeg. Without a host it is 90, so that test never hides
 *                                  anything.
 * @property {number} [lat]         surface only, degrees
 * @property {number} [lon]         surface only, degrees east (0..360)
 * @property {number} [eyeM]        surface only: eye height above the ground used for the horizon (2 m)
 * @property {{east:number[], north:number[], up:number[]}} axes  unit vectors, ecliptic J2000, right-handed
 *           (east x north = up).
 *           surface: local east, north, up (up = outward normal of the reference ellipsoid)
 *           orbit:   up = away from the host's centre; north = the host's north pole made perpendicular to up
 *           flight under thrust: up = the felt acceleration (the crew's floor pushes that way);
 *                    north = direction of travel made perpendicular to up
 *           coasting, or space: up = ecliptic north; north = direction of travel (or towards the Sun when at rest)
 *           made perpendicular to up
 * @property {'compass'|'heading'} bearing  'compass': azimuth is a true compass bearing (north 0, east 90);
 *                                          'heading': azimuth is measured from dead ahead, to the right
 * @property {'north'|'travel'|'sun'|'ecliptic-north'} azimuthRef  what azimuth 0 points at: the world's north pole;
 *           the direction of travel; the Sun (an observer at rest in space); or ecliptic north (a ship thrusting
 *           straight along its direction of travel, whose "ahead" is overhead and so cannot mark a bearing: `bearing`
 *           is then 'compass' with ecliptic north standing in for north)
 * @property {{g:number, dir:number[]}|null} thrust  felt acceleration in Earth gravities and its direction, or null
 * @property {string|null} id       id of the user's object this is the view from, or null for a bare surface point
 * @property {boolean} illustrative true when part of the place is an assumption (a parking orbit; a world whose spin
 *           axis the app had to make up); `note` says what
 * @property {string} [note]        a plain sentence about that assumption, for the user
 */

// ------------------------------------------------------------------------------------------------- small helpers

const finite3 = (v) => Array.isArray(v) && v.length === 3 && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);
const unit = (v) => { const l = vlen(v); return l > 0 && Number.isFinite(l) ? vscale(v, 1 / l) : null; };
/** The part of `v` perpendicular to the unit vector `n`. */
const perpTo = (v, n) => { const d = vdot(v, n); return [v[0] - d * n[0], v[1] - d * n[1], v[2] - d * n[2]]; };
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const mod360 = (x) => ((x % 360) + 360) % 360;
/** body-frame components -> ecliptic vector */
const fromFrame = (f, x, y, z) => [f.x[0] * x + f.y[0] * y + f.z[0] * z, f.x[1] * x + f.y[1] * y + f.z[1] * z, f.x[2] * x + f.y[2] * y + f.z[2] * z];

const fail = (reason, label, extra = {}) => ({ ok: false, reason, label, ...extra });

/** "35,786 km", "293 km", "12.4 km", "850 m": a height or distance in plain figures. */
export function formatKm(km) {
  if (!Number.isFinite(km)) return 'an unknown distance';
  const a = Math.abs(km);
  if (a < 1) return `${Math.round(km * 1000)} m`;
  if (a < 100) return `${km.toFixed(1)} km`;
  return `${Math.round(km).toLocaleString('en-US')} km`;
}
/** "18.65° N, 226.20° E" */
export function formatLatLon(lat, lon) {
  return `${Math.abs(lat).toFixed(2)}° ${lat < 0 ? 'S' : 'N'}, ${mod360(lon).toFixed(2)}° E`;
}
const formatG = (g) => (g >= 0.095 ? g.toFixed(2) : g.toFixed(3));
/** "the Moon", "the Sun", "Mars": a world's name as it reads inside a sentence. */
const the = (name) => (name === 'Moon' || name === 'Sun' ? `the ${name}` : name);

// ----------------------------------------------------------------------------------------------- worlds and shapes

/**
 * Semi-axes [a, b, c] of a world's reference ellipsoid, km: the IAU values (src/data/rotation.json) where the kernel
 * has them, else the catalog's measured axes, else a sphere of the catalog radius.
 * @param {Object} body catalog descriptor
 * @returns {number[]}
 */
export function radiiOf(body) {
  const r = bodyRadiiKm(body.id) ?? body.semiAxesKm;
  if (r && r[0] > 0 && r[1] > 0 && r[2] > 0) return r;
  const R = body.radiusKm > 0 ? body.radiusKm : 1;
  return [R, R, R];
}

/** Distance (km) from a world's centre to its reference ellipsoid along a direction given in the ecliptic frame. */
export function radiusAlongKm(body, frame, dir) {
  const [a, b, c] = radiiOf(body);
  const u = unit(dir);
  if (!u || !frame) return a;
  const x = vdot(u, frame.x) / a, y = vdot(u, frame.y) / b, z = vdot(u, frame.z) / c;
  const s = Math.hypot(x, y, z);
  return s > 0 ? 1 / s : a;
}

/**
 * True when a world has a solid surface to stand on. The Sun and the four giant planets have none: they are the
 * bodies whose drawn surface is a star or a cloud deck of gas (`procedural` 'star' or 'gas' in src/data/surfaces.js).
 * Venus and Titan are solid under their haze.
 */
export function isSolidWorld(bodyId) {
  const b = getBody(bodyId);
  if (!b) return false;
  const kind = surfaceOf(b).procedural;
  return kind !== 'gas' && kind !== 'star';
}

/**
 * A point of a world's reference ellipsoid, relative to the world's centre.
 * The point lies along the direction of planetocentric latitude `lat` and east longitude `lon`; `up` is the outward
 * normal of the ellipsoid there (so, on a flattened world, not quite the line from the centre), east is at right
 * angles to up and to the spin axis, and north completes the set, pointing towards the north pole along the ground.
 * @returns {{offsetKm:number[], axes:{east:number[], north:number[], up:number[]}, radiusKm:number}|null}
 */
function surfaceOffset(body, frame, lat, lon, altM) {
  if (!frame || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90) return null;
  const [a, b, c] = radiiOf(body);
  const l = lon * DEG, p = lat * DEG;
  const dx = Math.cos(p) * Math.cos(l), dy = Math.cos(p) * Math.sin(l), dz = Math.sin(p);
  const radiusKm = 1 / Math.hypot(dx / a, dy / b, dz / c);
  const px = radiusKm * dx, py = radiusKm * dy, pz = radiusKm * dz;
  const up = unit(fromFrame(frame, px / (a * a), py / (b * b), pz / (c * c)));
  if (!up) return null;
  // east: at right angles to the spin axis and to up; at a pole, where that fails, along the meridian's own east
  const zxu = vcross(frame.z, up);
  const east = vlen(zxu) > 1e-9 ? unit(zxu) : unit(perpTo(fromFrame(frame, -Math.sin(l), Math.cos(l), 0), up));
  if (!east) return null;
  const north = vcross(up, east);
  const h = (Number.isFinite(altM) ? altM : 0) / 1000;
  const ground = fromFrame(frame, px, py, pz);
  return { offsetKm: [ground[0] + up[0] * h, ground[1] + up[1] * h, ground[2] + up[2] * h], axes: { east, north, up }, radiusKm };
}

/**
 * A place on a world: its position and local axes at `jd`.
 * @param {string} bodyId
 * @param {number} lat planetocentric latitude, degrees
 * @param {number} lon east longitude, degrees
 * @param {number} altM height above the reference ellipsoid, metres (along the outward normal)
 * @param {number} jd
 * @returns {{pos:number[], axes:{east:number[], north:number[], up:number[]}, hostRadiusKm:number}|null}
 *   pos = heliocentric position (AU) of the place itself (no eye height added); hostRadiusKm = distance of the
 *   reference surface from the world's centre at that latitude and longitude. Null for an unknown world or a
 *   latitude or longitude that is not a number.
 */
export function surfacePoint(bodyId, lat, lon, altM, jd) {
  const body = getBody(bodyId);
  if (!body) return null;
  const s = surfaceOffset(body, getBodyFrame(bodyId, jd), lat, lon, altM);
  if (!s) return null;
  const c = getState(bodyId, jd).r;
  return { pos: vadd(c, vscale(s.offsetKm, 1 / AU_KM)), axes: s.axes, hostRadiusKm: s.radiusKm };
}

// ------------------------------------------------------------------------------------------------ felt acceleration

/** Gravity of the Sun alone at heliocentric position r (AU/day^2). */
function sunGravity(r) {
  const d = vlen(r);
  const k = -GM_SUN / (d * d * d);
  return [k * r[0], k * r[1], k * r[2]];
}

/**
 * The gravity field a leg's path was worked out in, as a function (r, jd) -> acceleration, or null for a path drawn
 * without gravity. It has to be the SAME field, or free fall would not come out as zero:
 *   ballistic   Sun + the eight planets with the leg's own end planets switched off near them (the N-body result),
 *               or the Sun alone while that result is still being computed
 *   drift       Sun + the eight planets inside the computed span, the Sun alone beyond it
 *   thrust      the refined solution is integrated in the Sun + planets field; the first, kinematic one in none
 *   brachistochrone, linear   none: straight lines at the stated acceleration
 */
function legGravity(leg, jd) {
  const nbody = (endpointIds) => makeAccel(getPerturbers(), { endpointIds: endpointIds ?? [] });
  if (leg.profile === 'ballistic') {
    if (!leg.ballistic) return null; // no ballistic solution: the app draws a straight line
    return legNbody(leg)?.ok ? nbody(leg.endpointIds) : sunGravity;
  }
  if (leg.profile === 'drift') return driftGravity(leg.drift, jd);
  if (leg.profile === 'thrust') {
    const refined = legThrustRefined(leg);
    return refined?.ok && refined.gravityRefined ? nbody(leg.endpointIds) : null;
  }
  return null;
}
function driftGravity(src, jd) {
  if (!src) return null;
  const res = driftResult(src);
  return res?.ok && jd <= res.t1 ? makeAccel(getPerturbers(), {}) : sunGravity;
}

/**
 * Mean acceleration over a short window round `t` from a velocity function, minus gravity at the window's middle.
 * The window is cut at `lo`, `hi` and at every time in `breaks` where the acceleration jumps (a flip), so it never
 * mixes the two sides of a jump.
 */
function differencedAccel(stateAt, t, lo, hi, breaks, gravity) {
  let a = lo, b = hi;
  for (const x of breaks) {
    if (!Number.isFinite(x)) continue;
    if (x <= t && x > a) a = x;
    if (x > t && x < b) b = x;
  }
  const t0 = Math.max(a, t - FELT_STEP), t1 = Math.min(b, t + FELT_STEP);
  if (!(t1 - t0 > 1e-7)) return null;
  const s0 = stateAt(t0), s1 = stateAt(t1);
  let acc = vscale(vsub(s1.v, s0.v), 1 / (t1 - t0));
  if (gravity) {
    const tm = 0.5 * (t0 + t1);
    acc = vsub(acc, gravity(stateAt(tm).r, tm));
  }
  return finite3(acc) ? acc : null;
}

/**
 * The acceleration the crew of a ship on a route FEELS at `jd`: the rate of change of its velocity, minus gravity
 * (free fall is felt as nothing). A ballistic or drifting leg comes out as zero, a torch or brachistochrone leg at
 * its thrust.
 *
 * Method: the ship's velocity along the leg is differenced over about half a minute and the gravity of the field
 * the leg was computed in is subtracted (see legGravity). A torch leg knows its own thrust vector exactly (the
 * solver stores it), so that is used directly there; `opts.numeric` forces the differencing, which the tests use to
 * show the two agree.
 *
 * @param {Object} obj one of the user's objects, with a route
 * @param {number} jd
 * @param {Object} ctx
 * @param {{numeric?:boolean}} [opts]
 * @returns {{a:number[], g:number, dir:number[]|null, method:'solver'|'differenced'}|null} a = felt acceleration
 *   (AU/day^2), g = its size in Earth gravities, dir = its direction (null when zero). Null when the ship is not
 *   under way at `jd`.
 */
export function feltAcceleration(obj, jd, ctx, opts = {}) {
  const m = obj?.motion;
  if (m?.kind !== 'route') return null;
  const ph = routePhase(m, jd);
  let acc = null, method = 'differenced';
  if (ph.kind === 'transit') {
    const leg = legData(obj, ph.leg, ctx);
    const sol = leg.profile === 'thrust' ? legSolution(leg) : null;
    if (sol && jd >= sol.arriveJd) return null; // the torch leg has ended: the ship is with its target
    if (sol?.thrustAt && !opts.numeric) {
      acc = sol.thrustAt(jd);
      method = 'solver';
    } else {
      const breaks = [];
      if (sol?.flipJd != null) breaks.push(sol.flipJd);
      if (leg.profile === 'brachistochrone') breaks.push(leg.t0 + leg.T / 2);
      const hi = sol ? Math.min(leg.tEnd, sol.arriveJd) : leg.tEnd;
      acc = differencedAccel((t) => legState(leg, t), jd, leg.t0, hi, breaks, legGravity(leg, jd));
    }
  } else if (ph.kind === 'arrived') {
    const src = terminalDrift(obj, ctx);
    if (!src) return null;
    acc = differencedAccel((t) => driftState(src, t), jd, src.t, Infinity, [], driftGravity(src, jd));
  } else {
    return null;
  }
  if (!acc || !finite3(acc)) return null;
  const g = auDay2ToMS2(vlen(acc)) / G0_M_S2;
  return { a: acc, g, dir: unit(acc), method };
}

// ------------------------------------------------------------------------------------------------------ the builders

/**
 * Fill in the fields every usable state shares, and check it for NaN.
 * @param {Object} o { kind, label, id, pos, vel, host, axes, bearing, azimuthRef, thrust, ... }
 */
function finish(o, jd, st) {
  const out = {
    ok: true, kind: o.kind, label: o.label, id: o.id ?? null, pos: o.pos, vel: o.vel, host: o.host ?? null,
    hostDistKm: null, hostRadiusKm: null, altKm: null, dipDeg: 90,
    axes: o.axes, bearing: o.bearing, azimuthRef: o.azimuthRef, thrust: o.thrust ?? null,
    illustrative: !!o.illustrative,
  };
  if (o.note) out.note = o.note;
  if (o.kind === 'surface') { out.lat = o.lat; out.lon = o.lon; out.eyeM = o.eyeM; }
  if (out.host) {
    const body = getBody(out.host);
    const rel = vsub(o.pos, st(out.host, jd).r);
    const frame = getBodyFrame(out.host, jd);
    // Never pass invention off as data: a world with no measured pole or spin gets a made-up one from the app (see
    // src/astro/rotation.js bodyFrame). North, and the way the sky turns over a place on it, are then made up too.
    if (frame?.illustrative) {
      out.illustrative = true;
      const why = `The spin of ${the(body.name)} is not well known. The app's ${frame.kind === 'pole-only' ? 'starting angle for its turning is' : 'north pole and turning for it are'} made up, so compass directions here, and the hour at which things rise and set, are illustrative.`;
      out.note = out.note ? `${out.note} ${why}` : why;
    }
    out.hostDistKm = vlen(rel) * AU_KM;
    out.hostRadiusKm = o.hostRadiusKm ?? radiusAlongKm(body, frame, rel);
    out.altKm = o.altKm ?? out.hostDistKm - out.hostRadiusKm;
    // dip of the horizon: acos(R / (R + h)). On the ground h is the eye height plus the height of the place; a place
    // below the reference surface (a basin) is taken as standing on ground at that depth.
    const dip = o.dipDeg ?? Math.acos(clamp(out.hostRadiusKm / Math.max(out.hostDistKm, 1e-9), -1, 1)) / DEG;
    out.dipDeg = Number.isFinite(dip) ? dip : 0;
  }
  const a = out.axes;
  const good = finite3(out.pos) && finite3(out.vel) && a && finite3(a.east) && finite3(a.north) && finite3(a.up)
    && Number.isFinite(out.dipDeg) && (!out.host || (Number.isFinite(out.hostDistKm) && Number.isFinite(out.hostRadiusKm) && Number.isFinite(out.altKm)))
    && (!out.thrust || (Number.isFinite(out.thrust.g) && finite3(out.thrust.dir)));
  return good ? out : fail('missing', `${o.name ?? 'This place'}: its position cannot be worked out on this date`);
}

/** Axes with a given `up`: north is the first reference direction that is not along up. Returns { axes, ref }. */
function axesAbout(up, refs) {
  for (const [v, name, tol] of refs) {
    if (!finite3(v)) continue;
    const len = vlen(v);
    if (!(len > 0)) continue;
    const p = perpTo(v, up);
    if (vlen(p) > (tol ?? 1e-6) * len) {
      const north = unit(p);
      return { axes: { east: vcross(north, up), north, up }, ref: name };
    }
  }
  // cannot happen: the last two references are perpendicular to each other
  return { axes: { east: [0, 1, 0], north: [1, 0, 0], up: ECLIPTIC_NORTH }, ref: 'ecliptic-north' };
}

/** An observer standing on a world. */
function surfaceObserver({ bodyId, lat, lon, altM, name, id }, jd, st) {
  const body = getBody(bodyId);
  const say = (text) => (name ? `${name}: ${text}` : text.charAt(0).toUpperCase() + text.slice(1));
  if (!body) return fail('missing', say(`the world "${bodyId}" is not in the catalogue`));
  if (!isSolidWorld(bodyId)) return fail('not-solid', say(`${the(body.name)} has no solid surface to stand on`), { body: bodyId });
  const alt = Number.isFinite(altM) ? altM : 0;
  const frame = getBodyFrame(bodyId, jd);
  const s = surfaceOffset(body, frame, lat, lon, alt);
  if (!s) return fail('missing', `${name ?? 'This place'}: the latitude and longitude are not usable numbers`);
  const c = st(bodyId, jd);
  const eyeKm = EYE_HEIGHT_M / 1000;
  const up = s.axes.up;
  const offKm = [s.offsetKm[0] + up[0] * eyeKm, s.offsetKm[1] + up[1] * eyeKm, s.offsetKm[2] + up[2] * eyeKm];
  // the world's turning carries the place round: difference its offset from the centre a moment before and after
  const s0 = surfaceOffset(body, getBodyFrame(bodyId, jd - SPIN_STEP), lat, lon, alt);
  const s1 = surfaceOffset(body, getBodyFrame(bodyId, jd + SPIN_STEP), lat, lon, alt);
  const spin = s0 && s1 ? vscale(vsub(s1.offsetKm, s0.offsetKm), 1 / (2 * SPIN_STEP * AU_KM)) : [0, 0, 0];
  // the horizon: seen from eye height above ground that stands `alt` above the reference surface (see finish)
  // A place with an altitude stands on ground at that height (a base on a mountain or a plateau), not on a mast
  // above the plain: the horizon is the one seen from eye height over a sphere through the place.
  const groundKm = s.radiusKm + alt / 1000;
  const hKm = eyeKm;
  const where = `on ${the(body.name)} at ${formatLatLon(lat, lon)}`;
  const high = Math.abs(alt) >= 1 ? `, ${formatKm(Math.abs(alt) / 1000)} ${alt > 0 ? 'above' : 'below'} the reference surface` : '';
  return finish({
    kind: 'surface', name, id, label: `${name ? `${name}, ${where}` : where.charAt(0).toUpperCase() + where.slice(1)}${high}`,
    pos: vadd(c.r, vscale(offKm, 1 / AU_KM)), vel: vadd(c.v, spin), host: bodyId,
    hostRadiusKm: s.radiusKm, altKm: alt / 1000 + eyeKm, dipDeg: Math.acos(clamp(groundKm / (groundKm + hKm), -1, 1)) / DEG,
    lat, lon: mod360(lon), eyeM: EYE_HEIGHT_M, axes: s.axes, bearing: 'compass', azimuthRef: 'north',
  }, jd, st);
}

/** An observer circling a world (or simply near it): up is away from its centre, north towards its north pole. */
function orbitObserver({ hostId, pos, vel, name, id, label, illustrative, note }, jd, st) {
  const c = st(hostId, jd).r;
  const up = unit(vsub(pos, c));
  if (!up) return fail('missing', `${name}: it sits at the centre of ${the(getBody(hostId)?.name ?? hostId)}, which is not a place to look from`);
  const frame = getBodyFrame(hostId, jd);
  const { axes } = axesAbout(up, [[frame.z, 'north'], [frame.x, 'north'], [frame.y, 'north']]);
  return finish({ kind: 'orbit', name, id, label, pos, vel, host: hostId, axes, bearing: 'compass', azimuthRef: 'north', illustrative, note }, jd, st);
}

/** An observer in open space, or a ship coasting: up is ecliptic north, "ahead" is the direction of travel. */
function spaceObserver({ kind, pos, vel, name, id, label, illustrative, note }, jd, st) {
  const moving = vlen(vel) > 1e-9; // faster than about 2 mm/s
  const { axes, ref } = axesAbout(ECLIPTIC_NORTH, [
    [moving ? vel : null, 'travel', 1e-6], [vscale(pos, -1), 'sun', 1e-9], [[1, 0, 0], 'ecliptic-north'],
  ]);
  // (the last reference is only reached by an observer at rest exactly at, or straight above, the Sun)
  return finish({ kind, name, id, label, pos, vel, host: null, axes, bearing: 'heading', azimuthRef: ref === 'travel' ? 'travel' : 'sun', thrust: null, illustrative, note }, jd, st);
}

/** A ship under thrust: up is the felt acceleration. */
function thrustObserver({ pos, vel, felt, name, id, label }, jd, st) {
  const up = felt.dir;
  // "ahead" is the direction of travel laid flat on the deck. A ship thrusting straight along its direction of
  // travel has none (ahead is overhead, or underfoot when braking): bearings are then taken from ecliptic north.
  const { axes, ref } = axesAbout(up, [
    [vel, 'travel', 1e-3], [ECLIPTIC_NORTH, 'ecliptic-north', 1e-6], [vscale(pos, -1), 'sun', 1e-6], [[1, 0, 0], 'ecliptic-north'], [[0, 1, 0], 'ecliptic-north'],
  ]);
  return finish({
    kind: 'flight', name, id, label, pos, vel, host: null, axes, bearing: ref === 'travel' ? 'heading' : 'compass', azimuthRef: ref,
    thrust: { g: felt.g, dir: up },
  }, jd, st);
}

/**
 * The assumed parking orbit of a ship at a world: a circle in the world's equatorial plane, `altKm` above its
 * equator, travelled eastwards (the way the world turns) at the circular orbital speed. The ship is at the orbit's
 * ascending node on the ecliptic at `tRef`.
 * @returns {{pos:number[], vel:number[], radiusKm:number, periodDays:number}|null}
 */
export function parkingOrbit(bodyId, altKm, tRef, jd, st = getState) {
  const body = getBody(bodyId);
  if (!body) return null;
  const mu = getMu(bodyId);
  const [a, b] = radiiOf(body);
  const radiusKm = Math.max(a, b) + Math.max(Number.isFinite(altKm) ? altKm : 0, EYE_HEIGHT_M / 1000);
  const r = radiusKm / AU_KM;
  if (!(mu > 0) || !(r > 0)) return null;
  const n = Math.sqrt(mu / (r * r * r)); // radians per day
  const pole = getBodyFrame(bodyId, jd).z;
  // two fixed directions in the equatorial plane: e1 where the equator crosses the ecliptic going north, e2 90 degrees on
  const node = vcross(ECLIPTIC_NORTH, pole);
  const e1 = vlen(node) > 1e-9 ? unit(node) : unit(perpTo([1, 0, 0], pole));
  const e2 = vcross(pole, e1);
  const th = n * (jd - (Number.isFinite(tRef) ? tRef : J2000_JD));
  const cs = Math.cos(th), sn = Math.sin(th);
  const c = st(bodyId, jd);
  return {
    pos: [c.r[0] + r * (cs * e1[0] + sn * e2[0]), c.r[1] + r * (cs * e1[1] + sn * e2[1]), c.r[2] + r * (cs * e1[2] + sn * e2[2])],
    vel: [c.v[0] + r * n * (-sn * e1[0] + cs * e2[0]), c.v[1] + r * n * (-sn * e1[1] + cs * e2[1]), c.v[2] + r * n * (-sn * e1[2] + cs * e2[2])],
    radiusKm, periodDays: (2 * Math.PI) / n,
  };
}

/** A ship (or anything else without a place of its own) waiting at a world: on its assumed parking orbit. */
function parkedObserver({ bodyId, altKm, tRef, name, id, verb }, jd, st) {
  const body = getBody(bodyId);
  if (!body) return fail('missing', `${name}: the world "${bodyId}" is not in the catalogue`);
  const alt = Number.isFinite(altKm) ? altKm : defaultParkAltKm(body);
  if (alt == null) return fail('not-solid', `${name} is at ${the(body.name)}, where there is nowhere to park or stand`, { body: bodyId });
  const orb = parkingOrbit(bodyId, alt, tRef, jd, st);
  if (!orb) return fail('missing', `${name}: no parking orbit can be worked out at ${the(body.name)}`);
  return orbitObserver({
    hostId: bodyId, pos: orb.pos, vel: orb.vel, name, id, illustrative: true,
    label: `${name}, ${verb ?? 'parked in orbit around'} ${the(body.name)}, ${formatKm(alt)} up`,
    note: `The app draws ${name} at the centre of ${the(body.name)}. This view puts it on an assumed parking orbit instead: a circle ${formatKm(alt)} above the equator. Where on that circle it is at a given minute is not known.`,
  }, jd, st);
}

/** Words that mark a co-located object as standing on the ground. */
const SURFACE_WORDS = /\b(surface|ground|landed|landing|base|colony|settlement|outpost|city|dome|mine|camp)\b/i;

/**
 * The observer for a motion that is not a route (an object's own motion, or the "hold" motion a ship had before it
 * was given a route). `state()` returns the app's { r, v } for that motion at jd.
 */
function motionObserver(obj, motion, state, jd, ctx, st, depth) {
  const name = obj.name || 'This object', id = obj.id ?? null;
  const m = motion || {};
  if (m.kind === 'colocated') {
    const parentBody = getBody(m.parent);
    if (parentBody) {
      if (Number.isFinite(m.lat) && Number.isFinite(m.lon)) {
        return surfaceObserver({ bodyId: m.parent, lat: m.lat, lon: m.lon, altM: m.altM, name, id }, jd, st);
      }
      if (obj.type === 'base' || SURFACE_WORDS.test(m.label ?? '')) {
        if (!isSolidWorld(m.parent)) return fail('not-solid', `${name}: ${the(parentBody.name)} has no solid surface to stand on`, { body: m.parent });
        return fail('needs-location', `${name} is on ${the(parentBody.name)}, but it has no latitude and longitude yet`, { body: m.parent, objectId: id });
      }
      // a station or ship simply "at" a world: never its centre, so the same assumed parking orbit as a parked ship
      return parkedObserver({ bodyId: m.parent, altKm: null, tRef: J2000_JD, name, id, verb: 'in orbit around' }, jd, st);
    }
    const parent = ctx?.byId?.get(m.parent);
    if (!parent) return fail('missing', `${name}: the thing it is attached to (${m.parent}) is missing`);
    return relabel(objectObserver(isJoined(m) ? always(parent) : parent, jd, ctx, st, depth + 1), name, id, 'docked at');
  }
  if (m.kind === 'orbit') {
    const s = state();
    const hostId = stopFrameBody(m.parent, ctx ?? { byId: new Map() });
    if (hostId && hostId !== 'sun' && getBody(hostId)) {
      const c = st(hostId, jd).r;
      const body = getBody(hostId);
      const rel = vsub(s.r, c);
      const altKm = vlen(rel) * AU_KM - radiusAlongKm(body, getBodyFrame(hostId, jd), rel);
      return orbitObserver({ hostId, pos: s.r, vel: s.v, name, id, label: `${name}, in orbit around ${the(body.name)}, ${formatKm(altKm)} up` }, jd, st);
    }
    // an orbit about the Sun (or about nothing with a surface): open space
    return spaceObserver({ kind: 'space', pos: s.r, vel: s.v, name, id, label: `${name}, in orbit around the Sun, ${(vlen(s.r)).toFixed(2)} AU out` }, jd, st);
  }
  if (m.kind === 'lagrange') {
    const s = state();
    const a = getBody(m.primary)?.name ?? m.primary, b = getBody(m.secondary)?.name ?? m.secondary;
    return spaceObserver({ kind: 'space', pos: s.r, vel: s.v, name, id, label: `${name}, at the ${m.point || 'L1'} point of ${the(a)} and ${the(b)}` }, jd, st);
  }
  if (m.kind === 'fixed') {
    const s = state();
    return spaceObserver({ kind: 'space', pos: s.r, vel: s.v, name, id, label: `${name}, at a fixed point ${vlen(s.r).toFixed(2)} AU from the Sun` }, jd, st);
  }
  return fail('missing', `${name}: its motion is not one this view understands`);
}

/** Give another object's observer state the name of the object riding with it. */
function relabel(res, name, id, how) {
  if (!res.ok) return { ...res, label: `${name}: ${res.label}` };
  return { ...res, id, label: `${name}, ${how} ${res.label}` };
}

const stopName = (stop, ctx) => {
  if (!stop) return 'an unknown place';
  if (stop.ref) return the(nameOf(stop.ref, ctx));
  if (stop.was) return `where ${stop.was} was`;
  if (isWaypoint(stop)) return 'a course change';
  if (isHold(stop)) return 'its starting place';
  return 'a point in space';
};

/** A fleet for one of its ships: that is there also before the fleet is formed, and after it has ended (src/sim/fleets.js). */
const always = (o) => (o.existsFromJd == null && o.existsUntilJd == null ? o : { ...o, existsFromJd: null, existsUntilJd: null });

/** A ship waiting at a route stop. */
function stopObserver(obj, stop, jd, ctx, st, depth) {
  const name = obj.name || 'This ship', id = obj.id ?? null;
  if (stop.ref) {
    if (getBody(stop.ref)) {
      const g = stopGravity(stop, ctx);
      return parkedObserver({ bodyId: stop.ref, altKm: g.parkAltKm ?? null, tRef: stop.arriveJd ?? stop.departJd ?? J2000_JD, name, id }, jd, st);
    }
    const other = ctx.byId.get(stop.ref);
    if (!other) return fail('missing', `${name}: the stop it is waiting at (${stop.ref}) is missing`);
    return relabel(objectObserver(isJoined(stop) ? always(other) : other, jd, ctx, st, depth + 1), name, id, 'docked at');
  }
  if (isKeptPlace(stop)) {
    // the place of something deleted since: stood at exactly as that thing was stood at
    const g = stopStandIn(stop);
    if (!g) return fail('missing', `${name}: the place it is waiting at (where ${stop.was} was) is missing`);
    return relabel(objectObserver(g, jd, ctx, st, depth + 1), name, id, 'at');
  }
  if (isHold(stop)) {
    if (!stop.motion) return fail('missing', `${name}: its starting place was not recorded`);
    return motionObserver(obj, stop.motion, () => stopStateOf(stop, jd, ctx, 0, obj.id), jd, ctx, st, depth + 1);
  }
  const s = stopStateOf(stop, jd, ctx, 0, obj.id);
  if (isWaypoint(stop)) return spaceObserver({ kind: 'flight', pos: s.r, vel: s.v, name, id, label: stop.was ? `${name}, where ${stop.was} was` : `${name}, coasting after a course change` }, jd, st);
  return spaceObserver({ kind: 'space', pos: s.r, vel: s.v, name, id, label: `${name}, holding at a point in space` }, jd, st);
}

/** Radius (km) inside which a ship at a world counts as still parked there: the parking orbit's own radius. */
function parkRadiusKm(stop, ctx) {
  const body = getBody(stop.ref);
  if (!body) return null;
  const alt = stopGravity(stop, ctx).parkAltKm ?? defaultParkAltKm(body);
  if (alt == null) return null;
  const [a, b] = radiiOf(body);
  return Math.max(a, b) + alt;
}

/** A ship on a route. */
function routeObserver(obj, jd, ctx, st, depth) {
  const name = obj.name || 'This ship', id = obj.id ?? null;
  const m = obj.motion;
  const ph = routePhase(m, jd);
  if (ph.kind === 'invalid') return fail('missing', `${name}: its route has no stops`);
  if (ph.kind === 'arrived') {
    const src = terminalDrift(obj, ctx);
    if (src) {
      const s = driftState(src, jd);
      return spaceObserver({ kind: 'flight', pos: s.r, vel: s.v, name, id, label: `${name}, coasting on with its engines off after ${stopName(m.stops[ph.stop], ctx)}` }, jd, st);
    }
  }
  if (ph.kind !== 'transit') return stopObserver(obj, m.stops[ph.stop], jd, ctx, st, depth);

  const leg = legData(obj, ph.leg, ctx);
  const from = m.stops[ph.leg], to = m.stops[ph.leg + 1];
  // a torch leg is over once its solution has arrived, even if the stop's rounded arrival time is a moment later
  const sol = leg.profile === 'thrust' ? legSolution(leg) : null;
  if (sol && jd >= sol.arriveJd && !leg.cut) return stopObserver(obj, to, jd, ctx, st, depth);
  const s = legState(leg, jd);
  let pos = s.r;
  // Routes begin and end at the CENTRE of a world. While the drawn point is still inside the parking orbit of the
  // world it is leaving or reaching, the ship is taken to be on that parking orbit (on a flyby, which has no parking
  // orbit, the view is lifted to that height along the line from the centre instead).
  const ends = [[from, ph.leg], [leg.cut ? null : to, ph.leg + 1]];
  for (const [stop, index] of ends) {
    if (!stop?.ref || !getBody(stop.ref)) continue;
    const rPark = parkRadiusKm(stop, ctx);
    if (rPark == null) continue;
    const rel = vsub(pos, st(stop.ref, jd).r);
    if (vlen(rel) * AU_KM >= rPark) continue;
    if (!isFlybyStop(m.stops, index)) return stopObserver(obj, stop, jd, ctx, st, depth);
    const out = unit(rel) ?? unit(vsub(s.v, st(stop.ref, jd).v)) ?? ECLIPTIC_NORTH;
    pos = vadd(st(stop.ref, jd).r, vscale(out, rPark / AU_KM));
  }
  const felt = feltAcceleration(obj, jd, ctx);
  const way = `from ${stopName(from, ctx)} to ${stopName(leg.toStop, ctx)}`;
  if (felt && felt.g > THRUST_THRESHOLD_G && felt.dir) {
    return thrustObserver({ pos, vel: s.v, felt, name, id, label: `${name}, under way ${way}, under thrust at ${formatG(felt.g)} g` }, jd, st);
  }
  return spaceObserver({ kind: 'flight', pos, vel: s.v, name, id, label: `${name}, under way ${way}, coasting` }, jd, st);
}

/** The observer for one of the user's objects. */
function objectObserver(obj, jd, ctx, st, depth = 0) {
  const name = obj?.name || 'This object';
  if (!obj) return fail('missing', 'That object is not in this scenario');
  if (depth > MAX_DEPTH) return fail('missing', `${name}: it is attached to things that are attached back to it`);
  if (!existsAt(obj, jd)) {
    const gone = obj.existsUntilJd != null && jd > obj.existsUntilJd;
    return fail('not-yet', gone ? `${name} no longer exists on this date` : `${name} does not exist yet on this date`);
  }
  const kind = obj.motion?.kind;
  let res;
  if (kind === 'route') res = routeObserver(obj, jd, ctx, st, depth);
  else {
    res = motionObserver(obj, obj.motion, () => {
      const s = customState(obj, jd, ctx);
      return { r: s.r, v: s.v };
    }, jd, ctx, st, depth);
  }
  // a broken reference (a missing parent, a cycle) leaves the app drawing the object at the Sun: not a place
  const err = ctx?.errors?.get(obj.id);
  if (res.ok && err) return fail('missing', `${name}: ${err}`);
  return res;
}

// --------------------------------------------------------------------------------------------------------- public

/**
 * Where an observer is and which way is up.
 * @param {{kind:'object', id:string}|{kind:'surface', body:string, lat:number, lon:number, altM?:number}} spec
 * @param {number} jd Julian date (UTC)
 * @param {Object} ctx store.get().ctx (createContext(objects) of src/sim/custom.js); may be omitted for a surface point
 * @param {{uncached?:boolean}} [opts] `uncached`: read the planets without the per-date memo (for searches that
 *   probe thousands of dates and would otherwise push the render loop's entries out of it)
 * @returns {ObserverState}
 */
export function observerState(spec, jd, ctx, opts = {}) {
  if (!spec || !Number.isFinite(jd)) return fail('missing', 'There is no place or date to look from');
  const st = opts.uncached ? getStateUncached : getState;
  try {
    if (spec.kind === 'surface') {
      return surfaceObserver({ bodyId: spec.body, lat: Number(spec.lat), lon: Number(spec.lon), altM: Number(spec.altM ?? 0) }, jd, st);
    }
    if (spec.kind === 'object') {
      const obj = ctx?.byId?.get(spec.id);
      if (!obj) return fail('missing', 'That object is not in this scenario');
      return objectObserver(obj, jd, ctx, st, 0);
    }
  } catch (err) {
    return fail('missing', `This place cannot be worked out (${String(err?.message ?? err)})`);
  }
  return fail('missing', 'This kind of place is not one this view understands');
}

/** The observer spec for one of the user's objects. */
export function specForObject(obj) {
  return { kind: 'object', id: obj?.id };
}
