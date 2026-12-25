// The one plain message shown after a scenario saved with older positions (the moons, or the asteroids, dwarf planets
// and comets, not yet where NASA JPL has them) has been brought up to date, or after one that an earlier version of this
// tool had upgraded with mistakes has been put right (src/sim/migrate.js): what changed in it, what did not, and where the
// scenario as it was is kept. The lists themselves are worded in src/ui/upgradeList.js.
//
// The message counts as seen when it has been closed, not when it has been shown: until then it comes back with the
// page. Afterwards it can be looked up again: "What the last upgrade changed…" in the scenario's menu.
import { openModal, h } from '../modal.js';
import { esc } from '../format.js';
import {
  readBackup, readFirstBackup, readBeforeStops, positionNoticeShown, markPositionNoticeShown, downloadText, oldCopyName, fileStem,
  rememberUpgrade, lastUpgrade, upgradeSeen,
} from '../../sim/migrate.js';
import { releaseSaving } from '../../sim/scenario.js';
import { store } from '../../sim/store.js';
import { KEEP_BEFORE } from '../../sim/storyRules.js';
import { upgradeList, upgradeText, sections, departuresSentence, ownSentence, smallSentence } from '../upgradeList.js';

/** Plain text as HTML, with the dates set so that they stay in one piece. */
const html = (text) => esc(text).replace(/\d{4}-\d\d-\d\d \d\d:\d\d UTC/g, '<span class="mono">$&</span>');
/** Lines on screen about one event; the saved list has them all. */
const LINES = 4;
const about = (lines = []) => [...lines.slice(0, LINES).map(html), ...(lines.length > LINES ? [`…and ${lines.length - LINES} more, all in the saved list.`] : [])].map((line) => `<div class="muted small">${line}</div>`).join('');
const items = (rows) => `<ul>${rows.map((r) => `<li><b>${esc(r.who)}</b>${html(r.text)}${about(r.about)}</li>`).join('')}</ul>`;
/** Up to this many lines in all, the lists stand open; beyond it only their headings show, and each opens with a click. */
const SHORT = 8;
const lineCount = (rows) => rows.reduce((n, r) => n + 1 + Math.min(LINES + 1, r.about?.length ?? 0), 0);
const plural = (n, one, many) => (n === 1 ? one : many);
const inWords = (date) => new Date(date).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' });

const SMALL = 'asteroids, dwarf planets and comets', BOTH = 'moons, asteroids, dwarf planets and comets';
/** Why the worlds were moved, and how well the new places are known (folded away in the message). */
const explanation = (both) => `<details class="fold" data-f="why"><summary>Why they were moved, and how well the new places are known</summary>
    ${both ? '<p>Until now most moons slowly drifted away from their true places: by 2026 Europa was drawn on the wrong side of Jupiter. Now 24 of the 28 moons stay within 0.65° of NASA JPL\'s positions for as long as JPL has them: from 1900 to 2300, but for Saturn\'s moons only to 2249, for Neptune\'s and Pluto\'s to 2199 and for Himalia to 2198. The moons that keep one face to their planet do so on every date. Four are looser: Ariel up to 1.2°, Himalia 2.4°, Hyperion 4.5° and Nereid, briefly, 13°.</p>' : ''}
    <p>Until now each asteroid, dwarf planet and comet kept for ever to the path it was on in 2026, and the further a story was from today, the further it was from its true place. Now they follow NASA JPL's own orbits from 1900 to 2300. Click any world: the line “Position:” says how far it can be trusted on the date shown.</p></details>`;

/** The first words of the message, and its title: { title, text }. */
function opening({ from, list, both, shown, fromStorage, recall }) {
  const worlds = both ? BOTH : SMALL, n = list.restored.length;
  const mended = n ? `<b>An earlier version of this tool had shortened ${plural(n, 'one stop', `${n} stops`)} in this story to nothing</b>` : '';
  const restored = n ? `${plural(n, 'It has', 'They have')} the old length again, and the trips after ${plural(n, 'it', 'them')} were worked out again:</p>${items(list.restored)}` : '';
  const left = list.left.length ? `<p>Left as ${plural(list.left.length, 'it is, because you have changed this stop yourself', 'they are, because you have changed these stops yourself')} since:</p>${items(list.left)}` : '';
  if (recall) {
    return { title: 'What the last upgrade changed', text: `<p>In “${esc(recall.name ?? '')}”, on ${esc(inWords(recall.at))}, when ${from >= 3 && n ? 'stops that an earlier version of this tool had shortened were put right' : `the ${worlds} had been moved to their real places`}. In the lists, “was” gives the date from before the correction.</p>${n ? `<p>${mended}. ${restored}` : ''}${left}` };
  }
  if (from >= 3 && n) {
    return {
      title: plural(n, 'One stop in your story has been put right', `${n} stops in your story have been put right`),
      text: `<p>${mended}, when it moved the ${SMALL} to their real places. It told you that no departure had moved, and that was wrong. ${restored}${left}<p>Here is everything that correction changed in your story, this time complete, from the dates before it to the dates now:</p>`,
    };
  }
  if (from >= 3) {
    return { title: 'What moving the small worlds changed in your story', text: `<p>An earlier version of this tool moved the ${SMALL} to their real places, but its message to you left things out. <b>Nothing in your story is changed now.</b> Here is the complete list, from the dates before that correction to the dates now:</p>${left}` };
  }
  const also = n ? `<p>${mended}, at an earlier correction. ${restored}${left}` : left;
  return {
    title: both ? 'The moons and the small worlds have moved to their real positions' : 'The asteroids, dwarf planets and comets have moved to their real positions',
    text: (shown
      ? `<p>${fromStorage ? 'This scenario was last saved by an older copy of the tool' : 'This story was saved by an older copy of the tool'}, which has the ${worlds} in their old places. They have been put where NASA JPL has them${list.any ? ', and this is what changed in your story:' : '.'}</p>`
      : `<p>The ${worlds} now stand where NASA JPL has them. In March 2187, for example, Ceres was drawn 88 million km from its true place. ${list.any ? 'This is what it changed in your story:' : ''}</p>`) + also,
  };
}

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
 *     `fileName` is optional. Without `original`, the copy in this browser's storage is offered for an autosave, and
 *     nothing for an import.
 * @param {{recall?:{name:string, at:string}|null}} [o] recall: the message is looked up again (see showLastUpgrade)
 */
export function showMoonNotice(app, report, { recall = null } = {}) {
  if (!report) return;
  const list = upgradeList(report), from = report.from ?? 1;
  const fromStorage = report.source === 'autosave';
  const both = !(from >= 2); // the moons too, or only the small worlds
  const shown = positionNoticeShown(from);
  // the old text exists only in memory and in the storage it is about to leave
  const unsafe = !recall && fromStorage && report.copyStored === false;

  // Whatever changed in the user's own things is named, every time. Only an upgrade that changed nothing of theirs is
  // told in one passing line.
  if (!recall && !unsafe && !list.any && (shown || !report.touched)) {
    if (!fromStorage) return;
    const worlds = both ? BOTH : SMALL;
    app.toast(shown
      ? `This scenario was last saved by an older copy of the tool. Its ${worlds} have been put back in their true places. Nothing in your trips changed.`
      : `The ${worlds} now sit where NASA JPL says they are. None of your saved trips was affected. Your scenario as it was is kept: click the scenario's name at the top, then Download the copy from before the positions were corrected.`, 'info', 10000);
    markPositionNoticeShown(from);
    return;
  }
  // (an autosave's lists were remembered when it was loaded, before the new dates were saved)
  const name = recall?.name ?? store.get().scenarioName;
  if (!recall && !fromStorage && list.any) rememberUpgrade(report, { name });

  // ---- the story as it was
  const kept = fromStorage && !report.original ? readBackup() : null;
  const original = report.original?.text != null ? report.original : kept != null
    ? { text: kept, label: from >= 3 && !unsafe ? 'your story as it was before the positions were corrected, with the old dates, as a file' : 'your story exactly as it was before this change, as a file' } : null;
  const first = original && !report.original && fromStorage && from < 3 ? readFirstBackup() : null;
  const justNow = fromStorage && !unsafe && from >= 3 && list.restored.length ? readBeforeStops() : null;
  // (the story file's code also puts the text among the earlier copies when the correction changed something in it)
  const alsoCopy = typeof indexedDB !== 'undefined' && from < 3 && (report.changes?.length || report.moved?.length)
    ? `. It is also among the earlier copies (click the scenario's name at the top, then Go back to an earlier copy…), where the newest ${KEEP_BEFORE} of its kind stay` : '';
  const where = report.original || !original ? ''
    : from >= 3 ? `This browser keeps it: click <b>the scenario's name at the top</b>.${justNow != null ? ' <b>…and as it was just before</b> gives you the story with the shortened stops, exactly as it was before they were put right; that copy is kept until the next time.' : ''}`
      : first == null ? "This browser keeps the old copy for good (click <b>the scenario's name at the top</b>): the app never deletes or replaces it."
        : `This browser keeps the old copy (click <b>the scenario's name at the top</b>) until the next time an older story has to be corrected here; then a newer one takes its place${alsoCopy}. The copy from before the very first correction is kept for good: the app never deletes or replaces that one.`;
  const record = list.datesMoved || list.moved.length
    ? ` ${original ? 'It is only a record of the old dates' : 'The old dates are not kept in this version'}: trips are always worked out with the corrected positions, so opening or importing an old copy gives the new dates again. <b>Save this list</b> puts the old and the new dates side by side in a text file.`
    : '';
  const warning = unsafe
    ? `<p class="msg err"><b>The browser's storage is full, so a copy of your scenario as it was could not be kept in it.</b> Save it as a file now with <b>Download the old copy</b>. Nothing has been written over it yet; once this message is closed, the corrected version replaces it and the old one cannot be got back.</p>` : '';
  const oldStory = original || record
    ? `<details class="fold" data-f="old"><summary>Your story as it was, and the old dates</summary><p>${`${original && !unsafe ? `<b>Download the old copy</b> gives you ${esc(original.label)}.` : ''}${record}`.trim()}</p>${where && !unsafe ? `<p>${where}</p>` : ''}</details>` : '';

  // ---- what changed: what needs a look first, then the rest; each list under a heading that says how many
  const words = opening({ from, list, both, shown, fromStorage, recall }), parts = sections(list, report), small = smallSentence(list);
  const open = parts.reduce((n, s) => n + lineCount(s.rows), 0) <= SHORT;
  const fold = (s) => `<details class="fold${s.check ? ' check' : ''}" data-f="${s.id}"${open ? ' open' : ''}><summary>${esc(s.title)}</summary><p class="muted small">${esc(s.intro)}</p>${items(s.rows)}</details>`;
  const body = h(`<div class="moon-notice">
    ${warning}
    ${words.text}
    <div class="folds">${parts.map(fold).join('')}</div>
    ${list.arrivals.length || list.departures.length ? `<p class="muted small" data-f="departures-note">${esc(departuresSentence(list))}</p>` : ''}
    ${list.own.length ? `<p class="muted small" data-f="own">${esc(ownSentence(list))}</p>` : ''}
    ${small ? `<p class="muted small" data-f="small">${esc(small)}</p>` : ''}
    ${!list.any && report.touched ? `<p>${plural(report.touched, 'Your one trip to or from one of these worlds was', `Your ${report.touched} trips to or from these worlds were`)} checked again. No arrival time changed.</p>` : ''}
    ${list.datesMoved && !list.events.length ? '<p class="muted small" data-f="events-advice">Story events are never moved. If one of them belongs to an arrival or a departure listed here, check its date.</p>' : ''}
    ${list.events.length ? '<p class="muted small" data-f="events-advice">Other story events were not moved either. If one of them belongs to a date listed here, check it.</p>' : ''}
    ${shown || recall || from >= 3 ? '' : explanation(both)}
    ${oldStory}
  </div>`);
  const button = (a, label, title, primary = false) => `<button class="btn${primary ? ' primary' : ''}" data-a="${a}" title="${esc(title)}">${label}</button>`;
  const foot = h(`<div class="btn-row">${list.any ? button('list', 'Save this list', 'The old and the new dates side by side, as a plain text file') : ''}${
    original ? button('copy', 'Download the old copy', 'Save the story as it was, as a file', unsafe) : ''}${
    justNow != null ? button('now', '…and as it was just before', 'The story with the shortened stops, exactly as it was before they were put right') : ''}${
    first != null ? button('first', '…and the first copy', 'Your scenario has been corrected before. This is the copy from before the very first time.') : ''}<span class="spacer"></span>${button('ok', 'OK', 'Close', !unsafe)}</div>`);
  // Only now that it is closed has the message been seen. Saving, held back while the old text had no safe copy
  // (scenario.js), goes on too, however the message is closed: it has said so.
  const onClose = () => {
    releaseSaving();
    if (recall) return;
    if (fromStorage) markPositionNoticeShown(from);
    if (unsafe && list.any) rememberUpgrade({ ...report, copyStored: true }, { name, seen: true }); else upgradeSeen();
  };
  const m = openModal({ title: words.title, body, footer: foot, onClose });
  foot.querySelector('[data-a=ok]').addEventListener('click', () => m.close());
  const saved = (f) => { if (f) app.toast(`Saved ${f}`, 'success', 5000); };
  const on = (a, fn) => foot.querySelector(`[data-a=${a}]`)?.addEventListener('click', () => saved(fn()));
  on('list', () => downloadText(`${fileStem(name)}-old-and-new-dates.txt`, `\ufeff${upgradeText(report, { name, writtenAt: inWords(Date.now()) })}`, 'text/plain;charset=utf-8'));
  on('copy', () => downloadText(original.fileName ?? oldCopyName(original.text), original.text));
  on('now', () => downloadText(`${fileStem(name)}-before-stops-were-put-right.json`, justNow));
  on('first', () => downloadText(oldCopyName(first, true), first));
}

/** The message that has not been closed yet, from an earlier visit or another tab (called on opening). */
export function showUnseenUpgrade(app) {
  const last = lastUpgrade();
  if (last && !last.seen) showMoonNotice(app, last.report);
}
/** "What the last upgrade changed…" in the scenario's menu */
export function showLastUpgrade(app) {
  const last = lastUpgrade();
  if (last) showMoonNotice(app, last.report, { recall: { name: last.name, at: last.at } });
}
