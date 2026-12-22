// The landmarks each processed map is tested against (brief section 7: "for every mapped body, test at least two
// landmarks"; the check itself is lib/landmarks.mjs, and `node scripts/maps/probe.mjs <body>.<layer>` prints the
// numbers and can save a picture of each landmark's surroundings).
//
// COORDINATES are planetocentric latitude and EAST longitude, taken from the IAU / USGS Gazetteer of Planetary
// Nomenclature (planetarynames.wr.usgs.gov). `gaz` is the Gazetteer's feature number: the entry can be opened at
// https://planetarynames.wr.usgs.gov/Feature/<gaz>. They were looked up on 2026-12-22 in the Gazetteer's per-body
// nomenclature tables, which list east-positive 0..360 longitudes. Earth and sky positions are ordinary
// geographic / J2000 coordinates.
//
// A LANDMARK is a measurement on the processed map with a known sign on the real world:
//   spot   { lon, lat, r, expect: 'brighter' | 'darker' | 'more' | 'less', metric?, outer?, gap?, min }
//          mean inside radius r (degrees) minus the mean in the ring gap*r .. outer*r around it
//   pair   { a: {lon, lat, r}, b: {lon, lat, r}, metric?, stat?, min }      mean(a) - mean(b)
//   rim    { kind: 'rim', lon, lat, r, min }     brightness step around a crater rim of angular radius r
//   metric: luma (0..255, the default), redness, blueness (shares of brightness); stat: 'sd' compares texture
// `min` is the smallest value that counts as "found": about half of what the correct map measures (noted beside
// each as "correct value; largest value any wrong orientation gives"), and above the wrong ones on at least one
// landmark per wrong orientation.
//
// ORIENTATIONS TESTED: mirrored east-west, turned 180 degrees in longitude, both at once, and upside down.
// A layer with `hypotheses` tests fewer, and its `explain` says why; a layer with nothing fixed to test has only
// `explain`.

export const LANDMARKS = {
  // ---------------------------------------------------------------------------------- nothing fixed to test
  'sun.color': { explain: 'An illustrative texture with no fixed features: there is no right or wrong orientation.' },
  'venus.color': { explain: 'Cloud tops only: the clouds circle Venus in about four days, so nothing has a fixed longitude. Used as published.' },
  'earth.clouds': { explain: 'One frozen cloud pattern, marked illustrative: clouds have no fixed place. Used as published (Greenwich at the centre, north up).' },
  'saturn.color': { explain: 'Saturn\'s bands look the same at every longitude and almost the same north and south, and nothing is fixed in longitude: no landmark exists. Used as published (north up).' },
  'uranus.color': { explain: 'A featureless haze: no landmark exists. Used as published.' },

  // ---------------------------------------------------------------------------------- Mercury, Venus
  'mercury.color': { landmarks: [
    { name: 'Caloris Planitia is brighter than the terrain around it', gaz: 979, lon: 161.98, lat: 31.65, r: 13, outer: 1.9, gap: 1.25, expect: 'brighter', min: 25 }, // 48.8; 3.2
    { name: 'Kuiper crater is a bright ray centre', gaz: 3140, lon: 328.68, lat: -11.34, r: 1.5, outer: 5, gap: 2.5, expect: 'brighter', min: 70 },                 // 122.6; 39.3
    { name: 'Debussy crater is a bright ray centre', gaz: 14647, lon: 12.54, lat: -33.95, r: 2, outer: 5, gap: 2.5, expect: 'brighter', min: 45 },                   // 85.9; 19.0
  ] },
  'venus.radar': { landmarks: [
    { name: 'Maxwell Montes is radar-bright', gaz: 3766, lon: 3.3, lat: 65.2, r: 3.5, outer: 3, gap: 1.8, expect: 'brighter', min: 40 },     // 55.5; 28.9
    { name: 'Thetis Regio is radar-bright', gaz: 5970, lon: 129.9, lat: -11.4, r: 6, outer: 2.5, gap: 1.6, expect: 'brighter', min: 20 },    // 31.6; 11.5
    { name: 'Tellus Tessera is radar-bright', gaz: 5909, lon: 76.8, lat: 42.6, r: 6, outer: 2.5, gap: 1.6, expect: 'brighter', min: 15 },    // 22.6; 9.4
    { name: 'Beta Regio is radar-bright', gaz: 721, lon: 282.8, lat: 25.3, r: 6, outer: 2.5, gap: 1.6, expect: 'brighter', min: 23 },        // 30.0; 17.6
  ] },

  // ---------------------------------------------------------------------------------- Earth
  'earth.color': { landmarks: [
    { name: 'Libyan Desert is brighter than the mid-Atlantic', a: { lon: 25, lat: 24, r: 4 }, b: { lon: 320, lat: 24, r: 4 }, min: 110 },                 // 156; 65
    { name: 'Greenland ice is brighter than the Taymyr tundra', a: { lon: 320, lat: 72, r: 3 }, b: { lon: 100, lat: 72, r: 3 }, min: 100 },               // 200; -10
    { name: 'Arabia is brighter than the Arabian Sea', a: { lon: 47, lat: 22, r: 4 }, b: { lon: 64, lat: 14, r: 4 }, min: 70 },                           // 144; 19
  ] },
  'earth.night': { landmarks: [
    { name: 'Nile delta and Cairo are lit', lon: 31.2, lat: 30.4, r: 1.2, outer: 4, gap: 2.5, expect: 'brighter', min: 55 },                              // 115; 8.7
    { name: 'Tokyo is lit', lon: 139.7, lat: 35.7, r: 0.8, outer: 5, gap: 3, expect: 'brighter', min: 50 },                                               // 106; 0.2
    { name: 'São Paulo is lit', lon: 313.4, lat: -23.5, r: 0.8, outer: 5, gap: 3, expect: 'brighter', min: 50 },                                          // 102; 1.9
    { name: 'the Ganges plain is lit, Tibet is dark', a: { lon: 80, lat: 27, r: 3 }, b: { lon: 88, lat: 34, r: 3 }, min: 28 },                            // 55; 4.8
  ] },
  'earth.spec': { landmarks: [
    { name: 'South Pacific is water, Australia is land', a: { lon: 226, lat: -25, r: 5 }, b: { lon: 134, lat: -25, r: 5 }, min: 150 },                    // 252; 54
    { name: 'mid-Atlantic is water, the Sahara is land', a: { lon: 320, lat: 22, r: 4 }, b: { lon: 10, lat: 22, r: 4 }, min: 170 },                       // 255; 83
    { name: 'Hudson Bay is water inside land', lon: 274.5, lat: 60, r: 3, outer: 3.5, gap: 2.5, expect: 'brighter', min: 100 },                           // 198; 36
    { name: 'the Arctic Ocean is water, Antarctica is land', a: { lon: 0, lat: 86, r: 3 }, b: { lon: 0, lat: -86, r: 3 }, min: 150 },                     // 255; (-255 upside down)
  ] },

  // ---------------------------------------------------------------------------------- Moon
  'moon.color': { landmarks: [
    { name: 'Tycho is a bright ray centre', gaz: 6163, lon: 348.78, lat: -43.3, r: 1.6, outer: 4, gap: 2, expect: 'brighter', min: 11 },                  // 21.5; -0.03
    { name: 'Mare Crisium is dark', gaz: 3671, lon: 59.1, lat: 16.18, r: 6, outer: 2.2, gap: 1.5, expect: 'darker', min: 30 },                            // 53.1; 13.8
    { name: 'Aristarchus is bright', gaz: 380, lon: 312.51, lat: 23.73, r: 0.8, outer: 4, gap: 2, expect: 'brighter', min: 45 },                          // 81.4; 22.5
  ] },
  'moon.height': { landmarks: [
    { name: 'Mare Crisium is a low basin', gaz: 3671, lon: 59.1, lat: 16.18, r: 6, outer: 2.2, gap: 1.5, expect: 'darker', min: 16 },                     // 30.2; 6.6
    { name: 'Mare Orientale is a low basin', gaz: 3685, lon: 265.33, lat: -19.87, r: 4, outer: 3, gap: 1.8, expect: 'darker', min: 22 },                  // 44.2; 8.0
    { name: 'Tsiolkovskiy is a deep crater', gaz: 6108, lon: 128.97, lat: -20.38, r: 2, outer: 3, gap: 1.6, expect: 'darker', min: 18 },                  // 37.0; 1.8
  ] },

  // ---------------------------------------------------------------------------------- Mars
  'mars.color': { landmarks: [
    { name: 'Syrtis Major is dark', gaz: 5795, lon: 70.0, lat: 9.88, r: 6, outer: 3, gap: 1.6, expect: 'darker', min: 16 },                               // 28.3; 10.1
    { name: 'Acidalia Planitia is dark', gaz: 38, lon: 339.26, lat: 49.76, r: 8, outer: 2.5, gap: 1.5, expect: 'darker', min: 9 },                        // 16.1; 3.1
    { name: 'Mare Cimmerium is dark', gaz: 3669, lon: 140, lat: -19.78, r: 5, outer: 3, gap: 1.5, expect: 'darker', min: 8 },                             // 14.3; -0.6
  ] },
  'mars.height': { landmarks: [
    { name: 'Olympus Mons stands high', gaz: 4453, lon: 226.2, lat: 18.65, r: 2, outer: 5, gap: 3, expect: 'brighter', min: 80 },                         // 155.6; 1.6
    { name: 'Hellas Planitia is a deep basin', gaz: 2432, lon: 70.5, lat: -42.43, r: 8, outer: 2.5, gap: 1.6, expect: 'darker', min: 18 },                // 34.9; 4.8
    { name: 'Elysium Mons stands high', gaz: 1783, lon: 147.21, lat: 25.02, r: 1.5, outer: 5, gap: 3, expect: 'brighter', min: 30 },                      // 59.1; 3.5
  ] },

  // ---------------------------------------------------------------------------------- Jupiter and its moons
  'jupiter.color': {
    hypotheses: ['correct', 'mirrored', 'upsideDown'],
    explain: 'Nothing on Jupiter is fixed in longitude, so "turned by 180 degrees" has no meaning. What can be checked: the Great Red Spot is in the SOUTH (near 20° S; the published map shows it at 310° E), and the turbulent wake lies WEST of it, as in every north-up picture that is not mirrored.',
    landmarks: [
      { name: 'Great Red Spot (20° S) is redder than the same place in the north', a: { lon: 310, lat: -20, r: 5 }, b: { lon: 310, lat: 20, r: 5 }, metric: 'redness', min: 0.045 }, // 0.091; -0.044
      { name: 'belt west of the Red Spot is more turbulent than east of it', a: { lon: 290, lat: -14, r: 6 }, b: { lon: 330, lat: -14, r: 6 }, stat: 'sd', min: 1.3 },           // 2.67; 0.37
    ] },
  'io.color': { landmarks: [
    { name: 'Loki Patera is a dark lava lake', gaz: 3459, lon: 51.21, lat: 13.01, r: 1.6, outer: 3.5, gap: 2, expect: 'darker', min: 10 },                // 17.4; 4.6
    { name: 'Pele is ringed by red deposits', gaz: 4638, lon: 104.72, lat: -18.71, r: 17, outer: 1.9, gap: 1.25, metric: 'redness', expect: 'more', min: 0.025 }, // 0.054; 0.007
    { name: 'Pele\'s centre is dark', gaz: 4638, lon: 104.72, lat: -18.71, r: 3, outer: 3, gap: 1.5, expect: 'darker', min: 25 },                         // 49.2; 8.5
  ] },
  'europa.color': { landmarks: [
    { name: 'Pwyll is a bright ray centre', gaz: 4878, lon: 88.6, lat: -25.2, r: 4, outer: 3.5, gap: 2, expect: 'brighter', min: 14 },                    // 25.4; 20.3 (it sits near 90° E, so the others decide "mirrored and turned")
    { name: 'Tyre is a dark ringed spot', gaz: 6170, lon: 213.4, lat: 33.6, r: 2, outer: 3, gap: 1.6, expect: 'darker', min: 9 },                         // 16.7; 1.1
    { name: 'Castalia Macula is a dark spot', gaz: 1048, lon: 134.3, lat: -1.6, r: 0.7, outer: 3, gap: 1.6, expect: 'darker', min: 20 },                  // 42.2; 6.0
    { name: 'Thera Macula is a dark spot', gaz: 5967, lon: 178.8, lat: -46.7, r: 1.2, outer: 3, gap: 1.6, expect: 'darker', min: 20 },                    // 37.3; 7.9
  ] },
  'ganymede.color': { landmarks: [
    { name: 'Tros is a bright ray crater', gaz: 6091, lon: 332.74, lat: 11.14, r: 2.5, outer: 3.5, gap: 2, expect: 'brighter', min: 20 },                 // 40.9; 3.0
    { name: 'Osiris is a bright ray crater', gaz: 4509, lon: 193.69, lat: -38.0, r: 3, outer: 3.5, gap: 2, expect: 'brighter', min: 10 },                 // 17.5; 5.6
    { name: 'Cisti is a bright ray crater', gaz: 1222, lon: 295.77, lat: -31.6, r: 2, outer: 3.5, gap: 2, expect: 'brighter', min: 30 },                  // 55.0; 15.0
    { name: 'Galileo Regio is darker than Uruk Sulcus', gaz: 2076, a: { lon: 200, lat: 3.4, r: 6 }, b: { lon: 225, lat: 40, r: 10 }, min: 6 },            // 12.7; -4.1
  ] },
  'callisto.color': { landmarks: [
    { name: 'Valhalla has a bright centre', gaz: 6284, lon: 304, lat: 14.7, r: 7, outer: 2.6, gap: 1.6, expect: 'brighter', min: 10 },                    // 19.9; -2.3
    { name: 'Asgard has a bright centre', gaz: 420, lon: 220.1, lat: 32.2, r: 4, outer: 3, gap: 1.8, expect: 'brighter', min: 13 },                       // 24.9; 6.2
    { name: 'Burr is a bright ray crater', gaz: 927, lon: 225.5, lat: 42.7, r: 1.5, outer: 4, gap: 2, expect: 'brighter', min: 40 },                      // 88.3; 2.8
    { name: 'Lofn is a bright crater', gaz: 3451, lon: 337.7, lat: -56.5, r: 4, outer: 3, gap: 1.8, expect: 'brighter', min: 25 },                        // 51.9; -6.8
  ] },

  // ---------------------------------------------------------------------------------- Saturn's moons
  // (Their colour maps are shaded photographs of grey, cratered ice: few albedo landmarks exist, so the checks use the
  //  fixed light-and-shadow signature of named craters at their Gazetteer positions, plus the hemisphere contrasts.)
  'mimas.color': { landmarks: [
    { name: 'Herschel\'s central peak is darker than the floor around it', gaz: 2478, lon: 248.24, lat: -1.38, r: 3, outer: 3, gap: 1.5, expect: 'darker', min: 12 }, // 23.6; 3.2 (17.1 upside down: it is on the equator)
    { name: 'Melyodas crater has a dark floor', gaz: 14445, lon: 282.81, lat: -74.93, r: 4.05, outer: 2.6, gap: 1.6, expect: 'darker', min: 22 },         // 44.5; 9.0
    { name: 'Arthur crater has a bright floor', gaz: 403, lon: 163.96, lat: -35.4, r: 6.48, outer: 2.6, gap: 1.6, expect: 'brighter', min: 6.5 },         // 12.9; 0.8
  ] },
  'enceladus.color': { landmarks: [
    { name: 'Dunyazad crater has a dark centre', gaz: 1669, lon: 157.96, lat: 41.51, r: 0.6, outer: 3, gap: 1.5, expect: 'darker', min: 35 },             // 71.8; 9.8
    { name: 'Shirin crater has a dark centre', gaz: 14240, lon: 187.18, lat: -2.27, r: 0.6, outer: 3, gap: 1.5, expect: 'darker', min: 38 },              // 75.8; -2.1
    { name: 'Al-Haddar crater has a bright floor', gaz: 14224, lon: 159.22, lat: 50.48, r: 1.2, outer: 2.6, gap: 1.6, expect: 'brighter', min: 23 },      // 46.6; 4.0
    { name: 'the south polar terrain is bluer than the north pole', a: { lon: 0, lat: -80, r: 14 }, b: { lon: 0, lat: 80, r: 14 }, metric: 'blueness', min: 0.004 }, // 0.0085; (-0.0085 upside down)
  ] },
  'tethys.color': { landmarks: [
    { name: 'Odysseus basin rim', gaz: 4406, kind: 'rim', lon: 231.11, lat: 32.82, r: 24.0, min: 3.5 },                                                   // 7.0; 1.6
    { name: 'Melanthius crater rim', gaz: 3811, kind: 'rim', lon: 167.39, lat: -58.5, r: 13.5, min: 5.5 },                                                // 9.8; 3.5
    { name: 'Halius crater has a dark floor', gaz: 14416, lon: 355.04, lat: 44.4, r: 1.11, outer: 2.6, gap: 1.6, expect: 'darker', min: 18 },             // 36.7; 9.6
    { name: 'the trailing side (90° E) is darker than the leading side', a: { lon: 270, lat: 35, r: 20 }, b: { lon: 90, lat: 0, r: 25 }, min: 27 },       // 54.1; (54.1 mirrored and turned, 43.9 upside down)
  ] },
  'dione.color': { landmarks: [
    { name: 'the trailing side (90° E) is darker than the leading side', a: { lon: 270, lat: 0, r: 25 }, b: { lon: 90, lat: 0, r: 25 }, min: 39 },        // 77.8; (77.8 where the flip keeps 90° E in place)
    { name: 'Creusa is a bright ray crater', gaz: 1331, lon: 283.68, lat: 49.19, r: 3, outer: 3.5, gap: 2, expect: 'brighter', min: 7 },                  // 13.5; 2.2
    { name: 'Cretheus crater has a dark centre', gaz: 14346, lon: 271.47, lat: -43.35, r: 0.6, outer: 3, gap: 1.5, expect: 'darker', min: 33 },           // 66.6; 3.0
    { name: 'Sagaris crater rim', gaz: 14367, kind: 'rim', lon: 255.8, lat: 4.93, r: 2.7, min: 18 },                                                      // 36.3; 1.2
  ] },
  'rhea.color': { landmarks: [
    { name: 'the trailing side (90° E) is darker than the leading side', a: { lon: 270, lat: 0, r: 25 }, b: { lon: 90, lat: 0, r: 25 }, min: 12 },        // 24.6
    { name: 'Huracan crater has a dark centre', gaz: 14669, lon: 171.5, lat: 53.2, r: 0.6, outer: 3, gap: 1.5, expect: 'darker', min: 26 },               // 51.7; 3.6
    { name: 'Dangun crater rim', gaz: 14663, kind: 'rim', lon: 152.0, lat: 7.2, r: 2.91, min: 16 },                                                       // 32.0; 6.5
    { name: 'Powehiwehi crater rim', gaz: 14686, kind: 'rim', lon: 79.6, lat: -8.2, r: 10.2, min: 7 },                                                    // 14.0; 1.6
  ] },
  'iapetus.color': { landmarks: [
    { name: 'Cassini Regio (leading side, 270° E) is far darker than the trailing side', a: { lon: 90, lat: 0, r: 25 }, b: { lon: 270, lat: 0, r: 25 }, min: 60 }, // 118.7
    { name: 'Garlon crater has a dark floor', gaz: 14468, lon: 119.5, lat: -3.2, r: 1.28, outer: 2.6, gap: 1.6, expect: 'darker', min: 30 },              // 59.1; 1.0
    { name: 'Engelier basin rim', gaz: 14463, kind: 'rim', lon: 95.3, lat: -40.5, r: 19.7, min: 5.5 },                                                    // 10.9; 0.7
  ] },

  // ---------------------------------------------------------------------------------- Neptune, Triton
  'neptune.color': {
    hypotheses: ['correct', 'upsideDown'], minLandmarks: 1,
    explain: 'Nothing on Neptune is fixed in longitude. What can be checked: the Great Dark Spot of 1989 is in the SOUTH (about 20° S).',
    landmarks: [
      { name: 'Great Dark Spot (Voyager 2, 1989) is in the south', lon: 20, lat: -16, r: 5, outer: 3, gap: 1.6, expect: 'darker', min: 12 },             // 23.5; 4.0
    ] },
  'triton.color': { landmarks: [
    { name: 'Viviane Macula is a dark spot', gaz: 6418, lon: 36.5, lat: -31.0, r: 0.8, outer: 2.6, gap: 1.6, expect: 'darker', min: 20 },                 // 39.0; 5.8
    { name: 'Doro Macula is a dark spot', gaz: 1583, lon: 31.7, lat: -27.5, r: 0.8, outer: 2.6, gap: 1.6, expect: 'darker', min: 13 },                    // 25.7; 0.4
    { name: 'Namazu Macula is a dark spot', gaz: 4125, lon: 14.0, lat: -25.5, r: 0.8, outer: 2.6, gap: 1.6, expect: 'darker', min: 9 },                   // 16.9; 3.1
  ] },

  // ---------------------------------------------------------------------------------- Pluto, Charon
  'pluto.color': { landmarks: [
    { name: 'Sputnik Planitia is brighter than Belton Regio', gaz: 15669, a: { lon: 178.69, lat: 19.51, r: 8 }, b: { lon: 91.42, lat: -9.21, r: 10 }, min: 45 },
    { name: 'Sputnik Planitia\'s western shore: ice to the east, dark highlands to the west', gaz: 15669, a: { lon: 172, lat: 10, r: 5 }, b: { lon: 150, lat: 5, r: 5 }, min: 55 }, // 108.5; 23.3 (93.5 upside down)
    { name: 'Oort crater rim', gaz: 15961, kind: 'rim', lon: 92.05, lat: 7.86, r: 2.97, min: 25 },                                                        // 49.0; 4.3
    { name: 'Elliot crater has a bright floor', gaz: 15681, lon: 138.86, lat: 12.04, r: 1.62, outer: 2.6, gap: 1.6, expect: 'brighter', min: 18 },        // 35.6; 2.4
  ] },
  'charon.color': { landmarks: [
    { name: 'Kubrick Mons is a dark mountain in a moat', gaz: 15736, lon: 30.8, lat: 3.6, r: 1.32, outer: 2.6, gap: 1.6, expect: 'darker', min: 30 },     // 62.8; 7.4
    { name: 'Butler Mons is bright', gaz: 15735, lon: 38.74, lat: -9.48, r: 3.0, outer: 2.6, gap: 1.6, expect: 'brighter', min: 12 },                     // 24.7; -2.6
    { name: 'Dorothy basin rim', gaz: 15738, kind: 'rim', lon: 40.58, lat: 58.53, r: 12.34, min: 3.7 },                                                   // 7.4; 0.4
  ] },

  // ---------------------------------------------------------------------------------- Ceres, Vesta
  'ceres.color': { landmarks: [
    { name: 'Cerealia Facula, the bright spot in Occator', gaz: 15530, lon: 239.6, lat: 19.7, r: 0.9, outer: 5, gap: 2.5, expect: 'brighter', min: 50 },  // 112.7; 12.3
    { name: 'Haulani is a bright crater', gaz: 15338, lon: 10.77, lat: 5.8, r: 1.8, outer: 4, gap: 2.2, expect: 'brighter', min: 22 },                    // 37.4; 11.6
  ] },
  'vesta.color': { landmarks: [
    { name: 'Fundania crater rim', gaz: 15209, kind: 'rim', lon: 285.02, lat: 57.62, r: 3.19, min: 30 },                                                  // 60.2; 2.7
    { name: 'Mamilia crater rim', gaz: 15057, kind: 'rim', lon: 82.09, lat: 48.39, r: 3.89, min: 25 },                                                    // 50.0; 4.0
    { name: 'Bellicia crater rim', gaz: 14875, kind: 'rim', lon: 197.76, lat: 37.73, r: 4.55, min: 18 },                                                  // 35.9; -0.7
    { name: 'Paculla crater rim', gaz: 15221, kind: 'rim', lon: 151.15, lat: -64.22, r: 2.44, min: 19 },                                                  // 38.2; 3.9
  ] },

  // ---------------------------------------------------------------------------------- Sky (longitude = right ascension, latitude = declination)
  'sky.milkyway': { landmarks: [
    { name: 'the galactic centre (RA 266.4°, Dec -29.0°) is far brighter than the north galactic pole (RA 192.9°, Dec +27.1°)', a: { lon: 266.4, lat: -29.0, r: 6 }, b: { lon: 192.9, lat: 27.1, r: 6 }, min: 70 }, // 140.8
    { name: 'the Large Magellanic Cloud (RA 80.9°, Dec -69.8°) is a bright patch', lon: 80.9, lat: -69.8, r: 3, outer: 4, gap: 2.5, expect: 'brighter', min: 30 },   // 62.6; 2.7
    { name: 'the Small Magellanic Cloud (RA 13.2°, Dec -72.8°) is a bright patch', lon: 13.2, lat: -72.8, r: 1.8, outer: 4, gap: 2.5, expect: 'brighter', min: 23 }, // 47.4; 8.1
  ] },
};
