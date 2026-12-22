// One-time care for scenarios saved before the positions of the moons and of the small worlds were corrected.
//
// v0.3.0 kept every moon (except Earth's) on its year-2000 orbit, so most were tens to hundreds of degrees from
// where they really are; and it kept every asteroid, dwarf planet and comet on its 2026 ellipse, so in 2187 most were
// degrees away. Both now sit where JPL Horizons has them. A saved trip to or from one of them therefore ends at a
// different point in space, and its solved arrival time moves a little.
//
//   - A scenario document carries `"ephemeris"`, the generation of positions it was saved with:
//       (none)  v0.3.0: neither corrected;   2  the moons corrected;   3  the small worlds corrected too.
//     The scenario format is still version 1: the field is optional and old builds ignore it.
//   - Before such a document from browser storage is used, it is copied once, unchanged, to
//     `ssm.scenario.v1.before-scenic`. That copy is never overwritten or deleted by the app.
//   - The legs that depend on a corrected world are then re-solved, and the caller is told what changed so it can
//     show one plain message.
import { hasBody, getBody } from './ephemeris.js';
import {
  createContext, legSpec, legData, legState, isWaypoint, isHold, nameOfStop, solveThrustLegNow, solveBrachistochroneTime, MAX_DEPTH, referencedIds,
} from './custom.js';
import { computeTrajectoryNow } from './trajectory.js';

/** Generation of positions written into scenario documents (see above). */
export const EPHEMERIS_VERSION = 3;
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
  const file = `${name}-before-position-correction${first ? '-first' : ''}.json`;
  const url = URL.createObjectURL(new Blob([raw], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = file;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return file;
}

/** Has the long "... have moved" message been shown in this browser? (It is a one-time message per correction.) */
const NOTICE_KEYS = { moons: 'ssm.ui.moonNoticeShown', small: 'ssm.ui.smallBodyNoticeShown' };
/** The corrections a document of generation `from` has not had yet. */
const correctionsSince = (from) => (from < 2 ? ['moons', 'small'] : ['small']);
export function positionNoticeShown(from) {
  try { return correctionsSince(from).every((k) => localStorage.getItem(NOTICE_KEYS[k]) === '1'); } catch { return false; }
}
export function markPositionNoticeShown(from) {
  try { for (const k of correctionsSince(from)) localStorage.setItem(NOTICE_KEYS[k], '1'); } catch { /* ignore */ }
}

/** The dwarf planets whose size was corrected together with the moons (docs/BUILD-LOG.md, Stage 0). */
const RESIZED_DWARFS = new Set(['eris', 'makemake', 'haumea', 'gonggong', 'quaoar', 'sedna', 'orcus']);

/**
 * Has this natural body moved since position generation `from`? Every catalog moon except Earth's Moon was corrected in
 * generation 2, every asteroid, dwarf planet and comet in generation 3; Pluto's moons went with Pluto.
 */
function hasMoved(id, from) {
  const b = getBody(id);
  if (!b) return false;
  if (b.ephem.kind === 'small') return from < 3;
  if (b.type === 'moon' && b.ephem.kind === 'satellite') return from < 2 || hasMoved(b.parent, from);
  return false;
}

/** Does the position of `ref` depend on a corrected world (directly, or through other custom objects)? */
function dependsOnMoved(ref, ctx, from, depth = 0) {
  if (!ref || depth > MAX_DEPTH) return false;
  if (hasBody(ref)) return hasMoved(ref, from);
  return motionDependsOnMoved(ctx.byId.get(ref)?.motion, ctx, from, depth + 1);
}
function motionDependsOnMoved(m, ctx, from, depth = 0) {
  if (!m || depth > MAX_DEPTH) return false;
  if (m.kind === 'orbit' || m.kind === 'colocated') return dependsOnMoved(m.parent, ctx, from, depth);
  if (m.kind === 'lagrange') return dependsOnMoved(m.primary, ctx, from, depth) || dependsOnMoved(m.secondary, ctx, from, depth);
  if (m.kind === 'route') return (m.stops ?? []).some((s) => stopDependsOnMoved(s, ctx, from, depth));
  return false;
}
function stopDependsOnMoved(s, ctx, from, depth = 0) {
  if (!s) return false;
  if (s.ref && dependsOnMoved(s.ref, ctx, from, depth)) return true;
  if (s.aborted && stopDependsOnMoved(s.aborted, ctx, from, depth)) return true;
  if (isHold(s) && motionDependsOnMoved(s.motion, ctx, from, depth)) return true;
  return false;
}

const SECOND = 1 / 86400;

/**
 * Re-solve the route of one object from its first leg that depends on a corrected world. Everything after that leg
 * is re-solved in order, because each leg starts where the previous one ended.
 * @param {number} from generation of positions the document was saved with
 * @returns {{object:Object, changes:{object:string, from:string, to:string, oldJd:number, newJd:number}[], kept:{object:string, from:string, to:string, jd:number}[]}|null}
 *   null when nothing depends on a corrected world. `changes`: legs whose arrival moved. `kept`: legs that begin or
 *   end at a corrected world and keep their dates (a coasting transfer, an arrival typed by hand): the dates stand, but
 *   the leg now meets that world somewhere else, so its path, speeds and burns are different.
 */
function resolveRoute(obj, ctx, from) {
  const m = obj.motion;
  if (m?.kind !== 'route' || !Array.isArray(m.stops) || m.stops.length < 2) return null;
  let first = -1;
  for (let i = 0; i < m.stops.length - 1 && first < 0; i++) {
    if (stopDependsOnMoved(m.stops[i], ctx, from) || stopDependsOnMoved(m.stops[i + 1], ctx, from)) first = i;
  }
  if (first < 0) return null;
  const stops = structuredClone(m.stops);
  const work = { ...obj, id: `${obj.id}`, motion: { ...m, stops } };
  const changes = [], kept = [], moved = [];
  for (let i = first; i < stops.length - 1; i++) {
    const A = stops[i], B = stops[i + 1];
    if (A.departJd == null) break;
    const affected = stopDependsOnMoved(A, ctx, from) || stopDependsOnMoved(B, ctx, from);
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
          // a recorded course change or engine cut lies on the leg that was being flown: with the world at its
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
      if (affected) kept.push({ object: obj.name, from: nameOfStop(A, ctx), to: nameOfStop(B, ctx), jd: B.arriveJd });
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
 * Bring a validated scenario saved with older positions up to date.
 * @param {Object} sc validated scenario (see scenario.js validateScenario)
 * @returns {{scenario:Object, migrated:boolean, from:number, changes:Object[], kept:Object[], touched:number}} `from`: the
 *   generation it was saved with; `changes`: legs whose arrival moved; `kept`: legs at a corrected world that keep their
 *   dates (see resolveRoute); `touched`: routes that depend on a corrected world
 */
export function migrateScenario(sc) {
  const from = sc.ephemeris >= 1 ? sc.ephemeris : 1;
  if (from >= EPHEMERIS_VERSION) return { scenario: sc, migrated: false, from, changes: [], kept: [], moved: [], resized: [], events: [], touched: 0 };
  let objects = sc.objects;
  const changes = new Map(), kept = new Map(), moved = new Map();
  let touched = new Set();
  // Two passes: a ship that follows another ship sees that ship's re-solved route in the second pass.
  for (let pass = 0; pass < 2; pass++) {
    for (let k = 0; k < objects.length; k++) {
      const ctx = createContext(objects);
      let res = null;
      try { res = resolveRoute(objects[k], ctx, from); } catch { res = null; }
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
  // Generation 2 also gave seven dwarf planets their measured sizes. Nothing saved is rewritten for that, but what is
  // shown changes: a station keeps its orbit and is now a different height above a smaller world, and a coasting
  // trip there ends with a different burn. Name the user's objects that are at one of them.
  const resized = [];
  for (const o of from < 2 ? sc.objects : []) {
    const at = referencedIds(o).filter((id) => RESIZED_DWARFS.has(id));
    if (at.length) resized.push({ object: o.name, worlds: [...new Set(at)].map((id) => getBody(id)?.name ?? id) });
  }
  // Story events are never moved. One that sits exactly on an old arrival time most likely marks that arrival.
  const events = [];
  for (const ev of sc.events ?? []) {
    const c = list.find((x) => Math.abs(ev.jd - x.oldJd) <= 1 / 1440);
    if (c) events.push({ title: ev.title, jd: ev.jd, object: c.object, to: c.to, newJd: c.newJd });
  }
  return { scenario: { ...sc, objects, ephemeris: EPHEMERIS_VERSION }, migrated: true, from, changes: list, kept: keptList, moved: [...moved.values()], resized, events, touched: touched.size };
}

/** The last migration report from loading the autosave, handed to the UI once. */
let pendingReport = null;
export function setMigrationReport(r) { pendingReport = r; }
export function takeMigrationReport() { const r = pendingReport; pendingReport = null; return r; }
