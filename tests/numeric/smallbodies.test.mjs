// The long-term orbits of the named asteroids, dwarf planets, centaurs, near-Earth objects and comets
// (src/astro/smallbodies.js). How close they are to JPL Horizons is checked by scripts/validate-small-bodies.mjs;
// here: the arithmetic of the table, that nothing jumps, and that the app uses it everywhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { unpackKnots, unpackValues, splineCurvatures, betweenStates, elementsAt, smallBodyPosition, smallBodyState, smallBodyEllipse, insideTable } from '../../src/astro/smallbodies.js';
import { elementsToState, stateToElements } from '../../src/astro/kepler.js';
import { AU_KM, DEG, GM_SUN, J2000_JD } from '../../src/astro/constants.js';
import { TDB_MINUS_UTC_DAYS } from '../../src/astro/rotation.js';
import { civilToJd } from '../../src/astro/time.js';
import { buildCatalog } from '../../src/data/catalog.js';
import { initEphemeris, allBodies, getBody, getState, getOrbitPath } from '../../src/sim/ephemeris.js';
import { namedTwins } from '../../src/scene/belt.js';
import { orbitDoubt, orbitModelLine, orbitModelNote } from '../../src/ui/orbitNote.js';

const read = (p) => JSON.parse(readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8'));
const orbits = read('src/data/small-orbits.json').bodies, ref = read('tests/fixtures/small-bodies-horizons.json');
const sbdb = read('src/data/smallbodies.json').bodies;
initEphemeris(buildCatalog());

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const len = (a) => Math.hypot(...a);
const tablesOf = (m) => m.parts ?? [m];
const startJd = (m) => m.first + J2000_JD - TDB_MINUS_UTC_DAYS;
const endT = (m) => unpackKnots(m.knots, m.first, m.longest).at(-1);

test('the packed form unpacks: dates from interval lengths, values from bytes', () => {
  assert.deepEqual([...unpackKnots('01a', 100, 1024)], [100, 1124, 1636, 1637]); // 1024, 1024/2, 1024/2^10 days
  // two knots of six numbers, two bytes each, low byte first; 0 is the lowest value and 65535 the highest
  const raw = [0, 65535, 0, 65535, 0, 65535, 65535, 0, 65535, 0, 65535, 0];
  const text = btoa(raw.map((x) => String.fromCharCode(x & 255, x >> 8)).join(''));
  const lo = [1, 2, 3, 4, 5, 6], hi = [11, 12, 13, 14, 15, 16];
  assert.deepEqual([...unpackValues(text, 2, lo, hi)], [1, 12, 3, 14, 5, 16, 11, 2, 13, 4, 15, 6]);
});

test('the spline goes through its values and is exact for a straight line', () => {
  const t = Float64Array.from([0, 1, 3, 4, 10]), y = new Float64Array(30);
  for (let k = 0; k < 5; k++) for (let c = 0; c < 6; c++) y[k * 6 + c] = c < 3 ? 2 * t[k] + c : Math.sin(t[k] / 3 + c);
  const m = splineCurvatures(t, y);
  for (let k = 0; k < 5; k++) for (let c = 0; c < 3; c++) assert.ok(Math.abs(m[k * 6 + c]) < 1e-12, 'a line does not curve');
  for (const c of [3, 4, 5]) { assert.equal(m[c], 0); assert.equal(m[24 + c], 0); assert.ok(Math.abs(m[12 + c]) > 1e-4); }
});

test('every named small body has an orbit that covers 1900 to 2300 (Bennu: to September 2135)', () => {
  assert.equal(sbdb.length, 73);
  for (const b of sbdb) {
    const m = orbits[b.id];
    assert.ok(m, `${b.id} has an orbit`);
    assert.equal(getBody(b.id).ephem.kind, 'small', b.id);
    assert.ok(insideTable(m, civilToJd(1900, b.id === 'bennu' ? 4 : 1, 3)), `${b.id} in 1900`);
    assert.equal(insideTable(m, civilToJd(2299, 12, 31)), b.id !== 'bennu', `${b.id} in 2299`);
  }
  assert.ok(insideTable(orbits.bennu, civilToJd(2135, 9, 1)));
});

test('Ceres and Vesta stand where JPL has them on 2187-03-14 06:42', () => {
  const k = ref.jdTdb.findIndex((jd) => Math.abs(jd - civilToJd(2187, 3, 14, 6, 42)) < 1e-6);
  assert.ok(k >= 0);
  for (const id of ['ceres', 'vesta']) {
    const r = getState(id, ref.jdTdb[k] - TDB_MINUS_UTC_DAYS).r.map((x) => x * AU_KM), p = ref.bodies[id].r[k];
    assert.ok(dist(r, p) / len(p) / DEG < 0.02, `${id}: ${dist(r, p).toFixed(0)} km`);
    assert.ok(dist(r, p) < 100000);
  }
});

test('nothing jumps: over every joint of every table the body moves on at its own speed', () => {
  let joints = 0;
  const [from, to] = [civilToJd(1900, 1, 1), civilToJd(2300, 1, 1)];
  for (const [id, m] of Object.entries(orbits)) {
    for (const table of tablesOf(m)) {
      const t = unpackKnots(table.knots, table.first, table.longest);
      const step = Math.max(1, Math.floor(t.length / 40)); // about forty joints per body, the two ends always
      for (let k = 0; k < t.length; k = k === t.length - 1 ? t.length : Math.min(t.length - 1, k + step)) {
        const jd = t[k] + J2000_JD - TDB_MINUS_UTC_DAYS, d = 0.001;
        const a = smallBodyPosition(m, jd - d), b = smallBodyPosition(m, jd), c = smallBodyPosition(m, jd + d);
        const s1 = dist(a, b) / d, s2 = dist(b, c) / d;
        assert.ok(a.every(Number.isFinite) && c.every(Number.isFinite), id);
        // (at the very first and last date the changing ellipse gives way to a fixed one. They lie outside 1900 to
        // 2300, except for Bennu, whose table ends in 2135 three days after a close pass of the Earth)
        const end = id === 'bennu' && k === t.length - 1 ? 0.08 : 0.05, allowed = k > 0 && k < t.length - 1 ? 0.02 : end;
        assert.ok(id === 'bennu' || (k > 0 && k < t.length - 1) || jd < from || jd > to || m.parts, `${id}: an end inside 1900 to 2300`);
        assert.ok(Math.abs(s1 - s2) < allowed * s1, `${id} at joint ${k}: ${s1} then ${s2} AU/day`);
        joints++;
      }
    }
  }
  assert.ok(joints > 2500, `${joints} joints looked at`);
});

test('a curve between two states has the place and speed of both, and is exact for a cubic', () => {
  const f = (t) => [t ** 3, 2 - t * t, 5 * t], g = (t) => [3 * t * t, -2 * t, 5];
  const A = { t: 1, r: f(1), v: g(1) }, B = { t: 4, r: f(4), v: g(4) };
  for (const t of [1, 1.7, 3, 4]) betweenStates(A, B, t).forEach((x, i) => assert.ok(Math.abs(x - f(t)[i]) < 1e-12));
});

test('Wild 2 passes Jupiter in September 1974 without a jump', () => {
  const m = orbits['wild-2'];
  assert.equal(m.parts.length, 2);
  const t0 = endT(m.parts[0]), t1 = m.parts[1].first;
  assert.ok(t1 - t0 > 1 && t1 - t0 < 30, `the gap is ${t1 - t0} days`);
  assert.ok(m.through.length >= 4);
  for (const t of [t0, ...m.through.map((row) => row[0]), t1]) {
    const jd = t + J2000_JD - TDB_MINUS_UTC_DAYS, d = 0.01;
    const v1 = dist(smallBodyPosition(m, jd), smallBodyPosition(m, jd - d)) / d, v2 = dist(smallBodyPosition(m, jd + d), smallBodyPosition(m, jd)) / d;
    assert.ok(Math.abs(v1 - v2) < 0.03 * v1, `${v1} and ${v2} AU/day`);
  }
  const mid = (t0 + t1) / 2 + J2000_JD - TDB_MINUS_UTC_DAYS, el = smallBodyEllipse(m, mid);
  assert.ok(Number.isFinite(el.a) && Number.isFinite(el.e));
});

test('speed and position agree, and the ellipse shown passes through the body', () => {
  for (const id of ['ceres', 'pluto', 'halley', 'apophis', 'hektor', 'sedna', 'encke']) {
    for (const y of [1905, 1986, 2061, 2187, 2290]) {
      const jd = civilToJd(y, 3, 14), m = orbits[id], s = smallBodyState(m, jd);
      const el = smallBodyEllipse(m, jd), onLine = elementsToState(el, GM_SUN, jd);
      assert.ok(dist(onLine.r, s.r) < 1e-8 * len(s.r), `${id} ${y}: the ellipse misses the body by ${dist(onLine.r, s.r) * AU_KM} km`);
      // the ellipse is the one the body would keep if the planets let go of it now: its speed is the body's speed
      assert.ok(dist(onLine.v, s.v) < 0.01 * len(s.v), `${id} ${y}: speeds differ`);
      const back = stateToElements(onLine.r, onLine.v, GM_SUN, jd);
      assert.ok(Math.abs(back.e - el.e) < 1e-6 && Math.abs(back.i - el.i) < 1e-6, id);
    }
  }
});

test('outside 1900 to 2300 a body goes on along its last ellipse, smoothly and for as long as you like', () => {
  for (const id of ['ceres', 'vesta', 'halley', 'bennu', 'pluto']) {
    const m = orbits[id], edge = elementsAt(m, endT(m)), later = elementsAt(m, endT(m) + 200000);
    for (let c = 0; c < 5; c++) assert.ok(Math.abs(edge[c] - later[c]) < 1e-12, `${id}: the shape of the orbit stays`);
    assert.ok(later[5] > edge[5], 'and the body moves on');
    for (const y of [-2900, 1500, 2990]) assert.ok(getState(id, civilToJd(y, 1, 1)).r.every(Number.isFinite), `${id} in ${y}`);
  }
  // a main-belt asteroid keeps its average pace out there
  assert.deepEqual(orbits.vesta.rates, [orbits.vesta.n, orbits.vesta.n]);
  assert.ok(startJd(orbits.vesta) < civilToJd(1900, 1, 1));
});

test('Halley comes back when it should', () => {
  // perihelion as observed on 1910-04-20.18 and 1986-02-09.46; 2061-07-28 is the published date of the next one
  const nearest = (from, to) => { let best = [Infinity, 0]; for (let jd = from; jd <= to; jd += 0.05) { const d = len(smallBodyPosition(orbits.halley, jd)); if (d < best[0]) best = [d, jd]; } return best; };
  for (const [y, mo, d, tol] of [[1910, 4, 20.18, 0.3], [1986, 2, 9.46, 0.6], [2061, 7, 28.7, 1]]) {
    const jd = civilToJd(y, mo, 1) + d - 1, [q, at] = nearest(jd - 20, jd + 20);
    assert.ok(Math.abs(at - jd) < tol, `${y}: ${(at - jd).toFixed(2)} days off`);
    assert.ok(q > 0.57 && q < 0.60, `${q} AU`);
  }
});

test('Pluto\'s moons still go round Pluto, and the drawn orbit of a small body passes through it', () => {
  const jd = civilToJd(2187, 3, 14), pluto = getState('pluto', jd).r;
  assert.ok(Math.abs(dist(getState('charon', jd).r, pluto) * AU_KM - 19596) < 100);
  for (const id of ['vesta', 'halley', 'pluto']) {
    const path = getOrbitPath(id, jd, 256), r = getState(id, jd).r;
    assert.equal(path.center, 'sun');
    assert.ok(Math.min(...path.points.map((p) => dist(p, r))) < 1e-6 * len(r), id);
  }
});

test('the named asteroids in the belt cloud are recognised, each once, so that none shows in two places', () => {
  const names = read('src/data/belt.json').names, twins = namedTwins(names), ids = twins.map(([, id]) => id);
  assert.equal(new Set(ids).size, ids.length, 'no body twice');
  for (const id of ['ceres', 'vesta', 'pallas', 'hygiea', 'europa-52', 'hektor']) assert.ok(ids.includes(id), id);
  assert.ok(!ids.includes('europa') && !ids.includes('halley'));
  const missing = allBodies().filter((b) => ['asteroid', 'trojan'].includes(b.type) && b.H < 13 && !ids.includes(b.id)).map((b) => b.id);
  assert.deepEqual(missing, []);
});

test('the inspector says plainly where a position is not certain', () => {
  const at = (y) => civilToJd(y, 3, 14);
  for (const b of allBodies()) {
    if (b.ephem.kind !== 'small') { assert.equal(orbitModelLine(b), null); assert.equal(orbitModelNote(b), null); assert.equal(orbitDoubt(b.id, at(2187)), null); continue; }
    assert.match(orbitModelLine(b).text, /NASA JPL, 1900–2300/);
    assert.match(orbitModelNote(b), /Never more than 0\.\d+° from JPL/);
    assert.equal(orbitDoubt(b.id, at(2026)), null, `${b.id} is certain today`);
    assert.match(orbitDoubt(b.id, at(2400)), /last known orbit|not certain|a guess/, b.id);
  }
  assert.equal(orbitDoubt('vesta', at(2187)), null);
  assert.equal(orbitDoubt('ceres', at(2187)), null);
  assert.match(orbitDoubt('apophis', at(2187)), /JPL itself is not certain where Apophis will be after about 2106/);
  assert.match(orbitDoubt('bennu', at(2187)), /ends in September 2135/);
  assert.match(orbitDoubt('wild-2', at(1910)), /before about 1932/);
  assert.match(orbitModelNote(getBody('wild-2')), /between about 1932 and 2080/);
  assert.match(orbitModelNote(getBody('halley')), /no figure for how certain/);
});
