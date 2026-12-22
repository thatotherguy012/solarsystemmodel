// What the inspector says about how far a world's position can be trusted on the date shown (`positionNote`: every
// natural body), and about where the position of a named small body comes from (the other two).
//
// The positions follow JPL Horizons from 1900 to 2300 (src/astro/smallbodies.js). For some comets and near-Earth
// objects JPL itself cannot say where they will be in the last part of that span: the record's `sure` holds the years
// between which JPL's own uncertainty stays under half a degree. The reader is told which case applies.
import { jdToCivil } from '../astro/time.js';
import { getBody } from '../sim/ephemeris.js';
import { positionAccuracy, SMALL_BODY_YEARS } from '../sim/accuracy.js';

/** The years the orbits follow JPL. */
export const ORBIT_YEARS = SMALL_BODY_YEARS;

// (measured in 1800 and 2400: main-belt asteroids and dwarf planets usually within 2 degrees; the others can be anywhere)
const wanders = (b) => b.type !== 'asteroid' && b.type !== 'dwarf';

/** One line for the Overview tab, plain text: { text, extra } or null for a body without such an orbit. */
export function orbitModelLine(b) {
  if (b?.ephem.kind !== 'small') return null;
  return { text: `follows NASA JPL, ${ORBIT_YEARS[0]}–${ORBIT_YEARS[1]}`, extra: `at most ${b.fit.worstDeg.toFixed(b.fit.worstDeg < 0.01 ? 3 : 2)}° off, seen from the Sun` };
}

/** A figure rounded up, so that it never promises more than was measured: 0.0099 -> 0.01, 0.163 -> 0.17, 5.2 -> 6, 32.7 -> 33. */
export function roundUp(x) {
  if (!(x > 0)) return 0;
  const e = Math.floor(Math.log10(x)), digits = x >= 10 || x / 10 ** e < 3 ? 2 : 1, p = 10 ** (e - digits + 1);
  // (the small allowance is for sums like 0.30000000000000004)
  return Number((Math.ceil(x / p - 1e-6) * p).toPrecision(3));
}

/** "1,900 km", "9 million km". */
const kmText = (km) => { const n = roundUp(km); return n >= 1e6 ? `${Number((n / 1e6).toPrecision(3)).toLocaleString('en-US')} million km` : `${n.toLocaleString('en-US')} km`; };
const figure = (a) => `${roundUp(a.deg)}° (${kmText(a.km)})`;
const days = (n) => (n < 10 ? n.toFixed(1) : String(Math.round(n)));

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
    const why = a.because === 'return' ? ` JPL's orbit of this comet is fitted to the years ${a.arc[0]} to ${a.arc[1]}, and is ${days(a.missed.days)} days off at its return of ${a.missed.year}.` : a.because === 'jpl' ? ` ${unsure}.` : '';
    return { warn: true, tip, text: `Position: could be about ${figure(a)} out on this date${a.around === 'sun' ? '' : `, seen from ${from}`}.${why}` };
  }
  if (a.jets) return { warn: true, tip, text: `Position: could be days early or late on this date. The app follows NASA JPL's orbit, which is fitted to the years ${a.arc[0]} to ${a.arc[1]}; run back to this comet's return of ${a.jets.year}, it is ${days(a.jets.days)} days off.` };
  return { warn: false, tip, text: `Position: within about ${figure(a)} of NASA JPL on this date${a.around === 'sun' ? '' : `, seen from ${from}`}.` };
}

/** The paragraph of the Orbit tab, plain text, or null. */
export function orbitModelNote(b) {
  if (b?.ephem.kind !== 'small') return null;
  const { sure } = b.ephem.model, worst = b.fit.worstDeg;
  let text = `Model: the orbit NASA JPL has worked out, followed from ${ORBIT_YEARS[0]} to ${ORBIT_YEARS[1]} as the planets slowly change it. Never more than ${worst.toFixed(worst < 0.01 ? 3 : 2)}° from JPL as seen from the Sun.`;
  if (sure === null) text += ' JPL gives no figure for how certain this orbit is.';
  else if (sure[0] || sure[1]) {
    const when = sure[0] && sure[1] ? `between about ${sure[0]} and ${sure[1]}` : sure[1] ? `up to about ${sure[1]}` : `from about ${sure[0]} on`;
    text += b.id === 'bennu' ? ` JPL's orbit ends in September ${sure[1]}.` : ` JPL's own orbit is certain to half a degree ${when}, and less so beyond.`;
  }
  if (b.type === 'comet') text += ' A comet is also pushed by its own jets of gas, differently each time it comes round, so a return long before or after the years in which it was observed can fall days away from the date shown.';
  return text;
}
