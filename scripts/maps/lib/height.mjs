// Elevation grids -> 8-bit height maps (brief task 1.2: "height (8-bit greyscale JPEG of elevation)").
// Pure functions on Float32 grids, rows from the top (north), in the map convention after rolling.

/** Roll a one-channel grid horizontally by `shift` columns to the right. */
export function rollGrid(grid, w, h, shift) {
  const s = ((shift % w) + w) % w;
  if (!s) return grid;
  const out = new Float32Array(grid.length);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    out.set(grid.subarray(o, o + w - s), o + s);
    out.set(grid.subarray(o + w - s, o + w), o);
  }
  return out;
}

/**
 * Area-average resample of a one-channel grid to w2 x h2 (for shrinking; wraps in longitude).
 * Each output pixel is the mean of the input area it covers, so peaks are not skipped.
 */
export function resampleGrid(grid, w, h, w2, h2) {
  if (w === w2 && h === h2) return grid;
  const tmp = new Float32Array(w2 * h);
  const sx = w / w2;
  for (let x2 = 0; x2 < w2; x2++) {
    const a = x2 * sx, b = (x2 + 1) * sx;
    const i0 = Math.floor(a), i1 = Math.min(w - 1, Math.ceil(b) - 1);
    for (let y = 0; y < h; y++) {
      let s = 0, ws = 0;
      for (let i = i0; i <= i1; i++) {
        const wt = Math.min(b, i + 1) - Math.max(a, i);
        if (wt <= 0) continue;
        s += wt * grid[y * w + i]; ws += wt;
      }
      tmp[y * w2 + x2] = s / ws;
    }
  }
  const out = new Float32Array(w2 * h2);
  const sy = h / h2;
  for (let y2 = 0; y2 < h2; y2++) {
    const a = y2 * sy, b = (y2 + 1) * sy;
    const j0 = Math.floor(a), j1 = Math.min(h - 1, Math.ceil(b) - 1);
    for (let x = 0; x < w2; x++) {
      let s = 0, ws = 0;
      for (let j = j0; j <= j1; j++) {
        const wt = Math.min(b, j + 1) - Math.max(a, j);
        if (wt <= 0) continue;
        s += wt * tmp[j * w2 + x]; ws += wt;
      }
      out[y2 * w2 + x] = s / ws;
    }
  }
  return out;
}

/** Smallest and largest value of a grid. */
export function gridRange(grid) {
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < grid.length; i++) { const v = grid[i]; if (v < min) min = v; if (v > max) max = v; }
  return { min, max };
}

/**
 * Quantise elevations (km) to 8 bits: 0 = minKm, 255 = maxKm.
 * The app turns a stored value v back into kilometres with  minKm + v / 255 * (maxKm - minKm).
 */
export function gridToBytes(grid, minKm, maxKm) {
  const out = new Uint8Array(grid.length);
  const k = 255 / (maxKm - minKm);
  for (let i = 0; i < grid.length; i++) { const v = Math.round((grid[i] - minKm) * k); out[i] = v < 0 ? 0 : v > 255 ? 255 : v; }
  return out;
}

/** Round a range outward to a step (km), so the manifest carries tidy numbers that still contain every value. */
export function tidyRange(min, max, step = 0.1) {
  return { minKm: Math.floor(min / step) * step, maxKm: Math.ceil(max / step) * step };
}
