// What the user sees of the scenario file (src/sim/storyFile.js). Kept small on purpose (a new layout is coming):
//   - ONE LABEL beside the scenario's name, in a slot of fixed width so that the search box keeps its place. It says
//     where the scenario is kept and how that stands, in words that are never cut (the file's name is shortened in the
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
  chooseFolder, listCopies, copyText, replaceStory, describeCopy, keepPresentForReplacing, bringUpToDate, goAheadWithout,
  keepMineBeforeLoadingOther, keepThisTabInstead,
} from '../sim/storyFile.js';
import { fileAccess } from '../sim/fileAccess.js';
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
  // A build without the scenario file (STORY_FILE_ON false) has no label for it and no menu items: nothing on the page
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
    const short = s.fileName ? shortName(s.fileName, 34) : 'the file';
    if (s.behind) {
      return s.tabs?.kept === false
        ? { id: 'behind:not-kept', tone: 'bad', text: 'Another tab has saved this scenario. What this tab holds could NOT be kept as a copy: it is on screen only. Download a copy.' }
        : { id: 'behind', tone: 'bad', text: 'Another tab has saved this scenario. Changes made here are kept only as a copy until you choose.' };
    }
    if (s.status === 'question' && s.question) {
      const k = s.question.kind;
      return {
        id: `question:${k}:${s.question.relation}`, tone: 'warn',
        text: k === 'unreadable' ? `${short} cannot be read as a scenario. Nothing has been written to it.`
          : k === 'newer' ? `${short} was saved by a newer version of this tool. It is left exactly as it is.`
            : k === 'empty' ? `${short} is empty. Nothing has been written to it.`
              : k === 'partial' ? `Part of ${short} could not be read, so it is not being written to.`
                : k === 'missing' ? `${short} is not where it was. Nothing has been written.`
                  : `${short} and the scenario in this browser differ. Nothing has been overwritten.`,
      };
    }
    if (s.status === 'refused') return { id: 'refused', tone: 'bad', text: `Not saving to ${short}: the browser was not allowed to write to it.` };
    if (s.status === 'failed' && s.fileProblem?.kind === 'no-copy') return { id: 'failed:no-copy', tone: 'bad', text: `No copy could be kept of what ${short} holds, so it was not replaced.` };
    if (s.status === 'failed' && s.fileProblem) return { id: `failed:${s.fileProblem.kind}`, tone: 'bad', text: `Not saved: ${reason(s.fileProblem)[0]} (${shortName(file, 34)}).` };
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
    if (s.busy === 'asking') { name = ''; words = 'Choose Allow in the browser\'s question'; tone = 'warn'; title = 'The browser is asking whether this page may write to your scenario file. Choose Allow. (In Microsoft Edge the highlighted button is the other one.)'; }
    else if (s.behind) { name = ''; words = 'NOT saving · another tab is ahead'; tone = 'bad'; title = 'Another tab or window has saved this scenario since this one loaded it. Click to see what to do.'; }
    else if (!s.fileName) {
      name = '';
      if (s.browserProblem) { words = 'NOT saved'; tone = 'bad'; title = 'The browser did not save your last changes. Click to see what to do.'; }
      else { words = 'In this browser only'; tone = 'quiet'; title = s.supported ? 'Your scenario is kept inside this browser only. Click to keep it in a file of your own.' : 'Your scenario is kept inside this browser only. Click for more.'; }
    } else if (s.status === 'waiting') {
      // (the remembered file may not be the file of the scenario on screen: after the example took the screen, say)
      name = ''; words = s.thisStory === false ? `Open ${short}…` : `Keep saving to ${short}`; tone = 'go'; button = true;
      title = `Your scenario file ${s.fileName} is waiting: your changes are kept in this browser, but not yet in the file. Click, and when the browser asks “Allow this site to edit ${s.folderName ? `files in ${s.folderName}` : s.fileName}?”, choose Allow. The browser asks this each time the tool is opened.`;
    } else if (s.status === 'saving') { words = '· saving…'; title = `The scenario has changed and ${s.fileName} is being brought up to date.`; }
    else if (s.status === 'checking') { words = '· checking…'; title = `Looking at ${s.fileName}…`; }
    else if (s.status === 'saved') { words = s.savedAt ? `· saved ${clock(s.savedAt)}` : '· saved'; tone = s.browserProblem ? 'warn' : ''; title = `${s.fileName} holds the scenario on screen, as last read at ${s.savedAt ? clock(s.savedAt) : 'an unknown time'}. It is written after every change, and looked at again once a minute while this tab is in view. Click for more.`; }
    else if (s.status === 'held') { words = '· not saving yet'; tone = 'warn'; title = `${s.fileName} is not being written while the message on screen is open.`; }
    else if (s.status === 'refused') { words = '· NOT saving'; tone = 'bad'; title = 'The browser was not allowed to write to the file. Click to see what to do.'; }
    else if (s.status === 'question') { words = '· needs your answer'; tone = 'warn'; title = 'Click to see the question.'; }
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
   * A question with named buttons and NOTHING highlighted (unless `primary` names one). The keyboard starts on Cancel.
   * @returns {Promise<string|null>} the button's key, or null when it was cancelled or closed
   */
  function ask(title, html, buttons, { primary = null, wide = false, cancel = 'Cancel' } = {}) {
    return new Promise((resolve) => {
      let got = null;
      const foot = h(`<div class="btn-row story-about-actions"><button class="btn" data-a="--cancel">${esc(cancel)}</button><span class="spacer"></span>${buttons.map(([k, label, hint]) => `<button class="btn${k === primary ? ' primary' : ''}" data-a="${k}"${hint ? ` title="${esc(hint)}"` : ''}>${esc(label)}</button>`).join('')}</div>`);
      const m = openModal({ title, body: h(`<div class="story-dialog">${html}</div>`), footer: foot, className: `story-modal${wide ? ' story-wide' : ''}`, onClose: () => resolve(got) });
      foot.addEventListener('click', (ev) => { const b = ev.target.closest('button[data-a]'); if (!b) return; if (b.dataset.a !== '--cancel') got = b.dataset.a; m.close(); });
      foot.querySelector('[data-a="--cancel"]').focus();
    });
  }
  /**
   * Give a text to the user as a file, and say whether it is KNOWN to have been saved. Where the browser has the file
   * functions, he chooses where, the text is written and read back. Elsewhere (Firefox) it is an ordinary download,
   * which a page cannot check: 'unchecked'.
   * @returns {Promise<'saved'|'unchecked'|null>} null: cancelled, or it could not be written
   */
  async function hand(name, text) {
    if (!fileAccess.supported()) { download(name, text); return 'unchecked'; }
    try {
      const handle = await fileAccess.pickSave(name);
      if (!handle) return null;
      await fileAccess.write(handle, text);
      return (await fileAccess.read(handle)).text === text ? 'saved' : null;
    } catch { return null; }
  }

  /**
   * No copy could be kept of something that is about to be replaced: nothing has been changed. Offer the text as a
   * download; "Go ahead" becomes available only once that download has been made from this message.
   * @returns {Promise<boolean>} true: he has the text and said to go ahead
   */
  function refusal({ text, what, fileName }) {
    return new Promise((resolve) => {
      const thing = what === 'file' ? 'what the file holds now' : what === 'other-tab' ? 'the scenario the other tab saved' : 'the scenario as it is now';
      const checked = fileAccess.supported();
      const body = h(`<div class="story-dialog">
        <p><b>Nothing was changed</b>, because the browser could not keep a copy of ${thing} first (its store for the earlier copies refused it or did not answer: it may be full, or switched off as in some private windows).</p>
        <p>Save ${thing} as a file. ${checked ? 'When it has been written and read back, you can go ahead.' : 'After you have saved the download, you can go ahead (this browser cannot tell the tool whether you did).'}</p>
      </div>`);
      const foot = h(`<div class="btn-row"><button class="btn" data-a="cancel">Cancel</button><span class="spacer"></span><button class="btn primary" data-a="download">Save it as a file…</button><button class="btn" data-a="go" disabled title="Available once it has been saved as a file">${checked ? 'Go ahead' : 'I have saved the download: go ahead'}</button></div>`);
      let go = false;
      const m = openModal({ title: 'A copy could not be kept', body, footer: foot, className: 'story-modal', onClose: () => resolve(go) });
      foot.querySelector('[data-a=cancel]').addEventListener('click', () => m.close());
      foot.querySelector('[data-a=download]').addEventListener('click', async () => {
        const base = (fileName ?? store.get().scenarioName ?? 'scenario').replace(/\.solarsystem\.json$|\.json$/i, '').replace(/[\\/:*?"<>|]+/g, '-');
        const got = await hand(`${base} as it was.solarsystem.json`, text);
        if (!got) { app.toast('It was not saved. Nothing has been changed.', 'error', 6000); return; }
        app.toast(got === 'saved' ? 'Saved as a file, and read back.' : 'The download has been started.', 'success', 6000);
        const b = foot.querySelector('[data-a=go]');
        b.disabled = false; b.title = '';
      });
      foot.querySelector('[data-a=go]').addEventListener('click', () => { go = true; m.close(); });
    });
  }
  /**
   * Run an action that keeps copies first. If a copy could not be kept, the text is offered as a file, and on his
   * say-so the action runs again with THAT text named as downloaded: only the copy of that text is skipped, so the
   * same action can ask more than once (the scenario on screen, then what the file holds).
   */
  async function guarded(action, fileName) {
    let res = await action({});
    for (let i = 0; i < 4 && res?.noCopy && (await refusal({ text: res.text, what: res.what, fileName: res.name ?? fileName })); i++) res = await action({ downloaded: res.text });
    return res;
  }

  const afterLoad = (res, message) => {
    app.afterScenarioLoad();
    app.toast(message, 'success', 6000);
    showMoonNotice(app, res.report);
  };

  // ---------------------------------------------------------------- the actions
  const api = {
    /** The scenario's menu: Save to a file… */
    async saveToFile() {
      if (api.behindFirst()) return;
      // (Windows replaces an existing file chosen in its Save dialog before this page sees it: he is told so first)
      if (!(await ask(storyFile.get().fileName ? 'Save to a different file' : 'Save to a file', `<p>Choose where your scenario is to be kept, under a <b>new name</b>. Every change is then written to that file.</p>
        <p class="msg warn"><b>Do not choose a file that already exists.</b> The Save dialog would ask “Replace it?”, and on Yes the browser can empty that file at once, before this tool has seen what it held or kept a copy. To carry on with a scenario file you already have, use <b>Open a scenario file…</b> instead (click the scenario\'s name at the top).</p>`, [['go', 'Choose where…']], { primary: 'go' }))) return;
      let res = await guarded((o) => saveToFile(o));
      if (res.occupied && !res.newer) {
        // the file he chose holds something: he is shown what, NOTHING is highlighted, and only that very text may be replaced
        const yes = await ask('That file already holds something', `<p><b>${esc(res.name)}</b> already holds ${res.readable ? `the scenario “<b>${esc(res.summary.name)}</b>” (${counts(res.summary)}${res.summary.savedAt ? `, saved ${esc(longTime(res.summary.savedAt))}` : ''})` : 'a text that is not a scenario this tool can read'}.</p>
          <p>Nothing has been written. If you replace it, what it holds now is kept among the earlier copies first.</p>`, [['replace', `Replace what ${shortName(res.name, 30)} holds`]]);
        if (!yes) return;
        const text = res.text;
        res = await guarded((o) => saveToFile({ replace: text, ...o }));
      }
      if (res.behind) { openBehind(); return; }
      if (res.cancelled || res.noCopy) return;
      if (res.occupied) { showProblem(res.newer ? 'That file is from a newer version of the tool' : 'The file changed while you were deciding', res.newer ? `<p><b>${esc(res.name)}</b> was saved by a newer version of this tool, which this version cannot read. It is left exactly as it is. Choose another name.</p>` : '<p>Nothing was written. Choose Save to a file… again to see what it holds now.</p>'); return; }
      if (res.replaced) { showProblem('Nothing was saved to that file', '<p>Another scenario was put on screen while the file was being chosen, so the file you chose was not written to.</p>'); return; }
      if (res.unreadable) { showProblem('That file could not be read', `<p>Nothing was written. ${esc(res.message || '')}</p><p>Your scenario is still kept in this browser.</p>`); return; }
      const s = storyFile.get();
      if (!res.ok && res.message != null) { showProblem('No file could be chosen', `<p>The browser did not open its Save dialog, or refused the place chosen. It said: “${esc(res.message || '(nothing)')}”</p><p>Nothing was changed. Your scenario is still kept in this browser; <b>Download a copy</b> (click the scenario\'s name at the top) gives you a file in any case.</p>`); return; }
      if (res.ok) {
        app.toast(`Saved to ${s.fileName}. Every change is written there from now on.`, 'success', 7000);
        if (!res.remembered) app.toast('This browser could not remember the file for next time. Next time, click the scenario\'s name at the top, then Open a scenario file…, and choose it again.', 'error', 12000);
      } else openProblem();
    },
    /** The scenario's menu: Open a scenario file… */
    async openFile() {
      const res = await pickStoryFile();
      if (res.cancelled) return;
      if (!res.ok) { showProblem('That file could not be opened', res.newer ? `<p><b>${esc(res.name)}</b> was saved by a newer version of this tool, which this version cannot read. It is left exactly as it is, and nothing was changed.</p>` : `<p>It is not a scenario this tool can read.</p><ul>${(res.errors ?? []).map((e) => `<li>${esc(e)}</li>`).join('')}</ul><p>Nothing was changed.</p>`); return; }
      if (api.behindFirst()) return;
      const p = res.pick;
      const now = store.get().scenarioName;
      const body = h(`<div class="story-dialog">
        <p>Open “<b>${esc(p.summary.name)}</b>” from ${esc(p.name)} (${counts(p.summary)}${p.summary.savedAt ? `, saved ${esc(longTime(p.summary.savedAt))}` : ''}) in place of “${esc(now)}”?</p>
        <p>The scenario on screen is kept among the earlier copies first. From then on your changes are saved to that file; the browser may ask you to allow it.</p>
        ${p.skipped.length ? `<p class="msg warn"><b>${p.skipped.length === 1 ? 'One thing in this file cannot be read' : `${p.skipped.length} things in this file cannot be read`} by this tool and will not be on screen:</b></p><ul>${p.skipped.map((e) => `<li>${esc(e)}</li>`).join('')}</ul><p>The file is kept as it is, among the earlier copies, and it is <b>not written to</b> until you say so: writing the scenario back would remove ${p.skipped.length === 1 ? 'that thing' : 'those things'} from it.</p>` : ''}
        ${p.notShown?.length ? `<p class="msg info"><b>${p.notShown.length === 1 ? 'One thing in this file is not shown' : `${p.notShown.length} things in this file are not shown`} by this version of the tool</b> (a newer version may have written ${p.notShown.length === 1 ? 'it' : 'them'}):</p><ul>${p.notShown.map((e) => `<li>${esc(e)}</li>`).join('')}</ul><p>${p.notShown.length === 1 ? 'It stays' : 'They stay'} in the file exactly as ${p.notShown.length === 1 ? 'it is' : 'they are'}, and ${p.notShown.length === 1 ? 'is' : 'are'} written back unchanged with every save.</p>` : ''}
        ${p.older ? '<p class="msg info">This file was saved before the positions of moons, asteroids and comets were corrected. Its trips are worked out again when it is opened, and <b>the file is then rewritten</b> with the new dates. The file as it is now is kept among the earlier copies first, and the next message offers it as a download.</p>' : ''}
      </div>`);
      const foot = h('<div class="btn-row"><button class="btn" data-a="cancel">Cancel</button><span class="spacer"></span><button class="btn primary" data-a="ok">Open it</button></div>');
      const yes = await new Promise((resolve) => {
        let ok = false;
        const m = openModal({ title: 'Open this scenario file?', body, footer: foot, className: 'story-modal', onClose: () => resolve(ok) });
        foot.querySelector('[data-a=cancel]').addEventListener('click', () => m.close());
        foot.querySelector('[data-a=ok]').addEventListener('click', () => { ok = true; m.close(); });
      });
      if (!yes) return;
      const done = await guarded((o) => adoptStoryFile(p, { beforeLabel: `“${now}”, before ${p.name} was opened in its place`, ...o }), p.name);
      if (done.noCopy) return;
      if (done.behind) { openBehind(); return; }
      if (done.changed) { showProblem('The file changed while you were deciding', `<p><b>${esc(p.name)}</b> is no longer what the question showed, or the scenario on screen changed meanwhile. Nothing was changed. Open it again to see how it stands now.</p>`); return; }
      if (!done.ok) { showProblem('That file could not be opened', `<ul>${(done.errors ?? []).map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`); return; }
      // ("saved to it from now on" only when that is so: the browser allowed it and the file is in step)
      afterLoad(done, done.mayWrite && storyFile.get().status === 'saved' ? `Opened ${p.name}. Your changes are saved to it from now on.` : `Opened ${p.name}.`);
      if (storyFile.get().status === 'question') openQuestion();
    },
    /** The scenario's menu: Go back to an earlier copy… */
    openCopies: () => openCopies(),
    openAbout: () => openAbout(),
    /**
     * For the dialogs that replace the scenario on screen with ANOTHER scenario (new, example, import): keep the present one
     * as a copy (checked) and let the scenario file go, so that the other scenario can never be written into it. When no
     * copy can be kept, nothing goes ahead unless he downloads the present scenario from the message and says so.
     * @returns {Promise<boolean>} true: go ahead
     */
    async beforeReplacing(label) {
      // kept until what is kept is what is on screen (he can type while a slow store answers); the caller puts the new
      // scenario on screen the moment this returns
      let downloaded = null;
      for (let i = 0; i < 4; i++) {
        const mine = await keepPresentForReplacing(label, { downloaded });
        if (mine.kept) { letFileGo(); return true; }
        if (!(await refusal({ text: mine.text, what: 'screen' }))) return false;
        downloaded = mine.text;
      }
      return false;
    },
    /** A tab that is behind another tab chooses between the two before anything else replaces its scenario. Returns true when it is. */
    behindFirst() {
      if (!storyFile.get().behind) return false;
      openBehind();
      return true;
    },
    /**
     * One sentence for the dialogs that replace the scenario, about the scenario file ('' when there is none). The file is
     * brought up to date first where that needs no question, and the sentence says what it holds THEN: nothing is
     * claimed that is not so.
     */
    async fileSentence() {
      const st = await bringUpToDate();
      if (!st.file) return '';
      if (st.holds === 'present') return ` ${st.file} holds the scenario you have now and stays as it is; the new one is not in a file until you click the scenario\'s name at the top and choose Save to a file…`;
      if (st.holds === 'not-open') return ` ${st.file} has not been opened on this visit, so it does not have the changes made since; it stays as it is. (To bring it up to date first: Cancel, then click “Keep saving to …” at the top.)`;
      return ` ${st.file} does NOT hold the scenario you have now (it could not be brought up to date) and stays as it is: the present scenario is then among the earlier copies only.`;
    },
    /** Can this browser save straight to a file? (The import dialog words its advice by this.) */
    supported: () => storyFile.get().supported,
    /** True in a build made without the scenario file (the dialogs then say nothing of files this build cannot reach). */
    off: !STORY_FILE_ON,
    /** The scenario file's state as it is now (for the tests, which read it through window.__ssm.app.storyFile). */
    state: () => storyFile.get(),
  };

  /** Close a dialog as soon as the state it was opened for has gone: a stale dialog offers buttons that no longer fit. */
  function whileStill(m, still, then = null) {
    const off = storyFile.subscribe((now) => { if (!still(now)) { off(); m.close(); then?.(); } });
    return off;
  }

  // ---------------------------------------------------------------- a save that failed, a refusal, a full browser storage
  function openProblem() {
    const s = storyFile.get();
    if (s.status === 'failed' && s.fileProblem?.kind === 'no-copy') return openNoCopy();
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
    let off = () => {};
    const m = openModal({ title: fileTrouble ? 'Your scenario file is not being saved' : 'The browser did not save your last changes', body, footer: foot, className: 'story-modal', onClose: () => off() });
    // (the trouble it describes: when the state is another one, this dialog goes, and what belongs to the new state is one click away)
    off = whileStill(m, (now) => now.status === s.status && (now.fileProblem?.kind ?? null) === (s.fileProblem?.kind ?? null) && now.behind === s.behind);
    const on = (a, fn) => foot.querySelector(`[data-a=${a}]`)?.addEventListener('click', fn);
    on('close', () => m.close());
    on('retry', () => { m.close(); retrySave(); });
    on('save', () => { m.close(); api.saveToFile(); });
    on('download', doExport);
    on('stop', async () => { await stopUsingFile(); m.close(); });
  }

  /** What the file holds could not be kept as a copy, so it was not replaced: it is offered as a file, and only then "Go ahead". */
  function openNoCopy() {
    const s = storyFile.get(), text = s.fileProblem.text;
    const checked = fileAccess.supported();
    const body = h(`<div class="story-dialog">
      <p><b>${esc(s.fileName)} was not written.</b> What it holds now would have been replaced, and the browser could not keep a copy of that first.</p>
      <p>Save what the file holds as a file of its own. ${checked ? 'When it has been written and read back, you can go ahead.' : 'After you have saved the download, you can go ahead (this browser cannot tell the tool whether you did).'} Your own changes are kept in this browser meanwhile.</p>
    </div>`);
    const foot = h(`<div class="btn-row"><button class="btn" data-a="close">Close</button><span class="spacer"></span><button class="btn primary" data-a="download">Save what the file holds…</button><button class="btn" data-a="go" disabled title="Available once it has been saved as a file">${checked ? 'Go ahead' : 'I have saved the download: go ahead'}</button></div>`);
    let off = () => {};
    const m = openModal({ title: 'A copy could not be kept', body, footer: foot, className: 'story-modal', onClose: () => off() });
    off = whileStill(m, (now) => now.status === 'failed' && now.fileProblem?.kind === 'no-copy' && now.fileProblem.text === text);
    const on = (a, fn) => foot.querySelector(`[data-a=${a}]`)?.addEventListener('click', fn);
    on('close', () => m.close());
    on('download', async () => {
      const got = await hand(`${baseName(s.fileName)} as it was.solarsystem.json`, text);
      if (!got) { app.toast('It was not saved. Nothing has been changed.', 'error', 6000); return; }
      foot.querySelector('[data-a=go]').disabled = false;
    });
    on('go', () => { off(); m.close(); goAheadWithout(text); });
  }

  // ---------------------------------------------------------------- another tab has the newer scenario
  function openBehind() {
    const s = storyFile.get(), t = s.tabs ?? { relation: 'both-changed', preferred: null, changedHere: false, kept: null };
    const how = t.relation === 'untagged' ? 'What the other tab saved comes from <b>an older copy of the tool</b>, which keeps no record of versions: the tool cannot tell which of the two is the later one, and the older copy may have changes of its own.'
      : t.relation === 'older' ? 'What the other tab saved is <b>an earlier version</b> of the scenario this tab holds.'
        : t.relation === 'newer' ? 'What the other tab saved is <b>a later version</b> of the scenario, and this tab has no changes of its own.'
          : t.relation === 'other-story' ? 'The other tab holds <b>a different scenario</b>.'
            : t.relation === 'unreadable' ? 'What the other tab saved cannot be read by this version of the tool.'
              : '<b>Both tabs have changes the other does not have.</b>';
    const body = h(`<div class="story-dialog">
      <p><b>Another tab or window has saved this scenario.</b> So that neither is overwritten unseen, this tab has stopped saving: ${STORY_FILE_ON ? 'neither the browser\'s copy nor your scenario file is' : 'the browser\'s copy is not'} written from here.</p>
      <p>${how}</p>
      <p>${t.kept === false ? '<span class="msg err"><b>What this tab holds could not be kept as a copy</b> (the browser\'s store for copies refused it): it is on screen only. Download a copy now.</span>' : 'What this tab holds is kept as a copy meanwhile (click the scenario\'s name at the top, then Go back to an earlier copy…), and the copy follows every change you make here.'} Whichever you do not choose is kept among the earlier copies first.</p>
      <p class="muted small">Work in one tab only. (An older copy of the tool open in another tab does not know this rule and can still overwrite the browser's copy${STORY_FILE_ON ? '; your scenario file is then not touched without a question' : ''}.)</p>
    </div>`);
    // the highlighted button is the one the engine says loses nothing; after a split, or beside an older copy of the tool, none
    const pm = t.preferred === 'mine' ? ' primary' : '', pt = t.preferred === 'theirs' ? ' primary' : '';
    const foot = h(`<div class="btn-row story-about-actions"><button class="btn" data-a="close">Not now</button><button class="btn" data-a="download">Download a copy</button><span class="spacer"></span><button class="btn${pm}" data-a="mine" title="What the other tab saved is kept among the earlier copies first">Keep this tab's version</button><button class="btn${pt}" data-a="load" title="What this tab holds is kept among the earlier copies first">Load what the other tab saved</button></div>`);
    let off = () => {};
    const m = openModal({ title: 'Another tab has saved this scenario', body, footer: foot, className: 'story-modal', onClose: () => off() });
    off = whileStill(m, (now) => now.behind && (now.tabs?.preferred ?? null) === (t.preferred ?? null) && (now.tabs?.relation ?? null) === (s.tabs?.relation ?? null) && (now.tabs?.kept ?? null) === (t.kept ?? null), () => { if (storyFile.get().behind) openBehind(); });
    const on = (a, fn) => foot.querySelector(`[data-a=${a}]`)?.addEventListener('click', fn);
    on('close', () => m.close());
    on('download', doExport);
    on('load', async () => {
      const mine = await keepMineBeforeLoadingOther();
      if (!mine.kept && !(await refusal({ text: mine.text, what: 'screen' }))) return;
      window.location.reload();
    });
    on('mine', async () => {
      off();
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
      title = 'The scenario file is not where it was';
      html = `<p><b>${esc(s.fileName)}</b> is no longer where the tool last wrote it: it was moved, renamed or deleted, or its drive is not there. Nothing has been written. Your scenario is still kept in this browser.</p>
        <p>If you moved or renamed it, open it where it is now with <b>Open the scenario file…</b> (the tool then goes on with it there). <b>Write it again</b> makes a new file under the old name in the old place.</p>`;
      buttons = `<button class="btn" data-a="stop">Stop using this file</button>${saveElsewhere}<button class="btn" data-a="open">Open the scenario file…</button>${q.browserMayReplace ? '<button class="btn" data-a="browser">Write it again</button>' : ''}`;
    } else if (q.kind === 'unreadable') {
      title = 'The scenario file cannot be read';
      html = `<p><b>${esc(s.fileName)}</b> does not hold a scenario this tool can read: it may be damaged, or not a scenario file at all. Nothing has been written over it.</p>
        ${q.standIn ? '<p>What is on screen is the example, not your scenario, so it is not offered for writing into the file.</p>' : ''}
        <p class="muted small">If you replace it, the text it holds now is kept among the earlier copies first.</p>`;
      buttons = `<button class="btn" data-a="text">Download the file's text</button><button class="btn" data-a="stop">Stop using this file</button>${q.browserMayReplace ? '<button class="btn" data-a="browser">Replace the file with this browser\'s version</button>' : ''}`;
    } else if (q.kind === 'newer') {
      title = 'The scenario file is from a newer version of the tool';
      html = `<p><b>${esc(s.fileName)}</b> was saved by a <b>newer version of this tool</b>, which this version cannot read. It is left exactly as it is, and nothing is written to it from here.</p>
        <p>Open it with the newer version of the tool. To keep the scenario on screen in a file meanwhile, save it under another name.</p>`;
      buttons = `<button class="btn" data-a="text">Download the file's text</button><button class="btn" data-a="stop">Stop using this file</button>${saveElsewhere}`;
    } else if (q.kind === 'empty') {
      title = 'The scenario file is empty';
      html = `<p><b>${esc(s.fileName)}</b> holds nothing at all. Nothing has been written to it. (A sync tool may be in the middle of bringing it in: then wait, and look again.)</p>
        ${q.standIn ? '<p>What is on screen is the example, not your scenario, so it is not offered for writing into the file.</p>' : ''}`;
      buttons = `<button class="btn" data-a="stop">Stop using this file</button>${saveElsewhere}${q.browserMayReplace ? '<button class="btn" data-a="browser">Write the scenario into it</button>' : ''}`;
    } else if (q.kind === 'partial') {
      title = 'Part of the scenario file cannot be read';
      html = `<p><b>${esc(s.fileName)}</b> holds ${q.file.skipped.length === 1 ? 'something' : 'things'} this tool cannot read, so ${q.file.skipped.length === 1 ? 'it is' : 'they are'} not on screen:</p>
        <ul>${q.file.skipped.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>
        <p>The file is <b>not being written to</b>: writing the scenario back would remove ${q.file.skipped.length === 1 ? 'that thing' : 'those things'} from it for good. Your changes are kept in this browser meanwhile. The file as it was when it was opened is among the earlier copies.</p>`;
      buttons = `<button class="btn" data-a="stop">Stop using this file</button>${saveElsewhere}<button class="btn" data-a="browser">Write to it anyway</button>`;
    } else {
      title = q.standIn ? 'Your scenario file' : q.relation === 'other-story' ? 'The scenario file holds another scenario' : 'Two versions of your scenario';
      const lead = q.relation === 'stand-in' ? `What is on screen is the <b>example</b>, because this browser had no scenario of yours that could be read. <b>${esc(s.fileName)}</b> holds your scenario.`
        : q.relation === 'file-later' ? `<b>${esc(s.fileName)}</b> holds a <b>later version</b> than this browser: it was saved somewhere else since (another computer, another browser), or this browser's copy fell behind.`
          : q.relation === 'both-changed' ? `<b>Both have changes the other does not have:</b> <b>${esc(s.fileName)}</b> and this browser's version were both changed after they last agreed. The tool cannot say which you want.`
            : q.relation === 'file-differs' ? `<b>${esc(s.fileName)}</b> is not what it was when this browser last saw it, and the tool cannot tell that it is a later version (an older one may have been put back).`
              : q.relation === 'unknown-order' ? `<b>${esc(s.fileName)}</b> and this browser's version differ, and nothing is on record here about which grew out of which.`
                : q.relation === 'other-story' ? `<b>${esc(s.fileName)}</b> holds a <b>different scenario</b> from the one on screen.`
                  : q.browser.tagged
                    ? `<b>${esc(s.fileName)}</b> was last saved by an older copy of the tool, which keeps no count of versions, so the tool cannot tell whether it or this browser's version is the later one.`
                    : `This browser's version was last saved by an older copy of the tool, which keeps no count of versions, so the tool cannot tell whether it or <b>${esc(s.fileName)}</b> is the later one.`;
      html = `<p>${lead} Nothing has been overwritten.</p>
        <div class="story-sides">${side('The file on disk', q.file, `<dt>File changed</dt><dd>${esc(longTime(q.file.modified))}</dd>`)}${side(q.standIn ? 'On screen (the example)' : 'This browser\'s version', q.browser)}</div>
        ${q.file.skipped?.length ? `<p class="msg warn"><b>Part of the file cannot be read</b> by this version of the tool, and would not be on screen: ${esc(q.file.skipped.slice(0, 3).join(' '))}${q.file.skipped.length > 3 ? ' …' : ''}</p>` : ''}
        ${q.file.notShown?.length ? `<p class="msg info">${q.file.notShown.length === 1 ? 'One thing in the file is' : `${q.file.notShown.length} things in the file are`} not shown by this version of the tool, and stay${q.file.notShown.length === 1 ? 's' : ''} in it if you use the file: ${esc(q.file.notShown.slice(0, 3).join('; '))}${q.file.notShown.length > 3 ? ' …' : ''}.</p>` : ''}
        ${q.browserMayReplace ? '' : `<p>${q.standIn ? 'The example' : 'A different scenario'} is never written into your scenario file. ${q.standIn ? '' : 'To keep the one on screen in a file, save it to a file of its own.'}</p>`}
        <p class="muted small">Whichever you do not choose is not thrown away: it is kept among the earlier copies first (click the scenario\'s name at the top, then Go back to an earlier copy…), and nothing is replaced unless that copy could be made.</p>`;
      const pf = q.preferred === 'file' ? ' primary' : '', pb = q.preferred === 'browser' ? ' primary' : '';
      buttons = `${q.browserMayReplace ? '' : `<button class="btn" data-a="stop" title="The file stays exactly as it is">Keep this one, in this browser only</button>${q.standIn ? '' : saveElsewhere}`}${
        q.browserMayReplace ? `<button class="btn${pb}" data-a="browser">Use this browser's version</button>` : ''}<button class="btn${pf}" data-a="file">Use the file</button>`;
    }
    const body = h(`<div class="story-dialog">${html}</div>`);
    const foot = h(`<div class="btn-row story-about-actions"><button class="btn" data-a="later">Decide later</button><span class="spacer"></span>${buttons}</div>`);
    let off = () => {};
    const m = openModal({ title, body, footer: foot, className: 'story-modal story-wide', onClose: () => off() });
    // this dialog shows question number q.id. When another question (or none) is on screen, it goes, and the present one is shown.
    off = whileStill(m, (now) => now.status === 'question' && now.question?.id === q.id, () => { if (storyFile.get().status === 'question') openQuestion(); });
    const on = (a, fn) => foot.querySelector(`[data-a=${a}]`)?.addEventListener('click', fn);
    const changed = () => { off(); m.close(); app.toast('The file changed again while you were deciding. Nothing was replaced; here is how things stand now.', 'info', 8000); if (storyFile.get().status === 'question') openQuestion(); };
    const unread = () => app.toast('The file could not be read just now, so nothing was changed. The question stays; try again in a moment.', 'error', 8000);
    on('later', () => m.close());
    on('text', () => app.toast(`Downloaded ${download(`${s.fileName}.as-it-is.txt`, q.file.text)}`, 'success', 5000));
    on('stop', async () => { await stopUsingFile(); m.close(); app.toast(`${s.fileName} is left exactly as it is. The scenario on screen is kept in this browser only.`, 'info', 8000); });
    on('save', () => { m.close(); api.saveToFile(); });
    on('open', () => { m.close(); api.openFile(); });
    on('browser', async () => {
      off();
      const res = await guarded((o) => answerQuestion('browser', { id: q.id, ...o }), s.fileName);
      if (res.changed || res.stale) return changed();
      if (res.unread) return unread();
      if (res.noCopy) return;
      m.close();
      if (res.ok) app.toast(q.kind === 'missing' ? `${s.fileName} has been written again.` : `${s.fileName} now holds this browser's version. What the file held before is among the earlier copies.`, 'success', 8000);
      else if (storyFile.get().status === 'failed') openProblem();
    });
    on('file', async () => {
      off();
      const res = await guarded((o) => answerQuestion('file', { id: q.id, ...o }), s.fileName);
      if (res.changed || res.stale) return changed();
      if (res.unread) return unread();
      if (res.noCopy) return;
      m.close();
      if (res.ok) { afterLoad(res, `Now using the scenario from ${s.fileName}.${q.standIn ? '' : ' What this browser had is among the earlier copies.'}`); if (storyFile.get().status === 'question') openQuestion(); }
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
      <p>The tool keeps your scenario as you left it on each of the ${KEEP_DAYS} most recent days on which it changed, and a copy whenever a scenario is about to be replaced (the ${KEEP_BEFORE} most recently kept of those). Opening a copy puts it on screen in place of the present scenario, which is itself kept as a copy first${s.fileName ? `; ${esc(s.fileName)} then follows` : ''}.</p>
      ${list.length ? `<ul class="story-copies">${list.map((c, i) => `<li data-i="${i}"><div><b>${esc(label(c))}</b><div class="muted small">${sub(c)}${c.name && c.kind !== 'damaged' ? ` · “${esc(c.name)}”` : ''} · kept ${where(c)}</div></div>
        <span class="story-copy-actions">${c.kind === 'damaged' ? '' : '<button class="btn small primary" data-a="open">Open</button>'}<button class="btn small" data-a="download">Download</button></span></li>`).join('')}</ul>`
        : `<p class="msg info">${s.copies ? 'There are no earlier copies yet. The first is made the next time the scenario changes.' : 'This browser is not letting the tool keep copies (its database is switched off, as in some private windows). To keep copies yourself, click the scenario\'s name at the top, then Download a copy.'}</p>`}
      <p class="muted small">A copy saved before the positions of moons, asteroids and comets were corrected is a record of the old dates: opened here, its trips are worked out again and it shows the new dates.</p>
      <p class="muted small">${s.folderName ? `The copies are also written as ordinary files in “${esc(copiesFolderName(s.fileName))}”, beside your scenario file.` : `The copies are kept inside this browser. Clearing the browser's data deletes them${s.fileName ? '; your scenario file is not affected by that' : s.supported ? '. A scenario file of your own (click the scenario\'s name at the top, then Save to a file…) is not affected by that' : ', and the scenario with them: click the scenario\'s name at the top and choose Download a copy, to keep a file of your own'}.`}</p>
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
        const base = (s.fileName ?? store.get().scenarioName ?? 'scenario').replace(/\.solarsystem\.json$|\.json$/i, '').replace(/[\\/:*?"<>|]+/g, '-');
        app.toast(`Downloaded ${download(c.kind === 'damaged' ? `${base} unreadable text.txt` : `${base} ${c.kind === 'day' ? c.day : `kept ${(c.keptAt ?? c.at).slice(0, 19).replace(/[T:]/g, '-')}`}.solarsystem.json`, text)}`, 'success', 5000);
        return;
      }
      const what = c.kind === 'day' ? `the copy of ${longDay(`${c.day}T12:00:00`)}` : `the copy kept ${longTime(c.keptAt ?? c.at)}`;
      if (api.behindFirst()) { m.close(); return; }
      // which scenario is this copy? The scenario file follows only an earlier version of ITS scenario; another scenario leaves it alone.
      const tag = c.stamp?.id ?? null;
      const d = describeCopy(text, tag);
      const about = d.relation === 'same' ? ` ${d.file} is kept first and then follows (if it has changed elsewhere, or the tool is closed before the file has followed, you are asked first).`
        : d.relation === 'other' ? ` This copy is another scenario than the one in ${d.file}: that file is left exactly as it is, and the scenario you go back to is in this browser only until you save it to a file.` : '';
      const record = /\(a record: /.test(c.label ?? '') ? ' This copy is a record from before the positions of moons, asteroids and comets were corrected: its trips are worked out again, so on screen it has the new dates, not the old ones.' : '';
      if (!(await confirmModal('Go back to this copy?', `Put ${what} on screen (${counts(c)}) in place of “${store.get().scenarioName}”? The scenario as it is now is kept as a copy first, so you can come back to it from this same list.${about}${record}`, 'Go back to it'))) return;
      let res = await guarded((o) => replaceStory(text, `Before going back to ${what}`, { tag, ...o }));
      if (res.needChoice) {
        // nothing on record says whose scenario this copy is: he is asked, both ways, with nothing highlighted
        const as = await ask('Which scenario is this copy?', `<p>This copy was kept before the tool recorded which scenario a copy belongs to. Is it</p>
          <ul><li><b>an earlier version of the scenario in ${esc(d.file)}</b>? Then ${esc(d.file)} is kept first and then holds this copy (if the file is not known to hold the scenario on screen just now, you are asked once more before it is written);</li>
          <li><b>another scenario</b>? Then ${esc(d.file)} is left exactly as it is, and this one is in this browser only until you save it to a file.</li></ul>`,
          [['same', `An earlier version of the scenario in ${shortName(d.file, 24)}`], ['other', 'Another scenario']], { wide: true });
        if (!as) return;
        res = await guarded((o) => replaceStory(text, `Before going back to ${what}`, { tag, as, ...o }));
      }
      if (res.noCopy || res.needChoice) return;
      if (res.behind) { m.close(); openBehind(); return; }
      if (!res.ok) { showProblem('That copy could not be opened', `<ul>${(res.errors ?? []).map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`); return; }
      m.close();
      afterLoad(res, `Went back to ${what}. The scenario as it was a moment ago is kept too: click the scenario\'s name at the top, then Go back to an earlier copy…${res.fileLetGo ? ` ${res.fileLetGo} is left exactly as it is.` : ''}`);
    });
  }

  // ---------------------------------------------------------------- "where your scenario is kept"
  function openAbout() {
    const s = storyFile.get();
    const why = s.status === 'waiting' ? 'the browser wants your say-so again: click the label “Keep saving to …” at the top, then choose Allow.'
      : s.status === 'held' ? 'a message on screen has to be closed first.'
        : s.status === 'question' ? 'there is a question to answer first.'
          : s.status === 'refused' ? 'the browser was not allowed to.' : reason(s.fileProblem)[1];
    const body = h(`<div class="story-dialog">
      ${s.fileName
        ? `<p>Your scenario is kept in the file <b>${esc(s.fileName)}</b>${s.status === 'saved' ? `, written after every change${s.savedAt ? ` (last at ${clock(s.savedAt)})` : ''}` : ''}, and also inside this browser.</p>
           ${s.status !== 'saved' ? `<p class="msg warn">Just now the file is <b>not</b> being written: ${esc(why)}</p>` : ''}
           <p class="muted small">To work on another computer, wait until the label says “saved”, copy that file across, and on the other computer click the scenario\'s name at the top, then Open a scenario file… Each time the tool is opened the label reads “Keep saving to …”: click it, and when the browser asks, choose Allow.</p>`
        : s.supported
          ? `<p>Your scenario is kept <b>inside this browser only</b>. It is safe from day to day, but clearing the browser's data, or a full or damaged browser store, can take it away.</p>
             <p>Choose <b>Save to a file…</b> to keep it in a file of your own as well. Every change is then written to that file, and the file can be copied, backed up or taken to another computer.</p>`
          : `<p>Your scenario is kept <b>inside this browser only</b>. ${STORY_FILE_ON ? 'This browser cannot write straight to a file of yours (Microsoft Edge and Google Chrome can). ' : ''}Use <b>Download a copy</b> regularly to keep a file you control; clearing this browser's data deletes the scenario.</p>`}
      <p class="muted small">${s.folderName ? `Earlier copies of the scenario are kept in this browser and as files in “${esc(copiesFolderName(s.fileName))}”, beside the scenario file.` : s.copies ? `Earlier copies (one for each of the ${KEEP_DAYS} most recent days the scenario changed, and the ${KEEP_BEFORE} most recent copies made before a scenario was replaced) are kept inside this browser.` : 'This browser is not letting the tool keep earlier copies.'}</p>
    </div>`);
    const foot = h(`<div class="btn-row story-about-actions">
      ${s.supported ? `<button class="btn${s.fileName ? '' : ' primary'}" data-a="save">${s.fileName ? 'Save to a different file…' : 'Save to a file…'}</button><button class="btn" data-a="open">Open a scenario file…</button>` : ''}
      ${s.fileName && s.folders && !s.folderName && s.status === 'saved' ? '<button class="btn" data-a="folder" title="Choose the folder your scenario file is in. The earlier copies are then also written there as ordinary files.">Keep the earlier copies in its folder too…</button>' : ''}
      <button class="btn" data-a="copies">Earlier copies…</button><button class="btn${s.supported ? '' : ' primary'}" data-a="download">Download a copy</button>
      ${s.fileName ? '<button class="btn danger" data-a="stop">Stop saving to this file</button>' : ''}
      <span class="spacer"></span><button class="btn" data-a="close">Close</button></div>`);
    const m = openModal({ title: 'Where your scenario is kept', body, footer: foot, className: 'story-modal' });
    const on = (a, fn) => foot.querySelector(`[data-a=${a}]`)?.addEventListener('click', fn);
    on('close', () => m.close());
    on('save', () => { m.close(); api.saveToFile(); });
    on('open', () => { m.close(); api.openFile(); });
    on('copies', () => { m.close(); openCopies(); });
    on('download', doExport);
    on('stop', async () => {
      if (!(await confirmModal('Stop saving to this file?', `The tool will stop writing to ${s.fileName}. The file itself stays exactly as it is, and your scenario goes on being kept in this browser.`, 'Stop'))) return;
      await stopUsingFile();
      m.close();
    });
    on('folder', async () => {
      const res = await chooseFolder();
      if (res.cancelled) return;
      m.close();
      if (res.ok) app.toast(`Earlier copies are now also written to “${copiesFolderName(s.fileName)}”, beside ${s.fileName}.`, 'success', 8000);
      else if (res.reason === 'not-the-folder') showProblem('That is not the scenario file\'s folder', `<p>The folder you chose does not hold <b>${esc(s.fileName)}</b>. Choose the folder the scenario file itself is in. (The browser does not let a page write in a whole Documents, Desktop or Downloads folder: if the scenario file is directly in one of those, move it into a folder of its own first, then open it from there: click the scenario\'s name at the top, then Open a scenario file…)</p>`);
      else showProblem('The folder could not be used', `<p>${esc(res.message || 'The browser gave no reason.')}</p>`);
    });
  }

  // ---------------------------------------------------------------- a stored text that could not be read
  function openDamaged() {
    const partly = stored.status === 'loaded';
    const why = stored.reason === 'newer-version' ? 'it was written by a newer version of this tool than the one you have opened'
      : stored.reason === 'not-json' ? 'it is cut short or garbled' : 'it is not a complete scenario';
    const s = storyFile.get();
    const body = h(`<div class="story-dialog">
      ${partly
        ? `<p><b>Part of the scenario saved in this browser could not be read</b>, and was left out of what is on screen:</p><ul>${stored.skipped.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`
        : `<p><b>The scenario saved in this browser could not be read</b>: ${why}. What is on screen is the example, not your scenario.</p>`}
      ${stored.kept
        ? '<p>The saved text has <b>not</b> been thrown away or written over. It is kept in this browser exactly as it was found, and <b>Download the saved text</b> gives it to you as a file.</p>'
        : '<p class="msg err"><b>The browser\'s storage is full, so the saved text could not be set aside in it.</b> Save it as a file now with <b>Download the saved text</b>: once this message is closed, the next save replaces it.</p>'}
      <p>${partly ? 'If something is missing, you can' : 'You can'} go back to an earlier copy${s.supported ? ', or open your scenario file' : ''}${partly ? '.' : ', or carry on from the example.'}<span data-f="file-note"></span></p>
      ${stored.errors?.length && !partly ? `<p class="muted small">What the tool found: ${esc(stored.errors.slice(0, 3).join(' '))}</p>` : ''}
    </div>`);
    const foot = h(`<div class="btn-row story-about-actions"><button class="btn${stored.kept ? '' : ' primary'}" data-a="text">Download the saved text</button><span class="spacer"></span>
      ${s.supported ? '<button class="btn" data-a="open">Open a scenario file…</button>' : ''}<button class="btn" data-a="copies">Go back to an earlier copy…</button>
      <button class="btn${stored.kept ? ' primary' : ''}" data-a="go">${partly ? 'Carry on with what could be read' : 'Carry on with the example'}</button></div>`);
    // Saving has been held back since the text was found. It goes on once this message is closed, however it is
    // closed: the message has said so, and the text has been set aside or offered as a file.
    // (this message comes up before the remembered scenario file has been looked for: what it says of the file follows what is known)
    const note = body.querySelector('[data-f=file-note]');
    const sayFile = (now) => { const t = now.fileName ? ` Your scenario file ${now.fileName} is not touched meanwhile${partly ? '.' : ', and the example is never written into it.'}` : ''; if (note.textContent !== t) note.textContent = t; };
    sayFile(s);
    const offNote = storyFile.subscribe(sayFile);
    const m = openModal({ title: partly ? 'Part of your saved scenario could not be read' : 'Your saved scenario could not be read', body, footer: foot, className: 'story-modal story-wide', onClose: () => { offNote(); releaseDamaged(); } });
    const on = (a, fn) => foot.querySelector(`[data-a=${a}]`)?.addEventListener('click', fn);
    on('text', () => app.toast(`Downloaded ${download('saved-scenario-as-found.txt', readDamaged() ?? stored.raw ?? storedText() ?? '')}`, 'success', 6000));
    on('go', () => m.close());
    on('open', () => { m.close(); api.openFile(); });
    on('copies', () => { m.close(); openCopies(); });
  }

  // ---------------------------------------------------------------- start
  storyFile.subscribe((s) => { render(s); renderMenu(s); });
  render(storyFile.get());
  renderMenu(storyFile.get());
  const ready = startStoryFile(stored).catch(() => {});
  // (at once, not when the start has finished: the start reads the scenario file, which can take long, and saving is held meanwhile)
  if (stored.status === 'damaged' || stored.skipped?.length) openDamaged();
  else if (stored.notShown?.length) {
    const n = stored.notShown.length;
    app.toast(`${n === 1 ? 'One thing in your scenario is' : `${n} things in your scenario are`} not shown by this version of the tool: ${stored.notShown.slice(0, 2).join('; ')}${n > 2 ? ' …' : ''}. ${n === 1 ? 'It is' : 'They are'} kept, and saved along unchanged.`, 'info', 20000);
  }
  // The browser holds no scenario at all, and yet earlier copies of one are here: its storage was emptied or lost (by
  // the browser, or by clearing part of its data). The example is on screen; where the work still is, is said.
  if (stored.status === 'none') {
    ready.then(() => listCopies()).then((list) => {
      const c = list.find((x) => x.kind !== 'damaged');
      if (c) app.toast(`This browser holds no saved scenario, so the example is on screen. Earlier copies of your work are still here${c.name ? ` (the latest: “${c.name}”)` : ''}: click the scenario's name at the top, then Go back to an earlier copy…`, 'info', 30000);
    }).catch(() => {});
  }
  api.ready = ready;
  return api;
}
