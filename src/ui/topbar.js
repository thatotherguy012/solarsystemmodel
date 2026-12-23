// Top bar (scenario name, search, + Add, Scenario ▾, Tools ▾, Simple / Full switch, Help) and the view toolbar over
// the canvas (visibility chips, marker size, View menu with the rarely used layers, "Following: X" pill, first-run tip).
import { store, setDetail, setLook, setToggle, effectiveToggles, setQuality, setSunlight, setVenusRadar } from '../sim/store.js';
import { readBackup, readFirstBackup, downloadBackup, lastUpgrade } from '../sim/migrate.js';
import { showLastUpgrade } from './modals/moonNotice.js';
import { EDITION } from '../edition.js';
import { nameOf } from '../sim/custom.js';

const CHIPS = [
  ['orbits', 'Orbits', 'orbit lines'], ['labels', 'Labels', 'names'], ['moons', 'Moons', 'moons'],
  ['asteroids', 'Asteroids', 'named asteroids, near-Earth objects, Trojans and centaurs'], ['comets', 'Comets', 'comets'],
  ['custom', 'Custom', 'your ships, stations and bases'], ['belt', 'Belt', 'the asteroid-belt cloud (every asteroid larger than ~10 km)'],
];
const TIP_KEY = 'ssm.ui.tipDismissed';
const LINES_NOTE_KEY = 'ssm.ui.scenicLinesNote';

/**
 * @param {Object} app application facade (see main.js)
 */
export function initTopbar(app) {
  const $ = (id) => document.getElementById(id);

  // ---- scenario name (click to edit)
  const nameBtn = $('scenario-name');
  const renderName = () => { nameBtn.textContent = store.get().scenarioName || 'Untitled scenario'; };
  renderName();
  nameBtn.addEventListener('click', () => {
    const input = document.createElement('input');
    input.className = 'scenario-name-input';
    input.value = store.get().scenarioName;
    input.maxLength = 80;
    nameBtn.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (commit) => {
      if (done) return;
      done = true;
      const v = input.value.trim();
      if (commit && v) store.set({ scenarioName: v });
      input.replaceWith(nameBtn);
      renderName();
    };
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') finish(true);
      else if (ev.key === 'Escape') { ev.stopPropagation(); finish(false); }
    });
    input.addEventListener('blur', () => finish(true));
  });

  // ---- search
  const search = $('search');
  search.addEventListener('input', () => store.set({ search: search.value }));
  search.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      const id = app.sidebar.firstMatch();
      if (id) app.pick(id);
    } else if (ev.key === 'Escape') {
      search.value = '';
      store.set({ search: '' });
      search.blur();
    }
  });

  // ---- visibility chips
  const chips = $('toggle-chips');
  for (const [key, label, what] of CHIPS) {
    const b = document.createElement('button');
    b.className = 'chip';
    b.dataset.key = key;
    b.textContent = label;
    b.title = `Show or hide ${what}`;
    b.addEventListener('click', () => {
      setToggle(key, !effectiveToggles()[key]);
    });
    chips.appendChild(b);
  }

  // ---- marker size
  const slider = $('marker-size'), sliderVal = $('marker-size-val');
  const renderSlider = () => {
    const v = store.get().markerPx;
    slider.value = String(v);
    sliderVal.textContent = v === 0 ? 'true' : `${v}px`;
  };
  renderSlider();
  slider.addEventListener('input', () => store.set({ markerPx: Number(slider.value) }));

  // ---- drop-down menus (View, Scenario, Tools)
  const menus = [['view-menu-btn', 'view-menu'], ['scenario-menu-btn', 'scenario-menu'], ['tools-menu-btn', 'tools-menu']]
    .map(([b, m]) => ({ btn: $(b), menu: $(m) }));
  const closeMenus = () => {
    let any = false;
    for (const { btn, menu } of menus) {
      if (!menu.hidden) any = true;
      menu.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
    }
    return any;
  };
  // A menu never runs off the bottom of what holds it (the 3D view clips its own): it is as tall as the room there
  // is, and scrolls inside that. (On a 730-pixel-high window the View menu's last section could not be reached.)
  const fitMenu = (menu) => {
    menu.style.maxHeight = '';
    const room = (menu.closest('#viewport') ?? document.documentElement).getBoundingClientRect().bottom;
    const top = menu.getBoundingClientRect().top;
    menu.style.maxHeight = `${Math.max(140, Math.floor(Math.min(room, window.innerHeight) - top - 8))}px`;
    // nor off its right edge (with the look switch added to the toolbar, the View menu ran under the inspector)
    menu.style.transform = '';
    const edge = Math.min((menu.closest('#viewport') ?? document.documentElement).getBoundingClientRect().right, window.innerWidth) - 6;
    const over = menu.getBoundingClientRect().right - edge;
    if (over > 0) menu.style.transform = `translateX(${-Math.ceil(over)}px)`;
  };
  window.addEventListener('resize', () => { for (const { menu } of menus) if (!menu.hidden) fitMenu(menu); });
  for (const { btn, menu } of menus) {
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const open = menu.hidden;
      closeMenus();
      menu.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
      // the kept copy of the pre-correction scenario is offered only where there is one
      const old = menu.querySelector('[data-act=old-copy]');
      if (open && old) old.hidden = readBackup() == null;
      const oldFirst = menu.querySelector('[data-act=old-copy-first]');
      if (open && oldFirst) oldFirst.hidden = readFirstBackup() == null;
      const last = menu.querySelector('[data-act=last-upgrade]');
      if (open && last) last.hidden = lastUpgrade() == null;
      if (open) fitMenu(menu);
    });
  }
  document.addEventListener('click', (ev) => {
    if (!menus.some(({ menu, btn }) => menu.contains(ev.target) || btn.contains(ev.target))) closeMenus();
  });
  app.closeMenus = closeMenus;

  $('view-menu').addEventListener('click', (ev) => {
    const tg = ev.target.closest('button[data-toggle]');
    if (tg) {
      setToggle(tg.dataset.toggle, !effectiveToggles()[tg.dataset.toggle]);
      return; // keep the menu open for further toggles
    }
    const q = ev.target.closest('button[data-quality]');
    if (q) { setQuality(q.dataset.quality); return; }
    if (ev.target.closest('button[data-venus-radar]')) { setVenusRadar(!store.get().venusRadar); return; }
    if (ev.target.closest('button[data-sunlight]')) {
      setSunlight(store.get().sunlight === 'true' ? 'auto' : 'true');
      return;
    }
    const b = ev.target.closest('button[data-view]');
    if (!b) return;
    app.view.setView(b.dataset.view);
    closeMenus();
  });
  $('scenario-menu').addEventListener('click', (ev) => {
    const a = ev.target.closest('button[data-act]')?.dataset.act;
    if (!a) return;
    closeMenus();
    if (a === 'old-copy' || a === 'old-copy-first') { const f = downloadBackup(a === 'old-copy-first'); if (f) app.toast(`Saved ${f}`, 'success', 5000); return; }
    if (a === 'last-upgrade') { showLastUpgrade(app); return; }
    if (a === 'file-save') app.storyFile?.saveToFile();
    else if (a === 'file-open') app.storyFile?.openFile();
    else if (a === 'copies') app.storyFile?.openCopies();
    else if (a === 'import') app.openImport();
    else if (a === 'export') app.exportScenario();
    else if (a === 'new') app.newScenario();
    else if (a === 'example') app.loadExample();
  });
  $('tools-menu').addEventListener('click', (ev) => {
    const a = ev.target.closest('button[data-act]')?.dataset.act;
    if (!a) return;
    closeMenus();
    if (a === 'planner') app.openPlanner();
    else if (a === 'windows') app.openPlanner({ tab: 'windows' });
    else if (a === 'events') app.openEvents();
    else if (a === 'report') app.openReport?.();
  });

  const renderToggles = () => {
    const t = effectiveToggles();
    for (const b of chips.children) b.setAttribute('aria-pressed', String(!!t[b.dataset.key]));
    for (const b of $('view-menu').querySelectorAll('[data-toggle]')) b.setAttribute('aria-checked', String(!!t[b.dataset.toggle]));
    const st = store.get();
    for (const b of $('view-menu').querySelectorAll('[data-quality]')) b.setAttribute('aria-checked', String(b.dataset.quality === st.quality));
    $('view-menu').querySelector('[data-sunlight]')?.setAttribute('aria-checked', String(st.sunlight === 'true'));
    $('view-menu').querySelector('[data-venus-radar]')?.setAttribute('aria-checked', String(!!st.venusRadar));
  };
  renderToggles();

  // ---- actions
  $('btn-add').addEventListener('click', () => app.openEditor(null));
  $('btn-help').addEventListener('click', () => app.openHelp());

  // ---- Simple / Full
  const sw = document.querySelector('.seg-switch');
  sw.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-detail]');
    if (b) setDetail(b.dataset.detail);
  });
  const renderDetail = () => {
    const d = store.get().detail;
    for (const b of sw.querySelectorAll('[data-detail]')) b.setAttribute('aria-pressed', String(b.dataset.detail === d));
    document.getElementById('app').dataset.detail = d;
  };
  renderDetail();

  // ---- Scenic / Chart
  const lookSw = $('look-switch');
  lookSw.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-look]');
    if (b) setLook(b.dataset.look);
  });
  const renderLook = () => {
    const look = store.get().look;
    for (const b of lookSw.querySelectorAll('[data-look]')) b.setAttribute('aria-pressed', String(b.dataset.look === look));
    document.getElementById('app').dataset.look = look;
    document.getElementById('app').dataset.edition = EDITION;
  };
  renderLook();

  // ---- "Following: X" pill
  const pill = $('follow-pill');
  const pillName = pill.querySelector('[data-f=name]');
  const sunBtn = pill.querySelector('[data-f=sun]'), reBtn = pill.querySelector('[data-f=recentre]');
  sunBtn.addEventListener('click', () => (store.get().focus === 'sun' ? app.view.recentre() : store.set({ focus: 'sun' })));
  reBtn.addEventListener('click', () => app.view.recentre());
  let lastPill = '';
  const renderPill = (panned = false) => {
    const s = store.get();
    const key = `${s.focus}|${panned}|${s.objects === lastObjs}`;
    if (key === lastPill) return;
    lastPill = key;
    lastObjs = s.objects;
    pillName.textContent = nameOf(s.focus, s.ctx);
    sunBtn.hidden = s.focus === 'sun' && !panned;
    sunBtn.textContent = s.focus === 'sun' ? 'Re-centre on the Sun' : 'Follow Sun';
    reBtn.hidden = !panned || s.focus === 'sun';
  };
  let lastObjs = null;
  renderPill();
  app.view.onFrame(({ panned }) => renderPill(panned));

  // ---- first-run tip strip
  const tipEl = $('tip-strip');
  let dismissed = false;
  try { dismissed = localStorage.getItem(TIP_KEY) === '1'; } catch { /* ignore */ }
  tipEl.hidden = dismissed;
  tipEl.querySelector('[data-f=dismiss]').addEventListener('click', () => {
    tipEl.hidden = true;
    try { localStorage.setItem(TIP_KEY, '1'); } catch { /* ignore */ }
  });

  // ---- "the lines are hidden on purpose" note. The Scenic look starts with no orbit lines or routes (the brief asks
  // for that); a sky with no lines reads as "the lines are broken" unless the screen says why and how to get them back.
  // Shown until it is dismissed or the lines have been switched on once in this browser.
  const linesEl = $('lines-strip');
  let linesNoteDone = false;
  try { linesNoteDone = localStorage.getItem(LINES_NOTE_KEY) === '1'; } catch { /* ignore */ }
  const finishLinesNote = () => {
    if (linesNoteDone) return;
    linesNoteDone = true;
    try { localStorage.setItem(LINES_NOTE_KEY, '1'); } catch { /* ignore */ }
  };
  const renderLinesNote = () => {
    const st = store.get();
    const linesOn = !!effectiveToggles(st).orbits;
    if (st.look === 'scenic' && linesOn) finishLinesNote();
    linesEl.hidden = linesNoteDone || st.look !== 'scenic' || linesOn;
    const orbitsChip = chips.querySelector('[data-key=orbits]');
    if (orbitsChip) orbitsChip.title = st.look === 'scenic' ? "Show or hide orbit lines and ships' routes" : 'Show or hide orbit lines';
  };
  linesEl.querySelector('[data-f=show]').addEventListener('click', () => setToggle('orbits', true));
  linesEl.querySelector('[data-f=dismiss]').addEventListener('click', () => { finishLinesNote(); renderLinesNote(); });
  renderLinesNote();

  store.subscribe((s, changed) => {
    if (changed.includes('scenarioName')) renderName();
    if (['toggles', 'scenicToggles', 'look'].some((k) => changed.includes(k))) renderLinesNote();
    if (['toggles', 'scenicToggles', 'look', 'quality', 'sunlight', 'venusRadar'].some((k) => changed.includes(k))) renderToggles();
    if (changed.includes('look')) renderLook();
    if (changed.includes('markerPx')) renderSlider();
    if (changed.includes('detail')) renderDetail();
    if (changed.includes('focus') || changed.includes('objects')) { lastPill = ''; renderPill(); }
    if (changed.includes('search') && search.value !== s.search) search.value = s.search;
  });
}
