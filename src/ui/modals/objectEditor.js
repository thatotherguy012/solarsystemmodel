// Object editor modal: create/edit custom objects. Simple mode shows name, type, colour, drive, starting location
// (a body, or "Click on map") and notes, with the full motion / route editor under "Advanced"; Full mode shows
// everything. Motion kinds: orbit / co-located / Lagrange / fixed / route; routes have per-leg profiles (torch
// rendezvous / intercept, ballistic, brachistochrone, linear) and keep course-change waypoints made by commands. §8, v3.
import { AU_KM, DEG, G0_M_S2, auDay2ToMS2, auDayToKmS } from '../../astro/constants.js';
import { formatJd, parseDateToJd } from '../../astro/time.js';
import { periodDays } from '../../astro/kepler.js';
import { vdist } from '../../astro/vec3.js';
import { store, newId, upsertObject, selectAndFocus } from '../../sim/store.js';
import { getBody, equatorialPlane, getPosition } from '../../sim/ephemeris.js';
import {
  OBJECT_TYPES, TYPE_GLYPHS, DRIVE_TYPES, DEFAULT_ACCEL_G, resolveRoute, positionOf, muOf, nameOf, nameOfStop, idExists,
  driveOf, isWaypoint, isHold, isKeptPlace, legSpec, problemOf, motionLost, hasKeptParent, keptPlaceLost, motionSummary, isJoined,
} from '../../sim/custom.js';
import { groupsNow, staysOf, FLEET_SHIPS, problemAfter } from '../../sim/fleets.js';
import { newsText, changeFaction } from '../fleetUi.js';
import { onTrajectoryUpdate } from '../../sim/trajectory.js';
import { ballisticSummary, auditSummary, thrustSummary, stopGravity } from '../../sim/legPhysics.js';
import { openModal, confirmModal, h } from '../modal.js';
import { askDeleteObject } from '../deleteObject.js';
import { refPicker, FIXED_REF } from '../components.js';

/** In a draft: the stop is the kept place of a deleted object (see toDraft). */
const KEPT_REF = '__kept__';
/** stands for "what this stop was at is no longer in the story" where an id is expected (no object has it) */
const LOST_REF = '__lost__';
import { pickPlace, hasSolidSurface, placeText, normLon, worldName } from '../globePicker.js';
import { fmtKm, fmtDist, fmtKmS, fmtG, fmtDuration, fmtSpeedKmS, fmtAu, fmtMkm, esc } from '../format.js';
import { ballisticHtml, auditHtml, thrustHtml, flybysHtml, routeDeltaVHtml, fmtPct, passesThroughHtml, legWarningsHtml } from '../legInfo.js';

const PALETTE = ['#ff8a3d', '#e8d44d', '#4fd18b', '#5aa9ff', '#7fe3ff', '#b48cff', '#ff6b6b', '#ff7fd1', '#d6a35c', '#cfd6e0'];
const TYPE_COLORS = { ship: '#ff8a3d', fleet: '#4fd18b', station: '#5aa9ff', habitat: '#b48cff', base: '#ff6b6b', probe: '#7fe3ff', other: '#cfd6e0' };
const KIND_LABELS = { orbit: 'Orbit', colocated: 'Co-located', lagrange: 'Lagrange point', fixed: 'Fixed point', route: 'Route' };
/** Per-leg profile choices in the route editor: value -> [label, leg definition (null = route default)]. */
const LEG_CHOICES = {
  '': ['Route default', null],
  'thrust:rendezvous': ['Torch — rendezvous', { profile: 'thrust', mode: 'rendezvous' }],
  'thrust:intercept': ['Torch — intercept', { profile: 'thrust', mode: 'intercept' }],
  'ballistic:rendezvous': ['Ballistic', { profile: 'ballistic', mode: 'rendezvous' }],
  'ballistic:intercept': ['Ballistic — intercept', { profile: 'ballistic', mode: 'intercept' }],
  'brachistochrone:': ['Brachistochrone (straight line)', { profile: 'brachistochrone' }],
  'linear:': ['Linear', { profile: 'linear' }],
};
const legChoiceOf = (L) => (L?.profile ? `${L.profile}:${L.profile === 'thrust' || L.profile === 'ballistic' ? (L.mode === 'intercept' ? 'intercept' : 'rendezvous') : ''}` : '');

/** Orbit presets; `parent: '*'` applies to any body. */
const ORBIT_PRESETS = [
  { id: 'leo', label: 'LEO — 400 km altitude', parent: 'earth', altKm: 400 },
  { id: 'meo', label: 'MEO (GPS-like) — 20,200 km alt., equatorial', parent: 'earth', altKm: 20200, equatorial: true },
  { id: 'geo', label: 'Geostationary — a = 42,164 km, equatorial', parent: 'earth', aKm: 42164, equatorial: true },
  { id: 'lunar100', label: 'Low lunar orbit — 100 km', parent: 'moon', altKm: 100 },
  { id: 'nrho', label: 'Lunar high orbit — 10,000 km alt.', parent: 'moon', altKm: 10000 },
  { id: 'lmo', label: 'Low Mars orbit — 400 km', parent: 'mars', altKm: 400 },
  { id: 'areo', label: 'Areostationary — 17,032 km alt., equatorial', parent: 'mars', altKm: 17032, equatorial: true },
  { id: 'low', label: 'Low orbit — altitude 10% of radius', parent: '*', altFrac: 0.1 },
  { id: 'loweq', label: 'Low equatorial orbit — altitude 10% of radius', parent: '*', altFrac: 0.1, equatorial: true, needsPole: true },
  { id: 'high', label: 'High orbit — 10 radii', parent: '*', aFrac: 10 },
];
const LAGRANGE_PAIRS = [['sun', 'earth'], ['earth', 'moon'], ['sun', 'mars'], ['sun', 'jupiter']];

const jdStr = (jd) => (jd == null ? '' : formatJd(jd).replace(' UTC', ''));
const num = (v, d = 0) => { const x = parseFloat(v); return Number.isFinite(x) ? x : d; };

/** Default low-orbit altitude (km) about a body. */
const defaultAltKm = (id) => (id === 'earth' ? 400 : Math.round((getBody(id)?.radiusKm ?? 6371) * 0.1));

/**
 * Draft of a co-located motion. The place on the parent world (brief 2.1) is optional: latitude, longitude and
 * altitude are kept as the text of their fields, empty when not given. A place belongs to one world, so it is kept
 * only while the parent stays the same.
 */
function colocatedDraft(parent, label, prev = null) {
  const keep = prev && prev.parent === parent;
  return { parent, label, latStr: keep ? prev.latStr ?? '' : '', lonStr: keep ? prev.lonStr ?? '' : '', altStr: keep ? prev.altStr ?? '' : '' };
}

/**
 * Read the place fields of a co-located draft.
 * @returns {{errors:string[], place:{lat:number, lon:number, altM?:number}|null}} place is null when none is given
 */
function readPlace(c) {
  const errors = [];
  const latS = String(c.latStr ?? '').trim(), lonS = String(c.lonStr ?? '').trim(), altS = String(c.altStr ?? '').trim();
  if (!latS && !lonS && !altS) return { errors, place: null };
  const lat = Number(latS), lon = Number(lonS), altM = Number(altS);
  if (!latS || !lonS) errors.push(altS && !latS && !lonS ? 'An altitude needs a latitude and a longitude too.' : 'Give both a latitude and a longitude, or leave both empty.');
  if (latS && !(lat >= -90 && lat <= 90)) errors.push('Latitude must be a number from -90 to 90 (north is positive).');
  if (lonS && !(lon >= -360 && lon <= 360)) errors.push('Longitude must be a number of degrees east, from 0 to 360.');
  // the height of the ground there, not of something flying: from the deepest basin to the tallest mountain known
  if (altS && !(altM >= -12000 && altM <= 30000)) errors.push('Height of the ground must be a number of metres from -12000 to 30000 (Olympus Mons is 21,229). For something high above a world, make it a station in orbit instead.');
  if (errors.length) return { errors, place: null };
  return { errors, place: { lat, lon: normLon(lon), ...(altS ? { altM } : {}) } };
}

/** Build an editable draft from an object (or defaults). */
function toDraft(o, s) {
  const sel = s.selection && getBody(s.selection) && s.selection !== 'sun' ? s.selection : 'earth';
  const base = o ?? {
    id: newId(), name: '', type: 'ship', color: TYPE_COLORS.ship, notes: '', tags: [], existsFromJd: null, existsUntilJd: null,
    showPath: true, motion: null,
  };
  const drive = o ? driveOf(o) : { kind: 'torch', accelG: DEFAULT_ACCEL_G };
  const d = {
    isNew: !o, id: base.id, name: base.name, type: base.type, color: base.color, notes: base.notes ?? '',
    tagsStr: (base.tags || []).join(', '), fromStr: jdStr(base.existsFromJd), untilStr: jdStr(base.existsUntilJd),
    showPath: base.showPath !== false, kind: base.motion?.kind ?? 'orbit',
    driveKind: drive ? drive.kind : 'none', driveAccel: String(drive?.kind === 'torch' ? +drive.accelG.toPrecision(4) : DEFAULT_ACCEL_G),
    orbit: { parent: sel, aKm: '', altKm: '', e: '0', iDeg: '0', omDeg: '0', wDeg: '0', m0Deg: '0', epochStr: jdStr(s.jd) },
    colocated: colocatedDraft(sel, 'Surface'),
    lagrange: { primary: 'sun', secondary: 'earth', point: 'L2' },
    fixed: { x: '', y: '', z: '', unit: 'AU' },
    route: { profile: 'thrust', accelG: String(drive?.kind === 'torch' ? +drive.accelG.toPrecision(4) : DEFAULT_ACCEL_G), stops: [
      { ref: 'earth', x: '', y: '', z: '', arriveStr: '', departStr: jdStr(s.jd), parkAltStr: '', flyby: false, leg: '' },
      { ref: 'mars', x: '', y: '', z: '', arriveStr: '', departStr: '', parkAltStr: '', flyby: false, leg: '' },
    ] },
  };
  const R = getBody(sel)?.radiusKm ?? 6371;
  d.orbit.altKm = String(defaultAltKm(sel));
  d.orbit.aKm = String(Number(d.orbit.altKm) + R);
  const m = base.motion;
  if (m?.kind === 'orbit') {
    const Rp = getBody(m.parent)?.radiusKm ?? 0;
    d.orbit = { parent: m.parent, aKm: String(m.aKm), altKm: String(+(m.aKm - Rp).toFixed(3)), e: String(m.e ?? 0), iDeg: String(m.iDeg ?? 0),
      omDeg: String(m.omDeg ?? 0), wDeg: String(m.wDeg ?? 0), m0Deg: String(m.m0Deg ?? 0), epochStr: jdStr(m.epochJd),
      // (it keeps a fixed distance from the place of something deleted: kept as it is unless another is chosen)
      kept: hasKeptParent(m) && !motionLost(m) ? { parentMotion: m.parentMotion ?? null, parentWas: m.parentWas ?? null, parentKeptId: m.parentKeptId ?? null } : null,
      lostWas: m.parentWas ?? null };
  } else if (m?.kind === 'colocated') {
    const str = (v) => (Number.isFinite(v) ? String(v) : '');
    // (in a fleet from the beginning: it stays so unless another place is chosen)
    d.colocated = { joined: isJoined(m) ? m.parent : null, parent: m.parent, label: m.label ?? '', latStr: str(m.lat), lonStr: str(m.lon), altStr: str(m.altM), lostWas: m.parentWas ?? null };
  } else if (m?.kind === 'lagrange') d.lagrange = { primary: m.primary, secondary: m.secondary, point: m.point };
  else if (m?.kind === 'fixed') d.fixed = { x: String(m.x), y: String(m.y), z: String(m.z), unit: 'AU' };
  else if (m?.kind === 'route') {
    d.route = {
      profile: m.profile, accelG: m.accelG != null ? String(m.accelG) : '',
      stops: m.stops.map((st, i) => {
        // A kept place ("where Gateway Station was") is a stop like any other in the form: its leg, its dates and its
        // arrival are edited and solved as for a stop that still exists. (Kept as it was, a trip to it could be
        // edited into an arrival date that no longer fitted its own duration.)
        // (a kept place that cannot be worked out itself is a stop that has lost its place: it is shown as that, by
        // the name of what it was, and another place has to be chosen for it)
        // (the stays in a fleet, the place where it left one, and the rest of a trip it was on with one, are kept as they
        // are: they are changed with the fleet, not here)
        const before = m.stops[i - 1];
        if (isJoined(st) || st.left || (st.aborted ?? st).leg?.along || (before && isJoined(before) && st.arriveJd === before.departJd)) return { raw: structuredClone(st), departStr: st.departJd == null ? '' : jdStr(st.departJd) };
        const lost = keptPlaceLost(st);
        const kept = isKeptPlace(st) && !lost ? { motion: st.motion, was: st.was, keptId: st.keptId ?? null } : null;
        if (!kept && !lost && (isWaypoint(st) || isHold(st))) return { raw: structuredClone(st) };
        const flyby = !!st.flyby || (i > 0 && i < m.stops.length - 1 && st.arriveJd != null && st.arriveJd === st.departJd);
        const legThrust = (st.leg?.profile ?? m.profile) === 'thrust';
        const point = !kept && !lost && !st.ref;
        return {
          ref: kept ? KEPT_REF : lost ? null : st.ref ?? FIXED_REF, kept, lostWas: lost ? st.was ?? null : null,
          x: point ? String(st.x) : '', y: point ? String(st.y) : '', z: point ? String(st.z) : '',
          arriveStr: (st.solved && (m.profile === 'brachistochrone' && m.accelG && !st.leg)) || legThrust ? '' : jdStr(st.arriveJd), departStr: flyby ? '' : jdStr(st.departJd),
          atWorld: st.atWorld === true, savedRef: st.ref ?? null,
          parkAltStr: st.parkAltKm != null ? String(st.parkAltKm) : '', flyby,
          leg: legChoiceOf(st.leg), legAccel: st.leg?.accelG != null ? String(st.leg.accelG) : '',
        };
      }),
    };
  }
  return d;
}

/** Motion for a "starting location" chosen in Simple mode: a body / object, or a point. */
function applyLocation(d, loc) {
  if (loc.point) {
    d.kind = 'fixed';
    d.fixed = { x: String(+loc.point[0].toPrecision(8)), y: String(+loc.point[1].toPrecision(8)), z: String(+loc.point[2].toPrecision(8)), unit: 'AU' };
    return;
  }
  const id = loc.ref;
  const body = getBody(id);
  const prev = d.kind === 'colocated' ? d.colocated : null;
  if (d.type === 'base') { d.kind = 'colocated'; d.colocated = colocatedDraft(id, 'Surface', prev); return; }
  if (!body) { d.kind = 'colocated'; d.colocated = colocatedDraft(id, 'Docked', prev); return; }
  if (body.type === 'star') { d.kind = 'colocated'; d.colocated = colocatedDraft(id, 'Nearby', prev); return; }
  const alt = defaultAltKm(id);
  d.kind = 'orbit';
  d.orbit = { ...d.orbit, parent: id, altKm: String(alt), aKm: String(+(alt + body.radiusKm).toFixed(3)), e: '0', iDeg: '0', omDeg: '0', wDeg: '0', m0Deg: '0' };
}

/** Where the object is, for the Simple location field: { ref } | { point } | { note }. */
function locationOf(d, ctx) {
  if (d.kind === 'orbit') return { ref: d.orbit.parent };
  if (d.kind === 'colocated') return { ref: d.colocated.parent, ...(d.colocated.joined && d.colocated.joined === d.colocated.parent ? { note: `${d.type === 'fleet' ? 'With' : 'In'} ${nameOf(d.colocated.parent, ctx)}, from the beginning.` } : {}) };
  if (d.kind === 'fixed') return { point: true, note: `Point in space (${[d.fixed.x, d.fixed.y, d.fixed.z].map((v) => (+v).toFixed(3)).join(', ')}) ${d.fixed.unit}` };
  if (d.kind === 'lagrange') return { note: `Lagrange point ${d.lagrange.point} of ${nameOf(d.lagrange.primary)}–${nameOf(d.lagrange.secondary)} (change it under Advanced)` };
  return { note: `${tripWords(d, ctx)} (edit it under Advanced, or use the command bar)` };
}

/** "On a trip: Earth → where Gateway Station was → Mars." (the draft's stops, in words) */
function tripWords(d, ctx) {
  const names = d.route.stops.filter((st, i) => !(st.raw?.left && d.route.stops[i + 1])).map((st) => (isJoined(st.raw) ? `with ${nameOf(st.raw.ref, ctx)}` : st.raw ? nameOfStop(st.raw, ctx) : st.kept ? `where ${st.kept.was} was` : st.ref === FIXED_REF ? 'a point in space' : st.ref == null || (!getBody(st.ref) && !ctx.byId.has(st.ref)) ? 'something no longer in the story' : nameOf(st.ref, ctx)));
  return `On a trip: ${names.join(' → ')}.`;
}

/**
 * Open the editor.
 * @param {Object} app
 * @param {string|null} id object id to edit, or null for a new object
 * @param {Object} [prefill] partial draft overrides (used by the planner: { name, type, kind, route }); `__draft` restores
 *   a whole draft (after "Click on map")
 */
export function openObjectEditor(app, id = null, prefill = null) {
  const s = store.get();
  const existing = id ? s.ctx.byId.get(id) : null;
  let d;
  if (prefill?.__draft) d = prefill.__draft;
  else {
    d = toDraft(existing, s);
    if (prefill) Object.assign(d, prefill, { route: prefill.route ? { ...d.route, ...prefill.route } : d.route });
  }
  const simpleMode = s.detail !== 'full';
  // An object that is set aside is edited to put it right: the form opens on the part that is wrong (the section
  // with its motion and its stops open), says at the top what is wrong, and marks the place in words.
  const problem = existing && !prefill?.__draft ? problemOf(existing.id, s.ctx) : null;
  const advancedOpen = !simpleMode || !!prefill?.route || !!prefill?.__advancedOpen || !!problem;
  /** Is this id something that is no longer in the story? (An id that is there, or none at all, is not.) */
  const gone = (id) => id != null && id !== '' && id !== FIXED_REF && id !== KEPT_REF && !getBody(id) && !store.get().ctx.byId.has(id);
  /** "X, which is no longer in the story" / "something that is no longer in the story" */
  const goneText = (was) => (was ? `${was}, which is no longer in the story` : 'something that is no longer in the story');

  let asideLine = '';
  if (problem) {
    const what = (problem.short ?? problem.why).replace(/^it /, 'this object ');
    const lead = `Edit ${existing.name} and c`;
    const advice = problem.advice.startsWith(lead) ? `C${problem.advice.slice(lead.length)}` : problem.advice;
    const marked = problem.kind === 'missing' || problem.kind === 'self' ? ' The part to change is marked below.' : '';
    // (the second line takes its place as soon as the form, as it stands, could be worked out again: see runValidate)
    asideLine = `<div class="msg err" data-f="aside-why">⚠ Set aside: ${esc(what)}. ${esc(advice)}${marked}</div>
    <div class="msg ok" data-f="aside-cured" hidden>✓ With this change it can be worked out again. Save to keep it.</div>`;
  }
  const body = h(`<div class="editor">
    ${asideLine}
    <div class="form-grid">
      <label>Name<input data-k="name" maxlength="80" placeholder="e.g. ISV Kestrel"></label>
      <label>Type<select data-k="type">${OBJECT_TYPES.map((t) => `<option value="${t}">${TYPE_GLYPHS[t]} ${t[0].toUpperCase() + t.slice(1)}</option>`).join('')}</select></label>
      <div class="field"><span class="field-label">Colour</span><div class="swatches">${PALETTE.map((c) => `<button type="button" class="swatch" data-color="${c}" style="background:${c}" title="Colour ${c}" aria-label="Colour ${c}"></button>`).join('')}<input type="color" data-k="color" title="Pick any colour" aria-label="Custom colour"></div><div class="muted small" data-f="colornote" hidden></div></div>
      ${s.factions.length ? `<label data-f="factionfield">Faction<select data-f="faction"><option value="">In no faction</option>${s.factions.map((f) => `<option value="${esc(f.id)}">${esc(f.name)}</option>`).join('')}</select></label>` : ''}
      <div class="field" data-f="driveField"><span class="field-label">Drive</span><div class="inline">
        <select data-k="driveKind" aria-label="Drive kind"><option value="torch">Torch (constant thrust)</option><option value="coast">Coast (ballistic burns)</option><option value="none">None</option></select>
        <span data-f="accelWrap" class="inline"><input data-k="driveAccel" class="mono short" inputmode="decimal" aria-label="Acceleration in g" title="Torch acceleration in g (9.81 m/s²)"> g</span></div></div>
    </div>
    ${simpleMode ? `<div class="form-grid">
      <div class="field wide-field"><span class="field-label" data-f="loclabel">Starting location</span><div class="inline" data-f="locrow"><div data-f="loc"></div>
        <button type="button" class="btn small" data-f="mapbtn" title="Close this form, click a body or a point on the ecliptic in the 3D view, and come back">Click on map</button></div>
        <div class="inline trip-place" data-f="triprow" hidden><span data-f="triptext"></span>
          <button type="button" class="btn small" data-f="replacetrip" title="Give it a place of its own instead of the trip. Nothing changes until you choose a place and save, and saving asks first.">Replace the trip with a place…</button></div>
        <div class="muted small" data-f="locnote"></div>
        <div class="inline simple-place" data-f="simpleplace" hidden><span data-f="placetext"></span>
          <button type="button" class="btn small" data-f="pickglobe-simple" title="Close this form, click the place on the globe, and come back">Pick on globe</button></div></div>
    </div>` : ''}
    <label class="block">Notes<textarea data-k="notes" rows="2" placeholder="Free text"></textarea></label>
    <details class="advanced" data-f="advanced" ${advancedOpen ? 'open' : ''}><summary>${simpleMode ? 'Advanced: motion, route editor, tags, existence window' : 'Motion, route, tags, existence window'}</summary>
      <div class="form-grid">
        <label>Tags <span class="muted">(comma-separated)</span><input data-k="tagsStr" placeholder="Navy, Act 2"></label>
        <label>Exists from <span class="muted">(optional, UTC)</span><input data-k="fromStr" class="mono" placeholder="YYYY-MM-DD"></label>
        <label>Exists until <span class="muted">(optional)</span><input data-k="untilStr" class="mono" placeholder="YYYY-MM-DD"></label>
        <label class="check"><input type="checkbox" data-k="showPath"> Show route path</label>
      </div>
      <div class="section-title">Motion</div>
      <div class="tabs kind-tabs" role="tablist">${Object.entries(KIND_LABELS).map(([k, l]) => `<button type="button" role="tab" class="tab" data-kind="${k}">${l}</button>`).join('')}</div>
      <div class="kind-body" data-f="kind"></div>
    </details>
    <div class="summary" data-f="summary" aria-live="polite"></div>
  </div>`);
  if (!simpleMode) body.querySelector('[data-f=advanced]').classList.add('flat');
  const foot = h(`<div class="btn-row">
    ${existing ? '<button class="btn danger" data-a="delete" title="Delete this object. What depends on it is named first, and Undo brings it back.">Delete</button>' : ''}
    <span class="spacer"></span>
    <button class="btn" data-a="cancel">Cancel</button>
    <button class="btn primary" data-a="save">${existing ? 'Save' : 'Create'}</button>
  </div>`);
  // N-body legs / audits finishing in the background refresh the summary while the editor is open
  let unsubTraj = () => {};
  const modal = openModal({ title: existing ? `Edit — ${existing.name}` : 'New object', body, footer: foot, wide: true, onClose: () => unsubTraj() });
  unsubTraj = onTrajectoryUpdate(() => { if (d.kind === 'route') runValidate(); });

  // ---- general fields
  const q = (sel) => body.querySelector(sel);
  const renderDrive = () => {
    q('[data-f=driveField]').hidden = !DRIVE_TYPES.has(d.type);
    q('[data-f=accelWrap]').hidden = d.driveKind !== 'torch';
  };
  for (const inp of body.querySelectorAll('.form-grid [data-k], textarea[data-k]')) {
    const k = inp.dataset.k;
    if (inp.type === 'checkbox') inp.checked = !!d[k]; else inp.value = d[k] ?? '';
    inp.addEventListener('input', () => {
      d[k] = inp.type === 'checkbox' ? inp.checked : inp.value;
      if (k === 'type' && d.isNew && PALETTE.includes(d.color)) { d.color = TYPE_COLORS[d.type]; q('[data-k=color]').value = d.color; markSwatch(); }
      if (k === 'type' && d.isNew && simpleMode && (d.kind === 'orbit' || d.kind === 'colocated')) { applyLocation(d, { ref: d.kind === 'orbit' ? d.orbit.parent : d.colocated.parent }); renderKind(); }
      if (k === 'color') markSwatch();
      if (k === 'type' || k === 'driveKind') renderDrive();
      validate();
    });
    if (inp.type === 'checkbox' || inp.tagName === 'SELECT') inp.addEventListener('change', () => { d[k] = inp.type === 'checkbox' ? inp.checked : inp.value; renderDrive(); validate(); });
  }
  renderDrive();
  // ---- faction: its colour goes before the object's own, which is kept
  const fac = q('[data-f=faction]'), groups = groupsNow(s), fleetId = existing ? groups.fleetOf(existing.id) : null, inFleet = !!fleetId && existing.type !== 'fleet';
  if (d.faction === undefined) d.faction = existing ? groups.factionOf(existing.id) : s.filter?.kind === 'faction' ? s.filter.id : null;
  const renderFaction = () => {
    const f = s.factions.find((x) => x.id === d.faction), note = q('[data-f=colornote]');
    note.hidden = !f;
    if (f) note.textContent = `In ${f.name} it is drawn in the faction's colour. Its own, chosen here, comes back when it leaves.`;
  };
  if (fac) {
    fac.value = d.faction ?? '';
    fac.disabled = inFleet;
    if (inFleet) fac.title = `A ship in a fleet has the fleet's faction. Detach it from ${nameOf(fleetId, s.ctx)} to give it another.`;
    fac.addEventListener('change', () => { d.faction = fac.value || null; renderFaction(); });
  }
  renderFaction();
  const markSwatch = () => { for (const sw of body.querySelectorAll('.swatch')) sw.classList.toggle('on', sw.dataset.color.toLowerCase() === d.color.toLowerCase()); };
  body.querySelector('.swatches').addEventListener('click', (ev) => {
    const sw = ev.target.closest('.swatch');
    if (!sw) return;
    d.color = sw.dataset.color;
    q('[data-k=color]').value = d.color;
    markSwatch();
  });
  markSwatch();

  // ---- Simple: starting location
  let locPicker = null;
  // Something that has a trip is not somewhere to be "started from": the field says the trip in words, and the list
  // of places is only shown when he asks to replace the trip. (An empty "Starting location" list above a trip with a
  // broken stop looked like the thing to fill in; choosing Mars there threw the whole trip away without a word.)
  let replacingTrip = false;
  q('[data-f=replacetrip]')?.addEventListener('click', () => { replacingTrip = true; renderLocation(); q('[data-f=loc] select, [data-f=loc] input, [data-f=loc] button')?.focus(); });
  function renderLocation() {
    if (!simpleMode) return;
    const host = q('[data-f=loc]');
    const loc = locationOf(d, store.get().ctx);
    const onTrip = d.kind === 'route' && !replacingTrip;
    q('[data-f=locrow]').hidden = onTrip;
    q('[data-f=triprow]').hidden = !onTrip;
    q('[data-f=loclabel]').textContent = d.kind === 'route' ? (onTrip ? 'Where it is' : 'A place instead of the trip') : 'Starting location';
    if (onTrip) q('[data-f=triptext]').textContent = tripWords(d, store.get().ctx);
    if (!locPicker) {
      locPicker = refPicker({ value: loc.ref ?? null, excludeId: d.id, ariaLabel: 'Starting location', onChange: (v) => { applyLocation(d, { ref: v }); renderKind(); } });
      host.appendChild(locPicker.el);
    } else if (loc.ref && locPicker.value !== loc.ref) locPicker.value = loc.ref;
    else if (!loc.ref) locPicker.value = null;
    const lostAt = d.kind === 'orbit' ? (gone(d.orbit.parent) || (!d.orbit.parent && !d.orbit.kept && d.orbit.lostWas != null) ? d.orbit : null)
      : d.kind === 'colocated' ? (gone(d.colocated.parent) || (!d.colocated.parent && d.colocated.lostWas != null) ? d.colocated : null) : null;
    q('[data-f=locnote]').classList.toggle('lost-place', !!lostAt);
    q('[data-f=locnote]').textContent = d.kind === 'route' ? (onTrip ? 'Its stops and dates are under “Advanced” below.' : `Choose where it is. ${tripWords(d, store.get().ctx)} That trip is replaced by the place when you save.`)
      : lostAt ? `It was at ${goneText(lostAt.lostWas)}. Choose where it is now.` : loc.note ?? (d.kind === 'orbit' ? `Low orbit, ${fmtKm(num(d.orbit.altKm))} altitude (change it under Advanced)` : d.kind === 'colocated' ? `${d.colocated.label || 'At'} ${nameOf(d.colocated.parent, store.get().ctx)}` : '');
    // a place on the ground of that world (optional): say where it is, and offer the globe
    const onGround = d.kind === 'colocated' && hasSolidSurface(d.colocated.parent);
    q('[data-f=simpleplace]').hidden = !onGround;
    if (onGround) {
      const { place, errors } = readPlace(d.colocated);
      const world = worldName(d.colocated.parent, store.get().ctx);
      q('[data-f=placetext]').textContent = place ? `Place on ${world}: ${placeText(place.lat, place.lon)}.`
        : errors.length ? `The place on ${world} is not complete (see Advanced).` : `No place on ${world} chosen yet.`;
    }
  }
  /** "Pick on globe": hide the form, let the user click the place on the parent world, and come back with it filled in. */
  async function pickOnGlobe() {
    const draft = d;
    const world = d.colocated.parent;
    if (!hasSolidSurface(world)) return;
    const advancedWasOpen = !!q('[data-f=advanced]')?.open;
    modal.close();
    const pt = await pickPlace(app, world);
    if (pt) { draft.colocated.latStr = String(pt.lat); draft.colocated.lonStr = String(pt.lon); }
    openObjectEditor(app, existing ? existing.id : null, { __draft: draft, __advancedOpen: advancedWasOpen });
  }
  q('[data-f=pickglobe-simple]')?.addEventListener('click', pickOnGlobe);
  q('[data-f=mapbtn]')?.addEventListener('click', () => {
    const draft = d;
    const advancedWasOpen = !!q('[data-f=advanced]')?.open;
    modal.close();
    app.commands.startPlacing(d.name.trim() || 'the new object', (loc) => {
      // The object this form was editing has gone meanwhile (the story was replaced, say): the form does not come
      // back as a form for a new object, which would put a deleted thing back on Save without a word.
      if (existing && !store.get().ctx.byId.has(existing.id)) {
        app.toast(`${existing.name} is no longer in the story, so its form was not opened again.`, 'info', 7000);
        return;
      }
      if (loc) applyLocation(draft, loc);
      openObjectEditor(app, existing ? existing.id : null, { __draft: draft, __advancedOpen: advancedWasOpen });
    });
  });

  // ---- motion tabs
  const kindHost = q('[data-f=kind]');
  body.querySelector('.kind-tabs').addEventListener('click', (ev) => {
    const t = ev.target.closest('[data-kind]');
    if (!t) return;
    d.kind = t.dataset.kind;
    renderKind();
  });

  function field(label, key, obj, attrs = '') {
    return `<label>${label}<input data-m="${key}" value="${esc(obj[key])}" ${attrs}></label>`;
  }

  function bindInputs(obj) {
    for (const inp of kindHost.querySelectorAll('[data-m]')) {
      inp.addEventListener('input', () => {
        obj[inp.dataset.m] = inp.type === 'checkbox' ? inp.checked : inp.value;
        if (d.kind === 'orbit' && (inp.dataset.m === 'altKm' || inp.dataset.m === 'aKm')) syncAlt(inp.dataset.m);
        validate();
      });
    }
  }

  function syncAlt(changed) {
    const R = getBody(d.orbit.parent)?.radiusKm ?? 0;
    if (changed === 'altKm') {
      const a = num(d.orbit.altKm, NaN) + R;
      d.orbit.aKm = Number.isFinite(a) ? String(+a.toFixed(3)) : '';
      const el = kindHost.querySelector('[data-m=aKm]');
      if (el) el.value = d.orbit.aKm;
    } else {
      const alt = num(d.orbit.aKm, NaN) - R;
      d.orbit.altKm = Number.isFinite(alt) ? String(+alt.toFixed(3)) : '';
      const el = kindHost.querySelector('[data-m=altKm]');
      if (el) el.value = d.orbit.altKm;
    }
  }

  function renderKind() {
    for (const t of body.querySelectorAll('.kind-tabs .tab')) t.setAttribute('aria-selected', String(t.dataset.kind === d.kind));
    kindHost.innerHTML = '';
    if (d.kind === 'orbit') renderOrbit();
    else if (d.kind === 'colocated') renderColocated();
    else if (d.kind === 'lagrange') renderLagrange();
    else if (d.kind === 'fixed') renderFixed();
    else renderRoute();
    renderLocation();
    validate();
  }

  /** Under a "what is it at" list: the words that say what was there is gone (null: take them away). */
  function lostNote(wrap, text) {
    const host = wrap.querySelector('[data-f=parent]');
    host.querySelector('[data-f=lost-place]')?.remove();
    if (text) host.appendChild(h(`<div class="msg err small" data-f="lost-place">${esc(text)}</div>`));
  }

  function renderOrbit() {
    const o = d.orbit;
    const wrap = h(`<div>
      <div class="form-grid">
        <div class="field"><span class="field-label">Orbits</span><div data-f="parent"></div></div>
        <div class="field"><span class="field-label">Preset</span><div class="inline"><select data-f="preset" aria-label="Orbit preset"></select><button type="button" class="btn small" data-f="apply" title="Fill in the preset's altitude and plane">Apply</button></div></div>
        ${field('Altitude (km)', 'altKm', o, 'class="mono" inputmode="decimal"')}
        ${field('Semi-major axis a (km)', 'aKm', o, 'class="mono" inputmode="decimal"')}
        ${field('Eccentricity e', 'e', o, 'class="mono" inputmode="decimal"')}
        ${field('Inclination i (°, to ecliptic)', 'iDeg', o, 'class="mono"')}
        ${field('Asc. node Ω (°)', 'omDeg', o, 'class="mono"')}
        ${field('Arg. of periapsis ω (°)', 'wDeg', o, 'class="mono"')}
        ${field('Mean anomaly M₀ at epoch (°)', 'm0Deg', o, 'class="mono"')}
        ${field('Epoch (UTC)', 'epochStr', o, 'class="mono"')}
      </div>
      <p class="muted small">Angles are in the ecliptic J2000 frame relative to the parent. “Equatorial” presets set i/Ω to the parent's equator (IAU pole). A custom-object parent has no gravity: the object then keeps a fixed offset (formation flying).</p>
    </div>`);
    kindHost.appendChild(wrap);
    const picker = refPicker({ value: o.parent, excludeId: d.id, ariaLabel: 'Orbit parent', onChange: (v) => { o.parent = v; lostNote(wrap, null); syncAlt('altKm'); fillPresets(); renderLocation(); validate(); } });
    wrap.querySelector('[data-f=parent]').appendChild(picker.el);
    if (gone(o.parent) || (!o.parent && !o.kept && o.lostWas != null)) lostNote(wrap, `It went round ${goneText(o.lostWas)}. Choose what it orbits now.`);
    else if (o.parent === d.id) lostNote(wrap, 'It is set to go round itself. Choose what it orbits.');
    const presetSel = wrap.querySelector('[data-f=preset]');
    const fillPresets = () => {
      const pole = equatorialPlane(o.parent, store.get().jd);
      const list = ORBIT_PRESETS.filter((p) => (p.parent === o.parent || p.parent === '*') && (!p.needsPole || pole) && getBody(o.parent));
      presetSel.innerHTML = list.length ? list.map((p) => `<option value="${p.id}">${esc(p.label)}</option>`).join('') : '<option value="">(none for this parent)</option>';
    };
    fillPresets();
    wrap.querySelector('[data-f=apply]').addEventListener('click', () => {
      const p = ORBIT_PRESETS.find((x) => x.id === presetSel.value);
      const b = getBody(o.parent);
      if (!p || !b) return;
      const R = b.radiusKm;
      const a = p.aKm ?? (p.altKm != null ? R + p.altKm : p.altFrac != null ? R * (1 + p.altFrac) : R * p.aFrac);
      o.aKm = String(+a.toFixed(3));
      o.altKm = String(+(a - R).toFixed(3));
      o.e = '0';
      o.wDeg = '0';
      const pole = p.equatorial ? equatorialPlane(o.parent, store.get().jd) : null;
      o.iDeg = pole ? (pole.i / DEG).toFixed(4) : '0';
      o.omDeg = pole ? (pole.om / DEG).toFixed(4) : '0';
      renderKind();
    });
    bindInputs(o);
  }

  function renderColocated() {
    const c = d.colocated;
    const wrap = h(`<div><div class="form-grid">
      <div class="field"><span class="field-label">Located at</span><div data-f="parent"></div></div>
      <label>Label<select data-m="label">${['Surface', 'In orbit (unspecified)', 'Docked', 'Nearby'].map((x) => `<option ${x === c.label ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
    </div><p class="muted small">Shares the parent's position (a surface base, colony, or “in orbit somewhere”). Drawn just above the body so labels do not collide.</p>
    <div class="place-block" data-f="place"></div></div>`);
    kindHost.appendChild(wrap);
    const picker = refPicker({ value: c.parent, excludeId: d.id, ariaLabel: 'Parent', onChange: (v) => {
      // a place belongs to one world: it does not move to another parent
      if (v !== c.parent) { c.latStr = ''; c.lonStr = ''; c.altStr = ''; }
      c.parent = v; lostNote(wrap, null); renderPlace(); renderLocation(); validate();
    } });
    wrap.querySelector('[data-f=parent]').appendChild(picker.el);
    if (gone(c.parent) || (!c.parent && c.lostWas != null)) lostNote(wrap, `It was at ${goneText(c.lostWas)}. Choose where it is now.`);
    else if (c.parent === d.id) lostNote(wrap, 'It is placed at itself. Choose where it is.');
    wrap.querySelector('[data-m=label]').addEventListener('change', (ev) => { c.label = ev.target.value; renderLocation(); });
    // The place on the parent world (brief 2.1): only a natural body with solid ground has places to stand on.
    const placeHost = wrap.querySelector('[data-f=place]');
    function renderPlace() {
      if (!hasSolidSurface(c.parent)) { placeHost.innerHTML = ''; return; }
      const world = worldName(c.parent, store.get().ctx);
      placeHost.innerHTML = `<div class="section-title">Place on ${esc(world)} <span class="muted">(optional)</span></div>
        <div class="form-grid">
          <label title="Measured from the centre of the world, as on maps of Mars and the moons. On Earth this is up to 0.19 degrees (about 20 km) away from the latitude an atlas or a phone gives.">Latitude <span class="muted">(degrees, north positive)</span><input data-p="latStr" class="mono" inputmode="decimal" placeholder="e.g. 18.65" value="${esc(c.latStr)}"></label>
          <label>Longitude <span class="muted">(degrees east, 0 to 360)</span><input data-p="lonStr" class="mono" inputmode="decimal" placeholder="e.g. 226.2" value="${esc(c.lonStr)}"></label>
          <label title="How high the ground is at this place, above the world's mean surface. It thins the air there; the ground is still drawn level.">Height of the ground (m)<input data-p="altStr" class="mono" inputmode="decimal" placeholder="0" value="${esc(c.altStr)}"></label>
          <div class="field place-pick"><button type="button" class="btn small" data-f="pickglobe" title="Close this form, click the place on the globe, and come back">Pick on globe</button></div>
        </div>
        <p class="muted small">The place is used for drawing and for the view from it only. Trips still aim at ${esc(world)} itself, as before. Latitude is measured from the centre of the world; on Earth that is within 0.2° of an atlas latitude.</p>`;
      for (const inp of placeHost.querySelectorAll('[data-p]')) {
        inp.addEventListener('input', () => { c[inp.dataset.p] = inp.value; renderLocation(); validate(); });
      }
      placeHost.querySelector('[data-f=pickglobe]').addEventListener('click', pickOnGlobe);
    }
    renderPlace();
  }

  function renderLagrange() {
    const L = d.lagrange;
    const wrap = h(`<div>
      <div class="inline pairs">${LAGRANGE_PAIRS.map(([p, s2]) => `<button type="button" class="btn tiny" data-pair="${p},${s2}" title="Use the ${nameOf(p)}–${nameOf(s2)} pair">${nameOf(p)}–${nameOf(s2)}</button>`).join('')}</div>
      <div class="form-grid">
        <div class="field"><span class="field-label">Primary</span><div data-f="primary"></div></div>
        <div class="field"><span class="field-label">Secondary</span><div data-f="secondary"></div></div>
        <label>Point<select data-m="point">${['L1', 'L2', 'L3', 'L4', 'L5'].map((x) => `<option ${x === L.point ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
      </div>
      <p class="muted small">L1 between the bodies, L2 beyond the secondary, L3 opposite, L4 leads the secondary by 60°, L5 trails.</p></div>`);
    kindHost.appendChild(wrap);
    const pp = refPicker({ value: L.primary, includeCustom: false, ariaLabel: 'Primary', onChange: (v) => { L.primary = v; validate(); } });
    const sp = refPicker({ value: L.secondary, includeCustom: false, ariaLabel: 'Secondary', onChange: (v) => { L.secondary = v; validate(); } });
    wrap.querySelector('[data-f=primary]').appendChild(pp.el);
    wrap.querySelector('[data-f=secondary]').appendChild(sp.el);
    wrap.querySelector('[data-m=point]').addEventListener('change', (ev) => { L.point = ev.target.value; validate(); });
    wrap.querySelector('.pairs').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-pair]');
      if (!b) return;
      [L.primary, L.secondary] = b.dataset.pair.split(',');
      pp.value = L.primary; sp.value = L.secondary;
      validate();
    });
  }

  function renderFixed() {
    const f = d.fixed;
    const wrap = h(`<div><div class="form-grid">
      ${field('x', 'x', f, 'class="mono"')}${field('y', 'y', f, 'class="mono"')}${field('z', 'z', f, 'class="mono"')}
      <label>Unit<select data-m="unit"><option ${f.unit === 'AU' ? 'selected' : ''}>AU</option><option ${f.unit === 'km' ? 'selected' : ''}>km</option></select></label>
      <div class="field"><span class="field-label">Copy current position of</span><div class="inline"><div data-f="copy"></div><button type="button" class="btn small" data-f="copybtn" title="Copy that object's current position">Copy</button></div></div>
    </div><p class="muted small">Heliocentric ecliptic J2000 coordinates; the point does not move.</p></div>`);
    kindHost.appendChild(wrap);
    const cp = refPicker({ value: 'earth', excludeId: d.id, ariaLabel: 'Copy position from' });
    wrap.querySelector('[data-f=copy]').appendChild(cp.el);
    wrap.querySelector('[data-f=copybtn]').addEventListener('click', () => {
      const p = positionOf(cp.value, store.get().jd, store.get().ctx);
      if (!p) return;
      const k = f.unit === 'km' ? AU_KM : 1;
      f.x = String(+(p[0] * k).toPrecision(10)); f.y = String(+(p[1] * k).toPrecision(10)); f.z = String(+(p[2] * k).toPrecision(10));
      renderKind();
    });
    wrap.querySelector('[data-m=unit]').addEventListener('change', (ev) => {
      const to = ev.target.value;
      if (to !== f.unit) {
        const k = to === 'km' ? AU_KM : 1 / AU_KM;
        for (const c of ['x', 'y', 'z']) if (f[c] !== '' && Number.isFinite(+f[c])) f[c] = String(+(+f[c] * k).toPrecision(10));
        f.unit = to;
        renderKind();
      }
    });
    bindInputs(f);
  }

  function renderRoute() {
    const r = d.route;
    const wrap = h(`<div>
      <div class="form-grid">
        <label>Default leg profile<select data-m="profile">
          <option value="thrust">Torch (constant thrust from the actual state, flip and brake)</option>
          <option value="ballistic">Ballistic (coast through the Sun's and planets' gravity)</option>
          <option value="brachistochrone">Brachistochrone (legacy straight line, flip at midpoint)</option>
          <option value="linear">Linear (constant speed, straight line)</option>
        </select></label>
        <label data-f="accelWrap">Acceleration (g) <span class="muted">— torch legs; blank brachistochrone arrivals are solved from it</span><input data-m="accelG" class="mono" value="${esc(r.accelG)}" inputmode="decimal" placeholder="e.g. 0.3"></label>
      </div>
      <table class="stops"><thead><tr><th>#</th><th>Stop</th><th>Arrive (UTC)</th><th>Depart (UTC)</th><th></th></tr></thead><tbody data-f="stops"></tbody></table>
      <div class="inline"><button type="button" class="btn small" data-f="addstop" title="Append a stop to the route">＋ Add stop</button>
      <span class="muted small">Dates: <code>YYYY-MM-DD HH:MM</code> or <code>+N</code> days after the previous time (<code>+12h</code>, <code>+1y</code>). Torch legs solve their own arrival. Brachistochrone: leave an arrival blank to solve it. Ballistic: tick <i>flyby</i> on an intermediate planet for a gravity assist; parking altitudes set the departure/capture burns. Grey rows are course changes made with the command bar.</span></div>
    </div>`);
    kindHost.appendChild(wrap);
    const prof = wrap.querySelector('[data-m=profile]');
    prof.value = r.profile;
    const accelWrap = wrap.querySelector('[data-f=accelWrap]');
    const showAccel = () => { accelWrap.hidden = !(r.profile === 'brachistochrone' || r.profile === 'thrust' || r.stops.some((st) => st.leg?.startsWith('thrust') || st.leg?.startsWith('brachistochrone'))); };
    showAccel();
    prof.addEventListener('change', () => { r.profile = prof.value; showAccel(); renderStops(); validate(); });
    wrap.querySelector('[data-m=accelG]').addEventListener('input', (ev) => { r.accelG = ev.target.value; validate(); });
    const tbody = wrap.querySelector('[data-f=stops]');
    /** Placeholder for a stop's parking-altitude field: the default for its body, or n/a. */
    const parkPlaceholder = (ref) => {
      if (!ref || ref === FIXED_REF || ref === KEPT_REF) return 'n/a';
      const g = stopGravity({ ref }, store.get().ctx);
      return g.gm > 0 ? `${+g.parkAltKm.toFixed(1)}` : 'n/a';
    };
    const effProfile = (st) => (st.leg ? st.leg.split(':')[0] : r.profile);
    const renderStops = () => {
      tbody.innerHTML = '';
      r.stops.forEach((st, i) => {
        const first = i === 0, last = i === r.stops.length - 1;
        const btns = `<td class="row-btns">
            <button type="button" class="icon-btn small" data-mv="-1" title="Move up" aria-label="Move stop up" ${first ? 'disabled' : ''}>↑</button>
            <button type="button" class="icon-btn small" data-mv="1" title="Move down" aria-label="Move stop down" ${last ? 'disabled' : ''}>↓</button>
            <button type="button" class="icon-btn small" data-rm title="Remove stop" aria-label="Remove stop" ${r.stops.length <= 2 ? 'disabled' : ''}>✕</button>
          </td>`;
        if (st.raw) {
          const w = st.raw;
          // a stay in a fleet, the place where it left one, the rest of the fleet's trip: kept as they are
          const fleetRow = isJoined(w) || w.left || (w.aborted ?? w).leg?.along || (i > 0 && isJoined(r.stops[i - 1].raw) && w.arriveJd === r.stops[i - 1].raw.departJd);
          if (fleetRow) {
            const name = isJoined(w) ? `${d.type === 'fleet' ? 'With' : 'In'} ${nameOf(w.ref, store.get().ctx)}` : nameOfStop(w.aborted ?? w, store.get().ctx), open = !isJoined(w) && !last && w.arriveJd !== w.departJd;
            const tr = h(`<tr class="raw-stop"><td class="muted">${i + 1}</td><td>${esc(name)}<div class="muted small">${isJoined(w) ? 'changed with Detach on its card' : w.left ? 'where it left the fleet' : 'the trip it was on with the fleet'}</div></td>
              <td class="mono small">${w.arriveJd != null ? jdStr(w.arriveJd) : '—'}</td><td class="mono small">${open ? `<input data-s="departStr" class="mono" value="${esc(st.departStr ?? '')}" placeholder="+N days">` : w.departJd != null ? jdStr(w.departJd) : '—'}</td><td></td></tr>`);
            tr.querySelector('[data-s=departStr]')?.addEventListener('input', (ev) => { st.departStr = ev.target.value; validate(); });
            tbody.appendChild(tr);
            return;
          }
          const what = w.was ? `Where ${esc(w.was)} was` : isHold(w) ? esc(nameOfStop(w, store.get().ctx)) : `Course change${w.aborted ? ` <span class="muted">(was bound for ${esc(nameOfStop(w.aborted, store.get().ctx))})</span>` : ''}${w.leg?.profile === 'drift' ? ' <span class="muted">(after drifting)</span>' : ''}`;
          const speed = isWaypoint(w) ? ` · ${fmtSpeedKmS(auDayToKmS(Math.hypot(+w.vx || 0, +w.vy || 0, +w.vz || 0)))}` : '';
          const tr = h(`<tr class="raw-stop"><td class="muted">${i + 1}</td><td>${what}<div class="muted small">${w.was ? `kept when ${esc(w.was)} was deleted` : 'recorded by a command'}${speed}</div></td>
            <td class="mono small">${w.arriveJd != null ? jdStr(w.arriveJd) : '—'}</td><td class="mono small">${w.departJd != null ? jdStr(w.departJd) : '—'}</td>${btns}</tr>`);
          bindRowButtons(tr, i);
          tbody.appendChild(tr);
          return;
        }
        const ep = effProfile(st);
        const ballistic = ep === 'ballistic';
        const mid = !first && !last;
        if (!mid) st.flyby = false;
        const fly = mid && st.flyby;
        const thrustLeg = !first && ep === 'thrust';
        const legSel = first ? '' : `<div class="stop-opts"><label title="How the ship flies the leg that arrives here">Leg <select data-s="leg">${Object.entries(LEG_CHOICES).map(([v, [l]]) => `<option value="${v}" ${v === (st.leg ?? '') ? 'selected' : ''}>${v === '' ? `${l} (${r.profile === 'thrust' ? 'torch' : r.profile})` : l}</option>`).join('')}</select></label>
          ${(st.leg ?? '').startsWith('thrust') || (st.leg ?? '').startsWith('brachistochrone') ? `<label title="Acceleration for this leg (blank = the route's)">at <input data-s="legAccel" class="mono" value="${esc(st.legAccel ?? '')}" placeholder="${esc(r.accelG || DEFAULT_ACCEL_G)}" inputmode="decimal"> g</label>` : ''}</div>`;
        const tr = h(`<tr>
          <td class="muted">${i + 1}</td>
          <td>${st.kept ? `<div class="kept-place" title="The place of ${esc(st.kept.was)}, which has been deleted: where it would be at each date. Remove this stop to choose another.">Where ${esc(st.kept.was)} was <span class="muted small">(deleted since; the place is kept)</span></div>` : '<div data-f="ref"></div>'}
            <div class="xyz" ${st.ref === FIXED_REF ? '' : 'hidden'}>
              <input data-s="x" placeholder="x AU" value="${esc(st.x)}" class="mono"><input data-s="y" placeholder="y AU" value="${esc(st.y)}" class="mono"><input data-s="z" placeholder="z AU" value="${esc(st.z)}" class="mono">
            </div>
            ${ballistic && !fly ? `<div class="stop-opts"><label title="Circular parking-orbit altitude used for the departure / capture burn at this stop (blank = default for the body)">Parking alt. <input data-s="parkAltStr" class="mono" value="${esc(st.parkAltStr ?? '')}" placeholder="${esc(parkPlaceholder(st.ref))}" inputmode="decimal"> km</label></div>` : ''}</td>
          <td>${first ? '<span class="muted">start</span>' : thrustLeg ? '<span class="muted small">solved from the drive</span>' : `<input data-s="arriveStr" class="mono" value="${esc(st.arriveStr)}" placeholder="${ep === 'brachistochrone' ? 'blank = solve' : 'YYYY-MM-DD HH:MM'}">`}<div class="solved muted small" data-f="solved"></div>${legSel}</td>
          <td>${last ? '<span class="muted">end</span>' : fly ? '<span class="flyby-note">departs on arrival (flyby)</span>' : `<input data-s="departStr" class="mono" value="${esc(st.departStr)}" placeholder="${first ? 'YYYY-MM-DD HH:MM' : '+N days'}">`}
            ${mid ? `<div class="stop-opts"><label title="Pass the body without stopping (arrival = departure). Between ballistic legs this gets a patched-conic gravity-assist analysis."><input type="checkbox" data-s="flyby" ${fly ? 'checked' : ''}> flyby (no stop)</label></div>` : ''}</td>
          ${btns}</tr>`);
        if (!st.kept) {
          // A stop that has lost its place (what it was at is no longer in the story): the list shows nothing as
          // chosen, and the row says so in words, by the name of what it was when that is known.
          const lostStop = st.ref == null || gone(st.ref);
          const rp = refPicker({ value: lostStop ? null : st.ref, excludeId: d.id, allowFixed: true, ariaLabel: `Stop ${i + 1}`, onChange: (v) => {
            st.ref = v;
            tr.querySelector('[data-f=lost-stop]')?.remove();
            tr.querySelector('.xyz').hidden = v !== FIXED_REF;
            const park = tr.querySelector('[data-s=parkAltStr]');
            if (park) park.placeholder = parkPlaceholder(v);
            validate();
          } });
          tr.querySelector('[data-f=ref]').appendChild(rp.el);
          if (lostStop) tr.querySelector('[data-f=ref]').appendChild(h(`<div class="msg err small" data-f="lost-stop">This stop was ${esc(goneText(st.lostWas))}. Choose another place for it, or remove the stop.</div>`));
          else if (st.ref === d.id) tr.querySelector('[data-f=ref]').appendChild(h('<div class="msg err small" data-f="lost-stop">This stop is the object itself. Choose another place for it, or remove the stop.</div>'));
        }
        for (const inp of tr.querySelectorAll('[data-s]')) {
          if (inp.type === 'checkbox') inp.addEventListener('change', () => { st[inp.dataset.s] = inp.checked; renderStops(); validate(); });
          else if (inp.tagName === 'SELECT') inp.addEventListener('change', () => { st[inp.dataset.s] = inp.value; showAccel(); renderStops(); validate(); });
          else inp.addEventListener('input', () => { st[inp.dataset.s] = inp.value; validate(); });
        }
        bindRowButtons(tr, i);
        tbody.appendChild(tr);
      });
    };
    function bindRowButtons(tr, i) {
      tr.querySelector('[data-mv="-1"]').addEventListener('click', () => { [r.stops[i - 1], r.stops[i]] = [r.stops[i], r.stops[i - 1]]; renderStops(); validate(); });
      tr.querySelector('[data-mv="1"]').addEventListener('click', () => { [r.stops[i + 1], r.stops[i]] = [r.stops[i], r.stops[i + 1]]; renderStops(); validate(); });
      tr.querySelector('[data-rm]').addEventListener('click', () => { r.stops.splice(i, 1); renderStops(); validate(); });
    }
    renderStops();
    wrap.querySelector('[data-f=addstop]').addEventListener('click', () => {
      const lastStop = r.stops[r.stops.length - 1];
      if (isJoined(lastStop?.raw)) { app.toast(`It is ${d.type === 'fleet' ? 'with' : 'in'} ${nameOf(lastStop.raw.ref, store.get().ctx)}. Send it somewhere with Go to (G), or detach it, and it goes its own way from then on.`, 'info', 6000); return; }
      if (lastStop && (!lastStop.raw || lastStop.departStr !== undefined) && !lastStop.departStr) lastStop.departStr = '+7';
      r.stops.push({ ref: 'earth', x: '', y: '', z: '', arriveStr: '', departStr: '', parkAltStr: '', flyby: false, leg: '' });
      renderStops();
      validate();
    });
  }

  // ---- validation & build
  function buildMotion(ctx) {
    const errors = [], warnings = [], info = [];
    let motion = null;
    if (d.kind === 'orbit') {
      const o = d.orbit;
      const aKm = num(o.aKm, NaN), e = num(o.e, NaN);
      const epochJd = parseDateToJd(o.epochStr);
      const keptParent = !o.parent && o.kept ? o.kept : null; // nothing else chosen: it stays beside the kept place
      if (!keptParent && (!o.parent || !idExists(o.parent, ctx))) errors.push(gone(o.parent) || o.lostWas != null ? `Choose what it orbits: it went round ${goneText(o.lostWas)}.` : 'Choose what it orbits.');
      if (o.parent === d.id) errors.push('An object cannot orbit itself.');
      if (!(aKm > 0)) errors.push('Semi-major axis must be a positive number of km.');
      if (!(e >= 0 && e < 1)) errors.push('Eccentricity must be in [0, 1).');
      if (!Number.isFinite(epochJd)) errors.push('Epoch must be a date (YYYY-MM-DD HH:MM).');
      for (const k of ['iDeg', 'omDeg', 'wDeg', 'm0Deg']) if (!Number.isFinite(parseFloat(o[k]))) errors.push(`${k.replace('Deg', '')} must be a number (degrees).`);
      const b = getBody(o.parent);
      if (b && aKm * (1 - (e || 0)) < b.radiusKm) errors.push(`Periapsis (${fmtKm(aKm * (1 - e))} from centre) is inside ${b.name} (radius ${fmtKm(b.radiusKm)}).`);
      if (!errors.length) {
        motion = { kind: 'orbit', parent: o.parent, aKm, e, iDeg: num(o.iDeg), omDeg: num(o.omDeg), wDeg: num(o.wDeg), m0Deg: num(o.m0Deg), epochJd };
        if (keptParent) {
          motion = { ...motion, parent: null, ...(keptParent.parentMotion ? { parentMotion: keptParent.parentMotion } : {}), parentWas: keptParent.parentWas, ...(keptParent.parentKeptId ? { parentKeptId: keptParent.parentKeptId } : {}) };
          info.push(`It keeps this distance from the place where ${keptParent.parentWas ?? 'a deleted object'} was. Choose something in the list to place it elsewhere.`);
        }
        const mu = muOf(o.parent);
        if (mu > 0) {
          const P = periodDays(aKm / AU_KM, mu);
          info.push(`Period ${fmtDuration(P)} · circular speed ${fmtSpeedKmS(Math.sqrt((mu * AU_KM ** 3) / 86400 ** 2 / aKm))}`);
          if (b) info.push(`Periapsis altitude ${fmtKm(aKm * (1 - e) - b.radiusKm)} · apoapsis altitude ${fmtKm(aKm * (1 + e) - b.radiusKm)}`);
          if (b && b.type !== 'star') {
            const hill = getHill(o.parent);
            if (hill && aKm > hill) warnings.push(`a exceeds ${b.name}'s Hill sphere (~${fmtKm(hill)}); the orbit would not be stable.`);
          }
        } else if (!keptParent) info.push('Parent is a custom object (no gravity): fixed offset, no orbital motion.');
      }
    } else if (d.kind === 'colocated') {
      if (!d.colocated.parent || !idExists(d.colocated.parent, ctx)) errors.push(gone(d.colocated.parent) || d.colocated.lostWas != null ? `Choose where it is: it was at ${goneText(d.colocated.lostWas)}.` : 'Choose a parent.');
      if (d.colocated.parent === d.id) errors.push('An object cannot be co-located with itself.');
      motion = d.colocated.joined && d.colocated.joined === d.colocated.parent ? { kind: 'colocated', parent: d.colocated.parent, joined: true } : { kind: 'colocated', parent: d.colocated.parent, label: d.colocated.label };
      // The optional place on a world with solid ground (brief 2.1). When none is given the fields are left out
      // altogether, so a base without a place is saved exactly as it always was.
      if (hasSolidSurface(d.colocated.parent)) {
        const p = readPlace(d.colocated);
        errors.push(...p.errors);
        if (p.place) {
          Object.assign(motion, p.place);
          info.push(`Place: ${placeText(p.place.lat, p.place.lon)} on ${worldName(d.colocated.parent, ctx)}${p.place.altM ? `, ${p.place.altM} m above the surface` : ''}.`);
        }
      }
    } else if (d.kind === 'lagrange') {
      const L = d.lagrange;
      if (!getBody(L.primary) || !getBody(L.secondary)) errors.push('Primary and secondary must be natural bodies.');
      if (L.primary === L.secondary) errors.push('Primary and secondary must differ.');
      const sb = getBody(L.secondary);
      if (sb && sb.parent !== L.primary) warnings.push(`${sb.name} does not orbit ${nameOf(L.primary)} in this model; the point is still computed from their positions.`);
      motion = { kind: 'lagrange', primary: L.primary, secondary: L.secondary, point: L.point };
      if (!errors.length) {
        const tmp = { id: '__tmp', motion };
        const c2 = { ...ctx, byId: new Map([...ctx.byId, ['__tmp', tmp]]), posCache: new Map(), errors: new Map() };
        const p = positionOf('__tmp', store.get().jd, c2);
        info.push(`Now ${fmtDist(vdist(p, getPosition(L.secondary, store.get().jd)))} from ${nameOf(L.secondary)}, ${fmtDist(vdist(p, getPosition(L.primary, store.get().jd)))} from ${nameOf(L.primary)}.`);
      }
    } else if (d.kind === 'fixed') {
      const f = d.fixed;
      const k = f.unit === 'km' ? 1 / AU_KM : 1;
      const v = [f.x, f.y, f.z].map((x) => parseFloat(x));
      if (!v.every(Number.isFinite)) errors.push('x, y and z must be numbers.');
      else motion = { kind: 'fixed', x: v[0] * k, y: v[1] * k, z: v[2] * k };
      if (motion) info.push(`${fmtAu(Math.hypot(motion.x, motion.y, motion.z))} from the Sun.`);
    } else {
      const r = d.route;
      const accelG = num(r.accelG, NaN);
      const needsAccel = r.profile === 'brachistochrone' || r.profile === 'thrust';
      if (needsAccel && r.accelG.trim() !== '' && !(accelG > 0)) errors.push('Acceleration must be a positive number of g.');
      const driveAccel = d.driveKind === 'torch' && num(d.driveAccel, NaN) > 0 ? num(d.driveAccel) : DEFAULT_ACCEL_G;
      const draft = {
        profile: r.profile, accelG: needsAccel && accelG > 0 ? accelG : r.profile === 'thrust' ? driveAccel : null,
        stops: r.stops.map((st, i) => {
          if (st.raw) return { raw: st.raw, departStr: st.departStr };
          const choice = LEG_CHOICES[st.leg ?? '']?.[1] ?? null;
          const legDef = choice ? { ...choice } : null;
          if (legDef && (legDef.profile === 'thrust' || legDef.profile === 'brachistochrone') && String(st.legAccel ?? '').trim() !== '') {
            const g = Number(st.legAccel);
            if (g > 0) legDef.accelG = g; else errors.push(`Stop ${i + 1}: leg acceleration must be a positive number of g.`);
          }
          const ep = legDef?.profile ?? r.profile;
          return {
            // (a stop that has lost its place is passed on as lost, so that the check says so and not "fixed point")
            ref: st.kept || st.ref === FIXED_REF ? null : st.ref ?? LOST_REF, kept: st.kept ?? null, x: st.x, y: st.y, z: st.z, arriveStr: ep === 'thrust' ? '' : st.arriveStr, departStr: st.departStr,
            // (a stop at a fleet counts as the world where it stands; one saved without that mark keeps being worked out as it was: berthOf in custom.js)
            atWorld: st.atWorld === true || (!st.kept && st.ref !== st.savedRef),
            parkAltStr: ep === 'ballistic' && !(st.flyby && i > 0 && i < r.stops.length - 1) ? (st.parkAltStr ?? '') : '',
            flyby: !!st.flyby, leg: legDef,
          };
        }),
      };
      for (const st of draft.stops) if (st.ref === d.id) errors.push('A route cannot stop at the object itself.');
      const res = resolveRoute(draft, ctx, parseDateToJd);
      errors.push(...res.errors);
      warnings.push(...res.warnings);
      if (!errors.length) {
        motion = { kind: 'route', profile: r.profile, stops: res.stops };
        if (draft.accelG) motion.accelG = draft.accelG;
      }
      // show solved times in the table
      const solvedEls = kindHost.querySelectorAll('[data-f=solved]');
      let k = 0;
      res.stops.forEach((st, i) => {
        if (draft.stops[i]?.raw) return;
        const el = solvedEls[k++];
        if (el) el.textContent = st.solved ? `solved: ${formatJd(st.arriveJd)}` : '';
      });
      if (res.legs.length) info.push(legTable(res.legs, ctx, motion));
    }
    // general
    const from = d.fromStr.trim() ? parseDateToJd(d.fromStr) : null;
    const until = d.untilStr.trim() ? parseDateToJd(d.untilStr) : null;
    if (from !== null && !Number.isFinite(from)) errors.push('“Exists from” is not a valid date.');
    if (until !== null && !Number.isFinite(until)) errors.push('“Exists until” is not a valid date.');
    if (Number.isFinite(from) && Number.isFinite(until) && until <= from) errors.push('“Exists until” must be after “exists from”.');
    if (!d.name.trim()) errors.push('Name is required.');
    // (a fleet that holds ships stays a fleet, and a ship in a fleet stays something that flies)
    if (existing && d.type !== existing.type) {
      const held = store.get().objects.filter((o) => staysOf(o).some((b) => b.fleet === existing.id)).length;
      if (existing.type === 'fleet' && held) errors.push(`${existing.name} is or was a fleet with ${held === 1 ? 'a ship' : `${held} ships`} in it, so it stays a fleet.`);
      else if (staysOf(existing).length && !(FLEET_SHIPS.has(existing.type) && FLEET_SHIPS.has(d.type))) errors.push(`${existing.name} is or was in a fleet, so it stays ${existing.type === 'fleet' ? 'a fleet' : 'a ship or a probe'}.`);
    }
    if (DRIVE_TYPES.has(d.type) && d.driveKind === 'torch' && !(num(d.driveAccel, NaN) > 0)) errors.push('Drive acceleration must be a positive number of g.');
    // Saved like this, could it be worked out? Not if it is placed at, or travels to, something that is set aside,
    // or if it would close a circle (its trip ends at a ship whose own trip ends at it). Refused here, with the reason.
    if (motion && !errors.length) {
      const p = problemAfter({ ...(existing ?? {}), id: d.id, name: d.name.trim() || 'This object', type: d.type, motion }, store.get().objects);
      if (p) errors.push(`This cannot be worked out: ${(p.root ?? p).why}. ${(p.root ?? p).advice}`);
    }
    return { motion, errors, warnings, info, from, until };
  }

  function getHill(parentId) {
    const b = getBody(parentId);
    if (!b || !b.parent) return null;
    const pb = getBody(b.parent);
    const jd = store.get().jd;
    const dist = vdist(getPosition(parentId, jd), getPosition(b.parent, jd)) * AU_KM;
    const m = b.gmKm3S2 ?? 0, M = pb.gmKm3S2 ?? 0;
    return m > 0 && M > 0 ? dist * Math.cbrt(m / (3 * M)) : null;
  }

  /** Leg summary: one row per leg with the numbers that matter for its profile, plus physics notes. */
  function legTable(legs, ctx, motion) {
    let t = '<table class="legs-table"><thead><tr><th>Leg</th><th>Profile</th><th>Distance</th><th>Duration</th><th>Key numbers</th><th>Status</th></tr></thead><tbody>';
    const kms = (v) => fmtSpeedKmS(auDayToKmS(v));
    let notes = '';
    legs.forEach((L) => {
      const i = L.i;
      const label = `${i + 1}. ${esc(nameOfStop(L.fromStop, ctx))} → ${esc(nameOfStop(L.toStop, ctx))}`;
      const T = L.cut ? L.tEnd - L.t0 : L.profile === 'thrust' ? (thrustSummary(L)?.T ?? L.T) : L.T;
      let prof = { thrust: L.mode === 'intercept' ? 'torch intercept' : 'torch', ballistic: L.mode === 'intercept' ? 'ballistic intercept' : 'ballistic', brachistochrone: 'brachistochrone', linear: 'linear', drift: 'engines off' }[L.profile] ?? L.profile;
      if (L.cut) prof += ' (cut short)';
      let nums = '', status = '';
      if (L.profile === 'thrust') {
        const ts = thrustSummary(L);
        if (ts && !ts.failed) {
          nums = `${fmtG(ts.accelG)} · peak ${fmtKmS(ts.peakSpeed)} · Δv ${fmtKmS(ts.deltaV)}${ts.closingSpeed != null ? ` · closing ${fmtKmS(ts.closingSpeed)}` : ''}`;
          status = ts.status === 'pending' ? '<span class="muted">refining…</span>' : ts.status === 'refined' ? '<span class="ok">gravity-refined</span>' : '<span class="warn">approximate</span>';
        } else { nums = 'no solution'; status = '<span class="err">straight line</span>'; }
      } else if (L.profile === 'brachistochrone') {
        const a = auditSummary(L);
        nums = `${fmtG(auDay2ToMS2(L.accel) / G0_M_S2)} · peak ${fmtKmS(L.vPeak)} · Δv ${fmtKmS(L.dv)}`;
        status = !a ? '—' : a.status === 'pending' ? '<span class="muted">audit…</span>' : a.status === 'ok' ? `<span class="ok">OK · loss ${fmtPct(a.lossPct)}</span>`
          : a.status === 'marginal' ? `<span class="warn">Marginal · +${((a.maxRatio - 1) * 100).toFixed(0)} % thrust</span>` : a.status === 'fail' ? `<span class="err">Cannot hold the line (×${a.maxRatio.toFixed(1)})</span>` : '—';
        const ah = auditHtml(L);
        if (ah && a?.status !== 'ok' && a?.status !== 'pending') notes += `<div class="leg-label">Leg ${i + 1}</div>${ah.notes}`;
      } else if (L.profile === 'ballistic') {
        const sm = ballisticSummary(L, ctx);
        if (sm) {
          const tb = sm.status === 'nbody' ? '' : '*';
          const burn = (b) => (b.kind === 'flyby' ? 'flyby' : b.kind === 'intercept' ? 'none' : b.kind === 'cut' ? '—' : kms(b.dv));
          nums = `v∞ ${kms(sm.vinfDep)}${tb} / ${kms(sm.vinfArr)}${tb} · burns ${burn(sm.dep)} + ${burn(sm.arr)} · Δv <b>${kms(sm.totalDv)}</b>`;
          status = sm.status === 'nbody' ? '<span class="ok">N-body</span>' : sm.status === 'failed' ? '<span class="warn">two-body</span>' : '<span class="muted">refining…</span>';
          const bh = ballisticHtml(L, ctx);
          const approaches = sm.closest.map((c) => `${esc(nameOf(c.id, ctx))} ${fmtMkm(c.distAu * AU_KM)} (${formatJd(c.jd, { time: false })})${c.close ? ' <b class="warn-text">close</b>' : ''}`).join(' · ');
          notes += `<div class="leg-label">Leg ${i + 1}</div>${approaches ? `<div class="small">Closest approaches: ${approaches}</div>` : ''}${bh.notes}`;
        } else { nums = 'no ballistic solution'; status = '<span class="warn">linear</span>'; }
      } else if (L.profile === 'drift') {
        nums = `coasting at ${kms(Math.hypot(...L.V0))}`;
      } else nums = `speed ${kms(L.vAvg)}`;
      // (a coasting leg's own notes already say when the tool gave up on it)
      const through = L.profile === 'ballistic' ? passesThroughHtml(L, ctx) : legWarningsHtml(L, ctx);
      if (through) notes += `<div class="leg-label">Leg ${i + 1}</div>${through}`;
      t += `<tr><td>${label}</td><td>${prof}</td><td>${fmtDist(L.D)}</td><td>${fmtDuration(T)}</td><td>${nums}</td><td>${status}</td></tr>`;
    });
    t += '</tbody></table>';
    if (legs.some((L) => L.profile === 'ballistic')) t += '<div class="muted small">* two-body value while the N-body refinement runs. Burns: departure from / capture into a circular parking orbit (altitude per stop).</div>';
    if (motion) {
      const tmp = { id: '__editor_draft', motion };
      notes += flybysHtml(tmp, ctx) + routeDeltaVHtml(tmp, ctx);
    }
    return t + (notes ? `<div class="leg-notes">${notes}</div>` : '');
  }

  let lastResult = null;
  let vTimer = null;
  function validate() {
    clearTimeout(vTimer);
    vTimer = setTimeout(runValidate, 120);
  }
  function runValidate() {
    const ctx = store.get().ctx;
    lastResult = buildMotion(ctx);
    const sum = q('[data-f=summary]');
    const { errors, warnings, info } = lastResult;
    sum.innerHTML = `
      ${errors.map((e) => `<div class="msg err">✕ ${esc(e)}</div>`).join('')}
      ${warnings.map((w) => `<div class="msg warn">⚠ ${esc(w)}</div>`).join('')}
      ${info.map((x) => (x.startsWith('<') ? x : `<div class="msg info">${esc(x)}</div>`)).join('')}`;
    foot.querySelector('[data-a=save]').disabled = errors.length > 0;
    // the warning the form opened with goes when what it warned about is cured (and comes back if it is undone)
    const aside = q('[data-f=aside-why]');
    if (aside) { const cured = errors.length === 0; aside.hidden = cured; q('[data-f=aside-cured]').hidden = !cured; }
  }

  renderKind();
  runValidate();
  q('[data-k=name]').focus();
  // An object that is set aside: the form opens with the part to change in view, and the keyboard on it. (The marked
  // stop of a trip is far down the form: in his window it lay below the fold, and the form opened on an empty
  // "Starting location".)
  if (problem) {
    const showMark = () => {
      const mark = body.querySelector('[data-f=lost-stop], [data-f=lost-place], [data-f=locnote].lost-place');
      if (!mark) return;
      mark.scrollIntoView({ block: 'center' });
      (mark.parentElement?.querySelector('select, input, [role=combobox], button'))?.focus({ preventScroll: true });
    };
    showMark();
    requestAnimationFrame(showMark);
  }

  foot.querySelector('[data-a=cancel]').addEventListener('click', () => modal.close());
  let asking = false;
  foot.querySelector('[data-a=save]').addEventListener('click', async () => {
    if (asking) return;
    runValidate();
    const r = lastResult;
    if (r.errors.length) { app.toast('Fix the errors before saving.', 'error'); return; }
    // A trip replaced by a place: every stop and date of it goes. Asked first, in words.
    if (existing?.motion?.kind === 'route' && r.motion?.kind !== 'route') {
      const ctx = store.get().ctx;
      const stops = (existing.motion.stops ?? []).map((st) => nameOfStop(st, ctx)).join(' → ');
      const el = h(`<div class="delete-question"><p><b>${esc(existing.name)}</b> has a trip: ${esc(stops)}.</p>
        <p>Saving this gives it a place instead (${esc(motionSummary({ motion: r.motion }, ctx).toLowerCase())}). The trip goes, with all its stops and dates.</p>
        <p class="muted">Undo (Ctrl+Z) brings the trip back, as long as this page stays open.</p></div>`);
      asking = true;
      const yes = await confirmModal('Replace the trip?', el, 'Replace the trip', { cancelDefault: true });
      asking = false;
      if (!yes) return;
    }
    const obj = {
      ...(existing ? store.get().ctx.byId.get(existing.id) ?? existing : {}), // (what this form does not show is kept: its faction, and fields of a later version)
      id: d.id, name: d.name.trim(), type: d.type, color: d.color, notes: d.notes,
      tags: d.tagsStr.split(',').map((t) => t.trim()).filter(Boolean),
      existsFromJd: Number.isFinite(r.from) ? r.from : null, existsUntilJd: Number.isFinite(r.until) ? r.until : null,
      showPath: !!d.showPath, motion: r.motion,
    };
    delete obj.drive;
    if (d.isNew && d.faction) obj.faction = d.faction;
    if (DRIVE_TYPES.has(d.type)) obj.drive = d.driveKind === 'torch' ? { kind: 'torch', accelG: num(d.driveAccel, DEFAULT_ACCEL_G) } : { kind: d.driveKind };
    upsertObject(obj);
    const news = newsText();
    modal.close();
    app.toast(`${d.isNew ? 'Created' : 'Saved'} ${obj.name}${news ? `. ${news}` : ''}`, 'success', news ? 9000 : 3200);
    if (existing && fac && !inFleet && d.faction !== groupsNow(store.get()).factionOf(obj.id)) await changeFaction(app, [obj.id], d.faction); // (since when? is asked there)
    if (d.isNew) selectAndFocus(obj.id);
  });
  foot.querySelector('[data-a=delete]')?.addEventListener('click', async () => {
    if (await askDeleteObject(app, existing.id)) modal.close();
  });
}
