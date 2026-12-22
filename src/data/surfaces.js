// How each world's surface is drawn in the scenic look (brief tasks 1.3 and 1.9): one record per body, falling back
// to its type, falling back to DEFAULT_SURFACE. The numbers describe the body, not a texture: both editions use them.
// This file is plain data and pure functions (no three.js, no DOM), so tests and the inspector can use it in Node.
//
// Fields (every record returned by surfaceOf() has all of them)
//   albedo       geometric albedo (how bright the full disc is; also sets the brightness of a generated surface)
//   terminator   softness of the day-night edge, as the sine of the Sun's depression at which the last light goes:
//                0.015 is knife-crisp (an airless world: only the Sun's own width softens it), 0.1 is Earth's
//                twilight, 0.25 is Titan's deep haze
//   lunar        0 = matte (Lambert) shading, darker toward the limb; 1 = lunar shading: at full phase the disc is
//                evenly bright to its edge, as dusty airless worlds are (Lommel-Seeliger). The shader lets it fade
//                toward matte at large phase angles, as measured for the Moon (McEwen 1991, lunar-Lambert function)
//   surge        opposition surge: how much brighter than its ordinary self the surface gets within a few degrees of
//                the anti-solar direction (0.5 = half as bright again). 0 for anything with an atmosphere
//   limbDarken   extra darkening toward the limb for gas giants and thick cloud decks, as a Minnaert exponent
//                k = 1 + limbDarken / 2 (0 = a plain matte ball, which already darkens toward its limb)
//   procedural   which generated surface to use when there is no map:
//                'rock' | 'ice' | 'lava' | 'gas' | 'haze' | 'ocean' | 'comet'
//   lumpy        0..0.3 how irregular the shape is (bodies too small to pull themselves round). Leave it out to get
//                the rule in defaultLumpy(); set it to pin a value
//   relief       exaggeration of height-map slopes (1 = true to scale)
//   tint         '#rrggbb': the real hue, where the catalog's colour is only a chart marker
//   tint2        [r, g, b]: the kind's second colour (rock: tint of the darker plains; ice: of the older ice)
//   colorKeep    0..1 how much of the catalog colour's saturation to keep when there is no tint
//   craters, mottle, lineae, rough, detail   knobs of the generated surface (see KIND_DEFAULTS)
//   caps         radius of the polar frost caps of a generated surface, degrees (0 = none)
//   bands        gas giants: [[latitude, half-width, darkness], ...] in planetographic degrees; darkness > 0 is a
//                belt, < 0 a brighter zone. polar: latitude (degrees) beyond which the polar region's own tint fades in
//   bandTint, polarTint   [r, g, b] colour of a belt / the polar region relative to the zones
//   airTau       [r, g, b] vertical optical depth of the air for direct sunlight: reddens and dims the light that
//                reaches the ground when the Sun is low. twilight: [r, g, b] colour of the sky light past the edge
//   dichotomy    { lonE, lat, bright, dark }: one hemisphere darker than the other (Iapetus)
//   mapGain      brightness multiplier for a real colour map. null = automatic: 1.25 (maps are stored roughly
//                normalised), or, when the map's manifest record gives its mean brightness, whatever makes the disc's
//                albedo true
//   source       where the numbers come from, or a one-line justification
//
// Anything drawn from `procedural` or `lumpy` is invented and must be marked "illustrative" in the inspector:
// surfaceProvenance() says exactly what is invented for a given body and why.
// FACT-CHECK.
// First check, 2026-12-22 (docs/BUILD-LOG.md, Gate 1). Checked against the sources named in each entry: all 45 albedos
// (four entries were corrected then: Makemake, and the attributions for Titan, Iapetus and the satellite table) and
// every citation.
// Second check, 2026-12-22: what the first had left as "typed from memory" was compared with published sources.
//   Belt latitudes (`bands`: used only where the bands are generated, not where a map is drawn).
//     Saturn      CORRECTED to McKim 2018 (J. Br. Astron. Assoc. 128(2), "Saturn, 2004-'05"), Table 3, whose
//                 Saturnicentric latitudes were turned into planetographic ones (flattening 0.098): South Equatorial
//                 Belt 19.3 to 36.4 degrees, South Temperate Belt 44.9 to 48.1, and beyond it two thin belts, 52.0
//                 to 54.2 and 57.9 to 59.7, drawn here as one. Belts now at 19.5 to 36.5, 44.5 to 48.5 and 52 to
//                 60 degrees; they were at 18 to 30, 38 to 46 and 52 to 60. The table is of the southern
//                 hemisphere, the one on view in 2004-05; the northern belts here are its mirror image, which is
//                 an assumption. The faint band on the equator and the darkness of every belt are by eye.
//     Jupiter     CONSISTENT with a secondary source, not read in Rogers 1995 itself (Wikipedia, "Atmosphere of
//                 Jupiter", citing Rogers 1995 and Ingersoll et al. 2004): equatorial zone to about 7 degrees, the
//                 two equatorial belts out to about 18, a jet at 23 north beside the North Temperate Belt, polar
//                 regions from 40 to 48. Left as it was.
//     Uranus, Neptune   NOT CHECKED: no table of their faint bands was found. Estimates.
//   Type-default albedos (seen as abstracts or search summaries, not as full papers; none was changed).
//     centaur 0.08   CONFIRMED: mean 0.08 +/- 0.04 (Bauer et al. 2013, Astrophys. J. 773, 22).
//     trojan 0.05    inside the spread of the WISE mean, 0.07 +/- 0.03 (Grav et al. 2011, Astrophys. J. 742, 40),
//                    but under the mean itself.
//     comet 0.04     comet 67P measures 0.065 +/- 0.002 at 649 nm (Fornasier et al. 2015, Astron. Astrophys. 583,
//                    A30), a little above the "0.02 to 0.06" quoted in that entry; Halley's value was not re-read.
//   STILL BY EYE, not sourced: every `terminator`, `lunar`, `surge` and `limbDarken` value and every tint (they
//   are set against photographs).
//
import { bodyRadiiKm } from '../astro/rotation.js';

export const DEFAULT_SURFACE = {
  albedo: 0.12, terminator: 0.015, lunar: 0.8, surge: 0.3, limbDarken: 0, procedural: 'rock', relief: 1,
  tint: null, colorKeep: 1, caps: 0, bands: null, polar: 60, bandTint: [0.75, 0.6, 0.48], polarTint: [0.7, 0.68, 0.66],
  airTau: [0, 0, 0], twilight: [1, 1, 1], dichotomy: null, mapGain: null, source: 'type default',
};

/**
 * Knobs of each generated surface (0 = off, 1 = the kind's usual look).
 *   craters  how heavily cratered        mottle  strength of the broad light and dark patches
 *   lineae   long thin cracks (ice)      rough   small-scale ruggedness in the shading (comets)
 *   detail   strength of the faint large-scale structure (haze, ocean) or of the turbulence along the bands (gas)
 */
export const KIND_DEFAULTS = {
  rock: { craters: 1, mottle: 0.6, lineae: 0, rough: 0.25, detail: 1 },
  ice: { craters: 0.5, mottle: 0.6, lineae: 0.4, rough: 0.1, detail: 1 },
  lava: { craters: 0, mottle: 1, lineae: 0, rough: 0, detail: 1 },
  gas: { craters: 0, mottle: 0, lineae: 0, rough: 0, detail: 1 },
  haze: { craters: 0, mottle: 0, lineae: 0, rough: 0, detail: 1 },
  ocean: { craters: 0, mottle: 0, lineae: 0, rough: 0, detail: 1 },
  comet: { craters: 0.5, mottle: 0.5, lineae: 0, rough: 1, detail: 1 },
};

/**
 * Defaults per catalog type. The small-body categories have marker colours chosen for the chart (comets are cyan),
 * so `colorKeep` drains most of that colour out of their generated surfaces.
 */
export const TYPE_SURFACES = {
  star: { albedo: 1, terminator: 1, lunar: 0, surge: 0, procedural: 'star' },
  planet: { albedo: 0.3, terminator: 0.05, lunar: 0.2, surge: 0 },
  moon: { albedo: 0.2, terminator: 0.015, lunar: 0.8 },
  dwarf: { albedo: 0.3, terminator: 0.015, lunar: 0.6, procedural: 'ice', colorKeep: 0.6, source: 'type default: icy dwarf planet' },
  asteroid: { albedo: 0.1, terminator: 0.015, lunar: 1, surge: 0.4, colorKeep: 0.35, source: 'type default: airless regolith; albedo from JPL SBDB where known' },
  trojan: { albedo: 0.05, terminator: 0.015, lunar: 1, surge: 0.4, colorKeep: 0.5, tint: '#8a7a68', source: 'type default: dark reddish D- and P-type surfaces (Emery et al. 2011)' },
  neo: { albedo: 0.15, terminator: 0.015, lunar: 1, surge: 0.4, colorKeep: 0.35, source: 'type default: airless regolith; albedo from JPL SBDB where known' },
  // centaurs are dark (albedo 0.04 to 0.15), not bright ice, so they use the rock surface
  centaur: { albedo: 0.08, terminator: 0.015, lunar: 0.9, surge: 0.4, colorKeep: 0.2, source: 'type default: dark, grey to red surfaces' },
  comet: { albedo: 0.04, terminator: 0.015, lunar: 1, surge: 0.4, procedural: 'comet', colorKeep: 0.08, tint: '#6b635c', source: 'type default: nuclei are as dark as charcoal (albedo 0.02 to 0.06: Giotto at Halley, Rosetta at 67P)' },
};

const FACT = 'NASA planetary fact sheet (geometric albedo)';
const SATS = 'JPL SSD planetary satellite physical parameters, geometric albedo column as archived 2021-01-02 (web.archive.org/web/20210102123409/https://ssd.jpl.nasa.gov/?sat_phys_par); the live page no longer lists albedo';

/**
 * Per-body records. Only what differs from the type default is listed.
 * Terminator widths: airless worlds get the crisp value; worlds with air get the sine of the Sun's depression at which
 * twilight ends as seen from orbit (Earth: civil twilight, 6 degrees). Lunar and surge values follow the measured
 * behaviour of each class: dark dusty regolith is fully lunar with a strong surge; bright ice scatters light many
 * times and is closer to matte (Buratti 1984; Verbiscer et al. 2007).
 */
export const SURFACES = {
  // ---- planets and the Moon
  mercury: { albedo: 0.142, terminator: 0.015, lunar: 1, surge: 0.45, procedural: 'rock', craters: 1.1, mottle: 0.35, tint: '#9a938b',
    source: `${FACT}; airless lunar-type regolith (MESSENGER MDIS photometry, Domingue et al. 2016)` },
  venus: { albedo: 0.689, terminator: 0.14, lunar: 0, surge: 0, limbDarken: 0.15, procedural: 'haze', tint: '#efe4c8', detail: 0.6,
    source: `${FACT}; unbroken cloud deck: soft terminator and cusps extended by scattering in the upper haze (Mariner 10, Akatsuki)` },
  earth: { albedo: 0.434, terminator: 0.1, lunar: 0, surge: 0, procedural: 'ocean', tint: '#2f66b8', caps: 17, mapGain: 1.1,
    // Rayleigh optical depth at 650 / 550 / 450 nm (0.05, 0.10, 0.22) plus a little ozone and aerosol
    airTau: [0.08, 0.13, 0.25], twilight: [0.45, 0.55, 0.8],
    source: `${FACT}; twilight to a solar depression of 6 degrees (civil twilight); Rayleigh optical depths from Bucholtz 1995` },
  moon: { albedo: 0.12, terminator: 0.015, lunar: 1, surge: 0.5, procedural: 'rock', craters: 1, mottle: 1, tint: '#a8a49c',
    source: `${FACT}; lunar-Lambert shading and opposition surge of more than 40 percent between phase angles of 4 and 0 degrees (Buratti et al. 1996, Clementine)` },
  mars: { albedo: 0.17, terminator: 0.045, lunar: 0.4, surge: 0.15, procedural: 'rock', craters: 0.45, mottle: 0.9, caps: 9, tint: '#bd6c46',
    // dust optical depth about 0.3 to 0.5 in clear seasons, a little stronger in the blue
    airTau: [0.2, 0.25, 0.32], twilight: [0.6, 0.5, 0.42],
    source: `${FACT}; thin dusty air (optical depth about 0.3 to 0.5, Mars Exploration Rovers) softens the terminator slightly` },
  jupiter: { albedo: 0.538, terminator: 0.07, lunar: 0, surge: 0, limbDarken: 0.4, procedural: 'gas', tint: '#e6d2b0', detail: 1,
    bands: [[12, 5, 0.9], [-14, 7, 0.8], [-14, 1.3, -0.3], [28, 2.6, 0.55], [-30, 3, 0.5], [38.5, 2, 0.35], [-39, 2.4, 0.35], [0, 1.2, 0.18], [20.5, 2.5, -0.15], [-24, 2.5, -0.15]],
    polar: 46, bandTint: [0.44, 0.24, 0.14], polarTint: [0.62, 0.55, 0.5],
    source: `${FACT}; belts and zones at their usual latitudes (Rogers, "The Giant Planet Jupiter", 1995); limb darkening set by eye against Hubble OPAL images (Minnaert k = 1.2; photometry gives 1.0 to 1.1, but the tone curve flattens it)` },
  saturn: { albedo: 0.499, terminator: 0.07, lunar: 0, surge: 0, limbDarken: 0.4, procedural: 'gas', tint: '#e8d6a6', detail: 0.5,
    // belts of McKim 2018, Table 3, in planetographic degrees: SEB 19.3 to 36.4, STB 44.9 to 48.1, SSTB with SSSTB
    // 52.0 to 59.7 (see FACT-CHECK in the header); the equatorial band and all the darknesses are by eye
    bands: [[0, 3, 0.12], [28, 8.5, 0.3], [-28, 8.5, 0.3], [46.5, 2, 0.2], [-46.5, 2, 0.2], [56, 4, 0.22], [-56, 4, 0.22]],
    polar: 64, bandTint: [0.7, 0.56, 0.38], polarTint: [0.72, 0.72, 0.7],
    source: `${FACT}; muted bands under a high haze, broad bright equatorial zone (Voyager, Cassini ISS); belt latitudes of the southern hemisphere from McKim 2018 (J. Br. Astron. Assoc. 128(2), "Saturn, 2004-'05", Table 3), mirrored to the north` },
  uranus: { albedo: 0.488, terminator: 0.09, lunar: 0, surge: 0, limbDarken: 0.7, procedural: 'gas', tint: '#c3e4e2', detail: 0.15,
    bands: [[-2, 9, 0.035], [38, 7, 0.025], [-38, 7, 0.025]], polar: 52, bandTint: [0.8, 0.9, 0.96], polarTint: [1.05, 1.05, 1.04],
    source: `${FACT}; nearly featureless pale cyan with strong limb darkening (Voyager 2); true colour from Irwin et al. 2024, MNRAS 527` },
  neptune: { albedo: 0.442, terminator: 0.09, lunar: 0, surge: 0, limbDarken: 0.7, procedural: 'gas', tint: '#a9cdea', detail: 0.25,
    bands: [[-48, 9, 0.07], [18, 9, 0.035], [-8, 6, 0.03]], polar: 66, bandTint: [0.72, 0.82, 0.95], polarTint: [0.94, 0.95, 0.97],
    source: `${FACT}; faint bands; pale blue, only a little bluer than Uranus (Irwin et al. 2024, MNRAS 527), not the deep blue of the Voyager press images` },

  // ---- dwarf planets and the two great asteroids
  pluto: { albedo: 0.52, terminator: 0.025, lunar: 0.5, surge: 0.25, procedural: 'ice', tint: '#cbb096', craters: 0.3, mottle: 1.2, lineae: 0.1,
    source: `${FACT}; thin haze softens the terminator a little (New Horizons LORRI)` },
  ceres: { terminator: 0.015, lunar: 1, surge: 0.4, procedural: 'rock', tint: '#8d8a86', craters: 1, mottle: 0.3,
    source: 'albedo from JPL SBDB (0.09); dark, grey, heavily cratered (Dawn Framing Camera)' },
  vesta: { terminator: 0.015, lunar: 0.9, surge: 0.35, procedural: 'rock', tint: '#b1aba0', craters: 1, mottle: 0.7,
    source: 'albedo from JPL SBDB (0.42); bright basaltic surface with dark patches (Dawn Framing Camera)' },
  eris: { albedo: 0.96, lunar: 0.3, surge: 0.2, procedural: 'ice', tint: '#ebe9e4', craters: 0.1, mottle: 0.4, lineae: 0.15,
    source: 'albedo 0.96 from the 2010 occultation (Sicardy et al. 2011, Nature 478); neutral, frost-covered. No image exists' },
  haumea: { albedo: 0.51, lunar: 0.4, surge: 0.25, procedural: 'ice', tint: '#e1dfda', craters: 0.2, mottle: 0.5, lineae: 0.2,
    source: 'albedo 0.51 from the 2017 occultation (Ortiz et al. 2017, Nature 550); water-ice surface. No image exists' },
  makemake: { albedo: 0.77, lunar: 0.3, surge: 0.2, procedural: 'ice', tint: '#dcc3ae', craters: 0.1, mottle: 0.6, lineae: 0.1,
    source: 'albedo 0.77 +/- 0.03 from the 2011 occultation (Ortiz et al. 2012, Nature 491, 566; Brown 2013 derives 0.81 from the same event); reddish methane frost. No image exists' },
  gonggong: { albedo: 0.14, lunar: 0.7, procedural: 'ice', tint: '#a06a56', craters: 0.5, mottle: 0.7, lineae: 0.1,
    source: 'albedo 0.14 (Kiss et al. 2019, Icarus 334); one of the reddest large bodies. No image exists' },
  quaoar: { albedo: 0.11, lunar: 0.7, procedural: 'ice', tint: '#a58068', craters: 0.5, mottle: 0.7, lineae: 0.1,
    source: 'albedo 0.11 from occultations (Braga-Ribas et al. 2013, ApJ 773); moderately red. No image exists' },
  sedna: { albedo: 0.32, lunar: 0.6, procedural: 'ice', tint: '#a9715a', craters: 0.3, mottle: 0.6, lineae: 0.1,
    source: 'albedo 0.32 (Pal et al. 2012, A&A 541); very red. No image exists' },
  orcus: { albedo: 0.23, lunar: 0.6, procedural: 'ice', tint: '#bdbbb6', craters: 0.5, mottle: 0.6, lineae: 0.15,
    source: 'albedo 0.23 (Fornasier et al. 2013, A&A 555); neutral grey, water ice. No image exists' },
  psyche: { tint: '#9b9690', mottle: 0.4, source: 'albedo from JPL SBDB; grey, metal-rich surface (shape and colour from radar and adaptive optics; no close image yet)' },
  pholus: { tint: '#8a4b39', source: 'albedo from JPL SBDB; among the reddest bodies known (Cruikshank et al. 1998)' },
  chiron: { tint: '#8f9198', source: 'albedo from JPL SBDB; neutral grey (Luu and Jewitt 1990)' },
  chariklo: { tint: '#8b8078', source: 'albedo from JPL SBDB; grey-red' },

  // ---- Mars's moons
  phobos: { albedo: 0.071, lunar: 1, surge: 0.5, procedural: 'rock', tint: '#8c8177', craters: 1.3, mottle: 0.2, source: SATS },
  deimos: { albedo: 0.068, lunar: 1, surge: 0.5, procedural: 'rock', tint: '#978d80', craters: 0.5, mottle: 0.2, source: `${SATS}; smoother than Phobos (Viking, MRO HiRISE)` },

  // ---- Jupiter's moons
  io: { albedo: 0.63, lunar: 0.5, surge: 0.2, procedural: 'lava', tint: '#dcc56e', source: `${SATS}; sulphur and sulphur-dioxide frost (Galileo SSI)` },
  europa: { albedo: 0.67, lunar: 0.4, surge: 0.3, procedural: 'ice', tint: '#e3dccb', tint2: [0.95, 0.82, 0.68], craters: 0.05, mottle: 1, lineae: 1, source: `${SATS}; smooth ice crossed by dark lineae (Galileo SSI)` },
  ganymede: { albedo: 0.43, lunar: 0.6, procedural: 'ice', tint: '#b3a898', craters: 0.7, mottle: 1.4, lineae: 0.35, source: `${SATS}; dark old terrain and brighter grooved terrain (Voyager, Galileo)` },
  callisto: { albedo: 0.17, lunar: 0.9, surge: 0.4, procedural: 'rock', tint: '#7e7569', craters: 1.5, mottle: 0.25, source: `${SATS}; dark and saturated with craters (Voyager, Galileo)` },
  amalthea: { albedo: 0.09, lunar: 1, procedural: 'rock', tint: '#a0654c', craters: 0.9, source: `${SATS}; reddened by sulphur from Io` },
  himalia: { albedo: 0.04, lunar: 1, procedural: 'rock', tint: '#85807a', source: `${SATS}; never resolved in an image` },

  // ---- Saturn's moons
  mimas: { albedo: 0.962, lunar: 0.3, surge: 0.2, procedural: 'ice', tint: '#d6d4cf', craters: 1.3, mottle: 0.2, lineae: 0, lumpy: 0, source: `${SATS}; bright, heavily cratered ice (Cassini ISS)` },
  enceladus: { albedo: 1.375, lunar: 0.2, surge: 0.2, procedural: 'ice', tint: '#f1f1ee', craters: 0.3, mottle: 0.25, lineae: 0.7, source: `${SATS}; fresh frost, the most reflective body known (Verbiscer et al. 2007)` },
  tethys: { albedo: 1.229, lunar: 0.3, surge: 0.2, procedural: 'ice', tint: '#dedcd6', craters: 1.1, mottle: 0.25, lineae: 0.1, source: SATS },
  dione: { albedo: 0.998, lunar: 0.3, surge: 0.2, procedural: 'ice', tint: '#d2cfc8', craters: 0.9, mottle: 0.5, lineae: 0.35, source: `${SATS}; bright ice cliffs on the trailing side (Cassini ISS)` },
  rhea: { albedo: 0.949, lunar: 0.3, surge: 0.2, procedural: 'ice', tint: '#cdcac3', craters: 1.2, mottle: 0.3, lineae: 0.1, source: SATS },
  titan: { albedo: 0.22, terminator: 0.25, lunar: 0, surge: 0, limbDarken: 0.3, procedural: 'haze', tint: '#d79a54', detail: 0.4,
    source: 'NASA Saturnian Satellite Fact Sheet (0.22; the archived JPL table gives 0.2); a haze hundreds of kilometres deep: no surface is visible and the terminator is very soft (Voyager, Cassini ISS)' },
  hyperion: { albedo: 0.3, lunar: 0.8, procedural: 'rock', tint: '#b8a58c', craters: 1.6, mottle: 0.3, source: `${SATS}; sponge-like, deeply pitted (Cassini ISS)` },
  iapetus: { albedo: 0.3, lunar: 0.6, procedural: 'ice', tint: '#cfc6b4', craters: 1.1, mottle: 0.3, lineae: 0,
    dichotomy: { lonE: 270, lat: 0, bright: 1.45, dark: 0.16 },
    source: 'NASA Saturnian Satellite Fact Sheet gives 0.05 / 0.5 for the dark and bright hemispheres; 0.3 is a working mean chosen so that the two factors above reproduce them (0.048 and 0.435), not a published value. Leading hemisphere (centred near 270 E) as dark as coal, trailing hemisphere bright ice (Cassini ISS)' },
  phoebe: { albedo: 0.081, lunar: 1, procedural: 'rock', tint: '#6f6a64', craters: 1.4, mottle: 0.3, source: SATS },

  // ---- Uranus's moons (Voyager 2 saw only their southern halves)
  miranda: { albedo: 0.32, lunar: 0.6, procedural: 'ice', tint: '#b9b6b0', craters: 0.7, mottle: 0.8, lineae: 0.8, lumpy: 0, source: SATS },
  ariel: { albedo: 0.39, lunar: 0.6, procedural: 'ice', tint: '#c6c3bd', craters: 0.6, mottle: 0.5, lineae: 0.7, source: SATS },
  umbriel: { albedo: 0.21, lunar: 0.8, procedural: 'ice', tint: '#8c8984', craters: 1.1, mottle: 0.2, lineae: 0.05, source: SATS },
  titania: { albedo: 0.27, lunar: 0.7, procedural: 'ice', tint: '#b9b0a5', craters: 0.9, mottle: 0.4, lineae: 0.4, source: SATS },
  oberon: { albedo: 0.23, lunar: 0.7, procedural: 'ice', tint: '#a59c91', craters: 1.1, mottle: 0.4, lineae: 0.15, source: SATS },

  // ---- Neptune's moons
  triton: { albedo: 0.719, terminator: 0.02, lunar: 0.4, surge: 0.2, procedural: 'ice', tint: '#d6c4bc', craters: 0.05, mottle: 1, lineae: 0.4, source: `${SATS}; pinkish nitrogen frost, almost no craters (Voyager 2)` },
  nereid: { albedo: 0.155, lunar: 0.9, procedural: 'rock', tint: '#9a958f', source: `${SATS}; never resolved in an image` },
  proteus: { albedo: 0.096, lunar: 1, procedural: 'rock', tint: '#85817c', craters: 1.2, source: SATS },

  // ---- Pluto's moons
  charon: { albedo: 0.372, lunar: 0.6, procedural: 'ice', tint: '#a8a19a', craters: 0.7, mottle: 0.5, lineae: 0.3, source: `${SATS}; grey water ice (New Horizons LORRI)` },
  nix: { albedo: 0.56, lunar: 0.5, procedural: 'ice', tint: '#c9c6c1', craters: 0.6, source: 'albedo 0.56 (Weaver et al. 2016, Science 351)' },
  hydra: { albedo: 0.83, lunar: 0.4, procedural: 'ice', tint: '#d2d0cc', craters: 0.6, source: 'albedo 0.83 (Weaver et al. 2016, Science 351)' },
};

/** Bodies with a radius below this (km) are not round: gravity cannot pull rock or ice into a ball. */
export const ROUND_ABOVE_KM = 220;

/** True when the body's three semi-axes are known from measurement (IAU table or the catalog). */
export function hasMeasuredShape(body) {
  const tri = body.semiAxesKm ?? bodyRadiiKm(body.id);
  return !!(tri && tri[0] > 0);
}

/**
 * How irregular a body's drawn shape is when its record does not say: nothing for planets and for anything big
 * enough to be round; up to 0.22 of the radius for the smallest bodies; about a third of that when the overall
 * ellipsoid is measured (the lumps then only break up a too-perfect egg). Comet nuclei are rougher still.
 * @param {Object} body catalog descriptor
 * @returns {number} 0..0.3
 */
export function defaultLumpy(body) {
  if (body.type === 'planet' || body.type === 'star' || !(body.radiusKm > 0) || body.radiusKm >= ROUND_ABOVE_KM) return 0;
  const base = 0.22 * Math.pow(1 - body.radiusKm / ROUND_ABOVE_KM, 0.7) * (body.type === 'comet' ? 1.3 : 1);
  return Math.round(1000 * base * (hasMeasuredShape(body) ? 0.35 : 1)) / 1000;
}

/**
 * The surface record of a catalog body (never null; every field present).
 * @param {Object} body catalog descriptor
 */
export function surfaceOf(body) {
  const type = TYPE_SURFACES[body.type] ?? {};
  const own = SURFACES[body.id] ?? {};
  const kind = own.procedural ?? type.procedural ?? DEFAULT_SURFACE.procedural;
  const s = {
    ...DEFAULT_SURFACE, ...(KIND_DEFAULTS[kind] ?? KIND_DEFAULTS.rock), ...type,
    ...(body.albedo > 0 ? { albedo: body.albedo } : {}), ...own,
  };
  if (own.lumpy === undefined && type.lumpy === undefined) s.lumpy = defaultLumpy(body);
  return s;
}

const KIND_WORDS = {
  rock: 'a cratered rocky surface', ice: 'an icy surface', lava: 'a sulphur-coloured volcanic surface',
  gas: 'cloud bands', haze: 'a featureless haze', ocean: 'a plain blue globe with soft cloud', comet: 'a dark, rough nucleus',
};

/**
 * What in the drawn surface of a body is invented rather than observed, for the inspector's "illustrative" mark
 * (brief ground rule 2: never pass invention off as data). Pure: usable in Node, no three.js, no DOM.
 *
 *   const maps = scenic.maps;                                   // the map manager
 *   surfaceProvenance(body, {
 *     hasColorMap: maps.has(body.id, 'color'),
 *     mapIllustrative: !!maps.info(body.id, 'color')?.illustrative,
 *     hasClouds: maps.has(body.id, 'clouds'),
 *   })  ->  { illustrative: true, reasons: ['Surface is generated, not photographed: ...', ...] }
 *
 * @param {Object} body catalog descriptor
 * @param {{hasColorMap?:boolean, mapIllustrative?:boolean, hasClouds?:boolean}} [opts] which maps this edition has for the body
 * @returns {{illustrative:boolean, reasons:string[]}} reasons are plain-English sentences, most important first
 */
export function surfaceProvenance(body, opts = {}) {
  const reasons = [];
  if (body.type === 'star') return { illustrative: false, reasons };
  const s = surfaceOf(body);
  if (!opts.hasColorMap) {
    if (s.procedural === 'gas' && s.bands) {
      reasons.push('Cloud bands are drawn at their usual latitudes, but the detail in them is generated, not photographed.');
    } else if (s.procedural === 'haze') {
      reasons.push('Surface is generated: the real world shows an almost featureless haze, and the faint structure drawn here is invented.');
    } else {
      reasons.push(`Surface is invented, not photographed: the app draws ${KIND_WORDS[s.procedural] ?? 'a plain surface'} with this world's true colour and brightness. The detail on it is made up.`);
    }
  } else if (opts.mapIllustrative) {
    reasons.push('The map of this world is partly or wholly an artist\'s impression (see the map credits).');
  }
  if (s.lumpy > 0) {
    reasons.push(hasMeasuredShape(body)
      ? 'Shape: the overall size and proportions are measured, but the lumps on it are generated.'
      : 'Shape is made up: this app holds only the size of this world, so the lumps on it are invented.');
  }
  if (opts.hasClouds) reasons.push('Clouds are one fixed pattern, not the weather on this date.');
  return { illustrative: reasons.length > 0, reasons };
}
