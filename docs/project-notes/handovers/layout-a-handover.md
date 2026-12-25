# Layout A and the timeline: hand-over for the faction and fleet work

Written 2026-12-24 by the session that built layout A. The design is in the repository: `DESIGN.md`, last section ("The
picture fills the window"); the decisions are in `docs/BUILD-LOG.md` under the same heading, and under "The review of the layout and
the timeline: its list, worked through" for the fix pass after the review. Updated after that pass (2026-12-24, evening; pushed as `fd369c9` and `b664902`).

## New since the fix pass: use these

- `app.panels.keepClear(el)` keeps a bar in the free width between the open sheets, from 960 pixels up (`src/ui/panels.js`);
  `app.panels.freeSpan()` gives that width. Whatever the faction work puts at the bottom of the picture should use it.
  It adds the classes `tight` and `tighter`; the styles say what goes away then. A sheet that opens or widens because of a new store
  field must be named in `MOVES` there. Do not change sizes inside a `ResizeObserver` callback: the browser reports it as an error of the page.
- `sign(text)` in `src/ui/toast.js`: one short line, a new one replaces the last. For keys and quick signs. `app.toast` as before for the rest.
- The words on hover (`tipFor` in `timeline.js`) are **one line**, in the place of the line "Next: …". For a faction or a fleet keep to
  one line too: what does not fit is cut at the end.
- The same place shows a measurement until Esc. `renderNext` returns early while there is one.
- `nearClock()` is the opening view. `timelineSpan` is written for older copies and no longer read; do not build on it.
- On the closed strip a click on a trip's line sets the clock (`activate` returns false there). So a faction's band on the slim
  strip must not be made clickable; in the opened lanes a click selects.
- `pickShip()` in `timeline.js` says why a ship cannot be selected in "View from here". Use it for names and bars, not `app.pick`.
- `dropNewEvent(id)` in `store.js`: an event made with "＋ Event" and never touched leaves no trace. When events get a faction and
  a place, count a change to those as "touched" (`typed()` in `src/ui/modals/events.js`).
- Messages name the menu "the scenario's name at the top".

## The timeline: folding by faction, then fleet, then ship

Already there and tested with a pretend grouping (`tests/numeric/trips.test.mjs`, last test of `tests/e2e/timeline.spec.js`):

- `src/sim/trips.js`, `laneTree(objects, trips, grouping)`: `grouping(objects)` returns
  `[{ id, name, color, ids: [object ids], groups: [ same shape ] }]`. A faction is a group; its fleets go in `groups`, its
  single ships in `ids`. An object named nowhere lands in an unnamed group at the end, so nothing is lost. A group with
  nothing on the timeline is left out.
- `app.timeline.setGrouping(fn)` switches it on; `null` switches it off. Call it again after membership has changed (it
  works the lanes out afresh; about 5 ms at 150 ships).
- A folded group draws: colour, name, "4 under way", its trips joined into blocks with names when there is room, and its
  impacts. The other marks (flip, flyby, close approach, course change) show only on a ship's own lane, as decided.
- With no factions `setGrouping(null)` stays, and the timeline is the plain one of today.

Still to do there:

1. A fleet that holds ships is one object with trips and also a group. Either give the fleet a lane whose opened state
   lists its ships as one line of names (as in the round-two prototype), or make it a group whose first lane is the
   fleet itself. `laneRows` gives every line the same height (21 px, `ROW_PX`); a line of names that wraps needs heights per
   row in `renderRows`.
2. Which groups are open is kept in memory only (`openGroups` in `src/ui/timeline.js`): save it with the view if he wants it.
3. Slim strip: up to 6 moving ships have a line each, more become one grey band. With factions: one band per faction in
   its colour (`renderLines`; `tripDensity` already gives the brightness).
4. The line above the timeline says "Under way: 12 ships" for everything with a trip (`renderNext`): with fleets, "5 fleets,
   7 single ships".
5. Membership with dates (joined, left): `trips` per ship then come from the fleet's route for part of the time. Best done in
   `computeTrips`, so that lanes, previous / next and the line above follow.
6. The filter: give `laneTree`, `renderEvents` and `moments` the filtered objects and events; nothing else reads them.

## The object list

`src/ui/sidebar.js`: "Your objects" is one group in `GROUPS`, drawn by `customRows`. Factions become groups of rows inside
it. What a row says at its end comes from `whereShort` in `src/ui/status.js`. The heads of groups are sticky. The list is
drawn whole (169 objects: no trouble measured); only the timeline's lanes are drawn in part.

A trap for tests: a row's text now holds other objects' names ("→ Birch"). Use `objectRow(page, name)` from
`tests/e2e/helpers.js`, never `hasText` on the row.

## Where the rest goes

- A Factions tab: a second child beside `#object-list` in `#sidebar`, with tabs above the search box (the prototype's place).
- The filter button and its coloured "Only …" pill: in `#top-left`, after the magnifying glass. At 1100 pixels with the
  story file's label on, the top row is full: the label is already down to 172 pixels there. At 1060 and less it is 150, the word
  "Objects" goes, and with the label on the followed object's name goes too. In his edition the label is off, and at 960 pixels there are about
  110 pixels free between the middle and the right group.
- "Faction" and "Fleet" in the inspector: in `shell()` of `src/ui/inspector.js`, between the facts and the actions.

## Things to know

- Twelve lines in `src/ui/storyFileUi.js` still say "Scenario ▾" (231, 236, 239, 242, 269, 287, 389, 433, 435, 457, 472, 502). That file
  belongs to the job about the scenario file. One test repeats such a line: `tests/e2e/story-file.spec.js:667`.
- The story file's label was not edited: `storyFileUi.js` puts it after `#scenario-name` as before, and `src/styles.css` gives its
  slot its width and its place after the ▾ (`#top-left .story-slot`).
