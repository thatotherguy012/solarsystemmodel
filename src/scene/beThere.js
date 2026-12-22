// "View from here" (brief stage 2): the camera stands AT a place and looks around.
//
// How it is drawn (brief 2.3): the main camera is never pushed down to the ground of a world. Instead the observer
// becomes the origin of the scene: the renderer's focus offset F is the observer's own position, worked out in double
// precision (src/sim/observer.js), every body is placed at (its position - F), and the camera sits at exactly
// (0, 0, 0) and only turns. So a direction in the scene IS the direction from the observer, to the last digit.
// Distances are kept true rather than compressed: the scene already uses a logarithmic depth buffer that orders
// things correctly from kilometres to the edge of the Solar System, so true apparent sizes and front-to-back order
// are both preserved without rescaling (a decision logged in docs/BUILD-LOG.md). The ground of the world stood on is
// not the far-away sphere at all: src/scene/scenic/ground.js draws it in metres round the eye.
//
// This module owns the look direction (azimuth and altitude in the observer's own axes), the field of view, and
// what is put back on leaving. renderer.js calls frame() once per drawn frame.
import * as THREE from 'three';
import { observerState } from '../sim/observer.js';
import { positionOf } from '../sim/custom.js';
import { allBodies, getPosition } from '../sim/ephemeris.js';

export const FOV_MIN = 2, FOV_MAX = 100, FOV_START = 60;
const D = Math.PI / 180;
const AU_KM = 149597870.7;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const wrap360 = (a) => ((a % 360) + 360) % 360;

const specKey = (spec) => (spec.kind === 'object' ? `o:${spec.id}` : `s:${spec.body}:${spec.lat}:${spec.lon}:${spec.altM ?? 0}`);

/**
 * Azimuth and altitude (degrees) of a direction in an observer's axes: azimuth from `north` towards `east`.
 * @param {{east:number[], north:number[], up:number[]}} axes
 * @param {number[]} dir any length
 */
export function azAltOf(axes, dir) {
  const n = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const dot = (a) => (a[0] * dir[0] + a[1] * dir[1] + a[2] * dir[2]) / n;
  const e = dot(axes.east), nn = dot(axes.north), u = dot(axes.up);
  return { azDeg: wrap360(Math.atan2(e, nn) / D), altDeg: Math.asin(clamp(u, -1, 1)) / D };
}

/** Unit direction (scene axes) of an azimuth and altitude in an observer's axes. */
export function dirOf(axes, azDeg, altDeg) {
  const ca = Math.cos(altDeg * D), sa = Math.sin(altDeg * D), cz = Math.cos(azDeg * D), sz = Math.sin(azDeg * D);
  return [0, 1, 2].map((k) => ca * (cz * axes.north[k] + sz * axes.east[k]) + sa * axes.up[k]);
}

/**
 * @param {{camera:THREE.PerspectiveCamera, controls:Object, container:HTMLElement, invalidate:()=>void}} deps
 */
export function createBeThere({ camera, controls, container, invalidate }) {
  /** @type {null | {key:string, saved:Object, az:number, alt:number, fov:number, obs:Object|null}} */
  let active = null;
  const basis = new THREE.Matrix4(), vr = new THREE.Vector3(), vu = new THREE.Vector3(), vf = new THREE.Vector3();

  /**
   * Where to look first: at the largest thing in the sky that is not the Sun, with some ground in view when there
   * is ground; failing that, along the horizon a little to the side of the Sun.
   */
  function aim(obs, jd) {
    const o = obs.pos;
    const below = obs.host ? -obs.dipDeg : -90;
    let best = null, sun = null;
    for (const b of allBodies()) {
      if (b.id === obs.host) continue;
      const p = getPosition(b.id, jd);
      const d = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
      const dist = Math.hypot(d[0], d[1], d[2]);
      if (!(dist > 0)) continue;
      const aa = azAltOf(obs.axes, d);
      if (b.type === 'star') { sun = aa; continue; }
      const size = 2 * Math.asin(Math.min(1, b.radiusKm / AU_KM / dist)) / D;
      if (aa.altDeg > below + 0.5 * size && size >= 0.05 && (!best || size > best.size)) best = { ...aa, size };
    }
    let az = 0, alt = obs.host ? 9 : 0;
    if (best) {
      az = best.azDeg;
      // Standing on a world, the first picture always has the ground and the horizon in it, turned towards the
      // largest thing in the sky: aimed straight at something high up, it could be a rectangle of plain sky with
      // nothing to tell which way is up. What is higher than the frame is a drag away, and the panel lists it.
      alt = obs.kind === 'surface' ? clamp(best.altDeg - 0.15 * FOV_START, 6, 0.5 * FOV_START - 9) : best.altDeg;
    } else if (obs.kind === 'orbit') {
      // nothing large in the sky: look along the limb of the world below, a little away from the Sun
      az = wrap360((sun?.azDeg ?? 0) + 50);
      alt = -obs.dipDeg + 12;
    } else if (sun) {
      az = wrap360(sun.azDeg + 35);
    }
    active.az = az;
    active.alt = clamp(alt, -89, 89);
  }

  function enter(key) {
    active = {
      key, az: 0, alt: 9, fov: FOV_START, obs: null,
      saved: {
        pos: camera.position.clone(), quat: camera.quaternion.clone(), up: camera.up.clone(), target: controls.target.clone(),
        fov: camera.fov, enabled: controls.enabled,
      },
    };
    controls.enabled = false;
  }

  /** Put the camera back exactly where it was. */
  function leave() {
    if (!active) return;
    const s = active.saved;
    camera.position.copy(s.pos);
    camera.up.copy(s.up);
    camera.quaternion.copy(s.quat);
    camera.fov = s.fov;
    camera.updateProjectionMatrix();
    controls.target.copy(s.target);
    controls.enabled = s.enabled;
    active = null;
    invalidate(3);
  }

  /**
   * Once per frame. Returns null when the mode is off, { failed: obs } when the place cannot be worked out and there
   * is no earlier good one to stand on, else { obs } after placing and turning the camera.
   * @param {Object} s the store's state
   */
  function frame(s) {
    const b = s.beThere;
    if (!b) { if (active) leave(); return null; }
    const obs = observerState(b.spec, s.jd, s.ctx);
    const key = specKey(b.spec);
    const fresh = !active || active.key !== key;
    if (!active) enter(key);
    active.key = key;
    if (obs.ok) {
      active.obs = obs;
      if (fresh) aim(obs, s.jd);
    }
    if (!active.obs) return { failed: obs };
    const a = active.obs.axes;
    const f = dirOf(a, active.az, active.alt);
    const sz = Math.sin(active.az * D), cz = Math.cos(active.az * D);
    // to the right of the heading, level; then "up" on the screen is right x forward
    vr.set(-sz * a.north[0] + cz * a.east[0], -sz * a.north[1] + cz * a.east[1], -sz * a.north[2] + cz * a.east[2]);
    vf.set(f[0], f[1], f[2]);
    vu.crossVectors(vr, vf);
    basis.makeBasis(vr, vu, vf.clone().negate());
    camera.position.set(0, 0, 0);
    camera.quaternion.setFromRotationMatrix(basis);
    if (camera.fov !== active.fov) { camera.fov = active.fov; camera.updateProjectionMatrix(); }
    return { obs: active.obs };
  }

  // ---- looking around: drag turns the view (the sky follows the pointer), the wheel changes the field of view
  let drag = null;
  container.addEventListener('pointerdown', (ev) => {
    if (!active || ev.button !== 0) return;
    drag = { x: ev.clientX, y: ev.clientY };
  });
  window.addEventListener('pointermove', (ev) => {
    if (!active || !drag || !(ev.buttons & 1)) { drag = null; return; }
    const h = container.getBoundingClientRect().height || 1;
    const degPerPx = active.fov / h;
    const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
    drag = { x: ev.clientX, y: ev.clientY };
    // The sky under the pointer follows the pointer: a sideways drag turns the view by more near the zenith, where
    // the circles of equal height are small. Measured at the height the pointer is over, and held to twice the
    // level rate, or a short drag near straight-up spun the view half way round.
    const rc = container.getBoundingClientRect();
    const altAtPointer = clamp(active.alt - (ev.clientY - (rc.top + 0.5 * h)) * degPerPx, -89, 89);
    active.az = wrap360(active.az - (dx * degPerPx) / Math.max(0.5, Math.cos(altAtPointer * D)));
    active.alt = clamp(active.alt + dy * degPerPx, -89.5, 89.5);
    invalidate(2);
  });
  window.addEventListener('pointerup', () => { drag = null; });
  container.addEventListener('wheel', (ev) => {
    if (!active) return;
    ev.preventDefault();
    active.fov = clamp(active.fov * Math.exp(ev.deltaY * 0.0015), FOV_MIN, FOV_MAX);
    invalidate(2);
  }, { passive: false });

  return {
    frame,
    get active() { return !!active; },
    /** The field of view in force (degrees), or null when the mode is off. */
    get fov() { return active ? active.fov : null; },
    /** { obs, azDeg, altDeg, fovDeg } of the current view, or null. */
    info() { return active?.obs ? { obs: active.obs, azDeg: active.az, altDeg: active.alt, fovDeg: active.fov } : null; },
    /** Turn the view to an azimuth and altitude in the observer's axes (degrees). */
    lookAt(azDeg, altDeg) {
      if (!active) return;
      if (Number.isFinite(azDeg)) active.az = wrap360(azDeg);
      if (Number.isFinite(altDeg)) active.alt = clamp(altDeg, -89.5, 89.5);
      invalidate(2);
    },
    /** Turn the view to a body or one of the user's objects. */
    lookAtBody(id, jd, ctx) {
      if (!active?.obs) return false;
      const p = positionOf(id, jd, ctx);
      if (!p) return false;
      const o = active.obs.pos;
      const d = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
      if (!(Math.hypot(d[0], d[1], d[2]) > 0)) return false;
      const aa = azAltOf(active.obs.axes, d);
      active.az = aa.azDeg;
      active.alt = clamp(aa.altDeg, -89.5, 89.5);
      invalidate(2);
      return true;
    },
    /** Set the field of view (degrees, 2 to 100). */
    setFov(deg) { if (active && Number.isFinite(deg)) { active.fov = clamp(deg, FOV_MIN, FOV_MAX); invalidate(2); } },
  };
}
