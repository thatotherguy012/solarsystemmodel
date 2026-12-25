// The pretend computer: one clock, one disk, one browser profile (localStorage and IndexedDB), and the browser's file
// functions as Chromium behaves. The tool's own src/sim/fileAccess.js runs on top of it, so its writing, giving up and
// aborting are under test too.
//
// Nothing here waits for real time. Everything that takes time is an entry in one list ordered by pretend time;
// `advance(ms)` takes the entries one by one and lets all promises settle after each, so a run is the same every time.
export const STORY_DIR = '/docs';
const START = Date.parse('2026-12-22T09:00:00Z');
const LAT = { getFile: 2, text: 4, create: 3, write: 4, close: 8, idb: 1, picker: 20, ask: 30, dir: 2, storageEvent: 3 };
/** A write that the page has not committed (close() called) this long after it began has been given up by the page. */
export const GIVEN_UP_MS = 20_500;

export const domError = (name, message = name) => Object.assign(new Error(message), { name });
const settle = () => new Promise((r) => setImmediate(r));
export const dirOf = (p) => p.slice(0, p.lastIndexOf('/'));
export const baseOf = (p) => p.slice(p.lastIndexOf('/') + 1);

/** One browser on one computer: its storage, its database, that computer's clock and drive. Only the disk's files are shared. */
class Profile {
  constructor(name) { Object.assign(this, { name, ls: new Map(), lsFull: false, lsPast: null, offset: 0, idb: { dbs: new Map(), mode: 'ok', waiting: [], faultAt: -Infinity }, locked: false, unplugged: false, lastGrants: null, pathOf: new Map() /* a story file's name -> where it was last used */ }); }
}

export class World {
  constructor(truth, { pickerEmpties = false, functionAt = null } = {}) {
    this.functionAt = functionAt;
    this.truth = truth; truth.world = this;
    this.pickerEmpties = pickerEmpties;
    /** the computer he works at, and the laptop that has the same tool and the same story file */
    this.home = new Profile('home'); this.laptop = new Profile('laptop');
    this.now = START; this.queue = []; this.order = 0; this.seq = 0; this.ids = 1;
    /** path -> { text, modified, by, seq, at }  (by: 'laptop' | 'explorer' | 'picker' | a tab) */
    this.files = new Map();
    /** path -> { by, seq, at } for files that were there and are gone */
    this.gone = new Map();
    this.dirs = new Set([STORY_DIR]);
    this.toolDirs = new Set(); // folders the tool made itself (its earlier copies)
    this.trash = []; this.fileHistory = new Map(); // path -> texts it has held
    this.faults = { read: [], write: [] };
    this.writers = [];
    this.nextAnswer = 'granted';
    this.downloads = [];
    this.tabs = []; // open tabs of this version of the tool
  }

  // (the faults and the older copy of the tool are always at the computer he works at)
  get ls() { return this.home.ls; }
  get idb() { return this.home.idb; }
  get offset() { return this.home.offset; } set offset(v) { this.home.offset = v; }
  get lsFull() { return this.home.lsFull; } set lsFull(v) { this.home.lsFull = v; }
  get lsPast() { return this.home.lsPast; } set lsPast(v) { this.home.lsPast = v; }
  get locked() { return this.home.locked; } set locked(v) { this.home.locked = v; }
  get unplugged() { return this.home.unplugged; } set unplugged(v) { this.home.unplugged = v; }

  // ---------------------------------------------------------------- time
  at(ms, fn, tab = null) {
    const e = { t: this.now + Math.max(0, ms), n: this.order++, fn, tab, off: false };
    let i = this.queue.length;
    while (i > 0 && (this.queue[i - 1].t > e.t)) i--;
    this.queue.splice(i, 0, e);
    return e;
  }
  async settle() { await settle(); await this.truth.check(); }
  async advance(ms) {
    const end = this.now + ms;
    await this.settle();
    for (let guard = 0; this.queue.length && this.queue[0].t <= end; guard++) {
      if (guard > 200_000) throw new Error('the pretend computer never comes to rest');
      const e = this.queue.shift();
      if (e.off || e.tab?.dead) continue;
      this.now = Math.max(this.now, e.t);
      e.fn();
      await this.settle();
    }
    this.now = end;
    await this.truth.check(true);
  }
  /** the computer's clock as programs see it (it may be wrong) */
  wall(tab = null) { return this.now + (tab?.profile ?? this.home).offset; }

  // ---------------------------------------------------------------- disk
  dirThere(p, tab = null) { return this.dirs.has(p) && !(tab?.profile ?? this.home).unplugged; }
  file(path, tab = null) { return (tab?.profile ?? this.home).unplugged ? null : this.files.get(path) ?? null; }
  isToolDir(path) { return this.toolDirs.has(dirOf(path)); }
  put(path, text, by, modified = null) {
    const past = this.fileHistory.get(path) ?? []; past.push(text); this.fileHistory.set(path, past);
    this.files.set(path, { text, modified: modified ?? this.wall(by?.profile ? by : null), by, seq: ++this.seq, at: this.now });
    this.gone.delete(path);
    this.truth.dirty = true;
  }
  drop(path, by) { this.files.delete(path); this.gone.set(path, { by, seq: ++this.seq, at: this.now }); this.truth.dirty = true; }

  takeFault(list, path, tab) { if (this.isToolDir(path) || tab.profile !== this.home) return null; const f = list.shift() ?? null; if (f) this.truth.stats.faults++; return f; }

  // ---------------------------------------------------------------- the browser's own storage
  storageFor(tab) {
    const w = this, p = tab.profile;
    return {
      getItem: (k) => (p.ls.has(k) ? p.ls.get(k) : null),
      setItem(k, v) { w.lsSet(k, String(v), tab); },
      removeItem(k) { if (p.ls.delete(k)) { w.truth.dirty = true; w.storageEvent(k, tab); } },
      key: (i) => [...p.ls.keys()][i] ?? null,
      get length() { return p.ls.size; },
    };
  }
  lsSet(k, text, tab) {
    const p = tab.profile ?? this.home, old = p.ls.get(k);
    if (p.lsFull && text.length > (old?.length ?? 0)) { tab.lsRefusedAt = this.now; throw domError('QuotaExceededError', 'The quota has been exceeded.'); }
    if (old === text) return;
    p.lsPast = { k, text: old ?? null, at: this.now };
    p.ls.set(k, text);
    this.truth.onStored(text, tab);
    this.storageEvent(k, tab);
  }
  storageEvent(k, from) {
    const p = from.profile ?? this.home;
    for (const t of this.tabs) if (t !== from && t.profile === p) this.at(LAT.storageEvent, () => t.fire('storage', { key: k, newValue: p.ls.get(k) ?? null, storageArea: t.env?.localStorage }), t);
  }

  // ---------------------------------------------------------------- IndexedDB (as much of it as such a tool uses)
  idbFor(tab) {
    const w = this;
    return {
      open(name, version = 1) {
        const rq = {};
        w.at(LAT.idb, () => {
          let d = tab.profile.idb.dbs.get(name);
          const old = d?.version ?? 0;
          if (!d) { d = { version: 0, stores: new Map() }; tab.profile.idb.dbs.set(name, d); }
          const storeApi = (n) => w.idbStore(d, n, tab, (fn) => { const r = {}; w.at(0, () => { r.result = fn(); r.onsuccess?.({ target: r }); }, tab); return r; });
          rq.result = {
            version, name, close() {}, addEventListener() {},
            objectStoreNames: { contains: (n) => d.stores.has(n) },
            createObjectStore(n, o = {}) { d.stores.set(n, { keyPath: o.keyPath ?? null, rows: new Map(), n: 0 }); return storeApi(n); },
            deleteObjectStore(n) { d.stores.delete(n); },
            transaction: (names, mode = 'readonly') => w.idbTransaction(d, [].concat(names), mode, tab),
          };
          rq.transaction = { objectStore: storeApi };
          if (version > old) { d.version = version; rq.onupgradeneeded?.({ target: rq, oldVersion: old, newVersion: version }); }
          rq.onsuccess?.({ target: rq });
        }, tab);
        return rq;
      },
    };
  }
  idbStore(d, name, tab, req) {
    const st = d.stores.get(name);
    if (!st) throw domError('NotFoundError', `no object store "${name}"`);
    const sorted = () => [...st.rows.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    const keyOf = (v, k) => (st.keyPath ? v[st.keyPath] : k);
    const put = (v, k) => { const id = keyOf(v, k); const copy = this.clone(v, null); const was = st.rows.get(id); st.rows.set(id, copy); this.truth.onCopyPut(name, id, copy, was, tab); return id; };
    return {
      name, keyPath: st.keyPath,
      get: (k) => req(() => this.clone(st.rows.get(k), tab)),
      getKey: (k) => req(() => (st.rows.has(k) ? k : undefined)),
      getAll: () => req(() => sorted().map(([, v]) => this.clone(v, tab))),
      getAllKeys: () => req(() => sorted().map(([k]) => k)),
      count: () => req(() => st.rows.size),
      put: (v, k) => { const c = this.clone(v, tab); return req(() => put(c, k)); },
      add: (v, k) => { const c = this.clone(v, tab); return req(() => { if (st.rows.has(keyOf(c, k))) throw domError('ConstraintError'); return put(c, k); }); },
      delete: (k) => req(() => { const was = st.rows.get(k); st.rows.delete(k); if (was) this.truth.onCopyGone(name, k, was, tab, st); }),
      clear: () => req(() => { for (const [k, was] of [...st.rows]) { st.rows.delete(k); this.truth.onCopyGone(name, k, was, tab, st); } }),
    };
  }
  idbTransaction(d, names, mode, tab) {
    const tx = { mode, error: null, abort() { tx.aborted = true; } };
    const pending = [], idb = tab.profile.idb;
    const req = (fn) => { const r = { transaction: tx }; pending.push({ r, fn }); return r; };
    tx.objectStore = (n) => { if (!names.includes(n)) throw domError('NotFoundError'); return this.idbStore(d, n, tab, req); };
    const writesCopies = mode === 'readwrite' && names.some((n) => n !== 'kv');
    const work = () => {
      if (tab.dead) return;
      if (writesCopies && idb.mode === 'fail') { idb.faultAt = this.now; tx.error = domError('QuotaExceededError'); tx.onerror?.({ target: tx }); tx.onabort?.({ target: tx }); return; }
      const step = () => {
        const p = pending.shift();
        if (!p || tx.aborted) { if (tx.aborted) tx.onabort?.({ target: tx }); else tx.oncomplete?.({ target: tx }); return; }
        try { p.r.result = p.fn(); p.r.onsuccess?.({ target: p.r }); } catch (err) { p.r.error = tx.error = err; p.r.onerror?.({ target: p.r }); tx.onabort?.({ target: tx }); return; }
        step();
      };
      step();
    };
    this.at(LAT.idb, () => { if (writesCopies && idb.mode === 'hang') { idb.faultAt = this.now; idb.waiting.push(work); } else work(); }, tab);
    return tx;
  }
  idbMode(mode) {
    this.idb.mode = mode;
    if (mode !== 'ok') this.idb.faultAt = this.now;
    if (mode !== 'hang') for (const work of this.idb.waiting.splice(0)) this.at(LAT.idb, work);
  }
  /** What the browser's structured clone does, file handles included (they belong to the tab that reads them). */
  clone(v, tab) {
    if (v == null || typeof v !== 'object') return v;
    if (v.__handle) return tab ? (v.kind === 'file' ? this.fileHandle(v.path, tab) : this.dirHandle(v.path, tab)) : { __handle: true, kind: v.kind, path: v.path };
    if (Array.isArray(v)) return v.map((x) => this.clone(x, tab));
    if (v instanceof Date) return new Date(v.getTime());
    if (v instanceof Map) return new Map([...v].map(([k, x]) => [k, this.clone(x, tab)]));
    if (v instanceof Set) return new Set([...v].map((x) => this.clone(x, tab)));
    const out = {};
    for (const k of Object.keys(v)) { if (typeof v[k] === 'function') throw domError('DataCloneError'); out[k] = this.clone(v[k], tab); }
    return out;
  }
  /** Every text in the copy stores (of one browser, or of both): [{ store, id, text }] */
  * copyTexts(profile = null) {
    for (const p of profile ? [profile] : [this.home, this.laptop]) for (const d of p.idb.dbs.values()) for (const [store, st] of d.stores) for (const [id, v] of st.rows) if (typeof v?.text === 'string') yield { store, id, text: v.text, rec: v };
  }

  // ---------------------------------------------------------------- the File System Access functions
  /** Work that takes `ms`; its promise never settles once the tab is gone. */
  later(tab, ms, work) {
    return new Promise((res, rej) => this.at(ms, () => { try { res(work()); } catch (e) { rej(e); } }, tab));
  }
  granted(tab, path, mode = 'readwrite') {
    for (let p = path; p; p = dirOf(p)) if (tab.grants.write.has(p) || (mode === 'read' && tab.grants.read.has(p))) return true;
    return false;
  }
  permissionOf(tab, path) {
    const w = this;
    return {
      queryPermission: ({ mode = 'read' } = {}) => w.later(tab, 0, () => (w.granted(tab, path, mode) ? 'granted' : 'prompt')),
      requestPermission({ mode = 'read' } = {}) {
        if (w.granted(tab, path, mode)) return w.later(tab, 0, () => 'granted');
        if (!(tab.clickedAt > w.now - 5000)) return w.later(tab, 0, () => { throw domError('SecurityError', 'User activation is required to request permissions.'); });
        tab.clickedAt = -Infinity; // (one question per click)
        return w.later(tab, LAT.ask, () => { const a = w.nextAnswer; w.nextAnswer = 'granted'; if (a === 'granted') (mode === 'read' ? tab.grants.read : tab.grants.write).add(path); return a; });
      },
    };
  }
  fileHandle(path, tab, pick = null) {
    const w = this;
    // (reading a file just picked in a dialog says nothing yet about the story file in use: see Tab.adopt)
    // (a look counts when it comes back in time: one that the page has given up tells it nothing. Date and size alone tell
    // it of a change only if they are different: a text of the same length can be put in place with the same date.)
    const looked = (story, since, whole) => {
      if (!story || w.now - since > GIVEN_UP_MS) return;
      const list = pick && !pick.taken ? tab.peeks : tab.looks, last = list.get(path), f = w.file(path, tab);
      if (!whole && last && f && f.seq > last.seq && last.modified === f.modified && last.size === f.text.length) return;
      list.set(path, { at: w.now, seq: w.seq, modified: f?.modified, size: f?.text.length });
    };
    return {
      __handle: true, kind: 'file', path, name: baseOf(path), ...this.permissionOf(tab, path),
      isSameEntry: async (o) => o?.path === path,
      async getFile() {
        const story = !w.isToolDir(path), t0 = w.now;
        const f = story ? w.takeFault(w.faults.read, path, tab) : null;
        tab.reading = w.now;
        const early = f?.stage === 'getFile' ? f : null, late = f && !early ? f : null;
        const snap = await w.later(tab, LAT.getFile + (early?.ms ?? 0), () => {
          tab.reading = null;
          if (!w.granted(tab, path, 'read')) throw domError('NotAllowedError', 'The request is not allowed by the user agent or the platform in the current context.');
          if (early?.fail) throw domError('NotReadableError', 'The requested file could not be read.');
          const there = w.file(path, tab);
          looked(story, t0, !there);
          if (!there) throw domError('NotFoundError', 'A requested file or directory could not be found at the time an operation was processed.');
          return there;
        });
        return {
          name: baseOf(path), lastModified: snap.modified, size: Buffer.byteLength(snap.text),
          text: () => { const t1 = w.now; tab.reading = w.now; return w.later(tab, LAT.text + (late?.ms ?? 0), () => {
            tab.reading = null;
            const there = w.file(path, tab);
            // (the browser refuses to read a file that has changed since getFile)
            if (late?.fail || !there || there.seq !== snap.seq) throw domError('NotReadableError', 'The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired.');
            looked(story, t1, true);
            return there.text;
          }); },
        };
      },
      createWritable: ({ keepExistingData = false } = {}) => w.createWriter(path, tab, keepExistingData),
    };
  }
  createWriter(path, tab, keep) {
    const w = this, story = !this.isToolDir(path);
    const f = story ? w.takeFault(w.faults.write, path, tab) : null;
    const wr = {
      path, tab, story, text: '', intended: null, createdAt: w.now, look: tab.lookAt(path), from: story ? callers(this.functionAt) : '',
      commitAt: null, done: false, aborted: false, fault: f, held: tab.held(), forExample: this.truth.exampleFiles.has(path), // (he chose this file for the example, and this write began then)
    };
    if (story) w.writers.push(wr);
    const at = (stage) => (f?.stage === stage ? f : null);
    const dead = () => { if (wr.aborted || wr.done) throw domError('InvalidStateError', 'The stream is closed.'); };
    return w.later(tab, LAT.create + (at('create')?.ms ?? 0), () => {
      if (!w.granted(tab, path)) { wr.done = true; throw domError('NotAllowedError', 'The request is not allowed by the user agent or the platform in the current context.'); }
      if (at('create')?.fail || (story && tab.profile.locked)) { wr.done = true; throw domError(tab.profile.locked ? 'InvalidStateError' : 'NoModificationAllowedError', 'An operation that depends on state cached in an interface object was made but the state had changed since it was read from disk.'); }
      if (!w.dirThere(dirOf(path), tab)) { wr.done = true; throw domError('NotFoundError'); }
      if (keep) wr.text = w.file(path, tab)?.text ?? '';
      const stream = {
        write: (data) => { wr.intended = typeof data === 'string' ? data : data?.data ?? ''; try { dead(); } catch (e) { return Promise.reject(e); } return w.later(tab, LAT.write + (at('write')?.ms ?? 0), () => { dead(); if (at('write')?.fail) throw domError('QuotaExceededError', 'The disk is full.'); wr.text += typeof data === 'string' ? data : data?.data ?? ''; }); },
        close: () => {
          try { dead(); } catch (e) { return Promise.reject(e); }
          wr.commitAt = w.now; wr.look = tab.lookAt(path); // (the last time it looked before the swap)
          return wr.closing = new Promise((res, rej) => w.at(LAT.close + (at('close')?.ms ?? 0), () => {
            wr.done = true;
            if (at('close')?.fail) { if (!tab.dead) rej(domError('InvalidStateError', 'The file could not be closed.')); return; }
            if (tab.profile.locked && story) { if (!tab.dead) rej(domError('InvalidStateError', 'The file is in use.')); return; }
            if (!w.dirThere(dirOf(path), tab)) { if (!tab.dead) rej(domError('NotFoundError')); return; }
            if (tab.dead && at('close')) return; // (the page is gone and so is its hanging write)
            w.truth.beforeToolWrite(wr);
            w.put(path, wr.text, tab);
            if (story) (tab.pick?.path === path && !tab.pick.taken ? tab.peeks : tab.looks).set(path, { at: w.now, seq: w.seq, modified: w.files.get(path).modified, size: wr.text.length });
            w.truth.afterToolWrite(wr);
            if (tab.dead) return;
            if (at('close')?.lie) rej(domError('InvalidStateError', 'The write was reported as failed.')); else res();
          }));
        },
        abort: async () => { if (wr.commitAt != null) { try { await wr.closing; } catch { /* it failed by itself */ } return; } wr.aborted = true; wr.done = true; },
        seek: async () => {}, truncate: async () => { wr.text = ''; },
      };
      return stream;
    });
  }
  dirHandle(path, tab) {
    const w = this;
    const need = () => { if (!w.granted(tab, path, 'read')) throw domError('NotAllowedError'); if (!w.dirThere(path, tab)) throw domError('NotFoundError'); };
    return {
      __handle: true, kind: 'directory', path, name: baseOf(path), ...this.permissionOf(tab, path),
      isSameEntry: async (o) => o?.path === path,
      getFileHandle: (name, { create = false } = {}) => w.later(tab, LAT.dir, () => {
        need();
        const p = `${path}/${name}`;
        if (!w.file(p, tab)) { if (!create) throw domError('NotFoundError'); w.truth.onToolCreates(p, tab); w.put(p, '', tab); }
        return w.fileHandle(p, tab);
      }),
      getDirectoryHandle: (name, { create = false } = {}) => w.later(tab, LAT.dir, () => {
        need();
        const p = `${path}/${name}`;
        if (!w.dirs.has(p)) { if (!create) throw domError('NotFoundError'); w.dirs.add(p); w.toolDirs.add(p); }
        return w.dirHandle(p, tab);
      }),
      removeEntry: (name) => w.later(tab, LAT.dir, () => { need(); const p = `${path}/${name}`; if (!w.file(p, tab)) throw domError('NotFoundError'); w.truth.onToolDeletes(p, tab); w.drop(p, tab); }),
      resolve: async (h) => (h.path === path ? [] : h.path.startsWith(`${path}/`) ? h.path.slice(path.length + 1).split('/') : null),
      async* entries() {
        const names = await w.later(tab, LAT.dir, () => { need(); return [...w.files.keys()].filter((p) => dirOf(p) === path); });
        for (const p of names) yield [baseOf(p), w.fileHandle(p, tab)];
        for (const d of w.dirs) if (dirOf(d) === path) yield [baseOf(d), w.dirHandle(d, tab)];
      },
      async* keys() { for await (const [k] of this.entries()) yield k; },
      async* values() { for await (const [, v] of this.entries()) yield v; },
    };
  }

  // ---------------------------------------------------------------- one tab's globals
  envFor(tab, { random }) {
    const w = this;
    class PretendDate extends Date { constructor(...a) { if (a.length) super(...a); else super(w.wall(tab)); } static now() { return w.wall(tab); } }
    const on = (type, fn) => { (tab.listeners[type] ||= []).push(fn); };
    const off = (type, fn) => { tab.listeners[type] = (tab.listeners[type] ?? []).filter((x) => x !== fn); };
    const timer = (fn, ms = 0, ...a) => { const e = w.at(ms, () => fn(...a), tab); return { e, unref() { return this; }, ref() { return this; } }; };
    const clear = (h) => { if (h?.e) h.e.off = true; };
    const every = (fn, ms) => { const h = timer(() => { h.e = w.at(ms, go, tab); fn(); }, ms); const go = () => { h.e = w.at(ms, go, tab); fn(); }; return h; };
    const picked = (kind) => w.later(tab, LAT.picker, () => {
      const p = tab.nextPicks.shift()?.path; // (dialogs come up one after another, in the order he asked for them)
      if (!p || tab.profile.unplugged) throw domError('AbortError', 'The user aborted a request.'); // (a place on a drive that is not there cannot be chosen)
      if (kind === 'dir') { tab.grants.write.add(p); return w.dirHandle(p, tab); }
      if (kind === 'open') { tab.grants.read.add(p); return [w.fileHandle(p, tab, tab.pick = { path: p, taken: false })]; }
      w.truth.external(() => { if (!w.files.has(p)) w.put(p, '', 'picker'); else if (w.pickerEmpties) w.put(p, '', 'picker'); });
      tab.grants.write.add(p);
      w.truth.authorise(tab, p, 'save-as');
      return w.fileHandle(p, tab, tab.pick = { path: p, taken: false });
    });
    const document = { addEventListener: on, removeEventListener: off, visibilityState: 'visible', hidden: false };
    const location = { search: '', href: 'file:///pretend/SolarSystem.html', protocol: 'file:', reload: () => tab.onReload?.() };
    const navigator = { onLine: true, language: 'en-GB', userAgent: 'pretend', storage: { persist: async () => false, persisted: async () => false } };
    const env = {
      document, location, navigator, localStorage: this.storageFor(tab), sessionStorage: undefined, indexedDB: this.idbFor(tab),
      setTimeout: timer, clearTimeout: clear, setInterval: every, clearInterval: clear, Date: PretendDate,
      Math: Object.create(Math, { random: { value: random } }), performance: { now: () => w.now - START },
      crypto: { randomUUID: () => `id-${(w.ids++).toString(36)}`, getRandomValues: (a) => { for (let i = 0; i < a.length; i++) a[i] = Math.floor(random() * 256); return a; } },
    };
    env.window = env.self = env.globalThis = {
      ...env, addEventListener: on, removeEventListener: off, isSecureContext: true, console,
      showSaveFilePicker: () => picked('save'), showOpenFilePicker: () => picked('open'), showDirectoryPicker: () => picked('dir'),
    };
    env.window.window = env.window;
    return env;
  }
}

/** The names of the engine's functions that led to a write (from the call stack), for sorting failures. */
function callers(functionAt) {
  const names = [];
  for (const line of (new Error().stack ?? '').split('\n')) {
    const m = /\b(storyFile|scenario)\.js:(\d+):/.exec(line);
    const name = m && functionAt?.(`${m[1]}.js`, Number(m[2]));
if (name && names.at(-1) !== name) names.push(name);
  }
  return names.join('<');
}
