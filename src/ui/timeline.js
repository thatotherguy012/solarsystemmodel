// The timeline at the bottom of the window. §8.
//
// Slim (always in sight): a strip with the story events by name on top, the trips as thin lines in the ships' colours
// under them, and the dates. Opened with "More": one lane per ship above the strip, each trip a bar from departure to
// arrival with its small marks (flip, flyby, close approach, course change, impact), and the row of controls. Above
// it, one line says what is under way and what comes next.
//  - click: set the clock there; click an event, a mark or a count: go to it (time stops), or see the list. In the
//    opened lanes, click a bar or a name in front of one: select that ship. (On the slim strip the trips are too thin
//    to aim at: a click there always sets the clock.)
//  - drag the blue handle: scrub · drag along the dates, or anywhere after "Measure a gap": read the time between two
//    points (it settles on events, departures, arrivals and the clock close by) · drag elsewhere: move through time
//  - wheel: closer or further about the pointer (1 day … 500 years); over lanes that scroll, with Ctrl
//  - ‹ and › (Shift + , and Shift + .): previous and next event, departure or arrival
//  - whenever the clock jumps (a typed date, N, a button, a dialog) the timeline shows it at once; while playing, the
//    window follows the clock unless the strip is being used
//  - a scenario opens near the clock (what lies together round it: datesNear); "Near the clock" goes back there,
//    "Whole scenario" shows everything, the span buttons a stretch from a little before the clock on
// The lanes come from a tree of groups that can fold (src/sim/trips.js): with factions, a group for each, as they are on
// the clock's date (byFaction); without, one unnamed group with everything and no line for it. A fleet is a lane; opened, a
// line under it names its ships, which have no bars of their own because they make its trips. An attached fleet shows
// the trips of the fleet it travels with, striped. The filter "Show only …" (src/sim/filter.js) narrows all of it.
// Only the lanes in sight are in the page, so their number does not matter. The visible span is still written into the
// scenario's view (store.timelineSpan) for older copies of the tool; this one does not read it.
import '../styles-timeline.css';
import { store, history, upsertEvent, newId, selectedIds } from '../sim/store.js';
import { setPlaying } from '../sim/clock.js';
import { formatJd } from '../astro/time.js';
import { getMilestones, getTrips, onMilestonesChange, startMilestones, MILESTONE_KINDS } from '../sim/milestones.js';
import { laneTree, laneRows, tripsIn, mergeTrips, tripDensity, nextUp, movers, moments, stepMoment } from '../sim/trips.js';
import { YEAR, MAX_SPAN, clampSpan, axisTicks, spanLabel, gapText, fromClock, soonText, layoutEvents, datesNear, inkOn } from './timelineLayout.js';
import { groupsOf, groupsNow, isFleet } from '../sim/fleets.js';
import { filterOf } from '../sim/filter.js';
import { eventColor, linksOfFilter } from './modals/events.js';
import { esc } from './format.js';
import { sign } from './toast.js';

const PRESETS = [['1 d', 1], ['1 wk', 7], ['1 mo', 30.4375], ['1 yr', YEAR], ['10 yr', 10 * YEAR], ['100 yr', 100 * YEAR]];
const DRAG_PX = 4;          // pointer travel that turns a click into a drag
const CURSOR_HIT_PX = 6;    // grab tolerance around the clock's line
const SNAP_PX = 6;          // a measured gap settles on an event, a departure or an arrival this close
const IDLE_MS = 1500;       // while playing, the window follows the clock again this long after the last pan / zoom
const TICK_S = 0.26;        // the most real time one tick of the running clock covers (src/sim/clock.js); more is a jump
const BEHIND = 0.2;         // where the clock is put in a new window: a fifth of it is past, the rest is to come
const NEXT_MS = 250;        // least time between two refreshes of the line above, while time runs
const ROW_PX = 21;          // height of a lane
const LANES_PX = 180;       // the most the lanes take before they scroll (src/styles-timeline.css)
const SHORT_BAR_PX = 90;    // a flip on a shorter bar does not take the click
const FEW_SHIPS = 6;        // up to this many moving ships the slim strip has a line for each
const FEW_OBJECTS = 14;     // up to this many objects the factions are open to begin with
const OPEN_KEY = 'ssm.ui.timelineOpen';
const MARKS_KEY = 'ssm.ui.autoMilestones';

const readFlag = (k, dflt) => { try { const v = localStorage.getItem(k); return v == null ? dflt : v === '1'; } catch { return dflt; } };
const writeFlag = (k, v) => { try { localStorage.setItem(k, v ? '1' : '0'); } catch { /* ignore */ } };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
/** The trip of the leading fleet that this one is, or is made together with (see computeTrips: an attached fleet's is "<its id>~<that trip>"). */
const rootOf = (t) => t.id.slice(t.id.lastIndexOf('~') + 1);
/** Up to `max` names, then how many more. */
const someNames = (list, max) => (list.length <= max ? list.join(', ') : `${list.slice(0, max).join(', ')} and ${list.length - max} more`);
const shortDate = (jd) => formatJd(jd).replace(' UTC', '');

/** @param {Object} app */
export function initTimeline(app) {
  startMilestones();
  const appEl = document.getElementById('app');
  const bar = document.getElementById('bottombar');
  const host = document.getElementById('timeline');
  const chevron = (d) => `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="${d}"/></svg>`;
  host.innerHTML = `
    <div class="tl-next" data-f="next"></div>
    <div class="tl-top">
      <div class="tl-presets" role="group" aria-label="Timeline span">
        ${PRESETS.map(([l, d]) => `<button class="btn" data-span="${d}" title="Show ${l}: a little before the clock, and what is coming">${l}</button>`).join('')}
        <button class="btn" data-a="near" title="Back to the view a scenario opens with: what lies near the clock">Near<span class="wide-word"> the clock</span></button>
        <button class="btn" data-a="fit" title="Show everything, from the first event or trip to the last">Whole<span class="wide-word"> scenario</span></button>
      </div>
      <button class="btn" data-a="add" title="Add a story event at the current time">＋ Event</button>
      <button class="btn" data-a="list" title="Open the list of story events">Events…</button>
      <button class="btn" data-a="measure" aria-pressed="false" title="Then drag between two points on the timeline to read the time between them. Dragging along the dates does the same at any time.">Measure<span class="wide-word"> a gap</span></button>
      <button class="btn" data-a="marks" title="Show or hide the small marks on the trips: flips, flybys, close approaches and course changes, worked out from the routes. Impacts always show.">Marks</button>
    </div>
    <div class="tl-lanes-wrap">
      <div class="tl-lanes" data-f="lanes"><div class="tl-rows" data-f="rows"></div></div>
      <div class="tl-over"><div class="tl-gap" data-f="gap2" hidden></div><div class="tl-cursor-line" data-f="cursor2"></div></div>
    </div>
    <div class="tl-main">
      <button class="btn tl-step" data-a="prev" aria-label="Previous event, departure or arrival">${chevron('M10 3.5 5.5 8l4.5 4.5')}<span class="tl-more-n" data-f="nL"></span></button>
      <div class="tl-strip" data-f="strip">
        <div class="tl-axis" data-f="axis"></div>
        <div class="tl-lines" data-f="lines"></div>
        <div class="tl-events" data-f="events"></div>
        <div class="tl-gap" data-f="gap" hidden><b data-f="gapText"></b></div>
        <div class="tl-cursor" data-f="cursor"><div class="tl-handle"></div></div>
      </div>
      <button class="btn tl-step" data-a="next" aria-label="Next event, departure or arrival">${chevron('M6 3.5 10.5 8 6 12.5')}<span class="tl-more-n" data-f="nR"></span></button>
    </div>
    <button class="btn tl-more" data-a="more" aria-expanded="false" title="Step, speed, time span, story events, and a lane for every ship">${chevron('M4 10l4-4 4 4')}<span data-f="moreWord">More</span></button>
    <div class="tl-tip" data-f="tip" hidden></div>
    <div class="menu-pop tl-list" data-f="list" hidden role="menu"></div>`;
  const f = (k) => host.querySelector(`[data-f=${k}]`);
  const a = (k) => host.querySelector(`[data-a=${k}]`);
  const strip = f('strip'), axis = f('axis'), lines = f('lines'), eventsEl = f('events'), cursor = f('cursor'), cursor2 = f('cursor2');
  const lanes = f('lanes'), rowsEl = f('rows'), gapEl = f('gap'), gap2El = f('gap2'), tip = f('tip'), listEl = f('list'), nextEl = f('next');

  // ---- state
  let span = 0, start = 0;    // the window (days)
  let width = 600;            // of the strip, px
  let open = readFlag(OPEN_KEY, false);
  let marksOn = readFlag(MARKS_KEY, true);
  let drag = null;            // { id, x0, start0, mode: 'press'|'scrub'|'pan'|'gap', target }
  let lastInteract = -Infinity;
  let gap = null;             // the measured gap: { a, b, na, nb } (dates, and the names of what they settled on)
  let lastJd = store.get().jd; // the clock as it was when the window last followed it
  let owed = false;           // the clock jumped while something was being dragged: shown when that is over
  let measuring = false;      // "Measure a gap" is pressed: the next drag measures, wherever it starts
  let grouping = byFaction;
  const openGroups = new Map(); // what he has opened (true) or folded (false): a faction's or a fleet's id
  const isOpenGroup = (id) => openGroups.get(id) ?? (id.startsWith('f:') && (store.get().objects.length <= FEW_OBJECTS || store.get().filter?.kind === 'faction'));
  let epoch = -1;             // which stretch of dates the lanes are drawn for (who is in what: src/sim/fleets.js)
  let tree = [], rows = [];   // the lanes (src/sim/trips.js)
  let byTrip = new Map();     // trip id -> trip
  let together = new Map();   // a trip that fleets make together: the leading fleet's trip id -> its trip and those of the others
  let shownTrips = [];        // the trips the filter lets through (all of them without one)
  let ms = [];                // milestones, as the marks refer to them (data-ms = index)
  let steps = null;           // the moments that "previous" and "next" stop at
  let counted = [];           // the events behind each count on the strip (data-evs = index)

  const ctx2d = document.createElement('canvas').getContext('2d');
  ctx2d.font = `11px ${getComputedStyle(document.documentElement).getPropertyValue('--font') || 'sans-serif'}`;
  const widths = new Map();
  const textWidth = (t) => { let w = widths.get(t); if (w == null) { if (widths.size > 4000) widths.clear(); w = ctx2d.measureText(t).width; widths.set(t, w); } return w; };

  // ---------------------------------------------------------------- the window

  // ---------------------------------------------------------------- who is in what, and what is let through

  /** How the lanes are grouped: by faction, as things are on the clock's date. Null without factions: one plain list. */
  function byFaction(objects) {
    const s = store.get();
    if (!s.factions.length) return null;
    const g = groupsNow(s), f = filterOf(s), sorted = [...objects].sort((a, b) => isFleet(b) - isFleet(a)); // (fleets first)
    const of = (id) => sorted.filter((o) => (f?.kind === 'faction' ? id === f.id : g.factionOf(o.id) === id)).map((o) => o.id); // (one faction shown: also what it did for it before it changed)
    const list = f?.kind === 'faction' ? s.factions.filter((x) => x.id === f.id) : s.factions;
    return [...list.map((x) => ({ id: `f:${x.id}`, name: x.name, color: x.color, ids: of(x.id) })), ...(f?.kind === 'faction' && f.id ? [] : [{ id: 'f:', name: 'In no faction', color: null, ids: of(null) }])];
  }
  const eventsShown = (s = store.get()) => { const f = filterOf(s); return f ? s.events.filter(f.event) : s.events; };
  /** The milestones of the trips that are shown. */
  function msShown() {
    if (!store.get().filter) return ms;
    const legs = new Set(shownTrips.flatMap((t) => t.legs.map((i) => `${t.objId}:${i}`)));
    return ms.filter((m) => legs.has(`${m.objId}:${m.leg}`));
  }
  /** The colour of a trip: that of its ship's faction when it set out. */
  const colorOfTrip = (t) => groupsOf(store.get()).at(t.a).colorOf(t.objId);
  /** What is selected, and the fleets that carry it: their lanes light up. */
  function selectedSet() {
    const g = groupsNow(store.get()), out = new Set(selectedIds());
    for (const id of [...out]) { const f = g.fleetOf(id); if (f && !isFleet(store.get().ctx.byId.get(id))) out.add(f); }
    return out;
  }

  /** The stretch that holds every event, every trip and the clock; `all` false: what lies together round the clock. */
  function fitWindow(s, all = true) {
    const dates = s.events.map((e) => e.jd);
    for (const t of getTrips()) if (s.ctx.byId.has(t.objId)) { dates.push(t.a); if (Number.isFinite(t.b)) dates.push(t.b); }
    const at = all ? [s.jd, ...dates] : datesNear(s.jd, dates);
    if (at.length < 2) return { span: YEAR, start: s.jd - BEHIND * YEAR, lo: s.jd, hi: s.jd };
    const lo = at.reduce((x, y) => Math.min(x, y)), hi = at.reduce((x, y) => Math.max(x, y));
    const sp = clampSpan(Math.max(20, (hi - lo) * 1.06), Infinity);
    return { span: sp, start: (lo + hi) / 2 - sp / 2, lo, hi };
  }
  /** The opening view: what lies near the clock, whatever was last looked at. */
  function nearClock() { ({ span, start } = fitWindow(store.get(), false)); }
  /** Put the clock into the window, with what is coming in view (or, when time runs backwards, what is gone). */
  function showClock() { const s = store.get(); start = s.jd - (s.rate >= 0 ? BEHIND : 1 - BEHIND) * span; }
  const xToJd = (clientX) => { const r = strip.getBoundingClientRect(); return start + ((clientX - r.left) / Math.max(1, r.width)) * span; };
  const pct = (jd) => ((jd - start) / span) * 100;
  const px = (jd) => ((jd - start) / span) * width;
  const inSight = (from, to) => to >= start && from <= start + span;
  const interacting = () => !!drag || performance.now() - lastInteract < IDLE_MS;
  const persistSpan = () => { if (store.get().timelineSpan !== span) store.set({ timelineSpan: span }); };
  const go = (jd) => store.set({ jd, playing: false });

  // ---------------------------------------------------------------- drawing the strip

  function renderAxis() {
    const end = start + span;
    axis.innerHTML = axisTicks(start, end, width).map((t) => `<span class="tl-date${t.major ? ' major' : ''}" style="left:${pct(t.jd).toFixed(3)}%">${px(t.jd) + textWidth(t.label) + 6 < width ? t.label : ''}</span>`).join(''); // (a date that would be cut off at the end is left out)
    for (const b of host.querySelectorAll('[data-span]')) b.setAttribute('aria-pressed', String(Math.abs(Number(b.dataset.span) / span - 1) < 0.01));
  }

  function renderEvents() {
    const s = store.get(), end = start + span;
    const events = eventsShown(s), list = events.filter((e) => e.jd >= start && e.jd <= end);
    counted = [];
    eventsEl.innerHTML = layoutEvents(list, px, width, open ? 2 : 1, textWidth).map((g) => {
      const at = `left:${g.x.toFixed(1)}px;top:${g.row * 15}px`;
      if (g.events.length > 1) return `<button class="tl-count" data-evs="${counted.push(g.events) - 1}" style="${at}" aria-label="${g.events.length} events: open the list">${g.events.length}</button>`;
      const e = g.events[0];
      return `<button class="tl-event${g.left ? ' left' : ''}" data-ev="${esc(e.id)}" style="${at};--c:${esc(eventColor(e, s))}" aria-label="${esc(e.title)}, ${formatJd(e.jd)}"><i></i>${g.label ? `<span style="max-width:${Math.floor(g.label - 9)}px">${esc(e.title)}</span>` : ''}</button>`;
    }).join('');
    // how many lie outside: a small number by the arrow that leads there
    const before = events.filter((e) => e.jd < start).length, after = events.filter((e) => e.jd > end).length;
    f('nL').textContent = before || '';
    f('nR').textContent = after || '';
    a('prev').title = `Previous event, departure or arrival (Shift + ,)${before ? `. ${plural(before, 'event')} before the part shown.` : ''}`;
    a('next').title = `Next event, departure or arrival (Shift + .)${after ? `. ${plural(after, 'event')} after the part shown.` : ''}`;
  }

  /** left and width of a stretch of time, cut to the window */
  const place = (from, to) => { const x0 = Math.max(from, start), x1 = Math.min(to, start + span); return `left:${pct(x0).toFixed(3)}%;width:${(pct(x1) - pct(x0)).toFixed(3)}%`; };
  const tripName = (t) => (t.kind === 'drift' ? 'drifting' : `${t.from ? `${t.from} ` : ''}→ ${t.to || 'open space'}`);
  const markBtn = (m, cls = '') => `<button class="tl-ms${cls}" data-ms="${ms.indexOf(m)}" data-kind="${m.kind}" style="left:${pct(m.jd).toFixed(3)}%;--c:${esc(m.color)}" aria-label="${esc(m.title)}, ${formatJd(m.jd)}"></button>`;
  const impacts = (list) => list.flatMap((t) => t.marks).filter((m) => m.kind === 'impact' && m.jd >= start && m.jd <= start + span);

  /**
   * The trips as thin lines: one line for each ship while they are few; else one for each faction, in its colour; else
   * one band. The last two are brighter where more is under way.
   */
  function renderLines() {
    if (open) { lines.innerHTML = ''; return; }
    const sel = selectedSet();
    const moving = laneRows(tree, () => true).filter((r) => r.kind === 'lane');
    const line = (t, obj) => `<button class="tl-line${t.kind === 'drift' ? ' drift' : ''}${sel.has(obj.id) ? ' sel' : ''}" data-trip="${esc(t.id)}" style="${place(t.a, t.b)};--c:${esc(colorOfTrip(t))}" tabindex="-1" aria-label="${esc(obj.name)}, ${esc(tripName(t))}"></button>`;
    const rowOf = (l) => `<div class="tl-line-row">${l.trips.filter((t) => inSight(t.a, t.b)).map((t) => line(t, l.obj)).join('')}</div>`;
    let html;
    // (a trip that fleets make together is one)
    const band = (list, cls, color, who) => {
      const dens = tripDensity(list.filter((t) => t.kind === 'trip' && !(who && t.shared))), most = Math.max(1, ...dens.map((d) => d.n));
      return `<div class="tl-line-row ${cls}">${dens.filter((d) => inSight(d.a, d.b)).map((d) => `<i data-n="${d.n}" data-who="${esc(who)}" style="${place(d.a, d.b)};opacity:${(0.3 + 0.7 * (d.n / most)).toFixed(2)}${color ? `;background:${esc(color)}` : ''}"></i>`).join('')}</div>`;
    };
    const named = tree.filter((g) => g.name !== '');
    if (moving.length <= FEW_SHIPS) html = moving.map(rowOf).join('');
    else if (named.length) html = tree.map((g) => band(tripsIn(g), 'fac', g.color ?? '#7d8798', g.name)).join('');
    else html = band(moving.flatMap((l) => l.trips), 'band', null, '');
    if (moving.length > FEW_SHIPS) html += moving.filter((l) => sel.has(l.obj.id)).slice(0, named.length ? 1 : 3).map(rowOf).join('');
    lines.innerHTML = html + impacts(moving.flatMap((l) => l.trips)).map((m) => markBtn(m)).join('');
  }

  // ---------------------------------------------------------------- drawing the lanes (only those in sight)

  let drawnRows = '', drawnHtml = '';
  function renderRows(force = true) {
    if (!open) return;
    const first = Math.max(0, Math.floor(lanes.scrollTop / ROW_PX) - 2);
    // (never fewer than fill its greatest height: on opening it has not grown to it yet)
    const last = Math.min(rows.length, first + Math.ceil(Math.max(lanes.clientHeight, LANES_PX) / ROW_PX) + 5);
    const sig = `${first}|${last}`;
    if (!force && sig === drawnRows) return;
    drawnRows = sig;
    const sel = selectedSet();
    rowsEl.style.height = `${rows.length * ROW_PX}px`;
    const html = rows.slice(first, last).map((r, i) => (r.kind === 'group' ? groupHtml : r.kind === 'ships' ? shipsHtml : laneHtml)(r, sel, (first + i) * ROW_PX)).join('')
      || `<p class="tl-none">${store.get().filter ? 'No trips among what is shown.' : 'No trips yet. When a ship is sent somewhere, its trip is a bar here, from departure to arrival.'}</p>`;
    if (html !== drawnHtml) { rowsEl.innerHTML = html; drawnHtml = html; } // (what has not changed is left alone, also under a click)
    // a scroll bar takes its width from the lanes: hand it to the styles, so that bars and dates stay over each other
    lanes.style.setProperty('--sb', `${lanes.offsetWidth - lanes.clientWidth}px`);
  }

  function laneHtml(r, sel, top) {
    const o = r.obj, hi = sel.has(o.id), shown = r.trips.filter((t) => inSight(t.a, t.b)), s = store.get(), g = groupsNow(s);
    const ships = g.shipsOf(o.id).length, opened = ships > 0 && isOpenGroup(o.id), leader = isFleet(o) ? g.fleetOf(o.id) : null;
    const bars = shown.map((t, i) => {
      const x1 = px(Math.min(t.b, start + span)), w = x1 - px(Math.max(t.a, start));
      const color = colorOfTrip(t), whose = companions(t);
      const full = `${tripName(t)}${whose ? ` · with ${whose}` : ''}`, half = `→ ${t.to || 'open space'}`;
      const label = t.kind === 'drift' ? (w > 60 ? 'drifting' : '') : w > textWidth(full) * 1.08 + 14 ? full : w > textWidth(half) * 1.08 + 14 ? half : '';
      // no room in the bar: after it, if the next one leaves enough
      const free = (shown[i + 1] ? px(shown[i + 1].a) : width) - x1 - 12;
      const beside = label || t.kind === 'drift' || t.b > start + span ? '' : free > textWidth(full) ? full : free > textWidth(half) ? half : '';
      return `<button class="tl-bar${t.kind === 'drift' ? ' drift' : ''}${t.cut ? ' cut' : ''}${whose ? ' joint' : ''}${t.shared ? ' shared' : ''}" data-trip="${esc(t.id)}" style="${place(t.a, t.b)};--c:${esc(color)};--ink:${whose ? '#f2f5fa' : inkOn(color)}" aria-label="${esc(o.name)}, ${esc(full)}">${whose ? stripes(t) : ''}${label ? `<span>${esc(label)}</span>` : ''}</button>${beside ? `<span class="tl-beside" style="left:${(x1 + 5).toFixed(1)}px">${esc(beside)}</span>` : ''}`;
    }).join('');
    // (on a short bar the flip is only drawn: it sits in the middle, where a click is meant for the bar)
    const marks = shown.flatMap((t) => t.marks.filter((m) => (marksOn || m.kind === 'impact') && m.jd >= start && m.jd <= start + span)
      .map((m) => markBtn(m, m.kind === 'flip' && px(t.b) - px(t.a) < SHORT_BAR_PX ? ' quiet' : ''))).join('');
    return `<div class="tl-row lane${hi ? ' hi' : ''}" data-lane="${esc(o.id)}" style="top:${top}px;--d:${r.depth}"><div class="tl-head">${r.fac ? `<i class="tl-dot" style="background:${esc(r.fac.color ?? '#7d8798')}" title="${esc(r.fac.name)}"></i>` : ''}${ships ? `<button class="tl-tw" data-fold="${esc(o.id)}" aria-expanded="${opened}" title="${opened ? 'Hide' : 'Show'} the ships of ${esc(o.name)}">${opened ? '▾' : '▸'}</button>` : s.factions.length && !r.fac ? '<span class="tl-tw"></span>' : ''}<button class="tl-name" data-obj="${esc(o.id)}" title="Select ${esc(o.name)}">${esc(o.name)}</button>${ships ? `<span class="tl-x">×${ships}</span>` : ''}${leader ? `<span class="tl-n" title="It travels with ${esc(nameOf(leader))}, which sets the course">with ${esc(nameOf(leader))}</span>` : isFleet(o) && g.attachedTo(o.id).length ? `<span class="tl-n" title="It sets the course for ${esc(g.bodyOf(o.id).slice(1).map(nameOf).join(', '))}">with ${esc(someNames(g.bodyOf(o.id).slice(1).map(nameOf), 1))}</span>` : r.fac ? `<span class="tl-n">${esc(r.fac.name)}</span>` : ''}</div><div class="tl-track">${bars}${marks}</div></div>`;
  }

  const nameOf = (id) => store.get().ctx.byId.get(id)?.name ?? '';
  const partyOf = (t) => (together.get(rootOf(t)) ?? [t]).filter((x) => x === t || (x.a < t.b && x.b > t.a));
  /** Who else makes this trip: "First Fleet", "Home Guard and 1 more"; '' for a trip that one makes alone. */
  function companions(t) {
    const others = [...new Set(partyOf(t).filter((x) => x !== t).sort((x, y) => !!x.shared - !!y.shared).map((x) => nameOf(x.objId)))];
    return others.length > 2 ? `${others[0]} and ${others.length - 1} more` : others.join(' and ');
  }
  /** The part of a bar that others share, striped in the colours of all of them, the leading fleet's first: the same on every one of their lanes. */
  function stripes(t) {
    const party = partyOf(t).sort((x, y) => !!x.shared - !!y.shared), colors = [...new Set(party.map(colorOfTrip))], a = Math.max(t.a, start), b = Math.min(t.b, start + span);
    const [from, to] = [Math.max(a, Math.min(...party.filter((x) => x.shared).map((x) => x.a))), Math.min(b, Math.max(...party.filter((x) => x.shared).map((x) => x.b)))];
    if (!(to > from)) return '';
    const bands = colors.length > 1 ? colors.map((c) => `color-mix(in srgb, ${c} 78%, #10141c)`) : [`color-mix(in srgb, ${colors[0]} 66%, #10141c)`, `color-mix(in srgb, ${colors[0]} 38%, #10141c)`];
    return `<i class="tl-stripes" style="left:${(((from - a) / (b - a)) * 100).toFixed(2)}%;width:${(((to - from) / (b - a)) * 100).toFixed(2)}%;background:repeating-linear-gradient(-45deg, ${esc(bands.map((c, i) => `${c} ${i * 7}px ${(i + 1) * 7}px`).join(', '))})"></i>`;
  }
  /** The ships of an opened fleet, by name: they make its trips. */
  const shipsHtml = (r, sel, top) => `<div class="tl-row ships" style="top:${top}px;--d:${r.depth}"><div class="tl-head"><span class="tl-its">${r.first ? 'Its ships, on every trip of it' : ''}</span></div><div class="tl-names">${r.ids.map((id) => `<button data-obj="${esc(id)}" class="${selectedIds().includes(id) ? 'on' : ''}" title="Select ${esc(nameOf(id))}">${esc(nameOf(id))}</button>`).join('')}</div></div>`;

  /** A named group: folded, when anything of it is under way; its impacts always. */
  function groupHtml(r, sel, top) {
    const g = r.group, all = tripsIn(g), real = all.filter((t) => t.kind === 'trip'), jd = store.get().jd;
    const under = movers(all, jd, store.get().ctx).text;
    const has = (x) => x.lanes.some((l) => sel.has(l.obj.id)) || x.groups.some(has);
    const objs = store.get().ctx.byId;
    const blocks = mergeTrips(real).filter((b) => inSight(b.a, b.b)).map((b) => {
      const w = px(Math.min(b.b, start + span)) - px(Math.max(b.a, start));
      const names = [...new Set(b.trips.map((t) => objs.get(t.objId)?.name ?? ''))];
      const text = b.trips.length === 1 ? `${names[0]} → ${b.trips[0].to}` : `${b.trips.length} trips: ${someNames(names, 4)}`;
      return `<button class="tl-block" data-fold="${esc(g.id)}" data-tip="${esc(text)}" style="${place(b.a, b.b)};--c:${esc(g.color ?? '#7d8798')}" tabindex="-1">${!r.open && w > textWidth(text) * 1.08 + 14 ? `<span>${esc(text)}</span>` : ''}</button>`;
    }).join('');
    return `<div class="tl-row group${!r.open && has(g) ? ' hi' : ''}" data-group="${esc(g.id)}" style="top:${top}px;--d:${r.depth}"><div class="tl-head"><button class="tl-fold" data-fold="${esc(g.id)}" aria-expanded="${r.open}" title="${r.open ? 'Fold' : 'Open'} ${esc(g.name)}">${r.open ? '▾' : '▸'}<i style="background:${esc(g.color ?? '#7d8798')}"></i><b>${esc(g.name)}</b></button><span class="tl-n" title="${under ? `${under} under way` : ''}">${under ? `${under} under way` : ''}</span></div><div class="tl-track">${blocks}${impacts(all).map((m) => markBtn(m)).join('')}</div></div>`;
  }

  // ---------------------------------------------------------------- the clock's line, the measured gap, the line above

  function renderCursor() {
    const u = pct(store.get().jd), inside = u >= 0 && u <= 100;
    cursor.hidden = cursor2.hidden = !inside;
    if (inside) cursor.style.left = cursor2.style.left = `${u.toFixed(4)}%`;
  }
  function renderGap() {
    const shown = !!gap && inSight(Math.min(gap.a, gap.b), Math.max(gap.a, gap.b));
    gapEl.hidden = gap2El.hidden = !shown;
    if (!shown) return;
    const from = Math.min(gap.a, gap.b), to = Math.max(gap.a, gap.b);
    gapEl.style.cssText = gap2El.style.cssText = place(from, to);
    f('gapText').textContent = gapText(to - from);
  }

  const setNext = (html) => { if (nextEl.dataset.html !== html) { nextEl.innerHTML = html; nextEl.dataset.html = html; } };
  let nextAt = 0, nextTimer = null;
  function renderNext(now = true) {
    if (!now) {
      const wait = NEXT_MS - (performance.now() - nextAt);
      if (wait > 0) { nextTimer ??= setTimeout(() => renderNext(), wait); return; }
    }
    clearTimeout(nextTimer); nextTimer = null;
    nextAt = performance.now();
    const s = store.get();
    if (gap) { // a measurement, being made or finished, is said here until it is cleared
      const end = (jd, name) => esc(name ?? formatJd(jd));
      setNext(`<span class="tl-gap-line"><b>${gapText(gap.b - gap.a)}</b> from ${end(gap.a, gap.na)} to ${end(gap.b, gap.nb)}</span>${drag ? '' : '<button data-a="gap-off" title="Clear the measurement (Esc)" aria-label="Clear the measurement">✕</button>'}`);
      return;
    }
    const up = nextUp(shownTrips, eventsShown(s), s.jd);
    const nameOf = (t) => s.ctx.byId.get(t.objId)?.name ?? '';
    const parts = [];
    const going = movers(shownTrips, s.jd, s.ctx);
    if (going.ids.size > 1) parts.push(`<span>Under way: ${going.text}</span>`);
    const t = up.arrival ?? up.departure;
    if (t) {
      const text = t === up.arrival ? `Next arrival: ${nameOf(t)} ${/^where /.test(t.to) ? '' : 'at '}${t.to} ${soonText(t.b, s.jd)}` : `Next: ${nameOf(t)} → ${t.to || 'open space'}, leaving ${soonText(t.a, s.jd)}`;
      parts.push(`<button data-obj="${esc(t.objId)}" title="Select ${esc(nameOf(t))}">${esc(text)}</button>`);
    }
    // the next story event, unless it is that same moment under another name
    if (up.event && !(t && Math.abs(up.event.jd - (t === up.arrival ? t.b : t.a)) < 1 / 24)) parts.push(`<button data-ev="${esc(up.event.id)}" title="Go to that date">${esc(`Next event: ${up.event.title} ${soonText(up.event.jd, s.jd)}`)}</button>`);
    setNext(parts.join(''));
    if (rows.some((r) => r.kind === 'group')) renderRows(); // (a group says how many are under way just now)
  }

  // ---------------------------------------------------------------- all of it

  /** What the lanes are made of has changed (objects, trips, grouping): work the lines out again. */
  function rebuild() {
    const s = store.get();
    const f = filterOf(s);
    shownTrips = f ? getTrips().filter(f.trip) : getTrips();
    ms = getMilestones();
    byTrip = new Map(shownTrips.map((t) => [t.id, t]));
    together = new Map();
    for (const t of getTrips()) { const r = rootOf(t); if (!together.has(r)) together.set(r, []); together.get(r).push(t); }
    for (const [r, l] of together) if (l.length < 2) together.delete(r);
    tree = laneTree(s.objects, shownTrips, grouping);
    epoch = groupsNow(s).epoch;
    lineUp();
    steps = null;
  }
  /** The lines from the tree: under an opened fleet, one that names its ships (as many as their names need). */
  function lineUp() {
    const g = groupsNow(store.get());
    // (a faction with one thing that moves is one line while the factions are open by themselves: that thing's own)
    const lone = (x) => x.lanes.length === 1 && !x.groups.length && x.id.startsWith('f:') && !openGroups.has(x.id) && isOpenGroup(x.id);
    let of = null;
    rows = laneRows(tree, isOpenGroup).flatMap((r) => {
      if (r.kind === 'group') { of = lone(r.group) ? r.group : null; if (of) return []; } else if (of && r.kind === 'lane') r = { ...r, depth: 0, fac: of };
      const ids = r.kind === 'lane' && isOpenGroup(r.obj.id) ? g.shipsOf(r.obj.id) : [];
      if (!ids.length) return [r];
      const out = [r], room = Math.max(160, width);
      let line = null, x = 0;
      for (const id of ids) {
        const w = textWidth(nameOf(id)) * 1.06 + 16;
        if (!line || x + w > room) { line = { kind: 'ships', depth: r.depth + 1, obj: r.obj, ids: [], first: !line }; out.push(line); x = 0; }
        line.ids.push(id); x += w;
      }
      return out;
    });
  }
  function renderAll() {
    renderAxis();
    renderEvents();
    renderLines();
    renderRows();
    renderCursor();
    renderGap();
  }
  /** Moving through time redraws once per frame, however many pointer moves arrive. */
  let frame = 0;
  const renderSoon = () => { frame ||= requestAnimationFrame(() => { frame = 0; renderAll(); }); };

  /** Bring the lane of the selected ship into sight. */
  function showSelected() {
    if (!open) return;
    const sel = selectedSet(), i = rows.findIndex((r) => r.kind === 'lane' && sel.has(r.obj.id));
    if (i < 0) return;
    const top = i * ROW_PX, h = lanes.clientHeight;
    if (top < lanes.scrollTop) lanes.scrollTop = top;
    else if (top + ROW_PX > lanes.scrollTop + h) lanes.scrollTop = top + ROW_PX - h;
  }

  function setOpen(on) {
    open = on;
    writeFlag(OPEN_KEY, on);
    applyOpen();
    renderAll();
    showSelected();
    renderRows();
  }
  function applyOpen() {
    appEl.classList.toggle('time-open', open);
    a('more').setAttribute('aria-expanded', String(open));
    f('moreWord').textContent = open ? 'Less' : 'More';
    a('marks').setAttribute('aria-pressed', String(marksOn));
  }

  /**
   * Keep the clock in view when time changes. A jump of the clock (a typed date, N, a step, an event, a dialog) is shown
   * at once, whatever was done to the timeline a moment before; only a drag still going on holds it, until it ends.
   * While time runs, the window follows once the strip has been left alone for a moment.
   */
  function followTime(s) {
    const moved = Math.abs(s.jd - lastJd);
    lastJd = s.jd;
    const jumped = moved > 0 && !(s.playing && moved <= (Math.abs(s.rate) * TICK_S) / 86400);
    const u = (s.jd - start) / span, inside = u >= 0 && u <= 1;
    if (drag) { if (jumped && drag.mode !== 'scrub') owed = true; } else if (jumped && !inside) { showClock(); renderAll(); return; } else if (s.playing && !interacting()) {
      const fwd = s.rate >= 0;
      if (!inside || (fwd && u > 0.95) || (!fwd && u < 0.05)) { start = s.jd - (fwd ? 0.1 : 0.9) * span; renderAll(); return; }
    }
    renderCursor();
  }

  // ---------------------------------------------------------------- words on hover

  // One line, in the narrow space between the timeline and the ship's commands, where the line "Next: …" stands (that
  // makes way meanwhile): a box of several lines lay over the commands, and over the selected ship.
  function showTip(html, clientX) {
    tip.hidden = !html;
    bar.classList.toggle('tipping', !!html);
    if (!html) return;
    tip.innerHTML = html;
    const r = bar.getBoundingClientRect(), w = tip.offsetWidth || 140;
    tip.style.left = `${Math.min(r.width - w - 4, Math.max(4, clientX - r.left - w / 2))}px`;
  }
  const muted = (t) => `<span class="muted">${t}</span>`;
  function tipFor(el, clientX) {
    const s = store.get(), jd = s.jd;
    const ev = el.closest('[data-ev]');
    if (ev) { const e = s.events.find((x) => x.id === ev.dataset.ev); if (e) return `<b>${esc(e.title)}</b> · ${formatJd(e.jd)} ${muted(`· ${fromClock(e.jd, jd)}`)}`; }
    const many = el.closest('[data-evs]');
    if (many) { const list = eventsIn(many); return `<b>${list.length} events</b>: ${esc(someNames(list.map((e) => e.title), 4))} ${muted('· click for the list')}`; }
    const mark = el.closest('[data-ms]');
    if (mark) { const m = ms[Number(mark.dataset.ms)]; if (m) return `<b>${esc(m.title)}</b> · ${formatJd(m.jd)} ${muted(`· ${fromClock(m.jd, jd)}`)} · ${muted(`${esc(MILESTONE_KINDS[m.kind] ?? m.kind)} · ${esc(m.detail)}`)}`; }
    const trip = el.closest('[data-trip]');
    if (trip) {
      const t = byTrip.get(trip.dataset.trip), o = t && s.ctx.byId.get(t.objId);
      if (o && t.kind === 'drift') return `<b>${esc(o.name)}</b>: engines off, drifting since ${shortDate(t.a)} ${muted(`(${fromClock(t.a, jd)})`)}${Number.isFinite(t.b) ? `, until ${shortDate(t.b)} ${muted(`(${fromClock(t.b, jd)})`)}` : ''}`;
      if (o) return `<b>${esc(o.name)}</b>${companions(t) ? ` with ${esc(companions(t))}` : ''}: ${esc(t.from || 'open space')} to ${esc(t.to || 'open space')}, ${gapText(t.b - t.a)}${t.cut ? ' (not completed)' : ''} · leaves ${shortDate(t.a)} ${muted(`(${fromClock(t.a, jd)})`)}, ${t.cut ? 'engines cut' : 'arrives'} ${shortDate(t.b)} ${muted(`(${fromClock(t.b, jd)})`)}${t.marks.filter((m) => m.kind === 'flip').map((m) => ` ${muted(`· flips ${shortDate(m.jd)} (${fromClock(m.jd, jd)})`)}`).join('')}`;
    }
    const band = el.closest('[data-n]');
    if (band) return `${band.dataset.who ? `<b>${esc(band.dataset.who)}</b>: ` : ''}<b>${plural(Number(band.dataset.n), band.dataset.who ? 'trip' : 'ship')} under way</b> ${muted('· “More” shows each of them')}`;
    const block = el.closest('[data-tip]');
    if (block) return esc(block.dataset.tip);
    if (el.closest('.tl-cursor')) return `${formatJd(jd)} ${muted('· drag to move the clock')}`;
    if (el.closest('.tl-axis')) { const at = xToJd(clientX); return `${formatJd(at)} ${muted(`· ${fromClock(at, jd)} · drag along the dates to measure a gap · ${spanLabel(span)} shown`)}`; }
    if (el.closest('.tl-strip, .tl-track')) { const at = xToJd(clientX); return `${formatJd(at)} ${muted(`· ${fromClock(at, jd)}`)}`; }
    return '';
  }

  // ---------------------------------------------------------------- the list behind a count

  const eventsIn = (el) => counted[Number(el.dataset.evs)] ?? [];
  function openList(el) {
    const list = eventsIn(el), jd = store.get().jd;
    listEl.innerHTML = list.map((e) => `<button role="menuitem" data-ev="${esc(e.id)}"><i style="background:${esc(eventColor(e))}"></i><span>${esc(e.title)}</span><em>${shortDate(e.jd)}</em><em>${fromClock(e.jd, jd)}</em></button>`).join('');
    listEl.hidden = false;
    showTip('');
    const r = bar.getBoundingClientRect(), b = el.getBoundingClientRect();
    listEl.style.left = `${Math.max(4, Math.min(r.width - listEl.offsetWidth - 4, b.left - r.left - 40))}px`;
    listEl.style.bottom = `${r.bottom - b.top + 6}px`;
    listEl.style.maxHeight = `${Math.max(120, b.top - 70)}px`;
  }
  const closeList = () => { const was = !listEl.hidden; listEl.hidden = true; return was; };
  document.addEventListener('pointerdown', (ev) => {
    if (!listEl.hidden && !listEl.contains(ev.target)) closeList();
    if (gap && !bar.contains(ev.target)) clearGap(); // (a measurement stays readable until a click elsewhere, or Esc)
  }, true);

  // ---------------------------------------------------------------- what a click does

  function goToEvent(id) {
    const e = store.get().events.find((x) => x.id === id);
    if (!e) return;
    go(e.jd);
    say(`${e.title} · ${formatJd(e.jd)}`);
  }
  /** Where the clock has been moved to, in one short line. */
  const say = (text) => sign(text);
  /** Select a ship from the timeline, or say why not just now. */
  function pickShip(id, ev) {
    const s = store.get();
    if (s.beThere) { say('Leave “View from here” first (Esc); then a click here selects the ship.'); return; }
    if (s.globePick) { say('Finish choosing the place first (Esc cancels).'); return; }
    app.pick(id, ev);
  }

  /** A click (or Enter) on something of the timeline. Returns false when there was nothing there. */
  function activate(el, ev) {
    const d = (k) => el.closest(`[data-${k}]`)?.dataset[k];
    if (d('ev')) { closeList(); goToEvent(d('ev')); return true; }
    if (d('evs')) { openList(el.closest('[data-evs]')); return true; }
    if (d('ms')) { const m = ms[Number(d('ms'))]; if (m) { go(m.jd); say(`${m.title} · ${formatJd(m.jd)}`); } return true; }
    if (d('trip')) { const t = byTrip.get(d('trip')); if (!open) return false; if (t) pickShip(t.objId, ev); return true; }
    if (d('obj')) { pickShip(d('obj'), ev); return true; }
    if (d('fold') != null) { toggleGroup(d('fold')); return true; }
    return false;
  }
  function toggleGroup(id) {
    openGroups.set(id, !isOpenGroup(id));
    lineUp();
    renderRows();
  }

  /** The event, departure, arrival or the clock within SNAP_PX of a date, or the date itself. */
  function snap(jd) {
    steps ??= moments(eventsShown(), msShown());
    let best = null;
    for (const m of [...steps, { jd: store.get().jd, titles: ['the clock'] }]) if (Math.abs(px(m.jd) - px(jd)) <= SNAP_PX && (!best || Math.abs(m.jd - jd) < Math.abs(best.jd - jd))) best = m;
    return best ? { jd: best.jd, name: best.titles.join(' and ') } : { jd, name: null };
  }
  function clearGap() { const was = !!gap; gap = null; renderGap(); if (was) renderNext(); return was; }
  function setMeasuring(on) { measuring = on; a('measure').setAttribute('aria-pressed', String(on)); bar.classList.toggle('measuring', on); }

  // ---------------------------------------------------------------- pointer
  // A press on the strip or in the lanes becomes a drag after a few pixels; else it is a click on what was under it.
  /** What the pointer means: under the clock's own line and handle, the event or the count that they stand on. */
  const under = (ev) => (ev.target.closest('.tl-cursor') && document.elementsFromPoint(ev.clientX, ev.clientY).find((e) => e.closest('.tl-count, .tl-event'))) || ev.target;
  bar.addEventListener('pointerdown', (ev) => {
    const area = ev.target.closest('.tl-strip, .tl-track');
    if (!area || ev.button !== 0 || drag) return;
    ev.preventDefault();
    if (document.activeElement?.closest?.('#timebar')) document.activeElement.blur(); // (the press would otherwise leave the date box with the keyboard)
    const r = strip.getBoundingClientRect(), u = (store.get().jd - start) / span;
    const onClock = area === strip && (!!ev.target.closest('.tl-cursor') || (u >= 0 && u <= 1 && Math.abs(ev.clientX - r.left - u * r.width) <= CURSOR_HIT_PX && !ev.target.closest('button')));
    const onDates = area === strip && ev.clientY > r.bottom - 14;
    drag = { id: ev.pointerId, x0: ev.clientX, start0: start, target: under(ev), mode: 'press', then: measuring || onDates ? 'gap' : onClock ? 'scrub' : 'pan' };
    bar.setPointerCapture(ev.pointerId);
  });
  bar.addEventListener('pointermove', (ev) => {
    if (!drag) { showTip(tipFor(under(ev), ev.clientX), ev.clientX); return; }
    if (ev.pointerId !== drag.id) return;
    if (drag.mode === 'press') {
      if (Math.abs(ev.clientX - drag.x0) <= DRAG_PX) return;
      drag.mode = drag.then;
      bar.classList.add(`is-${drag.mode}`);
      showTip('');
      if (drag.mode === 'scrub' && store.get().playing) setPlaying(false);
    }
    if (drag.mode === 'scrub') {
      const jd = Math.min(start + span, Math.max(start, xToJd(ev.clientX)));
      store.set({ jd });
      showTip(formatJd(jd), ev.clientX);
    } else if (drag.mode === 'gap') {
      const p = snap(xToJd(drag.x0)), q = snap(xToJd(ev.clientX));
      gap = p.jd <= q.jd ? { a: p.jd, b: q.jd, na: p.name, nb: q.name } : { a: q.jd, b: p.jd, na: q.name, nb: p.name };
      renderGap();
      renderNext();
    } else {
      start = drag.start0 - ((ev.clientX - drag.x0) / Math.max(1, width)) * span;
      lastInteract = performance.now();
      renderSoon();
    }
  });
  function endDrag(ev, cancelled) {
    if (!drag || ev.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    bar.classList.remove('is-scrub', 'is-gap', 'is-pan');
    lastInteract = performance.now();
    if (owed) { owed = false; const u = (store.get().jd - start) / span; if (u < 0 || u > 1) { showClock(); renderAll(); } }
    if (d.mode === 'gap') { setMeasuring(false); showTip(''); renderNext(); }
    if (cancelled || d.mode !== 'press') return;
    clearGap();
    if (activate(d.target, ev)) return;
    if (d.target.closest('.tl-cursor')) return;
    store.set({ jd: xToJd(ev.clientX) });
  }
  bar.addEventListener('pointerup', (ev) => endDrag(ev, false));
  bar.addEventListener('pointercancel', (ev) => endDrag(ev, true));
  bar.addEventListener('pointerleave', () => { if (!drag) showTip(''); });
  // everything outside the strip and the tracks is an ordinary button; and so is all of it for the keyboard
  host.addEventListener('click', (ev) => {
    if (ev.detail !== 0 && ev.target.closest('.tl-strip, .tl-track')) return; // (a mouse click there was handled above)
    const btn = ev.target.closest('button');
    if (!btn) return;
    if (ev.detail !== 0) btn.blur(); // (after a mouse click the keys go back to the app)
    switch (btn.dataset.a) {
      case 'more': setOpen(!open); return;
      case 'prev': stepTo(-1); return;
      case 'next': stepTo(1); return;
      case 'measure': setMeasuring(!measuring); if (measuring) clearGap(); return;
      case 'marks': marksOn = !marksOn; writeFlag(MARKS_KEY, marksOn); applyOpen(); renderRows(); return;
      case 'list': app.openEvents(); return;
      case 'add': addEvent(); return;
      case 'gap-off': clearGap(); return;
      case 'near': nearClock(); persistSpan(); renderAll(); return;
      case 'fit': {
        const w = fitWindow(store.get());
        ({ span, start } = w);
        persistSpan();
        renderAll();
        say(w.hi > w.lo ? `The whole scenario: ${gapText(w.hi - w.lo)}, from ${formatJd(w.lo, { time: false })} to ${formatJd(w.hi, { time: false })}` : 'There is nothing on the timeline yet but the clock.');
        return;
      }
      default:
    }
    if (btn.dataset.span) {
      span = Number(btn.dataset.span);
      showClock();
      persistSpan();
      renderAll();
      return;
    }
    activate(btn, ev);
  });
  host.addEventListener('focusin', (ev) => {
    if (!ev.target.matches(':focus-visible') || !ev.target.closest('.tl-strip, .tl-track')) return;
    const r = ev.target.getBoundingClientRect();
    showTip(tipFor(ev.target, r.left + r.width / 2), r.left + Math.min(r.width, 200) / 2);
  });
  host.addEventListener('focusout', () => { if (!drag) showTip(''); });

  // wheel: zoom about the pointer (sideways scrolling moves through time). Over lanes that scroll it scrolls them.
  bar.addEventListener('wheel', (ev) => {
    const inLanes = ev.target.closest('.tl-lanes');
    if (!inLanes && !ev.target.closest('.tl-strip')) return;
    const k = ev.deltaMode === 1 ? 33 : ev.deltaMode === 2 ? 400 : 1;
    const dx = ev.deltaX * k, dy = ev.deltaY * k, sideways = Math.abs(dx) > Math.abs(dy);
    if (inLanes && !sideways && !ev.ctrlKey && lanes.scrollHeight > lanes.clientHeight + 2) return;
    ev.preventDefault();
    if (sideways) start += (dx / Math.max(1, width)) * span;
    else {
      const r = strip.getBoundingClientRect(), u = Math.min(1, Math.max(0, (ev.clientX - r.left) / Math.max(1, r.width))), at = start + u * span;
      span = clampSpan(span * Math.exp(dy * 0.0015), Math.max(MAX_SPAN, span)); // (from a longer whole scenario it only comes closer)
      start = at - u * span;
      persistSpan();
    }
    lastInteract = performance.now();
    renderSoon();
    if (!tip.hidden) showTip(tipFor(ev.target, ev.clientX), ev.clientX);
  }, { passive: false });
  lanes.addEventListener('scroll', () => { showTip(''); renderRows(false); }, { passive: true });

  // ---------------------------------------------------------------- buttons

  /** Move the clock to the event, departure or arrival before or after it. */
  function stepTo(dir) {
    steps ??= moments(eventsShown(), msShown());
    const m = stepMoment(steps, store.get().jd, dir);
    if (!m) { say(dir > 0 ? 'Nothing later: no event, departure or arrival after this date.' : 'Nothing earlier: no event, departure or arrival before this date.'); return; }
    go(m.jd);
    say(`${someNames(m.titles, 3)} · ${formatJd(m.jd)}`);
  }
  function addEvent() {
    const s = store.get();
    const ev = { id: newId(), jd: s.jd, title: `Event ${s.events.length + 1}`, notes: '', color: '#ffcc66', ...linksOfFilter(s) };
    // (making the event and giving it its title in the list that opens are one step: see upsertEvent)
    upsertEvent(ev, { making: true });
    app.openEvents({ editId: ev.id, made: true });
  }

  // Esc closes the list of events, lets go of a measured gap and of "Measure a gap", before it does anything else
  const closeMenus = app.closeMenus;
  app.closeMenus = () => {
    const mine = [closeList(), clearGap(), measuring && (setMeasuring(false), true)].some(Boolean);
    return !!closeMenus?.() || mine;
  };

  // ---------------------------------------------------------------- store
  store.subscribe((s, changed) => {
    const has = (...keys) => keys.some((k) => changed.includes(k));
    if (has('events', 'factions')) { steps = null; renderEvents(); renderNext(); }
    // (who is in which fleet and faction changes with the date, and so does what a filter by place lets through)
    if (has('filter')) { rebuild(); renderAll(); renderNext(); }
    else if (has('objects', 'factions') || (has('jd') && groupsNow(s).epoch !== epoch)) { rebuild(); renderLines(); renderRows(); renderNext(); } // (names and colours at once; the trips follow when they have been worked out)
    else if (has('selection', 'multiSelection')) { showSelected(); renderLines(); renderRows(); }
    if (has('playing') && s.playing) lastInteract = -Infinity; // (play is pressed: he wants to see the clock)
    if (has('jd', 'playing')) { followTime(s); renderNext(false); }
  });
  // Another scenario on screen (the history is cleared then): it opens near its clock, at once, and once more when its
  // trips have been worked out.
  let loads = history.clearCount(), refit = false;
  history.subscribe(() => { if (history.clearCount() !== loads) { loads = history.clearCount(); refit = true; gap = null; rebuild(); nearClock(); renderAll(); renderNext(); } });
  onMilestonesChange(() => {
    rebuild();
    if (refit) nearClock();
    refit = false;
    renderAll();
    renderNext();
  });

  rebuild();
  nearClock();
  applyOpen();
  new ResizeObserver(() => { width = strip.clientWidth || width; lineUp(); renderAll(); }).observe(strip);
  width = strip.clientWidth || width;
  renderAll();
  renderNext();

  return {
    /** Current visible window { start, span } (days). */
    get window() { return { start, span }; },
    get isOpen() { return open; },
    /** The lines of the opened timeline, in order (src/sim/trips.js, laneRows). */
    get rows() { return rows; },
    /** The measured gap { a, b } (dates), or null. */
    get gap() { return gap; },
    setOpen, stepMoment: stepTo, toggleGroup,
    /**
     * How the lanes are grouped (see laneTree in src/sim/trips.js) instead of by faction; null: not at all. For the tests.
     * @param {null | ((objects:Object[]) => Object[])} fn
     */
    setGrouping(fn) { grouping = fn; rebuild(); renderAll(); },
  };
}
