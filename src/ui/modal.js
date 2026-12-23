// Minimal modal dialog helper built on <dialog>. Esc closes (native), clicking the backdrop closes.

let openCount = 0;
/** The open dialogs' answers to "may Ctrl+Z reach the story behind you just now?" (see allowUndo). */
const undoRules = new Set();
/** The open dialogs, the latest last. */
const stack = [];
/** What waits for the last dialog to close (see whenNoModal). */
let waiting = [];

// A dialog is drawn above everything else on the page, the short lines at the bottom of the window included ("Deleted
// the event … Undo", "Invalid date"): they were written behind it, unread. While a dialog is open the lines are
// therefore shown inside the topmost one, and go back to their own place when it closes.
let toastHome = null;
function placeToasts() {
  const host = document.getElementById('toasts');
  if (!host) return;
  if (!toastHome) toastHome = { parent: host.parentElement, next: host.nextSibling };
  const top = stack[stack.length - 1];
  // (inside a dialog the lines sit at the top of the window, clear of the dialog's own buttons at its foot)
  host.classList.toggle('in-dialog', !!top);
  if (top) { if (host.parentElement !== top) top.appendChild(host); return; }
  if (host.parentElement === toastHome.parent) return;
  if (toastHome.next && toastHome.next.parentElement === toastHome.parent) toastHome.parent.insertBefore(host, toastHome.next);
  else toastHome.parent.appendChild(host);
}

/**
 * Open a modal dialog.
 * @param {{ title:string, body:HTMLElement|string, footer?:HTMLElement, wide?:boolean, className?:string, onClose?:()=>void, allowUndo?:boolean }} o
 *   allowUndo: true, or a function that says so at the moment of asking (it is given 'undo' or 'redo'): Ctrl+Z and
 *   Ctrl+Y go on working while this dialog is open (it shows the story and redraws itself). Never while something is
 *   being typed in it.
 * @returns {{ dialog:HTMLDialogElement, close:()=>void, body:HTMLElement, footer:HTMLElement }}
 */
export function openModal(o) {
  const dialog = document.createElement('dialog');
  dialog.className = `modal${o.wide ? ' wide' : ''}${o.className ? ' ' + o.className : ''}`;
  dialog.innerHTML = `
    <div class="modal-head"><h2></h2><button class="icon-btn modal-x" title="Close (Esc)" aria-label="Close">✕</button></div>
    <div class="modal-body"></div>
    <div class="modal-foot"></div>`;
  dialog.querySelector('h2').textContent = o.title;
  const body = dialog.querySelector('.modal-body');
  const footer = dialog.querySelector('.modal-foot');
  if (typeof o.body === 'string') body.innerHTML = o.body; else if (o.body) body.appendChild(o.body);
  if (o.footer) footer.appendChild(o.footer); else footer.remove();
  document.body.appendChild(dialog);
  const rule = (kind) => (typeof o.allowUndo === 'function' ? !!o.allowUndo(kind) : !!o.allowUndo);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    openCount--;
    undoRules.delete(rule);
    const at = stack.indexOf(dialog);
    if (at >= 0) stack.splice(at, 1);
    placeToasts(); // (before the dialog is taken off the page, or the lines would go with it)
    if (dialog.open) dialog.close();
    dialog.remove();
    o.onClose?.();
    if (openCount === 0 && waiting.length) { const run = waiting; waiting = []; for (const fn of run) { try { fn(); } catch { /* one waiting message must not stop the next */ } } }
  };
  dialog.addEventListener('close', close);
  dialog.addEventListener('cancel', (ev) => { ev.preventDefault(); close(); });
  dialog.querySelector('.modal-x').addEventListener('click', close);
  dialog.addEventListener('mousedown', (ev) => {
    if (ev.target === dialog) {
      const r = dialog.getBoundingClientRect();
      const inside = ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
      if (!inside) close();
    }
  });
  openCount++;
  undoRules.add(rule);
  stack.push(dialog);
  dialog.showModal();
  placeToasts();
  return { dialog, close, body, footer };
}

/** True while any modal is open. */
export const modalOpen = () => openCount > 0;
/** True while a dialog is open that an undo ('undo') or a redo ('redo') must not reach behind. */
export const undoBlockedByModal = (kind = 'undo') => [...undoRules].some((allowed) => !allowed(kind));
/** Run `fn` now if no dialog is open, or else as soon as the last one has closed (a message that must not be lost under another). */
export function whenNoModal(fn) {
  if (openCount === 0) fn(); else waiting.push(fn);
}

/**
 * Promise-based confirm dialog.
 * @param {string} title
 * @param {string|HTMLElement} message plain text, or an element (a question with a list in it)
 * @param {string} [okLabel]
 * @param {{cancelDefault?:boolean}} [how] cancelDefault: the keyboard starts on Cancel, so that Enter does not say yes
 * @returns {Promise<boolean>}
 */
export function confirmModal(title, message, okLabel = 'OK', { cancelDefault = false } = {}) {
  return new Promise((resolve) => {
    const foot = document.createElement('div');
    foot.className = 'btn-row';
    foot.innerHTML = `<button class="btn" data-a="cancel">Cancel</button><button class="btn danger" data-a="ok"></button>`;
    foot.querySelector('[data-a=ok]').textContent = okLabel;
    let p = message;
    if (!(message instanceof HTMLElement)) { p = document.createElement('p'); p.textContent = message; }
    let result = false;
    const m = openModal({ title, body: p, footer: foot, onClose: () => resolve(result) });
    foot.querySelector('[data-a=cancel]').addEventListener('click', () => m.close());
    foot.querySelector('[data-a=ok]').addEventListener('click', () => { result = true; m.close(); });
    foot.querySelector(cancelDefault ? '[data-a=cancel]' : '[data-a=ok]').focus();
  });
}

/** Create an element from an HTML string (single root). */
export function h(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}
