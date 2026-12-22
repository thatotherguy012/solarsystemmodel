// Exposure of the scenic look (brief task 1.7): the rule, its adaptation, and the eclipse geometry of the glare.
//   node --test tests/numeric/exposure.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SUN_RADIUS_AU, SUN_DISC_RADIANCE, EXPOSURE_MAX, SUN_SUBJECT_LEVEL, ADAPT_TAU, GLARE_VEIL, VEIL_MAX, SHADE_BOOST,
  visibleFraction, coverOf, sunVisibleFraction, meterView, targetExposure, adaptStep, createExposure,
} from '../../src/scene/scenic/exposure.js';

const W = 1400, H = 900, PX_PER_RAD = 965; // a 50 degree view, as in the app
const close = (a, b, rel, msg) => assert.ok(Math.abs(a - b) <= rel * Math.abs(b), `${msg ?? ''} ${a} vs ${b}`);

/** A metering of empty space d AU from the Sun; the Sun out of the frame unless `sun` says otherwise. */
const metering = (d, mode = 'auto', sun = {}, discs = []) => ({
  mode, dRef: d, viewArea: W * H, discs,
  sun: { d, px: (SUN_RADIUS_AU / d) * PX_PER_RAD, visible: 1, inView: 0, onScreen: 0, by: null, ...sun },
});

/** A frame context as renderer.js builds it, following a point `d` AU from the Sun; identity camera = looking along -z. */
const frame = (d, sunlight = 'auto', camPos = [0, 0, 1e-3]) => ({
  F: [d, 0, 0], camPos: { x: camPos[0], y: camPos[1], z: camPos[2] }, pxPerRad: PX_PER_RAD, width: W, height: H, sunlight,
  camera: { matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] } },
});
const world = (id, rel, radiusAu, camPos = [0, 0, 1e-3], extra = {}) => ({
  body: { id }, surface: { albedo: 0.3 }, radiiAu: [radiusAu, radiusAu, radiusAu], frame: null,
  e: { rel, visible: true, camDist: Math.hypot(rel[0] - camPos[0], rel[1] - camPos[1], rel[2] - camPos[2]) }, ...extra,
});

test('constants agree with lighting.js', async () => {
  const L = await import('../../src/scene/scenic/lighting.js');
  assert.equal(SUN_RADIUS_AU, L.SUN_RADIUS_AU);
  assert.equal(SUN_DISC_RADIANCE, L.SUN_DISC_RADIANCE);
});

test('auto exposure rises as the square of the distance from the Sun', () => {
  close(targetExposure(metering(1)).exposure, 1, 1e-12, 'Earth');
  close(targetExposure(metering(0.387)).exposure, 0.387 ** 2, 1e-12, 'Mercury');
  close(targetExposure(metering(5.2)).exposure, 27.04, 1e-12, 'Jupiter');
  close(targetExposure(metering(30)).exposure, 900, 1e-12, 'Neptune');
  // so a white surface comes out equally bright everywhere: exposure x sunlight = 1
  for (const d of [0.3, 1, 1.52, 9.5, 19.2, 30, 39.5, 68]) close(targetExposure(metering(d)).exposure / (d * d), 1, 1e-12, `d = ${d}`);
  // the stated clamp: sunlight is followed out to 100 AU, and from there on things really do get dimmer
  close(targetExposure(metering(100)).exposure, EXPOSURE_MAX, 1e-12, '100 AU');
  assert.equal(targetExposure(metering(500)).exposure, EXPOSURE_MAX);
});

test('true sunlight is one fixed exposure: Saturn about 90 times dimmer than Earth, Neptune about 900', () => {
  for (const d of [0.3, 1, 5.2, 9.5, 30, 100, 500]) assert.equal(targetExposure(metering(d, 'true')).exposure, 1, `d = ${d}`);
  const shown = (d) => targetExposure(metering(d, 'true')).exposure / (d * d); // brightness of a white surface on screen
  close(shown(1) / shown(9.54), 91, 0.01, 'Saturn');
  close(shown(1) / shown(30.07), 904, 0.01, 'Neptune');
});

test('a sunlit world looked at from afar is exposed for itself, the brightest one in view winning', () => {
  const big = W * H * 0.05;
  // riding at 1 AU, a long lens on Jupiter filling part of the view: exposed for Jupiter's sunlight
  close(targetExposure(metering(1, 'auto', {}, [{ id: 'jupiter', irr: 1 / 27, area: big, albedo: 0.5 }])).exposure, 27, 1e-9);
  // with a nearer, more brightly lit world also in view, that one sets the exposure
  const both = targetExposure(metering(1, 'auto', {}, [{ id: 'jupiter', irr: 1 / 27, area: big, albedo: 0.5 }, { id: 'earth', irr: 1, area: big, albedo: 0.4 }])).exposure;
  assert.ok(both > 1 && both < 1.2, `nearly Earth's: ${both}`);
  // a world of a few pixels does not move the exposure, and its influence grows smoothly
  assert.equal(targetExposure(metering(1, 'auto', {}, [{ id: 'jupiter', irr: 1 / 27, area: 20, albedo: 0.5 }])).exposure, 1);
  let last = 1;
  for (const area of [40, 80, 160, 320, 640]) {
    const e = targetExposure(metering(1, 'auto', {}, [{ id: 'jupiter', irr: 1 / 27, area, albedo: 0.5 }])).exposure;
    assert.ok(e >= last && e <= 27 + 1e-9, `monotonic: ${e} after ${last}`);
    last = e;
  }
  // 'true' ignores all that
  assert.equal(targetExposure(metering(1, 'true', {}, [{ id: 'jupiter', irr: 1 / 27, area: big, albedo: 0.5 }])).exposure, 1);
});

test('the Sun filling the view brings the exposure down to show its disc', () => {
  const near = (d, mode, sun = {}) => targetExposure(metering(d, mode, { inView: 1, onScreen: 1, ...sun }));
  // from Earth and from Mercury the disc is small: no change, it is simply the blazing Sun
  close(near(1, 'auto').exposure, 1, 1e-5);
  close(near(1, 'true').exposure, 1, 1e-5);
  close(near(0.387, 'auto').exposure, 0.387 ** 2, 1e-4);
  // from six solar radii it is the subject: its mean radiance is put at SUN_SUBJECT_LEVEL
  for (const mode of ['auto', 'true']) {
    const t = near(6 * SUN_RADIUS_AU, mode);
    assert.equal(t.sunWeight, 1);
    close(t.exposure * SUN_DISC_RADIANCE, SUN_SUBJECT_LEVEL, 1e-6, mode);
    assert.ok(t.exposure < t.base / 10);
  }
  // steadily, on the way in
  let last = Infinity;
  for (let d = 0.4; d > 0.02; d *= 0.9) { const e = near(d, 'true').exposure; assert.ok(e <= last + 1e-15, `d = ${d}`); last = e; }
  // a Sun hidden behind a world, or outside the frame, changes nothing however large
  assert.equal(near(0.03, 'true', { visible: 0 }).exposure, 1);
  assert.equal(near(0.03, 'true', { inView: 0, onScreen: 0 }).exposure, 1);
});

test('in a world\'s shadow with nothing sunlit in view the exposure opens up', () => {
  // behind Saturn, the Sun wholly hidden, only the dark side in view: the whole boost
  close(targetExposure(metering(9.5, 'auto', { visible: 0 })).exposure, 9.5 ** 2 * SHADE_BOOST, 1e-12);
  // none in the open, and it comes in smoothly as the Sun is covered
  assert.equal(targetExposure(metering(9.5, 'auto', { visible: 1 })).exposure, 9.5 ** 2);
  let last = 9.5 ** 2;
  for (const v of [0.8, 0.6, 0.4, 0.2, 0]) { const e = targetExposure(metering(9.5, 'auto', { visible: v })).exposure; assert.ok(e > last, `visible ${v}`); last = e; }
  // none when sunlit ground still fills a good part of the view (a moon in the sky of a camera in its planet's shadow)
  const lit = [{ id: 'titan', irr: 1 / 90.25, area: W * H * 0.2, albedo: 0.3 }];
  close(targetExposure(metering(9.5, 'auto', { visible: 0 }, lit)).exposure, 9.5 ** 2, 1e-9);
  // and never in true sunlight, which is one fixed exposure
  assert.equal(targetExposure(metering(9.5, 'true', { visible: 0 })).exposure, 1);
});

test('a long lens near the Sun: the exposure is held down so the glare does not flood the frame', () => {
  const half = Math.tan((0.2 * Math.PI) / 180); // a 0.4 degree view
  const lens = (d, mode, sun = {}) => targetExposure({ ...metering(d, mode, { inView: 1, onScreen: 1, px: 20, ...sun }), viewHalf: half });
  for (const [d, mode] of [[30, 'auto'], [1, 'auto'], [1, 'true'], [5, 'true']]) {
    const t = lens(d, mode);
    // the veil half a view-height from the Sun is at the limit, and the exposure is below what the place calls for
    close((t.glare * GLARE_VEIL) / Math.atan(half) ** 2, VEIL_MAX, 0.02, `${d} AU ${mode}`);
    assert.ok(t.exposure < t.base);
  }
  // a Sun too faint to flood the frame is all but left alone: from Neptune in true sunlight
  close(lens(30, 'true').exposure, 1, 0.1);
  close(lens(100, 'true').exposure, 1, 1e-3);
  // not when the Sun is out of the frame or behind a world
  assert.equal(lens(30, 'auto', { onScreen: 0, inView: 0 }).exposure, 900);
  close(lens(30, 'auto', { visible: 0 }).exposure, 900 * SHADE_BOOST, 1e-12, 'behind a world: no cap, and the shade boost');
  // and in the ordinary wide view it changes nothing worth the name anywhere a world is
  for (const d of [0.3, 1, 30]) {
    const t = targetExposure(metering(d, 'auto', { inView: 1, onScreen: 1 }));
    close(t.exposure, t.base, 1e-3, `${d} AU`);
  }
});

test('the glare gets half the distance compensation in auto, none of it in true', () => {
  const glare = (d, mode) => targetExposure(metering(d, mode)).glare;
  close(glare(1, 'auto'), 1, 1e-12);
  close(glare(1, 'true'), 1, 1e-12);
  close(glare(30, 'auto'), 1 / 30, 1e-12);
  close(glare(30, 'true'), 1 / 900, 1e-12);
  close(glare(0.4, 'auto'), 2.5, 1e-12);
  close(glare(0.4, 'true'), 6.25, 1e-12);
  for (let d = 0.3; d < 400; d *= 1.3) assert.ok(glare(d * 1.3, 'auto') < glare(d, 'auto'), `fades with distance at ${d}`);
});

test('stars: plain in a dark view, gone when sunlit surface or the Sun takes over', () => {
  assert.equal(targetExposure(metering(1)).glareDim, 0);
  assert.equal(targetExposure(metering(30, 'true')).glareDim, 0);
  const ground = (share, albedo = 0.12) => targetExposure(metering(1, 'auto', {}, [{ id: 'moon', irr: 1, area: W * H * share, albedo }])).glareDim;
  assert.equal(ground(0.01), 0);                      // a small sunlit world in a wide dark sky
  assert.ok(ground(0.05) < 0.1, `${ground(0.05)}`);
  assert.ok(ground(0.5) > 0.95, `${ground(0.5)}`);    // the daylit lunar surface under Apollo's black sky
  assert.equal(ground(0.6, 0.4), 1);
  let last = 0;
  for (let s = 0; s <= 1; s += 0.05) { const g = ground(s); assert.ok(g >= last); last = g; }
  // the unhidden Sun in the frame
  const sun = (d, mode, extra = {}) => targetExposure(metering(d, mode, { inView: 1, onScreen: 1, ...extra })).glareDim;
  assert.ok(sun(1, 'auto') >= 0.85);
  assert.ok(sun(30, 'auto') > 0.2 && sun(30, 'auto') < sun(1, 'auto'));
  assert.ok(sun(30, 'true') < 0.05);
  assert.equal(sun(1, 'auto', { visible: 0 }), 0);    // hidden behind a world: the stars come back
  assert.equal(sun(1, 'auto', { onScreen: 0 }), 0);
  // in 'true' far from the Sun a world is dark on screen, and hides no stars
  assert.ok(targetExposure(metering(30, 'true', {}, [{ id: 'neptune', irr: 1 / 900, area: W * H * 0.5, albedo: 0.44 }])).glareDim < 0.02);
});

test('adaptation takes about half a second, converges, and says so', () => {
  let t = 0;
  const exposure = createExposure({ now: () => t });
  const items = new Map();
  // the first frame jumps straight to its target
  let s = exposure.update(frame(1), { items });
  assert.equal(s.exposure, 1);
  assert.equal(s.settled, true);
  // the camera is now following something at 30 AU
  const fc = frame(30);
  const seen = [];
  let frames = 0;
  do {
    t += 1 / 60;
    s = exposure.update(fc, { items });
    seen.push(s.exposure);
    frames++;
    assert.ok(frames < 600, 'never settled');
  } while (!s.settled);
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i] > seen[i - 1], 'rises steadily');
  assert.equal(s.exposure, 900);
  assert.equal(s.exposure, s.target.exposure);
  // 95% of the way (in stops) after three time constants, done within a second and a half
  const at = (sec) => seen[Math.round(sec * 60) - 1];
  assert.ok(Math.log(at(3 * ADAPT_TAU)) / Math.log(900) > 0.94, `${at(3 * ADAPT_TAU)}`);
  assert.ok(Math.log(at(0.1)) / Math.log(900) < 0.6, 'not instant');
  assert.ok(frames / 60 < 1.5, `settled after ${frames / 60} s`);
  // settled means settled: the same view gives the same values again, whatever the clock does
  for (const dt of [1 / 60, 5, 0]) {
    t += dt;
    const again = exposure.update(fc, { items });
    assert.equal(again.exposure, 900);
    assert.equal(again.settled, true);
  }
  // after a long idle gap the next change is still eased in, not jumped
  t += 3600;
  s = exposure.update(frame(1), { items });
  assert.equal(s.settled, false);
  assert.ok(s.exposure > 200 && s.exposure < 900, `one frame's step, however long the gap: ${s.exposure}`);
  // reset(): jump
  exposure.reset();
  assert.equal(exposure.update(frame(5), { items }).exposure, 25);
});

test('adaptStep is a pure step in stops', () => {
  const target = { exposure: 100, glareExposure: 10, glareDim: 1 };
  const a = adaptStep({ exposure: 1, glareExposure: 1, glareDim: 0 }, target, ADAPT_TAU);
  close(Math.log(a.exposure) / Math.log(100), 1 - Math.exp(-1), 1e-12);
  close(a.glareDim, 1 - Math.exp(-1), 1e-12);
  assert.equal(a.settled, false);
  assert.deepEqual(adaptStep({ exposure: 1, glareExposure: 1, glareDim: 0 }, target, Infinity), { ...target, settled: true });
  assert.deepEqual(adaptStep({ exposure: 100.2, glareExposure: 10.01, glareDim: 0.999 }, target, 0), { ...target, settled: true });
});

test('visible fraction of the Sun: clear, covered, annular, half', () => {
  assert.equal(visibleFraction(1, 0.5, 2), 1);          // apart
  assert.equal(visibleFraction(1, 3, 4), 1);            // just touching
  assert.equal(visibleFraction(1, 0, 0), 1);            // nothing there
  assert.equal(visibleFraction(1, 2, 0), 0);            // a larger disc, central
  assert.equal(visibleFraction(1, 1.02, 0.01), 0);      // total eclipse
  assert.equal(visibleFraction(1, 2, 1), 0);            // larger disc, Sun just inside its limb
  close(visibleFraction(1, 0.5, 0), 0.75, 1e-12, 'annular');
  close(visibleFraction(1, 0.5, 0.4), 0.75, 1e-12, 'annular, off centre');
  close(visibleFraction(1, 1, 1), 1 - (2 * Math.PI / 3 - Math.sqrt(3) / 2) / Math.PI, 1e-12, 'equal discs, limb through centre');
  // a much larger occulter with its limb through the Sun's centre hides half (and a little less: its limb curves away)
  for (const ro of [1e2, 1e4, 1e6, 1e9]) close(visibleFraction(1, ro, ro), 0.5 + 1 / (3 * Math.PI * ro), 1e-7, `ro = ${ro}`);
  close(visibleFraction(4.65e-3, 0.3, 0.3), 0.5, 5e-3, 'the Sun on a planet\'s limb, in radians');
  // smooth and monotonic as the Sun sets behind a huge limb
  let last = 1;
  for (let h = 1; h >= -1.0001; h -= 0.05) {
    const f = visibleFraction(1, 1e5, 1e5 + h);
    assert.ok(f <= last + 1e-9 && f >= 0, `h = ${h}: ${f}`);
    last = f;
  }
  assert.equal(last, 0);
  // symmetric: what is hidden at +h is what shows at -h
  close(visibleFraction(1, 1e7, 1e7 + 0.3) + visibleFraction(1, 1e7, 1e7 - 0.3), 1, 1e-6);
});

test('centre of light of a partly covered disc', () => {
  assert.deepEqual(coverOf(1, 0.5, 2), { fraction: 1, shift: 0 });
  assert.deepEqual(coverOf(1, 2, 0), { fraction: 0, shift: 0 });
  assert.deepEqual(coverOf(1, 0.5, 0), { fraction: 0.75, shift: 0 });                 // a centred ring glares from its centre
  close(coverOf(1, 0.5, 0.4).shift, (0.25 * 0.4) / 0.75, 1e-12, 'ring, off centre');
  close(coverOf(1, 1e6, 1e6).shift, 4 / (3 * Math.PI), 1e-5, 'half disc: the centroid of a semicircle');
  // the last sliver sits at the limb, and the shift grows steadily on the way there
  let last = 0;
  for (let h = 0.99; h > -0.999; h -= 0.05) {
    const c = coverOf(1, 1e4, 1e4 + h);
    assert.ok(c.shift >= last - 1e-9 && c.shift <= 1, `h = ${h}: ${c.shift}`);
    last = c.shift;
  }
  assert.ok(last > 0.97, `${last}`);
  // continuous where a small occulter slips wholly inside the disc
  close(coverOf(1, 0.5, 0.5001).shift, coverOf(1, 0.5, 0.4999).shift, 1e-3);
  close(coverOf(1, 0.5, 0.5001).fraction, 0.75, 1e-3);
});

test('the Sun behind a world', () => {
  const cam = [0, 0, 0], sun = [1, 0, 0];
  const rs = Math.asin(SUN_RADIUS_AU); // the Sun's angular radius from 1 AU
  const at = (angle, dist) => [dist * Math.cos(angle), dist * Math.sin(angle), 0];
  // nothing in the way
  assert.deepEqual(sunVisibleFraction(cam, sun, []), { fraction: 1, by: null, offset: [0, 0, 0] });
  // a world 0.01 AU away, twice the Sun's angular size, dead centre: hidden
  const R = 0.01 * Math.sin(2 * rs);
  assert.deepEqual(sunVisibleFraction(cam, sun, [world('a', at(0, 0.01), R, cam)]), { fraction: 0, by: 'a', offset: [0, 0, 0] });
  // the same world with its limb through the Sun's centre: about half
  const half = sunVisibleFraction(cam, sun, [world('a', at(2 * rs, 0.01), R, cam)]);
  close(half.fraction, 0.5, 0.15, 'half');
  assert.equal(half.by, 'a');
  // a much larger world (a planet seen from low orbit), limb through the Sun's centre: half
  const Rbig = 0.01 * Math.sin(0.5);
  const limb = sunVisibleFraction(cam, sun, [world('p', at(0.5, 0.01), Rbig, cam)]);
  close(limb.fraction, 0.5, 0.01, 'planet limb');
  // what shows is the half away from the planet (the planet is towards +y): its centre of light is 4/(3 pi) of a
  // solar radius from the Sun's centre, straight away from the planet, across the line of sight
  close(limb.offset[1], -(4 / (3 * Math.PI)) * rs, 0.01, 'centre of light');
  assert.ok(Math.abs(limb.offset[0]) < 1e-9 && limb.offset[2] === 0);
  assert.equal(sunVisibleFraction(cam, sun, [world('p', at(0.5 - 1.01 * rs, 0.01), Rbig, cam)]).fraction, 0);
  assert.equal(sunVisibleFraction(cam, sun, [world('p', at(0.5 + 1.01 * rs, 0.01), Rbig, cam)]).fraction, 1);
  // beside it, beyond it, behind the camera, or switched off: clear
  assert.equal(sunVisibleFraction(cam, sun, [world('a', at(0.2, 0.01), R, cam)]).fraction, 1);
  assert.equal(sunVisibleFraction(cam, sun, [world('a', at(0, 1.5), 0.1, cam)]).fraction, 1);
  assert.equal(sunVisibleFraction(cam, sun, [world('a', at(Math.PI, 0.01), R, cam)]).fraction, 1);
  const off = world('a', at(0, 0.01), R, cam);
  off.e.visible = false;
  assert.equal(sunVisibleFraction(cam, sun, [off]).fraction, 1);
  // a small moon crossing the Sun's face: annular, by the ratio of the areas
  close(sunVisibleFraction(cam, sun, [world('m', at(0, 0.01), 0.01 * Math.sin(0.3 * rs), cam)]).fraction, 1 - 0.09, 1e-3, 'transit');
});

test('a flattened world hides the Sun at its true limb, pole and equator alike', () => {
  // Saturn-like: polar radius 0.9 of the equatorial, pole along z, camera in its equatorial plane 100 radii away,
  // the Sun far behind and small (a twentieth of the planet's apparent radius)
  const a = 4e-4, cam = [0, 0, 0];
  const frameAxes = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
  const saturn = { ...world('saturn', [100 * a, 0, 0], a, cam), radiiAu: [a, a, 0.9 * a], frame: frameAxes };
  const ro = Math.asin(1 / 100);
  const sunAt = (offset, towardsPole) => {
    const d = SUN_RADIUS_AU / Math.sin(ro / 20); // far enough to be a twentieth of the planet's size
    return towardsPole ? [d * Math.cos(offset), 0, d * Math.sin(offset)] : [d * Math.cos(offset), d * Math.sin(offset), 0];
  };
  // 0.96 radii from the centre: behind the equatorial limb, clear of the polar one
  assert.equal(sunVisibleFraction(cam, sunAt(0.94 * ro, false), [saturn]).fraction, 0);
  assert.equal(sunVisibleFraction(cam, sunAt(0.96 * ro, true), [saturn]).fraction, 1);
  // on each limb: half
  close(sunVisibleFraction(cam, sunAt(1.0 * ro, false), [saturn]).fraction, 0.5, 0.03, 'equatorial limb');
  close(sunVisibleFraction(cam, sunAt(0.9 * ro, true), [saturn]).fraction, 0.5, 0.03, 'polar limb');
  assert.equal(sunVisibleFraction(cam, sunAt(0.84 * ro, true), [saturn]).fraction, 0);
  // without a body frame (not drawn as a disc) it falls back to a sphere of the equatorial radius
  assert.equal(sunVisibleFraction(cam, sunAt(0.94 * ro, true), [{ ...saturn, frame: null }]).fraction, 0);
  assert.ok(sunVisibleFraction(cam, sunAt(0.94 * ro, true), [saturn]).fraction > 0.9);
});

test('metering: lit area, phase, and what is in the frame', () => {
  // camera at z = +0.001 AU looking down -z at a world at the origin, 1 AU from the Sun along +x
  const R = 4.26e-5; // Earth-sized
  const fc = frame(1);
  const px = (R / 1e-3) * PX_PER_RAD;
  let m = meterView(fc, { items: new Map([['w', world('w', [0, 0, 0], R)]]) });
  assert.equal(m.mode, 'auto');
  close(m.dRef, 1, 1e-9);
  assert.equal(m.discs.length, 1);
  close(m.discs[0].irr, 1, 1e-9);
  close(m.discs[0].area, Math.PI * px * px * 0.5, 2e-3, 'half lit (quarter phase), all in view');
  // the Sun is 90 degrees off to the side: not in the frame, not hidden
  assert.equal(m.sun.onScreen, 0);
  assert.equal(m.sun.inView, 0);
  assert.equal(m.sun.visible, 1);
  close(m.sun.px, SUN_RADIUS_AU * PX_PER_RAD, 1e-3);
  // camera on the night side (the Sun directly behind the world): nothing lit, the Sun hidden
  const night = [1e-3, 0, 0];
  const fcNight = { ...frame(1, 'auto', night), camera: { matrixWorld: { elements: [0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 1] } } };
  m = meterView(fcNight, { items: new Map([['w', world('w', [0, 0, 0], R, night)]]) });
  assert.ok(m.discs.length === 0 || m.discs[0].area < 1e-6 * px * px);
  assert.equal(m.sun.visible, 0);
  assert.equal(m.sun.by, 'w');
  assert.equal(m.sun.onScreen, 1);
  // a point-sized world is not metered
  m = meterView(fc, { items: new Map([['w', world('w', [0, 0, 0], R * 1e-3)]]) });
  assert.equal(m.discs.length, 0);
  // 'true sunlight'
  assert.equal(meterView(frame(1, 'true'), { items: new Map() }).mode, 'true');
  // following the Sun itself: the sunlight at the camera stands in
  const atSun = { ...frame(0), F: [0, 0, 0], camPos: { x: 0, y: 0, z: 5 } };
  close(meterView(atSun, { items: new Map() }).dRef, 5, 1e-9);
});
