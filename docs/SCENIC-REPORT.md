# Scenic edition: hand-back report (second issue)

22 December 2026. This replaces the first report. After you found the orbit lines looking broken, seven independent
reviewers attacked the first delivery and an eighth checked its numbers. They found about a hundred faults, some of
them in the first report itself. What they found, and what was done about each, is in
[BUILD-LOG.md](BUILD-LOG.md) under "Hostile review". The work is on branch `scenic-edition`; nothing is merged.

## 1. What to double-click, and three things to try

- **Full edition (real maps):** `Launch Solar System (Full).cmd`. It exists on this PC only; the maps are not on GitHub.
- **Light edition (one file, no pictures inside):** `Launch Solar System.cmd`.

The full edition opens in the **Scenic** look with no orbit lines, on purpose; the note under the toolbar has a
**Show the lines** button. The Scenic / Chart switch is at the top left of the view.

1. Click **Jupiter** in the list and set the date to **2026-12-22 12:30**. The two black dots are the shadows of Io
   and Europa; JPL confirms them at that hour.
2. Click **Olympus Base**, press **View from here**, then **Next sunset**. Drag to look round. **Copy description**
   puts a factual paragraph on the clipboard.
3. Open Jupiter's moons in the list, click **Europa**, press **View from the surface…**, click the middle of the
   globe, then drag downwards in the view to look up at Jupiter. **Save picture** keeps the view without the
   interface.

Each of the three is now a test that runs on the real full edition, click for click.

## 2. Before and after

One sheet: [screenshots/scenic/before-after.jpg](screenshots/scenic/before-after.jpg). Twelve pictures from orbit are
in `docs/screenshots/scenic/`, ten from the ground and from ships in `docs/screenshots/scenic/be-there/`.

## 3. What is real and what is illustrative

| Real (checked against NASA JPL) | Illustrative (marked so in the app) |
|---|---|
| Planets' positions (1900 to 2300: Mercury to Mars within 0.06°, Jupiter 0.2°, Saturn 0.36°, Uranus 0.28°, Neptune 0.1°), true sizes, each world's tilt and spin | Any surface nobody has photographed, including the unseen parts of Pluto, Charon and Triton; every surface in the light edition |
| Moons: 24 of 28 within 0.65° from 1900 to 2300 (Saturn's checked only to 2249, Neptune's and Pluto's to 2199, Himalia to 2198); Ariel 1.2°, Himalia 2.4°, Hyperion 4.5°, Nereid briefly up to 13°. The 73 named asteroids, dwarf planets and comets: within 0.02° of JPL's orbits from 1900 to 2300 | Earth's clouds (one fixed pattern), the Sun's spots, where Jupiter's Red Spot sits |
| Sunlight, shadows, eclipses, Saturn's ring edges, 9,096 real stars | The ground under your feet: real colour, generated shape |
| From a place: directions, sizes, phases, and sunrise, sunset and eclipse times (also in polar night) | The colours of a sky; the haze of Mars, Venus, Titan, Pluto and Triton rests partly on estimates, and the inspector says which |

**At far dates:** asteroids, dwarf planets and comets used to follow a fixed ellipse, and in 2187 Ceres stood 12°
(88 million km) from where JPL has it, Hygiea 33°, Pluto 1.7°. That is repaired: in 2187 Ceres and Vesta are within
about 10,000 km of JPL's place, and no named small body is more than 0.02° from JPL's orbit at any date from 1900 to 2300.
Halley comes back on 28 July 2061 by JPL's orbit; JPL gives no figure for how certain that is, and the inspector says so. What stays uncertain is what JPL itself does not know: where Apophis is after 2106 or
Bennu after 2135, for example, and the exact day on which a comet returns a century from now. Outside
1900 to 2300 these bodies slowly drift off. The unnamed dots of the belt cloud still follow fixed ellipses.

**The inspector now says it for every world:** click one and read the line that begins with "Position:", for example
"within about 0.01° (75,000 km) of NASA JPL on this date". The figure is measured, not guessed, and belongs to the date
on the clock. A "Position uncertain" badge means more than about 1° off, a date outside the checked years, or a place
JPL itself does not know.

## 4. What changed in your saved scenario

- **The moons moved to where they really are** (Titan was 175° out of place in 2187, Io 169°). The first time you
  open the new version, one message lists every trip whose arrival moved, every trip to a moon that keeps its dates
  but has new burns, every recorded course change that moved, your objects at the seven dwarf planets that were
  given their measured sizes, and every story event within a day of a date that moved. Departures stay where they
  were, except where a ship would now arrive after it was to leave: it then leaves later, its stop stays as long as
  it was, and the message lists it. Trips between planets are untouched. **Save this list** keeps the old and the
  new dates side by side in a text file. The message comes back until you close it, and afterwards **Scenario ▾, What
  the last upgrade changed…** shows it again.
- **If you have already opened your story in the version of 22 December:** that version made a mistake. Where a ship now
  arrived after it was to leave, it shortened the stop to nothing, and told you that no departure had moved. The first time
  you open this version, every such stop gets its length back, the trips after it are worked out again, and one message
  names them, with the complete list. A stop you have changed yourself since is left alone and named. Your story as it
  was a moment before is kept. I could not see your scenario (it lives in your browser), so I cannot list them here.
- **Your scenario as it was is kept**, and the message has a **Download the old copy** button; it is also under
  **Scenario ▾**. If the browser has no room to keep it, nothing is written over it until you have been offered
  the file. The old copy is a record: opened in this version, its trips are worked out again and get the new dates.
- **The asteroids, dwarf planets and comets moved too**, some by hundreds of millions of kilometres. The same message
  lists the trips to them that changed. If you have already had the message about the moons, you get one more, about
  these only.
- **If you open the old tool again**, it saves in the old form and the new one corrects it again. That is safe, and
  the message names what changed each time. The copy from before the very first correction is kept for good; the one
  from before the latest is replaced the next time.
- A base saved before today has no place on its world: the first **View from here** asks you to click one.

## 5. What did not get done, and why

- **Speed on the RTX 3080 and on integrated graphics:** not measured. This PC has a GTX 1080.
- **Air does not bend light:** a real sunrise comes about two minutes before the app's, and the Moon in a lunar
  eclipse is black here, not copper.
- **No weather, no hills, no comet tails.** The Sun seen close is a plain disc. Saturn from behind lacks its faint
  outer rings.
- **Maps:** Jupiter and Saturn stop at 4K and Uranus and Neptune at 2K (the sources are no larger); the moons of
  Uranus are generated although Voyager photographed them (no map was on the brief's list).
- **The first visit to each world pauses the view** for up to a second and a half.
- **Small moons crossing the Sun are approximate** (Phobos is placed to 0.4°; the Sun from Mars is 0.32° wide).
- **A ship leaving a planet** jumps from its parking orbit to its course.
- **Every test ran in a hidden browser window.** Nobody but you has looked at it in a visible one.
- **Housekeeping:** the stage tags are on this PC only. The first build log held your e-mail address and folder
  path; the current text does not, but the branch's earlier commits still do (`main` already showed the address).
  The first two stages went up as a few very large commits, against the brief's "small commits".

## 6. Measured (copied from the runs)

| | |
|---|---|
| Size | Light edition 2,703,556 bytes (limit 3 MB). Full edition 88 files, 203.1 MB (limit 400); largest file 13.7 MB (limit 40) |
| Speed on your screen (Edge, GTX 1080, 1536 × 730 view at 125 %) | 60 frames a second, which is the screen's own limit, in Earth's close-up; the reviewers measured 60 in twelve views. Target 60 |
| Tests | After the third review of the small worlds: 8 validation scripts, 309 unit tests and 199 click-through tests passed in Chrome. Before that, on the version of the review: Edge 102 passed, Firefox 102 passed, from disk against the real light-edition file 47 passed. These use small test maps and software drawing, so they run anywhere |
| On the real full edition | 10 of 10 passed: the full edition as you open it, with its real maps, in Edge, on the GTX 1080, at 1536 × 730 and 125 % |
| Against JPL | Rotation within 0.11° on the brief's test rows. Jupiter from Europa 12.167° wide, 81.58% lit (JPL 12.167°, 81.57%). Sun from Olympus Mons within 0.01°. Sunrise after Tromsø's polar night within 22 minutes (the app measures latitude from Earth's centre and has no bending of light) |
