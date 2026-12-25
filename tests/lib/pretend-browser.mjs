// A pretend browser for the unit tests of the story file (tests/numeric/story-file-engine.test.mjs): the few things
// the code needs from one, held in memory.
//   - localStorage (which can be told to be full);
//   - IndexedDB, only as far as src/sim/fileAccess.js uses it (two object stores, get / put / delete / getAll);
//   - the file functions, as a pretend disk: files with a text and a date, permissions that are granted per file or
//     folder and are gone on the next visit, a Save dialog and an Open dialog that answer what the test told them to.
// Nothing here checks the real browser: that is what the hand check in Microsoft Edge is for (docs/BUILD-LOG.md).

const domError = (name, message = name) => Object.assign(new Error(message), { name });

export function makeLocalStorage() {
  const map = new Map();
  const api = {
    /** set to true to make every write fail as a full storage does */
    full: false,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem(k, v) { if (api.full) throw domError('QuotaExceededError', 'The quota has been exceeded.'); map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    clear: () => map.clear(),
    key: (i) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
  };
  return api;
}

export function makeIndexedDB() {
  const dbs = new Map();
  const api = {
    /** empty every store (a fresh computer) */
    wipe() { for (const d of dbs.values()) for (const st of d.stores.values()) st.rows.clear(); },
    /** names of stores whose writes fail (a browser that refuses new copies) */
    refuse: new Set(),
    /** names of stores whose writes never answer (a store that hangs) */
    stall: new Set(),
    open(name) {
      const rq = {};
      queueMicrotask(() => {
        let d = dbs.get(name);
        const fresh = !d;
        if (!d) { d = { stores: new Map() }; dbs.set(name, d); }
        rq.result = {
          objectStoreNames: { contains: (n) => d.stores.has(n) },
          createObjectStore: (n, opts = {}) => { d.stores.set(n, { keyPath: opts.keyPath ?? null, rows: new Map() }); },
          transaction(storeName, mode) {
            const tx = {};
            const refused = mode === 'readwrite' && api.refuse.has(storeName);
            const st = d.stores.get(storeName);
            const pending = [];
            const req = (fn) => { const r = {}; pending.push(() => { r.result = fn(); r.onsuccess?.(); }); return r; };
            tx.objectStore = () => ({
              get: (k) => req(() => structuredClone(st.rows.get(k))),
              getAll: () => req(() => [...st.rows.values()].map((v) => structuredClone(v))),
              getAllKeys: () => req(() => [...st.rows.keys()]),
              put: (v, k) => req(() => { st.rows.set(st.keyPath ? v[st.keyPath] : k, structuredClone(v)); }),
              delete: (k) => req(() => { st.rows.delete(k); }),
            });
            const stalled = mode === 'readwrite' && api.stall.has(storeName);
            setTimeout(() => { if (stalled) return; if (refused) { tx.onabort?.(); return; } for (const p of pending) p(); tx.oncomplete?.(); }, 0);
            return tx;
          },
        };
        if (fresh) rq.onupgradeneeded?.();
        rq.onsuccess?.();
      });
      return rq;
    },
  };
  return api;
}

/**
 * The pretend disk and the file functions over it.
 * @returns {{disk:Object, access:Object}} disk: what the test sets and reads; access: stands in for the browser's
 *   file functions (the interface of src/sim/fileAccess.js)
 */
export function makePretendDisk() {
  const disk = {
    /** path -> { text, modified } */
    files: new Map(),
    dirs: new Set(['/docs']),
    /** paths (files or folders) the page may write to during this visit */
    grants: new Set(),
    /** what the browser's permission question is answered with */
    answer: 'granted',
    /** how often the permission question was asked */
    asked: 0,
    /** the next Save dialog: a path, or null for "cancelled" */
    nextSave: null,
    /** the next Open dialog: a path, or null for "cancelled" */
    nextOpen: null,
    /** the next folder dialog: a path, or null for "cancelled" */
    nextFolder: null,
    /** an error name every write fails with (a locked file: 'InvalidStateError'), or null */
    failWrite: null,
    /** true: a write never finishes (a stuck drive) */
    hang: false,
    /** an error name a write reports AFTER the text has reached the disk, or null */
    lateError: null,
    /**
     * Called at each step of reading and writing: hook(op, path, text) with op 'read' | 'open' | 'write' | 'close'.
     * It may throw (that step fails), or return a promise (that step waits for it: a slow or stuck drive).
     */
    hook: null,
    /** the pretend disk's clock: file dates are real-looking and always move forward */
    clock: Date.now() - 86_400_000,
    writes: 0,
    /** change a file as another computer or program would */
    change(path, text) { disk.files.set(path, { text, modified: (disk.clock += 1000) }); },
    text: (path) => disk.files.get(path)?.text ?? null,
    /** a fresh computer */
    reset() { disk.files.clear(); disk.dirs.clear(); disk.dirs.add('/docs'); disk.grants.clear(); disk.answer = 'granted'; disk.asked = 0; disk.nextSave = disk.nextOpen = disk.nextFolder = null; disk.failWrite = null; disk.hang = false; disk.lateError = null; disk.hook = null; disk.writes = 0; },
    /** the page is closed and opened again: what was granted is gone, as in Microsoft Edge */
    newVisit() { disk.grants.clear(); },
  };
  const fileHandle = (path) => ({ pretend: true, kind: 'file', path, name: path.slice(path.lastIndexOf('/') + 1) });
  const dirHandle = (path) => ({ pretend: true, kind: 'directory', path, name: path.slice(path.lastIndexOf('/') + 1) });
  const parent = (path) => path.slice(0, path.lastIndexOf('/'));
  const granted = (h) => disk.grants.has(h.path) || disk.grants.has(parent(h.path)) || disk.grants.has(parent(parent(h.path)));
  const stat = (h) => { const f = disk.files.get(h.path); if (!f) throw domError('NotFoundError'); return { modified: f.modified, size: f.text.length }; };
  const step = async (op, h, text) => { const r = disk.hook?.(op, h.path, text); if (r && typeof r.then === 'function') await r; };
  const access = {
    supported: () => true,
    folders: () => true,
    async pickSave(suggestedName) {
      if (!disk.nextSave) return null;
      const path = disk.nextSave === true ? `/docs/${suggestedName}` : disk.nextSave;
      disk.nextSave = null;
      if (!disk.files.has(path)) disk.files.set(path, { text: '', modified: (disk.clock += 1000) });
      disk.grants.add(path); // a file chosen in the Save dialog may be written at once
      return fileHandle(path);
    },
    async pickOpen() { const path = disk.nextOpen; disk.nextOpen = null; return path ? fileHandle(path) : null; },
    async pickFolder() { const path = disk.nextFolder; disk.nextFolder = null; if (!path) return null; disk.grants.add(path); return dirHandle(path); },
    async permission(h) { return granted(h) ? 'granted' : 'prompt'; },
    async ask(h) { disk.asked++; if (disk.answer === 'granted') disk.grants.add(h.path); return disk.answer; },
    name: (h) => h?.name ?? '',
    // (reading a file that was just picked in the Open dialog is allowed without a question, as in the browser)
    async read(h) { await step('read', h); const f = disk.files.get(h.path); if (!f) throw domError('NotFoundError'); return { text: f.text, ...stat(h) }; },
    /**
     * As the browser does it (measured in Microsoft Edge 159): the text goes into a temporary file, and the real file is
     * untouched until close(); abort() leaves it as it was; a close() that is under way cannot be stopped by abort().
     */
    async openWrite(h) {
      if (!granted(h)) throw domError('NotAllowedError', 'The request is not allowed by the user agent or the platform in the current context.');
      await step('open', h);
      if (disk.failWrite) throw domError(disk.failWrite, 'An operation that depends on state cached in an interface object was made but the state had changed since it was read from disk.');
      let buf = '', closing = false, over = false;
      return {
        async write(text) { if (over) throw domError('TypeError', 'The stream is closed.'); await step('write', h, text); buf = text; },
        async close() {
          if (over) throw domError('TypeError', 'The stream is closed.');
          const text = buf;
          closing = true;
          if (disk.hang) await new Promise(() => {});
          await step('close', h, text);
          over = true;
          if (!disk.dirs.has(parent(h.path))) throw domError('NotFoundError');
          disk.files.set(h.path, { text, modified: (disk.clock += 1000) });
          disk.writes++;
          if (disk.lateError) throw domError(disk.lateError, 'The write was reported as failed.');
        },
        async abort() { if (!closing) over = true; },
      };
    },
    async stat(h) { if (!granted(h)) throw domError('NotAllowedError'); return stat(h); },
    async write(h, text) {
      if (!granted(h)) throw domError('NotAllowedError', 'The request is not allowed by the user agent or the platform in the current context.');
      if (disk.hang) await new Promise(() => {});
      if (disk.failWrite) throw domError(disk.failWrite, 'An operation that depends on state cached in an interface object was made but the state had changed since it was read from disk.');
      if (!disk.dirs.has(parent(h.path))) throw domError('NotFoundError');
      disk.files.set(h.path, { text, modified: (disk.clock += 1000) });
      disk.writes++;
      if (disk.lateError) throw domError(disk.lateError, 'The write was reported as failed.');
      return stat(h);
    },
    async fileIn(dir, name, create = false) {
      const path = `${dir.path}/${name}`;
      if (!disk.files.has(path)) { if (!create) return null; disk.files.set(path, { text: '', modified: (disk.clock += 1000) }); }
      return fileHandle(path);
    },
    async dirIn(dir, name, create = false) {
      const path = `${dir.path}/${name}`;
      if (!disk.dirs.has(path)) { if (!create) return null; disk.dirs.add(path); }
      return dirHandle(path);
    },
    async list(dir) { return [...disk.files.keys()].filter((p) => parent(p) === dir.path).map((p) => p.slice(dir.path.length + 1)); },
    async remove(dir, name) { return disk.files.delete(`${dir.path}/${name}`); },
    async holds(dir, file) { return parent(file.path) === dir.path; },
  };
  return { disk, access };
}

/** Put the pretend browser in place (before the app's modules are imported). */
export function installPretendBrowser() {
  const storage = makeLocalStorage();
  const { disk, access } = makePretendDisk();
  globalThis.localStorage = storage;
  globalThis.indexedDB = makeIndexedDB();
  /** the page's event listeners, so that a test can fire 'visibilitychange', 'pagehide' or 'storage' */
  const listeners = {};
  const on = (type, fn) => { (listeners[type] ||= []).push(fn); };
  const fire = (type, ev = {}) => { for (const fn of listeners[type] ?? []) fn(ev); };
  globalThis.window = { __ssmFileAccess: access, location: { search: '?test=1' }, addEventListener: on };
  globalThis.document = { addEventListener: on, visibilityState: 'visible' };
  return { storage, disk, access, fire };
}
