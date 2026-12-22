// Development tool: the one before-and-after sheet of the hand-back report (brief section 8, item 2).
//
//   node scripts/dev/before-after.mjs --before <folder of v0.3.0 pictures> [--after docs/screenshots/scenic]
//                                     [--out docs/screenshots/scenic/before-after.jpg]
//
// Left column: the same views in version 0.3.0 (take them with
//   node scripts/dev/shots.mjs --target "<path to the v0.3.0 SolarSystem.html>" --look chart --out <folder>
// which works on the old build because the camera direction is worked out in Node). Right column: the pictures of
// the Scenic edition in docs/screenshots/scenic (scripts/dev/shots.mjs and scripts/dev/there-shots.mjs).
// The last two rows have no "before": version 0.3.0 had no view from a place.
import sharp from 'sharp';
import { resolve, join } from 'node:path';
import { existsSync } from 'node:fs';

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : def; };
const before = arg('before', null);
const after = resolve(arg('after', 'docs/screenshots/scenic'));
const out = resolve(arg('out', join(after, 'before-after.jpg')));
if (!before || !existsSync(before)) { console.error('usage: node scripts/dev/before-after.mjs --before <folder of v0.3.0 pictures>'); process.exit(2); }

const ROWS = [
  ['01-earth-day.jpg', '01-earth-day.jpg', 'Earth'],
  ['04-mars.jpg', '04-mars.jpg', 'Mars'],
  ['05-jupiter.jpg', '05-jupiter.jpg', 'Jupiter, with the shadows of Io and Europa'],
  ['06-saturn.jpg', '06-saturn.jpg', 'Saturn'],
  [null, 'be-there/01-jupiter-from-europa.jpg', 'Standing on Europa'],
  [null, 'be-there/02-sunset-olympus-base.jpg', 'Sunset at Olympus Base'],
];
const W = 800, H = 450, HEAD = 64, BG = { r: 8, g: 11, b: 18 };
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const text = (s, w, h, size, fill, anchor = 'middle', x = w / 2) => Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><text x="${x}" y="${h / 2 + size * 0.35}" font-family="Segoe UI, Arial, sans-serif" font-size="${size}" fill="${fill}" text-anchor="${anchor}">${esc(s)}</text></svg>`);
const tile = async (file) => sharp(file).resize(W, H, { fit: 'cover' }).toBuffer();

const layers = [
  { input: text('Before: version 0.3.0', W, HEAD, 26, '#e8eef8'), left: 0, top: 0 },
  { input: text('After: the Scenic edition (full edition)', W, HEAD, 26, '#e8eef8'), left: W, top: 0 },
];
for (let r = 0; r < ROWS.length; r++) {
  const [b, a, label] = ROWS[r];
  const top = HEAD + r * H;
  if (b && existsSync(join(before, b))) layers.push({ input: await tile(join(before, b)), left: 0, top });
  else layers.push({ input: text('There was no view from a place', W, H, 22, '#8c98ac'), left: 0, top });
  if (!existsSync(join(after, a))) { console.error(`missing: ${join(after, a)}`); process.exit(1); }
  layers.push({ input: await tile(join(after, a)), left: W, top });
  // the caption, on a dark strip at the foot of the left tile
  const cw = Math.min(W - 20, 40 + label.length * 11);
  layers.push({ input: await sharp({ create: { width: cw, height: 30, channels: 4, background: { r: 4, g: 6, b: 10, alpha: 0.85 } } }).png().toBuffer(), left: 10, top: top + H - 40 });
  layers.push({ input: text(label, cw, 30, 17, '#f2f5fa', 'start', 8), left: 10, top: top + H - 40 });
}
await sharp({ create: { width: 2 * W, height: HEAD + ROWS.length * H, channels: 3, background: BG } }).composite(layers).jpeg({ quality: 86 }).toFile(out);
console.log(`saved ${out}`);
