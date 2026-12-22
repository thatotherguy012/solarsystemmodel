// three.js setup, render loop, focus-relative origin, camera views/transitions, panning, picking, label declutter. §6.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { AU_KM } from '../astro/constants.js';
import { store, hiddenSetOf, selectedIds, effectiveToggles } from '../sim/store.js';
import { tick } from '../sim/clock.js';
import { getBody, hasBody } from '../sim/ephemeris.js';
import { positionOf, routePhase, existsAt } from '../sim/custom.js';
import { createBodies, largestMoonOrbitAu } from './bodies.js';
import { createScenic } from './scenic/index.js';
import { QUALITY, pickQuality, createQualityGovernor } from './scenic/quality.js';
import { createCustomObjects } from './customObjects.js';
import { createGrid } from './grid.js';
import { createStarfield } from './starfield.js';
import { createMeasure } from './measure.js';
import { createBelt } from './belt.js';
import { createPreview } from './preview.js';
import { ringTexture, easeOut } from './util.js';

const FOV = 50;
const TRANSITION_S = 0.6;
const PICK_PX = 14;
const DRAG_PX = 5;
/** Farthest point (AU from the Sun) accepted as a click target on the ecliptic plane. */
const MAX_POINT_AU = 200;

/**
 * Camera distance (AU) to use when focusing an object (§6): max(6 R, 2.5 × largest moon orbit, 1e-5 AU),
 * with sensible choices for the Sun and custom objects.
 */
export function focusDistanceFor(id, jd, ctx, depth = 0) {
  if (id === 'sun') return 3.5;
  const b = getBody(id);
  if (b) return Math.max(6 * (b.radiusKm / AU_KM), 2.5 * largestMoonOrbitAu(id), 1e-5);
  const o = ctx.byId.get(id);
  if (!o || depth > 3) return 0.02;
  const m = o.motion || {};
  switch (m.kind) {
    case 'orbit': return Math.max(2.5 * (m.aKm / AU_KM) * (1 + (m.e || 0)), 1e-5);
    case 'colocated': return focusDistanceFor(m.parent, jd, ctx, depth + 1);
    case 'lagrange': {
      const p = positionOf(o.id, jd, ctx), s = positionOf(m.secondary, jd, ctx);
      return p && s ? Math.max(2.5 * Math.hypot(p[0] - s[0], p[1] - s[1], p[2] - s[2]), 1e-5) : 0.02;
    }
    case 'route': {
      const ph = routePhase(m, jd);
      if (ph.kind !== 'transit' && ph.stop != null && m.stops[ph.stop]?.ref) return focusDistanceFor(m.stops[ph.stop].ref, jd, ctx, depth + 1);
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
    pxPerRad = (height / 2) / Math.tan((FOV * Math.PI) / 360);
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

  /** Distance from the camera to the orbit target (the zoom level). */
  const camDistance = () => camera.position.distanceTo(controls.target);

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
    transition = {
      fromPos: lastF.slice(), toId, t0: performance.now(), d0, d1: distance ?? d0,
      dir0, dir1: dir ? dir.clone().normalize() : dir0.clone(), dur: animate ? TRANSITION_S : 0,
      T0: controls.target.clone(), T1: resetPan ? new THREE.Vector3() : controls.target.clone(),
    };
    displayedFocus = toId;
    if (id && s.focus !== id) store.set({ focus: id });
  }

  store.subscribe((s, changed) => {
    invalidate();
    if (changed.includes('focus') && s.focus !== displayedFocus) {
      moveCamera({ id: s.focus, distance: focusDistanceFor(s.focus, s.jd, s.ctx) });
    }
    if (changed.includes('objects') || changed.includes('ctx')) custom.sync(s.objects, s.ctx);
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
      case 'inner': moveCamera({ id: 'sun', distance: 3.5, dir: dirFor(35, cur), recentre: true }); break;
      case 'belt': moveCamera({ id: 'sun', distance: 13, dir: new THREE.Vector3(0, -1e-4, 1), recentre: true }); break;
      case 'outer': moveCamera({ id: 'sun', distance: 45, dir: dirFor(35, cur), recentre: true }); break;
      case 'kuiper': moveCamera({ id: 'sun', distance: 110, dir: dirFor(35, cur), recentre: true }); break;
      case 'frame': {
        const id = s.selection ?? s.focus;
        moveCamera({ id, distance: focusDistanceFor(id, s.jd, s.ctx), recentre: true });
        break;
      }
      case 'recentre': moveCamera({ recentre: true }); break;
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
    tip.style.left = `${Math.min(Math.max(4, x + 14), width - w - 4)}px`;
    tip.style.top = `${Math.min(Math.max(4, y + 16), height - h - 4)}px`;
  }

  const localXY = (ev) => { const r = container.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; };

  let down = null;
  container.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    // Remember a label under the pointer now: OrbitControls captures the pointer, so pointerup targets the container.
    down = { x: ev.clientX, y: ev.clientY, labelId: ev.target.closest?.('.label[data-id]')?.dataset.id ?? null };
  });
  container.addEventListener('pointerup', (ev) => {
    if (!down || ev.button !== 0) return;
    const moved = Math.hypot(ev.clientX - down.x, ev.clientY - down.y);
    const labelId = down.labelId;
    down = null;
    if (moved > DRAG_PX) return;
    let id = labelId ?? ev.target.closest?.('.label[data-id]')?.dataset.id ?? null;
    if (!id) {
      const [x, y] = localXY(ev);
      id = pickAt(x, y);
    }
    if (id) opts.onPick(id, ev);
    else opts.onEmptyClick?.(ev);
  });
  container.addEventListener('dblclick', (ev) => {
    const labelId = ev.target.closest?.('.label[data-id]')?.dataset.id ?? null;
    const [x, y] = localXY(ev);
    const id = labelId ?? pickAt(x, y);
    if (!id || targeting()) return;
    if (id === displayedFocus) moveCamera({ recentre: true });
    else store.set({ focus: id, selection: id, multiSelection: [] });
  });
  let lastMove = null;
  container.addEventListener('pointermove', (ev) => {
    if (ev.buttons) { if (tip.hidden === false && !targeting()) showTip(null); return; }
    lastMove = ev;
    const labelEl = ev.target.closest?.('.label[data-id]');
    const [x, y] = localXY(ev);
    const id = labelEl ? labelEl.dataset.id : pickAt(x, y);
    setHover(id);
    if (opts.onHover?.(id, ev)) return; // the command bar shows its own tooltip while targeting
    if (!id && effectiveToggles().belt) {
      const a = belt.pickAt(x, y);
      showTip(a ? `<b>${escHtml(a.name)}</b><span class="muted"> · a ${a.a.toFixed(3)} AU · H ${a.H.toFixed(1)} · ${escHtml(a.zone)}</span>` : null, x, y);
    } else showTip(null);
  });
  container.addEventListener('pointerleave', () => { setHover(null); showTip(null); lastMove = null; opts.onHover?.(null, null); });
  controls.addEventListener('end', () => store.set({ cameraDistance: camDistance() }));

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

  // ---------------------------------------------------------------- label declutter
  function declutter(items, scenicLook = false) {
    const cands = items.filter((it) => it.label);
    cands.sort((a, b) => b.priority - a.priority);
    const placed = [];
    // Scenic look: worlds are drawn at true size, so one can hide another. A name floating over the Moon's disc for a
    // planet that is really behind it reads as a mark on the Moon: hide the names of things behind a disc.
    const discs = scenicLook ? items.filter((d) => d.kind === 'body' && d.visible && !d.behind && d.r >= 6 && d.camDist > 0) : [];
    for (const it of cands) {
      let show = it.wantLabel && !it.behind && it.x > -200 && it.x < width + 50 && it.y > -20 && it.y < height + 20;
      if (show && discs.length && it.camDist > 0) {
        for (const d of discs) {
          if (d !== it && d.id !== it.anchorId && d.camDist < it.camDist && Math.hypot(it.x - d.x, it.y - d.y) < d.r - 1) { show = false; break; }
        }
      }
      if (show) {
        const x0 = it.kind === 'grid' ? it.x : it.x + Math.min(it.r, 400) + 4;
        const rect = [x0, it.y - 8, x0 + it.labelW, it.y + 8];
        for (const p of placed) {
          if (rect[0] < p[2] && rect[2] > p[0] && rect[1] < p[3] && rect[3] > p[1]) { show = false; break; }
        }
        if (show) placed.push(rect);
      }
      it.label.visible = show;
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

  function frame() {
    const now = performance.now();
    const dt = (now - lastT) / 1000;
    lastT = now;
    tick(dt);
    const s = store.get();
    const { jd, ctx } = s;
    // keep the camera outside the focused body
    const fb = getBody(displayedFocus);
    controls.minDistance = Math.max(2e-7, fb ? (fb.radiusKm / AU_KM) * 1.15 : 2e-7);
    // drag inertia and wheel zoom are applied here; true while the camera is still moving
    const moved = transition ? true : controls.update();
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

    // camera transition (focus offset tween + distance/direction tween + pan offset back to the focus)
    const moving = !!transition;
    let F;
    if (transition) {
      const u = transition.dur > 0 ? (now - transition.t0) / (transition.dur * 1000) : 1;
      const e = easeOut(u);
      const to = worldPos(transition.toId, jd, ctx);
      F = [0, 1, 2].map((k) => transition.fromPos[k] + (to[k] - transition.fromPos[k]) * e);
      const d = Math.exp(Math.log(transition.d0) + (Math.log(transition.d1) - Math.log(transition.d0)) * e);
      const dir = transition.dir0.clone().lerp(transition.dir1, e).normalize();
      controls.target.copy(transition.T0).lerp(transition.T1, e);
      camera.position.copy(controls.target).add(dir.multiplyScalar(d));
      if (u >= 1) { transition = null; store.set({ cameraDistance: d }); }
    } else {
      F = worldPos(displayedFocus, jd, ctx);
    }
    lastF = F;
    // During a camera move the tween placed the camera: aim it at the target. On the move's last frame the tween has
    // just ended, so let the controls aim it (they were skipped at the top of this frame); otherwise that one frame
    // would be drawn with the old orientation.
    if (transition) camera.lookAt(controls.target);
    else if (moving) controls.update();
    camera.updateMatrixWorld();

    sunLight.position.set(-F[0], -F[1], -F[2]);
    const fc = {
      jd, F, ctx, camera, camPos: camera.position, camDistance: camDistance(), pxPerRad, width, height, toggles: effectiveToggles(s), markerPx: s.markerPx,
      look: s.look, sunlight: s.sunlight, quality: s.quality, venusRadar: s.venusRadar,
      // the Scenic look draws the Sun itself (src/scene/scenic/sun.js): bodies.js hides its marker sphere and glow
      scenicSun: true,
      selection: s.selection, focus: displayedFocus, measure: s.measure, items: [], screen: new Map(), project,
      hidden: hiddenSetOf(s), playing: s.playing, rate: s.rate,
    };
    starfield.update(fc);
    grid.update(fc);
    belt.update(fc);
    bodies.update(fc);
    scenic.update(fc);
    scene.background = BG[s.look] ?? BG.chart;
    custom.update(fc);
    measure.update(fc);
    preview.update(fc);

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
    const selKey = selectedIds(s).join(',');
    if (selectedLabelId !== selKey) {
      const set = new Set(selectedIds(s));
      for (const it of fc.items) if (it.labelEl) it.labelEl.classList.toggle('selected', set.has(it.id));
      selectedLabelId = selKey;
    }

    declutter(fc.items, s.look === 'scenic');
    renderer.render(scene, camera);
    labelRenderer.render(scene, camera);
    lastItems = fc.items;
    const panned = controls.target.lengthSq() > 0 && !transition;
    for (const fn of infoListeners) fn({ distance: camDistance(), focus: displayedFocus, jd, panned, F });
    requestAnimationFrame(frame);
  }

  // initial sync & start
  custom.sync(store.get().objects, store.get().ctx);
  const initDist = store.get().cameraDistance ?? focusDistanceFor(displayedFocus, store.get().jd, store.get().ctx);
  camera.position.setLength(initDist);
  requestAnimationFrame(frame);

  return {
    setView,
    moveCamera,
    /** Bring the pan offset back to the focused object. */
    recentre() { moveCamera({ recentre: true }); },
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
    /** The Scenic look's module (maps, plugins, debug read-outs). */
    get scenic() { return scenic; },
    get renderer() { return renderer; },
    /** Ask for the view to be redrawn (it is only redrawn when something changes). */
    invalidate,
    /** Frames drawn and skipped so far, the average frame time while drawing, the graphics card and the quality in use. */
    perf: () => ({ rendered: perf.rendered, skipped: perf.skipped, frameMs: governor.frameMs, gpu: gpuName, quality: appliedQuality.split('|')[1], autoPick: pickQuality(gpuName) }),
    get controls() { return controls; },
    get items() { return lastItems; },
    existsAt,
    _debug: { custom, bodies, scene, belt, controls },
    hasBody,
  };
}

function escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
