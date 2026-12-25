// Undo and redo on screen: Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z, one quiet pair of buttons in the top bar, and the "Undo"
// button on the line that follows a change. The history itself is in src/sim/history.js (one history for everything).
import '../styles-undo.css';
import { store, history } from '../sim/store.js';
import { undoBlockedByModal } from './modal.js';
import { statusOf } from './status.js';
import { formatJd } from '../astro/time.js';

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
  const EARLIER = "The story from before is among the earlier copies: click the scenario's name at the top, then Go back to an earlier copy…";
  let clearsSeen = history.clearCount();
  let justReplaced = false;

  /** Why undoing is not possible just now, or null. */
  function blocked() {
    const s = store.get();
    if (s.beThere) return 'Leave “View from here” first; then undo.';
    // (also while a place is being chosen on the map for a form that is waiting: the form holds the object as it
    // read it, and an undo behind it changed or removed that object unseen)
    if (s.globePick || s.command?.mode === 'place') return 'Finish choosing the place first (Esc cancels); then undo.';
    return null;
  }

  /**
   * Where the one thing a step changed is, in a few words, to go with "Undone: …": the date of an event ("dated
   * 2187-06-01 12:00 UTC"), or where an object is ("in orbit around Mars"). A function to call once the step has
   * been taken (an object that the step brings back is only there afterwards); '' when the step changed several
   * things, or none of these. (The line said what was undone but not where: an event outside the part of the
   * timeline on screen, a ship off the picture.)
   */
  function whereOf(step) {
    if (!step) return () => '';
    const diff = (a, b) => {
      const A = new Map(a.map((x) => [x.id, x])), B = new Map(b.map((x) => [x.id, x]));
      const ids = [...new Set([...A.keys(), ...B.keys()])].filter((id) => A.get(id) !== B.get(id) && JSON.stringify(A.get(id) ?? null) !== JSON.stringify(B.get(id) ?? null));
      const one = ids.filter((id) => !A.has(id) || !B.has(id)); // (made or removed by the step: the others were only rewritten for it)
      return one.length === 1 ? [one[0]] : one.length ? [] : ids;
    };
    const evs = diff(step.before.events, step.after.events), objs = diff(step.before.objects, step.after.objects);
    if (evs.length + objs.length !== 1) return () => '';
    const place = (id) => { const s = store.get(); const st = s.ctx.byId.has(id) ? statusOf(id, s.jd, s.ctx) : null; return st?.text && st.kind !== 'inactive' ? st.text.split(' · ')[0] : ''; };
    const lower = (t) => (t ? t[0].toLowerCase() + t.slice(1) : '');
    if (evs.length) {
      const find = (id) => store.get().events.find((e) => e.id === id) ?? step.before.events.find((e) => e.id === id) ?? step.after.events.find((e) => e.id === id);
      return () => { const e = find(evs[0]); return e ? `dated ${formatJd(e.jd)}` : ''; };
    }
    const was = place(objs[0]);
    return () => { const now = place(objs[0]); return now ? lower(now) : was ? `it was ${lower(was)}` : ''; };
  }
  const withWhere = (said, where) => (where ? `${said} · ${where}` : said);

  function render() {
    const s = store.get();
    const off = !!s.beThere || !!s.globePick || s.command?.mode === 'place';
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
    const where = whereOf(history.peek('undo'));
    const label = history.undo();
    if (label == null) {
      if (justReplaced) app.toast(`Undo does not reach back before the story was replaced. ${EARLIER}`, 'info', 9000);
      else app.toast('Nothing to undo. Changes can be undone until the page is closed or the story is replaced.', 'info', 5000);
      return false;
    }
    app.toast(withWhere(`Undone: ${label}`, where()), 'info', 4200);
    return true;
  }
  function redo() {
    const why = blocked();
    if (why) { app.toast(why); return false; }
    const where = whereOf(history.peek('redo'));
    const label = history.redo();
    if (label == null) { app.toast('Nothing to redo.'); return false; }
    app.toast(withWhere(`Redone: ${label}`, where()), 'info', 4200);
    return true;
  }
  undoBtn.addEventListener('click', undo);
  redoBtn.addEventListener('click', redo);

  // ---- keys. In a text box the browser's own undo of the typing is left alone; while a dialog is open its fields
  // and buttons have the keyboard. A slider, a tick box or a drop-down is not typing: after using one, Ctrl+Z works
  // (it did nothing at all, because the keyboard was still on that control).
  document.addEventListener('keydown', (ev) => {
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return;
    const k = ev.key.toLowerCase();
    const isUndo = k === 'z' && !ev.shiftKey, isRedo = k === 'y' || (k === 'z' && ev.shiftKey);
    if (!isUndo && !isRedo) return;
    const t = ev.target;
    const typing = t instanceof HTMLElement && (t.isContentEditable || t.tagName === 'TEXTAREA'
      || (t.tagName === 'INPUT' && !/^(range|checkbox|radio|button|submit|reset|color|file|image)$/i.test(t.type)));
    if (typing || undoBlockedByModal(isUndo ? 'undo' : 'redo')) return;
    ev.preventDefault();
    if (isUndo) undo(); else redo();
  });

  /**
   * The line after a change, with an Undo button for exactly that change: "Deleted Gateway Station · Undo".
   *
   * The button undoes that step, and is there only while that step is the most recent one. As soon as anything else
   * has been done its button is taken off the line (the words stay their time) and Ctrl+Z is the way: a step is never
   * undone out of order. (An earlier version put a ship's old course back although other things had changed since,
   * and could write back a course that referred to a station deleted in between.)
   *
   * Nor is the button offered while Ctrl+Z is not: while a form is open, or an event is being edited. (The line is
   * shown inside the open dialog. Its button brought a deleted station back behind an open form, and the form then
   * saved the ship as it had read it, no longer docked; in the events list it threw away what was being typed.)
   *
   * And when the step has been undone, by whatever way, the line goes: it is no longer true. (A line that had lost
   * its button stopped listening, and went on saying "Deleted Beacon" beside "Undone: delete Beacon".)
   * @param {string} message
   * @param {number|null} stepId what the action returned (src/sim/store.js); null: nothing changed, so no button
   * @param {{kind?:string, ms?:number, title?:string, undone?:string}} [o] undone: what to say afterwards
   */
  app.undoToast = (message, stepId, o = {}) => {
    if (stepId == null) return app.toast(message, o.kind ?? 'success');
    let watch = null;
    const unsub = history.subscribe(() => {
      if (!history.has(stepId)) { stop(); line.close(); return; } // it has been undone: nothing left to say
      if (!history.isLatest(stepId)) line.dropAction();           // something else was done since: Ctrl+Z steps back through both
    });
    const stop = () => { unsub(); clearInterval(watch); };
    setTimeout(stop, (o.ms ?? 9000) + 4000);
    const line = app.toast(message, o.kind ?? 'success', o.ms ?? 9000, {
      label: 'Undo',
      title: o.title ?? 'Take this change back (Ctrl+Z)',
      onClick: () => {
        const why = blocked();
        if (why) { app.toast(why); return; }
        if (undoBlockedByModal('undo')) return;  // (a form is open, or an event is being edited: as for Ctrl+Z)
        if (!history.isLatest(stepId)) return;   // (never out of order; the button is gone by then)
        stop();
        history.undo();
        app.toast(o.undone ?? `Undone: ${message[0].toLowerCase()}${message.slice(1)}`, 'info');
      },
    });
    // offered only while Ctrl+Z would be: looked at now, and again while the line is up (a form may open under it)
    const offer = () => line.offerAction(!undoBlockedByModal('undo'));
    offer();
    watch = setInterval(offer, 120);
    return line;
  };

  history.subscribe(() => {
    if (history.clearCount() !== clearsSeen) { clearsSeen = history.clearCount(); justReplaced = true; }
    else if (history.canUndo() || history.canRedo()) justReplaced = false;
    render();
  });
  store.subscribe((_s, changed) => { if (changed.includes('beThere') || changed.includes('globePick') || changed.includes('command')) render(); });
  render();
  return { undo, redo };
}
