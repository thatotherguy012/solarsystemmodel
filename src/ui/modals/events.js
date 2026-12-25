// Story events editor: list sorted by date with add/edit/delete and "Jump". §8.
import { formatJd, parseDateToJd } from '../../astro/time.js';
import { store, history, upsertEvent, deleteEvent, dropNewEvent, newId } from '../../sim/store.js';
import { openModal, h } from '../modal.js';
import { esc } from '../format.js';
import { appendMilestonesSection } from '../milestonesSection.js';
import { nameOf, TYPE_GLYPHS } from '../../sim/custom.js';
import { allBodies } from '../../sim/ephemeris.js';
import { groupsOf } from '../../sim/fleets.js';

/** The faction and the place a new event begins with: those of a filter that is on, or it would not be seen. */
export function linksOfFilter(s = store.get()) {
  const f = s.filter;
  return f?.id && (f.kind === 'faction' || f.kind === 'place') ? { [f.kind]: f.id } : {};
}
/** An event with the faction and the place chosen in the two lists ('' : none). */
function withLinks(e, faction, place) {
  const { faction: _f, place: _p, ...rest } = e;
  return { ...rest, ...(faction ? { faction } : {}), ...(place ? { place } : {}) };
}
const WORLDS = [['planet', 'Planets'], ['moon', 'Moons'], ['dwarf', 'Dwarf planets'], ['asteroid', 'Asteroids'], ['trojan', 'Jupiter trojans'], ['neo', 'Near-Earth objects'], ['centaur', 'Centaurs'], ['comet', 'Comets'], ['star', 'Sun']];
/** The two lists in the row of an event that is being edited: its faction (when there are any) and its place, both optional. */
function linkFields(e) {
  const s = store.get(), opt = (id, name, on) => `<option value="${esc(id)}" ${on ? 'selected' : ''}>${esc(name)}</option>`;
  const mine = s.objects.filter((o) => ['base', 'station', 'habitat'].includes(o.type) || o.id === e.place);
  return `<div class="ev-links">${s.factions.length ? `<label>Faction <select data-e="faction">${opt('', 'none', !e.faction)}${s.factions.map((f) => opt(f.id, f.name, f.id === e.faction)).join('')}</select></label>` : ''}
    <label>Place <select data-e="place">${opt('', 'none', !e.place)}${mine.length ? `<optgroup label="Your places">${mine.map((o) => opt(o.id, `${TYPE_GLYPHS[o.type] ?? ''} ${o.name}`, o.id === e.place)).join('')}</optgroup>` : ''}${WORLDS.map(([type, label]) => `<optgroup label="${label}">${allBodies().filter((b) => b.type === type).map((b) => opt(b.id, b.name, b.id === e.place)).join('')}</optgroup>`).join('')}</select></label></div>`;
}
/** "Navy · Ceres" under an event's title, or ''. */
function linkText(e) {
  const s = store.get(), f = s.factions.find((x) => x.id === e.faction);
  return [f && esc(f.name), e.place && esc(nameOf(e.place, s.ctx))].filter(Boolean).join(' · ');
}

/** The colour an event shows in: its faction's, else its own. */
export const eventColor = (e, s = store.get()) => groupsOf(s).factionById.get(e.faction)?.color ?? e.color ?? '#ffcc66';

const COLORS = ['#ffcc66', '#ff8a3d', '#ff6b6b', '#e8d44d', '#4fd18b', '#5aa9ff', '#b48cff', '#cfd6e0'];

/**
 * @param {Object} app
 * @param {{editId?:string, made?:boolean}} [opts] open with this event's row in edit mode; made: that event has just
 *   been made for this (＋ Event on the timeline), so saving it here completes the same step
 */
export function openEvents(app, opts = {}) {
  let editing = opts.editId ?? null;
  const body = h('<div class="events-editor"><div data-f="list"></div></div>');
  const foot = h(`<div class="btn-row">
    <button class="btn" data-a="add">＋ Add event at current time</button><span class="spacer"></span>
    <button class="btn primary" data-a="close">Done</button></div>`);
  // Ctrl+Z in this list takes back the changes to events that were made in it since it was opened, and nothing else:
  // never something behind the list, which he cannot see from here (it once undid the deleting of an object, unseen).
  // And not while an event is being edited in it: then it belongs to that edit, as in every other form (an undo
  // redrew the list and threw the typing away).
  /** the steps of the history made in this list */
  const mine = new Set();
  const note = (step) => { if (step != null) mine.add(step); return step; };
  /** the event made with "Add event" and not saved yet: making it and its first saving are one step */
  let made = opts.made ? opts.editId ?? null : null;
  if (made) note(history.undoId());
  const here = (kind) => mine.has(kind === 'redo' ? history.redoId() : history.undoId());
  const modal = openModal({ title: 'Story events', body, footer: foot, wide: true, allowUndo: (kind) => editing == null && here(kind), onClose: () => { settleMade(); unsub(); document.removeEventListener('keydown', onKey); } });
  const list = body.querySelector('[data-f=list]');
  // The keys are listened for on the whole page while this list is open, not only inside it: after a click on a bin
  // or on Save the button that was clicked is gone, the keyboard is on the page itself, and a Ctrl+Z from there was
  // not heard here ("Nothing more to undo in this list" was never said).
  function onKey(ev) {
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return;
    const k = ev.key.toLowerCase();
    const kind = k === 'z' && !ev.shiftKey ? 'undo' : k === 'y' || (k === 'z' && ev.shiftKey) ? 'redo' : null;
    if (!kind || [...document.querySelectorAll('dialog[open]')].pop() !== modal.dialog) return;
    const inBox = !!ev.target.matches?.('input, textarea');
    if (editing != null) {
      // While an event is being edited the keys belong to that edit. In one of its boxes they take back the last
      // typing there (the browser's own undo). Anywhere else they do nothing: the browser used to take back typing
      // in a box that did not have the keyboard, unseen.
      if (!inBox) ev.preventDefault();
      return;
    }
    if (inBox || here(kind)) return;
    // nothing of this list's own is left to take back: say so, instead of doing nothing without a word
    app.toast(kind === 'undo' ? 'Nothing more to undo in this list. Close it to undo other changes.' : 'Nothing to redo in this list.', 'info', 5000);
  }
  document.addEventListener('keydown', onKey);

  /** What the boxes of the row being edited hold. A date that cannot be read leaves the event where it is (`lost`). */
  function typed(e) {
    const box = (k) => list.querySelector(`tr.editing [data-e=${k}]`)?.value;
    if (box('title') === undefined) return { now: e, lost: false };
    const jd = box('date') === formatJd(e.jd).replace(' UTC', '') ? e.jd : parseDateToJd(box('date'));
    const lost = !Number.isFinite(jd);
    return { now: withLinks({ ...e, jd: lost ? e.jd : jd, title: box('title').trim() || 'Event', notes: box('notes'), color: box('color') }, box('faction') ?? e.faction, box('place')), lost };
  }
  /**
   * He leaves an event that was just made without saving it (Esc, the ✕, Done, another row). Nothing typed: it was
   * never meant, so it goes, and nothing is left of it. Something typed: that is kept, as if he had saved it.
   */
  function settleMade() {
    const e = made && store.get().events.find((x) => x.id === made);
    const { now, lost } = e ? typed(e) : {};
    made = null;
    if (!e) return;
    if (lost || ['jd', 'title', 'notes', 'color', 'faction', 'place'].some((k) => now[k] !== e[k])) { note(upsertEvent(now, { making: true })); app.toast(lost ? `Event “${now.title}” saved at ${formatJd(now.jd)}: the date typed could not be read.` : `Event “${now.title}” saved`, lost ? 'info' : 'success'); } else dropNewEvent(e.id);
  }

  function render() {
    const evs = store.get().events;
    if (!evs.length) { list.innerHTML = '<p class="muted">No events yet. Events appear by name on the timeline at the bottom of the window.</p>'; return; }
    let html = '<table class="events-table"><thead><tr><th></th><th>Date (UTC)</th><th>Title</th><th>Notes</th><th></th></tr></thead><tbody>';
    for (const e of evs) {
      if (e.id === editing) {
        html += `<tr class="editing" data-id="${esc(e.id)}">
          <td><select data-e="color" aria-label="Colour">${COLORS.map((c) => `<option value="${c}" ${c === e.color ? 'selected' : ''} style="background:${c}">${c}</option>`).join('')}</select></td>
          <td><input data-e="date" class="mono" value="${esc(formatJd(e.jd).replace(' UTC', ''))}" aria-label="Date"></td>
          <td><input data-e="title" value="${esc(e.title)}" aria-label="Title">${linkFields(e)}</td>
          <td><textarea data-e="notes" rows="2" aria-label="Notes">${esc(e.notes)}</textarea></td>
          <td class="row-btns"><button class="btn small primary" data-a="save">Save</button><button class="btn small" data-a="cancel">Cancel</button></td></tr>`;
      } else {
        html += `<tr data-id="${esc(e.id)}">
          <td><span class="dot" style="background:${esc(eventColor(e))}"></span></td>
          <td class="mono nowrap">${formatJd(e.jd)}</td><td>${esc(e.title)}${linkText(e) ? `<div class="muted small">${linkText(e)}</div>` : ''}</td><td class="muted">${esc(e.notes)}</td>
          <td class="row-btns nowrap"><button class="btn small" data-a="jump">Jump</button><button class="icon-btn small" data-a="edit" title="Edit">✎</button><button class="icon-btn small" data-a="del" title="Delete">🗑</button></td></tr>`;
      }
    }
    list.innerHTML = html + '</tbody></table>';
    list.querySelector('tr.editing [data-e=title]')?.focus();
  }

  list.addEventListener('click', (ev) => {
    const a = ev.target.closest('[data-a]')?.dataset.a;
    const tr = ev.target.closest('tr[data-id]');
    if (!a || !tr) return;
    const e = store.get().events.find((x) => x.id === tr.dataset.id);
    if (!e) return;
    if (a === 'jump') { store.set({ jd: e.jd }); app.toast(`Jumped to “${e.title}”`); }
    else if (a === 'edit') { settleMade(); editing = e.id; render(); }
    else if (a === 'cancel') { editing = null; const id = made; made = null; if (id === e.id) dropNewEvent(id); render(); } // (an event just made is not kept)
    else if (a === 'del') { app.undoToast(`Deleted the event “${e.title}”`, note(deleteEvent(e.id)), { undone: `The event “${e.title}” is back` }); }
    else if (a === 'save') {
      const jd = parseDateToJd(tr.querySelector('[data-e=date]').value);
      if (!Number.isFinite(jd)) { tr.querySelector('[data-e=date]').classList.add('invalid'); app.toast('Invalid date', 'error'); return; }
      editing = null;
      const making = made === e.id;
      made = null;
      const { now } = typed(e);
      note(upsertEvent({ ...now, jd }, { making }));
      render(); // (also when nothing was changed: the row goes back to reading)
      app.toast('Event saved', 'success');
    }
  });
  list.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && ev.target.matches('input[data-e]')) list.querySelector('tr.editing [data-a=save]')?.click();
  });

  foot.querySelector('[data-a=add]').addEventListener('click', () => {
    settleMade();
    const s = store.get();
    const e = { id: newId(), jd: s.jd, title: `Event ${s.events.length + 1}`, notes: '', color: COLORS[s.events.length % COLORS.length], ...linksOfFilter(s) };
    editing = e.id;
    made = e.id;
    note(upsertEvent(e, { making: true }));
  });
  foot.querySelector('[data-a=close]').addEventListener('click', () => modal.close());
  const unsub = store.subscribe((_s, changed) => { if (changed.includes('events')) render(); });
  render();
  // Story tools: read-only list of the milestones derived from the routes (src/ui/milestonesSection.js)
  appendMilestonesSection(body, app);
}
