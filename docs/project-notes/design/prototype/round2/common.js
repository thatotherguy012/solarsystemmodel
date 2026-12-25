// Shared behaviour of the three prototypes. Nodes are moved, never copied: every button keeps its own working handler.
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const app = $('#app'), ssm = window.__ssm, store = ssm.store;
  const P = {
    objects: 'M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01', find: 'M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9ZM10.3 10.3 13.5 13.5',
    layers: 'M8 2 14 5.2 8 8.4 2 5.2ZM2.6 8.3 8 11.2l5.4-2.9M2.6 11.2 8 14l5.4-2.8', plus: 'M8 3v10M3 8h10', book: 'M3 3.2c2-.7 3.6-.6 5 .6 1.4-1.2 3-1.3 5-.6v9.3c-2-.7-3.6-.6-5 .6-1.4-1.2-3-1.3-5-.6ZM8 3.8v9.3',
    tools: 'M2.5 13.5 10 6M10 2.5v3.6h3.6M4 2.5v3M2.5 4h3M12 10.5v3M10.5 12h3', help: 'M6 6.2a2 2 0 1 1 2.9 1.8c-.6.3-.9.7-.9 1.4M8 11.8h.01M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8Z',
    up: 'M4 10l4-4 4 4', close: 'M4 4l8 8M12 4l-8 8',
  };
  const icon = (k) => `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="${P[k]}"/></svg>`;
  const el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild; };

  // search lives on top of the list it filters
  const head = $('#sidebar .panel-head'), search = $('.search-wrap');
  head.prepend(search); search.prepend(el(icon('find'))); $('#search').placeholder = 'Find an object';
  // Simple / Full sits where its effect is seen
  $('#inspector .panel-head').prepend($('.actions .seg-switch'));

  // clock row
  const ctl = $('#timebar .tb-controls'), extra = el('<div class="tb-extra"></div>');
  [...ctl.children].filter((n) => !n.classList.contains('btn-group')).forEach((n) => extra.append(n));
  ctl.append(extra);
  $('#timebar .date-text').after(el('<span class="utc">UTC</span>'));
  $('#timebar .date-text').title = 'Click to type another date: YYYY-MM-DD or YYYY-MM-DD HH:MM (UTC), then Enter';
  $('#bottombar').append(el('<div class="row-break"></div>'));
  const more = el(`<button class="btn time-more" aria-expanded="false" title="Step, speed, time span and story events">${icon('up')}<span>More</span></button>`);
  $('#bottombar').append(more);
  const setTime = (on) => { app.classList.toggle('time-open', on); more.setAttribute('aria-expanded', String(on)); more.querySelector('span').textContent = on ? 'Less' : 'More'; };
  more.addEventListener('click', () => setTime(!app.classList.contains('time-open')));

  // is anything selected?
  const sel = () => app.classList.toggle('has-sel', !!store.get().selection);
  store.subscribe((_s, ch) => { if (ch.includes('selection')) sel(); }); sel();

  // "About this picture": the small print about real and illustrative surfaces, one click away
  const body = $('#inspector-body');
  const about = () => {
    const old = $('.about-pic', body), prov = $('.provenance', body);
    if (!prov) { old?.remove(); return; }
    if (old) return;
    const b = el(`<button class="about-pic">${$('.prov-made', prov) ? 'About this picture: <b>partly illustrative</b>' : 'About this picture'}</button>`);
    b.addEventListener('click', () => body.classList.toggle('pic-open'));
    body.append(b);
  };
  new MutationObserver(about).observe(body, { childList: true, subtree: true }); about();

  // small pop-ups of our own (Layers): close on an outside click and on Esc, like the menus of the app
  const pops = [];
  const closePops = () => { let any = false; for (const p of pops) { if (!p.pop.hidden) any = true; p.pop.hidden = true; p.btn.setAttribute('aria-expanded', 'false'); } return any; };
  document.addEventListener('click', (ev) => { if (!pops.some((p) => p.pop.contains(ev.target) || p.btn.contains(ev.target))) closePops(); }, true);
  const was = ssm.app.closeMenus; ssm.app.closeMenus = () => { const a = closePops(); return was() || a; };
  const popup = (btn, pop) => { pops.push({ btn, pop }); btn.addEventListener('click', () => { const open = pop.hidden; ssm.app.closeMenus(); pop.hidden = !open; btn.setAttribute('aria-expanded', String(open)); }); };

  const layerList = () => { const d = el('<div class="layer-list"></div>'); d.append($('#toggle-chips'), $('.ll-chips'), $('.marker-size')); return d; };
  const layersMenu = () => {
    const m = el('<div class="menu"><button class="btn q" aria-haspopup="true" aria-expanded="false" title="What is drawn: orbit lines, names, moons, asteroids …">Layers ▾</button><div class="layers-pop" hidden></div></div>');
    m.lastChild.append(layerList()); popup(m.firstChild, m.lastChild); return m;
  };
  // the scenario menu opens from the scenario's own name; renaming becomes its first item
  const scenarioMenu = () => {
    const menu = $('#scenario-menu-btn').parentElement, btn = $('#scenario-menu-btn'), nameBtn = $('#scenario-name');
    const show = () => { btn.innerHTML = '<span class="sc-name"></span> ▾'; btn.firstChild.textContent = store.get().scenarioName || 'Untitled scenario'; };
    show(); store.subscribe((_s, ch) => { if (ch.includes('scenarioName')) show(); });
    const ren = el('<button role="menuitem">Rename…</button>');
    ren.addEventListener('click', () => { ssm.app.closeMenus(); nameBtn.click(); $('.scenario-name-input')?.focus(); });
    $('#scenario-menu').prepend(ren, el('<hr>')); $('#scenario-menu').classList.remove('right');
    return [nameBtn, menu];
  };
  const openList = (on = true) => store.set({ sidebarCollapsed: !on });
  const find = () => { openList(); setTimeout(() => $('#search').focus(), 30); };
  window.__proto = { $, app, store, icon, el, setTime, layerList, layersMenu, scenarioMenu, openList, find, popup, ssm };
})();
