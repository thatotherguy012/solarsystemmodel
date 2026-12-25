// Round 2 prototype: factions, fleets that hold ships, one filter, a timeline that folds, names that fold.
// Pretend data: `faction` and `fleet` on the objects and the list of factions live only here.
window.__startFactions = (story) => {
  const { $, app, store, icon, el, ssm, popup, setTime } = window.__proto;
  const A = ssm.app, V = A.view, api = ssm.api, C = V._debug.custom;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const SHIPS = new Set(['ship', 'probe']);
  let factions = story.factions.map((f) => ({ ...f }));
  const facOf = (id) => factions.find((f) => f.id === id) ?? null;
  const obj = (id) => store.get().ctx.byId.get(id);
  const nameAt = (id) => obj(id)?.name ?? api.getBody(id)?.name ?? id;
  const fleetOf = (o) => (o?.fleet ? obj(o.fleet) : null);
  const membersOf = (id) => store.get().objects.filter((o) => o.fleet === id);
  const top = (o) => fleetOf(o) ?? o;                       // the thing that is drawn: a fleet stands for its ships
  const shipsIn = (o) => (o.type === 'fleet' ? membersOf(o.id).length : SHIPS.has(o.type) ? 1 : 0);
  const patch = (id, p) => store.set({ objects: store.get().objects.map((o) => (o.id === id ? { ...o, ...p } : o)) });

  // ---------------------------------------------------------------- dates
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const D = (jd) => new Date((jd - 2440587.5) * 864e5), J = (ms) => ms / 864e5 + 2440587.5;
  const dayText = (jd) => { const d = D(jd); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
  const short = (jd) => { const d = D(jd); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]}`; };
  const gap = (days) => { const h = Math.round(Math.abs(days) * 24), d = Math.floor(h / 24), r = h % 24; if (h < 1) return 'under an hour'; if (d >= 730) return `${(d / 365.25).toFixed(1)} years`; return [d ? `${d} d` : '', r && d < 60 ? `${r} h` : ''].filter(Boolean).join(' '); };
  const fromNow = (jd) => { const x = jd - store.get().jd; return Math.abs(x) < 1 / 48 ? 'now' : x > 0 ? `in ${gap(x)}` : `${gap(x)} ago`; };

  const soon = (jd) => { const x = jd - store.get().jd; return x >= 10 ? `in ${Math.round(x)} days` : fromNow(jd); };

  // ---------------------------------------------------------------- where things are, and what is under way
  const trips = (o) => { const m = o.motion; if (m?.kind !== 'route') return []; const r = []; for (let i = 0; i + 1 < m.stops.length; i++) if (m.stops[i].departJd != null && m.stops[i + 1].arriveJd != null) r.push({ o, i, a: m.stops[i].departJd, b: m.stops[i + 1].arriveJd, from: m.stops[i].ref, to: m.stops[i + 1].ref, flip: m.profile === 'brachistochrone' }); return r; };
  const where = (o, jd = store.get().jd) => {                  // { at: body } or { trip }
    if (!o) return {}; const m = o.motion ?? {};
    if (m.kind === 'colocated' || m.kind === 'orbit') return obj(m.parent) ? where(obj(m.parent), jd) : { at: m.parent };
    if (m.kind === 'lagrange') return { at: m.primary };
    if (m.kind === 'route') { for (const t of trips(o)) { if (jd < t.a) return { at: t.from, next: t }; if (jd < t.b) return { trip: t }; } return { at: m.stops.at(-1).ref }; }
    return {};
  };
  const world = (id) => { const b = api.getBody(id); return b?.type === 'moon' ? b.parent : id; };   // moons count with their planet
  const whereText = (o) => { const w = where(o); return w.trip ? `→ ${nameAt(w.trip.to)}` : w.at ? nameAt(w.at) : ''; };

  // ---------------------------------------------------------------- the one filter
  let filter = null;                                        // { kind: 'faction' | 'tag' | 'place', id, name, color }
  const passes = (o) => {
    if (!filter) return true;
    if (filter.kind === 'faction') return (o.faction ?? '') === filter.id;
    if (filter.kind === 'tag') return (o.tags ?? []).includes(filter.id);
    const t = top(o), w = where(t); return world(w.at ?? w.trip?.to) === filter.id;
  };
  const evPasses = (e) => !filter || (filter.kind === 'faction' ? e.faction === filter.id : filter.kind === 'place' ? e.place && world(e.place) === filter.id : false);
  const setFilter = (f) => { filter = f; refresh(); };

  // ---------------------------------------------------------------- the 3D view: one mark for a fleet, names that pile up fold
  const FOLD_OVER = 4;                                      // more marks than this at one world: fold them
  const layer = el('<div class="pile-layer"></div>'); $('#viewport').append(layer);
  let piles = [], openPile = null, order = '';
  const orig = C.update;
  C.update = (fc) => {
    const s = store.get(), jd = fc.jd, hidden = new Set(fc.hidden);
    const pinned = new Set([s.selection, s.focus].map((id) => obj(id)).filter(Boolean).map((o) => top(o).id));
    const key = [...pinned].join() + C.entries.size;
    if (key !== order) { order = key; for (const id of [...C.entries.keys()].filter((id) => !pinned.has(id))) { const e = C.entries.get(id); C.entries.delete(id); C.entries.set(id, e); } }
    const at = new Map();
    for (const o of s.objects) {
      if (!passes(o)) { hidden.add(o.id); continue; }
      if (o.fleet) { hidden.add(o.id); continue; }
      if (hidden.has(o.id)) continue;
      const m = o.motion; if (!['colocated', 'route', 'orbit'].includes(m?.kind)) continue;
      const w = where(o, jd); if (!w.at) continue;
      let b = w.at; const p = fc.screen.get(b); if (!p?.visible) b = world(b);
      if (fc.screen.get(b)?.visible && !fc.screen.get(b).behind) { if (!at.has(b)) at.set(b, []); at.get(b).push(o); }
    }
    piles = [];
    for (const [b, list] of at) {
      if (list.filter((o) => o.motion.kind !== 'orbit').length <= FOLD_OVER) continue;
      for (const o of list) if (!pinned.has(o.id)) hidden.add(o.id);
      const by = new Map(); for (const o of list) if (!pinned.has(o.id)) { const k = o.faction ?? ''; if (!by.has(k)) by.set(k, []); by.get(k).push(o); }
      const rows = [...by].map(([f, l]) => ({ f, one: l.length === 1 ? l[0].name : '', n: l.reduce((n, o) => n + shipsIn(o), 0), places: l.filter((o) => !shipsIn(o) && o.type !== 'fleet').length })).sort((x, y) => y.n - x.n);
      piles.push({ b, list, rows, shift: list.some((o) => pinned.has(o.id)) ? 1 : 0 });
    }
    orig.call(C, { ...fc, hidden });
    if (many()) for (const e of C.entries.values()) if (!pinned.has(e.id)) for (const p of e.paths) if (p.t0 > jd || p.t1 < jd) p.past.visible = p.future.visible = false;
    // where the folded names go: above the world, in the place the names stood; nothing else may write over them
    for (const p of piles) {
      const w = fc.screen.get(p.b); p.x = w.x; p.y = w.y - Math.max(Math.min(w.r, 300) + 14, 18) - p.shift * 18;
      if (fc.toggles.custom) p.rows.forEach((r, i) => fc.items.push({ id: null, kind: 'pile', x: p.x, y: p.y - i * 18, r: 5, visible: false, priority: 1200, behind: false, labelW: 120, label: { visible: true }, wantLabel: true, rel: [0, 0, 0], camDist: 0 }));
    }
    layer.hidden = !fc.toggles.custom || !!fc.beThere;
    for (const o of s.objects) if (o.type === 'fleet') { const e = C.entries.get(o.id); if (!e) continue; const n = membersOf(o.id).length; if (e.fxN !== n) { e.fxN = n; e.labelEl.querySelector('.label-text').innerHTML = `${esc(o.name)}${n ? ` <i class="xn">×${n}</i>` : ''}`; e.labelW = 28 + (o.name.length + (n ? 3 : 0)) * 6.2; } }
    drawPiles();
  };
  let pileSig = '';
  const drawPiles = () => {
    const sig = JSON.stringify(piles.map((p) => [p.b, p.rows])) + JSON.stringify(factions);
    if (sig !== pileSig) {
      pileSig = sig;
      layer.innerHTML = piles.map((p) => `<div class="pile" data-b="${p.b}">${p.rows.map((r) => { const f = facOf(r.f); return `<button data-f="${r.f}" title="${esc(f?.name ?? 'No faction')} at ${esc(nameAt(p.b))}: click to see them" style="--c:${f?.color ?? '#9aa6b8'}"><i${r.one ? ' class="solo"' : ''}></i><span>${esc(r.one || (f?.name ?? 'No faction'))}</span> ${r.one && r.n < 2 ? '' : `<b>${r.n ? `×${r.n}` : `· ${plural(r.places, 'base')}`}</b>`}</button>`; }).join('')}</div>`).join('');
    }
    for (const p of piles) { const d = layer.querySelector(`[data-b="${p.b}"]`); if (d) d.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`; }
    if (openPile) placeCard();
  };
  const card = el('<div class="pile-card glass" hidden></div>'); $('#viewport').append(card);
  let cardOpen = new Set();
  const placeCard = () => { const p = piles.find((x) => x.b === openPile); if (!p) { closePile(); return; } const W = $('#viewport').clientWidth, H = $('#viewport').clientHeight, h = card.offsetHeight; let x = p.x + 128; if (x + 250 > W - 320 && app.classList.contains('has-sel')) x = p.x - 262; card.style.left = `${Math.max(12, Math.min(W - 262, x))}px`; card.style.top = `${Math.max(56, Math.min(H - h - 96, p.y - h / 2))}px`; };
  const closePile = () => { const was = !!openPile; openPile = null; card.hidden = true; return was; };
  const drawCard = () => {
    const p = piles.find((x) => x.b === openPile); if (!p) return;
    const n = p.rows.reduce((a, r) => a + r.n, 0);
    card.innerHTML = `<div class="pc-head"><b>At ${esc(nameAt(p.b))}</b><span>${plural(n, 'ship')}</span><button class="x" data-x aria-label="Close" title="Close">${icon('close')}</button></div><div class="pc-body">${p.rows.map((r) => {
      const f = facOf(r.f), open = cardOpen.has(r.f), l = p.list.filter((o) => (o.faction ?? '') === r.f).sort((a, b) => shipsIn(b) - shipsIn(a));
      return `<button class="pc-f" data-f="${r.f}" aria-expanded="${open}"><span class="tw">${open ? '▾' : '▸'}</span><i style="background:${f?.color ?? '#9aa6b8'}"></i><span class="nm">${esc(f?.name ?? 'No faction')}</span><span class="n">${r.n ? plural(r.n, 'ship') : plural(r.places, 'base')}</span></button>${open ? l.map((o) => `<button class="pc-o" data-id="${o.id}"><span class="nm">${esc(o.name)}</span><span class="n">${o.type === 'fleet' ? `×${shipsIn(o)}` : ''} ${where(o).next ? `leaves ${short(where(o).next.a)}` : ''}</span></button>`).join('') : ''}`;
    }).join('')}</div>`;
    card.hidden = false; placeCard();
  };
  layer.addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (!b) return; ev.stopPropagation(); const at = b.parentElement.dataset.b; if (openPile === at && cardOpen.has(b.dataset.f)) { closePile(); return; } openPile = at; cardOpen = new Set([b.dataset.f]); drawCard(); });
  card.addEventListener('click', (ev) => { ev.stopPropagation(); if (ev.target.closest('[data-x]')) { closePile(); return; } const f = ev.target.closest('.pc-f'); if (f) { cardOpen.has(f.dataset.f) ? cardOpen.delete(f.dataset.f) : cardOpen.add(f.dataset.f); drawCard(); return; } const o = ev.target.closest('[data-id]'); if (o) { closePile(); A.pick(o.dataset.id); } });

  // ---------------------------------------------------------------- top row: the filter, and room for the story file's label
  const left = $('.topgroup'), fnd = left.querySelectorAll('button')[1];
  const fbtn = el(`<button class="btn icon-only list-btn" aria-haspopup="true" aria-expanded="false" title="Show only one faction, tag or place" aria-label="Show only…"><svg class="ic" viewBox="0 0 16 16"><path d="M2.5 3.5h11L9.4 8.6v4.2l-2.8-1.6V8.6Z"/></svg></button>`);
  const fmenu = el('<div class="menu fx-filter"></div>'), fpop = el('<div class="layers-pop fx-pop" hidden></div>'); fmenu.append(fbtn, fpop); fnd.after(fmenu); popup(fbtn, fpop);
  const pill = el('<button class="fx-pill" hidden title="Click to show everything again"></button>'); fmenu.after(pill);
  pill.addEventListener('click', () => setFilter(null));
  const drawFilter = () => {
    const os = store.get().objects, tags = [...new Set(os.flatMap((o) => o.tags ?? []))].sort(), places = {};
    for (const o of os) if (!o.fleet) { const w = where(o), p = w.at ?? w.trip?.to; if (p) places[world(p)] = (places[world(p)] ?? 0) + (shipsIn(o) || 1); }
    const row = (kind, id, name, n, c) => `<button data-kind="${kind}" data-id="${esc(id)}" aria-pressed="${filter?.kind === kind && filter.id === id}">${c ? `<i style="background:${c}"></i>` : ''}<span class="nm">${esc(name)}</span><span class="n">${n}</span></button>`;
    fpop.innerHTML = `<div class="fx-pop-t">Show only…</div>${factions.length ? `<h4>Faction</h4>${factions.map((f) => row('faction', f.id, f.name, os.filter((o) => o.faction === f.id && o.type !== 'fleet').length, f.color)).join('')}` : ''}<h4>Place, or on the way there</h4><div class="two">${Object.entries(places).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([p, n]) => row('place', p, nameAt(p), n)).join('')}</div>${tags.length ? `<h4>Tag</h4><div class="two">${tags.map((t) => row('tag', t, t, os.filter((o) => o.tags?.includes(t) && o.type !== 'fleet').length)).join('')}</div>` : ''}`;
    pill.hidden = !filter; fbtn.classList.toggle('on', !!filter); app.classList.toggle('fx-on', !!filter);
    if (filter) { pill.style.setProperty('--c', filter.color ?? '#5aa9ff'); pill.innerHTML = `Only ${esc(filter.name)} ${icon('close')}`; }
  };
  fbtn.addEventListener('click', drawFilter);
  fpop.addEventListener('click', (ev) => { const b = ev.target.closest('[data-kind]'); if (!b) return; const { kind, id } = b.dataset; setFilter(filter?.kind === kind && filter.id === id ? null : { kind, id, name: b.querySelector('.nm').textContent, color: kind === 'faction' ? facOf(id).color : null }); A.closeMenus(); });

  // ---------------------------------------------------------------- the left sheet: Objects and Factions
  const head = $('#sidebar .panel-head');
  const tabs = el('<div class="fx-tabs" role="tablist"><button role="tab" data-t="objects" aria-selected="true">Objects</button><button role="tab" data-t="factions" aria-selected="false">Factions</button></div>');
  head.before(tabs); tabs.append($('#collapse-left'));
  const list = $('#object-list'), panel = el('<div class="fx-panel" hidden></div>'); list.after(panel);
  let tab = 'objects';
  const showTab = (t) => { tab = t; for (const b of tabs.querySelectorAll('[data-t]')) b.setAttribute('aria-selected', String(b.dataset.t === t)); head.hidden = list.hidden = t !== 'objects'; panel.hidden = t !== 'factions'; $('#sidebar').classList.toggle('wide', t === 'factions'); draw(); };
  tabs.addEventListener('click', (ev) => { const t = ev.target.closest('[data-t]'); if (t) showTab(t.dataset.t); });
  const inTools = el('<button role="menuitem">Factions…</button>'); $('#tools-menu').prepend(inTools);
  inTools.addEventListener('click', () => { A.closeMenus(); store.set({ sidebarCollapsed: false }); showTab('factions'); });

  const many = () => store.get().objects.length > 14;
  const openRows = new Set(many() ? [] : [...factions.map((f) => f.id), '']);
  const box = el('<section class="fx-list"></section>');
  const groupsOf = (os) => [...factions.map((f) => ({ id: f.id, name: f.name, color: f.color })), { id: '', name: factions.length ? 'In no faction' : '', color: null }].map((g) => ({ ...g, os: os.filter((o) => (facOf(o.faction) ? o.faction : '') === g.id) })).filter((g) => g.os.length || (g.id && !filter));
  const sortTop = (l) => l.filter((o) => !o.fleet || !obj(o.fleet)).sort((a, b) => (b.type === 'fleet') - (a.type === 'fleet') || (SHIPS.has(b.type)) - (SHIPS.has(a.type)));
  const GL = { ship: '◆', fleet: '❖', station: '◎', habitat: '⦾', base: '⌂', probe: '✧' };
  const drawList = () => {
    const s = store.get(), q = s.search.trim().toLowerCase(), hid = new Set(s.hiddenIds), os = s.objects.filter(passes);
    const hit = (o) => !q || o.name.toLowerCase().includes(q) || (o.tags ?? []).some((t) => t.toLowerCase().includes(q)) || facOf(o.faction)?.name.toLowerCase().includes(q);
    const eye = (ids, name, what) => { const off = ids.length && ids.every((i) => hid.has(i)); return `<button class="fx-eye${off ? ' off' : ''}" data-hide="${esc(ids.join(','))}" title="${off ? 'Show' : 'Hide'} ${esc(name)}${what}" aria-label="${off ? 'Show' : 'Hide'} ${esc(name)}"><svg viewBox="0 0 16 16" width="15" height="15"><path d="M1.2 8S3.7 3.3 8 3.3 14.8 8 14.8 8 12.3 12.7 8 12.7 1.2 8 1.2 8Z" fill="none" stroke="currentColor" stroke-width="1.3"/>${off ? '<path d="M2.6 13.4 13.4 2.6" stroke="currentColor" stroke-width="1.4"/>' : '<circle cx="8" cy="8" r="2.1" fill="currentColor"/>'}</svg></button>`; };
    const row = (o, d) => { const f = o.type === 'fleet', n = f ? membersOf(o.id).length : 0, open = f && (openRows.has(o.id) || (q && membersOf(o.id).some(hit))); const sel = o.id === s.selection;
      return `<div class="fx-row d${d}${sel ? ' sel' : ''}${hid.has(o.id) ? ' off' : ''}" data-id="${o.id}" role="button" tabindex="0">${f && n ? `<button class="tw" data-open="${o.id}" aria-expanded="${!!open}" aria-label="Show the ships of ${esc(o.name)}">${open ? '▾' : '▸'}</button>` : '<span class="tw"></span>'}<span class="g" style="color:${o.color}">${GL[o.type] ?? '●'}</span><span class="nm">${esc(o.name)}</span>${n ? `<span class="xn">×${n}</span>` : ''}${d < 2 && !sel ? `<span class="wh">${esc(whereText(o))}</span>` : ''}${sel ? `<button class="mini" data-edit="${o.id}" title="Edit" aria-label="Edit">✎</button><button class="mini" data-del="${o.id}" title="Delete" aria-label="Delete">🗑</button>${eye([o.id, ...membersOf(o.id).map((m) => m.id)], o.name, '')}` : ''}</div>${open ? membersOf(o.id).filter((m) => !q || hit(m) || hit(o)).map((m) => row(m, 2)).join('') : ''}`; };
    const total = os.filter((o) => !(o.type === 'fleet' && shipsIn(o))).length;
    box.innerHTML = `<div class="fx-lh"><span>${filter ? `Only ${esc(filter.name)}` : 'Your objects'} <em>${total}</em></span>${many() && openRows.size ? '<button class="q" data-foldall>Fold all</button>' : ''}<button class="q new" data-new title="Add a ship, fleet, station or base">+ new</button></div>` + groupsOf(os).map((g) => {
      const tops = sortTop(g.os).filter((o) => hit(o) || membersOf(o.id).some(hit)); if (q && !tops.length) return '';
      const open = q || openRows.has(g.id) || !g.name; const ships = g.os.filter((o) => SHIPS.has(o.type)).length;
      return `${g.name ? `<div class="fx-g${g.id && g.os.length && g.os.every((o) => hid.has(o.id)) ? ' off' : ''}"><button class="tg" data-open="${g.id}" aria-expanded="${!!open}"><span class="tw">${open ? '▾' : '▸'}</span><i style="background:${g.color ?? 'transparent'};${g.color ? '' : 'box-shadow:inset 0 0 0 1.5px #7d8798'}"></i><span class="nm">${esc(g.name)}</span><span class="n">${ships ? plural(ships, 'ship') : g.os.length || 'empty'}</span></button>${g.os.length ? eye(g.os.map((o) => o.id), g.name, ': everything in it') : ''}</div>` : ''}${open ? tops.map((o) => row(o, g.name ? 1 : 0)).join('') : ''}`;
    }).join('');
    if (list.firstChild !== box) list.prepend(box);
  };
  new MutationObserver(() => { if (list.firstChild !== box) list.prepend(box); }).observe(list, { childList: true });
  box.addEventListener('click', (ev) => {
    ev.stopPropagation(); const t = ev.target, b = (k) => t.closest(`[data-${k}]`);
    if (b('foldall')) { openRows.clear(); drawList(); return; }
    if (b('new')) { A.openEditor(null); return; }
    if (b('hide')) { const ids = b('hide').dataset.hide.split(','), h = new Set(store.get().hiddenIds), off = ids.every((i) => h.has(i)); ids.forEach((i) => (off ? h.delete(i) : h.add(i))); store.set({ hiddenIds: [...h] }); return; }
    if (b('open')) { const k = b('open').dataset.open; openRows.has(k) ? openRows.delete(k) : openRows.add(k); drawList(); return; }
    if (b('edit')) { A.openEditor(b('edit').dataset.edit); return; }
    if (b('del')) { A.toast('In the prototype nothing is deleted here.'); return; }
    if (b('id')) A.pick(b('id').dataset.id, ev);
  });

  // ---------------------------------------------------------------- the faction panel
  const COLORS = ['#ff9447', '#f0607e', '#d678e0', '#9b8cff', '#5aa9ff', '#5cc8e8', '#4fd18b', '#a8d65c', '#e8c547', '#c9a27a', '#c3ccd9'];
  let editing = null, confirming = null, adding = false, addQ = '', picked = new Set();
  const nowLine = (id) => {
    const l = store.get().objects.filter((o) => o.faction === id && !o.fleet), at = {}; let move = 0;
    for (const o of l) { const n = shipsIn(o); if (!n) continue; const w = where(o); if (w.trip) move += n; else if (w.at) at[world(w.at)] = (at[world(w.at)] ?? 0) + n; }
    return [...Object.entries(at).sort((a, b) => b[1] - a[1]).map(([b, n]) => `${nameAt(b)} ${n}`), move ? `<u>under way ${move}</u>` : ''].filter(Boolean).join(' · ') || 'no ships';
  };
  const nextOf = (l) => { const jd = store.get().jd; let best = null; for (const o of l) for (const t of trips(o)) { if (t.b > jd && (!best || t.b < best.b) && t.a <= jd) best = t; } if (best) return { t: best, text: `${best.o.name} at ${nameAt(best.to)} ${soon(best.b)}` }; for (const o of l) for (const t of trips(o)) if (t.a > jd && (!best || t.a < best.a)) best = t; return best && { t: best, text: `${best.o.name} → ${nameAt(best.to)}, leaving ${soon(best.a)}` }; };
  const holds = (id) => { const l = store.get().objects.filter((o) => o.faction === id), fl = l.filter((o) => o.type === 'fleet').length, sh = l.filter((o) => SHIPS.has(o.type)).length, pl = l.length - fl - sh; return [fl && plural(fl, 'fleet'), sh && plural(sh, 'ship'), pl && (pl === 1 ? '1 base' : `${pl} bases and stations`)].filter(Boolean).join(', ') || 'nothing in it yet'; };
  const drawPanel = () => {
    const os = store.get().objects, none = os.filter((o) => !facOf(o.faction) && !o.fleet);
    const cardOf = (f) => {
      const l = os.filter((o) => o.faction === f.id && !o.fleet), fw = l.filter((o) => o.type === 'fleet' && where(o).trip), nx = nextOf(fw.length ? fw : l);
      if (editing !== f.id) return `<div class="fp" data-fp="${f.id}"><button class="fp-main" data-edit="${f.id}" title="Open to edit"><i style="background:${f.color}"></i><span class="nm">${esc(f.name)}</span><span class="pen">✎</span><span class="ho">${holds(f.id)}</span>${editing ? '' : `<span class="no"><em>Now</em> ${nowLine(f.id)}</span>${nx ? `<span class="no"><em>Next</em> ${esc(nx.text)}</span>` : ''}`}</button><button class="q only" data-only="${f.id}" title="Show only this faction in the list, the view and the timeline">Show only</button></div>`;
      const outside = os.filter((o) => o.faction !== f.id && !o.fleet && (!addQ || o.name.toLowerCase().includes(addQ.toLowerCase()))).sort((a, b) => !!facOf(a.faction) - !!facOf(b.faction));
      return `<div class="fp ed" data-fp="${f.id}"><div class="fp-nm"><i style="background:${f.color}"></i><input data-k="name" value="${esc(f.name)}" aria-label="Name of the faction"><button class="q done" data-done>Done</button></div>
        <div class="sw" role="group" aria-label="Colour">${COLORS.map((c) => `<button data-c="${c}" class="${c === f.color ? 'on' : ''}" style="background:${c}" aria-label="Colour ${c}"></button>`).join('')}<label class="other" title="Any other colour"><input type="color" data-k="color" value="${f.color}"></label></div>
        <textarea data-k="notes" rows="2" placeholder="Notes about this faction">${esc(f.notes)}</textarea>
        <div class="fp-h"><span>In this faction: ${holds(f.id)}</span></div>
        <div class="mem">${sortTop([...l]).map((o) => `<div><span class="g" style="color:${f.color}">${GL[o.type] ?? '●'}</span><span class="nm">${esc(o.name)}${o.type === 'fleet' ? ` <span class="xn">×${shipsIn(o)}</span>` : ''}</span><button data-out="${o.id}" title="Take ${esc(o.name)} out of ${esc(f.name)}" aria-label="Take ${esc(o.name)} out">${icon('close')}</button></div>`).join('') || '<p>Nothing yet. Put a ship, a whole fleet or a base in it.</p>'}</div>
        ${adding ? `<div class="addbox"><input data-add placeholder="Find a ship, fleet or base" value="${esc(addQ)}"><div class="mem">${outside.slice(0, 40).map((o) => `<label><input type="checkbox" data-pick="${o.id}" ${picked.has(o.id) ? 'checked' : ''}><span class="nm">${esc(o.name)}${o.type === 'fleet' ? ` <span class="xn">×${shipsIn(o)}</span>` : ''}</span><span class="n">${esc(facOf(o.faction)?.name ?? 'no faction')}</span></label>`).join('')}</div><div class="r"><button class="q" data-noadd>Cancel</button><button class="q pri" data-putin ${picked.size ? '' : 'disabled'}>Put ${picked.size || ''} in ${esc(f.name)}</button></div></div>` : `<div class="r"><button class="q blue" data-addopen>+ Put something in it…</button><button class="q red" data-ask>Delete faction…</button></div>`}
        ${confirming === f.id ? `<div class="ask"><p>Delete “${esc(f.name)}”? Nothing in it is lost: ${holds(f.id)} stay in the story, in no faction.</p><div class="r"><button class="q" data-keep>Keep it</button><button class="q red" data-delete>Delete faction</button></div></div>` : ''}</div>`;
    };
    panel.innerHTML = `${factions.length ? factions.map(cardOf).join('') : '<div class="fp-empty"><p>No factions yet. You do not need any: they are for stories with several parties.</p><p>A faction has a name, a colour and your notes. The object list, the names in the view and the timeline are then grouped by it.</p></div>'}<div class="r foot"><button class="q blue" data-newf>+ New faction</button>${factions.length && none.length ? `<span class="n">${none.length} in no faction</span>` : ''}</div>`;
  };
  const setFac = (ids, f) => { const c = facOf(f)?.color; store.set({ objects: store.get().objects.map((o) => (ids.includes(o.id) || ids.includes(o.fleet) ? { ...o, faction: f, ...(c ? { color: c } : {}) } : o)) }); };
  const undoable = (text, back) => A.toast(text, 'success', 6000, { label: 'Undo', onClick: back });
  panel.addEventListener('click', (ev) => {
    ev.stopPropagation(); const t = ev.target, b = (k) => t.closest(`[data-${k}]`); const f = facOf(editing);
    if (b('only')) { const x = facOf(b('only').dataset.only); setFilter({ kind: 'faction', id: x.id, name: x.name, color: x.color }); return; }
    if (b('edit')) { editing = b('edit').dataset.edit; adding = false; confirming = null; }
    else if (b('done')) editing = null;
    else if (b('c')) { f.color = b('c').dataset.c; setFac(store.get().objects.filter((o) => o.faction === f.id).map((o) => o.id), f.id); }
    else if (b('out')) { const id = b('out').dataset.out, prev = store.get().objects; setFac([id], null); undoable(`${nameAt(id)} is in no faction now`, () => { store.set({ objects: prev }); }); }
    else if (b('addopen')) { adding = true; addQ = ''; picked = new Set(); }
    else if (b('noadd')) adding = false;
    else if (b('putin')) { const prev = store.get().objects, n = picked.size; setFac([...picked], f.id); adding = false; undoable(`${n === 1 ? nameAt([...picked][0]) : `${n} objects`} put in ${f.name}`, () => store.set({ objects: prev })); }
    else if (b('ask')) confirming = f.id;
    else if (b('keep')) confirming = null;
    else if (b('delete')) { const prev = store.get().objects, pf = factions; factions = factions.filter((x) => x.id !== f.id); setFac(prev.filter((o) => o.faction === f.id).map((o) => o.id), null); editing = confirming = null; undoable(`${f.name} deleted. Its members are in no faction now.`, () => { factions = pf; store.set({ objects: prev }); refresh(); }); }
    else if (b('newf')) { const c = COLORS.find((x) => !factions.some((y) => y.color === x)) ?? COLORS[0]; const n = { id: `f${Date.now()}`, name: 'New faction', color: c, notes: '' }; factions = [...factions, n]; openRows.add(n.id); editing = n.id; adding = false; refresh(); const i = panel.querySelector('[data-k=name]'); i.focus(); i.select(); return; }
    else return;
    refresh();
  });
  panel.addEventListener('input', (ev) => {
    const t = ev.target, f = facOf(editing);
    if (t.dataset.k === 'name') f.name = t.value; else if (t.dataset.k === 'notes') f.notes = t.value;
    else if (t.dataset.k === 'color') { f.color = t.value; setFac(store.get().objects.filter((o) => o.faction === f.id).map((o) => o.id), f.id); }
    else if (t.dataset.pick) { t.checked ? picked.add(t.dataset.pick) : picked.delete(t.dataset.pick); const p = panel.querySelector('[data-putin]'); p.disabled = !picked.size; p.textContent = `Put ${picked.size || ''} in ${f.name}`; return; }
    else if ('add' in t.dataset) { addQ = t.value; drawPanel(); const i = panel.querySelector('[data-add]'); i.focus(); i.setSelectionRange(addQ.length, addQ.length); return; }
    pileSig = ''; drawLanes(); inspect(); V.invalidate(3);
  });

  // ---------------------------------------------------------------- the inspector: faction, fleet, ships of a fleet, detach
  const body = $('#inspector-body'); let allShips = false, inspSig = '';
  const detach = (id) => {
    const o = obj(id), f = fleetOf(o), prev = store.get().objects; if (!f) return;
    store.set({ objects: prev.map((x) => (x.id === id ? { ...x, fleet: undefined, motion: structuredClone(f.motion) } : x)) });
    undoable(`${o.name} has left ${f.name}. It keeps the same course until you change it.`, () => store.set({ objects: prev }));
  };
  const inspect = () => {
    const s = store.get(), o = obj(s.selection); const old = $('.fx-insp', body);
    if (!o || (!factions.length && o.type !== 'fleet' && !o.fleet)) { old?.remove(); inspSig = ''; return; }
    const fl0 = fleetOf(o); if (fl0) { const st = $('[data-f=status]', body), w = where(fl0); if (st) st.innerHTML = `<span class="status-dot status-parked"></span>With ${esc(fl0.name)}, ${w.trip ? `on the way to ${esc(nameAt(w.trip.to))}, arriving ${dayText(w.trip.b)} (${soon(w.trip.b)})` : `at ${esc(nameAt(w.at))}`}`; for (const dt of body.querySelectorAll('.simple-card dt')) if (dt.textContent.startsWith('Above ')) { dt.nextElementSibling?.remove(); dt.remove(); } }
    const fl = fl0, mem = o.type === 'fleet' ? membersOf(o.id) : [], show = allShips ? mem : mem.slice(0, 5);
    const near = o.type === 'fleet' ? s.objects.filter((x) => SHIPS.has(x.type) && !x.fleet && where(x).at && world(where(x).at) === world(where(o).at)) : [];
    const sig = JSON.stringify([o.id, o.faction, o.fleet, mem.length, allShips, factions, near.length]); if (old && sig === inspSig) return; inspSig = sig;
    const n = el(`<div class="fx-insp">${factions.length ? `<div class="fr"><span>Faction</span>${fl ? `<span class="val"><i style="background:${facOf(o.faction)?.color ?? 'transparent'}"></i>${esc(facOf(o.faction)?.name ?? 'none')} <em>from its fleet</em></span>` : `<span class="val"><i style="background:${facOf(o.faction)?.color ?? 'transparent'}"></i><select data-fac aria-label="Faction"><option value="">None</option>${factions.map((f) => `<option value="${f.id}" ${f.id === o.faction ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select></span>`}</div>` : ''}
      ${fl ? `<div class="fr"><span>Fleet</span><span class="val"><button class="lk" data-go="${fl.id}">${esc(fl.name)}</button><button class="lk" data-detach="${o.id}">Detach</button></span></div>` : ''}
      ${o.type === 'fleet' ? `<div class="sh-h"><b>${plural(mem.length, 'ship')} in this fleet</b>${mem.length > 5 ? `<button class="lk" data-all>${allShips ? 'Show fewer' : `Show all ${mem.length}`}</button>` : ''}</div><div class="sh">${show.map((m) => `<div><button class="nm" data-go="${m.id}">${esc(m.name)}</button><button class="lk" data-detach="${m.id}" title="${esc(m.name)} leaves the fleet and gets its own mark, name and course">Detach</button></div>`).join('')}</div>${near.length ? `<div class="fr join"><select data-join aria-label="Add a ship"><option value="">Add a ship that is here…</option>${near.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select></div>` : ''}` : ''}</div>`);
    old ? old.replaceWith(n) : body.append(n);
  };
  body.addEventListener('click', (ev) => { const b = ev.target.closest('.fx-insp button'); if (!b) return; if (b.dataset.go) A.pick(b.dataset.go); else if (b.dataset.detach) detach(b.dataset.detach); else { allShips = !allShips; inspect(); } });
  body.addEventListener('change', (ev) => { const t = ev.target; if ('fac' in t.dataset) { const prev = store.get().objects, id = store.get().selection; setFac([id], t.value || null); undoable(`${nameAt(id)}${shipsIn(obj(id)) > 1 ? ' and its ships are' : ' is'} in ${facOf(t.value)?.name ?? 'no faction'} now`, () => store.set({ objects: prev })); } else if ('join' in t.dataset && t.value) { const f = obj(store.get().selection); patch(t.value, { fleet: f.id, faction: f.faction, color: f.color, motion: { kind: 'colocated', parent: f.id, label: 'In the fleet' } }); A.toast(`${nameAt(t.value)} has joined ${f.name}`, 'success'); } });
  new MutationObserver(() => { if (!$('.fx-insp', body)) inspect(); }).observe(body, { childList: true });

  // ---------------------------------------------------------------- the timeline
  const T = { start: 0, span: 1 }; let laneOpen = new Set(), measure = null, measuring = false, drag = null, evPop = null, touched = 0;
  const strip = el('<div class="fx-strip" title=""><div class="ev"></div><div class="stripes"></div><div class="ax"></div><div class="gapband" hidden></div><div class="cur"><i></i></div></div>');
  const prevB = el('<button class="btn fx-step" title="Previous event (Shift + ,)" aria-label="Previous event"><svg class="ic" viewBox="0 0 16 16"><path d="M10 3.5 5.5 8l4.5 4.5"/></svg></button>'), nextB = el('<button class="btn fx-step" title="Next event (Shift + .)" aria-label="Next event"><svg class="ic" viewBox="0 0 16 16"><path d="M6 3.5 10.5 8 6 12.5"/></svg></button>');
  const lanes = el('<div class="fx-lanes"><div class="body"></div><div class="over"><div class="cur"></div><div class="gapband" hidden></div></div></div>');
  const more = $('.time-more'); more.before(prevB, strip, nextB); $('#bottombar .row-break').after(lanes);
  const status = el('<div class="fx-now"></div>'); $('#bottombar').append(status);
  const tipEl = el('<div class="fx-tip" hidden></div>'); $('#bottombar').append(tipEl);
  const pop = el('<div class="fx-evpop glass" hidden></div>'); $('#bottombar').append(pop);
  const measB = el('<button class="btn" data-meas aria-pressed="false" title="Then drag between two points on the timeline. Dragging along the dates does the same at any time.">Measure a gap</button>'); $('.tl-top').append(measB);
  const spd = [...document.querySelectorAll('.tb-field')].find((n) => /Rate/.test(n.textContent)); spd.firstChild.textContent = 'Speed'; spd.title = 'How fast time runs when you press play ([ slower, ] faster)';
  $('.tl-presets [data-a=fit]').textContent = 'Whole story';

  const pct = (jd) => ((jd - T.start) / T.span) * 100, inWin = (a, b) => b >= T.start && a <= T.start + T.span;
  const fit = () => { const s = store.get(), xs = s.events.filter(evPasses).map((e) => e.jd); for (const o of s.objects) if (passes(o)) for (const t of trips(o)) if (t.b - t.a < 900) xs.push(t.a, t.b); xs.push(s.jd); const lo = Math.min(...xs), hi = Math.max(...xs), sp = Math.max(20, (hi - lo) * 1.05); T.start = lo - sp * 0.02; T.span = sp; };
  const ticks = (w) => {
    const n = Math.max(2, w / 66), out = [], U = [['h', 3], ['h', 6], ['h', 12], ['d', 1], ['d', 2], ['d', 5], ['d', 10], ['m', 1], ['m', 2], ['m', 3], ['m', 6], ['y', 1], ['y', 2], ['y', 5], ['y', 10], ['y', 20], ['y', 50]], L = { h: 1 / 24, d: 1, m: 30.4, y: 365.25 };
    const [u, k] = U.find(([u, k]) => T.span / (k * L[u]) <= n) ?? U.at(-1), end = T.start + T.span, a = D(T.start);
    if (u === 'h') for (let h = Math.ceil((T.start - 0.5) * 24 / k) * k; h / 24 + 0.5 < end; h += k) { const j = h / 24 + 0.5, d = D(j + 1e-6); out.push([j, d.getUTCHours() ? `${String(d.getUTCHours()).padStart(2, '0')}:00` : short(j + 1e-6), !d.getUTCHours()]); }
    else if (u === 'd') for (let j = Math.ceil(T.start - 0.5) + 0.5; j < end; j++) { const d = D(j + 1e-6), q = d.getUTCDate(); if (k === 5 ? ![1, 6, 11, 16, 21, 26].includes(q) : k === 10 ? ![1, 11, 21].includes(q) : k === 2 && (j - 0.5) % 2) continue; out.push([j, q === 1 && !d.getUTCMonth() ? String(d.getUTCFullYear()) : short(j + 1e-6), q === 1]); }
    else if (u === 'm') for (let y = a.getUTCFullYear(), m = 0; ; ) { const j = J(Date.UTC(y, m, 1)); if (j > end) break; if (j >= T.start) out.push([j, m ? MON[m] : String(y), !m]); m += k; if (m > 11) { m = 0; y++; } }
    else for (let y = Math.ceil(a.getUTCFullYear() / k) * k; ; y += k) { const j = J(Date.UTC(y, 0, 1)); if (j > end) break; if (j >= T.start) out.push([j, String(y), y % (k * 5) === 0]); }
    return out;
  };
  const cv = document.createElement('canvas').getContext('2d'); cv.font = '11px "Segoe UI"'; const tw = (s) => cv.measureText(s).width;
  // events: a name when there is room for it, a count when they crowd
  const layoutEvents = (w, rows) => {
    const es = store.get().events.filter((e) => evPasses(e) && inWin(e.jd, e.jd)).sort((a, b) => a.jd - b.jd), x = (e) => (pct(e.jd) / 100) * w, groups = [];
    for (const e of es) { const g = groups.at(-1); if (g && x(e) - g.x0 < 15) g.es.push(e); else groups.push({ x0: x(e), es: [e] }); }
    groups.forEach((g, i) => { g.row = i % rows; });
    groups.forEach((g, i) => { if (g.es.length > 1) return; const nx = groups[i + rows]?.x0 ?? w + 6, need = 13 + tw(g.es[0].title), room = nx - g.x0 - 8; g.label = room >= Math.min(need, 56) ? Math.min(need, room) : 0; if (g.label < need) { const pv = groups[i - rows], from = pv ? pv.x0 + 14 + (pv.left ? 0 : pv.label || 0) : 0; if (g.x0 - from > need + 4) { g.left = true; g.label = need; } } });
    return groups;
  };
  const evHtml = (w, rows, h) => layoutEvents(w, rows).map((g) => g.es.length > 1 ? `<button class="cnt" data-evs="${g.es.map((e) => e.id).join(',')}" style="left:${g.x0.toFixed(1)}px;top:${g.row * h}px" aria-label="${g.es.length} events: click for the list">${g.es.length}</button>` : `<button class="one${g.left ? ' lf' : ''}" data-ev="${g.es[0].id}" style="left:${g.x0.toFixed(1)}px;top:${g.row * h}px;--c:${g.es[0].color}"><i></i>${g.label ? `<span style="max-width:${(g.label - 8).toFixed(0)}px">${esc(g.es[0].title)}</span>` : ''}</button>`).join('');

  const movers = () => store.get().objects.filter((o) => !o.fleet && passes(o) && trips(o).length);
  const laneGroups = () => groupsOf(store.get().objects.filter(passes)).map((g) => ({ ...g, mv: g.os.filter((o) => !o.fleet && trips(o).length) })).filter((g) => g.mv.length);
  const merge = (ts) => { const r = []; for (const t of [...ts].sort((x, y) => x.a - y.a)) { const l = r.at(-1); if (l && t.a <= l.b) { l.b = Math.max(l.b, t.b); l.ts.push(t); } else r.push({ a: t.a, b: t.b, ts: [t] }); } return r; };
  const thick = (ts) => { const cuts = [...new Set(ts.flatMap((t) => [t.a, t.b]))].sort((a, b) => a - b), r = []; for (let i = 0; i + 1 < cuts.length; i++) { const l = ts.filter((t) => t.a <= cuts[i] && t.b >= cuts[i + 1]); if (l.length) r.push({ a: cuts[i], b: cuts[i + 1], ts: l }); } return r; };
  const seg = (a, b) => `left:${pct(Math.max(a, T.start)).toFixed(2)}%;width:${(pct(Math.min(b, T.start + T.span)) - pct(Math.max(a, T.start))).toFixed(2)}%`;
  const selTop = () => { const o = obj(store.get().selection); return o ? top(o).id : null; };

  function drawSlim() {
    const w = strip.clientWidth || 600, open = app.classList.contains('time-open');
    const ew = $('.ev', strip); ew.innerHTML = evHtml(w, open ? 2 : 1, 15);
    const gs = laneGroups(), sel = selTop(), mv = movers(); let rows;
    if (mv.length <= 5) rows = mv.map((o) => ({ c: o.color, id: o.id, segs: trips(o).map((t) => ({ ...t, ts: [t] })) }));
    else rows = gs.map((g) => ({ c: g.color ?? '#9aa6b8', id: null, segs: thick(g.mv.flatMap(trips)), sel: g.mv.some((o) => o.id === sel) ? trips(obj(sel)) : [] }));
    $('.stripes', strip).innerHTML = rows.slice(0, 7).map((r) => `<div>${r.segs.filter((t) => inWin(t.a, t.b)).map((t) => `<i style="${seg(t.a, t.b)};background:${r.c}" class="${r.id && r.id === sel ? 'sel' : ''}" ${r.id ? '' : `data-k="${Math.min(3, t.ts.length)}"`} ${r.id ? `data-id="${r.id}" data-t="${t.i}"` : `data-n="${t.ts.length}"`}></i>`).join('')}${(r.sel ?? []).filter((t) => inWin(t.a, t.b)).map((t) => `<i class="sel" data-id="${t.o.id}" data-t="${t.i}" style="${seg(t.a, t.b)};background:#fff"></i>`).join('')}</div>`).join('');
    $('.ax', strip).innerHTML = ticks(w).map(([j, l, m]) => `<span class="${m ? 'm' : ''}" style="left:${pct(j).toFixed(3)}%">${l}</span>`).join('');
    const off = store.get().events.filter(evPasses); strip.dataset.l = off.filter((e) => e.jd < T.start).length || ''; strip.dataset.r = off.filter((e) => e.jd > T.start + T.span).length || '';
  }
  function drawLanes() {
    drawSlim(); if (!app.classList.contains('time-open')) return;
    const sel = store.get().selection, st = selTop(), W = strip.clientWidth || 600; const solo = !factions.length;
    const bar = (t, cls = '') => { const px = ((Math.min(t.b, T.start + T.span) - Math.max(t.a, T.start)) / T.span) * W, full = `${nameAt(t.from)} → ${nameAt(t.to)}`, half = `→ ${nameAt(t.to)}`; const l = px > tw(full) + 12 ? full : px > tw(half) + 10 ? half : ''; return `<button class="bar ${cls}${t.o.id === st ? ' sel' : ''}" data-id="${t.o.id}" data-t="${t.i}" style="${seg(t.a, t.b)};--c:${t.o.color}">${l && `<span>${esc(l)}</span>`}${t.flip && px > 24 && cls !== 'in' ? `<em style="left:${(((t.a + t.b) / 2 - Math.max(t.a, T.start)) / (Math.min(t.b, T.start + T.span) - Math.max(t.a, T.start)) * 100).toFixed(1)}%"></em>` : ''}</button>`; };
    const line = (cls, gutter, bars, hi) => `<div class="ln ${cls}${hi ? ' hi' : ''}"><div class="gu">${gutter}</div><div class="tr">${bars}</div></div>`;
    const item = (o, d) => { const n = shipsIn(o), f = o.type === 'fleet' && n, open = f && laneOpen.has(o.id), ts = trips(o).filter((t) => inWin(t.a, t.b));
      return line(`l${d}`, `${f ? `<button class="tw" data-lane="${o.id}" aria-expanded="${!!open}" aria-label="Show the ships of ${esc(o.name)}">${open ? '▾' : '▸'}</button>` : '<span class="tw"></span>'}<button class="nm" data-id="${o.id}">${esc(o.name)}</button>${f ? `<span class="xn">×${n}</span>` : ''}`, ts.map((t) => bar(t)).join(''), o.id === st) + (open ? `<div class="ln l3"><div class="gu"><span class="nm">Its ships, all on this trip</span></div><div class="crew">${membersOf(o.id).map((m) => `<button data-crew="${m.id}" class="${m.id === sel ? 'sel' : ''}">${esc(m.name)}</button>`).join('')}</div></div>` : ''); };
    $('.body', lanes).innerHTML = laneGroups().map((g) => {
      const mv = sortTop(g.mv); if (solo || !g.name) return mv.map((o) => item(o, 1)).join('');
      const open = laneOpen.has(g.id), bl = merge(mv.flatMap(trips)).filter((b) => inWin(b.a, b.b)), jd = store.get().jd, uw = mv.filter((o) => where(o).trip), hi = mv.some((o) => o.id === st);
      return line('l0', `<button class="tw" data-lane="${g.id}" aria-expanded="${open}" aria-label="Open ${esc(g.name)}">${open ? '▾' : '▸'}</button><i style="background:${g.color ?? '#7d8798'}"></i><button class="nm" data-lane="${g.id}">${esc(g.name)}</button><span class="n" title="Under way now">${uw.length ? `${uw.length} under way` : ''}</span>`,
        bl.map((b) => { const px = ((b.b - b.a) / T.span) * W, n = new Set(b.ts.map((t) => t.o.id)).size, tx = b.ts.length === 1 ? `${b.ts[0].o.name} → ${nameAt(b.ts[0].to)}` : plural(b.ts.length, 'trip'); void n; void jd; const who = [...b.ts].sort((p, q) => shipsIn(q.o) - shipsIn(p.o)).map((t) => t.o.name).filter((x, k, l) => l.indexOf(x) === k); let long = tx; if (b.ts.length > 1) for (let k = 1; k <= who.length; k++) { const c = `${tx}: ${who.slice(0, k).join(', ')}${k < who.length ? ` +${who.length - k}` : ''}`; if (tw(c) * 1.03 + 14 < px) long = c; } return `<span class="blk" style="${seg(b.a, b.b)};--c:${g.color ?? '#7d8798'}" data-lane="${g.id}" data-tx="${esc(b.ts.length === 1 ? tx : `${tx}, ${short(b.a)} to ${short(b.b)}`)}">${!open && px > tw(tx) + 12 ? `<span>${esc(long)}</span>` : ''}</span>`; }).join('') + (!open && hi ? trips(obj(st)).filter((t) => inWin(t.a, t.b)).map((t) => bar(t, 'mini')).join('') : ''), hi && !open) + (open ? mv.map((o) => item(o, 2)).join('') : '');
    }).join('') || '<p class="none">No trips here. A trip appears as a bar from its departure to its arrival.</p>';
  }
  function drawCursor() {
    const p = pct(store.get().jd), on = p >= 0 && p <= 100;
    for (const c of [$('.cur', strip), $('.cur', lanes)]) { c.hidden = !on; c.style.left = `${p}%`; }
    for (const g of [$('.gapband', strip), $('.gapband', lanes)]) { g.hidden = !measure; if (measure) { const a = Math.min(measure.a, measure.b), b = Math.max(measure.a, measure.b); g.style.cssText = `left:${pct(a)}%;width:${pct(b) - pct(a)}%`; } }
    const g = $('.gapband', strip); if (measure) g.innerHTML = `<b>${gap(measure.b - measure.a)}</b>`;
  }
  let lastStatus = 0;
  function drawStatus(force) {
    const now = performance.now(); if (!force && now - lastStatus < 200) return; lastStatus = now;
    const mv = movers(), uw = mv.filter((o) => where(o).trip), fl = uw.filter((o) => o.type === 'fleet').length, big = mv.filter((o) => o.type === 'fleet' && where(o).trip), nx = nextOf(many() && big.length ? big : mv), nj = store.get().jd;
    const e = store.get().events.filter((x) => evPasses(x) && x.jd > nj + 1e-6).sort((a, b) => a.jd - b.jd)[0];
    const sh = uw.length - fl;
    status.innerHTML = `${uw.length > 1 ? `<span>Under way: ${[fl && plural(fl, 'fleet'), sh && plural(sh, fl ? 'single ship' : 'ship')].filter(Boolean).join(', ')}</span>` : ''}${nx ? `<button data-id="${nx.t.o.id}" title="Click to select it">${where(nx.t.o).trip ? 'Next arrival' : 'Next'}: ${esc(nx.text)}</button>` : ''}${e && many() ? `<button data-jump="${e.jd}" title="Click to go to that date">Event: ${esc(e.title)} ${soon(e.jd)}</button>` : ''}`;
  }
  status.addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (!b) return; b.dataset.id ? A.pick(b.dataset.id) : store.set({ jd: +b.dataset.jump }); });

  const jdAt = (x) => { const r = strip.getBoundingClientRect(); return T.start + ((x - r.left) / r.width) * T.span; };
  const tip = (html, x) => { const h = $('#bottombar').getBoundingClientRect(); tipEl.hidden = !html; if (!html) return; tipEl.innerHTML = html; const w = tipEl.offsetWidth; tipEl.style.left = `${Math.max(4, Math.min(h.width - w - 4, x - h.left - w / 2))}px`; };
  const hoverHtml = (t) => {
    const e = t.closest('[data-ev]'); if (e) { const v = store.get().events.find((x) => x.id === e.dataset.ev); return `<b>${esc(v.title)}</b><br>${dayText(v.jd)} · ${fromNow(v.jd)}`; }
    const c = t.closest('[data-evs]'); if (c) return `<b>${c.textContent} events</b><br>click for the list`;
    const b = t.closest('[data-t]'); if (b) { const o = obj(b.dataset.id), k = trips(o)[+b.dataset.t], n = shipsIn(o), jd = store.get().jd; return `<b>${esc(o.name)}</b>${n > 1 ? ` ×${n}` : ''}: ${esc(nameAt(k.from))} to ${esc(nameAt(k.to))}, ${gap(k.b - k.a)}<br>leaves ${short(k.a)} (${fromNow(k.a)}), arrives ${short(k.b)} (${fromNow(k.b)})${jd > k.a && jd < k.b ? '' : ''}`; }
    const l = t.closest('[data-tx]'); if (l) return `${esc(l.dataset.tx)}<br>click to open this faction`;
    return '';
  };
  const bb = $('#bottombar');
  bb.addEventListener('pointerdown', (ev) => {
    const t = ev.target, area = t.closest('.fx-strip, .fx-lanes .tr'); if (!area || ev.button) return;
    const r = strip.getBoundingClientRect(), onAxis = t.closest('.fx-strip') && ev.clientY > r.bottom - 15, cur = Math.abs(ev.clientX - r.left - (pct(store.get().jd) / 100) * r.width) < 6;
    drag = { x: ev.clientX, s0: T.start, t, mode: measuring || onAxis ? 'gap' : cur && !t.closest('[data-id],[data-ev]') ? 'scrub' : 'pan', on: false }; ev.preventDefault();
    if (document.activeElement?.closest?.('#timebar')) document.activeElement.blur();
  });
  document.addEventListener('pointermove', (ev) => {
    if (!drag) { if (ev.target.closest?.('#bottombar')) tip(hoverHtml(ev.target), ev.clientX); else if (!tipEl.hidden) tip(''); return; }
    if (!drag.on && Math.abs(ev.clientX - drag.x) < 4) return; drag.on = true; tip('');
    if (drag.mode === 'scrub') store.set({ jd: jdAt(ev.clientX), playing: false });
    else if (drag.mode === 'gap') { measure = { a: jdAt(drag.x), b: jdAt(ev.clientX) }; drawCursor(); }
    else { T.start = drag.s0 - ((ev.clientX - drag.x) / strip.clientWidth) * T.span; touched = performance.now(); drawLanes(); drawCursor(); }
  });
  document.addEventListener('pointerup', (ev) => {
    const d = drag; drag = null; if (!d) return;
    if (d.on) { if (d.mode === 'gap') { measuring = false; measB.setAttribute('aria-pressed', 'false'); } return; }
    const t = d.t, q = (k) => t.closest(`[data-${k}]`);
    if (q('ev')) { const e = store.get().events.find((x) => x.id === q('ev').dataset.ev); store.set({ jd: e.jd, playing: false }); }
    else if (q('evs')) openEvs(q('evs'));
    else if (q('t')) A.pick(q('t').dataset.id);
    else if (q('lane') && t.closest('.tr')) toggleLane(q('lane').dataset.lane);
    else { if (measure) { measure = null; drawCursor(); return; } store.set({ jd: jdAt(ev.clientX), playing: false }); }
  });
  const toggleLane = (k) => { laneOpen.has(k) ? laneOpen.delete(k) : laneOpen.add(k); drawLanes(); };
  lanes.addEventListener('click', (ev) => { const cr = ev.target.closest('[data-crew]'); if (cr) { A.pick(cr.dataset.crew); return; } const g = ev.target.closest('.gu'); if (!g) return; const b = ev.target.closest('[data-lane],[data-id]'); if (!b) return; b.dataset.lane !== undefined ? toggleLane(b.dataset.lane) : A.pick(b.dataset.id); });
  const wheel = (ev) => { if (ev.currentTarget === lanes && !ev.target.closest('.tr')) return; if (ev.currentTarget === lanes && !ev.ctrlKey && lanes.scrollHeight > lanes.clientHeight + 2) return; ev.preventDefault(); const at = jdAt(ev.clientX), u = (at - T.start) / T.span; T.span = Math.max(1, Math.min(182625, T.span * Math.exp(ev.deltaY * 0.0015))); T.start = at - u * T.span; touched = performance.now(); drawLanes(); drawCursor(); };
  strip.addEventListener('wheel', wheel, { passive: false }); lanes.addEventListener('wheel', wheel, { passive: false });
  function openEvs(b) {
    const ids = b.dataset.evs.split(','), es = ids.map((i) => store.get().events.find((e) => e.id === i)), h = bb.getBoundingClientRect(), r = b.getBoundingClientRect(); evPop = true;
    pop.innerHTML = `<div class="pc-head"><b>${es.length} events</b><button class="x" data-x aria-label="Close">${icon('close')}</button></div>${es.map((e) => `<button data-jump="${e.jd}"><i style="background:${e.color}"></i><span class="nm">${esc(e.title)}</span><span class="n">${short(e.jd)}</span></button>`).join('')}`;
    pop.hidden = false; pop.style.left = `${Math.max(4, Math.min(h.width - pop.offsetWidth - 4, r.left - h.left - 100))}px`; pop.style.bottom = `${h.bottom - r.top + 6}px`; tip('');
  }
  const closeEvs = () => { const w = !pop.hidden; pop.hidden = true; evPop = null; return w; };
  pop.addEventListener('click', (ev) => { const b = ev.target.closest('[data-jump]'); if (b) store.set({ jd: +b.dataset.jump, playing: false }); if (b || ev.target.closest('[data-x]')) closeEvs(); });
  document.addEventListener('pointerdown', (ev) => { if (evPop && !pop.contains(ev.target)) closeEvs(); if (openPile && !card.contains(ev.target) && !layer.contains(ev.target)) closePile(); }, true);
  const stepEvent = (dir) => { const jd = store.get().jd, es = store.get().events.filter(evPasses).sort((a, b) => a.jd - b.jd), e = dir > 0 ? es.find((x) => x.jd > jd + 1e-5) : es.filter((x) => x.jd < jd - 1e-5).at(-1); if (!e) { A.toast(dir > 0 ? 'No later event' : 'No earlier event'); return; } store.set({ jd: e.jd, playing: false }); $('#toasts').replaceChildren(); A.toast(`${e.title} · ${dayText(e.jd)}`); };
  prevB.addEventListener('click', () => stepEvent(-1)); nextB.addEventListener('click', () => stepEvent(1));
  document.addEventListener('keydown', (ev) => { if (ev.ctrlKey || ev.altKey || ev.metaKey || /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName ?? '') || document.querySelector('dialog[open]')) return; if (ev.key === '<') stepEvent(-1); else if (ev.key === '>') stepEvent(1); });
  measB.addEventListener('click', () => { measuring = !measuring; measB.setAttribute('aria-pressed', String(measuring)); if (!measuring) return; measure = null; drawCursor(); });
  $('.tl-presets').addEventListener('click', (ev) => { ev.stopPropagation(); const b = ev.target.closest('button'); if (!b) return; if (b.dataset.a === 'fit') fit(); else { const n = +b.dataset.span, u = Math.min(0.9, Math.max(0.1, (store.get().jd - T.start) / T.span)); T.start = store.get().jd - u * n; T.span = n; } drawLanes(); drawCursor(); }, true);
  more.addEventListener('click', () => { requestAnimationFrame(() => { drawLanes(); drawCursor(); }); });
  new ResizeObserver(() => { drawLanes(); drawCursor(); }).observe(strip);

  const wasClose = A.closeMenus; A.closeMenus = () => { const a = [closePile(), closeEvs(), measure ? ((measure = null), drawCursor(), true) : false].some(Boolean); return wasClose() || a; };

  // ---------------------------------------------------------------- keep it all in step
  const draw = () => { if (store.get().sidebarCollapsed) return; tab === 'objects' ? drawList() : drawPanel(); };
  function refresh() { order = pileSig = ''; draw(); drawFilter(); inspect(); drawLanes(); drawCursor(); drawStatus(true); if (openPile) requestAnimationFrame(drawCard); V.invalidate(4); }
  let slow = 0;
  store.subscribe((s, ch) => {
    const has = (...k) => k.some((x) => ch.includes(x));
    if (has('objects', 'events', 'selection', 'hiddenIds', 'search', 'sidebarCollapsed')) { if (has('selection')) allShips = false; refresh(); return; }
    if (has('jd', 'playing')) {
      const u = (s.jd - T.start) / T.span; if ((u < 0 || u > 1 || (s.playing && u > 0.97)) && performance.now() - touched > 1200 && !drag) { T.start = s.jd - (s.playing ? 0.1 : 0.4) * T.span; drawLanes(); }
      drawCursor(); drawStatus(); const n = performance.now(); if (n - slow > 500 || !s.playing) { slow = n; draw(); if (app.classList.contains('time-open')) drawLanes(); }
    }
  });
  fit(); if (many()) { const jd = store.get().jd; T.start = jd - 5; T.span = 46; }
  app.classList.add('fx'); refresh();
  window.__fx = { setFilter, facOf, laneOpen, openRows, T, detach, showTab, get factions() { return factions; }, get piles() { return piles; }, refresh, where, movers, trips, drawLanes };
};
