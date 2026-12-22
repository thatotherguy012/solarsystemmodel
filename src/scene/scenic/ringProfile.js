// Saturn's rings: how much material there is, and what colour it is, at each distance from the planet (brief task 1.5).
//
// One profile serves both the ring mesh (rings.js) and the shadow the rings throw on Saturn (the surface shader),
// so the two always agree. It is small enough to ship in the light edition (no images): a few hundred numbers.
//
// INTERFACE (kept stable; other modules sample the texture)
//   RING_INNER_KM, RING_OUTER_KM   radial range covered by the profile (from Saturn's centre, in the ring plane)
//   ringOpacityAt(rKm)             0..1: fraction of light blocked along the ring-plane normal, 1 - exp(-tau)
//   ringOpticalDepthAt(rKm)        normal optical depth tau
//   ringProfileTexture(n)          n x 1 RGBA8 texture: rgb = particle colour (linear), a = opacity along the normal;
//                                  u = (r - RING_INNER_KM) / (RING_OUTER_KM - RING_INNER_KM). No mipmaps, linear filter.
// ADDED
//   RING_SOURCES, RING_FEATURES    where the numbers come from; the named gaps, ringlets and edges with their radii
//   ringProfileAt(rKm)             { tau, albedo: [r, g, b], dust, wake } at one radius
//   ringProfileData(n)             the profile averaged into n bins (what the textures are made from)
//   ringDetailTextures(n)          { optics, color }: the mip-mapped, high-range textures the ring mesh uses
//   ringSlantTransmission(rKm, sinElevation)   light let through on a slanted path: exp(-tau / |sin elevation|)
//   ringProfileMipTexture(n)       ringProfileTexture() with a mip chain, for filtered lookups
//   RING_SHADOW_GLSL               GLSL for the shadow of the rings on the planet (same formula, filtered)
//
// The profile covers the D, C, B and A rings, the Cassini and Roche Divisions and the F ring. The broad, very faint
// G and E rings further out (166,000 km and beyond) are not included.
//
// WHAT IS MEASURED AND WHAT IS NOT
//   Measured: the radii of the ring boundaries, gaps and ringlets (RING_FEATURES; Cassini occultation geometry, good
//     to a few km) and the range of optical depth in each region (Cassini UVIS / RSS / VIMS and Voyager PPS / UVS
//     stellar and radio occultations, as summarised by Colwell et al. 2009 and the PDS Ring-Moon Systems Node).
//     These were read from the PDS table on 2026-12-22: ring boundaries; the Colombo, Maxwell, Bond, Dawes, Huygens,
//     Herschel, Russell, Jeffreys, Kuiper, Laplace, Bessel, Barnard, Encke and Keeler gaps and their ringlets; the
//     B-ring regions B1-B5 and the optical-depth range of every ring and ringlet.
//   Read in the second fact-check (2026-12-22; the list, with citations, is under FACT-CHECK below): the C-ring
//     inner edge, the edges and mean optical depths of plateaus P4 to P11, the outer edges of P1 and P3, the
//     D-ring ringlets, the F-ring core radius, the first "flat spot" of the inner B ring.
//   Still from memory, NOT found in any source that was read (check before quoting them as data): the inner edge
//     of plateau P1 and the outer edge of P2, the optical depths of P1 to P3, the outer edge of the second flat
//     spot, the "triple band" of the Cassini Division, the radius of the Atlas ringlet, and the volume and page
//     details of those papers in RING_SOURCES that the two checks did not open. The resonance radii of the density
//     waves were recomputed in the second check, not read from a table (see BACKGROUND).
//   Smoothed by hand ("my smoothing"): the BACKGROUND levels between features. They follow the published profiles in
//     level and trend, but the wiggles inside the B ring (B2, B3, B4, B5), where the real ring is irregular on every
//     scale, are REPRESENTATIVE: the range is measured, the individual peaks and troughs are not at measured radii.
//     The density-wave bumps in the A ring sit at the resonance radii (good to about 50 km); their height is by eye.
//   Chosen by eye against photographs: the particle albedo colours and the dust fractions (table REGIONS). They are
//     model parameters of rings.js, tuned so that the sunlit rings have the published brightness (I/F about 0.5 for
//     the B ring, 0.3 for the A ring, 0.05 for the C ring at 20-26 degrees tilt: Cuzzi et al. 2002, French et al.
//     2007) and so that the backlit view resembles Cassini's PIA08329. They are not measured single-particle values.
// FACT-CHECK.
// First check, 2026-12-22 (docs/BUILD-LOG.md, Gate 1). Read against the PDS Ring-Moon Systems table that day: the
// boundaries of the D, B, A and F rings, the Roche Division, B1 to B4, and both edges of every named gap and ringlet
// below match it exactly. D72 was moved to the Cassini radius of Hedman et al. 2007 (71,560 km; it had the Voyager
// value).
// Second check, 2026-12-22: what the first had left as "typed from memory" was compared with published sources.
//   CONFIRMED   Edges of plateaus P4 to P11, within 5 km: Dreyer et al. 2022 (Planet. Sci. J. 3, 168), Table 1,
//               which is adapted from Table 13.4 of Colwell et al. 2009, and the edge radii of French et al. 2017
//               (Icarus 290, 14), Table 5. The outer edges of P1 and P3, within 5 km (76,262 and 77,411 km in
//               that table, which also has edges at 77,014 and 77,349 km, where P2 and P3 begin here). D72 and
//               D73 at 71,560 and 73,270 km (Hedman et al. 2007, Icarus 188, 89). The F-ring core: semi-major
//               axis 140,221 +/- 1 km (Bosh et al. 2002, Albers et al. 2012 and Cooper et al. 2013, as given in
//               the review of Cuzzi, Filacchione & Marouf 2018). The first flat spot of the inner B ring, within
//               20 km (French et al. 2017 have edges at 94,438 and 95,368 km), and the inner edge of the second,
//               within 10 km (96,890 km). The Pan ringlet is centred on Pan's orbit (133,583 km: NSSDC Saturnian
//               Satellite Fact Sheet).
//   CORRECTED   C-ring inner edge 74,490 km, was 74,658 (French et al. 2017, Table 5, feature 44: 74,490.5 km; the
//               PDS table has 74,491). 74,658 km is the older figure of the NSSDC fact sheet; it had been kept on
//               a remembered attribution to Colwell et al. 2009 that could not be confirmed. D68 at 67,650 km, was
//               67,630 (Hedman et al. 2007). Mean normal optical depths of plateaus P4 to P11: 0.44, 0.43, 0.33,
//               0.40, 0.25, 0.27, 0.32, 0.37; they were 0.38, 0.40, 0.40, 0.42, 0.40, 0.40, 0.42, 0.42, typed from
//               memory (Jerousek et al. 2020, Icarus, from stellar occultations, as tabulated by Dreyer et al.
//               2022).
//   STILL AN ESTIMATE, not found in any source that was read: the inner edge of P1 (JPL's caption of PIA21618 puts
//               P1 near 76,200 km) and the outer edge of P2 (77,095 km here; French et al. 2017 list an edge at
//               77,162 km that may be it, which was not settled); the optical depths of P1 to P3; the outer edge
//               of the second flat spot; the three bands of the Cassini Division's "triple band"; the radius of
//               the Atlas ringlet (137,630 km: Atlas itself orbits at 137,670 km, and JPL's caption of PIA06196
//               describes a ring about 300 km wide in its orbit); the width and optical depth of the Pan
//               ringlet; and the background optical-depth levels, a few of which sit slightly above the PDS
//               ranges (F core 0.25, A inner edge 1.15, Cassini ramp 0.28). Colwell et al. 2009 itself could not
//               be reached in either check: whatever is attributed to it alone is as remembered.
//   RECOMPUTED, not read: the resonance radii of the density waves (see BACKGROUND).
//
import * as THREE from 'three';

export const RING_INNER_KM = 66900;
export const RING_OUTER_KM = 140500;

/** Published sources of the profile (shown in the credits; see the header for what each number rests on). */
export const RING_SOURCES = [
  { id: 'colwell2009', cite: 'Colwell, J. E., Nicholson, P. D., Tiscareno, M. S., Murray, C. D., French, R. G., Marouf, E. A. (2009). The Structure of Saturn\'s Rings. In: Saturn from Cassini-Huygens (eds. Dougherty, Esposito, Krimigis), Springer, chapter 13.', used: 'ring regions (B1-B5, C-ring plateaus and ramp, Cassini Division ramp) and their optical depths from Cassini UVIS, RSS and VIMS occultations. The chapter itself was not reached in either fact-check: plateaus P1 to P3, the B-ring flat spots and the Cassini Division bands are given as remembered from it; its Table 13.4 was read as adapted by Dreyer et al. 2022' },
  { id: 'dreyer2022', cite: 'Dreyer et al. (2022). Planetary Science Journal 3, 168, Table 1. https://iopscience.iop.org/article/10.3847/PSJ/ac7790 (read 2026-12-22). Its plateau edges are adapted from Table 13.4 of Colwell et al. 2009; its mean normal optical depths are those of Jerousek, R. G., Colwell, J. E., Hedman, M. M., French, R. G., Marouf, E. A., Esposito, L. W., Nicholson, P. D. (2020). Saturn\'s C ring and Cassini division: Particle sizes from Cassini UVIS, VIMS, and RSS occultations. Icarus.', used: 'edges and mean optical depths of the C-ring plateaus P4 to P11' },
  { id: 'pds-rms', cite: 'NASA PDS Ring-Moon Systems Node: Vital Statistics for Saturn\'s Rings. https://pds-rings.seti.org/saturn/saturn_rings_table.html (read 2026-12-22).', used: 'radii of ring boundaries, gaps and ringlets; optical-depth range of each ring and ringlet' },
  { id: 'french-nicholson', cite: 'Nicholson, P. D. et al. (2014). Noncircular features in Saturn\'s rings II: The C ring. Icarus 241. French, R. G. et al. (2016). Noncircular features in Saturn\'s rings III: The Cassini Division. Icarus 274. French, R. G. et al. (2017). Noncircular features in Saturn\'s rings IV: Absolute radius scale and Saturn\'s pole direction. Icarus 290, 14.', used: 'edge radii of gaps and ringlets (through the PDS table); from Table 5 of the 2017 paper, read 2026-12-22: the C-ring inner edge (feature 44, 74,490.5 km) and the cross-check of the plateau and flat-spot edges' },
  { id: 'voyager-occ', cite: 'Esposito, L. W., O\'Callaghan, M., West, R. A. (1983). The structure of Saturn\'s rings: implications from the Voyager stellar occultation. Icarus 56. (Voyager PPS; with the UVS occultation, the pre-Cassini optical-depth profile.)', used: 'optical depth levels, cross-check' },
  { id: 'hedman2007d', cite: 'Hedman, M. M. et al. (2007). Saturn\'s dynamic D ring. Icarus 188, 89.', used: 'D-ring ringlets D68, D72, D73 (mean radii 67,650, 71,560 and 73,270 km in Cassini pictures) and their very small optical depths' },
  { id: 'fring', cite: 'Bosh, A. S., Olkin, C. B., French, R. G., Nicholson, P. D. (2002). Saturn\'s F ring: kinematics and particle sizes from stellar occultation studies. Icarus 157. Cooper, N. J., Murray, C. D., Williams, G. A. (2013). Local variability in the orbit of Saturn\'s F ring. Astron. J. 145. Both, with Albers et al. 2012, as given by Cuzzi, J. N., Filacchione, G., Marouf, E. A. (2018). The Rings of Saturn. In: Planetary Ring Systems, Cambridge University Press, chapter 3 (read 2026-12-22).', used: 'F-ring core radius (semi-major axis 140,221 +/- 1 km; the real ring is eccentric by about +-350 km)' },
  { id: 'colour', cite: 'Estrada, P. R., Cuzzi, J. N. (1996). Voyager observations of the color of Saturn\'s rings. Icarus 122. Cuzzi, J. N., French, R. G., Dones, L. (2002). HST multicolor photometry of Saturn\'s main rings I. Icarus 158. Cuzzi, J. et al. (2009). Ring particle composition and size distribution. In: Saturn from Cassini-Huygens, chapter 15. French, R. G. et al. (2007). Saturn\'s rings at true opposition. PASP 119.', used: 'A and B rings bright and reddish-tan, C ring and Cassini Division darker and more neutral; sunlit brightness (I/F) the albedos are tuned to' },
  { id: 'nssdc', cite: 'Williams, D. R. Saturnian Rings Fact Sheet. NASA NSSDCA. https://nssdc.gsfc.nasa.gov/planetary/factsheet/satringfact.html (the same rounded radii are tabulated in Wikipedia, "Rings of Saturn", read 2026-12-22).', used: 'older, partly pre-Cassini radii, for comparison only and not used: C-ring inner edge 74,658 km, B-ring outer edge 117,507 km and A-ring inner edge 122,340 km there' },
  { id: 'nssdc-sats', cite: 'Williams, D. R. Saturnian Satellite Fact Sheet. NASA NSSDCA (read 2026-12-22).', used: 'the orbits of Pan (133,583 km), on which the Pan ringlet is centred, and of Atlas (137,670 km)' },
];

// ---- the table -----------------------------------------------------------------------------------------------------

/**
 * Background optical depth: [radius km, normal optical depth] pairs, linear in between; a repeated radius is a step
 * (a sharp edge). Gaps, ringlets and plateaus are cut into it by FEATURES below. Levels: see the header ("smoothed").
 */
const BACKGROUND = [
  // D ring: tenuous dust, three ringlets, D68, D72 and D73, at their mean radii in Cassini pictures: 67,650, 71,560
  // and 73,270 km (Hedman et al. 2007). Invisible except when backlit.
  66900, 0, 67570, 3e-5, 67650, 3e-4, 67730, 3e-5, 71450, 5e-5, 71560, 2e-4, 71670, 5e-5,
  73150, 1e-4, 73270, 1.5e-3, 73400, 6e-4, 74490, 1e-3,
  // C ring. Inner edge: a step at 74,490 km (French et al. 2017, Table 5, feature 44; 74,491 in the PDS table).
  74490, 0.045, 75000, 0.05, 76500, 0.055, 77700, 0.06, 78500, 0.07, 80000, 0.09, 81500, 0.10, 83000, 0.11,
  84300, 0.10, 85300, 0.085, 87000, 0.08, 88000, 0.075, 89500, 0.08, 90620, 0.09,
  // C-ring ramp, then the inner edge of the B ring
  91975, 0.22,
  // B1 (91,975 - 99,000): tau 1.1 - 1.5, with two "flat spots" of lower tau (the first, 94,450 - 95,350 here, is
  // within 20 km of the edges French et al. 2017 list at 94,438 and 95,368 km; the second begins within 10 km of
  // their 96,890 km, and its outer edge is as remembered); Janus 2:1 density wave near 96,250
  91975, 0.95, 92150, 1.15, 92800, 1.3, 93600, 1.15, 94450, 1.25, 94450, 0.85, 95350, 0.85, 95350, 1.3,
  96250, 1.5, 96700, 1.3, 96900, 1.3, 96900, 0.95, 97200, 0.95, 97200, 1.35, 98000, 1.4, 98600, 1.5, 99000, 1.6,
  // B2 (99,000 - 104,000): alternates between about 1.5 and more than 4 (band positions representative)
  99350, 2.6, 99700, 1.7, 100050, 3.2, 100400, 1.8, 100800, 4.0, 101150, 2.0, 101600, 3.6, 101950, 2.0,
  102400, 4.2, 102750, 2.2, 103200, 3.8, 103600, 2.4, 104000, 3.5,
  // B3 (104,000 - 110,000): the opaque core, median 3.6, above 5 in places
  104500, 4.5, 105300, 3.6, 106200, 5.0, 107000, 3.8, 107800, 4.8, 108600, 3.4, 109300, 4.4, 110000, 3.2,
  // B4 (110,000 - 116,500): 2 - 3
  110800, 2.8, 111600, 2.3, 112500, 2.9, 113400, 2.4, 114300, 3.0, 115200, 2.5, 116000, 2.8, 116500, 2.6,
  // B5 (116,500 - 117,570): 0.5 to more than 5; outer edge held by the Mimas 2:1 resonance
  116700, 1.8, 116950, 3.5, 117150, 1.6, 117350, 2.8, 117500, 1.4, 117570, 1.4,
  // Cassini Division (117,570 - 122,050): thin, not empty; its gaps are in FEATURES
  117570, 0.07, 118200, 0.09, 118900, 0.10, 119000, 0.08, 119800, 0.07, 120100, 0.10, 120240, 0.11, 120244, 0.15,
  120310, 0.15, 120316, 0.10, 120550, 0.10,
  // the "triple band", then the Cassini Division ramp up to the A ring's inner edge
  120560, 0.18, 120630, 0.12, 120690, 0.20, 120740, 0.12, 120790, 0.18, 120810, 0.10, 120900, 0.10, 122050, 0.28,
  // A ring (122,050 - 136,770): densest at its inner edge, about 0.45 in the middle, 0.6 outside the Encke Gap.
  // Bumps: density waves of Janus 4:3 (125,270), Janus 5:4 (130,700), Mimas 5:3 (bending 131,900, density 132,300)
  // and Janus 6:5 (134,265). These radii, and Janus 2:1 at 96,250 above, are RECOMPUTED, not read from a table:
  // the second fact-check (2026-12-22) worked them out from Saturn's mass, J2 and J4 and the moons' mean orbits
  // and got 125,266, 130,700, 131,902, 132,300, 134,264 and 96,244 km. Janus and Epimetheus swap orbits, which
  // moves Janus's resonances by about 20 km either way. Tajeddine et al. 2017 (Astrophys. J. Suppl. 232, 28) name
  // the same resonances at roughly 125,000, 130,500, 132,300 and 134,500 km.
  122050, 1.15, 122340, 1.0, 122700, 0.85, 123300, 0.8, 124000, 0.7, 124800, 0.62, 125150, 0.6, 125270, 0.78,
  125450, 0.58, 126500, 0.52, 128000, 0.47, 129500, 0.45, 130600, 0.46, 130700, 0.62, 130880, 0.46, 131800, 0.47,
  131900, 0.6, 132050, 0.48, 132200, 0.5, 132300, 0.68, 132480, 0.5, 133000, 0.5, 133423, 0.52, 133745, 0.6,
  134170, 0.6, 134265, 0.78, 134420, 0.6, 135500, 0.62, 136487, 0.6, 136522, 0.55, 136770, 0.5,
  // Roche Division: a sheet of dust (about 1e-4), with the Atlas ringlet R/2004 S1 near 137,630 km (that radius is
  // as remembered: Atlas itself orbits at 137,670 km, and the ringlet, about 300 km wide, shares its orbit)
  136770, 5e-5, 137500, 5e-5, 137630, 1.5e-4, 137760, 5e-5, 139380, 5e-5, 139826, 1e-4,
  // F ring: a narrow core in a skirt of dust (PDS: 139,826 - 140,612 km, tau 0.01 - 0.2; core 140,221 +/- 1 km)
  140000, 0.004, 140150, 0.015, 140200, 0.03, 140207, 0.25, 140233, 0.25, 140240, 0.03, 140290, 0.015, 140430, 0.004,
  140500, 0,
];

/**
 * Named structure cut into the background: [name, kind, inner km, outer km, tau, source id].
 * Applied in order, so a ringlet listed after its gap sits inside it. Radii: PDS Ring-Moon Systems Node table
 * (French et al. 2016, 2017; Nicholson et al. 2014), except the plateaus.
 * Plateaus P4 to P11: edges within 5 km of Dreyer et al. 2022, Table 1 (after Colwell et al. 2009, Table 13.4) and
 * of French et al. 2017, Table 5; optical depths are the mean normal optical depths of Jerousek et al. 2020 as
 * tabulated by Dreyer et al. 2022. Plateaus P1 to P3 are as remembered from Colwell et al. 2009: four of their six
 * edges match edges in French et al.'s table, their optical depths were not found (see FACT-CHECK in the header).
 */
const FEATURES = [
  ['Plateau P1', 'plateau', 76110, 76265, 0.38, 'colwell2009'],
  ['Plateau P2', 'plateau', 77010, 77095, 0.38, 'colwell2009'],
  ['Plateau P3', 'plateau', 77345, 77410, 0.36, 'colwell2009'],
  ['Colombo Gap', 'gap', 77748, 77926, 0, 'pds-rms'],
  ['Titan Ringlet', 'ringlet', 77867, 77890, 3, 'pds-rms'],
  ['Plateau P4', 'plateau', 79220, 79265, 0.44, 'dreyer2022'],
  ['Plateau P5', 'plateau', 84750, 84950, 0.43, 'dreyer2022'],
  ['Plateau P6', 'plateau', 85660, 85757, 0.33, 'dreyer2022'],
  ['Plateau P7', 'plateau', 86375, 86600, 0.40, 'dreyer2022'],
  ['Maxwell Gap', 'gap', 87343, 87610, 0, 'pds-rms'],
  ['Maxwell Ringlet', 'ringlet', 87480, 87539, 1.5, 'pds-rms'],
  ['Plateau P8', 'plateau', 88350, 88595, 0.25, 'dreyer2022'],
  ['Bond Gap', 'gap', 88686, 88723, 0, 'pds-rms'],
  ['Bond Ringlet', 'ringlet', 88702, 88719, 1, 'pds-rms'],
  ['Plateau P9', 'plateau', 89190, 89295, 0.27, 'dreyer2022'],
  ['Plateau P10', 'plateau', 89787, 89940, 0.32, 'dreyer2022'],
  ['Dawes Ringlet', 'ringlet', 90138, 90200, 0.6, 'pds-rms'],
  ['Dawes Gap', 'gap', 90200, 90221, 0, 'pds-rms'],
  ['Plateau P11', 'plateau', 90405, 90610, 0.37, 'dreyer2022'],
  ['Huygens Gap', 'gap', 117570, 117930, 0, 'pds-rms'],
  ['Huygens Ringlet', 'ringlet', 117806, 117824, 1.5, 'pds-rms'],
  ['Herschel Gap', 'gap', 118188, 118284, 0, 'pds-rms'],
  ['Herschel Ringlet', 'ringlet', 118234, 118263, 0.1, 'pds-rms'],
  ['Russell Gap', 'gap', 118590, 118628, 0, 'pds-rms'],
  ['Jeffreys Gap', 'gap', 118930, 118967, 0, 'pds-rms'],
  ['Kuiper Gap', 'gap', 119402, 119406, 0, 'pds-rms'],
  ['Laplace Gap', 'gap', 119845, 120086, 0, 'pds-rms'],
  ['Laplace Ringlet', 'ringlet', 120037, 120078, 0.8, 'pds-rms'],
  ['Bessel Gap', 'gap', 120231, 120244, 0, 'pds-rms'],
  ['Barnard Gap', 'gap', 120304, 120316, 0, 'pds-rms'],
  ['Encke Gap', 'gap', 133423, 133745, 0, 'pds-rms'],
  // a faint dusty ringlet shares Pan's orbit in the middle of the Encke Gap (seen when backlit)
  ['Pan Ringlet', 'ringlet', 133570, 133598, 0.004, 'nssdc-sats'],
  ['Keeler Gap', 'gap', 136487, 136522, 0, 'pds-rms'],
];

/**
 * The main ring boundaries (km), Cassini-era values: the PDS Ring-Moon Systems Node table, and for the C-ring
 * inner edge French et al. 2017 (Icarus 290, 14), Table 5, feature 44: 74,490.5 km (74,491 in the PDS table).
 * Until the fact-check of 2026-12-22 the C-ring inner edge stood at 74,658 km, the older figure of the NSSDC fact
 * sheet. fCore is the semi-major axis of the F ring's core, 140,221 +/- 1 km (see RING_SOURCES, 'fring'), rounded.
 * The rounded radii often quoted (A-ring inner edge 122,170 km, B-ring outer edge 117,580 km) are Wikipedia's,
 * 120 km and 10 km from the values used here.
 */
export const RING_EDGES = {
  dInner: 66900, cInner: 74490, bInner: 91975, bOuter: 117570, aInner: 122050, aOuter: 136770, fCore: 140220,
};

/**
 * The named gaps, ringlets and plateaus with their radii, for tests and for checking a ring map against the profile.
 * @type {{name:string, kind:'gap'|'ringlet'|'plateau', innerKm:number, outerKm:number, tau:number, source:string}[]}
 */
export const RING_FEATURES = FEATURES.map(([name, kind, innerKm, outerKm, tau, source]) => ({ name, kind, innerKm, outerKm, tau, source }));

/**
 * How the particles scatter light, region by region: [radius km, albedo r, g, b (linear), dust, wake], linear in
 * between, a repeated radius is a step.
 *   albedo  single-scattering albedo of the big particles used by rings.js (tuned to the published I/F, see header)
 *   dust    fraction of the optical depth in fine dust, which scatters light forwards (bright when backlit)
 *   wake    1 where the particles clump into self-gravity wakes (A and B rings; Colwell et al. 2006, Hedman et al.
 *           2007), 0 where they do not: less scattered light reaches the unlit face there (rings.js). The half
 *           value in the inner B ring is by eye (it shows dimly on the unlit face in Cassini's pictures).
 */
const REGIONS = [
  66900, 0.50, 0.48, 0.45, 1, 0, 74490, 0.50, 0.48, 0.45, 1, 0,                 // D ring: dust
  74490, 0.27, 0.25, 0.21, 0.05, 0, 90620, 0.28, 0.26, 0.215, 0.05, 0,          // C ring: dark, nearly neutral
  91975, 0.40, 0.36, 0.28, 0.03, 0,                                             // C-ring ramp: turning into B
  91975, 0.62, 0.55, 0.40, 0.015, 0.5, 99000, 0.70, 0.62, 0.45, 0.012, 0.5,     // B ring: bright, reddish tan;
  104000, 0.79, 0.70, 0.51, 0.01, 1, 116500, 0.80, 0.71, 0.52, 0.012, 1, 117570, 0.76, 0.68, 0.50, 0.015, 1, // inner third duller
  117570, 0.30, 0.28, 0.235, 0.08, 0, 120900, 0.31, 0.29, 0.245, 0.08, 0,       // Cassini Division: like the C ring
  122050, 0.44, 0.40, 0.32, 0.06, 0,                                            // its ramp: turning into A
  122050, 0.67, 0.60, 0.455, 0.03, 1, 133423, 0.65, 0.585, 0.45, 0.05, 1,       // A ring
  133423, 0.60, 0.58, 0.55, 1, 0, 133745, 0.60, 0.58, 0.55, 1, 0,               // Encke Gap: only dust
  133745, 0.65, 0.585, 0.455, 0.08, 1, 136770, 0.65, 0.59, 0.465, 0.12, 1,      // outside the Encke Gap: dustier
  136770, 0.60, 0.58, 0.55, 1, 0, 140190, 0.62, 0.60, 0.57, 1, 0,               // Roche Division and F-ring skirt: dust
  140207, 0.72, 0.70, 0.66, 0.8, 0, 140233, 0.72, 0.70, 0.66, 0.8, 0,           // F-ring core: bigger bodies too
  140250, 0.62, 0.60, 0.57, 1, 0, 140500, 0.62, 0.60, 0.57, 1, 0,
];

// ---- lookup ----------------------------------------------------------------------------------------------------------

/** Piecewise-linear table with `stride` numbers per row (radius first). At a step, the row at or below r wins. */
function lerpRow(table, stride, r, out) {
  const rows = table.length / stride;
  let lo = 0, hi = rows - 1;
  if (r <= table[0]) { for (let k = 1; k < stride; k++) out[k - 1] = table[k]; return out; }
  if (r >= table[hi * stride]) { for (let k = 1; k < stride; k++) out[k - 1] = table[hi * stride + k]; return out; }
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (table[mid * stride] <= r) lo = mid; else hi = mid; }
  const r0 = table[lo * stride], r1 = table[hi * stride];
  const f = r1 > r0 ? (r - r0) / (r1 - r0) : 0;
  for (let k = 1; k < stride; k++) out[k - 1] = table[lo * stride + k] + (table[hi * stride + k] - table[lo * stride + k]) * f;
  return out;
}

const tmp1 = [0], tmp5 = [0, 0, 0, 0, 0];

/** Normal optical depth at radius rKm (0 outside the rings and inside the gaps). */
export function ringOpticalDepthAt(rKm) {
  if (!(rKm > RING_INNER_KM && rKm < RING_OUTER_KM)) return 0;
  let tau = lerpRow(BACKGROUND, 2, rKm, tmp1)[0];
  for (const f of FEATURES) if (rKm >= f[2] && rKm < f[3]) tau = f[4];
  return tau;
}

/** Fraction of light blocked along the ring-plane normal at radius rKm (0 outside the rings). */
export function ringOpacityAt(rKm) {
  return 1 - Math.exp(-ringOpticalDepthAt(rKm));
}

/**
 * Everything the profile knows at one radius.
 * @param {number} rKm distance from Saturn's centre in the ring plane
 * @returns {{tau:number, albedo:number[], dust:number, wake:number}} normal optical depth; particle albedo colour
 *   (linear r, g, b); fraction of tau that is fine dust; 1 where the ring is clumped into wakes
 */
export function ringProfileAt(rKm) {
  const tau = ringOpticalDepthAt(rKm);
  const [r, g, b, dust, wake] = lerpRow(REGIONS, 6, Math.min(Math.max(rKm, RING_INNER_KM), RING_OUTER_KM), tmp5);
  return { tau, albedo: [r, g, b], dust, wake };
}

/**
 * Fraction of sunlight (or starlight) that gets through the rings at radius rKm on a slanted path.
 * The path through a thin sheet is 1 / |sin elevation| times longer than straight through, so
 * transmission = exp(-tau / |sin elevation|) = (1 - opacity) ^ (1 / |sin elevation|).
 * @param {number} rKm
 * @param {number} sinElevation sine of the angle between the ray and the ring plane
 */
export function ringSlantTransmission(rKm, sinElevation) {
  const tau = ringOpticalDepthAt(rKm);
  if (tau <= 0) return 1;
  return Math.exp(-tau / Math.max(Math.abs(sinElevation), 1e-6));
}

/**
 * GLSL for the shadow of the rings on their planet, for the planet's surface shader. Everything is in the planet's
 * body axes (z = north pole), lengths in equatorial radii.
 *   float ringShadow(sampler2D profile, float texels, vec3 p, vec3 sunDir, vec2 ringRange, float sunAngRadius)
 *     profile      ringProfileMipTexture() (a = opacity, with mipmaps), and texels = its width
 *     p            the point on the planet
 *     sunDir       unit vector towards the Sun
 *     ringRange    (RING_INNER_KM, RING_OUTER_KM) / the planet's equatorial radius in km
 *     sunAngRadius the Sun's angular radius in radians: blurs the shadow of each ring edge (0 for none)
 *   returns the fraction of sunlight that reaches p through the rings (1 = no shadow).
 * The ray from p to the Sun crosses the ring plane at one radius; the light is dimmed by the slanted path through
 * the sheet there, exp(-tau / |sin(Sun's elevation)|). The lookup is filtered over the stretch of ring that one
 * pixel, and the Sun's disc, cover (it reads a mip level): without that, the fine structure of the rings turns
 * into speckle where the shadow is seen at a slant. Call it unconditionally: it uses screen-space derivatives.
 */
export const RING_SHADOW_GLSL = /* glsl */ `
float ringShadow(sampler2D profile, float texels, vec3 p, vec3 sunDir, vec2 ringRange, float sunAngRadius) {
  float sz = abs(sunDir.z) < 1e-4 ? 1e-4 : sunDir.z;
  // the ray p + t * sunDir meets the ring plane z = 0 at t = -p.z / sunDir.z; t <= 0: the Sun is on p's own side
  float t = -p.z / sz;
  float r = length(p.xy + t * sunDir.xy);
  float span = ringRange.y - ringRange.x;
  float u = (r - ringRange.x) / span;
  // stretch of ring (in u) under this pixel, and under the Sun's disc as seen from p
  float blur = max(fwidth(u), 2.0 * max(t, 0.0) * sunAngRadius / (abs(sz) * span));
  float opacity = textureLod(profile, vec2(clamp(u, 0.0, 1.0), 0.5), log2(max(blur * texels, 1.0))).a;
  // opacity is for a ray straight through; the slanted path is 1 / |sin(elevation)| times longer
  float lit = pow(max(1.0 - opacity, 1e-4), 1.0 / abs(sz));
  return (t > 0.0 && u > 0.0 && u < 1.0) ? lit : 1.0;
}
`;

// ---- textures --------------------------------------------------------------------------------------------------------

const dataCache = new Map();

/**
 * The profile averaged into n equal bins from RING_INNER_KM to RING_OUTER_KM (bin i covers u = i/n .. (i+1)/n).
 * Each bin is the mean over its width, so a gap narrower than a bin still removes the right amount of material.
 * @param {number} [n] number of bins (a power of two if the result is to be mip-mapped)
 * @returns {{n:number, tau:Float32Array, opacity:Float32Array, dustTau:Float32Array, wakeTau:Float32Array, albedo:Float32Array}}
 *   mean optical depth, mean opacity (1 - exp(-tau)), mean dust and wake optical depths, and the opacity-weighted
 *   mean albedo (3 numbers per bin)
 */
export function ringProfileData(n = 4096) {
  if (dataCache.has(n)) return dataCache.get(n);
  // enough samples per bin to see a 4 km gap
  const sub = Math.max(4, Math.ceil(((RING_OUTER_KM - RING_INNER_KM) / n) / 2));
  const d = { n, tau: new Float32Array(n), opacity: new Float32Array(n), dustTau: new Float32Array(n), wakeTau: new Float32Array(n), albedo: new Float32Array(3 * n) };
  const span = RING_OUTER_KM - RING_INNER_KM;
  for (let i = 0; i < n; i++) {
    let tau = 0, op = 0, dust = 0, wake = 0, w = 0;
    const c = [0, 0, 0], cPlain = [0, 0, 0];
    for (let s = 0; s < sub; s++) {
      const p = ringProfileAt(RING_INNER_KM + ((i + (s + 0.5) / sub) / n) * span);
      const o = 1 - Math.exp(-p.tau);
      tau += p.tau; op += o; dust += p.tau * p.dust; wake += p.tau * p.wake; w += o;
      for (let k = 0; k < 3; k++) { c[k] += p.albedo[k] * o; cPlain[k] += p.albedo[k]; }
    }
    d.tau[i] = tau / sub; d.opacity[i] = op / sub; d.dustTau[i] = dust / sub; d.wakeTau[i] = wake / sub;
    // where there is no material the colour does not matter, but keep it sensible for the texture filter
    for (let k = 0; k < 3; k++) d.albedo[3 * i + k] = w > 1e-9 ? c[k] / w : cPlain[k] / sub;
  }
  dataCache.set(n, d);
  return d;
}

const texCache = new Map();

/**
 * The profile as a texture (see the header): n x 1, RGBA8, rgb = particle colour (linear), a = opacity along the
 * ring-plane normal, u = (r - RING_INNER_KM) / (RING_OUTER_KM - RING_INNER_KM). Linear filter, no mipmaps, clamped.
 * 8 bits cannot hold the faint dust rings (D ring, Roche Division: opacity below 1/255 reads as 0), which is right
 * for a shadow. One texel is (RING_OUTER_KM - RING_INNER_KM) / n km: 18 km at the default size.
 * @param {number} [n] width in texels (default 4096)
 * @returns {THREE.DataTexture}
 */
export function ringProfileTexture(n = 4096) {
  if (texCache.has(n)) return texCache.get(n);
  const d = ringProfileData(n);
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) data[4 * i + k] = Math.round(255 * d.albedo[3 * i + k]);
    data[4 * i + 3] = Math.round(255 * d.opacity[i]);
  }
  const tex = new THREE.DataTexture(data, n, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping; tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  texCache.set(n, tex);
  return tex;
}

let detail = null;

/**
 * The textures the ring mesh uses (rings.js). Both are n x 1 with a full, hand-built mip chain, so the fine radial
 * structure averages out correctly when the rings are small on screen or seen at a grazing angle.
 *   optics  RGBA half-float: r = tau, g = tau of dust, b = tau of wake-clumped material, a = 1. Floating point,
 *           because the dust rings (tau 1e-5 .. 1e-3) are far below what 8 bits can hold yet glow when backlit.
 *   color   RGBA8: rgb = particle albedo (linear), a = opacity along the normal.
 * Each mip level is the mean of the level below (albedo weighted by opacity).
 * @param {number} [n] width in texels, a power of two (default 4096)
 * @returns {{optics:THREE.DataTexture, color:THREE.DataTexture, n:number}}
 */
export function ringDetailTextures(n = 4096) {
  if (detail && detail.n === n) return detail;
  let d = ringProfileData(n);
  const optMips = [], colMips = [];
  for (let w = n; w >= 1; w >>= 1) {
    const o = new Uint16Array(4 * w), c = new Uint8Array(4 * w);
    for (let i = 0; i < w; i++) {
      o[4 * i] = THREE.DataUtils.toHalfFloat(d.tau[i]); o[4 * i + 1] = THREE.DataUtils.toHalfFloat(d.dustTau[i]);
      o[4 * i + 2] = THREE.DataUtils.toHalfFloat(d.wakeTau[i]); o[4 * i + 3] = THREE.DataUtils.toHalfFloat(1);
      for (let k = 0; k < 3; k++) c[4 * i + k] = Math.round(255 * d.albedo[3 * i + k]);
      c[4 * i + 3] = Math.round(255 * d.opacity[i]);
    }
    optMips.push({ data: o, width: w, height: 1 });
    colMips.push({ data: c, width: w, height: 1 });
    if (w > 1) d = halve(d);
  }
  const make = (mips, type) => {
    const t = new THREE.DataTexture(mips[0].data, n, 1, THREE.RGBAFormat, type);
    t.mipmaps = mips;
    t.generateMipmaps = false;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
    t.wrapS = THREE.ClampToEdgeWrapping; t.wrapT = THREE.ClampToEdgeWrapping;
    t.needsUpdate = true;
    return t;
  };
  detail = { n, optics: make(optMips, THREE.HalfFloatType), color: make(colMips, THREE.UnsignedByteType) };
  return detail;
}

/**
 * The profile texture with a full mip chain: same meaning as ringProfileTexture() (rgb = particle colour, a = opacity
 * along the normal, same u), but it can be read at a coarser level (textureLod, or automatic mip-mapping), which the
 * shadow of the rings on the planet needs (RING_SHADOW_GLSL).
 * @param {number} [n] width in texels, a power of two (default 4096)
 * @returns {THREE.DataTexture}
 */
export const ringProfileMipTexture = (n = 4096) => ringDetailTextures(n).color;

/** The next mip level of a profile: pairs of bins averaged (albedo weighted by opacity). */
function halve(d) {
  const n = d.n >> 1;
  const h = { n, tau: new Float32Array(n), opacity: new Float32Array(n), dustTau: new Float32Array(n), wakeTau: new Float32Array(n), albedo: new Float32Array(3 * n) };
  for (let i = 0; i < n; i++) {
    const a = 2 * i, b = a + 1;
    h.tau[i] = (d.tau[a] + d.tau[b]) / 2; h.opacity[i] = (d.opacity[a] + d.opacity[b]) / 2;
    h.dustTau[i] = (d.dustTau[a] + d.dustTau[b]) / 2; h.wakeTau[i] = (d.wakeTau[a] + d.wakeTau[b]) / 2;
    const w = d.opacity[a] + d.opacity[b];
    for (let k = 0; k < 3; k++) {
      h.albedo[3 * i + k] = w > 1e-9 ? (d.albedo[3 * a + k] * d.opacity[a] + d.albedo[3 * b + k] * d.opacity[b]) / w : (d.albedo[3 * a + k] + d.albedo[3 * b + k]) / 2;
    }
  }
  return h;
}
