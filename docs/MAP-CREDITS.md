# Map credits

*This file is written by `npm run maps` (scripts/maps/lib/credits.mjs) from the source table, the processing recipes and the orientation checks. Edit those, not this file.*

The full edition of the Solar System Model draws worlds with real maps. Every map was downloaded from the public sources below, turned into one common layout (equirectangular, longitude 0° at the centre, east to the right, north up) and reduced to 2K, 4K and 8K sizes. The downloaded originals and the packed maps are not part of the public code repository: only this record of where they came from is.

## Attribution

Maps and data courtesy of:

- **NASA/JHUAPL/Carnegie Institution of Washington/USGS** (Mercury)
- **Solar System Scope, CC BY 4.0** (Venus, Earth, Jupiter, Saturn, Uranus, Neptune, Sun)
- **NASA/JPL/USGS (Magellan radar)** (Venus)
- **NASA Earth Observatory (Blue Marble Next Generation, R. Stöckli)** (Earth)
- **NASA Earth Observatory (Black Marble 2016, Suomi NPP VIIRS)** (Earth)
- **NASA's Scientific Visualization Studio (LRO)** (Moon)
- **NASA's Scientific Visualization Studio (LRO LOLA)** (Moon)
- **NASA/JPL/USGS (Viking Orbiter)** (Mars)
- **NASA/GSFC MOLA Science Team (Mars Global Surveyor)** (Mars)
- **NASA/JPL/USGS (Galileo and Voyager)** (Io, Europa, Ganymede, Callisto)
- **NASA/JPL-Caltech/Space Science Institute/Lunar and Planetary Institute (Cassini)** (Mimas, Enceladus, Tethys, Dione, Rhea, Iapetus)
- **NASA/JPL/Lunar and Planetary Institute/USGS (Voyager 2)** (Triton)
- **NASA/JHUAPL/SwRI/USGS (New Horizons)** (Pluto, Charon)
- **NASA/JHUAPL/SwRI (New Horizons)** (Pluto)
- **NASA/JPL-Caltech/UCLA/MPS/DLR/IDA (Dawn)** (Ceres, Vesta)
- **NASA/Goddard Space Flight Center Scientific Visualization Studio. Gaia DR2: ESA/Gaia/DPAC** (Sky)

Solar System Scope textures are used under the Creative Commons Attribution 4.0 International licence (https://creativecommons.org/licenses/by/4.0/); they were resized, and where noted below recoloured. NASA, the USGS, JPL-Caltech and the other institutions named do not endorse this app. The planetary names and coordinates used to check the maps come from the IAU / USGS Gazetteer of Planetary Nomenclature (https://planetarynames.wr.usgs.gov).

## What is real and what is not

A map marked **illustrative** is invented, frozen in time or recoloured by judgement as a whole; the app labels such a world "illustrative" in the inspector. For the others, the note says exactly which parts are not real observations.

| Map | Sizes | Illustrative | What is not real |
|---|---|---|---|
| Sun: surface colour | 2K, 4K | **yes** | An artist's texture of the Sun's surface: the granulation and active regions are not those of any real date. |
| Mercury: surface colour | 2K, 4K, 8K | no | Colour muted from an enhanced three-filter mosaic (1000/750/430 nm): Mercury is really a nearly uniform grey-brown. |
| Venus: surface colour | 2K, 4K | **yes** | The cloud tops, which is what the eye sees. The pattern is one frozen, artist-tuned moment: the real clouds circle the planet in about four days. |
| Venus: radar surface | 2K, 4K, 8K | no | The surface as radar sees it through the clouds: brightness is radar roughness, not visible light, and the orange colour is a convention taken from the Venera landers' pictures. Gaps in Magellan's coverage were filled by the USGS with older, coarser radar data. |
| Earth: surface colour | 2K, 4K, 8K | no | A cloud-free composite of one month (August 2004): snow, sea ice and vegetation are that month's, whatever the story date. The sea is drawn with shaded sea-floor relief, which the eye would not see. |
| Earth: city lights | 2K, 4K, 8K | no | City lights as measured in 2016, whatever the story date. The satellite sensor sees no colour: the warm white is a rendering choice. |
| Earth: clouds | 2K, 4K, 8K | **yes** | One fixed cloud pattern (a real day's weather, from NASA Blue Marble imagery): it does not change with the story date. |
| Earth: water mask | 2K, 4K, 8K | no | Water mask (white = sea and lakes) used for sun-glint. Ice shelves count as land. |
| Moon: surface colour | 2K, 4K, 8K | no | Lunar Reconnaissance Orbiter camera mosaic, lit evenly (no shadows of its own). Near the poles, where the Sun never climbs high, the publisher filled the map with shaded relief computed from laser altimetry. |
| Moon: heights | 2K, 4K | no | Elevation from the LRO laser altimeter (LOLA), 16 samples per degree, stored in 256 steps. Height in km = heightMinKm + value / 255 x (heightMaxKm - heightMinKm), measured from a sphere of radius 1737.4 km. |
| Mars: surface colour | 2K, 4K, 8K | no | Viking Orbiter mosaic from the late 1970s, coloured from Viking's own colour images. Dust storms repaint Mars's dark markings from year to year; the polar caps are shown at one season. |
| Mars: heights | 2K, 4K | no | Elevation from the Mars Global Surveyor laser altimeter (MOLA), 16 samples per degree, stored in 256 steps. Height in km = heightMinKm + value / 255 x (heightMaxKm - heightMinKm), measured from a sphere of radius 3396.19 km. |
| Jupiter: surface colour | 2K, 4K | **yes** | Real cloud bands from spacecraft imagery, frozen at one moment and artist-tuned. The belts change over the years and the Great Red Spot drifts in longitude, so where the Spot sits on any story date is not real. |
| Io: surface colour | 2K, 4K, 8K | no | Galileo and Voyager mosaic (1979-2001). Colour comes from near-infrared, green and violet filters: a little stronger than the eye would see. Io's eruptions repaint its surface within years; the polar regions were only seen at low resolution. |
| Europa: surface colour | 2K, 4K, 8K | no | A greyscale mosaic with one uniform faint warm tint: Europa's real colour differences (a browner trailing side) are not shown. Sharpness varies a great deal from place to place, because few areas were imaged close up. |
| Ganymede: surface colour | 2K, 4K, 8K | no | Voyager and Galileo colour mosaic. Patches of different sharpness and tone are joins between images taken years apart, not real features. |
| Callisto: surface colour | 2K, 4K, 8K | no | A greyscale mosaic with one uniform faint brown tint. Patches of different sharpness and brightness are joins between images, not real features. |
| Saturn: surface colour | 2K, 4K | **yes** | Real cloud bands from Cassini imagery, frozen at one moment and artist-tuned. Saturn's storms and the seasonal tint of each hemisphere change over the years. |
| Saturn: rings | 2K, 4K, 8K | no | Ring brightness and transparency along radius, from an artist-tuned profile based on Cassini imagery: the main gaps and edges are in the right places (see the ring check), fine ringlets are generic. |
| Mimas: surface colour | 2K, 4K | no | Colour muted from an infrared-green-ultraviolet composite: the faint tints are a guide, not what the eye would see. Brightness includes the shading of the original photographs. |
| Enceladus: surface colour | 2K, 4K, 8K | no | Colour muted from an infrared-green-ultraviolet composite: the faint tints are a guide, not what the eye would see. Brightness includes the shading of the original photographs. |
| Tethys: surface colour | 2K, 4K, 8K | no | Colour muted from an infrared-green-ultraviolet composite: the faint tints are a guide, not what the eye would see. Brightness includes the shading of the original photographs. |
| Dione: surface colour | 2K, 4K, 8K | no | Colour muted from an infrared-green-ultraviolet composite: the faint tints are a guide, not what the eye would see. Brightness includes the shading of the original photographs. |
| Rhea: surface colour | 2K, 4K, 8K | no | Colour muted from an infrared-green-ultraviolet composite: the faint tints are a guide, not what the eye would see. Brightness includes the shading of the original photographs. |
| Iapetus: surface colour | 2K, 4K, 8K | no | Colour muted from an infrared-green-ultraviolet composite: the faint tints are a guide, not what the eye would see. Brightness includes the shading of the original photographs. |
| Uranus: surface colour | 2K | **yes** | Uranus's smooth blue-green haze as an artist-tuned texture: the faint banding is generic, not the weather of any date. |
| Neptune: surface colour | 2K | **yes** | Recoloured: Neptune is really a pale blue close to Uranus, not the deep blue of the enhanced Voyager pictures, and the exact shade here is a judgement. The cloud features, including the Great Dark Spot, are Voyager 2's from 1989; that spot has since vanished. |
| Triton: surface colour | 2K, 4K, 8K | no | Voyager 2 saw only part of Triton, in 1989: 33% of the globe (the northern lands, then in polar night) was never imaged and is shown as a smooth, featureless fill, not data. Colour is muted from an enhanced filter combination. |
| Pluto: surface colour | 2K, 4K, 8K | no | New Horizons flew past once, in 2015. The side that faced it (around 180° E) is sharp; the opposite side was only seen from far away and is blurred; 22% of the globe, in the far south, was in darkness and is shown as a smooth fill, not data. Colour is from blue, red and near-infrared filters: close to, not exactly, what the eye would see. |
| Charon: surface colour | 2K, 4K, 8K | no | Greyscale (Charon is nearly colourless; its reddish north polar cap is shown only as a darker area). 27% of the globe, in the far south, was in darkness in 2015 and is shown as a smooth fill, not data; the side away from Pluto is blurred. |
| Ceres: surface colour | 2K, 4K | no | Greyscale Dawn mosaic (Ceres is a nearly colourless dark grey). The photographs' own shadows are part of the picture, so relief looks lit from one side whatever the story date. |
| Vesta: surface colour | 2K, 4K, 8K | no | Greyscale Dawn mosaic. The far north (beyond about 60° N) was in winter darkness during mapping and is nearly black in the map: that is the photograph's own shadow, not the surface. Everywhere, the photographs' shadows are part of the picture. |
| Sky: Milky Way | 2K, 4K, 8K | no | The real sky from the Gaia star survey, without the bright naked-eye stars (the app draws those as points). Brightness is compressed to fit 8 bits: after undoing sRGB, a value is 6 x the source's linear brightness, except in the very brightest star clouds. |

Worlds not listed here (Titan, the small moons, the other dwarf planets, asteroids and comets) have no map: the app draws them with generated surfaces, all marked illustrative. Titan needs none from orbit, since its surface is hidden by haze.

## Sources

Terms were read on the publishers' own sites on 2026-12-22; the summaries under "Terms of use" below are plain-language summaries, not legal advice.

### Mercury MESSENGER MDIS Basemap MD3 Color Global Mosaic 665m

- **Used for:** Mercury: surface colour
- **Creator:** NASA / Johns Hopkins University Applied Physics Laboratory / Carnegie Institution of Washington; hosted by USGS Astrogeology Science Center
- **Address:** https://astrogeology.usgs.gov/search/map/mercury_messenger_mdis_basemap_md3_color_global_mosaic_665m
- **File:** https://planetarymaps.usgs.gov/mosaic/Mercury_MESSENGER_MDIS_Basemap_MD3Color_Mosaic_Global_665m.tif (796.5 MB, 23040 x 11520 pixels)
- **Licence or terms:** U.S. public domain (U.S. Geological Survey). https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits
- **Credit line:** NASA/JHUAPL/Carnegie Institution of Washington/USGS
- **Retrieved:** 2026-12-22
- **What was changed** (Mercury: surface colour):
  - resized from 23040 x 11520 to 8192 x 4096
  - longitude already centred on 0°: not shifted
  - gap fill: 0.2% of the globe has no data in the source and is shown as a smooth, featureless continuation of the surrounding terrain
  - colour muted: desaturated to 30% and balanced to a warm grey (the source maps 1000, 750 and 430 nm to red, green and blue, which exaggerates Mercury's colour)
  - saved as JPEG at 2048 x 1024, 4096 x 2048, 8192 x 4096
- **Longitude system** (Mercury: surface colour): USGS GeoTIFF: planetocentric latitude, east-positive longitude, IAU body-fixed frame (the frame NAIF pck00011 describes); the longitude range is read from the file's own georeference. Mercury: 0° is defined by the crater Hun Kal at 20° W (IAU 2015). Left edge of the source: -180°, read from the GeoTIFF georeference (-180.00° to 180.00°).

### Venus Atmosphere (4K texture)

- **Used for:** Venus: surface colour
- **Creator:** Solar System Scope (INOVE)
- **Address:** https://www.solarsystemscope.com/textures/
- **File:** https://www.solarsystemscope.com/textures/download/4k_venus_atmosphere.jpg (1.5 MB, 4096 x 2048 pixels)
- **Licence or terms:** Creative Commons Attribution 4.0 International (CC BY 4.0), as stated on solarsystemscope.com/textures. https://creativecommons.org/licenses/by/4.0/
- **Credit line:** Solar System Scope, CC BY 4.0
- **Retrieved:** 2026-12-22
- **What was changed** (Venus: surface colour):
  - kept at its own size, 4096 x 2048
  - longitude already centred on 0°: not shifted
  - saved as JPEG at 2048 x 1024, 4096 x 2048
- **Longitude system** (Venus: surface colour): Cloud tops: no fixed features (the clouds circle the planet in about four days), so longitude is not meaningful. Left edge of the source: -180°, stated by the publisher.

### Venus Magellan Global C3-MDIR Synthetic Color Mosaic 4641m

- **Used for:** Venus: radar surface
- **Creator:** NASA / JPL / USGS Astrogeology Science Center
- **Address:** https://astrogeology.usgs.gov/search/map/venus_magellan_global_c3_mdir_synthetic_color_mosaic_4641m
- **File:** https://planetarymaps.usgs.gov/mosaic/Venus_Magellan_C3-MDIR_Colorized_Global_Mosaic_4641m.tif (100.8 MB, 8192 x 4096 pixels)
- **Licence or terms:** U.S. public domain (U.S. Geological Survey). https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits
- **Credit line:** NASA/JPL/USGS (Magellan radar)
- **Retrieved:** 2026-12-22
- **What was changed** (Venus: radar surface):
  - kept at its own size, 8192 x 4096
  - longitude already centred on 0°: not shifted
  - saved as JPEG at 2048 x 1024, 4096 x 2048, 8192 x 4096
- **Longitude system** (Venus: radar surface): USGS GeoTIFF: planetocentric latitude, east-positive longitude, IAU body-fixed frame (the frame NAIF pck00011 describes); the longitude range is read from the file's own georeference. Venus: 0° passes through the central peak of the crater Ariadne (IAU). Left edge of the source: -180°, read from the GeoTIFF georeference (-180.00° to 180.00°).

### Blue Marble Next Generation with topography and bathymetry, August 2004 (21600 x 10800)

- **Used for:** Earth: surface colour
- **Creator:** Reto Stöckli, NASA Earth Observatory (NASA Goddard Space Flight Center)
- **Address:** https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography-bathymetry/
- **File:** https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-topography-bathymetry/august/world.topo.bathy.200408.3x21600x10800.jpg (27.2 MB, 21600 x 10800 pixels)
- **Licence or terms:** NASA media usage guidelines. https://www.nasa.gov/nasa-brand-center/images-and-media/
- **Credit line:** NASA Earth Observatory (Blue Marble Next Generation, R. Stöckli)
- **Retrieved:** 2026-12-22
- **What was changed** (Earth: surface colour):
  - resized from 21600 x 10800 to 8192 x 4096
  - longitude already centred on 0°: not shifted
  - saved as JPEG at 2048 x 1024, 4096 x 2048, 8192 x 4096
- **Longitude system** (Earth: surface colour): Geographic latitude and longitude (WGS84), Greenwich at the centre: the frame of the app's Earth rotation. Left edge of the source: -180°, stated by the publisher.

### Black Marble 2016: Earth at Night (3 km colour map, 13500 x 6750)

- **Used for:** Earth: city lights
- **Creator:** NASA Earth Observatory images by Joshua Stevens, using Suomi NPP VIIRS data from Miguel Román, NASA Goddard Space Flight Center
- **Address:** https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/
- **File:** https://assets.science.nasa.gov/content/dam/science/esd/eo/images/imagerecords/144000/144898/BlackMarble_2016_3km.jpg (8.1 MB, 13500 x 6750 pixels)
- **Licence or terms:** NASA media usage guidelines. https://www.nasa.gov/nasa-brand-center/images-and-media/
- **Credit line:** NASA Earth Observatory (Black Marble 2016, Suomi NPP VIIRS)
- **Retrieved:** 2026-12-22
- **What was changed** (Earth: city lights):
  - resized from 13500 x 6750 to 8192 x 4096 (averaged in linear light, so small towns do not fade)
  - longitude already centred on 0°: not shifted
  - the dim picture of land, ice and sea behind the lights was removed (lights kept where red > blue / 1.7), leaving lights on black
  - lights given one warm-white colour (the satellite sensor is monochrome; NASA's original tint is similar)
  - saved as JPEG at 2048 x 1024, 4096 x 2048, 8192 x 4096
- **Longitude system** (Earth: city lights): Geographic latitude and longitude (WGS84), Greenwich at the centre. Left edge of the source: -180°, stated by the publisher (Greenwich at the centre).

### Earth Clouds (8K texture)

- **Used for:** Earth: clouds
- **Creator:** Solar System Scope (INOVE), from NASA Blue Marble cloud imagery
- **Address:** https://www.solarsystemscope.com/textures/
- **File:** https://www.solarsystemscope.com/textures/download/8k_earth_clouds.jpg (11.6 MB, 8192 x 4096 pixels)
- **Licence or terms:** Creative Commons Attribution 4.0 International (CC BY 4.0), as stated on solarsystemscope.com/textures. https://creativecommons.org/licenses/by/4.0/
- **Credit line:** Solar System Scope, CC BY 4.0
- **Retrieved:** 2026-12-22
- **What was changed** (Earth: clouds):
  - resized from 8192 x 4096 to 8192 x 4096
  - converted to one grey channel (brightness = cloud cover)
  - longitude already centred on 0°: not shifted
  - saved as JPEG at 2048 x 1024, 4096 x 2048, 8192 x 4096
- **Longitude system** (Earth: clouds): Geographic; clouds move, so longitude only matters for looks. Left edge of the source: -180°, stated by the publisher.

### Earth Specular Map (8K texture)

- **Used for:** Earth: water mask
- **Creator:** Solar System Scope (INOVE)
- **Address:** https://www.solarsystemscope.com/textures/
- **File:** https://www.solarsystemscope.com/textures/download/8k_earth_specular_map.tif (1.8 MB, 8192 x 4096 pixels)
- **Licence or terms:** Creative Commons Attribution 4.0 International (CC BY 4.0), as stated on solarsystemscope.com/textures. https://creativecommons.org/licenses/by/4.0/
- **Credit line:** Solar System Scope, CC BY 4.0
- **Retrieved:** 2026-12-22
- **What was changed** (Earth: water mask):
  - resized from 8192 x 4096 to 8192 x 4096
  - converted to one grey channel (white = water)
  - longitude already centred on 0°: not shifted
  - saved as JPEG at 2048 x 1024, 4096 x 2048, 8192 x 4096
- **Longitude system** (Earth: water mask): Geographic latitude and longitude, Greenwich at the centre. Left edge of the source: -180°, stated by the publisher.

### CGI Moon Kit: colour map (lroc_color_poles_8k.tif)

- **Used for:** Moon: surface colour
- **Creator:** NASA's Scientific Visualization Studio (Ernie Wright), from Lunar Reconnaissance Orbiter Camera wide-angle mosaics (Arizona State University)
- **Address:** https://svs.gsfc.nasa.gov/4720 (now https://science.nasa.gov/svs/cgi-moon-kit)
- **File:** https://assets.science.nasa.gov/content/dam/science/cds/svs/a000000/a004700/a004720/lroc_color_poles_8k.tif (50.6 MB, 8192 x 4096 pixels)
- **Licence or terms:** NASA media usage guidelines (NASA Scientific Visualization Studio). https://www.nasa.gov/nasa-brand-center/images-and-media/
- **Credit line:** NASA's Scientific Visualization Studio (LRO)
- **Retrieved:** 2026-12-22
- **What was changed** (Moon: surface colour):
  - kept at its own size, 8192 x 4096
  - longitude already centred on 0°: not shifted
  - saved as JPEG at 2048 x 1024, 4096 x 2048, 8192 x 4096
- **Longitude system** (Moon: surface colour): Mean-Earth / polar-axis (ME) lunar frame, 0° at the centre of the near side, east-positive: the publisher states "centered on 0° longitude". The IAU rotation series in pck00011, which the app uses, approximates this same frame to a few hundred metres on the surface (under 0.01°). Left edge of the source: -180°, stated by the publisher.

### CGI Moon Kit: displacement map, 16 pixels per degree (ldem_16.tif)

- **Used for:** Moon: heights
- **Creator:** NASA's Scientific Visualization Studio (Ernie Wright), from the LRO laser altimeter (LOLA) elevation model
- **Address:** https://svs.gsfc.nasa.gov/4720 (now https://science.nasa.gov/svs/cgi-moon-kit)
- **File:** https://assets.science.nasa.gov/content/dam/science/cds/svs/a000000/a004700/a004720/ldem_16.tif (66.4 MB, 5760 x 2880 pixels)
- **Licence or terms:** NASA media usage guidelines (NASA Scientific Visualization Studio). https://www.nasa.gov/nasa-brand-center/images-and-media/
- **Credit line:** NASA's Scientific Visualization Studio (LRO LOLA)
- **Retrieved:** 2026-12-22
- **What was changed** (Moon: heights):
  - resampled from 5760 x 2880 to 4096 x 2048 by area averaging (the source range -8.98 to 10.69 km becomes -8.95 to 10.56 km)
  - longitude already centred on 0°: not shifted
  - quantised to 8 bits: 0 = -9.0 km, 255 = 10.6 km (steps of 77 m)
  - saved as JPEG at 2048 x 1024, 4096 x 2048
- **Longitude system** (Moon: heights): Same frame as the Moon colour map (the two are published as a registered pair). Heights are kilometres above a sphere of radius 1737.4 km. Left edge of the source: -180°, stated by the publisher (0° at the centre).

### Mars Viking Global Color Mosaic 925m

- **Used for:** Mars: surface colour
- **Creator:** NASA / JPL / USGS Astrogeology Science Center
- **Address:** https://astrogeology.usgs.gov/search/map/mars_viking_global_color_mosaic_925m
- **File:** https://planetarymaps.usgs.gov/mosaic/Mars_Viking_ClrMosaic_global_925m.tif (797.9 MB, 23059 x 11530 pixels)
- **Licence or terms:** U.S. public domain (U.S. Geological Survey). https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits
- **Credit line:** NASA/JPL/USGS (Viking Orbiter)
- **Retrieved:** 2026-12-22
- **What was changed** (Mars: surface colour):
  - resized from 23059 x 11530 to 8192 x 4096
  - longitude already centred on 0°: not shifted
  - saved as JPEG at 2048 x 1024, 4096 x 2048, 8192 x 4096
- **Longitude system** (Mars: surface colour): USGS GeoTIFF: planetocentric latitude, east-positive longitude, IAU body-fixed frame (the frame NAIF pck00011 describes); the longitude range is read from the file's own georeference. Mars: IAU 2000 areocentric, east-positive (the MDIM 2.1 control network, 0° through the crater Airy-0). Left edge of the source: -180.008°, read from the GeoTIFF georeference (-180.01° to 179.99°).

### Mars Global Surveyor MOLA Mission Experiment Gridded Data Record, topography, 16 pixels per degree (megt90n000eb.img)

- **Used for:** Mars: heights
- **Creator:** MOLA Science Team (D. E. Smith, M. T. Zuber, G. A. Neumann and others), NASA Planetary Data System Geosciences Node
- **Address:** https://pds-geosciences.wustl.edu/missions/mgs/megdr.html
- **File:** https://pds-geosciences.wustl.edu/mgs/mgs-m-mola-5-megdr-l3-v1/mgsl_300x/meg016/megt90n000eb.img (33.2 MB)
- **Licence or terms:** NASA Planetary Data System archive (NASA media usage guidelines; citation requested). https://pds.nasa.gov/datastandards/citing/
- **Credit line:** NASA/GSFC MOLA Science Team (Mars Global Surveyor)
- **Retrieved:** 2026-12-22
- **What was changed** (Mars: heights):
  - resampled from 5760 x 2880 to 4096 x 2048 by area averaging (the source range -8.18 to 21.17 km becomes -8.14 to 21.15 km)
  - shifted in longitude so that 0° is at the centre (the source runs 0..360° east)
  - quantised to 8 bits: 0 = -8.2 km, 255 = 21.2 km (steps of 115 m)
  - saved as JPEG at 2048 x 1024, 4096 x 2048
- **Longitude system** (Mars: heights): MOLA gridded record: IAU 2000 areocentric latitude, east longitude 0..360 from the left edge (stated in the PDS label megt90n000eb.lbl). Heights are metres above the Mars areoid. Left edge of the source: 0°, stated in the PDS label (WESTERNMOST_LONGITUDE = 0, EASTERNMOST_LONGITUDE = 360).

### Jupiter (the "8K" download, which is 4096 x 2048)

- **Used for:** Jupiter: surface colour
- **Creator:** Solar System Scope (INOVE), from NASA Cassini and Hubble imagery
- **Address:** https://www.solarsystemscope.com/textures/
- **File:** https://www.solarsystemscope.com/textures/download/8k_jupiter.jpg (3.1 MB, 4096 x 2048 pixels)
- **Licence or terms:** Creative Commons Attribution 4.0 International (CC BY 4.0), as stated on solarsystemscope.com/textures. https://creativecommons.org/licenses/by/4.0/
- **Credit line:** Solar System Scope, CC BY 4.0
- **Retrieved:** 2026-12-22
- **What was changed** (Jupiter: surface colour):
  - kept at its own size, 4096 x 2048
  - longitude already centred on 0°: not shifted
  - saved as JPEG at 2048 x 1024, 4096 x 2048
- **Longitude system** (Jupiter: surface colour): Cloud tops: nothing is fixed in longitude (the app's Jupiter frame is System III, the magnetic field's rotation; the clouds drift through it). North is up and the map is not mirrored. Left edge of the source: -180°, stated by the publisher.

### Io Galileo SSI / Voyager Color Merged Global Mosaic 1km

- **Used for:** Io: surface colour
- **Creator:** USGS Astrogeology Science Center, from NASA / JPL Galileo and Voyager images
- **Address:** https://astrogeology.usgs.gov/search/map/io_galileo_ssi_voyager_color_merged_global_mosaic_1km
- **File:** https://planetarymaps.usgs.gov/mosaic/Io_Galileo_SSI_Global_Mosaic_ClrMerge_1km.tif (196.6 MB, 11445 x 5723 pixels)
- **Licence or terms:** U.S. public domain (U.S. Geological Survey). https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits
- **Credit line:** NASA/JPL/USGS (Galileo and Voyager)
- **Retrieved:** 2026-12-22
- **What was changed** (Io: surface colour):
  - resized from 11445 x 5723 to 8192 x 4096
  - shifted in longitude so that 0° is at the centre (the source runs -180° to 180°)
  - saved as JPEG at 2048 x 1024, 4096 x 2048, 8192 x 4096
- **Longitude system** (Io: surface colour): USGS GeoTIFF: planetocentric latitude, east-positive longitude, IAU body-fixed frame (the frame NAIF pck00011 describes); the longitude range is read from the file's own georeference. The product's PDS label counts longitude WESTWARD (POSITIVE_LONGITUDE_DIRECTION = WEST), from the larger west longitude at the left edge down to the smaller at the right: that is the same picture as east longitude increasing to the right, seen from outside, so the image is NOT mirrored (confirmed by the landmarks). Io keeps one face to Jupiter; 0° is the sub-Jupiter meridian. Left edge of the source: -180.022°, read from the GeoTIFF georeference (-180.02° to 179.99°).

### Europa Voyager - Galileo SSI Global Mosaic 500m

- **Used for:** Europa: surface colour
- **Creator:** USGS Astrogeology Science Center, NASA / JPL
- **Address:** https://astrogeology.usgs.gov/search/map/europa_voyager_galileo_ssi_global_mosaic_500m
- **File:** https://planetarymaps.usgs.gov/mosaic/Europa_Voyager_GalileoSSI_global_mosaic_500m.tif (192.8 MB, 19631 x 9816 pixels)
- **Licence or terms:** U.S. public domain (U.S. Geological Survey). https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits
- **Credit line:** NASA/JPL/USGS (Galileo and Voyager)
- **Retrieved:** 2026-12-22
- **What was changed** (Europa: surface colour):
  - resized from 19631 x 9816 to 8192 x 4096
  - shifted in longitude so that 0° is at the centre (the source runs 0° to 360°)
  - gap fill: 0.5% of the globe has no data in the source and is shown as a smooth, featureless continuation of the surrounding terrain
  - the greyscale mosaic was given one uniform, faint warm tint (red 1.0, green 0.975, blue 0.925)
  - saved as JPEG at 2048 x 1024, 4096 x 2048, 8192 x 4096
- **Longitude system** (Europa: surface colour): USGS GeoTIFF: planetocentric latitude, east-positive longitude, IAU body-fixed frame (the frame NAIF pck00011 describes); the longitude range is read from the file's own georeference. The product's PDS label counts longitude WESTWARD (POSITIVE_LONGITUDE_DIRECTION = WEST), from the larger west longitude at the left edge down to the smaller at the right: that is the same picture as east longitude increasing to the right, seen from outside, so the image is NOT mirrored (confirmed by the landmarks). Europa: 0° is the sub-Jupiter meridian, fixed by the crater Cilix at 182° W. Left edge of the source: -0.011°, read from the GeoTIFF georeference (-0.01° to 359.99°).

### Ganymede Voyager - Galileo SSI Color Global Mosaic 1.4km

- **Used for:** Ganymede: surface colour
- **Creator:** USGS Astrogeology Science Center, NASA / JPL
- **Address:** https://astrogeology.usgs.gov/search/map/ganymede_voyager_galileo_ssi_color_global_mosaic_1_4km
- **File:** https://planetarymaps.usgs.gov/mosaic/Ganymede_Voyager_GalileoSSI_Global_ClrMosaic_1435m.tif (199.2 MB, 11520 x 5760 pixels)
- **Licence or terms:** U.S. public domain (U.S. Geological Survey). https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits
- **Credit line:** NASA/JPL/USGS (Galileo and Voyager)
- **Retrieved:** 2026-12-22
- **What was changed** (Ganymede: surface colour):
  - resized from 11520 x 5760 to 8192 x 4096
  - shifted in longitude so that 0° is at the centre (the source runs 0° to 360°)
  - gap fill: 0.4% of the globe has no data in the source and is shown as a smooth, featureless continuation of the surrounding terrain
  - saved as JPEG at 2048 x 1024, 4096 x 2048, 8192 x 4096
- **Longitude system** (Ganymede: surface colour): USGS GeoTIFF: planetocentric latitude, east-positive longitude, IAU body-fixed frame (the frame NAIF pck00011 describes); the longitude range is read from the file's own georeference. The label is east-positive, 0° to 360°. Ganymede: 0° is the sub-Jupiter meridian, fixed by the crater Anat at 128° W. Left edge of the source: 0°, read from the GeoTIFF georeference (0.00° to 360.00°).

### Callisto Galileo/Voyager Global Mosaic 1km

- **Used for:** Callisto: surface colour
- **Creator:** USGS Astrogeology Science Center, NASA / JPL
- **Address:** https://astrogeology.usgs.gov/search/map/callisto_galileo_voyager_global_mosaic_1km
- **File:** https://planetarymaps.usgs.gov/mosaic/Callisto_Voyager_GalileoSSI_global_mosaic_1km.tif (114.6 MB, 15138 x 7569 pixels)
- **Licence or terms:** U.S. public domain (U.S. Geological Survey). https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits
- **Credit line:** NASA/JPL/USGS (Galileo and Voyager)
- **Retrieved:** 2026-12-22
- **What was changed** (Callisto: surface colour):
  - resized from 15138 x 7569 to 8192 x 4096
  - shifted in longitude so that 0° is at the centre (the source runs 0° to 360°)
  - gap fill: 0.9% of the globe has no data in the source and is shown as a smooth, featureless continuation of the surrounding terrain
  - the greyscale mosaic was given one uniform, faint brown tint (red 1.0, green 0.965, blue 0.915)
  - saved as JPEG at 2048 x 1024, 4096 x 2048, 8192 x 4096
- **Longitude system** (Callisto: surface colour): USGS GeoTIFF: planetocentric latitude, east-positive longitude, IAU body-fixed frame (the frame NAIF pck00011 describes); the longitude range is read from the file's own georeference. The product's PDS label counts longitude WESTWARD (POSITIVE_LONGITUDE_DIRECTION = WEST), from the larger west longitude at the left edge down to the smaller at the right: that is the same picture as east longitude increasing to the right, seen from outside, so the image is NOT mirrored (confirmed by the landmarks). Callisto: 0° is the sub-Jupiter meridian, fixed by the crater Saga at 326° W. Left edge of the source: 0°, read from the GeoTIFF georeference (0.00° to 360.00°).

### Saturn (the "8K" download, which is 4096 x 2048)

- **Used for:** Saturn: surface colour
- **Creator:** Solar System Scope (INOVE), from NASA Cassini imagery
- **Address:** https://www.solarsystemscope.com/textures/
- **File:** https://www.solarsystemscope.com/textures/download/8k_saturn.jpg (1.1 MB, 4096 x 2048 pixels)
- **Licence or terms:** Creative Commons Attribution 4.0 International (CC BY 4.0), as stated on solarsystemscope.com/textures. https://creativecommons.org/licenses/by/4.0/
- **Credit line:** Solar System Scope, CC BY 4.0
- **Retrieved:** 2026-12-22
- **What was changed** (Saturn: surface colour):
  - kept at its own size, 4096 x 2048
  - longitude already centred on 0°: not shifted
  - saved as JPEG at 2048 x 1024, 4096 x 2048
- **Longitude system** (Saturn: surface colour): Cloud tops: the bands are nearly the same at every longitude, and nothing is fixed in longitude (the app's Saturn frame is System III). Left edge of the source: -180°, stated by the publisher.

### Saturn Ring (8K texture with transparency)

- **Used for:** Saturn: rings
- **Creator:** Solar System Scope (INOVE)
- **Address:** https://www.solarsystemscope.com/textures/
- **File:** https://www.solarsystemscope.com/textures/download/8k_saturn_ring_alpha.png (0.1 MB, 8192 x 500 pixels)
- **Licence or terms:** Creative Commons Attribution 4.0 International (CC BY 4.0), as stated on solarsystemscope.com/textures. https://creativecommons.org/licenses/by/4.0/
- **Credit line:** Solar System Scope, CC BY 4.0
- **Retrieved:** 2026-12-22
- **What was changed** (Saturn: rings):
  - the 8192 x 500 strip is the same on every row: reduced to one profile (median of the rows) and stored 4 pixels tall
  - colour brightened x1.51 so the brightest ring is near 85% (the source is tuned dark for its own renderer); opacity unchanged
  - radial scale measured from the strip: 8.723 km per pixel, inner edge of the strip 69555 km, outer edge 141016 km (see the ring table)
  - saved as PNG at 2048 x 4, 4096 x 4, 8192 x 4
- **Longitude system** (Saturn: rings): A strip along radius, linear in distance from Saturn's centre; checked against the known ring edges (see the ring table). Left edge of the source: not a globe map.

### Color Maps of Mimas - 2014 (PIA18437)

- **Used for:** Mimas: surface colour
- **Creator:** NASA / JPL-Caltech / Space Science Institute / Lunar and Planetary Institute (maps by Paul Schenk)
- **Address:** https://science.nasa.gov/photojournal/color-maps-of-mimas-2014/
- **File:** https://assets.science.nasa.gov/content/dam/science/psd/photojournal/pia/pia18/pia18437/PIA18437.tif (60.6 MB, 6356 x 3178 pixels)
- **Licence or terms:** JPL image use policy, with NASA's media usage guidelines. https://www.jpl.nasa.gov/jpl-image-use-policy/
- **Credit line:** NASA/JPL-Caltech/Space Science Institute/Lunar and Planetary Institute (Cassini)
- **Retrieved:** 2026-12-22
- **What was changed** (Mimas: surface colour):
  - resized from 6356 x 3178 to 4096 x 2048
  - shifted in longitude so that 0° is at the centre (the source runs 0° to 360°)
  - desaturated to 20% of the source's colour (the source combines infrared, green and ultraviolet images, a wider range than the eye sees) and balanced to a near-neutral ice white
  - saved as JPEG at 2048 x 1024, 4096 x 2048
- **Longitude system** (Mimas: surface colour): Simple cylindrical map with 0° at the left edge and 180° at the centre, drawn as seen from outside (east to the right), in the IAU Saturn-moon frames; the publisher labels it in west longitude, which counts leftwards on such a map. Left edge of the source: 0°, stated by the publisher.

### Color Maps of Enceladus - 2014 (PIA18435)

- **Used for:** Enceladus: surface colour
- **Creator:** NASA / JPL-Caltech / Space Science Institute / Lunar and Planetary Institute (maps by Paul Schenk)
- **Address:** https://science.nasa.gov/photojournal/color-maps-of-enceladus-2014/
- **File:** https://assets.science.nasa.gov/content/dam/science/psd/photojournal/pia/pia18/pia18435/PIA18435.tif (382.1 MB, 15960 x 7980 pixels)
- **Licence or terms:** JPL image use policy, with NASA's media usage guidelines. https://www.jpl.nasa.gov/jpl-image-use-policy/
- **Credit line:** NASA/JPL-Caltech/Space Science Institute/Lunar and Planetary Institute (Cassini)
- **Retrieved:** 2026-12-22
- **What was changed** (Enceladus: surface colour):
  - resized from 15960 x 7980 to 8192 x 4096
  - shifted in longitude so that 0° is at the centre (the source runs 0° to 360°)
  - desaturated to 15% of the source's colour (the source combines infrared, green and ultraviolet images, a wider range than the eye sees) and balanced to a near-neutral ice white
  - saved as JPEG at 2048 x 1024, 4096 x 2048, 8192 x 4096
- **Longitude system** (Enceladus: surface colour): Simple cylindrical map with 0° at the left edge and 180° at the centre, drawn as seen from outside (east to the right), in the IAU Saturn-moon frames; the publisher labels it in west longitude, which counts leftwards on such a map. Left edge of the source: 0°, stated by the publisher.

### Color Maps of Tethys - 2014 (PIA18439)

- **Used for:** Tethys: surface colour
- **Creator:** NASA / JPL-Caltech / Space Science Institute / Lunar and Planetary Institute (maps by Paul Schenk)
- **Address:** https://science.nasa.gov/photojournal/color-maps-of-tethys-2014/
- **File:** https://assets.science.nasa.gov/content/dam/science/psd/photojournal/pia/pia18/pia18439/PIA18439.tif (272.1 MB, 13467 x 6734 pixels)
- **Licence or terms:** JPL image use policy, with NASA's media usage guidelines. https://www.jpl.nasa.gov/jpl-image-use-policy/
- **Credit line:** NASA/JPL-Caltech/Space Science Institute/Lunar and Planetary Institute (Cassini)
- **Retrieved:** 2026-12-22
- **What was changed** (Tethys: surface colour):
  - resized from 13467 x 6734 to 8192 x 4096
  - shifted in longitude so that 0° is at the centre (the source runs 0° to 360°)
  - desaturated to 20% of the source's colour (the source combines infrared, green and ultraviolet images, a wider range than the eye sees) and balanced to a near-neutral ice white
  - saved as JPEG at 2048 x 1024, 4096 x 2048, 8192 x 4096
- **Longitude system** (Tethys: surface colour): Simple cylindrical map with 0° at the left edge and 180° at the centre, drawn as seen from outside (east to the right), in the IAU Saturn-moon frames; the publisher labels it in west longitude, which counts leftwards on such a map. Left edge of the source: 0°, stated by the publisher.

### Color Maps of Dione - 2014 (PIA18434)

- **Used for:** Dione: surface colour
- **Creator:** NASA / JPL-Caltech / Space Science Institute / Lunar and Planetary Institute (maps by Paul Schenk)
- **Address:** https://science.nasa.gov/photojournal/color-maps-of-dione-2014/
- **File:** https://assets.science.nasa.gov/content/dam/science/psd/photojournal/pia/pia18/pia18434/PIA18434.tif (299.7 MB, 14134 x 7067 pixels)
- **Licence or terms:** JPL image use policy, with NASA's media usage guidelines. https://www.jpl.nasa.gov/jpl-image-use-policy/
- **Credit line:** NASA/JPL-Caltech/Space Science Institute/Lunar and Planetary Institute (Cassini)
- **Retrieved:** 2026-12-22
- **What was changed** (Dione: surface colour):
  - resized from 14134 x 7067 to 8192 x 4096
  - shifted in longitude so that 0° is at the centre (the source runs 0° to 360°)
  - desaturated to 20% of the source's colour (the source combines infrared, green and ultraviolet images, a wider range than the eye sees) and balanced to a near-neutral ice white
  - saved as JPEG at 2048 x 1024, 4096 x 2048, 8192 x 4096
- **Longitude system** (Dione: surface colour): Simple cylindrical map with 0° at the left edge and 180° at the centre, drawn as seen from outside (east to the right), in the IAU Saturn-moon frames; the publisher labels it in west longitude, which counts leftwards on such a map. Left edge of the source: 0°, stated by the publisher.

### Color Maps of Rhea - 2014 (PIA18438)

- **Used for:** Rhea: surface colour
- **Creator:** NASA / JPL-Caltech / Space Science Institute / Lunar and Planetary Institute (maps by Paul Schenk)
- **Address:** https://science.nasa.gov/photojournal/color-maps-of-rhea-2014/
- **File:** https://assets.science.nasa.gov/content/dam/science/psd/photojournal/pia/pia18/pia18438/PIA18438.tif (216.6 MB, 12015 x 6008 pixels)
- **Licence or terms:** JPL image use policy, with NASA's media usage guidelines. https://www.jpl.nasa.gov/jpl-image-use-policy/
- **Credit line:** NASA/JPL-Caltech/Space Science Institute/Lunar and Planetary Institute (Cassini)
- **Retrieved:** 2026-12-22
- **What was changed** (Rhea: surface colour):
  - resized from 12015 x 6008 to 8192 x 4096
  - shifted in longitude so that 0° is at the centre (the source runs 0° to 360°)
  - desaturated to 20% of the source's colour (the source combines infrared, green and ultraviolet images, a wider range than the eye sees) and balanced to a near-neutral ice white
  - saved as JPEG at 2048 x 1024, 4096 x 2048, 8192 x 4096
- **Longitude system** (Rhea: surface colour): Simple cylindrical map with 0° at the left edge and 180° at the centre, drawn as seen from outside (east to the right), in the IAU Saturn-moon frames; the publisher labels it in west longitude, which counts leftwards on such a map. Left edge of the source: 0°, stated by the publisher.

### Color Maps of Iapetus - 2014 (PIA18436)

- **Used for:** Iapetus: surface colour
- **Creator:** NASA / JPL-Caltech / Space Science Institute / Lunar and Planetary Institute (maps by Paul Schenk)
- **Address:** https://science.nasa.gov/photojournal/color-maps-of-iapetus-2014/
- **File:** https://assets.science.nasa.gov/content/dam/science/psd/photojournal/pia/pia18/pia18436/PIA18436.tif (206.8 MB, 11741 x 5871 pixels)
- **Licence or terms:** JPL image use policy, with NASA's media usage guidelines. https://www.jpl.nasa.gov/jpl-image-use-policy/
- **Credit line:** NASA/JPL-Caltech/Space Science Institute/Lunar and Planetary Institute (Cassini)
- **Retrieved:** 2026-12-22
- **What was changed** (Iapetus: surface colour):
  - resized from 11741 x 5871 to 8192 x 4096
  - shifted in longitude so that 0° is at the centre (the source runs 0° to 360°)
  - desaturated to 30% of the source's colour (the source combines infrared, green and ultraviolet images, a wider range than the eye sees) and balanced to a near-neutral ice white
  - saved as JPEG at 2048 x 1024, 4096 x 2048, 8192 x 4096
- **Longitude system** (Iapetus: surface colour): Simple cylindrical map with 0° at the left edge and 180° at the centre, drawn as seen from outside (east to the right), in the IAU Saturn-moon frames; the publisher labels it in west longitude, which counts leftwards on such a map. Left edge of the source: 0°, stated by the publisher.

### Uranus (2K texture)

- **Used for:** Uranus: surface colour; Neptune: surface colour
- **Creator:** Solar System Scope (INOVE)
- **Address:** https://www.solarsystemscope.com/textures/
- **File:** https://www.solarsystemscope.com/textures/download/2k_uranus.jpg (0.1 MB, 2048 x 1024 pixels)
- **Licence or terms:** Creative Commons Attribution 4.0 International (CC BY 4.0), as stated on solarsystemscope.com/textures. https://creativecommons.org/licenses/by/4.0/
- **Credit line:** Solar System Scope, CC BY 4.0
- **Retrieved:** 2026-12-22
- **What was changed** (Uranus: surface colour):
  - kept at its own size, 2048 x 1024
  - longitude already centred on 0°: not shifted
  - saved as JPEG at 2048 x 1024
- **Longitude system** (Uranus: surface colour): A featureless haze: longitude is not meaningful. Left edge of the source: -180°, stated by the publisher.
- **What was changed** (Neptune: surface colour):
  - kept at its own size, 2048 x 1024
  - longitude already centred on 0°: not shifted
  - recoloured from deep blue to a pale blue close to Uranus (after Irwin et al. 2024): the map's brightness detail is kept at 55% contrast, its colour is replaced
  - saved as JPEG at 2048 x 1024
- **Longitude system** (Neptune: surface colour): Cloud tops: nothing is fixed in longitude. Left edge of the source: -180°, stated by the publisher.

### Neptune (2K texture)

- **Used for:** Neptune: surface colour
- **Creator:** Solar System Scope (INOVE), from NASA Voyager 2 imagery
- **Address:** https://www.solarsystemscope.com/textures/
- **File:** https://www.solarsystemscope.com/textures/download/2k_neptune.jpg (0.2 MB, 2048 x 1024 pixels)
- **Licence or terms:** Creative Commons Attribution 4.0 International (CC BY 4.0), as stated on solarsystemscope.com/textures. https://creativecommons.org/licenses/by/4.0/
- **Credit line:** Solar System Scope, CC BY 4.0
- **Retrieved:** 2026-12-22
- **What was changed** (Neptune: surface colour):
  - kept at its own size, 2048 x 1024
  - longitude already centred on 0°: not shifted
  - recoloured from deep blue to a pale blue close to Uranus (after Irwin et al. 2024): the map's brightness detail is kept at 55% contrast, its colour is replaced
  - saved as JPEG at 2048 x 1024
- **Longitude system** (Neptune: surface colour): Cloud tops: nothing is fixed in longitude. Left edge of the source: -180°, stated by the publisher.

### Triton Voyager 2 Global Color Mosaic 600m

- **Used for:** Triton: surface colour
- **Creator:** Paul Schenk (Lunar and Planetary Institute), NASA / JPL; hosted by USGS Astrogeology Science Center
- **Address:** https://astrogeology.usgs.gov/search/map/triton_voyager_2_global_color_mosaic_600m
- **File:** https://planetarymaps.usgs.gov/mosaic/Triton_Voyager2_ClrMosaic_GlobalFill_600m.tif (300.0 MB, 14138 x 7069 pixels)
- **Licence or terms:** U.S. public domain (U.S. Geological Survey). https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits
- **Credit line:** NASA/JPL/Lunar and Planetary Institute/USGS (Voyager 2)
- **Retrieved:** 2026-12-22
- **What was changed** (Triton: surface colour):
  - resized from 14138 x 7069 to 8192 x 4096
  - longitude already centred on 0°: not shifted
  - gap fill: 33% of the globe has no data in the source and is shown as a smooth, featureless continuation of the surrounding terrain
  - colour muted: desaturated to 45% and balanced to a pale pinkish tan (the source uses Voyager's orange, green and violet-ultraviolet filters, which exaggerate colour)
  - saved as JPEG at 2048 x 1024, 4096 x 2048, 8192 x 4096
- **Longitude system** (Triton: surface colour): USGS GeoTIFF: planetocentric latitude, east-positive longitude, IAU body-fixed frame (the frame NAIF pck00011 describes); the longitude range is read from the file's own georeference. Triton keeps one face to Neptune; 0° is the sub-Neptune meridian. Left edge of the source: -180°, read from the GeoTIFF georeference (-180.00° to 180.02°).

### Pluto New Horizons LORRI - MVIC Global Mosaic 300m (July 2017)

- **Used for:** Pluto: surface colour
- **Creator:** NASA / Johns Hopkins University Applied Physics Laboratory / Southwest Research Institute; hosted by USGS Astrogeology Science Center
- **Address:** https://astrogeology.usgs.gov/search/map/pluto_new_horizons_lorri_mvic_global_mosaic_300m
- **File:** https://planetarymaps.usgs.gov/mosaic/Pluto_NewHorizons_Global_Mosaic_300m_Jul2017_8bit.tif (309.8 MB, 24888 x 12444 pixels)
- **Licence or terms:** U.S. public domain (U.S. Geological Survey). https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits
- **Credit line:** NASA/JHUAPL/SwRI/USGS (New Horizons)
- **Retrieved:** 2026-12-22
- **What was changed** (Pluto: surface colour):
  - detail: the greyscale mosaic resized from 24888 x 12444 to 8192 x 4096
  - colour: the colour map enlarged from 5926 x 2963 and combined with it (each pixel keeps the colour map's hue and takes the mosaic's brightness)
  - shifted in longitude so that 0° is at the centre (both sources run 0..360° east)
  - colour slightly muted (to 80%): the colour map uses blue, red and near-infrared filters
  - gap fill: 22% of the globe (the far south, in polar night in 2015) was never imaged and is shown as a smooth, featureless continuation
  - saved as JPEG at 2048 x 1024, 4096 x 2048, 8192 x 4096
- **Longitude system** (Pluto: surface colour): USGS GeoTIFF: planetocentric latitude, east-positive longitude, IAU body-fixed frame (the frame NAIF pck00011 describes); the longitude range is read from the file's own georeference. Pluto: the New Horizons / IAU 2015 convention (north by the right-hand rule, east-positive, 0° at the sub-Charon meridian), the same as pck00011. Left edge of the source: -0.002°, read from the GeoTIFF georeference (-0.00° to 360.00°).

### Pluto Color Map (PIA11707)

- **Used for:** Pluto: surface colour
- **Creator:** NASA / Johns Hopkins University Applied Physics Laboratory / Southwest Research Institute
- **Address:** https://science.nasa.gov/photojournal/pluto-color-map/
- **File:** https://assets.science.nasa.gov/content/dam/science/psd/photojournal/pia/pia11/pia11707/PIA11707.tif (30.7 MB, 5926 x 2963 pixels)
- **Licence or terms:** JPL image use policy, with NASA's media usage guidelines. https://www.jpl.nasa.gov/jpl-image-use-policy/
- **Credit line:** NASA/JHUAPL/SwRI (New Horizons)
- **Retrieved:** 2026-12-22
- **What was changed** (Pluto: surface colour):
  - detail: the greyscale mosaic resized from 24888 x 12444 to 8192 x 4096
  - colour: the colour map enlarged from 5926 x 2963 and combined with it (each pixel keeps the colour map's hue and takes the mosaic's brightness)
  - shifted in longitude so that 0° is at the centre (both sources run 0..360° east)
  - colour slightly muted (to 80%): the colour map uses blue, red and near-infrared filters
  - gap fill: 22% of the globe (the far south, in polar night in 2015) was never imaged and is shown as a smooth, featureless continuation
  - saved as JPEG at 2048 x 1024, 4096 x 2048, 8192 x 4096
- **Longitude system** (Pluto: surface colour): USGS GeoTIFF: planetocentric latitude, east-positive longitude, IAU body-fixed frame (the frame NAIF pck00011 describes); the longitude range is read from the file's own georeference. Pluto: the New Horizons / IAU 2015 convention (north by the right-hand rule, east-positive, 0° at the sub-Charon meridian), the same as pck00011. Left edge of the source: -0.002°, read from the GeoTIFF georeference (-0.00° to 360.00°).

### Charon New Horizons LORRI - MVIC Global Mosaic 300m (July 2017)

- **Used for:** Charon: surface colour
- **Creator:** NASA / Johns Hopkins University Applied Physics Laboratory / Southwest Research Institute; hosted by USGS Astrogeology Science Center
- **Address:** https://astrogeology.usgs.gov/search/map/charon_new_horizons_lorri_mvic_global_mosaic_300m
- **File:** https://planetarymaps.usgs.gov/mosaic/Charon_NewHorizons_Global_Mosaic_300m_Jul2017_8bit.tif (80.6 MB, 12693 x 6347 pixels)
- **Licence or terms:** U.S. public domain (U.S. Geological Survey). https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits
- **Credit line:** NASA/JHUAPL/SwRI/USGS (New Horizons)
- **Retrieved:** 2026-12-22
- **What was changed** (Charon: surface colour):
  - resized from 12693 x 6347 to 8192 x 4096
  - longitude already centred on 0°: not shifted
  - gap fill: 27% of the globe has no data in the source and is shown as a smooth, featureless continuation of the surrounding terrain
  - saved as JPEG at 2048 x 1024, 4096 x 2048, 8192 x 4096
- **Longitude system** (Charon: surface colour): USGS GeoTIFF: planetocentric latitude, east-positive longitude, IAU body-fixed frame (the frame NAIF pck00011 describes); the longitude range is read from the file's own georeference. Charon: the New Horizons / IAU 2015 convention, 0° at the sub-Pluto meridian. Left edge of the source: -180.014°, read from the GeoTIFF georeference (-180.01° to 180.01°).

### Ceres Dawn FC Global Mosaic 400m (DLR, October 2015)

- **Used for:** Ceres: surface colour
- **Creator:** NASA / JPL-Caltech / UCLA / MPS / DLR / IDA; hosted by USGS Astrogeology Science Center
- **Address:** https://astrogeology.usgs.gov/search/map/ceres_dawn_fc_global_mosaic_400m
- **File:** https://planetarymaps.usgs.gov/mosaic/Ceres_Dawn_FC_DLR_global_20ppd_Oct2015.tif (27.3 MB, 7383 x 3691 pixels)
- **Licence or terms:** U.S. public domain (U.S. Geological Survey). https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits
- **Credit line:** NASA/JPL-Caltech/UCLA/MPS/DLR/IDA (Dawn)
- **Retrieved:** 2026-12-22
- **What was changed** (Ceres: surface colour):
  - resized from 7383 x 3691 to 4096 x 2048
  - shifted in longitude so that 0° is at the centre (the source runs 0° to 360°)
  - gap fill: 0.4% of the globe has no data in the source and is shown as a smooth, featureless continuation of the surrounding terrain
  - saved as JPEG at 2048 x 1024, 4096 x 2048
- **Longitude system** (Ceres: surface colour): USGS GeoTIFF: planetocentric latitude, east-positive longitude, IAU body-fixed frame (the frame NAIF pck00011 describes); the longitude range is read from the file's own georeference. Ceres: IAU 2015, 0° defined by the small crater Kait. Left edge of the source: -0.006°, read from the GeoTIFF georeference (-0.01° to 360.01°).

### Vesta Dawn FC HAMO Global Mosaic 60m

- **Used for:** Vesta: surface colour
- **Creator:** NASA / JPL-Caltech / UCLA / MPS / DLR / IDA; hosted by USGS Astrogeology Science Center
- **Address:** https://astrogeology.usgs.gov/search/map/vesta_dawn_fc_hamo_global_mosaic_60m
- **File:** https://planetarymaps.usgs.gov/mosaic/Vesta_Dawn_FC_HAMO_Mosaic_Global_74ppd.tif (356.7 MB, 26704 x 13352 pixels)
- **Licence or terms:** U.S. public domain (U.S. Geological Survey). https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits
- **Credit line:** NASA/JPL-Caltech/UCLA/MPS/DLR/IDA (Dawn)
- **Retrieved:** 2026-12-22
- **What was changed** (Vesta: surface colour):
  - resized from 26704 x 13352 to 8192 x 4096
  - longitude already centred on 0°: not shifted
  - saved as JPEG at 2048 x 1024, 4096 x 2048, 8192 x 4096
- **Longitude system** (Vesta: surface colour): USGS GeoTIFF: planetocentric latitude, east-positive longitude, IAU body-fixed frame (the frame NAIF pck00011 describes); the longitude range is read from the file's own georeference. Vesta: the "Claudia double-prime" system adopted by the IAU (W0 = 285.39° in pck00011), which is 150° east of the Dawn team's own "Claudia" system; this mosaic is in the IAU system (the Gazetteer's coordinates match it). Left edge of the source: -180°, read from the GeoTIFF georeference (-180.00° to 180.00°).

### Sun (the "8K" download, which is 4096 x 2048)

- **Used for:** Sun: surface colour
- **Creator:** Solar System Scope (INOVE)
- **Address:** https://www.solarsystemscope.com/textures/
- **File:** https://www.solarsystemscope.com/textures/download/8k_sun.jpg (3.7 MB, 4096 x 2048 pixels)
- **Licence or terms:** Creative Commons Attribution 4.0 International (CC BY 4.0), as stated on solarsystemscope.com/textures. https://creativecommons.org/licenses/by/4.0/
- **Credit line:** Solar System Scope, CC BY 4.0
- **Retrieved:** 2026-12-22
- **What was changed** (Sun: surface colour):
  - kept at its own size, 4096 x 2048
  - longitude already centred on 0°: not shifted
  - saved as JPEG at 2048 x 1024, 4096 x 2048
- **Longitude system** (Sun: surface colour): No fixed features: orientation is not meaningful. Left edge of the source: -180°, stated by the publisher.

### Deep Star Maps 2020: Milky Way background without stars, celestial coordinates (milkyway_2020_8k.exr)

- **Used for:** Sky: Milky Way
- **Creator:** NASA/Goddard Space Flight Center Scientific Visualization Studio (Ernie Wright); Gaia DR2: ESA/Gaia/DPAC
- **Address:** https://svs.gsfc.nasa.gov/4851 (now https://science.nasa.gov/svs/deep-star-maps-2020)
- **File:** https://assets.science.nasa.gov/content/dam/science/cds/svs/a000000/a004800/a004851/milkyway_2020_8k.exr (137.3 MB)
- **Licence or terms:** NASA media usage guidelines (NASA Scientific Visualization Studio). https://www.nasa.gov/nasa-brand-center/images-and-media/
- **Credit line:** NASA/Goddard Space Flight Center Scientific Visualization Studio. Gaia DR2: ESA/Gaia/DPAC
- **Retrieved:** 2026-12-22
- **What was changed** (Sky: Milky Way):
  - decoded from OpenEXR (half-float, linear light)
  - tone-mapped to 8-bit sRGB: brightness x6, straight up to 80% and a soft shoulder above (only the densest star clouds and the cores of the Magellanic Clouds reach it)
  - mirrored left-right, so right ascension increases to the right (the source is drawn as seen from inside the sphere, RA increasing to the left); 0h stays at the centre
  - saved as JPEG at 2048 x 1024, 4096 x 2048, 8192 x 4096
- **Longitude system** (Sky: Milky Way): Equatorial (ICRF / J2000) right ascension and declination. The publisher draws RA increasing to the LEFT (the sky seen from inside) with 0h at the centre; the app's convention is RA increasing to the RIGHT, so the map is mirrored left-right. Left edge of the source: -180°, stated by the publisher: 0h right ascension at the centre.

## Terms of use

### U.S. public domain (U.S. Geological Survey)

https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits (read 2026-12-22)

The USGS states that data and information it authors or produces are in the U.S. public domain, and asks to be credited (for example "Credit: U.S. Geological Survey"). Its logo is a trademark and is not part of that. The catalogue record of each mosaic used here lists its access constraints as "public domain" or none, and its use constraints as none or "please cite authors". The mosaics were made by or for the USGS Astrogeology Science Center from NASA mission images, which fall under NASA's own guidelines below; the mission teams are credited with them.

### NASA media usage guidelines

https://www.nasa.gov/nasa-brand-center/images-and-media/ (read 2026-12-22)

NASA says its content is generally not copyrighted in the United States and may be used for educational and informational purposes, personal web pages included, without asking, provided NASA is credited as the source and nothing suggests that NASA endorses a product. The NASA insignia and logotype are protected and are not used here. Material on NASA pages that belongs to third parties keeps its own copyright.

### JPL image use policy, with NASA's media usage guidelines

https://www.jpl.nasa.gov/jpl-image-use-policy/ (read 2026-12-22)

JPL says images on its public sites may be used for any purpose without prior permission unless noted otherwise, with the credit line given in the caption (otherwise "Courtesy NASA/JPL-Caltech"), and without implying endorsement by Caltech, JPL or NASA; logos need separate approval. The Photojournal entries used here now live on science.nasa.gov, where NASA's guidelines above apply as well.

### NASA media usage guidelines (NASA Scientific Visualization Studio)

https://www.nasa.gov/nasa-brand-center/images-and-media/ (read 2026-12-22)

The Scientific Visualization Studio's pages (now under science.nasa.gov/svs) state no licence of their own and carry NASA's standard usage guidelines: not copyrighted, free to use with credit to NASA and the studio, no implied endorsement. The Moon kit's page notes that its maps are tuned for looks, not science.

### NASA Planetary Data System archive (NASA media usage guidelines; citation requested)

https://pds.nasa.gov/datastandards/citing/ (read 2026-12-22)

Mission data archived by NASA's Planetary Data System are NASA products, published for anyone to use under NASA's guidelines above; the PDS asks that the data set be cited. Citation: Smith, D., G. Neumann, R. E. Arvidson, E. A. Guinness and S. Slavney, Mars Global Surveyor Laser Altimeter Mission Experiment Gridded Data Record, NASA Planetary Data System, MGS-M-MOLA-5-MEGDR-L3-V1.0, 2003.

### Creative Commons Attribution 4.0 International (CC BY 4.0), as stated on solarsystemscope.com/textures

https://creativecommons.org/licenses/by/4.0/ (read 2026-12-22)

Solar System Scope offers its textures under CC BY 4.0: free to use, adapt and share for any purpose, commercial included, provided the source is credited, the licence is named and changes are indicated. The publisher says the textures are based on NASA imagery, tuned by hand, with unmapped areas filled by invented terrain, and labels its Ceres, Haumea, Makemake and Eris textures as fictional (those are not used).

## Orientation checks

The classic mistake with planetary maps is one that is mirrored east-west or turned by 180° of longitude, because sources disagree on both. Every processed map is therefore tested against named landmarks at their coordinates in the IAU / USGS Gazetteer (the number after a name is the Gazetteer's feature number). A landmark is "found" when its measurement reaches the value needed. A map passes only if every landmark is found where it should be **and** each wrong orientation (mirrored, turned 180°, both, upside down) loses at least one landmark. A map that fails is not packed into the full edition.

Measurements are differences on the processed map: brightness on a 0 to 255 scale (for height maps, the same scale of elevation), colour as a share of brightness, or the strength of the brightness step around a crater rim. "Largest wrong" is the largest value any wrong orientation gives for that landmark.

| Map | Landmark | Where (lat, east lon) | Measured | Needed | Largest wrong | Result |
|---|---|---|---|---|---|---|
| Mercury: surface colour | Caloris Planitia is brighter than the terrain around it (979) | 31.6°N 162.0°E (r 13°) | 48.8 | 25 | 3.20 | found |
| Mercury: surface colour | Kuiper crater is a bright ray centre (3140) | 11.3°S 328.7°E (r 1.5°) | 122.4 | 70 | 39.3 | found |
| Mercury: surface colour | Debussy crater is a bright ray centre (14647) | 34.0°S 12.5°E (r 2°) | 85.8 | 45 | 19.0 | found |
| Mercury: surface colour | **PASS** | | | | | mirrored: rejected by "Debussy crater is a bright ray centre"; turned 180°: rejected by "Kuiper crater is a bright ray centre"; mirrored and turned: rejected by "Kuiper crater is a bright ray centre"; upside down: rejected by "Kuiper crater is a bright ray centre" |
| Venus: radar surface | Maxwell Montes is radar-bright (3766) | 65.2°N 3.3°E (r 3.5°) | 55.5 | 40 | 28.9 | found |
| Venus: radar surface | Thetis Regio is radar-bright (5970) | 11.4°S 129.9°E (r 6°) | 31.6 | 20 | 11.5 | found |
| Venus: radar surface | Tellus Tessera is radar-bright (5909) | 42.6°N 76.8°E (r 6°) | 22.6 | 15 | 9.43 | found |
| Venus: radar surface | Beta Regio is radar-bright (721) | 25.3°N 282.8°E (r 6°) | 30.0 | 23 | 17.6 | found |
| Venus: radar surface | **PASS** | | | | | mirrored: rejected by "Beta Regio is radar-bright"; turned 180°: rejected by "Beta Regio is radar-bright"; mirrored and turned: rejected by "Maxwell Montes is radar-bright"; upside down: rejected by "Maxwell Montes is radar-bright" |
| Earth: surface colour | Libyan Desert is brighter than the mid-Atlantic | 24.0°N 25.0°E vs 24.0°N 320.0°E | 156.2 | 110 | 65.1 | found |
| Earth: surface colour | Greenland ice is brighter than the Taymyr tundra | 72.0°N 320.0°E vs 72.0°N 100.0°E | 199.6 | 100 | -10.2 | found |
| Earth: surface colour | Arabia is brighter than the Arabian Sea | 22.0°N 47.0°E vs 14.0°N 64.0°E | 143.9 | 70 | 19.3 | found |
| Earth: surface colour | **PASS** | | | | | mirrored: rejected by "Libyan Desert is brighter than the mid-Atlantic"; turned 180°: rejected by "Greenland ice is brighter than the Taymyr tundra"; mirrored and turned: rejected by "Greenland ice is brighter than the Taymyr tundra"; upside down: rejected by "Greenland ice is brighter than the Taymyr tundra" |
| Earth: city lights | Nile delta and Cairo are lit | 30.4°N 31.2°E (r 1.2°) | 115.1 | 55 | 8.73 | found |
| Earth: city lights | Tokyo is lit | 35.7°N 139.7°E (r 0.8°) | 105.9 | 50 | 0.2065 | found |
| Earth: city lights | São Paulo is lit | 23.5°S 313.4°E (r 0.8°) | 101.9 | 50 | 1.86 | found |
| Earth: city lights | the Ganges plain is lit, Tibet is dark | 27.0°N 80.0°E vs 34.0°N 88.0°E | 55.4 | 28 | 4.82 | found |
| Earth: city lights | **PASS** | | | | | mirrored: rejected by "Nile delta and Cairo are lit"; turned 180°: rejected by "Nile delta and Cairo are lit"; mirrored and turned: rejected by "Tokyo is lit"; upside down: rejected by "São Paulo is lit" |
| Earth: water mask | South Pacific is water, Australia is land | 25.0°S 226.0°E vs 25.0°S 134.0°E | 252.5 | 150 | 54.5 | found |
| Earth: water mask | mid-Atlantic is water, the Sahara is land | 22.0°N 320.0°E vs 22.0°N 10.0°E | 255.0 | 170 | 82.8 | found |
| Earth: water mask | Hudson Bay is water inside land | 60.0°N 274.5°E (r 3°) | 197.5 | 100 | 36.0 | found |
| Earth: water mask | the Arctic Ocean is water, Antarctica is land | 86.0°N 0.0°E vs 86.0°S 0.0°E | 255.0 | 150 | 255.0 | found |
| Earth: water mask | **PASS** | | | | | mirrored: rejected by "South Pacific is water, Australia is land"; turned 180°: rejected by "mid-Atlantic is water, the Sahara is land"; mirrored and turned: rejected by "South Pacific is water, Australia is land"; upside down: rejected by "the Arctic Ocean is water, Antarctica is land" |
| Moon: surface colour | Tycho is a bright ray centre (6163) | 43.3°S 348.8°E (r 1.6°) | 21.5 | 11 | -0.0342 | found |
| Moon: surface colour | Mare Crisium is dark (3671) | 16.2°N 59.1°E (r 6°) | 53.1 | 30 | 13.8 | found |
| Moon: surface colour | Aristarchus is bright (380) | 23.7°N 312.5°E (r 0.8°) | 81.4 | 45 | 22.5 | found |
| Moon: surface colour | **PASS** | | | | | mirrored: rejected by "Aristarchus is bright"; turned 180°: rejected by "Aristarchus is bright"; mirrored and turned: rejected by "Aristarchus is bright"; upside down: rejected by "Mare Crisium is dark" |
| Moon: heights | Mare Crisium is a low basin (3671) | 16.2°N 59.1°E (r 6°) | 30.2 | 16 | 6.60 | found |
| Moon: heights | Mare Orientale is a low basin (3685) | 19.9°S 265.3°E (r 4°) | 44.2 | 22 | 7.99 | found |
| Moon: heights | Tsiolkovskiy is a deep crater (6108) | 20.4°S 129.0°E (r 2°) | 37.0 | 18 | 1.77 | found |
| Moon: heights | **PASS** | | | | | mirrored: rejected by "Tsiolkovskiy is a deep crater"; turned 180°: rejected by "Mare Orientale is a low basin"; mirrored and turned: rejected by "Mare Orientale is a low basin"; upside down: rejected by "Mare Orientale is a low basin" |
| Mars: surface colour | Syrtis Major is dark (5795) | 9.9°N 70.0°E (r 6°) | 28.3 | 16 | 10.1 | found |
| Mars: surface colour | Acidalia Planitia is dark (38) | 49.8°N 339.3°E (r 8°) | 16.1 | 9 | 3.09 | found |
| Mars: surface colour | Mare Cimmerium is dark (3669) | 19.8°S 140.0°E (r 5°) | 14.3 | 8 | -0.6406 | found |
| Mars: surface colour | **PASS** | | | | | mirrored: rejected by "Acidalia Planitia is dark"; turned 180°: rejected by "Syrtis Major is dark"; mirrored and turned: rejected by "Syrtis Major is dark"; upside down: rejected by "Acidalia Planitia is dark" |
| Mars: heights | Olympus Mons stands high (4453) | 18.6°N 226.2°E (r 2°) | 155.6 | 80 | 1.65 | found |
| Mars: heights | Hellas Planitia is a deep basin (2432) | 42.4°S 70.5°E (r 8°) | 34.9 | 18 | 4.85 | found |
| Mars: heights | Elysium Mons stands high (1783) | 25.0°N 147.2°E (r 1.5°) | 59.1 | 30 | 3.46 | found |
| Mars: heights | **PASS** | | | | | mirrored: rejected by "Olympus Mons stands high"; turned 180°: rejected by "Olympus Mons stands high"; mirrored and turned: rejected by "Olympus Mons stands high"; upside down: rejected by "Olympus Mons stands high" |
| Jupiter: surface colour | Great Red Spot (20° S) is redder than the same place in the north | 20.0°S 310.0°E vs 20.0°N 310.0°E | 0.0912 | 0.045 | -0.0436 | found |
| Jupiter: surface colour | belt west of the Red Spot is more turbulent than east of it | 14.0°S 290.0°E vs 14.0°S 330.0°E | 2.67 | 1.3 | 0.3670 | found |
| Jupiter: surface colour | **PASS** | | | | | mirrored: rejected by "belt west of the Red Spot is more turbulent than east of it"; upside down: rejected by "belt west of the Red Spot is more turbulent than east of it" |
| Io: surface colour | Loki Patera is a dark lava lake (3459) | 13.0°N 51.2°E (r 1.6°) | 17.4 | 10 | 4.62 | found |
| Io: surface colour | Pele is ringed by red deposits (4638) | 18.7°S 104.7°E (r 17°) | 0.0542 | 0.025 | 0.0066 | found |
| Io: surface colour | Pele's centre is dark (4638) | 18.7°S 104.7°E (r 3°) | 49.2 | 25 | 8.51 | found |
| Io: surface colour | **PASS** | | | | | mirrored: rejected by "Pele's centre is dark"; turned 180°: rejected by "Pele's centre is dark"; mirrored and turned: rejected by "Pele's centre is dark"; upside down: rejected by "Pele's centre is dark" |
| Europa: surface colour | Pwyll is a bright ray centre (4878) | 25.2°S 88.6°E (r 4°) | 25.4 | 14 | 20.3 | found |
| Europa: surface colour | Tyre is a dark ringed spot (6170) | 33.6°N 213.4°E (r 2°) | 16.7 | 9 | 1.07 | found |
| Europa: surface colour | Castalia Macula is a dark spot (1048) | 1.6°S 134.3°E (r 0.7°) | 42.2 | 20 | 5.97 | found |
| Europa: surface colour | Thera Macula is a dark spot (5967) | 46.7°S 178.8°E (r 1.2°) | 37.3 | 20 | 7.93 | found |
| Europa: surface colour | **PASS** | | | | | mirrored: rejected by "Pwyll is a bright ray centre"; turned 180°: rejected by "Thera Macula is a dark spot"; mirrored and turned: rejected by "Thera Macula is a dark spot"; upside down: rejected by "Castalia Macula is a dark spot" |
| Ganymede: surface colour | Tros is a bright ray crater (6091) | 11.1°N 332.7°E (r 2.5°) | 40.9 | 20 | 3.26 | found |
| Ganymede: surface colour | Osiris is a bright ray crater (4509) | 38.0°S 193.7°E (r 3°) | 17.5 | 10 | 5.59 | found |
| Ganymede: surface colour | Cisti is a bright ray crater (1222) | 31.6°S 295.8°E (r 2°) | 55.0 | 30 | 15.0 | found |
| Ganymede: surface colour | Galileo Regio is darker than Uruk Sulcus (2076) | 3.4°N 200.0°E vs 40.0°N 225.0°E | 12.7 | 6 | -4.09 | found |
| Ganymede: surface colour | **PASS** | | | | | mirrored: rejected by "Osiris is a bright ray crater"; turned 180°: rejected by "Cisti is a bright ray crater"; mirrored and turned: rejected by "Cisti is a bright ray crater"; upside down: rejected by "Cisti is a bright ray crater" |
| Callisto: surface colour | Valhalla has a bright centre (6284) | 14.7°N 304.0°E (r 7°) | 19.9 | 10 | -2.32 | found |
| Callisto: surface colour | Asgard has a bright centre (420) | 32.2°N 220.1°E (r 4°) | 24.9 | 13 | 6.14 | found |
| Callisto: surface colour | Burr is a bright ray crater (927) | 42.7°N 225.5°E (r 1.5°) | 88.3 | 40 | 2.80 | found |
| Callisto: surface colour | Lofn is a bright crater (3451) | 56.5°S 337.7°E (r 4°) | 51.9 | 25 | -6.79 | found |
| Callisto: surface colour | **PASS** | | | | | mirrored: rejected by "Lofn is a bright crater"; turned 180°: rejected by "Burr is a bright ray crater"; mirrored and turned: rejected by "Burr is a bright ray crater"; upside down: rejected by "Burr is a bright ray crater" |
| Mimas: surface colour | Herschel's central peak is darker than the floor around it (2478) | 1.4°S 248.2°E (r 3°) | 23.6 | 12 | 17.1 | found |
| Mimas: surface colour | Melyodas crater has a dark floor (14445) | 74.9°S 282.8°E (r 4.05°) | 44.5 | 22 | 8.99 | found |
| Mimas: surface colour | Arthur crater has a bright floor (403) | 35.4°S 164.0°E (r 6.48°) | 12.9 | 6.5 | 0.8470 | found |
| Mimas: surface colour | **PASS** | | | | | mirrored: rejected by "Melyodas crater has a dark floor"; turned 180°: rejected by "Melyodas crater has a dark floor"; mirrored and turned: rejected by "Melyodas crater has a dark floor"; upside down: rejected by "Melyodas crater has a dark floor" |
| Enceladus: surface colour | Dunyazad crater has a dark centre (1669) | 41.5°N 158.0°E (r 0.6°) | 72.7 | 35 | 10.0 | found |
| Enceladus: surface colour | Shirin crater has a dark centre (14240) | 2.3°S 187.2°E (r 0.6°) | 75.8 | 38 | -2.13 | found |
| Enceladus: surface colour | Al-Haddar crater has a bright floor (14224) | 50.5°N 159.2°E (r 1.2°) | 46.6 | 23 | 4.06 | found |
| Enceladus: surface colour | the south polar terrain is bluer than the north pole | 80.0°S 0.0°E vs 80.0°N 0.0°E | 0.0085 | 0.004 | 0.0085 | found |
| Enceladus: surface colour | **PASS** | | | | | mirrored: rejected by "Shirin crater has a dark centre"; turned 180°: rejected by "Shirin crater has a dark centre"; mirrored and turned: rejected by "Shirin crater has a dark centre"; upside down: rejected by "Shirin crater has a dark centre" |
| Tethys: surface colour | Odysseus basin rim (4406) | 32.8°N 231.1°E (r 24°) | 6.98 | 3.5 | 1.59 | found |
| Tethys: surface colour | Melanthius crater rim (3811) | 58.5°S 167.4°E (r 13.5°) | 9.84 | 5.5 | 3.47 | found |
| Tethys: surface colour | Halius crater has a dark floor (14416) | 44.4°N 355.0°E (r 1.11°) | 36.8 | 18 | 9.61 | found |
| Tethys: surface colour | the trailing side (90° E) is darker than the leading side | 35.0°N 270.0°E vs 0.0°N 90.0°E | 54.1 | 27 | 54.1 | found |
| Tethys: surface colour | **PASS** | | | | | mirrored: rejected by "the trailing side (90° E) is darker than the leading side"; turned 180°: rejected by "the trailing side (90° E) is darker than the leading side"; mirrored and turned: rejected by "Halius crater has a dark floor"; upside down: rejected by "Halius crater has a dark floor" |
| Dione: surface colour | the trailing side (90° E) is darker than the leading side | 0.0°N 270.0°E vs 0.0°N 90.0°E | 77.8 | 39 | 77.8 | found |
| Dione: surface colour | Creusa is a bright ray crater (1331) | 49.2°N 283.7°E (r 3°) | 13.5 | 7 | 2.19 | found |
| Dione: surface colour | Cretheus crater has a dark centre (14346) | 43.4°S 271.5°E (r 0.6°) | 66.6 | 33 | 3.00 | found |
| Dione: surface colour | Sagaris crater rim (14367) | 4.9°N 255.8°E (r 2.7°) | 36.6 | 18 | 1.10 | found |
| Dione: surface colour | **PASS** | | | | | mirrored: rejected by "the trailing side (90° E) is darker than the leading side"; turned 180°: rejected by "the trailing side (90° E) is darker than the leading side"; mirrored and turned: rejected by "Cretheus crater has a dark centre"; upside down: rejected by "Cretheus crater has a dark centre" |
| Rhea: surface colour | the trailing side (90° E) is darker than the leading side | 0.0°N 270.0°E vs 0.0°N 90.0°E | 24.6 | 12 | 24.6 | found |
| Rhea: surface colour | Huracan crater has a dark centre (14669) | 53.2°N 171.5°E (r 0.6°) | 51.7 | 26 | 3.61 | found |
| Rhea: surface colour | Dangun crater rim (14663) | 7.2°N 152.0°E (r 2.91°) | 32.1 | 16 | 6.35 | found |
| Rhea: surface colour | Powehiwehi crater rim (14686) | 8.2°S 79.6°E (r 10.2°) | 14.0 | 7 | 1.64 | found |
| Rhea: surface colour | **PASS** | | | | | mirrored: rejected by "the trailing side (90° E) is darker than the leading side"; turned 180°: rejected by "the trailing side (90° E) is darker than the leading side"; mirrored and turned: rejected by "Huracan crater has a dark centre"; upside down: rejected by "Huracan crater has a dark centre" |
| Iapetus: surface colour | Cassini Regio (leading side, 270° E) is far darker than the trailing side | 0.0°N 90.0°E vs 0.0°N 270.0°E | 118.7 | 60 | 118.7 | found |
| Iapetus: surface colour | Garlon crater has a dark floor (14468) | 3.2°S 119.5°E (r 1.28°) | 59.1 | 30 | 1.05 | found |
| Iapetus: surface colour | Engelier basin rim (14463) | 40.5°S 95.3°E (r 19.7°) | 10.9 | 5.5 | 0.6840 | found |
| Iapetus: surface colour | **PASS** | | | | | mirrored: rejected by "Cassini Regio (leading side, 270° E) is far darker than the trailing side"; turned 180°: rejected by "Cassini Regio (leading side, 270° E) is far darker than the trailing side"; mirrored and turned: rejected by "Garlon crater has a dark floor"; upside down: rejected by "Garlon crater has a dark floor" |
| Neptune: surface colour | Great Dark Spot (Voyager 2, 1989) is in the south | 16.0°S 20.0°E (r 5°) | 23.5 | 12 | 3.98 | found |
| Neptune: surface colour | **PASS** | | | | | upside down: rejected by "Great Dark Spot (Voyager 2, 1989) is in the south" |
| Triton: surface colour | Viviane Macula is a dark spot (6418) | 31.0°S 36.5°E (r 0.8°) | 38.9 | 20 | 5.64 | found |
| Triton: surface colour | Doro Macula is a dark spot (1583) | 27.5°S 31.7°E (r 0.8°) | 25.4 | 13 | 0.4350 | found |
| Triton: surface colour | Namazu Macula is a dark spot (4125) | 25.5°S 14.0°E (r 0.8°) | 16.9 | 9 | 3.01 | found |
| Triton: surface colour | **PASS** | | | | | mirrored: rejected by "Namazu Macula is a dark spot"; turned 180°: rejected by "Doro Macula is a dark spot"; mirrored and turned: rejected by "Viviane Macula is a dark spot"; upside down: rejected by "Viviane Macula is a dark spot" |
| Pluto: surface colour | Sputnik Planitia is brighter than Belton Regio (15669) | 19.5°N 178.7°E vs 9.2°S 91.4°E | 120.5 | 45 | 98.7 | found |
| Pluto: surface colour | Sputnik Planitia's western shore: ice to the east, dark highlands to the west (15669) | 10.0°N 172.0°E vs 5.0°N 150.0°E | 108.5 | 55 | 93.5 | found |
| Pluto: surface colour | Oort crater rim (15961) | 7.9°N 92.1°E (r 2.97°) | 48.2 | 25 | 4.37 | found |
| Pluto: surface colour | Elliot crater has a bright floor (15681) | 12.0°N 138.9°E (r 1.62°) | 35.6 | 18 | 2.43 | found |
| Pluto: surface colour | **PASS** | | | | | mirrored: rejected by "Sputnik Planitia's western shore: ice to the east, dark highlands to the west"; turned 180°: rejected by "Sputnik Planitia's western shore: ice to the east, dark highlands to the west"; mirrored and turned: rejected by "Sputnik Planitia's western shore: ice to the east, dark highlands to the west"; upside down: rejected by "Oort crater rim" |
| Charon: surface colour | Kubrick Mons is a dark mountain in a moat (15736) | 3.6°N 30.8°E (r 1.32°) | 62.2 | 30 | 7.41 | found |
| Charon: surface colour | Butler Mons is bright (15735) | 9.5°S 38.7°E (r 3°) | 24.7 | 12 | -2.60 | found |
| Charon: surface colour | Dorothy basin rim (15738) | 58.5°N 40.6°E (r 12.34°) | 7.35 | 3.7 | 0.3954 | found |
| Charon: surface colour | **PASS** | | | | | mirrored: rejected by "Kubrick Mons is a dark mountain in a moat"; turned 180°: rejected by "Kubrick Mons is a dark mountain in a moat"; mirrored and turned: rejected by "Butler Mons is bright"; upside down: rejected by "Butler Mons is bright" |
| Ceres: surface colour | Cerealia Facula, the bright spot in Occator (15530) | 19.7°N 239.6°E (r 0.9°) | 112.7 | 50 | 12.3 | found |
| Ceres: surface colour | Haulani is a bright crater (15338) | 5.8°N 10.8°E (r 1.8°) | 37.4 | 22 | 11.6 | found |
| Ceres: surface colour | **PASS** | | | | | mirrored: rejected by "Cerealia Facula, the bright spot in Occator"; turned 180°: rejected by "Cerealia Facula, the bright spot in Occator"; mirrored and turned: rejected by "Cerealia Facula, the bright spot in Occator"; upside down: rejected by "Cerealia Facula, the bright spot in Occator" |
| Vesta: surface colour | Fundania crater rim (15209) | 57.6°N 285.0°E (r 3.19°) | 60.2 | 30 | 2.76 | found |
| Vesta: surface colour | Mamilia crater rim (15057) | 48.4°N 82.1°E (r 3.89°) | 49.9 | 25 | 3.95 | found |
| Vesta: surface colour | Bellicia crater rim (14875) | 37.7°N 197.8°E (r 4.55°) | 35.9 | 18 | -0.8157 | found |
| Vesta: surface colour | Paculla crater rim (15221) | 64.2°S 151.1°E (r 2.44°) | 37.8 | 19 | 3.78 | found |
| Vesta: surface colour | **PASS** | | | | | mirrored: rejected by "Fundania crater rim"; turned 180°: rejected by "Fundania crater rim"; mirrored and turned: rejected by "Fundania crater rim"; upside down: rejected by "Fundania crater rim" |
| Sky: Milky Way | the galactic centre (RA 266.4°, Dec -29.0°) is far brighter than the north galactic pole (RA 192.9°, Dec +27.1°) | 29.0°S 266.4°E vs 27.1°N 192.9°E | 140.8 | 70 | 150.6 | found |
| Sky: Milky Way | the Large Magellanic Cloud (RA 80.9°, Dec -69.8°) is a bright patch | 69.8°S 80.9°E (r 3°) | 62.6 | 30 | 2.72 | found |
| Sky: Milky Way | the Small Magellanic Cloud (RA 13.2°, Dec -72.8°) is a bright patch | 72.8°S 13.2°E (r 1.8°) | 47.4 | 23 | 8.08 | found |
| Sky: Milky Way | **PASS** | | | | | mirrored: rejected by "the galactic centre (RA 266.4°, Dec -29.0°) is far brighter than the north galactic pole (RA 192.9°, Dec +27.1°)"; turned 180°: rejected by "the galactic centre (RA 266.4°, Dec -29.0°) is far brighter than the north galactic pole (RA 192.9°, Dec +27.1°)"; mirrored and turned: rejected by "the Large Magellanic Cloud (RA 80.9°, Dec -69.8°) is a bright patch"; upside down: rejected by "the galactic centre (RA 266.4°, Dec -29.0°) is far brighter than the north galactic pole (RA 192.9°, Dec +27.1°)" |

Maps with nothing fixed to test, or only part of the test:

- **Sun: surface colour:** An illustrative texture with no fixed features: there is no right or wrong orientation.
- **Venus: surface colour:** Cloud tops only: the clouds circle Venus in about four days, so nothing has a fixed longitude. Used as published.
- **Earth: clouds:** One frozen cloud pattern, marked illustrative: clouds have no fixed place. Used as published (Greenwich at the centre, north up).
- **Jupiter: surface colour:** Nothing on Jupiter is fixed in longitude, so "turned by 180 degrees" has no meaning. What can be checked: the Great Red Spot is in the SOUTH (near 20° S; the published map shows it at 310° E), and the turbulent wake lies WEST of it, as in every north-up picture that is not mirrored.
- **Saturn: surface colour:** Saturn's bands look the same at every longitude and almost the same north and south, and nothing is fixed in longitude: no landmark exists. Used as published (north up).
- **Uranus: surface colour:** A featureless haze: no landmark exists. Used as published.
- **Neptune: surface colour:** Nothing on Neptune is fixed in longitude. What can be checked: the Great Dark Spot of 1989 is in the SOUTH (about 20° S).

### Saturn's rings

The ring map is a strip along radius. Its scale was measured from two sharp edges (B ring outer edge (Cassini Division inner edge) and A ring outer edge) and the other known features were then compared with it: 8.7233 km per pixel at 8K, inner edge of the strip 69555 km and outer edge 141016 km from Saturn's centre. Allowed error 400 km: **PASS**.

| Feature | Known radius (km) | Radius in the map (km) | Difference (km) | Located by |
|---|---|---|---|---|
| C ring inner edge | 74658 | 74671 | +13 | opacity first rises above the background |
| B ring inner edge | 92000 | 92195 | +195 | top of the ramp |
| B ring outer edge (Cassini Division inner edge) | 117580 | 117580 | 0 | steepest fall |
| A ring inner edge (Cassini Division outer edge) | 122170 | 122136 | -34 | top of the ramp |
| Encke Gap centre | 133589 | 133575 | -14 | middle of the gap |
| A ring outer edge | 136775 | 136775 | 0 | steepest fall |

## Considered and not used

- **Solar System Scope textures of Ceres, Haumea, Makemake and Eris:** the publisher labels them fictional. Ceres comes from the Dawn mosaic instead; the others have never been mapped and are drawn with generated, illustrative surfaces.
- **Solar System Scope textures of Mercury, Venus surface, Earth (day and night), the Moon and Mars:** the brief's fallbacks; not needed, because every first-choice source for those worlds was available. Their unmapped areas are filled with invented terrain.
- **Titan:** no map is needed from orbit: the surface is hidden under orange haze.
- **USGS enhanced-colour Mercury mosaic:** more strongly exaggerated than the three-filter mosaic that was used (and muted).
- **Mars Viking colour mosaic at 232 m per pixel (12.7 GB) and the 463 m MOLA elevation grid (2.1 GB):** the 925 m mosaic already has more detail than the 8K map can hold, and the 16-pixel-per-degree MOLA grid is enough for a 4K height map.
- **NASA CGI Moon Kit 2025 colour map (16-bit) and the 64-pixel-per-degree lunar elevation grid:** the kit's 8K colour map and 16-pixel-per-degree grid fill the 8K colour and 4K height levels; the larger files would add download size without adding detail at these levels.
- **USGS colour-shaded relief maps of Ceres and Vesta:** their colours encode height, not what the surface looks like.
- **Deep Star Maps star map with all stars:** the app draws the bright stars itself as sharp points; the Milky Way layer without the bright catalogue stars was used.
- **USGS Ceres mosaic at 59 pixels per degree:** published only as an ISIS cube; the 400 m GeoTIFF (7383 pixels wide) fills the 2K and 4K levels, which is enough for a world this small.
