// "Show only …": the funnel in the top row with its menu (a faction, a tag or a place, each with how many ships there
// are), and the coloured button "Only Navy ✕" that stands there while a filter is on and clears it with one click.
// What the filter lets through is worked out in src/sim/filter.js; the list, the view and the timeline ask there.
import { store, selectedIds } from '../sim/store.js';
import { filterOf, filterChoices } from '../sim/filter.js';
import { groupsNow } from '../sim/fleets.js';
import { esc } from './format.js';

/** @param {Object} app */
export function initFilterMenu(app) {
  const btn = document.getElementById('btn-filter'), menu = document.getElementById('filter-menu'), pill = document.getElementById('filter-pill');
  const row = (kind, x) => { const f = store.get().filter, on = f?.kind === kind && f.id === x.id; return `<button role="menuitemradio" aria-checked="${on}" data-kind="${kind}" data-id="${esc(x.id ?? '')}"><i style="${x.color ? `background:${esc(x.color)}` : ''}"></i><span>${esc(x.name)}</span><em>${x.text || ''}</em></button>`; };

  function draw() {
    const s = store.get(), c = filterChoices(s);
    const part = (title, html, none) => `<div class="menu-label">${title}</div>${html || `<p class="muted small">${none}</p>`}`;
    menu.innerHTML = `<div class="fm-title">Show only… <span class="muted">in the list, the view and the timeline</span></div>
      ${part('Faction', c.factions.map((f) => row('faction', f)).join('') + (c.factions.length && c.none ? row('faction', { id: null, name: 'In no faction', text: c.none }) : ''), 'No factions yet: Objects, then the Factions tab.')}
      ${c.places.length ? part('Place <span>(there, or on the way there)</span>', c.places.map((p) => row('place', p)).join('')) : ''}
      ${c.tags.length ? part('Tag', c.tags.map((t) => row('tag', t)).join('')) : ''}
      ${s.filter ? '<hr><button data-clear>Show everything again</button>' : ''}`;
  }
  function open(on) {
    if (on) { app.closeMenus?.(); draw(); }
    menu.hidden = !on;
    btn.setAttribute('aria-expanded', String(on));
    if (on) menu.style.maxHeight = `${Math.max(160, window.innerHeight - menu.getBoundingClientRect().top - 12)}px`;
  }
  btn.addEventListener('click', (ev) => { ev.stopPropagation(); open(menu.hidden); });
  document.addEventListener('click', (ev) => { if (!menu.hidden && !menu.contains(ev.target) && !btn.contains(ev.target)) open(false); });
  const closeMenus = app.closeMenus;
  app.closeMenus = () => { const mine = !menu.hidden; if (mine) open(false); return !!closeMenus?.() || mine; };

  const clear = () => store.set({ filter: null });
  menu.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    open(false);
    if (b.hasAttribute('data-clear')) { clear(); return; }
    store.set({ filter: { kind: b.dataset.kind, id: b.dataset.id || null } });
  });
  pill.addEventListener('click', clear);

  function renderPill() {
    const f = filterOf(store.get());
    pill.hidden = !f;
    if (!f) return;
    pill.style.setProperty('--c', f.color ?? '#5aa9ff');
    const html = `<span><i>Only </i>${esc(f.label)}</span> ✕`; // (a narrow window leaves the "Only" out: styles-factions.css)
    if (pill.innerHTML !== html) pill.innerHTML = html;
    pill.title = `The list, the view and the timeline show only ${f.label}${f.kind === 'place' ? ' and what is on the way there' : ''}. Click to show everything again.`;
    pill.setAttribute('aria-label', `Only ${f.label}: show everything again`);
  }
  store.subscribe((s, changed) => {
    if (changed.includes('filter') && s.filter) {
      // what is not let through is let go of, so that nothing is selected that cannot be seen
      const f = filterOf(s), g = groupsNow(s), stays = selectedIds(s).filter((id) => !s.ctx.byId.has(id) || f.object(id) || f.object(g.carrierOf(id)));
      if (stays.length !== selectedIds(s).length) store.set({ selection: stays[0] ?? null, multiSelection: stays.slice(1) });
    }
    if (changed.includes('filter') || changed.includes('factions') || changed.includes('objects')) renderPill();
  });
  renderPill();
  return { open: () => open(true), clear };
}
