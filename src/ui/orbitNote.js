// What the inspector says about how far a world's position can be trusted on the date shown (`positionNote`: every
// natural body), and about where the position of a named small body comes from (the other two).
//
// The positions follow JPL Horizons from 1900 to 2300 (src/astro/smallbodies.js). For some comets and near-Earth
// objects JPL itself cannot say where they will be in the last part of that span: the record's `sure` holds the years
// between which JPL's own uncertainty stays under half a degree. The reader is told which case applies.
import { jdToCivil } from '../astro/time.js';
import { getBody } from '../sim/ephemeris.js';
import { positionAccuracy, doubtOf, SMALL_BODY_YEARS } from '../sim/accuracy.js';

/** The years the orbits follow JPL. */
export const ORBIT_YEARS = SMALL_BODY_YEARS;

// (measured in 1800 and 2400: main-belt asteroids and dwarf planets usually within 2 degrees; the others can be anywhere)
const wanders = (b) => b.type !== 'asteroid' && b.type !== 'dwarf';

/** "until about 2106", "from about 1942 to 2185" */
const sureWhen = (sure) => (sure[0] && sure[1] ? `from about ${sure[0]} to ${sure[1]}` : sure[1] ? `until about ${sure[1]}` : `from about ${sure[0]} on`);

/** One line for the Overview tab, plain text: { text, extra } or null for a body without such an orbit. */
export function orbitModelLine(b) {
  if (b?.ephem.kind !== 'small') return null;
  const d = doubtOf(b.id), { sure } = b.ephem.model;
  if (b.id === 'bennu') return { text: `follows NASA JPL, ${ORBIT_YEARS[0]}–${sure[1]}`, extra: "JPL's orbit ends there" };
  const text = `follows NASA JPL, ${ORBIT_YEARS[0]}–${ORBIT_YEARS[1]}`;
  // "at most ... off" only where that is all there is to say: this app's own distance from JPL's orbit means little
  // where JPL is itself unsure of the orbit, and it must not stand below a "Position:" line that says otherwise
  if (!d) return { text, extra: `at most ${roundUp(b.fit.worstDeg)}° off in those years, seen from the Sun` };
  if (d.arc) return { text, extra: `the orbit JPL worked out from observations of ${d.arc[0]} to ${d.arc[1]}; how far to trust it is in the line “Position:”` };
  if (sure && (sure[0] || sure[1])) return { text, extra: `JPL itself is sure of it only ${sureWhen(sure)}` };
  return { text, extra: 'how far to trust it is in the line “Position:”' };
}

/** A figure rounded up, so that it never promises more than was measured: 0.0099 -> 0.01, 0.163 -> 0.17, 0.052 -> 0.06, 32.7 -> 33.
 * Every figure about accuracy that the app shows goes through here, so that no two places disagree. */
export function roundUp(x) {
  if (!(x > 0)) return 0;
  const e = Math.floor(Math.log10(x)), digits = x >= 0.1 || x / 10 ** e < 3 ? 2 : 1, p = 10 ** (e - digits + 1);
  // (the small allowance is for sums like 0.30000000000000004)
  return Number((Math.ceil(x / p - 1e-6) * p).toPrecision(3));
}

/** "1,900 km", "9 million km". */
const kmText = (km) => { const n = roundUp(km); return n >= 1e6 ? `${Number((n / 1e6).toPrecision(3)).toLocaleString('en-US')} million km` : `${n.toLocaleString('en-US')} km`; };
const figure = (a) => `${roundUp(a.deg)}° (${kmText(a.km)})`;
/** "5 days", "a day", "15 hours" */
const daysText = (n) => (n < 0.75 ? (Math.round(n * 24) <= 1 ? 'an hour' : `${Math.round(n * 24)} hours`) : Math.round(n) === 1 ? 'a day' : `${Math.round(n)} days`);

/** Worse than this (degrees), the note becomes a warning. */
export const WARN_DEG = 1;

/**
 * How far a natural body's position can be trusted on a date, in plain words, from what was measured
 * (src/sim/accuracy.js). Null for the Sun and for the writer's own objects.
 * @param {string} id @param {number} jd
 * @returns {null | { text: string, warn: boolean, tip: string }}
 */
export function positionNote(id, jd) {
  const a = positionAccuracy(id, jd), b = getBody(id);
  if (!a) return null;
  const name = b.name, year = jdToCivil(jd).year, sure = b.ephem.model?.sure;
  const from = a.around === 'sun' ? 'the Sun' : getBody(a.around).name === 'Earth' ? 'the Earth' : getBody(a.around).name;
  if (!a.checked) {
    if (id === 'bennu' && year >= a.years[1]) return { warn: true, tip: '', text: `Position: not checked against NASA JPL for this date. JPL's orbit of Bennu ends in September ${a.years[1]}, when it passes close to the Earth; after that the place shown is a guess.` };
    let text = `Position: not checked against NASA JPL for this date${a.years ? ` (checked from ${a.years[0]} to ${a.years[1]})` : ''}.`;
    if (b.ephem.kind === 'small') text += wanders(b) ? ` The app keeps ${name} on its last known orbit; it may really be anywhere on it.` : ` The app keeps ${name} on its last known orbit. After a century that is usually a degree or two off.`;
    return { warn: true, tip: '', text };
  }
  let tip = `The angle is as seen from ${from}. Measured against JPL Horizons, from ${a.years[0]} to ${a.years[1]}; the figure is the one for the date shown.`;
  if (a.around !== 'sun' && a.around !== 'earth') {
    const p = positionAccuracy(a.around, jd);
    if (p?.checked) tip += ` ${from} carries its moons with it, and is itself within about ${figure(p)} of JPL's place, seen from the Sun.`;
  }
  const unsure = sure?.[1] && year >= sure[1] ? `JPL itself is not certain where ${name} will be after about ${sure[1]}` : sure?.[0] && year < sure[0] ? `JPL itself is not certain where ${name} was before about ${sure[0]}` : `JPL itself is not certain of the place of ${name} then`;
  if (a.lost) return { warn: true, tip, text: `Position: could be anywhere on its orbit on this date. ${unsure}.` };
  if (a.deg > WARN_DEG) {
    const why = a.because === 'return' ? ` NASA JPL worked out this orbit from observations of ${a.arc[0]} to ${a.arc[1]}. Followed back in time, it misses the comet's real return in ${a.missed.year} by ${daysText(a.missed.days)}.` : a.because === 'jpl' ? ` ${unsure}.` : '';
    return { warn: true, tip, text: `Position: could be about ${figure(a)} out on this date${a.around === 'sun' ? '' : `, seen from ${from}`}.${why}` };
  }
  if (a.jets) return { warn: true, tip, text: `Position: this comet could be days early or late on this date. Its own jets of gas push it a little at every return, and nobody can foresee by how much. Followed back in time instead, NASA JPL's orbit misses the comet's real return in ${a.jets.year} by ${daysText(a.jets.days)}.` };
  if (a.unstated) {
    // JPL says nothing of how certain this orbit is. Up to the next return that is worth a word; after it, a warning.
    return a.unstated.returned
      ? { warn: true, tip, text: `Position: follows NASA JPL's orbit to within about ${figure(a)}, but JPL gives no figure for how certain that orbit is, and the observations behind it end in ${a.arc[1]}. By this date the comet's own jets of gas can have made it early or late.` }
      : { warn: false, tip, text: `Position: within about ${figure(a)} of NASA JPL's orbit on this date. JPL gives no figure for how certain that orbit is.` };
  }
  return { warn: false, tip, text: `Position: within about ${figure(a)} of NASA JPL on this date${a.around === 'sun' ? '' : `, seen from ${from}`}.` };
}

/** The paragraph of the Orbit tab, plain text, or null. */
export function orbitModelNote(b) {
  if (b?.ephem.kind !== 'small') return null;
  const { sure } = b.ephem.model, d = doubtOf(b.id), limited = sure && (sure[0] || sure[1]);
  let text = `Model: the orbit NASA JPL has worked out, followed from ${ORBIT_YEARS[0]} to ${b.id === 'bennu' ? sure[1] : ORBIT_YEARS[1]} as the planets slowly change it.`;
  if (b.id === 'bennu') return `${text} JPL's orbit ends in September ${sure[1]}, when Bennu passes close to the Earth; after that the place shown is a guess.`;
  if (!d) return `${text} In those years it is never more than ${roundUp(b.fit.worstDeg)}° from JPL, as seen from the Sun. Before and after them the app keeps it on its last known orbit, which nothing checks.`;
  if (d.arc) {
    text += ` JPL worked it out from observations of ${d.arc[0]} to ${d.arc[1]}.`;
    if (sure === null) text += ' It gives no figure for how certain it is.';
    else if (limited) text += ` It gives it as certain to half a degree ${sureWhen(sure)}, but that leaves out what the comet does itself.`;
    text += ' A comet is pushed by its own jets of gas, a little differently each time it comes round.';
    // what that does to THIS comet, measured on its past returns: the same facts the "Position:" line goes by
    const [year, off] = Object.entries(d.missed ?? {}).reduce((w, m) => (m[1] > w[1] ? m : w), [null, 0]), years = Object.keys(d.missed ?? {});
    if (off >= 1) text += ` Followed back in time, this orbit misses the real return of ${year} by ${daysText(off)}, so a return as far ahead can fall days away from the date shown.`;
    else if (years.length) text += ` Followed back in time, this orbit meets the real ${years.length === 1 ? `return of ${years[0]}` : `returns from ${years[0]} on`}${off < 0.02 ? '' : ` to within ${daysText(off)}`}.`;
  } else if (limited) text += ` JPL itself is certain of it to half a degree only ${sureWhen(sure)}.`;
  return `${text} How far to trust it on the date shown is in the line “Position:”.`;
}
