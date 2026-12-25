// A pretend disk for the click-through tests of the story file.
//
// A test cannot operate the Windows "Save As" dialog or the browser's own "Allow this site to edit ...?" question, so
// the page's file functions are replaced (src/sim/fileAccess.js allows that on a page opened with ?test=1) by ones
// that talk to a pretend disk living here, in the test program: tests/lib/pretend-browser.mjs, the same one the unit
// tests use. The test sets what the next dialog answers, what the permission question is answered with and whether
// writes fail, and reads what was written. Everything else is the real app: its menus, notices and dialogs, the real
// IndexedDB of the test browser, the real localStorage.
//
// Not covered by this, and therefore only checked by hand: the real dialogs, the browser's real question, real
// writing to a real disk, and a real file handle kept in IndexedDB between visits.
import { makePretendDisk } from '../lib/pretend-browser.mjs';

/**
 * Give the page a pretend disk. Call before the app is opened.
 * @returns {Promise<Object>} the disk (see makePretendDisk): files, grants, answer, nextSave, nextOpen, failWrite, ...
 */
export async function installPretendDisk(page) {
  const { disk, access } = makePretendDisk();
  // a write is a stream that lives here, in the test program, between the page's calls: nothing reaches the pretend
  // file until close(), as in the browser
  const streams = new Map();
  let nextStream = 1;
  const ops = {
    ...access,
    async streamOpen(h) { const id = nextStream++; streams.set(id, await access.openWrite(h)); return id; },
    streamWrite: (id, text) => streams.get(id).write(text),
    async streamClose(id) { try { await streams.get(id).close(); } finally { streams.delete(id); } },
    async streamAbort(id) { try { await streams.get(id)?.abort(); } finally { streams.delete(id); } },
  };
  await page.exposeFunction('__ssmDisk', async (op, args) => {
    try { return { value: (await ops[op](...args)) ?? null }; } catch (err) { return { error: err.name, message: err.message }; }
  });
  await page.addInitScript(() => {
    const call = async (op, ...args) => {
      const r = await window.__ssmDisk(op, args);
      if (r.error) throw Object.assign(new Error(r.message), { name: r.error });
      return r.value;
    };
    const fake = { supported: () => true, folders: () => true, name: (h) => h?.name ?? '' };
    for (const op of ['pickSave', 'pickOpen', 'pickFolder', 'permission', 'ask', 'stat', 'write', 'fileIn', 'dirIn', 'list', 'remove', 'holds']) {
      fake[op] = (...args) => call(op, ...args);
    }
    // (as src/sim/fileAccess.js: the date and size are told as soon as they are known; a write can be taken back until close())
    fake.read = async (h, opts) => { const got = await call('read', h); try { opts?.onMeta?.({ modified: got.modified, size: got.size }); } catch { /* the reading goes on */ } return got; };
    fake.openWrite = async (h) => { const id = await call('streamOpen', h); return { write: (text) => call('streamWrite', id, text), close: () => call('streamClose', id), abort: () => call('streamAbort', id) }; };
    fake.sameFile = async (a, b) => !!a && !!b && a.path === b.path;
    window.__ssmFileAccess = fake;
  });
  return disk;
}

/** Make the page's browser one without the file functions (as Firefox is). Call before the app is opened. */
export async function removeFileFunctions(page) {
  await page.addInitScript(() => {
    for (const name of ['showSaveFilePicker', 'showOpenFilePicker', 'showDirectoryPicker']) {
      try { Object.defineProperty(window, name, { value: undefined, configurable: true }); } catch { /* not there anyway */ }
    }
  });
}
