// Atmospheres of the scenic look (brief task 1.4): the settings of ONE scattering model, per world, each with a
// source. The shader (src/scene/scenic/atmosphere.js) and its JavaScript twin (src/scene/scenic/glsl/atmoMath.js)
// read nothing else; the planet's radius comes from the app.
//
// THE MODEL. Up to three ingredients share the air above a world:
//   rayleigh  gas molecules: scatter blue much more than red, evenly forward and back; thins out exponentially
//   haze      particles (aerosol, dust, cloud droplets, organic smog): scatter mostly forward, may absorb; exponential
//   layer     one extra slab at a fixed height: an absorber (Earth's ozone) or a thin detached haze (Titan)
//
// UNITS. Heights and scale heights in kilometres above the surface the app draws. Coefficients per METRE at height 0.
// Optical depths are vertical, from height 0 to space. Triples are [red, green, blue], standing for light of
// 680, 550 and 440 nanometres.
//
// Fields of a record
//   name            for messages
//   surfaceLevel    what the app's sphere stands for under this atmosphere (the ground, or a cloud deck)
//   topKm           height where the model stops (the shell that is drawn)
//   rayleigh        { scatterPerM | opticalDepth, scaleHeightKm, source }
//   haze            { opticalDepth (extinction), ssa (single-scattering albedo: fraction of the light met that is
//                     scattered, not absorbed), scaleHeightKm, g (asymmetry of the forward lobe, per colour),
//                     back: { g, weight } (optional small backward lobe), source }
//   layer           { centerKm, halfWidthKm (a triangle profile), absorbPerM | opticalDepth + ssa, phase:
//                     'haze' | 'rayleigh' (how a scattering layer spreads its light), source }
//   hidesSurface    true when the ground is never seen through the air in visible light (Titan): the shell then
//                   draws the whole ball and paints over whatever the surface shader drew
//   groundAlbedo    mean reflectance of the surface, for light bounced back up into the air
//   surfaceRange    [dark, bright] typical reflectances of what lies under the air; only used to blend the air over
//                   the picture of the surface without reading that picture back (see atmosphere.js, BLENDING)
//   multipleScattering   how the light scattered more than once is found: always 'approximate' (see atmoMath.js)
//   source          where the overall picture comes from
//   estimated       (optional) one short phrase, in plain English, naming what in the record is still an estimate
//                   and not a published measurement. The app shows it (src/ui/provenance.js writes "... except
//                   <phrase>, which is an estimate."), so it must read on from "except". Left out where everything
//                   that shapes the picture is sourced (Earth).
//
// "Faint means faint": Pluto's and Triton's hazes are a few thousandths of an optical depth. They show only as a thin
// line of light when the Sun is behind the world.
//
// FACT-CHECK.
// First check, 2026-12-22 (docs/BUILD-LOG.md, Gate 1), against the sources named in each record: every citation, the
// Earth gas, ozone and aerosol numbers, Mars pressure, scale height and Pathfinder dust, Titan pressure, temperature
// and scale heights, Pluto haze depth and scale height. (It also passed Titan's haze depth, which the second check
// found to be the preliminary figure of 2005 and not that of the paper cited: see CORRECTED.)
// Second check, 2026-12-22: every number the first check had left as "typed from memory" was compared with a
// published source. Where the paper itself could not be reached and a later paper that tabulates or summarises it
// was read instead, the record's `source` says "as tabulated by" or "as summarised by".
//   CONFIRMED   The Rayleigh cross-sections of N2 and CO2 at 532 nm, and the wavelength^-4.08 scaling for N2 (Sneep &
//               Ubachs 2005, Tables 1 and 2, measured values). Mars: dust albedo in red and in blue. Venus: about
//               37 mb and 230 K at 70 km (from a textbook table, not from the reference atmosphere itself); haze
//               albedo in green and in blue; an aerosol scale height near 4 km. Triton: haze to about 30 km, its
//               albedo 0.99 and asymmetry 0.6, and an optical depth of a few thousandths in red and green.
//   CORRECTED   CO2 scaling wavelength^-4.13, was 4.08 (Sneep & Ubachs 2005, Table 1). Mars: dust albedo in green
//               0.85, was 0.89 (Wolff et al. 2009 as summarised by Rowland & Fernandez-Rodriguez 2022). Venus: haze
//               albedo in red 0.9993, was 0.9995 (Hansen & Hovenier 1974 as tabulated by Bailey et al. 2018); the
//               4 km scale height is Lee et al. 2012's, not Ignatiev et al. 2009's. Titan: haze optical depths 5.6,
//               8.1, 12.2, were 3.0, 4.3, 6.1 (Tomasko et al. 2008, Table 3), and the haze's albedo and forward
//               lobe were fitted again so that the disc's brightness and the light on the ground stay as measured
//               (albedo 0.986, 0.938, 0.870, was 0.971, 0.880, 0.735; g 0.78, 0.81, 0.86, was 0.60, 0.63, 0.68).
//               Triton: haze scale height 11 km, was 10 (Rages & Pollack 1992 as reviewed by Gao & Ohno 2024).
//   STILL AN ESTIMATE (each record's `estimated` says the same in plain words)
//               Mars: the dust's asymmetry g by colour (measured only near 650 nm: 0.67 +/- 0.08). Venus: the 0.6
//               optical depth of the haze above the clouds, and its asymmetry. Titan: the haze's albedo and
//               asymmetry by colour, which are FITTED to Titan's measured brightness and not measured themselves;
//               the brightness of the detached layer. Pluto: how the haze's optical depth changes with colour, its
//               albedo and asymmetry as numbers, the backward lobe. Triton: the optical depth in blue; and two
//               published depths differ about eightfold (the thinner, from the limb pictures, is used). Every
//               `groundAlbedo` and `surfaceRange` is a round working value.

/** Wavelengths the three colour channels stand for, nanometres. */
export const CHANNEL_NM = [680, 550, 440];

/**
 * Rayleigh cross-sections at 532 nm, cm^2 per molecule: the measured values of Sneep & Ubachs 2005 (JQSRT 92, 293),
 * Table 2 (CO2 12.4 +/- 0.8, N2 5.10 +/- 0.24, in units of 1e-27; the values computed there from the gases'
 * refractive indices are 7 and 4 percent higher).
 */
const SIGMA_532 = { co2: 12.4e-27, n2: 5.1e-27 };
/**
 * How the cross-section falls with wavelength, as wavelength^-(4 + delta): their Table 1 gives delta = 0.1343 for
 * CO2 and 0.0817 for N2 (the measured value). Against one shared exponent of 4.08 this changes the CO2 optical
 * depths by about one percent.
 */
const RAYLEIGH_EXPONENT = { co2: 4.13, n2: 4.08 };
const rayleighSigma = (gas) => CHANNEL_NM.map((nm) => SIGMA_532[gas] * Math.pow(532 / nm, RAYLEIGH_EXPONENT[gas]));
/** Molecules above one square centimetre under a pressure (Pa), for a mean molecular mass (u) and gravity (m/s^2). */
const column = (pressurePa, massU, gravity) => pressurePa / (massU * 1.66054e-27 * gravity) / 1e4;
const gasOpticalDepth = (gas, pressurePa, massU, gravity) => rayleighSigma(gas).map((s) => s * column(pressurePa, massU, gravity));

export const ATMOSPHERES = {
  earth: {
    name: 'Earth',
    surfaceLevel: 'sea level',
    topKm: 100,
    rayleigh: {
      scatterPerM: [5.802e-6, 13.558e-6, 33.1e-6],
      scaleHeightKm: 8,
      source: 'Hillaire 2020, "A Scalable and Production Ready Sky and Atmosphere Rendering Technique" (Computer Graphics Forum 39, 13), whose table these four-digit values are; after Bruneton & Neyret 2008 (CGF 27, 1079). Within about 10 percent of the standard-atmosphere optical depths of Bucholtz 1995 (Applied Optics 34, 2765).',
    },
    haze: {
      // clean maritime air: most of the globe is ocean, and a continental value would grey the whole disc
      opticalDepth: [0.054, 0.06, 0.067],
      ssa: [0.98, 0.98, 0.98],
      scaleHeightKm: 1.2,
      g: [0.75, 0.75, 0.75],
      source: 'Aerosol optical depth about 0.06 at 550 nm over the open ocean: Smirnov et al. 2002 (J. Atmos. Sci. 59, 501). Albedo 0.98 and asymmetry 0.75 of oceanic aerosol: Dubovik et al. 2002 (J. Atmos. Sci. 59, 590). Scale height 1.2 km: Bruneton & Neyret 2008.',
    },
    layer: {
      centerKm: 25,
      halfWidthKm: 15,
      // Red is NOT the tabulated 680 nm value (0.650e-6). The Chappuis band peaks near 600 nm, where a display's red
      // sits, and absorbs red-orange at least as much as green; with the 680 nm value white clouds seen through
      // the ozone come out magenta. Red is therefore set equal to green.
      absorbPerM: [1.881e-6, 1.881e-6, 0.085e-6],
      source: 'Ozone, about 300 Dobson units, absorbing in the Chappuis band: the profile, and the green and blue coefficients, of Bruneton\'s 2017 implementation, tabulated in Hillaire 2020. Red is set equal to green (the tabulated 680 nm value is 0.650e-6) because the band peaks near 600 nm (Gorshelev et al. 2014, Atmos. Meas. Tech. 7, 609), inside a display\'s red. It is why the twilight sky stays blue and the high limb is a deep blue.',
    },
    groundAlbedo: [0.25, 0.27, 0.3],
    surfaceRange: [0.05, 0.75],
    multipleScattering: 'approximate',
    source: 'NASA Earth Fact Sheet (scale height 8.5 km near the surface); see each ingredient.',
  },

  mars: {
    name: 'Mars',
    surfaceLevel: 'the ground at the mean radius',
    topKm: 80,
    rayleigh: {
      // 636 Pa of carbon dioxide and a little nitrogen and argon (mean mass 43.5 u) under 3.71 m/s^2
      opticalDepth: gasOpticalDepth('co2', 636, 43.49, 3.71),
      scaleHeightKm: 11.0,
      source: 'Surface pressure 6.36 mb, scale height 11.0 km and mean molecular weight 43.49: NASA Mars Fact Sheet. CO2 Rayleigh cross-section: Sneep & Ubachs 2005 (JQSRT 92, 293). The gas is a few thousandths of an optical depth: Mars\'s sky is made by its dust.',
    },
    haze: {
      // suspended dust, particles about 1.5 micrometres in radius: almost grey in extinction, absorbing in the blue (so
      // the sky is butterscotch), and scattering blue light in a tighter forward lobe (so the glow round the setting
      // Sun is blue)
      opticalDepth: [0.5, 0.5, 0.5],
      ssa: [0.95, 0.85, 0.76],
      scaleHeightKm: 11.0,
      g: [0.64, 0.69, 0.79],
      source: 'Dust optical depth 0.5, a typical value away from dust storms: Mars Pathfinder measured about 0.5 (Smith & Lemmon 1999, JGR 104, 8975); the Mars Exploration Rovers recorded about 0.3 to 1 outside dust storms, and more than 4 inside them (Lemmon et al. 2015, Icarus 251, 96, at 880 nm). Albedo by colour: Wolff et al. 2009 (JGR 114, E00D04) as summarised by Rowland & Fernandez-Rodriguez 2022 (IAC-22-A3.3B, arXiv:2504.21148): nearly constant at 0.97 from 700 nm upward, and falling almost in a straight line below 700 nm to about 0.76 near 450 nm, which gives 0.95, 0.85 and 0.75 at 680, 550 and 440 nm (Wolff\'s own table was not reached; the blue is kept at their 0.76). The forward lobe by colour (g) is an ESTIMATE, a modelling choice and not a measurement: the one measured value found is 0.67 +/- 0.08 near 650 nm (Chen-Chen et al. 2019, Icarus 330, 16, from the Curiosity rover\'s engineering cameras), which the red 0.64 agrees with. One simple lobe per colour cannot follow real dust, whose forward peak is sharper in blue light, so the blue lobe is made tighter and the red one wider until the glow round a low Sun comes out blue beside a butterscotch sky, as in the rover pictures (Pathfinder 1997; Curiosity, PIA19400). Dust mixed evenly with the gas.',
    },
    groundAlbedo: [0.3, 0.19, 0.09],
    surfaceRange: [0.08, 0.35],
    multipleScattering: 'approximate',
    estimated: 'how strongly the dust scatters forward, by colour',
    source: 'NASA Mars Fact Sheet; Viking Orbiter and Mars Express limb pictures for the look (a thin tan edge).',
  },

  venus: {
    name: 'Venus',
    // the sphere the app draws is painted as the cloud deck; this record is only what floats above the cloud tops
    surfaceLevel: 'the cloud tops, about 70 km above the solid surface',
    topKm: 40,
    rayleigh: {
      // 37 mb of carbon dioxide above the cloud tops (mean mass 43.4 u) under 8.67 m/s^2 at that height
      opticalDepth: gasOpticalDepth('co2', 3700, 43.44, 8.67),
      scaleHeightKm: 5,
      source: 'Pressure about 37 mb and temperature about 230 K at 70 km: Venus International Reference Atmosphere (Seiff et al. 1985, Adv. Space Res. 5(11), 3). The reference atmosphere itself was not reached in the second fact-check; a textbook table (Blumenthal et al. 2012, "Understanding Our Universe", as quoted in Wikipedia, "Atmosphere of Venus") gives 0.0369 atm and 230 K at 70 km. CO2 cross-section and its wavelength^-4.13 scaling: Sneep & Ubachs 2005 (JQSRT 92, 293).',
    },
    haze: {
      // the thinning top of the cloud and the sub-micrometre haze above it: sulphuric-acid droplets, nearly white
      opticalDepth: [0.6, 0.6, 0.6],
      ssa: [0.9993, 0.999, 0.99],
      scaleHeightKm: 4,
      g: [0.72, 0.73, 0.74],
      source: 'Cloud-top height 74 +/- 1 km at low and middle latitudes, falling to 63 to 69 km near the poles: Ignatiev et al. 2009 (JGR 114, E00B43). Aerosol scale height 4 km: Lee et al. 2012 (Icarus 217, 599) found 3.8 +/- 1.6 km between the equator and 56 degrees south, and about 2 km nearer the pole (read in Y. J. Lee\'s summary of that paper for the ISAS symposium of 2013). Upper haze: Kawabata et al. 1980 (JGR 85, 8129) found about 0.06 of an optical depth at low latitudes and about 0.8 near the poles at 365 nm; the 0.6 used here is a model choice that also stands for the thinning top of the cloud, not their number. Sulphuric-acid droplets about 1 micrometre in radius: Hansen & Hovenier 1974 (J. Atmos. Sci. 31, 1137). Albedo by colour: the values Hansen & Hovenier 1974 derived so that the planet has its observed brightness, as tabulated by Bailey et al. 2018 (MNRAS 480, 1613), Table 3: 0.99941 at 990 nm, 0.99897 at 550 nm, 0.98427 at 365 nm. Green 0.999 is theirs; blue 0.99 lies on the straight line between 365 and 550 nm; red 0.9993 lies between their 550 and 990 nm values (a straight line gives 0.9991 at 680 nm: no difference that can be seen). The blue absorption stands for the unidentified absorber that makes Venus pale yellow. The forward lobe by colour (g) is an ESTIMATE: no source was found for it.',
    },
    groundAlbedo: [0.85, 0.82, 0.68],
    surfaceRange: [0.5, 0.95],
    multipleScattering: 'approximate',
    estimated: 'how much haze lies above the clouds and how strongly it scatters forward',
    source: 'NASA Venus Fact Sheet; Russell 1899 (Astrophys. J. 9, 284) for the horns of the crescent reaching past 180 degrees, which this haze reproduces.',
  },

  titan: {
    name: 'Titan',
    surfaceLevel: 'the solid surface (never seen in visible light)',
    topKm: 600,
    rayleigh: {
      // 1467 hPa of nitrogen with some methane (mean mass 27.4 u) under 1.352 m/s^2: ten times Earth's column of gas
      opticalDepth: gasOpticalDepth('n2', 146700, 27.4, 1.352),
      scaleHeightKm: 20,
      source: 'Surface pressure 1467 hPa at 93.7 K: Huygens HASI (Fulchignoni et al. 2005, Nature 438, 785). N2 cross-section: Sneep & Ubachs 2005. The gas lies under the haze and is all but hidden by it.',
    },
    haze: {
      // organic smog: thick, strongly forward scattering, and absorbing in the blue, so the ball is orange while
      // the thin top of the haze, where light is scattered only once, is bluish.
      // opticalDepth is MEASURED (Tomasko et al. 2008). ssa and g are FITTED to it, not measured: change the depths
      // and they must be fitted again (see `source` for the two targets and for how). The fit of 2026-12-22 gives a
      // disc of geometric albedo 0.281, 0.180, 0.080 and, with the Sun 60 degrees up, 10 percent of the sunlight on
      // the ground (tests/numeric/atmospheres.test.mjs and ground.test.mjs hold both).
      opticalDepth: [5.6, 8.1, 12.2],
      ssa: [0.986, 0.938, 0.870],
      scaleHeightKm: 55,
      g: [0.78, 0.81, 0.86],
      source: 'Haze optical depth: the Huygens DISR model of Tomasko et al. 2008 (Planet. Space Sci. 56, 669), Table 3, whose three height ranges add up to 5.6, 8.1 and 12.2 at 680, 550 and 440 nm (8.6 at 531 nm, 3.3 at 939 nm). The table was read as shown in M. Tomasko\'s presentation of the paper (Cassini CHARM telecon, 26 February 2008) and agrees with its use by Bailey et al. 2011 (Icarus 213, 218). Until the fact-check of 2026-12-22 this file used about half of that (3.0, 4.3, 6.1): those followed the preliminary figures of 2005 (about 4.5 at 531 nm). Scale height 65 km above 80 km, and forward-scattering aggregate particles: Tomasko et al. 2008. One scale height of 55 km stands here for their 65 km below 140 km and the 45 km found above it (Doose et al. 2016, Icarus 270, 355). FITTED, NOT MEASURED: the albedo per colour (0.986, 0.938, 0.870) and the forward lobe per colour (g = 0.78, 0.81, 0.86). The albedo is set, colour by colour, so that this model\'s disc has Titan\'s observed brightness and colour (geometric albedo about 0.28, 0.18, 0.08 at these wavelengths: Karkoschka 1998, Icarus 133, 134). The lobe is an earlier guess (0.60, 0.63, 0.68) with one number, 0.18, added to all three, chosen so that this model puts about a tenth of the sunlight on the ground with the Sun 60 degrees up, as Huygens found (10 to 11 percent of the sunlight at the top of the air: Tomasko et al. 2005, Nature 438, 765, as cited by Hoerst 2017, J. Geophys. Res. Planets 122, 432). Both are settings of an approximate model and not properties of the particles: the albedo also stands for the methane absorption left out here, and the lobe is tighter than a real one would be, because this model lets too little light through a thick haze (with the lobe left at 0.63 it would put under 3 percent on the ground, where an exact Monte Carlo calculation of the same haze puts about 7).',
    },
    layer: {
      centerKm: 510,
      halfWidthKm: 30,
      opticalDepth: [0.0003, 0.0007, 0.0017],
      ssa: [1, 1, 1],
      phase: 'rayleigh',
      source: 'Detached haze layer near 500 km: Cassini ISS (Porco et al. 2005, Nature 434, 159); it stood near 350 km for Voyager and sank from 500 to 380 km in 2007 to 2010 (West et al. 2011, GRL 38, L06204). Particles of about 40 nm, so bluish (Lavvas et al. 2009, Icarus 201, 626). Its brightness here is set to show as a thin line, not measured.',
    },
    hidesSurface: true,
    groundAlbedo: [0, 0, 0],
    surfaceRange: [0.1, 0.3],
    multipleScattering: 'approximate',
    // (both are fitted to Titan's measured brightness, see haze.source; the detached layer's brightness is by eye)
    estimated: 'how much light the haze absorbs and how strongly it scatters forward',
    source: 'Cassini pictures (PIA14924 and others) for the look: a fuzzy orange ball, a ring of light when backlit.',
  },

  pluto: {
    name: 'Pluto',
    surfaceLevel: 'the ground',
    topKm: 250,
    haze: {
      opticalDepth: [0.0085, 0.013, 0.0203],
      ssa: [0.97, 0.97, 0.97],
      scaleHeightKm: 50,
      g: [0.78, 0.78, 0.78],
      back: { g: -0.3, weight: 0.03 },
      source: 'New Horizons: haze to more than 200 km, scale height about 50 km, blue, strongly forward scattering, vertical optical depth about 0.013 in visible light, from about 0.16 along the line of sight at the limb (Gladstone et al. 2016, Science 351, aad8866). Cheng et al. 2017 (Icarus 290, 112) later found about 0.018 vertical and 0.24 along the line of sight, and about twenty fine layers. The blue slope (wavelength^-2) and the small backward lobe are choices, not measurements. The roughly twenty fine layers are not drawn.',
    },
    groundAlbedo: [0.6, 0.5, 0.4],
    surfaceRange: [0.1, 0.9],
    multipleScattering: 'approximate',
    estimated: 'how much thicker the haze is in blue light than in red, and how it spreads the light it scatters',
    source: 'New Horizons backlit picture PIA19964 for the look: nothing lit from the front, a thin blue ring from behind.',
  },

  triton: {
    name: 'Triton',
    surfaceLevel: 'the ground',
    topKm: 40,
    haze: {
      opticalDepth: [0.003, 0.004, 0.0052],
      ssa: [0.99, 0.99, 0.99],
      scaleHeightKm: 11,
      g: [0.6, 0.6, 0.6],
      source: 'Voyager 2, as reviewed by Gao & Ohno 2024 ("Clouds and Hazes in the Atmospheres of Triton and Pluto", arXiv:2411.12031, section 2.1), which is what was read: a thin haze to about 30 km nearly everywhere (Smith et al. 1989, Science 246, 1422; Pollack et al. 1990, Science 250, 440), and patchy clouds in the lowest kilometres. Scale height 11 +/- 0.6 km and a vertical scattering optical depth of about 0.002 to 0.004 across visible light: Rages & Pollack 1992 (Icarus 99, 289), from the limb pictures. The red and green depths used here (0.003, 0.004) are inside that range; the blue (0.0052) carries the same slope on and is above it: an ESTIMATE. Albedo about 0.99 and asymmetry about 0.6: Hillier et al. 1990 and 1991 (as reported in the same review), from the brightness of the whole disc; they also found a much larger optical depth, about 0.03 at 560 nm, some eight times the limb value used here, which is the thinner of the two. The clouds are not drawn.',
    },
    groundAlbedo: [0.75, 0.72, 0.7],
    surfaceRange: [0.4, 0.95],
    multipleScattering: 'approximate',
    estimated: 'how thick the haze is in blue light',
    source: 'Voyager 2 high-phase pictures of Triton\'s limb for the look.',
  },
};

/**
 * The atmosphere settings of a world, or null when it has none worth drawing (airless worlds; also the gas giants,
 * whose limb darkening is done by the surface shader).
 * @param {string} bodyId catalog id
 * @returns {Object|null}
 */
export function atmosphereOf(bodyId) {
  return Object.hasOwn(ATMOSPHERES, bodyId) ? ATMOSPHERES[bodyId] : null;
}

/** Ids of the worlds that have settings. */
export const atmosphereIds = () => Object.keys(ATMOSPHERES);

const ZERO = [0, 0, 0];
const times = (v, k) => v.map((x) => x * k);

/**
 * The same settings as coefficients per metre at height 0, the form the scattering code uses.
 * An exponential ingredient of scale height H that ends at the top T has vertical optical depth
 * coefficient * H * (1 - exp(-T / H)); a triangular layer has coefficient * halfWidth.
 * @param {Object} a a record of ATMOSPHERES
 * @returns {{rayleighScatter:number[], hazeScatter:number[], hazeAbsorb:number[], layerScatter:number[], layerAbsorb:number[]}}
 */
export function coefficientsPerM(a) {
  const expDepth = (hKm) => hKm * 1000 * (1 - Math.exp(-a.topKm / hKm));
  const out = { rayleighScatter: ZERO, hazeScatter: ZERO, hazeAbsorb: ZERO, layerScatter: ZERO, layerAbsorb: ZERO };
  if (a.rayleigh) out.rayleighScatter = a.rayleigh.scatterPerM ?? times(a.rayleigh.opticalDepth, 1 / expDepth(a.rayleigh.scaleHeightKm));
  if (a.haze) {
    const ext = times(a.haze.opticalDepth, 1 / expDepth(a.haze.scaleHeightKm));
    out.hazeScatter = ext.map((x, i) => x * a.haze.ssa[i]);
    out.hazeAbsorb = ext.map((x, i) => x * (1 - a.haze.ssa[i]));
  }
  if (a.layer) {
    if (a.layer.absorbPerM) out.layerAbsorb = a.layer.absorbPerM;
    if (a.layer.opticalDepth) {
      const ext = times(a.layer.opticalDepth, 1 / (a.layer.halfWidthKm * 1000));
      const ssa = a.layer.ssa ?? [1, 1, 1];
      out.layerScatter = ext.map((x, i) => x * ssa[i]);
      out.layerAbsorb = ext.map((x, i) => x * (1 - ssa[i]) + (a.layer.absorbPerM?.[i] ?? 0));
    }
  }
  return out;
}

/**
 * Vertical optical depths from height 0 to the top of the model, per colour, for each ingredient (flat-layer
 * values: the curvature of the planet does not matter for a vertical path).
 * @param {Object} a a record of ATMOSPHERES
 * @returns {{rayleigh:number[], haze:number[], hazeScatter:number[], layer:number[], total:number[]}}
 */
export function verticalOpticalDepths(a) {
  const c = coefficientsPerM(a);
  const expDepth = (hKm) => hKm * 1000 * (1 - Math.exp(-a.topKm / hKm));
  const rayleigh = a.rayleigh ? times(c.rayleighScatter, expDepth(a.rayleigh.scaleHeightKm)) : ZERO;
  const hazeScatter = a.haze ? times(c.hazeScatter, expDepth(a.haze.scaleHeightKm)) : ZERO;
  const haze = a.haze ? c.hazeScatter.map((x, i) => (x + c.hazeAbsorb[i]) * expDepth(a.haze.scaleHeightKm)) : ZERO;
  const layer = a.layer ? c.layerScatter.map((x, i) => (x + c.layerAbsorb[i]) * a.layer.halfWidthKm * 1000) : ZERO;
  return { rayleigh, haze, hazeScatter, layer, total: rayleigh.map((x, i) => x + haze[i] + layer[i]) };
}
