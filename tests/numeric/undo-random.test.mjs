// A long random run of every kind of edit the tool offers, with undo and redo mixed in between the edits, and at the
// end undone to the letter and redone to the letter.
//
// From a rich story (the example, a station with ships docked at it, ships that chase other ships, a cut leg, a ship
// docked at a ship that is parked at a station round a moon, events, hidden objects), each seed makes a run of random
// edits through the same actions the screen uses: add, edit, rename, recolour, re-route, course changes with G and T,
// cut engines, drive, a base's place, delete (also of things others refer to), events, notes typed key by key, the
// scenario's name, a merged import; factions made, renamed, recoloured, given out (from a date on, or for the whole
// story) and deleted; ships put in fleets and taken out, fleets formed, attached and detached; events given a faction
// and a place. After every one of them each ship is where its fleet is for as long as it is in it. After every step the text that would be saved is kept. Then, and on the way:
//   - between the edits, bursts of undo and redo: after each one the saved text must be, exactly, the text that was
//     saved at that point; a new edit after an undo drops what could have been redone;
//   - every fourth run makes more edits than the history keeps (100 steps): exactly 100 can then be undone, each to
//     the letter, and no more;
//   - AROUND EVERY DELETE the place of every other object is measured at many dates, before and after: nothing but
//     the deleted thing may have moved, to the precision of the arithmetic (a millimetre), at any date: while parked
//     with it, riding it, on the way to it, after arriving at it, and through chains. Often the delete is then undone
//     and redone on the spot, and the places measured again. In the first runs every trip concerned is also worked
//     out in full (the background jobs, done at once) on both sides of the comparison;
//   - everything is undone, one step at a time, to the text of the start (or of 100 steps back), and redone;
//   - each run works out a few honest trips of the table made with the build before undo
//     (tests/fixtures/trips-2a2d369.json): the same answers, to the last bit.
// Throughout, nothing may refer to an object that is not in the story, and nothing may be set aside.
// "The saved text" is what src/sim/scenario.js writes to the browser's storage, less the two things that change with
// every save whatever the story holds: the time of saving and the save counter. Runs offline.
//   node --test tests/numeric/undo-random.test.mjs          (SSM_SEEDS=200 for more seeds; SSM_FROM=101 with it: only
//                                                            seeds 101 to 200, so that parts can run side by side)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installPretendBrowser } from '../lib/pretend-browser.mjs';
import { tripJob } from '../lib/trip-job.mjs';

installPretendBrowser();
const { buildCatalog } = await import('../../src/data/catalog.js');
const { initEphemeris, hasBody } = await import('../../src/sim/ephemeris.js');
const C = await import('../../src/sim/custom.js');
const { planCourse, planCutEngines } = await import('../../src/sim/commands.js');
const { store, history, upsertObject, patchObject, deleteObject, upsertEvent, deleteEvent, setMotions, setHidden, upsertFaction, deleteFaction, assignFaction, joinFleetNow, leaveFleetNow, formFleet } = await import('../../src/sim/store.js');
const F = await import('../../src/sim/fleets.js');
const { applyScenario, exampleScenario, validateScenario, serializeScenario, saveNow, STORAGE_KEY } = await import('../../src/sim/scenario.js');
const { civilToJd, parseDateToJd, formatJd } = await import('../../src/astro/time.js');
const TR = await import('../../src/sim/trajectory.js');

initEphemeris(buildCatalog());
const T = civilToJd(2187, 3, 14);
const SEEDS = Number(process.env.SSM_SEEDS) || 40, FROM = Number(process.env.SSM_FROM) || 1;
/** Edits in a run: most stay under the 100 steps the history keeps; every fourth goes well past them. */
const editsFor = (seed) => (seed % 4 === 0 ? 170 : 90);
const TABLE = JSON.parse(fs.readFileSync(new URL('../fixtures/trips-2a2d369.json', import.meta.url), 'utf8')).trips;
/** the lighter trips of the table (a run works a few of them out; tests/numeric/trip-table.test.mjs does them all) */
const LIGHT_TRIPS = Object.keys(TABLE).filter((k) => (TABLE[k].steps ?? 0) < 700 && TABLE[k].ok);
const KM = 149597870.7;
/** "Has not moved": to the precision of the arithmetic (a millimetre). */
const EXACT_KM = 1e-6;

/** A small seeded generator (mulberry32): the same seed gives the same run. */
function rng(seed) {
  let a = seed >>> 0;
  const next = () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, int: (n) => Math.floor(next() * n), pick: (list) => list[Math.floor(next() * list.length)], chance: (p) => next() < p };
}

const BODIES = ['earth', 'mars', 'moon', 'venus', 'ceres', 'vesta', 'jupiter', 'phobos', 'europa', 'mercury'];
const COLORS = ['#ff8a3d', '#5aa9ff', '#4fd18b', '#e8d44d', '#b48cff', '#ff6b6b'];
const TYPES = ['ship', 'fleet', 'probe', 'station', 'habitat', 'base', 'other'];
const base = { notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true };
const orbit = (parent, aKm, epoch = T) => ({ kind: 'orbit', parent, aKm, e: 0, iDeg: 0, omDeg: 0, wDeg: 0, m0Deg: 0, epochJd: epoch });

/** The rich story every run starts from. */
function richStory() {
  const ex = validateScenario(exampleScenario(T)).scenario;
  const ctx = C.createContext(ex.objects);
  const solve = (stops, profile = 'thrust', accelG = 0.3) => {
    const res = C.resolveRoute({ profile, accelG, stops }, ctx, parseDateToJd);
    assert.deepEqual(res.errors, []);
    return { kind: 'route', profile, accelG, stops: res.stops };
  };
  const extra = [
    { ...base, id: 'r-tender', name: 'Tender', type: 'ship', color: '#aaaaaa', drive: { kind: 'torch', accelG: 0.3 }, motion: { kind: 'colocated', parent: 'ex-gateway', label: 'Docked' } },
    { ...base, id: 'r-ring', name: 'Ring Habitat', type: 'habitat', color: '#bbbbbb', motion: { kind: 'colocated', parent: 'ex-gateway' } },
    { ...base, id: 'r-escort', name: 'Escort', type: 'ship', color: '#cccccc', drive: { kind: 'torch', accelG: 0.5 }, motion: orbit('ex-yards', 800) },
    { ...base, id: 'r-out', name: 'Outbound', type: 'ship', color: '#dddddd', drive: { kind: 'torch', accelG: 0.3 }, motion: solve([{ ref: 'ex-gateway', departStr: String(T + 5) }, { ref: 'mars', departStr: '+9' }, { ref: 'ex-gateway' }]) },
    { ...base, id: 'r-chaser', name: 'Chaser', type: 'ship', color: '#eeeeee', drive: { kind: 'torch', accelG: 1 }, motion: solve([{ ref: 'mars', departStr: String(T + 20) }, { ref: 'ex-ardent', leg: { profile: 'thrust', mode: 'intercept', accelG: 1 } }]) },
    { ...base, id: 'r-pinnace', name: 'Pinnace', type: 'ship', color: '#999999', drive: { kind: 'torch', accelG: 0.3 }, motion: { kind: 'colocated', parent: 'ex-ardent', label: 'Docked' } },
    { ...base, id: 'r-buoy', name: 'Buoy', type: 'other', color: '#777777', motion: { kind: 'fixed', x: 2.2, y: -0.7, z: 0.05 } },
    // a chain: a station round a moon, a barge that flew there long ago and is parked at it, a dinghy docked at the
    // barge, and a caller whose trip stops at the barge for a stay and goes on
    { ...base, id: 'r-europa', name: 'Europa Station', type: 'station', color: '#667788', motion: orbit('europa', 4000) },
    // a field this version of the tool does not know: it must come through every undo untouched
    { ...base, id: 'r-flag', name: 'Flagship', type: 'fleet', color: '#ffffff', drive: { kind: 'torch', accelG: 0.2 }, laterField: { id: 'f1', name: 'Outer Compact' }, motion: orbit('mars', 12000) },
    // fleets: one under way for most of the story, with ships that were in it from the beginning; one attached to it
    { ...base, id: 'r-grand', name: 'Grand Fleet', type: 'fleet', color: '#ff9447', drive: { kind: 'torch', accelG: 0.01 }, faction: 'fa-navy', motion: solve([{ ref: 'earth', departStr: String(T + 4) }, { ref: 'mars', departStr: '+60' }, { ref: 'ceres', departStr: '+40' }, { ref: 'earth' }], 'thrust', 0.01) },
    { ...base, id: 'r-second', name: 'Second Squadron', type: 'fleet', color: '#f0607e', drive: { kind: 'torch', accelG: 0.02 }, faction: 'fa-mars', motion: { kind: 'colocated', parent: 'r-grand', joined: true } },
    ...['Lynx', 'Otter', 'Marten', 'Stoat'].map((n, i) => ({ ...base, id: `r-${n.toLowerCase()}`, name: n, type: 'ship', color: '#abcabc', drive: { kind: 'torch', accelG: 0.05 }, motion: { kind: 'colocated', parent: i < 3 ? 'r-grand' : 'r-second', joined: true } })),
    { ...base, id: 'r-guard', name: 'Mars Guard', type: 'fleet', color: '#f0607e', drive: { kind: 'torch', accelG: 0.3 }, motion: { kind: 'colocated', parent: 'mars', label: 'Docked' } },
    { ...base, id: 'r-ares', name: 'Ares', type: 'ship', color: '#fedcba', drive: { kind: 'torch', accelG: 0.3 }, faction: 'fa-mars', motion: { kind: 'colocated', parent: 'mars', label: 'Docked' } },
  ];
  {
    const c1 = C.createContext([...ex.objects, ...extra]);
    const solve1 = (ctx1, stops) => { const res = C.resolveRoute({ profile: 'thrust', accelG: 0.3, stops }, ctx1, parseDateToJd); assert.deepEqual(res.errors, []); return { kind: 'route', profile: 'thrust', accelG: 0.3, stops: res.stops }; };
    const barge = { ...base, id: 'r-barge', name: 'Barge', type: 'ship', color: '#556677', drive: { kind: 'torch', accelG: 0.3 }, motion: solve1(c1, [{ ref: 'mars', departStr: String(T - 300) }, { ref: 'r-europa' }]) };
    const c2 = C.createContext([...ex.objects, ...extra, barge]);
    extra.push(barge,
      { ...base, id: 'r-dinghy', name: 'Dinghy', type: 'ship', color: '#445566', drive: { kind: 'torch', accelG: 0.3 }, motion: { kind: 'colocated', parent: 'r-barge', label: 'Docked' } },
      { ...base, id: 'r-caller', name: 'Caller', type: 'ship', color: '#334455', drive: { kind: 'torch', accelG: 0.3 }, motion: solve1(c2, [{ ref: 'earth', departStr: String(T - 30) }, { ref: 'r-barge', departStr: '+120' }, { ref: 'ceres' }]) });
    // two ships whose courses involve each other: a gig leaves its hauler, the hauler later flies to the gig, and a
    // yawl flies to the hauler (deleting the gig and then the hauler once left the yawl pointing at nothing)
    const hauler0 = { ...base, id: 'r-hauler', name: 'Hauler', type: 'ship', color: '#223344', drive: { kind: 'torch', accelG: 0.3 }, motion: { kind: 'colocated', parent: 'venus', label: 'Docked' } };
    const gig = { ...base, id: 'r-gig', name: 'Gig', type: 'ship', color: '#112233', drive: { kind: 'torch', accelG: 0.3 }, motion: solve1(C.createContext([...ex.objects, ...extra, hauler0]), [{ ref: 'r-hauler', departStr: String(T + 1) }, { ref: 'mercury' }]) };
    const hauler = { ...hauler0, motion: solve1(C.createContext([...ex.objects, ...extra, gig, hauler0]), [{ ref: 'venus', departStr: String(T + 12) }, { ref: 'r-gig' }]) };
    extra.push(gig, hauler,
      { ...base, id: 'r-yawl', name: 'Yawl', type: 'ship', color: '#001122', drive: { kind: 'torch', accelG: 0.3 }, motion: solve1(C.createContext([...ex.objects, ...extra, gig, hauler]), [{ ref: 'mars', departStr: String(T + 25) }, { ref: 'r-hauler' }]) });
  }
  // one ship with a leg already cut short (a course change made with G half-way to the yards)
  let cut = { ...base, id: 'r-cut', name: 'Turncoat', type: 'ship', color: '#888888', drive: { kind: 'torch', accelG: 0.3 }, motion: orbit('earth', 9000) };
  const all = () => [...ex.objects, ...extra, cut];
  cut = { ...cut, motion: planCourse(cut, { ref: 'ex-olympus' }, { mode: 'rendezvous' }, T + 1, C.createContext(all())).apply(true) };
  cut = { ...cut, motion: planCourse(cut, { ref: 'r-buoy' }, { mode: 'rendezvous' }, T + 2.5, C.createContext(all())).apply(true) };
  assert.equal(cut.motion.stops[1].aborted.ref, 'ex-olympus');
  const factions = [{ id: 'fa-navy', name: 'Navy', color: '#ff9447', notes: 'Slow to decide.' }, { id: 'fa-mars', name: 'Mars Republic', color: '#f0607e', notes: '' }];
  return { ...ex, name: 'The Long Night', factions, objects: all(), view: { ...ex.view, jd: T + 3, focus: 'sun', selection: null, hiddenIds: ['r-ring', 'mars', 'ex-hermes', 'r-buoy'] } };
}

/** The text the tool would save now, less the time of saving and the save counter. */
function savedText() {
  assert.equal(saveNow(), true, 'the story was saved');
  const doc = JSON.parse(localStorage.getItem(STORAGE_KEY));
  doc.savedAt = null;
  doc.story = { ...doc.story, rev: null, past: null }; // (past: the story's own record of the versions it has been, which grows with every save)
  return JSON.stringify(doc);
}

/** Nothing refers to an object that is not in the story, and nothing is set aside. */
function assertSound(when) {
  const s = store.get();
  for (const o of s.objects) {
    for (const ref of C.referencedIds(o)) {
      if (ref == null) continue;
      assert.ok(hasBody(ref) || s.ctx.byId.has(ref), `${when}: ${o.name} refers to ${ref}, which is not in the story`);
    }
    // (the course of a deleted thing is kept under a name: every name in use must stand for a course, and be saved with the story)
    for (const ref of C.keptRefsOf(o.motion)) assert.ok(C.keptDef(ref) && serializeScenario().kept?.[ref], `${when}: ${o.name} refers to the kept place ${ref}, which nothing in the story holds`);
  }
  const factions = new Set(s.factions.map((f) => f.id));
  for (const x of [...s.objects, ...s.events]) for (const f of [x.faction, ...(x.factionWas ?? []).map((w) => w.faction)]) assert.ok(f == null || factions.has(f), `${when}: ${x.name ?? x.title} is in a faction that is not there`);
  for (const e of s.events) assert.ok(e.place == null || hasBody(e.place) || s.ctx.byId.has(e.place), `${when}: ${e.title} took place at something that is not there`);
  assertFleets(when);
  C.checkTrips(s.ctx);
  assert.deepEqual([...s.ctx.problems.values()].map((p) => p.why), [], `${when}: nothing is set aside`);
  assert.ok(s.selection == null || hasBody(s.selection) || s.ctx.byId.has(s.selection), `${when}: the selection is there`);
  assert.ok(hasBody(s.focus) || s.ctx.byId.has(s.focus), `${when}: the followed object is there`);
}

/** Every ship is where its fleet is for as long as it is in it, and nothing jumps when it joins or leaves. */
function assertFleets(when) {
  const { objects, ctx } = store.get();
  // being in a fleet never makes a ship stop existing: where its fleet does not exist, it is on its own
  const groups = F.groupsOf(store.get());
  for (const f of objects) if (F.isFleet(f)) for (const t of [f.existsFromJd - 1, f.existsUntilJd + 1]) if (f.existsFromJd != null || f.existsUntilJd != null) if (!C.existsAt(f, t)) for (const o of objects) assert.notEqual(groups.at(t).fleetOf(o.id), f.id, `${when}: ${o.name} is in ${f.name} on ${formatJd(t)}, when that does not exist`);
  const km = (a, b, t) => { const p = C.positionOf(a, t, ctx), q = C.positionOf(b, t, ctx); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) * KM; };
  for (const o of objects) for (const b of F.staysOf(o)) {
    if (!ctx.byId.has(b.fleet) || ctx.problems.size) continue;
    const lo = Math.max(b.from, T - 40), hi = Math.min(b.until, T + 500);
    if (!(hi > lo)) continue;
    for (const t of [lo, (lo + hi) / 2, hi - 1e-6]) assert.ok(km(o.id, b.fleet, t) < EXACT_KM, `${when}: ${o.name} is not where its fleet is on ${formatJd(t)}`);
    // (into another fleet at the same world at the same moment: from one place round that world to another)
    if (b.until === Infinity || C.isJoined(o.motion.stops[b.stop + 1])) continue;
    const p = C.positionOf(o.id, b.until - 1e-6, ctx);
    const jump = () => { const a = C.positionOf(o.id, b.until - 1e-6, ctx), q = C.positionOf(o.id, b.until + 1e-6, ctx), v = C.velocityOf(o.id, b.until + 1e-6, ctx); return (Math.hypot(a[0] - q[0], a[1] - q[1], a[2] - q[2]) - 2e-6 * Math.hypot(...v)) * KM; };
    let gap = jump();
    // (the exact courses are forgotten when there are too many of them, and the page works them out again in the background: so does this)
    if (gap > 60) { for (let pass = 0; pass < 3; pass++) for (const x of objects) C.settleDrift(x, b.until, ctx); gap = Math.min(gap, jump()); }
    // (engines off: the point is written down when it leaves, and a drift that hangs on other ships' trips may be
    // worked out more exactly later than that; the background does it at once on the page, and not at all in this test)
    const slack = o.motion.stops[b.stop + 1]?.kind === 'waypoint' ? 3e-4 * Math.hypot(...p) * KM : 0;
    // (its fleet itself may have moved at that very moment, from one place round a world to another: attached there and then)
    const [x, y] = [b.until - 1e-6, b.until + 1e-6].map((t) => C.positionOf(b.fleet, t, ctx)), theirs = Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) * KM;
    // (or it went over to another fleet at the same world at that moment, and that one was deleted since: its place there is the ship's own)
    const next = o.motion.stops[b.stop + 1], worlds = [C.hostWorldId(o.id, b.until - 1e-6, ctx) ?? C.hostWorldId(b.fleet, b.until + 1e-6, ctx), C.hostWorldId(o.id, b.until + 1e-6, ctx)]; // (also at the moment the fleet arrives there)
    const round = next.left && worlds[0] && worlds[0] === worlds[1] ? 1e6 : 0;
    assert.ok(gap < 60 + slack + theirs + round, `${when}: ${o.name} jumps ${gap} km when it leaves its fleet on ${formatJd(b.until)}: ${JSON.stringify(o.motion)}`);
  }
}

/** Work out in full, now, every trip of these objects (what the screen does in the background). */
function settle(ctx, ids) {
  for (let pass = 0; pass < 3; pass++) {
    for (const id of ids) {
      const o = ctx.byId.get(id);
      if (o?.motion?.kind !== 'route' || C.isSetAside(id, ctx)) continue;
      for (let i = 0; i < o.motion.stops.length - 1; i++) {
        if (o.motion.stops[i].departJd == null || (o.motion.stops[i + 1].aborted ?? o.motion.stops[i + 1]).arriveJd == null) continue;
        const leg = C.legData(o, i, ctx);
        if (leg.thrustParams && !TR.peekTrajectory(leg.thrustKey)) TR.computeTrajectoryNow('thrust', leg.thrustParams);
        if (leg.nbodyParams && !TR.peekTrajectory(leg.nbodyKey)) TR.computeTrajectoryNow('ballistic', leg.nbodyParams);
      }
    }
    ctx.posCache.clear();
  }
}

/**
 * Before a delete: note where every other object is at many dates. Returns the check to make afterwards (and again
 * after an undo and a redo): nothing but the deleted thing may have moved, at any of those dates.
 * @param {boolean} full also work every trip concerned out in full, on both sides
 */
function watchDelete(id, r, full) {
  const s = store.get();
  const gone = s.ctx.byId.get(id);
  const others = s.objects.filter((o) => o.id !== id).map((o) => o.id);
  const concerned = [id, ...C.dependentsOf(id, s.ctx)];
  // dates: spread over years, and the very dates at which something concerned arrives or leaves (and just around them)
  const dates = [s.jd, T - 350, T - 30, T + 3.3, T + 47.7, T + 400, T + 2600];
  for (let k = 0; k < 6; k++) dates.push(T - 200 + r.next() * 1500);
  for (const cid of concerned) {
    const m = s.ctx.byId.get(cid)?.motion;
    if (m?.kind !== 'route') continue;
    for (const st of m.stops) for (const t of [st.arriveJd, st.departJd]) if (Number.isFinite(t)) dates.push(t - 0.37, t, t + 0.011, t + 6.5);
  }
  const places = (ctx) => others.map((oid) => dates.map((t) => C.positionOf(oid, t, ctx)));
  // (a drift hangs on the least change of speed: with one in it, both sides are worked out exactly, as the page does in the background)
  const exact = (ctx) => { if (F.isFleet(gone) || C.terminalDrift(gone, s.ctx)) {
    // (those concerned, and whatever their courses hang on)
    const all = new Set(concerned);
    for (const x of all) for (const ref of C.referencedIds(ctx.byId.get(x) ?? gone)) if (ref != null && ctx.byId.has(ref)) all.add(ref);
    for (let pass = 0; pass < 2; pass++) for (const x of all) if (ctx.byId.has(x) && !C.isSetAside(x, ctx)) C.settleDrift(ctx.byId.get(x), T + 3000, ctx);
  } };
  exact(s.ctx);
  if (full) settle(s.ctx, concerned);
  const was = places(s.ctx);
  const same = (now, when) => {
    others.forEach((oid, a) => dates.forEach((t, b) => {
      const apart = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) * KM;
      let km = apart(was[a][b], now[a][b]);
      // (what flew through its last stop and on: at the very moment it passes there, its ships have a stop of no length of their own, and
      // a stop is where the thing met there is, some metres from the course that is flown: looked at a second later)
      if (km >= EXACT_KM && km < 1 && C.terminalDrift(gone, s.ctx)) km = apart(C.positionOf(oid, t + 1e-5, s.ctx), C.positionOf(oid, t + 1e-5, store.get().ctx));
      assert.ok(km < EXACT_KM, `${when}: ${store.get().ctx.byId.get(oid)?.name ?? oid} moved ${km} km on ${formatJd(t)} (${gone.name} was ${JSON.stringify(gone.motion).slice(0, 200)}; it was ${JSON.stringify(s.ctx.byId.get(oid)?.motion).slice(0, 400)})`);
    }));
  };
  return {
    after() { const c = store.get().ctx; exact(c); if (full) settle(c, concerned); same(places(c), `after deleting ${gone.name}`); },
    undone() { same(places(store.get().ctx), `after undoing the delete of ${gone.name}`); },
  };
}

/** One random edit. Returns a word for it, or null when it could not be made this time. */
function edit(r, n, full = false) {
  const s = store.get();
  const objs = s.objects, ids = objs.map((o) => o.id);
  const any = () => r.pick(objs);
  const place = (notId) => { const pool = [...BODIES, ...ids.filter((x) => x !== notId), ...ids.filter((x) => x !== notId)]; return r.pick(pool); };
  const wouldBreak = (o) => !!F.problemAfter(o, store.get().objects);
  const newMotion = (id) => {
    const k = r.int(6);
    if (k === 0) return orbit(r.pick(BODIES), 8000 + r.int(40000), T + r.int(30));
    if (k === 1) return { kind: 'colocated', parent: place(id), label: r.pick(['Docked', 'Surface', 'Nearby']) };
    if (k === 2) return { kind: 'lagrange', primary: 'earth', secondary: 'moon', point: r.pick(['L1', 'L2', 'L4', 'L5']) };
    if (k === 3) return { kind: 'fixed', x: r.next() * 6 - 3, y: r.next() * 6 - 3, z: r.next() * 0.2 - 0.1 };
    // a route of two or three stops, solved by the tool as the form does it
    const profile = r.pick(['thrust', 'thrust', 'brachistochrone', 'ballistic', 'linear']);
    const t0 = s.jd + r.int(40);
    const stops = [{ ref: place(id), departStr: String(t0) }];
    const more = 1 + r.int(2);
    for (let i = 0; i < more; i++) {
      const stop = { ref: place(id) };
      if (profile === 'ballistic' || profile === 'linear') stop.arriveStr = `+${40 + r.int(300)}`;
      else stop.arriveStr = '';
      if (i < more - 1) stop.departStr = `+${1 + r.int(20)}`;
      if (r.chance(0.3) && profile === 'thrust') stop.leg = { profile: 'thrust', mode: r.pick(['rendezvous', 'intercept']), accelG: r.pick([0.1, 0.3, 1]) };
      stops.push(stop);
    }
    if (stops.some((st, i) => i > 0 && st.ref === stops[i - 1].ref)) return null;
    const res = C.resolveRoute({ profile, accelG: profile === 'linear' || profile === 'ballistic' ? null : r.pick([0.05, 0.3, 1]), stops }, s.ctx, parseDateToJd);
    if (res.errors.length) return null;
    const m = { kind: 'route', profile, stops: res.stops };
    if (profile === 'thrust' || profile === 'brachistochrone') m.accelG = 0.3;
    return m;
  };
  const drivers = objs.filter((o) => C.driveOf(o) && !C.isSetAside(o.id, s.ctx));

  switch (r.int(28)) {
    case 0: case 1: { // add
      const id = `n-${n}`, type = r.pick(TYPES);
      const motion = newMotion(id);
      if (!motion) return null;
      const o = { ...base, id, name: `New ${n}`, type, color: r.pick(COLORS), tags: r.chance(0.5) ? ['Navy'] : [], motion };
      if (C.DRIVE_TYPES.has(type)) o.drive = r.chance(0.7) ? { kind: 'torch', accelG: r.pick([0.1, 0.3, 1]) } : { kind: 'coast' };
      if (wouldBreak(o)) return null;
      upsertObject(o);
      return 'add';
    }
    case 2: { // edit through the form: several fields at once
      if (!objs.length) return null;
      const was = any();
      const o = { ...was, tags: r.chance(0.5) ? ['Act 2', 'Navy'] : [], existsFromJd: r.chance(0.3) ? T - 100 : null, existsUntilJd: r.chance(0.2) ? T + 9000 : null, showPath: r.chance(0.8), notes: `${was.notes} (seen to)` };
      upsertObject(o);
      return 'edit';
    }
    case 3: if (!objs.length) return null; { const o = any(); upsertObject({ ...o, name: `${o.name.replace(/ \d+$/, '')} ${n}` }); return 'rename'; }
    case 4: if (!objs.length) return null; { const o = any(); upsertObject({ ...o, color: r.pick(COLORS.filter((c) => c !== o.color)) }); return 'recolour'; }
    case 5: { // re-route (or move) through the form
      if (!objs.length) return null;
      const was = any();
      const motion = newMotion(was.id);
      if (!motion) return null;
      const o = { ...was, motion };
      if (wouldBreak(o)) return null;
      upsertObject(o);
      return 're-route';
    }
    case 6: case 7: { // a course with G or T, for one ship or several
      if (!drivers.length) return null;
      const who = r.chance(0.25) ? drivers.filter(() => r.chance(0.5)).slice(0, 3) : [r.pick(drivers)];
      if (!who.length) return null;
      const target = r.chance(0.15) ? { point: [r.next() * 4 - 2, r.next() * 4 - 2, 0] } : { ref: place(null) };
      const mode = r.pick(['rendezvous', 'rendezvous', 'intercept']);
      const changes = [];
      for (const o of who) {
        if (target.ref === o.id) continue;
        let plan;
        try { plan = planCourse(o, target, { mode }, s.jd, s.ctx); } catch { plan = { ok: false }; }
        if (plan.ok) changes.push({ id: o.id, motion: plan.apply(true) });
      }
      if (!changes.length) return null;
      // (several ships sent to one another at once could still close a circle between them: the form's check, again)
      let list = store.get().objects;
      for (const c of changes) list = list.map((o) => (o.id === c.id ? { ...o, motion: c.motion } : o));
      const ctx = C.createContext(list); C.checkTrips(ctx);
      if (ctx.problems.size || F.followProblem(list, s.ctx)) return null;
      setMotions(changes, `set the course of ${changes.length} ships`);
      return 'course';
    }
    case 8: { // cut engines
      const under = drivers.filter((o) => o.motion.kind === 'route');
      if (!under.length) return null;
      const o = r.pick(under);
      const res = planCutEngines(o, s.jd, s.ctx);
      if (!res.ok) return null;
      setMotions([{ id: o.id, motion: res.motion }], `cut the engines of ${o.name}`);
      return 'cut';
    }
    case 9: { // drive, as the command bar sets it
      if (!drivers.length) return null;
      const o = r.pick(drivers);
      const drive = r.chance(0.6) ? { kind: 'torch', accelG: r.pick([0.05, 0.2, 0.7, 2]) } : { kind: 'coast' };
      history.step(`change the drive of ${o.name}`, () => store.set({ objects: store.get().objects.map((x) => (x.id === o.id ? { ...x, drive } : x)) }));
      return 'drive';
    }
    case 10: case 11: { // delete, most often something others refer to
      if (objs.length < 4) return null;
      const used = objs.filter((o) => (s.ctx.usedBy.get(o.id)?.size ?? 0) > 0);
      const o = used.length && r.chance(0.7) ? r.pick(used) : any();
      const watch = watchDelete(o.id, r, full);
      deleteObject(o.id);
      watch.after();
      if (r.chance(0.4)) { // take it back and delete it again, on the spot: the same places each time
        assert.equal(history.undo(), `delete ${o.name}`);
        watch.undone();
        assert.equal(history.redo(), `delete ${o.name}`);
        watch.after();
      }
      return used.includes(o) ? 'delete (depended on)' : 'delete';
    }
    case 12: { // events: add, edit, delete
      const evs = s.events;
      const k = evs.length ? r.int(3) : 0;
      if (k === 0) upsertEvent({ id: `e-${n}`, jd: s.jd + r.int(200) - 50, title: `Event ${n}`, notes: '', color: r.pick(COLORS) });
      else if (k === 1) { const e = r.pick(evs); upsertEvent({ ...e, jd: e.jd + r.int(30) - 15, title: `${e.title}!`, notes: 'moved' }); }
      else deleteEvent(r.pick(evs).id);
      return 'event';
    }
    case 13: { // notes, typed key by key in one visit to the box
      if (!objs.length) return null;
      const o = any();
      const text = `${o.notes} Seed note ${n}.`;
      for (let i = o.notes.length + 1; i <= text.length; i++) patchObject(o.id, { notes: text.slice(0, i) }, { label: `notes of ${o.name}`, merge: `notes:${o.id}:${n}` });
      return 'notes';
    }
    case 14: store.set({ scenarioName: `The Long Night, draft ${n}` }); return 'name';
    case 16: case 17: { // put a ship in a fleet, or attach a fleet to one
      const fleets = objs.filter(F.isFleet), pairs = [];
      for (const o of objs) for (const f of fleets) if (F.whyNotJoin(o, f, s.jd, s.ctx) == null) pairs.push([o, f]);
      if (!pairs.length) return null;
      const [o, f] = r.pick(pairs), fromStart = F.neverMoved(o, s.jd) && !F.staysOf(o).length && r.chance(0.3);
      if (F.joinProblem(objs, [o.id], f.id, fromStart ? null : s.jd, s.ctx)) return null; // (it would close a circle of trips)
      joinFleetNow([o.id], f.id, { fromStart });
      return F.isFleet(o) ? 'attach' : 'join';
    }
    case 18: case 19: { // take ships out of their fleet, or a fleet from the one it is attached to
      const inOne = objs.filter((o) => F.fleetAt(o, s.jd));
      if (!inOne.length) return null;
      const o = r.pick(inOne);
      leaveFleetNow([o.id]);
      return F.isFleet(o) ? 'detach' : 'leave';
    }
    case 20: { // form a fleet of ships that are at one place
      const ships = objs.filter((o) => F.FLEET_SHIPS.has(o.type) && !F.fleetAt(o, s.jd) && C.hostWorldId(o.id, s.jd, s.ctx) && C.existsAt(o, s.jd));
      if (!ships.length) return null;
      const first = r.pick(ships), world = C.hostWorldId(first.id, s.jd, s.ctx), all = ships.filter((o) => C.hostWorldId(o.id, s.jd, s.ctx) === world).slice(0, 4);
      const f = { ...base, id: `fl-${n}`, name: `Fleet ${n}`, type: 'fleet', color: r.pick(COLORS), drive: { kind: 'torch', accelG: 0.1 }, motion: { kind: 'colocated', parent: world, label: 'Docked' } };
      const c = C.createContext(F.joinFleet([...objs, f], all.map((o) => o.id), f.id, s.jd, C.createContext([...objs, f])));
      C.checkTrips(c);
      if (c.problems.size) return null;
      formFleet(f, all.map((o) => o.id));
      return 'form a fleet';
    }
    case 26: case 27: { // a fleet is formed on a date, ends on one, or neither any more
      const fleets = objs.filter(F.isFleet);
      if (!fleets.length) return null;
      const f = r.pick(fleets), from = r.chance(0.4) ? s.jd - r.int(60) : null, until = r.chance(0.6) ? s.jd + 1 + r.int(150) : null, next = { ...f, existsFromJd: from, existsUntilJd: until };
      if (F.problemAfter(next, objs)) return null;
      upsertObject(next);
      for (const o of store.get().objects) for (const b of F.staysOf(o)) if (b.fleet === f.id && until != null && b.from < until) assert.ok(b.until <= until, `${o.name} is in ${f.name} after it has ended`);
      return 'a fleet\'s dates';
    }
    case 21: { // a faction: made, renamed, recoloured, its notes typed
      const list = s.factions, k = list.length ? r.int(4) : 0, f = list.length ? r.pick(list) : null;
      if (k === 0) upsertFaction({ id: `fa-${n}`, name: `Faction ${n}`, color: r.pick(COLORS), notes: '' });
      else if (k === 1) upsertFaction({ id: f.id, name: `${f.name.replace(/ \d+$/, '')} ${n}` });
      else if (k === 2) upsertFaction({ id: f.id, color: r.pick(COLORS.filter((c) => c !== f.color)) });
      else for (let i = 1; i <= 5; i++) upsertFaction({ id: f.id, notes: `${f.notes} ${'note'.slice(0, i)}${n}` }, { merge: `faction-notes:${f.id}:${n}` });
      return 'faction';
    }
    case 22: case 23: { // put something in a faction, or take it out
      if (!objs.length) return null;
      const ids2 = r.chance(0.3) ? objs.filter(() => r.chance(0.3)).map((o) => o.id) : [any().id], motions = objs.map((o) => o.motion);
      if (assignFaction(ids2, r.chance(0.8) && s.factions.length ? r.pick(s.factions).id : null, r.chance(0.5) ? s.jd : null) == null) return null;
      assert.ok(store.get().objects.every((o, i) => o.motion === motions[i]), 'a change of faction moves nothing');
      return 'assign';
    }
    case 24: { // delete a faction: nothing moves, and no object goes
      if (!s.factions.length) return null;
      const motions = objs.map((o) => o.motion);
      deleteFaction(r.pick(s.factions).id);
      assert.ok(store.get().objects.every((o, i) => o.motion === motions[i]), 'deleting a faction moves nothing');
      return 'delete a faction';
    }
    case 25: { // an event gets a faction and a place, or loses them
      if (!s.events.length) return null;
      const { faction: _f, place: _p, ...e } = r.pick(s.events);
      upsertEvent({ ...e, ...(s.factions.length && r.chance(0.7) ? { faction: r.pick(s.factions).id } : {}), ...(r.chance(0.7) ? { place: r.pick([...BODIES, ...ids]) } : {}) });
      return 'event links';
    }
    default: { // a base's place, or a merged import
      const bases = objs.filter((o) => o.motion.kind === 'colocated' && hasBody(o.motion.parent));
      if (bases.length && r.chance(0.6)) {
        const o = r.pick(bases);
        patchObject(o.id, { motion: { ...o.motion, lat: r.int(180) - 90, lon: r.int(360) } }, { label: `choose the place of ${o.name}` });
        return 'place';
      }
      const other = validateScenario({ version: 1, name: `Convoy ${n}`, objects: [
        { ...base, id: 'r-tender', name: `Imported tender ${n}`, type: 'ship', color: '#123456', motion: orbit('venus', 9000) }, // an id already in use: it gets a new one
        { ...base, id: `imp-${n}`, name: `Imported rider ${n}`, type: 'ship', color: '#654321', motion: { kind: 'colocated', parent: 'r-tender' } },
      ], events: [{ id: `ie-${n}`, jd: T + n, title: `Imported event ${n}`, notes: '', color: '#ffcc66' }] }).scenario;
      history.step(`merge the imported “${other.name}”`, () => applyScenario(other, 'merge'));
      return 'merge';
    }
  }
}

const tally = {};
let bursts = 0, pastTheLimit = 0, deletesWatched = 0;
for (let seed = FROM; seed <= SEEDS; seed++) {
  const EDITS = editsFor(seed);
  test(`seed ${seed}: ${EDITS} random edits with undo and redo mixed in, then undone and redone to the letter`, () => {
    const r = rng(seed * 7919);
    localStorage.clear();
    applyScenario(richStory(), 'replace');
    setHidden(['r-tender'], true);
    const view = { jd: store.get().jd, selection: store.get().selection, focus: store.get().focus };
    /** The date, the selection and the followed object are not undone: the test moves them, so the test puts them back. */
    const text = () => { store.set(view); return savedText(); };
    assert.deepEqual(history.size(), { undo: 0, redo: 0 });
    assertSound('at the start');
    // The test's own account of the history: the saved text of every state that can be reached by undoing (the last
    // is the present one), and of every state that can be reached by redoing.
    let past = [text()];
    let future = [];
    const agree = (when) => assert.deepEqual(history.size(), { undo: past.length - 1, redo: future.length }, `${when}: the history holds what the test expects`);
    const undoOne = (when) => {
      const label = history.undo();
      assert.ok(label, `${when}: there is a step to undo`);
      future.push(past.pop());
      assert.equal(text(), past[past.length - 1], `${when}: after undoing “${label}” the saved text is what it was before that step`);
      return label;
    };
    const redoOne = (when) => {
      const label = history.redo();
      assert.ok(label, `${when}: there is a step to redo`);
      past.push(future.pop());
      assert.equal(text(), past[past.length - 1], `${when}: after redoing “${label}” the saved text is what it was after that step`);
      return label;
    };
    let n = 0, tries = 0, edits = 0, fullAt = 0, slowest = [0, ''];
    while (edits < EDITS && tries < EDITS * 12) {
      tries++;
      // look somewhere else between edits: another date, another selection, another followed object (never a step)
      if (r.chance(0.5)) store.set({ jd: T + r.int(400) - 20 });
      // (often on the very date on which something sets out, arrives, joins or leaves: "Next event" puts the clock there)
      if (r.chance(0.3)) { const at = store.get().objects.flatMap((o) => (o.motion?.stops ?? []).flatMap((x) => [x.arriveJd, x.departJd])).filter((t) => t > T - 50 && t < T + 500); if (at.length) store.set({ jd: r.pick(at) }); }
      if (r.chance(0.3)) { const o = store.get().objects; store.set({ selection: o.length && r.chance(0.7) ? r.pick(o).id : null, focus: o.length && r.chance(0.3) ? r.pick(o).id : 'sun' }); }
      // a burst of undo, and of redo, in between the edits
      if (past.length > 1 && r.chance(0.12)) {
        bursts++;
        const back = 1 + r.int(Math.min(7, past.length - 1));
        for (let k = 0; k < back; k++) { const label = undoOne('in a burst'); if (k === back - 1) assertSound(`after undoing “${label}” in a burst`); }
        const forth = r.int(back + 1);
        for (let k = 0; k < forth; k++) redoOne('in a burst');
        agree('after a burst');
        assertSound('after a burst of undo and redo');
      }
      const before = history.size().undo;
      const redoable = history.size().redo;
      const t0 = performance.now(), held = store.get().objects, heldJd = store.get().jd;
      // (SSM_DUMP: a folder for the story just before and just after an edit that fails, to look into)
      const dump = (e) => { if (process.env.SSM_DUMP) fs.writeFileSync(`${process.env.SSM_DUMP}/seed-${seed}.json`, JSON.stringify({ message: e.message, jd: heldJd, before: held, after: store.get().objects, kept: serializeScenario().kept })); return e; };
      let what;
      try { what = edit(r, ++n, seed <= 3); } catch (e) { throw dump(e); }
      if (performance.now() - t0 > slowest[0]) slowest = [performance.now() - t0, what];
      if (process.env.SSM_DUMP && performance.now() - t0 > 2000) fs.writeFileSync(`${process.env.SSM_DUMP}/slow-${seed}-${n}.json`, JSON.stringify({ what, ms: performance.now() - t0, jd: heldJd, before: held, after: store.get().objects }));
      if (before === history.limit) fullAt++;
      const made = history.size().undo - before;
      // (at the limit a new step pushes the oldest out: the count stays, and what could be redone is gone)
      const stepped = made === 1 || (before === history.limit && made === 0 && history.size().redo === 0 && (redoable > 0 || text() !== past[past.length - 1]));
      assert.ok(made === 0 || made === 1, `${what}: one edit is one step (it made ${made})`);
      if (!stepped) { agree(`after an edit that changed nothing (${what})`); continue; }
      edits++;
      tally[what] = (tally[what] ?? 0) + 1;
      if (what.startsWith('delete')) deletesWatched++;
      try { assertSound(`after ${what} (edit ${edits})`); } catch (e) { throw dump(e); }
      future = []; // a new edit drops what could have been redone
      past.push(text());
      if (past.length > history.limit + 1) past.shift(); // the oldest step is forgotten
      assert.notEqual(past[past.length - 1], past[past.length - 2], `${what}: a step changes the saved text`);
      agree(`after ${what}`);
      assert.equal(history.redo(), null, 'nothing can be redone after a new edit');
    }
    assert.ok(edits >= EDITS * 0.8, `the run made ${edits} edits`);
    const start = past[0], end = past[past.length - 1], steps = past.length - 1;
    if (process.env.SSM_TIMES) console.log(`seed ${seed}: slowest edit ${slowest[1]} ${slowest[0].toFixed(0)} ms; the history was full ${fullAt} times`);
    assert.ok(steps <= history.limit, 'never more steps than the history keeps');
    // (A burst of undo followed by a new edit shortens the history, so a long run does not always fill it. Those that
    // do are counted: each new step then pushed the oldest out, and exactly the last 100 could still be undone.)
    if (fullAt > 0) pastTheLimit++;

    // ---- a few honest trips, worked out in the middle of all this: the answers of the build before undo
    for (let k = 0; k < 2; k++) {
      const key = r.pick(LIGHT_TRIPS);
      const { group: _g, ...was } = TABLE[key];
      assert.deepEqual(tripJob(key, { C, TR, planCourse, civilToJd }), was, `${key}: the same answer as the build before undo`);
    }

    // ---- undo all of it
    for (let k = steps; k >= 1; k--) {
      const label = undoOne(`step ${k}`);
      if (k % 5 === 0 || k < 4) assertSound(`after undoing “${label}”`);
    }
    assert.equal(history.undo(), null, 'and no more');
    assert.equal(text(), start, 'everything undone: the saved text of the start (or of as far back as the history reaches), exactly');
    if (EDITS <= history.limit) assert.deepEqual(store.get().objects.find((o) => o.id === 'r-flag')?.laterField, { id: 'f1', name: 'Outer Compact' }, 'a field this version does not know is still there');

    // ---- redo all of it
    for (let k = 1; k <= steps; k++) redoOne(`step ${k}`);
    assert.equal(history.redo(), null);
    assert.equal(text(), end, 'everything redone: the saved text of the end, exactly');
    assertSound('after redoing everything');

    // ---- undo part, edit: what could have been redone is gone
    const back = 1 + r.int(Math.max(1, steps - 1));
    for (let k = 0; k < back; k++) undoOne('going back part of the way');
    agree('part of the way back');
    upsertEvent({ id: 'after-undo', jd: T + 1, title: 'A new turn', notes: '', color: '#ffffff' });
    assert.equal(history.size().redo, 0, 'a new edit drops what could have been redone');
    assert.equal(history.redo(), null);
    assert.equal(history.size().undo, steps - back + 1);
    const turned = text();
    assert.equal(history.undo(), 'add event “A new turn”');
    assert.equal(text(), past[past.length - 1]);
    history.redo();
    assert.equal(text(), turned);
    while (history.undo() != null) { /* back to the start once more */ }
    assert.equal(text(), start, 'and from there everything can still be undone to the start');
  });
}

test('the runs between them made every kind of edit', { skip: SEEDS - FROM < 9 ? 'too few seeds' : false }, () => {
  const RUNS = SEEDS - FROM + 1;
  const kinds = ['add', 'edit', 'rename', 'recolour', 're-route', 'course', 'cut', 'drive', 'delete', 'delete (depended on)', 'event', 'notes', 'name', 'place', 'merge',
    'join', 'leave', 'attach', 'detach', 'form a fleet', 'a fleet\'s dates', 'faction', 'assign', 'delete a faction', 'event links'];
  for (const k of kinds) assert.ok((tally[k] ?? 0) > 0, `${k}: made ${tally[k] ?? 0} times (${JSON.stringify(tally)})`);
  if (RUNS >= 8) {
    assert.ok(bursts > RUNS, `undo and redo were mixed in between the edits ${bursts} times`);
    assert.ok(pastTheLimit >= Math.floor(RUNS / 8), `${pastTheLimit} runs went past the limit of steps`);
    assert.ok(deletesWatched > RUNS * 2, `the places of everything else were measured around ${deletesWatched} deletes`);
  }
});
