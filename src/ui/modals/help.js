// Help: controls, shortcuts, accuracy notes (§11), scenario format, credits.
import { DATA_INFO } from '../../data/catalog.js';
import { openModal } from '../modal.js';
import { storyToolsHelpHtml } from '../storyTools.js';
import { mapCreditsHtml } from '../mapCredits.js';
import { getBody } from '../../sim/ephemeris.js';
import { EDITION } from '../../edition.js';

const EDITION_NOTE = EDITION === 'full'
  ? 'This is the <b>full edition</b>: real maps of the planets and larger moons load as you approach them (at most three of the largest are kept in memory at once). <b>View ▾ → Venus: radar surface</b> swaps the clouds of Venus, which is what an eye sees, for the surface as the Magellan radar mapped it.'
  : 'This is the <b>light edition</b>: one file with no images, where every surface is generated from the measured colour of the world. The <b>full edition</b> (the folder <code>full-edition</code>, opened with <code>Launch Solar System (Full).cmd</code> or its own <code>SolarSystem.html</code>) adds real maps of the planets and larger moons, and the Milky Way.';

export function openHelp() {
  const fetched = (iso) => (iso ? iso.slice(0, 10) : 'unknown');
  openModal({
    title: 'Help',
    wide: true,
    body: `<div class="help">
      <section>
        <h3>Navigating</h3>
        <ul>
          <li><b>Drag</b> to rotate, <b>right-drag</b> (or <b>shift + drag</b>) to pan, <b>mouse wheel</b> to zoom (zoom is multiplicative: it works from the whole Kuiper belt down to a station in low orbit).</li>
          <li><b>Click</b> any body, object or label (or a row in the object list) to select it; the camera then <b>follows</b> it through time (“Following: …” above the view; <b>Follow Sun</b> goes back to the Sun). <b>Esc</b> or a click on empty space clears the selection; the camera keeps following.</li>
          <li>Panning moves the view off the followed object but it keeps following it as time runs. <b>Double-click</b> the object or press <kbd>C</kbd> to re-centre; following something else resets the pan.</li>
          <li><b>View</b> menu: top-down, oblique, inner system, asteroid belt (top-down), outer system, Kuiper belt, frame selection, re-centre, plus the <b>ecliptic grid</b> and <b>Kirkwood gaps</b> layers. <b>Marker size</b> sets the minimum on-screen radius of bodies (0 = true scale).</li>
          <li>Chips above the view toggle orbits, labels, moons, asteroids (incl. NEOs, Trojans, Centaurs), comets, your objects and the asteroid-belt cloud. Moons and orbiting objects are hidden automatically when their orbit is smaller than ~10 px.</li>
          <li><b>Simple / Full</b> (top right): Simple shows plain-language summaries — status, distances, signal delay, speed, trip — with the technical tables behind “Details”; Full shows every table.</li>
          <li>The <b>eye</b> on each row of the object list hides that body (its marker, label and orbit) or custom object (with its path); hiding a planet also hides its moons. Group headers have show-all / hide-all eyes. A body is shown only if its category chip is on <i>and</i> it is not hidden individually. Hidden rows are dimmed and still searchable; the hidden set is saved with the scenario.</li>
          <li>Markers keep the bodies' size order at every zoom: the minimum on-screen radius is the marker size × (R / R<sub>Earth</sub>)<sup>0.3</sup> (between 0.45× and 3×), so the Sun is largest, Jupiter about twice Earth, and asteroids stay small dots.</li>
          <li>The chevrons at the edges of the object list and the inspector collapse them to a thin strip (keys <kbd>O</kbd> and <kbd>I</kbd>); the view widens to fill.</li>
        </ul>
      </section>
      <section>
        <h3>The Scenic look</h3>
        <ul>
          <li><b>Scenic / Chart</b> (the switch at the top left of the view) switches between two ways of drawing the same Solar System. <b>Chart</b> is the planning view: enlarged markers, orbit lines, grids. <b>Scenic</b> shows what is there: every world at its true size, turning on its real axis, lit only by the Sun, against the real stars. Positions, dates, ships and routes are the same in both.</li>
          <li>In Scenic the orbit lines, ships' routes, grid, belt cloud, asteroids and comets start switched off, so the sky has no lines in it at all. The <b>Orbits</b> chip above the view brings the orbit lines and the routes back together, and the other chips do the rest (each look remembers its own settings). With the lines off, a ship you select or follow still shows its own route. A world too far away to show a disc is a point of light of the right brightness and colour; its label still finds it.</li>
          <li><b>Shadows are real</b>: moons cross their planets as dark spots at the right times, planets and moons eclipse each other, Saturn shadows its rings and the rings shadow Saturn. The rings are drawn from their measured brightness and transparency (the Cassini Division and Encke Gap are where they belong), look different from the lit and the unlit side, and glow when the Sun is behind them.</li>
          <li><b>Brightness</b>: the view is exposed for what you are looking at, as an eye or a camera would be, so Neptune is as easy to see as Earth, and the stars fade when a sunlit world or the Sun fills the view. <b>View ▾ → True sunlight</b> fixes the exposure at the Earth value instead: Saturn is then about 90 times dimmer than Earth and Neptune about 900 times, which is true, and nearly black on a screen.</li>
          <li><b>View ▾ → Scenic quality</b>: Automatic picks Low, Medium or High from your graphics card and steps down if the view becomes slow. The view is redrawn only when something changes, so a still picture costs nothing.</li>
          <li><b>What is real and what is not</b>: sizes, positions, rotation, lighting, shadows, the stars and (in the full edition) the maps of photographed worlds are real. Where nobody has seen a surface, or a map has gaps, the app draws a plausible one and says so: select the world and the inspector shows an <span class="badge badge-warn">Illustrative</span> badge with the reason. Clouds are one fixed pattern, the Sun's spots are generated, and so are the parts of Pluto and Charon that no spacecraft saw and the whole surface of every world that has no map (the moons of Uranus, most asteroids and comets).</li>
          <li>${EDITION_NOTE}</li>
        </ul>
      </section>
      <section>
        <h3>View from here</h3>
        <ul>
          <li><b>What it is</b>: stand at a place and look at its sky as it is at the moment the story clock shows. The place can be one of your bases, stations, ships, fleets or probes, or any point on a world with solid ground.</li>
          <li><b>Starting it</b>: select one of your objects and press <b>View from here</b> in the inspector. For a planet, moon or asteroid press <b>View from the surface…</b> and click the place on the globe. A base needs a place on its world: give it a latitude and a longitude in its form, or use <b>Pick on globe</b> there. A base that has no place yet asks you to click one the first time you view from it, and keeps it. While you click a place, the globe is lit evenly, like a map, so no side is in the dark; a moon is shown from the side that faces its planet, and the pointer tells you what stands in the sky of the spot under it (“Jupiter 83° up · night there now”). The place is used for drawing and for the view only: once the world shows a disc, the base's mark sits on its spot and turns with the world; trips still aim at the world itself. Worlds with no ground (the four giant planets and the Sun) have no such button: put a station in orbit round them and view from the station.</li>
          <li><b>Looking around</b>: drag to turn your head, and use the mouse wheel to zoom from a wide 100° view down to a 2° telescope view. The view starts at 60°, roughly what an eye takes in, with the ground and the horizon in it, turned towards the largest thing in the sky; what is higher up is a drag away. On the ground the horizon is level and north is true north. By day the stars are out of sight, as they would be to an eye on sunlit ground (<b>Show stars anyway</b> brings them back), and names are given only to things the eye could find. In orbit, up is away from the world below. A ship parked at a planet is put on a parking orbit, never at the planet's centre. On a ship under thrust, up is the way the ship accelerates, because that is where the crew's floor pushes; on a coasting ship up is north of the plane of the planets, and directions are given from dead ahead.</li>
          <li><b>The panel</b> lists what is in the sky now: for each thing its direction, its height above the horizon, how big it looks (“12.2° across, about 23 times as wide as the Moon from Earth”), how much of it is lit and how bright it is, and then what is below the horizon. Click a row to turn towards it. <b>Next sunrise</b>, <b>Next sunset</b>, <b>Local noon</b> and <b>Next eclipse</b> move the story clock to that moment. <b>Copy description</b> puts a short factual paragraph on the clipboard for your notes. <b>Save picture</b> saves the view as a PNG without the interface, up to 3840 x 2160. The panel folds away to a strip when you want all of the sky.</li>
          <li><b>Leaving</b>: <kbd>Esc</kbd> or <b>Leave</b> puts the camera, the selection and the clock back exactly where they were. <b>Leave and keep this time</b> goes back but leaves the clock where you moved it.</li>
          <li><b>What is real</b>: the directions, the apparent sizes, the phases and the brightness of everything in the sky, and the times of sunrise, sunset, noon and eclipses. They come from the same positions and rotations as the rest of the app. Light is not bent by the air, so on Earth a real sunrise comes about two minutes before the one shown.</li>
          <li><b>What is illustrative</b>: the ground. The landscape is made up; its colour follows the real colour of the world at that spot (the real map there in the full edition), and the horizon is at the right distance for the size of the world. The panel says <span class="badge badge-warn">Ground is illustrative</span>. The colours of the sky come from a simple model of the air: a blue day and a red sunset on Earth, a butterscotch day with a blue glow round the setting Sun on Mars, a black sky at noon on airless worlds. By day the stars fade, as they do for eyes and cameras; <b>Show stars anyway</b> brings them back. Where a ship waiting at a planet has to be put on an assumed parking orbit, the panel marks that too.</li>
          <li><b>Venus and Titan</b>: from the ground their skies are opaque. Nothing in the sky can be seen through the cloud and haze, so the panel says so instead of listing what is up there. <b>Clear the haze (not real)</b> takes the haze away to show where things would be. That is not what a person standing there would see, and the panel says so while it is on.</li>
        </ul>
      </section>
      <section>
        <h3>Commanding ships</h3>
        <ul>
          <li>Select a ship, fleet or probe: a command bar appears at the bottom of the view (and in the inspector). <b>Go to</b> (<kbd>G</kbd>) flies there and matches its speed (rendezvous); <b>Intercept</b> (<kbd>T</kbd>) reaches it as fast as possible and flies through at the closing speed.</li>
          <li>Then point at a destination — a planet, moon, asteroid, another ship or a station, or empty space (a point on the ecliptic plane): the planned path is drawn and a tooltip gives the arrival date, trip time, peak speed and delta-v (Δv). <b>Click</b> to set the course (an <b>Undo</b> button appears in the confirmation), <b>Esc</b> to cancel.</li>
          <li>The new course starts <i>now</i> (the current simulation time) from where the ship really is and how fast it is moving: the route is cut at this moment and a “course change” point is recorded, so scrubbing back shows the ship on its old path before the order. Torch ships (constant thrust) fly a burn–flip–brake profile solved under the gravity of the Sun and planets; coast ships make one burn now and coast on a ballistic arc (the cheapest of eight transfer times; the burn is shown).</li>
          <li><b>Cut engines</b> stops thrusting: the ship coasts on (a dashed line shows the next three years). <b>Drive</b> sets the acceleration (torch) or coast mode; <b>Set course…</b> gives full control (arrive by a date, transfer duration, intercept or rendezvous).</li>
          <li><b>Shift-click</b> more ships to command them together.</li>
        </ul>
      </section>
      <section>
        <h3>The asteroid belt</h3>
        <ul>
          <li>The <b>Belt</b> cloud shows every known asteroid larger than about 10 km (absolute magnitude H &lt; 13, about 7,700 objects inside 6 AU) moving on its real orbit. Colours: inner belt, middle, outer, the Hilda group (~4 AU) and the two Jupiter Trojan clouds (60° ahead of and behind Jupiter). Hover a dot for its name.</li>
          <li>The gaps are real: the <b>Kirkwood gaps</b> (View menu) at 2.06, 2.50, 2.82, 2.95 and 3.27 AU are orbits that Jupiter's resonances have emptied.</li>
          <li>For navigation or combat the belt is empty space: all of it together has about 4% of the Moon's mass, and kilometre-size rocks are typically millions of km apart. Its density matters for where settlements and mining would plausibly be, not for dodging rocks.</li>
        </ul>
      </section>
      <section>
        <h3>Time and the timeline</h3>
        <ul>
          <li>Play/pause, step back/forward by the chosen step, choose a rate (real time to 10 yr/s) and reverse time.</li>
          <li>Type a UTC date in the date field (<code>2187-03-14</code>, <code>2187-03-14 06:42</code>, negative years allowed) and press Enter, or use the picker.</li>
          <li>Timeline strip (bottom right): <b>drag the blue cursor</b> to scrub time (everything follows live; playback pauses), <b>click</b> the axis to jump there, <b>drag the background</b> to pan, and use the <b>mouse wheel</b> to zoom about the pointer (1 day to 500 years). Span presets (1 d … 100 yr) and <b>Fit events</b> sit above the strip; tick labels switch between hours, days, months and years. Story events are coloured ticks: hover for the title, click to jump. While playing, the window follows the cursor unless you are panning or zooming.</li>
        </ul>
      </section>
      <section>
        <h3>Keyboard shortcuts</h3>
        <table class="keys"><tbody>
          <tr><td><kbd>Space</kbd></td><td>Play / pause</td></tr>
          <tr><td><kbd>,</kbd> <kbd>.</kbd></td><td>Step back / forward</td></tr>
          <tr><td><kbd>[</kbd> <kbd>]</kbd></td><td>Slower / faster</td></tr>
          <tr><td><kbd>N</kbd></td><td>Jump to now</td></tr>
          <tr><td><kbd>O</kbd> / <kbd>I</kbd></td><td>Collapse / expand the object list / the inspector</td></tr>
          <tr><td><kbd>G</kbd> / <kbd>T</kbd></td><td>Selected ship: Go to / Intercept (then click a destination)</td></tr>
          <tr><td><kbd>C</kbd></td><td>Re-centre the view on the followed object</td></tr>
          <tr><td><kbd>Esc</kbd></td><td>Close dialogs and menus, cancel picking a place on a globe, cancel targeting or measuring, leave the view from a place, then clear the selection</td></tr>
          <tr><td><kbd>Enter</kbd> in search</td><td>Focus the first match</td></tr>
        </tbody></table>
      </section>
      <section>
        <h3>Your objects</h3>
        <ul>
          <li><b>＋ Add</b> creates ships, fleets, stations, habitats, bases, probes. Motion models: <b>Orbit</b> (Kepler elements about any body, with presets such as LEO, geostationary, areostationary), <b>Co-located</b> (surface base or “somewhere in orbit”), <b>Lagrange point</b> (L1–L5 of any pair), <b>Fixed point</b>, and <b>Route</b>.</li>
          <li>Every ship, fleet and probe has a <b>drive</b>: torch (constant thrust, e.g. 0.3 g) or coast (impulsive burns, ballistic arcs).</li>
          <li>A route is a list of stops (bodies, other objects or fixed points) with arrival/departure times. Each leg can fly as <b>torch</b> (rendezvous or intercept from the ship's actual state, arrival solved), <b>brachistochrone</b> (constant thrust with a midpoint flip — leave an arrival blank and give an acceleration to solve it), <b>ballistic</b> (a coast through the Sun + planets gravity field), or <b>linear</b>. Relative times like <code>+20</code> (days), <code>+12h</code>, <code>+1y</code> are accepted.</li>
          <li>Ballistic legs report the departure and arrival excess speeds (v∞), the burns from and into circular parking orbits (per-stop altitude; defaults 300 km for rocky planets and large moons, 10% of the radius for gas giants, half the radius (≥ 5 km) for small bodies; a station's own orbit when departing from one), the leg's total Δv, the three closest planetary approaches (flagged inside 2 sphere-of-influence radii) and any impact. Tick <b>flyby (no stop)</b> on an intermediate planet (or moon: its planet's gravity is used) for a gravity-assist analysis: v∞ in/out, turn angle, required periapsis altitude and a verdict. Flybys are marked by a small ring on the path.</li>
          <li>Brachistochrone legs get a <b>gravity audit</b>: the engine acceleration actually needed to hold the straight line against the Sun's and planets' gravity, the Δv including gravity, the gravity loss, and OK / marginal / cannot-hold status.</li>
          <li><b>Tools ▾ → Travel planner</b> answers “how long at 0.3 g?”, “what acceleration to get there in 10 days?” and “what does a ballistic transfer cost?” (v∞, parking-orbit burns with editable altitudes, closest approaches, and a duration scan), and can create a ship from the plan.</li>
          <li><b>Tools ▾ → Launch windows…</b> (also a tab of the planner): a porkchop plot of coasting transfers between two bodies — total Δv by departure date and flight time, the cheapest trip of each window listed (click a cell or <b>Use</b> to plan it with the N-body model) — and, for comparison, the trip time of a torch ship for every departure date.</li>
          <li>The <b>Distances</b> tab lists distance and one-way / round-trip light time from the selection to everything that matters; <b>Measure to…</b> draws a persistent line to the next object you click.</li>
        </ul>
      </section>
      ${storyToolsHelpHtml()}
      <section>
        <h3>Accuracy</h3>
        <ul>
          <li><b>How far to trust a position.</b> The inspector says it for every world, for the date the clock shows, in the line that begins with “Position:”. The figure comes from measuring this app against NASA JPL's Horizons service at thousands of dates from 1900 to 2300, and it is rounded up. A line marked ◇, with the badge <span class="badge badge-warn">Position uncertain</span>, means more than about 1° off, a date nobody has checked, or a world whose place JPL itself does not know. The angle is as seen from the Sun, for a moon from its planet; 1° is two full Moons side by side.</li>
          <li><b>Planets</b>: JPL/Standish Keplerian approximation, valid 3000 BC–3000 AD. Measured from 1900 to 2300, at most: Mercury, Venus and Earth 0.015° (32,000 km for Earth), Mars 0.06° (200,000 km), Jupiter 0.2° (2.7 million km), Saturn 0.36° (8.8 million km), Uranus 0.28° (13.4 million km), Neptune 0.1° (7.6 million km). Good for story geometry, not for navigation.</li>
          <li><b>Moon</b>: truncated Meeus series, about 0.02° (150 km) in this century and at most 0.05° (290 km) by 2300.</li>
          <li><b>Asteroids, dwarf planets and comets</b>: The 73 named asteroids, dwarf planets, near-Earth objects, centaurs and comets follow the orbits NASA JPL has worked out for them (JPL Horizons), from 1900 to 2300, including the slow changes the planets make to those orbits. Checked against JPL, seen from the Sun: dwarf planets, main-belt asteroids, Jupiter's Trojans and centaurs are never more than about 0.01° off (Ceres and Vesta in 2187: about 10,000 km), near-Earth objects and comets never more than about 0.02°. Pluto is placed at the balance point it shares with Charon, 2,100 km from its own centre.
            <ul>
              <li><b>What nobody knows.</b> Some of these bodies pass so close to a planet that JPL itself cannot say where they will be afterwards. The app then shows JPL's best guess, and the inspector warns of it. JPL's orbit is certain to less than half a degree until about 2106 for Apophis, 2118 for Borrelly, 2135 for Bennu (JPL's orbit ends there), 2172 for Giacobini-Zinner, 2210 for Wirtanen, 2222 for Churyumov-Gerasimenko, 2244 for Encke and 2256 for Ryugu; for Hartley 2 from 1942 to 2185, for Wild 2 from 1932 to 2080.</li>
              <li><b>Comets</b> are also pushed by their own jets of gas, a little differently at each return. Halley's returns of 1910 and 1986 come out within half a day of the real ones, and the next is on 28 July 2061. For a comet with strong jets a return a century away can be days off (Encke in 1901: 5 days; Giacobini-Zinner in 1900: 15 days). That was measured against the orbit JPL worked out for each past return, and the inspector uses it: for a past return it gives the figure, and for one too far ahead it says that the comet may be days early or late.</li>
              <li><b>Before 1900 and after 2300</b> each body simply goes on along its last orbit. A century outside, asteroids of the main belt and dwarf planets are then usually within 2° of their true place (the worst, Davida, is 10° off); comets, centaurs, Trojans and near-Earth objects may be anywhere on their orbit.</li>
            </ul></li>
          <li><b>Moons</b>: a long-term mean orbit for each moon (a slowly turning ellipse in a slowly turning plane), fitted to JPL Horizons over 1900–2300, or as far as Horizons goes (Saturn's moons to 2249, Neptune's and Pluto's to 2199, Himalia to 2198). The 22 moons that keep one face to their planet take their position along the orbit from their IAU rotation model, so they stay locked at any date. Error as seen from the planet, over the fitted years: typically under 0.2°; at worst 0.65° for 21 of the locked moons and 1.2° for Ariel; Himalia up to 2.4°, Hyperion up to 4.5° (it is in resonance with Titan), and Nereid under half a degree most of the time but briefly up to 13° as it whips through its closest approach. Outside the fitted years the orbits keep turning at the fitted rates and stay locked, but nothing checks them there. The Moon keeps its own series (above).</li>
          <li><b>Rotation and tilt</b>: every planet, the Moon and the larger moons turn on the axis and at the rate of the IAU 2015 rotation models (NASA's <code>pck00011</code> file); Earth uses precession and sidereal time. Checked against JPL Horizons: the point directly under the Sun is within 0.11° on Mars, Jupiter, Saturn, Uranus and the Moon. Longitudes are east-positive, latitudes measured from the centre. The spin of Uranus and Neptune is known only well enough that longitudes drift over decades (their cloud features move anyway). Small bodies without a rotation model spin about a guessed axis and are marked.</li>
          <li><b>Scenic look</b>: sunlight falls off with the square of distance, and eclipses are computed from the true sizes of the Sun's disc and the shadowing body (full shadow and partial shadow). Air glow is a single-scattering model: the blue limb, red twilight and the butterscotch haze of Mars come from published gas and dust properties, but light is not bent, so a setting Sun is not flattened and an eclipsed Moon comes out too dark. Stars are the 9,096 stars of the Yale Bright Star Catalogue at their year-2000 positions (the fastest, Arcturus, has moved 0.12° by 2187).</li>
          <li><b>Ballistic legs</b>: integrated in the gravity of the Sun and the 8 planets (Earth + Moon as one body at their barycentre), targeted to reach the destination at the arrival time, with patched-conic endpoints: the departure and arrival planets' gravity is switched off inside their sphere of influence (ramping back to full strength at 2 SOI radii), and the departure / capture burns are computed from the hyperbolic excess speed for a circular parking orbit. The two-body Lambert arc is shown while the N-body solution computes (typically well under a second) and if targeting fails (a yellow note says so). Moons and small bodies do not perturb trajectories.</li>
          <li><b>Flybys</b> are patched conics: the heliocentric path is continuous in position but kinks in velocity at the flyby; the hyperbola inside the planet's sphere of influence is not modelled in detail.</li>
          <li><b>Torch legs</b> (command mode, “Torch” leg profile): constant thrust in two phases (burn, flip, burn) from the ship's real position and velocity to the moving target, solved without gravity and then refined by shooting through the gravity of the Sun and the 8 planets (the departure and arrival planets' pull is switched off near them, as for ballistic legs). Below ~0.003 g the refinement may not converge; the gravity-free solution is then shown and flagged.</li>
          <li><b>Drift</b> (engines off): integrated in the Sun + 8 planets field for four years, then two-body.</li>
          <li><b>Belt cloud</b>: each of its asteroids stays on one fixed orbit, the one it was on in 2026 (JPL Small-Body Database). The belt as a whole looks as it should at any date, but a single dot can be tens of degrees from its true place a century or two away. The named asteroids in it are the exception: they stand where they really are.</li>
          <li><b>Brachistochrone legs</b> are straight lines at constant thrust with a midpoint flip; gravity is accounted for after the fact by the gravity audit (it does not bend the path). Constant-thrust legs below ~0.01 g are outside the model's validity: there the Sun's pull (0.0006 g at 1 AU) is comparable to the thrust and a straight line is not a meaningful trajectory.</li>
          <li><b>Light time</b>: straight-line distance / c, no relativistic corrections.</li>
          <li>Frame: heliocentric ecliptic J2000. Times are UTC (the ~1 min TT–UTC difference is below the model accuracy).</li>
        </ul>
      </section>
      <section>
        <h3>Saving, and where your story is kept</h3>
        <p><b>Inside the browser, always.</b> Every change is saved in this browser within a few seconds. That copy belongs to this browser on this computer: clearing the browser's data, or a full or damaged browser store, can take it away. The small label beside the scenario's name says where the story is kept: <b>In this browser only</b>, or the name of your story file and when it was last saved.</p>
        <p><b>In a file of your own, if you choose one.</b> <b>Scenario ▾ → Save to a file…</b> asks where. From then on every change to the story is also written to that file (<code>&lt;name&gt;.solarsystem.json</code>). It is an ordinary file: copy it, back it up, keep it in a synced folder. While only the clock or the view moves it is rewritten at most once a minute.</p>
        <p><b>Each time you open the tool</b> the label reads <b>Keep saving to …</b>. Click it. The browser then asks “Allow this site to edit …?”: choose <b>Allow</b>. (In Microsoft Edge the highlighted button is the other one, “Don't Allow”.) Edge asks this every time the tool is opened from disk; if your browser does not ask, saving simply carries on. Until you allow it, your changes are kept in the browser, and the file is brought up to date the moment you do.</p>
        <p><b>The file is never overwritten on a guess.</b> The story carries a count of its versions, in the file and in the browser. The tool writes the file without asking only when the file holds exactly the version your story on screen grew out of. In every other case it asks which to use: the file was changed on another computer, this browser's copy fell behind or was put back by another tab, an older copy of the tool saved it, or what is on screen is only the example. The one that is not chosen is kept as a copy first, and if that copy cannot be made nothing is replaced. The example, and a different story, are never written into your story file.</p>
        <p><b>Moving to another computer:</b> wait until the label says “saved”, copy the story file across, open the tool there and choose <b>Scenario ▾ → Open a story file…</b>. (A change made in the last second before the tool is closed is in the browser but may not be in the file yet; it reaches the file the next time the tool is opened here.)</p>
        <p><b>A new story is not put into the old file.</b> <b>New empty scenario</b>, <b>Load the example</b> and an <b>Import</b> that replaces keep the story you have as a copy, leave its file exactly as it is, and start the new one in this browser only, until you choose Save to a file… for it. <b>Go back to an earlier copy…</b> stays with the same file.</p>
        <p><b>Earlier copies.</b> The tool keeps your story as you left it on each of the 14 most recent days on which it changed, and a copy whenever a story is about to be replaced (the 20 most recently kept of those). <b>Scenario ▾ → Go back to an earlier copy…</b> lists them by date; opening one first keeps the present story as a copy too. They live inside the browser. Click the label, then <b>Keep the earlier copies in its folder too…</b>, to have them written as ordinary files beside the story file as well. A copy from before the positions of moons, asteroids and comets were corrected is a record: opened here, its trips are worked out again and it gives the new dates.</p>
        <p><b>If saving fails</b> (the browser's storage is full; the file is open in another program, read-only, gone, or the write does not finish; the browser was not allowed to write) the label says <b>NOT saved</b> and one line under the view's toolbar says why. <b>What to do…</b> on that line, or a click on the label, gives the ways out. The line can be put aside with its ✕; the label keeps saying how things stand. If the saved story cannot be read when the tool opens, it is not replaced by the example: the tool keeps the text, says what happened, and offers the earlier copies and your story file.</p>
        <p><b>One tab at a time.</b> If the same story is saved from another tab, this tab stops saving, so as not to overwrite the newer story, says so, and offers to load it. An older copy of the tool open in another tab does not know this rule and can still overwrite the browser's copy; your story file is then not touched without a question.</p>
        <p><b>Other browsers.</b> Firefox cannot write straight to a file of yours: there the story is kept in the browser only, so use <b>Scenario ▾ → Download a copy</b> regularly. <b>Scenario ▾ → Import</b> loads such a file (merge or replace); the same menu starts a new or the example scenario. The file is scenario format version 1: <code>{ version, name, savedAt, story, objects, events, view }</code> (see the README).</p>
      </section>
      <section>
        <h3>Data &amp; credits</h3>
        <p>Ephemeris data: NASA/JPL Solar System Dynamics — <a href="https://ssd.jpl.nasa.gov/planets/approx_pos.html" target="_blank" rel="noopener">Standish approximate planetary positions</a>,
        <a href="https://ssd.jpl.nasa.gov/tools/sbdb_lookup.html" target="_blank" rel="noopener">Small-Body Database</a> (${DATA_INFO.smallBodyCount} bodies, fetched ${fetched(DATA_INFO.smallBodiesFetchedAt)}) and
        <a href="https://ssd.jpl.nasa.gov/horizons/" target="_blank" rel="noopener">Horizons</a> (${DATA_INFO.moonCount} moons, fetched ${fetched(DATA_INFO.moonsFetchedAt)}; the long-term orbits of the asteroids, dwarf planets and comets, fetched ${fetched(DATA_INFO.smallOrbitsFetchedAt)}). Lunar series after J. Meeus, <i>Astronomical Algorithms</i>. Rendering: three.js. All data is bundled; the app works offline.</p>
        <p>Rotation models: NASA NAIF planetary constants kernel <code>pck00011.tpc</code> (IAU Working Group on Cartographic Coordinates and Rotational Elements, 2015). Stars: Hoffleit &amp; Warren, <i>The Bright Star Catalogue</i>, 5th revised edition (1991), public domain.</p>
      </section>
      <section>
        <h3>Maps &amp; picture credits</h3>
        ${mapCreditsHtml((id) => getBody(id)?.name ?? id)}
      </section>
    </div>`,
  });
}
