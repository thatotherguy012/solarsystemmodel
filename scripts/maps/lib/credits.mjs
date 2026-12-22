// Writes docs/MAP-CREDITS.md from the source table (sources.mjs), each recipe's own account of what it changed,
// and the landmark results. Ground rule 6: every downloaded source has an entry with title, creator, address,
// licence or terms, date retrieved and what was changed. The app's Help shows this file, so it is plain Markdown.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SOURCES, LICENCES, TERMS_CHECKED, NOT_USED } from '../sources.mjs';
import { RECIPES } from '../recipes.mjs';

const BODY_NAMES = { sun: 'Sun', mercury: 'Mercury', venus: 'Venus', earth: 'Earth', moon: 'Moon', mars: 'Mars', jupiter: 'Jupiter', io: 'Io', europa: 'Europa',
  ganymede: 'Ganymede', callisto: 'Callisto', saturn: 'Saturn', mimas: 'Mimas', enceladus: 'Enceladus', tethys: 'Tethys', dione: 'Dione', rhea: 'Rhea', iapetus: 'Iapetus',
  uranus: 'Uranus', neptune: 'Neptune', triton: 'Triton', pluto: 'Pluto', charon: 'Charon', ceres: 'Ceres', vesta: 'Vesta', sky: 'Sky' };
const LAYER_NAMES = { color: 'surface colour', night: 'city lights', clouds: 'clouds', spec: 'water mask', height: 'heights', radar: 'radar surface', rings: 'rings', milkyway: 'Milky Way' };
const layerTitle = (body, layer) => `${BODY_NAMES[body] ?? body}: ${LAYER_NAMES[layer] ?? layer}`;
const day = (iso) => (iso ? iso.slice(0, 10) : 'not yet retrieved');
const num = (v) => (v == null || Number.isNaN(v) ? 'n/a' : Math.abs(v) >= 10 ? v.toFixed(1) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(4));
const cell = (s) => String(s).replace(/\|/g, '/').replace(/\n/g, ' ');
const HYP_NAMES = { mirrored: 'mirrored', turned180: 'turned 180°', mirroredAndTurned: 'mirrored and turned', upsideDown: 'upside down' };

/**
 * @param {{root:string, sides:Object, sources:Object}} p  sides: the per-layer records of map-sources/work/, keyed
 *   "body.layer"; sources: the source rows of map-sources/build-report.json (size, dimensions, date retrieved)
 */
export function writeCredits({ root, sides, sources }) {
  const out = [];
  const add = (...lines) => out.push(...lines);
  const usedBy = new Map();
  for (const r of RECIPES) for (const id of r.sources) { if (!usedBy.has(id)) usedBy.set(id, []); usedBy.get(id).push(r); }

  add('# Map credits', '',
    '*This file is written by `npm run maps` (scripts/maps/lib/credits.mjs) from the source table, the processing recipes and the orientation checks. Edit those, not this file.*', '',
    'The full edition of the Solar System Model draws worlds with real maps. Every map was downloaded from the public sources below, turned into one common layout (equirectangular, longitude 0° at the centre, east to the right, north up) and reduced to 2K, 4K and 8K sizes. The downloaded originals and the packed maps are not part of the public code repository: only this record of where they came from is.', '',
    '## Attribution', '',
    'Maps and data courtesy of:', '');
  const creditLines = new Map();
  for (const s of SOURCES) { if (!usedBy.has(s.id)) continue; const key = `${s.credit}`; if (!creditLines.has(key)) creditLines.set(key, new Set()); for (const r of usedBy.get(s.id)) creditLines.get(key).add(BODY_NAMES[r.body]); }
  for (const [credit, bodies] of creditLines) add(`- **${credit}** (${[...bodies].join(', ')})`);
  add('', 'Solar System Scope textures are used under the Creative Commons Attribution 4.0 International licence (https://creativecommons.org/licenses/by/4.0/); they were resized, and where noted below recoloured. NASA, the USGS, JPL-Caltech and the other institutions named do not endorse this app. The planetary names and coordinates used to check the maps come from the IAU / USGS Gazetteer of Planetary Nomenclature (https://planetarynames.wr.usgs.gov).', '');

  // ---------------------------------------------------------------- what is real
  add('## What is real and what is not', '',
    'A map marked **illustrative** is invented, frozen in time or recoloured by judgement as a whole; the app labels such a world "illustrative" in the inspector. For the others, the note says exactly which parts are not real observations.', '',
    '| Map | Sizes | Illustrative | What is not real |', '|---|---|---|---|');
  for (const r of RECIPES) {
    const s = sides[`${r.body}.${r.layer}`];
    if (!s) { add(`| ${layerTitle(r.body, r.layer)} | not built | | The source could not be fetched or processed; the app draws this world with its light-edition look. |`); continue; }
    add(`| ${layerTitle(r.body, r.layer)} | ${s.levels.map((l) => l.tag.toUpperCase()).join(', ')} | ${s.meta.illustrative ? '**yes**' : 'no'} | ${cell(s.meta.note ?? '')} |`);
  }
  add('', 'Worlds not listed here (Titan, the small moons, the other dwarf planets, asteroids and comets) have no map: the app draws them with generated surfaces, all marked illustrative. Titan needs none from orbit, since its surface is hidden by haze.', '');

  // ---------------------------------------------------------------- sources
  add('## Sources', '', `Terms were read on the publishers' own sites on ${TERMS_CHECKED}; the summaries under "Terms of use" below are plain-language summaries, not legal advice.`, '');
  for (const s of SOURCES) {
    const users = usedBy.get(s.id) ?? [];
    if (!users.length) continue;
    const row = sources?.[s.id] ?? {};
    const lic = LICENCES[s.licence];
    add(`### ${s.title}`, '',
      `- **Used for:** ${users.map((r) => layerTitle(r.body, r.layer)).join('; ')}`,
      `- **Creator:** ${s.creator}`,
      `- **Address:** ${s.page}`,
      `- **File:** ${s.url}${row.bytes ? ` (${(row.bytes / 1e6).toFixed(1)} MB${row.width ? `, ${row.width} x ${row.height} pixels` : ''})` : ''}`,
      `- **Licence or terms:** ${lic.name}. ${lic.url}`,
      `- **Credit line:** ${s.credit}`,
      `- **Retrieved:** ${day(row.retrieved)}`);
    for (const r of users) {
      const side = sides[`${r.body}.${r.layer}`];
      add(`- **What was changed** (${layerTitle(r.body, r.layer)}):`);
      if (!side) { add('  - not built yet'); continue; }
      for (const c of side.changes ?? []) add(`  - ${c}`);
      add(`  - saved as ${r.layer === 'rings' ? 'PNG' : 'JPEG'} at ${side.levels.map((l) => `${l.w} x ${l.h}`).join(', ')}`);
      add(`- **Longitude system** (${layerTitle(r.body, r.layer)}): ${r.system}${side.geo?.how ? ` Left edge of the source: ${side.geo.lonLeft != null ? `${side.geo.lonLeft}°, ` : ''}${side.geo.how}.` : ''}`);
    }
    add('');
  }

  // ---------------------------------------------------------------- terms
  add('## Terms of use', '');
  const usedLic = new Set(SOURCES.filter((s) => usedBy.has(s.id)).map((s) => s.licence));
  for (const [key, lic] of Object.entries(LICENCES)) {
    if (!usedLic.has(key)) continue;
    add(`### ${lic.name}`, '', `${lic.url} (read ${TERMS_CHECKED})`, '', lic.summary, '');
  }

  // ---------------------------------------------------------------- orientation checks
  add('## Orientation checks', '',
    'The classic mistake with planetary maps is one that is mirrored east-west or turned by 180° of longitude, because sources disagree on both. Every processed map is therefore tested against named landmarks at their coordinates in the IAU / USGS Gazetteer (the number after a name is the Gazetteer\'s feature number). A landmark is "found" when its measurement reaches the value needed. A map passes only if every landmark is found where it should be **and** each wrong orientation (mirrored, turned 180°, both, upside down) loses at least one landmark. A map that fails is not packed into the full edition.', '',
    'Measurements are differences on the processed map: brightness on a 0 to 255 scale (for height maps, the same scale of elevation), colour as a share of brightness, or the strength of the brightness step around a crater rim. "Largest wrong" is the largest value any wrong orientation gives for that landmark.', '',
    '| Map | Landmark | Where (lat, east lon) | Measured | Needed | Largest wrong | Result |', '|---|---|---|---|---|---|---|');
  const explained = [];
  let rings = null;
  for (const r of RECIPES) {
    const s = sides[`${r.body}.${r.layer}`];
    const c = s?.check;
    if (!c) continue;
    if (c.kind === 'rings') { rings = c; continue; }
    if (c.explain) explained.push([layerTitle(r.body, r.layer), c.explain]);
    if (c.kind !== 'landmarks') continue;
    for (const l of c.landmarks) {
      const wrong = Object.entries(l.values).filter(([h]) => h !== 'correct').map(([, v]) => v);
      add(`| ${layerTitle(r.body, r.layer)} | ${cell(l.name)}${l.gazetteer ? ` (${l.gazetteer})` : ''} | ${cell(l.where)} | ${num(l.values.correct)} | ${l.min} | ${wrong.length ? num(Math.max(...wrong)) : 'n/a'} | ${l.found ? 'found' : '**missing**'} |`);
    }
    const rej = Object.entries(c.rejected ?? {}).map(([h, name]) => `${HYP_NAMES[h] ?? h}: ${name ? `rejected by "${cell(name)}"` : '**not rejected**'}`).join('; ');
    add(`| ${layerTitle(r.body, r.layer)} | **${c.pass ? 'PASS' : 'FAIL'}** | | | | | ${cell(rej)} |`);
  }
  if (explained.length) {
    add('', 'Maps with nothing fixed to test, or only part of the test:', '');
    for (const [name, text] of explained) add(`- **${name}:** ${text}`);
  }
  if (rings) {
    add('', '### Saturn\'s rings', '',
      `The ring map is a strip along radius. Its scale was measured from two sharp edges (${rings.fittedOn.join(' and ')}) and the other known features were then compared with it: ${rings.kmPerPixel} km per pixel at 8K, inner edge of the strip ${rings.innerKm} km and outer edge ${rings.outerKm} km from Saturn's centre. Allowed error ${rings.toleranceKm} km: **${rings.pass ? 'PASS' : 'FAIL'}**.`, '',
      '| Feature | Known radius (km) | Radius in the map (km) | Difference (km) | Located by |', '|---|---|---|---|---|');
    for (const x of rings.residuals) add(`| ${x.name} | ${x.knownKm} | ${x.mapKm} | ${x.residualKm > 0 ? '+' : ''}${x.residualKm} | ${x.locatedBy} |`);
  }

  // ---------------------------------------------------------------- not used
  add('', '## Considered and not used', '');
  for (const n of NOT_USED) add(`- **${n.what}:** ${n.why}`);
  add('');
  writeFileSync(join(root, 'docs', 'MAP-CREDITS.md'), out.join('\n'));
}
