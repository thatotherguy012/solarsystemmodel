// The inspector's "Position:" line: the function that turns a world and a date into a figure (src/sim/accuracy.js) and
// into words (positionNote in src/ui/orbitNote.js). That the figures are true is checked against JPL Horizons by
// scripts/validate-accuracy.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildCatalog } from '../../src/data/catalog.js';
import { initEphemeris, allBodies, getBody, getState } from '../../src/sim/ephemeris.js';
import { positionAccuracy } from '../../src/sim/accuracy.js';
import { positionNote, roundUp } from '../../src/ui/orbitNote.js';
import { smallBodyEllipse } from '../../src/astro/smallbodies.js';
import { civilToJd } from '../../src/astro/time.js';
import { AU_KM } from '../../src/astro/constants.js';
import { vsub, vlen } from '../../src/astro/vec3.js';

initEphemeris(buildCatalog());
const data = JSON.parse(readFileSync(new URL('../../src/data/accuracy.json', import.meta.url), 'utf8'));
const STORY = civilToJd(2187, 3, 14, 6, 42);
const text = (id, jd) => positionNote(id, jd).text;

test('every natural world has a line, the Sun and unknown things have none', () => {
  let n = 0;
  for (const b of allBodies()) {
    if (b.id === 'sun') continue;
    for (const jd of [civilToJd(1900, 1, 1), civilToJd(2026, 12, 22), STORY, civilToJd(2299, 12, 31), civilToJd(1500, 1, 1), civilToJd(3000, 1, 1)]) {
      const note = positionNote(b.id, jd);
      assert.match(note.text, /^Position: .+\.$/, b.id);
      assert.ok(!/NaN|undefined|null|Infinity/.test(note.text + note.tip), `${b.id}: ${note.text} ${note.tip}`);
    }
    n++;
  }
  assert.equal(n, 110);
  assert.equal(positionNote('sun', STORY), null);
  assert.equal(positionNote('no-such-thing', STORY), null);
});

test('a planet, the Moon, a moon and Ceres in 2187: a figure in degrees and km, no warning', () => {
  for (const [id, re] of [
    ['jupiter', /^Position: within about 0\.\d+° \([\d,]+ km\) of NASA JPL on this date\.$/],
    ['moon', /^Position: within about 0\.0\d+° \(\d+ km\) of NASA JPL on this date, seen from the Earth\.$/],
    ['europa', /^Position: within about 0\.\d+° \([\d,]+ km\) of NASA JPL on this date, seen from Jupiter\.$/],
    ['ceres', /^Position: within about 0\.01° \(75,000 km\) of NASA JPL on this date\.$/],
  ]) {
    assert.match(text(id, STORY), re);
    assert.equal(positionNote(id, STORY).warn, false, id);
  }
  // a moon's own figure is round its planet: the planet's is in the tip
  assert.match(positionNote('europa', STORY).tip, /Jupiter carries its moons with it, and is itself within about 0\.\d+°/);
});

test('the figure belongs to the date: Nereid is well placed far out and badly placed when it passes Neptune', () => {
  const near = { d: Infinity }, far = { d: 0 };
  for (let jd = civilToJd(2150, 1, 1); jd < civilToJd(2151, 1, 5); jd += 0.5) {
    const d = vlen(vsub(getState('nereid', jd).r, getState('neptune', jd).r)) * AU_KM;
    if (d < near.d) Object.assign(near, { d, jd });
    if (d > far.d) Object.assign(far, { d, jd });
  }
  assert.ok(positionAccuracy('nereid', far.jd).deg < 0.5, `far out: ${positionAccuracy('nereid', far.jd).deg}`);
  assert.ok(positionAccuracy('nereid', near.jd).deg > 4, `closest: ${positionAccuracy('nereid', near.jd).deg}`);
  assert.equal(positionNote('nereid', far.jd).warn, false);
  assert.equal(positionNote('nereid', near.jd).warn, true);
  assert.match(text('nereid', near.jd), /^Position: could be about [\d.]+° \([\d,]+ km\) out on this date, seen from Neptune\.$/);
});

test('a comet far from the returns its orbit is fitted to', () => {
  // the return of 1901, at its closest to the Sun: JPL's present orbit is five days off
  const model = getBody('encke').ephem.model, el = smallBodyEllipse(model, civilToJd(1901, 9, 1));
  const M = el.M > Math.PI ? el.M - 2 * Math.PI : el.M, atSun = civilToJd(1901, 9, 1) - M / el.n;
  const then = positionNote('encke', atSun);
  assert.ok(positionAccuracy('encke', atSun).deg > 15);
  assert.equal(then.warn, true);
  assert.match(then.text, /could be about \d+° \([\d.]+ million km\) out on this date\. NASA JPL worked out this orbit from observations of 2018 to 2026\. Followed back in time, it misses the comet's real return in 1901 by 5 days\.$/);
  // today it is good; a century and a half ahead nobody can check it, and the line says so without inventing a figure
  assert.equal(positionNote('encke', civilToJd(2026, 12, 22)).warn, false);
  const ahead = positionNote('encke', STORY);
  assert.equal(ahead.warn, true);
  assert.match(ahead.text, /days early or late on this date.*real return in 1901 by 5 days/);
  assert.ok(!ahead.text.includes('°'));
  // Tempel-Tuttle's two orbits differ only far from the Sun: that is no missed return
  assert.equal(positionNote('tempel-tuttle', STORY).warn, false);
});

test('where JPL itself does not know, it says so', () => {
  const lost = positionNote('apophis', STORY);
  assert.equal(lost.warn, true);
  assert.equal(positionAccuracy('apophis', STORY).lost, true);
  assert.match(lost.text, /could be anywhere on its orbit on this date\. JPL itself is not certain where Apophis will be after about 2106\.$/);
  assert.equal(positionNote('apophis', civilToJd(2050, 1, 1)).warn, false);
  assert.match(text('borrelly', STORY), /could be about [\d.]+° .* JPL itself is not certain where Borrelly will be after about 2118\.$/);
  // Wild 2 has two tables and no single pace: a wrong one once made it "anywhere" at every date
  assert.equal(positionAccuracy('wild-2', civilToJd(2030, 1, 1)).lost, undefined);
});

test('outside the checked years: words, a warning, and no figure', () => {
  for (const [id, jd, years] of [
    ['mars', civilToJd(2300, 1, 1), '1900 to 2300'], ['mars', civilToJd(1899, 12, 31), '1900 to 2300'], ['moon', civilToJd(2400, 1, 1), '1900 to 2300'],
    ['titan', civilToJd(2249, 1, 1), '1900 to 2249'], ['triton', civilToJd(2250, 1, 1), '1900 to 2199'], ['himalia', civilToJd(2199, 1, 1), '1900 to 2198'], ['vesta', civilToJd(2400, 1, 1), '1900 to 2300'],
  ]) {
    const note = positionNote(id, jd);
    assert.equal(note.warn, true, id);
    assert.ok(note.text.startsWith(`Position: not checked against NASA JPL for this date (checked from ${years}).`), note.text);
    assert.ok(!note.text.includes('°') && positionAccuracy(id, jd).deg === undefined, note.text);
  }
  for (const [id, jd] of [['mars', civilToJd(2299, 12, 31)], ['mars', civilToJd(1900, 1, 1)], ['titan', civilToJd(2248, 12, 31)]]) assert.equal(positionNote(id, jd).warn, false, id);
  assert.match(text('bennu', STORY), /^Position: not checked against NASA JPL for this date\. JPL's orbit of Bennu ends in September 2135/);
});

test('figures are rounded up, never down', () => {
  for (const [x, y] of [[0.0099, 0.01], [0.0201, 0.021], [0.163, 0.17], [0.3, 0.3], [0.1 + 0.2, 0.3], [0.635, 0.64], [0.052, 0.06], [4.41, 4.5], [12.01, 13], [32.7, 33], [756443, 760000], [999001, 1000000], [0, 0]]) assert.equal(roundUp(x), y);
  for (let k = 0; k < 400; k++) { const x = 10 ** (k / 40 - 4); assert.ok(roundUp(x) >= x * (1 - 1e-6) && roundUp(x) <= x * 1.34, `${x} -> ${roundUp(x)}`); }
  assert.match(text('neptune', STORY), /million km/);
});

test('the measurements cover what they claim', () => {
  for (const b of allBodies()) {
    if (b.id === 'sun') continue;
    const w = data.worlds[b.id];
    if (b.ephem.kind === 'small') { assert.equal(w, undefined, b.id); assert.ok(b.fit.worstDeg > 0 && b.fit.worstDeg < 0.03, b.id); continue; }
    assert.ok(w, `${b.id} was measured`);
    if (b.fit) { assert.deepEqual(w.years, b.fit.spanYears, b.id); assert.ok(w.worstDeg >= b.fit.maxDeg, `${b.id}: not better than its fit says`); }
    const decades = Math.ceil((w.years[1] - w.years[0]) / 10 - 0.05);
    assert.ok(w.turn.length >= decades && w.turn.length <= 40, `${b.id}: ${w.turn.length} decades`);
    assert.ok(w.turn.every((x) => x > 0) && w.path.every((x) => x > 0), `${b.id}: no empty stretch`);
  }
});
