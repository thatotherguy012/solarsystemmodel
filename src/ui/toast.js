// Transient notifications (bottom-centre, auto-dismiss), optionally with one action button (e.g. Undo).

/**
 * Show a toast.
 * @param {string} message
 * @param {'info'|'success'|'error'} [kind]
 * @param {number} [ms] display time
 * @param {{label:string, onClick:()=>void}} [action] a button in the toast (the toast closes when it is clicked)
 * @returns {{close:()=>void, dropAction:()=>void, offerAction:(on:boolean)=>void}} dropAction takes the button away
 *   for good and leaves the words (its action is no longer possible); offerAction(false) takes it away for now (its
 *   action is not possible just now), offerAction(true) shows it again
 */
export function toast(message, kind = 'info', ms = 3200, action = null) {
  const host = document.getElementById('toasts');
  if (!host) return { close() {}, dropAction() {}, offerAction() {} };
  const el = document.createElement('div');
  el.className = `toast toast-${kind}`;
  el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  const text = document.createElement('span');
  text.textContent = message;
  el.appendChild(text);
  let timer = null;
  const close = () => {
    clearTimeout(timer);
    el.classList.remove('show');
    setTimeout(() => el.remove(), 300);
  };
  let button = null;
  if (action) {
    const b = button = document.createElement('button');
    b.className = 'toast-action';
    b.textContent = action.label;
    b.title = action.title ?? action.label;
    b.addEventListener('click', () => { action.onClick(); close(); });
    el.appendChild(b);
    el.classList.add('has-action');
  }
  host.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  timer = setTimeout(close, ms);
  // keep a toast with an action open while the pointer is on it
  el.addEventListener('pointerenter', () => clearTimeout(timer));
  el.addEventListener('pointerleave', () => { clearTimeout(timer); timer = setTimeout(close, 2000); });
  const dropAction = () => { if (!button) return; button.remove(); button = null; el.classList.remove('has-action'); };
  const offerAction = (on) => { if (!button || button.hidden === !on) return; button.hidden = !on; el.classList.toggle('has-action', !!on); };
  return { close, dropAction, offerAction };
}

let signUp = null;
/**
 * One short line about what a key or a button has just done ("Speed: 1 week/s", where the clock has gone). There is only
 * ever one: a new one takes the place of the last, so that a key pressed five times does not leave five lines.
 * @param {string} message
 * @param {number} [ms]
 */
export function sign(message, ms = 3200) {
  signUp?.close();
  signUp = toast(message, 'info', ms);
}
