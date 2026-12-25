// The object list: a sheet on the left (opened and closed by src/ui/panels.js) with collapsible groups, moons nested
// under planets, the search filter on top, and per-object visibility (eye toggles; hiding a planet also hides its
// moons; groups have show all / hide all). The user's own objects say at the right where they are ("Mars", "→ Ceres");
// the pencil, the bin and the eye take that place on the row under the mouse and on the selected row. §8.
import { store, hiddenSetOf, setHidden, toggleHidden } from '../sim/store.js';
import { allBodies, moonsOf, getBody } from '../sim/ephemeris.js';
import { TYPE_GLYPHS, existsAt, nameOf, problemOf, onProblems } from '../sim/custom.js';
import { askDeleteObject } from './deleteObject.js';
import { whereShort } from './status.js';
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

/** @param {Object} app */
export function initSidebar(app) {
  const host = document.getElementById('object-list');
  let ui = { collapsed: { neo: true, centaur: true, comet: true, asteroids: false }, expanded: { earth: true } };
  try { ui = { ...ui, ...JSON.parse(localStorage.getItem(UI_KEY) || '{}') }; } catch { /* ignore */ }
  const saveUi = () => { try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch { /* ignore */ } };

  const none = document.getElementById('search-none');
  none.querySelector('button').addEventListener('click', () => store.set({ search: '' }));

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

  function customRows(objects) {
    if (!objects.length) return '<div class="empty">No custom objects yet.</div>';
    return objects.map((o) => `
      <div class="row-wrap" data-wrap="${esc(o.id)}">
        <div class="row custom" data-id="${esc(o.id)}" role="button" tabindex="0" title="${esc(o.name)}${o.tags?.length ? ' — ' + esc(o.tags.join(', ')) : ''}">
          <span class="twisty-pad"></span>
          <span class="dot" style="background:${esc(o.color)}"></span>
          <span class="glyph" style="color:${esc(o.color)}">${TYPE_GLYPHS[o.type] ?? '●'}</span>
          <span class="row-name">${esc(o.name)}</span><span class="row-warn" hidden>⚠</span>
          <span class="row-where"></span>
          <span class="row-tools"><span class="row-actions">
            <button class="icon-btn small" data-edit="${esc(o.id)}" title="Edit" aria-label="Edit ${esc(o.name)}">✎</button>
            <button class="icon-btn small" data-del="${esc(o.id)}" title="Delete" aria-label="Delete ${esc(o.name)}">🗑</button>
          </span>${eyeBtn(o.id)}</span>
        </div>
      </div>`).join('');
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
  }

  const listSig = (objects) => JSON.stringify(objects.map((o) => [o.id, o.name, o.color, o.type, o.tags]));
  let lastSig = '';

  function render() {
    const s = store.get();
    lastSig = listSig(s.objects);
    let html = '';
    for (const g of GROUPS) {
      const collapsed = !!ui.collapsed[g.key];
      let inner, count;
      if (g.key === 'custom') {
        inner = customRows(s.objects);
        count = s.objects.length;
      } else {
        const list = bodies.filter((b) => g.types.includes(b.type));
        inner = list.map((b) => bodyRow(b)).join('');
        count = list.length;
      }
      html += `
        <section class="group" data-group="${g.key}">
          <div class="group-head">
            <button class="group-toggle" data-group-toggle="${g.key}" aria-expanded="${!collapsed}">
              <span class="caret">${collapsed ? '▸' : '▾'}</span>${g.title}<span class="group-count">${count}</span>
            </button>
            <span class="group-tools">
              ${g.key === 'custom' ? '<button class="btn tiny" data-new title="Add a ship, station, base…">＋ new</button>' : ''}
              <button class="group-eye" data-showall="${g.key}" title="Show all (${esc(g.title)})" aria-label="Show all ${esc(g.title)}">${EYE}</button><button class="group-eye" data-hideall="${g.key}" title="Hide all (${esc(g.title)})" aria-label="Hide all ${esc(g.title)}">${EYE_OFF}</button>
            </span>
          </div>
          <div class="group-body" ${collapsed ? 'hidden' : ''}>${inner}</div>
        </section>`;
    }
    host.innerHTML = html;
    rows = new Map([...host.querySelectorAll('.row[data-id]')].map((r) => [r.dataset.id, r]));
    highlight();
    applyFilter();
    updateExistence();
    updateHidden();
    updateProblems();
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
    const b = getBody(id);
    if (b) return b.name.toLowerCase().includes(q) || (b.designation || '').toLowerCase().includes(q);
    const o = store.get().ctx.byId.get(id);
    return !!o && (o.name.toLowerCase().includes(q) || (o.tags || []).some((t) => t.toLowerCase().includes(q)) || o.type.includes(q));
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
      for (const ch of sec.querySelectorAll('.children')) ch.hidden = searching ? false : !ui.expanded[ch.parentElement.dataset.wrap];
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
    none.querySelector('span').textContent = `Nothing matches “${store.get().search.trim()}”.`;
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
    const row = ev.target.closest('.row[data-id]');
    if (row && (ev.key === 'Enter' || ev.key === ' ') && ev.target === row) {
      ev.preventDefault();
      app.pick(row.dataset.id);
    }
  });

  let lastExistUpdate = 0, existTimer = null;
  const existenceNow = () => { clearTimeout(existTimer); existTimer = null; lastExistUpdate = performance.now(); updateExistence(); };
  store.subscribe((s, changed) => {
    if (changed.includes('objects') && listSig(s.objects) !== lastSig) render();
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
        const r = rows.get(s.selection);
        if (r && changed.includes('selection')) r.scrollIntoView({ block: 'nearest' });
      }
      if (changed.includes('search')) applyFilter();
    }
    if (changed.includes('hiddenIds') || changed.includes('objects')) updateHidden();
    if (changed.includes('objects') || changed.includes('ctx')) updateProblems();
    if (changed.includes('sidebarCollapsed') && !s.sidebarCollapsed) {
      updateExistence();
      rows.get(s.selection)?.scrollIntoView({ block: 'nearest' });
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
