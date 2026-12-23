// What an upgrade to the corrected positions changed in the user's scenario, in plain words: the lists of the message
// (src/ui/modals/moonNotice.js) and the text file it can save. Nothing here touches the page, so the wording can be
// tested on its own (tests/numeric/upgrade-list.test.mjs). The facts come from migrateScenario (src/sim/migrate.js).
import { formatJd, jdToCivil, civilToJd } from '../astro/time.js';

const MINUTE = 1 / 1440;
/** A course change or engine cut that moved by less than this (km) is not worth a line of its own. */
const SMALL_KM = 100;
/** A stop whose length changed by more than this share of what it was (and by a minute or more) gets a line. */
const STOP_SHARE = 0.1;

// ---------------------------------------------------------------------------------------------- times

/** A date as whole minutes, exactly as it is written out: what is said between two dates is what a reader finds by subtracting them. */
const minuteOf = (jd) => { const c = jdToCivil(jd); return Math.round(civilToJd(c.year, c.month, c.day, c.hour, c.minute) * 1440); };
/** "35 min", "5 h 55 min", "1 day 1 h 5 min", "17 days 22 h" */
export function minutesText(m) {
  const n = Math.abs(Math.round(m)), d = Math.floor(n / 1440), h = Math.floor((n % 1440) / 60), min = n % 60;
  const parts = [];
  if (d) parts.push(`${d} ${d === 1 ? 'day' : 'days'}`);
  if (h) parts.push(`${h} h`);
  if (min && d < 10) parts.push(`${min} min`);
  return parts.join(' ') || '0 min';
}
/** The length of a stop: "29 min", "40 s", "no time at all". */
export const stopText = (days) => (days < 1 / 86400 ? 'no time at all' : days < MINUTE ? `${Math.round(days * 86400)} s` : minutesText(days * 1440));
/** "5 h 55 min later", "2 s earlier" */
export function shift(oldJd, newJd) {
  const small = Math.abs(newJd - oldJd) < MINUTE;
  return `${small ? `${Math.round(Math.abs(newJd - oldJd) * 86400)} s` : minutesText(minuteOf(newJd) - minuteOf(oldJd))} ${newJd < oldJd ? 'earlier' : 'later'}`;
}
/** Where a date lies from another: "6 h after it", "at the same time" */
function relation(jd, other) {
  const d = minuteOf(jd) - minuteOf(other);
  return d === 0 ? 'at the same time' : `${minutesText(d)} ${d < 0 ? 'before' : 'after'} it`;
}

// ---------------------------------------------------------------------------------------------- words

/** A stop's name as it reads in a sentence ("start (orbit about Titan)" is how a route names its own first stop). */
const stopName = (name) => String(name).replace(/^start \(/, 'its start (');
const leg = (c) => `${stopName(c.from)} → ${stopName(c.to)}`;
const kmText = (km) => (km >= 1e6 ? `${Number((km / 1e6).toPrecision(3)).toLocaleString('en-US')} million km` : `${Number(km.toPrecision(3)).toLocaleString('en-US')} km`);
const moved = (c) => Math.abs(c.newJd - c.oldJd) >= MINUTE;
/** What a ship does at a date that moved. */
function doing(c, there = null) {
  const to = c.to ? there ?? stopName(c.to) : null;
  if (c.what === 'arrival') return there ? 'arrives there' : `arrives at ${to}`;
  if (c.what === 'departure') return there ? 'leaves it' : `leaves ${to}`;
  return `${c.what === 'cut' ? 'cuts its engines' : 'changes course'}${to ? ` on the way to ${to}` : ''}`;
}

/** The dates that moved near one event: the ship the event speaks of first, then the nearest. */
function aboutEvent(near) {
  const minutes = (c) => Math.abs(minuteOf(c.jd) - minuteOf(c.oldJd));
  return [...near].sort((a, b) => (b.about ?? 0) - (a.about ?? 0) || minutes(a) - minutes(b))
    .map((c) => `${c.object} now ${doing(c)} on ${formatJd(c.newJd)}, ${shift(c.oldJd, c.newJd)}. The event was ${relation(c.jd, c.oldJd)} and is now ${relation(c.jd, c.newJd)}.`);
}
/** The dates that moved near an "Exists from" or "Exists until" date, and what is wrong now. */
function aboutExists(near) {
  return near.map((c) => {
    const until = c.exists === 'until', out = (jd) => (until ? jd > c.jd : jd < c.jd), ship = c.own ? 'It' : c.object;
    const wrong = !out(c.newJd) ? '' : c.own
      ? until ? ` So it disappears before it ${c.what === 'arrival' ? 'arrives' : c.what === 'departure' ? 'leaves' : 'does so'}: give it a later date (select it, Edit).` : ` So it does so before it exists: give it an earlier date (select it, Edit).`
      : ` ${c.title} ${until ? 'no longer exists' : 'does not exist yet'} by then.`;
    return `${ship} now ${doing(c, c.own ? null : 'there')} on ${formatJd(c.newJd)}, ${shift(c.oldJd, c.newJd)}. The date was ${relation(c.jd, c.oldJd)} and is now ${relation(c.jd, c.newJd)}.${wrong}`;
  });
}

// ---------------------------------------------------------------------------------------------- the lists

/** Did the length of this stop change enough to be named? (Not those given back their length: they have their own list.) */
const stopChanged = (c) => c.stop && !c.stop.restored && Math.abs(c.stop.newDays - c.stop.oldDays) >= MINUTE && Math.abs(c.stop.newDays - c.stop.oldDays) > STOP_SHARE * c.stop.oldDays;

/**
 * @param {Object} report what migrateScenario returned (changes, kept, moved, resized, events)
 * @returns {{
 *   own:string[], restored:Row[], arrivals:Row[], departures:Row[], stops:Row[], broken:Row[], kept:Row[], left:Row[], moved:Row[],
 *   resized:Row[], exists:Row[], events:Row[], small:number, smallDepartures:number, datesMoved:boolean, any:boolean }}
 *   Row: { who, text, about }, plain text, to be read one after the other. `small`: trips (and course changes) that
 *   moved by so little that they get no line; `datesMoved`: an arrival, departure or course change moved by a minute or
 *   more; `any`: something of the user's is different
 */
export function upgradeList(report) {
  const changes = report.changes ?? [], keptAll = report.kept ?? [], points = report.moved ?? [], resized = report.resized ?? [];
  const big = changes.filter(moved);
  const gone = changes.filter((c) => c.departs && moved(c.departs));
  const far = points.filter((c) => c.km >= SMALL_KM || c.oldJd != null);
  const group = (list) => { const by = new Map(); for (const e of list) { const key = e.id ?? `${e.title}|${e.jd}`; by.set(key, [...(by.get(key) ?? []), e]); } return [...by.values()]; };
  const near = report.events ?? [];
  return {
    restored: changes.filter((c) => c.stop?.restored).map((c) => ({ who: c.object, text: ` stops at ${stopName(c.to)} for ${stopText(c.stop.newDays)} again: from ${formatJd(c.newJd)} to ${formatJd(c.stop.departJd)}.` })),
    arrivals: big.map((c) => ({ who: c.object, text: `, ${leg(c)}: now arrives ${formatJd(c.newJd)} (was ${formatJd(c.oldJd)}, ${shift(c.oldJd, c.newJd)}).` })),
    departures: gone.map((c) => ({ who: c.object, text: `, leaving ${stopName(c.to)}: now departs ${formatJd(c.departs.newJd)} (was ${formatJd(c.departs.oldJd)}, ${shift(c.departs.oldJd, c.departs.newJd)}). ${c.stop.oldDays > 0 ? `It stops there for ${stopText(c.stop.newDays)}, as ${c.stop.restored ? 'it first did' : 'before'}.` : 'It passes through without stopping, as before.'}` })),
    stops: changes.filter(stopChanged).map((c) => ({ who: c.object, text: ` at ${stopName(c.to)}: now stops for ${stopText(c.stop.newDays)} (was ${stopText(c.stop.oldDays)}) and leaves on ${formatJd(c.stop.departJd)}, as before.` })),
    broken: keptAll.filter((c) => c.leavesJd != null).map((c) => ({ who: c.object, text: `, ${leg(c)}: is to arrive ${formatJd(c.jd)}, but now leaves only on ${formatJd(c.leavesJd)}.` })),
    left: keptAll.filter((c) => c.left).map((c) => ({ who: c.object, text: ` at ${stopName(c.to)}: it stops for ${stopText(c.left.now)} now, and stopped for ${stopText(c.left.was)} at first.` })),
    own: keptAll.filter((c) => c.own).map((c) => c.object),
    kept: keptAll.filter((c) => c.leavesJd == null && !c.left && !c.own).map((c) => ({ who: c.object, text: `, ${leg(c)}: still arrives ${formatJd(c.jd)}.` })),
    moved: far.map((c) => ({ who: c.object, text: ` ${c.cut ? 'cut its engines' : 'changed course'} on ${formatJd(c.oldJd ?? c.jd)}${c.toward ? `, on the way to ${stopName(c.toward)}` : ''}. ${c.oldJd != null ? `That is now on ${formatJd(c.jd)} (${shift(c.oldJd, c.jd)}), and the` : 'The'} place where it happened is now about ${kmText(c.km)} away from the old one.` })),
    resized: resized.map((c) => ({ who: c.object, text: ` (${c.worlds.join(', ')})` })),
    exists: group(near.filter((e) => e.exists)).map((e) => ({ who: e[0].title, text: `, “Exists ${e[0].exists}” ${formatJd(e[0].jd)}.`, about: aboutExists(e) })),
    events: group(near.filter((e) => !e.exists)).map((e) => ({ who: e[0].title, text: `, ${formatJd(e[0].jd)}.`, about: aboutEvent(e) })),
    small: changes.length - big.length + (points.length - far.length),
    smallDepartures: changes.filter((c) => c.departs).length - gone.length,
    datesMoved: big.length > 0 || gone.length > 0 || far.some((c) => c.oldJd != null),
    any: changes.length + keptAll.filter((c) => !c.own).length + points.length + resized.length > 0,
  };
}

/** What stands above the list of departures. (A ship that passes through leaves when it arrives, earlier or later.) */
export function departuresIntro(report) {
  const gone = (report.changes ?? []).filter((c) => c.departs && moved(c.departs)), one = gone.length === 1;
  const late = gone.every((c) => c.stop.oldDays > 0);
  return `${one ? 'This departure was' : 'These departures were'} moved too${late ? ', because the ship now arrives after it was to leave' : ' with the arrival before'}. ${one ? 'The stop is' : 'Each stop is'} as long as it was:`;
}

/** The sentence about the departures that are not in the list, and about the stops: true for this scenario, whatever happened in it. */
export function departuresSentence(list) {
  const which = list.departures.length ? 'No other departure was moved' : 'No departure was moved';
  return `${which}${list.smallDepartures ? ' by as much as a minute' : ''}, so a stop that ends on a fixed date is now shorter or longer. ${list.stops.length ? 'Every stop that changed by more than a tenth of its length is listed.' : 'None changed by more than a tenth of its length.'}`;
}

/** The routes the user has changed since an earlier version's correction. Empty when there are none. */
export function ownSentence(list) {
  if (!list.own.length) return '';
  return `You have changed ${list.own.length === 1 ? 'this route' : 'these routes'} yourself since, so ${list.own.length === 1 ? 'it is' : 'they are'} listed only as far as ${list.own.length === 1 ? 'it is' : 'they are'} still the old one${list.own.length === 1 ? '' : 's'}: ${list.own.join(', ')}.`;
}

/** "3 other trips moved by less than a minute." Empty when there are none. */
export function smallSentence(list) {
  if (!list.small) return '';
  const others = list.arrivals.length || list.departures.length || list.moved.length ? ' other' : '';
  return `${list.small}${others} ${list.small === 1 ? 'trip' : 'trips'} moved by less than a minute.`;
}

const count = (n, one, many) => (n === 1 ? `1 ${one}` : `${n} ${many}`);
/**
 * The lists in the order they are shown, each with a heading that says how many: what needs a look first.
 * @returns {{id:string, title:string, intro:string, rows:Row[], check:boolean}[]} only those that hold something
 */
export function sections(list, report) {
  const s = (id, n, title, intro, check = false) => ({ id, title, intro, rows: list[id], check, n });
  return [
    s('broken', list.broken.length, count(list.broken.length, 'trip has an arrival date that no longer works', 'trips have arrival dates that no longer work'), 'The arrival has a fixed date, which is now earlier than the departure. Give it a later one (select the ship, Edit):', true),
    s('exists', list.exists.length, count(list.exists.length, '“Exists” date to check', '“Exists” dates to check'), 'An “Exists from” or “Exists until” date is never moved. These are within a day of a date that moved, or between its old and its new date:', true),
    s('events', list.events.length, count(list.events.length, 'story event to check', 'story events to check'), 'Story events are never moved. These are within a day of a date that moved, or between its old and its new date:', true),
    s('arrivals', list.arrivals.length, count(list.arrivals.length, 'trip arrives at another time', 'trips arrive at another time'), 'Worked out again, because a world on the way is now somewhere else:'),
    s('departures', list.departures.length, count(list.departures.length, 'departure moved', 'departures moved'), departuresIntro(report)),
    s('stops', list.stops.length, count(list.stops.length, 'stop is noticeably longer or shorter', 'stops are noticeably longer or shorter'), 'They end on a fixed date, and the ship now arrives at another time. Named here is every stop whose length changed by more than a tenth of what it was:'),
    s('moved', list.moved.length, count(list.moved.length, 'engine cut or course change now happens somewhere else', 'engine cuts or course changes now happen somewhere else'), 'They were on the way to one of these worlds, so the way itself has moved:'),
    s('kept', list.kept.length, count(list.kept.length, 'trip keeps its dates but takes another path', 'trips keep their dates but take another path'), 'Each starts or ends at a world that is in its corrected place, so the path, the speeds and the burns shown are different:'),
    s('resized', list.resized.length, count(list.resized.length, 'of your objects is at a world whose size was corrected', 'of your objects are at worlds whose size was corrected'), 'Seven dwarf planets also have their measured sizes now (Eris, Makemake, Haumea, Gonggong, Quaoar, Sedna, Orcus: all smaller than before). Nothing of yours was rewritten for that, but a station there keeps its orbit and is now higher above the smaller world, and a coasting trip there ends with a different burn:'),
  ].filter((x) => x.n > 0);
}

/**
 * The same lists as a plain text file: the user's record of the old dates beside the new ones. Here the trips that
 * moved by less than a minute are written out too.
 * @param {Object} report as above
 * @param {{name:string, writtenAt:string}} about the scenario's name; when the file was written, in words
 */
export function upgradeText(report, { name, writtenAt }) {
  const list = upgradeList(report), out = [];
  const small = (report.changes ?? []).filter((c) => !moved(c)).map((c) => ({ who: c.object, text: `, ${leg(c)}: arrives ${formatJd(c.newJd)}, ${shift(c.oldJd, c.newJd)} than before.` }));
  const section = (title, rows) => {
    if (!rows.length) return;
    out.push('', title);
    for (const r of rows) { out.push(`  - ${r.who}${r.text}`); for (const line of r.about ?? []) out.push(`      ${line}`); }
  };
  out.push(`Old and new dates of “${name}”`, `Written ${writtenAt}.`, '',
    `The ${report.from >= 2 ? 'asteroids, dwarf planets and comets' : 'moons, asteroids, dwarf planets and comets'} were moved to where NASA JPL has them, and the trips to and from them were worked out again.`,
    ...(report.from >= 3 ? ['An earlier version of the tool did this first. The old dates below are those from before it.'] : []),
    'All dates are UTC. The tool works with the new dates; this list is the record of the old ones.');
  section('Stops that an earlier version of the tool had shortened to nothing, and that have their length again', list.restored);
  section('Stops left as they are, because you have changed them since', list.left);
  if (list.own.length) out.push('', ownSentence(list));
  section('Trips that no longer work as typed: the ship now leaves after it is to arrive', list.broken);
  section('“Exists” dates within a day of a date that moved (they were not moved)', list.exists);
  section('Arrivals that moved', list.arrivals);
  section('Departures that moved with them', list.departures);
  section('Stops whose length changed by more than a tenth', list.stops);
  section('Engine cuts and course changes that now happen somewhere else', list.moved);
  section('Trips that keep their dates (their path, speeds and burns are different)', list.kept);
  section('Trips that moved by less than a minute', small);
  section('Story events within a day of a date that moved (the events themselves were not moved)', list.events);
  section('Objects at a dwarf planet whose size was corrected', list.resized);
  return out.join('\r\n') + '\r\n';
}
