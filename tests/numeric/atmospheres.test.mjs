// Atmospheres of the scenic look (brief task 1.4): the settings carry their sources, and the JavaScript twins of the
// shader's core functions give sane physics. The shader itself is checked by eye (dev/atmosphere.html).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ATMOSPHERES, atmosphereOf, atmosphereIds, verticalOpticalDepths, coefficientsPerM } from '../../src/data/atmospheres.js';
import * as M from '../../src/scene/scenic/glsl/atmoMath.js';
import { ATMO_UNIFORMS_GLSL, ATMO_CORE_GLSL, ATMO_SURFACE_GLSL } from '../../src/scene/scenic/glsl/atmoChunks.js';
import { createAtmospheres, atmosphereUniforms, ATMO_QUALITY } from '../../src/scene/scenic/atmosphere.js';

/** Equatorial radii the app uses, km. */
const RADII = { earth: 6378.137, mars: 3396.19, venus: 6051.8, titan: 2575, pluto: 1188.3, triton: 1352.6 };
const built = new Map();
/** Model and tables of a world, built once. */
function world(id) {
  if (!built.has(id)) {
    const m = M.atmosphereModel(ATMOSPHERES[id], RADII[id]);
    built.set(id, { m, luts: M.buildLuts(m) });
  }
  return built.get(id);
}
const PI = Math.PI;
const near = (x, lo, hi, what) => assert.ok(x >= lo && x <= hi, `${what}: ${x} not in [${lo}, ${hi}]`);

test('the worlds with air are the six of the brief, and airless worlds have none', () => {
  assert.deepEqual(atmosphereIds().sort(), ['earth', 'mars', 'pluto', 'titan', 'triton', 'venus']);
  for (const id of ['moon', 'mercury', 'io', 'europa', 'callisto', 'ceres', 'charon', 'phobos', 'sun', 'no-such-body', 'toString', 'constructor']) {
    assert.equal(atmosphereOf(id), null, id);
  }
  // the gas giants' limb darkening belongs to the surface shader
  for (const id of ['jupiter', 'saturn', 'uranus', 'neptune']) assert.equal(atmosphereOf(id), null, id);
  assert.equal(atmosphereOf('earth'), ATMOSPHERES.earth);
});

test('every setting has a source', () => {
  for (const [id, a] of Object.entries(ATMOSPHERES)) {
    assert.ok(typeof a.source === 'string' && a.source.length > 20, `${id}: overall source`);
    assert.ok(a.topKm > 0 && typeof a.surfaceLevel === 'string', `${id}: top and surface level`);
    for (const part of ['rayleigh', 'haze', 'layer']) {
      if (!a[part]) continue;
      // a real reference: an author or agency and a year
      assert.match(a[part].source, /(19|20)\d\d|NASA/, `${id}.${part}: source names a paper or a fact sheet`);
    }
    assert.ok(a.rayleigh || a.haze, `${id}: has something that scatters`);
    const c = coefficientsPerM(a);
    for (const v of Object.values(c)) for (const x of v) assert.ok(Number.isFinite(x) && x >= 0, `${id}: coefficients are finite`);
    if (a.haze) for (const k of [0, 1, 2]) near(a.haze.ssa[k], 0.3, 1, `${id} haze albedo`);
  }
});

test('Earth: the vertical Rayleigh optical depth is about 0.24 in blue and 0.04 in red', () => {
  const v = verticalOpticalDepths(ATMOSPHERES.earth);
  near(v.rayleigh[2], 0.22, 0.28, 'blue');
  near(v.rayleigh[0], 0.035, 0.05, 'red');
  near(v.rayleigh[1], 0.09, 0.12, 'green');
  // the same from the integral along a vertical ray, and from the table the shader reads
  const { m, luts } = world('earth');
  const direct = M.columnsDirect(m, 0, 1, [0, 0, 0], 400)[0] * m.colScale[0] * m.betaR[2];
  const table = M.columns(m, luts.tau, 0, 1)[0] * m.colScale[0] * m.betaR[2];
  assert.ok(Math.abs(direct - v.rayleigh[2]) < 0.002, `integral ${direct} vs ${v.rayleigh[2]}`);
  assert.ok(Math.abs(table - v.rayleigh[2]) < 0.004, `table ${table} vs ${v.rayleigh[2]}`);
  // ozone: about 300 Dobson units, a few hundredths in the green
  near(v.layer[1], 0.02, 0.04, 'ozone, green');
});

test('Earth: the optical depth toward the horizon is tens of times the vertical one', () => {
  const { m, luts } = world('earth');
  const up = M.columns(m, luts.tau, 0, 1), flat = M.columns(m, luts.tau, 0, 0);
  // a spherical shell of scale height H round a radius R: sqrt(PI * R / (2 * H)) = 35 for the gas
  near(flat[0] / up[0], 30, 40, 'gas: horizon / vertical');
  near(flat[0] / up[0] / Math.sqrt((PI * 6378.137) / (2 * 8)), 0.95, 1.05, 'against the Chapman value');
  // the low haze layer is thinner, so its horizon path is longer still
  near(flat[1] / up[1], 70, 110, 'haze: horizon / vertical');
  // and the total, as an instrument looking at the setting Sun would find it
  const tUp = M.tauTrue(m, luts.tau, 0, 1), tFlat = M.tauTrue(m, luts.tau, 0, 0);
  for (const k of [0, 1, 2]) assert.ok(tFlat[k] / tUp[k] > 30, `colour ${k}: ${tFlat[k] / tUp[k]}`);
});

test('Mars: the dust optical depth is the measured 0.5, and the gas is a few thousandths', () => {
  const v = verticalOpticalDepths(ATMOSPHERES.mars);
  for (const k of [0, 1, 2]) assert.ok(Math.abs(v.haze[k] - 0.5) < 1e-9, `dust ${v.haze[k]}`);
  // Pathfinder about 0.5; the rovers 0.3 to 1 outside dust storms: the stated source
  assert.match(ATMOSPHERES.mars.haze.source, /Pathfinder.*0\.5.*0\.3 to 1/);
  near(v.rayleigh[1], 0.001, 0.005, 'CO2, green');
  // the table agrees: what a camera pointed at the Sun overhead would measure
  const { m, luts } = world('mars');
  const t = M.tauTrue(m, luts.tau, 0, 1);
  near(t[1], 0.495, 0.51, 'table, green');
});

test('the table agrees with direct integration everywhere', () => {
  let seed = 4321;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const id of atmosphereIds()) {
    const { m, luts } = world(id);
    let sum = 0, n = 0;
    for (let i = 0; i < 300; i++) {
      const h = m.top * rnd() ** 2;
      const mu = M.horizonCos(h) + rnd() * (1 - M.horizonCos(h));
      const a = M.tauOf(m, M.columnsDirect(m, h, mu, [0, 0, 0], 600)), b = M.tauStar(m, luts.tau, h, mu);
      for (const k of [0, 1, 2]) { sum += Math.abs(a[k] - b[k]) / Math.max(a[k], 0.02); n++; }
    }
    assert.ok(sum / n < 0.01, `${id}: mean error ${(100 * sum) / n}%`);
    // round trip of the table's mapping
    for (const [x, y] of [[0.1, 0.2], [0.9, 0.7], [0.5, 0.05]]) {
      const [h, mu] = M.tauLutInverse(m, x, y);
      const [x2, y2] = M.tauLutCoords(m, h, mu);
      assert.ok(Math.abs(x - x2) < 1e-6 && Math.abs(y - y2) < 1e-6, `${id}: mapping round trip`);
    }
  }
});

test('phase functions scatter all the light they are given, once', () => {
  const integral = (p) => { let s = 0; const N = 20000; for (let i = 0; i < N; i++) { const c = -1 + (2 * (i + 0.5)) / N; s += p(c) * (2 / N) * 2 * PI; } return s; };
  assert.ok(Math.abs(integral(M.phaseRayleigh) - 1) < 1e-6);
  for (const g of [0, 0.3, 0.65, 0.8, -0.3]) assert.ok(Math.abs(integral((c) => M.phaseHG(g, c)) - 1) < 2e-3, `g = ${g}`);
  for (const id of atmosphereIds()) {
    const { m } = world(id);
    for (const k of [0, 1, 2]) assert.ok(Math.abs(integral((c) => M.phaseHaze(m, c)[k]) - 1) < 2e-3, `${id} haze, colour ${k}`);
  }
});

test('the planet shadows its own air', () => {
  assert.equal(M.sunVisible(0, 0.1, 0.0046), 1);
  assert.equal(M.sunVisible(0, -0.1, 0.0046), 0);
  near(M.sunVisible(0, 0, 0.0046), 0.49, 0.51, 'Sun half set');
  // from 100 km up the horizon dips by 10 degrees: the Sun 5 degrees under the level still shines
  const h = 100 / 6378.137;
  assert.equal(M.sunVisible(h, Math.sin((-5 * PI) / 180), 0.0046), 1);
  assert.equal(M.sunVisible(h, Math.sin((-12 * PI) / 180), 0.0046), 0);
  // a ray over the night side, well past the terminator, scatters nothing at all
  const { m, luts } = world('earth');
  const dark = M.integrateRay(m, luts, { b: 0.5, pds: -0.9, dds: 0.4, ground: true, n: 16 });
  for (const k of [0, 1, 2]) assert.ok(dark.L[k] < 1e-6, `night-side glow ${dark.L[k]}`);
});

test('Earth: a blue line by day, a red one where the sunlight has crossed the most air', () => {
  const { m, luts } = world('earth');
  // sunlit limb, tangent height 15 km, Sun at right angles to the view
  const day = M.integrateRay(m, luts, { b: 1 + 15 / 6378.137, pds: 0.9, dds: 0, n: 32 }).L;
  assert.ok(day[2] > 2 * day[0], `day limb is blue: ${day}`);
  near(PI * day[2], 0.1, 0.6, 'brightness of the blue line (a line, not a halo)');
  // looking toward the Sun across the day-night line (an orbital sunrise): low down, the light has grazed the
  // ground on its way in and comes out red
  const toSun = Math.cos((20 * PI) / 180);
  const dusk = M.integrateRay(m, luts, { b: 1 + 3 / 6378.137, pds: 0.02, dds: toSun, n: 32 }).L;
  assert.ok(dusk[0] > 4 * dusk[2] && dusk[0] > 2 * dusk[1], `terminator limb, low down, is red: ${dusk}`);
  // higher up the same view is blue again (less air in the way, and ozone takes the orange out)
  const high = M.integrateRay(m, luts, { b: 1 + 25 / 6378.137, pds: 0.02, dds: toSun, n: 32 }).L;
  assert.ok(high[2] > 2 * high[0], `terminator limb, high up, is blue: ${high}`);
  // sunlight reaching the ground reddens toward sunset
  const noon = M.sunTransmittance(m, luts, 1), low = M.sunTransmittance(m, luts, 0.05);
  assert.ok(low[0] / low[2] > 5 * (noon[0] / noon[2]), 'the setting Sun is red');
  near(noon[2], 0.7, 0.85, 'blue sunlight left at noon');
  // twilight: the ground is still lit a little after sunset, and far less than by day
  const gl = M.groundLight(m, luts, -0.03);
  assert.ok(gl[2] > 1e-4 && gl[2] < 0.02, `twilight ${gl}`);
  near(M.groundLight(m, luts, 1)[1], 0.85, 1.0, 'noon ground light, green');
});

test('Earth: white ground seen through the air stays white', () => {
  const { m, luts } = world('earth');
  // middle of the disc, Sun high: surface light through the air plus the air's own glow
  const r = M.integrateRay(m, luts, { b: 0.5, pds: 0.3, dds: -0.8, ground: true, n: 32 });
  const mu0 = 0.5 * 0.3 + Math.sqrt(1 - 0.25) * 0.8;
  const gl = M.groundLight(m, luts, mu0);
  const seen = [0, 1, 2].map((k) => gl[k] * r.Tsurface[k] + PI * r.L[k]);
  near(seen[0] / seen[2], 0.9, 1.1, 'red / blue of a white surface');
  near(seen[1] / seen[2], 0.9, 1.1, 'green / blue of a white surface');
  near(seen[1] / mu0, 0.8, 1.05, 'brightness against the same surface without air');
  // and the air alone over a black sea is blue, about a tenth as bright as white ground
  near(PI * r.L[2], 0.08, 0.25, 'blue glow over the sea');
  assert.ok(r.L[2] > 3 * r.L[0]);
});

test('Mars: a tan limb, and a blue glow round the Sun', () => {
  const { m, luts } = world('mars');
  const limb = M.integrateRay(m, luts, { b: 1 + 8 / 3396.19, pds: 0.9, dds: -0.3, n: 32 }).L;
  assert.ok(limb[0] > limb[1] && limb[1] > limb[2], `limb is tan, not blue: ${limb}`);
  // From the ground, Sun 8 degrees up: the sky 6 degrees from the Sun against the sky at right angles to it.
  // An eye on the ground looking at elevation e and azimuth a from the Sun: zenith is the eye's own position.
  const sunEl = (8 * PI) / 180, sun = [Math.cos(sunEl), 0, Math.sin(sunEl)];
  const sky = (el, az) => {
    const d = [Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)];
    const dds = d[0] * sun[0] + d[1] * sun[1] + d[2] * sun[2];
    const b = Math.cos(el), sCam = Math.sin(el);
    // direction from the centre to the ray's closest point: zenith minus its part along the ray
    const pds = b > 1e-9 ? (sun[2] - sCam * dds) / b : 0;
    return M.integrateRay(m, luts, { b, pds, dds, sCam, n: 32, sunAngR: 0.003 }).L;
  };
  const nearSun = sky((14 * PI) / 180, 0), away = sky((40 * PI) / 180, PI / 2);
  assert.ok(nearSun[2] / nearSun[0] > 1.5 * (away[2] / away[0]), `bluer near the Sun: ${nearSun} against ${away}`);
  assert.ok(away[0] > 1.5 * away[2], `butterscotch away from the Sun: ${away}`);
  assert.ok(nearSun[1] > 3 * away[1], 'and much brighter near the Sun');
});

test('Titan: the haze alone gives the observed brightness and colour, and hides the ground', () => {
  const { m, luts } = world('titan');
  assert.equal(m.hidesSurface, true);
  const p = M.geometricAlbedo(m, luts, [0, 0, 0]);
  // Karkoschka 1998: about 0.28, 0.18, 0.08 at 680, 550, 440 nm
  near(p[0], 0.25, 0.31, 'geometric albedo, red');
  near(p[1], 0.16, 0.2, 'green');
  near(p[2], 0.065, 0.095, 'blue');
  // straight down, hardly any direct light comes back from the ground
  const down = M.integrateRay(m, luts, { b: 0, pds: 0, dds: -1, ground: true, n: 24 });
  assert.ok(down.T[1] < 0.1, `green light straight through: ${down.T[1]}`);
  // the visible ball is bigger than the solid body: the limb is opaque some 200 km up
  const at200 = M.integrateRay(m, luts, { b: 1 + 200 / 2575, pds: 0, dds: -1, n: 24 });
  assert.ok(at200.T[1] < 0.5, `200 km up the limb still hides half the light: ${at200.T[1]}`);
  // backlit, the thin top of the haze is blue and far brighter than the front-lit ball
  const c = Math.cos((20 * PI) / 180), s = Math.sin((20 * PI) / 180);
  const back = M.integrateRay(m, luts, { b: 1 + 420 / 2575, pds: s, dds: c, n: 32 }).L;
  assert.ok(back[2] > back[0], `outer haze is bluish in backlight: ${back}`);
});

test('Venus: a soft bright limb and a ring when backlit', () => {
  const { m, luts } = world('venus');
  // the limb is opaque some 10 km above the cloud tops the app draws
  const t = (km) => M.integrateRay(m, luts, { b: 1 + km / 6051.8, pds: 0.5, dds: 0, n: 24 }).T[1];
  assert.ok(t(4) < 0.02 && t(25) > 0.9, `soft limb: ${t(4)}, ${t(25)}`);
  // seen from far away with the Sun 4 degrees from being straight behind: light on the limb all the way round
  const px = Math.sin((176 * PI) / 180), dds = -Math.cos((176 * PI) / 180);
  for (const side of [1, 0, -1]) {
    const L = M.integrateRay(m, luts, { b: 1 + 12 / 6051.8, pds: side * px, dds, n: 32, sunAngR: 0.0064 }).L;
    assert.ok(PI * L[1] > 0.3, `ring at side ${side}: ${PI * L[1]}`);
  }
  // nearly white
  const L = M.integrateRay(m, luts, { b: 0.6, pds: 0.5, dds: -0.6, ground: true, n: 24 }).L;
  near(L[0] / L[2], 0.9, 1.35, 'haze colour red / blue');
});

test('Pluto and Triton: faint means faint, except against the light', () => {
  for (const id of ['pluto', 'triton']) {
    const { m, luts } = world(id);
    const front = M.integrateRay(m, luts, { b: 0.3, pds: 0.2, dds: -0.95, ground: true, n: 24 });
    for (const k of [0, 1, 2]) assert.ok(PI * front.L[k] < 0.006, `${id}: front-lit haze ${PI * front.L[k]}`);
    assert.ok(front.T[2] > 0.97, `${id}: the ground shows through`);
    const c = Math.cos((15 * PI) / 180), s = Math.sin((15 * PI) / 180);
    const back = M.integrateRay(m, luts, { b: 1 + 0.08 * m.top, pds: s, dds: c, n: 32, sunAngR: 0.00015 }).L;
    assert.ok(PI * back[1] > 0.05 && PI * back[1] > 30 * PI * front.L[1], `${id}: backlit limb ${PI * back[1]}`);
    assert.ok(back[2] > back[0], `${id}: the backlit haze is bluish`);
    near(verticalOpticalDepths(ATMOSPHERES[id]).total[1], 0.002, 0.02, `${id}: vertical optical depth`);
  }
});

test('one ray gives the same answer whole or in two parts, from outside or from inside the air', () => {
  const { m, luts } = world('mars');
  const buf = M.makeRayBuffer(16);
  const b = 1 + 10 / 3396.19;
  const whole = [...M.rayPoints(m, luts.tau, b, -1e9, false, 16, buf).tauEnd];
  // an eye inside, before the closest point: what is behind it plus what is ahead make the whole
  const sIn = -0.05;
  const ahead = [...M.rayPoints(m, luts.tau, b, sIn, false, 16, buf).tauEnd];
  const hIn = Math.sqrt(b * b + sIn * sIn) - 1;
  const behind = M.tauStar(m, luts.tau, hIn, -sIn / (1 + hIn));
  for (const k of [0, 1, 2]) assert.ok(Math.abs(behind[k] + ahead[k] - whole[k]) < 0.01 * whole[k] + 1e-4, `colour ${k}: ${behind[k]} + ${ahead[k]} vs ${whole[k]}`);
  // an eye on the ground looking straight up sees the vertical optical depth (the "forward" case)
  const upRay = [...M.rayPoints(m, luts.tau, 0, 1, false, 16, buf).tauEnd];
  const vertical = M.tauStar(m, luts.tau, 0, 1);
  for (const k of [0, 1, 2]) assert.ok(Math.abs(upRay[k] - vertical[k]) < 1e-3, `straight up: ${upRay[k]} vs ${vertical[k]}`);
  // more steps do not change the picture much: 8 steps are within a few percent of 48
  for (const id of ['earth', 'titan']) {
    const w = world(id);
    const ray = { b: 0.8, pds: 0.5, dds: -0.6, ground: true };
    const fine = M.integrateRay(w.m, w.luts, { ...ray, n: 48 }).L, coarse = M.integrateRay(w.m, w.luts, { ...ray, n: 8 }).L;
    for (const k of [0, 1, 2]) near(coarse[k] / fine[k], 0.9, 1.1, `${id}: 8 steps against 48, colour ${k}`);
  }
});

test('the shader chunks and the plugin are in step with the model', () => {
  for (const name of ['atmoDensity', 'atmoColumns', 'atmoTauOf', 'atmoSurfaceTransmittance', 'atmoPsi', 'atmoSunVisible', 'atmoSource', 'atmoIntegrate', 'atmoColumnsThrough', 'atmoSunTransmittance', 'atmoGroundLight']) {
    assert.ok(ATMO_CORE_GLSL.includes(`${name}(`), `core chunk has ${name}`);
  }
  assert.ok(ATMO_SURFACE_GLSL.includes('void atmoAerial('));
  assert.ok(ATMO_CORE_GLSL.includes(`vec2(${M.TAU_LUT.w}.0, ${M.TAU_LUT.h}.0)`) && ATMO_CORE_GLSL.includes(`vec2(${M.MS_LUT.w}.0, ${M.MS_LUT.h}.0)`), 'table sizes');
  // every uniform the chunks declare is supplied
  const u = atmosphereUniforms('earth', RADII.earth);
  for (const [, name] of ATMO_UNIFORMS_GLSL.matchAll(/uniform \w+ (\w+);/g)) assert.ok(u[name], `uniform ${name}`);
  assert.equal(u.uAtmoColumns.value.image.width, M.TAU_LUT.w);
  assert.equal(u.uAtmoMs.value.image.height, M.MS_LUT.h);
  assert.equal(atmosphereUniforms('moon', 1737.4), null);
  assert.ok(ATMO_QUALITY.low.steps < ATMO_QUALITY.medium.steps && ATMO_QUALITY.medium.steps < ATMO_QUALITY.high.steps);
});

test('the plugin keeps a shell for worlds with air that are drawn as discs, and only for those', () => {
  const AU_KM = 149597870.7;
  const children = [];
  const group = { add: (o) => children.push(o) };
  const item = (id, radiusKm, over = {}) => ({
    body: { id }, surface: { terminator: 0.05 }, e: { rel: [0, 0, 0], camDist: 1e-3, visible: true },
    radiiAu: [radiusKm / AU_KM, radiusKm / AU_KM, radiusKm / AU_KM], px: 200, disc: true,
    frame: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }, sunDir: [1, 0, 0], sunDist: 1, material: { userData: {} }, ...over,
  });
  const earth = item('earth', 6378.137), moon = item('moon', 1737.4), titan = item('titan', 2575, { sunDist: 9.5 });
  const ctx = { items: new Map([['earth', earth], ['moon', moon], ['titan', titan]]), quality: { name: 'high', pixelRatio: 1 }, group };
  const cam = (radii, r) => ({ camPos: { x: 0, y: (-radii * r) / AU_KM, z: 0 }, pxPerRad: 1000, camera: { near: 1e-7 } });
  const plugin = createAtmospheres();
  assert.equal(plugin.name, 'atmospheres');
  plugin.update(cam(5, 6378.137), ctx);
  let shells = plugin.debug().shells;
  assert.deepEqual(shells.map((s) => s.id).sort(), ['earth', 'titan']);
  assert.ok(children.every((o) => !o.name.includes('moon')), 'nothing is made for the Moon');
  const e = shells.find((s) => s.id === 'earth');
  assert.deepEqual([e.farFaces, e.passes, e.steps, e.groundBySurface], [false, 2, ATMO_QUALITY.high.steps, false]);
  // extinction is drawn before scatter, and both after the rings (2)
  const order = (tag) => children.find((o) => o.name === `scenic-atmosphere-earth-${tag}`).renderOrder;
  assert.ok(order('extinction') < order('scatter') && order('extinction') >= 3);
  // camera inside the shell: the far faces, without the depth test
  plugin.update(cam(1.005, 6378.137), ctx);
  const mesh = children.find((o) => o.name === 'scenic-atmosphere-earth-scatter');
  assert.equal(plugin.debug().shells.find((s) => s.id === 'earth').farFaces, true);
  assert.equal(mesh.material.depthTest, false);
  // a surface shader that draws its own air: far faces with the depth test, ground left to it; Titan's ground is hidden
  earth.material.userData.atmoAerial = true;
  titan.material.userData.atmoAerial = true;
  plugin.update(cam(5, 6378.137), ctx);
  shells = plugin.debug().shells;
  assert.deepEqual([shells.find((s) => s.id === 'earth').groundBySurface, shells.find((s) => s.id === 'titan').groundBySurface], [true, false]);
  assert.equal(mesh.material.depthTest, true);
  // Low quality: one pass
  ctx.quality = { name: 'low', pixelRatio: 1 };
  plugin.update(cam(5, 6378.137), ctx);
  assert.deepEqual(plugin.debug().shells.map((s) => s.passes), [1, 1]);
  // a world too small to be a disc, or the look switched off: no shell
  earth.disc = false;
  plugin.update(cam(5, 6378.137), ctx);
  assert.deepEqual(plugin.debug().shells.map((s) => s.id), ['titan']);
  plugin.setVisible(false);
  assert.deepEqual(plugin.debug().shells, []);
  // light through the limb: nothing through the ground, everything far from the world, some in between
  earth.disc = true;
  plugin.setVisible(true);
  plugin.update(cam(5, 6378.137), ctx);
  const R = 6378.137 / AU_KM;
  assert.deepEqual(plugin.transmittanceAlong('earth', [0, -5 * R, 0], [0, 1, 0]), [0, 0, 0]);
  assert.deepEqual(plugin.transmittanceAlong('earth', [3 * R, -5 * R, 0], [0, 1, 0]), [1, 1, 1]);
  const graze = plugin.transmittanceAlong('earth', [(1 + 20 / 6378.137) * R, -5 * R, 0], [0, 1, 0]);
  assert.ok(graze[0] > graze[2] && graze[0] < 1 && graze[2] > 0, `grazing ray reddens: ${graze}`);
  assert.equal(plugin.transmittanceAlong('moon', [0, 0, 0], [0, 1, 0]), null);
});
