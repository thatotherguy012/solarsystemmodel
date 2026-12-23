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
import { upgradeList, upgradeText, departuresIntro, departuresSentence, smallSentence, shift } from '../../src/ui/upgradeList.js';
import { civilToJd } from '../../src/astro/time.js';

initEphemeris(buildCatalog());
const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const stories = JSON.parse(read('tests/fixtures/old-stories.json'));
const upgrade = (key) => migrateScenario(validateScenario(JSON.parse(stories[key])).scenario);
const text = (rows) => rows.map((r) => [`${r.who}${r.text}`, ...(r.about ?? [])].join('\n')).join('\n');

test('a departure that moved is listed with its old and its new date, and the sentence about departures is true', () => {
  const mig = upgrade('small'), list = upgradeList(mig);
  assert.equal(list.departures.length, 1);
  assert.equal(text(list.departures), 'Quickturn, leaving Ceres: now departs 2187-03-10 23:10 UTC (was 2187-03-10 17:15 UTC, 5.91 h later). It stops there for 29 min, as before.');
  assert.match(departuresIntro(mig), /This departure was moved too, because the ship now arrives after it was to leave/);
  assert.match(departuresSentence(list), /^No other departure was moved, so/);
  // without such a trip the plain sentence is true
  const without = { ...mig, changes: mig.changes.filter((c) => c.object !== 'Quickturn') };
  assert.match(departuresSentence(upgradeList(without)), /^No departure was moved, so/);
  // a ship that passes through leaves with its arrival, also an earlier one
  const flyby = { from: 2, changes: [{ object: 'Swift', leg: 0, from: 'Earth', to: 'Ceres', oldJd: 2519914, newJd: 2519913.5, stop: { oldDays: 0, newDays: 0, departJd: 2519913.5 }, departs: { oldJd: 2519914, newJd: 2519913.5 } }] };
  assert.match(departuresIntro(flyby), /moved too with the arrival before/);
  assert.match(text(upgradeList(flyby).departures), /12\.00 h earlier\)\. It passes through without stopping, as before\./);
});

test('a stop that loses more than half its length without its departure moving says so', () => {
  const c = { object: 'Quickturn', leg: 0, from: 'Earth', to: 'Ceres', oldJd: 2519914, newJd: 2519914.25, stop: { oldDays: 0.26, newDays: 0.01, departJd: 2519914.26 } };
  assert.match(text(upgradeList({ from: 2, changes: [c] }).arrivals), /It still leaves on 2187-03-10 18:14 UTC, so its stop there is now 14 min instead of 6\.24 h\./);
  assert.ok(!text(upgradeList({ from: 2, changes: [{ ...c, stop: { oldDays: 3, newDays: 2.75, departJd: 2519917 } }] }).arrivals).includes('still leaves'));
});

test('trips that moved by less than a minute are counted in one line, not listed', () => {
  const list = upgradeList(upgrade('small'));
  assert.ok(!text(list.arrivals).includes('Near Now'));
  assert.equal(smallSentence(list), '1 other trip moved by less than a minute.');
  assert.equal(smallSentence({ ...list, small: 3 }), '3 other trips moved by less than a minute.');
  assert.equal(smallSentence({ ...list, small: 0 }), '');
  assert.equal(shift(-2 / 86400), '2 s earlier');
});

test('events near a date that moved: how far it moved, and on which side of it the event was and is', () => {
  const strike = upgradeList(upgrade('small')).events.find((e) => e.who.startsWith('Strike begins'));
  const line = strike.about.find((x) => x.startsWith('Ceres Runner'));
  assert.equal(line, 'Ceres Runner now arrives at Ceres on 2187-03-10 22:41 UTC, 5.91 h later. The event was 5.98 h after it and is now 4 min after it.');
  assert.ok(strike.about.some((x) => x.startsWith('Quickturn now leaves Ceres')));
});

test('after a second upgrade the ship with its engines cut and the coasting trips are named, and the trips that stayed are not', () => {
  const list = upgradeList(upgrade('later'));
  assert.equal(list.any, true);
  assert.equal(list.datesMoved, false);
  assert.match(text(list.moved), /^Second Thoughts: its course change of 2187-06-04 00:00 UTC, on the way to Ceres Runner, now happens about 2\.8\d million km from where it was recorded\.$/);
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
  const figure = (t) => { const m = /(?:at most|Never more than) ([\d.]+)°/.exec(t); return m ? Number(m[1]) : null; };
  let promised = 0;
  for (const b of allBodies().filter((x) => x.ephem.kind === 'small')) {
    const row = orbitModelLine(b), says = `${row.text} (${row.extra})`, para = orbitModelNote(b), most = figure(says);
    assert.equal(most, figure(para), b.id);
    if (most != null) promised++;
    const years = /(\d{4})–(\d{4})/.exec(row.text).slice(1).map(Number), checked = positionAccuracy(b.id, civilToJd(2026, 1, 1)).years;
    assert.deepEqual(years, checked, `${b.id}: the body's own checked years`);
    for (let y = 1900; y < 2300; y += 3) {
      const a = positionAccuracy(b.id, civilToJd(y, 5, 5));
      if (most != null) assert.ok(a.checked && !a.lost && !a.jets && roundUp(a.deg) <= most, `${b.id} ${y}: “${says}” beside “${positionNote(b.id, civilToJd(y, 5, 5)).text}”`);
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
