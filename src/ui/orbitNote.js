// What the inspector says about where a named small body's position comes from and how far it can be trusted.
//
// The positions follow JPL Horizons from 1900 to 2300 (src/astro/smallbodies.js). For some comets and near-Earth
// objects JPL itself cannot say where they will be in the last part of that span: the record's `sure` holds the years
// between which JPL's own uncertainty stays under half a degree. The reader is told which case applies.
import { jdToCivil } from '../astro/time.js';
import { getBody } from '../sim/ephemeris.js';

/** The years the orbits follow JPL. */
export const ORBIT_YEARS = [1900, 2300];

// (measured in 1800 and 2400: main-belt asteroids and dwarf planets usually within 2 degrees; the others can be anywhere)
const wanders = (b) => b.type !== 'asteroid' && b.type !== 'dwarf';

/** One line for the Overview tab, plain text: { text, extra } or null for a body without such an orbit. */
export function orbitModelLine(b) {
  if (b?.ephem.kind !== 'small') return null;
  return { text: `follows NASA JPL, ${ORBIT_YEARS[0]}–${ORBIT_YEARS[1]}`, extra: `at most ${b.fit.worstDeg.toFixed(b.fit.worstDeg < 0.01 ? 3 : 2)}° off, seen from the Sun` };
}

/**
 * Why the place shown for a body at this date is less than certain, in one plain sentence, or null when it is sound.
 * @param {string} id @param {number} jd
 */
export function orbitDoubt(id, jd) {
  const b = getBody(id);
  if (b?.ephem.kind !== 'small') return null;
  const { sure } = b.ephem.model, y = jdToCivil(jd).year;
  if (sure?.[1] && y >= sure[1]) {
    return b.id === 'bennu'
      ? `JPL's published orbit of Bennu ends in September ${sure[1]}, when it passes close to the Earth. After that the place shown is a guess.`
      : `JPL itself is not certain where ${b.name} will be after about ${sure[1]}. The place shown is JPL's best guess, not a prediction to rely on.`;
  }
  if (sure?.[0] && y < sure[0]) return `JPL itself is not certain where ${b.name} was before about ${sure[0]}. The place shown is JPL's best guess.`;
  if (y < ORBIT_YEARS[0] || y >= ORBIT_YEARS[1]) {
    return wanders(b)
      ? `Outside ${ORBIT_YEARS[0]}–${ORBIT_YEARS[1]} the app keeps ${b.name} on its last known orbit. It may really be somewhere else on it.`
      : `Outside ${ORBIT_YEARS[0]}–${ORBIT_YEARS[1]} the app keeps ${b.name} on its last known orbit. After a century that is usually a degree or two off.`;
  }
  return null;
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
