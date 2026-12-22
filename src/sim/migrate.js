// One-time care for scenarios saved before the scenic edition.
//
// v0.3.0 kept every moon (except Earth's) on its year-2000 orbit, so most were tens to hundreds of degrees from
// where they really are. The scenic edition puts them where JPL Horizons has them. A saved trip to or from a moon
// therefore ends at a different point in space, and its solved arrival time moves a little.
//
//   - A scenario document now carries `"ephemeris": 2`. A document without it was saved with the old moon
//     positions (the scenario format is still version 1: the field is optional and old builds ignore it).
//   - Before such a document from browser storage is used, it is copied once, unchanged, to
//     `ssm.scenario.v1.before-scenic`. That copy is never overwritten or deleted by the app.
//   - The legs that depend on a repaired moon are then re-solved, and the caller is told what changed so it can
//     show one plain message.
import { hasBody, getBody } from './ephemeris.js';
import {
  createContext, legSpec, legData, legState, isWaypoint, isHold, nameOfStop, solveThrustLegNow, solveBrachistochroneTime, MAX_DEPTH,
} from './custom.js';
import { computeTrajectoryNow } from './trajectory.js';

/** Moon-orbit generation written into scenario documents. */
export const EPHEMERIS_VERSION = 2;
export const BACKUP_KEY = 'ssm.scenario.v1.before-scenic';

/**
 * Copy the raw pre-scenic autosave to BACKUP_KEY, once. Returns true when a copy was made now.
 * @param {string} raw the stored JSON text
 */
export function backupBeforeScenic(raw) {
  try {
    if (localStorage.getItem(BACKUP_KEY) != null) return false;
    localStorage.setItem(BACKUP_KEY, raw);
    return true;
  } catch {
    return false;
  }
}

/** True when the id is one of the moons whose orbit was repaired (every catalog moon except Earth's Moon). */
const isRepairedMoon = (id) => { const b = getBody(id); return !!b && b.type === 'moon' && b.ephem.kind === 'satellite'; };

/** Does the position of `ref` depend on a repaired moon (directly, or through other custom objects)? */
function dependsOnMoon(ref, ctx, depth = 0) {
  if (!ref || depth > MAX_DEPTH) return false;
  if (hasBody(ref)) return isRepairedMoon(ref);
  return motionDependsOnMoon(ctx.byId.get(ref)?.motion, ctx, depth + 1);
}
function motionDependsOnMoon(m, ctx, depth = 0) {
  if (!m || depth > MAX_DEPTH) return false;
  if (m.kind === 'orbit' || m.kind === 'colocated') return dependsOnMoon(m.parent, ctx, depth);
  if (m.kind === 'lagrange') return dependsOnMoon(m.primary, ctx, depth) || dependsOnMoon(m.secondary, ctx, depth);
  if (m.kind === 'route') return (m.stops ?? []).some((s) => stopDependsOnMoon(s, ctx, depth));
  return false;
}
function stopDependsOnMoon(s, ctx, depth = 0) {
  if (!s) return false;
  if (s.ref && dependsOnMoon(s.ref, ctx, depth)) return true;
  if (s.aborted && stopDependsOnMoon(s.aborted, ctx, depth)) return true;
  if (isHold(s) && motionDependsOnMoon(s.motion, ctx, depth)) return true;
  return false;
}

const SECOND = 1 / 86400;

/**
 * Re-solve the route of one object from its first leg that depends on a repaired moon. Everything after that leg
 * is re-solved in order, because each leg starts where the previous one ended.
 * @returns {{object:Object, changes:{object:string, from:string, to:string, oldJd:number, newJd:number}[]}|null}
 *   null when nothing depends on a moon
 */
function resolveRoute(obj, ctx) {
  const m = obj.motion;
  if (m?.kind !== 'route' || !Array.isArray(m.stops) || m.stops.length < 2) return null;
  let first = -1;
  for (let i = 0; i < m.stops.length - 1 && first < 0; i++) {
    if (stopDependsOnMoon(m.stops[i], ctx) || stopDependsOnMoon(m.stops[i + 1], ctx)) first = i;
  }
  if (first < 0) return null;
  const stops = structuredClone(m.stops);
  const work = { ...obj, id: `${obj.id}`, motion: { ...m, stops } };
  const changes = [];
  for (let i = first; i < stops.length - 1; i++) {
    const A = stops[i], B = stops[i + 1];
    if (A.departJd == null) break;
    const spec = legSpec(work.motion, i);
    if (isWaypoint(B)) {
      // a course change or engine cut: the recorded state must lie on the leg that was being flown
      if ((B.aborted || spec.profile === 'drift') && B.arriveJd != null && B.arriveJd > A.departJd) {
        const leg = legData(work, i, ctx);
        if (leg.thrustParams) computeTrajectoryNow('thrust', leg.thrustParams);
        if (leg.nbodyParams) computeTrajectoryNow('ballistic', leg.nbodyParams);
        if (leg.driftParams) computeTrajectoryNow('drift', leg.driftParams);
        const st = legState(leg, B.arriveJd);
        if (st?.r?.every(Number.isFinite) && st?.v?.every(Number.isFinite)) {
          [B.x, B.y, B.z] = st.r; [B.vx, B.vy, B.vz] = st.v;
        }
      }
      continue;
    }
    if (B.arriveJd == null) continue;
    let newArrive = null;
    if (spec.profile === 'thrust') {
      const res = solveThrustLegNow(A, B, A.departJd, spec, ctx);
      if (res.ok && Number.isFinite(res.arriveJd)) newArrive = res.arriveJd;
    } else if (spec.profile === 'brachistochrone' && B.solved && spec.accelG > 0) {
      const T = solveBrachistochroneTime(A, B, A.departJd, spec.accelG, ctx);
      if (Number.isFinite(T) && T > 0) newArrive = A.departJd + T;
    }
    if (newArrive == null || Math.abs(newArrive - B.arriveJd) < SECOND) continue;
    const old = B.arriveJd;
    const passThrough = B.departJd != null && B.departJd === old;
    B.arriveJd = newArrive;
    if (passThrough || (B.departJd != null && B.departJd < newArrive)) B.departJd = newArrive;
    changes.push({ object: obj.name, from: nameOfStop(A, ctx), to: nameOfStop(B, ctx), oldJd: old, newJd: newArrive });
  }
  return { object: { ...obj, motion: { ...m, stops } }, changes };
}

/**
 * Bring a validated scenario saved with the old moon positions up to date.
 * @param {Object} sc validated scenario (see scenario.js validateScenario)
 * @returns {{scenario:Object, migrated:boolean, changes:Object[], touched:number}} `touched`: routes that depend on a moon
 */
export function migrateScenario(sc) {
  if (sc.ephemeris >= EPHEMERIS_VERSION) return { scenario: sc, migrated: false, changes: [], touched: 0 };
  let objects = sc.objects;
  const changes = new Map();
  let touched = new Set();
  // Two passes: a ship that follows another ship sees that ship's re-solved route in the second pass.
  for (let pass = 0; pass < 2; pass++) {
    for (let k = 0; k < objects.length; k++) {
      const ctx = createContext(objects);
      let res = null;
      try { res = resolveRoute(objects[k], ctx); } catch { res = null; }
      if (!res) continue;
      touched.add(objects[k].id);
      objects = objects.map((o, j) => (j === k ? res.object : o));
      for (const c of res.changes) {
        const key = `${objects[k].id}|${c.from}|${c.to}`;
        const prev = changes.get(key);
        changes.set(key, prev ? { ...c, oldJd: prev.oldJd } : c);
      }
    }
  }
  const list = [...changes.values()].filter((c) => Math.abs(c.newJd - c.oldJd) >= SECOND);
  return { scenario: { ...sc, objects, ephemeris: EPHEMERIS_VERSION }, migrated: true, changes: list, touched: touched.size };
}

/** The last migration report from loading the autosave, handed to the UI once. */
let pendingReport = null;
export function setMigrationReport(r) { pendingReport = r; }
export function takeMigrationReport() { const r = pendingReport; pendingReport = null; return r; }
