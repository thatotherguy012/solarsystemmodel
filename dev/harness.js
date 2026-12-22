// Development harness for the scenic modules: a bare three.js page set up exactly like the app's renderer
// (logarithmic depth buffer, no renderer tone mapping, sRGB output, scene unit = AU, z = ecliptic north), so a
// module can be built and looked at on its own, without the rest of the app.
//
//   import { createHarness } from './harness.js';
//   const h = createHarness({ distance: 0.001 });        // camera distance from the origin, AU
//   h.scene.add(myObject);
//   h.onFrame((t) => { /* update uniforms */ });
//   h.ready();                                            // tells scripts/dev/screenshot.mjs --raw the page is drawn
//
// Open a demo with the dev server:  http://localhost:5173/dev/<name>.html
// Screenshot:  node scripts/dev/screenshot.mjs --raw --gpu --target http://localhost:5173/dev/<name>.html --out <png>
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export function createHarness({ distance = 0.001, fov = 50, background = '#000000', dir = [0, -1, 0.35] } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  document.body.style.margin = '0';
  document.body.style.background = '#000';
  document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(background);
  const camera = new THREE.PerspectiveCamera(fov, 1, 1e-7, 1e7);
  camera.up.set(0, 0, 1);
  const d = new THREE.Vector3(...dir).normalize().multiplyScalar(distance);
  camera.position.copy(d);
  camera.lookAt(0, 0, 0);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.zoomSpeed = 2.2;
  controls.minDistance = 2e-7;
  const frameFns = [];
  let width = 1, height = 1;
  function resize() {
    width = window.innerWidth; height = window.innerHeight;
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);
  resize();
  let frames = 0, isReady = false;
  function loop(t) {
    controls.update();
    camera.updateMatrixWorld();
    for (const fn of frameFns) fn(t / 1000);
    renderer.render(scene, camera);
    frames++;
    if (isReady && frames > 3) window.__ready = true;
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
  return {
    THREE, renderer, scene, camera, controls,
    /** pixels per radian at the screen centre (the app's fc.pxPerRad) */
    get pxPerRad() { return (height / 2) / Math.tan((fov * Math.PI) / 360); },
    get width() { return width; }, get height() { return height; },
    onFrame(fn) { frameFns.push(fn); },
    /** call when everything is set up; window.__ready turns true a few frames later */
    ready() { isReady = true; frames = 0; },
  };
}
