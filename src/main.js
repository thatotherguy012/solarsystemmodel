// Bootstrap: build the catalog, restore (or create) the scenario, start the 3D view and the UI.
import './styles.css';
import { buildCatalog } from './data/catalog.js';
import { initEphemeris, hasBody } from './sim/ephemeris.js';
import { store, history, selectAndFocus, deselect, toggleMultiSelect, enterBeThere, exitBeThere, setBeThereOptions } from './sim/store.js';
import { nameOf, problemOf, positionOf, legData, legArrival } from './sim/custom.js';
import { loadStored, applyScenario, exampleScenario, startAutosave, saveNow } from './sim/scenario.js';
import { createRenderer, openingDistance } from './scene/renderer.js';
import { initTopbar } from './ui/topbar.js';
import { initSidebar } from './ui/sidebar.js';
import { initInspector } from './ui/inspector.js';
import { initTimebar } from './ui/timebar.js';
import { initTimeline } from './ui/timeline.js';
import { initPanels } from './ui/panels.js';
import { initCommandBar } from './ui/commandBar.js';
import { onTrajectoryUpdate } from './sim/trajectory.js';
import { toast } from './ui/toast.js';
import { openObjectEditor } from './ui/modals/objectEditor.js';
import { openPlanner } from './ui/modals/planner.js';
import { openEvents } from './ui/modals/events.js';
import { openImport, doExport, newScenario, loadExample } from './ui/modals/importExport.js';
import { openHelp } from './ui/modals/help.js';
import { openSetCourse } from './ui/modals/setCourse.js';
import { fmtAu, fmtKm } from './ui/format.js';
import { AU_KM } from './astro/constants.js';
import { initStoryTools } from './ui/storyTools.js';
import { takeMigrationReport } from './sim/migrate.js';
import { showMoonNotice, showUnseenUpgrade } from './ui/modals/moonNotice.js';
import { getBodyFrame, getPosition, getBody } from './sim/ephemeris.js';
import { lonLatToDirection, directionToLonLat } from './astro/rotation.js';
import { EDITION } from './edition.js';
import { parseDateToJd } from './astro/time.js';
import { initBeTherePanel, viewProblemText } from './ui/beThere.js';
import { initGlobePicker } from './ui/globePicker.js';
import { initStoryFileUi } from './ui/storyFileUi.js';
import { initHistoryUi } from './ui/historyUi.js';
import { initSetAsideNotice } from './ui/setAside.js';
import { initFactionPanel } from './ui/factionPanel.js';
import { initFilterMenu } from './ui/filterMenu.js';
import { initGroupNotices } from './ui/groupNotices.js';
import { initPilePop } from './ui/pilePop.js';
import { readPileId } from './scene/customObjects.js';

initEphemeris(buildCatalog());

// What the browser's storage holds: nothing (first run), a scenario, or a text that cannot be read. In the last case
// the example is shown but NOT saved over that text: saving is held until the user has been told (storyFileUi.js).
const stored = loadStored();
let firstRun = false;
if (stored.status !== 'loaded') {
  applyScenario(exampleScenario(), 'replace');
  firstRun = stored.status === 'none';
}
// Guard against stale references in a restored view.
{
  const s = store.get();
  const valid = (id) => id && (hasBody(id) || s.ctx.byId.has(id));
  if (!valid(s.focus)) store.set({ focus: 'sun' });
  if (s.selection && !valid(s.selection)) store.set({ selection: null });
}
startAutosave();
if (firstRun) saveNow();

/** Application facade shared by UI modules. */
const app = {
  toast,
  view: null,
  sidebar: null,
  commands: null,
  /**
   * Click on an object anywhere: picks a command target while targeting, completes a pending measurement,
   * shift-click adds a custom object to the multi-selection, otherwise select + focus.
   */
  pick(id, ev = null) {
    const s = store.get();
    // A folded line in the view ("Navy ×32" at Earth) stands for many: a click opens the list of them. Where one place is
    // wanted (a destination, something to measure to, something to look at) it means the world it stands at.
    const pile = readPileId(id);
    if (pile) {
      if (!(s.globePick || s.beThere || s.command || s.measureArmed)) { app.piles?.open(id, ev); return; }
      id = pile.at;
    }
    // While a place is being picked on a globe, clicks belong to the picker. In "View from here" a click on something
    // in the sky turns the view to it: the selection and the followed object stay as they are, to be put back on leaving.
    if (s.globePick) return;
    if (s.beThere) { app.view.beThere?.lookAtBody?.(id); return; }
    if (s.command && app.commands?.onPick(id)) return;
    if (s.measureArmed) {
      const a = s.measure?.a ?? s.selection;
      if (!a || a === id) { toast('Pick a different object to measure to.'); return; }
      // an object that is set aside has no place to measure to
      if (problemOf(id, s.ctx)) { toast(`${nameOf(id, s.ctx)} is set aside and has no place to measure to. Pick another object.`, 'error', 6000); return; }
      store.set({ measure: { a, b: id }, measureArmed: false });
      toast(`Measuring ${nameOf(a, s.ctx)} ↔ ${nameOf(id, s.ctx)}`, 'success');
      return;
    }
    if (ev?.shiftKey && s.ctx.byId.has(id)) { toggleMultiSelect(id); return; }
    selectAndFocus(id);
  },
  /** Click on empty space: a point target while targeting, otherwise clear the selection. */
  emptyClick(ev) {
    if (store.get().globePick || store.get().beThere) return;
    if (store.get().command && app.commands?.onEmptyClick(ev)) return;
    if (store.get().measureArmed) return;
    if (!ev.shiftKey) deselect();
  },
  deselect,
  armMeasure() {
    const s = store.get();
    if (!s.selection) { toast('Select an object first.'); return; }
    if (problemOf(s.selection, s.ctx)) { toast(`${nameOf(s.selection, s.ctx)} is set aside and has no place to measure from.`, 'error', 6000); return; }
    store.set({ measure: { a: s.selection, b: null }, measureArmed: true });
  },
  openEditor: (id, prefill) => openObjectEditor(app, id, prefill),
  openPlanner: (init) => openPlanner(app, init),
  openEvents: (opts) => openEvents(app, opts),
  openImport: () => openImport(app),
  openHelp: () => openHelp(app),
  openSetCourse: (id) => openSetCourse(app, id),
  exportScenario: () => doExport(app),
  newScenario: () => newScenario(app),
  loadExample: () => loadExample(app),
  afterScenarioLoad() {
    const s = store.get();
    app.view.moveCamera({ id: s.focus, distance: openingDistance(s), recentre: true });
  },
};

app.view = createRenderer(document.getElementById('canvas-host'), {
  onPick: (id, ev) => app.pick(id, ev),
  onEmptyClick: (ev) => app.emptyClick(ev),
  onHover: (id, ev) => app.commands?.onHover(readPileId(id)?.at ?? id, ev) ?? false,
  // how much of the picture the inspector covers at the right edge (px): the words at the pointer keep clear of it
  coveredRight: () => { const r = document.getElementById('inspector').getBoundingClientRect(); return r.width > 60 ? window.innerWidth - r.left : 0; },
  // "View from here" could not stand at the place after all (the view has already gone back): say why
  onBeThereFailed: (st) => toast(viewProblemText(st), 'error', 7000),
});
// N-body trajectories arrive in the background: drop memoized custom-object positions (they were evaluated on the
// two-body arc) and redraw affected route paths. Registered before the UI so it runs before the inspector refresh.
onTrajectoryUpdate(() => {
  store.get().ctx.posCache.clear();
  app.view.refreshPaths();
});
app.panels = initPanels(app);
app.sidebar = initSidebar(app);
initTopbar(app);
// Factions: the tab beside the object list; the filter "Show only …" in the top row
app.factions = initFactionPanel(app);
app.filter = initFilterMenu(app);
app.piles = initPilePop(app);
// Undo and redo: Ctrl+Z, Ctrl+Y, the pair of buttons in the top bar, and the Undo on the line after a change
app.history = initHistoryUi(app);
app.commands = initCommandBar(app);
initInspector(app);
initTimebar(app);
app.timeline = initTimeline(app);
// Story tools (auto milestones, situation report, light-lag view): see src/ui/storyTools.js
initStoryTools(app);
// "View from here" (brief stage 2): the banner of the globe picker, and the writer's panel with the keys of the mode
initGlobePicker(app);
app.beTherePanel = initBeTherePanel(app);
// The story file (a real file of the user's, written after every save), the dated copies, and every failure to save
app.storyFile = initStoryFileUi(app, stored);
// Factions and older copies of the tool: a copy before they are first saved, and word of what was put back
initGroupNotices(app);

// ---- overlays: camera info + measurement banner
const camInfo = document.getElementById('camera-info');
let lastInfo = '', lastInfoT = 0;
app.view.onFrame(({ distance, panned }) => {
  const now = performance.now();
  if (now - lastInfoT < 200) return;
  lastInfoT = now;
  const d = distance < 0.01 ? fmtKm(distance * AU_KM) : fmtAu(distance);
  const txt = `camera ${d}${panned ? ' · panned (C re-centres)' : ''}`;
  if (txt !== lastInfo) { camInfo.textContent = txt; lastInfo = txt; }
});

const banner = document.getElementById('measure-banner');
function renderBanner() {
  const s = store.get();
  if (s.measureArmed) {
    banner.hidden = false;
    banner.innerHTML = `<span>Measuring from <b></b> — click the second object (Esc to cancel)</span><button class="icon-btn small" data-a="x" title="Cancel measuring" aria-label="Cancel">✕</button>`;
    banner.querySelector('b').textContent = nameOf(s.measure?.a, s.ctx);
  } else if (s.measure?.a && s.measure?.b) {
    banner.hidden = false;
    banner.innerHTML = `<span>Measure: <b data-f="a"></b> ↔ <b data-f="b"></b></span><button class="icon-btn small" data-a="x" title="Clear measurement" aria-label="Clear measurement">✕</button>`;
    banner.querySelector('[data-f=a]').textContent = nameOf(s.measure.a, s.ctx);
    banner.querySelector('[data-f=b]').textContent = nameOf(s.measure.b, s.ctx);
  } else banner.hidden = true;
}
banner.addEventListener('click', (ev) => { if (ev.target.closest('[data-a=x]')) store.set({ measure: null, measureArmed: false }); });
store.subscribe((_s, changed) => { if (changed.includes('measure') || changed.includes('measureArmed') || changed.includes('objects')) renderBanner(); });
renderBanner();

// Handle for debugging (development builds) and for the automated tests (any build opened with ?test=1).
const urlParams = new URLSearchParams(location.search);
if (import.meta.env.DEV || urlParams.has('test')) {
  window.__ssm = {
    store, app, history, applyScenario, exampleScenario, edition: EDITION,
    // (positionOf, legData, legArrival: for the tests that measure where a ship is before and after a change)
    api: { getBodyFrame, getPosition, getBody, lonLatToDirection, directionToLonLat, positionOf, legData, legArrival },
    // the message after an upgrade, as any part of the tool that opens an older story may call it
    showUpgradeMessage: (report) => showMoonNotice(app, report),
    // "View from here": start it from an exact place, leave it, set its options (the tests stand on chosen spots)
    beThere: { enter: enterBeThere, exit: exitBeThere, setOptions: setBeThereOptions },
  };
  // View presets for checks in browsers that cannot be scripted (a headless screenshot of the installed Firefox):
  //   ?test=1&look=scenic&quality=high&date=2026-12-22T12:00&focus=mars&km=14000&lon=226&lat=18
  // look, quality: as in the app; date: UTC; focus: a body id; km: camera distance from its centre; lon, lat: the
  // surface point (east longitude, degrees) the camera looks straight down on.
  if (urlParams.has('look')) store.set({ look: urlParams.get('look') === 'scenic' ? 'scenic' : 'chart' });
  if (urlParams.has('quality')) store.set({ quality: urlParams.get('quality') });
  if (urlParams.has('date')) { const jd = parseDateToJd(urlParams.get('date')); if (Number.isFinite(jd)) store.set({ jd, playing: false }); }
  const focus = urlParams.get('focus');
  if (focus && getBody(focus)) {
    store.set({ focus, selection: null });
    let dir = null;
    if (urlParams.has('lon')) {
      const d = lonLatToDirection(getBodyFrame(focus, store.get().jd), Number(urlParams.get('lon')) || 0, Number(urlParams.get('lat')) || 0);
      dir = app.view.camera.position.clone().set(d[0], d[1], d[2]);
    }
    const km = Number(urlParams.get('km'));
    app.view.moveCamera({ id: focus, distance: km > 0 ? km / AU_KM : null, dir, animate: false, recentre: true });
  }
}

// A scenario saved with older positions has just been brought up to date: say what changed. The message comes back on
// every visit, and in every tab, until it has been closed.
const upgraded = takeMigrationReport();
if (upgraded) showMoonNotice(app, upgraded); else showUnseenUpgrade(app);

// Objects whose place cannot be worked out (they refer to something that is gone, or go round in a circle) are set
// aside, not lost: say which, and why, now and whenever another one becomes so.
app.setAside = initSetAsideNotice(app);

if (firstRun) toast('Loaded the example scenario. Click any object to inspect it; the question mark at the top right is Help.', 'info', 6000);
