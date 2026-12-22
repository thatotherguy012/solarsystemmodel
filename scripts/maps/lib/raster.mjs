// Reading, resizing and writing rasters for the map pipeline (sharp / libvips underneath).
// A raster here is { data: Uint8Array, w, h, ch } with interleaved channels, rows from the top.
import sharp from 'sharp';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

sharp.cache(false);
// the big mosaics are tens of thousands of pixels wide: one at a time, and do not keep them in memory
sharp.concurrency(Math.max(2, Math.min(8, sharp.concurrency())));

/** Open a (possibly enormous) source image. */
export const openSource = (file, opts = {}) => sharp(file, { limitInputPixels: false, sequentialRead: true, ...opts });

/** Width, height, channels and bit depth of an image file. */
export async function imageInfo(file) {
  const m = await sharp(file, { limitInputPixels: false }).metadata();
  return { width: m.width, height: m.height, channels: m.channels, depth: m.depth, format: m.format, space: m.space, hasAlpha: !!m.hasAlpha };
}

/**
 * Read an image file as an 8-bit raster, resized to exactly width x height (Lanczos).
 * @param {string} file
 * @param {{width?:number, height?:number, channels?:1|3|4, extract?:{left:number,top:number,width:number,height:number}, linearLight?:boolean, kernel?:string}} o
 *   linearLight: average in linear light instead of on the encoded values (matters for sparse bright points such
 *   as city lights, which otherwise dim when shrunk)
 */
export async function readRaster(file, o = {}) {
  let img = openSource(file);
  if (o.extract) img = img.extract(o.extract);
  const ch = o.channels ?? 3;
  if (ch === 1) img = img.greyscale();
  else if (ch === 3) img = img.removeAlpha().toColourspace('srgb');
  else if (ch === 4) img = img.ensureAlpha().toColourspace('srgb');
  if (o.linearLight) img = img.gamma(2.2);
  if (o.width && o.height) img = img.resize(o.width, o.height, { fit: 'fill', kernel: o.kernel ?? 'lanczos3' });
  const { data, info } = await img.raw({ depth: 'uchar' }).toBuffer({ resolveWithObject: true });
  if (info.channels !== ch) {
    if (ch === 1) {
      // asked for grey, got more channels back: they are all equal after greyscale(), keep the first
      const one = new Uint8Array(info.width * info.height);
      for (let i = 0; i < one.length; i++) one[i] = data[i * info.channels];
      return { data: one, w: info.width, h: info.height, ch: 1 };
    }
    // greyscale sources asked for as RGB can come back with one channel: widen by hand
    if (info.channels === 1 && ch === 3) {
      const out = new Uint8Array(info.width * info.height * 3);
      for (let i = 0, k = 0; i < data.length; i++, k += 3) { out[k] = out[k + 1] = out[k + 2] = data[i]; }
      return { data: out, w: info.width, h: info.height, ch: 3 };
    }
    throw new Error(`${file}: asked for ${ch} channels, got ${info.channels}`);
  }
  return { data: new Uint8Array(data.buffer, data.byteOffset, data.length), w: info.width, h: info.height, ch };
}

const fromRaster = (img) => sharp(Buffer.from(img.data.buffer, img.data.byteOffset, img.data.length), { raw: { width: img.w, height: img.h, channels: img.ch }, limitInputPixels: false });

/**
 * Resize a convention raster. With `wrap` (default) the left and right edges are treated as neighbours, so the
 * 180-degree meridian gets no seam.
 */
export async function resizeRaster(img, w2, h2, o = {}) {
  if (img.w === w2 && img.h === h2) return img;
  const wrap = o.wrap ?? true;
  // pad so that the padding is a whole number of target pixels on each side
  const scale = img.w / w2;
  const padT = wrap ? 8 : 0;
  const padS = Math.round(padT * scale);
  // wrap-pad by hand (columns from the far edge), so the channel count stays exactly what it was
  const { ch } = img, wp = img.w + 2 * padS;
  let padded = img.data;
  if (padS > 0) {
    padded = new Uint8Array(wp * img.h * ch);
    const row = img.w * ch, p = padS * ch;
    for (let y = 0; y < img.h; y++) {
      const src = y * row, dst = y * wp * ch;
      padded.set(img.data.subarray(src + row - p, src + row), dst);
      padded.set(img.data.subarray(src, src + row), dst + p);
      padded.set(img.data.subarray(src, src + p), dst + p + row);
    }
  }
  let r = sharp(Buffer.from(padded.buffer, padded.byteOffset, padded.length), { raw: { width: wp, height: img.h, channels: ch }, limitInputPixels: false });
  if (o.linearLight) r = r.gamma(2.2);
  r = r.resize(w2 + 2 * padT, h2, { fit: 'fill', kernel: o.kernel ?? 'lanczos3' });
  if (padT > 0) r = r.extract({ left: padT, top: 0, width: w2, height: h2 });
  if (ch === 1) r = r.toColourspace('b-w');
  const { data, info } = await r.raw().toBuffer({ resolveWithObject: true });
  let out = new Uint8Array(data.buffer, data.byteOffset, data.length);
  if (info.channels !== ch) {
    if (ch !== 1) throw new Error(`resize changed the channel count from ${ch} to ${info.channels}`);
    const one = new Uint8Array(info.width * info.height);
    for (let i = 0; i < one.length; i++) one[i] = out[i * info.channels];
    out = one;
  }
  return { data: out, w: info.width, h: info.height, ch };
}

/** Write a raster as PNG (the lossless working copies under map-sources/work/). */
export async function writePng(file, img, o = {}) {
  mkdirSync(dirname(file), { recursive: true });
  await fromRaster(img).png({ compressionLevel: o.compressionLevel ?? 3, effort: 3 }).toFile(file);
}

/** Read a working copy back. */
export async function readPng(file) {
  const meta = await sharp(file, { limitInputPixels: false }).metadata();
  let s = sharp(file, { limitInputPixels: false });
  if (meta.channels === 1) s = s.toColourspace('b-w'); // a grey working copy stays one channel
  const { data, info } = await s.raw().toBuffer({ resolveWithObject: true });
  let out = new Uint8Array(data.buffer, data.byteOffset, data.length);
  if (meta.channels === 1 && info.channels !== 1) {
    const one = new Uint8Array(info.width * info.height);
    for (let i = 0; i < one.length; i++) one[i] = out[i * info.channels];
    return { data: one, w: info.width, h: info.height, ch: 1 };
  }
  return { data: out, w: info.width, h: info.height, ch: info.channels };
}

/** Encode a raster as JPEG (mozjpeg) and return the bytes. Greyscale rasters become single-channel JPEGs. */
export async function encodeJpeg(img, quality, o = {}) {
  return fromRaster(img).jpeg({ quality, mozjpeg: true, chromaSubsampling: o.chroma ?? (quality >= 90 ? '4:4:4' : '4:2:0') }).toBuffer();
}
/** Encode a raster as PNG and return the bytes. */
export async function encodePng(img) {
  return fromRaster(img).png({ compressionLevel: 9, effort: 8 }).toBuffer();
}

/** Save a small JPEG preview of a raster (for looking at, never shipped). */
export async function writePreview(file, img, width = 1024) {
  mkdirSync(dirname(file), { recursive: true });
  await fromRaster(img).resize(width, null, { kernel: 'lanczos3' }).jpeg({ quality: 85 }).toFile(file);
}

// ---------------------------------------------------------------- per-pixel colour work (pure, on RGB rasters)

const lumaOf = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Keep only `keep` (0..1) of each pixel's colourfulness: 0 = grey, 1 = unchanged. In place. */
export function desaturate(img, keep) {
  const d = img.data;
  for (let k = 0; k < d.length; k += img.ch) {
    const y = lumaOf(d[k], d[k + 1], d[k + 2]);
    d[k] = clamp8(y + (d[k] - y) * keep); d[k + 1] = clamp8(y + (d[k + 1] - y) * keep); d[k + 2] = clamp8(y + (d[k + 2] - y) * keep);
  }
  return img;
}

/** Multiply each channel (a tint or white balance). In place. */
export function tint(img, [mr, mg, mb]) {
  const d = img.data;
  for (let k = 0; k < d.length; k += img.ch) { d[k] = clamp8(d[k] * mr); d[k + 1] = clamp8(d[k + 1] * mg); d[k + 2] = clamp8(d[k + 2] * mb); }
  return img;
}

/** Linear stretch of all channels: `lo` -> 0, `hi` -> 255, then an optional gamma. In place. */
export function levels(img, lo, hi, gamma = 1) {
  const lut = new Uint8Array(256);
  for (let i = 0; i < 256; i++) lut[i] = clamp8(255 * Math.pow(Math.min(1, Math.max(0, (i - lo) / (hi - lo))), 1 / gamma));
  const d = img.data;
  for (let k = 0; k < d.length; k++) d[k] = lut[d[k]];
  return img;
}

/** One-channel raster -> three-channel grey. */
export function greyToRgb(img) {
  if (img.ch === 3) return img;
  const out = new Uint8Array(img.w * img.h * 3);
  for (let i = 0, k = 0; i < img.w * img.h; i++, k += 3) { out[k] = out[k + 1] = out[k + 2] = img.data[i * img.ch]; }
  return { data: out, w: img.w, h: img.h, ch: 3 };
}
/** Three-channel raster -> one-channel brightness. */
export function rgbToGrey(img) {
  if (img.ch === 1) return img;
  const out = new Uint8Array(img.w * img.h);
  for (let i = 0, k = 0; i < out.length; i++, k += img.ch) out[i] = clamp8(lumaOf(img.data[k], img.data[k + 1], img.data[k + 2]));
  return { data: out, w: img.w, h: img.h, ch: 1 };
}

/** Area-weighted mean colour of an RGB or grey raster (cos-latitude weights), 0..255 per channel; skips pure black when asked. */
export function meanColor(img, o = {}) {
  const { data, w, h, ch } = img;
  const sum = [0, 0, 0]; let ws = 0;
  for (let y = 0; y < h; y += 2) {
    const wt = Math.cos(((90 - ((y + 0.5) / h) * 180) * Math.PI) / 180);
    for (let x = 0; x < w; x += 2) {
      const k = (y * w + x) * ch;
      const r = data[k], g = ch >= 3 ? data[k + 1] : r, b = ch >= 3 ? data[k + 2] : r;
      if (o.skipBlack && r + g + b <= (o.blackLevel ?? 6)) continue;
      sum[0] += r * wt; sum[1] += g * wt; sum[2] += b * wt; ws += wt;
    }
  }
  return sum.map((s) => (ws ? s / ws : 0));
}

export function clamp8(v) { return v < 0 ? 0 : v > 255 ? 255 : Math.round(v); }
