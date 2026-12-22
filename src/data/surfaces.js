// How each world's surface is drawn in the scenic look (brief task 1.3): one record per body, falling back to its
// type, falling back to DEFAULT_SURFACE. The numbers describe the body, not a texture: both editions use them.
//
// Fields
//   albedo       geometric albedo (how bright a point of light the world is from afar; also scales a plain colour)
//   terminator   softness of the day-night edge, as the sine of the Sun's altitude over which it fades:
//                0.02 is knife-crisp (airless Moon), 0.25 is a wide twilight (Venus's cloud deck, Titan's haze)
//   lunar        0 = matte (Lambert) shading, darker toward the limb; 1 = lunar shading, the disc stays evenly bright
//                to its edge at full phase, as dusty airless worlds do (Lommel-Seeliger)
//   limbDarken   extra darkening toward the limb for gas giants and thick cloud decks (0 = none)
//   procedural   which generated surface to use when there is no map: 'rock' | 'ice' | 'lava' | 'gas' | 'haze' | 'comet'
//   lumpy        0..1 how irregular the shape is (small bodies with no measured shape)
//   source       where the photometric numbers come from
//
// Anything drawn from `procedural` is invented and is marked "illustrative" in the inspector.

export const DEFAULT_SURFACE = { albedo: 0.12, terminator: 0.03, lunar: 0.8, limbDarken: 0, procedural: 'rock', lumpy: 0 };

/** Defaults per catalog type. */
export const TYPE_SURFACES = {
  star: { albedo: 1, terminator: 1, lunar: 0, limbDarken: 0, procedural: 'star' },
  planet: { albedo: 0.3, terminator: 0.06, lunar: 0.2 },
  moon: { albedo: 0.2, terminator: 0.03, lunar: 0.8 },
  dwarf: { albedo: 0.3, terminator: 0.03, lunar: 0.7, procedural: 'ice' },
  asteroid: { albedo: 0.1, terminator: 0.03, lunar: 0.9 },
  trojan: { albedo: 0.05, terminator: 0.03, lunar: 0.9 },
  neo: { albedo: 0.15, terminator: 0.03, lunar: 0.9 },
  centaur: { albedo: 0.08, terminator: 0.03, lunar: 0.9, procedural: 'ice' },
  comet: { albedo: 0.04, terminator: 0.03, lunar: 0.9, procedural: 'comet' },
};

/**
 * Per-body records. Geometric albedos: NASA planetary fact sheets (nssdc.gsfc.nasa.gov/planetary/factsheet).
 * The surface agent extends this table (terminators, limb darkening, procedural kinds, sources).
 */
export const SURFACES = {
  mercury: { albedo: 0.142, terminator: 0.02, lunar: 0.9 },
  venus: { albedo: 0.689, terminator: 0.25, lunar: 0, limbDarken: 0.25, procedural: 'haze' },
  earth: { albedo: 0.434, terminator: 0.12, lunar: 0 },
  moon: { albedo: 0.12, terminator: 0.02, lunar: 1 },
  mars: { albedo: 0.17, terminator: 0.06, lunar: 0.3 },
  jupiter: { albedo: 0.538, terminator: 0.1, lunar: 0, limbDarken: 0.45, procedural: 'gas' },
  saturn: { albedo: 0.499, terminator: 0.1, lunar: 0, limbDarken: 0.45, procedural: 'gas' },
  uranus: { albedo: 0.488, terminator: 0.12, lunar: 0, limbDarken: 0.5, procedural: 'gas' },
  neptune: { albedo: 0.442, terminator: 0.12, lunar: 0, limbDarken: 0.5, procedural: 'gas' },
  titan: { albedo: 0.2, terminator: 0.25, lunar: 0, limbDarken: 0.3, procedural: 'haze' },
  io: { albedo: 0.63, procedural: 'lava' },
  europa: { albedo: 0.67, procedural: 'ice' },
  enceladus: { albedo: 1.0, procedural: 'ice' },
};

/** The surface record of a catalog body (never null). */
export function surfaceOf(body) {
  return { ...DEFAULT_SURFACE, ...(TYPE_SURFACES[body.type] ?? {}), ...(body.albedo > 0 ? { albedo: body.albedo } : {}), ...(SURFACES[body.id] ?? {}) };
}
