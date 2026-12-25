// The pretend war and the pretend small story. Runs in the page; needs window.__ssm (page opened with ?test=1).
// Positions, distances and travel times are worked out from the tool's own planets; names and numbers are invented.
(() => {
  const { api, exampleScenario } = window.__ssm;
  const AU = 1.495978707e11, G = 9.80665, T0 = 2461396.5 + 1; // 2026-12-23 00:00
  const min = (x) => Math.round(x * 1440) / 1440;
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const arrive = (from, to, dep, g) => { const p = api.getPosition(from, dep); let T = 20; for (let i = 0; i < 40; i++) T = 2 * Math.sqrt((dist(p, api.getPosition(to, dep + T)) * AU) / (g * G)) / 86400; return min(dep + T); };
  // legs: [['earth', dep], ['mars', stayDays], ['ceres']]
  const route = (g, legs) => {
    const stops = [{ ref: legs[0][0], arriveJd: null, departJd: min(T0 + legs[0][1]) }];
    for (let i = 1; i < legs.length; i++) { const a = arrive(legs[i - 1][0], legs[i][0], stops[i - 1].departJd, g); stops.push({ ref: legs[i][0], arriveJd: a, departJd: legs[i][1] != null ? min(a + legs[i][1]) : null }); }
    return { kind: 'route', profile: 'brachistochrone', accelG: g, stops };
  };
  const at = (parent, label = 'Orbit') => ({ kind: 'colocated', parent, label });
  const base = { notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true };
  const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');

  const factions = [
    { id: 'navy', name: 'Navy', color: '#ff9447', notes: 'Earth and the Moon. Strong, slow to decide, short of tankers.' },
    { id: 'mars', name: 'Mars Republic', color: '#f0607e', notes: 'Independent for eleven years. Fights near home.' },
    { id: 'belt', name: 'Belt Union', color: '#4fd18b', notes: 'Ceres, Vesta and Pallas. Many small ships, no big ones.' },
    { id: 'jove', name: 'Jovian League', color: '#5cc8e8', notes: 'The four big moons. Neutral until February.' },
    { id: 'trade', name: 'Free Traders', color: '#e8c547', notes: 'Sell to everyone. Nobody trusts them, everybody needs them.' },
  ];
  const names = {
    navy: 'Resolute Audacious Vigilant Intrepid Steadfast Gallant Warden Halberd Sovereign Tempest Bulwark Sabre Lodestar Monitor Paragon Defiant Cutlass Ironside Valour Relentless Harrier Kestrel Osprey Merlin Peregrine Goshawk Buzzard Falcon Heron Petrel Skua Gannet Shrike Lancer Dragoon Hussar Grenadier Fusilier Sentinel Guardian Rampart Bastion Citadel Palisade Redoubt Ravelin Barbican Picket Outrider Pathfinder Vanguard Sapper Pioneer Marksman Drummer Standard Pennant Bugle'.split(' '),
    mars: 'Ares Tharsis Hellas Arsia Pavonis Ascraeus Elysium Argyre Isidis Chryse Utopia Syrtis Meridiani Noctis Candor Ophir Melas Coprates Ganges Eos Tempe Arcadia Amazonis Cydonia Nilosyrtis Hesperia Gusev Holden'.split(' '),
    belt: 'Rockhopper Longshot Pickaxe Tumbler Drillhand Slag Cinder Ember Nugget Cobalt Nickel Gravel Shale Flint Quartz Basalt Jasper Onyx Obsidian Feldspar Granite Schist Pumice Marl Chert'.split(' '),
    jove: 'Amalthea Himalia Thebe Metis Leda Elara Carme Ananke Sinope Lysithea Pasiphae Themisto Callirrhoe Megaclite Taygete Chaldene Harpalyke Kalyke Iocaste Erinome Isonoe Praxidike Autonoe Thyone Hermippe Aitne Eurydome Euanthe'.split(' '),
    trade: 'Marigold|Fair Copy|Second Chance|Long Credit|Bill of Lading|Honest Broker|Penny Plain|Tuppence Coloured|Net Thirty|Sweet Reason|Petty Cash|Paid in Full'.split('|'),
  };
  const taken = { navy: 0, mars: 0, belt: 0, jove: 0, trade: 0 };
  const objects = [], events = [];
  const color = (f) => factions.find((x) => x.id === f)?.color ?? '#9aa6b8';
  const add = (o) => { objects.push({ ...base, color: color(o.faction), ...o }); return o.id; };
  const fleet = (f, name, n, g, motion, tags = []) => {
    const id = `fl-${slug(name)}`;
    add({ id, name, type: 'fleet', faction: f, tags, drive: { kind: 'torch', accelG: g }, motion });
    for (let i = 0; i < n; i++) { const nm = names[f][taken[f]++]; add({ id: `sh-${slug(nm)}`, name: nm, type: 'ship', faction: f, fleet: id, tags, drive: { kind: 'torch', accelG: g }, motion: { kind: 'colocated', parent: id, label: 'In the fleet' } }); }
  };
  const ship = (f, g, motion, tags = [], type = 'ship') => { const nm = names[f][taken[f]++]; add({ id: `sh-${slug(nm)}`, name: nm, type, faction: f, tags, drive: { kind: 'torch', accelG: g }, motion }); };
  const place = (f, name, type, motion, tags = []) => add({ id: `pl-${slug(name)}`, name, type, faction: f, tags, motion });

  // 14 fleets
  fleet('navy', 'First Fleet', 20, 0.012, route(0.012, [['earth', 41], ['mars', 25], ['ceres']]), ['Act 2']);
  fleet('navy', 'Second Fleet', 14, 0.008, route(0.008, [['earth', -14], ['mars', 60], ['earth']]), ['Act 1']);
  fleet('navy', 'Third Fleet', 9, 0.01, route(0.01, [['earth', -22], ['ceres', 45], ['vesta']]), ['Act 1']);
  fleet('navy', 'Home Guard', 8, 0.02, at('earth'));
  fleet('mars', 'Red Guard', 12, 0.02, at('mars'));
  fleet('mars', 'Phobos Squadron', 6, 0.009, route(0.009, [['mars', -9], ['vesta', 30], ['mars']]), ['Act 1']);
  fleet('mars', 'Valles Flotilla', 5, 0.01, route(0.01, [['mars', 28], ['earth']]), ['Act 2']);
  fleet('belt', 'Ceres Defence', 9, 0.02, at('ceres'));
  fleet('belt', 'Vesta Raiders', 4, 0.014, route(0.014, [['vesta', -5], ['mars', 12], ['vesta']]), ['Act 1']);
  fleet('belt', 'Long Haul Convoy', 6, 0.006, route(0.006, [['ceres', 12], ['jupiter']]), ['Act 2']);
  fleet('jove', 'Europa Fleet', 11, 0.012, route(0.012, [['jupiter', 52], ['ceres']]), ['Act 3']);
  fleet('jove', 'Callisto Pickets', 5, 0.02, at('callisto'));
  fleet('jove', 'Ganymede Lancers', 7, 0.01, route(0.01, [['jupiter', -12], ['mars', 40], ['jupiter']]), ['Act 2']);
  fleet('trade', 'Spice Convoy', 3, 0.007, route(0.007, [['earth', 6], ['jupiter', 20], ['earth']]));
  // single ships
  ship('navy', 0.05, route(0.05, [['earth', 3], ['mars', 4], ['earth']]), ['Courier']); ship('navy', 0.05, route(0.05, [['mars', -2], ['earth']]), ['Courier']);
  ship('navy', 0.02, at('moon')); ship('navy', 0.03, route(0.03, [['earth', -8], ['venus']]), ['Scout']); ship('navy', 0.02, at('earth')); ship('navy', 0.02, at('earth'));
  ship('mars', 0.04, route(0.04, [['mars', -3], ['ceres', 6], ['mars']]), ['Courier']); ship('mars', 0.02, at('mars')); ship('mars', 0.02, at('mars')); ship('mars', 0.03, route(0.03, [['mars', 17], ['jupiter']]), ['Envoy', 'Act 2']);
  ship('belt', 0.02, at('ceres')); ship('belt', 0.02, at('ceres')); ship('belt', 0.02, at('vesta')); ship('belt', 0.02, at('pallas')); ship('belt', 0.03, route(0.03, [['pallas', -6], ['earth']]), ['Smuggler', 'Act 1']);
  ship('jove', 0.02, at('ganymede')); ship('jove', 0.02, at('europa')); ship('jove', 0.04, route(0.04, [['jupiter', 9], ['earth']]), ['Envoy', 'Act 2']);
  for (const [g, r] of [[0.01, [['earth', -11], ['mars', 9], ['earth']]], [0.012, [['mars', -7], ['ceres', 8], ['earth']]], [0.015, [['earth', 2], ['venus', 5], ['mercury']]], [0.008, [['jupiter', -16], ['earth']]], [0.01, [['ceres', 20], ['mars']]], [0.012, [['venus', 8], ['earth']]]]) ship('trade', g, route(g, r), ['Freight']);
  // bases and stations
  place('navy', 'Gateway Station', 'station', at('earth')); place('navy', 'Tsiolkovsky Yards', 'habitat', { kind: 'lagrange', primary: 'earth', secondary: 'moon', point: 'L2' }, ['Shipyard']); place('navy', 'Shackleton Base', 'base', { ...at('moon', 'Surface'), lat: -89.6, lon: 0 });
  place('mars', 'Olympus Base', 'base', { ...at('mars', 'Surface'), lat: 18.65, lon: 226.2 }); place('mars', 'Phobos Anchorage', 'station', at('phobos'), ['Shipyard']);
  place('belt', 'Occator City', 'base', at('ceres', 'Surface')); place('belt', 'Vesta Mining Camp', 'base', at('vesta', 'Surface')); place('belt', 'Pallas Relay', 'station', at('pallas'));
  place('jove', 'Valhalla Dock', 'base', at('callisto', 'Surface'), ['Shipyard']); place('jove', 'Ganymede High', 'station', at('ganymede'));
  place('trade', 'The Exchange', 'station', at('venus')); place('trade', 'Hermes Depot', 'station', at('mercury'));

  [[-21, 'Ceres closes its docks', 'belt', 'ceres'], [-18, 'The Pallas letter', 'belt', 'pallas'], [-14, 'Second Fleet sails', 'navy', 'earth'], [-9, 'Phobos Squadron slips out', 'mars', 'mars'], [-5, 'Raiders leave Vesta', 'belt', 'vesta'], [-3, 'Admiral Okoye relieved', 'navy', 'earth'], [-1, 'Trader price panic', 'trade', 'venus'],
    [2, 'Ultimatum to Ceres', 'navy', 'ceres'], [4, 'Mars breaks off talks', 'mars', 'mars'], [5.5, 'First shots off Mars', 'mars', 'mars'], [6, 'Hellas burns', 'mars', 'mars'], [6.4, 'Lost with all hands', 'navy', 'mars'], [7, 'The Resolute mutiny', 'navy', 'earth'], [9, 'Ganymede votes', 'jove', 'jupiter'], [12, 'Convoy sails for Jupiter', 'belt', 'ceres'],
    [25, 'Landing at Olympus', 'navy', 'mars'], [27, 'Olympus holds', 'mars', 'mars'], [17, 'Envoy leaves Mars', 'mars', 'mars'], [21, 'Siege of Ceres begins', 'navy', 'ceres'], [23, 'Food runs short', 'belt', 'ceres'], [28, 'Valles Flotilla runs for Earth', 'mars', 'mars'], [33, 'The Exchange is sold', 'trade', 'venus'], [38, 'Jupiter joins the war', 'jove', 'jupiter'], [41, 'First Fleet sails', 'navy', 'earth'],
    [45, 'Night of the drones', 'mars', 'earth'], [46, 'Shackleton goes dark', 'navy', 'moon'], [47, 'Yards on fire', 'navy', 'moon'], [48, 'The count of the dead', 'navy', 'earth'], [52, 'Europa Fleet sails', 'jove', 'jupiter'], [58, 'Ceres surrenders', 'belt', 'ceres'], [61, 'Occator rises again', 'belt', 'ceres'], [68, 'Spy in the League', 'jove', 'jupiter'], [98, 'Battle of Ceres opens', 'jove', 'ceres'], [99, 'The line breaks', 'navy', 'ceres'], [100, 'Ceres changes hands', 'jove', 'ceres'], [86, 'Traders cut credit', 'trade', 'venus'], [104, 'Ceasefire talks', 'mars', 'mars'], [108, 'Talks fail', 'mars', 'mars'], [113, 'Last raid', 'belt', 'vesta'], [118, 'Armistice signed', 'trade', 'venus'], [130, 'The fleets go home', 'navy', 'earth']]
    .forEach(([d, title, faction, pl], i) => events.push({ id: `ev${i}`, jd: min(T0 + d + 0.375), title, notes: '', color: color(faction), faction, place: pl }));

  const doc = (name, objects, events, extra = {}) => ({ version: 1, ephemeris: 2, name, objects, events, view: { jd: T0, focus: 'sun', selection: null, cameraDistance: 3.5, markerPx: 4, sidebarCollapsed: true, inspectorCollapsed: false, ...extra } });

  // the small story: the example, with three factions and three ships in its one fleet
  const small = () => {
    const ex = exampleScenario(T0), F = [{ id: 'navy', name: 'Navy', color: '#ff9447', notes: '' }, { id: 'trade', name: 'Traders', color: '#e8c547', notes: '' }, { id: 'col', name: 'Colonies', color: '#f0607e', notes: 'Olympus and whoever will stand with it.' }];
    const who = { 'ex-ardent': 'navy', 'ex-perimeter': 'navy', 'ex-gateway': 'navy', 'ex-hermes': 'trade', 'ex-vesta': 'trade', 'ex-olympus': 'col' };
    const obs = ex.objects.map((o) => (who[o.id] ? { ...o, faction: who[o.id], color: F.find((f) => f.id === who[o.id]).color } : o));
    const i = obs.findIndex((o) => o.id === 'ex-perimeter');
    obs.splice(i + 1, 0, ...['Lynx', 'Otter', 'Marten'].map((n) => ({ ...base, id: `sh-${n.toLowerCase()}`, name: n, type: 'ship', color: '#ff9447', faction: 'navy', fleet: 'ex-perimeter', drive: { kind: 'torch', accelG: 0.5 }, motion: { kind: 'colocated', parent: 'ex-perimeter', label: 'In the fleet' } })));
    const evs = ex.events.map((e) => (/^ev-ardent/.test(e.id) ? { ...e, faction: 'navy', color: '#ff9447' } : /hermes/.test(e.id) ? { ...e, faction: 'trade', color: '#e8c547' } : e));
    return { factions: F, doc: doc('Example scenario', obs, evs) };
  };
  const plain = () => { const ex = exampleScenario(T0); return { factions: [], doc: doc('Example scenario', ex.objects, ex.events) }; };
  window.__stories = { war: () => ({ factions, doc: doc('The Ceres War', objects, events) }), small, plain, T0 };
})();
