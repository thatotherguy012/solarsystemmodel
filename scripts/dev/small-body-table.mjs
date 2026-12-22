// The table of docs/BUILD-LOG.md, "Small bodies": how far each named small body was from JPL Horizons with the fixed
// ellipse of v0.3.0, and how far it is now. Prints Markdown. Run: node scripts/dev/small-body-table.mjs
// (uses the Horizons answers cached by scripts/fetch-small-orbits.mjs)
import { readFileSync } from 'node:fs';
import { regularSamples, PROMISED } from '../lib/small-body-samples.mjs';
import { elementsToState } from '../../src/astro/kepler.js';
import { AU_KM, DEG } from '../../src/astro/constants.js';
import { TDB_MINUS_UTC_DAYS } from '../../src/astro/rotation.js';
import { formatJd } from '../../src/astro/time.js';

const read = (p) => JSON.parse(readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8'));
const { bodies } = read('src/data/smallbodies.json'), orbits = read('src/data/small-orbits.json').bodies, ref = read('tests/fixtures/small-bodies-horizons.json');

/** The body on its fixed ellipse, as v0.3.0 placed it (km). */
function before(b, jd) {
  const el = b.elements, n = (2 * Math.PI) / (el.periodDays ?? (2 * Math.PI) / Math.sqrt(2.9591220828e-4 / Math.abs(el.a ** 3)));
  return elementsToState({ a: el.a, e: el.e, i: el.iDeg * DEG, om: el.omDeg * DEG, w: el.wDeg * DEG, M: el.maDeg * DEG, epoch: b.epochJd, n }, n * n * Math.abs(el.a ** 3), jd).r.map((x) => x * AU_KM);
}
const angle = (p, q) => Math.atan2(Math.hypot(p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]), p[0] * q[0] + p[1] * q[1] + p[2] * q[2]) / DEG;
const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
const deg = (x) => (x >= 10 ? x.toFixed(0) : x >= 1 ? x.toFixed(1) : x.toFixed(2));
const SHOW = ['1900', '2000', '2066', '2111', '2187', '2299'].map((y) => ref.jdTdb.findIndex((jd) => formatJd(jd).startsWith(y)));

const KINDS = { dwarf: 'Dwarf planets', asteroid: 'Main-belt asteroids', trojan: 'Trojans', centaur: 'Centaurs', neo: 'Near-Earth objects', comet: 'Comets' };
for (const [kind, title] of Object.entries(KINDS)) {
  console.log(`\n**${title}**\n\n| Body | 1900 | 2000 | 2066 | 2111 | 2187 | 2299 | 2187, million km | worst before | worst now | JPL sure |\n|---|---|---|---|---|---|---|---|---|---|---|`);
  for (const b of bodies.filter((x) => x.category === kind)) {
    const rows = ref.bodies[b.id].r;
    const cells = SHOW.map((k) => (rows[k] ? deg(angle(before(b, ref.jdTdb[k] - TDB_MINUS_UTC_DAYS), rows[k])) : '—'));
    const s87 = rows[SHOW[4]], off = s87 ? dist(before(b, ref.jdTdb[SHOW[4]] - TDB_MINUS_UTC_DAYS), s87) / 1e6 : null;
    let worst = 0;
    for (const s of await regularSamples(b)) if (s.jd >= PROMISED[0] && s.jd <= PROMISED[1]) worst = Math.max(worst, angle(before(b, s.jd - TDB_MINUS_UTC_DAYS), s.r));
    const o = orbits[b.id], sure = o.sure === null ? 'not stated' : o.sure[0] || o.sure[1] ? `${o.sure[0] ?? 1900}–${o.sure[1] ?? 2300}` : 'all';
    console.log(`| ${b.name} | ${cells.join(' | ')} | ${off == null ? '—' : off >= 10 ? off.toFixed(0) : off.toFixed(1)} | ${deg(worst)}° | ${o.fit.worstDeg.toFixed(3)}° | ${sure} |`);
  }
}
