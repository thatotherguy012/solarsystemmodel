// What in the Scenic look's picture of a world is real and what is not (brief ground rule 2: never pass invention
// off as data). The inspector shows the result: an "illustrative" badge with the reasons in plain words, and the
// credits of the maps in use.
import { getBodyFrame } from '../sim/ephemeris.js';
import { surfaceProvenance } from '../data/surfaces.js';
import { rotationSupplement } from '../astro/rotation.js';
import { atmosphereOf } from '../data/atmospheres.js';
import { RING_ILLUSTRATIVE_NOTE } from '../scene/scenic/rings.js';

/**
 * @param {Object} body catalog descriptor
 * @param {{maps:{has:Function, info:Function}, sun?:{surfaceInfo:Function}}} scenic the scenic module (app.view.scenic)
 * @param {number} jd
 * @returns {{illustrative:boolean, reasons:string[], real:string[], credits:string[]}}
 *   reasons: what is invented; real: what is measured or photographed; credits: map credit lines
 */
export function scenicProvenance(body, scenic, jd) {
  const maps = scenic?.maps;
  const id = body.id;
  const reasons = [], real = [], credits = [];
  const layer = (name) => maps?.info(id, name) ?? null;
  const credit = (name) => { const c = layer(name)?.credit; if (c && !credits.includes(c)) credits.push(c); };

  if (body.type === 'star') {
    const info = scenic?.sun?.surfaceInfo?.();
    if (info?.illustrative) reasons.push(info.note);
    real.push('Size, limb darkening and brightness are physical.');
    credit('color');
    return { illustrative: reasons.length > 0, reasons, real, credits };
  }

  const radar = id === 'venus' && scenic?.venusRadar?.() && layer('radar');
  const color = radar || layer('color');
  const p = surfaceProvenance(body, { hasColorMap: !!color, mapIllustrative: !!color?.illustrative, hasClouds: !!layer('clouds') });
  if (color) {
    if (color.illustrative && color.note) reasons.push(color.note);
    else if (color.illustrative) reasons.push(...p.reasons.slice(0, 1));
    else real.push(`Surface: a real map${color.note ? ` (${color.note})` : ''}.`);
    credit(radar ? 'radar' : 'color');
    if (radar) reasons.push('Radar view: this is not what the eye would see. Venus is permanently covered by cloud.');
    // reasons other than the map itself (shape, clouds)
    for (const r of p.reasons) if (!/^The map of this world/.test(r) && !reasons.includes(r)) reasons.push(r);
  } else reasons.push(...p.reasons);
  for (const name of ['night', 'clouds', 'spec', 'height', 'rings']) {
    const L = layer(name);
    if (!L) continue;
    credit(name);
    if (L.illustrative && L.note && !reasons.includes(L.note)) reasons.push(L.note);
  }

  // rings
  if (body.rings) {
    if (layer('rings')) real.push('Rings: a real brightness and transparency profile.');
    else reasons.push(RING_ILLUSTRATIVE_NOTE);
  }

  // orientation
  const frame = getBodyFrame(id, jd);
  if (frame?.illustrative) {
    const sup = rotationSupplement(id);
    if (frame.kind === 'pole-only') reasons.push('Orientation: the spin axis and period are published, but which side faces where is made up.');
    else if (sup?.chaotic) reasons.push('Orientation is made up: this world tumbles chaotically, so its real orientation on a given date cannot be predicted.');
    else if (sup?.periodHours || body.rotationHours) reasons.push('Orientation is made up: the spin period is known, but no pole or prime meridian has been published, so the axis and the side facing you are invented.');
    else reasons.push('Orientation is made up: nothing is known about how this world spins.');
  } else real.push('Rotation: the IAU pole and prime meridian, so the right side faces you on any date.');

  const air = atmosphereOf(id);
  if (air) real.push('Atmosphere: computed from measured gas and haze properties (sources in the data file).');
  if (body.radiusSource === 'estimated') reasons.push('Size is an estimate from brightness.');

  return { illustrative: reasons.length > 0, reasons, real, credits };
}
