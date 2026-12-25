# Scenario file ("save to a file"): hand-over. PARKED 2026-12-25, switched off in what is delivered

Rewritten 2026-12-25 by the session "Keep the story in a file on disk" after the round-3 rebuild was brought into the
repository. It replaces the note of 2026-12-23 (which described `a42852f`, the version the second review took apart).
Plain facts for whoever reviews or works on it next. The long running notes of the rebuild are in
`story-file-round3-design.md` and `story-file-round3-scratch-state.md`; the account for the owner is the build-log
section "The scenario file, rebuil## State

**Parked by the coordinator on 2026-12-25, unfinished, switched OFF in both delivered editions.**
`standalone/SolarSystem.html` is built with `--no-story-file` (and so is the full edition the owner opens).
`npm run dev` and `npm run build:standalone` WITHOUT `-- --no-story-file` have the feature on: whoever rebuilds the
light edition must add the switch.

Pushed to `scenic-edition` after `dc3dcaf`: `c12bd67` (rules, engine, `scenario.js`, interface, Help, unit and
click-through tests), `679d7c3` (the random tester), `aba37d7` (README), `05435ad` (light edition, then still with
the feature on), then `320b4e6` (the seven fixes the tester forced, with unit tests), `ceb5420` (README and build log saying the
feature is unfinished and off), `659975f` (the light edition rebuilt with `--no-story-file`). The branch head is `659975f`.
On it: validation exit 0; 546 unit tests pass; the from-disk click-through group 226 passed; `npm run test:real` against a
full edition built with `--no-story-file` outside the project 12 passed, 1 skipped on purpose.

Why parked: the random tester kept finding a new rare kind of fault about once in 25,000 fresh sequences. Seven
were real and are fixed, each with a unit test (`tests/numeric/story-file-round3-rules.test.mjs`, "rule 7" and the
last seven tests). Still reported: three kinds around Undo (two are a matter of how the tester counts versions; the
third, seed 4010008, is an Undo lost when the browser hands back older storage, not fixed), and one kind in seeds
4,075,000 to 4,079,999 that was never looked at (the run was stopped). No long run was made after the last two fixes
(the overdue look, the answer that waited). The build-log section "The scenario file, rebuilt after the second review,
and parked" has the whole list, with seeds and steps. Logs of the runs: this session's scratch folder
`builder-scratch\fuzz-final` (may be cleared by a reboot); helper
scripts there in `fz\` (`shrunk.mjs` shortens a failing sequence, `verify-lost.mjs` checks a "lost" report against content).

To go on, if the owner wants it: run `node tests/lib/story-fuzz/cli.mjs --seeds 25000 --from 4075000 --shrink 2`
(about 45 minutes on one core) to see the kind that was not looked at; then fresh ranges until one of 200,000 is clean;
then the three 20,000 runs from seed 1 again; then the dev and full click-through groups and `npm run test:real` with
the feature on (last run on `c12bd67`); then the check by hand of the real Save dialog.

coordinator's decision after the review.

## The word

Everything a person reads says "scenario" ("scenario file", "Open a scenario file…"). Source names were left:
`storyFile.js`, `storyRules.js`, `storyFileUi.js`, `STORY_FILE_ON`, `--no-story-file`, `#story-file-chip`,
`"story": { id, rev, past, example }` in the document, database `ssm-story`.

## What exists

- `src/sim/storyRules.js`: the rules, no browser in them. `decideFile` (what a read of the file means for a write),
  `judgeTabs`, `contentKey`/`fingerprint` (version 2, prefix "2."; `contentKeyV1` for bases recorded earlier),
  `versionKey` ("rev:d"), `dayCopyVerdict`, `planCopies` (by running number), `shortName`.
- `src/sim/storyFile.js`: the engine. One function `run(intent)` is the only way to the file: gate, read now,
  `decideFile`, keep first, write through `fileAccess.openWrite` (re-read before `close()`), read back. "Saved" is
  derived (`derive`, `isInStep`); a write whose close does not come back is "in doubt". State: `storyFile.get()`.
  It looks at the file on coming back to the tab, once a minute while in view (`LOOK_GAP_MS`), before every write
  and on "Try again".
- `src/sim/scenario.js` (shared file): the tag, counter and `past` of a scenario, `fileBase`, `fileTried`, what is
  carried through (`aside`, `extra`, `viewExtra`; `notShown` are the plain sentences for it), `storyEpoch`,
  `hasBeen`, `isExample`.
- `src/sim/fileAccess.js`: the browser's file functions and IndexedDB behind one interface; `STORY_FILE_ON`.
- `src/ui/storyFileUi.js`, `src/styles-story-file.css`: the label (`#story-file-chip` in `#story-file-slot`, after
  `#scenario-name`), the line (`#story-line`), every dialog. `app.storyFile` is its API for other dialogs:
  `beforeReplacing(label)`, `behindFirst()`, `await fileSentence()`, `supported()`, `off`, `state()`.
- `src/ui/modals/importExport.js` (shared): New, the example and Import call `aboutToReplace(app)` first.

## Tests

- Unit: `tests/numeric/story-file.test.mjs` (rules), `story-file-engine.test.mjs`, `story-file-round3-blockers`,
  `-majors`, `-rules` (the second review's findings and the twelve rules), on `tests/lib/pretend-browser.mjs` through
  `tests/lib/story-harness.mjs`.
- The random tester (another author's): `tests/lib/story-fuzz/` as received; `tab-round3.mjs` is its model of the
  interface and the only file that follows the engine. In the unit suite: `story-file-fuzz.test.mjs` (fixed 1,000
  sequences, about 100 s on one core) and `story-file-fuzz-selftest.test.mjs`.
  More: `node tests/lib/story-fuzz/cli.mjs --seeds 20000 [--from N] [--no-faults] [--picker-empties]`;
  one sequence told step by step: `--seed N`. It ends with code 1 when a rule was broken.
- Click-through: `tests/e2e/story-file.spec.js` (40 tests), `tests/e2e/story-promises.spec.js` (P1 to P14, one per
  promise of the tester's model; each was shown to fail with a deliberate fault in the interface),
  `tests/e2e/full-story-file.spec.js`, `tests/e2e/no-story-file.spec.js`, and the scenario-file case in
  `tests/real/real-full.spec.js`. Shared helpers: `tests/e2e/story-helpers.js` (`saveToFile` clicks through the
  message before the Save dialog; `withStoryFile`, `comeBack`, `refusingCopies`, …).
- `reloadApp` in `tests/e2e/helpers.js` is now the steady one (a mark in the storage, the storage carried across in
  `window.name`, put back only when the mark is gone). It prints "[the test's world] …" when the test browser lost
  its storage; in the final runs that happened once in the group from the source (dev), twice in the group from disk and never
  in the full-edition group; it was put back each time and every test passed.

## What was proved, and what was not

See the build log. In short: validation, the unit suite, the tester (figures in the build log), the three
click-through groups in headless Chrome, `npm run test:real` in headless Edge against two full editions built outside
the project (feature on: 13 passed; off: 12 passed, 1 skipped on purpose). NOT proved: the real Save dialog (S1 is
designed for "it empties an existing file"), Edge's real permission question, a real disk, a real hung write, a real
sync tool; Edge and Firefox click-through rounds were not run.

## Open points and follow-ups (none of them loses a scenario)

- "Open a scenario file…" does not offer to put back factions that an older copy of the tool dropped (Import does;
  the browser's own copy does it by itself). The engine would have to treat the put-back as a change made here.
- A browser that hands the page an OLDER storage (not an empty one) is shown as it is. With a scenario file the
  question "Two versions" catches it. Without a file, the day's copy among the earlier copies may be newer than what
  the storage holds, and nothing says so. A notice on opening ("the latest copy kept is newer than what this browser
  holds") would close that.
- The light edition is at 2,977,403 bytes of 3,000,000. What could come out if room is needed: the Help text for
  the build without the feature (it is in every build, about 3 KB), the reading of fingerprints of the first version
  (`contentKeyV1`, needed only for scenarios last saved by `a42852f` or earlier), and some of the longer sentences.
- The build script's last line now reads "scenario file: ON" / "scenario file: OFF" (it was "story file: …").
