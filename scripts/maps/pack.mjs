// `npm run build:full`, first half: pack the prepared maps into the full edition's maps/ folder.
//
//   node scripts/maps/pack.mjs [--out full-edition] [--limit-mb 400] [--file-limit-mb 40] [--only <body>,...]
//
// Reads the working copies made by `npm run maps` (map-sources/work/) and writes, into <out>/maps/:
//   <key>.js        one wrapper script per map level:   __ssmMap("<key>", "data:image/jpeg;base64,....");
//   manifest.json   which maps exist, their sizes, credits and what in them is not real (see the header of
//                   src/scene/scenic/maps.js for the format; build-edition.mjs inlines it into the HTML)
//
// ONLY layers whose orientation check passed are packed. A layer that failed, or was never built, is left out and
// listed; the app then draws that body's light-edition look.
//
// SIZE LIMITS (DESIGN.md section 1): the whole full-edition folder at most 400 MB, no single file over 40 MB.
// If the maps do not fit, this script first lowers the JPEG quality of the 8K levels (to 82, then 76), then drops the
// 8K level of the least important bodies one at a time, and says exactly what it did.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { RECIPES } from './recipes.mjs';
import { readPng, encodeJpeg, encodePng } from './lib/raster.mjs';
import { LAYER_FORMAT, layerRecord, validateManifest, parseMapKey } from './lib/convention.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WORK = join(ROOT, 'map-sources', 'work');
const CACHE = join(ROOT, 'map-sources', 'packed-cache');
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const OUT = resolve(ROOT, opt('out', 'full-edition'));
const MAPS = join(OUT, 'maps');
const MB = 1024 * 1024;
const LIMIT = Number(opt('limit-mb', 400)) * MB;
const FILE_LIMIT = Number(opt('file-limit-mb', 40)) * MB;
/** Room kept for the HTML file (about 1.6 MB today), the manifest and the build's own notes. */
const RESERVE = 6 * MB;
const only = opt('only', null)?.split(',').map((s) => s.trim());

/** Most important first: when space runs out, the 8K level is dropped from the END of this list first. */
export const IMPORTANCE = ['earth', 'moon', 'mars', 'jupiter', 'saturn', 'sky', 'io', 'europa', 'ganymede', 'callisto', 'pluto', 'venus', 'mercury',
  'enceladus', 'iapetus', 'triton', 'charon', 'dione', 'rhea', 'tethys', 'mimas', 'ceres', 'vesta', 'neptune', 'uranus', 'sun'];

/** JPEG quality per level tag; data layers (height) are kept cleaner because relief shading magnifies artefacts. */
const QUALITY = { '2k': 86, '4k': 88, '8k': 88 };
const DATA_QUALITY = { '2k': 94, '4k': 93, '8k': 92 };
/** When the maps do not fit, the 8K levels are re-encoded at these qualities in turn (each pass takes minutes) before any level is dropped. */
const Q8K_LADDER = [82, 76];
const qualityOf = (layer, tag, q8k) => (layer === 'height' ? DATA_QUALITY[tag] : tag === '8k' ? q8k : QUALITY[tag]);

// ------------------------------------------------------------------------------------------------ what can be packed
const layers = [], leftOut = [];
for (const r of RECIPES) {
  const name = `${r.body}.${r.layer}`;
  if (only && !only.includes(r.body)) continue;
  const file = join(WORK, `${r.body}-${r.layer}.json`);
  if (!existsSync(file)) { leftOut.push({ name, why: 'not built (run "npm run maps"); its source may have been unavailable' }); continue; }
  const side = JSON.parse(readFileSync(file, 'utf8'));
  if (!side.check?.pass) { leftOut.push({ name, why: `orientation check failed: ${side.check?.reason ?? 'not checked'}` }); continue; }
  const missing = side.levels.filter((l) => !existsSync(join(WORK, `${l.key}.png`)));
  if (missing.length) { leftOut.push({ name, why: `working copy missing: ${missing.map((l) => l.key).join(', ')}` }); continue; }
  layers.push({ name, side });
}
if (!layers.length) { console.error('No prepared maps found in map-sources/work/. Run "npm run maps" first.'); process.exit(1); }

// ------------------------------------------------------------------------------------------------ encode (cached)
mkdirSync(CACHE, { recursive: true });
const rasterCache = new Map();
async function rasterOf(key) {
  if (rasterCache.has(key)) return rasterCache.get(key);
  const img = await readPng(join(WORK, `${key}.png`));
  rasterCache.clear(); // one at a time: an 8K map is 100 MB in memory
  rasterCache.set(key, img);
  return img;
}
/** The wrapper script of one level at one quality, as a Buffer (from the cache when the working copy is unchanged). */
async function wrapperOf(level, layer, quality) {
  const src = join(WORK, `${level.key}.png`);
  const st = statSync(src);
  const format = LAYER_FORMAT[layer];
  const tag = createHash('sha1').update(`${level.key}|${format}|${quality}|${st.size}|${st.mtimeMs}`).digest('hex').slice(0, 16);
  const cached = join(CACHE, `${level.key}.${format === 'png' ? 'png' : `q${quality}`}.${tag}.js`);
  if (existsSync(cached)) return readFileSync(cached);
  const img = await rasterOf(level.key);
  const bytes = format === 'png' ? await encodePng(img) : await encodeJpeg(img, quality);
  const js = Buffer.from(`__ssmMap(${JSON.stringify(level.key)}, "data:image/${format};base64,${bytes.toString('base64')}");\n`);
  // forget older encodings of the same level at this quality
  for (const f of readdirSync(CACHE)) if (f.startsWith(`${level.key}.${format === 'png' ? 'png' : `q${quality}`}.`)) unlinkSync(join(CACHE, f));
  writeFileSync(cached, js);
  return js;
}

// ------------------------------------------------------------------------------------------------ fit the budget
const budget = LIMIT - RESERVE;
const dropped = new Set(); // body ids whose 8K level is dropped
const steps = [];
let q8k = QUALITY['8k'];
let plan = null;
async function makePlan() {
  const items = [];
  for (const { name, side } of layers) {
    for (const lv of side.levels) {
      if (lv.tag === '8k' && dropped.has(side.body)) continue;
      const q = qualityOf(side.layer, lv.tag, q8k);
      const js = await wrapperOf(lv, side.layer, q);
      items.push({ name, body: side.body, layer: side.layer, level: lv, quality: LAYER_FORMAT[side.layer] === 'png' ? null : q, js });
    }
  }
  return { items, total: items.reduce((s, i) => s + i.js.length, 0) };
}
console.log(`Packing ${layers.length} layers (JPEG quality: 2K ${QUALITY['2k']}, 4K ${QUALITY['4k']}, 8K ${q8k}; height maps ${DATA_QUALITY['4k']}) ...`);
plan = await makePlan();
for (const q of Q8K_LADDER) {
  if (plan.total <= budget) break;
  steps.push(`lowered the JPEG quality of all 8K levels from ${q8k} to ${q} (the maps were ${(plan.total / MB).toFixed(1)} MB; there is room for ${(budget / MB).toFixed(0)} MB)`);
  console.log(`  too large (${(plan.total / MB).toFixed(1)} MB of ${(budget / MB).toFixed(0)} MB): encoding the 8K levels again at quality ${q} ...`);
  q8k = q;
  plan = await makePlan();
}
const dropOrder = [...IMPORTANCE].reverse();
while (plan.total > budget) {
  const victim = dropOrder.find((b) => !dropped.has(b) && plan.items.some((i) => i.body === b && i.level.tag === '8k'));
  if (!victim) break;
  dropped.add(victim);
  steps.push(`dropped the 8K level of ${victim} (the maps were ${(plan.total / MB).toFixed(1)} MB)`);
  plan = await makePlan();
}
// a single file over the per-file limit: lower that file's quality until it fits
for (const item of plan.items) {
  let q = item.quality;
  while (item.js.length > FILE_LIMIT && q != null && q > 50) {
    q -= 4;
    item.js = await wrapperOf(item.level, item.layer, q);
    item.quality = q;
    steps.push(`${item.level.key}: quality lowered to ${q} to stay under ${(FILE_LIMIT / MB).toFixed(0)} MB per file`);
  }
}
plan.total = plan.items.reduce((s, i) => s + i.js.length, 0);

// ------------------------------------------------------------------------------------------------ write
mkdirSync(MAPS, { recursive: true });
const keep = new Set(['manifest.json']);
for (const item of plan.items) {
  const file = join(MAPS, `${item.level.key}.js`);
  keep.add(`${item.level.key}.js`);
  if (!existsSync(file) || statSync(file).size !== item.js.length || !readFileSync(file).equals(item.js)) writeFileSync(file, item.js);
}
// remove maps of an earlier pack that are no longer wanted (only files this script could have written)
for (const f of readdirSync(MAPS)) if (!keep.has(f) && /\.js$/.test(f) && parseMapKey(f.replace(/\.js$/, ''))) unlinkSync(join(MAPS, f));

const maps = {};
for (const { side } of layers) {
  const levels = plan.items.filter((i) => i.body === side.body && i.layer === side.layer).map((i) => ({ key: i.level.key, w: i.level.w, h: i.level.h, bytes: i.js.length }));
  if (!levels.length) continue;
  (maps[side.body] ??= {})[side.layer] = layerRecord(levels, side.meta);
}
const manifest = { version: 1, generated: new Date().toISOString(), convention: 'equirectangular, longitude 0 at the centre, east to the right, north up', maps };
const problems = validateManifest(manifest);
if (problems.length) { console.error(`The manifest is malformed:\n  ${problems.join('\n  ')}`); process.exit(1); }
writeFileSync(join(MAPS, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n');

// ------------------------------------------------------------------------------------------------ report
const order = [...new Set([...IMPORTANCE, ...Object.keys(maps)])].filter((b) => maps[b]);
const mb = (n) => (n / MB).toFixed(2);
const rows = [];
console.log(`\n${'body'.padEnd(10)} ${'layer'.padEnd(9)} ${'2K'.padStart(7)} ${'4K'.padStart(7)} ${'8K'.padStart(7)} ${'MB'.padStart(8)}`);
let grand = 0;
for (const body of order) {
  let bodyTotal = 0;
  for (const [layer, rec] of Object.entries(maps[body])) {
    const cell = (tag) => { const l = rec.levels.find((x) => x.key.endsWith(`-${tag}`)); return l ? mb(l.bytes) : '-'; };
    const sum = rec.levels.reduce((s, l) => s + l.bytes, 0);
    bodyTotal += sum;
    rows.push({ body, layer, '2k': cell('2k'), '4k': cell('4k'), '8k': cell('8k'), mb: +mb(sum) });
    console.log(`${body.padEnd(10)} ${layer.padEnd(9)} ${cell('2k').padStart(7)} ${cell('4k').padStart(7)} ${cell('8k').padStart(7)} ${mb(sum).padStart(8)}`);
  }
  grand += bodyTotal;
}
const manifestBytes = statSync(join(MAPS, 'manifest.json')).size;
const biggest = plan.items.reduce((a, b) => (b.js.length > a.js.length ? b : a));
const htmlFile = join(OUT, 'SolarSystem.html');
const htmlBytes = existsSync(htmlFile) ? statSync(htmlFile).size : null;
console.log(`${'TOTAL'.padEnd(10)} ${`${plan.items.length} files`.padEnd(33)} ${mb(grand).padStart(8)}`);
console.log(`\nmaps ${mb(grand)} MB in ${plan.items.length} files + manifest ${(manifestBytes / 1024).toFixed(0)} KB; largest file ${biggest.level.key}.js ${mb(biggest.js.length)} MB (limit ${(FILE_LIMIT / MB).toFixed(0)} MB)`);
console.log(`limit for the whole folder ${(LIMIT / MB).toFixed(0)} MB; ${mb(RESERVE)} MB kept for the HTML${htmlBytes ? ` (now ${mb(htmlBytes)} MB)` : ''}; ${mb(LIMIT - RESERVE - grand)} MB to spare`);
console.log(`8K JPEG quality ${q8k}${steps.length ? '' : ' (nothing had to be lowered or dropped)'}`);
for (const s of steps) console.log(`  budget: ${s}`);
if (leftOut.length) { console.log('\nLeft out (the app draws these with the light-edition look):'); for (const l of leftOut) console.log(`  ${l.name}: ${l.why}`); }
writeFileSync(join(ROOT, 'map-sources', 'pack-report.json'), JSON.stringify({ generated: manifest.generated, out: OUT, totalBytes: grand, files: plan.items.length, manifestBytes,
  largest: { key: biggest.level.key, bytes: biggest.js.length }, limitBytes: LIMIT, reserveBytes: RESERVE, quality: { ...QUALITY, '8k': q8k, height: DATA_QUALITY }, budgetSteps: steps, leftOut, rows }, null, 1) + '\n');
if (grand > budget || biggest.js.length > FILE_LIMIT) { console.error('\nSIZE LIMIT EXCEEDED even after lowering quality and dropping 8K levels.'); process.exit(1); }
