// Small client for the JPL Horizons API (https://ssd.jpl.nasa.gov/api/horizons.api) with an on-disk cache.
// Responses are cached under .cache/horizons/ (git-ignored) so a fit can be repeated without asking JPL again;
// pass { refresh: true } to ignore the cache. Requests are sequential and spaced out.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const HORIZONS_CACHE = resolve(ROOT, '.cache', 'horizons');
const API = 'https://ssd.jpl.nasa.gov/api/horizons.api';
const DELAY_MS = 350;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastRequest = 0;

/** Raw Horizons text for a parameter set (values are quoted for you). */
export async function horizonsText(params, { refresh = false, label = 'q' } = {}) {
  const p = { format: 'text', ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, `'${v}'`])) };
  const qs = Object.entries(p).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  const file = resolve(HORIZONS_CACHE, `${label.replace(/[\\/:*?"<>|]/g, '_')}-${createHash('sha1').update(qs).digest('hex').slice(0, 12)}.txt`);
  if (!refresh && existsSync(file)) return readFile(file, 'utf8');
  let lastErr;
  for (let k = 0; k < 4; k++) {
    const wait = lastRequest + DELAY_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastRequest = Date.now();
    try {
      const res = await fetch(`${API}?${qs}`, { headers: { 'User-Agent': 'solar-system-model (fetch-data script)' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (!text.includes('$$SOE') && params.MAKE_EPHEM !== 'NO') throw new Error(`no ephemeris in the response: ${text.split('\n').filter((l) => l.trim()).slice(-3).join(' / ').slice(0, 200)}`);
      await mkdir(HORIZONS_CACHE, { recursive: true });
      await writeFile(file, text);
      return text;
    } catch (err) {
      lastErr = err;
      if (/No ephemeris for target|out of bounds|prior to|after A\.D/.test(err.message)) break;
      await sleep(1500 * (k + 1));
    }
  }
  throw lastErr;
}

const VECTOR_BASE = { OBJ_DATA: 'NO', MAKE_EPHEM: 'YES', EPHEM_TYPE: 'VECTORS', REF_PLANE: 'ECLIPTIC', REF_SYSTEM: 'ICRF', OUT_UNITS: 'KM-S', VEC_TABLE: '2', VEC_CORR: 'NONE', CSV_FORMAT: 'YES' };

/** Parse a CSV vector table: [{ jd (TDB), r: [km], v: [km/s] }]. */
export function parseVectors(text) {
  const a = text.indexOf('$$SOE'), b = text.indexOf('$$EOE');
  if (a < 0 || b < 0) throw new Error('no $$SOE block');
  const out = [];
  for (const line of text.slice(a + 5, b).split('\n')) {
    const c = line.split(',');
    if (c.length < 8) continue;
    const jd = Number(c[0]);
    const n = c.slice(2, 8).map(Number);
    if (Number.isFinite(jd) && n.every(Number.isFinite)) out.push({ jd, r: n.slice(0, 3), v: n.slice(3, 6) });
  }
  return out;
}

/**
 * State vectors of `id` relative to `center` (Horizons body-centre code), ecliptic J2000, km and km/s, at a regular
 * step. Times are TDB.
 * @param {number|string} id Horizons body id
 * @param {number|string} center e.g. 599 for Jupiter, 9 for the Pluto system barycentre
 * @param {string} start e.g. '1900-01-01'
 * @param {string} stop
 * @param {string} step e.g. '5d', '7013m'
 */
export async function horizonsVectors(id, center, start, stop, step, opts = {}) {
  const text = await horizonsText({ ...VECTOR_BASE, COMMAND: id, CENTER: `500@${center}`, START_TIME: start, STOP_TIME: stop, STEP_SIZE: step }, { ...opts, label: `vec-${id}` });
  return parseVectors(text);
}

/** State vectors at a list of Julian dates (TDB). */
export async function horizonsVectorsAt(id, center, jds, opts = {}) {
  const text = await horizonsText({ ...VECTOR_BASE, COMMAND: id, CENTER: `500@${center}`, TLIST: jds.map((x) => x.toFixed(6)).join(' ') }, { ...opts, label: `vecat-${id}` });
  return parseVectors(text);
}

/** Object-data header (physical constants) of a body. */
export async function horizonsHeader(id, opts = {}) {
  return horizonsText({ COMMAND: id, OBJ_DATA: 'YES', MAKE_EPHEM: 'NO' }, { ...opts, label: `hdr-${id}` });
}
