// Which edition this build is (DESIGN.md section 1, "Two editions, one codebase").
//
//   light  one HTML file, no images: every world is drawn procedurally.
//   full   the same app plus a maps/ folder next to the HTML file, loaded on demand.
//
// The edition is fixed at build time (VITE_EDITION) so the light edition never even asks for a maps/ folder.
// `MAP_MANIFEST` is the list of packed maps (maps/manifest.json), inlined by the full build; null in the light
// edition, in which case every body uses its light-edition look.

/** @type {'light'|'full'} */
export const EDITION = import.meta.env?.VITE_EDITION === 'full' ? 'full' : 'light';

/** @type {null|{version:number, maps:Object}} see src/scene/scenic/maps.js for the format */
// eslint-disable-next-line no-undef
export const MAP_MANIFEST = typeof __SSM_MAP_MANIFEST__ !== 'undefined' ? __SSM_MAP_MANIFEST__ : null;

/** Folder of the map wrapper scripts, relative to the HTML file. */
export const MAPS_BASE = 'maps/';
