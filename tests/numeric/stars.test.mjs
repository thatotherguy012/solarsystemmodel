// The bright-star catalogue of the scenic sky (brief task 1.8): it loads, its numbers are sane, and Sirius, Vega
// and Polaris sit where they should in the app's ecliptic frame.
//
// The expected directions are computed HERE, independently of the app: from each star's J2000 right ascension and
// declination as published by SIMBAD (ICRS, epoch 2000), with the textbook spherical-trigonometry formulae for
// ecliptic longitude and latitude. The app turns the catalogue's own positions with a rotation matrix instead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import {
  loadStars, findStar, starDirection, namedStars, raDecToEcliptic, eclipticToRaDec, bvToRgb, bvToTemperature, galacticToEcliptic,
} from '../../src/scene/scenic/stars.js';

const DEG = Math.PI / 180;
const OBLIQUITY = 23.4392911 * DEG;

/** Ecliptic longitude and latitude (degrees) from equatorial coordinates: Meeus, Astronomical Algorithms, eq. 13.1-13.2. */
function eclipticLonLat(raDeg, decDeg) {
  const a = raDeg * DEG, d = decDeg * DEG;
  const lon = Math.atan2(Math.sin(a) * Math.cos(OBLIQUITY) + Math.tan(d) * Math.sin(OBLIQUITY), Math.cos(a));
  const lat = Math.asin(Math.sin(d) * Math.cos(OBLIQUITY) - Math.cos(d) * Math.sin(OBLIQUITY) * Math.sin(a));
  return { lon: ((lon / DEG) + 360) % 360, lat: lat / DEG };
}
const unitFromLonLat = (lonDeg, latDeg) => [Math.cos(latDeg * DEG) * Math.cos(lonDeg * DEG), Math.cos(latDeg * DEG) * Math.sin(lonDeg * DEG), Math.sin(latDeg * DEG)];
const angleDeg = (u, v) => Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2]))) / DEG;
const lonLatOf = (v) => ({ lon: ((Math.atan2(v[1], v[0]) / DEG) + 360) % 360, lat: Math.asin(v[2]) / DEG });

/** SIMBAD, ICRS J2000: [right ascension, declination] in degrees, and the well-known ecliptic position to check against. */
const REFERENCE = {
  Sirius: { ra: 101.28716, dec: -16.71612, hr: 2491, lon: 104.08, lat: -39.61 },
  Vega: { ra: 279.23473, dec: 38.78369, hr: 7001, lon: 285.32, lat: 61.73 },
  Polaris: { ra: 37.95456, dec: 89.26411, hr: 424, lon: 88.57, lat: 66.10 },
};

test('the catalogue loads and its numbers are sane', () => {
  const s = loadStars();
  assert.equal(s.count, 9096, 'the Bright Star Catalogue has 9110 entries, 14 of them without a position');
  assert.equal(s.hr.length, s.count);
  assert.match(s.source, /Bright Star Catalogue/);
  assert.match(s.fetchedAt, /^\d{4}-\d{2}-\d{2}$/);
  let min = Infinity, max = -Infinity, nakedEye = 0;
  for (let k = 0; k < s.count; k++) {
    assert.ok(s.raDeg[k] >= 0 && s.raDeg[k] < 360, `RA of HR ${s.hr[k]}`);
    assert.ok(s.decDeg[k] >= -90 && s.decDeg[k] <= 90, `Dec of HR ${s.hr[k]}`);
    assert.ok(s.bv[k] > -0.5 && s.bv[k] < 6, `B-V of HR ${s.hr[k]}`);
    if (k > 0) assert.ok(s.hr[k] > s.hr[k - 1], 'HR numbers ascend');
    min = Math.min(min, s.mag[k]); max = Math.max(max, s.mag[k]);
    if (s.mag[k] <= 6.5) nakedEye++;
  }
  assert.ok(Math.abs(min - -1.46) < 0.005, `brightest magnitude ${min}`);
  assert.ok(max > 7.5 && max < 8.1, `faintest magnitude ${max}`);
  // about 8400 stars are visible to the naked eye over the whole sky
  assert.ok(nakedEye > 8000 && nakedEye < 8800, `${nakedEye} stars to magnitude 6.5`);
  assert.equal(s.hr[s.count - 1], 9110);
});

test('the file stays small enough to inline in the light edition', () => {
  const bytes = statSync(new URL('../../src/data/stars.json', import.meta.url)).size;
  assert.ok(bytes < 200 * 1024, `stars.json is ${(bytes / 1024).toFixed(1)} KB`);
  const raw = JSON.parse(readFileSync(new URL('../../src/data/stars.json', import.meta.url), 'utf8'));
  for (const key of ['source', 'licence', 'fetchedAt', 'count', 'names', 'data']) assert.ok(key in raw, `stars.json has "${key}"`);
});

test('Sirius is the brightest star', () => {
  const s = loadStars();
  let best = 0;
  for (let k = 1; k < s.count; k++) if (s.mag[k] < s.mag[best]) best = k;
  assert.equal(s.hr[best], 2491);
  assert.equal(s.names.get(s.hr[best]), 'Sirius');
  assert.equal(namedStars()[0].name, 'Sirius');
});

test('the famous stars are found by name and by HR number', () => {
  const wanted = ['Sirius', 'Canopus', 'Arcturus', 'Vega', 'Capella', 'Rigel', 'Procyon', 'Betelgeuse', 'Achernar', 'Altair', 'Aldebaran',
    'Antares', 'Spica', 'Pollux', 'Fomalhaut', 'Deneb', 'Regulus', 'Polaris',
    'Acrux', 'Mimosa', 'Gacrux', 'Imai', 'Ginan', // the Southern Cross
    'Dubhe', 'Merak', 'Phecda', 'Megrez', 'Alioth', 'Mizar', 'Alkaid']; // the Big Dipper
  for (const name of wanted) {
    const f = findStar(name);
    assert.ok(f, `${name} is in the name table`);
    assert.equal(findStar(name.toUpperCase()).hr, f.hr, 'names are not case-sensitive');
    assert.equal(findStar(f.hr).name, name);
    assert.equal(findStar(`HR ${f.hr}`).hr, f.hr);
  }
  assert.equal(findStar('No Such Star'), null);
  assert.equal(starDirection('No Such Star'), null);
  assert.equal(findStar(92), null, 'HR 92 is a nova with no position');
});

for (const [name, ref] of Object.entries(REFERENCE)) {
  test(`${name} is in the right place in the ecliptic frame`, () => {
    const f = findStar(name);
    assert.equal(f.hr, ref.hr);
    // the catalogue's own position agrees with SIMBAD's
    assert.ok(angleDeg(unitFromLonLat(f.raDeg, f.decDeg), unitFromLonLat(ref.ra, ref.dec)) < 0.01, `${name}: catalogue position`);
    // the direction the app draws it in, against the independent formula
    const dir = starDirection(name);
    assert.ok(Math.abs(Math.hypot(...dir) - 1) < 1e-12, 'a unit vector');
    const expected = eclipticLonLat(ref.ra, ref.dec);
    const off = angleDeg(dir, unitFromLonLat(expected.lon, expected.lat));
    assert.ok(off < 0.05, `${name}: ${off.toFixed(4)} deg from the expected direction`);
    // and against the ecliptic coordinates found in any reference
    const got = lonLatOf(dir);
    assert.ok(angleDeg(dir, unitFromLonLat(ref.lon, ref.lat)) < 0.05, `${name}: ecliptic ${got.lon.toFixed(3)}, ${got.lat.toFixed(3)}`);
  });
}

test('well-known facts about the three stars', () => {
  // Polaris is within a degree of the north celestial pole
  const pole = raDecToEcliptic(0, 90);
  const polaris = angleDeg(starDirection('Polaris'), pole);
  assert.ok(polaris < 1 && polaris > 0.5, `Polaris is ${polaris.toFixed(3)} deg from the pole`);
  // the pole itself is tilted from ecliptic north by the obliquity, toward ecliptic longitude 90
  assert.ok(Math.abs(angleDeg(pole, [0, 0, 1]) - 23.4392911) < 1e-9);
  assert.ok(pole[1] > 0 && Math.abs(pole[0]) < 1e-12);
  // Vega's ecliptic latitude is about +61.7 degrees
  assert.ok(Math.abs(lonLatOf(starDirection('Vega')).lat - 61.7) < 0.1);
  // Sirius is south of the ecliptic, about 39.6 degrees
  assert.ok(Math.abs(lonLatOf(starDirection('Sirius')).lat - -39.6) < 0.1);
  // the equinox is the scene's +x axis
  assert.ok(angleDeg(raDecToEcliptic(0, 0), [1, 0, 0]) < 1e-9);
});

test('constellation shapes: angles between stars match the sky', () => {
  const sep = (a, b) => angleDeg(starDirection(a), starDirection(b));
  // the pointers of the Big Dipper are 5.4 degrees apart and point at Polaris, 28.7 degrees beyond Dubhe
  assert.ok(Math.abs(sep('Merak', 'Dubhe') - 5.37) < 0.05, `Merak-Dubhe ${sep('Merak', 'Dubhe').toFixed(3)}`);
  assert.ok(Math.abs(sep('Dubhe', 'Polaris') - 28.7) < 0.2, `Dubhe-Polaris ${sep('Dubhe', 'Polaris').toFixed(3)}`);
  assert.ok(sep('Merak', 'Polaris') > sep('Dubhe', 'Polaris'), 'Dubhe is the pointer nearer the pole');
  assert.ok(Math.abs(sep('Merak', 'Dubhe') + sep('Dubhe', 'Polaris') - sep('Merak', 'Polaris')) < 0.5, 'nearly in a line');
  // the long axis of the Southern Cross, Gacrux to Acrux, is 6.0 degrees
  assert.ok(Math.abs(sep('Gacrux', 'Acrux') - 6.0) < 0.1, `Gacrux-Acrux ${sep('Gacrux', 'Acrux').toFixed(3)}`);
  // Orion: Betelgeuse to Rigel is 18.6 degrees; the belt is 2.7 degrees long
  assert.ok(Math.abs(sep('Betelgeuse', 'Rigel') - 18.6) < 0.2, `Betelgeuse-Rigel ${sep('Betelgeuse', 'Rigel').toFixed(3)}`);
  assert.ok(Math.abs(sep('Mintaka', 'Alnitak') - 2.74) < 0.1, `Mintaka-Alnitak ${sep('Mintaka', 'Alnitak').toFixed(3)}`);
});

test('round trip between the ecliptic frame and right ascension / declination', () => {
  for (const [ra, dec] of [[0, 0], [101.287, -16.716], [279.235, 38.784], [266.4, -29], [12.3, 77.7], [333, -88]]) {
    const back = eclipticToRaDec(raDecToEcliptic(ra, dec));
    assert.ok(Math.abs(back.raDeg - ra) < 1e-9 && Math.abs(back.decDeg - dec) < 1e-9, `${ra}, ${dec}`);
  }
  // the galactic centre is in Sagittarius, the north galactic pole in Coma Berenices
  const centre = eclipticToRaDec(galacticToEcliptic(0, 0));
  assert.ok(Math.abs(centre.raDeg - 266.405) < 0.01 && Math.abs(centre.decDeg - -28.936) < 0.01);
  const ngp = eclipticToRaDec(galacticToEcliptic(0, 90));
  assert.ok(Math.abs(ngp.raDeg - 192.859) < 0.01 && Math.abs(ngp.decDeg - 27.128) < 0.01);
});

test('colours: orange giants, blue-white hot stars, a white Sun', () => {
  const sun = bvToRgb(0.653);
  assert.ok(sun.every((c) => c > 0.985), `a star like the Sun is white: ${sun.map((c) => c.toFixed(3))}`);
  assert.ok(Math.abs(bvToTemperature(0.653) - 5772) < 60, `the Sun's temperature: ${bvToTemperature(0.653).toFixed(0)} K`);
  for (const name of ['Betelgeuse', 'Antares']) {
    const [r, g, b] = bvToRgb(findStar(name).bv);
    assert.ok(r === 1 && g > 0.5 && g < 0.75 && b < 0.4, `${name} is orange: ${[r, g, b].map((c) => c.toFixed(2))}`);
  }
  for (const name of ['Rigel', 'Spica']) {
    const [r, g, b] = bvToRgb(findStar(name).bv);
    assert.ok(b === 1 && r < g && g < b && r > 0.3, `${name} is blue-white: ${[r, g, b].map((c) => c.toFixed(2))}`);
  }
  // every colour is a valid, normalised triple, and white when the saturation is zero
  for (let bv = -0.4; bv <= 6; bv += 0.05) {
    const c = bvToRgb(bv);
    assert.ok(c.every((x) => x >= 0 && x <= 1) && Math.max(...c) === 1, `B-V ${bv.toFixed(2)}`);
    assert.deepEqual(bvToRgb(bv, 0), [1, 1, 1]);
  }
});
