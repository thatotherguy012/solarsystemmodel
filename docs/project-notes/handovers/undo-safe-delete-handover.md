# Undo and safe deleting: hand-over (after the final fix list, 2026-12-24)

Written by the "undo and safe delete" session. Describes the work as it stands after the final review's list
(`...\qa5\UNDO-FIX-LIST.md`: A1 to A6, B1 to B8, C1 to C4; group D was not part of the job). The full account, item
by item, is in `docs/BUILD-LOG.md`, section "The final review of undo and safe deleting: its list, worked through
(2026-12-24)"; the two sections before it hold the rule for deleting and the fourth review. The diagnosis of the
first freeze is in `undo-safe-delete-findings.md`.

## What to know before touching this area

- **The delete rule** (`src/sim/dependants.js`): only the deleted thing goes and nothing else moves, at any date.
  **Since 2026-12-24 its motion is kept once, under a name** (`gone:<hash>`), and whatever referred to it says that
  name:
  - a stop becomes `{ ref: null, kind: 'hold', was: '<name>', keptId: 'gone:…', x, y, z }` ("where X was"; `x, y, z`
    are for a reader of the file and are not read);
  - something that kept a fixed distance gets `{ kind: 'orbit', parent: null, parentWas, parentKeptId }`;
  - something docked takes the motion over whole.
  The kept motions live in a register for the visit (`keptDefs` in `src/sim/custom.js`: `defineKept`, `keptDef`,
  `keptName`). **What a name stands for never changes**: when a kept motion refers to the thing deleted now, it is
  written again under a new name and its users are renamed (`withoutObject`). So the same register serves the story
  on screen, undo's older versions and files being read, and nothing is threaded through the store or the history.
- **Saved** as an optional top-level table `kept: { name: { was, motion } }` (`keptTable`), format still version 1.
  **Read** by `adoptKept` (called in `validateScenario`): fills the register and rewrites the older form (copies
  written into the stops, copies inside copies: `motion` beside `was`, `parentMotion`) into names (`slimMotion`). A
  merge that renames objects renames kept motions that refer to them (`remapKept`). The older, written-out forms are
  still worked out as they are when handed straight to `createContext` (tests do that).
  **A build from before this does not know the table**: it sets such objects aside and loses the table if it saves.
- A stand-in is evaluated as an object of its own (`stopStandIn`, `parentStandIn`), through the same code as a real
  object, so results are identical to the bit. Do not read `stop.motion` or `m.parentMotion` of a kept place
  directly: it may be by name. `allRefs` / `referencedIds` / `keptRefsOf` follow names (kept motions can refer to one
  another in a ring; every walker carries a `seen` set).
- **A deleted thing that was itself set aside** has nothing to hand on: dependants get `parent: null, parentWas` or a
  kept place whose motion is lost (`motionLost`, `keptPlaceLost`), and stay set aside. The question says so.
- **Background jobs of torch trips are named after what the target does** (position at departure and at arrival), not
  after its id (`thrustSetup`): a kept place counts as an object there (`isKeptPlace(B)`), or a delete renames every
  such job. **The job refines the gravity-free solution the leg itself found** (`params.kin`, `planManeuver(…, start)`):
  it must never search again from nothing, or a quarry that is chased later comes back from a reload as another trip.
- **Circles** (`legData`, `customPosition`, `terminalDrift`/`routeState` in `custom.js`): a leg asked for while it is
  being worked out gets a provisional answer (the ship as if it had not left). Answers that rest on one are kept only
  while that work is in hand (`ctx.restMemo`, validity `stillRests`); once a circle is certain (`ctx.verdict`)
  everything above it is wound up with empty answers. The finished leg is checked once more at the date that is
  flown (`touchLeg`, `arrivalToJudge`). A course is checked as it is saved (`finalCourse` in `commands.js`).
- **Any proof about chases or circles must open the saved story in a fresh process** (`tests/lib/reopen-job.mjs`):
  inside the visit that made the story the cached answers hide what a reload will do.
- **Trips must not change** (`tests/numeric/trip-table.test.mjs`, table `tests/fixtures/trips-2a2d369.json`).
- **Undo** (`src/sim/history.js`): a line's Undo button acts only while its step is the latest and while Ctrl+Z would
  act (not while a form is open or an event is being edited); the line goes when its step is undone. The history
  gives back selection, followed object and measuring line when a step goes the other way, the followed object only
  if `viewChoice` has not moved (an overview, Re-centre, a pan by hand: `src/scene/renderer.js`, `choseView`).
- **The camera when the followed thing goes**: it follows the world that thing was at (`hostWorldId`, `afterFollowing`),
  else the Sun, without moving. What is saved as the zoom is the camera's distance from what it follows
  (`savedDistance`); Re-centre keeps that distance; `openingDistance` opens an old "the Sun, from 9,000 km" story at
  the usual distance.
- **A path through the Sun or a world**: `legPassesThrough` (`legPhysics.js`) adds dates where the path needs them and
  finds a dip between a falling and a rising date; `legPassesThroughLater` looks ahead in quiet moments (called from
  the inspector) so that the warning is there with the panel. Do not key anything shown per leg on the leg record.
- **Figures that cannot be read** set an object aside with the reason (`figureFault`).

## Follow-ups (not done; each needs a decision)

1. **Group D of the final list** (older than undo): a pursuer's saved arrival after its target is sent elsewhere;
   single trips that block for seconds; the departure world (below).
2. **A chaser's stored arrival can differ from the flown one by up to two minutes** after a reload (140 of the
   reviewer's 640 two-ship chases; 155 and up to 30 hours in the reviewed build): the quarry's coast after its pass is
   worked out more exactly later than the chase was planned. Older than this work; related to D1.
3. **The object form drops fields this version does not know when it saves.** Belongs with the story-file work.
4. Console errors "Computed radius is NaN" for a coasting trip that ends at a ship under way (older, both builds).
5. The click-through tests were not run in Edge or Firefox; nothing was checked by hand in a visible window.

## Decided, and not done: the departure world (2026-12-23)

A ship that leaves from, or arrives at, another ship parked at a planet is not treated as leaving or arriving at that
planet when the parked ship has a trip of its own. The director decided to leave it as it is: it needs the owner's
word and its own piece of work, with its own measurements. Do not start it. (Also in `docs/BUILD-LOG.md`.)

## Shared files

`src/sim/scenario.js`, this round, four lines: the import of `adoptKept`, `keptTable`, `remapKept`; `...keptTable(state.objects),`
in `serializeScenario`; `objects: adoptKept(objects, doc.kept)` in `validateScenario`; `remapKept(remapRefs(…), map)`
in the merge. `src/ui/modals/importExport.js`: nothing this round. The story-file session's five files were never
touched.

## State

Pushed on 2026-12-24: `scenic-edition` is at `94fed05` on GitHub, working folder clean. Three commits on `ec4434a`:
`9623dd0` code and tests for the whole list (A1 to A6, B1 to B7, C1 to C4); `c1aaa0e` README and build log (B8 is in
the code commit's Help and warning text and in this README); `94fed05` the light edition rebuilt
(`standalone/SolarSystem.html`, 2,772,848 bytes).

Runs on that code: 8 validation scripts; 426 unit tests; the randomised test with 200 seeds; 272 click-through tests
(131 + 132 + 9); `npm run test:real` 12 passed and 1 skipped on purpose, on a full edition built with
`--no-story-file` in this session's scratch folder (not in the repository: `full-edition\` was not touched; the
director rebuilds it from the pushed commit). The new tests fail on `ec4434a` (8 of 9 unit, 14 of 14 click-through).

Copies of the two final reviewers' scripts, adapted where the saved format or a button changed, and their logs, are
in `builder-scratch\q5\` (`r7`, `r8`, `run-browser.log`,
`r7\run-d.log`, `r7\run-d2.log`); a scratch folder, which a reboot may clear.
