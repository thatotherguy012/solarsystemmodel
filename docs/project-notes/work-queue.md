# Work queue for the solar system tool

**The queue is closed (2026-12-25).** Jobs 1 and 2 are done and in the launcher; job 3 is parked with save-to-file switched off. Nothing is running. The regular check has been removed.

Kept by the coordinating chat. the owner asked on 2026-12-24 that the jobs be queued so that each starts when the one before
is finished, without input from him. This file is the queue; the coordinating chat follows it and updates the
"State" lines.

## Rules that hold for every job
- **One job at a time on this PC.** One builder, or one reviewer, or one test run; never two together.
- **No visible windows.** Everything runs headless. Anything that would show a window waits for the owner's word.
- **Each job goes through the same five steps**, and the next job starts only when the fifth is done:
  1. A builder session builds it and pushes it to the `scenic-edition` branch on GitHub.
  2. The coordinating chat checks it (the accuracy scripts, the unit tests, the real build in Edge at the owner's screen
     settings, and a look at the pictures) and rebuilds the launcher's full edition from it, with save-to-file off.
  3. One hostile reviewer attacks it. One reviewer, one round.
  4. The builder fixes what the reviewer proved, in one pass, with a test for each fix. No second review.
  5. The coordinating chat checks again and rebuilds the launcher.
- **The queue stops and waits for the owner only if** a check in step 2 or 5 fails in a way the builder cannot cure, a job
  would lose saved work, or something needs a visible window. Otherwise it moves on by itself.
- A check runs by itself at 13 and 43 minutes past each hour and moves the queue on when a step has finished.
- **If the Claude app is closed or restarts, the queue pauses** until the app is open again; it is then picked up
  from this file.
- The branch is never merged into `main`, never force-pushed, and no map files are uploaded.

## Job 1. Layout A and the new timeline
The picture fills the window; the object list and the inspector become sheets that open and tuck away; a slim timeline
with trips as bars, named events, previous and next event, and measuring a gap.
- Builder: session "Layout A and the new timeline" (`local_9b640286-aed6-40bb-b406-7578d0b90d15`).
- State: DONE on 2026-12-24. Built, reviewed once, its 19 findings fixed (commit `b664902`), checked, and in the launcher.

## Job 2. Factions and fleets
Objects grouped by faction, with a faction panel the owner can edit; fleets that hold ships and remember when each joined
and left; fleets that can be attached to travel together while staying separate; faction colours; events that can
belong to a faction and a place; one filter for the list, the view and the timeline; the list and the timeline
folding by faction, then fleet, then ship; names that pile up folding into one.
- Builder: session "Factions and fleets" (`local_4ecf1668-7a81-46bd-a217-09d2a15a8587`), created and waiting; it reads and designs now and starts writing when job 1 has finished step 5.
- State: DONE on 2026-12-25. Built, reviewed once, its 16 findings fixed (commit `dc3dcaf`), checked, and in the launcher.

## Job 3. Keeping the scenario in a file (save-to-file), finished properly
The rebuilt engine has passed the random tester; its dialogs are not yet proven. This job proves them, renames
"story file" to "scenario file", and passes one hostile review. Save-to-file is switched on in the launcher only if
that review finds no way to lose a scenario; otherwise it stays off and the owner is told.
- Builder: session "Keep the story in a file on disk" (`local_eab0eed6-81d0-4ab1-b08d-9b13bd2e51ee`), paused.
- State: PARKED on 2026-12-25 (commit `659975f`). Save-to-file is in the code but switched off in both editions as delivered. Its rebuilt engine passes its unit tests and the random tester's fixed run; on fresh random sequences the tester still finds four rare kinds of fault, written up in the README and the build log. No review was run. Finishing it is for the owner to decide.

## Not in the queue (say the word and they go in)
- Three older faults: redirecting a ship that another is chasing leaves the chaser's arrival date wrong; a few extreme
  trips make the page pause for seconds while they are worked out; a shuttle that leaves a carrier parked at a planet
  is not treated as leaving that planet.
- A story-day counter on the timeline, and dragging an event to move it in time.
- The check of the real Save dialog in a visible Edge window (needs the owner at the screen, or his word that he is away).

## Clean-up of the project folder (the owner asked on 2026-12-25)
A list of what could be deleted was put to the owner; nothing is deleted until he says which, and the build and test leftovers are cleared only when the queue is finished.
