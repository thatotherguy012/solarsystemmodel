// Map credits for Help and the inspector (brief ground rule 6: respect licences, show the credits in Help).
//
// The full edition's maps come from the sources listed in docs/MAP-CREDITS.md. Each packed layer carries a short
// credit line, an `illustrative` flag and a note in the manifest (maps/manifest.json, inlined into the page), so the
// app can show them without reading a file. The light edition has no maps and says so.
import { MAP_MANIFEST, EDITION } from '../edition.js';
import { esc } from './format.js';

const LAYER_NAMES = {
  color: 'surface', night: 'city lights', clouds: 'clouds', spec: 'water mask', height: 'heights', rings: 'rings',
  radar: 'radar surface', milkyway: 'Milky Way',
};

/** [{ credit, entries: [{ body, layer, illustrative, note }] }] grouped by credit line, in manifest order. */
export function mapCreditGroups(manifest = MAP_MANIFEST) {
  const groups = new Map();
  for (const [body, layers] of Object.entries(manifest?.maps ?? {})) {
    for (const [layer, rec] of Object.entries(layers)) {
      const credit = rec.credit || 'Source not recorded';
      if (!groups.has(credit)) groups.set(credit, []);
      groups.get(credit).push({ body, layer, illustrative: !!rec.illustrative, note: rec.note || '' });
    }
  }
  return [...groups].map(([credit, entries]) => ({ credit, entries }));
}

/** The record of one layer ({ credit, illustrative, note, levels, ... }) or null. */
export function mapLayerInfo(body, layer, manifest = MAP_MANIFEST) {
  return manifest?.maps?.[body]?.[layer] ?? null;
}

/**
 * HTML for the Help dialog's credits section.
 * @param {(id:string)=>string} nameOf display name of a body id
 */
export function mapCreditsHtml(nameOf = (id) => id) {
  if (EDITION !== 'full' || !MAP_MANIFEST) {
    return '<p>This is the <b>light edition</b>: it contains no images. Every world is drawn from its measured size, colour and rotation, with a generated surface where one is shown. The <b>full edition</b> adds real maps from NASA, the USGS and others.</p>';
  }
  const label = (e) => `${esc(e.body === 'sky' ? 'Sky' : nameOf(e.body))}${e.layer === 'color' ? '' : ` (${LAYER_NAMES[e.layer] ?? e.layer})`}${e.illustrative ? ' <span class="badge badge-warn" title="' + esc(e.note || 'Partly or wholly not from observation') + '">illustrative</span>' : ''}`;
  const rows = mapCreditGroups().map((g) => `<li><b>${esc(g.credit)}</b><br><span class="muted">${g.entries.map(label).join(' · ')}</span></li>`).join('');
  // Help lists what is not real in the PICTURES. Notes about how heights or water masks are stored, and the
  // pipeline's own cross-references, stay in MAP-CREDITS.md.
  const PICTURE_LAYERS = new Set(['color', 'radar', 'clouds', 'night', 'rings', 'milkyway']);
  const plain = (note) => note.replace(/\s*\(see the ring check\)/, '').replace(/\s*Brightness is compressed to fit 8 bits:[^.]*\./, ' Its brightness is compressed to fit the picture format.').trim();
  const notes = mapCreditGroups().flatMap((g) => g.entries).filter((e) => e.note && PICTURE_LAYERS.has(e.layer)).map((e) => ({ ...e, note: plain(e.note) }))
    .map((e) => `<li><b>${esc(e.body === 'sky' ? 'Sky' : nameOf(e.body))}${e.layer === 'color' ? '' : `, ${LAYER_NAMES[e.layer] ?? e.layer}`}</b>: ${esc(e.note)}</li>`).join('');
  return `<p>The maps in this edition, with their makers. Full titles, addresses, licence terms, retrieval dates and what was changed are in the file <code>MAP-CREDITS.md</code>, in the same folder as this page.</p>
    <p><b>If you publish a picture made here</b> (a saved view, a screenshot): one that shows Venus's clouds, Earth's clouds, Jupiter, Saturn, Uranus or Neptune must carry the credit <b>“Solar System Scope, CC BY 4.0”</b>. Those maps are from <a href="https://www.solarsystemscope.com/textures/" target="_blank" rel="noopener">solarsystemscope.com/textures</a> under the <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">Creative Commons Attribution 4.0 licence</a>, resized and in places recoloured here. The NASA and USGS maps are free to use; a credit line as listed below is the custom.</p>
    <ul class="credits">${rows}</ul>
    ${notes ? `<p><b>What is not real in these maps</b> (also marked “illustrative” in the inspector):</p><ul class="credits">${notes}</ul>` : ''}`;
}
