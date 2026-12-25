// The list that opens on a click on a folded line in the view ("Navy ×32" at Earth), or on "+ 2 fleets" beside a fleet that
// others travel with: everything that is there, by faction, with what leaves when. A click in it selects. It goes with
// Esc, a click elsewhere, and when what it says is no longer so.
import { store } from '../sim/store.js';
import { groupsNow, isFleet } from '../sim/fleets.js';
import { nameOf, TYPE_GLYPHS } from '../sim/custom.js';
import { readPileId } from '../scene/customObjects.js';
import { getTrips, onMilestonesChange } from '../sim/milestones.js';
import { formatJd } from '../astro/time.js';
import { esc } from './format.js';

/** @param {Object} app */
export function initPilePop(app) {
  const host = document.getElementById('viewport'), pop = document.createElement('div');
  pop.className = 'pile-pop';
  pop.hidden = true;
  host.appendChild(pop);
  let shown = null; // { kind, at, open: Set of factions, ids: what had no room for its name (kind c) }

  function render() {
    const s = store.get(), g = groupsNow(s), trips = getTrips();
    const body = shown.kind === 'b' ? g.bodyOf(shown.at) : null;
    const here = shown.kind === 'c' ? shown.ids.filter((id) => s.ctx.byId.has(id)) : null, rows = body || here ? null : app.view.pileAt(shown.at);
    if (here ? !here.length : body ? body.length < 2 : !rows?.length) { close(); return; }
    const leaves = (id) => { const next = trips.filter((t) => t.objId === id && t.kind === 'trip' && t.a > s.jd).sort((a, b) => a.a - b.a)[0]; return next ? `leaves ${formatJd(next.a, { time: false })}` : ''; };
    const one = (id, cls) => { const o = s.ctx.byId.get(id), n = g.shipsOf(id).length; return `<button class="pp-row ${cls}" data-pick="${esc(id)}"><span class="glyph" style="color:${esc(g.colorOf(id))}">${TYPE_GLYPHS[o.type] ?? '●'}</span><span>${esc(o.name)}</span><em>${[n ? `×${n}` : '', leaves(id)].filter(Boolean).join(' ')}</em></button>`; };
    const ships = (ids) => ids.reduce((n, id) => { const o = s.ctx.byId.get(id); return n + (g.shipsOf(id).length || (isFleet(o) || o.type === 'ship' || o.type === 'probe' ? 1 : 0)); }, 0);
    const words = (n) => `${n} ship${n === 1 ? '' : 's'}`;
    let html;
    if (here) html = `<div class="pp-head"><b>${here.length === 1 ? 'Also here' : `${here.length} more here`}</b><span class="muted"></span><button class="icon-btn small" data-x title="Close (Esc)" aria-label="Close">✕</button></div>${here.map((id) => one(id, '')).join('')}`;
    else if (body) html = `<div class="pp-head"><b>Travelling together</b><span class="muted">${esc(nameOf(body[0], s.ctx))} sets the course</span><button class="icon-btn small" data-x title="Close (Esc)" aria-label="Close">✕</button></div>${body.map((id) => one(id, '')).join('')}`;
    else {
      const total = rows.reduce((n, r) => n + ships(r.ids), 0), several = rows.length > 1 || s.factions.length > 0;
      html = `<div class="pp-head"><b>At ${esc(nameOf(shown.at, s.ctx))}</b><span class="muted">${words(total)}</span><button class="icon-btn small" data-x title="Close (Esc)" aria-label="Close">✕</button></div>${rows.map((r) => {
        const key = r.faction ?? '', open = shown.open.has(key), f = s.factions.find((x) => x.id === r.faction), n = ships(r.ids);
        return `${several ? `<button class="pp-row fac" data-fold="${esc(key)}" aria-expanded="${open}"><span class="tw">${open ? '▾' : '▸'}</span><i style="background:${esc(f?.color ?? '#9aa6b8')}"></i><b>${esc(f?.name ?? 'In no faction')}</b><em>${n ? words(n) : r.ids.length}</em></button>` : ''}${open || !several ? r.ids.map((id) => one(id, several ? 'in' : '')).join('') : ''}`;
      }).join('')}`;
    }
    if (pop.dataset.html !== html) { const top = pop.scrollTop; pop.innerHTML = html; pop.dataset.html = html; pop.scrollTop = top; }
  }
  function close() { const was = !pop.hidden; pop.hidden = true; shown = null; return was; }

  /** Open it for a folded line, beside where it was clicked. */
  function open(id, ev) {
    const p = readPileId(id);
    if (!p) return;
    shown = { ...p, open: new Set([p.faction]), ids: p.kind === 'c' ? app.view.hereAt(id) ?? [p.at] : null };
    delete pop.dataset.html;
    pop.hidden = false;
    render();
    if (pop.hidden) return;
    const r = host.getBoundingClientRect(), it = app.view.items.find((x) => x.id === (p.kind === 'c' ? p.at : id)), free = app.panels.freeSpan();
    const x = ev?.clientX ?? r.left + (it?.x ?? 200), y = ev?.clientY ?? r.top + (it?.y ?? 200), w = pop.offsetWidth, tall = pop.offsetHeight;
    const right = x + 90 + w < free.right;
    pop.style.left = `${Math.round(Math.max(free.left, right ? x + 90 : x - 40 - w))}px`;
    const clock = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--clock')) || 64;
    pop.style.top = `${Math.round(Math.max(54, Math.min(y - 40, r.height - clock - 34 - tall)))}px`;
  }

  pop.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-x]')) { close(); return; }
    const f = ev.target.closest('[data-fold]');
    if (f) { const k = f.dataset.fold; if (shown.open.has(k)) shown.open.delete(k); else shown.open.add(k); render(); return; }
    const b = ev.target.closest('[data-pick]');
    if (b) { const id = b.dataset.pick; close(); app.pick(id, ev); }
  });
  for (const type of ['pointerdown', 'pointerup', 'wheel', 'dblclick']) pop.addEventListener(type, (ev) => ev.stopPropagation()); // (not a drag of the view)
  document.addEventListener('pointerdown', (ev) => { if (!pop.hidden && !pop.contains(ev.target)) close(); }, true);
  const closeMenus = app.closeMenus;
  app.closeMenus = () => { const mine = close(); return !!closeMenus?.() || mine; };
  store.subscribe((_s, changed) => {
    if (pop.hidden) return;
    if (changed.some((k) => k === 'beThere' || k === 'filter')) { close(); return; }
    // (what is folded where is known once the next picture has been drawn)
    if (changed.some((k) => k === 'jd' || k === 'objects' || k === 'factions')) requestAnimationFrame(() => requestAnimationFrame(() => { if (!pop.hidden) render(); }));
  });
  onMilestonesChange(() => { if (!pop.hidden) render(); }); // (when what leaves when has been worked out)
  return { open, close, get open_() { return !pop.hidden; } };
}
