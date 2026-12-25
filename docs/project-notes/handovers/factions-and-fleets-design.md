# Factions and fleets: the design (job 2)

Written 2026-12-24 by the "Factions and fleets" session while job 1 was still building. Nothing in the repository was
changed. Everything here comes from reading the code (commit `94fed05` plus job 1's unfinished working copy) and the
prototype. **Nothing was run**, so statements about what an older version does are read from its code, not tried.

## 1. The one idea everything rests on

**A ship in a fleet is a ship parked at that fleet, and its route says from when until when.**

The tool already works out, exactly, where a ship is that has a stop at another object: it is where that object is, for
as long as the stop lasts, also while that object is under way. So membership with dates needs no new kind of motion:

    Kestrel:  Mars -> Earth | with Second Fleet, 23 Dec to 5 Jan | -> Mars

- The trips made before joining stay in the route; the trips after leaving follow in it.
- While it is a member it cannot be anywhere but with the fleet, whatever is later done to the fleet's course.
- The delete rule, "set aside", circles, the light-lag view, "View from here" and the saved format all already
  understand stops at objects.
- An older version of the tool puts every ship in the right place, because to it this is an ordinary stop.

**An attached fleet is the same thing one level up:** a fleet with a stop at another fleet. Its own ships are parked
at it, so they come along. The fleet the others are attached to sets the course.

I looked at the alternative, a separate list of memberships beside each ship's own course, and rejected it: every place
that works out a position would have to consult it, and an older version would draw every fleet member in the wrong place.

## 2. What a saved scenario holds

Format stays version 1. All new fields are optional; a scenario without factions or fleets is written as today.

| Where | Field | Meaning |
|---|---|---|
| top level | `factions: [{ id, name, color, notes }]` | the factions, in his order |
| object | `faction: "<id>"` | its faction; absent = none |
| object | `factionWas: [{ until, faction }]` | earlier factions, if it changed on a date (see 4 and question 1) |
| object | `color` | always the object's OWN colour, never overwritten |
| object's motion | `{ kind: "colocated", parent: "<fleet>", joined: true }` | in that fleet from the beginning |
| a stop of a route | `{ ref: "<fleet>", joined: true, arriveJd, departJd }` | in that fleet from ... until ... (open end: still in it) |
| a stop's `leg` | `along: true` | this leg is the rest of the trip the fleet was on when the ship left it (see 3) |
| event | `faction`, `place` | both optional; `place` is a world or one of his objects |

One flag, `joined`, serves both cases: a ship joined to a fleet is a member, a fleet joined to a fleet is attached.

A scenario saved today has none of this. A ship that today is merely docked at a fleet is **not** turned into a member:
nothing changes unasked. Its card offers "Make it part of Second Fleet".

Folding, and which faction panel is open, are kept in the browser as other ways of looking are. The filter is not kept:
a scenario always opens showing everything.

## 3. How a ship gets its place and its trips

**Joining** on the clock's date. Allowed when the ship and the fleet are at the same world, or at the same point on the
same course. The route up to now is kept, whatever was planned after now is dropped (as "Go to" does today, and the
line says so), and an open-ended stop at the fleet is added. In the "Add ships" list he can choose "from this date" or
"from the beginning"; the second is offered only for ships that have made no trip before this date, because it would
otherwise wipe one.

**Leaving** on the clock's date:
- *Fleet parked:* the ship stays at that place, when the fleet later sails too. The place is written as a stop of its
  own (Earth, or the same orbit), not as "at the fleet". This also avoids a known older weakness: a ship that leaves
  from another ship which has trips is not treated as leaving the planet.
- *Fleet under way:* the ship finishes that trip, then stays where it arrives. The leg is marked `along`, and is then
  worked out as the fleet's own leg (same start, same dates, same answer), so the ship stays exactly where the fleet
  is until one of the two is sent elsewhere. The mark counts only while the fleet really was on that trip at that
  moment; if not, the leg is worked out as an ordinary trip from where the fleet was. Only ships detached with this
  version get the mark, so **no existing trip can come out differently**.
- *Fleet drifting:* the ship drifts on from the same point at the same speed.

**Sending a ship of a fleet somewhere** (Go to, Intercept, Set course) detaches it at that moment, in the same step; the
command bar says so beforehand ("Go to, leaving Second Fleet"). The same for an attached fleet.

**The fleet's past is changed afterwards.** He goes back to 1 January and gives the fleet another course, and Kestrel was
to leave it on 5 January, Osprey to join it at Mars on the 9th. In the same undo step:
- Kestrel leaves from wherever the fleet now is on the 5th, and its later trip gets new dates;
- Osprey cannot join a fleet that is no longer there: it stays where it was, and the line names it.
Only what really changed is touched: if the fleet is where it was on that date, nothing is rewritten.

**Attaching and detaching fleets** work the same way and are dated the same way. Chains are allowed (B attached to A, C
attached to B; if B leaves A, C goes with B). Circles are refused with the reason. While attached, a fleet's course
buttons are replaced by "Travels with First Fleet, which sets the course" and "Detach".

## 4. Faction and colour

- A ship in a fleet has the fleet's faction for as long as it is in it. Its own is kept underneath.
- On leaving, it keeps the fleet's faction from then on. If that differs from its own, the earlier one is kept with
  its date (`factionWas`), so that the days before it joined stay as they were.
- Colour shown = the faction's colour on that date, else the object's own. Nothing is ever written over `color`, so it
  comes back by itself. In the object form the colour box of a member says why it has no effect at the moment.

## 5. Who is in what, on any date

New file `src/sim/fleets.js` (pure, no screen): one index per story, made of the dates at which anything joins, leaves,
begins or ends. Between two such dates nothing changes, so while time runs the view, list and timeline only compare one
number per frame and rebuild when it changes. It answers, for a date: the ships of a fleet, the fleet of a ship, what is
attached to what and who leads, the faction and colour of anything, and the list of a ship's memberships.

List, inspector, view, timeline and report all ask this one place, so they cannot disagree.

## 6. Undo, deleting, set aside

**Undo.** `factions` becomes the fourth thing a step holds (`src/sim/history.js`, beside objects, events and the name).
Every action is one named step ("Kestrel leaves Second Fleet"). The random undo test gets all the new edits.

**Deleting**, each with a question that says what happens and moves nothing else:

| Deleted | What becomes of the rest |
|---|---|
| a ship in a fleet | nothing else changes; the fleet has one fewer |
| a fleet | its ships stay, each on its own, with the fleet's trips and dates from then on, and its faction. One line in the question, not fourteen |
| a fleet that others are attached to | each takes over the trips as its own and is no longer attached; the question says so |
| an attached fleet | the leader is untouched; the fleet's own ships as above |
| a faction | its members and events go to no faction and get their own colours back; nothing moves |

Trips are taken over as real stops wherever that gives the same place at every date; otherwise the existing "where
Second Fleet was" stand-in is used. The present rule (every other object in the same place at every date, to a
millimetre) and its tests are extended to all of these.

**Set aside.** If a fleet cannot be worked out, its ships depend on it and are set aside with it, as today. The message
names the fleet and its number of ships once, and the list puts the warning sign on the fleet.

A fleet whose "exists until" date passes takes the ships still with it off the picture at that date (a fleet lost). To
end a fleet and keep its ships there is "Detach all".

## 7. What he sees

**List.** With no factions and no ships in fleets: exactly as job 1 leaves it. Otherwise faction, then fleet, then ship,
and "In no faction" last; folded above 14 objects, open below. An attached fleet stands under its own faction with "with
First Fleet". Two tabs on the sheet: Objects, Factions.

**Factions tab.** As pictures 3a and 3b.

**View.** Ships in a fleet are not drawn; the fleet is one mark, "Second Fleet ×14", one line. Selecting a ship in a
fleet shows the ship's card and rings the fleet's mark. Attached fleets are one mark with the names side by side, each
in its own colour (more than two: "First Fleet ×20 + 2 fleets"); a click opens the list of them. More than four marks at
one world fold into one line per faction, "Navy ×32"; what is selected steps out. With many objects an unselected fleet
shows only the trip it is on now.

**Timeline.** Job 1's `laneTree` already takes a grouping function; I give it faction, fleet, ship. An attached fleet's
lane shows the leader's trips as striped bars, "with First Fleet". Folded lanes carry impacts only.

**Filter.** One value, `filter` (a faction, a tag or a place), read by all three. A place means there or on the way
there, and a planet includes its moons. A fleet matches if it or one of its ships does. Events with nothing to match
are hidden. A button "Only Mars Republic ✕" stands in the top row. It is a way of looking, not an undo step.

**Report.** By faction; each fleet once, with its ships named on one line; the distance table uses fleets, not their
ships (150 ships would make 11,175 rows).

## 8. A trip through an older version (read from the code of `main`, the three `scenic-stage` tags and `94fed05`)

All of them build each object, event and scenario anew from the fields they know, but keep an object's `motion` whole.

| Survives opening AND saving in an older version | Lost as soon as the older version saves |
|---|---|
| who is in which fleet and which fleets are attached, with dates; every place and trip | the factions (names, colours, notes) |
| each object's own colour, name, notes, tags | which faction each object is in |
| | the faction and place of events |

Smaller differences there: a detached ship's remaining trip is worked out as a new trip from the same point, so it may
arrive slightly earlier or later; and the older version's object form does not know memberships: saving a ship in it drops
that ship's membership, or is refused ("arrival must be after the previous departure") if the ship joined on a date.

What the new version does about it:
1. **A copy first.** Before the first save that contains any of this, the scenario as it was is kept among the earlier
   copies, and a line says so and where. (Uses `keepBefore` in `src/sim/storyFile.js` as it is; no change there.)
2. **It can put factions back.** With every save it also keeps the factions, and who is in them, in a small record of
   its own in the browser. If it then opens a scenario that has lost them, it puts them back by the objects' ids and
   says what it did. It does this by itself only when the scenario's tag, or its name and nearly all its objects, match;
   otherwise it asks. This does not help a file carried to another computer.

## 9. Changes in shared files

`src/sim/scenario.js` (I will list the final lines): an import; `factions` in `serializeScenario`; `faction`, `factionWas`
on objects and `faction`, `place` on events, and the list, in `validateScenario`; both branches of `applyScenario` (a
merge matches factions by name, and gives new ids where they clash); the putting back in `loadStored`; the small record in
`saveNow`; `'factions'` in `SAVE_KEYS`.

The story-file files are not touched. **For job 3:** the fingerprint of a scenario (`contentKey` in `storyRules.js`) covers
name, objects and events. Renaming or recolouring a faction, or changing its notes, alters none of those, so with
save-to-file on it would not count as a change to write. `factions` has to go into `contentKey`, left out when empty so
that old fingerprints stay the same. In the owner's build save-to-file is off and nothing is lost: the browser's own
save writes the whole text every time.

Others: `store.js` (state and thin actions), `history.js`, `custom.js` (the `along` leg; no "under way" at a moment of
joining; a stop reached by no leg is no flyby), `commands.js`, `dependants.js`, `milestones.js`, `trips.js`, `report.js`,
`customObjects.js`, `renderer.js`, `sidebar.js`, `inspector.js`, `timeline.js`, `commandBar.js`, `status.js`,
`objectEditor.js` (it drops unknown fields on saving, which must be cured first), `events.js`, `observer.js` and
`beThere.js` (a look). New: `src/sim/fleets.js`, `src/sim/factions.js`, `src/ui/factions.js`, `src/ui/filter.js`.

## 10. Speed

Every edit now makes a new "version" of the story, and every trip is looked at again, also when he only renamed
something. Likely cures, to be used only if the figures call for them: keep the version when no motion changed (rename,
recolour, faction, notes), and do not tie trips between plain worlds to the version at all. Both leave the arithmetic
alone. Before writing anything I measure job 1's build at eight objects and at the war, with the same script I use after.

## 11. Decisions taken; say if you want one changed

1. A ship detached while the fleet is parked stays behind; one detached under way finishes that trip and stays there. It
   does not follow the fleet's later trips. (The prototype's notes say "keeps the fleet's course until you change it";
   this is the narrower reading.)
2. Sending a ship of a fleet somewhere detaches it, without a question, with Undo.
3. When the leading fleet of three is deleted, the other two keep the same trips but are no longer attached.
4. Ships and probes can be in a fleet; stations, bases and habitats cannot.
5. Membership dates are set by the clock's date. There is no box for typing them.
6. The filter is not saved.

## 12. Questions

1. **For the owner:** when a ship or a whole fleet changes faction, should that hold from a date on, with the days before
   keeping the old faction and colour? My recommendation: yes, asked at the moment of the change ("from 5 January on" or
   "for the whole story"). A first faction is always for the whole story. The data above already allows it. Without
   it, a mutiny or a defection recolours the past.
2. **For the coordinator:** may `contentKey` in `storyRules.js` wait for job 3, as in section 9? My recommendation: yes.

## 13. What would help from job 1

- Keep `laneTree(objects, trips, grouping)` and `laneRows` as they are now; keep `computeTrips` ending a trip at a
  moment of no length (I rely on it).
- A place in the top row for the filter's button, and room on the list's sheet for two tabs.

## 14. Order of building

1. Data, saving, undo, the copy first, the putting back. 2. Fleets with dates. 3. Attached fleets. 4. Panel, list,
inspector, forms. 5. Timeline. 6. View and filter. 7. Report, Help, README, light edition, figures and pictures.

Tests written with each stage: membership at every kind of date; a detached ship against its fleet at many dates; the
fleet's past changed under leavers and joiners; the delete rule with fleets and attached fleets; the random undo test;
a war saved, opened and saved by the code of `main` and of `94fed05`, then opened again here; the trip table unchanged.

## 15. Decided (coordinator, 2026-12-24)

The design is accepted. The answers to section 12 and the choices of section 11:

1. **A change of faction counts from a date on.** Decided by the coordinator in the spirit of the owner's yes to dated
   membership; the coordinator tells him. Kept light:
   - giving a faction to something that has none is for the whole story and asks nothing;
   - only a change from one faction to another asks, with two plain choices, "From this date on" and "For the whole
     story", and nothing highlighted;
   - at any date the list, view, timeline, colours, filter and report show the faction it had on that date;
   - it must be possible to switch to "whole story only" without redoing the data: the dates live only in the optional
     `factionWas`, and the question is asked in one place.
2. **The line in `storyRules.js` waits for job 3.** I do not edit that file. My hand-over note gives the line and the
   reason, and my report says that with save-to-file on, renaming or recolouring a faction is not yet counted as a
   change to write to the file.
3. The four choices put to the coordinator stand: a ship detached from a parked fleet stays behind, one detached under
   way finishes that trip and stays there; sending a ship of a fleet somewhere detaches it without a question, with Undo,
   **and a line says that it has left the fleet**; when the leader of attached fleets is deleted the others keep the same
   trips and are no longer attached, **and the delete question says so**; only ships and probes can be in a fleet.

Held to: no existing trip may change its answer. Section 8 is from reading code only, so it is to be **tried with the
real older builds**, and what actually survives reported:
- `coordinator-scratch\qa5\frozen\older\` (said to hold two)
- `coordinator-scratch\qa3\frozen\older\` (said to hold four more)

Start only when the coordinator says that job 1 has been pushed, checked, reviewed and fixed.
