# Project notes

Working records from the building of the Scenic edition and what followed it (22 to 25 December 2026). They are kept
here so that nothing about how the tool came to be as it is exists only on one computer. The tool's own account of
itself is in `README.md`, `DESIGN.md` and `docs/BUILD-LOG.md`; start there. These notes are the raw material behind it.

Local folder names have been replaced by short words: `repository` is this repository, `project-folder` the folder
around it, `coordinator-scratch` and `builder-scratch` were temporary working folders that no longer exist, and
`handovers` is the folder of this name here. Evidence files named in the reviews (scripts, logs, pictures) lived in
those temporary folders and were not kept.

## What is here

- `work-queue.md`: how the last three jobs were run one after the other, and where each ended.
- `reviews/`: what the independent reviewers proved wrong, and what each fix had to guarantee, in the order it
  happened.
  1. Save-to-file, first review.
  2. Save-to-file, second review, and the change of method that followed.
  3. The random tester for save-to-file, and what it found by itself.
  4. The random tester, version 2, with the audit of the builder's changes to it.
  5. Undo and safe deleting, first review (two lists in one file).
  6. Undo and safe deleting, the final fix list.
  7. Layout A and the new timeline, the fix list.
  8. Factions and fleets, the fix list.
- `handovers/`: the builders' own design notes and hand-over notes: factions and fleets, layout A, undo and safe
  deleting, the upgrade message, and save-to-file through its three rounds.
- `design/`: the mock-ups the owner chose from (layout A is the top right tile of the numbered pictures), the second
  round with factions, fleets and the folding timeline, pictures of the layout as built, and the prototypes
  (`prototype/round1`, `prototype/round2`, with `DESIGN-NOTES.md`). The prototypes were laid over a built page and are
  a record of the intended look, not code the tool uses.

## State at the end of this work

- Delivered, each reviewed once and fixed: small bodies that follow NASA JPL with an upgrade of older saved trips;
  undo, redo and safe deleting; layout A with the new timeline; factions, fleets and attached fleets.
- Save-to-file (the "scenario file") is in the code but not finished, and is switched off in both editions as
  delivered (`--no-story-file`). Its random tester (`tests/lib/story-fuzz`) still finds four rare kinds of fault on
  fresh sequences; `README.md` and `docs/BUILD-LOG.md` say which. It has not had its final review.
- Known and not fixed: a ship chasing another whose target is redirected keeps a wrong stored arrival date; a few
  extreme trips make the page pause for seconds while they are worked out; a ship leaving another ship (not a fleet)
  parked at a planet is not treated as leaving that planet.
- The full edition's surface maps are deliberately not in this repository. `npm run maps` downloads and prepares them
  again; `docs/MAP-CREDITS.md` lists their sources.

## What is not in this repository, and how to get it back

| What | Where it lives | How to get it back |
|---|---|---|
| The full edition's packed maps (about 190 MB) | `full-edition/maps/` on the owner's disk | `npm run maps` (a download of about 5 GB of originals), then `npm run build:full` |
| The full edition's page, `full-edition/SolarSystem.html` | built, not stored | see the command below |
| Installed packages, `node_modules/` | built, not stored | `npm install` |
| Saved answers from NASA JPL Horizons, `.cache/horizons/` | fetched, not stored | the `fetch-*` scripts in `scripts/` fetch them again when an orbit is refitted |
| Firefox for the click-through tests | downloaded, not stored | `npx playwright install firefox` |
| The owner's own scenario | the browser's storage on the owner's computer | in the tool: the scenario's menu, "Download a copy (export .json)" |

To build the two editions as delivered, with save-to-file switched off:

```
node scripts/build-edition.mjs --edition light --out standalone --no-story-file
node scripts/build-edition.mjs --edition full --out full-edition --no-story-file
```

The second command needs `full-edition/maps/` to hold the packed maps already; it never empties that folder. Plain
`npm run build:standalone` and `npm run build:full` build with save-to-file switched on, which is not the delivered
state.
