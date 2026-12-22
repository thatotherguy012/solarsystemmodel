// Map manager for the full edition: loads packed maps on demand, sharpest level last, within a memory budget.
//
// WHY SCRIPT TAGS. A page opened by double-click (file://) cannot fetch() or draw-to-WebGL an image file that sits
// next to it (Chrome treats it as cross-origin). A classic <script src> is allowed. So each map is shipped as a small
// wrapper script, maps/<key>.js:
//     __ssmMap("mars-color-8k", "data:image/jpeg;base64,....");
// The manager adds the tag when the map is wanted, turns the data URL into an ImageBitmap (fetch -> blob ->
// createImageBitmap, about five times faster to upload than an <img>), then removes the tag and drops the string.
//
// MANIFEST (maps/manifest.json, written by `npm run build:full`, inlined into the full edition's HTML):
//   { "version": 1,
//     "maps": { "<body id>": { "<layer>": { "levels": [ { "key": "mars-color-2k", "w": 2048, "h": 1024, "bytes": 512345 }, ... ],
//                                            "illustrative": false, "credit": "...", ...extra } } } }
//   `levels` are sorted smallest first (2K, 4K, 8K; a layer may have fewer). `bytes` is the size of the .js file.
//   Layers used by the app:  color (sRGB), night (sRGB, Earth's city lights), clouds (grey = cloud cover),
//   spec (grey = water mask), height (grey = elevation; extra fields heightMinKm / heightMaxKm),
//   rings (RGBA strip along radius; extra innerKm / outerKm / colorGain), milkyway (body id "sky", sRGB, equatorial
//   frame; extra linearGain), radar (Venus's surface as radar sees it, sRGB).
//   Other fields a layer may carry: note (what in it is not real), coverage (how much was never imaged), meanSrgb
//   (the map's mean colour, used to give the disc its true brightness), heightReferenceRadiusKm.
//   All body maps are equirectangular, longitude 0 at the centre, east to the right, north up.
//
// With no manifest (the light edition) every request returns null and nothing is ever loaded: callers must then draw
// the body's light-edition look. A map that fails to load is treated the same way. Never an error, never a black ball.
import * as THREE from 'three';
import { MAP_MANIFEST, MAPS_BASE } from '../../edition.js';

/** Layers stored in sRGB (colour); the rest are data and stay linear. */
const SRGB_LAYERS = new Set(['color', 'night', 'milkyway', 'radar']);
/** Layers that are strips along a radius, not globes: they must not wrap round. */
const STRIP_LAYERS = new Set(['rings']);
/** A map at least this wide counts against the "three 8K maps in graphics memory" limit (a test manifest may lower it). */
const DEFAULT_BIG_WIDTH = 7000;
/** Which big maps matter most when only a few fit in memory: the picture of the surface first, the sky last. */
const LAYER_PRIORITY = { color: 6, radar: 6, rings: 6, clouds: 4, night: 3, spec: 2, height: 2, milkyway: 1 };
const prio = (e) => LAYER_PRIORITY[e.layer] ?? 3;
/** Frames before a big map that was refused for lack of room is asked for again. */
const DENY_FRAMES = 600;

/**
 * @param {{manifest?:Object|null, base?:string, maxBig?:number, anisotropy?:number, onLoad?:(body:string, layer:string)=>void}} [opts]
 */
export function createMapManager(opts = {}) {
  const manifest = opts.manifest === undefined ? MAP_MANIFEST : opts.manifest;
  const base = opts.base ?? MAPS_BASE;
  const maxBig = opts.maxBig ?? 3;
  const maps = manifest?.maps ?? {};
  const BIG_WIDTH = manifest?.bigWidth ?? DEFAULT_BIG_WIDTH;
  /** key -> { state: 'loading'|'ready'|'failed', texture?, level, body, layer, lastUsed, w, bytes } */
  const entries = new Map();
  /** keys waiting to be loaded, most wanted last */
  const queue = [];
  let loading = 0, frame = 0, bytesLoaded = 0, maxLevel = 2, anisotropy = opts.anisotropy ?? 4;
  const waiters = new Map();

  if (typeof window !== 'undefined') {
    window.__ssmMap = (key, dataUrl) => { const w = waiters.get(key); waiters.delete(key); w?.(dataUrl); };
  }

  const layerOf = (body, layer) => maps[body]?.[layer] ?? null;

  function loadScript(key) {
    return new Promise((resolve, reject) => {
      const tag = document.createElement('script');
      const done = (fn, v) => { waiters.delete(key); tag.remove(); fn(v); };
      waiters.set(key, (dataUrl) => done(resolve, dataUrl));
      tag.onerror = () => done(reject, new Error(`map ${key}: file missing`));
      tag.onload = () => { if (waiters.has(key)) done(reject, new Error(`map ${key}: script did not call __ssmMap`)); };
      tag.src = `${base}${key}.js`;
      document.head.appendChild(tag);
    });
  }

  /** key -> how many times its file has been read (a map read again and again means the cache is fighting itself) */
  const loadCount = new Map();
  async function load(key) {
    const e = entries.get(key);
    loading++;
    loadCount.set(key, (loadCount.get(key) ?? 0) + 1);
    try {
      const dataUrl = await loadScript(key);
      const blob = await (await fetch(dataUrl)).blob();
      // flipY at decode: an ImageBitmap ignores texture.flipY, and v = 0 must be the south edge
      const bmp = await createImageBitmap(blob, { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      const tex = new THREE.Texture(bmp);
      tex.colorSpace = SRGB_LAYERS.has(e.layer) ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tex.wrapS = STRIP_LAYERS.has(e.layer) ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = true;
      tex.anisotropy = anisotropy;
      tex.flipY = false;
      tex.needsUpdate = true;
      tex.onUpdate = () => { bmp.close?.(); tex.onUpdate = null; };
      // "used now": a map that has just arrived must not look like the stalest one, or the next map waiting would
      // push it straight out again and the two would reload each other for ever (they did, on Earth close up)
      Object.assign(e, { state: 'ready', texture: tex, w: bmp.width, h: bmp.height, lastUsed: frame });
      bytesLoaded += e.bytes;
      opts.onLoad?.(e.body, e.layer, e.level);
    } catch (err) {
      e.state = 'failed';
      e.error = String(err?.message ?? err);
    } finally {
      loading--;
      pump();
    }
  }

  const bigCount = () => { let n = 0; for (const e of entries.values()) if (e.state !== 'failed' && e.state !== 'denied' && e.wManifest >= BIG_WIDTH) n++; return n; };

  /**
   * Make room for a big map that is waiting: free the least recently used big map that is not in use this frame;
   * failing that, one that is in use but matters less than the one waiting (Earth alone has four 8K layers and the
   * Milky Way is a fifth, for three places). False when nothing may go: the waiting map is then refused for a while
   * and its world keeps the next size down.
   */
  function evictBig(waiting) {
    let victim = null;
    for (const [key, e] of entries) {
      if (e.state !== 'ready' || e.wManifest < BIG_WIDTH || e.lastUsed >= frame - 1) continue;
      if (!victim || e.lastUsed < victim.e.lastUsed) victim = { key, e };
    }
    if (!victim && waiting) {
      // (one that is in use, or one that is itself still waiting its turn: a lesser map in the queue must not
      // hold a place against the surface picture)
      for (const [key, e] of entries) {
        if ((e.state !== 'ready' && e.state !== 'queued') || e === waiting || e.wManifest < BIG_WIDTH || prio(e) >= prio(waiting)) continue;
        if (!victim || prio(e) < prio(victim.e)) victim = { key, e };
      }
    }
    if (!victim) return false;
    if (victim.e.state === 'queued') { victim.e.state = 'denied'; victim.e.retryAt = frame + DENY_FRAMES; return true; }
    victim.e.texture.dispose();
    entries.delete(victim.key);
    return true;
  }

  /** The next map to read: the one that matters most, smaller sizes first, the most recently asked for among equals. */
  function takeNext() {
    let at = -1;
    for (let i = queue.length - 1; i >= 0; i--) {
      const e = entries.get(queue[i]);
      if (!e || e.state !== 'queued') { queue.splice(i, 1); if (at > i) at--; continue; }
      const b = at >= 0 ? entries.get(queue[at]) : null;
      if (!b || prio(e) > prio(b) || (prio(e) === prio(b) && e.level < b.level)) at = i;
    }
    return at >= 0 ? queue.splice(at, 1)[0] : null;
  }

  function pump() {
    while (loading < 1 && queue.length) {
      const key = takeNext();
      const e = key ? entries.get(key) : null;
      if (!e) break;
      if (e.wManifest >= BIG_WIDTH) {
        let room = true;
        while (room && bigCount() > maxBig) room = evictBig(e);
        if (!room) { e.state = 'denied'; e.retryAt = frame + DENY_FRAMES; continue; }
      }
      e.state = 'loading';
      load(key);
    }
  }

  function request(body, layer, level) {
    const L = layerOf(body, layer);
    const lv = L.levels[level];
    let e = entries.get(lv.key);
    if (!e) {
      e = { state: 'queued', texture: null, body, layer, level, lastUsed: frame, wManifest: lv.w, bytes: lv.bytes ?? 0 };
      entries.set(lv.key, e);
      queue.push(lv.key);
      pump();
    } else if (e.state === 'denied') {
      // refused for lack of room: ask again only after a while, not on every frame
      if (frame >= e.retryAt) { e.state = 'queued'; e.lastUsed = frame; queue.push(lv.key); pump(); }
    } else if (e.state === 'queued') {
      // wanted again: move to the front of the queue
      const i = queue.indexOf(lv.key);
      if (i >= 0 && i !== queue.length - 1) { queue.splice(i, 1); queue.push(lv.key); }
    }
    return e;
  }

  return {
    /** True when the edition has this map at all. */
    has: (body, layer) => !!layerOf(body, layer),
    /** The manifest record of a layer (levels, credit, illustrative, extra fields), or null. */
    info: layerOf,
    /** Bodies that have at least one map. */
    bodies: () => Object.keys(maps),
    /**
     * The best texture available now for a body's layer, at most `level` (0 = smallest); asks for `level` to be
     * loaded if it is not yet. Smaller levels are loaded first so something appears quickly.
     * @returns {THREE.Texture|null} null when the edition has no such map, or nothing has arrived yet
     */
    get(body, layer, level = 0) {
      const L = layerOf(body, layer);
      if (!L || typeof document === 'undefined') return null;
      const want = Math.max(0, Math.min(level, maxLevel, L.levels.length - 1));
      let best = null, haveBelow = false;
      for (let i = want; i >= 0; i--) {
        const e = entries.get(L.levels[i].key);
        if (e?.state === 'ready') { e.lastUsed = frame; if (!best) best = e.texture; haveBelow = true; if (i === want) return best; break; }
      }
      // nothing at the wanted level: fetch the smallest first, then step up one level at a time
      // (a size whose file is missing or damaged is skipped: it must not hold back the larger ones for good)
      void haveBelow;
      for (let i = 0; i <= want; i++) {
        const st = entries.get(L.levels[i].key)?.state;
        if (st !== 'ready' && st !== 'failed') { request(body, layer, i); break; }
      }
      return best;
    },
    /** Call once per rendered frame (least-recently-used bookkeeping; frees maps unused for a while). */
    endFrame() {
      frame++;
      if (frame % 240 !== 0) return;
      for (const [key, e] of entries) {
        // level 0 stays (cheap, and it is what a body shows first when it comes back into view)
        if (e.state === 'ready' && e.level > 0 && e.lastUsed < frame - 1800) { e.texture.dispose(); entries.delete(key); }
      }
    },
    /** Quality cap: 0 = 2K only, 1 = up to 4K, 2 = up to 8K. */
    setMaxLevel(n) { maxLevel = n; },
    setAnisotropy(n) { anisotropy = n; for (const e of entries.values()) if (e.texture) { e.texture.anisotropy = n; e.texture.needsUpdate = true; } },
    /** Numbers for tests and the performance read-out. */
    stats() {
      let ready = 0, big = 0, failed = 0;
      for (const e of entries.values()) { if (e.state === 'ready') { ready++; if (e.wManifest >= BIG_WIDTH) big++; } else if (e.state === 'failed') failed++; }
      let reloads = 0;
      for (const n of loadCount.values()) reloads += Math.max(0, n - 1);
      const readyKeys = [...entries].filter(([, e]) => e.state === 'ready').map(([key]) => key);
      return { bytesLoaded, ready, big, failed, pending: queue.length + loading, hasManifest: !!manifest, reloads, readyKeys };
    },
    /** Free everything (tests). */
    dispose() { for (const e of entries.values()) e.texture?.dispose(); entries.clear(); queue.length = 0; },
  };
}
