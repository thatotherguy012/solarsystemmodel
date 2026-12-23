// What an upgrade to the corrected positions changed in the user's scenario, in plain words: the lists of the message
// (src/ui/modals/moonNotice.js) and the text file it can save. Nothing here touches the page, so the wording can be
// tested on its own (tests/numeric/upgrade-list.test.mjs). The facts come from migrateScenario (src/sim/migrate.js).
import { formatJd, formatDuration } from '../astro/time.js';

const MINUTE = 1 / 1440;
/** A course change or engine cut that moved by less than this (km) is not worth a line of its own. */
const SMALL_KM = 100;

const span = (d) => (d < 0.5 * MINUTE ? `${Math.round(d * 86400)} s` : d < 1 / 24 ? `${Math.round(d * 1440)} min` : formatDuration(d));
/** "22 min earlier" / "1.20 h later" */
export const shift = (days) => `${span(Math.abs(days))} ${days < 0 ? 'earlier' : 'later'}`;

/** A stop's name as it reads in a sentence ("start (orbit about Titan)" is how a route names its own first stop). */
const stopName = (name) => String(name).replace(/^start \(/, 'its start (');
const leg = (c) => `${stopName(c.from)} → ${stopName(c.to)}`;
const kmText = (km) => (km >= 1e6 ? `${(km / 1e6).toPrecision(3)} million km` : `${Number(km.toPrecision(3)).toLocaleString('en-US')} km`);

/** "6.00 h after it", "just before it", "at the same time" */
function relation(eventJd, jd) {
  const d = eventJd - jd;
  return Math.abs(d) < MINUTE ? 'at the same time' : `${span(Math.abs(d))} ${d < 0 ? 'before' : 'after'} it`;
}

/** The dates that moved near one event, nearest first, each in words. */
function aboutEvent(near) {
  const minutes = (c) => Math.round(Math.abs(c.jd - c.oldJd) / MINUTE); // (dates typed to the minute: closer than that is chance)
  return [...near].sort((a, b) => minutes(a) - minutes(b)).map((c) => {
    const what = c.what === 'arrival' ? `arrives at ${stopName(c.to)}` : c.what === 'departure' ? `leaves ${stopName(c.to)}` : `changes course${c.to ? ` on the way to ${stopName(c.to)}` : ''}`;
    return `${c.object} now ${what} on ${formatJd(c.newJd)}, ${shift(c.newJd - c.oldJd)}. The event was ${relation(c.jd, c.oldJd)} and is now ${relation(c.jd, c.newJd)}.`;
  });
}

/**
 * @param {Object} report what migrateScenario returned (changes, kept, moved, resized, events)
 * @returns {{
 *   arrivals:Row[], departures:Row[], broken:Row[], kept:Row[], moved:Row[], resized:Row[], events:Row[],
 *   small:number, smallDepartures:number, datesMoved:boolean, any:boolean }}
 *   Row: { who, text }, plain text, to be read one after the other. `small`: trips (and course changes) that moved by
 *   so little that they get no line; `datesMoved`: an arrival, departure or course change moved by a minute or more;
 *   `any`: something of the user's is different
 */
export function upgradeList(report) {
  const changes = report.changes ?? [], keptAll = report.kept ?? [], movedAll = report.moved ?? [], resized = report.resized ?? [];
  const big = changes.filter((c) => Math.abs(c.newJd - c.oldJd) >= MINUTE);
  const left = changes.filter((c) => c.departs && Math.abs(c.departs.newJd - c.departs.oldJd) >= MINUTE);
  const far = movedAll.filter((c) => c.km >= SMALL_KM || c.oldJd != null);
  const byEvent = new Map();
  for (const e of report.events ?? []) { const key = e.id ?? `${e.title}|${e.jd}`; byEvent.set(key, [...(byEvent.get(key) ?? []), e]); }
  return {
    arrivals: big.map((c) => {
      // (a stop that ends on a fixed date and has lost more than half its length is worth saying)
      const cut = c.stop && !c.departs && c.stop.newDays < c.stop.oldDays / 2 ? ` It still leaves on ${formatJd(c.stop.departJd)}, so its stop there is now ${span(c.stop.newDays)} instead of ${span(c.stop.oldDays)}.` : '';
      return { who: c.object, text: `, ${leg(c)}: now arrives ${formatJd(c.newJd)} (was ${formatJd(c.oldJd)}, ${shift(c.newJd - c.oldJd)}).${cut}` };
    }),
    departures: left.map((c) => ({ who: c.object, text: `, leaving ${stopName(c.to)}: now departs ${formatJd(c.departs.newJd)} (was ${formatJd(c.departs.oldJd)}, ${shift(c.departs.newJd - c.departs.oldJd)}). ${c.stop.oldDays > 0 ? `It stops there for ${span(c.stop.newDays)}, as before.` : 'It passes through without stopping, as before.'}` })),
    broken: keptAll.filter((c) => c.leavesJd != null).map((c) => ({ who: c.object, text: `, ${leg(c)}: is to arrive ${formatJd(c.jd)}, but now leaves only on ${formatJd(c.leavesJd)}.` })),
    kept: keptAll.filter((c) => c.leavesJd == null).map((c) => ({ who: c.object, text: `, ${leg(c)}: still arrives ${formatJd(c.jd)}.` })),
    moved: far.map((c) => ({ who: c.object, text: `: its course change of ${formatJd(c.oldJd ?? c.jd)}${c.toward ? `, on the way to ${stopName(c.toward)},` : ''} now happens ${c.oldJd != null ? `on ${formatJd(c.jd)} (${shift(c.jd - c.oldJd)}), ` : ''}about ${kmText(c.km)} from where it was recorded.` })),
    resized: resized.map((c) => ({ who: c.object, text: ` (${c.worlds.join(', ')})` })),
    events: [...byEvent.values()].map((near) => ({ who: near[0].title, text: `, ${formatJd(near[0].jd)}.`, about: aboutEvent(near) })),
    small: changes.length - big.length + (movedAll.length - far.length),
    smallDepartures: changes.filter((c) => c.departs).length - left.length,
    datesMoved: big.length > 0 || left.length > 0 || far.some((c) => c.oldJd != null),
    any: changes.length + keptAll.length + movedAll.length + resized.length > 0,
  };
}

/** What stands above the list of departures. (A ship that passes through leaves when it arrives, earlier or later.) */
export function departuresIntro(report) {
  const left = (report.changes ?? []).filter((c) => c.departs && Math.abs(c.departs.newJd - c.departs.oldJd) >= MINUTE), one = left.length === 1;
  const late = left.every((c) => c.stop.oldDays > 0);
  return `${one ? 'This departure was' : 'These departures were'} moved too${late ? ', because the ship now arrives after it was to leave' : ' with the arrival before'}. ${one ? 'The stop is' : 'Each stop is'} as long as it was:`;
}

/** The sentence about the departures that are not in the list: true for this scenario, whatever happened in it. */
export function departuresSentence(list) {
  const which = list.departures.length ? 'No other departure was moved' : 'No departure was moved';
  return `${which}${list.smallDepartures ? ' by as much as a minute' : ''}, so a stop that ends on a fixed date is now a little shorter or longer.`;
}

/** "3 other trips moved by less than a minute." Empty when there are none. */
export function smallSentence(list) {
  if (!list.small) return '';
  const others = list.arrivals.length || list.departures.length || list.moved.length ? ' other' : '';
  return `${list.small}${others} ${list.small === 1 ? 'trip' : 'trips'} moved by less than a minute.`;
}

/**
 * The same lists as a plain text file: the user's record of the old dates beside the new ones. Here the trips that
 * moved by less than a minute are written out too.
 * @param {Object} report as above
 * @param {{name:string, writtenAt:string}} about the scenario's name; when the file was written, in words
 */
export function upgradeText(report, { name, writtenAt }) {
  const list = upgradeList(report), out = [];
  const small = (report.changes ?? []).filter((c) => Math.abs(c.newJd - c.oldJd) < MINUTE).map((c) => ({ who: c.object, text: `, ${leg(c)}: arrives ${formatJd(c.newJd)}, ${shift(c.newJd - c.oldJd)} than before.` }));
  const section = (title, rows) => {
    if (!rows.length) return;
    out.push('', title);
    for (const r of rows) { out.push(`  - ${r.who}${r.text}`); for (const line of r.about ?? []) out.push(`      ${line}`); }
  };
  out.push(`Old and new dates of “${name}”`, `Written ${writtenAt}.`, '',
    `The ${report.from >= 2 ? 'asteroids, dwarf planets and comets' : 'moons, asteroids, dwarf planets and comets'} were moved to where NASA JPL has them, and the trips to and from them were worked out again.`,
    'All dates are UTC. The tool works with the new dates; this list is the record of the old ones.');
  section('Arrivals that moved', list.arrivals);
  section('Departures that moved with them', list.departures);
  section('Trips that no longer work as typed: the ship now leaves after it is to arrive', list.broken);
  section('Course changes and engine cuts that moved', list.moved);
  section('Trips that keep their dates (their path, speeds and burns are different)', list.kept);
  section('Trips that moved by less than a minute', small);
  section('Story events within a day of a date that moved (the events themselves were not moved)', list.events);
  section('Objects at a dwarf planet whose size was corrected', list.resized);
  return out.join('\r\n') + '\r\n';
}
