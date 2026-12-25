// One open tab of the tool: its own instance of the engine, started as src/main.js starts it, and the buttons that
// src/ui/storyFileUi.js and src/ui/modals/importExport.js put on screen, as calls to the engine.
//
// THIS FILE AND tab-round3.mjs ARE THE ONLY ONES THAT KNOW THE ENGINE'S FUNCTIONS AND THE DIALOGS. When the interface layer changes which button is
// offered, which one is highlighted, or what it calls, the change has to be copied here (each dialog below names the
// function of storyFileUi.js it mirrors).
import { keyOfDoc } from './truth.mjs';
import { baseOf } from './world.mjs';

let exampleCache = new Map();

export class Tab {
  constructor(world, loader, { name, random, permission = false, profile = world.home }) {
    Object.assign(this, { world, name, profile, dead: false, listeners: {}, looks: new Map(), peeks: new Map(), pick: null, using: null, reading: null, returnedAt: -Infinity, auth: new Map(), history: [], dialogs: [], nextPicks: [], answers: [], savingInto: [], clickedAt: -Infinity, editedAt: -Infinity, lsRefusedAt: -Infinity, untrueSince: null, node: null, incoming: null, errors: [] });
    this.grants = { read: new Set(permission ? profile.lastGrants?.read : []), write: new Set(permission ? profile.lastGrants?.write : []) };
    this.env = world.envFor(this, { random });
    this.mod = loader.instantiate(this.env);
    this.engine = this.mod('storyFile.js'); this.scenario = this.mod('scenario.js'); this.store = this.mod('store.js').store;
    this.rules = this.mod('storyRules.js');
    const t = world.truth;
    t.limits = { before: this.rules.KEEP_BEFORE ?? 20, day: this.rules.KEEP_DAYS ?? 14, damaged: this.rules.KEEP_DAMAGED ?? 3 };
  }
  get truth() { return this.world.truth; }
  fire(type, ev = {}) {
    let asked = false;
    const e = { type, preventDefault() { asked = true; }, set returnValue(v) { asked = v !== undefined; }, ...ev };
    for (const fn of [...(this.listeners[type] ?? [])]) { try { if (fn(e) !== undefined && type === 'beforeunload') asked = true; } catch (err) { this.errors.push(err); } }
    return asked;
  }

  // ---------------------------------------------------------------- what the tester reads off the tool
  /** the label in the top bar says the story is saved in the file (storyFileUi.js render) */
  saysSaved() { const s = this.engine.storyFile.get(); return s.ready && !s.busy && !s.behind && !!s.fileName && s.status === 'saved'; }
  status() { return this.engine.storyFile.get(); }
  held() { return this.scenario.savingHeld(); }
  /** the path of the story file in use: the one taken on last in this tab, or the one remembered from an earlier visit */
  filePath() {
    const name = this.status().fileName;
    if (!name) return null;
    return this.using?.endsWith(`/${name}`) ? this.using : this.profile.pathOf.get(name) ?? null;
  }
  /** The file picked in the Open dialog is now the one in use. */
  adopt(path) {
    if (!path) return;
    if (this.pick?.path === path) this.pick.taken = true;
    const l = this.peeks.get(path); this.peeks.delete(path);
    if (l && !((this.looks.get(path)?.seq ?? -1) > l.seq)) this.looks.set(path, l);
    this.using = path; this.profile.pathOf.set(baseOf(path), path);
  }
  /** When this tab last looked at a file, by whatever way. */
  lookAt(path) { const a = this.looks.get(path), b = this.peeks.get(path); return !a ? b ?? null : !b || a.at > b.at ? a : b; }
  screenKey() {
    const s = this.store.get(), c = this.cached;
    if (c && c.objects === s.objects && c.events === s.events && c.name === s.scenarioName && c.hidden === s.hiddenIds) return c.key;
    this.cached = { objects: s.objects, events: s.events, name: s.scenarioName, hidden: s.hiddenIds, key: keyOfDoc(JSON.parse(JSON.stringify(this.scenario.serializeScenario()))) };
    this.truth.dirty = true;
    return this.cached.key;
  }

  // ---------------------------------------------------------------- the record of what is on screen
  setNode(n) { this.node = n; this.history.push(n); this.truth.dirty = true; }
  /** The user has just changed the story. */
  edited(what) {
    const { key, core } = this.screenKey();
    if (key === this.node?.key) return false;
    this.editedAt = this.world.now;
    // (an edit that only undoes his changes to the example leaves the tool's own example: nothing to lose)
    const required = !(this.truth.byKey.get(key) ?? []).some((n) => n.pristine);
    this.setNode(this.truth.add({ key, core, from: this.node, required, what: `${what} in ${this.name}` }));
    return true;
  }
  /** The engine has put something else on screen (or nothing has changed). */
  noticeScreen() {
    if (this.dead || !this.node) return;
    const { key, core } = this.screenKey(), inc = this.incoming;
    if (key === this.node.key) { if (inc?.how === 'file' && inc.node.key === key && inc.done) { this.setNode(inc.node); this.incoming = null; } return; }
    if (inc?.how === 'copy' && inc.node.key === key) this.setNode(this.truth.add({ key, core, from: inc.node, after: inc.node.lineage === this.node.lineage || (inc.node.pristine && this.node.supKeys.has(inc.node.key)) ? this.node : null, lineage: inc.node.lineage, required: !inc.node.pristine, pristine: inc.node.pristine, what: `${inc.node.what} (gone back to in ${this.name})` }));
    else if (inc?.node?.key === key) this.setNode(inc.node);
    else if (inc?.how === 'example' || inc?.how === 'empty') this.setNode(this.truth.add({ key, core, pristine: inc.how, required: false, what: inc.how === 'example' ? 'the example' : 'an empty story' }));
    else { const seen = inc?.node ? null : this.truth.byKey.get(key)?.at(-1); this.setNode(seen ?? this.truth.add({ key, core, lossyOf: inc?.node ?? this.node, required: false, what: `${(inc?.node ?? this.node).what}, with something left out` })); }
    this.incoming = null;
  }

  // ---------------------------------------------------------------- start (src/main.js, then initStoryFileUi)
  example() {
    const day = Math.floor(this.world.wall(this) / 86_400_000);
    if (!exampleCache.has(day)) { if (exampleCache.size > 400) exampleCache = new Map(); exampleCache.set(day, JSON.stringify(this.scenario.exampleScenario(day + 2440587.5))); }
    const doc = JSON.parse(exampleCache.get(day));
    if (doc.story) doc.story.id = this.scenario.emptyScenario().story.id; // (a new tag each time, as the real one)
    return doc;
  }
  open() {
    const raw = this.profile.ls.get(this.scenario.STORAGE_KEY) ?? null;
    const found = raw ? this.truth.nodeOf(raw) : null;
    const stored = this.stored = this.scenario.loadStored();
    if (stored.status !== 'loaded') {
      this.scenario.applyScenario(this.example(), 'replace');
      const { key, core } = this.screenKey();
      this.setNode(this.truth.add({ key, core, pristine: 'example', required: false, what: 'the example' }));
    } else { this.node = found; this.history.push(found); this.incoming = { node: found, how: 'load' }; this.noticeScreen(); this.incoming = null; }
    this.scenario.startAutosave();
    if (stored.status === 'none') this.scenario.saveNow();
    if (stored.status === 'loaded' && !stored.skipped?.length && this.scenario.savingHeld()) this.openUpgrade(raw);
    this.begin(stored);
    this.engine.storyFile.subscribe(() => {});
  }
  begin(stored) { this.engine.startStoryFile(stored).then(() => { if (stored.status === 'damaged' || stored.skipped?.length) this.openDamaged(); }, (e) => this.errors.push(e)); }
  /** The tab goes away (closed or reloaded). Returns what the tool did about it. */
  leave() {
    const w = this.world, n = this.node, key = this.screenKey().key;
    const asked = this.fire('beforeunload');
    const behind = this.status().behind;
    this.env.document.visibilityState = 'hidden'; this.env.document.hidden = true;
    this.fire('pagehide'); this.fire('visibilitychange');
    this.truth.sweep();
    const quick = w.now - this.editedAt < 3000, noCopies = this.profile.idb.mode !== 'ok' || this.profile.idb.faultAt >= this.editedAt;
    // nothing a page can do saves work that neither the browser's storage nor its database would take
    const beyondHelp = (this.lsRefusedAt >= this.editedAt || (behind && asked)) && (quick || noCopies);
    this.dead = true; this.dialogs = [];
    w.tabs = w.tabs.filter((t) => t !== this);
    this.profile.lastGrants = this.grants;
    this.truth.cause = `tab-closed${behind ? ':behind' : ''}`; this.truth.dirty = true;
    if (beyondHelp && n?.key === key) this.truth.sweep(true); else this.truth.sweep();
  }

  // ---------------------------------------------------------------- dialogs
  /** buttons: { name: handler }; def: the highlighted one; onClose runs however it is closed. */
  dialog(kind, buttons, { def = null, onClose = null, says = null } = {}) {
    const d = { kind, buttons, def, says, open: true, openedAt: this.world.now, close: () => { if (!d.open) return; d.open = false; this.dialogs = this.dialogs.filter((x) => x !== d); onClose?.(); } };
    this.dialogs.push(d);
    return d;
  }
  /** Click a button of the dialog in front ("aside" is the cross, Escape, or a click beside it). */
  click(name, arg) {
    const d = this.dialogs.at(-1);
    if (!d || (name !== 'aside' && !d.buttons[name])) return false;
    this.clickedAt = this.world.now;
    if (name === 'aside') d.close(); else this.run(() => d.buttons[name](d, arg));
    return true;
  }
  run(fn) { Promise.resolve().then(fn).catch((e) => { if (!this.dead) this.errors.push(e); }); }
  confirm(kind, { def = 'ok' } = {}) { return new Promise((res) => { let ok = false; const d = this.dialog(kind, { ok: () => { ok = true; d.close(); }, cancel: () => d.close() }, { def, onClose: () => res(ok) }); }); }
  message(kind) { const d = this.dialog(kind, { ok: () => d.close() }, { def: 'ok' }); }

  /** refusal() */
  refusal({ text }) {
    return new Promise((res) => {
      let go = false;
      const d = this.dialog('a copy could not be kept', { cancel: () => d.close(), download: () => { this.download(text); d.buttons['go ahead'] = () => { go = true; d.close(); }; } }, { def: 'download', onClose: () => res(go) });
    });
  }
  /** guarded() */
  async guarded(action) {
    let res = await action({});
    if (res?.noCopy && (await this.refusal({ text: res.text }))) res = await action({ withoutCopy: true });
    return res;
  }
  download(text) { this.world.downloads.push(text); this.truth.dirty = true; }
  downloadPresent() { this.download(JSON.stringify(this.scenario.serializeScenario(), null, 2)); this.truth.know(this.world.downloads.at(-1), this.node); }

  /** openForState() and the label's click */
  clickLabel() {
    const s = this.status();
    this.clickedAt = this.world.now;
    if (s.busy === 'asking') return;
    if (s.status === 'waiting' && !s.behind) { this.run(() => this.engine.keepSaving()); return; }
    if (s.behind) return this.openBehind();
    if (s.status === 'question') return this.openQuestion();
    if (s.status === 'refused' || s.status === 'failed' || s.browserProblem) return this.openProblem();
    return this.openAbout();
  }
  /** Run an action that opens the browser's file dialog, in which he will choose `path` (null: Cancel). No dialog came: no choice is left over. */
  async picking(path, action) {
    const pick = { path };
    this.nextPicks.push(pick);
    try { return await action(); } finally { this.nextPicks = this.nextPicks.filter((x) => x !== pick); }
  }
  /** api.saveToFile */
  async saveToFile(path) {
    this.savingInto.push(path); // (from the Save dialog until this save is over, he has said that the file's content is to be replaced)
    const res = await this.picking(path, () => this.guarded((o) => this.engine.saveToFile(o))).finally(() => { this.savingInto.splice(this.savingInto.indexOf(path), 1); });
    if (res.cancelled || res.noCopy) return;
    if (res.ok || res.message == null) this.adopt(path);
    if (!res.ok && res.message != null) return this.message('no file could be chosen');
    if (!res.ok) this.openProblem();
  }
  /** api.openFile */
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
    if (done.noCopy) return;
    if (!done.ok) return this.message('that file could not be opened');
    if (done.partial) this.openQuestion();
  }
  /** api.beforeReplacing, after a confirm that carries api.fileSentence() */
  async beforeReplacing(label) {
    const mine = await this.engine.keepPresentStory(label);
    if (!mine.kept && !(await this.refusal({ text: mine.text }))) return false;
    this.engine.letFileGo();
    return true;
  }
  /** fileSentence(): "X keeps the story you have now" (checked against the disk when it is shown) */
  fileSentence() {
    const s = this.status();
    if (!s.fileName || this.world.now - this.editedAt < 5000) return; // (an edit of a moment ago is still on its way)
    this.untrueSentence(s.fileName);
  }
  untrueSentence(name) {
    const path = this.filePath(), f = path && this.world.files.get(path), look = path && this.looks.get(path);
    if (f && f.by !== this && f.seq > (look?.seq ?? -1)) return; // (changed behind its back a moment ago)
    if (!f || this.truth.keyOf(f.text).key !== this.screenKey().key) this.truth.report('8 a sentence that is not true', 'file-sentence', `${this.name} says "${name} keeps the story you have now", but the file does not hold it.`, { tab: this });
  }
  async newEmpty() {
    this.fileSentence();
    if (!(await this.confirm('new empty scenario?')) || !(await this.beforeReplacing('before a new empty scenario'))) return;
    this.incoming = { how: 'empty' };
    this.scenario.applyScenario(this.scenario.emptyScenario(), 'replace');
    this.scenario.saveNow(); this.noticeScreen();
  }
  async loadExample() {
    this.fileSentence();
    if (!(await this.confirm('load the example?')) || !(await this.beforeReplacing('before the example'))) return;
    this.incoming = { how: 'example' };
    this.scenario.applyScenario(this.example(), 'replace');
    this.scenario.saveNow(); this.noticeScreen();
  }
  /** Import, Replace current */
  async importReplace(path) {
    const f = this.world.file(path, this);
    let parsed;
    try { const res = this.scenario.validateScenario(JSON.parse(f.text)); if (!res.ok) return; parsed = this.mod('migrate.js').migrateScenario(res.scenario).scenario; } catch { return; }
    const node = this.truth.nodeOf(f.text);
    this.fileSentence();
    if (!(await this.confirm('replace the story by the imported one?')) || !(await this.beforeReplacing('before an import'))) return;
    this.incoming = { node, how: 'import' };
    this.scenario.applyScenario(parsed, 'replace');
    this.scenario.saveNow(); this.noticeScreen();
  }

  /** openProblem() */
  openProblem() {
    const s = this.status();
    const fileTrouble = s.status === 'refused' || (s.status === 'failed' && s.fileProblem);
    const b = { close: (d) => d.close(), download: () => this.downloadPresent(), 'save to a file': (d, p) => { d.close(); return this.saveToFile(p); } };
    if (fileTrouble) b['try again'] = (d) => { d.close(); return this.engine.retrySave(); };
    if (s.status === 'refused') b['stop using this file'] = async (d) => { await this.engine.stopUsingFile(); d.close(); };
    this.dialog('the story is not being saved', b, { def: fileTrouble ? 'try again' : s.fileName ? 'download' : 'save to a file' });
  }
  behindDefault() { return 'load the newer story'; }
  /** openBehind() */
  openBehind() {
    const other = this.scenario.storedText();
    const theirs = other ? this.truth.nodeOf(other) : null;
    const def = this.behindDefault(), loads = def === 'load the newer story';
    this.truth.stats.behind++;
    this.truth.checkDefault(this, 'another tab is ahead', def, loads ? theirs : this.node, loads ? this.node : theirs);
    this.dialog('another tab is ahead', {
      'not now': (d) => d.close(),
      'load the newer story': async () => {
        const mine = await this.engine.keepMineBeforeLoadingOther();
        if (!mine.kept && !(await this.refusal({ text: mine.text }))) return;
        this.env.location.reload();
      },
      'keep this tab\'s version': async (d) => { const res = await this.guarded((o) => this.engine.keepThisTabInstead(o)); if (res.ok) d.close(); },
    }, { def });
  }
  /** openQuestion() */
  openQuestion() {
    const s = this.status(), q = s.question;
    if (!q) return;
    const b = { 'decide later': (d) => d.close() };
    const file = q.file ? this.truth.nodeOf(q.file.text) : null, path = this.filePath();
    const say = () => { if (path) this.truth.authorise(this, path, 'answer', file?.key ?? null, q.file?.text ?? null); };
    this.truth.stats.questions++;
    const changed = (d) => { d.close(); if (this.status().status === 'question') this.openQuestion(); };
    const browser = async (d) => {
      say();
      const res = await this.guarded((o) => { say(); return this.answer('browser', q, o); });
      if (res.changed || res.stale) return changed(d);
      if (res.unread) return; // (the file could not be read just now: the question stays)
      if (res.noCopy) return;
      d.close();
      if (!res.ok && this.status().status === 'failed') this.openProblem();
    };
    const useFile = async (d) => {
      this.incoming = { node: file, how: 'file' };
      const res = await this.guarded((o) => this.answer('file', q, o));
      if (res.ok && this.incoming) this.incoming.done = true;
      this.noticeScreen(); this.incoming = null;
      if (res.changed || res.stale) return changed(d);
      if (res.unread) return;
      if (res.noCopy) return;
      d.close();
      if (res.ok) { if (this.status().status === 'question') this.openQuestion(); } else this.message('the file could not be used');
    };
    const stop = async (d) => { await this.engine.stopUsingFile(); d.close(); };
    const elsewhere = (d, p) => { d.close(); return this.saveToFile(p); };
    const made = this.questionButtons(q, { stop, elsewhere, browser, useFile }), def = made.def;
    Object.assign(b, made.b);
    if (def && file) { const keepsFile = def === 'use the file'; this.truth.checkDefault(this, `question:${q.kind}`, def, keepsFile ? file : this.node, keepsFile ? this.node : file); }
    this.dialog(`question about the file (${q.kind})`, b, { def });
  }
  answer(choice, _q, o) { return this.engine.answerQuestion(choice, o); }
  questionButtons(q, { stop, elsewhere, browser, useFile }) {
    const b = {};
    let def = null;
    if (q.kind === 'missing') { b.stop = stop; b['save to a file'] = elsewhere; b['open a story file'] = (d, p) => { d.close(); return this.openFile(p); }; if (q.browserMayReplace) { b['write it again'] = browser; def = 'write it again'; } }
    else if (q.kind === 'unreadable') { b.download = () => this.download(q.file.text); b.stop = stop; if (q.browserMayReplace) { b['replace the file'] = browser; def = 'replace the file'; } }
    else if (q.kind === 'partial') { b.stop = stop; b['save to a file'] = elsewhere; b['write to it anyway'] = browser; }
    else {
      if (!q.browserMayReplace) { b.stop = stop; if (!q.standIn) b['save to a file'] = elsewhere; } else b['use this browser\'s version'] = browser;
      b['use the file'] = useFile;
      def = q.preferred === 'file' ? 'use the file' : q.preferred === 'browser' && q.browserMayReplace ? 'use this browser\'s version' : null;
    }
    return { b, def };
  }
  goBack(text) { return this.guarded((o) => this.engine.replaceStory(text, 'before going back', o)); }
  /** openCopies() */
  async openCopies(onClose = null) {
    const list = await this.engine.listCopies();
    const go = async (d, i = 0) => {
      const usable = list.filter((c) => c.kind !== 'damaged');
      const c = usable[Math.min(Math.floor(i * usable.length), usable.length - 1)];
      if (!c) return;
      const text = await this.engine.copyText(c);
      if (text == null || !(await this.confirm('go back to this copy?'))) return;
      this.incoming = { node: this.truth.nodeOf(text), how: 'copy' };
      const res = await this.goBack(text, c);
      this.noticeScreen(); this.incoming = null;
      if (res.behind) { d.close(); return this.openBehind(); }
      if (res.noCopy) return;
      if (!res.ok) return this.message('that copy could not be opened');
      d.close();
    };
    const b = { close: (d) => d.close() };
    if (list.some((c) => c.kind !== 'damaged')) b['open a copy'] = go;
    this.dialog('go back to an earlier copy', b, { onClose });
  }
  /** openAbout() */
  openAbout() {
    const s = this.status();
    const b = {
      close: (d) => d.close(), download: () => this.downloadPresent(), 'save to a file': (d, p) => { d.close(); return this.saveToFile(p); },
      'open a story file': (d, p) => { d.close(); return this.openFile(p); }, 'earlier copies': (d) => { d.close(); return this.openCopies(); },
    };
    if (s.fileName && s.folders && !s.folderName && s.status === 'saved') b['keep the copies in its folder too'] = async (d) => { const p = this.filePath(); const res = await this.picking(p ? p.slice(0, p.lastIndexOf('/')) : null, () => this.engine.chooseFolder()); if (!res.cancelled) d.close(); };
    if (s.fileName) b['stop saving to this file'] = async (d) => { if (!(await this.confirm('stop saving to this file?'))) return; await this.engine.stopUsingFile(); d.close(); };
    this.dialog('where your story is kept', b, { def: s.fileName ? null : 'save to a file' });
  }
  /** openDamaged(): saving is held until it is closed */
  openDamaged() {
    const { raw, kept } = this.stored;
    let got = false;
    this.dialog('the saved story could not be read', {
      download: () => { got = true; this.download(raw); }, 'carry on': (d) => d.close(),
      'open a story file': (d, p) => { d.close(); return this.openFile(p); }, 'earlier copies': (d) => { d.close(); return this.openCopies(); },
    }, { def: kept ? 'carry on' : 'download', onClose: () => { if (!kept && !got) this.toldGone(raw); this.scenario.releaseDamaged(); } });
  }
  /** showMoonNotice() where the old text has no safe copy: saving is held until it is closed */
  openUpgrade(raw) {
    let got = false;
    this.dialog('positions have been corrected', { ok: (d) => d.close(), download: () => { got = true; this.download(raw); } }, { def: 'download', onClose: () => { if (!got) this.toldGone(raw); this.scenario.releaseSaving(); } });
  }
  /** He has been told in words that this text is about to go and has let it go. */
  toldGone(raw) { this.toldRaw = this.truth.nodeOf(raw); this.truth.external(() => this.truth.releaseIfOnly(this.toldRaw, raw)); }
}
