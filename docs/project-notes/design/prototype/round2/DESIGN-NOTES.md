# Layout A, second round: factions, fleets, a timeline that folds

Everything here is a prototype laid over a frozen build. Faction and fleet membership are pretend data in `war.js`; the behaviour is in `factions.js`.

## How it behaves

**Without factions nothing is asked of you.** The object list is one plain list, the timeline has one line per ship, and the inspector says nothing about factions. The only additions are a "Factions" tab at the top of the object list, a "Factions…" line in Tools, and the small funnel for "Show only…". See `shots/plain-2-list-timeline.png`.

**What each level shows**

| | Folded | Faction opened | Fleet opened |
|---|---|---|---|
| Object list | colour, name, number of ships, an eye that hides or shows all of it | its fleets (×14, and where they are or are going), then single ships, then bases | the ships by name |
| Timeline, opened | when anything of the faction is under way, with the names of who is moving when there is room | one bar per trip, from departure to arrival, for each fleet and single ship | one line naming the ships; they have no bars of their own because they make the same trip |
| Timeline, slim | one thin line per faction, brighter where more is under way (with five moving ships or fewer: one line each) | – | – |

Up to 14 objects, the list starts with its factions open. Above that, it starts folded.

**The faction panel** shows for each faction what it holds, where its ships are now, and its next arrival or departure. Click one to edit its name, colour and notes, take things out, or put things in (ships, whole fleets, bases). From the object itself: a "Faction" choice in the inspector. Deleting a faction deletes nothing else: its members stay in the story, in no faction. Taking out, putting in and deleting all offer Undo.

**When ships are one mark.** A ship that belongs to a fleet is never drawn on its own. The fleet has one mark, one name with a count, and one course. Selecting a ship inside a fleet shows the ship's card, while the view shows the fleet.

**Detaching.** The ship leaves the fleet, gets its own mark, name and bars, and keeps the fleet's course until you change it. Undo puts it back. A ship can join a fleet that is at the same world, from the fleet's card.

**Names that pile up.** With more than four marks at one world, they fold into one line per faction, "Navy ×32". Moons count with their planet until you are close enough to see them. A click opens the list; a click in the list selects. What you select steps out of the pile. A faction with a single ship there keeps the ship's own name.

**Lines.** With many objects, a fleet that is not selected shows only the trip it is on now. Select it to see all its trips.

**The filter** takes a faction, a tag or a place (there, or on the way there). List, view and timeline then show only that. A coloured button, "Only Mars Republic ✕", sits in the top row until you click it.

**The timeline.** Click: set the clock. Drag along the dates: measure a gap. "Measure a gap": then drag anywhere. Drag elsewhere: move through time. Wheel: closer or further (hold Ctrl over the lanes when they scroll). Arrows beside the timeline, or Shift + comma and Shift + full stop: previous and next event. Click a number: the list of those events. Click a bar: select that ship or fleet. The line above the bar says what is under way, what arrives next and which event comes next.

**Tags stay what they are:** free labels such as "Act 1" or "Courier", as many as you like on one object. A faction is one per object, and has a colour and notes. No tag is turned into a faction unasked; the build could offer it ("Make a faction from the tag Navy").

## Stories saved today

They open unchanged, with everything in no faction and every colour as it was. A fleet saved today is a fleet with no ships listed.

## What a saved story would hold

- A list of factions: name, colour, notes.
- On each object: which faction it is in, if any; and its own colour, kept for the day it leaves.
- On each ship in a fleet: which fleet. Its place is saved as "at that fleet", which today's version already understands.
- On each story event, optionally: a faction and a place, so the filter can include it.

**Readable by today's version: tried.** I put the war into the browser's saved story and opened it with the frozen build as it is: 169 objects, 41 events, no errors, and ships in fleets moved with their fleets. But today's version ignores what it does not know. **If you then save from it, the factions are gone.** Fleet membership survives, because it is saved as a place. The new version should therefore keep a dated copy before the first save in the new form, and warn against saving the same file from an older copy.

## What is awkward or lost

- **Membership has no dates.** This is the biggest gap. Detach a ship on 5 January and it is also drawn apart from the fleet on 1 January, on the same course. When a ship joins a fleet, its earlier trips are lost. See question 1.
- On the slim timeline at war scale most events are bare diamonds or cut-off names. The next event is spelled out above it, and opening the timeline shows more names.
- The opened timeline covers nearly a third of the window at war scale, and the line of text above it can cover a name in the view. The lanes scroll after nine lines.
- Ships that have only just left a world overlap its name until you zoom in. Two things on the same course sit exactly on top of each other, for example a ship just detached.
- The faction panel covers the left 330 points of the picture, which can hide a folded name there.
- The fleet's card is long. On a low window its ships are below the edge and need scrolling.
- "Auto milestones" is replaced by the bars. The turn-over point is a dashed line in the bar. Flybys, close approaches, impacts and course changes are **not drawn in the prototype** and must come back in the build.
- Below about 1250 points of width the story file's label is cut short.
- Two orange-like colours can be hard to tell apart. Names are always written beside them.
- While time runs at war scale the prototype draws most frames at 60 a second, but one in twenty took 44 ms or more. The real build should redraw less.
- Not in the prototype: deleting from the list, moving several ships at once, making a new fleet, fleets inside fleets.

## Questions for the owner

1. **Should a fleet remember when a ship joined and when it left?** Recommended: yes. In a war, ships are lost, lent and regrouped, and the past should stay as written. It adds work, and it is much harder to add later.
2. **Do ships in a fleet always share the fleet's faction?** Recommended: yes. To change one ship's faction, detach it first.
3. **Should everything in a faction take the faction's colour?** Recommended: yes, with its own colour kept and given back when it leaves.
4. **May a story event belong to a faction and a place?** Recommended: yes, both optional. Without it a filter must hide every event, or show every event.
5. **Which small marks should still show on the timeline?** Recommended: impacts always; flybys, close approaches and course changes only on an opened lane.

## Ideas not to build now

- Relations between factions (allied, neutral, at war), with dates.
- A table of strength by place and date.
- "Who is within reach of Ceres by 1 March?"
- Fleets inside fleets (task forces).
- Losses: a ship that ends on a date, counted per faction.
- Printing the timeline for the wall.

## Building it

Rough guess, for an agent, with tests and a review: four to seven hours of working time on top of layout A, in this order.

1. Data: factions, membership (with dates, if question 1 is yes), saving, opening, the copy kept before the first save. `sim/scenario.js`, `sim/store.js`, `sim/custom.js`, `sim/migrate.js`, `sim/report.js`.
2. List, faction panel, inspector, object form, filter. `ui/sidebar.js`, `ui/inspector.js`, `ui/modals/objectEditor.js`, `ui/status.js`, `ui/topbar.js`, new `ui/factions.js` and `ui/filter.js`, `styles.css`.
3. The view: fleets as one mark, folded names, which lines are drawn. `scene/customObjects.js`, `scene/renderer.js`, `main.js`.
4. The timeline. `ui/timeline.js` and `ui/timelineMilestones.js` largely rewritten, `ui/timebar.js`.

Also `sim/commands.js` (sending one ship of a fleet somewhere detaches it), Help, and the tests. `ui/beThere.js` needs a look: with nothing folded there, a war fills the sky with names.
