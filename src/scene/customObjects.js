// Custom objects: fixed-screen-size markers, labels with type glyphs, orbit ellipses and route paths. §6.
//
// Ships in a fleet are not drawn: the fleet is one mark, one name with their number, one course. Fleets attached to
// one another are one mark with each one's name, in its own colour. More than a few marks at one world fold into one
// line for each faction, "Navy ×32" (a click opens the list: src/ui/pilePop.js); what is selected or followed steps out.
// Everything is drawn in its faction's colour on the date (src/sim/fleets.js, groupsOf).
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { existsAt, positionOf, customPath, orbitMotionElements, referencedIds, routeAnchor, isFlybyStop, legSpec, pathSignature, TYPE_GLYPHS, isSetAside, parentPosition, hostWorldId } from '../sim/custom.js';
import { sampleOrbit, getBody } from '../sim/ephemeris.js';
import { isFleet } from '../sim/fleets.js';
import { planetOf } from '../sim/filter.js';
import { surfacePoint } from '../sim/observer.js';
import { makeDynamicLine, setLinePoints, ringTexture } from './util.js';
import { esc } from '../ui/format.js';

const MARKER_PX = 5;
const PATH_SAMPLES = 256;
const FLYBY_RING_PX = 13;
/** A base with a place on its world is drawn at that place once the world's true disc is at least this many pixels in radius. */
const PLACE_MIN_PX = 14;
/** More marks than this at one world are folded, one line for each faction. */
const PILE_OVER = 4;
/** A moon this far (px) from its planet has a pile of its own; nearer, what is at it counts with the planet. */
const MOON_APART_PX = 46;
/** The id of a folded line, as the picking hands it on: what kind (w: at a world, b: a body of fleets, c: names that had no room), the world
 * (or the leading fleet, or the first of those things), the faction. */
export const pileId = (kind, at, faction = '') => `pile|${kind}|${at}|${faction}`;
export const readPileId = (id) => { if (typeof id !== 'string' || !id.startsWith('pile|')) return null; const [, kind, at, faction] = id.split('|'); return { kind, at, faction }; };

/** Index of the last time in a sorted list that is <= jd (0 when before the start). */
function lastIndexAtOrBefore(jds, jd) {
  let lo = 0, hi = jds.length - 1;
  if (jd <= jds[0]) return 0;
  if (jd >= jds[hi]) return hi;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (jds[mid] <= jd) lo = mid; else hi = mid; }
  return lo;
}

const GEOMS = {
  octa: new THREE.OctahedronGeometry(1, 0),
  torus: new THREE.TorusGeometry(1, 0.34, 8, 28),
  disc: new THREE.CircleGeometry(1, 24),
  dot: new THREE.SphereGeometry(0.8, 12, 8),
  square: new THREE.PlaneGeometry(1.7, 1.7),
};
const SHAPE_FOR_TYPE = { ship: 'octa', fleet: 'octa', probe: 'octa', station: 'torus', habitat: 'torus', base: 'disc', other: 'dot' };

/** Signature of the fields that affect rendering; a change triggers a rebuild of that object's visuals. (Not the colour: that can change with the date, see recolor.) */
function signature(o) {
  return JSON.stringify([o.type, o.showPath, o.motion]);
}

/**
 * @param {THREE.Scene} scene
 * @param {{ onLabelCreated?: (el:HTMLElement, id:string) => void }} opts
 */
export function createCustomObjects(scene, opts = {}) {
  const group = new THREE.Group();
  group.name = 'custom';
  const lineGroup = new THREE.Group();
  lineGroup.name = 'custom-lines';
  const labelGroup = new THREE.Group();
  scene.add(lineGroup, group, labelGroup);
  /** @type {Map<string, Object>} */
  const entries = new Map();
  /** the scenario's objects; what is drawn of them is made when it is first drawn */
  let objs = [];
  let lastMotions = -1;
  /** folded lines: pile id -> { marker, label, el, key }, and what each stands for: pile id -> [{ faction, ids }] of its world */
  const piles = new Map(), pileRows = new Map();

  function disposeEntry(e) {
    group.remove(e.marker);
    e.marker.material.dispose();
    labelGroup.remove(e.label);
    e.labelEl.remove();
    if (e.orbitLine) { lineGroup.remove(e.orbitLine); e.orbitLine.geometry.dispose(); e.orbitLine.material.dispose(); }
    for (const p of e.paths) {
      lineGroup.remove(p.past, p.future);
      p.geom.dispose();
    }
    if (e.pathMats) e.pathMats.forEach((m) => m.dispose());
    disposeRings(e);
  }

  function disposeRings(e) {
    for (const r of e.rings || []) { group.remove(r.sprite); r.sprite.material.map.dispose(); r.sprite.material.dispose(); }
    e.rings = [];
  }

  function buildPaths(e, ctx) {
    for (const p of e.paths) { lineGroup.remove(p.past, p.future); p.geom.dispose(); }
    e.paths = [];
    disposeRings(e);
    e.pathSig = '';
    const o = e.obj;
    if (o.motion?.kind !== 'route') return;
    if (!e.pathMats) {
      e.pathMats = [
        new THREE.LineBasicMaterial({ color: e.color, transparent: true, opacity: 0.45, depthWrite: false }),
        new THREE.LineBasicMaterial({ color: e.color, transparent: true, opacity: 0.85, depthWrite: false }),
        // engines off (drift): dimmer and dashed
        new THREE.LineDashedMaterial({ color: e.color, transparent: true, opacity: 0.28, depthWrite: false, dashSize: 1, gapSize: 1 }),
        new THREE.LineDashedMaterial({ color: e.color, transparent: true, opacity: 0.55, depthWrite: false, dashSize: 1, gapSize: 1 }),
      ];
    }
    const legs = customPath(o, ctx, PATH_SAMPLES);
    let driftLen = 0;
    for (const leg of legs) {
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.Float32BufferAttribute(leg.points.flat(), 3));
      const drift = leg.style === 'drift';
      const past = new THREE.Line(geom, e.pathMats[drift ? 2 : 0]);
      const future = new THREE.Line(geom, e.pathMats[drift ? 3 : 1]);
      if (drift) {
        past.computeLineDistances();
        const dist = geom.getAttribute('lineDistance');
        if (dist) driftLen = Math.max(driftLen, dist.array[dist.count - 1]);
      }
      past.frustumCulled = future.frustumCulled = false;
      past.name = future.name = `route-${e.obj.id}`;
      lineGroup.add(past, future);
      const p = { geom, past, future, t0: leg.t0, t1: leg.t1, jds: leg.jds, origin: leg.origin, n: leg.points.length, pastRange: [0, 0], futureRange: [0, leg.points.length] };
      past.onBeforeRender = () => geom.setDrawRange(p.pastRange[0], p.pastRange[1]);
      future.onBeforeRender = () => geom.setDrawRange(p.futureRange[0], p.futureRange[1]);
      e.paths.push(p);
    }
    // dashes (per material) sized for the longest drift path of this object: ~160 dashes along it
    if (driftLen > 0) for (const k of [2, 3]) { e.pathMats[k].dashSize = driftLen / 160; e.pathMats[k].gapSize = driftLen / 200; }
    // the async state of each leg (N-body, gravity-refined thrust, drift): when it changes, the path is rebuilt
    e.pathSig = pathSignature(o, ctx);
    // flyby stops: a small ring at the stop's position at the flyby time (end of the inbound leg)
    const m = o.motion;
    {
      for (const leg of legs) {
        if (leg.leg === 'drift' || !isFlybyStop(m.stops, leg.leg + 1)) continue;
        if (legSpec(m, leg.leg).profile !== 'ballistic' || legSpec(m, leg.leg + 1).profile !== 'ballistic') continue;
        const last = leg.points[leg.points.length - 1];
        const pos = [leg.origin[0] + last[0], leg.origin[1] + last[1], leg.origin[2] + last[2]];
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTexture(e.color, 14), depthTest: false, depthWrite: false, transparent: true, sizeAttenuation: false }));
        sprite.renderOrder = 4;
        sprite.frustumCulled = false;
        group.add(sprite);
        e.rings.push({ sprite, pos });
      }
    }
  }

  /** Its colour has changed: another faction, or a date on which it was in another. */
  function recolor(e, color) {
    e.color = color;
    e.marker.material.color.set(color);
    e.orbitLine?.material.color.set(color);
    e.pathMats?.forEach((m) => m.color.set(color));
    for (const r of e.rings) { r.sprite.material.map.dispose(); r.sprite.material.map = ringTexture(color, 14); r.sprite.material.needsUpdate = true; }
  }

  /** The words of a name: "Second Fleet ×14"; for fleets that travel together, each one's name in its own colour. */
  function nameLabel(e, body, g) {
    const o = e.obj, parts = body ?? [o.id];
    const key = parts.map((id) => `${id}|${id === o.id ? o.name : g.name(id)}|${g.shipsOf(id).length}|${g.colorOf(id)}`).join('~');
    if (key === e.labelKey) return;
    e.labelKey = key;
    const count = (id) => { const n = g.shipsOf(id).length; return n ? `<span class="label-n">×${n}</span>` : ''; };
    const one = (id) => `<span class="glyph" style="color:${esc(g.colorOf(id))}">${TYPE_GLYPHS[id === o.id ? o.type : 'fleet'] ?? '●'}</span><span class="label-text">${esc(id === o.id ? o.name : g.name(id))}</span>${count(id)}`;
    const more = parts.length === 2 ? `<span class="label-more" data-id="${esc(parts[1])}">+ ${one(parts[1])}</span>`
      : parts.length > 2 ? `<span class="label-more" data-id="${esc(pileId('b', o.id))}">+ ${parts.length - 1} fleets</span>` : '';
    e.labelEl.innerHTML = `${one(parts[0])}${more}<span class="err-badge" hidden>⚠</span>`;
    e.errEl = e.labelEl.querySelector('.err-badge');
    e.labelW = 24 + e.labelEl.textContent.replace('⚠', '').length * 6.6;
  }

  function buildEntry(o, ctx, color) {
    const shape = SHAPE_FOR_TYPE[o.type] ?? 'dot';
    const marker = new THREE.Mesh(GEOMS[shape], new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
    marker.frustumCulled = false;
    marker.renderOrder = 3;
    group.add(marker);
    const el = document.createElement('div');
    el.className = 'label label-custom';
    el.dataset.id = o.id;
    const label = new CSS2DObject(el);
    label.center.set(0, 0.5);
    labelGroup.add(label);
    opts.onLabelCreated?.(el, o.id);
    const e = {
      id: o.id, obj: o, sig: signature(o), color, marker, shape, label, labelEl: el, errEl: null, labelKey: '',
      labelW: 0, paths: [], rings: [], pathSig: '', orbitLine: null, orbitBuilt: null,
      refsCustom: referencedIds(o).some((id) => ctx.byId.has(id)),
    };
    if (o.motion?.kind === 'orbit') {
      const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.6, depthWrite: false });
      e.orbitLine = makeDynamicLine(361, mat);
      e.orbitLine.name = `ring-${o.id}`;
      lineGroup.add(e.orbitLine);
    }
    buildPaths(e, ctx);
    return e;
  }

  /** Reconcile visuals with the store's object list. */
  function sync(objects, ctx) {
    objs = objects;
    const moved = ctx.motionVersion !== lastMotions;
    for (const o of objects) {
      const e = entries.get(o.id);
      if (!e) continue; // (made when it is first drawn)
      if (e.obj !== o) {
        if (e.sig !== signature(o)) { disposeEntry(e); entries.delete(o.id); continue; } // (made anew with the next picture)
        e.obj = o;
      }
      if (moved && e.refsCustom) buildPaths(e, ctx);
    }
    const seen = new Set(objects.map((o) => o.id));
    for (const [id, e] of entries) if (!seen.has(id)) { disposeEntry(e); entries.delete(id); }
    lastMotions = ctx.motionVersion;
  }

  /** Take what belongs to an entry out of the picture. */
  function hide(e) {
    e.marker.visible = e.label.visible = false;
    if (e.orbitLine) e.orbitLine.visible = false;
    for (const p of e.paths) p.past.visible = p.future.visible = false;
    for (const r of e.rings) r.sprite.visible = false;
  }

  /** A folded line: a square in the faction's colour and "Navy ×32". */
  function pileOf(id, name, n, color) {
    let p = piles.get(id);
    if (!p) {
      const marker = new THREE.Mesh(GEOMS.square, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
      marker.frustumCulled = false; marker.renderOrder = 3;
      const el = document.createElement('div');
      el.className = 'label label-custom label-pile';
      el.dataset.id = id;
      const label = new CSS2DObject(el);
      label.center.set(0, 0.5);
      group.add(marker); labelGroup.add(label);
      p = { marker, label, el, key: '', labelW: 0 };
      piles.set(id, p);
    }
    const key = `${name}|${n}|${color}`;
    if (p.key !== key) { p.key = key; p.marker.material.color.set(color); p.el.innerHTML = `<span class="label-text">${esc(name)}</span><span class="label-n">×${n}</span>`; p.labelW = 14 + `${name} ×${n}`.length * 6.6; }
    return p;
  }

  /** Rebuild the paths of routes whose legs gained (or lost) an N-body trajectory since they were drawn. */
  function refreshPaths(ctx) {
    for (const e of entries.values()) {
      if (e.obj.motion?.kind !== 'route') continue;
      if (pathSignature(e.obj, ctx) !== e.pathSig) buildPaths(e, ctx);
    }
  }

  const up = new THREE.Vector3();

  function update(fc) {
    const { jd, F, camPos, camera, pxPerRad, toggles, selection, focus, ctx, hidden, groups: g, filter } = fc;
    up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    // (a ship in a fleet, or an attached fleet, is drawn as the fleet that carries it: that one is then the selected one)
    const sel = selection && g.carrierOf(selection), foc = focus && g.carrierOf(focus);
    const distOf = (rel) => Math.hypot(rel[0] - camPos.x, rel[1] - camPos.y, rel[2] - camPos.z);
    /** Put something `offPx` above the point it belongs to, in screen space. */
    const raise = (rel, offPx) => { const s = (offPx / pxPerRad) * distOf(rel); return [rel[0] + up.x * s, rel[1] + up.y * s, rel[2] + up.z * s]; };
    // (18 px clear of a world that is only a point, so the first object's name is not hidden by the world's own)
    const clearOf = (p) => Math.max(Math.min(p.r, 300) + 14, 18);

    // ---- first look: what is to be seen of each, and where it belongs
    const drawn = [], carried = [];
    for (const o of objs) {
      if (g.fleetOf(o.id) && !isSetAside(o.id, ctx)) { carried.push(o.id); const e = entries.get(o.id); if (e) hide(e); continue; }
      let e = entries.get(o.id);
      const color = g.colorOf(o.id);
      if (!e) { e = buildEntry(o, ctx, color); entries.set(o.id, e); } else if (e.color !== color) recolor(e, color);
      const pinned = o.id === sel || o.id === foc;
      const all = g.attachedTo(o.id).length ? g.bodyOf(o.id) : null, body = all && filter ? all.filter(filter.object) : all;
      // (an object that is set aside has no place: it is in the list, with the reason, and not in the picture)
      let visible = !hidden.has(o.id) && (toggles.custom || pinned) && existsAt(o, jd) && !isSetAside(o.id, ctx) && (!filter || o.id === sel || (body ? /* (what is selected is always drawn, also what the filter leaves out) */ body.length > 0 : filter.object(o.id)));
      const W = positionOf(o.id, jd, ctx) ?? [0, 0, 0];
      let rel = [W[0] - F[0], W[1] - F[1], W[2] - F[2]];
      const m = o.motion || {};
      let small = false; // so close to its world that it is not told apart from it

      // anchor-proximity rules (orbiters hidden when their orbit is < 10 px, like moons)
      if (visible && !pinned && m.kind === 'orbit') {
        const p = fc.screen.get(m.parent);
        const pd = p ? p.camDist : distOf(rel);
        if ((m.aKm / 149597870.7 / Math.max(pd, 1e-12)) * pxPerRad < 10) small = true;
      }
      if (visible && !pinned && m.kind === 'lagrange' && m.primary !== 'sun') {
        const p = fc.screen.get(m.primary);
        const s = fc.project(rel[0], rel[1], rel[2]);
        if (p && !s.behind && Math.hypot(s.x - p.x, s.y - p.y) < 10) small = true;
      }
      // co-located (or parked on a route): offset above the body in screen space so labels do not collide
      let anchor = null;
      if (m.kind === 'colocated') anchor = m.parent;
      else if (m.kind === 'route') anchor = routeAnchor(o, jd, ctx);
      // A base with a place on its world (latitude, longitude: brief 2.1) is drawn AT that place once the world is
      // drawn at its true size and shows a disc: it turns with the world and goes out of sight behind it. Until
      // then (the world is a dot or an enlarged marker) it is stacked above the world like any co-located object.
      let placed = false;
      if (m.kind === 'colocated' && Number.isFinite(m.lat) && Number.isFinite(m.lon) && fc.screen.has(m.parent)) {
        const p = fc.screen.get(m.parent);
        const wb = getBody(m.parent);
        const truePx = wb ? ((wb.radiusKm / 149597870.7) / Math.max(p.camDist, 1e-12)) * pxPerRad : 0;
        const pt = truePx >= PLACE_MIN_PX && p.r <= truePx * 1.05 ? surfacePoint(m.parent, m.lat, m.lon, m.altM ?? 0, jd) : null;
        if (pt) {
          placed = true;
          const c = rel;                                                      // the world's centre
          const out = [pt.pos[0] - W[0], pt.pos[1] - W[1], pt.pos[2] - W[2]]; // centre to the place
          const R = Math.hypot(out[0], out[1], out[2]);
          // on the far side of the world: out of sight, as the place really is
          const toCam = (out[0] * (camPos.x - c[0]) + out[1] * (camPos.y - c[1]) + out[2] * (camPos.z - c[2])) / R;
          // the marker floats a hair above the ground so the globe never swallows it
          rel = [c[0] + out[0] * 1.004, c[1] + out[1] * 1.004, c[2] + out[2] * 1.004];
          if (toCam < R) visible = false;
          if (p && !p.visible && !p.userHidden && !pinned) visible = false;
        }
      }
      if (!placed && anchor && fc.screen.has(anchor)) {
        // follow the anchor's automatic hiding (zoom rules, categories) but not an explicit per-body hide:
        // custom objects have their own visibility toggles
        // (at a moon too close to its planet to be seen, it still counts with what is at the planet: see the names below)
        const p = fc.screen.get(anchor);
        if (p && !p.visible && !p.userHidden && !pinned) small = true;
      }
      drawn.push({ o, e, m, pinned, visible, small, anchor, placed, rel, body, folded: null });
    }

    // ---- names that pile up at one world: one line for each faction
    pileRows.clear();
    const at = new Map();
    for (const d of drawn) {
      if (!(d.visible && !d.placed && (d.anchor || d.small))) continue;
      const w = hostWorldId(d.o.id, jd, ctx);
      if (!w || !fc.screen.has(w)) continue;
      const planet = planetOf(w), p = fc.screen.get(planet), q = fc.screen.get(w);
      if (!d.pinned && !q.visible && !p?.visible) continue; // (nothing of that world is in the picture)
      d.world = planet === w || !p || (q.visible && Math.hypot(q.x - p.x, q.y - p.y) > MOON_APART_PX) ? w : planet;
      if (!at.has(d.world)) at.set(d.world, []);
      at.get(d.world).push(d);
    }
    const lines = [];
    /** A station or a base too close to its world to be told apart: it makes no pile, but is counted among what is in one. */
    const minor = (d) => d.small && !(isFleet(d.o) || d.o.type === 'ship' || d.o.type === 'probe');
    for (const [world, list] of at) {
      if (list.filter((d) => !minor(d)).length <= PILE_OVER) { for (const d of list) d.world = null; continue; }
      const rows = new Map(); // faction (or '') -> { ids, n, marks }
      for (const d of list) {
        if (d.pinned) continue; // (what is selected or followed keeps its own mark)
        for (const id of d.body ?? [d.o.id]) {
          const f = g.factionOf(id) ?? '';
          if (!rows.has(f)) rows.set(f, { ids: [], n: 0, marks: [] });
          const r = rows.get(f), ships = g.shipsOf(id).length;
          r.ids.push(id); r.marks.push(d);
          r.n += ships || (isFleet(ctx.byId.get(id)) || d.o.type === 'ship' || d.o.type === 'probe' ? 1 : 0);
        }
      }
      const order = [...fc.factions.map((f) => f.id), ''].filter((f) => rows.has(f)), known = [];
      let k = 0;
      const stack = (d) => { d.stack = k++; d.small = false; };
      for (const d of list) if (d.pinned) stack(d);
      for (const f of order) {
        const r = rows.get(f);
        known.push({ faction: f || null, ids: r.ids });
        // (the only thing of its faction there keeps its own name; a station beside it that is not told apart is not drawn)
        const main = r.marks.filter((d) => !minor(d)), few = main.length ? main : r.marks;
        if (few.length === 1 && !few[0].body) { stack(few[0]); continue; }
        const id = pileId('w', world, f), fac = fc.factions.find((x) => x.id === f);
        for (const d of r.marks) d.folded = id;
        lines.push({ id, world, stack: k++, name: fac?.name ?? (fc.factions.length ? 'In no faction' : 'Ships'), n: r.n || r.ids.length, color: fac?.color ?? '#9aa6b8' });
      }
      pileRows.set(world, known);
    }

    /** Scenic look: is this mark behind a world in front of it (`mine`: the world it is at, which never counts)? */
    const behindWorld = (rel, camDist, mine, by) => {
      const s0 = fc.project(rel[0], rel[1], rel[2]);
      for (const d of fc.items) {
        if (d.kind !== 'body' || !d.visible || d.behind || !(d.r >= 6) || d.id === mine) continue;
        if ((d.camDist < camDist && !s0.behind && Math.hypot(s0.x - d.x, s0.y - d.y) < d.r - 1)
          || (by && d.camDist < by.camDist && Math.hypot(by.x - d.x, by.y - d.y) < d.r - 1)) return true;
      }
      return false;
    };
    const margin = MARKER_PX + 5;
    /**
     * Put a name beside its mark: to the right of it or to the left, so many pixels higher or lower; from one that is higher or lower a
     * thin line leads to the mark. (The styles are touched only when that changes.)
     */
    const shifter = (owner, el) => (left, dy) => {
      const key = left ? dy - 1000 : dy;
      if (owner.shift === key) return;
      owner.shift = key;
      owner.label.center.set(left ? 1 : 0, 0.5);
      el.style.marginLeft = `${left ? -margin : margin}px`;
      el.style.marginTop = dy ? `${dy}px` : '';
      el.classList.toggle('moved', dy !== 0);
      el.classList.toggle('to-left', left);
      if (dy) { el.style.setProperty('--lead', `${Math.hypot(margin - 3, dy).toFixed(1)}px`); el.style.setProperty('--lean', `${Math.atan2(-dy, left ? margin : -margin).toFixed(4)}rad`); }
    };

    // ---- the folded lines
    const inUse = new Set();
    for (const l of lines) {
      const p = pileOf(l.id, l.name, l.n, l.color), w = fc.screen.get(l.world), W = positionOf(l.world, jd, ctx);
      const rel = raise([W[0] - F[0], W[1] - F[1], W[2] - F[2]], clearOf(w) + l.stack * 17), camDist = distOf(rel);
      const visible = !(fc.look === 'scenic' && behindWorld(rel, camDist, l.world, w));
      inUse.add(l.id);
      p.marker.visible = visible;
      p.marker.position.set(rel[0], rel[1], rel[2]);
      p.marker.quaternion.copy(camera.quaternion);
      p.marker.scale.setScalar((MARKER_PX / pxPerRad) * camDist);
      p.label.position.set(rel[0], rel[1], rel[2]);
      const scr = fc.project(rel[0], rel[1], rel[2]);
      const item = { id: l.id, kind: 'pile', x: scr.x, y: scr.y, behind: scr.behind, r: MARKER_PX, visible, priority: 440, label: p.label, labelEl: p.el, labelW: p.labelW, wantLabel: visible && toggles.labels && !scr.behind, rel, camDist, shift: shifter(p, p.el) };
      fc.items.push(item);
      fc.screen.set(l.id, item);
    }
    for (const [id, p] of piles) if (!inUse.has(id)) { p.marker.visible = p.label.visible = false; if (piles.size > 200) { group.remove(p.marker); labelGroup.remove(p.label); p.el.remove(); p.marker.material.dispose(); piles.delete(id); } }

    // ---- everything that has a mark of its own
    const stackCount = new Map();
    for (const d of drawn) {
      const { o, e, m, pinned, anchor, placed } = d;
      let { visible, rel } = d;
      if (d.folded) {
        // (it is in a folded line: that is where it is, for whatever asks)
        hide(e);
        const line = fc.screen.get(d.folded);
        if (line) fc.screen.set(o.id, line);
        continue;
      }
      if (d.small) visible = false;
      if (d.world) { // (one of several at a world whose names are partly folded: it has its place in that stack)
        const W = positionOf(d.world, jd, ctx);
        rel = raise([W[0] - F[0], W[1] - F[1], W[2] - F[2]], clearOf(fc.screen.get(d.world)) + d.stack * 17);
      } else if (!placed && anchor && fc.screen.has(anchor)) {
        const p = fc.screen.get(anchor), idx = stackCount.get(anchor) ?? 0;
        if (!p.visible && !p.userHidden && !pinned) visible = false; // (docked at a station that is itself not shown just now)
        else stackCount.set(anchor, idx + 1);
        rel = raise(rel, clearOf(p) + idx * 17);
      }
      const camDist = distOf(rel);

      // Scenic look: worlds are drawn at their true size, so one can stand in front of a ship or a station. A mark
      // (and its name) drawn on the face of a world it is really behind reads as something on that world: hide it,
      // and with it whatever is stacked beside a world that is itself behind another (ships parked at Earth, seen
      // from behind the Moon). The world an object is parked at or stands on never counts as being in front of it.
      if (visible && fc.look === 'scenic') {
        const mine = d.world ?? (m.kind === 'colocated' ? m.parent : anchor);
        if (behindWorld(rel, camDist, mine, placed || !mine || !fc.screen.has(mine) ? null : fc.screen.get(mine))) visible = false;
      }

      e.marker.visible = visible;
      if (visible) {
        e.marker.position.set(rel[0], rel[1], rel[2]);
        const sc = ((o.type === 'fleet' ? MARKER_PX * 1.35 : MARKER_PX) / pxPerRad) * camDist;
        e.marker.scale.setScalar(sc);
        if (e.shape !== 'octa') e.marker.quaternion.copy(camera.quaternion);
      }

      // orbit ellipse
      if (e.orbitLine) {
        // (in the Scenic look with the lines off, a station that is selected or followed still shows its own ring,
        // as a selected ship shows its route)
        const show = visible && (toggles.orbits || (fc.look === 'scenic' && pinned));
        e.orbitLine.visible = show;
        if (show) {
          const { el, mu } = orbitMotionElements(m);
          const n = el.n || 0;
          const b = e.orbitBuilt;
          const parent = fc.screen.get(m.parent);
          const pd = parent ? parent.camDist : camDist;
          if (!b || (n > 0 && (el.a * n * Math.abs(jd - b.jd)) / Math.max(0.05, 1 - el.e) > 0.0015 * Math.max(pd, camDist))) {
            setLinePoints(e.orbitLine, sampleOrbit(el, mu, jd, 360).points);
            e.orbitBuilt = { jd };
          }
          const pp = parentPosition(m, jd, ctx) ?? [0, 0, 0]; // (also when it circles the kept place of a deleted object)
          e.orbitLine.position.set(pp[0] - F[0], pp[1] - F[1], pp[2] - F[2]);
          e.orbitLine.material.opacity = o.id === sel ? 0.95 : 0.6;
        }
      }

      // route paths: dim past, bright future
      // no route lines across the sky in "View from here": a person there would not see them
      // In the Scenic look the Orbits switch governs every line: with it off the sky carries no lines at all, so a
      // route is drawn only for the ship that is selected or followed. (Planets' orbits hidden and routes left on
      // looked like broken pieces of orbit.) The Chart look draws routes whatever the switch says, as it always has.
      // With many objects, one that is not selected shows only the trip it is on now.
      const linesOn = fc.look !== 'scenic' || toggles.orbits || pinned;
      const showPath = visible && linesOn && !fc.beThere && o.showPath !== false && e.paths.length > 0;
      const onlyNow = fc.many && !pinned;
      for (const p of e.paths) {
        const show = showPath && (!onlyNow || (jd >= p.t0 && jd <= p.t1));
        p.past.visible = p.future.visible = show;
        if (!show) continue;
        p.past.position.set(p.origin[0] - F[0], p.origin[1] - F[1], p.origin[2] - F[2]);
        p.future.position.copy(p.past.position);
        const N = p.n - 1;
        const k = Math.min(N, lastIndexAtOrBefore(p.jds, jd));
        // Both lines share one geometry; their draw ranges are applied in onBeforeRender (see buildPaths).
        p.past.visible = k > 0;
        p.future.visible = k < N;
        p.pastRange[0] = 0; p.pastRange[1] = k + 1;
        p.futureRange[0] = k; p.futureRange[1] = N + 1 - k;
      }
      for (const r of e.rings) {
        r.sprite.visible = showPath && !onlyNow;
        if (!r.sprite.visible) continue;
        r.sprite.position.set(r.pos[0] - F[0], r.pos[1] - F[1], r.pos[2] - F[2]);
        r.sprite.scale.setScalar(FLYBY_RING_PX / pxPerRad);
      }

      // label
      nameLabel(e, d.body?.length > 1 ? (d.body[0] === o.id ? d.body : [o.id, ...d.body]) : null, g);
      e.label.position.set(rel[0], rel[1], rel[2]);
      const err = ctx.errors.get(o.id);
      e.errEl.hidden = !err;
      if (err) e.labelEl.title = err; else e.labelEl.removeAttribute('title');
      const scr = fc.project(rel[0], rel[1], rel[2]);
      const item = {
        id: o.id, kind: 'custom', x: scr.x, y: scr.y, behind: scr.behind, r: MARKER_PX, visible,
        // (where names meet, those of fleets come before the others: src/scene/labels.js)
        fleet: isFleet(o), priority: 400 + (isFleet(o) ? 30 : 0) + (o.id === sel ? 1000 : 0) + (o.id === foc ? 800 : 0),
        label: e.label, labelEl: e.labelEl, labelW: e.labelW, wantLabel: visible && toggles.labels && !scr.behind,
        rel, camDist, shift: shifter(e, e.labelEl),
      };
      fc.items.push(item);
      fc.screen.set(o.id, item);
    }
    // a ship in a fleet, and an attached fleet, is where the one that carries it is drawn
    for (const id of carried) { const it = fc.screen.get(g.carrierOf(id)); if (it) fc.screen.set(id, it); }
  }

  /** What the folded lines at a world stand for: [{ faction, ids }], or null when nothing is folded there. */
  const rowsAt = (world) => pileRows.get(world) ?? null;

  return { sync, update, refreshPaths, entries, rowsAt };
}
