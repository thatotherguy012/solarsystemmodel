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

/**
 * Allowed differences. `match(path)` selects leaves; `ok(a, b, path)` (optional) bounds the size of the change.
 * Rules are added by the commit that makes the repair, so an empty list means "nothing may differ".
 */
export const ALLOWED = [];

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
});
