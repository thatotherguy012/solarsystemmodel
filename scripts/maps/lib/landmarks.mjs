// Orientation checks: is a processed map the right way round? (Brief task 1.2: "the classic mistake is a map that
// is mirrored or turned by 180 degrees".)
//
// A LANDMARK is a measurement on the processed map that has a known sign and rough size on the real world, e.g.
// "the floor of Mare Crisium is darker than the ground around it". Each landmark is measured five times: where it
// should be, and where it would be if the map were mirrored east-west, turned by 180 degrees, both, or upside
// down. A body PASSES when
//   (1) every landmark is found where it should be (measurement >= its threshold), and
//   (2) each wrong orientation loses at least one landmark (measurement < threshold there).
// (2) is what makes the test able to tell a mirrored or turned map from a correct one: a landmark that looks the
// same under a flip proves nothing, and the check says so instead of passing.
//
// Pure functions on a raster { data, w, h, ch } in the map convention (see convention.mjs). No files.
import { wrapLon } from './convention.mjs';

/** The orientations tested. Each maps a true (lon, lat) to where that place would appear in a wrongly made map. */
export const HYPOTHESES = {
  correct: (lon, lat) => [lon, lat],
  mirrored: (lon, lat) => [-lon, lat],
  turned180: (lon, lat) => [lon + 180, lat],
  mirroredAndTurned: (lon, lat) => [180 - lon, lat],
  upsideDown: (lon, lat) => [lon, -lat],
};

const RAD = Math.PI / 180;

/** Per-pixel quantities a landmark can measure. Each takes (r, g, b) 0..255 and returns a number. */
export const METRICS = {
  /** brightness, 0..255 */
  luma: (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b,
  /** red minus blue as a share of brightness (positive = reddish), about -1..1 */
  redness: (r, g, b) => (r - b) / (r + g + b + 1),
  /** blue minus red as a share of brightness (positive = bluish) */
  blueness: (r, g, b) => (b - r) / (r + g + b + 1),
  /** green minus the mean of red and blue, as a share (vegetation on Earth) */
  greenness: (r, g, b) => (g - 0.5 * (r + b)) / (r + g + b + 1),
  /** colourfulness, 0..1 */
  chroma: (r, g, b) => (Math.max(r, g, b) - Math.min(r, g, b)) / (Math.max(r, g, b) + 1),
};

/**
 * Mean, spread and count of a metric over a spherical cap or ring.
 * @param {{data:Uint8Array|Float32Array, w:number, h:number, ch:number}} img map in the convention
 * @param {number} lon east longitude of the centre, degrees
 * @param {number} lat latitude of the centre, degrees
 * @param {number} rOuter angular radius, degrees
 * @param {number} [rInner] inner radius (0 = a full disc)
 * @param {string} [metric] key of METRICS
 * @param {{ignoreBelow?:number}} [opts] pixels whose luma is below this are skipped (no-data gaps)
 */
export function capStats(img, lon, lat, rOuter, rInner = 0, metric = 'luma', opts = {}) {
  const { data, w, h, ch } = img;
  const f = METRICS[metric];
  if (!f) throw new Error(`unknown metric ${metric}`);
  const cosO = Math.cos(rOuter * RAD), cosI = Math.cos(rInner * RAD);
  const sinLat0 = Math.sin(lat * RAD), cosLat0 = Math.cos(lat * RAD);
  const y0 = Math.max(0, Math.floor(((90 - (lat + rOuter)) / 180) * h));
  const y1 = Math.min(h - 1, Math.ceil(((90 - (lat - rOuter)) / 180) * h));
  let n = 0, sum = 0, sum2 = 0, wsum = 0;
  for (let y = y0; y <= y1; y++) {
    const la = 90 - ((y + 0.5) / h) * 180;
    const sinLa = Math.sin(la * RAD), cosLa = Math.cos(la * RAD);
    // longitudes within reach on this row
    let half = 180;
    if (cosLa > 1e-6 && cosLat0 > 1e-6) {
      const c = (cosO - sinLat0 * sinLa) / (cosLat0 * cosLa);
      if (c >= 1) continue;
      if (c > -1) half = Math.acos(c) / RAD;
    }
    const xc = ((wrapLon(lon) + 180) / 360) * w;
    const whole = Math.ceil((half / 360) * w) + 1 >= w / 2;
    const dx = whole ? Math.floor(w / 2) : Math.ceil((half / 360) * w) + 1;
    const last = whole ? w - Math.floor(w / 2) - 1 : dx; // a whole row is visited once, not twice
    for (let i = -dx; i <= last; i++) {
      const x = (((Math.floor(xc) + i) % w) + w) % w;
      const lo = ((x + 0.5) / w) * 360 - 180;
      const cosD = sinLat0 * sinLa + cosLat0 * cosLa * Math.cos((lo - lon) * RAD);
      if (cosD < cosO || (rInner > 0 && cosD > cosI)) continue;
      const k = (y * w + x) * ch;
      const r = data[k], g = ch >= 3 ? data[k + 1] : r, b = ch >= 3 ? data[k + 2] : r;
      if (opts.ignoreBelow != null && METRICS.luma(r, g, b) < opts.ignoreBelow) continue;
      const v = f(r, g, b);
      // weight by the pixel's true area on the sphere
      sum += v * cosLa; sum2 += v * v * cosLa; wsum += cosLa; n++;
    }
  }
  if (!n) return { mean: NaN, sd: NaN, n: 0 };
  const mean = sum / wsum;
  return { mean, sd: Math.sqrt(Math.max(0, sum2 / wsum - mean * mean)), n };
}

/** Brightness (luma) at a longitude and latitude, bilinear, wrapping in longitude. */
export function sampleLuma(img, lon, lat) {
  const { data, w, h, ch } = img;
  const fx = ((wrapLon(lon) + 180) / 360) * w - 0.5, fy = Math.min(h - 1, Math.max(0, ((90 - lat) / 180) * h - 0.5));
  const x0 = Math.floor(fx), y0 = Math.min(h - 2, Math.floor(fy)), tx = fx - x0, ty = fy - y0;
  const at = (x, y) => { const k = (y * w + (((x % w) + w) % w)) * ch; return ch >= 3 ? 0.2126 * data[k] + 0.7152 * data[k + 1] + 0.0722 * data[k + 2] : data[k]; };
  return (1 - ty) * ((1 - tx) * at(x0, y0) + tx * at(x0 + 1, y0)) + ty * ((1 - tx) * at(x0, y0 + 1) + tx * at(x0 + 1, y0 + 1));
}

/** The point at angular distance `dist` (degrees) from (lon, lat) along compass bearing `bearing` (degrees). */
export function destination(lon, lat, dist, bearing) {
  const d = dist * RAD, b = bearing * RAD, la = lat * RAD;
  const sinLat = Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b);
  const la2 = Math.asin(Math.max(-1, Math.min(1, sinLat)));
  const lo2 = lon * RAD + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * sinLat);
  return [lo2 / RAD, la2 / RAD];
}

/**
 * How strongly a circle of angular radius r around (lon, lat) is marked by a brightness step: the signature of a
 * crater or basin RIM, whichever way the Sun stood when it was photographed (one wall lit, the other shadowed).
 * Value = mean |brightness just outside - just inside| around the circle, minus the same for circles well inside
 * and well outside it. Near zero on random terrain; clearly positive on a real rim of that size at that place.
 */
export function rimStrength(img, lon, lat, r, o = {}) {
  const N = o.samples ?? 240, width = (o.width ?? 0.1) * r;
  const stepAt = (radius) => {
    let s = 0;
    for (let i = 0; i < N; i++) {
      const b = (i * 360) / N;
      const [lo1, la1] = destination(lon, lat, radius + width, b), [lo0, la0] = destination(lon, lat, Math.max(0, radius - width), b);
      s += Math.abs(sampleLuma(img, lo1, la1) - sampleLuma(img, lo0, la0));
    }
    return s / N;
  };
  const ref = (o.reference ?? [0.5, 0.65, 1.4, 1.6]).map((f) => stepAt(f * r));
  return stepAt(r) - ref.reduce((a, b) => a + b, 0) / ref.length;
}

/**
 * One landmark measurement under one orientation.
 *
 * Landmark shapes:
 *   { name, kind: 'rim', lon, lat, r, min }
 *        a crater or basin rim of angular radius r (degrees): see rimStrength()
 *   { name, lon, lat, r, expect: 'brighter'|'darker'|'more'|'less', metric?, outer?, min }
 *        a spot: mean of the metric inside radius r minus the mean in the ring r..outer*r (default outer 2.5);
 *        'darker'/'less' flips the sign, so a pass is always "value >= min"
 *   { name, a: {lon, lat, r}, b: {lon, lat, r}, expect: 'a>b', metric?, min }
 *        two regions: mean(a) - mean(b)
 *   { name, ..., stat: 'sd' }   compare the spread (texture) instead of the mean
 * @returns {number} the signed measurement (NaN when a region has no data)
 */
export function measure(img, lm, hypothesis = 'correct') {
  const T = HYPOTHESES[hypothesis];
  const metric = lm.metric ?? 'luma';
  const stat = lm.stat ?? 'mean';
  const opts = { ignoreBelow: lm.ignoreBelow };
  if (lm.a && lm.b) {
    const [alon, alat] = T(lm.a.lon, lm.a.lat), [blon, blat] = T(lm.b.lon, lm.b.lat);
    const A = capStats(img, alon, alat, lm.a.r, 0, metric, opts), B = capStats(img, blon, blat, lm.b.r, 0, metric, opts);
    return A[stat] - B[stat];
  }
  const [lon, lat] = T(lm.lon, lm.lat);
  if (lm.kind === 'rim') return rimStrength(img, lon, lat, lm.r, { width: lm.width, reference: lm.reference });
  const inner = capStats(img, lon, lat, lm.r, 0, metric, opts);
  const ring = capStats(img, lon, lat, lm.r * (lm.outer ?? 2.5), lm.r * (lm.gap ?? 1), metric, opts);
  const v = inner[stat] - ring[stat];
  return lm.expect === 'darker' || lm.expect === 'less' ? -v : v;
}

/**
 * Check one map against its landmarks.
 * @param {string[]} [hypotheses] orientations to test (default: all of HYPOTHESES)
 * @param {{minLandmarks?:number}} [opts] fewest landmarks that count as a check (default 2)
 * @returns {{pass:boolean, reason:string, landmarks:Array, rejected:Object}}
 *   landmarks[i] = { name, min, values: {correct, mirrored, ...}, found: boolean }
 *   rejected[h] = the name of a landmark that orientation h fails (null if it fails none: then the check cannot
 *   tell that orientation from the correct one, and the body does not pass)
 */
export function checkLandmarks(img, landmarks, hypotheses, opts = {}) {
  hypotheses = hypotheses ?? Object.keys(HYPOTHESES);
  const minLandmarks = opts.minLandmarks ?? 2;
  const rows = landmarks.map((lm) => {
    const values = {};
    for (const hyp of hypotheses) values[hyp] = measure(img, lm, hyp);
    return { name: lm.name, gazetteer: lm.gaz ?? null, kind: lm.kind ?? (lm.a ? 'pair' : 'spot'), where: describeWhere(lm), metric: lm.metric ?? 'luma', stat: lm.stat ?? 'mean', expect: lm.expect ?? null, min: lm.min, values, found: values.correct >= lm.min };
  });
  const rejected = {};
  for (const hyp of hypotheses) {
    if (hyp === 'correct') continue;
    // the landmark this orientation fails by the widest margin
    let worst = null;
    for (const r of rows) {
      const v = r.values[hyp];
      if (!(v >= r.min)) { const margin = r.min - (Number.isNaN(v) ? -Infinity : v); if (!worst || margin > worst.margin) worst = { name: r.name, margin }; }
    }
    rejected[hyp] = worst ? worst.name : null;
  }
  const missing = rows.filter((r) => !r.found).map((r) => r.name);
  const ambiguous = Object.entries(rejected).filter(([, v]) => v === null).map(([k]) => k);
  const pass = missing.length === 0 && ambiguous.length === 0 && rows.length >= minLandmarks;
  let reason = 'all landmarks found where they should be; every wrong orientation fails at least one';
  if (rows.length < minLandmarks) reason = `fewer than ${minLandmarks} landmarks`;
  else if (missing.length) reason = `not found where expected: ${missing.join(', ')}`;
  else if (ambiguous.length) reason = `cannot tell the correct map from: ${ambiguous.join(', ')}`;
  return { pass, reason, landmarks: rows, rejected };
}

function describeWhere(lm) {
  const p = (o) => `${Math.abs(o.lat).toFixed(1)}°${o.lat >= 0 ? 'N' : 'S'} ${((o.lon % 360) + 360) % 360 === 0 ? '0.0' : (((o.lon % 360) + 360) % 360).toFixed(1)}°E`;
  return lm.a && lm.b ? `${p(lm.a)} vs ${p(lm.b)}` : `${p(lm)} (r ${lm.r}°)`;
}
