// Make a tiny set of SYNTHETIC maps for the automated tests of the full edition.
//
// The real maps are large, downloaded, and never committed, so `npm test` on a fresh clone cannot depend on them.
// These stand in: small generated images in exactly the packed format (maps/<key>.js wrapper scripts and
// maps/manifest.json), with patterns chosen so a test can tell whether a map is mirrored, upside down or turned.
//
//   node scripts/maps/make-test-maps.mjs [--out .test-build/full/maps]
//
// Pattern of every test body map (equirectangular, longitude 0 at the centre, east to the right, north up):
//   - a dark grey ground with a lighter northern hemisphere (so north/south is visible);
//   - the eastern hemisphere (0..180 E) tinted blue, the western tinted yellow (so east/west is visible);
//   - coloured discs at the landmarks listed in LANDMARKS (pure red, green, ... so a pixel test is unambiguous).
import sharp from 'sharp';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const i = process.argv.indexOf('--out');
const OUT = resolve(ROOT, i >= 0 ? process.argv[i + 1] : '.test-build/full/maps');

/** [east longitude, latitude, radius in degrees, [r, g, b]] per body. Mars and the Moon use the brief's landmarks. */
export const LANDMARKS = {
  mars: [[226.2, 18.65, 7, [255, 0, 0]], [69, 8, 7, [0, 255, 0]]],        // Olympus Mons (red), Syrtis Major (green)
  moon: [[349, -43, 7, [255, 0, 0]], [59, 17, 7, [0, 255, 0]]],            // Tycho (red), Mare Crisium (green)
  earth: [[0, 0, 6, [255, 0, 0]], [90, 45, 6, [0, 255, 0]]],
  io: [[51, 13, 7, [255, 0, 0]], [105, -19, 7, [0, 255, 0]]],              // Loki Patera, Pele
  europa: [[0, 0, 6, [255, 0, 255]]],
  ganymede: [[0, 0, 6, [255, 0, 255]]],
  callisto: [[0, 0, 6, [255, 0, 255]]],
};
/** Test level sizes (width). The real edition uses 2048 / 4096 / 8192. */
const LEVELS = [['2k', 256], ['4k', 512], ['8k', 1024]];

/**
 * Markers of the test SKY map (body `sky`, layer `milkyway`): [right ascension, declination, radius in degrees,
 * [r, g, b], what is there]. The map is equirectangular in J2000 EQUATORIAL coordinates, RA 0 at the centre, RA
 * increasing to the right, north up (the body-map convention with longitude = RA, latitude = Dec). The background is
 * black, with a grey band along the galactic plane that is brightest toward the galactic centre. The markers are
 * pure colours and sit where they cannot be confused under a mirror, a flip or a half turn:
 *   red      the galactic centre (in Sagittarius)          green    Vega's position
 *   magenta  Sirius's position                             blue     the north celestial pole (Polaris is 0.7 deg away)
 *   yellow   RA 6 h on the equator                         cyan     RA 0 on the equator (the equinox: the scene's +x)
 * Yellow lies 90 degrees EAST of cyan along the equator, so the pair shows which way RA increases.
 */
export const SKY_MARKS = [
  [266.4, -29.0, 6, [255, 0, 0], 'galactic centre'],
  [279.23, 38.78, 6, [0, 255, 0], 'Vega'],
  [101.29, -16.72, 6, [255, 0, 255], 'Sirius'],
  [0, 90, 6, [0, 0, 255], 'north celestial pole'],
  [90, 0, 6, [255, 255, 0], 'RA 6h, Dec 0'],
  [0, 0, 6, [0, 255, 255], 'RA 0, Dec 0 (equinox)'],
];
/** Equatorial J2000 -> galactic rotation (Hipparcos definition), for the band of the test sky map. */
const EQ_TO_GAL = [
  [-0.0548755604162154, -0.8734370902348850, -0.4838350155487132],
  [0.4941094278755837, -0.4448296299600112, 0.7469822444972189],
  [-0.8676661490190047, -0.1980763734312015, 0.4559837761750669],
];

function skyMap(w, h, marks) {
  const D = Math.PI / 180;
  const unit = (raDeg, decDeg) => [Math.cos(decDeg * D) * Math.cos(raDeg * D), Math.cos(decDeg * D) * Math.sin(raDeg * D), Math.sin(decDeg * D)];
  const markDirs = marks.map(([ra, dec, rad, rgb]) => ({ d: unit(ra, dec), cos: Math.cos(rad * D), rgb }));
  const buf = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    const dec = 90 - ((y + 0.5) / h) * 180;
    for (let x = 0; x < w; x++) {
      const ra = ((x + 0.5) / w) * 360 - 180; // -180..180: RA 0 at the centre, RA increasing to the right
      const e = unit(ra, dec);
      const g = EQ_TO_GAL.map((r) => r[0] * e[0] + r[1] * e[1] + r[2] * e[2]);
      const b = Math.asin(Math.max(-1, Math.min(1, g[2]))) / D;
      const toward = 0.5 + 0.5 * g[0] / Math.max(1e-9, Math.hypot(g[0], g[1])); // 1 toward the galactic centre
      const v = Math.round(150 * Math.exp(-((b / 7) ** 2)) * (0.4 + 0.6 * toward));
      let c = [v, v, v];
      for (const m of markDirs) if (e[0] * m.d[0] + e[1] * m.d[1] + e[2] * m.d[2] >= m.cos) c = m.rgb;
      const k = (y * w + x) * 3;
      buf[k] = c[0]; buf[k + 1] = c[1]; buf[k + 2] = c[2];
    }
  }
  return buf;
}

function bodyMap(w, h, marks) {
  const buf = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    const lat = 90 - ((y + 0.5) / h) * 180;
    for (let x = 0; x < w; x++) {
      const lon = ((x + 0.5) / w) * 360 - 180; // -180..180, 0 at the centre, east to the right
      const base = lat >= 0 ? 110 : 60;
      let c = lon >= 0 ? [base * 0.6, base * 0.7, base * 1.2] : [base * 1.2, base * 1.1, base * 0.5];
      for (const [mlon, mlat, rad, rgb] of marks) {
        let dl = ((lon - mlon + 540) % 360) - 180;
        dl *= Math.cos((mlat * Math.PI) / 180);
        if (Math.hypot(dl, lat - mlat) <= rad) c = rgb;
      }
      const k = (y * w + x) * 3;
      buf[k] = Math.min(255, c[0]); buf[k + 1] = Math.min(255, c[1]); buf[k + 2] = Math.min(255, c[2]);
    }
  }
  return buf;
}

async function writeMap(key, raw, w, h, channels, format) {
  const img = sharp(raw, { raw: { width: w, height: h, channels } });
  const data = format === 'png' ? await img.png().toBuffer() : await img.jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toBuffer();
  const js = `__ssmMap(${JSON.stringify(key)}, "data:image/${format === 'png' ? 'png' : 'jpeg'};base64,${data.toString('base64')}");\n`;
  writeFileSync(join(OUT, `${key}.js`), js);
  return { key, w, h, bytes: Buffer.byteLength(js) };
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const maps = {};
for (const [body, marks] of Object.entries(LANDMARKS)) {
  const levels = [];
  for (const [tag, w] of LEVELS) levels.push(await writeMap(`${body}-color-${tag}`, bodyMap(w, w / 2, marks), w, w / 2, 3, 'jpeg'));
  maps[body] = { color: { levels, illustrative: true, credit: 'Synthetic test pattern (scripts/maps/make-test-maps.mjs)' } };
}
// a listed map whose file does not exist: the body must fall back to its light-edition look, with no error
maps.venus = { color: { levels: [{ key: 'venus-color-2k', w: 256, h: 128, bytes: 1000 }], illustrative: true, credit: 'Deliberately missing (fallback test)' } };
// the sky: a stand-in for the Milky Way map, in equatorial coordinates, with markers at known places (SKY_MARKS)
{
  const levels = [];
  for (const [tag, w] of LEVELS) levels.push(await writeMap(`sky-milkyway-${tag}`, skyMap(w, w / 2, SKY_MARKS), w, w / 2, 3, 'jpeg'));
  maps.sky = { milkyway: { levels, illustrative: true, frame: 'equatorial J2000', credit: 'Synthetic test pattern (scripts/maps/make-test-maps.mjs)' } };
}

// bigWidth: the width that counts as "an 8K map" for the three-in-memory limit (the real edition's is 7000)
writeFileSync(join(OUT, 'manifest.json'), JSON.stringify({ version: 1, test: true, bigWidth: 1000, generated: new Date().toISOString(), maps }, null, 1) + '\n');
console.log(`test maps: ${Object.keys(maps).length} bodies -> ${OUT}`);
