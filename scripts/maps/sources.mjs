// The downloaded originals of the full edition's maps: where each comes from, who made it and on what terms.
// (Brief section 7. `npm run maps` fetches these into map-sources/originals/<id>/; docs/MAP-CREDITS.md is
// written from this table, so a source cannot be used without a credit entry.)
//
// Each record:
//   id        short name used by the recipes (recipes.mjs) and as the folder name under map-sources/originals/
//   url       direct address of the file
//   page      the publisher's page that describes it (what a person would open)
//   file      file name on disk
//   bytes     size when first retrieved (a different size is reported, not fatal: publishers re-issue files)
//   expect    { width, height } or { bytes } checked after download
//   title, creator, credit (the short line shown in the app), licence (key into LICENCES)
//   fallbackFor  when set, this record is only fetched if the named first-choice source fails
const USGS = 'https://planetarymaps.usgs.gov/mosaic/';
const SVS = 'https://assets.science.nasa.gov/content/dam/science/cds/svs/a000000/';
const PJ = (n) => `https://assets.science.nasa.gov/content/dam/science/psd/photojournal/pia/pia${String(n).slice(0, 2)}/pia${n}/PIA${n}.tif`;
const SSS = 'https://www.solarsystemscope.com/textures/download/';
const EO = 'https://assets.science.nasa.gov/content/dam/science/esd/eo/images/';

/** The day the terms below were read on the publishers' own sites. */
export const TERMS_CHECKED = '2026-12-22';

/** Terms of use. Plain-language summaries of what the publishers' pages said on TERMS_CHECKED; not legal advice. */
export const LICENCES = {
  usgs: {
    name: 'U.S. public domain (U.S. Geological Survey)',
    url: 'https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits',
    summary: 'The USGS states that data and information it authors or produces are in the U.S. public domain, and asks to be credited '
      + '(for example "Credit: U.S. Geological Survey"). Its logo is a trademark and is not part of that. The catalogue record of each mosaic used here lists its access '
      + 'constraints as "public domain" or none, and its use constraints as none or "please cite authors". The mosaics were made by or for the '
      + 'USGS Astrogeology Science Center from NASA mission images, which fall under NASA\'s own guidelines below; the mission teams are credited with them.',
  },
  nasa: {
    name: 'NASA media usage guidelines',
    url: 'https://www.nasa.gov/nasa-brand-center/images-and-media/',
    summary: 'NASA says its content is generally not copyrighted in the United States and may be used for educational and informational '
      + 'purposes, personal web pages included, without asking, provided NASA is credited as the source and nothing suggests that NASA endorses '
      + 'a product. The NASA insignia and logotype are protected and are not used here. Material on NASA pages that belongs to third parties keeps its own copyright.',
  },
  jpl: {
    name: 'JPL image use policy, with NASA\'s media usage guidelines',
    url: 'https://www.jpl.nasa.gov/jpl-image-use-policy/',
    summary: 'JPL says images on its public sites may be used for any purpose without prior permission unless noted otherwise, with the credit '
      + 'line given in the caption (otherwise "Courtesy NASA/JPL-Caltech"), and without implying endorsement by Caltech, JPL or NASA; logos need '
      + 'separate approval. The Photojournal entries used here now live on science.nasa.gov, where NASA\'s guidelines above apply as well.',
  },
  svs: {
    name: 'NASA media usage guidelines (NASA Scientific Visualization Studio)',
    url: 'https://www.nasa.gov/nasa-brand-center/images-and-media/',
    summary: 'The Scientific Visualization Studio\'s pages (now under science.nasa.gov/svs) state no licence of their own and carry NASA\'s standard '
      + 'usage guidelines: not copyrighted, free to use with credit to NASA and the studio, no implied endorsement. The Moon kit\'s page notes that '
      + 'its maps are tuned for looks, not science.',
  },
  pds: {
    name: 'NASA Planetary Data System archive (NASA media usage guidelines; citation requested)',
    url: 'https://pds.nasa.gov/datastandards/citing/',
    summary: 'Mission data archived by NASA\'s Planetary Data System are NASA products, published for anyone to use under NASA\'s guidelines above; '
      + 'the PDS asks that the data set be cited. Citation: Smith, D., G. Neumann, R. E. Arvidson, E. A. Guinness and S. Slavney, Mars Global '
      + 'Surveyor Laser Altimeter Mission Experiment Gridded Data Record, NASA Planetary Data System, MGS-M-MOLA-5-MEGDR-L3-V1.0, 2003.',
  },
  ccby4: {
    name: 'Creative Commons Attribution 4.0 International (CC BY 4.0), as stated on solarsystemscope.com/textures',
    url: 'https://creativecommons.org/licenses/by/4.0/',
    summary: 'Solar System Scope offers its textures under CC BY 4.0: free to use, adapt and share for any purpose, commercial included, provided '
      + 'the source is credited, the licence is named and changes are indicated. The publisher says the textures are based on NASA imagery, tuned by '
      + 'hand, with unmapped areas filled by invented terrain, and labels its Ceres, Haumea, Makemake and Eris textures as fictional (those are not used).',
  },
};

/** Sources that were looked at and deliberately left out, with the reason (shown in MAP-CREDITS.md). */
export const NOT_USED = [
  { what: 'Solar System Scope textures of Ceres, Haumea, Makemake and Eris', why: 'the publisher labels them fictional. Ceres comes from the Dawn mosaic instead; the others have never been mapped and are drawn with generated, illustrative surfaces.' },
  { what: 'Solar System Scope textures of Mercury, Venus surface, Earth (day and night), the Moon and Mars', why: 'the brief\'s fallbacks; not needed, because every first-choice source for those worlds was available. Their unmapped areas are filled with invented terrain.' },
  { what: 'Titan', why: 'no map is needed from orbit: the surface is hidden under orange haze.' },
  { what: 'USGS enhanced-colour Mercury mosaic', why: 'more strongly exaggerated than the three-filter mosaic that was used (and muted).' },
  { what: 'Mars Viking colour mosaic at 232 m per pixel (12.7 GB) and the 463 m MOLA elevation grid (2.1 GB)', why: 'the 925 m mosaic already has more detail than the 8K map can hold, and the 16-pixel-per-degree MOLA grid is enough for a 4K height map.' },
  { what: 'NASA CGI Moon Kit 2025 colour map (16-bit) and the 64-pixel-per-degree lunar elevation grid', why: 'the kit\'s 8K colour map and 16-pixel-per-degree grid fill the 8K colour and 4K height levels; the larger files would add download size without adding detail at these levels.' },
  { what: 'USGS colour-shaded relief maps of Ceres and Vesta', why: 'their colours encode height, not what the surface looks like.' },
  { what: 'Deep Star Maps star map with all stars', why: 'the app draws the bright stars itself as sharp points; the Milky Way layer without the bright catalogue stars was used.' },
  { what: 'USGS Ceres mosaic at 59 pixels per degree', why: 'published only as an ISIS cube; the 400 m GeoTIFF (7383 pixels wide) fills the 2K and 4K levels, which is enough for a world this small.' },
];

/** @type {Array<Object>} */
export const SOURCES = [
  // ---- Mercury
  { id: 'mercury-usgs-md3', url: `${USGS}Mercury_MESSENGER_MDIS_Basemap_MD3Color_Mosaic_Global_665m.tif`, bytes: 796539539,
    expect: { width: 23040, height: 11520 },
    page: 'https://astrogeology.usgs.gov/search/map/mercury_messenger_mdis_basemap_md3_color_global_mosaic_665m',
    title: 'Mercury MESSENGER MDIS Basemap MD3 Color Global Mosaic 665m',
    creator: 'NASA / Johns Hopkins University Applied Physics Laboratory / Carnegie Institution of Washington; hosted by USGS Astrogeology Science Center',
    credit: 'NASA/JHUAPL/Carnegie Institution of Washington/USGS', licence: 'usgs' },
  // ---- Venus
  { id: 'venus-sss-atmosphere', url: `${SSS}4k_venus_atmosphere.jpg`, expect: { width: 4096, height: 2048 },
    page: 'https://www.solarsystemscope.com/textures/', title: 'Venus Atmosphere (4K texture)', creator: 'Solar System Scope (INOVE)',
    credit: 'Solar System Scope, CC BY 4.0', licence: 'ccby4' },
  { id: 'venus-usgs-magellan', url: `${USGS}Venus_Magellan_C3-MDIR_Colorized_Global_Mosaic_4641m.tif`, bytes: 100762261,
    expect: { width: 8192, height: 4096 },
    page: 'https://astrogeology.usgs.gov/search/map/venus_magellan_global_c3_mdir_synthetic_color_mosaic_4641m',
    title: 'Venus Magellan Global C3-MDIR Synthetic Color Mosaic 4641m', creator: 'NASA / JPL / USGS Astrogeology Science Center',
    credit: 'NASA/JPL/USGS (Magellan radar)', licence: 'usgs' },
  // ---- Earth
  { id: 'earth-bmng', url: `${EO}bmng/bmng-topography-bathymetry/august/world.topo.bathy.200408.3x21600x10800.jpg`,
    expect: { width: 21600, height: 10800 },
    page: 'https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography-bathymetry/',
    title: 'Blue Marble Next Generation with topography and bathymetry, August 2004 (21600 x 10800)',
    creator: 'Reto Stöckli, NASA Earth Observatory (NASA Goddard Space Flight Center)',
    credit: 'NASA Earth Observatory (Blue Marble Next Generation, R. Stöckli)', licence: 'nasa' },
  { id: 'earth-blackmarble', url: `${EO}imagerecords/144000/144898/BlackMarble_2016_3km.jpg`, bytes: 8106233,
    expect: { width: 13500, height: 6750 },
    page: 'https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/',
    title: 'Black Marble 2016: Earth at Night (3 km colour map, 13500 x 6750)',
    creator: 'NASA Earth Observatory images by Joshua Stevens, using Suomi NPP VIIRS data from Miguel Román, NASA Goddard Space Flight Center',
    credit: 'NASA Earth Observatory (Black Marble 2016, Suomi NPP VIIRS)', licence: 'nasa' },
  { id: 'earth-sss-clouds', url: `${SSS}8k_earth_clouds.jpg`, expect: { width: 8192, height: 4096 },
    page: 'https://www.solarsystemscope.com/textures/', title: 'Earth Clouds (8K texture)', creator: 'Solar System Scope (INOVE), from NASA Blue Marble cloud imagery',
    credit: 'Solar System Scope, CC BY 4.0', licence: 'ccby4' },
  { id: 'earth-sss-specular', url: `${SSS}8k_earth_specular_map.tif`, expect: { width: 8192, height: 4096 },
    page: 'https://www.solarsystemscope.com/textures/', title: 'Earth Specular Map (8K texture)', creator: 'Solar System Scope (INOVE)',
    credit: 'Solar System Scope, CC BY 4.0', licence: 'ccby4' },
  // ---- Moon
  { id: 'moon-svs-color', url: `${SVS}a004700/a004720/lroc_color_poles_8k.tif`, bytes: 50641970, expect: { width: 8192, height: 4096 },
    page: 'https://svs.gsfc.nasa.gov/4720 (now https://science.nasa.gov/svs/cgi-moon-kit)', title: 'CGI Moon Kit: colour map (lroc_color_poles_8k.tif)',
    creator: 'NASA\'s Scientific Visualization Studio (Ernie Wright), from Lunar Reconnaissance Orbiter Camera wide-angle mosaics (Arizona State University)',
    credit: 'NASA\'s Scientific Visualization Studio (LRO)', licence: 'svs' },
  { id: 'moon-svs-ldem16', url: `${SVS}a004700/a004720/ldem_16.tif`, bytes: 66378634, expect: { width: 5760, height: 2880 },
    page: 'https://svs.gsfc.nasa.gov/4720 (now https://science.nasa.gov/svs/cgi-moon-kit)', title: 'CGI Moon Kit: displacement map, 16 pixels per degree (ldem_16.tif)',
    creator: 'NASA\'s Scientific Visualization Studio (Ernie Wright), from the LRO laser altimeter (LOLA) elevation model',
    credit: 'NASA\'s Scientific Visualization Studio (LRO LOLA)', licence: 'svs' },
  // ---- Mars
  { id: 'mars-usgs-viking', url: `${USGS}Mars_Viking_ClrMosaic_global_925m.tif`, bytes: 797888177, expect: { width: 23059, height: 11530 },
    page: 'https://astrogeology.usgs.gov/search/map/mars_viking_global_color_mosaic_925m',
    title: 'Mars Viking Global Color Mosaic 925m', creator: 'NASA / JPL / USGS Astrogeology Science Center',
    credit: 'NASA/JPL/USGS (Viking Orbiter)', licence: 'usgs' },
  { id: 'mars-mola-megdr16', url: 'https://pds-geosciences.wustl.edu/mgs/mgs-m-mola-5-megdr-l3-v1/mgsl_300x/meg016/megt90n000eb.img', bytes: 33177600,
    expect: { bytes: 33177600 },
    page: 'https://pds-geosciences.wustl.edu/missions/mgs/megdr.html',
    title: 'Mars Global Surveyor MOLA Mission Experiment Gridded Data Record, topography, 16 pixels per degree (megt90n000eb.img)',
    creator: 'MOLA Science Team (D. E. Smith, M. T. Zuber, G. A. Neumann and others), NASA Planetary Data System Geosciences Node',
    credit: 'NASA/GSFC MOLA Science Team (Mars Global Surveyor)', licence: 'pds' },
  // ---- Jupiter and its moons
  { id: 'jupiter-sss', url: `${SSS}8k_jupiter.jpg`, expect: { width: 4096, height: 2048 },
    page: 'https://www.solarsystemscope.com/textures/', title: 'Jupiter (the "8K" download, which is 4096 x 2048)', creator: 'Solar System Scope (INOVE), from NASA Cassini and Hubble imagery',
    credit: 'Solar System Scope, CC BY 4.0', licence: 'ccby4' },
  { id: 'io-usgs', url: `${USGS}Io_Galileo_SSI_Global_Mosaic_ClrMerge_1km.tif`, bytes: 196637696, expect: { width: 11445, height: 5723 },
    page: 'https://astrogeology.usgs.gov/search/map/io_galileo_ssi_voyager_color_merged_global_mosaic_1km',
    title: 'Io Galileo SSI / Voyager Color Merged Global Mosaic 1km', creator: 'USGS Astrogeology Science Center, from NASA / JPL Galileo and Voyager images',
    credit: 'NASA/JPL/USGS (Galileo and Voyager)', licence: 'usgs' },
  { id: 'europa-usgs', url: `${USGS}Europa_Voyager_GalileoSSI_global_mosaic_500m.tif`, bytes: 192777263,
    page: 'https://astrogeology.usgs.gov/search/map/europa_voyager_galileo_ssi_global_mosaic_500m',
    title: 'Europa Voyager - Galileo SSI Global Mosaic 500m', creator: 'USGS Astrogeology Science Center, NASA / JPL',
    credit: 'NASA/JPL/USGS (Galileo and Voyager)', licence: 'usgs' },
  { id: 'ganymede-usgs', url: `${USGS}Ganymede_Voyager_GalileoSSI_Global_ClrMosaic_1435m.tif`, bytes: 199204541,
    page: 'https://astrogeology.usgs.gov/search/map/ganymede_voyager_galileo_ssi_color_global_mosaic_1_4km',
    title: 'Ganymede Voyager - Galileo SSI Color Global Mosaic 1.4km', creator: 'USGS Astrogeology Science Center, NASA / JPL',
    credit: 'NASA/JPL/USGS (Galileo and Voyager)', licence: 'usgs' },
  { id: 'callisto-usgs', url: `${USGS}Callisto_Voyager_GalileoSSI_global_mosaic_1km.tif`, bytes: 114640717,
    page: 'https://astrogeology.usgs.gov/search/map/callisto_galileo_voyager_global_mosaic_1km',
    title: 'Callisto Galileo/Voyager Global Mosaic 1km', creator: 'USGS Astrogeology Science Center, NASA / JPL',
    credit: 'NASA/JPL/USGS (Galileo and Voyager)', licence: 'usgs' },
  // ---- Saturn, its rings and moons
  { id: 'saturn-sss', url: `${SSS}8k_saturn.jpg`, expect: { width: 4096, height: 2048 },
    page: 'https://www.solarsystemscope.com/textures/', title: 'Saturn (the "8K" download, which is 4096 x 2048)', creator: 'Solar System Scope (INOVE), from NASA Cassini imagery',
    credit: 'Solar System Scope, CC BY 4.0', licence: 'ccby4' },
  { id: 'saturn-rings-sss', url: `${SSS}8k_saturn_ring_alpha.png`,
    page: 'https://www.solarsystemscope.com/textures/', title: 'Saturn Ring (8K texture with transparency)', creator: 'Solar System Scope (INOVE)',
    credit: 'Solar System Scope, CC BY 4.0', licence: 'ccby4' },
  ...[['mimas', 18437], ['enceladus', 18435], ['tethys', 18439], ['dione', 18434], ['rhea', 18438], ['iapetus', 18436]].map(([moon, pia]) => ({
    id: `${moon}-cassini`, url: PJ(pia),
    page: `https://science.nasa.gov/photojournal/color-maps-of-${moon}-2014/`,
    title: `Color Maps of ${moon[0].toUpperCase()}${moon.slice(1)} - 2014 (PIA${pia})`,
    creator: 'NASA / JPL-Caltech / Space Science Institute / Lunar and Planetary Institute (maps by Paul Schenk)',
    credit: 'NASA/JPL-Caltech/Space Science Institute/Lunar and Planetary Institute (Cassini)', licence: 'jpl' })),
  // ---- Uranus, Neptune, Triton
  { id: 'uranus-sss', url: `${SSS}2k_uranus.jpg`, expect: { width: 2048, height: 1024 },
    page: 'https://www.solarsystemscope.com/textures/', title: 'Uranus (2K texture)', creator: 'Solar System Scope (INOVE)',
    credit: 'Solar System Scope, CC BY 4.0', licence: 'ccby4' },
  { id: 'neptune-sss', url: `${SSS}2k_neptune.jpg`, expect: { width: 2048, height: 1024 },
    page: 'https://www.solarsystemscope.com/textures/', title: 'Neptune (2K texture)', creator: 'Solar System Scope (INOVE), from NASA Voyager 2 imagery',
    credit: 'Solar System Scope, CC BY 4.0', licence: 'ccby4' },
  { id: 'triton-usgs', url: `${USGS}Triton_Voyager2_ClrMosaic_GlobalFill_600m.tif`, bytes: 299994887,
    page: 'https://astrogeology.usgs.gov/search/map/triton_voyager_2_global_color_mosaic_600m',
    title: 'Triton Voyager 2 Global Color Mosaic 600m', creator: 'Paul Schenk (Lunar and Planetary Institute), NASA / JPL; hosted by USGS Astrogeology Science Center',
    credit: 'NASA/JPL/Lunar and Planetary Institute/USGS (Voyager 2)', licence: 'usgs' },
  // ---- Pluto and Charon
  { id: 'pluto-usgs', url: `${USGS}Pluto_NewHorizons_Global_Mosaic_300m_Jul2017_8bit.tif`, bytes: 309806463,
    page: 'https://astrogeology.usgs.gov/search/map/pluto_new_horizons_lorri_mvic_global_mosaic_300m',
    title: 'Pluto New Horizons LORRI - MVIC Global Mosaic 300m (July 2017)',
    creator: 'NASA / Johns Hopkins University Applied Physics Laboratory / Southwest Research Institute; hosted by USGS Astrogeology Science Center',
    credit: 'NASA/JHUAPL/SwRI/USGS (New Horizons)', licence: 'usgs' },
  { id: 'pluto-nasa-color', url: PJ(11707),
    page: 'https://science.nasa.gov/photojournal/pluto-color-map/', title: 'Pluto Color Map (PIA11707)',
    creator: 'NASA / Johns Hopkins University Applied Physics Laboratory / Southwest Research Institute',
    credit: 'NASA/JHUAPL/SwRI (New Horizons)', licence: 'jpl' },
  { id: 'charon-usgs', url: `${USGS}Charon_NewHorizons_Global_Mosaic_300m_Jul2017_8bit.tif`, bytes: 80613890,
    page: 'https://astrogeology.usgs.gov/search/map/charon_new_horizons_lorri_mvic_global_mosaic_300m',
    title: 'Charon New Horizons LORRI - MVIC Global Mosaic 300m (July 2017)',
    creator: 'NASA / Johns Hopkins University Applied Physics Laboratory / Southwest Research Institute; hosted by USGS Astrogeology Science Center',
    credit: 'NASA/JHUAPL/SwRI/USGS (New Horizons)', licence: 'usgs' },
  // ---- Ceres and Vesta
  { id: 'ceres-usgs', url: `${USGS}Ceres_Dawn_FC_DLR_global_20ppd_Oct2015.tif`, bytes: 27280830, expect: { width: 7383, height: 3691 },
    page: 'https://astrogeology.usgs.gov/search/map/ceres_dawn_fc_global_mosaic_400m',
    title: 'Ceres Dawn FC Global Mosaic 400m (DLR, October 2015)',
    creator: 'NASA / JPL-Caltech / UCLA / MPS / DLR / IDA; hosted by USGS Astrogeology Science Center',
    credit: 'NASA/JPL-Caltech/UCLA/MPS/DLR/IDA (Dawn)', licence: 'usgs' },
  { id: 'vesta-usgs', url: `${USGS}Vesta_Dawn_FC_HAMO_Mosaic_Global_74ppd.tif`, bytes: 356659263, expect: { width: 26704, height: 13352 },
    page: 'https://astrogeology.usgs.gov/search/map/vesta_dawn_fc_hamo_global_mosaic_60m',
    title: 'Vesta Dawn FC HAMO Global Mosaic 60m',
    creator: 'NASA / JPL-Caltech / UCLA / MPS / DLR / IDA; hosted by USGS Astrogeology Science Center',
    credit: 'NASA/JPL-Caltech/UCLA/MPS/DLR/IDA (Dawn)', licence: 'usgs' },
  // ---- Sun and sky
  { id: 'sun-sss', url: `${SSS}8k_sun.jpg`, expect: { width: 4096, height: 2048 },
    page: 'https://www.solarsystemscope.com/textures/', title: 'Sun (the "8K" download, which is 4096 x 2048)', creator: 'Solar System Scope (INOVE)',
    credit: 'Solar System Scope, CC BY 4.0', licence: 'ccby4' },
  { id: 'sky-svs-milkyway', url: `${SVS}a004800/a004851/milkyway_2020_8k.exr`, bytes: 137307727, expect: { exr: true },
    page: 'https://svs.gsfc.nasa.gov/4851 (now https://science.nasa.gov/svs/deep-star-maps-2020)', title: 'Deep Star Maps 2020: Milky Way background without stars, celestial coordinates (milkyway_2020_8k.exr)',
    creator: 'NASA/Goddard Space Flight Center Scientific Visualization Studio (Ernie Wright); Gaia DR2: ESA/Gaia/DPAC',
    credit: 'NASA/Goddard Space Flight Center Scientific Visualization Studio. Gaia DR2: ESA/Gaia/DPAC', licence: 'svs' },
];

/** File name on disk for a source. */
export const fileNameOf = (s) => s.file ?? decodeURIComponent(new URL(s.url).pathname.split('/').pop());
export const sourceById = (id) => SOURCES.find((s) => s.id === id) ?? null;
