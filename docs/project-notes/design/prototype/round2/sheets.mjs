import fs from 'node:fs'; import { require, HERE } from './drive.mjs';
const sharp = require('sharp'), S = JSON.parse(fs.readFileSync(`${HERE}/shares.json`));
const T = { '1-first': 'First sight', '2-list': 'The object list open', '3a-factions': 'The faction panel at rest', '3b-edit': 'The faction panel in the middle of an edit', '4-slim': 'The timeline as it sits at first sight', '5-timeline': 'The timeline opened, with a measured gap', '6-filter': 'Only one faction shown', '7-names': 'Names in the view', '8-fleet': 'A fleet selected', '9-chart': 'Chart look' };
const note = { small: { '7-names': 'nothing to fold; a fleet is one mark' }, war: { '7-names': '“Navy ×32” at Earth opened' } };
const esc = (s) => s.replace(/&/g, '&amp;'), W = 1192, G = 16, H = 44;
for (const st of Object.keys(T)) {
  const slim = st === '4-slim', w = slim ? 2400 : W, tiles = []; let y = 0, full = 0;
  for (const [i, v] of ['small', 'war'].entries()) {
    const { data, info } = await sharp(`${HERE}/shots/${v}-${st}.png`).resize({ width: w }).toBuffer({ resolveWithObject: true });
    const x = slim ? 0 : i * (W + G); if (!slim) y = 0;
    const n = note[v]?.[st] ? ` · ${note[v][st]}` : '';
    tiles.push({ input: Buffer.from(`<svg width="${w}" height="${H}"><text x="4" y="30" font-family="Segoe UI" font-size="21" fill="#111"><tspan font-weight="700">${v === 'small' ? 'Small story' : 'War'}</tspan> · ${esc(T[st])}${esc(n)} · picture clear: ${S[v][st].toFixed(1)} %</text></svg>`), left: x, top: y }, { input: data, left: x, top: y + H });
    y += H + info.height; full = Math.max(full, y);
  }
  await sharp({ create: { width: 2400, height: full, channels: 3, background: '#f2f2f0' } }).composite(tiles).jpeg({ quality: 89 }).toFile(`${HERE}/sheet-${st}.jpg`);
}
console.log('sheets made');
