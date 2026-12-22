// The one plain message shown after a scenario saved with the old moon positions has been brought up to date
// (src/sim/migrate.js): which arrivals changed, and where the untouched copy of the old scenario is kept.
import { openModal, h } from '../modal.js';
import { esc } from '../format.js';
import { formatJd, formatDuration } from '../../astro/time.js';
import { BACKUP_KEY } from '../../sim/migrate.js';

/** "22 min earlier" / "1.20 h later" */
function shift(days) {
  const d = Math.abs(days);
  const txt = d < 1 / 1440 ? `${Math.round(d * 86400)} s` : d < 1 / 24 ? `${Math.round(d * 1440)} min` : formatDuration(d);
  return `${txt} ${days < 0 ? 'earlier' : 'later'}`;
}

/**
 * @param {Object} app
 * @param {{changes:Object[], touched:number, backedUp:boolean, source:'autosave'|'import'}} report
 */
export function showMoonNotice(app, report) {
  if (!report) return;
  const backup = report.source === 'autosave'
    ? `<p class="muted small">Your scenario exactly as it was before this change is kept in this browser (storage key <code>${BACKUP_KEY}</code>). The app never deletes it.</p>`
    : '';
  if (!report.changes.length && !report.touched) {
    if (report.source === 'autosave') app.toast('The moons now sit where NASA JPL says they are. None of your saved trips was affected; a copy of your scenario from before the change is kept in this browser.', 'info', 9000);
    return;
  }
  const rows = report.changes.map((c) => `<li><b>${esc(c.object)}</b>, ${esc(c.from)} → ${esc(c.to)}: now arrives <span class="mono">${formatJd(c.newJd)}</span> <span class="muted">(was ${formatJd(c.oldJd)}, ${shift(c.newJd - c.oldJd)})</span></li>`).join('');
  const body = h(`<div class="moon-notice">
    <p>This version corrects where the moons are. Until now most moons slowly drifted away from their true places: by 2026 Europa was drawn on the wrong side of Jupiter. They now match NASA JPL's positions to within a degree, and each one keeps the same face to its planet, as the real moons do.</p>
    ${report.changes.length
      ? `<p>${report.changes.length === 1 ? 'One saved trip that involves a moon was' : `${report.changes.length} saved trips that involve a moon were`} worked out again, because the moon is now somewhere else:</p><ul>${rows}</ul>`
      : `<p>${report.touched === 1 ? 'Your one trip that involves a moon was' : `Your ${report.touched} trips that involve a moon were`} checked again. No arrival time changed.</p>`}
    <p class="muted small">Story events were not moved. If one marks an arrival at a moon, check its date.</p>
    ${backup}
  </div>`);
  const foot = h('<div class="btn-row"><span class="spacer"></span><button class="btn primary" data-a="ok">OK</button></div>');
  const m = openModal({ title: 'The moons have moved to their real positions', body, footer: foot });
  foot.querySelector('[data-a=ok]').addEventListener('click', () => m.close());
}
