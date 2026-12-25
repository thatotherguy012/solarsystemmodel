// "Show only …" (src/sim/filter.js), what a fleet attached to another shows on the timeline (src/sim/trips.js), and the
// sky seen from a ship in a fleet (src/sim/skyview.js). Runs offline.
//   node --test tests/numeric/filter.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installPretendBrowser } from '../lib/pretend-browser.mjs';

installPretendBrowser();
const { buildCatalog } = await import('../../src/data/catalog.js');
const { initEphemeris } = await import('../../src/sim/ephemeris.js');
const C = await import('../../src/sim/custom.js');
const { buildGroups } = await import('../../src/sim/fleets.js');
const { planetOf, whereabouts, eventWorld, filterOf, filterChoices } = await import('../../src/sim/filter.js');
const { computeMilestones } = await import('../../src/sim/milestones.js');
const { computeTrips, nextUp } = await import('../../src/sim/trips.js');
const { store, joinFleetNow, leaveFleetNow, assignFaction } = await import('../../src/sim/store.js');
const { observerState } = await import('../../src/sim/observer.js');
const { skyFrom } = await import('../../src/sim/skyview.js');
const { makeWar, WAR_T0 } = await import('../lib/war.mjs');

initEphemeris(buildCatalog());
const war = makeWar(C);
const stateAt = (jd, filter, sc = war) => ({ ...sc, ctx: C.createContext(sc.objects), jd, filter });
const byName = (n) => war.objects.find((o) => o.name === n).id;
const shown = (s) => { const f = filterOf(s); return s.objects.filter((o) => f.object(o.id)).map((o) => o.name); };
const load = () => { const s = makeWar(C); store.set({ factions: s.factions, objects: s.objects, events: s.events, ctx: C.createContext(s.objects), jd: WAR_T0, filter: null, selection: null }); return s; };

test('a filter by faction shows its ships, places, events and trips, and nothing of the others', () => {
  const s = stateAt(WAR_T0, { kind: 'faction', id: 'f-belt' }), f = filterOf(s);
  assert.equal(f.label, 'Belt Union');
  assert.deepEqual(shown(s).sort(), war.objects.filter((o) => o.faction === 'f-belt').map((o) => o.name).sort());
  assert.deepEqual(war.events.filter(f.event).length, war.events.filter((e) => e.faction === 'f-belt').length);
  const trips = computeTrips(s.objects, s.ctx, computeMilestones(s.objects, s.ctx));
  assert.ok(trips.some(f.trip) && trips.filter(f.trip).every((t) => s.ctx.byId.get(t.objId).faction === 'f-belt'));
  assert.equal(filterOf({ ...s, filter: null }), null);
  assert.equal(filterOf({ ...s, filter: { kind: 'faction', id: null } }).label, 'what is in no faction');
  assert.deepEqual(shown({ ...s, filter: { kind: 'faction', id: null } }), []);
});

test('a filter by tag shows a fleet with its ships, and by place what is there or on the way there', () => {
  const act3 = shown(stateAt(WAR_T0, { kind: 'tag', id: 'Act 3' }));
  assert.equal(act3.length, 12); // the Europa Fleet and its eleven ships
  // Second Fleet left Earth on day -14 for Mars and is on its way; Phobos Squadron has left Mars for Vesta
  const mars = stateAt(WAR_T0, { kind: 'place', id: 'mars' }), names = shown(mars);
  for (const n of ['Second Fleet', 'Red Guard', 'Olympus Base', 'Phobos Anchorage', 'Vesta Raiders']) assert.ok(names.includes(n), `${n} is at Mars or bound for it`);
  for (const n of ['Phobos Squadron', 'Home Guard', 'Gateway Station', 'Ceres Defence']) assert.ok(!names.includes(n), `${n} is not`);
  assert.deepEqual(whereabouts(byName('Second Fleet'), WAR_T0, mars.ctx), { moving: true, from: 'earth', to: 'mars' });
  assert.deepEqual(whereabouts(byName('Phobos Anchorage'), WAR_T0, mars.ctx), { at: 'mars' });
  assert.equal(planetOf('europa'), 'jupiter');
  assert.equal(eventWorld({ place: 'moon', jd: WAR_T0 }, mars.ctx), 'earth');
  assert.equal(eventWorld({ place: byName('Olympus Base'), jd: WAR_T0 }, mars.ctx), 'mars');
  assert.equal(eventWorld({ jd: WAR_T0 }, mars.ctx), null);
});

test('what there is to choose from: each with its number of ships, a fleet counted by the ships in it', () => {
  const c = filterChoices(stateAt(WAR_T0, null));
  const ships = (id) => war.objects.filter((o) => o.faction === id && o.type === 'ship').length;
  // (in words that say what is counted: ships, or things where there are no ships)
  assert.deepEqual(c.factions.map((f) => [f.name, f.text]), war.factions.map((f) => [f.name, `${ships(f.id)} ships`]));
  assert.equal(c.none, '');
  assert.equal(c.tags.find((t) => t.id === 'Act 3').text, '11 ships');
  assert.equal(c.places.reduce((n, p) => n + (/ship/.test(p.text) ? parseInt(p.text, 10) : 0), 0), war.objects.filter((o) => o.type === 'ship').length);
  assert.ok(c.places.every((p) => p.name && /^\d+ (ship|thing)s?$/.test(p.text)));
});

test('a fleet that changed sides shows in each faction the trips it made for it', () => {
  load();
  const id = byName('Vesta Raiders'), t = WAR_T0 + 3;
  assignFaction([id], 'f-mars', t);
  const s = store.get(), trips = computeTrips(s.objects, s.ctx, computeMilestones(s.objects, s.ctx)).filter((x) => x.objId === id);
  assert.equal(trips.length, 2);
  const of = (f) => trips.filter(filterOf({ ...s, filter: { kind: 'faction', id: f } }).trip).map((x) => `${x.from} ${x.to}`);
  assert.deepEqual(of('f-belt'), ['Vesta Mars']);
  assert.deepEqual(of('f-mars'), ['Mars Vesta']);
});

test('a fleet attached to another has that one\'s trips on its lane while it is attached, and they are counted once', () => {
  load();
  const lead = byName('First Fleet'), other = byName('Home Guard');
  assert.ok(joinFleetNow([other], lead));
  const s = store.get();
  assert.equal(buildGroups(s.objects, s.factions).at(WAR_T0 + 1).leaderOf(other), lead);
  const trips = computeTrips(s.objects, s.ctx, computeMilestones(s.objects, s.ctx));
  const own = trips.filter((t) => t.objId === lead), shared = trips.filter((t) => t.objId === other);
  assert.deepEqual(own.map((t) => [t.a, t.b, t.from, t.to]), shared.map((t) => [t.a, t.b, t.from, t.to]));
  assert.ok(own.length === 2 && own.every((t) => !t.shared) && shared.every((t) => t.shared === lead));
  assert.equal(trips.some((t) => s.ctx.byId.get(t.objId).type === 'ship' && buildGroups(s.objects, s.factions).at(t.a).fleetOf(t.objId)), false, 'no ship in a fleet has a bar of its own');
  assert.notEqual(nextUp(trips, [], WAR_T0 + 40.9)?.departure?.objId, other, 'what comes next names the fleet that sets the course');
});

test('a ship detached under way finishes the trip: one bar on its own lane, from the same place to the same place', () => {
  load();
  const fleet = byName('Second Fleet');
  const before = store.get(), g = buildGroups(before.objects, before.factions).at(WAR_T0), mine = g.shipsOf(fleet)[0];
  leaveFleetNow([mine]);
  const s = store.get(), trips = computeTrips(s.objects, s.ctx, computeMilestones(s.objects, s.ctx));
  const its = trips.filter((t) => t.objId === mine), lead = trips.find((t) => t.objId === fleet);
  assert.equal(its.length, 1);
  assert.deepEqual([its[0].from, its[0].to], ['Earth', 'Mars']);
  assert.ok(Math.abs(its[0].b - lead.b) < 1e-6 && Math.abs(its[0].a - WAR_T0) < 1e-6);
});

test('the sky from a ship in a fleet is the fleet\'s sky, under thrust too; other fleets are listed once, not ship by ship', () => {
  const ctx = C.createContext(war.objects), g = buildGroups(war.objects, war.factions);
  for (const [name, jd] of [['Home Guard', WAR_T0], ['Second Fleet', WAR_T0], ['Second Fleet', WAR_T0 + 20]]) {
    const fleet = byName(name), ship = g.at(jd).shipsOf(fleet)[3];
    const a = observerState({ kind: 'object', id: fleet }, jd, ctx), b = observerState({ kind: 'object', id: ship }, jd, ctx);
    assert.ok(a.ok && b.ok, `${a.label} / ${b.label}`);
    assert.ok(Math.hypot(...a.pos.map((x, i) => x - b.pos[i])) * 149597870.7 < 1, `${name}: the same place`);
    assert.deepEqual(a.axes.up.map((x) => x.toFixed(6)), b.axes.up.map((x) => x.toFixed(6)));
    const sky = skyFrom(b, jd, ctx), objects = sky.entries.filter((e) => e.kind === 'object');
    assert.ok(objects.length > 20 && objects.length < 60, `${objects.length} of the user's objects are named`);
    assert.ok(objects.every((e) => g.at(jd).fleetOf(e.id) == null), 'no ship of a fleet beside its fleet');
    assert.ok(!objects.some((e) => e.id === fleet), 'its own fleet is where it is itself');
  }
});
