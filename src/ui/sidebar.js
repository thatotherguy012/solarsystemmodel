// The object list: a sheet on the left (opened and closed by src/ui/panels.js) with collapsible groups, moons nested
// under planets, the search filter on top, and per-object visibility (eye toggles; hiding a planet also hides its
// moons; groups have show all / hide all). The user's own objects say at the right where they are ("Mars", "→ Ceres");
// the pencil, the bin and the eye take that place on the row under the mouse and on the selected row. §8.
//
// With factions, and with ships in fleets, the user's objects are folded: by faction, then fleet, then ship, as they are
// on the clock's date (src/sim/fleets.js, groupsOf). Without either, they are one plain list.
import { store, hiddenSetOf, setHidden, toggleHidden } from '../sim/store.js';
import { allBodies, moonsOf, getBody } from '../sim/ephemeris.js';
import { TYPE_GLYPHS, existsAt, nameOf, problemOf, onProblems } from '../sim/custom.js';
import { askDeleteObject } from './deleteObject.js';
import { whereShort } from './status.js';
import { groupsNow, isFleet } from '../sim/fleets.js';
import { filterOf, countText } from '../sim/filter.js';
import { esc } from './format.js';

const EYE_PATH = 'M1.2 8S3.7 3.3 8 3.3 14.8 8 14.8 8 12.3 12.7 8 12.7 1.2 8 1.2 8Z';
const EYE = `<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="${EYE_PATH}" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="8" cy="8" r="2.1" fill="currentColor"/></svg>`;
const EYE_OFF = `<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="${EYE_PATH}" fill="none" stroke="currentColor" stroke-width="1.3" opacity="0.6"/><path d="M2.6 13.4 13.4 2.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`;

const GROUPS = [
  { key: 'custom', title: 'Your objects' },
  { key: 'planets', title: 'Sun & planets', types: ['star', 'planet'] },
  { key: 'dwarf', title: 'Dwarf planets', types: ['dwarf'] },
  { key: 'asteroids', title: 'Asteroids', types: ['asteroid', 'trojan'] },
  { key: 'neo', title: 'Near-Earth objects', types: ['neo'] },
  { key: 'centaur', title: 'Centaurs', types: ['centaur'] },
  { key: 'comet', title: 'Comets', types: ['comet'] },
];
const UI_KEY = 'ssm.ui.sidebar';
/** Up to so many objects factions and fleets are open to begin with; with more they begin folded. */
const FEW = 14;
/** What stands in a faction: fleets first, then ships, then what stays where it is. */
const RANK = { fleet: 0, ship: 1, probe: 1 };

/** @param {Object} app */
export function initSidebar(app) {
  const host = document.getElementById('object-list');
  let ui = { collapsed: { neo: true, centaur: true, comet: true, asteroids: false }, expanded: { earth: true } };
  try { ui = { ...ui, ...JSON.parse(localStorage.getItem(UI_KEY) || '{}') }; } catch { /* ignore */ }
  const saveUi = () => { try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch { /* ignore */ } };

  const none = document.getElementById('search-none');
  none.querySelector('button').addEventListener('click', () => { if (none.dataset.filter) store.set({ filter: null }); else store.set({ search: '' }); });

  const bodies = allBodies();
  /** row elements by id for highlight / filter */
  let rows = new Map();

  const eyeBtn = (id) => `<button class="eye" data-eye="${esc(id)}" aria-pressed="false">${EYE}</button>`;

  function bodyRow(b, depth = 0) {
    const moons = moonsOf(b.id);
    const hasMoons = moons.length > 0;
    const exp = !!ui.expanded[b.id];
    const extra = b.type === 'trojan' ? '<span class="row-tag">Trojan</span>' : '';
    return `
      <div class="row-wrap" data-wrap="${b.id}">
        <div class="row depth-${depth}" data-id="${b.id}" role="button" tabindex="0" title="${esc(b.designation || b.name)}">
          ${hasMoons ? `<button class="twisty" data-twisty="${b.id}" title="Show / hide its moons in the list" aria-label="Toggle moons" aria-expanded="${exp}">${exp ? '▾' : '▸'}</button>` : '<span class="twisty-pad"></span>'}
          <span class="dot" style="background:${b.color}"></span>
          <span class="row-name">${esc(b.name)}</span>${extra}
          ${hasMoons ? `<span class="row-count">${moons.length}</span>` : ''}
          <span class="row-tools">${eyeBtn(b.id)}</span>
        </div>
        ${hasMoons ? `<div class="children" ${exp ? '' : 'hidden'}>${moons.map((m) => bodyRow(getBody(m), depth + 1)).join('')}</div>` : ''}
      </div>`;
  }

  /** Is a faction ('f:<id>') or a fleet (its id) open in the list? As he left it, else by how much there is. */
  const isOpen = (key) => {
    const s = store.get();
    return (s.filter?.kind === 'faction' && key === `f:${s.filter.id ?? ''}` ? shut !== key : ui.open?.[key]) ?? s.objects.length <= FEW;
  };
  /** the one faction that a filter shows is open, unless he has folded it since */
  let shut = null;
  const setOpen = (key, on) => { shut = on ? null : key; ui.open = { ...ui.open, [key]: on }; saveUi(); };

  /** One of the user's objects; a fleet with its ships under it. */
  function objectRow(o, g, depth) {
    const color = g.colorOf(o.id), ships = g.shipsOf(o.id), inside = !!g.fleetOf(o.id) && !isFleet(o), open = ships.length > 0 && isOpen(o.id);
    return `
      <div class="row-wrap" data-wrap="${esc(o.id)}">
        <div class="row custom${depth ? ` in-${depth}` : ''}" data-id="${esc(o.id)}" role="button" tabindex="0" title="${esc(o.name)}${o.tags?.length ? ' — ' + esc(o.tags.join(', ')) : ''}">
          ${ships.length ? `<button class="twisty" data-fold="${esc(o.id)}" title="Show / hide its ships" aria-label="Show or hide the ships of ${esc(o.name)}" aria-expanded="${open}">${open ? '▾' : '▸'}</button>` : '<span class="twisty-pad"></span>'}
          ${depth ? '' : `<span class="dot" style="background:${esc(color)}"></span>`}
          <span class="glyph" style="color:${esc(color)}">${TYPE_GLYPHS[o.type] ?? '●'}</span>
          <span class="row-name">${esc(o.name)}</span>${ships.length ? `<span class="row-n">×${ships.length}</span>` : ''}<span class="row-warn" hidden>⚠</span>
          ${inside ? '' : '<span class="row-where"></span>'}
          <span class="row-tools"><span class="row-actions">
            <button class="icon-btn small" data-edit="${esc(o.id)}" title="Edit" aria-label="Edit ${esc(o.name)}">✎</button>
            <button class="icon-btn small" data-del="${esc(o.id)}" title="Delete" aria-label="Delete ${esc(o.name)}">🗑</button>
          </span>${inside ? '' : eyeBtn(o.id)}</span>
        </div>
        ${ships.length ? `<div class="children" ${open ? '' : 'hidden'}>${ships.map((id) => objectRow(store.get().ctx.byId.get(id), g, depth + 1)).join('')}</div>` : ''}
      </div>`;
  }

  /** What the filter, if there is one, lets through; ships in a fleet are listed under it, not beside it. */
  function listed(s, g) {
    const f = filterOf(s), all = f ? s.objects.filter((o) => f.object(o.id)) : s.objects;
    const inFleet = (o) => { const x = g.fleetOf(o.id); return x && !isFleet(o) && (!problemOf(o.id, s.ctx) || problemOf(x, s.ctx)) ? g.shipsOf(x).includes(o.id) : false; }; // (a ship that is itself at fault is not put away in its fleet)
    return { all, top: all.filter((o) => !inFleet(o)) };
  }

  function customRows(s) {
    const g = groupsNow(s), { all, top } = listed(s, g);
    if (!s.objects.length) return '<div class="empty">No custom objects yet.</div>';
    if (!all.length) return '<div class="empty">None on this date.</div>';
    if (!s.factions.length) return top.map((o) => objectRow(o, g, 0)).join('');
    const sorted = [...top].sort((a, b) => (RANK[a.type] ?? 2) - (RANK[b.type] ?? 2)); // (stable: his own order within each kind)
    const section = (f) => {
      const id = f?.id ?? null, mine = sorted.filter((o) => g.factionOf(o.id) === id);
      if (!mine.length) return '';
      const key = `f:${id ?? ''}`, open = isOpen(key), ids = all.filter((o) => g.factionOf(o.id) === id).map((o) => o.id);
      return `
      <div class="row-wrap faction" data-wrap="${esc(key)}">
        <div class="row faction-row" data-fold="${esc(key)}" role="button" tabindex="0" aria-expanded="${open}" title="${open ? 'Fold' : 'Open'} ${esc(f?.name ?? 'what is in no faction')}">
          <span class="twisty">${open ? '▾' : '▸'}</span><span class="dot" style="${f ? `background:${esc(f.color)}` : 'background:none;box-shadow:inset 0 0 0 1.5px var(--muted)'}"></span>
          <span class="row-name">${esc(f?.name ?? 'In no faction')}</span><span class="row-warn" hidden></span><span class="row-count2">${countText(ids.map((x) => s.ctx.byId.get(x)), s.jd)}</span>
          <button class="eye" data-eyes="${esc(ids.join(' '))}" data-name="${esc(f?.name ?? 'what is in no faction')}" aria-pressed="false">${EYE}</button>
        </div>
        <div class="children" ${open ? '' : 'hidden'}>${mine.map((o) => objectRow(o, g, 1)).join('')}</div>
      </div>`;
    };
    return [...s.factions, null].map(section).join('');
  }

  /** Ids a group's "hide all" hides (top-level rows; moons follow their planet) and "show all" shows (every row). */
  function groupIds(key, all) {
    if (key === 'custom') return store.get().objects.map((o) => o.id);
    const g = GROUPS.find((x) => x.key === key);
    const top = bodies.filter((b) => g.types.includes(b.type)).map((b) => b.id);
    return all ? top.flatMap((id) => [id, ...moonsOf(id)]) : top;
  }

  /** Reflect the hidden set on the rows: dimmed rows, eye icons, tooltips. */
  function updateHidden() {
    const hidden = hiddenSetOf();
    for (const [id, r] of rows) {
      const b = getBody(id);
      const own = hidden.has(id);
      const viaParent = !own && b?.type === 'moon' && hidden.has(b.parent);
      r.classList.toggle('user-hidden', own || viaParent);
      const eye = r.querySelector('.eye');
      if (!eye) continue;
      const name = b ? b.name : nameOf(id, store.get().ctx);
      const state = viaParent ? 'parent' : own ? 'hidden' : 'shown';
      if (eye.dataset.state === state) continue;
      eye.dataset.state = state;
      eye.innerHTML = state === 'shown' ? EYE : EYE_OFF;
      eye.setAttribute('aria-pressed', String(state !== 'shown'));
      eye.disabled = viaParent;
      const label = viaParent ? `Hidden with ${getBody(b.parent)?.name ?? 'its planet'}` : own ? `Show ${name}` : `Hide ${name}${b && moonsOf(id).length ? ' and its moons' : ''}`;
      eye.title = label;
      eye.setAttribute('aria-label', label);
    }
    for (const eye of host.querySelectorAll('[data-eyes]')) { // (a whole faction)
      const off = eye.dataset.eyes.split(' ').every((id) => hidden.has(id)), label = `${off ? 'Show' : 'Hide'} all of ${eye.dataset.name}`;
      eye.closest('.row').classList.toggle('user-hidden', off);
      if (eye.title === label) continue;
      eye.innerHTML = off ? EYE_OFF : EYE;
      eye.setAttribute('aria-pressed', String(off));
      eye.title = label;
      eye.setAttribute('aria-label', label);
    }
    for (const sec of host.querySelectorAll('.group')) {
      const key = sec.dataset.group;
      const all = groupIds(key, true), top = groupIds(key, false);
      const showBtn = sec.querySelector('[data-showall]'), hideBtn = sec.querySelector('[data-hideall]');
      if (showBtn) showBtn.disabled = !all.some((id) => hidden.has(id));
      if (hideBtn) hideBtn.disabled = !top.length || top.every((id) => hidden.has(id));
    }
  }

  /**
   * Mark the objects that are set aside (they refer to something that is gone, or go round in a circle): a warning
   * sign beside the name, with the reason on the row. They stay in the list: they are still in the story.
   */
  function updateProblems() {
    const { objects, ctx } = store.get();
    for (const o of objects) {
      const r = rows.get(o.id);
      if (!r) continue;
      const p = problemOf(o.id, ctx);
      r.classList.toggle('set-aside', !!p);
      const w = r.querySelector('.row-warn');
      if (w) { w.hidden = !p; w.title = p ? p.text : ''; }
      const base = `${o.name}${o.tags?.length ? ' — ' + o.tags.join(', ') : ''}`;
      r.title = p ? `${base} — set aside: ${p.why}` : base;
    }
    for (const w of host.querySelectorAll('.faction-row .row-warn')) { // (a folded faction says that there is one in it)
      const n = w.closest('.row').querySelector('[data-eyes]').dataset.eyes.split(' ').filter((id) => problemOf(id, ctx)).length;
      w.hidden = !n; w.textContent = n ? '⚠' : '';
      w.title = n ? `${n === 1 ? 'One object' : `${n} objects`} in it ${n === 1 ? 'is' : 'are'} set aside: open it to see which` : '';
    }
  }

  /** What the rows are made of: when this text is the same, nothing has to be drawn again. */
  const listSig = (s) => {
    const g = groupsNow(s), f = filterOf(s);
    return JSON.stringify([s.objects.map((o) => [o.id, o.name, g.colorOf(o.id), o.type, o.tags, g.factionOf(o.id), g.fleetOf(o.id), f ? f.object(o.id) : 1]), s.factions.map((x) => [x.id, x.name, x.color]), f?.label ?? '',
      g.epoch]); // (who exists, and so how many ships a fleet has, changes only from one stretch of dates to the next)
  };
  let lastSig = '';

  function render() {
    const s = store.get();
    lastSig = listSig(s);
    const top = host.scrollTop;
    let html = '';
    for (const g of GROUPS) {
      const collapsed = !!ui.collapsed[g.key];
      let inner, count;
      let title = g.title, folds = false;
      if (g.key === 'custom') {
        inner = customRows(s);
        const f = filterOf(s);
        count = f ? s.objects.filter((o) => f.object(o.id)).length : s.objects.length;
        if (f) count = `${count} thing${count === 1 ? '' : 's'}`; // (under a heading that names no kind of thing)
        if (f) title = `Only ${esc(f.label)}`;
        folds = s.objects.length > FEW && /data-fold/.test(inner);
      } else {
        const list = bodies.filter((b) => g.types.includes(b.type));
        inner = list.map((b) => bodyRow(b)).join('');
        count = list.length;
      }
      html += `
        <section class="group" data-group="${g.key}">
          <div class="group-head">
            <button class="group-toggle" data-group-toggle="${g.key}" aria-expanded="${!collapsed}">
              <span class="caret">${collapsed ? '▸' : '▾'}</span>${title}<span class="group-count">${count}</span>
            </button>
            <span class="group-tools">
              ${folds ? `<button class="btn tiny" data-foldall title="Fold or open every faction and fleet">${foldKeys(s).some(isOpen) ? 'Fold all' : 'Open all'}</button>` : ''}${g.key === 'custom' ? '<button class="btn tiny" data-new title="Add a ship, station, base…">＋ new</button>' : ''}
              ${folds ? '' : `<button class="group-eye" data-showall="${g.key}" title="Show all (${esc(g.title)})" aria-label="Show all ${esc(g.title)}">${EYE}</button><button class="group-eye" data-hideall="${g.key}" title="Hide all (${esc(g.title)})" aria-label="Hide all ${esc(g.title)}">${EYE_OFF}</button>`}
            </span>
          </div>
          <div class="group-body" ${collapsed ? 'hidden' : ''}>${inner}</div>
        </section>`;
    }
    host.innerHTML = html;
    rows = new Map([...host.querySelectorAll('.row[data-id]')].map((r) => [r.dataset.id, r]));
    host.scrollTop = top;
    highlight();
    applyFilter();
    updateExistence();
    updateHidden();
    updateProblems();
  }

  /** Everything that can be folded among his objects, as keys: factions, and fleets with ships. */
  function foldKeys(s) {
    const g = groupsNow(s), fleets = s.objects.filter((o) => g.shipsOf(o.id).length).map((o) => o.id);
    return s.factions.length ? [...s.factions.map((f) => `f:${f.id}`), 'f:', ...fleets] : fleets;
  }
  /** Open or fold one of them on the page, without drawing the list again. */
  function fold(key, on) {
    setOpen(key, on);
    const wrap = host.querySelector(`.row-wrap[data-wrap="${CSS.escape(key)}"]`);
    if (!wrap) return;
    const head = wrap.querySelector(':scope > .row'), tw = head.querySelector('.twisty'), kids = wrap.querySelector(':scope > .children');
    tw.textContent = on ? '▾' : '▸';
    (head.hasAttribute('data-fold') ? head : tw).setAttribute('aria-expanded', String(on));
    if (kids && !store.get().search.trim()) kids.hidden = !on;
    const all = host.querySelector('[data-foldall]');
    if (all) all.textContent = foldKeys(store.get()).some(isOpen) ? 'Fold all' : 'Open all';
  }
  /** Open the faction and the fleet that hold an object, so that its row is in sight. */
  function unfoldTo(id) {
    for (let w = rows.get(id)?.closest('.row-wrap')?.parentElement?.closest('.row-wrap'); w; w = w.parentElement?.closest('.row-wrap')) if (w.closest('[data-group=custom]') && !isOpen(w.dataset.wrap)) fold(w.dataset.wrap, true);
  }

  function highlight() {
    const { selection, focus, multiSelection } = store.get();
    for (const [id, r] of rows) {
      r.classList.toggle('selected', id === selection);
      r.classList.toggle('multi', multiSelection.includes(id));
      r.classList.toggle('focused', id === focus);
    }
  }

  function matches(id, q) {
    if (id.startsWith('f:')) return false; // (a faction shows when something in it matches)
    const b = getBody(id);
    if (b) return b.name.toLowerCase().includes(q) || (b.designation || '').toLowerCase().includes(q);
    const o = store.get().ctx.byId.get(id);
    if (!o) return false;
    const s = store.get(), f = s.factions.find((x) => x.id === groupsNow(s).factionOf(id));
    return o.name.toLowerCase().includes(q) || (o.tags || []).some((t) => t.toLowerCase().includes(q)) || o.type.includes(q) || !!f?.name.toLowerCase().includes(q);
  }

  /** Apply the search filter: show matching rows and their ancestors; expand groups while searching. */
  function applyFilter() {
    const q = store.get().search.trim().toLowerCase();
    const searching = q.length > 0;
    host.classList.toggle('searching', searching);
    for (const wrap of host.querySelectorAll('.row-wrap')) wrap.hidden = false;
    for (const sec of host.querySelectorAll('.group')) {
      const body = sec.querySelector('.group-body');
      body.hidden = searching ? false : !!ui.collapsed[sec.dataset.group];
      const his = sec.dataset.group === 'custom';
      for (const ch of sec.querySelectorAll('.children')) ch.hidden = searching ? false : his ? !isOpen(ch.parentElement.dataset.wrap) : !ui.expanded[ch.parentElement.dataset.wrap];
    }
    if (!searching) { for (const sec of host.querySelectorAll('.group')) sec.hidden = false; none.hidden = true; return; }
    // bottom-up: a wrap is visible if it matches or any descendant does
    const wraps = [...host.querySelectorAll('.row-wrap')].reverse();
    for (const w of wraps) {
      const self = matches(w.dataset.wrap, q);
      const childVisible = [...w.querySelectorAll(':scope > .children > .row-wrap')].some((c) => !c.hidden);
      w.hidden = !(self || childVisible);
    }
    for (const sec of host.querySelectorAll('.group')) {
      sec.hidden = ![...sec.querySelectorAll('.row-wrap')].some((w) => !w.hidden);
    }
    // an empty list says why, and has the way out beside it
    none.hidden = [...host.querySelectorAll('.group')].some((sec) => !sec.hidden);
    const f = filterOf(store.get()), out = f ? store.get().objects.filter((o) => !f.object(o.id) && matches(o.id, q)) : [], words = store.get().search.trim();
    // (what the filter leaves out is not said to be nowhere: it is named, with the way to it)
    none.hidden = none.hidden && !out.length;
    none.dataset.filter = out.length ? '1' : '';
    none.querySelector('span').textContent = out.length ? `${out.length === 1 ? `${out[0].name} is` : `${out.length} things that match “${words}” are`} hidden by the filter (Only ${f.label}).` : `Nothing matches “${words}”.`;
    none.querySelector('button').textContent = out.length ? `Show ${out.length === 1 ? 'it' : 'them'}` : 'Show everything again';
  }

  /** What changes with the date: whether each of the user's objects exists yet, and where it is. */
  function updateExistence() {
    const { objects, jd, ctx, sidebarCollapsed } = store.get();
    if (sidebarCollapsed) return; // (nobody sees it; done when the list is opened)
    for (const o of objects) {
      const r = rows.get(o.id);
      if (!r) continue;
      r.classList.toggle('inactive', !existsAt(o, jd));
      const w = r.querySelector('.row-where'), text = whereShort(o, jd, ctx);
      if (w && w.textContent !== text) w.textContent = text;
    }
  }

  host.addEventListener('mousedown', (ev) => { if (ev.shiftKey) ev.preventDefault(); }); // (Shift + click adds to the selection; the browser would mark text)
  host.addEventListener('click', async (ev) => {
    const t = ev.target;
    const eyes = t.closest('[data-eyes]');
    if (eyes) { ev.stopPropagation(); const ids = eyes.dataset.eyes.split(' '); setHidden(ids, !ids.every((id) => hiddenSetOf().has(id))); return; }
    if (t.closest('[data-foldall]')) { const keys = foldKeys(store.get()), on = !keys.some(isOpen); ui.open = { ...ui.open, ...Object.fromEntries(keys.map((k) => [k, on])) }; saveUi(); render(); return; }
    const fk = t.closest('[data-fold]');
    if (fk) { ev.stopPropagation(); fold(fk.dataset.fold, !isOpen(fk.dataset.fold)); return; }
    const eye = t.closest('[data-eye]');
    if (eye) { ev.stopPropagation(); if (!eye.disabled) toggleHidden(eye.dataset.eye); return; }
    const showAll = t.closest('[data-showall]');
    if (showAll) { setHidden(groupIds(showAll.dataset.showall, true), false); return; }
    const hideAll = t.closest('[data-hideall]');
    if (hideAll) { setHidden(groupIds(hideAll.dataset.hideall, false), true); return; }
    const tw = t.closest('[data-twisty]');
    if (tw) {
      ev.stopPropagation();
      const id = tw.dataset.twisty;
      ui.expanded[id] = !ui.expanded[id];
      saveUi();
      tw.textContent = ui.expanded[id] ? '▾' : '▸';
      tw.setAttribute('aria-expanded', String(!!ui.expanded[id]));
      const ch = tw.closest('.row-wrap').querySelector(':scope > .children');
      if (ch && !store.get().search.trim()) ch.hidden = !ui.expanded[id];
      return;
    }
    const gt = t.closest('[data-group-toggle]');
    if (gt) {
      const k = gt.dataset.groupToggle;
      ui.collapsed[k] = !ui.collapsed[k];
      saveUi();
      gt.querySelector('.caret').textContent = ui.collapsed[k] ? '▸' : '▾';
      gt.setAttribute('aria-expanded', String(!ui.collapsed[k]));
      if (!store.get().search.trim()) gt.closest('.group').querySelector('.group-body').hidden = !!ui.collapsed[k];
      return;
    }
    if (t.closest('[data-new]')) { app.openEditor(null); return; }
    const ed = t.closest('[data-edit]');
    if (ed) { ev.stopPropagation(); app.openEditor(ed.dataset.edit); return; }
    const del = t.closest('[data-del]');
    if (del) {
      ev.stopPropagation();
      await askDeleteObject(app, del.dataset.del);
      return;
    }
    const row = t.closest('.row[data-id]');
    if (row) app.pick(row.dataset.id, ev);
  });
  host.addEventListener('keydown', (ev) => {
    if (ev.target.matches('.row[data-fold]') && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); fold(ev.target.dataset.fold, !isOpen(ev.target.dataset.fold)); return; }
    const row = ev.target.closest('.row[data-id]');
    if (row && (ev.key === 'Enter' || ev.key === ' ') && ev.target === row) {
      ev.preventDefault();
      app.pick(row.dataset.id);
    }
  });

  let lastEpoch = -1;
  const reveal = (id) => { if (!id || !rows.has(id)) return; unfoldTo(id); rows.get(id).scrollIntoView({ block: 'nearest' }); };
  let lastExistUpdate = 0, existTimer = null;
  const existenceNow = () => { clearTimeout(existTimer); existTimer = null; lastExistUpdate = performance.now(); updateExistence(); };
  store.subscribe((s, changed) => {
    if (s.sidebarCollapsed && !changed.includes('sidebarCollapsed')) return; // (nobody sees it: brought up to date when it is opened)
    // (a filter by place, and who is in which fleet, change with the date: looked at with the other things that do)
    const shape = changed.includes('objects') || changed.includes('factions') || changed.includes('filter');
    const again = (shape || (changed.includes('jd') && !s.sidebarCollapsed && (groupsNow(s).epoch !== lastEpoch || (s.filter?.kind === 'place' && !s.playing)))) && listSig(s) !== lastSig;
    lastEpoch = s.sidebarCollapsed ? lastEpoch : groupsNow(s).epoch;
    if (again) { render(); if (changed.includes('selection')) reveal(s.selection); }
    else {
      if (changed.includes('selection') || changed.includes('focus') || changed.includes('multiSelection')) {
        const b = s.selection && getBody(s.selection);
        if (changed.includes('selection') && b?.type === 'moon' && !ui.expanded[b.parent]) {
          ui.expanded[b.parent] = true;
          saveUi();
          const tw = host.querySelector(`[data-twisty="${b.parent}"]`);
          if (tw) { tw.textContent = '▾'; tw.setAttribute('aria-expanded', 'true'); }
          applyFilter();
        }
        highlight();
        if (changed.includes('selection')) reveal(s.selection);
      }
      if (changed.includes('search')) applyFilter();
    }
    if (changed.includes('hiddenIds') || changed.includes('objects')) updateHidden();
    if (changed.includes('objects') || changed.includes('ctx')) updateProblems();
    if (changed.includes('sidebarCollapsed') && !s.sidebarCollapsed) {
      if (listSig(s) !== lastSig) render(); else { highlight(); applyFilter(); updateHidden(); updateProblems(); }
      lastEpoch = groupsNow(s).epoch;
      updateExistence();
      reveal(s.selection);
    }
    if (changed.includes('jd') || changed.includes('objects')) {
      // (spaced out while time runs, and once more after the last change, so that the list never stays behind the clock)
      const wait = 400 - (performance.now() - lastExistUpdate);
      if (changed.includes('objects') || wait <= 0) existenceNow();
      else existTimer ??= setTimeout(existenceNow, wait);
    }
  });

  render();
  // a circle among trips is found only when the trips are worked out: mark the rows then
  onProblems((ctx) => { if (ctx === store.get().ctx) { updateProblems(); updateExistence(); } });

  return {
    /** First row matching the current search, in display order. */
    firstMatch() {
      const q = store.get().search.trim().toLowerCase();
      if (!q) return null;
      const exact = [...rows.keys()].find((id) => {
        const b = getBody(id);
        const name = b ? b.name : store.get().ctx.byId.get(id)?.name;
        return name?.toLowerCase() === q;
      });
      if (exact) return exact;
      for (const [id, r] of rows) if (!r.closest('.row-wrap').hidden && matches(id, q)) return id;
      return null;
    },
  };
}
