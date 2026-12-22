// Numeric snapshot of the simulation, used as a regression fixture (brief §4, task 0.1).
//
// `takeSnapshot()` evaluates the current code and returns a plain object:
//   bodies     static data of every natural body (type, parent, radius, GM)
//   poles      spin-pole direction (ecliptic J2000 unit vector) of every body that has one, at POLE_JD
//   positions  heliocentric state of every natural body at five dates from 1900 to 2300
//   example    the example scenario generated for a fixed date: stops, every leg, object positions
//   porkchop   one Earth -> Mars launch-window grid
//
// tests/fixtures/baseline-v0.3.0.json holds the snapshot taken from commit 372c3be (v0.3.0), before any
// repair. tests/numeric/baseline.test.mjs compares the current snapshot with it.
import { buildCatalog } from '../../src/data/catalog.js';
import { initEphemeris, allBodies, getState, equatorialPlane } from '../../src/sim/ephemeris.js';
import { createContext, legData, legSpec, positionOf, nameOfStop } from '../../src/sim/custom.js';
import { computeTrajectoryNow } from '../../src/sim/trajectory.js';
import { ballisticSummary, auditSummary, routeDeltaV } from '../../src/sim/legPhysics.js';
import { exampleScenario } from '../../src/sim/scenario.js';
import { computePorkchopSync, PORKCHOP_DEFAULTS } from '../../src/sim/porkchop.js';
import { civilToJd } from '../../src/astro/time.js';

/** The five snapshot dates (UTC). */
export const SNAPSHOT_DATES = {
  '1900-01-01': civilToJd(1900, 1, 1),
  '2000-01-01T12': civilToJd(2000, 1, 1, 12),
  '2026-12-22': civilToJd(2026, 12, 22),
  '2187-03-14T06:42': civilToJd(2187, 3, 14, 6, 42),
  '2300-01-01': civilToJd(2300, 1, 1),
};
/** The date the example scenario is generated for, and the date poles are evaluated at. */
export const EXAMPLE_JD = civilToJd(2026, 12, 22);
export const POLE_JD = EXAMPLE_JD;

const num = (x) => (Number.isFinite(x) ? Number(x.toPrecision(14)) : null);
const vec = (v) => (v ? v.map(num) : null);

function snapshotBodies() {
  const out = {};
  for (const b of allBodies()) out[b.id] = { type: b.type, parent: b.parent ?? null, radiusKm: num(b.radiusKm), gmKm3S2: num(b.gmKm3S2) };
  return out;
}

function snapshotPoles() {
  const out = {};
  for (const b of allBodies()) {
    const p = equatorialPlane(b.id, POLE_JD);
    if (p) out[b.id] = vec(p.pole);
  }
  return out;
}

function snapshotPositions() {
  const out = {};
  for (const [label, jd] of Object.entries(SNAPSHOT_DATES)) {
    const at = {};
    for (const b of allBodies()) {
      const s = getState(b.id, jd);
      at[b.id] = { r: vec(s.r), v: vec(s.v) };
    }
    out[label] = at;
  }
  return out;
}

function snapshotExample() {
  const sc = exampleScenario(EXAMPLE_JD);
  const ctx = createContext(sc.objects);
  const objects = {};
  for (const o of sc.objects) {
    const rec = { type: o.type, motion: o.motion.kind, positions: {} };
    for (const dt of [0, 12, 15, 40, 100, 300]) rec.positions[`t+${dt}`] = vec(positionOf(o.id, EXAMPLE_JD + dt, ctx));
    if (o.motion.kind === 'route') {
      rec.stops = o.motion.stops.map((s) => ({ ref: s.ref ?? null, arriveJd: num(s.arriveJd), departJd: num(s.departJd) }));
      rec.legs = [];
      for (let i = 0; i < o.motion.stops.length - 1; i++) {
        const leg = legData(o, i, ctx);
        // run the background jobs now so the snapshot holds the final (N-body) numbers
        if (leg.nbodyParams) computeTrajectoryNow('ballistic', leg.nbodyParams);
        if (leg.auditParams) computeTrajectoryNow('audit', leg.auditParams);
        const L = {
          from: nameOfStop(leg.fromStop, ctx), to: nameOfStop(leg.toStop, ctx), profile: legSpec(o.motion, i).profile,
          t0: num(leg.t0), t1: num(leg.t1), P0: vec(leg.P0), P1: vec(leg.P1), distanceAu: num(leg.D),
          accelAuDay2: num(leg.accel), vPeakAuDay: num(leg.vPeak), dvAuDay: num(leg.dv),
        };
        const bs = ballisticSummary(leg, ctx);
        if (bs) {
          L.ballistic = {
            status: bs.status, vinfDep: num(bs.vinfDep), vinfArr: num(bs.vinfArr), depDv: num(bs.dep.dv), arrDv: num(bs.arr.dv),
            totalDv: num(bs.totalDv), correctionMS: num(bs.correctionMS),
            closest: bs.closest.map((c) => ({ id: c.id, jd: num(c.jd), distAu: num(c.distAu) })), impacts: bs.impacts.length,
          };
        }
        const au = auditSummary(leg);
        if (au) L.audit = JSON.parse(JSON.stringify(au, (_k, v) => (typeof v === 'number' ? num(v) : v)));
        rec.legs.push(L);
      }
      const dv = routeDeltaV(o, ctx);
      if (dv) rec.routeDeltaV = { total: num(dv.total), legs: num(dv.legs), flybys: num(dv.flybys) };
    }
    objects[o.id] = rec;
  }
  return { jd: EXAMPLE_JD, objects, events: sc.events.map((e) => ({ id: e.id, jd: num(e.jd) })) };
}

function snapshotPorkchop() {
  const p = { ...PORKCHOP_DEFAULTS, t0: civilToJd(2027, 1, 1), spanDays: 1095.75, nx: 36, ny: 30 };
  const res = computePorkchopSync(p, 'earth', 'mars', createContext([]));
  return {
    from: 'earth', to: 'mars', t0: p.t0, spanDays: p.spanDays, nx: res.nx, ny: res.ny,
    vinfDep: Array.from(res.vinfDep, num), vinfArr: Array.from(res.vinfArr, num),
  };
}

/** Evaluate the whole snapshot with the current code. */
export function takeSnapshot() {
  initEphemeris(buildCatalog());
  return {
    bodies: snapshotBodies(),
    poles: snapshotPoles(),
    positions: snapshotPositions(),
    example: snapshotExample(),
    porkchop: snapshotPorkchop(),
  };
}

/**
 * Compare two snapshots. Numbers match when |a - b| <= abs + rel * max(|a|, |b|).
 * @returns {{path:string, a:any, b:any}[]} every differing leaf (path uses '/' separators)
 */
export function diffSnapshots(a, b, { rel = 1e-9, abs = 1e-12 } = {}) {
  const diffs = [];
  const walk = (x, y, path) => {
    if (typeof x === 'number' && typeof y === 'number') {
      if (Math.abs(x - y) > abs + rel * Math.max(Math.abs(x), Math.abs(y))) diffs.push({ path, a: x, b: y });
      return;
    }
    if (x === null || y === null || typeof x !== 'object' || typeof y !== 'object') {
      if (x !== y) diffs.push({ path, a: x, b: y });
      return;
    }
    const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
    for (const k of keys) {
      if (!(k in x) || !(k in y)) diffs.push({ path: `${path}/${k}`, a: k in x ? '(present)' : '(missing)', b: k in y ? '(present)' : '(missing)' });
      else walk(x[k], y[k], `${path}/${k}`);
    }
  };
  walk(a, b, '');
  return diffs;
}
