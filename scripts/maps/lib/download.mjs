// Resumable, polite downloads for the map pipeline (brief task 1.2).
//
//   - A file that is already complete is skipped (its size matches the size the server reports, or the size
//     recorded when it was first fetched).
//   - A broken download resumes from where it stopped (HTTP Range) instead of starting again.
//   - The body is streamed straight to disk: nothing large is held in memory.
//   - One connection per host at a time, a pause between requests to the same host, and an honest User-Agent
//     that carries no personal details.
//   - Beside every file a small "<file>.source.json" records the address, size and the date it was retrieved;
//     docs/MAP-CREDITS.md quotes that date.
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync, unlinkSync } from 'node:fs';
import { dirname } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const UA = 'solar-system-model-map-pipeline/1.0 (Node.js; offline map preparation)';
const HOST_GAP_MS = 1500;
const lastHit = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function politeFetch(url, init = {}) {
  const host = new URL(url).host;
  const wait = (lastHit.get(host) ?? 0) + HOST_GAP_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastHit.set(host, Date.now());
  const res = await fetch(url, { redirect: 'follow', ...init, headers: { 'user-agent': UA, accept: '*/*', ...(init.headers ?? {}) } });
  lastHit.set(host, Date.now());
  return res;
}

const sidecar = (file) => `${file}.source.json`;
export function readSidecar(file) {
  try { return JSON.parse(readFileSync(sidecar(file), 'utf8')); } catch { return null; }
}

/**
 * Download one file.
 * @param {{url:string, bytes?:number}} src  `bytes` (optional) is the size we expect; a mismatch is reported, not fatal
 * @param {string} dest absolute path of the finished file
 * @param {{log?:(s:string)=>void, attempts?:number}} [opts]
 * @returns {Promise<{file:string, bytes:number, skipped:boolean, retrieved:string}>}
 */
export async function downloadFile(src, dest, opts = {}) {
  const log = opts.log ?? (() => {});
  const attempts = opts.attempts ?? 3;
  mkdirSync(dirname(dest), { recursive: true });
  const known = readSidecar(dest);
  if (existsSync(dest) && known && statSync(dest).size === known.bytes && known.url === src.url) {
    return { file: dest, bytes: known.bytes, skipped: true, retrieved: known.retrieved };
  }
  const part = `${dest}.part`;
  let lastErr = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      let have = existsSync(part) ? statSync(part).size : 0;
      const res = await politeFetch(src.url, have > 0 ? { headers: { range: `bytes=${have}-` } } : {});
      if (res.status === 416 && have > 0) { unlinkSync(part); throw new Error('range not satisfiable: starting again'); }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const type = res.headers.get('content-type') ?? '';
      if (/text\/html/i.test(type) && !/\.html?$/i.test(dest)) { await res.body?.cancel(); throw new Error(`the server answered with a web page (${type}), not the file`); }
      let total = null;
      if (res.status === 206) {
        const m = /\/(\d+)\s*$/.exec(res.headers.get('content-range') ?? '');
        total = m ? Number(m[1]) : null;
      } else {
        have = 0; // the server ignored the range: start again
        const len = res.headers.get('content-length');
        total = len && !res.headers.get('content-encoding') ? Number(len) : null;
      }
      const t0 = Date.now();
      let got = 0, lastLog = Date.now();
      const body = Readable.fromWeb(res.body);
      body.on('data', (c) => {
        got += c.length;
        if (Date.now() - lastLog > 15000) {
          lastLog = Date.now();
          const mb = (have + got) / 1e6, rate = got / 1e6 / ((Date.now() - t0) / 1000);
          log(`    ... ${mb.toFixed(0)}${total ? ` / ${(total / 1e6).toFixed(0)}` : ''} MB  (${rate.toFixed(1)} MB/s)`);
        }
      });
      await pipeline(body, createWriteStream(part, { flags: have > 0 ? 'a' : 'w' }));
      const size = statSync(part).size;
      if (total != null && size !== total) throw new Error(`incomplete: ${size} of ${total} bytes`);
      renameSync(part, dest);
      const retrieved = new Date().toISOString();
      const note = src.bytes && src.bytes !== size ? ` (expected ${src.bytes}: the publisher's file has changed size)` : '';
      writeFileSync(sidecar(dest), JSON.stringify({ url: src.url, finalUrl: res.url, bytes: size, retrieved, contentType: type }, null, 1) + '\n');
      log(`    done: ${(size / 1e6).toFixed(1)} MB${note}`);
      return { file: dest, bytes: size, skipped: false, retrieved };
    } catch (err) {
      lastErr = err;
      log(`    attempt ${attempt} of ${attempts} failed: ${err?.cause?.code ?? ''} ${err?.message ?? err}`);
      // a server that cannot resume (some refuse Range requests outright) gets a fresh start on the last attempt
      if (attempt === attempts - 1 && existsSync(part)) { unlinkSync(part); log('    starting this file again from the beginning'); }
      if (attempt < attempts) await sleep(4000 * attempt);
    }
  }
  throw new Error(`could not download ${src.url}: ${lastErr?.message ?? lastErr}`);
}

/**
 * Download many files: hosts in parallel, one file at a time per host.
 * @param {Array<{id:string, url:string, file:string, bytes?:number}>} list `file` is an absolute path
 * @returns {Promise<Map<string, {ok:boolean, file?:string, bytes?:number, retrieved?:string, skipped?:boolean, error?:string}>>}
 */
export async function downloadAll(list, opts = {}) {
  const log = opts.log ?? console.log;
  const byHost = new Map();
  for (const s of list) {
    const host = new URL(s.url).host;
    if (!byHost.has(host)) byHost.set(host, []);
    byHost.get(host).push(s);
  }
  const results = new Map();
  await Promise.all([...byHost.entries()].map(async ([host, items]) => {
    for (const s of items) {
      try {
        const known = readSidecar(s.file);
        const complete = existsSync(s.file) && known && statSync(s.file).size === known.bytes && known.url === s.url;
        if (!complete) log(`  fetching ${s.id}  <- ${host}`);
        const r = await downloadFile(s, s.file, { log: (m) => log(`  [${s.id}] ${m.trim()}`), attempts: opts.attempts });
        results.set(s.id, { ok: true, ...r });
      } catch (err) {
        log(`  [${s.id}] FAILED: ${err.message}`);
        results.set(s.id, { ok: false, error: String(err.message ?? err) });
      }
    }
  }));
  return results;
}
