// Fetch the Yale Bright Star Catalogue and bake it into src/data/stars.json (scenic edition, brief task 1.8).
// Run: npm run fetch-stars   (needs network access; never used at runtime)   |   --offline  reuse the cached download
//
// Source: Hoffleit D., Warren W.H. Jr, "The Bright Star Catalogue, 5th Revised Ed. (Preliminary Version)", 1991,
// Astronomical Data Center, NSSDC/ADC; CDS catalogue V/50. Public domain (a US-government-distributed catalogue with
// no restrictions on use). Downloaded from the Harvard-Smithsonian Telescope Data Center copy:
//   http://tdc-www.harvard.edu/catalogs/bsc5.dat.gz        (9110 fixed-width records of 197 characters)
// Columns used (1-based, from the catalogue's ReadMe):
//    1-4   HR number            5-14  Bayer / Flamsteed name (used only to check the proper-name table)
//   76-83  RA  J2000 (hh mm ss.s)       84-90  Dec J2000 (sign dd mm ss)       epoch 2000.0, FK5
//  103-107 V magnitude        110-114 B-V colour        128-147 spectral type
//
// 14 of the 9110 entries are not stars (novae, clusters, a galaxy) and have no position: they are skipped and listed
// in `noPosition`. 310 stars have no measured B-V: theirs is estimated from the spectral type and they are listed in
// `bvEstimatedHr`. PROPER MOTION IS IGNORED: positions are for the year 2000. The fastest bright star, Arcturus, moves
// 2.3 arcseconds a year (0.12 degrees by 2187); the constellations do not change shape visibly in a few centuries.
//
// OUTPUT (compact: the light edition inlines this file and must stay under 3 MB in total):
//   { source, licence, fetchedAt, frame, count, noPosition: [HR...], bvEstimatedHr: [HR...], format,
//     names: { "<HR>": "Sirius", ... },      IAU-approved proper names of the bright and famous stars
//     data: "<base64>" }
//   `data` holds `count` records of 10 bytes, in HR order (HR runs 1..9110 skipping `noPosition`), little-endian:
//     uint24  right ascension, in units of 0.1 second of time   (degrees = value / 2400)
//     uint24  declination, in arcseconds + 324000               (degrees = (value - 324000) / 3600)
//     int16   V magnitude * 100
//     int16   B-V * 100
//   Decoder: src/scene/scenic/stars.js.
import { writeFile, mkdir, readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'src', 'data', 'stars.json');
const CACHE = resolve(ROOT, '.cache', 'stars', 'bsc5.dat.gz');
const URL_BSC = 'http://tdc-www.harvard.edu/catalogs/bsc5.dat.gz';
const OFFLINE = process.argv.includes('--offline');

/**
 * Proper names (IAU Working Group on Star Names) of the bright and famous stars: [name, designation, HR].
 * The designation is looked up in the catalogue's own name column and must lead to the HR number given here, so a
 * slip in this table stops the script instead of mislabelling a star. Designation: Bayer letter as the catalogue
 * abbreviates it, with its index when it has one ("Alp1 Cen"), or a Flamsteed number ("80 UMa").
 */
const NAMES = [
  // the 25 brightest
  ['Sirius', 'Alp CMa', 2491], ['Canopus', 'Alp Car', 2326], ['Rigil Kentaurus', 'Alp1 Cen', 5459], ['Toliman', 'Alp2 Cen', 5460],
  ['Arcturus', 'Alp Boo', 5340], ['Vega', 'Alp Lyr', 7001], ['Capella', 'Alp Aur', 1708], ['Rigel', 'Bet Ori', 1713],
  ['Procyon', 'Alp CMi', 2943], ['Achernar', 'Alp Eri', 472], ['Betelgeuse', 'Alp Ori', 2061], ['Hadar', 'Bet Cen', 5267],
  ['Altair', 'Alp Aql', 7557], ['Acrux', 'Alp1 Cru', 4730], ['Aldebaran', 'Alp Tau', 1457], ['Antares', 'Alp Sco', 6134],
  ['Spica', 'Alp Vir', 5056], ['Pollux', 'Bet Gem', 2990], ['Fomalhaut', 'Alp PsA', 8728], ['Deneb', 'Alp Cyg', 7924],
  ['Mimosa', 'Bet Cru', 4853], ['Regulus', 'Alp Leo', 3982], ['Adhara', 'Eps CMa', 2618], ['Castor', 'Alp Gem', 2891],
  ['Shaula', 'Lam Sco', 6527], ['Gacrux', 'Gam Cru', 4763], ['Bellatrix', 'Gam Ori', 1790], ['Elnath', 'Bet Tau', 1791],
  ['Miaplacidus', 'Bet Car', 3685], ['Alnilam', 'Eps Ori', 1903], ['Alnair', 'Alp Gru', 8425], ['Alnitak', 'Zet Ori', 1948],
  // the Southern Cross (with Acrux, Mimosa, Gacrux above) and the Big Dipper
  ['Imai', 'Del Cru', 4656], ['Ginan', 'Eps Cru', 4700],
  ['Dubhe', 'Alp UMa', 4301], ['Merak', 'Bet UMa', 4295], ['Phecda', 'Gam UMa', 4554], ['Megrez', 'Del UMa', 4660],
  ['Alioth', 'Eps UMa', 4905], ['Mizar', 'Zet UMa', 5054], ['Alkaid', 'Eta UMa', 5191], ['Alcor', '80 UMa', 5062],
  // the pole stars and the rest of the Little Dipper's bowl
  ['Polaris', 'Alp UMi', 424], ['Kochab', 'Bet UMi', 5563], ['Pherkad', 'Gam UMi', 5735], ['Thuban', 'Alp Dra', 5291],
  // Orion, Canis Major, Gemini, Taurus, Auriga
  ['Mintaka', 'Del Ori', 1852], ['Saiph', 'Kap Ori', 2004], ['Meissa', 'Lam Ori', 1879],
  ['Wezen', 'Del CMa', 2693], ['Mirzam', 'Bet CMa', 2294], ['Aludra', 'Eta CMa', 2827], ['Gomeisa', 'Bet CMi', 2845],
  ['Alhena', 'Gam Gem', 2421], ['Mebsuta', 'Eps Gem', 2473], ['Menkalinan', 'Bet Aur', 2088], ['Alcyone', 'Eta Tau', 1165],
  ['Ain', 'Eps Tau', 1409], ['Arneb', 'Alp Lep', 1865], ['Nihal', 'Bet Lep', 1829], ['Phact', 'Alp Col', 1956],
  // the southern sky
  ['Avior', 'Eps Car', 3307], ['Aspidiske', 'Iot Car', 3699], ['Suhail', 'Lam Vel', 3634], ['Alsephina', 'Del Vel', 3485],
  ['Markeb', 'Kap Vel', 3734], ['Naos', 'Zet Pup', 3165], ['Atria', 'Alp TrA', 6217], ['Peacock', 'Alp Pav', 7790],
  ['Menkent', 'The Cen', 5288], ['Muhlifain', 'Gam Cen', 4819], ['Ankaa', 'Alp Phe', 99], ['Tiaki', 'Bet Gru', 8636],
  ['Alphard', 'Alp Hya', 3748], ['Gienah', 'Gam Crv', 4662], ['Algorab', 'Del Crv', 4757], ['Kraz', 'Bet Crv', 4786],
  // Scorpius, Sagittarius, Ophiuchus, Libra
  ['Sargas', 'The Sco', 6553], ['Dschubba', 'Del Sco', 5953], ['Acrab', 'Bet1 Sco', 5984], ['Larawag', 'Eps Sco', 6241],
  ['Girtab', 'Kap Sco', 6580], ['Kaus Australis', 'Eps Sgr', 6879], ['Kaus Media', 'Del Sgr', 6859], ['Kaus Borealis', 'Lam Sgr', 6913],
  ['Nunki', 'Sig Sgr', 7121], ['Ascella', 'Zet Sgr', 7194], ['Alnasl', 'Gam2 Sgr', 6746], ['Rasalhague', 'Alp Oph', 6556],
  ['Sabik', 'Eta Oph', 6378], ['Cebalrai', 'Bet Oph', 6603], ['Zubenelgenubi', 'Alp2 Lib', 5531], ['Zubeneschamali', 'Bet Lib', 5685],
  // the northern sky
  ['Mirfak', 'Alp Per', 1017], ['Algol', 'Bet Per', 936], ['Hamal', 'Alp Ari', 617], ['Diphda', 'Bet Cet', 188],
  ['Menkar', 'Alp Cet', 911], ['Mira', 'Omi Cet', 681], ['Mirach', 'Bet And', 337], ['Alpheratz', 'Alp And', 15],
  ['Almach', 'Gam1 And', 603], ['Schedar', 'Alp Cas', 168], ['Caph', 'Bet Cas', 21], ['Ruchbah', 'Del Cas', 403],
  ['Segin', 'Eps Cas', 542], ['Denebola', 'Bet Leo', 4534], ['Algieba', 'Gam1 Leo', 4057], ['Zosma', 'Del Leo', 4357],
  ['Alphecca', 'Alp CrB', 5793], ['Izar', 'Eps Boo', 5506], ['Muphrid', 'Eta Boo', 5235], ['Seginus', 'Gam Boo', 5435],
  ['Cor Caroli', 'Alp2 CVn', 4915], ['Vindemiatrix', 'Eps Vir', 4932], ['Porrima', 'Gam Vir', 4825],
  ['Eltanin', 'Gam Dra', 6705], ['Rastaban', 'Bet Dra', 6536], ['Kornephoros', 'Bet Her', 6148], ['Rasalgethi', 'Alp1 Her', 6406],
  ['Unukalhai', 'Alp Ser', 5854], ['Sadr', 'Gam Cyg', 7796], ['Aljanah', 'Eps Cyg', 7949], ['Albireo', 'Bet1 Cyg', 7417],
  ['Sulafat', 'Gam Lyr', 7178], ['Tarazed', 'Gam Aql', 7525], ['Alderamin', 'Alp Cep', 8162], ['Alfirk', 'Bet Cep', 8238],
  ['Errai', 'Gam Cep', 8974], ['Enif', 'Eps Peg', 8308], ['Scheat', 'Bet Peg', 8775], ['Markab', 'Alp Peg', 8781],
  ['Algenib', 'Gam Peg', 39], ['Sadalsuud', 'Bet Aqr', 8232], ['Sadalmelik', 'Alp Aqr', 8414], ['Deneb Algedi', 'Del Cap', 8322],
];

/** B-V estimated from a spectral type, for the stars the catalogue gives no colour: [subtype 0, subtype 5] per class. */
const BV_DWARF = { O: [-0.33, -0.32], B: [-0.30, -0.17], A: [0.0, 0.15], F: [0.30, 0.44], G: [0.58, 0.68], K: [0.81, 1.15], M: [1.40, 1.64] };
const BV_GIANT = { O: [-0.33, -0.32], B: [-0.30, -0.17], A: [0.0, 0.15], F: [0.30, 0.44], G: [0.65, 0.86], K: [1.00, 1.50], M: [1.56, 1.63] };
const CLASS_ORDER = 'OBAFGKM';
/** Used when even the spectral type says nothing: a Sun-like colour. */
const BV_DEFAULT = 0.65;

function bvFromSpectralType(sp) {
  const m = sp.match(/([OBAFGKM])(\d(?:\.\d)?)?/);
  if (!m) return /^[CNRS]/.test(sp.trim()) ? 2.0 : /^W/.test(sp.trim()) ? -0.25 : BV_DEFAULT;
  const cls = m[1], sub = m[2] === undefined ? 5 : Math.min(9.5, Number(m[2]));
  const rest = sp.slice(m.index + m[0].length);
  // dwarfs and subgiants are marked V or IV; a bright-catalogue G, K or M star with no class is almost always a giant
  const dwarf = /^[^I]*I?V/.test(rest) || /^d/.test(sp.trim());
  const table = dwarf ? BV_DWARF : BV_GIANT;
  const next = CLASS_ORDER[CLASS_ORDER.indexOf(cls) + 1];
  const [v0, v5] = table[cls];
  const v10 = next ? table[next][0] : v5 + (v5 - v0);
  return sub <= 5 ? v0 + ((v5 - v0) * sub) / 5 : v5 + ((v10 - v5) * (sub - 5)) / 5;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The raw catalogue text and the date it was downloaded. */
async function download() {
  if (!OFFLINE) {
    let lastErr;
    for (let k = 0; k < 3; k++) {
      try {
        const res = await fetch(URL_BSC, { headers: { 'User-Agent': 'solar-system-model (fetch-stars script)' } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const gz = Buffer.from(await res.arrayBuffer());
        await mkdir(dirname(CACHE), { recursive: true });
        await writeFile(CACHE, gz);
        return { text: gunzipSync(gz).toString('latin1'), fetchedAt: new Date().toISOString().slice(0, 10), cached: false };
      } catch (err) { lastErr = err; await sleep(1500 * (k + 1)); }
    }
    console.warn(`download failed (${lastErr?.message ?? lastErr}); looking for the cached copy`);
  }
  if (!existsSync(CACHE)) throw new Error(`no catalogue: ${URL_BSC} could not be downloaded and ${CACHE} does not exist`);
  const when = (await stat(CACHE)).mtime.toISOString().slice(0, 10);
  return { text: gunzipSync(await readFile(CACHE)).toString('latin1'), fetchedAt: when, cached: true };
}

const { text, fetchedAt, cached } = await download();
const lines = text.split('\n').filter((l) => l.length >= 107);
if (lines.length !== 9110) throw new Error(`expected 9110 catalogue records, found ${lines.length}`);

const stars = [], noPosition = [], bvEstimatedHr = [];
/** designation -> [HR, V] candidates (a double star's components can share one designation) */
const byDesignation = new Map();
const addDesignation = (key, hr, v) => { if (!byDesignation.has(key)) byDesignation.set(key, []); byDesignation.get(key).push([hr, v]); };
for (const l of lines) {
  const hr = Number(l.slice(0, 4));
  const raStr = l.slice(75, 83), decStr = l.slice(83, 90), vStr = l.slice(102, 107);
  if (!raStr.trim() || !vStr.trim()) { noPosition.push(hr); continue; }
  // right ascension in tenths of a second of time, declination in arcseconds: the catalogue's own precision, exactly
  const ra = (Number(raStr.slice(0, 2)) * 3600 + Number(raStr.slice(2, 4)) * 60) * 10 + Math.round(Number(raStr.slice(4, 8)) * 10);
  const decAbs = Number(decStr.slice(1, 3)) * 3600 + Number(decStr.slice(3, 5)) * 60 + Number(decStr.slice(5, 7));
  const dec = decStr[0] === '-' ? -decAbs : decAbs;
  const v = Math.round(Number(vStr) * 100);
  const bvStr = l.slice(109, 114);
  let bv;
  if (bvStr.trim()) bv = Number(bvStr);
  else { bv = bvFromSpectralType(l.slice(127, 147)); bvEstimatedHr.push(hr); }
  if (![ra, dec, v, bv].every(Number.isFinite) || ra < 0 || ra >= 864000 || Math.abs(dec) > 324000) throw new Error(`HR ${hr}: unreadable record`);
  stars.push({ hr, ra, dec, v, bv: Math.round(bv * 100) });
  const flam = l.slice(4, 7).trim(), bayer = l.slice(7, 10).trim(), sup = l.slice(10, 11).trim(), con = l.slice(11, 14).trim();
  if (bayer) addDesignation(`${bayer}${sup} ${con}`, hr, v);
  if (flam) addDesignation(`${flam} ${con}`, hr, v);
}

// ---- proper names, each checked against the catalogue's own designation column
const names = {};
const problems = [];
for (const [name, designation, hrExpected] of NAMES) {
  const found = byDesignation.get(designation);
  if (!found) { problems.push(`${name}: no star is called "${designation}" in the catalogue`); continue; }
  if (!found.some(([hr]) => hr === hrExpected)) { problems.push(`${name}: "${designation}" is HR ${found.map((f) => f[0]).join(' / ')}, not HR ${hrExpected}`); continue; }
  if (names[hrExpected]) { problems.push(`${name}: HR ${hrExpected} is already named ${names[hrExpected]}`); continue; }
  names[hrExpected] = name;
}
if (problems.length) { console.error(`proper-name table does not match the catalogue:\n  ${problems.join('\n  ')}`); process.exit(1); }

// ---- pack
const REC = 10;
const buf = Buffer.alloc(stars.length * REC);
stars.forEach((s, k) => {
  const o = k * REC;
  buf.writeUIntLE(s.ra, o, 3);
  buf.writeUIntLE(s.dec + 324000, o + 3, 3);
  buf.writeInt16LE(s.v, o + 6);
  buf.writeInt16LE(s.bv, o + 8);
});

const out = {
  source: `Yale Bright Star Catalogue, 5th revised edition (Hoffleit & Warren 1991; CDS V/50), ${URL_BSC}`,
  licence: 'Public domain',
  fetchedAt,
  frame: 'Equatorial J2000 (FK5), epoch 2000.0. Proper motion is not applied.',
  count: stars.length,
  noPosition,
  bvEstimatedHr,
  format: 'data = base64 of `count` 10-byte little-endian records in HR order (HR 1..9110 without `noPosition`): uint24 RA in 0.1 s of time, uint24 Dec in arcsec + 324000, int16 V * 100, int16 (B-V) * 100. For stars in `bvEstimatedHr` the catalogue has no B-V and it is estimated from the spectral type.',
  names,
  data: buf.toString('base64'),
};
await mkdir(dirname(OUT), { recursive: true });
// one key per line, so the file stays readable around the long data string
const json = `{\n${Object.entries(out).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}\n}\n`;
await writeFile(OUT, json);

const vs = stars.map((s) => s.v / 100);
const brightest = stars.reduce((a, b) => (b.v < a.v ? b : a));
console.log(`stars.json: ${stars.length} stars (V ${Math.min(...vs)} to ${Math.max(...vs)}), ${Object.keys(names).length} names, ` +
  `${noPosition.length} entries without a position skipped, ${bvEstimatedHr.length} colours estimated; ` +
  `brightest HR ${brightest.hr} (${names[brightest.hr] ?? 'unnamed'}); ${(Buffer.byteLength(json) / 1024).toFixed(1)} KB` +
  `${cached ? ' (from the cached download)' : ''}`);
