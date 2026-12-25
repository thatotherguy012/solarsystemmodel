// The timeline's arithmetic, apart from the page: tick labels for a stretch of time, gaps and distances in words, and
// where the names of the events go. Nothing here touches the document, so the unit tests can check it.
import { jdToCivil, civilToJd } from '../astro/time.js';

export const YEAR = 365.25;
export const MIN_SPAN = 1;
/** the widest the wheel goes; "Whole scenario" goes as far as the scenario does */
export const MAX_SPAN = 500 * YEAR;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const UNIT_DAYS = { h: 1 / 24, d: 1, m: 30.44, y: YEAR };
const STEPS = [
  ['h', 1], ['h', 2], ['h', 3], ['h', 6], ['h', 12],
  ['d', 1], ['d', 2], ['d', 5], ['d', 10],
  ['m', 1], ['m', 2], ['m', 3], ['m', 6],
  ['y', 1], ['y', 2], ['y', 5], ['y', 10], ['y', 20], ['y', 25], ['y', 50], ['y', 100],
  ['y', 200], ['y', 500], ['y', 1000], ['y', 2000], ['y', 5000],
];

export const clampSpan = (x, max = MAX_SPAN) => Math.min(max, Math.max(MIN_SPAN, x));
const pad2 = (n) => String(n).padStart(2, '0');

/**
 * Axis ticks for [start, end] on a strip `widthPx` wide: { jd, label, major }[]. The step is the smallest
 * calendar-aligned unit (hours, days, months, years) that leaves ~64 px per label.
 */
export function axisTicks(start, end, widthPx) {
  const span = end - start;
  const maxLabels = Math.max(2, Math.floor(widthPx / 64));
  const [unit, n] = STEPS.find(([u, k]) => span / (k * UNIT_DAYS[u]) <= maxLabels) ?? STEPS[STEPS.length - 1];
  const out = [];
  if (unit === 'h') {
    for (let h = Math.ceil(((start - 0.5) * 24) / n) * n; h / 24 + 0.5 <= end; h += n) {
      const jd = h / 24 + 0.5;
      const c = jdToCivil(jd + 1e-7);
      out.push(c.hour === 0 ? { jd, label: `${c.day} ${MONTHS[c.month - 1]}`, major: true } : { jd, label: `${pad2(c.hour)}:00`, major: false });
    }
  } else if (unit === 'd') {
    const DAYS = { 1: null, 2: null, 5: [1, 6, 11, 16, 21, 26], 10: [1, 11, 21] }[n];
    for (let jd = Math.ceil(start - 0.5) + 0.5; jd <= end; jd += 1) {
      const c = jdToCivil(jd + 1e-7);
      if (DAYS ? !DAYS.includes(c.day) : n === 2 && (jd - 0.5) % 2 !== 0) continue;
      if (c.day === 1) out.push({ jd, label: c.month === 1 ? String(c.year) : `1 ${MONTHS[c.month - 1]}`, major: true });
      else out.push({ jd, label: `${c.day} ${MONTHS[c.month - 1]}`, major: false });
    }
  } else if (unit === 'm') {
    const c0 = jdToCivil(start);
    let y = c0.year, m = c0.month;
    for (let guard = 0; guard < 400; guard++) {
      const jd = civilToJd(y, m, 1);
      if (jd > end) break;
      if (jd >= start && (m - 1) % n === 0) out.push({ jd, label: m === 1 ? String(y) : MONTHS[m - 1], major: m === 1 });
      if (++m > 12) { m = 1; y++; }
    }
  } else {
    const y0 = Math.ceil(jdToCivil(start).year / n) * n;
    for (let y = y0, guard = 0; guard < 400; y += n, guard++) {
      const jd = civilToJd(y, 1, 1);
      if (jd > end) break;
      if (jd >= start) out.push({ jd, label: String(y), major: y % (n * 5) === 0 });
    }
  }
  return out;
}

/**
 * The dates that belong together round the clock: from the nearest outwards, until the next one would stretch the
 * whole more than `far` times over. So a prologue three centuries earlier does not turn every trip into a sliver when
 * a scenario is opened. (At least the three nearest are always taken: a scenario of few dates is shown whole.)
 * @param {number} jd the clock
 * @param {number[]} dates
 * @returns {number[]} the clock and the dates taken
 */
export function datesNear(jd, dates, far = 6) {
  const out = [jd];
  let lo = jd, hi = jd;
  for (const d of [...dates].sort((a, b) => Math.abs(a - jd) - Math.abs(b - jd))) {
    const next = Math.max(hi, d) - Math.min(lo, d);
    if (out.length > 3 && next > far * Math.max(hi - lo, 30)) break;
    out.push(d); lo = Math.min(lo, d); hi = Math.max(hi, d);
  }
  return out;
}

/** Short label for a span in days ("1 d", "3.5 wk", "2.4 yr"). */
export function spanLabel(days) {
  if (days < 2) return `${(days * 24).toFixed(0)} h`;
  if (days < 14) return `${days.toFixed(days < 10 ? 1 : 0)} d`;
  if (days < 60) return `${(days / 7).toFixed(1)} wk`;
  if (days < 2 * YEAR) return `${(days / 30.4375).toFixed(1)} mo`;
  return `${(days / YEAR).toFixed(days < 20 * YEAR ? 1 : 0)} yr`;
}

/** A gap between two dates in words: "25 min", "7 h", "6 d 4 h", "62 d", "2.4 years". The sign does not matter. */
export function gapText(days) {
  const min = Math.round(Math.abs(days) * 1440);
  if (min < 1) return 'under a minute';
  if (min < 60) return `${min} min`;
  if (min < 600) { const h = Math.floor(min / 60), r = min % 60; return r ? `${h} h ${r} min` : `${h} h`; }
  const h = Math.round(min / 60), d = Math.floor(h / 24), r = h % 24;
  if (d < 1) return `${h} h`;
  if (d < 60) return r ? `${d} d ${r} h` : `${d} d`;
  if (d < 730) return `${Math.round(h / 24)} d`;
  return `${(h / 24 / YEAR).toFixed(1)} years`;
}

/** How far a date is from the clock: "in 6 d 4 h", "3 d ago", "now". */
export function fromClock(jd, now) {
  const x = jd - now;
  return Math.abs(x) < 0.5 / 1440 ? 'now' : x > 0 ? `in ${gapText(x)}` : `${gapText(x)} ago`;
}

/** The same in whole days once it is ten days or more away: "in 18 days". For the line above the timeline. */
export function soonText(jd, now) {
  const x = jd - now;
  return x >= 10 && x < 730 ? `in ${Math.round(x)} days` : fromClock(jd, now);
}

/**
 * Where the events go on a strip: one by one with their names as far as there is room, or folded into a count where
 * they crowd.
 * @param {{jd:number, title:string}[]} events sorted by date, all inside the strip
 * @param {(jd:number) => number} x position on the strip, px
 * @param {number} width of the strip, px
 * @param {number} rows how many rows there are for them
 * @param {(text:string) => number} textWidth
 * @returns {{x:number, row:number, events:Object[], label:number, left:boolean}[]} label: the px the name may take (0:
 *   no room for it); left: the name stands to the left of the mark
 */
export function layoutEvents(events, x, width, rows, textWidth) {
  const MIN_GAP = 18, MARK = 13, LEAST = 56;
  const groups = [];
  for (const e of events) {
    const last = groups[groups.length - 1], at = x(e.jd);
    if (last && at - last.x < MIN_GAP) last.events.push(e);
    else groups.push({ x: at, row: 0, events: [e], label: 0, left: false });
  }
  groups.forEach((g, i) => { g.row = i % rows; });
  groups.forEach((g, i) => {
    if (g.events.length > 1) return;
    const need = MARK + Math.ceil(textWidth(g.events[0].title)) + 4;
    const room = (groups[i + rows]?.x ?? width) - g.x - 8;
    g.label = room >= Math.min(need, LEAST) ? Math.min(need, room) : 0;
    if (g.label >= need) return;
    // not enough room to the right: to the left of the mark, if the one before leaves it
    const before = groups[i - rows];
    const from = before ? before.x + MARK + 1 + (before.left ? 0 : before.label) : 0;
    if (g.x - from > need + 4) { g.left = true; g.label = need; }
  });
  return groups;
}

/** Dark or light words on a bar of this colour (the bar is the colour darkened a little: src/styles-timeline.css). */
export function inkOn(color) {
  const m = /^#?([0-9a-f]{6})$/i.exec(color ?? '');
  if (!m) return '#0a0d12';
  const v = parseInt(m[1], 16), c = [v >> 16, (v >> 8) & 255, v & 255].map((k) => ((k * 0.72 + 6) / 255) ** 2.2);
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] > 0.16 ? '#0a0d12' : '#f2f5fa';
}
