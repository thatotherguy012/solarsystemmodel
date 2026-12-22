// "View from here" (brief stage 2), the view itself: the observer at the origin, looking around, leaving, the globe
// picker and the saved picture. The interface on top of it is tested in be-there.spec.js.
import { test, expect, state, lookAtSurface, settle } from './helpers.js';
import { civilToJd } from '../../src/astro/time.js';

const JD = civilToJd(2026, 12, 22);
const view = (page) => page.evaluate(() => {
  const v = window.__ssm.app.view, s = window.__ssm.store.get();
  return { pos: v.camera.position.toArray(), quat: v.camera.quaternion.toArray(), fov: v.camera.fov, target: v.controls.target.toArray(), jd: s.jd, selection: s.selection, focus: s.focus, look: s.look };
});
/** Start the view from a place the way the store's enterBeThere() does. */
const enter = (page, spec) => page.evaluate((sp) => {
  const s = window.__ssm.store, st = s.get();
  s.set({ look: 'scenic', beThere: { spec: sp, showStars: false, clearHaze: false, prev: { jd: st.jd, selection: st.selection, multiSelection: st.multiSelection, focus: st.focus, look: st.look, playing: st.playing } } });
}, spec);
/** Leave the way exitBeThere() does. */
const leave = (page) => page.evaluate(() => {
  const s = window.__ssm.store, p = s.get().beThere.prev;
  s.set({ beThere: null, look: p.look, selection: p.selection, multiSelection: p.multiSelection, focus: p.focus, jd: p.jd, playing: p.playing });
});
const info = (page) => page.evaluate(() => window.__ssm.app.view.beThere.info());
/**
 * The same view: time, selection, focus, look and field of view identical, and the camera in the same place to a
 * part in a billion (the orbit controls re-derive the camera's place every frame, which moves its last digits).
 */
function sameView(after, before) {
  for (const k of ['pos', 'quat', 'target']) {
    after[k].forEach((x, i) => expect(Math.abs(x - before[k][i]), `${k}[${i}]`).toBeLessThanOrEqual(1e-12 + 1e-9 * Math.abs(before[k][i])));
  }
  expect({ ...after, pos: 0, quat: 0, target: 0 }).toEqual({ ...before, pos: 0, quat: 0, target: 0 });
}

test('from Europa, Jupiter is 12.2 degrees wide; looking around and leaving put everything back exactly', async ({ app }) => {
  await app.evaluate((jd) => window.__ssm.store.set({ jd, playing: false, focus: 'mars', selection: 'mars' }), JD);
  await app.waitForTimeout(1200);
  await settle(app);
  const before = await view(app);

  await enter(app, { kind: 'surface', body: 'europa', lat: 0, lon: 300 });
  await settle(app);
  const i = await info(app);
  expect(i.obs.kind).toBe('surface');
  expect(i.obs.host).toBe('europa');
  expect(i.fovDeg).toBe(60);
  // the camera is the observer: at the origin of the scene
  expect((await view(app)).pos).toEqual([0, 0, 0]);
  // Jupiter as drawn: its radius in pixels against the pixels per radian of the 60 degree view (JPL: 12.17 degrees)
  const jup = await app.evaluate(() => {
    // the Scenic look's own record: the apparent equatorial radius in pixels of the disc it draws
    const v = window.__ssm.app.view, it = v.items.find((x) => x.id === 'jupiter');
    const h = document.querySelector('.gl-canvas').getBoundingClientRect().height;
    return { r: v.scenic.items.get('jupiter').px, pxPerRad: (h / 2) / Math.tan((v.camera.fov * Math.PI) / 360), visible: it.visible };
  });
  expect(jup.visible).toBe(true);
  const widthDeg = (2 * Math.asin(jup.r / jup.pxPerRad) * 180) / Math.PI;
  expect(Math.abs(widthDeg - 12.17)).toBeLessThan(0.06);
  // Europa itself is not drawn as a globe from its own ground, and the name of the Sun-side world below is hidden
  expect((await app.evaluate(() => window.__ssm.app.view.scenic.debug().discs)).includes('europa')).toBe(false);

  // drag to look, wheel to narrow the view, move the clock, select something
  const box = await app.locator('.gl-canvas').boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await app.mouse.move(cx, cy);
  await app.mouse.down();
  await app.mouse.move(cx + 140, cy - 60, { steps: 6 });
  await app.mouse.up();
  await app.mouse.wheel(0, -600);
  await app.waitForTimeout(200);
  const j = await info(app);
  expect(j.azDeg).not.toBeCloseTo(i.azDeg, 1);
  expect(j.fovDeg).toBeLessThan(40);
  expect(j.fovDeg).toBeGreaterThanOrEqual(2);
  await app.mouse.wheel(0, 40000);
  await app.waitForTimeout(200);
  expect((await info(app)).fovDeg).toBe(100);
  await app.evaluate(() => { const s = window.__ssm.store; s.set({ jd: s.get().jd + 0.4, selection: 'io' }); });
  await app.evaluate(() => window.__ssm.app.view.beThere.lookAtBody('jupiter'));
  await settle(app);

  await leave(app);
  await app.waitForTimeout(300);
  await settle(app);
  sameView(await view(app), before);
});

test('the globe picker returns the place that was clicked, and puts the view back', async ({ app }) => {
  await app.evaluate((jd) => window.__ssm.store.set({ jd, playing: false }), JD);
  await settle(app);
  const before = await view(app);
  const pending = app.evaluate(() => window.__ssm.app.view.pickOnGlobe('mars'));
  await app.waitForTimeout(900);
  expect(await state(app, 'globePick')).toEqual({ body: 'mars' });
  // turn the world so that Olympus Mons (18.65 N, 226.2 E) is under the middle of the view, then click there
  const v = await lookAtSurface(app, 'mars', 226.2, 18.65, { jd: JD });
  await app.mouse.click(v.centre.x, v.centre.y);
  const picked = await pending;
  expect(Math.abs(picked.lat - 18.65)).toBeLessThan(0.5);
  expect(Math.abs(picked.lon - 226.2)).toBeLessThan(0.5);
  expect(await state(app, 'globePick')).toBe(null);
  await settle(app);
  const after = await view(app);
  expect(after.focus).toBe(before.focus);
  expect(after.look).toBe(before.look);
  expect(after.selection).toBe(before.selection);
  // cancelling gives nothing
  const p2 = app.evaluate(() => window.__ssm.app.view.pickOnGlobe('moon'));
  await app.waitForTimeout(300);
  await app.evaluate(() => window.__ssm.app.view.cancelGlobePick());
  expect(await p2).toBe(null);
});

test('a saved picture is a PNG of the size asked for, and saving it changes nothing', async ({ app }) => {
  await settle(app);
  const before = await view(app);
  const pic = await app.evaluate(async () => {
    const blob = await window.__ssm.app.view.savePicture({ width: 640, height: 360 });
    const bmp = await createImageBitmap(blob);
    return { type: blob.type, w: bmp.width, h: bmp.height, bytes: blob.size };
  });
  expect(pic).toMatchObject({ type: 'image/png', w: 640, h: 360 });
  expect(pic.bytes).toBeGreaterThan(500);
  // never larger than 3840 x 2160, whatever is asked
  const big = await app.evaluate(async () => {
    const bmp = await createImageBitmap(await window.__ssm.app.view.savePicture({ width: 9999, height: 9999 }));
    return { w: bmp.width, h: bmp.height };
  });
  expect(big).toEqual({ w: 3840, h: 2160 });
  await settle(app);
  sameView(await view(app), before);
});
