// Saturn's rings (brief task 1.5): the radial profile has its features where they are measured to be, the profile
// texture maps radius the way its users assume, and the scattering formulas behave (the JavaScript twins of the
// shader in src/scene/scenic/rings.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  RING_INNER_KM, RING_OUTER_KM, RING_SOURCES, RING_FEATURES, RING_EDGES, RING_SHADOW_GLSL,
  ringOpacityAt, ringOpticalDepthAt, ringProfileAt, ringProfileData, ringProfileTexture, ringProfileMipTexture,
  ringDetailTextures, ringSlantTransmission,
} from '../../src/scene/scenic/ringProfile.js';
import {
  PHOTOMETRY, RING_SYSTEMS, RING_MIN_PX, FINE_STRUCTURE, RING_ILLUSTRATIVE_NOTE, createRings, phaseBig, phaseDust, slabReflect, slabTransmit, ringIOverF, ringTransmission,
} from '../../src/scene/scenic/rings.js';
import { AU_KM } from '../../src/astro/constants.js';

const DEG = Math.PI / 180;
const tau = ringOpticalDepthAt;
/** Mean optical depth between two radii (10 km steps). */
function meanTau(r0, r1) {
  let s = 0, n = 0;
  for (let r = r0; r <= r1; r += 10) { s += tau(r); n++; }
  return s / n;
}
/** First radius, going outwards from r0 in 1 km steps, where the optical depth passes `level` (upwards or downwards). */
function crossing(r0, r1, level, rising = true) {
  for (let r = r0; r <= r1; r += 1) if (rising ? tau(r) >= level : tau(r) <= level) return r;
  return NaN;
}
const near = (x, target, tol, what) => assert.ok(Math.abs(x - target) <= tol, `${what}: ${x} is not within ${tol} of ${target}`);

// ---- the profile ---------------------------------------------------------------------------------------------------------

test('the profile covers D ring to F ring and is empty outside', () => {
  assert.equal(RING_INNER_KM, 66900);
  assert.ok(RING_OUTER_KM > 140220 && RING_OUTER_KM < 141000);
  for (const r of [0, 60000, RING_INNER_KM, RING_OUTER_KM, 150000, NaN]) {
    assert.equal(tau(r), 0, `tau(${r})`);
    assert.equal(ringOpacityAt(r), 0);
  }
  // never negative, never absurd
  for (let r = RING_INNER_KM; r <= RING_OUTER_KM; r += 7) assert.ok(tau(r) >= 0 && tau(r) <= 6, `tau(${r}) = ${tau(r)}`);
  assert.ok(RING_SOURCES.length >= 5 && RING_SOURCES.every((s) => s.id && s.cite && s.used));
});

test('ring boundaries are at the brief\'s radii within 100 km', () => {
  // D ring 66,900 - 74,510: there, and very faint
  // (its three ringlets at their Cassini radii: Hedman et al. 2007)
  assert.ok(meanTau(67000, 74400) > 0 && Math.max(...[67650, 71560, 73270].map(tau)) < 0.01, 'D ring is faint');
  for (const r of [67650, 71560, 73270]) assert.ok(tau(r) > tau(r - 150) && tau(r) > tau(r + 150), `D-ring ringlet at ${r} km`);
  // C ring: inner edge 74,490 km (RING_EDGES; French et al. 2017, feature 44; 74,491 in the PDS table). The brief's
  // 74,658 is the older NSSDC figure, 168 km further out: the profile follows the measurement, so allow that one 200 km.
  const cInner = crossing(73500, 76000, 0.02);
  near(cInner, RING_EDGES.cInner, 10, 'C ring inner edge (measured)');
  assert.equal(RING_EDGES.cInner, 74490);
  near(cInner, 74658, 200, 'C ring inner edge (brief)');
  // B ring 92,000 - 117,580
  near(crossing(91000, 93000, 0.6), 92000, 100, 'B ring inner edge');
  near(crossing(117000, 118000, 0.3, false), 117580, 100, 'B ring outer edge');
  // A ring: Cassini-era inner edge 122,050 km (RING_EDGES; PDS Ring-Moon Systems Node). The brief's 122,170 is the
  // older NSSDC figure, 120 km further out: the profile follows the measurement, so allow that one 150 km.
  const aInner = crossing(121000, 123000, 0.6);
  near(aInner, RING_EDGES.aInner, 10, 'A ring inner edge (measured)');
  near(aInner, 122170, 150, 'A ring inner edge (brief)');
  near(crossing(136600, 137500, 0.1, false), 136775, 100, 'A ring outer edge');
  // F ring 140,180: narrow and faint
  let peakR = 0, peak = 0;
  for (let r = 139000; r < RING_OUTER_KM; r += 1) if (tau(r) > peak) { peak = tau(r); peakR = r; }
  near(peakR, 140180, 100, 'F ring core');
  assert.ok(peak > 0.05 && peak < 0.5, `F ring peak tau ${peak}`);
  const halfWidth = crossing(peakR, RING_OUTER_KM, peak / 2, false) - peakR;
  assert.ok(halfWidth < 60, `F ring is narrow (half width ${halfWidth} km)`);
});

test('the Encke Gap and the Keeler Gap are empty and in the right place', () => {
  // Encke Gap: centred 133,589 km, 325 km wide
  for (let r = 133589 - 150; r <= 133589 + 150; r += 5) assert.ok(ringOpacityAt(r) < 0.01, `Encke Gap at ${r}: opacity ${ringOpacityAt(r)}`);
  near(crossing(133000, 133589, 0.05, false), 133589 - 162.5, 100, 'Encke Gap inner edge');
  near(crossing(133589, 134200, 0.3), 133589 + 162.5, 100, 'Encke Gap outer edge');
  assert.ok(tau(133589 - 300) > 0.3 && tau(133589 + 300) > 0.3, 'A ring on both sides of the Encke Gap');
  // Keeler Gap: 136,505 km, 35 km wide
  assert.ok(ringOpacityAt(136505) < 0.01, 'Keeler Gap is empty');
  assert.ok(tau(136505 - 60) > 0.3 && tau(136505 + 60) > 0.3, 'A ring on both sides of the Keeler Gap');
  const width = crossing(136505, 136700, 0.3) - crossing(136300, 136505, 0.05, false);
  near(width, 35, 15, 'Keeler Gap width');
});

test('the Cassini Division is thin but not empty, with the Huygens Gap at its inner edge', () => {
  const division = meanTau(117930, 120900), bOuter = meanTau(110000, 117500), aInner = meanTau(122100, 126000);
  assert.ok(division > 0.03, `Cassini Division is not empty (mean tau ${division})`);
  assert.ok(division < 0.25 * aInner && division < 0.1 * bOuter, `Cassini Division ${division} against A ${aInner} and B ${bOuter}`);
  // some material almost everywhere in it
  let filled = 0, n = 0;
  for (let r = 117930; r < 122050; r += 10) { n++; if (tau(r) > 0.03) filled++; }
  assert.ok(filled / n > 0.8, `material in ${(100 * filled / n).toFixed(0)}% of the Cassini Division`);
  // Huygens Gap near 117,680 km, and the opaque Huygens Ringlet inside it
  assert.ok(ringOpacityAt(117680) < 0.01, 'Huygens Gap');
  assert.ok(tau(117815) > 0.5, 'Huygens Ringlet');
});

test('the B ring is the densest; the C ring has its plateaus and the Maxwell Gap', () => {
  const c = meanTau(75000, 91000), b = meanTau(92100, 117500), a = meanTau(122100, 136700);
  assert.ok(b > 3 * a && a > 3 * c, `mean tau: C ${c.toFixed(3)}, B ${b.toFixed(2)}, A ${a.toFixed(2)}`);
  let above2 = 0, n = 0, max = 0;
  for (let r = 92100; r < 117500; r += 10) { n++; if (tau(r) > 2) above2++; max = Math.max(max, tau(r)); }
  assert.ok(above2 / n > 0.4 && max >= 4, `B ring: tau > 2 over ${(100 * above2 / n).toFixed(0)}% of it, peak ${max}`);
  // no radius outside the B ring (except narrow ringlets) is denser than the B ring's core
  for (const f of RING_FEATURES.filter((x) => x.kind !== 'ringlet')) assert.ok(f.tau < 1, f.name);
  // C ring: background about 0.05 - 0.12, plateaus 0.25 to 0.44
  assert.ok(tau(82000) > 0.04 && tau(82000) < 0.15);
  const plateaus = RING_FEATURES.filter((f) => f.kind === 'plateau');
  assert.equal(plateaus.length, 11);
  for (const p of plateaus) {
    const mid = (p.innerKm + p.outerKm) / 2;
    assert.ok(tau(mid) > 0.2 && tau(mid) < 0.5 && tau(p.innerKm - 20) < 0.15 && tau(p.outerKm + 20) < 0.15, p.name);
  }
  // P4 to P11 carry the measured mean optical depths (Jerousek et al. 2020 as tabulated by Dreyer et al. 2022): the
  // outer ones are well under the "about 0.4" this test used to ask of every plateau. P1 to P3 are not in that table.
  assert.deepEqual(plateaus.slice(3).map((p) => [p.name, p.tau]), [
    ['Plateau P4', 0.44], ['Plateau P5', 0.43], ['Plateau P6', 0.33], ['Plateau P7', 0.40],
    ['Plateau P8', 0.25], ['Plateau P9', 0.27], ['Plateau P10', 0.32], ['Plateau P11', 0.37],
  ]);
  for (const p of plateaus.slice(3)) assert.equal(tau((p.innerKm + p.outerKm) / 2), p.tau, p.name);
  // Maxwell Gap near 87,500 km: empty on both sides of its ringlet
  assert.equal(tau(87400), 0);
  assert.equal(tau(87580), 0);
  assert.ok(tau(87510) > 1, 'Maxwell Ringlet');
});

test('every named gap is empty and every feature lies inside the profile', () => {
  const ringlets = RING_FEATURES.filter((f) => f.kind === 'ringlet');
  for (const f of RING_FEATURES) {
    assert.ok(f.innerKm > RING_INNER_KM && f.outerKm < RING_OUTER_KM && f.outerKm > f.innerKm, f.name);
    if (f.kind !== 'gap') continue;
    // sample the gap, skipping any ringlet that sits in it
    let checked = 0;
    for (let r = f.innerKm + 0.5; r < f.outerKm; r += 1) {
      if (ringlets.some((x) => r >= x.innerKm - 1 && r <= x.outerKm + 1)) continue;
      assert.equal(tau(r), 0, `${f.name} at ${r} km`);
      checked++;
    }
    assert.ok(checked > 0, f.name);
  }
});

test('colour and scattering properties: B ring bright and reddish, C ring and Cassini Division darker and more neutral', () => {
  const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const b = ringProfileAt(106000), a = ringProfileAt(128000), c = ringProfileAt(82000), cd = ringProfileAt(119200);
  assert.ok(lum(b.albedo) > lum(a.albedo) && lum(a.albedo) > 1.8 * lum(c.albedo) && lum(a.albedo) > 1.8 * lum(cd.albedo));
  const redness = (p) => p.albedo[0] / p.albedo[2];
  assert.ok(redness(b) > 1.4 && redness(b) > redness(c) + 0.2 && redness(b) > redness(cd) + 0.2, 'B redder than C and the Cassini Division');
  // dust: the F and D rings are dust, the main rings only a few per cent
  assert.ok(ringProfileAt(140220).dust > 0.7 && ringProfileAt(71560).dust === 1);
  for (const p of [a, b, c, cd]) assert.ok(p.dust > 0 && p.dust < 0.15);
  assert.equal(b.wake, 1);
  assert.equal(c.wake, 0);
});

// ---- the texture ---------------------------------------------------------------------------------------------------------

test('the profile texture maps u = (r - inner) / (outer - inner), with opacity in alpha', () => {
  const tex = ringProfileTexture();
  assert.ok(tex instanceof THREE.DataTexture);
  const n = tex.image.width;
  assert.equal(tex.image.height, 1);
  assert.ok(n >= 2048);
  assert.equal(tex.image.data.length, 4 * n);
  assert.equal(tex.minFilter, THREE.LinearFilter, 'no mipmaps on the plain profile texture');
  assert.equal(ringProfileTexture(), tex, 'cached');
  const span = RING_OUTER_KM - RING_INNER_KM;
  const texelOf = (r) => Math.floor(((r - RING_INNER_KM) / span) * n);
  const alpha = (r) => tex.image.data[4 * texelOf(r) + 3] / 255;
  // radius -> u -> texel -> alpha agrees with the profile where it is smooth
  for (const r of [82000, 95000, 106200, 113400, 119200, 121500, 128000, 135000]) near(alpha(r), ringOpacityAt(r), 0.03, `alpha at ${r} km`);
  // texel -> radius: the centre of texel i is at inner + (i + 0.5) / n * span
  let worst = 0, count = 0;
  for (let i = 0; i < n; i += 7) {
    const r = RING_INNER_KM + ((i + 0.5) / n) * span;
    // skip texels that straddle an edge
    if (Math.abs(tau(r - 0.5 * span / n) - tau(r + 0.5 * span / n)) > 0.05 || Math.abs(tau(r) - tau(r + 0.25 * span / n)) > 0.05) continue;
    worst = Math.max(worst, Math.abs(tex.image.data[4 * i + 3] / 255 - ringOpacityAt(r)));
    count++;
  }
  assert.ok(count > n / 10 && worst < 0.03, `worst alpha error ${worst} over ${count} texels`);
  // the features are where the texture's users will look for them
  assert.ok(alpha(133589) < 0.02, 'Encke Gap in the texture');
  assert.ok(alpha(133589 - 400) > 0.3 && alpha(133589 + 400) > 0.3);
  assert.ok(alpha(119200) > 0.03 && alpha(119200) < 0.2, 'Cassini Division in the texture');
  assert.ok(alpha(106200) > 0.95, 'B ring core is opaque');
  assert.equal(tex.image.data[3], 0);
  assert.equal(tex.image.data[4 * (n - 1) + 3], 0);
  // rgb is the (linear) particle colour: the B ring reddish
  const k = 4 * texelOf(106200);
  assert.ok(tex.image.data[k] > tex.image.data[k + 1] && tex.image.data[k + 1] > tex.image.data[k + 2]);
  near(tex.image.data[k] / 255, ringProfileAt(106200).albedo[0], 0.02, 'red albedo');
});

test('binned profile and mip chain conserve the amount of material', () => {
  const d = ringProfileData(4096);
  // a gap narrower than a bin still removes the right amount: compare bin sums with a fine integral
  let fine = 0, steps = 0;
  for (let r = RING_INNER_KM + 0.5; r < RING_OUTER_KM; r += 1) { fine += tau(r); steps++; }
  const mean = d.tau.reduce((s, x) => s + x, 0) / d.n;
  near(mean, fine / steps, 0.002 * (fine / steps) + 1e-4, 'mean optical depth of the bins');
  const det = ringDetailTextures();
  assert.equal(det.optics.type, THREE.HalfFloatType);
  assert.equal(det.optics.mipmaps.length, Math.log2(det.n) + 1);
  assert.equal(det.color.mipmaps.length, det.optics.mipmaps.length);
  det.optics.mipmaps.forEach((m, i) => { assert.equal(m.width, det.n >> i); assert.equal(m.data.length, 4 * m.width); });
  const top = det.optics.mipmaps.at(-1).data;
  near(THREE.DataUtils.fromHalfFloat(top[0]), mean, 0.01 * mean, 'coarsest mip = mean optical depth');
  assert.ok(THREE.DataUtils.fromHalfFloat(top[1]) < 0.1 * mean, 'dust is a small part of it');
  // the faint dust rings survive in the float texture (they are below 1/255 in the 8-bit one)
  const i73 = Math.floor(((73270 - RING_INNER_KM) / (RING_OUTER_KM - RING_INNER_KM)) * det.n);
  const t73 = THREE.DataUtils.fromHalfFloat(det.optics.mipmaps[0].data[4 * i73]);
  assert.ok(t73 > 5e-4 && t73 < 3e-3, `D73 ringlet in the float texture: ${t73}`);
  // the mip-mapped colour texture is the plain profile texture plus coarser levels
  const mip = ringProfileMipTexture(), plain = ringProfileTexture();
  assert.equal(mip.image.width, plain.image.width);
  assert.deepEqual(Array.from(mip.mipmaps[0].data.slice(0, 4000)), Array.from(plain.image.data.slice(0, 4000)));
  assert.ok(RING_SHADOW_GLSL.includes('float ringShadow(') && RING_SHADOW_GLSL.includes('textureLod'));
});

test('slant transmission is (1 - opacity) ^ (1 / sin elevation)', () => {
  for (const r of [82000, 95000, 119200, 128000]) {
    for (const elev of [5, 20, 90]) {
      const s = Math.sin(elev * DEG);
      near(ringSlantTransmission(r, s), Math.pow(1 - ringOpacityAt(r), 1 / s), 1e-12, `r ${r}, elevation ${elev}`);
    }
  }
  assert.equal(ringSlantTransmission(133589 + 100, 0.3), 1, 'no shadow through the Encke Gap');
  assert.ok(ringSlantTransmission(106200, Math.sin(20 * DEG)) < 1e-4, 'B ring core casts a black shadow');
  assert.ok(ringSlantTransmission(82000, Math.sin(20 * DEG)) > 0.6, 'C ring casts a faint shadow');
  near(ringTransmission(0.5, 0.25), Math.exp(-2), 1e-12, 'line-of-sight transmission');
});

// ---- scattering ----------------------------------------------------------------------------------------------------------

test('Chandrasekhar single-scattering formulas', () => {
  for (const [t, mu, mu0] of [[0.08, 0.34, 0.34], [0.5, 0.5, 0.2], [0.5, 0.2, 0.5], [3, 0.34, 0.5], [1.2, 0.9, 0.05], [0.01, 0.01, 0.7]]) {
    near(slabReflect(t, mu, mu0), (mu0 / (mu + mu0)) * (1 - Math.exp(-t / mu - t / mu0)), 1e-12, `reflect ${t} ${mu} ${mu0}`);
    const direct = mu === mu0 ? (t / mu) * Math.exp(-t / mu) : (mu0 / (mu - mu0)) * (Math.exp(-t / mu) - Math.exp(-t / mu0));
    near(slabTransmit(t, mu, mu0), direct, 1e-12, `transmit ${t} ${mu} ${mu0}`);
    assert.ok(slabReflect(t, mu, mu0) >= 0 && slabTransmit(t, mu, mu0) >= 0);
  }
  // continuous through mu = mu0
  near(slabTransmit(0.7, 0.3 + 1e-7, 0.3), slabTransmit(0.7, 0.3, 0.3), 1e-6, 'transmit at mu = mu0');
  // a very thin sheet scatters tau / mu either way; an opaque one reflects mu0 / (mu + mu0) and transmits nothing
  near(slabReflect(1e-5, 0.4, 0.3) / (1e-5 / 0.4), 1, 1e-3, 'thin reflection');
  near(slabTransmit(1e-5, 0.4, 0.3) / (1e-5 / 0.4), 1, 1e-3, 'thin transmission');
  near(slabReflect(50, 0.4, 0.3), 0.3 / 0.7, 1e-9, 'opaque reflection');
  assert.ok(slabTransmit(50, 0.4, 0.3) < 1e-30);
  // edge-on to the viewer nothing blows up
  assert.ok(Number.isFinite(slabReflect(1, 1e-9, 0.3)) && Number.isFinite(slabTransmit(1, 1e-9, 0.3)) && Number.isFinite(slabTransmit(1, 0.3, 1e-9)));
});

test('phase functions: normalised, backscattering particles with an opposition surge, forward-scattering dust', () => {
  const integral = (f) => { let s = 0; const n = 20000; for (let i = 0; i < n; i++) { const a = ((i + 0.5) / n) * Math.PI; s += f(a) * Math.sin(a); } return (s * Math.PI) / n / 2; };
  near(integral(phaseDust), 1, 1e-3, 'dust lobe normalisation');
  const big = integral(phaseBig);
  assert.ok(big > 1 && big < 1.02, `big-particle lobe normalisation (surge included): ${big}`);
  assert.ok(phaseBig(0) > 20 * phaseBig(150 * DEG), 'big particles scatter back');
  assert.ok(phaseBig(0) / phaseBig(2 * DEG) > 1.15 && phaseBig(0) / phaseBig(2 * DEG) < 1.6, 'modest opposition surge');
  assert.ok(phaseDust(175 * DEG) > 50 * phaseDust(30 * DEG), 'dust scatters forward');
  assert.ok(PHOTOMETRY.dustG > 0.5 && PHOTOMETRY.dustG < 0.95);
});

test('sunlit face follows the amount of material; the unlit face reverses it', () => {
  const mu = Math.sin(20 * DEG), mu0 = Math.sin(20 * DEG), alpha = 6 * DEG;
  const g = (r, lit, o = {}) => ringIOverF({ ...ringProfileAt(r), mu, mu0, alpha, lit, ...o })[1]; // green channel
  const bCore = 106200, aMid = 128000, cRing = 82000, division = 119200;
  // sunlit face, Hubble-like geometry: B about 0.5, A about 0.3, C and Cassini Division dim (published I/F)
  assert.ok(g(bCore, true) > 0.35 && g(bCore, true) < 0.65, `B ring I/F ${g(bCore, true)}`);
  assert.ok(g(aMid, true) > 0.2 && g(aMid, true) < 0.45, `A ring I/F ${g(aMid, true)}`);
  assert.ok(g(cRing, true) > 0.02 && g(cRing, true) < 0.1, `C ring I/F ${g(cRing, true)}`);
  assert.ok(g(bCore, true) > g(aMid, true) && g(aMid, true) > 3 * g(cRing, true) && g(aMid, true) > 3 * g(division, true));
  // unlit face: the dense B ring is dark, the thin C ring and Cassini Division glow
  assert.ok(g(bCore, false) < 0.002, `unlit B ring ${g(bCore, false)}`);
  assert.ok(g(cRing, false) > 20 * g(bCore, false) && g(division, false) > 20 * g(bCore, false));
  assert.ok(g(division, false) > g(113000, false) && g(cRing, false) > g(93000, false), 'thin rings beat every part of the B ring');
  // relative to its own reflection: a dense ring loses nearly everything, a thin one almost nothing
  assert.ok(g(bCore, false) / g(bCore, true) < 0.01);
  assert.ok(g(cRing, false) / g(cRing, true) > 0.5);
  assert.ok(g(division, false) / g(division, true) > 0.5);
  // the same with a plain grey ring of given optical depth (no dust, no wakes)
  const plain = (t, lit) => ringIOverF({ tau: t, albedo: [0.5, 0.5, 0.5], mu, mu0, alpha: 30 * DEG, lit })[0];
  assert.ok(plain(3, true) > 3 * plain(0.05, true));
  assert.ok(plain(3, false) < 0.02 * plain(3, true));
  assert.ok(plain(0.05, false) > 0.7 * plain(0.05, true));
  assert.ok(plain(0.05, false) > 10 * plain(3, false));
  // brightness on the unlit face peaks at a moderate optical depth
  assert.ok(plain(0.3, false) > plain(0.03, false) && plain(0.3, false) > plain(2, false));
});

test('the rings brighten when backlit, most where they are dusty', () => {
  const geom = { mu: Math.sin(15 * DEG), mu0: Math.sin(15.5 * DEG), lit: false };
  const at = (r, phaseDeg) => ringIOverF({ ...ringProfileAt(r), ...geom, alpha: phaseDeg * DEG })[1];
  for (const r of [82000, 119200, 135500, 140220, 73270]) assert.ok(at(r, 176) > 3 * at(r, 90), `backlit brightening at ${r} km`);
  // the F ring outshines everything; the Cassini Division and the outer A ring beat the middle of the A ring
  assert.ok(at(140220, 176) > 5 * at(119200, 176));
  assert.ok(at(119200, 176) > at(128000, 176) && at(135500, 176) > at(128000, 176));
  // the B ring stays dark
  assert.ok(at(106200, 176) < 0.001);
  // without dust there is no such brightening
  const noDust = (phaseDeg) => ringIOverF({ ...ringProfileAt(119200), dust: 0, ...geom, alpha: phaseDeg * DEG })[1];
  assert.ok(noDust(176) < noDust(90));
});

// ---- the plugin ----------------------------------------------------------------------------------------------------------

test('the plugin places a ring mesh from the item and hides it when it is too small', () => {
  const a = 60268 / AU_KM;
  const rings = createRings({});
  assert.equal(rings.name, 'rings');
  const group = new THREE.Group();
  // a body frame tilted against the scene axes
  const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.4, -0.2, 1.1)).elements;
  const frame = { x: [m[0], m[1], m[2]], y: [m[4], m[5], m[6]], z: [m[8], m[9], m[10]] };
  const rel = [0.002, -0.001, 0.0005];
  const item = {
    body: { id: 'saturn', color: '#e3d1a0' }, surface: { albedo: 0.499, terminator: 0.1, limbDarken: 0.45 },
    e: { rel, camDist: 10 * a, visible: true }, radiiAu: [a, a, 54364 / AU_KM], px: 100, disc: true, frame,
    sunDir: frame.z.map((v, k) => 0.94 * frame.x[k] + 0.342 * v), sunDist: 9.5,
  };
  const ctx = { items: new Map([['saturn', item], ['earth', { body: { id: 'earth' } }]]), maps: { info: () => null, get: () => null }, quality: { maxLevel: 2 }, group };
  // camera 10 radii away along the body's +y axis, 2 radii above the ring plane
  const camBody = [0, 10, 2];
  const camPos = new THREE.Vector3(...rel.map((v, k) => v + a * (frame.x[k] * camBody[0] + frame.y[k] * camBody[1] + frame.z[k] * camBody[2])));
  const fc = { jd: 2461396.5, camPos, pxPerRad: 1000, width: 1600, height: 900, look: 'scenic' };
  rings.update(fc, ctx);
  assert.equal(group.children.length, 1, 'one mesh, for Saturn only');
  const mesh = group.children[0];
  assert.ok(mesh.visible);
  assert.deepEqual(mesh.position.toArray(), rel);
  near(mesh.scale.x, RING_SYSTEMS.saturn.outerKm / AU_KM, 1e-12, 'true size');
  // the mesh's z axis is the planet's pole
  const pole = new THREE.Vector3(0, 0, 1).applyQuaternion(mesh.quaternion).toArray();
  pole.forEach((v, k) => near(v, frame.z[k], 1e-6, 'pole'));
  const u = mesh.material.uniforms;
  u.uCamPosObj.value.toArray().forEach((v, k) => near(v, camBody[k], 1e-4, 'camera in body axes'));
  near(u.uSunDirObj.value.z, 0.342, 1e-6, 'Sun elevation above the ring plane');
  near(u.uSunIrr.value, 1 / (9.5 * 9.5), 1e-12, 'sunlight');
  near(u.uProfMap.value.x * (RING_INNER_KM / 60268) + u.uProfMap.value.y, 0, 1e-9, 'profile coordinate at the inner edge');
  near(u.uProfMap.value.x * (RING_OUTER_KM / 60268) + u.uProfMap.value.y, 1, 1e-9, 'profile coordinate at the outer edge');
  assert.equal(u.uHasMap.value, 0);
  assert.equal(u.uFade.value, 1);
  // the made-up fine grooves are modest, and declared as illustrative
  assert.equal(u.uFine.value.x, FINE_STRUCTURE);
  assert.ok(FINE_STRUCTURE >= 0 && FINE_STRUCTURE <= 0.4 && /illustrative/.test(RING_ILLUSTRATIVE_NOTE));
  near(u.uFine.value.y, 60268, 1e-6, 'equatorial radius in km');
  assert.equal(mesh.material.depthWrite, false);
  assert.ok(mesh.material.transparent);
  // a ring map with its own radial range (full edition)
  const mapTex = new THREE.DataTexture(new Uint8Array(4 * 8), 8, 1);
  ctx.maps = { info: () => ({ innerKm: 74500, outerKm: 140220 }), get: () => mapTex };
  rings.update(fc, ctx);
  assert.equal(u.uHasMap.value, 1);
  assert.equal(u.uRingMap.value, mapTex);
  near(u.uMapMap.value.x * (74500 / 60268) + u.uMapMap.value.y, 0, 1e-9, 'map coordinate at its inner edge');
  near(u.uMapMap.value.x * (140220 / 60268) + u.uMapMap.value.y, 1, 1e-9, 'map coordinate at its outer edge');
  // far away: the rings are a couple of pixels, then nothing
  item.e.camDist = (RING_SYSTEMS.saturn.outerKm / AU_KM) * 1000 / (0.5 * (RING_MIN_PX[0] + RING_MIN_PX[1]));
  rings.update(fc, ctx);
  assert.ok(mesh.visible && u.uFade.value > 0.4 && u.uFade.value < 0.6, `fading in: ${u.uFade.value}`);
  item.e.camDist *= 10;
  rings.update(fc, ctx);
  assert.equal(mesh.visible, false);
  item.e.camDist = 10 * a;
  rings.update(fc, ctx);
  assert.ok(mesh.visible);
  rings.setVisible(false);
  assert.equal(mesh.visible, false);
  rings.setVisible(true);
  item.e.visible = false;
  rings.update(fc, ctx);
  assert.equal(mesh.visible, false, 'hidden with its planet');
});
