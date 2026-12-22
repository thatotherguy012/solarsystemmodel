// "Standing on a world" (brief stage 2, tasks 2.3 to 2.5): the horizon is where it should be, the JavaScript twin of
// the sky integral gives the skies the brief asks for, and the plugin draws the right passes for each kind of sky.
// The shaders themselves are checked by eye (dev/ground.html).
//
//   node --test tests/numeric/ground.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ATMOSPHERES } from '../../src/data/atmospheres.js';
import * as M from '../../src/scene/scenic/glsl/atmoMath.js';
import * as G from '../../src/scene/scenic/groundMath.js';
import * as C from '../../src/scene/scenic/glsl/groundChunks.js';
import { createGround, GROUND_QUALITY, GROUND_ORDERS } from '../../src/scene/scenic/ground.js';
import { buildCatalog } from '../../src/data/catalog.js';
import { initEphemeris, getBody, getPosition, getBodyFrame } from '../../src/sim/ephemeris.js';
import { surfaceOf } from '../../src/data/surfaces.js';
import { lonLatToDirection, directionToLonLat, localAxes } from '../../src/astro/rotation.js';

initEphemeris(buildCatalog());
const AU_KM = 149597870.7;
const DEG = Math.PI / 180;
/** Equatorial radii the app uses, km. */
const RADII = { earth: 6378.137, mars: 3396.19, titan: 2575, pluto: 1188.3 };
const built = new Map();
/** Atmosphere model and tables of a world, built once. */
function air(id) {
  if (!built.has(id)) {
    const model = M.atmosphereModel(ATMOSPHERES[id], RADII[id]);
    built.set(id, { model, luts: M.buildLuts(model) });
  }
  return built.get(id);
}
const near = (x, lo, hi, what) => assert.ok(x >= lo && x <= hi, `${what}: ${x} not in [${lo}, ${hi}]`);
/** Sky radiance on a world: looking at (bearing, height), the Sun due north at sunAlt. Degrees. */
const sky = (id, az, alt, sunAlt, heightM = 2) => G.skyRadiance(air(id).model, air(id).luts, { heightM, view: G.localDirection(az, alt), sun: G.localDirection(0, sunAlt) });

test('the horizon: distance and dip for Earth, Mars, the Moon and a small moon, at eye height', () => {
  // distance sqrt(2 R h + h^2), dip acos(R / (R + h))
  const cases = [
    ['Earth', 6371000, 5048.2, 0.0454],
    ['Mars', 3389500, 3682.1, 0.0622],
    ['the Moon', 1737400, 2636.2, 0.0869],
    ['Phobos', 11100, 210.72, 1.0876],
    ['Deimos', 6200, 157.49, 1.4551],
  ];
  for (const [name, R, dist, dip] of cases) {
    const h = G.horizon(R, 2);
    near(h.distM, dist * 0.9999, dist * 1.0001, `${name}: distance to the horizon`);
    near(h.dipDeg, dip - 0.0002, dip + 0.0002, `${name}: dip`);
    near(Math.cos(h.dipRad) * (R + 2), R * (1 - 1e-12), R * (1 + 1e-12), `${name}: cos(dip) = R / (R + h)`);
    assert.ok(h.arcM < h.distM && h.arcM > 0.99 * h.distM, `${name}: along the ground it is a little less`);
  }
  // a small moon's horizon is visibly close: a twentieth of Earth's
  assert.ok(G.horizon(11100, 2).distM < G.horizon(6371000, 2).distM / 20);
});

test('the horizon from a height: a tower, a mountain, an aircraft', () => {
  const e = G.horizon(6371000, 10000);
  near(e.distM, 357090, 357110, 'Earth from 10 km: distance');
  near(e.dipDeg, 3.207, 3.210, 'Earth from 10 km: dip');
  const m = G.horizon(3389500, 21000);
  near(m.distM, 377880, 377900, 'Mars from 21 km (the height of Olympus Mons): distance');
  near(m.dipDeg, 6.36, 6.37, 'Mars from 21 km: dip');
  const moon = G.horizon(1737400, 100);
  near(moon.distM, 18640, 18645, 'the Moon from 100 m: distance');
  near(G.horizon(11100, 100).dipDeg, 7.65, 7.67, 'Phobos from 100 m: dip');
  // higher sees further, and the dip grows as the square root of the height while the height is small
  assert.ok(G.horizon(6371000, 8).distM / G.horizon(6371000, 2).distM > 1.999);
  assert.equal(G.horizon(6371000, 0).dipDeg, 0);
});

test('the ground under the eye: the view ray meets the sphere where it should, in single precision too', () => {
  for (const [R, eye] of [[6371000, 2], [3389500, 2], [1737400, 2], [11100, 2], [6371000, 10000]]) {
    const hz = G.horizon(R, eye);
    // straight down: the eye's own height
    near(G.groundDistance([0, 0, -1], R, eye), eye * (1 - 1e-9), eye * (1 + 1e-9), 'straight down');
    // above the horizon: nothing
    const up = (deg) => [Math.cos(deg * DEG), 0, Math.sin(deg * DEG)];
    assert.equal(G.groundDistance(up(0.5 * -hz.dipDeg), R, eye), Infinity, 'between level and the horizon the ray clears the ground');
    assert.equal(G.groundDistance(up(10), R, eye), Infinity);
    // just below the horizon: about the horizon's distance
    const t = G.groundDistance(up(-hz.dipDeg * 1.0001), R, eye);
    near(t / hz.distM, 0.98, 1.0, 'just under the horizon');
    for (const dep of [89, 45, 10, 2, 0.5, hz.dipDeg * 1.5]) {
      if (dep <= hz.dipDeg) continue;
      const d = up(-dep);
      const exact = G.groundDistance(d, R, eye);
      // the point found is on the sphere: its distance from the centre is R
      const r = Math.hypot(d[0] * exact, d[2] * exact + R + eye);
      near(r / R, 1 - 1e-9, 1 + 1e-9, `on the sphere at ${dep} degrees down`);
      // a graphics card's arithmetic gets the same distance
      const single = G.groundDistance(d.map(Math.fround), R, eye, Math.fround);
      near(single / exact, 0.999, 1.001, `single precision at ${dep} degrees down (R ${R}, eye ${eye})`);
    }
  }
});

test('the Sun sets: half its disc is hidden when its centre is on the true horizon', () => {
  const r = 0.00465, dip = G.horizon(6371000, 2).dipRad;
  near(G.sunAboveHorizon(-dip, dip, r), 0.4999, 0.5001, 'centre on the horizon');
  assert.equal(G.sunAboveHorizon(-dip + r, dip, r), 1, 'lower limb touching');
  assert.equal(G.sunAboveHorizon(-dip - r, dip, r), 0, 'upper limb gone');
  near(G.sunAboveHorizon(0, dip, r), 0.6, 0.62, 'centre level: the dip shows a little more than half');
  let prev = -1;
  for (let a = -2 * r; a <= 2 * r; a += r / 8) { const f = G.sunAboveHorizon(a, 0, r); assert.ok(f >= prev); prev = f; }
});

test('which worlds have which sky: air, opaque, none; and "clear the haze" changes the opaque ones', () => {
  for (const id of ['earth', 'mars', 'pluto', 'triton']) assert.equal(G.skyKind(id), 'air', id);
  for (const id of ['moon', 'europa', 'mercury', 'phobos', 'ceres', 'io']) assert.equal(G.skyKind(id), 'none', id);
  for (const id of ['venus', 'titan']) {
    assert.equal(G.skyKind(id), 'opaque', id);
    assert.equal(G.skyKind(id, true), 'none', `${id} with the haze cleared`);
  }
  // the option does nothing to a world whose sky is not opaque
  assert.equal(G.skyKind('earth', true), 'air');
  assert.equal(G.skyKind('moon', true), 'none');
});

test('Earth: blue overhead at noon, paler toward the horizon', () => {
  const z = sky('earth', 90, 89, 60).radiance, h = sky('earth', 90, 2, 60).radiance;
  assert.ok(z[2] > z[1] && z[1] > z[0], `zenith is blue-dominant: ${z}`);
  near(z[2] / z[0], 2, 4, 'zenith blue over red');
  assert.ok(G.luminance(h) > 2 * G.luminance(z), 'the horizon is brighter than the zenith');
  assert.ok(h[2] / h[0] < 0.75 * (z[2] / z[0]), 'and paler: less blue for its red');
  // about a tenth as bright as sunlit white paper, as a clear sky is
  near(G.luminance(z), 0.04, 0.2, 'zenith luminance against a white surface in the Sun');
});

test('Earth: red and orange round a low Sun, with the sky above it still blue', () => {
  for (const sunAlt of [3, 1, 0]) {
    const glow = sky('earth', 0, sunAlt + 3, sunAlt).radiance;
    assert.ok(glow[0] > glow[1] && glow[1] > glow[2], `Sun ${sunAlt} degrees up: the glow above it is red-dominant: ${glow}`);
    const z = sky('earth', 0, 89, sunAlt).radiance;
    assert.ok(z[2] > z[0], `Sun ${sunAlt} degrees up: the zenith is still blue: ${z}`);
    assert.ok(G.luminance(glow) > 10 * G.luminance(z), 'and the glow far outshines the zenith');
  }
  // away from the Sun the low sky is not red
  const away = sky('earth', 180, 20, 1).radiance;
  assert.ok(away[2] > away[0]);
});

test('Earth: the light of a low Sun is redder and weaker than at noon', () => {
  const { model, luts } = air('earth');
  const noon = G.sunTransmittance(model, luts, 2, Math.sin(60 * DEG)), low = G.sunTransmittance(model, luts, 2, Math.sin(2 * DEG));
  for (const k of [0, 1, 2]) assert.ok(low[k] < noon[k], 'weaker in every colour');
  assert.ok(noon[0] > noon[1] && noon[1] > noon[2], 'even at noon a little yellow');
  assert.ok(low[0] / low[2] > 20 * (noon[0] / noon[2]), `far redder when low: ${low} against ${noon}`);
  near(noon[1], 0.75, 0.9, 'most green light arrives at noon');
  // the same number is what the sky integral reports for a line of sight toward the Sun
  const t = G.skyRadiance(model, luts, { heightM: 2, view: G.localDirection(0, 2), sun: G.localDirection(0, 2) }).transmittance;
  for (const k of [0, 1, 2]) near(t[k] / low[k], 0.999, 1.001, 'transmittance of the line of sight to the Sun');
});

test('Earth: dark at night, and twilight in between', () => {
  const lum = (sunAlt) => G.luminance(sky('earth', 90, 60, sunAlt).radiance);
  assert.equal(lum(-30), 0, 'no light at all with the Sun 30 degrees down');
  let prev = Infinity;
  for (const a of [30, 10, 0, -3, -6, -9, -12]) { const y = lum(a); assert.ok(y < prev, `darker with the Sun at ${a}`); prev = y; }
  near(lum(-6) / lum(30), 1e-5, 3e-3, 'the end of civil twilight against day');
  // the night sky dims nothing but lets the stars through, a little less near the horizon
  const high = sky('earth', 90, 60, -30).transmittance, lowT = sky('earth', 90, 3, -30).transmittance;
  assert.ok(high[1] > 0.8 && lowT[1] < 0.3 && lowT[1] > 0.01);
});

test('Mars: a butterscotch day, and a blue glow close to the Sun at sunset', () => {
  // by day, away from the Sun: red over green over blue, everywhere
  for (const [az, alt] of [[90, 89], [180, 30], [90, 5], [60, 45]]) {
    const c = sky('mars', az, alt, 50).radiance;
    assert.ok(c[0] > c[1] && c[1] > c[2], `day sky at ${az}/${alt} is butterscotch: ${c}`);
  }
  // with the Sun a few degrees up, the sky close to it is blue-dominant: the dust throws blue light forward
  for (const sunAlt of [4, 8]) {
    for (const [dAz, dAlt] of [[0, 3], [3, 1], [0, 6]]) {
      const c = sky('mars', dAz, sunAlt + dAlt, sunAlt).radiance;
      assert.ok(c[2] > c[0] && c[2] > c[1], `Sun ${sunAlt} up, ${dAz}/${dAlt} from it: blue-dominant: ${c}`);
    }
    // while further round it is butterscotch still
    const far = sky('mars', 60, sunAlt + 5, sunAlt).radiance;
    assert.ok(far[0] > far[1] && far[1] > far[2]);
  }
  // the glow is far bluer than the rest of the sky even with the Sun on the horizon
  const glow = sky('mars', 0, 5, 0).radiance, rest = sky('mars', 90, 5, 0).radiance;
  assert.ok(glow[2] / glow[0] > 2 * (rest[2] / rest[0]));
});

test('an airless world has no sky: nothing added, nothing hidden, at noon as at night', () => {
  for (const id of ['moon', 'europa', 'mercury']) {
    for (const sunAlt of [80, 2, -40]) {
      const s = G.skyOf({ bodyId: id, view: G.localDirection(10, 30), sun: G.localDirection(0, sunAlt), sunlight: 1 });
      assert.equal(s.kind, 'none');
      assert.deepEqual(s.radiance, [0, 0, 0]);
      assert.deepEqual(s.transmittance, [1, 1, 1]);
    }
  }
  // the same call on a world with air gives its sky
  const e = G.skyOf({ bodyId: 'earth', air: air('earth'), view: G.localDirection(90, 60), sun: G.localDirection(0, 50) });
  assert.equal(e.kind, 'air');
  assert.ok(e.radiance[2] > e.radiance[0] && e.transmittance[0] > 0.8);
});

test('Venus and Titan: an opaque overcast, brighter by day than by night; cleared, they have no air', () => {
  const sun = (alt) => G.localDirection(0, alt);
  for (const [id, d] of [['venus', 0.723], ['titan', 9.58]]) {
    const world = id === 'titan' ? air('titan') : null;
    const at = (alt, up = 45) => G.skyOf({ bodyId: id, air: world, view: G.localDirection(90, up), sun: sun(alt), sunlight: 1 / (d * d) });
    const day = at(60);
    assert.equal(day.kind, 'opaque');
    assert.deepEqual(day.transmittance, [0, 0, 0], `${id}: nothing shows through`);
    assert.ok(day.radiance[0] > day.radiance[1] && day.radiance[1] > day.radiance[2], `${id}: the light that filters down is orange: ${day.radiance}`);
    let prev = Infinity;
    for (const a of [90, 60, 30, 5, 0, -5, -20]) { const y = G.luminance(at(a).radiance); assert.ok(y < prev, `${id}: darker with the Sun at ${a}`); prev = y; }
    assert.ok(G.luminance(at(-20).radiance) < 1e-3 * G.luminance(day.radiance), `${id}: night is far darker than day`);
    // evenly lit: no brighter toward the Sun, three times brighter overhead than at the horizon
    assert.deepEqual(G.skyOf({ bodyId: id, air: world, view: G.localDirection(0, 45), sun: sun(60), sunlight: 1 }).radiance, G.skyOf({ bodyId: id, air: world, view: G.localDirection(180, 45), sun: sun(60), sunlight: 1 }).radiance);
    near(G.luminance(at(60, 90).radiance) / G.luminance(at(60, 0).radiance), 2.99, 3.01, `${id}: zenith against horizon`);
    // cleared: as an airless world
    const clear = G.skyOf({ bodyId: id, clearHaze: true, air: world, view: G.localDirection(90, 45), sun: sun(60), sunlight: 1 });
    assert.equal(clear.kind, 'none');
    assert.deepEqual([clear.radiance, clear.transmittance], [[0, 0, 0], [1, 1, 1]]);
  }
});

test('the light on the ground under an opaque sky matches the landers', () => {
  // Venus: about 2.5 percent of sunlight reaches the ground, averaged over the day side (Tomasko et al. 1980)
  let sum = 0, weight = 0;
  for (let i = 0; i < 200; i++) { const mu = (i + 0.5) / 200; sum += G.luminance(G.overcastLight('venus', mu, 1)); weight += mu; }
  near(sum / weight, 0.022, 0.028, 'Venus: mean share of sunlight at the ground');
  near(G.luminance(G.overcastLight('venus', Math.cos(67 * DEG), 1)) / Math.cos(67 * DEG), 0.012, 0.025, 'Venus: at the Pioneer Venus probe site (Sun 67 degrees from overhead)');
  // Titan: about a tenth of the sunlight, a thousandth of Earth's noon (Huygens, Tomasko et al. 2005)
  const titan = G.overcastLight('titan', Math.sin(60 * DEG), 1, air('titan'));
  near(G.luminance(titan), 0.05, 0.15, 'Titan: share of sunlight at the ground, Sun 60 degrees up');
  near(G.luminance(titan) / (9.58 * 9.58), 0.4e-3, 2e-3, 'Titan against full sunlight on Earth');
  // the overcast sky's light on level ground is the ground's light: the 9/7 is right
  let e = 0;
  for (let i = 0; i < 2000; i++) { const mu = (i + 0.5) / 2000; e += G.overcastSky(mu) * mu * 2 / 2000; }
  near(e, 0.999, 1.001, 'overcast sky integrates to the light on the ground');
  // distant ground fades: on Venus a kilometre of air scatters most green light, on Titan it takes many
  near(1 / G.overcastFog('venus')[1], 800, 1300, 'Venus: metres of air per scattering, green');
  near(1 / G.overcastFog('titan', air('titan'))[1], 5000, 30000, 'Titan: the same');
});

test('the sky integral is the atmosphere model\'s own, and holds up from a mountain', () => {
  // wherever the general routine counts its columns forward too, the two agree to the last digit
  for (const id of ['earth', 'mars']) {
    const { model, luts } = air(id);
    for (const [alt, az, sunAlt] of [[30, 40, 50], [1, 90, 20], [5, 3, 4], [70, 180, -3]]) {
      const view = G.localDirection(az, alt), sun = G.localDirection(0, sunAlt);
      const mine = G.skyRadiance(model, luts, { heightM: 2, view, sun });
      const h = 2 / (model.radiusKm * 1000), mu = view[2], dds = view[0] * sun[0] + view[1] * sun[1] + view[2] * sun[2];
      const b = (1 + h) * Math.sqrt(1 - mu * mu), sCam = (1 + h) * mu;
      const ref = M.integrateRay(model, luts, { b, pds: (sun[2] * (1 + h) - sCam * dds) / b, dds, sCam, ground: false, n: 16 });
      for (const k of [0, 1, 2]) {
        near(mine.radiance[k] / (Math.PI * ref.L[k]), 1 - 1e-6, 1 + 1e-6, `${id}: radiance at ${alt}/${az}`);
        near(mine.transmittance[k] / ref.T[k], 1 - 1e-6, 1 + 1e-6, `${id}: transmittance`);
      }
    }
  }
  // 21 km up on Mars (Olympus Mons): the sky is smooth across the height where the general routine changes method
  const { model, luts } = air('mars');
  let prev = null;
  for (let alt = 4; alt <= 9; alt += 0.25) {
    const c = G.skyRadiance(model, luts, { heightM: 21000, view: G.localDirection(40, alt), sun: G.localDirection(0, 20) }).radiance;
    if (prev) near(c[1] / prev[1], 0.955, 1.0, `Mars from 21 km: no step in the sky between ${alt - 0.25} and ${alt} degrees`);
    prev = c;
  }
  // less air above a mountain: a darker sky and a clearer Sun
  assert.ok(G.luminance(sky('mars', 90, 60, 40, 21000).radiance) < 0.5 * G.luminance(sky('mars', 90, 60, 40, 2).radiance));
  assert.ok(G.sunTransmittance(model, luts, 21000, 0.1)[1] > G.sunTransmittance(model, luts, 2, 0.1)[1]);
  // fewer steps at Low quality cost little: within a tenth of the full count
  for (const id of ['earth', 'mars']) {
    for (const [alt, sunAlt] of [[2, 30], [60, 30], [6, 3]]) {
      const o = { heightM: 2, view: G.localDirection(20, alt), sun: G.localDirection(0, sunAlt) };
      const lo = G.skyRadiance(air(id).model, air(id).luts, { ...o, steps: GROUND_QUALITY.low.skySteps }).radiance;
      const hi = G.skyRadiance(air(id).model, air(id).luts, { ...o, steps: 64 }).radiance;
      for (const k of [0, 1, 2]) near(lo[k] / hi[k], 0.88, 1.12, `${id}: ${GROUND_QUALITY.low.skySteps} steps against 64 at ${alt}/${sunAlt}`);
    }
  }
});

test('the ground\'s light and the air in front of it', () => {
  const { model, luts } = air('earth');
  const noon = G.groundAir(model, luts, { heightM: 1, sunMu: Math.sin(60 * DEG) });
  const low = G.groundAir(model, luts, { heightM: 1, sunMu: Math.sin(3 * DEG) });
  const dusk = G.groundAir(model, luts, { heightM: 1, sunMu: Math.sin(-4 * DEG) });
  assert.ok(low.direct[0] / low.direct[2] > 5 * (noon.direct[0] / noon.direct[2]), 'the low Sun lights the ground red');
  assert.deepEqual(dusk.direct, [0, 0, 0], 'no Sun after sunset');
  assert.ok(G.luminance(dusk.ambient) > 0 && G.luminance(dusk.ambient) < 0.05 * G.luminance(noon.ambient), 'but twilight still lights the ground');
  assert.ok(noon.ambient[2] > noon.ambient[0], 'the sky\'s light on the ground is blue');
  // the air hides ground some tens of kilometres off, blue soonest
  near(1 / noon.haze.ext[1], 20000, 60000, 'metres of air per scattering, green');
  assert.ok(noon.haze.ext[2] > noon.haze.ext[0]);
  // distant ground takes the sky's colour: what the air adds over a long path is the sky at the horizon, where the
  // air is thick enough to hide what is behind it (blue)
  const view = G.localDirection(90, 0.05), sun = G.localDirection(0, 60);
  const c = view[0] * sun[0] + view[1] * sun[1] + view[2] * sun[2], ph = [0, 0, 0];
  M.phaseHaze(model, c, ph);
  const far = [0, 1, 2].map((k) => noon.haze.rayleigh[k] * M.phaseRayleigh(c) + noon.haze.mie[k] * ph[k] + noon.haze.even[k]);
  const horizonSky = G.skyRadiance(model, luts, { heightM: 1, view, sun, steps: 32 }).radiance;
  near(far[2] / horizonSky[2], 0.8, 1.25, 'far ground against the horizon sky, blue');
  // Mars: the dust is nearly grey, and thinner on a mountain
  const mars = air('mars');
  const m0 = G.groundAir(mars.model, mars.luts, { heightM: 1, sunMu: 0.7, sunlight: 0.43 });
  const m21 = G.groundAir(mars.model, mars.luts, { heightM: 21000, sunMu: 0.7, sunlight: 0.43 });
  near(m0.haze.ext[2] / m0.haze.ext[0], 1, 1.3, 'Mars: extinction blue over red');
  assert.ok(m21.haze.ext[1] < 0.2 * m0.haze.ext[1]);
});

test('light from another world: Earthshine on the Moon, moonlight on Earth', () => {
  const earthFull = G.worldshine(0.434, 6371 / AU_KM, 1, 384400 / AU_KM, 0);
  near(earthFull, 0.8e-4, 1.6e-4, 'full Earth on the Moon, against sunlight');
  const moonFull = G.worldshine(0.12, 1737.4 / AU_KM, 1, 384400 / AU_KM, 0);
  near(1 / moonFull, 300000, 500000, 'sunlight is about 400,000 times a full Moon');
  near(G.worldshine(0.12, 1737.4 / AU_KM, 1, 384400 / AU_KM, Math.PI / 2) / moonFull, 0.3, 0.33, 'a matte half Moon gives a third of the full one');
  assert.ok(G.worldshine(0.12, 1737.4 / AU_KM, 1, 384400 / AU_KM, Math.PI) < 1e-12 * moonFull, 'a new Moon none');
  near(G.worldshine(0.538, 71492 / AU_KM, 5.2, 671000 / AU_KM, 0) * 5.2 * 5.2, 0.004, 0.008, 'full Jupiter on Europa, against the sunlight there');
});

test('skyDim: 0 at night, towards 1 under a bright sky, never on an airless world', () => {
  const dim = (id, sunAlt) => G.skyDimOf(G.luminance(G.meterSky(air(id).model, air(id).luts, { heightM: 2, sunMu: Math.sin(sunAlt * DEG), sunlight: id === 'mars' ? 0.43 : id === 'pluto' ? 1 / 1560 : 1 })));
  assert.equal(dim('earth', -30), 0, 'night');
  assert.equal(dim('earth', -14), 0, 'the end of twilight');
  near(dim('earth', 40), 0.99, 1, 'day');
  near(dim('earth', 0), 0.9, 1, 'sunset: no stars yet');
  near(dim('earth', -6), 0.2, 0.9, 'the end of civil twilight: the brightest stars are out');
  let prev = 2;
  for (const a of [20, 0, -3, -6, -9, -12, -20]) { const x = dim('earth', a); assert.ok(x <= prev, `no brighter as the Sun sinks to ${a}`); prev = x; }
  near(dim('mars', 40), 0.99, 1, 'Mars by day');
  assert.equal(dim('mars', -40), 0);
  // faint means faint: Pluto's haze hides few stars even at noon
  near(dim('pluto', 40), 0, 0.3, 'Pluto by day');
  // an airless sky has no brightness at any hour
  assert.equal(G.skyDimOf(0), 0);
  assert.equal(G.skyDimOf(G.luminance(G.skyOf({ bodyId: 'moon', view: [0, 0, 1], sun: G.localDirection(0, 80) }).radiance)), 0);
  assert.equal(G.skyDimOf(1), 1);
});

test('the suggested exposure: an eye adapts to dusk, but not all the way', () => {
  assert.equal(G.exposureBoost(1), 1, 'open sunlight: the automatic exposure as it is');
  assert.equal(G.exposureBoost(3), 1);
  near(G.exposureBoost(0.1), 4.5, 5.5, 'Titan\'s haze: a white card shown at half of white');
  near(G.exposureBoost(1e-3) * 1e-3, 0.1, 0.15, 'the end of civil twilight: at an eighth');
  assert.equal(G.exposureBoost(0), G.BOOST_MAX);
  assert.equal(G.exposureBoost(1e-12), G.BOOST_MAX);
  let prev = 0;
  for (const r of [1, 0.3, 0.1, 1e-2, 1e-4, 1e-6]) { const b = G.exposureBoost(r); assert.ok(b >= prev && b * r <= 1); prev = b; }
});

test('the ground says it is illustrative, in plain words', () => {
  const notes = [
    G.groundNote({ kind: 'air', bodyId: 'mars', hasMap: true }),
    G.groundNote({ kind: 'none', bodyId: 'moon', hasMap: false }),
    G.groundNote({ kind: 'opaque', bodyId: 'titan', hasMap: true }),
    G.groundNote({ kind: 'none', bodyId: 'venus', hasMap: true, clearHaze: true }),
  ];
  assert.equal(notes[0], 'Ground is illustrative: its colour comes from the map at this spot, its shape is generated.');
  assert.ok(notes[1].includes('average colour of this world'));
  assert.ok(notes[2].includes('opaque') && notes[2].includes('orange-brown'));
  assert.ok(notes[3].includes('not real'));
  for (const n of notes) {
    assert.ok(n.startsWith('Ground is illustrative'));
    assert.ok(!/ - |–|—/.test(n), `no dash used as punctuation: ${n}`);
  }
  // each kind of world has a look, craters only where there is no air to wipe them out, and two places differ
  assert.ok(G.groundLook(surfaceOf(getBody('moon')), 'moon').craters > 0.5);
  assert.equal(G.groundLook(surfaceOf(getBody('earth')), 'earth', { hasMap: true }).craters, 0);
  assert.equal(G.groundLook(surfaceOf(getBody('earth')), 'earth', { hasMap: false }).water, 1, 'Earth without a map is drawn as its seas');
  assert.ok(G.groundLook(surfaceOf(getBody('europa')), 'europa').stones < G.groundLook(surfaceOf(getBody('mars')), 'mars').stones);
  assert.notDeepEqual(G.groundSeed('mars', 18.65, 226.2), G.groundSeed('mars', -14.5, 175.5));
  assert.deepEqual(G.groundSeed('mars', 18.65, 226.2), G.groundSeed('mars', 18.65, 226.2));
});

test('the shader chunks are in step with the arithmetic', () => {
  assert.ok(C.GROUND_SKY_GLSL.includes('void groundSky('));
  assert.ok(C.GROUND_SHARED_GLSL.includes('float groundDistance(') && C.GROUND_SHARED_GLSL.includes('float sunAbove('));
  assert.ok(C.GROUND_SKY_MAIN.includes(`max(d.z, ${G.SKY_MIN_MU.toExponential().replace('e-', 'e-')})`) || C.GROUND_SKY_MAIN.includes('max(d.z, 2e-4)'), 'the lowest line of sight');
  assert.equal(G.SKY_MIN_MU, 2e-4);
  assert.ok(C.GROUND_OVERCAST_MAIN.includes('(9.0 / 7.0) * (1.0 + 2.0 *'), 'the overcast sky');
  for (const name of ['uGeom', 'uSunL', 'uLocal']) assert.ok((C.GROUND_SHARED_GLSL + C.GROUND_VERT).includes(name));
  // no pass reads or writes depth, and every pass ends in the display encoding
  for (const main of [C.GROUND_SKY_MAIN, C.GROUND_OVERCAST_MAIN, C.GROUND_MAIN]) {
    assert.ok(main.includes('#include <colorspace_fragment>'));
    assert.ok(!main.includes('gl_FragDepth'));
  }
  assert.ok(GROUND_QUALITY.low.skySteps < GROUND_QUALITY.medium.skySteps && GROUND_QUALITY.medium.skySteps < GROUND_QUALITY.high.skySteps);
});

// ---------------------------------------------------------------------------------------------------- the plugin

const JD = 2461396.5;   // 2026-12-22 00:00 UTC
const IDS = ['mercury', 'venus', 'earth', 'moon', 'mars', 'jupiter', 'europa', 'io', 'saturn', 'titan'];
/** An observer on a world, at a place where the Sun stands `sunAlt` degrees high (negative: that far below level). */
function observer(host, sunAlt) {
  const b = getBody(host), f = getBodyFrame(host, JD), centre = getPosition(host, JD);
  const d = Math.hypot(...centre), s = centre.map((x) => -x / d);
  // turn away from the point under the Sun, toward the world's north pole, by the Sun's distance from overhead
  const ps = f.z[0] * s[0] + f.z[1] * s[1] + f.z[2] * s[2];
  let n = f.z.map((x, k) => x - ps * s[k]);
  const nl = Math.hypot(...n);
  n = n.map((x) => x / nl);
  const z = (90 - sunAlt) * DEG;
  const { lonDeg: lon, latDeg: lat } = directionToLonLat(f, s.map((x, k) => Math.cos(z) * x + Math.sin(z) * n[k]));
  const axes = localAxes(f, lon, lat), up = lonLatToDirection(f, lon, lat);
  const r = b.radiusKm + 0.002;
  // as src/sim/observer.js gives it: altKm is the eye's height above the reference surface, and the dip goes with it
  return {
    ok: true, kind: 'surface', host, hostRadiusKm: b.radiusKm, altKm: 0.002, dipDeg: G.horizon(b.radiusKm * 1000, 2).dipDeg, eyeM: 2, lat, lon, axes,
    pos: centre.map((x, k) => x + (up[k] * r) / AU_KM),
  };
}
/** The frame context and the scenic context the plugin is given, for an observer; the camera looks north, 10 degrees up. */
function frame(obs, over = {}) {
  const items = new Map();
  for (const id of IDS) {
    const b = getBody(id), W = getPosition(id, JD);
    const rel = [W[0] - obs.pos[0], W[1] - obs.pos[1], W[2] - obs.pos[2]];
    const dSun = Math.hypot(...W);
    items.set(id, {
      body: b, surface: surfaceOf(b), e: { rel, camDist: Math.hypot(...rel), visible: id !== obs.host },
      radiiAu: [b.radiusKm / AU_KM, b.radiusKm / AU_KM, b.radiusKm / AU_KM], sunDir: W.map((x) => -x / dSun), sunDist: dSun,
    });
  }
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 1e-7, 1e7);
  const { north: N, up: U } = obs.axes, c = Math.cos(10 * DEG), s = Math.sin(10 * DEG);
  camera.up.set(U[0], U[1], U[2]);
  camera.lookAt(N[0] * c + U[0] * s, N[1] * c + U[1] * s, N[2] * c + U[2] * s);
  camera.updateMatrixWorld();
  const children = [];
  const fc = { jd: JD, F: obs.pos, camera, camPos: camera.position, pxPerRad: 1000, width: 1600, height: 900, look: 'scenic', beThere: { obs, onSurface: true, clearHaze: false, showStars: false, fovDeg: 60, ...over } };
  const ctx = { items, maps: null, quality: { name: 'high', maxLevel: 2 }, group: { add: (o) => children.push(o) }, sunPos: obs.pos.map((x) => -x) };
  return { fc, ctx, children };
}

test('the plugin draws nothing unless the view is from a surface', () => {
  const ground = createGround({ maps: null });
  assert.equal(ground.name, 'ground');
  const { fc, ctx, children } = frame(observer('moon', 50));
  for (const beThere of [null, undefined, { ...fc.beThere, onSurface: false }, { ...fc.beThere, obs: { ...fc.beThere.obs, host: 'nowhere' } }]) {
    const f2 = { ...fc, beThere };
    ground.update(f2, ctx);
    assert.equal(ground.debug(), null);
    assert.equal(ground.info(), null);
    assert.equal(ground.meter(), null);
    assert.equal(ground.skyDim(), 0);
    assert.equal(f2.sunExtinction, undefined, 'the Sun is left alone');
    assert.ok(Object.values(ground.meshes).every((m) => !m.visible));
  }
  assert.equal(children.length, 1, 'its group is added to the scenic group once');
  assert.equal(children[0], ground.group);
  assert.equal(ground.busy(), false);
  // draw order: the sky before the Sun's glare (1000), the overcast and the ground after it
  assert.ok(ground.meshes.sky.renderOrder > 20 && ground.meshes.sky.renderOrder < 1000);
  assert.ok(ground.meshes.overcast.renderOrder > 1000 && ground.meshes.ground.renderOrder > ground.meshes.overcast.renderOrder);
  assert.deepEqual([ground.meshes.sky.renderOrder, ground.meshes.overcast.renderOrder, ground.meshes.ground.renderOrder], [GROUND_ORDERS.sky, GROUND_ORDERS.overcast, GROUND_ORDERS.ground]);
  for (const m of Object.values(ground.meshes)) assert.deepEqual([m.material.depthTest, m.material.depthWrite, m.material.transparent], [false, false, true]);
});

test('the plugin puts the horizon where the observer says it is', () => {
  const ground = createGround({ maps: null });
  const at = (over) => { const f = frame({ ...observer('mars', 30), ...over }); ground.update(f.fc, f.ctx); return ground.debug(); };
  const R = getBody('mars').radiusKm * 1000;
  // on the reference surface: two metres up, the horizon 3.7 km off
  let d = at({});
  near(d.eyeM, 1.999, 2.001, 'eye height');
  near(d.radiusM / R, 1 - 1e-9, 1 + 1e-9, 'the ground is the reference surface');
  near(d.horizonM, 3675, 3695, 'horizon');
  // a place 21 km up, as observer.js describes it (the reference surface seen from that height): dip 6.4 degrees
  const high = G.horizon(R, 21002);
  d = at({ altKm: 21.002, dipDeg: high.dipDeg });
  near(d.dipDeg, 6.36, 6.37, 'dip from 21 km');
  near(d.eyeM, 21001.9, 21002.1, 'the eye is 21 km above the ground that is drawn');
  near(d.horizonM, 377880, 377920, 'and sees 378 km');
  near(d.heightM, 21001.9, 21002.1, 'the air is taken at the eye\'s own height');
  // a place 3 km down in a hollow: ground that much lower, seen from eye height
  d = at({ altKm: -3 + 0.002, dipDeg: G.horizon(R - 3000, 2).dipDeg });
  near(d.eyeM, 1.99, 2.01, 'eye height in the hollow');
  near(R - d.radiusM, 2999, 3001, 'the ground lies 3 km below the reference surface');
  assert.equal(d.heightM, 0, 'the air model has no heights below its surface');
  // with no dip given, the eye stands on ground at the place's own height
  d = at({ altKm: 21.002, dipDeg: undefined });
  near(d.eyeM, 1.999, 2.001, 'standing');
  near(d.radiusM - R, 20999, 21001, 'on ground 21 km up');
  near(d.dipDeg, 0.061, 0.063, 'with the horizon of a man, not of a mast');
});

test('the plugin on an airless world: ground only, a black sky at noon, the Sun untouched', () => {
  const ground = createGround({ maps: null });
  const { fc, ctx } = frame(observer('moon', 50));
  ground.update(fc, ctx);
  const d = ground.debug();
  assert.equal(d.kind, 'none');
  assert.deepEqual(d.passes, { sky: false, overcast: false, ground: true });
  near(d.sunAltDeg, 49.9, 50.1, 'the Sun stands where the test put it');
  near(d.horizonM, 2630, 2640, 'the Moon\'s horizon');
  assert.equal(ground.skyDim(), 0, 'no sky to fade the stars: that is the exposure\'s business');
  assert.equal(fc.sunExtinction, undefined, 'the Sun blazes undimmed');
  const info = ground.info();
  assert.deepEqual([info.sky, info.groundIllustrative, info.hasMap], ['none', true, false]);
  assert.ok(info.note.startsWith('Ground is illustrative') && info.note.includes('average colour'));
  const m = ground.meter();
  near(m.white, 0.74, 0.79, 'a white card in the Sun 50 degrees up, near 1 AU: sin(50)');
  near(m.ground / m.white, 0.08, 0.16, 'the Moon\'s soil is dark');
  assert.equal(m.sky, 0);
  assert.equal(m.viewSky, 0);
  near(m.groundFraction, 0.3, 0.4, 'looking 10 degrees up, a third of the frame is ground');
  near(m.exposure, 1.0, 1.4, 'exposed as for any sunlit world at 1 AU');
  // the Sun half set: its light and its glare are halved through the hook of sun.js
  const low = frame(observer('moon', -G.horizon(1737400, 2).dipDeg));
  ground.update(low.fc, low.ctx);
  near(ground.debug().sunUp, 0.45, 0.55, 'half the disc above the true horizon');
  near(low.fc.sunExtinction[0], 0.45, 0.55, 'and half its light');
  // night: by Earthshine (the Earth is up over the near side)
  const night = frame(observer('moon', -40));
  ground.update(night.fc, night.ctx);
  assert.deepEqual(night.fc.sunExtinction, [0, 0, 0]);
  assert.ok(ground.meter().white < 2e-4 && ground.meter().boost > 100);
});

test('the plugin on Earth: the sky pass, a reddened Sun, stars faded by day and back at night', () => {
  const ground = createGround({ maps: null });
  const day = frame(observer('earth', 45));
  ground.update(day.fc, day.ctx);
  let d = ground.debug();
  assert.equal(d.kind, 'air');
  assert.deepEqual(d.passes, { sky: true, overcast: false, ground: true });
  assert.equal(d.skySteps, GROUND_QUALITY.high.skySteps);
  near(ground.skyDim(), 0.99, 1, 'a bright sky hides the stars');
  const t = day.fc.sunExtinction;
  assert.ok(t[0] > t[1] && t[1] > t[2] && t[2] > 0.5, `the Sun through the air, a little yellow: ${t}`);
  assert.equal(ground.sunExtinction(), t);
  assert.equal(ground.info().sky, 'air');
  const m = ground.meter();
  near(m.white, 0.5, 0.8, 'light on the ground: Sun through the air, and the sky');
  near(m.sky, 0.03, 0.3, 'the sky\'s luminance');
  assert.ok(m.viewSky > 0 && m.exposure > 0.5 && m.exposure < 3);
  // the atmosphere's own uniforms were handed to the sky pass
  assert.equal(ground.meshes.sky.material.uniforms.uAtmoColumns.value.image.width, M.TAU_LUT.w);
  assert.ok(ground.meshes.sky.material.uniforms.uAtmoBetaR.value.z > ground.meshes.sky.material.uniforms.uAtmoBetaR.value.x);
  // sunset: the Sun far redder
  const low = frame(observer('earth', 2));
  ground.update(low.fc, low.ctx);
  const s = low.fc.sunExtinction;
  assert.ok(s[0] / s[2] > 20 * (t[0] / t[2]) && s[0] < 0.5 * t[0], `the low Sun: ${s}`);
  // night: stars at full strength, the integral skipped
  const night = frame(observer('earth', -35));
  ground.update(night.fc, night.ctx);
  d = ground.debug();
  assert.equal(ground.skyDim(), 0);
  assert.equal(d.skySteps, 0);
  assert.deepEqual(d.passes, { sky: true, overcast: false, ground: true }, 'the air still dims stars near the horizon');
  assert.deepEqual(night.fc.sunExtinction, [0, 0, 0]);
  // Low quality: fewer steps
  day.ctx.quality = { name: 'low', maxLevel: 0 };
  ground.update(day.fc, day.ctx);
  assert.equal(ground.debug().skySteps, GROUND_QUALITY.low.skySteps);
  // switched off with the look
  ground.setVisible(false);
  ground.update(day.fc, day.ctx);
  assert.equal(ground.debug(), null);
  assert.ok(Object.values(ground.meshes).every((mesh) => !mesh.visible));
});

test('the plugin on Mars, Titan and Venus', () => {
  const ground = createGround({ maps: null });
  const mars = frame(observer('mars', 40));
  ground.update(mars.fc, mars.ctx);
  assert.equal(ground.debug().kind, 'air');
  near(ground.debug().horizonM, 3675, 3695, 'Mars\'s horizon');
  near(ground.skyDim(), 0.99, 1, 'Mars by day');
  const t = mars.fc.sunExtinction;
  near(t[2] / t[0], 0.9, 1, 'dust dims the Sun almost evenly');

  for (const id of ['titan', 'venus']) {
    const f = frame(observer(id, 50));
    ground.update(f.fc, f.ctx);
    let d = ground.debug();
    assert.equal(d.kind, 'opaque', id);
    assert.deepEqual(d.passes, { sky: false, overcast: true, ground: true });
    assert.deepEqual(f.fc.sunExtinction, [0, 0, 0], `${id}: the Sun and its glare are put out`);
    assert.equal(ground.skyDim(), 1);
    const info = ground.info();
    assert.equal(info.sky, 'opaque');
    assert.ok(info.note.includes('opaque') && info.groundIllustrative === true);
    const m = ground.meter();
    near(m.white / m.open, 0.01, 0.15, `${id}: a small share of the sunlight reaches the ground`);
    assert.ok(m.boost > 3 && m.viewSky > 0);
    // "clear the haze (not real)": as an airless world, and the Sun is back
    const c = frame(observer(id, 50), { clearHaze: true });
    ground.update(c.fc, c.ctx);
    d = ground.debug();
    assert.equal(d.kind, 'none');
    assert.deepEqual(d.passes, { sky: false, overcast: false, ground: true });
    assert.equal(c.fc.sunExtinction, undefined);
    assert.equal(ground.skyDim(), 0);
    assert.ok(ground.info().note.includes('not real'));
    near(ground.meter().white / ground.meter().open, 0.7, 0.8, `${id}: full sunlight on the ground`);
  }
});

test('an eclipse darkens the ground and the sky', () => {
  // an observer on Europa, with a made-up world of Jupiter's size put squarely between it and the Sun
  const ground = createGround({ maps: null });
  const f = frame(observer('europa', 60));
  ground.update(f.fc, f.ctx);
  const open = ground.meter();
  assert.equal(open.eclipse, 1);
  const sun = f.ctx.sunPos, d = Math.hypot(...sun);
  const blocker = { ...f.ctx.items.get('jupiter'), body: { id: 'blocker' }, e: { rel: sun.map((x) => (x / d) * 0.004), camDist: 0.004, visible: true } };
  f.ctx.items.set('blocker', blocker);
  ground.update(f.fc, f.ctx);
  const dark = ground.meter();
  assert.equal(dark.eclipse, 0, 'the Sun is wholly hidden');
  assert.ok(dark.white < 0.05 * open.white, 'and the ground is lit only by what else is in the sky');
  // half-way off the Sun's disc: half the light
  const side = [sun[1], -sun[0], 0], sl = Math.hypot(...side);
  const R = blocker.radiiAu[0];
  blocker.e.rel = sun.map((x, k) => (x / d) * 0.004 + (side[k] / sl) * R);
  ground.update(f.fc, f.ctx);
  near(ground.meter().eclipse, 0.4, 0.6, 'limb across the middle of the Sun');
  near(ground.meter().white / open.white, 0.35, 0.65, 'half the light on the ground');
});
