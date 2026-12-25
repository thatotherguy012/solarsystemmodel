// What can be done with fleets and factions, wherever it is asked for (the inspector, the ship's commands, the faction
// panel, the forms): the dialogs, the one question about a change of faction, and the lines that say what happened, each
// with its Undo. The rules are in src/sim/fleets.js, the steps of the history in src/sim/store.js.
import '../styles-factions.css';
import { store, history, newId, assignFaction, joinFleetNow, leaveFleetNow, formFleet, takeFleetNews } from '../sim/store.js';
import { groupsNow, isFleet, FLEET_SHIPS, whyNotJoin, joinProblem, neverMoved, staysOf, laterPlans, areTogether } from '../sim/fleets.js';
import { isSetAside, hostWorldId, nameOf, TYPE_GLYPHS, existsAt } from '../sim/custom.js';
import { formatJd } from '../astro/time.js';
import { openModal, h } from './modal.js';
import { whereShort } from './status.js';
import { esc } from './format.js';

const day = (jd) => formatJd(jd).replace(/ 00:00 UTC$| UTC$/, '');
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const some = (names, max = 3) => (names.length <= max ? names.join(names.length === 2 ? ' and ' : ', ') : `${names.slice(0, max).join(', ')} and ${names.length - max} more`);
const namesOf = (ids) => { const { ctx } = store.get(); return ids.map((id) => nameOf(id, ctx)); };
const glyph = (o, color) => `<span class="glyph" style="color:${esc(color)}">${TYPE_GLYPHS[o.type] ?? '●'}</span>`;

/** What a change did to ships that leave or join a fleet at a later date, in sentences; '' when it did nothing to them. */
export function newsText() {
  const n = takeFleetNews();
  if (!n) return '';
  const out = [];
  if (n.moved.length) out.push(`${some(namesOf(n.moved))} ${n.moved.length === 1 ? 'leaves' : 'leave'} the fleet later: from then on ${n.moved.length === 1 ? 'its trip was' : 'their trips were'} worked out again.`);
  for (const m of n.missed.slice(0, 3)) out.push(`${nameOf(m.id, store.get().ctx)} can no longer join ${nameOf(m.fleet, store.get().ctx)} on ${day(m.jd)}, and stays where it was.`);
  if (n.missed.length > 3) out.push(`${n.missed.length - 3} more can no longer join either.`);
  return out.join(' ');
}
/** "Kestrel has left Second Fleet." for ships that were in a fleet before a change and are not now. `before`: groupsNow then. */
export function leftText(before, ids) {
  const now = groupsNow(store.get()), gone = ids.filter((id) => before.fleetOf(id) && now.fleetOf(id) !== before.fleetOf(id));
  if (!gone.length) return '';
  const fleets = [...new Set(gone.map((id) => before.fleetOf(id)))];
  return `${some(namesOf(gone))} ${gone.length === 1 ? 'has' : 'have'} left ${some(namesOf(fleets), 2)}.`;
}
const said = (...parts) => parts.filter(Boolean).join(' ');

// ---------------------------------------------------------------------------------------------- leaving

/** Take ships out of their fleet, or a fleet from the one it travels with, on the clock's date. */
export function detach(app, ids) {
  const s = store.get(), before = groupsNow(s), list = ids.filter((id) => before.fleetOf(id));
  if (!list.length) return null;
  const from = before.fleetOf(list[0]), step = leaveFleetNow(list);
  if (step == null) return null;
  const now = store.get(), one = list.length === 1, o = now.ctx.byId.get(list[0]), where = whereShort(o, now.jd, now.ctx);
  const then = /^→ /.test(where) ? `${one ? 'It goes on to' : 'They go on to'} ${where.slice(2)} and ${one ? 'stays' : 'stay'} there until you give ${one ? 'it' : 'them'} a course.`
    : where === 'drifting' ? `${one ? 'It drifts' : 'They drift'} on.` : `${one ? 'It stays' : 'They stay'} at ${where === 'in space' ? 'this point in space' : where}.`;
  return app.undoToast(said(`${some(namesOf(list))} ${one ? 'has' : 'have'} left ${nameOf(from, s.ctx)}.`, then, newsText()), step, { ms: 9000 });
}

// ---------------------------------------------------------------------------------------------- choosing from a list

/**
 * A list to choose from: a search box, rows with tick boxes (or one choice), and what cannot be chosen, greyed, with why.
 * @param {{title:string, intro:string, one?:boolean, when?:boolean, rows:(fromStart:boolean)=>{id:string, o:Object, note:string, no:string|null}[],
 *   ok:(n:number)=>string, done:(ids:string[], fromStart:boolean)=>string|null, extra?:HTMLElement}} o
 *   when: ask from which date on; done: returns why it could not be done, or null
 */
function choose({ title, intro, one = false, when = false, rows, ok, done, extra = null, none }) {
  const { jd } = store.get();
  const body = h(`<div class="fleet-choose"><p class="muted">${intro}</p>
    ${when ? `<div class="fc-when" role="radiogroup" aria-label="Since when">
      <label class="check"><input type="radio" name="fc-when" value="now" checked> From this date on <span class="muted">(${esc(day(jd))})</span></label>
      <label class="check"><input type="radio" name="fc-when" value="start"> From the beginning <span class="muted">(for ships that have not made a trip before this date, wherever they are)</span></label></div>` : ''}
    <input type="search" class="fc-find" placeholder="Find by name" aria-label="Find by name" autocomplete="off" spellcheck="false">
    <div class="fc-list" role="${one ? 'radiogroup' : 'group'}"></div><div class="msg err" data-f="why" hidden></div></div>`);
  if (extra) body.prepend(extra);
  const foot = h('<div class="btn-row"><span class="spacer"></span><button class="btn" data-a="cancel">Cancel</button><button class="btn primary" data-a="ok"></button></div>');
  const m = openModal({ title, body, footer: foot, className: 'fleet-modal' });
  const list = body.querySelector('.fc-list'), find = body.querySelector('.fc-find'), okBtn = foot.querySelector('[data-a=ok]'), why = body.querySelector('[data-f=why]');
  const picked = new Set();
  const fromStart = () => when && body.querySelector('input[name=fc-when]:checked').value === 'start';
  function draw() {
    const g = groupsNow(store.get()), all = rows(fromStart()), q = find.value.trim().toLowerCase();
    for (const id of [...picked]) if (!all.some((r) => r.id === id && !r.no)) picked.delete(id);
    const shown = all.filter((r) => !q || r.o.name.toLowerCase().includes(q)).sort((a, b) => !!a.no - !!b.no);
    list.innerHTML = shown.map((r) => `<label class="fc-row${r.no ? ' no' : ''}"${r.no ? ` title="${esc(r.no)}"` : ''}><input type="${one ? 'radio' : 'checkbox'}" name="fc-pick" value="${esc(r.id)}" ${picked.has(r.id) ? 'checked' : ''} ${r.no ? 'disabled' : ''}>${glyph(r.o, g.colorOf(r.id))}<span class="fc-name">${esc(r.o.name)}</span><span class="muted">${esc(r.note)}</span></label>`).join('')
      || `<p class="muted">${esc(all.length ? 'Nothing by that name.' : none ?? 'There is nothing to choose.')}</p>`;
    const can = all.filter((r) => !r.no);
    if (!one && can.length > 2 && !q) list.insertAdjacentHTML('afterbegin', `<button type="button" class="btn small fc-all">${picked.size === can.length ? 'Choose none' : `Choose all ${can.length}`}</button>`);
    okBtn.textContent = ok(picked.size);
    okBtn.disabled = !picked.size;
  }
  list.addEventListener('change', (ev) => { const id = ev.target.value; if (one) picked.clear(); if (ev.target.checked) picked.add(id); else picked.delete(id); why.hidden = true; okBtn.textContent = ok(picked.size); okBtn.disabled = !picked.size; });
  list.addEventListener('click', (ev) => { if (!ev.target.closest('.fc-all')) return; const can = rows(fromStart()).filter((r) => !r.no); if (picked.size === can.length) picked.clear(); else for (const r of can) picked.add(r.id); draw(); });
  find.addEventListener('input', draw);
  body.querySelector('.fc-when')?.addEventListener('change', () => { why.hidden = true; draw(); });
  foot.querySelector('[data-a=cancel]').addEventListener('click', () => m.close());
  okBtn.addEventListener('click', () => {
    const no = done([...picked], fromStart());
    if (no) { why.textContent = no; why.hidden = false; return; }
    m.close();
  });
  draw();
  find.focus();
  return m;
}

/** The rows of ships that could go into a fleet; those that cannot now say why, in a few words. */
function shipRows(fleet, fromStart) {
  const s = store.get(), { ctx, jd } = s, g = groupsNow(s);
  return s.objects.filter((o) => FLEET_SHIPS.has(o.type) && g.fleetOf(o.id) !== fleet?.id).map((o) => {
    const inOne = g.fleetOf(o.id), note = inOne ? `in ${nameOf(inOne, ctx)}` : whereShort(o, jd, ctx);
    let no = null;
    if (fromStart) no = isSetAside(o.id, ctx) ? 'It is set aside.' : staysOf(o).length ? 'It has been in a fleet already.' : neverMoved(o, jd) ? null : 'It has made a trip before this date.';
    else no = whyNotJoin(o, fleet, jd, ctx);
    return { id: o.id, o, note, no };
  });
}

/** Put them in and say so; or say why not. */
function join(app, ids, fleetId, fromStart) {
  const s = store.get(), before = groupsNow(s), fleet = s.ctx.byId.get(fleetId);
  const circle = joinProblem(s.objects, ids, fleetId, fromStart ? null : s.jd, s.ctx);
  if (circle) return `That would close a circle. ${circle}`;
  const attach = isFleet(s.ctx.byId.get(ids[0])), later = fromStart ? [] : ids.map((id) => [id, laterPlans(s.ctx.byId.get(id), s.jd, s.ctx)]).filter((x) => x[1]);
  const step = joinFleetNow(ids, fleetId, { fromStart });
  const news = newsText(), one = ids.length === 1, from = before.fleetOf(ids[0]);
  const f = attach ? null : s.factions.find((x) => x.id === before.factionOf(fleetId)), changed = f && ids.some((id) => before.factionOf(id) !== f.id);
  const dropped = later.length ? `${later.length === 1 ? `What ${nameOf(later[0][0], s.ctx)} was to do afterwards (${later[0][1]}) is` : `What ${later.length} of them were to do afterwards is`} taken off.` : '';
  app.undoToast(said(attach ? `${some(namesOf(ids))} ${one ? 'travels' : 'travel'} with ${fleet.name} from now on. ${fleet.name} sets the course.` : `${some(namesOf(ids))} ${one ? 'is' : 'are'} in ${fleet.name}${fromStart ? ', from the beginning' : ''}${from && !attach && one ? `, and no longer in ${nameOf(from, s.ctx)}` : ''}.`,
    changed ? `In a fleet a ship has the fleet's faction: ${f.name}.` : '', dropped, news), step, { ms: 10000 });
  return null;
}

/** "Add ships…" on a fleet's card. */
export function askAddShips(app, fleetId) {
  const fleet = store.get().ctx.byId.get(fleetId);
  if (!fleet) return;
  choose({
    title: `Add ships to ${fleet.name}`, when: true,
    intro: 'A ship can join on a date when it is where the fleet is. What it did before stays as it was; from then on it goes where the fleet goes.',
    rows: (start) => shipRows(fleet, start), ok: (n) => (n ? `Put ${count(n, 'ship')} in` : 'Put in'), none: 'There are no other ships.',
    done: (ids, start) => join(app, ids, fleetId, start),
  });
}

/** "Put in a fleet…" on a ship's card, or "Attach to a fleet…" on a fleet's. */
export function askJoin(app, ids) {
  const s = store.get(), objs = ids.map((id) => s.ctx.byId.get(id)).filter(Boolean);
  if (!objs.length) return;
  const attach = isFleet(objs[0]), who = some(objs.map((o) => o.name));
  choose({
    title: attach ? `Attach ${who} to a fleet` : `Put ${who} in a fleet`, one: true, when: !attach && objs.every((o) => neverMoved(o, s.jd) && !staysOf(o).length),
    intro: attach ? `The two then travel as one body until you detach them. Each stays a fleet of its own, with its name, its faction and its ships; the fleet chosen here sets the course.`
      : 'It then goes where the fleet goes, until you detach it. A fleet can be joined on a date when it is at the same place.',
    rows: (start) => {
      const g = groupsNow(store.get());
      return store.get().objects.filter((f) => isFleet(f) && !ids.includes(f.id)).map((f) => ({
        id: f.id, o: f, note: `${g.shipsOf(f.id).length ? `×${g.shipsOf(f.id).length} · ` : ''}${whereShort(f, s.jd, s.ctx)}`,
        no: start ? null : objs.map((o) => whyNotJoin(o, f, s.jd, s.ctx)).find(Boolean) ?? null,
      }));
    },
    none: 'There is no fleet yet. “New fleet…” makes one.', ok: () => (attach ? 'Attach' : 'Put in this fleet'),
    done: ([fleetId], start) => join(app, ids, fleetId, start),
  });
}

/** Where a new fleet would be that is made of these ships: { motion } or { no: why not }. */
function commonPlace(ids) {
  const s = store.get(), { ctx, jd } = s, objs = ids.map((id) => ctx.byId.get(id)).filter(Boolean);
  if (!objs.length) return { no: 'Choose the ships first.' };
  for (const o of objs) {
    if (isSetAside(o.id, ctx)) return { no: `${o.name} is set aside: it has no place.` };
    if (!existsAt(o, jd)) return { no: `${o.name} does not exist on this date.` };
    if (o !== objs[0] && !areTogether(o, objs[0], jd, ctx)) return { no: `${o.name} is not where ${objs[0].name} is on this date. Ships that form a fleet are at one place.` };
  }
  const world = hostWorldId(objs[0].id, jd, ctx);
  return world ? { motion: { kind: 'colocated', parent: world, label: 'In orbit (unspecified)' }, where: nameOf(world, ctx) } : { no: `${objs[0].name} is under way or out in space on this date. A fleet is formed at a world: choose a date when its ships are at one.` };
}

/** "New fleet…": a name and the ships it is made of. `ids`: ships already chosen. */
export function askNewFleet(app, ids = []) {
  const s = store.get(), g = groupsNow(s);
  const extra = h(`<label class="fc-newname">Name <input maxlength="80" value="" placeholder="e.g. Third Fleet" aria-label="Name of the new fleet"></label>`), name = extra.querySelector('input');
  if (ids.length > 1) {
    const place = commonPlace(ids);
    const body = h(`<div class="fleet-choose"><p class="muted">${esc(some(namesOf(ids), 6))} ${place.no ? '' : `at ${esc(place.where)}`}: from this date on (${esc(day(s.jd))}) they travel as one.</p><div class="msg err" data-f="why" hidden></div></div>`);
    body.prepend(extra);
    const foot = h('<div class="btn-row"><span class="spacer"></span><button class="btn" data-a="cancel">Cancel</button><button class="btn primary" data-a="ok">Make the fleet</button></div>');
    const m = openModal({ title: 'New fleet', body, footer: foot, className: 'fleet-modal' }), why = body.querySelector('[data-f=why]');
    const go = () => { const no = place.no ?? make(ids, false); if (no) { why.textContent = no; why.hidden = false; } else m.close(); };
    if (place.no) { why.textContent = place.no; why.hidden = false; foot.querySelector('[data-a=ok]').disabled = true; }
    foot.querySelector('[data-a=cancel]').addEventListener('click', () => m.close());
    foot.querySelector('[data-a=ok]').addEventListener('click', go);
    name.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') go(); });
    name.focus();
    return;
  }
  function make(list, fromStart) {
    const at = store.get(), place = commonPlace(list);
    if (place.no) return place.no;
    const first = at.ctx.byId.get(list[0]), faction = g.factionOf(list[0]);
    const fleet = { id: newId(), name: name.value.trim() || 'New fleet', type: 'fleet', color: first.color, notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true, motion: place.motion, ...(first.drive ? { drive: first.drive } : {}), ...(faction ? { faction } : {}) };
    const step = formFleet(fleet, list, { fromStart });
    app.undoToast(`${fleet.name} is formed at ${place.where} with ${count(list.length, 'ship')}${fromStart ? '' : ', from this date on'}. Select it to send it somewhere. ${newsText()}`.trim(), step, { ms: 9000 });
    app.pick(fleet.id);
    return null;
  }
  choose({
    title: 'New fleet', when: true, extra, intro: 'Choose the ships it is made of. They are at one place on this date, and travel as one from then on.',
    rows: (start) => store.get().objects.filter((o) => FLEET_SHIPS.has(o.type)).map((o) => ({ id: o.id, o, note: g.fleetOf(o.id) ? `in ${nameOf(g.fleetOf(o.id), s.ctx)}` : whereShort(o, s.jd, s.ctx),
      no: isSetAside(o.id, s.ctx) ? 'It is set aside.' : !hostWorldId(o.id, s.jd, s.ctx) ? 'It is not at a world on this date.' : g.fleetOf(o.id) ? 'It is in a fleet. Detach it first.' : start && (staysOf(o).length || !neverMoved(o, s.jd)) ? 'It has made a trip before this date.' : null })),
    ok: (n) => (n ? `Make a fleet of ${count(n, 'ship')}` : 'Make the fleet'), done: make, none: 'There are no ships yet.',
  });
  name.focus();
}

// ---------------------------------------------------------------------------------------------- factions

/**
 * Put objects in a faction (null: in none). The first faction of anything counts for the whole story, and so does taking
 * it out. A change from one faction to another asks since when, and offers both without preferring either.
 * @returns {Promise<boolean>} false when he thought better of it
 */
export async function changeFaction(app, ids, factionId) {
  const s = store.get(), g = groupsNow(s), f = s.factions.find((x) => x.id === factionId) ?? null;
  const own = ids.filter((id) => { const o = s.ctx.byId.get(id); return o && (isFleet(o) || !g.fleetOf(id)); }).filter((id) => g.factionOf(id) !== factionId);
  if (!own.length) return false;
  const from = [...new Set(own.map((id) => g.factionOf(id)).filter(Boolean))];
  let since = null;
  if (f && from.length) {
    since = await askSince(own.filter((id) => g.factionOf(id)), from.map((id) => s.factions.find((x) => x.id === id).name), f.name, s.jd);
    if (since === undefined) return false;
  }
  const names = namesOf(own), dated = own.filter((id) => g.factionOf(id));
  // (those that had none get it for the whole story, whatever is answered for the others)
  const who = own.length === 1 ? names[0] : `${own.length} objects`;
  const step = history.step(f ? `put ${who} in ${f.name}` : `take ${who} out of ${from.length === 1 ? s.factions.find((x) => x.id === from[0]).name : 'their factions'}`, () => {
    if (since != null) { assignFaction(dated, factionId, since); assignFaction(own.filter((id) => !dated.includes(id)), factionId); } else assignFaction(own, factionId);
  });
  app.undoToast(f ? `${some(names)} ${own.length === 1 ? 'is' : 'are'} in ${f.name}${since != null ? ` from ${day(since)} on` : ''}.` : `${some(names)} ${own.length === 1 ? 'is' : 'are'} in no faction, with ${own.length === 1 ? 'its' : 'their'} own colour again.`, step);
  return true;
}
/** Since when? A date, null for the whole story, undefined when he closes the question. */
function askSince(ids, from, to, jd) {
  return new Promise((resolve) => {
    let answer;
    const one = ids.length === 1, body = h(`<div class="delete-question"><p><b>${esc(some(namesOf(ids)))}</b> ${one ? 'is' : 'are'} in ${esc(some(from))}. Since when ${one ? 'is it' : 'are they'} in <b>${esc(to)}</b>?</p>
      <div class="since-choice"><button class="btn" data-a="date"><b>From this date on</b><span class="muted">From ${esc(day(jd))}. The days before keep ${esc(some(from))} and its colour.</span></button>
      <button class="btn" data-a="all"><b>For the whole story</b><span class="muted">As if it had never been anything else.</span></button></div></div>`);
    const foot = h('<div class="btn-row"><span class="spacer"></span><button class="btn" data-a="cancel">Cancel</button></div>');
    const m = openModal({ title: 'A change of faction', body, footer: foot, className: 'fleet-modal', onClose: () => resolve(answer) });
    body.addEventListener('click', (ev) => { const a = ev.target.closest('[data-a]')?.dataset.a; if (!a) return; answer = a === 'date' ? jd : null; m.close(); });
    foot.querySelector('[data-a=cancel]').addEventListener('click', () => m.close());
    m.dialog.focus(); // (no button is the default)
  });
}
