// Deleting one of the user's objects: the question, the deletion, and the line that offers to undo it. One place for
// the three delete buttons (inspector, object list, object form), so that all three ask the same question.
import { store, deleteObject } from '../sim/store.js';
import { describeDeletion } from '../sim/dependants.js';
import { confirmModal, h } from './modal.js';
import { esc } from './format.js';

/**
 * The question before deleting. It names everything that depends on the object and says what becomes of each (the
 * rule is in src/sim/dependants.js: only the deleted thing goes).
 * @returns {HTMLElement}
 */
export function deleteQuestion(o, ctx, jd) {
  const deps = describeDeletion(o.id, ctx, jd);
  const el = h('<div class="delete-question"></div>');
  if (!deps.length) {
    el.innerHTML = `<p>Nothing else depends on <b>${esc(o.name)}</b>, so nothing else changes.</p>
      <p class="muted">You can bring it back with Undo (Ctrl+Z).</p>`;
    return el;
  }
  const n = deps.reduce((k, d) => k + (d.ids?.length ?? 1), 0); // (the ships of a fleet are one line)
  el.innerHTML = `<p>${n === 1 ? 'One other thing depends' : `${n} other things depend`} on <b>${esc(o.name)}</b>. Only ${esc(o.name)} goes; nothing else moves:</p>
    <ul class="delete-deps">${deps.map((d) => `<li><b>${esc(d.name)}</b> ${esc(d.text)}</li>`).join('')}</ul>
    <p class="muted">You can bring everything back with Undo (Ctrl+Z).</p>`;
  // A long list in a small window shows only its beginning: say so in words, and keep its scroll bar in sight. (At
  // 1100 by 600 the list of 23 showed 7, with no sign that it went on.)
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => {
    const ul = el.querySelector('.delete-deps');
    if (!ul || !ul.isConnected || ul.scrollHeight <= ul.clientHeight + 4 || el.querySelector('[data-f=more]')) return;
    ul.classList.add('more');
    ul.tabIndex = 0;
    ul.insertAdjacentHTML('afterend', `<p class="delete-more" data-f="more">The list is longer than fits here: scroll it to read all ${deps.length}.</p>`);
  });
  return el;
}

/**
 * Ask, delete, and say so with an Undo button.
 * @param {Object} app
 * @param {string} id
 * @returns {Promise<boolean>} true when the object was deleted
 */
export async function askDeleteObject(app, id) {
  const s = store.get();
  const o = s.ctx.byId.get(id);
  if (!o) return false;
  // (a form is waiting for a place to be chosen on the map: it holds the story's objects as it read them)
  if (s.command?.mode === 'place') { app.toast('Finish choosing the place first (Esc cancels); then delete.', 'info', 5000); return false; }
  // When other things depend on it there is a list to read first: the keyboard starts on Cancel, so that Enter does
  // not delete. With nothing depending on it, Delete stays one key away.
  const depends = describeDeletion(o.id, s.ctx, s.jd).length > 0;
  if (!(await confirmModal(`Delete ${o.name}?`, deleteQuestion(o, s.ctx, s.jd), 'Delete', { cancelDefault: depends }))) return false;
  if (!store.get().ctx.byId.has(id)) return false; // (gone meanwhile)
  const step = deleteObject(id);
  app.undoToast(`Deleted ${o.name}`, step, { undone: `${o.name} is back` });
  return true;
}
