// The Factions tab of the sheet on the left: every faction with its colour, what it holds, where its strength is on the
// clock's date and what arrives or leaves next; and, one at a time, its name, colour, notes and members to change. What
// is changed is a step of the history at once (there is no Save); a name and notes are one step for each visit to the box.
import { store, newId, upsertFaction, deleteFaction } from '../sim/store.js';
import { groupsNow, isFleet } from '../sim/fleets.js';
import { existsAt, nameOf, TYPE_GLYPHS } from '../sim/custom.js';
import { FACTION_COLORS, freeColor } from '../sim/factions.js';
import { whereabouts } from '../sim/filter.js';
import { getTrips, onMilestonesChange } from '../sim/milestones.js';
import { nextUp, movers } from '../sim/trips.js';
import { soonText } from './timelineLayout.js';
import { confirmModal, h } from './modal.js';
import { changeFaction, askNewFleet } from './fleetUi.js';
import { esc } from './format.js';

const SHIPS = new Set(['ship', 'probe']);
const plural = (n, w, many = `${w}s`) => `${n} ${n === 1 ? w : many}`;
/** Counts the visits to the boxes: everything typed during one visit is one step of the history. */
let visits = 0;

/** @param {Object} app */
export function initFactionPanel(app) {
  const panel = document.getElementById('faction-panel'), list = document.getElementById('object-list');
  const tabs = document.getElementById('list-tabs'), searchBox = document.querySelector('#sidebar .search-wrap'), none = document.getElementById('search-none');
  let tab = 'objects', editing = null, adding = false, query = '', picks = new Set(), justMade = null;

  function showTab(name) {
    tab = name;
    for (const b of tabs.children) { const on = b.dataset.tab === name; b.setAttribute('aria-selected', String(on)); b.setAttribute('aria-pressed', String(on)); }
    const objects = name === 'objects';
    list.hidden = searchBox.hidden = !objects;
    if (!objects) none.hidden = true;
    panel.hidden = objects;
    if (!objects) render();
  }
  tabs.addEventListener('click', (ev) => { const b = ev.target.closest('[data-tab]'); if (b) { stopEditing(); showTab(b.dataset.tab); } });
  // the magnifying glass and the keyboard's way to the search box lead to the list
  document.getElementById('btn-find').addEventListener('click', () => { if (tab !== 'objects') showTab('objects'); }, true);

  // ---------------------------------------------------------------- what is said of a faction

  /** The objects of each faction on the clock's date, in the scenario's order: id (or '') -> objects. */
  function members(s, g) {
    const out = new Map(s.factions.map((f) => [f.id, []]));
    out.set('', []);
    for (const o of s.objects) out.get(g.factionOf(o.id) ?? '').push(o);
    return out;
  }
  function holds(objs, s) {
    const now = objs.filter((o) => existsAt(o, s.jd)), fleets = now.filter(isFleet).length, ships = now.filter((o) => SHIPS.has(o.type)).length, places = now.length - fleets - ships;
    const bases = now.filter((o) => o.type === 'base').length;
    return [fleets && plural(fleets, 'fleet'), ships && plural(ships, 'ship'), places && (places === bases ? plural(places, 'base') : bases ? `${places} bases and stations` : plural(places, 'station'))].filter(Boolean).join(', ') || 'nothing on this date';
  }
  /**
   * "At Earth 32 ships, Mars 4 · 2 fleets and 2 ships under way (25 ships in all)": where its ships are. What is under way is counted as the
   * timeline counts it (movers), and what that comes to in ships is said beside it, so that the ships add up.
   */
  function whereNow(objs, s) {
    const at = new Map(), bare = new Map(), ids = new Set(objs.map((o) => o.id)), g = groupsNow(s);
    let moving = 0, space = 0, adrift = 0;
    for (const o of objs) {
      if (!existsAt(o, s.jd)) continue;
      const w = whereabouts(o.id, s.jd, s.ctx);
      if (isFleet(o) && !g.shipsOf(o.id).length && w.at) bare.set(w.at, (bare.get(w.at) ?? 0) + 1); // (a fleet whose ships are not listed)
      if (!SHIPS.has(o.type)) continue;
      if (w.moving) moving++; else if (w.drifting) adrift++; else if (w.at) at.set(w.at, (at.get(w.at) ?? 0) + 1); else space++;
    }
    const some = (id, i) => [at.has(id) && (i && !bare.has(id) ? at.get(id) : plural(at.get(id), 'ship')), bare.has(id) && plural(bare.get(id), 'fleet')].filter(Boolean).join(' and ');
    const places = [...new Set([...[...at].sort((a, b) => b[1] - a[1]).map(([id]) => id), ...bare.keys()])].map((id, i) => `${esc(nameOf(id, s.ctx))} ${some(id, i)}`), parts = places.length ? [`at ${places.join(', ')}`] : [];
    if (space) parts.push(`in space ${plural(space, 'ship')}`);
    if (adrift) parts.push(`${plural(adrift, 'ship')} drifting`);
    const up = movers(getTrips().filter((t) => ids.has(t.objId)), s.jd, s.ctx);
    if (up.text) parts.push(`<b>${up.text} under way</b>${moving && moving !== up.ships ? ` (${plural(moving, 'ship')} in all)` : ''}`);
    return parts.join(' · ') || 'no ships';
  }
  function nextOf(objs, s) {
    const ids = new Set(objs.map((o) => o.id)), up = nextUp(getTrips().filter((t) => ids.has(t.objId)), [], s.jd), t = up.arrival ?? up.departure;
    if (!t) return '';
    const who = esc(nameOf(t.objId, s.ctx)), to = esc(t.to || 'open space');
    return `<button class="fp-next" data-pick="${esc(t.objId)}" title="Select ${who}">Next <b>${t === up.arrival ? `${who} ${/^where /.test(t.to) ? '' : 'at '}${to} ${soonText(t.b, s.jd)}` : `${who} → ${to}, leaving ${soonText(t.a, s.jd)}`}</b></button>`;
  }

  // ---------------------------------------------------------------- drawing

  const card = (f, objs, s) => `
    <div class="fp-card" data-f="${esc(f.id)}">
      <div class="fp-head"><button class="fp-name" data-a="edit" title="Change its name, colour, notes and what is in it"><i style="background:${esc(f.color)}"></i>${esc(f.name)}</button><button class="fp-only" data-a="only" title="Show only this faction in the list, the view and the timeline">Show only</button></div>
      <div class="fp-line">${holds(objs, s)}</div>
      <div class="fp-line">Now <span class="fp-now">${whereNow(objs, s)}</span></div>
      <div class="fp-line" data-next>${nextOf(objs, s)}</div>
    </div>`;

  function row(o, g, tail) {
    const n = g.shipsOf(o.id).length;
    return `<span class="glyph" style="color:${esc(g.colorOf(o.id))}">${TYPE_GLYPHS[o.type] ?? '●'}</span><span class="fp-mname">${esc(o.name)}${n ? ` <span class="muted">×${n}</span>` : ''}</span>${tail}`;
  }
  function editor(f, objs, s, g) {
    const top = (l) => l.filter((o) => isFleet(o) || !g.fleetOf(o.id)); // (a ship in a fleet goes with its fleet)
    const inside = top(objs), q = query.trim().toLowerCase();
    const outside = top(s.objects).filter((o) => g.factionOf(o.id) !== f.id && (!q || o.name.toLowerCase().includes(q) || (o.tags ?? []).some((t) => t.toLowerCase().includes(q))))
      .sort((a, b) => (g.factionOf(a.id) ? 1 : 0) - (g.factionOf(b.id) ? 1 : 0) || (isFleet(b) ? 1 : 0) - (isFleet(a) ? 1 : 0));
    const facName = (id) => s.factions.find((x) => x.id === g.factionOf(id))?.name ?? 'no faction';
    return `
    <div class="fp-card editing" data-f="${esc(f.id)}">
      <div class="fp-head"><i class="fp-dot" style="background:${esc(f.color)}"></i><input data-k="name" maxlength="60" value="${esc(f.name)}" aria-label="Name of the faction"><button class="fp-only" data-a="done">Done</button></div>
      <div class="fp-colors" role="group" aria-label="Colour">${FACTION_COLORS.map((c) => `<button data-color="${c}" class="${c === f.color.toLowerCase() ? 'on' : ''}" style="background:${c}" title="Colour ${c}" aria-label="Colour ${c}" aria-pressed="${c === f.color.toLowerCase()}"></button>`).join('')}<label title="Pick any colour"><input type="color" data-k="color" value="${esc(f.color)}" aria-label="Another colour"></label></div>
      <textarea data-k="notes" rows="2" placeholder="Notes about this faction" aria-label="Notes about this faction">${esc(f.notes)}</textarea>
      <div class="fp-line">In this faction: ${holds(objs, s)}</div>
      <div class="fp-members">${inside.map((o) => `<div>${row(o, g, `<button class="icon-btn small" data-out="${esc(o.id)}" title="Take ${esc(o.name)} out of ${esc(f.name)}" aria-label="Take ${esc(o.name)} out">✕</button>`)}</div>`).join('')}</div>
      ${adding ? `<div class="fp-add">
        <input type="search" data-k="find" placeholder="Find a ship, fleet or base" value="${esc(query)}" aria-label="Find a ship, fleet or base" autocomplete="off" spellcheck="false">
        <div class="fp-members">${outside.map((o) => `<label>${`<input type="checkbox" data-pick-in="${esc(o.id)}" ${picks.has(o.id) ? 'checked' : ''}>`}${row(o, g, `<span class="muted">${esc(facName(o.id))}</span>`)}</label>`).join('') || `<p class="muted">${q ? 'Nothing by that name.' : 'Everything is in it already.'}</p>`}</div>
        <div class="btn-row"><button class="btn small" data-a="add-cancel">Cancel</button><span class="spacer"></span><button class="btn small primary" data-a="add-ok" ${picks.size ? '' : 'disabled'}>${picks.size ? `Put ${picks.size} in ${esc(f.name)}` : 'Put in'}</button></div>
      </div>` : `<div class="btn-row"><button class="btn small" data-a="add">＋ Put things in…</button><span class="spacer"></span><button class="btn small danger" data-a="delete">Delete faction…</button></div>`}
    </div>`;
  }

  let drawn = '';
  function render(force = false) {
    if (tab !== 'factions') return;
    const s = store.get(), g = groupsNow(s), mem = members(s, g);
    if (editing && !s.factions.some((f) => f.id === editing)) stopEditing();
    // while he types in a box of the panel it is not drawn again under him
    const a = document.activeElement;
    if (!force && a && panel.contains(a) && a.matches('input:not([type=checkbox]), textarea') && a.dataset.k !== 'color') { refreshLines(s, g, mem); return; }
    const html = s.factions.length
      ? `${s.factions.map((f) => (f.id === editing ? editor : card)(f, mem.get(f.id), s, g)).join('')}
        <div class="fp-foot"><button class="btn small" data-a="new">＋ New faction</button><button class="btn small" data-a="new-fleet" title="Make a fleet of ships that are at one place">＋ New fleet…</button>${mem.get('').length ? `<button class="fp-none" data-a="only-none" title="Show only what is in no faction">${mem.get('').length} in no faction</button>` : ''}</div>`
      : `<div class="fp-empty"><p>No factions yet. You do not need any: they are for stories with several parties.</p>
        <p>A faction has a name, a colour and notes. Everything in it takes its colour, and the list, the view and the timeline can fold by it, or show only it.</p>
        <button class="btn primary" data-a="new">＋ New faction</button> <button class="btn" data-a="new-fleet" title="Make a fleet of ships that are at one place">＋ New fleet…</button></div>`;
    if (html === drawn && !force) return;
    drawn = html;
    const tops = [...panel.querySelectorAll('.editing .fp-members')].map((e) => e.scrollTop), top = panel.scrollTop;
    panel.innerHTML = html;
    [...panel.querySelectorAll('.editing .fp-members')].forEach((e, i) => { e.scrollTop = tops[i] ?? 0; });
    panel.scrollTop = top;
  }
  /** Only the lines that change with the date and with what is in it, and the dots. */
  function refreshLines(s, g, mem) {
    for (const f of s.factions) {
      const el = panel.querySelector(`.fp-card[data-f="${CSS.escape(f.id)}"]`), dot = el?.querySelector('.fp-dot, .fp-name i');
      if (dot) dot.style.background = f.color;
      const now = el?.querySelector('.fp-now'), next = el?.querySelector('[data-next]');
      if (now) now.innerHTML = whereNow(mem.get(f.id), s);
      if (next) next.innerHTML = nextOf(mem.get(f.id), s);
    }
  }

  function edit(id) { editing = id; adding = false; query = ''; picks = new Set(); render(true); panel.querySelector('.editing')?.scrollIntoView({ block: 'nearest' }); }
  function stopEditing() { editing = null; adding = false; query = ''; picks = new Set(); justMade = null; }

  // ---------------------------------------------------------------- what he does

  let visit = '';
  panel.addEventListener('focusin', (ev) => { if (ev.target.dataset.k) visit = `faction:${editing}:${ev.target.dataset.k}:${++visits}`; });
  panel.addEventListener('input', (ev) => {
    const k = ev.target.dataset.k, v = ev.target.value;
    if (k === 'find') { query = v; const at = ev.target.selectionStart; render(true); const box = panel.querySelector('[data-k=find]'); box.focus(); box.setSelectionRange(at, at); return; }
    // (naming the faction that has just been made belongs to making it)
    if (k === 'name') { if (v.trim()) upsertFaction({ id: editing, name: v.trim() }, { merge: justMade ?? visit }); }
    else if (k === 'notes') upsertFaction({ id: editing, notes: v }, { merge: visit });
    else if (k === 'color') upsertFaction({ id: editing, color: v }, { merge: visit });
  });
  panel.addEventListener('focusout', (ev) => { if (ev.target.matches('[data-k=name], [data-k=notes]')) { if (ev.target.dataset.k === 'name') justMade = null; setTimeout(() => { if (!panel.contains(document.activeElement) || !document.activeElement.dataset.k) render(); }, 0); } });
  panel.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && editing) { ev.stopPropagation(); ev.preventDefault(); if (adding) { adding = false; picks = new Set(); query = ''; } else stopEditing(); render(true); }
    if (ev.key === 'Enter' && ev.target.dataset.k === 'name') { ev.target.blur(); }
  });
  panel.addEventListener('change', (ev) => {
    const id = ev.target.dataset.pickIn;
    if (!id) return;
    if (ev.target.checked) picks.add(id); else picks.delete(id);
    render(true);
    panel.querySelector(`[data-pick-in="${CSS.escape(id)}"]`)?.focus();
  });
  panel.addEventListener('click', async (ev) => {
    const t = ev.target, a = t.closest('[data-a]')?.dataset.a, id = t.closest('[data-f]')?.dataset.f;
    const pick = t.closest('[data-pick]');
    if (pick) { app.pick(pick.dataset.pick); return; }
    const color = t.closest('[data-color]')?.dataset.color;
    if (color) { upsertFaction({ id: editing, color }); render(true); return; }
    const out = t.closest('[data-out]')?.dataset.out;
    if (out) { await changeFaction(app, [out], null); render(true); return; }
    if (a === 'new') {
      const s = store.get(), n = newId(), names = new Set(s.factions.map((f) => f.name));
      let name = 'New faction';
      for (let k = 2; names.has(name); k++) name = `New faction ${k}`;
      justMade = `faction-made:${n}`;
      upsertFaction({ id: n, name, color: freeColor(s.factions), notes: '' }, { merge: justMade });
      const made = justMade;
      edit(n);
      justMade = made;
      const box = panel.querySelector('[data-k=name]');
      box?.focus(); box?.select();
    } else if (a === 'edit') edit(id);
    else if (a === 'done') { stopEditing(); render(true); }
    else if (a === 'only') store.set({ filter: { kind: 'faction', id } });
    else if (a === 'only-none') store.set({ filter: { kind: 'faction', id: null } });
    else if (a === 'new-fleet') askNewFleet(app);
    else if (a === 'add') { adding = true; render(true); panel.querySelector('[data-k=find]')?.focus(); }
    else if (a === 'add-cancel') { adding = false; picks = new Set(); query = ''; render(true); }
    else if (a === 'add-ok') { if (await changeFaction(app, [...picks], editing)) { adding = false; picks = new Set(); query = ''; } render(true); }
    else if (a === 'delete') remove(editing);
  });

  async function remove(id) {
    const s = store.get(), f = s.factions.find((x) => x.id === id);
    if (!f) return;
    // (counted over the whole story: what is in it on any date)
    const objs = s.objects.filter((o) => o.faction === id || (o.factionWas ?? []).some((w) => w.faction === id)), evs = s.events.filter((e) => e.faction === id).length;
    const fleets = objs.filter(isFleet).length, rest = objs.length - fleets, places = objs.filter((o) => !isFleet(o) && !SHIPS.has(o.type)).length;
    const what = [fleets && `${plural(fleets, 'fleet')} with ${fleets === 1 ? 'its' : 'their'} ships`, rest && (places ? places === rest ? plural(rest, 'place') : `${rest} ${fleets ? 'other ' : ''}things` : plural(rest, fleets ? 'other ship' : 'ship'))].filter(Boolean).join(' and ');
    const body = h(`<div class="delete-question"><p>${objs.length ? `<b>${esc(f.name)}</b> goes; nothing that is in it does. ${what[0].toUpperCase()}${what.slice(1)} ${objs.length === 1 ? 'is' : 'are'} then in no faction, where ${objs.length === 1 ? 'it was' : 'they were'} and doing what ${objs.length === 1 ? 'it was' : 'they were'} doing, in ${objs.length === 1 ? 'its' : 'their'} own colour again.` : `Nothing is in <b>${esc(f.name)}</b>, so nothing else changes.`}${evs ? ` ${plural(evs, 'story event')} that belong${evs === 1 ? 's' : ''} to it stay${evs === 1 ? 's' : ''}, in no faction.` : ''}${f.notes ? ' Its notes go with it.' : ''}</p>
      <p class="muted">You can bring it back with Undo (Ctrl+Z).</p></div>`);
    if (!(await confirmModal(`Delete the faction ${f.name}?`, body, 'Delete', { cancelDefault: objs.length > 0 }))) return;
    const step = deleteFaction(id);
    stopEditing();
    render(true);
    app.undoToast(`Deleted the faction ${f.name}`, step, { undone: `${f.name} is back` });
  }

  // ---------------------------------------------------------------- kept up to date
  let due = null, at = 0;
  const soon = () => { if (tab !== 'factions' || store.get().sidebarCollapsed) return; const wait = 400 - (performance.now() - at); if (wait <= 0) { at = performance.now(); render(); } else due ??= setTimeout(() => { due = null; at = performance.now(); render(); }, wait); };
  store.subscribe((s, changed) => {
    if (s.sidebarCollapsed && !changed.includes('sidebarCollapsed')) return;
    if (changed.some((k) => k === 'objects' || k === 'factions' || k === 'sidebarCollapsed')) render();
    else if (changed.includes('jd')) soon();
  });
  onMilestonesChange(() => { if (!store.get().sidebarCollapsed) render(); });

  return {
    showTab,
    /** Open the panel on one faction, ready to change. */
    openFaction(id) { store.set({ sidebarCollapsed: false }); showTab('factions'); edit(id); },
    /** Open the panel. */
    open() { store.set({ sidebarCollapsed: false }); showTab('factions'); },
  };
}
