// The one plain message shown after a scenario saved with the old moon positions has been brought up to date
// (src/sim/migrate.js): what changed in it, what did not, and how to get the scenario back as it was.
import { openModal, h } from '../modal.js';
import { esc, fmtKm } from '../format.js';
import { formatJd, formatDuration } from '../../astro/time.js';
import { readBackup, readFirstBackup, downloadBackup, moonNoticeShown, markMoonNoticeShown } from '../../sim/migrate.js';
import { releaseSaving } from '../../sim/scenario.js';

/** "22 min earlier" / "1.20 h later" */
function shift(days) {
  const d = Math.abs(days);
  const txt = d < 1 / 1440 ? `${Math.round(d * 86400)} s` : d < 1 / 24 ? `${Math.round(d * 1440)} min` : formatDuration(d);
  return `${txt} ${days < 0 ? 'earlier' : 'later'}`;
}

/** A stop's name as it reads in a sentence ("start (orbit about Titan)" is how a route names its own first stop). */
const stopName = (name) => String(name).replace(/^start \(/, 'its start (');

/**
 * @param {Object} app
 * @param {{changes:Object[], kept?:Object[], moved?:Object[], resized?:Object[], events?:Object[], touched:number,
 *   backedUp:boolean, copyStored?:boolean, source:'autosave'|'import'}} report
 *   changes: trips whose arrival moved; kept: trips at a moon that keep their dates; moved: recorded course changes
 *   that now lie somewhere else; resized: the user's objects at a dwarf planet whose size was corrected; events:
 *   story events sitting on an old arrival time; copyStored: false when the browser's storage had no room for the
 *   copy of the scenario as it was (nothing has been written over it yet: see scenario.js)
 */
export function showMoonNotice(app, report) {
  if (!report) return;
  const kept = report.kept ?? [], moved = report.moved ?? [], resized = report.resized ?? [], events = report.events ?? [];
  const fromStorage = report.source === 'autosave';
  // the old text exists only in memory and in the storage it is about to leave
  const unsafe = fromStorage && report.copyStored === false;
  const hasCopy = fromStorage && readBackup() != null;
  const nothing = !report.changes.length && !kept.length && !moved.length && !resized.length && !report.touched;

  // The long message is for the first time. If an older copy of the tool saves the scenario again later, the moons
  // are simply corrected again: say so briefly, unless an arrival really moved or the copy could not be kept.
  if (!unsafe && fromStorage && (nothing || (moonNoticeShown() && !report.changes.length))) {
    app.toast(moonNoticeShown()
      ? 'This scenario was last saved by an older copy of the tool. Its moons have been put back in their true places.'
      : 'The moons now sit where NASA JPL says they are. None of your saved trips was affected. Your scenario as it was is kept: Scenario ▾, Download the copy from before the moon correction.', 'info', 10000);
    markMoonNoticeShown();
    return;
  }
  if (!fromStorage && nothing) return;
  if (fromStorage) markMoonNoticeShown();

  const backup = unsafe
    ? '<p class="msg err"><b>The browser\'s storage is full, so a copy of your scenario as it was could not be kept in it.</b> Save it as a file now with <b>Download the old copy</b>. Nothing has been written over it yet; once this message is closed, the corrected version replaces it and the old one cannot be got back.</p>'
    : hasCopy
      ? '<p class="muted small">Your scenario exactly as it was before this change is kept in this browser, and the app never deletes it. <b>Download the old copy</b> below saves it as a file (it can be imported again); it is also under <b>Scenario ▾</b> at any time.</p>'
      : '';
  const li = (html) => `<li>${html}</li>`;
  const rows = report.changes.map((c) => {
    const d = c.newJd - c.oldJd;
    // (two times that read the same to the minute are no help: say only how far it moved)
    const was = Math.abs(d) < 1 / 1440 ? `${shift(d)} than before` : `was ${formatJd(c.oldJd)}, ${shift(d)}`;
    return li(`<b>${esc(c.object)}</b>, ${esc(stopName(c.from))} → ${esc(c.to)}: now arrives <span class="mono">${formatJd(c.newJd)}</span> <span class="muted">(${was})</span>`);
  }).join('');
  const keptRows = kept.map((c) => li(`<b>${esc(c.object)}</b>, ${esc(stopName(c.from))} → ${esc(c.to)}: still arrives <span class="mono">${formatJd(c.jd)}</span>`)).join('');
  const movedRows = moved.map((c) => li(`<b>${esc(c.object)}</b>: its course change of <span class="mono">${formatJd(c.jd)}</span>${c.toward ? `, on the way to ${esc(c.toward)},` : ''} now happens about ${esc(fmtKm(c.km))} from where it was recorded`)).join('');
  const resizedRows = resized.map((c) => li(`<b>${esc(c.object)}</b> <span class="muted">(${esc(c.worlds.join(', '))})</span>`)).join('');
  const eventRows = events.map((c) => li(`<b>${esc(c.title)}</b> is still at <span class="mono">${formatJd(c.jd)}</span>; ${esc(c.object)} now reaches ${esc(c.to)} at <span class="mono">${formatJd(c.newJd)}</span>`)).join('');
  const n = report.changes.length;
  const body = h(`<div class="moon-notice">
    <p>This version corrects where the moons are. Until now most moons slowly drifted away from their true places: by 2026 Europa was drawn on the wrong side of Jupiter. Now 24 of the 28 moons stay within 0.65° of NASA JPL's positions from 1900 to 2300, and the moons that keep one face to their planet do so on every date. Four are looser: Ariel up to 1.1°, Himalia 2.2°, Hyperion 4.2° and Nereid, briefly, 12°.</p>
    ${backup}
    ${n
      ? `<p>${n === 1 ? 'One saved trip that involves a moon was' : `${n} saved trips that involve a moon were`} worked out again, because the moon is now somewhere else:</p><ul>${rows}</ul><p class="muted small">Departure dates were not moved, so a stay that ends on a fixed date is now a little shorter or longer.</p>`
      : report.touched ? `<p>${report.touched === 1 ? 'Your one trip that involves a moon was' : `Your ${report.touched} trips that involve a moon were`} checked again. No arrival time changed.</p>` : ''}
    ${kept.length
      ? `<p>${kept.length === 1 ? 'This trip keeps its dates, but it now meets its moon' : 'These trips keep their dates, but each now meets its moon'} at the corrected place, so the path, the speeds and the burns shown for ${kept.length === 1 ? 'it' : 'them'} have changed:</p><ul>${keptRows}</ul>`
      : ''}
    ${moved.length ? `<p>${moved.length === 1 ? 'A recorded course change or engine cut lay' : 'Recorded course changes or engine cuts lay'} on the way to a moon. The point where it happened has moved with the moon:</p><ul>${movedRows}</ul>` : ''}
    ${resized.length ? `<p>Seven dwarf planets also have their measured sizes now (Eris, Makemake, Haumea, Gonggong, Quaoar, Sedna, Orcus: all smaller than before). Nothing of yours was rewritten for that, but ${resized.length === 1 ? 'this object is' : 'these objects are'} at one of them: a station keeps its orbit and is now higher above the smaller world, and a coasting trip there ends with a different burn.</p><ul>${resizedRows}</ul>` : ''}
    ${events.length
      ? `<p>Story events are never moved. ${events.length === 1 ? 'This one sits' : 'These sit'} exactly on an old arrival time, so check ${events.length === 1 ? 'it' : 'them'}:</p><ul>${eventRows}</ul>`
      : n ? '<p class="muted small">Story events were not moved. If one marks an arrival at a moon, check its date.</p>' : ''}
  </div>`);
  const first = hasCopy && readFirstBackup() != null;
  const foot = h(`<div class="btn-row">${hasCopy || unsafe ? `<button class="btn${unsafe ? ' primary' : ''}" data-a="copy" title="Save your scenario as it was just before this change, as a file">Download the old copy</button>` : ''}${
    first ? '<button class="btn" data-a="first" title="An older copy of the tool saved your scenario again after the first correction. This is the copy from before the very first one.">…and the first copy</button>' : ''}<span class="spacer"></span><button class="btn${unsafe ? '' : ' primary'}" data-a="ok">OK</button></div>`);
  // Saving is held back while the old text has no safe copy (scenario.js). It goes on once this message is closed,
  // however it is closed: the message has said so.
  const m = openModal({ title: 'The moons have moved to their real positions', body, footer: foot, onClose: () => releaseSaving() });
  foot.querySelector('[data-a=ok]').addEventListener('click', () => m.close());
  const saved = (f) => { if (f) app.toast(`Saved ${f}`, 'success', 5000); };
  foot.querySelector('[data-a=copy]')?.addEventListener('click', () => saved(downloadBackup()));
  foot.querySelector('[data-a=first]')?.addEventListener('click', () => saved(downloadBackup(true)));
}
