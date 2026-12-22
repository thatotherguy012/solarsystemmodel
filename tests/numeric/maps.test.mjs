// The map pipeline's pure parts (scripts/maps/lib): the one map convention, the orientation check, gap filling,
// height quantising, ring-edge fitting, key naming and the manifest shape. No downloads, no real maps: everything
// runs on small synthetic images, so `npm test` works on a fresh clone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS, BODY_IDS, mapKey, parseMapKey, wrapLon, lonLatToPixel, pixelToLonLat, rollForLonLeft, rollColumns, mirrorColumns, flipRows,
  toConvention, honestLevels, layerRecord, validateManifest } from '../../scripts/maps/lib/convention.mjs';
import { HYPOTHESES, capStats, measure, checkLandmarks, rimStrength, destination } from '../../scripts/maps/lib/landmarks.mjs';
import { findGaps, fillGaps } from '../../scripts/maps/lib/fill.mjs';
import { rollGrid, resampleGrid, gridRange, gridToBytes, tidyRange } from '../../scripts/maps/lib/height.mjs';
import { geoExtent } from '../../scripts/maps/lib/tiff.mjs';
import { RECIPES, RING_FEATURES, steepestEdge, levelReached, fitLine } from '../../scripts/maps/recipes.mjs';
import { LANDMARKS } from '../../scripts/maps/landmark-table.mjs';
import { SOURCES, LICENCES, sourceById } from '../../scripts/maps/sources.mjs';

// ------------------------------------------------------------------------------------------------ helpers
const W = 720, H = 360;
/** A map in the convention from a function of (east longitude -180..180, latitude) -> [r, g, b]. */
function paint(fn, w = W, h = H) {
  const data = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const { lon, lat } = pixelToLonLat(x, y, w, h);
    const c = fn(lon, lat);
    data.set(c, (y * w + x) * 3);
  }
  return { data, w, h, ch: 3 };
}
const angDist = (lon1, lat1, lon2, lat2) => {
  const r = Math.PI / 180;
  return Math.acos(Math.min(1, Math.sin(lat1 * r) * Math.sin(lat2 * r) + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.cos((lon1 - lon2) * r))) / r;
};
/** A test world: grey ground, a bright disc at "Olympus" (226.2 E, 18.65 N) and a dark disc at "Syrtis" (70 E, 9.9 N). */
const world = (lon, lat) => {
  if (angDist(lon, lat, 226.2, 18.65) < 6) return [240, 240, 240];
  if (angDist(lon, lat, 70, 9.88) < 6) return [20, 20, 20];
  return [120, 120, 120];
};
const WORLD_LANDMARKS = [
  { name: 'bright Olympus', lon: 226.2, lat: 18.65, r: 4, outer: 3, gap: 2, expect: 'brighter', min: 60 },
  { name: 'dark Syrtis', lon: 70, lat: 9.88, r: 4, outer: 3, gap: 2, expect: 'darker', min: 50 },
];
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

// ------------------------------------------------------------------------------------------------ the convention
test('pixel <-> longitude and latitude: 0 at the centre, east to the right, north up', () => {
  assert.deepEqual(lonLatToPixel(0, 0, 4096, 2048), { x: 2048, y: 1024 });
  assert.equal(lonLatToPixel(-180, 90, 4096, 2048).x, 0);
  assert.equal(lonLatToPixel(-180, 90, 4096, 2048).y, 0);
  assert.equal(lonLatToPixel(90, 0, 4096, 2048).x, 3072, '90 E is three quarters of the way across');
  assert.equal(lonLatToPixel(270, 0, 4096, 2048).x, 1024, '270 E = 90 W is one quarter of the way across');
  assert.ok(lonLatToPixel(0, 45, 4096, 2048).y < 1024, 'north is up');
  // Olympus Mons (226.2 E) is left of centre, Syrtis Major (70 E) right of centre
  assert.ok(lonLatToPixel(226.2, 18.65, 8192, 4096).x < 4096);
  assert.ok(lonLatToPixel(70, 8, 8192, 4096).x > 4096);
  const p = pixelToLonLat(100, 50, 720, 360), q = lonLatToPixel(p.lon, p.lat, 720, 360);
  assert.ok(Math.abs(q.x - 100.5) < 1e-9 && Math.abs(q.y - 50.5) < 1e-9, 'round trip lands on the pixel centre');
  assert.equal(wrapLon(180), -180); assert.equal(wrapLon(-181), 179); assert.equal(wrapLon(540), -180); assert.equal(wrapLon(226.2).toFixed(1), '-133.8');
});

test('longitude shift: a 0..360 source is rolled by half its width, a centred one is left alone', () => {
  assert.equal(rollForLonLeft(0, 8192), 4096);
  assert.equal(rollForLonLeft(360, 8192), 4096);
  assert.equal(rollForLonLeft(-180, 8192), 0);
  assert.equal(rollForLonLeft(180, 8192), 0);
  assert.equal(rollForLonLeft(-90, 8192), 2048, 'left edge at 90 W: a quarter turn');
  const row = Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual([...rollColumns(row, 8, 1, 1, 4)], [4, 5, 6, 7, 0, 1, 2, 3]);
  assert.deepEqual([...rollColumns(row, 8, 1, 1, 1)], [7, 0, 1, 2, 3, 4, 5, 6], 'positive shift moves pixels to the right');
  assert.deepEqual([...rollColumns(row, 8, 1, 1, -1)], [1, 2, 3, 4, 5, 6, 7, 0]);
  assert.equal(rollColumns(row, 8, 1, 1, 8), row, 'a whole turn is no change');
  const rgb = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]); // two rows of two RGB pixels
  assert.deepEqual([...rollColumns(rgb, 2, 2, 3, 1)], [4, 5, 6, 1, 2, 3, 10, 11, 12, 7, 8, 9]);
});

test('mirror and flip helpers', () => {
  const rgb = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.deepEqual([...mirrorColumns(rgb, 2, 2, 3)], [4, 5, 6, 1, 2, 3, 10, 11, 12, 7, 8, 9]);
  assert.deepEqual([...flipRows(rgb, 2, 2, 3)], [7, 8, 9, 10, 11, 12, 1, 2, 3, 4, 5, 6]);
  assert.ok(same(mirrorColumns(mirrorColumns(rgb, 2, 2, 3), 2, 2, 3), rgb), 'mirroring twice is no change');
});

test('every source layout arrives at the same map', () => {
  const truth = paint(world);
  // (a) already centred on 0
  assert.ok(same(toConvention(truth.data, W, H, 3, { lonLeft: -180 }), truth.data));
  // (b) east-positive 0..360 from the left edge (USGS outer-planet mosaics, Cassini maps, MOLA)
  const east360 = rollColumns(truth.data, W, H, 3, W / 2);
  assert.ok(same(toConvention(east360, W, H, 3, { lonLeft: 0 }), truth.data));
  // (c) a true WEST-positive picture: column c holds west longitude c * 360 / w (a mirror image of the surface)
  const west = paint((lonFromCentre, lat) => world(-(lonFromCentre + 180), lat)); // its column x holds west longitude (x + 0.5) / W * 360
  assert.ok(same(toConvention(west.data, W, H, 3, { lonLeft: 0, westPositive: true }), truth.data));
  // (d) west-positive and centred on 0 W
  const westCentred = paint((lonFromCentre, lat) => world(-lonFromCentre, lat));
  assert.ok(same(toConvention(westCentred.data, W, H, 3, { lonLeft: -180, westPositive: true }), truth.data));
  // (e) south-up
  assert.ok(same(toConvention(flipRows(truth.data, W, H, 3), W, H, 3, { lonLeft: -180, southUp: true }), truth.data));
});

test('levels: only sizes the source can honestly fill', () => {
  assert.deepEqual(LEVELS.map((l) => [l.tag, l.w, l.h]), [['2k', 2048, 1024], ['4k', 4096, 2048], ['8k', 8192, 4096]]);
  const tags = (w, max) => honestLevels(w, max).map((l) => l.tag);
  assert.deepEqual(tags(2048), ['2k']);
  assert.deepEqual(tags(4096), ['2k', '4k']);
  assert.deepEqual(tags(7383), ['2k', '4k'], 'a 7383-pixel Ceres mosaic is not stretched to 8K');
  assert.deepEqual(tags(8192), ['2k', '4k', '8k']);
  assert.deepEqual(tags(23040), ['2k', '4k', '8k']);
  assert.deepEqual(tags(5760, '4k'), ['2k', '4k'], 'height maps stop at 4K');
  assert.deepEqual(tags(1000), ['2k'], 'never empty');
});

// ------------------------------------------------------------------------------------------------ keys and manifest
test('map keys', () => {
  assert.equal(mapKey('mars', 'color', '8k'), 'mars-color-8k');
  assert.equal(mapKey('sky', 'milkyway', '2k'), 'sky-milkyway-2k');
  assert.deepEqual(parseMapKey('earth-night-4k'), { body: 'earth', layer: 'night', tag: '4k' });
  assert.equal(parseMapKey('earth-night-16k'), null);
  assert.equal(parseMapKey('manifest'), null);
  assert.throws(() => mapKey('krypton', 'color', '2k'));
  assert.throws(() => mapKey('mars', 'colour', '2k'));
  assert.throws(() => mapKey('mars', 'color', '16k'));
  for (const r of RECIPES) assert.ok(BODY_IDS.includes(r.body), `${r.body} is an id the app knows`);
});

test('manifest shape', () => {
  const lv = (key, w, h = w / 2) => ({ key, w, h, bytes: 1000 + w });
  const good = { version: 1, maps: {
    mars: {
      color: layerRecord([lv('mars-color-8k', 8192), lv('mars-color-2k', 2048), lv('mars-color-4k', 4096)], { credit: 'NASA/JPL/USGS', illustrative: false, note: 'Viking' }),
      height: layerRecord([lv('mars-height-2k', 2048)], { credit: 'MOLA', illustrative: false, heightMinKm: -8.2, heightMaxKm: 21.3 }),
    },
    saturn: { rings: layerRecord([lv('saturn-rings-2k', 2048, 4)], { credit: 'SSS', illustrative: false, innerKm: 69555, outerKm: 141016 }) },
    venus: { color: layerRecord([lv('venus-color-2k', 2048)], { credit: 'SSS', illustrative: true, note: 'frozen clouds' }) },
  } };
  assert.deepEqual(validateManifest(good), []);
  assert.deepEqual(good.maps.mars.color.levels.map((l) => l.key), ['mars-color-2k', 'mars-color-4k', 'mars-color-8k'], 'levels are sorted smallest first');
  assert.equal(good.maps.mars.height.heightMaxKm, 21.3, 'extra fields are kept');
  assert.equal(good.maps.mars.color.note, 'Viking');
  assert.throws(() => layerRecord([lv('a', 2048)], { illustrative: false }), /credit/);
  assert.throws(() => layerRecord([lv('a', 2048)], { credit: 'x' }), /illustrative/);
  const bad = (maps) => validateManifest({ version: 1, maps });
  assert.match(bad({ mars: { color: { levels: [lv('mars-color-4k', 4096), lv('mars-color-2k', 2048)], credit: 'x', illustrative: false } } }).join(), /sorted/);
  assert.match(bad({ mars: { color: { levels: [lv('moon-color-2k', 2048)], credit: 'x', illustrative: false } } }).join(), /bad key/);
  assert.match(bad({ venus: { color: { levels: [lv('venus-color-2k', 2048)], credit: 'x', illustrative: true } } }).join(), /note/);
  assert.match(bad({ mars: { height: { levels: [lv('mars-height-2k', 2048)], credit: 'x', illustrative: false } } }).join(), /heightMinKm/);
  assert.match(bad({ saturn: { rings: { levels: [lv('saturn-rings-2k', 2048, 4)], credit: 'x', illustrative: false } } }).join(), /innerKm/);
  assert.match(bad({ mars: { color: { levels: [{ key: 'mars-color-2k', w: 2048, h: 1000, bytes: 5 }], credit: 'x', illustrative: false } } }).join(), /2:1/);
  assert.match(validateManifest({ version: 2, maps: {} }).join(), /version/);
});

// ------------------------------------------------------------------------------------------------ orientation check
test('cap statistics: area on the sphere, across the 180-degree meridian and over a pole', () => {
  const east = paint((lon) => (lon >= 0 ? [200, 200, 200] : [100, 100, 100]));
  assert.ok(Math.abs(capStats(east, 90, 0, 10).mean - 200) < 1e-9);
  assert.ok(Math.abs(capStats(east, 270, 0, 10).mean - 100) < 1e-9);
  assert.ok(Math.abs(capStats(east, 180, 0, 10).mean - 150) < 2, 'a cap on the 180 meridian is half east, half west');
  assert.ok(Math.abs(capStats(east, 0, 90, 20).mean - 150) < 2, 'a cap on the pole takes in every longitude');
  const north = paint((lon, lat) => (lat >= 0 ? [50, 60, 250] : [250, 60, 50]));
  assert.ok(capStats(north, 10, 40, 8, 0, 'blueness').mean > 0.5);
  assert.ok(capStats(north, 10, -40, 8, 0, 'redness').mean > 0.5);
  assert.equal(capStats(north, 10, 40, 8, 4).n > 0, true, 'a ring has pixels');
  assert.ok(capStats(east, 90, 0, 0.001).n <= 1, 'a vanishing cap');
});

test('a correct map passes; mirrored, turned, both and upside-down maps fail', () => {
  const good = paint(world);
  const res = checkLandmarks(good, WORLD_LANDMARKS);
  assert.ok(res.pass, res.reason);
  assert.equal(res.landmarks.length, 2);
  for (const h of ['mirrored', 'turned180', 'mirroredAndTurned', 'upsideDown']) assert.ok(res.rejected[h], `${h} is told apart`);
  const variants = {
    mirrored: mirrorColumns(good.data, W, H, 3),
    turned180: rollColumns(good.data, W, H, 3, W / 2),
    mirroredAndTurned: rollColumns(mirrorColumns(good.data, W, H, 3), W, H, 3, W / 2),
    upsideDown: flipRows(good.data, W, H, 3),
  };
  for (const [name, data] of Object.entries(variants)) {
    const r = checkLandmarks({ data, w: W, h: H, ch: 3 }, WORLD_LANDMARKS);
    assert.equal(r.pass, false, `a ${name} map must fail`);
    assert.match(r.reason, /not found where expected/);
  }
});

test('each hypothesis looks where a wrongly made map would have put the landmark', () => {
  const good = paint(world);
  const lm = WORLD_LANDMARKS[0];
  const mirrored = { data: mirrorColumns(good.data, W, H, 3), w: W, h: H, ch: 3 };
  const turned = { data: rollColumns(good.data, W, H, 3, W / 2), w: W, h: H, ch: 3 };
  const flipped = { data: flipRows(good.data, W, H, 3), w: W, h: H, ch: 3 };
  const correct = measure(good, lm, 'correct');
  assert.ok(correct > 100);
  assert.ok(Math.abs(measure(mirrored, lm, 'mirrored') - correct) < 1, 'the mirrored hypothesis finds the landmark on a mirrored map');
  assert.ok(Math.abs(measure(turned, lm, 'turned180') - correct) < 1);
  assert.ok(Math.abs(measure(flipped, lm, 'upsideDown') - correct) < 1);
  assert.ok(measure(mirrored, lm, 'correct') < 5, 'and it is absent from the correct place there');
  assert.deepEqual(HYPOTHESES.mirroredAndTurned(30, 10), [150, 10]);
  assert.deepEqual(HYPOTHESES.turned180(30, 10), [210, 10]);
  assert.deepEqual(HYPOTHESES.mirrored(30, 10), [-30, 10]);
});

test('a landmark that looks the same under a flip proves nothing: the check refuses to pass', () => {
  // two spots on the prime meridian at the equator and at 180: mirror-symmetric, and symmetric north-south
  const sym = paint((lon, lat) => (angDist(lon, lat, 0, 0) < 6 || angDist(lon, lat, 180, 0) < 6 ? [240, 240, 240] : [120, 120, 120]));
  const res = checkLandmarks(sym, [
    { name: 'spot at 0', lon: 0, lat: 0, r: 4, outer: 3, gap: 2, expect: 'brighter', min: 60 },
    { name: 'spot at 180', lon: 180, lat: 0, r: 4, outer: 3, gap: 2, expect: 'brighter', min: 60 },
  ]);
  assert.equal(res.pass, false);
  assert.match(res.reason, /cannot tell the correct map from/);
  assert.equal(res.rejected.mirrored, null);
  // one landmark is never enough by default
  assert.equal(checkLandmarks(paint(world), [WORLD_LANDMARKS[0]]).pass, false);
  // unless the table says only part of the test is meaningful (drifting worlds such as Neptune)
  assert.equal(checkLandmarks(paint(world), [WORLD_LANDMARKS[0]], ['correct', 'upsideDown'], { minLandmarks: 1 }).pass, true);
});

test('pair landmarks and the redness metric', () => {
  const m = paint((lon, lat) => (angDist(lon, lat, 104.72, -18.71) < 15 ? [220, 120, 60] : [150, 150, 150]));
  const lm = { name: 'red deposit', a: { lon: 104.72, lat: -18.71, r: 8 }, b: { lon: 284.72, lat: -18.71, r: 8 }, metric: 'redness', min: 0.2 };
  assert.ok(measure(m, lm) > 0.3);
  assert.ok(measure(m, lm, 'turned180') < -0.3, 'turned by 180 the two regions swap');
});

test('crater-rim landmarks', () => {
  // a crater of radius 8 degrees at (95 E, 40 S): one inner wall bright, the opposite one dark, as in a sunlit photograph
  const crater = (lon, lat) => {
    const d = angDist(lon, lat, 95.3, -40.5);
    if (d > 6 && d < 8) return wrapLon(lon - 95.3) > 0 ? [200, 200, 200] : [50, 50, 50]; // the inner walls, up to the rim at 8
    return [120, 120, 120];
  };
  const m = paint(crater);
  const lm = { name: 'rim', kind: 'rim', lon: 95.3, lat: -40.5, r: 8 };
  assert.ok(rimStrength(m, 95.3, -40.5, 8) > 30, 'the rim is found whichever wall is lit');
  assert.ok(Math.abs(rimStrength(m, 264.7, -40.5, 8)) < 3, 'nothing at the mirrored place');
  assert.ok(Math.abs(rimStrength(m, 95.3, 40.5, 8)) < 3, 'nothing at the upside-down place');
  assert.ok(checkLandmarks(m, [{ ...lm, min: 15 }, { name: 'rim again', kind: 'rim', lon: 95.3, lat: -40.5, r: 8, min: 15 }]).pass);
  const [lo, la] = destination(0, 0, 90, 90);
  assert.ok(Math.abs(lo - 90) < 1e-9 && Math.abs(la) < 1e-9, 'a quarter turn east along the equator');
  assert.ok(Math.abs(destination(10, 80, 20, 0)[1] - 80) < 1e-9, 'over the pole: 80 N plus 20 degrees north is 80 N on the far side');
});

test('the landmark table covers every recipe', () => {
  for (const r of RECIPES) {
    const name = `${r.body}.${r.layer}`;
    if (r.layer === 'rings') continue; // checked against the ring radii instead
    const spec = LANDMARKS[name];
    assert.ok(spec, `${name} has an orientation check or an explanation`);
    if (!spec.landmarks) { assert.ok(spec.explain?.length > 20, `${name}: explains why nothing can be tested`); continue; }
    if (spec.hypotheses) assert.ok(spec.explain?.length > 20, `${name}: a partial test says why`);
    else assert.ok(spec.landmarks.length >= 2, `${name}: at least two landmarks`);
    for (const lm of spec.landmarks) {
      assert.ok(lm.name && Number.isFinite(lm.min), `${name}: ${lm.name} has a threshold`);
      for (const p of lm.a ? [lm.a, lm.b] : [lm]) assert.ok(Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && p.r > 0, `${name}: ${lm.name} has a place`);
    }
  }
  for (const name of Object.keys(LANDMARKS)) assert.ok(RECIPES.some((r) => `${r.body}.${r.layer}` === name), `${name} is a real layer`);
  // the brief's own landmarks are in the table, at the Gazetteer's coordinates
  const find = (layer, re) => LANDMARKS[layer].landmarks.find((l) => re.test(l.name));
  assert.equal(find('mars.height', /Olympus Mons/).lon, 226.2);
  assert.equal(find('mars.color', /Syrtis Major/).lon, 70);
  assert.equal(find('moon.color', /Tycho/).lat, -43.3);
  assert.equal(find('moon.color', /Crisium/).lon, 59.1);
  assert.equal(find('io.color', /Loki/).lon, 51.21);
  assert.equal(find('mercury.color', /Caloris/).lon, 161.98);
  assert.equal(find('mimas.color', /Herschel/).lon, 248.24);
  assert.equal(find('tethys.color', /Odysseus/).lon, 231.11);
  assert.equal(find('ceres.color', /Occator/).lon, 239.6);
  assert.ok(find('pluto.color', /Sputnik/));
  assert.ok(find('iapetus.color', /Cassini Regio/));
});

test('every source has a licence, and every recipe names real sources', () => {
  const ids = new Set();
  for (const s of SOURCES) {
    assert.ok(!ids.has(s.id), `${s.id} is listed once`); ids.add(s.id);
    assert.ok(LICENCES[s.licence], `${s.id}: licence ${s.licence}`);
    for (const k of ['url', 'page', 'title', 'creator', 'credit']) assert.ok(s[k], `${s.id} has ${k}`);
    assert.match(s.url, /^https:\/\//);
    assert.ok(!/fictional/i.test(s.url), 'no fictional texture is a source');
  }
  for (const r of RECIPES) for (const id of r.sources) assert.ok(sourceById(id), `${r.body}.${r.layer}: source ${id}`);
  for (const s of SOURCES) assert.ok(RECIPES.some((r) => r.sources.includes(s.id)), `${s.id} is used by a recipe`);
});

// ------------------------------------------------------------------------------------------------ gap filling
test('gaps are found, filled smoothly, and small shadows are left alone', () => {
  // data everywhere north of 40 S; black south of it; plus one small black "shadow" far from the gap
  const img = paint((lon, lat) => {
    if (lat < -40) return [0, 0, 0];
    if (angDist(lon, lat, 30, 50) < 1.2) return [0, 0, 0];
    return [150, 130, 110];
  }, 1024, 512);
  const before = img.data.slice();
  const gaps = findGaps(img, { minAreaDeg2: 30 });
  const capShare = (1 - Math.sin((40 * Math.PI) / 180)) / 2; // share of a sphere south of 40 S
  assert.ok(Math.abs(gaps.fraction - capShare) < 0.02, `gap share ${gaps.fraction} is about ${capShare}`);
  const r = fillGaps(img, { minAreaDeg2: 30 });
  assert.ok(Math.abs(r.fraction - capShare) < 0.02);
  const at = (lon, lat) => { const p = lonLatToPixel(lon, lat, img.w, img.h); const k = (Math.floor(p.y) * img.w + Math.floor(p.x)) * 3; return [img.data[k], img.data[k + 1], img.data[k + 2]]; };
  for (const [lon, lat] of [[0, -60], [120, -85], [-170, -45]]) {
    const c = at(lon, lat);
    assert.ok(Math.abs(c[0] - 150) <= 3 && Math.abs(c[1] - 130) <= 3 && Math.abs(c[2] - 110) <= 3, `the gap at ${lon}, ${lat} takes the colour around it: ${c}`);
  }
  assert.deepEqual(at(30, 50), [0, 0, 0], 'a small shadow is not a gap');
  // far from the gap nothing changed
  const p = lonLatToPixel(-100, 30, img.w, img.h), k = (Math.floor(p.y) * img.w + Math.floor(p.x)) * 3;
  assert.equal(img.data[k], before[k]);
  // no gap, no change
  const full = paint(() => [90, 90, 90], 512, 256);
  assert.equal(fillGaps(full).fraction, 0);
});

test('deep inside a large gap the fill settles to the average colour, not the colour of its edge', () => {
  // bright north, a dark band along the gap's edge, black south: the fill must not paint the whole south dark
  const img = paint((lon, lat) => (lat < -30 ? [0, 0, 0] : lat < -15 ? [40, 40, 40] : [200, 200, 200]), 1024, 512);
  fillGaps(img, { minAreaDeg2: 30, settleDeg: 15 });
  const at = (lat) => { const p = lonLatToPixel(10, lat, img.w, img.h); return img.data[(Math.floor(p.y) * img.w + Math.floor(p.x)) * 3]; };
  assert.ok(at(-34) < 90, `just inside the gap it follows the dark edge (${at(-34)})`);
  assert.ok(at(-70) > 130, `deep inside it is the average of the whole map (${at(-70)})`);
});

// ------------------------------------------------------------------------------------------------ heights
test('height grids: roll, shrink without losing the mean, quantise', () => {
  const w = 8, h = 4;
  const grid = Float32Array.from({ length: w * h }, (_, i) => i % w);
  assert.deepEqual([...rollGrid(grid, w, h, 4).subarray(0, 8)], [4, 5, 6, 7, 0, 1, 2, 3]);
  const small = resampleGrid(grid, w, h, 4, 2);
  assert.deepEqual([...small], [0.5, 2.5, 4.5, 6.5, 0.5, 2.5, 4.5, 6.5]);
  const odd = resampleGrid(Float32Array.from({ length: 9 }, (_, i) => i), 9, 1, 4, 1);
  assert.ok(Math.abs(odd.reduce((a, b) => a + b, 0) / 4 - 4) < 1e-6, 'area averaging keeps the mean');
  const r = gridRange(Float32Array.from([-8.2, 0, 21.23]));
  assert.equal(r.min.toFixed(2), '-8.20'); assert.equal(r.max.toFixed(2), '21.23');
  const t = tidyRange(r.min, r.max, 0.1);
  assert.ok(t.minKm <= r.min && t.maxKm >= r.max && t.maxKm - r.max < 0.1 + 1e-9);
  const bytes = gridToBytes(Float32Array.from([-8, 6.6, 21, 30, -20]), -8, 21);
  assert.deepEqual([...bytes], [0, 128, 255, 255, 0], 'out-of-range values are clamped');
  // back to kilometres the way the app does it
  assert.ok(Math.abs(-8 + (bytes[1] / 255) * 29 - 6.6) < 29 / 255 / 2 + 1e-6);
});

// ------------------------------------------------------------------------------------------------ rings
test('ring edges: steepest edge, ramp top, straight-line scale', () => {
  // an opacity profile shaped like the real rings, 10 km per sample from 70,000 km
  const km = (x) => 70000 + x * 10, x = (k) => (k - 70000) / 10;
  const prof = new Float64Array(7200);
  for (let i = 0; i < prof.length; i++) {
    const r = km(i);
    let a = 5;
    if (r >= 74658 && r < 90600) a = 40;
    else if (r >= 90600 && r < 92000) a = 40 + ((r - 90600) / 1400) * 160;       // the C ring ramp
    else if (r >= 92000 && r < 117580) a = 200;
    else if (r >= 117580 && r < 120900) a = 60;
    else if (r >= 120900 && r < 122170) a = 60 + ((r - 120900) / 1270) * 130;     // the Cassini Division ramp
    else if (r >= 122170 && r < 136775) a = Math.abs(r - 133589) < 160 ? 10 : 190;
    prof[i] = a;
  }
  const bOuter = steepestEdge(prof, x(116000), x(119000), -1), aOuter = steepestEdge(prof, x(135500), x(138000), -1);
  const line = fitLine([[bOuter, 117580], [aOuter, 136775]]);
  const toKm = (v) => line.k * v + line.c;
  assert.ok(Math.abs(line.k - 10) < 0.02, `scale ${line.k} km per sample`);
  const encke = (steepestEdge(prof, x(132500), x(133600), -1) + steepestEdge(prof, x(133580), x(134700), 1)) / 2;
  assert.ok(Math.abs(toKm(encke) - 133589) < 30, `Encke Gap at ${toKm(encke)}`);
  const bInner = levelReached(prof, x(90000), x(93000), [x(85000), x(90000)], [x(93000), x(100000)], 0.9, 20);
  assert.ok(Math.abs(toKm(bInner) - 92000) < 200, `B ring inner edge at ${toKm(bInner)}`);
  const aInner = levelReached(prof, x(120000), x(123000), [x(118000), x(120500)], [x(123000), x(130000)], 0.9, 20);
  assert.ok(Math.abs(toKm(aInner) - 122170) < 200, `A ring inner edge at ${toKm(aInner)}`);
  const cInner = levelReached(prof, x(72000), x(78000), [x(70500), x(74000)], [x(76000), x(85000)], 0.25, 5);
  assert.ok(Math.abs(toKm(cInner) - 74658) < 30, `C ring inner edge at ${toKm(cInner)}`);
  assert.deepEqual(RING_FEATURES.map((f) => f.km), [74658, 92000, 117580, 122170, 133589, 136775], 'the radii of the brief');
  const l2 = fitLine([[0, 1], [1, 3], [2, 5]]);
  assert.ok(Math.abs(l2.k - 2) < 1e-12 && Math.abs(l2.c - 1) < 1e-12);
});

// ------------------------------------------------------------------------------------------------ GeoTIFF extent
test('GeoTIFF georeference: which longitude is at the left edge', () => {
  // a projected simple-cylindrical mosaic of a 1000 km sphere, 3600 x 1800, centred on 180 (0..360)
  const R = 1000000, mPerDeg = (Math.PI * R) / 180, scale = mPerDeg / 10;
  const projected = (lon0, xLeft) => ({ width: 3600, height: 1800, pixelScale: [scale, scale, 0], tiepoint: [0, 0, 0, xLeft, 90 * mPerDeg, 0],
    geoKeyDirectory: [1, 1, 0, 4, 1024, 0, 1, 1, 2057, 34736, 1, 0, 3088, 34736, 1, 1, 3078, 34736, 1, 2], geoDoubleParams: [R, lon0, 0] });
  const a = geoExtent(projected(180, -180 * mPerDeg));
  assert.ok(Math.abs(a.lonLeft - 0) < 1e-6 && Math.abs(a.lonRight - 360) < 1e-6 && Math.abs(a.latTop - 90) < 1e-6 && Math.abs(a.latBottom + 90) < 1e-6);
  assert.equal(rollForLonLeft(a.lonLeft, 8192), 4096);
  const b = geoExtent(projected(0, -180 * mPerDeg));
  assert.ok(Math.abs(b.lonLeft + 180) < 1e-6 && Math.abs(b.centerLon) < 1e-6);
  assert.equal(rollForLonLeft(b.lonLeft, 8192), 0);
  // a geographic one (degrees)
  const g = geoExtent({ width: 3600, height: 1800, pixelScale: [0.1, 0.1, 0], tiepoint: [0, 0, 0, -180, 90, 0], geoKeyDirectory: [1, 1, 0, 1, 1024, 0, 1, 2] });
  assert.ok(Math.abs(g.lonLeft + 180) < 1e-9 && g.modelType === 'geographic');
  assert.equal(geoExtent({ width: 10, height: 5 }), null, 'no georeference, no guess');
});
