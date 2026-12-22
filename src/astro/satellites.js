// Long-term mean orbits of the planets' moons (everything except Earth's Moon, which has its own series).
//
// v0.3.0 propagated each moon's osculating elements of one instant in 2000 at that instant's speed, which put most
// moons tens to hundreds of degrees from where they are a few decades later. This module replaces that with a
// precessing ellipse whose slow parameters are fitted to JPL Horizons over the dates Horizons covers
// (scripts/lib/moon-fit.mjs, data in src/data/moons.json):
//
//   - a reference ("Laplace") plane with pole `pole`, about which the orbit plane turns at `nodeRate`;
//   - inclination `i` to that plane, node `node0 + nodeRate * t`;
//   - eccentricity `e` and longitude of periapsis `peri0 + periRate * t` (the ellipse turning in its plane);
//   - the mean longitude.
//
// The mean longitude is where the two kinds of moon differ:
//
//   LOCKED moons (they keep one face to their planet) take their mean longitude from their IAU rotation model
//   (src/astro/rotation.js): the direction opposite the moon's prime meridian is, by definition of that meridian,
//   the direction planet -> moon averaged over an orbit. So the orbital rate is tied to the rotation, including the
//   IAU model's own long-period terms (Mimas's 44-degree swing, Phobos's secular acceleration), and the moon stays
//   locked at any date, far outside the fitted span. `lonOffsetDeg` is a small fitted constant.
//
//   FREE moons (Himalia, Hyperion, Phoebe, Nereid, Nix, Hydra) use a fitted `lon0 + lonRate * t`, plus sinusoids
//   `lonTerms` ([amplitude deg, rate deg/day, phase deg]) where the fit found them worthwhile.
//
// Where a locked moon's IAU rotation does not follow its real orbit closely enough, the fit adds a drift and
// sinusoids (`lonDriftDegPerDay`, `lonTerms`); those are applied inside rotation.js, to the moon's spin, so they
// reach the orbit through the rotation and the lock holds.
//
// `t` is days from J2000 TDB. Angles in the model are degrees; everything returned is AU in the ecliptic J2000
// frame, relative to the parent planet.
import { AU_KM, DEG, J2000_JD } from './constants.js';
import { solveKeplerElliptic } from './kepler.js';
import { bodyFrame, TDB_MINUS_UTC_DAYS } from './rotation.js';

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => { const n = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };

/**
 * Orthonormal basis (e1, e2, P) of a reference plane with pole P: e1 is the plane's ascending node on the ecliptic
 * (or the x axis when the plane is the ecliptic), e2 = P x e1.
 */
export function planeBasis(pole) {
  const P = unit(pole);
  let e1 = cross([0, 0, 1], P);
  if (Math.hypot(e1[0], e1[1], e1[2]) < 1e-9) e1 = [1, 0, 0];
  e1 = unit(e1);
  return { e1, e2: cross(P, e1), P };
}

/** Prepare a model for fast evaluation (cached on the model object). */
function prep(model) {
  if (model._p) return model._p;
  const basis = planeBasis(model.pole);
  const p = { ...basis, a: model.aKm / AU_KM, si: Math.sin(model.iDeg * DEG), ci: Math.cos(model.iDeg * DEG) };
  Object.defineProperty(model, '_p', { value: p, enumerable: false, configurable: true });
  return p;
}

/**
 * Unit vector planet -> moon "on average" for a locked moon: opposite its prime meridian (ecliptic J2000).
 * @param {string} id moon id
 * @param {number} jd UTC
 */
export function lockedMeanDirection(id, jd) {
  const f = bodyFrame(id, jd);
  return [-f.x[0], -f.x[1], -f.x[2]];
}

/**
 * Position of a moon relative to its planet from its mean-orbit model.
 * @param {Object} model see the header; `model.id` names the moon (needed for locked moons)
 * @param {number} jd UTC
 * @param {number[]} [meanDir] for locked moons: the mean direction, when the caller has it already (the fit)
 * @returns {number[]} AU, ecliptic J2000
 */
export function satellitePosition(model, jd, meanDir = null) {
  return satelliteGeometry(model, jd, meanDir).r;
}

/**
 * Position plus the instantaneous geometry of the model ellipse.
 * @returns {{r:number[], N:number[], Q:number[], normal:number[], nodeDeg:number, periDeg:number, lonDeg:number, M:number, nu:number, dist:number}}
 */
export function satelliteGeometry(model, jd, meanDir = null) {
  const p = prep(model);
  const t = jd + TDB_MINUS_UTC_DAYS - J2000_JD;
  const Om = (model.node0Deg + model.nodeRateDegPerDay * t) * DEG;
  const cO = Math.cos(Om), sO = Math.sin(Om);
  const { e1, e2, P, si, ci } = p;
  const N = [cO * e1[0] + sO * e2[0], cO * e1[1] + sO * e2[1], cO * e1[2] + sO * e2[2]];
  const normal = [
    si * (sO * e1[0] - cO * e2[0]) + ci * P[0],
    si * (sO * e1[1] - cO * e2[1]) + ci * P[1],
    si * (sO * e1[2] - cO * e2[2]) + ci * P[2],
  ];
  const Q = cross(normal, N);
  const peri = (model.peri0Deg + model.periRateDegPerDay * t) * DEG;
  let lon;
  if (model.locked) {
    const u = meanDir ?? lockedMeanDirection(model.id, jd);
    lon = Om + Math.atan2(dot(u, Q), dot(u, N)) + (model.lonOffsetDeg ?? 0) * DEG;
  } else {
    let l = model.lon0Deg + model.lonRateDegPerDay * t;
    if (model.lonTerms) for (const [amp, rate, phase] of model.lonTerms) l += amp * Math.sin((rate * t + phase) * DEG);
    lon = l * DEG;
  }
  const e = model.e;
  const M = lon - peri;
  const E = solveKeplerElliptic(M, e);
  const cE = Math.cos(E), sE = Math.sin(E);
  const nu = Math.atan2(Math.sqrt(1 - e * e) * sE, cE - e);
  const dist = p.a * (1 - e * cE);
  const uArg = nu + peri - Om;
  const cu = Math.cos(uArg), su = Math.sin(uArg);
  return {
    r: [dist * (cu * N[0] + su * Q[0]), dist * (cu * N[1] + su * Q[1]), dist * (cu * N[2] + su * Q[2])],
    N, Q, normal, nodeDeg: Om / DEG, periDeg: peri / DEG, lonDeg: lon / DEG, M, nu, dist,
  };
}

/**
 * Position and velocity (AU, AU/day) relative to the planet. The velocity is a central difference of the position,
 * so it includes the turning of the ellipse and of its plane and stays consistent with positions at nearby times.
 */
export function satelliteState(model, jd) {
  const h = Math.max(2e-5, 2e-5 * (360 / Math.abs(model.meanRateDegPerDay || 360)));
  const r = satellitePosition(model, jd);
  const a = satellitePosition(model, jd + h), b = satellitePosition(model, jd - h);
  const k = 1 / (2 * h);
  return { r, v: [(a[0] - b[0]) * k, (a[1] - b[1]) * k, (a[2] - b[2]) * k] };
}
