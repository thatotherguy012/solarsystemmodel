# Solar System Model

An interactive 3D model of the solar system built as a working tool for writing **hard science fiction**.
For any date it shows where the planets, major moons, dwarf planets, notable asteroids and comets are; lets
you place your own ships, fleets, stations and bases; moves ships between bodies with physically plausible
transfers; reads off distances and light-lag between any two things; and pins story events to a timeline.

Everything runs in the browser, offline, from bundled JPL data. No accounts, no server.

## Run without a terminal

No installation, no Node.js, no server:

- **Windows:** double-click **`Launch Solar System.cmd`** in the project folder, or
- **any system:** double-click **`standalone/SolarSystem.html`**.

Either one opens the app in your default browser straight from disk. `standalone/SolarSystem.html` is a single
self-contained file (about 2.9 MB, much of it the asteroid-belt data and the orbits of the named asteroids and comets) with all code, styles and data inside it, so it works offline and you can copy
it anywhere.

You don't need to clone the repository to get it. On the GitHub repository page, either use **Code → Download ZIP**
(unzip it, then double-click either file), or open `standalone/SolarSystem.html`, click **Download raw file**, and
double-click the downloaded file.

**Where your scenario is kept.** Every change is saved inside the browser, within a few seconds.

- **Inside the browser.** That copy belongs to this browser and this browser profile on this computer. Open
  the app with another browser and it is not there; a private/incognito window forgets it when closed; clearing the
  browser's data deletes it.
- **Keep a file of your own as well**: **the scenario's name at the top → Download a copy** gives you the scenario as
  it is now, and **the scenario's name at the top → Import** loads such a file. Do that regularly.
- **Earlier copies**: the scenario as you left it on each of the 14 most recent days it changed, and the 20 most recent
  copies made before a scenario was replaced, under **the scenario's name at the top → Go back to an earlier copy…**.
- **Saving straight to a file of your own ("Save to a file…") is not finished and is switched off** in both editions
  as they are delivered. Nothing on the page leads to it. See [Saving](#saving) for how far it is.

More under [Saving](#saving).

After changing the code, regenerate the file with `npm run build:standalone -- --no-story-file` (the last part keeps
the unfinished "Save to a file…" switched off, as in the delivered file; without it the feature is built in).

### Two editions

| | Light edition | Full edition |
|---|---|---|
| What it is | one file, `standalone/SolarSystem.html`, no images (at most 3 MB) | a folder, `full-edition/`, holding `SolarSystem.html` and a `maps/` folder (at most 400 MB, no file over 40 MB) |
| Open it with | `Launch Solar System.cmd`, or double-click the file | `Launch Solar System (Full).cmd`, or double-click `full-edition/SolarSystem.html` |
| Surfaces | generated from each world's measured colour | real maps of the planets and larger moons, city lights, clouds, Saturn's rings, the Milky Way |
| In this repository | yes | **no**: the maps are large and not ours to redistribute here, so the folder is built on your own computer |

Both run from disk with no server and no internet, and everything except the pictures is identical. In Chrome and
Edge the two share your saved scenario, the remembered scenario file and the earlier copies; a browser that keeps a
separate store for every file opened from disk (Firefox may) will not, and there **the scenario's name at the top → Download a copy** and
**Import** carry a scenario across. To build the full edition once (needs Node.js, about 5.3 GB of downloads
and 7 GB of free disk; the downloads are kept in `map-sources/` so a second run is quick):

```bash
npm install
npm run maps         # download the source maps, check each is the right way round, prepare 2K/4K/8K levels
npm run build:full   # pack them and build full-edition/
```

Where every map comes from, its licence and what was changed is listed in [docs/MAP-CREDITS.md](docs/MAP-CREDITS.md)
and in the app under **Help → Maps & picture credits**.

## Features

- **Accurate ephemeris** in the heliocentric ecliptic J2000 frame for any date (planets valid 3000 BC – 3000 AD):
  the Sun, 8 planets, the Moon, 28 major moons, 9 dwarf planets, 30 main-belt asteroids, 4 Jupiter trojans,
  14 near-Earth objects, 4 centaurs and 12 comets.
- **Two looks, one model**: **Chart** for planning (enlarged markers, orbit lines, grids) and **Scenic** for seeing
  (every world at its true size, turning on its real axis and tilt, lit only by the Sun, with real shadows, eclipses,
  Saturn's rings, air glow, the Sun's glare and the real stars). The switch is in the row on top.
- **Seamless zoom** from the Kuiper belt down to a station in low orbit. The camera centres on the selected
  object and follows it through time; bodies keep a minimum on-screen size scaled to their real size (the Sun is
  always the largest marker, Jupiter about twice Earth, asteroids small dots), adjustable or true scale.
- **Mostly picture**: the 3D view fills the window. One quiet row on top, the object list and the selected object as
  sheets that open and close over the picture, and a slim clock and timeline at the bottom that open further on demand.
- **Declutter**: hide any body (with its moons and orbit) or custom object (with its path) from the object list,
  besides the layers (orbits, labels, moons, asteroids, comets, your objects, the belt).
- **Command your ships**: select a ship and press **G** (go to) or **T** (intercept), point at a planet, moon, another ship,
  a station or empty space, and click. The ship leaves *from where it really is, at its current speed*: torch ships fly a
  constant-thrust burn–flip–brake course solved under the Sun's and planets' gravity, coast ships make one burn and
  follow a ballistic arc. Its earlier path is kept, so scrubbing back in time shows what it did before the order. Cut the
  engines to let a ship drift; command several ships at once with shift-click; undo any order.
- **Factions and fleets**: give your parties a name and a colour, put ships into fleets from a date on, and attach one
  fleet to another. The list and the timeline then fold by faction and fleet, names that would lie on top of each other
  become one ("Navy ×32"), and one filter shows only a faction, a tag or a place. A story of 150 ships reads like one of
  eight. A scenario without factions looks as it always did.
- **Undo and redo** for every change to the story (Ctrl+Z, Ctrl+Y, the last 100 changes), and **deleting that breaks
  nothing**: only the thing you delete goes; what was docked at it or travelling to it is named first and carries on
  as it was.
- **The real asteroid belt**: every known asteroid larger than about 10 km (7,674 of them, JPL data) moving on its true
  orbit, coloured by zone, with the Kirkwood gaps, the Hilda group and the two Jupiter Trojan clouds.
- **Story tools**: milestones derived from every route on the timeline (departures, flips, flybys, close approaches,
  course changes), a Markdown **situation report** for any date, and a **light-lag view** showing where an observer's
  sensors see everything else right now.
- **Launch windows**: a porkchop plot of coasting transfers (total Δv by departure date and flight time, with the
  windows listed) and the trip-time curve of a torch ship for comparison.
- **Simple or Full detail**: Simple mode answers the everyday questions in plain language (where is it, what is it doing,
  how far, how long until a signal gets there, when does it arrive); Full mode shows every technical table.
- **Your own objects** — ships, fleets, stations, habitats, bases, probes — with five motion models:
  - **Orbit**: Kepler elements about any body (presets: LEO, MEO, geostationary, low lunar, low Mars,
    areostationary, “equatorial” variants using the body's IAU pole);
  - **Co-located**: a surface base, colony or “in orbit somewhere”;
  - **Lagrange point**: L1–L5 of any primary/secondary pair (Sun–Earth, Earth–Moon, Sun–Jupiter…);
  - **Fixed point** in heliocentric coordinates (AU or km);
  - **Route**: multi-stop itineraries whose legs fly as **torch** (constant thrust from the ship's actual position and
    velocity, rendezvous or intercept, arrival solved), **brachistochrone** (legacy straight line, constant thrust,
    midpoint flip), **ballistic** (a coast through the gravity of the Sun and all eight planets), or **linear**. Stops can
    be bodies, other custom objects (escorts, shuttles), fixed points, or course changes recorded by commands.
- **Trajectory physics for ballistic legs**: an N-body cruise (Sun + 8 planets) targeted to arrive on time, with
  patched-conic endpoints; departure / arrival excess speeds, burns from and into parking orbits, the leg's total
  Δv, the closest planetary approaches and impact warnings. **Gravity assists**: mark an intermediate planet as a
  flyby and get v∞ in/out, turn angle, required periapsis altitude and a verdict (unpowered assist feasible,
  powered flyby Δv, or impossible turn).
- **Gravity audit for brachistochrone legs**: the thrust actually needed to hold the straight line against the
  Sun's and planets' pull, Δv including gravity, gravity loss, and whether the drive can hold the line at all.
- **Travel planner**: “how long Earth→Mars at 0.3 g?”, “what acceleration to get there in 10 days?”,
  “what does a ballistic transfer cost?” (N-body, with parking-orbit burns and a duration scan to spot cheap
  windows); turn any plan into a ship.
- **Inspector** with position, speed, distance from Sun / parent / Earth, light time, route status (current leg,
  arrival countdown, acceleration, peak velocity, Δv, v∞, burns, approaches, flybys), osculating orbital elements,
  and editable notes.
- **Distances table** from the selection to everything that matters, with one-way and round-trip light time,
  plus a persistent **measurement line** between any two objects.
- **A timeline you can read your scenario off**: every trip a bar from departure to arrival, one lane for each ship,
  events by name, what comes next in a line above it, previous and next event, and the time between any two points by
  dragging. Click a bar to select the ship; drag the clock and the whole view follows, from 1 day to 500 years.

![A ballistic Earth → Jupiter (flyby) → Saturn route: N-body leg data, flyby analysis and the flyby ring on the path](docs/screenshots/06-flyby-route-nbody.jpg)

![Command mode: Ardent, decelerating toward Mars, is being sent to Venus instead — the dashed preview path and the tooltip with arrival, trip time, peak speed and delta-v](docs/screenshots/08-command-mode-preview.jpg)

![The asteroid belt from above (each asteroid drawn at its average distance): the Kirkwood gaps (dashed rings), the Hildas and the two Trojan clouds 60° ahead of and behind Jupiter](docs/screenshots/07-belt-kirkwood-trojans.jpg)
- **Autosave** in the browser; **earlier copies** by day (saving to a file of your own is unfinished and switched off);
  **export/import** as JSON (merge or replace), and an example scenario. A save that fails says so on screen.

## Quick start

Requires Node.js 20.19+ or 22.12+ (developed with Node 22).

```bash
npm install          # install three.js and Vite
npm run dev          # start the dev server (http://localhost:5173)
npm run build        # production build into dist/ (works from any sub-path)
npm run build:standalone  # light edition: single-file build into standalone/SolarSystem.html (runs from disk)
npm run maps         # full edition, step 1: download and prepare the maps into map-sources/ (git-ignored)
npm run build:full   # full edition, step 2: pack the maps and build full-edition/ (git-ignored)
npm run dev:full     # dev server showing the full edition (serves full-edition/maps/)
npm run preview      # serve the production build locally
npm test             # everything: the numeric checks, the unit tests and the click-through tests (Playwright)
npm run test:numeric # unit tests (node --test tests/numeric/)
npm run test:e2e     # click-through tests in a real browser, from the dev server and from disk (small test maps,
                     # software rendering, a 1440 x 900 window: runs anywhere, but is not what you see)
npm run test:real    # the full edition itself as it is opened: real maps, Microsoft Edge, the real graphics card,
                     # a 1536 x 730 view at 125 % scaling. Needs full-edition/ built and a graphics card.
npm run validate     # numeric checks: astrodynamics core (vs JPL Horizons), N-body, torch maneuvers, launch windows,
                     # rotation (vs Horizons sub-solar points), moons and small bodies (vs Horizons positions)
npm run validate:rotation  # only the rotation checks
npm run validate:moons     # only the moon-position checks
npm run validate:small-bodies  # only the positions of the named asteroids, dwarf planets and comets
npm run validate:accuracy  # only the "Position: within about ..." figures of the inspector
npm run fetch-rotation     # re-download the IAU rotation models (NAIF pck00011.tpc) into src/data/rotation.json
npm run fetch-stars        # re-download the Yale Bright Star Catalogue into src/data/stars.json
npm run validate:nbody     # only the N-body checks (integrator, targeting, flybys, parking orbits, gravity audit)
npm run validate:maneuver  # only the constant-thrust rendezvous / intercept checks
npm run validate:porkchop  # only the launch-window (porkchop) checks
npm run fetch-data   # re-download small-body (SBDB) and moon (Horizons) data into src/data/
npm run fetch-small-orbits # re-download the orbits of the named small bodies from 1900 to 2300 (Horizons) into
                     # src/data/small-orbits.json. Run it after adding a body to the list in scripts/fetch-data.mjs
npm run fetch-belt   # re-download the asteroid-belt cloud (SBDB query: every asteroid with H < 13) into src/data/belt.json
```

The `fetch-*` scripts and `npm run maps` need network access; the app itself never does. The click-through tests
use Chrome by default; `SSM_BROWSER=msedge` or `SSM_BROWSER=firefox` runs them in another browser.

## Using the app

### The window

The picture fills the window. Everything else lies over it, and opening or closing it never moves the picture.

- **The row on top**, from the left: **Objects** opens and closes the object list; the magnifying glass opens it with the
  search box ready; the funnel shows only a faction, a tag or a place; the **scenario's name** opens its menu (rename, earlier copies, import, download a copy, a new or the
  example scenario); **Scenic / Chart**; **Layers**, what is drawn;
  **View**, where the camera stands, and the rarely used layers; then what the camera follows. On the right: undo and
  redo, **Add**, **Tools** and Help.
- **The object list** is a sheet on the left, with two tabs, **Objects** and **Factions** (see [Factions and
  fleets](#factions-and-fleets)), and the search box. Each of your objects says where it is
  ("Mars", "→ Ceres" when it is on its way there). On the row under the mouse, and on the selected one, a pencil, a bin
  and an eye take that place.
- **The inspector**, the panel of the selected object, is a sheet on the right and is only there while something is
  selected: its state and the facts first, then what you can do with it, your notes, and the small print folded into
  one line each ("About this picture", "Details"). The arrow puts it away to a small tab.
- **A ship's commands** are on a bar over the picture, just above the clock.
- **The clock and the timeline** are at the bottom. **More** opens the rest above them (see [Time](#time)).

![The window with the timeline opened: a lane for every ship, each trip a bar from departure to arrival, story events by name](docs/screenshots/10-window-and-timeline.jpg)

Whether the list and the inspector are open is saved with the scenario. A scenario saved before this layout opens with
the list closed.

### Navigating

- **Drag** to rotate; **right-drag** (or **shift + drag**) to pan; **mouse wheel** to zoom (multiplicative, so it works at
  every scale).
- **Click** a body, object or its label — or a row in the object list — to select it; the camera then **follows** it
  through time. The row on top says what the camera follows (“Following: Jupiter”) and has **Follow Sun**.
- **Esc** or a click on empty space clears the selection; the camera keeps following the same object.
- Panning moves the view away from the followed object, and the view keeps following it while time runs. **Double-click**
  the object or press **C** to re-centre; following something else resets the pan.
- **View** menu: top-down, oblique (35°), inner system (3.5 AU), asteroid belt top-down (13 AU), outer system (45 AU),
  Kuiper belt (110 AU), frame selection, re-centre — plus the rarely needed layers: **Ecliptic grid**, **Kirkwood gaps** and
  **Belt at average distance**.
- The **Layers** list switches **Orbits · Labels · Moons · Asteroids · Comets · Custom · Belt** on and off. Moons and
  orbiting objects hide automatically when their orbit would be smaller than ~10 px on screen.
- **Simple / Full** (on the inspector; also **View ▾ → Full technical detail**) switches the inspector and the object form between plain-language summaries and the full
  technical detail. In Simple mode the inspector shows a status line (“Under thrust toward Venus · flip in 5.5 d · arrives
  2026-11-03 (in 8.6 d) · 665 km/s now”), distances from the Sun and Earth, the **signal delay** to Earth, speed, and the
  current trip (ETA, peak speed, delta-v); **Details** opens the technical tabs.
- A tip under the top row on first start lists the basic controls; close it with ✕ (it stays closed).
- The **eye** at the end of a row in the object list hides that body (marker, label and orbit) or custom
  object (with its route path); hiding a planet hides its moons too. The eyes in each group header show or hide
  the whole group. A body is visible only if its layer is on *and* it is not hidden individually. Hidden
  rows are dimmed and still found by the search; the hidden set is saved with the scenario.
- **Marker size** (in the Layers list, in the Chart look) sets the minimum on-screen radius of bodies (0 = true scale). Each body's minimum is scaled by
  (R / R<sub>Earth</sub>)<sup>0.3</sup>, clamped to 0.45–3×, so markers keep their size order at every zoom.
- **O** opens and closes the object list; **I** puts the inspector away and brings it back.
- The search box filters the object list; **Enter** goes to the first match, and the keys then work on it.

### The Scenic look

**Scenic / Chart**, at the top left of the view, switches between two ways of drawing the same Solar System. Positions, dates,
ships and routes are identical in both; only the drawing changes.

- **Chart** is the planning view the tool has always had: enlarged markers, orbit lines, grids.
- **Scenic** shows what is there. Every world is its true size and turns on its real axis, so the right side faces
  you on any date. The only light is the Sun's. Orbit lines, ships' routes, the grid, the belt cloud, asteroids and
  comets start switched off, so the sky has no lines in it; a note in the view says so, with a **Show the lines**
  button. **Orbits** in the Layers list brings orbit lines and routes back together, the other layers do the rest, and each
  look remembers its own settings. With the lines off, a ship or station you select still shows its own route or
  ring, and a world one of your own objects is at stays in view even when its kind is switched off. A world too far
  away to show a disc is a point of light of the right brightness and colour.
- **Going to a world** (a click on it or on its row) stops six of its radii away, on its sunlit side, so that you
  see the world; the Chart look still frames it with its moons' orbits. A moon inside its planet's shadow is dark,
  as it really is, and the inspector says "In the shadow of Saturn now".
- **Shadows and eclipses are real**: moons cross their planets as dark spots at the right times, Saturn shadows its
  rings and the rings shadow Saturn. The rings come from their measured brightness and transparency, with the Cassini
  Division and Encke Gap in the right places; they look different from the lit and unlit sides and glow when backlit.
- **Air**: Earth's blue limb and red twilight, the butterscotch haze of Mars, the orange murk of Titan, the thick
  cloud deck of Venus and the thin haze of Pluto come from one scattering model with each world's own numbers.
- **Brightness**: the view is exposed for whatever you look at, the way an eye adapts, so Neptune is as easy to see
  as Earth and stars fade when something bright fills the view. **View ▾ → True sunlight** fixes the exposure at the
  Earth value instead: Saturn is then about 90 times dimmer and Neptune about 900 times, which is true.
- **Quality**: **View ▾ → Scenic quality** (Automatic, Low, Medium, High). Automatic picks from your graphics card
  and steps down if the view gets slow. The view is redrawn only when something changes.
- **Honesty**: where nobody has photographed a surface, or a map has gaps, the app draws a plausible one and marks
  the world **partly illustrative** in the inspector ("About this picture"; a click gives the reasons). Sizes, positions, rotation, lighting and shadows are
  always real.

### View from here

Stand where your characters stand. Select a base, ship, station, fleet or probe and press **View from here** in the
inspector; or select any solid world, press **View from the surface…** and click the place on its globe.

- **Looking around**: drag to turn, mouse wheel for the field of view (100° wide angle down to a 2° telescope; it
  starts at 60°, about what an eye takes in). Double-click something to turn towards it. **Esc** leaves and puts
  the camera, the selection and the clock back exactly as they were.
- **On a surface** the horizon is level and at the right distance for the size of the world, and the sky turns as
  it really does there. Earth has a blue day and red sunsets; Mars a butterscotch day with a cooler glow round the
  setting Sun; airless worlds a black sky at noon. Stars fade when the Sun is up, as they do for an eye (**Show
  stars anyway** brings them back). On **Venus and Titan the sky is opaque**: from Titan's ground Saturn cannot be
  seen, and the app shows that; **Clear the haze (not real)** is there if you want to know what is behind it.
- **On a station or a parked ship** you are on its real orbit (a ship parked at a planet circles at its parking
  altitude, never at the planet's centre). **On a ship under way** you are where the ship is; under thrust "up" is
  the way the engine pushes the floor, and when coasting it is ecliptic north.
- **The panel** lists what is above the horizon in plain terms: direction, height, size ("Jupiter: 12.2° across,
  about 23 times as wide as the Moon from Earth"), how much is lit, how bright. **Next sunrise / sunset / Local
  noon / Next eclipse** move the story clock to that moment. **Copy description** puts a short factual paragraph on
  the clipboard for your notes. **Save picture** saves the view without the interface, up to 3840 × 2160.
- **Giving a base a place**: the object form's Co-located section has optional latitude, longitude and the height
  of the ground there, and a **Pick on globe** button. While you pick, the globe is lit evenly, like a map, a moon
  is shown from the side that faces its planet, and the pointer says what stands in that sky ("Jupiter 83° up ·
  night there now"). A base saved before this existed has no place; the first time you view from it the app asks
  you to click one rather than guessing. The place is used for drawing and viewing only: once its world shows a
  disc, the base's mark sits on its spot and turns with the world; trips still aim at the planet as before.
  Latitudes are measured from the centre of the world (on Earth within 0.2° of an atlas latitude).
- **What is real**: directions, sizes, phases, brightness, and the times of sunrise, sunset and eclipses (checked
  against NASA JPL Horizons). **What is illustrative**: the ground (its colour comes from the world's map at that
  spot, its stones and shape are generated) and the exact colours of the sky, which come from a simple model of
  each world's air.

### Time

**The clock** is always in sight at the bottom of the window: step back, play or pause, step forward, and the date. The
date is shown once and is itself the box to type in: click it, type a UTC date (`2187-03-14`, `2187-03-14 06:42`,
negative years for BCE) and press Enter, or use the little calendar beside it (years 1–9999). **More** brings out the
**step** (1 h · 1 d · 7 d · 30 d · 1 yr), the **speed** of time (real time to 10 years per second), **Reverse** and **Now**, and in
Full mode the Julian day. While time runs, and whenever the speed is not one day a second, a small line under the date says
how fast; it also says when time runs backwards and when a step is not one day. A warning appears outside the years the planets' positions are known for.

**The timeline** stands beside the clock:

- **Trips** are thin lines in the colours of their ships, story **events** carry their names. Events too close together for
  that are a number; a click on it opens the list. With more than six ships that have trips the lines become one grey band,
  brighter where more of them are under way, and only a selected ship has a line of its own. In a story with factions there
  is one thin line for each faction instead, in its colour. The **line above** says what is under way and what comes next ("Next arrival: Ardent at Mars
  in 18 days"); a click on it selects that ship.
- **More** opens a **lane for every ship**: each trip a bar from departure to arrival, labelled when there is room ("Earth →
  Mars"), with small marks on it (see [Automatic milestones](#automatic-milestones)). A flyby or a change of course on the
  way does not end the bar. A dashed line is a ship drifting with its engines off. In a story with factions the lanes are
  folded by faction and fleet (see [Factions and fleets](#factions-and-fleets)).
- **Click** the timeline to set the clock there, an event or a mark to go to it (if time is running, it stops there). In the
  opened lanes a click on a bar or a ship's name selects the ship, and the lane of the selected ship is lit.
- **‹** and **›** (**Shift + ,** and **Shift + .**) go to the previous and the next event, departure or arrival. A small number
  under an arrow says how many events lie outside the part shown.
- **Measure a gap**: drag along the dates and read the time between the two points ("6 d 4 h"). The ends settle on
  events, departures, arrivals and the clock close by. The button **Measure a gap** under More makes the next drag
  a measurement wherever it starts. The result stands above the timeline until a click somewhere or **Esc**. Hovering an event or a trip says how far it is from the
  clock.
- **Drag the blue handle** to move the clock (the 3D view, the inspector and the distances follow live, and playback
  pauses); **drag anywhere else** to move through time; the **mouse wheel** zooms about the pointer, from 1 day to 500
  years (with **Ctrl** over the lanes when there are so many that they scroll). Under More are the spans 1 d, 1 wk, 1 mo,
  1 yr, 10 yr and 100 yr, each from a little before the clock on; **Near the clock**, the view a scenario opens with; and
  **Whole scenario**, which shows everything, however many centuries, and says how long that is.
- Whenever the clock jumps (a typed date, **N**, a step, an event, a button in a dialog) the timeline goes with it; while
  playing, it follows the clock unless you are moving it. A scenario always opens near its clock; whether More is open is
  remembered in this browser.

### Commanding ships

Select a ship, fleet or probe: a bar with its commands appears over the picture, just above the clock.

- **Go to** (**G**) — fly to a destination and arrive matching its speed (rendezvous). **Intercept** (**T**) — reach it
  as fast as possible and fly through at the closing speed.
- After pressing either, the cursor becomes a crosshair. Point at a planet, moon, asteroid, another ship or a station:
  the planned path appears as a dashed yellow line and a tooltip gives the arrival date, trip time, peak speed and
  delta-v (Δv) — for a coast ship, the burn needed now and the arrival burn. Point at empty space to target a point on
  the ecliptic plane (a small marker shows it). **Click** to set the course; the confirmation has an **Undo** button.
  **Esc** cancels.
- The new course starts at the current simulation time, from the ship's actual position and velocity. The route is cut
  there and a *course change* stop records the ship's state, so the past is unchanged: scrub back and the ship is on its
  old path until the moment of the order.
- **Torch** ships (constant thrust, e.g. 0.3 g) burn toward the target, flip and brake (rendezvous), or burn all the way
  (intercept). The course is solved from the ship's real velocity — a ship racing toward Mars that is sent to Venus first
  kills its old velocity — and refined under the gravity of the Sun and the planets.
- **Coast** ships make one burn now and coast on a ballistic arc; the transfer time is the cheapest of eight between
  0.3× and 2.5× a Hohmann-like transfer (change it in **Set course…** or the route editor), and the arc is then
  integrated through the planets' gravity.
- **Cut engines** stops thrusting: the ship coasts on with its current velocity (the dashed line shows the next three
  years, through the Sun's and planets' gravity). After an intercept the ship also flies on past the target.
- **Drive** sets the torch acceleration, or coast, for the selected ship(s). **Set course…** opens the detailed version:
  destination (or a typed point), rendezvous or intercept, torch by acceleration or by **arrival date** (the acceleration
  is solved), or a ballistic coast with a duration scan.
- **Shift-click** more ships (in the view or the list) to command them together; one Undo reverts all of them.
- A course that would make two ships wait for each other (one's trip ending at the other, whose own trip ends at the
  first) is refused, with the reason: neither trip could be worked out.
- **A path through the Sun or a world.** The tool works a trip out as if the Sun and the worlds were points, so a
  path can go straight through one. Such a trip keeps its dates, and the inspector and the route form say so: "This
  path passes through the Sun." To go round, leave on another date, change the drive or, for a ship that coasts,
  give the trip another length (**Set course…**). A ship that starts or ends at a world, or in low orbit round it, is
  not said to pass through that world.
- The inspector's status line follows the ship: “Under thrust toward Mars · flip in 2.1 d · arrives …”, “Under thrust
  toward Hermes (intercept) · … · closing at 1,155 km/s”, “Engines off · drifting at 31 km/s”, “Parked at Earth”.

### Factions and fleets

You need none of this for a story with a handful of ships: as long as there is no faction, the list and the timeline are
plain. It is for stories with several parties and many ships.

**Factions.** Open the object list and choose the tab **Factions**, then **＋ New faction**. A faction has a name, a colour
and notes. **＋ Put things in…** lists everything you have, with tick boxes; a faction can also be chosen on the panel of
the selected object, under its name, and in its **Edit** form. Anything can be in a faction: ships, fleets, stations,
bases, probes. Each is in one faction at most.

- Everything in a faction takes its colour, in the list, the view and the timeline. The colour you gave a thing yourself is
  kept, and comes back when it leaves the faction.
- **A change of party.** A first faction holds for the whole story and nothing is asked. When something goes from one
  faction to another, or leaves its faction, the tool asks: **From this date on** or **For the whole story**. "From this date on" holds until the
  next change you have noted, if there is one: the days before and that later change stay as they are, and the question says both.
  "For the whole story" forgets the changes noted for single dates, and names them first. What it was in before, and will be in later, stands on
  its panel.
- The panel of a faction says how many ships, fleets and places it has, where they are, what is under way ("2 fleets and 2 ships under way (25 ships
  in all)", counted as on the timeline), and what of its is next to leave or arrive. **Show only** shows that faction alone.
- **Deleting a faction** deletes nothing else. What was in it is in no faction, with its own colour again.
- A story event can have a faction and a place too (both optional), in the form of the event.

**Fleets that hold ships.** **＋ New fleet…** on the Factions tab asks which ships it is made of. Or select several ships at one place
(**Shift** + click) and choose **Make a fleet of them…**; or select a ship and **Put in a fleet…**; or select a fleet and
**Add ships…**.

- Membership has a date: from the date on the clock the ship goes where the fleet goes, and what it did before stays as it
  was. The dialog also offers **From the beginning**, for ships that have made no trip yet; for a fleet that was formed on a date it is **From the
  day it was formed**. On that date the two must be at the same place; the list of ships says of
  each that cannot join why not. Ships and probes can be in a fleet, in one at a time.
- **What a ship was still to do goes when it joins**: in a fleet it makes the fleet's trips. Every dialog that puts ships in a fleet, or attaches
  a fleet to another, names the trips that would be taken off, ship by ship, before you confirm; then **Cancel** is the button that Enter presses. The line afterwards
  says what was taken off, and has **Undo**.
- **A ship in a fleet has the faction of its fleet, and keeps it when it leaves.** The dialog says so when that is another faction than its own, and the
  line says it when the ship leaves ("It stays with Navy"). A ship that you detach at the very moment you put it in is as it was before: its faction, and
  its trips too (its trips only as long as the page has not been reloaded since).
- **A fleet that is formed on a date, or ends on one** (Exists from / until, under Advanced in its form) does not take its ships with it: before
  and after they are ships on their own. When you give a fleet an end its ships leave it on that day, as if you had detached them, and a line names them;
  take the end off again, and those that left for that reason alone are in it again.
- In the view a fleet and its ships are one mark, with the number of ships. Its panel names the ships, says where it is going
  and what it is attached to.
- **Detach…** (or **Detach** on the panel of the ship) takes ships out of the fleet from this date on. Detached while the fleet is parked, a ship stays where it is.
  Detached under way, it finishes that trip and stays there.
- **Sending a ship of a fleet somewhere** (Go to, Intercept, Set course…) detaches it without a question. A line says that it
  has left its fleet, with **Undo**.
- When the fleet's past is changed, its ships are brought up to date in the same step. A ship that can no longer join on its date, because the fleet is
  no longer there or the ship itself is still under way, stays where it is, and a line says so. A fleet cannot be sent to a ship that leaves it
  only later: that is refused, with the reason.

**Fleets that travel together.** Select a fleet at the same place as another and choose **Attach…**. The two then travel as one
until you detach them; the fleet you chose sets the course, and each stays a fleet of its own with its name, its faction
and its ships. On the timeline a trip they make together is on the lane of each of them, striped in the colours of both factions (in two shades, if they are in the
same one) for as long as they are together, and the bar and the front of the lane say who travels with whom ("with Home Guard"). If the leading fleet is deleted, the others
keep the same trips and are no longer attached; the question says so.

**Many ships.**

- **The list** folds: a line for each faction, under it its fleets and single ships, under a fleet its ships. Click the arrow to open
  or close one. Searching opens what holds the matches.
- **The timeline** under **More** folds in the same way: a lane for a faction, in it a lane for each fleet and single ship. A
  closed lane shows its trips and any impact; flybys, close approaches and changes of course show on opened lanes only. (Impacts always show.)
- **Names that would lie on top of each other** at one world become one for each faction, "Navy ×32". Click it for the list of what is
  there: the ships, which of them leaves and when; click a name to select it. Elsewhere a name that would lie on another moves to the other side of its mark, or a
  line higher or lower, with a thin line to the mark. A fleet always shows its name and its number of ships. What still has no room is
  counted beside the marks, "+3", and a click lists it.
- **Trips**: with many ships, only the trips now under way are drawn, and the whole path of what is selected.
- **Only one part of it.** The funnel in the row on top offers your factions, tags and places. The list, the
  view and the timeline then show only that; for a place, what is there and what is on the way there (on the timeline the trips that lead there, not those that
  only leave from it). As long as it is on, **Only Navy ✕**
  stands in the row on top and the list is headed "Only Navy"; a click on the ✕ shows everything again. A search that finds something the filter hides says so, with a button to show it; and what is selected is drawn whatever the filter says. The filter changes only
  what you see: nothing in the story changes, and it is not saved. The scenario is always saved whole.

**Older versions of the tool.** A story with factions opens in an older version with every ship in its place at every date (tried
with six of them), because a ship in a fleet is saved as a ship parked at it. But an older version does not know
factions, and drops them when it saves. So before factions, or ships in fleets, are first saved in a story, the tool keeps a copy of the
story as it was among the earlier copies and says so. If an older version in the same browser has saved the story since, the
factions are put back when it is opened here again, and a line says how many. The same when a file that an older version has saved is brought in with
**Import**: if this browser still has the factions of that story, the import offers to put them back. (It has those of the story last
saved in it.) Otherwise, and with **Open a scenario file…**, they are gone from that file: the earlier copies of this version still have them. A story that only has
fleets and no factions loses nothing in an older version.

**Damaged data.** What cannot be read of factions (someone in a faction that is not in the story, a change without a date, two factions with one mark)
is named when the story is opened, like any other part that cannot be read, and the text is kept as it was before anything is saved over it.

### The asteroid belt

The **Belt** chip shows every known asteroid larger than about 10 km — absolute magnitude H < 13 in JPL's Small-Body
Database, 7,674 objects inside 6 AU — as a cloud of dots moving on their real orbits. Colours mark the inner belt
(inside 2.5 AU), the middle belt, the outer belt (beyond 2.82 AU), the Hilda group near 4 AU (in 3:2 resonance with
Jupiter) and the two Jupiter Trojan clouds 60° ahead of and behind Jupiter. Hover a dot for its name.

So, are there denser parts? Yes: the structure is real. The **Kirkwood gaps** (View menu) at 2.06, 2.50, 2.82, 2.95 and
3.27 AU are orbits that resonances with Jupiter have emptied; the Hildas and the Trojans are clumps held by Jupiter. The
gaps are gaps in *orbit size*: because most asteroid orbits are a little eccentric, a snapshot of true positions smears
them out, so **View → Belt at average distance** draws each asteroid at its semi-major axis (in the direction where it
really is) and the gaps stand out clearly.

For navigation or combat, though, the belt is empty space. All of it together has about 4% of the Moon's mass, and
kilometre-size rocks are typically millions of kilometres apart: a ship crossing the belt would not see a single
asteroid without a telescope. Density matters for where settlements and mining would plausibly be, not for dodging rocks.

### Adding objects and routes

**＋ Add** opens the editor. In Simple mode it asks for the name, type, colour, **drive** (ships, fleets and probes: torch
at a given acceleration, coast, or none), the **starting location** (pick a body, or **Click on map** and click a body or a
point on the ecliptic in the 3D view) and notes; everything else is under **Advanced**. Full mode shows everything: tags,
an optional existence window (the object is hidden outside it), and the motion model. In a **route**, each stop has an arrival and a departure time. Times
can be absolute (`YYYY-MM-DD HH:MM`, UTC) or relative to the previous time (`+20` days, `+12h`, `+1y`). Each
stop after the first has a **Leg** choice (the route default, torch rendezvous / intercept with an optional acceleration,
ballistic, ballistic intercept, brachistochrone, linear). **Torch** legs always solve their own arrival. For
brachistochrone legs, leave an arrival blank and give an acceleration (g): the arrival is solved iteratively
so the ship meets the target where it *will* be. Course changes made with the command bar appear as grey rows. The editor shows every leg's distance, duration, acceleration,
peak velocity and Δv (or departure/arrival v∞, burns and total Δv for ballistic legs) and refuses inconsistent
routes.

**Ballistic legs** are computed in two steps: the two-body Lambert arc appears immediately, and within a fraction of
a second it is replaced by a trajectory integrated through the gravity of the Sun and the eight planets and
corrected to arrive at the destination on time. For each leg you get:

- the hyperbolic excess speed **v∞** at departure and arrival, relative to the stop's body (for a station in orbit,
  relative to its planet);
- the **departure burn** from a circular parking orbit and the **capture burn** into one. Set a stop's parking
  altitude in the editor (blank = default: 300 km for rocky planets and large moons, 10% of the radius for gas
  giants, half the radius (at least 5 km) for small bodies; a station's own orbit when the stop is a station);
  Lagrange points and fixed points have no parking orbit, so the burn is the full velocity change;
- the leg's **total Δv**, the **three closest approaches** to other planets (distance and date; “close approach”
  inside two sphere-of-influence radii), a red **IMPACTS** badge if the path hits a planet, and the size of the
  N-body correction compared with the two-body solution.

Tick **flyby (no stop)** on an intermediate stop of a ballistic route to pass a planet without stopping (a moon
uses its planet's gravity). The inspector and editor then show the flyby analysis: v∞ in and out, the turn angle,
the periapsis altitude needed for that turn, and a verdict — *Unpowered gravity assist feasible*, *Needs powered
flyby: Δv ≈ X km/s*, or *Turn too sharp: periapsis below the surface*. The flyby point is marked with a small ring
on the path. The route total adds powered-flyby Δv to the burns.

**Brachistochrone legs** stay straight lines, but each gets a **gravity audit**: the peak engine acceleration needed
to hold the line against the Sun's and planets' pull, the Δv including gravity, the gravity loss, and a status —
OK, *Marginal: engine needs X% more thrust than rated*, or *Cannot hold a straight line at this thrust* (raise the
acceleration or fly that leg ballistic).

### Planner

**Tools ▾ → Travel planner** → choose from/to (any body or custom object) and the departure date, then:

1. *Brachistochrone, given acceleration* → duration, arrival date, peak velocity, Δv, and the gravity audit;
2. *Brachistochrone, given duration* → required acceleration (g and m/s²), peak velocity, Δv, and the gravity audit;
3. *Ballistic (N-body), given duration* → departure and arrival v∞, parking-orbit burns (editable parking
   altitudes at both ends), total Δv, closest approaches, transfer orbit, and a scan of durations from 60 days to
   3 years whose rows fill in with N-body numbers as they are computed.

The straight-line distance and one-way light time at departure are always shown. **Create ship from this plan**
opens the editor with a two-stop route filled in.

### Launch windows

**Tools ▾ → Travel planner → Launch windows** answers “when should my ship leave?”. It has two charts.

![Earth → Mars launch windows 2027–2029: porkchop plot of total Δv with the best transfer marked, hover read-out and the list of windows](docs/screenshots/09-launch-windows-porkchop.jpg)

#### Coasting ships: the porkchop plot

Each point of the plot is one possible coasting (ballistic) trip: leave on the date along the bottom, fall freely
around the Sun for the flight time on the left, arrive. The colour is what that trip costs — **dark is cheap**, bright
yellow is expensive or off the scale. Cheap trips bunch into dark islands: these are the **launch windows**. The plot
gets its name from their shape.

The cost is the **total Δv**: the burn that throws the ship out of a circular parking orbit at departure plus the burn
that captures it into a parking orbit at the destination (300 km for rocky planets and large moons, 10% of the radius
for gas giants, half the radius for small bodies, a station's own orbit when you leave from a station — the same rules
as ships' ballistic legs; you can change both altitudes). The **Colour by** menu also shows the departure v∞, the
arrival v∞ (the leftover speed relative to the planet once far from it) or the departure burn alone.

Why windows? A coasting ship spends months on a Sun-centred orbit, so it can only leave when the target will be at the
right place when it gets there. That geometry repeats once per **synodic period**, the time the two planets take to
return to the same positions relative to each other: about **every 26 months for Earth and Mars**, about **every
13 months for Earth and Jupiter** (Jupiter moves so slowly that Earth laps it every year and a month). A window usually
has two lobes: short trips that go less than halfway round the Sun and long trips that go more than halfway. Trips of
almost exactly half an orbit (180°) are left grey: their orbital plane is undefined and they would need an enormous
plane change.

How to use it:

- Choose **From** and **To** (any body or your own objects), the first departure date (default: the current simulation
  date), the **span** (6 months to 5 years), the range of flight times (default 60–600 days) and the grid (default
  72 × 60 = 4,320 transfers). The plot computes in the background in a fraction of a second; a progress bar and
  **Cancel** appear for large grids.
- **Hover** for the numbers of any trip: departure and arrival dates, flight time, both v∞, both burns and the total Δv.
  The white ring marks the cheapest trip (“best: 2028-11-23, 300 d, 5.86 km/s” for Earth → Mars).
- **Click** a point to select it: the planner switches to its ballistic mode with that departure and duration, refines
  the trip with the full N-body model and shows the same numbers a ship would (burns, closest approaches, impacts).
  **Create ship from this plan** turns it into a route.
- **Next windows** lists the cheapest trip of each window in the span (one per synodic period), with **Jump to date**
  (moves the simulation there) and **Use** (selects it). A window flagged *span start* / *span end* probably continues
  outside the span.

**Speed versus accuracy:** to compute thousands of trips in a moment the plot uses two-body transfers (Lambert's
problem with the Sun's gravity only). The trip you select is refined in the Sun + 8 planets N-body model, so its
numbers can differ slightly from the colour under the pointer.

#### Torch ships: the window curve

The second chart shows a constant-thrust ship's trip time (and peak speed) for every departure date in the span, for
the chosen acceleration (default 0.3 g) in **rendezvous** mode (flip and brake to match the target's speed) or
**intercept** mode (burn all the way). Its point: launch windows hardly matter to torch ships. At 0.3 g, Earth → Mars
takes 4–8 days whenever you leave — the spread is just the changing distance — while the cheapest coasting trip over
the same years swings from about 6 km/s to over 25 km/s. Torch ships cross the inner system in days, so the planets
barely move during the trip and nothing has to line up. Click the curve to plan that flight (the planner's
brachistochrone mode, with its gravity audit) and create a ship from it. The curve uses the gravity-free constant-thrust
solution starting from the departure body's own velocity; below about 0.01 g it is only indicative.

`npm run validate:porkchop` checks the launch-window maths (Earth–Mars minimum 5.5–6.5 km/s in the late-2028
window, synodic periods, window spacing for Earth–Jupiter, torch trip times).

### Measuring

Select an object and press **Measure to…**, then click a second object: a line with the distance (AU, million km)
and light time stays on screen until cleared. The **Distances** tab lists distance, one-way and round-trip light
time from the selection to the Sun, all planets, the Moon, sibling moons and every custom object.

### Events

**＋ Event** (under **More** on the timeline) adds a story event at the current time; **Events…** there (or **Tools ▾ → Story
events**) manages them (date, title, notes, colour, and if you like a faction and a place). They appear by name on the timeline; click one to go there. An event you add and leave without
typing anything is taken away again.

### Story tools

Three tools for working with the scenario as a story: milestones that come straight out of the routes, a
plain-text situation report, and a view of what an observer can actually see given the speed of light.

#### Automatic milestones

Every route yields its own milestones: **departures** (“Ardent departs Earth”), **flips** (the turnover of a
brachistochrone leg at its midpoint, or of a torch leg at its computed flip time), **flybys**, **close approaches** to a planet inside two sphere-of-influence
radii, **impacts**, **arrivals** (an intercept is marked with its closing speed), **course changes** and **engines off**
(from the command bar). Ballistic legs use their N-body results (closest approaches, impacts, v∞ and
burns); straight and constant-thrust legs are sampled along the actual path for approaches to every planet that is
not an endpoint. On the timeline a departure and an arrival are the two ends of a trip's bar, and the others are small
marks on it (a dashed line for a flip, a ring for a flyby, a dotted ring for a close approach, a diamond for a new course or
engines cut, a red dot for an impact). Hover a mark for the details, click it to go there. **Marks**, under **More**, hides
them, except impacts (remembered in this browser). The Events dialog
lists them read-only under **Derived milestones**, each with a Jump button. Milestones are recomputed (debounced)
whenever a route changes or a background N-body result arrives, and they are never saved to the scenario: story
events stay yours.

#### Situation report

**Tools ▾ → Situation report…** writes a Markdown report for any date (default: the current
simulation time). Choose the custom objects and natural bodies to include (by default every custom object, the
Sun, Earth, and the bodies the objects are at or travelling between), the distance unit (AU with million km or km,
or AU only), the speed unit (km/s, m/s or % of light speed), the look-ahead window (30 days by default) and whether
the pair table lists all pairs or only pairs with a custom object. The report contains:

- in a story with factions, everything by faction; a fleet once, with the names of its ships on one line (as it was on that date);
- one block per custom object with a plain-language status — “En route Earth → Mars, arrives 2026-10-28 12:58 UTC
  (in 4.5 d), 508 km/s; accelerating at 0.30 g, flip in 1.3 d”, “In orbit around Earth (altitude 35,793 km,
  period 23.93 h)”, “On the surface of Mars”, “Parked at Ceres”, “…; engines off, drifting (ballistic coast)” —
  its heliocentric position, its distance from the Sun and from Earth (AU and million km) and its signal delay to
  Earth (one way and round trip);
- a table of the included natural bodies;
- a table of distances and one-way signal delays between every pair of included objects and bodies;
- the derived milestones and the story events in the look-ahead window.

The tables are padded so they line up in a plain-text editor. **Copy to clipboard** or **Download .md**
(`<scenario> situation report <date>.md`). The numbers are the ones the inspector shows (same positions, same
light-time convention: straight-line distance / c).

#### Light-lag view

Turn on **Light-lag view** (in the **Layers** list; a dot on "Layers" says that it is on) and select an observer — a ship, a station, a planet. Every
other visible custom object then gets a ghost marker (a broken ring) at its *retarded* position: where it was when
the light now reaching the observer left it. The delay τ solves τ = |r<sub>obj</sub>(t − τ) − r<sub>obs</sub>(t)| / c
(four fixed-point passes). A faint line joins each ghost to the object's true position and a label says how old the
sighting is (“seen 5 min 8 s ago”); **+ planets** adds ghosts for the eight planets. Ghosts follow the camera's
focus-relative origin and update every frame while time runs. An object that ceased to exist less than τ ago is
still seen (“gone since”); one created less than τ ago is not seen yet.

This is what the observer's telescopes, radar and passive sensors would show at that moment — the only picture a
captain has. In a hard-SF space battle it is the constraint that shapes tactics: a ship 0.6 AU away is seen where it
was five minutes ago, and at 800 km/s that is 240,000 km behind where it really is; an order sent to it arrives
another five minutes later.

![Light-lag view from Earth: Ardent at its flip (true position, centre) and its ghost, seen 5 min 8 s ago, 236,000 km back along its path](docs/screenshots/light-lag-view.jpg)

Code: `src/sim/milestones.js`, `src/sim/report.js`, `src/sim/lightlag.js` (no DOM); `src/ui/timeline.js`,
`src/ui/milestonesSection.js`, `src/ui/modals/report.js`, `src/scene/lightlag.js` (self-contained THREE objects
and CSS2D labels); `src/ui/storyTools.js` wires them in; styles in `src/styles-story-tools.css`.

### Undo and redo

**Ctrl+Z** takes back your last change to the story and **Ctrl+Y** (or **Ctrl+Shift+Z**) puts it back. The two curved
arrows in the top row, to the left of **Add**, do the same; each says in its tooltip what it will undo or redo
("Undo: delete Olympus Base").

- **What can be undone:** every change to the story. Adding, editing and deleting objects, events and factions; what is in which
  faction or fleet; notes; a course
  given with G, T or **Set course…**; cutting engines; a drive; a base's place; the scenario's name; an import that is
  merged in. Making an event and giving it its title is one change. The last 100 changes, one at a time, in order. A
  change that is undone or redone is saved like any other.
- **What undo leaves alone:** the date on the clock, the look and the layers. They are ways of looking at the story,
  not the story. And the view never jumps because of an undo or a redo: if the thing you were following is taken
  away, the camera stays exactly where it is, and from there it follows the world that thing was at (the world of a
  base, of a station in orbit, of a ship parked there), or the Sun for something that was under way or out in space.
  **Re-centre** then turns the view to that world, or to the Sun, from the distance the camera is at; and that
  distance is what is saved, so the story opens on a view that can be read. If an undo brings back the thing you
  were following or had selected when it was deleted, it is followed and selected again, and a measuring line that
  ended at it comes back, unless you have chosen something else since: another object, an overview such as **Inner
  system**, **Re-centre**, or a pan by hand. The line that says what was undone also says where it is ("Undone:
  delete Gateway Station · in orbit around Earth"; for an event, its date).
- **The Undo button on a line.** After a delete or a new course a line offers **Undo** for exactly that change. The
  button is there only while that change is the latest one; as soon as you do anything else it is gone from the
  line, and Ctrl+Z steps back through the changes in order. (A step is never undone out of order.) Nor is it offered
  while a form is open or an event is being edited, just as Ctrl+Z is not; and when the change has been undone, the
  line goes.
- **While you type** in a box (a name, the notes, a date), Ctrl+Z is the usual undo of the typing in that box. Click
  outside the box to undo a change to the story. Everything typed during one visit to the notes box is one change.
  While a form is open, Ctrl+Z belongs to the form. After a slider, a tick box or a drop-down list the key works at
  once. In the list of **Story events**, Ctrl+Z takes back only the changes to events that you made in that list
  since you opened it, never something behind it (it says so when nothing of the list's own is left, wherever the
  keyboard is); while you are editing an event there, the key belongs to that edit: in one of its boxes it takes
  back the last typing in that box, and anywhere else it does nothing.
- **What undo does not bring back.** The list of changes lasts as long as the page is open: closing or reloading the
  page empties it (the story itself is saved, as always). And putting another story in the place of this one is not
  undone by Ctrl+Z: **New empty scenario**, **Load the example scenario**, an **Import** that replaces, **Open a
  scenario file…**, **Go back to an earlier copy…**, and loading the newer story from another tab. Each of those keeps
  the story you had among the earlier copies instead: **the scenario's name at the top → Go back to an earlier copy…** brings it back.
  (With a scenario file in use they also change which file is written, which is why they are not steps of undo.)

### Deleting

Deleting removes only the thing you delete, and nothing else moves: every other object is, at every date, where it
was before the delete. Nothing is left that refers to the deleted thing.

Before it deletes, the tool names everything that depends on the thing and says what becomes of each:

| What depended on it | What becomes of it |
|---|---|
| A ship docked at it, a base or habitat placed at it | It takes over the place and motion of the deleted thing, as a thing on its own. A ship docked at a station in orbit round Earth stays on that orbit; a ship riding a ship that has a trip takes over that trip, with the same dates. |
| A trip that starts from it, stops at it or ends at it | The trip keeps its dates and its path. The stop is then called "where Gateway Station was", and that place goes on moving exactly as the deleted thing would have moved: round its world, or along its own trip if it was a ship. |
| A fleet with ships in it, or with other fleets attached | The ships and the other fleets make the same trips on the same dates, each on its own. They are in no fleet, or no longer attached. The question names them in one line. |
| Something that kept a fixed distance from it | It goes on keeping that distance, from the place where the deleted thing would have been. |
| Anything, when the deleted thing was itself set aside | The deleted thing had no place to hand on, so what depended on it has none either and stays set aside until you edit it. The question says so. |

A trip to "where Gateway Station was" is a trip like any other: edit its departure, drive or acceleration and its
arrival is worked out again. When other things depend on what you delete, the question starts on **Cancel**, so
that Enter does not delete. After the delete a line reads "Deleted Gateway Station" with an **Undo** button, and
Ctrl+Z works as for any change.

### Objects that are set aside

An object whose place cannot be worked out is **set aside, never removed**. It stays in your story and is saved with
it. It carries a ⚠ in the list of objects, it is not drawn, and no trips are worked out for it or
from it. When the story is opened the tool says which objects are set aside, and why (if another message is up, this
one waits for it to close); select one to read what puts it right. Selecting it does not move the view, and what
needs a place (Go to, Intercept, Cut engines, Set course…, Follow, Measure) is greyed or left out for it, with the
reason. Its **Edit** form opens on the part that is wrong, with that part in view, shows nothing as chosen where the
thing it was at is gone, and says so in words; the warning at its top goes as soon as the form, as it stands, can
be worked out again. A ship that has a trip shows the trip in words where other objects show their starting
location: to give it a place instead, press **Replace the trip with a place…**, and saving that asks first, because
the trip's stops and dates go. There are three ways an object comes to be set aside:

- **It refers to something that is no longer in the story.** Deleting can no longer cause this, but until
  December 2026 it did, so a story saved by an older version of the tool can hold such objects. (One of them used
  to freeze the tool for a minute at every opening: a trip that started from a deleted station was worked out from
  the centre of the Sun.) Edit the object and choose another place or stop.
- **Things go round in a circle.** One ship's trip ends at a second ship whose own trip ends at the first, or two
  things are each placed at the other. Neither can be worked out. Give one of them another destination or place.
  A course or an edit that would make such a circle is refused, with the reason, in a moment and before anything is
  saved. Things that merely refer to each other are fine: a shuttle that left a ship, and is later met by that ship,
  is no circle; nor is a chase that sets out after the quarry has passed.
- **A figure saved for it cannot be read.** An orbit of size 0, or a word where a number belongs, in a scenario file
  that was changed by hand or damaged. The reason names the figure ("the size of its orbit"). Edit the object and
  enter it again.

An object that depends on one that is set aside is set aside with it, and comes back when that one is put right.

### Saving

> **Saving to a file of your own ("Save to a file…", "Open a scenario file…") is not finished. It is switched off in
> both editions as delivered**: `standalone/SolarSystem.html` in this repository and the full edition are built with
> `--no-story-file`. In them nothing on the page leads to a file of yours, a file remembered from an earlier build is
> neither read nor forgotten, and Help does not speak of it. How far the feature is, what is proven and what a random
> tester still finds, is under "The unfinished part" below.

**What the delivered editions do.** Every change is saved within a few seconds in the browser (`localStorage`, key
`ssm.scenario.v1`), as it always was. The app keeps earlier copies (one for each of the 14 most recent days on which
the scenario changed, and the 20 most recent copies made before a scenario was replaced; **the scenario's name at
the top → Go back to an earlier copy…**). If the browser's storage refuses a save, one line under the top row says so
and offers **Download a copy**. If the saved text cannot be read on opening, it is set aside, not replaced by the
example. If the same scenario is saved from another tab, this tab stops saving, keeps what it holds as a copy and lets
you choose. To have a file of your own, use **the scenario's name at the top → Download a copy**, regularly.

#### The unfinished part: saving to a scenario file

**State (2026-12-25).** The feature was rebuilt after a second hostile review found ways to lose a scenario (the build
log has the account). It is in the source, with its tests, and it is switched off in what is delivered, because a
random tester still finds rare faults in it faster than they are understood and fixed.

- **To try it:** `npm run dev` has it on. So does a build without the switch:
  `node scripts/build-edition.mjs --edition light --out <a folder of your own>` (or `npm run build:standalone`, which
  overwrites the delivered file: build that one again with `-- --no-story-file` afterwards).
- **What is proven.** The unit tests of the rules and the engine on a pretend disk (124). The random tester's fixed
  1,000 sequences, which are part of the unit tests. 20,000 sequences from seed 1, the same with no failing disks,
  and the same with a Save dialog that empties the chosen file: no rule broken in any of the three (run on the code
  after the first of the fixes below, not repeated after the later ones). One click-through test for each of the
  fourteen promises the tester's model makes of the interface, each shown to fail when a deliberate fault is put
  into the interface. 40 more click-through tests of the feature in the built page.
- **What is not proven.** The 200,000 fresh sequences that were asked for did not pass: 125,000 were run, in two
  ranges nothing had been developed against (from seeds 3,000,000 and 4,000,000), and they kept finding new kinds of
  fault, about one in every 25,000 sequences. Seven kinds were real faults and are fixed, each with a unit test.
  After the last fixes no long run was made at all. The real Save dialog, the browser's real permission question and
  a real disk were never tried (the tests use a pretend disk).
- **Faults the tester found, now fixed** (the seed is one sequence that showed it; `node tests/lib/story-fuzz/cli.mjs
  --seed <n>` tells it step by step): between two tabs of a scenario without a tag, the older one could be the
  highlighted button (5442); with the browser's storage full, a change kept only as a copy was pushed out by twenty
  later copies (3017677); after "Go back to an earlier copy…" and a reload, the earlier state was written over the
  file without a question and without keeping what the file held (3006662); with a copy store that did not answer,
  the highlighted button between two tabs was the one for an earlier save of the other tab (3016168); the same when
  the other tab had loaded another scenario a moment before (3032755); "saved" stood for more than five seconds
  after coming back to the tab, because the look at the file waited behind a store that did not answer (4011004);
  "Write it again" for a file that was not where it was acted twenty seconds late, after the file had come back and
  been moved away again (4028330).
- **What the tester still reports on fresh sequences.**
  1. *A state after Undo counted as lost* (seed 3023183). Tab 1 and tab 2 are open on one scenario. Tab 2 changes an
     object; tab 1 loads that. Then, at the same moment: tab 2 changes an object again, tab 1 changes one and takes
     it back with Ctrl+Z, and tab 1 is closed. The tester says the state after the Undo is nowhere. Its content is
     letter for letter the version tab 2's saved version grew out of, so nothing he made is missing; the tester
     counts versions by its own numbers, not by content. Left for the tester's author to decide.
  2. *The same in a tab that is behind* (seeds 4006417, 4064235, 4069253). The browser's store for copies refuses
     new copies. Tab 1 changes an object; tab 2 is opened and changes one too, so tab 1 is behind. Tab 1 changes an
     object, takes it back with Ctrl+Z, and is closed. Again the content after the Undo is that of an earlier
     version of what is kept.
  3. *An Undo the browser forgot* (seed 4010008). Change an object; "Save to a file…"; reload; change an object; take
     it back with Ctrl+Z; at once reload, and the browser hands the page storage that is a moment old (Chrome has
     been seen to do this to a page opened from disk); click "Keep saving to …". The page now holds the change that
     was taken back, as the later version, and writes it to the file, which held the state after the Undo. The
     Undo is lost. Nothing in the browser or the file tells the tool that a later state existed. **Not fixed.**
  4. *One more kind, not looked at.* The last run was stopped by order while it was at about seed 4,085,000; it had
     counted one kind of failure in seeds 4,075,000 to 4,079,999 and had not yet printed which.

With the feature switched on, the app works as follows. (What is said of the earlier copies, of saved text that
cannot be read and of two tabs holds in the delivered editions too.)

**In the browser.** `localStorage`, key `ssm.scenario.v1`. This is as it always was.

**In a scenario file, once you have chosen one.** **The scenario's name at the top → Save to a file…** first says what
the browser's Save dialog does, then opens it for `<name>.solarsystem.json`. After that every change to the scenario is
also written to the file, and the label beside the scenario's name shows the file's name and how it stands. The file is
the same scenario document as an export (format version 1, below), so any copy of the app can open or import it. While
only the clock or the camera moves, the file is rewritten at most once a minute.

- **Coming back.** The app remembers the file. The browser decides whether it may be used again without asking:
  Microsoft Edge 159, for a page opened from disk, asks on every visit and only after a click. So each time the app is
  opened the label reads **Keep saving to …**; click it, the browser asks “Allow this site to edit …?”, and the answer
  is **Allow** (Edge highlights “Don't Allow”). Nothing is laid over the view for this. Until then changes go to the
  browser only; afterwards the file is brought up to date. Where a browser does not ask, saving just carries on. If the
  remembered file belongs to another scenario than the one on screen, the label reads **Open …** instead.
- **One road to the file, and it begins with a read.** Nothing in the app remembers "the file is up to date". Every
  write goes the same way: read the file as it is now; decide from what was read; keep first what would be replaced;
  write into the browser's temporary file; read the real file once more just before the swap and give up if it has
  changed; read back afterwards. A read that fails is never taken to mean "nothing there".
- **"Saved" is what the file was found to hold.** The label says **saved** and a time only while the last completed
  read of the file found exactly the scenario that is on screen. From the first change until the read-back it says
  **saving…**. A write whose end the browser never reports is in doubt: the label says **NOT saved**, and nothing more
  is written to that file until a read has shown what it holds.
- **When the file is looked at.** A page is not told when a file changes on disk. The app reads the file when you come
  back to the tab, once a minute while the tab is in view, before every write, and on **Try again**. A change made
  elsewhere is found at the next of those moments, not sooner.
- **The order of versions is recorded, never guessed.** A scenario carries a tag, a counter and the list of its last
  40 versions (`"story": { "id", "rev", "past" }`) in the browser's copy and in the file. The browser's copy also says
  which version of the file it grew out of (`"fileBase"`, never written to the file). The file is written without a
  question only when it holds a version the scenario on screen grew out of. In every other case the app asks:
  **Use the file** is highlighted only when the file's own list of versions names exactly the version this browser has
  (the file went on from here, and nothing was changed here since); when both have changes, or one of them was saved
  by an older copy of the app, which keeps no record, **no button is highlighted**; another scenario, or the app's own
  example after the browser's text was lost, is **not offered for writing into the file** at all. Each question has a
  number; an answer counts only for the question it was given to, and if the file has changed meanwhile the question
  is put afresh.
- **Kept first, and checked.** Whatever is about to be replaced (the file's content when it is not a plain
  continuation, the scenario on screen) is stored as a copy and read back. If the copy cannot be made, nothing is
  replaced: a message offers that text to be saved as a file, and **Go ahead** becomes available only when it has been
  written where you said and read back (in Firefox, which cannot tell a page that: "after you have saved the
  download"). Only the copy of that very text is then skipped.
- **Choosing a file that already exists.** The browser's Save dialog can empty an existing file before the page is
  handed it, so the message before the dialog says to choose a new name and points to **Open a scenario file…** for
  an existing one. If the chosen file still holds something when the app gets it, the app shows what it holds, with no
  button highlighted, and replaces only that very text, which is kept among the earlier copies first.
- **A different scenario does not go into the file.** New empty scenario, Load the example and Import with Replace keep
  the present scenario as a copy, leave its file exactly as it is, and start the new one in the browser only, until you
  choose Save to a file… for it. Their question brings the file up to date first where that needs no question, and
  says whether the file holds the scenario you have now. **Go back to an earlier copy…** goes by the copy's own tag:
  an earlier state of the file's scenario stays with the file; a copy of another scenario leaves the file alone; a
  copy from before tags were recorded is asked about, both ways, with nothing highlighted. **Open a scenario file…**
  switches to the opened one.
- **Nothing in a scenario is dropped.** A field the app does not know stays on its object, event or document. An
  object or event it cannot read at all (a newer version may have written it) is not shown; the app says so, carries
  it along as it was found and writes it back in its place. The fingerprint that tells one version from another
  covers the name, the objects, the events, the hidden list, the layers, the factions, the unknown fields and what is
  carried along; not the clock or the camera.
- **Files that need a question.** A file whose faction data is damaged is named as such before it is opened, kept as
  it is among the copies, and not written to until you say so. A file from before the positions were corrected has
  its original text kept and offered as a download before it is rewritten with the new dates. A file in a newer
  format version is left exactly as it is and cannot be replaced from here. For a file that is empty, cannot be read
  or is no longer where it was, the app asks, and no button that writes is highlighted.
- **Another computer.** Wait for "saved", copy the file across and choose **the scenario's name at the top → Open a scenario file…** there.
  A change made in the last second before the app is closed is in the browser and reaches the file on the next visit
  to this computer: a browser does not let a page finish writing a file while it is closing.
- **Earlier copies.** One for each of the 14 most recent days on which the scenario changed (the scenario as it was left
  that day; a dated copy is only ever replaced by a version known to contain it), plus a copy whenever a scenario is
  about to be replaced, of which the 20 most recently kept stay. They are counted by a running number, not by the
  computer's clock, so a wrong clock deletes nothing. **The scenario's name at the top → Go back to an earlier copy…** lists
  them by date, opens one (the present scenario is kept as a copy first) or downloads it. They are kept in the browser
  (IndexedDB, database `ssm-story`). Click the label, then **Keep the earlier copies in its folder too…**, and they are
  also written as ordinary files in a sub-folder beside the scenario file, “<name> - earlier copies”. For that the browser
  must be given the folder the scenario file is in; it refuses a whole Documents, Desktop or Downloads folder, so keep
  the scenario in a folder of its own.
- **When saving fails.** The label says **NOT saved** or **NOT saving** and one line under the top row says why (the
  browser's storage is full; the file is open in another program, read-only, gone, or the write has not finished after
  20 seconds; the browser was not allowed to write). The line covers no control, its reason is never cut short (a long
  file name is shortened instead), and it can be put aside; the label keeps saying it.
- **When the saved text cannot be read on opening** (cut short, or written by a newer version of the app) it is not
  replaced by the example. It is set aside as it was found (`ssm.scenario.v1.damaged`, and among the copies),
  nothing is saved over it, and nothing at all is written to the scenario file, until the message about it has been
  closed. The message comes up at once, before the scenario file has been looked for.
- **Two tabs.** A tab that has changed nothing writes nothing. A tab that finds the scenario saved from another tab
  after it loaded stops saving and says so. What it holds is kept as a copy at once, and again with every change, so
  work done there is never on screen only (if the copy store refuses, it says so and offers a download; closing such
  a tab brings the browser's "Leave?" question). It offers both ways on: **Load what the other tab saved** is
  highlighted only when that is a later version of what this tab had and nothing was changed here; beside an older
  copy of the app, or when both have changes, nothing is highlighted. New, Load the example, Import and Open a
  scenario file… put that choice first in such a tab.
- **What a page cannot do.** It is not told when a file changes; it cannot lock a file (a change by another program
  in the thousandths of a second between the last read and the swap goes unnoticed); it cannot stop a write that the
  browser has begun to close; the "Leave this page?" question is the browser's, and can be switched off there; and
  the real Save dialog and the browser's real permission question cannot be driven by a test (see the build log).
- **Firefox** has no way for a page to write to a file of yours. There the label says "In this browser only";
  **the scenario's name at the top → Download a copy** gives a file, and the earlier copies and the messages work as above.
- **A build without it.** `node scripts/build-edition.mjs … --no-story-file` makes an edition that cannot reach a file
  of yours at all: no menu items, no label, a remembered file neither read nor forgotten. The scenario is kept in the
  browser, with its earlier copies, as in every build.

**The scenario's name at the top → Download a copy** (the old Export) downloads `<name>.solarsystem.json`; **the scenario's name at the top → Import**
previews a file and merges it into, or replaces, the current scenario. The same menu starts a new empty scenario or
reloads the example. Rename the scenario with **Rename…**, the first item of that menu.

Code: `src/sim/storyRules.js` (the rules, no browser needed), `src/sim/storyFile.js` (the file, the copies),
`src/sim/fileAccess.js` (the browser's file functions and IndexedDB), `src/ui/storyFileUi.js` and
`src/styles-story-file.css` (what is shown). (The source says "story" where the app says "scenario": the names of
the files and functions were left as they were.) Tests: `tests/numeric/story-file*.test.mjs` (the rules and the
engine on a pretend disk), `tests/lib/story-fuzz` with `tests/numeric/story-file-fuzz.test.mjs` (a random tester
written by another hand: thousands of sequences of edits, visits, two tabs, a second computer and failing disks, with
a record of its own of what must never be lost; `node tests/lib/story-fuzz/cli.mjs --seeds 20000` runs more),
`tests/e2e/story-file.spec.js` and `tests/e2e/story-promises.spec.js` (click for click in the built page).

### Keyboard shortcuts

| Key | Action |
|---|---|
| `Space` | Play / pause |
| `,` / `.` | Step back / forward |
| `Shift` + `,` / `Shift` + `.` | Previous / next event, departure or arrival |
| `[` / `]` | Slower / faster |
| `N` | Jump to now |
| `O` / `I` | Open or close the object list / put the inspector away or bring it back |
| `G` / `T` | Selected ship(s): Go to / Intercept — then click a destination |
| `C` | Re-centre the view on the followed object |
| `Ctrl+Z` | Undo the last change to the story |
| `Ctrl+Y`, `Ctrl+Shift+Z` | Redo what was undone |
| `Esc` | Close dialogs and menus, clear a gap measured on the timeline, cancel targeting or measuring, otherwise clear the selection |
| Right-drag, shift + drag | Pan |
| Double-click | Re-centre on (or follow) the clicked object |
| Shift-click | Add a ship to the selection |
| `Enter` (in search) | Focus the first match |

## Scenario JSON format

```json
{
  "version": 1,
  "name": "My Story",
  "savedAt": "2026-10-12T04:37:31.600Z",
  "objects": [
    {
      "id": "c0ffee", "name": "ISV Kestrel", "type": "ship", "color": "#ff8800",
      "notes": "Fast courier", "tags": ["Navy", "Act 2"],
      "existsFromJd": null, "existsUntilJd": null, "showPath": true,
      "motion": {
        "kind": "route", "profile": "brachistochrone", "accelG": 0.3,
        "stops": [
          { "ref": "earth", "arriveJd": null, "departJd": 2461334.5 },
          { "ref": "mars", "arriveJd": 2461341.04, "departJd": null }
        ]
      }
    },
    { "id": "gw", "name": "Gateway", "type": "station", "color": "#5aa9ff", "notes": "", "tags": [],
      "existsFromJd": null, "existsUntilJd": null, "showPath": true,
      "motion": { "kind": "orbit", "parent": "earth", "aKm": 42164, "e": 0, "iDeg": 0, "omDeg": 0, "wDeg": 0, "m0Deg": 0, "epochJd": 2461325.5 } }
  ],
  "events": [ { "id": "e1", "jd": 2461334.5, "title": "Kestrel departs", "notes": "", "color": "#ffcc66" } ],
  "view": { "jd": 2461325.5, "focus": "earth", "selection": null, "toggles": { "orbits": true, "labels": true },
            "markerPx": 4, "cameraDistance": 0.0064, "hiddenIds": ["jupiter"],
            "sidebarCollapsed": true, "inspectorCollapsed": false, "sheets": true, "timelineSpan": 365.25 }
}
```

Ships, fleets and probes may carry `"drive": { "kind": "torch", "accelG": 0.3 }` (or `{ "kind": "coast" }`, `{ "kind": "none" }`;
without it the drive is inferred from the route). A stop may carry `"leg": { "profile": "thrust", "mode": "rendezvous", "accelG": 0.3 }`
defining the leg that arrives there (`profile`: `thrust` · `ballistic` · `brachistochrone` · `linear` · `drift`;
`mode`: `rendezvous` · `intercept`); otherwise the route's `profile` applies. Commands add course-change stops
`{ "ref": null, "kind": "waypoint", "x", "y", "z", "vx", "vy", "vz", "arriveJd", "departJd", "aborted": { …the stop the ship
was flying to… } }` (AU, AU/day) and, for objects that were not on a route, a first stop
`{ "ref": null, "kind": "hold", "motion": { …the previous motion… }, "departJd" }`. Deleting an object keeps its
whole motion (an orbit, a place on a world, or a whole route with its stops, if it was a ship) **once**, under a name,
in the optional top-level table `"kept": { "gone:…": { "was": "Gateway Station", "motion": { … } } }`, and turns the
stops that stood at it into `hold` stops that say that name: `{ "ref": null, "kind": "hold", "was": "Gateway
Station", "keptId": "gone:…" }`. They may stand anywhere in a route; `was`, the deleted object's name, is what the
stop is called on screen. (Such a stop also carries `x, y, z`: where its place is at the stop's own date, for a
reader of the file. The tool does not read them.) Something that kept a fixed distance from a deleted object keeps
it in the same way: its orbit has `"parent": null`, `"parentKeptId": "gone:…"` and `"parentWas"`, its name. A kept
motion may itself say the names of others (the course of a ship that called at something deleted earlier); an id
that begins with `gone:` is never an object of the story, and what a name stands for never changes: a kept motion
that has to change is written again under a new name. Stories saved before 24 December 2026 wrote a copy of the
motion into every such stop (`"motion": { … }` beside `was`, `"parentMotion"` in an orbit), copies inside copies;
they are still read, and are rewritten into names when they are opened. A copy of the tool from before that date
does not know the table: it sets such objects aside, and loses the table if it saves. A route that ends at a waypoint with a
non-zero velocity, or with an intercept leg, drifts afterwards. The stop data fully determines every solution; nothing
else is stored. `view.toggles` also has `belt`, `kirkwood` and `beltMean`.

`hiddenIds` lists bodies and objects hidden with the eye toggles; `timelineSpan` is the span the
timeline last showed, in days, for older copies of the tool (this one always opens near the clock). `sidebarCollapsed` and `inspectorCollapsed` say whether the object list and the
inspector are put away; `sheets` (optional) says that they were set while the two were sheets over the picture: without it
the scenario opens with the list closed and the inspector there when something is selected. Route stops may carry `"parkAltKm": 400` (parking-orbit altitude for
the burns at that stop) and `"flyby": true` (an intermediate stop passed without stopping: `arriveJd` equals
`departJd`).

Times are Julian Dates (UTC). Other motion kinds:
`{ "kind": "colocated", "parent": "mars", "label": "Surface" }` (optionally with a place on the surface:
`"lat": 18.65, "lon": 226.2, "altM": 0`, in degrees, east-positive, latitude from the centre, altitude in metres above
the reference surface; used for drawing and for *View from here* only; the format is still version 1 and files
without these fields are unchanged),
`{ "kind": "lagrange", "primary": "earth", "secondary": "moon", "point": "L2" }`,
`{ "kind": "fixed", "x": 1.2, "y": -0.4, "z": 0 }` (heliocentric ecliptic J2000, AU).
Route stops may use `"ref": null` with `x, y, z` (AU) for a fixed point. Body ids are lower-case names
(`earth`, `io`, `ceres`, `hale-bopp`, `tempel-1`; the asteroid 52 Europa is `europa-52`).

**Factions and fleets** use optional fields; the format is still version 1, and a scenario without them is written exactly as before.
Top level: `"factions": [ { "id": "f1", "name": "Navy", "color": "#4da3ff", "notes": "" } ]`. An object may have `"faction": "f1"`
and, when it changed on a date, `"factionWas": [ { "until": 2461500.5, "faction": "f2" } ]` (what it was in before that date; `null`
for none). An event may have `"faction"` and `"place"` (the id of a body or an object). `color` stays the object's own colour.
A ship in a fleet is a ship parked at the fleet, marked `"joined": true`: from the beginning
`{ "kind": "colocated", "parent": "<the fleet>", "joined": true }`, or from a date on a route stop
`{ "ref": "<the fleet>", "joined": true, "arriveJd", "departJd", "leg": { "profile": "linear" } }`. A fleet attached to another is the same. The
place where it left is a stop with `"left": true`, and `"along": true` in the `leg` after it says that it finished the trip
the fleet was on. `"atWorld": true` on a stop at a fleet (a trip that ends at one, or that starts from one that is docked at) says that the stop counts as
the world where the fleet stands on that date, as a stay with `joined` always does: the trip is then worked out as if it left that world, or arrived there, itself. A stop
at a fleet without it, as in every story saved before fleets held ships, is worked out as it always was.

Three optional top-level fields say which version of a scenario a document is; the format is still version 1, files
without them open as before, and older copies of the app ignore them (and leave them out when they save):
`"ephemeris": 3` (which correction of positions the solved times belong to),
`"story": { "id": "k3f9zq81abx2m7", "rev": 42, "past": ["41:2.9f3c…", "42:2.1b7e…"] }`
(a tag for the scenario; a counter that goes up each time the scenario itself is saved changed; `past`, the last 40
versions it went through, each as counter and fingerprint, by which one version is known to have grown out of another;
and `"example": true` on the app's own example for as long as it has not been changed; a scenario file is never
overwritten unless it holds a version the scenario on screen grew out of), and, in the browser's own copy only,
`"fileBase": { "id", "rev", "d" }` (the version of the scenario file that copy grew out of; `d` is a fingerprint of the scenario)
and `"fileTried"` (versions whose writing to the file was begun since then and not yet seen to have arrived: a file
later found to hold one of them is this scenario's own). An item of `"objects"` or `"events"` that this version cannot read, and any field it does not know, is
written back as it was found.

## Accuracy & data sources

- **How far to trust a position**: the inspector says it for every world, for the date the clock shows, in the line that
  begins with "Position:" ("within about 0.17° (1,900 km) of NASA JPL on this date, seen from Jupiter"). The figure
  comes from measuring the app against JPL Horizons at thousands of dates from 1900 to 2300 (`npm run
  measure-accuracy`, stored in `src/data/accuracy.json`) and is rounded up. The badge "Position uncertain" means more
  than about 1° off, a date nobody has checked, or a world whose place JPL itself does not know. `npm run
  validate:accuracy` checks the figures against JPL positions that the measurement did not use.
- **Planets**: JPL/Standish Keplerian approximation ([approximate positions of the planets](https://ssd.jpl.nasa.gov/planets/approx_pos.html)),
  valid 3000 BC–3000 AD. Measured from 1900 to 2300, at most: Mercury, Venus and Earth 0.015° (32,000 km for Earth),
  Mars 0.06° (200,000 km), Jupiter 0.2° (2.7 million km), Saturn 0.36° (8.8 million km), Uranus 0.28° (13.4 million
  km), Neptune 0.1° (7.6 million km). Good for story geometry, not for navigation.
- **Moon**: truncated Meeus series (*Astronomical Algorithms*, ch. 47), about 0.02° (150 km) in this century and at
  most 0.05° (290 km) by 2300.
- **Asteroids, dwarf planets and comets** (the 73 with names): each follows the orbit [JPL Horizons](https://ssd.jpl.nasa.gov/horizons/)
  has for it from 1900 to 2300, including the slow changes the planets make to it. Seen from the Sun, dwarf planets,
  main-belt asteroids, Trojans and centaurs are never more than about 0.01° from JPL (Ceres and Vesta in 2187: about
  10,000 km), near-Earth objects and comets never more than about 0.02°. Pluto is placed at the balance point it
  shares with Charon. `npm run validate:small-bodies` checks every one of them.
  - **What nobody knows**: after a very close pass of a planet JPL itself cannot say where a body will be. The app then
    shows JPL's best guess and the inspector warns of it. JPL's orbit is certain to less than half a degree until about
    2106 for Apophis, 2118 for Borrelly, 2135 for Bennu (where the orbit ends), 2172 for Giacobini-Zinner, 2210 for
    Wirtanen, 2222 for Churyumov-Gerasimenko, 2244 for Encke, 2256 for Ryugu; for Hartley 2 from 1942 to 2185, for
    Wild 2 from 1932 to 2080.
  - **Comets** are also pushed by their own jets, a little differently at each return. Halley's returns of 1910 and 1986
    come out within half a day; a comet with strong jets can be days off a century away (Encke in 1901: 5 days,
    Giacobini-Zinner in 1900: 15 days). That was measured against the orbit JPL worked out for each past return: for a
    past return the inspector gives the figure, for one too far ahead it says the comet may be days early or late.
  - **Before 1900 and after 2300** each body goes on along its last orbit. A century outside, main-belt asteroids and
    dwarf planets are usually within 2° (the worst, Davida, 10°); the others may be anywhere on their orbit.
- **Moons**: a long-term mean orbit for each moon (a slowly turning ellipse in a slowly turning plane), fitted to [JPL Horizons](https://ssd.jpl.nasa.gov/horizons/) over 1900–2300, or as far as Horizons goes (Saturn's moons to 2249, Neptune's and Pluto's to 2199, Himalia to 2198). The 22 moons that keep one face to their planet take their position along the orbit from their IAU rotation model, so they stay locked at any date. Error as seen from the planet, over the fitted years: typically under 0.2°; at worst 0.65° for 21 of the locked moons and 1.2° for Ariel; Himalia up to 2.4°, Hyperion up to 4.5° (it is in resonance with Titan), and Nereid under half a degree most of the time but briefly up to 13° as it whips through its closest approach. Outside the fitted years the orbits keep turning at the fitted rates and stay locked, but nothing checks them there. `npm run validate:moons` checks every moon against Horizons at ten dates across 2000–2200. Re-run the fit with `npm run fetch-data -- --moons`.
- **Rotation**: pole and prime meridian of 47 bodies from NAIF's `pck00011.tpc` (the IAU 2015 models with their periodic terms), checked against Horizons sub-observer points to 0.11° or better (`npm run validate:rotation`). Earth turns on UT. A body with no published orientation gets a stable made-up one and is marked illustrative.
- **Ballistic legs**: integrated (adaptive Dormand–Prince 5(4)) in the gravity of the Sun and the 8 planets — Earth
  and the Moon act as one body with their combined mass at the Earth–Moon barycentre — and targeted by differential
  correction from the two-body Lambert solution so the ship arrives on time. **Patched-conic endpoints**: the
  departure and arrival planets' gravity is switched off inside their sphere of influence (ramping back to full
  strength by 2 SOI radii), and the departure / capture burns are computed from the hyperbolic excess speed for a
  circular parking orbit. Moons, dwarf planets and asteroids do not perturb trajectories. If targeting does not
  converge, the two-body arc is shown with a warning.
- **Flybys** are patched conics: the heliocentric path is continuous in position but kinks in velocity at the flyby
  planet; the turn is checked against the periapsis it needs (unpowered if the v∞ in and out agree within 3% and the
  periapsis clears the surface by 5%); the hyperbola inside the sphere of influence is not modelled in detail.
- **Torch legs** (commands and the “Torch” leg profile): constant thrust in two phases (burn, flip, burn) from the ship's
  actual state to the moving target, first solved without gravity (`src/astro/maneuver.js`, ~1 ms) and then refined by
  shooting through the gravity of the Sun and the 8 planets (the departure and arrival planets' pull is switched off near
  them, as for ballistic legs; 10–80 ms). Matching position and velocity (rendezvous) or position only (intercept, with the
  closing speed reported). Below ~0.003 g the refinement may not converge; the gravity-free solution is then shown and
  flagged.
- **Drift** (engines off): integrated in the Sun + 8 planets field for four years (impacts flagged), two-body beyond.
- **Asteroid-belt cloud**: SBDB osculating elements (H < 13, a < 6 AU, 6 significant digits) propagated as fixed Kepler
  orbits. The belt as a whole looks as it should at any date, but a single dot can be tens of degrees from its true place a
  century or two away. The dots of the named asteroids are the exception: they stand where those really are.
- **Brachistochrone legs** are straight lines at constant thrust with a midpoint flip; gravity does not bend them but
  is accounted for by the gravity audit (required engine acceleration and Δv). Constant-thrust legs below ~0.01 g are
  outside the model's validity: the Sun's pull at 1 AU (0.0006 g) becomes comparable to the thrust and a straight
  line is no longer a meaningful trajectory.
- **Light time**: straight-line distance / c, no relativistic corrections.

`npm run validate` checks the core against Horizons reference vectors (Earth, Mars, Jupiter, Neptune, the Moon),
checks the Kepler, Lambert, universal-propagation and Lagrange code for self-consistency, and then runs the N-body
checks (integrator vs two-body propagation, perturber cache, targeting Earth→Mars and Earth→Jupiter→Saturn,
flyby and parking-orbit formulas, brachistochrone gravity audits at 0.3, 0.01 and 0.0005 g) and the torch-maneuver checks
(the classic brachistochrone as a special case, Earth → Mars rendezvous and intercept with real velocities, a mid-course
retarget to Venus, arrival-time solving, gravity refinement at 0.3 and 0.01 g, chasing another thrusting ship).

## Publishing to GitHub Pages

The repository includes a manual workflow, **Deploy to GitHub Pages** (`.github/workflows/deploy.yml`). To publish:

1. Open the repository's **Actions** tab, choose **Deploy to GitHub Pages**, and click **Run workflow**.
2. If the run fails at the Pages configuration step, go to **Settings → Pages** and set **Source** to
   **GitHub Actions** (the workflow's `enablement` step normally does this), then run it again.

The site is then served at `https://<user>.github.io/solarsystemmodel/`. The build uses relative paths
(`base: './'`), so it works under any sub-path.

## Project structure

```
index.html                  app shell (bars, panels)
vite.config.js              base: './'; mode "full" serves full-edition/maps/ in the dev server
scripts/build-edition.mjs   builds either edition as one HTML file and enforces the size limits
standalone/SolarSystem.html prebuilt light edition; double-click to run from disk
full-edition/               the full edition (SolarSystem.html + maps/), built locally, git-ignored
map-sources/                downloaded originals and working copies of the maps, git-ignored
Launch Solar System.cmd     Windows launcher for the light edition
Launch Solar System (Full).cmd  Windows launcher for the full edition
scripts/maps/               the map pipeline: sources and licences, recipes, orientation (landmark) checks, packing
scripts/fetch-rotation.mjs  downloads the IAU rotation models into src/data/rotation.json
scripts/fetch-stars.mjs     downloads the Bright Star Catalogue into src/data/stars.json
scripts/validate-rotation.mjs, validate-moons.mjs, validate-small-bodies.mjs   rotation, moon and small-body
                            positions against JPL Horizons
scripts/measure-accuracy.mjs, validate-accuracy.mjs   measure every world against Horizons by date (writes
                            src/data/accuracy.json); check the figures the inspector shows
scripts/dev/                screenshot, picture-set and speed-measuring tools used while building
tests/numeric/              unit tests (node --test), including the v0.3.0 baseline that guards against regressions
tests/e2e/                  click-through tests (Playwright): dev server, light edition from disk, full edition
tests/real/                 the delivered full edition itself, in Edge on the real graphics card (npm run test:real)
tests/lib/                  shared by the tests: the numeric snapshot, and a pretend browser and disk for the scenario file,
                            and the random tester of the scenario file (tests/lib/story-fuzz)
docs/                       the brief, the build log, map credits, screenshots
scripts/fetch-data.mjs      downloads SBDB + Horizons data into src/data/*.json
scripts/fetch-small-orbits.mjs  downloads the orbits of the named small bodies, 1900 to 2300 (Horizons), into
                            src/data/small-orbits.json
scripts/fetch-belt.mjs      downloads the asteroid-belt cloud (SBDB query, H < 13) into src/data/belt.json
scripts/validate-astro.mjs  numeric validation of src/astro/
scripts/validate-nbody.mjs  numeric validation of src/astro/nbody.js
scripts/validate-maneuver.mjs numeric validation of src/astro/maneuver.js (torch rendezvous / intercept)
scripts/validate-porkchop.mjs numeric validation of src/sim/porkchop.js (launch windows)
src/main.js                 bootstrap
src/styles.css              dark theme
src/astro/                  astrodynamics core: time, Kepler, Lambert, Lagrange, planets & Moon, N-body (nbody.js),
                            constant-thrust maneuvers (maneuver.js)
src/data/                   catalog.js (Sun/planets table, colours, loader) + generated JSON
src/sim/                    ephemeris (+ N-body perturbers), custom-object motion (routes, torch / drift legs,
                            waypoints; which objects are set aside), ship commands, trajectory job queue, leg
                            physics (burns, flybys, audits), milestones, situation report, light lag, launch-window
                            grids (porkchop.js), clock, store, undo and redo (history.js), what depends on an
                            object and the rule for deleting it (dependants.js), scenario persistence, fleets that hold ships by date
                            (fleets.js), factions (factions.js), what a filter shows (filter.js)
src/scene/                  three.js renderer, bodies, custom objects, asteroid-belt cloud, command preview, grid,
                            starfield, measurement line, light-lag ghosts
src/scene/scenic/           the Scenic look: surfaces and eclipses (bodyMaterial.js), air (atmosphere.js), Saturn's
                            rings, the Sun and its glare, exposure, the star sky, map loading, quality levels
src/ui/                     the row on top (topbar.js), the two sheets (panels.js, sidebar.js, inspector.js), status lines,
                            command bar, leg info, the clock (timebar.js), the timeline (timeline.js, and its
                            arithmetic in timelineLayout.js; trips and lanes in src/sim/trips.js), story tools, the faction panel (factionPanel.js), the filter (filterMenu.js), fleets
                            (fleetUi.js), piled names (pilePop.js), porkchop chart, modals (object editor, set course,
                            planner + launch windows, events, situation report, import, help), formatting
```

## License

MIT © Sam (thatotherguy012)

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the “Software”), to deal in the Software without restriction, including without limitation
the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and
to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of
the Software.

THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO
THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF
CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS
IN THE SOFTWARE.

Ephemeris data courtesy of NASA/JPL Solar System Dynamics.
