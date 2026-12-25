// The message about objects that are set aside: those whose place cannot be worked out, because they refer to
// something that is no longer in the story or go round in a circle (src/sim/custom.js, Problem). They stay in the
// story and are saved with it; this says so in plain words, names each one and says what puts it right. Shown when
// the story is opened, and again only when an object newly becomes set aside.
import { store, letGoOfSetAside } from '../sim/store.js';
import { checkTrips, dependentsOf, onProblems } from '../sim/custom.js';
import { openModal, modalOpen, whenNoModal, h } from './modal.js';
import { esc } from './format.js';

/** "Alpha", "Alpha and Bravo", "Alpha, Bravo and Charlie" (in bold); of a whole fleet the first few, and how many more. */
const names = (list) => {
  const b = list.map((n) => `<b>${esc(n)}</b>`);
  if (b.length > 8) return `${b.slice(0, 5).join(', ')} and ${b.length - 5} more`;
  return b.length < 3 ? b.join(' and ') : `${b.slice(0, -1).join(', ')} and ${b[b.length - 1]}`;
};

/**
 * The entries of the message: one for each reason, the objects that are themselves at fault first, then those that
 * only depend on one of them.
 * @returns {{ids:string[], names:string[], why:string, advice:string, depends:boolean}[]} why: as it reads after the
 *   names and a colon
 */
export function setAsideEntries(ctx) {
  const groups = new Map();
  for (const [id, p] of ctx.problems) {
    const key = p.kind === 'depends' ? `depends|${p.on}` : p.why;
    if (!groups.has(key)) groups.set(key, { ids: [], names: [], why: p.why, short: p.short ?? null, advice: p.advice, depends: p.kind === 'depends', on: p.on });
    const g = groups.get(key);
    g.ids.push(id);
    g.names.push(ctx.byId.get(id)?.name ?? 'An object');
  }
  const out = [...groups.values()];
  for (const g of out) {
    if (g.depends && g.names.length > 1) {
      const on = ctx.byId.get(g.on)?.name ?? 'an object';
      g.why = `${g.names.length === 2 ? 'both depend' : 'all depend'} on ${on}, which is set aside`;
    } else if (g.names.length === 1 && g.short) {
      g.why = g.short; // (after "Tender Rook:" the name is not said again)
    }
  }
  return out.sort((a, b) => Number(a.depends) - Number(b.depends));
}

/** @param {Object} app */
export function initSetAsideNotice(app) {
  /** the ids the user has been told about (while they stay set aside) */
  let told = new Set();
  let lastObjects = null;
  let timer = null;
  let waitingToShow = false;

  function show(ctx) {
    const entries = setAsideEntries(ctx);
    const n = ctx.problems.size;
    if (!n) return;
    if (modalOpen()) {
      // Another message or a form is open: this one waits for it to close and then appears in full, with what is
      // set aside by then. (It used to be a nine-second line, half hidden behind that dialog, and nothing after.)
      if (!waitingToShow) { waitingToShow = true; whenNoModal(() => { waitingToShow = false; show(store.get().ctx); }); }
      return;
    }
    const body = h(`<div class="set-aside-message">
      <p>${n === 1 ? 'It is' : 'They are'} <b>still in your story</b> and saved with it. But where ${n === 1 ? 'it is' : 'they are'} cannot be worked out, so ${n === 1 ? 'it is' : 'they are'} not drawn and no trips are worked out for ${n === 1 ? 'it' : 'them'} until this is put right. In the list of objects ${n === 1 ? 'it carries' : 'each carries'} a ⚠.</p>
      <ul class="set-aside-list">${entries.map((e) => `<li>${names(e.names)}: ${esc(e.why)}. ${esc(e.advice)}</li>`).join('')}</ul>
    </div>`);
    const foot = h('<div class="btn-row"><button class="btn" data-a="show">Show the first one</button><span class="spacer"></span><button class="btn primary" data-a="close">Close</button></div>');
    const m = openModal({ title: n === 1 ? 'One object is set aside' : `${n} objects are set aside`, body, footer: foot, className: 'set-aside-dialog' });
    foot.querySelector('[data-a=close]').addEventListener('click', () => m.close());
    foot.querySelector('[data-a=show]').addEventListener('click', () => {
      m.close();
      const id = entries[0]?.ids[0];
      if (id && store.get().ctx.byId.has(id)) store.set({ selection: id, multiSelection: [], inspectorCollapsed: false });
    });
    foot.querySelector('[data-a=close]').focus();
  }

  /** Tell about what is newly set aside (and forget what no longer is). */
  function report(ctx) {
    if (ctx !== store.get().ctx) return;
    letGoOfSetAside(); // (nothing follows, or measures from, an object that has no place)
    told = new Set([...told].filter((id) => ctx.problems.has(id)));
    const fresh = [...ctx.problems.keys()].filter((id) => !told.has(id));
    if (!fresh.length) return;
    for (const id of ctx.problems.keys()) told.add(id);
    show(ctx);
  }

  /** Work the trips out, so that a circle among them is found now and not when it happens to be drawn. */
  function look() {
    timer = null;
    const s = store.get();
    let ids = null; // all of them, the first time
    if (lastObjects) {
      const before = new Map(lastObjects.map((o) => [o.id, o]));
      const changed = s.objects.filter((o) => before.get(o.id) !== o).map((o) => o.id);
      ids = [...new Set(changed.flatMap((id) => [id, ...dependentsOf(id, s.ctx)]))];
    }
    lastObjects = s.objects;
    checkTrips(s.ctx, ids);
    report(s.ctx);
  }

  store.subscribe((_s, changed) => {
    if (!changed.includes('objects')) return;
    clearTimeout(timer);
    timer = setTimeout(look, 200);
  });
  // found while something else was being worked out (a route drawn, a position asked for)
  onProblems((ctx) => report(ctx));
  look();
  return { look, entries: () => setAsideEntries(store.get().ctx) };
}
