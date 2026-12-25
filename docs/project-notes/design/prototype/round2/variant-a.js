(() => {
  const { $, app, store, icon, el, layersMenu, scenarioMenu, openList, find, setTime } = window.__proto;
  const bar = $('#topbar'), g = () => el('<div class="topgroup glass"></div>');
  const left = g(), mid = g(), right = g();
  const obj = el(`<button class="btn list-btn" aria-expanded="false" title="Show or hide the object list (O)">${icon('objects')}Objects</button>`);
  const fnd = el(`<button class="btn icon-only list-btn" title="Find an object" aria-label="Find an object">${icon('find')}</button>`);
  obj.addEventListener('click', () => openList(!!store.get().sidebarCollapsed)); fnd.addEventListener('click', find);
  left.append(obj, fnd, el('<span class="sep"></span>'), ...scenarioMenu());
  mid.append($('#look-switch'), el('<span class="sep"></span>'), layersMenu(), $('#view-menu-btn').parentElement, $('#follow-pill'));
  $('#btn-add').innerHTML = `${icon('plus')}Add`;
  const help = $('#btn-help'); help.classList.add('icon-only'); help.innerHTML = icon('help'); help.setAttribute('aria-label', 'Help');
  right.append($('#btn-add'), $('#tools-menu-btn').parentElement, help);
  bar.append(left, mid, el('<span style="flex:1;pointer-events:none"></span>'), right);
  const sync = () => obj.setAttribute('aria-expanded', String(!store.get().sidebarCollapsed));
  store.subscribe((_s, ch) => { if (ch.includes('sidebarCollapsed')) sync(); });
  store.set({ sidebarCollapsed: true, inspectorCollapsed: false }); sync(); setTime(false);
})();
