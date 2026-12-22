// `npm run maps`: fetch, check and prepare the maps of the full edition (brief task 1.2, section 7).
//
//   node scripts/maps/build.mjs [--only <body>[,<body>...]] [--skip-download] [--force]
//
//   1. DOWNLOAD the originals listed in sources.mjs into map-sources/originals/<id>/ (resumable, polite, skipped
//      when already complete).                                             --skip-download leaves the network alone
//   2. CHECK each original: present, right size, readable, expected dimensions.
//   3. PROCESS each recipe (recipes.mjs) into the one map convention and write lossless working copies at 2K, 4K
//      and 8K (levels a source cannot honestly fill are skipped) under map-sources/work/.
//      A layer whose working copies are newer than its inputs is not processed again.  --force processes anyway
//   4. Run the LANDMARK CHECKS (landmark-table.mjs) on the processed maps: is each the right way round?
//   5. Write map-sources/landmark-report.json, map-sources/build-report.json and docs/MAP-CREDITS.md.
//
//   --only mars,moon   limits steps 1 to 4 to those bodies (a layer can be named too: earth.night); the reports
//                      still cover everything that has been built so far.
//
// Nothing here is shipped: `npm run build:full` (pack.mjs) turns the working copies into the full edition's maps.
// A layer whose landmark check fails is never packed; a body with no usable source falls back to its light-edition
// look in the app. Exit code: 0 when every requested layer is built and passes, 1 otherwise (the reports say why).
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync, openSync, readSync, closeSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileNameOf, sourceById } from './sources.mjs';
import { RECIPES } from './recipes.mjs';
import { LANDMARKS } from './landmark-table.mjs';
import { downloadAll, readSidecar } from './lib/download.mjs';
import { readTiffTags, geoExtent } from './lib/tiff.mjs';
import { imageInfo, readRaster, resizeRaster, writePng, readPng, meanColor } from './lib/raster.mjs';
import { honestLevels, toConvention, rollForLonLeft, mapKey } from './lib/convention.mjs';
import { checkLandmarks } from './lib/landmarks.mjs';
import { writeCredits } from './lib/credits.mjs';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SRC_DIR = join(ROOT, 'map-sources');
export const ORIG_DIR = join(SRC_DIR, 'originals');
export const WORK_DIR = join(SRC_DIR, 'work');
/** Bump when the shared processing (lib/) changes in a way that alters the working copies. */
const PIPELINE_REV = 2;

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const opt = (name) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : null; };
const only = opt('only') ? opt('only').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) : null;
const wanted = (r) => !only || only.includes(r.body) || only.includes(`${r.body}.${r.layer}`);
const log = (...a) => console.log(...a);
const t0 = Date.now();

export const origPath = (id) => join(ORIG_DIR, id, fileNameOf(sourceById(id)));
const sidecarPath = (r) => join(WORK_DIR, `${r.body}-${r.layer}.json`);
const levelPath = (key) => join(WORK_DIR, `${key}.png`);

class MissingSource extends Error {}

// ------------------------------------------------------------------------------------------------ 1. download
const recipes = RECIPES.filter(wanted);
if (only && !recipes.length) { console.error(`--only ${only.join(',')}: no such body. Known: ${[...new Set(RECIPES.map((r) => r.body))].join(', ')}`); process.exit(2); }
const neededIds = [...new Set(recipes.flatMap((r) => r.sources))];
const downloads = new Map();
if (!flag('skip-download')) {
  log(`\n== 1. Download (${neededIds.length} originals wanted; complete files are skipped)`);
  mkdirSync(ORIG_DIR, { recursive: true });
  const list = neededIds.map((id) => ({ ...sourceById(id), file: origPath(id) }));
  const res = await downloadAll(list, { log });
  for (const [id, v] of res) downloads.set(id, v);
  const fresh = [...res.values()].filter((v) => v.ok && !v.skipped).length, failed = [...res.values()].filter((v) => !v.ok).length;
  log(`   ${fresh} downloaded, ${res.size - fresh - failed} already there, ${failed} failed`);
} else log('\n== 1. Download skipped (--skip-download)');

// ------------------------------------------------------------------------------------------------ 2. check originals
log('\n== 2. Check the originals');
const sourceReport = {};
for (const id of neededIds) {
  const s = sourceById(id), file = origPath(id);
  const row = { id, file: fileNameOf(s), url: s.url, ok: false, problems: [] };
  sourceReport[id] = row;
  if (!existsSync(file)) { row.problems.push(downloads.get(id)?.error ? `download failed: ${downloads.get(id).error}` : 'not downloaded'); continue; }
  row.bytes = statSync(file).size;
  const side = readSidecar(file);
  row.retrieved = side?.retrieved ?? null;
  if (side && side.bytes !== row.bytes) row.problems.push(`size on disk (${row.bytes}) differs from the size downloaded (${side.bytes})`);
  if (s.expect?.bytes && s.expect.bytes !== row.bytes) row.problems.push(`expected ${s.expect.bytes} bytes`);
  if (s.expect?.exr) {
    const fd = openSync(file, 'r'); const b = Buffer.alloc(4); readSync(fd, b, 0, 4, 0); closeSync(fd);
    row.format = 'OpenEXR';
    if (b.readUInt32LE(0) !== 20000630) row.problems.push('not an OpenEXR file');
  } else if (/\.(tiff?|jpe?g|png)$/i.test(file)) {
    try {
      const m = await imageInfo(file);
      Object.assign(row, { format: m.format, width: m.width, height: m.height, channels: m.channels, depth: m.depth });
      if (s.expect?.width && (m.width !== s.expect.width || m.height !== s.expect.height)) row.problems.push(`expected ${s.expect.width} x ${s.expect.height}, found ${m.width} x ${m.height}`);
      if (/\.tiff?$/i.test(file)) {
        const g = geoExtent(readTiffTags(file));
        if (g) row.georeference = { lon: [+g.lonLeft.toFixed(3), +g.lonRight.toFixed(3)], lat: [+g.latTop.toFixed(3), +g.latBottom.toFixed(3)], radiusKm: g.radiusKm ? +g.radiusKm.toFixed(2) : null, citation: g.citation };
      }
    } catch (e) { row.problems.push(`cannot be read as an image: ${e.message}`); }
  } else row.format = 'raw grid';
  // a problem with the file itself is fatal for that source; a changed size or dimension is only reported
  row.ok = !row.problems.some((p) => /cannot be read|not an OpenEXR|not downloaded|download failed|differs from the size downloaded/.test(p));
  log(`   ${row.ok ? 'ok ' : 'BAD'} ${id.padEnd(22)} ${row.format ?? ''} ${row.width ? `${row.width}x${row.height}` : ''} ${row.bytes ? `${(row.bytes / 1e6).toFixed(1)} MB` : ''}${row.problems.length ? `  <- ${row.problems.join('; ')}` : ''}`);
}

// ------------------------------------------------------------------------------------------------ 3 + 4. process, check
const ctx = {
  log: (m) => log(`      ${m}`),
  /** Absolute path of an original; throws when it is missing or failed its check. */
  path(id) {
    if (!sourceReport[id]?.ok && !existsSync(origPath(id))) throw new MissingSource(`source ${id} is missing`);
    if (sourceReport[id] && !sourceReport[id].ok) throw new MissingSource(`source ${id} failed its check: ${sourceReport[id].problems.join('; ')}`);
    return origPath(id);
  },
  /**
   * Read a global map and bring it to the convention at the largest level it can honestly fill.
   * @param {string} id
   * @param {{channels?:1|3, lonLeft?:number, westPositive?:boolean, maxTag?:string, forceSize?:{w:number,h:number}}} [o]
   *   lonLeft: longitude at the source's left edge when the file does not say (GeoTIFFs do)
   */
  async loadConvention(id, o = {}) {
    const file = ctx.path(id);
    const info = await imageInfo(file);
    let lonLeft = o.lonLeft, how = 'stated by the publisher';
    if (lonLeft == null && /\.tiff?$/i.test(file)) {
      const g = geoExtent(readTiffTags(file));
      if (g) { lonLeft = g.lonLeft; how = `read from the GeoTIFF georeference (${g.lonLeft.toFixed(2)}° to ${g.lonRight.toFixed(2)}°)`; }
    }
    if (lonLeft == null) throw new Error(`${id}: the longitude of the left edge is not known`);
    const levels = honestLevels(info.width, o.maxTag);
    const size = o.forceSize ?? levels.at(-1);
    const raw = await readRaster(file, { width: size.w, height: size.h, channels: o.channels ?? 3 });
    const roll = rollForLonLeft(o.westPositive ? -(lonLeft + 360) : lonLeft, raw.w);
    const data = toConvention(raw.data, raw.w, raw.h, raw.ch, { lonLeft, westPositive: o.westPositive });
    const lo = Math.round(lonLeft), range = `${lo}° to ${lo + 360}°`;
    return { img: { data, w: raw.w, h: raw.h, ch: raw.ch }, levels, srcW: info.width, srcH: info.height, roll, range,
      geo: { lonLeft: +lonLeft.toFixed(3), how, rollPixels: roll, westPositive: !!o.westPositive } };
  },
};

function upToDate(r) {
  if (flag('force') || !existsSync(sidecarPath(r))) return null;
  let side;
  try { side = JSON.parse(readFileSync(sidecarPath(r), 'utf8')); } catch { return null; }
  if (side.rev !== r.rev || side.pipeline !== PIPELINE_REV) return null;
  for (const inp of side.inputs ?? []) {
    const f = origPath(inp.id);
    if (!existsSync(f) || statSync(f).size !== inp.bytes) return null;
  }
  if ((side.inputs ?? []).length !== r.sources.length) return null;
  for (const lv of side.levels) if (!existsSync(levelPath(lv.key))) return null;
  return side;
}

/** The landmark check of one layer, on its 4K working copy (or the largest it has). */
async function runCheck(r, side) {
  const spec = LANDMARKS[`${r.body}.${r.layer}`];
  if (r.layer === 'rings') return { kind: 'rings', ...side.ringCheck, reason: side.ringCheck.pass ? 'ring edges within tolerance' : 'ring edges out of tolerance' };
  if (!spec) return { kind: 'none', pass: false, reason: 'no landmark check is defined for this layer' };
  const result = { kind: spec.landmarks?.length ? 'landmarks' : 'explained', explain: spec.explain ?? null };
  if (!spec.landmarks?.length) return { ...result, pass: true, reason: spec.explain };
  const lv = side.levels.find((l) => l.tag === '4k') ?? side.levels.at(-1);
  const img = await readPng(levelPath(lv.key));
  const res = checkLandmarks(img, spec.landmarks, spec.hypotheses, { minLandmarks: spec.minLandmarks });
  return { ...result, checkedOn: lv.key, hypotheses: spec.hypotheses ?? null, ...res };
}

log(`\n== 3. Process ${recipes.length} layers into the map convention, and 4. check their orientation`);
mkdirSync(WORK_DIR, { recursive: true });
const outcome = [];
for (const r of recipes) {
  const name = `${r.body}.${r.layer}`;
  const tStart = Date.now();
  try {
    let side = upToDate(r);
    const reused = !!side;
    if (!side) {
      const made = await r.make(ctx);
      const levels = [];
      if (made.customLevels) {
        for (const cl of made.customLevels) { const key = mapKey(r.body, r.layer, cl.tag); await writePng(levelPath(key), cl.img, { compressionLevel: 9 }); levels.push({ tag: cl.tag, key, w: cl.img.w, h: cl.img.h, channels: cl.img.ch }); }
      } else {
        for (const lv of made.levels) {
          const img = lv.w === made.img.w ? made.img : await resizeRaster(made.img, lv.w, lv.h, { linearLight: r.layer === 'night' });
          const key = mapKey(r.body, r.layer, lv.tag);
          await writePng(levelPath(key), img);
          levels.push({ tag: lv.tag, key, w: lv.w, h: lv.h, channels: img.ch });
        }
      }
      const meta = { ...made.meta };
      if (r.layer === 'color' || r.layer === 'radar' || r.layer === 'milkyway') meta.meanSrgb = meanColor(made.img).map((v) => Math.round(v));
      side = {
        body: r.body, layer: r.layer, rev: r.rev, pipeline: PIPELINE_REV, generated: new Date().toISOString(),
        inputs: r.sources.map((id) => ({ id, bytes: statSync(origPath(id)).size, retrieved: readSidecar(origPath(id))?.retrieved ?? null })),
        system: r.system, geo: made.geo ?? null, levels, meta, changes: made.changes ?? [], ringCheck: made.ringCheck ?? undefined,
      };
    }
    side.check = await runCheck(r, side);
    writeFileSync(sidecarPath(r), JSON.stringify(side, null, 1) + '\n');
    outcome.push({ name, ok: side.check.pass, reused, levels: side.levels.map((l) => l.tag).join(' '), reason: side.check.reason, ms: Date.now() - tStart });
    log(`   ${side.check.pass ? 'PASS' : 'FAIL'} ${name.padEnd(18)} ${side.levels.map((l) => l.tag).join(' ').padEnd(9)} ${reused ? '(working copy up to date) ' : ''}${((Date.now() - tStart) / 1000).toFixed(1)} s  ${side.check.pass ? '' : `<- ${side.check.reason}`}`);
  } catch (err) {
    const missing = err instanceof MissingSource;
    outcome.push({ name, ok: false, missing, reason: err.message, ms: Date.now() - tStart });
    log(`   ${missing ? 'SKIP' : 'ERR '} ${name.padEnd(18)} ${err.message}${missing ? '' : `\n${err.stack}`}`);
    // a stale sidecar must not let pack.mjs ship an old map for a layer that can no longer be built
    if (existsSync(sidecarPath(r)) && !missing) { try { const s = JSON.parse(readFileSync(sidecarPath(r), 'utf8')); s.check = { kind: 'error', pass: false, reason: `processing failed: ${err.message}` }; writeFileSync(sidecarPath(r), JSON.stringify(s, null, 1) + '\n'); } catch { /* unreadable: leave */ } }
  }
}

// ------------------------------------------------------------------------------------------------ 5. reports
log('\n== 5. Reports');
const sides = {};
for (const r of RECIPES) { if (existsSync(sidecarPath(r))) { try { sides[`${r.body}.${r.layer}`] = JSON.parse(readFileSync(sidecarPath(r), 'utf8')); } catch { /* skip */ } } }
const landmarkReport = { generated: new Date().toISOString(), convention: 'equirectangular, longitude 0 at the centre, east to the right, north up; east-positive planetocentric longitude (IAU / NAIF pck00011)',
  rule: 'A layer passes when every landmark is found where it should be (value >= min) and each wrong orientation (mirrored, turned 180 degrees, both, upside down) fails at least one landmark.', layers: {} };
for (const [name, s] of Object.entries(sides)) landmarkReport.layers[name] = s.check ?? { pass: false, reason: 'not checked' };
writeFileSync(join(SRC_DIR, 'landmark-report.json'), JSON.stringify(landmarkReport, null, 1) + '\n');
// keep earlier source rows for bodies not touched by this run
let prevSources = {};
try { prevSources = JSON.parse(readFileSync(join(SRC_DIR, 'build-report.json'), 'utf8')).sources ?? {}; } catch { /* first run */ }
const buildReport = { generated: new Date().toISOString(), only: only ?? null, sources: { ...prevSources, ...sourceReport },
  layers: Object.fromEntries(Object.entries(sides).map(([k, s]) => [k, { levels: s.levels.map((l) => `${l.tag} ${l.w}x${l.h}`), pass: !!s.check?.pass, reason: s.check?.reason ?? null, generated: s.generated }])),
  thisRun: outcome };
writeFileSync(join(SRC_DIR, 'build-report.json'), JSON.stringify(buildReport, null, 1) + '\n');
writeCredits({ root: ROOT, sides, sources: buildReport.sources });
log(`   map-sources/landmark-report.json, map-sources/build-report.json, docs/MAP-CREDITS.md`);

const failed = outcome.filter((o) => !o.ok);
log(`\n${outcome.length - failed.length} of ${outcome.length} layers ready (${((Date.now() - t0) / 1000).toFixed(0)} s).${failed.length ? ` Not ready: ${failed.map((f) => f.name).join(', ')}` : ''}`);
if (failed.length) { for (const f of failed) log(`   ${f.name}: ${f.reason}`); process.exitCode = 1; }
