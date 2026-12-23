// Makes the table of trips that tests/numeric/trip-table.test.mjs compares the tool's answers with.
//
//   node scripts/make-trip-table.mjs <folder with a checkout of the build to take the answers from> [table]
//
// The table in the repository (tests/fixtures/trips-2a2d369.json) was made from commit 2a2d369, the build before
// undo: every figure in it is what that build worked out. To make it again: check that commit out into a folder of
// its own (git worktree, or git archive 2a2d369 | tar -x -C <folder>) and run this with that folder. The trips are
// those already in the table (their keys and groups are kept); only the answers are worked out afresh.
//
// Why it exists (round-4 review, 2026-12-23): a first version of undo's "work limit" and a softened pull inside the
// Sun silently changed the arrival dates of trips that had been worked out before. No trip that the earlier build
// solved may come out differently, to the last bit.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tripJob } from '../tests/lib/trip-job.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = process.argv[2];
const file = process.argv[3] ?? path.join(here, '..', 'tests', 'fixtures', 'trips-2a2d369.json');
if (!root) { console.error('Give the folder of the build to take the answers from.'); process.exit(1); }
const im = (p) => import(pathToFileURL(path.join(root, p)).href);
(await im('tests/lib/pretend-browser.mjs')).installPretendBrowser();
const { buildCatalog } = await im('src/data/catalog.js');
(await im('src/sim/ephemeris.js')).initEphemeris(buildCatalog());
const M = { C: await im('src/sim/custom.js'), TR: await im('src/sim/trajectory.js'), planCourse: (await im('src/sim/commands.js')).planCourse, civilToJd: (await im('src/astro/time.js')).civilToJd };

const table = JSON.parse(fs.readFileSync(file, 'utf8'));
let n = 0;
for (const [key, row] of Object.entries(table.trips)) {
  table.trips[key] = { group: row.group, ...tripJob(key, M) };
  if (++n % 20 === 0) console.log(`${n} of ${Object.keys(table.trips).length}`);
}
fs.writeFileSync(file, `${JSON.stringify(table, null, 1)}\n`);
console.log(`${n} trips written to ${file}`);
