// A long random run of every kind of edit the tool offers, then undone to the letter and redone to the letter.
//
// From a rich story (the example, a station with ships docked at it, ships that chase other ships, a cut leg, events,
// hidden objects), each seed makes a run of random edits through the same actions the screen uses: add, edit, rename,
// recolour, re-route, course changes with G and T, cut engines, drive, a base's place, delete (also of things others
// refer to), events, notes typed key by key, the scenario's name, a merged import. After every step the text that
// would be saved is kept. Then:
//   - everything is undone, one step at a time, and after each step the saved text must be, exactly, the text that
//     was saved at that point on the way out; at the end it is the text of the start;
//   - everything is redone the same way, ending on the text of the end;
//   - part is undone, an edit is made, and what could have been redone must be gone.
// Throughout, nothing may refer to an object that is not in the story, and nothing may be set aside.
// "The saved text" is what src/sim/scenario.js writes to the browser's storage, less the two things that change with
// every save whatever the story holds: the time of saving and the save counter. Runs offline.
//   node --test tests/numeric/undo-random.test.mjs          (SSM_SEEDS=200 for more seeds)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installPretendBrowser } from '../lib/pretend-browser.mjs';

installPretendBrowser();
const { buildCatalog } = await import('../../src/data/catalog.js');
const { initEphemeris, hasBody } = await import('../../src/sim/ephemeris.js');
const C = await import('../../src/sim/custom.js');
const { planCourse, planCutEngines } = await import('../../src/sim/commands.js');
const { store, history, upsertObject, patchObject, deleteObject, upsertEvent, deleteEvent, setMotions, setHidden } = await import('../../src/sim/store.js');
const { applyScenario, exampleScenario, validateScenario, saveNow, STORAGE_KEY } = await import('../../src/sim/scenario.js');
const { civilToJd, parseDateToJd } = await import('../../src/astro/time.js');

initEphemeris(buildCatalog());
const T = civilToJd(2187, 3, 14);
const SEEDS = Number(process.env.SSM_SEEDS) || 40;
const STEPS = 70; // fewer than the 100 the history keeps, so that undoing everything reaches the start

/** A small seeded generator (mulberry32): the same seed gives the same run. */
function rng(seed) {
  let a = seed >>> 0;
  const next = () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, int: (n) => Math.floor(next() * n), pick: (list) => list[Math.floor(next() * list.length)], chance: (p) => next() < p };
}

const BODIES = ['earth', 'mars', 'moon', 'venus', 'ceres', 'vesta', 'jupiter', 'phobos', 'europa', 'mercury'];
const COLORS = ['#ff8a3d', '#5aa9ff', '#4fd18b', '#e8d44d', '#b48cff', '#ff6b6b'];
const TYPES = ['ship', 'fleet', 'probe', 'station', 'habitat', 'base', 'other'];
const base = { notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true };
const orbit = (parent, aKm, epoch = T) => ({ kind: 'orbit', parent, aKm, e: 0, iDeg: 0, omDeg: 0, wDeg: 0, m0Deg: 0, epochJd: epoch });

/** The rich story every run starts from. */
function richStory() {
  const ex = validateScenario(exampleScenario(T)).scenario;
  const ctx = C.createContext(ex.objects);
  const solve = (stops, profile = 'thrust', accelG = 0.3) => {
    const res = C.resolveRoute({ profile, accelG, stops }, ctx, parseDateToJd);
    assert.deepEqual(res.errors, []);
    return { kind: 'route', profile, accelG, stops: res.stops };
  };
  const extra = [
    { ...base, id: 'r-tender', name: 'Tender', type: 'ship', color: '#aaaaaa', drive: { kind: 'torch', accelG: 0.3 }, motion: { kind: 'colocated', parent: 'ex-gateway', label: 'Docked' } },
    { ...base, id: 'r-ring', name: 'Ring Habitat', type: 'habitat', color: '#bbbbbb', motion: { kind: 'colocated', parent: 'ex-gateway' } },
    { ...base, id: 'r-escort', name: 'Escort', type: 'ship', color: '#cccccc', drive: { kind: 'torch', accelG: 0.5 }, motion: orbit('ex-yards', 800) },
    { ...base, id: 'r-out', name: 'Outbound', type: 'ship', color: '#dddddd', drive: { kind: 'torch', accelG: 0.3 }, motion: solve([{ ref: 'ex-gateway', departStr: String(T + 5) }, { ref: 'mars', departStr: '+9' }, { ref: 'ex-gateway' }]) },
    { ...base, id: 'r-chaser', name: 'Chaser', type: 'ship', color: '#eeeeee', drive: { kind: 'torch', accelG: 1 }, motion: solve([{ ref: 'mars', departStr: String(T + 20) }, { ref: 'ex-ardent', leg: { profile: 'thrust', mode: 'intercept', accelG: 1 } }]) },
    { ...base, id: 'r-pinnace', name: 'Pinnace', type: 'ship', color: '#999999', drive: { kind: 'torch', accelG: 0.3 }, motion: { kind: 'colocated', parent: 'ex-ardent', label: 'Docked' } },
    { ...base, id: 'r-buoy', name: 'Buoy', type: 'other', color: '#777777', motion: { kind: 'fixed', x: 2.2, y: -0.7, z: 0.05 } },
    // a field this version of the tool does not know: it must come through every undo untouched
    { ...base, id: 'r-flag', name: 'Flagship', type: 'fleet', color: '#ffffff', drive: { kind: 'torch', accelG: 0.2 }, faction: { id: 'f1', name: 'Outer Compact' }, motion: orbit('mars', 12000) },
  ];
  // one ship with a leg already cut short (a course change made with G half-way to the yards)
  let cut = { ...base, id: 'r-cut', name: 'Turncoat', type: 'ship', color: '#888888', drive: { kind: 'torch', accelG: 0.3 }, motion: orbit('earth', 9000) };
  const all = () => [...ex.objects, ...extra, cut];
  cut = { ...cut, motion: planCourse(cut, { ref: 'ex-olympus' }, { mode: 'rendezvous' }, T + 1, C.createContext(all())).apply(true) };
  cut = { ...cut, motion: planCourse(cut, { ref: 'r-buoy' }, { mode: 'rendezvous' }, T + 2.5, C.createContext(all())).apply(true) };
  assert.equal(cut.motion.stops[1].aborted.ref, 'ex-olympus');
  return { ...ex, name: 'The Long Night', objects: all(), view: { ...ex.view, jd: T + 3, focus: 'sun', selection: null, hiddenIds: ['r-ring', 'mars', 'ex-hermes', 'r-buoy'] } };
}

/** The text the tool would save now, less the time of saving and the save counter. */
function savedText() {
  assert.equal(saveNow(), true, 'the story was saved');
  const doc = JSON.parse(localStorage.getItem(STORAGE_KEY));
  doc.savedAt = null;
  doc.story = { ...doc.story, rev: null };
  return JSON.stringify(doc);
}

/** Nothing refers to an object that is not in the story, and nothing is set aside. */
function assertSound(when) {
  const s = store.get();
  for (const o of s.objects) {
    for (const ref of C.referencedIds(o)) {
      if (ref == null) continue;
      assert.ok(hasBody(ref) || s.ctx.byId.has(ref), `${when}: ${o.name} refers to ${ref}, which is not in the story`);
    }
  }
  C.checkTrips(s.ctx);
  assert.deepEqual([...s.ctx.problems.values()].map((p) => p.why), [], `${when}: nothing is set aside`);
  assert.ok(s.selection == null || hasBody(s.selection) || s.ctx.byId.has(s.selection), `${when}: the selection is there`);
  assert.ok(hasBody(s.focus) || s.ctx.byId.has(s.focus), `${when}: the followed object is there`);
}

/** One random edit. Returns a word for it, or null when it could not be made this time. */
function edit(r, n) {
  const s = store.get();
  const objs = s.objects, ids = objs.map((o) => o.id);
  const any = () => r.pick(objs);
  const place = (notId) => { const pool = [...BODIES, ...ids.filter((x) => x !== notId), ...ids.filter((x) => x !== notId)]; return r.pick(pool); };
  const wouldBreak = (o) => !!C.problemIfSaved(o, store.get().objects);
  const newMotion = (id) => {
    const k = r.int(6);
    if (k === 0) return orbit(r.pick(BODIES), 8000 + r.int(40000), T + r.int(30));
    if (k === 1) return { kind: 'colocated', parent: place(id), label: r.pick(['Docked', 'Surface', 'Nearby']) };
    if (k === 2) return { kind: 'lagrange', primary: 'earth', secondary: 'moon', point: r.pick(['L1', 'L2', 'L4', 'L5']) };
    if (k === 3) return { kind: 'fixed', x: r.next() * 6 - 3, y: r.next() * 6 - 3, z: r.next() * 0.2 - 0.1 };
    // a route of two or three stops, solved by the tool as the form does it
    const profile = r.pick(['thrust', 'thrust', 'brachistochrone', 'ballistic', 'linear']);
    const t0 = s.jd + r.int(40);
    const stops = [{ ref: place(id), departStr: String(t0) }];
    const more = 1 + r.int(2);
    for (let i = 0; i < more; i++) {
      const stop = { ref: place(id) };
      if (profile === 'ballistic' || profile === 'linear') stop.arriveStr = `+${40 + r.int(300)}`;
      else stop.arriveStr = '';
      if (i < more - 1) stop.departStr = `+${1 + r.int(20)}`;
      if (r.chance(0.3) && profile === 'thrust') stop.leg = { profile: 'thrust', mode: r.pick(['rendezvous', 'intercept']), accelG: r.pick([0.1, 0.3, 1]) };
      stops.push(stop);
    }
    if (stops.some((st, i) => i > 0 && st.ref === stops[i - 1].ref)) return null;
    const res = C.resolveRoute({ profile, accelG: profile === 'linear' || profile === 'ballistic' ? null : r.pick([0.05, 0.3, 1]), stops }, s.ctx, parseDateToJd);
    if (res.errors.length) return null;
    const m = { kind: 'route', profile, stops: res.stops };
    if (profile === 'thrust' || profile === 'brachistochrone') m.accelG = 0.3;
    return m;
  };
  const drivers = objs.filter((o) => C.driveOf(o) && !C.isSetAside(o.id, s.ctx));

  switch (r.int(16)) {
    case 0: case 1: { // add
      const id = `n-${n}`, type = r.pick(TYPES);
      const motion = newMotion(id);
      if (!motion) return null;
      const o = { ...base, id, name: `New ${n}`, type, color: r.pick(COLORS), tags: r.chance(0.5) ? ['Navy'] : [], motion };
      if (C.DRIVE_TYPES.has(type)) o.drive = r.chance(0.7) ? { kind: 'torch', accelG: r.pick([0.1, 0.3, 1]) } : { kind: 'coast' };
      if (wouldBreak(o)) return null;
      upsertObject(o);
      return 'add';
    }
    case 2: { // edit through the form: several fields at once
      if (!objs.length) return null;
      const was = any();
      const o = { ...was, tags: r.chance(0.5) ? ['Act 2', 'Navy'] : [], existsFromJd: r.chance(0.3) ? T - 100 : null, existsUntilJd: r.chance(0.2) ? T + 9000 : null, showPath: r.chance(0.8), notes: `${was.notes} (seen to)` };
      upsertObject(o);
      return 'edit';
    }
    case 3: if (!objs.length) return null; { const o = any(); upsertObject({ ...o, name: `${o.name.replace(/ \d+$/, '')} ${n}` }); return 'rename'; }
    case 4: if (!objs.length) return null; { const o = any(); upsertObject({ ...o, color: r.pick(COLORS.filter((c) => c !== o.color)) }); return 'recolour'; }
    case 5: { // re-route (or move) through the form
      if (!objs.length) return null;
      const was = any();
      const motion = newMotion(was.id);
      if (!motion) return null;
      const o = { ...was, motion };
      if (wouldBreak(o)) return null;
      upsertObject(o);
      return 're-route';
    }
    case 6: case 7: { // a course with G or T, for one ship or several
      if (!drivers.length) return null;
      const who = r.chance(0.25) ? drivers.filter(() => r.chance(0.5)).slice(0, 3) : [r.pick(drivers)];
      if (!who.length) return null;
      const target = r.chance(0.15) ? { point: [r.next() * 4 - 2, r.next() * 4 - 2, 0] } : { ref: place(null) };
      const mode = r.pick(['rendezvous', 'rendezvous', 'intercept']);
      const changes = [];
      for (const o of who) {
        if (target.ref === o.id) continue;
        let plan;
        try { plan = planCourse(o, target, { mode }, s.jd, s.ctx); } catch { plan = { ok: false }; }
        if (plan.ok) changes.push({ id: o.id, motion: plan.apply(true) });
      }
      if (!changes.length) return null;
      // (several ships sent to one another at once could still close a circle between them: the form's check, again)
      let list = store.get().objects;
      for (const c of changes) list = list.map((o) => (o.id === c.id ? { ...o, motion: c.motion } : o));
      const ctx = C.createContext(list); C.checkTrips(ctx);
      if (ctx.problems.size) return null;
      setMotions(changes, `set the course of ${changes.length} ships`);
      return 'course';
    }
    case 8: { // cut engines
      const under = drivers.filter((o) => o.motion.kind === 'route');
      if (!under.length) return null;
      const o = r.pick(under);
      const res = planCutEngines(o, s.jd, s.ctx);
      if (!res.ok) return null;
      setMotions([{ id: o.id, motion: res.motion }], `cut the engines of ${o.name}`);
      return 'cut';
    }
    case 9: { // drive, as the command bar sets it
      if (!drivers.length) return null;
      const o = r.pick(drivers);
      const drive = r.chance(0.6) ? { kind: 'torch', accelG: r.pick([0.05, 0.2, 0.7, 2]) } : { kind: 'coast' };
      history.step(`change the drive of ${o.name}`, () => store.set({ objects: store.get().objects.map((x) => (x.id === o.id ? { ...x, drive } : x)) }));
      return 'drive';
    }
    case 10: case 11: { // delete, most often something others refer to
      if (objs.length < 4) return null;
      const used = objs.filter((o) => (s.ctx.usedBy.get(o.id)?.size ?? 0) > 0);
      const o = used.length && r.chance(0.7) ? r.pick(used) : any();
      deleteObject(o.id);
      return used.includes(o) ? 'delete (depended on)' : 'delete';
    }
    case 12: { // events: add, edit, delete
      const evs = s.events;
      const k = evs.length ? r.int(3) : 0;
      if (k === 0) upsertEvent({ id: `e-${n}`, jd: s.jd + r.int(200) - 50, title: `Event ${n}`, notes: '', color: r.pick(COLORS) });
      else if (k === 1) { const e = r.pick(evs); upsertEvent({ ...e, jd: e.jd + r.int(30) - 15, title: `${e.title}!`, notes: 'moved' }); }
      else deleteEvent(r.pick(evs).id);
      return 'event';
    }
    case 13: { // notes, typed key by key in one visit to the box
      if (!objs.length) return null;
      const o = any();
      const text = `${o.notes} Seed note ${n}.`;
      for (let i = o.notes.length + 1; i <= text.length; i++) patchObject(o.id, { notes: text.slice(0, i) }, { label: `notes of ${o.name}`, merge: `notes:${o.id}:${n}` });
      return 'notes';
    }
    case 14: store.set({ scenarioName: `The Long Night, draft ${n}` }); return 'name';
    default: { // a base's place, or a merged import
      const bases = objs.filter((o) => o.motion.kind === 'colocated' && hasBody(o.motion.parent));
      if (bases.length && r.chance(0.6)) {
        const o = r.pick(bases);
        patchObject(o.id, { motion: { ...o.motion, lat: r.int(180) - 90, lon: r.int(360) } }, { label: `choose the place of ${o.name}` });
        return 'place';
      }
      const other = validateScenario({ version: 1, name: `Convoy ${n}`, objects: [
        { ...base, id: 'r-tender', name: `Imported tender ${n}`, type: 'ship', color: '#123456', motion: orbit('venus', 9000) }, // an id already in use: it gets a new one
        { ...base, id: `imp-${n}`, name: `Imported rider ${n}`, type: 'ship', color: '#654321', motion: { kind: 'colocated', parent: 'r-tender' } },
      ], events: [{ id: `ie-${n}`, jd: T + n, title: `Imported event ${n}`, notes: '', color: '#ffcc66' }] }).scenario;
      history.step(`merge the imported “${other.name}”`, () => applyScenario(other, 'merge'));
      return 'merge';
    }
  }
}

const tally = {};
for (let seed = 1; seed <= SEEDS; seed++) {
  test(`seed ${seed}: ${STEPS} random edits, undone and redone to the letter`, () => {
    const r = rng(seed * 7919);
    localStorage.clear();
    applyScenario(richStory(), 'replace');
    setHidden(['r-tender'], true);
    const view = { jd: store.get().jd, selection: store.get().selection, focus: store.get().focus };
    /** The date, the selection and the followed object are not undone: the test moves them, so the test puts them back. */
    const text = () => { store.set(view); return savedText(); };
    assert.deepEqual(history.size(), { undo: 0, redo: 0 });
    assertSound('at the start');
    const texts = [text()];
    let n = 0, tries = 0;
    while (history.size().undo < STEPS && tries < STEPS * 12) {
      tries++;
      // look somewhere else between edits: another date, another selection, another followed object (never a step)
      if (r.chance(0.5)) store.set({ jd: T + r.int(400) - 20 });
      if (r.chance(0.3)) { const o = store.get().objects; store.set({ selection: o.length && r.chance(0.7) ? r.pick(o).id : null, focus: o.length && r.chance(0.3) ? r.pick(o).id : 'sun' }); }
      const before = history.size().undo;
      const what = edit(r, ++n);
      const made = history.size().undo - before;
      assert.ok(made === 0 || made === 1, `${what}: one edit is one step (it made ${made})`);
      if (!made) continue;
      tally[what] = (tally[what] ?? 0) + 1;
      assertSound(`after ${what} (step ${history.size().undo})`);
      texts.push(text());
      assert.notEqual(texts[texts.length - 1], texts[texts.length - 2], `${what}: a step changes the saved text`);
    }
    const made = history.size().undo;
    assert.ok(made >= STEPS * 0.8, `the run made ${made} steps`);
    assert.equal(texts.length, made + 1);

    // ---- undo all of it
    for (let k = made - 1; k >= 0; k--) {
      const label = history.undo();
      assert.ok(label, `step ${k + 1} can be undone`);
      assert.equal(text(), texts[k], `after undoing step ${k + 1} (“${label}”) the saved text is what it was before that step`);
      assertSound(`after undoing “${label}”`);
    }
    assert.equal(history.undo(), null);
    assert.equal(text(), texts[0], 'everything undone: the saved text of the start, exactly');
    assert.deepEqual(store.get().objects.find((o) => o.id === 'r-flag')?.faction, { id: 'f1', name: 'Outer Compact' }, 'a field this version does not know is still there');

    // ---- redo all of it
    for (let k = 1; k <= made; k++) {
      const label = history.redo();
      assert.ok(label, `step ${k} can be redone`);
      assert.equal(text(), texts[k], `after redoing step ${k} (“${label}”) the saved text is what it was after that step`);
    }
    assert.equal(history.redo(), null);
    assert.equal(text(), texts[made], 'everything redone: the saved text of the end, exactly');
    assertSound('after redoing everything');

    // ---- undo part, edit: what could have been redone is gone
    const back = 1 + r.int(Math.max(1, made - 1));
    for (let k = 0; k < back; k++) history.undo();
    assert.equal(history.size().redo, back);
    assert.equal(text(), texts[made - back]);
    upsertEvent({ id: 'after-undo', jd: T + 1, title: 'A new turn', notes: '', color: '#ffffff' });
    assert.equal(history.size().redo, 0, 'a new edit drops what could have been redone');
    assert.equal(history.redo(), null);
    assert.equal(history.size().undo, made - back + 1);
    const turned = text();
    assert.equal(history.undo(), 'add event “A new turn”');
    assert.equal(text(), texts[made - back]);
    history.redo();
    assert.equal(text(), turned);
    while (history.undo() != null) { /* back to the start once more */ }
    assert.equal(text(), texts[0], 'and from there everything can still be undone to the start');
  });
}

test('the runs between them made every kind of edit', () => {
  const kinds = ['add', 'edit', 'rename', 'recolour', 're-route', 'course', 'cut', 'drive', 'delete', 'delete (depended on)', 'event', 'notes', 'name', 'place', 'merge'];
  for (const k of kinds) assert.ok((tally[k] ?? 0) > 0, `${k}: made ${tally[k] ?? 0} times (${JSON.stringify(tally)})`);
});
