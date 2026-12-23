// Undo and redo on screen: Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z, one quiet pair of buttons in the top bar, and the "Undo"
// button on the line that follows a change. The history itself is in src/sim/history.js (one history for everything).
import '../styles-undo.css';
import { store, history } from '../sim/store.js';
import { undoBlockedByModal } from './modal.js';

const UNDO_ICON = '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M6.2 3.2 2.6 6.6l3.6 3.4M2.9 6.6h6.3a3.6 3.6 0 0 1 0 7.2H6.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const REDO_ICON = '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M9.8 3.2l3.6 3.4-3.6 3.4M13.1 6.6H6.8a3.6 3.6 0 0 0 0 7.2h2.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/**
 * @param {Object} app application facade (see main.js)
 * @returns {{undo:()=>boolean, redo:()=>boolean}}
 */
export function initHistoryUi(app) {
  // ---- the pair of buttons, before "+ Add" in the top bar
  const pair = document.createElement('span');
  pair.className = 'undo-pair';
  pair.setAttribute('role', 'group');
  pair.setAttribute('aria-label', 'Undo and redo');
  pair.innerHTML = `<button id="btn-undo" class="icon-btn" disabled>${UNDO_ICON}</button><button id="btn-redo" class="icon-btn" disabled>${REDO_ICON}</button>`;
  const addBtn = document.getElementById('btn-add');
  addBtn?.parentElement.insertBefore(pair, addBtn);
  const undoBtn = pair.querySelector('#btn-undo'), redoBtn = pair.querySelector('#btn-redo');

  // Replacing the whole story (a new one, the example, an import, a story file, an earlier copy) is not a step: the
  // story before is kept among the earlier copies instead. Until the next change, Undo says where it is.
  const EARLIER = 'The story from before is among the earlier copies: Scenario ▾, Go back to an earlier copy…';
  let clearsSeen = history.clearCount();
  let justReplaced = false;

  /** Why undoing is not possible just now, or null. */
  function blocked() {
    const s = store.get();
    if (s.beThere) return 'Leave “View from here” first; then undo.';
    if (s.globePick) return 'Finish choosing the place first; then undo.';
    return null;
  }

  function render() {
    const s = store.get();
    const off = !!s.beThere || !!s.globePick;
    const u = history.undoLabel(), r = history.redoLabel();
    undoBtn.disabled = off || !u;
    redoBtn.disabled = off || !r;
    undoBtn.title = u ? `Undo: ${u} (Ctrl+Z)` : justReplaced ? `Nothing to undo: the story was replaced. ${EARLIER}` : 'Nothing to undo (Ctrl+Z)';
    redoBtn.title = r ? `Redo: ${r} (Ctrl+Y)` : 'Nothing to redo (Ctrl+Y)';
    undoBtn.setAttribute('aria-label', undoBtn.title);
    redoBtn.setAttribute('aria-label', redoBtn.title);
  }

  function undo() {
    const why = blocked();
    if (why) { app.toast(why); return false; }
    const label = history.undo();
    if (label == null) {
      if (justReplaced) app.toast(`Undo does not reach back before the story was replaced. ${EARLIER}`, 'info', 9000);
      else app.toast('Nothing to undo. Changes can be undone until the page is closed or the story is replaced.', 'info', 5000);
      return false;
    }
    app.toast(`Undone: ${label}`, 'info', 3200);
    return true;
  }
  function redo() {
    const why = blocked();
    if (why) { app.toast(why); return false; }
    const label = history.redo();
    if (label == null) { app.toast('Nothing to redo.'); return false; }
    app.toast(`Redone: ${label}`, 'info', 3200);
    return true;
  }
  undoBtn.addEventListener('click', undo);
  redoBtn.addEventListener('click', redo);

  // ---- keys. In a text field the browser's own undo of the typing is left alone; while a dialog is open its fields
  // and buttons have the keyboard.
  document.addEventListener('keydown', (ev) => {
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return;
    const k = ev.key.toLowerCase();
    const isUndo = k === 'z' && !ev.shiftKey, isRedo = k === 'y' || (k === 'z' && ev.shiftKey);
    if (!isUndo && !isRedo) return;
    const t = ev.target;
    const typing = t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    if (typing || undoBlockedByModal()) return;
    ev.preventDefault();
    if (isUndo) undo(); else redo();
  });

  /**
   * The line after a change, with an Undo button for exactly that change: "Deleted Gateway Station · Undo".
   * @param {string} message
   * @param {number|null} stepId what the action returned (src/sim/store.js); null: nothing changed, so no button
   * @param {{kind?:string, ms?:number, title?:string, undone?:string, selective?:()=>boolean}} [o] undone: what to say
   *   afterwards; selective: when other changes have been made since, put just this one back (returns true when done)
   */
  app.undoToast = (message, stepId, o = {}) => {
    if (stepId == null) return app.toast(message, o.kind ?? 'success');
    // the line goes as soon as its change is no longer there to undo (Ctrl+Z was pressed meanwhile)
    const stop = history.subscribe(() => { if (!history.has(stepId)) { stop(); line.close(); } });
    setTimeout(stop, (o.ms ?? 9000) + 4000);
    const line = app.toast(message, o.kind ?? 'success', o.ms ?? 9000, {
      label: 'Undo',
      title: o.title ?? 'Take this change back (Ctrl+Z)',
      onClick: () => {
        const why = blocked();
        if (why) { app.toast(why); return; }
        if (history.isLatest(stepId)) { history.undo(); app.toast(o.undone ?? `Undone: ${message[0].toLowerCase()}${message.slice(1)}`, 'info'); return; }
        if (!history.has(stepId)) { app.toast('That was undone already.'); return; }
        if (o.selective?.()) { app.toast(o.undone ?? 'Undone', 'info'); return; }
        app.toast('Other changes were made after this one. Press Ctrl+Z to step back through them.', 'info', 6000);
      },
    });
    return line;
  };

  history.subscribe(() => {
    if (history.clearCount() !== clearsSeen) { clearsSeen = history.clearCount(); justReplaced = true; }
    else if (history.canUndo() || history.canRedo()) justReplaced = false;
    render();
  });
  store.subscribe((_s, changed) => { if (changed.includes('beThere') || changed.includes('globePick')) render(); });
  render();
  return { undo, redo };
}
