// The buttons of the rebuilt interface (round 3), as calls to the rebuilt engine. Used by itself when the engine has them
// (see tabClassFor); the older interface is in tab.mjs.
//
// THE INTERFACE ITSELF DID NOT EXIST WHEN THIS WAS WRITTEN: what stands here is what the engine's comments and the builder's copy
// of the tester say it will do. Each line marked PROMISE is something the real interface has to do for a pass to mean
// anything, and has to be checked against src/ui/storyFileUi.js and src/ui/modals/importExport.js by eye or by a browser test.
import { Tab } from './tab.mjs';

const NEEDS = ['keepPresentForReplacing', 'bringUpToDate', 'goAheadWithout', 'fileStanding', 'answerQuestion', 'replaceStory', 'keepThisTabInstead', 'adoptStoryFile', 'saveToFile'];

/** Which interface goes with this engine. */
export function tabClassFor(engine) {
  if (!('keepPresentForReplacing' in engine)) return Tab;
  const missing = NEEDS.filter((n) => typeof engine[n] !== 'function');
  if (missing.length) throw new Error(`the tester does not know this engine: it lacks ${missing.join(', ')} (see tab-round3.mjs)`);
  return TabRound3;
}

export class TabRound3 extends Tab {
  /** a file that holds something is shown to him before it is replaced: choosing its name alone allows nothing */
  get asksBeforeReplacing() { return true; }

  // PROMISE: the message about a text that could not be read is put up at once, not after startStoryFile() has finished
  // (that waits for a read of the file, which can take 20 s, and saving is held meanwhile)
  begin(stored) {
    this.engine.startStoryFile(stored).catch((e) => this.errors.push(e));
    if (stored.status === 'damaged' || stored.skipped?.length) this.openDamaged();
  }
  /** PROMISE: "Go ahead" hands over the very text that was downloaded; only the copy of that text is skipped. */
  async guarded(action) {
    let res = await action({});
    for (let i = 0; i < 4 && res?.noCopy && (await this.refusal({ text: res.text })); i++) res = await action({ downloaded: res.text });
    return res;
  }
  async saveToFile(path) {
    let res;
    try {
      this.savingInto.push(path);
      res = await this.picking(path, () => this.guarded((o) => this.engine.saveToFile(o)));
      if (res.occupied && !res.newer) {
        if (res.text == null) { this.truth.report('8 a sentence that is not true', 'occupied-but-gone', `${this.name} says that ${res.name} already holds something, but it is not there.`, { tab: this }); return; }
        // PROMISE: he is asked, with nothing highlighted, and the engine is given exactly the text he was asked about
        if (!(await this.confirm('this file already holds something: replace it?', { def: null }))) return;
        const holds = this.truth.nodeOf(res.text), text = res.text;
        const again = () => { if (path) this.truth.authorise(this, path, 'save-as', holds?.key ?? null, text); };
        res = await this.guarded((o) => { again(); return this.engine.saveToFile({ replace: text, ...o }); });
      }
    } finally { this.savingInto.splice(this.savingInto.indexOf(path), 1); }
    if (res.behind) return this.openBehind();
    if (res.occupied) return this.message(res.newer ? 'that file was saved by a newer version of the tool' : 'the file changed while you were deciding');
    if (res.cancelled || res.noCopy) return;
    if (res.replaced) return this.message('the story was replaced meanwhile: nothing was saved to that file');
    if (res.unreadable) return this.message('that file could not be read: nothing was written');
    if (!res.ok && res.message != null) return this.message('no file could be chosen');
    this.adopt(path);
    if (!res.ok) this.openProblem();
  }
  async openFile(path) {
    const res = await this.picking(path, () => this.engine.pickStoryFile());
    if (res.cancelled) return;
    if (!res.ok) return this.message('that file could not be opened');
    const p = res.pick;
    if (!(await this.confirm('open this story file?'))) return;
    this.incoming = { node: this.truth.nodeOf(p.text), how: 'file' };
    const done = await this.guarded((o) => this.engine.adoptStoryFile(p, { beforeLabel: 'before a file was opened', ...o }));
    if (done.ok) { this.adopt(path); if (this.incoming) this.incoming.done = true; this.noticeScreen(); }
    this.incoming = null;
    if (done.behind) return this.openBehind();
    if (done.changed) return this.message('the file changed while you were deciding: open it again');
    if (done.noCopy) return;
    if (!done.ok) return this.message('that file could not be opened');
    if (done.partial) this.openQuestion();
  }
  // PROMISE: keepPresentForReplacing, not keepPresentStory, and the new story is put on screen the moment this returns
  async beforeReplacing(label) {
    let downloaded = null;
    for (let i = 0; i < 4; i++) {
      const mine = await this.engine.keepPresentForReplacing(label, { downloaded });
      if (mine.kept) { this.engine.letFileGo(); return true; }
      if (!(await this.refusal({ text: mine.text }))) return false;
      downloaded = mine.text;
    }
    return false;
  }
  /** PROMISE: "X holds the story you have now" is said only when the engine has just found it so. No allowance for a recent edit here. */
  async fileSentence() {
    const s = await this.engine.bringUpToDate();
    if (s.holds !== 'present' || this.dead) return;
    this.untrueSentence(s.file);
  }
  async replaceBy(question, label, incoming, make) {
    if (this.status().behind) return this.openBehind(); // PROMISE: a tab that is behind chooses between the tabs first
    await this.fileSentence();
    if (!(await this.confirm(question)) || !(await this.beforeReplacing(label))) return;
    this.incoming = incoming;
    this.scenario.applyScenario(make(), 'replace');
    this.scenario.saveNow(); this.noticeScreen();
  }
  newEmpty() { return this.replaceBy('new empty scenario?', 'before a new empty scenario', { how: 'empty' }, () => this.scenario.emptyScenario()); }
  loadExample() { return this.replaceBy('load the example?', 'before the example', { how: 'example' }, () => this.example()); }
  importReplace(path) {
    const f = this.world.file(path, this);
    let parsed;
    try { const res = this.scenario.validateScenario(JSON.parse(f.text)); if (!res.ok) return undefined; parsed = this.mod('migrate.js').migrateScenario(res.scenario).scenario; } catch { return undefined; }
    // PROMISE: an import is a story of its own: a new tag, and no past
    return this.replaceBy('replace the story by the imported one?', 'before an import', { node: this.truth.nodeOf(f.text), how: 'import' }, () => ({ ...parsed, story: { id: this.scenario.emptyScenario().story.id, rev: 0 } }));
  }
  openProblem() {
    super.openProblem();
    const p = this.status().fileProblem, d = this.dialogs.at(-1);
    // PROMISE: a text of the file's that could not be kept as a copy is offered as a download, and only then "go ahead"
    if (p?.kind === 'no-copy') d.buttons.download = () => { this.download(p.text); d.buttons['go ahead'] = () => { d.close(); return this.engine.goAheadWithout(p.text); }; };
  }
  /** The highlighted button is what the engine says is preferred, whatever it says: whether that is safe is judged, not assumed. */
  behindDefault() { const p = this.status().tabs?.preferred ?? null; return p === 'theirs' ? 'load the newer story' : p === 'mine' ? 'keep this tab\'s version' : null; }
  openBehind() { super.openBehind(); this.dialogs.at(-1).buttons.download = () => this.downloadPresent(); }

  /** PROMISE: no button that writes over a file, or makes it again, is highlighted in the questions 'missing', 'unreadable' and 'empty'. */
  questionButtons(q, { stop, elsewhere, browser, useFile }) {
    const b = {};
    if (q.kind === 'missing') { b.stop = stop; b['save to a file'] = elsewhere; b['open a story file'] = (d, p) => { d.close(); return this.openFile(p); }; if (q.browserMayReplace) b['write it again'] = browser; return { b, def: null }; }
    if (q.kind === 'unreadable') { b.download = () => this.download(q.file.text); b.stop = stop; if (q.browserMayReplace) b['replace the file'] = browser; return { b, def: null }; }
    if (q.kind === 'empty') { b.stop = stop; b['save to a file'] = elsewhere; if (q.browserMayReplace) b['write the story into it'] = browser; return { b, def: null }; }
    if (q.kind === 'newer') { b.download = () => this.download(q.file.text); b.stop = stop; b['save to a file'] = elsewhere; return { b, def: null }; }
    return super.questionButtons(q, { stop, elsewhere, browser, useFile });
  }
  /** PROMISE: a dialog hands over the number of the question it shows. */
  answer(choice, q, o) { return this.engine.answerQuestion(choice, { id: q.id, ...o }); }

  /** Go back to a copy: where no tag tells which story it is, he is asked, with nothing highlighted. */
  async goBack(text, c) {
    const o1 = { tag: c.stamp?.id ?? null };
    const res = await this.guarded((o) => this.engine.replaceStory(text, 'before going back', { ...o1, ...o }));
    if (!res.needChoice) return res;
    const as = await new Promise((resolve) => { let a = null; const q = this.dialog('is this copy the story in the file?', { cancel: () => q.close(), 'an earlier version of it': () => { a = 'same'; q.close(); }, 'another story': () => { a = 'other'; q.close(); } }, { onClose: () => resolve(a) }); });
    if (!as) return { ok: false, noCopy: true };
    if (as === 'same') {
      // he has said that the file named in the question, which holds the story he has now, is to hold this copy
      const path = this.filePath(), f = path && this.world.files.get(path);
      if (f && this.truth.keyOf(f.text).key === this.node?.key) this.truth.authorise(this, path, 'answer', this.node.key, f.text);
    }
    return this.guarded((o) => this.engine.replaceStory(text, 'before going back', { ...o1, as, ...o }));
  }
}
