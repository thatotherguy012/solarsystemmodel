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

  async function load(key) {
    const e = entries.get(key);
    loading++;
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
      Object.assign(e, { state: 'ready', texture: tex, w: bmp.width, h: bmp.height });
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

  const bigCount = () => { let n = 0; for (const e of entries.values()) if (e.state !== 'failed' && e.wManifest >= BIG_WIDTH) n++; return n; };

  /** Free the least recently used big map that is not in use this frame; false when none can go. */
  function evictBig() {
    let victim = null;
    for (const [key, e] of entries) {
      if (e.state !== 'ready' || e.wManifest < BIG_WIDTH || e.lastUsed >= frame - 1) continue;
      if (!victim || e.lastUsed < victim.e.lastUsed) victim = { key, e };
    }
    if (!victim) return false;
    victim.e.texture.dispose();
    entries.delete(victim.key);
    return true;
  }

  function pump() {
    while (loading < 1 && queue.length) {
      const key = queue.pop();
      const e = entries.get(key);
      if (!e || e.state !== 'queued') continue;
      if (e.wManifest >= BIG_WIDTH && bigCount() > maxBig && !evictBig()) { entries.delete(key); continue; }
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
      let next = 0;
      if (haveBelow) { for (let i = 0; i <= want; i++) { if (entries.get(L.levels[i].key)?.state !== 'ready') { next = i; break; } } }
      const e = request(body, layer, next);
      if (e.state === 'failed' && next < want) request(body, layer, next + 1);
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
      return { bytesLoaded, ready, big, failed, pending: queue.length + loading, hasManifest: !!manifest };
    },
    /** Free everything (tests). */
    dispose() { for (const e of entries.values()) e.texture?.dispose(); entries.clear(); queue.length = 0; },
  };
}
