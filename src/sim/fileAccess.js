// The browser's file functions (the File System Access API), behind one small interface, and the IndexedDB store
// that remembers the chosen file between visits and holds the dated copies.
//
// The interface is the only part of the story-file code that cannot be exercised by an automated test: a test
// cannot operate the Windows "Save As" dialog or the browser's own "Allow this site to edit ...?" question. A page
// opened with ?test=1 may therefore supply its own `window.__ssmFileAccess` (tests/e2e/fake-disk.js does: a pretend
// disk that lives in the test program). Everything above this file is the same in the tests and in real use.
//
// Where the browser has no file functions (Firefox), `supported()` is false and nothing here is called.

const hasWindow = typeof window !== 'undefined';
/**
 * False in a build made with `--no-story-file` (scripts/build-edition.mjs). Such a build cannot reach a file of the
 * user's: `fileAccess` below then answers "not supported" to everything, whatever the browser can do and whatever a
 * test supplies, so no file handle is read, asked for or written; the interface shows no menu item and no label for it
 * (src/ui/storyFileUi.js). The story is kept in the browser, with its earlier copies, exactly as in every build.
 */
export const STORY_FILE_ON = import.meta.env?.VITE_STORY_FILE !== 'off';
const TYPES = [{ description: 'Solar system story', accept: { 'application/json': ['.json'] } }];
const cancelled = (err) => err?.name === 'AbortError';

/** @type {Object} the real thing */
const real = {
  /** Can this browser save straight to a file? */
  supported: () => hasWindow && typeof window.showSaveFilePicker === 'function' && typeof window.showOpenFilePicker === 'function',
  /** Can it be given a whole folder? */
  folders: () => hasWindow && typeof window.showDirectoryPicker === 'function',
  /** Ask where to save. Resolves to a file handle, or null when the dialog was cancelled. Must follow a click. */
  async pickSave(suggestedName) {
    try { return await window.showSaveFilePicker({ id: 'ssm-story', suggestedName, types: TYPES }); } catch (err) { if (cancelled(err)) return null; throw err; }
  },
  /** Ask which file to open. Resolves to a file handle, or null when cancelled. Must follow a click. */
  async pickOpen() {
    try { const [h] = await window.showOpenFilePicker({ id: 'ssm-story', types: TYPES, multiple: false }); return h ?? null; } catch (err) { if (cancelled(err)) return null; throw err; }
  },
  /** Ask for a folder the page may write in. Resolves to a folder handle, or null when cancelled. Must follow a click. */
  async pickFolder(startIn) {
    try { return await window.showDirectoryPicker({ id: 'ssm-story', mode: 'readwrite', ...(startIn ? { startIn } : {}) }); } catch (err) { if (cancelled(err)) return null; throw err; }
  },
  /** May the page write to this file or folder now? 'granted' | 'prompt' | 'denied' */
  async permission(handle) {
    try { return await handle.queryPermission({ mode: 'readwrite' }); } catch { return 'denied'; }
  },
  /** Ask the browser's own question. Must follow a click, and only one question can be asked per click. */
  async ask(handle) {
    return handle.requestPermission({ mode: 'readwrite' });
  },
  name: (handle) => handle?.name ?? '',
  /** The file's text and when it was last changed on disk. */
  async read(handle) {
    const f = await handle.getFile();
    return { text: await f.text(), modified: f.lastModified, size: f.size };
  },
  /** The file's date and size only (cheap: looked at before every write). */
  async stat(handle) {
    const f = await handle.getFile();
    return { modified: f.lastModified, size: f.size };
  },
  /**
   * Replace the file's content. The browser writes a temporary file beside it and swaps the two when the write is
   * complete, so a crash in the middle leaves the old content, not half a file.
   */
  async write(handle, text) {
    const w = await handle.createWritable();
    try { await w.write(text); await w.close(); } catch (err) { try { await w.abort(); } catch { /* already closed */ } throw err; }
    const f = await handle.getFile();
    return { modified: f.lastModified, size: f.size };
  },
  /** A file inside a folder (null when it is not there and `create` is false). */
  async fileIn(dir, name, create = false) {
    try { return await dir.getFileHandle(name, { create }); } catch (err) { if (err?.name === 'NotFoundError' && !create) return null; throw err; }
  },
  /** A sub-folder inside a folder (null when it is not there and `create` is false). */
  async dirIn(dir, name, create = false) {
    try { return await dir.getDirectoryHandle(name, { create }); } catch (err) { if (err?.name === 'NotFoundError' && !create) return null; throw err; }
  },
  /** The names of the files in a folder. */
  async list(dir) {
    const out = [];
    for await (const [name, h] of dir.entries()) if (h.kind === 'file') out.push(name);
    return out;
  },
  async remove(dir, name) {
    try { await dir.removeEntry(name); return true; } catch { return false; }
  },
  /** Is this file inside this folder (directly)? */
  async holds(dir, file) {
    try { const path = await dir.resolve(file); return Array.isArray(path) && path.length === 1; } catch { return false; }
  },
};

function testDouble() {
  if (!hasWindow || !window.__ssmFileAccess) return null;
  let test = false;
  try { test = !!import.meta.env?.DEV || new URLSearchParams(window.location.search).has('test'); } catch { /* not a test */ }
  return test ? window.__ssmFileAccess : null;
}

/** The file functions in use: the browser's own, or a test's stand-in. */
export const fileAccess = STORY_FILE_ON ? (testDouble() ?? real) : {
  // every file function refuses; nothing above this file can get a handle out of it
  ...Object.fromEntries(Object.keys(real).map((k) => [k, async () => { throw Object.assign(new Error('This build of the tool does not use files.'), { name: 'NotSupportedError' }); }])),
  supported: () => false, folders: () => false, name: () => '',
};

// ---------------------------------------------------------------------------------------------- IndexedDB

const DB_NAME = 'ssm-story';
let dbPromise = null;

/** Open the database (once). Resolves to null where IndexedDB is missing or refused: callers then do without. */
function db() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') { resolve(null); return; }
    let rq;
    try { rq = indexedDB.open(DB_NAME, 1); } catch { resolve(null); return; }
    rq.onupgradeneeded = () => {
      const d = rq.result;
      if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
      if (!d.objectStoreNames.contains('copies')) d.createObjectStore('copies', { keyPath: 'id' });
    };
    rq.onsuccess = () => resolve(rq.result);
    rq.onerror = () => resolve(null);
    rq.onblocked = () => resolve(null);
  });
  return dbPromise;
}

function run(store, mode, work) {
  return db().then((d) => new Promise((resolve) => {
    if (!d) { resolve(undefined); return; }
    let result;
    try {
      const tx = d.transaction(store, mode);
      const rq = work(tx.objectStore(store));
      if (rq) rq.onsuccess = () => { result = rq.result; };
      tx.oncomplete = () => resolve(mode === 'readonly' ? result : true);
      tx.onerror = () => resolve(undefined);
      tx.onabort = () => resolve(undefined);
    } catch { resolve(undefined); }
  }));
}

/** What is remembered between visits (the file handle, the folder handle, the last synced story). */
export const remembered = {
  get: (key) => run('kv', 'readonly', (s) => s.get(key)),
  /** Resolves to true when stored, undefined when it could not be. */
  set: (key, value) => run('kv', 'readwrite', (s) => s.put(value, key)),
  del: (key) => run('kv', 'readwrite', (s) => s.delete(key)),
};

/** The dated copies kept inside the browser: records { id, kind, day, at, label, name, objects, events, key, text }. */
export const copyStore = {
  all: () => run('copies', 'readonly', (s) => s.getAll()).then((list) => list ?? []),
  /** One record, read back from the store (undefined: it is not there). */
  one: (id) => run('copies', 'readonly', (s) => s.get(id)),
  /** Resolves to true when stored, undefined when it could not be. */
  put: (rec) => run('copies', 'readwrite', (s) => s.put(rec)),
  del: (id) => run('copies', 'readwrite', (s) => s.delete(id)),
  /** Is there a database at all? (false: copies cannot be kept in this browser) */
  available: () => db().then((d) => !!d),
};
