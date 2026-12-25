# Upgrade message: how to hand it an old text (for the story-file session)

`src/ui/modals/moonNotice.js`:

    showMoonNotice(app, { ...report, original: { text, label, fileName } })

- `report`: as now (what `migrateScenario` returned, plus `source: 'import'`).
- `text`: the original, exactly as read from the file. "Download the old copy" hands over these very characters.
- `label`: finishes the sentence "Download the old copy gives you ...", for example
  `the file “Book 2.solarsystem.json” as it was before it was opened here`. Plain text; it is escaped.
- `fileName` (optional): otherwise `<story name>-before-position-correction.json`.
- Without `original`: an autosave offers the browser's stored copy, an import offers no copy (as before).

`storyFile.js` (`replaceStoryNow`) builds the report itself, so `original` can be added there; `storyFileUi.js` passes the
report on unchanged. A click-through test shows the call: `tests/e2e/saved-work.spec.js`, "hands over whatever text"
(through `window.__ssm.showUpgradeMessage`, only with `?test=1`).

New fields inside `changes`, `kept`, `moved` and `events` are described at `migrateScenario`; code that copies those lists
over whole, as `storyFile.js` and `importExport.js` do, needs no change.

Two labels in `storyFile.js` (lines 354 and 592: "... before the positions in it were corrected") name a copy that gives the
new dates again when it is opened. The upgrade message says so; the list of earlier copies and its question do not yet.

`tests/fixtures/old-stories.json` holds three stories really saved by older builds.

# 2026-12-23: stops put right, for the story-file session

`migrateScenario(scenario)` now also returns `migrated: true` with `from: 3` for a story that an earlier version upgraded with
squeezed stops (it looks at the texts kept in the browser by itself). Nothing in `storyFile.js`, `storyFileUi.js` or
`importExport.js` has to change for that to work: opening a file, going back to a copy and importing all pass through it, and
with a file in use the repair goes into the file without a question (tried with the pretend disk).

Wording that no longer fits everywhere, in files I did not touch:

1. `README.md`, "Three optional top-level fields say which version of a story a document is": there are four. Suggested, after
   the `"ephemeris": 3` clause: `"upgrade": 2` (which edition of the upgrade's rules the story has been through; without it, a
   story upgraded before 2026-12-23 is checked once for stops that were shortened by mistake).
2. `storyFileUi.js`, the question before opening a file (`p.older`): "This file was saved before the positions of moons, asteroids
   and comets were corrected." For a file with squeezed stops that is not so. `migrateScenario(...).from === 3` tells the two
   apart; suggested: "An earlier version of this tool had shortened some stops in this story by mistake. They are put right
   when it is opened, and the file is then rewritten."
3. `storyFile.js`, the label "As it was saved, before the positions in it were corrected (a record ...)": the same, when the repair
   is what changed the story.
4. Help could name the new menu item: Scenario, "What the last upgrade changed…".

Also note: `tests/numeric/story-file-engine.test.mjs` and `tests/e2e/story-file.spec.js` each got one word (`'upgrade'` in the list of
document fields).
