// The rules of the story file and its copies (src/sim/storyRules.js): what counts as the story, how the order of
// versions is told, what is done when the file and the story on screen differ, which copies are kept, and when a day
// gets one. (The first version judged by "has the file changed since this browser wrote it?"; the two hostile reviews
// showed three ways in which that overwrites a newer story. The table below is the rule that replaced it.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  contentKey, fingerprint, newStoryId, storyOf, sameStamp, judgeVersions, dayOf, dayCopyVerdict, planCopies, baseName, shortName, copiesFolderName,
  copyFileName, parseCopyFileName, failureKind, KEEP_DAYS, KEEP_BEFORE,
} from '../../src/sim/storyRules.js';

const doc = (over = {}) => ({
  version: 1, name: 'My Story', savedAt: '2026-12-22T10:00:00.000Z',
  objects: [{ id: 'a', name: 'Kestrel', type: 'ship', motion: { kind: 'orbit', parent: 'earth', aKm: 7000 } }],
  events: [{ id: 'e', jd: 2520000.5, title: 'Launch' }],
  view: { jd: 2520000.5, focus: 'sun' },
  ...over,
});

// ------------------------------------------------------------------ what counts as the story

test('the story is its name, objects and events: the save time, the view, the tag and the counter do not count', () => {
  const k = contentKey(doc());
  assert.equal(contentKey(doc({ savedAt: '2027-01-01T00:00:00.000Z' })), k, 'a later save time is the same story');
  assert.equal(contentKey(doc({ view: { jd: 2520100.5, focus: 'mars', selection: 'a' } })), k, 'the clock and the camera are not the story');
  assert.equal(contentKey(doc({ ephemeris: 3, story: { id: 'x', rev: 9 }, fileBase: { id: 'x', rev: 8, d: 'z' } })), k);
  assert.notEqual(contentKey(doc({ name: 'Another Story' })), k);
  assert.notEqual(contentKey(doc({ events: [] })), k);
  const moved = doc(); moved.objects[0].motion.aKm = 7001;
  assert.notEqual(contentKey(moved), k, 'one number in one orbit is a change');
});

test('the same story written with its fields in another order compares equal', () => {
  const a = doc();
  const b = doc({ objects: [{ motion: { aKm: 7000, parent: 'earth', kind: 'orbit' }, type: 'ship', name: 'Kestrel', id: 'a' }] });
  assert.equal(contentKey(a), contentKey(b));
  assert.equal(contentKey(null), '');
});

test('the fingerprint is short, the same for the same story, and different for a different one', () => {
  const f = fingerprint(contentKey(doc()));
  assert.match(f, /^2\.[0-9a-f]{28}-[0-9a-z]+$/);
  assert.equal(fingerprint(contentKey(doc({ savedAt: 'later' }))), f);
  const moved = doc(); moved.objects[0].motion.aKm = 7001;
  assert.notEqual(fingerprint(contentKey(moved)), f);
  // a thousand stories that differ in one number: no two alike
  const seen = new Set();
  for (let i = 0; i < 1000; i++) { const d = doc(); d.objects[0].motion.aKm = 7000 + i; seen.add(fingerprint(contentKey(d))); }
  assert.equal(seen.size, 1000);
});

test('the tag and counter a document carries are read carefully; a document without them has none', () => {
  assert.deepEqual(storyOf({ story: { id: 'abc', rev: 7 } }), { id: 'abc', rev: 7 });
  assert.deepEqual(storyOf({ story: { rev: 3 } }), { id: null, rev: 3 }, 'a story without a tag keeps its counter');
  assert.deepEqual(storyOf({}), { id: null, rev: 0 }, 'as an older build saves it');
  assert.deepEqual(storyOf({ story: { id: 5, rev: -2 } }), { id: null, rev: 0 });
  assert.notEqual(newStoryId(), newStoryId());
  assert.equal(newStoryId().length, 14);
});

// ------------------------------------------------------------------ guarantee 1: the order of versions is recorded, not guessed

const S = (id, rev, d) => ({ id, rev, d });

test('the file is written without a question only when it holds exactly a version the story on screen grew out of', () => {
  const mine = S('x', 12, 'D12');
  // the recorded base: write
  assert.equal(judgeVersions({ file: S('x', 11, 'D11'), mine, bases: [S('x', 11, 'D11')] }).action, 'write');
  // one of the versions this page loaded or saved since: write
  assert.equal(judgeVersions({ file: S('x', 10, 'D10'), mine, bases: [S('x', 9, 'D9'), S('x', 10, 'D10')] }).action, 'write');
  // the same story on both sides: nothing to do
  assert.equal(judgeVersions({ file: S('x', 12, 'D12'), mine, bases: [] }).action, 'same');
  // the same counter and tag as the base but another story (the file was changed by hand): not the base
  assert.equal(judgeVersions({ file: S('x', 11, 'OTHER'), mine, bases: [S('x', 11, 'D11')] }).action, 'ask');
  // the same story content as the base but a counter past the story's own (the file went on and came back): not the base
  assert.equal(judgeVersions({ file: S('x', 30, 'D11'), mine, bases: [S('x', 11, 'D11')] }).action, 'ask');
  // the same words as a known base, noted under an earlier count or without a tag (the browser's copy is the same
  // story, a moment old, or from before the story got its tag): still the story this one grew out of
  assert.equal(judgeVersions({ file: S('x', 11, 'D11'), mine, bases: [S('x', 10, 'D11')] }).action, 'write');
  assert.equal(judgeVersions({ file: S('x', 0, 'D0'), mine: S(null, 1, 'D1'), bases: [S(null, 0, 'D0')] }).action, 'write');
  // but never across two different tags
  assert.equal(judgeVersions({ file: S('x', 0, 'D0'), mine: S('y', 1, 'D1'), bases: [S(null, 0, 'D0')] }).action, 'ask');
  assert.equal(judgeVersions({ file: S('x', 0, 'D0'), mine: S(null, 1, 'D1'), bases: [S('y', 0, 'D0')] }).action, 'ask');
  // nothing known: never a write
  assert.equal(judgeVersions({ file: S('x', 11, 'D11'), mine, bases: [] }).action, 'ask');
  assert.equal(judgeVersions({ file: S('x', 11, 'D11'), mine, bases: [null] }).action, 'ask');
});

test('"the file has not changed since this browser wrote it" is NOT enough: an older browser copy asks (the first version\'s mistake)', () => {
  // The browser's storage was full: its copy stayed at 20 while the file went on to 29. The file is what "this browser
  // last wrote", yet the story in the browser did not grow out of it.
  // (the browser's copy has not changed since it last saw the file, at 20: so the file is the default)
  // (the file's version names the browser's among those it grew out of: only that makes the file the default)
  const judged = judgeVersions({ file: { ...S('x', 29, 'D29'), past: ['19:D19', '20:D20', '28:D28'] }, mine: S('x', 20, 'D20'), bases: [S('x', 19, 'D19'), S('x', 20, 'D20')], base: S('x', 20, 'D20') });
  assert.deepEqual([judged.action, judged.relation, judged.preferred], ['ask', 'file-later', 'file']);
  // without that, a higher counter proves nothing: another computer may have counted up from an earlier point
  const blind = judgeVersions({ file: S('x', 29, 'D29'), mine: S('x', 20, 'D20'), bases: [S('x', 20, 'D20')], base: S('x', 20, 'D20') });
  assert.deepEqual([blind.action, blind.relation, blind.preferred], ['ask', 'file-differs', null]);
});

test('a question never offers the older one as the default; where the order cannot be told there is no default', () => {
  const ask = (file, mine, o = {}) => { const j = judgeVersions({ file, mine, bases: [], ...o }); return [j.action, j.relation, j.preferred, j.browserMayReplace]; };
  // R3-8: A DEFAULT EXISTS ONLY WHEN ONE SIDE IS EXACTLY THE COMMON BASE. Counters decide nothing after a split.
  // the file's version names the story on screen in its own past: it contains it, and the file is the default
  assert.deepEqual(ask({ ...S('x', 15, 'F'), past: ['9:B', '10:M'] }, S('x', 10, 'M'), { base: S('x', 10, 'M') }), ['ask', 'file-later', 'file', true]);
  // the same counter and text in the past under another counter is another version (added, and taken out again)
  assert.deepEqual(ask({ ...S('x', 15, 'F'), past: ['8:M'] }, S('x', 10, 'M'), { base: S('x', 10, 'M') }), ['ask', 'file-differs', null, true]);
  // a file that is further on by its counter alone: no default
  assert.deepEqual(ask(S('x', 15, 'F'), S('x', 10, 'M'), { base: S('x', 10, 'M') }), ['ask', 'file-differs', null, true]);
  // the file is further on, but this browser has changed too: no default (three saves on the laptop, five small ones here)
  assert.deepEqual(ask(S('x', 13, 'F'), S('x', 15, 'M'), { base: S('x', 10, 'B') }), ['ask', 'both-changed', null, true]);
  assert.deepEqual(ask(S('x', 20, 'F'), S('x', 15, 'M'), { base: S('x', 10, 'B') }), ['ask', 'both-changed', null, true]);
  // same counter, different content: both changed from one point
  assert.deepEqual(ask(S('x', 10, 'F'), S('x', 10, 'M'), { base: S('x', 9, 'B') }), ['ask', 'both-changed', null, true]);
  // this browser has not changed, and the file is NOT further on (an older version was put back): no default
  assert.deepEqual(ask(S('x', 7, 'F'), S('x', 10, 'M'), { base: S('x', 10, 'M') }), ['ask', 'file-differs', null, true]);
  // nothing on record about the file: no default, whatever the counters say
  assert.deepEqual(ask(S('x', 15, 'F'), S('x', 10, 'M')), ['ask', 'unknown-order', null, true]);
  assert.deepEqual(ask(S('x', 10, 'F'), S('x', 15, 'M')), ['ask', 'unknown-order', null, true]);
  // the browser's version is never the default: where it simply continues the file there is no question at all
  for (const o of [{}, { base: S('x', 10, 'M') }, { base: S('x', 3, 'B') }]) for (const [f, m] of [[15, 10], [10, 15], [10, 10]]) assert.notEqual(ask(S('x', f, 'F'), S('x', m, 'M'), o)[2], 'browser');
  // another story: no default, and the one on screen is not offered for writing into this file
  assert.deepEqual(ask(S('x', 10, 'F'), S('y', 99, 'M')), ['ask', 'other-story', null, false]);
  // the browser's copy has no tag (an older build saved it), the file has one: both offered, no default
  assert.deepEqual(ask(S('x', 10, 'F'), S(null, 0, 'M')), ['ask', 'no-tag', null, true]);
  assert.deepEqual(ask(S(null, 0, 'F'), S(null, 3, 'M')), ['ask', 'no-tag', null, true]);
  // a story that merely has the example's objects is not offered for the file, but nothing is highlighted: it may hold something of his
  assert.deepEqual(ask(S('x', 10, 'F'), S('e', 1, 'M'), { standIn: true, standInSure: false }), ['ask', 'stand-in', null, false]);
  // the tool's own stand-in example: the file is the default, and the example can never go into the file
  assert.deepEqual(ask(S('x', 10, 'F'), S('e', 1, 'M'), { standIn: true }), ['ask', 'stand-in', 'file', false]);
  assert.deepEqual(ask(S('x', 10, 'F'), S('e', 1, 'M'), { standIn: true, bases: [S('x', 10, 'F')] }), ['ask', 'stand-in', 'file', false], 'not even if a base seems to match');
  // the file cannot be read as a story
  assert.deepEqual(ask(null, S('x', 10, 'M')), ['ask', 'unreadable', null, true]);
  assert.deepEqual(ask(null, S('e', 1, 'M'), { standIn: true }), ['ask', 'unreadable', null, false]);
});

test('two stamps are the same version only if tag, counter and fingerprint all agree', () => {
  assert.equal(sameStamp(S('x', 1, 'A'), S('x', 1, 'A')), true);
  assert.equal(sameStamp(S(null, 0, 'A'), S(null, 0, 'A')), true, 'a file without a tag is still a version');
  assert.equal(sameStamp(S('x', 1, 'A'), S('x', 2, 'A')), false);
  assert.equal(sameStamp(S('x', 1, 'A'), S('y', 1, 'A')), false);
  assert.equal(sameStamp(S('x', 1, 'A'), S('x', 1, 'B')), false);
  assert.equal(sameStamp(S('x', 1, 'A'), null), false);
  assert.equal(sameStamp(null, null), false);
});

// ------------------------------------------------------------------ dated copies

const day = (d, stamp, extra = {}) => ({ id: `day:${d}`, kind: 'day', day: d, at: `${d}T18:00:00.000Z`, keptAt: `${d}T18:00:00.000Z`, stamp, ...extra });

test('a day gets a copy only if the story changed, and a dated copy is replaced only by a version KNOWN to contain it', () => {
  const been = (...keys) => (s) => keys.includes(`${s.rev}:${s.d}`);
  const v = (stamp, d, copies, hasBeen) => dayCopyVerdict({ stamp, day: d, copies, hasBeen }).action;
  // no copies yet: the first one is made
  assert.deepEqual(dayCopyVerdict({ stamp: S('x', 1, 'A'), day: '2026-12-22', copies: [] }), { action: 'write', id: 'day:2026-12-22' });
  // a new day, the same story: no copy (a day without changes is not a day "that had changes")
  assert.equal(v(S('x', 1, 'A'), '2026-12-23', [day('2026-12-22', S('x', 1, 'A'))]), 'nothing');
  // a new day, a changed story: a copy for the new day; the earlier day's copy is not touched
  assert.equal(v(S('x', 2, 'B'), '2026-12-23', [day('2026-12-22', S('x', 1, 'A'))]), 'write');
  // the same day, changed again ON THIS PAGE: the day's own copy is replaced by the later version
  assert.equal(v(S('x', 3, 'C'), '2026-12-23', [day('2026-12-23', S('x', 2, 'B'))], been('1:A', '2:B')), 'write');
  // the same tag and a higher counter, but this page never saw the story be that version: it is set aside first
  // (an older copy of the tool, a full storage or another tab can each leave such a pair)
  assert.equal(v(S('x', 3, 'C'), '2026-12-23', [day('2026-12-23', S('x', 2, 'B'))], been('1:A')), 'other');
  // the same text under an earlier counter is not that version (an event added and taken out again)
  assert.equal(v(S('x', 5, 'C'), '2026-12-23', [day('2026-12-23', S('x', 4, 'A'))], been('1:A', '2:B')), 'other');
  // the day's copy names this very version in its own past: it is the later one, and stays
  assert.equal(v(S('x', 2, 'B'), '2026-12-23', [day('2026-12-23', { ...S('x', 9, 'I'), past: ['1:A', '2:B', '8:H'] })]), 'older');
  // the day's copy holds another story: it must be set aside first, not overwritten
  assert.equal(v(S('y', 1, 'Y'), '2026-12-23', [day('2026-12-23', S('x', 9, 'I'))]), 'other');
  assert.equal(v(S('x', 2, 'B'), '2026-12-23', [day('2026-12-23', S(null, 0, 'A'))]), 'other', 'a copy without a tag is not known to be this story');
});

test('M4 a copy dated in the future does not stop today\'s copy', () => {
  assert.equal(dayCopyVerdict({ stamp: S('x', 5, 'E'), day: '2026-12-23', copies: [day('2028-01-27', S('x', 3, 'C'))] }).action, 'write');
});

test('copies kept: the 14 most recent days that had changes, however far apart', () => {
  const copies = [];
  for (let i = 0; i < 20; i++) copies.push({ ...day(dayOf(new Date(2026, 0, 5 + 7 * i, 12)), S('x', i, `k${i}`)), seq: i + 1 });
  const plan = planCopies(copies);
  assert.equal(KEEP_DAYS, 14);
  assert.equal(plan.keep.length, 14);
  assert.deepEqual(plan.drop, copies.slice(0, 6).map((c) => c.id));
  assert.deepEqual(planCopies(copies.slice(6)).drop, []);
});

test('B4/M5/R3-12 the copies made before a story was replaced go by the ORDER THEY WERE KEPT IN (a running number), never by a date', () => {
  const copies = [];
  // twenty kept over the last weeks, each of a story saved recently
  for (let i = 0; i < KEEP_BEFORE; i++) copies.push({ id: `before:${i}`, kind: 'before', seq: i + 1, day: '2026-12-10', at: '2026-12-10T10:00:00.000Z', keptAt: `2026-12-${String(1 + i).padStart(2, '0')}T10:00:00.000Z` });
  // one more, kept just now, of a file last saved years ago, on a computer whose clock says 2019
  copies.push({ id: 'before:just-now', kind: 'before', seq: KEEP_BEFORE + 1, day: '2020-01-01', at: '2020-01-01T00:00:00.000Z', keptAt: '2019-02-03T09:00:00.000Z' });
  const plan = planCopies(copies);
  assert.equal(KEEP_BEFORE, 20);
  assert.ok(plan.keep.includes('before:just-now'));
  assert.deepEqual(plan.drop, ['before:0'], 'the one kept longest ago goes');
});

test('dated copies, "before" copies and damaged texts are counted apart', () => {
  const copies = [];
  for (let i = 0; i < 14; i++) copies.push({ ...day(dayOf(new Date(2026, 11, 1 + i, 12)), S('x', i, `k${i}`)), seq: 100 + i });
  for (let i = 0; i < KEEP_BEFORE + 2; i++) copies.push({ id: `before:${i}`, kind: 'before', seq: 200 + i });
  for (let i = 0; i < 5; i++) copies.push({ id: `damaged:${i}`, kind: 'damaged', seq: 300 + i });
  const plan = planCopies(copies);
  assert.equal(plan.keep.filter((id) => id.startsWith('day:')).length, 14, 'no daily copy is dropped to make room for the others');
  assert.deepEqual(plan.drop.filter((id) => id.startsWith('before:')), ['before:0', 'before:1']);
  assert.deepEqual(plan.drop.filter((id) => id.startsWith('damaged:')), ['damaged:0', 'damaged:1'], 'the 3 newest are kept');
});

test('the day is the day on this computer\'s clock, not in Greenwich', () => {
  assert.equal(dayOf(new Date(2026, 11, 22, 0, 30)), '2026-12-22');
  assert.equal(dayOf(new Date(2026, 11, 22, 23, 30)), '2026-12-22');
  assert.equal(dayOf('not a date'), null);
});

// ------------------------------------------------------------------ names

test('copies in the folder carry the story file\'s name and the date, and are recognised again', () => {
  const file = 'My Story.solarsystem.json';
  assert.equal(baseName(file), 'My Story');
  assert.equal(baseName('plain.json'), 'plain');
  assert.equal(copiesFolderName(file), 'My Story - earlier copies');
  const name = copyFileName(file, { kind: 'day', day: '2026-12-22' });
  assert.equal(name, 'My Story 2026-12-22.solarsystem.json');
  assert.deepEqual(parseCopyFileName(file, name), { kind: 'day', day: '2026-12-22' });
  const before = copyFileName(file, { kind: 'before', keptAt: new Date(2026, 11, 22, 14, 5, 9) });
  assert.equal(before, 'My Story before 2026-12-22 14.05.09.solarsystem.json');
  assert.equal(parseCopyFileName(file, before).kind, 'before');
  assert.equal(parseCopyFileName(file, 'My Story.solarsystem.json'), null);
  assert.equal(parseCopyFileName(file, 'Other Story 2026-12-22.solarsystem.json'), null);
  assert.equal(parseCopyFileName(file, 'My Story holiday photo.jpg'), null);
  assert.equal(parseCopyFileName(file, 'My Story 2026-12-22.solarsystem.json.bak'), null);
});

test('m1 a long name is shortened in the middle, so that what follows it is never cut', () => {
  assert.equal(shortName('My Story', 24), 'My Story');
  const s = shortName('The Long Dark Between the Worlds, book two, second draft', 24);
  assert.ok(s.length <= 24);
  assert.equal(s, 'The Long Dar…econd draft');
  assert.ok(s.startsWith('The Long') && s.endsWith('draft') && s.includes('…'));
  assert.equal(shortName('', 24), '');
});

// ------------------------------------------------------------------ why a save failed

test('the browser\'s errors, as measured in Microsoft Edge 159, are told apart; a write given up as stuck is its own kind', () => {
  assert.equal(failureKind({ name: 'InvalidStateError' }), 'in-use'); // open in a program that locks it
  assert.equal(failureKind({ name: 'NoModificationAllowedError' }), 'read-only');
  assert.equal(failureKind({ name: 'NotAllowedError' }), 'permission');
  assert.equal(failureKind({ name: 'SecurityError' }), 'permission'); // "User activation is required"
  assert.equal(failureKind({ name: 'NotFoundError' }), 'missing');
  assert.equal(failureKind({ name: 'QuotaExceededError' }), 'disk-full');
  assert.equal(failureKind({ name: 'TimeoutError' }), 'stuck');
  assert.equal(failureKind(new Error('something else')), 'other');
  assert.equal(failureKind(null), 'other');
});
