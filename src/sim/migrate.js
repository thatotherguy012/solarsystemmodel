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
  createContext, legSpec, legData, legState, isWaypoint, isHold, nameOfStop, solveThrustLegNow, solveBrachistochroneTime, MAX_DEPTH, referencedIds,
} from './custom.js';
import { computeTrajectoryNow } from './trajectory.js';

/** Moon-orbit generation written into scenario documents. */
export const EPHEMERIS_VERSION = 2;
export const BACKUP_KEY = 'ssm.scenario.v1.before-scenic';

/**
 * A second copy, beside the first: the scenario as it was just before the MOST RECENT correction. It differs from
 * the first copy when an older copy of the tool has saved the scenario again in between (the old tool and this one
 * share the browser's storage, and the old one writes no marker). This one is replaced each time; the first never.
 */
export const BACKUP_LATEST_KEY = 'ssm.scenario.v1.before-scenic.latest';

/** The text about to be replaced, kept in memory when the browser's storage had no room for it (see holdBackup). */
let heldRaw = null;

/**
 * Keep the raw pre-correction autosave before it is replaced.
 *   - no copy yet: it becomes the first copy (BACKUP_KEY), which is never overwritten or deleted;
 *   - the first copy is this very text: nothing to do;
 *   - the first copy is an older text: this one is kept beside it (BACKUP_LATEST_KEY).
 * Each write is read back. When the storage has no room, the text is held in memory instead and `stored` is false:
 * the caller must then not replace the saved scenario until the user has been offered the text as a file.
 * @param {string} raw the stored JSON text
 * @returns {{made:boolean, stored:boolean}} made: a first copy was made now; stored: the text is safely in storage
 */
export function backupBeforeScenic(raw) {
  const put = (key) => { try { localStorage.setItem(key, raw); return localStorage.getItem(key) === raw; } catch { return false; } };
  let first = null;
  try { first = localStorage.getItem(BACKUP_KEY); } catch { /* treated as none */ }
  heldRaw = null;
  if (first === raw) return { made: false, stored: true };
  const stored = first == null ? put(BACKUP_KEY) : put(BACKUP_LATEST_KEY);
  if (!stored) heldRaw = raw;
  return { made: stored && first == null, stored };
}

/**
 * The scenario as it was before the last correction (JSON text): held in memory if it could not be stored, else the
 * latest copy, else the first. Null when there is none.
 */
export function readBackup() {
  if (heldRaw != null) return heldRaw;
  try { return localStorage.getItem(BACKUP_LATEST_KEY) ?? localStorage.getItem(BACKUP_KEY); } catch { return null; }
}
/** The very first copy, when a later one exists beside it and differs (else null). */
export function readFirstBackup() {
  try {
    const first = localStorage.getItem(BACKUP_KEY), latest = localStorage.getItem(BACKUP_LATEST_KEY);
    return first != null && latest != null && first !== latest ? first : null;
  } catch { return null; }
}

/**
 * Hand the kept copy to the user as a file. It is the old scenario exactly as it was saved, so it can be imported
 * again (Scenario, Import) or kept. Returns the file name, or null when there is no copy.
 */
export function downloadBackup(first = false) {
  const raw = first ? readFirstBackup() : readBackup();
  if (raw == null || typeof document === 'undefined') return null;
  let name = 'scenario';
  try { name = String(JSON.parse(raw).name || 'scenario').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'scenario'; } catch { /* keep the default */ }
  const file = `${name}-before-moon-correction${first ? '-first' : ''}.json`;
  const url = URL.createObjectURL(new Blob([raw], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = file;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return file;
}

/** Has the long "the moons have moved" message been shown in this browser? (It is a one-time message.) */
const NOTICE_KEY = 'ssm.ui.moonNoticeShown';
export function moonNoticeShown() { try { return localStorage.getItem(NOTICE_KEY) === '1'; } catch { return false; } }
export function markMoonNoticeShown() { try { localStorage.setItem(NOTICE_KEY, '1'); } catch { /* ignore */ } }

/** The dwarf planets whose size was corrected in the same release (docs/BUILD-LOG.md, Stage 0). */
const RESIZED_DWARFS = new Set(['eris', 'makemake', 'haumea', 'gonggong', 'quaoar', 'sedna', 'orcus']);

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
 * @returns {{object:Object, changes:{object:string, from:string, to:string, oldJd:number, newJd:number}[], kept:{object:string, from:string, to:string, jd:number}[]}|null}
 *   null when nothing depends on a moon. `changes`: legs whose arrival moved. `kept`: legs that begin or end at a
 *   repaired moon and keep their dates (a coasting transfer, an arrival typed by hand): the dates stand, but the leg
 *   now meets the moon somewhere else, so its path, speeds and burns are different.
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
  const changes = [], kept = [], moved = [];
  for (let i = first; i < stops.length - 1; i++) {
    const A = stops[i], B = stops[i + 1];
    if (A.departJd == null) break;
    const onMoon = stopDependsOnMoon(A, ctx) || stopDependsOnMoon(B, ctx);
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
          // a recorded course change or engine cut lies on the leg that was being flown: with the moon at its
          // corrected place that point is somewhere else, and the user is told (it used to move without a word)
          const km = Math.hypot(st.r[0] - B.x, st.r[1] - B.y, st.r[2] - B.z) * 149597870.7;
          if (km > 100) moved.push({ object: obj.name, jd: B.arriveJd, km, toward: B.aborted ? nameOfStop(B.aborted, ctx) : null });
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
    if (newArrive == null || Math.abs(newArrive - B.arriveJd) < SECOND) {
      if (onMoon) kept.push({ object: obj.name, from: nameOfStop(A, ctx), to: nameOfStop(B, ctx), jd: B.arriveJd });
      continue;
    }
    const old = B.arriveJd;
    const passThrough = B.departJd != null && B.departJd === old;
    B.arriveJd = newArrive;
    if (passThrough || (B.departJd != null && B.departJd < newArrive)) B.departJd = newArrive;
    changes.push({ object: obj.name, from: nameOfStop(A, ctx), to: nameOfStop(B, ctx), oldJd: old, newJd: newArrive });
  }
  return { object: { ...obj, motion: { ...m, stops } }, changes, kept, moved };
}

/**
 * Bring a validated scenario saved with the old moon positions up to date.
 * @param {Object} sc validated scenario (see scenario.js validateScenario)
 * @returns {{scenario:Object, migrated:boolean, changes:Object[], kept:Object[], touched:number}} `changes`: legs whose
 *   arrival moved; `kept`: legs at a moon that keep their dates (see resolveRoute); `touched`: routes that depend on a moon
 */
export function migrateScenario(sc) {
  if (sc.ephemeris >= EPHEMERIS_VERSION) return { scenario: sc, migrated: false, changes: [], kept: [], moved: [], resized: [], events: [], touched: 0 };
  let objects = sc.objects;
  const changes = new Map(), kept = new Map(), moved = new Map();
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
      for (const c of res.kept) kept.set(`${objects[k].id}|${c.from}|${c.to}`, c);
      for (const c of res.moved) { const key = `${objects[k].id}|${c.jd}`, prev = moved.get(key); moved.set(key, prev ? { ...c, km: prev.km + c.km } : c); }
    }
  }
  const list = [...changes.values()].filter((c) => Math.abs(c.newJd - c.oldJd) >= SECOND);
  // a leg whose arrival moved in one pass is a change, not a kept date
  const retimed = new Set([...changes.entries()].filter(([, c]) => Math.abs(c.newJd - c.oldJd) >= SECOND).map(([key]) => key));
  const keptList = [...kept.entries()].filter(([key]) => !retimed.has(key)).map(([, c]) => c);
  // The same release gave seven dwarf planets their measured sizes. Nothing saved is rewritten for that, but what is
  // shown changes: a station keeps its orbit and is now a different height above a smaller world, and a coasting
  // trip there ends with a different burn. Name the user's objects that are at one of them.
  const resized = [];
  for (const o of sc.objects) {
    const at = referencedIds(o).filter((id) => RESIZED_DWARFS.has(id));
    if (at.length) resized.push({ object: o.name, worlds: [...new Set(at)].map((id) => getBody(id)?.name ?? id) });
  }
  // Story events are never moved. One that sits exactly on an old arrival time most likely marks that arrival.
  const events = [];
  for (const ev of sc.events ?? []) {
    const c = list.find((x) => Math.abs(ev.jd - x.oldJd) <= 1 / 1440);
    if (c) events.push({ title: ev.title, jd: ev.jd, object: c.object, to: c.to, newJd: c.newJd });
  }
  return { scenario: { ...sc, objects, ephemeris: EPHEMERIS_VERSION }, migrated: true, changes: list, kept: keptList, moved: [...moved.values()], resized, events, touched: touched.size };
}

/** The last migration report from loading the autosave, handed to the UI once. */
let pendingReport = null;
export function setMigrationReport(r) { pendingReport = r; }
export function takeMigrationReport() { const r = pendingReport; pendingReport = null; return r; }
