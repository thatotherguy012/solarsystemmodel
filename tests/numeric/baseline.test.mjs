// Regression test against the numbers of v0.3.0 (tests/fixtures/baseline-v0.3.0.json).
//
// Gate 0 of the scenic-edition brief: differences from the saved fixture must be limited to the repairs.
// Every allowed difference is listed in ALLOWED with its reason; anything else fails the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { takeSnapshot, diffSnapshots } from '../lib/snapshot.mjs';

const baseline = JSON.parse(readFileSync(new URL('../fixtures/baseline-v0.3.0.json', import.meta.url), 'utf8'));
const current = takeSnapshot();

/** Ids of the moons whose model changed (every catalog moon except Earth's Moon). */
const REPAIRED_MOONS = new Set(Object.entries(baseline.bodies).filter(([id, b]) => b.type === 'moon' && id !== 'moon').map(([id]) => id));
/** Ids of the 73 named asteroids, dwarf planets, centaurs, near-Earth objects and comets. */
const SMALL_TYPES = new Set(['dwarf', 'asteroid', 'trojan', 'centaur', 'neo', 'comet']);
const SMALL_BODIES = new Set(Object.entries(baseline.bodies).filter(([, b]) => SMALL_TYPES.has(b.type)).map(([id]) => id));

/**
 * Allowed differences. `match(path)` selects leaves; `ok(a, b, path)` (optional) bounds the size of the change.
 * Rules are added by the commit that makes the repair, so an empty list means "nothing may differ".
 */
export const ALLOWED = [
  // Task 0.4: seven dwarf planets had sizes guessed from brightness with a 10% reflectivity; they now use measured
  // sizes (sources in scripts/fetch-data.mjs).
  { name: 'measured dwarf-planet sizes (task 0.4)', match: (p) => /^\/bodies\/(eris|makemake|haumea|gonggong|quaoar|sedna|orcus)\/radiusKm$/.test(p), ok: (x, y) => y < x && y > 400 && y < 1200 },
  // Task 0.3: every moon except Earth's Moon moved from year-2000 osculating elements to a long-term mean orbit
  // fitted to JPL Horizons, so its position and velocity differ at every date (that is the repair).
  { name: 'moon positions (task 0.3)', match: (p) => { const m = p.match(/^\/positions\/[^/]+\/([^/]+)\/[rv]\/\d$/); return !!m && REPAIRED_MOONS.has(m[1]); } },
  // The small bodies: each followed one fixed ellipse; each now follows its orbit from JPL Horizons over 1900 to 2300
  // (docs/BUILD-LOG.md, "Small bodies"), so its position and velocity differ at every date (that is the repair).
  { name: 'positions of the 73 small bodies', match: (p) => { const m = p.match(/^\/positions\/[^/]+\/([^/]+)\/[rv]\/\d$/); return !!m && SMALL_BODIES.has(m[1]); } },
  // What the example scenario has at a small body, in 2027, when the old ellipses were still nearly right: the camp on
  // Vesta (up to 0.0008 AU), and Ardent's second leg, Mars to Ceres (its end 0.00025 AU away, so its length, engine
  // figures and path change in the fourth or fifth figure). Its dates do not change.
  { name: 'example: the camp on Vesta', match: (p) => /^\/example\/objects\/ex-vesta\/positions\/[^/]+\/\d$/.test(p), ok: (x, y) => Math.abs(x - y) < 0.001 },
  { name: "example: Ardent's leg to Ceres, positions", match: (p) => /^\/example\/objects\/ex-ardent\/(positions\/t\+(40|100|300)|legs\/1\/P1)\/\d$/.test(p), ok: (x, y) => Math.abs(x - y) < 0.002 },
  { name: "example: Ardent's leg to Ceres, figures", match: (p) => /^\/example\/objects\/ex-ardent\/legs\/1\/(distanceAu|accelAuDay2|vPeakAuDay|dvAuDay|audit\/\w+)$/.test(p), ok: (x, y) => Math.abs(x - y) < 0.001 * Math.abs(x) },
  // Task 0.2: equatorialPlane() now uses the time-dependent IAU pole (full model at the date) instead of the
  // catalog's constant terms. Measured change of direction at 2026-12-22: Mars 1.58 deg (the fault in the brief),
  // Moon 3.05 (18.6-year precession of the lunar pole), Neptune 0.51, Earth 0.15 (26 years of precession),
  // Mercury / Jupiter / Saturn under 0.005, Sun / Venus / Uranus / Pluto none.
  {
    name: 'time-dependent poles (task 0.2)',
    match: (p) => /^\/poles\/[^/]+\/\d$/.test(p),
    ok: (x, y, p) => Math.abs(x - y) <= Math.sin((POLE_BOUND_DEG[p.split('/')[2]] ?? 0.01) * Math.PI / 180),
  },
  // Task 0.2: bodies that had no pole in v0.3.0 now have one (IAU model, or a published pole for Haumea).
  { name: 'poles for bodies that had none (task 0.2)', match: (p) => /^\/poles\/[^/]+$/.test(p), ok: (x, y) => x === '(missing)' && y === '(present)' },
];
/** Largest allowed change of a pole direction, degrees (see above). */
const POLE_BOUND_DEG = { mars: 1.7, moon: 3.2, neptune: 0.6, earth: 0.2 };

test('snapshot matches the v0.3.0 baseline except for the listed repairs', () => {
  const { takenFrom, takenAt, ...ref } = baseline;
  const diffs = diffSnapshots(ref, current);
  const counts = new Map();
  const unexpected = [];
  for (const d of diffs) {
    const rule = ALLOWED.find((r) => r.match(d.path));
    if (!rule) { unexpected.push(d); continue; }
    if (rule.ok && !rule.ok(d.a, d.b, d.path)) { unexpected.push({ ...d, rule: `${rule.name}: outside its bound` }); continue; }
    counts.set(rule.name, (counts.get(rule.name) ?? 0) + 1);
  }
  for (const [name, n] of counts) console.log(`  allowed: ${name}: ${n} value(s) differ`);
  if (!counts.size) console.log('  identical to the baseline');
  assert.equal(unexpected.length, 0,
    `${unexpected.length} unexpected difference(s) from v0.3.0, first ones:\n` +
    unexpected.slice(0, 25).map((d) => `  ${d.path}: ${JSON.stringify(d.a)} -> ${JSON.stringify(d.b)}${d.rule ? ` [${d.rule}]` : ''}`).join('\n'));
});

test('the baseline covers what the brief asks for', () => {
  assert.equal(Object.keys(baseline.positions).length, 5, 'five dates');
  for (const id of ['mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'moon', 'ceres', 'halley', 'eris']) {
    assert.ok(baseline.positions['2026-12-22'][id], `position of ${id}`);
  }
  const legs = Object.values(baseline.example.objects).flatMap((o) => o.legs ?? []);
  assert.equal(legs.length, 4, 'every leg of the example scenario');
  assert.equal(baseline.porkchop.vinfDep.length, baseline.porkchop.nx * baseline.porkchop.ny, 'one launch-window grid');
  assert.ok(REPAIRED_MOONS.size >= 28, 'moons are in the baseline too, so their repair is visible');
  assert.equal(SMALL_BODIES.size, 73, 'and the small bodies');
});
