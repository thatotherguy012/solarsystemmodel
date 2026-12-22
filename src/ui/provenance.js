// What in the Scenic look's picture of a world is real and what is not (brief ground rule 2: never pass invention
// off as data). The inspector shows the result: an "illustrative" badge with the reasons in plain words, and the
// credits of the maps in use.
import { getBodyFrame, getBody, getPosition, moonsOf } from '../sim/ephemeris.js';
import { coverOf, SUN_RADIUS_AU } from '../scene/scenic/exposure.js';
import { AU_KM } from '../astro/constants.js';
import { surfaceProvenance } from '../data/surfaces.js';
import { rotationSupplement, hasSpinCorrection } from '../astro/rotation.js';
import { atmosphereOf } from '../data/atmospheres.js';
import { RING_ILLUSTRATIVE_NOTE } from '../scene/scenic/rings.js';

/**
 * @param {Object} body catalog descriptor
 * @param {{maps:{has:Function, info:Function}, sun?:{surfaceInfo:Function}}} scenic the scenic module (app.view.scenic)
 * @param {number} jd
 * @returns {{illustrative:boolean, reasons:string[], real:string[], credits:string[]}}
 *   reasons: what is invented; real: what is measured or photographed; credits: map credit lines
 */
/**
 * Is this world in another world's shadow at `jd`? The share of the Sun's disc hidden from its centre by its planet,
 * its moons or its sister moons, and by which: { by: name, cover: 0..1 } for the largest cover above 2 %, else null.
 * (A moon inside its planet's shadow is drawn black, as it is; without a word about it that looks like a fault.)
 */
export function shadowNow(body, jd) {
  if (!body || body.type === 'star') return null;
  const B = getPosition(body.id, jd);
  const dSun = Math.hypot(B[0], B[1], B[2]);
  if (!(dSun > 0)) return null;
  const rs = Math.asin(Math.min(1, SUN_RADIUS_AU / dSun));
  const ids = new Set(moonsOf(body.id));
  if (body.parent && body.parent !== 'sun') { ids.add(body.parent); for (const m of moonsOf(body.parent)) ids.add(m); }
  ids.delete(body.id);
  let best = null;
  for (const id of ids) {
    const c = getBody(id);
    if (!c) continue;
    const C = getPosition(id, jd);
    const v = [C[0] - B[0], C[1] - B[1], C[2] - B[2]];
    const d = Math.hypot(v[0], v[1], v[2]);
    if (!(d > 0) || d >= dSun) continue;
    const cos = -(v[0] * B[0] + v[1] * B[1] + v[2] * B[2]) / (d * dSun);
    // (coverOf gives the share of the Sun's disc still showing)
    const cover = 1 - coverOf(rs, Math.asin(Math.min(1, c.radiusKm / AU_KM / d)), Math.acos(Math.max(-1, Math.min(1, cos)))).fraction;
    if (cover > 0.02 && (!best || cover > best.cover)) best = { by: c.name, cover };
  }
  return best;
}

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
    else {
      real.push(`Surface: a real map.${color.note ? ` ${color.note}` : ''}`);
      // a real map with a part nobody has photographed: that part is invention, and the world is marked for it
      if (Number.isFinite(color.coverage) && color.coverage < 0.95) reasons.push(`${Math.round((1 - color.coverage) * 100)}% of this world has never been photographed. That part of the map is a smooth fill, not data.`);
    }
    credit(radar ? 'radar' : 'color');
    if (radar) reasons.push('Radar view: this is not what the eye would see. Venus is permanently covered by cloud.');
    // reasons other than the map itself (shape, clouds)
    // (the cloud layer's own note, added below, says the same as the general cloud line: keep one)
    const cloudsNoted = !!(layer('clouds')?.illustrative && layer('clouds')?.note);
    for (const r of p.reasons) if (!/^The map of this world/.test(r) && !(cloudsNoted && /^Clouds are one fixed pattern/.test(r)) && !reasons.includes(r)) reasons.push(r);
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
    else reasons.push('Orientation is made up: this app has no measurement of how this world spins.');
  } else if (hasSpinCorrection(id)) {
    // these moons keep one face to their planet; the IAU rate drifts off their real orbit, so the turn follows the orbit
    real.push("Rotation: real axis, and the turn is tied to this moon's own orbit so that it keeps one face to its planet on any date. Over a century or two that runs a few degrees away from the official map longitudes.");
  } else real.push('Rotation: real. It turns on its measured axis at its measured rate, so the right side faces you on any date.');

  const air = atmosphereOf(id);
  if (air) {
    // (a record's `estimated` names what in it is not from a published measurement: said here, not passed off as data)
    real.push(air.estimated
      ? `Air glow: worked out from published measurements of this world's gases and haze, except ${air.estimated}, which is an estimate.`
      : "Air glow: worked out from published measurements of this world's gases and haze.");
  }
  if (body.radiusSource === 'estimated') reasons.push('Size is an estimate from brightness.');

  return { illustrative: reasons.length > 0, reasons, real, credits };
}
