// The words of the message after an upgrade to the corrected positions (src/ui/upgradeList.js), on two stories that older
// builds of this tool really saved (tests/fixtures/old-stories.json), and the figures that every text must share.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildCatalog } from '../../src/data/catalog.js';
import { initEphemeris, allBodies, getBody } from '../../src/sim/ephemeris.js';
import { validateScenario } from '../../src/sim/scenario.js';
import { migrateScenario } from '../../src/sim/migrate.js';
import { measuredWorst, positionAccuracy, doubtOf } from '../../src/sim/accuracy.js';
import { positionNote, orbitModelLine, orbitModelNote, roundUp } from '../../src/ui/orbitNote.js';
import { upgradeList, upgradeText, sections, departuresIntro, departuresSentence, ownSentence, smallSentence, shift, minutesText } from '../../src/ui/upgradeList.js';
import { civilToJd } from '../../src/astro/time.js';

initEphemeris(buildCatalog());
const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const stories = JSON.parse(read('tests/fixtures/old-stories.json')), upgraded = JSON.parse(read('tests/fixtures/upgraded-stories.json'));
const validated = (text) => validateScenario(JSON.parse(text)).scenario;
const upgrade = (key) => migrateScenario(validated(stories[key]), { evidence: [] });
/** The reviewer's awkward routes, upgraded by this version from the text before. */
const tangle = () => migrateScenario(validated(upgraded.tangle.first), { evidence: [] });
const text = (rows) => rows.map((r) => [`${r.who}${r.text}`, ...(r.about ?? [])].join('\n')).join('\n');

test('a departure that moved is listed with its old and its new date, and the sentence about departures is true', () => {
  const mig = upgrade('small'), list = upgradeList(mig);
  assert.equal(list.departures.length, 1);
  assert.equal(text(list.departures), 'Quickturn, leaving Ceres: now departs 2187-03-10 23:10 UTC (was 2187-03-10 17:15 UTC, 5 h 55 min later). It stops there for 29 min, as before.');
  assert.match(departuresIntro(mig), /This departure was moved too, because the ship now arrives after it was to leave/);
  assert.match(departuresSentence(list), /^No other departure was moved, so/);
  // without such a trip the plain sentence is true
  const without = { ...mig, changes: mig.changes.filter((c) => c.object !== 'Quickturn') };
  assert.match(departuresSentence(upgradeList(without)), /^No departure was moved, so/);
  // a ship that passes through leaves with its arrival, also an earlier one
  const flyby = { from: 2, changes: [{ object: 'Swift', leg: 0, from: 'Earth', to: 'Ceres', oldJd: 2519914, newJd: 2519913.5, stop: { oldDays: 0, newDays: 0, departJd: 2519913.5 }, departs: { oldJd: 2519914, newJd: 2519913.5 } }] };
  assert.match(departuresIntro(flyby), /moved too with the arrival before/);
  assert.match(text(upgradeList(flyby).departures), /12 h earlier\)\. It passes through without stopping, as before\./);
});

test('every stop that changed by more than a tenth of its length is named, longer as well as shorter, and the rule is stated', () => {
  const c = (oldDays, newDays) => ({ object: 'Mail', leg: 0, from: 'Earth', to: 'Titan', oldJd: 2519914, newJd: 2519914 + oldDays - newDays, stop: { oldDays, newDays, departJd: 2519914 + oldDays } });
  const stops = (...x) => text(upgradeList({ from: 2, changes: [c(...x)] }).stops);
  assert.equal(stops(11.5 / 1440, 278 / 1440), 'Mail at Titan: now stops for 4 h 38 min (was 12 min) and leaves on 2187-03-10 12:11 UTC, as before.');
  assert.match(stops(14 / 1440, 33 / 1440), /now stops for 33 min \(was 14 min\)/);
  assert.match(stops(2, 1.22), /now stops for 1 day 5 h 17 min \(was 2 days\)/);
  assert.equal(stops(9.3, 9.05), '', 'less than a tenth');
  assert.equal(stops(30 / 86400, 40 / 86400), '', 'seconds are not worth a line');
  const list = upgradeList({ from: 2, changes: [c(2, 1.22)] });
  assert.match(sections(list, { from: 2, changes: [] }).find((s) => s.id === 'stops').intro, /more than a tenth of what it was/);
  assert.match(departuresSentence(list), /Every stop that changed by more than a tenth of its length is listed/);
});

test('trips that moved by less than a minute are counted in one line, not listed', () => {
  const list = upgradeList(upgrade('small'));
  assert.ok(!text(list.arrivals).includes('Near Now'));
  assert.equal(smallSentence(list), '1 other trip moved by less than a minute.');
  assert.equal(smallSentence({ ...list, small: 3 }), '3 other trips moved by less than a minute.');
  assert.equal(smallSentence({ ...list, small: 0 }), '');
  assert.equal(shift(2519914, 2519914 - 2 / 86400), '2 s earlier');
});

test('one way of saying how far a date moved: what a reader finds by subtracting the two dates', () => {
  assert.deepEqual([0, 35, 60, 355, 1440, 1505, 25800].map(minutesText), ['0 min', '35 min', '1 h', '5 h 55 min', '1 day', '1 day 1 h 5 min', '17 days 22 h']);
  const list = upgradeList(upgrade('small'));
  // the arrival, the departure and the events all say the same of the same shift
  const lands = list.events.find((e) => e.who === 'Ilya reaches Ceres').about[0];
  assert.match(text(list.arrivals), /Ceres Runner, Earth → Ceres: now arrives 2187-03-10 22:41 UTC \(was 2187-03-10 16:46 UTC, 5 h 55 min later\)/);
  assert.equal(lands, 'Ceres Runner now arrives at Ceres on 2187-03-10 22:41 UTC, 5 h 55 min later. The event was at the same time and is now 5 h 55 min before it.');
});

test('an event names the ship it is about first: by its name, or by a person in its notes', () => {
  const events = upgradeList(upgrade('small')).events, first = (title) => events.find((e) => e.who.startsWith(title)).about[0];
  // (Ilya is in the notes of the Ceres Runner: "Carries Ilya; must reach Ceres before the strike.")
  assert.equal(first('Strike begins'), 'Ceres Runner now arrives at Ceres on 2187-03-10 22:41 UTC, 5 h 55 min later. The event was 6 h after it and is now 5 min after it.');
  const away = upgradeList(migrateScenario(validated(upgraded.straight.first), { evidence: [] })).events.find((e) => e.who === 'Quickturn is away');
  assert.match(away.about[0], /^Quickturn now leaves Ceres/);
  assert.match(away.about[1], /^Quickturn now arrives at Ceres/);
});

test('an "Exists until" that a moved arrival has passed is named, with what is wrong; so is a date within a day of one', () => {
  const list = upgradeList(tangle());
  assert.equal(list.exists.length, 1);
  assert.equal(text(list.exists), 'Short Lived, “Exists until” 2187-03-10 17:30 UTC.\nIt now arrives at Ceres on 2187-03-10 22:41 UTC, 5 h 55 min later. The date was 44 min after it and is now 5 h 11 min before it. So it disappears before it arrives: give it a later date (select it, Edit).');
  // the date itself is not moved
  const was = validated(upgraded.tangle.first), now = tangle().scenario;
  assert.deepEqual(now.objects.map((o) => [o.existsFromJd, o.existsUntilJd]), was.objects.map((o) => [o.existsFromJd, o.existsUntilJd]));
  // a station that is gone when the ship now comes; an "Exists from" that is still in time; one that is far from any moved date
  const doc = JSON.parse(upgraded.straight.first), at = (n) => doc.objects.find((o) => o.name === n), boat = at('Dock Boat').motion.stops;
  at('Ceres Ring').existsUntilJd = boat[1].arriveJd + 0.1;
  at('Quickturn').existsFromJd = at('Quickturn').motion.stops[1].arriveJd - 0.5;
  at('Mars Shuttle').existsUntilJd = boat[1].arriveJd;
  const more = upgradeList(migrateScenario(validated(JSON.stringify(doc)), { evidence: [] })).exists;
  assert.deepEqual(more.map((r) => r.who).sort(), ['Ceres Ring', 'Quickturn']);
  assert.match(text(more.filter((r) => r.who === 'Ceres Ring')), /Dock Boat now arrives there on .* Ceres Ring no longer exists by then\./);
  assert.ok(!text(more.filter((r) => r.who === 'Quickturn')).includes('before it exists'));
});

test('engines cut are called that, and a course change a course change', () => {
  const moved = text(upgradeList(tangle()).moved);
  assert.match(moved, /^Redirected changed course on 2187-03-05 00:00 UTC, on the way to Ceres\. The place where it happened is now about 27\.3 million km away/);
  assert.match(moved, /\nHalted cut its engines on 2187-03-10 20:00 UTC, on the way to Vesta\. That is now on 2187-03-11 01:54 UTC/);
  assert.match(text(upgradeList(upgrade('small')).moved), /^Turncoat cut its engines on/);
});

test('the headings say how many, and what needs a look comes first', () => {
  const mig = migrateScenario(validated(upgraded.straight.first), { evidence: [] }), parts = sections(upgradeList(mig), mig);
  assert.deepEqual(parts.map((p) => p.title), ['5 story events to check', '17 trips arrive at another time', '3 departures moved', '4 stops are noticeably longer or shorter', '1 engine cut or course change now happens somewhere else', '3 trips keep their dates but take another path']);
  assert.deepEqual(parts.filter((p) => p.check).map((p) => p.id), ['events']);
  const t2 = tangle();
  assert.deepEqual(sections(upgradeList(t2), t2).filter((p) => p.check).map((p) => p.title), ['1 trip has an arrival date that no longer works', '1 “Exists” date to check']);
});

test('stops put right after an earlier version, and those left because the user has changed them', () => {
  const doc = JSON.parse(upgraded.straight.now), s = doc.objects.find((o) => o.name === 'Quickturn').motion.stops[1];
  s.departJd = s.arriveJd + 2 / 24;
  const keptText = JSON.parse(upgraded.straight.first), evidence = [{ from: 2, objects: new Map(keptText.objects.map((o) => [o.id, o])) }];
  const mig = migrateScenario(validated(JSON.stringify(doc)), { evidence }), list = upgradeList(mig);
  assert.equal(text(list.restored), 'Shuttle Twice stops at Ceres for 14 min again: from 2187-03-18 02:34 UTC to 2187-03-18 02:49 UTC.\nDock Boat stops at Ceres Ring for 43 min again: from 2187-03-10 22:42 UTC to 2187-03-10 23:25 UTC.');
  assert.equal(text(list.left), 'Quickturn at Ceres: it stops for 2 h now, and stopped for 29 min at first.');
  const file = upgradeText(mig, { name: 'x', writtenAt: 'y' });
  assert.match(file, /An earlier version of the tool did this first\. The old dates below are those from before it\./);
  assert.match(file, /shortened to nothing, and that have their length again\r\n  - Shuttle Twice stops at Ceres for 14 min again/);
  assert.match(file, /because you have changed them since\r\n  - Quickturn at Ceres/);
  assert.equal(ownSentence({ own: [] }), '');
  assert.match(ownSentence({ own: ['A', 'B'] }), /^You have changed these routes yourself since, .*: A, B\.$/);
});

test('after a second upgrade the ship with its engines cut and the coasting trips are named, and the trips that stayed are not', () => {
  const list = upgradeList(upgrade('later'));
  assert.equal(list.any, true);
  assert.equal(list.datesMoved, false);
  assert.match(text(list.moved), /^Second Thoughts cut its engines on 2187-06-04 00:00 UTC, on the way to Ceres Runner\. The place where it happened is now about 2\.8\d million km away from the old one\.$/);
  assert.deepEqual(list.kept.map((r) => r.who).sort(), ['Encke Freighter', 'Pallas Fixed', 'Slow Ceres']);
  assert.deepEqual(list.arrivals, []);
});

test('the saved list holds every old and new date', () => {
  for (const key of ['small', 'oldest']) {
    const mig = upgrade(key), file = upgradeText(mig, { name: 'The Long Fall', writtenAt: '22 December 2026 at 23:00' });
    assert.match(file, /^Old and new dates of “The Long Fall”\r\nWritten 22 December 2026 at 23:00\.\r\n/);
    const was = [...file.matchAll(/\(was (\S+ \S+ UTC), [^)]*(earlier|later)\)/g)];
    const dated = mig.changes.filter((c) => Math.abs(c.newJd - c.oldJd) >= 1 / 1440);
    assert.equal(was.length, dated.length + dated.filter((c) => c.departs).length, 'one “was” for each date that moved');
    assert.match(file, /Quickturn, leaving Ceres: now departs .* \(was 2187-03-10 17:15 UTC/);
    assert.match(file, /Near Now, Earth → Vesta: arrives 2027-02-09 14:07 UTC, 2 s earlier than before\./);
    assert.match(file, /Strike begins six hours after Ilya lands/);
    assert.ok(!/undefined|NaN|null/.test(file) && !/[^\r]\n/.test(file));
  }
  assert.match(upgradeText(upgrade('oldest'), { name: 'x', writtenAt: 'y' }), /The moons, asteroids, dwarf planets and comets were moved/);
});

test('one set of figures: the message, Help, README, the report and the inspector', () => {
  const notice = read('src/ui/modals/moonNotice.js').replace(/\\'/g, "'"), help = read('src/ui/modals/help.js'), readme = read('README.md'), report = read('docs/SCENIC-REPORT.md');
  const moons = allBodies().filter((b) => b.type === 'moon' && b.id !== 'moon'), worst = (id) => roundUp(measuredWorst(id).worstDeg);
  const loose = moons.filter((b) => worst(b.id) > 0.65);
  assert.deepEqual(loose.map((b) => b.id).sort(), ['ariel', 'himalia', 'hyperion', 'nereid']);
  assert.equal(moons.length, 28);
  assert.match(notice, new RegExp(`Ariel up to ${worst('ariel')}°, Himalia ${worst('himalia')}°, Hyperion ${worst('hyperion')}° and Nereid, briefly, ${worst('nereid')}°`));
  assert.match(report, new RegExp(`Ariel ${worst('ariel')}°, Himalia ${worst('himalia')}°, Hyperion ${worst('hyperion')}°, Nereid briefly up to ${worst('nereid')}°`));
  for (const t of [help, readme]) assert.match(t, new RegExp(`${worst('ariel')}° for Ariel; Himalia up to ${worst('himalia')}°, Hyperion up to ${worst('hyperion')}°.*briefly up to ${worst('nereid')}°`));
  // the years checked, as the inspector gives them
  const end = (id) => measuredWorst(id).years[1];
  for (const b of moons) assert.equal(end(b.id), { mars: 2300, jupiter: b.id === 'himalia' ? 2198 : 2300, saturn: 2249, uranus: 2300, neptune: 2199, pluto: 2199 }[b.parent], b.id);
  assert.match(notice, /1900 to 2300, but for Saturn's moons only to 2249, for Neptune's and Pluto's to 2199 and for Himalia to 2198/);
  assert.match(report, /1900 to 2300 \(Saturn's checked only to 2249, Neptune's and Pluto's to 2199, Himalia to 2198\)/);
  for (const t of [help, readme]) assert.match(t, /1900–2300, or as far as Horizons goes \(Saturn's moons to 2249, Neptune's and Pluto's to 2199, Himalia to 2198\)/);
});

test('the inspector never says two opposite things: the orbit lines of every small body agree with its Position line at every date', () => {
  const figure = (t) => { const m = /(?:at most|never more than) ([\d.]+)°/.exec(t); return m ? Number(m[1]) : null; };
  let promised = 0;
  for (const b of allBodies().filter((x) => x.ephem.kind === 'small')) {
    const row = orbitModelLine(b), says = `${row.text} (${row.extra})`, para = orbitModelNote(b), most = figure(says);
    assert.equal(most, figure(para), b.id);
    if (most != null) promised++;
    const years = /(\d{4})–(\d{4})/.exec(row.text).slice(1).map(Number), checked = positionAccuracy(b.id, civilToJd(2026, 1, 1)).years;
    assert.deepEqual(years, checked, `${b.id}: the body's own checked years`);
    for (let y = 1900; y < 2300; y += 3) {
      const a = positionAccuracy(b.id, civilToJd(y, 5, 5));
      if (most != null) assert.ok(a.checked && !a.lost && !a.jets && !a.unstated && roundUp(a.deg) <= most, `${b.id} ${y}: “${says}” beside “${positionNote(b.id, civilToJd(y, 5, 5)).text}”`);
    }
    if (doubtOf(b.id) || b.id === 'bennu') assert.equal(most, null, `${b.id}: no “at most” where JPL itself is unsure`);
  }
  assert.ok(promised > 45, `${promised} bodies are followed without a doubt`);
  assert.match(orbitModelLine(getBody('bennu')).text, /1900–2135/);
  assert.match(orbitModelLine(getBody('apophis')).extra, /sure of it only until about 2106/);
});

test('Encke far ahead, in words a novelist can follow', () => {
  const t = positionNote('encke', civilToJd(2187, 3, 14)).text;
  assert.match(t, /^Position: this comet could be days early or late on this date\. .*jets of gas.*misses the comet's real return in 1901 by 5 days\.$/);
  assert.ok(!/fitted|run back|°/.test(t));
});

test('Halley: where JPL gives no certainty, the Position line says so itself; it warns once the comet has come round again', () => {
  const at = (y) => positionNote('halley', civilToJd(y, 3, 14));
  assert.equal(at(1986).warn, false);
  assert.equal(at(2026).warn, false);
  assert.match(at(2026).text, /JPL gives no figure for how certain that orbit is\.$/);
  assert.equal(at(2187).warn, true);
  assert.match(at(2187).text, /but JPL gives no figure for how certain that orbit is, and the observations behind it end in 1994\. By this date the comet's own jets of gas can have made it early or late\.$/);
  // the Orbit tab says of each comet what was measured of that comet, not what comets do in general
  assert.match(orbitModelNote(getBody('halley')), /this orbit meets the real returns from 1910 on\./);
  assert.match(orbitModelNote(getBody('encke')), /misses the real return of 1901 by 5 days, so a return as far ahead can fall days away/);
  for (const id of ['halley', 'tempel-1', 'swift-tuttle']) assert.ok(!/days away/.test(orbitModelNote(getBody(id))), id);
});

test('outside the checked years the Orbit tab does not promise what the Position line does not', () => {
  for (const id of ['vesta', 'ceres']) {
    assert.match(positionNote(id, civilToJd(2350, 1, 1)).text, /not checked .* usually a degree or two off/);
    assert.match(orbitModelNote(getBody(id)), /from 1900 to 2300 .* In those years it is never more than 0\.01° from JPL.* Before and after them the app keeps it on its last known orbit, which nothing checks\.$/);
    assert.match(orbitModelLine(getBody(id)).extra, /in those years/);
  }
});
