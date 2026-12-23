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
//     show one plain message. What it is told is read off by comparing the document before with the document after
//     (`differences`), so nothing of the user's can change without being named.
import { hasBody, getBody } from './ephemeris.js';
import {
  createContext, legSpec, legData, legState, isWaypoint, isHold, nameOfStop, solveThrustLegNow, solveBrachistochroneTime, MAX_DEPTH, referencedIds,
} from './custom.js';
import { computeTrajectoryNow } from './trajectory.js';
import { AU_KM } from '../astro/constants.js';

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

/** A scenario's name as the beginning of a file name. */
export const fileStem = (name) => String(name || 'scenario').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'scenario';

/** Hand a text to the user as a file, exactly as it is. Returns the file name, or null outside a browser. */
export function downloadText(file, text, type = 'application/json') {
  if (typeof document === 'undefined') return null;
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = file;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return file;
}

/** The file name under which the text of a scenario from before the correction is handed over. */
export function oldCopyName(raw, first = false) {
  let name = 'scenario';
  try { name = JSON.parse(raw).name; } catch { /* keep the default */ }
  return `${fileStem(name)}-before-position-correction${first ? '-first' : ''}.json`;
}

/**
 * Hand the kept copy to the user as a file: the old scenario exactly as it was saved. It is a record: opened in this
 * version, its trips are worked out again. Returns the file name, or null when there is no copy.
 */
export function downloadBackup(first = false) {
  const raw = first ? readFirstBackup() : readBackup();
  return raw == null ? null : downloadText(oldCopyName(raw, first), raw);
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
/** A recorded point in space that moved by less than this (km) has not moved. */
const POINT_KM = 1;

/**
 * Re-solve the route of one object from its first leg that depends on a corrected world. Everything after that leg
 * is re-solved in order, because each leg starts where the previous one ended.
 *
 * Departures stay where they are, with one exception: when the new arrival is no longer before the departure that
 * follows it, the ship leaves later, after a stop as long as it was (29 minutes stay 29 minutes). A course change or an
 * engine cut that would then lie before the departure keeps its distance in time from it in the same way.
 * @param {number} from generation of positions the document was saved with
 * @returns {{object:Object, kept:number[]}|null} null when nothing depends on a corrected world. `kept`: the legs (by
 *   number) that begin or end at a corrected world and keep their dates (a coasting transfer, an arrival typed by hand):
 *   the dates stand, but the leg now meets that world somewhere else, so its path, speeds and burns are different.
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
  const kept = [];
  for (let i = first; i < stops.length - 1; i++) {
    const A = stops[i], B = stops[i + 1];
    if (A.departJd == null) break;
    const affected = stopDependsOnMoved(A, ctx, from) || stopDependsOnMoved(B, ctx, from);
    const spec = legSpec(work.motion, i);
    if (isWaypoint(B)) {
      const later = A.departJd - (m.stops[i].departJd ?? A.departJd);
      if (later > 0 && B.arriveJd != null && B.arriveJd > m.stops[i].departJd && B.arriveJd <= A.departJd) {
        B.arriveJd += later;
        if (B.departJd != null) B.departJd += later;
      }
      // a course change or engine cut: the recorded state must lie on the leg that was being flown
      if ((B.aborted || spec.profile === 'drift') && B.arriveJd != null && B.arriveJd > A.departJd) {
        const leg = legData(work, i, ctx);
        if (leg.thrustParams) computeTrajectoryNow('thrust', leg.thrustParams);
        if (leg.nbodyParams) computeTrajectoryNow('ballistic', leg.nbodyParams);
        if (leg.driftParams) computeTrajectoryNow('drift', leg.driftParams);
        const st = legState(leg, B.arriveJd);
        // (a point that has not moved is left as it was recorded, to the last digit)
        if (st?.r?.every(Number.isFinite) && st?.v?.every(Number.isFinite) && Math.hypot(st.r[0] - B.x, st.r[1] - B.y, st.r[2] - B.z) * AU_KM >= POINT_KM) {
          // with the world at its corrected place that point is somewhere else (the user is told: see differences)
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
      // (an arrival the tool works out itself, and that comes out the same, is a trip on which nothing changed: it was
      // corrected before, and an older copy of the tool only saved it again)
      if (affected && newArrive == null) kept.push(i);
      continue;
    }
    if (B.departJd != null) {
      // (a ship that passes through without stopping has a stop of no length, and keeps that too)
      const stop = B.departJd - B.arriveJd;
      if (stop <= 0 || B.departJd <= newArrive) B.departJd = newArrive + Math.max(0, stop);
    }
    B.arriveJd = newArrive;
  }
  return { object: { ...obj, motion: { ...m, stops } }, kept };
}

/**
 * What is different in one of the user's routes after the correction, found by comparing the two.
 * @returns {{changes:Object[], moved:Object[]}} see migrateScenario
 */
function differences(before, after, ctx) {
  const changes = [], moved = [];
  if (before === after || before.motion?.kind !== 'route') return { changes, moved };
  const was = before.motion.stops, now = after.motion.stops;
  for (let i = 1; i < was.length; i++) {
    const a = was[i], b = now[i];
    if (isWaypoint(a)) {
      const km = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) * AU_KM;
      const c = { object: before.name, jd: b.arriveJd, km, toward: a.aborted ? nameOfStop(a.aborted, ctx) : null };
      if (a.arriveJd != null && Math.abs(b.arriveJd - a.arriveJd) >= SECOND) c.oldJd = a.arriveJd;
      if (km >= POINT_KM || c.oldJd != null) moved.push(c);
      continue;
    }
    if (a.arriveJd == null || Math.abs(b.arriveJd - a.arriveJd) < SECOND) continue;
    const c = { object: before.name, leg: i - 1, from: nameOfStop(now[i - 1], ctx), to: nameOfStop(b, ctx), oldJd: a.arriveJd, newJd: b.arriveJd };
    if (a.departJd != null) {
      c.stop = { oldDays: a.departJd - a.arriveJd, newDays: b.departJd - b.arriveJd, departJd: b.departJd };
      if (Math.abs(b.departJd - a.departJd) >= SECOND) c.departs = { oldJd: a.departJd, newJd: b.departJd };
    }
    changes.push(c);
  }
  return { changes, moved };
}

const MINUTE = 1 / 1440;
/** The story events within a day of an arrival or a departure that moved by a minute or more, or between its two dates. */
function eventsNear(events, changes, moved) {
  const out = [];
  for (const ev of events ?? []) {
    const near = (oldJd, newJd) => Math.abs(newJd - oldJd) >= MINUTE && ev.jd >= Math.min(oldJd, newJd) - 1 && ev.jd <= Math.max(oldJd, newJd) + 1;
    for (const c of changes) {
      const about = { id: ev.id, title: ev.title, jd: ev.jd, object: c.object, to: c.to };
      if (near(c.oldJd, c.newJd)) out.push({ ...about, what: 'arrival', oldJd: c.oldJd, newJd: c.newJd });
      // (where a ship passes through without stopping, its departure is its arrival)
      if (c.departs && c.stop.oldDays > 0 && near(c.departs.oldJd, c.departs.newJd)) out.push({ ...about, what: 'departure', oldJd: c.departs.oldJd, newJd: c.departs.newJd });
    }
    for (const c of moved) if (c.oldJd != null && near(c.oldJd, c.jd)) out.push({ id: ev.id, title: ev.title, jd: ev.jd, object: c.object, to: c.toward, what: 'course change', oldJd: c.oldJd, newJd: c.jd });
  }
  return out;
}

/**
 * Bring a validated scenario saved with older positions up to date.
 * @param {Object} sc validated scenario (see scenario.js validateScenario)
 * @returns {{scenario:Object, migrated:boolean, from:number, changes:Object[], kept:Object[], moved:Object[], resized:Object[],
 *   events:Object[], touched:number}}
 *   `from`: the generation it was saved with;
 *   `changes`: every leg whose arrival moved by a second or more: { object, leg, from, to, oldJd, newJd }, with
 *     `stop` { oldDays, newDays, departJd } when the ship goes on from there, and `departs` { oldJd, newJd } when that
 *     departure had to move as well;
 *   `kept`: legs at a corrected world that keep their dates (see resolveRoute): { object, leg, from, to, jd }; with
 *     `leavesJd` when that date can no longer be kept, because the ship now leaves after it;
 *   `moved`: recorded course changes and engine cuts that now lie elsewhere: { object, jd, km, toward }, with `oldJd`
 *     when the date had to move too;
 *   `resized`: the user's objects at a dwarf planet whose size was corrected: { object, worlds };
 *   `events`: story events near a date that moved: { id, title, jd, object, to, oldJd, newJd,
 *     what: 'arrival'|'departure'|'course change' }, one for each such date;
 *   `touched`: how many routes depend on a corrected world
 */
export function migrateScenario(sc) {
  const from = sc.ephemeris >= 1 ? sc.ephemeris : 1;
  if (from >= EPHEMERIS_VERSION) return { scenario: sc, migrated: false, from, changes: [], kept: [], moved: [], resized: [], events: [], touched: 0 };
  let objects = sc.objects;
  const kept = new Map(), touched = new Set();
  // Two passes: a ship that follows another ship sees that ship's re-solved route in the second pass.
  for (let pass = 0; pass < 2; pass++) {
    for (let k = 0; k < objects.length; k++) {
      const ctx = createContext(objects);
      let res = null;
      try { res = resolveRoute(objects[k], ctx, from); } catch { res = null; }
      if (!res) continue;
      touched.add(objects[k].id);
      objects = objects.map((o, j) => (j === k ? res.object : o));
      kept.set(k, res.kept);
    }
  }
  const ctx = createContext(objects), changes = [], moved = [], keptList = [];
  objects.forEach((o, k) => {
    const d = differences(sc.objects[k], o, ctx);
    changes.push(...d.changes); moved.push(...d.moved);
    // a leg whose arrival moved in one pass is a change, not a kept date
    if (!kept.has(k)) return;
    const s = o.motion.stops, old = sc.objects[k].motion.stops;
    for (let leg = 0; leg < s.length - 1; leg++) {
      const backwards = (stops) => stops[leg].departJd != null && stops[leg + 1].arriveJd != null && stops[leg + 1].arriveJd <= stops[leg].departJd;
      const impossible = backwards(s) && !backwards(old);
      if (d.changes.some((c) => c.leg === leg) || !(impossible || kept.get(k).includes(leg))) continue;
      keptList.push({ object: o.name, leg, from: nameOfStop(s[leg], ctx), to: nameOfStop(s[leg + 1], ctx), jd: s[leg + 1].arriveJd, ...(impossible ? { leavesJd: s[leg].departJd } : {}) });
    }
  });
  // Generation 2 also gave seven dwarf planets their measured sizes. Nothing saved is rewritten for that, but what is
  // shown changes: a station keeps its orbit and is now a different height above a smaller world, and a coasting
  // trip there ends with a different burn. Name the user's objects that are at one of them.
  const resized = [];
  for (const o of from < 2 ? sc.objects : []) {
    const at = referencedIds(o).filter((id) => RESIZED_DWARFS.has(id));
    if (at.length) resized.push({ object: o.name, worlds: [...new Set(at)].map((id) => getBody(id)?.name ?? id) });
  }
  // Story events are never moved: those near a date that did move are named, for the user to look at.
  return { scenario: { ...sc, objects, ephemeris: EPHEMERIS_VERSION }, migrated: true, from, changes, kept: keptList, moved, resized, events: eventsNear(sc.events, changes, moved), touched: touched.size };
}

/** The last migration report from loading the autosave, handed to the UI once. */
let pendingReport = null;
export function setMigrationReport(r) { pendingReport = r; }
export function takeMigrationReport() { const r = pendingReport; pendingReport = null; return r; }
