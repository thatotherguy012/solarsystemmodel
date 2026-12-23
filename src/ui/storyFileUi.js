// What the user sees of the story file (src/sim/storyFile.js). Kept small on purpose (a new layout is coming):
//   - ONE LABEL beside the scenario's name, in a slot of fixed width so that the search box keeps its place. It says
//     where the story is kept and how that stands, in words that are never cut (the file's name is shortened in the
//     middle instead). When a remembered file is waiting for the browser's permission, the label itself is the button
//     "Keep saving to …". Clicking the label otherwise opens the dialog that belongs to its state.
//   - ONE SLIM LINE under the view's toolbar, in the same row of notes as the tip, and only while something is wrong
//     (a save that failed, a question to answer, another tab ahead). It takes one line, lies in the flow so that it
//     covers no control, and can be put aside; after that the label alone carries the state. It is not shown in
//     "View from here".
//   - Dialogs for everything that needs more than a line.
// Nothing is laid over the 3D view. Everything here is added by this file; index.html holds only the menu items.
import '../styles-story-file.css';
import {
  storyFile, startStoryFile, saveToFile, pickStoryFile, adoptStoryFile, keepSaving, retrySave, answerQuestion, stopUsingFile, letFileGo,
  chooseFolder, listCopies, copyText, replaceStory, keepPresentStory, keepMineBeforeLoadingOther, keepThisTabInstead,
} from '../sim/storyFile.js';
import { exportScenario, readDamaged, releaseDamaged, storedText } from '../sim/scenario.js';
import { STORY_FILE_ON } from '../sim/fileAccess.js';
import { copiesFolderName, baseName, shortName, KEEP_DAYS, KEEP_BEFORE } from '../sim/storyRules.js';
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
/** How many characters of the file's name the label shows (the rest is shortened in the middle; all of it is in the tooltip). */
const NAME_CHARS = 22;

/** Hand a text to the user as a file download. */
function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return name;
}

/** Why a write to the file failed: [a few words for the line, a sentence for the dialog]. */
function reason(problem) {
  switch (problem?.kind) {
    case 'permission': return ['the browser no longer allows it', 'The browser no longer allows this page to write to it.'];
    case 'read-only': return ['the file is read-only', 'The file is marked read-only. In Windows: right-click the file, choose Properties, and untick Read-only.'];
    case 'in-use': return ['another program has it open', 'Another program has it open or is busy with it (an editor, a sync tool, a virus scanner). It is tried again with every change you make; if this stays, close the other program.'];
    case 'missing': return ['its folder or drive cannot be found', 'Its folder or drive cannot be found: unplugged, renamed or moved.'];
    case 'disk-full': return ['the disk is full', 'The disk is full.'];
    case 'stuck': return ['the write did not finish', 'The write did not finish within 20 seconds and was given up. The drive or folder may be slow or not answering (a network drive, a sync tool, a sleeping disk). It is tried again with every change you make.'];
    default: return ['the browser reported an error', problem?.message ? `The browser said: “${problem.message}”` : 'The browser gave no reason.'];
  }
}

/**
 * @param {Object} app application facade (main.js)
 * @param {{status:string, raw?:string, reason?:string, errors?:string[], skipped?:string[], kept?:boolean}} stored
 *   what scenario.js found in the browser's storage on opening (loadStored)
 * @returns {Object} the Scenario menu's actions, and what other dialogs need (beforeReplacing, fileSentence)
 */
export function initStoryFileUi(app, stored) {
  // ---------------------------------------------------------------- the label, in its slot
  const slot = document.createElement('span');
  slot.id = 'story-file-slot';
  slot.className = 'story-slot';
  const chip = document.createElement('button');
  chip.id = 'story-file-chip';
  chip.className = 'story-chip';
  chip.innerHTML = '<span class="story-chip-name"></span><span class="story-chip-state"></span>';
  slot.appendChild(chip);
  // A build without the story file (STORY_FILE_ON false) has no label for it and no menu items: nothing on the page
  // leads to a file. What is wrong with the browser's own saving is still said, by the line below, which then stays.
  document.documentElement.dataset.storyFile = STORY_FILE_ON ? 'on' : 'off';
  if (STORY_FILE_ON) document.getElementById('scenario-name')?.after(slot);
  else for (const act of ['file-save', 'file-open']) document.querySelector(`#scenario-menu [data-act="${act}"]`)?.remove();
  const chipName = chip.querySelector('.story-chip-name'), chipState = chip.querySelector('.story-chip-state');

  // ---------------------------------------------------------------- the slim line, in the row of notes under the toolbar
  const line = h('<div id="story-line" class="tip-strip story-line" role="alert" hidden><span class="story-line-text"></span><span class="tip-actions"><button class="pill-btn" data-f="act"></button><button class="icon-btn small" data-f="aside" title="Put this aside. The label at the top keeps saying how things stand." aria-label="Put this aside">✕</button></span></div>');
  (document.querySelector('.overlay-top') ?? document.body).appendChild(line);
  if (!STORY_FILE_ON) line.querySelector('[data-f=aside]').hidden = true; // (no label to carry the state once the line is put aside)
  /** the trouble that was put aside (its id): the line comes back only for a different one */
  let aside = null;

  const doExport = () => { try { app.toast(`Downloaded ${exportScenario()}`, 'success', 5000); } catch (err) { app.toast(`The download failed: ${err.message}`, 'error', 8000); } };

  /** What is wrong just now, most pressing first: { id, tone, text } for the line; null when nothing is. */
  function trouble(s) {
    const file = s.fileName ? baseName(s.fileName) : 'the file';
    if (s.behind) return { id: 'behind', tone: 'bad', text: 'Another tab has saved this story since this one loaded it. This tab is not saving, so as not to overwrite it.' };
    if (s.status === 'question' && s.question) {
      const k = s.question.kind;
      return {
        id: `question:${k}:${s.question.relation}`, tone: 'warn',
        text: k === 'unreadable' ? `${s.fileName} cannot be read as a story. Nothing has been written to it.`
          : k === 'partial' ? `Part of ${s.fileName} could not be read, so it is not being written to.`
            : k === 'missing' ? `${s.fileName} is not where it was. Nothing has been written.`
              : `${s.fileName} and the story in this browser differ. Nothing has been overwritten.`,
      };
    }
    if (s.status === 'refused') return { id: 'refused', tone: 'bad', text: `Not saving to ${s.fileName}: the browser was not allowed to write to it.` };
    if (s.status === 'failed' && s.fileProblem) return { id: `failed:${s.fileProblem.kind}`, tone: 'bad', text: `Your last changes did not reach ${file}: ${reason(s.fileProblem)[0]}.` };
    if (s.browserProblem) {
      const safe = s.status === 'saved' && s.fileName;
      return { id: `browser:${safe ? 'safe' : 'only'}`, tone: safe ? 'warn' : 'bad', text: `The browser's own storage did not take your last changes${s.browserProblem.full ? ' (it is full)' : ''}. ${safe ? `They are safe in ${s.fileName}.` : 'They are on screen only.'}` };
    }
    return null;
  }

  function render(s) {
    const t = trouble(s);
    const short = s.fileName ? shortName(baseName(s.fileName), NAME_CHARS) : '';
    // ---- the label: [name][state words]; the state words are never cut
    let name = short, words = '', tone = '', title = '', button = false;
    if (s.busy === 'asking') { name = ''; words = 'Choose Allow in the browser\'s question'; tone = 'warn'; title = 'The browser is asking whether this page may write to your story file. Choose Allow. (In Microsoft Edge the highlighted button is the other one.)'; }
    else if (s.behind) { name = ''; words = 'NOT saving · another tab is ahead'; tone = 'bad'; title = 'Another tab or window has saved this story since this one loaded it. Click to see what to do.'; }
    else if (!s.fileName) {
      name = '';
      if (s.browserProblem) { words = 'NOT saved'; tone = 'bad'; title = 'The browser did not save your last changes. Click to see what to do.'; }
      else { words = 'In this browser only'; tone = 'quiet'; title = s.supported ? 'Your story is kept inside this browser only. Click to keep it in a file of your own.' : 'Your story is kept inside this browser only. Click for more.'; }
    } else if (s.status === 'waiting') {
      name = ''; words = `Keep saving to ${short}`; tone = 'go'; button = true;
      title = `Your story file ${s.fileName} is waiting: your changes are kept in this browser, but not yet in the file. Click, and when the browser asks “Allow this site to edit ${s.folderName ? `files in ${s.folderName}` : s.fileName}?”, choose Allow. The browser asks this each time the tool is opened.`;
    } else if (s.busy === 'writing') { words = '· saving…'; title = `Writing ${s.fileName}…`; }
    else if (s.status === 'saved') { words = s.savedAt ? `· saved ${clock(s.savedAt)}` : '· saved'; tone = s.browserProblem ? 'warn' : ''; title = `Your story is written to ${s.fileName} after every change. Click for more.`; }
    else if (s.status === 'held') { words = '· not saving yet'; tone = 'warn'; title = `${s.fileName} is not being written while the message on screen is open.`; }
    else if (s.status === 'question') { words = '· needs your answer'; tone = 'warn'; title = 'Click to see the question.'; }
    else if (s.status === 'none') { words = '· saving…'; title = `Writing ${s.fileName}…`; }
    else { words = '· NOT saved'; tone = 'bad'; title = 'Click to see what to do.'; }
    chip.className = `story-chip${tone ? ` ${tone}` : ''}`;
    if (chipName.textContent !== name) chipName.textContent = name;
    if (chipState.textContent !== words) chipState.textContent = words;
    chip.title = s.fileName && !button && s.busy !== 'asking' ? `${s.fileName}\n${title}` : title;
    chip.dataset.state = s.busy === 'asking' ? 'asking' : s.behind ? 'behind' : s.status;
    // until the remembered file has been looked for, the label shows nothing (its slot keeps its place)
    chip.style.visibility = s.ready ? '' : 'hidden';
    chip.dataset.ready = s.ready ? '1' : '0';

    // ---- the line
    if (!t) aside = null;
    const show = t && t.id !== aside;
    line.hidden = !show;
    if (show) {
      line.className = `tip-strip story-line ${t.tone}`;
      line.dataset.trouble = t.id;
      const textEl = line.querySelector('.story-line-text');
      if (textEl.textContent !== t.text) { textEl.textContent = t.text; textEl.title = t.text; }
      line.querySelector('[data-f=act]').textContent = t.id.startsWith('question:versions') ? 'Choose…' : 'What to do…';
    }
  }
  line.querySelector('[data-f=act]').addEventListener('click', () => openForState());
  line.querySelector('[data-f=aside]').addEventListener('click', () => { aside = trouble(storyFile.get())?.id ?? null; render(storyFile.get()); });

  /** The dialog that belongs to the present state. */
  function openForState() {
    const s = storyFile.get();
    if (s.behind) return openBehind();
    if (s.status === 'question') return openQuestion();
    if (s.status === 'refused' || s.status === 'failed' || s.browserProblem) return openProblem();
    return openAbout();
  }
  chip.addEventListener('click', () => {
    const s = storyFile.get();
    if (s.busy === 'asking') return;
    if (s.status === 'waiting' && !s.behind) { keepSaving(); return; } // the label is the button; the click is what the browser needs
    openForState();
  });

  // ---------------------------------------------------------------- the Scenario menu's items
  const menu = document.getElementById('scenario-menu');
  const renderMenu = (s) => {
    for (const act of ['file-save', 'file-open']) { const b = menu?.querySelector(`[data-act="${act}"]`); if (b) b.hidden = !s.supported; }
    const save = menu?.querySelector('[data-act="file-save"]');
    if (save) save.textContent = s.fileName ? 'Save to a different file…' : 'Save to a file…';
  };

  // ---------------------------------------------------------------- small dialogs
  function showProblem(title, html) {
    const foot = h('<div class="btn-row"><span class="spacer"></span><button class="btn primary" data-a="ok">OK</button></div>');
    const m = openModal({ title, body: h(`<div class="story-dialog">${html}</div>`), footer: foot });
    foot.querySelector('[data-a=ok]').addEventListener('click', () => m.close());
  }

  /**
   * No copy could be kept of something that is about to be replaced: nothing has been changed. Offer the text as a
   * download; "Go ahead" becomes available only once that download has been made from this message.
   * @returns {Promise<boolean>} true: he has the text and said to go ahead
   */
  function refusal({ text, what, fileName }) {
    return new Promise((resolve) => {
      const thing = what === 'file' ? 'what the file holds now' : what === 'other-tab' ? 'the story the other tab saved' : 'the story as it is now';
      const body = h(`<div class="story-dialog">
        <p><b>Nothing was changed</b>, because the browser could not keep a copy of ${thing} first (its store for the earlier copies refused it: it may be full, or switched off as in some private windows).</p>
        <p>Download ${thing} as a file. Then you have it, and can go ahead.</p>
      </div>`);
      const foot = h('<div class="btn-row"><button class="btn" data-a="cancel">Cancel</button><span class="spacer"></span><button class="btn primary" data-a="download">Download it</button><button class="btn" data-a="go" disabled title="Available once you have downloaded it">Go ahead</button></div>');
      let go = false;
      const m = openModal({ title: 'A copy could not be kept', body, footer: foot, className: 'story-modal', onClose: () => resolve(go) });
      foot.querySelector('[data-a=cancel]').addEventListener('click', () => m.close());
      foot.querySelector('[data-a=download]').addEventListener('click', () => {
        const base = (fileName ?? store.get().scenarioName ?? 'story').replace(/\.solarsystem\.json$|\.json$/i, '').replace(/[\\/:*?"<>|]+/g, '-');
        app.toast(`Downloaded ${download(`${base} as it was.solarsystem.json`, text)}`, 'success', 6000);
        const b = foot.querySelector('[data-a=go]');
        b.disabled = false; b.classList.add('primary'); b.title = '';
        foot.querySelector('[data-a=download]').classList.remove('primary');
      });
      foot.querySelector('[data-a=go]').addEventListener('click', () => { go = true; m.close(); });
    });
  }
  /** Run an action that keeps a copy first; if no copy could be kept, ask as above and, on his say-so, run it without. */
  async function guarded(action, fileName) {
    let res = await action({});
    if (res?.noCopy && (await refusal({ text: res.text, what: res.what, fileName: res.name ?? fileName }))) res = await action({ withoutCopy: true });
    return res;
  }

  const afterLoad = (res, message) => {
    app.afterScenarioLoad();
    app.toast(message, 'success', 6000);
    showMoonNotice(app, res.report);
  };

  // ---------------------------------------------------------------- the actions
  const api = {
    /** Scenario ▾ → Save to a file… */
    async saveToFile() {
      const res = await guarded((o) => saveToFile(o));
      if (res.cancelled || res.noCopy) return;
      const s = storyFile.get();
      if (!res.ok && res.message != null) { showProblem('No file could be chosen', `<p>The browser did not open its Save dialog, or refused the place chosen. It said: “${esc(res.message || '(nothing)')}”</p><p>Nothing was changed. Your story is still kept in this browser; <b>Scenario ▾, Download a copy</b> gives you a file in any case.</p>`); return; }
      if (res.ok) {
        app.toast(`Saved to ${s.fileName}. Every change is written there from now on.`, 'success', 7000);
        if (!res.remembered) app.toast('This browser could not remember the file for next time: choose it again with Scenario ▾, Open a story file…', 'error', 12000);
      } else openProblem();
    },
    /** Scenario ▾ → Open a story file… */
    async openFile() {
      const res = await pickStoryFile();
      if (res.cancelled) return;
      if (!res.ok) { showProblem('That file could not be opened', `<p>It is not a story this tool can read.</p><ul>${(res.errors ?? []).map((e) => `<li>${esc(e)}</li>`).join('')}</ul><p>Nothing was changed.</p>`); return; }
      const p = res.pick;
      const now = store.get().scenarioName;
      const body = h(`<div class="story-dialog">
        <p>Open “<b>${esc(p.summary.name)}</b>” from ${esc(p.name)} (${counts(p.summary)}${p.summary.savedAt ? `, saved ${esc(longTime(p.summary.savedAt))}` : ''}) in place of “${esc(now)}”?</p>
        <p>The story on screen is kept among the earlier copies first. From then on your changes are saved to that file; the browser may ask you to allow it.</p>
        ${p.skipped.length ? `<p class="msg warn"><b>${p.skipped.length === 1 ? 'One thing in this file cannot be read' : `${p.skipped.length} things in this file cannot be read`} by this tool and will not be on screen:</b></p><ul>${p.skipped.map((e) => `<li>${esc(e)}</li>`).join('')}</ul><p>The file is kept as it is, among the earlier copies, and it is <b>not written to</b> until you say so: writing the story back would remove ${p.skipped.length === 1 ? 'that thing' : 'those things'} from it.</p>` : ''}
        ${p.older ? '<p class="msg info">This file was saved before the positions of moons, asteroids and comets were corrected. Its trips are worked out again when it is opened, and <b>the file is then rewritten</b> with the new dates. The file as it is now is kept among the earlier copies first, and the next message offers it as a download.</p>' : ''}
      </div>`);
      const foot = h('<div class="btn-row"><button class="btn" data-a="cancel">Cancel</button><span class="spacer"></span><button class="btn primary" data-a="ok">Open it</button></div>');
      const yes = await new Promise((resolve) => {
        let ok = false;
        const m = openModal({ title: 'Open this story file?', body, footer: foot, className: 'story-modal', onClose: () => resolve(ok) });
        foot.querySelector('[data-a=cancel]').addEventListener('click', () => m.close());
        foot.querySelector('[data-a=ok]').addEventListener('click', () => { ok = true; m.close(); });
      });
      if (!yes) return;
      const done = await guarded((o) => adoptStoryFile(p, { beforeLabel: `“${now}”, before ${p.name} was opened in its place`, ...o }), p.name);
      if (done.noCopy) return;
      if (!done.ok) { showProblem('That file could not be opened', `<ul>${(done.errors ?? []).map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`); return; }
      afterLoad(done, done.mayWrite ? `Opened ${p.name}. Your changes are saved to it from now on.` : `Opened ${p.name}.`);
      if (done.partial) openQuestion();
    },
    /** Scenario ▾ → Go back to an earlier copy… */
    openCopies: () => openCopies(),
    openAbout: () => openAbout(),
    /**
     * For the dialogs that replace the story on screen with ANOTHER story (new, example, import): keep the present one
     * as a copy (checked) and let the story file go, so that the other story can never be written into it. When no
     * copy can be kept, nothing goes ahead unless he downloads the present story from the message and says so.
     * @returns {Promise<boolean>} true: go ahead
     */
    async beforeReplacing(label) {
      const mine = await keepPresentStory(label);
      if (!mine.kept && !(await refusal({ text: mine.text, what: 'screen' }))) return false;
      letFileGo();
      return true;
    },
    /** One plain sentence for those dialogs about what becomes of the story file ('' when there is none). */
    fileSentence() {
      const s = storyFile.get();
      return s.fileName ? ` ${s.fileName} keeps the story you have now; the new one is not in a file until you choose Scenario ▾, Save to a file…` : '';
    },
    /** Can this browser save straight to a file? (The import dialog words its advice by this.) */
    supported: () => storyFile.get().supported,
    /** True in a build made without the story file (the dialogs then say nothing of files this build cannot reach). */
    off: !STORY_FILE_ON,
    /** The story file's state as it is now (for the tests, which read it through window.__ssm.app.storyFile). */
    state: () => storyFile.get(),
  };

  // ---------------------------------------------------------------- a save that failed, a refusal, a full browser storage
  function openProblem() {
    const s = storyFile.get();
    const fileTrouble = s.status === 'refused' || (s.status === 'failed' && s.fileProblem);
    const safe = s.status === 'saved' && s.fileName;
    const body = h(`<div class="story-dialog">
      ${s.status === 'refused' ? `<p><b>Not saving to ${esc(s.fileName)}.</b> The browser was not allowed to write to it.</p>
        <p>Try again and choose <b>Allow</b> when the browser asks (in Microsoft Edge the highlighted button is the other one). If it does not ask again, close this tab and open the tool once more.</p>` : ''}
      ${s.status === 'failed' && s.fileProblem ? `<p><b>Your last changes did not reach ${esc(s.fileName ?? 'the file')}.</b> ${esc(reason(s.fileProblem)[1])}</p>` : ''}
      ${s.browserProblem ? `<p><b>The browser's own storage did not take your last changes</b>${s.browserProblem.full ? ': it is full.' : s.browserProblem.message ? `. It said: “${esc(s.browserProblem.message)}”` : '.'}</p>` : ''}
      <p>${fileTrouble && s.browserProblem ? 'So your last changes are <b>on screen only</b>. Download a copy now.'
        : fileTrouble ? 'Nothing is lost: your changes are kept in this browser, as always. They are not in the file.'
          : safe ? `Your changes are safe in <b>${esc(s.fileName)}</b>, which is written separately.`
            : `Your last changes are <b>on screen only</b>. ${s.supported && !s.fileName ? 'Save them to a file of your own, or download a copy.' : 'Download a copy now.'}`}</p>
    </div>`);
    const foot = h(`<div class="btn-row story-about-actions">
      ${fileTrouble ? '<button class="btn primary" data-a="retry">Try again</button>' : ''}
      ${s.supported ? `<button class="btn${!fileTrouble && !s.fileName ? ' primary' : ''}" data-a="save">${s.fileName ? 'Save to a different file…' : 'Save to a file…'}</button>` : ''}
      <button class="btn${!fileTrouble && (s.fileName || !s.supported) && !safe ? ' primary' : ''}" data-a="download">Download a copy</button>
      ${s.status === 'refused' ? '<button class="btn" data-a="stop">Stop using this file</button>' : ''}
      <span class="spacer"></span><button class="btn" data-a="close">Close</button></div>`);
    const m = openModal({ title: fileTrouble ? 'Your story file is not being saved' : 'The browser did not save your last changes', body, footer: foot, className: 'story-modal' });
    const on = (a, fn) => foot.querySelector(`[data-a=${a}]`)?.addEventListener('click', fn);
    on('close', () => m.close());
    on('retry', () => { m.close(); retrySave(); });
    on('save', () => { m.close(); api.saveToFile(); });
    on('download', doExport);
    on('stop', async () => { await stopUsingFile(); m.close(); });
  }

  // ---------------------------------------------------------------- another tab has the newer story
  function openBehind() {
    const body = h(`<div class="story-dialog">
      <p><b>This story was saved from another tab or window after this one loaded it.</b> So that the newer story is not overwritten, this tab has stopped saving: ${STORY_FILE_ON ? 'neither the browser\'s copy nor your story file is' : 'the browser\'s copy is not'} written from here.</p>
      <p><b>Load the newer story</b> brings this tab up to date. What this tab has is kept among the earlier copies first.</p>
      <p class="muted small">Work in one tab only. (An older copy of the tool open in another tab does not know this rule and can still overwrite the browser's copy${STORY_FILE_ON ? '; your story file is then not touched without a question' : ''}.)</p>
    </div>`);
    const foot = h('<div class="btn-row"><button class="btn" data-a="close">Not now</button><span class="spacer"></span><button class="btn" data-a="mine" title="What the other tab saved is kept among the earlier copies first">Keep this tab\'s version instead</button><button class="btn primary" data-a="load">Load the newer story</button></div>');
    const m = openModal({ title: 'Another tab has saved this story', body, footer: foot, className: 'story-modal' });
    const on = (a, fn) => foot.querySelector(`[data-a=${a}]`)?.addEventListener('click', fn);
    on('close', () => m.close());
    on('load', async () => {
      const mine = await keepMineBeforeLoadingOther();
      if (!mine.kept && !(await refusal({ text: mine.text, what: 'screen' }))) return;
      window.location.reload();
    });
    on('mine', async () => {
      const res = await guarded((o) => keepThisTabInstead(o).then((r) => (r.noCopy ? { ...r, what: 'other-tab' } : r)));
      if (res.ok) { m.close(); app.toast('This tab\'s version is now the one that is saved. What the other tab had is among the earlier copies.', 'success', 8000); }
    });
  }

  // ---------------------------------------------------------------- a question about the file
  function openQuestion() {
    const s = storyFile.get();
    const q = s.question;
    if (!q) return;
    const side = (title, sum, extra = '') => `<div class="story-side"><div class="section-title">${title}</div>
      <dl class="kv"><dt>Name</dt><dd>${esc(sum.name || '(none)')}</dd><dt>Holds</dt><dd>${counts(sum)}</dd><dt>Saved</dt><dd>${sum.savedAt ? esc(longTime(sum.savedAt)) : 'not known'}</dd>${extra}</dl></div>`;
    const saveElsewhere = s.supported ? '<button class="btn" data-a="save">Save to a different file…</button>' : '';
    let title, html, buttons;
    if (q.kind === 'missing') {
      title = 'The story file is not where it was';
      html = `<p><b>${esc(s.fileName)}</b> is no longer where the tool last wrote it: it was moved, renamed or deleted, or its drive is not there. Nothing has been written. Your story is still kept in this browser.</p>
        <p>If you moved or renamed it, open it where it is now with <b>Open the story file…</b> (the tool then goes on with it there). <b>Write it again</b> makes a new file under the old name in the old place.</p>`;
      buttons = `<button class="btn" data-a="stop">Stop using this file</button>${saveElsewhere}<button class="btn" data-a="open">Open the story file…</button>${q.browserMayReplace ? '<button class="btn primary" data-a="browser">Write it again</button>' : ''}`;
    } else if (q.kind === 'unreadable') {
      title = 'The story file cannot be read';
      html = `<p><b>${esc(s.fileName)}</b> does not hold a story this tool can read: it may be damaged, empty, or not a story file at all. Nothing has been written over it.</p>
        ${q.standIn ? '<p>What is on screen is the example, not your story, so it is not offered for writing into the file.</p>' : ''}
        <p class="muted small">If you replace it, the text it holds now is kept among the earlier copies first.</p>`;
      buttons = `<button class="btn" data-a="text">Download the file's text</button><button class="btn" data-a="stop">Stop using this file</button>${q.browserMayReplace ? '<button class="btn primary" data-a="browser">Replace the file with this browser\'s version</button>' : ''}`;
    } else if (q.kind === 'partial') {
      title = 'Part of the story file cannot be read';
      html = `<p><b>${esc(s.fileName)}</b> holds ${q.file.skipped.length === 1 ? 'something' : 'things'} this tool cannot read, so ${q.file.skipped.length === 1 ? 'it is' : 'they are'} not on screen:</p>
        <ul>${q.file.skipped.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>
        <p>The file is <b>not being written to</b>: writing the story back would remove ${q.file.skipped.length === 1 ? 'that thing' : 'those things'} from it for good. Your changes are kept in this browser meanwhile. The file as it was when it was opened is among the earlier copies.</p>`;
      buttons = `<button class="btn" data-a="stop">Stop using this file</button>${saveElsewhere}<button class="btn" data-a="browser">Write to it anyway</button>`;
    } else {
      title = q.standIn ? 'Your story file' : 'Two versions of your story';
      const lead = q.relation === 'stand-in' ? `What is on screen is the <b>example</b>, because this browser had no story of yours that could be read. <b>${esc(s.fileName)}</b> holds your story.`
        : q.relation === 'file-later' ? `<b>${esc(s.fileName)}</b> holds a <b>later version</b> than this browser: it was saved somewhere else since (another computer, another browser), or this browser's copy fell behind.`
          : q.relation === 'browser-later' ? `This browser's version is the later one, but <b>${esc(s.fileName)}</b> is not the version it grew out of: the file was changed somewhere else too.`
            : q.relation === 'both-changed' ? `<b>${esc(s.fileName)}</b> and this browser's version were both changed after they last agreed. The tool cannot say which you want.`
              : q.relation === 'other-story' ? `<b>${esc(s.fileName)}</b> holds a <b>different story</b> from the one on screen.`
                : q.relation === 'no-copy' ? `<b>${esc(s.fileName)}</b> was saved before the positions were corrected, and no copy of it could be kept, so it has not been rewritten.`
                  : q.browser.tagged
                    ? `<b>${esc(s.fileName)}</b> was last saved by an older copy of the tool, which keeps no count of versions, so the tool cannot tell whether it or this browser's version is the later one.`
                    : `This browser's version was last saved by an older copy of the tool, which keeps no count of versions, so the tool cannot tell whether it or <b>${esc(s.fileName)}</b> is the later one.`;
      html = `<p>${lead} Nothing has been overwritten.</p>
        <div class="story-sides">${side('The file on disk', q.file, `<dt>File changed</dt><dd>${esc(longTime(q.file.modified))}</dd>`)}${side(q.standIn ? 'On screen (the example)' : 'This browser\'s version', q.browser)}</div>
        ${q.browserMayReplace ? '' : `<p>${q.standIn ? 'The example' : 'A different story'} is never written into your story file. ${q.standIn ? '' : 'To keep the one on screen in a file, save it to a file of its own.'}</p>`}
        <p class="muted small">Whichever you do not choose is not thrown away: it is kept among the earlier copies first (Scenario ▾, Go back to an earlier copy…), and nothing is replaced unless that copy could be made.</p>`;
      const pf = q.preferred === 'file' ? ' primary' : '', pb = q.preferred === 'browser' ? ' primary' : '';
      buttons = `${q.browserMayReplace ? '' : `<button class="btn" data-a="stop" title="The file stays exactly as it is">Keep this one, in this browser only</button>${q.standIn ? '' : saveElsewhere}`}${
        q.browserMayReplace ? `<button class="btn${pb}" data-a="browser">Use this browser's version</button>` : ''}<button class="btn${pf}" data-a="file">Use the file</button>`;
    }
    const body = h(`<div class="story-dialog">${html}</div>`);
    const foot = h(`<div class="btn-row story-about-actions"><button class="btn" data-a="later">Decide later</button><span class="spacer"></span>${buttons}</div>`);
    const m = openModal({ title, body, footer: foot, className: 'story-modal story-wide' });
    const on = (a, fn) => foot.querySelector(`[data-a=${a}]`)?.addEventListener('click', fn);
    const changed = () => { m.close(); app.toast('The file changed again while you were deciding. Nothing was replaced; here is how things stand now.', 'info', 8000); if (storyFile.get().status === 'question') openQuestion(); };
    on('later', () => m.close());
    on('text', () => app.toast(`Downloaded ${download(`${s.fileName}.as-it-is.txt`, q.file.text)}`, 'success', 5000));
    on('stop', async () => { await stopUsingFile(); m.close(); app.toast(`${s.fileName} is left exactly as it is. The story on screen is kept in this browser only.`, 'info', 8000); });
    on('save', () => { m.close(); api.saveToFile(); });
    on('open', () => { m.close(); api.openFile(); });
    on('browser', async () => {
      const res = await guarded((o) => answerQuestion('browser', o), s.fileName);
      if (res.changed) return changed();
      if (res.noCopy) return;
      m.close();
      if (res.ok) app.toast(q.kind === 'missing' ? `${s.fileName} has been written again.` : `${s.fileName} now holds this browser's version. What the file held before is among the earlier copies.`, 'success', 8000);
      else if (storyFile.get().status === 'failed') openProblem();
    });
    on('file', async () => {
      const res = await guarded((o) => answerQuestion('file', o), s.fileName);
      if (res.changed) return changed();
      if (res.noCopy) return;
      m.close();
      if (res.ok) { afterLoad(res, `Now using the story from ${s.fileName}.${q.standIn ? '' : ' What this browser had is among the earlier copies.'}`); if (storyFile.get().status === 'question') openQuestion(); }
      else showProblem('The file could not be used', `<ul>${(res.errors ?? ['It could not be read.']).map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`);
    });
  }

  // ---------------------------------------------------------------- "go back to an earlier copy"
  async function openCopies(opts = {}) {
    const s = storyFile.get();
    const list = await listCopies();
    const label = (c) => (c.kind === 'day' ? `${longDay(`${c.day}T12:00:00`)}` : c.kind === 'damaged' ? `Text that could not be read, kept ${longTime(c.keptAt ?? c.at)}` : `Kept ${longTime(c.keptAt ?? c.at)}`);
    const sub = (c) => (c.kind === 'day' ? `as you left it that day · ${counts(c)}` : c.kind === 'damaged' ? esc(c.label) : `${esc(c.label)} · ${counts(c)}`);
    const where = (c) => (c.where === 'both' ? 'in this browser and in the folder' : c.where === 'folder' ? 'in the folder' : 'in this browser');
    const body = h(`<div class="story-dialog">
      <p>The tool keeps your story as you left it on each of the ${KEEP_DAYS} most recent days on which it changed, and a copy whenever a story is about to be replaced (the ${KEEP_BEFORE} most recently kept of those). Opening a copy puts it on screen in place of the present story, which is itself kept as a copy first${s.fileName ? `; ${esc(s.fileName)} then follows` : ''}.</p>
      ${list.length ? `<ul class="story-copies">${list.map((c, i) => `<li data-i="${i}"><div><b>${esc(label(c))}</b><div class="muted small">${sub(c)}${c.name && c.kind !== 'damaged' ? ` · “${esc(c.name)}”` : ''} · kept ${where(c)}</div></div>
        <span class="story-copy-actions">${c.kind === 'damaged' ? '' : '<button class="btn small primary" data-a="open">Open</button>'}<button class="btn small" data-a="download">Download</button></span></li>`).join('')}</ul>`
        : `<p class="msg info">${s.copies ? 'There are no earlier copies yet. The first is made the next time the story changes.' : 'This browser is not letting the tool keep copies (its database is switched off, as in some private windows). Use Scenario ▾, Download a copy, to keep copies yourself.'}</p>`}
      <p class="muted small">A copy saved before the positions of moons, asteroids and comets were corrected is a record of the old dates: opened here, its trips are worked out again and it shows the new dates.</p>
      <p class="muted small">${s.folderName ? `The copies are also written as ordinary files in “${esc(copiesFolderName(s.fileName))}”, beside your story file.` : `The copies are kept inside this browser. Clearing the browser's data deletes them${s.fileName ? '; your story file is not affected by that' : s.supported ? '. A story file of your own (Scenario ▾, Save to a file…) is not affected by that' : ', and the story with them: use Scenario ▾, Download a copy, to keep a file of your own'}.`}</p>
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
        app.toast(`Downloaded ${download(c.kind === 'damaged' ? `${base} unreadable text.txt` : `${base} ${c.kind === 'day' ? c.day : `kept ${(c.keptAt ?? c.at).slice(0, 19).replace(/[T:]/g, '-')}`}.solarsystem.json`, text)}`, 'success', 5000);
        return;
      }
      const what = c.kind === 'day' ? `the copy of ${longDay(`${c.day}T12:00:00`)}` : `the copy kept ${longTime(c.keptAt ?? c.at)}`;
      if (!(await confirmModal('Go back to this copy?', `Put ${what} on screen (${counts(c)}) in place of “${store.get().scenarioName}”? The story as it is now is kept as a copy first, so you can come back to it from this same list.${s.fileName && s.status === 'saved' ? ` ${s.fileName} then holds the copy you went back to.` : ''}`, 'Go back to it'))) return;
      const res = await guarded((o) => replaceStory(text, `Before going back to ${what}`, o));
      if (res.noCopy) return;
      if (!res.ok) { showProblem('That copy could not be opened', `<ul>${(res.errors ?? []).map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`); return; }
      m.close();
      afterLoad(res, `Went back to ${what}. The story as it was a moment ago is kept too: Scenario ▾, Go back to an earlier copy…`);
    });
  }

  // ---------------------------------------------------------------- "where your story is kept"
  function openAbout() {
    const s = storyFile.get();
    const why = s.status === 'waiting' ? 'the browser wants your say-so again: click the label “Keep saving to …” at the top, then choose Allow.'
      : s.status === 'held' ? 'a message on screen has to be closed first.'
        : s.status === 'question' ? 'there is a question to answer first.'
          : s.status === 'refused' ? 'the browser was not allowed to.' : reason(s.fileProblem)[1];
    const body = h(`<div class="story-dialog">
      ${s.fileName
        ? `<p>Your story is kept in the file <b>${esc(s.fileName)}</b>${s.status === 'saved' ? `, written after every change${s.savedAt ? ` (last at ${clock(s.savedAt)})` : ''}` : ''}, and also inside this browser.</p>
           ${s.status !== 'saved' ? `<p class="msg warn">Just now the file is <b>not</b> being written: ${esc(why)}</p>` : ''}
           <p class="muted small">To work on another computer, wait until the label says “saved”, copy that file across and choose Scenario ▾, Open a story file… there. Each time the tool is opened the label reads “Keep saving to …”: click it, and when the browser asks, choose Allow.</p>`
        : s.supported
          ? `<p>Your story is kept <b>inside this browser only</b>. It is safe from day to day, but clearing the browser's data, or a full or damaged browser store, can take it away.</p>
             <p>Choose <b>Save to a file…</b> to keep it in a file of your own as well. Every change is then written to that file, and the file can be copied, backed up or taken to another computer.</p>`
          : `<p>Your story is kept <b>inside this browser only</b>. ${STORY_FILE_ON ? 'This browser cannot write straight to a file of yours (Microsoft Edge and Google Chrome can). ' : ''}Use <b>Download a copy</b> regularly to keep a file you control; clearing this browser's data deletes the story.</p>`}
      <p class="muted small">${s.folderName ? `Earlier copies of the story are kept in this browser and as files in “${esc(copiesFolderName(s.fileName))}”, beside the story file.` : s.copies ? `Earlier copies (one for each of the ${KEEP_DAYS} most recent days the story changed, and the ${KEEP_BEFORE} most recent copies made before a story was replaced) are kept inside this browser.` : 'This browser is not letting the tool keep earlier copies.'}</p>
    </div>`);
    const foot = h(`<div class="btn-row story-about-actions">
      ${s.supported ? `<button class="btn${s.fileName ? '' : ' primary'}" data-a="save">${s.fileName ? 'Save to a different file…' : 'Save to a file…'}</button><button class="btn" data-a="open">Open a story file…</button>` : ''}
      ${s.fileName && s.folders && !s.folderName && s.status === 'saved' ? '<button class="btn" data-a="folder" title="Choose the folder your story file is in. The earlier copies are then also written there as ordinary files.">Keep the earlier copies in its folder too…</button>' : ''}
      <button class="btn" data-a="copies">Earlier copies…</button><button class="btn${s.supported ? '' : ' primary'}" data-a="download">Download a copy</button>
      ${s.fileName ? '<button class="btn danger" data-a="stop">Stop saving to this file</button>' : ''}
      <span class="spacer"></span><button class="btn" data-a="close">Close</button></div>`);
    const m = openModal({ title: 'Where your story is kept', body, footer: foot, className: 'story-modal' });
    const on = (a, fn) => foot.querySelector(`[data-a=${a}]`)?.addEventListener('click', fn);
    on('close', () => m.close());
    on('save', () => { m.close(); api.saveToFile(); });
    on('open', () => { m.close(); api.openFile(); });
    on('copies', () => { m.close(); openCopies(); });
    on('download', doExport);
    on('stop', async () => {
      if (!(await confirmModal('Stop saving to this file?', `The tool will stop writing to ${s.fileName}. The file itself stays exactly as it is, and your story goes on being kept in this browser.`, 'Stop'))) return;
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
      <p>${partly ? 'If something is missing, you can' : 'You can'} go back to an earlier copy${s.supported ? ', or open your story file' : ''}${partly ? '.' : ', or carry on from the example.'}${s.fileName ? ` Your story file ${esc(s.fileName)} is not touched meanwhile, and the example is never written into it.` : ''}</p>
      ${stored.errors?.length && !partly ? `<p class="muted small">What the tool found: ${esc(stored.errors.slice(0, 3).join(' '))}</p>` : ''}
    </div>`);
    const foot = h(`<div class="btn-row story-about-actions"><button class="btn${stored.kept ? '' : ' primary'}" data-a="text">Download the saved text</button><span class="spacer"></span>
      ${s.supported ? '<button class="btn" data-a="open">Open a story file…</button>' : ''}<button class="btn" data-a="copies">Go back to an earlier copy…</button>
      <button class="btn${stored.kept ? ' primary' : ''}" data-a="go">${partly ? 'Carry on with what could be read' : 'Carry on with the example'}</button></div>`);
    // Saving has been held back since the text was found. It goes on once this message is closed, however it is
    // closed: the message has said so, and the text has been set aside or offered as a file.
    const m = openModal({ title: partly ? 'Part of your saved story could not be read' : 'Your saved story could not be read', body, footer: foot, className: 'story-modal story-wide', onClose: () => releaseDamaged() });
    const on = (a, fn) => foot.querySelector(`[data-a=${a}]`)?.addEventListener('click', fn);
    on('text', () => app.toast(`Downloaded ${download('saved-story-as-found.txt', readDamaged() ?? stored.raw ?? storedText() ?? '')}`, 'success', 6000));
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
  api.ready = ready;
  return api;
}
