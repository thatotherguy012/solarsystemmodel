// The two sheets that lie over the picture: the object list (left) and the inspector (right). The 3D view fills the
// window and keeps its size whatever is open, so nothing in it jumps when a sheet comes or goes.
//   - The object list opens and closes with "Objects" in the top row (or O); the magnifying glass opens it with the
//     search box ready.
//   - The inspector is there only while something is selected. It can be put away to a small tab at the right edge
//     (the arrow on it, or I), and stays put away until it is asked for again.
// Whether they are open is kept in the store (saved with the scenario's view). The height of the clock and timeline
// at the bottom is handed to the styles as --clock, so that the sheets, the command bar and the short messages end
// above it, however many lanes it shows.
//
// keepClear(el): something that stands over the picture (the bar with the ship's commands, the banners) is centred in the
// window as long as it fits there between the open sheets; else it moves over just as far as it must, closes up, and
// takes a second line if need be. It is never under a sheet.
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

  // ---- what stands over the picture, between the sheets
  const inspector = $('inspector');
  /** the free stretch between the sheets that are open: { left, right }, px */
  function freeSpan() {
    const s = store.get(), W = window.innerWidth;
    if (s.globePick || s.beThere) return { left: 12, right: W - 12 }; // (the sheets are out of sight then)
    const l = sidebar.getBoundingClientRect(), r = inspector.getBoundingClientRect();
    return { left: l.width ? l.right + 8 : 12, right: r.width ? r.left - 8 : W - 12 };
  }
  const clear = new Set();
  function arrange() {
    const { left, right } = freeSpan(), room = right - left;
    for (const el of clear) {
      el.classList.remove('tight', 'tighter');
      el.style.maxWidth = '';
      el.style.left = '0px';
      if (el.offsetWidth > room) el.classList.add('tight');
      if (el.offsetWidth > room) el.classList.add('tighter');
      el.style.maxWidth = `${room}px`;
      const w = el.offsetWidth;
      if (!w) continue; // (not shown)
      el.style.left = `${Math.round(Math.min(Math.max((window.innerWidth - w) / 2, left), right - w))}px`;
      if (el.id === 'command-bar') root.style.setProperty('--cmd', `${el.offsetHeight}px`); // (the short messages stand above it)
    }
  }
  // Done just before the next picture is drawn, once: after every change that opens, closes or widens a sheet, and when a
  // bar has become wider or narrower. (Not inside the ResizeObserver: a change of size made there is reported as an error.)
  let due = 0;
  const arrangeSoon = () => { due ||= requestAnimationFrame(() => { due = 0; arrange(); }); };
  const watch = new ResizeObserver(arrangeSoon);
  window.addEventListener('resize', arrangeSoon);
  const MOVES = ['sidebarCollapsed', 'inspectorCollapsed', 'selection', 'multiSelection', 'detail', 'command', 'measure', 'globePick', 'beThere', 'objects'];
  store.subscribe((_s, changed) => { if (changed.some((k) => MOVES.includes(k))) arrangeSoon(); });
  function keepClear(el) { clear.add(el); watch.observe(el); arrange(); }
  for (const id of ['measure-banner', 'globe-pick-banner']) keepClear($(id));
  new ResizeObserver(fit).observe(bottom);
  fit();

  return { toggle, find, keepClear, freeSpan };
}
