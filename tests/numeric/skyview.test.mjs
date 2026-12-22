// "Be there" (brief Stage 2): where the observer is (src/sim/observer.js) and what is in the sky (src/sim/skyview.js).
//   node --test tests/numeric/skyview.test.mjs
//
// Runs offline. The JPL Horizons values it compares with are stored in tests/fixtures/skyview-horizons.json, with the
// queries that produced them (scripts/dev/fetch-skyview-fixture.mjs fetches them again).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildCatalog } from '../../src/data/catalog.js';
import { initEphemeris, getState, getBody, getMu } from '../../src/sim/ephemeris.js';
import { createContext, legData, legSolution, solveThrustLegNow } from '../../src/sim/custom.js';
import { computeTrajectoryNow } from '../../src/sim/trajectory.js';
import { exampleScenario } from '../../src/sim/scenario.js';
import { civilToJd, formatJd } from '../../src/astro/time.js';
import { AU_KM } from '../../src/astro/constants.js';
import { vsub, vdot, vcross, vlen, vscale } from '../../src/astro/vec3.js';
import { SUN_RADIUS_AU } from '../../src/scene/scenic/exposure.js';
import {
  observerState, specForObject, surfacePoint, feltAcceleration, parkingOrbit, isSolidWorld, radiiOf, EYE_HEIGHT_M,
} from '../../src/sim/observer.js';
import {
  skyFrom, sizeInWords, brightnessInWords, bearingInWords, durationInWords, describeSky, nextEvent, skyKindFromGround,
} from '../../src/sim/skyview.js';

initEphemeris(buildCatalog());
const JPL = JSON.parse(readFileSync(new URL('../fixtures/skyview-horizons.json', import.meta.url), 'utf8'));

const DEG = Math.PI / 180;
const D22 = civilToJd(2026, 12, 22), D23 = civilToJd(2026, 12, 23);
const EMPTY = createContext([]);
const near = (x, target, tol, what) => assert.ok(Math.abs(x - target) <= tol, `${what}: ${x} is not within ${tol} of ${target}`);
const surface = (body, lat, lon, altM = 0) => ({ kind: 'surface', body, lat, lon, altM });
const entry = (sky, id) => sky.entries.find((e) => e.id === id);
/** The sky from a point on a world. */
const skyAt = (body, lat, lon, jd, opts) => {
  const obs = observerState(surface(body, lat, lon), jd, EMPTY);
  assert.ok(obs.ok, obs.label);
  return { obs, sky: skyFrom(obs, jd, EMPTY, opts) };
};
/**
 * An observer at the very CENTRE of a world: not a place the app ever offers, but it is where JPL Horizons stands
 * for its body-centred tables, so it is what the JPL figures of Appendix B are compared with.
 */
const centreOf = (id, jd) => ({
  ok: true, kind: 'space', label: `centre of ${id}`, id: null, pos: getState(id, jd).r.slice(), vel: getState(id, jd).v.slice(),
  host: null, hostDistKm: null, hostRadiusKm: null, altKm: null, dipDeg: 90,
  axes: { east: [0, 1, 0], north: [1, 0, 0], up: [0, 0, 1] }, bearing: 'heading', azimuthRef: 'travel', thrust: null, illustrative: false,
});
const fromCentre = (id, target, jd) => entry(skyFrom(centreOf(id, jd), jd, EMPTY), target);
const jplDisc = (target, from, jd) => JPL.discs.find((d) => d.target === target && d.from === from).rows.find((r) => Math.abs(r.jd - jd) < 1e-6);
/** Unit vector of an azimuth and altitude (north, east, up components). */
const azAltVector = (az, alt) => [Math.cos(alt * DEG) * Math.cos(az * DEG), Math.cos(alt * DEG) * Math.sin(az * DEG), Math.sin(alt * DEG)];
const angleDeg = (a, b) => Math.atan2(vlen(vcross(a, b)), vdot(a, b)) / DEG;
/** Every number in an observer state is finite, and its axes are unit, perpendicular and right-handed. */
function assertSound(obs, what) {
  assert.ok(obs.ok, `${what}: ${obs.reason} ${obs.label}`);
  const { east, north, up } = obs.axes;
  for (const [name, v] of [['pos', obs.pos], ['vel', obs.vel], ['east', east], ['north', north], ['up', up]]) {
    assert.ok(v.length === 3 && v.every(Number.isFinite), `${what}: ${name} has a NaN`);
  }
  for (const v of [east, north, up]) near(vlen(v), 1, 1e-12, `${what}: axis length`);
  near(vdot(east, north), 0, 1e-12, `${what}: east.north`);
  near(vdot(east, up), 0, 1e-12, `${what}: east.up`);
  near(vdot(north, up), 0, 1e-12, `${what}: north.up`);
  near(vlen(vsub(vcross(east, north), up)), 0, 1e-12, `${what}: east x north = up`);
  assert.ok(Number.isFinite(obs.dipDeg), `${what}: dip`);
  if (obs.host) for (const k of ['hostDistKm', 'hostRadiusKm', 'altKm']) assert.ok(Number.isFinite(obs[k]), `${what}: ${k}`);
  else assert.equal(obs.dipDeg, 90, `${what}: no host, so nothing is below a horizon`);
  if (obs.thrust) assert.ok(Number.isFinite(obs.thrust.g) && obs.thrust.dir.every(Number.isFinite), `${what}: thrust`);
  assert.ok(['compass', 'heading'].includes(obs.bearing), `${what}: bearing`);
  assert.ok(typeof obs.label === 'string' && obs.label.length > 3 && !/NaN|undefined/.test(obs.label), `${what}: label "${obs.label}"`);
}

// ---- Appendix B ----------------------------------------------------------------------------------------------------------

test('Appendix B: Jupiter from Europa is 12.17 degrees wide and 81.6% lit on 2026-12-22, 12.15 and 82.9% the day after (JPL)', () => {
  for (const [jd, size, lit] of [[D22, 12.17, 81.6], [D23, 12.15, 82.9]]) {
    // from Europa's centre, as JPL has it
    const c = fromCentre('europa', 'jupiter', jd);
    near(c.sizeDeg, size, 0.05, `size from the centre, ${formatJd(jd)}`);
    near(c.lit * 100, lit, 0.5, `lit from the centre, ${formatJd(jd)}`);
    const ref = jplDisc('jupiter', 'europa', jd);
    near(c.sizeDeg, ref.angDiamDeg, 0.005, 'size against the stored JPL answer');
    near(c.lit * 100, ref.litPercent, 0.1, 'lit fraction against the stored JPL answer');
    // and from the ground under Jupiter, 1,560 km nearer: a shade larger, still inside the brief's tolerance
    const { sky } = skyAt('europa', 0, 0, jd);
    const s = entry(sky, 'jupiter');
    near(s.sizeDeg, size, 0.05, `size from the surface, ${formatJd(jd)}`);
    near(s.lit * 100, lit, 0.5, `lit from the surface, ${formatJd(jd)}`);
    assert.ok(s.sizeDeg > c.sizeDeg, 'nearer, so larger');
    assert.ok(s.above && s.hiddenBy === null && s.altDeg > 85, 'Jupiter stands overhead at the sub-Jupiter point');
  }
  // measured: 12.1672 and 81.58% (centre), 12.1956 (surface) on the 22nd; 12.1520, 82.91%, 12.1803 on the 23rd
  near(fromCentre('europa', 'jupiter', D22).sizeDeg, 12.1672, 0.0005, 'exact figure, 22nd');
  near(fromCentre('europa', 'jupiter', D23).sizeDeg, 12.1520, 0.0005, 'exact figure, 23rd');
});

test('Appendix B: Jupiter from Io is about 19.4 degrees wide', () => {
  const c = fromCentre('io', 'jupiter', D22);
  near(c.sizeDeg, 19.4, 0.3, 'from the centre');
  near(c.sizeDeg, jplDisc('jupiter', 'io', D22).angDiamDeg, 0.005, 'against the stored JPL answer');
  near(c.sizeDeg, 19.4874, 0.0005, 'exact figure');
  near(entry(skyAt('io', 0, 0, D22).sky, 'jupiter').sizeDeg, 19.573, 0.001, 'from the surface under Jupiter');
});

test('Appendix B: Saturn from Titan is about 5.7 degrees wide, and the haze hides it from the ground unless it is cleared', () => {
  const c = fromCentre('titan', 'saturn', D22);
  near(c.sizeDeg, 5.7, 0.1, 'from the centre');
  near(c.sizeDeg, jplDisc('saturn', 'titan', D22).angDiamDeg, 0.005, 'against the stored JPL answer');
  const hazy = skyAt('titan', 0, 0, D22);
  const s = entry(hazy.sky, 'saturn');
  near(s.sizeDeg, 5.671, 0.001, 'from the surface');
  assert.ok(s.above, 'Saturn is above the horizon');
  assert.equal(s.hiddenBy, 'haze');
  assert.equal(hazy.sky.opaque, true);
  assert.equal(hazy.sky.sun.hiddenBy, 'haze', 'the Sun is up but hidden too');
  for (const e of hazy.sky.entries) if (!e.isHost) assert.ok(e.hiddenBy === 'haze' || e.hiddenBy === 'host', `${e.name} is hidden (${e.hiddenBy})`);
  const clear = skyAt('titan', 0, 0, D22, { clearHaze: true });
  assert.equal(entry(clear.sky, 'saturn').hiddenBy, null);
  assert.equal(clear.sky.opaque, false);
  // the rule comes from the atmosphere data: Titan and Venus are opaque from the ground, Earth and Mars are not
  assert.deepEqual(['titan', 'venus', 'earth', 'mars', 'pluto', 'moon'].map(skyKindFromGround), ['opaque', 'opaque', 'air', 'air', 'none', 'none']);
  assert.equal(skyAt('venus', 0, 0, D22).sky.sun.hiddenBy, 'haze');
  // from orbit round Titan nothing is hidden by haze
  const up = createContext([{ id: 'o', name: 'Orbiter', type: 'station', motion: { kind: 'orbit', parent: 'titan', aKm: 4000, e: 0, iDeg: 0, omDeg: 0, wDeg: 0, m0Deg: 0, epochJd: D22 } }]);
  const sky = skyFrom(observerState({ kind: 'object', id: 'o' }, D22, up), D22, up);
  assert.equal(sky.opaque, false);
  assert.ok(sky.entries.every((e) => e.hiddenBy !== 'haze'));
});

test('Appendix B: Earth from the Moon is about 2.02 degrees wide on 2026-12-22 and stays between about 1.8 and 2.05 over a year', () => {
  const c = fromCentre('moon', 'earth', D22);
  near(c.sizeDeg, 2.02, 0.01, 'from the centre');
  near(c.sizeDeg, jplDisc('earth', 'moon', D22).angDiamDeg, 0.001, 'against the stored JPL answer');
  near(c.sizeDeg, 2.0189, 0.0005, 'exact figure');
  near(entry(skyAt('moon', 0, 0, D22).sky, 'earth').sizeDeg, 2.0285, 0.0005, 'from the middle of the near side');
  // a year, every six hours, from the middle of the near side (1,737 km nearer than the centre, so the range sits a
  // little higher than the brief's centre-to-centre "1.8 to 2.05": measured 1.8053 to 2.0594; centre: 1.7976 to 2.0494)
  let lo = Infinity, hi = -Infinity, cLo = Infinity, cHi = -Infinity;
  for (let k = 0; k <= 365 * 4; k++) {
    const jd = D22 + k / 4;
    const s = entry(skyAt('moon', 0, 0, jd).sky, 'earth').sizeDeg;
    lo = Math.min(lo, s); hi = Math.max(hi, s);
    // the same from the centre, by plain trigonometry
    const d = vlen(vsub(getState('earth', jd).r, getState('moon', jd).r)) * AU_KM;
    const cs = (2 * Math.asin(6378.1366 / d)) / DEG;
    cLo = Math.min(cLo, cs); cHi = Math.max(cHi, cs);
  }
  assert.ok(lo >= 1.79 && hi <= 2.07, `surface range ${lo.toFixed(4)} to ${hi.toFixed(4)}`);
  assert.ok(cLo >= 1.79 && cHi <= 2.055, `centre range ${cLo.toFixed(4)} to ${cHi.toFixed(4)}`);
  near(lo, 1.805, 0.003, 'smallest, from the surface');
  near(hi, 2.059, 0.003, 'largest, from the surface');
});

test('Appendix B: the Sun is 0.54 degrees wide from Earth and 0.33 from Mars on 2026-12-22', () => {
  const earth = skyAt('earth', 0, 0, D22).sky.sun, mars = skyAt('mars', 0, 0, D22).sky.sun;
  near(earth.sizeDeg, 0.54, 0.005, 'from Earth');
  near(mars.sizeDeg, 0.33, 0.01, 'from Mars');
  // exact figures: 0.5417 and 0.3249 (JPL: 0.5417 and 0.3249)
  near(earth.sizeDeg, 0.5417, 0.0003, 'from Earth, exact');
  near(mars.sizeDeg, 0.3249, 0.0003, 'from Mars, exact');
  near(fromCentre('earth', 'sun', D22).sizeDeg, jplDisc('sun', 'earth', D22).angDiamDeg, 0.0003, 'Earth, against the stored JPL answer');
  near(fromCentre('mars', 'sun', D22).sizeDeg, jplDisc('sun', 'mars', D22).angDiamDeg, 0.0003, 'Mars, against the stored JPL answer');
  assert.equal(earth.lit, 1);
  near(earth.mag, -26.78, 0.02, 'the Sun from Earth near perihelion');
  near(mars.mag - earth.mag, 5 * Math.log10(0.5417 / 0.3249), 0.01, 'fainter from Mars by the square of the distance');
});

test('Appendix B: from one spot on Europa Jupiter hangs almost still while its phase runs through a full cycle every 3.55 days', () => {
  const spec = surface('europa', 20, 340); // 28 degrees from the point under Jupiter
  let altLo = 90, altHi = -90, azLo = 360, azHi = 0, litLo = 1, litHi = 0, prev = null;
  const rising = [];
  for (let k = 0; k <= 30 * 24; k++) {
    const jd = D22 + k / 24;
    const j = entry(skyFrom(observerState(spec, jd, EMPTY), jd, EMPTY), 'jupiter');
    altLo = Math.min(altLo, j.altDeg); altHi = Math.max(altHi, j.altDeg);
    azLo = Math.min(azLo, j.azDeg); azHi = Math.max(azHi, j.azDeg);
    litLo = Math.min(litLo, j.lit); litHi = Math.max(litHi, j.lit);
    // times the lit fraction climbs through one half (interpolated)
    if (prev && prev.lit < 0.5 && j.lit >= 0.5) rising.push(jd - (1 / 24) * (j.lit - 0.5) / (j.lit - prev.lit));
    prev = j;
  }
  // measured: altitude 62.15 to 63.59, azimuth 133.96 to 137.44, phase 0.000 to 1.000, 8 cycles of 3.5540 days
  assert.ok(altHi - altLo < 3, `altitude stays within ${(altHi - altLo).toFixed(2)} degrees (${altLo.toFixed(2)} to ${altHi.toFixed(2)})`);
  assert.ok(azHi - azLo < 5, `azimuth stays within ${(azHi - azLo).toFixed(2)} degrees (${azLo.toFixed(2)} to ${azHi.toFixed(2)})`);
  assert.ok(litLo < 0.01 && litHi > 0.99, `phase runs from new to full (${litLo.toFixed(3)} to ${litHi.toFixed(3)})`);
  assert.ok(rising.length === 8 || rising.length === 9, `${rising.length} cycles in 30 days`);
  const period = (rising[rising.length - 1] - rising[0]) / (rising.length - 1);
  near(period, 3.55, 0.01, 'days per cycle of phase');
});

test('Appendix B: the Sun from Olympus Mons on 2026-12-22, against the brief and against JPL Horizons', () => {
  const site = JPL.olympusMons;
  assert.equal(site.lonEastDeg, 226.2);
  assert.equal(site.latCentricDeg, 18.65);
  const at = (jd) => skyAt('mars', 18.65, 226.2, jd);
  // the brief: about 55 degrees high and due east at 06:00 UT, about 37 degrees below the horizon at 18:00
  const am = at(civilToJd(2026, 12, 22, 6)), pm = at(civilToJd(2026, 12, 22, 18));
  near(am.sky.sun.altDeg, 55, 1, 'altitude at 06:00');
  near(am.sky.sun.azDeg, 90, 2, 'azimuth at 06:00 (due east)');
  assert.equal(bearingInWords(am.sky.sun.azDeg, am.obs.bearing), 'east');
  assert.equal(am.sky.sunUp, true);
  near(pm.sky.sun.altDeg, -37, 1, 'altitude at 18:00');
  assert.equal(pm.sky.sunUp, false);
  assert.equal(pm.sky.sun.hiddenBy, 'host');
  // exact figures here: 55.172 and 89.657 at 06:00; -36.806 and 307.709 at 18:00.
  // JPL Horizons (stored): 55.165 and 89.648; -36.798 and 307.707.
  near(am.sky.sun.altDeg, 55.172, 0.002, 'exact altitude at 06:00');
  near(am.sky.sun.azDeg, 89.657, 0.002, 'exact azimuth at 06:00');
  near(pm.sky.sun.altDeg, -36.806, 0.002, 'exact altitude at 18:00');
  near(pm.sky.sun.azDeg, 307.709, 0.002, 'exact azimuth at 18:00');
  // every two hours through the day against Horizons: the two directions agree to 0.03 degrees
  assert.equal(site.rows.length, 13);
  let worst = 0;
  for (const row of site.rows) {
    const { sky } = at(row.jd);
    const miss = angleDeg(azAltVector(sky.sun.azDeg, sky.sun.altDeg), azAltVector(row.azDeg, row.elDeg));
    worst = Math.max(worst, miss);
    assert.ok(miss < 0.03, `${row.ut}: ${miss.toFixed(4)} degrees from Horizons (az ${sky.sun.azDeg.toFixed(3)} / ${row.azDeg}, alt ${sky.sun.altDeg.toFixed(3)} / ${row.elDeg})`);
    near(sky.sun.sizeDeg, row.angDiamArcsec / 3600, 0.0003, `${row.ut}: the Sun's width`);
  }
  assert.ok(worst > 0, 'compared something');
  // The longitude convention is the right way round: where the app puts the Sun at the zenith, so does Horizons.
  const z = JPL.zenithCheck;
  assert.ok(z.rows[0].elDeg > 89.97, `Horizons elevation at the app's sub-solar site: ${z.rows[0].elDeg}`);
  assert.ok(skyAt('mars', z.latCentricDeg, z.lonEastDeg, z.rows[0].jd).sky.sun.altDeg > 89.99, 'and the app agrees with itself');
  // (read the other way round, as 226.2 W, the same figures put the Sun 29 degrees BELOW the horizon at 06:00, not 55 above)
  near(skyAt('mars', 18.65, 360 - 226.2, civilToJd(2026, 12, 22, 6)).sky.sun.altDeg, -28.9, 0.5, 'the wrong convention is far off');
});

// ---- the observer --------------------------------------------------------------------------------------------------------

/** The example scenario with every base given a place (the picker's job in the app) and one left without. */
function exampleWithPlaces() {
  const sc = exampleScenario(D22);
  const objects = structuredClone(sc.objects);
  const olympus = objects.find((o) => o.id === 'ex-olympus'), vesta = objects.find((o) => o.id === 'ex-vesta');
  Object.assign(olympus.motion, { lat: 18.65, lon: 226.2, altM: 0 });
  delete vesta.motion.lat; delete vesta.motion.lon; delete vesta.motion.altM;
  return objects;
}

test('every object of the example scenario gives a usable place, at the start, under way and after arrival', () => {
  const objects = exampleWithPlaces();
  const ctx = createContext(objects);
  const ardent = objects.find((o) => o.id === 'ex-ardent').motion.stops;
  const hermes = objects.find((o) => o.id === 'ex-hermes').motion.stops;
  const far = objects.find((o) => o.id === 'ex-farhorizon').motion.stops;
  const dates = {
    start: D22,
    'Ardent mid-route': 0.5 * (ardent[0].departJd + ardent[1].arriveJd) + 0.01,
    'Ardent at Mars': ardent[1].arriveJd + 5,
    'Hermes mid-route': 0.5 * (hermes[0].departJd + hermes[1].arriveJd),
    'Far Horizon mid-route': 0.5 * (far[0].departJd + far[1].arriveJd) - 3,
    'after every arrival': far[1].arriveJd + 400,
  };
  const kinds = {};
  for (const [when, jd] of Object.entries(dates)) {
    for (const o of objects) {
      const obs = observerState(specForObject(o), jd, ctx);
      if (o.id === 'ex-vesta') {
        // a base with no latitude and longitude: never guessed
        assert.equal(obs.ok, false);
        assert.equal(obs.reason, 'needs-location');
        assert.equal(obs.body, 'vesta');
        assert.equal(obs.objectId, 'ex-vesta');
        continue;
      }
      assertSound(obs, `${o.name}, ${when}`);
      assert.equal(obs.id, o.id);
      (kinds[o.id] ??= []).push(obs.kind);
      const sky = skyFrom(obs, jd, ctx);
      assert.ok(sky.sun.dir.every(Number.isFinite) && sky.entries.length > 3, `${o.name}, ${when}: a sky`);
      assert.ok(describeSky(obs, sky, jd).startsWith(obs.label), 'the description starts with the place');
    }
  }
  assert.deepEqual(kinds['ex-gateway'], Array(6).fill('orbit'));
  assert.deepEqual(kinds['ex-yards'], Array(6).fill('space'));
  assert.deepEqual(kinds['ex-olympus'], Array(6).fill('surface'));
  assert.deepEqual(kinds['ex-perimeter'], Array(6).fill('orbit'));
  assert.deepEqual(kinds['ex-ardent'], ['orbit', 'flight', 'orbit', 'orbit', 'orbit', 'orbit']);
  assert.deepEqual(kinds['ex-hermes'], ['orbit', 'orbit', 'orbit', 'flight', 'flight', 'orbit']);
  assert.deepEqual(kinds['ex-farhorizon'], ['orbit', 'orbit', 'orbit', 'flight', 'flight', 'orbit']);
  // the labels say where, in plain words
  const label = (id, jd) => observerState({ kind: 'object', id }, jd, ctx).label;
  assert.equal(label('ex-olympus', D22), 'Olympus Base, on Mars at 18.65° N, 226.20° E');
  assert.equal(label('ex-gateway', D22), 'Gateway Station, in orbit around Earth, 35,786 km up');
  assert.equal(label('ex-yards', D22), 'Tsiolkovsky Yards, at the L2 point of Earth and the Moon');
  assert.equal(label('ex-ardent', D22), 'Ardent, parked in orbit around Earth, 300 km up');
  assert.equal(label('ex-ardent', dates['Ardent mid-route']), 'Ardent, under way from Earth to Mars, under thrust at 0.30 g');
  assert.equal(label('ex-hermes', dates['Hermes mid-route']), 'Hermes, under way from Earth to Mars, coasting');
  // given a place, the Vesta camp works too
  const placed = structuredClone(objects);
  Object.assign(placed.find((o) => o.id === 'ex-vesta').motion, { lat: -20, lon: 100 });
  const camp = observerState({ kind: 'object', id: 'ex-vesta' }, D22, createContext(placed));
  assertSound(camp, 'Vesta Mining Camp with a place');
  assert.equal(camp.kind, 'surface');
  assert.equal(camp.host, 'vesta');
});

test('the torch ship feels its 0.3 g, "up" is along the thrust, and it flips at the midpoint', () => {
  const objects = exampleWithPlaces();
  const ctx = createContext(objects);
  const ship = objects.find((o) => o.id === 'ex-ardent');
  const [a, b] = ship.motion.stops;
  const mid = 0.5 * (a.departJd + b.arriveJd);
  const leg = legData(ship, 0, ctx);
  const along = vscale(vsub(leg.P1, leg.P0), 1 / vlen(vsub(leg.P1, leg.P0))); // from Earth's place at departure to Mars's at arrival
  for (const [frac, sign] of [[0.1, 1], [0.3, 1], [0.49, 1], [0.51, -1], [0.7, -1], [0.95, -1]]) {
    const jd = a.departJd + frac * (b.arriveJd - a.departJd);
    const obs = observerState(specForObject(ship), jd, ctx);
    assertSound(obs, `Ardent at ${frac}`);
    assert.equal(obs.kind, 'flight');
    assert.equal(obs.host, null);
    near(obs.thrust.g, 0.3, 0.001, `thrust at ${frac}`);
    near(vdot(obs.axes.up, obs.thrust.dir), 1, 1e-12, 'up is the thrust');
    near(vdot(obs.thrust.dir, along), sign, 1e-9, sign > 0 ? 'speeding up towards Mars' : 'braking, engine towards Mars');
    // it is where the app draws it
    near(vlen(vsub(obs.pos, leg.P0)) / leg.D, frac < 0.5 ? 2 * frac * frac : 1 - 2 * (1 - frac) * (1 - frac), 1e-9, 'place along the line');
  }
  // right at the flip the difference is taken on one side only, never across it
  for (const jd of [mid - 1e-6, mid, mid + 1e-6]) {
    const f = feltAcceleration(ship, jd, ctx);
    near(f.g, 0.3, 0.001, 'thrust at the flip');
    near(vdot(f.dir, along), jd < mid ? 1 : -1, 1e-9, 'side of the flip');
  }
  // thrusting straight along its course it has no "ahead" on deck: bearings are taken from ecliptic north instead
  const obs = observerState(specForObject(ship), a.departJd + 2, ctx);
  assert.equal(obs.bearing, 'compass');
  assert.equal(obs.azimuthRef, 'ecliptic-north');
  // the slow probe: 0.01 g
  const probe = objects.find((o) => o.id === 'ex-farhorizon');
  const p = observerState(specForObject(probe), probe.motion.stops[0].departJd + 30, ctx);
  near(p.thrust.g, 0.01, 0.0001, 'Far Horizon');
});

test('a torch leg solved under gravity: the differenced velocity, less gravity, gives back the solver\'s own thrust', () => {
  const t0 = D22 + 5;
  const spec = { profile: 'thrust', mode: 'rendezvous', accelG: 0.3 };
  const solved = solveThrustLegNow({ ref: 'earth', departJd: t0 }, { ref: 'mars' }, t0, spec, EMPTY);
  assert.ok(solved.ok && solved.refined, 'the leg was refined under gravity');
  const ship = { id: 'kestrel', name: 'Kestrel', type: 'ship', motion: { kind: 'route', profile: 'thrust', accelG: 0.3, stops: [
    { ref: 'earth', arriveJd: null, departJd: t0 }, { ref: 'mars', arriveJd: solved.arriveJd + 2 / 1440, departJd: null }] } };
  const ctx = createContext([ship]);
  const sol = legSolution(legData(ship, 0, ctx));
  assert.ok(sol.gravityRefined, 'flying the refined solution');
  const T = sol.arriveJd - t0;
  for (const frac of [0.05, 0.25, 0.45, 0.55, 0.8, 0.97]) {
    const jd = t0 + frac * T;
    const exact = feltAcceleration(ship, jd, ctx), diff = feltAcceleration(ship, jd, ctx, { numeric: true });
    assert.equal(exact.method, 'solver');
    assert.equal(diff.method, 'differenced');
    near(exact.g, 0.3, 1e-9, 'the solver\'s thrust');
    near(diff.g, 0.3, 3e-4, `differenced thrust at ${frac}`);
    assert.ok(angleDeg(exact.dir, diff.dir) < 0.05, `direction at ${frac}: ${angleDeg(exact.dir, diff.dir)} degrees apart`);
    const obs = observerState(specForObject(ship), jd, ctx);
    assertSound(obs, `Kestrel at ${frac}`);
    near(vdot(obs.axes.up, exact.dir), 1, 1e-12, 'up is the thrust');
    // it leaves with Earth's sideways speed, so its course is not along the thrust and "ahead" means something
    assert.equal(obs.bearing, 'heading');
    assert.equal(obs.azimuthRef, 'travel');
    assert.ok(vdot(obs.axes.north, obs.vel) > 0, 'north is the direction of travel, laid flat');
  }
  // the thrust swings round at the flip
  const before = feltAcceleration(ship, sol.flipJd - 0.01, ctx).dir, after = feltAcceleration(ship, sol.flipJd + 0.01, ctx).dir;
  assert.ok(angleDeg(before, after) > 150, `the flip turns the thrust by ${angleDeg(before, after).toFixed(1)} degrees`);
  // once the solution has arrived the ship is parked at Mars, even in the two minutes before the stop's own time
  const late = observerState(specForObject(ship), sol.arriveJd + 1 / 1440, ctx);
  assert.equal(late.kind, 'orbit');
  assert.equal(late.host, 'mars');
});

test('the coasting freighter feels nothing, and "up" is ecliptic north', () => {
  const objects = exampleWithPlaces();
  const ctx = createContext(objects);
  const ship = objects.find((o) => o.id === 'ex-hermes');
  const [a, b] = ship.motion.stops;
  const leg = legData(ship, 0, ctx);
  const check = (what) => {
    let worst = 0;
    for (let k = 1; k < 60; k++) {
      const jd = a.departJd + (k / 60) * (b.arriveJd - a.departJd);
      const f = feltAcceleration(ship, jd, ctx);
      worst = Math.max(worst, f.g);
      const obs = observerState(specForObject(ship), jd, ctx);
      assertSound(obs, `Hermes ${k}`);
      assert.equal(obs.kind, 'flight');
      assert.equal(obs.thrust, null);
      assert.deepEqual(obs.axes.up, [0, 0, 1]);
      assert.equal(obs.bearing, 'heading');
      assert.equal(obs.azimuthRef, 'travel');
      near(angleDeg(obs.axes.north, [obs.vel[0], obs.vel[1], 0]), 0, 1e-6, 'north is the direction of travel, laid flat');
    }
    assert.ok(worst < 1e-6, `${what}: the felt acceleration never exceeds ${worst.toExponential(2)} g`);
  };
  check('two-body path (before the N-body result is in)');
  const nb = computeTrajectoryNow('ballistic', leg.nbodyParams);
  assert.ok(nb.ok, 'the N-body leg converged');
  check('N-body path');
});

test('a ship parked at Mars is hundreds of kilometres up, not at the centre, and Mars fills much of its sky', () => {
  const objects = exampleWithPlaces();
  const ctx = createContext(objects);
  const ship = objects.find((o) => o.id === 'ex-hermes');
  const arrive = ship.motion.stops[1].arriveJd;
  const jd = arrive + 10;
  const obs = observerState(specForObject(ship), jd, ctx);
  assertSound(obs, 'Hermes at Mars');
  assert.equal(obs.kind, 'orbit');
  assert.equal(obs.host, 'mars');
  assert.equal(obs.illustrative, true, 'the parking orbit is an assumption, and says so');
  assert.match(obs.note, /assumed parking orbit/);
  assert.equal(obs.label, 'Hermes, parked in orbit around Mars, 300 km up');
  near(obs.altKm, 300, 0.5, 'the app\'s default parking altitude');
  near(obs.hostDistKm, 3396.19 + 300, 0.5, 'distance from the centre');
  assert.ok(vlen(vsub(obs.pos, getState('mars', jd).r)) * AU_KM > 3600, 'not the centre');
  near(obs.dipDeg, Math.acos(3396.19 / 3696.19) / DEG, 0.01, 'dip of the horizon');
  // it is in the equatorial plane, going round at the circular speed
  const rel = vsub(obs.pos, getState('mars', jd).r), vel = vsub(obs.vel, getState('mars', jd).v);
  const r = vlen(rel);
  near(vlen(vel), Math.sqrt(getMu('mars') / r), 1e-9, 'circular speed (AU/day)');
  near(vdot(rel, vel), 0, 1e-12, 'moving at right angles to the line from the centre');
  const period = parkingOrbit('mars', 300, arrive, jd).periodDays;
  near(period * 24, 1.9, 0.1, 'about 1.9 hours round');
  const half = observerState(specForObject(ship), jd + period / 2, ctx);
  near(angleDeg(vsub(half.pos, getState('mars', jd + period / 2).r), rel), 180, 0.5, 'half a turn later it is on the far side');
  // Mars from there
  const sky = skyFrom(obs, jd, ctx);
  const mars = entry(sky, 'mars');
  assert.equal(mars.isHost, true);
  assert.ok(mars.sizeDeg > 120 && mars.sizeDeg < 140, `Mars spans ${mars.sizeDeg.toFixed(1)} degrees`);
  near(mars.altDeg, -90, 1e-6, 'straight down');
  assert.equal(mars.above, true, 'in view from orbit');
  // a stop's own parking altitude wins over the default
  const custom = structuredClone(objects);
  custom.find((o) => o.id === 'ex-hermes').motion.stops[1].parkAltKm = 500;
  const high = observerState({ kind: 'object', id: 'ex-hermes' }, jd, createContext(custom));
  near(high.altKm, 500, 0.5, 'the stop\'s own parking altitude');
  // before departure the same holds at Earth
  const early = observerState(specForObject(ship), D22, ctx);
  assert.equal(early.host, 'earth');
  near(early.altKm, 300, 0.5, 'parked at Earth before it leaves');
});

test('places on a world: the ellipsoid, the local axes, the dip of the horizon', () => {
  for (const [body, lat, lon, altM] of [['mars', 18.65, 226.2, 0], ['earth', 51.5, 0, 0], ['earth', 90, 0, 0], ['earth', -90, 123, 0], ['earth', 0, 0, 8848],
    ['mars', -42, 70, -7000], ['europa', 0, 0, 0], ['io', 30, 200, 0], ['moon', -89.9, 0, 0], ['vesta', 45, 45, 0], ['phobos', 0, 0, 0], ['titan', 10, 10, 0]]) {
    const obs = observerState(surface(body, lat, lon, altM), D22, EMPTY);
    assertSound(obs, `${body} ${lat} ${lon}`);
    assert.equal(obs.kind, 'surface');
    assert.equal(obs.host, body);
    assert.equal(obs.eyeM, EYE_HEIGHT_M);
    assert.equal(obs.bearing, 'compass');
    const [a, , c] = radiiOf(getBody(body));
    assert.ok(obs.hostRadiusKm <= a + 1e-9 && obs.hostRadiusKm >= c - 1e-9, 'the radius lies between the polar and equatorial ones');
    near(obs.altKm, altM / 1000 + 0.002, 1e-9, 'height of the eye');
    // the dip is acos(R / (R + h)), h being the eye's height above the ground it stands on: a place with an
    // altitude stands on ground at that height (a base on a mountain), so h is always the 2 m of the eye
    const ground = obs.hostRadiusKm + altM / 1000, h = 0.002;
    near(obs.dipDeg, Math.acos(ground / (ground + h)) / DEG, 1e-9, 'dip');
    // surfacePoint gives the place itself; the observer stands 2 m above it along `up`
    const p = surfacePoint(body, lat, lon, altM, D22);
    near(vlen(vsub(vsub(obs.pos, p.pos), vscale(p.axes.up, 0.002 / AU_KM))) * AU_KM, 0, 1e-6, 'eye height above the place');
    near(p.hostRadiusKm, obs.hostRadiusKm, 1e-12, 'radius');
    // up leans away from the centre line only by the world's flattening (most on lumpy Vesta: 12 degrees at 45 N);
    // north points to the pole
    const centreLine = vsub(p.pos, getState(body, D22).r);
    assert.ok(angleDeg(centreLine, p.axes.up) < 13, `${body}: up is ${angleDeg(centreLine, p.axes.up).toFixed(2)} degrees from the line from the centre`);
    if (Math.abs(lat) < 89) assert.ok(vdot(p.axes.north, observerState(surface(body, 89.99, lon), D22, EMPTY).axes.up) > 0, 'north points towards the north pole');
  }
  // Mars is flattened: at 18.65 N the surface is 3394.13 km from the centre and "up" leans 0.2 degrees polewards
  const mars = surfacePoint('mars', 18.65, 226.2, 0, D22);
  near(mars.hostRadiusKm, 3394.129, 0.001, 'Mars radius at Olympus Mons');
  near(angleDeg(vsub(mars.pos, getState('mars', D22).r), mars.axes.up), 0.206, 0.002, 'planetodetic minus planetocentric latitude');
  // a place carried round by its world moves with it: Earth's equator at 465 m/s
  const eq = observerState(surface('earth', 0, 0), D22, EMPTY);
  near(vlen(vsub(eq.vel, getState('earth', D22).v)) * AU_KM / 86400, 0.4651, 0.0005, 'equatorial speed, km/s');
  // Never pass invention off as data: where the app had to make up a world's spin (Nereid has no measured pole),
  // the place is flagged and says why; Mars, with a measured one, is not
  const nereid = observerState(surface('nereid', 10, 20), D22, EMPTY);
  assertSound(nereid, 'Nereid');
  assert.equal(nereid.illustrative, true);
  assert.match(nereid.note, /made up/);
  assert.equal(observerState(surface('mars', 10, 20), D22, EMPTY).illustrative, false);
  // standing on high ground the horizon is still the one seen from eye height (the place is not on a mast)
  near(observerState(surface('earth', 0, 0, 8848), D22, EMPTY).dipDeg, 0.0453, 0.0005, 'dip standing on ground at 8,848 m');
  assert.equal(surfacePoint('nowhere', 0, 0, 0, D22), null);
  assert.equal(surfacePoint('mars', NaN, 0, 0, D22), null);
});

test('what cannot be viewed says why, and never comes back as NaN', () => {
  // no solid surface
  for (const body of ['sun', 'jupiter', 'saturn', 'uranus', 'neptune']) {
    const obs = observerState(surface(body, 0, 0), D22, EMPTY);
    assert.equal(obs.ok, false);
    assert.equal(obs.reason, 'not-solid', body);
    assert.equal(isSolidWorld(body), false);
  }
  assert.equal(observerState(surface('sun', 0, 0), D22, EMPTY).label, 'The Sun has no solid surface to stand on');
  for (const body of ['mercury', 'venus', 'earth', 'moon', 'mars', 'titan', 'pluto', 'ceres']) assert.equal(isSolidWorld(body), true, body);
  // unknown things
  assert.equal(observerState(surface('planet-x', 0, 0), D22, EMPTY).reason, 'missing');
  assert.equal(observerState({ kind: 'object', id: 'nobody' }, D22, EMPTY).reason, 'missing');
  assert.equal(observerState(null, D22, EMPTY).reason, 'missing');
  assert.equal(observerState(surface('mars', 0, 0), NaN, EMPTY).reason, 'missing');
  assert.equal(observerState(surface('mars', 'north', 0), D22, EMPTY).reason, 'missing');
  const things = [
    { id: 'later', name: 'Later', type: 'station', existsFromJd: D22 + 100, motion: { kind: 'orbit', parent: 'earth', aKm: 7000, epochJd: D22 } },
    { id: 'gone', name: 'Gone', type: 'station', existsUntilJd: D22 - 100, motion: { kind: 'orbit', parent: 'earth', aKm: 7000, epochJd: D22 } },
    { id: 'cloud', name: 'Cloud City', type: 'base', motion: { kind: 'colocated', parent: 'jupiter', label: 'Surface' } },
    { id: 'cloud2', name: 'Cloud Two', type: 'base', motion: { kind: 'colocated', parent: 'jupiter', lat: 0, lon: 0 } },
    { id: 'lost', name: 'Lost', type: 'station', motion: { kind: 'orbit', parent: 'atlantis', aKm: 7000 } },
    { id: 'tug', name: 'Tug', type: 'ship', motion: { kind: 'colocated', parent: 'hub' } },
    { id: 'hub', name: 'Hub', type: 'station', motion: { kind: 'orbit', parent: 'mars', aKm: 9000, e: 0, iDeg: 30, omDeg: 0, wDeg: 0, m0Deg: 40, epochJd: D22 } },
    { id: 'depot', name: 'Depot', type: 'station', motion: { kind: 'colocated', parent: 'mars' } },
    { id: 'lander', name: 'Lander', type: 'other', motion: { kind: 'colocated', parent: 'moon', label: 'Landed' } },
    { id: 'buoy', name: 'Buoy', type: 'other', motion: { kind: 'fixed', x: 2, y: 1, z: 0.1 } },
    { id: 'sunwatch', name: 'Sunwatch', type: 'station', motion: { kind: 'orbit', parent: 'sun', aKm: 0.5 * AU_KM, e: 0, iDeg: 0, omDeg: 0, wDeg: 0, m0Deg: 0, epochJd: D22 } },
    { id: 'ferry', name: 'Ferry', type: 'ship', motion: { kind: 'route', profile: 'linear', stops: [{ ref: 'hub', arriveJd: null, departJd: D22 + 50 }, { ref: 'earth', arriveJd: D22 + 90, departJd: null }] } },
    { id: 'diver', name: 'Diver', type: 'probe', motion: { kind: 'route', profile: 'linear', stops: [{ ref: 'earth', arriveJd: null, departJd: D22 + 5 }, { ref: 'sun', arriveJd: D22 + 60, departJd: null }] } },
  ];
  const ctx = createContext(things);
  const at = (id, jd = D22) => observerState({ kind: 'object', id }, jd, ctx);
  assert.equal(at('later').reason, 'not-yet');
  assert.match(at('later').label, /does not exist yet/);
  assert.equal(at('gone').reason, 'not-yet');
  assert.match(at('gone').label, /no longer exists/);
  assert.equal(at('cloud').reason, 'not-solid');
  assert.equal(at('cloud2').reason, 'not-solid');
  assert.equal(at('lost').reason, 'missing');
  assert.equal(at('lander').reason, 'needs-location', 'a label saying "landed" means the ground');
  assert.equal(at('lander').body, 'moon');
  // docked: the parent's place, under the docked thing's own name
  const tug = at('tug'), hub = at('hub');
  assertSound(tug, 'Tug');
  assert.deepEqual(tug.pos, hub.pos);
  assert.equal(tug.id, 'tug');
  assert.equal(tug.label, `Tug, docked at ${hub.label}`);
  // a ship waiting at a station is at the station; under way it is in flight; at Earth it is parked in orbit
  const ferry = at('ferry');
  assert.deepEqual(ferry.pos, hub.pos);
  assert.match(ferry.label, /^Ferry, docked at Hub, in orbit around Mars/);
  assert.equal(at('ferry', D22 + 70).kind, 'flight');
  assert.equal(at('ferry', D22 + 70).thrust, null, 'a straight line at steady speed is felt as coasting');
  assert.equal(at('ferry', D22 + 95).label, 'Ferry, parked in orbit around Earth, 300 km up');
  // a station merely "at" a world is never put at its centre: an assumed parking orbit, flagged
  const depot = at('depot');
  assertSound(depot, 'Depot');
  assert.equal(depot.kind, 'orbit');
  assert.equal(depot.illustrative, true);
  near(depot.altKm, 300, 0.5, 'default parking altitude');
  // open space: at rest, "ahead" is the Sun; circling the Sun, the direction of travel
  const buoy = at('buoy');
  assertSound(buoy, 'Buoy');
  assert.equal(buoy.kind, 'space');
  assert.equal(buoy.azimuthRef, 'sun');
  near(angleDeg(buoy.axes.north, [-2, -1, 0]), 0, 1e-9, 'north is towards the Sun, laid flat');
  const sw = at('sunwatch');
  assertSound(sw, 'Sunwatch');
  assert.equal(sw.kind, 'space');
  assert.equal(sw.host, null);
  assert.equal(sw.azimuthRef, 'travel');
  // nowhere to park at the Sun
  assert.equal(at('diver', D22 + 70).reason, 'not-solid');
  assertSound(at('diver', D22 + 30), 'Diver on its way');
  // the user's other objects are in the sky list: direction and distance only
  const sky = skyFrom(hub, D22, ctx);
  const names = sky.entries.filter((e) => e.kind === 'object').map((e) => e.id);
  assert.ok(!names.includes('hub') && !names.includes('tug') && !names.includes('ferry'), 'not itself, nor anything docked with it');
  assert.ok(!names.includes('later') && !names.includes('gone'), 'nor things that do not exist on the date');
  for (const id of ['depot', 'buoy', 'sunwatch', 'lander', 'diver']) assert.ok(names.includes(id), `${id} is listed`);
  for (const e of sky.entries.filter((x) => x.kind === 'object')) {
    assert.equal(e.sizeDeg, 0);
    assert.ok(Number.isNaN(e.mag));
    assert.ok(e.dir.every(Number.isFinite) && e.distKm > 0 && Number.isFinite(e.azDeg) && Number.isFinite(e.altDeg), `${e.id}: direction and distance`);
    assert.ok(typeof e.above === 'boolean');
  }
  assert.equal(entry(sky, 'buoy').type, 'other');
  // the depot circles Mars 300 km up, as the hub does higher: it is thousands of km away, not at the planet's centre
  assert.ok(entry(sky, 'depot').distKm > 2000 && entry(sky, 'depot').distKm < 13000, `${entry(sky, 'depot').distKm} km`);
});

// ---- the sky ----------------------------------------------------------------------------------------------------------------

test('the sky list: what is in it, what hides what, and the Sun behind a world', () => {
  const { obs, sky } = skyAt('europa', 0, 0, D22);
  // the Sun first, then brightest first
  assert.equal(sky.entries[0], sky.sun);
  const mags = sky.entries.filter((e) => e.kind === 'body' && Number.isFinite(e.mag)).map((e) => e.mag);
  assert.deepEqual(mags, [...mags].sort((a, b) => a - b));
  // Jupiter and the other moons of Jupiter are listed; the ground underfoot is flagged as the host
  for (const id of ['jupiter', 'io', 'ganymede', 'callisto']) assert.ok(entry(sky, id), id);
  const ground = entry(sky, 'europa');
  assert.ok(ground.isHost && !ground.above && ground.altDeg < -89.9);
  // it is night at the sub-Jupiter point on this date: the Sun and everything near it is behind Europa
  assert.equal(sky.sunUp, false);
  assert.equal(sky.sun.hiddenBy, 'host');
  assert.equal(sky.sunVisible, 1, 'not eclipsed by another world (the horizon does not count)');
  assert.equal(sky.eclipsedBy, null);
  for (const e of sky.entries) {
    if (e.isHost) continue;
    assert.equal(e.above, e.altDeg + e.sizeDeg / 2 > -obs.dipDeg, `${e.name}: above the true horizon`);
    if (!e.above) assert.equal(e.hiddenBy, 'host', e.name);
    assert.ok(e.azDeg >= 0 && e.azDeg < 360 && Math.abs(e.altDeg) <= 90, `${e.name}: azimuth and altitude in range`);
    near(vlen(e.dir), 1, 1e-12, `${e.name}: unit direction`);
  }
  // only things brighter than magnitude 6.5, or showing a disc, or of Jupiter's family and above the horizon
  for (const e of sky.entries) {
    if (e.kind !== 'body' || e.isHost || e.id === 'sun') continue;
    const family = ['jupiter', 'io', 'ganymede', 'callisto', 'amalthea', 'himalia'].includes(e.id);
    assert.ok(e.mag < 6.5 || e.sizeDeg >= 1 / 60 || (family && e.above), `${e.name}: mag ${e.mag}, ${e.sizeDeg} degrees`);
  }
  // a moon passing behind Jupiter is hidden by Jupiter: look for one over a few days
  let hidden = null;
  for (let k = 0; k < 24 * 8 && !hidden; k++) {
    const jd = D22 + k / 24;
    const s = skyFrom(observerState(surface('europa', 0, 0), jd, EMPTY), jd, EMPTY);
    hidden = s.entries.find((e) => e.hiddenBy === 'jupiter') ?? null;
    if (hidden) assert.ok(hidden.distKm > entry(s, 'jupiter').distKm, `${hidden.name} is beyond Jupiter`);
  }
  assert.ok(hidden, 'something went behind Jupiter within eight days');
  // lit fraction and phase: Earth from the Moon is the complement of the Moon from Earth
  const fromMoon = entry(skyFrom(centreOf('moon', D22), D22, EMPTY), 'earth').lit, fromEarth = entry(skyFrom(centreOf('earth', D22), D22, EMPTY), 'moon').lit;
  near(fromMoon + fromEarth, 1, 0.001, 'the phases of Earth and Moon are complementary');
  near(fromMoon * 100, jplDisc('earth', 'moon', D22).litPercent, 0.1, 'lit fraction against the stored JPL answer');
  // brightness: the full Moon from Earth is near magnitude -12.7, Venus near -4, Jupiter near -2.5
  const full = civilToJd(2026, 12, 24, 1, 28); // full Moon of December 2026
  near(entry(skyFrom(centreOf('earth', full), full, EMPTY), 'moon').mag, -12.7, 0.5, 'full Moon');
  const fromEarthSky = skyFrom(centreOf('earth', D22), D22, EMPTY);
  near(entry(fromEarthSky, 'jupiter').mag, -2.5, 0.5, 'Jupiter from Earth');
  near(entry(fromEarthSky, 'venus').mag, -4.3, 0.7, 'Venus from Earth');
  assert.equal(skyFrom({ ok: false, reason: 'missing', label: 'x' }, D22, EMPTY), null);
});

// ---- events ------------------------------------------------------------------------------------------------------------

test('events on Earth: at the equinox a day at the equator lasts about 12 hours, with noon midway', () => {
  const spec = surface('earth', 0, 0);
  const jd = civilToJd(2027, 3, 20, 0);
  const rise = nextEvent(spec, jd, EMPTY, 'sunrise');
  const noon = nextEvent(spec, rise.jd, EMPTY, 'noon');
  const set = nextEvent(spec, rise.jd, EMPTY, 'sunset');
  // measured: 12 h 2.3 min (the Sun's upper edge, no refraction; with refraction the real figure is 12 h 7 min)
  near((set.jd - rise.jd) * 24, 12, 0.08, 'hours of daylight');
  near((noon.jd - 0.5 * (rise.jd + set.jd)) * 1440, 0, 0.5, 'noon is midway, minutes');
  near(noon.altDeg, 90, 0.3, 'the Sun passes overhead');
  near(rise.jd, civilToJd(2027, 3, 20, 6, 6), 2 / 1440, 'sunrise at Greenwich\'s meridian, about 06:06 UT');
  assert.equal(rise.text, 'Sunrise in 6 h 6 min, at 2027-03-20 06:06 UTC.');
  assert.match(set.text, /^Sunset in 12 h \d+ min, at 2027-03-20 18:0\d UTC\.$/);
  assert.match(noon.text, /^Local noon in 6 h \d+ min, at 2027-03-20 12:0\d UTC, with the Sun 90° above the horizon\.$/);
  // refined to about a second: the Sun's upper edge is on the true horizon at the moment given
  for (const e of [rise, set]) {
    const obs = observerState(spec, e.jd, EMPTY);
    const sun = skyFrom(obs, e.jd, EMPTY).sun;
    near(sun.altDeg + sun.sizeDeg / 2 + obs.dipDeg, 0, 0.005, 'upper edge on the horizon');
  }
  // an event is strictly later than the moment asked from: asking again from the very moment found moves on to
  // the following one (so a "next sunrise" button never sticks)
  near(nextEvent(spec, rise.jd, EMPTY, 'sunrise').jd - rise.jd, 1, 0.002, 'the following sunrise is a day later');
  near(nextEvent(spec, set.jd, EMPTY, 'sunset').jd - set.jd, 1, 0.002, 'the following sunset is a day later');
  near(nextEvent(spec, noon.jd, EMPTY, 'noon').jd - noon.jd, 1, 0.002, 'the following noon is a day later');
  // a minute before noon, the next noon is that one, not tomorrow's
  near(nextEvent(spec, noon.jd - 1 / 1440, EMPTY, 'noon').jd, noon.jd, 2 / 86400, 'noon a minute ahead');
  // the polar night and the midnight Sun have no sunrise or sunset within three turns: the search looks on, up to an
  // orbit ahead, and finds where they end (tests/numeric/skyview-fixes.test.mjs compares these with JPL Horizons).
  // Measured: 2027-03-20 04:14 UTC and 2027-03-21 16:57 UTC.
  near(nextEvent(surface('earth', 89.9, 0), D22, EMPTY, 'sunrise').jd, civilToJd(2027, 3, 20, 4, 15), 10 / 1440, 'the end of the polar night at 89.9 N');
  near(nextEvent(surface('earth', -89.9, 0), D22, EMPTY, 'sunset').jd, civilToJd(2027, 3, 21, 16, 57), 10 / 1440, 'the end of the midnight Sun at 89.9 S');
  // at a pole of Mercury the Sun goes round on the horizon and never crosses it: null, no error
  assert.equal(nextEvent(surface('mercury', 90, 0), D22, EMPTY, 'sunrise'), null);
  assert.equal(nextEvent(surface('earth', 0, 0), D22, EMPTY, 'teatime'), null);
  assert.equal(nextEvent(surface('jupiter', 0, 0), D22, EMPTY, 'sunrise'), null);
});

test('events elsewhere: a day on the Moon lasts about 29.5 Earth days; a ship in flight has no sunrise', () => {
  const spec = surface('moon', 0, 0);
  const first = nextEvent(spec, D22, EMPTY, 'sunrise');
  const second = nextEvent(spec, first.jd + 0.01, EMPTY, 'sunrise');
  near(second.jd - first.jd, 29.53, 0.4, 'days from sunrise to sunrise on the Moon'); // measured 29.60 (it ranges from 29.3 to 29.8)
  const set = nextEvent(spec, first.jd, EMPTY, 'sunset');
  near(set.jd - first.jd, 14.77, 0.4, 'about half of that in daylight');
  assert.match(first.text, /^Sunrise in 24 d \d+ h, at 2027-01-15 /);
  // Mercury turns three times for one day of its own (176 Earth days): the search still reaches its next sunrise
  const mercury = nextEvent(surface('mercury', 0, 90), D22, EMPTY, 'sunrise');
  const again = nextEvent(surface('mercury', 0, 90), mercury.jd + 1, EMPTY, 'sunrise');
  near(again.jd - mercury.jd, 175.9, 1.5, 'a day on Mercury');
  // Mars, at Olympus Mons: sunrise, then noon, then sunset, a little over 24.6 hours from one sunrise to the next
  const om = surface('mars', 18.65, 226.2);
  const r1 = nextEvent(om, D22, EMPTY, 'sunrise'), r2 = nextEvent(om, r1.jd + 0.01, EMPTY, 'sunrise');
  near((r2.jd - r1.jd) * 24, 24.66, 0.03, 'a sol');
  // ships: parked in orbit they have sunrises (every orbit); in flight and in open space they have none
  const objects = exampleWithPlaces();
  const ctx = createContext(objects);
  const ardent = objects.find((o) => o.id === 'ex-ardent');
  const parked = nextEvent(specForObject(ardent), D22, ctx, 'sunrise');
  assert.ok(parked && parked.jd - D22 < 0.07, 'a sunrise within one 90-minute orbit');
  const underWay = ardent.motion.stops[0].departJd + 2;
  for (const kind of ['sunrise', 'sunset', 'noon']) {
    assert.equal(nextEvent(specForObject(ardent), underWay, ctx, kind), null, `in flight: ${kind}`);
    assert.equal(nextEvent({ kind: 'object', id: 'ex-yards' }, D22, ctx, kind), null, `at a Lagrange point: ${kind}`);
    assert.equal(nextEvent({ kind: 'object', id: 'ex-vesta' }, D22, ctx, kind), null, `a base with no place: ${kind}`);
  }
  assert.equal(nextEvent(specForObject(ardent), underWay, ctx, 'eclipse'), null);
  // the station in Earth orbit goes through Earth's shadow once a turn: sunset, then sunrise about an hour later
  const gw = { kind: 'object', id: 'ex-gateway' };
  const dusk = nextEvent(gw, D22, ctx, 'sunset'), dawn = nextEvent(gw, dusk.jd, ctx, 'sunrise');
  near((dawn.jd - dusk.jd) * 24, 1.13, 0.1, 'hours in Earth\'s shadow at that height');
});

test('eclipses: from Europa\'s Jupiter-facing side Jupiter covers the Sun once every 3.55-day orbit', () => {
  const spec = surface('europa', 0, 0);
  const found = [];
  let t = D22;
  for (let k = 0; k < 4; k++) {
    const e = nextEvent(spec, t, EMPTY, 'eclipse');
    assert.ok(e, `eclipse ${k + 1}`);
    assert.equal(e.by, 'jupiter');
    assert.equal(e.total, true);
    assert.equal(e.approximate, false);
    assert.ok(e.jd > t && e.startJd < e.jd && e.jd < e.endJd);
    found.push(e);
    t = e.endJd + 0.01;
  }
  for (let k = 1; k < found.length; k++) near(found[k].jd - found[k - 1].jd, 3.55, 0.01, 'days between eclipses'); // measured 3.5534
  // asked again from the very middle of one, the search moves on to the following one; asked from before it, or
  // from inside it but ahead of its middle, it gives that one
  const fresh = { fresh: true };
  near(nextEvent(spec, found[0].jd, EMPTY, 'eclipse', fresh).jd, found[1].jd, 2 / 86400, 'from the middle of the first: the second');
  near(nextEvent(spec, found[1].startJd + 0.01, EMPTY, 'eclipse', fresh).jd, found[1].jd, 2 / 86400, 'from inside the second, before its middle: the second');
  near(nextEvent(spec, found[1].jd + 0.02, EMPTY, 'eclipse', fresh).jd, found[2].jd, 2 / 86400, 'from inside the second, past its middle: the third');
  assert.equal(found[0].text, 'Eclipse in 2 d 7 h, at 2026-12-24 06:58 UTC. Jupiter covers the whole Sun (a total eclipse).');
  // check the first against the app's own geometry, worked out here from positions alone
  const e = found[0];
  const geometry = (jd) => {
    const obs = observerState(spec, jd, EMPTY);
    const toSun = vscale(obs.pos, -1), toJ = vsub(getState('jupiter', jd).r, obs.pos);
    return { sep: angleDeg(toSun, toJ), rSun: Math.asin(SUN_RADIUS_AU / vlen(toSun)) / DEG, rJ: Math.asin(71492 / (vlen(toJ) * AU_KM)) / DEG, obs };
  };
  const mid = geometry(e.jd);
  assert.ok(mid.sep < 1, `at the middle the Sun is ${mid.sep.toFixed(3)} degrees from Jupiter's centre, deep behind a disc ${mid.rJ.toFixed(2)} degrees in radius`);
  for (const jd of [e.startJd, e.endJd]) {
    const g = geometry(jd);
    // first and last contact: the two discs just touch (Jupiter's limb there is close to its equatorial radius)
    near(g.sep, g.rSun + g.rJ, 0.02, 'discs touching at first or last contact');
  }
  near((e.endJd - e.startJd) * 24, 2.89, 0.05, 'hours from first to last contact');
  // and the sky at that moment says the same
  const sky = skyFrom(mid.obs, e.jd, EMPTY);
  assert.equal(sky.sunUp, true);
  assert.equal(sky.sunVisible, 0);
  assert.equal(sky.eclipsedBy, 'jupiter');
  assert.equal(sky.sun.hiddenBy, 'jupiter');
  assert.match(describeSky(mid.obs, sky, e.jd), /Jupiter hides the Sun completely\./);
  // half an hour before first contact nothing covers the Sun; a little after it, part of it is covered
  assert.equal(skyFrom(observerState(spec, e.startJd - 0.02, EMPTY), e.startJd - 0.02, EMPTY).sunVisible, 1);
  const partial = skyFrom(observerState(spec, e.startJd + 0.0005, EMPTY), e.startJd + 0.0005, EMPTY);
  assert.ok(partial.sunVisible > 0 && partial.sunVisible < 1 && partial.eclipsedBy === 'jupiter', `partly covered: ${partial.sunVisible}`);
  // Io too, every 1.77 days. In between, other moons cross the Sun there and are reported as well: little Amalthea,
  // and (the Sun being in the plane of Jupiter's equator in 2026 and 2027, the season of the moons' mutual
  // eclipses) Ganymede. Those are marked approximate; Jupiter's own are not.
  const byJupiter = [], others = new Set();
  for (let from = D22, k = 0; byJupiter.length < 2 && k < 40; k++) {
    const ev = nextEvent(surface('io', 0, 0), from, EMPTY, 'eclipse');
    assert.ok(ev, 'an eclipse on Io');
    if (ev.by === 'jupiter') { byJupiter.push(ev); assert.equal(ev.approximate, false); }
    else { others.add(ev.by); assert.equal(ev.approximate, true, ev.text); }
    from = ev.endJd + 0.001;
  }
  near(byJupiter[1].jd - byJupiter[0].jd, 1.77, 0.01, 'days between eclipses on Io');
  for (const id of others) assert.ok(['amalthea', 'europa', 'ganymede', 'callisto'].includes(id), id);
});

test('eclipses on Earth: the search finds the real total eclipse of 2 August 2027 at Luxor, and nothing where there is nothing', () => {
  // Luxor lies on the centre line of the eclipse of 2027-08-02 (greatest eclipse about 10:07 UT, near 25.5 N, 33.2 E)
  const luxor = surface('earth', 25.69, 32.64);
  const e = nextEvent(luxor, D22, EMPTY, 'eclipse');
  assert.ok(e, 'an eclipse within 400 days');
  assert.equal(e.by, 'moon');
  assert.equal(formatJd(e.jd).slice(0, 10), '2027-08-02');
  near(e.jd, civilToJd(2027, 8, 2, 10, 5), 15 / 1440, 'time of greatest eclipse, UT');
  assert.equal(e.total, true);
  assert.equal(e.approximate, false);
  assert.match(e.text, /^Eclipse in 223 d, at 2027-08-02 10:0\d UTC\. The Moon covers the whole Sun \(a total eclipse\)\.$/);
  const obs = observerState(luxor, e.jd, EMPTY);
  const sky = skyFrom(obs, e.jd, EMPTY);
  assert.equal(sky.sunVisible, 0);
  assert.equal(sky.eclipsedBy, 'moon');
  assert.ok(sky.sun.altDeg > 75, 'the Sun is high over Luxor');
  // London sees the same eclipse as a partial one, about an hour earlier
  const london = nextEvent(surface('earth', 51.5, 0), D22, EMPTY, 'eclipse');
  assert.equal(formatJd(london.jd).slice(0, 10), '2027-08-02');
  assert.ok(!london.total && london.cover > 0.3 && london.cover < 0.55, `London: ${(london.cover * 100).toFixed(0)}% covered`);
  assert.match(london.text, /The Moon covers \d\d% of the Sun \(a partial eclipse\)\./);
  // seen from the Moon, the lunar eclipse of 2027-02-20 is the Earth taking a bite out of the Sun
  const moon = nextEvent(surface('moon', 0, 0), D22, EMPTY, 'eclipse');
  assert.equal(moon.by, 'earth');
  assert.equal(formatJd(moon.jd).slice(0, 10), '2027-02-20');
  // no moons, no eclipses: null at once and without error. Titan is out of Saturn's eclipse season: null after two years.
  assert.equal(nextEvent(surface('mercury', 0, 0), D22, EMPTY, 'eclipse'), null);
  assert.equal(nextEvent(surface('venus', 10, 10), D22, EMPTY, 'eclipse'), null);
  assert.equal(nextEvent(surface('titan', 0, 0), D22, EMPTY, 'eclipse'), null);
  // Phobos crossing the Sun at Olympus Mons is found, and is marked approximate: the app's Phobos is not good enough
  // to be sure of one particular pass
  const mars = nextEvent(surface('mars', 18.65, 226.2), D22, EMPTY, 'eclipse');
  assert.ok(mars && (mars.by === 'phobos' || mars.by === 'deimos'));
  assert.equal(mars.approximate, true);
  assert.match(mars.text, /This is approximate/);
});

test('events: an answer remembered from an earlier asking is the same as one searched for afresh', () => {
  const cases = [
    [surface('earth', 40, -75), 'sunrise', civilToJd(2027, 5, 1), 1 / 24, 60],
    [surface('earth', 40, -75), 'sunset', civilToJd(2027, 5, 1), 1 / 24, 60],
    [surface('earth', 40, -75), 'noon', civilToJd(2027, 5, 1), 1 / 24, 60],
    [surface('mars', 18.65, 226.2), 'sunrise', D22, 0.07, 40],
    [surface('europa', 0, 0), 'eclipse', D22, 0.11, 110],
    [surface('moon', 0, 0), 'eclipse', D22, 2.3, 40],
    [surface('earth', 89.9, 0), 'sunrise', D22, 0.2, 20], // the polar night: its end, 88 days ahead, remembered or not
    [surface('mercury', 90, 0), 'sunrise', D22, 0.2, 20, 'none'], // the Sun never crosses the horizon: nothing, remembered or not
  ];
  for (const [spec, kind, start, stepDays, count, none] of cases) {
    let events = 0;
    for (let k = 0; k < count; k++) {
      const jd = start + k * stepDays;
      const kept = nextEvent(spec, jd, EMPTY, kind), fresh = nextEvent(spec, jd, EMPTY, kind, { fresh: true });
      assert.equal(kept === null, fresh === null, `${spec.body} ${kind} at ${formatJd(jd)}: one is null`);
      if (!fresh) continue;
      events++;
      near(kept.jd, fresh.jd, 2 / 86400, `${spec.body} ${kind} at ${formatJd(jd)}`);
      assert.ok(fresh.jd > jd && kept.jd > jd, 'later than the moment asked from');
      assert.match(kept.text, / in \d/);
      if (kind === 'eclipse') assert.equal(kept.by, fresh.by);
    }
    if (!none) assert.ok(events === count, `${spec.body} ${kind}: ${events} of ${count} had an event`);
    else assert.equal(events, 0);
  }
  // and remembering is what makes a panel that asks every second cheap: after the first search (which on Mars can
  // take most of a second), 2,000 more askings take a few milliseconds
  const first = nextEvent(surface('mars', 18.65, 226.2), D22, EMPTY, 'eclipse');
  const t0 = performance.now();
  for (let k = 1; k <= 2000; k++) assert.equal(nextEvent(surface('mars', 18.65, 226.2), D22 + k / 86400, EMPTY, 'eclipse').jd, first.jd);
  assert.ok(performance.now() - t0 < 500, `2,000 askings took ${(performance.now() - t0).toFixed(0)} ms`);
});

// ---- words ---------------------------------------------------------------------------------------------------------------

test('sizes, brightness and bearings in words', () => {
  assert.equal(sizeInWords(12.17), '12.2° across, about 23 times as wide as the Moon from Earth');
  assert.equal(sizeInWords(19.49), '19.5° across, about 37 times as wide as the Moon from Earth');
  assert.equal(sizeInWords(5.66), '5.7° across, about 11 times as wide as the Moon from Earth');
  assert.equal(sizeInWords(2.02), '2.02° across, about 4 times as wide as the Moon from Earth');
  assert.equal(sizeInWords(1.0), '1.00° across, about twice as wide as the Moon from Earth');
  assert.equal(sizeInWords(0.75), '0.75° across, about one and a half times as wide as the Moon from Earth');
  assert.equal(sizeInWords(0.5417), '0.54° across, about as wide as the Moon from Earth');
  assert.equal(sizeInWords(0.3249), '0.32° across, about two thirds as wide as the Moon from Earth');
  assert.equal(sizeInWords(0.26), '0.26° across, about half as wide as the Moon from Earth');
  assert.equal(sizeInWords(0.19), '0.19° across, about a third as wide as the Moon from Earth');
  assert.equal(sizeInWords(0.1), '6.0 arcminutes across, about a fifth as wide as the Moon from Earth');
  assert.equal(sizeInWords(0.05), '3.0 arcminutes across, about one tenth as wide as the Moon from Earth');
  assert.equal(sizeInWords(1 / 60 + 1e-9), '1.0 arcminutes across, about one thirtieth as wide as the Moon from Earth');
  assert.equal(sizeInWords(0.016), 'a point of light');
  assert.equal(sizeInWords(0), 'a point of light');
  assert.equal(sizeInWords(NaN), 'a point of light');
  assert.equal(sizeInWords(60), '60° across, about a third of the sky from horizon to horizon');
  assert.equal(sizeInWords(133.5), '134° across, about three quarters of the sky from horizon to horizon');
  assert.equal(sizeInWords(179.8), '180° across, the whole of the sky from horizon to horizon');

  assert.equal(brightnessInWords(-26.74), 'about as bright as the Sun from Earth');
  assert.equal(brightnessInWords(-25.67), 'about 37% as bright as the Sun from Earth');
  assert.equal(brightnessInWords(-17.1), 'about 58 times as bright as the full Moon from Earth');
  assert.equal(brightnessInWords(-12.7), 'about as bright as the full Moon from Earth');
  assert.equal(brightnessInWords(-9), 'far brighter than Venus ever gets from Earth');
  assert.equal(brightnessInWords(-6), 'brighter than Venus ever gets from Earth');
  assert.equal(brightnessInWords(-4.4), 'as bright as Venus from Earth');
  assert.equal(brightnessInWords(-2.5), 'as bright as Jupiter from Earth');
  assert.equal(brightnessInWords(-1.4), 'as bright as the brightest stars');
  assert.equal(brightnessInWords(1), 'as bright as a first-magnitude star');
  assert.equal(brightnessInWords(3), 'an easy naked-eye star');
  assert.equal(brightnessInWords(5), 'a faint naked-eye star');
  assert.equal(brightnessInWords(6.2), 'at the limit of the naked eye under a dark sky');
  assert.equal(brightnessInWords(8), 'too faint to see without binoculars');
  assert.equal(brightnessInWords(14), 'too faint to see without a telescope');
  assert.equal(brightnessInWords(NaN), 'brightness not estimated');

  assert.equal(bearingInWords(0, 'compass'), 'north');
  assert.equal(bearingInWords(45, 'compass'), 'north-east');
  assert.equal(bearingInWords(89.66, 'compass'), 'east');
  assert.equal(bearingInWords(112.5, 'compass'), 'east-south-east');
  assert.equal(bearingInWords(202, 'compass'), 'south-south-west');
  assert.equal(bearingInWords(307.7, 'compass'), 'north-west');
  assert.equal(bearingInWords(349, 'compass'), 'north');
  assert.equal(bearingInWords(-90, 'compass'), 'west');
  assert.equal(bearingInWords(0, 'heading'), 'dead ahead');
  assert.equal(bearingInWords(20, 'heading'), 'dead ahead');
  assert.equal(bearingInWords(45, 'heading'), 'ahead and to the right');
  assert.equal(bearingInWords(90, 'heading'), 'to the right');
  assert.equal(bearingInWords(135, 'heading'), 'behind and to the right');
  assert.equal(bearingInWords(180, 'heading'), 'behind');
  assert.equal(bearingInWords(225, 'heading'), 'behind and to the left');
  assert.equal(bearingInWords(270, 'heading'), 'to the left');
  assert.equal(bearingInWords(315, 'heading'), 'ahead and to the left');
  assert.equal(bearingInWords(350, 'heading'), 'dead ahead');

  assert.equal(durationInWords(40 / 86400), '40 s');
  assert.equal(durationInWords(45 / 1440), '45 min');
  assert.equal(durationInWords((5 * 60 + 12) / 1440), '5 h 12 min');
  assert.equal(durationInWords(2 + 3 / 24), '2 d 3 h');
  assert.equal(durationInWords(96.2), '96 d');
});

test('the description is one plain, factual paragraph', () => {
  const am = civilToJd(2026, 12, 22, 6);
  const objects = exampleWithPlaces();
  const ctx = createContext(objects);
  const obs = observerState({ kind: 'object', id: 'ex-olympus' }, am, ctx);
  const text = describeSky(obs, skyFrom(obs, am, ctx), am);
  assert.ok(text.startsWith('Olympus Base, on Mars at 18.65° N, 226.20° E, 2026-12-22 06:00 UTC. It is day. '
    + 'The Sun is 55° above the horizon in the east, 0.32° across, about two thirds as wide as the Moon from Earth. '), text);
  assert.match(text, /Phobos is 0\.\d\d° across, about [a-z ]+ as wide as the Moon from Earth, \d+% lit, \d+° above the horizon in the [a-z-]+\./);
  const pm = civilToJd(2026, 12, 22, 18);
  const night = observerState({ kind: 'object', id: 'ex-olympus' }, pm, ctx);
  assert.match(describeSky(night, skyFrom(night, pm, ctx), pm), /It is night\. The Sun is 37° below the horizon in the north-west\./);
  // Jupiter from Europa, in the brief's own words
  const eu = skyAt('europa', 0, 0, D22);
  assert.match(describeSky(eu.obs, eu.sky, D22), /Jupiter is 12\.2° across, about 23 times as wide as the Moon from Earth, 82% lit, almost straight overhead\./);
  // Titan: the haze is said first; what is behind it is marked as such
  const ti = skyAt('titan', 0, 0, D22);
  const hazy = describeSky(ti.obs, ti.sky, D22);
  assert.match(hazy, /the sky is opaque: haze hides the Sun's disc and everything beyond it\. Behind the haze the Sun is /);
  assert.match(hazy, /Also behind the haze: Saturn is 5\.7° across/);
  // from orbit, the world below comes first; from a ship under thrust, the deck is the level
  const park = observerState({ kind: 'object', id: 'ex-hermes' }, D22 + 300, ctx);
  assert.match(describeSky(park, skyFrom(park, D22 + 300, ctx), D22 + 300), /Mars lies below, 134° across, about three quarters of the sky from horizon to horizon, \d+% lit\./);
  const burn = observerState({ kind: 'object', id: 'ex-ardent' }, D22 + 12, ctx);
  const burning = describeSky(burn, skyFrom(burn, D22 + 12, ctx), D22 + 12);
  assert.match(burning, /The ship is under thrust at 0\.30 g, and "up" is the direction of that thrust\. Bearings take ecliptic north as north\. The Sun is 1\.\d\d AU away, \d+° (above|below) the level of the deck, to the [a-z-]+,/);
  // seen from Earth, the Moon is not compared with itself
  const ea = skyAt('earth', 51.5, 0, D22);
  assert.match(describeSky(ea.obs, ea.sky, D22), /The Moon is 0\.5\d° across, \d+% lit, /);
  // plain: no dashes used as punctuation, no NaN, no "undefined", one paragraph
  const all = [text, hazy, burning];
  for (const o of objects) {
    for (const jd of [D22, D22 + 12, D22 + 100, D22 + 300]) {
      const s = observerState(specForObject(o), jd, ctx);
      if (s.ok) all.push(describeSky(s, skyFrom(s, jd, ctx), jd));
    }
  }
  for (const body of ['moon', 'pluto', 'io', 'venus', 'earth', 'ceres']) { const s = skyAt(body, 12, 34, D22 + 0.3); all.push(describeSky(s.obs, s.sky, D22 + 0.3)); }
  for (const t of all) {
    assert.ok(!/[–—]| - |--|NaN|undefined|null|\n/.test(t), t);
    assert.ok(t.length > 60 && t.length < 900, `${t.length} characters: ${t}`);
    assert.ok(t.endsWith('.'), t);
  }
});
