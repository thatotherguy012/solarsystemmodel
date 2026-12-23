// The one plain message shown after a scenario saved with older positions (the moons, or the asteroids, dwarf planets
// and comets, not yet where NASA JPL has them) has been brought up to date (src/sim/migrate.js): what changed in it, what
// did not, and where the scenario as it was is kept. The lists themselves are worded in src/ui/upgradeList.js.
import { openModal, h } from '../modal.js';
import { esc } from '../format.js';
import {
  readBackup, readFirstBackup, positionNoticeShown, markPositionNoticeShown, downloadText, oldCopyName, fileStem,
} from '../../sim/migrate.js';
import { releaseSaving } from '../../sim/scenario.js';
import { store } from '../../sim/store.js';
import { KEEP_BEFORE } from '../../sim/storyRules.js';
import { upgradeList, upgradeText, departuresIntro, departuresSentence, smallSentence } from '../upgradeList.js';

/** Plain text as HTML, with the dates set so that they line up. */
const html = (text) => esc(text).replace(/\d{4}-\d\d-\d\d \d\d:\d\d UTC/g, '<span class="mono">$&</span>');
/** Lines on screen about one event; the saved list has them all. */
const LINES = 4;
const about = (lines = []) => [...lines.slice(0, LINES).map(html), ...(lines.length > LINES ? [`…and ${lines.length - LINES} more, all in the saved list.`] : [])].map((line) => `<div class="muted small">${line}</div>`).join('');
const items = (rows) => `<ul>${rows.map((r) => `<li><b>${esc(r.who)}</b>${html(r.text)}${about(r.about)}</li>`).join('')}</ul>`;
const plural = (n, one, many) => (n === 1 ? one : many);

/**
 * Show what an upgrade changed.
 * @param {Object} app
 * @param {Object|null} report what migrateScenario returned (from, changes, kept, moved, resized, events, touched), and:
 *   source: 'autosave' (the story found in this browser) or 'import' (any story that was opened or imported);
 *   copyStored: false when the browser's storage had no room for the copy of the story as it was (nothing has been
 *     written over it yet: see scenario.js);
 *   original: the story as it was, when the caller has it: { text, label, fileName }. "Download the old copy" then hands
 *     over exactly this text, and the message says what it is in the words of `label`, which finish the sentence "Download
 *     the old copy gives you ...", for example: 'the file “Book 2.solarsystem.json” as it was before it was opened here'.
 *     `fileName` is optional. Without `original`, the copy in this browser's storage is offered for an autosave, and nothing for an import.
 */
export function showMoonNotice(app, report) {
  if (!report) return;
  const list = upgradeList(report);
  const fromStorage = report.source === 'autosave';
  const both = !(report.from >= 2); // the moons too, or only the small worlds
  const shown = positionNoticeShown(report.from);
  const worlds = both ? 'moons, asteroids, dwarf planets and comets' : 'asteroids, dwarf planets and comets';
  // the old text exists only in memory and in the storage it is about to leave
  const unsafe = fromStorage && report.copyStored === false;

  // Whatever changed in the user's own things is named, every time. Only an upgrade that changed nothing of theirs is
  // told in one passing line.
  if (!unsafe && !list.any && (shown || !report.touched)) {
    if (!fromStorage) return;
    app.toast(shown
      ? `This scenario was last saved by an older copy of the tool. Its ${worlds} have been put back in their true places. Nothing in your trips changed.`
      : `The ${worlds} now sit where NASA JPL says they are. None of your saved trips was affected. Your scenario as it was is kept: Scenario ▾, Download the copy from before the positions were corrected.`, 'info', 10000);
    markPositionNoticeShown(report.from);
    return;
  }
  if (fromStorage) markPositionNoticeShown(report.from);

  // ---- the story as it was
  const kept = fromStorage && !report.original ? readBackup() : null;
  const original = report.original ?? (kept != null ? { text: kept, label: 'your story exactly as it was before this change, as a file' } : null);
  const first = !report.original && fromStorage ? readFirstBackup() : null;
  // (the story file's code also puts the text among the earlier copies when the correction changed something in it)
  const alsoCopy = typeof indexedDB !== 'undefined' && (report.changes?.length || report.moved?.length)
    ? `. It is also among the earlier copies (Scenario ▾, Go back to an earlier copy…), where the newest ${KEEP_BEFORE} of its kind stay` : '';
  const where = report.original || !original ? ''
    : first == null ? 'This browser keeps the old copy for good, under <b>Scenario ▾</b>: the app never deletes or replaces it.'
      : `This browser keeps the old copy under <b>Scenario ▾</b> until the next time an older story has to be corrected here; then a newer one takes its place${alsoCopy}. The copy from before the very first correction is kept for good: the app never deletes or replaces that one.`;
  const record = list.datesMoved || list.moved.length
    ? ` ${original ? 'It is only a record of the old dates' : 'The old dates are not kept in this version'}: trips are always worked out with the corrected positions, so opening or importing an old copy gives the new dates again. <b>Save this list</b> puts the old and the new dates side by side in a text file.`
    : '';
  const backup = unsafe
    ? `<p class="msg err"><b>The browser's storage is full, so a copy of your scenario as it was could not be kept in it.</b> Save it as a file now with <b>Download the old copy</b>. Nothing has been written over it yet; once this message is closed, the corrected version replaces it and the old one cannot be got back.</p>${record ? `<p class="muted small">${record.trim()}</p>` : ''}`
    : original || record
      ? `<p class="muted small">${`${original ? `<b>Download the old copy</b> gives you ${esc(original.label)}.` : ''}${record}`.trim()}</p>${where ? `<p class="muted small">${where}</p>` : ''}`
      : '';

  // ---- what changed
  const n = list.arrivals.length, d = list.departures.length;
  const small = smallSentence(list);
  const why = shown
    ? `<p>${fromStorage ? 'This scenario was last saved by an older copy of the tool' : 'This story was saved by an older copy of the tool'}, which has the ${worlds} in their old places. They have been put where NASA JPL has them${list.any ? ', and this is what changed in your story' : ''}.</p>`
    : `${both ? '<p>This version corrects where the moons are. Until now most moons slowly drifted away from their true places: by 2026 Europa was drawn on the wrong side of Jupiter. Now 24 of the 28 moons stay within 0.65° of NASA JPL\'s positions for as long as JPL has them: from 1900 to 2300, but for Saturn\'s moons only to 2249, for Neptune\'s and Pluto\'s to 2199 and for Himalia to 2198. The moons that keep one face to their planet do so on every date. Four are looser: Ariel up to 1.2°, Himalia 2.4°, Hyperion 4.5° and Nereid, briefly, 13°.</p>' : ''}
    <p>${both ? 'It also' : 'This version'} corrects where the asteroids, dwarf planets and comets are. Until now each kept for ever to the path it was on in 2026, and the further a story was from today, the further it was from its true place: in March 2187 Ceres was drawn 88 million km away from it. Now they follow NASA JPL's own orbits from 1900 to 2300. Click any world: the line “Position:” says how far it can be trusted on the date shown.</p>`;
  const body = h(`<div class="moon-notice">
    ${why}
    ${backup}
    ${n ? `<p>${plural(n, 'One saved trip was', `${n} saved trips were`)} worked out again, because a world on the way is now somewhere else:</p>${items(list.arrivals)}` : ''}
    ${d ? `<p>${esc(departuresIntro(report))}</p>${items(list.departures)}` : ''}
    ${n || d ? `<p class="muted small" data-f="departures">${esc(departuresSentence(list))}</p>` : ''}
    ${list.broken.length ? `<p>${plural(list.broken.length, 'This trip has', 'These trips have')} a fixed arrival date that is now earlier than the departure. ${plural(list.broken.length, 'It needs', 'They need')} a later arrival (select the ship, Edit):</p>${items(list.broken)}` : ''}
    ${list.kept.length
      ? `<p>${plural(list.kept.length, 'This trip keeps its dates, but it now starts or ends at a world that is', 'These trips keep their dates, but each now starts or ends at a world that is')} in its corrected place, so the path, the speeds and the burns shown for ${plural(list.kept.length, 'it', 'them')} have changed:</p>${items(list.kept)}`
      : ''}
    ${list.moved.length ? `<p>${plural(list.moved.length, 'A recorded course change or engine cut lay', 'Recorded course changes or engine cuts lay')} on the way to one of these worlds. The point where it happened has moved too:</p>${items(list.moved)}` : ''}
    ${small ? `<p data-f="small">${esc(small)}</p>` : ''}
    ${!list.any && report.touched ? `<p>${plural(report.touched, 'Your one trip to or from one of these worlds was', `Your ${report.touched} trips to or from these worlds were`)} checked again. No arrival time changed.</p>` : ''}
    ${list.resized.length ? `<p>Seven dwarf planets also have their measured sizes now (Eris, Makemake, Haumea, Gonggong, Quaoar, Sedna, Orcus: all smaller than before). Nothing of yours was rewritten for that, but ${plural(list.resized.length, 'this object is', 'these objects are')} at one of them: a station keeps its orbit and is now higher above the smaller world, and a coasting trip there ends with a different burn.</p>${items(list.resized)}` : ''}
    ${list.datesMoved ? '<p data-f="events-advice">Story events are never moved. If one of them marks an arrival or a departure listed here, check its date.</p>' : ''}
    ${list.events.length ? `<p>${plural(list.events.length, 'This event is', 'These events are')} within a day of a date that moved:</p>${items(list.events)}` : ''}
  </div>`);
  const foot = h(`<div class="btn-row">${list.any ? '<button class="btn" data-a="list" title="The old and the new dates side by side, as a plain text file">Save this list</button>' : ''}${
    original || unsafe ? `<button class="btn${unsafe ? ' primary' : ''}" data-a="copy" title="Save the story as it was before this change, as a file">Download the old copy</button>` : ''}${
    first != null ? '<button class="btn" data-a="first" title="Your scenario has been corrected before. This is the copy from before the very first time.">…and the first copy</button>' : ''}<span class="spacer"></span><button class="btn${unsafe ? '' : ' primary'}" data-a="ok">OK</button></div>`);
  // Saving is held back while the old text has no safe copy (scenario.js). It goes on once this message is closed,
  // however it is closed: the message has said so.
  const m = openModal({ title: both ? 'The moons and the small worlds have moved to their real positions' : 'The asteroids, dwarf planets and comets have moved to their real positions', body, footer: foot, onClose: () => releaseSaving() });
  foot.querySelector('[data-a=ok]').addEventListener('click', () => m.close());
  const saved = (f) => { if (f) app.toast(`Saved ${f}`, 'success', 5000); };
  const name = store.get().scenarioName;
  foot.querySelector('[data-a=list]')?.addEventListener('click', () => saved(downloadText(`${fileStem(name)}-old-and-new-dates.txt`, `\ufeff${upgradeText(report, { name, writtenAt: new Date().toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' }) })}`, 'text/plain;charset=utf-8')));
  foot.querySelector('[data-a=copy]')?.addEventListener('click', () => { if (original) saved(downloadText(original.fileName ?? oldCopyName(original.text), original.text)); });
  foot.querySelector('[data-a=first]')?.addEventListener('click', () => saved(downloadText(oldCopyName(first, true), first)));
}
