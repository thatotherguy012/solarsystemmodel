# Build brief: Scenic edition of the Solar System Model (stages 1 and 2)

**For:** a Claude Code session running on Sam's PC, in the `3d solar system model` project folder.
**Written:** 2026-12-21, against commit `372c3be` (v0.3.0). No project file was changed while writing it.
**Owner:** Sam. He is a novelist and vibe coder, not a programmer. He judges by looking and clicking.

---

## 1. What we are building

Today the app is a precise tracking tool that draws every world as a smooth ball in one colour. We are adding a view that is beautiful in its own right, without weakening the tool.

- **Stage 0. Repairs and safety net.** Automated tests, then three data faults that realistic graphics would expose.
- **Stage 1. Beautiful from orbit.** Real maps, real rotation, atmospheres, clouds, city lights, ring shadows, a proper Sun and a real sky.
- **Stage 2. Be there.** Stand on a base or look out of a ship, at any story date, with everything in the right place at the right size.

**Not in this brief. Do not start them:** zooming down to real terrain, 3D models of ships and stations, worlds that change over the timeline, video export, chapter flythroughs. Leave clean places to add them later, nothing more.

### Two editions, one codebase

| | Light edition | Full edition |
|---|---|---|
| Output | `standalone/SolarSystem.html`, one file | `full-edition/` folder: one HTML file plus `maps/` |
| Images | None | Real maps |
| Size | At most 3 MB | At most 400 MB, no single file over 40 MB |
| Starts by | Double-click, as now | Double-click, no server, no install |
| Gets | Repairs, rotation, ring detail, better lighting, atmospheres, Be There with plain-coloured worlds | Everything |

Both run the same simulation and open the same scenario files. If a map is missing, a body falls back to its light-edition look. It must never show an error or a black ball.

---

## 2. Facts already established

These were tested on 2026-12-21. Do not rediscover them; do keep the tests that prove them.

**The baseline is healthy.** `npm run validate` passes all four scripts, and the standalone file opens from disk in Chrome 159.

**A double-clicked page cannot use a folder of image files.** From `file://`, Chrome gave these results:

| Method | Result |
|---|---|
| `<img src="maps/x.jpg">`, then upload to WebGL | Fails with `SecurityError` (cross-origin data) |
| `<img crossorigin>` | Fails to load |
| `fetch("maps/x.jpg")` | Fails |
| `<script type="module" src="...">` | Blocked |
| **`<script src="maps/x.js">` that calls a global function with a base64 data URL** | **Works.** An 8192×4096 map in a 24 MB script loaded and uploaded |

So the full edition ships each map as a small wrapper script:

```js
// maps/mars-8k.js
__ssmMap("mars-8k", "data:image/jpeg;base64,...");
```

Load it by adding a classic `<script>` tag on demand. Then use `fetch(dataUrl)` → `blob()` → `createImageBitmap()`, which uploaded about five times faster than an `<img>` in a software-rendering test. Remove the tag and drop the string afterwards. The app's own code must stay inlined, as in the current standalone build. Only Chrome was tested, so also test Edge, and Firefox if it is installed.

**Most moons are in the wrong place.** `moons.json` holds orbital elements for one instant in the year 2000 and runs them forward at that instant's speed. Most large moons always keep one face to their planet, so the angle between that face and the planet should stay near 0°. In the app it does not:

| Moon | 2000 | 2026 | 2100 | 2187 |
|---|---|---|---|---|
| Io | -1° | -35° | 154° | -169° |
| Europa | -2° | 149° | 29° | -8° |
| Ganymede | -2° | -93° | 16° | 82° |
| Titan | 2° | -22° | -98° | 175° |
| Triton | 5° | 24° | 87° | 164° |
| Charon | 1° | 2° | 2° | 3° |

Earth's Moon uses a different method and is fine. The README's accuracy note says phases "drift over decades", which understates it. **The remedy works:** running Europa's orbit at its IAU rotation rate (101.3747235°/day instead of 101.3169478) gives Jupiter 81.4% lit as seen from Europa on 2026-12-22. JPL says 81.6%. The app today gives 42.3%.

**Seven dwarf planets are too big.** `scripts/fetch-data.mjs` (about line 121) assumes a 10% reflectivity when JPL's database has no size. These are icy and much brighter, so the guess is far too large. Eris is drawn bigger than Mars.

| Body | App radius (km) | Use about (km) |
|---|---|---|
| Eris | 3754 | 1163 |
| Makemake | 2357.7 | 715 |
| Haumea | 1970.1 | 798 mean; ellipsoid semi-axes about 1161 × 852 × 513 |
| Gonggong | 908.86 | 615 |
| Quaoar | 692.62 | 555 |
| Sedna | 1053.2 | 498 |
| Orcus | 787.94 | 455 |

Eris, Makemake, Quaoar and Haumea's long axis were checked against published occultation results. **Confirm the other figures against a published source before using them**, and store the source beside each number.

**Mars's pole is 1.5° off.** The catalog has RA 317.269, Dec 54.433. Those are only the constant terms of the 2015 IAU model, which also has large slow terms. The 2026 pole is RA 317.652, Dec 52.870. This also tilts the "Areostationary" orbit preset. Using only the constant and linear terms puts Mars's rotation about 1° out, so evaluate the full model.

**The rotation method is proven.** IAU pole and prime meridian, turned into the app's ecliptic frame with the existing `equatorialToEcliptic`, matched JPL Horizons to within 0.02° for Mars, 0.01° for Jupiter, 0.06° for Saturn and 0.11° for Uranus. The reference numbers are in Appendix A.

**Things in the code that will bite:**

- The camera's near limit is `1e-7` AU, which is 15 km. It cannot show anything close by.
- `minDistance` stops the camera at 1.15 planet radii.
- Bases (`motion.kind: 'colocated'`) have no latitude or longitude. Their position is the *centre* of the planet. So is a ship parked at a planet on a route.
- Bodies are enlarged to a minimum size on screen (`k` in `src/scene/bodies.js`). Shadows, rings and eclipses must use true sizes.
- The renderer uses a logarithmic depth buffer. Every custom shader needs three.js's `logdepthbuf_*` chunks, and any effect that reads depth must allow for it.
- `window.__ssm` exists only in development builds. Tests need a handle in built files too, so expose it when the address has `?test=1`.
- Shortcuts already in use: I, O, N, G, T, C, Space, Esc, comma, full stop and square brackets. Search for others before adding any.

---

## 3. Ground rules

1. **The tool must not regress.** Planet positions, transfers, launch windows, light-lag, milestones, reports and scenario import/export behave exactly as before, except for the repairs in Stage 0.
2. **Never pass invention off as data.** Anything not from a real observation is marked "illustrative" in the inspector: made-up surfaces, ground detail, gap fills, cloud positions.
3. **Scenario format stays version 1.** New fields are optional, and an old file must still open.
4. **Protect Sam's saved work.** Before the repaired moon positions first run, copy `ssm.scenario.v1` to `ssm.scenario.v1.before-scenic` in browser storage. Never delete that copy.
5. **Stay with three.js, WebGL and plain JavaScript.** No framework, no engine change, no WebGPU rewrite. New development-only packages are fine. A new runtime package needs a reason in the log.
6. **Respect licences.** Every downloaded source gets an entry in `docs/MAP-CREDITS.md` with title, creator, address, licence or terms, date, and what was changed. Show the credits in Help. If terms are unclear or forbid reuse, do not use it.
7. **The GitHub repository is public.** Never commit downloaded originals or packed maps. Git-ignore `map-sources/` and `full-edition/`. Do not create a release, change repository settings or run the Pages deploy.
8. **Git.** If the project has uncommitted work or commits newer than `372c3be`, keep them, read what changed, and adapt this brief to them. Work on branch `scenic-edition`. Small commits, each leaving the tests green. Never merge to `main` or force-push.
9. **Update `DESIGN.md` §1.** It currently bans downloaded textures. Replace that line with the two-edition rule.

### Working unattended

- Do not stop to ask. Choose what best fits this brief, record it in `docs/BUILD-LOG.md`, and carry on.
- If a source is down, try the fallback in §7. If both fail, leave the body on its fallback look, log it, and move on.
- If a task fails three real attempts, log what was tried, leave the app working without it, and continue.
- Finish each stage's gate before starting the next one.
- Independent work can go to subagents after Stage 0, for example the map pipeline, the sky, and atmospheres. One agent at a time edits `renderer.js` and `bodies.js`.
- **Look at your own work.** After each visual task, take a screenshot, open it, and compare it with a real spacecraft photo of the same thing. Passing tests do not mean it looks good.

---

## 4. Stage 0: repairs and safety net

**0.1 Tests first.** Add Playwright as a development dependency, using the installed Chrome (`channel: 'chrome'`). Before changing any behaviour:
- Save today's numbers as fixtures: planets, small bodies and Earth's Moon at five dates from 1900 to 2300; every leg of the example scenario; one launch-window grid.
- Cover the main flows against both the dev server and the double-clicked file: open, search, select, focus, play time, add a ship, send it to Mars, undo, export, import, situation report, light-lag view.
- Headless Chrome without a graphics card works with `--use-angle=swiftshader --enable-unsafe-swiftshader`. Use it for correctness, not for judging speed.
- Add `npm test` to run everything, including `npm run validate`.

**0.2 Rotation data.** Add `scripts/fetch-rotation.mjs`. It downloads NAIF's `pck00011.tpc` from `https://naif.jpl.nasa.gov/pub/naif/generic_kernels/pck/` and writes `src/data/rotation.json`, including the periodic terms. Add `src/astro/rotation.js` with `bodyFrame(id, jd)`, returning the body's axes in the app's frame, plus helpers between latitude/longitude and direction.
- The kernel's `T` is Julian centuries and `d` is days, both from J2000 TDB. The app's date is UTC. Add 69 seconds for every body except Earth, whose turning follows UT.
- Positive longitude is east everywhere inside the app. Convert at the edges.
- Bodies with a known spin period but no pole or meridian get a stable made-up orientation, marked illustrative.
- Use the time-dependent pole in `equatorialPlane()`, so the Mars preset is corrected.

**0.3 Moons.** Replace the fixed 2000 elements with long-term ones: a mean longitude and rate, plus slow turning of the orbit's ellipse and plane, fitted to JPL Horizons over the dates it covers for each system. Extend `fetch-data.mjs` so the fit can be repeated.
- For moons that keep one face to their planet, tie the long-term rate to the IAU rotation, so they stay locked at any date.
- For the others (Himalia, Phoebe, Hyperion, Nereid, Nix, Hydra), fit what you can and state the measured error.
- **Pass when:** every locked moon is within 1° of Horizons at ten dates across 2000–2200, or the best achievable error is logged with a reason, and the facing angle stays inside its natural wobble in 2000, 2026, 2100, 2187 and 2500.
- Saved trips to a moon will shift slightly. On first load, re-solve the affected legs and show one plain message listing changed arrivals.

**0.4 Sizes.** Fix the seven dwarf planets. Make the fetch script use a small table of measured sizes, and mark any remaining guess as "estimated" in the inspector. Draw Haumea as an ellipsoid.

**Gate 0:** `npm test` green; Appendix A passes; differences from the saved fixtures are limited to moons, legs that touch moons, the seven sizes and the Mars pole. Commit, then rebuild the light edition.

---

## 5. Stage 1: beautiful from orbit

**1.1 Switch between two looks.** Add a **Scenic / Chart** switch to the view bar. Chart is today's look. Scenic uses true sizes and hides grids and orbit lines by default. A distant world becomes a point of light instead of an enlarged ball. Labels, selection and every tool work in both. The full edition starts in Scenic and the light edition in Chart. Remember the choice.

**1.2 Map pipeline.** `npm run maps` downloads originals into `map-sources/`, checks them, reprojects or shifts them to one convention (equirectangular, 0° longitude at the centre, east to the right, north up), and writes 2K, 4K and 8K versions. `npm run build:full` packs them and builds `full-edition/`, plus `Launch Solar System (Full).cmd`.
- **The classic mistake is a map that is mirrored or turned by 180°.** Sources disagree on centre longitude and on east or west. For every mapped body, test at least two landmarks from §7.
- Load 2K first and sharpen as the camera approaches. Keep at most three 8K maps in graphics memory. Show the first scenic frame having loaded no more than 15 MB of maps.

**1.3 Surfaces.** Sunlight comes only from the Sun, with a soft day-night edge that suits the body: crisp on the Moon, soft on Venus and Titan. Use height data for relief shading on the Moon and Mars. Earth gets sun-glint on water only, clouds in a separate layer, and city lights only on the night side.

**1.4 Atmospheres.** One scattering shader, with settings per world in `src/data/atmospheres.js` and a source for each. Earth, Mars, Venus and Titan need proper ones. Pluto and Triton get a faint limb haze. Gas giants get limb darkening. Check these: a thin blue line at Earth's edge, not a glowing halo; reddening along the day-night line; Mars's thin dusty edge.

**1.5 Saturn.** Use a real brightness and transparency profile for the rings, with the Cassini Division and Encke Gap in the right places. Saturn shadows its rings, and the rings shadow Saturn. The rings look different lit and unlit, and brighten when backlit.

**1.6 Eclipses.** Compute shadows between a planet and its moons in the shader, with soft edges from the Sun's true size. Do not use shadow maps at this scale.

**1.7 Sun and exposure.** A textured disc, limb darkening, glare that grows with apparent brightness, and highlights that do not clip to flat white. Default to automatic exposure, so Neptune is visible. Add a "true sunlight" option that shows how dim it really is out there.

**1.8 Sky.** Use NASA's Deep Star Maps for the Milky Way, without its bright stars, and draw bright stars as sharp points from the Yale Bright Star Catalogue with real brightness and colour. The map is in equatorial coordinates and the app is ecliptic. Test it with Sirius, Vega and Polaris.

**1.9 Worlds nobody has photographed.** Give them a quiet procedural surface, seeded by id and tinted by type. Small ones get a lumpy shape. All are marked illustrative.

**1.10 Speed.** Aim for 60 frames a second at 2560×1440 on Sam's RTX 3080 12GB, and 30 on integrated graphics at Low quality. Provide Low, Medium and High, with a sensible automatic pick. When time is paused and nothing moves, stop redrawing continuously.

**Gate 1:** tests green; landmark, star, ring and eclipse checks pass; both editions open by double-click; size limits met; twelve screenshots saved in `docs/screenshots/scenic/`, each compared with a real photo in the log. Commit and tag `scenic-stage-1`.

---

## 6. Stage 2: be there

**2.1 Give places a location.** `motion.colocated` gains optional `lat`, `lon` (degrees, east positive) and `altM`. Add a "Pick on globe" control to the object form. In the example scenario, Olympus Base sits on Olympus Mons (18.65° N, 226.2° E).
- **For drawing and viewing only.** Transfers still aim at the planet as they do today.
- An existing base has no location. The first time Sam views from it, open the globe picker rather than guessing.

**2.2 View from here.** Add the button to the inspector for bases, ships, stations, fleets, probes and any solid surface point.
- **Surface:** the horizon is level and the sky turns correctly.
- **Station or parked ship:** use its real orbit. A ship parked at a planet uses that stop's parking altitude or the app's existing default, never the planet's centre.
- **Ship under way:** use its real position. Under thrust, "up" points along the acceleration, because that is where the crew's floor is. When coasting, "up" is ecliptic north.
- Drag to look around and scroll to change the field of view from 2° to 100°, starting at 60°. Esc returns to the exact previous view.

**2.3 How to draw it.** Do not push the main camera down to the ground; the numbers are not precise enough there. Put the observer at the origin. Compute every direction and distance in double precision, then draw each body at a compressed distance with its size scaled to match. True apparent size and front-to-back order are then both preserved. Draw the local ground in a second pass, in metres.

**2.4 The ground.** A simple local landscape, coloured from the real map at that spot, with the horizon at the right distance for the world's size. Mark it "Ground is illustrative".

**2.5 The sky from the ground.** Earth: blue day, red sunset, stars at night. Mars: dusty butterscotch day, blue glow around the setting Sun. Airless worlds: black sky at noon.
- Stars fade when the Sun is up, because eyes and cameras adapt to the glare. Add a "show stars anyway" option.
- **On Venus and Titan the sky is opaque.** From Titan's surface Saturn cannot be seen. Show that by default, with a clearly labelled "clear the haze (not real)" option.

**2.6 The writer's panel.** For the current place and time, list what is above the horizon: name, compass direction, height, apparent size, how much is lit, and brightness.
- Say sizes in human terms, such as "Jupiter: 12.2° across, about 23 times as wide as the Moon from Earth".
- Add buttons for next sunrise, sunset, local noon and eclipse, which move the story clock there.
- Add "Copy description", which puts a short factual paragraph on the clipboard.
- Add "Save picture", a PNG up to 3840×2160 without the interface.

**Gate 2:** tests green; Appendix B passes; viewing works from every object in the example scenario; leaving the view restores camera, time and selection; ten screenshots saved, including Jupiter from Europa, sunset at Olympus Base, Earth from the Moon, Saturn from Rhea, and a view from the Ardent under thrust. Commit and tag `scenic-stage-2`.

---

## 7. Map sources

Check each source's current terms before use and record them. Addresses can move; search the publisher's site if one has. "SSS" is Solar System Scope, `https://www.solarsystemscope.com/textures/`, offered under CC BY 4.0.

| Body | First choice | Fallback | Watch for |
|---|---|---|---|
| Mercury | USGS Astrogeology, MESSENGER MDIS colour | SSS 8K | USGS colour is often enhanced; mute it |
| Venus | SSS "Venus Atmosphere" 4K | Procedural cloud | The eye sees cloud tops. Offer radar surface as an option |
| Earth, day | NASA Blue Marble Next Generation with topography and bathymetry, 21600×10800 (science.nasa.gov, Earth Observatory) | SSS 8K | Twelve monthly versions exist; begin with one |
| Earth, night | NASA Black Marble 2016, 13500×6750 | SSS 8K | |
| Earth, clouds and water | SSS clouds and specular 8K | None | One fixed cloud pattern: illustrative |
| Moon | NASA CGI Moon Kit, colour and height, `https://svs.gsfc.nasa.gov/4720` | SSS 8K | |
| Mars | USGS Viking colorized global mosaic, 232 m or 925 m, plus MOLA heights | SSS 8K | |
| Io | `https://planetarymaps.usgs.gov/mosaic/Io_Galileo_SSI_Global_Mosaic_ClrMerge_1km.tif` (189 MB) | JPL texture | |
| Europa | `https://planetarymaps.usgs.gov/mosaic/Europa_Voyager_GalileoSSI_global_mosaic_500m.tif` (184 MB) | Tinted sphere | Greyscale; longitudes run west |
| Ganymede | USGS Voyager–Galileo colour mosaic, 1.4 km | Tinted sphere | |
| Callisto | USGS Galileo/Voyager mosaic, 1 km | Tinted sphere | Greyscale |
| Jupiter | SSS 8K | Björn Jónsson's Voyager maps, mirrored at britastro.org, credit required | Great Red Spot drifts: illustrative |
| Saturn and rings | SSS 8K and ring strip | Procedural bands | Check ring edges against known radii |
| Mimas, Enceladus, Tethys, Dione, Rhea, Iapetus | Cassini colour maps, 2014 (PIA18435, 18437, 18439 and companions) | USGS mosaics | Colours extend beyond human vision; desaturate |
| Titan | None needed from orbit | | Featureless orange haze |
| Uranus, Neptune | SSS 2K | Procedural | Neptune is really a pale blue, close to Uranus. Correct the deep blue |
| Triton | USGS Voyager colour mosaic | Tinted sphere | Large area never imaged |
| Pluto, Charon | USGS New Horizons mosaics, 300 m, plus NASA colour map PIA11707 | Tinted sphere | One side is low resolution |
| Ceres, Vesta | USGS Dawn mosaics | Procedural | **SSS's Ceres, Eris, Haumea and Makemake are fictional.** Use only if marked illustrative |
| Sky | NASA Deep Star Maps 2020, `https://svs.gsfc.nasa.gov/4851` | Current procedural stars | Files are EXR |

**Landmarks for the orientation test** (approximate, east longitude; confirm in the IAU/USGS planetary names gazetteer):

| Body | Landmarks |
|---|---|
| Mercury | Caloris basin 31° N, 162° E |
| Moon | Tycho 43° S, 349° E; Mare Crisium 17° N, 59° E |
| Mars | Olympus Mons 18.65° N, 226.2° E; dark Syrtis Major 8° N, 69° E |
| Io | Loki Patera 13° N, 51° E; Pele 19° S, 105° E |
| Mimas | Herschel crater near the equator, 248° E |
| Tethys | Odysseus basin 33° N, 231° E |
| Iapetus | Dark side centred near 270° E |
| Pluto | Bright Sputnik Planitia near 20° N, 175° E |
| Ceres | Occator's bright spots 20° N, 239° E |

---

## 8. What to hand back

One page for Sam in plain English, in `docs/SCENIC-REPORT.md` and as the final message:

1. What to double-click, and three things to try first.
2. One before-and-after picture sheet.
3. What in the scenes is real and what is illustrative.
4. What changed in his saved scenario because the moons were corrected.
5. What did not get done, and why.
6. The measured size, speed and test results, copied from real output.

Also update the README, Help, the accuracy notes and `DESIGN.md`.

---

## Appendix A: JPL reference values for rotation

From JPL Horizons, seen from Earth's centre unless stated. Latitudes are planetodetic. Allow for light travel time: evaluate the body at the date minus the light time to the observer. Tolerance: 0.15°.

| Body | Date (UT) | Sub-observer lon, lat | Sub-solar lon, lat | Longitude |
|---|---|---|---|---|
| Mars | 2026-12-22 00:00 | 332.744, 23.066 | 7.802, 15.717 | West |
| Mars | 2026-12-23 00:00 | 323.423, 23.060 | 358.272, 15.873 | West |
| Jupiter | 2026-12-22 00:00 | 99.021, -0.518 | 107.888, -0.025 | West |
| Jupiter | 2026-12-23 00:00 | 249.654, -0.521 | 258.411, -0.030 | West |
| Saturn | 2026-12-22 00:00 | 155.255, -7.589 | 149.901, -10.845 | West |
| Saturn | 2026-12-23 00:00 | 245.955, -7.605 | 240.587, -10.862 | West |
| Uranus | 2026-12-22 00:00 | 82.065, 73.617 | 84.272, 74.754 | East |
| Uranus | 2026-12-23 00:00 | 223.148, 73.586 | 225.430, 74.764 | East |
| Moon | 2026-12-22 00:00 | 355.373, -6.555 | 24.474, -1.241 | East |
| Moon | 2026-12-23 00:00 | 357.292, -6.067 | 12.348, -1.217 | East |
| Europa, seen from Jupiter | 2026-12-22 00:00 | 0.656, 0.001 | 129.778, -0.483 | West |
| Europa, seen from Jupiter | 2026-12-23 00:00 | 2.268, 0.004 | 231.148, -0.487 | West |

The method has not been tried on the Moon rows. Europa's sub-observer value fails today because of the moon fault, and must pass after 0.3 (tolerance 1°).

To fetch more, `scripts/fetch-data.mjs` already uses the Horizons service. Quantities `14,15,17` give these columns. For a surface site, use `CENTER='coord@499'` with `SITE_COORD`; Horizons wants east longitudes as **negative** numbers for Mars.

## Appendix B: checks for "be there"

| Check | Expected |
|---|---|
| Jupiter from Europa, 2026-12-22 00:00 UT | 12.17° wide, 81.6% lit (JPL) |
| Same, 2026-12-23 00:00 UT | 12.15° wide, 82.9% lit (JPL) |
| Jupiter from Io | about 19.4° wide |
| Saturn from Titan, haze cleared | about 5.7° wide |
| Earth from the Moon, 2026-12-22 00:00 UT | about 2.02° wide (varies between about 1.8° and 2.05°) |
| Sun from Earth, and from Mars, 2026-12-22 | about 0.54°, and 0.33° |
| Jupiter from one spot on Europa over a month | Hangs almost still, while its phase runs through a full cycle every 3.55 days |
| Sun from Olympus Mons, 2026-12-22 06:00 UT | About 55° high, due east. Computed with this method; confirm with Horizons |
| Sun from Olympus Mons, 2026-12-22 18:00 UT | About 37° below the horizon. Computed; confirm with Horizons |
