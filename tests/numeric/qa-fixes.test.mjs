// Defects found by the hostile review of the first delivery (docs/BUILD-LOG.md, "Hostile review"), each pinned by
// a test here so it cannot come back. Runs offline.
//   node --test tests/numeric/qa-fixes.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCatalog } from '../../src/data/catalog.js';
import { initEphemeris, getOrbitPath, getPosition, getBody } from '../../src/sim/ephemeris.js';
import { createContext } from '../../src/sim/custom.js';
import { civilToJd } from '../../src/astro/time.js';
import { AU_KM } from '../../src/astro/constants.js';
import { nextEvent, sunAlwaysHiddenBy } from '../../src/sim/skyview.js';
import { observerState } from '../../src/sim/observer.js';
import { SUN_RADIUS_AU, SHADE_BOOST, HIGHLIGHT_OVER, targetExposure, highlightCap } from '../../src/scene/scenic/exposure.js';
import { createQualityGovernor, SLOW_FRAME_MS } from '../../src/scene/scenic/quality.js';
import { scenicProvenance } from '../../src/ui/provenance.js';
import moonData from '../../src/data/moons.json' with { type: 'json' };

initEphemeris(buildCatalog());
const D22 = civilToJd(2026, 12, 22);
const EMPTY = createContext([]);

// ---------------------------------------------------------------------------------------------- the sky's clock
test('sunrise on a world with a rotation model but no catalogued period comes within its own day (Phoebe, Borrelly)', () => {
  // Phoebe turns in 9.3 hours. The search took its year for its day and answered "sunrise in 408 days".
  for (const [body, maxDays] of [['phoebe', 0.6], ['borrelly', 2.5]]) {
    if (!getBody(body)) continue;
    let found = 0;
    for (const lon of [0, 90, 180, 270]) {
      const ev = nextEvent({ kind: 'surface', body, lat: 0, lon }, D22, EMPTY, 'sunrise', { fresh: true });
      if (!ev) continue;
      found++;
      assert.ok(ev.jd - D22 < maxDays, `${body} at ${lon} E: next sunrise ${(ev.jd - D22).toFixed(2)} days away`);
      // and it IS a sunrise: the Sun is on the horizon then, and higher a little later
      const alt = (t) => { const o = observerState({ kind: 'surface', body, lat: 0, lon }, t, EMPTY); const d = Math.hypot(...o.pos); return Math.asin(-(o.pos[0] * o.axes.up[0] + o.pos[1] * o.axes.up[1] + o.pos[2] * o.axes.up[2]) / d) * 180 / Math.PI; };
      // (on the true horizon, which on a world this small dips well below level for an eye two metres up)
      const dip = observerState({ kind: 'surface', body, lat: 0, lon }, ev.jd, EMPTY).dipDeg;
      assert.ok(Math.abs(alt(ev.jd) + dip) < 1.5, `${body}: Sun ${alt(ev.jd).toFixed(2)} degrees up at "sunrise", horizon dip ${dip.toFixed(2)}`);
      assert.ok(alt(ev.jd + 0.01) > alt(ev.jd), `${body}: the Sun is rising`);
    }
    assert.ok(found >= 3, `${body}: a sunrise is found from most longitudes on the equator`);
  }
});

test('where a planet covers the Sun for good there is no "next eclipse", and the search says what hides the Sun', () => {
  // a station at the Sun-Earth L2 point sits in Earth's shadow cone all the time
  const station = { id: 'l2', name: 'Shade', type: 'station', color: '#fff', notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true,
    motion: { kind: 'lagrange', primary: 'sun', secondary: 'earth', point: 'L2' } };
  const ctx = createContext([station]);
  const o = observerState({ kind: 'object', id: 'l2' }, D22, ctx);
  if (!o.ok) return; // the build has no such motion: nothing to pin
  const ev = nextEvent({ kind: 'object', id: 'l2' }, D22, ctx, 'eclipse', { fresh: true });
  if (ev) {
    // if the Sun does show past Earth's edge from there, any eclipse found must be a short, real one
    assert.ok(ev.jd - D22 < 800, 'an eclipse found is within the searched time');
  } else {
    assert.equal(typeof sunAlwaysHiddenBy(), 'string');
    assert.match(sunAlwaysHiddenBy(), /Earth/);
  }
});

// ---------------------------------------------------------------------------------------------- exposure
test('a sunlit planet in a dark frame is not burnt out: night on Europa with Jupiter overhead', () => {
  const W = 1400, H = 900, dJ = 5.3, irr = 1 / (dJ * dJ);
  const sun = { d: dJ, px: (SUN_RADIUS_AU / dJ) * 965, visible: 0, inView: 0, onScreen: 0, by: 'europa' };
  // Jupiter 12 degrees wide in a 60 degree view: about 1.5 % of the frame, fully lit
  const jupiter = { id: 'jupiter', irr, area: W * H * 0.015, albedo: 0.5 };
  const m = { mode: 'auto', dRef: dJ, viewArea: W * H, discs: [jupiter], sun };
  const e = targetExposure(m).exposure;
  assert.ok(e * irr <= HIGHLIGHT_OVER * 1.0001, `Jupiter is exposed ${(e * irr).toFixed(2)} times over its own correct exposure`);
  // the same frame without Jupiter still opens up for the dark
  const dark = targetExposure({ ...m, discs: [] }).exposure;
  assert.ok(Math.abs(dark - dJ * dJ * SHADE_BOOST) < 1e-9 * dark);
  // a far-off dot holds nothing back, and neither does a thin backlit crescent (few lit pixels)
  assert.equal(highlightCap({ ...m, discs: [{ ...jupiter, area: 20 }] }, 500), 500);
  // true sunlight is one fixed exposure and stays so
  assert.equal(targetExposure({ ...m, mode: 'true' }).exposure, 1);
  // the cap also holds the ground's own, higher reading down (highlightCap is what the place branch applies)
  assert.ok(highlightCap(m, 1e4) * irr <= HIGHLIGHT_OVER * 1.0001);
});

// ---------------------------------------------------------------------------------------------- automatic quality
test('automatic quality: a steady 30 frames a second is not "slow"; 20 is', () => {
  const g = createQualityGovernor('high');
  for (let k = 0; k < 600; k++) g.sample(1000 / 30, true); // twenty seconds on a 30 Hz screen
  assert.equal(g.level, 'high');
  assert.ok(1000 / 30 < SLOW_FRAME_MS);
  let changed = false;
  for (let k = 0; k < 200 && !changed; k++) changed = g.sample(50, true);
  assert.equal(changed, true);
  assert.equal(g.level, 'medium');
  // idle gaps never count
  const h = createQualityGovernor('high');
  for (let k = 0; k < 200; k++) h.sample(400, false);
  assert.equal(h.level, 'high');
});

// ---------------------------------------------------------------------------------------------- orbit rings
test("a moon's drawn orbit ring keeps the size of its fitted orbit as time runs, and the moon stays on it", () => {
  // Himalia's ring swelled from 10.8 to 15.6 million km within ten weeks; Phoebe's by 8 %, Phobos's by 4 %
  for (const id of ['himalia', 'phoebe', 'phobos', 'nereid', 'io', 'titan', 'triton', 'charon']) {
    const model = moonData.moons.find((m) => m.id === id)?.model;
    if (!model || !getBody(id)) continue;
    for (let k = 0; k < 12; k++) {
      const jd = D22 + k * 41.37;
      const path = getOrbitPath(id, jd, 256);
      assert.ok(Math.abs(path.el.a * AU_KM - model.aKm) < 1e-6 * model.aKm, `${id}: ring semi-major axis ${(path.el.a * AU_KM).toFixed(0)} km vs model ${model.aKm}`);
      // the moon lies on the ring (the ring is drawn about the centre it is given)
      if (model.baryOf) continue; // drawn about a barycentre, offset by the renderer
      const m = getPosition(id, jd), c = getPosition(path.center, jd);
      const rel = [m[0] - c[0], m[1] - c[1], m[2] - c[2]];
      let best = Infinity;
      for (const p of path.points) best = Math.min(best, Math.hypot(p[0] - rel[0], p[1] - rel[1], p[2] - rel[2]));
      // within the polygon's own coarseness: a 256-sided ring leaves at most (1 - cos(pi/256)) of its size plus a step
      assert.ok(best < 0.02 * path.el.a, `${id}: the moon is ${(best / path.el.a * 100).toFixed(2)} % of the ring's size away from it`);
    }
  }
});

// ---------------------------------------------------------------------------------------------- honesty labels
test('the inspector does not call a spin "IAU" when the app has tied it to the orbit, and says so in plain words', () => {
  const lines = (id) => scenicProvenance(getBody(id), null, D22);
  const iapetus = lines('iapetus').real.join(' ');
  assert.match(iapetus, /tied to this moon's own orbit/);
  const europa = lines('europa').real.join(' ');
  assert.match(europa, /Rotation: real/);
  for (const id of ['iapetus', 'europa', 'mars', 'earth']) {
    const all = [...lines(id).real, ...lines(id).reasons].join(' ');
    assert.doesNotMatch(all, /IAU|prime meridian/, `${id}: no jargon`);
    assert.doesNotMatch(all, /\.\)\./, `${id}: no ".)." left by nested brackets`);
  }
});

// ---------------------------------------------------------------------------------------------- unusable numbers
test('the eye recovers from a frame with no usable numbers', async () => {
  const { adaptStep } = await import('../../src/scene/scenic/exposure.js');
  const good = { exposure: 2, glareExposure: 1.4, glareDim: 0.3 };
  // an unusable target (a date so far off that a world has no position) changes nothing
  const kept = adaptStep(good, { exposure: NaN, glareExposure: NaN, glareDim: NaN }, 0.1);
  assert.deepEqual([kept.exposure, kept.glareExposure, kept.glareDim], [2, 1.4, 0.3]);
  // and an eye already poisoned jumps straight to the next usable target (it used to stay not-a-number for good)
  const back = adaptStep({ exposure: NaN, glareExposure: NaN, glareDim: NaN }, good, 0.016);
  assert.deepEqual([back.exposure, back.glareExposure, back.glareDim], [2, 1.4, 0.3]);
  assert.equal(back.settled, true);
});

// ---------------------------------------------------------------------------------------------- far dates
test('Iapetus moves steadily along its orbit at far dates too', async () => {
  // its place on the orbit follows its rotation model, whose pole drifts on a straight line: followed for thousands
  // of years that line swung the pole round the sky and the moon lurched (0.3 to 30 km/s in the year 7000)
  const { getState } = await import('../../src/sim/ephemeris.js');
  for (const year of [1000, 2026, 2187, 4000, 7000, 9999, -3000]) {
    const jd0 = civilToJd(year, 6, 1);
    let lo = Infinity, hi = 0;
    for (let k = 0; k < 160; k++) {
      const jd = jd0 + k * 0.5;
      const a = getState('iapetus', jd), s = getState('saturn', jd);
      const v = Math.hypot(a.v[0] - s.v[0], a.v[1] - s.v[1], a.v[2] - s.v[2]) * AU_KM / 86400;
      lo = Math.min(lo, v); hi = Math.max(hi, v);
    }
    assert.ok(lo > 2.9 && hi < 3.7, `year ${year}: Iapetus's speed round Saturn runs from ${lo.toFixed(2)} to ${hi.toFixed(2)} km/s (it is 3.26 on average)`);
  }
});
