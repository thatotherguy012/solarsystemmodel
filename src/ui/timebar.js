// The clock: the part of the bottom bar that is always in sight (step back, play, step forward, the date), the time
// controls that "More" brings out above it (step, speed, reverse, now; the Julian day in Full mode), and the global
// keyboard shortcuts of the clock (§7). The date is shown once, and is itself the box to type another date in.
import { store } from '../sim/store.js';
import { RATE_PRESETS, STEP_PRESETS, togglePlay, step, setJd, setNow, toggleReverse, changeSpeed } from '../sim/clock.js';
import { formatJd, jdToInputValue, parseDateToJd, jdToCivil } from '../astro/time.js';
import { modalOpen } from './modal.js';

/** @param {Object} app */
export function initTimebar(app) {
  const host = document.getElementById('timebar');
  const icon = (d) => `<svg class="ic solid" viewBox="0 0 16 16" aria-hidden="true"><path d="${d}"/></svg>`;
  const PLAY = icon('M4.5 2.8v10.4L13 8Z'), PAUSE = icon('M4 3h3v10H4ZM9 3h3v10H9Z');
  host.innerHTML = `
    <div class="tb-extra">
      <label class="tb-field" title="How far one press of the step buttons (or , and .) moves the clock">Step
        <select data-f="step">${STEP_PRESETS.map((p) => `<option value="${p.days}">${p.label}</option>`).join('')}</select>
      </label>
      <label class="tb-field" title="How fast time runs when you press play ([ slower, ] faster)">Speed
        <select data-f="rate">${RATE_PRESETS.map((p) => `<option value="${p.rate}">${p.label}</option>`).join('')}</select>
      </label>
      <button class="btn" data-a="reverse" title="Reverse the direction of time" aria-pressed="false">⇄ Reverse</button>
      <button class="btn" data-a="now" title="Jump to the current date (N)">Now</button>
      <span class="tb-jd mono" data-f="jd" title="Julian day: the count of days astronomers use"></span>
    </div>
    <div class="tb-clock">
      <div class="btn-group">
        <button class="btn icon" data-a="back" title="Step back (,)" aria-label="Step back">${icon('M3 3h1.8v10H3ZM13 3v10L5.6 8Z')}</button>
        <button class="btn icon play" data-a="play" title="Play / pause (Space)" aria-label="Play">${PLAY}</button>
        <button class="btn icon" data-a="fwd" title="Step forward (.)" aria-label="Step forward">${icon('M11.2 3H13v10h-1.8ZM3 3v10l7.4-5Z')}</button>
      </div>
      <input type="text" class="date-text" data-f="text" spellcheck="false" autocomplete="off"
        title="Click to type another date: YYYY-MM-DD or YYYY-MM-DD HH:MM (UTC, negative years allowed), then Enter" aria-label="Date (UTC)" />
      <span class="tb-utc">UTC</span>
      <input type="datetime-local" class="date-pick" data-f="picker" title="Pick a date (UTC, years 1–9999)" aria-label="Date picker (UTC)" />
    </div>
    <span data-f="warn" class="tb-warn" hidden title="The planets' positions are known for 3000 BC to 3000 AD; outside that the picture is not to be trusted">⚠ outside the years the planets are known for</span>`;
  const f = (k) => host.querySelector(`[data-f=${k}]`);
  const a = (k) => host.querySelector(`[data-a=${k}]`);
  const jdEl = f('jd'), warnEl = f('warn'), stepSel = f('step'), rateSel = f('rate');
  const text = f('text'), picker = f('picker');

  a('back').addEventListener('click', () => step(-1));
  a('fwd').addEventListener('click', () => step(1));
  a('play').addEventListener('click', () => togglePlay());
  a('reverse').addEventListener('click', () => toggleReverse());
  a('now').addEventListener('click', () => { setNow(); app.toast('Time set to now'); });
  stepSel.addEventListener('change', () => store.set({ stepDays: Number(stepSel.value) }));
  rateSel.addEventListener('change', () => {
    const sign = store.get().rate < 0 ? -1 : 1;
    store.set({ rate: sign * Number(rateSel.value) });
  });

  text.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      const jd = parseDateToJd(text.value);
      if (Number.isFinite(jd)) {
        text.classList.remove('invalid');
        setJd(jd);
        text.blur();
      } else {
        text.classList.add('invalid');
        app.toast('Unrecognised date. Use YYYY-MM-DD or YYYY-MM-DD HH:MM (UTC).', 'error');
      }
    } else if (ev.key === 'Escape') {
      text.classList.remove('invalid');
      text.value = formatJd(store.get().jd).replace(' UTC', '');
      text.blur();
    }
  });
  text.addEventListener('input', () => {
    const ok = Number.isFinite(parseDateToJd(text.value));
    text.classList.toggle('invalid', !ok && text.value.trim() !== '');
  });
  text.addEventListener('blur', () => { text.classList.remove('invalid'); render(true); });
  // a click into the date selects all of it, so that typing replaces it (a second click places the cursor)
  let fresh = false;
  text.addEventListener('pointerdown', () => { fresh = document.activeElement !== text; });
  text.addEventListener('click', () => { if (fresh && text.selectionStart === text.selectionEnd) text.select(); fresh = false; });
  text.addEventListener('focus', () => { if (!fresh) text.select(); });
  picker.addEventListener('change', () => {
    const jd = parseDateToJd(picker.value);
    if (Number.isFinite(jd)) setJd(jd);
  });

  let lastText = '';
  function render(force = false) {
    const s = store.get();
    const d = formatJd(s.jd);
    if (d !== lastText || force) {
      lastText = d;
      if (document.activeElement !== text) text.value = d.replace(' UTC', '');
      const y = jdToCivil(s.jd).year;
      if (document.activeElement !== picker && y >= 1 && y <= 9999) picker.value = jdToInputValue(s.jd);
      warnEl.hidden = y >= -3000 && y <= 3000;
    }
    if (s.detail === 'full') jdEl.textContent = `JD ${s.jd.toFixed(5)}`;
    const play = a('play');
    if (play.dataset.on !== String(s.playing)) { play.innerHTML = s.playing ? PAUSE : PLAY; play.dataset.on = String(s.playing); }
    play.classList.toggle('active', s.playing);
    play.setAttribute('aria-label', s.playing ? 'Pause' : 'Play');
    rateSel.value = String(Math.abs(s.rate));
    stepSel.value = String(s.stepDays);
    a('reverse').setAttribute('aria-pressed', String(s.rate < 0));
    a('reverse').classList.toggle('active', s.rate < 0);
  }
  render(true);
  store.subscribe((_s, changed) => {
    if (changed.some((k) => k === 'jd' || k === 'playing' || k === 'rate' || k === 'stepDays' || k === 'detail')) render();
  });

  // ---- keyboard shortcuts
  document.addEventListener('keydown', (ev) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const tgt = ev.target;
    const typing = tgt instanceof HTMLElement && (tgt.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(tgt.tagName));
    // Esc is handled centrally (src/ui/commandBar.js): menus, targeting, measuring, then deselect
    if (typing || modalOpen()) return;
    // Shift + comma and Shift + full stop: previous and next event, departure or arrival. (On a keyboard where Shift
    // is needed to type the comma or the full stop itself, those stay what they are: one step.)
    const cross = ev.key === '<' ? -1 : ev.key === '>' ? 1 : ev.shiftKey && !/^[,.]$/.test(ev.key) ? { Comma: -1, Period: 1 }[ev.code] ?? 0 : 0;
    if (cross) { ev.preventDefault(); app.timeline?.stepMoment(cross); return; }
    switch (ev.key) {
      case ' ': ev.preventDefault(); togglePlay(); break;
      case ',': step(-1); break;
      case '.': step(1); break;
      case '[': changeSpeed(-1); break;
      case ']': changeSpeed(1); break;
      case 'n': case 'N': setNow(); break;
      default: return;
    }
  });
}
