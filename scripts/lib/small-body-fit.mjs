// Build the orbit table of one small body (src/data/small-orbits.json, read by src/astro/smallbodies.js) from JPL
// Horizons state vectors.
//
//   1. Turn every state vector into the ellipse the body is on at that instant (six numbers in the body's own frame).
//   2. Keep the ellipse at a few dates only ("knots"), 1024 days apart to begin with, and draw cubic splines through
//      them. Compare the position this gives with every Horizons sample, and halve each interval in which the worst
//      error is above the tolerance. Repeat until none is left.
//   3. Take away every knot that turns out not to be needed.
//   4. Pack the numbers as integers and measure the error again with the packed table and the app's own code.
//
// The error of a position is its distance from Horizons' as seen from the Sun, in degrees (distance / heliocentric
// distance), so being too near or too far counts as well as being off to the side.
import { AU_KM, DAY_S, DEG, GM_SUN, J2000_JD } from '../../src/astro/constants.js';
import { solveKeplerElliptic } from '../../src/astro/kepler.js';
import { splineCurvatures, smallBodyState, betweenStates } from '../../src/astro/smallbodies.js';
import { TDB_MINUS_UTC_DAYS } from '../../src/astro/rotation.js';
import { SPAN, spanOf, PROMISED } from './small-body-samples.mjs';

const LONGEST = 1024;
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => { const n = Math.hypot(...a); return a.map((x) => x / n); };
const round = (x, d) => Number(x.toFixed(d));
const wrapPi = (x) => x - 2 * Math.PI * Math.round(x / (2 * Math.PI));

/**
 * Horizons rows (km, km/s, JD TDB) as { t (days from J2000 TDB), r (AU), v (AU/day), w }, sorted, without repeats.
 * `w` multiplies the error of a sample when the knots are chosen: rows may carry one (see fetch-small-orbits.mjs).
 */
export function toAu(...sets) {
  const seen = new Map();
  for (const rows of sets) for (const s of rows) seen.set(Math.round((s.jd - SPAN.start) * 1440), s);
  return [...seen.entries()].sort((a, b) => a[0] - b[0])
    .map(([, s]) => ({ t: s.jd - J2000_JD, r: s.r.map((x) => x / AU_KM), v: s.v.map((x) => (x * DAY_S) / AU_KM), w: s.w ?? 1 }));
}

/** Orbit normal and eccentricity vector. */
function invariants(s) {
  const h = cross(s.r, s.v), vh = cross(s.v, h), rn = Math.hypot(...s.r);
  return { n: unit(h), ev: vh.map((x, i) => x / GM_SUN - s.r[i] / rn) };
}

/** The body's own frame: Z = mean orbit normal, X = mean perihelion direction, square to Z. */
function bodyOrbitFrame(samples) {
  const N = [0, 0, 0], E = [0, 0, 0];
  for (const s of samples) { const { n, ev } = invariants(s); for (let i = 0; i < 3; i++) { N[i] += n[i]; E[i] += ev[i]; } }
  const z = unit(unit(N).map((x) => round(x, 9)));
  const x = unit(unit(E.map((q, i) => q - dot(E, z) * z[i])).map((q) => round(q, 9)));
  // make X exactly square to Z again after rounding
  const x2 = unit(x.map((q, i) => q - dot(x, z) * z[i]));
  return { x: x2, z };
}

/** The six numbers of a state vector in a frame; the mean longitude is not unwrapped. */
function sixNumbers(s, frame) {
  const { x: X, z: Z } = frame, Y = cross(Z, X);
  const { n, ev } = invariants(s);
  const nx = dot(n, X), ny = dot(n, Y), nz = dot(n, Z);
  const p = nx / (1 + nz), q = -ny / (1 + nz);
  const d = 1 / (1 + p * p + q * q);
  const ax = (a, b, c) => [0, 1, 2].map((i) => a * X[i] + b * Y[i] + c * Z[i]);
  const f = ax((1 - p * p + q * q) * d, 2 * p * q * d, -2 * p * d), g = ax(2 * p * q * d, (1 + p * p - q * q) * d, 2 * q * d);
  const k = dot(ev, f), h = dot(ev, g), e = Math.hypot(k, h);
  const rn = Math.hypot(...s.r), ia = 2 / rn - dot(s.v, s.v) / GM_SUN;
  const peri = Math.atan2(h, k);
  const P = f.map((c, i) => Math.cos(peri) * c + Math.sin(peri) * g[i]), Q = f.map((c, i) => -Math.sin(peri) * c + Math.cos(peri) * g[i]);
  const E = Math.atan2(dot(s.r, Q) / Math.sqrt(1 - e * e), dot(s.r, P) + e / ia);
  return [ia, k, h, q, p, E - e * Math.sin(E) + peri];
}

/** Position in the body's frame from the six numbers (AU), the same arithmetic as smallbodies.js `place`. */
function placeLocal(ia, k, h, q, p, l) {
  const e = Math.hypot(k, h), a = 1 / ia, peri = Math.atan2(h, k);
  const E = solveKeplerElliptic(l - peri, e);
  const x = a * (Math.cos(E) - e), y = a * Math.sqrt(1 - e * e) * Math.sin(E);
  const cw = Math.cos(peri), sw = Math.sin(peri), u = x * cw - y * sw, v = x * sw + y * cw, d = 1 / (1 + p * p + q * q);
  return [(u * (1 - p * p + q * q) + v * 2 * p * q) * d, (u * 2 * p * q + v * (1 + p * p - q * q)) * d, (-u * 2 * p + v * 2 * q) * d];
}

/** Worst error (radians) in each interval of a knot set, over all samples. `idx` = sample numbers of the knots. */
function intervalErrors(idx, S) {
  const n = idx.length, t = new Float64Array(n), y = new Float64Array(n * 6);
  for (let k = 0; k < n; k++) { t[k] = S.t[idx[k]]; for (let c = 0; c < 6; c++) y[k * 6 + c] = S.y[idx[k] * 6 + c]; }
  const m = splineCurvatures(t, y), err = new Float64Array(n - 1), el = new Array(6);
  for (let k = 0; k < n - 1; k++) {
    const h = t[k + 1] - t[k], w = (h * h) / 6;
    let worst = 0;
    for (let j = idx[k] + 1; j < idx[k + 1]; j++) {
      const b = (S.t[j] - t[k]) / h, a = 1 - b;
      for (let c = 0; c < 6; c++) { const i = k * 6 + c; el[c] = a * y[i] + b * y[i + 6] + ((a * a * a - a) * m[i] + (b * b * b - b) * m[i + 6]) * w; }
      const r = placeLocal(el[0], el[1], el[2], el[3], el[4], el[5] + S.l0 + S.n * S.t[j]);
      const x = Math.hypot(r[0] - S.r[j * 3], r[1] - S.r[j * 3 + 1], r[2] - S.r[j * 3 + 2]) / S.rn[j] * S.w[j];
      if (x > worst) worst = x;
    }
    err[k] = worst;
  }
  return err;
}

/** Choose the knots: halve what is too coarse, then join what is needlessly fine. */
function chooseKnots(S, at, tol, log) {
  const key = (t) => Math.round((t - S.origin) * 1440);
  // to begin with: the longest halvings of 1024 days that fit on the grid between the first and the last sample
  const idx0 = [at.get(key(S.t[0]))], last = key(S.t[S.t.length - 1]);
  for (let x = key(S.t[0]); x < last;) {
    let L = LONGEST * 1440;
    while (x % L !== 0 || x + L > last) L /= 2;
    x += L;
    idx0.push(at.get(x));
  }
  if (idx0.some((x) => x === undefined)) throw new Error('a sample is missing on the grid');
  let idx = idx0;
  for (let round_ = 0; round_ < 60; round_++) {
    const err = intervalErrors(idx, S), next = [idx[0]];
    let split = 0, stuck = 0;
    for (let k = 0; k < err.length; k++) {
      if (err[k] > tol) {
        const mid = at.get((key(S.t[idx[k]]) + key(S.t[idx[k + 1]])) / 2);
        if (mid !== undefined) { next.push(mid); split++; } else stuck++;
      }
      next.push(idx[k + 1]);
    }
    idx = next;
    if (!split) { if (stuck) log?.(`      ${stuck} interval(s) cannot be halved any further`); break; }
  }
  // a pair of equal halves may be joined when nothing nearby then exceeds the tolerance
  for (let pass = 0; pass < 12; pass++) {
    let removed = 0;
    const len = (k) => key(S.t[idx[k + 1]]) - key(S.t[idx[k]]);
    const drop = new Set();
    for (let k = 0; k + 2 < idx.length; k++) {
      const L = len(k);
      if (L !== len(k + 1) || L * 2 > LONGEST * 1440 || key(S.t[idx[k]]) % (2 * L) !== 0) continue;
      if (drop.has(k) || drop.has(k - 1) || drop.has(k - 2) || drop.has(k - 3) || drop.has(k - 4)) continue;
      // try it on a window: a spline forgets what lies a dozen knots away
      const a = Math.max(0, k - 12), b = Math.min(idx.length, k + 15);
      const trial = idx.slice(a, b).filter((_, j) => j + a !== k + 1);
      const err = intervalErrors(trial, S), from = a === 0 ? 0 : 5, to = b === idx.length ? err.length : err.length - 5;
      let ok = true;
      for (let j = from; j < to && ok; j++) if (err[j] > tol) ok = false;
      if (ok) { drop.add(k + 1); removed++; }
    }
    if (!removed) break;
    const trial = idx.filter((_, j) => !drop.has(j));
    if (intervalErrors(trial, S).some((x) => x > tol * 1.02)) break;
    idx = trial;
  }
  return idx;
}

/** Pack the chosen knots into a record for small-orbits.json. */
function pack(S, idx, frame, bytes) {
  const lo = new Array(6).fill(Infinity), hi = new Array(6).fill(-Infinity);
  for (const j of idx) for (let c = 0; c < 6; c++) { const v = S.y[j * 6 + c]; lo[c] = Math.min(lo[c], v); hi[c] = Math.max(hi[c], v); }
  for (let c = 0; c < 6; c++) { const pad = (hi[c] - lo[c]) * 1e-4 + 1e-12; lo[c] = Number((lo[c] - pad).toPrecision(9)); hi[c] = Number((hi[c] + pad).toPrecision(9)); }
  const full = 256 ** bytes - 1, buf = Buffer.alloc(idx.length * 6 * bytes);
  idx.forEach((j, k) => { for (let c = 0; c < 6; c++) buf.writeUIntLE(Math.round(((S.y[j * 6 + c] - lo[c]) / (hi[c] - lo[c])) * full), (k * 6 + c) * bytes, bytes); });
  let knots = '';
  for (let k = 0; k + 1 < idx.length; k++) {
    const m = Math.log2(LONGEST / (S.t[idx[k + 1]] - S.t[idx[k]]));
    if (Math.abs(m - Math.round(m)) > 1e-6) throw new Error(`interval ${S.t[idx[k + 1]] - S.t[idx[k]]} is not a halving of ${LONGEST}`);
    knots += Math.round(m).toString(36);
  }
  return { x: frame.x, z: frame.z, l0: S.l0, n: S.n, rates: [S.n, S.n], first: S.t[0], longest: LONGEST, knots, bytes, lo, hi, data: buf.toString('base64') };
}

/** Days left out on each side of a stretch on an open orbit: next to it the ellipse changes too wildly. */
const GAP_MARGIN = 10;

/** Error of a packed record against samples: worst and rms in degrees, worst speed error in m/s. `inside` limits dates. */
export function measure(model, samples, inside = PROMISED) {
  let worst = 0, at = 0, sum = 0, n = 0, speed = 0;
  for (const s of samples) {
    const jdTdb = s.t + J2000_JD;
    if (jdTdb < inside[0] || jdTdb > inside[1]) continue;
    const st = smallBodyState(model, jdTdb - TDB_MINUS_UTC_DAYS);
    const e = Math.hypot(st.r[0] - s.r[0], st.r[1] - s.r[1], st.r[2] - s.r[2]) / Math.hypot(...s.r) / DEG;
    const dv = (Math.hypot(st.v[0] - s.v[0], st.v[1] - s.v[1], st.v[2] - s.v[2]) * AU_KM * 1000) / DAY_S;
    if (e > worst) { worst = e; at = jdTdb; }
    if (dv > speed) speed = dv;
    sum += e * e; n++;
  }
  return { worstDeg: worst, worstJd: at, rmsDeg: Math.sqrt(sum / n), worstSpeedMs: speed, samples: n };
}

/**
 * @param {Object} b catalogue record
 * @param {Object[]} samples from toAu()
 * @param {number} tolDeg largest error allowed at any sample, degrees seen from the Sun
 * @returns {{model:Object, fit:Object}}
 */
export function fitSmallBody(b, samples, tolDeg, log) {
  // While a planet flings a body about, its orbit round the Sun can be open for a few days (Wild 2 at Jupiter in
  // September 1974). There is no ellipse then: the table stops before and a second one starts after, and a few of
  // Horizons' own places and speeds carry it across.
  const open = samples.filter((s) => { const [ia, e] = shape(s); return !(ia > 0.0002) || !(e < 0.9995); });
  if (!open.length) { const one = fitTable(b, samples, tolDeg, log); return { model: one.model, fit: { ...measure(one.model, samples), knots: one.knots } }; }
  const t0 = open[0].t - GAP_MARGIN, t1 = open[open.length - 1].t + GAP_MARGIN;
  if (t1 - t0 > 40) throw new Error(`on an open orbit for ${t1 - t0} days`);
  const parts = [samples.filter((s) => s.t <= t0), samples.filter((s) => s.t >= t1)].map((list) => fitTable(b, list, tolDeg, log));
  const gap = samples.filter((s) => s.t > t0 && s.t < t1), first = samples.filter((s) => s.t <= t0).at(-1), last = samples.find((s) => s.t >= t1);
  const model = { parts: parts.map((p) => p.model), through: throughStates([first, ...gap, last], tolDeg / 50) };
  log?.(`      two tables, ${(t1 - t0).toFixed(1)} days apart, ${model.through.length} places in between; there worst ${measure(model, gap).worstDeg.toFixed(4)} deg, ${measure(model, gap).worstSpeedMs.toFixed(0)} m/s`);
  return { model, fit: { ...measure(model, samples), knots: parts[0].knots + parts[1].knots } };
}

/**
 * The states needed to follow `list` with cubic curves to within `tolDeg` (the first and last are left out: there the
 * tables take over), packed as [t, x, y, z, vx, vy, vz].
 */
function throughStates(list, tolDeg) {
  const keep = [];
  for (let from = 0; from < list.length - 1;) {
    let to = from + 1;
    const fits = (end) => list.slice(from + 1, end).every((s) => { const r = betweenStates(list[from], list[end], s.t); return Math.hypot(...r.map((x, i) => x - s.r[i])) < tolDeg * DEG * Math.hypot(...s.r); });
    while (to + 1 < list.length && fits(to + 1)) to++;
    if (to < list.length - 1) keep.push(list[to]);
    from = to;
  }
  return keep.map((s) => [round(s.t, 6), ...s.r.map((x) => round(x, 9)), ...s.v.map((x) => round(x, 10))]);
}

/** 1/a (per AU) and eccentricity of the orbit a state vector is on. */
const shape = (s) => [2 / Math.hypot(...s.r) - dot(s.v, s.v) / GM_SUN, Math.hypot(...invariants(s).ev)];

/** One table through samples that are all on ellipses. */
function fitTable(b, samples, tolDeg, log) {
  const frame = bodyOrbitFrame(samples), N = samples.length;
  const S = { t: new Float64Array(N), y: new Float64Array(N * 6), r: new Float64Array(N * 3), rn: new Float64Array(N), w: new Float64Array(N), l0: 0, n: 0, origin: spanOf(b).start - J2000_JD };
  const Y = cross(frame.z, frame.x), at = new Map();
  let prevL = 0, prevRate = 0;
  samples.forEach((s, j) => {
    const el = sixNumbers(s, frame);
    S.t[j] = s.t; S.rn[j] = Math.hypot(...s.r); S.w[j] = s.w;
    S.r[j * 3] = dot(s.r, frame.x); S.r[j * 3 + 1] = dot(s.r, Y); S.r[j * 3 + 2] = dot(s.r, frame.z);
    if (j) { const guess = prevL + prevRate * (s.t - samples[j - 1].t); el[5] = guess + wrapPi(el[5] - guess); }
    prevL = el[5]; prevRate = Math.sqrt(GM_SUN * el[0] ** 3);
    for (let c = 0; c < 6; c++) S.y[j * 6 + c] = el[c];
    at.set(Math.round((s.t - S.origin) * 1440), j);
  });
  S.n = Number(((S.y[(N - 1) * 6 + 5] - S.y[5]) / (S.t[N - 1] - S.t[0])).toPrecision(13));
  S.l0 = Number((S.y[5] - S.n * S.t[0]).toPrecision(13));
  for (let j = 0; j < N; j++) S.y[j * 6 + 5] -= S.l0 + S.n * S.t[j];
  const idx = chooseKnots(S, at, tolDeg * DEG, log);
  let model = pack(S, idx, frame, 2), fit = measure(model, samples);
  const exact = measure(pack(S, idx, frame, 6), samples);
  if (fit.worstDeg > Math.max(tolDeg * 1.15, exact.worstDeg * 1.15)) { model = pack(S, idx, frame, 3); fit = measure(model, samples); }
  // Beyond the table the body goes on along its last ellipse. A main-belt asteroid does so at its average pace over
  // the four centuries (its pace of the moment swings to and fro about that: Vesta in 1700 is 0.3 degrees out with
  // the average and 6 with the last pace), every other body at the pace of the last ellipse.
  const steady = b.category === 'asteroid' || b.id === 'ceres';
  model.rates = [0, N - 1].map((j) => (steady ? S.n : Number(Math.sqrt(GM_SUN * S.y[j * 6] ** 3).toPrecision(9))));
  return { model, knots: idx.length };
}
