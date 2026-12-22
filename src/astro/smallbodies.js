// Long-term orbits of the named asteroids, dwarf planets, centaurs and comets.
//
// Until now each of them followed one fixed ellipse, the one it was on in 2026. The planets, Jupiter above all, keep
// changing that ellipse, so a few decades away the body was degrees from its true place (Ceres 12 degrees in 2187).
// Here the ellipse itself changes with time: src/data/small-orbits.json holds, for every body, the ellipse it is on
// at a list of dates from 1898 to 2302, taken from JPL Horizons' own integration (scripts/lib/small-body-fit.mjs),
// and a smooth curve (a cubic spline) through each of its six numbers gives the ellipse at any date between them.
// The dates lie closer together where the ellipse changes faster, down to hours when a body passes a planet.
//
// Why a table and not a mean orbit with steady rates, as for the moons (satellites.js): a moon is pulled about by its
// planet's bulge and the Sun in a few regular cycles. An asteroid's cycles with Jupiter are many and large (Hygiea
// swings by degrees over a century), a trojan swings to and fro about its point ahead of or behind Jupiter, and the
// near-Earth objects and comets are thrown onto a new orbit each time they pass a planet. One method does for all.
//
// The six numbers are measured in the body's own frame (Z = the pole of its middle orbit, X towards its middle
// perihelion), where they are small and never singular, also for orbits that run backwards (Halley):
//   ia        1/a, per AU
//   k, h      the eccentricity vector along the orbit's own axes f and g
//   q, p      the tilt of the orbit's plane: tan(i/2) times the cosine and sine of its node
//   dl        the mean longitude, less a steady `l0 + n * t`
// Before the first and after the last date the last ellipse is kept and the body goes on along it at `rates`.
//
// Comet Wild 2 has two tables (`parts`). In September 1974 Jupiter threw it onto a new orbit, and for a week its path
// round the Sun was not an ellipse at all. For the four weeks between the tables the record holds places and speeds
// from Horizons themselves (`through`), joined by cubic curves that have the right place and speed at each of them.
//
// Times: `jd` is the app's UTC date; the table is in TDB days from J2000. Results are AU and AU/day, heliocentric,
// ecliptic J2000.
import { J2000_JD, GM_SUN, wrapRad } from './constants.js';
import { solveKeplerElliptic, meanMotion, stateToElements, elementsToState } from './kepler.js';
import { TDB_MINUS_UTC_DAYS } from './rotation.js';

const CHANNELS = 6;
/** Half step of the central difference that gives the velocity, days. */
const VEL_STEP = 0.01;
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/**
 * Knot dates from their packed form: each character is the length of one interval, `longest / 2^m` days with m as a
 * base-36 digit.
 * @param {number} first first date, days from J2000 TDB
 */
export function unpackKnots(text, first, longest) {
  const t = new Float64Array(text.length + 1);
  t[0] = first;
  for (let k = 0; k < text.length; k++) t[k + 1] = t[k] + longest / 2 ** parseInt(text[k], 36);
  return t;
}

/** Values from their packed form: unsigned little-endian integers of `bytes` bytes, base64, knot by knot. */
export function unpackValues(text, bytes, lo, hi) {
  const raw = atob(text), full = 256 ** bytes - 1, n = raw.length / bytes;
  const out = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    let x = 0;
    for (let b = bytes - 1; b >= 0; b--) x = x * 256 + raw.charCodeAt(k * bytes + b);
    const c = k % CHANNELS;
    out[k] = lo[c] + ((hi[c] - lo[c]) * x) / full;
  }
  return out;
}

/** Second derivatives of the natural cubic splines through `y` (CHANNELS values per knot) at the knots `t`. */
export function splineCurvatures(t, y) {
  const n = t.length, m = new Float64Array(n * CHANNELS), cp = new Float64Array(n), dp = new Float64Array(n);
  for (let c = 0; c < CHANNELS; c++) {
    cp[0] = 0; dp[0] = 0;
    for (let k = 1; k < n - 1; k++) {
      const h0 = t[k] - t[k - 1], h1 = t[k + 1] - t[k];
      const slope1 = (y[(k + 1) * CHANNELS + c] - y[k * CHANNELS + c]) / h1, slope0 = (y[k * CHANNELS + c] - y[(k - 1) * CHANNELS + c]) / h0;
      const w = 2 * (h0 + h1) - h0 * cp[k - 1];
      cp[k] = h1 / w;
      dp[k] = (6 * (slope1 - slope0) - h0 * dp[k - 1]) / w;
    }
    for (let k = n - 2; k > 0; k--) m[k * CHANNELS + c] = dp[k] - cp[k] * m[(k + 1) * CHANNELS + c];
  }
  return m;
}

/** Unpack a record of small-orbits.json (once; kept on the record). */
function prep(model) {
  if (model._p) return model._p;
  const t = unpackKnots(model.knots, model.first, model.longest);
  const y = unpackValues(model.data, model.bytes, model.lo, model.hi);
  const [X, Z] = [model.x, model.z];
  const p = { t, y, m: splineCurvatures(t, y), X, Y: cross(Z, X), Z, last: 0 };
  Object.defineProperty(model, '_p', { value: p, enumerable: false, configurable: true });
  return p;
}

/**
 * The six numbers at `t` days from J2000 TDB: [ia, k, h, q, p, mean longitude (rad)].
 * @param {Object} model a record of small-orbits.json
 */
export function elementsAt(model, t) {
  const p = prep(model), { t: T, y, m } = p, n = T.length;
  const el = new Array(CHANNELS);
  const over = t < T[0] ? t - T[0] : t > T[n - 1] ? t - T[n - 1] : 0;
  const s = t - over;
  let k = p.last;
  if (!(s >= T[k] && s <= T[k + 1])) {
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (T[mid] <= s) lo = mid; else hi = mid; }
    p.last = k = lo;
  }
  const h = T[k + 1] - T[k], b = (s - T[k]) / h, a = 1 - b, w = (h * h) / 6;
  for (let c = 0; c < CHANNELS; c++) {
    const i = k * CHANNELS + c, j = i + CHANNELS;
    el[c] = a * y[i] + b * y[j] + ((a * a * a - a) * m[i] + (b * b * b - b) * m[j]) * w;
  }
  el[5] += model.l0 + model.n * s + (over ? over * model.rates[over < 0 ? 0 : 1] : 0);
  return el;
}

/** Position (AU, ecliptic J2000) from the six numbers, in the frame of `model`. */
function place(p, el) {
  const [ia, k, h, q, pp, l] = el;
  const e = Math.hypot(k, h), a = 1 / ia;
  const peri = e > 0 ? Math.atan2(h, k) : 0;
  const E = solveKeplerElliptic(l - peri, e);
  const x = a * (Math.cos(E) - e), y = a * Math.sqrt(1 - e * e) * Math.sin(E);
  const cw = Math.cos(peri), sw = Math.sin(peri);
  const u = x * cw - y * sw, v = x * sw + y * cw; // along f and g
  const d = 1 / (1 + pp * pp + q * q);
  const bx = (u * (1 - pp * pp + q * q) + v * 2 * pp * q) * d;
  const by = (u * 2 * pp * q + v * (1 + pp * pp - q * q)) * d;
  const bz = (-u * 2 * pp + v * 2 * q) * d;
  const { X, Y, Z } = p;
  return [bx * X[0] + by * Y[0] + bz * Z[0], bx * X[1] + by * Y[1] + bz * Z[1], bx * X[2] + by * Y[2] + bz * Z[2]];
}

/** Position at `t` days from J2000 TDB, from one table. */
const fromTable = (model, t) => place(prep(model), elementsAt(model, t));

/** First and last date of a table, days from J2000 TDB. */
const ends = (model) => { const { t } = prep(model); return [t[0], t[t.length - 1]]; };

/** The table that covers `t`, or null in the gap between two tables. */
function tableAt(model, t) {
  if (!model.parts) return model;
  const [a, b] = model.parts;
  return t <= ends(a)[1] ? a : t >= ends(b)[0] ? b : null;
}

/**
 * The bridge between two tables: a list of { t, r, v } (once; kept on the record). It begins and ends on the ellipse
 * at the last date of the first table and the first date of the second, so that nothing jumps there.
 */
function bridge(model) {
  if (model._b) return model._b;
  const [a, b] = model.parts;
  const onTable = (m, t) => ({ t, ...elementsToState(ellipse(m, t, t), GM_SUN, t) });
  const value = [onTable(a, ends(a)[1]), ...(model.through ?? []).map(([t, x, y, z, vx, vy, vz]) => ({ t, r: [x, y, z], v: [vx, vy, vz] })), onTable(b, ends(b)[0])];
  Object.defineProperty(model, '_b', { value, enumerable: false, configurable: true });
  return value;
}

/** Position between two states { t, r, v }: the cubic curve that has the place and speed of both. */
export function betweenStates(A, B, t) {
  const T = B.t - A.t, s = (t - A.t) / T;
  const h00 = (1 + 2 * s) * (1 - s) ** 2, h10 = s * (1 - s) ** 2 * T, h01 = s * s * (3 - 2 * s), h11 = s * s * (s - 1) * T;
  return A.r.map((x, i) => h00 * x + h10 * A.v[i] + h01 * B.r[i] + h11 * B.v[i]);
}

/** Heliocentric position at a UTC date. */
export function smallBodyPosition(model, jd) {
  const t = jd + TDB_MINUS_UTC_DAYS - J2000_JD;
  const table = tableAt(model, t);
  if (table) return fromTable(table, t);
  const list = bridge(model);
  let k = 0;
  while (k < list.length - 2 && list[k + 1].t < t) k++;
  return betweenStates(list[k], list[k + 1], t);
}

/**
 * Heliocentric position and velocity. The velocity is a central difference of the position, as for the planets and
 * the moons, so the two always agree with each other.
 */
export function smallBodyState(model, jd) {
  const r = smallBodyPosition(model, jd);
  const a = smallBodyPosition(model, jd + VEL_STEP), b = smallBodyPosition(model, jd - VEL_STEP);
  const k = 1 / (2 * VEL_STEP);
  return { r, v: [(a[0] - b[0]) * k, (a[1] - b[1]) * k, (a[2] - b[2]) * k] };
}

/**
 * The ellipse the body is on at `jd`, as classical elements (AU, radians; `epoch` = jd), for drawing its orbit and
 * for the figures shown in the inspector. It passes through the body.
 */
export function smallBodyEllipse(model, jd) {
  const t = jd + TDB_MINUS_UTC_DAYS - J2000_JD, table = tableAt(model, t);
  if (table) return ellipse(table, t, jd);
  const s = smallBodyState(model, jd);
  return stateToElements(s.r, s.v, GM_SUN, jd);
}

/** Classical elements of one table at `t` days from J2000 TDB, dated `epoch`. */
function ellipse(table, t, epoch) {
  const [ia, k, h, q, pp, l] = elementsAt(table, t);
  const { X, Y, Z } = prep(table);
  const out = (v) => [v[0] * X[0] + v[1] * Y[0] + v[2] * Z[0], v[0] * X[1] + v[1] * Y[1] + v[2] * Z[1], v[0] * X[2] + v[1] * Y[2] + v[2] * Z[2]];
  const d = 1 / (1 + pp * pp + q * q);
  const f = out([(1 - pp * pp + q * q) * d, 2 * pp * q * d, -2 * pp * d]), g = out([2 * pp * q * d, (1 + pp * pp - q * q) * d, 2 * q * d]);
  const e = Math.hypot(k, h), peri = e > 0 ? Math.atan2(h, k) : 0;
  const cw = Math.cos(peri), sw = Math.sin(peri);
  const P = [cw * f[0] + sw * g[0], cw * f[1] + sw * g[1], cw * f[2] + sw * g[2]]; // towards perihelion
  const Q = [-sw * f[0] + cw * g[0], -sw * f[1] + cw * g[1], -sw * f[2] + cw * g[2]];
  const N = cross(P, Q);
  const i = Math.acos(Math.max(-1, Math.min(1, N[2])));
  const flat = Math.hypot(N[0], N[1]) < 1e-12;
  const om = flat ? 0 : wrapRad(Math.atan2(N[0], -N[1]));
  const node = [Math.cos(om), Math.sin(om), 0], across = cross(N, node);
  const w = wrapRad(Math.atan2(P[0] * across[0] + P[1] * across[1] + P[2] * across[2], P[0] * node[0] + P[1] * node[1]));
  const a = 1 / ia;
  return { a, e, i, om, w, M: wrapRad(l - peri), epoch, n: meanMotion(a, GM_SUN) };
}

/** Is the date inside the table (where the orbit follows JPL)? */
export function insideTable(model, jd) {
  const x = jd + TDB_MINUS_UTC_DAYS - J2000_JD, list = model.parts ?? [model];
  return x >= ends(list[0])[0] && x <= ends(list[list.length - 1])[1];
}
