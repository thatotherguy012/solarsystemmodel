// three.js setup, render loop, focus-relative origin, camera views/transitions, panning, picking, label declutter. §6.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { AU_KM } from '../astro/constants.js';
import { store, hiddenSetOf, selectedIds, effectiveToggles, exitBeThere } from '../sim/store.js';
import { tick } from '../sim/clock.js';
import { getBody, hasBody, getBodyFrame } from '../sim/ephemeris.js';
import { bodyRadiiKm } from '../astro/rotation.js';
import { createBeThere } from './beThere.js';
import { positionOf, routePhase, existsAt, routeAnchor, isSetAside } from '../sim/custom.js';
import { surfacePoint } from '../sim/observer.js';
import { createBodies, largestMoonOrbitAu } from './bodies.js';
import { createScenic } from './scenic/index.js';
import { QUALITY, pickQuality, createQualityGovernor } from './scenic/quality.js';
import { createCustomObjects, readPileId } from './customObjects.js';
import { groupsOf } from '../sim/fleets.js';
import { filterOf } from '../sim/filter.js';
import { createGrid } from './grid.js';
import { createStarfield } from './starfield.js';
import { createMeasure } from './measure.js';
import { createBelt } from './belt.js';
import { createPreview } from './preview.js';
import { ringTexture, easeOut } from './util.js';

const FOV = 50;
/** With more of the user's objects than this, one that is not selected shows only the trip it is on now. */
const MANY = 14;
/** The name under the pointer; in the name of fleets that travel together, the part that stands for one of them. */
const labelUnder = (ev) => ev.target.closest?.('.label [data-id], .label[data-id]') ?? null;
/** What a folded line ("Navy ×32") stands beside, for whatever needs one object or world. */
const oneOf = (id) => readPileId(id)?.at ?? id;
const TRANSITION_S = 0.6;
const PICK_PX = 14;
const DRAG_PX = 5;
/**
 * The camera distance (AU) a story opens at: the one saved with it, or the usual one for what it follows. A story
 * saved "following the Sun" from inside the Sun's glare (within two radii of its centre) is opened at the usual
 * distance: nobody looks at the Sun from there, but an earlier version saved that after the followed thing had been
 * deleted, and such a story opened on a blank screen.
 */
export function openingDistance(s) {
  const usual = focusDistanceFor(s.focus, s.jd, s.ctx, 0, s.look);
  const d = s.cameraDistance;
  if (!(d > 0) || !Number.isFinite(d)) return usual;
  if (s.focus === 'sun' && d < 2 * (getBody('sun')?.radiusKm ?? 695700) / AU_KM) return usual;
  return d;
}

/** Farthest point (AU from the Sun) accepted as a click target on the ecliptic plane. */
const MAX_POINT_AU = 200;

/**
 * Camera distance (AU) to use when focusing an object (§6): max(6 R, 2.5 × largest moon orbit, 1e-5 AU) in the Chart
 * look, 6 R (7.5 R with rings) in the Scenic look, with sensible choices for the Sun and custom objects.
 */
export function focusDistanceFor(id, jd, ctx, depth = 0, look = 'chart') {
  if (id === 'sun') return 3.5;
  const b = getBody(id);
  // Chart frames a world together with its moons' orbits. Scenic frames the world itself (with its rings, if any):
  // there the point of going to Jupiter is to see Jupiter, not a 20-pixel dot inside its moons' orbits.
  if (b && look === 'scenic') return Math.max((b.rings ? 7.5 : 6) * (b.radiusKm / AU_KM), 1e-7);
  if (b) return Math.max(6 * (b.radiusKm / AU_KM), 2.5 * largestMoonOrbitAu(id), 1e-5);
  const o = ctx.byId.get(id);
  if (!o || depth > 3) return 0.02;
  const m = o.motion || {};
  switch (m.kind) {
    case 'orbit': return Math.max(2.5 * (m.aKm / AU_KM) * (1 + (m.e || 0)), 1e-5);
    case 'colocated': return focusDistanceFor(m.parent, jd, ctx, depth + 1, look);
    case 'lagrange': {
      const p = positionOf(o.id, jd, ctx), s = positionOf(m.secondary, jd, ctx);
      return p && s ? Math.max(2.5 * Math.hypot(p[0] - s[0], p[1] - s[1], p[2] - s[2]), 1e-5) : 0.02;
    }
    case 'route': {
      const ph = routePhase(m, jd);
      if (ph.kind !== 'transit' && ph.stop != null && m.stops[ph.stop]?.ref) return focusDistanceFor(m.stops[ph.stop].ref, jd, ctx, depth + 1, look);
      return 0.05;
    }
    default: return 0.05;
  }
}

/**
 * Create the 3D view inside `container`.
 * @param {HTMLElement} container
 * @param {{ onPick:(id:string, ev:PointerEvent)=>void, onEmptyClick?:(ev:PointerEvent)=>void,
 *   onHover?:(id:string|null, ev:PointerEvent|null)=>void, onLabelCreated?:(el:HTMLElement,id:string)=>void }} opts
 */
export function createRenderer(container, opts) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.domElement.className = 'gl-canvas';
  container.appendChild(renderer.domElement);
  const labelRenderer = new CSS2DRenderer();
  labelRenderer.domElement.className = 'label-layer';
  container.appendChild(labelRenderer.domElement);
  const tip = document.createElement('div');
  tip.className = 'view-tip';
  tip.hidden = true;
  container.appendChild(tip);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#03050a');

  // ---- render on demand (brief task 1.10): when time is paused and nothing moves, nothing is redrawn.
  // `dirty` counts frames still owed; anything that changes the picture calls invalidate().
  let dirty = 4;
  const invalidate = (frames = 2) => { if (frames > dirty) dirty = frames; };
  const camera = new THREE.PerspectiveCamera(FOV, 1, 1e-7, 1e7);
  camera.up.set(0, 0, 1);
  camera.position.set(0, -3.5 * Math.cos(35 * Math.PI / 180), 3.5 * Math.sin(35 * Math.PI / 180));
  camera.lookAt(0, 0, 0);

  // Right-drag (or shift + left-drag) pans: controls.target becomes an offset from the focused object (the view keeps
  // following the focus through time while panned). Left-drag rotates about the target, the wheel zooms.
  const controls = new OrbitControls(camera, container);
  controls.enablePan = true;
  controls.screenSpacePanning = true;
  controls.enableDamping = true;
  controls.dampingFactor = 0.09;
  controls.zoomSpeed = 2.2;
  controls.rotateSpeed = 0.7;
  controls.minDistance = 2e-7;
  controls.maxDistance = 5000;
  controls.target.set(0, 0, 0);
  // "View from here" (brief stage 2): the observer becomes the origin of the scene and the camera only turns.
  const there = createBeThere({ camera, controls, container, invalidate });

  const sunLight = new THREE.PointLight(0xffffff, 3, 0, 0);
  scene.add(sunLight, new THREE.AmbientLight(0xffffff, 0.35));

  const starfield = createStarfield(scene);
  const grid = createGrid(scene);
  const belt = createBelt(scene, () => invalidate());
  const bodies = createBodies(scene, { onLabelCreated: opts.onLabelCreated });
  // The Scenic look: worlds at true size with real light (src/scene/scenic). It draws nothing in the Chart look.
  const scenic = createScenic({ scene, renderer, bodies, invalidate });
  // Quality of the Scenic look: the user's choice, or an automatic pick from the graphics card with a governor that
  // steps down if frames are slow. The Chart look always draws as before.
  const glInfo = renderer.getContext().getExtension('WEBGL_debug_renderer_info');
  const gpuName = glInfo ? String(renderer.getContext().getParameter(glInfo.UNMASKED_RENDERER_WEBGL)) : '';
  const governor = createQualityGovernor(pickQuality(gpuName));
  const basePixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  let appliedQuality = '';
  function applyQuality(s) {
    const level = s.quality === 'auto' ? governor.level : s.quality;
    const key = `${s.look}|${level}`;
    if (key === appliedQuality) return;
    appliedQuality = key;
    const q = QUALITY[level] ?? QUALITY.medium;
    scenic.setQuality(q);
    const ratio = s.look === 'scenic' ? Math.min(window.devicePixelRatio || 1, q.pixelRatio) : basePixelRatio;
    if (renderer.getPixelRatio() !== ratio) { renderer.setPixelRatio(ratio); renderer.setSize(width, height, false); }
    invalidate();
  }
  const BG = { chart: new THREE.Color('#03050a'), scenic: new THREE.Color('#000000') };
  const custom = createCustomObjects(scene, { onLabelCreated: opts.onLabelCreated });
  const measure = createMeasure(scene);
  const preview = createPreview(scene);

  const selRing = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTexture('#5aa9ff'), depthTest: false, depthWrite: false, transparent: true, sizeAttenuation: false }));
  selRing.renderOrder = 20;
  selRing.frustumCulled = false;
  scene.add(selRing);
  /** rings for shift-click multi-selection */
  const multiRings = [];
  const multiTex = ringTexture('#ffd166');

  let width = 1, height = 1, pxPerRad = 1;
  const updatePxPerRad = () => { pxPerRad = (height / 2) / Math.tan((camera.fov * Math.PI) / 360); };
  function resize() {
    const r = container.getBoundingClientRect();
    width = Math.max(1, Math.floor(r.width));
    height = Math.max(1, Math.floor(r.height));
    renderer.setSize(width, height, false);
    renderer.domElement.style.width = `${width}px`;
    renderer.domElement.style.height = `${height}px`;
    labelRenderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    updatePxPerRad();
    invalidate();
  }
  new ResizeObserver(resize).observe(container);
  resize();

  // ---------------------------------------------------------------- focus & camera transitions
  let displayedFocus = store.get().focus;
  /** @type {null | {fromPos:number[], toId:string, t0:number, d0:number, d1:number, dir0:THREE.Vector3, dir1:THREE.Vector3, T0:THREE.Vector3, T1:THREE.Vector3}} */
  let transition = null;
  let lastF = [0, 0, 0];

  function worldPos(id, jd, ctx) {
    return positionOf(id, jd, ctx) ?? [0, 0, 0];
  }
  /** Where something is, or null when it has no place: it is gone from the story, or set aside. */
  const placeOf = (id, jd, ctx) => (isSetAside(id, ctx) ? null : positionOf(id, jd, ctx));

  /** Distance from the camera to the orbit target (the zoom level). */
  const camDistance = () => camera.position.distanceTo(controls.target);
  /**
   * The distance that is saved with the story and used when it is opened: from the camera to the followed object
   * (which is at the origin here). With the view not panned that is the zoom level. Panned, it is not: the story
   * opens centred on the followed object, the pan is not saved, and the zoom level of a close look at a spot far from
   * that object would put the camera inside it. (Following the Sun from 9,000 km off a deleted station, the story
   * opened on a blank screen: the camera was inside the Sun's glare.)
   */
  const savedDistance = () => { const d = camera.position.length(); return d > 0 && Number.isFinite(d) ? d : camDistance(); };
  /** He has chosen where to look, without choosing another object to follow (src/sim/store.js, viewChoice). */
  const choseView = () => store.set({ viewChoice: (store.get().viewChoice ?? 0) + 1 });

  /**
   * Start a camera move: to focus `id` (optional), to distance d1 (optional), to direction dir1 (optional). A focus
   * change or `recentre` also brings the pan offset back to the focused object.
   */
  function moveCamera({ id = null, distance = null, dir = null, animate = true, recentre = false } = {}) {
    const s = store.get();
    // never let a bad request (or an already broken camera) poison the camera with NaN
    if (!Number.isFinite(camera.position.lengthSq()) || camDistance() === 0) camera.position.set(0, -1, 1).add(controls.target);
    if (dir && !Number.isFinite(dir.lengthSq() / dir.lengthSq())) dir = null;
    if (!(distance > 0) || !Number.isFinite(distance)) distance = null;
    // drop any rotate / pan inertia still decaying from a drag, so it does not resume after the move
    controls._sphericalDelta?.set(0, 0, 0);
    controls._panOffset?.set(0, 0, 0);
    if (controls._scale != null) controls._scale = 1;
    const d0 = camDistance();
    const dir0 = camera.position.clone().sub(controls.target).normalize();
    const toId = id ?? displayedFocus;
    const resetPan = recentre || toId !== displayedFocus;
    // Re-centring a panned view on the object it follows: the camera keeps its distance from that object, and so
    // turns to it from where it is. (Keeping the zoom level instead brought a close look at a far spot, 9,000 km
    // from where a deleted station had been, to 9,000 km from the centre of the Sun: a blank screen.) With a small
    // pan the two are the same to within a few per cent.
    if (recentre && distance == null && toId === displayedFocus && controls.target.lengthSq() > 0) distance = savedDistance();
    transition = {
      fromPos: lastF.slice(), toId, t0: performance.now(), d0, d1: distance ?? d0,
      dir0, dir1: dir ? dir.clone().normalize() : dir0.clone(), dur: animate ? TRANSITION_S : 0,
      T0: controls.target.clone(), T1: resetPan ? new THREE.Vector3() : controls.target.clone(),
    };
    displayedFocus = toId;
    if (id && s.focus !== id) store.set({ focus: id });
  }

  /**
   * The followed object changed without anyone asking to go anywhere (src/sim/store.js, quietly): the thing that was
   * followed has gone (deleted, set aside, or taken away by an undo), or an undo has brought it back. The view must
   * not jump. When the old focus is gone the camera stays exactly where it is: the new focus is followed from there
   * (the offset between the two becomes the pan offset). When the new focus is something that has come back, the
   * view glides to it at the distance and from the side the camera already has; if it is looking there already,
   * nothing moves.
   */
  function quietFocus(s) {
    if (placeOf(displayedFocus, s.jd, s.ctx) != null) { moveCamera({ id: s.focus }); return; }
    const to = worldPos(s.focus, s.jd, s.ctx);
    const shift = new THREE.Vector3(lastF[0] - to[0], lastF[1] - to[1], lastF[2] - to[2]);
    if (Number.isFinite(shift.lengthSq())) { controls.target.add(shift); camera.position.add(shift); }
    transition = null;
    displayedFocus = s.focus;
    lastF = to.slice();
    // (what is saved now: followed from this far. See savedDistance.)
    queueMicrotask(() => store.set({ cameraDistance: savedDistance() }));
  }

  const tmpV = new THREE.Vector3();
  /**
   * Scenic look: the side to arrive on when the camera goes to something. A world is approached from its sunlit
   * side (kept a little to the side the camera was on, so there is some shading to give it shape): going to Jupiter
   * and finding a black disc or a thin crescent looks like a fault. A base with a place on its world is approached
   * from above that place. Null: keep the direction the camera has (always, in the Chart look).
   */
  function arrivalDir(id, s) {
    if (s.look !== 'scenic' || id === 'sun') return null;
    const cur = camera.position.clone().sub(controls.target).normalize();
    if (getBody(id)) {
      const p = worldPos(id, s.jd, s.ctx);
      const toSun = new THREE.Vector3(-p[0], -p[1], -p[2]);
      if (!(toSun.lengthSq() > 0)) return null;
      return toSun.normalize().multiplyScalar(0.75).add(cur.multiplyScalar(0.45)).normalize();
    }
    const m = s.ctx.byId.get(id)?.motion;
    if (m?.kind === 'colocated' && Number.isFinite(m.lat) && Number.isFinite(m.lon) && getBody(m.parent)) {
      const pt = surfacePoint(m.parent, m.lat, m.lon, 0, s.jd);
      if (!pt) return null;
      const c = worldPos(m.parent, s.jd, s.ctx);
      return new THREE.Vector3(pt.pos[0] - c[0], pt.pos[1] - c[1], pt.pos[2] - c[2]).normalize().multiplyScalar(0.8).add(cur.multiplyScalar(0.3)).normalize();
    }
    return null;
  }

  /** The natural body beside or beneath a followed custom object (the world of a base, a station or a parked ship). */
  function hostBodyOf(id, jd, ctx, depth = 0) {
    const o = ctx.byId.get(id);
    if (!o || depth > 3) return null;
    const m = o.motion || {};
    const ref = m.kind === 'colocated' || m.kind === 'orbit' ? m.parent : m.kind === 'route' ? routeAnchor(o, jd, ctx) : null;
    if (!ref) return null;
    return getBody(ref) ?? hostBodyOf(ref, jd, ctx, depth + 1);
  }

  store.subscribe((s, changed) => {
    invalidate();
    // "View from here" has begun while a place was still being asked for: the question is over
    if (s.beThere && globePick) finishGlobePick(null);
    if (changed.includes('focus') && s.focus !== displayedFocus && !s.beThere) {
      if (changed.includes('focusQuiet')) quietFocus(s);
      else moveCamera({ id: s.focus, distance: focusDistanceFor(s.focus, s.jd, s.ctx, 0, s.look), dir: arrivalDir(s.focus, s) });
    }
    if (changed.includes('objects') || changed.includes('ctx')) custom.sync(s.objects, s.ctx); // (colours, and who is drawn, follow with the next frame)
    if (changed.includes('command')) setCursor();
  });

  const dirFor = (elevDeg, fromDir) => {
    const az = Math.atan2(fromDir.y, fromDir.x);
    const el = (elevDeg * Math.PI) / 180;
    return new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el));
  };

  /** Apply a named view from the View menu. */
  function setView(name) {
    const s = store.get();
    const cur = camera.position.clone().sub(controls.target).normalize();
    if (Math.hypot(cur.x, cur.y) < 1e-3) cur.set(0, -1, 0);
    switch (name) {
      case 'top': moveCamera({ dir: new THREE.Vector3(0, -1e-4, 1) }); break;
      case 'oblique': moveCamera({ dir: dirFor(35, cur) }); break;
      case 'inner': moveCamera({ id: 'sun', distance: 3.5, dir: dirFor(35, cur), recentre: true }); choseView(); break;
      case 'belt': moveCamera({ id: 'sun', distance: 13, dir: new THREE.Vector3(0, -1e-4, 1), recentre: true }); choseView(); break;
      case 'outer': moveCamera({ id: 'sun', distance: 45, dir: dirFor(35, cur), recentre: true }); choseView(); break;
      case 'kuiper': moveCamera({ id: 'sun', distance: 110, dir: dirFor(35, cur), recentre: true }); choseView(); break;
      case 'frame': {
        // (a selected object that is set aside has no place to go to: the followed one is framed instead)
        const id = s.selection && placeOf(s.selection, s.jd, s.ctx) != null ? s.selection : s.focus;
        moveCamera({ id, distance: focusDistanceFor(id, s.jd, s.ctx, 0, s.look), dir: arrivalDir(id, s), recentre: true });
        choseView();
        break;
      }
      case 'recentre': moveCamera({ recentre: true }); choseView(); break;
      default: break;
    }
  }

  // ---------------------------------------------------------------- picking & hover
  let lastItems = [];
  let hoverId = null;
  const ndc = new THREE.Vector3();
  const view = new THREE.Vector3();

  function project(x, y, z) {
    view.set(x, y, z).applyMatrix4(camera.matrixWorldInverse);
    const behind = view.z >= 0;
    ndc.set(x, y, z).project(camera);
    return { x: (ndc.x + 1) * 0.5 * width, y: (1 - ndc.y) * 0.5 * height, behind };
  }

  /** Nearest visible object within PICK_PX of (x, y) (container coordinates). */
  function pickAt(x, y) {
    let best = null, bestD = Infinity;
    for (const it of lastItems) {
      if (!it.visible || !it.id || it.behind) continue;
      const d = Math.hypot(it.x - x, it.y - y) - Math.max(0, it.r);
      const score = d - it.priority * 1e-4;
      if (d <= PICK_PX && score < bestD) { bestD = score; best = it.id; }
    }
    return best;
  }

  const targeting = () => !!store.get().command;
  function setCursor() {
    container.style.cursor = targeting() ? (hoverId ? 'pointer' : 'crosshair') : hoverId ? 'pointer' : '';
    container.classList.toggle('targeting', targeting());
  }

  function setHover(id) {
    if (id === hoverId) return;
    const prev = hoverId && lastItems.find((i) => i.id === hoverId);
    if (prev?.labelEl) prev.labelEl.classList.remove('hover');
    hoverId = id;
    const cur = id && lastItems.find((i) => i.id === id);
    if (cur?.labelEl) cur.labelEl.classList.add('hover');
    setCursor();
  }

  /** Show / hide the small tooltip at container coordinates (x, y). */
  function showTip(html, x, y) {
    if (!html) { tip.hidden = true; return; }
    tip.innerHTML = html;
    tip.hidden = false;
    const w = tip.offsetWidth, h = tip.offsetHeight;
    // (it stays clear of what lies over the picture on the right, unless the pointer is there itself)
    const edge = width - (opts.coveredRight?.() ?? 0);
    tip.style.left = `${Math.min(Math.max(4, x + 14), (x < edge ? edge : width) - w - 4)}px`;
    tip.style.top = `${Math.min(Math.max(4, y + 16), height - h - 4)}px`;
  }

  const localXY = (ev) => { const r = container.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; };

  let down = null;
  container.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    // Remember a label under the pointer now: OrbitControls captures the pointer, so pointerup targets the container.
    down = { x: ev.clientX, y: ev.clientY, labelId: labelUnder(ev)?.dataset.id ?? null };
  });
  container.addEventListener('pointerup', (ev) => {
    if (!down || ev.button !== 0) return;
    const moved = Math.hypot(ev.clientX - down.x, ev.clientY - down.y);
    const labelId = down.labelId;
    down = null;
    if (moved > DRAG_PX) return;
    if (globePick) {
      const hit = globeHit(ev.clientX, ev.clientY);
      if (hit) finishGlobePick({ lat: hit.lat, lon: hit.lon });
      return;
    }
    let id = labelId ?? labelUnder(ev)?.dataset.id ?? null;
    if (!id) {
      const [x, y] = localXY(ev);
      id = pickAt(x, y);
    }
    if (id) opts.onPick(id, ev);
    else opts.onEmptyClick?.(ev);
  });
  container.addEventListener('dblclick', (ev) => {
    const labelId = labelUnder(ev)?.dataset.id ?? null;
    const [x, y] = localXY(ev);
    const id = oneOf(labelId ?? pickAt(x, y));
    if (!id || targeting() || globePick) return;
    if (there.active) { const s = store.get(); there.lookAtBody(id, s.jd, s.ctx); return; }
    if (id === displayedFocus) moveCamera({ recentre: true });
    else store.set({ focus: id, selection: id, multiSelection: [] });
  });
  let lastMove = null;
  container.addEventListener('pointermove', (ev) => {
    if (ev.buttons) { if (tip.hidden === false && !targeting()) showTip(null); return; }
    lastMove = ev;
    const labelEl = labelUnder(ev);
    const [x, y] = localXY(ev);
    if (globePick) {
      const hit = globeHit(ev.clientX, ev.clientY);
      showTip(hit ? `<b>${fmtLatLon(hit)}</b><span class="muted"> · click to choose this place</span><br><span class="muted">${skyThere(hit)}</span>` : '<span class="muted">Move over the world and click a place</span>', x, y);
      return;
    }
    const id = labelEl ? labelEl.dataset.id : pickAt(x, y);
    setHover(id);
    if (opts.onHover?.(id, ev)) return; // the command bar shows its own tooltip while targeting
    if (!id && effectiveToggles().belt) {
      const a = belt.pickAt(x, y);
      showTip(a ? `<b>${escHtml(a.name)}</b><span class="muted"> · a ${a.a.toFixed(3)} AU · H ${a.H.toFixed(1)} · ${escHtml(a.zone)}</span>` : null, x, y);
    } else showTip(null);
  });
  container.addEventListener('pointerleave', () => { setHover(null); showTip(null); lastMove = null; opts.onHover?.(null, null); });
  // (a pan by hand is a choice of where to look: turning and zooming about the same spot are not)
  let targetAtStart = null;
  controls.addEventListener('start', () => { targetAtStart = controls.target.clone(); });
  controls.addEventListener('end', () => {
    const pannedNow = targetAtStart != null && targetAtStart.distanceTo(controls.target) > 1e-6 * camDistance();
    targetAtStart = null;
    store.set({ cameraDistance: savedDistance() });
    if (pannedNow) choseView();
  });

  /**
   * Heliocentric point on the ecliptic plane (z = 0) under the pointer, or null when the ray misses it (looking
   * away from the plane or the hit is farther than 200 AU from the Sun).
   */
  function eclipticPointAt(clientX, clientY) {
    const r = container.getBoundingClientRect();
    const nx = ((clientX - r.left) / width) * 2 - 1, ny = -(((clientY - r.top) / height) * 2 - 1);
    const p = new THREE.Vector3(nx, ny, 0.5).unproject(camera);
    const o = camera.position;
    const d = p.sub(o).normalize();
    const F = lastF;
    if (Math.abs(d.z) < 1e-9) return null;
    const t = (-F[2] - o.z) / d.z;
    if (!(t > 0)) return null;
    const hx = o.x + d.x * t + F[0], hy = o.y + d.y * t + F[1];
    if (Math.hypot(hx, hy) > MAX_POINT_AU) return null;
    return [hx, hy, 0];
  }

  // ---------------------------------------------------------------- picking a place on a world (brief 2.1)
  /** @type {null | {body:string, resolve:(r:{lat:number, lon:number}|null)=>void, prev:Object}} */
  let globePick = null;
  const fmtLatLon = (p) => `${Math.abs(p.lat).toFixed(2)}° ${p.lat >= 0 ? 'N' : 'S'}, ${p.lon.toFixed(2)}° E`;
  /** What stands in the sky of a place under the pointer, in words: "Jupiter 74° up · day there now". */
  const upText = (deg) => (deg >= 0.5 ? `${Math.round(deg)}° up` : deg > -0.5 ? 'on the horizon' : 'below the horizon');
  const skyThere = (hit) => {
    const parts = [];
    if (hit.parent) parts.push(`${escHtml(getBody(hit.parent).name)} ${upText(hit.parentAlt)}`);
    parts.push(hit.sunAlt >= 0 ? 'day there now' : 'night there now');
    return parts.join(' · ');
  };

  /**
   * The place on the world being picked that lies under the pointer: { lat, lon } in degrees (planetocentric
   * latitude, east longitude 0..360), or null when the pointer is off the world. The view ray is intersected with
   * the world's true ellipsoid turned by its rotation at the current date, whatever size it is drawn at.
   */
  function globeHit(clientX, clientY) {
    if (!globePick) return null;
    const s = store.get();
    const b = getBody(globePick.body);
    if (!b) return null;
    const rc = container.getBoundingClientRect();
    const nx = ((clientX - rc.left) / width) * 2 - 1, ny = -(((clientY - rc.top) / height) * 2 - 1);
    const o = camera.position;
    const d = new THREE.Vector3(nx, ny, 0.5).unproject(camera).sub(o).normalize();
    const c = worldPos(globePick.body, s.jd, s.ctx);
    const f = getBodyFrame(globePick.body, s.jd);
    const tri = b.semiAxesKm ?? bodyRadiiKm(globePick.body);
    const radii = (tri && tri[0] > 0 ? tri : [b.radiusKm, b.radiusKm, b.radiusKm]).map((x) => x / AU_KM);
    const dot3 = (a, v) => a[0] * v[0] + a[1] * v[1] + a[2] * v[2];
    const rel = [o.x - (c[0] - lastF[0]), o.y - (c[1] - lastF[1]), o.z - (c[2] - lastF[2])];
    const dv = [d.x, d.y, d.z];
    // the ray in the world's own axes, in units of its radii: the ellipsoid becomes the unit sphere
    const O = [dot3(f.x, rel) / radii[0], dot3(f.y, rel) / radii[1], dot3(f.z, rel) / radii[2]];
    const Dv = [dot3(f.x, dv) / radii[0], dot3(f.y, dv) / radii[1], dot3(f.z, dv) / radii[2]];
    const A = dot3(Dv, Dv), B = 2 * dot3(O, Dv), C = dot3(O, O) - 1;
    const disc = B * B - 4 * A * C;
    if (!(disc >= 0) || !(A > 0)) return null;
    const tHit = (-B - Math.sqrt(disc)) / (2 * A);
    if (!(tHit > 0)) return null;
    const P = [(O[0] + Dv[0] * tHit) * radii[0], (O[1] + Dv[1] * tHit) * radii[1], (O[2] + Dv[2] * tHit) * radii[2]];
    const lat = (Math.asin(Math.max(-1, Math.min(1, P[2] / Math.hypot(P[0], P[1], P[2])))) * 180) / Math.PI;
    const lon = ((((Math.atan2(P[1], P[0]) * 180) / Math.PI) % 360) + 360) % 360;
    // which way is up there (from the centre through the place, ecliptic axes), and what stands how high in its sky
    const pl = Math.hypot(P[0], P[1], P[2]);
    const upDir = [0, 1, 2].map((k) => (f.x[k] * P[0] + f.y[k] * P[1] + f.z[k] * P[2]) / pl);
    const altOf = (id) => {
      const q = worldPos(id, s.jd, s.ctx);
      const v = [q[0] - c[0], q[1] - c[1], q[2] - c[2]];
      return (Math.asin(Math.max(-1, Math.min(1, dot3(upDir, v) / Math.hypot(v[0], v[1], v[2])))) * 180) / Math.PI;
    };
    const parent = b.type === 'moon' && b.parent && getBody(b.parent) ? b.parent : null;
    return { lat, lon, sunAlt: altOf('sun'), parent, parentAlt: parent ? altOf(parent) : null };
  }

  /**
   * Ask the user to click a place on a world. The view flies to its sunlit side in the Scenic look; a click on the
   * world resolves { lat, lon }; cancelGlobePick() (Esc in the interface) resolves null. Either way the view, the
   * look and the selection go back exactly as they were.
   * @param {string} bodyId
   * @returns {Promise<{lat:number, lon:number}|null>}
   */
  function pickOnGlobe(bodyId) {
    if (globePick) finishGlobePick(null);
    const b = getBody(bodyId);
    const s = store.get();
    if (!b || s.beThere) return Promise.resolve(null);
    return new Promise((resolve) => {
      globePick = {
        body: bodyId, resolve,
        // (if the camera is still flying somewhere, "as it was" is where that flight ends, not a point on the way)
        prev: {
          look: s.look, focus: s.focus, selection: s.selection, multiSelection: s.multiSelection, displayedFocus, cameraDistance: s.cameraDistance,
          camPos: transition ? transition.T1.clone().add(transition.dir1.clone().multiplyScalar(transition.d1)) : camera.position.clone(),
          target: transition ? transition.T1.clone() : controls.target.clone(),
        },
      };
      const p = worldPos(bodyId, s.jd, s.ctx);
      const cur = camera.position.clone().sub(controls.target).normalize();
      // The globe is shown evenly lit while a place is picked (scenic/index.js), so any side can be shown. A moon is
      // shown from the side that faces its planet, because whether the planet hangs in the sky is the first thing
      // that matters about a place on a moon; any other world from its sunlit side. Either way the view is kept a
      // little to the side the camera was on.
      const parent = b.type === 'moon' && b.parent && getBody(b.parent) ? worldPos(b.parent, s.jd, s.ctx) : null;
      const toward = parent ? new THREE.Vector3(parent[0] - p[0], parent[1] - p[1], parent[2] - p[2]) : new THREE.Vector3(-p[0], -p[1], -p[2]);
      const dir = toward.normalize().multiplyScalar(0.85).add(cur.multiplyScalar(0.15)).normalize();
      store.set({ globePick: { body: bodyId }, look: 'scenic', selection: null, multiSelection: [], command: null });
      moveCamera({ id: bodyId, distance: (b.radiusKm / AU_KM) * 3.2, dir, recentre: true });
    });
  }

  function finishGlobePick(result) {
    const g = globePick;
    if (!g) return;
    globePick = null;
    showTip(null);
    transition = null;
    displayedFocus = g.prev.displayedFocus;
    camera.position.copy(g.prev.camPos);
    controls.target.copy(g.prev.target);
    // (also the zoom remembered for next time: the picker's own close-up must not become it)
    store.set({ globePick: null, look: g.prev.look, focus: g.prev.focus, selection: g.prev.selection, multiSelection: g.prev.multiSelection, cameraDistance: g.prev.cameraDistance });
    invalidate(3);
    g.resolve(result);
  }

  // ---------------------------------------------------------------- label declutter
  function declutter(items, scenicLook = false) {
    const cands = items.filter((it) => it.label);
    cands.sort((a, b) => b.priority - a.priority);
    const placed = [];
    // Scenic look: worlds are drawn at true size, so one can hide another. A name floating over the Moon's disc for a
    // planet that is really behind it reads as a mark on the Moon: hide the names of things behind a disc.
    const discs = scenicLook ? items.filter((d) => d.kind === 'body' && d.visible && !d.behind && d.r >= 6 && d.camDist > 0) : [];
    for (const it of cands) {
      // where the name's text begins and its middle (it is written to the right of its mark)
      const x0 = it.kind === 'grid' ? it.x : it.x + Math.min(it.r, 400) + 4;
      const xm = x0 + 0.5 * (it.labelW || 0);
      // on screen: the text itself must begin inside the view (a mark just off the left edge used to leave the tail
      // of its name, a stray letter or two, at the edge)
      let show = it.wantLabel && !it.behind && x0 > -2 && it.x < width + 50 && it.y > -20 && it.y < height + 20;
      if (show && scenicLook) {
        // a world so large in the view that its own name would be written across its face needs no name
        if (it.kind === 'body' && it.r > 400) show = false;
        // the name of something behind a nearer world: hidden when its mark, or the middle of its text, lies on
        // that world's disc (the mark of a far thing can sit just off the limb with its name across the face)
        for (const d of discs) {
          if (!show || d === it || !(it.camDist > 0) || !(d.camDist < it.camDist)) continue;
          if (Math.hypot(it.x - d.x, it.y - d.y) < d.r - 1 || Math.hypot(xm - d.x, it.y - d.y) < d.r - 1) show = false;
        }
      }
      if (show) {
        const rect = [x0, it.y - 8, x0 + it.labelW, it.y + 8];
        for (const p of placed) {
          if (rect[0] < p[2] && rect[2] > p[0] && rect[1] < p[3] && rect[3] > p[1]) { show = false; break; }
        }
        if (show) placed.push(rect);
      }
      it.label.visible = !!show; // never undefined: the label layer hides only what is exactly false
    }
  }

  // ---------------------------------------------------------------- loop
  let lastT = performance.now();
  let selectedLabelId = null;
  const infoListeners = new Set();

  // Anything the user does may change the picture in ways the store does not see (a chip that keeps its own state,
  // a tooltip-driven preview): owe a few frames after every interaction. Cheap, and it makes missed redraws impossible.
  for (const type of ['pointerdown', 'pointerup', 'keydown', 'keyup', 'click', 'input', 'change', 'wheel']) {
    document.addEventListener(type, () => invalidate(3), { capture: true, passive: true });
  }
  const perf = { rendered: 0, skipped: 0, lastRenderT: 0, wasRendered: false, heartbeatT: 0 };

  /** True while a picture is being drawn at another size: the ordinary frames wait. */
  let capturing = false;

  function frame() {
    if (capturing) { requestAnimationFrame(frame); return; }
    const now = performance.now();
    const dt = (now - lastT) / 1000;
    lastT = now;
    tick(dt);
    const s = store.get();
    // keep the camera outside the focused body
    const fb = getBody(displayedFocus);
    // (30 km at the nearest for anything else. A followed world can be approached to just above its ground, however
    // small it is: Itokawa is 330 m across, and from 30 km it was a 3-pixel dot that a place had to be clicked on.
    // Small worlds are lumpy, so the camera stays a little further out in proportion.)
    const fbR = fb ? fb.radiusKm / AU_KM : 0;
    // (measured from the longest axis of a world that is not round: Haumea's is half as long again as its mean
    // radius, and the camera stopped inside it)
    const tri = fb ? (fb.semiAxesKm ?? bodyRadiiKm(displayedFocus)) : null;
    const longR = tri && tri[0] > 0 ? Math.max(tri[0], tri[1], tri[2]) / AU_KM : fbR;
    const outside = fb ? Math.max(longR * 1.15, fbR * (fb.radiusKm < 200 ? 1.6 : 1.15), 1e-10) : 2e-7;
    // (That limit keeps the camera out of the world it turns about. When the view has been moved well away from the
    // followed world, it turns about a point in space and the limit has nothing to keep it out of: the camera stays
    // where it was after the thing it followed was deleted, 9,000 km from that spot, and is not pushed out to the
    // Sun's radius from it.)
    // (And when the view has been moved a little away, to a spot on or near the world, as it is after a base that
    // was followed is deleted: the camera is not pushed out from where it stands; it only cannot come closer.)
    const off = controls.target.length();
    controls.minDistance = fb && off > 4 * outside ? 2e-7 : off > 0 ? Math.min(outside, Math.max(camDistance(), 2e-7)) : outside;
    const near = fb && fbR * 0.1 < 1e-7 ? Math.max(fbR * 0.1, 1e-11) : 1e-7;
    if (!there.active && camera.near !== near) { camera.near = near; camera.updateProjectionMatrix(); }
    // drag inertia and wheel zoom are applied here; true while the camera is still moving
    const moved = transition ? true : (there.active ? false : controls.update());
    // a safety frame once a second, in case something changed the picture without telling anyone
    if (now - perf.heartbeatT > 1000) { perf.heartbeatT = now; invalidate(1); }
    if (!(s.playing || moved || dirty > 0 || scenic.busy())) {
      perf.skipped++;
      perf.wasRendered = false;
      requestAnimationFrame(frame);
      return;
    }
    if (dirty > 0) dirty--;
    applyQuality(s);
    if (s.look === 'scenic' && s.quality === 'auto' && governor.sample(now - perf.lastRenderT, perf.wasRendered)) applyQuality(s);
    perf.lastRenderT = now;
    perf.wasRendered = true;
    perf.rendered++;
    draw(now, s, false);
    requestAnimationFrame(frame);
  }

  // A graphics reset (a driver restart, the computer waking up) empties every map held on the card, and the pictures
  // they were made from are no longer kept: forget them, so that each is read from disk again as it is needed.
  renderer.domElement.addEventListener('webglcontextrestored', () => { scenic.maps.dispose(); invalidate(10); });

  /**
   * Draw one frame of the state `s`. `picture`: the frame is for a saved picture, so nothing of the interface is
   * drawn into it (no selection rings, no markers of the user's objects, no labels).
   */
  function draw(now, s, picture) {
    const { jd, ctx } = s;
    // "View from here": the observer is the origin and the camera is placed and turned by beThere.js
    const bt = there.frame(s);
    if (bt?.failed) { opts.onBeThereFailed?.(bt.failed); exitBeThere(); }
    const obs = bt?.obs ?? null;
    updatePxPerRad();

    // camera transition (focus offset tween + distance/direction tween + pan offset back to the focus)
    const moving = !!transition;
    let F;
    if (obs) {
      F = obs.pos;
    } else if (transition) {
      const u = transition.dur > 0 ? (now - transition.t0) / (transition.dur * 1000) : 1;
      const e = easeOut(u);
      const to = placeOf(transition.toId, jd, ctx) ?? lastF;
      F = [0, 1, 2].map((k) => transition.fromPos[k] + (to[k] - transition.fromPos[k]) * e);
      const d = Math.exp(Math.log(transition.d0) + (Math.log(transition.d1) - Math.log(transition.d0)) * e);
      const dir = transition.dir0.clone().lerp(transition.dir1, e).normalize();
      controls.target.copy(transition.T0).lerp(transition.T1, e);
      camera.position.copy(controls.target).add(dir.multiplyScalar(d));
      if (u >= 1) { transition = null; store.set({ cameraDistance: savedDistance() }); }
    } else {
      // (something followed that has no place just now, set aside or gone, is not at the centre of the Sun: the
      // view stays where it was)
      F = placeOf(displayedFocus, jd, ctx) ?? lastF;
    }
    if (!obs && !transition) {
      // The camera never goes inside a world. For a followed natural body the controls' nearest distance does that;
      // a followed base, station or parked ship has its own world beside or beneath it, and zooming in on it would
      // carry the camera through the ground into a black screen. Hold it outside.
      const host = hostBodyOf(displayedFocus, jd, ctx);
      if (host) {
        const hp = worldPos(host.id, jd, ctx);
        const off = camera.position.clone().sub(tmpV.set(hp[0] - F[0], hp[1] - F[1], hp[2] - F[2]));
        const minR = (host.radiusKm / AU_KM) * 1.15;
        if (off.lengthSq() < minR * minR) {
          if (!(off.lengthSq() > 0)) off.copy(camera.up);
          camera.position.copy(tmpV).add(off.setLength(minR));
          camera.lookAt(controls.target);
        }
      }
    }
    if (!obs) {
      lastF = F;
      // During a camera move the tween placed the camera: aim it at the target. On the move's last frame the tween
      // has just ended, so let the controls aim it (they were skipped at the top of this frame); otherwise that one
      // frame would be drawn with the old orientation.
      if (transition) camera.lookAt(controls.target);
      else if (moving) controls.update();
    }
    camera.updateMatrixWorld();

    sunLight.position.set(-F[0], -F[1], -F[2]);
    const eff = effectiveToggles(s);
    let hidden = hiddenSetOf(s);
    // the thing the view is from is not drawn in its own sky; a saved picture carries none of the user's markers
    const groups = groupsOf(s).at(jd);
    if (obs && s.beThere?.spec.kind === 'object') hidden = new Set(hidden).add(s.beThere.spec.id).add(groups.carrierOf(s.beThere.spec.id));
    if (picture) hidden = new Set([...hidden, ...s.objects.map((o) => o.id)]);
    // a place cannot be clicked on a world that is not drawn: while one is asked for, that world (and the planet of a
    // moon, which hides its moons with it) is shown whatever its eye icon says
    if (globePick && (hidden.has(globePick.body) || hidden.has(getBody(globePick.body)?.parent))) {
      hidden = new Set(hidden);
      hidden.delete(globePick.body);
      hidden.delete(getBody(globePick.body)?.parent);
    }
    const fc = {
      jd, F, ctx, camera, camPos: camera.position, camDistance: obs ? 1e-9 : camDistance(), pxPerRad, width, height, markerPx: s.markerPx,
      // from a place there are no orbit lines, grids or belt clouds in the sky
      toggles: obs ? { ...eff, orbits: false, grid: false, belt: false, kirkwood: false, beltMean: false } : eff,
      look: s.look, sunlight: s.sunlight, quality: s.quality, venusRadar: s.venusRadar,
      /** the world a place is being picked on (the globe picker), or null: it is drawn evenly lit meanwhile */
      globePick: globePick?.body ?? null,
      // the Scenic look draws the Sun itself (src/scene/scenic/sun.js): bodies.js hides its marker sphere and glow
      scenicSun: true,
      /** "View from here": the observer's state (src/sim/observer.js) and the options, or null */
      beThere: obs ? { obs, onSurface: obs.kind === 'surface', clearHaze: !!s.beThere?.clearHaze, showStars: !!s.beThere?.showStars, fovDeg: camera.fov } : null,
      // (no measuring line across the sky of a place: it comes back on leaving)
      selection: s.selection, focus: displayedFocus, measure: obs ? null : s.measure, items: [], screen: new Map(), project,
      hidden, playing: s.playing, rate: s.rate,
      /** who is in which fleet and faction on this date, the factions, the filter, and whether there is so much that lines are kept to the trips of the moment */
      groups, factions: s.factions, filter: picture ? null : filterOf(s), many: s.objects.length > MANY,
    };
    // the worlds the user's own objects are at, for the Scenic look (bodies.js keeps them in view)
    if (s.look === 'scenic' && eff.custom) {
      fc.hostIds = new Set();
      for (const o of s.objects) {
        if (hidden.has(o.id) || groups.fleetOf(o.id) || !existsAt(o, jd) || (fc.filter && !fc.filter.object(o.id))) continue;
        const m = o.motion || {};
        const ref = m.kind === 'colocated' || m.kind === 'orbit' ? m.parent : m.kind === 'lagrange' ? m.secondary : m.kind === 'route' ? routeAnchor(o, jd, ctx) : null;
        if (ref && hasBody(ref)) fc.hostIds.add(ref);
      }
    }
    starfield.update(fc);
    grid.update(fc);
    belt.update(fc);
    bodies.update(fc);
    scenic.update(fc);
    scene.background = BG[s.look] ?? BG.chart;
    custom.update(fc);
    measure.update(fc);
    preview.update(fc);


    // under an opaque sky (Venus, Titan with the haze as it is) nothing in the sky can be seen, so nothing is named
    if (obs && fc.beThere.onSurface && !fc.beThere.clearHaze && scenic.ground.info()?.sky === 'opaque') {
      for (const it of fc.items) it.wantLabel = false;
    }
    // From a place, a name is for something the eye could find. A world too faint to see (Sedna, Eris and the like
    // were named in every sky, in broad daylight too) gets no name unless it is the thing selected; by day under a
    // bright sky only what shows a disc, or outshines Venus, keeps one. And a world that shows a disc is named
    // before the user's markers beside it (the Moon, 60 degrees wide, went unnamed next to a station's name).
    if (obs) {
      const day = fc.beThere.onSurface && !fc.beThere.showStars && (scenic.ground.skyDim?.() ?? 0) > 0.5;
      for (const it of fc.items) {
        if (it.kind !== 'body') continue;
        const si = scenic.items.get(it.id);
        if (!si) continue;
        if (si.disc && it.r >= 3) { it.priority += 700; continue; }
        if (it.id === s.selection || si.disc) continue;
        // (by day: brighter than magnitude -5, the limit the sky list uses for "lost in the daylight")
        if (!(si.mag != null && si.mag <= (day ? -5 : 6.5))) it.wantLabel = false;
      }
    }
    // from a place on or above a world, names of things below its horizon are not shown
    if (obs?.host) {
      const up = obs.axes.up, lim = Math.sin(((-obs.dipDeg - 0.2) * Math.PI) / 180);
      for (const it of fc.items) {
        const r = it.rel;
        if (!r) continue;
        const d = Math.hypot(r[0], r[1], r[2]);
        if (d > 0 && (r[0] * up[0] + r[1] * up[1] + r[2] * up[2]) / d < lim) it.wantLabel = false;
      }
    }

    // selection ring (+ yellow rings for the other ships of a multi-selection)
    const sel = s.selection && fc.screen.get(s.selection);
    selRing.visible = !!(sel && sel.visible && !sel.behind && sel.r < 40); // large discs need no ring
    if (selRing.visible) {
      selRing.position.set(sel.rel[0], sel.rel[1], sel.rel[2]);
      selRing.scale.setScalar(Math.max(20, 2 * Math.min(sel.r, 2000) + 12) / pxPerRad);
    }
    const extra = s.multiSelection;
    while (multiRings.length < extra.length) {
      const r = new THREE.Sprite(new THREE.SpriteMaterial({ map: multiTex, depthTest: false, depthWrite: false, transparent: true, sizeAttenuation: false }));
      r.renderOrder = 20; r.frustumCulled = false; scene.add(r); multiRings.push(r);
    }
    multiRings.forEach((r, k) => {
      const it = k < extra.length ? fc.screen.get(extra[k]) : null;
      r.visible = !!(it && it.visible && !it.behind);
      if (r.visible) { r.position.set(it.rel[0], it.rel[1], it.rel[2]); r.scale.setScalar(20 / pxPerRad); }
    });
    const selKey = `${selectedIds(s).join(',')}|${groups.epoch}`;
    if (selectedLabelId !== selKey) {
      const set = new Set(selectedIds(s).map(groups.carrierOf));
      for (const it of fc.items) if (it.labelEl) it.labelEl.classList.toggle('selected', set.has(it.id));
      selectedLabelId = selKey;
    }

    if (picture) { selRing.visible = false; for (const r of multiRings) r.visible = false; }
    declutter(fc.items, s.look === 'scenic');
    renderer.render(scene, camera);
    if (picture) return;
    labelRenderer.render(scene, camera);
    lastItems = fc.items;
    const panned = controls.target.lengthSq() > 0 && !transition && !obs;
    for (const fn of infoListeners) fn({ distance: camDistance(), focus: displayedFocus, jd, panned, F, beThere: !!obs });
  }

  /**
   * A PNG of the 3D view alone, at any size up to 3840 x 2160 (brief 2.6 "Save picture"): the view is drawn once
   * more at that size, without labels, selection rings or the markers of the user's objects.
   * @param {{width?:number, height?:number}} [size] default: the view's own size
   * @returns {Promise<Blob>}
   */
  async function savePicture({ width: w, height: h } = {}) {
    const W = Math.round(Math.min(3840, Math.max(16, Number(w) || width)));
    const H = Math.round(Math.min(2160, Math.max(16, Number(h) || height)));
    const keep = { width, height, ratio: renderer.getPixelRatio() };
    capturing = true;
    try {
      // The picture is the view as it is on screen, enlarged or reduced: the same height in screen pixels, drawn at
      // more (or fewer) picture pixels for each. Stars, far worlds and the Sun's glare are sized in screen pixels,
      // so they keep their look at any size (at one picture pixel per star a 4K sky came out nearly empty).
      const ratio = H / keep.height;
      renderer.setPixelRatio(ratio);
      width = (W + 0.5) / ratio; height = (H + 0.5) / ratio; // the canvas is floor(size x ratio): exactly W x H
      renderer.setSize(width, height, false);
      camera.aspect = W / H;
      camera.updateProjectionMatrix();
      // a larger picture may call for sharper maps: draw, and wait for them (three seconds at most)
      const t0 = performance.now();
      for (;;) {
        draw(performance.now(), store.get(), true);
        if (!scenic.busy() || performance.now() - t0 > 3000) break;
        await new Promise((r) => setTimeout(r, 120));
      }
      draw(performance.now(), store.get(), true);
      // the canvas must be read in the same task as the draw that filled it
      const blob = await new Promise((res) => renderer.domElement.toBlob(res, 'image/png'));
      if (!blob) throw new Error('The picture could not be made.');
      return blob;
    } finally {
      width = keep.width; height = keep.height;
      renderer.setPixelRatio(keep.ratio);
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      updatePxPerRad();
      capturing = false;
      invalidate(3);
    }
  }

  // initial sync & start
  custom.sync(store.get().objects, store.get().ctx);
  const initDist = openingDistance(store.get());
  camera.position.setLength(initDist);
  requestAnimationFrame(frame);

  return {
    setView,
    moveCamera,
    /** Bring the pan offset back to the focused object. */
    recentre() { moveCamera({ recentre: true }); choseView(); },
    /** Subscribe to per-frame camera info ({distance, focus, jd, panned, F}). */
    onFrame(fn) { infoListeners.add(fn); return () => infoListeners.delete(fn); },
    /** Re-sync custom-object visuals (e.g. after a bulk import). */
    syncCustom() { const s = store.get(); custom.sync(s.objects, s.ctx); invalidate(); },
    /** Redraw route paths whose N-body trajectories have arrived since they were built. */
    refreshPaths() { custom.refreshPaths(store.get().ctx); invalidate(); },
    /** Command preview: heliocentric polylines and an optional target marker (see preview.js). */
    setPreview(p) { preview.set(p); invalidate(); },
    showTip,
    eclipticPointAt,
    /** Re-run hover handling for the last pointer position (e.g. when targeting starts). */
    rehover() { if (lastMove) container.dispatchEvent(new PointerEvent('pointermove', lastMove)); },
    isVisibleAt(id) { const it = lastItems.find((i) => i.id === id); return !!it?.visible; },
    beltCount: () => belt.count(),
    get camera() { return camera; },
    /** The three.js scene (for the tests: which lines and bodies are actually drawn). */
    get scene() { return scene; },
    /** "View from here" (brief stage 2): where the view is from and where it looks; see beThere.js. */
    beThere: {
      get active() { return there.active; },
      /** null, or { obs, azDeg, altDeg, fovDeg, sky: 'air'|'opaque'|'none', groundIllustrative, groundNote } */
      info() {
        const i = there.info();
        if (!i) return null;
        const g = i.obs.kind === 'surface' ? scenic.ground?.info?.() ?? null : null;
        return { ...i, sky: g?.sky ?? 'none', groundIllustrative: i.obs.kind === 'surface', groundNote: g?.note ?? '' };
      },
      lookAt: (azDeg, altDeg) => there.lookAt(azDeg, altDeg),
      lookAtBody: (id) => { const s = store.get(); return there.lookAtBody(id, s.jd, s.ctx); },
      setFov: (deg) => there.setFov(deg),
    },
    pickOnGlobe,
    /** End a globe pick in progress: its promise resolves null. */
    cancelGlobePick: () => finishGlobePick(null),
    savePicture,
    /** The Scenic look's module (maps, plugins, debug read-outs). */
    get scenic() { return scenic; },
    get renderer() { return renderer; },
    /** Ask for the view to be redrawn (it is only redrawn when something changes). */
    invalidate,
    /** Frames drawn and skipped so far, the average frame time while drawing, the graphics card and the quality in use. */
    perf: () => ({ rendered: perf.rendered, skipped: perf.skipped, frameMs: governor.frameMs, gpu: gpuName, quality: appliedQuality.split('|')[1], autoPick: pickQuality(gpuName) }),
    get controls() { return controls; },
    get items() { return lastItems; },
    /** What the folded lines at a world stand for ([{ faction, ids }]), or null: see customObjects.js. */
    pileAt: (world) => custom.rowsAt(world),
    existsAt,
    _debug: { custom, bodies, scene, belt, controls },
    hasBody,
  };
}

function escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
