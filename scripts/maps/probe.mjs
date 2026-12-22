// Development tool for choosing and tuning landmarks (see landmark-table.mjs).
//
//   node scripts/maps/probe.mjs <body>.<layer> [--file candidates.json] [--crops <folder>] [--level 4k]
//
// Without --file it measures the layer's landmarks from landmark-table.mjs. A candidates file is a JSON array of
// landmark objects (same shape as in the table). For each landmark it prints the measurement under every
// orientation (correct, mirrored, turned 180 degrees, both, upside down), so a threshold can be set between the
// correct value and the wrong ones. With --crops it also saves a picture of each landmark's surroundings from the
// processed map, with the measured circle drawn on it, to look at.
import sharp from 'sharp';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANDMARKS } from './landmark-table.mjs';
import { HYPOTHESES, measure, checkLandmarks } from './lib/landmarks.mjs';
import { readPng } from './lib/raster.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WORK = join(ROOT, 'map-sources', 'work');
const argv = process.argv.slice(2);
const opt = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : null; };
const [body, layer] = (argv[0] ?? '').split('.');
if (!body || !layer) { console.error('usage: node scripts/maps/probe.mjs <body>.<layer> [--file candidates.json] [--crops folder] [--level 4k]'); process.exit(2); }
const side = JSON.parse(readFileSync(join(WORK, `${body}-${layer}.json`), 'utf8'));
const lv = side.levels.find((l) => l.tag === (opt('level') ?? '4k')) ?? side.levels.at(-1);
const img = await readPng(join(WORK, `${lv.key}.png`));
const spec = LANDMARKS[`${body}.${layer}`] ?? {};
const list = opt('file') ? JSON.parse(readFileSync(opt('file'), 'utf8')) : spec.landmarks ?? [];
const hyps = Object.keys(HYPOTHESES);
console.log(`${lv.key}  ${img.w} x ${img.h}, ${img.ch} channel(s)`);
console.log(`${'landmark'.padEnd(34)} ${'metric'.padEnd(9)} ${'min'.padStart(7)} | ${hyps.map((h) => h.padStart(17)).join(' ')}`);
for (const lm of list) {
  const vals = hyps.map((h) => measure(img, lm, h));
  const fmt = (v) => (Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(4)).padStart(17);
  console.log(`${String(lm.name).slice(0, 34).padEnd(34)} ${`${lm.metric ?? 'luma'}${lm.stat === 'sd' ? '/sd' : ''}`.padEnd(9)} ${String(lm.min ?? '-').padStart(7)} | ${vals.map(fmt).join(' ')}`);
}
if (list.length && list.every((l) => l.min != null)) {
  const res = checkLandmarks(img, list, spec.hypotheses, { minLandmarks: spec.minLandmarks });
  console.log(`=> ${res.pass ? 'PASS' : 'FAIL'}: ${res.reason}; wrong orientations rejected by: ${JSON.stringify(res.rejected)}`);
}

if (opt('crops')) {
  const out = resolve(opt('crops'));
  mkdirSync(out, { recursive: true });
  const base = sharp(Buffer.from(img.data.buffer, img.data.byteOffset, img.data.length), { raw: { width: img.w, height: img.h, channels: img.ch } });
  // pad left and right by wrapping so crops near the 180-degree meridian are whole
  const pad = Math.round(img.w / 4);
  const wide = await base.clone().extend({ left: pad, right: pad, extendWith: 'repeat' }).toColourspace('srgb').png({ compressionLevel: 1 }).toBuffer();
  const pxPerDeg = img.w / 360;
  for (const lm of list) {
    const pts = lm.a && lm.b ? [lm.a, lm.b] : [lm];
    for (const [i, p] of pts.entries()) {
      const half = Math.max(8, (p.r ?? 3) * (lm.outer ?? 2.5) * 1.6);
      const lon = ((((p.lon + 180) % 360) + 360) % 360) - 180;
      const cx = ((lon + 180) / 360) * img.w + pad, cy = ((90 - p.lat) / 180) * img.h;
      const size = Math.round(2 * half * pxPerDeg);
      const left = Math.round(cx - size / 2), top = Math.max(0, Math.min(img.h - size, Math.round(cy - size / 2)));
      const S = 700, k = S / size;
      const rx = (p.r * pxPerDeg * k) / Math.max(0.2, Math.cos((p.lat * Math.PI) / 180)), ry = p.r * pxPerDeg * k;
      const ox = (cx - left) * k, oy = (cy - top) * k;
      const ring = lm.a ? '' : `<ellipse cx="${ox}" cy="${oy}" rx="${rx * (lm.outer ?? 2.5)}" ry="${ry * (lm.outer ?? 2.5)}" fill="none" stroke="cyan" stroke-width="1" stroke-dasharray="6 4"/>`;
      const svg = Buffer.from(`<svg width="${S}" height="${S}"><ellipse cx="${ox}" cy="${oy}" rx="${rx}" ry="${ry}" fill="none" stroke="yellow" stroke-width="1.5"/>${ring}<path d="M${ox - 8} ${oy}h16M${ox} ${oy - 8}v16" stroke="red" stroke-width="1"/><rect width="${S}" height="20" fill="black" opacity="0.6"/><text x="5" y="15" font-family="monospace" font-size="13" fill="yellow">${String(lm.name).replace(/[<&>]/g, '')}${pts.length > 1 ? (i ? ' (b)' : ' (a)') : ''}  ${p.lat}N ${p.lon}E r${p.r}</text></svg>`);
      const file = join(out, `${body}-${layer}-${String(lm.name).replace(/[^a-z0-9]+/gi, '_')}${pts.length > 1 ? (i ? '_b' : '_a') : ''}.jpg`);
      await sharp(wide).extract({ left: Math.max(0, left), top, width: size, height: Math.min(size, img.h - top) }).resize(S, S, { fit: 'fill' }).composite([{ input: svg }]).jpeg({ quality: 85 }).toFile(file);
      console.log('crop', file);
    }
  }
}
