// The two sheets that lie over the picture: the object list (left) and the inspector (right). The 3D view fills the
// window and keeps its size whatever is open, so nothing in it jumps when a sheet comes or goes.
//   - The object list opens and closes with "Objects" in the top row (or O); the magnifying glass opens it with the
//     search box ready.
//   - The inspector is there only while something is selected. It can be put away to a small tab at the right edge
//     (the arrow on it, or I), and stays put away until it is asked for again.
// Whether they are open is kept in the store (saved with the scenario's view). The height of the clock and timeline
// at the bottom is handed to the styles as --clock, so that the sheets, the command bar and the short messages end
// above it, however many lanes it shows.
import { store } from '../sim/store.js';
import { modalOpen } from './modal.js';

/** @param {Object} app */
export function initPanels(app) {
  const $ = (id) => document.getElementById(id);
  const appEl = $('app');
  const listBtn = $('expand-left'), closeList = $('collapse-left'), sidebar = $('sidebar');
  const putAway = $('collapse-right'), bringBack = $('expand-right'), inspBody = $('inspector-body');

  function apply() {
    const s = store.get();
    const listOpen = !s.sidebarCollapsed, away = !!s.inspectorCollapsed;
    appEl.classList.toggle('left-collapsed', !listOpen);
    appEl.classList.toggle('right-collapsed', away);
    appEl.classList.toggle('has-sel', !!s.selection);
    listBtn.setAttribute('aria-expanded', String(listOpen));
    sidebar.toggleAttribute('inert', !listOpen);
    bringBack.hidden = !away;
    putAway.setAttribute('aria-expanded', String(!away));
    inspBody.toggleAttribute('inert', away);
  }

  /** Open or close one of the two ('sidebarCollapsed' or 'inspectorCollapsed'; value true = closed). */
  const toggle = (key, value) => {
    const closed = value ?? !store.get()[key];
    const had = document.activeElement;
    store.set({ [key]: closed });
    // the keyboard stays on a control that is still in sight
    if (key === 'sidebarCollapsed') { if (closed && had && sidebar.contains(had)) listBtn.focus(); }
    else if (had === putAway || had === bringBack) (closed ? bringBack : putAway).focus();
  };

  listBtn.addEventListener('click', () => toggle('sidebarCollapsed'));
  closeList.addEventListener('click', () => toggle('sidebarCollapsed', true));
  putAway.addEventListener('click', () => toggle('inspectorCollapsed', true));
  bringBack.addEventListener('click', () => toggle('inspectorCollapsed', false));

  /** Open the list with the search box ready to type in. */
  function find() {
    if (store.get().sidebarCollapsed) store.set({ sidebarCollapsed: false });
    const box = $('search');
    box.focus();
    box.select();
  }
  $('btn-find').addEventListener('click', find);

  document.addEventListener('keydown', (ev) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const t = ev.target;
    const typing = t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    if (typing || modalOpen()) return;
    if (ev.key === 'i' || ev.key === 'I') { ev.preventDefault(); if (store.get().selection) toggle('inspectorCollapsed'); }
    else if (ev.key === 'o' || ev.key === 'O') { ev.preventDefault(); toggle('sidebarCollapsed'); }
  });

  store.subscribe((_s, changed) => {
    if (changed.includes('sidebarCollapsed') || changed.includes('inspectorCollapsed') || changed.includes('selection')) apply();
  });
  apply();

  const bottom = $('bottombar');
  const root = document.documentElement;
  const fit = () => {
    const h = Math.ceil(bottom.getBoundingClientRect().height) + 12;
    root.style.setProperty('--clock', `${h}px`);
    root.classList.toggle('tall-clock', h > 0.3 * window.innerHeight);
  };
  window.addEventListener('resize', fit);
  new ResizeObserver(fit).observe(bottom);
  fit();

  return { toggle, find };
}
