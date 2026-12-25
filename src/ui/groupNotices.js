// What is said about factions, fleets with ships and older copies of the tool:
//   - An older copy of the tool does not know factions, and drops them when it saves (src/sim/factions.js). So before
//     the first save of a scenario that holds any of this, the scenario as it was is kept among the earlier copies, and a
//     line says so and where. Once for each scenario, when its saved text has none of it yet (not again after an undo), and in the
//     words that are true of it: ships in fleets come through an older version, factions do not.
//   - When a scenario has lost its factions in an older copy and they have been put back on opening, a line says that.
import { store, history } from '../sim/store.js';
import { storedText } from '../sim/scenario.js';
import { usesGroups, usesFactions, takeRecovered } from '../sim/factions.js';
import { keepBefore } from '../sim/storyFile.js';

const WHERE = 'the scenario’s name at the top, Go back to an earlier copy…';

/** @param {Object} app */
export function initGroupNotices(app) {
  // 0: nothing of this; 1: ships in fleets, or fleets attached; 2: factions, or events with a place
  const uses = (sc) => (usesFactions(sc) ? 2 : usesGroups(sc) ? 1 : 0), used = () => uses(store.get());
  let had = used(), told = 0, story = history.clearCount();
  store.subscribe((_s, changed) => {
    if (!(changed.includes('objects') || changed.includes('factions') || changed.includes('events'))) return;
    if (story !== history.clearCount()) { story = history.clearCount(); told = 0; }
    const now = used(), more = now > had && now > told;
    had = now;
    if (!more) return;
    // (the browser still holds the text as it was: saving follows a moment later)
    const text = storedText(), loads = history.clearCount();
    let before = null;
    try { before = JSON.parse(text); } catch { return; }
    if (!before || !Array.isArray(before.objects) || uses(before) >= now) return;
    // (another scenario put in this one's place is no change of this one: that is known once it is all there)
    queueMicrotask(() => { if (history.clearCount() === loads) { told = now; story = loads; keep(text, now === 2); } });
  });
  function keep(text, factions) {
    keepBefore(text, factions ? 'Before factions were first used in it' : 'Before ships were first put in fleets in it').catch(() => false).then((kept) => {
      app.toast(kept ? `The scenario as it was before is kept as a copy (${WHERE}). ${factions ? 'From now on, open it only with this version of the tool: an older one shows everything in its place, but drops the factions when it saves.' : 'An older version of the tool shows the ships docked at their fleet, and keeps them there.'}`
        : `No copy of the scenario as it was before could be kept in this browser. ${factions ? 'An older version of the tool drops factions when it saves: use this version only, and keep' : 'Keep'} a file of your own (the scenario’s name at the top, Download a copy).`, kept ? 'info' : 'error', 14000);
    });
  }

  const back = takeRecovered();
  if (back) {
    const n = (x, w) => `${x} ${w}${x === 1 ? '' : 's'}`;
    app.toast(`This scenario was last saved by an older version of the tool, which does not know factions. They have been put back: ${n(back.factions, 'faction')}, ${n(back.objects, 'object')}${back.events ? `, ${n(back.events, 'event')}` : ''}.${back.without ? ` ${n(back.without, 'object')} ${back.without === 1 ? 'is' : 'are'} in no faction.` : ''}`, 'info', 14000);
  }
}
