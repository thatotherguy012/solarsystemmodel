// Fixes to "what is in the sky from this place" (src/sim/skyview.js) found by a hostile review and checked against
// JPL Horizons:
//   1. the next sunrise and sunset are found through a polar night or a midnight Sun, up to an orbit ahead
//   2. by day on a world with air, planets are not described as points of light: `lostInDaylight`
//   3. the Moon and other airless worlds fade with phase as the Moon does, not as a smooth ball
//   4. the copied description and the panel's line use the same words when the Sun is on the horizon
//   node --test tests/numeric/skyview-fixes.test.mjs
//
// Runs offline. The JPL Horizons figures are quoted where they are used (they were fetched by the reviewer; nothing
// is fetched here).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCatalog } from '../../src/data/catalog.js';
import { initEphemeris, getState, getBody } from '../../src/sim/ephemeris.js';
import { createContext } from '../../src/sim/custom.js';
import { civilToJd, formatJd } from '../../src/astro/time.js';
import { AU_KM } from '../../src/astro/constants.js';
import { vdot, vlen } from '../../src/astro/vec3.js';
import { SUN_RADIUS_AU } from '../../src/scene/scenic/exposure.js';
import { sphereMagnitude, roughPhaseDimming, SUN_MAG_1AU } from '../../src/scene/scenic/lighting.js';
import { surfaceOf } from '../../src/data/surfaces.js';
import { observerState, radiiOf } from '../../src/sim/observer.js';
import { skyFrom, describeSky, nextEvent, sunOnHorizon, skyKindFromGround } from '../../src/sim/skyview.js';

initEphemeris(buildCatalog());

const DEG = Math.PI / 180;
const MINUTE = 1 / 1440, SECOND = 1 / 86400;
const D22 = civilToJd(2026, 12, 22);
const EMPTY = createContext([]);
const FRESH = { fresh: true };
const near = (x, target, tol, what) => assert.ok(Math.abs(x - target) <= tol, `${what}: ${x} is not within ${tol} of ${target}`);
const surface = (body, lat, lon, altM = 0) => ({ kind: 'surface', body, lat, lon, altM });
const entry = (sky, id) => sky.entries.find((e) => e.id === id);
const skyAt = (spec, jd, ctx = EMPTY, opts) => {
  const obs = observerState(spec, jd, ctx);
  assert.ok(obs.ok, obs.label);
  return { obs, sky: skyFrom(obs, jd, ctx, opts) };
};
const words = (spec, jd) => { const { obs, sky } = skyAt(spec, jd); return describeSky(obs, sky, jd); };
/** An observer at the centre of a world, where JPL Horizons stands for its body-centred tables. */
const centreOf = (id, jd) => ({
  ok: true, kind: 'space', label: `centre of ${id}`, id: null, pos: getState(id, jd).r.slice(), vel: getState(id, jd).v.slice(),
  host: null, hostDistKm: null, hostRadiusKm: null, altKm: null, dipDeg: 90,
  axes: { east: [0, 1, 0], north: [1, 0, 0], up: [0, 0, 1] }, bearing: 'heading', azimuthRef: 'travel', thrust: null, illustrative: false,
});

/** The Sun's upper edge above the true horizon at a place, degrees: worked out here from the observer alone. */
function sunEdge(spec, jd) {
  const obs = observerState(spec, jd, EMPTY, { uncached: true });
  const d = vlen(obs.pos);
  return Math.asin(-vdot(obs.pos, obs.axes.up) / d) / DEG + Math.asin(SUN_RADIUS_AU / d) / DEG + obs.dipDeg;
}
/**
 * The plain way to find the next sunrise (dir +1) or sunset (dir -1): look at the Sun every `stepDays` from `from`
 * and bisect the first change. Slow, and blind to a Sun that is up for less than one step, but it owes nothing to
 * the search under test.
 */
function plainSearch(spec, from, dir, stepDays, spanDays) {
  const g = (t) => dir * sunEdge(spec, t);
  let a = from, ga = g(a);
  for (let b = from + stepDays; b - from <= spanDays; b += stepDays) {
    const gb = g(b);
    if (ga <= 0 && gb > 0) {
      let lo = a, hi = b;
      while (hi - lo > 0.25 * SECOND) { const mid = 0.5 * (lo + hi); if (g(mid) > 0) hi = mid; else lo = mid; }
      return hi;
    }
    a = b; ga = gb;
  }
  return null;
}
/** Time one fresh search, milliseconds, and return what it found. */
function timed(spec, jd, kind) {
  const t0 = performance.now();
  const event = nextEvent(spec, jd, EMPTY, kind, FRESH);
  return { event, ms: performance.now() - t0 };
}

// ---- 1. the polar night and the midnight Sun ------------------------------------------------------------------------------

test('fix 1: the first sunrise after Tromso\'s polar night is found from four weeks away, within 30 minutes of JPL Horizons', () => {
  // JPL Horizons: sunrise at 69.65 N, 18.96 E on 2027-01-18 at 10:28 UTC. Before the fix the search said "none" until
  // three days before it.
  const JPL = civilToJd(2027, 1, 18, 10, 28);
  const tromso = surface('earth', 69.65, 18.96);
  const { event: rise, ms } = timed(tromso, D22, 'sunrise');
  assert.ok(rise, 'a sunrise is found');
  // TOLERANCE 30 minutes. The app's latitude is measured from the world's centre; JPL's from the ground's own level
  // (0.13 degrees apart at Tromso). On the first day the Sun only just clears the horizon, so that shifts the
  // moment by 22 minutes: measured 10:50 UTC.
  near(rise.jd, JPL, 30 * MINUTE, 'sunrise at Tromso against JPL');
  near(rise.jd, civilToJd(2027, 1, 18, 10, 50, 23), 1 * MINUTE, 'measured figure');
  assert.match(rise.text, /^Sunrise in 27 d 11 h, at 2027-01-18 10:50 UTC\.$/);
  assert.ok(ms < 2000, `the search took ${ms.toFixed(0)} ms`);
  // The same place given as JPL gives it (latitude 69.65 from the ground's own level is 69.524 from the centre):
  // TOLERANCE 3 minutes; measured 10:27:56, against JPL's 10:28. No refraction either side.
  const [a, , c] = radiiOf(getBody('earth'));
  const centric = Math.atan((c / a) ** 2 * Math.tan(69.65 * DEG)) / DEG;
  near(centric, 69.524, 0.001, 'latitude from the centre');
  near(nextEvent(surface('earth', centric, 18.96), D22, EMPTY, 'sunrise', FRESH).jd, JPL, 3 * MINUTE, 'sunrise at JPL\'s own latitude');

  // it IS a sunrise: the Sun's upper edge is on the true horizon then, and climbing
  near(sunEdge(tromso, rise.jd), 0, 0.005, 'upper edge on the horizon');
  assert.ok(sunEdge(tromso, rise.jd + MINUTE) > 0 && sunEdge(tromso, rise.jd - MINUTE) < 0, 'rising');
  // and it is the FIRST: the plain search, looking every two minutes for 40 days, finds the same one
  near(plainSearch(tromso, D22, 1, 2 * MINUTE, 40), rise.jd, 2 * SECOND, 'against the plain search');
  // that first day lasts nine minutes; the sunset that ends it is found too, and the next sunrise is a day later
  const set = nextEvent(tromso, D22, EMPTY, 'sunset', FRESH);
  near((set.jd - rise.jd) / MINUTE, 9, 1.5, 'minutes of Sun on the first day');
  near(plainSearch(tromso, D22, -1, 2 * MINUTE, 40), set.jd, 2 * SECOND, 'the sunset, against the plain search');
  // (half an hour earlier by the clock: the days lengthen fast)
  near(nextEvent(tromso, rise.jd, EMPTY, 'sunrise', FRESH).jd - rise.jd, 1, 0.05, 'the following sunrise');
  // asked on any day of the polar night, the answer is the same sunrise, searched afresh or remembered
  for (const days of [0, 3.3, 11, 19.7, 26, 27.4]) {
    near(nextEvent(tromso, D22 + days, EMPTY, 'sunrise', FRESH).jd, rise.jd, 2 * SECOND, `asked ${days} days in, afresh`);
    near(nextEvent(tromso, D22 + days, EMPTY, 'sunrise').jd, rise.jd, 2 * SECOND, `asked ${days} days in`);
  }
});

test('fix 1: the end of the polar night near Earth\'s pole and of the midnight Sun on Mars, against JPL Horizons', () => {
  // JPL Horizons: sunrise at 89.9 N on Earth, 2027-03-20 04:19 UTC. TOLERANCE one day (asked for); measured 04:14,
  // five minutes off.
  const pole = surface('earth', 89.9, 0);
  const rise = timed(pole, D22, 'sunrise');
  near(rise.event.jd, civilToJd(2027, 3, 20, 4, 19), 1, 'sunrise at 89.9 N against JPL');
  near(rise.event.jd, civilToJd(2027, 3, 20, 4, 15), 10 * MINUTE, 'measured figure');
  assert.match(rise.event.text, /^Sunrise in 88 d, at 2027-03-20 04:1\d UTC\.$/);
  assert.ok(rise.ms < 2000, `${rise.ms.toFixed(0)} ms`);
  near(sunEdge(pole, rise.event.jd), 0, 0.005, 'upper edge on the horizon');
  near(plainSearch(pole, D22, 1, 5 * MINUTE, 100), rise.event.jd, 2 * SECOND, 'against the plain search');
  // once up it stays up for half a year: the sunset is found six months further on
  const set = timed(pole, D22, 'sunset');
  assert.equal(formatJd(set.event.jd).slice(0, 10), '2027-09-23');
  assert.ok(set.event.jd > rise.event.jd && set.ms < 2000);
  // the other pole has the midnight Sun now: its sunset comes at the same equinox, its sunrise at the next
  assert.equal(formatJd(nextEvent(surface('earth', -89.9, 0), D22, EMPTY, 'sunset', FRESH).jd).slice(0, 10), '2027-03-21');
  assert.equal(formatJd(nextEvent(surface('earth', -89.9, 0), D22, EMPTY, 'sunrise', FRESH).jd).slice(0, 10), '2027-09-22');

  // JPL Horizons: sunset at 85 N on Mars, 2027-09-27 21:16 UTC. TOLERANCE two days (asked for); measured 21:26, ten
  // minutes off.
  const mars = surface('mars', 85, 0);
  const dusk = timed(mars, D22, 'sunset');
  near(dusk.event.jd, civilToJd(2027, 9, 27, 21, 16), 2, 'sunset at 85 N on Mars against JPL');
  near(dusk.event.jd, civilToJd(2027, 9, 27, 21, 26), 10 * MINUTE, 'measured figure');
  assert.ok(dusk.ms < 2000, `${dusk.ms.toFixed(0)} ms`);
  near(sunEdge(mars, dusk.event.jd), 0, 0.005, 'upper edge on the horizon');
  near(plainSearch(mars, D22, -1, 5 * MINUTE, 300), dusk.event.jd, 2 * SECOND, 'against the plain search');
  // the Sun is back within two hours, that first night
  near((nextEvent(mars, D22, EMPTY, 'sunrise', FRESH).jd - dusk.event.jd) * 24, 1.7, 0.3, 'hours of the first night');
});

test('fix 1: where days are ordinary nothing has changed, and the search agrees with the plain one', () => {
  for (const [spec, from, step] of [
    [surface('earth', 51.48, 0), D22, 2 * MINUTE], [surface('earth', -33.9, 151.2), civilToJd(2027, 6, 1, 7), 2 * MINUTE],
    [surface('earth', 60, 25), D22 + 0.3, 2 * MINUTE], [surface('mars', 18.65, 226.2), D22, 2 * MINUTE],
    [surface('mars', -60, 10), D22 + 40, 2 * MINUTE], [surface('moon', 0, 0), D22, 20 * MINUTE], [surface('europa', 30, 200), D22, 5 * MINUTE],
  ]) {
    for (const [kind, dir] of [['sunrise', 1], ['sunset', -1]]) {
      const e = nextEvent(spec, from, EMPTY, kind, FRESH);
      assert.ok(e, `${spec.body} ${spec.lat}: ${kind}`);
      near(e.jd, plainSearch(spec, from, dir, step, 40), 2 * SECOND, `${spec.body} ${spec.lat} ${kind}`);
    }
  }
  // figures from before the fix: Greenwich on the winter solstice, and the equator at the equinox
  assert.equal(nextEvent(surface('earth', 51.48, 0), civilToJd(2026, 12, 22, 12), EMPTY, 'sunset', FRESH).text, 'Sunset in 3 h 48 min, at 2026-12-22 15:48 UTC.');
  assert.equal(nextEvent(surface('earth', 0, 0), civilToJd(2027, 3, 20, 0), EMPTY, 'sunrise', FRESH).text, 'Sunrise in 6 h 6 min, at 2027-03-20 06:06 UTC.');
  // a ship in orbit still gives up after three turns (the far look-ahead is for places on the ground), and a place
  // where the Sun never crosses the horizon (a pole of Mercury) still has no sunrise
  assert.equal(nextEvent(surface('mercury', 90, 0), D22, EMPTY, 'sunrise', FRESH), null);
  assert.equal(nextEvent(surface('mercury', 90, 0), D22, EMPTY, 'sunset', FRESH), null);
});

test('fix 1: decades ahead on the slowest worlds, each search in well under two seconds', () => {
  // A moon of Uranus (the planet lies on its side: a pole is in sunlight for 42 years), Pluto (a 248-year orbit),
  // Neptune's Triton, and the Moon's poles (where the Sun skims the horizon all year). Each event is checked
  // without the search: the Sun's edge is on the horizon at the moment given, and at 3,000 moments spread evenly
  // over the wait the Sun is on the side of the horizon it should be on (if days and nights were passing in that
  // time, half of those moments would find it on the other).
  const cases = [
    ['miranda', 80, 0, 'sunset', '2047-09-27'], ['miranda', 80, 0, 'sunrise', '2047-09-27'], ['miranda', -80, 0, 'sunrise', '2047-08-04'],
    ['titania', -85, 20, 'sunrise', '2048-12-27'], ['oberon', 89.9, 20, 'sunset', '2050-02-24'],
    // (Pluto follows its real orbit since the small bodies were corrected, and these dates came half a year earlier:
    // JPL Horizons has the Sun 9.89 degrees north over Pluto on 2096-03-21, the app too; the old ellipse had 10.26)
    ['pluto', 80, 0, 'sunset', '2096-03-24'], ['pluto', -80, 0, 'sunrise', '2095-12-16'], ['charon', -75, 0, 'sunrise', '2089-09-14'],
    ['triton', 80, 0, 'sunrise', '2039-12-04'], ['triton', -80, 0, 'sunset', '2040-01-29'],
    ['moon', 90, 0, 'sunset', '2027-08-16'], ['moon', -90, 0, 'sunrise', '2027-07-22'], ['moon', -89.99, 50, 'sunset', '2027-02-21'],
  ];
  let slowest = { ms: 0 };
  for (const [body, lat, lon, kind, date] of cases) {
    const spec = surface(body, lat, lon);
    nextEvent(spec, D22, EMPTY, kind, FRESH); // once to warm the code up, so that the timing is of the search
    const { event, ms } = timed(spec, D22, kind);
    const what = `${body} ${lat} ${kind}`;
    assert.ok(event, `${what}: found`);
    assert.equal(formatJd(event.jd).slice(0, 10), date, what);
    assert.ok(ms < 2000, `${what} took ${ms.toFixed(0)} ms`);
    if (ms > slowest.ms) slowest = { ms, what };
    near(sunEdge(spec, event.jd), 0, 0.005, `${what}: upper edge on the horizon`);
    // The first event of its kind: until it, the Sun stays on one side of the horizon. Where the event of the
    // other kind has to come first (a sunrise asked for under the midnight Sun follows the sunset that ends it), the
    // Sun stays on one side until that, and on the other from then until the event.
    const other = nextEvent(spec, D22, EMPTY, kind === 'sunrise' ? 'sunset' : 'sunrise', FRESH);
    const up0 = sunEdge(spec, D22) > 0;
    assert.equal(up0, (kind === 'sunset') === !(other && other.jd < event.jd), `${what}: which side the Sun starts on`);
    const stretches = other && other.jd < event.jd ? [[D22, other.jd, up0], [other.jd, event.jd, !up0]] : [[D22, event.jd, up0]];
    for (const [from, to, up] of stretches) {
      // (two seconds clear of each end: an event is timed to half a second, not exactly)
      const clear = Math.min(2 * SECOND, (to - from) / 10), a = from + clear, b = to - clear;
      const n = 3000 / stretches.length;
      let wrong = 0;
      for (let k = 0; k <= n; k++) if ((sunEdge(spec, a + (k / n) * (b - a)) > 0) !== up) wrong++;
      assert.equal(wrong, 0, `${what}: the Sun was on the wrong side of the horizon at ${wrong} of ${n + 1} moments between ${formatJd(from)} and ${formatJd(to)}`);
    }
  }
  // measured on a quiet machine: 10 to 60 ms each (the test allows 2 s)
  assert.ok(slowest.ms < 2000, `slowest: ${slowest.what}, ${slowest.ms.toFixed(0)} ms`);
});

test('fix 1: the grazing case, where the Sun skims the horizon for hundreds of turns, still ends in an answer in time', () => {
  // Proteus turns once in 1.12 days and takes 165 years to go round the Sun with Neptune. Near the latitude where the
  // midwinter Sun's edge only just fails to clear the horizon (57.38 S from the centre, in the winter of 2086), the
  // turns that might hold a sunrise run to hundreds. The search may not sample them all; it must still answer.
  const solstice = civilToJd(2086, 6, 3, 15, 29), turn = Math.abs(getBody('proteus').rotationHours) / 24;
  let nights = 0, longest = 0;
  for (const [off, back] of [[0.0095, 2], [0.0105, 50], [0.0105, 2], [0.0112, 50], [0.012, 50], [0.012, 2]]) {
    const spec = surface('proteus', -57.3717 - off, 0), from = solstice - back * turn;
    const what = `${off} degrees past the grazing latitude, ${back} turns before the solstice`;
    const { event, ms } = timed(spec, from, 'sunrise');
    assert.ok(event, `${what}: found`);
    assert.ok(ms < 2000, `${what}: ${ms.toFixed(0)} ms`);
    // a true sunrise: edge on the horizon, down a second before (a grazing Sun may be up for only a minute or two)
    near(sunEdge(spec, event.jd), 0, 0.005, `${what}: upper edge on the horizon`);
    assert.ok(sunEdge(spec, event.jd - SECOND) <= 0 && sunEdge(spec, event.jd) > 0, `${what}: rising`);
    const waited = (event.jd - from) / turn;
    if (waited > 3) nights++;
    longest = Math.max(longest, waited);
    // and nothing that matters was passed over: in the whole wait the Sun's edge never stood two hundredths of a
    // degree above the horizon. Each turn's highest moment is found from 40 looks and a parabola through the top three.
    let highest = -90;
    const n = Math.floor((event.jd - 5 * MINUTE - from) / (turn / 40));
    const h = [];
    for (let k = 0; k <= n; k++) h.push(sunEdge(spec, from + k * turn / 40));
    for (let k = 1; k < n; k++) {
      if (h[k] < h[k - 1] || h[k] < h[k + 1]) continue;
      const curve = h[k - 1] - 2 * h[k] + h[k + 1];
      highest = Math.max(highest, curve < 0 ? h[k] - (h[k + 1] - h[k - 1]) ** 2 / (8 * curve) : h[k]);
    }
    assert.ok(highest < 0.02, `${what}: the Sun's edge reached ${highest.toFixed(4)} degrees above the horizon before the sunrise found`);
  }
  assert.ok(nights >= 4 && longest > 150, `${nights} of the 6 were asked in the polar night; the longest wait was ${longest.toFixed(0)} turns`);
});

// ---- 2. daylight ---------------------------------------------------------------------------------------------------------------

/** The rule of `lostInDaylight`, written out again here from the task. */
function expectLost(e, obs, sky) {
  const daylit = obs.kind === 'surface' && skyKindFromGround(obs.host) === 'air' && sky.sunUp && sky.sunVisible > 0;
  return daylit && e.kind === 'body' && e.id !== 'sun' && !e.isHost && e.above && e.hiddenBy == null && e.sizeDeg < 1 / 60 && !(e.mag <= -5);
}

test('fix 2: by day on Earth the planets are named as lost in the daylight, never as points of light', () => {
  // the reviewer's case: Greenwich at noon on the winter solstice, Venus and Mercury up, Mercury one degree from the Sun
  const noon = civilToJd(2026, 12, 22, 12);
  const greenwich = surface('earth', 51.48, 0);
  const { obs, sky } = skyAt(greenwich, noon);
  assert.equal(describeSky(obs, sky, noon), 'On Earth at 51.48° N, 0.00° E, 2026-12-22 12:00 UTC. It is day. '
    + 'The Sun is 15° above the horizon in the south, 0.54° across, about as wide as the Moon from Earth. '
    + 'Also above the horizon but lost in the daylight: Venus, Mercury.');
  assert.equal(entry(sky, 'venus').lostInDaylight, true);
  assert.equal(entry(sky, 'mercury').lostInDaylight, true);
  assert.ok(entry(sky, 'venus').mag > -5 && entry(sky, 'venus').mag < -4, `Venus is at ${entry(sky, 'venus').mag.toFixed(2)}: bright, and still lost`);
  assert.equal(sky.sun.lostInDaylight, false);
  assert.equal(entry(sky, 'earth').lostInDaylight, false);
  // every entry carries the field, and it is true in exactly the cases of the rule
  for (const e of sky.entries) {
    assert.equal(typeof e.lostInDaylight, 'boolean', e.id);
    assert.equal(e.lostInDaylight, expectLost(e, obs, sky), e.id);
    if (!e.above) assert.equal(e.lostInDaylight, false, `${e.id} is below the horizon: hidden by the ground, not by the daylight`);
  }
  // the Moon shows a disc and is seen by day: it stays described, and the planets with it are lost
  const afternoon = civilToJd(2026, 12, 17, 14);
  const withMoon = skyAt(greenwich, afternoon);
  assert.equal(entry(withMoon.sky, 'moon').lostInDaylight, false);
  assert.equal(describeSky(withMoon.obs, withMoon.sky, afternoon), 'On Earth at 51.48° N, 0.00° E, 2026-12-17 14:00 UTC. It is day. '
    + 'The Sun is 10° above the horizon in the south-south-west, 0.54° across, about as wide as the Moon from Earth. '
    + 'The Moon is 0.52° across, 54% lit, 18° above the horizon in the east-south-east. '
    + 'Also above the horizon but lost in the daylight: Mercury, Saturn.');
  // through a whole day and night at Greenwich, every ten minutes: no sentence calls anything a point of light while
  // the Sun is up, and the field follows the rule
  let days = 0, nights = 0, named = 0;
  for (let k = 0; k < 144; k++) {
    const jd = D22 + k / 144;
    const s = skyAt(greenwich, jd);
    const text = describeSky(s.obs, s.sky, jd);
    for (const e of s.sky.entries) assert.equal(e.lostInDaylight, expectLost(e, s.obs, s.sky), `${e.id} at ${formatJd(jd)}`);
    if (s.sky.sunUp) {
      days++;
      assert.ok(!/point of light/.test(text), text);
      if (/lost in the daylight/.test(text)) named++;
    } else {
      nights++;
      assert.ok(!/lost in the daylight/.test(text), text);
      assert.ok(s.sky.entries.every((e) => e.lostInDaylight === false), 'nothing is lost in daylight at night');
    }
    assert.ok(!/[–—]| - |--|NaN|undefined|null|\n/.test(text) && text.endsWith('.') && text.length < 900, text);
  }
  assert.ok(days > 40 && nights > 80 && named > 40, `${days} moments of day, ${nights} of night, ${named} descriptions named a lost planet`);
  // at night the same planets are points of light again
  assert.match(words(greenwich, civilToJd(2026, 12, 22, 6)), /Jupiter is a point of light, as bright as Jupiter from Earth, \d+° above the horizon in the [a-z-]+\./);
});

test('fix 2: Mars has air too (Phobos shows a disc and stays); airless and opaque worlds, orbit and a total eclipse are left alone', () => {
  // Olympus Mons in the morning: Phobos and Deimos show discs, the Earth is a point lost in the daylight
  const am = civilToJd(2026, 12, 22, 6);
  const mars = skyAt(surface('mars', 18.65, 226.2), am);
  const text = describeSky(mars.obs, mars.sky, am);
  assert.match(text, /It is day\. .*Phobos is 0\.\d\d° across, about [a-z ]+ as wide as the Moon from Earth, \d+% lit, \d+° above the horizon in the [a-z-]+\./);
  assert.match(text, /Also above the horizon but lost in the daylight: Earth, Mercury\.$/);
  assert.ok(!/point of light/.test(text), text);
  assert.equal(entry(mars.sky, 'phobos').lostInDaylight, false);
  assert.equal(entry(mars.sky, 'deimos').lostInDaylight, false);
  assert.equal(entry(mars.sky, 'earth').lostInDaylight, true);
  // the Moon (the Earth's) is lost too, but at magnitude 3.7 it is not worth naming in the sentence
  assert.equal(entry(mars.sky, 'moon').lostInDaylight, true);
  for (const e of mars.sky.entries) assert.equal(e.lostInDaylight, expectLost(e, mars.obs, mars.sky), e.id);

  // the Moon has no air: its day sky is black, and with the Sun out of view the planets are seen
  const lunarDay = civilToJd(2026, 12, 20, 6);
  const moon = skyAt(surface('moon', 10, 20), lunarDay);
  assert.equal(moon.sky.sunUp, true);
  assert.ok(moon.sky.entries.every((e) => e.lostInDaylight === false));
  const onMoon = describeSky(moon.obs, moon.sky, lunarDay);
  assert.match(onMoon, /It is day\. .*Venus is a point of light, as bright as Venus from Earth, \d+° above the horizon/);
  assert.ok(!/lost in the daylight/.test(onMoon), onMoon);
  // Pluto's and Triton's air is too thin to light the sky; Venus and Titan hide everything behind haze instead
  for (const [body, kind] of [['pluto', 'none'], ['triton', 'none'], ['mercury', 'none'], ['europa', 'none'], ['venus', 'opaque'], ['titan', 'opaque']]) {
    assert.equal(skyKindFromGround(body), kind);
    for (let k = 0; k < 8; k++) {
      const s = skyAt(surface(body, 5, 45 * k), D22);
      assert.ok(s.sky.entries.every((e) => e.lostInDaylight === false), `${body}, longitude ${45 * k}`);
      assert.ok(!/lost in the daylight/.test(describeSky(s.obs, s.sky, D22)));
    }
  }
  assert.ok(skyAt(surface('titan', 0, 0), D22, EMPTY, { clearHaze: true }).sky.entries.every((e) => e.lostInDaylight === false));
  // from orbit round Earth, in sunlight, nothing is lost: the sky up there is black
  const ctx = createContext([
    { id: 'st', name: 'Station', type: 'station', motion: { kind: 'orbit', parent: 'earth', aKm: 6778, e: 0, iDeg: 51.6, omDeg: 0, wDeg: 0, m0Deg: 0, epochJd: D22 } },
    { id: 'tug', name: 'Tug', type: 'ship', motion: { kind: 'orbit', parent: 'earth', aKm: 42164, e: 0, iDeg: 0, omDeg: 0, wDeg: 0, m0Deg: 200, epochJd: D22 } },
  ]);
  let sunlit = 0;
  for (let k = 0; k < 12; k++) {
    const jd = D22 + k / 180;
    const s = skyAt({ kind: 'object', id: 'st' }, jd, ctx);
    if (s.sky.sunUp) sunlit++;
    assert.ok(s.sky.entries.every((e) => e.lostInDaylight === false));
  }
  assert.ok(sunlit > 3, 'the station was in sunlight for some of that');
  // the user's own objects never carry the mark (their brightness is not known), even by day from the ground
  const day = skyAt(surface('earth', 51.48, 0), civilToJd(2026, 12, 22, 12), ctx);
  for (const id of ['st', 'tug']) assert.equal(entry(day.sky, id).lostInDaylight, false);

  // a total eclipse puts the daylight out: at Luxor on 2027-08-02 the planets show while the Sun is hidden, and are
  // lost again half an hour before, with 62% of the Sun covered
  const luxor = surface('earth', 25.69, 32.64);
  const ecl = nextEvent(luxor, D22, EMPTY, 'eclipse');
  const total = skyAt(luxor, ecl.jd);
  assert.equal(total.sky.sunVisible, 0);
  assert.equal(entry(total.sky, 'venus').lostInDaylight, false);
  assert.match(describeSky(total.obs, total.sky, ecl.jd), /The Moon hides the Sun completely\. .*Venus is a point of light/);
  const partial = skyAt(luxor, ecl.jd - 0.02);
  assert.ok(partial.sky.sunVisible > 0.2 && partial.sky.sunVisible < 0.6);
  assert.equal(entry(partial.sky, 'venus').lostInDaylight, true);
  assert.match(describeSky(partial.obs, partial.sky, ecl.jd - 0.02), /lost in the daylight: Venus, Mercury, Jupiter, Mars\.$/);
});

// ---- 3. brightness with phase ---------------------------------------------------------------------------------------------

test('fix 3: sphereMagnitude is unchanged unless the rough law is asked for', () => {
  // the function as it was, written out again
  const before = (radiusAu, albedo, dSunAu, dObsAu, phaseRad) => {
    const a = Math.abs(phaseRad);
    const phi = (Math.sin(a) + (Math.PI - a) * Math.cos(a)) / Math.PI;
    const flux = albedo * Math.max(phi, 1e-4) * (radiusAu * radiusAu) / (dSunAu * dSunAu * dObsAu * dObsAu);
    return SUN_MAG_1AU - 2.5 * Math.log10(Math.max(flux, 1e-300));
  };
  for (const [r, p, ds, dobs] of [[1.16e-5, 0.12, 1, 2.57e-3], [4.26e-5, 0.434, 1.01, 0.5], [4.7e-4, 0.538, 5.2, 4.3], [3e-6, 0.04, 2.7, 1.8]]) {
    for (let deg = -180; deg <= 180; deg += 7.5) {
      const a = deg * DEG;
      assert.equal(sphereMagnitude(r, p, ds, dobs, a), before(r, p, ds, dobs, a), `five arguments, ${deg} degrees`);
      assert.equal(sphereMagnitude(r, p, ds, dobs, a, 0), before(r, p, ds, dobs, a), `roughness 0, ${deg} degrees`);
      assert.equal(sphereMagnitude(r, p, ds, dobs, a, undefined), before(r, p, ds, dobs, a));
      // at full phase the law makes no difference; away from it the rough surface is the fainter, out to 160 degrees
      if (deg === 0) assert.equal(sphereMagnitude(r, p, ds, dobs, 0, 1), before(r, p, ds, dobs, 0));
      else if (Math.abs(deg) <= 160) assert.ok(sphereMagnitude(r, p, ds, dobs, a, 1) > before(r, p, ds, dobs, a), `${deg} degrees`);
      // a half-rough world lies half way between, in magnitudes
      near(sphereMagnitude(r, p, ds, dobs, a, 0.5), 0.5 * (before(r, p, ds, dobs, a) + sphereMagnitude(r, p, ds, dobs, a, 1)), 1e-9, 'the mix');
    }
  }
  // Allen's law for the Moon: 0.026 |a| + 4.0e-9 a^4 magnitudes, a in degrees
  near(roughPhaseDimming(0), 0, 1e-12, 'full');
  near(roughPhaseDimming(90 * DEG), 0.026 * 90 + 4.0e-9 * 90 ** 4, 1e-9, 'half');
  near(roughPhaseDimming(-90 * DEG), roughPhaseDimming(90 * DEG), 1e-12, 'either side of full');
  // at half phase the Moon is about one eleventh as bright as at full; a smooth ball would be about a third
  near(Math.pow(10, 0.4 * roughPhaseDimming(90 * DEG)), 11, 0.5, 'full Moon over half Moon');
  // the Moon at its mean distance, 384,400 km, with the Sun at 1 AU
  const R = 1737.4 / AU_KM, d = 384400 / AU_KM;
  near(sphereMagnitude(R, 0.12, 1, d, 0, 1), -12.7, 0.05, 'full Moon at mean distance'); // measured -12.714
  near(sphereMagnitude(R, 0.12, 1, d, 90 * DEG, 1), -10.1, 0.05, 'half Moon at mean distance'); // measured -10.111
  assert.ok(sphereMagnitude(R, 0.12, 1, d, 150 * DEG, 1) > -7, 'a thin crescent, 150 degrees from full, is fainter than -7'); // -6.79
  assert.ok(sphereMagnitude(R, 0.12, 1, d, 150 * DEG) < -8, 'the smooth law had it brighter than -8'); // -8.14
});

test('fix 3: the Moon seen from Earth at full, half and thin crescent, against the standard values', () => {
  // The standard values: full Moon about -12.7; first and last quarter -10.0 to -10.5; fainter than -7 as a thin
  // crescent 150 degrees from full.
  // TOLERANCE on the two figures: 0.3 magnitudes. The standard values are for the Moon's mean distance; over a month
  // it comes 7% nearer and goes 6% further (0.15 magnitudes brighter, 0.12 fainter), the Sun's distance adds 0.04,
  // and a full Moon stands a few degrees off the line from the Sun (0.026 magnitudes a degree).
  const moonAt = (jd) => {
    const m = entry(skyFrom(centreOf('earth', jd), jd, EMPTY), 'moon');
    return { mag: m.mag, phase: Math.acos(2 * m.lit - 1) / DEG, distKm: m.distKm, jd };
  };
  let full = null, prev = null;
  const quarters = [], crescents = [];
  for (let k = 0; k <= 40 * 24; k++) {
    const now = moonAt(D22 + k / 24);
    if (!full || now.phase < full.phase) full = now;
    if (prev && (prev.phase - 90) * (now.phase - 90) <= 0) quarters.push(now);
    if (prev && (prev.phase - 150) * (now.phase - 150) <= 0) crescents.push(now);
    prev = now;
  }
  // measured: full on 2027-01-22 (1.7 degrees off, 357,700 km away, near perigee): -12.86
  assert.ok(full.phase < 5, `the fullest Moon of the 40 days is ${full.phase.toFixed(1)} degrees from full`);
  near(full.mag, -12.7, 0.3, `full Moon (${formatJd(full.jd)}, ${Math.round(full.distKm)} km)`);
  // measured: -10.13, -10.17 and -10.08 at the three quarters of the 40 days
  assert.ok(quarters.length >= 2, `${quarters.length} quarters`);
  for (const q of quarters) {
    assert.ok(q.mag >= -10.5 - 0.05 && q.mag <= -10.0 + 0.05, `half Moon on ${formatJd(q.jd)}: ${q.mag.toFixed(2)} is not in the standard -10.0 to -10.5`);
    near(full.mag - q.mag, -2.6, 0.3, 'full to half: about 2.6 magnitudes, a factor of eleven');
  }
  // measured: -6.71 and -6.74 (the smooth law gave -8.1)
  assert.ok(crescents.length >= 2, `${crescents.length} thin crescents`);
  for (const c of crescents) assert.ok(c.mag > -7 && c.mag < -6, `crescent on ${formatJd(c.jd)}: ${c.mag.toFixed(2)}`);
});

test('fix 3: which worlds follow the rough law is read from the data', () => {
  // from the centre of Mars on 2026-12-22 the Moon and the Earth are both 112 degrees from full. The Moon (airless
  // rock) is now 1.5 magnitudes fainter than the smooth law made it, which is what the review measured against JPL;
  // the Earth (air, cloud and sea) is as it was.
  const smooth = (id, e, jd) => {
    const b = getBody(id);
    return sphereMagnitude(b.radiusKm / AU_KM, surfaceOf(b).albedo, vlen(getState(id, jd).r), e.distKm / AU_KM, Math.acos(2 * e.lit - 1));
  };
  const fromMars = skyFrom(centreOf('mars', D22), D22, EMPTY, { limitMag: 30 });
  const moon = entry(fromMars, 'moon'), earth = entry(fromMars, 'earth');
  near(Math.acos(2 * moon.lit - 1) / DEG, 111.7, 0.5, 'phase angle of the Moon from Mars');
  near(moon.mag - smooth('moon', moon, D22), 1.5, 0.1, 'the Moon from Mars, against the smooth law'); // measured 1.51
  near(moon.mag, 3.72, 0.05, 'the Moon from Mars');
  near(earth.mag, smooth('earth', earth, D22), 1e-9, 'the Earth from Mars is unchanged');
  // worlds of cloud and haze are unchanged from anywhere; airless rock is fainter away from full
  const fromEarth = skyFrom(centreOf('earth', D22), D22, EMPTY, { limitMag: 30 });
  for (const id of ['venus', 'jupiter', 'saturn', 'uranus', 'neptune', 'titan']) near(entry(fromEarth, id).mag, smooth(id, entry(fromEarth, id), D22), 1e-9, `${id} is unchanged`);
  for (const id of ['mercury', 'ceres', 'vesta', 'callisto']) assert.ok(entry(fromEarth, id).mag > smooth(id, entry(fromEarth, id), D22) + 0.1, `${id} is fainter than the smooth law made it`);
  // bright ice follows the rough law less than dark rock does (Europa's record says 0.4, Callisto's 0.9)
  const less = entry(fromEarth, 'europa').mag - smooth('europa', entry(fromEarth, 'europa'), D22);
  const more = entry(fromEarth, 'callisto').mag - smooth('callisto', entry(fromEarth, 'callisto'), D22);
  assert.ok(less > 0 && less < more, `Europa ${less.toFixed(3)}, Callisto ${more.toFixed(3)}`);
  // Mars: its air is thin enough to see the ground through, and its record calls the ground 0.4 Moon-like. From
  // Earth, 34 degrees from full, that is 0.28 magnitudes fainter than the smooth law: -0.07, where the measured law
  // of Mallama & Hilton (2018), -1.601 + 5 log10(r d) + 0.02267 a - 0.0001302 a^2, gives +0.08 and the smooth law
  // gave -0.35. TOLERANCE 0.2 magnitudes: the mix is 0.15 too bright here, where the smooth law was 0.43.
  const mars = entry(fromEarth, 'mars');
  const a = Math.acos(2 * mars.lit - 1) / DEG, r = vlen(getState('mars', D22).r), dist = mars.distKm / AU_KM;
  const measured = -1.601 + 5 * Math.log10(r * dist) + 0.02267 * a - 0.0001302 * a * a;
  near(mars.mag, measured, 0.2, 'Mars from Earth against its measured law');
  assert.ok(smooth('mars', mars, D22) < measured - 0.4, 'the smooth law was 0.4 magnitudes too bright');
});

// ---- 4. the Sun on the horizon -------------------------------------------------------------------------------------------

test('fix 4: at the moment "next sunset" lands on, the description says the Sun is on the horizon, as the panel does', () => {
  // The panel's line (src/ui/beThere.js) says "The Sun is on the horizon." when the Sun's centre is within 0.75 degrees
  // of level. The description used to say "just below the horizon" at the same moment.
  const greenwich = surface('earth', 51.48, 0);
  const noon = civilToJd(2026, 12, 22, 12);
  const panelSaysOnHorizon = (sun) => Math.abs(sun.altDeg) < 0.75;
  for (const kind of ['sunset', 'sunrise']) {
    const e = nextEvent(greenwich, noon, EMPTY, kind, FRESH);
    const { obs, sky } = skyAt(greenwich, e.jd);
    near(sky.sun.altDeg, -0.317, 0.01, `the Sun's centre at ${kind}`);
    assert.ok(panelSaysOnHorizon(sky.sun), 'the panel says: on the horizon');
    assert.equal(sunOnHorizon(sky.sun, obs), true);
    const text = describeSky(obs, sky, e.jd);
    assert.match(text, new RegExp(`UTC\\. The Sun is on the horizon in the ${kind === 'sunset' ? 'south-west' : 'south-east'}, 0\\.54° across, about as wide as the Moon from Earth\\. `), text);
    assert.ok(!/just below the horizon|It is day|It is night/.test(text), text);
  }
  // all through an evening at Greenwich, every 20 seconds: the description says "on the horizon" exactly when the
  // panel does, "It is day" before that and "just below the horizon" after
  const set = nextEvent(greenwich, noon, EMPTY, 'sunset', FRESH);
  const seen = { day: 0, horizon: 0, below: 0 };
  for (let s = -1200; s <= 1200; s += 20) {
    const jd = set.jd + s * SECOND;
    const { obs, sky } = skyAt(greenwich, jd);
    const text = describeSky(obs, sky, jd);
    const says = /UTC\. The Sun is on the horizon in the [a-z-]*west, /.test(text);
    assert.equal(says, panelSaysOnHorizon(sky.sun), `${s} s from sunset, the Sun at ${sky.sun.altDeg.toFixed(3)}: ${text}`);
    assert.equal(sunOnHorizon(sky.sun, obs), says);
    if (says) seen.horizon++;
    else if (sky.sunUp) { seen.day++; assert.match(text, /It is day\. The Sun is \d+° above the horizon in the [a-z-]*west, /); }
    else { seen.below++; assert.match(text, /UTC\. The Sun is just below the horizon in the [a-z-]*west\. /); }
  }
  assert.ok(seen.day > 10 && seen.horizon > 10 && seen.below > 10, JSON.stringify(seen));
  // well up and well down, the words are as they were
  assert.match(words(greenwich, noon), /It is day\. The Sun is 15° above the horizon in the south, /);
  assert.match(words(greenwich, civilToJd(2026, 12, 22, 23)), /It is night\. The Sun is \d+° below the horizon in the north/);
  // where the Sun is wide or the horizon dips far below level, its disc is cut by the horizon further from level
  // than 0.75 degrees: at sunset on Mercury (a Sun 1.6 degrees wide) and on Phobos (the horizon 1.1 degrees down)
  // the description still says "on the horizon"
  for (const [spec, alt] of [[surface('mercury', 0, 90), -0.88], [surface('phobos', 0, 180), -1.17]]) {
    const e = nextEvent(spec, D22, EMPTY, 'sunset', FRESH);
    const { obs, sky } = skyAt(spec, e.jd);
    near(sky.sun.altDeg, alt, 0.03, `${spec.body}: the Sun's centre at sunset`);
    assert.equal(sunOnHorizon(sky.sun, obs), true, spec.body);
    assert.match(describeSky(obs, sky, e.jd), /UTC\. The Sun is on the horizon in the [a-z-]+, /);
    // ten of its own widths higher, or lower, it is not
    assert.equal(sunOnHorizon({ ...sky.sun, altDeg: sky.sun.altDeg + 10 * sky.sun.sizeDeg }, obs), false);
    assert.equal(sunOnHorizon({ ...sky.sun, altDeg: sky.sun.altDeg - 10 * sky.sun.sizeDeg }, obs), false);
  }
  // only a place on the ground has a horizon to be on
  const ctx = createContext([{ id: 'st', name: 'Station', type: 'station', motion: { kind: 'orbit', parent: 'earth', aKm: 6778, e: 0, iDeg: 51.6, omDeg: 0, wDeg: 0, m0Deg: 0, epochJd: D22 } }]);
  const up = skyAt({ kind: 'object', id: 'st' }, D22, ctx);
  assert.equal(sunOnHorizon({ ...up.sky.sun, altDeg: 0 }, up.obs), false);
  assert.equal(sunOnHorizon(null, up.obs), false);
});
