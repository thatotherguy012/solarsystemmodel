// What the user sees of the story file (src/sim/storyFile.js):
//   - a small label beside the scenario's name: the file's name and when it was last saved, or what is wrong;
//   - notices that stay until they are dealt with (a remembered file waiting for permission, a save that failed
//     anywhere, a file that was changed somewhere else). Nothing here is a passing toast or a console line;
//   - the dialogs: where the story is kept, which version to use, earlier copies, a stored text that cannot be read.
// Everything here is added by this file (no markup of its own in index.html beyond the Scenario menu's items), so
// that a new layout can move or restyle it in one place.
import '../styles-story-file.css';
import {
  storyFile, startStoryFile, saveToFile, pickStoryFile, adoptStoryFile, keepSaving, retrySave, answerQuestion, stopUsingFile,
  chooseFolder, listCopies, copyText, replaceStory, readStory,
} from '../sim/storyFile.js';
import { exportScenario, readDamaged, releaseDamaged } from '../sim/scenario.js';
import { copiesFolderName, KEEP_DAYS } from '../sim/storyRules.js';
import { store } from '../sim/store.js';
import { openModal, confirmModal, h } from './modal.js';
import { esc } from './format.js';
import { showMoonNotice } from './modals/moonNotice.js';

const pad = (n) => String(n).padStart(2, '0');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** "14:32" on this computer's clock. */
const clock = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
/** "Tuesday 22 December 2026" */
const longDay = (when) => { const d = new Date(when); return Number.isNaN(d.getTime()) ? 'an unknown day' : `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
/** "Tuesday 22 December 2026, 14:32" */
const longTime = (when) => { const d = new Date(when); return Number.isNaN(d.getTime()) ? 'an unknown time' : `${longDay(d)}, ${clock(d)}`; };
const counts = (s) => `${s.objects} object${s.objects === 1 ? '' : 's'}, ${s.events} event${s.events === 1 ? '' : 's'}`;

/** Hand a text to the user as a file download. */
function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return name;
}

/** Why a write to the file failed, in a sentence. */
function reasonText(problem) {
  switch (problem?.kind) {
    case 'permission': return 'The browser no longer allows this page to write to it.';
    case 'read-only': return 'The file is marked read-only. In Windows: right-click the file, choose Properties, and untick Read-only.';
    case 'in-use': return 'Another program has it open or is busy with it (an editor, a sync tool, a virus scanner). It is tried again with every change you make; if this message stays, close the other program.';
    case 'missing': return 'Its folder or drive cannot be found: unplugged, renamed or moved.';
    case 'disk-full': return 'The disk is full.';
    default: return problem?.message ? `The browser said: “${problem.message}”` : 'The browser gave no reason.';
  }
}

/**
 * @param {Object} app application facade (main.js)
 * @param {{status:string, raw?:string, reason?:string, errors?:string[], skipped?:string[], kept?:boolean}} stored
 *   what scenario.js found in the browser's storage on opening (loadStored)
 * @returns {{saveToFile:Function, openFile:Function, openCopies:Function, openAbout:Function}} the Scenario menu's actions
 */
export function initStoryFileUi(app, stored) {
  // ---------------------------------------------------------------- the label in the top bar
  const chip = document.createElement('button');
  chip.id = 'story-file-chip';
  chip.className = 'story-chip';
  chip.hidden = true;
  document.getElementById('scenario-name')?.after(chip);
  chip.addEventListener('click', () => {
    // notices that were put aside come back; with none to bring back, the dialog about where the story is kept
    if (hiddenNotices.size) { hiddenNotices.clear(); render(storyFile.get()); } else openAbout();
  });

  // ---------------------------------------------------------------- notices that stay
  const noticeBox = document.createElement('div');
  noticeBox.id = 'story-notices';
  noticeBox.className = 'story-notices';
  noticeBox.setAttribute('role', 'alert');
  document.body.appendChild(noticeBox);
  /** notices the user has put aside ("Not now"): they come back when the label is clicked or the trouble changes */
  const hiddenNotices = new Set();
  let lastNotices = '';

  const doExport = () => { try { app.toast(`Downloaded ${exportScenario()}`, 'success', 5000); } catch (err) { app.toast(`The download failed: ${err.message}`, 'error', 8000); } };

  /** The notices the present state calls for: [{ id, tone, html, actions: [{ label, primary, run }] }] */
  function noticesFor(s) {
    const out = [];
    const name = `<b>${esc(s.fileName ?? '')}</b>`;
    const later = (id) => ({ label: 'Not now', run: () => { hiddenNotices.add(id); render(storyFile.get()); } });
    if (s.status === 'waiting') {
      out.push({
        id: 'waiting', tone: 'warn',
        html: `<p><b>Your story file is waiting.</b> Your changes are kept in this browser as always, but they are not going into ${name} yet: the browser wants your say-so each time the tool is opened.</p>
          <p class="muted small">The browser will ask “Allow this site to edit ${esc(s.folderName ? `files in ${s.folderName}` : s.fileName)}?”. Choose <b>Allow</b>.</p>`,
        actions: [{ label: `Keep saving to ${s.fileName}`, primary: true, run: () => keepSaving() }, later('waiting')],
      });
    }
    if (s.status === 'refused') {
      out.push({
        id: 'refused', tone: 'bad',
        html: `<p><b>Not saving to ${esc(s.fileName ?? '')}.</b> The browser was not allowed to write to it. Nothing is lost: your changes are still kept in this browser, but not in the file.</p>
          <p class="muted small">Try again and choose <b>Allow</b> when the browser asks. If it does not ask again, close this tab and open the tool once more.</p>`,
        actions: [{ label: 'Try again', primary: true, run: () => keepSaving() }, { label: 'Download a copy', run: doExport }, { label: 'Stop using this file', run: () => stopUsingFile() }],
      });
    }
    if (s.status === 'failed' && s.fileProblem) {
      out.push({
        id: `failed:${s.fileProblem.kind}`, tone: 'bad',
        html: `<p><b>Your last changes did not reach ${esc(s.fileName ?? 'the file')}.</b> ${esc(reasonText(s.fileProblem))}</p>
          <p class="muted small">${s.browserProblem ? 'They are on screen only: download a copy now.' : 'They are still kept in this browser.'}</p>`,
        actions: [{ label: 'Try again', primary: true, run: () => retrySave() }, { label: 'Save to a different file…', run: () => api.saveToFile() }, { label: 'Download a copy', run: doExport }],
      });
    }
    if (s.status === 'question' && s.question) {
      const v = s.question.verdict;
      out.push({
        id: `question:${v}`, tone: 'warn',
        html: v === 'file-unreadable'
          ? `<p><b>${esc(s.fileName ?? 'The story file')} cannot be read as a story.</b> Nothing has been written over it, and your changes are still kept in this browser.</p>`
          : `<p><b>${esc(s.fileName ?? 'The story file')} on disk is not what this browser last saved there.</b> ${v === 'file-newer' ? 'It was changed somewhere else: on another computer, or in another browser.' : 'It was changed somewhere else, and the story in this browser has changed too.'} Nothing has been overwritten. Until you choose, your changes are kept in this browser only.</p>`,
        actions: [{ label: 'Choose which to use…', primary: true, run: () => openChoice() }],
      });
    }
    if (s.browserProblem) {
      const safe = s.status === 'saved' && s.fileName;
      out.push({
        id: 'browser', tone: safe ? 'warn' : 'bad',
        html: `<p><b>The browser's own storage did not take your last changes</b>${s.browserProblem.full ? ': it is full.' : s.browserProblem.message ? `. It said: “${esc(s.browserProblem.message)}”` : '.'}</p>
          <p>${safe ? `They are safe in ${name}, which is written separately.` : `They are on screen only. ${s.supported && !s.fileName ? 'Save them to a file of your own, or download a copy.' : 'Download a copy now.'}`}</p>`,
        actions: [
          ...(s.supported && !s.fileName ? [{ label: 'Save to a file…', primary: true, run: () => api.saveToFile() }] : []),
          { label: 'Download a copy', primary: !(s.supported && !s.fileName) && !safe, run: doExport },
          ...(safe ? [later('browser')] : []),
        ],
      });
    }
    if (s.otherTab) {
      out.push({
        id: 'other-tab', tone: 'warn',
        html: '<p><b>This story is also open in another tab or window</b>, which has just saved it. Whichever saves last wins, so make your changes in one of them only and close the other.</p>',
        actions: [{ label: 'Reload this tab', run: () => window.location.reload() }, { label: 'OK', run: () => { hiddenNotices.add('other-tab'); render(storyFile.get()); } }],
      });
    }
    return out;
  }

  function render(s) {
    // ---- the label
    const trouble = s.status === 'failed' || s.status === 'refused' || (s.browserProblem && !(s.status === 'saved' && s.fileName));
    const asking = s.status === 'waiting' || s.status === 'question';
    chip.classList.toggle('bad', !!trouble);
    chip.classList.toggle('warn', !trouble && asking);
    chip.classList.toggle('quiet', !trouble && !asking && !s.fileName);
    chip.hidden = !s.supported && !s.browserProblem;
    let text = 'In this browser only', title = 'Your story is kept inside this browser only. Click to keep it in a file of your own.';
    if (s.fileName) {
      const what = s.status === 'saved' ? (s.savedAt ? `saved ${clock(s.savedAt)}` : 'saved')
        : s.status === 'waiting' ? 'not saving yet' : s.status === 'question' ? 'needs your answer' : 'NOT saved';
      text = `${s.fileName} · ${what}`;
      title = s.status === 'saved' ? `Your story is written to ${s.fileName} after every change. Click for more.` : 'Click to see what to do.';
    } else if (s.browserProblem) { text = 'NOT saved'; title = 'The browser did not save your last changes. Click to see what to do.'; }
    if (chip.textContent !== text) chip.textContent = text;
    chip.title = title;

    // ---- the notices
    const notices = noticesFor(s);
    const live = new Set(notices.map((n) => n.id));
    for (const id of [...hiddenNotices]) if (!live.has(id)) hiddenNotices.delete(id); // the trouble went away: forget it was put aside
    const shown = notices.filter((n) => !hiddenNotices.has(n.id));
    const key = JSON.stringify(shown.map((n) => [n.id, n.html, n.actions.map((a) => a.label)]));
    if (key === lastNotices) return;
    lastNotices = key;
    noticeBox.replaceChildren(...shown.map((n) => {
      const card = h(`<div class="story-notice ${n.tone}" data-notice="${esc(n.id)}"><div class="story-notice-text">${n.html}</div><div class="story-notice-actions"></div></div>`);
      const row = card.querySelector('.story-notice-actions');
      for (const a of n.actions) {
        const b = document.createElement('button');
        b.className = `btn${a.primary ? ' primary' : ''}`;
        b.textContent = a.label;
        b.addEventListener('click', () => { a.run(); });
        row.appendChild(b);
      }
      return card;
    }));
  }

  // ---------------------------------------------------------------- the Scenario menu's items
  const menu = document.getElementById('scenario-menu');
  const renderMenu = (s) => {
    for (const act of ['file-save', 'file-open']) { const b = menu?.querySelector(`[data-act="${act}"]`); if (b) b.hidden = !s.supported; }
    const save = menu?.querySelector('[data-act="file-save"]');
    if (save) save.textContent = s.fileName ? 'Save to a different file…' : 'Save to a file…';
  };

  // ---------------------------------------------------------------- actions
  const afterLoad = (res, message) => {
    app.afterScenarioLoad();
    app.toast(message, 'success', 6000);
    if (res.skipped?.length) app.toast(`${res.skipped.length} thing${res.skipped.length === 1 ? '' : 's'} in it could not be read and ${res.skipped.length === 1 ? 'was' : 'were'} left out.`, 'error', 9000);
    showMoonNotice(app, res.report);
  };

  const api = {
    /** Scenario ▾ → Save to a file… */
    async saveToFile() {
      const res = await saveToFile();
      if (res.cancelled) return;
      const s = storyFile.get();
      if (!res.ok && res.message != null) { showProblem('No file could be chosen', `<p>The browser did not open its Save dialog, or refused the place chosen. It said: “${esc(res.message || '(nothing)')}”</p><p>Nothing was changed. Your story is still kept in this browser; <b>Scenario ▾, Download a copy</b> gives you a file in any case.</p>`); return; }
      if (res.ok) {
        app.toast(`Saved to ${s.fileName}. Every change is written there from now on.`, 'success', 7000);
        if (!res.remembered) app.toast('This browser could not remember the file for next time: choose it again with Scenario ▾, Open a story file…', 'error', 12000);
      }
    },
    /** Scenario ▾ → Open a story file… */
    async openFile() {
      const res = await pickStoryFile();
      if (res.cancelled) return;
      if (!res.ok) { showProblem('That file could not be opened', `<p>It is not a story this tool can read.</p><ul>${(res.errors ?? []).map((e) => `<li>${esc(e)}</li>`).join('')}</ul><p>Nothing was changed.</p>`); return; }
      const p = res.pick;
      const yes = await confirmModal('Open this story file?',
        `Open “${p.summary.name}” from ${p.name} (${counts(p.summary)}${p.summary.savedAt ? `, saved ${longTime(p.summary.savedAt)}` : ''}) in place of “${store.get().scenarioName}”? The story on screen is kept among the earlier copies first. From then on your changes are saved to that file; the browser may ask you to allow it.`, 'Open it');
      if (!yes) return;
      const done = await adoptStoryFile(p, `“${store.get().scenarioName}”, before ${p.name} was opened in its place`);
      if (!done.ok) { showProblem('That file could not be opened', `<ul>${(done.errors ?? []).map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`); return; }
      afterLoad(done, done.mayWrite ? `Opened ${p.name}. Your changes are saved to it from now on.` : `Opened ${p.name}.`);
    },
    /** Scenario ▾ → Go back to an earlier copy… */
    openCopies: () => openCopies(),
    openAbout: () => openAbout(),
  };

  function showProblem(title, html) {
    const foot = h('<div class="btn-row"><span class="spacer"></span><button class="btn primary" data-a="ok">OK</button></div>');
    const m = openModal({ title, body: h(`<div class="story-dialog">${html}</div>`), footer: foot });
    foot.querySelector('[data-a=ok]').addEventListener('click', () => m.close());
  }

  // ---------------------------------------------------------------- "which do you want to use?"
  function openChoice() {
    const s = storyFile.get();
    const q = s.question;
    if (!q) return;
    const unreadable = q.verdict === 'file-unreadable';
    const side = (title, sum, extra) => `<div class="story-side"><div class="section-title">${title}</div>
      <dl class="kv"><dt>Name</dt><dd>${esc(sum.name || '(none)')}</dd><dt>Holds</dt><dd>${counts(sum)}</dd><dt>Saved</dt><dd>${sum.savedAt ? esc(longTime(sum.savedAt)) : 'not known'}</dd>${extra}</dl></div>`;
    const body = h(`<div class="story-dialog">
      ${unreadable
        ? `<p><b>${esc(s.fileName)}</b> does not hold a story this tool can read: it may be damaged, or not a story file at all. Nothing has been written over it.</p>`
        : `<p><b>${esc(s.fileName)}</b> on disk is not what this browser last saved there${q.verdict === 'file-newer' ? ': it was changed somewhere else, and this browser\'s copy has not changed since' : ', and this browser\'s copy has changed too'}. Choose which one to go on with.</p>
           <div class="story-sides">${side('The file on disk', q.file, `<dt>File changed</dt><dd>${esc(longTime(q.file.modified))}</dd>`)}${side('This browser\'s copy', q.browser, '')}</div>`}
      <p class="muted small">Whichever you do not choose is not thrown away: it is kept among the earlier copies (Scenario ▾, Go back to an earlier copy…).</p>
    </div>`);
    const foot = h(`<div class="btn-row"><button class="btn" data-a="later">Decide later</button><span class="spacer"></span>${
      unreadable
        ? '<button class="btn" data-a="text">Download the file\'s text</button><button class="btn" data-a="stop">Stop using this file</button><button class="btn primary" data-a="browser">Replace the file with this browser\'s copy</button>'
        : `<button class="btn${q.verdict === 'file-newer' ? '' : ' primary'}" data-a="browser">Use this browser's copy</button><button class="btn${q.verdict === 'file-newer' ? ' primary' : ''}" data-a="file">Use the file</button>`}</div>`);
    const m = openModal({ title: unreadable ? 'The story file cannot be read' : 'Two versions of your story', body, footer: foot, className: 'story-modal' });
    foot.querySelector('[data-a=later]').addEventListener('click', () => m.close());
    foot.querySelector('[data-a=text]')?.addEventListener('click', () => app.toast(`Downloaded ${download(`${s.fileName}.unreadable.txt`, q.file.text)}`, 'success', 5000));
    foot.querySelector('[data-a=stop]')?.addEventListener('click', async () => { await stopUsingFile(); m.close(); });
    foot.querySelector('[data-a=browser]').addEventListener('click', async () => {
      const res = await answerQuestion('browser');
      m.close();
      if (res.ok) app.toast(`${s.fileName} now holds this browser's copy. What the file held before is among the earlier copies.`, 'success', 8000);
    });
    foot.querySelector('[data-a=file]')?.addEventListener('click', async () => {
      const res = await answerQuestion('file');
      m.close();
      if (res.ok) afterLoad(res, `Now using the story from ${s.fileName}. What this browser had is among the earlier copies.`);
      else showProblem('The file could not be used', `<ul>${(res.errors ?? []).map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`);
    });
  }

  // ---------------------------------------------------------------- "go back to an earlier copy"
  async function openCopies(opts = {}) {
    const s = storyFile.get();
    const list = await listCopies();
    const label = (c) => (c.kind === 'day' ? `${longDay(`${c.day}T12:00:00`)}` : c.kind === 'damaged' ? `Text that could not be read, found ${longTime(c.at)}` : `${longTime(c.at)}`);
    const sub = (c) => (c.kind === 'day' ? `as you left it that day · ${counts(c)}` : c.kind === 'damaged' ? esc(c.label) : `${esc(c.label)} · ${counts(c)}`);
    const where = (c) => (c.where === 'both' ? 'in this browser and in the folder' : c.where === 'folder' ? 'in the folder' : 'in this browser');
    const body = h(`<div class="story-dialog">
      <p>The tool keeps a copy of your story for each day on which it changed (the ${KEEP_DAYS} most recent such days), and one whenever a story is about to be replaced. Opening a copy puts it on screen in place of the present story, which is itself kept as a copy first.</p>
      ${list.length ? `<ul class="story-copies">${list.map((c, i) => `<li data-i="${i}"><div><b>${esc(label(c))}</b><div class="muted small">${sub(c)}${c.name && c.kind !== 'damaged' ? ` · “${esc(c.name)}”` : ''} · kept ${where(c)}</div></div>
        <span class="story-copy-actions">${c.kind === 'damaged' ? '' : '<button class="btn small primary" data-a="open">Open</button>'}<button class="btn small" data-a="download">Download</button></span></li>`).join('')}</ul>`
        : `<p class="msg info">${s.copies ? 'There are no earlier copies yet. The first is made the next time the story changes.' : 'This browser is not letting the tool keep copies (its database is switched off, as in some private windows). Use Scenario ▾, Download a copy, to keep copies yourself.'}</p>`}
      <p class="muted small">${s.folderName ? `The copies are also written as ordinary files in “${esc(copiesFolderName(s.fileName))}”, beside your story file.` : 'The copies are kept inside this browser. Clearing the browser\'s data deletes them; your story file is not affected by that.'}</p>
    </div>`);
    const foot = h('<div class="btn-row"><span class="spacer"></span><button class="btn" data-a="close">Close</button></div>');
    const m = openModal({ title: 'Go back to an earlier copy', body, footer: foot, className: 'story-modal', onClose: opts.onClose });
    foot.querySelector('[data-a=close]').addEventListener('click', () => m.close());
    body.addEventListener('click', async (ev) => {
      const b = ev.target.closest('button[data-a]');
      const c = list[Number(ev.target.closest('li[data-i]')?.dataset.i)];
      if (!b || !c) return;
      const text = await copyText(c);
      if (text == null) { app.toast('That copy cannot be read any more.', 'error', 6000); return; }
      if (b.dataset.a === 'download') {
        const base = (s.fileName ?? store.get().scenarioName ?? 'story').replace(/\.solarsystem\.json$|\.json$/i, '').replace(/[\\/:*?"<>|]+/g, '-');
        app.toast(`Downloaded ${download(c.kind === 'damaged' ? `${base} unreadable text.txt` : `${base} ${c.kind === 'day' ? c.day : `before ${c.at.slice(0, 19).replace(/[T:]/g, '-')}`}.solarsystem.json`, text)}`, 'success', 5000);
        return;
      }
      const what = c.kind === 'day' ? `the copy of ${longDay(`${c.day}T12:00:00`)}` : `the copy of ${longTime(c.at)}`;
      if (!(await confirmModal('Go back to this copy?', `Put ${what} on screen (${counts(c)}) in place of “${store.get().scenarioName}”? The story as it is now is kept as a copy first, so you can come back to it from this same list.`, 'Go back to it'))) return;
      const res = await replaceStory(text, `Before going back to ${what}`);
      if (!res.ok) { showProblem('That copy could not be opened', `<ul>${(res.errors ?? []).map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`); return; }
      m.close();
      afterLoad(res, `Went back to ${what}. The story as it was a moment ago is kept too: Scenario ▾, Go back to an earlier copy…`);
    });
  }

  // ---------------------------------------------------------------- "where your story is kept"
  function openAbout() {
    const s = storyFile.get();
    const body = h(`<div class="story-dialog">
      ${s.fileName
        ? `<p>Your story is kept in the file <b>${esc(s.fileName)}</b>${s.status === 'saved' ? `, written after every change${s.savedAt ? ` (last at ${clock(s.savedAt)})` : ''}` : ''}, and also inside this browser.</p>
           ${s.status !== 'saved' ? `<p class="msg warn">Just now the file is <b>not</b> being written: ${s.status === 'waiting' ? 'the browser wants your say-so again.' : s.status === 'question' ? 'it holds a different version of the story, and you have to choose.' : s.status === 'refused' ? 'the browser was not allowed to.' : esc(reasonText(s.fileProblem))}</p>` : ''}
           <p class="muted small">To work on another computer, copy that file across and choose Scenario ▾, Open a story file… there. Each time the tool is opened, the browser asks once whether it may go on writing to the file: choose Allow.</p>`
        : s.supported
          ? `<p>Your story is kept <b>inside this browser only</b>. It is safe from day to day, but clearing the browser's data, or a full or damaged browser store, can take it away.</p>
             <p>Choose <b>Save to a file…</b> to keep it in a file of your own as well. Every change is then written to that file, and the file can be copied, backed up or taken to another computer.</p>`
          : `<p>Your story is kept <b>inside this browser only</b>. This browser cannot write straight to a file of yours (Microsoft Edge and Google Chrome can). Use <b>Download a copy</b> regularly to keep a copy you control.</p>`}
      <p class="muted small">${s.folderName ? `Earlier copies of the story are kept in this browser and as files in “${esc(copiesFolderName(s.fileName))}”, beside the story file.` : s.copies ? 'Earlier copies of the story (one for each day it changed) are kept inside this browser.' : 'This browser is not letting the tool keep earlier copies.'}</p>
    </div>`);
    const foot = h(`<div class="btn-row story-about-actions">
      ${s.supported ? `<button class="btn${s.fileName ? '' : ' primary'}" data-a="save">${s.fileName ? 'Save to a different file…' : 'Save to a file…'}</button><button class="btn" data-a="open">Open a story file…</button>` : ''}
      ${s.fileName && s.status !== 'saved' ? '<button class="btn primary" data-a="retry">Try again</button>' : ''}
      ${s.fileName && s.folders && !s.folderName && s.status === 'saved' ? '<button class="btn" data-a="folder" title="Choose the folder your story file is in. The earlier copies are then also written there as ordinary files.">Keep the earlier copies in its folder too…</button>' : ''}
      <button class="btn" data-a="copies">Earlier copies…</button><button class="btn" data-a="download">Download a copy</button>
      ${s.fileName ? '<button class="btn danger" data-a="stop">Stop saving to this file</button>' : ''}
      <span class="spacer"></span><button class="btn" data-a="close">Close</button></div>`);
    const m = openModal({ title: 'Where your story is kept', body, footer: foot, className: 'story-modal' });
    const on = (a, fn) => foot.querySelector(`[data-a=${a}]`)?.addEventListener('click', fn);
    on('close', () => m.close());
    on('save', () => { m.close(); api.saveToFile(); });
    on('open', () => { m.close(); api.openFile(); });
    on('retry', () => { m.close(); if (s.status === 'question') openChoice(); else retrySave(); });
    on('copies', () => { m.close(); openCopies(); });
    on('download', doExport);
    on('stop', async () => {
      if (!(await confirmModal('Stop saving to this file?', `The tool will stop writing to ${s.fileName}. The file itself stays where it is, and your story goes on being kept in this browser.`, 'Stop'))) return;
      await stopUsingFile();
      m.close();
    });
    on('folder', async () => {
      const res = await chooseFolder();
      if (res.cancelled) return;
      m.close();
      if (res.ok) app.toast(`Earlier copies are now also written to “${copiesFolderName(s.fileName)}”, beside ${s.fileName}.`, 'success', 8000);
      else if (res.reason === 'not-the-folder') showProblem('That is not the story file\'s folder', `<p>The folder you chose does not hold <b>${esc(s.fileName)}</b>. Choose the folder the story file itself is in. (The browser does not let a page write in a whole Documents, Desktop or Downloads folder: if the story file is directly in one of those, move it into a folder of its own first, then open it from there with Scenario ▾, Open a story file…)</p>`);
      else showProblem('The folder could not be used', `<p>${esc(res.message || 'The browser gave no reason.')}</p>`);
    });
  }

  // ---------------------------------------------------------------- a stored text that could not be read
  function openDamaged() {
    const partly = stored.status === 'loaded';
    const why = stored.reason === 'newer-version' ? 'it was written by a newer version of this tool than the one you have opened'
      : stored.reason === 'not-json' ? 'it is cut short or garbled' : 'it is not a complete story';
    const s = storyFile.get();
    const body = h(`<div class="story-dialog">
      ${partly
        ? `<p><b>Part of the story saved in this browser could not be read</b>, and was left out of what is on screen:</p><ul>${stored.skipped.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`
        : `<p><b>The story saved in this browser could not be read</b>: ${why}. What is on screen is the example, not your story.</p>`}
      ${stored.kept
        ? '<p>The saved text has <b>not</b> been thrown away or written over. It is kept in this browser exactly as it was found, and <b>Download the saved text</b> gives it to you as a file.</p>'
        : '<p class="msg err"><b>The browser\'s storage is full, so the saved text could not be set aside in it.</b> Save it as a file now with <b>Download the saved text</b>: once this message is closed, the next save replaces it.</p>'}
      <p>${partly ? 'If something is missing, you can' : 'You can'} go back to an earlier copy${s.supported ? ', or open your story file' : ''}${partly ? '.' : ', or carry on from the example.'}</p>
      ${stored.errors?.length && !partly ? `<p class="muted small">What the tool found: ${esc(stored.errors.slice(0, 3).join(' '))}</p>` : ''}
    </div>`);
    const foot = h(`<div class="btn-row"><button class="btn${stored.kept ? '' : ' primary'}" data-a="text">Download the saved text</button><span class="spacer"></span>
      ${s.supported ? '<button class="btn" data-a="open">Open a story file…</button>' : ''}<button class="btn" data-a="copies">Go back to an earlier copy…</button>
      <button class="btn${stored.kept ? ' primary' : ''}" data-a="go">${partly ? 'Carry on with what could be read' : 'Carry on with the example'}</button></div>`);
    // Saving has been held back since the text was found. It goes on once this message is closed, however it is
    // closed: the message has said so, and the text has been set aside or offered as a file.
    const m = openModal({ title: partly ? 'Part of your saved story could not be read' : 'Your saved story could not be read', body, footer: foot, className: 'story-modal story-wide', onClose: () => releaseDamaged() });
    const on = (a, fn) => foot.querySelector(`[data-a=${a}]`)?.addEventListener('click', fn);
    on('text', () => app.toast(`Downloaded ${download('saved-story-as-found.txt', readDamaged() ?? stored.raw)}`, 'success', 6000));
    on('go', () => m.close());
    on('open', () => { m.close(); api.openFile(); });
    on('copies', () => { m.close(); openCopies(); });
  }

  // ---------------------------------------------------------------- start
  storyFile.subscribe((s) => { render(s); renderMenu(s); });
  render(storyFile.get());
  renderMenu(storyFile.get());
  const ready = startStoryFile(stored).catch(() => {});
  if (stored.status === 'damaged' || stored.skipped?.length) ready.then(openDamaged);
  // the minute shown in "saved 14:32" needs no ticking: it changes only when a save happens
  api.ready = ready;
  api.readStory = readStory;
  return api;
}
