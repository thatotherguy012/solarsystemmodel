// The timeline's data and arithmetic, without a page: trips (src/sim/trips.js) from real routes, the lanes in groups
// that fold, what comes next, the moments "previous" and "next" stop at, and the words and places of
// src/ui/timelineLayout.js.
import { installPretendBrowser } from '../lib/pretend-browser.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

installPretendBrowser();
const { buildCatalog } = await import('../../src/data/catalog.js');
const { initEphemeris } = await import('../../src/sim/ephemeris.js');
const { createContext } = await import('../../src/sim/custom.js');
const { computeMilestones } = await import('../../src/sim/milestones.js');
const { computeTrips, laneTree, laneRows, tripsIn, mergeTrips, tripDensity, nextUp, moments, stepMoment } = await import('../../src/sim/trips.js');
const { exampleScenario, serializeScenario, validateScenario, applyScenario } = await import('../../src/sim/scenario.js');
const { store } = await import('../../src/sim/store.js');
const { planCourse, planCutEngines } = await import('../../src/sim/commands.js');
const { axisTicks, gapText, fromClock, soonText, layoutEvents, datesNear, inkOn } = await import('../../src/ui/timelineLayout.js');

initEphemeris(buildCatalog());
const T = 2461396.5; // 2026-12-22 00:00
const base = { color: '#ff8a3d', notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} is not within ${tol} of ${b}`);
const tripsFor = (objects) => { const ctx = createContext(objects); const ms = computeMilestones(objects, ctx); return { ctx, ms, trips: computeTrips(objects, ctx, ms) }; };

test('the example: one trip from each departure to its arrival, with the flip on it', () => {
  const ex = exampleScenario(T);
  const { trips } = tripsFor(ex.objects);
  const of = (id) => trips.filter((t) => t.objId === id);
  assert.deepEqual(of('ex-ardent').map((t) => [t.from, t.to, t.kind]), [['Earth', 'Mars', 'trip'], ['Mars', 'Ceres', 'trip']]);
  const [first, second] = of('ex-ardent');
  const stops = ex.objects.find((o) => o.id === 'ex-ardent').motion.stops;
  near(first.a, stops[0].departJd, 1e-9); near(first.b, stops[1].arriveJd, 1e-9);
  near(second.a, stops[1].departJd, 1e-9);
  assert.deepEqual(first.marks.map((m) => m.kind), ['flip']);
  near(first.marks[0].jd, (first.a + first.b) / 2, 1e-6);
  assert.deepEqual(of('ex-hermes').map((t) => `${t.from} ${t.to}`), ['Earth Mars']);
  assert.equal(of('ex-gateway').length, 0, 'a station that goes nowhere has no trip');
});

test('a flyby does not end a trip: it is a mark on one bar', () => {
  const o = { ...base, id: 'f', name: 'Flyer', type: 'ship', motion: { kind: 'route', profile: 'ballistic', stops: [
    { ref: 'earth', arriveJd: null, departJd: T }, { ref: 'venus', arriveJd: T + 150, departJd: T + 150 }, { ref: 'mars', arriveJd: T + 420, departJd: null }] } };
  const { trips } = tripsFor([o]);
  assert.equal(trips.length, 1);
  assert.deepEqual([trips[0].from, trips[0].to, trips[0].legs.length], ['Earth', 'Mars', 2]);
  assert.ok(trips[0].marks.some((m) => m.kind === 'flyby'));
  near(trips[0].b, T + 420, 1e-9);
});

test('a new course on the way keeps one bar, to the new place; engines cut end the trip and the ship drifts on', () => {
  const o = { ...base, id: 's', name: 'Sender', type: 'ship', drive: { kind: 'torch', accelG: 0.3 }, motion: { kind: 'colocated', parent: 'earth', label: 'In orbit (unspecified)' } };
  let ctx = createContext([o]);
  const go = planCourse(o, { ref: 'mars' }, { mode: 'rendezvous' }, T, ctx);
  assert.ok(go.ok, go.reason);
  const under = { ...o, motion: go.apply(true) };
  const one = tripsFor([under]).trips.filter((t) => t.kind === 'trip');
  assert.equal(one.length, 1); assert.equal(one[0].to, 'Mars');

  // a day later: to Venus instead
  ctx = createContext([under]);
  const turn = planCourse(under, { ref: 'venus' }, { mode: 'rendezvous' }, T + 1, ctx);
  assert.ok(turn.ok, turn.reason);
  const turned = tripsFor([{ ...under, motion: turn.apply(true) }]).trips.filter((t) => t.kind === 'trip');
  assert.equal(turned.length, 1, 'still one bar');
  assert.equal(turned[0].to, 'Venus');
  near(turned[0].a, T, 1e-6);
  assert.ok(turned[0].marks.some((m) => m.kind === 'course' && Math.abs(m.jd - (T + 1)) < 1e-6));

  // or: engines cut a day out
  const cut = planCutEngines(under, T + 1, createContext([under]));
  assert.ok(cut.ok, cut.reason);
  const { trips } = tripsFor([{ ...under, motion: cut.motion }]);
  assert.deepEqual(trips.map((t) => t.kind), ['trip', 'drift']);
  assert.equal(trips[0].cut, true); assert.equal(trips[0].to, 'Mars', 'where it was bound for');
  near(trips[0].b, T + 1, 1e-6);
  assert.equal(trips[1].b, Infinity);
  assert.ok(trips[0].marks.some((m) => m.kind === 'engines'));
});

const lane = (id) => ({ id, name: id.toUpperCase(), color: '#fff' });
const trip = (objId, a, b, extra = {}) => ({ id: `${objId}:${a}`, objId, kind: 'trip', a, b, from: 'Earth', to: 'Mars', cut: false, legs: [0], marks: [], ...extra });

test('without a grouping there is one unnamed group: a plain line per ship, and nothing to fold', () => {
  const objs = [lane('a'), lane('b'), lane('c')], trips = [trip('a', 1, 2), trip('c', 3, 4), trip('c', 6, 7)];
  const tree = laneTree(objs, trips);
  assert.equal(tree.length, 1); assert.equal(tree[0].name, '');
  const rows = laneRows(tree, () => false);
  assert.deepEqual(rows.map((r) => [r.kind, r.depth, r.obj.id, r.trips.length]), [['lane', 0, 'a', 1], ['lane', 0, 'c', 2]]);
  assert.deepEqual(laneRows(laneTree([], []), () => true), []);
});

test('with a grouping the lanes fold by group, then by the group inside it; what no group names is not lost', () => {
  // as factions and fleets will be: a faction with a fleet in it and a single ship, and one ship in no faction
  const objs = [lane('a'), lane('b'), lane('c'), lane('d')], trips = objs.map((o, i) => trip(o.id, i, i + 1));
  const by = () => [{ id: 'navy', name: 'Navy', color: '#f90', ids: ['c'], groups: [{ id: 'first', name: 'First Fleet', ids: ['a', 'b'] }] }, { id: 'empty', name: 'Nobody', ids: ['nobody'] }];
  const tree = laneTree(objs, trips, by);
  const seen = (open) => laneRows(tree, (id) => open.includes(id)).map((r) => `${'  '.repeat(r.depth)}${r.kind === 'group' ? r.group.name : r.obj.id}`);
  assert.deepEqual(seen([]), ['Navy', 'd']);
  assert.deepEqual(seen(['navy']), ['Navy', '  First Fleet', '  c', 'd']);
  assert.deepEqual(seen(['navy', 'first']), ['Navy', '  First Fleet', '    a', '    b', '  c', 'd']);
  assert.equal(tripsIn(tree[0]).length, 3);
});

test('what a folded group shows: overlapping trips joined, and how many are under way', () => {
  const list = [trip('a', 0, 5), trip('b', 3, 8), trip('c', 10, 12)];
  assert.deepEqual(mergeTrips(list).map((m) => [m.a, m.b, m.trips.length]), [[0, 8, 2], [10, 12, 1]]);
  assert.deepEqual(tripDensity(list), [{ a: 0, b: 3, n: 1 }, { a: 3, b: 5, n: 2 }, { a: 5, b: 8, n: 1 }, { a: 10, b: 12, n: 1 }]);
});

test('what comes next: the arrival of what is under way, else the next departure; a trip that was cut off never arrives', () => {
  const list = [trip('a', 0, 20), trip('b', 5, 12), trip('c', 30, 40), trip('d', 1, 8, { cut: true })], events = [{ jd: 3, title: 'x' }, { jd: 9, title: 'y' }];
  let n = nextUp(list, events, 6);
  assert.deepEqual([n.underWay.length, n.arrival.objId, n.departure.objId, n.event.title], [3, 'b', 'c', 'y']);
  n = nextUp(list, events, 25);
  assert.deepEqual([n.underWay.length, n.arrival, n.departure.objId, n.event], [0, null, 'c', null]);
});

test('previous and next stop at events, departures and arrivals; those at the same minute are one stop', () => {
  const ms = [{ kind: 'depart', jd: 10, title: 'A departs' }, { kind: 'flip', jd: 12, title: 'A flips' }, { kind: 'arrive', jd: 14, title: 'A arrives' }];
  const list = moments([{ jd: 10.0001, title: 'War' }, { jd: 20, title: 'Peace' }], ms);
  assert.deepEqual(list.map((x) => x.titles), [['A departs', 'War'], ['A arrives'], ['Peace']]);
  assert.equal(stepMoment(list, 10, 1).jd, 14, 'standing on a stop, next is the one after it');
  assert.equal(stepMoment(list, 14, -1).jd, 10);
  assert.equal(stepMoment(list, 20, 1), null);
  assert.equal(stepMoment(list, 9, -1), null);
});

test("an event of the user's that says what a milestone says is said once, in the user's words", () => {
  const ms = [{ kind: 'arrive', jd: 14, title: 'Ardent arrives at Mars', objName: 'Ardent' }, { kind: 'depart', jd: 20, title: 'Hermes departs Earth', objName: 'Hermes' }];
  assert.deepEqual(moments([{ jd: 14, title: 'Ardent arrives Mars' }, { jd: 20, title: 'War is declared' }], ms).map((x) => x.titles), [['Ardent arrives Mars'], ['War is declared', 'Hermes departs Earth']]);
  // the same words on another day are another moment
  assert.equal(moments([{ jd: 15, title: 'Ardent arrives Mars' }], ms).length, 3);
});

test('gaps and distances from the clock in words', () => {
  const said = [[0, 'under a minute'], [25 / 1440, '25 min'], [2 / 24, '2 h'], [2.5 / 24, '2 h 30 min'], [6 + 4 / 24, '6 d 4 h'], [1, '1 d'], [62.4, '62 d'], [-6 - 4 / 24, '6 d 4 h'], [900, '2.5 years']];
  for (const [days, text] of said) assert.equal(gapText(days), text);
  assert.equal(gapText(1 - 1 / 1440), '1 d', 'never "24 h"');
  assert.equal(fromClock(110, 100), 'in 10 d'); assert.equal(fromClock(97, 100), '3 d ago'); assert.equal(fromClock(100, 100), 'now');
  assert.equal(soonText(118.2, 100), 'in 18 days'); assert.equal(soonText(106.17, 100), 'in 6 d 4 h');
});

test('the names of events: whole when there is room, to the left at the end of the strip, a count where they crowd', () => {
  const w = (t) => t.length * 6, x = (jd) => jd;
  const at = (list, rows = 1) => layoutEvents(list.map(([jd, title]) => ({ jd, title })), x, 600, rows, w);
  let g = at([[10, 'Departure'], [300, 'Landing'], [595, 'The end of it']]);
  assert.deepEqual(g.map((k) => [k.events.length, k.left, k.label > 0]), [[1, false, true], [1, false, true], [1, true, true]]);
  g = at([[10, 'One'], [15, 'Two'], [22, 'Three'], [200, 'Four']]);
  assert.deepEqual(g.map((k) => k.events.length), [3, 1]);
  // no name ever runs into the next mark of its row, in one row or two
  const crowd = Array.from({ length: 24 }, (_, i) => [i * 25, `Event number ${i}`]);
  for (const rows of [1, 2]) {
    const list = at(crowd, rows);
    for (const k of list) {
      const next = list.find((n) => n.row === k.row && n.x > k.x);
      if (next && !k.left) assert.ok(k.x + k.label <= next.x, `row ${k.row}: the name at ${k.x} runs into ${next.x}`);
    }
  }
});

test('what is in sight when a scenario is opened: what lies together round the clock, not a prologue centuries before', () => {
  const near = datesNear(1000, [990, 1004, 1010, 1030, 1100, 1200, -110000, 53000]);
  assert.deepEqual([Math.min(...near), Math.max(...near)], [990, 1200]);
  // few dates, however far apart: all of them
  assert.deepEqual(datesNear(1000, [1400]).sort(), [1000, 1400]);
  assert.deepEqual(datesNear(1000, [500, 1400, 9000]).length, 4);
  assert.deepEqual(datesNear(1000, []), [1000]);
  // the example: from the clock to its last event, 400 days on
  assert.equal(Math.max(...datesNear(0, [10, 15, 30, 35, 41, 60, 217, 270, 400])), 400);
});

test('dates on the strip: about one label for every 64 pixels, whatever the span', () => {
  for (const span of [1, 3, 10, 46, 200, 400, 3000, 40000, 180000]) {
    const t = axisTicks(T, T + span, 760);
    assert.ok(t.length >= 1 && t.length <= 13, `${span} days: ${t.length} labels`);
    assert.ok(t.every((k) => k.jd >= T - 1e-6 && k.jd <= T + span + 1e-6));
  }
  // a whole scenario of many centuries has as few
  for (const years of [690, 2500, 6000]) { const t = axisTicks(T - years * 365.25, T, 760); assert.ok(t.length >= 3 && t.length <= 13, `${years} years: ${t.length} labels`); }
  assert.ok(axisTicks(T, T + 46, 760).some((k) => k.label === '6 Jan'));
  assert.ok(axisTicks(T, T + 46, 760).some((k) => k.label === '2027' && k.major));
});

test('the words on a bar are dark on a light colour and light on a dark one', () => {
  assert.equal(inkOn('#e8d44d'), '#0a0d12'); assert.equal(inkOn('#1a2a90'), '#f2f5fa'); assert.equal(inkOn('odd'), '#0a0d12');
});

test('the object list: closed in a scenario saved before it was a sheet, as it was left in one saved since; version 1 either way', () => {
  const doc = exampleScenario(T), open = (view) => { applyScenario(validateScenario({ ...doc, view: { ...doc.view, ...view } }).scenario, 'replace'); const s = store.get(); return [!s.sidebarCollapsed, !s.inspectorCollapsed]; };
  assert.deepEqual(open({ sidebarCollapsed: false, inspectorCollapsed: false }), [false, true], 'the old layout: both stood beside the picture');
  assert.deepEqual(open({ sidebarCollapsed: true, inspectorCollapsed: true }), [false, true], 'the old layout, both folded away: the inspector comes back when something is selected');
  assert.deepEqual(open({ sidebarCollapsed: false, inspectorCollapsed: true, sheets: true }), [true, false], 'the new one: as it was left');
  const out = JSON.parse(JSON.stringify(serializeScenario()));
  assert.equal(out.version, 1); assert.deepEqual([out.view.sheets, out.view.sidebarCollapsed, out.view.inspectorCollapsed], [true, false, true]);
});
