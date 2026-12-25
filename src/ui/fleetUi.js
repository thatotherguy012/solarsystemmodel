// What can be done with fleets and factions, wherever it is asked for (the inspector, the ship's commands, the faction
// panel, the forms): the dialogs, the one question about a change of faction, and the lines that say what happened, each
// with its Undo. The rules are in src/sim/fleets.js, the steps of the history in src/sim/store.js.
import '../styles-factions.css';
import { store, history, newId, assignFaction, joinFleetNow, leaveFleetNow, formFleet, takeFleetNews } from '../sim/store.js';
import { groupsNow, isFleet, FLEET_SHIPS, whyNotJoin, joinProblem, neverMoved, staysOf, stayAt, laterPlans, areTogether, ownFactionAt, nextFactionChange } from '../sim/fleets.js';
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
  for (const key of new Set((n.ended ?? []).map((m) => `${m.fleet}|${m.jd}`))) {
    const them = n.ended.filter((m) => `${m.fleet}|${m.jd}` === key);
    out.push(`${some(namesOf(them.map((m) => m.id)))} ${them.length === 1 ? 'leaves' : 'leave'} ${nameOf(them[0].fleet, store.get().ctx)} on ${day(them[0].jd)}, when it ends.`);
  }
  for (const m of n.missed.slice(0, 3)) out.push(`${nameOf(m.id, store.get().ctx)} can no longer join ${nameOf(m.fleet, store.get().ctx)} on ${day(m.jd)}, and stays where it was.`);
  if (n.missed.length > 3) out.push(`${n.missed.length - 3} more can no longer join either.`);
  return out.join(' ');
}
/** "Kestrel has left Second Fleet." for ships that were in a fleet before a change and are not now. `before`: groupsNow then. */
export function leftText(before, ids) {
  const now = groupsNow(store.get()), gone = ids.filter((id) => before.fleetOf(id) && now.fleetOf(id) !== before.fleetOf(id));
  if (!gone.length) return '';
  const fleets = [...new Set(gone.map((id) => before.fleetOf(id)))];
  return said(`${some(namesOf(gone))} ${gone.length === 1 ? 'has' : 'have'} left ${some(namesOf(fleets), 2)}.`, keeps(gone));
}
const said = (...parts) => parts.filter(Boolean).join(' ');
/** "It stays with Navy.": ships that have left a fleet are in its faction from then on. */
function keeps(ids) {
  const s = store.get(), g = groupsNow(s), ships = ids.filter((id) => !isFleet(s.ctx.byId.get(id))), of = [...new Set(ships.map((id) => g.factionOf(id)))];
  const f = of.length === 1 ? s.factions.find((x) => x.id === of[0]) : null;
  return f ? `${ships.length === 1 ? 'It stays' : 'They stay'} with ${f.name}.` : of.length > 1 ? 'Each stays with the faction of its fleet.' : '';
}

/**
 * What these would no longer do if they were put in a fleet: every planned trip after a date (null: every trip), ship by ship.
 * @returns {{id:string, name:string, text:string}[]}
 */
const takenOff = (ids, jd) => { const { ctx } = store.get(); return ids.map((id) => ({ id, name: nameOf(id, ctx), text: laterPlans(ctx.byId.get(id), jd, ctx)?.text })).filter((x) => x.text); };
const offText = (off) => (off.length ? `Taken off: ${off.slice(0, 3).map((x) => `${x.name} (${x.text})`).join(', ')}${off.length > 3 ? `, and the trips of ${off.length - 3} more` : ''}.` : '');
/**
 * What putting these in a fleet does besides, for the question: the trips it takes off, each ship by name, and the faction they come
 * into. `faction`: the fleet's (null: none). `since`: the date from which on, as it reads in the sentence.
 */
function effects(ids, jd, faction, since) {
  if (!ids.length) return '';
  const s = store.get(), g = groupsNow(s), off = takenOff(ids, jd), ships = ids.filter((id) => !isFleet(s.ctx.byId.get(id)) && (jd == null || jd === s.jd ? g.factionOf(id) : ownFactionAt(s.ctx.byId.get(id), jd)) !== faction);
  const f = s.factions.find((x) => x.id === faction), one = ships.length === 1;
  return `${ships.length ? `<p data-f="becomes">In a fleet a ship has the fleet’s faction: ${esc(some(namesOf(ships)))} ${one ? 'becomes' : 'become'} <b>${esc(f?.name ?? 'a ship of no faction')}</b> ${since}, and ${one ? 'stays' : 'stay'} so after leaving it.</p>` : ''}
    ${off.length ? `<div data-f="off"><p>${off.length === 1 ? 'This planned trip is' : 'These planned trips are'} <b>taken off</b>:</p><ul>${off.map((x) => `<li>${esc(x.name)}: ${esc(x.text)}</li>`).join('')}</ul></div>` : ''}`;
}
/** Say it in the dialog, and let the keyboard and the eye rest on Cancel when trips would go. */
function showEffects(foot, html) {
  const box = foot.querySelector('[data-f=also]');
  html = html.trim();
  box.innerHTML = html;
  box.hidden = !html;
  const risky = html.includes('data-f="off"');
  foot.querySelector('[data-a=ok]').classList.toggle('primary', !risky);
  foot.querySelector('[data-a=cancel]').classList.toggle('primary', risky);
}
/** Enter in a box of the dialog presses the button that is the default. */
const enterIsDefault = (body, foot) => body.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target.matches('input')) { ev.preventDefault(); const b = foot.querySelector('.btn.primary'); if (!b.disabled) b.click(); } });

// ---------------------------------------------------------------------------------------------- leaving

/** Take ships out of their fleet, or a fleet from the one it travels with, on the clock's date. */
export function detach(app, ids) {
  const s = store.get(), before = groupsNow(s), list = ids.filter((id) => before.fleetOf(id));
  if (!list.length) return null;
  const from = before.fleetOf(list[0]), brief = list.every((id) => stayAt(s.ctx.byId.get(id), s.jd)?.from === s.jd), step = leaveFleetNow(list);
  if (step == null) return null;
  const now = store.get(), g = groupsNow(now), again = brief ? g.fleetOf(list[0]) : null, one = list.length === 1, o = now.ctx.byId.get(list[0]), where = whereShort(o, now.jd, now.ctx);
  const then = /^→ /.test(where) ? `${one ? 'It goes on to' : 'They go on to'} ${where.slice(2)} and ${one ? 'stays' : 'stay'} there until you give ${one ? 'it' : 'them'} a course.`
    : where === 'drifting' ? `${one ? 'It drifts' : 'They drift'} on.` : `${one ? 'It stays' : 'They stay'} at ${where === 'in space' ? 'this point in space' : where}.`;
  // (put in and taken out at one moment: as if it had never been in it)
  const f = brief && one && now.factions.find((x) => x.id === g.factionOf(list[0]));
  return app.undoToast(said(`${some(namesOf(list))} ${one ? 'has' : 'have'} left ${nameOf(from, s.ctx)}.`, again ? `${one ? 'It is' : 'They are'} in ${nameOf(again, now.ctx)} again, as before.` : then,
    brief ? (f ? `It is in ${f.name}, as before.` : '') : keeps(list), newsText()), step, { ms: 9000 });
}

// ---------------------------------------------------------------------------------------------- choosing from a list

/**
 * A list to choose from: a search box, rows with tick boxes (or one choice), and what cannot be chosen, greyed, with why.
 * @param {{title:string, intro:string, one?:boolean, when?:boolean, rows:(fromStart:boolean)=>{id:string, o:Object, note:string, no:string|null}[],
 *   ok:(n:number)=>string, done:(ids:string[], fromStart:boolean)=>string|null, also:(ids:string[], fromStart:boolean)=>string, extra?:HTMLElement}} o
 *   when: ask from which date on (a string: what "from the beginning" means here); done: returns why it could not be done, or null;
 *   also: what it does besides, in HTML (see effects)
 */
function choose({ title, intro, one = false, when = false, rows, ok, done, also, extra = null, none }) {
  const { jd } = store.get();
  const body = h(`<div class="fleet-choose"><p class="muted">${intro}</p>
    ${when ? `<div class="fc-when" role="radiogroup" aria-label="Since when">
      <label class="check"><input type="radio" name="fc-when" value="now" checked> From this date on <span class="muted">(${esc(day(jd))})</span></label>
      <label class="check"><input type="radio" name="fc-when" value="start"> ${typeof when === 'string' ? when : 'From the beginning <span class="muted">(for ships that have not made a trip before this date, wherever they are)</span>'}</label></div>` : ''}
    <input type="search" class="fc-find" placeholder="Find by name" aria-label="Find by name" autocomplete="off" spellcheck="false">
    <div class="fc-list" role="${one ? 'radiogroup' : 'group'}"></div><div class="msg err" data-f="why" hidden></div></div>`);
  if (extra) body.prepend(extra);
  const foot = h('<div class="fc-foot"><div class="fc-also" data-f="also" role="status" hidden></div><div class="btn-row"><span class="spacer"></span><button class="btn" data-a="cancel">Cancel</button><button class="btn primary" data-a="ok"></button></div></div>');
  const m = openModal({ title, body, footer: foot, className: 'fleet-modal' });
  const list = body.querySelector('.fc-list'), find = body.querySelector('.fc-find'), okBtn = foot.querySelector('[data-a=ok]'), why = body.querySelector('[data-f=why]');
  const picked = new Set();
  const fromStart = () => when && body.querySelector('input[name=fc-when]:checked').value === 'start';
  function picks() {
    okBtn.textContent = ok(picked.size);
    okBtn.disabled = !picked.size;
    showEffects(foot, also([...picked], fromStart()));
  }
  function draw() {
    const g = groupsNow(store.get()), all = rows(fromStart()), q = find.value.trim().toLowerCase();
    for (const id of [...picked]) if (!all.some((r) => r.id === id && !r.no)) picked.delete(id);
    const shown = all.filter((r) => !q || r.o.name.toLowerCase().includes(q)).sort((a, b) => !!a.no - !!b.no);
    list.innerHTML = shown.map((r) => `<label class="fc-row${r.no ? ' no' : ''}"${r.no ? ` title="${esc(r.no)}"` : ''}><input type="${one ? 'radio' : 'checkbox'}" name="fc-pick" value="${esc(r.id)}" ${picked.has(r.id) ? 'checked' : ''} ${r.no ? 'disabled' : ''}>${glyph(r.o, g.colorOf(r.id))}<span class="fc-name">${esc(r.o.name)}</span><span class="muted">${esc(r.note)}</span></label>`).join('')
      || `<p class="muted">${esc(all.length ? 'Nothing by that name.' : none ?? 'There is nothing to choose.')}</p>`;
    const can = all.filter((r) => !r.no);
    if (!one && can.length > 2 && !q) list.insertAdjacentHTML('afterbegin', `<button type="button" class="btn small fc-all">${picked.size === can.length ? 'Choose none' : `Choose all ${can.length}`}</button>`);
    picks();
  }
  list.addEventListener('change', (ev) => { const id = ev.target.value; if (one) picked.clear(); if (ev.target.checked) picked.add(id); else picked.delete(id); why.hidden = true; picks(); });
  list.addEventListener('click', (ev) => { if (!ev.target.closest('.fc-all')) return; const can = rows(fromStart()).filter((r) => !r.no); if (picked.size === can.length) picked.clear(); else for (const r of can) picked.add(r.id); draw(); });
  find.addEventListener('input', draw);
  body.querySelector('.fc-when')?.addEventListener('change', () => { why.hidden = true; draw(); });
  foot.querySelector('[data-a=cancel]').addEventListener('click', () => m.close());
  okBtn.addEventListener('click', () => {
    const no = done([...picked], fromStart());
    if (no) { why.textContent = no; why.hidden = false; return; }
    m.close();
  });
  enterIsDefault(body, foot);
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
    if (fromStart && fleet.existsFromJd != null) no = whyNotJoin(o, fleet, fleet.existsFromJd, ctx); // (from the day it was formed)
    else if (fromStart) no = isSetAside(o.id, ctx) ? 'It is set aside.' : staysOf(o).length ? 'It has been in a fleet already.' : neverMoved(o, jd) ? null : 'It has made a trip before this date.';
    else no = whyNotJoin(o, fleet, jd, ctx);
    return { id: o.id, o, note, no };
  });
}

/** Put them in and say so; or say why not. */
function join(app, ids, fleetId, fromStart) {
  const s = store.get(), before = groupsNow(s), fleet = s.ctx.byId.get(fleetId);
  const since = fromStart ? fleet.existsFromJd ?? null : s.jd, circle = joinProblem(s.objects, ids, fleetId, since, s.ctx);
  if (circle) return `That would close a circle. ${circle}`;
  const attach = isFleet(s.ctx.byId.get(ids[0])), off = takenOff(ids, since);
  const step = joinFleetNow(ids, fleetId, { fromStart });
  const news = newsText(), one = ids.length === 1, from = before.fleetOf(ids[0]);
  const f = attach ? null : s.factions.find((x) => x.id === before.factionOf(fleetId)), changed = f && ids.some((id) => before.factionOf(id) !== f.id);
  app.undoToast(said(attach ? `${some(namesOf(ids))} ${one ? 'travels' : 'travel'} with ${fleet.name} from now on. ${fleet.name} sets the course.` : `${some(namesOf(ids))} ${one ? 'is' : 'are'} in ${fleet.name}${since == null ? ', from the beginning' : fromStart ? `, from ${day(since)} on, the day it was formed` : ''}${from && !attach && one ? `, and no longer in ${nameOf(from, s.ctx)}` : ''}.`,
    changed ? `In a fleet a ship has the fleet's faction: ${f.name}.` : '', offText(off), news), step, { ms: 10000 });
  return null;
}

/** "Add ships…" on a fleet's card. */
export function askAddShips(app, fleetId) {
  const fleet = store.get().ctx.byId.get(fleetId);
  if (!fleet) return;
  choose({
    title: `Add ships to ${fleet.name}`, when: fleet.existsFromJd != null ? `From the day it was formed <span class="muted">(${esc(day(fleet.existsFromJd))}; for ships that were where it was on that day)</span>` : true,
    also: (ids, start) => { const jd = start ? fleet.existsFromJd ?? null : store.get().jd; return effects(ids, jd, ownFactionAt(fleet, jd ?? store.get().jd), jd == null ? 'from the beginning' : `from ${day(jd)} on`); },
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
        no: start && f.existsFromJd == null ? null : objs.map((o) => whyNotJoin(o, f, start ? f.existsFromJd : s.jd, s.ctx)).find(Boolean) ?? null,
      }));
    },
    also: ([fleetId], start) => {
      const f = s.ctx.byId.get(fleetId);
      if (!f) return '';
      const jd = start ? f.existsFromJd ?? null : s.jd;
      return effects(ids, jd, ownFactionAt(f, jd ?? s.jd), jd == null ? 'from the beginning' : `from ${day(jd)} on`);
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
    const foot = h('<div class="fc-foot"><div class="fc-also" data-f="also" role="status" hidden></div><div class="btn-row"><span class="spacer"></span><button class="btn" data-a="cancel">Cancel</button><button class="btn primary" data-a="ok">Make the fleet</button></div></div>');
    const m = openModal({ title: 'New fleet', body, footer: foot, className: 'fleet-modal' }), why = body.querySelector('[data-f=why]');
    const go = () => { const no = place.no ?? make(ids, false); if (no) { why.textContent = no; why.hidden = false; } else m.close(); };
    if (place.no) { why.textContent = place.no; why.hidden = false; foot.querySelector('[data-a=ok]').disabled = true; }
    foot.querySelector('[data-a=cancel]').addEventListener('click', () => m.close());
    foot.querySelector('[data-a=ok]').addEventListener('click', go);
    if (!place.no) showEffects(foot, formedOf(ids, false));
    enterIsDefault(body, foot);
    name.focus();
    return;
  }
  /** (a new fleet has the faction of the first ship it is made of) */
  function formedOf(list, fromStart) { return effects(list, fromStart ? null : s.jd, g.factionOf(list[0]), fromStart ? 'from the beginning' : `from ${day(s.jd)} on`); }
  function make(list, fromStart) {
    const at = store.get(), place = commonPlace(list), off = takenOff(list, fromStart ? null : s.jd);
    if (place.no) return place.no;
    const first = at.ctx.byId.get(list[0]), faction = g.factionOf(list[0]);
    const fleet = { id: newId(), name: name.value.trim() || 'New fleet', type: 'fleet', color: first.color, notes: '', tags: [], existsFromJd: null, existsUntilJd: null, showPath: true, motion: place.motion, ...(first.drive ? { drive: first.drive } : {}), ...(faction ? { faction } : {}) };
    const step = formFleet(fleet, list, { fromStart });
    app.undoToast(`${fleet.name} is formed at ${place.where} with ${count(list.length, 'ship')}${fromStart ? '' : ', from this date on'}. Select it to send it somewhere. ${said(offText(off), newsText())}`.trim(), step, { ms: off.length ? 12000 : 9000 });
    app.pick(fleet.id);
    return null;
  }
  choose({
    title: 'New fleet', when: true, extra, intro: 'Choose the ships it is made of. They are at one place on this date, and travel as one from then on.',
    rows: (start) => store.get().objects.filter((o) => FLEET_SHIPS.has(o.type)).map((o) => ({ id: o.id, o, note: g.fleetOf(o.id) ? `in ${nameOf(g.fleetOf(o.id), s.ctx)}` : whereShort(o, s.jd, s.ctx),
      no: isSetAside(o.id, s.ctx) ? 'It is set aside.' : !hostWorldId(o.id, s.jd, s.ctx) ? 'It is not at a world on this date.' : g.fleetOf(o.id) ? 'It is in a fleet. Detach it first.' : start && (staysOf(o).length || !neverMoved(o, s.jd)) ? 'It has made a trip before this date.' : null })),
    also: (list, start) => (list.length ? formedOf(list, start) : ''),
    ok: (n) => (n ? `Make a fleet of ${count(n, 'ship')}` : 'Make the fleet'), done: make, none: 'There are no ships yet.',
  });
  name.focus();
}

// ---------------------------------------------------------------------------------------------- factions

/**
 * Put objects in a faction (null: in none). A first faction, for something that has never been in one, counts for the whole story and
 * asks nothing. Any other change, leaving a faction included, asks since when, and offers both without preferring either: from this
 * date on (until the next change that is noted, which stays, as the days before do), or for the whole story.
 * @returns {Promise<boolean>} false when he thought better of it
 */
export async function changeFaction(app, ids, factionId) {
  const s = store.get(), g = groupsNow(s), f = s.factions.find((x) => x.id === factionId) ?? null, objOf = (id) => s.ctx.byId.get(id);
  const own = ids.filter((id) => objOf(id) && (isFleet(objOf(id)) || !g.fleetOf(id))).filter((id) => g.factionOf(id) !== (f?.id ?? null));
  if (!own.length) return false;
  const dated = own.filter((id) => g.factionOf(id) || objOf(id).factionWas?.length);
  let since = null;
  if (dated.length) {
    since = await askSince(dated, f, s.jd);
    if (since === undefined) return false;
  }
  const names = namesOf(own), one = own.length === 1, who = one ? names[0] : `${own.length} objects`, from = [...new Set(own.map((id) => g.factionOf(id)).filter(Boolean))];
  const next = one && since != null ? nextFactionChange(objOf(own[0]), since) : null;
  // (those that never had one get it for the whole story, whatever is answered for the others)
  const step = history.step(f ? `put ${who} in ${f.name}` : `take ${who} out of ${from.length === 1 ? s.factions.find((x) => x.id === from[0]).name : 'their factions'}`, () => {
    if (since != null) { assignFaction(dated, factionId, since); assignFaction(own.filter((id) => !dated.includes(id)), factionId); } else assignFaction(own, factionId);
  });
  const when = since == null ? '' : next ? ` from ${day(since)} until ${day(next.jd)}` : ` from ${day(since)} on`;
  app.undoToast(`${some(names)} ${one ? 'is' : 'are'} in ${f ? f.name : 'no faction'}${when}${f ? '' : `, with ${one ? 'its' : 'their'} own colour`}.`, step);
  return true;
}
/** Since when? A date, null for the whole story, undefined when he closes the question. `f`: the faction they come into, null for none. */
function askSince(ids, f, jd) {
  return new Promise((resolve) => {
    const s = store.get(), g = groupsNow(s), objs = ids.map((id) => s.ctx.byId.get(id)), one = ids.length === 1;
    const nameIn = (id) => s.factions.find((x) => x.id === id)?.name ?? 'no faction', these = (list) => esc(some([...new Set(list)]));
    const next = objs.map((o) => nextFactionChange(o, jd)), later = next.filter(Boolean), noted = objs.flatMap((o) => (o.factionWas ?? []).map((w) => w.until));
    // (what the days before and the days after keep: both are said, so that nothing changes that he has not been told of)
    const before = `The days before keep ${these(objs.map((o) => nameIn(ownFactionAt(o, jd - 1e-6))))}.`;
    const after = !later.length ? '' : one ? ` From ${esc(day(next[0].jd))} on it is in ${esc(nameIn(next[0].faction))}, as noted.` : ` Changes noted for later dates stay (${later.length === 1 ? 'one of them has one' : `${later.length} of them have some`}).`;
    const forgets = noted.length ? ` ${one ? `The ${noted.length === 1 ? 'change noted for' : 'changes noted for'} ${esc(some(noted.map(day)))} ${noted.length === 1 ? 'is' : 'are'}` : 'The changes noted for single dates are'} forgotten.` : '';
    let answer;
    const body = h(`<div class="delete-question"><p><b>${esc(some(namesOf(ids)))}</b> ${one ? 'is' : 'are'} in ${these(ids.map((id) => nameIn(g.factionOf(id))))} on this date. Since when ${one ? 'is it' : 'are they'} in <b>${esc(f?.name ?? 'no faction')}</b>?</p>
      <div class="since-choice"><button class="btn" data-a="date"><b>From this date on</b><span class="muted">From ${esc(day(jd))}${one && next[0] ? ` until ${esc(day(next[0].jd))}` : ''}. ${before}${after}</span></button>
      <button class="btn" data-a="all"><b>For the whole story</b><span class="muted">As if ${one ? 'it' : 'they'} had never been anything else.${forgets}</span></button></div></div>`);
    const foot = h('<div class="btn-row"><span class="spacer"></span><button class="btn" data-a="cancel">Cancel</button></div>');
    const m = openModal({ title: 'A change of faction', body, footer: foot, className: 'fleet-modal', onClose: () => resolve(answer) });
    body.addEventListener('click', (ev) => { const a = ev.target.closest('[data-a]')?.dataset.a; if (!a) return; answer = a === 'date' ? jd : null; m.close(); });
    foot.querySelector('[data-a=cancel]').addEventListener('click', () => m.close());
    m.dialog.focus(); // (no button is the default)
  });
}
