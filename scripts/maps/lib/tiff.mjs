// Minimal reader for the tags of a TIFF / BigTIFF / GeoTIFF file (no pixel data): enough to learn the size of an
// image and, for a USGS GeoTIFF, which longitude sits at its left edge. The images themselves are read by sharp.
import { openSync, readSync, closeSync, fstatSync } from 'node:fs';

const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8, 17: 8, 18: 8 };
const WANTED = new Set([256, 257, 258, 259, 262, 277, 284, 339, 33550, 33922, 34264, 34735, 34736, 34737, 42112, 42113]);
const NAMES = {
  256: 'width', 257: 'height', 258: 'bitsPerSample', 259: 'compression', 262: 'photometric', 277: 'samplesPerPixel',
  284: 'planarConfig', 339: 'sampleFormat', 33550: 'pixelScale', 33922: 'tiepoint', 34264: 'transformation',
  34735: 'geoKeyDirectory', 34736: 'geoDoubleParams', 34737: 'geoAsciiParams', 42112: 'gdalMetadata', 42113: 'gdalNoData',
};

/**
 * @param {string} file
 * @returns {Object} tags by name (numbers or arrays of numbers, strings for ASCII), plus `bigTiff` and `littleEndian`
 */
export function readTiffTags(file) {
  const fd = openSync(file, 'r');
  try {
    const size = fstatSync(fd).size;
    const read = (pos, len) => { const b = Buffer.alloc(len); readSync(fd, b, 0, len, Number(pos)); return b; };
    const head = read(0, 16);
    const le = head.toString('latin1', 0, 2) === 'II';
    if (!le && head.toString('latin1', 0, 2) !== 'MM') throw new Error('not a TIFF file');
    const u16 = (b, o) => (le ? b.readUInt16LE(o) : b.readUInt16BE(o));
    const u32 = (b, o) => (le ? b.readUInt32LE(o) : b.readUInt32BE(o));
    const u64 = (b, o) => Number(le ? b.readBigUInt64LE(o) : b.readBigUInt64BE(o));
    const magic = u16(head, 2);
    const big = magic === 43;
    if (magic !== 42 && !big) throw new Error('not a TIFF file');
    const ifd = big ? u64(head, 8) : u32(head, 4);
    const count = big ? u64(read(ifd, 8), 0) : u16(read(ifd, 2), 0);
    const entrySize = big ? 20 : 12;
    const entries = read(ifd + (big ? 8 : 2), count * entrySize);
    const out = { bigTiff: big, littleEndian: le, fileBytes: size };
    for (let i = 0; i < count; i++) {
      const o = i * entrySize;
      const tag = u16(entries, o), type = u16(entries, o + 2);
      if (!WANTED.has(tag)) continue;
      const n = big ? u64(entries, o + 4) : u32(entries, o + 4);
      const bytes = n * (TYPE_SIZE[type] ?? 1);
      const inline = big ? 8 : 4;
      const valOff = o + (big ? 12 : 8);
      const data = bytes <= inline ? entries.subarray(valOff, valOff + bytes) : read(big ? u64(entries, valOff) : u32(entries, valOff), Math.min(bytes, 4 * 1024 * 1024));
      let value;
      if (type === 2) value = data.toString('latin1').replace(/\0+$/, '');
      else {
        value = [];
        const m = Math.min(n, Math.floor(data.length / (TYPE_SIZE[type] ?? 1)));
        for (let k = 0; k < m; k++) {
          if (type === 3) value.push(u16(data, k * 2));
          else if (type === 4) value.push(u32(data, k * 4));
          else if (type === 12) value.push(le ? data.readDoubleLE(k * 8) : data.readDoubleBE(k * 8));
          else if (type === 11) value.push(le ? data.readFloatLE(k * 4) : data.readFloatBE(k * 4));
          else if (type === 16) value.push(u64(data, k * 8));
          else if (type === 1) value.push(data[k]);
        }
        if (value.length === 1) value = value[0];
      }
      out[NAMES[tag]] = value;
    }
    return out;
  } finally { closeSync(fd); }
}

/** GeoKey ids used here. */
const KEY = { modelType: 1024, semiMajor: 2057, stdParallel1: 3078, natOriginLong: 3080, falseOriginLong: 3084, centerLong: 3088, natOriginLat: 3081, centerLat: 3089, citation: 1026, geogCitation: 2049, projCitation: 3073 };

/**
 * Where a global equirectangular GeoTIFF sits in longitude.
 * @returns {{lonLeft:number, lonRight:number, latTop:number, latBottom:number, centerLon:number, modelType:string, radiusKm:number|null, citation:string}|null}
 *   null when the file has no usable georeference. Longitudes are as written in the file (the direction, east or
 *   west positive, cannot be read from a GeoTIFF: the landmark check decides that).
 */
export function geoExtent(tags) {
  const dir = tags.geoKeyDirectory, scale = tags.pixelScale, tie = tags.tiepoint;
  if (!Array.isArray(dir) || !Array.isArray(scale) || !Array.isArray(tie)) return null;
  const doubles = [].concat(tags.geoDoubleParams ?? []);
  const ascii = tags.geoAsciiParams ?? '';
  const keys = {};
  for (let i = 4; i + 3 < dir.length; i += 4) {
    const [id, loc, cnt, off] = dir.slice(i, i + 4);
    if (loc === 0) keys[id] = off;
    else if (loc === 34736) keys[id] = doubles[off];
    else if (loc === 34737) keys[id] = ascii.slice(off, off + cnt).replace(/\|$/, '');
  }
  const [i0, j0, , x0, y0] = tie;
  const [sx, sy] = scale;
  const xLeft = x0 - i0 * sx, yTop = y0 + j0 * sy;
  const xRight = xLeft + tags.width * sx, yBottom = yTop - tags.height * sy;
  const citation = [keys[KEY.citation], keys[KEY.geogCitation], keys[KEY.projCitation]].filter(Boolean).join(' / ');
  if (keys[KEY.modelType] === 2) {
    return { lonLeft: xLeft, lonRight: xRight, latTop: yTop, latBottom: yBottom, centerLon: (xLeft + xRight) / 2, modelType: 'geographic', radiusKm: keys[KEY.semiMajor] ? keys[KEY.semiMajor] / 1000 : null, citation };
  }
  const R = keys[KEY.semiMajor];
  if (!R) return null;
  const lon0 = keys[KEY.natOriginLong] ?? keys[KEY.centerLong] ?? keys[KEY.falseOriginLong] ?? 0;
  const phi1 = ((keys[KEY.stdParallel1] ?? 0) * Math.PI) / 180;
  const k = 180 / Math.PI / (R * Math.cos(phi1));
  const kLat = 180 / Math.PI / R;
  return { lonLeft: lon0 + xLeft * k, lonRight: lon0 + xRight * k, latTop: yTop * kLat, latBottom: yBottom * kLat, centerLon: lon0 + ((xLeft + xRight) / 2) * k, modelType: 'projected', radiusKm: R / 1000, citation };
}
