// How far can a natural body's position be trusted on a given date? Turns the measurements in src/data/accuracy.json
// (scripts/measure-accuracy.mjs: the app against NASA JPL Horizons, 1900 to 2300) into a figure for the date shown.
//
// The measurements are kept as time: how many days early or late on its path a body would have to be. Times the speed
// on the date shown, that is the figure for this date: Nereid's lag is a fifth of a degree far out and 12 degrees when
// it races past Neptune. Nothing here is a guess: where nothing was measured, there is no figure.
import data from '../data/accuracy.json' with { type: 'json' };
import { getBody, getState } from './ephemeris.js';
import { smallBodyPosition, smallBodyEllipse } from '../astro/smallbodies.js';
import { civilToJd } from '../astro/time.js';
import { AU_KM, DEG } from '../astro/constants.js';
import { vsub, vlen, vcross, vdot } from '../astro/vec3.js';

/** The years the small bodies follow JPL. */
export const SMALL_BODY_YEARS = [1900, 2300];
/** The measurements lie days apart, so the true largest error can fall between two of them: a little is added. */
const BETWEEN = 1.01;
/** JPL states one sigma, which one time in three is not enough. "Within" needs a figure that nearly always is. */
const SIGMAS = 3;
/** JPL's doubt above this share of a turn round the Sun: the body can be anywhere on its orbit. */
const LOST = 1 / 8;
/** A comet whose present orbit missed an old return by this much (days) is not promised for as far ahead. */
const MISSED_DAYS = 1;

const angleDeg = (a, b) => Math.atan2(vlen(vcross(a, b)), vdot(a, b)) / DEG;
const at = (list, k) => list[Math.max(0, Math.min(list.length - 1, k))];

/** The largest angles and distances measured for a planet or moon: { years, worstDeg, worstKm } or null. */
export const measuredWorst = (id) => data.worlds[id] ?? null;

/** What JPL itself does not know about a small body's orbit (see scripts/measure-accuracy.mjs), or null: nothing worth a word. */
export const doubtOf = (id) => data.doubt[id] ?? null;

/** Lag (days) between JPL's present orbit of a comet and its orbit for the past return that covers `jd`, or null. */
function returnAt(list, jd) {
  if (!list || jd < list[0][0] || jd >= list.at(-1)[0]) return null;
  let k = 0;
  while (jd >= list[k + 1][0]) k++;
  return { days: list[k][1], year: list[k][2] };
}

/** How far a small body moves in `days`, either way: the error of being that early or late. */
function shift(model, jd, days) {
  const p = smallBodyPosition(model, jd);
  let deg = 0, au = 0;
  for (const t of [jd - days, jd + days]) {
    const q = smallBodyPosition(model, t);
    deg = Math.max(deg, angleDeg(p, q)); au = Math.max(au, vlen(vsub(p, q)));
  }
  return { deg, km: au * AU_KM };
}

/**
 * @param {string} id natural body
 * @param {number} jd
 * @returns {null | {
 *   years: [number, number], checked: boolean,   the years compared with JPL, and whether `jd` is in them
 *   around: string,                              the angle is as seen from this body: 'sun', or a moon's planet
 *   deg?: number, km?: number,                   how far off the body may be on this date (only when checked)
 *   lost?: boolean,                              JPL itself cannot say where on its orbit the body is
 *   because?: 'jpl' | 'return',                  what the figure mostly comes from, when not from this app: JPL's own
 *                                                doubt, or a past return that JPL's present orbit misses
 *   missed?: { year: number, days: number },     that return, and how many days off the orbit is at the Sun
 *   jets?: { year: number, days: number },       a comet too far ahead for a figure to tell all: as far back in time,
 *                                                JPL's orbit missed this return by so many days
 *   unstated?: { returned: boolean },             a comet for which JPL states no uncertainty, on a date after its last
 *                                                observed return; returned: it has passed the Sun again since then
 *   arc?: [number, number],                      a comet: the years of observations behind JPL's present orbit
 * }} null for the Sun and for anything that is not a natural body
 */
export function positionAccuracy(id, jd) {
  const b = getBody(id);
  if (!b || id === 'sun') return null;
  const w = data.worlds[id];
  if (w) {
    const around = b.type === 'moon' ? b.parent : 'sun', checked = jd >= civilToJd(w.years[0], 1, 1) && jd < civilToJd(w.years[1], 1, 1);
    if (!checked) return { years: w.years, checked, around };
    const s = getState(id, jd), c = around === 'sun' ? null : getState(around, jd);
    const r = c ? vsub(s.r, c.r) : s.r, v = c ? vsub(s.v, c.v) : s.v, k = Math.floor((jd - data.from) / data.bin);
    // (never more than the largest error found at any date)
    return { years: w.years, checked, around, deg: Math.min(w.worstDeg, (BETWEEN * at(w.turn, k) * vlen(vcross(r, v))) / vlen(r) ** 2 / DEG), km: Math.min(w.worstKm, BETWEEN * at(w.path, k) * vlen(v) * AU_KM) };
  }
  if (b.ephem.kind !== 'small') return { years: null, checked: false, around: 'sun' };
  const { model } = b.ephem, d = data.doubt[id];
  // (Bennu: JPL's orbit ends on 2135-09-30, days after it passes close to the Earth)
  const ends = id === 'bennu' ? civilToJd(2135, 9, 28) : civilToJd(SMALL_BODY_YEARS[1], 1, 1);
  const out = { years: id === 'bennu' ? [SMALL_BODY_YEARS[0], 2135] : SMALL_BODY_YEARS, checked: jd >= civilToJd(SMALL_BODY_YEARS[0], 1, 1) && jd < ends, around: 'sun' };
  if (!out.checked) return out;
  const r = vlen(smallBodyPosition(model, jd));
  // the app against JPL's orbit: this bound holds at every date and counts too near and too far as well
  out.deg = b.fit.worstDeg; out.km = b.fit.worstDeg * DEG * r * AU_KM;
  if (!d) return out;
  if (d.arc) out.arc = d.arc;
  const stated = d.sigma ? SIGMAS * at(d.sigma, Math.floor((jd - data.from) / data.fineBin)) : 0, past = returnAt(d.returns, jd);
  const lag = Math.max(stated, past?.days ?? 0);
  if (stated > LOST * ((2 * Math.PI) / smallBodyEllipse(model, jd).n)) return { ...out, deg: 180, km: 2 * r * AU_KM, lost: true, because: 'jpl' };
  if (lag > 0) {
    const s = shift(model, jd, lag);
    out.deg += s.deg; out.km += s.km;
    if (s.deg > b.fit.worstDeg) {
      out.because = past && past.days >= stated ? 'return' : 'jpl';
      if (out.because === 'return') out.missed = { year: past.year, days: d.missed[past.year] };
    }
  }
  // JPL states no uncertainty (Halley): said for every date after the last return that was observed
  if (d.sigma === null && d.returns && !past && jd > d.returns.at(-1)[0]) {
    const last = Math.max(...Object.keys(d.missed).map(Number)), period = (2 * Math.PI) / smallBodyEllipse(model, jd).n;
    out.unstated = { returned: jd > civilToJd(last, 7, 1) + 0.95 * period };
  }
  // a comet ahead of its last observed return: how did the same orbit do as many years before its observations began?
  if (d.arc && d.returns && !past && jd > d.returns.at(-1)[0]) {
    const back = civilToJd(d.arc[0], 1, 1) - (jd - civilToJd(d.arc[1], 12, 31)), first = d.returns[0];
    const then = returnAt(d.returns, Math.max(back, first[0]));
    if (then && d.missed[then.year] >= MISSED_DAYS) out.jets = { year: then.year, days: d.missed[then.year] };
  }
  return out;
}
