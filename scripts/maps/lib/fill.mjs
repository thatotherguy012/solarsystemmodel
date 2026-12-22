// Gaps: parts of a world no spacecraft imaged arrive as solid black in the mosaics. A black cap on a lit globe
// reads as a hole, so the gap is filled with a SMOOTH, FEATURELESS continuation of the terrain around it, and the
// layer's note says how much of the map that is. Nothing is invented: no craters, no texture. (Ground rule 2.)
//
// Pure functions on rasters { data: Uint8Array, w, h, ch }.

/**
 * Find the gaps of a map: large connected areas of no-data black.
 * Works on a coarse grid (cell x cell pixels): a cell is "gap" when nearly all its pixels are black, and isolated
 * dark cells (crater shadows, the night side of a relief shading) are removed by requiring a minimum area.
 * @param {{data:Uint8Array,w:number,h:number,ch:number}} img map in the convention
 * @param {{black?:number, cell?:number, minAreaDeg2?:number, grow?:number, settleDeg?:number}} [o]
 *   black: a pixel is no-data when all channels are <= this (default 2)
 *   minAreaDeg2: smallest gap kept, in square degrees on the map (default 60)
 *   grow: cells to widen each gap by, to swallow the ragged dark fringe of a mosaic edge (default 1)
 * @returns {{mask:Uint8Array, gw:number, gh:number, cell:number, fraction:number}} mask[gy*gw+gx] = 1 for gap;
 *   fraction = share of the sphere's area that is gap
 */
export function findGaps(img, o = {}) {
  const black = o.black ?? 2, cell = o.cell ?? Math.max(1, Math.round(img.w / 1024));
  const gw = Math.ceil(img.w / cell), gh = Math.ceil(img.h / cell);
  const dark = new Uint8Array(gw * gh);
  const { data, w, h, ch } = img;
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      let n = 0, nb = 0;
      for (let y = gy * cell; y < Math.min(h, (gy + 1) * cell); y++) {
        for (let x = gx * cell; x < Math.min(w, (gx + 1) * cell); x++) {
          const k = (y * w + x) * ch;
          let isBlack = true;
          for (let c = 0; c < Math.min(ch, 3); c++) if (data[k + c] > black) { isBlack = false; break; }
          n++; if (isBlack) nb++;
        }
      }
      dark[gy * gw + gx] = nb >= 0.95 * n ? 1 : 0;
    }
  }
  // connected components (4-neighbours, wrapping in longitude); keep the large ones
  const label = new Int32Array(gw * gh).fill(-1);
  const keep = new Uint8Array(gw * gh);
  const degPerCell = 360 / gw;
  const minArea = o.minAreaDeg2 ?? 60;
  const stack = [];
  let comp = 0;
  for (let start = 0; start < dark.length; start++) {
    if (!dark[start] || label[start] >= 0) continue;
    const members = [];
    let area = 0;
    stack.push(start); label[start] = comp;
    while (stack.length) {
      const i = stack.pop();
      members.push(i);
      const y = Math.floor(i / gw), x = i - y * gw;
      area += degPerCell * degPerCell; // area on the MAP (a polar gap is long on the map and small on the globe: still a gap)
      const nb = [[(x + 1) % gw, y], [(x + gw - 1) % gw, y], [x, y + 1], [x, y - 1]];
      for (const [nx, ny] of nb) {
        if (ny < 0 || ny >= gh) continue;
        const j = ny * gw + nx;
        if (dark[j] && label[j] < 0) { label[j] = comp; stack.push(j); }
      }
    }
    if (area >= minArea) for (const i of members) keep[i] = 1;
    comp++;
  }
  // widen
  let mask = keep;
  for (let g = 0; g < (o.grow ?? 1); g++) {
    const next = new Uint8Array(mask);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      if (mask[y * gw + x]) continue;
      if (mask[y * gw + ((x + 1) % gw)] || mask[y * gw + ((x + gw - 1) % gw)] || (y > 0 && mask[(y - 1) * gw + x]) || (y < gh - 1 && mask[(y + 1) * gw + x])) next[y * gw + x] = 1;
    }
    mask = next;
  }
  let gapArea = 0, total = 0;
  for (let y = 0; y < gh; y++) {
    const wt = Math.cos(((90 - ((y + 0.5) / gh) * 180) * Math.PI) / 180);
    for (let x = 0; x < gw; x++) { total += wt; if (mask[y * gw + x]) gapArea += wt; }
  }
  return { mask, gw, gh, cell, fraction: gapArea / total };
}

/**
 * Smooth "push-pull" fill of a coarse grid: every gap cell gets a blend of the valid cells around it, nearer ones
 * counting more; far inside a large gap the colour tends to the average of its surroundings.
 * @param {Float32Array} values gw*gh*ch
 * @param {Uint8Array} gap gw*gh (1 = fill me)
 * @returns {Float32Array} values with the gaps filled
 */
export function pushPull(values, gap, gw, gh, ch) {
  // level 0
  let lv = { w: gw, h: gh, c: new Float32Array(values), a: new Float32Array(gw * gh) };
  for (let i = 0; i < gw * gh; i++) lv.a[i] = gap[i] ? 0 : 1;
  const levels = [lv];
  while (lv.w > 1 || lv.h > 1) {
    const w2 = Math.max(1, Math.ceil(lv.w / 2)), h2 = Math.max(1, Math.ceil(lv.h / 2));
    const c2 = new Float32Array(w2 * h2 * ch), a2 = new Float32Array(w2 * h2);
    for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) {
      let wsum = 0; const acc = new Float32Array(ch);
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
        const sx = Math.min(lv.w - 1, 2 * x + dx), sy = Math.min(lv.h - 1, 2 * y + dy);
        const a = lv.a[sy * lv.w + sx];
        if (a <= 0) continue;
        wsum += a;
        for (let k = 0; k < ch; k++) acc[k] += a * lv.c[(sy * lv.w + sx) * ch + k];
      }
      if (wsum > 0) for (let k = 0; k < ch; k++) c2[(y * w2 + x) * ch + k] = acc[k] / wsum;
      a2[y * w2 + x] = Math.min(1, wsum);
    }
    lv = { w: w2, h: h2, c: c2, a: a2 };
    levels.push(lv);
  }
  // push: fill each finer level from the coarser one (bilinear, wrapping in longitude)
  for (let l = levels.length - 2; l >= 0; l--) {
    const fine = levels[l], coarse = levels[l + 1];
    for (let y = 0; y < fine.h; y++) for (let x = 0; x < fine.w; x++) {
      const i = y * fine.w + x;
      const a = fine.a[i];
      if (a >= 1) continue;
      const fx = (x + 0.5) / 2 - 0.5, fy = (y + 0.5) / 2 - 0.5;
      const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
      for (let k = 0; k < ch; k++) {
        let v = 0, ws = 0;
        for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
          const cx = (((x0 + dx) % coarse.w) + coarse.w) % coarse.w, cy = Math.min(coarse.h - 1, Math.max(0, y0 + dy));
          const wt = (dx ? tx : 1 - tx) * (dy ? ty : 1 - ty);
          v += wt * coarse.c[(cy * coarse.w + cx) * ch + k]; ws += wt;
        }
        v /= ws || 1;
        fine.c[i * ch + k] = a * fine.c[i * ch + k] + (1 - a) * v;
      }
      fine.a[i] = 1;
    }
  }
  return levels[0].c;
}

/**
 * Fill the gaps of a map in place with a smooth continuation of their surroundings.
 * @returns {{fraction:number}} share of the sphere that was filled (0 when there was nothing to fill)
 */
export function fillGaps(img, o = {}) {
  const gaps = findGaps(img, o);
  if (gaps.fraction <= 0) return { fraction: 0 };
  const { mask, gw, gh, cell } = gaps;
  const { data, w, h, ch } = img;
  const black = o.black ?? 2;
  // coarse means of the valid pixels (cells with no valid pixel at all become gaps for the fill)
  const coarse = new Float32Array(gw * gh * ch);
  const fillMask = new Uint8Array(mask);
  // toFill: cells the coarse fill must compute = the gaps, plus all-black cells outside gaps (deep shadows), which
  // must not feed black into the average (they are not painted over afterwards: only the gaps are)
  const toFill = new Uint8Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    const acc = new Float64Array(ch); let n = 0;
    for (let y = gy * cell; y < Math.min(h, (gy + 1) * cell); y++) for (let x = gx * cell; x < Math.min(w, (gx + 1) * cell); x++) {
      const k = (y * w + x) * ch;
      let isBlack = true;
      for (let c = 0; c < Math.min(ch, 3); c++) if (data[k + c] > black) { isBlack = false; break; }
      if (isBlack) continue;
      for (let c = 0; c < ch; c++) acc[c] += data[k + c];
      n++;
    }
    const i = gy * gw + gx;
    if (mask[i] || n === 0) { toFill[i] = 1; continue; }
    for (let c = 0; c < ch; c++) coarse[i * ch + c] = acc[c] / n;
  }
  const filled = pushPull(coarse, toFill, gw, gh, ch);
  // Deep inside a gap nothing is known, so the fill settles to the body's AVERAGE colour instead of carrying the
  // tone of whatever happens to lie on the gap's edge across a whole hemisphere: within `settle` degrees of
  // real data it follows the surroundings (no visible edge), beyond that it is the plain average.
  const settle = o.settleDeg ?? 15;
  const mean = new Float64Array(ch); let wsum = 0;
  for (let gy = 0; gy < gh; gy++) {
    const wt = Math.cos(((90 - ((gy + 0.5) / gh) * 180) * Math.PI) / 180);
    for (let gx = 0; gx < gw; gx++) { const i = gy * gw + gx; if (toFill[i]) continue; wsum += wt; for (let c = 0; c < ch; c++) mean[c] += wt * coarse[i * ch + c]; }
  }
  if (wsum > 0) {
    for (let c = 0; c < ch; c++) mean[c] /= wsum;
    const dist = distanceToData(mask, gw, gh);
    const degPerCell = 360 / gw;
    for (let i = 0; i < gw * gh; i++) {
      if (!mask[i]) continue;
      const u = Math.min(1, (dist[i] * degPerCell) / settle), t = u * u * (3 - 2 * u);
      for (let c = 0; c < ch; c++) filled[i * ch + c] = (1 - t) * filled[i * ch + c] + t * mean[c];
    }
  }
  // soften the fill itself (push-pull leaves faint blockiness), then composite with a feathered edge
  const soft = blurGrid(filled, gw, gh, ch, 3);
  const alpha = blurGrid(Float32Array.from(fillMask), gw, gh, 1, 2);
  for (let y = 0; y < h; y++) {
    const gyf = (y + 0.5) / cell - 0.5;
    const gy0 = Math.max(0, Math.min(gh - 1, Math.floor(gyf))), gy1 = Math.min(gh - 1, gy0 + 1), ty = Math.min(1, Math.max(0, gyf - gy0));
    for (let x = 0; x < w; x++) {
      const gxf = (x + 0.5) / cell - 0.5;
      const gxa = Math.floor(gxf), tx = gxf - gxa;
      const gx0 = ((gxa % gw) + gw) % gw, gx1 = (gx0 + 1) % gw;
      const i00 = gy0 * gw + gx0, i01 = gy0 * gw + gx1, i10 = gy1 * gw + gx0, i11 = gy1 * gw + gx1;
      const a00 = alpha[i00], a01 = alpha[i01], a10 = alpha[i10], a11 = alpha[i11];
      if (a00 + a01 + a10 + a11 <= 0) continue; // far from any gap
      const w00 = (1 - ty) * (1 - tx), w01 = (1 - ty) * tx, w10 = ty * (1 - tx), w11 = ty * tx;
      const av = w00 * a00 + w01 * a01 + w10 * a10 + w11 * a11;
      // the edge of the feather sits a little inside the data, so no dark fringe survives
      let a = Math.min(1, Math.max(0, (av - 0.25) / 0.5));
      const k = (y * w + x) * ch;
      let isBlack = true;
      for (let c = 0; c < Math.min(ch, 3); c++) if (data[k + c] > black) { isBlack = false; break; }
      if (isBlack && av > 0.02) a = 1; // never leave a no-data pixel next to a gap
      if (a <= 0) continue;
      for (let c = 0; c < ch; c++) {
        const f = w00 * soft[i00 * ch + c] + w01 * soft[i01 * ch + c] + w10 * soft[i10 * ch + c] + w11 * soft[i11 * ch + c];
        data[k + c] = Math.round((1 - a) * data[k + c] + a * f);
      }
    }
  }
  return { fraction: gaps.fraction };
}

/** For every gap cell, how many cells away the nearest data cell is (4-neighbour steps, wrapping in longitude). */
export function distanceToData(mask, gw, gh) {
  const dist = new Int32Array(gw * gh).fill(-1);
  let frontier = [];
  for (let i = 0; i < gw * gh; i++) if (!mask[i]) { dist[i] = 0; frontier.push(i); }
  let d = 0;
  while (frontier.length) {
    d++;
    const next = [];
    for (const i of frontier) {
      const y = Math.floor(i / gw), x = i - y * gw;
      const nb = [y * gw + ((x + 1) % gw), y * gw + ((x + gw - 1) % gw)];
      if (y > 0) nb.push(i - gw);
      if (y < gh - 1) nb.push(i + gw);
      for (const j of nb) if (dist[j] < 0) { dist[j] = d; next.push(j); }
    }
    frontier = next;
  }
  return dist;
}

/** Box blur of a coarse grid, `passes` times (wrapping in longitude). */
export function blurGrid(src, gw, gh, ch, passes = 1) {
  let a = new Float32Array(src), b = new Float32Array(src.length);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) for (let c = 0; c < ch; c++) {
      let s = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy; if (yy < 0 || yy >= gh) continue;
        for (let dx = -1; dx <= 1; dx++) { s += a[(yy * gw + ((x + dx + gw) % gw)) * ch + c]; n++; }
      }
      b[(y * gw + x) * ch + c] = s / n;
    }
    [a, b] = [b, a];
  }
  return a;
}
