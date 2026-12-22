// Rendering quality of the Scenic look (brief task 1.10): Low, Medium and High, with an automatic pick.
//
// A level bundles the costs that matter: how sharp a map may get, how many pixels are drawn, and (through
// `name`, which feature modules read) how many samples the atmosphere and surface shaders spend.
// The Chart look is never affected.

/** @typedef {{name:'low'|'medium'|'high', maxLevel:number, pixelRatio:number, anisotropy:number, starLimitMag:number}} Quality */

/** @type {Record<string, Quality>} */
export const QUALITY = {
  // integrated graphics: 2K maps, one drawn pixel per CSS pixel
  low: { name: 'low', maxLevel: 0, pixelRatio: 1, anisotropy: 2, starLimitMag: 5.6 },
  // 4K maps
  medium: { name: 'medium', maxLevel: 1, pixelRatio: 1.5, anisotropy: 4, starLimitMag: 6.2 },
  // 8K maps (at most three in graphics memory), full pixel density up to 2x
  high: { name: 'high', maxLevel: 2, pixelRatio: 2, anisotropy: 8, starLimitMag: 6.6 },
};
const ORDER = ['low', 'medium', 'high'];
/** A frame slower than this counts towards stepping the quality down: 40 ms = 25 frames a second. */
export const SLOW_FRAME_MS = 40;

/**
 * A sensible level for a graphics card, from the name WebGL reports for it.
 * Integrated and software renderers start Low; anything unknown starts Medium; discrete cards start High.
 * The governor below steps down if the frame rate says the guess was too bold.
 * @param {string} rendererName UNMASKED_RENDERER_WEBGL
 * @returns {'low'|'medium'|'high'}
 */
export function pickQuality(rendererName) {
  const r = String(rendererName || '').toLowerCase();
  if (/swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic/.test(r)) return 'low';
  if (/intel/.test(r) && !/arc/.test(r)) return 'low'; // HD / UHD / Iris integrated graphics
  if (/adreno|mali|powervr|videocore/.test(r)) return 'low';
  if (/rtx|gtx|geforce|radeon rx|radeon pro|arc|quadro|apple m[1-9]|apple gpu/.test(r)) return 'high';
  if (/radeon|nvidia|amd/.test(r)) return 'medium';
  return 'medium';
}

/**
 * Watches the frame time while the view is redrawing continuously and steps the level down when it is too slow
 * (below 25 frames a second for two seconds: a steady 30, which is all a 30 Hz screen or a remote desktop shows
 * however fast the card is, must not count as slow). It never steps up by itself: a view that just became cheap
 * (zoomed out) would otherwise flip back and forth. Only used when the user's choice is "auto".
 * @param {'low'|'medium'|'high'} initial
 */
export function createQualityGovernor(initial) {
  let level = initial;
  let slowMs = 0, emaMs = 16;
  return {
    get level() { return level; },
    /** Average frame time, milliseconds (exponential moving average over continuous frames). */
    get frameMs() { return emaMs; },
    reset(to) { level = to; slowMs = 0; },
    /**
     * @param {number} frameMs time since the previous rendered frame
     * @param {boolean} continuous true when the previous animation frame was rendered too (not an idle gap)
     * @returns {boolean} true when the level changed
     */
    sample(frameMs, continuous) {
      if (!continuous || frameMs > 500) { slowMs = 0; return false; }
      emaMs += (frameMs - emaMs) * 0.1;
      if (emaMs > SLOW_FRAME_MS) slowMs += frameMs; else slowMs = Math.max(0, slowMs - frameMs);
      const i = ORDER.indexOf(level);
      if (slowMs > 2000 && i > 0) { level = ORDER[i - 1]; slowMs = 0; emaMs = 20; return true; }
      return false;
    },
  };
}
