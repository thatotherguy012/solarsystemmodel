// Fit the long-term mean orbit of a moon (src/astro/satellites.js) to JPL Horizons state vectors.
//
// Data per moon (cached in .cache/horizons/):
//   A  the long span: ~1500 samples across the fitted span (1900 to 2300, or less where Horizons stops earlier)
//   B  the dense set: ~3000 samples across 1996-2036 (4.87-day step), which resolves the fast turning of some
//      ellipses (Mimas, Amalthea, Io: half a year to two years per turn) without aliasing
// Method:
//   1. For each candidate reference-plane pole (the planet's spin pole, the mean orbit normal, the planet's orbit
//      pole) estimate the plane's and the ellipse's turning rates from periodograms of the osculating inclination
//      and eccentricity vectors, and the remaining constants from means.
//   2. Refine every parameter by Levenberg-Marquardt on the position residuals of A and B together.
//   3. Keep the candidate with the smallest residual.
//   4. Longitude corrections, only where they are needed (worst error above TARGET_DEG): first a drift (a rate
//      correction), then up to MAX_TERMS sinusoids found in the along-orbit residual, each refined with the rest.
//
// Locked moons take their mean longitude from the IAU rotation model, so step 2 fits only a constant offset for
// it. When step 4 adds a drift or sinusoids to a locked moon, the app applies the same correction to that moon's
// rotation (src/astro/rotation.js reads it from moons.json), so the moon stays locked; the constant offset is not
// applied to the rotation (it is the fixed angle between the IAU prime meridian and the mean sub-planet point).
import { horizonsVectors, horizonsVectorsAt } from './horizons.mjs';
import { satelliteGeometry, planeBasis } from '../../src/astro/satellites.js';
import { TDB_MINUS_UTC_DAYS, poleDirection, bodyFrame } from '../../src/astro/rotation.js';
import { AU_KM, DEG, J2000_JD } from '../../src/astro/constants.js';
import { civilToJd } from '../../src/astro/time.js';

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const n = norm(a) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };
const add = (a, b, s = 1) => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]];
const wrap180 = (x) => ((x + 180) % 360 + 360) % 360 - 180;
const wrapPi = (x) => { let y = x % (2 * Math.PI); if (y > Math.PI) y -= 2 * Math.PI; if (y < -Math.PI) y += 2 * Math.PI; return y; };
const mod360 = (x) => ((x % 360) + 360) % 360;
/** Rate parameters are scaled by this many days so every parameter is O(1) radians. */
const TS = 4e4;
const DENSE = ['1996-01-01', '2036-01-01', '7013m'];
/** Corrections are added only while the worst error over all samples exceeds this (degrees). */
export const TARGET_DEG = 0.5;
const MAX_TERMS = 4;
/** Index of the first correction parameter in the vector (after the 10 base parameters, 11 for free moons). */
const baseCount = (def) => (def.locked ? 10 : 11);

/** The ten test dates across 2000-2200 used by scripts/validate-moons.mjs (TDB; all inside every coverage). */
export const TEST_DATES = [
  [2000, 1, 1], [2022, 3, 15], [2044, 5, 28], [2066, 8, 10], [2088, 10, 23],
  [2111, 1, 5], [2133, 3, 19], [2155, 6, 1], [2177, 8, 14], [2198, 10, 27],
].map(([y, m, d]) => civilToJd(y, m, d, 12));

/** A step (minutes) giving ~count samples over the span that does not sample the orbit at a few fixed phases. */
export function pickStep(spanDays, count, periodDays) {
  let step = Math.round((spanDays * 1440) / count) | 1;
  for (let k = 0; k < 400; k++) {
    const x = (step / 1440) / periodDays;
    let bad = false;
    for (let m = 1; m <= 12 && !bad; m++) { const f = (x * m) % 1; if (Math.min(f, 1 - f) < 0.02 / m) bad = true; }
    if (!bad) return step;
    step += 2;
  }
  return step;
}

/** Samples for the fit. Locked moons carry their raw IAU mean direction `u` and spin pole `z` (no corrections). */
export function toSamples(rows, def, weight = 1) {
  return rows.map((s) => {
    const jd = s.jd - TDB_MINUS_UTC_DAYS; // the app's (UTC) date for this TDB instant
    const out = { jd, t: s.jd - J2000_JD, r: s.r.map((x) => x / AU_KM), rKm: s.r, v: s.v, w: weight, u: null, zu: null };
    if (def.locked) {
      const f = bodyFrame(def.id, jd, { raw: true, dropPm: def.dropPmTerms ?? null });
      out.u = [-f.x[0], -f.x[1], -f.x[2]];
      out.zu = cross(f.z, out.u);
    }
    return out;
  });
}

/** Longitude correction (radians) of a model at t days from J2000: drift plus sinusoids. */
function correction(model, t) {
  let d = (model.lonDriftDegPerDay ?? 0) * t;
  for (const [amp, rate, phase] of model.lonTerms ?? []) d += amp * Math.sin((rate * t + phase) * DEG);
  return d * DEG;
}

/** Mean direction of a locked moon for a sample, with the model's longitude correction applied. */
function meanDir(model, s) {
  if (!model.locked) return null;
  const d = correction(model, s.t);
  if (!d) return s.u;
  const c = Math.cos(d), q = Math.sin(d);
  return [s.u[0] * c + s.zu[0] * q, s.u[1] * c + s.zu[1] * q, s.u[2] * c + s.zu[2] * q];
}

/** Model position (AU) for a sample. */
export const modelPosition = (model, s) => satelliteGeometry(model, s.jd, meanDir(model, s));

/** Osculating orbit normal and eccentricity vector of a sample (km, km/s, mu km^3/s^2). */
function osculating(s, mu) {
  const h = cross(s.rKm, s.v);
  const rn = norm(s.rKm);
  const vxh = cross(s.v, h);
  return { normal: unit(h), ev: [vxh[0] / mu - s.rKm[0] / rn, vxh[1] / mu - s.rKm[1] / rn, vxh[2] / mu - s.rKm[2] / rn] };
}

/** Largest peak of |sum z_k exp(-i w t_k)| over w in [w0, w1] (rad/day): { w, re, im } (mean complex amplitude). */
function periodogram(ts, zr, zi, w0, w1, dw) {
  let best = { w: 0, p: -1, re: 0, im: 0 };
  const n = ts.length;
  for (let w = w0; w <= w1 + 1e-15; w += dw) {
    let re = 0, im = 0;
    for (let k = 0; k < n; k++) { const c = Math.cos(w * ts[k]), s = Math.sin(w * ts[k]); re += zr[k] * c + zi[k] * s; im += zi[k] * c - zr[k] * s; }
    const p = re * re + im * im;
    if (p > best.p) best = { w, p, re: re / n, im: im / n };
  }
  return best;
}

/** Rate (rad/day), amplitude and phase at t = 0 of a slowly turning vector sampled in sets B (dense) and A+B. */
function turningRate(B, all, getZ) {
  const zb = B.map(getZ), za = all.map(getZ);
  const tb = B.map((s) => s.t), ta = all.map((s) => s.t);
  const spanB = tb[tb.length - 1] - tb[0], spanA = Math.max(...ta) - Math.min(...ta);
  const resB = (2 * Math.PI) / spanB, resA = (2 * Math.PI) / spanA;
  const lim = 3.2 * DEG;
  const coarse = periodogram(tb, zb.map((z) => z[0]), zb.map((z) => z[1]), -lim, lim, resB / 5);
  const fine = periodogram(ta, za.map((z) => z[0]), za.map((z) => z[1]), coarse.w - 1.5 * resB, coarse.w + 1.5 * resB, resA / 8);
  return { rate: fine.w, amp: Math.hypot(fine.re, fine.im), phase: Math.atan2(fine.im, fine.re) };
}

/**
 * Build a model object from a parameter vector.
 * Base: [a km, e cos peri0, e sin peri0, periRate*TS, n0 tangent 1, 2, nodeRate*TS, pole tangent 1, 2, lon offset
 * (locked) or lon0 (free), then for free moons the rate correction*TS]. Corrections: `ctx.drift` adds one
 * parameter (drift*TS), each of `ctx.terms` sinusoids adds three (A cos phase, A sin phase, rate*TS).
 */
function buildModel(x, ctx) {
  const P = unit(add(add(ctx.Pref, ctx.pt1, x[7]), ctx.pt2, x[8]));
  const n0 = unit(add(add(ctx.nref, ctx.nt1, x[4]), ctx.nt2, x[5]));
  const { e1, e2 } = planeBasis(P);
  const a1 = dot(n0, e1), a2 = dot(n0, e2);
  const m = {
    id: ctx.def.id, locked: ctx.def.locked, aKm: x[0], e: Math.hypot(x[1], x[2]), pole: P,
    iDeg: Math.atan2(Math.hypot(a1, a2), dot(n0, P)) / DEG, node0Deg: Math.hypot(a1, a2) < 1e-12 ? 0 : Math.atan2(a1, -a2) / DEG,
    nodeRateDegPerDay: x[6] / TS / DEG, peri0Deg: Math.atan2(x[2], x[1]) / DEG, periRateDegPerDay: x[3] / TS / DEG,
  };
  let k = baseCount(ctx.def);
  if (ctx.def.locked) {
    m.lonOffsetDeg = x[9] / DEG;
    if (ctx.drift) m.lonDriftDegPerDay = x[k++] / TS / DEG;
  } else {
    m.lon0Deg = x[9] / DEG;
    m.lonRateDegPerDay = ctx.n0 / DEG + x[10] / TS / DEG;
  }
  if (ctx.terms) {
    m.lonTerms = [];
    for (let j = 0; j < ctx.terms; j++, k += 3) m.lonTerms.push([Math.hypot(x[k], x[k + 1]) / DEG, x[k + 2] / TS / DEG, Math.atan2(x[k + 1], x[k]) / DEG]);
  }
  return m;
}

function residuals(x, ctx, out) {
  const model = buildModel(x, ctx);
  const S = ctx.samples;
  let cost = 0;
  for (let k = 0; k < S.length; k++) {
    const s = S[k];
    const r = modelPosition(model, s).r;
    const f = s.w / ctx.aAu;
    const dx = (r[0] - s.r[0]) * f, dy = (r[1] - s.r[1]) * f, dz = (r[2] - s.r[2]) * f;
    if (out) { out[3 * k] = dx; out[3 * k + 1] = dy; out[3 * k + 2] = dz; }
    cost += dx * dx + dy * dy + dz * dz;
  }
  return cost;
}

/** Solve A x = b (dense, small) by Gaussian elimination with partial pivoting; null when singular. */
function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-300) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) { const f = M[r][c] / M[c][c]; if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) { let s = M[r][n]; for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k]; x[r] = s / M[r][r]; }
  return x;
}

/** Levenberg-Marquardt with a forward-difference Jacobian. */
function levenbergMarquardt(x0, ctx, { maxIter = 80 } = {}) {
  const n = x0.length, m = ctx.samples.length * 3;
  let x = x0.slice();
  const r = new Float64Array(m), r2 = new Float64Array(m);
  const J = Array.from({ length: n }, () => new Float64Array(m));
  let cost = residuals(x, ctx, r), lambda = 1e-3;
  for (let it = 0; it < maxIter; it++) {
    for (let j = 0; j < n; j++) {
      const h = j === 0 ? 1e-7 * x[0] : 1e-7;
      const xp = x.slice(); xp[j] += h;
      residuals(xp, ctx, r2);
      const Jj = J[j];
      for (let k = 0; k < m; k++) Jj[k] = (r2[k] - r[k]) / h;
    }
    const JTJ = Array.from({ length: n }, () => new Array(n).fill(0)), g = new Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      const Ji = J[i];
      let gi = 0;
      for (let k = 0; k < m; k++) gi += Ji[k] * r[k];
      g[i] = -gi;
      for (let j = i; j < n; j++) { const Jj = J[j]; let s = 0; for (let k = 0; k < m; k++) s += Ji[k] * Jj[k]; JTJ[i][j] = JTJ[j][i] = s; }
    }
    let improved = false;
    for (let tries = 0; tries < 12; tries++) {
      const A = JTJ.map((row, i) => row.map((v, j) => (i === j ? v + lambda * (v + 1e-9 * (i === 0 ? 1 / (x[0] * x[0]) : 1)) : v)));
      const dx = solve(A, g);
      if (dx) {
        const xn = x.map((v, i) => v + dx[i]);
        const c = residuals(xn, ctx, null);
        if (Number.isFinite(c) && c < cost) {
          const rel = (cost - c) / cost;
          x = xn; cost = residuals(x, ctx, r); lambda = Math.max(lambda / 4, 1e-12); improved = true;
          if (rel < 1e-10) return { x, cost };
          break;
        }
      }
      lambda *= 6;
    }
    if (!improved) break;
  }
  return { x, cost };
}

/** Angular error statistics (degrees, as seen from the planet) of a model against samples. */
export function errorStats(model, samples) {
  let sum = 0, max = 0, sumR = 0;
  for (const s of samples) {
    const r = modelPosition(model, s).r;
    const c = dot(r, s.r) / (norm(r) * norm(s.r));
    const ang = Math.acos(Math.max(-1, Math.min(1, c))) / DEG;
    sum += ang * ang; if (ang > max) max = ang;
    sumR += (norm(r) / norm(s.r) - 1) ** 2;
  }
  return { rmsDeg: Math.sqrt(sum / samples.length), maxDeg: max, rmsRadial: Math.sqrt(sumR / samples.length) };
}

function tangents(v) {
  const t1 = unit(cross(Math.abs(v[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], v));
  return [t1, cross(v, t1)];
}

/** Along-orbit residual (observed minus model, radians) of every sample. */
function alongResiduals(model, samples) {
  return samples.map((s) => {
    const g = modelPosition(model, s);
    return wrapPi(Math.atan2(dot(s.r, g.Q), dot(s.r, g.N)) - Math.atan2(dot(g.r, g.Q), dot(g.r, g.N)));
  });
}

/** Least-squares amplitude of a sinusoid of angular rate w in the series y(t): { amp, c, s } for c cos + s sin. */
function sinusoidAt(ts, ys, w) {
  let cc = 0, ss = 0, cs = 0, yc = 0, ysn = 0;
  for (let k = 0; k < ts.length; k++) {
    const c = Math.cos(w * ts[k]), s = Math.sin(w * ts[k]);
    cc += c * c; ss += s * s; cs += c * s; yc += ys[k] * c; ysn += ys[k] * s;
  }
  const det = cc * ss - cs * cs;
  if (Math.abs(det) < 1e-9 * cc * ss) return { amp: 0, c: 0, s: 0 };
  const c = (yc * ss - ysn * cs) / det, s = (ysn * cc - yc * cs) / det;
  return { amp: Math.hypot(c, s), c, s };
}

/** Strongest sinusoid in the along-orbit residual: long periods from all samples, short ones from the dense set. */
function strongestTerm(model, B, all) {
  const detrend = (samples) => {
    const ts = samples.map((s) => s.t), ys = alongResiduals(model, samples);
    const n = ts.length, mt = ts.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
    let num = 0, den = 0;
    for (let k = 0; k < n; k++) { num += (ts[k] - mt) * (ys[k] - my); den += (ts[k] - mt) ** 2; }
    const slope = model.locked ? 0 : num / den; // a locked moon's drift is a separate, explicit correction
    return { ts, ys: ys.map((y, k) => y - my - slope * (ts[k] - mt)) };
  };
  const scan = ({ ts, ys }, pMin, pMax) => {
    const span = Math.max(...ts) - Math.min(...ts);
    const dw = (2 * Math.PI) / span / 6;
    let best = { amp: 0 };
    for (let w = (2 * Math.PI) / pMax; w <= (2 * Math.PI) / pMin; w += dw) {
      const f = sinusoidAt(ts, ys, w);
      if (f.amp > best.amp) best = { ...f, w };
    }
    return best;
  };
  const dA = detrend(all), dB = detrend(B);
  const spanA = Math.max(...dA.ts) - Math.min(...dA.ts);
  const long = scan(dA, 5 * 365.25, 1.6 * spanA), short = scan(dB, 40, 6 * 365.25);
  return long.amp >= short.amp ? long : short;
}

function fitFromPole(def, Pref, B, all) {
  const { e1, e2 } = planeBasis(Pref);
  const osc = new Map(all.map((s) => [s, osculating(s, def.muKm)]));
  // inclination vector z = sin i exp(i node); eccentricity vector w = e exp(i peri), both in the plane's frame
  const zOf = (s) => { const n = osc.get(s).normal; return [-dot(n, e2), dot(n, e1)]; };
  const node = turningRate(B, all, zOf);
  const periOf = (s) => {
    const o = osc.get(s);
    const a1 = dot(o.normal, e1), a2 = dot(o.normal, e2);
    const Om = Math.hypot(a1, a2) < 1e-9 ? 0 : Math.atan2(a1, -a2);
    const cO = Math.cos(Om), sO = Math.sin(Om);
    const N = [cO * e1[0] + sO * e2[0], cO * e1[1] + sO * e2[1], cO * e1[2] + sO * e2[2]];
    const Q = cross(o.normal, N);
    return { ang: Om + Math.atan2(dot(o.ev, Q), dot(o.ev, N)), e: norm(o.ev), N, Q, Om };
  };
  const peri = turningRate(B, all, (s) => { const p = periOf(s); return [p.e * Math.cos(p.ang), p.e * Math.sin(p.ang)]; });
  const e0 = Math.min(0.95, peri.amp);
  const meanR = all.reduce((acc, s) => acc + norm(s.rKm), 0) / all.length;
  const aKm = meanR / (1 + e0 * e0 / 2);
  // orbit normal at J2000 implied by the periodogram
  const si = Math.min(1, node.amp), Om0 = node.phase;
  const ciSign = Math.sign(all.reduce((acc, s) => acc + dot(osc.get(s).normal, Pref), 0)) || 1;
  const ci = ciSign * Math.sqrt(Math.max(0, 1 - si * si));
  const nref = unit([
    si * (Math.sin(Om0) * e1[0] - Math.cos(Om0) * e2[0]) + ci * Pref[0],
    si * (Math.sin(Om0) * e1[1] - Math.cos(Om0) * e2[1]) + ci * Pref[1],
    si * (Math.sin(Om0) * e1[2] - Math.cos(Om0) * e2[2]) + ci * Pref[2],
  ]);
  const [pt1, pt2] = tangents(Pref), [nt1, nt2] = tangents(nref);
  const ctx = { def, Pref, pt1, pt2, nref, nt1, nt2, samples: all, aAu: aKm / AU_KM, n0: 0, drift: false, terms: 0 };
  const x = [aKm, e0 * Math.cos(peri.phase), e0 * Math.sin(peri.phase), peri.rate * TS, 0, 0, node.rate * TS, 0, 0, 0];
  if (def.locked) {
    // constant offset between the observed and the rotation-derived mean longitude
    const res = alongResiduals(buildModel(x, ctx), B);
    x[9] = Math.atan2(res.reduce((a, v) => a + Math.sin(v), 0), res.reduce((a, v) => a + Math.cos(v), 0));
  } else {
    // mean longitude: unwrap the osculating value over the dense set and fit a line
    let prev = null, off = 0;
    const ts = [], ls = [];
    for (const s of B) {
      const p = periOf(s);
      const nu = Math.atan2(dot(s.rKm, p.Q), dot(s.rKm, p.N)) - (p.ang - p.Om);
      const e = Math.min(0.99, p.e);
      const E = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu / 2), Math.sqrt(1 + e) * Math.cos(nu / 2));
      const L = p.ang + E - e * Math.sin(E);
      if (prev != null) { while (L + off - prev > Math.PI) off -= 2 * Math.PI; while (L + off - prev < -Math.PI) off += 2 * Math.PI; }
      prev = L + off; ts.push(s.t); ls.push(prev);
    }
    const n = ts.length, mt = ts.reduce((a, b) => a + b, 0) / n, ml = ls.reduce((a, b) => a + b, 0) / n;
    let num = 0, den = 0;
    for (let k = 0; k < n; k++) { num += (ts[k] - mt) * (ls[k] - ml); den += (ts[k] - mt) ** 2; }
    ctx.n0 = num / den;
    x[9] = ml - ctx.n0 * mt;
    x.push(0);
  }
  // Fit the dense set alone first (short baseline: rate errors cannot slip a cycle), then everything.
  ctx.samples = B;
  const s1 = levenbergMarquardt(x, ctx, { maxIter: 40 });
  ctx.samples = all;
  const s2 = levenbergMarquardt(s1.x, ctx, { maxIter: 80 });
  return { x: s2.x, ctx, cost: s2.cost, model: buildModel(s2.x, ctx) };
}

/**
 * Step 4: add a drift (locked moons) and sinusoids while they are needed and they help. Each round tries the
 * corrections still available and keeps the one that lowers the worst error most; a sinusoid whose fitted period
 * exceeds three times the span is not a periodic term at all and is refused (a drift does that job honestly).
 * Returns the improved { x, ctx, model, notes }.
 */
function addCorrections(best, B, all, log) {
  let { x, ctx } = best;
  let model = best.model;
  const notes = [];
  const worst = (m) => errorStats(m, all).maxDeg;
  const span = Math.max(...all.map((s) => s.t)) - Math.min(...all.map((s) => s.t));
  let err = worst(model);
  for (let round = 0; round < MAX_TERMS + 1 && err > TARGET_DEG; round++) {
    const tries = [];
    if (ctx.def.locked && !ctx.drift) {
      // rate correction: slope of the along-orbit residual
      const ts = all.map((s) => s.t), ys = alongResiduals(model, all);
      const n = ts.length, mt = ts.reduce((p, q) => p + q, 0) / n, my = ys.reduce((p, q) => p + q, 0) / n;
      let num = 0, den = 0;
      for (let k = 0; k < n; k++) { num += (ts[k] - mt) * (ys[k] - my); den += (ts[k] - mt) ** 2; }
      const k0 = baseCount(ctx.def);
      const ctx2 = { ...ctx, drift: true };
      const r = levenbergMarquardt([...x.slice(0, k0), (num / den) * TS, ...x.slice(k0)], ctx2, { maxIter: 60 });
      const m2 = buildModel(r.x, ctx2);
      tries.push({ x: r.x, ctx: ctx2, model: m2, err: worst(m2), what: `rate correction ${m2.lonDriftDegPerDay.toExponential(3)} deg/day` });
    }
    if (ctx.terms < MAX_TERMS) {
      const tm = strongestTerm(model, B, all);
      if (tm.amp > 0.05 * DEG) {
        // y = c cos(wt) + s sin(wt) = A sin(wt + phase) with A cos(phase) = s, A sin(phase) = c
        const ctx2 = { ...ctx, terms: ctx.terms + 1 };
        const r = levenbergMarquardt([...x, tm.s, tm.c, tm.w * TS], ctx2, { maxIter: 60 });
        const m2 = buildModel(r.x, ctx2);
        const term = m2.lonTerms[m2.lonTerms.length - 1];
        const periodDays = 360 / Math.abs(term[1]);
        if (periodDays <= 3 * span) tries.push({ x: r.x, ctx: ctx2, model: m2, err: worst(m2), what: `longitude term ${term[0].toFixed(2)} deg, period ${(periodDays / 365.25).toFixed(2)} yr` });
      }
    }
    tries.sort((p, q) => p.err - q.err);
    const pick = tries[0];
    if (!pick || !(pick.err < 0.93 * err)) break;
    log(`    + ${pick.what}: worst ${err.toFixed(3)} -> ${pick.err.toFixed(3)} deg`);
    notes.push(`${pick.what} (worst error ${err.toFixed(2)} -> ${pick.err.toFixed(2)} deg)`);
    ({ x, ctx, model } = pick);
    err = pick.err;
  }
  return { x, ctx, model, notes };
}

/**
 * Fit one moon.
 * @param {{hid:number, id:string, name:string, center:number, parent:string, locked:boolean, muKm:number,
 *   periodDays:number, coverage:[number, number], orbitPole:number[]}} def
 *   `muKm`: GM of the centre (planet + moon, or the barycentre's total) in km^3/s^2; `coverage`: first and last full
 *   year Horizons has; `orbitPole`: unit normal of the planet's heliocentric orbit (ecliptic J2000).
 * @returns {Promise<{model:Object, fit:Object}>}
 */
export async function fitMoon(def, { refresh = false, log = () => {} } = {}) {
  const y0 = Math.max(1900, def.coverage[0]), y1 = Math.min(2300, def.coverage[1]);
  const spanDays = (y1 - y0) * 365.25;
  const stepA = pickStep(spanDays, 1500, def.periodDays);
  const rowsA = await horizonsVectors(def.hid, def.center, `${y0}-01-01`, `${y1}-01-01`, `${stepA}m`, { refresh });
  const rowsB = await horizonsVectors(def.hid, def.center, DENSE[0], DENSE[1], DENSE[2], { refresh });
  const A = toSamples(rowsA, def, 1.4), B = toSamples(rowsB, def, 1);
  const all = [...A, ...B];
  const meanNormal = unit(all.reduce((acc, s) => add(acc, osculating(s, def.muKm).normal), [0, 0, 0]));
  const candidates = [['mean orbit normal', meanNormal], ["planet's orbit pole", def.orbitPole]];
  const spin = poleDirection(def.parent, J2000_JD);
  if (spin) candidates.unshift(["planet's spin pole", spin]);
  let best = null;
  for (const [label, pole] of candidates) {
    const res = fitFromPole(def, pole, B, all);
    const st = errorStats(res.model, all);
    log(`    ${label.padEnd(20)} rms ${st.rmsDeg.toFixed(4)} deg, worst ${st.maxDeg.toFixed(3)} deg`);
    if (!best || res.cost < best.cost) best = { ...res, label };
  }
  const improved = addCorrections(best, B, all, log);
  const model = tidy(improved.model, def);
  const sA = errorStats({ ...model, id: def.id }, A), sB = errorStats({ ...model, id: def.id }, B), sAll = errorStats({ ...model, id: def.id }, all);
  return {
    model,
    fit: {
      spanYears: [y0, y1], samples: all.length, referencePlane: best.label,
      rmsDeg: +sAll.rmsDeg.toFixed(4), maxDeg: +Math.max(sA.maxDeg, sB.maxDeg).toFixed(4),
      rmsDegLongSpan: +sA.rmsDeg.toFixed(4), rmsDegDense: +sB.rmsDeg.toFixed(4), rmsRadial: +sAll.rmsRadial.toExponential(2),
      corrections: improved.notes,
    },
  };
}

/** Round and normalise a fitted model for storage. */
function tidy(m, def) {
  const r = (x, d) => Number(x.toFixed(d));
  const out = {
    locked: def.locked, epochJd: J2000_JD, aKm: r(m.aKm, 3), e: r(m.e, 8),
    pole: m.pole.map((x) => r(x, 10)), iDeg: r(m.iDeg, 6), node0Deg: r(mod360(m.node0Deg), 5), nodeRateDegPerDay: r(m.nodeRateDegPerDay, 10),
    peri0Deg: r(mod360(m.peri0Deg), 5), periRateDegPerDay: r(m.periRateDegPerDay, 10),
  };
  if (def.locked) {
    out.lonOffsetDeg = r(wrap180(m.lonOffsetDeg), 5);
    if (m.lonDriftDegPerDay) out.lonDriftDegPerDay = r(m.lonDriftDegPerDay, 12);
    if (def.dropPmTerms?.length) out.dropIauPmTerms = def.dropPmTerms;
  } else { out.lon0Deg = r(mod360(m.lon0Deg), 6); out.lonRateDegPerDay = r(m.lonRateDegPerDay, 10); }
  if (m.lonTerms?.length) out.lonTerms = m.lonTerms.map(([amp, rate, phase]) => [r(amp, 5), r(rate, 10), r(mod360(phase), 4)]);
  return out;
}

/** Horizons positions at the ten test dates: [{ jdTdb, rKm }]. */
export async function referencePositions(def, { refresh = false } = {}) {
  const rows = await horizonsVectorsAt(def.hid, def.center, TEST_DATES, { refresh });
  return rows.map((s) => ({ jdTdb: s.jd, rKm: s.r.map((x) => Number(x.toFixed(3))) }));
}
