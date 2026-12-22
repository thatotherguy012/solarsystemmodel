// Write the numeric regression fixture (tests/fixtures/baseline-v0.3.0.json) from the code as it is now.
// The committed fixture was taken at commit 372c3be (v0.3.0), before the Stage 0 repairs, and must not be
// regenerated casually: run with --force only when a deliberate, documented change of the reference is wanted.
import { existsSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { takeSnapshot } from '../tests/lib/snapshot.mjs';

const out = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'tests', 'fixtures', 'baseline-v0.3.0.json');
if (existsSync(out) && !process.argv.includes('--force')) {
  console.error(`${out} already exists. It is the v0.3.0 reference; pass --force to overwrite it.`);
  process.exit(1);
}
const snap = takeSnapshot();
writeFileSync(out, JSON.stringify({ takenFrom: 'commit 372c3be (v0.3.0)', takenAt: new Date().toISOString(), ...snap }) + '\n');
const n = Object.keys(snap.bodies).length;
console.log(`Wrote ${out}: ${n} bodies x ${Object.keys(snap.positions).length} dates, ${Object.keys(snap.example.objects).length} example objects, ${snap.porkchop.nx}x${snap.porkchop.ny} porkchop grid.`);
