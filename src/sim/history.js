// Undo and redo for the story: one history, kept in memory for the visit.
//
// A STEP is one change to the story as the user made it: the story before and the story after. "The story" is the
// objects, the events, the factions and the scenario's name, and nothing else: the clock, the camera, the selection, the look and
// the layers are ways of looking, and undo does not step through them. One thing follows from a step all the same:
// when a step takes the selected, followed or measured object away, the opposite step, bringing it back, selects,
// follows and measures it again (see "what a step takes from the view" below). The camera's own place is never kept.
//
// What a step holds is the store's own arrays, by reference. The store never changes an object or a list in place (it
// makes a new one), so a step costs almost nothing and gives back exactly what was there, including any field of an
// object that this version of the tool does not know.
//
// Nothing can be missed: every change of the story that goes through the store becomes a step, whether or not the
// code that made it gave it a name (see createHistory's subscription). Undoing and redoing go through the store too,
// so they are saved, and written to the story file, by the normal path.
//
// This module knows nothing of the store's shape beyond those four keys, `hiddenIds` and the names of the view's
// keys it is given (`viewKeys`); src/sim/store.js creates the one history of the app.

const STORY_KEYS = ['objects', 'events', 'factions', 'scenarioName'];

const NONE = [];
const snap = (s) => ({ objects: s.objects, events: s.events, ...(s.factions ? { factions: s.factions } : {}), scenarioName: s.scenarioName });

/** Do two lists hold the same things in the same order? (Same reference, or the same text.) */
function sameList(a, b) {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && JSON.stringify(a[i]) !== JSON.stringify(b[i])) return false;
  return true;
}
const sameStory = (a, b) => a.scenarioName === b.scenarioName && sameList(a.objects, b.objects) && sameList(a.events, b.events) && sameList(a.factions ?? NONE, b.factions ?? NONE);

/** A name for a change that came without one: "add Kestrel", "delete event “Launch”", "rename the scenario". */
export function describeChange(before, after) {
  const diff = (a, b, word, nameOf) => {
    const ia = new Map(a.map((x) => [x.id, x])), ib = new Map(b.map((x) => [x.id, x]));
    const added = b.filter((x) => !ia.has(x.id)), removed = a.filter((x) => !ib.has(x.id));
    const changed = b.filter((x) => ia.has(x.id) && ia.get(x.id) !== x && JSON.stringify(ia.get(x.id)) !== JSON.stringify(x));
    const n = added.length + removed.length + changed.length;
    if (!n) return null;
    if (n === 1) return added.length ? `add ${word}${nameOf(added[0])}` : removed.length ? `delete ${word}${nameOf(removed[0])}` : `change ${word}${nameOf(changed[0])}`;
    const many = word ? `${word.trim()}s` : 'objects';
    if (added.length === n) return `add ${n} ${many}`;
    if (removed.length === n) return `delete ${n} ${many}`;
    return `change ${n} ${many}`;
  };
  const o = diff(before.objects, after.objects, '', (x) => x.name ?? 'an object');
  const e = diff(before.events, after.events, 'event ', (x) => `“${x.title ?? 'Event'}”`);
  const f = diff(before.factions ?? NONE, after.factions ?? NONE, 'faction ', (x) => x.name ?? 'a faction');
  if (o && e) return 'change objects and events';
  if (f) return f; // (its members change with it)
  if (o || e) return o || e;
  return before.scenarioName !== after.scenarioName ? 'rename the scenario' : 'change';
}

/**
 * @param {{get:Function, set:Function, subscribe:Function}} store the app's store
 * @param {{limit?:number, cleanUp?:(()=>void)|null}} [opts] limit: steps kept (the oldest go first); cleanUp: called
 *   after an undo or a redo has been put into the store, to drop a selection or a followed object that is no longer there
 */
export function createHistory(store, { limit = 100, cleanUp = null, viewKeys = [], viewPatch = (p) => p, viewStamp = null, stampedKeys = [] } = {}) {
  /** @type {Object[]} */
  let undone = [], done = [];
  let last = snap(store.get());
  let applying = false;
  /** the named step being recorded just now (see step) */
  let open = null;
  let seq = 0;
  /** how many times the history has been forgotten because the story was replaced */
  let clears = 0;
  // ---- what a step takes from the view, and gives back
  //
  // The selection, the followed object and the measuring line are not part of the story, and undo does not step
  // through them. But a step can take them away: deleting the ship that is followed, or undoing the adding of the ship
  // that is selected. When the opposite step brings that object back, it is selected, followed and measured to again,
  // if the view is still as the first step left it (he has not chosen something else since). For the keys in
  // `stampedKeys` (the followed object) "something else" is also a choice that leaves the key as it is: an overview,
  // a pan by hand. `viewStamp()` changes with every such choice, and is noted when the step takes the thing away.
  const viewOf = () => { const s = store.get(), v = {}; for (const k of viewKeys) v[k] = s[k]; return v; };
  const same = (a, b) => a === b || JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const lostBetween = (before, after) => {
    const keys = viewKeys.filter((k) => !same(before[k], after[k]));
    return keys.length ? { keys, before, after, stamp: viewStamp?.() } : null;
  };
  function giveBack(lost) {
    if (!lost) return;
    const s = store.get(), patch = {};
    const chosen = viewStamp != null && lost.stamp !== viewStamp();
    for (const k of lost.keys) if (same(s[k], lost.after[k]) && !(chosen && stampedKeys.includes(k))) patch[k] = lost.before[k];
    if (Object.keys(patch).length) store.set(viewPatch(patch));
  }

  const listeners = new Set();
  const emit = () => { for (const fn of listeners) { try { fn(); } catch { /* a listener must never stop a change */ } } };

  function record(st) {
    if (sameStory(st.before, st.after)) return null;
    const top = done[done.length - 1];
    if (st.merge && top && top.merge === st.merge) {
      // more of the same (typing in the notes box): one step, from before the first key to after the last
      top.after = st.after;
      if (st.relabel) top.label = st.label;
      if (st.unhid?.length) top.unhid = [...(top.unhid ?? []), ...st.unhid];
      undone = [];
      // typed and then taken back in the box itself (the browser's own undo): nothing is left of the step
      if (sameStory(top.before, top.after)) { done.pop(); emit(); return null; }
      emit();
      return top;
    }
    st.id = ++seq;
    done.push(st);
    if (done.length > limit) done.splice(0, done.length - limit);
    undone = [];
    emit();
    return st;
  }

  // Every change of the story that reaches the store is a step. One made inside step() is recorded when that ends;
  // one made by undo() or redo() is not a new step; any other gets a name from what changed.
  store.subscribe((s, changed) => {
    if (!STORY_KEYS.some((k) => changed.includes(k))) return;
    const now = snap(s);
    if (!applying && !open) record({ label: describeChange(last, now), before: last, after: now });
    last = now;
  });

  /** Put one side of a step into the store. */
  function put(target, st, undoing) {
    applying = true;
    const view0 = viewOf(), state0 = store.get();
    try {
      const patch = { objects: target.objects, events: target.events, ...(target.factions ? { factions: target.factions } : {}), scenarioName: target.scenarioName };
      if (st.unhid?.length) {
        // an object that was hidden when it was deleted comes back hidden, where it was in the list
        let hidden = store.get().hiddenIds.filter((id) => !st.unhid.some((u) => u.id === id));
        if (undoing) { hidden = hidden.slice(); for (const u of st.unhid) hidden.splice(Math.min(u.at, hidden.length), 0, u.id); }
        patch.hiddenIds = hidden;
      }
      store.set(patch);
      last = snap(store.get());
      giveBack(undoing ? st.lostDoing : st.lostUndoing);
      cleanUp?.(state0);
      // (what this undo or redo took from the view in its turn: given back when the step goes the other way)
      const lost = lostBetween(view0, viewOf());
      if (undoing) st.lostUndoing = lost; else st.lostDoing = lost;
    } finally {
      applying = false;
    }
  }

  return {
    /**
     * Make one change to the story as one named step. Every write to the store inside `fn` belongs to it.
     * @param {string} label what the step does, as it reads after "Undo: " ("delete Olympus Base")
     * @param {() => void} fn makes the change, through the store
     * @param {{merge?:string|null, relabel?:boolean}} [opts] merge: steps with the same key that follow one another
     *   become one step; relabel: that one step then takes this label (making an event and giving it its title)
     * @returns {number|null} the step's id (see isLatest, has), or null when nothing changed
     */
    step(label, fn, { merge = null, relabel = false } = {}) {
      if (open || applying) { fn(); return null; } // part of the step in hand
      const s0 = store.get();
      open = { label, merge, relabel, before: snap(s0), hidden: s0.hiddenIds, view: viewOf() };
      let rec = null;
      try {
        fn();
      } finally {
        const o = open;
        open = null;
        const s = store.get();
        last = snap(s);
        const gone = new Set((o.hidden ?? []).filter((id) => !(s.hiddenIds ?? []).includes(id)));
        const unhid = (o.hidden ?? []).map((id, at) => ({ id, at })).filter((u) => gone.has(u.id));
        rec = record({ label: o.label, merge: o.merge, relabel: o.relabel, before: o.before, after: last, unhid, lostDoing: lostBetween(o.view, viewOf()) });
      }
      return rec ? rec.id : null;
    },
    /** Undo the latest step. Returns its label, or null when there is none. */
    undo() {
      if (open || applying) return null;
      const st = done.pop();
      if (!st) return null;
      put(st.before, st, true);
      undone.push(st);
      emit();
      return st.label;
    },
    /** Redo the step undone last. Returns its label, or null when there is none. */
    redo() {
      if (open || applying) return null;
      const st = undone.pop();
      if (!st) return null;
      put(st.after, st, false);
      done.push(st);
      emit();
      return st.label;
    },
    /** The latest change of one object that can still be undone: the object before it and after it (null: not in the story), and the objects of the story then; or null. */
    lastChange(id) {
      for (let k = done.length - 1; k >= 0; k--) {
        const [before, after] = [done[k].before, done[k].after].map((x) => x.objects.find((o) => o.id === id) ?? null);
        if (before !== after) return { before, after, then: done[k].before.objects };
      }
      return null;
    },
    canUndo: () => done.length > 0,
    canRedo: () => undone.length > 0,
    /** What Undo would undo ("delete Olympus Base"), or null. */
    undoLabel: () => (done.length ? done[done.length - 1].label : null),
    redoLabel: () => (undone.length ? undone[undone.length - 1].label : null),
    /** Is the step with this id the one Undo would undo? */
    isLatest: (id) => id != null && done.length > 0 && done[done.length - 1].id === id,
    /** The id of the step Undo would undo, and of the step Redo would redo (null: none). */
    undoId: () => (done.length ? done[done.length - 1].id : null),
    redoId: () => (undone.length ? undone[undone.length - 1].id : null),
    /** Is the step with this id still there to be undone (not undone already, not forgotten)? */
    has: (id) => id != null && done.some((st) => st.id === id),
    /** The step Undo ('undo') or Redo ('redo') would take next, or null: { label, before, after } (the story either side of it). */
    peek: (kind = 'undo') => { const st = kind === 'redo' ? undone[undone.length - 1] : done[done.length - 1]; return st ? { label: st.label, before: st.before, after: st.after } : null; },
    /** The story before the step with this id, or null: { objects, events, factions, scenarioName }. */
    before: (id) => done.find((st) => st.id === id)?.before ?? null,
    /** How many steps can be undone, and redone. */
    size: () => ({ undo: done.length, redo: undone.length }),
    /** Forget everything: the story on screen has been replaced by another one. */
    clear() {
      done = []; undone = [];
      last = snap(store.get());
      clears++;
      emit();
    },
    /** How many times the story has been replaced (and the history forgotten) so far. */
    clearCount: () => clears,
    /** Be told when what can be undone or redone changes. Returns a function that stops it. */
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    limit,
  };
}
