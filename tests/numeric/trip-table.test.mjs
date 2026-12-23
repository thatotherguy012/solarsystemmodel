// No trip that the tool had worked out before may come out differently.
//
// The hostile review of 2026-12-23 found that the first version of undo's safety net had changed trips: a limit on the
// work one trip may ask for (300,000 evaluations of gravity) cut off gentle torch trips and long coasts that the build
// before had solved, and gave them their rougher solution with other dates, without a word (Earth to Pluto at
// 0.0007 g arrived 229 days earlier; a 145-year coast to Eris lost its solution); and a softened pull inside the Sun
// moved the arrival of trips whose path passes through it by 25 to 340 days. A saved story must keep its dates.
//
// This compares the build in hand with a table made from the build before undo, commit 2a2d369
// (tests/fixtures/trips-2a2d369.json; scripts/make-trip-table.mjs makes it, with the same function that is used
// here, tests/lib/trip-job.mjs). The table holds all 83 trips that the first version had changed, of the reviewer's
// 1,392 (the 37 lost to the limit, the 41 whose path goes through the Sun, 2 solved differently, 3 that differed in
// rounding only), and a sample of 61 of the others. Every figure must be the same to the last bit: duration,
// arrival, whether it was solved and refined, the miss at the end, the iterations and steps taken, the ship's
// position half way, and the delta-v or the velocity at departure. Runs offline; about a minute and a half.
//   node --test tests/numeric/trip-table.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installPretendBrowser } from '../lib/pretend-browser.mjs';
import { tripJob } from '../lib/trip-job.mjs';

installPretendBrowser();
const { buildCatalog } = await import('../../src/data/catalog.js');
const { initEphemeris } = await import('../../src/sim/ephemeris.js');
const C = await import('../../src/sim/custom.js');
const TR = await import('../../src/sim/trajectory.js');
const { planCourse } = await import('../../src/sim/commands.js');
const { civilToJd, formatJd } = await import('../../src/astro/time.js');
initEphemeris(buildCatalog());
const M = { C, TR, planCourse, civilToJd };

const table = JSON.parse(fs.readFileSync(new URL('../fixtures/trips-2a2d369.json', import.meta.url), 'utf8'));
const rows = Object.entries(table.trips);
const groupOf = (name) => rows.filter(([, r]) => r.group === name);

test('the table is the one the review asked for', () => {
  assert.equal(rows.length, 144);
  assert.equal(groupOf('lost to the first work limit').length, 37);
  assert.equal(groupOf('path through the Sun').length, 41);
  assert.equal(groupOf('solved differently by the first version').length, 2);
  assert.equal(groupOf('rounding only in the first version').length, 3);
  assert.equal(groupOf('sample').length, 61);
  // the generation ship: a coast from Earth to Eris, 144.6 years, solved with the pull of the planets
  const eris = table.trips['coast earth-eris auto 2187'];
  assert.equal(eris.group, 'lost to the first work limit');
  assert.equal(eris.ok, true);
  assert.ok(Math.abs(eris.T / 365.25 - 144.6) < 0.05);
  assert.ok(eris.miss * 149597870.7 < 5, 'it reached Eris to within a few km');
});

for (const group of ['lost to the first work limit', 'path through the Sun', 'solved differently by the first version', 'rounding only in the first version', 'sample']) {
  test(`every trip comes out as the build before worked it out: ${group} (${groupOf(group).length} trips)`, () => {
    let most = 0;
    for (const [key, row] of groupOf(group)) {
      const { group: _g, ...was } = row;
      const now = tripJob(key, M);
      const when = (r) => (Number.isFinite(r.arr) ? formatJd(r.arr) : '—');
      assert.deepEqual(now, was, `${key}: it arrived ${when(was)} and was ${was.ok ? 'solved' : 'not solved'}; now it arrives ${when(now)} and is ${now.ok ? 'solved' : `not solved (${now.fail ?? now.err ?? now.no})`}`);
      most = Math.max(most, now.steps ?? 0);
    }
    assert.ok(most >= 0);
  });
}

test('no honest trip comes anywhere near the limit on work', () => {
  // The heaviest of the reviewer's 1,392 trips (a 300-year coast from Earth to Neptune) asks for about 3.3 million
  // evaluations of gravity. The limit is a last net thirty times above that; runs that cannot end are stopped by
  // their causes (src/astro/nbody.js integrate), not by it.
  assert.equal(TR.JOB_WORK_LIMIT, 100_000_000);
  const o = { id: 's', name: 'S', type: 'ship', drive: { kind: 'coast' }, motion: { kind: 'colocated', parent: 'earth' } };
  const plan = planCourse(o, { ref: 'neptune' }, { mode: 'rendezvous', durationDays: 300 * 365.25 }, civilToJd(2026, 3, 14), C.createContext([o]));
  const o2 = { ...o, motion: plan.apply(true) };
  const leg = C.legData(o2, 0, C.createContext([o2]));
  const job = TR.computeTrajectoryNow('ballistic', leg.nbodyParams);
  assert.ok(job.work > 1_000_000 && job.work < TR.JOB_WORK_LIMIT / 20, `it asked for ${job.work} evaluations`);
  assert.notEqual(job.workLimit, true);
});
