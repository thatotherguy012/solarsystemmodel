// Where the names in the picture go. Each name stands to the right of its mark. Where names would lie on top of each other, the more
// important one keeps its place: what is selected, then worlds, then fleets, then everything else of the user's. The name of a world
// that has no room is left out, as it always was. A name of the user's own things is never left out without a word: it moves aside (to
// the left of its mark, or a line higher or lower), a fleet's in any case, and what still has no room is counted in a small "+3"
// beside the marks, which opens a list on a click (src/ui/pilePop.js).
import { pileId } from './customObjects.js';

/** the lines a name can be moved to, nearest first (px), to either side */
const NEAR = [0, -15, 15], FAR = [0, -15, 15, -30, 30, -45, 45];
const HALF = 8, CHIP_W = 26;
/** names that found no room are counted together when their marks are this close (px) */
const TOGETHER = 90;

/** @param {HTMLElement} layer the element that holds the names */
export function createLabelLayout(layer) {
  const chips = [];
  let shown = []; // the counts in the picture: { id, ids }

  function chipAt(i) {
    while (chips.length <= i) {
      const el = document.createElement('div');
      el.className = 'label label-custom label-here';
      el.hidden = true;
      layer.appendChild(el);
      chips.push({ el, key: '' });
    }
    return chips[i];
  }

  /**
   * @param {Object[]} items what is in the picture (kind, x, y, r, labelW, wantLabel, priority, shift …)
   * @param {{width:number, height:number, hiddenBehind:(it:Object, x0:number)=>boolean, nameOf:(id:string)=>string}} view
   */
  function lay(items, { width, height, hiddenBehind, nameOf }) {
    const cands = items.filter((it) => it.label).sort((a, b) => b.priority - a.priority), placed = [], left = [];
    const free = (r) => { for (const p of placed) if (r[0] < p[2] && r[2] > p[0] && r[1] < p[3] && r[3] > p[1]) return false; return true; };
    // (a name that moves aside had better not cover the mark of something else either)
    const marks = items.filter((it) => (it.kind === 'custom' || it.kind === 'pile') && it.visible && !it.behind);
    const clear = (r, mine) => { for (const m of marks) if (m !== mine && m.x > r[0] - 4 && m.x < r[2] + 4 && m.y > r[1] && m.y < r[3]) return false; return true; };
    const inside = (r) => r[0] > -2 && r[2] < width + 50 && r[1] > -28 && r[3] < height + 28;
    for (const it of cands) {
      // where the name's text begins (it is written to the right of its mark)
      const own = it.kind === 'custom' || it.kind === 'pile', pad = it.kind === 'grid' ? 0 : Math.min(it.r, 400) + 4, x0 = it.x + pad;
      // on screen: the text itself must begin inside the view (a mark just off the left edge used to leave the tail
      // of its name, a stray letter or two, at the edge)
      let show = it.wantLabel && !it.behind && x0 > -2 && it.x < width + 50 && it.y > -20 && it.y < height + 20 && !hiddenBehind(it, x0);
      if (show) {
        const at = (toLeft, dy) => { const x = toLeft ? it.x - pad - it.labelW : x0; return [x, it.y + dy - HALF, x + it.labelW, it.y + dy + HALF]; };
        let to = null;
        if (free(at(false, 0))) to = [false, 0];
        else if (own && it.shift) {
          const always = it.fleet || it.kind === 'pile' || it.priority >= 1000, ways = (always ? FAR : NEAR).flatMap((dy) => [[false, dy], [true, dy]]);
          // (the place it had in the last picture first, so that names do not jump about while time runs)
          if (it.label.userData.to) ways.unshift(it.label.userData.to);
          const good = ways.filter(([l, dy]) => { const r = at(l, dy); return inside(r) && free(r); });
          to = good.find((w) => clear(at(...w), it)) ?? good[0] ?? (always ? [false, 0] : null);
        }
        if (to) { placed.push(at(...to)); it.shift?.(...to); it.label.userData.to = to[0] || to[1] ? to : null; }
        else { show = false; if (own) left.push(it); }
      }
      it.label.visible = !!show; // never undefined: the label layer hides only what is exactly false
    }

    // ---- what had no room
    const groups = [];
    for (const it of left) {
      const near = groups.map((g) => [Math.hypot(g.x - it.x, g.y - it.y), g]).filter(([d]) => d < TOGETHER).sort((a, b) => a[0] - b[0])[0]?.[1];
      if (near) near.ids.push(it.id); else groups.push({ x: it.x, y: it.y, r: it.r, ids: [it.id] });
    }
    shown = groups.map((g, i) => {
      const spots = [];
      for (const dy of [0, 14, -14, 28, -28, 42, -42]) for (const x of [g.x + g.r + 3, g.x - g.r - 3 - CHIP_W]) spots.push([x, g.y + dy - HALF, x + CHIP_W, g.y + dy + HALF]);
      // (at the end of a name close by, when there is no room beside the mark)
      for (const p of placed) if (Math.hypot(p[2] - g.x, (p[1] + p[3]) / 2 - g.y) < 170) spots.push([p[2] + 2, p[1], p[2] + 2 + CHIP_W, p[3]]);
      const r = spots.find((s) => inside(s) && free(s)) ?? spots[0], id = pileId('c', g.ids[0]), c = chipAt(i), key = `${id}|${g.ids.length}|${Math.round(r[0])}|${Math.round(r[1])}`;
      placed.push(r);
      if (c.key !== key) {
        c.key = key;
        c.el.dataset.id = id;
        c.el.textContent = `+${g.ids.length}`;
        c.el.title = `${g.ids.length} more here: ${g.ids.slice(0, 6).map(nameOf).join(', ')}${g.ids.length > 6 ? ' …' : ''}`;
        c.el.style.transform = `translate(${Math.round(r[0])}px, ${Math.round(r[1])}px)`;
      }
      c.el.hidden = false;
      return { id, ids: g.ids };
    });
    for (let i = groups.length; i < chips.length; i++) { chips[i].el.hidden = true; chips[i].key = ''; }
  }

  return { lay, /** What a count stands for: the ids, or null. */ hereAt: (id) => shown.find((x) => x.id === id)?.ids ?? null };
}
