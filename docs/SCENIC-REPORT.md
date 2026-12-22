# Scenic edition: hand-back report

22 December 2026. All three stages are done and pushed on branch `scenic-edition`; nothing is merged into `main`.
Every decision and measurement is in [BUILD-LOG.md](BUILD-LOG.md).

## 1. What to double-click, and three things to try

- **Full edition (real maps):** `Launch Solar System (Full).cmd`. It exists on this PC only; the maps are not on GitHub.
- **Light edition (one file, no pictures inside):** `Launch Solar System.cmd`.

1. Press **Scenic** (top right), click **Jupiter**, set the date to **2026-12-22 12:30**. The two black dots are the
   shadows of Io and Europa, and JPL confirms they are there at that hour.
2. Click **Olympus Base**, press **View from here**, then **Next sunset**. Drag to look round. **Copy description**
   puts a factual paragraph on the clipboard for your notes.
3. Click **Europa**, press **View from the surface…**, click a place on the side facing Jupiter, and look up.
   **Save picture** keeps the view without the interface.

## 2. Before and after

One sheet: [screenshots/scenic/before-after.jpg](screenshots/scenic/before-after.jpg). Twelve pictures from orbit are
in `docs/screenshots/scenic/`, ten from the ground and from ships in `docs/screenshots/scenic/be-there/`.

## 3. What is real and what is illustrative

| Real (checked against NASA JPL) | Illustrative (marked so in the app) |
|---|---|
| Positions, true sizes, each world's tilt and spin | Any surface nobody has photographed; every surface in the light edition |
| The moons: within 0.55° for the 22 that keep one face to their planet | Earth's clouds (one fixed pattern), the Sun's spots, where Jupiter's Red Spot sits |
| Sunlight, shadows, eclipses, Saturn's ring edges, 9,096 real stars | The ground under your feet: real colour, generated shape |
| From a place: directions, sizes, phases, sunrise, sunset and eclipse times | Sky colours; the light under Venus's and Titan's skies |

## 4. What changed in your saved scenario

- **The moons moved to where they really are** (Titan was 175° out of place in 2187, Io 169°). The first time you
  open the new version, every saved trip to or from a moon is solved again, and **one message lists each with its
  old and new arrival**. Trips between planets are untouched. I could not see your scenario (it lives in your
  browser), so I cannot list the trips here.
- **Your old copy is kept** in the same browser as `ssm.scenario.v1.before-scenic`.
- Seven dwarf planets now have measured sizes. A base saved before today has no place on its world: the first
  **View from here** asks you to click one.

## 5. What did not get done, and why

- **Speed on the RTX 3080 and on integrated graphics:** not measured. This PC has a GTX 1080 and nothing weaker.
- **Distances are not compressed in View from here.** The observer is the origin instead: same exactness.
- **Air does not bend light:** a real sunrise on Earth comes about two minutes before the app's.
- **No weather and no hills.** Saturn from behind lacks its bright edge of air and its faint outer rings.
- **Small moons crossing the Sun are approximate** (Phobos is placed to 0.2°; the Sun from Mars is 0.32° wide).
- **A ship leaving a planet** jumps from its parking orbit to its course, which is a straight line.
- Your installed Firefox was not driven by the tests (Playwright's Firefox was). A few numbers typed from memory
  could not be checked; each is labelled in its file. The stage tags are on this PC only.

## 6. Measured (copied from the runs)

| | |
|---|---|
| Size | Light 1,961,928 bytes (limit 3 MB). Full 88 files, 192.9 MB (limit 400 MB); largest file 13.1 MB (limit 40 MB) |
| Speed, GTX 1080, 2560 × 1440, High | From orbit, slowest view: 266 frames a second (light), 508 (full). On a world: 88 to 220. Target 60 |
| Tests | Chrome: 6 validation scripts, 148 unit tests and 67 click-through tests passed. Edge 67 passed. Firefox 67 passed. 30 from-disk tests passed against the real light-edition file |
| Against JPL | Rotation within 0.11°. Jupiter from Europa 12.167° wide, 81.58% lit (JPL 12.167°, 81.57%). Sun from Olympus Mons within 0.009° |
