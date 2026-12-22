// THE ONE CONVENTION of every body map in the full edition, and the pure helpers that bring a source to it.
//
//   Equirectangular (plate carree), whole globe, 2:1.  North up.
//   Longitude 0 at the CENTRE of the image.  EAST to the RIGHT.
//   Longitudes are planetocentric and east-positive, in the IAU frame the app's rotation data uses (NAIF pck00011).
//
//       x = (lonEast in [-180, 180) + 180) / 360 * width          y = (90 - lat) / 180 * height
//
// The sky map uses the same layout with right ascension for longitude and declination for latitude: RA 0 at the
// centre, RA increasing to the RIGHT (the mirror image of the usual "seen from inside" star chart).
//
// Everything here is pure (no files, no sharp), so tests/numeric/maps.test.mjs can test it.

/** Level names and sizes, smallest first. */
export const LEVELS = [
  { tag: '2k', w: 2048, h: 1024 },
  { tag: '4k', w: 4096, h: 2048 },
  { tag: '8k', w: 8192, h: 4096 },
];

/** Body ids the app knows maps for (the app's catalog ids, plus `sky`). */
export const BODY_IDS = ['sun', 'mercury', 'venus', 'earth', 'moon', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'io', 'europa',
  'ganymede', 'callisto', 'mimas', 'enceladus', 'tethys', 'dione', 'rhea', 'iapetus', 'triton', 'pluto', 'charon', 'ceres', 'vesta', 'sky'];
/** Layers the app reads, and the image format each is packed in. */
export const LAYER_FORMAT = { color: 'jpeg', night: 'jpeg', clouds: 'jpeg', spec: 'jpeg', height: 'jpeg', radar: 'jpeg', milkyway: 'jpeg', rings: 'png' };

/** key = <body id>-<layer>-<2k|4k|8k> */
export function mapKey(body, layer, tag) {
  if (!BODY_IDS.includes(body)) throw new Error(`unknown body id "${body}"`);
  if (!(layer in LAYER_FORMAT)) throw new Error(`unknown layer "${layer}"`);
  if (!LEVELS.some((l) => l.tag === tag)) throw new Error(`unknown level "${tag}"`);
  return `${body}-${layer}-${tag}`;
}
export function parseMapKey(key) {
  const m = /^([a-z]+)-([a-z]+)-(2k|4k|8k)$/.exec(key);
  if (!m) return null;
  return { body: m[1], layer: m[2], tag: m[3] };
}

/** Wrap a longitude into [-180, 180). */
export const wrapLon = (lon) => ((((lon + 180) % 360) + 360) % 360) - 180;

/** Pixel (fractional, pixel centres at +0.5) of an east longitude and latitude in a convention map of w x h. */
export function lonLatToPixel(lonEast, lat, w, h) {
  return { x: ((wrapLon(lonEast) + 180) / 360) * w, y: ((90 - lat) / 180) * h };
}
/** East longitude and latitude of the centre of pixel (px, py). */
export function pixelToLonLat(px, py, w, h) {
  return { lon: ((px + 0.5) / w) * 360 - 180, lat: 90 - ((py + 0.5) / h) * 180 };
}

/**
 * How many pixels a source must be rolled to the RIGHT so that longitude 0 lands at the centre.
 * @param {number} lonLeft east longitude of the source's LEFT edge, after any mirroring (e.g. 0 for a 0..360 map,
 *   -180 for a map that is already centred on 0)
 * @param {number} w width in pixels
 */
export function rollForLonLeft(lonLeft, w) {
  // a pixel at source column c holds longitude lonLeft + c * 360 / w; it must move to column (lon + 180) / 360 * w
  const shift = ((wrapLon(lonLeft) + 180) / 360) * w;
  return ((Math.round(shift) % w) + w) % w;
}

/** Roll an interleaved raster horizontally by `shift` pixels to the right (wrapping). Returns a new buffer. */
export function rollColumns(buf, w, h, ch, shift) {
  const s = ((shift % w) + w) % w;
  if (s === 0) return buf;
  const out = new (buf.constructor)(buf.length);
  const rowLen = w * ch, cut = (w - s) * ch;
  for (let y = 0; y < h; y++) {
    const o = y * rowLen;
    // source columns [0, w - s) go to [s, w); source columns [w - s, w) go to [0, s)
    out.set(buf.subarray(o, o + cut), o + s * ch);
    out.set(buf.subarray(o + cut, o + rowLen), o);
  }
  return out;
}

/** Mirror an interleaved raster left-right (turns a west-positive map into an east-positive one). New buffer. */
export function mirrorColumns(buf, w, h, ch) {
  const out = new (buf.constructor)(buf.length);
  for (let y = 0; y < h; y++) {
    const o = y * w * ch;
    for (let x = 0; x < w; x++) {
      const a = o + x * ch, b = o + (w - 1 - x) * ch;
      for (let c = 0; c < ch; c++) out[b + c] = buf[a + c];
    }
  }
  return out;
}

/** Flip an interleaved raster top-bottom. New buffer. */
export function flipRows(buf, w, h, ch) {
  const out = new (buf.constructor)(buf.length);
  const rowLen = w * ch;
  for (let y = 0; y < h; y++) out.set(buf.subarray(y * rowLen, (y + 1) * rowLen), (h - 1 - y) * rowLen);
  return out;
}

/**
 * Bring a source raster to the convention.
 * @param {{lonLeft:number, westPositive?:boolean, southUp?:boolean}} geo how the SOURCE is laid out:
 *   lonLeft = the longitude written at its left edge, in the source's own system; westPositive = its longitudes
 *   increase to the right while counting WEST (a mirror image of the surface as seen from outside).
 */
export function toConvention(buf, w, h, ch, geo) {
  let out = buf, lonLeft = geo.lonLeft;
  if (geo.southUp) out = flipRows(out, w, h, ch);
  if (geo.westPositive) {
    // west longitude L at the left edge growing rightwards: mirrored, the left edge holds west longitude
    // L + 360 (the old right edge) = east longitude -(L + 360), growing eastwards
    out = mirrorColumns(out, w, h, ch);
    lonLeft = -(lonLeft + 360);
  }
  return rollColumns(out, w, h, ch, rollForLonLeft(lonLeft, w));
}

/** Which levels a source of this width can honestly fill (no level may be wider than its source, within 2%). */
export function honestLevels(sourceWidth, maxTag = '8k') {
  const out = [];
  for (const l of LEVELS) {
    if (l.w <= sourceWidth * 1.02) out.push(l);
    if (l.tag === maxTag) break;
  }
  return out.length ? out : [LEVELS[0]];
}

/**
 * The manifest record of one layer, in the shape src/scene/scenic/maps.js reads.
 * @param {Array<{key:string,w:number,h:number,bytes:number}>} levels any order
 * @param {{credit:string, illustrative:boolean, note?:string}} meta plus any extra fields
 */
export function layerRecord(levels, meta) {
  const { credit, illustrative, note, ...extra } = meta;
  if (typeof credit !== 'string' || !credit) throw new Error('a layer needs a credit line');
  if (typeof illustrative !== 'boolean') throw new Error('a layer must say whether it is illustrative');
  const sorted = [...levels].sort((a, b) => a.w - b.w).map(({ key, w, h, bytes }) => ({ key, w, h, bytes }));
  return { levels: sorted, illustrative, credit, ...(note ? { note } : {}), ...extra };
}

/** Problems of a manifest (empty array = well formed). Used by pack.mjs and the tests. */
export function validateManifest(manifest) {
  const bad = [];
  if (manifest?.version !== 1) bad.push('version must be 1');
  if (!manifest?.maps || typeof manifest.maps !== 'object') return [...bad, 'maps missing'];
  for (const [body, layers] of Object.entries(manifest.maps)) {
    if (!BODY_IDS.includes(body)) bad.push(`unknown body ${body}`);
    for (const [layer, rec] of Object.entries(layers)) {
      const where = `${body}.${layer}`;
      if (!(layer in LAYER_FORMAT)) bad.push(`${where}: unknown layer`);
      if (!Array.isArray(rec.levels) || rec.levels.length === 0) { bad.push(`${where}: no levels`); continue; }
      if (typeof rec.credit !== 'string' || !rec.credit) bad.push(`${where}: no credit`);
      if (typeof rec.illustrative !== 'boolean') bad.push(`${where}: illustrative must be true or false`);
      if (rec.illustrative && !rec.note) bad.push(`${where}: an illustrative layer needs a note saying what is not real`);
      let prev = 0;
      for (const lv of rec.levels) {
        const k = parseMapKey(lv.key ?? '');
        if (!k || k.body !== body || k.layer !== layer) bad.push(`${where}: bad key ${lv.key}`);
        if (!(lv.w > prev)) bad.push(`${where}: levels must be sorted smallest first`);
        if (!(lv.bytes > 0)) bad.push(`${where}: ${lv.key} has no size`);
        if (layer !== 'rings' && lv.w !== lv.h * 2) bad.push(`${where}: ${lv.key} is not 2:1`);
        prev = lv.w;
      }
      if (layer === 'height' && !(Number.isFinite(rec.heightMinKm) && Number.isFinite(rec.heightMaxKm) && rec.heightMaxKm > rec.heightMinKm)) bad.push(`${where}: heightMinKm / heightMaxKm missing`);
      if (layer === 'rings' && !(rec.innerKm > 0 && rec.outerKm > rec.innerKm)) bad.push(`${where}: innerKm / outerKm missing`);
    }
  }
  return bad;
}
