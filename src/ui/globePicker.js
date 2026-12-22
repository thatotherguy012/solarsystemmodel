// "Pick on globe" (brief 2.1): asking the user to click a place on a world. The 3D view does the work (it flies to
// the world, shows the coordinates under the pointer and reports the click: app.view.pickOnGlobe); this module is the
// small banner shown meanwhile, the one function the rest of the interface calls to ask for a place, and the few
// helpers about places that the object form, the inspector and the "View from here" panel share.
import { store } from '../sim/store.js';
import { getBody } from '../sim/ephemeris.js';
import { nameOf } from '../sim/custom.js';

/** The four giant planets have no ground to stand on, and neither has the Sun. Every other natural body has. */
const NO_GROUND = new Set(['jupiter', 'saturn', 'uranus', 'neptune']);

/** True for a natural body with solid ground: a place on it can be given a latitude and a longitude. */
export function hasSolidSurface(id) {
  const b = getBody(id);
  return !!b && b.type !== 'star' && !NO_GROUND.has(id);
}

/** "18.65° N, 226.20° E": latitude north positive, longitude east positive (0 to 360), as everywhere in the app. */
export function placeText(lat, lon) {
  const la = Number(lat), lo = normLon(Number(lon));
  if (!Number.isFinite(la) || !Number.isFinite(lo)) return '';
  return `${Math.abs(la).toFixed(2)}° ${la < 0 ? 'S' : 'N'}, ${lo.toFixed(2)}° E`;
}

/**
 * A longitude brought into 0 (inclusive) to 360 (exclusive), east positive. A value already in that range comes back
 * untouched, so that what was typed is what is saved.
 */
export function normLon(lon) {
  if (lon >= 0 && lon < 360) return lon;
  const v = ((lon % 360) + 360) % 360;
  return v >= 360 ? 0 : v;
}

/** The name of a world as it reads inside a sentence: "Mars", "Vesta", "the Moon". */
export function worldName(id, ctx) {
  return id === 'moon' ? 'the Moon' : id === 'sun' ? 'the Sun' : nameOf(id, ctx);
}

/** True when a co-located motion carries a place (both a latitude and a longitude). */
export const hasPlace = (m) => !!m && Number.isFinite(m.lat) && Number.isFinite(m.lon);

/** Places are kept to a hundredth of a degree: about 600 m on Mars, finer than the ground that is drawn there. */
const round2 = (x) => Math.round(x * 100) / 100;

/** The pick in progress (only one at a time): its `finish(value)` settles the promise of pickPlace. */
let pending = null;

/**
 * Ask the user to click a place on a world. Resolves { lat, lon } (degrees, rounded to 0.01) or null when the user
 * cancels (Esc or the banner's Cancel button) or the view cannot do it.
 * @param {Object} app application facade (view, toast)
 * @param {string} bodyId a natural body with solid ground
 * @returns {Promise<{lat:number, lon:number}|null>}
 */
export function pickPlace(app, bodyId) {
  if (pending) cancelGlobePick(app);
  if (typeof app.view?.pickOnGlobe !== 'function') {
    app.toast('Picking a place on the globe is not available in this build.', 'error', 5000);
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let done = false;
    const mine = { finish: null };
    mine.finish = (value) => {
      if (done) return;
      done = true;
      if (pending === mine) pending = null;
      // the view clears this itself; make sure the banner cannot be left behind
      if (store.get().globePick) store.set({ globePick: null });
      resolve(value);
    };
    pending = mine;
    let asked;
    try { asked = app.view.pickOnGlobe(bodyId); } catch { mine.finish(null); return; }
    // the banner is shown while this is set; the view normally sets it as it starts
    if (!done && !store.get().globePick) store.set({ globePick: { body: bodyId } });
    Promise.resolve(asked).then((pt) => {
      const lat = Number(pt?.lat), lon = Number(pt?.lon);
      if (!pt || !Number.isFinite(lat) || !Number.isFinite(lon)) { mine.finish(null); return; }
      mine.finish({ lat: round2(Math.max(-90, Math.min(90, lat))), lon: normLon(round2(normLon(lon))) });
    }, () => mine.finish(null));
  });
}

/**
 * Cancel the pick in progress, if any. Returns true when there was one.
 * @param {Object} app
 */
export function cancelGlobePick(app) {
  if (!store.get().globePick && !pending) return false;
  try { app.view?.cancelGlobePick?.(); } catch { /* the view was not picking after all */ }
  pending?.finish(null);
  if (store.get().globePick) store.set({ globePick: null });
  return true;
}

/**
 * The banner over the view while a place is being picked.
 * @param {Object} app
 */
export function initGlobePicker(app) {
  const el = document.getElementById('globe-pick-banner');
  if (!el) return;
  const appEl = document.getElementById('app');
  function render() {
    const pick = store.get().globePick;
    // the tip strip sits where the banner goes: it steps aside meanwhile (src/styles.css)
    appEl?.classList.toggle('globe-picking', !!pick);
    if (!pick) { el.hidden = true; return; }
    el.hidden = false;
    el.innerHTML = '<span>Click the place on <b></b>. Drag to turn the globe; it is shown evenly lit, like a map, so no side is in the dark. Esc cancels.</span><button class="btn small" data-a="cancel" title="Stop picking a place">Cancel</button>';
    el.querySelector('b').textContent = worldName(pick.body, store.get().ctx);
  }
  el.addEventListener('click', (ev) => { if (ev.target.closest('[data-a=cancel]')) cancelGlobePick(app); });
  store.subscribe((_s, changed) => { if (changed.includes('globePick')) render(); });
  render();
}
