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
  const notes = mapCreditGroups().flatMap((g) => g.entries).filter((e) => e.note)
    .map((e) => `<li><b>${esc(e.body === 'sky' ? 'Sky' : nameOf(e.body))}${e.layer === 'color' ? '' : `, ${LAYER_NAMES[e.layer] ?? e.layer}`}</b>: ${esc(e.note)}</li>`).join('');
  return `<p>The maps in this edition, with their makers. Full titles, addresses, licence terms, retrieval dates and what was changed are in <code>docs/MAP-CREDITS.md</code>.</p>
    <ul class="credits">${rows}</ul>
    ${notes ? `<p><b>What is not real in these maps</b> (also marked “illustrative” in the inspector):</p><ul class="credits">${notes}</ul>` : ''}`;
}
