// Ships in fleets, with dates; fleets attached to one another; and what becomes of both when something is deleted or a
// fleet's past is changed (src/sim/fleets.js). Runs offline.
//   node --test tests/numeric/fleets.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installPretendBrowser } from '../lib/pretend-browser.mjs';

installPretendBrowser();
const { buildCatalog } = await import('../../src/data/catalog.js');
const { initEphemeris } = await import('../../src/sim/ephemeris.js');
const C = await import('../../src/sim/custom.js');
const F = await import('../../src/sim/fleets.js');
const { planCourse, planCutEngines, finalCourse } = await import('../../src/sim/commands.js');
const { withoutObject, describeDeletion } = await import('../../src/sim/dependants.js');
const { computeTrajectoryNow } = await import('../../src/sim/trajectory.js');
const { civilToJd, parseDateToJd } = await import('../../src/astro/time.js');
const { makeWar, WAR_T0 } = await import('../lib/war.mjs');

initEphemeris(buildCatalog());
const T = civilToJd(2187, 3, 14);
const KM = 1 / 149597870.7;
const EXACT = 1e-6; // km: a millimetre
const base = { color: '#ff8800', notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true };
const ship = (id, name, motion, extra = {}) => ({ ...base, id, name, type: 'ship', drive: { kind: 'torch', accelG: 0.3 }, motion, ...extra });
const fleet = (id, name, motion, extra = {}) => ({ ...ship(id, name, motion, extra), type: 'fleet' });
const at = (parent) => ({ kind: 'colocated', parent, label: 'Docked' });
const orbit = (parent, aKm) => ({ kind: 'orbit', parent, aKm, e: 0, iDeg: 0, omDeg: 0, wDeg: 0, m0Deg: 0, epochJd: T });
const inFleet = (id) => ({ kind: 'colocated', parent: id, joined: true });
function route(stops, profile = 'thrust', accelG = 0.01, objects = []) {
  const res = C.resolveRoute({ profile, accelG, stops }, C.createContext(objects), parseDateToJd);
  assert.deepEqual(res.errors, []);
  return { kind: 'route', profile, ...(accelG ? { accelG } : {}), stops: res.stops };
}
const trip = (from, dep, ...rest) => route([{ ref: from, departStr: String(T + dep) }, ...rest]);
/** Every leg worked out in full, as the background jobs do. */
function settle(ctx) {
  for (let pass = 0; pass < 3; pass++) {
    const all = [...ctx.byId.values()];
    for (const o of ctx.byId.values()) for (const n of C.keptRefsOf(o.motion)) { const g = C.keptDef(n); if (g) all.push(g); }
    for (const o of all) {
      if (o.motion?.kind !== 'route' || C.isSetAside(o.id, ctx)) continue;
      for (let i = 0; i < o.motion.stops.length - 1; i++) {
        const A = o.motion.stops[i], B = o.motion.stops[i + 1];
        if (A.departJd == null || !(B.arriveJd > A.departJd)) continue;
        const leg = C.legData(o, i, ctx);
        if (leg.thrustParams) computeTrajectoryNow('thrust', leg.thrustParams);
        if (leg.nbodyParams) computeTrajectoryNow('ballistic', leg.nbodyParams);
        if (leg.driftParams) computeTrajectoryNow('drift', leg.driftParams);
      }
    }
    ctx.posCache.clear();
  }
  return ctx;
}
const context = (objects) => settle(C.createContext(objects));
const apart = (a, b, jd, c1, c2 = c1) => { const p = C.positionOf(a, jd, c1), q = C.positionOf(b, jd, c2); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) / KM; };
const dates = (a, b, n = 40) => Array.from({ length: n }, (_, k) => a + ((b - a) * k) / (n - 1));
const by = (list, id) => list.find((o) => o.id === id);
const sound = (ctx) => { C.checkTrips(ctx); assert.deepEqual([...ctx.problems.values()].map((p) => p.why), [], 'nothing is set aside'); };
const noFaction = () => null;
const leave = (list, ids, jd, ctx, f = noFaction) => F.leaveFleet(list, [].concat(ids), jd, ctx, f);
const names = (o, ctx) => (o.motion.stops ?? []).map((s) => (s.joined ? 'fleet ' : s.left ? 'left ' : '') + C.nameOfStop(s, ctx));

test('a ship that joins keeps the trips it made before; one that leaves a fleet at rest stays there', () => {
  const objects = [fleet('f', 'Home Guard', at('mars')), ship('k', 'Kestrel', trip('earth', 2, { ref: 'mars', departStr: '+200' }, { ref: 'ceres' }))];
  const ctx = context(objects), arrive = objects[1].motion.stops[1].arriveJd, joined = arrive + 5;
  assert.equal(F.whyNotJoin(objects[1], objects[0], T + 3, ctx), 'Kestrel is not where Home Guard is on this date, so it cannot be put in it now.');
  assert.equal(F.whyNotJoin(objects[1], objects[0], joined, ctx), null);
  assert.equal(F.laterPlans(objects[1], joined, ctx).text, 'Mars → Ceres', 'what goes when it joins');
  const l1 = F.joinFleet(objects, ['k'], 'f', joined, ctx), c1 = context(l1);
  sound(c1);
  assert.deepEqual(F.staysOf(by(l1, 'k')), [{ fleet: 'f', from: joined, until: Infinity, stop: 2 }]);
  for (const t of dates(T - 10, joined)) assert.ok(apart('k', 'k', t, ctx, c1) < EXACT, 'where it was, before it joined');
  // it leaves twenty days later, and stays at Mars although the fleet then sails
  const left = joined + 20, l2 = leave(l1, 'k', left, c1), c2 = context(l2);
  sound(c2);
  assert.deepEqual(names(by(l2, 'k'), c2), ['Earth', 'Mars', 'fleet Home Guard', 'left Mars']);
  assert.equal(F.fleetAt(by(l2, 'k'), left - 0.01), 'f');
  assert.equal(F.fleetAt(by(l2, 'k'), left), null, 'on the date it leaves it has left');
  const course = planCourse(by(l2, 'f'), { ref: 'ceres' }, {}, left + 1, c2);
  const l3 = l2.map((o) => (o.id === 'f' ? { ...o, motion: course.apply(true) } : o)), c3 = context(l3);
  for (const t of dates(left, left + 60)) assert.ok(apart('k', 'mars', t, c3) < EXACT, 'it stays at Mars');
  assert.ok(apart('f', 'mars', left + 20, c3) > 1e6);
  assert.equal(C.routePhase(by(l3, 'k').motion, left).kind, 'arrived', 'at the very moment it leaves it is at its place, not on a trip of no length');
});

test('a ship that leaves a fleet under way stays exactly on its course until the trip ends, whatever the drive', () => {
  const rides = {
    torch: trip('earth', 1, { ref: 'mars', departStr: '+30' }, { ref: 'vesta' }),
    coasting: route([{ ref: 'earth', departStr: String(T + 1) }, { ref: 'mars', arriveStr: String(T + 220), departStr: '+30' }, { ref: 'earth', arriveStr: String(T + 600) }], 'ballistic', null),
    'straight line with a flip': route([{ ref: 'earth', departStr: String(T + 1) }, { ref: 'mars', arriveStr: '', departStr: '+30' }, { ref: 'ceres', arriveStr: '' }], 'brachistochrone', 0.02),
    'constant speed': route([{ ref: 'earth', departStr: String(T + 1) }, { ref: 'mars', arriveStr: String(T + 90), departStr: '+30' }, { ref: 'ceres', arriveStr: String(T + 300) }], 'linear', null),
    'from a point in space': trip('earth', 1, { ref: null, x: 1.4, y: 0.6, z: 0.02, departStr: '+3' }, { ref: 'mars' }),
  };
  for (const [name, motion] of Object.entries(rides)) {
    const objects = [fleet('f', 'Second Fleet', motion), ship('k', 'Kestrel', inFleet('f')), ship('o', 'Osprey', inFleet('f'))];
    const ctx = context(objects), end = motion.stops[1].arriveJd, start = motion.stops[0].departJd;
    for (const share of [0.02, 0.4, 0.5, 0.93]) {
      const jd = start + (end - start) * share, l1 = leave(objects, 'k', jd, ctx), c1 = context(l1);
      sound(c1);
      const k = by(l1, 'k');
      assert.equal(k.motion.stops.length, 2, name);
      for (const t of [...dates(T - 20, end - 1e-6, 60), jd, jd + 1e-7]) assert.ok(apart('k', 'f', t, c1) < EXACT, `${name}, left at ${share}: ${apart('k', 'f', t, c1)} km from the fleet ${t - jd} d after`);
      // then the fleet goes on, and it stays
      assert.ok(apart('k', 'f', motion.stops[1].departJd + 15, c1) > 1e5, name);
      assert.ok(apart('k', 'k', motion.stops[1].departJd - 1, c1, ctx) < EXACT);
      // and when the fleet is sent elsewhere afterwards, it does not follow, and it has not moved
      if (name !== 'torch') continue;
      const later = jd + (end - jd) * 0.5, plan = planCourse(by(l1, 'f'), { ref: 'jupiter' }, {}, later, c1);
      const l2 = l1.map((o) => (o.id === 'f' ? { ...o, motion: plan.apply(true) } : o)), f2 = F.followFleets(l2, c1), c2 = context(f2.objects);
      assert.deepEqual([f2.moved, f2.missed], [[], []], 'nothing of the ships had to be worked out again');
      for (const t of dates(T - 20, end + 20, 60)) assert.ok(apart('k', 'k', t, c1, c2) < EXACT, 'the ship that left goes on as before');
      for (const t of dates(T - 20, end + 200, 60)) assert.ok(apart('o', 'f', t, c2) < EXACT, 'the ship that stayed is with the fleet');
    }
  }
});

test('a ship joins a fleet it has just left again, and leaves again at once: nothing is left of it', () => {
  const objects = [fleet('f', 'Second Fleet', trip('earth', 1, { ref: 'mars' })), ship('k', 'Kestrel', inFleet('f')), ship('p', 'Petrel', orbit('earth', 9000))];
  const ctx = context(objects), jd = T + 6;
  const l1 = leave(objects, 'k', jd, ctx), c1 = context(l1);
  assert.equal(F.whyNotJoin(by(l1, 'k'), by(l1, 'f'), jd + 1, c1), null, 'it is still beside it');
  const l2 = F.joinFleet(l1, ['k'], 'f', jd + 1, c1), c2 = context(l2);
  sound(c2);
  for (const t of dates(T, T + 60)) assert.ok(apart('k', 'f', t, c2) < EXACT);
  assert.deepEqual(F.staysOf(by(l2, 'k')).map((b) => [b.from, b.until]), [[-Infinity, jd], [jd + 1, Infinity]]);
  // in and out at the same moment
  const l3 = F.joinFleet(objects, ['p'], 'f', T, ctx), l4 = leave(l3, 'p', T, context(l3));
  assert.deepEqual(by(l4, 'p').motion, orbit('earth', 9000), 'as it was');
  const l5 = leave(l1, 'k', jd, c1);
  assert.equal(by(l5, 'k'), by(l1, 'k'), 'one that is in no fleet is left alone');
});

test('a course set for a ship in a fleet takes it out of the fleet at that moment', () => {
  const objects = [fleet('f', 'Second Fleet', trip('mars', 1, { ref: 'earth', departStr: '+40' }, { ref: 'venus' }), { faction: 'navy' }), ship('k', 'Kestrel', inFleet('f'))];
  const ctx = context(objects), arrive = objects[0].motion.stops[1].arriveJd;
  // at rest: it leaves from the world, not "from the fleet", so that the world's pull counts as for any ship that leaves it
  const p1 = planCourse(objects[1], { ref: 'jupiter' }, {}, arrive + 3, ctx);
  assert.ok(p1.ok);
  const m1 = p1.apply(true), alone = planCourse(ship('x', 'X', at('earth')), { ref: 'jupiter' }, {}, arrive + 3, ctx).apply(true);
  assert.equal(m1.stops.at(-1).arriveJd, alone.stops.at(-1).arriveJd, 'the same trip as that of a ship at Earth');
  const l1 = [objects[0], F.leftByCourse(objects[1], m1, arrive + 3, () => 'navy', ctx)], c1 = context(l1);
  sound(c1);
  assert.equal(l1[1].faction, 'navy', 'it stays in the faction of its fleet');
  assert.equal(F.fleetAt(l1[1], arrive + 2.9), 'f');
  assert.equal(F.fleetAt(l1[1], arrive + 3), null);
  assert.ok(!C.isFlybyStop(l1[1].motion.stops, 1), 'the place it left from is no flyby');
  for (const t of dates(T - 5, arrive + 3)) assert.ok(apart('k', 'f', t, c1) < EXACT);
  // under way: it leaves from where the fleet is, at its speed
  const p2 = planCourse(objects[1], { ref: 'ceres' }, {}, T + 5, ctx), l2 = [objects[0], { ...objects[1], motion: p2.apply(true) }], c2 = context(l2);
  sound(c2);
  assert.ok(apart('k', 'f', T + 5, c2) < EXACT);
  assert.ok(apart('k', 'f', T + 5.0001, c2) < 1, 'it begins at the same point and speed');
  // engines cut: it drifts on alone
  const cut = planCutEngines(objects[1], T + 5, ctx);
  assert.ok(cut.ok);
  const c3 = context([objects[0], { ...objects[1], motion: cut.motion }]);
  sound(c3);
  assert.ok(C.terminalDrift(c3.byId.get('k'), c3));
  assert.equal(F.fleetAt(c3.byId.get('k'), T + 5), null);
  assert.ok(apart('k', 'f', T + 5, c3) < EXACT);
  assert.match(planCutEngines(objects[1], T, ctx).reason, /not under way/);
});

test('attached fleets: one body with the leader\'s trips, each its own fleet; and out again', () => {
  const objects = [
    fleet('a', 'First Fleet', trip('earth', 3, { ref: 'mars', departStr: '+20' }, { ref: 'ceres' })),
    fleet('b', 'Red Guard', at('earth')), ship('b1', 'Ares', inFleet('b')),
    fleet('c', 'Spice Convoy', at('earth')), ship('c1', 'Marigold', inFleet('c')),
  ];
  const ctx = context(objects);
  const l1 = F.joinFleet(objects, ['b'], 'a', T, ctx), c1 = context(l1);
  const l2 = F.joinFleet(l1, ['c'], 'b', T + 1, c1), c2 = context(l2);
  sound(c2);
  assert.equal(F.whyNotJoin(by(l2, 'a'), by(l2, 'c'), T + 2, c2), 'Spice Convoy is itself attached to First Fleet. Detach it first.');
  const g = F.buildGroups(l2, []).at(T + 10);
  assert.deepEqual(g.bodyOf('c'), ['a', 'b', 'c']);
  assert.equal(g.leaderOf('c1'), 'a');
  assert.equal(g.fleetOf('c1'), 'c');
  assert.deepEqual(g.shipsOf('b'), ['b1']);
  const end = l2[0].motion.stops[2].arriveJd;
  for (const t of dates(T + 1, end + 30, 50)) for (const id of ['b', 'b1', 'c', 'c1']) assert.ok(apart(id, 'a', t, c2) < EXACT);
  // b leaves at Mars: c goes with it
  const mars = l2[0].motion.stops[1].arriveJd + 4, l3 = leave(l2, 'b', mars, c2), c3 = context(l3);
  sound(c3);
  for (const t of dates(mars, end + 30, 30)) for (const id of ['b', 'b1', 'c', 'c1']) assert.ok(apart(id, 'mars', t, c3) < EXACT, `${id} stays at Mars`);
  const g3 = F.buildGroups(l3, []);
  assert.deepEqual(g3.at(mars).bodyOf('c'), ['b', 'c']);
  assert.deepEqual(g3.at(mars - 0.01).bodyOf('c'), ['a', 'b', 'c'], 'before that date they are together');
});

test('who is in what, and in which colour, on any date', () => {
  const factions = [{ id: 'n', name: 'Navy', color: '#111111' }, { id: 'm', name: 'Mars', color: '#222222' }];
  const f = fleet('f', 'Second Fleet', at('earth'), { faction: 'n', factionWas: [{ until: T + 50, faction: 'm' }], color: '#00ff00' });
  const k0 = ship('k', 'Kestrel', at('earth'), { faction: 'm', color: '#abcdef' }), free = ship('x', 'Free', at('earth'), { color: '#123456' });
  const gone = ship('g', 'Goner', inFleet('f'), { existsUntilJd: T + 5 });
  const l0 = [f, k0, free, gone], c0 = context(l0), l1 = F.joinFleet(l0, ['k'], 'f', T + 60, c0), c1 = context(l1);
  const l2 = leave(l1, 'k', T + 80, c1, (id) => F.buildGroups(l1, factions).at(T + 80).factionOf(id));
  const G = F.buildGroups(l2, factions), faction = (id, d) => G.at(T + d).factionOf(id), color = (id, d) => G.at(T + d).colorOf(id);
  assert.deepEqual([0, 49.9, 50, 61].map((d) => faction('f', d)), ['m', 'm', 'n', 'n'], 'the fleet changed sides on day 50');
  assert.deepEqual([0, 59.9, 60, 79, 80, 400].map((d) => faction('k', d)), ['m', 'm', 'n', 'n', 'n', 'n'], 'the ship: its own, the fleet\'s, and the fleet\'s still after it left');
  assert.deepEqual(by(l2, 'k').factionWas, [{ until: T + 80, faction: 'm' }], 'what it was before stays');
  assert.equal(color('k', 0), '#222222');
  assert.equal(color('k', 90), '#111111');
  assert.equal(color('x', 0), '#123456', 'in no faction: its own colour');
  assert.equal(by(l2, 'k').color, '#abcdef', 'its own colour is kept');
  assert.deepEqual([0, 5, 5.1].map((d) => G.at(T + d).shipsOf('f').length), [1, 1, 0], 'a ship that is lost is counted until its last day');
  assert.equal(G.at(T + 60.5), G.at(T + 79), 'the same answer for a whole stretch');
  assert.deepEqual(F.setFactionOf(F.setFactionOf(k0, 'n', T + 3), 'm', T + 3), k0, 'changed and changed back on one date: as if nothing had happened');
  assert.deepEqual(F.withoutFaction(f, 'n'), (({ faction: _f, ...o }) => o)(f), 'a faction that is deleted leaves the days before as they were');
  // a scenario of today, with a ship merely docked at a fleet, has no members
  assert.equal(F.buildGroups([fleet('f', 'F', at('earth')), ship('d', 'D', at('f'))], []).at(T).fleetOf('d'), null);
});

test('deleting a fleet: its ships make its trips as their own, exactly, whenever they joined and left', () => {
  const X = fleet('f', 'Second Fleet', trip('earth', 5, { ref: 'mars', departStr: '+30' }, { ref: 'vesta', departStr: '+10' }, { ref: 'mars' }), { faction: 'n' });
  const [, s1, s2] = X.motion.stops, mid = (a, b) => (a + b) / 2;
  let list = [X, ship('always', 'Always', inFleet('f')), ship('late', 'Late', at('mars')), ship('early', 'Early', at('earth')), ship('leaver', 'Leaver', inFleet('f')), ship('stayer', 'Stayer', inFleet('f')),
    ship('sender', 'Sender', inFleet('f')), ship('visitor', 'Visitor', at('mars')), ship('rejoins', 'Rejoins', inFleet('f')), fleet('g', 'Attached', at('earth')), ship('g1', 'Of the attached', inFleet('g')),
    ship('chaser', 'Chaser', at('venus')), ship('docked', 'Docked', at('f'))];
  const join = (ids, jd) => { list = F.joinFleet(list, ids, 'f', jd, context(list)); };
  const out = (ids, jd) => { list = leave(list, ids, jd, context(list), () => 'n'); };
  const send = (id, to, jd) => { const c = context(list), p = planCourse(c.byId.get(id), { ref: to }, {}, jd, c); assert.ok(p.ok, p.reason); list = list.map((o) => (o.id === id ? { ...o, motion: p.apply(true) } : o)); };
  join(['early', 'g'], T + 2);
  send('chaser', 'f', T + 4);
  out(['leaver'], mid(X.motion.stops[0].departJd, s1.arriveJd));
  out(['rejoins'], X.motion.stops[0].departJd + 3); join(['rejoins'], X.motion.stops[0].departJd + 5);
  send('sender', 'jupiter', mid(X.motion.stops[0].departJd, s1.arriveJd));
  join(['late', 'visitor'], s1.arriveJd + 4);
  out(['stayer'], s1.arriveJd + 6);
  out(['visitor'], mid(s1.departJd, s2.arriveJd));
  const before = context(list);
  sound(before);
  const said = describeDeletion('f', before, s1.arriveJd + 7);
  assert.equal(said[0].name, '5 ships (Always, Late, Early, Visitor, Rejoins)');
  assert.deepEqual([said[1].name, said[1].text], ['3 ships (Leaver, Stayer, Sender)', 'are not in it on this date, but are earlier in the scenario: they keep the trips and dates of that time, each as a ship on its own.']);
  assert.equal(said[0].text, 'stay, each as a ship on its own, with the trips and dates it had in the fleet, in the faction of the fleet.');
  assert.match(said.find((d) => d.id === 'g').text, /^is attached to it: it goes on with the same trips and dates, on its own, and is no longer attached to anything\.$/);
  const res = withoutObject('f', list, before), after = context(res.objects);
  sound(after);
  assert.ok(!JSON.stringify(res.objects).includes('"f"'), 'nothing refers to the fleet any more');
  const last = X.motion.stops.at(-1).arriveJd;
  for (const o of res.objects) for (const t of [...dates(T - 30, last + 40, 90), ...X.motion.stops.flatMap((s) => [s.arriveJd, s.departJd]).filter(Number.isFinite).flatMap((t) => [t - 0.01, t, t + 0.01])]) {
    const km = apart(o.id, o.id, t, before, after);
    assert.ok(km < EXACT, `${o.name} moved ${km} km on day ${t - T}: ${JSON.stringify(names(o, after))}`);
  }
  for (const id of ['always', 'late', 'early', 'leaver', 'g']) assert.ok(C.keptRefsOf(by(res.objects, id).motion).length === 0, `${id} has trips of its own, not "where the fleet was"`);
  assert.deepEqual(names(by(res.objects, 'late'), after), ['start (docked — at mars)', 'left Mars', 'Vesta', 'Mars']);
  assert.equal(F.buildGroups(res.objects, [{ id: 'n', name: 'Navy', color: '#1' }]).at(T + 40).factionOf('always'), 'n');
  assert.equal(F.buildGroups(res.objects, [{ id: 'n', name: 'Navy', color: '#1' }]).at(T).factionOf('late'), null, 'before it joined it was in no faction');
  // and a ship of a fleet: nothing else changes
  const r2 = withoutObject('always', list, before);
  assert.deepEqual(r2.changed, []);
  assert.deepEqual(describeDeletion('always', before, T), []);
});

test('a fleet\'s past is changed: ships that left later leave from where it then is, and one that cannot join stays', () => {
  const go = (list, id, target, jd) => { const c = context(list), p = planCourse(c.byId.get(id), target, {}, jd, c); assert.ok(p.ok, p.reason); return list.map((o) => (o.id === id ? { ...o, motion: p.apply(true) } : o)); };
  const slow = { drive: { kind: 'torch', accelG: 0.01 } };
  let list = [fleet('f', 'Second Fleet', at('earth'), slow), ship('k', 'Kestrel', inFleet('f')), ship('w', 'Whimbrel', inFleet('f')), ship('s', 'Skua', inFleet('f')), ship('o', 'Osprey', at('mars')), ship('q', 'Quail', inFleet('f'))];
  list = leave(list, 'q', T + 4, context(list));                      // stays at Earth before all that
  list = go(list, 'f', { ref: 'mars' }, T + 10);
  const eta = by(list, 'f').motion.stops.at(-1).arriveJd;
  list = leave(list, 'k', T + 20, context(list));                    // under way: finishes the trip to Mars
  list = go(list, 'w', { ref: 'venus' }, T + 22);                     // under way: sent to Venus
  list = leave(list, 's', eta + 3, context(list));                    // at Mars: stays there
  list = go(list, 's', { ref: 'earth' }, eta + 9);                    // and flies home later
  list = F.joinFleet(list, ['o'], 'f', eta + 5, context(list));       // joins at Mars
  const before = context(list);
  sound(before);
  // he goes back to day 15 and sends the fleet to Ceres instead
  const sent = go(list, 'f', { ref: 'ceres' }, T + 15);
  const res = F.followFleets(sent, before), after = context(res.objects);
  sound(after);
  assert.deepEqual(res.missed, [{ id: 'o', fleet: 'f', jd: eta + 5 }]);
  assert.deepEqual(res.moved.sort(), ['k', 's', 'w']);
  assert.deepEqual(by(res.objects, 'o').motion, at('mars'), 'the one that was to join at Mars stays at Mars');
  assert.equal(by(res.objects, 'q'), by(list, 'q'), 'a ship that left before is not touched');
  for (const id of ['k', 'w', 's']) {
    const o = by(res.objects, id), b = F.staysOf(o)[0];
    for (const t of dates(T, b.until)) assert.ok(apart(id, 'f', t, after) < EXACT, `${id} is with the fleet until it leaves`);
    assert.ok(apart(id, 'f', b.until + 0.001, after) < 2000, `${id} goes on from there without a jump (${apart(id, 'f', b.until + 0.001, after)} km)`);
  }
  const done = (id) => Math.max(...by(res.objects, id).motion.stops.map((s) => s.arriveJd ?? 0)) + 1;
  assert.ok(apart('k', 'mars', done('k'), after) < EXACT, `Kestrel still ends at Mars: ${JSON.stringify(by(res.objects, 'k').motion.stops)}`);
  assert.ok(apart('w', 'venus', done('w'), after) < EXACT, 'Whimbrel at Venus');
  assert.ok(apart('s', 'earth', done('s'), after) < EXACT, 'Skua gets home');
  // Skua left while the fleet was at Mars; the fleet is on its way to Ceres then, or there: she leaves from it
  assert.notDeepEqual(by(res.objects, 's').motion.stops[1].ref, 'mars');
  // done twice it changes nothing more
  const again = F.followFleets(res.objects, before);
  assert.deepEqual(again.objects.map((o) => o.motion), res.objects.map((o) => o.motion));
});

test('a fleet that sails at the very moment others joined it takes them along; and one can join it at that moment', () => {
  const list = [fleet('f', 'Second Fleet', at('mars')), fleet('g', 'Grey Squadron', orbit('mars', 20000)), ship('k', 'Kestrel', at('mars')), ship('l', 'Late', at('mars'))], c0 = context(list);
  const l1 = F.joinFleet(list, ['g', 'k'], 'f', T, c0), c1 = context(l1), p = planCourse(by(l1, 'f'), { ref: 'jupiter' }, {}, T, c1);
  const res = F.followFleets(l1.map((o) => (o.id === 'f' ? { ...o, motion: p.apply(true) } : o)), c1), c2 = context(res.objects);
  assert.deepEqual([res.moved, res.missed], [[], []]);
  for (const id of ['g', 'k']) assert.ok(apart(id, 'f', T + 9, c2) < EXACT);
  assert.equal(F.whyNotJoin(by(res.objects, 'l'), by(res.objects, 'f'), T, c2), null, 'it is just leaving Mars');
  assert.match(F.whyNotJoin(by(res.objects, 'l'), by(res.objects, 'f'), T + 0.01, c2), /is not where Second Fleet is/);
  // sent away again a day later, at a moment when others leave it
  const l3 = leave(res.objects, 'k', T + 3, c2), c3 = context(l3), q = planCourse(by(l3, 'f'), { ref: 'venus' }, {}, T + 3, c3);
  const r2 = F.followFleets(l3.map((o) => (o.id === 'f' ? { ...o, motion: q.apply(true) } : o)), c3), c4 = context(r2.objects);
  sound(c4);
  assert.ok(apart('k', 'jupiter', T + 400, c4) < EXACT, 'it finishes the trip it was on');
  assert.ok(apart('g', 'f', T + 40, c4) < EXACT);
});

test('nothing changes when the fleet is where it was: only what really changed is worked out again', () => {
  const f = fleet('f', 'Second Fleet', trip('earth', 5, { ref: 'mars', departStr: '+60' }, { ref: 'ceres' }));
  let list = [f, ship('k', 'Kestrel', inFleet('f'))];
  list = leave(list, 'k', T + 9, context(list));
  const before = context(list), jd = f.motion.stops[1].arriveJd + 10;
  const p = planCourse(f, { ref: 'jupiter' }, {}, jd, before);
  const res = F.followFleets(list.map((o) => (o.id === 'f' ? { ...o, motion: p.apply(true) } : o)), before);
  assert.deepEqual([res.moved, res.missed], [[], []]);
  assert.equal(by(res.objects, 'k'), by(list, 'k'));
});

test('circles and wrong company are refused with the reason', () => {
  const list = [fleet('a', 'First Fleet', at('earth')), fleet('b', 'Second Fleet', inFleet('a')), { ...ship('st', 'Gateway', orbit('earth', 42164)), type: 'station' }, ship('v', 'Venturer', at('venus')), ship('k', 'Kestrel', at('earth'))];
  const ctx = context(list), why = (x, y) => F.whyNotJoin(by(list, x), by(list, y), T, ctx);
  assert.equal(why('a', 'b'), 'Second Fleet is itself attached to First Fleet. Detach it first.');
  assert.equal(why('a', 'a'), 'A fleet cannot be attached to itself.');
  assert.equal(why('b', 'a'), 'Second Fleet is already attached to First Fleet.');
  assert.match(why('st', 'a'), /only ships and probes can be in a fleet/);
  assert.match(why('v', 'a'), /is not where First Fleet is/);
  assert.equal(why('k', 'st'), 'Gateway is not a fleet.');
  assert.equal(why('k', 'b'), null, 'at the same world, through the leading fleet');
  // a trip of the fleet to its own ship is a circle, and is refused as any circle is
  const p = planCourse(by(list, 'a'), { ref: 'b' }, {}, T + 1, ctx);
  assert.equal(p.ok, false);
});

test('the war: every ship is with its fleet, the numbers are right, and an unsound fleet takes only its own ships with it', () => {
  const war = makeWar(C), ctx = context(war.objects);
  sound(ctx);
  const g = F.buildGroups(war.objects, war.factions).at(WAR_T0);
  assert.equal(g.shipsOf('fl-second-fleet').length, 14);
  for (const f of war.objects.filter((o) => o.type === 'fleet')) for (const id of g.shipsOf(f.id)) assert.ok(apart(id, f.id, WAR_T0 + 30, ctx) < EXACT);
  const broken = war.objects.map((o) => (o.id === 'fl-red-guard' ? { ...o, motion: at('nowhere-at-all') } : o)), c2 = C.createContext(broken);
  assert.equal(c2.problems.size, 13);
  assert.match(c2.problems.get('sh-ares').why, /Ares depends on Red Guard, which is set aside/);
});


// ------------------------------------------------------------------ found by long random runs (tests/numeric/undo-random.test.mjs)

/** Nothing but `gone` moves when it is deleted: every other object at many dates, the courses worked out exactly. */
function nothingMoves(list, gone, ends = [-20, 320]) {
  const c1 = context(list), out = withoutObject(gone, list, c1).objects, c2 = context(out);
  const exact = (c, l) => { for (let k = 0; k < 2; k++) for (const o of l) C.settleDrift(o, T + 400, c); };
  exact(c1, list); exact(c2, out);
  sound(c2);
  for (const o of out) for (const t of dates(T + ends[0], T + ends[1], 60)) assert.ok(apart(o.id, o.id, t, c1, c2) < 1e-5, `${o.name} moved ${apart(o.id, o.id, t, c1, c2)} km on day ${(t - T).toFixed(1)}`);
  return out;
}

test('a deleted fleet that had flown through its target: a ship that left it out there, years of drift later, stays on that course', () => {
  const f = fleet('f', 'Runner', trip('earth', 0, { ref: 'mars', leg: { profile: 'thrust', mode: 'intercept', accelG: 0.02 } }));
  let list = [f, ship('s', 'Ares', inFleet('f')), ship('u', 'Hellas', inFleet('f'))];
  const c = context(list);
  assert.ok(C.terminalDrift(f, c), 'it flies on');
  list = F.leaveFleet(list, ['s'], T + 200, c, noFaction);
  const out = nothingMoves(list, 'f');
  const s = by(out, 's').motion.stops;
  assert.deepEqual(s.slice(0, 2).map((x) => x.ref), ['earth', 'mars'], 'and it still says where it went');
  assert.equal(by(out, 'u').motion.stops.length, 2);
});

test('a ship that left at the very moment its fleet set out has that trip as its own when the fleet is deleted', () => {
  const f = fleet('f', 'Runner', route([{ ref: 'mars', departStr: String(T - 90) }, { ref: 'earth', departStr: '+30' }, { ref: 'ceres' }]));
  const go = f.motion.stops[1].departJd;
  const list = F.leaveFleet([f, ship('s', 'Ares', inFleet('f'))], ['s'], go, context([f, ship('s', 'Ares', inFleet('f'))]), noFaction);
  const s = by(nothingMoves(list, 'f', [-120, 320]), 's').motion.stops;
  assert.ok(!JSON.stringify(s).includes('along') && !JSON.stringify(s).includes('gone:'), JSON.stringify(s));
  assert.deepEqual(s.map((x) => x.ref).filter((x, i, a) => x !== a[i - 1]), ['mars', 'earth', 'ceres']);
});

test('a ship whose trip has become longer than the date it was to join another fleet stays where it arrives, and that is said', () => {
  const f = fleet('f', 'Second Fleet', at('earth')), g = fleet('g', 'Mars Guard', at('mars'));
  let list = [f, g, ship('s', 'Ares', at('earth'))];
  list = F.joinFleet(list, ['s'], 'f', T, context(list));
  list = F.leaveFleet(list, ['s'], T + 60, context(list), noFaction);
  const c = context(list), o = by(list, 's'), plan = planCourse(o, { ref: 'mars' }, { mode: 'rendezvous' }, T + 60, c);
  list = list.map((x) => (x.id === 's' ? { ...x, motion: plan.apply(true) } : x));
  const arrives = by(list, 's').motion.stops.at(-1).arriveJd;
  list = F.joinFleet(list, ['s'], 'g', arrives + 3, context(list));
  assert.equal(F.fleetAt(by(list, 's'), arrives + 5), 'g');
  // now the fleet it was in goes to Jupiter before it leaves: from there Mars is much further
  const before = context(list), far = trip('earth', 1, { ref: 'jupiter' });
  const r = F.followFleets(list.map((x) => (x.id === 'f' ? { ...x, motion: far } : x)), before), now = by(r.objects, 's');
  assert.deepEqual(r.missed.map((m) => [m.id, m.fleet]), [['s', 'g']]);
  const last = now.motion.stops.at(-1);
  assert.ok(last.ref === 'mars' && last.departJd == null && last.arriveJd > arrives + 3, JSON.stringify(now.motion));
  sound(context(r.objects));
});

test('a fleet cannot be sent to a ship that leaves it only later: that is said, and nothing is set aside', () => {
  const f = fleet('f', 'Grand Fleet', trip('earth', 0, { ref: 'mars' }), { drive: { kind: 'torch', accelG: 0.01 } });
  const arrives = f.motion.stops[1].arriveJd;
  let list = [f, ship('s', 'Lynx', inFleet('f'))];
  list = F.leaveFleet(list, ['s'], arrives + 20, context(list), noFaction);
  const c = context(list), plan = planCourse(f, { ref: 's' }, { mode: 'rendezvous' }, T + 3, c);
  const res = plan.ok ? finalCourse(f, plan, list) : plan;
  assert.equal(res.ok, false);
  assert.match(res.reason, /Lynx/);
  assert.doesNotMatch(res.reason, /undefined|\bs\b is/);
});

test('a trip to a ship is the same trip when that ship joins a fleet, or leaves it, where it is', () => {
  const first = [fleet('g', 'Mars Guard', at('mars')), ship('s', 'Ares', at('mars')), ship('c', 'Chaser', at('earth'))], plan = planCourse(first[2], { ref: 's' }, { mode: 'intercept' }, T + 5, context(first));
  const list = first.map((o) => (o.id === 'c' ? { ...o, motion: plan.apply(true) } : o)), c1 = context(list);
  const joined = F.joinFleet(list, ['s'], 'g', T + 2, c1), c2 = context(joined);
  const left = F.leaveFleet(joined, ['s'], T + 4, c2, noFaction), c3 = context(left);
  const key = (c) => C.legData(c.byId.get('c'), 0, c).thrustKey;
  assert.ok(key(c1));
  assert.equal(key(c2), key(c1));
  assert.equal(key(c3), key(c1));
});
