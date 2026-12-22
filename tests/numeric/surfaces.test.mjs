// Scenic surfaces (brief tasks 1.3, 1.6, 1.9): the eclipse overlap formula, the surface table, and what the
// inspector is told is "illustrative". The GLSL in src/scene/scenic/glsl/eclipse.js has a JavaScript twin written
// line for line beside it; these tests hold the twin to an independent, direct evaluation in double precision.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sunHiddenFraction, sunVisibility, ECLIPSE_MAX_OCCLUDERS } from '../../src/scene/scenic/glsl/eclipse.js';
import { albedoColor, bandProfile, lineaeOf, BAND_TEXELS, LINEAE_MAX, PROC_KIND, DARK_FLOOR, OCEAN_REFLECTANCE } from '../../src/scene/scenic/glsl/procedural.js';
import { seedOf } from '../../src/scene/scenic/glsl/noise.js';
import { buildCatalog } from '../../src/data/catalog.js';
import { surfaceOf, surfaceProvenance, defaultLumpy, hasMeasuredShape, SURFACES, KIND_DEFAULTS, ROUND_ABOVE_KM } from '../../src/data/surfaces.js';

/** Reference: area of overlap of two circles by the textbook formula, as a fraction of the Sun's disc (radius rs). */
function reference(rs, ro, d) {
  if (d >= rs + ro) return 0;
  if (d <= Math.abs(ro - rs)) return Math.min(1, (ro * ro) / (rs * rs));
  const a1 = rs * rs * Math.acos((d * d + rs * rs - ro * ro) / (2 * d * rs));
  const a2 = ro * ro * Math.acos((d * d + ro * ro - rs * rs) / (2 * d * ro));
  const tri = 0.5 * Math.sqrt((-d + rs + ro) * (d + rs - ro) * (d - rs + ro) * (d + rs + ro));
  return (a1 + a2 - tri) / (Math.PI * rs * rs);
}
let seed = 20261222;
const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 4294967296; };

test('no shadow when the discs are apart, even when only just', () => {
  assert.equal(sunHiddenFraction(1, 1, 2.5), 0);
  assert.equal(sunHiddenFraction(1, 1, 2), 0);
  assert.equal(sunHiddenFraction(0.3, 40, 40.31), 0);
  assert.equal(sunHiddenFraction(5, 0.2, 5.2), 0);
  assert.ok(sunHiddenFraction(1, 1, 1.999) > 0);
});

test('total when the Sun is fully covered; the ratio of areas when the occluder looks smaller (annular)', () => {
  assert.equal(sunHiddenFraction(1, 1, 0), 1);
  assert.equal(sunHiddenFraction(1, 3, 1.9), 1);
  assert.equal(sunHiddenFraction(1, 3, 2), 1);
  assert.equal(sunHiddenFraction(0.01, 500, 499.9), 1);
  // the Moon near apogee covers 0.92 of the Sun's diameter: at most 0.846 of its light goes
  assert.ok(Math.abs(sunHiddenFraction(1, 0.92, 0) - 0.8464) < 1e-12);
  assert.ok(Math.abs(sunHiddenFraction(1, 0.92, 0.079) - 0.8464) < 1e-12);
  assert.ok(sunHiddenFraction(1, 0.92, 0.2) < 0.8464);
});

test('equal discs one radius apart hide 2/3 - sqrt(3)/(2 pi) of the Sun (tolerance 1e-9)', () => {
  const exact = 2 / 3 - Math.sqrt(3) / (2 * Math.PI);   // 0.391002...
  assert.ok(Math.abs(sunHiddenFraction(1, 1, 1) - exact) < 1e-9);
  assert.ok(Math.abs(sunHiddenFraction(0.0047, 0.0047, 0.0047) - exact) < 1e-9);
  // and a straight edge through the centre of a far smaller Sun hides half of it
  assert.ok(Math.abs(sunHiddenFraction(1, 1e6, 1e6) - 0.5) < 1e-5);
});

test('the hidden fraction never grows as the discs move apart', () => {
  for (const [rs, ro] of [[1, 1], [1, 0.3], [0.3, 1], [1, 1.02], [1, 0.98], [0.2, 39], [1, 2.5], [2.5, 1], [1, 400]]) {
    let last = Infinity;
    const lo = Math.max(0, Math.abs(ro - rs) - 0.1), hi = rs + ro + 0.1;
    for (let i = 0; i <= 4000; i++) {
      const f = sunHiddenFraction(rs, ro, lo + ((hi - lo) * i) / 4000);
      assert.ok(f <= last + 1e-9, `rs ${rs}, ro ${ro}, step ${i}: ${f} > ${last}`);
      assert.ok(f >= 0 && f <= 1);
      last = f;
    }
  }
});

test('agrees with the textbook overlap formula everywhere (tolerance 1e-5)', () => {
  let worst = 0;
  for (let i = 0; i < 40000; i++) {
    const rs = Math.pow(10, -2 + 3 * rnd()), ro = rs * Math.pow(10, -1.5 + 3.5 * rnd());
    const d = Math.abs(ro - rs) + (2 * Math.min(rs, ro)) * rnd();
    worst = Math.max(worst, Math.abs(sunHiddenFraction(rs, ro, d) - reference(rs, ro, d)));
  }
  assert.ok(worst < 1e-5, `worst error ${worst}`);
});

test('stays accurate in single precision, as on a graphics card, when one disc dwarfs the other (tolerance 0.002)', () => {
  // The textbook formula loses everything here: it subtracts terms a million times larger than the answer.
  let worst = 0;
  for (let i = 0; i < 40000; i++) {
    const rs = 0.05 + rnd(), ro = rs * Math.pow(10, -1 + 4 * rnd());        // up to 1000 times the Sun's disc
    const d = Math.fround(Math.abs(ro - rs) + (2 * Math.min(rs, ro)) * rnd());
    // compare with the double-precision twin given the same (already rounded) inputs
    worst = Math.max(worst, Math.abs(sunHiddenFraction(Math.fround(rs), Math.fround(ro), d, { single: true })
      - sunHiddenFraction(Math.fround(rs), Math.fround(ro), d)));
  }
  assert.ok(worst < 0.002, `worst single-precision error ${worst}`);
});

test('sunVisibility: umbra, penumbra and open sunlight behind a moon and behind an oblate planet', () => {
  const sun = [1, 0, 0], sunAng = 0.00465;
  // Earth (unit sphere) with the Moon 60 radii up-Sun: the sub-solar point is in deep shadow, the limb is not
  const moon = [{ center: [60, 0, 0], radius: 0.2725, polarRadius: 0.2725 }];
  assert.ok(sunVisibility([1, 0, 0], sun, sunAng, moon) < 0.1);
  assert.equal(sunVisibility([0, 1, 0], sun, sunAng, moon), 1);
  const mid = sunVisibility([Math.cos(0.25), Math.sin(0.25), 0], sun, sunAng, moon);
  assert.ok(mid > 0.05 && mid < 0.95, `penumbra ${mid}`);
  // nothing behind the Sun-ward side of the occluder itself
  assert.equal(sunVisibility([61, 0, 0], sun, sunAng, moon), 1);
  // a moon 30 planet-radii behind a planet flattened by 10 percent: a point 0.95 radii above the axis is in
  // shadow of the equatorial bulge but in sunlight over the pole
  const planet = [{ center: [30, 0, 0], radius: 1, polarRadius: 0.9 }];
  assert.ok(sunVisibility([0, 0.95, 0], sun, 0.0009, planet) < 0.01);
  assert.ok(sunVisibility([0, 0, 0.95], sun, 0.0009, planet) > 0.99);
  // the pole can be given explicitly
  assert.ok(sunVisibility([0, 0.95, 0], sun, 0.0009, [{ ...planet[0], pole: [0, 1, 0] }]) > 0.99);
  // several occluders multiply
  const two = sunVisibility([1, 0, 0], sun, sunAng, [{ center: [60, 0.25, 0], radius: 0.2725 }, { center: [80, -0.3, 0], radius: 0.3 }]);
  const one = sunVisibility([1, 0, 0], sun, sunAng, [{ center: [60, 0.25, 0], radius: 0.2725 }]);
  assert.ok(two < one && two >= 0);
  assert.equal(ECLIPSE_MAX_OCCLUDERS, 8);
});

const catalog = buildCatalog();

test('every catalog body has a complete surface record with a usable generated kind', () => {
  const fields = ['albedo', 'terminator', 'lunar', 'surge', 'limbDarken', 'procedural', 'lumpy', 'relief', 'craters', 'mottle', 'lineae', 'rough', 'detail', 'caps', 'airTau', 'twilight', 'source'];
  for (const b of catalog) {
    const s = surfaceOf(b);
    for (const f of fields) assert.ok(s[f] !== undefined && s[f] !== null, `${b.id}: ${f}`);
    if (b.type === 'star') continue;
    assert.ok(s.procedural in PROC_KIND, `${b.id}: kind ${s.procedural}`);
    assert.ok(s.albedo > 0 && s.albedo < 1.5, `${b.id}: albedo ${s.albedo}`);
    assert.ok(s.terminator >= 0.01 && s.terminator <= 0.3, `${b.id}: terminator`);
    assert.ok(s.lumpy >= 0 && s.lumpy <= 0.3, `${b.id}: lumpy ${s.lumpy}`);
    const c = albedoColor(b, s);
    assert.ok(c.every((v) => v >= 0 && v <= 1.0001), `${b.id}: albedo colour ${c}`);
  }
  for (const [id, rec] of Object.entries(SURFACES)) {
    assert.ok(typeof rec.source === 'string' && rec.source.length > 10, `${id}: every record names its source`);
    assert.ok(catalog.some((b) => b.id === id), `${id} is in the catalog`);
  }
  assert.deepEqual(Object.keys(KIND_DEFAULTS).sort(), Object.keys(PROC_KIND).sort());
});

test('the day-night edge is crisp on airless worlds and soft under thick air', () => {
  const s = (id) => surfaceOf(catalog.find((b) => b.id === id));
  assert.ok(s('moon').terminator <= 0.02 && s('mercury').terminator <= 0.02 && s('callisto').terminator <= 0.02);
  assert.ok(s('venus').terminator >= 0.12 && s('titan').terminator >= 0.2);
  assert.ok(s('earth').terminator > s('mars').terminator && s('mars').terminator > s('moon').terminator);
  assert.ok(s('uranus').limbDarken > s('jupiter').limbDarken && s('jupiter').limbDarken > 0);
  assert.equal(s('moon').lunar, 1);
});

test('only small bodies are lumpy, and less so when their shape is measured', () => {
  const by = (id) => catalog.find((b) => b.id === id);
  for (const b of catalog) {
    const s = surfaceOf(b);
    if (b.type === 'planet' || b.radiusKm >= ROUND_ABOVE_KM) assert.equal(s.lumpy, 0, b.id);
  }
  assert.equal(surfaceOf(by('mimas')).lumpy, 0);                       // the smallest round moon, pinned
  assert.ok(surfaceOf(by('hyperion')).lumpy > 0.08);
  assert.ok(hasMeasuredShape(by('phobos')) && !hasMeasuredShape(by('himalia')));
  assert.ok(defaultLumpy(by('phobos')) < defaultLumpy({ ...by('phobos'), id: 'no-such-shape', semiAxesKm: null }));
  assert.ok(surfaceOf(by('halley')).lumpy > surfaceOf(by('juno')).lumpy);
});

test('surfaceProvenance marks what is invented, in plain words, and nothing else', () => {
  const by = (id) => catalog.find((b) => b.id === id);
  // a mapped Moon: real
  assert.deepEqual(surfaceProvenance(by('moon'), { hasColorMap: true }), { illustrative: false, reasons: [] });
  // the same Moon in the light edition: generated surface
  const light = surfaceProvenance(by('moon'), {});
  assert.equal(light.illustrative, true);
  assert.match(light.reasons[0], /invented, not photographed/);
  // Eris: generated surface, round, so no shape note
  assert.equal(surfaceProvenance(by('eris')).reasons.length, 1);
  // Himalia: generated surface and a made-up shape
  const him = surfaceProvenance(by('himalia'));
  assert.equal(him.reasons.length, 2);
  assert.match(him.reasons[1], /made up/);
  // Phobos with a real map: the ellipsoid is measured, the lumps are not
  const pho = surfaceProvenance(by('phobos'), { hasColorMap: true });
  assert.equal(pho.illustrative, true);
  assert.match(pho.reasons[0], /measured/);
  // Earth with maps: only the cloud pattern is invented
  const earth = surfaceProvenance(by('earth'), { hasColorMap: true, hasClouds: true });
  assert.deepEqual(earth.reasons.length, 1);
  assert.match(earth.reasons[0], /[Cc]loud/);
  // a fictional map says so
  assert.match(surfaceProvenance(by('eris'), { hasColorMap: true, mapIllustrative: true }).reasons[0], /artist/);
  assert.equal(surfaceProvenance(by('sun')).illustrative, false);
  for (const b of catalog) for (const r of surfaceProvenance(b).reasons) assert.ok(/^[A-Z].*\.$/.test(r), `${b.id}: "${r}"`);
});

test('seeds and band profiles are stable: the same world always looks the same', () => {
  assert.deepEqual(seedOf('ceres'), seedOf('ceres'));
  assert.notDeepEqual(seedOf('ceres'), seedOf('vesta'));
  for (const v of seedOf('churyumov-gerasimenko')) assert.ok(v >= 8 && v <= 72 && Number.isInteger(v * 4));
  const jup = surfaceOf(catalog.find((b) => b.id === 'jupiter'));
  const a = bandProfile(jup, seedOf('jupiter')), b = bandProfile(jup, seedOf('jupiter'));
  assert.deepEqual(a.data, b.data);
  assert.equal(a.data.length, BAND_TEXELS * 4);
  // Jupiter's North Equatorial Belt (12 N) is darker than the Equatorial Zone beside it (4 N)
  const at = (lat) => a.data[4 * Math.floor(((lat + 90) / 180) * BAND_TEXELS) + 1];
  assert.ok(at(12) < at(4) - 20, `belt ${at(12)} vs zone ${at(4)}`);
  // a giant with no table gets seeded bands that depend on the seed
  const plain = { ...jup, bands: null };
  assert.notDeepEqual(bandProfile(plain, seedOf('x')).data, bandProfile(plain, seedOf('y')).data);
  // lineae: the same arcs every time, unit poles, and as many as the record asks for
  const eu = lineaeOf(1, seedOf('europa'));
  assert.deepEqual(eu, lineaeOf(1, seedOf('europa')));
  assert.equal(eu.count, LINEAE_MAX);
  assert.equal(lineaeOf(0, seedOf('europa')).count, 0);
  assert.equal(lineaeOf(0.5, seedOf('europa')).count, LINEAE_MAX / 2);
  for (let i = 0; i < LINEAE_MAX; i++) {
    assert.ok(Math.abs(Math.hypot(eu.poles[4 * i], eu.poles[4 * i + 1], eu.poles[4 * i + 2]) - 1) < 1e-5);
    assert.ok(eu.poles[4 * i + 3] > 0.002 && eu.poles[4 * i + 3] < 0.01);
  }
});

test('a generated surface has the brightness of the real world, within the stated limits', () => {
  const by = (id) => catalog.find((b) => b.id === id);
  const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const drawn = (id) => lum(albedoColor(by(id), surfaceOf(by(id))));
  // the Moon is fully lunar: its drawn reflectance is its geometric albedo
  assert.ok(Math.abs(drawn('moon') - 0.12) < 1e-6);
  // a matte ball needs 1.5 times its geometric albedo; a limb-darkened one a little more (Minnaert)
  assert.ok(Math.abs(drawn('titan') - 0.22 * (3 + surfaceOf(by('titan')).limbDarken) / 2) < 1e-6);
  // nothing is drawn whiter than fresh snow, and the darkest worlds are lifted to stay visible, keeping their order
  assert.ok(drawn('enceladus') <= 0.92 + 1e-9 && drawn('enceladus') > drawn('europa'));
  assert.ok(drawn('halley') > 0.04 && drawn('halley') < DARK_FLOOR);
  assert.ok(drawn('halley') < drawn('phobos') && drawn('phobos') < drawn('moon'));
  // the generated Earth's sea is dark; its brightness comes from the cloud
  assert.ok(Math.abs(drawn('earth') - OCEAN_REFLECTANCE) < 1e-6);
  // Neptune's deep-blue chart colour is not used: the drawn hue is the pale blue of its record, only a little bluer than Uranus
  const nep = albedoColor(by('neptune'), surfaceOf(by('neptune'))), ura = albedoColor(by('uranus'), surfaceOf(by('uranus')));
  assert.ok(nep[2] / nep[0] < 1.6 && nep[2] / nep[0] > ura[2] / ura[0]);
});
