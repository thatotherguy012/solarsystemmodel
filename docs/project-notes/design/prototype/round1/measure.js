// share of the window with nothing of the interface over the 3D view (union of the boxes of everything that is drawn or takes a click)
() => {
  const W = innerWidth, H = innerHeight, S = 2, gw = W / S | 0, gh = H / S | 0, grid = new Uint8Array(gw * gh);
  const alpha = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return 0; const p = m[1].split(/[ ,/]+/); return p.length > 3 ? +p[3] : 1; };
  const host = document.querySelector('#canvas-host');
  const add = (r) => { for (let y = Math.max(0, Math.floor(r.t / S)); y < Math.min(gh, Math.ceil(r.b / S)); y++) for (let x = Math.max(0, Math.floor(r.l / S)); x < Math.min(gw, Math.ceil(r.r / S)); x++) grid[y * gw + x] = 1; };
  const walk = (e, clip) => {
    if (e === host || e.id === 'toasts') return;
    const cs = getComputedStyle(e); if (cs.display === 'none') return;
    let c = clip; const q = e.getBoundingClientRect();
    if (cs.display !== 'contents') {
      const r = { l: Math.max(q.left, clip.l), t: Math.max(q.top, clip.t), r: Math.min(q.right, clip.r), b: Math.min(q.bottom, clip.b) };
      const paints = e.id !== 'viewport' && e.id !== 'app' && (alpha(cs.backgroundColor) > 0 || (parseFloat(cs.borderTopWidth) > 0 && alpha(cs.borderTopColor) > 0) || /^(BUTTON|INPUT|SELECT|svg)$/i.test(e.tagName) || [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()));
      if (paints && cs.visibility !== 'hidden' && r.r > r.l && r.b > r.t) add(r);
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') c = r;
    }
    for (const k of e.children) walk(k, c);
  };
  walk(document.querySelector('#app'), { l: 0, t: 0, r: W, b: H });
  let n = 0; for (const v of grid) n += v;
  return Math.round((1 - n / grid.length) * 1000) / 10;
}
