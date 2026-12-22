// How each map of the full edition is made from its downloaded original (brief task 1.2 and section 7).
//
// A RECIPE turns one or more originals into ONE raster in the map convention (lib/convention.mjs) at the largest
// level the source can honestly fill. build.mjs then writes the 2K / 4K / 8K working copies, runs the landmark
// checks (landmark-table.mjs) and writes the reports and docs/MAP-CREDITS.md.
//
// Each recipe:
//   body, layer   the app's body id and the layer name (key = <body>-<layer>-<2k|4k|8k>)
//   rev           bump when the processing changes, so `npm run maps` knows a working copy is stale
//   sources       ids from sources.mjs (the first is the main one; all are credited)
//   system        the longitude system of the source, and why it matches the app's rotation data (NAIF pck00011)
//   make(ctx)     -> { img, levels, meta, changes, geo }
//       meta:    { credit, illustrative, note?, ...extra manifest fields }
//       changes: what was done to the original, in plain words (goes into MAP-CREDITS.md)
//
// GROUND RULE 2: anything that is not a real observation is flagged. `illustrative: true` marks a layer whose
// content is invented, frozen or re-coloured by judgement as a whole; a `note` says exactly what in it is not real.
import { readFileSync } from 'node:fs';
import parseExr from 'parse-exr';
import sharp from 'sharp';
import { LEVELS, honestLevels, rollForLonLeft } from './lib/convention.mjs';
import { readRaster, resizeRaster, desaturate, tint, greyToRgb, rgbToGrey, meanColor, clamp8 } from './lib/raster.mjs';
import { fillGaps } from './lib/fill.mjs';
import { rollGrid, resampleGrid, gridRange, gridToBytes, tidyRange } from './lib/height.mjs';
import { sourceById } from './sources.mjs';

const creditOf = (id) => sourceById(id).credit;
const pct = (f) => (f >= 0.1 ? `${Math.round(f * 100)}%` : f >= 0.001 ? `${(f * 100).toFixed(1)}%` : 'less than 0.1%');

/** Scale the channels so the map's mean colour has the given R:G:B ratio (mean brightness unchanged). */
function balanceTo(img, ratio) {
  const m = meanColor(img, { skipBlack: true });
  const y = 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2];
  const ry = 0.2126 * ratio[0] + 0.7152 * ratio[1] + 0.0722 * ratio[2];
  return tint(img, [0, 1, 2].map((c) => (y * ratio[c]) / ry / Math.max(1, m[c])));
}

const IAU = {
  usgs: 'USGS GeoTIFF: planetocentric latitude, east-positive longitude, IAU body-fixed frame (the frame NAIF pck00011 describes); the longitude range is read from the file\'s own georeference.',
  westLabel: 'The product\'s PDS label counts longitude WESTWARD (POSITIVE_LONGITUDE_DIRECTION = WEST), from the larger west longitude at the left edge down to the smaller at the right: that is the same picture as east longitude increasing to the right, seen from outside, so the image is NOT mirrored (confirmed by the landmarks).',
  cassini: 'Simple cylindrical map with 0° at the left edge and 180° at the centre, drawn as seen from outside (east to the right), in the IAU Saturn-moon frames; the publisher labels it in west longitude, which counts leftwards on such a map.',
};

// ------------------------------------------------------------------------------------------------ generic makers

/** A USGS (or similar) global colour mosaic: read, bring to the convention, optionally fill gaps. */
async function mosaic(ctx, id, o = {}) {
  const src = await ctx.loadConvention(id, { channels: o.channels ?? 3, lonLeft: o.lonLeft, maxTag: o.maxTag });
  let img = src.img;
  if (img.ch === 1) img = greyToRgb(img);
  const changes = [src.srcW === img.w && src.srcH === img.h ? `kept at its own size, ${img.w} x ${img.h}` : `resized from ${src.srcW} x ${src.srcH} to ${img.w} x ${img.h}`];
  if (src.roll) changes.push(`shifted in longitude so that 0° is at the centre (the source runs ${src.range})`);
  else changes.push('longitude already centred on 0°: not shifted');
  let coverage = 1;
  if (o.fill) {
    const r = fillGaps(img, o.fill === true ? {} : o.fill);
    coverage = 1 - r.fraction;
    if (r.fraction > 0.0005) changes.push(`gap fill: ${pct(r.fraction)} of the globe has no data in the source and is shown as a smooth, featureless continuation of the surrounding terrain`);
  }
  return { img, levels: src.levels, changes, geo: src.geo, coverage };
}

const cassiniMoon = (body, keep, warm, lm) => ({
  body, layer: 'color', rev: 1, sources: [`${body}-cassini`], system: IAU.cassini,
  async make(ctx) {
    const r = await mosaic(ctx, `${body}-cassini`, { lonLeft: 0 });
    desaturate(r.img, keep);
    balanceTo(r.img, warm);
    r.changes.push(`desaturated to ${pct(keep)} of the source's colour (the source combines infrared, green and ultraviolet images, a wider range than the eye sees) and balanced to a near-neutral ice white`);
    return { ...r, meta: { credit: creditOf(`${body}-cassini`), illustrative: false,
      note: 'Colour muted from an infrared-green-ultraviolet composite: the faint tints are a guide, not what the eye would see. Brightness includes the shading of the original photographs.' } };
  },
  ...lm,
});

// ------------------------------------------------------------------------------------------------ the recipes

export const RECIPES = [
  // ---------------------------------------------------------------- Sun
  // No map. The only wrap-around Sun texture is an artist's impression; drawn on the disc it looked like marble,
  // not like any photograph of the Sun in white light. sun.js draws limb darkening by the measured law and a few
  // generated sunspots instead (marked illustrative). See docs/BUILD-LOG.md, Gate 1.

  // ---------------------------------------------------------------- Mercury
  { body: 'mercury', layer: 'color', rev: 1, sources: ['mercury-usgs-md3'], system: `${IAU.usgs} Mercury: 0° is defined by the crater Hun Kal at 20° W (IAU 2015).`,
    async make(ctx) {
      const r = await mosaic(ctx, 'mercury-usgs-md3', { fill: { minAreaDeg2: 20 } });
      desaturate(r.img, 0.3);
      balanceTo(r.img, [1.045, 1.0, 0.94]);
      r.changes.push('colour muted: desaturated to 30% and balanced to a warm grey (the source maps 1000, 750 and 430 nm to red, green and blue, which exaggerates Mercury\'s colour)');
      return { ...r, meta: { credit: creditOf('mercury-usgs-md3'), illustrative: false, coverage: +r.coverage.toFixed(4),
        note: 'Colour muted from an enhanced three-filter mosaic (1000/750/430 nm): Mercury is really a nearly uniform grey-brown.' } };
    } },

  // ---------------------------------------------------------------- Venus
  { body: 'venus', layer: 'color', rev: 1, sources: ['venus-sss-atmosphere'], system: 'Cloud tops: no fixed features (the clouds circle the planet in about four days), so longitude is not meaningful.',
    async make(ctx) {
      const r = await mosaic(ctx, 'venus-sss-atmosphere', { lonLeft: -180 });
      return { ...r, meta: { credit: creditOf('venus-sss-atmosphere'), illustrative: true,
        note: 'The cloud tops, which is what the eye sees. The pattern is one frozen, artist-tuned moment: the real clouds circle the planet in about four days.' } };
    } },
  { body: 'venus', layer: 'radar', rev: 1, sources: ['venus-usgs-magellan'], system: `${IAU.usgs} Venus: 0° passes through the central peak of the crater Ariadne (IAU).`,
    async make(ctx) {
      const r = await mosaic(ctx, 'venus-usgs-magellan');
      return { ...r, meta: { credit: creditOf('venus-usgs-magellan'), illustrative: false,
        note: 'The surface as radar sees it through the clouds: brightness is radar roughness, not visible light, and the orange colour is a convention taken from the Venera landers\' pictures. Gaps in Magellan\'s coverage were filled by the USGS with older, coarser radar data.' } };
    } },

  // ---------------------------------------------------------------- Earth
  { body: 'earth', layer: 'color', rev: 1, sources: ['earth-bmng'], system: 'Geographic latitude and longitude (WGS84), Greenwich at the centre: the frame of the app\'s Earth rotation.',
    async make(ctx) {
      const r = await mosaic(ctx, 'earth-bmng', { lonLeft: -180 });
      return { ...r, meta: { credit: creditOf('earth-bmng'), illustrative: false,
        note: 'A cloud-free composite of one month (August 2004): snow, sea ice and vegetation are that month\'s, whatever the story date. The sea is drawn with shaded sea-floor relief, which the eye would not see.' } };
    } },
  { body: 'earth', layer: 'night', rev: 1, sources: ['earth-blackmarble'], system: 'Geographic latitude and longitude (WGS84), Greenwich at the centre.',
    async make(ctx) {
      // The Black Marble colour map shows lights over a dim blue-grey picture of the land. Only the lights belong on
      // the night side, so the land is removed: the background has blue > 1.7 x red everywhere, lights are near-white.
      const file = ctx.path('earth-blackmarble');
      const full = await readRaster(file, { channels: 3 });
      const lights = new Uint8Array(full.w * full.h);
      for (let i = 0, k = 0; i < lights.length; i++, k += 3) {
        const L = (1.7 * full.data[k] - full.data[k + 2]) / 0.77 - 6;
        lights[i] = L <= 0 ? 0 : L >= 249 ? 255 : Math.round((L * 255) / 249);
      }
      const levels = honestLevels(full.w);
      const top = levels.at(-1);
      const small = await resizeRaster({ data: lights, w: full.w, h: full.h, ch: 1 }, top.w, top.h, { linearLight: true });
      const img = { data: new Uint8Array(top.w * top.h * 3), w: top.w, h: top.h, ch: 3 };
      for (let i = 0, k = 0; i < small.data.length; i++, k += 3) {
        const v = small.data[i];
        img.data[k] = v; img.data[k + 1] = clamp8(v * 0.96); img.data[k + 2] = clamp8(v * 0.86);
      }
      return { img, levels, geo: { lonLeft: -180, how: 'stated by the publisher (Greenwich at the centre)' },
        changes: [`resized from ${full.w} x ${full.h} to ${img.w} x ${img.h} (averaged in linear light, so small towns do not fade)`,
          'longitude already centred on 0°: not shifted',
          'the dim picture of land, ice and sea behind the lights was removed (lights kept where red > blue / 1.7), leaving lights on black',
          'lights given one warm-white colour (the satellite sensor is monochrome; NASA\'s original tint is similar)'],
        meta: { credit: creditOf('earth-blackmarble'), illustrative: false,
          note: 'City lights as measured in 2016, whatever the story date. The satellite sensor sees no colour: the warm white is a rendering choice.' } };
    } },
  { body: 'earth', layer: 'clouds', rev: 1, sources: ['earth-sss-clouds'], system: 'Geographic; clouds move, so longitude only matters for looks.',
    async make(ctx) {
      const src = await ctx.loadConvention('earth-sss-clouds', { channels: 1, lonLeft: -180 });
      return { img: src.img, levels: src.levels, geo: src.geo,
        changes: [`resized from ${src.srcW} x ${src.srcH} to ${src.img.w} x ${src.img.h}`, 'converted to one grey channel (brightness = cloud cover)', 'longitude already centred on 0°: not shifted'],
        meta: { credit: creditOf('earth-sss-clouds'), illustrative: true,
          note: 'One fixed cloud pattern (a real day\'s weather, from NASA Blue Marble imagery): it does not change with the story date.' } };
    } },
  { body: 'earth', layer: 'spec', rev: 1, sources: ['earth-sss-specular'], system: 'Geographic latitude and longitude, Greenwich at the centre.',
    async make(ctx) {
      const src = await ctx.loadConvention('earth-sss-specular', { channels: 1, lonLeft: -180 });
      // white must mean water: test the open Pacific, turn the map over if the source ever changes its sense
      const at = (lon, lat) => src.img.data[Math.floor(((90 - lat) / 180) * src.img.h) * src.img.w + Math.floor(((lon + 180) / 360) * src.img.w)];
      const changes = [`resized from ${src.srcW} x ${src.srcH} to ${src.img.w} x ${src.img.h}`, 'converted to one grey channel (white = water)', 'longitude already centred on 0°: not shifted'];
      if (at(-150, 0) < 128) { for (let i = 0; i < src.img.data.length; i++) src.img.data[i] = 255 - src.img.data[i]; changes.push('inverted so that white means water'); }
      return { img: src.img, levels: src.levels, geo: src.geo, changes,
        meta: { credit: creditOf('earth-sss-specular'), illustrative: false, note: 'Water mask (white = sea and lakes) used for sun-glint. Ice shelves count as land.' } };
    } },

  // ---------------------------------------------------------------- Moon
  { body: 'moon', layer: 'color', rev: 1, sources: ['moon-svs-color'],
    system: 'Mean-Earth / polar-axis (ME) lunar frame, 0° at the centre of the near side, east-positive: the publisher states "centered on 0° longitude". The IAU rotation series in pck00011, which the app uses, approximates this same frame to a few hundred metres on the surface (under 0.01°).',
    async make(ctx) {
      const r = await mosaic(ctx, 'moon-svs-color', { lonLeft: -180 });
      return { ...r, meta: { credit: creditOf('moon-svs-color'), illustrative: false,
        note: 'Lunar Reconnaissance Orbiter camera mosaic, lit evenly (no shadows of its own). Near the poles, where the Sun never climbs high, the publisher filled the map with shaded relief computed from laser altimetry.' } };
    } },
  { body: 'moon', layer: 'height', rev: 1, sources: ['moon-svs-ldem16'],
    system: 'Same frame as the Moon colour map (the two are published as a registered pair). Heights are kilometres above a sphere of radius 1737.4 km.',
    async make(ctx) {
      const file = ctx.path('moon-svs-ldem16');
      const { data, info } = await sharp(file, { limitInputPixels: false }).extractChannel(0).raw({ depth: 'float' }).toBuffer({ resolveWithObject: true });
      const grid = new Float32Array(data.buffer, data.byteOffset, info.width * info.height);
      return heightLayer(grid, info.width, info.height, { lonLeft: -180, how: 'stated by the publisher (0° at the centre)' }, 'moon-svs-ldem16',
        'Elevation from the LRO laser altimeter (LOLA), 16 samples per degree, stored in 256 steps.', 1737.4);
    } },

  // ---------------------------------------------------------------- Mars
  { body: 'mars', layer: 'color', rev: 1, sources: ['mars-usgs-viking'],
    system: `${IAU.usgs} Mars: IAU 2000 areocentric, east-positive (the MDIM 2.1 control network, 0° through the crater Airy-0).`,
    async make(ctx) {
      const r = await mosaic(ctx, 'mars-usgs-viking');
      return { ...r, meta: { credit: creditOf('mars-usgs-viking'), illustrative: false,
        note: 'Viking Orbiter mosaic from the late 1970s, coloured from Viking\'s own colour images. Dust storms repaint Mars\'s dark markings from year to year; the polar caps are shown at one season.' } };
    } },
  { body: 'mars', layer: 'height', rev: 1, sources: ['mars-mola-megdr16'],
    system: 'MOLA gridded record: IAU 2000 areocentric latitude, east longitude 0..360 from the left edge (stated in the PDS label megt90n000eb.lbl). Heights are metres above the Mars areoid.',
    async make(ctx) {
      const buf = readFileSync(ctx.path('mars-mola-megdr16'));
      const W = 5760, H = 2880;
      if (buf.length !== W * H * 2) throw new Error(`MOLA grid: expected ${W * H * 2} bytes, found ${buf.length}`);
      const grid = new Float32Array(W * H);
      for (let i = 0; i < grid.length; i++) grid[i] = buf.readInt16BE(i * 2) / 1000;
      return heightLayer(grid, W, H, { lonLeft: 0, how: 'stated in the PDS label (WESTERNMOST_LONGITUDE = 0, EASTERNMOST_LONGITUDE = 360)' }, 'mars-mola-megdr16',
        'Elevation from the Mars Global Surveyor laser altimeter (MOLA), 16 samples per degree, stored in 256 steps.', 3396.19);
    } },

  // ---------------------------------------------------------------- Jupiter and its moons
  { body: 'jupiter', layer: 'color', rev: 1, sources: ['jupiter-sss'],
    system: 'Cloud tops: nothing is fixed in longitude (the app\'s Jupiter frame is System III, the magnetic field\'s rotation; the clouds drift through it). North is up and the map is not mirrored.',
    async make(ctx) {
      const r = await mosaic(ctx, 'jupiter-sss', { lonLeft: -180 });
      return { ...r, meta: { credit: creditOf('jupiter-sss'), illustrative: true,
        note: 'Real cloud bands from spacecraft imagery, frozen at one moment and artist-tuned. The belts change over the years and the Great Red Spot drifts in longitude, so where the Spot sits on any story date is not real.' } };
    } },
  { body: 'io', layer: 'color', rev: 1, sources: ['io-usgs'], system: `${IAU.usgs} ${IAU.westLabel} Io keeps one face to Jupiter; 0° is the sub-Jupiter meridian.`,
    async make(ctx) {
      const r = await mosaic(ctx, 'io-usgs', { fill: { minAreaDeg2: 20 } });
      return { ...r, meta: { credit: creditOf('io-usgs'), illustrative: false, coverage: +r.coverage.toFixed(4),
        note: 'Galileo and Voyager mosaic (1979-2001). Colour comes from near-infrared, green and violet filters: a little stronger than the eye would see. Io\'s eruptions repaint its surface within years; the polar regions were only seen at low resolution.' } };
    } },
  { body: 'europa', layer: 'color', rev: 1, sources: ['europa-usgs'], system: `${IAU.usgs} ${IAU.westLabel} Europa: 0° is the sub-Jupiter meridian, fixed by the crater Cilix at 182° W.`,
    async make(ctx) {
      const r = await mosaic(ctx, 'europa-usgs', { channels: 1, fill: { minAreaDeg2: 20 } });
      tint(r.img, [1.0, 0.975, 0.925]);
      r.changes.push('the greyscale mosaic was given one uniform, faint warm tint (red 1.0, green 0.975, blue 0.925)');
      return { ...r, meta: { credit: creditOf('europa-usgs'), illustrative: false, coverage: +r.coverage.toFixed(4),
        note: 'A greyscale mosaic with one uniform faint warm tint: Europa\'s real colour differences (a browner trailing side) are not shown. Sharpness varies a great deal from place to place, because few areas were imaged close up.' } };
    } },
  { body: 'ganymede', layer: 'color', rev: 1, sources: ['ganymede-usgs'], system: `${IAU.usgs} The label is east-positive, 0° to 360°. Ganymede: 0° is the sub-Jupiter meridian, fixed by the crater Anat at 128° W.`,
    async make(ctx) {
      const r = await mosaic(ctx, 'ganymede-usgs', { fill: { minAreaDeg2: 20 } });
      return { ...r, meta: { credit: creditOf('ganymede-usgs'), illustrative: false, coverage: +r.coverage.toFixed(4),
        note: 'Voyager and Galileo colour mosaic. Patches of different sharpness and tone are joins between images taken years apart, not real features.' } };
    } },
  { body: 'callisto', layer: 'color', rev: 1, sources: ['callisto-usgs'], system: `${IAU.usgs} ${IAU.westLabel} Callisto: 0° is the sub-Jupiter meridian, fixed by the crater Saga at 326° W.`,
    async make(ctx) {
      const r = await mosaic(ctx, 'callisto-usgs', { channels: 1, fill: { minAreaDeg2: 20 } });
      tint(r.img, [1.0, 0.965, 0.915]);
      r.changes.push('the greyscale mosaic was given one uniform, faint brown tint (red 1.0, green 0.965, blue 0.915)');
      return { ...r, meta: { credit: creditOf('callisto-usgs'), illustrative: false, coverage: +r.coverage.toFixed(4),
        note: 'A greyscale mosaic with one uniform faint brown tint. Patches of different sharpness and brightness are joins between images, not real features.' } };
    } },

  // ---------------------------------------------------------------- Saturn, rings and moons
  { body: 'saturn', layer: 'color', rev: 1, sources: ['saturn-sss'],
    system: 'Cloud tops: the bands are nearly the same at every longitude, and nothing is fixed in longitude (the app\'s Saturn frame is System III).',
    async make(ctx) {
      const r = await mosaic(ctx, 'saturn-sss', { lonLeft: -180 });
      return { ...r, meta: { credit: creditOf('saturn-sss'), illustrative: true,
        note: 'Real cloud bands from Cassini imagery, frozen at one moment and artist-tuned. Saturn\'s storms and the seasonal tint of each hemisphere change over the years.' } };
    } },
  { body: 'saturn', layer: 'rings', rev: 2, sources: ['saturn-rings-sss'], system: 'A strip along radius, linear in distance from Saturn\'s centre; checked against the known ring edges (see the ring table).',
    async make(ctx) { return ringStrip(ctx); } },
  cassiniMoon('mimas', 0.2, [1.01, 1.0, 0.975]),
  cassiniMoon('enceladus', 0.15, [1.0, 1.0, 0.99]),
  cassiniMoon('tethys', 0.2, [1.01, 1.0, 0.975]),
  cassiniMoon('dione', 0.2, [1.01, 1.0, 0.975]),
  cassiniMoon('rhea', 0.2, [1.01, 1.0, 0.975]),
  cassiniMoon('iapetus', 0.3, [1.02, 1.0, 0.96]),

  // ---------------------------------------------------------------- Uranus, Neptune, Triton
  { body: 'uranus', layer: 'color', rev: 1, sources: ['uranus-sss'], system: 'A featureless haze: longitude is not meaningful.',
    async make(ctx) {
      const r = await mosaic(ctx, 'uranus-sss', { lonLeft: -180 });
      return { ...r, meta: { credit: creditOf('uranus-sss'), illustrative: true,
        note: 'Uranus\'s smooth blue-green haze as an artist-tuned texture: the faint banding is generic, not the weather of any date.' } };
    } },
  { body: 'neptune', layer: 'color', rev: 1, sources: ['neptune-sss', 'uranus-sss'], system: 'Cloud tops: nothing is fixed in longitude.',
    async make(ctx) {
      const r = await mosaic(ctx, 'neptune-sss', { lonLeft: -180 });
      // Neptune's deep "Voyager blue" came from contrast-stretched, colour-enhanced pictures. Re-balanced true-colour
      // work (Irwin et al. 2024, MNRAS 527, 11521) shows a pale greenish blue, only slightly bluer than Uranus.
      let base = [163, 207, 221];
      try { const u = await readRaster(ctx.path('uranus-sss'), { width: 512, height: 256 }); const m = meanColor(u); base = [m[0] * 0.90, m[1] * 0.945, m[2] * 1.0]; } catch { /* Uranus map missing: use the constant */ }
      const grey = rgbToGrey(r.img);
      let mean = 0; for (let i = 0; i < grey.data.length; i += 16) mean += grey.data[i]; mean /= Math.ceil(grey.data.length / 16);
      for (let i = 0, k = 0; i < grey.data.length; i++, k += 3) {
        const f = 1 + 0.55 * (grey.data[i] / mean - 1); // keep the cloud detail at about half its (enhanced) contrast
        r.img.data[k] = clamp8(base[0] * f); r.img.data[k + 1] = clamp8(base[1] * f); r.img.data[k + 2] = clamp8(base[2] * f);
      }
      r.changes.push('recoloured from deep blue to a pale blue close to Uranus (after Irwin et al. 2024): the map\'s brightness detail is kept at 55% contrast, its colour is replaced');
      return { ...r, meta: { credit: creditOf('neptune-sss'), illustrative: true,
        note: 'Recoloured: Neptune is really a pale blue close to Uranus, not the deep blue of the enhanced Voyager pictures, and the exact shade here is a judgement. The cloud features, including the Great Dark Spot, are Voyager 2\'s from 1989; that spot has since vanished.' } };
    } },
  { body: 'triton', layer: 'color', rev: 1, sources: ['triton-usgs'], system: `${IAU.usgs} Triton keeps one face to Neptune; 0° is the sub-Neptune meridian.`,
    async make(ctx) {
      const r = await mosaic(ctx, 'triton-usgs', { fill: { minAreaDeg2: 30, grow: 2 } });
      desaturate(r.img, 0.45);
      balanceTo(r.img, [1.05, 1.0, 0.955]);
      r.changes.push('colour muted: desaturated to 45% and balanced to a pale pinkish tan (the source uses Voyager\'s orange, green and violet-ultraviolet filters, which exaggerate colour)');
      return { ...r, meta: { credit: creditOf('triton-usgs'), illustrative: false, coverage: +r.coverage.toFixed(4),
        note: `Voyager 2 saw only part of Triton, in 1989: ${pct(1 - r.coverage)} of the globe (the northern lands, then in polar night) was never imaged and is shown as a smooth, featureless fill, not data. Colour is muted from an enhanced filter combination.` } };
    } },

  // ---------------------------------------------------------------- Pluto and Charon
  { body: 'pluto', layer: 'color', rev: 2, sources: ['pluto-usgs', 'pluto-nasa-color'],
    system: `${IAU.usgs} Pluto: the New Horizons / IAU 2015 convention (north by the right-hand rule, east-positive, 0° at the sub-Charon meridian), the same as pck00011.`,
    async make(ctx) {
      // sharp detail from the 300 m greyscale mosaic, colour from NASA's MVIC colour map (registered to it within a pixel)
      const pan = await ctx.loadConvention('pluto-usgs', { channels: 1 });
      const { w, h } = pan.img;
      const col = await ctx.loadConvention('pluto-nasa-color', { channels: 3, lonLeft: 0, forceSize: { w, h } });
      const out = new Uint8Array(w * h * 3);
      // match the grey mosaic's brightness to the colour map's (least squares over places both have)
      let sx = 0, sy = 0, sxx = 0, sxy = 0, n = 0;
      for (let i = 0; i < w * h; i += 7) {
        const p = pan.img.data[i], k = i * 3, yc = 0.2126 * col.img.data[k] + 0.7152 * col.img.data[k + 1] + 0.0722 * col.img.data[k + 2];
        if (p < 4 || yc < 4) continue;
        sx += p; sy += yc; sxx += p * p; sxy += p * yc; n++;
      }
      const gain = (n * sxy - sx * sy) / (n * sxx - sx * sx), offset = (sy - gain * sx) / n;
      for (let i = 0, k = 0; i < w * h; i++, k += 3) {
        const p = pan.img.data[i];
        const r = col.img.data[k], g = col.img.data[k + 1], b = col.img.data[k + 2];
        const yc = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if (yc < 4) { const v = p < 4 ? 0 : clamp8(gain * p + offset); out[k] = out[k + 1] = out[k + 2] = v; continue; } // no colour: grey (or gap)
        if (p < 4) { out[k] = r; out[k + 1] = g; out[k + 2] = b; continue; }                                             // colour only
        const f = Math.min(2.2, Math.max(0.45, (gain * p + offset) / yc));
        out[k] = clamp8(r * f); out[k + 1] = clamp8(g * f); out[k + 2] = clamp8(b * f);
      }
      const img = { data: out, w, h, ch: 3 };
      const fr = fillGaps(img, { minAreaDeg2: 30, grow: 2, black: 3 });
      // The colour map is made from blue, red and near-infrared filters, which turns Pluto's tan and brown into a
      // strong red. Bring it towards the true-colour picture the New Horizons team published ("Pluto in True Color",
      // 2018): much less saturation, and the hue turned from red towards brown. Set by eye against that picture.
      for (let k = 0; k < out.length; k += 3) {
        const r = out[k], g = out[k + 1], b = out[k + 2];
        const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        out[k] = clamp8(y + 0.40 * (r - y));
        out[k + 1] = clamp8((y + 0.40 * (g - y) + 0.12 * (r - y)) * 0.99);
        out[k + 2] = clamp8((y + 0.55 * (b - y) - 0.05 * (r - y)) * 0.94);
      }
      return { img, levels: pan.levels, geo: pan.geo, coverage: 1 - fr.fraction,
        changes: [`detail: the greyscale mosaic resized from ${pan.srcW} x ${pan.srcH} to ${w} x ${h}`,
          `colour: the colour map enlarged from ${col.srcW} x ${col.srcH} and combined with it (each pixel keeps the colour map's hue and takes the mosaic's brightness)`,
          'shifted in longitude so that 0° is at the centre (both sources run 0..360° east)',
          'colour brought towards the true-colour picture published by the New Horizons team (saturation to 40%, hue turned from red towards brown, set by eye): the colour map uses blue, red and near-infrared filters, which exaggerates red',
          `gap fill: ${pct(fr.fraction)} of the globe (the far south, in polar night in 2015) was never imaged and is shown as a smooth, featureless continuation`],
        meta: { credit: 'NASA/JHUAPL/SwRI/USGS (New Horizons)', illustrative: false, coverage: +(1 - fr.fraction).toFixed(4),
          note: `New Horizons flew past once, in 2015. The side that faced it (around 180° E) is sharp; the opposite side was only seen from far away and is blurred; ${pct(fr.fraction)} of the globe, in the far south, was in darkness and is shown as a smooth fill, not data. Colour is from blue, red and near-infrared filters, toned down by eye to resemble the published true-colour picture: close to, not exactly, what the eye would see.` } };
    } },
  { body: 'charon', layer: 'color', rev: 1, sources: ['charon-usgs'],
    system: `${IAU.usgs} Charon: the New Horizons / IAU 2015 convention, 0° at the sub-Pluto meridian.`,
    async make(ctx) {
      const r = await mosaic(ctx, 'charon-usgs', { channels: 1, fill: { minAreaDeg2: 30, grow: 2 } });
      return { ...r, meta: { credit: creditOf('charon-usgs'), illustrative: false, coverage: +r.coverage.toFixed(4),
        note: `Greyscale (Charon is nearly colourless; its reddish north polar cap is shown only as a darker area). ${pct(1 - r.coverage)} of the globe, in the far south, was in darkness in 2015 and is shown as a smooth fill, not data; the side away from Pluto is blurred.` } };
    } },

  // ---------------------------------------------------------------- Ceres and Vesta
  { body: 'ceres', layer: 'color', rev: 1, sources: ['ceres-usgs'], system: `${IAU.usgs} Ceres: IAU 2015, 0° defined by the small crater Kait.`,
    async make(ctx) {
      const r = await mosaic(ctx, 'ceres-usgs', { channels: 1, fill: { minAreaDeg2: 20 } });
      return { ...r, meta: { credit: creditOf('ceres-usgs'), illustrative: false, coverage: +r.coverage.toFixed(4),
        note: 'Greyscale Dawn mosaic (Ceres is a nearly colourless dark grey). The photographs\' own shadows are part of the picture, so relief looks lit from one side whatever the story date.' } };
    } },
  { body: 'vesta', layer: 'color', rev: 1, sources: ['vesta-usgs'],
    system: `${IAU.usgs} Vesta: the "Claudia double-prime" system adopted by the IAU (W0 = 285.39° in pck00011), which is 150° east of the Dawn team's own "Claudia" system; this mosaic is in the IAU system (the Gazetteer's coordinates match it).`,
    async make(ctx) {
      // No gap fill: the far north is not missing, it was photographed in winter shadow, with sunlit crater rims in it.
      const r = await mosaic(ctx, 'vesta-usgs', { channels: 1 });
      return { ...r, meta: { credit: creditOf('vesta-usgs'), illustrative: false,
        note: 'Greyscale Dawn mosaic. The far north (beyond about 60° N) was in winter darkness during mapping and is nearly black in the map: that is the photograph\'s own shadow, not the surface. Everywhere, the photographs\' shadows are part of the picture.' } };
    } },

  // ---------------------------------------------------------------- Sky
  { body: 'sky', layer: 'milkyway', rev: 1, sources: ['sky-svs-milkyway'],
    system: 'Equatorial (ICRF / J2000) right ascension and declination. The publisher draws RA increasing to the LEFT (the sky seen from inside) with 0h at the centre; the app\'s convention is RA increasing to the RIGHT, so the map is mirrored left-right.',
    async make(ctx) { return milkyWay(ctx); } },
];

// ------------------------------------------------------------------------------------------------ special makers

/** Elevation grid (km, rows from the north) -> the height layer at 4K and 2K. */
function heightLayer(grid, w, h, geo, sourceId, what, radiusKm) {
  const shift = rollForLonLeft(geo.lonLeft, w);
  const rolled = rollGrid(grid, w, h, shift);
  const levels = honestLevels(w, '4k');
  const top = levels.at(-1);
  const g = resampleGrid(rolled, w, h, top.w, top.h);
  const full = gridRange(rolled), kept = gridRange(g);
  const { minKm, maxKm } = tidyRange(kept.min, kept.max, 0.1);
  const img = { data: gridToBytes(g, minKm, maxKm), w: top.w, h: top.h, ch: 1 };
  return {
    img, levels, geo: { ...geo, roll: shift },
    changes: [`resampled from ${w} x ${h} to ${top.w} x ${top.h} by area averaging (the source range ${full.min.toFixed(2)} to ${full.max.toFixed(2)} km becomes ${kept.min.toFixed(2)} to ${kept.max.toFixed(2)} km)`,
      shift ? 'shifted in longitude so that 0° is at the centre (the source runs 0..360° east)' : 'longitude already centred on 0°: not shifted',
      `quantised to 8 bits: 0 = ${minKm.toFixed(1)} km, 255 = ${maxKm.toFixed(1)} km (steps of ${(((maxKm - minKm) / 255) * 1000).toFixed(0)} m)`],
    meta: { credit: creditOf(sourceId), illustrative: false, heightMinKm: +minKm.toFixed(1), heightMaxKm: +maxKm.toFixed(1), heightReferenceRadiusKm: radiusKm,
      note: `${what} Height in km = heightMinKm + value / 255 x (heightMaxKm - heightMinKm), measured from a sphere of radius ${radiusKm} km.` },
  };
}

/** Known radii of Saturn's main ring features, km from the planet's centre (the brief's table). */
export const RING_FEATURES = [
  { name: 'C ring inner edge', km: 74658 },
  { name: 'B ring inner edge', km: 92000 },
  { name: 'B ring outer edge (Cassini Division inner edge)', km: 117580 },
  { name: 'A ring inner edge (Cassini Division outer edge)', km: 122170 },
  { name: 'Encke Gap centre', km: 133589 },
  { name: 'A ring outer edge', km: 136775 },
];

/** Where the opacity profile changes fastest between x0 and x1 (sub-pixel), going up (+1) or down (-1). */
export function steepestEdge(profile, x0, x1, sign) {
  const sm = (x) => (profile[x - 2] + profile[x - 1] + profile[x] + profile[x + 1] + profile[x + 2]) / 5;
  let best = -Infinity, bx = x0;
  for (let x = Math.max(4, x0); x <= Math.min(profile.length - 5, x1); x++) {
    const d = sign * (sm(x + 2) - sm(x - 2));
    if (d > best) { best = d; bx = x; }
  }
  // refine with a parabola through the three derivative samples
  const d = (x) => sign * (sm(x + 2) - sm(x - 2));
  const a = d(bx - 1), b = d(bx), c = d(bx + 1), den = a - 2 * b + c;
  return bx + (den ? (0.5 * (a - c)) / den : 0);
}

const medianOf = (arr, a, b) => { const s = Array.from(arr.slice(a, b)).sort((p, q) => p - q); return s[s.length >> 1]; };

/**
 * Going outward from x0, the first position where the profile reaches base + frac x (plateau - base) and stays
 * there (the median of the next `hold` samples is at that level too). base and plateau are the medians of the
 * profile in the two given windows [from, to].
 */
export function levelReached(profile, x0, x1, baseWin, plateauWin, frac, hold = 1) {
  const base = medianOf(profile, baseWin[0], baseWin[1]), plateau = medianOf(profile, plateauWin[0], plateauWin[1]);
  const level = base + frac * (plateau - base);
  for (let x = x0; x <= x1; x++) {
    if (profile[x] >= level && medianOf(profile, x, x + Math.max(1, hold)) >= level) {
      // sub-pixel: where the line from the previous sample crosses the level
      const prev = profile[x - 1];
      return prev < level && profile[x] > prev ? x - 1 + (level - prev) / (profile[x] - prev) : x;
    }
  }
  return x1;
}

/** Least-squares line km = k * x + c through measured positions. */
export function fitLine(points) {
  const n = points.length;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const [x, y] of points) { sx += x; sy += y; sxx += x * x; sxy += x * y; }
  const k = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  return { k, c: (sy - k * sx) / n };
}

async function ringStrip(ctx) {
  const file = ctx.path('saturn-rings-sss');
  const src = await readRaster(file, { channels: 4 });
  const { w, h } = src;
  // the strip is the same on every row: average the rows (median-like trim against stray pixels)
  const prof = new Float64Array(w * 4);
  for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) {
    const col = [];
    for (let y = Math.floor(h * 0.2); y < h * 0.8; y += 4) col.push(src.data[(y * w + x) * 4 + c]);
    col.sort((a, b) => a - b);
    prof[x * 4 + c] = col[col.length >> 1];
  }
  const alpha = Float64Array.from({ length: w }, (_, x) => prof[x * 4 + 3]);
  const S = w / 8192; // the search windows below were chosen on the 8192-pixel strip
  const X = (v) => Math.round(v * S);
  // HOW EACH FEATURE IS LOCATED (the real rings behave the same way):
  //   sharp outer edges (B ring, A ring)   where the opacity falls fastest
  //   Encke Gap                            midway between its falling and its rising edge
  //   inner edges of the B and A rings     each has a ramp of rising opacity inside it (the "C ring ramp" and the
  //                                        "Cassini Division ramp"): the edge is where the ramp reaches the ring's level
  //   inner edge of the C ring             where the opacity first leaves the faint background inside it
  const enckeDown = steepestEdge(alpha, X(7200), X(7345), -1), enckeUp = steepestEdge(alpha, X(7335), X(7480), +1);
  const found = [
    { ...RING_FEATURES[0], x: levelReached(alpha, X(540), X(700), [X(470), X(560)], [X(640), X(760)], 0.25, X(8)), how: 'opacity first rises above the background' },
    { ...RING_FEATURES[1], x: levelReached(alpha, X(2440), X(2760), [X(2300), X(2420)], [X(2640), X(2900)], 0.9, X(30)), how: 'top of the ramp' },
    { ...RING_FEATURES[2], x: steepestEdge(alpha, X(5300), X(5700), -1), how: 'steepest fall' },
    { ...RING_FEATURES[3], x: levelReached(alpha, X(5890), X(6220), [X(5700), X(5850)], [X(6080), X(6300)], 0.9, X(30)), how: 'top of the ramp' },
    { ...RING_FEATURES[4], x: (enckeDown + enckeUp) / 2, how: 'middle of the gap' },
    { ...RING_FEATURES[5], x: steepestEdge(alpha, X(7550), X(7850), -1), how: 'steepest fall' },
  ];
  // the two sharpest, best-defined edges fix the scale: the B ring's outer edge and the A ring's outer edge
  const line = fitLine([[found[2].x + 0.5, found[2].km], [found[5].x + 0.5, found[5].km]]);
  const innerKm = line.c, outerKm = line.k * w + line.c;
  const residuals = found.map((f) => ({ name: f.name, knownKm: f.km, locatedBy: f.how, pixel: +f.x.toFixed(1), mapKm: Math.round(line.k * (f.x + 0.5) + line.c), residualKm: Math.round(line.k * (f.x + 0.5) + line.c - f.km) }));
  const worst = Math.max(...residuals.map((r) => Math.abs(r.residualKm)));
  // brightness: the source's colours are dim (tuned for its own renderer); scale so the brightest ring is near 0.85
  let peak = 0;
  for (let x = 0; x < w; x++) if (alpha[x] > 128) peak = Math.max(peak, 0.2126 * prof[x * 4] + 0.7152 * prof[x * 4 + 1] + 0.0722 * prof[x * 4 + 2]);
  const gain = Math.min(2.2, 217 / Math.max(1, peak));
  const ROWS = 4;
  const make = (W) => {
    const data = new Uint8Array(W * ROWS * 4);
    for (let x = 0; x < W; x++) {
      // area average of the source columns this output column covers
      const a = (x * w) / W, b = ((x + 1) * w) / W;
      const acc = [0, 0, 0, 0]; let ws = 0;
      for (let i = Math.floor(a); i < Math.ceil(b); i++) { const wt = Math.min(b, i + 1) - Math.max(a, i); ws += wt; for (let c = 0; c < 4; c++) acc[c] += wt * prof[i * 4 + c]; }
      for (let y = 0; y < ROWS; y++) { const k = (y * W + x) * 4; data[k] = clamp8((acc[0] / ws) * gain); data[k + 1] = clamp8((acc[1] / ws) * gain); data[k + 2] = clamp8((acc[2] / ws) * gain); data[k + 3] = clamp8(acc[3] / ws); }
    }
    return { data, w: W, h: ROWS, ch: 4 };
  };
  const customLevels = LEVELS.filter((l) => l.w <= w).map((l) => ({ tag: l.tag, img: make(l.w) }));
  return {
    img: customLevels.at(-1).img, customLevels, geo: { how: 'not a globe map' },
    ringCheck: { pass: worst <= 400, toleranceKm: 400, kmPerPixel: +line.k.toFixed(4), innerKm: Math.round(innerKm), outerKm: Math.round(outerKm), fittedOn: [found[2].name, found[5].name], residuals },
    changes: [`the ${w} x ${h} strip is the same on every row: reduced to one profile (median of the rows) and stored ${ROWS} pixels tall`,
      `colour brightened x${gain.toFixed(2)} so the brightest ring is near 85% (the source is tuned dark for its own renderer); opacity unchanged`,
      `radial scale measured from the strip: ${line.k.toFixed(3)} km per pixel, inner edge of the strip ${Math.round(innerKm)} km, outer edge ${Math.round(outerKm)} km (see the ring table)`],
    meta: { credit: creditOf('saturn-rings-sss'), illustrative: false, innerKm: Math.round(innerKm), outerKm: Math.round(outerKm), colorGain: +gain.toFixed(3),
      note: 'Ring brightness and transparency along radius, from an artist-tuned profile based on Cassini imagery: the main gaps and edges are in the right places (see the ring check), fine ringlets are generic.' },
  };
}

/** Deep Star Maps 2020 Milky Way (OpenEXR, linear light) -> 8-bit sRGB in the app's sky convention. */
async function milkyWay(ctx) {
  const buf = readFileSync(ctx.path('sky-svs-milkyway'));
  const exr = parseExr(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), 1015, { flipY: false });
  const { width: w, height: h } = exr;
  const n = exr.data.length / (w * h);
  // TONE MAP. The file is linear: the dark sky between the stars is about 0.003, the bright star clouds 0.05 to 0.2
  // and a handful of pixels reach 1. Stored value = sRGB( soft-clip( GAIN x linear ) ): linear up to 0.8, then a
  // gentle shoulder, so a renderer that undoes sRGB gets GAIN x the true brightness for all but the brightest knots.
  const GAIN = 6;
  const lut = new Uint8Array(4096);
  for (let i = 0; i < lut.length; i++) { const v = i / (lut.length - 1); lut[i] = Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055)); }
  const shoulder = (v) => (v <= 0.8 ? v : 0.8 + 0.2 * (1 - Math.exp(-(v - 0.8) / 0.2)));
  const out = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = (y * w + x) * n, d = (y * w + (w - 1 - x)) * 3; // mirrored: RA now increases to the right
    for (let c = 0; c < 3; c++) out[d + c] = lut[Math.min(4095, Math.round(shoulder(Math.max(0, exr.data[s + c]) * GAIN) * 4095))];
  }
  const img = { data: out, w, h, ch: 3 };
  return {
    img, levels: honestLevels(w), geo: { lonLeft: -180, how: 'stated by the publisher: 0h right ascension at the centre', mirrored: true },
    changes: ['decoded from OpenEXR (half-float, linear light)', `tone-mapped to 8-bit sRGB: brightness x${GAIN}, straight up to 80% and a soft shoulder above (only the densest star clouds and the cores of the Magellanic Clouds reach it)`,
      'mirrored left-right, so right ascension increases to the right (the source is drawn as seen from inside the sphere, RA increasing to the left); 0h stays at the centre'],
    meta: { credit: creditOf('sky-svs-milkyway'), illustrative: false, linearGain: GAIN, frame: 'equatorial J2000: x = right ascension (0h at the centre, increasing to the right), y = declination (north up)',
      note: 'The real sky from the Gaia star survey, without the bright naked-eye stars (the app draws those as points). Brightness is compressed to fit 8 bits: after undoing sRGB, a value is 6 x the source\'s linear brightness, except in the very brightest star clouds.' },
  };
}
