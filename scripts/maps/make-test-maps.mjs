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

// bigWidth: the width that counts as "an 8K map" for the three-in-memory limit (the real edition's is 7000)
writeFileSync(join(OUT, 'manifest.json'), JSON.stringify({ version: 1, test: true, bigWidth: 1000, generated: new Date().toISOString(), maps }, null, 1) + '\n');
console.log(`test maps: ${Object.keys(maps).length} bodies -> ${OUT}`);
