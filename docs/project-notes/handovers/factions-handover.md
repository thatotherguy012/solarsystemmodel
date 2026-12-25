# Factions and fleets: hand-over

Written 2026-12-24 by the session that built job 2, updated 2026-12-25 after the review's fixes. How it hangs together is in the repository: `DESIGN.md`, last section
("Factions and fleets"); decisions and test results are in `docs/BUILD-LOG.md` under the same heading; the fields in a saved
scenario are in `README.md` under "Scenario JSON format". The design it was built from is `factions-and-fleets-design.md` beside this file.

## For job 3: one line in `src/sim/storyRules.js` (I was told not to touch that file)

`contentKey(doc)` says when a story counts as changed. It covers the name, the objects and the events, not the list of factions.
So with a story file in use, **a new faction with nothing in it, a new name, a new colour or new notes of a faction** change nothing the fingerprint
covers: the version count does not go up. It is saved in the browser within a few seconds. The file gets it as it gets a move of the clock or the
view: within a minute, or when the page is put aside, but as the same version. The danger is small and real: two copies of a story that
differ only in the names of factions carry the same version and fingerprint, so the tool takes them for the same story
and asks nothing. Put something in a faction or take it out, and it does count (that is a field of the object).

Change the last line of `contentKey` to:

    return stable([doc.name ?? '', doc.objects ?? [], doc.events ?? [], ...(doc.factions?.length ? [doc.factions] : [])]);

The list is left out when it is empty, so the fingerprint of every story without factions stays what it is today, and no
file of his is suddenly "a different version". Stories with factions saved by this build get a new fingerprint
once: the first save after the change counts one version up. Test to add: a rename of a faction counts one version up and is
written to the file; a story without factions keeps its fingerprint.

Also for the story file: `keepBefore(text, why)` in `storyFile.js` is what the notice before the first factions uses (`src/ui/groupNotices.js`).
And a story file that an older version of the tool has written holds no factions; they come back only where the browser has its own
record (`ssm.scenario.v1.factions`). If the file is opened on another computer, they are gone. The earlier copies hold them.

## New with the review's fixes (2026-12-25)

- `Open a story file…` (`storyFileUi.js`, not to be touched by me) does not offer to put factions back, as Import now does. The line for it, once the file has been
  read: `recoverFactions(doc, scenario)` from `src/sim/factions.js` gives `{ scenario, report }` or null; the wording is in `src/ui/modals/importExport.js`.
- `validateScenario` now also reports damaged faction data in `errors`. In `storyFileUi.js` that shows as "things in this file cannot be read", and the file is not
  written to until he says so: that is meant.
- A stop at a fleet may carry `atWorld: true` (see README, "Scenario JSON format"). It is part of an object, so the fingerprint covers it.
- `laterPlans` returns `{ text, from }` or null, no longer a text. `takeFleetNews` has `ended` too.
- Never ask `fleetAt` or `stayAt` for what is shown: they do not look at whether the fleet exists. `memberAt(o, jd, ctx)` and `groupsNow(state)` do.
- Names in the view: give an item a `shift` (see `customObjects.js`) and `labels.js` moves it aside or counts it.

## Things to know when changing it

- Ships in a fleet are not drawn and have no bar of their own; ask `groupsNow(state)` (`src/sim/fleets.js`) for `carrierOf(id)`, `fleetOf(id)`,
  `colorOf(id)`. Never read `o.color` for something on screen: it is the thing's own colour, not its faction's.
- `ctx.version` goes up with every change; `ctx.motionVersion` only when something can move otherwise. Anything worked out
  from routes should be kept under the second.
- The filter (`store.filter`) is no part of the story: not saved, not undone. Ask `filterOf(state)` for `object(id)`, `event(e)`, `trip(t)`.
- A piled name has an id like `pile|…` (`readPileId` in `src/scene/customObjects.js`). `app.pick` and the hover turn it into the world it stands
  at where one place is wanted.
- The war for tests and measurements is `tests/lib/war.mjs`: 5 factions, 14 fleets, 143 ships, 12 places, 41 events.

## For whoever looks at saving next

A page opened from disk, in a brand-new browser profile on a busy computer, is sometimes handed an EMPTY store after a reload (Chrome; 27 of 232 tries with
the build of `b664902`, 37 of 232 with this one; 15 and 12 of 92 in the longest single comparison). Nothing the page had written was there. The time the page
had been open (2.5 to 9 seconds) made no difference. Looked at since (2026-12-25): in a profile that has been USED BEFORE, in Edge, it did not happen in 30 tries with either version, neither after a reload nor after closing and opening again; in new profiles it also happens when they are kept on disk (7 and 6 of 32). So it is the tests' new profiles, not the owner's. It explains the click-through tests that fail now and then after
a reload (see also `story-file-b3-test-note.md`). The files `older-*.txt` beside this one are the round trips through the six older builds.
