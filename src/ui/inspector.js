// The inspector: a sheet on the right with the selected object (src/ui/panels.js says when it is there). Name and a
// plain-language status line on top, then the facts (distances, signal delay, speed, trip), what can be done with it,
// the notes, and the small print last: how far the position can be trusted, and what in the picture is real and what
// is illustrative, folded into one line ("About this picture"). The technical tabs (Overview · Distances · Orbit) are
// behind "Details" in Simple mode and shown directly in Full mode. The commands of a ship are on the bar over the
// picture (src/ui/commandBar.js) and not repeated here. §8, v3.
import { AU_KM, LIGHT_S_PER_AU, GM_SUN, auDay2ToMS2, G0_M_S2 } from '../astro/constants.js';
import { scenicProvenance, shadowNow } from './provenance.js';
import { orbitModelLine, orbitModelNote, positionNote, roundUp } from './orbitNote.js';
import { measuredWorst } from '../sim/accuracy.js';
import { vsub, vlen } from '../astro/vec3.js';
import { stateToElements } from '../astro/kepler.js';
import { formatJd } from '../astro/time.js';
import { store, patchObject } from '../sim/store.js';
import { getBody, getState, getMu, isMuEstimated, moonsOf, allBodies } from '../sim/ephemeris.js';
import {
  customState, existsAt, nameOf, nameOfStop, motionSummary, positionOf, velocityOf, muOf, routePhase, legData, isFlybyStop,
  isWaypoint, driveOf, driftResult, TYPE_GLYPHS, problemOf, onProblems, isJoined,
} from '../sim/custom.js';
import { onTrajectoryUpdate } from '../sim/trajectory.js';
import { ballisticSummary, legPassesThroughLater } from '../sim/legPhysics.js';
import { TYPE_LABELS } from '../data/catalog.js';
import { fmtAu, fmtKm, fmtMkm, fmtDist, fmtKmS, fmtSpeedKmS, fmtLightTime, fmtG, fmtDeg, fmtDuration, fmtNum, esc } from './format.js';
import { ballisticHtml, auditHtml, flybysHtml, routeDeltaVHtml, thrustHtml, passesThroughHtml, legWarningsHtml } from './legInfo.js';
import { statusOf, tripFacts, whenText } from './status.js';
import { askDeleteObject } from './deleteObject.js';
import { viewFromObject, viewFromSurface } from './beThere.js';
import { hasSolidSurface, hasPlace, placeText, worldName } from './globePicker.js';
import { groupsNow, groupsOf, staysOf, isFleet, FLEET_SHIPS } from '../sim/fleets.js';
import { changeFaction, detach, askAddShips, askJoin, askNewFleet } from './fleetUi.js';

const TABS = [['overview', 'Overview'], ['distances', 'Distances'], ['orbit', 'Orbit']];
/** Throttle for live refreshes (fast enough to follow timeline scrubbing). */
const REFRESH_MS = 100;
const DETAILS_KEY = 'ssm.ui.detailsOpen';
const ABOUT_KEY = 'ssm.ui.aboutPictureOpen';
/** The ships of a fleet are named on one line of its card: as many as have room in so many letters. */
const NAMES_ROOM = 18;
/** Counts the visits to a notes box: everything typed during one visit is one step of the history. */
let noteVisits = 0;

/** State (r, v) of any id at jd. */
function stateOf(id, jd, ctx) {
  if (getBody(id)) return getState(id, jd);
  const o = ctx.byId.get(id);
  if (!o) return null;
  return { r: positionOf(id, jd, ctx), v: velocityOf(id, jd, ctx) };
}

/** Parent id used for relative quantities. */
function parentOf(id, ctx) {
  const b = getBody(id);
  if (b) return b.parent;
  const o = ctx.byId.get(id);
  const m = o?.motion;
  if (isJoined(m)) return parentOf(m.parent, ctx); // (in a fleet: what its fleet is at)
  if (m?.kind === 'orbit' || m?.kind === 'colocated') return m.parent ?? 'sun'; // (placed at the kept place of a deleted object: no parent to compare with)
  return 'sun';
}

/** @param {Object} app */
export function initInspector(app) {
  const host = document.getElementById('inspector-body');
  let tab = 'overview';
  try { tab = localStorage.getItem('ssm.ui.inspectorTab') || 'overview'; } catch { /* ignore */ }
  let detailsOpen = false;
  try { detailsOpen = localStorage.getItem(DETAILS_KEY) === '1'; } catch { /* ignore */ }
  let aboutOpen = false;
  try { aboutOpen = localStorage.getItem(ABOUT_KEY) === '1'; } catch { /* ignore */ }
  let sortKey = 'dist', sortDir = 1;
  let builtFor = undefined;
  /** the fleet whose ships are all shown (null: the first few) */
  let allShipsOf = null;
  /** whether the selection had a place when the inspector was last built (false: it is set aside) */
  let placedBuilt = true;
  let lastRefresh = 0, pending = null;

  const simple = () => store.get().detail !== 'full';

  function shell(s) {
    const id = s.selection;
    if (!id) {
      host.innerHTML = `
        <div class="insp-empty">
          <p>Click a body or object (in the view or the list) to inspect it.</p>
          <p class="muted">Drag to rotate · right-drag to pan · wheel to zoom · Esc or a click on empty space clears the selection.</p>
          <p class="muted">Select a ship and press <kbd>G</kbd> to send it somewhere, <kbd>T</kbd> to intercept something.</p>
        </div>`;
      return;
    }
    const b = getBody(id);
    const o = b ? null : s.ctx.byId.get(id);
    if (!b && !o) { host.innerHTML = '<div class="insp-empty">Selection no longer exists.</div>'; return; }
    const color = b ? b.color : groupsNow(s).colorOf(id);
    const name = b ? b.name : o.name;
    const sub = b ? (TYPE_LABELS[b.type] ?? b.type) : `${o.type[0].toUpperCase()}${o.type.slice(1)}`;
    const drive = o ? driveOf(o) : null;
    const extra = s.multiSelection.filter((x) => x !== id).length;
    // an object that is set aside has no place: nothing to follow, to measure from, to plan from or to stand at
    const placed = !o || !problemOf(id, s.ctx);
    placedBuilt = placed;
    host.innerHTML = `
      <div class="insp-head">
        <span class="dot big" data-f="dot" style="background:${esc(color)}"></span>
        <div class="insp-title">
          <div class="insp-name">${o ? `<span class="glyph" data-f="glyph" style="color:${esc(color)}">${TYPE_GLYPHS[o.type] ?? ''}</span> ` : ''}${esc(name)}<span class="muted" data-f="count"></span></div>
          <div class="insp-sub">${esc(sub)}${o ? ' · <span data-f="faction"></span>' : ''}${drive ? `<span class="nowrap">${drive.kind === 'torch' ? `torch ${fmtG(drive.accelG)}` : 'coast drive'}</span>` : o ? '<span>custom object</span>' : ''}</div>
        </div>
      </div>
      <p class="status-line" data-f="status"></p>
      ${extra ? `<p class="multi-note">+ ${extra} more selected (shift-click) — commands apply to all${[id, ...s.multiSelection].every((x) => FLEET_SHIPS.has(s.ctx.byId.get(x)?.type)) ? ' · <button class="lk" data-act="new-fleet">Make a fleet of them…</button>' : ''}</p>` : ''}
      <div class="insp-badges" data-f="badges"></div>
      ${simple() ? '<div class="simple-card" data-f="simple"></div>' : ''}
      ${o ? '<div class="insp-group" data-f="group"></div>' : ''}
      <div class="insp-actions">
        ${placed ? `<button class="btn small" data-act="focus" title="Make the camera follow this object">Follow</button>
        <button class="btn small" data-act="measure" title="Measure from this object to the next one you click">Measure to…</button>
        <button class="btn small" data-act="plan" title="Open the travel planner from here">Plan trip</button>` : ''}
        ${o ? '<button class="btn small" data-act="edit" title="Edit name, type, drive, motion and route">Edit</button>' : ''}
        ${o && placed ? '<button class="btn small" data-act="view-here" title="Stand at this place and look around: the sky as it is from here at this moment">View from here</button>' : ''}
        ${o ? '<span data-f="fleet-acts" class="fleet-acts"></span>' : ''}
        ${b && hasSolidSurface(id) ? '<button class="btn small" data-act="view-surface" title="Click a place on this world, then stand there and look at its sky">View from the surface…</button>' : b ? '<div class="muted small no-ground">No ground to stand on here. For a view, add a station in orbit round it (+ Add) and use “View from here” on the station.</div>' : ''}
      </div>
      ${simple() && o ? `${o.notes ? '<div class="section-title notes-title">Notes</div>' : ''}<textarea class="notes" data-notes rows="2" aria-label="Notes" placeholder="Notes (saved automatically)"></textarea>` : ''}
      ${b ? '<div class="pos-note" data-f="position"></div>' : ''}
      ${b ? `<details class="insp-about" data-f="about" hidden ${aboutOpen ? 'open' : ''}><summary data-f="about-line">About this picture</summary><div class="provenance" data-f="provenance"></div></details>` : ''}
      ${simple() ? `<details class="insp-details" data-f="details" ${detailsOpen ? 'open' : ''}><summary>Details</summary>
          <div class="tabs" role="tablist">${TABS.map(([k, l]) => `<button role="tab" class="tab" data-tab="${k}" aria-selected="${k === tab}">${l}</button>`).join('')}</div>
          <div class="tab-body" data-f="body"></div>
        </details>`
      : `<div class="tabs" role="tablist">${TABS.map(([k, l]) => `<button role="tab" class="tab" data-tab="${k}" aria-selected="${k === tab}">${l}</button>`).join('')}</div>
        <div class="tab-body" data-f="body"></div>`}`;
    if (simple() && o) bindNotes(host.querySelector('textarea[data-notes]'), o);
    host.querySelector('details[data-f=details]')?.addEventListener('toggle', (ev) => {
      detailsOpen = ev.target.open;
      try { localStorage.setItem(DETAILS_KEY, detailsOpen ? '1' : '0'); } catch { /* ignore */ }
      if (detailsOpen) refresh(true);
    });
    host.querySelector('details[data-f=about]')?.addEventListener('toggle', (ev) => {
      aboutOpen = ev.target.open;
      try { localStorage.setItem(ABOUT_KEY, aboutOpen ? '1' : '0'); } catch { /* ignore */ }
    });
    renderTab(s);
  }

  function bindNotes(ta, o) {
    if (!ta) return;
    ta.value = o.notes || '';
    let visit = null;
    ta.addEventListener('focus', () => { visit = `notes:${o.id}:${++noteVisits}`; });
    ta.addEventListener('input', () => {
      visit ??= `notes:${o.id}:${++noteVisits}`;
      patchObject(o.id, { notes: ta.value }, { label: `notes of ${o.name}`, merge: visit });
    });
  }

  function renderTab(s) {
    const body = host.querySelector('[data-f=body]');
    if (!body) return;
    for (const t of host.querySelectorAll('.tab')) t.setAttribute('aria-selected', String(t.dataset.tab === tab));
    const id = s.selection;
    const o = getBody(id) ? null : s.ctx.byId.get(id);
    if (tab === 'overview') body.innerHTML = overviewSkeleton(id, o, s);
    else if (tab === 'distances') body.innerHTML = '<div data-f="dist"></div>';
    else body.innerHTML = '<div data-f="orbit"></div>';
    if (tab === 'overview' && o && !simple()) bindNotes(body.querySelector('textarea[data-notes]'), o);
    refresh(true);
  }

  function overviewSkeleton(id, o, s) {
    const b = getBody(id);
    let staticRows = '';
    if (b) {
      const muNote = isMuEstimated(id) ? ' <span class="muted">(estimated, ρ = 2000 kg/m³)</span>' : '';
      const gm = b.gmKm3S2 > 0 ? b.gmKm3S2 : getMu(id) * AU_KM ** 3 / 86400 ** 2;
      staticRows += row('Type', esc(TYPE_LABELS[b.type] ?? b.type));
      if (b.parent) staticRows += row('Parent', `<a href="#" data-goto="${b.parent}">${esc(nameOf(b.parent))}</a>`);
      const sizeTip = b.radiusNote ? ` title="${esc(b.radiusNote)}"` : '';
      const sizeMark = b.radiusSource === 'estimated' ? ` <span class="badge badge-warn"${sizeTip}>estimated</span>` : b.radiusSource === 'measured' ? ` <span class="muted"${sizeTip}>(measured)</span>` : '';
      staticRows += row('Radius', `${fmtKm(b.radiusKm)}${b.semiAxesKm ? ' mean' : ''}${sizeMark}`);
      if (b.semiAxesKm) staticRows += row('Shape', `ellipsoid ${b.semiAxesKm.map((x) => fmtNum(x, 0)).join(' × ')} km <span class="muted">(semi-axes)</span>`);
      if (b.radiusSource === 'estimated' && b.radiusNote) staticRows += row('Size note', `<span class="muted small">${esc(b.radiusNote)}</span>`);
      staticRows += row('GM', `${gm >= 1000 ? fmtNum(gm, 0) : gm.toPrecision(4)} km³/s²${muNote}`);
      staticRows += row('Mass', `${(gm / 6.6743e-20).toPrecision(4)} kg`);
      if (b.radiusKm > 0 && gm > 0) staticRows += row('Surface gravity', `${fmtG((gm / (b.radiusKm ** 2)) * 1000 / G0_M_S2)} · escape ${fmtSpeedKmS(Math.sqrt(2 * gm / b.radiusKm))}`);
      if (b.rotationHours) staticRows += row('Rotation', `${Math.abs(b.rotationHours) > 72 ? `${(Math.abs(b.rotationHours) / 24).toFixed(2)} d` : `${Math.abs(b.rotationHours).toFixed(3)} h`}${b.rotationHours < 0 ? ' (retrograde)' : ''}`);
      if (b.designation) staticRows += row('Designation', esc(b.designation));
      if (b.orbitClass) staticRows += row('Orbit class', esc(b.orbitClass));
      const line = orbitModelLine(b);
      if (line) staticRows += row('Orbit model', `${esc(line.text)} <span class="muted">(${esc(line.extra)})</span>`);
      else if (b.epochJd) staticRows += row('Elements epoch', `${formatJd(b.epochJd, { time: false })} <span class="muted">(SBDB)</span>`);
      if (b.fit?.spanYears) staticRows += row('Orbit model', `Horizons fit ${b.fit.spanYears[0]}–${b.fit.spanYears[1]}${b.locked ? ' <span class="muted">(tidally locked)</span>' : ''}`);
    } else {
      staticRows += row('Motion', esc(motionSummary(o, s.ctx)));
      staticRows += placeRow(o, s);
      const d = driveOf(o);
      if (d) staticRows += row('Drive', d.kind === 'torch' ? `torch, ${fmtG(d.accelG)} <span class="muted">(${(d.accelG * G0_M_S2).toFixed(2)} m/s²)</span>` : 'coast (ballistic transfers, impulsive burns)');
      if (o.tags?.length) staticRows += row('Tags', o.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join(' '));
      if (o.existsFromJd != null || o.existsUntilJd != null) {
        staticRows += row('Exists', `${o.existsFromJd != null ? formatJd(o.existsFromJd) : '—'} → ${o.existsUntilJd != null ? formatJd(o.existsUntilJd) : '—'}`);
      }
    }
    return `
      <dl class="kv">${staticRows}</dl>
      ${o?.motion?.kind === 'route' ? '<div class="section-title">Route</div><div data-f="route"></div>' : ''}
      <div class="section-title">State at <span data-f="when"></span></div>
      <dl class="kv" data-f="state"></dl>
      ${o && !simple() ? `<div class="section-title">Notes</div><textarea class="notes" data-notes rows="5" placeholder="Notes (saved automatically)"></textarea>` : ''}
      ${o ? '<div class="insp-actions end"><button class="btn small danger" data-act="delete" title="Delete this object. What depends on it is named first, and Undo brings it back.">Delete object</button></div>' : ''}`;
  }

  // ------------------------------------------------------------------ faction and fleet

  const dayOf = (jd) => formatJd(jd).replace(/ 00:00 UTC$| UTC$/, '');
  /** Its faction; the fleet it is in or attached to; for a fleet, its ships and the fleets that travel with it. */
  function renderGroup(s, id, o) {
    const el = host.querySelector('[data-f=group]');
    if (!el || !o || el.contains(document.activeElement) && document.activeElement.tagName === 'SELECT') return;
    const g = groupsNow(s), fleet = isFleet(o), flies = FLEET_SHIPS.has(o.type), inId = g.fleetOf(id), inOne = inId ? s.ctx.byId.get(inId) : null, fac = g.factionOf(id);
    const name = (x) => `<a href="#" data-goto="${esc(x)}">${esc(nameOf(x, s.ctx))}</a>`;
    const stay = inOne && staysOf(o).find((b) => s.jd >= b.from && s.jd < b.until), since = stay && Number.isFinite(stay.from) ? ` <span class="muted nowrap">since ${dayOf(stay.from)}</span>` : '';
    const dot = (c) => `<i class="fac-dot" style="background:${esc(c)}"></i>`;
    let html = '';
    // its faction stands in the line under the name: a list to choose from, or, in a fleet, the fleet's
    const slot = host.querySelector('[data-f=faction]');
    if (slot && s.factions.length) {
      const f = s.factions.find((x) => x.id === fac);
      setHtml(slot, inOne && !fleet ? `<span title="In a fleet a ship has the fleet's faction">${esc(f?.name ?? 'In no faction')}</span> · `
        : `<select data-faction aria-label="Faction" title="Its faction">${[...s.factions.map((x) => `<option value="${esc(x.id)}" ${x.id === fac ? 'selected' : ''}>${esc(x.name)}</option>`), `<option value="" ${f ? '' : 'selected'}>In no faction</option>`].join('')}</select> · `);
      // (its own changes and those of the fleets it has been in: what it was in, not what is noted on it)
      const all = groupsOf(s).factionsOf(id), called = (w) => esc(s.factions.find((x) => x.id === w.faction)?.name ?? 'no faction'), before = all.filter((w) => w.until <= s.jd), later = all.filter((w) => w.from > s.jd);
      if (before.length) html += row('Before', before.slice(-3).map((w) => `${called(w)} <span class="muted">until ${dayOf(w.until)}</span>`).join('<br>'));
      if (later.length) html += row('Later', later.slice(0, 3).map((w) => `${called(w)} <span class="muted">from ${dayOf(w.from)}</span>`).join('<br>'));
    }
    if (inOne && fleet) html += row('Travels with', `${name(inId)}${since} <button class="lk" data-act="detach" title="${esc(nameOf(inId, s.ctx))} sets the course until then">Detach</button>`);
    else if (inOne) html += row('Fleet', `${name(inId)}${since} <button class="lk" data-act="detach" title="Take it out of the fleet on the clock's date">Detach</button>`);
    const past = staysOf(o).filter((b) => b.until <= s.jd && s.ctx.byId.has(b.fleet)).slice(-3);
    if (past.length) html += row('Was', past.map((b) => `${fleet ? 'with' : 'in'} ${name(b.fleet)} <span class="muted">${Number.isFinite(b.from) ? `${dayOf(b.from)} to ` : 'until '}${dayOf(b.until)}</span>`).join('<br>'));
    html = html ? `<dl class="kv simple">${html}</dl>` : '';
    if (fleet) {
      const others = g.attachedTo(id);
      if (others.length) html += `<div class="section-title">Attached to it</div><div class="ship-list">${others.map((x) => `<div>${dot(g.colorOf(x))}${name(x)}<span class="muted">${g.shipsOf(x).length ? `×${g.shipsOf(x).length}` : ''}</span><button class="lk" data-act="detach" data-id="${esc(x)}">Detach</button></div>`).join('')}</div>`;
      // the ships in a line or two of names (the card stays short, and the picture clear); one to a line to detach them
      const ships = g.shipsOf(id), all = allShipsOf === id && ships.length > 0;
      let room = NAMES_ROOM;
      let shown = ships.filter((x, i) => (room -= nameOf(x, s.ctx).length + 2) >= 0 || i === 0);
      if (ships.length - shown.length === 1) shown = ships; // ("and 1 more" takes the room of the name)
      const words = `<b>${ships.length} ship${ships.length === 1 ? '' : 's'}</b>`;
      if (all) html += `<div class="section-title">${words}<button class="lk" data-act="all-ships" aria-expanded="true">Close the list</button></div>
        <div class="ship-list">${ships.map((x) => `<div>${name(x)}<button class="lk" data-act="detach" data-id="${esc(x)}" title="Take ${esc(nameOf(x, s.ctx))} out of the fleet on the clock's date">Detach</button></div>`).join('')}</div>
        ${ships.length > 1 ? '<div class="group-acts"><button class="lk" data-act="detach-all" title="Take every ship out of it on the clock\'s date. The fleet stays, without ships.">Detach all</button></div>' : ''}`;
      else if (ships.length) html += `<div class="ship-names">${words}: ${shown.map(name).join(', ')}${ships.length > shown.length ? ` and <button class="lk" data-act="all-ships" title="Show them all">${ships.length - shown.length} more</button>` : ''} · <button class="lk" data-act="all-ships" aria-expanded="false" title="Show the ships, each with a button to take it out of the fleet on the clock's date">Detach…</button></div>`;
    }
    // what can be done with it as a fleet, or as a ship that could be in one, stands with the other actions
    const acts = host.querySelector('[data-f=fleet-acts]'), others = s.objects.some((x) => isFleet(x) && x.id !== id);
    if (acts) setHtml(acts, fleet ? `${inOne || !others ? '' : '<button class="btn small" data-act="join" title="Let it travel with another fleet, which then sets the course for both">Attach…</button>'}<button class="btn small" data-act="add-ships" title="Put ships in this fleet">Add ships…</button>`
      : flies && !inOne && others ? '<button class="btn small" data-act="join" title="From then on it goes where the fleet goes">Put in a fleet…</button>' : '');
    setHtml(el, html);
    const n = fleet ? g.shipsOf(id).length : 0, color = g.colorOf(id), cnt = host.querySelector('[data-f=count]'), d = host.querySelector('[data-f=dot]'), gl = host.querySelector('[data-f=glyph]');
    if (cnt) cnt.textContent = n ? ` ×${n}` : '';
    if (d) d.style.background = color;
    if (gl) gl.style.color = color;
  }

  function row(k, v, cls = '') {
    return `<dt>${k}</dt><dd class="${cls}">${v}</dd>`;
  }

  /**
   * The place of a co-located object on a world with solid ground (brief 2.1): its latitude and longitude, or a note
   * that none has been chosen yet. Empty for everything else.
   */
  function placeRow(o, s) {
    const m = o?.motion;
    if (m?.kind !== 'colocated' || !hasSolidSurface(m.parent)) return '';
    const world = esc(worldName(m.parent, s.ctx));
    // only something that stands on the ground is missing a place; a station "in orbit somewhere" is not
    if (!hasPlace(m)) return o.type === 'base' || /surface/i.test(m.label ?? '') ? row(`Place on ${world}`, '<span class="muted">not chosen yet</span>') : '';
    return row(`Place on ${world}`, `${esc(placeText(m.lat, m.lon))}${m.altM ? ` <span class="muted">ground ${fmtNum(m.altM, 0)} m above the mean surface</span>` : ''}`);
  }

  // ------------------------------------------------------------------ dynamic content

  function refresh(force = false) {
    const now = performance.now();
    if (!force && now - lastRefresh < REFRESH_MS) {
      if (!pending) pending = setTimeout(() => { pending = null; refresh(true); }, REFRESH_MS - (now - lastRefresh));
      return;
    }
    lastRefresh = now;
    const s = store.get();
    const id = s.selection;
    if (!id) return;
    const o = getBody(id) ? null : s.ctx.byId.get(id);
    if (!getBody(id) && !o) return;
    renderBadges(s, id, o);
    renderStatus(s, id);
    if (o) renderGroup(s, id, o);
    renderPosition(s, id);
    // Set aside (it refers to something that is gone, or goes round in a circle): no figures, the reason instead.
    const problem = o ? problemOf(id, s.ctx) : null;
    if (problem) {
      const note = `<div class="set-aside-note" data-f="set-aside">${esc(problem.text)}</div>`;
      const simpleEl = host.querySelector('[data-f=simple]'), bodyEl = host.querySelector('[data-f=body]');
      setHtml(simpleEl ?? bodyEl, note);
      if (simpleEl && bodyEl) setHtml(bodyEl, '<p class="muted small">No figures while it is set aside.</p>');
      return;
    }
    if (simple()) refreshSimple(s, id, o);
    const details = host.querySelector('details[data-f=details]');
    if (details && !details.open) return;
    if (tab === 'overview') refreshOverview(s, id, o);
    else if (tab === 'distances') refreshDistances(s, id);
    else refreshOrbit(s, id, o);
  }

  function renderStatus(s, id) {
    const el = host.querySelector('[data-f=status]');
    if (!el) return;
    const st = statusOf(id, s.jd, s.ctx);
    // (a date, a figure with its unit and "(in 4.3 d)" are never broken over two lines)
    const whole = /\([^)]{1,24}\)|-?\d{4,}-\d\d-\d\d(?: \d\d:\d\d)?|[\d.,]+ (?:km\/s|m\/s|min|yr|d|h|s)\b/g;
    const html = `<span class="status-dot status-${st.kind}"></span>${esc(st.text).replace(whole, (x) => `<span class="nowrap">${x}</span>`)}`;
    if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
  }

  /** One line, always in view (both looks, Simple and Full, every tab): how far this world's place can be trusted now. */
  function renderPosition(s, id) {
    const el = host.querySelector('[data-f=position]');
    if (!el) return;
    const n = positionNote(id, s.jd);
    setHtml(el, n ? `<div class="prov-line ${n.warn ? 'prov-made' : 'prov-real'}"${n.tip ? ` title="${esc(n.tip)}"` : ''}>${esc(n.text)}</div>` : '');
  }

  function setHtml(el, html) {
    if (el && el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
  }

  function refreshSimple(s, id, o) {
    const el = host.querySelector('[data-f=simple]');
    if (!el) return;
    const st = stateOf(id, s.jd, s.ctx);
    if (!st) return;
    const r = st.r;
    const dSun = vlen(r);
    const two = (au) => `${fmtAu(au)} · ${fmtMkm(au * AU_KM)}`;
    let html = '<dl class="kv simple">';
    if (id !== 'sun') html += row('From the Sun', two(dSun));
    const b = getBody(id);
    if (id !== 'earth') {
      const dE = vlen(vsub(r, getState('earth', s.jd).r));
      if (dE * AU_KM < 2 * 6371) html += row('From Earth', 'at Earth <span class="muted">(no signal delay)</span>');
      else {
        html += row('From Earth', dE < 0.01 ? fmtKm(dE * AU_KM) : two(dE));
        html += row('Signal delay to Earth', `${fmtLightTime(dE * LIGHT_S_PER_AU)} <span class="muted">one way · <span class="nowrap">${fmtLightTime(2 * dE * LIGHT_S_PER_AU)} reply</span></span>`);
      }
    }
    const m = s.measure;
    if (m?.a && m?.b && (m.a === id || m.b === id)) {
      const other = m.a === id ? m.b : m.a;
      const p = positionOf(other, s.jd, s.ctx);
      if (p) {
        const d = vlen(vsub(p, r));
        html += row(`Signal delay to ${esc(nameOf(other, s.ctx))}`, `${fmtLightTime(d * LIGHT_S_PER_AU)} <span class="muted">(${d < 0.01 ? fmtKm(d * AU_KM) : two(d)})</span>`);
      }
    }
    html += row('Speed', `${fmtKmS(vlen(st.v))} <span class="muted">relative to the Sun</span>`);
    const parent = parentOf(id, s.ctx);
    if (parent && parent !== 'sun') {
      const ps = stateOf(parent, s.jd, s.ctx);
      const pb = getBody(parent);
      if (ps) {
        const d = vlen(vsub(r, ps.r)) * AU_KM;
        // (something standing at a place on the world has its height in the "Place" row: no second, different one)
        if (!(o?.motion?.kind === 'colocated' && hasPlace(o.motion))) html += row(`Above ${esc(nameOf(parent, s.ctx))}`, pb ? `${fmtKm(Math.max(0, d - pb.radiusKm))} <span class="muted">altitude</span>` : fmtKm(d));
      }
    }
    if (b) html += row('Size', `${fmtKm(b.radiusKm)} radius`);
    if (o) html += placeRow(o, s);
    html += '</dl>';
    if (o) {
      const t = tripFacts(o, s.jd, s.ctx);
      if (t) {
        html += `<div class="section-title">${t.departJd > s.jd ? 'Next trip' : 'This trip'}</div><dl class="kv simple">`;
        if (t.departJd > s.jd) html += row('Departs', `${whenText(t.departJd, s.jd)} <span class="muted">(in ${fmtDuration(t.departJd - s.jd)})</span>`);
        html += row('Destination', `${esc(t.to)}${t.mode === 'intercept' ? ' <span class="muted">(intercept)</span>' : ''}, ${whenText(t.arriveJd, s.jd)} <span class="muted nowrap">(${t.arriveJd >= s.jd ? `in ${fmtDuration(t.arriveJd - s.jd)}` : 'arrived'})</span>`);
        if (t.peak != null) html += row('Peak speed', fmtKmS(t.peak));
        if (t.dv != null) html += row('delta-v (Δv)', fmtKmS(t.dv));
        if (t.closing != null) html += row('Closing speed', fmtKmS(t.closing));
        if (t.profile === 'ballistic') {
          const sm = ballisticSummary(t.leg, s.ctx);
          if (sm) {
            html += row('Departure burn', fmtKmS(sm.dep.dv));
            if (sm.arr.kind === 'park' || sm.arr.kind === 'direct') html += row('Arrival burn', fmtKmS(sm.arr.dv));
            html += row('delta-v (Δv)', `${fmtKmS(sm.totalDv)}${sm.status === 'pending' ? ' <span class="muted">(refining…)</span>' : ''}`);
          }
        }
        html += '</dl>' + legWarningsHtml(t.leg, s.ctx);
      }
    }
    setHtml(el, html);
  }

  function renderBadges(s, id, o) {
    const el = host.querySelector('[data-f=badges]');
    if (!el) return;
    const badges = [];
    if (o) {
      if (!existsAt(o, s.jd)) badges.push(['warn', o.existsFromJd != null && s.jd < o.existsFromJd ? 'Not yet exists' : 'No longer exists']);
      const err = s.ctx.errors.get(o.id), problem = problemOf(o.id, s.ctx);
      if (problem) badges.push(['err', '⚠ Set aside', problem.text]);
      else if (err) badges.push(['err', `⚠ ${err}`]);
    }
    const prov = !o && getBody(id) && s.look === 'scenic' ? scenicProvenance(getBody(id), app.view?.scenic, s.jd) : null;
    if (!o && positionNote(id, s.jd)?.warn) badges.push(['warn', 'Position uncertain', 'See the line that begins with “Position:”']);
    if (s.measure && (s.measure.a === id || s.measure.b === id)) badges.push(['measure', 'Measured']);
    let html = badges.map(([k, t, tip]) => `<span class="badge badge-${k}"${tip ? ` title="${esc(tip)}"` : ''}>${esc(t)}</span>`).join('');
    // a world inside another's shadow is drawn dark, as it is: say so, or it looks like a fault
    const shade = prov ? shadowNow(getBody(id), s.jd) : null;
    if (shade) {
      const by = shade.by === 'Moon' ? 'the Moon' : shade.by;
      html += `<div class="prov-line prov-real" data-f="shadow">${esc(shade.cover > 0.995
        ? `In the shadow of ${by} now: no direct sunlight reaches it, so it is dark. It comes out again as time runs on.`
        : `Partly in the shadow of ${by} now: ${Math.round(shade.cover * 100)}% of the Sun is hidden from it.`)}</div>`;
    }
    setHtml(el, html);
    renderAbout(prov);
    // the button that makes the camera follow says when it already does
    const follow = host.querySelector('[data-act=focus]');
    if (follow) {
      const on = s.focus === id, text = on ? 'Following' : 'Follow';
      if (follow.textContent !== text) {
        follow.textContent = text;
        follow.title = on ? 'The camera follows this object through time' : 'Make the camera follow this object';
      }
      follow.setAttribute('aria-pressed', String(on));
    }
  }

  /**
   * What the Scenic look draws for this world, and how much of it is from observation. One line, which always says so
   * when part of it is not ("partly illustrative", the brief's word); a click opens the rest.
   */
  function renderAbout(prov) {
    const el = host.querySelector('[data-f=about]');
    if (!el) return;
    el.hidden = !prov;
    if (!prov) return;
    const line = el.querySelector('[data-f=about-line]');
    setHtml(line, `About this picture${prov.illustrative ? ': <b>partly illustrative</b>' : ''}`);
    line.title = prov.illustrative ? prov.reasons.join(' ') : 'What this picture is made from';
    setHtml(el.querySelector('[data-f=provenance]'), `${prov.reasons.map((r) => `<div class="prov-line prov-made">${esc(r)}</div>`).join('')}${prov.real.map((r) => `<div class="prov-line prov-real">${esc(r)}</div>`).join('')}${prov.credits.length ? `<div class="prov-line prov-credit">Maps: ${prov.credits.map(esc).join('; ')}</div>` : ''}`);
  }

  function refreshOverview(s, id, o) {
    const when = host.querySelector('[data-f=when]');
    if (when) when.textContent = formatJd(s.jd);
    const st = stateOf(id, s.jd, s.ctx);
    const el = host.querySelector('[data-f=state]');
    if (!st || !el) return;
    const r = st.r, v = st.v;
    const dSun = vlen(r);
    let html = '';
    html += row('Position x', `${r[0].toFixed(6)} AU`, 'mono');
    html += row('Position y', `${r[1].toFixed(6)} AU`, 'mono');
    html += row('Position z', `${r[2].toFixed(6)} AU`, 'mono');
    html += row('From Sun', `${fmtAu(dSun)} · ${fmtMkm(dSun * AU_KM)}<br><span class="muted">signal delay ${fmtLightTime(dSun * LIGHT_S_PER_AU)}</span>`);
    html += row('Speed', `${fmtKmS(vlen(v))} <span class="muted">heliocentric</span>`);
    const parent = parentOf(id, s.ctx);
    if (parent && parent !== 'sun') {
      const ps = stateOf(parent, s.jd, s.ctx);
      if (ps) {
        const rel = vsub(r, ps.r);
        const pb = getBody(parent);
        const d = vlen(rel) * AU_KM;
        const alt = pb ? ` · altitude ${fmtKm(d - pb.radiusKm)}` : '';
        html += row(`From ${esc(nameOf(parent, s.ctx))}`, `${fmtKm(d)}${alt}<br><span class="muted">relative speed ${fmtKmS(vlen(vsub(v, ps.v)))}</span>`);
      }
    }
    if (id !== 'earth' && parent !== 'earth') {
      const e = getState('earth', s.jd).r;
      const d = vlen(vsub(r, e));
      html += row('From Earth', `${fmtDist(d)}<br><span class="muted">signal delay ${fmtLightTime(d * LIGHT_S_PER_AU)} one-way</span>`);
    }
    if (el.innerHTML !== html) el.innerHTML = html;
    if (o?.motion?.kind === 'route') refreshRoute(s, o);
  }

  function legSummary(leg, s) {
    const from = nameOfStop(leg.fromStop, s.ctx), to = nameOfStop(leg.toStop, s.ctx);
    let t = `<dl class="kv">`;
    const prof = { thrust: 'torch', drift: 'engines off', ballistic: 'ballistic', brachistochrone: 'brachistochrone', linear: 'linear' }[leg.profile] ?? leg.profile;
    t += row('Leg', `${esc(from)} → ${esc(to)} <span class="muted">(${prof}${leg.fallback ? ', no solution — straight line' : ''})</span>`);
    t += row('Departs', formatJd(leg.t0));
    if (leg.cut) t += row('Course changed', `${formatJd(leg.tEnd)} <span class="muted">(after ${fmtDuration(leg.tEnd - leg.t0)}; planned arrival ${formatJd(leg.t1)})</span>`);
    let notes = '';
    if (leg.profile === 'thrust') {
      const th = thrustHtml(leg);
      if (th) { t += th.rows; notes = th.notes; }
      t += row('Distance', `${fmtDist(leg.D)} <span class="muted">(start to meeting point)</span>`);
    } else if (leg.profile === 'drift') {
      t += row('Until', `${formatJd(leg.tEnd)} <span class="muted">(${fmtDuration(leg.tEnd - leg.t0)})</span>`);
      t += row('Speed at engine cut', fmtKmS(vlen(leg.V0)));
      notes = '<div class="muted small">Coasting in the gravity of the Sun and the 8 planets.</div>';
    } else {
      if (!leg.cut) t += row('Arrives', `${formatJd(leg.t1)} <span class="muted">(${fmtDuration(leg.T)})</span>`);
      t += row('Distance', fmtDist(leg.D));
      if (leg.profile === 'brachistochrone') {
        t += row('Acceleration', `${fmtG(auDay2ToMS2(leg.accel) / G0_M_S2)} <span class="muted">(${auDay2ToMS2(leg.accel).toFixed(3)} m/s²)</span>`);
        t += row('Peak velocity', fmtKmS(leg.vPeak));
        t += row('delta-v (Δv)', `${fmtKmS(leg.dv)} <span class="muted">(gravity-free)</span>`);
        const au = auditHtml(leg);
        if (au) { t += au.rows; notes = au.notes; }
      } else if (leg.profile === 'ballistic' && leg.ballistic) {
        const bh = ballisticHtml(leg, s.ctx);
        t += bh.rows;
        notes = bh.notes;
      } else {
        t += row('Average speed', fmtKmS(leg.vAvg));
      }
    }
    return t + '</dl>' + notes + passesThroughHtml(leg, s.ctx);
  }

  function refreshRoute(s, o) {
    const el = host.querySelector('[data-f=route]');
    if (!el) return;
    const st = customState(o, s.jd, s.ctx);
    const li = st.legInfo;
    const m = o.motion;
    let html = '';
    if (li?.phase.kind === 'transit') {
      const leg = li.leg;
      html += `<div class="progress"><div style="width:${(Math.min(1, Math.max(0, li.tau)) * 100).toFixed(1)}%"></div></div>`;
      html += legSummary(leg, s);
    } else if (li?.next) {
      if (!(li.next.t1 <= li.next.t0)) html += legSummary(li.next, s); // (joining a fleet is no leg)
    } else if (li?.phase.kind === 'arrived') {
      const last = m.stops[m.stops.length - 1];
      if (li.drift) {
        const res = driftResult(li.drift);
        html += `<p class="route-now">Engines off since ${formatJd(li.drift.t)} at ${fmtKmS(vlen(li.drift.v))}.</p>`;
        if (res?.impacts?.length) html += res.impacts.map((im) => `<span class="badge badge-impact">DRIFT HITS ${esc(nameOf(im.id, s.ctx).toUpperCase())} on ${formatJd(im.jd, { time: false })}</span>`).join(' ');
        html += '<div class="muted small">Dashed line: the coast for the next three years (Sun + 8 planets N-body).</div>';
      } else html += `<p class="route-now">${isJoined(last) ? 'With' : last.left ? 'At' : 'Arrived at'} ${esc(nameOfStop(last, s.ctx))} ${isJoined(last) || last.left ? 'since' : 'on'} ${formatJd(last.arriveJd)}.</p>`;
    }
    // itinerary
    html += '<table class="itin"><thead><tr><th>#</th><th>Stop</th><th>Arrive</th><th>Depart</th></tr></thead><tbody>';
    m.stops.forEach((st2, i) => {
      const fly = isFlybyStop(m.stops, i);
      if (st2.left && m.stops[i + 1] && st2.departJd === st2.arriveJd) return; // (left its fleet there and went on at once: said by the two rows beside it)
      const label = isJoined(st2) ? `${o.type === 'fleet' ? 'with' : 'in'} ${esc(nameOf(st2.ref, s.ctx))}` : st2.was ? esc(nameOfStop(st2, s.ctx)) : isWaypoint(st2) ? `<span class="muted">course change${st2.aborted ? ` (was bound for ${esc(nameOfStop(st2.aborted, s.ctx))})` : ''}</span>`
        : st2.ref ? esc(nameOf(st2.ref, s.ctx)) : st2.kind === 'hold' ? esc(nameOfStop(st2, s.ctx)) : `(${(+st2.x).toFixed(3)}, ${(+st2.y).toFixed(3)}, ${(+st2.z).toFixed(3)}) AU`;
      html += `<tr><td>${i + 1}</td><td>${label}</td>
        <td class="mono">${st2.arriveJd != null ? formatJd(st2.arriveJd) : '—'}</td><td class="mono">${fly ? '<span class="muted">flyby</span>' : st2.departJd != null ? formatJd(st2.departJd) : '—'}</td></tr>`;
    });
    html += '</tbody></table>';
    html += flybysHtml(o, s.ctx);
    html += routeDeltaVHtml(o, s.ctx);
    if (m.stops.length > 2) {
      html += '<details class="legs"><summary>All legs</summary>';
      for (let i = 0; i < m.stops.length - 1; i++) {
        if (m.stops[i].departJd == null || m.stops[i + 1].arriveJd == null || !(m.stops[i + 1].arriveJd > m.stops[i].departJd)) continue;
        html += `<div class="leg-block"><div class="muted">Leg ${i + 1}</div>${legSummary(legData(o, i, s.ctx), s)}</div>`;
      }
      html += '</details>';
    }
    if (el.dataset.html !== html) {
      const open = el.querySelector('details.legs')?.open;
      el.innerHTML = html;
      el.dataset.html = html;
      if (open) el.querySelector('details.legs').open = true;
    }
  }

  function refreshDistances(s, id) {
    const el = host.querySelector('[data-f=dist]');
    if (!el) return;
    const me = stateOf(id, s.jd, s.ctx);
    if (!me) return;
    const ids = ['sun', ...allBodies().filter((b) => b.type === 'planet').map((b) => b.id), 'moon'];
    const b = getBody(id);
    const parent = parentOf(id, s.ctx);
    if (parent && !ids.includes(parent)) ids.push(parent);
    if (b?.type === 'moon') for (const m of moonsOf(b.parent)) if (!ids.includes(m)) ids.push(m);
    if (b && moonsOf(id).length) for (const m of moonsOf(id)) if (!ids.includes(m)) ids.push(m);
    const g = groupsNow(s);
    for (const o of s.objects) if (isFleet(o) || !g.fleetOf(o.id)) ids.push(o.id); // (a fleet stands for its ships: they are where it is)
    const rowsData = [];
    for (const tid of ids) {
      if (tid === id) continue;
      const p = positionOf(tid, s.jd, s.ctx);
      if (!p) continue;
      const d = vlen(vsub(p, me.r));
      const o = s.ctx.byId.get(tid);
      rowsData.push({ id: tid, name: nameOf(tid, s.ctx), d, custom: !!o, inactive: o ? !existsAt(o, s.jd) : false, color: o ? g.colorOf(tid) : getBody(tid).color });
    }
    rowsData.sort((a, c) => (sortKey === 'name' ? a.name.localeCompare(c.name) : a.d - c.d) * sortDir);
    const arrow = (k) => (sortKey === k ? (sortDir > 0 ? ' ▲' : ' ▼') : '');
    let html = `
      <div class="insp-actions">
        <button class="btn small" data-act="measure" title="Draw a measuring line to the next object you click">Measure to…</button>
        ${s.measure ? '<button class="btn small" data-act="clear-measure" title="Remove the measuring line">Clear measurement</button>' : ''}
      </div>
      <p class="muted small">From <b>${esc(nameOf(id, s.ctx))}</b> at ${formatJd(s.jd)}. Signal delay is straight-line distance / speed of light.</p>
      <table class="dist-table"><thead><tr>
        <th data-sort="name">Object${arrow('name')}</th><th data-sort="dist" class="num">AU${arrow('dist')}</th><th class="num">M km</th><th class="num" title="One-way signal (light) delay">Signal</th><th class="num" title="Round-trip signal delay">Reply</th>
      </tr></thead><tbody>`;
    const auCell = (d) => (d === 0 ? '0' : d < 0.001 ? d.toPrecision(3) : d.toFixed(d < 10 ? 4 : 2));
    const mkmCell = (km) => (km === 0 ? '0' : km < 1e5 ? (km / 1e6).toPrecision(3) : fmtNum(km / 1e6, km < 1e7 ? 3 : 1));
    for (const r of rowsData) {
      const lt = r.d * LIGHT_S_PER_AU;
      const km = r.d * AU_KM;
      html += `<tr data-goto="${esc(r.id)}" class="${r.inactive ? 'inactive' : ''}" title="${esc(r.name)}: ${esc(fmtDist(r.d))}${r.inactive ? ' — does not exist at this time' : ''}">
        <td><span class="dot" style="background:${esc(r.color)}"></span>${esc(r.name)}</td>
        <td class="num mono">${auCell(r.d)}</td>
        <td class="num mono">${mkmCell(km)}</td>
        <td class="num">${r.d === 0 ? '0 s' : fmtLightTime(lt)}</td><td class="num">${r.d === 0 ? '0 s' : fmtLightTime(2 * lt)}</td></tr>`;
    }
    html += '</tbody></table>';
    if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
  }

  function refreshOrbit(s, id, o) {
    const el = host.querySelector('[data-f=orbit]');
    if (!el) return;
    const b = getBody(id);
    if (id === 'sun') { el.innerHTML = '<p class="muted">The Sun is the origin of the heliocentric frame.</p>'; return; }
    if (o?.motion?.kind === 'colocated') {
      el.innerHTML = `<p class="muted">Co-located with ${esc(nameOf(o.motion.parent, s.ctx))}; its heliocentric motion is that body's.</p>`;
      return;
    }
    let center = 'sun';
    if (b) center = b.parent || 'sun';
    else if (o?.motion?.kind === 'orbit') center = o.motion.parent ?? 'sun';
    const me = stateOf(id, s.jd, s.ctx);
    const c = stateOf(center, s.jd, s.ctx);
    if (!me || !c) return;
    let mu = center === 'sun' ? GM_SUN : muOf(center);
    if (b) mu += getMu(id); // two-body: relative motion feels G(M + m)
    if (!(mu > 0)) {
      el.innerHTML = `<p class="muted">${esc(nameOf(center, s.ctx))} has no gravity in this model (custom object): the object holds a fixed offset.</p>`;
      return;
    }
    const rr = vsub(me.r, c.r), vv = vsub(me.v, c.v);
    const el2 = stateToElements(rr, vv, mu, s.jd);
    const cb = getBody(center);
    const toKm = (au) => au * AU_KM;
    const dist = (au) => (Math.abs(au) < 0.01 ? fmtKm(toKm(au)) : `${fmtAu(au)} (${fmtMkm(toKm(au))})`);
    const alt = (au) => (cb && center !== 'sun' ? ` · alt ${fmtKm(toKm(au) - cb.radiusKm)}` : '');
    const hyper = !(el2.e < 1);
    let html = `<p class="muted small">Osculating elements about <b>${esc(nameOf(center, s.ctx))}</b> at ${formatJd(s.jd)}, ecliptic J2000, μ = ${fmtNum(mu * AU_KM ** 3 / 86400 ** 2, mu * AU_KM ** 3 / 86400 ** 2 >= 100 ? 0 : 4)} km³/s².${o?.motion?.kind === 'route' ? ' For a ship under thrust these are the orbit it would follow if the engines stopped now.' : ''}</p><dl class="kv">`;
    html += row('Semi-major axis a', hyper ? `${dist(el2.a)} <span class="muted">(hyperbolic)</span>` : dist(el2.a));
    html += row('Eccentricity e', el2.e.toFixed(6), 'mono');
    html += row('Inclination i', fmtDeg(el2.i, 4));
    html += row('Long. of asc. node Ω', fmtDeg(el2.om, 4));
    html += row('Arg. of periapsis ω', fmtDeg(el2.w, 4));
    html += row('Mean anomaly M', hyper ? `${el2.M.toFixed(4)} rad` : fmtDeg(el2.M, 4));
    html += row('True anomaly ν', fmtDeg(el2.nu, 4));
    html += row('Period', hyper ? '— (unbound)' : fmtDuration(el2.period));
    html += row('Periapsis', `${dist(el2.rp)}${alt(el2.rp)}`);
    html += row('Apoapsis', hyper ? '—' : `${dist(el2.ra)}${alt(el2.ra)}`);
    html += row('Current distance', `${dist(vlen(rr))}${alt(vlen(rr))}`);
    html += row('Orbital speed', fmtKmS(vlen(vv)));
    html += '</dl>';
    if (b?.ephem.kind === 'kepler') html += `<p class="muted small">Model: fixed Kepler elements (epoch ${formatJd(b.ephem.elements.epoch, { time: false })}).</p>`;
    if (b?.ephem.kind === 'small') html += `<p class="muted small">${esc(orbitModelNote(b))}</p>`;
    if (b?.ephem.kind === 'satellite') html += `<p class="muted small">Model: mean orbit fitted to JPL Horizons ${b.fit.spanYears[0]}–${b.fit.spanYears[1]} (typical error ${b.fit.rmsDeg.toFixed(2)}°, worst ${roundUp(measuredWorst(id).worstDeg)}° as seen from ${esc(nameOf(b.parent, s.ctx))})${b.locked ? '; locked to its rotation, so it keeps one face to its planet at any date' : ''}.</p>`;
    if (b?.ephem.kind === 'planet' || b?.id === 'earth') html += '<p class="muted small">Model: JPL/Standish mean elements (valid 3000 BC – 3000 AD).' + (measuredWorst(id) ? ` Measured against JPL Horizons from 1900 to 2300: at most ${roundUp(measuredWorst(id).worstDeg)}° off, seen from the Sun.` : '') + '</p>';
    if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
  }

  // ------------------------------------------------------------------ events

  host.addEventListener('click', async (ev) => {
    const t = ev.target;
    const tabBtn = t.closest('.tab[data-tab]');
    if (tabBtn) {
      tab = tabBtn.dataset.tab;
      try { localStorage.setItem('ssm.ui.inspectorTab', tab); } catch { /* ignore */ }
      renderTab(store.get());
      return;
    }
    const sortTh = t.closest('th[data-sort]');
    if (sortTh) {
      const k = sortTh.dataset.sort;
      if (sortKey === k) sortDir = -sortDir; else { sortKey = k; sortDir = 1; }
      refresh(true);
      return;
    }
    const go = t.closest('[data-goto]');
    if (go) { ev.preventDefault(); app.pick(go.dataset.goto); return; }
    const act = t.closest('[data-act]')?.dataset.act;
    const s = store.get();
    if (!act) return;
    const who = t.closest('[data-id]')?.dataset.id ?? s.selection;
    if (act === 'detach') { detach(app, [who]); return; }
    if (act === 'detach-all') { detach(app, groupsNow(s).shipsOf(s.selection)); return; }
    if (act === 'all-ships') { allShipsOf = allShipsOf === s.selection ? null : s.selection; refresh(true); return; }
    if (act === 'add-ships') { askAddShips(app, s.selection); return; }
    if (act === 'join') { askJoin(app, [s.selection]); return; }
    if (act === 'new-fleet') { askNewFleet(app, [s.selection, ...s.multiSelection]); return; }
    if (act === 'focus') { if (!problemOf(s.selection, s.ctx)) store.set({ focus: s.selection }); }
    else if (act === 'measure') app.armMeasure();
    else if (act === 'clear-measure') store.set({ measure: null, measureArmed: false });
    else if (act === 'plan') app.openPlanner({ from: s.selection });
    else if (act === 'edit') app.openEditor(s.selection);
    else if (act === 'view-here') viewFromObject(app, s.selection);
    else if (act === 'view-surface') viewFromSurface(app, s.selection);
    else if (act === 'delete') await askDeleteObject(app, s.selection);
  });

  host.addEventListener('change', async (ev) => {
    if (!ev.target.matches('[data-faction]')) return;
    const sel = ev.target, id = store.get().selection;
    sel.blur();
    await changeFaction(app, [id], sel.value || null);
    host.querySelector('[data-f=faction]')?.removeAttribute('data-html'); // (also when he thought better of it: the box says what is so)
    refresh(true);
  });

  store.subscribe((s, changed) => {
    const notesTyping = document.activeElement?.matches?.('#inspector textarea[data-notes]');
    if (changed.includes('selection') || changed.includes('multiSelection') || changed.includes('detail') || ((changed.includes('objects') || changed.includes('factions')) && !notesTyping) || builtFor === undefined) {
      builtFor = s.selection;
      shell(s);
      return;
    }
    if (changed.some((k) => k === 'jd' || k === 'measure' || k === 'focus' || k === 'ctx' || k === 'look')) refresh();
    // what is drawn changes with the next frame (Venus by radar, a quality level): describe it once that is drawn
    if (changed.some((k) => k === 'venusRadar' || k === 'quality')) requestAnimationFrame(() => requestAnimationFrame(() => refresh()));
  });
  // N-body legs / gravity audits finishing in the background
  onTrajectoryUpdate(() => { refresh(true); lookAhead(); });
  // The warning that a trip's path goes through the Sun or a world is worked out apart from the trip, and not on the
  // click that selects a ship (that would make the click slower). So that it is there with the panel all the same,
  // and does not arrive a moment later and push the notes box down, the trip each ship would show is looked at ahead
  // of time, in a quiet moment after the story or the date has changed (never while the clock is running).
  let ahead = null;
  function lookAhead() {
    clearTimeout(ahead);
    ahead = setTimeout(() => {
      const s = store.get();
      if (s.playing) return;
      for (const o of s.objects) {
        if (o.motion?.kind !== 'route' || problemOf(o.id, s.ctx)) continue;
        try { const t = tripFacts(o, s.jd, s.ctx); if (t?.leg) legPassesThroughLater(t.leg, s.ctx); } catch { /* a trip that cannot be read has no path to look at */ }
      }
    }, 600);
  }
  store.subscribe((_s, changed) => { if (changed.some((k) => k === 'objects' || k === 'ctx' || k === 'jd' || k === 'playing')) lookAhead(); });
  lookAhead();
  // an object found to be in a circle while trips were worked out: its buttons and its reason must show at once
  onProblems(() => { const s = store.get(); if (s.selection && (!problemOf(s.selection, s.ctx)) !== placedBuilt) { builtFor = s.selection; shell(s); } });
  shell(store.get());
  builtFor = store.get().selection;
}
