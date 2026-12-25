# Solar System Model — Build Specification

An interactive 3D solar system for writing hard science fiction. The writer needs to know, for any
date, where the planets, moons, dwarf planets, major asteroids and comets are; to place their own
ships, fleets, stations and bases; to move ships between bodies with physically plausible transfers;
to read off distances and light-lag between any two things; and to attach story events to dates.

This document is the complete specification for the implementation. The astrodynamics core in
`src/astro/` is already written and validated against JPL Horizons (`npm run validate`). Do not
rewrite it; build on it. Everything else described here must be created.

---

## 1. Stack and constraints

- **Vite + three.js + vanilla JavaScript (ES modules).** No TypeScript, no UI framework, no CSS
  framework. The only runtime dependency is `three` (latest; use `three/addons/...` imports for
  `OrbitControls` and `CSS2DRenderer`). Dev dependency: `vite`.
- `package.json` already exists with `"type": "module"` and scripts `dev`, `build`, `preview`,
  `validate`, `fetch-data`. Add dependencies with `npm install three` and `npm install -D vite`.
- `vite.config.js` must set `base: './'` so the built site works from any path (GitHub Pages
  serves it under `/solarsystemmodel/`).
- **Two editions, one codebase** (scenic edition; replaces the earlier ban on downloaded textures).
  - **Light edition**: `standalone/SolarSystem.html`, one file, no images, at most 3 MB, opens by double-click.
    Every visual is procedural.
  - **Full edition**: the `full-edition/` folder, one HTML file plus `maps/`, at most 400 MB with no single file
    over 40 MB, opens by double-click with no server and no install. It adds real maps.
  - Both run the same simulation and open the same scenario files. A body whose map is missing falls back to its
    light-edition look: never an error, never a black ball.
  - **The repository stays small and holds no downloaded images.** Map originals (`map-sources/`) and packed
    maps (`full-edition/`) are git-ignored and never committed; every source is credited in
    `docs/MAP-CREDITS.md`.
  - Anything in a scene that does not come from a real observation is marked "illustrative" in the inspector.
- **No runtime network access.** All ephemeris data is baked into JSON under `src/data/` by the
  fetch script and committed. The app must work offline after `npm run build`.
- Target: desktop Chrome/Edge/Firefox, window ≥ 1100 px wide. Dark theme.
- Windows host. Paths contain spaces and brackets: always quote them. Prefer the Write/Edit tools
  over shell heredocs for file content.
- Internal units everywhere: **AU, days, radians, Julian Date (JD)**. Display units: AU, km,
  million km, km/s, light-seconds/minutes/hours, g (9.80665 m/s²), calendar dates in UTC.
- Reference frame everywhere: **heliocentric ecliptic J2000**. In three.js the scene axes equal the
  ecliptic axes directly (x, y in the ecliptic plane, +z = ecliptic north). Set `camera.up = (0,0,1)`.

## 2. Existing modules (`src/astro/`) — API summary

- `constants.js`: `AU_KM`, `C_KM_S`, `LIGHT_S_PER_AU`, `DAY_S`, `J2000_JD`, `GM_SUN` (AU³/day²),
  `GM_SUN_KM3_S2`, `DEG`, `RAD`, `G0_M_S2`, `gmToAuDay(gmKm3S2)`, `kmToAu`, `auToKm`,
  `auDayToKmS`, `kmSToAuDay`, `mS2ToAuDay2`, `auDay2ToMS2`, `wrapDeg`, `wrapRad`, `wrapPiRad`.
- `vec3.js`: plain-array vector helpers `vadd vsub vscale vdot vcross vlen vdist vnorm vlerp rotX rotZ`.
- `time.js`: `dateToJd`, `jdToDate`, `nowJd`, `jdToT` (Julian centuries since J2000),
  `civilToJd(y,m,d,hh,mm,ss)`, `jdToCivil(jd)` → `{year,month,day,hour,minute,second}`,
  `formatJd(jd,{seconds,time})` → `"2187-03-14 06:42 UTC"`, `jdToInputValue`, `parseDateToJd(str)`
  (accepts `YYYY-MM-DD`, `YYYY-MM-DD HH:MM[:SS]`, negative years), `formatDuration(days)`.
- `kepler.js`: elements object `{a, e, i, om, w, M, epoch, n?}` (a in AU, angles rad, M at `epoch`,
  `n` mean motion rad/day optional — computed from a and mu when absent). Functions:
  `elementsToState(el, mu, jd)` → `{r, v}`; `elementsToPosition`; `orbitPath(el, mu, segments, rMax)`
  → array of `[x,y,z]` in the parent frame (closed ellipse, or hyperbolic arc to `rMax`);
  `stateToElements(r, v, mu, jd)` → full element set incl. `period`, `rp`, `ra`, `nu`;
  `periodDays(a, mu)`, `meanMotion`, `solveKeplerElliptic`, `solveKeplerHyperbolic`,
  `perifocalToReference`.
- `lambert.js`: `lambert(r1, r2, dt, mu, prograde=true)` → `{ok, v1, v2, a, iterations}`;
  `propagateUniversal(r0, v0, dt, mu)` → `{r, v}` (all conics);
  `brachistochroneFraction(tau)`, `brachistochroneAccel(D, T)`, `brachistochroneTime(D, a)`,
  `brachistochronePeakV(D, T)` (AU, days, AU/day²).
- `lagrange.js`: `lagrangePoint(rP, gmP, rS, gmS, 'L1'..'L5', normal=[0,0,1])` → position.
  `normal` should be the unit orbit normal of the secondary about the primary: `vnorm(vcross(rS-rP, vS-vP))`.
- `planets.js`: `planetState(key, jd)` / `planetPosition(key, jd)` for keys
  `mercury venus emb mars jupiter saturn uranus neptune` (heliocentric `{r, v}`);
  `earthState(jd)` (Earth itself, barycenter-corrected — use this for Earth, never `emb` directly);
  `planetElementsAt(key, jd)` (elements for drawing the orbit; `M` already evaluated at `jd`, `n: 0`);
  `moonGeocentric(jd)` → `{r (AU, geocentric ecliptic J2000), lonDeg, latDeg, distKm}`;
  `moonMeanElements(jd)` (for drawing the Moon's orbit ellipse about Earth);
  `equatorialToEcliptic(v)`, `eclipticToEquatorial(v)`.
- `scripts/validate-astro.mjs`: numeric validation; must keep passing (`npm run validate`).

If you find a genuine bug in `src/astro/`, fix it minimally, keep `npm run validate` green, and
mention the change in your final report.

## 3. Data acquisition — `scripts/fetch-data.mjs`

A Node script (uses global `fetch`, Node 22) that writes two JSON files which are committed to the repo.
Rate-limit politely (sequential requests, ~250 ms apart). On any individual failure, log it, use the
fallback values in §3.4 if available, and continue. The app must never depend on this script at runtime.

### 3.1 Small bodies → `src/data/smallbodies.json`

Source: JPL SBDB API, `https://ssd-api.jpl.nasa.gov/sbdb.api?sstr=<KEY>&phys-par=1&full-prec=1`.
Response: `orbit.epoch` (JD string), `orbit.elements[]` of `{name, value}` with names
`e a q i om w ma tp per n ad` (a, q, ad in AU; i, om, w, ma in degrees; per in days);
`phys_par[]` of `{name, value, units}` with possible names `H`, `diameter` (km), `GM` (km³/s²),
`rot_per` (h), `albedo`, `extent`. `object.fullname`, `object.shortname`, `object.orbit_class.name`.

Fetch these (key → id, display name, category):

| category | keys (sstr) |
|---|---|
| dwarf | `Pluto`, `1` (Ceres), `136199` (Eris), `136108` (Haumea), `136472` (Makemake), `225088` (Gonggong), `50000` (Quaoar), `90377` (Sedna), `90482` (Orcus) |
| asteroid (main belt) | `2` Pallas, `3` Juno, `4` Vesta, `5` Astraea, `6` Hebe, `7` Iris, `8` Flora, `9` Metis, `10` Hygiea, `15` Eunomia, `16` Psyche, `19` Fortuna, `21` Lutetia, `24` Themis, `29` Amphitrite, `31` Euphrosyne, `52` Europa, `65` Cybele, `87` Sylvia, `88` Thisbe, `107` Camilla, `121` Hermione, `216` Kleopatra, `243` Ida, `253` Mathilde, `324` Bamberga, `511` Davida, `532` Herculina, `704` Interamnia, `951` Gaspra |
| trojan | `588` Achilles, `624` Hektor, `617` Patroclus, `884` Priamus |
| neo | `433` Eros, `1036` Ganymed, `1566` Icarus, `1862` Apollo, `1221` Amor, `3200` Phaethon, `3753` Cruithne, `4179` Toutatis, `25143` Itokawa, `65803` Didymos, `99942` Apophis, `101955` Bennu, `162173` Ryugu, `2062` Aten |
| centaur | `2060` Chiron, `10199` Chariklo, `944` Hidalgo, `5145` Pholus |
| comet | `1P` Halley, `2P` Encke, `9P` Tempel 1, `67P` Churyumov-Gerasimenko, `81P` Wild 2, `103P` Hartley 2, `109P` Swift-Tuttle, `C/1995 O1` Hale-Bopp, `46P` Wirtanen, `55P` Tempel-Tuttle, `21P` Giacobini-Zinner, `19P` Borrelly |

Output record schema (one per body):
```json
{ "id": "ceres", "name": "Ceres", "designation": "1 Ceres (A801 AA)", "category": "dwarf",
  "orbitClass": "Main-belt Asteroid", "epochJd": 2461200.5,
  "elements": { "a": 2.7655, "e": 0.0797, "iDeg": 10.588, "omDeg": 80.249, "wDeg": 73.294, "maDeg": 274.42, "periodDays": 1679.85 },
  "radiusKm": 469.7, "gmKm3S2": 62.6284, "rotationHours": 9.07, "albedo": 0.09, "H": 3.34 }
```
`id` = lowercase name, non-alphanumerics → `-` (e.g. `hale-bopp`, `tempel-1`). `radiusKm` =
diameter/2 when SBDB has a diameter; otherwise from absolute magnitude H:
`D_km = 1329 / sqrt(albedo) * 10^(-H/5)` with albedo default 0.10 (0.04 for comets). `gmKm3S2`
null when unknown (the app then estimates mass from radius assuming 2000 kg/m³, only needed for
orbit-around-asteroid custom objects: `GM = G * (4/3)π r³ ρ`).

### 3.2 Moons → `src/data/moons.json`

Source: JPL Horizons API, osculating elements at J2000 relative to the parent, ecliptic frame:
```
https://ssd.jpl.nasa.gov/api/horizons.api?format=text&COMMAND='<ID>'&OBJ_DATA='YES'&MAKE_EPHEM='YES'
  &EPHEM_TYPE='ELEMENTS'&CENTER='500@<PARENT>'&START_TIME='2000-01-01 12:00'&STOP_TIME='2000-01-02'
  &STEP_SIZE='2d'&REF_PLANE='ECLIPTIC'&OUT_UNITS='KM-S'
```
(URL-encode the quoted values.) The block between `$$SOE` and `$$EOE` contains
`EC= QR= IN= OM= W = Tp= N = MA= TA= A = AD= PR=` (km, degrees, N in deg/s, PR in s). Parse with a
regex like `/(EC|QR|IN|OM|W|Tp|N|MA|TA|A|AD|PR)\s*=\s*([-+0-9.E]+)/g`. The object-data header may
contain `Mean radius (km) = 1821.49` or `Radius (km) = ...` and `GM (km^3/s^2) = 5959.9`; parse
when present, otherwise use the fallback table in §3.4.

Moons to fetch (Horizons ID, parent center code, parent app id):

- Mars (`499`, parent `mars`): 401 Phobos, 402 Deimos
- Jupiter (`599`, `jupiter`): 501 Io, 502 Europa, 503 Ganymede, 504 Callisto, 505 Amalthea, 506 Himalia
- Saturn (`699`, `saturn`): 601 Mimas, 602 Enceladus, 603 Tethys, 604 Dione, 605 Rhea, 606 Titan, 607 Hyperion, 608 Iapetus, 609 Phoebe
- Uranus (`799`, `uranus`): 705 Miranda, 701 Ariel, 702 Umbriel, 703 Titania, 704 Oberon
- Neptune (`899`, `neptune`): 801 Triton, 802 Nereid, 808 Proteus
- Pluto (`999`, `pluto`): 901 Charon, 902 Nix, 903 Hydra

Earth's Moon is **not** fetched; it uses `moonGeocentric()`.

Output record schema:
```json
{ "id": "io", "name": "Io", "parent": "jupiter", "horizonsId": 501, "epochJd": 2451545.0,
  "elements": { "aKm": 422036.4, "e": 0.004716, "iDeg": 2.2126, "omDeg": 336.85, "wDeg": 66.165, "maDeg": 335.15, "nDegPerDay": 203.23 },
  "radiusKm": 1821.5, "gmKm3S2": 5959.9 }
```
`nDegPerDay = N(deg/s) * 86400`. Use `nDegPerDay` as the mean motion (convert to rad/day for the
`n` field of the elements object) rather than recomputing from GM, so periods match Horizons.

### 3.3 Planets and Sun (hard-coded in `src/data/catalog.js`)

| id | name | radius km | GM km³/s² | color | notes |
|---|---|---|---|---|---|
| sun | Sun | 695700 | 1.32712440018e11 | #fff1c9 | emissive + glow |
| mercury | Mercury | 2439.7 | 22031.78 | #9c9088 | |
| venus | Venus | 6051.8 | 324858.6 | #e6c89c | |
| earth | Earth | 6371.0 | 398600.4418 | #4f8fd9 | |
| moon | Moon | 1737.4 | 4902.8 | #b8b8b8 | parent earth, special ephemeris |
| mars | Mars | 3389.5 | 42828.37 | #d1693f | |
| jupiter | Jupiter | 69911 | 126686534 | #d8b48a | |
| saturn | Saturn | 58232 | 37931187 | #e3d1a0 | rings: inner 74500 km, outer 136780 km; pole RA 40.589°, Dec 83.537° |
| uranus | Uranus | 25362 | 5793939 | #9fd7e3 | |
| neptune | Neptune | 24622 | 6836529 | #4b70dd | |

Saturn's ring orientation: pole unit vector in equatorial coordinates
`(cos δ cos α, cos δ sin α, sin δ)` → `equatorialToEcliptic()` → use as the ring mesh's normal.

### 3.4 Fallback physical data for moons (km; GM km³/s² where known)

Phobos 11.1 (0.0007) · Deimos 6.2 (0.0001) · Io 1821.6 (5959.9) · Europa 1560.8 (3202.7) ·
Ganymede 2634.1 (9887.8) · Callisto 2410.3 (7179.3) · Amalthea 83.5 · Himalia 85 ·
Mimas 198.2 (2.5) · Enceladus 252.1 (7.2) · Tethys 531.1 (41.2) · Dione 561.4 (73.1) ·
Rhea 763.8 (153.9) · Titan 2574.7 (8978.1) · Hyperion 135 · Iapetus 734.5 (120.5) · Phoebe 106.5 ·
Miranda 235.8 (4.4) · Ariel 578.9 (86.4) · Umbriel 584.7 (81.5) · Titania 788.4 (228.2) ·
Oberon 761.4 (192.4) · Triton 1353.4 (1427.6) · Nereid 170 · Proteus 210 ·
Charon 606 (105.9) · Nix 25 · Hydra 27.
Pluto itself: radius 1188.3, GM 869.6 (SBDB may lack these; apply as fallback).

Moon display colors: pick muted greys/tans per moon; Io yellowish (#d9c27a), Europa pale (#d8d2c4),
Titan orange (#d9a066), Triton pinkish grey (#c8b8b0), Enceladus white (#eeeeee).

## 4. Unified body catalog and ephemeris engine (`src/sim/`)

`catalog.js` builds one array of **body descriptors** from §3 data:
```js
{ id, name, type: 'star'|'planet'|'moon'|'dwarf'|'asteroid'|'trojan'|'neo'|'centaur'|'comet',
  parent: id|null, radiusKm, gmKm3S2 (number|null), color, designation?, orbitClass?,
  ephem: { kind: 'sun' } | { kind: 'planet', key } | { kind: 'earth' } | { kind: 'moon-earth' }
       | { kind: 'kepler', elements /* AU, rad, n rad/day, epoch */, muKey: 'sun'|parentId } }
```
Elements for small bodies: `a` in AU, angles converted to radians, `n = 2π/periodDays`.
Elements for moons: `a = aKm / AU_KM`, `n = nDegPerDay * DEG`, mu = parent GM converted with
`gmToAuDay`.

`ephemeris.js` exposes:
- `getState(id, jd)` → `{ r, v }` heliocentric ecliptic J2000 (AU, AU/day). Moons: parent state +
  relative state. Earth: `earthState`. Moon: `earthState(jd).r + moonGeocentric(jd).r` (velocity:
  finite difference ±0.01 d, or Earth's velocity + finite-difference of moonGeocentric).
  **Memoize per `(id, jd)`** with a per-frame cache (clear when jd changes) because the render loop,
  the info panel, and custom-object evaluation all call it for the same jd.
- `getPosition(id, jd)` → `r`.
- `getOrbitPath(id, jd)` → `{ center: parentId|'sun', points: [[x,y,z], ...] }` in the parent's frame
  (planets: `planetElementsAt`, orbit recomputed when |jd − cachedJd| > 3650 days; moon: `moonMeanElements`,
  recompute every 30 days of sim time; kepler bodies: fixed, computed once; use `rMax = 1.5 × a(1+e)` cap
  of 2000 AU for hyperbolic/near-parabolic).
- `getMu(id)` → GM in AU³/day² (for custom orbits; estimate from radius when null, see §3.1).
- `getOrbitNormal(secondaryId, jd)` → unit normal of the secondary's orbit about its parent.

## 5. Custom objects (ships, fleets, stations, bases, probes) — `src/sim/custom.js`

Data model (stored in the scenario, see §9):
```js
{ id: 'uuid', name: 'ISV Kestrel', type: 'ship'|'fleet'|'station'|'habitat'|'base'|'probe'|'other',
  color: '#ff8800', notes: 'free text (markdown-free)', tags: ['Navy', 'Act 2'],
  existsFromJd: null|number, existsUntilJd: null|number,   // hidden outside this window
  showPath: true,
  motion: <one of the kinds below> }
```
Motion kinds and the exact position rule `pos(jd)`:

1. **`orbit`** `{ kind:'orbit', parent:id, aKm, e, iDeg, omDeg, wDeg, m0Deg, epochJd }`
   Relative Keplerian orbit about `parent` (any natural body or another custom object), ecliptic
   frame. `pos = getPosition(parent, jd) + elementsToState({a: aKm/AU_KM, e, i, om, w, M: m0, epoch}, getMu(parent), jd).r`.
   The UI offers presets: altitude input (a = radius + altitude) and named presets (LEO 400 km,
   GEO/geostationary, lunar 100 km, areostationary 17032 km alt, etc.).
2. **`colocated`** `{ kind:'colocated', parent:id, label?:string }` — surface base, colony, or
   "in orbit (unspecified)". `pos = getPosition(parent, jd)`. Rendered slightly offset above the
   body surface in screen space so the label does not collide with the body's label.
3. **`lagrange`** `{ kind:'lagrange', primary:id, secondary:id, point:'L1'|'L2'|'L3'|'L4'|'L5' }`
   `pos = lagrangePoint(rP, gmP, rS, gmS, point, getOrbitNormal(secondary, jd))` using heliocentric
   positions of both bodies at `jd`. Typical pairs: sun–earth, earth–moon, sun–mars, sun–jupiter.
4. **`fixed`** `{ kind:'fixed', x, y, z }` heliocentric ecliptic AU (UI also accepts km).
5. **`route`** `{ kind:'route', profile:'brachistochrone'|'ballistic'|'linear', accelG?: number,
   stops: [ { ref: id|null, x?, y?, z?, arriveJd: number|null, departJd: number|null }, ... ] }`
   A stop is a body/custom object (`ref`) or a fixed heliocentric point (`ref: null` with x,y,z in AU).
   Let `S_i(t)` be the stop's position at time t. Rules:
   - Before `stops[0].departJd` (or if only one stop): `pos = S_0(jd)`.
   - If `stops[i].arriveJd ≤ jd ≤ stops[i].departJd`: parked, `pos = S_i(jd)`.
   - After the last stop's `arriveJd`: `pos = S_last(jd)`.
   - Leg from stop i (t0 = `departJd`) to stop i+1 (t1 = `arriveJd`), with `P0 = S_i(t0)`,
     `P1 = S_{i+1}(t1)`, `T = t1 − t0`, `τ = (jd − t0)/T`:
     - `linear`: `pos = P0 + (P1 − P0)·τ`.
     - `brachistochrone`: `pos = P0 + (P1 − P0)·brachistochroneFraction(τ)` (constant thrust, flip at
       midpoint, straight line in inertial space — solar gravity neglected, valid for ≳0.01 g).
       Derived: `D = |P1−P0|`, `accel = 4D/T²`, `vPeak = 2D/T`, `Δv = 4D/T`.
     - `ballistic`: `sol = lambert(P0, P1, T, GM_SUN, true)`; `pos = propagateUniversal(P0, sol.v1, jd − t0, GM_SUN).r`.
       Derived: departure excess speed `|sol.v1 − vel(S_i, t0)|`, arrival `|sol.v2 − vel(S_{i+1}, t1)|`,
       transfer `a`, `e` via `stateToElements`. If `!sol.ok`, fall back to `linear` for that leg and
       flag it in the UI ("no ballistic solution").
     Cache per-leg derived data (Lambert solution, sampled path) keyed by the leg's JSON; recompute
     only when the object is edited.
   - Validation: times strictly increasing along the route; `arriveJd` of stop i+1 > `departJd` of stop i.
     The editor must show inline errors and refuse to save an inconsistent route.
   - **Solve arrival from acceleration** (brachistochrone only): when the user enters `accelG` and leaves
     a leg's arrival blank, compute `a = mS2ToAuDay2(accelG·G0)`, then iterate
     `T ← brachistochroneTime(|S_{i+1}(t0+T) − S_i(t0)|, a)` starting from `T = brachistochroneTime(|S_{i+1}(t0) − S_i(t0)|, a)`
     for 12 iterations, and fill `arriveJd = t0 + T`. Do this at save time (the stored route always
     has explicit times).
   - Velocity of a custom object (for the info panel): central finite difference ±0.005 day.
   - References to other custom objects are allowed (a fleet escorting a flagship, a shuttle based on a
     station). Guard against cycles with a recursion depth limit of 4; on cycle, treat as fixed at origin
     and show an error badge.

`src/sim/custom.js` exports `customState(obj, jd, ctx)` → `{ r, v, legInfo }` and
`customPath(obj, ctx)` → array of polylines (one per transfer leg, 128–256 samples each; parked
segments are not drawn) for rendering.

## 6. Rendering (`src/scene/`)

- `WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true })`, `PerspectiveCamera(50, aspect, 1e-7, 1e7)`,
  `camera.up.set(0,0,1)`. Scene unit = 1 AU. `OrbitControls` with `enablePan = false`,
  `enableDamping = true`, `zoomSpeed` tuned, `minDistance = 2e-7`, `maxDistance = 5000`. Mouse wheel zoom
  must feel logarithmic (OrbitControls dolly is multiplicative, which is fine).
- **Focus-relative origin.** The controls' target is always `(0,0,0)`. Every frame compute
  `F = getPosition(focusId, jd)`; set each object's `mesh.position = worldPos − F` (computed in doubles,
  then assigned). Orbit-line groups are placed at `centerPos − F`. This keeps float precision where the
  camera looks and makes the camera follow the focused object through time automatically.
  When focus changes, keep the camera's current orientation and set its distance to
  `max(6 × radius, 2.5 × (largest moon orbit radius), minimum 1e-5 AU)`; animate the transition over
  ~0.6 s (ease-out) by tweening the subtraction offset, or simply snap if animation proves fiddly.
- **Bodies**: one shared `SphereGeometry(1, 48, 24)`, per-body `MeshStandardMaterial({ color })`
  (Sun: `MeshBasicMaterial`). `mesh.scale = radiusAu × k`, where each frame `k` enforces a **minimum
  on-screen radius**: `pxRadius = radiusAu / dist × (viewportHeight/2) / tan(fov/2)`; if
  `pxRadius < minPx` then `k = minPx / pxRadius`, else `k = 1`. `minPx` comes from the "Marker size"
  slider (0 = true scale, default 4, max 12). Custom objects are rendered as small octahedron/diamond
  meshes (ships, probes), rings (stations/habitats) or flat discs (bases) with a fixed on-screen size
  (~6 px) in their color, plus a 1-px outline sprite when selected.
- **Moon visibility**: hide a moon's mesh, label and orbit when the apparent radius of its orbit
  `aMoon / distToParent × (viewportHeight/2)/tan(fov/2) < 10 px`. Same rule for custom objects in
  `orbit` kind about a body.
- **Orbit lines**: `Line` + `LineBasicMaterial` (transparent, opacity ~0.5), colors by category
  (planets: category colour tinted; moons grey; asteroids olive; comets cyan; custom: object colour).
  Planet orbit lines are rebuilt when the ephemeris cache says so (§4). The selected body's orbit is
  drawn brighter.
- **Custom routes**: full path polyline in the object's colour (past part dimmer than future, if easy),
  dashed `LineDashedMaterial` for ballistic legs optional. Toggle per object (`showPath`).
- **Labels**: `CSS2DRenderer` with one `<div class="label label-planet">` per visible body/object;
  click on a label selects/focuses. Category toggles hide labels and meshes together. Label text:
  name; custom objects additionally show a small type glyph.
- **Picking**: on click, project all visible objects to screen space and pick the nearest within 14 px;
  ignore drags (> 5 px mouse movement). Double-click focuses; single click selects (info panel) and
  focuses as well — one behaviour: click = select + focus. Hovering highlights the label.
- **Sun**: true-scale emissive sphere + additive-blended radial-gradient `Sprite` sized to a fixed
  ~36 px, plus `PointLight` at the Sun (decay 0, intensity ~3) and `AmbientLight(0xffffff, 0.35)`.
- **Saturn rings**: `RingGeometry(innerAu, outerAu, 96)`, `MeshBasicMaterial({ side: DoubleSide,
  transparent: true, opacity: 0.6, color: '#c8b995' })`, oriented to the pole (§3.3); scales with the
  body's `k` factor.
- **Ecliptic grid**: concentric circles at 0.39, 0.72, 1, 1.52, 2, 3, 5, 10, 20, 30, 50, 100 AU
  (faint, planet distances slightly brighter) plus 12 radial spokes; `CSS2D` labels "1 AU", "5 AU"…
  Toggle. Centered on the Sun.
- **Starfield**: `Points` with 5000 random unit directions × 5e4 AU, `sizeAttenuation: false`,
  size 1.5, subtle colour variation.
- **Measurement line**: when "Measure" has two endpoints, draw a line between them each frame and a
  mid-point CSS2D label: `0.524 AU · 78.4 M km · 4 min 21 s light`.
- Resize handling; `requestAnimationFrame` loop that only re-renders when something changed or time
  is playing (cheap enough to always render at 60 fps; keep it simple).

## 7. Time control (`src/sim/clock.js` + bottom bar UI)

State: `jd` (number), `playing` (bool), `rate` (sim seconds per real second; negative allowed).
Presets: Real time (1), 1 min/s (60), 1 h/s (3600), 1 day/s, 1 week/s, 1 month/s (30 d), 1 yr/s
(365.25 d), 10 yr/s. Buttons: ⏮ step back / ⏯ play-pause / ⏭ step forward with a step-size
dropdown (1 h, 1 d, 7 d, 30 d, 1 yr); "Now" (sets to `nowJd()`); a date text field accepting
`parseDateToJd` input (Enter applies; invalid shows red); a `datetime-local` picker as an
alternative where year ≤ 9999. Display: `formatJd(jd)` and the JD number. Keyboard: Space = play/pause,
`,`/`.` = step back/forward, `[`/`]` = slower/faster, `N` = now, `Esc` closes modals.
Reverse-play toggle (negates `rate`). While playing, advance `jd += rate × dtRealSeconds / 86400`.

## 8. UI (`index.html`, `src/styles.css`, `src/ui/*.js`)

> **Changed on 2026-12-24** ("The picture fills the window", at the end of this file): the layout below, a grid with
> panels beside the view, was replaced by a view that fills the window with sheets over it, and the events strip by a
> timeline of trips. The contents of the inspector, the dialogs and the object list are still as described here.

Layout (CSS grid): top bar; left sidebar (object browser, collapsible); center canvas; right sidebar
(inspector); bottom bar (time + events timeline). Dark theme (#0b0e14 background, #d7dce5 text,
accent #5aa9ff), system font, tabular numerals for data. Everything keyboard-accessible where cheap.

**Top bar**: title "Solar System Model"; search box (filters the object list, Enter focuses the first
match); toggle chips: Orbits · Labels · Grid · Moons · Asteroids · Comets · Custom; "Marker size"
slider; View menu: Top-down (ecliptic north, looking down at the focus), Oblique (default, ~35° elevation),
Inner system (focus Sun, distance ~3.5 AU), Outer system (~45 AU), Kuiper belt (~110 AU), Frame selection;
buttons: ＋ Object · Planner · Events · Import · Export · Help.

**Left sidebar — object browser**: groups (collapsible): Custom objects (with edit ✎ and delete 🗑 per
row and "＋ new"), Sun & planets (moons nested under their planet), Dwarf planets, Asteroids
(main belt + Trojans), Near-Earth objects, Centaurs, Comets. Row: colour dot, name, and for custom
objects a type glyph. Click → select + focus. The selected row is highlighted.

**Right sidebar — inspector** for the selection (tabs: Overview · Distances · Orbit):
- Overview: name, type/category, parent, radius (km), GM, rotation (if known), designation/orbit class;
  heliocentric position x/y/z (AU, 6 decimals), distance from Sun (AU and M km), speed (km/s),
  for moons: distance from parent (km); for custom objects: motion summary (kind; for routes: current
  leg "Earth → Mars, departed 2187-03-02, arrives 2187-05-14 (in 31.2 d)", accel in g, peak velocity
  km/s, Δv km/s, distance; for ballistic: departure/arrival excess speed, transfer a/e), status badges
  (parked / in transit / not yet exists), editable notes textarea (autosaves), tags.
- Distances: table of distance from the selection to the Sun, all planets, the Moon, and every custom
  object (and the selection's parent and sibling moons when relevant): AU · M km · one-way light time
  · round-trip. Sortable by distance (default). A "Measure to…" button arms measure mode: the next
  click on any object sets the second endpoint; the measurement persists (line + label) until cleared.
- Orbit: osculating elements of the selection about its parent (a, e, i, Ω, ω, M, period, periapsis,
  apoapsis) from `stateToElements` of its current relative state.

**Bottom bar**: time controls (§7) on the left; on the right an **events timeline strip**: a horizontal
axis spanning `[min(eventJd, jd) − margin, max(eventJd, jd) + margin]` with tick marks for story events
(coloured), the current time as a vertical cursor; clicking a tick jumps to it; hovering shows title.
Buttons: "＋ event at current time", "Events…" (opens the list editor).

**Modals**:
- **Object editor** (add/edit): name, type, colour (palette + input), tags, notes, existence window
  (optional from/until dates), show path checkbox; motion kind tabs: Orbit / Co-located / Lagrange /
  Fixed / Route. Route tab: profile select, optional acceleration (g) for brachistochrone, stops table
  (ref select with search across natural bodies + custom objects, or fixed xyz; arrive/depart date
  fields; add/remove/reorder). Live validation summary (computed legs: distance, duration, accel, peak v,
  Δv; for ballistic: departure/arrival speeds; warnings). Save/Cancel/Delete. Body selects list bodies
  grouped by category.
- **Travel planner**: from, to (any body/custom object), departure date (default current jd),
  mode: (a) Brachistochrone, given acceleration (g) → duration, arrival date, peak velocity, Δv, distance
  at departure and arrival (uses the iterative solve from §5); (b) Brachistochrone, given duration →
  required acceleration (g and m/s²), peak v, Δv; (c) Ballistic (Lambert), given duration → departure
  and arrival excess speeds (km/s), transfer orbit a/e, perihelion distance; (d) a "scan" table for
  ballistic mode: durations from 60 d to 3 yr in ~12 steps with total excess Δv, to spot cheap windows.
  Always shows the straight-line distance and one-way light time at departure. Button
  "Create ship from this plan" → opens the object editor prefilled with a 2-stop route.
- **Events editor**: list (date, title, notes, colour) with add/edit/delete; "Jump" per row; sort by date.
- **Import**: file input (JSON, §9) with a preview of counts and a merge/replace choice.
- **Help**: controls, keyboard shortcuts, accuracy notes (§11), scenario format pointer, credits (JPL SSD).

Toasts for save/import/export/errors (bottom-center, auto-dismiss).

## 9. Scenario persistence (`src/sim/scenario.js`)

```json
{ "version": 1, "name": "My Story", "savedAt": "ISO string",
  "objects": [ ...custom objects (§5) ], "events": [ { "id", "jd", "title", "notes", "color" } ],
  "view": { "jd": 2461324.5, "focus": "earth", "toggles": { "orbits": true, ... }, "markerPx": 4 } }
```
- Autosave to `localStorage['ssm.scenario.v1']` debounced 500 ms on any change (objects, events, view).
- Export: download `<name>.solarsystem.json` (pretty-printed). Import: validate `version`, ids
  deduplicated on merge. "New scenario" clears (with confirm). Scenario name editable in the top bar
  (click to edit).
- On first run (no saved data) load the **example scenario** generated relative to the current date
  `t = nowJd()` (times rounded to whole days). Compute route arrival times with the §5 solver so the
  example is self-consistent:
  1. "Gateway Station" — station, `orbit` earth, a = 42164 km (geostationary), e 0, i 0.
  2. "Tsiolkovsky Yards" — habitat, `lagrange` earth–moon L2.
  3. "Ardent" — ship, `route` brachistochrone 0.3 g: Earth (depart t+10 d) → Mars (arrive solved; depart +20 d) → Ceres (arrive solved).
  4. "Hermes" — ship, `route` ballistic: Earth (depart t+30 d) → Mars (arrive t+30+240 d). Notes: "Slow freighter, Hohmann-ish."
  5. "Olympus Base" — base, `colocated` mars.
  6. "Perimeter Watch" — fleet, `orbit` jupiter, a = 1.9e6 km (just outside Callisto), i 2°.
  7. "Far Horizon" — probe, `route` brachistochrone 0.01 g: Earth (depart t+60 d) → Neptune (arrive solved).
  8. "Vesta Mining Camp" — base, `colocated` vesta.
  Events: "Ardent departs Earth" (t+10 d), "Ardent arrives Mars" (solved), "Hermes departs" (t+30 d),
  "Opposition watch" (t+400 d).
  Name: "Example scenario". Scenario view: jd = t, focus = sun, oblique view, distance ~3.5 AU.

## 10. Project layout

```
index.html                 app shell (static markup for bars/panels/modals)
vite.config.js             base: './'
package.json               (exists)
README.md                  user documentation (see §12)
.gitignore                 node_modules/ dist/ .vite/ .claude/ *.log
.github/workflows/deploy.yml   manual GitHub Pages deploy (workflow_dispatch only)
.claude/launch.json        { "configurations": [{ "name": "dev", "runtimeExecutable": "npm", "runtimeArgs": ["run","dev","--","--port","5173","--strictPort"], "port": 5173 }] }  (gitignored)
scripts/fetch-data.mjs     §3
scripts/validate-astro.mjs (exists)
src/main.js                bootstrap: load data, build catalog, scene, UI, start loop
src/styles.css
src/astro/*                (exists)
src/data/catalog.js        planets/sun table + colours + loader that merges smallbodies.json & moons.json
src/data/smallbodies.json  generated
src/data/moons.json        generated
src/sim/ephemeris.js       §4
src/sim/custom.js          §5
src/sim/clock.js           §7
src/sim/scenario.js        §9 (+ example scenario)
src/sim/store.js           tiny observable app state (selection, focus, toggles, measure, jd) with subscribe()
src/scene/renderer.js      three setup, resize, loop, focus-relative update
src/scene/bodies.js        meshes, orbit lines, labels for natural bodies
src/scene/customObjects.js meshes, paths, labels for custom objects
src/scene/grid.js, starfield.js, measure.js
src/ui/topbar.js, sidebar.js, inspector.js, timebar.js, timeline.js, modals/objectEditor.js,
       modals/planner.js, modals/events.js, modals/importExport.js, modals/help.js, toast.js, format.js
```
`format.js`: `fmtAu(x)`, `fmtKm(x)`, `fmtMkm`, `fmtKmS`, `fmtLightTime(seconds)` ("4 min 21 s",
"1 h 12 min", "5.2 h", "2.3 light-days"), `fmtG`, `fmtDeg`, `fmtDuration` (wraps `formatDuration`).

Keep modules small and documented with JSDoc. No global mutable state except the store.

## 11. Accuracy notes (must appear in Help and README)

- Planets: JPL/Standish Keplerian approximation, valid 3000 BC–3000 AD; typical error a few
  arcminutes in heliocentric longitude (Jupiter up to ~5′ far from J2000), i.e. ~10⁵–10⁶ km. Good for
  story geometry, not for navigation.
- Moon: truncated Meeus series, ~0.02° (≈150 km).
- Small bodies: SBDB osculating elements at their epoch, propagated as unperturbed Kepler orbits.
  Accurate for a few decades around the epoch for main-belt asteroids; comets and NEOs drift quickly
  (planetary perturbations and outgassing ignored). Re-run `npm run fetch-data` to refresh.
- Moons: Horizons osculating elements at J2000 propagated as fixed Kepler orbits; orbit planes are
  right, phases drift over decades.
- Transfers: brachistochrone = straight line, constant thrust, midpoint flip, solar gravity ignored;
  ballistic = two-body Lambert about the Sun, planetary gravity ignored (no SOI, no capture burns).
- Light time: straight-line distance / c, no relativistic corrections.

## 12. README.md

Sections: What it is · Features (bulleted, with the motion models and planner) · Quick start
(`npm install`, `npm run dev`, `npm run build`; `npm run validate`; `npm run fetch-data`) · Using the
app (controls, time, adding objects, routes, planner, measuring, events, saving/exporting; keyboard
shortcuts) · Scenario JSON format (§9 with a short example) · Accuracy & data sources (§11, link JPL SSD,
Horizons, SBDB, Standish tables) · Publishing to GitHub Pages (run the "Deploy to GitHub Pages" workflow
from the Actions tab; Pages must then be set to "GitHub Actions" source if the workflow's `enablement`
step cannot do it) · Project structure · License (MIT, author Sam / thatotherguy012).

## 13. GitHub

- Repository: `https://github.com/thatotherguy012/solarsystemmodel.git` (exists, empty, default branch `main`).
- `git init -b main` in the project root; set repo-local identity
  `git config user.name "thatotherguy012"` and `git config user.email "sksl1912@gmail.com"`.
- Commit in a few logical commits (astro core + data; scene; UI; docs/workflow). Commit messages end
  with the line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- `git remote add origin https://github.com/thatotherguy012/solarsystemmodel.git` and
  `git push -u origin main`. Git Credential Manager is the configured helper and no GitHub credential is
  stored, so the push may open an interactive sign-in window; run the push with a 5-minute timeout. If
  `GH_TOKEN` or `GITHUB_TOKEN` exists in the environment, use it non-interactively instead
  (`git -c credential.helper= push https://x-access-token:$TOKEN@github.com/thatotherguy012/solarsystemmodel.git main`
  — never commit or print the token). If the push fails or times out, leave everything committed locally
  and report exactly that; do not retry more than twice.
- `.github/workflows/deploy.yml`: `on: workflow_dispatch`; Node 22; `npm ci`; `npm run build`;
  `actions/configure-pages@v5` with `enablement: true`; `actions/upload-pages-artifact@v3` (path `dist`);
  `actions/deploy-pages@v4`; permissions `pages: write`, `id-token: write`, `contents: read`.
  Do **not** enable Pages or trigger the workflow yourself.

## 14. Verification (do all of this before reporting)

1. `npm run validate` passes.
2. `npm run fetch-data` produced both JSON files with the expected counts (≈73 small bodies, 28 moons);
   spot-check that Ceres a ≈ 2.77 AU, Halley e ≈ 0.967, Io a ≈ 421 800 km, Titan a ≈ 1 221 900 km.
3. `npm run build` succeeds without warnings about missing imports; bundle < 2 MB.
4. Use the built-in browser (`preview_start` with the `dev` launch config) to open the app and:
   - no console errors on load; screenshot the default view;
   - select Earth from the sidebar: inspector shows distance from Sun ≈ 0.98–1.02 AU and speed ≈ 29–30 km/s;
     Moon visible and orbiting when zoomed in;
   - set the date to `2026-10-11 00:00` and confirm Earth's heliocentric position is approximately
     x 0.9532, y 0.2974 AU (Horizons reference) and Mars ≈ (−0.0072, 1.5700, 0.0331);
   - press play at 1 day/s and confirm motion; step ±1 yr; set year 2187 via the text field;
   - open the object editor, create a station in a 400 km orbit about Mars, save, and see it listed,
     rendered, and persisted after reload;
   - open the planner Earth→Mars at 0.3 g from the current date: duration should be roughly 3–7 days
     depending on geometry; "Create ship" prefills the editor;
   - the example ship "Ardent" shows a transit badge and a path line; the Distances tab lists light times;
   - Measure Earth→Jupiter shows a line and label; Export downloads JSON (check the toast and the
     download is offered); category toggles hide/show groups.
   Fix anything broken and re-test. Capture 2–3 screenshots for the report.
5. `git status` clean, pushed (or push failure explained).

## 15. Final report (to the coordinating agent)

Concise: what was built (by file group), data counts, validation/build/browser-test results with any
numbers checked, screenshots paths, git commits and push status, deviations from this spec and why,
known limitations. No questions — make reasonable decisions and record them.

---

## Version 2 (summary of changes after v1)

**A. Per-object visibility.** Every row of the object browser has an eye toggle (subtle, brighter on hover);
group headers have show-all / hide-all eyes. The individually hidden ids live in the store (`hiddenIds`) and the
scenario view (`view.hiddenIds`). A body is drawn iff its category chip is on *and* it is not hidden; hiding a
body hides its mesh, label and orbit line, hiding a planet (or Pluto) also hides its moons, and hiding a custom
object hides its marker, label, orbit ellipse and route path. An explicit hide wins over selection/focus (a
disabled category is still overridden for the selection, as in v1). Custom objects co-located with or parked at a
hidden body stay visible (they have their own toggles). Hidden rows are dimmed and remain searchable.

**B. Collapsible side panels.** Both the object browser and the inspector collapse to a 28 px strip with an
expand chevron (chevron in the panel header on the edge next to the view; keys `O` and `I`). The grid column
animates and the canvas follows through its ResizeObserver. State in the store (`sidebarCollapsed`,
`inspectorCollapsed`) and the scenario view; scenarios without these fields keep the current layout.

**C. Interactive timeline** (`src/ui/timeline.js`; replaced since, see "The picture fills the window"). A window `[start, start + span]` (span persisted as
`view.timelineSpan`, 1 day … 500 years). Drag the cursor (handle + 12 px hit zone) to scrub: `jd` is set on every
pointermove and playback pauses. A click without movement sets the time; a drag on the background pans; the wheel
zooms about the pointer (horizontal trackpad scroll pans). Presets 1 d / 1 wk / 1 mo / 1 yr / 10 yr / 100 yr
(zoom about the cursor) and "Fit events". Ticks are calendar-aligned hours, days (1/2/5/10), months (1/2/3/6) or
years (1…100), ~64 px apart, with major ticks at day/year boundaries; edge counters show events outside the
window. While playing, the window pages so the cursor stays in view unless the strip was dragged or zoomed in the
last 1.5 s; after a jump while paused it recentres.

**D. Scaled markers.** `minPx(body) = markerPx × clamp((R / R_earth)^0.3, 0.45, 3)` (Sun 3×, Jupiter 2.05×,
Saturn 1.94×, Earth 1×, Mars 0.83×, Mercury 0.75×, Ceres and smaller 0.45×). The Sun's glow diameter is
`max(24 px, 4.5 × marker radius)`. Custom-object markers are unchanged (fixed ~5–6 px).

**E. Trajectory physics** (`src/astro/nbody.js`, validated by `scripts/validate-nbody.mjs`).
- `src/sim/ephemeris.js`: `getPerturbers()` builds the 8 planet systems once (`gm` via `gmToAuDay`, `radiusAu`,
  `soiAu = soiRadius(a, gm)`, `state(jd)` from `planetState`; Earth + Moon as one perturber at the EMB with
  combined GM). `perturberIdFor(ref, lookupCustom)` maps a stop to the perturber excluded at that endpoint
  (planet → itself; moon → its planet; custom orbit / co-located object → its body's perturber; Lagrange point →
  the planet of the pair; small bodies, the Sun and fixed points → none).
- `src/sim/trajectory.js`: lazy job queue (one job per `requestIdleCallback` slot, most recent request first, cap
  96) and an LRU result cache (400) keyed by leg geometry (times, endpoint positions, endpoint set), so edits that
  do not move a leg (notes, colour, name) never recompute it. Jobs: ballistic targeting
  (`cachePerturbers` → `makeAccel({endpointIds})` → `targetTransfer` from the Lambert guess) and brachistochrone
  gravity audits. Results notify listeners once per frame; the app then clears memoized custom positions, rebuilds
  affected route paths and refreshes the inspector / editor / planner.
- `src/sim/custom.js`: ballistic legs keep the two-body Lambert arc until the N-body result arrives; then
  `pos(jd) = interpolateSamples(samples, jd).r` and the drawn path merges the integrator steps into a uniform
  256-point grid. Failed targeting falls back to the two-body arc (yellow note); a failed Lambert guess keeps the
  linear fallback. v∞ is measured against the stop's *frame body* (a station in orbit reports v∞ relative to its
  planet). Stops gain optional `parkAltKm` and `flyby` (zero dwell: `arriveJd === departJd`, only for
  intermediate stops).
- `src/sim/legPhysics.js`: parking-orbit burns via `parkingOrbitDeltaV` (defaults: 300 km for rocky planets and
  moons ≥ 100 km radius, 10% of R for gas giants, max(5 km, 0.5 R) for small bodies and small moons; a stop that
  is a custom object in orbit uses that orbit; no parking orbit at the Sun, Lagrange or fixed points → Δv = v∞),
  leg totals, three closest non-endpoint approaches (flagged inside 2 SOI), impacts, the N-body correction vs
  two-body; gravity-audit status (OK ≤ 1.1 × profile acceleration, marginal ≤ 1.5, otherwise "cannot hold a
  straight line"); flyby analysis with `flybyAnalysis` at the planet (moons map to their planet) and verdicts
  "Unpowered gravity assist feasible" / "Needs powered flyby: Δv ≈ X km/s" / "Turn too sharp: periapsis below the
  surface"; route totals (burns + powered-flyby Δv).
- UI: `src/ui/legInfo.js` renders the leg physics for the inspector and the route editor (flyby checkbox and
  per-stop parking altitude); flyby stops get a ring on the 3D path. The planner evaluates plans as temporary
  one-leg routes (identical numbers to a ship created from the plan), with editable parking altitudes, N-body scan
  rows filled progressively, and the gravity-audit line for brachistochrone modes.
- Accuracy notes (Help, README): ballistic legs are Sun + 8 planets N-body with patched-conic endpoints; flybys are
  patched conics (position-continuous, velocity kink); brachistochrone legs stay straight lines with gravity
  accounting; constant-thrust legs below ~0.01 g are outside the model's validity.

**F.** `npm run validate` runs both validation scripts (`validate:nbody` alone); README and screenshots updated;
`standalone/SolarSystem.html` regenerated.


---

## Version 3 (summary of changes after v2)

**A. Asteroid-belt cloud** (`scripts/fetch-belt.mjs`, `npm run fetch-belt`, `src/data/belt.json`, `src/scene/belt.js`).
- The SBDB Query API (`sb-kind=a`, `H|LT|13`, `full-prec=true`) returns ~15,200 asteroids brighter than H = 13 (about
  10 km and larger for albedo 0.1); about half are trans-Neptunian. The cloud keeps the 7,674 with a < 6 AU (Mars-crossers,
  main belt, Cybeles, Hildas, both Jupiter Trojan clouds). `belt.json` (~530 KB): `{ source, query, fetchedAt, count,
  epoch, fields, names, data: [[a, e, iDeg, omDeg, wDeg, maDeg, H, epoch?], ...] }`, 6 significant digits, the epoch only
  when it differs from the common one. It is loaded as a separate chunk (dynamic import).
- `THREE.Points` (1.5 px, opacity 0.7, colour by zone: inner < 2.5 AU, middle, outer > 2.82 AU, Hildas ~4 AU, Trojans
  5.2 AU, slightly brighter for larger H-bright objects). Positions are recomputed on the CPU (typed arrays; Kepler by
  Newton iteration, perifocal vectors precomputed) only when the simulation time changes, every other frame during fast
  playback (≥ 1 day/s); they are stored relative to the focus at compute time (float32 precision) and offset each frame.
- Toggles: **Belt** chip (default on, saved in the scenario view); View menu: **Kirkwood gaps** (dashed labelled rings at
  2.06, 2.50, 2.82, 2.95, 3.27 AU) and **Belt at average distance** (`beltMean`: each asteroid drawn at its semi-major
  axis in its true direction). The second option exists because the gaps are gaps in semi-major axis: eccentricity
  (typically 0.1–0.2) smears them out in a snapshot of true positions. Hovering a dot shows its name, a, H and zone.
- View menu "Asteroid belt, top-down (13 AU)". Help/README explain that the belt is empty space for navigation (total
  mass ~4% of the Moon's; kilometre-size bodies millions of km apart) and that density matters for settlement and mining.

**B. Command mode** (`src/sim/commands.js`, `src/ui/commandBar.js`, `src/ui/modals/setCourse.js`; `src/astro/maneuver.js`
was supplied, validated by `scripts/validate-maneuver.mjs`).
- Drives: custom objects of type ship / fleet / probe carry `drive: { kind: 'torch', accelG } | { kind: 'coast' } |
  { kind: 'none' }` (new objects: torch 0.3 g; v1/v2 objects infer it from their route: brachistochrone X g → torch X g,
  ballistic → coast, otherwise torch 0.3 g). The example's Ardent (torch 0.3 g), Hermes (coast), Perimeter Watch (torch
  0.5 g) and Far Horizon (torch 0.01 g) have drives.
- Per-leg profiles: a stop's `leg: { profile, mode, accelG }` defines the leg arriving at it (else the route's `profile` /
  `accelG`). Profiles: `thrust` (new), `ballistic`, `brachistochrone`, `linear`, `drift` (new). `mode` is `rendezvous` |
  `intercept` for thrust and ballistic legs.
- `thrust` legs: `planManeuver(mode, P0, V0, t0, targetFn, a, gravity)` from the departure stop's state (a body stop: the
  body's state; a waypoint: its stored state; a hold: the held motion's state; a custom object: its position and
  velocity) to the destination's `targetFn` (body: uncached ephemeris state; custom object: position + velocity; point:
  v = 0). `legData` solves the kinematic (gravity-free) problem immediately (~1–3 ms) and queues the gravity refinement in
  the trajectory job queue (`cachePerturbers(perturbers, t0, t0 + 1.5 T)`, `makeAccel({ endpointIds })` with the same
  endpoint mapping as ballistic legs), keyed by the leg definition (t0, departure state, target, mode, acceleration,
  endpoints; a custom target adds its position at the kinematic arrival so a change of its trajectory re-solves). The
  path is drawn from the kinematic solution and redrawn when the refined samples arrive; positions come from
  `stateAt(jd)`. The arrival time of a thrust leg is always solved; commands and the route editor store the refined arrival
  (computed synchronously, 10–80 ms, cached), so the stored stop data reproduces the same solution on reload.
- Stops: waypoint `{ ref: null, kind: 'waypoint', x, y, z, vx, vy, vz, arriveJd, departJd, aborted?, leg? }` (a recorded
  ship state; `aborted` keeps the stop a cut leg was flying to, so that leg is evaluated exactly as before up to the cut);
  hold `{ ref: null, kind: 'hold', motion, arriveJd: null, departJd }` (first stop only: the object's previous non-route
  motion — orbit, Lagrange point, … — until the first command). Zero-velocity waypoints hold position; others coast
  two-body during a dwell.
- Engines off: a route that ends at a waypoint with non-zero velocity, or with an intercept leg (the ship flies through
  the target), drifts afterwards: N-body (Sun + 8 planets, no endpoint exclusion, impacts tracked) for 4 years from the
  drift start in a background job, two-body beyond and while it computes. The drift is drawn as a dimmer dashed line
  three years ahead. A drift that is interrupted by a later command becomes a `drift` leg into a new waypoint.
- Mid-course logic (`courseBase`): at t_now, parked at a stop → depart from that stop now (body state; parking-orbit
  burns for coast ships); on a leg → keep stops 0..i, append a waypoint at the leg's state at t_now (arrive = depart =
  t_now, `aborted` = the old destination); drifting → close the last stop at its arrival and append a `drift`-leg waypoint
  snapshot; not on a route → a hold stop (co-located with a planet → that planet as the stop). Then append the destination:
  torch → `planManeuver`; coast → two-body Lambert over 8 durations from 0.3× to 2.5× the Hohmann-like time between the
  current and target radii, minimum burn (departure + arrival burn for rendezvous, departure burn for intercept; burns via
  `endBurn`, i.e. from / into parking orbits at bodies), refined by the existing N-body targeting after apply.
  `routePhase` treats a zero-dwell intermediate stop as already passed at its instant, so the inspector shows the new leg
  immediately.
- Command bar (bottom centre of the view, mirrored in the inspector for ships with a drive): **Go to** (G, rendezvous),
  **Intercept** (T), **Cut engines** (truncate at t_now, end at a waypoint with the current velocity), **Drive: 0.3 g ✎**
  (popover: torch acceleration / coast / none), **Set course…** (dialog: destination incl. a typed point, rendezvous or
  intercept, torch by acceleration or by arrival date via `solveRendezvousForTime`, or ballistic with a duration scan;
  live preview). Targeting mode (`store.command`): crosshair; hovering a body / ship / station draws the kinematic preview
  path (dashed yellow) and a tooltip (torch: arrival, trip time, peak speed, Δv, closing speed; coast: burn now, arrival,
  arrival burn or closing speed); empty space targets the ray's intersection with the heliocentric z = 0 plane (marker;
  ≤ 200 AU); click applies with an Undo toast (restores the affected objects); Esc cancels. Shift-click builds a
  multi-selection (`store.multiSelection`, yellow rings); commands apply to every selected ship with one Undo.
- Inspector status line for every selection ("Under thrust toward Mars · flip in 2.1 d · arrives 2187-05-14 (in 4.3 d) ·
  612 km/s now", "Under thrust toward Hermes (intercept) · … · closing at 1,155 km/s", "Engines off · drifting at
  31 km/s", "En route to Ceres (coasting) · …", "Parked at Earth", "In orbit around Mars", …).

**C. Deselect and pan.** Esc (after menus, popovers, targeting and measuring) and a click on empty space clear the
selection; the camera keeps following its focus ("Following: Jupiter · Follow Sun" pill above the view). OrbitControls
panning is on (right-drag, shift + left-drag, `screenSpacePanning`); `controls.target` is an offset from the focus-relative
origin, so a panned view keeps following the focused body through time. Double-click on the followed object or `C`
re-centres (animated); a focus change, View presets (inner / belt / outer / Kuiper / frame) reset the pan; drag inertia
is cleared at the start of every camera move.

**D. Friendlier UI.** Top bar: **＋ Add**, **Scenario ▾** (Import, Export, New, Example), **Tools ▾** (Travel planner,
Story events), **Simple / Full** (localStorage `ssm.ui.detail`, default Simple), Help. Chips: Orbits, Labels, Moons,
Asteroids, Comets, Custom, Belt; Grid and Kirkwood gaps moved to the View menu (checkbox items). First-run tip strip
(dismissal remembered in `ssm.ui.tipDismissed`). Simple inspector: status line, distances from the Sun and Earth (AU and
M km), signal delay to Earth (and to the other end of a measurement), speed, altitude above the parent, and for ships the
trip (destination, ETA, peak speed, delta-v (Δv), burns, closing speed); the technical tabs are behind "Details" (state
remembered). Full mode shows the tabs directly. Object form in Simple mode: name, type, colour, drive, starting location
(body picker or "Click on map", which closes the form, takes a click on a body or the ecliptic and reopens it), notes;
everything else under "Advanced". The route editor gains per-leg profile selects (torch rendezvous / intercept with an
optional acceleration, ballistic, ballistic intercept, brachistochrone, linear) and shows course-change waypoints and
holds as read-only rows. Labels: "signal delay" instead of light time, "excess speed (v∞)", "delta-v (Δv)". Every icon
button has a tooltip.

**E.** `npm run validate` runs the three validation scripts; README (belt, command mode, panning / deselect, Simple /
Full, scenario format additions) and two screenshots (`docs/screenshots/07-belt-kirkwood-trojans.jpg`,
`08-command-mode-preview.jpg`); `standalone/SolarSystem.html` regenerated. Scenario format stays version 1: `drive`, stop
`leg`, waypoint and hold stops and `view.toggles.belt / kirkwood / beltMean` are additive (an older build ignores them and
would fly such routes with the route-level profile).

**Merged feature branches (story tools, launch windows).** *Story tools* (`src/sim/milestones.js`, `report.js`,
`lightlag.js`; `src/ui/storyTools.js`, `timelineMilestones.js`, `milestonesSection.js`, `modals/report.js`;
`src/scene/lightlag.js`): route milestones derived from every route and drawn as hollow ticks under the story events
(toggle next to the timeline's Events… button; listed read-only in the Events dialog) — departures, flips (brachistochrone
midpoint, or the torch solution's `flipJd`), flybys, close approaches inside 2 SOI, impacts (including N-body drift
impacts), arrivals (intercepts with their closing speed), course changes at waypoints and "engines off" for engine cuts
and drifts; **Tools ▾ → Situation report…** (Markdown status, positions, distances, signal delays, upcoming milestones;
v3 legs are described as torch / intercept / drifting); the **Light-lag view** chip group (in the view toolbar, before
the "Following" pill) draws ghosts at each object's retarded position as seen from the selected observer, for any motion
including torch and drift legs (positions are evaluated through `positionOf`).

*Launch windows* (`src/sim/porkchop.js`, `src/ui/porkchop.js`, `src/ui/modals/launchWindows.js`,
`scripts/validate-porkchop.mjs`): a "Launch windows" tab in the travel planner (also **Tools ▾ → Launch windows…**) with
a two-body porkchop grid of total Δv (parking-orbit burns as for ballistic legs), the cheapest trip of each window (one
per synodic period), click / **Use** to evaluate a cell with the N-body ballistic planner, and a torch-ship trip-time
curve for comparison. `npm run validate` runs four scripts (astro, N-body, maneuver, porkchop).


---

## Scenic edition (summary of changes after v3)

The brief is `docs/SCENIC_EDITION_BRIEF.md`; decisions and measurements are in `docs/BUILD-LOG.md`.

**Stage 0: repairs and safety net.**

- **Tests.** `npm test` = `npm run validate` (six scripts) + `npm run test:numeric` (Node's test runner) +
  `npm run test:e2e` (Playwright in the installed Chrome, against the dev server and the single file opened from
  `file://`). `tests/fixtures/baseline-v0.3.0.json` holds the numbers of v0.3.0; `tests/numeric/baseline.test.mjs`
  fails on any difference that is not a listed repair. `window.__ssm` is exposed when the address has `?test=1`.
- **Rotation** (`scripts/fetch-rotation.mjs`, `src/data/rotation.json`, `src/astro/rotation.js`): IAU pole and
  prime-meridian models with their periodic terms from NAIF `pck00011.tpc`. `bodyFrame(id, jd)` returns the body's
  axes in the ecliptic J2000 frame (z = pole, x = prime meridian). Longitude is east-positive and latitude
  planetocentric inside the app. Models run on TDB = UTC + 69.184 s; Earth turns on UT (sidereal time).
  `equatorialPlane(id, jd)` uses the time-dependent pole. §3.3's fixed pole table is now only a fallback.
- **Moons** (replaces §3.2 and the moon line of §11): `src/data/moons.json` holds a fitted mean orbit per moon
  (`model`, evaluated by `src/astro/satellites.js`) instead of osculating elements at J2000; catalog entries have
  `ephem.kind: 'satellite'`. Locked moons take their mean longitude from their rotation model. The fit
  (`scripts/lib/moon-fit.mjs`) is run by `npm run fetch-data -- --moons`.
- **Small bodies** (replaces the use of §3.1's elements for positions and the small-body line of §11):
  `src/data/small-orbits.json` holds each body's ellipse from JPL Horizons at a list of dates from 1898 to 2302, and
  `src/astro/smallbodies.js` runs a cubic spline through each of its six numbers. Catalog entries have
  `ephem.kind: 'small'` with the record as `model`; `elements` (SBDB) only size things by the orbit. A body without a
  record falls back to `'kepler'`. Run `npm run fetch-small-orbits` after adding a body. The record's `sure` holds the
  years in which JPL's own uncertainty is under 0.5°; `src/ui/orbitNote.js` uses it in the inspector's words. In
  the belt cloud the dots of named bodies take their place from the ephemeris (`namedTwins`).
- **How far a position can be trusted** (replaces the figures of §11): `scripts/measure-accuracy.mjs` measures every
  world against Horizons and writes `src/data/accuracy.json`; errors are kept as time (days early or late, per ten
  years), `src/sim/accuracy.js` turns them into degrees and km for a date, and `positionNote` in
  `src/ui/orbitNote.js` into the inspector's "Position:" line. Run `npm run measure-accuracy` after changing any
  position code or data; `npm run validate:accuracy` fails when a figure shown is smaller than the real error.
- **Sizes**: `scripts/fetch-data.mjs` has a table of measured sizes with sources (`MEASURED_SIZES`); records carry
  `radiusSource` (`measured` | `sbdb` | `estimated`), `radiusNote` and, for Haumea, `semiAxesKm`. An estimated size
  is marked in the inspector. Haumea is drawn as an ellipsoid turning with its body frame.
- **Scenario documents** carry an optional `"ephemeris": 3`. A document without it was saved with the old moon
  orbits and the old small bodies, one with 2 with the old small bodies only: see `src/sim/migrate.js` (backup to
  `ssm.scenario.v1.before-scenic`, re-solving of trips that involve a corrected world, one message). What changed is
  found by comparing the document before and after; `src/ui/upgradeList.js` words it, for the message
  (`showMoonNotice`) and for the text file it saves. The message counts as seen when it is closed; the lists stay in
  `ssm.ui.lastUpgrade` for Scenario ▾, "What the last upgrade changed…". A document also carries an optional
  `"upgrade": 2`: the edition of these rules it has been through. Edition 1 (no field: every version before 2026-12-23)
  squeezed a stop to nothing when the ship arrived after it was to leave; such stops get their length back, once, from the
  texts those versions kept (`compareWithKept` in `src/sim/upgradeRoutes.js`). Code that opens an older story can hand the message the original
  text: `report.original = { text, label, fileName }`.

**Stage 1: beautiful from orbit.** Two looks, switched in the view bar and remembered per browser
(`store.look`): **Chart** is the v3 look, untouched; **Scenic** draws worlds at true size with real light.

- *Editions.* `src/edition.js` exports `EDITION` (`light` | `full`, fixed at build time) and `MAP_MANIFEST` (the
  full edition's list of packed maps, inlined; `null` in the light edition). `scripts/build-edition.mjs` builds
  either edition as one HTML file and fails if a size limit of §1 is exceeded. `npm run dev:full` serves packed
  maps from `full-edition/maps` at `/maps/`.
- *Layers per look.* The scenario's `toggles` belong to the Chart look. The Scenic look has its own overrides
  (`store.scenicToggles`, localStorage; orbit lines, grid, belt and Kirkwood gaps off by default).
  `effectiveToggles(state)` and `setToggle(key, value)` in `src/sim/store.js` are the only way to read or change a
  layer.
- *Who draws what.* `src/scene/bodies.js` always computes positions, labels, orbit lines and the screen items
  used for picking. In the Scenic look it stops enlarging bodies and hides its marker spheres; `src/scene/scenic/`
  draws instead:
  - `index.js` `createScenic()`: one ITEM per natural body (catalog record, surface record, radii, apparent radius
    in pixels, body frame, direction and distance to the Sun). A world whose radius is at least 1.4 px is an
    ellipsoid mesh (unit sphere in body axes, `geometry.js`, scaled to its radii and turned by `getBodyFrame`); a
    smaller one is a point of light whose brightness is its real apparent magnitude. Feature modules register as
    plugins `{ name, update(fc, ctx), setVisible?, busy? }`.
  - `lighting.js`: the shared conventions. Radiance 1.0 = a white matte surface facing the Sun at 1 AU; `uExposure`
    (auto: follows the sunlight where the camera looks; "true sunlight": fixed at the 1 AU value); `scenicTonemap`
    (filmic, soft shoulder). The renderer's own tone mapping stays off so the Chart look, markers, lines and labels
    never change. `pointLook(mag)` gives the size and intensity of a point of light, for worlds and stars alike.
  - `bodyMaterial.js`: the surface shader, lit in body axes (inputs in units of the equatorial radius), with the
    logarithmic-depth chunks every custom shader needs.
  - `maps.js`: the map manager. A map is a wrapper script `maps/<key>.js` calling
    `__ssmMap(key, dataUrl)`, added as a classic `<script>` tag on demand (the only way a double-clicked page can
    load an image for WebGL), decoded with `createImageBitmap`, smallest level first, at most three of the largest
    in graphics memory, quiet fallback to the light-edition look. Manifest format: see the file header.
    Body maps are equirectangular, longitude 0 at the centre, east to the right, north up; the sky map uses the same
    convention with longitude = right ascension and latitude = declination.
  - `quality.js`: Low / Medium / High, the automatic pick and the governor.
- *Render on demand.* `renderer.js` draws a frame only while time runs, the camera moves, the scenic module is
  busy, or `invalidate()` was called (store changes, interactions, async arrivals), plus one safety frame a second.
  New code that changes the picture outside the store must call `app.view.invalidate()`.
- *Development.* `dev/harness.js` + `dev/<module>.html` pages show one module at a time;
  `scripts/dev/screenshot.mjs` (add `--raw` for dev pages, `--gpu` for the real card) and `scripts/dev/perf.mjs`.
  `scripts/maps/make-test-maps.mjs` makes the synthetic maps the full-edition tests use.

- *The Stage 1 feature modules* (each a plugin of `scenic/index.js`, with numbers and sources in `src/data/`):
  `bodyMaterial.js` + `data/surfaces.js` (surfaces from maps or generated, eclipses via `glsl/eclipse.js`),
  `atmosphere.js` + `data/atmospheres.js` (one single-scattering model; `glsl/atmoMath.js` is its JavaScript mirror
  for tests), `rings.js` + `ringProfile.js` (Saturn's rings from a brightness and transparency profile),
  `sun.js` (disc with measured limb darkening, generated spots, glare), `exposure.js` (what an eye would settle
  on, with adaptation), `sky.js` + `stars.js` + `data/stars.json` (Bright Star Catalogue, Milky Way map).
  The map pipeline is `scripts/maps/` (`sources.mjs` with licences, `recipes.mjs`, `landmark-table.mjs` for the
  orientation checks, `pack.mjs`); `docs/MAP-CREDITS.md` is generated from it.

**Stage 2: be there ("View from here").**

- *State.* `store.beThere` is `null` or `{ spec, showStars, clearHaze, prev }`; `spec` is
  `{ kind: 'object', id }` or `{ kind: 'surface', body, lat, lon, altM? }`. `enterBeThere(spec)`,
  `exitBeThere({ keepTime })`, `setBeThereOptions()` are the only way in and out. It is never saved.
  `motion.colocated` has optional `lat`, `lon`, `altM`; the scenario format is still version 1.
- *The sums* (pure, tested in Node): `src/sim/observer.js` `observerState(spec, jd, ctx)` gives the observer's
  position (heliocentric, double precision), host world, horizon dip and local axes east / north / up; on a
  surface from the world's IAU frame, in orbit from the object's real orbit (a ship parked at a planet gets a
  parking orbit), in flight "up" is the felt acceleration. `src/sim/skyview.js` `skyFrom()` lists the sky,
  `nextEvent()` finds sunrise, sunset, noon and eclipses, `describeSky()` writes the paragraph.
- *The view.* `src/scene/beThere.js` holds the look direction (azimuth, altitude in the observer's axes) and field
  of view (2° to 100°). While the mode is on, `renderer.js` sets the scene's origin `F` to the observer's position
  and the camera to exactly (0, 0, 0): every body is drawn at (its position − F) at true distance and size, so
  directions are exact and the logarithmic depth buffer keeps the order (distances are NOT compressed: see the
  build log). `frame()` is now a scheduler and `draw(now, state, picture)` draws; `savePicture()` draws once more
  at another size with no interface. `pickOnGlobe(body)` intersects the click ray with the world's true ellipsoid.
  Plugins receive `fc.beThere = { obs, onSurface, clearHaze, showStars, fovDeg }`.
- *Standing on a world.* `scenic/index.js` does not draw the host world's globe or air shell; `scenic/ground.js`
  (with `groundMath.js`, `glsl/groundChunks.js`) draws full-screen passes round the eye, in metres in the
  observer's own axes: the sky from inside the air (the Stage 1 scattering model), an overcast for Venus and
  Titan, and the ground as a sphere of the world's radius under the eye, coloured from the map at that spot and
  marked illustrative. It tells the exposure code what the place calls for (`meter()`), dims the stars under a
  bright sky (`skyDim()`), and dims and reddens the Sun through `fc.sunExtinction`.
- *Interface.* `src/ui/beThere.js` (the writer's panel, keys), `src/ui/globePicker.js`, the "View from here" and
  "View from the surface…" buttons in `inspector.js`, the location fields and "Pick on globe" in `objectEditor.js`.
- *Development.* `dev/ground.html`, `scripts/dev/there-shots.mjs` (the Stage 2 pictures, taken through
  `savePicture`), `scripts/dev/check-shadow-transit.mjs`, `scripts/dev/fetch-skyview-fixture.mjs`.

## Scenic edition, after the hostile review (2026-12-22)

What changed in the design after seven independent reviewers attacked the first delivery (the findings and the
reasons are in `docs/BUILD-LOG.md`, "Hostile review").

- **Lines in the Scenic look.** One switch (the Orbits chip) governs every line there: orbit lines, the rings of
  stations and ships' routes (`customObjects.js`: `linesOn`). A selected or followed ship or station still shows its
  own. The Chart look is as before. The note that says the lines are hidden on purpose is `#lines-strip`
  (`topbar.js`, key `ssm.ui.scenicLinesNote`).
- **Orbit lines are stored relative to their own world** (`bodies.js`): points minus the body's place on the
  ellipse, and the line object placed at the body. Graphics cards work in single precision; points measured from
  the Sun put a far world's line hundreds of kilometres out. A moon's ring is worked out with the gravity that makes
  its present speed belong to an orbit of its fitted size (`ephemeris.js`, case `satellite`).
- **Camera.** `focusDistanceFor(..., look)`: Scenic frames the world itself (6 radii, 7.5 with rings); `arrivalDir`
  brings the camera to the sunlit side, or above a base's place. The camera is held outside the host world of a
  followed base, station or parked ship (`hostBodyOf`), outside the longest axis of a world that is not round, and
  the near limit of the view shrinks with the followed world so that small worlds can be approached.
- **Places.** A co-located object with a latitude and longitude is drawn at that place once its world shows a
  true-size disc of 14 pixels (`PLACE_MIN_PX`); it is hidden on the far side. The globe picker lights the picked
  world from the camera and drops its eclipse shadows (`fc.globePick` in `scenic/index.js`), shows a moon from its
  planet-facing side and reports what stands in the sky of the place under the pointer (`globeHit`).
- **Worlds of the user's objects stay in view** in Scenic whatever the layer chips say (`fc.hostIds`), and a mark
  that is behind a nearer world's disc is not drawn.
- **Map cache** (`scenic/maps.js`): a newly loaded map counts as used; a waiting big map may displace a ready or
  queued one that matters less (`LAYER_PRIORITY`: surface, clouds, night lights, water mask, sky); a refused map is
  `denied` for 600 frames; the queue is taken by priority, smaller sizes first; a failed size is skipped; a
  graphics reset empties the cache. Levels by disc radius: 4K from 150 pixels, 8K from 330.
- **Exposure.** `highlightCap`: a sunlit disc in the frame holds the exposure to 1.25 times its own; `adaptStep`
  ignores unusable numbers; on the ground under air, a dark daytime frame opens the exposure by up to 2
  (`SCENE_KEY`, `SCENE_OVER` in `ground.js`); by day on any ground the stars are hidden.
- **Saved work** (`migrate.js`, `scenario.js`, `moonNotice.js`): two copies, the first ever
  (`ssm.scenario.v1.before-scenic`, never overwritten) and the text replaced by the latest correction
  (`...before-scenic.latest`); if neither can be stored, nothing is written over the old text until the upgrade
  message, which offers it as a file, has been closed (`saveHeld`, `releaseSaving`). The migration reports moved
  arrivals, trips that keep their dates, moved course-change points, objects at the seven resized dwarf planets and
  events sitting on an old arrival time. While "View from here" is on, the saved date, selection and followed
  object are the ones "Leave" would restore.
- **Tests.** `npm run test:real` (`playwright.real.config.js`, `tests/real/`) runs against the delivered
  `full-edition/SolarSystem.html` with its real maps, in Edge, on the real graphics card, at 1536 x 730 and 125 %.
  Tests about what is on screen read what is drawn (`view.scene`, pixels), not the state of a control.

## The picture fills the window (2026-12-24)

Why: the owner's complaint that the interface takes the space of the picture (the 3D view had 48 % of his window).
He chose layout A, "floating sheets", from three mock-ups; the mock-ups and their notes are outside the repository.

**Layout** (`index.html`, `src/styles.css`). `#viewport` covers the window and never changes its size. Over it, each
positioned on its own: `#topbar` (one row in three groups: `#top-left`, `#top-view`, `.actions`), `#sidebar` (left sheet),
`#inspector` and `#be-there-panel` (right sheet), `#bottombar`. Every id of the old layout is kept; `#expand-left` is
now the "Objects" button. `src/ui/panels.js` opens and closes the sheets and writes the height of the bottom sheet into
the style variable `--clock`, above which the sheets, the command bar (`.command-bar`) and the short lines (`.toasts`) end.
With many lanes open the short lines move under the top row (`.tall-clock`), since their place would be the middle of the
picture, where the selected thing is.

- `app.panels.keepClear(el)` (`src/ui/panels.js`) keeps a bar in the free width between the open sheets: in the middle of the window
  where that is clear, else between the sheets, then tighter (without the ship's name and the key letters), then in two rows. The command bar and
  the banners use it; anything new that lies at the bottom of the picture should too.
- The object list and the inspector are open or closed by `sidebarCollapsed` and `inspectorCollapsed` as before. In a
  saved view the optional `"sheets": true` says that they were set in this layout; without it the list opens closed
  (`applyScenario`). The scenario format stays version 1.
- The inspector shows only while something is selected (`#app.has-sel`). Its commands for ships were a copy of the
  command bar and are gone from it.
- The story file's label is added after `#scenario-name` by `src/ui/storyFileUi.js`, as before; the styles show it after the
  ▾ (`order`) in a slot of fixed width.

**Timeline.**

- `src/sim/trips.js` (no DOM): `computeTrips` makes the bars from the routes and the milestones; `laneTree(objects, trips,
  grouping)` puts the lanes into a tree of groups; `laneRows(tree, isOpen)` flattens it to the lines to draw; `nextUp`,
  `moments`, `stepMoment`. `getTrips()` in `src/sim/milestones.js` keeps the trips that belong to the current milestones.
- `src/ui/timelineLayout.js` (no DOM): dates on the axis, gaps in words, where the names of events go.
- `src/ui/timeline.js`: everything drawn and clicked. Only the lanes in sight are in the page.
- **Which years it shows.** `nearClock()` is the opening view: what lies near the clock. A scenario always opens with it, and the
  "Near the clock" button returns to it. `view.timelineSpan` is still written, for older copies of the tool, and no longer read. The
  span buttons keep the clock a fifth of the way in (`BEHIND`), so that what is coming is in sight. "Whole scenario" has no limit
  of length.
- **Following the clock** (`followTime`). A change of the clock that is not a tick of running time is a jump, and a jump is shown
  at once. Only a drag still going on holds the window, and then the jump is shown when it ends. Moving the
  timeline by hand holds back the paging of running time only.
- **Clicks.** On the closed strip a click sets the clock, except on an event, a count or an arrow. In the opened lanes a click on a bar or a
  ship's name selects the ship. A count under the clock's handle is found by its place (`under`), so it opens too. In "View from here"
  a click on a ship says to leave the view first.
- **What is said, and where.** The words on hover are one line in the place of "Next: …" (`.tl-tip`), so they cannot cover the
  ship's commands. A finished measurement stands there too, until Esc or a click elsewhere. The speed, the step and "backwards" are a small line under the
  date (`.tb-state` in `timebar.js`), empty while time stands still at one day a second. `sign()` in `toast.js` gives one short line
  that replaces the one before it: speed, direction, the length of the whole scenario.
- **Groups.** `grouping` is a function that returns `[{ id, name, color, ids, groups: [ … ] }]` (a faction with its single ships and
  fleets), or null: one group without a name, which has no line of its own and cannot be folded, so the timeline is one
  plain lane for each ship. `byFaction` in `timeline.js` gives the factions, and null in a story without any (see "Factions and fleets" below). A folded
  group is one line with its trips joined, how many are under way, and its impacts; the other marks show on lanes only.
  What no group names goes into an unnamed group at the end.
- "Marks" keeps the setting of the old "Auto milestones" button (`ssm.ui.autoMilestones`).
- An event made with "＋ Event" belongs to the scenario only once something was typed in it: `dropNewEvent` in `store.js` takes it back
  without a trace in the undo history.
- One wording sends a person to the scenario's menu: "the scenario's name at the top". (`storyFileUi.js` still says "Scenario ▾".)

## Factions and fleets (2026-12-24)

Why: a war of 150 ships has to be as readable as a scenario of eight. The owner's word is "faction"; it is the only one
used on screen. A story without factions looks and is saved exactly as before.

**Data** (`src/sim/fleets.js`, `src/sim/factions.js`; the fields are in the README under "Scenario JSON format").

- **A ship in a fleet is a ship parked at it**: a stay `{ ref: fleet, joined: true }` in its route, or `colocated` with `joined: true` from
  the beginning. So positions, deleting, circles, setting aside, light lag and older versions of the tool work without
  knowing about fleets. An attached fleet is the same with a fleet. `left: true` marks the place where it left; `leg.along: true` says
  that the leg finishes the trip its fleet was on: it is worked out as the fleet's own leg (`alongLeg` in `custom.js`), so it is that
  trip to the metre.
- `buildGroups(objects, factions).at(jd)` says who is in what on a date. It holds from one change to the next (`epoch`), so the
  page compares one number a frame while time runs. A ship in a fleet has the fleet's faction; an object's own `color` is never overwritten.
- **A stop at a fleet that stands at a world is a stop at that world** (`berthOf` in `custom.js`), so that a trip from there, or to there, is worked out exactly, as
  if it left the world itself. It holds for stays (`joined`) and for stops with `atWorld: true`, which the commands and the form write for a trip to a
  fleet. A stop without either (every story saved before fleets held ships, and a stop at any other object) is worked out as it always was: the table of trips holds that.
- **A ship is in its fleet no longer than the fleet exists** (`memberAt`). A fleet that is given an end lets its ships go on that day, in the data
  (`endStays`, part of `followFleets`); before a fleet is formed a ship stands where the fleet's course begins, and is shown by itself (`stoodFor`).
- **Factions by date** are a list of stretches. `setFactionOf` from a date changes one stretch: from that date to the next change. `factionsOf(id)` gives what an
  object was really in, through its fleets too.
- **Put in and taken out at one moment** is as if it had never been: `leaveFleetNow` gives back the object as it was before, from the history (`lastChange`).
- **Deleting a fleet** compares, ship by ship, where it is at many dates before and after, and also the names of the jobs that work its trips out (`flown` in
  `dependants.js`): what is not one and the same job may differ once it has been worked out.
- `followFleets` brings later joiners and leavers up to date in the same step of the history when a fleet's past changes, one ship at a
  time, after everything it depends on. What it did is said in one line (`takeFleetNews`).
- `ctx.motionVersion` stays the same when only names, colours, notes or factions change, so no trip is worked out again for them.
- **Older versions.** They read the fields of a parked ship and keep them; they drop `factions`, `faction` and `place` when they save. Beside the
  scenario the browser keeps a small record (`ssm.scenario.v1.factions`), from which `loadStored` puts them back. `src/ui/groupNotices.js` keeps a copy
  of the story before its first save with factions, and says so.

**On screen.**

- `src/ui/factionPanel.js` (the tab Factions), `fleetUi.js` (the dialogs and the lines, wherever they are asked for), `filterMenu.js` with
  `src/sim/filter.js` (one filter, `store.filter`, never saved, no step of the history), `pilePop.js` (what is behind a piled name), `src/styles-factions.css`.
- **The view** (`src/scene/customObjects.js`). Ships in a fleet are not drawn: the leading fleet is the one mark for all that travels with it. A mark is
  built only when it is first in sight. Where the names go is `src/scene/labels.js`: none of his things is left without a name or a count ("+3"). Marks that would lie on top of each other at one place make a pile for each faction, with an id of
  its own (`pileId`); a destination or a measurement that is pointed at a pile means the world it stands at. With many trips only
  those under way are drawn, and the whole path of what is selected.
- **The timeline** folds by faction and fleet as things are on the clock's date (`byFaction`). A trip shared by attached fleets is in the lane of each
  (`shared` in `trips.js`) and counted once. The closed strip has one thin line for each faction when more than six ships move.
- **Speed with 150 ships** comes from: nothing worked out twice for a rename, marks built when seen, one mark for a fleet, and only the
  lanes in sight being in the page.
