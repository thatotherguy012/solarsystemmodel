// What can happen (one entry per event), in plain words, and the random player who makes it happen.
// A sequence is a list of plain records, for example { op: 'edit', tab: 1, kind: 'add', after: 4000 }: it can be stored, replayed and
// shortened. `after` is how much pretend time passes after the event. An event that makes no sense at that moment (a
// button that is not there) does nothing and is left out of the printed steps.
import { World, STORY_DIR, baseOf, dirOf } from './world.mjs';
import { Truth } from './truth.mjs';
import { tabClassFor } from './tab-round3.mjs';

export const KEY = 'ssm.scenario.v1';
export function rng(seed) { let a = (seed ^ 0x9e3779b9) >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const P = (n) => `${STORY_DIR}/${n}.solarsystem.json`;
const PATHS = [P('My Story'), P('Book B'), P('Third')];
const OTHER_DIR = '/other';
const DAY = 86_400_000;
const T0 = 2520000.5;
/** The tab number of the laptop: the engine under test itself, in a browser of its own, sharing only the disk. */
export const LAPTOP = 9;

const object = (n, name) => ({ id: `o${n}`, name, type: 'station', color: '#5aa9ff', notes: `note ${n}`, tags: [], existsFromJd: null, existsUntilJd: null, showPath: true, motion: { kind: 'orbit', parent: 'earth', aKm: 42164, e: 0, iDeg: 0, omDeg: 0, wDeg: 0, m0Deg: 0, epochJd: T0 } });
const event = (n) => ({ id: `e${n}`, jd: T0 + n, title: `Event ${n}`, notes: '', color: '#ffcc66' });
const document_ = (n, name) => ({ version: 1, ephemeris: 3, name, savedAt: '2026-12-20T10:00:00.000Z', objects: [object(`${n}a`, 'Gateway'), object(`${n}b`, 'Yards')], events: [event(n)], view: { jd: T0, focus: 'sun', hiddenIds: [] } });
const pretty = (d) => JSON.stringify(d, null, 2);

const secs = (ms) => (ms < 1000 ? `${ms} thousandths of a second` : ms < 90_000 ? `${Math.round(ms / 1000)} seconds` : ms < 5_400_000 ? `${Math.round(ms / 60_000)} minutes` : ms < 1.5 * DAY ? `${Math.round(ms / 3_600_000)} hours` : `${Math.round(ms / DAY)} days`);
const file = (p) => (dirOf(p) === OTHER_DIR ? `${baseOf(p)} in another folder` : baseOf(p));

const HUMAN = new Set(['edit', 'undo', 'menu', 'label', 'click']);

/** One pretend computer and everything going on around it. */
export class Game {
  constructor(loader, opts = {}) {
    this.truth = new Truth(opts); this.world = new World(this.truth, { ...opts, functionAt: loader.functionAt }); this.world.dirs.add(OTHER_DIR);
    this.loader = loader; this.tabs = new Map(); this.random = rng(4242); this.n = 100; this.steps = []; this.log = [];
  }
  tab(i) { return this.tabs.get(i) ?? null; }
  openTab(i, { permission = false } = {}) {
    const Tab = this.loader.Tab ??= tabClassFor(this.loader.probe('storyFile.js'));
    const t = new Tab(this.world, this.loader, { name: i === LAPTOP ? 'The laptop' : `Tab ${i}`, random: this.random, permission, profile: i === LAPTOP ? this.world.laptop : this.world.home });
    t.onReload = () => { this.world.at(0, () => { if (t.dead) return; t.leave(); this.openTab(i, { permission: this.keepPermission ?? false }); }); };
    t.no = i; t.handAt = this.world.now;
    this.tabs.set(i, t); this.world.tabs.push(t);
    t.open();
    this.truth.dirty = true;
  }
  /** Do one event. Returns false when it does not apply just now. */
  async step(op) {
    this.truth.step = this.steps.length + 1;
    const fn = EVENTS[op.op];
    const t = this.tab(op.tab);
    // a person needs a moment between two clicks or a click and an edit; programs do not
    const pause = t && !t.dead && HUMAN.has(op.op) ? Math.max(0, 400 - (this.world.now - (t.handAt ?? -1e9))) : 0;
    if (pause) await this.world.advance(pause);
    this.paused = pause;
    const before = t?.status().status;
    const did = fn.do(this, op);
    if (did === false) return false;
    if (t) t.handAt = HUMAN.has(op.op) ? this.world.now : t.handAt;
    this.steps.push(fn.say(op, this, did).replace(new RegExp(`\\b[Tt]ab ${LAPTOP}\\b`, 'g'), 'The laptop (same tool, its own browser)') + (op.after >= 60_000 ? `  (${secs(op.after)} pass)` : op.after < 400 ? '  (and at once:)' : ''));
    await this.world.advance(op.after ?? 4000);
    this.log.push({ op, before, after: this.tab(op.tab)?.status().status });
    for (const t of this.tabs.values()) for (const e of t.errors.splice(0)) this.truth.report('0 the tool stumbled', `error:${e?.message?.slice(0, 60)}`, `${t.name}: ${e?.stack?.split('\n').slice(0, 3).join(' | ')}`, { tab: t });
    return true;
  }
  // ---- helpers of the events
  fresh() { return ++this.n; }
  storyIn(path) { const f = this.world.file(path); if (!f) return null; try { const d = JSON.parse(f.text); return d.version === 1 && Array.isArray(d.objects) ? { doc: d, node: this.truth.nodeOf(f.text) } : null; } catch { return null; } }
  changeDoc(doc, k) {
    for (let i = 0; i < k; i++) { const n = this.fresh(); if (i % 2) doc.objects = [...doc.objects, object(n, `Ship ${n}`)]; else doc.objects = doc.objects.length ? doc.objects.map((o, j) => (j ? o : { ...o, notes: `laptop note ${n}` })) : [object(n, `Ship ${n}`)]; }
    return doc;
  }
  /** a text arrives in the file from outside */
  arrives(path, text, node, by = 'laptop', modified = null) { if (node) this.truth.know(text, node); this.truth.external(() => this.world.put(path, text, by, modified)); }
  newNode(text, o) { const { key, core } = this.truth.keyOf(text); return this.truth.add({ key, core, ...o }); }
}

const open = (g, op) => { const t = g.tab(op.tab); return t && !t.dead ? t : null; };
const free = (g, op) => { const t = open(g, op); return t && !t.dialogs.length ? t : null; }; // (a dialog covers the page)

/** op -> { do(game, op), say(op) } */
export const EVENTS = {
  begin: {
    do(g, { how }) {
      if (g.tabs.size) return false;
      if (how === 'story in the browser') { const text = JSON.stringify(document_(1, 'My Story')); g.truth.know(text, g.newNode(text, { what: 'the story that was in the browser at the start' })); g.world.ls.set(KEY, text); }
      if (how === 'file from another computer') { const d = document_(2, 'My Story'); d.story = { id: 'laptopstory001', rev: 4 }; const text = pretty(d); g.arrives(PATHS[0], text, g.newNode(text, { what: 'the story the other computer had saved at the start' })); }
      return true;
    },
    say: ({ how }) => (how === 'nothing' ? 'Start: a browser in which the tool was never used.' : how === 'story in the browser' ? 'Start: the browser holds "My Story", saved by an older version of the tool. There is no story file yet.' : 'Start: there is a story file, My Story, saved on another computer. The browser holds nothing.'),
  },
  open: {
    do(g, op) {
      if (g.tab(op.tab) && !g.tab(op.tab).dead) return false;
      if (op.stale && !staleStorage(g)) return false;
      g.openTab(op.tab, op);
    },
    say: (op) => `${op.stale ? 'The browser hands the page storage that is a moment old. ' : ''}Open the tool in tab ${op.tab}${op.permission ? ' (the browser still allows the file)' : ''}.`,
  },
  close: { do(g, op) { const t = open(g, op); if (!t) return false; t.leave(); }, say: (op) => `Close tab ${op.tab}.` },
  reload: {
    do(g, op) { const t = open(g, op); if (!t) return false; t.leave(); if (op.stale) staleStorage(g); g.openTab(op.tab, op); },
    say: (op) => `Reload tab ${op.tab}${op.permission ? ' (the browser still allows the file)' : ''}${op.stale ? ', and the browser hands it storage that is a moment old' : ''}.`,
  },
  edit: {
    do(g, op) {
      const t = free(g, op); if (!t) return false;
      const s = t.store.get(), n = g.fresh();
      const all = op.kind;
      if (all === 'add') t.store.set({ objects: [...s.objects, object(n, `Ship ${n}`)] });
      else if (all === 'change') { if (!s.objects.length) return false; t.store.set({ objects: s.objects.map((o, i) => (i === s.objects.length - 1 ? { ...o, notes: `note ${n}` } : o)) }); }
      else if (all === 'remove') { if (!s.objects.length) return false; t.store.set({ objects: s.objects.slice(0, -1) }); }
      else if (all === 'event') t.store.set({ events: [...s.events, event(n)] });
      else if (all === 'remove event') { if (!s.events.length) return false; t.store.set({ events: s.events.slice(0, -1) }); }
      else if (all === 'rename') t.store.set({ scenarioName: `My Story ${n}` });
      else if (all === 'hide') { if (!s.objects.length) return false; const id = s.objects[n % s.objects.length].id; t.store.set({ hiddenIds: s.hiddenIds.includes(id) ? s.hiddenIds.filter((x) => x !== id) : [...s.hiddenIds, id] }); }
      return t.edited(`the change no. ${n} (${all})`) ? undefined : false;
    },
    say: (op) => `Tab ${op.tab}: ${{ add: 'add an object to the story', change: 'change an object in the story', remove: 'remove the last object from the story', event: 'add a story event', 'remove event': 'remove a story event', rename: 'rename the story', hide: 'hide or show an object (the eye in the list)' }[op.kind]}.`,
  },
  comeBack: {
    do(g, op) {
      const t = open(g, op); if (!t) return false;
      const d = t.env.document;
      d.visibilityState = 'hidden'; d.hidden = true; t.fire('visibilitychange'); t.fire('blur');
      g.world.at(1000, () => { d.visibilityState = 'visible'; d.hidden = false; t.returnedAt = g.world.now; t.fire('visibilitychange'); t.fire('focus'); }, t);
    },
    say: (op) => `Tab ${op.tab}: look at something else for a second and come back to it.`,
  },
  undo: {
    do(g, op) {
      const t = free(g, op), h = t?.mod('store.js').history; if (!h) return false;
      if (h[op.kind]() == null) return false;
      g.truth.stats.undone++;
      t.edited(op.kind === 'undo' ? `the story after undoing a change (no. ${g.fresh()})` : `the story after redoing a change (no. ${g.fresh()})`);
    },
    say: (op) => `Tab ${op.tab}: ${op.kind} the last change (Ctrl+${op.kind === 'undo' ? 'Z' : 'Y'}).`,
  },
  view: { do(g, op) { const t = open(g, op); if (!t) return false; const s = t.store.get(); t.store.set(op.kind === 'clock' ? { jd: s.jd + 1 } : { cameraDistance: (s.cameraDistance ?? 3) + 1 }); }, say: (op) => `Tab ${op.tab}: ${op.kind === 'clock' ? 'the story clock moves' : 'turn the camera'}.` },
  label: { do(g, op) { const t = free(g, op); if (!t || !t.status().ready) return false; const waiting = t.status().status === 'waiting' && !t.status().behind; t.clickLabel(); return { waiting }; }, say: (op, _g, d) => `Tab ${op.tab}: click ${d.waiting ? 'the button "Keep saving to …"' : 'the label at the top'}.` },
  menu: {
    do(g, op) {
      const t = free(g, op); if (!t) return false;
      t.clickedAt = g.world.now;
      if (op.item === 'save') t.run(() => t.saveToFile(op.path));
      else if (op.item === 'open') { if (op.path && !g.world.files.has(op.path)) return false; t.run(() => t.openFile(op.path)); }
      else if (op.item === 'copies') t.run(() => t.openCopies());
      else if (op.item === 'new') t.run(() => t.newEmpty());
      else if (op.item === 'example') t.run(() => t.loadExample());
      else if (op.item === 'import') { if (!g.world.files.has(op.path)) return false; t.run(() => t.importReplace(op.path)); }
      else if (op.item === 'download') t.downloadPresent();
      return { exists: op.path && g.world.files.has(op.path) };
    },
    say: (op, _g, d) => `Tab ${op.tab}: ${{ save: op.path ? `"Save to a file…", choosing ${file(op.path)}${d.exists ? ', which exists' : ''}` : '"Save to a file…", then cancel', open: `"Open a story file…", choosing ${op.path ? file(op.path) : 'nothing'}`, copies: '"Go back to an earlier copy…"', new: '"New empty scenario…"', example: '"Load the example scenario…"', import: `Import ${file(op.path ?? '')}, "Replace current"`, download: '"Download a copy"' }[op.item]}.`,
  },
  click: {
    do(g, op) {
      const t = open(g, op); if (!t) return false;
      const d = t.dialogs.at(-1);
      if (!d || d.kind !== op.dialog) return false;
      const old = g.world.now - d.openedAt;
      if (!t.click(op.button, op.path ?? op.which)) return false;
      return { def: d.def === op.button, old };
    },
    say: (op, _g, d) => `Tab ${op.tab}: ${op.button === 'aside' ? `put the dialog "${op.dialog}" aside` : `click "${op.button}"${d.def ? ' (the highlighted button)' : ''}${op.path ? `, choosing ${file(op.path)}` : ''} in the dialog "${op.dialog}"${d.old > 60_000 ? `, open for ${secs(d.old)} by now` : ''}`}.`,
  },
  // ---------------------------------------------------------------- a tab of an older copy of the tool
  old: {
    do(g, op) {
      const w = g.world, T = g.truth; let o = w.oldTab;
      const save = () => { const text = JSON.stringify({ version: 1, ephemeris: op.ephemeris ?? 3, name: o.doc.name, savedAt: new Date(w.wall()).toISOString(), objects: o.doc.objects, events: o.doc.events, view: { ...o.doc.view, jd: ++o.jd } }); T.know(text, o.node); T.external(() => { try { w.lsSet(KEY, text, o); } catch { /* its storage is full: it says nothing */ } }); };
      if (op.kind === 'open') {
        if (o) return false;
        const raw = w.ls.get(KEY) ?? '';
        o = { name: 'the old copy of the tool', history: [], jd: T0 };
        const s = (() => { try { const d = JSON.parse(raw); return d.version === 1 && Array.isArray(d.objects) ? d : null; } catch { return null; } })();
        if (s) {
          const objects = s.objects.filter((x) => x?.motion && x.motion.kind !== 'warp');
          o.doc = { name: s.name, objects, events: s.events ?? [], view: s.view ?? {} };
          o.node = objects.length === s.objects.length ? T.nodeOf(raw) : g.newNode(JSON.stringify({ version: 1, ...o.doc }), { lossyOf: T.nodeOf(raw), required: false, what: 'what the old copy could read' });
          w.oldTab = o;
        } else {
          const any = [...g.tabs.values()].at(-1); if (!any) return false;
          const ex = any.example(); o.doc = { name: ex.name, objects: ex.objects, events: ex.events, view: ex.view };
          const text = JSON.stringify({ version: 1, ...o.doc }); o.node = g.newNode(text, { pristine: 'example', required: false, what: 'the example' });
          w.oldTab = o; save();
        }
        o.history.push(o.node);
        return undefined;
      }
      if (!o) return false;
      if (op.kind === 'close') { T.external(() => { w.oldTab = null; T.dirty = true; }); return undefined; }
      if (op.kind === 'edit') { const n = g.fresh(); o.doc = { ...o.doc, objects: [...o.doc.objects, object(n, `Ship ${n}`)] }; o.node = g.newNode(JSON.stringify({ version: 1, ...o.doc }), { from: o.node, what: `the change no. ${n} in the old copy of the tool` }); o.history.push(o.node); }
      save();
      return undefined;
    },
    say: ({ kind }) => ({ open: 'Open an OLDER copy of the tool in another tab.', edit: 'Old copy of the tool: add an object to the story.', view: 'Old copy of the tool: only its story clock moves (it saves its story again).', close: 'Close the old copy of the tool.' }[kind]),
  },
  // ---------------------------------------------------------------- the second computer
  laptop: {
    do(g, op) {
      const { path } = op, w = g.world, T = g.truth, f = w.file(path);
      if (w.unplugged) return false;
      const n = g.fresh();
      const tag = (d, k) => { delete d.fileBase; if (op.old) delete d.story; else d.story = { id: d.story?.id ?? `laptop${n}`, rev: (d.story?.rev ?? 0) + k }; return d; };
      const write = (d, o) => { const text = pretty(d); g.arrives(path, text, g.newNode(text, o)); };
      if (op.kind === 'other') { write(tag(document_(n, `Laptop Book ${n}`), 3), { what: `another story from the second computer (no. ${n})` }); return undefined; }
      if (!f) return false;
      if (op.kind === 'empty') { g.arrives(path, '', null); return undefined; }
      if (op.kind === 'cut') { const p = f.text.trim() && T.nodeOf(f.text); if (!p) return false; const text = f.text.slice(0, Math.floor(f.text.length * 0.6)); const node = g.newNode(text, { what: `the cut-off text of ${baseOf(path)}`, lineage: p.lineage }); node.garbage = true; g.arrives(path, text, node); return undefined; }
      if (op.kind === 'touch') { g.arrives(path, f.text, T.nodeOf(f.text)); return undefined; }
      const past = (w.fileHistory.get(path) ?? []).filter((t) => t.trim() && t !== f.text);
      if (op.kind === 'twin') {
        // another text of exactly the same length and with the same date: what a program that goes by date and size takes for the same file
        const s = g.storyIn(path), o = s?.doc.objects.find((x) => /\d{3}/.test(x.notes ?? '')); if (!o || String(n).length !== 3) return false;
        o.notes = o.notes.replace(/\d{3}/, String(n));
        const text = JSON.stringify(s.doc, null, 2);
        if (Buffer.byteLength(text) !== Buffer.byteLength(f.text)) return false;
        g.arrives(path, text, g.newNode(text, { from: s.node, what: `the second computer's text (no. ${n}) with the same date and size` }), 'laptop', f.modified);
        return undefined;
      }
      if (op.kind === 'backup' || op.kind === 'split') {
        if (!past.length) return false;
        const text = past[Math.floor(op.which * past.length)];
        if (op.kind === 'backup') { g.arrives(path, text, T.nodeOf(text)); return undefined; }
        const node = T.nodeOf(text); let d; try { d = JSON.parse(text); } catch { return false; }
        if (d.version !== 1 || node.pristine) return false;
        write(tag(g.changeDoc(d, op.edits), op.edits), { from: node, what: `the second computer's version (no. ${n}) that split off earlier` });
        return undefined;
      }
      const s = g.storyIn(path); if (!s) return false;
      const d = g.changeDoc(s.doc, op.edits);
      if (op.kind === 'bad object') d.objects = [...d.objects, { ...object(n, `Pallas Quick ${n}`), motion: { kind: 'warp' } }];
      if (op.kind === 'unknown field') d.chapters = [`Chapter ${n}`];
      if (op.kind === 'newer tool') { d.version = 2; }
      write(tag(d, op.edits), { from: s.node, what: { later: `the second computer's later version (no. ${n})`, 'bad object': `the second computer's later version (no. ${n}) with one unreadable object`, 'unknown field': `the second computer's later version (no. ${n}) with a field this version does not know`, 'newer tool': `the version (no. ${n}) saved by a newer version of the tool` }[op.kind] });
      return undefined;
    },
    say: (op) => `Second computer: ${{ later: 'save a later version of the story into', split: 'save a version that split off from an earlier one into', other: 'save another story altogether into', backup: 'restore an old backup of', 'newer tool': 'save a later version, made with a newer version of the tool, into', 'bad object': 'save a later version with one object this tool cannot read into', 'unknown field': 'save a later version with a field this version does not know into', empty: 'empty', cut: 'cut off the end of', touch: 'give a new date, nothing else, to', twin: 'put a changed story, with the very same date and size, into' }[op.kind]} the file ${file(op.path)}${op.old ? ' (with an older copy of the tool, so without tag and counter)' : ''}.`,
  },
  explorer: {
    do(g, op) {
      const w = g.world, T = g.truth;
      if (w.unplugged) return false;
      if (op.kind === 'restore') { const t = w.trash.pop(); if (!t || w.files.has(t.path)) return false; T.external(() => w.put(t.path, t.text, 'explorer', op.sameDate ? t.modified : null)); T.stats.restored++; return { path: t.path }; }
      const f = w.files.get(op.path); if (!f || (op.to && w.files.has(op.to))) return false;
      T.external(() => {
        if (op.kind !== 'delete') w.put(op.to, f.text, 'explorer', f.modified);
        if (op.kind !== 'copy') w.drop(op.path, 'explorer');
        if (op.kind === 'delete') w.trash.push({ path: op.path, text: f.text, modified: f.modified });
      });
      return { path: op.path };
    },
    say: (op, _g, d) => `Explorer: ${{ rename: `rename or move ${file(op.path ?? '')} to ${file(op.to ?? '')}`, delete: `delete ${file(op.path ?? '')}`, copy: `copy ${file(op.path ?? '')} to ${file(op.to ?? '')}`, restore: `bring back the deleted ${baseOf(d.path)}` }[op.kind]}.`,
  },
  // ---------------------------------------------------------------- faults
  readFault: { do(g, { stage, fail, ms }) { g.world.faults.read = [{ stage, fail, ms }]; }, say: ({ fail, ms }) => `Fault: the next reading of a story file ${fail ? 'fails once' : `takes ${secs(ms)}`}.` },
  writeFault: { do(g, { stage, fail, lie, ms }) { g.world.faults.write = [{ stage, fail, lie, ms }]; }, say: ({ fail, lie, ms, stage }) => `Fault: the next writing of a story file ${ms ? `hangs for ${secs(ms)}, then ${fail ? 'fails' : 'lands'}` : lie ? 'lands, but the browser reports that it failed' : stage === 'create' ? 'fails before anything is written' : 'fails halfway (the file keeps its old text)'}.` },
  lock: { do(g, { on }) { if (g.world.locked === on) return false; g.world.locked = on; }, say: ({ on }) => (on ? 'Fault: another program locks the story files.' : 'The other program lets go of the story files.') },
  unplug: { do(g, { on }) { if (g.world.unplugged === on) return false; g.world.unplugged = on; }, say: ({ on }) => (on ? 'Fault: the drive with the story files is unplugged.' : 'The drive is plugged in again.') },
  copies: { do(g, { mode }) { if (g.world.idb.mode === mode) return false; g.world.idbMode(mode); }, say: ({ mode }) => ({ ok: 'The browser\'s store for earlier copies works again.', fail: 'Fault: the browser\'s store for earlier copies refuses new copies.', hang: 'Fault: the browser\'s store for earlier copies hangs.' }[mode]) },
  storage: { do(g, { full }) { if (g.world.lsFull === full) return false; g.world.lsFull = full; }, say: ({ full }) => (full ? 'Fault: the browser\'s storage is full.' : 'The browser\'s storage has room again.') },
  computerClock: { do(g, { years }) { if (g.world.offset === years * 365 * DAY) return false; g.world.offset = years * 365 * DAY; }, say: ({ years }) => (years ? `Fault: the computer's clock jumps ${Math.abs(years)} years ${years < 0 ? 'back' : 'forward'}.` : 'The computer\'s clock is right again.') },
  withdraw: { do(g, op) { const t = open(g, op); if (!t || !(t.grants.write.size + t.grants.read.size)) return false; t.grants = { read: new Set(), write: new Set() }; }, say: (op) => `Fault: the browser withdraws tab ${op.tab}'s permission to use the file.` },
  refuse: { do(g) { g.world.nextAnswer = 'denied'; }, say: () => 'The browser\'s next question "Allow this site to edit …?" is answered "Don\'t allow".' },
  damage: {
    do(g, { how }) {
      const w = g.world, T = g.truth, text = w.ls.get(KEY);
      if (!text || [...g.tabs.values()].some((t) => !t.dead && t.profile === w.home)) return false;
      const node = T.nodeOf(text);
      const set = (t, n) => T.external(() => { if (t == null) w.ls.delete(KEY); else { w.ls.set(KEY, t); if (n) T.know(t, n); } T.dirty = true; });
      if (how === 'missing') set(null);
      else if (how === 'cut') { const t = text.slice(0, Math.floor(text.length * 0.7)); const n = g.newNode(t, { required: false, what: 'the cut-off text in the browser', lineage: node.lineage }); n.garbage = true; set(t, n); } else {
        const d = (() => { try { return JSON.parse(text); } catch { return null; } })();
        if (!d?.objects?.length) return false;
        d.objects[d.objects.length - 1] = { ...d.objects.at(-1), motion: { kind: '#?!' } };
        const t = JSON.stringify(d); set(t, g.newNode(t, { required: false, lossyOf: node, what: 'the browser\'s text with one spoiled object' }));
      }
      return undefined;
    },
    say: ({ how }) => `Fault: while the tool is closed, the story in the browser's storage ${{ missing: 'disappears', cut: 'is cut short', object: 'has one object spoiled, so that it cannot be read' }[how]}.`,
  },
  longUse: {
    do(g, op) {
      const t = open(g, op); if (!t || !t.engine.keepBefore || !t.status().ready) return false;
      t.run(async () => { for (let i = 0; i < op.count; i++) { const n = g.fresh(); const text = pretty(document_(n, `Earlier ${n}`)); g.truth.know(text, g.newNode(text, { required: false, what: `an old story (no. ${n})` })); await t.engine.keepBefore(text, 'from long use'); await new Promise((r) => g.world.at(1000, r, t)); } });
    },
    say: (op) => `Tab ${op.tab}: long use of the tool, in which ${op.count} stories have been replaced (so ${op.count} "before" copies are kept).`,
  },
  wait: { do() {}, say: () => 'Nothing is done.' },
};
/** The browser's storage as it was a moment ago (Chromium writes it to disk with a delay). */
function staleStorage(g) {
  const w = g.world, past = w.lsPast;
  // (only when the page is the only one: while another tab is open the browser has the storage in its memory, as it is)
  if ([...g.tabs.values()].some((t) => !t.dead && t.profile === w.home)) return false;
  if (!past || past.k !== KEY || w.now - past.at > 10_000) return false;
  g.truth.external(() => { if (past.text == null) w.ls.delete(KEY); else w.ls.set(KEY, past.text); g.truth.dirty = true; });
  w.lsPast = null;
  return true;
}

// ---------------------------------------------------------------------------------------------- the random player

/** Weights of the ordinary run of things; every sequence turns some of them up, down or off ("swarm testing"). */
const WEIGHTS = {
  edit: 26, undo: 3, hide: 1.5, view: 7, comeBack: 4, label: 7, answer: 30, menuSave: 3, menuOpen: 3, menuCopies: 3, menuNew: 2, menuExample: 1.2, menuImport: 1.5, download: 0.6,
  tabOpen: 4, tabClose: 4, tabReload: 3, laptopLater: 3, laptopSplit: 1.5, laptopOther: 1.5, laptopBackup: 1.5, laptopBad: 1.2, laptopNewer: 1, laptopUnknown: 0.6, laptopSpoilt: 1, laptopTwin: 1, laptopTool: 10,
  old: 5, rename: 1.6, delete: 0.8, copyFile: 0.6, restore: 1, readFault: 4.5, writeFault: 4.5, lock: 2.5, unplug: 0.8, copies: 2, storage: 2, computerClock: 0.8, withdraw: 0.8, refuse: 0.8, damage: 2.5, longUse: 0.6,
};
/** With these off, nothing goes wrong with the computer: only people, tabs, a second computer and Explorer act. */
const FAULTS = ['readFault', 'writeFault', 'lock', 'unplug', 'copies', 'storage', 'computerClock', 'withdraw', 'refuse', 'damage', 'laptopSpoilt', 'laptopTwin'];
const TIMES = [[0, 3], [6, 5], [120, 4], [900, 14], [4000, 50], [25_000, 14], [90_000, 6], [3_600_000, 2], [DAY, 2]];

export class Player {
  constructor(game, seed, { faults = true } = {}) {
    this.g = game; this.r = rng(seed); this.plan = [];
    this.weights = {};
    for (const [k, w] of Object.entries(WEIGHTS)) { const x = this.r(); this.weights[k] = w * (x < 0.22 ? 0 : x < 0.45 ? 0.4 : x < 0.8 ? 1 : 3); }
    if (!this.weights.edit) this.weights.edit = 10;
    if (!this.weights.answer) this.weights.answer = 15;
    if (!faults) for (const k of FAULTS) this.weights[k] = 0;
    this.stale = faults ? 1 : 0;
    this.tabsMax = this.r() < 0.45 ? 1 : this.r() < 0.7 ? 2 : 3;
    this.patience = 0.35 + 0.6 * this.r(); // how soon he answers what is on screen
    this.clicksDefault = this.r();
  }
  pick(list) { return list[Math.floor(this.r() * list.length)]; }
  weighted(pairs) { let sum = 0; for (const [, w] of pairs) sum += w; let x = this.r() * sum; for (const [v, w] of pairs) { x -= w; if (x < 0) return v; } return pairs.at(-1)[0]; }
  first() {
    const how = this.weighted([['story in the browser', 5], ['nothing', 2], ['file from another computer', 2]]);
    const ops = [{ op: 'begin', how, after: 0 }, { op: 'open', tab: 1, after: 4000 }];
    if (how === 'file from another computer') ops.push({ op: 'menu', tab: 1, item: 'open', path: PATHS[0], after: 4000 }, { op: 'click', tab: 1, dialog: 'open this story file?', button: 'ok', after: 4000 });
    else if (this.r() < 0.85) ops.push({ op: 'edit', tab: 1, kind: 'add', after: 4000 }, { op: 'menu', tab: 1, item: 'save', path: PATHS[0], after: 4000 });
    return ops;
  }
  next() {
    if (!this.started) { this.started = true; this.plan = this.first(); }
    if (this.plan.length) return this.plan.shift();
    const g = this.g, w = this.weights, open_ = [...g.tabs].filter(([, t]) => !t.dead), closed = [1, 2, 3].slice(0, this.tabsMax).filter((i) => !g.tab(i) || g.tab(i).dead);
    const after = this.weighted(TIMES);
    const files = [...g.world.files.keys()].filter((p) => !g.world.isToolDir(p));
    const inUse = [...open_].sort((a, b) => (a[0] === LAPTOP) - (b[0] === LAPTOP)).map(([, t]) => t.filePath()).find((p) => p && files.includes(p)) ?? files[0] ?? PATHS[0];
    const target = this.r() < 0.85 ? inUse : this.pick(files.length ? files : PATHS);
    const somewhere = () => (this.r() < 0.5 && files.length ? this.pick(files) : this.pick(PATHS));
    const some = [];
    const add = (k, make, factor = 1) => { if (w[k] * factor > 0) some.push([make, w[k] * factor]); };
    const laptop = g.tab(LAPTOP), lid = !!laptop && !laptop.dead; // (it is at the desk, too, once it has been opened)
    const at = open_.filter(([k]) => k !== LAPTOP), desk = at.length ? at : open_;
    const [i, t] = lid && w.laptopTool && this.r() < Math.min(0.5, w.laptopTool / 20) ? [LAPTOP, laptop] : desk.length ? this.pick(desk) : [0, null];
    if (t) {
      const d = t.dialogs.at(-1);
      if (d) {
        add('answer', () => {
          const names = Object.keys(d.buttons);
          // (on the laptop he mostly goes through with opening the shared file: a laptop that never gets that far tests nothing)
          const button = i === LAPTOP && d.kind === 'open this story file?' && this.r() < 0.8 ? 'ok' : this.r() < 0.12 ? 'aside' : d.def && d.buttons[d.def] && this.r() < 0.3 + 0.6 * this.clicksDefault ? d.def : this.pick(names);
          const op = { op: 'click', tab: i, dialog: d.kind, button };
          if (button === 'save to a file') op.path = this.r() < 0.1 ? null : somewhere();
          if (button === 'open a story file') op.path = this.r() < 0.1 || !files.length ? null : this.pick(files);
          if (button === 'open a copy') op.which = this.r();
          return op;
        }, 3 * this.patience);
      } else {
        const what = t.status();
        add('edit', () => ({ op: 'edit', tab: i, kind: this.weighted([['add', 4], ['change', 5], ['remove', 2], ['event', 2], ['remove event', 0.7], ['rename', 1]]) }));
        if (t.mod('store.js').history) add('undo', () => ({ op: 'undo', tab: i, kind: this.r() < 0.7 ? 'undo' : 'redo' }));
        add('hide', () => ({ op: 'edit', tab: i, kind: 'hide' }));
        add('label', () => ({ op: 'label', tab: i }), what.status === 'question' ? 6 : what.status === 'saved' || what.status === 'none' ? 0.5 : 2.5);
        add('menuSave', () => ({ op: 'menu', tab: i, item: 'save', path: this.r() < 0.08 ? null : somewhere() }), what.fileName ? 0.6 : i === LAPTOP ? 0.3 : 2);
        // (on the laptop he first opens the story file that is on the shared disk)
        add('menuOpen', () => ({ op: 'menu', tab: i, item: 'open', path: i === LAPTOP ? inUse : this.pick(files) }), !files.length ? 0 : i === LAPTOP && !what.fileName ? 12 : 1);
        add('menuCopies', () => ({ op: 'menu', tab: i, item: 'copies' }));
        add('menuNew', () => ({ op: 'menu', tab: i, item: 'new' }));
        add('menuExample', () => ({ op: 'menu', tab: i, item: 'example' }));
        add('menuImport', () => ({ op: 'menu', tab: i, item: 'import', path: this.pick(files) }), files.length ? 1 : 0);
        add('download', () => ({ op: 'menu', tab: i, item: 'download' }));
      }
      add('view', () => ({ op: 'view', tab: i, kind: this.r() < 0.8 ? 'clock' : 'camera' }));
      add('comeBack', () => ({ op: 'comeBack', tab: i }));
      add('tabClose', () => ({ op: 'close', tab: i }));
      add('tabReload', () => ({ op: 'reload', tab: i, permission: this.r() < 0.25, stale: this.r() < 0.12 * this.stale }));
      add('withdraw', () => ({ op: 'withdraw', tab: i }));
      if (i !== LAPTOP) add('longUse', () => ({ op: 'longUse', tab: i, count: 20, after: 60_000 }), g.usedLong ? 0 : 1);
    }
    if (closed.length) add('tabOpen', () => ({ op: 'open', tab: closed[0], permission: this.r() < 0.25, stale: this.r() < 0.08 * this.stale }), at.length ? 1 : 12);
    if (!lid && files.length) add('laptopTool', () => ({ op: 'open', tab: LAPTOP, permission: this.r() < 0.25, stale: false }), 1.2);
    if (files.length && !g.world.unplugged) {
      const old = this.r() < 0.12, edits = 1 + Math.floor(this.r() * 5);
      add('laptopLater', () => ({ op: 'laptop', kind: 'later', path: target, edits, old }));
      add('laptopSplit', () => ({ op: 'laptop', kind: 'split', path: target, edits, which: this.r(), old }));
      add('laptopOther', () => ({ op: 'laptop', kind: 'other', path: target, old: this.r() < 0.4 }));
      add('laptopBackup', () => ({ op: 'laptop', kind: 'backup', path: target, which: this.r() }));
      add('laptopBad', () => ({ op: 'laptop', kind: 'bad object', path: target, edits }));
      add('laptopNewer', () => ({ op: 'laptop', kind: 'newer tool', path: target, edits }));
      add('laptopUnknown', () => ({ op: 'laptop', kind: 'unknown field', path: target, edits }));
      add('laptopSpoilt', () => ({ op: 'laptop', kind: this.pick(['empty', 'cut', 'touch']), path: target }));
      add('laptopTwin', () => ({ op: 'laptop', kind: 'twin', path: target }));
      add('rename', () => ({ op: 'explorer', kind: 'rename', path: target, to: this.r() < 0.3 ? `${OTHER_DIR}/${baseOf(target)}` : P(`Renamed ${g.n}`) }));
      add('delete', () => ({ op: 'explorer', kind: 'delete', path: target }));
      add('copyFile', () => ({ op: 'explorer', kind: 'copy', path: target, to: P(`Copy ${g.n}`) }));
    }
    if (g.world.trash.length) add('restore', () => ({ op: 'explorer', kind: 'restore', sameDate: this.r() < 0.5 }), 3);
    const o = g.world.oldTab;
    if (o || g.world.ls.has(KEY) || this.r() < 0.2) add('old', () => ({ op: 'old', kind: o ? this.weighted([['edit', 2], ['view', 4], ['close', 1.5]]) : 'open', ephemeris: this.r() < 0.4 ? 2 : 3 }), o ? 1.3 : 0.5);
    const long_ = () => this.pick([5000, 25_000, 60_000, 300_000]);
    add('readFault', () => ({ op: 'readFault', stage: this.r() < 0.4 ? 'getFile' : 'text', ...(this.r() < 0.6 ? { fail: true } : { ms: long_() }) }));
    add('writeFault', () => ({ op: 'writeFault', ...this.weighted([[{ stage: 'create', fail: true }, 2], [{ stage: 'write', fail: true }, 2], [{ stage: 'close', lie: true }, 1.5], [{ stage: 'create', ms: long_() }, 1], [{ stage: 'write', ms: long_() }, 2], [{ stage: 'close', ms: long_() }, 2], [{ stage: 'write', ms: long_(), fail: true }, 0.7]]) }));
    add('lock', () => ({ op: 'lock', on: !g.world.locked }), g.world.locked ? 3 : 1);
    add('unplug', () => ({ op: 'unplug', on: !g.world.unplugged }), g.world.unplugged ? 6 : 1);
    add('copies', () => ({ op: 'copies', mode: g.world.idb.mode !== 'ok' ? 'ok' : this.r() < 0.65 ? 'fail' : 'hang' }), g.world.idb.mode !== 'ok' ? 2.5 : 1);
    add('storage', () => ({ op: 'storage', full: !g.world.lsFull }), g.world.lsFull ? 1.5 : 1);
    add('computerClock', () => ({ op: 'computerClock', years: g.world.offset ? 0 : this.pick([-7, -7, 5]) }), g.world.offset ? 2 : 1);
    add('refuse', () => ({ op: 'refuse' }));
    if (!at.length && g.world.ls.has(KEY)) add('damage', () => ({ op: 'damage', how: this.pick(['missing', 'cut', 'object']) }), 4);
    if (!some.length) return { op: 'wait', after };
    const op = this.weighted(some)();
    if (op.op === 'longUse') g.usedLong = true;
    return { after, ...op };
  }
}

/** Play a random sequence of `length` events. @returns {Promise<{ops:Object[], game:Game}>} ops: those that did something */
export async function playRandom(loader, seed, length, opts) {
  const game = new Game(loader, opts), player = new Player(game, seed, opts), ops = [];
  for (let tries = 0; ops.length < length && tries < length * 3; tries++) { const op = player.next(); if (await game.step(op)) { ops.push(op); if (opts?.stop?.(game)) break; } else if (game.paused) ops.push({ op: 'wait', after: game.paused }); }
  if (!opts?.stop?.(game)) { const end = { op: 'wait', after: 90_000 }; if (await game.step(end)) ops.push(end); }
  return { ops, game };
}
/** Play a given sequence. */
export async function replay(loader, ops, opts) {
  const game = new Game(loader, opts);
  for (const op of ops) { await game.step(op); if (opts?.stop?.(game)) break; }
  return game;
}
