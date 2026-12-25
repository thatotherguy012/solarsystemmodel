// A war for the tests and the measurements: five factions, 14 fleets, 143 ships, 12 bases and stations, 41 events.
// Names and numbers are invented; places and travel times are worked out by the tool itself.
//   makeWar(C, { groups: true })   with factions, and ships that are members of their fleets
//   makeWar(C, { groups: false })  the same war as a version without factions holds it: ships docked at their fleets
import { parseDateToJd } from '../../src/astro/time.js';

export const WAR_T0 = 2461397.5; // 2026-12-23 00:00 UTC

const FACTIONS = [
  { id: 'f-navy', name: 'Navy', color: '#ff9447', notes: 'Earth and the Moon. Strong, slow to decide, short of tankers.' },
  { id: 'f-mars', name: 'Mars Republic', color: '#f0607e', notes: 'Independent for eleven years. Fights near home.' },
  { id: 'f-belt', name: 'Belt Union', color: '#4fd18b', notes: 'Ceres, Vesta and Pallas. Many small ships, no big ones.' },
  { id: 'f-jove', name: 'Jovian League', color: '#5cc8e8', notes: 'The four big moons. Neutral until February.' },
  { id: 'f-trade', name: 'Free Traders', color: '#e8c547', notes: 'Sell to everyone. Nobody trusts them, everybody needs them.' },
];
const NAMES = {
  navy: 'Resolute Audacious Vigilant Intrepid Steadfast Gallant Warden Halberd Sovereign Tempest Bulwark Sabre Lodestar Monitor Paragon Defiant Cutlass Ironside Valour Relentless Harrier Kestrel Osprey Merlin Peregrine Goshawk Buzzard Falcon Heron Petrel Skua Gannet Shrike Lancer Dragoon Hussar Grenadier Fusilier Sentinel Guardian Rampart Bastion Citadel Palisade Redoubt Ravelin Barbican Picket Outrider Pathfinder Vanguard Sapper Pioneer Marksman Drummer Standard Pennant Bugle'.split(' '),
  mars: 'Ares Tharsis Hellas Arsia Pavonis Ascraeus Elysium Argyre Isidis Chryse Utopia Syrtis Meridiani Noctis Candor Ophir Melas Coprates Ganges Eos Tempe Arcadia Amazonis Cydonia Nilosyrtis Hesperia Gusev Holden'.split(' '),
  belt: 'Rockhopper Longshot Pickaxe Tumbler Drillhand Slag Cinder Ember Nugget Cobalt Nickel Gravel Shale Flint Quartz Basalt Jasper Onyx Obsidian Feldspar Granite Schist Pumice Marl Chert'.split(' '),
  jove: 'Amalthea Himalia Thebe Metis Leda Elara Carme Ananke Sinope Lysithea Pasiphae Themisto Callirrhoe Megaclite Taygete Chaldene Harpalyke Kalyke Iocaste Erinome Isonoe Praxidike Autonoe Thyone Hermippe Aitne Eurydome Euanthe'.split(' '),
  trade: 'Marigold|Fair Copy|Second Chance|Long Credit|Bill of Lading|Honest Broker|Penny Plain|Tuppence Coloured|Net Thirty|Sweet Reason|Petty Cash|Paid in Full'.split('|'),
};
// [faction, name, ships, g, trip or place, tags]; a trip: [[world, day it leaves], [world, days it stays], … [world]]
const FLEETS = [
  ['navy', 'First Fleet', 20, 0.012, [['earth', 41], ['mars', 25], ['ceres']], ['Act 2']],
  ['navy', 'Second Fleet', 14, 0.008, [['earth', -14], ['mars', 60], ['earth']], ['Act 1']],
  ['navy', 'Third Fleet', 9, 0.01, [['earth', -22], ['ceres', 45], ['vesta']], ['Act 1']],
  ['navy', 'Home Guard', 8, 0.02, 'earth', []],
  ['mars', 'Red Guard', 12, 0.02, 'mars', []],
  ['mars', 'Phobos Squadron', 6, 0.009, [['mars', -9], ['vesta', 30], ['mars']], ['Act 1']],
  ['mars', 'Valles Flotilla', 5, 0.01, [['mars', 28], ['earth']], ['Act 2']],
  ['belt', 'Ceres Defence', 9, 0.02, 'ceres', []],
  ['belt', 'Vesta Raiders', 4, 0.014, [['vesta', -5], ['mars', 12], ['vesta']], ['Act 1']],
  ['belt', 'Long Haul Convoy', 6, 0.006, [['ceres', 12], ['jupiter']], ['Act 2']],
  ['jove', 'Europa Fleet', 11, 0.012, [['jupiter', 52], ['ceres']], ['Act 3']],
  ['jove', 'Callisto Pickets', 5, 0.02, 'callisto', []],
  ['jove', 'Ganymede Lancers', 7, 0.01, [['jupiter', -12], ['mars', 40], ['jupiter']], ['Act 2']],
  ['trade', 'Spice Convoy', 3, 0.007, [['earth', 6], ['jupiter', 20], ['earth']], []],
];
const SHIPS = [
  ['navy', 0.05, [['earth', 3], ['mars', 4], ['earth']], ['Courier']], ['navy', 0.05, [['mars', -2], ['earth']], ['Courier']],
  ['navy', 0.02, 'moon'], ['navy', 0.03, [['earth', -8], ['venus']], ['Scout']], ['navy', 0.02, 'earth'], ['navy', 0.02, 'earth'],
  ['mars', 0.04, [['mars', -3], ['ceres', 6], ['mars']], ['Courier']], ['mars', 0.02, 'mars'], ['mars', 0.02, 'mars'], ['mars', 0.03, [['mars', 17], ['jupiter']], ['Envoy', 'Act 2']],
  ['belt', 0.02, 'ceres'], ['belt', 0.02, 'ceres'], ['belt', 0.02, 'vesta'], ['belt', 0.02, 'pallas'], ['belt', 0.03, [['pallas', -6], ['earth']], ['Smuggler', 'Act 1']],
  ['jove', 0.02, 'ganymede'], ['jove', 0.02, 'europa'], ['jove', 0.04, [['jupiter', 9], ['earth']], ['Envoy', 'Act 2']],
  ['trade', 0.01, [['earth', -11], ['mars', 9], ['earth']], ['Freight']], ['trade', 0.012, [['mars', -7], ['ceres', 8], ['earth']], ['Freight']],
  ['trade', 0.015, [['earth', 2], ['venus', 5], ['mercury']], ['Freight']], ['trade', 0.008, [['jupiter', -16], ['earth']], ['Freight']],
  ['trade', 0.01, [['ceres', 20], ['mars']], ['Freight']], ['trade', 0.012, [['venus', 8], ['earth']], ['Freight']],
];
const at = (parent, label = 'In orbit (unspecified)') => ({ kind: 'colocated', parent, label });
const PLACES = [
  ['navy', 'Gateway Station', 'station', at('earth')], ['navy', 'Tsiolkovsky Yards', 'habitat', { kind: 'lagrange', primary: 'earth', secondary: 'moon', point: 'L2' }, ['Shipyard']], ['navy', 'Shackleton Base', 'base', { ...at('moon', 'Surface'), lat: -89.6, lon: 0 }],
  ['mars', 'Olympus Base', 'base', { ...at('mars', 'Surface'), lat: 18.65, lon: 226.2 }], ['mars', 'Phobos Anchorage', 'station', at('phobos'), ['Shipyard']],
  ['belt', 'Occator City', 'base', at('ceres', 'Surface')], ['belt', 'Vesta Mining Camp', 'base', at('vesta', 'Surface')], ['belt', 'Pallas Relay', 'station', at('pallas')],
  ['jove', 'Valhalla Dock', 'base', at('callisto', 'Surface'), ['Shipyard']], ['jove', 'Ganymede High', 'station', at('ganymede')],
  ['trade', 'The Exchange', 'station', at('venus')], ['trade', 'Hermes Depot', 'station', at('mercury')],
];
const EVENTS = [[-21, 'Ceres closes its docks', 'belt', 'ceres'], [-18, 'The Pallas letter', 'belt', 'pallas'], [-14, 'Second Fleet sails', 'navy', 'earth'], [-9, 'Phobos Squadron slips out', 'mars', 'mars'], [-5, 'Raiders leave Vesta', 'belt', 'vesta'], [-3, 'Admiral Okoye relieved', 'navy', 'earth'], [-1, 'Trader price panic', 'trade', 'venus'],
  [2, 'Ultimatum to Ceres', 'navy', 'ceres'], [4, 'Mars breaks off talks', 'mars', 'mars'], [5.5, 'First shots off Mars', 'mars', 'mars'], [6, 'Hellas burns', 'mars', 'mars'], [6.4, 'Lost with all hands', 'navy', 'mars'], [7, 'The Resolute mutiny', 'navy', 'earth'], [9, 'Ganymede votes', 'jove', 'jupiter'], [12, 'Convoy sails for Jupiter', 'belt', 'ceres'],
  [17, 'Envoy leaves Mars', 'mars', 'mars'], [21, 'Siege of Ceres begins', 'navy', 'ceres'], [23, 'Food runs short', 'belt', 'ceres'], [25, 'Landing at Olympus', 'navy', 'mars'], [27, 'Olympus holds', 'mars', 'mars'], [28, 'Valles Flotilla runs for Earth', 'mars', 'mars'], [33, 'The Exchange is sold', 'trade', 'venus'], [38, 'Jupiter joins the war', 'jove', 'jupiter'], [41, 'First Fleet sails', 'navy', 'earth'],
  [45, 'Night of the drones', 'mars', 'earth'], [46, 'Shackleton goes dark', 'navy', 'moon'], [47, 'Yards on fire', 'navy', 'moon'], [48, 'The count of the dead', 'navy', 'earth'], [52, 'Europa Fleet sails', 'jove', 'jupiter'], [58, 'Ceres surrenders', 'belt', 'ceres'], [61, 'Occator rises again', 'belt', 'ceres'], [68, 'Spy in the League', 'jove', 'jupiter'],
  [86, 'Traders cut credit', 'trade', 'venus'], [98, 'Battle of Ceres opens', 'jove', 'ceres'], [99, 'The line breaks', 'navy', 'ceres'], [100, 'Ceres changes hands', 'jove', 'ceres'], [104, 'Ceasefire talks', 'mars', 'mars'], [108, 'Talks fail', 'mars', 'mars'], [113, 'Last raid', 'belt', 'vesta'], [118, 'Armistice signed', 'trade', 'venus'], [130, 'The fleets go home', 'navy', 'earth']];

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');

/** @param {Object} C src/sim/custom.js, with the catalogue of worlds loaded */
export function makeWar(C, { groups = true, fleets = FLEETS, name = 'The Ceres War' } = {}) {
  const none = C.createContext([]);
  const motionOf = (where, g) => {
    if (typeof where === 'string') return at(where);
    const stops = where.map(([ref, day], i) => ({ ref, ...(i === 0 ? { departStr: String(WAR_T0 + day) } : day != null ? { departStr: `+${day}` } : {}) }));
    const res = C.resolveRoute({ profile: 'thrust', accelG: g, stops }, none, parseDateToJd);
    if (res.errors.length) throw new Error(res.errors.join(' '));
    return { kind: 'route', profile: 'thrust', accelG: g, stops: res.stops };
  };
  const base = { notes: '', existsFromJd: null, existsUntilJd: null, showPath: true };
  const objects = [], taken = { navy: 0, mars: 0, belt: 0, jove: 0, trade: 0 };
  const color = (f) => FACTIONS.find((x) => x.id === `f-${f}`).color;
  const add = (f, o) => objects.push({ ...base, color: color(f), ...o, ...(groups ? { faction: `f-${f}` } : {}) });
  for (const [f, fleetName, n, g, where, tags] of fleets) {
    const id = `fl-${slug(fleetName)}`;
    add(f, { id, name: fleetName, type: 'fleet', tags, drive: { kind: 'torch', accelG: g }, motion: motionOf(where, g) });
    for (let i = 0; i < n; i++) {
      const s = NAMES[f][taken[f]++];
      add(f, { id: `sh-${slug(s)}`, name: s, type: 'ship', tags, drive: { kind: 'torch', accelG: g }, motion: groups ? { kind: 'colocated', parent: id, joined: true } : { kind: 'colocated', parent: id, label: 'In the fleet' } });
    }
  }
  for (const [f, g, where, tags = []] of SHIPS) {
    const s = NAMES[f][taken[f]++];
    add(f, { id: `sh-${slug(s)}`, name: s, type: 'ship', tags, drive: { kind: 'torch', accelG: g }, motion: motionOf(where, g) });
  }
  for (const [f, s, type, motion, tags = []] of PLACES) add(f, { id: `pl-${slug(s)}`, name: s, type, tags, motion });
  const events = EVENTS.map(([d, title, f, place], i) => ({ id: `ev-${i}`, jd: WAR_T0 + d + 0.375, title, notes: '', color: color(f), ...(groups ? { faction: `f-${f}`, place } : {}) }));
  return {
    version: 1, ephemeris: 3, upgrade: 2, name, objects, events, ...(groups ? { factions: FACTIONS.map((x) => ({ ...x })) } : {}),
    view: { jd: WAR_T0, focus: 'sun', selection: null, cameraDistance: 3.5, markerPx: 4, sheets: true, sidebarCollapsed: true, inspectorCollapsed: false },
  };
}
