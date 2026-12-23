// "View from here" (brief 2.2 and 2.6): starting the view from a place, the writer's panel shown while it lasts, and
// the keys of the mode.
//
// The view itself is drawn by the renderer (src/scene/beThere.js); where the observer is and what is in the sky come
// from src/sim/observer.js and src/sim/skyview.js. Every call into them goes through safe(): a fault in working out a
// sky shows as a plain sentence in the panel and never takes the interface down. This module only asks and shows:
//   viewFromObject / viewFromSurface   what the inspector's buttons call
//   initBeTherePanel                   the panel at the right of the view, in the inspector's place, while
//                                      store.get().beThere is set. The object list and the tools of the map view step
//                                      aside meanwhile (a class on #app, so nothing saved is touched and removing the
//                                      class puts everything back); the time bar stays.
// The panel is refreshed when the time, the place or the options change, and twice a second while looking around,
// never every frame: working out a whole sky is not free.
import { store, enterBeThere, exitBeThere, setBeThereOptions, patchObject } from '../sim/store.js';
import { formatJd } from '../astro/time.js';
import { AU_KM } from '../astro/constants.js';
import { getBody } from '../sim/ephemeris.js';
import { nameOf } from '../sim/custom.js';
import { modalOpen } from './modal.js';
import { esc, fmtG, fmtKm, fmtDist } from './format.js';
import { pickPlace, cancelGlobePick, placeText, normLon, worldName } from './globePicker.js';
import { EDITION } from '../edition.js';
import * as observer from '../sim/observer.js';
import * as skyview from '../sim/skyview.js';

/** Least time between two refreshes of the panel (ms): time may be running at any rate. */
const REFRESH_MS = 200;
/** How often the "Looking ..." line follows the view while the user looks around (ms): about twice a second. */
const LOOK_MS = 500;
/**
 * Sunrise, sunset and noon are looked for once the time has stood still this long (ms), so that their buttons can
 * say when, or be greyed out when there is none. Each takes a few milliseconds. The search for an eclipse can take
 * most of a second (it looks up to two years ahead), so it waits for its button to be pressed.
 */
const EVENT_PAUSE_MS = 700;
const EVENTS_AHEAD = ['sunrise', 'sunset', 'noon'];
/** A search slower than this (ms) is not run ahead of the click again at the same place. */
const EVENT_SLOW_MS = 150;
/** Rows shown in "In the sky now" before the fainter rest is folded away. */
const MAX_ROWS = 14;
/** Field-of-view buttons: [label, degrees]. The view allows 2° to 100° and starts at 60° (brief 2.2). */
const FOVS = [['Wide 100°', 100], ['Eye 60°', 60], ['20°', 20], ['5°', 5], ['Telescope 2°', 2]];
/** The moments the clock can be moved to: [kind for nextEvent, button label, words for sentences]. */
const EVENTS = [
  ['sunrise', 'Next sunrise', 'the next sunrise'], ['sunset', 'Next sunset', 'the next sunset'],
  ['noon', 'Local noon', 'the next local noon'], ['eclipse', 'Next eclipse', 'the next eclipse of the Sun'],
];
const GROUND_NOTE = 'The landscape is made up. Its colour follows the real colour of this world at this spot, and the horizon is at the right distance for the size of the world.';

const specKey = (spec) => (spec.kind === 'object' ? `o:${spec.id}` : `s:${spec.body}:${spec.lat}:${spec.lon}:${spec.altM ?? 0}`);
/** A name as it reads inside a sentence: "the Sun", "the Moon", "Phobos". */
function theName(id, ctx, name = null) {
  if (id === 'sun') return 'the Sun';
  if (id === 'moon') return 'the Moon';
  if (name) return name;
  return getBody(id) || ctx?.byId.has(id) ? nameOf(id, ctx) : String(id);
}
/** Run something from the sky modules; a fault there must not take the panel down with it. */
function safe(fn, fallback = null) {
  try { return fn(); } catch (err) { console.warn('View from here:', err); return fallback; }
}

// ------------------------------------------------------------------ starting the view

/**
 * A plain sentence for a place the view cannot be from. The observer module says what is wrong in `label` ("Olympus
 * Base does not exist yet on this date"); this adds what to do about it.
 */
function whyNot(st, name) {
  const said = typeof st?.label === 'string' && st.label.trim() ? `${st.label.trim().replace(/[.\s]+$/, '')}.` : '';
  switch (st?.reason) {
    case 'not-yet': return `${said || `${name} does not exist on this date.`} Move the clock to a time when it does.`;
    case 'not-solid': return `${said || `There is no solid ground to stand on at ${name}.`} Put it in orbit there instead to get a view.`;
    case 'needs-location': return `${said || `${name} has no place on its world yet.`} Give it a latitude and a longitude in its form.`;
    default: return said || `The view from ${name} cannot be worked out.`;
  }
}

/** The sentence to show when the 3D view itself could not stand at a place (it then leaves the view on its own). */
export const viewProblemText = (st) => whyNot(st, 'that place');

function simReady(app) {
  if (observer?.observerState && observer?.specForObject && skyview?.skyFrom) return true;
  app.toast('The view from a place is not available in this build.', 'error', 5000);
  return false;
}

/**
 * "View from here" for one of the user's objects. A base saved before places existed has no latitude and longitude:
 * the globe picker then opens on its world, the chosen place is saved into the object, and the view starts. A place
 * is never guessed.
 * @param {Object} app application facade (view, toast)
 * @param {string} id the object's id
 */
export async function viewFromObject(app, id) {
  const s = store.get();
  const o = s.ctx.byId.get(id);
  if (!o || !simReady(app)) return;
  // an object that is set aside has no place to stand at
  const problem = s.ctx.problems?.get(id);
  if (problem) { app.toast(`${o.name} is set aside, so there is no place to view from: ${problem.why}. ${problem.advice}`, 'error', 9000); return; }
  const spec = safe(() => observer.specForObject(o)) ?? { kind: 'object', id };
  const st = safe(() => observer.observerState(spec, s.jd, s.ctx));
  if (st?.ok) { enterBeThere(spec); return; }
  // The place that is missing may belong to another object (a ship docked at a base that has none): the observer
  // module names the world to pick on and the object to store the place in.
  const placeId = st?.objectId ?? id;
  const holder = s.ctx.byId.get(placeId);
  const world = st?.body ?? (holder?.motion?.kind === 'colocated' ? holder.motion.parent : null);
  if (st?.reason !== 'needs-location' || holder?.motion?.kind !== 'colocated' || holder.motion.parent !== world || !getBody(world)) {
    app.toast(whyNot(st, o.name), 'error', 7000);
    return;
  }
  const where = worldName(world, s.ctx);
  app.toast(`${holder.name} has no place on ${where} yet. Click where it stands.`, 'info', 6000);
  const pt = await pickPlace(app, world);
  if (!pt) return;
  // the object may have been changed or deleted while the user was choosing
  const now = store.get().ctx.byId.get(placeId);
  if (!now || now.motion?.kind !== 'colocated' || now.motion.parent !== world) return;
  patchObject(placeId, { motion: { ...now.motion, lat: pt.lat, lon: pt.lon } }, { label: `choose the place of ${now.name}` });
  app.toast(`Saved: ${now.name} stands at ${placeText(pt.lat, pt.lon)} on ${where}.`, 'success', 6000);
  const s2 = store.get();
  const again = s2.ctx.byId.get(id);
  if (!again) return;
  const spec2 = safe(() => observer.specForObject(again)) ?? { kind: 'object', id };
  const st2 = safe(() => observer.observerState(spec2, s2.jd, s2.ctx));
  if (st2?.ok) enterBeThere(spec2);
  else app.toast(whyNot(st2, again.name), 'error', 7000);
}

/**
 * "View from the surface…" for a natural body with solid ground: the user clicks a place on the globe, then stands there.
 * @param {Object} app
 * @param {string} bodyId
 */
export async function viewFromSurface(app, bodyId) {
  if (!getBody(bodyId) || !simReady(app)) return;
  const pt = await pickPlace(app, bodyId);
  if (!pt) return;
  const s = store.get();
  const spec = { kind: 'surface', body: bodyId, lat: pt.lat, lon: pt.lon };
  const st = safe(() => observer.observerState(spec, s.jd, s.ctx));
  if (st?.ok) enterBeThere(spec);
  else app.toast(whyNot(st, `that place on ${nameOf(bodyId, s.ctx)}`), 'error', 7000);
}

// ------------------------------------------------------------------ words

/** "12° up", "3° down", "level", "straight overhead". */
function heightWords(altDeg) {
  if (altDeg >= 88.5) return 'straight overhead';
  if (altDeg <= -88.5) return 'straight down';
  const a = Math.round(Math.abs(altDeg));
  if (a === 0) return 'level';
  return altDeg > 0 ? `${a}° up` : `${a}° down`;
}

/** "north-east, 12° up" (or "ahead and to the right, 12° up" from a ship). */
function directionWords(azDeg, altDeg, bearing) {
  if (Math.abs(altDeg) >= 88.5) return heightWords(altDeg);
  const b = safe(() => skyview.bearingInWords(azDeg, bearing), '');
  return b ? `${b}, ${heightWords(altDeg)}` : heightWords(altDeg);
}

const fovText = (deg) => `${deg >= 10 ? Math.round(deg) : Math.round(deg * 10) / 10}°`;

/**
 * What "up" and the directions mean at this kind of place (nothing to explain on the ground: a compass works there).
 * The rules are those of src/sim/observer.js: `azimuthRef` says what bearings are counted from.
 */
function frameNote(obs, ctx) {
  if (obs.kind === 'surface') return '';
  const host = obs.host ? theName(obs.host, ctx) : null;
  const from = {
    north: host ? `North is towards the north pole of ${host}.` : '',
    travel: 'Directions are given from dead ahead, which is the way this place is moving.',
    sun: 'This place is at rest, so directions are given with the Sun dead ahead.',
    'ecliptic-north': 'The ship is under thrust along its own path. There is no horizon out here, so directions are given against the plane the planets move in, with north on the side of Earth\'s north pole.',
  }[obs.azimuthRef] ?? (obs.bearing === 'heading' ? 'Directions are given from dead ahead.' : '');
  let up;
  if (obs.kind === 'orbit' && host) up = `Up is away from ${host}, ${observer.formatKm?.(obs.altKm) ?? fmtKm(obs.altKm)} below.`;
  else if (obs.thrust?.g > 0) up = `Up is the way the ship accelerates (${fmtG(obs.thrust.g)}), so the engines are under the floor.`;
  else up = `${obs.kind === 'flight' ? 'Coasting with the engines off' : 'In open space'}: up is north of the plane of the planets.`;
  return `${up} ${from}`.trim();
}

/** Why a button that moves the clock has nothing to move it to. */
function noEventReason(kind, obs) {
  if (kind !== 'eclipse' && !obs?.host) return 'There is no horizon out here, so the Sun neither rises nor sets.';
  if (kind === 'eclipse' && obs?.kind === 'flight') return 'Eclipses are not searched for from a ship under way.';
  if (kind === 'sunrise' || kind === 'sunset') return `No ${kind} was found from here in the time searched. The Sun can stay up, or stay down, for a very long time at some places.`;
  if (kind === 'noon') return 'No local noon was found from here in the time searched.';
  const by = skyview.sunAlwaysHiddenBy?.();
  if (by) return `From here ${by} covers the Sun all the time, so there is no next eclipse to go to.`;
  return 'No eclipse of the Sun was found from here in the time searched.';
}

// ------------------------------------------------------------------ the panel

/**
 * Build the writer's panel and the keys of the mode. Call once, after the 3D view exists.
 * @param {Object} app application facade (view, toast)
 * @returns {{current:Function, describe:Function, savePicture:Function, refresh:Function}|null}
 */
export function initBeTherePanel(app) {
  const appEl = document.getElementById('app');
  const el = document.getElementById('be-there-panel');
  if (!appEl || !el) return null;
  el.innerHTML = `
    <div class="panel-head">
      <button class="icon-btn panel-chevron" data-a="collapse" title="Fold this panel away to a strip, for more sky" aria-label="Fold the panel away" aria-expanded="true">
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </button>
      <span>View from here</span>
    </div>
    <div class="panel-scroll bt-body">
      <div class="bt-top">
        <div class="bt-where">
          <div class="bt-place" data-f="place"></div>
          <div class="bt-date mono" data-f="date"></div>
          <div class="bt-frame muted small" data-f="frame"></div>
          <div class="bt-badges" data-f="badges"></div>
        </div>
        <div class="msg warn bt-problem" data-f="problem" hidden></div>
        <div class="bt-live bt-look">
          <div class="bt-looking" data-f="looking"></div>
          <div class="bt-fov" role="group" aria-label="Field of view">${FOVS.map(([label, deg]) => `<button class="btn tiny" data-fov="${deg}" aria-pressed="false" title="Set the field of view to ${deg}°">${label}</button>`).join('')}</div>
          <div class="muted small">Drag in the view to look around. The mouse wheel zooms.</div>
          <label class="check bt-opt" title="By day the glare of the sky hides the stars, for eyes and for cameras. Tick this to draw them all the same."><input type="checkbox" data-o="showStars"> Show stars anyway</label>
        </div>
        <div class="bt-live">
          <div class="section-title">Move the clock to</div>
          <div class="bt-events">${EVENTS.map(([kind, label]) => `<button class="btn small" data-ev="${kind}">${label}</button>`).join('')}</div>
          <div class="bt-event-text" data-f="eventText" aria-live="polite"></div>
        </div>
        <div class="bt-live bt-notes">
          <div class="bt-actions">
            <button class="btn small" data-a="copy" title="Put a short factual paragraph about this sky on the clipboard, ready to paste into your notes">Copy description</button>
            <button class="btn small" data-a="pic" aria-expanded="false" title="Save the view as a PNG picture, without the panels and buttons">Save picture</button>
          </div>
          <div class="bt-pic" data-f="picSizes" hidden>
            <span class="bt-pic-label">How large? The picture shows the view alone, without the panels and buttons.</span>
            <button class="btn small" data-pic="window" title="A PNG of the view as large as it is in this window">This window</button>
            <button class="btn small" data-pic="1920x1080" title="A PNG 1920 pixels wide and 1080 high">1920 x 1080</button>
            <button class="btn small" data-pic="3840x2160" title="A PNG 3840 pixels wide and 2160 high. This can take a few seconds.">3840 x 2160</button>
          </div>
          <div class="bt-copybox" data-f="copyBox" hidden>
            <textarea readonly rows="6" data-f="copyText" aria-label="Description of this sky"></textarea>
            <div class="muted small">The text is selected. Press Ctrl+C to copy it.</div>
          </div>
        </div>
        <div class="bt-live section-title">In the sky now</div>
      </div>
      <div class="bt-live bt-sky-wrap">
        <label class="check bt-opt" data-f="hazeOpt" hidden title="Draw the sky as if the haze were not there, to see where things would be. A person standing here would not see this."><input type="checkbox" data-o="clearHaze"> Clear the haze (not real)</label>
        <div class="msg warn bt-haze-note" data-f="hazeNote" hidden>The haze is cleared. This is not what a person standing here would see.</div>
        <div class="bt-sky" data-f="sky"></div>
      </div>
    </div>
    <div class="bt-foot">
      <button class="btn primary" data-a="leave" title="Go back to the view, the selection and the time you had before">Leave (Esc)</button>
      <button class="bt-quiet" data-a="leave-keep" title="Go back to the view and the selection you had before, but leave the clock where it is now">Leave and keep this time</button>
    </div>
    <button class="panel-strip" data-a="expand" title="Show the panel again" aria-label="Show the View from here panel" hidden>
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
      <span class="strip-label">View from here</span>
    </button>`;
  const f = (k) => el.querySelector(`[data-f=${k}]`);
  const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };
  const setHtml = (node, html) => { if (node.dataset.html !== html) { node.innerHTML = html; node.dataset.html = html; } };

  let active = false;
  let collapsed = false;
  /** What the panel last showed: { obs, sky } (see compute). */
  let last = null;
  let lastRefresh = 0, timer = null, lookTimer = null, lookKey = '', lookFlags = '';
  /** The place the panel was last drawn for (see specKey). */
  let shownPlace = '';
  /** True while a mouse button is held inside the panel: the lists are not rebuilt under a click. */
  let held = false, owed = false, lastPointerT = 0;
  let moreOpen = false;
  /** Results of the searches for the current place and time: kind -> { jd, text } | null (none); absent = not searched. */
  let events = { key: '', res: new Map() };
  let eventTimer = null;
  /** `${place}|${kind}` of searches that proved slow: they wait for the click. */
  const slowSearches = new Set();
  /** The last moment a button moved the clock to: { kind, jd, text }. */
  let jumped = null;
  /** Parts of the top bar switched off for the length of the view (put back on leaving). */
  let dimmed = [];

  const viewApi = () => app.view?.beThere ?? null;
  const viewInfo = () => safe(() => viewApi()?.info?.() ?? null);

  /**
   * The observer and the sky for the current place and time, worked out afresh.
   * @returns {null | {obs:Object, sky:Object|null}} null when the view is off; obs.ok false when the place has no view now
   */
  function compute(s = store.get()) {
    const b = s.beThere;
    if (!b) return null;
    if (!observer?.observerState || !skyview?.skyFrom) return { obs: { ok: false, reason: 'unavailable', label: '' }, sky: null };
    const obs = safe(() => observer.observerState(b.spec, s.jd, s.ctx)) ?? { ok: false, reason: 'missing', label: '' };
    if (!obs.ok) return { obs, sky: null };
    return { obs, sky: safe(() => skyview.skyFrom(obs, s.jd, s.ctx, { clearHaze: b.clearHaze })) };
  }

  /** Every entry of a sky once, the Sun included. */
  function entriesOf(sky) {
    const list = Array.isArray(sky?.entries) ? sky.entries.slice() : [];
    if (sky?.sun && !list.some((e) => e.id === 'sun')) list.unshift(sky.sun);
    return list;
  }

  /** Whether the ground here lies under a sky that nothing shows through (Venus, Titan), whatever the option says. */
  function opaquePlace(cur, info) {
    if (cur.obs.kind !== 'surface') return false;
    if (cur.sky?.opaque || info?.sky === 'opaque') return true;
    return safe(() => skyview.skyKindFromGround?.(cur.obs.host), null) === 'opaque';
  }

  // ---------------------------------------------------------------- drawing the panel

  function rowHtml(e, obs) {
    const parts = [];
    // a disc has a size and a phase; a point of light only a brightness (one arcminute is where the eye sees a disc)
    const disc = e.sizeDeg >= (skyview.DISC_MIN_DEG ?? 1 / 60);
    if (e.kind === 'object') {
      if (Number.isFinite(e.distKm)) parts.push(`${fmtDist(e.distKm / AU_KM)} away`);
    } else {
      const size = safe(() => skyview.sizeInWords(e.sizeDeg), '');
      if (size) parts.push(size);
      if (disc && e.id !== 'sun' && Number.isFinite(e.lit)) parts.push(`${Math.round(e.lit * 100)}% lit`);
      if (!e.isHost && Number.isFinite(e.mag)) { const w = safe(() => skyview.brightnessInWords(e.mag), ''); if (w) parts.push(w); }
    }
    const where = e.isHost ? 'below you' : directionWords(e.azDeg, e.altDeg, obs.bearing);
    const tip = [
      `Click to turn the view to ${theName(e.id, null, e.name)}.`,
      e.kind !== 'object' && Number.isFinite(e.distKm) ? `It is ${fmtDist(e.distKm / AU_KM)} away.` : '',
      e.isHost || !Number.isFinite(e.azDeg) || !Number.isFinite(e.altDeg) ? ''
        : obs.bearing === 'heading' ? `${e.azDeg.toFixed(0)}° round to the right from dead ahead, height ${e.altDeg.toFixed(1)}°.` : `Compass bearing ${e.azDeg.toFixed(0)}°, height ${e.altDeg.toFixed(1)}°.`,
      Number.isFinite(e.mag) ? `Magnitude ${e.mag.toFixed(1)}.` : '',
    ].filter(Boolean).join(' ');
    return `<button class="bt-row" data-look="${esc(e.id)}" title="${esc(tip)}">
      <span class="bt-row-top"><b>${esc(e.name)}</b><span class="bt-row-dir">${esc(where)}</span></span>
      ${parts.length ? `<span class="bt-row-sub">${esc(parts.join(' · '))}</span>` : ''}</button>`;
  }

  function skyHtml(s, cur, opaque) {
    const { obs, sky } = cur;
    if (!sky) return '<p class="muted">The sky could not be worked out for this place.</p>';
    const ctx = s.ctx;
    const onGround = obs.kind === 'surface';
    const hostName = obs.host ? theName(obs.host, ctx) : null;
    const seen = [], hazed = [], below = [];
    /** hidden behind another world: id of that world -> names */
    const behind = new Map();
    for (const e of entriesOf(sky)) {
      if (e.isHost) { if (!onGround) seen.unshift(e); continue; }
      if (!e.above || e.hiddenBy === 'host') below.push(e);
      else if (e.hiddenBy === 'haze') hazed.push(e);
      else if (e.hiddenBy) behind.set(e.hiddenBy, [...(behind.get(e.hiddenBy) ?? []), e]);
      else seen.push(e);
    }
    /** "the Sun, Phobos, Deimos", cut short when it would run on */
    const names = (list) => {
      const all = list.map((e) => theName(e.id, ctx, e.name));
      return all.length > 12 ? `${all.slice(0, 11).join(', ')} and ${all.length - 11} more` : all.join(', ');
    };
    let html = '';
    const hazeHides = hazed.length > 0 || (opaque && !s.beThere.clearHaze);
    // the sky is opaque: then nothing above the horizon is seen, whatever else is known
    if (hazeHides && !hazed.length) hazed.push(...seen.splice(0));
    if (hazeHides) {
      // Venus, Titan: say it plainly instead of a list (brief 2.5)
      html += `<div class="msg info bt-opaque">Nothing in the sky can be seen from the ground here. The air of ${esc(hostName ?? 'this world')} is too thick: no Sun, no stars and no other world shows through it. ${sky.sunUp ? 'It is daytime, so the whole sky glows evenly.' : 'It is night, and the sky is dark.'}</div>`;
      if (hazed.length) html += `<p class="bt-hidden-line">Above the horizon, but hidden by the haze: ${esc(names(hazed))}.</p>`;
    } else if (sky.sun) {
      const sun = sky.sun;
      let line;
      if (sky.eclipsedBy) {
        const pct = Math.round(Math.max(0, Math.min(1, sky.sunVisible ?? 0)) * 100);
        line = pct <= 0 ? `The Sun is in eclipse: ${theName(sky.eclipsedBy, ctx)} hides all of it.` : `The Sun is in eclipse: ${theName(sky.eclipsedBy, ctx)} hides part of it, and ${pct}% of it still shows.`;
      } else if (onGround) {
        // within a Sun's width of the horizon it is rising or setting; a world with air then has a twilight (taken
        // to last until the Sun is 6 degrees down, as civil twilight is on Earth), an airless one goes straight to night
        const down = Math.max(1, Math.round(-sun.altDeg));
        const air = safe(() => skyview.skyKindFromGround?.(obs.host), null) === 'air';
        // (the same rule as the copied description: the disc cut by the true horizon, or its centre within 0.75° of level)
        if (safe(() => skyview.sunOnHorizon(sun, obs), Math.abs(sun.altDeg) < 0.75)) line = 'The Sun is on the horizon.';
        else if (sky.sunUp) line = `It is daytime: the Sun is ${heightWords(sun.altDeg)}.`;
        else if (air && sun.altDeg > -6) line = `It is twilight: the Sun is ${down}° below the horizon.`;
        else line = `It is night: the Sun is ${down}° below the horizon.`;
      } else if (hostName) {
        line = sky.sunUp ? 'This place is in sunlight.' : `The Sun is behind ${hostName}: this place is in its shadow.`;
      } else line = 'This place is in sunlight.';
      html += `<p class="bt-sun-line">${esc(line)}</p>`;
    }
    const rows = seen.map((e) => rowHtml(e, obs));
    if (rows.length > MAX_ROWS) {
      html += rows.slice(0, MAX_ROWS).join('');
      html += `<details class="bt-more" ${moreOpen ? 'open' : ''}><summary>And ${rows.length - MAX_ROWS} fainter ${rows.length - MAX_ROWS === 1 ? 'thing' : 'things'}</summary>${rows.slice(MAX_ROWS).join('')}</details>`;
    } else html += rows.join('');
    if (!rows.length && !hazeHides) html += '<p class="muted">Nothing but stars is above the horizon just now.</p>';
    if (below.length) html += `<p class="bt-hidden-line">${onGround ? 'Below the horizon' : `Behind ${esc(hostName ?? 'the world below')}`}: ${esc(names(below))}.</p>`;
    for (const [id, list] of behind) html += `<p class="bt-hidden-line">Behind ${esc(theName(id, ctx))}: ${esc(names(list))}.</p>`;
    return html;
  }

  function renderLook(info) {
    const obs = last?.obs;
    const node = f('looking');
    if (!info || !obs?.ok) { setText(node, ''); for (const b of el.querySelectorAll('[data-fov]')) b.setAttribute('aria-pressed', 'false'); return; }
    setText(node, `Looking ${directionWords(info.azDeg, info.altDeg, obs.bearing)}. Field of view ${fovText(info.fovDeg)}.`);
    for (const b of el.querySelectorAll('[data-fov]')) b.setAttribute('aria-pressed', String(Math.abs(Number(b.dataset.fov) - info.fovDeg) < 0.02 * info.fovDeg));
  }

  function renderEvents(s, obs) {
    const here = events.key === eventKey(s);
    for (const [kind, label, words] of EVENTS) {
      const btn = el.querySelector(`[data-ev=${kind}]`);
      const res = here ? events.res.get(kind) : undefined;
      // known without a search: no horizon means no sunrise, and eclipses are not looked for from a ship under way
      const none = res === null || (!!obs?.ok && (kind === 'eclipse' ? obs.kind === 'flight' : !obs.host));
      setText(btn, label);
      btn.removeAttribute('aria-busy');
      btn.setAttribute('aria-disabled', String(none));
      btn.title = none ? noEventReason(kind, obs) : res ? `${res.text || formatJd(res.jd)} Click to move the clock there and turn to the Sun.` : `Moves the clock to ${words} here, and turns the view to the Sun.`;
    }
    // the sentence of the moment the clock was moved to, for as long as the clock stays there
    setText(f('eventText'), jumped && Math.abs(jumped.jd - s.jd) < 1e-7 ? jumped.text : '');
  }

  /**
   * The sentence of an event once the clock stands on it. The search words it from before ("Sunset in 5 h 12 min, at
   * 2026-12-22 14:31 UTC."); afterwards that reads "Sunset at 2026-12-22 14:31 UTC. The clock moved forward 5 h 12 min."
   */
  function arrivedText(r, fromJd) {
    const text = typeof r.text === 'string' ? r.text : '';
    const said = text.replace(/^([^.,]*?) in [^,]+, at /, '$1 at ') || `${formatJd(r.jd)}.`;
    const moved = safe(() => skyview.durationInWords(r.jd - fromJd), '');
    return moved ? `${said} The clock moved forward ${moved}.` : said;
  }

  function refresh(force = false) {
    const s = store.get();
    if (!active || !s.beThere) return;
    // (a press that began in the panel and ended outside the window is forgotten after three seconds)
    if (held && !force && performance.now() - lastPointerT < 3000) { owed = true; return; }
    lastRefresh = performance.now();
    const cur = compute(s);
    last = cur;
    const info = viewInfo();
    const { obs } = cur;
    const spec = s.beThere.spec;
    if (specKey(spec) !== shownPlace) {
      // another place: what was said and copied about the last one no longer applies
      shownPlace = specKey(spec);
      jumped = null;
      moreOpen = false;
      f('copyBox').hidden = true;
    }
    const fallbackName = spec.kind === 'object' ? (s.ctx.byId.get(spec.id)?.name ?? 'This place') : `${nameOf(spec.body, s.ctx)} at ${placeText(spec.lat, spec.lon)}`;
    // (when a place has no view, its `label` is the sentence that says why, not a name)
    const label = (obs.ok && obs.label) || fallbackName;
    // "Olympus Base, on Mars at 18.65° N, 226.20° E": the name stands out, the rest follows on its own line
    const own = spec.kind === 'object' ? s.ctx.byId.get(spec.id)?.name : null;
    setHtml(f('place'), own && label.startsWith(`${own}, `) ? `<b>${esc(own)}</b><span class="bt-place-rest">${esc(label.slice(own.length + 2))}</span>` : `<b>${esc(label)}</b>`);
    setText(f('date'), formatJd(s.jd));
    f('problem').hidden = obs.ok;
    // no place, no picture: the view is covered with the reason while the place cannot be stood on (it used to go
    // on showing a sky from where the place last was, for any later date)
    appEl.classList.toggle('bt-gone', !obs.ok);
    for (const node of el.querySelectorAll('.bt-live')) node.hidden = !obs.ok;
    for (const inp of el.querySelectorAll('input[data-o]')) inp.checked = !!s.beThere[inp.dataset.o];
    if (!obs.ok) {
      setText(f('problem'), obs.reason === 'unavailable' ? 'The view from a place is not available in this build.' : whyNot(obs, fallbackName));
      setText(f('frame'), '');
      setHtml(f('badges'), '');
      return;
    }
    setText(f('frame'), frameNote(obs, s.ctx));
    // What is not from data is marked, with the reason on hover (brief ground rule 2): the made-up landscape, and a
    // parking orbit the app had to assume for a ship it draws at the centre of a planet.
    const ground = info ? !!info.groundIllustrative : obs.kind === 'surface';
    // (and the colours of a sky: they come from a model of the air, not from photographs)
    const skyMade = ground && info?.sky && info.sky !== 'none';
    setHtml(f('badges'), `${ground ? `<span class="badge badge-warn" title="${esc(info?.note || info?.groundNote || GROUND_NOTE)}">Ground is illustrative</span>` : ''}${
      skyMade ? '<span class="badge badge-warn" title="The colours and brightness of this sky are worked out from a simple model of how the air here scatters sunlight. They are not taken from photographs.">Sky colours are illustrative</span>' : ''}${
      obs.illustrative ? `<span class="badge badge-warn" title="${esc(obs.note || 'Part of this place is an assumption.')}">${obs.kind === 'orbit' ? 'Parking orbit is illustrative' : 'Place is partly illustrative'}</span>` : ''}`);
    renderLook(info);
    const opaque = opaquePlace(cur, info);
    setHtml(f('sky'), skyHtml(s, cur, opaque));
    f('hazeOpt').hidden = !opaque;
    f('hazeNote').hidden = !(opaque && s.beThere.clearHaze);
    planEvents(s, obs);
    renderEvents(s, obs);
  }

  /** Ask for a refresh; they are spaced out, since time may be running. */
  function schedule() {
    if (!active || timer) return;
    const wait = Math.max(0, REFRESH_MS - (performance.now() - lastRefresh));
    timer = setTimeout(() => { timer = null; refresh(); }, wait);
  }

  /** Twice a second: follow the view as the user looks around and zooms (the store does not see that). */
  function followLook() {
    const info = viewInfo();
    const key = info ? `${info.azDeg.toFixed(1)}|${info.altDeg.toFixed(1)}|${info.fovDeg.toFixed(2)}` : '';
    // what the view knows about the sky and the ground arrives with its first drawn frame: show it then
    const flags = info ? `${info.sky}|${!!info.groundIllustrative}` : '';
    if (flags !== lookFlags) { lookFlags = flags; schedule(); }
    if (key === lookKey) return;
    lookKey = key;
    renderLook(info);
  }

  // ---------------------------------------------------------------- the moments the clock can be moved to

  const eventKey = (s) => `${specKey(s.beThere.spec)}|${s.jd}|${s.ctx.version}`;

  /** One search, from the current time (a moment later when the clock already stands on such a moment). */
  function findEvent(s, kind) {
    if (!skyview?.nextEvent) return null;
    const from = jumped && jumped.kind === kind && Math.abs(jumped.jd - s.jd) < 1e-7 ? s.jd + 2 / 1440 : s.jd;
    const r = safe(() => skyview.nextEvent(s.beThere.spec, from, s.ctx, kind));
    return r && Number.isFinite(r.jd) && r.jd > s.jd ? r : null;
  }

  /** Once the time has stood still for a moment, find sunrise, sunset and noon, one at a time, so the buttons can say when. */
  function planEvents(s, obs) {
    const key = eventKey(s);
    if (events.key !== key) { events = { key, res: new Map() }; clearTimeout(eventTimer); eventTimer = null; }
    if (eventTimer || s.playing || !skyview?.nextEvent) return;
    const place = specKey(s.beThere.spec);
    const todo = EVENTS_AHEAD.filter((kind) => !events.res.has(kind) && !slowSearches.has(`${place}|${kind}`) && obs.host);
    if (!todo.length) return;
    const step = () => {
      eventTimer = null;
      const now = store.get();
      if (!active || !now.beThere || now.playing || eventKey(now) !== key) return;
      const kind = todo.shift();
      const t0 = performance.now();
      events.res.set(kind, findEvent(now, kind));
      if (performance.now() - t0 > EVENT_SLOW_MS) slowSearches.add(`${place}|${kind}`);
      renderEvents(now, last?.obs);
      if (todo.length) eventTimer = setTimeout(step, 30);
    };
    eventTimer = setTimeout(step, EVENT_PAUSE_MS);
  }

  /**
   * The clock has just been moved to a sunrise, sunset, noon or eclipse: turn the view to the Sun, which is what the
   * moment is about. At sunrise and sunset the view is aimed a little above the Sun, so that the horizon lies in the
   * lower part of the picture. (The direction is worked out afresh for the new time: the 3D view has not drawn it yet.)
   */
  function turnToSun(kind) {
    const sun = compute()?.sky?.sun;
    const api = viewApi();
    if (!sun || !api?.lookAt) return;
    const fov = viewInfo()?.fovDeg ?? 60;
    const lift = kind === 'sunrise' || kind === 'sunset' ? 0.15 * fov : 0;
    safe(() => api.lookAt(sun.azDeg, Math.min(89, sun.altDeg + lift)));
    setTimeout(followLook, 150);
  }

  /** A button was pressed: move the story clock to that moment, show its sentence and turn to the Sun. */
  function jumpTo(kind, btn) {
    const s = store.get();
    if (!s.beThere || !last?.obs?.ok) return;
    if (btn.getAttribute('aria-disabled') === 'true') { app.toast(noEventReason(kind, last.obs), 'info', 5000); return; }
    const go = () => {
      const now = store.get();
      if (!now.beThere) return;
      const key = eventKey(now);
      if (events.key !== key) events = { key, res: new Map() };
      if (!events.res.has(kind)) events.res.set(kind, findEvent(now, kind));
      const r = events.res.get(kind);
      if (!r) { app.toast(noEventReason(kind, last?.obs), 'info', 5000); renderEvents(now, last?.obs); return; }
      jumped = { kind, jd: r.jd, text: arrivedText(r, now.jd) };
      store.set({ jd: r.jd, playing: false });
      turnToSun(kind);
    };
    if (events.key === eventKey(s) && events.res.has(kind)) { go(); return; }
    // the search can take a moment: say so first, then search
    setText(btn, 'Searching…');
    btn.setAttribute('aria-busy', 'true');
    setTimeout(go, 30);
  }

  // ---------------------------------------------------------------- copy description, save picture

  /**
   * The short factual paragraph for the current place and time, or '' when there is none. It always describes the
   * real sky: with "Clear the haze (not real)" switched on it still says that the haze hides everything, and what
   * lies behind it.
   */
  function describe() {
    const s = store.get();
    const cur = compute(s);
    if (!cur?.obs?.ok || !skyview?.describeSky) return '';
    const real = s.beThere.clearHaze ? safe(() => skyview.skyFrom(cur.obs, s.jd, s.ctx, { clearHaze: false })) : cur.sky;
    if (!real) return '';
    return safe(() => skyview.describeSky(cur.obs, real, s.jd), '') || '';
  }

  async function copyDescription() {
    const text = describe();
    if (!text) { app.toast('There is no sky to describe from this place just now.', 'error'); return; }
    const box = f('copyBox'), area = f('copyText');
    let ok = false;
    try { if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); ok = true; } } catch { ok = false; }
    if (ok) { box.hidden = true; app.toast('Description copied. Paste it into your notes.', 'success'); return; }
    // The browser refused (it can, for a file opened from disk): show the text in a small box, selected.
    area.value = text;
    box.hidden = false;
    area.focus();
    area.select();
    let old = false;
    try { old = document.execCommand('copy'); } catch { old = false; }
    app.toast(old ? 'Description copied. It is also shown in the panel.' : 'The browser did not allow copying. The text is selected in the panel: press Ctrl+C.', old ? 'success' : 'info', 6000);
  }

  /** "View from Olympus Base 2026-12-22 0600 UTC.png": the place and the date. */
  function pictureName(s) {
    const spec = s.beThere.spec;
    const place = spec.kind === 'object' ? (s.ctx.byId.get(spec.id)?.name ?? 'a place')
      : `${nameOf(spec.body, s.ctx)} ${Math.abs(spec.lat).toFixed(2)}${spec.lat < 0 ? 'S' : 'N'} ${normLon(spec.lon).toFixed(2)}E`;
    const base = `View from ${place} ${formatJd(s.jd).replace(':', '')}`;
    return `${base.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim()}.png`;
  }

  /**
   * Save the 3D view alone as a PNG of the given size (pixels) and offer it as a download.
   * @returns {Promise<boolean>} true when a picture was made
   */
  async function savePicture(width, height) {
    const s = store.get();
    if (!s.beThere) return false;
    if (typeof app.view?.savePicture !== 'function') { app.toast('Saving a picture is not available in this build.', 'error', 5000); return false; }
    const buttons = [...el.querySelectorAll('[data-pic]')];
    for (const b of buttons) b.disabled = true;
    try {
      const blob = await app.view.savePicture({ width, height });
      if (!(blob instanceof Blob) || !blob.size) throw new Error('no picture');
      // the size is part of the name, so the three sizes of one view do not overwrite each other
      const name = pictureName(s).replace(/\.png$/, ` ${width}x${height}.png`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      app.toast(`Picture saved: ${name} (${width} x ${height}).${EDITION === 'full' ? ' Before publishing it, see Help: Maps & picture credits.' : ''}`, 'success', 7000);
      return true;
    } catch (err) {
      console.warn('View from here: save picture', err);
      app.toast('The picture could not be made at that size. Try a smaller one.', 'error', 6000);
      return false;
    } finally {
      for (const b of buttons) b.disabled = false;
    }
  }

  /** The size of the view as it is drawn in this window, in real pixels (never more than 3840 x 2160). */
  function windowSize() {
    const c = document.querySelector('#canvas-host canvas.gl-canvas');
    let w = c?.width || 1280, h = c?.height || 720;
    const k = Math.min(1, 3840 / w, 2160 / h);
    return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
  }

  // ---------------------------------------------------------------- showing and hiding

  /** Show or hide the choice of picture sizes under "Save picture". */
  function showSizes(on, byKey = false) {
    f('picSizes').hidden = !on;
    el.querySelector('[data-a=pic]').setAttribute('aria-expanded', String(on));
    if (on && byKey) el.querySelector('[data-pic]').focus();
  }

  function setCollapsed(v, byKey = false) {
    collapsed = v;
    appEl.classList.toggle('bt-collapsed', active && collapsed);
    const strip = el.querySelector('[data-a=expand]'), chevron = el.querySelector('[data-a=collapse]');
    strip.hidden = !collapsed;
    chevron.setAttribute('aria-expanded', String(!collapsed));
    if (byKey) (collapsed ? strip : chevron).focus();
  }

  function setActive(on) {
    active = on;
    el.hidden = !on;
    appEl.classList.toggle('be-there', on);
    if (!on) appEl.classList.remove('bt-gone');
    clearTimeout(timer); timer = null;
    clearTimeout(eventTimer); eventTimer = null;
    clearInterval(lookTimer); lookTimer = null;
    // The search box, Add, and the Scenario and Tools menus change what is selected or followed, or the scenario
    // itself, which the view is standing in: they wait until the view is left.
    for (const node of dimmed) { node.removeAttribute('inert'); node.classList.remove('bt-dim'); }
    dimmed = [];
    if (on) {
      const top = document.getElementById('topbar');
      const nodes = [document.getElementById('scenario-name'), top?.querySelector('.search-wrap'), document.getElementById('btn-add'),
        document.getElementById('scenario-menu-btn')?.parentElement, document.getElementById('tools-menu-btn')?.parentElement];
      for (const node of nodes) {
        if (!node || node.hasAttribute('inert')) continue;
        node.setAttribute('inert', '');
        node.classList.add('bt-dim');
        dimmed.push(node);
      }
      app.closeMenus?.();
      // the control that started the view is about to be hidden: do not leave the keys with it
      if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) document.activeElement.blur();
      events = { key: '', res: new Map() };
      lookKey = '';
      lookFlags = '';
      shownPlace = '';
      setCollapsed(false);
      showSizes(false);
      refresh(true);
      el.querySelector('.bt-body').scrollTop = 0;
      el.querySelector('.bt-sky-wrap').scrollTop = 0;
      lookTimer = setInterval(followLook, LOOK_MS);
    } else {
      appEl.classList.remove('bt-collapsed');
      last = null;
    }
  }

  // ---------------------------------------------------------------- events of the panel

  el.addEventListener('pointerdown', () => { held = true; lastPointerT = performance.now(); });
  const release = () => { if (!held) return; held = false; if (owed) { owed = false; setTimeout(schedule, 0); } };
  window.addEventListener('pointerup', release, true);
  window.addEventListener('pointercancel', release, true);

  el.addEventListener('click', (ev) => {
    const btn = ev.target.closest('button');
    if (!btn || !el.contains(btn)) return;
    const byKey = ev.detail === 0;
    // after a mouse click the keys go back to the app (Space would otherwise press the button again)
    if (!byKey) btn.blur();
    if (btn.dataset.look) {
      const id = btn.dataset.look;
      const api = viewApi();
      const e = entriesOf(last?.sky).find((x) => x.id === id);
      const turned = safe(() => api?.lookAtBody?.(id));
      if ((turned === false || !api?.lookAtBody) && e) safe(() => api?.lookAt?.(e.azDeg, e.altDeg));
      setTimeout(followLook, 120);
    } else if (btn.dataset.fov) {
      safe(() => viewApi()?.setFov?.(Number(btn.dataset.fov)));
      setTimeout(followLook, 120);
    } else if (btn.dataset.ev) jumpTo(btn.dataset.ev, btn);
    else if (btn.dataset.pic) {
      const [w, h] = btn.dataset.pic === 'window' ? windowSize() : btn.dataset.pic.split('x').map(Number);
      showSizes(false);
      savePicture(w, h);
    } else if (btn.dataset.a === 'pic') showSizes(f('picSizes').hidden, byKey);
    else if (btn.dataset.a === 'copy') copyDescription();
    else if (btn.dataset.a === 'collapse') setCollapsed(true, byKey);
    else if (btn.dataset.a === 'expand') setCollapsed(false, byKey);
    else if (btn.dataset.a === 'leave') exitBeThere();
    else if (btn.dataset.a === 'leave-keep') exitBeThere({ keepTime: true });
  });
  el.addEventListener('change', (ev) => {
    const inp = ev.target.closest('input[data-o]');
    if (!inp) return;
    setBeThereOptions({ [inp.dataset.o]: inp.checked });
    if (performance.now() - lastPointerT < 1500) inp.blur();
  });
  el.addEventListener('toggle', (ev) => { if (ev.target.matches?.('details.bt-more')) moreOpen = ev.target.open; }, true);
  // Esc in the box of the copied text closes the box, not the view
  f('copyText').addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    ev.stopPropagation();
    f('copyBox').hidden = true;
    ev.target.blur();
  });

  store.subscribe((s, changed) => {
    if (changed.includes('beThere') && !!s.beThere !== active) { setActive(!!s.beThere); return; }
    if (!s.beThere) return;
    if (changed.includes('beThere')) { refresh(true); return; } // another place, or an option: at once
    if (changed.some((k) => k === 'jd' || k === 'objects' || k === 'ctx' || k === 'playing')) schedule();
  });

  // ---------------------------------------------------------------- keys
  // The app's own Esc order lives in src/ui/commandBar.js: dialogs and menus, targeting, measuring, then the selection.
  // This listener runs before it (capture phase) and adds two steps in their place: a globe pick in progress is
  // cancelled after dialogs and menus, and the view is left after targeting and measuring. It then stops the key, so
  // that the selection just put back is not cleared by the same press.
  document.addEventListener('keydown', (ev) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const s = store.get();
    if (!s.beThere && !s.globePick) return;
    if (modalOpen()) return;
    const t = ev.target;
    const typing = t instanceof HTMLElement && (t.isContentEditable || /^(TEXTAREA|SELECT)$/.test(t.tagName)
      || (t.tagName === 'INPUT' && !/^(checkbox|radio|button|range)$/.test(t.type)));
    if (typing) return;
    const stop = () => { ev.stopPropagation(); ev.preventDefault(); app.view?.invalidate?.(3); };
    if (ev.key === 'Escape') {
      if (document.querySelector('.menu-pop:not([hidden]), .drive-pop:not([hidden])')) return; // menus close first
      if (s.globePick) { cancelGlobePick(app); stop(); return; }
      if (s.command || s.measureArmed) return; // targeting and measuring are cancelled first
      if (s.beThere) { exitBeThere(); stop(); }
      return;
    }
    if (!s.beThere) return;
    // G, T and C act on the selection and the map camera, O and I on the two panels that are put away: not now
    if (/^[gtcoi]$/i.test(ev.key)) stop();
  }, true);

  setActive(!!store.get().beThere);

  return {
    /** { obs, sky } for the current place and time, worked out afresh (null when the view is off). */
    current: () => compute(),
    describe,
    savePicture,
    refresh: () => refresh(true),
  };
}
