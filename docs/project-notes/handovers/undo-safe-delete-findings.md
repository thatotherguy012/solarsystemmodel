# Undo and safe delete: what the freeze is, and the plan

Written 2026-12-22 by the "undo and safe delete" session. Nothing in the repository was changed. All probes are
outside it, in `builder-scratch\probe\` (they read a `git archive`
copy of commit `d668767` in `...\scratchpad\head\`, and an instrumented copy in `...\scratchpad\instr\`).

## 1. The freeze after deleting a station

**Reproduced** in the built light edition (`standalone/SolarSystem.html` of `d668767`), opened from disk in
headless Microsoft Edge at 1536 x 730, driven as a person would (G key path, then Delete in the inspector):

| run | page frozen after the delete | reload: first frame after |
|---|---|---|
| quiet machine | 76 s (one unbroken task of 76.3 s) | 115 s (one task of 109 s) |
| machine busy with other sessions' tests | 204 s | 270 s |

The case: station round Earth; a ship docked at it; the ship is sent to Mars with G. Its route then starts with
`{kind:'hold', motion:{kind:'colocated', parent:<station>}}`. Delete the station.

**Cause, in order:**

1. `deleteObject` (`src/sim/store.js:326`) removes the station and nothing else. The ship's route still names it.
2. A missing reference is answered with the position `[0, 0, 0]`: `computePosition` in `src/sim/custom.js:667-670`
   (also `stopPosition` :197 and `stopTargetFn` :277). `[0, 0, 0]` is the exact centre of the Sun. Velocity comes out
   as `[0, 0, 0]` too. So the torch trip now starts at rest at the centre of the Sun.
3. `makeAccel` (`src/astro/nbody.js:71-73`) computes the Sun's pull as `-GM / r^3 * r`. At `r = 0` that is
   `-Infinity * 0 = NaN`.
4. `integrate` (`src/astro/nbody.js:151-161`): with a NaN error estimate the step is neither accepted (`err <= 1`
   is false) nor small (`h < 1e-7` is false), and the next step size is `Math.min(hMax, h * NaN) = NaN`. The loop
   then runs to `maxSteps = 400000` without moving forward in time at all.
5. The gravity refinement of the torch leg (`refineRendezvousWithGravity`, `src/astro/maneuver.js`) calls
   `integrate` 16 times (2 for the first residual, 12 for the Jacobian, 2 for the final run). It runs as one
   background job (`runOne` in `src/sim/trajectory.js`), on the page's only thread.

**Evidence** (Node, instrumented copy, `repro2.mjs`):

- from `[0,0,0]`: 65.0 s, 16 integrations, each `0 steps / 400001 rejected`, step size NaN at the end of all 16,
  38,400,112 gravity evaluations and every one returned NaN;
- from 1 mm beside the centre: 15 ms; from 0.3 AU: 12 ms.
- `repro1.mjs`: the same leg takes 26 ms with the station present and 63.3 s with it deleted (`P0 = 0,0,0`).

**Why reopening is slow:** the saved scenario still names the deleted station (checked: the stored text contains
`"parent":"st"`), and trajectory results are kept in memory only. Every reload queues the same job again. A
counting copy of the built file showed exactly 16 integrations after the reload: one doomed job, nothing else. It
runs in the first idle slot, before the first frame, and takes about 40 % longer there than after the delete.

**Same fault by other roads** (`cases.mjs`):

- another ship's torch trip that starts from a ship docked at the deleted station: still running after 100 s;
- a torch trip *to* a deleted object (target = the Sun's centre): 1.2 s, 604,878 gravity evaluations, no result;
- brachistochrone and ballistic legs from or to a deleted object: fast, but the ship is drawn flying to the Sun.

## 2. The circle (A's trip ends at B, B's trip ends at A)

Only the torch case hangs. Docked in a circle: 2 ms, flagged. Fixed-time brachistochrone legs in a circle: 97 ms,
flagged. Torch legs: not finished after 45 s (`cycle1.mjs`). The G key can make this without any file: send A to
B, then B to A.

**Cause:** the depth guard (`MAX_DEPTH = 4`, `customPosition` :693) counts hops through `depth`. `stopTargetFn`
(`custom.js:277`) calls `positionOf(id, t, ctx)` and `velocityOf(id, t, ctx)` without passing `depth`, so every
torch leg starts the count again at 0. The recursion A -> B -> A ... runs until the JavaScript stack overflows.
`thrustSetup` (`custom.js:315-319`) wraps the solver in `try/catch`, which swallows the "Maximum call stack size
exceeded" error at the bottom; the level above carries on with its next solver step and dives again.

**Evidence** (`cycle3.mjs`, a second thread reading counters): after 12 s, torch-leg set-ups nested 458 deep (the
guard's own counter never saw more than 5), 70,360 stack-overflow errors swallowed and rising by about 6,000 a
second, never finishing.

## 3. Work that honest trips need (to size a limit)

Gravity evaluations per job (`cases.mjs honest`): torch 0.3 g to Mars 3,566; torch 0.01 g to Neptune 27,110;
torch 0.001 g to Neptune 141,746 (0.7 s here); torch 0.0003 g to Pluto 121,568; ballistic to Neptune 26,247;
four-year drift after a Neptune intercept 240,007 (0.9 s). The doomed job: 38,400,112.

## 4. Plan for the fix (cause first, then two safety nets)

**A. No reference may point at nothing.**
- Deleting rewrites everything that depends on the deleted thing first (rule in section 5), in one place in the
  store, used by all three delete buttons (inspector, object list, object editor).
- `createContext` checks the reference graph once, without any arithmetic: missing references, a thing that
  refers to itself, circles (named in order), and everything that depends on one of those. Such objects are set
  aside: kept in the list with a plain warning, given no position, not drawn, no trips worked out from or to them.
  Nothing is ever placed at `[0,0,0]` for want of a place.
- Opening or importing a scenario with such objects shows one plain message naming them ("Alpha is on its way to
  Bravo, and Bravo is on its way to Alpha"). This also covers scenarios already damaged by the old delete.
- `stopTargetFn` passes `depth` on; `legData` refuses to be entered again for a leg it is already working out.

**B. The integrator cannot spin.** Inside the Sun's radius gravity uses the same uniform-sphere field the planets
already use (finite, zero at the centre). `integrate` stops at once, marked failed, when a state, an error
estimate or a step size is not a finite number.

**C. A work limit per job.** A fixed count of gravity evaluations (about 300,000, roughly one second; the same on
every machine, so results do not depend on speed). Over the limit the leg keeps its gravity-free solution and is
marked approximate, as it already is when the refinement does not converge. `thrustSetup`'s `try/catch` no longer
swallows stack overflows or the limit.

## 5. The rule for deleting (to go into docs/BUILD-LOG.md)

**Deleting a thing removes only that thing. Everything else stays where it was and goes where it was going.**

- Docked at it, or circling it: takes over its place and motion, as a thing on its own (a ship docked at a station
  in orbit round Earth stays on that orbit).
- A trip that starts from it, stops at it or ends at it keeps its dates and uses the place where the deleted
  thing would have been: the stop keeps the deleted thing's own motion (the existing "hold" stop, allowed at any
  stop and given the old name to show: "where Gateway Station was"). If the deleted thing was itself travelling,
  the stop becomes a snapshot of its position and speed at that moment (the existing waypoint stop).
- Known approximations, to be stated in the log: a thing that kept a fixed distance from the deleted thing loses
  the gap; a ship that had met a deleted *moving* ship coasts on from the meeting point and no longer follows it.
- The question before deleting names each dependant and what happens to it. "This cannot be undone" goes.

## 6. Undo and redo

- One history in the store. A step holds the objects, the events and the scenario name before and after (the
  arrays are never changed in place, so a step costs almost nothing). 100 steps kept.
- Recorded automatically for every change of objects, events or name, so nothing can be missed; each call site
  gives the plain label ("delete Olympus Base"). Sites found: `store.js` (upsert, patch, delete object; upsert,
  delete event), `scenario.js` `applyScenario` (new, example, import replace and merge), `commandBar.js`
  (`applyMotions`, drive), `setCourse.js`, `objectEditor.js`, `inspector.js` (notes, delete), `sidebar.js`
  (delete), `events.js`, `timeline.js`, `beThere.js` (a base's place). The planner and launch windows save
  through the object editor.
- Typing notes is merged into one step. New scenario, example and import-replace also put back the clock and the
  followed object of the scenario they replaced. After any undo or redo, selection, followed object, measuring
  line and hidden list are cleared of ids that no longer exist.
- Ctrl+Z, Ctrl+Y, Ctrl+Shift+Z; not while a text field has the focus, a dialog is open, or "View from here" is on.
  Undo and Redo items at the top of the Scenario menu, each naming its step.
- The toast's Undo button: undoes the step if it is still the latest; otherwise it puts those ships' courses
  back as a new step, which is what it does today.

## 7. Order of work when it is my turn

1. Integrator and work limit (B, C) with numeric tests; baseline test must stay unchanged.
2. Reference check in `createContext`, the plain messages, the timed circular test.
3. The delete rule and the question, unit tests for dependants, timed station test.
4. History, keys, menu, toast; unit and click-through tests.
5. Help, README, BUILD-LOG; `npm test`, `npm run test:real`; the check in Edge on the built full edition.

Files I expect to touch: `src/astro/nbody.js`, `src/astro/maneuver.js`, `src/sim/trajectory.js`,
`src/sim/custom.js`, `src/sim/store.js`, `src/sim/scenario.js`, `src/sim/commands.js`, a new `src/sim/history.js`
and `src/sim/dependants.js`, `src/ui/inspector.js`, `sidebar.js`, `commandBar.js`, `topbar.js`, `modal.js`,
`modals/objectEditor.js`, `modals/importExport.js`, `modals/events.js`, `modals/setCourse.js`, `modals/help.js`,
`timeline.js`, `beThere.js`, `src/scene/customObjects.js`, `index.html`, `README.md`, `docs/BUILD-LOG.md`, tests.
